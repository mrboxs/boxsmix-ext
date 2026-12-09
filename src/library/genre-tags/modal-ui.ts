import { checkSvgIcon, copyIconSVG } from '../icons.ts'

export const smallCopyIcon = copyIconSVG
	.replace('width="16px"', 'width="12px"')
	.replace('height="16px"', 'height="12px"')

export function copyGenre(
	button: HTMLElement,
	name: string,
	copiedColor = 'rgb(var(--sp-pg-accent-light, 198, 145, 245))'
) {
	const showCopied = () => {
		button.style.color = copiedColor
		button.innerHTML = checkSvgIcon
		setTimeout(() => {
			button.style.color = ''
			button.innerHTML = smallCopyIcon
		}, 1000)
	}
	const fallback = () => {
		const input = document.createElement('textarea')
		input.value = name
		input.style.cssText = 'position:fixed;opacity:0;pointer-events:none;'
		document.body.appendChild(input)
		input.select()
		// oxlint-disable-next-line typescript/no-deprecated -- Older Spotify clients lack clipboard access.
		document.execCommand('copy')
		input.remove()
		showCopied()
	}
	const clipboard = (navigator as { clipboard?: Clipboard }).clipboard
	if (clipboard) void clipboard.writeText(name).then(showCopied).catch(fallback)
	else fallback()
}

export function keepGenreWindowOnScreen(modal: HTMLElement, resetDock = false) {
	const { innerWidth, innerHeight } = window
	const rect = modal.getBoundingClientRect()
	const left = parseFloat(modal.style.left) || rect.left
	modal.style.left = `${Math.max(10, Math.min(left, innerWidth - rect.width - 10))}px`
	if (!resetDock && modal.classList.contains('docked-bottom')) {
		const bottom = parseFloat(modal.style.bottom) || innerHeight - rect.bottom
		modal.style.bottom = `${Math.max(10, Math.min(bottom, innerHeight - rect.height - 70))}px`
		modal.style.top = 'auto'
	} else {
		const top = parseFloat(modal.style.top) || rect.top
		modal.style.top = `${Math.max(70, Math.min(top, innerHeight - rect.height - 10))}px`
		modal.style.bottom = 'auto'
		if (resetDock) modal.classList.remove('docked-bottom')
	}
}

export type GenreWindowContent = {
	modal: HTMLElement
	content: HTMLElement
	signal: AbortSignal
}

export function transitionGenreWindowContent(
	{ modal, content, signal }: GenreWindowContent,
	html: string,
	onRender: () => void,
	onEnd: () => void,
	scrollable: boolean
) {
	if (signal.aborted) return
	if (scrollable) content.scrollTop = 0
	else content.style.overflow = 'hidden'
	const rect = modal.getBoundingClientRect()
	const startHeight = rect.height
	modal.style.transition = 'none'
	modal.style.height = `${startHeight}px`
	modal.style.overflow = 'hidden'
	content.innerHTML = html
	onRender()

	requestAnimationFrame(() => {
		if (signal.aborted) return
		const viewportHeight = window.innerHeight
		modal.style.height = 'auto'
		const targetHeight = scrollable
			? Math.min(modal.offsetHeight, viewportHeight * 0.8)
			: modal.offsetHeight
		modal.style.height = `${startHeight}px`
		void modal.offsetHeight

		let targetTop = modal.style.top
		let targetBottom = modal.style.bottom
		if (modal.classList.contains('docked-bottom')) {
			const bottom =
				parseFloat(modal.style.bottom) || viewportHeight - rect.bottom
			if (viewportHeight - bottom - targetHeight < 70) {
				targetBottom = `${Math.max(10, viewportHeight - 70 - targetHeight)}px`
			}
		} else {
			const top = parseFloat(modal.style.top) || rect.top
			if (top + targetHeight > viewportHeight - 10) {
				targetTop = `${Math.max(70, viewportHeight - 10 - targetHeight)}px`
			}
		}

		const resetHeight = () => {
			if (signal.aborted) return
			modal.style.height = 'auto'
			modal.style.transition = 'none'
			onEnd()
		}
		if (scrollable && Math.abs(startHeight - targetHeight) < 2) {
			resetHeight()
			return
		}
		modal.style.transition =
			'height 0.3s cubic-bezier(0.2, 0, 0, 1), top 0.3s cubic-bezier(0.2, 0, 0, 1), bottom 0.3s cubic-bezier(0.2, 0, 0, 1)'
		modal.style.height = `${targetHeight}px`
		modal.style.top = targetTop
		modal.style.bottom = targetBottom
		const timer = setTimeout(finish, 350)
		const stop = () => {
			clearTimeout(timer)
			modal.removeEventListener('transitionend', finish)
		}
		function finish() {
			stop()
			signal.removeEventListener('abort', stop)
			resetHeight()
		}
		modal.addEventListener('transitionend', finish, { once: true })
		signal.addEventListener('abort', stop, { once: true })
	})
}
