import type { createGenreCatalog } from '../genres/catalog.ts'
import { CACHE_EXPIRE_METADATA } from '../metadata/cache.ts'
import { statistics } from '../statistics.ts'
import { firstNonempty } from '../track-format.ts'
import { buildContextProfile, scoreTrackAgainstContext } from './context.ts'
import { createTasteCorpusReader } from './corpus.ts'
import type { TasteCorpusDependencies } from './corpus.ts'
import { createTrackMusicProfile } from './genres.ts'
import { buildTasteProfileClusters } from './profile.ts'
import { scoreTrackAgainstCluster } from './scoring.ts'
import type { TasteScoring } from './scoring.ts'
import type {
	CorpusMetadata,
	MatchProgress,
	StoredTasteProfile,
	TasteCluster,
	TasteProfile,
	TasteTrack,
} from './types.ts'

const PROFILE_KEY = 'boxsmix-taste-profile'
const PROFILE_VERSION = '6'
const UPDATE_INTERVAL = 24 * 60 * 60 * 1000
const FULL_REBUILD_INTERVAL = 30 * UPDATE_INTERVAL

type TasteMatchDependencies = TasteCorpusDependencies & {
	idb: {
		get: (
			store: 'staticData',
			key: string
		) => Promise<StoredTasteProfile | null | undefined>
		set: (
			store: 'staticData',
			key: string,
			record: StoredTasteProfile
		) => Promise<unknown>
	}
	catalog: Pick<
		ReturnType<typeof createGenreCatalog>,
		'normalizeGenre' | 'getNormalizedGenreKey' | 'MOOD_DESCRIPTORS_SET'
	>
	getCurrentUri: () => string | null
	getCurrentPath: () => string | null | undefined
	isLikedSongsPage: (uri: string | null) => boolean
	wait: (milliseconds: number) => Promise<unknown>
	fastYield: () => Promise<unknown>
}
type ScoredTrack<Track> = Track & {
	tasteMatchScore: number
	calibratedTasteMatch: number
}

function calibrateScores<Track>(tracks: Array<ScoredTrack<Track>>) {
	const sorted = [...tracks]
	sorted.sort((a, b) => a.tasteMatchScore - b.tasteMatchScore)
	const count = sorted.length
	if (count === 0) return

	const low = count >= 20 ? Math.floor(count * 0.05) : 0
	const high =
		count >= 20 ? Math.min(count - 1, Math.floor(count * 0.95)) : count - 1
	const minimum = sorted[low].tasteMatchScore
	const maximum = sorted[high].tasteMatchScore
	const range = maximum - minimum
	if (range >= 8) {
		const stretchMin = Math.min(minimum, 20)
		const stretchMax = Math.max(maximum, 85)
		for (const track of sorted) {
			const normalized = statistics.clamp(
				(track.tasteMatchScore - minimum) / range,
				0,
				1
			)
			const stretched = stretchMin + normalized * (stretchMax - stretchMin)
			track.calibratedTasteMatch = statistics.clamp(
				0.7 * track.tasteMatchScore + 0.3 * stretched,
				0,
				100
			)
		}
	}
}

function scoreAcrossClusters(
	track: TasteTrack,
	clusters: ReadonlyArray<TasteCluster>,
	pmiMatrix: TasteProfile['pmiMatrix'],
	maxClusterMass: number,
	scoring: TasteScoring
) {
	const results = clusters.map((cluster) => {
		const result = scoreTrackAgainstCluster(track, cluster, pmiMatrix, scoring)
		const mass = firstNonempty(cluster.mass) ?? 0.01
		const massRatio = Math.min(1, mass / Math.max(0.24, maxClusterMass * 0.75))
		const multiplier = 0.92 + 0.08 * Math.sqrt(massRatio)
		return {
			...result,
			effectiveScore: result.rawScore * result.penalty * multiplier,
		}
	})
	let best = results[0]
	let second = -1
	for (let index = 1; index < results.length; index++) {
		const result = results[index]
		if (result.effectiveScore > best.effectiveScore) {
			second = best.effectiveScore
			best = result
		} else if (result.effectiveScore > second) {
			second = result.effectiveScore
		}
	}

	let score = best.effectiveScore
	if (second >= 70 && best.effectiveScore > 0) {
		const synergy = second / best.effectiveScore
		score += Math.min(3, (second - 68) * 0.12 * synergy)
	}
	if (score >= 65) {
		score += Math.min(4, (firstNonempty(best.noveltyContrib) ?? 0) * 1.5)
	}
	return score
}

export function createTasteMatch(deps: TasteMatchDependencies) {
	const {
		idb,
		catalog,
		getLikedSongs,
		getCurrentUri,
		getCurrentPath,
		isLikedSongsPage,
		wait,
		fastYield,
	} = deps
	const readTasteCorpus = createTasteCorpusReader(deps)
	const moodDescriptors = catalog.MOOD_DESCRIPTORS_SET
	const getTrackMusicProfile = createTrackMusicProfile(catalog)
	const scoring: TasteScoring = {
		moodDescriptors,
		getTrackMusicProfile,
		normalizeGenre: catalog.normalizeGenre,
	}
	let cachedProfile: TasteProfile | null = null
	let building = false

	async function loadCachedProfile() {
		const saved = await idb.get('staticData', PROFILE_KEY)
		if (
			saved?.version === PROFILE_VERSION &&
			Date.now() - saved.ts < UPDATE_INTERVAL
		) {
			cachedProfile = saved.data ?? null
		}
	}

	async function waitForProfile() {
		while (building) await wait(200)
		return cachedProfile
	}

	async function readProfile(progress: MatchProgress) {
		const saved = await idb.get('staticData', PROFILE_KEY)
		const now = Date.now()
		let fullRebuild = true
		let lastFullRebuild = 0
		const cachedEnrichment = new Map<string, CorpusMetadata>()

		if (saved?.version === PROFILE_VERSION) {
			lastFullRebuild = firstNonempty(saved.lastFullRebuildTs) ?? 0
			fullRebuild = now - lastFullRebuild > FULL_REBUILD_INTERVAL
			const needsUpdate = now - saved.ts > UPDATE_INTERVAL
			if (!needsUpdate) {
				cachedProfile = saved.data ?? null
				return cachedProfile
			}
			if (!fullRebuild && Array.isArray(saved.enrichedLikedSongs)) {
				for (const { uri, data } of saved.enrichedLikedSongs) {
					cachedEnrichment.set(uri, data)
				}
			}
		}

		if (building) return waitForProfile()
		building = true
		try {
			const { enrichedCorpus, updatedEnrichment, personalAffinityMap } =
				await readTasteCorpus(progress, cachedEnrichment, fullRebuild)
			progress('Mapping...')
			const { clusters, pmiMatrix } = await buildTasteProfileClusters(
				enrichedCorpus,
				progress,
				{
					...scoring,
					fastYield,
				}
			)
			cachedProfile = { clusters, pmiMatrix, personalAffinityMap }
			const timestamp = Date.now()
			const enrichedLikedSongs = Array.from(
				updatedEnrichment,
				([uri, data]) => ({ uri, data })
			)
			await idb.set('staticData', PROFILE_KEY, {
				version: PROFILE_VERSION,
				ts: timestamp,
				lastFullRebuildTs: fullRebuild ? timestamp : lastFullRebuild,
				data: cachedProfile,
				enrichedLikedSongs,
			})
			return cachedProfile
		} catch (error) {
			console.error('Taste Profile build failed:', error)
			throw error
		} finally {
			building = false
		}
	}

	async function evaluateTasteMatch<Track extends TasteTrack>(
		tracks: ReadonlyArray<Track>,
		progress: MatchProgress
	): Promise<Array<ScoredTrack<Track>>> {
		const profile = await readProfile(progress)
		if (!profile?.clusters?.length) {
			return tracks.map((track) => ({
				...track,
				tasteMatchScore: 50,
				calibratedTasteMatch: 50,
			}))
		}
		const { clusters, pmiMatrix, personalAffinityMap } = profile

		progress('Library...')
		const liked = await getLikedSongs()
		const likedUris = new Set(liked.map((track) => track.uri))
		const likedTrackIds = liked
			.map(({ uri }) => uri.split(':')[2])
			.filter(Boolean)
		const metadata = await idb.getMany(
			'trackMetadata',
			likedTrackIds,
			CACHE_EXPIRE_METADATA
		)
		const likedIsrcs = new Set<string>()
		for (const entry of metadata.values()) {
			const isrc = entry?.external_ids?.isrc
			if (isrc) likedIsrcs.add(isrc)
		}

		progress('Anchoring...')
		const currentUri = getCurrentUri()
		const currentPath = getCurrentPath() ?? ''
		const macroSort =
			tracks.length > 1000 ||
			isLikedSongsPage(currentUri) ||
			currentPath.includes('/collection/tracks') ||
			currentPath.includes('liked')
		const context = macroSort
			? null
			: buildContextProfile(tracks, {
					likedUris,
					likedIsrcs,
					moodDescriptors,
					getTrackMusicProfile,
				})

		const maxClusterMass = Math.max(
			...clusters.map(({ mass }) => firstNonempty(mass) ?? 0.01),
			0.01
		)
		progress('Matching...')
		const scored: Array<ScoredTrack<Track>> = []
		for (const [index, track] of tracks.entries()) {
			if (index % 100 === 0) {
				progress(`Scoring ${Math.floor((index / tracks.length) * 100)}%`)
				await wait(0)
			}

			let score = scoreAcrossClusters(
				track,
				clusters,
				pmiMatrix,
				maxClusterMass,
				scoring
			)
			const id = firstNonempty(track.trackId, track.uri.split(':')[2])
			const isrc = firstNonempty(
				track.isrc,
				track.external_ids?.isrc,
				track.track?.external_ids?.isrc,
				id ? metadata.get(id)?.external_ids?.isrc : undefined
			)
			const affinity =
				personalAffinityMap?.uris?.[track.uri] ??
				(isrc ? personalAffinityMap?.isrcs?.[isrc] : null)
			if (affinity) score = Math.min(100, score + affinity * 8.5)
			score = statistics.clamp(score, 0, 100)
			if (context?.isValid === true) {
				const localScore = scoreTrackAgainstContext(
					track,
					context,
					moodDescriptors,
					getTrackMusicProfile
				)
				score = score * (1 - context.coherence) + localScore * context.coherence
			}
			scored.push({
				...track,
				tasteMatchScore: score,
				calibratedTasteMatch: score,
			})
		}

		calibrateScores(scored)
		return scored
	}

	return { loadCachedProfile, evaluateTasteMatch }
}
