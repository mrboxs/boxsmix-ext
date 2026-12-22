import { registerPlaylistToolsMenu } from './playlist-tools-menu.ts'
import { calculateMixStats } from './playlist-mix.ts'
import type { Mixer } from '../playback/mixer.ts'
import type { BarPreference, MixStats, SortMode } from './playlist-mix.ts'
import { canReorder, createPlaylistTools, isMixed } from './playlist.ts'
import type { PlaylistMetadata, ReadySpicetify } from '../spotify/spicetify.ts'

const FULL_TIME =
	'.main-entityHeader-metadataFullTime, [data-testid="entity-header"] [data-separator] + span:last-child'
const STYLES = `
	.boxsmix-playlist-button {
		box-sizing:border-box; flex:none; border:0; background:transparent;
		color:var(--text-subdued,#b3b3b3); font:inherit; font-weight:700;
		cursor:pointer; border-radius:6px; min-height:32px; padding:0 10px;
	}
	.boxsmix-playlist-button:is(:hover,[aria-expanded="true"]) {
		background:var(--background-tinted-base,#ffffff12); color:var(--text-base,#fff);
	}
	.boxsmix-playlist-button:disabled { cursor:wait; opacity:.65; }
	.boxsmix-playlist-popover {
		position:fixed; inset:auto; margin:0; box-sizing:border-box; width:280px;
		max-width:calc(100vw - 16px); max-height:calc(100vh - 16px); overflow:auto;
		padding:6px; border:1px solid var(--background-elevated-highlight,#383838);
		border-radius:12px; background:var(--background-elevated-base,#242424);
		color:var(--text-base,#fff); font:inherit; font-size:14px; line-height:1.4;
		box-shadow:0 12px 36px #0009;
	}
	#boxsmix-playlist-sort { width:320px; padding:7px; }
	.boxsmix-playlist-popover--details { width:320px; padding:8px; }
	.boxsmix-playlist-popover:not(:popover-open) { display:none !important; }
	.boxsmix-playlist-popover button {
		border:0; border-radius:6px; background:transparent; color:inherit; font:inherit; cursor:pointer;
	}
	.boxsmix-playlist-options > button {
		display:block; width:100%; text-align:left; min-height:38px; padding:7px 10px;
	}
	.boxsmix-playlist-options > .boxsmix-sort-choice {
		display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 12px;
		padding:9px 10px; min-height:44px; align-items:center; overflow-wrap:anywhere;
	}
	.boxsmix-sort-choice span { font-weight:650; }
	.boxsmix-sort-choice small { grid-column:1; color:var(--text-subdued,#b3b3b3); font-size:12px; }
	.boxsmix-sort-choice[data-next]::after { content:""; grid-area:1/2/span 2; width:6px; height:6px; margin-right:3px;
		border-right:1.5px solid currentColor; border-top:1.5px solid currentColor; transform:rotate(45deg); }
	.boxsmix-sort-separate { margin-top:5px; border-top:1px solid var(--background-elevated-highlight,#383838); padding-top:5px; }
	.boxsmix-sort-status { padding:10px; color:var(--text-subdued,#b3b3b3); margin:0; }
	.boxsmix-playlist-popover button:disabled { opacity:.55; cursor:default; }
	.boxsmix-playlist-popover button:enabled:hover { background:var(--background-elevated-highlight,#383838); }
	.boxsmix-playlist-popover :focus-visible,.boxsmix-playlist-button:focus-visible {
		outline:2px solid currentColor; outline-offset:-2px;
	}
	.boxsmix-playlist-heading {
		display:flex; align-items:center; justify-content:space-between; gap:8px;
		padding:2px 3px 6px 10px; border-bottom:1px solid var(--background-elevated-highlight,#383838);
		margin-bottom:4px;
	}
	.boxsmix-playlist-heading h3 { margin:0; font:inherit; font-weight:700; }
	.boxsmix-playlist-close { flex:none; width:32px; height:32px; }
	button.boxsmix-playlist-close { font-size:20px; line-height:1; }
	.boxsmix-playlist-options > .boxsmix-playlist-back {
		margin-top:4px; color:var(--text-subdued,#b3b3b3);
	}
	.boxsmix-playlist-time { display:inline-flex; align-items:center; gap:4px; margin-inline-start:5px; }
	.boxsmix-playlist-info { min-width:26px; min-height:26px; padding:0 4px; }
	.boxsmix-playlist-details { padding:8px 10px 5px; }
	.boxsmix-playlist-details dl { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:7px 12px; margin:0; }
	.boxsmix-playlist-details dd { margin:0; text-align:end; font-variant-numeric:tabular-nums; }
	.boxsmix-playlist-details dt { color:var(--text-subdued,#b3b3b3); }
	.boxsmix-playlist-details dt:last-of-type,.boxsmix-playlist-details dd:last-child {
		margin-top:3px; padding-top:9px; border-top:1px solid var(--background-elevated-highlight,#383838);
		color:var(--text-base,#fff); font-weight:700;
	}
	.boxsmix-playlist-details p { margin:10px 0 0; color:var(--text-subdued,#b3b3b3); font-size:12px; }
`

function makeButton(text: string, click: () => void, disabled = false) {
	const button = document.createElement('button')
	button.type = 'button'
	button.textContent = text
	button.disabled = disabled
	button.addEventListener('click', click)
	return button
}

function sortChoice(
	label: string,
	detail: string,
	click: () => void,
	next = false,
	disabled = false
) {
	const button = makeButton('', click, disabled)
	button.className = 'boxsmix-sort-choice'
	button.toggleAttribute('data-next', next)
	const title = document.createElement('span')
	title.textContent = label
	const description = document.createElement('small')
	description.textContent = detail
	button.append(title, description)
	return button
}

function showPopover(popover: HTMLElement, anchor: HTMLElement) {
	if (!popover.matches(':popover-open')) popover.showPopover()
	const edge = 8
	const bounds = anchor.getBoundingClientRect()
	const top =
		bounds.bottom + 6 + popover.offsetHeight <= window.innerHeight - edge
			? bounds.bottom + 6
			: bounds.top - popover.offsetHeight - 6
	popover.style.top = `${Math.max(edge, top)}px`
	popover.style.left = `${Math.max(edge, Math.min(bounds.left, window.innerWidth - popover.offsetWidth - edge))}px`
}

function formatDuration(spicetify: ReadySpicetify, ms: number) {
	const seconds = Math.floor(Math.abs(ms) / 1000)
	const hours = Math.floor(seconds / 3600)
	const minutes = Math.floor((seconds % 3600) / 60)
	const unit = (key: string, fallback: string, n: number) =>
		spicetify.Locale?.get(`time.${key}.short`, n) ?? `${n} ${fallback}`
	if (hours) {
		return [
			unit('hours', 'hr', hours),
			minutes ? unit('minutes', 'min', minutes) : '',
		]
			.filter(Boolean)
			.join(' ')
	}
	return [
		minutes ? unit('minutes', 'min', minutes) : '',
		seconds % 60 || !minutes ? unit('seconds', 'sec', seconds % 60) : '',
	]
		.filter(Boolean)
		.join(' ')
}

function buildBreakdown(
	spicetify: ReadySpicetify,
	stats: MixStats,
	local = false
) {
	const content = document.createElement('div')
	content.className = 'boxsmix-playlist-details'
	const list = document.createElement('dl')
	const duration = (value: number, sign = '') =>
		`${Math.abs(value) >= 1000 ? sign : ''}${formatDuration(spicetify, value)}`
	const rows = [
		['Back to back', duration(stats.rawMs)],
		['Intros skipped', duration(stats.introsMs, '−')],
		['Outros skipped', duration(stats.outrosMs, '−')],
		['Transition overlap', duration(stats.overlapMs, '−')],
	]
	if (Math.abs(stats.speedDifferenceMs) >= 1000) {
		rows.push([
			'Track speed changes',
			duration(
				stats.speedDifferenceMs,
				stats.speedDifferenceMs < 0 ? '−' : '+'
			),
		])
	}
	rows.push(['Mixed', duration(stats.mixedMs)])
	for (const [name, value] of rows) {
		const label = document.createElement('dt')
		const amount = document.createElement('dd')
		label.textContent = name
		amount.textContent = value
		list.append(label, amount)
	}
	const count = document.createElement('p')
	count.textContent = local
		? 'Estimated from the planned Boxsmix transitions.'
		: `${stats.custom} of ${stats.total} transitions are custom`
	content.append(list, count)
	return content
}

export function mountPlaylistTools(spicetify: ReadySpicetify, mixer: Mixer) {
	const tools = createPlaylistTools(spicetify)
	if (!tools.available || !('showPopover' in HTMLElement.prototype)) return

	const style = document.createElement('style')
	style.textContent = STYLES
	document.head.append(style)

	const history = spicetify.Platform.History
	const menu = document.createElement('section')
	menu.id = 'boxsmix-playlist-sort'
	menu.className = 'boxsmix-playlist-popover'
	menu.setAttribute('popover', 'manual')
	menu.setAttribute('role', 'dialog')
	menu.setAttribute('aria-label', 'Order playlist for mixing')
	const breakdown = document.createElement('section')
	breakdown.id = 'boxsmix-mixed-playtime'
	breakdown.className =
		'boxsmix-playlist-popover boxsmix-playlist-popover--details'
	breakdown.setAttribute('popover', 'manual')
	breakdown.setAttribute('role', 'dialog')
	breakdown.setAttribute('aria-label', 'Mixed playtime breakdown')
	document.body.append(menu, breakdown)

	let uri: string | undefined
	let routeKey: string | undefined
	let unsubscribe: (() => void) | undefined
	let busy = false
	let frame = 0
	let revision = 0
	let timer: number | undefined
	let measurement: AbortController | undefined
	let menuRequest = 0
	let lastHeader: string | undefined
	let time: HTMLElement | undefined
	let playtime: { stats: MixStats; local: boolean } | undefined
	let popup: { panel: HTMLElement; trigger: HTMLButtonElement } | undefined
	let menuTrigger: HTMLButtonElement | undefined

	function closePopup(restoreFocus = false) {
		if (!popup) return
		menuRequest++
		const { panel, trigger } = popup
		popup = undefined
		panel.hidePopover()
		trigger.setAttribute('aria-expanded', 'false')
		if (restoreFocus && trigger.isConnected) {
			trigger.focus({ preventScroll: true })
		}
	}

	function openPopup(panel: HTMLElement, trigger: HTMLButtonElement) {
		if (popup?.panel !== panel) closePopup()
		popup = { panel, trigger }
		showPopover(panel, trigger)
		trigger.setAttribute('aria-expanded', 'true')
	}

	function popupHeading(title: string) {
		const header = document.createElement('header')
		header.className = 'boxsmix-playlist-heading'
		const heading = document.createElement('h3')
		heading.textContent = title
		const close = makeButton('×', () => closePopup(true))
		close.className = 'boxsmix-playlist-close'
		close.setAttribute('aria-label', 'Close')
		header.append(heading, close)
		return header
	}

	document.addEventListener(
		'pointerdown',
		(event) => {
			if (
				popup &&
				event.target instanceof Node &&
				!popup.panel.contains(event.target) &&
				!popup.trigger.contains(event.target)
			) {
				closePopup()
			}
		},
		true
	)
	document.addEventListener(
		'keydown',
		(event) => {
			if (event.key !== 'Escape' || !popup) return
			event.preventDefault()
			event.stopPropagation()
			closePopup(true)
		},
		true
	)
	window.addEventListener('resize', () => closePopup())

	function notify(message: string, error = false) {
		if (spicetify.showNotification) spicetify.showNotification(message, error)
		else {
			spicetify.Snackbar?.enqueueSnackbar?.(message, {
				variant: error ? 'error' : 'default',
			})
		}
	}

	async function run(
		playlist: string,
		action: (onProgress: (message: string) => void) => Promise<string>
	) {
		if (busy || playlist !== uri) return
		const trigger = menuTrigger
		const label = trigger?.firstChild
		const originalLabel = label instanceof Text ? label.data : undefined
		closePopup()
		busy = true
		const onProgress = (message: string) => {
			if (label instanceof Text) label.data = message
		}
		if (trigger) {
			trigger.disabled = true
			trigger.setAttribute('aria-busy', 'true')
		}
		onProgress('Working…')
		try {
			notify(await action(onProgress))
		} catch (error) {
			console.debug('[Boxsmix] Playlist operation failed', error)
			notify(
				error instanceof Error
					? error.message
					: 'Spotify could not update the playlist',
				true
			)
		} finally {
			busy = false
			if (label instanceof Text && originalLabel !== undefined) {
				label.data = originalLabel
			}
			if (trigger) {
				trigger.disabled = false
				trigger.removeAttribute('aria-busy')
			}
			if (playlist === uri) {
				refresh()
				if (document.activeElement === document.body && trigger?.isConnected) {
					trigger.focus({ preventScroll: true })
				}
			}
		}
	}

	function page(
		title: string,
		controls: Array<HTMLButtonElement>,
		status?: string
	) {
		const header = popupHeading(title)
		const options = document.createElement('div')
		options.className = 'boxsmix-playlist-options'
		if (status) {
			const message = document.createElement('p')
			message.className = 'boxsmix-sort-status'
			message.setAttribute('role', 'status')
			message.textContent = status
			options.append(message)
		}
		for (const button of controls) {
			if (button.textContent === 'Back') {
				button.classList.add('boxsmix-playlist-back')
			}
			options.append(button)
		}
		menu.replaceChildren(header, options)
		if (!menuTrigger?.isConnected) return
		openPopup(menu, menuTrigger)
		const first =
			options.querySelector<HTMLButtonElement>('button:enabled') ??
			header.querySelector('button')
		first?.focus({ preventScroll: true })
	}

	function skipped(count: number) {
		return count > 0 ? ` · ${count} without sort data moved to the end` : ''
	}

	function destinations(playlist: string, metadata: PlaylistMetadata) {
		const allowed = tools.canMove && canReorder(metadata)
		const play = makeButton('Play with Boxsmix', () =>
			localBars(playlist, metadata)
		)
		play.classList.add('boxsmix-sort-separate')
		page('Order playlist', [
			sortChoice(
				'Reorder this playlist',
				allowed
					? 'Keep each track’s original date added'
					: 'Available for playlists you own',
				() => modes(playlist, metadata, 'same'),
				true,
				!allowed
			),
			sortChoice(
				'Sort into new playlist',
				tools.canCopy
					? 'Keep the original playlist’s order'
					: 'Playlist creation is unavailable',
				() => modes(playlist, metadata, 'new'),
				true,
				!tools.canCopy
			),
			play,
		])
	}

	function modes(
		playlist: string,
		meta: PlaylistMetadata,
		destination: 'same' | 'new'
	) {
		const sort = (mode: SortMode) =>
			void run(playlist, async () => {
				const count = await tools.sort(playlist, mode, destination)
				return `${destination === 'same' ? 'Playlist reordered' : 'Sorted playlist created'}${skipped(count)}`
			})
		const controls = [
			sortChoice('By BPM', 'Slowest to fastest', () => sort('bpm')),
			sortChoice('By key + BPM', 'Camelot order, then slowest to fastest', () =>
				sort('key')
			),
		]
		if (destination === 'same') {
			if (tools.hasOriginalOrder(playlist)) {
				controls.push(
					sortChoice(
						'Restore original order',
						'Return to the order before your first sort',
						() => {
							void run(playlist, async () => {
								await tools.restoreOrder(playlist)
								return 'Original playlist order restored'
							})
						}
					)
				)
			}
			controls.push(
				makeButton(
					'Improved automix',
					() => {
						void tools
							.automixIssue(meta)
							.then((issue) => {
								if (playlist !== uri || popup?.panel !== menu) return
								if (issue) notify(issue, true)
								else bars(playlist, meta)
							})
							.catch(() =>
								notify('Spotify could not check Mix editing access', true)
							)
					},
					!tools.canImprove
				)
			)
		}
		controls.push(makeButton('Back', () => destinations(playlist, meta)))
		page(
			destination === 'same'
				? 'Reorder this playlist'
				: 'Sort into new playlist',
			controls
		)
	}

	function localBars(playlist: string, meta: PlaylistMetadata) {
		const lengths: Array<BarPreference> = ['auto', 16, 8, 4]
		const controls = lengths.map((length) =>
			makeButton(length === 'auto' ? 'Auto' : `${length} bars`, () => {
				void run(playlist, async (onProgress) => {
					const mix = await tools.planLocalMix(
						playlist,
						length,
						onProgress,
						mixer.settings
					)
					if (playlist !== uri) {
						throw new Error('Reopen the playlist to play this mix')
					}
					await mixer.playLocalMix(mix)
					const omitted = mix.omitted
						? ` · ${mix.omitted} unavailable or unsupported items skipped`
						: ''
					return `Boxsmix is playing ${mix.queue.length} songs${omitted}`
				})
			})
		)
		controls.push(makeButton('Back', () => destinations(playlist, meta)))
		page('Boxsmix transition length', controls)
	}

	function bars(playlist: string, meta: PlaylistMetadata) {
		const lengths: Array<BarPreference> = ['auto', 16, 8, 4]
		const controls = lengths.map((length) =>
			makeButton(length === 'auto' ? 'Auto' : `${length} bars`, () => {
				void run(playlist, async (onProgress) => {
					const result = await tools.improve(
						playlist,
						length,
						onProgress,
						length === 'auto' ? undefined : mixer.settings
					)
					const changes =
						length === 'auto'
							? 'Spotify automatic transitions'
							: `${result.changed} of ${result.total} transitions saved`
					const failed = result.failed
						? ` · ${result.failed} updates failed`
						: ''
					return `Playlist reordered · ${changes}${failed}${skipped(result.missing)}`
				})
			})
		)
		controls.push(makeButton('Back', () => modes(playlist, meta, 'same')))
		page('Transition length', controls)
	}

	async function openMenu(trigger: HTMLButtonElement) {
		if (frame) window.cancelAnimationFrame(frame)
		scan()
		const playlist = uri
		const key = routeKey
		if (!playlist || busy) return
		menuTrigger = trigger
		page('Order playlist', [], 'Reading playlist…')
		const request = ++menuRequest
		try {
			const meta = await tools.metadata(playlist)
			if (
				playlist === uri &&
				key === routeKey &&
				request === menuRequest &&
				menu.matches(':popover-open')
			) {
				destinations(playlist, meta)
			}
		} catch {
			if (
				playlist === uri &&
				key === routeKey &&
				request === menuRequest &&
				menu.matches(':popover-open')
			) {
				page('Could not load playlist', [
					makeButton('Retry', () => void openMenu(trigger)),
				])
			}
		}
	}

	function renderTime(anchor: HTMLElement) {
		if (time?.previousElementSibling === anchor || !playtime) return
		time?.remove()
		time = document.createElement('span')
		time.className = 'boxsmix-playlist-time'
		const { stats, local } = playtime
		const info = makeButton('ⓘ', () => {
			if (popup?.panel === breakdown) closePopup(true)
			else {
				breakdown.replaceChildren(
					popupHeading('Mixed playtime'),
					buildBreakdown(spicetify, stats, local)
				)
				openPopup(breakdown, info)
				breakdown.querySelector('button')?.focus({ preventScroll: true })
			}
		})
		info.className = 'boxsmix-playlist-button boxsmix-playlist-info'
		info.setAttribute('aria-label', 'Show mixed playtime breakdown')
		info.setAttribute('aria-controls', breakdown.id)
		info.setAttribute('aria-expanded', 'false')
		info.setAttribute('aria-haspopup', 'dialog')
		time.append(`• ${formatDuration(spicetify, stats.mixedMs)} mixed`, info)
		anchor.after(time)
	}

	function refresh() {
		const playlist = uri
		const request = ++revision
		window.clearTimeout(timer)
		measurement?.abort()
		const mix = mixer.localMix
		if (mix && mix.context === playlist) {
			playtime = {
				stats: calculateMixStats(
					mix.queue,
					mix.recipes.map((recipe) => ({
						overlap: recipe?.overlap,
						custom: false,
					}))
				),
				local: true,
			}
			time?.remove()
			if (popup?.panel === breakdown) closePopup()
			schedule()
			return
		}
		if (playtime?.local) {
			playtime = undefined
			time?.remove()
			if (popup?.panel === breakdown) closePopup()
		}
		if (!playlist || !tools.canMeasure) return
		const controller = new AbortController()
		measurement = controller
		timer = window.setTimeout(() => {
			void tools
				.metadata(playlist)
				.then((meta) => {
					controller.signal.throwIfAborted()
					return isMixed(meta)
						? tools.measure(playlist, controller.signal)
						: undefined
				})
				.then((stats) => {
					if (request !== revision) return
					playtime = stats ? { stats, local: false } : undefined
					time?.remove()
					if (popup?.panel === breakdown) closePopup()
					schedule()
				})
				.catch((error: unknown) => {
					if (request !== revision) return
					console.debug('[Boxsmix] Could not calculate mixed playtime', error)
					playtime = undefined
					time?.remove()
				})
		}, 180)
	}

	function scan() {
		frame = 0
		const path = history?.location?.pathname ?? window.location.pathname
		const id = /\/(?:playlist|playlist-v2)\/([a-z\d]{22})(?:\/|$)/i.exec(
			path
		)?.[1]
		const playlist = id ? `spotify:playlist:${id}` : undefined
		const key = history?.location?.key ?? path
		const navigated = playlist !== uri || key !== routeKey
		if (navigated) {
			unsubscribe?.()
			unsubscribe = undefined
			uri = playlist
			routeKey = key
			lastHeader = undefined
			playtime = undefined
			time?.remove()
			menuTrigger = undefined
			closePopup()
			if (playlist) {
				unsubscribe = spicetify.Platform.PlaylistAPI?.getEvents?.().addListener(
					'update',
					({ data }) => {
						if (data.uri === uri && !busy) refresh()
					},
					{ uri: playlist }
				)
			}
			refresh()
		}
		if (!playlist) return

		const main = document.querySelector('main, .Root__main-view') ?? document
		let header = time?.previousElementSibling
		if (!header?.isConnected || !(header instanceof HTMLElement)) {
			header = main.querySelector<HTMLElement>(FULL_TIME)
		}
		if (header instanceof HTMLElement) {
			const label = header.textContent
			if (!navigated && lastHeader !== undefined && label !== lastHeader) {
				refresh()
			}
			lastHeader = label
			renderTime(header)
		}
	}

	function schedule() {
		if (!frame) frame = window.requestAnimationFrame(scan)
	}

	registerPlaylistToolsMenu({
		open: (trigger) => void openMenu(trigger),
		close: () => {
			if (popup?.panel === menu) closePopup()
		},
	})
	history?.listen?.(schedule)
	mixer.onLocalMixChanged(refresh)
	new MutationObserver(schedule).observe(document.body, {
		subtree: true,
		childList: true,
		characterData: true,
	})
	scan()
}
