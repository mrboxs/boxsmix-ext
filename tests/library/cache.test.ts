import { afterEach, expect, test, vi } from 'vite-plus/test'
import { createBoxsmixCache } from '../../src/library/cache.ts'
import type { BoxsmixStore } from '../../src/library/cache.ts'

async function setup({
	writeEvent = 'oncomplete',
	readAllEvent = 'oncomplete',
}: {
	writeEvent?: 'oncomplete' | 'onabort' | 'onerror'
	readAllEvent?: 'oncomplete' | 'onabort' | 'onerror'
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
	const db = {
		transaction: (_stores: Array<string>, mode: IDBTransactionMode) => {
			if (mode === 'readonly') return read()
			const tx = {
				oncomplete: undefined as (() => void) | undefined,
				onabort: undefined as (() => void) | undefined,
				onerror: undefined as (() => void) | undefined,
				objectStore: () => ({ put: vi.fn(), delete: vi.fn(), clear: vi.fn() }),
			}
			queueMicrotask(() => tx[writeEvent]?.())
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
	return { cache, pending, read }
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
