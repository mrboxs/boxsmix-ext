import type { MetadataSyncResponse } from '../../../shared/api/metadata.ts'
import { isArray } from 'effect/Array'
import { isRecord } from '../../spotify/storage.ts'
import {
	cacheSpotifyArtistGenres,
	createArtistGenreRead,
	readArtistGenreRows,
	restoreSpotifyArtistGenres,
} from '../artist-genres.ts'
import type { ArtistGenreRead } from '../artist-genres.ts'
import { boxsmixApi, requestBackend } from '../backend.ts'
import type { ProgressCallback } from '../batch.ts'
import { wait } from '../effects.ts'
import type {
	CollectionGenreRow,
	SharedTrackGenreRow,
} from '../genre-tags/types.ts'
import type { LibraryMetadataCache } from '../metadata/cache.ts'
import { firstNonempty } from '../track-format.ts'

const GENRE_CACHE_URL = `${boxsmixApi}/metadata`
const EVERYNOISE_GATEWAY_URL = `${GENRE_CACHE_URL}/everynoise/`
export const DEEZER_GATEWAY_URL = `${boxsmixApi}/providers/deezer`
export const CACHE_EXPIRE_GENRES = 7 * 24 * 60 * 60 * 1000
export const CACHE_EXPIRE_EVERYNOISE = null

export type TrackGenreCacheRow = CollectionGenreRow &
	SharedTrackGenreRow & {
		isrc?: string | null
		apple_music_genres?: ReadonlyArray<string> | null
		release_date?: number | string | null
		updated_at?: number | string | null
		audio_features?: Record<string, unknown> | null
		_turso_checked?: boolean
		_deezer_checked?: boolean
		_sp_artist_checked?: boolean
		_everynoise_checked?: boolean
		_spotify_track_genre_scores?: Record<string, number> | null
	}

type OptionalIds = ReadonlyArray<string | null | undefined> | null | undefined
type ArtistGenreOptions = {
	includeEveryNoise?: boolean
	includeSpotify?: boolean
}
type TrackGenreRead = ReadonlyMap<string, TrackGenreCacheRow> & {
	_queriedKeys?: ReadonlySet<string>
}
type GenreSyncOptions = ArtistGenreOptions & {
	artistIds?: OptionalIds
	trackIsrcs?: OptionalIds
	trackIds?: OptionalIds
}
type GenreSyncRead = {
	artists: ArtistGenreRead
	tracksByIsrc: TrackGenreRead
	tracksById: TrackGenreRead
}
type DeezerGenreResponse = {
	isNotFound?: boolean
	error?: { code?: number; message?: string | null } | null
	data?: { genres?: { data?: Array<{ name: string }> | null } | null } | null
}
type CachedGenresEntry = { key: string; val: Array<string> }

function uniqueIds(ids: OptionalIds, stripUri = false) {
	return [
		...new Set(
			(ids ?? [])
				.map((id) =>
					stripUri && typeof id === 'string' && id.includes(':')
						? id.split(':').pop()
						: id
				)
				.filter((id): id is string => typeof id === 'string' && id.length > 0)
		),
	]
}

function readEveryNoiseTags(data: unknown, id: string, single: boolean) {
	const raw =
		single && isArray(data) ? data : isRecord(data) ? data[id] : undefined
	return isArray(raw)
		? raw.filter((tag): tag is string => typeof tag === 'string')
		: []
}

function createTrackGenreRead() {
	return Object.assign(new Map<string, TrackGenreCacheRow>(), {
		_queriedKeys: new Set<string>(),
	})
}

function readTrackGenreRows(
	results: Map<string, TrackGenreCacheRow>,
	payload: unknown
) {
	if (!isRecord(payload)) return
	for (const [key, row] of Object.entries(payload)) {
		if (isRecord(row)) results.set(key, row)
	}
}

export function createGenreProviders(idb: LibraryMetadataCache) {
	const artistGenreCache = new Map<string, Array<string>>()

	const sessionGenreCache = new Map<string, TrackGenreCacheRow>()
	const everyNoiseCache = new Map<string, Array<string>>()
	const pendingEveryNoiseFetches = new Map<string, Promise<unknown>>()
	const pendingSpotifyArtistFetches = new Map<string, Promise<unknown>>()
	const tursoPrefetchedTrackCache = new Map<
		string,
		SharedTrackGenreRow | null
	>()

	function rememberPrefetchedTrack(
		key: string,
		row: SharedTrackGenreRow | null
	) {
		tursoPrefetchedTrackCache.set(key, row)
		if (tursoPrefetchedTrackCache.size > 250) {
			const oldest = tursoPrefetchedTrackCache.keys().next()
			if (!oldest.done) tursoPrefetchedTrackCache.delete(oldest.value)
		}
	}

	async function readEveryNoiseGenres(ids: Array<string>) {
		const response = await requestBackend(
			EVERYNOISE_GATEWAY_URL + ids.join(','),
			{ signal: AbortSignal.timeout(11000) }
		)
		if (!response.ok) throw new Error('HTTP ' + response.status)
		const data: unknown = await response.json()
		const entries = ids.map(
			(id) => [id, readEveryNoiseTags(data, id, ids.length === 1)] as const
		)
		return new Map(entries)
	}

	async function getDeezerGenres(
		isrc: string,
		gatewayUrl: string | null = null
	) {
		const MAX_RETRIES = 3
		let retryDelay = 1500

		const baseUrl = (firstNonempty(gatewayUrl) ?? DEEZER_GATEWAY_URL).split(
			'?'
		)[0]

		for (let attempt = 1; ; attempt++) {
			try {
				const requestUrl = `${baseUrl}?isrc=${isrc}`

				const response = await requestBackend(requestUrl)

				if (response.status === 429) throw new Error('Gateway Rate Limit')
				if (!response.ok) {
					throw new Error(`Gateway Error: HTTP ${response.status}`)
				}

				const result = (await response.json()) as DeezerGenreResponse

				if (result.isNotFound) return []

				if (result.error) {
					const msg = result.error.message ?? ''
					if (result.error.code === 800) return []
					if (msg.includes('Quota')) throw new Error('Deezer API Quota')
					throw new Error(`Deezer API Error: ${msg}`)
				}

				const genreData = result.data?.genres?.data
				if (Array.isArray(genreData)) {
					return genreData.flatMap((genre) =>
						genre.name
							.toLowerCase()
							.split('/')
							.map((g) => g.trim())
							.filter((g) => g.length > 0)
					)
				}

				return []
			} catch (error) {
				const message = isRecord(error) ? error.message : undefined
				if (
					typeof message !== 'string' ||
					message.includes('Gateway') ||
					message.includes('Network') ||
					message.includes('Quota')
				) {
					throw error
				}

				if (attempt === MAX_RETRIES) throw error
				await wait(retryDelay)
				retryDelay *= 1.5
			}
		}
	}

	async function getGenresFromTurso(
		identifiers: OptionalIds,
		type: 'ids' | 'isrcs' = 'ids'
	): Promise<TrackGenreRead> {
		const results = createTrackGenreRead()
		if (!identifiers || identifiers.length === 0) return results

		const BATCH_SIZE = 400
		const validId = type === 'isrcs' ? /^[a-zA-Z0-9]{12}$/ : /^[a-zA-Z0-9]{22}$/
		const cleanIds = [
			...new Set<string>(
				identifiers
					.filter((id): id is string => typeof id === 'string')
					.map((id) =>
						type === 'ids' ? id.replace(/^spotify:track:/, '') : id
					)
					.filter((id) => validId.test(id))
			),
		]
		if (cleanIds.length === 0) return results

		const batches: Array<Array<string>> = []
		for (let i = 0; i < cleanIds.length; i += BATCH_SIZE) {
			batches.push(cleanIds.slice(i, i + BATCH_SIZE))
		}

		let idx = 0
		const worker = async () => {
			while (idx < batches.length) {
				const batch = batches[idx++]
				const payload = type === 'isrcs' ? { isrcs: batch } : { ids: batch }
				try {
					const response = await requestBackend(
						`${GENRE_CACHE_URL}/genres/read`,
						{
							method: 'POST',
							headers: { 'Content-Type': 'text/plain' },
							body: JSON.stringify(payload),
						}
					)
					if (!response.ok) {
						const errorText = await response.text()
						console.error(`Gateway error (${response.status}):`, errorText)
						continue
					}
					readTrackGenreRows(results, await response.json())
					for (const id of batch) {
						results._queriedKeys.add(
							type === 'ids' ? `spotify:track:${id}` : id
						)
					}
				} catch (error) {
					console.error(
						`Error fetching genres from Turso gateway (${type}):`,
						error
					)
				}
			}
		}

		await Promise.all(
			Array.from({ length: Math.min(5, batches.length) }, worker)
		)
		return results
	}

	async function getArtistGenresFromTurso(
		artistIds: OptionalIds,
		{
			includeEveryNoise = true,
			includeSpotify = false,
		}: ArtistGenreOptions = {}
	) {
		const results = createArtistGenreRead(includeEveryNoise, includeSpotify)
		if (
			!artistIds ||
			artistIds.length === 0 ||
			(!includeEveryNoise && !includeSpotify)
		) {
			return results
		}
		const BATCH_SIZE = 400
		const cleanIds = uniqueIds(artistIds, true)
		if (cleanIds.length === 0) return results

		const batches: Array<Array<string>> = []
		for (let i = 0; i < cleanIds.length; i += BATCH_SIZE) {
			batches.push(cleanIds.slice(i, i + BATCH_SIZE))
		}

		let idx = 0
		const worker = async () => {
			while (idx < batches.length) {
				const batch = batches[idx++]
				try {
					const payload = {
						ids: batch,
						include_everynoise: includeEveryNoise,
						include_spotify: includeSpotify,
					}
					const response = await requestBackend(
						`${GENRE_CACHE_URL}/artists/read`,
						{
							method: 'POST',
							headers: { 'Content-Type': 'text/plain' },
							body: JSON.stringify(payload),
						}
					)
					if (!response.ok) continue
					readArtistGenreRows(results, batch, await response.json())
				} catch (e) {
					console.warn('[BoxsMix] Failed to fetch artist genres from Turso:', e)
				}
			}
		}

		await Promise.all(
			Array.from({ length: Math.min(5, batches.length) }, worker)
		)
		return results
	}

	function getArtistEveryNoiseFromTurso(artistIds: ReadonlyArray<string>) {
		return getArtistGenresFromTurso(artistIds, {
			includeEveryNoise: true,
			includeSpotify: false,
		})
	}

	function rememberSpotifyArtistGenres(
		artistIds: Iterable<string>,
		result?: ArtistGenreRead | null
	) {
		return idb.setMany(
			'artistGenres',
			cacheSpotifyArtistGenres(artistGenreCache, artistIds, result)
		)
	}

	async function fetchSpotifyArtistGenresFromCache(
		artistIds: OptionalIds,
		preFetchedTursoMap: ArtistGenreRead | null = null
	) {
		const cleanIds = uniqueIds(artistIds, true)
		if (cleanIds.length === 0) return artistGenreCache

		const missingInMem = cleanIds.filter((id) => !artistGenreCache.has(id))
		if (missingInMem.length > 0) {
			const cachedIdb = await idb.getMany(
				'artistGenres',
				missingInMem,
				CACHE_EXPIRE_GENRES
			)
			restoreSpotifyArtistGenres(artistGenreCache, cachedIdb)
		}

		const inFlight = cleanIds.flatMap((id) => {
			const pending = pendingSpotifyArtistFetches.get(id)
			return pending && !artistGenreCache.has(id) ? [pending] : []
		})
		if (inFlight.length > 0) {
			await Promise.allSettled(inFlight)
		}

		const missingInIdb = cleanIds.filter((id) => !artistGenreCache.has(id))
		if (missingInIdb.length > 0) {
			const prefetched = preFetchedTursoMap?.includeSpotify
				? preFetchedTursoMap
				: null
			const fromPrefetch = missingInIdb.filter((id) =>
				prefetched?.queriedIds.has(id)
			)
			const persistedPrefetch = rememberSpotifyArtistGenres(
				fromPrefetch,
				prefetched
			)
			const stillMissing = missingInIdb.filter(
				(id) => !prefetched?.queriedIds.has(id)
			)

			if (stillMissing.length > 0) {
				const fetchPromise = (async () => {
					const tursoResults = await getArtistGenresFromTurso(stillMissing, {
						includeEveryNoise: false,
						includeSpotify: true,
					})
					await rememberSpotifyArtistGenres(stillMissing, tursoResults)
				})()
				stillMissing.forEach((id) =>
					pendingSpotifyArtistFetches.set(id, fetchPromise)
				)
				try {
					await Promise.all([fetchPromise, persistedPrefetch])
				} finally {
					stillMissing.forEach((id) => pendingSpotifyArtistFetches.delete(id))
				}
			} else {
				await persistedPrefetch
			}
		}

		return artistGenreCache
	}

	let metadataSyncSupported = true

	async function syncReadFromTurso({
		artistIds = [],
		includeEveryNoise = false,
		includeSpotify = false,
		trackIsrcs = [],
		trackIds = [],
	}: GenreSyncOptions = {}): Promise<GenreSyncRead> {
		const cleanArtistIds = uniqueIds(artistIds, true)
		const cleanIsrcs = uniqueIds(trackIsrcs)
		const cleanTrackIds = uniqueIds(trackIds, true)
		const wantArtists =
			cleanArtistIds.length > 0 && (includeEveryNoise || includeSpotify)

		const artists = createArtistGenreRead(includeEveryNoise, includeSpotify)
		const tracksByIsrc = createTrackGenreRead()
		const tracksById = createTrackGenreRead()

		if (!wantArtists && cleanIsrcs.length === 0 && cleanTrackIds.length === 0) {
			return { artists, tracksByIsrc, tracksById }
		}

		if (
			metadataSyncSupported &&
			cleanArtistIds.length <= 400 &&
			cleanIsrcs.length <= 400 &&
			cleanTrackIds.length <= 400
		) {
			try {
				const response = await requestBackend(`${GENRE_CACHE_URL}/sync/read`, {
					method: 'POST',
					headers: { 'Content-Type': 'text/plain' },
					body: JSON.stringify({
						artist_ids: wantArtists ? cleanArtistIds : [],
						include_everynoise: includeEveryNoise,

						include_spotify: includeSpotify,
						track_isrcs: cleanIsrcs,
						track_ids: cleanTrackIds,
					}),
				})
				if (response.status === 404) {
					metadataSyncSupported = false
				} else {
					if (!response.ok) return { artists, tracksByIsrc, tracksById }
					const data = (await response.json()) as MetadataSyncResponse
					if (wantArtists) {
						readArtistGenreRows(artists, cleanArtistIds, data.artists)
					}
					if (cleanIsrcs.length > 0) {
						readTrackGenreRows(tracksByIsrc, data.tracks_by_isrc)
						for (const id of cleanIsrcs) tracksByIsrc._queriedKeys.add(id)
					}
					if (cleanTrackIds.length > 0) {
						readTrackGenreRows(tracksById, data.tracks_by_id)
						for (const id of cleanTrackIds) {
							tracksById._queriedKeys.add(`spotify:track:${id}`)
						}
					}
					return { artists, tracksByIsrc, tracksById }
				}
			} catch (e) {
				console.warn('[BoxsMix] Failed to sync read genres from Turso:', e)
				return { artists, tracksByIsrc, tracksById }
			}
		}

		const [fbArtists, fbIsrc, fbId] = await Promise.all([
			wantArtists
				? getArtistGenresFromTurso(cleanArtistIds, {
						includeEveryNoise,
						includeSpotify,
					})
				: Promise.resolve(artists),
			cleanIsrcs.length > 0
				? getGenresFromTurso(cleanIsrcs, 'isrcs')
				: Promise.resolve(tracksByIsrc),
			cleanTrackIds.length > 0
				? getGenresFromTurso(cleanTrackIds, 'ids')
				: Promise.resolve(tracksById),
		])
		return { artists: fbArtists, tracksByIsrc: fbIsrc, tracksById: fbId }
	}

	async function fetchEveryNoiseArtistGenres(
		artistIds: OptionalIds,
		onProgress: ProgressCallback | null = null,
		preFetchedTursoMap: ArtistGenreRead | null = null
	) {
		const ids = uniqueIds(artistIds)
		if (ids.length === 0) {
			onProgress?.(100)
			return everyNoiseCache
		}

		const missingInMem = ids.filter((id) => !everyNoiseCache.has(id))
		if (missingInMem.length > 0) {
			const cachedIdb = await idb.getMany(
				'everyNoiseArtistTags',
				missingInMem,
				CACHE_EXPIRE_EVERYNOISE
			)
			cachedIdb.forEach((val, key) => {
				if (Array.isArray(val)) everyNoiseCache.set(key, val)
			})
		}

		const inFlight = ids.flatMap((id) => {
			const pending = pendingEveryNoiseFetches.get(id)
			return pending && !everyNoiseCache.has(id) ? [pending] : []
		})
		if (inFlight.length > 0) {
			await Promise.allSettled(inFlight)
		}

		const missingInIdb = ids.filter((id) => !everyNoiseCache.has(id))
		if (missingInIdb.length > 0) {
			const prefetched = preFetchedTursoMap?.includeEveryNoise
				? preFetchedTursoMap
				: null
			const idsForTurso = missingInIdb.filter(
				(id) => !prefetched?.queriedIds.has(id)
			)
			const fetchedTurso =
				idsForTurso.length > 0
					? await getArtistEveryNoiseFromTurso(idsForTurso)
					: null
			const idbEntriesFromTurso: Array<CachedGenresEntry> = []
			missingInIdb.forEach((id) => {
				const val = prefetched?.queriedIds.has(id)
					? prefetched.rows.get(id)
					: fetchedTurso?.rows.get(id)
				if (Array.isArray(val?.genres)) {
					everyNoiseCache.set(id, val.genres)
					idbEntriesFromTurso.push({ key: id, val: val.genres })
				}
			})
			if (idbEntriesFromTurso.length > 0) {
				await idb.setMany('everyNoiseArtistTags', idbEntriesFromTurso)
			}
		}

		const missingEverywhere = ids.filter((id) => !everyNoiseCache.has(id))
		if (missingEverywhere.length > 0) {
			const idbEntriesFromGw: Array<CachedGenresEntry> = []
			const chunks: Array<Array<string>> = []
			for (let i = 0; i < missingEverywhere.length; i += 50) {
				chunks.push(missingEverywhere.slice(i, i + 50))
			}

			let processedCount = 0
			let chunkIndex = 0
			const CONCURRENCY = Math.min(6, chunks.length)

			const processChunk = async (batch: ReadonlyArray<string>) => {
				const sortedBatch = [...batch]
				sortedBatch.sort()
				const idsString = sortedBatch.join(',')
				let data: unknown = null

				for (let attempt = 0; attempt < 2; attempt++) {
					try {
						const res = await requestBackend(
							`${EVERYNOISE_GATEWAY_URL}${idsString}`,
							{ signal: AbortSignal.timeout(16000) }
						)
						if (res.ok) {
							data = await res.json()
							break
						}
					} catch {
						if (attempt === 0) await wait(250)
					}
				}

				sortedBatch.forEach((artistId) => {
					if (data !== null) {
						const rawGenres = readEveryNoiseTags(
							data,
							artistId,
							sortedBatch.length === 1
						)
						everyNoiseCache.set(artistId, rawGenres)
						idbEntriesFromGw.push({ key: artistId, val: rawGenres })
					} else {
						everyNoiseCache.set(artistId, [])
					}
				})

				processedCount += sortedBatch.length
				onProgress?.(
					Math.round((processedCount / missingEverywhere.length) * 100)
				)
			}

			const worker = async () => {
				while (chunkIndex < chunks.length) {
					const batch = chunks[chunkIndex++]
					const batchPromise = processChunk(batch)
					batch.forEach((id) => pendingEveryNoiseFetches.set(id, batchPromise))
					try {
						await batchPromise
					} finally {
						batch.forEach((id) => pendingEveryNoiseFetches.delete(id))
					}
				}
			}

			await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))

			if (idbEntriesFromGw.length > 0) {
				await idb.setMany('everyNoiseArtistTags', idbEntriesFromGw)
			}
		}

		onProgress?.(100)
		return everyNoiseCache
	}

	return {
		artistGenreCache,
		everyNoiseCache,
		pendingEveryNoiseFetches,
		pendingSpotifyArtistFetches,
		sessionGenreCache,
		tursoPrefetchedTrackCache,
		fetchEveryNoiseArtistGenres,
		fetchSpotifyArtistGenresFromCache,
		getArtistGenresFromTurso,
		getDeezerGenres,
		getGenresFromTurso,
		readEveryNoiseGenres,
		rememberPrefetchedTrack,
		rememberSpotifyArtistGenres,
		syncReadFromTurso,
	}
}
