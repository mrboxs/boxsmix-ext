import { afterEach, expect, test, vi } from 'vite-plus/test'
import { createBoxsmixCache } from '../src/boxsmix/cache.ts'
import type { BoxsmixStore } from '../src/boxsmix/cache.ts'

async function setup() {
	const pending: Array<(value: string | null) => void> = []
	const read = vi.fn(() => {
		const tx = {
			oncomplete: undefined as (() => void) | undefined,
			objectStore: () => ({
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
				objectStore: () => ({ put: vi.fn(), delete: vi.fn(), clear: vi.fn() }),
			}
			queueMicrotask(() => tx.oncomplete?.())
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
