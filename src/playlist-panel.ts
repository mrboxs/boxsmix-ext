import { calculateMixStats } from './playlist-mix.ts'
import type { Mixer } from './mixer.ts'
import type { BarPreference, MixStats, SortMode } from './playlist-mix.ts'
import { canReorder, createPlaylistTools, isMixed } from './playlist.ts'
import type { PlaylistMetadata, ReadySpicetify } from './spicetify.ts'

const SORT =
	'[aria-controls^="sortboxlist-"], [data-testid="sort-button"], .x-sortBox-sortDropdown'
const SEARCH =
	'[role="search"], [data-testid="search-fields-button"], .x-filterBox-expandButton'
const TOOLBAR =
	'[data-action-bar-row-slot="trailing"], [data-testid="action-bar-row"], [data-testid="playlist-toolbar"], .main-actionBar-ActionBarRow'
const FULL_TIME =
	'.main-entityHeader-metadataFullTime, [data-testid="entity-header"] [data-separator] + span:last-child'
const STYLES = `
	.boxsmix-playlist-button {
		box-sizing:border-box; flex:none; border:0; background:transparent;
		color:var(--spice-subtext,#b3b3b3); font:inherit; font-weight:700;
		cursor:pointer; border-radius:4px; min-height:32px; padding:0 8px;
	}
	.boxsmix-playlist-button:is(:hover,:focus-visible,[aria-expanded="true"]) {
		background:var(--background-elevated-base,#282828); color:var(--spice-text,#fff);
	}
	.boxsmix-playlist-button:disabled { cursor:wait; opacity:.65; }
	.boxsmix-playlist-popover {
		position:fixed; inset:auto; margin:0; box-sizing:border-box;
		max-width:calc(100vw - 16px); max-height:calc(100vh - 16px); overflow:auto;
		width:max-content; padding:5px; border:1px solid var(--essential-subdued,#727272);
		border-radius:8px; background:var(--background-elevated-base,#282828);
		color:var(--spice-text,#fff); font:inherit; box-shadow:0 8px 24px #0007;
	}
	.boxsmix-playlist-popover button {
		display:block; width:100%; text-align:left; min-height:34px; padding:5px 9px;
		border:0; border-radius:4px; background:transparent; color:inherit; font:inherit; cursor:pointer;
	}
	.boxsmix-playlist-popover button:disabled { opacity:.55; cursor:default; }
	.boxsmix-playlist-popover button:enabled:hover { background:var(--background-elevated-highlight,#3e3e3e); }
	.boxsmix-playlist-popover :focus-visible,.boxsmix-playlist-button:focus-visible {
		outline:2px solid currentColor; outline-offset:-2px;
	}
	.boxsmix-playlist-heading { margin:7px 9px; font-size:inherit; }
	.boxsmix-playlist-time { display:inline-flex; align-items:center; gap:4px; margin-inline-start:5px; }
	.boxsmix-playlist-info { min-width:24px; min-height:26px; padding:0 3px; }
	.boxsmix-playlist-details { min-width:min(270px, calc(100vw - 20px)); padding:9px; }
	.boxsmix-playlist-details dl { display:grid; grid-template-columns:1fr auto; gap:5px 14px; margin:4px 0; }
	.boxsmix-playlist-details dd { margin:0; text-align:end; font-variant-numeric:tabular-nums; }
	.boxsmix-playlist-details p { margin:8px 0 0; }
`

function makeButton(text: string, click: () => void, disabled = false) {
	const button = document.createElement('button')
	button.type = 'button'
	button.textContent = text
	button.disabled = disabled
	button.addEventListener('click', click)
	return button
}

function showPopover(popover: HTMLElement, anchor: HTMLElement) {
	if (!popover.matches(':popover-open')) popover.showPopover({ source: anchor })
	const edge = 8
	const bounds = anchor.getBoundingClientRect()
	const top =
		bounds.bottom + 4 + popover.offsetHeight <= window.innerHeight - edge
			? bounds.bottom + 4
			: bounds.top - popover.offsetHeight - 4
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
		if (name === 'Mixed') {
			label.style.fontWeight = '700'
			amount.style.fontWeight = '700'
		}
		list.append(label, amount)
	}
	const count = document.createElement('p')
	count.textContent = local
		? 'Boxsmix session estimate based on the planned transitions. Playback fallbacks can change the duration.'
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
	menu.setAttribute('popover', 'auto')
	menu.setAttribute('aria-label', 'Sort playlist for mixing')
	const breakdown = document.createElement('section')
	breakdown.id = 'boxsmix-mixed-playtime'
	breakdown.className = 'boxsmix-playlist-popover'
	breakdown.setAttribute('popover', 'auto')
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
	let lastHeader: string | undefined
	let time: HTMLElement | undefined
	let playtime: MixStats | undefined
	let localPlaytime: { playlist: string; stats: MixStats } | undefined
	const bpm = makeButton('BPM', () => {
		if (menu.matches(':popover-open')) menu.hidePopover()
		else void openMenu()
	})
	bpm.className = 'boxsmix-playlist-button'
	bpm.setAttribute('aria-label', 'BPM and key playlist tools')
	bpm.setAttribute('aria-controls', menu.id)
	bpm.setAttribute('aria-expanded', 'false')
	menu.addEventListener('toggle', () =>
		bpm.setAttribute('aria-expanded', String(menu.matches(':popover-open')))
	)

	function notify(message: string, error = false) {
		if (spicetify.showNotification) spicetify.showNotification(message, error)
		else {
			spicetify.Snackbar?.enqueueSnackbar?.(message, {
				variant: error ? 'error' : 'default',
			})
		}
	}

	function setBusy(value: string) {
		bpm.textContent = value
		bpm.setAttribute('aria-busy', String(busy))
	}

	async function run(playlist: string, action: () => Promise<string>) {
		if (busy || playlist !== uri) return
		menu.hidePopover()
		busy = true
		bpm.disabled = true
		setBusy('Reading playlist…')
		try {
			notify(await action())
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
			bpm.disabled = false
			setBusy('BPM')
			if (playlist === uri) refresh()
		}
	}

	function page(title: string, controls: Array<HTMLButtonElement>) {
		const heading = document.createElement('h3')
		heading.className = 'boxsmix-playlist-heading'
		heading.textContent = title
		menu.replaceChildren(heading, ...controls)
		showPopover(menu, bpm)
		menu.querySelector<HTMLButtonElement>('button:enabled')?.focus()
	}

	function skipped(count: number) {
		return count > 0 ? ` · ${count} without sort data moved to the end` : ''
	}

	function destinations(playlist: string, metadata: PlaylistMetadata) {
		const allowed = tools.canMove && canReorder(metadata)
		const same = makeButton(
			'Reorder this playlist',
			() => modes(playlist, metadata, 'same'),
			!allowed
		)
		if (!allowed) same.title = 'Available for playlists you own'
		page('Playlist tools', [
			makeButton('Play with Boxsmix', () => localBars(playlist, metadata)),
			same,
			makeButton(
				'Sort into new playlist',
				() => modes(playlist, metadata, 'new'),
				!tools.canCopy
			),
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
			makeButton('By BPM', () => sort('bpm')),
			makeButton('By key + BPM', () => sort('key')),
		]
		if (destination === 'same') {
			controls.push(
				makeButton(
					'Improved automix',
					() => {
						void tools
							.automixIssue(meta)
							.then((issue) => {
								if (playlist !== uri || !menu.matches(':popover-open')) return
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
				void run(playlist, async () => {
					const mix = await tools.planLocalMix(playlist, length, setBusy)
					if (playlist !== uri) {
						throw new Error('Reopen the playlist to play this mix')
					}
					await mixer.playLocalMix(mix)
					localPlaytime = {
						playlist,
						stats: calculateMixStats(
							mix.queue,
							mix.recipes.map((recipe) => ({
								overlap: recipe?.overlap,
								custom: false,
							}))
						),
					}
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
				void run(playlist, async () => {
					const result = await tools.improve(playlist, length, setBusy)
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

	async function openMenu() {
		const playlist = uri
		const key = routeKey
		if (!playlist || busy) return
		page('Loading playlist…', [])
		try {
			const meta = await tools.metadata(playlist)
			if (
				playlist === uri &&
				key === routeKey &&
				menu.matches(':popover-open')
			) {
				destinations(playlist, meta)
			}
		} catch {
			if (
				playlist === uri &&
				key === routeKey &&
				menu.matches(':popover-open')
			) {
				page('Could not load playlist', [
					makeButton('Retry', () => void openMenu()),
				])
			}
		}
	}

	function renderTime(anchor: HTMLElement) {
		if (time?.previousElementSibling === anchor || !playtime) return
		time?.remove()
		time = document.createElement('span')
		time.className = 'boxsmix-playlist-time'
		const stats = playtime
		const info = makeButton('ⓘ', () => {
			if (breakdown.matches(':popover-open')) breakdown.hidePopover()
			else {
				breakdown.replaceChildren(
					buildBreakdown(spicetify, stats, localPlaytime?.playlist === uri)
				)
				showPopover(breakdown, info)
			}
		})
		info.className = 'boxsmix-playlist-button boxsmix-playlist-info'
		info.setAttribute('aria-label', 'Show mixed playtime breakdown')
		info.setAttribute('aria-controls', breakdown.id)
		time.append(`• ${formatDuration(spicetify, stats.mixedMs)} mixed`, info)
		anchor.after(time)
	}

	function refresh() {
		const playlist = uri
		const request = ++revision
		window.clearTimeout(timer)
		measurement?.abort()
		if (localPlaytime && localPlaytime.playlist === playlist) {
			playtime = localPlaytime.stats
			time?.remove()
			breakdown.hidePopover()
			schedule()
			return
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
					playtime = stats
					time?.remove()
					breakdown.hidePopover()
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
			bpm.remove()
			menu.hidePopover()
			breakdown.hidePopover()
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
		const toolbars = [...main.querySelectorAll<HTMLElement>(TOOLBAR)]
		const toolbar =
			toolbars.find((node) => node.querySelector(SORT)) ??
			toolbars.find((node) => node.querySelector(SEARCH))
		const sort = toolbar?.querySelector(SORT)
		if (toolbar && sort) {
			let anchor: Element = sort
			while (anchor.parentElement && anchor.parentElement !== toolbar) {
				if (anchor.parentElement.querySelector(SEARCH)) break
				anchor = anchor.parentElement
			}
			if (bpm.nextElementSibling !== anchor) anchor.before(bpm)
		} else if (toolbar && bpm.parentElement !== toolbar) {
			toolbar.append(bpm)
		}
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

	history?.listen?.(schedule)
	new MutationObserver(schedule).observe(document.body, {
		subtree: true,
		childList: true,
		characterData: true,
	})
	scan()
}
