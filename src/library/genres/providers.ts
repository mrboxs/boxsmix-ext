import type {
	ArtistGenreRows,
	MetadataSyncResponse,
} from '../../../shared/api/metadata.ts'
import type { ClientData } from '../../spotify/host.ts'
import {
	cacheSpotifyArtistGenres,
	createArtistGenreRead,
	readArtistGenreRows,
	restoreSpotifyArtistGenres,
} from '../artist-genres.ts'
import type { ArtistGenreRead } from '../artist-genres.ts'
import { boxsmixApi, requestBackend } from '../backend.ts'
import { wait } from '../effects.ts'
import type { SharedTrackGenreRow } from '../genre-tags/types.ts'
import type { LibraryMetadataCache } from '../metadata/cache.ts'

const GENRE_CACHE_URL = `${boxsmixApi}/metadata`
const EVERYNOISE_GATEWAY_URL = `${GENRE_CACHE_URL}/everynoise/`
export const DEEZER_GATEWAY_URL = `${boxsmixApi}/providers/deezer`
export const CACHE_EXPIRE_GENRES = 7 * 24 * 60 * 60 * 1000
export const CACHE_EXPIRE_EVERYNOISE = null

export function createGenreProviders(idb: LibraryMetadataCache) {
	const artistGenreCache = new Map<string, Array<string>>()

	const sessionGenreCache = new Map()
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
			tursoPrefetchedTrackCache.delete(
				tursoPrefetchedTrackCache.keys().next().value
			)
		}
	}

	async function readEveryNoiseGenres(ids: Array<string>) {
		const response = await requestBackend(
			EVERYNOISE_GATEWAY_URL + ids.join(','),
			{ signal: AbortSignal.timeout(11000) }
		)
		if (!response.ok) throw new Error('HTTP ' + response.status)
		const data = (await response.json()) as
			| ReadonlyArray<unknown>
			| Record<string, unknown>
			| null
		const entries = ids.map((id) => {
			const raw: unknown =
				ids.length === 1 && Array.isArray(data) ? data : data?.[id]
			const genres = Array.isArray(raw)
				? raw.filter((tag): tag is string => typeof tag === 'string')
				: []
			return [id, genres] as const
		})
		return new Map(entries)
	}

	async function getDeezerGenres(isrc, gatewayUrl = null) {
		const MAX_RETRIES = 3
		let retryDelay = 1500

		let rawGatewayUrl = gatewayUrl || DEEZER_GATEWAY_URL
		let baseUrl = rawGatewayUrl.split('?')[0]

		for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
			try {
				const requestUrl = `${baseUrl}?isrc=${isrc}`

				const response = await requestBackend(requestUrl)

				if (response.status === 429) throw new Error('Gateway Rate Limit')
				if (!response.ok)
					throw new Error(`Gateway Error: HTTP ${response.status}`)

				const result = await response.json()

				if (result.isNotFound) return []

				if (result.error) {
					const msg = result.error.message || ''
					if (result.error.code === 800) return []
					if (msg.includes('Quota')) throw new Error('Deezer API Quota')
					throw new Error(`Deezer API Error: ${msg}`)
				}

				const genreData = result.data?.genres?.data
				if (genreData && Array.isArray(genreData)) {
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
				if (
					error.message.includes('Gateway') ||
					error.message.includes('Network') ||
					error.message.includes('Quota')
				) {
					throw error
				}

				if (attempt === MAX_RETRIES) throw error
				await wait(retryDelay)
				retryDelay *= 1.5
			}
		}
	}

	async function getGenresFromTurso(identifiers, type = 'ids') {
		const results = new Map() as Map<string, ClientData> & {
			_queriedKeys?: Set<string>
		}
		results._queriedKeys = new Set<ClientData>()
		if (!identifiers || identifiers.length === 0) return results

		const BATCH_SIZE = 400
		const validId = type === 'isrcs' ? /^[a-zA-Z0-9]{12}$/ : /^[a-zA-Z0-9]{22}$/
		const cleanIds = [
			...new Set<string>(
				identifiers
					.filter((id) => typeof id === 'string')
					.map((id) =>
						type === 'ids' ? id.replace(/^spotify:track:/, '') : id
					)
					.filter((id) => validId.test(id))
			),
		]
		if (cleanIds.length === 0) return results

		const batches = []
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
					const data = await response.json()
					for (const key in data) results.set(key, data[key])
					for (let j = 0; j < batch.length; j++) {
						results._queriedKeys.add(
							type === 'ids' ? `spotify:track:${batch[j]}` : batch[j]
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
		artistIds,
		{ includeEveryNoise = true, includeSpotify = false } = {}
	) {
		const results = createArtistGenreRead(includeEveryNoise, includeSpotify)
		if (
			!artistIds ||
			artistIds.length === 0 ||
			(!includeEveryNoise && !includeSpotify)
		)
			return results
		const BATCH_SIZE = 400
		const cleanIds = [
			...new Set<ClientData>(
				artistIds
					.map((id) => (id?.includes(':') ? id.split(':').pop() : id))
					.filter(Boolean)
			),
		]
		if (cleanIds.length === 0) return results

		const batches = []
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
					readArtistGenreRows(
						results,
						batch,
						(await response.json()) as ArtistGenreRows
					)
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

	async function getArtistEveryNoiseFromTurso(artistIds) {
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
		artistIds,
		preFetchedTursoMap: ArtistGenreRead | null = null
	) {
		const cleanIds = [
			...new Set<ClientData>(
				(artistIds || [])
					.map((id) =>
						typeof id === 'string' && id.includes(':')
							? id.split(':').pop()
							: id
					)
					.filter(Boolean)
			),
		]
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

		const inFlight = cleanIds.filter(
			(id) => !artistGenreCache.has(id) && pendingSpotifyArtistFetches.has(id)
		)
		if (inFlight.length > 0) {
			await Promise.allSettled(
				inFlight.map((id) => pendingSpotifyArtistFetches.get(id))
			)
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
	} = {}) {
		const cleanArtistIds = [
			...new Set(
				(artistIds || [])
					.map((id) => (id?.includes(':') ? id.split(':').pop() : id))
					.filter(Boolean)
			),
		]
		const cleanIsrcs = [...new Set((trackIsrcs || []).filter(Boolean))]
		const cleanTrackIds = [
			...new Set(
				(trackIds || [])
					.map((id) => (id?.includes(':') ? id.split(':').pop() : id))
					.filter(Boolean)
			),
		]
		const wantArtists =
			cleanArtistIds.length > 0 && (includeEveryNoise || includeSpotify)

		const artists = createArtistGenreRead(includeEveryNoise, includeSpotify)
		const tracksByIsrc = new Map() as Map<string, ClientData> & {
			_queriedKeys?: Set<string>
		}
		tracksByIsrc._queriedKeys = new Set<ClientData>()
		const tracksById = new Map() as Map<string, ClientData> & {
			_queriedKeys?: Set<string>
		}
		tracksById._queriedKeys = new Set<ClientData>()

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
						for (const k in data.tracks_by_isrc || {})
							tracksByIsrc.set(k, data.tracks_by_isrc[k])
						for (let i = 0; i < cleanIsrcs.length; i++)
							tracksByIsrc._queriedKeys.add(cleanIsrcs[i])
					}
					if (cleanTrackIds.length > 0) {
						for (const k in data.tracks_by_id || {})
							tracksById.set(k, data.tracks_by_id[k])
						for (let i = 0; i < cleanTrackIds.length; i++)
							tracksById._queriedKeys.add(`spotify:track:${cleanTrackIds[i]}`)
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
		artistIds,
		onProgress = null,
		preFetchedTursoMap = null
	) {
		const uniqueIds = [
			...new Set<ClientData>((artistIds || []).filter(Boolean)),
		]
		if (uniqueIds.length === 0) {
			onProgress?.(100)
			return everyNoiseCache
		}

		const missingInMem = uniqueIds.filter((id) => !everyNoiseCache.has(id))
		if (missingInMem.length > 0) {
			const cachedIdb = await idb.getMany(
				'everyNoiseArtistTags',
				missingInMem,
				CACHE_EXPIRE_EVERYNOISE
			)
			cachedIdb.forEach((val, key) => {
				if (val !== null && val !== undefined) everyNoiseCache.set(key, val)
			})
		}

		const inFlight = uniqueIds.filter(
			(id) => !everyNoiseCache.has(id) && pendingEveryNoiseFetches.has(id)
		)
		if (inFlight.length > 0) {
			await Promise.allSettled(
				inFlight.map((id) => pendingEveryNoiseFetches.get(id))
			)
		}

		const missingInIdb = uniqueIds.filter((id) => !everyNoiseCache.has(id))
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
			const idbEntriesFromTurso = []
			missingInIdb.forEach((id) => {
				const val = prefetched?.queriedIds.has(id)
					? prefetched.rows.get(id)
					: fetchedTurso?.rows.get(id)
				if (val && Array.isArray(val.genres)) {
					everyNoiseCache.set(id, val.genres)
					idbEntriesFromTurso.push({ key: id, val: val.genres })
				}
			})
			if (idbEntriesFromTurso.length > 0 && idb.setMany) {
				await idb.setMany('everyNoiseArtistTags', idbEntriesFromTurso)
			}
		}

		const missingEverywhere = uniqueIds.filter((id) => !everyNoiseCache.has(id))
		if (missingEverywhere.length > 0) {
			const idbEntriesFromGw = []
			const chunks = []
			for (let i = 0; i < missingEverywhere.length; i += 50) {
				chunks.push(missingEverywhere.slice(i, i + 50))
			}

			let processedCount = 0
			let chunkIndex = 0
			const CONCURRENCY = Math.min(6, chunks.length)

			const processChunk = async (batch) => {
				const sortedBatch = [...batch].sort()
				const idsString = sortedBatch.join(',')
				let data = null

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
					} catch (_) {
						if (attempt === 0) await wait(250)
					}
				}

				sortedBatch.forEach((artistId) => {
					if (data !== null) {
						const rawGenres =
							sortedBatch.length === 1 && Array.isArray(data)
								? data
								: (typeof data === 'object' &&
										!Array.isArray(data) &&
										data[artistId]) ||
									[]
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

			if (idbEntriesFromGw.length > 0 && idb.setMany) {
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
