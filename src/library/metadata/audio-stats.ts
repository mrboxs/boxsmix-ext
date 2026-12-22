import {
	decodeAudioFeaturesResponse,
	encodeAudioFeaturesRequest,
} from '../../spotify/extended-metadata.ts'
import { parseAudioAttributesV2Buffer } from '../../spotify/metadata/audio.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import type { ProgressCallback } from '../batch.ts'
import { fetchMetadataWithTimeout, wait } from '../effects.ts'
import type { ColumnAudioStats } from '../extra-columns/dependencies.ts'
import { firstNonempty } from '../track-format.ts'
import { CACHE_EXPIRE_METADATA, getAudioStatsCacheKey } from './cache.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'
import { getMetadataItems, hasMetadataEntity } from './core.ts'

type AudioStatsDependencies = {
	Spicetify: { Platform: unknown }
	idb: Pick<LibraryMetadataCache, 'getMany'> &
		Partial<Pick<LibraryMetadataCache, 'setMany'>>
	setExtraColMem: SetColumnMetadata
} & Pick<
	ReturnType<typeof createSpotifyMetadataClient>,
	'getMetadataClient' | 'fetchWithSpotifyAuth'
>

type AudioStatsPlatform = {
	version: string
	PlatformData: { app_platform: string }
	ProductStateAPI: {
		getValues(): PromiseLike<{
			country?: string | null
			catalogue?: string | null
		}>
	}
}
type AudioFeatureField =
	| 'danceability'
	| 'energy'
	| 'loudness'
	| 'speechiness'
	| 'acousticness'
	| 'instrumentalness'
	| 'liveness'
	| 'valence'
	| 'tempo'
type AudioFeatures = Partial<
	Record<AudioFeatureField | 'key' | 'mode', number | null>
> & {
	id?: string
}
type AudioStats = ColumnAudioStats &
	Partial<Record<AudioFeatureField | 'popularity', number | null>> & {
		releaseDate?: null
	}
type CachedAudioStats = AudioStats & { stats?: AudioStats | null }
type AudioStatsCacheEntry = { key: string; val: { stats: AudioStats } }

function asPercentage(value: number | null | undefined) {
	return value == null ? null : Math.round(100 * value)
}

export function createAudioStats({
	Spicetify,
	idb,
	setExtraColMem,
	getMetadataClient,
	fetchWithSpotifyAuth,
}: AudioStatsDependencies) {
	async function fetchInternalAudioFeaturesBatch(
		trackIds: ReadonlyArray<string | null | undefined> | null | undefined
	) {
		const results: Partial<
			Record<string, ReturnType<typeof parseAudioAttributesV2Buffer>>
		> = {}
		if (!trackIds?.length) return results

		const uniqueIds = [
			...new Set(trackIds.filter((id): id is string => Boolean(id))),
		]
		const missingIds: Array<string> = []

		const client = getMetadataClient()
		if (client) {
			const ESP_BATCH_SIZE = 500
			for (let i = 0; i < uniqueIds.length; i += ESP_BATCH_SIZE) {
				const batchIds = uniqueIds.slice(i, i + ESP_BATCH_SIZE)
				const resolved = new Set<string>()
				try {
					const response = await fetchMetadataWithTimeout(client, {
						extensionQuery: [
							{
								extensionKind: 222,
								entityUri: batchIds.map((id) => `spotify:track:${id}`),
							},
						],
					})
					for (const item of getMetadataItems(response, 222)) {
						if (!hasMetadataEntity(item)) continue
						const parsed = parseAudioAttributesV2Buffer(
							item.extensionData.value
						)
						if (parsed) {
							const tid = item.entityUri.split(':')[2]
							results[tid] = parsed
							resolved.add(tid)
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
			const platform = Spicetify.Platform as AudioStatsPlatform
			const { ProductStateAPI, PlatformData } = platform
			const productState = await ProductStateAPI.getValues()
			const country = firstNonempty(productState.country) ?? 'US'
			const catalogue = firstNonempty(productState.catalogue) ?? 'premium'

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
							'Spotify-App-Version': platform.version,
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
					if (trackId) {
						results[trackId] = parseAudioAttributesV2Buffer(attributes, true)
					}
				}
			}
			return results
		} catch (e) {
			console.error('Internal Audio Features fetch failed:', e)
			return results
		}
	}

	// Automix only needs energy. For cache misses, read the audio attributes
	// in batches instead of requesting full audio features for every song.
	async function getMixEnergy(ids: Array<string>) {
		const cache = await idb.getMany('aiData', ids.map(getAudioStatsCacheKey))
		const energy = new Map<string, number>()
		const missing = []
		for (const id of ids) {
			const entry = cache.get(getAudioStatsCacheKey(id)) as
				| CachedAudioStats
				| undefined
			const value = (entry?.stats ?? entry)?.energy
			if (value == null) missing.push(id)
			else energy.set(id, value / 100)
		}
		if (missing.length > 0) {
			const audio = await fetchInternalAudioFeaturesBatch(missing)
			for (const id of missing) {
				const value = audio[id]?.energy
				if (value != null) energy.set(id, value / 100)
			}
		}
		return energy
	}

	async function getBatchTrackStats(
		trackIds: ReadonlyArray<string>,
		updateProgress: ProgressCallback | null = null,
		isCancelled = () => false
	) {
		if (trackIds.length === 0) return {}

		const cacheKeys = trackIds.map(getAudioStatsCacheKey)
		const cachedDataMap = await idb.getMany('aiData', cacheKeys)
		if (isCancelled()) return {}

		const results: Partial<Record<string, AudioStats>> = {}
		const missingIds: Array<string> = []
		const now = Date.now()

		trackIds.forEach((id, index) => {
			const key = cacheKeys[index]
			const cached = cachedDataMap.get(key) as CachedAudioStats | undefined
			const stats = cached?.stats ?? cached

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
				now - (firstNonempty(stats._partialTs) ?? 0) < CACHE_EXPIRE_METADATA

			if (hasFull || hasRecentPartial) {
				setExtraColMem('audioStats', id, stats)
				results[id] = stats
			} else {
				missingIds.push(id)
			}
		})

		if (missingIds.length === 0) {
			updateProgress?.(100)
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
					const features = (await res.json()) as AudioFeatures | null
					if (features?.id) {
						return { id, features, success: true }
					}
				} catch {}
				return { id, features: null, success: false }
			})

			const batchResults = await Promise.all(batchPromises)
			const idsNeedingInternal: Array<string> = []
			const entriesToSave: Array<AudioStatsCacheEntry> = []

			for (const res of batchResults) {
				if (res.success && res.features) {
					const features = res.features
					const stats: AudioStats = {
						danceability: asPercentage(features.danceability),
						energy: asPercentage(features.energy),
						key_raw: features.key ?? -1,
						mode: features.mode ?? -1,
						key:
							features.key === -1 || features.key === undefined
								? 'Undefined'
								: features.key === null
									? undefined
									: pitchClasses[features.key],
						loudness: features.loudness ?? null,
						speechiness: asPercentage(features.speechiness),
						acousticness: asPercentage(features.acousticness),
						instrumentalness: asPercentage(features.instrumentalness),
						liveness: asPercentage(features.liveness),
						valence: asPercentage(features.valence),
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

			if (idb.setMany && entriesToSave.length > 0) {
				await idb.setMany('aiData', entriesToSave)
			}
			if (isCancelled()) break

			if (idsNeedingInternal.length > 0) {
				try {
					const internalData =
						await fetchInternalAudioFeaturesBatch(idsNeedingInternal)
					const internalEntriesToSave: Array<AudioStatsCacheEntry> = []
					const partialNow = Date.now()
					for (const id of idsNeedingInternal) {
						const internal = internalData[id]
						if (internal) {
							let stats = results[id]
							if (stats) {
								if (internal.key_raw !== -1) {
									stats.key_raw = internal.key_raw
									stats.mode = internal.mode
									stats.key = internal.key
									stats.camelot = internal.camelot
								}
								if (internal.tempo) stats.tempo = internal.tempo
							} else {
								stats = {
									...internal,
									_partialFallback: true,
									_partialTs: partialNow,
								}
								results[id] = stats
							}
							setExtraColMem('audioStats', id, stats)
							internalEntriesToSave.push({
								key: getAudioStatsCacheKey(id),
								val: { stats },
							})
						}
					}
					if (idb.setMany && internalEntriesToSave.length > 0) {
						await idb.setMany('aiData', internalEntriesToSave)
					}
				} catch (e) {
					console.warn('Secondary internal fetch failed for audio features', e)
				}
			}

			tracksProcessed += batchIds.length
			updateProgress?.(
				Math.min(100, Math.floor((tracksProcessed / missingIds.length) * 100))
			)

			if (i + BATCH_SIZE < missingIds.length && !isCancelled()) {
				await wait(50)
			}
		}

		return results
	}

	return { fetchInternalAudioFeaturesBatch, getBatchTrackStats, getMixEnergy }
}
