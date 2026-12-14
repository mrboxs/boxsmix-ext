import type { ProgressCallback } from '../batch.ts'
import type { SortTrack } from '../models.ts'

export type FilterAudioFeatures = Partial<
	Record<
		| 'tempo'
		| 'energy'
		| 'danceability'
		| 'valence'
		| 'acousticness'
		| 'instrumentalness'
		| 'speechiness'
		| 'liveness'
		| 'loudness'
		| 'key_raw'
		| 'mode',
		number | null
	>
> & { key?: string | null; camelot?: string | null }

export type FilterTrack = Omit<
	SortTrack,
	'playcount' | 'trackId' | 'track' | 'artistUris' | 'albumId'
> & {
	playcount?: number | 'N/A'
	trackId?: string | null
	track?: {
		album?: { id?: string | null; name?: string; album_type?: string }
		external_ids?: { isrc?: string | null }
		duration_ms?: number
	}
	album?: { id?: string | null; name?: string }
	albumId?: string | null
	artists?: Array<{ id?: string | null; uri?: string | null; name?: string }>
	artistUris?: Array<string | null | undefined>
	durationMilis?: number
	features?: FilterAudioFeatures | null
}

export type FilterTrackRow = FilterTrack & {
	isRemoved?: boolean
	isRemovedByRange?: boolean
	isRemovedByKeyword?: boolean
	isRemovedByStatus?: boolean
}

export function applyFilterRowSelection(
	tracks: ReadonlyArray<FilterTrackRow>,
	manuallyEditedRows: ReadonlySet<FilterTrackRow>
) {
	for (const track of tracks) {
		if (manuallyEditedRows.has(track)) continue
		track.isRemoved =
			track.isRemovedByRange === true ||
			track.isRemovedByKeyword === true ||
			track.isRemovedByStatus === true
	}
}

export function markExcludedFilterRows(
	tracks: ReadonlyArray<FilterTrackRow>,
	retainedRows: ReadonlySet<FilterTrack>
) {
	for (const track of tracks) {
		if (
			!track.isRemovedByRange &&
			!track.isRemovedByKeyword &&
			!track.isRemovedByStatus &&
			!retainedRows.has(track)
		) {
			track.isRemovedByStatus = true
		}
	}
}

type EnrichTracks = (
	tracks: Array<FilterTrack>,
	onProgress: ProgressCallback
) => Promise<Array<FilterTrack>>

type TrackPreparation = {
	isArtistPage: boolean
	isLocalTrack: (uri: string) => boolean
	setProgress: (label: string) => void
	fetchCoreMetadata: (
		uris: Array<string>,
		onProgress: ProgressCallback
	) => Promise<unknown>
	refreshTrackAlbumInfo: EnrichTracks
	enrichTracksWithPlayCounts: EnrichTracks
	fetchPopularity: EnrichTracks
	fetchReleaseDates: EnrichTracks
	getBatchTrackStats: (
		trackIds: Array<string>,
		onProgress: ProgressCallback
	) => Promise<Partial<Record<string, FilterAudioFeatures>>>
}

export async function prepareFilterTracks(
	tracks: Array<FilterTrack>,
	{
		isArtistPage,
		isLocalTrack,
		setProgress,
		fetchCoreMetadata,
		refreshTrackAlbumInfo,
		enrichTracksWithPlayCounts,
		fetchPopularity,
		fetchReleaseDates,
		getBatchTrackStats,
	}: TrackPreparation
) {
	const weights = {
		core: 20,
		album: isArtistPage ? 0 : 5,
		plays: 20,
		popularity: 10,
		dates: 10,
		audio: 15,
	}
	const totalWeight = Object.values(weights).reduce(
		(total, weight) => total + weight,
		0
	)
	const currentWeights = {
		core: 0,
		album: 0,
		plays: 0,
		popularity: 0,
		dates: 0,
		audio: 0,
	}
	const reportProgress = (key: keyof typeof weights) => (percent: number) => {
		if (typeof percent !== 'number' || Number.isNaN(percent)) return
		currentWeights[key] =
			weights[key] * (Math.max(0, Math.min(100, percent)) / 100)
		const completed = Object.values(currentWeights).reduce(
			(total, weight) => total + weight,
			0
		)
		const overall = Math.floor((completed / totalWeight) * 100)
		if (overall > 0 && overall < 100) setProgress(`${overall}%`)
	}

	const coreUris = tracks
		.filter((track) => track.uri.startsWith('spotify:track:'))
		.map((track) => track.uri)
	const reportCoreProgress = reportProgress('core')
	let coreMetadata: Promise<unknown>
	if (coreUris.length > 0) {
		coreMetadata = fetchCoreMetadata(coreUris, reportCoreProgress)
			.catch(() => undefined)
			.finally(() => reportCoreProgress(100))
	} else {
		reportCoreProgress(100)
		coreMetadata = Promise.resolve()
	}
	const albums = isArtistPage
		? Promise.resolve(tracks)
		: coreMetadata
				.then(() => refreshTrackAlbumInfo(tracks, reportProgress('album')))
				.then((result) => {
					reportProgress('album')(100)
					return result
				})
	const plays = enrichTracksWithPlayCounts(
		tracks,
		reportProgress('plays')
	).then((result) => {
		reportProgress('plays')(100)
		return result
	})
	const popularity = coreMetadata
		.then(() => fetchPopularity(tracks, reportProgress('popularity')))
		.then((result) => {
			reportProgress('popularity')(100)
			return result
		})
	const dates = coreMetadata
		.then(() => fetchReleaseDates(tracks, reportProgress('dates')))
		.then((result) => {
			reportProgress('dates')(100)
			return result
		})
	const audioTrackIds = tracks.flatMap(({ uri }) => {
		const trackId = isLocalTrack(uri) ? null : uri.split(':')[2]
		return trackId ? [trackId] : []
	})
	const audio = getBatchTrackStats(audioTrackIds, reportProgress('audio')).then(
		(result) => {
			reportProgress('audio')(100)
			return result
		}
	)

	const [albumTracks, playTracks, popularTracks, datedTracks, audioFeatures] =
		await Promise.all([albums, plays, popularity, dates, audio])
	const albumByUri = new Map(albumTracks.map((track) => [track.uri, track]))
	const playsByUri = new Map(playTracks.map((track) => [track.uri, track]))
	const popularityByUri = new Map(
		popularTracks.map((track) => [track.uri, track])
	)
	const datesByUri = new Map(datedTracks.map((track) => [track.uri, track]))

	return tracks.map((original) => {
		const { uri } = original
		const trackId = isLocalTrack(uri) ? null : uri.split(':')[2]
		const album = albumByUri.get(uri)
		const play = playsByUri.get(uri)
		const popular = popularityByUri.get(uri)
		const date = datesByUri.get(uri)
		const track = { ...original }

		if (album?._hasAccurateType) {
			track.albumType = album.albumType
			track.album_type = album.album_type
			if (track.track?.album) track.track.album.album_type = album.album_type
		}
		const isrc = album?.track?.external_ids?.isrc
		if (isrc) {
			track.track ??= {}
			track.track.external_ids ??= {}
			track.track.external_ids.isrc = isrc
		}

		track.songTitle = play?.songTitle ?? original.songTitle ?? original.name
		track.artistName =
			play?.artistName ?? original.artistName ?? original.artists?.[0]?.name
		track.allArtists =
			play?.allArtists ??
			original.allArtists ??
			original.artists?.map(({ name }) => name).join(', ')
		track.trackId = play?.trackId ?? trackId
		track.albumId =
			play?.albumId ??
			original.albumId ??
			original.album?.id ??
			original.track?.album?.id
		track.durationMs =
			play?.durationMs ??
			original.durationMs ??
			original.durationMilis ??
			original.track?.duration_ms ??
			0
		track.playCount = play?.playCount ?? 'N/A'
		track.playcount = play?.playcount ?? 'N/A'
		track.albumName =
			popular?.albumName ??
			play?.albumName ??
			album?.albumName ??
			original.albumName ??
			original.album?.name ??
			original.track?.album?.name ??
			'Unknown Album'
		track.explicit =
			popular?.explicit ??
			play?.explicit ??
			album?.explicit ??
			original.explicit ??
			false
		track.releaseDate =
			date?.releaseDate ?? album?.releaseDate ?? original.releaseDate ?? null
		track.trackNumber =
			date?.trackNumber ??
			play?.trackNumber ??
			album?.trackNumber ??
			original.trackNumber ??
			0
		track.discNumber =
			date?.discNumber ??
			play?.discNumber ??
			album?.discNumber ??
			original.discNumber ??
			1
		track.popularity = popular?.popularity ?? null
		track.features = trackId ? (audioFeatures[trackId] ?? {}) : {}
		return track
	})
}
