import { hexToBase62, spotifyHex } from '../../spotify/metadata/binary.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import {
	extractAlbumMetadataFromExtKind9,
	extractCoreMetadataFromExtKind10,
} from '../../spotify/metadata/entities.ts'
import type {
	MetadataEntityExtension,
	MetadataResponse,
} from '../../spotify/metadata/types.ts'
import type { ProgressCallback } from '../batch.ts'
import { fetchMetadataWithTimeout } from '../effects.ts'
import type { ColumnDate } from '../extra-columns/dependencies.ts'
import type { TrackPosition } from '../models.ts'
import { firstNonempty } from '../track-format.ts'
import { CACHE_EXPIRE_METADATA } from './cache.ts'
import type { SetColumnMetadata } from './cache.ts'
import {
	getTrackArtists,
	getTrackExternalIds,
	mergeTrackCacheData,
} from './track-utils.ts'
import type { TrackCacheData } from './track-utils.ts'

const TRACK_METADATA_KIND = 10
const ALBUM_METADATA_KIND = 9

export type CoreTrackMetadata = {
	id: string | null
	uri: string
	name: string | null
	isrc: string | null
	releaseDate: ColumnDate
	datePrecision: string | null
	albumType: string
	hasExplicitAlbumType: boolean
	popularity: number | null
	explicit: boolean
	trackNumber: TrackPosition
	discNumber: TrackPosition
	duration_ms: number | null
	album: NonNullable<TrackCacheData['album']>
	artists: NonNullable<TrackCacheData['artists']>
	external_ids: NonNullable<TrackCacheData['external_ids']>
	has_lyrics?: boolean
}
type CoreTrackBatch = Map<string, CoreTrackMetadata>
type AlbumMetadata = ReturnType<typeof extractAlbumMetadataFromExtKind9>
type SpotifyMetadataClient = ReturnType<typeof createSpotifyMetadataClient>
type HttpTrackMetadata = NonNullable<
	Awaited<ReturnType<SpotifyMetadataClient['fetchInternalTrackMetadataHttp']>>
>
type InternalTrackMetadata =
	| CoreTrackMetadata
	| (HttpTrackMetadata & { albumType?: never })
type CacheEntry = { key: string; val: TrackCacheData }
type OptionalIds = ReadonlyArray<string | null | undefined> | null | undefined
type MetadataBatchOptions = {
	requireFull?: boolean
	isCancelled?: () => boolean
	onProgress?: ProgressCallback | null
}
type AlbumTrackBody = {
	disc?: ReadonlyArray<{
		track?: ReadonlyArray<{ gid?: string | null }> | null
	}> | null
}

type CoreMetadataDependencies = Pick<
	SpotifyMetadataClient,
	| 'getMetadataClient'
	| 'fetchWithSpotifyAuth'
	| 'fetchInternalTrackMetadataHttp'
> & {
	idb: {
		getMany(
			store: 'trackMetadata',
			ids: ReadonlyArray<string>,
			expiry: number
		): Promise<Map<string, TrackCacheData | null>>
		setMany?(
			store: 'trackMetadata',
			entries: ReadonlyArray<CacheEntry>
		): Promise<void>
	}
	setExtraColMem: SetColumnMetadata
	getAlbumTracks: (
		albumId: string
	) => Promise<ReadonlyArray<{ uri: string }> | null | undefined>
}

export function getMetadataItems(
	response: MetadataResponse | null | undefined,
	kind: number
) {
	const extensions = response?.extension
	const extension =
		extensions?.find((entry) => entry.extensionKind === kind) ?? extensions?.[0]
	if (extension?.entityExtension) return extension.entityExtension
	return []
}

export function hasMetadataEntity(
	item: MetadataEntityExtension | null | undefined
): item is MetadataEntityExtension & {
	entityUri: string
	extensionData: { value: unknown }
} {
	const status = item?.header?.statusCode
	return (
		(status === undefined || status === 200) &&
		!item?.header?.isEmpty &&
		Boolean(item?.extensionData?.value && item.entityUri)
	)
}

function readCachedTrackMetadata(
	uri: string,
	id: string,
	meta: TrackCacheData | null | undefined,
	requireFull: boolean
) {
	const album = meta?.album
	const popularity = meta?.popularity
	if (!meta || !album?.album_type || popularity == null) return
	if (
		requireFull &&
		(!meta.name ||
			!Array.isArray(meta.artists) ||
			meta.artists.length === 0 ||
			!album.id ||
			!Array.isArray(album.images))
	) {
		return
	}

	return {
		id,
		uri,
		name: firstNonempty(meta.name) ?? null,
		isrc: firstNonempty(meta.external_ids?.isrc) ?? null,
		releaseDate: (album.release_date ?? '') || null,
		datePrecision: firstNonempty(album.release_date_precision) ?? null,
		albumType: album.album_type,
		hasExplicitAlbumType:
			meta.hasExplicitAlbumType ?? album.album_type !== 'album',
		popularity,
		explicit: Boolean(meta.explicit),
		trackNumber: (meta.trackNumber ?? 0) || 0,
		discNumber: (meta.discNumber ?? 1) || 1,
		duration_ms: meta.duration_ms ?? null,
		album,
		artists: getTrackArtists(meta),
		external_ids: getTrackExternalIds(meta),
	}
}

export function createCoreMetadata({
	idb,
	setExtraColMem,
	getMetadataClient,
	fetchWithSpotifyAuth,
	fetchInternalTrackMetadataHttp,
	getAlbumTracks,
}: CoreMetadataDependencies) {
	const pendingCoreMetadataFetches = new Map<string, Promise<CoreTrackBatch>>()

	async function fetchCoreMetadataBatch(
		uris: OptionalIds,
		options: MetadataBatchOptions | null = {}
	) {
		const client = getMetadataClient()
		if (!client) throw new Error('Metadata client not available')

		const {
			requireFull = false,
			isCancelled = () => false,
			onProgress = null,
		} = options ?? {}
		const validUris = [
			...new Set(
				(uris ?? []).filter((uri): uri is string =>
					uri ? uri.startsWith('spotify:track:') : false
				)
			),
		]
		const results: CoreTrackBatch = new Map()
		if (validUris.length === 0) return results

		const trackIds = validUris.map((uri) => uri.split(':')[2])
		const cachedMetaMap = await idb.getMany(
			'trackMetadata',
			trackIds,
			CACHE_EXPIRE_METADATA
		)
		if (isCancelled()) return results

		const urisToFetch: Array<string> = []
		const awaitedInFlight: Array<{
			uri: string
			promise: Promise<CoreTrackBatch>
		}> = []

		for (const uri of validUris) {
			const id = uri.split(':')[2]
			const cached = readCachedTrackMetadata(
				uri,
				id,
				cachedMetaMap.get(id),
				requireFull
			)
			if (cached) {
				setExtraColMem('popularity', id, cached.popularity)
				results.set(uri, cached)
				continue
			}

			const promise = pendingCoreMetadataFetches.get(uri)
			if (promise) awaitedInFlight.push({ uri, promise })
			else urisToFetch.push(uri)
		}

		const readNetworkBatch = async (batch: ReadonlyArray<string>) => {
			const batchMap: CoreTrackBatch = new Map()
			try {
				const response = await fetchMetadataWithTimeout(client, {
					extensionQuery: [
						{ extensionKind: TRACK_METADATA_KIND, entityUri: batch },
					],
				})

				const entriesToSave: Array<CacheEntry> = []
				for (const item of getMetadataItems(response, TRACK_METADATA_KIND)) {
					if (!hasMetadataEntity(item)) continue
					const id = item.entityUri.split(':')[2]
					const extracted = extractCoreMetadataFromExtKind10(
						item.extensionData.value,
						id
					)
					const uri = extracted.uri
					if (!uri) continue
					const merged = mergeTrackCacheData(
						cachedMetaMap.get(id),
						extracted,
						extracted.hasExplicitAlbumType
					)
					batchMap.set(item.entityUri, {
						...extracted,
						uri,
						albumType: merged.albumType,
						hasExplicitAlbumType: merged.hasExplicitAlbumType,
						album: { ...extracted.album, album_type: merged.albumType },
					})
					cachedMetaMap.set(id, merged)
					if (merged.popularity != null) {
						setExtraColMem('popularity', id, merged.popularity)
					}
					entriesToSave.push({ key: id, val: merged })
				}
				if (idb.setMany && entriesToSave.length > 0) {
					await idb.setMany('trackMetadata', entriesToSave)
				}
			} catch (error) {
				console.warn(
					'[BoxsMix] fetchCoreMetadataBatch network fetch failed for a batch',
					error
				)
			}
			return batchMap
		}

		async function runNetworkBatches(targetUris: ReadonlyArray<string>) {
			const batchSize = 1000
			let processed = 0
			for (let i = 0; i < targetUris.length; i += batchSize) {
				if (isCancelled()) break
				const batch = targetUris.slice(i, i + batchSize)
				const promise = readNetworkBatch(batch)
				for (const uri of batch) pendingCoreMetadataFetches.set(uri, promise)

				try {
					for (const [uri, metadata] of await promise) {
						results.set(uri, metadata)
					}
				} finally {
					for (const uri of batch) {
						if (pendingCoreMetadataFetches.get(uri) === promise) {
							pendingCoreMetadataFetches.delete(uri)
						}
					}
				}

				processed += batch.length
				if (onProgress) {
					onProgress(
						Math.min(100, Math.round((processed / targetUris.length) * 100))
					)
				}
			}
		}

		async function resolveInFlight() {
			await Promise.allSettled(
				new Set(awaitedInFlight.map(({ promise }) => promise))
			)
			const unresolved: Array<string> = []
			for (const { uri, promise } of awaitedInFlight) {
				try {
					const metadata = (await promise).get(uri)
					if (metadata) {
						results.set(uri, metadata)
						continue
					}
				} catch {}
				unresolved.push(uri)
			}
			if (unresolved.length > 0 && !isCancelled()) {
				await runNetworkBatches(unresolved)
			}
		}

		const tasks: Array<Promise<void>> = []
		if (urisToFetch.length > 0) tasks.push(runNetworkBatches(urisToFetch))
		if (awaitedInFlight.length > 0) tasks.push(resolveInFlight())
		if (tasks.length > 0) await Promise.all(tasks)

		if (onProgress && !isCancelled()) onProgress(100)
		return results
	}

	async function fetchAlbumMetadataBatch(albumUris: OptionalIds) {
		const client = getMetadataClient()
		const results = new Map<string, AlbumMetadata>()
		if (!client) return results

		const validUris = [
			...new Set(
				(albumUris ?? []).filter(
					(uri): uri is string =>
						typeof uri === 'string' && uri.startsWith('spotify:album:')
				)
			),
		]

		const batchSize = 500
		for (let i = 0; i < validUris.length; i += batchSize) {
			const batch = validUris.slice(i, i + batchSize)
			try {
				const response = await fetchMetadataWithTimeout(client, {
					extensionQuery: [
						{ extensionKind: ALBUM_METADATA_KIND, entityUri: batch },
					],
				})
				for (const item of getMetadataItems(response, ALBUM_METADATA_KIND)) {
					if (!hasMetadataEntity(item)) continue
					const albumId = item.entityUri.split(':')[2]
					results.set(
						albumId,
						extractAlbumMetadataFromExtKind9(item.extensionData.value, albumId)
					)
				}
			} catch (error) {
				console.warn(
					'[BoxsMix] fetchAlbumMetadataBatch failed for a batch',
					error
				)
			}
		}
		return results
	}

	async function fetchAlbumTrackUrisBatch(albumIds: OptionalIds) {
		const uniqueIds = [
			...new Set((albumIds ?? []).filter((id): id is string => Boolean(id))),
		]
		const results = new Map<string, Array<string>>()
		if (uniqueIds.length === 0) return results

		const missingIds: Array<string> = []
		try {
			const albums = await fetchAlbumMetadataBatch(
				uniqueIds.map((id) => `spotify:album:${id}`)
			)
			for (const albumId of uniqueIds) {
				const album = albums.get(albumId)
				if (album && album.trackUris.length > 0) {
					results.set(albumId, album.trackUris)
				} else missingIds.push(albumId)
			}
		} catch {
			missingIds.push(...uniqueIds)
		}

		const concurrency = 25
		for (let i = 0; i < missingIds.length; i += concurrency) {
			const batch = missingIds.slice(i, i + concurrency)
			await Promise.all(
				batch.map(async (albumId) => {
					let uris: Array<string> = []
					try {
						const hexId = spotifyHex(albumId)
						const response = await fetchWithSpotifyAuth(
							`https://spclient.wg.spotify.com/metadata/4/album/${hexId}?market=from_token&alt=json`,
							{ headers: { Accept: 'application/json' } },
							10000
						)
						if (response?.ok) {
							const body = (await response.json()) as AlbumTrackBody | null
							if (body?.disc) {
								for (const disc of body.disc) {
									if (!disc.track) continue
									for (const track of disc.track) {
										if (track.gid) {
											uris.push(`spotify:track:${hexToBase62(track.gid)}`)
										}
									}
								}
							}
						}
					} catch {}
					if (uris.length === 0) {
						try {
							const fallbackTracks = await getAlbumTracks(albumId)
							if (fallbackTracks) {
								uris = fallbackTracks.map((track) => track.uri)
							}
						} catch {}
					}
					if (uris.length > 0) results.set(albumId, uris)
				})
			)
		}
		return results
	}

	async function fetchInternalTrackMetadata(
		trackId: string
	): Promise<InternalTrackMetadata | null> {
		if (!trackId) return null
		const uri = `spotify:track:${trackId}`
		try {
			const metaMap = await fetchCoreMetadataBatch([uri], { requireFull: true })
			const meta = metaMap.get(uri)
			if (meta && (meta.name || meta.popularity !== null)) return meta
		} catch {}
		return await fetchInternalTrackMetadataHttp(trackId)
	}

	async function fetchInternalTrackMetadataBatch(trackIds: OptionalIds) {
		const ids = (trackIds ?? []).filter((id): id is string => Boolean(id))
		if (ids.length === 0) return []
		const uniqueIds = [...new Set(ids)]
		const resolved = new Map<string, InternalTrackMetadata>()
		try {
			const metaMap = await fetchCoreMetadataBatch(
				uniqueIds.map((id) => `spotify:track:${id}`),
				{ requireFull: true }
			)
			for (const id of uniqueIds) {
				const meta = metaMap.get(`spotify:track:${id}`)
				if (meta && (meta.name || meta.popularity !== null)) {
					resolved.set(id, meta)
				}
			}
		} catch {}
		const missingIds = uniqueIds.filter((id) => !resolved.has(id))
		if (missingIds.length > 0) {
			const httpResults = await Promise.all(
				missingIds.map((id) =>
					fetchInternalTrackMetadataHttp(id).catch(() => null)
				)
			)
			httpResults.forEach((meta, index) => {
				if (meta) resolved.set(missingIds[index], meta)
			})
		}
		return ids.map((id) => resolved.get(id) ?? null)
	}

	return {
		fetchCoreMetadataBatch,
		fetchAlbumMetadataBatch,
		fetchAlbumTrackUrisBatch,
		fetchInternalTrackMetadata,
		fetchInternalTrackMetadataBatch,
	}
}
