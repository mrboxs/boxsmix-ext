import { hexToBase62, spotifyHex } from '../../spotify/metadata/binary.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import {
	extractAlbumMetadataFromExtKind9,
	extractCoreMetadataFromExtKind10,
} from '../../spotify/metadata/entities.ts'
import type { ProgressCallback } from '../batch.ts'
import { fetchMetadataWithTimeout } from '../effects.ts'
import type { createAlbumMetadata } from './album.ts'
import { CACHE_EXPIRE_METADATA } from './cache.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'
import { mergeTrackCacheData } from './track-utils.ts'

type CoreMetadataDependencies = Pick<
	ReturnType<typeof createSpotifyMetadataClient>,
	| 'getMetadataClient'
	| 'fetchWithSpotifyAuth'
	| 'fetchInternalTrackMetadataHttp'
> & {
	idb: LibraryMetadataCache
	setExtraColMem: SetColumnMetadata
	getAlbumTracks: ReturnType<typeof createAlbumMetadata>['getAlbumTracks']
}

export function createCoreMetadata({
	idb,
	setExtraColMem,
	getMetadataClient,
	fetchWithSpotifyAuth,
	fetchInternalTrackMetadataHttp,
	getAlbumTracks,
}: CoreMetadataDependencies) {
	const pendingCoreMetadataFetches = new Map()

	async function fetchCoreMetadataBatch(
		uris: ReadonlyArray<string>,
		options: {
			requireFull?: boolean
			isCancelled?: () => boolean
			onProgress?: ProgressCallback
		} = {}
	) {
		const client = getMetadataClient()
		if (!client) throw new Error('Metadata client not available')

		const {
			requireFull = false,
			isCancelled = () => false,
			onProgress = null,
		} = options || {}
		const validUris = [
			...new Set<string>(
				(uris || []).filter((uri) => uri && uri.startsWith('spotify:track:'))
			),
		]
		if (validUris.length === 0) return new Map()

		const trackIds = validUris.map((u) => u.split(':')[2])
		const cachedMetaMap = await idb.getMany(
			'trackMetadata',
			trackIds,
			CACHE_EXPIRE_METADATA
		)
		if (isCancelled()) return new Map()

		const results = new Map()
		const urisToFetch = []
		const awaitedInFlight = []

		validUris.forEach((uri) => {
			const id = uri.split(':')[2]
			const meta = cachedMetaMap.get(id)
			const hasPop =
				meta && meta.popularity !== undefined && meta.popularity !== null
			const hasFull =
				!requireFull ||
				(meta?.name &&
					Array.isArray(meta?.artists) &&
					meta.artists.length > 0 &&
					meta?.album?.id &&
					Array.isArray(meta?.album?.images))
			if (meta && meta.album?.album_type && hasPop && hasFull) {
				setExtraColMem('popularity', id, meta.popularity)
				results.set(uri, {
					id,
					uri,
					name: meta.name || null,
					isrc: meta.external_ids?.isrc || null,
					releaseDate: meta.album.release_date || null,
					datePrecision: meta.album.release_date_precision || null,
					albumType: meta.album.album_type,
					hasExplicitAlbumType:
						meta.hasExplicitAlbumType ?? meta.album.album_type !== 'album',
					popularity: meta.popularity,
					explicit: Boolean(meta.explicit),
					trackNumber: meta.trackNumber || 0,
					discNumber: meta.discNumber || 1,
					duration_ms: meta.duration_ms ?? null,
					album: meta.album,
					artists: meta.artists || [],
					external_ids: meta.external_ids || {},
				})
			} else if (pendingCoreMetadataFetches.has(uri)) {
				awaitedInFlight.push({
					uri,
					promise: pendingCoreMetadataFetches.get(uri),
				})
			} else {
				urisToFetch.push(uri)
			}
		})

		const runNetworkBatches = async (targetUris) => {
			const BATCH_SIZE = 1000
			let processed = 0
			for (let i = 0; i < targetUris.length; i += BATCH_SIZE) {
				if (isCancelled()) break
				const batch = targetUris.slice(i, i + BATCH_SIZE)
				const batchPromise = (async () => {
					const batchMap = new Map()
					try {
						const response = await fetchMetadataWithTimeout(client, {
							extensionQuery: [{ extensionKind: 10, entityUri: batch }],
						})

						const ext =
							response?.extension?.find((e) => e.extensionKind === 10) ||
							response?.extension?.[0]
						if (ext?.entityExtension) {
							const entriesToSave = []
							for (const item of ext.entityExtension) {
								const status = item?.header?.statusCode
								if (
									(status !== undefined && status !== 200) ||
									item?.header?.isEmpty ||
									!item?.extensionData?.value ||
									!item?.entityUri
								)
									continue
								const id = item.entityUri.split(':')[2]
								const extracted = extractCoreMetadataFromExtKind10(
									item.extensionData.value,
									id
								)
								const existingMeta = cachedMetaMap.get(id)
								const mergedMeta = mergeTrackCacheData(
									existingMeta,
									extracted,
									extracted.hasExplicitAlbumType
								)
								batchMap.set(item.entityUri, {
									...extracted,
									albumType: mergedMeta.albumType,
									hasExplicitAlbumType: mergedMeta.hasExplicitAlbumType,
									album: {
										...extracted.album,
										album_type: mergedMeta.albumType,
									},
								})
								cachedMetaMap.set(id, mergedMeta)
								if (
									mergedMeta.popularity !== undefined &&
									mergedMeta.popularity !== null
								)
									setExtraColMem('popularity', id, mergedMeta.popularity)
								entriesToSave.push({ key: id, val: mergedMeta })
							}
							if (idb.setMany && entriesToSave.length > 0) {
								await idb.setMany('trackMetadata', entriesToSave)
							}
						}
					} catch (e) {
						console.warn(
							'[BoxsMix] fetchCoreMetadataBatch network fetch failed for a batch',
							e
						)
					}
					return batchMap
				})()

				for (const u of batch) pendingCoreMetadataFetches.set(u, batchPromise)
				try {
					const batchMap = await batchPromise
					batchMap.forEach((v, k) => results.set(k, v))
				} finally {
					for (const u of batch) {
						if (pendingCoreMetadataFetches.get(u) === batchPromise)
							pendingCoreMetadataFetches.delete(u)
					}
				}

				processed += batch.length
				if (onProgress)
					onProgress(
						Math.min(100, Math.round((processed / targetUris.length) * 100))
					)
			}
		}

		const tasks = []
		if (urisToFetch.length > 0) tasks.push(runNetworkBatches(urisToFetch))
		if (awaitedInFlight.length > 0) {
			tasks.push(
				(async () => {
					const uniquePromises = [
						...new Set(awaitedInFlight.map((a) => a.promise)),
					]
					await Promise.allSettled(uniquePromises)
					const unresolved = []
					for (const { uri, promise } of awaitedInFlight) {
						try {
							const bm = await promise
							const val = bm?.get(uri)
							if (val) {
								results.set(uri, val)
								continue
							}
						} catch {}
						unresolved.push(uri)
					}
					if (unresolved.length > 0 && !isCancelled()) {
						await runNetworkBatches(unresolved)
					}
				})()
			)
		}

		if (tasks.length > 0) {
			await Promise.all(tasks)
		}
		if (onProgress && !isCancelled()) onProgress(100)
		return results
	}

	async function fetchAlbumMetadataBatch(albumUris: ReadonlyArray<string>) {
		const client = getMetadataClient()
		const results = new Map()
		if (!client) return results

		const validUris = [
			...new Set<string>(
				(albumUris || []).filter(
					(u) => typeof u === 'string' && u.startsWith('spotify:album:')
				)
			),
		]
		if (validUris.length === 0) return results

		const BATCH_SIZE = 500
		for (let i = 0; i < validUris.length; i += BATCH_SIZE) {
			const batch = validUris.slice(i, i + BATCH_SIZE)
			try {
				const response = await fetchMetadataWithTimeout(client, {
					extensionQuery: [{ extensionKind: 9, entityUri: batch }],
				})
				const ext =
					response?.extension?.find((e) => e.extensionKind === 9) ||
					response?.extension?.[0]
				if (ext?.entityExtension) {
					for (const item of ext.entityExtension) {
						const status = item?.header?.statusCode
						if (
							(status !== undefined && status !== 200) ||
							item?.header?.isEmpty ||
							!item?.extensionData?.value ||
							!item?.entityUri
						)
							continue
						const albumId = item.entityUri.split(':')[2]
						results.set(
							albumId,
							extractAlbumMetadataFromExtKind9(
								item.extensionData.value,
								albumId
							)
						)
					}
				}
			} catch (e) {
				console.warn('[BoxsMix] fetchAlbumMetadataBatch failed for a batch', e)
			}
		}
		return results
	}

	async function fetchAlbumTrackUrisBatch(albumIds: ReadonlyArray<string>) {
		const uniqueIds = [...new Set<string>((albumIds || []).filter(Boolean))]
		const albumTrackUrisMap = new Map()
		if (uniqueIds.length === 0) return albumTrackUrisMap

		const missingIds = []
		try {
			const ext9Map = await fetchAlbumMetadataBatch(
				uniqueIds.map((id) => `spotify:album:${id}`)
			)
			for (const albumId of uniqueIds) {
				const meta = ext9Map.get(albumId)
				if (meta?.trackUris?.length > 0)
					albumTrackUrisMap.set(albumId, meta.trackUris)
				else missingIds.push(albumId)
			}
		} catch {
			missingIds.push(...uniqueIds)
		}

		const CONCURRENCY = 25
		for (let i = 0; i < missingIds.length; i += CONCURRENCY) {
			const batch = missingIds.slice(i, i + CONCURRENCY)
			await Promise.all(
				batch.map(async (albumId) => {
					let uris = []
					try {
						const hexId = spotifyHex(albumId)
						const res = await fetchWithSpotifyAuth(
							`https://spclient.wg.spotify.com/metadata/4/album/${hexId}?market=from_token&alt=json`,
							{ headers: { Accept: 'application/json' } },
							10000
						)
						if (res && res.ok) {
							const body = await res.json()
							if (body.disc) {
								for (const disc of body.disc) {
									if (disc.track) {
										for (const track of disc.track) {
											if (track.gid)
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
							if (fallbackTracks) uris = fallbackTracks.map((t) => t.uri)
						} catch {}
					}
					if (uris.length > 0) albumTrackUrisMap.set(albumId, uris)
				})
			)
		}
		return albumTrackUrisMap
	}

	async function fetchInternalTrackMetadata(trackId: string) {
		if (!trackId) return null
		const uri = `spotify:track:${trackId}`
		try {
			const metaMap = await fetchCoreMetadataBatch([uri], { requireFull: true })
			const meta = metaMap.get(uri)
			if (meta && (meta.name || meta.popularity !== null)) return meta
		} catch {}
		return await fetchInternalTrackMetadataHttp(trackId)
	}

	async function fetchInternalTrackMetadataBatch(
		trackIds: ReadonlyArray<string>
	) {
		const ids = (trackIds || []).filter(Boolean)
		if (ids.length === 0) return []
		const uniqueIds = [...new Set<string>(ids)]
		const resolvedMap = new Map()
		try {
			const metaMap = await fetchCoreMetadataBatch(
				uniqueIds.map((id) => `spotify:track:${id}`),
				{ requireFull: true }
			)
			for (const id of uniqueIds) {
				const meta = metaMap.get(`spotify:track:${id}`)
				if (meta && (meta.name || meta.popularity !== null))
					resolvedMap.set(id, meta)
			}
		} catch {}
		const missingIds = uniqueIds.filter((id) => !resolvedMap.has(id))
		if (missingIds.length > 0) {
			const httpResults = await Promise.all(
				missingIds.map((id) =>
					fetchInternalTrackMetadataHttp(id).catch(() => null)
				)
			)
			httpResults.forEach((m, idx) => {
				if (m) resolvedMap.set(missingIds[idx], m)
			})
		}
		return ids.map((id) => resolvedMap.get(id) || null)
	}

	return {
		fetchCoreMetadataBatch,
		fetchAlbumMetadataBatch,
		fetchAlbumTrackUrisBatch,
		fetchInternalTrackMetadata,
		fetchInternalTrackMetadataBatch,
	}
}
