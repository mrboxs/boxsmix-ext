import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'

const stores = [
	'playCounts',
	'releaseDates',
	'trueReleaseDates',
	'palettes',
	'aiData',
	'trackMetadata',
	'artistMonthlyListeners',
	'generatedCovers',
	'jobHistory',
	'staticData',
	'artistGenres',
	'deezerGenres',
	'notificationHistory',
	'everyNoiseArtistTags',
	'settings',
] as const

export type BoxsmixStore = (typeof stores)[number]
type Item<A> = { val: A; ts: number }
type Entry<K, A> = { key: K; val: A }

class SettingsPersistenceError extends Data.TaggedError(
	'SettingsPersistenceError'
)<{
	message: string
	cause?: DOMException | null
}> {}

function isValid<A>(item: Item<A> | undefined, expiryMs?: number | null) {
	return Boolean(item?.ts && (!expiryMs || Date.now() - item.ts < expiryMs))
}

export function createBoxsmixCache<
	Values extends Record<BoxsmixStore, unknown>,
>() {
	let db: IDBDatabase | null = null
	const memory = new Map<BoxsmixStore, Map<IDBValidKey, Item<unknown>>>()
	const revisions = new Map<BoxsmixStore, number>()

	const init = () =>
		Effect.runPromise(
			Effect.callback<void, Event>((resume) => {
				const request = indexedDB.open('BoxsmixDB', 18)
				request.onupgradeneeded = () => {
					for (const store of stores) {
						if (!request.result.objectStoreNames.contains(store)) {
							request.result.createObjectStore(store)
						}
					}
				}
				request.onsuccess = () => {
					db = request.result
					for (const store of stores) memory.set(store, new Map())
					resume(Effect.void)
				}
				request.onerror = (event) => resume(Effect.fail(event))
			})
		)

	function get<S extends BoxsmixStore>(
		store: S,
		key: IDBValidKey,
		expiryMs: number | null = null
	): Promise<Values[S] | null> {
		return Effect.runPromise(
			Effect.callback((resume) => {
				const mem = memory.get(store)
				const item = mem?.get(key) as Item<Values[S]> | undefined
				if (item) {
					if (isValid(item, expiryMs)) return resume(Effect.succeed(item.val))
					mem?.delete(key)
				}
				const missing = () => resume(Effect.succeed(null))
				if (!db) return missing()
				const revision = revisions.get(store)
				const tx = db.transaction([store], 'readonly')
				const request = tx.objectStore(store).get(key)
				request.onsuccess = () => {
					const record = request.result as Item<Values[S]> | undefined
					if (!record || !isValid(record, expiryMs)) return missing()
					if (revision === revisions.get(store)) mem?.set(key, record)
					resume(Effect.succeed(record.val))
				}
				request.onerror = tx.onerror = tx.onabort = missing
			})
		)
	}

	function getMany<S extends BoxsmixStore, K extends IDBValidKey>(
		store: S,
		keys: ReadonlyArray<K> | null,
		expiryMs: number | null = null
	): Promise<Map<K, Values[S]>> {
		return Effect.runPromise(
			Effect.callback((resume) => {
				const results = new Map<K, Values[S]>()
				const finish = () => resume(Effect.succeed(results))
				if (!db || !keys?.length) return finish()
				const missing: Array<K> = []
				const mem = memory.get(store)
				for (const key of new Set(keys)) {
					const item = mem?.get(key) as Item<Values[S]> | undefined
					if (item) {
						if (isValid(item, expiryMs)) results.set(key, item.val)
					} else {
						missing.push(key)
					}
				}
				if (missing.length === 0) return finish()
				const revision = revisions.get(store)
				const tx = db.transaction([store], 'readonly')
				const objectStore = tx.objectStore(store)
				for (const key of missing) {
					const request = objectStore.get(key)
					request.onsuccess = () => {
						const record = request.result as Item<Values[S]> | undefined
						if (record) {
							if (revision === revisions.get(store)) mem?.set(key, record)
							if (isValid(record, expiryMs)) results.set(key, record.val)
						}
					}
				}
				tx.oncomplete = tx.onerror = tx.onabort = finish
			})
		)
	}

	function write(
		store: BoxsmixStore,
		update: (target: IDBObjectStore) => void,
		requireCommit = store === 'settings'
	) {
		revisions.set(store, (revisions.get(store) ?? 0) + 1)
		return Effect.runPromise(
			Effect.callback<void, SettingsPersistenceError>((resume) => {
				const failed = (message: string, cause?: DOMException | null) =>
					resume(
						requireCommit
							? Effect.fail(new SettingsPersistenceError({ message, cause }))
							: Effect.void
					)
				if (!db) return failed('IndexedDB is unavailable')
				const tx = db.transaction([store], 'readwrite')
				tx.oncomplete = () => resume(Effect.void)
				tx.onerror = tx.onabort = () =>
					failed('IndexedDB write did not commit', tx.error)
				update(tx.objectStore(store))
			})
		)
	}

	function set<S extends BoxsmixStore>(
		store: S,
		key: IDBValidKey,
		value: Values[S]
	) {
		const item = { val: value, ts: Date.now() }
		memory.get(store)?.set(key, item)
		return write(store, (target) => {
			target.put(item, key)
		})
	}

	function setCommitted<S extends BoxsmixStore>(
		store: S,
		key: IDBValidKey,
		value: Values[S]
	) {
		const item = { val: value, ts: Date.now() }
		memory.get(store)?.delete(key)
		return write(
			store,
			(target) => {
				target.put(item, key)
			},
			true
		)
	}

	function insertIfAbsentCommitted<S extends BoxsmixStore>(
		store: S,
		key: IDBValidKey,
		value: Values[S]
	) {
		memory.get(store)?.delete(key)
		return write(
			store,
			(target) => {
				const existing = target.getKey(key)
				existing.onsuccess = () => {
					if (existing.result === undefined) {
						target.add({ val: value, ts: Date.now() }, key)
					}
				}
			},
			true
		)
	}

	function setMany<S extends BoxsmixStore>(
		store: S,
		entries: ReadonlyArray<Entry<IDBValidKey, Values[S]>>
	) {
		const now = Date.now()
		const mem = memory.get(store)
		for (const { key, val } of entries) mem?.set(key, { val, ts: now })
		if (entries.length === 0) return Promise.resolve()
		return write(store, (target) => {
			for (const { key, val } of entries) target.put({ val, ts: now }, key)
		})
	}

	function remove(store: BoxsmixStore, key: IDBValidKey) {
		memory.get(store)?.delete(key)
		return write(store, (target) => {
			target.delete(key)
		})
	}

	function removeMany(
		store: BoxsmixStore,
		keys: ReadonlyArray<IDBValidKey> | null
	) {
		const mem = memory.get(store)
		for (const key of keys ?? []) mem?.delete(key)
		if (!keys?.length) return Promise.resolve()
		return write(store, (target) => {
			for (const key of keys) target.delete(key)
		})
	}

	function clear(store: BoxsmixStore) {
		memory.get(store)?.clear()
		return write(store, (target) => {
			target.clear()
		})
	}

	function getAll<S extends BoxsmixStore>(
		store: S
	): Promise<Record<string, Values[S]>> {
		return Effect.runPromise(
			Effect.callback<Record<string, Values[S]>, SettingsPersistenceError>(
				(resume) => {
					const failed = (message: string, cause?: DOMException | null) =>
						resume(
							store === 'settings'
								? Effect.fail(new SettingsPersistenceError({ message, cause }))
								: Effect.succeed({})
						)
					if (!db) return failed('IndexedDB is unavailable')
					const tx = db.transaction([store], 'readonly')
					const target = tx.objectStore(store)
					const keys = target.getAllKeys() as IDBRequest<Array<string>>
					const values = target.getAll() as IDBRequest<Array<Item<Values[S]>>>
					tx.oncomplete = () => {
						const result: Record<string, Values[S]> = {}
						for (const [index, key] of keys.result.entries()) {
							result[key] = values.result[index].val
						}
						resume(Effect.succeed(result))
					}
					tx.onerror = tx.onabort = () =>
						failed('IndexedDB read did not complete', tx.error)
				}
			)
		)
	}

	return {
		get db() {
			return db
		},
		init,
		get,
		getMany,
		set,
		setCommitted,
		insertIfAbsentCommitted,
		setMany,
		del: remove,
		delMany: removeMany,
		clear,
		getAll,
	}
}
