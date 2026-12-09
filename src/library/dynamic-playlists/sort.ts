import { firstNonempty } from '../track-format.ts'
import type { DynamicRunDependencies } from './dependencies.ts'
import { applyJobFilters } from './filters.ts'
import { jobHistoryKey } from './jobs.ts'
import { readSourceTracks } from './sources.ts'
import type { DynamicJob, DynamicTrack } from './types.ts'

export async function executeSortOperation(
	job: DynamicJob,
	deps: DynamicRunDependencies,
	additionalTracksToInclude: Array<DynamicTrack> = []
) {
	const { sortType, sources, deduplicate, limitEnabled, filters = {} } = job
	const { uri } = deps.sources
	const {
		enrichTracksWithPlayCounts,
		fetchPopularity,
		getReleaseDates,
		getTrueReleaseDates,
		enrichTracksWithArtistMonthlyListeners,
		getBatchTrackStats,
	} = deps.metadata
	const { fetchAllTrackGenres } = deps.genres
	const {
		getCleanTitle,
		deduplicateTracks,
		applyStandardSort,
		getCamelotSortValue,
		energyWaveSort,
		randomizedEnergyWaveSort,
		evaluateTasteMatch,
		shuffleArray,
	} = deps.sorting
	const showNotification = deps.ui.showNotification
	const isAscending = job.sortDirection
		? job.sortDirection === 'reversed'
		: deps.sorting.isSortReversed(sortType)
	const useEnergyWaveShuffle = deps.sorting.getEnergyWaveShuffleEnabled()
	const newUsedUrisBySource: Record<string, Array<string>> = {}
	if (!sources?.length) {
		throw new Error('No sources provided for dynamic playlist')
	}

	const trackArrays = await Promise.all(
		sources.map(async (source) => {
			try {
				const sourceTracks = await readSourceTracks(
					source,
					deps.sources,
					deps.getLocalFilesHandling(),
					sortType
				)
				if (!sourceTracks) {
					console.warn(
						`[BoxsMix Dynamic] Unsupported source URI type: ${source.uri}`
					)
					return []
				}
				if (
					!limitEnabled ||
					!source.limit ||
					source.limit <= 0 ||
					source.limitEnabled === false
				) {
					return sourceTracks
				}

				const limit =
					source.limitMode === 'percent'
						? Math.max(1, Math.ceil(sourceTracks.length * (source.limit / 100)))
						: source.limit
				const storedHistory = job.id
					? await deps.history.read(jobHistoryKey(job.id, source.uri))
					: []
				const used = new Set(storedHistory ?? source.usedTrackURIs ?? [])
				const available = sourceTracks.filter((track) => !used.has(track.uri))
				if (available.length < limit && sourceTracks.length > 0) {
					const selected = shuffleArray(sourceTracks).slice(0, limit)
					newUsedUrisBySource[source.uri] = selected.map((track) => track.uri)
					return selected
				}

				const selected = shuffleArray(available).slice(0, limit)
				selected.forEach((track) => used.add(track.uri))
				newUsedUrisBySource[source.uri] = Array.from(used)
				return selected
			} catch (error) {
				console.error(
					`[BoxsMix Dynamic] Failed to fetch tracks for source: ${source.name} (${source.uri})`,
					error
				)
				return []
			}
		})
	)
	const combined = trackArrays.flat()
	combined.push(
		...additionalTracksToInclude.filter((track) => !uri.isLocal(track.uri))
	)
	const filteredTracks = await applyJobFilters(combined, filters, deps)
	const tracks = Array.from(
		new Map(filteredTracks.map((track) => [track.uri, track])).values()
	)

	if (tracks.length === 0) {
		return { trackUris: [], newUsedUrisBySource: {} }
	}

	const tracksWithPlayCounts = await enrichTracksWithPlayCounts(tracks)

	const requiresGlobalPopularity =
		['popularity', 'energyWave', 'filterOnePerArtist'].includes(sortType) ||
		(sortType === 'shuffle' && useEnergyWaveShuffle) ||
		(filters.minPopularity !== undefined &&
			filters.minPopularity !== null &&
			filters.minPopularity !== '') ||
		(filters.maxPopularity !== undefined &&
			filters.maxPopularity !== null &&
			filters.maxPopularity !== '')

	const skipNetworkForIds = new Set<string>()
	if (!requiresGlobalPopularity) {
		const titleCounts = new Map<string, number>()
		const playCounts = new Map<number, number>()

		for (const track of tracksWithPlayCounts) {
			const rawTitle =
				firstNonempty(track.songTitle, track.name) ?? 'Unknown Title'
			const cleanTitle = getCleanTitle(rawTitle)
			titleCounts.set(cleanTitle, (titleCounts.get(cleanTitle) ?? 0) + 1)

			const pc = track.playCount
			if (typeof pc === 'number' && pc > 0) {
				playCounts.set(pc, (playCounts.get(pc) ?? 0) + 1)
			}
		}

		for (const track of tracksWithPlayCounts) {
			const rawTitle =
				firstNonempty(track.songTitle, track.name) ?? 'Unknown Title'
			const cleanTitle = getCleanTitle(rawTitle)
			const pc = track.playCount

			const hasTitleCollision = (titleCounts.get(cleanTitle) ?? 0) > 1
			const hasPlayCountCollision =
				typeof pc === 'number' && pc > 0 && (playCounts.get(pc) ?? 0) > 1

			if (!hasTitleCollision && !hasPlayCountCollision) {
				const id = firstNonempty(track.trackId, track.uri.split(':')[2])
				if (id) skipNetworkForIds.add(id)
			}
		}
	}

	const tracksWithPopularity = await fetchPopularity(
		tracksWithPlayCounts,
		skipNetworkForIds
	)

	let tracksForProcessing = tracksWithPopularity
	if (sortType === 'releaseDate' || sortType === 'artistReleaseDate') {
		tracksForProcessing = await getReleaseDates(tracksWithPopularity)
	} else if (sortType === 'trueReleaseDate') {
		tracksForProcessing = await getTrueReleaseDates(tracksWithPopularity)
	} else if (sortType === 'artistMonthlyListeners') {
		tracksForProcessing =
			await enrichTracksWithArtistMonthlyListeners(tracksWithPopularity)
	}

	const audioFeatureSortTypes = [
		'tempo',
		'energy',
		'danceability',
		'valence',
		'acousticness',
		'instrumentalness',
		'key',
	]
	if (audioFeatureSortTypes.includes(sortType)) {
		const trackIds = tracksWithPopularity
			.map((t) =>
				uri.isLocal(t.uri)
					? null
					: firstNonempty(t.trackId, t.uri.split(':')[2])
			)
			.filter((id): id is string => Boolean(id))
		const allStats = await getBatchTrackStats(trackIds)

		if (Object.keys(allStats).length === 0 && trackIds.length > 0) {
			showNotification(
				`Failed to fetch audio features (e.g. ${sortType}). Results may be empty.`,
				true
			)
		}

		tracksForProcessing = tracksWithPopularity.map((track) => {
			const id = uri.isLocal(track.uri)
				? null
				: firstNonempty(track.trackId, track.uri.split(':')[2])
			const stats = id ? (allStats[id] ?? {}) : {}
			return { ...track, ...stats }
		})
	}

	const isArtistContext = sources.every((s) => uri.isArtist(s.uri))
	const uniqueTracks = deduplicate
		? await deduplicateTracks(tracksForProcessing, isArtistContext, sortType)
		: tracksForProcessing

	let sortedTracks: Array<DynamicTrack>
	switch (sortType) {
		case 'playCount':
		case 'popularity':
		case 'artistMonthlyListeners':
		case 'releaseDate':
		case 'trueReleaseDate':
		case 'artistReleaseDate':
			sortedTracks = applyStandardSort(uniqueTracks, sortType, isAscending)
			break

		case 'tempo':
		case 'energy':
		case 'danceability':
		case 'valence':
		case 'acousticness':
		case 'instrumentalness': {
			const valid: Array<{ track: DynamicTrack; value: number }> = []
			const invalid: Array<DynamicTrack> = []
			for (const track of uniqueTracks) {
				const value = track[sortType]
				if (
					typeof value === 'number' &&
					Number.isFinite(value) &&
					(sortType !== 'tempo' || value > 0)
				) {
					valid.push({ track, value })
				} else {
					invalid.push(track)
				}
			}
			valid.sort((a, b) =>
				isAscending ? a.value - b.value : b.value - a.value
			)
			sortedTracks = [...valid.map((item) => item.track), ...invalid]
			break
		}
		case 'key': {
			const validKeyTracks: Array<{ track: DynamicTrack; keyValue: number }> =
				[]
			const invalidKeyTracks: Array<DynamicTrack> = []
			for (const track of uniqueTracks) {
				const keyValue = getCamelotSortValue(track)
				if (keyValue === null) invalidKeyTracks.push(track)
				else validKeyTracks.push({ track, keyValue })
			}

			validKeyTracks.sort((a, b) =>
				isAscending ? a.keyValue - b.keyValue : b.keyValue - a.keyValue
			)

			sortedTracks = [
				...validKeyTracks.map((item) => item.track),
				...invalidKeyTracks,
			]

			break
		}
		case 'energyWave': {
			const eWaveTrackIds = uniqueTracks
				.map((t) =>
					uri.isLocal(t.uri)
						? null
						: firstNonempty(t.trackId, t.uri.split(':')[2])
				)
				.filter((id): id is string => Boolean(id))
			const eWaveStats = await getBatchTrackStats(eWaveTrackIds)
			const eWaveWithData = uniqueTracks.map((t) => {
				const id = uri.isLocal(t.uri)
					? null
					: firstNonempty(t.trackId, t.uri.split(':')[2])
				const f = id ? (eWaveStats[id] ?? {}) : {}
				return { ...t, features: f, ...f }
			})
			const eWaveValid = eWaveWithData.filter((t) => t.features.energy != null)
			const eWaveInvalid = eWaveWithData.filter(
				(t) => t.features.energy == null
			)
			const eWaveSorted = await energyWaveSort(eWaveValid, isAscending)
			sortedTracks = [...eWaveSorted, ...eWaveInvalid]
			break
		}
		case 'shuffle':
			if (useEnergyWaveShuffle) {
				const shufTrackIds = uniqueTracks
					.map((t) =>
						uri.isLocal(t.uri)
							? null
							: firstNonempty(t.trackId, t.uri.split(':')[2])
					)
					.filter((id): id is string => Boolean(id))
				const shufStats = await getBatchTrackStats(shufTrackIds)
				const shufWithData = uniqueTracks.map((t) => {
					const id = uri.isLocal(t.uri)
						? null
						: firstNonempty(t.trackId, t.uri.split(':')[2])
					const f = id ? (shufStats[id] ?? {}) : {}
					return { ...t, features: f, ...f }
				})
				const shufValid = shufWithData.filter((t) => t.features.energy != null)
				const shufInvalid = shufWithData.filter(
					(t) => t.features.energy == null
				)
				if (shufValid.length >= 3) {
					const waveShuffled = await randomizedEnergyWaveSort(shufValid)
					sortedTracks = [...waveShuffled, ...shuffleArray(shufInvalid)]
				} else {
					sortedTracks = shuffleArray(uniqueTracks)
				}
			} else {
				sortedTracks = shuffleArray(uniqueTracks)
			}
			break

		case 'tasteMatch': {
			const { trackGenreMap } = await fetchAllTrackGenres(
				uniqueTracks,
				() => undefined,
				null,
				{ spotify_track: true }
			)

			const trackIds = uniqueTracks
				.map((t) =>
					uri.isLocal(t.uri)
						? null
						: firstNonempty(t.trackId, t.uri.split(':')[2])
				)
				.filter((id): id is string => Boolean(id))
			const allStats = await getBatchTrackStats(trackIds)

			const tracksWithAllData = uniqueTracks.map((track) => {
				const id = uri.isLocal(track.uri)
					? null
					: firstNonempty(track.trackId, track.uri.split(':')[2])
				return {
					...track,
					genres: trackGenreMap.get(track.uri) ?? [],
					features: id ? (allStats[id] ?? null) : null,
				}
			})

			const scoredTracks = await evaluateTasteMatch(tracksWithAllData)

			sortedTracks = scoredTracks.toSorted((a, b) => {
				return isAscending
					? a.calibratedTasteMatch - b.calibratedTasteMatch
					: b.calibratedTasteMatch - a.calibratedTasteMatch
			})
			break
		}
		default:
			sortedTracks = uniqueTracks
			break
	}

	const metricSorts = [
		'playCount',
		'popularity',
		'artistMonthlyListeners',
		'releaseDate',
		'trueReleaseDate',
		'artistReleaseDate',
		'averageColor',
		'energyWave',
		'tempo',
		'energy',
		'danceability',
		'valence',
		'acousticness',
		'instrumentalness',
		'key',
		'tasteMatch',
	]
	if (metricSorts.includes(sortType)) {
		const matched = sortedTracks.filter((t) => !t._isUnmatchedLocal)
		const unmatched = sortedTracks.filter((t) => t._isUnmatchedLocal)
		if (unmatched.length > 0) {
			sortedTracks = [...matched, ...unmatched]
		}
	}
	sortedTracks.forEach((t) => {
		if (t._originalLocalUri) {
			t.uri = t._originalLocalUri
		}
	})

	return {
		trackUris: sortedTracks.map((t) => t.uri),
		newUsedUrisBySource,
	}
}
