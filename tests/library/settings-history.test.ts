import { afterEach, expect, test, vi } from 'vite-plus/test'
import {
	bindOverlayClose,
	removeSettingsOverlay,
} from '../../src/library/settings-backup/dialog-dom.ts'
import type { SettingsOverlay } from '../../src/library/settings-backup/dialog-dom.ts'
import { createNotificationHistory } from '../../src/library/settings-backup/notification-history.ts'
import type { NotificationHistoryEntry } from '../../src/library/settings-backup/notification-history.ts'

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

test('notification history keeps legacy counts, distinguishes silent skips, and clears the existing store', async () => {
	const oldEntry = { id: 1, text: 'Genre skipped', type: 'info', timestamp: 10 }
	vi.spyOn(Date, 'now').mockReturnValue(20)
	const disk = vi.fn(
		(_store: string, _key: string, _entries: Array<NotificationHistoryEntry>) =>
			Promise.resolve()
	)
	const history = createNotificationHistory({
		get: () => Promise.resolve([oldEntry]),
		set: disk,
	})
	await history.load()
	history.record(oldEntry.text, oldEntry.type)
	expect(history.entries).toEqual([{ ...oldEntry, timestamp: 20, count: 2 }])
	history.record(oldEntry.text, oldEntry.type, false)
	expect(history.entries.map(({ count }) => count)).toEqual([1, 2])
	for (let i = 0; i < 100; i++) history.record(`Message ${i}`, 'warning')
	expect(history.entries).toHaveLength(100)
	expect(history.entries.at(0)?.text).toBe('Message 99')
	history.clear()
	expect(history.entries).toEqual([])
	expect(disk).toHaveBeenLastCalledWith('notificationHistory', 'logs', [])
})

test('replacing and dismissing child dialogs removes their Escape listeners', async () => {
	vi.useFakeTimers()
	const frame = (callback: FrameRequestCallback) =>
		setTimeout(() => callback(0), 16)
	vi.stubGlobal('requestAnimationFrame', frame)
	const mockOverlay = () =>
		Object.assign(new EventTarget(), {
			style: { opacity: '0', pointerEvents: '' },
			remove: vi.fn(),
		})
	const first = mockOverlay()
	const second = mockOverlay()
	const page = Object.assign(new EventTarget(), { querySelector: () => first })
	const closeButton = new EventTarget() as HTMLElement
	vi.stubGlobal('document', page)
	const previous = bindOverlayClose(
		first as unknown as SettingsOverlay,
		closeButton
	)
	removeSettingsOverlay('test-dialog')
	expect(previous.signal.aborted).toBe(true)
	expect(first.remove).toHaveBeenCalledOnce()

	const current = bindOverlayClose(
		second as unknown as SettingsOverlay,
		closeButton
	)
	const escape = () =>
		Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' })
	const close = escape()
	page.dispatchEvent(close)
	expect(close.defaultPrevented).toBe(true)
	expect(current.signal.aborted).toBe(true)
	expect(second.style.pointerEvents).toBe('none')
	const subsequent = escape()
	page.dispatchEvent(subsequent)
	expect(subsequent.defaultPrevented).toBe(false)
	await vi.runAllTimersAsync()
	expect(first.style.opacity).toBe('0')
	expect(first.remove).toHaveBeenCalledOnce()
	expect(second.remove).toHaveBeenCalledOnce()
})
