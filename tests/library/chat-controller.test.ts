import { afterEach, expect, test, vi } from 'vite-plus/test'
import { createChatController } from '../../src/library/chat/controller.ts'

const SAVED_VISIBILITY_KEY = 'boxsmix-chat-panel-visible'

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

function setup(savedVisibility = 'false') {
	vi.useFakeTimers()
	const button = { classList: { add: vi.fn(), remove: vi.fn() } }
	const panel = {
		classList: { add: vi.fn(), remove: vi.fn() },
		style: { transition: '', opacity: '', pointerEvents: '' },
		cleanup: vi.fn(),
		remove: vi.fn(),
	}
	const storage = {
		getItem: vi.fn((key: string) =>
			key === SAVED_VISIBILITY_KEY ? savedVisibility : null
		),
		setItem: vi.fn<(key: string, value: string) => void>(),
	}
	vi.stubGlobal('document', {
		getElementById: (id: string) =>
			id === 'boxsmix-chat-panel' ? panel : null,
		querySelector: (selector: string) =>
			selector === '#liveChatBtn' ? button : null,
	})
	vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
		setTimeout(() => callback(performance.now()), 16)
	)
	const createPanel = vi.fn(() => {
		const element = document.getElementById('boxsmix-chat-panel')
		if (!element) throw new Error('Missing chat panel fixture')
		return element
	})
	const showNotification = vi.fn()
	const chat = createChatController({ storage, createPanel, showNotification })
	return { chat, storage, createPanel, button, panel }
}

test('toggling chat persists visibility, reveals it after two frames and cleans up before removal', () => {
	const { chat, storage, createPanel, button, panel } = setup()
	chat.toggle()
	expect(storage.setItem).toHaveBeenLastCalledWith(SAVED_VISIBILITY_KEY, 'true')
	expect(createPanel).toHaveBeenCalledOnce()
	expect(button.classList.add).toHaveBeenCalledWith('active')
	vi.advanceTimersByTime(31)
	expect(panel.classList.add).not.toHaveBeenCalled()
	vi.advanceTimersByTime(1)
	expect(panel.classList.add).toHaveBeenCalledWith('visible')

	chat.toggle()
	expect(storage.setItem).toHaveBeenLastCalledWith(
		SAVED_VISIBILITY_KEY,
		'false'
	)
	expect(panel.cleanup).toHaveBeenCalledOnce()
	expect(panel.classList.remove).toHaveBeenCalledWith('visible')
	expect(button.classList.remove).toHaveBeenCalledWith('active')
	vi.advanceTimersByTime(199)
	expect(panel.remove).not.toHaveBeenCalled()
	vi.advanceTimersByTime(1)
	expect(panel.remove).toHaveBeenCalledOnce()
})

test('closing Settings fades out a restored chat and keeps its saved visibility', () => {
	const { chat, storage, createPanel, button, panel } = setup('true')
	const settingsButton =
		document.querySelector<HTMLButtonElement>('#liveChatBtn')
	if (!settingsButton) throw new Error('Missing chat button fixture')
	chat.loadVisibility()
	chat.restore(settingsButton)
	chat.reveal()
	expect(createPanel).toHaveBeenCalledOnce()
	expect(button.classList.add).toHaveBeenCalledWith('active')
	expect(panel.classList.add).toHaveBeenCalledWith('visible')

	const removeSettings = vi.fn(() => {
		expect(panel.remove).not.toHaveBeenCalled()
	})
	chat.closeWithSettings(removeSettings)
	expect(panel.cleanup).toHaveBeenCalledOnce()
	expect(panel.style).toEqual({
		transition: 'opacity 0.2s ease',
		opacity: '0',
		pointerEvents: 'none',
	})
	expect(removeSettings).not.toHaveBeenCalled()
	vi.advanceTimersByTime(200)
	expect(removeSettings).toHaveBeenCalledOnce()
	expect(panel.remove).toHaveBeenCalledOnce()
	expect(storage.setItem).not.toHaveBeenCalled()
	chat.saveVisibility()
	expect(storage.setItem).toHaveBeenLastCalledWith(SAVED_VISIBILITY_KEY, 'true')
})

test('toggling chat without a backend reports its unavailability before changing settings', () => {
	const storage = { getItem: vi.fn(), setItem: vi.fn() }
	const showNotification = vi.fn()
	const chat = createChatController({
		storage,
		createPanel: null,
		showNotification,
	})
	chat.toggle()
	expect(showNotification).toHaveBeenCalledWith(
		'BoxsMix chat requires a configured backend.',
		true
	)
	expect(storage.setItem).not.toHaveBeenCalled()
})
