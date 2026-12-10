import { fetchMetadataWithTimeout } from '../effects.ts'
import type {
	MetadataQuery,
	MetadataResponse,
} from '../../spotify/metadata/types.ts'
import type {
	ColumnAudioStats,
	ColumnTrack,
	ExtraColumnMetadataServices,
} from './dependencies.ts'
import type { createExtraColumnMetadataCache } from './metadata-cache.ts'

type Cache = ReturnType<typeof createExtraColumnMetadataCache>

type BatchRequest = {
	playCountIds?: Array<string>
	coreIds?: Array<string>
	tempoKeyIds?: Array<string>
	existingMetaMap?: Map<string, ColumnTrack> | null
}

export function createExtraColumnBatchReads(
	services: ExtraColumnMetadataServices,
	cache: Cache
) {
	const {
		idb,
		BPM_KEY_CACHE_PREFIX,
		getAudioStatsCacheKey,
		CACHE_EXPIRE_AUDIO_FEATURES,
	} = services

	async function fetchFast({
		playCountIds = [],
		coreIds = [],
		tempoKeyIds = [],
		existingMetaMap,
	}: BatchRequest) {
		const tempoKey = new Map<string, ColumnAudioStats>()
		const extensionQuery: Array<MetadataQuery['extensionQuery'][number]> = []
		for (const { kind, ids } of [
			{ kind: 185, ids: playCountIds },
			{ kind: 10, ids: coreIds },
			{ kind: 222, ids: tempoKeyIds },
		]) {
			const entityUri = Array.from(
				new Set(ids.filter(Boolean)),
				(id) => `spotify:track:${id}`
			)
			if (entityUri.length > 0) {
				extensionQuery.push({ extensionKind: kind, entityUri })
			}
		}
		if (extensionQuery.length === 0) return { tempoKey, ok: true }

		const client = services.getMetadataClient()
		if (!client) return { tempoKey, ok: false }
		let response: MetadataResponse | null | undefined
		try {
			response = await fetchMetadataWithTimeout(client, { extensionQuery })
		} catch (error) {
			console.warn(
				'[BoxsMix] Bundled Esperanto extra-column fetch failed',
				error
			)
			return { tempoKey, ok: false }
		}

		const extensions = Array.isArray(response?.extension)
			? response.extension
			: []
		function payloads(kind: number) {
			if (!extensionQuery.some(({ extensionKind }) => extensionKind === kind)) {
				return []
			}
			const items = extensions
				.filter(Boolean)
				.find(({ extensionKind }) => extensionKind === kind)?.entityExtension
			if (!Array.isArray(items)) return []
			return items
				.filter(Boolean)
				.flatMap(({ header, extensionData, entityUri }) => {
					const status = header?.statusCode
					const data = extensionData?.value
					const id = entityUri?.split(':')[2]
					return id &&
						data &&
						!header?.isEmpty &&
						(status === undefined || status === 200)
						? [{ id, data }]
						: []
				})
		}

		const playCounts = payloads(185).flatMap(({ id, data }) => {
			const count = services.parsePlayCount(data)
			if (count === null || !Number.isFinite(count) || count < 0) return []
			cache.set('playCounts', id, count)
			return [{ key: id, val: count }]
		})
		const releaseDates = []
		const tracks = []
		for (const { id, data } of payloads(10)) {
			const track = services.parseCoreMetadata(data, id)
			if (!track) continue
			const { popularity, releaseDate, trackNumber, discNumber, albumType } =
				track
			if (popularity != null) cache.set('popularity', id, popularity)
			if (releaseDate) {
				cache.set('releaseDates', id, releaseDate)
				releaseDates.push({
					key: id,
					val: {
						date: releaseDate,
						trackNumber: trackNumber ?? 0,
						discNumber: discNumber === 0 ? 1 : (discNumber ?? 1),
					},
				})
			}
			tracks.push({
				key: id,
				val: services.mergeTrackCacheData(
					existingMetaMap?.get(id),
					track,
					Boolean(albumType)
				),
			})
		}

		const audio = payloads(222).flatMap(({ id, data }) => {
			const stats = tempoKeyFields(services.parseTempoKey(data))
			if (!stats) return []
			tempoKey.set(id, stats)
			cache.set('tempoKey', id, stats)
			return [{ key: `${BPM_KEY_CACHE_PREFIX}${id}`, val: stats }]
		})

		const writes = []
		if (playCounts.length > 0) {
			writes.push(idb.setMany('playCounts', playCounts))
		}
		if (tracks.length > 0) writes.push(idb.setMany('trackMetadata', tracks))
		if (releaseDates.length > 0) {
			writes.push(idb.setMany('releaseDates', releaseDates))
		}
		if (audio.length > 0) writes.push(idb.setMany('aiData', audio))
		if (writes.length > 0) void Promise.allSettled(writes)
		return { tempoKey, ok: true }
	}

	async function getTempoKey(ids: Array<string>, isCancelled: () => boolean) {
		const results: Record<string, ColumnAudioStats | undefined> = {}
		const missing = Array.from(new Set(ids.filter(Boolean))).filter((id) => {
			const full = cache.get('audioStats', id, CACHE_EXPIRE_AUDIO_FEATURES)
			const fast = cache.get('tempoKey', id, CACHE_EXPIRE_AUDIO_FEATURES)
			const available = full && !full._missing ? full : fast
			if (!available || available._missing) return true
			results[id] = available
			return false
		})
		if (missing.length === 0 || isCancelled()) return results
		const fastKey = (id: string) => `${BPM_KEY_CACHE_PREFIX}${id}`
		const saved = await idb.getMany(
			'aiData',
			[...missing.map(getAudioStatsCacheKey), ...missing.map(fastKey)],
			CACHE_EXPIRE_AUDIO_FEATURES
		)
		if (isCancelled()) return results
		const toFetch = missing.filter((id) => {
			const full = saved.get(getAudioStatsCacheKey(id))
			const stats = full?.stats ?? full
			if (
				stats &&
				((stats.tempo != null && stats.tempo > 0) ||
					(stats.key_raw !== undefined && stats.key_raw !== -1))
			) {
				if (!stats._partialFallback && stats.energy != null) {
					cache.set('audioStats', id, stats)
				}
				results[id] = stats
				return false
			}
			const fast = saved.get(fastKey(id))
			if (!fast) return true
			cache.set('tempoKey', id, fast)
			results[id] = fast
			return false
		})

		const fallback = []
		for (
			let offset = 0;
			offset < toFetch.length && !isCancelled();
			offset += 500
		) {
			const batch = toFetch.slice(offset, offset + 500)
			const { tempoKey, ok } = await fetchFast({ tempoKeyIds: batch })
			if (ok) {
				for (const [id, stats] of tempoKey) results[id] = stats
			} else {
				fallback.push(...batch)
			}
		}
		if (fallback.length > 0 && !isCancelled()) {
			const recovered = await services.fetchInternalAudioFeaturesBatch(fallback)
			const entries = fallback.flatMap((id) => {
				const stats = tempoKeyFields(recovered[id])
				if (!stats) return []
				results[id] = stats
				cache.set('tempoKey', id, stats)
				return [{ key: fastKey(id), val: stats }]
			})
			if (entries.length > 0) {
				void idb.setMany('aiData', entries).catch(() => undefined)
			}
		}
		return results
	}

	return { fetchFast, getTempoKey }
}

function tempoKeyFields(stats: ColumnAudioStats | null | undefined) {
	if (!stats) return
	const { tempo, key_raw, mode, key, camelot } = stats
	return { tempo, key_raw, mode, key, camelot }
}
