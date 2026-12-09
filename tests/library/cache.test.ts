import { afterEach, expect, test, vi } from 'vite-plus/test'
import { createBoxsmixCache } from '../../src/library/cache.ts'
import type { BoxsmixStore } from '../../src/library/cache.ts'

async function setup({
	writeEvent = 'oncomplete',
	readAllEvent = 'oncomplete',
	existingKey,
}: {
	writeEvent?: 'oncomplete' | 'onabort' | 'onerror'
	readAllEvent?: 'oncomplete' | 'onabort' | 'onerror'
	existingKey?: IDBValidKey
} = {}) {
	const pending: Array<(value: string | null) => void> = []
	const read = vi.fn(() => {
		const tx = {
			oncomplete: undefined as (() => void) | undefined,
			onabort: undefined as (() => void) | undefined,
			onerror: undefined as (() => void) | undefined,
			objectStore: () => ({
				getAllKeys: () => ({ result: [] }),
				getAll: () => {
					queueMicrotask(() => tx[readAllEvent]?.())
					return { result: [] }
				},
				get: () => {
					const request: {
						onsuccess?: () => void
						result?: { val: string; ts: number }
					} = {}
					pending.push((value) => {
						if (value !== null) request.result = { val: value, ts: Date.now() }
						request.onsuccess?.()
						tx.oncomplete?.()
					})
					return request
				},
			}),
		}
		return tx
	})
	const add =
		vi.fn<(item: { val: string; ts: number }, key: IDBValidKey) => void>()
	const db = {
		transaction: (_stores: Array<string>, mode: IDBTransactionMode) => {
			if (mode === 'readonly') return read()
			const tx = {
				oncomplete: undefined as (() => void) | undefined,
				onabort: undefined as (() => void) | undefined,
				onerror: undefined as (() => void) | undefined,
				objectStore: () => ({
					put: vi.fn(),
					add,
					delete: vi.fn(),
					clear: vi.fn(),
					getKey: () => {
						const request: { result?: IDBValidKey; onsuccess?: () => void } = {
							result: existingKey,
						}
						if (writeEvent === 'oncomplete') {
							queueMicrotask(() => request.onsuccess?.())
						}
						return request
					},
				}),
			}
			queueMicrotask(() => queueMicrotask(() => tx[writeEvent]?.()))
			return tx
		},
	}
	vi.stubGlobal('indexedDB', {
		open: () => {
			const request: { result: typeof db; onsuccess?: () => void } = {
				result: db,
			}
			queueMicrotask(() => request.onsuccess?.())
			return request
		},
	})
	const cache = createBoxsmixCache<Record<BoxsmixStore, string>>()
	await cache.init()
	return { cache, pending, read, add }
}

afterEach(() => vi.unstubAllGlobals())

test('a pending disk read returns its value and preserves a newer memory write', async () => {
	const { cache, pending, read } = await setup()
	const reading = cache.get('trackMetadata', 'track')
	await cache.set('trackMetadata', 'track', 'newer')
	pending[0]('older')
	await expect(reading).resolves.toBe('older')
	await expect(cache.get('trackMetadata', 'track')).resolves.toBe('newer')
	expect(read).toHaveBeenCalledTimes(1)
})

test('a pending disk read cannot restore memory entries after a clear', async () => {
	const { cache, pending, read } = await setup()
	const reading = cache.get('trackMetadata', 'track')
	await cache.clear('trackMetadata')
	pending[0]('older')
	await expect(reading).resolves.toBe('older')
	const next = cache.get('trackMetadata', 'track')
	expect(read).toHaveBeenCalledTimes(2)
	pending[1](null)
	await expect(next).resolves.toBeNull()
})

test('a pending bulk read cannot restore a deleted key', async () => {
	const { cache, pending, read } = await setup()
	const reading = cache.getMany('trackMetadata', ['track'])
	await cache.del('trackMetadata', 'track')
	pending[0]('older')
	await expect(reading).resolves.toEqual(new Map([['track', 'older']]))
	const next = cache.get('trackMetadata', 'track')
	expect(read).toHaveBeenCalledTimes(2)
	pending[1](null)
	await expect(next).resolves.toBeNull()
})

test.each(['onabort', 'onerror'] as const)(
	'settings report failed transactions while cache writes remain best effort (%s)',
	async (event) => {
		const { cache } = await setup({ writeEvent: event, readAllEvent: event })
		const entries = [{ key: 'boxsmix-setting', val: 'saved value' }]
		await expect(cache.setMany('settings', entries)).rejects.toThrow(
			'IndexedDB write did not commit'
		)
		await expect(cache.getAll('settings')).rejects.toThrow(
			'IndexedDB read did not complete'
		)
		await expect(
			cache.setMany('trackMetadata', entries)
		).resolves.toBeUndefined()
		await expect(cache.getAll('trackMetadata')).resolves.toEqual({})
	}
)

test('an aborted committed history write does not become readable in memory', async () => {
	const { cache, pending, read } = await setup({ writeEvent: 'onabort' })
	await expect(
		cache.setCommitted('jobHistory', 'job', 'uncommitted')
	).rejects.toThrow('IndexedDB write did not commit')
	const reading = cache.get('jobHistory', 'job')
	expect(read).toHaveBeenCalledOnce()
	pending[0]('previously committed')
	await expect(reading).resolves.toBe('previously committed')
})

test('a committed history insert only adds an absent key', async () => {
	const missing = await setup()
	await missing.cache.insertIfAbsentCommitted('jobHistory', 'job', 'legacy')
	expect(missing.add).toHaveBeenCalledOnce()
	const [item, key] = missing.add.mock.calls[0]
	expect(item.val).toBe('legacy')
	expect(item.ts).toBeGreaterThan(0)
	expect(key).toBe('job')

	const existing = await setup({ existingKey: 'job' })
	await existing.cache.insertIfAbsentCommitted('jobHistory', 'job', 'legacy')
	expect(existing.add).not.toHaveBeenCalled()
})

test('an aborted history lookup fails instead of inserting a record', async () => {
	const { cache, add } = await setup({ writeEvent: 'onabort' })
	await expect(
		cache.insertIfAbsentCommitted('jobHistory', 'job', 'legacy')
	).rejects.toThrow('IndexedDB write did not commit')
	expect(add).not.toHaveBeenCalled()
})
