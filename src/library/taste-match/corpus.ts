import { parsePlayCount } from '../../spotify/metadata/binary.ts'
import type {
	MetadataClient,
	MetadataEntityExtension,
	MetadataQuery,
	MetadataResponse,
} from '../../spotify/metadata/types.ts'
import type { ProgressCallback } from '../batch.ts'
import { fetchMetadataWithTimeout } from '../effects.ts'
import type { createGenreCatalog } from '../genres/catalog.ts'
import {
	readNativeTrackGenres,
	SPOTIFY_TRACK_GENRE_MIN_SCORE,
} from '../genres/native-track.ts'
import type { createNativeTrackGenres } from '../genres/native-track.ts'
import { hasMetadataEntity } from '../metadata/core.ts'
import type { TrackCacheData } from '../metadata/track-utils.ts'
import { firstNonempty } from '../track-format.ts'
import { getHierarchicalTokens } from './genres.ts'
import type {
	Affinity,
	CorpusMetadata,
	CorpusTrack,
	MatchProgress,
	ScoredGenre,
	TasteFeatures,
	TasteTrack,
} from './types.ts'

type GenreCatalog = ReturnType<typeof createGenreCatalog>
type NativeGenres = ReturnType<typeof createNativeTrackGenres>
type GenreConcepts = NonNullable<ReturnType<typeof readNativeTrackGenres>>
type CacheMetadata = Pick<TrackCacheData, 'external_ids'>
type TopRange = 'long_term' | 'medium_term' | 'short_term'
type WeightedTrack = { track: TasteTrack; weight: number; isTopTrack: boolean }

export type ReadTrackMetadata = (
	store: 'trackMetadata',
	ids: ReadonlyArray<string>,
	maxAge?: number
) => Promise<ReadonlyMap<string, CacheMetadata | null>>

export type TasteCorpusDependencies = {
	idb: { getMany: ReadTrackMetadata }
	catalog: Pick<
		GenreCatalog,
		'isCountryOnly' | 'mapAndNormalizeGenres' | 'resolveMappedGenreScore'
	>
	native: Pick<
		NativeGenres,
		| 'nativeSpotifyTrackGenreCache'
		| 'setNativeTrackGenreCache'
		| 'fetchNativeSpotifyTrackGenresBatch'
	>
	getTopItems: (
		type: 'tracks',
		range: TopRange,
		limit: number
	) => Promise<ReadonlyArray<TasteTrack>>
	getLikedSongs: () => Promise<Array<TasteTrack>>
	getBatchTrackStats: (
		ids: Array<string>,
		progress: ProgressCallback
	) => Promise<Partial<Record<string, TasteFeatures>>>
	getMetadataClient: () => MetadataClient | null
	fetchPlayCountsBatchNew: (
		uris: ReadonlyArray<string>
	) => Promise<ReadonlyMap<string, number>>
	shuffleArray: (tracks: Array<TasteTrack>) => Array<TasteTrack>
	isLocal: (uri: string) => boolean
}

const BUNDLED_METADATA_BATCH = 1000

function trackId(track: TasteTrack) {
	return firstNonempty(track.id) ?? track.uri.split(':')[2]
}

export function createTasteCorpusReader({
	idb,
	catalog,
	native,
	getTopItems,
	getLikedSongs,
	getBatchTrackStats,
	getMetadataClient,
	fetchPlayCountsBatchNew,
	shuffleArray,
	isLocal,
}: TasteCorpusDependencies) {
	const {
		nativeSpotifyTrackGenreCache,
		setNativeTrackGenreCache,
		fetchNativeSpotifyTrackGenresBatch,
	} = native

	async function readPlaysAndGenres(
		uris: Array<string>,
		progress: MatchProgress
	) {
		const playCounts = new Map<string, number>()
		const nativeGenres = new Map<string, GenreConcepts>()
		const client = getMetadataClient()

		if (client && uris.length > 0) {
			for (let i = 0; i < uris.length; i += BUNDLED_METADATA_BATCH) {
				const batch = uris.slice(i, i + BUNDLED_METADATA_BATCH)
				const missingGenres = batch.filter((uri) => {
					const cached = nativeSpotifyTrackGenreCache.get(uri)
					if (!cached) return true
					nativeGenres.set(uri, cached)
					return false
				})
				try {
					const extensionQuery = [{ extensionKind: 185, entityUri: batch }]
					if (missingGenres.length > 0) {
						extensionQuery.push({ extensionKind: 6, entityUri: missingGenres })
					}
					const response = await fetchMetadataWithTimeout<
						MetadataQuery,
						MetadataResponse | null
					>(client, {
						extensionQuery,
					})

					const plays = response?.extension?.find(
						(entry) => entry.extensionKind === 185
					)
					for (const item of plays?.entityExtension ?? []) {
						if (!hasMetadataEntity(item)) continue
						const count = parsePlayCount(item.extensionData.value)
						if (count !== null && Number.isFinite(count) && count >= 0) {
							playCounts.set(item.entityUri, count)
						}
					}

					const genres = response?.extension?.find(
						(entry) => entry.extensionKind === 6
					)
					const genreItems: ReadonlyArray<MetadataEntityExtension | null> =
						genres?.entityExtension ?? []
					for (const item of genreItems) {
						if (!item?.entityUri) continue
						const concepts = readNativeTrackGenres(item)
						if (concepts) {
							nativeGenres.set(item.entityUri, concepts)
							setNativeTrackGenreCache(item.entityUri, concepts)
						}
					}
				} catch {
					const [plays, genres] = await Promise.all([
						fetchPlayCountsBatchNew(batch).catch(
							() => new Map<string, number>()
						),
						missingGenres.length > 0
							? fetchNativeSpotifyTrackGenresBatch(missingGenres).catch(
									() => new Map<string, GenreConcepts>()
								)
							: new Map<string, GenreConcepts>(),
					])
					plays.forEach((value, uri) => playCounts.set(uri, value))
					genres.forEach((value, uri) => nativeGenres.set(uri, value))
				}
				progress(
					`Enriching ${Math.min(100, Math.floor(((i + batch.length) / uris.length) * 100))}%`
				)
			}
		} else {
			progress('Plays...')
			for (let i = 0; i < uris.length; i += 500) {
				const batch = uris.slice(i, i + 500)
				const counts = await fetchPlayCountsBatchNew(batch).catch(
					() => new Map<string, number>()
				)
				counts.forEach((value, uri) => playCounts.set(uri, value))
				progress(`Plays ${Math.floor((i / uris.length) * 100)}%`)
			}
			progress('Genres...')
			for (let i = 0; i < uris.length; i += 1000) {
				const batch = uris.slice(i, i + 1000)
				const genres = await fetchNativeSpotifyTrackGenresBatch(batch).catch(
					() => new Map<string, GenreConcepts>()
				)
				genres.forEach((value, uri) => nativeGenres.set(uri, value))
				progress(`Genres ${Math.floor((i / uris.length) * 100)}%`)
			}
		}
		return { playCounts, nativeGenres }
	}

	function expandGenres(concepts: GenreConcepts): Array<ScoredGenre> {
		const eligible = concepts.filter(
			({ name, score }) =>
				score >= SPOTIFY_TRACK_GENRE_MIN_SCORE && !catalog.isCountryOnly(name)
		)
		const mapped = catalog.mapAndNormalizeGenres(
			eligible.map(({ name }) => ({ name, source: 'spotify_track' }))
		)
		const scores = new Map<string, number>()
		for (const { name } of mapped) {
			const baseScore = catalog.resolveMappedGenreScore(name, eligible, 0.5)
			for (const token of getHierarchicalTokens(name)) {
				scores.set(
					token.name,
					Math.max(scores.get(token.name) ?? 0, baseScore * token.weight)
				)
			}
		}
		return Array.from(scores, ([name, score]) => ({ name, score }))
	}

	return async function readTasteCorpus(
		progress: MatchProgress,
		cachedEnrichment: ReadonlyMap<string, CorpusMetadata>,
		fullRebuild: boolean
	) {
		progress('History...')
		const [topLong, topMedium, topShort, allLiked] = await Promise.all([
			getTopItems('tracks', 'long_term', 250),
			getTopItems('tracks', 'medium_term', 150),
			getTopItems('tracks', 'short_term', 100),
			getLikedSongs(),
		])
		const liked =
			allLiked.length > 10000
				? shuffleArray(allLiked).slice(0, 10000)
				: allLiked
		const likedUris = new Set<string>()
		const tracks = new Map<
			string,
			{ track: TasteTrack; pools: number; baseWeight: number }
		>()
		const now = Date.now()
		for (const track of liked) {
			likedUris.add(track.uri)
			const daysAgo =
				(now - new Date(firstNonempty(track.addedAt) ?? now).getTime()) /
				86400000
			const recency = 0.5 + 0.5 * Math.exp(-daysAgo / 365)
			tracks.set(track.uri, { track, pools: 1, baseWeight: recency })
		}

		const topIds = [
			...new Set(
				[...topShort, ...topMedium, ...topLong].map(trackId).filter(Boolean)
			),
		]
		const topMetadata = await idb.getMany('trackMetadata', topIds)
		const topIsrc = (track: TasteTrack) =>
			firstNonempty(
				track.external_ids?.isrc,
				track.track?.external_ids?.isrc,
				topMetadata.get(trackId(track))?.external_ids?.isrc
			)
		const personalAffinityMap: Affinity = { uris: {}, isrcs: {} }
		for (const track of topShort) {
			personalAffinityMap.uris[track.uri] = 1
			const isrc = topIsrc(track)
			if (isrc) personalAffinityMap.isrcs[isrc] = 1
		}
		const addAffinity = (top: ReadonlyArray<TasteTrack>, affinity: number) => {
			for (const track of top) {
				if (!personalAffinityMap.uris[track.uri]) {
					personalAffinityMap.uris[track.uri] = affinity
				}
				const isrc = topIsrc(track)
				if (isrc && !personalAffinityMap.isrcs[isrc]) {
					personalAffinityMap.isrcs[isrc] = affinity
				}
			}
		}
		addAffinity(topMedium, 0.8)
		addAffinity(topLong, 0.6)

		const topUris = new Set<string>()
		function addTopPool(
			top: ReadonlyArray<TasteTrack>,
			multiplier: number,
			maxRank: number
		) {
			top.forEach((track, index) => {
				topUris.add(track.uri)
				const weight = multiplier * Math.exp(-index / (maxRank * 0.5))
				const entry = tracks.get(track.uri)
				if (entry) {
					entry.pools++
					entry.baseWeight += weight
				} else {
					tracks.set(track.uri, { track, pools: 1, baseWeight: weight })
				}
			})
		}
		addTopPool(topLong, 2, 250)
		addTopPool(topMedium, 1.5, 150)
		addTopPool(topShort, 1.2, 100)

		const corpus: Array<WeightedTrack> = []
		for (const [uri, entry] of tracks) {
			if (isLocal(uri)) continue
			const overlap = 1 + 0.15 * (entry.pools - 1)
			const weight = entry.baseWeight * overlap * (likedUris.has(uri) ? 1 : 0.6)
			corpus.push({ track: entry.track, weight, isTopTrack: topUris.has(uri) })
		}

		const shouldEnrich = ({ track, isTopTrack }: WeightedTrack) =>
			fullRebuild || isTopTrack || !cachedEnrichment.has(track.uri)
		const toEnrich = corpus.filter(shouldEnrich)
		let stats: Partial<Record<string, TasteFeatures>> = {}
		let playCounts = new Map<string, number>()
		let nativeGenres = new Map<string, GenreConcepts>()
		if (toEnrich.length > 0) {
			progress('Details...')
			stats = await getBatchTrackStats(
				toEnrich.map(({ track }) => trackId(track)),
				(percent) => progress(`Stats ${Math.floor(percent)}%`)
			)
			progress('Plays & Genres...')
			const uris = toEnrich
				.map(({ track }) => track.uri)
				.filter((uri) => uri.startsWith('spotify:track:'))
			const metadata = await readPlaysAndGenres(uris, progress)
			playCounts = metadata.playCounts
			nativeGenres = metadata.nativeGenres
		}

		let totalWeight = 0
		const enrichedCorpus: Array<CorpusTrack> = []
		const updatedEnrichment = new Map<string, CorpusMetadata>()
		for (const item of corpus) {
			const uri = item.track.uri
			const cached = cachedEnrichment.get(uri)
			let data: CorpusMetadata
			if (!shouldEnrich(item)) {
				data = cached!
			} else {
				const features = stats[trackId(item.track)] ?? cached?.features
				if (features?.energy == null) continue
				const concepts = nativeGenres.get(uri)
				data = {
					features,
					playCount: playCounts.get(uri) ?? cached?.playCount ?? 0,
					genres: concepts?.length
						? expandGenres(concepts)
						: (cached?.genres ?? []),
				}
			}
			enrichedCorpus.push({ ...data, weight: item.weight })
			totalWeight += item.weight
			updatedEnrichment.set(uri, data)
		}
		for (const item of enrichedCorpus) item.weight /= totalWeight
		return { enrichedCorpus, updatedEnrichment, personalAffinityMap }
	}
}
