import type { ColumnAudioStats, ColumnDate } from './dependencies.ts'

type CacheValues = {
	playCounts: number | 'N/A'
	releaseDates: ColumnDate
	trueReleaseDates: ColumnDate | { date: ColumnDate; albumId?: string | null }
	popularity: number
	audioStats: ColumnAudioStats
	tempoKey: ColumnAudioStats
}

type Store = keyof CacheValues
type Entry<Value> = { val: Value; ts: number }

export function createExtraColumnMetadataCache() {
	const stores: { [Key in Store]: Map<string, Entry<CacheValues[Key]>> } = {
		playCounts: new Map(),
		releaseDates: new Map(),
		trueReleaseDates: new Map(),
		popularity: new Map(),
		audioStats: new Map(),
		tempoKey: new Map(),
	}

	function get<Key extends Store>(
		store: Key,
		key: string,
		expireMs?: number | null
	) {
		const cache = stores[store]
		const entry = cache.get(key)
		if (!entry) return
		if (expireMs && Date.now() - entry.ts >= expireMs) {
			cache.delete(key)
			return
		}
		return entry.val
	}

	function set<Key extends Store>(
		store: Key,
		key: string,
		val: CacheValues[Key]
	) {
		if (!key) return
		const cache = stores[store]
		if (cache.size >= 25000) {
			let pruned = 0
			for (const id of cache.keys()) {
				cache.delete(id)
				if (++pruned >= 5000) break
			}
		}
		cache.set(key, { val, ts: Date.now() })
	}

	return { get, set }
}
