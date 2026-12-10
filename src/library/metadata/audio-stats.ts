import {
	decodeAudioFeaturesResponse,
	encodeAudioFeaturesRequest,
} from '../../spotify/extended-metadata.ts'
import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import { parseAudioAttributesV2Buffer } from '../../spotify/metadata/audio.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import { fetchMetadataWithTimeout, wait } from '../effects.ts'
import { CACHE_EXPIRE_METADATA, getAudioStatsCacheKey } from './cache.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'

type AudioStatsDependencies = {
	Spicetify: BoxsmixHost
	idb: LibraryMetadataCache
	setExtraColMem: SetColumnMetadata
} & Pick<
	ReturnType<typeof createSpotifyMetadataClient>,
	'getMetadataClient' | 'fetchWithSpotifyAuth'
>

export function createAudioStats({
	Spicetify,
	idb,
	setExtraColMem,
	getMetadataClient,
	fetchWithSpotifyAuth,
}: AudioStatsDependencies) {
	async function fetchInternalAudioFeaturesBatch(trackIds) {
		if (!trackIds || trackIds.length === 0) return {}

		const uniqueIds = [...new Set<ClientData>(trackIds.filter(Boolean))]
		const results = {}
		const missingIds = []

		const client = getMetadataClient()
		if (client) {
			const ESP_BATCH_SIZE = 500
			for (let i = 0; i < uniqueIds.length; i += ESP_BATCH_SIZE) {
				const batchIds = uniqueIds.slice(i, i + ESP_BATCH_SIZE)
				const resolved = new Set<ClientData>()
				try {
					const response = await fetchMetadataWithTimeout(client, {
						extensionQuery: [
							{
								extensionKind: 222,
								entityUri: batchIds.map((id) => `spotify:track:${id}`),
							},
						],
					})
					const ext =
						response?.extension?.find((e) => e.extensionKind === 222) ||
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
							const parsed = parseAudioAttributesV2Buffer(
								item.extensionData.value
							)
							if (parsed) {
								const tid = item.entityUri.split(':')[2]
								results[tid] = parsed
								resolved.add(tid)
							}
						}
					}
				} catch (e) {
					console.warn(
						'[BoxsMix] Esperanto extKind 222 audio attributes batch failed, falling back to HTTP',
						e
					)
				}
				for (const id of batchIds) {
					if (!resolved.has(id)) missingIds.push(id)
				}
			}
		} else {
			missingIds.push(...uniqueIds)
		}

		if (missingIds.length === 0) return results

		try {
			const { ProductStateAPI, PlatformData } = Spicetify.Platform
			const productState = await ProductStateAPI.getValues()
			const country = productState.country || 'US'
			const catalogue = productState.catalogue || 'premium'

			const taskId = new Uint8Array(16)
			crypto.getRandomValues(taskId)

			const BATCH_SIZE = 100
			for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
				const batch = missingIds.slice(i, i + BATCH_SIZE)
				const buffer = encodeAudioFeaturesRequest(
					country,
					catalogue,
					taskId,
					batch
				)
				const res = await fetchWithSpotifyAuth(
					'https://spclient.wg.spotify.com/extended-metadata/v0/extended-metadata',
					{
						method: 'POST',
						body: buffer,
						headers: {
							'Content-Type': 'application/protobuf',
							'Spotify-App-Version': Spicetify.Platform.version,
							'App-Platform': PlatformData.app_platform,
						},
					},
					12000
				)
				if (!res || !res.ok) continue

				const tracks = decodeAudioFeaturesResponse(
					new Uint8Array(await res.arrayBuffer())
				)
				for (const { trackUri, attributes } of tracks) {
					const trackId = trackUri.split(':')[2]
					if (trackId)
						results[trackId] = parseAudioAttributesV2Buffer(attributes, true)
				}
			}
			return results
		} catch (e) {
			console.error('Internal Audio Features fetch failed:', e)
			return results
		}
	}

	async function getBatchTrackStats(
		trackIds,
		updateProgress: (progress: number) => void = () => {},
		isCancelled = () => false
	) {
		if (trackIds.length === 0) return {}

		const cacheKeys = trackIds.map(getAudioStatsCacheKey)
		const cachedDataMap = await idb.getMany('aiData', cacheKeys)
		if (isCancelled()) return {}

		const results = {}
		const missingIds = []
		const now = Date.now()

		trackIds.forEach((id, index) => {
			const key = cacheKeys[index]
			const cached = cachedDataMap.get(key)
			const stats = cached ? cached.stats || cached : null

			const hasFull =
				stats &&
				!stats._partialFallback &&
				stats.energy !== undefined &&
				stats.energy !== null &&
				stats.key_raw !== undefined &&
				stats.key_raw !== -1
			const hasRecentPartial =
				stats &&
				stats._partialFallback &&
				stats.key_raw !== undefined &&
				stats.key_raw !== -1 &&
				stats.tempo &&
				now - (stats._partialTs || 0) < CACHE_EXPIRE_METADATA

			if (hasFull || hasRecentPartial) {
				setExtraColMem('audioStats', id, stats)
				results[id] = stats
			} else {
				missingIds.push(id)
			}
		})

		if (missingIds.length === 0) {
			if (updateProgress) updateProgress(100)
			return results
		}

		const pitchClasses = [
			'C',
			'C♯/D♭',
			'D',
			'D♯/E♭',
			'E',
			'F',
			'F♯/G♭',
			'G',
			'G♯/A♭',
			'A',
			'A♯/B♭',
			'B',
		]
		const BATCH_SIZE = 250
		let tracksProcessed = 0

		for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
			if (isCancelled()) break
			const batchIds = missingIds.slice(i, i + BATCH_SIZE)

			const batchPromises = batchIds.map(async (id) => {
				if (isCancelled()) return { id, features: null, success: false }
				try {
					const url = `https://spclient.wg.spotify.com/audio-attributes/v1/audio-features/${id}`
					const res = await fetchWithSpotifyAuth(url, {}, 10000)
					if (!res || !res.ok) return { id, features: null, success: false }
					const features = await res.json()
					if (features && features.id) {
						return { id, features, success: true }
					}
				} catch {}
				return { id, features: null, success: false }
			})

			const batchResults = await Promise.all(batchPromises)
			const idsNeedingInternal = []
			const entriesToSave = []

			for (const res of batchResults) {
				if (res.success && res.features) {
					const features = res.features
					const stats = {
						danceability:
							features.danceability !== null &&
							features.danceability !== undefined
								? Math.round(100 * features.danceability)
								: null,
						energy:
							features.energy !== null && features.energy !== undefined
								? Math.round(100 * features.energy)
								: null,
						key_raw: features.key ?? -1,
						mode: features.mode ?? -1,
						key:
							features.key === -1 || features.key === undefined
								? 'Undefined'
								: pitchClasses[features.key],
						loudness: features.loudness ?? null,
						speechiness:
							features.speechiness !== null &&
							features.speechiness !== undefined
								? Math.round(100 * features.speechiness)
								: null,
						acousticness:
							features.acousticness !== null &&
							features.acousticness !== undefined
								? Math.round(100 * features.acousticness)
								: null,
						instrumentalness:
							features.instrumentalness !== null &&
							features.instrumentalness !== undefined
								? Math.round(100 * features.instrumentalness)
								: null,
						liveness:
							features.liveness !== null && features.liveness !== undefined
								? Math.round(100 * features.liveness)
								: null,
						valence:
							features.valence !== null && features.valence !== undefined
								? Math.round(100 * features.valence)
								: null,
						tempo: features.tempo ? Math.round(features.tempo) : null,
						popularity: null,
						releaseDate: null,
					}
					results[res.id] = stats

					if (stats.key_raw === -1 || !stats.tempo) {
						idsNeedingInternal.push(res.id)
					} else {
						setExtraColMem('audioStats', res.id, stats)
						entriesToSave.push({
							key: getAudioStatsCacheKey(res.id),
							val: { stats },
						})
					}
				} else {
					idsNeedingInternal.push(res.id)
				}
			}

			if (idb.setMany && entriesToSave.length > 0)
				await idb.setMany('aiData', entriesToSave)
			if (isCancelled()) break

			if (idsNeedingInternal.length > 0) {
				try {
					const internalData =
						await fetchInternalAudioFeaturesBatch(idsNeedingInternal)
					const internalEntriesToSave = []
					const partialNow = Date.now()
					for (const id of idsNeedingInternal) {
						if (internalData[id]) {
							if (results[id]) {
								if (internalData[id].key_raw !== -1) {
									results[id].key_raw = internalData[id].key_raw
									results[id].mode = internalData[id].mode
									results[id].key = internalData[id].key
									results[id].camelot = internalData[id].camelot
								}
								if (internalData[id].tempo)
									results[id].tempo = internalData[id].tempo
							} else {
								results[id] = {
									...internalData[id],
									_partialFallback: true,
									_partialTs: partialNow,
								}
							}
							setExtraColMem('audioStats', id, results[id])
							internalEntriesToSave.push({
								key: getAudioStatsCacheKey(id),
								val: { stats: results[id] },
							})
						}
					}
					if (idb.setMany && internalEntriesToSave.length > 0)
						await idb.setMany('aiData', internalEntriesToSave)
				} catch (e) {
					console.warn('Secondary internal fetch failed for audio features', e)
				}
			}

			tracksProcessed += batchIds.length
			if (updateProgress)
				updateProgress(
					Math.min(100, Math.floor((tracksProcessed / missingIds.length) * 100))
				)

			if (i + BATCH_SIZE < missingIds.length && !isCancelled()) {
				await wait(50)
			}
		}

		return results
	}

	return { fetchInternalAudioFeaturesBatch, getBatchTrackStats }
}
