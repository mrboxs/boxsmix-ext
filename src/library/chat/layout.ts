export const CHAT_PANEL_ID = 'boxsmix-chat-panel'
export const CHAT_IMAGE_VIEWER_ID = 'sp-chat-image-viewer-overlay'
const DEFAULT_FOOTER_HEIGHT = 61

export function positionChatPanel(panel: HTMLElement) {
	const settingsModal = document.querySelector<HTMLElement>('.boxsmix-settings')
	if (!settingsModal) return

	const modalRect = settingsModal.getBoundingClientRect()
	const panelHeight = panel.offsetHeight
	const panelWidth = panel.offsetWidth
	const gap = 10
	let top = modalRect.bottom - panelHeight
	let left = modalRect.right + gap

	if (left + panelWidth > window.innerWidth - gap) {
		left = modalRect.left - panelWidth - gap
	}
	if (top < gap) top = gap

	panel.style.top = `${top}px`
	panel.style.left = `${left}px`
}

function getChatFooterHeight(
	inputContainer: HTMLElement,
	textarea: HTMLTextAreaElement,
	replyBanner: HTMLElement | null,
	attachmentBanner: HTMLElement | null
) {
	const extraHeight = Math.max(
		0,
		Math.round(textarea.getBoundingClientRect().height) - 40
	)
	let bannersHeight = 0
	if (replyBanner && replyBanner.style.display !== 'none') {
		bannersHeight += Math.round(replyBanner.getBoundingClientRect().height) + 8
	}
	if (attachmentBanner && attachmentBanner.style.display !== 'none') {
		bannersHeight +=
			Math.round(attachmentBanner.getBoundingClientRect().height) + 8
	}
	return (
		Math.round(inputContainer.getBoundingClientRect().height) -
		extraHeight -
		bannersHeight
	)
}

export function syncChatSettingsFooter(settingsFooter: HTMLElement | null) {
	const inputContainer = document.querySelector<HTMLElement>(
		'.sp-chat-input-container'
	)
	const textarea = document.querySelector<HTMLTextAreaElement>('#sp-chat-input')
	const replyBanner = document.querySelector<HTMLElement>(
		'#sp-chat-reply-banner'
	)
	const attachmentBanner = document.querySelector<HTMLElement>(
		'#sp-chat-attach-banner'
	)
	if (inputContainer && textarea && settingsFooter) {
		const height = getChatFooterHeight(
			inputContainer,
			textarea,
			replyBanner,
			attachmentBanner
		)
		if (height !== DEFAULT_FOOTER_HEIGHT) {
			settingsFooter.style.height = `${height}px`
		}
	}
}

export function resizeChatSettingsFooter(
	footer: HTMLElement,
	inputContainer: HTMLElement,
	textarea: HTMLTextAreaElement,
	replyBanner: HTMLElement | null,
	attachmentBanner: HTMLElement | null
) {
	const height = getChatFooterHeight(
		inputContainer,
		textarea,
		replyBanner,
		attachmentBanner
	)
	footer.style.height = height === DEFAULT_FOOTER_HEIGHT ? '' : `${height}px`
}
