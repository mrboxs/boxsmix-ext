import {
	formatTime,
	mixAt,
	mixLength,
	position,
	signedPercent,
	tempoChange,
} from './mixer.ts'
import type { Mixer } from './mixer.ts'
import type { Overlap, ReadySpicetify } from './spicetify.ts'
import { isEngine } from './storage.ts'
import type { ToggleKey } from './storage.ts'

const ICON = `<svg aria-hidden="true" height="16" width="16" viewBox="0 0 16 16" fill="currentColor"><path d="M1 3.5a.75.75 0 0 1 .75-.75c3.2 0 5.03 2.27 6.25 4.6 1.22-2.33 3.05-4.6 6.25-4.6a.75.75 0 0 1 0 1.5c-2.53 0-3.97 1.9-5.4 4.75 1.43 2.85 2.87 4.75 5.4 4.75a.75.75 0 0 1 0 1.5c-3.2 0-5.03-2.27-6.25-4.6-1.22 2.33-3.05 4.6-6.25 4.6a.75.75 0 0 1 0-1.5c2.53 0 3.97-1.9 5.4-4.75C5.72 6.15 4.28 4.25 1.75 4.25A.75.75 0 0 1 1 3.5z"/></svg>`

const BAR_SELECTORS = [
	'[data-testid="playback-progressbar"] [data-testid="progress-bar"]',
	'.playback-bar [data-testid="progress-bar"]',
	'.playback-bar .progress-bar',
	'[data-testid="playback-progressbar"]',
]

const STYLES = `
	.boxsmix-playbar-button { display:inline-flex; flex:none; align-items:center; gap:5px; padding:4px 8px;
		border:0; border-radius:12px; background:transparent; color:var(--spice-subtext, #b3b3b3);
		font-family:inherit; font-size:12px; font-weight:600; line-height:16px; cursor:pointer; }
	.boxsmix-playbar-button[data-enabled="true"] { color:var(--spice-button, #1ed760); }
	.boxsmix-playbar-button:hover { background:var(--spice-highlight, #252525); }
	.boxsmix-playbar-button:focus-visible { outline:2px solid currentColor; }
	.boxsmix-marker-host { position:relative; }
	.boxsmix-marker { position:absolute; top:50%; height:12px; transform:translateY(-50%); pointer-events:none; z-index:2;
		border-radius:3px; min-width:3px; border-left:2px solid #1ed760;
		background:linear-gradient(90deg, rgba(30,215,96,.55), rgba(30,215,96,.12));
		box-shadow:0 0 8px rgba(30,215,96,.6); }
	.boxsmix-marker.boxsmix-fade { border-left-color:#4cc3ff;
		background:linear-gradient(90deg, rgba(76,195,255,.55), rgba(76,195,255,.08)); box-shadow:0 0 8px rgba(76,195,255,.6); }
	.boxsmix { display:flex; flex-direction:column; gap:14px; font-size:14px; color:var(--spice-text);
		width:360px; max-width:100%; overflow-wrap:anywhere; }
	.boxsmix-status { padding:14px; border-radius:8px; background:var(--spice-highlight, rgba(255,255,255,.07)); }
	.boxsmix-status b { display:block; font-size:15px; }
	.boxsmix-status span { display:block; margin-top:4px; font-size:12px; }
	.boxsmix-engine { display:block; margin-top:8px; font-size:12px; }
	.boxsmix-meter { margin-top:10px; height:4px; border-radius:2px; background:rgba(255,255,255,.15); overflow:hidden; }
	.boxsmix-meter i { display:block; height:100%; width:0; background:#1ed760; }
	.boxsmix-actions { display:flex; flex-wrap:wrap; gap:8px; }
	.boxsmix-actions button { flex:1; padding:8px 12px; border-radius:16px; border:1px solid rgba(255,255,255,.35);
		background:transparent; color:inherit; font-weight:700; font-size:13px; cursor:pointer; }
	.boxsmix-actions button:hover:not(:disabled) { border-color:currentColor; text-decoration:underline; }
	.boxsmix-actions button:disabled { opacity:.5; cursor:default; }
	.boxsmix-row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px 16px; }
	.boxsmix-row label { flex:1 1 145px; }
	.boxsmix-row input { width:18px; height:18px; accent-color:var(--spice-button, #1db954); cursor:pointer; }
	.boxsmix-row select { max-width:100%; background:var(--spice-highlight, #333); color:inherit;
		border:0; border-radius:4px; padding:4px 6px; cursor:pointer; }
	.boxsmix :focus-visible { outline:2px solid currentColor; outline-offset:2px; }
	.boxsmix h3 { font-size:13px; font-weight:700; margin:4px 0 0; }
	.boxsmix-history { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:8px;
		max-height:190px; overflow:auto; }
	.boxsmix-history li { display:flex; flex-direction:column; gap:2px; font-size:13px; }
	.boxsmix-meta, .boxsmix-note { font-size:12px; line-height:1.45; }
	@media (prefers-reduced-motion: no-preference) {
		.boxsmix-meter i { transition:width .25s linear; }
	}
`

function describeOverlap(overlap: Overlap) {
	const bits = []
	if (overlap.durationBars) bits.push(`${overlap.durationBars} bars`)
	if (overlap.durationMs) {
		bits.push(`${(overlap.durationMs / 1000).toFixed(1)}s overlap`)
	}
	if (overlap.isBeatmatched) {
		const a = overlap.bpmA ? Math.round(overlap.bpmA) : '?'
		const b = overlap.bpmB ? Math.round(overlap.bpmB) : '?'
		bits.push(`beat-matched ${a} → ${b} BPM`)
		const change = tempoChange(overlap)
		if (Math.abs(change) > 0.1) bits.push(`${signedPercent(change)} tempo`)
	} else {
		bits.push('crossfade')
	}
	const startB = overlap.startBMs ?? 0
	if (startB > 1000) bits.push(`enters at ${formatTime(startB)}`)
	return bits.join(' · ')
}

function describePlan(plan: NonNullable<Mixer['plan']>) {
	if (plan.mode === 'native') return describeOverlap(plan.overlap)
	const bits = [`${(mixLength(plan) / 1000).toFixed(1)}s smooth fade`]
	bits.push(
		plan.overlap ? 'timed by Spotify’s mix point' : 'at the end of the song'
	)
	if (plan.entryB > 0) {
		bits.push(`next song starts at ${formatTime(plan.entryB)}`)
	}
	return bits.join(' · ')
}

function statusLines(
	mixer: Mixer,
	plan: Mixer['plan'],
	currentPosition: number
) {
	if (!mixer.settings.enabled) {
		return [
			'Boxsmix is off',
			mixer.session ? 'Finishing the current song in mix mode' : '',
		]
	}

	const { fade, session } = mixer
	if (fade) {
		const verb = fade.phase === 'out' ? 'Fading into' : 'Bringing in'
		return [
			`${verb} ${fade.plan.to.name ?? 'the next song'}…`,
			describePlan(fade.plan),
		]
	}
	if (session?.pendingIndex != null) {
		const next = session.queue[session.pendingIndex]
		return [
			`Mixing into ${next.name ?? 'the next song'}…`,
			describeOverlap(session.plan.overlap),
		]
	}
	if (plan) {
		const at = mixAt(plan)
		const left = at - currentPosition
		const verb = plan.mode === 'fade' ? 'Next fade' : 'Next mix'
		return [
			`${verb} → ${plan.to.name ?? 'the next song'} at ${formatTime(at)}${left > 0 ? ` (in ${formatTime(left)})` : ''}`,
			describePlan(plan),
		]
	}
	return [mixer.reason || 'Waiting for the next song…', '']
}

function renderHistory(list: HTMLElement, history: Mixer['history']) {
	if (history.length === 0) {
		const empty = document.createElement('li')
		empty.textContent = 'No mixes yet.'
		list.replaceChildren(empty)
		return
	}

	list.replaceChildren(
		...history.map((entry) => {
			const item = document.createElement('li')
			const songs = document.createElement('span')
			const next = document.createElement('b')
			next.textContent = entry.to
			songs.append(`${entry.from} → `, next)
			const meta = document.createElement('span')
			meta.className = 'boxsmix-meta'
			let detail = 'crossfade'
			if (entry.kind === 'fade') {
				detail = `smooth fade${entry.fadeSec ? ` ${entry.fadeSec}s` : ''}`
			} else if (entry.beat) {
				detail = `${entry.bpmA ?? '?'} → ${entry.bpmB ?? '?'} BPM${entry.tempo ? ` · ${signedPercent(entry.tempo)}` : ''}`
			}
			const when = new Date(entry.at).toLocaleTimeString([], {
				hour: '2-digit',
				minute: '2-digit',
			})
			meta.textContent = `${detail} · ${when}`
			item.append(songs, meta)
			return item
		})
	)
}

function statsLine(stats: Mixer['stats']) {
	if (!stats.mixes) return ''
	const native = stats.mixes - stats.fades
	const bits = [
		`All time: ${stats.mixes} ${stats.mixes === 1 ? 'mix' : 'mixes'}`,
	]
	if (native > 0) {
		bits.push(`${Math.round((stats.beatmatched / native) * 100)}% beat-matched`)
		if (stats.beatmatched) {
			bits.push(
				`avg tempo shift ${(stats.tempoSum / stats.beatmatched).toFixed(1)}%`
			)
		}
		bits.push(
			stats.overlapMs >= 60000
				? `${Math.round(stats.overlapMs / 60000)} min of blending`
				: `${Math.round(stats.overlapMs / 1000)}s of blending`
		)
	}
	if (stats.fades) {
		bits.push(`${stats.fades} smooth ${stats.fades === 1 ? 'fade' : 'fades'}`)
	}
	return bits.join(' · ')
}

export function mountPanel(spicetify: ReadySpicetify, mixer: Mixer) {
	const { settings } = mixer
	const style = document.createElement('style')
	style.textContent = STYLES
	document.head.append(style)
	let marker: HTMLDivElement | undefined
	let positionedBar: HTMLElement | undefined

	function clearMarker() {
		marker?.remove()
		marker = undefined
		positionedBar?.classList.remove('boxsmix-marker-host')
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
			marker.className = 'boxsmix-marker'
			marker.setAttribute('aria-hidden', 'true')
			if (getComputedStyle(bar).position === 'static') {
				positionedBar = bar
				bar.classList.add('boxsmix-marker-host')
			}
			bar.append(marker)
		}
		const start = Math.max(0, Math.min(mixAt(plan), duration))
		const length = Math.max(0, Math.min(mixLength(plan), duration - start))
		marker.classList.toggle('boxsmix-fade', plan.mode === 'fade')
		marker.style.left = `${(start / duration) * 100}%`
		marker.style.width = `${(length / duration) * 100}%`
		marker.title = `Boxsmix → ${plan.to.name ?? 'the next song'} at ${formatTime(start)}`
	}

	const button = document.createElement('button')
	button.type = 'button'
	button.className = 'boxsmix-playbar-button'
	button.innerHTML = `${ICON}<span>Boxsmix</span>`
	button.dataset.enabled = String(settings.enabled)
	button.setAttribute('aria-haspopup', 'dialog')
	button.addEventListener('click', openPanel)

	function mountButton() {
		const controls =
			document.querySelector(
				'[data-testid="now-playing-bar"] [data-testid="general-controls"]'
			) ?? document.querySelector('.main-nowPlayingBar-right > div')
		if (controls && button.parentElement !== controls) controls.prepend(button)
	}

	function toggle(key: ToggleKey, value: boolean) {
		mixer.setToggle(key, value)
		button.dataset.enabled = String(settings.enabled)
		paintMarker()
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
		root.className = 'boxsmix'
		const checkbox = (key: ToggleKey, label: string) => `
			<div class="boxsmix-row">
				<label for="boxsmix-${key}">${label}</label>
				<input type="checkbox" id="boxsmix-${key}" data-toggle="${key}" ${settings[key] ? 'checked' : ''}>
			</div>`
		const selectRow = (
			key: 'engine' | 'fadeSec' | 'maxTempo',
			label: string,
			options: Array<[string | number, string]>
		) => `
			<div class="boxsmix-row">
				<label for="boxsmix-${key}">${label}</label>
				<select id="boxsmix-${key}" data-select="${key}">${options
					.map(
						([value, text]) =>
							`<option value="${value}" ${settings[key] === value ? 'selected' : ''}>${text}</option>`
					)
					.join('')}</select>
			</div>`
		root.innerHTML = `
			<div class="boxsmix-status">
				<b data-status></b><span data-details></span>
				<div class="boxsmix-meter" aria-hidden="true"><i data-meter></i></div>
				<div class="boxsmix-engine" data-engine></div>
			</div>
			<div class="boxsmix-actions">
				<button type="button" data-now>Mix now</button>
				<button type="button" data-skip>Skip this mix</button>
			</div>
			${checkbox('enabled', 'Mix songs like a DJ (Ctrl+Alt+D)')}
			${checkbox('notify', 'Show a notification on each mix')}
			${checkbox('marker', 'Show the next mix on the seek bar')}
			<h3>Engine</h3>
			${selectRow('engine', 'Mix engine', [
				['auto', 'Auto'],
				['native', 'Beat-match (Premium)'],
				['fade', 'Smooth fade'],
			])}
			${checkbox('fallbackFade', 'Fade songs beat-match can’t mix')}
			${selectRow('fadeSec', 'Fade length', [
				[3, '3s'],
				[6, '6s'],
				[9, '9s'],
				[12, '12s'],
			])}
			${checkbox('smartEntry', 'Start the next song past its quiet intro')}
			<h3>Beat-match filters</h3>
			${checkbox('beatOnly', 'Only mix when Spotify can beat-match')}
			${selectRow('maxTempo', 'Largest tempo change allowed', [
				[0, 'Any'],
				[2, '±2%'],
				[4, '±4%'],
				[6, '±6%'],
				[8, '±8%'],
			])}
			<h3>Recent mixes</h3>
			<ul class="boxsmix-history" data-history></ul>
			<div class="boxsmix-meta" data-stats></div>
			<p class="boxsmix-note">Beat-matched overlaps use Spotify’s Premium mix engine. On Spotify Free, Auto uses a smooth fade
				timed by Spotify’s mix points when available.</p>`

		const status = root.querySelector<HTMLElement>('[data-status]')!
		const details = root.querySelector<HTMLElement>('[data-details]')!
		const engine = root.querySelector<HTMLElement>('[data-engine]')!
		const meter = root.querySelector<HTMLElement>('[data-meter]')!
		const history = root.querySelector<HTMLElement>('[data-history]')!
		const stats = root.querySelector<HTMLElement>('[data-stats]')!
		const enabled = root.querySelector<HTMLInputElement>('#boxsmix-enabled')!
		const now = root.querySelector<HTMLButtonElement>('[data-now]')!
		const skip = root.querySelector<HTMLButtonElement>('[data-skip]')!
		let shownMixes = -1

		function refresh() {
			const current = mixer.state()
			const plan = mixer.livePlan(current)
			const progress = position(current)
			const [line, info] = statusLines(mixer, plan, progress)
			status.textContent = line
			details.textContent = info
			engine.textContent = `Engine: ${mixer.engine}`
			enabled.checked = settings.enabled
			meter.style.width = mixer.mixing()
				? '100%'
				: plan
					? `${Math.min(100, Math.max(0, (progress / Math.max(1, mixAt(plan))) * 100))}%`
					: '0%'
			now.disabled = !mixer.canMixNow(current, plan)
			skip.textContent = mixer.canUndoSkip ? 'Undo skip' : 'Skip this mix'
			skip.disabled = (plan === null && !mixer.canUndoSkip) || mixer.mixing()
			if (shownMixes !== mixer.stats.mixes) {
				shownMixes = mixer.stats.mixes
				renderHistory(history, mixer.history)
				stats.textContent = statsLine(mixer.stats)
			}
		}

		for (const input of root.querySelectorAll<HTMLInputElement>(
			'[data-toggle]'
		)) {
			input.addEventListener('change', () => {
				toggle(input.dataset.toggle as ToggleKey, input.checked)
				refresh()
			})
		}
		for (const select of root.querySelectorAll<HTMLSelectElement>(
			'[data-select]'
		)) {
			select.addEventListener('change', () => {
				const key = select.dataset.select
				if (key === 'engine' && isEngine(select.value)) {
					mixer.setEngine(select.value)
				}
				if (key === 'fadeSec' || key === 'maxTempo') {
					mixer.setNumber(key, Number(select.value))
				}
				paintMarker()
				refresh()
			})
		}
		now.addEventListener('click', () => {
			mixer.mixNow()
			refresh()
		})
		skip.addEventListener('click', () => {
			if (mixer.canUndoSkip) mixer.unskipMix()
			else mixer.skipMix()
			paintMarker()
			refresh()
		})

		refresh()
		spicetify.PopupModal.display({
			title: 'Boxsmix',
			content: root,
			isLarge: false,
		})
		const timer = setInterval(() => {
			if (root.isConnected) refresh()
			else clearInterval(timer)
		}, 250)
	}

	mountButton()
	setInterval(() => {
		mountButton()
		paintMarker()
	}, 500)
}
