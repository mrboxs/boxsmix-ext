import { firstNonempty } from '../track-format.ts'
import { processBatchesWithDelay } from '../batch.ts'
import type { SortDependencies } from './dependencies.ts'
import { runTrackFilter } from './filters.ts'
import type { SortResult } from './filters.ts'
import { readAudioTracks, shuffleWithAudio } from './shuffle.ts'
import {
	AUDIO_SORT_TYPES,
	BASIC_SORT_TYPES,
	RELEASE_FILTER_TYPES,
	STANDARD_SORT_TYPES,
} from './sort-types.ts'
import type { AudioSortType } from './sort-types.ts'
import type { ActionTrack, SetProgress } from './types.ts'

type Tracks = Array<ActionTrack>
type TrackSort = {
	sortType: string
	tracks: Tracks
	ascending: boolean
	isArtistPage: boolean
	isHeadless: boolean
	progress: SetProgress
	progressCallback?: SetProgress
}

async function prepareTracks(
	{
		sortType,
		tracks,
		isArtistPage,
		isHeadless,
		progress,
		progressCallback,
	}: TrackSort,
	deps: SortDependencies
) {
	const { metadata, sources } = deps
	progress('0%')
	if (isArtistPage) {
		// Artist Discography retains its own progress and deduplication settings.
		return deps.artistDiscography.prepareTracks(tracks, {
			isHeadless,
			sortType,
			progress: progressCallback,
		})
	}
	if (
		sortType === 'excludeByPlaylist' ||
		sortType === 'filterOnePerArtist' ||
		sortType === 'tasteMatch'
	) {
		progress('Enriching...')
		const scale = sortType === 'filterOnePerArtist' ? 0.4 : 1
		const counted = await metadata.enrichPlayCounts(tracks, (value) =>
			progress(`${Math.floor(value * scale)}%`)
		)
		return sortType === 'filterOnePerArtist'
			? metadata.fetchPopularity(counted, (value) =>
					progress(`${40 + Math.floor(value * 0.6)}%`)
				)
			: counted
	}
	if (sortType === 'playCount') {
		progress('0%')
		return metadata.enrichPlayCounts(tracks, (value) =>
			progress(`${Math.floor(value * 0.8)}%`)
		)
	}
	if (sortType === 'popularity') {
		progress('0%')
		return metadata.fetchPopularity(tracks, (value) =>
			progress(`${10 + Math.floor(value * 0.9)}%`)
		)
	}
	return tracks.map((track) => ({
		...track,
		trackId: sources.uri.isLocal(track.uri)
			? undefined
			: track.uri.split(':')[2],
		songTitle: track.name,
		artistName: firstNonempty(track.artistName, track.artists?.[0]?.name),
		allArtists: firstNonempty(
			track.allArtists,
			track.artists?.map(({ name }) => name).join(', ')
		),
		albumName: firstNonempty(track.albumName, track.album?.name),
		playCount: 'N/A',
		popularity: null,
	}))
}

function albumId(track: ActionTrack) {
	return firstNonempty(
		track.albumId,
		track.track?.album?.id,
		track.albumUri?.startsWith('spotify:album:')
			? track.albumUri.split(':')[2]
			: undefined,
		track.album?.uri?.startsWith('spotify:album:')
			? track.album.uri.split(':')[2]
			: undefined
	)
}

async function enrichAlbumsByColor(
	tracks: Tracks,
	progress: SetProgress,
	{ metadata, sources }: SortDependencies
) {
	const ids = [
		...new Set(
			tracks.flatMap((track) => {
				const id = sources.uri.isLocal(track.uri) ? undefined : albumId(track)
				return id ? [id] : []
			})
		),
	]
	const palettes = await metadata.getAlbumColors(ids, (percent) =>
		progress(`${Math.min(90, Math.floor(percent * 0.9))}%`)
	)
	const missing = ids.filter((id) => !palettes.has(id))
	if (missing.length > 0) {
		const results = await processBatchesWithDelay(
			missing,
			15,
			1500,
			(percent) => progress(`${90 + Math.floor(percent * 0.1)}%`),
			async (id) => ({ id, color: await metadata.getAlbumColor(id) })
		)
		for (const { id, color } of results) palettes.set(id, color)
	} else progress('100%')
	return tracks.map((track) => {
		const id = sources.uri.isLocal(track.uri) ? undefined : albumId(track)
		return { ...track, averageColor: id ? (palettes.get(id) ?? null) : null }
	})
}

function sortByColor(tracks: Tracks, ascending: boolean, perceptual: boolean) {
	const order = ascending ? -1 : 1
	const key = (track: ActionTrack) =>
		firstNonempty(
			track.albumId,
			track.track?.album?.id,
			track.albumUri,
			track.album?.uri
		) ?? ''
	return tracks
		.flatMap((track) =>
			track.averageColor?.dominantHsl
				? [{ track, color: track.averageColor }]
				: []
		)
		.toSorted(({ track: a, color: colorA }, { track: b, color: colorB }) => {
			const x = colorA.dominantHsl
			const y = colorB.dominantHsl
			if (perceptual) {
				if (colorA.isMonochrome !== colorB.isMonochrome) {
					return colorA.isMonochrome ? -1 : 1
				}
				return (
					(colorA.isMonochrome ? 0 : (x.h - y.h) * order) ||
					y.l - x.l ||
					key(a).localeCompare(key(b))
				)
			}
			return (
				(x.h - y.h || x.l - y.l || x.s - y.s) * order ||
				key(a).localeCompare(key(b))
			)
		})
		.map(({ track }) => track)
}

async function sortByTaste(
	tracks: Tracks,
	ascending: boolean,
	deps: SortDependencies,
	progress: SetProgress
) {
	const genres = await deps.metadata.getTasteGenres(tracks, progress)
	progress('Audio...')
	const idOf = (track: ActionTrack) =>
		deps.sources.uri.isLocal(track.uri)
			? undefined
			: firstNonempty(track.trackId, track.uri.split(':')[2])
	const ids = tracks.map(idOf).filter((id): id is string => Boolean(id))
	const stats = await deps.metadata.getBatchTrackStats(ids, (value) =>
		progress(`Audio ${Math.floor(value)}%`)
	)
	const enriched = tracks.map((track) => {
		const id = idOf(track)
		return {
			...track,
			genres: genres.get(track.uri) ?? [],
			features: id ? (stats[id] ?? null) : null,
		}
	})
	const scored = await deps.sorting.evaluateTasteMatch(enriched, progress)
	return scored.toSorted(
		(a, b) =>
			(a.calibratedTasteMatch - b.calibratedTasteMatch) * (ascending ? 1 : -1)
	)
}

async function basicSort(
	input: TrackSort,
	tracks: Tracks,
	deps: SortDependencies
): Promise<SortResult | null> {
	const { sortType, ascending, isArtistPage, progress } = input
	const { metadata, sorting, settings } = deps
	let prepared = tracks
	if (sortType === 'releaseDate' || sortType === 'artistReleaseDate') {
		prepared = await metadata.getReleaseDates(tracks, (value) =>
			progress(`${Math.floor(value * 0.8)}%`)
		)
	} else if (sortType === 'trueReleaseDate') {
		prepared = await metadata.getTrueReleaseDates(tracks, (value) =>
			progress(`${Math.floor(value * 0.8)}%`)
		)
	} else if (sortType === 'artistMonthlyListeners') {
		prepared = await metadata.enrichArtistListeners(tracks, (value) =>
			progress(`${Math.floor(value * 0.85)}%`)
		)
	} else if (sortType === 'averageColor') {
		prepared = await enrichAlbumsByColor(tracks, progress, deps)
	}
	if (RELEASE_FILTER_TYPES.has(sortType)) {
		progress('Checking...')
		if (!isArtistPage) {
			prepared = await metadata.refreshTrackAlbumInfo(prepared, (value) =>
				progress(`${Math.floor(value * 0.5)}%`)
			)
		}
	}
	const dedup =
		sortType === 'excludeByPlaylist'
			? { unique: prepared, removed: [] }
			: await sorting.deduplicateTracks(
					prepared,
					sortType === 'filterOnePerArtist',
					isArtistPage,
					(value) => progress(`Dedup ${value}%`),
					sortType
				)
	const { unique, removed } = dedup
	let result: SortResult | null
	if (STANDARD_SORT_TYPES.has(sortType)) {
		const missingDataCount =
			sortType === 'artistMonthlyListeners'
				? unique.filter(
						(track) =>
							!track._isUnmatchedLocal && !track._artistListenerProfile?.length
					).length
				: 0
		result = {
			tracks: sorting.applyStandardSort(unique, sortType, ascending),
			removed,
			missingDataCount,
		}
		if (sortType === 'artistMonthlyListeners') progress('100%')
	} else if (sortType === 'tasteMatch') {
		result = {
			tracks: await sortByTaste(unique, ascending, deps, progress),
			removed,
		}
		progress('100%')
	} else if (sortType === 'shuffle') {
		const shuffled = settings.getEnergyWaveShuffle()
			? await shuffleWithAudio(unique, {
					isLocal: deps.sources.uri.isLocal,
					metadata,
					sorting,
					progress,
					fallbackForFewTracks: false,
				})
			: { tracks: sorting.shuffleArray(unique) }
		result = { ...shuffled, removed }
	} else if (sortType === 'averageColor') {
		result = {
			tracks: sortByColor(
				unique,
				ascending,
				settings.getColorSortMode() === 'perceptual'
			),
			removed,
		}
	} else {
		result = await runTrackFilter(
			sortType,
			{ tracks: unique, removed },
			prepared,
			ascending,
			deps,
			progress,
			!input.isHeadless && !input.progressCallback
		)
	}
	if (result) progress('100%')
	return result
}

function audioMetric(sortType: string): sortType is AudioSortType {
	return AUDIO_SORT_TYPES.some((type) => type === sortType)
}

async function sortAudio(
	input: TrackSort,
	tracks: Tracks,
	deps: SortDependencies
): Promise<SortResult> {
	const { sortType, ascending, isArtistPage, progress } = input
	const wave = sortType === 'energyWave'
	if (wave) progress('Analyzing...')
	const decorated = await readAudioTracks(
		tracks,
		(track) =>
			deps.sources.uri.isLocal(track.uri) ? undefined : track.trackId,
		deps.metadata.getBatchTrackStats,
		(value) =>
			progress(
				wave
					? `BPM/Key ${Math.floor(value * 0.5)}%`
					: `${60 + Math.floor(value * 0.4)}%`
			)
	)
	const { unique, removed } = await deps.sorting.deduplicateTracks(
		decorated,
		false,
		isArtistPage,
		(value) => progress(`Dedup ${value}%`)
	)
	if (wave) {
		const withData = unique.filter((track) => track.features?.energy != null)
		const withoutData = unique.filter((track) => track.features?.energy == null)
		const sorted =
			withData.length < 3
				? ascending
					? withData.toReversed()
					: withData
				: await deps.sorting.energyWaveSort(withData, ascending)
		progress('100%')
		return {
			tracks: [...sorted, ...withoutData],
			removed,
			missingDataCount: withoutData.length,
		}
	}
	const withData: Array<{ track: ActionTrack; score: number }> = []
	const withoutData: Tracks = []
	for (const track of unique) {
		const value =
			sortType === 'key'
				? deps.sorting.getCamelotSortValue(track)
				: audioMetric(sortType)
					? track[sortType]
					: undefined
		if (
			typeof value === 'number' &&
			Number.isFinite(value) &&
			(sortType !== 'tempo' || value > 0)
		) {
			withData.push({ track, score: value })
		} else withoutData.push(track)
	}
	withData.sort((a, b) => (a.score - b.score) * (ascending ? 1 : -1))
	return {
		tracks: [...withData.map(({ track }) => track), ...withoutData],
		removed,
		missingDataCount: withoutData.length,
	}
}

export async function sortTracks(input: TrackSort, deps: SortDependencies) {
	const tracks = await prepareTracks(input, deps)
	if (BASIC_SORT_TYPES.has(input.sortType)) {
		return basicSort(input, tracks, deps)
	}
	if (
		input.sortType === 'energyWave' ||
		input.sortType === 'key' ||
		audioMetric(input.sortType)
	) {
		return sortAudio(input, tracks, deps)
	}
	return { tracks: [], removed: [] }
}
