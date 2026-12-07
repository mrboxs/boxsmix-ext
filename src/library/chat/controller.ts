import { CHAT_PANEL_ID, positionChatPanel } from './layout.ts'

export const STORAGE_KEY_CHAT_PANEL_VISIBLE = 'boxsmix-chat-panel-visible'
const CLOSE_DELAY_MS = 200

type ChatPanel = HTMLElement & { cleanup?: () => void }

type ChatControllerOptions = {
	storage: Pick<Storage, 'getItem' | 'setItem'>
	createPanel: (() => HTMLElement) | null
	showNotification: (text: string, isError: boolean) => void
}

function findPanel(): ChatPanel | null {
	return document.getElementById(CHAT_PANEL_ID)
}

function cleanUpPanel(panel: ChatPanel) {
	if (typeof panel.cleanup === 'function') panel.cleanup()
}

export function createChatController({
	storage,
	createPanel,
	showNotification,
}: ChatControllerOptions) {
	let visible = false

	function loadVisibility() {
		visible = storage.getItem(STORAGE_KEY_CHAT_PANEL_VISIBLE) === 'true'
	}

	function saveVisibility() {
		storage.setItem(STORAGE_KEY_CHAT_PANEL_VISIBLE, String(visible))
	}

	function toggle() {
		if (!createPanel) {
			showNotification('BoxsMix chat requires a configured backend.', true)
			return
		}
		const button =
			document
				.querySelector<HTMLElement>('.boxsmix-settings')
				?.shadowRoot?.querySelector<HTMLButtonElement>('#liveChatBtn') ??
			document.querySelector<HTMLButtonElement>('#liveChatBtn')
		visible = !visible
		saveVisibility()

		if (visible) {
			const panel = createPanel()
			positionChatPanel(panel)
			panel.style.transition = ''
			panel.style.opacity = ''
			panel.style.pointerEvents = ''

			requestAnimationFrame(() => {
				requestAnimationFrame(() => {
					panel.classList.add('visible')
				})
			})
			button?.classList.add('active')
			return
		}

		const panel = findPanel()
		if (panel) {
			cleanUpPanel(panel)
			panel.classList.remove('visible')
			setTimeout(() => panel.remove(), CLOSE_DELAY_MS)
		}
		button?.classList.remove('active')
	}

	function restore(button: HTMLButtonElement) {
		if (visible && createPanel) {
			positionChatPanel(createPanel())
			button.classList.add('active')
		}
	}

	function reveal() {
		findPanel()?.classList.add('visible')
	}

	function closeWithSettings(removeSettings: () => void) {
		const panel = findPanel()
		if (panel) {
			cleanUpPanel(panel)
			panel.style.transition = 'opacity 0.2s ease'
			panel.style.opacity = '0'
			panel.style.pointerEvents = 'none'
			panel.classList.remove('visible')
		}

		setTimeout(() => {
			removeSettings()
			panel?.remove()
		}, CLOSE_DELAY_MS)
	}

	function removeImmediately() {
		const panel = findPanel()
		if (panel) {
			cleanUpPanel(panel)
			panel.remove()
		}
	}

	function hasDraft() {
		const message =
			document.querySelector<HTMLTextAreaElement>('#sp-chat-input')
		const name = document.querySelector<HTMLInputElement>('#sp-chat-name-input')
		if (message?.value.trim()) return true
		return (
			name !== null &&
			document.getElementById('sp-chat-name-overlay')?.style.display ===
				'flex' &&
			name.value.trim() !== ''
		)
	}

	return {
		loadVisibility,
		saveVisibility,
		toggle,
		restore,
		reveal,
		closeWithSettings,
		removeImmediately,
		hasDraft,
	}
}
