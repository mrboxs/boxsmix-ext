import { expect, test, vi } from 'vite-plus/test'
import { hydrateLibrarySettings } from '../../src/library/settings.ts'

const analysisKey = 'boxsmix-analysis-genre-sources'
const analysisValue = JSON.stringify({ spotify_track: true })

function setup() {
	const legacy = new Map([
		[analysisKey, analysisValue],
		['boxsmix-obsolete-setting', 'old value'],
	])
	const disk = new Map<string, string>()
	const storage = {
		get length() {
			return legacy.size
		},
		key: (index: number) => [...legacy.keys()][index] ?? null,
		getItem: (key: string) => legacy.get(key) ?? null,
		setItem: (key: string, value: string) => void legacy.set(key, value),
		removeItem: (key: string) => void legacy.delete(key),
	}
	const cache = {
		getAll: vi.fn(() => Promise.resolve(Object.fromEntries(disk))),
		setMany: vi.fn(
			(
				_store: 'settings',
				entries: ReadonlyArray<{ key: string; val: string }>
			) => {
				for (const { key, val } of entries) disk.set(key, val)
				return Promise.resolve()
			}
		),
		delMany: vi.fn((_store: 'settings', keys: ReadonlyArray<string>) => {
			for (const key of keys) disk.delete(key)
			return Promise.resolve()
		}),
	}
	const hydrate = (memory: Partial<Record<string, string>> = {}) =>
		hydrateLibrarySettings({
			cache,
			memory,
			storage,
			validKeys: new Set([analysisKey]),
		}).then(() => memory)
	return { disk, storage, cache, hydrate }
}

test('migrates valid settings only and drops obsolete values', async () => {
	const { disk, storage, hydrate } = setup()
	await expect(hydrate()).resolves.toEqual({ [analysisKey]: analysisValue })
	expect(storage.getItem(analysisKey)).toBeNull()
	expect(storage.getItem('boxsmix-obsolete-setting')).toBeNull()
	expect([...disk]).toEqual([[analysisKey, analysisValue]])
	await expect(hydrate()).resolves.toEqual({ [analysisKey]: analysisValue })
})

test('a failed settings migration keeps the legacy values available for a retry', async () => {
	const { cache, storage, disk, hydrate } = setup()
	cache.setMany.mockRejectedValueOnce(new Error('Transaction aborted'))
	const memory = {}
	await expect(hydrate(memory)).rejects.toThrow('Transaction aborted')
	expect(memory).toEqual({ [analysisKey]: analysisValue })
	expect(storage.getItem(analysisKey)).toBe(analysisValue)
	expect(disk.has(analysisKey)).toBe(false)

	await expect(hydrate()).resolves.toEqual({ [analysisKey]: analysisValue })
	expect(disk.get(analysisKey)).toBe(analysisValue)
	expect(storage.getItem(analysisKey)).toBeNull()
})

test('a failed settings read leaves both the saved value and the legacy copy intact', async () => {
	const { cache, disk, storage, hydrate } = setup()
	disk.set(analysisKey, 'newer value')
	cache.getAll.mockRejectedValueOnce(new Error('Read failed'))
	await expect(hydrate()).rejects.toThrow('Read failed')
	expect(cache.setMany).not.toHaveBeenCalled()
	expect(storage.getItem(analysisKey)).toBe(analysisValue)
	await expect(hydrate()).resolves.toEqual({ [analysisKey]: 'newer value' })
	expect(disk.get(analysisKey)).toBe('newer value')
})
