import { afterEach, expect, test, vi } from 'vite-plus/test'
import { createFilterUpdates } from '../../src/library/custom-filter/filter-updates.ts'
import { applyFilterRowSelection } from '../../src/library/custom-filter/tracks.ts'

afterEach(() => {
	vi.useRealTimers()
})

test('flushing applies a debounced filter immediately and clears its timer', async () => {
	vi.useFakeTimers()
	const recompute = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
	const updates = createFilterUpdates(recompute, new AbortController().signal)
	updates.schedule(vi.fn(), vi.fn())
	expect(recompute).not.toHaveBeenCalled()

	await updates.flush()
	expect(recompute).toHaveBeenCalledOnce()

	await vi.advanceTimersByTimeAsync(800)
	expect(recompute).toHaveBeenCalledOnce()
})

test('flushing waits for an in-flight update and applies edits queued during it', async () => {
	vi.useFakeTimers()
	let finishFirstUpdate: () => void = () => undefined
	const firstUpdate = new Promise<void>((resolve) => {
		finishFirstUpdate = resolve
	})
	const recompute = vi
		.fn<() => Promise<void>>()
		.mockReturnValueOnce(firstUpdate)
		.mockResolvedValue(undefined)
	const updates = createFilterUpdates(recompute, new AbortController().signal)
	const started = updates.update()
	const ready = updates.flush()
	await Promise.resolve()
	expect(recompute).toHaveBeenCalledOnce()

	updates.schedule(vi.fn(), vi.fn())
	finishFirstUpdate()
	await started
	await ready
	expect(recompute).toHaveBeenCalledTimes(2)
	expect(vi.getTimerCount()).toBe(0)
})

test('flushing preserves manual removals and restores made while filtering', async () => {
	const uri = 'spotify:track:same'
	const removed = { uri, uid: 'row-1', isRemoved: false }
	const duplicate = {
		uri,
		uid: 'row-2',
		isRemoved: false,
		isRemovedByStatus: true,
	}
	const restored = {
		uri: 'spotify:track:other',
		uid: 'row-3',
		isRemoved: true,
		isRemovedByRange: true,
	}
	const tracks = [removed, duplicate, restored]
	const manuallyEditedRows = new Set<(typeof tracks)[number]>()
	let finishMetadata: () => void = () => undefined
	const metadata = new Promise<void>((resolve) => {
		finishMetadata = resolve
	})
	const recompute = vi.fn(async () => {
		await metadata
		applyFilterRowSelection(tracks, manuallyEditedRows)
	})
	const updates = createFilterUpdates(recompute, new AbortController().signal)
	const initialUpdate = updates.update()
	await Promise.resolve()
	expect(recompute).toHaveBeenCalledOnce()

	removed.isRemoved = true
	restored.isRemoved = false
	manuallyEditedRows.add(removed)
	manuallyEditedRows.add(restored)
	const flushed = updates.flush()
	finishMetadata()
	await initialUpdate
	await flushed

	expect(tracks.filter((track) => !track.isRemoved)).toEqual([restored])
})

test('closing the modal cancels a pending debounce', async () => {
	vi.useFakeTimers()
	const recompute = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
	const controller = new AbortController()
	const updates = createFilterUpdates(recompute, controller.signal)
	const onUpdated = vi.fn()

	updates.schedule(onUpdated, vi.fn())
	controller.abort()
	await vi.runAllTimersAsync()
	await updates.flush()
	expect(recompute).not.toHaveBeenCalled()
	expect(onUpdated).not.toHaveBeenCalled()
})

test('flushing retries a failed filter update before using its results', async () => {
	const recompute = vi
		.fn<() => Promise<void>>()
		.mockRejectedValueOnce(new Error('Metadata unavailable'))
		.mockResolvedValue(undefined)
	const updates = createFilterUpdates(recompute, new AbortController().signal)

	await expect(updates.update()).rejects.toThrow('Metadata unavailable')
	await updates.flush()
	expect(recompute).toHaveBeenCalledTimes(2)
})
