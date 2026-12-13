import type { SortTrack } from '../models.ts'
import { firstNonempty } from '../track-format.ts'

export type ArtistTrack = Omit<SortTrack, 'track' | 'artistUris'> & {
	artistUris?: Array<string | null | undefined>
	durationMilis?: number
	trueAlbumName?: string
	_isAppearsOn?: boolean
	track?: {
		album?: {
			id?: string | null
			name?: string
			album_type?: string
			images?: Array<{ url?: string | null }>
		}
		id?: string
		artists?: Array<{ id?: string | null; uri?: string | null; name?: string }>
		duration_ms?: number
		explicit?: boolean
	}
}

export type DiscographyProgress = (message: string) => void
type PercentProgress = (percent: number) => void

type TrackOperation = (
	tracks: Array<ArtistTrack>,
	progress: PercentProgress
) => Promise<Array<ArtistTrack>>

export type DiscographyTrackMetadata = {
	refreshTrackAlbumInfo: TrackOperation
	enrichTracksWithPlayCounts: TrackOperation
	fetchPopularity: (
		tracks: Array<ArtistTrack>,
		progress: PercentProgress,
		skipNetworkForIds: Set<string>
	) => Promise<Array<ArtistTrack>>
	deduplicateArtistTracks: (
		tracks: Array<ArtistTrack>,
		progress: PercentProgress,
		sortType: string | null
	) => Promise<Array<ArtistTrack>>
	getCleanTitle: (title: string) => string
}

const popularitySorts = ['popularity', 'energyWave', 'filterOnePerArtist']

function tracksWithCachedPopularityOnly(
	tracks: Array<ArtistTrack>,
	getCleanTitle: DiscographyTrackMetadata['getCleanTitle'],
	sortType: string | null,
	mode: string,
	energyWaveShuffle: boolean
) {
	const skip = new Set<string>()
	if (sortType === 'analyzeCurrentView') {
		for (const track of tracks) {
			const id = firstNonempty(track.trackId) ?? track.uri.split(':')[2]
			if (id) skip.add(id)
		}
		return skip
	}

	if (
		mode === 'none' ||
		(sortType !== null && popularitySorts.includes(sortType)) ||
		(sortType === 'shuffle' && energyWaveShuffle)
	) {
		return skip
	}

	const titleCounts = new Map<string, number>()
	const playCounts = new Map<number | string, number>()
	const entries = tracks.map((track) => {
		const title = getCleanTitle(
			firstNonempty(track.songTitle, track.name) ?? 'Unknown Title'
		)
		titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1)
		const count = track.playCount
		const playCount =
			count !== undefined && Number(count) > 0 ? count : undefined
		if (playCount !== undefined) {
			playCounts.set(playCount, (playCounts.get(playCount) ?? 0) + 1)
		}
		return { track, title, playCount }
	})

	for (const { track, title, playCount } of entries) {
		const hasTitleCollision = (titleCounts.get(title) ?? 0) > 1
		const hasPlayCountCollision =
			playCount !== undefined && (playCounts.get(playCount) ?? 0) > 1
		if (!hasTitleCollision && !hasPlayCountCollision) {
			const id = firstNonempty(track.trackId) ?? track.uri.split(':')[2]
			if (id) skip.add(id)
		}
	}
	return skip
}

export async function prepareArtistTracks(
	tracks: Array<ArtistTrack>,
	metadata: DiscographyTrackMetadata,
	progress: DiscographyProgress | undefined,
	sortType: string | null,
	getDeduplicationMode: () => string,
	getEnergyWaveShuffle: () => boolean
) {
	progress?.('Correcting...')
	const refreshed = await metadata.refreshTrackAlbumInfo(tracks, (percent) =>
		progress?.(`${Math.floor(percent * 0.2)}%`)
	)
	progress?.('Enriching...')
	const withPlayCounts = await metadata.enrichTracksWithPlayCounts(
		refreshed,
		(percent) => progress?.(`${20 + Math.floor(percent * 0.4)}%`)
	)
	progress?.('Popularity...')
	const skip = tracksWithCachedPopularityOnly(
		withPlayCounts,
		metadata.getCleanTitle,
		sortType,
		getDeduplicationMode(),
		getEnergyWaveShuffle()
	)
	const withPopularity = await metadata.fetchPopularity(
		withPlayCounts,
		(percent) => progress?.(`${60 + Math.floor(percent * 0.2)}%`),
		skip
	)
	const unique = await metadata.deduplicateArtistTracks(
		withPopularity,
		(percent) => progress?.(`Dedup ${percent}%`),
		sortType
	)
	progress?.('Ready')
	return unique
}

export type TrackVersionDetails = Pick<
	ArtistTrack,
	'albumType' | 'album_type' | 'albumName' | 'allArtists' | '_isAppearsOn'
> & { track?: { album?: { name?: string } | null } | null }

function isCompilation(track: TrackVersionDetails, type: string) {
	return (
		type === 'compilation' ||
		type === 'appears_on' ||
		track._isAppearsOn === true ||
		(track.allArtists ?? '').toLowerCase().includes('various artists')
	)
}

export function keepsArtistVersions(
	candidate: TrackVersionDetails,
	existing: TrackVersionDetails,
	mode: string
) {
	if (
		mode !== 'none' &&
		mode !== 'single_and_album' &&
		mode !== 'one_per_album'
	) {
		return false
	}
	const albumType = (track: TrackVersionDetails) =>
		(firstNonempty(track.album_type, track.albumType) ?? 'album').toLowerCase()
	const candidateType = albumType(candidate)
	const existingType = albumType(existing)
	if (
		isCompilation(candidate, candidateType) ||
		isCompilation(existing, existingType)
	) {
		return false
	}
	if (mode === 'none') return true
	if (mode === 'single_and_album') {
		return (candidateType === 'album') !== (existingType === 'album')
	}
	const name = (track: TrackVersionDetails) =>
		(firstNonempty(track.albumName, track.track?.album?.name) ?? '')
			.toLowerCase()
			.trim()
	return name(candidate) !== name(existing)
}
