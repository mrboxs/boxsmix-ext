import type { ProgressCallback } from '../batch.ts'
import { CACHE_EXPIRE_METADATA } from '../metadata/cache.ts'
import type { CoreTrackMetadata } from '../metadata/core.ts'
import {
	getTrackExternalIds,
	mergeTrackCacheData,
} from '../metadata/track-utils.ts'
import type { TrackCacheData } from '../metadata/track-utils.ts'
import { firstNonempty } from '../track-format.ts'
import { reconcileArtistAlbums } from './artist-albums.ts'
import { createDuplicateRanking, isChronologicalSort } from './keepers.ts'
import {
	describeTrack,
	matchesByIsrc,
	matchesByTitle,
	matchesPerformanceVersion,
} from './matching.ts'
import type { DeduplicationTrack } from './types.ts'

const METADATA_BATCH_SIZE = 1000
const HTTP_FALLBACK_BATCH_SIZE = 50
const TRACKS_PER_YIELD = 200
const MATCHES_PER_YIELD = 2500

type IsrcMetadata = Partial<Pick<CoreTrackMetadata, 'isrc' | 'popularity'>>
type DeduplicationDependencies = {
	idb: {
		getMany: (
			store: 'trackMetadata',
			ids: ReadonlyArray<string>,
			expiry: number
		) => Promise<Map<string, TrackCacheData | null>>
		set: (store: 'trackMetadata', id: string, track: TrackCacheData) => unknown
	}
	fetchCoreMetadataBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, IsrcMetadata>>
	fetchInternalTrackMetadataHttp: (
		id: string
	) => Promise<(TrackCacheData & { id: string }) | null>
	isLocal: (uri: string) => boolean
	ensureLikedSongsIndex: () => Promise<unknown>
	getTrackLikedRank: (track: DeduplicationTrack) => number
	keepsTrackVersions: (
		candidate: DeduplicationTrack,
		existing: DeduplicationTrack
	) => boolean
	fastYield: () => Promise<unknown>
}

function addToBucket<Key, Track>(
	buckets: Map<Key, Array<Track>>,
	key: Key,
	track: Track
) {
	const bucket = buckets.get(key)
	if (bucket) bucket.push(track)
	else buckets.set(key, [track])
}

export function createTrackDeduplication({
	idb,
	fetchCoreMetadataBatch,
	fetchInternalTrackMetadataHttp,
	isLocal,
	ensureLikedSongsIndex,
	getTrackLikedRank,
	keepsTrackVersions,
	fastYield,
}: DeduplicationDependencies) {
	const { sortCandidates, compareDuplicateKeepers } =
		createDuplicateRanking(getTrackLikedRank)

	async function loadMetadata(tracks: ReadonlyArray<DeduplicationTrack>) {
		const spotifyTracks = tracks.filter((track) =>
			track.uri.startsWith('spotify:track:')
		)
		const ids = [
			...new Set(spotifyTracks.map((track) => track.uri.split(':')[2])),
		]
		const metadata = await idb.getMany(
			'trackMetadata',
			ids,
			CACHE_EXPIRE_METADATA
		)
		const missingIds = ids.filter((id) => !metadata.get(id)?.external_ids?.isrc)
		for (let i = 0; i < missingIds.length; i += METADATA_BATCH_SIZE) {
			const batch = missingIds.slice(i, i + METADATA_BATCH_SIZE)
			const uris = batch.map((id) => 'spotify:track:' + id)
			try {
				const fetched = await fetchCoreMetadataBatch(uris)
				for (const id of batch) {
					const incoming = fetched.get('spotify:track:' + id)
					if (!incoming?.isrc) continue

					const cached = metadata.get(id)
					// oxlint-disable-next-line typescript/prefer-nullish-coalescing -- Older cache rows can contain falsy placeholders.
					const existing: TrackCacheData = cached || { id }
					const externalIds = getTrackExternalIds(existing)
					externalIds.isrc = incoming.isrc
					existing.external_ids = externalIds
					if (incoming.popularity != null) {
						existing.popularity = incoming.popularity
					}
					metadata.set(id, existing)
				}
			} catch (error) {
				console.warn(
					'[BoxsMix] Fast ISRC fetch failed during deduplication',
					error
				)
				await Promise.all(
					batch.slice(0, HTTP_FALLBACK_BATCH_SIZE).map(async (id) => {
						const incoming = await fetchInternalTrackMetadataHttp(id)
						if (!incoming) return

						const existing = metadata.get(id)
						const merged = mergeTrackCacheData(
							existing,
							incoming,
							!existing?.album?.album_type
						)
						metadata.set(incoming.id, merged)
						idb.set('trackMetadata', incoming.id, merged)
					})
				)
			}
		}
		for (const track of spotifyTracks) {
			if (!track.isrc) {
				const isrc = metadata.get(track.uri.split(':')[2])?.external_ids?.isrc
				if (isrc) track.isrc = isrc
			}
		}
		return metadata
	}

	async function deduplicateTracks<Track extends DeduplicationTrack>(
		tracks: Array<Track>,
		force = false,
		artistContext = false,
		updateProgress?: ProgressCallback,
		sortType: string | null = null
	): Promise<{ unique: Array<Track>; removed: Array<Track> }> {
		if (!force && !artistContext) return { unique: tracks, removed: [] }

		await ensureLikedSongsIndex()
		const metadata = await loadMetadata(tracks)
		const sorted = sortCandidates(tracks, artistContext, sortType)
		const profiles = new Map<Track, ReturnType<typeof describeTrack>>()
		for (const track of sorted) {
			const id = isLocal(track.uri) ? null : track.uri.split(':')[2]
			const isrc = id
				? firstNonempty(
						metadata.get(id)?.external_ids?.isrc,
						track.track?.external_ids?.isrc
					)
				: null
			profiles.set(track, describeTrack(track, isrc ?? null))
		}

		const unique: Array<Track> = []
		const removed: Array<Track> = []
		const wordBuckets = new Map<string, Array<Track>>()
		const fallbackBucket: Array<Track> = []
		const isrcBuckets = new Map<string, Array<Track>>()

		const canRemove = (candidate: Track, existing: Track, sameIsrc: boolean) =>
			(sameIsrc || matchesPerformanceVersion(candidate, existing)) &&
			(sortType !== 'excludeByPlaylist' ||
				Boolean(candidate._isExclusion) ||
				Boolean(existing._isExclusion)) &&
			(!artistContext || !keepsTrackVersions(candidate, existing))

		for (const [index, candidate] of sorted.entries()) {
			if (index > 0 && index % TRACKS_PER_YIELD === 0) {
				await fastYield()
				updateProgress?.(Math.floor((index / sorted.length) * 100))
			}
			if (isLocal(candidate.uri)) {
				unique.push(candidate)
				continue
			}

			const profile = profiles.get(candidate)!
			const { tokens, isrc } = profile
			const possibleMatches = new Set<Track>()
			if (tokens.length === 0) {
				for (const existing of fallbackBucket) possibleMatches.add(existing)
			} else {
				for (const word of tokens) {
					for (const existing of wordBuckets.get(word) ?? []) {
						possibleMatches.add(existing)
					}
				}
			}

			let keeper: Track | undefined
			let matchesChecked = 0
			for (const existing of possibleMatches) {
				if (matchesChecked > 0 && matchesChecked % MATCHES_PER_YIELD === 0) {
					await fastYield()
				}
				matchesChecked++
				const existingProfile = profiles.get(existing)!
				if (
					matchesByTitle(
						profile,
						existingProfile,
						candidate.playCount,
						existing.playCount
					) &&
					canRemove(
						candidate,
						existing,
						Boolean(isrc && isrc === existingProfile.isrc)
					)
				) {
					keeper = existing
					break
				}
			}

			if (!keeper && isrc) {
				for (const existing of isrcBuckets.get(isrc) ?? []) {
					if (
						matchesByIsrc(
							profile,
							profiles.get(existing)!,
							candidate.playCount,
							existing.playCount
						) &&
						canRemove(candidate, existing, true)
					) {
						keeper = existing
						break
					}
				}
			}

			if (keeper) {
				candidate._keptTrack = keeper
				removed.push(candidate)
			} else {
				unique.push(candidate)
				if (isrc) addToBucket(isrcBuckets, isrc, candidate)
				if (tokens.length === 0) {
					fallbackBucket.push(candidate)
				} else {
					for (const word of tokens) addToBucket(wordBuckets, word, candidate)
				}
			}
		}

		const tracksToKeep = artistContext
			? reconcileArtistAlbums(unique, removed, isChronologicalSort(sortType))
			: unique
		const seenUris = new Set<string>()
		const result: Array<Track> = []
		for (const track of tracksToKeep) {
			if (!seenUris.has(track.uri)) {
				seenUris.add(track.uri)
				result.push(track)
			} else if (!removed.includes(track)) {
				removed.push(track)
			}
		}
		return { unique: result, removed }
	}

	return { deduplicateTracks, compareDuplicateKeepers }
}
