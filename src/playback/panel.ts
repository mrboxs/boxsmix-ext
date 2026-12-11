import type { ReactElement } from 'react'
import { BOXSMIX_ICON } from '../icon.ts'
import type { ReadySpicetify } from '../spotify/spicetify.ts'
import type { ToggleKey } from '../spotify/storage.ts'
import { createTrackMetadata } from '../spotify/track-metadata.ts'
import { readDeck } from './dj-view.tsx'
import { formatTime, mixAt, mixLength } from './mixer.ts'
import type { Mixer } from './mixer.ts'
import { PanelView } from './panel-view.tsx'
import type { PanelActions } from './panel-view.tsx'
import styles from './panel.module.css'
import playbarStyles from './playbar.module.css'
import { RecentMixes } from './recent-mixes.tsx'
import { readTransitionControls } from './transition-view.tsx'

const BAR_SELECTORS = [
	'[data-testid="playback-progressbar"]',
	'.playback-bar .playback-progressbar',
	'.playback-bar [data-testid="progress-bar"]',
	'.playback-bar .progress-bar',
]

type PopupReactDOM = {
	createRoot?: NonNullable<ReadySpicetify['ReactDOM']>['createRoot']
	render?: (view: ReactElement, container: HTMLElement) => void
	unmountComponentAtNode?: (container: HTMLElement) => void
}

function createPopupRenderer(
	reactDom: PopupReactDOM | undefined,
	container: HTMLElement
) {
	if (typeof reactDom?.createRoot === 'function') {
		return reactDom.createRoot(container)
	}
	const render = reactDom?.render
	const unmount = reactDom?.unmountComponentAtNode
	if (typeof render !== 'function' || typeof unmount !== 'function') return
	return {
		render(view: ReactElement) {
			render(view, container)
		},
		unmount() {
			unmount(container)
		},
	}
}

function handleDialogKeys(dialog: HTMLElement, event: KeyboardEvent) {
	if (event.key === 'Escape') {
		const close = dialog.querySelector<HTMLButtonElement>(
			'.spicetify-popup-closeBtn, .main-trackCreditsModal-closeBtn'
		)
		if (close) {
			event.preventDefault()
			event.stopPropagation()
			close.click()
		}
	}
	if (event.key !== 'Tab') return
	const controls = [
		...dialog.querySelectorAll<HTMLElement>(
			'button:enabled, input:enabled, select:enabled, summary'
		),
	].filter((control) => control.getClientRects().length > 0)
	const first = controls[0]
	const last = controls.at(-1)
	const focused = document.activeElement
	if (event.shiftKey && (focused === first || focused === dialog)) {
		event.preventDefault()
		last?.focus()
	} else if (!event.shiftKey && focused === last) {
		event.preventDefault()
		first.focus()
	}
}

export function mountPanel(spicetify: ReadySpicetify, mixer: Mixer) {
	const { settings } = mixer
	const lookupMetadata = createTrackMetadata(spicetify)
	let marker: HTMLDivElement | undefined
	let positionedBar: HTMLElement | undefined

	function clearMarker() {
		marker?.remove()
		marker = undefined
		positionedBar?.classList.remove(playbarStyles.markerHost)
		positionedBar = undefined
	}

	function paintMarker() {
		const current = mixer.state()
		const plan = mixer.livePlan(current)
		const duration = current?.duration ?? 0
		if (
			!settings.marker ||
			!settings.enabled ||
			!plan ||
			duration <= 0 ||
			mixer.mixing()
		) {
			return clearMarker()
		}

		const bar = BAR_SELECTORS.map((selector) =>
			document.querySelector<HTMLElement>(selector)
		).find(Boolean)
		if (!bar) return clearMarker()
		if (marker?.parentElement !== bar) {
			clearMarker()
			marker = document.createElement('div')
			marker.className = `boxsmix-marker ${playbarStyles.marker}`
			marker.setAttribute('aria-hidden', 'true')
			if (getComputedStyle(bar).position === 'static') {
				positionedBar = bar
				bar.classList.add(playbarStyles.markerHost)
			}
			bar.append(marker)
		}
		const start = Math.max(0, Math.min(mixAt(plan), duration))
		const length = Math.max(0, Math.min(mixLength(plan), duration - start))
		marker.dataset.mode = plan.mode
		marker.style.left = `${(start / duration) * 100}%`
		marker.style.width = `${(length / duration) * 100}%`
		marker.title = `Boxsmix → ${plan.to.name ?? 'the next song'} at ${formatTime(start)}`
	}

	const button = document.createElement('button')
	button.type = 'button'
	button.className = `boxsmix-playbar-button ${playbarStyles.launcher}`
	button.innerHTML = BOXSMIX_ICON
	button.title = 'Boxsmix'
	button.setAttribute('aria-label', 'Boxsmix')
	button.dataset.enabled = String(settings.enabled)
	button.setAttribute('aria-haspopup', 'dialog')
	button.addEventListener('click', openPanel)

	function mountButton() {
		const queue = document.querySelector(
			'[data-testid="now-playing-bar"] [data-testid="control-button-queue"], .main-nowPlayingBar-right [data-testid="control-button-queue"]'
		)
		if (queue) {
			// Spotify applies a facepile mask inside the Queue and Jam group.
			const anchor = queue.closest('.WF0mwFQYuCxBgcVkvEWU') ?? queue
			if (button.nextElementSibling !== anchor) anchor.before(button)
			return
		}
		const legacy = document.querySelector('.main-nowPlayingBar-right > div')
		if (legacy && button.parentElement !== legacy) legacy.prepend(button)
	}

	function syncPlaybar() {
		button.dataset.enabled = String(settings.enabled)
		paintMarker()
	}

	function toggle(key: ToggleKey, value: boolean) {
		mixer.setToggle(key, value)
		syncPlaybar()
	}

	const onShortcut = (event?: KeyboardEvent) => {
		event?.preventDefault()
		toggle('enabled', !settings.enabled)
		spicetify.showNotification?.(
			settings.enabled ? 'Boxsmix on' : 'Boxsmix off'
		)
	}
	try {
		if (spicetify.Mousetrap?.bind) {
			spicetify.Mousetrap.bind('ctrl+alt+d', onShortcut)
		} else {
			spicetify.Keyboard?.registerShortcut?.(
				{ key: 'd', ctrl: true, alt: true },
				onShortcut
			)
		}
	} catch (error) {
		console.debug('[Boxsmix] Could not register the shortcut', error)
	}

	function openPanel() {
		const root = document.createElement('div')
		root.className = `boxsmix ${styles.panel}`
		const react = spicetify.React
		const renderer = react && createPopupRenderer(spicetify.ReactDOM, root)
		if (!react || !renderer) {
			spicetify.showNotification?.('Boxsmix panel is still loading')
			return
		}

		const readRecentMixes = () =>
			react.createElement(RecentMixes, {
				history: [...mixer.history],
				stats: { ...mixer.stats },
			})
		let shownMixes = mixer.stats.mixes
		let recentMixes = readRecentMixes()

		const actions: PanelActions = {
			setToggle(key, value) {
				toggle(key, value)
				refresh()
			},
			setEngine(engine) {
				mixer.setEngine(engine)
				paintMarker()
				refresh()
			},
			setNumber(key, value) {
				mixer.setNumber(key, value)
				paintMarker()
				refresh()
			},
			resetSettings() {
				mixer.resetSettings()
				syncPlaybar()
				root
					.querySelector<HTMLSelectElement>('#boxsmix-engine')
					?.focus({ preventScroll: true })
				refresh()
			},
			mixNow() {
				mixer.mixNow()
				refresh()
			},
			skipOrUndo() {
				if (mixer.canUndoSkip) mixer.unskipMix()
				else mixer.skipMix()
				paintMarker()
				refresh()
			},
		}

		const refresh = () => {
			const current = mixer.state()
			const plan = mixer.livePlan(current)
			if (shownMixes !== mixer.stats.mixes) {
				shownMixes = mixer.stats.mixes
				recentMixes = readRecentMixes()
			}
			renderer.render(
				react.createElement(PanelView, {
					transition: readTransitionControls(mixer, current, plan),
					decks: {
						current: readDeck(current?.item, lookupMetadata),
						next: readDeck(mixer.upNext(current), lookupMetadata),
					},
					settings: { ...settings },
					usesNativeEngine: mixer.usesNativeEngine,
					hasCustomSettings: mixer.hasCustomSettings,
					recentMixes,
					actions,
				})
			)
		}

		spicetify.PopupModal.display({
			title: 'Boxsmix',
			content: root,
			isLarge: false,
		})
		refresh()
		const dialog = root.closest<HTMLElement>('[role="dialog"]')
		dialog?.focus({ preventScroll: true })
		dialog?.addEventListener('keydown', (event) =>
			handleDialogKeys(dialog, event)
		)
		const timer = setInterval(() => {
			if (root.isConnected) {
				refresh()
			} else {
				clearInterval(timer)
				renderer.unmount()
				if (dialog && document.activeElement === document.body) {
					button.focus({ preventScroll: true })
				}
			}
		}, 250)
	}

	mountButton()
	setInterval(() => {
		mountButton()
		paintMarker()
	}, 500)
}
