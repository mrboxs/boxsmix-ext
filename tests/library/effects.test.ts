import { afterEach, expect, test, vi } from 'vite-plus/test'
import { processBatchesWithDelay } from '../../src/library/batch.ts'
import { fetchMetadataWithTimeout, request } from '../../src/library/effects.ts'
import { startBoxsmix } from '../../src/library/bootstrap.ts'

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

test('BoxsMix forwards Spotify and fetch rejection values to existing fallback code', async () => {
	const aborted = new DOMException('Stopped', 'AbortError')
	vi.stubGlobal('fetch', () => Promise.reject(aborted))
	await expect(request('https://example.com')).rejects.toBe(aborted)

	const missing = new Error('Metadata unavailable')
	const client = { fetch: () => Promise.reject(missing) }
	await expect(fetchMetadataWithTimeout(client, {})).rejects.toBe(missing)
})

test('BoxsMix batches keep result order and report only processed tracks', async () => {
	vi.useFakeTimers()
	const progress = vi.fn()
	const processTrack = vi.fn((n: number) => Promise.resolve(n === 2 ? null : n))
	const sorted = processBatchesWithDelay(
		[1, 2, 3],
		2,
		100,
		progress,
		processTrack
	)
	await vi.advanceTimersByTimeAsync(99)
	expect(processTrack.mock.calls).toEqual([[1], [2]])
	expect(progress.mock.calls).toEqual([[67]])
	await vi.advanceTimersByTimeAsync(1)
	await expect(sorted).resolves.toEqual([1, 3])
	expect(progress.mock.calls).toEqual([[67], [100]])
})

test('BoxsMix waits for the player API before starting the library', async () => {
	vi.useFakeTimers()
	const host = {
		React: {},
		ReactDOM: {},
		GraphQL: {},
		Platform: { PlaylistAPI: { getContents: vi.fn() } },
		Player: {} as { addEventListener?: () => void },
	}
	vi.stubGlobal('window', { Spicetify: host })
	const start = vi.fn(() => Promise.resolve())
	startBoxsmix(start)
	await vi.advanceTimersByTimeAsync(50)
	expect(start).not.toHaveBeenCalled()
	host.Player.addEventListener = vi.fn()
	await vi.advanceTimersByTimeAsync(50)
	expect(start).toHaveBeenCalledOnce()
})
