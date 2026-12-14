import { isRecord } from '../../spotify/storage.ts'
import type { NotificationHistory } from '../settings-backup/notification-history.ts'

const wrapperId = 'boxsmix-notifications-wrapper'
const interactionEvents = [
	'mousemove',
	'mousedown',
	'keydown',
	'wheel',
	'touchstart',
]
const toastCloseIconSvg = `<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M1.47 1.47a.75.75 0 0 1 1.06 0L8 6.94l5.47-5.47a.75.75 0 1 1 1.06 1.06L9.06 8l5.47 5.47a.75.75 0 1 1-1.06 1.06L8 9.06l-5.47 5.47a.75.75 0 0 1-1.06-1.06L6.94 8 1.47 2.53a.75.75 0 0 1 0-1.06z"/></svg>`

const notificationStyles = `
      #boxsmix-notifications-wrapper { position: fixed; bottom: 108px; left: 0; z-index: 2147483647; display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-end; gap: 0; pointer-events: none; height: 75vh; overflow: hidden; -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 15%); mask-image: linear-gradient(to bottom, transparent 0%, black 15%); }
      .sp-notification-section { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; width: 100%; transition: margin-top 0.2s ease; flex-shrink: 0; }
      .sp-notification-divider { height: 1px; background: rgba(255, 255, 255, 0.15); width: 100%; margin: 0; opacity: 0; visibility: hidden; max-width: 450px; transition: opacity 0.1s ease, margin 0.1s ease, visibility 0.1s ease; pointer-events: none; flex-shrink: 0; }
      .boxsmix-notification-toast { position: relative; background-color: #fff; color: #000; padding: 14px 24px 14px 20px; border-radius: 0 8px 8px 0; box-shadow: 4px 4px 12px rgba(0,0,0,0.3); font-family: 'SpotifyMixUI', sans-serif; font-size: 16px; font-weight: 500; opacity: 0; transform: translateX(-100%); transition: opacity 0.3s cubic-bezier(0.25, 0.8, 0.25, 1), transform 0.35s cubic-bezier(0.1, 0.9, 0.2, 1), margin-bottom 0.25s ease, max-height 0.25s ease; pointer-events: auto; cursor: pointer; max-width: 450px; text-align: left; border-left: 10px solid #1db954; word-wrap: break-word; }
      .boxsmix-notification-toast:hover { filter: brightness(0.95); }
      .sp-toast-close { position: absolute; top: 4px; right: 4px; width: 14px; height: 14px; opacity: 0; cursor: pointer; transition: opacity 0.2s ease; display: flex; align-items: center; justify-content: center; }
      .boxsmix-notification-toast:hover .sp-toast-close { opacity: 0.5; }
      .sp-toast-close:hover { opacity: 1 !important; }
      .boxsmix-notification-toast.visible { opacity: 1; transform: translateX(0); }
      .boxsmix-notification-toast.sp-error { background-color: #e91429; color: white; border-left: 10px solid #8a0c18; }
      .boxsmix-notification-toast.sp-warning { background-color: #FFC107; color: #000; border-left: 10px solid #ff7600; }
      .boxsmix-notification-toast.sp-sticky { background-color: #2e77d0; color: white; border-left: 10px solid #16457a; }
      .boxsmix-notification-toast.hiding { opacity: 0; transform: translateX(-100%); pointer-events: none; transition: transform 0.35s ease, opacity 0.3s ease; }
  `

function mountNotificationSections() {
	const existing = document.getElementById(wrapperId)
	const wrapper = existing ?? document.createElement('div')
	if (!existing) {
		wrapper.id = wrapperId
		document.body.appendChild(wrapper)
	}

	const normal = wrapper.children.item(0)
	const divider = wrapper.children.item(1)
	const sticky = wrapper.children.item(2)
	if (
		normal?.matches('.sp-notification-section') &&
		divider?.matches('.sp-notification-divider') &&
		sticky?.matches('.sp-notification-section')
	) {
		return { normal, divider, sticky }
	}

	const normalSection = document.createElement('div')
	const stickySection = document.createElement('div')
	const newDivider = document.createElement('div')
	normalSection.className = 'sp-notification-section'
	stickySection.className = 'sp-notification-section'
	newDivider.className = 'sp-notification-divider'
	wrapper.replaceChildren(normalSection, newDivider, stickySection)
	return { normal: normalSection, divider: newDivider, sticky: stickySection }
}

export function createLibraryNotifications(
	history: Pick<NotificationHistory, 'record'>
) {
	const style = document.createElement('style')
	style.textContent = notificationStyles
	document.head.appendChild(style)
	const { normal, divider, sticky } = mountNotificationSections()

	function syncDivider() {
		divider.classList.toggle(
			'visible',
			normal.children.length > 0 && sticky.children.length > 0
		)
	}

	function showNotification(
		text: string,
		typeOrDuration: boolean | string | number = false,
		...timing: [duration?: number]
	) {
		let type = 'info'
		if (typeOrDuration === true) type = 'error'
		else if (typeof typeOrDuration === 'string') type = typeOrDuration
		const [duration = 5000] = timing
		let timeout = typeof typeOrDuration === 'number' ? typeOrDuration : duration
		const isSticky = type === 'sticky'
		if (isSticky && timing.length === 0) timeout = 0

		history.record(text, type)
		const toast = document.createElement('div')
		toast.className = 'boxsmix-notification-toast'
		if (type === 'error' || type === 'warning' || isSticky) {
			toast.classList.add(`sp-${type}`)
		}

		const message = document.createElement('span')
		message.innerText = text
		toast.appendChild(message)

		const dismissal = timeout > 0 ? new AbortController() : null
		let dismissTimer: number | undefined
		const showTimer = window.setTimeout(
			() => toast.classList.add('visible'),
			50
		)

		function remove() {
			if (toast.classList.contains('hiding')) return
			dismissal?.abort()
			window.clearTimeout(showTimer)
			window.clearTimeout(dismissTimer)
			toast.classList.remove('visible')
			toast.classList.add('hiding')
			window.setTimeout(() => {
				toast.remove()
				syncDivider()
			}, 400)
		}

		if (isSticky) {
			toast.ondblclick = remove
			toast.title = "Double-click or click the 'x' to dismiss"
			const closeButton = document.createElement('div')
			closeButton.className = 'sp-toast-close'
			closeButton.innerHTML = toastCloseIconSvg
			closeButton.onclick = (event) => {
				event.stopPropagation()
				remove()
			}
			toast.appendChild(closeButton)
		} else {
			toast.onclick = remove
			if (timeout === 0) toast.title = 'Click to dismiss'
		}

		const section = isSticky ? sticky : normal
		section.appendChild(toast)
		syncDivider()

		if (dismissal) {
			const { signal } = dismissal
			const onInteraction = () => {
				dismissal.abort()
				dismissTimer = window.setTimeout(remove, timeout)
			}
			const watchInteraction = () => {
				for (const event of interactionEvents) {
					document.addEventListener(event, onInteraction, { signal })
				}
			}
			if (document.hasFocus()) {
				watchInteraction()
			} else {
				window.addEventListener('focus', watchInteraction, {
					once: true,
					signal,
				})
			}
		}

		return {
			update: (nextText: string) => {
				message.innerText = nextText
			},
			remove,
			element: toast,
		}
	}

	function showDetailedError(error: unknown, context: string) {
		const details = isRecord(error) ? error : undefined
		let message: string
		try {
			message =
				typeof details?.message === 'string' ? details.message : String(error)
		} catch {
			message = 'Unknown error'
		}
		const location =
			(typeof details?.stack === 'string'
				? details.stack.split('\n').at(1)?.trim()
				: undefined) ?? 'unknown location'
		showNotification(`${context}: ${message}\n${location}`, true, 8000)
		console.error(`[BoxsMix] ${context}:`, error)
	}

	return { showNotification, showDetailedError }
}
