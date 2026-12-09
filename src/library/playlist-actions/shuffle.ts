import { firstNonempty } from '../track-format.ts'
import { readArtistCatalog } from '../artist-discography/catalog.ts'
import type { ArtistCatalogMetadata } from '../artist-discography/catalog.ts'
import type { ArtistTrack } from '../artist-discography/tracks.ts'
import type {
	PlaylistSources,
	SortMetadata,
	TrackSorting,
} from './dependencies.ts'
import type { createPlaylistQueue } from './queue.ts'
import type { ActionTrack, SetProgress } from './types.ts'

export async function getShuffleArtistTracks(
	uri: string,
	metadata: Omit<ArtistCatalogMetadata, 'refreshTrackAlbumInfo'>,
	progress: SetProgress
) {
	const tracks = await readArtistCatalog(uri, metadata, progress)
	const unique = new Map<string, ArtistTrack>()
	const isCore = (track: ArtistTrack) =>
		track.album_type === 'album' ||
		track.album_type === 'single' ||
		track.album_type === 'ep'
	const albumName = (track: ArtistTrack) =>
		firstNonempty(
			track.trueAlbumName,
			track.albumName,
			track.track?.album?.name
		) ?? ''
	for (const track of tracks) {
		if (track.artistUris) {
			track.artistUris = track.artistUris.toSorted((a, b) => {
				const left = String(a)
				const right = String(b)
				return left === right ? 0 : left < right ? -1 : 1
			})
		}
		const key = `${track.name?.toLowerCase().trim() ?? ''}|${Math.round((track.durationMilis ?? NaN) / 1000)}|${track.artistUris?.join(',') ?? ''}`
		const previous = unique.get(key)
		if (
			!previous ||
			(isCore(track) && !isCore(previous)) ||
			(isCore(track) === isCore(previous) &&
				albumName(track).length < albumName(previous).length)
		) {
			unique.set(key, track)
		}
	}
	return [...unique.values()]
}

export async function readAudioTracks(
	tracks: Array<ActionTrack>,
	idOf: (track: ActionTrack) => string | undefined,
	readStats: SortMetadata['getBatchTrackStats'],
	progress: (percent: number) => void
) {
	const ids = tracks.map(idOf).filter((id): id is string => Boolean(id))
	const stats = await readStats(ids, progress)
	return tracks.map((track) => {
		const id = idOf(track)
		const features = id ? (stats[id] ?? {}) : {}
		return { ...track, ...features, features }
	})
}

export async function shuffleWithAudio(
	tracks: Array<ActionTrack>,
	{
		isLocal,
		metadata,
		sorting,
		progress,
		fallbackForFewTracks,
	}: {
		isLocal: PlaylistSources['uri']['isLocal']
		metadata: Pick<SortMetadata, 'getBatchTrackStats'>
		sorting: Pick<TrackSorting, 'shuffleArray' | 'randomizedEnergyWaveSort'>
		progress: SetProgress
		fallbackForFewTracks: boolean
	}
) {
	progress('Audio...')
	const enriched = await readAudioTracks(
		tracks,
		(track) =>
			isLocal(track.uri)
				? undefined
				: firstNonempty(track.trackId, track.uri.split(':')[2]),
		metadata.getBatchTrackStats,
		(percent) => progress(`Audio ${Math.floor(percent)}%`)
	)
	const withData = enriched.filter(({ features }) => features.energy != null)
	const withoutData = enriched.filter(({ features }) => features.energy == null)
	progress('Vibe...')
	const shuffled =
		fallbackForFewTracks && withData.length < 3
			? sorting.shuffleArray(tracks)
			: [
					...(await sorting.randomizedEnergyWaveSort(withData)),
					...sorting.shuffleArray(withoutData),
				]
	return { tracks: shuffled, missingDataCount: withoutData.length }
}

type ShuffleDependencies = {
	sources: PlaylistSources
	getArtistTracks: (
		uri: string,
		progress: SetProgress
	) => Promise<Array<ActionTrack>>
	metadata: Pick<
		SortMetadata,
		| 'getBatchTrackStats'
		| 'refreshTrackAlbumInfo'
		| 'enrichPlayCounts'
		| 'fetchPopularity'
	>
	sorting: Pick<
		TrackSorting,
		'deduplicateTracks' | 'shuffleArray' | 'randomizedEnergyWaveSort'
	>
	getSettings: () => {
		useEnergyWaveShuffle: boolean
		energyWaveShuffleLimit: string
	}
	setQueueFromTracks: ReturnType<typeof createPlaylistQueue>
	progress: SetProgress
}

export function createShuffleAndPlay({
	sources,
	getArtistTracks,
	metadata,
	sorting,
	getSettings,
	setQueueFromTracks,
	progress,
}: ShuffleDependencies) {
	return async function executeShuffleAndPlay(uri: string | null) {
		if (!uri) throw new Error('No context URI provided for shuffling.')
		let tracks: Array<ActionTrack>
		let contextUri: string | null = uri
		const isArtist = sources.uri.isArtist(uri)
		if (sources.uri.isPlaylistV1OrV2(uri)) {
			tracks = await sources.getPlaylistTracks(uri.split(':').at(-1) ?? '')
		} else if (isArtist) tracks = await getArtistTracks(uri, progress)
		else if (sources.isLikedSongsPage(uri)) {
			tracks = await sources.getLikedSongs()
			contextUri = null
		} else if (sources.isLocalFilesPage(uri)) {
			tracks = await sources.getLocalFilesTracks()
			contextUri = null
		} else if (sources.uri.isAlbum(uri)) {
			tracks = await sources.getAlbumTracks(uri.split(':')[2])
		} else throw new Error('Invalid context for shuffling')
		if (tracks.length === 0) throw new Error('No tracks found to shuffle')

		if (isArtist) {
			const refreshed = await metadata.refreshTrackAlbumInfo(tracks)
			const counts = await metadata.enrichPlayCounts(refreshed)
			const popular = await metadata.fetchPopularity(counts)
			tracks = (
				await sorting.deduplicateTracks(
					popular,
					false,
					true,
					(percent) => progress(`Dedup ${percent}%`),
					'shuffle'
				)
			).unique
		}

		const { useEnergyWaveShuffle, energyWaveShuffleLimit } = getSettings()
		if (useEnergyWaveShuffle) {
			const limit =
				energyWaveShuffleLimit === 'all'
					? Infinity
					: Number.parseInt(energyWaveShuffleLimit, 10) || Infinity
			if (limit < tracks.length) {
				tracks = sorting.shuffleArray(tracks).slice(0, limit)
			}
			tracks = (
				await shuffleWithAudio(tracks, {
					isLocal: sources.uri.isLocal,
					metadata,
					sorting,
					progress,
					fallbackForFewTracks: true,
				})
			).tracks
		} else tracks = sorting.shuffleArray(tracks)

		progress('Queue...')
		await setQueueFromTracks(tracks, contextUri, 'shuffle')
	}
}
