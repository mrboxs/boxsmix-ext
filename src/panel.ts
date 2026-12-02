import { createDjView, DJ_STYLES } from './dj-view.ts'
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
import { FADE_LENGTH_OPTIONS, isEngine, MIX_BAR_OPTIONS } from './storage.ts'
import type { ToggleKey } from './storage.ts'
import { createTrackMetadata } from './track-metadata.ts'

const ICON = `<svg aria-hidden="true" height="16" width="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
	<path d="M3 2v3m0 4v5M8 2v7m0 4v1m5-12v1m0 4v7M1 7h4m1 4h4m1-6h4"/>
</svg>`

const BAR_SELECTORS = [
	'[data-testid="playback-progressbar"] [data-testid="progress-bar"]',
	'.playback-bar [data-testid="progress-bar"]',
	'.playback-bar .progress-bar',
	'[data-testid="playback-progressbar"]',
]

const STYLES = `
	.boxsmix-playbar-button { display:inline-grid; place-items:center; flex:0 0 32px; width:32px; height:32px;
		padding:0; border:0; border-radius:50%; background:transparent; color:var(--spice-subtext, #b3b3b3); cursor:pointer; }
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
	.spicetify-popup:has(.boxsmix) { width:min(548px, calc(100vw - 32px)); max-height:calc(100vh - 32px); border-radius:16px; }
	.spicetify-popup-container:has(.boxsmix) { width:100%; max-width:100%; min-width:0; background:var(--spice-player, #171717); }
	.spicetify-popup-header:has(+ .spicetify-popup-content .boxsmix) { padding:20px 24px 14px; }
	.spicetify-popup-content:has(.boxsmix) { padding:0 24px 20px; overflow-x:hidden; scrollbar-width:thin; }
	.spicetify-popup-content main:has(> .boxsmix) { min-width:0; max-width:none; padding:0; }
	.boxsmix { display:grid; width:100%; min-width:0; gap:16px; font-size:14px; line-height:1.4; color:var(--spice-text, #fff);
		--boxsmix-accent:#1ed760; --boxsmix-line:rgba(var(--spice-rgb-text, 255, 255, 255), .16);
		--boxsmix-muted:var(--spice-subtext, #b3b3b3); overflow-wrap:anywhere; }
	.boxsmix-status { display:grid; gap:6px; padding:16px; min-width:0; border-radius:12px;
		background:var(--spice-highlight, #252525); }
	.boxsmix-status-head { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between;
		gap:4px 12px; font-size:13px; color:var(--boxsmix-muted); }
	.boxsmix-countdown { flex:none; font-variant-numeric:tabular-nums; color:var(--spice-text, #fff); }
	.boxsmix-track { font-size:18px; line-height:1.3; }
	.boxsmix-details, .boxsmix-engine, .boxsmix-meta { color:var(--boxsmix-muted); font-size:12px; }
	.boxsmix [hidden] { display:none; }
	.boxsmix-meter { margin-block:4px 2px; height:4px; border-radius:2px; background:var(--boxsmix-line); overflow:hidden; }
	.boxsmix-meter i { display:block; height:100%; width:0; background:var(--boxsmix-accent); }
	.boxsmix-status[data-mode="fade"] { --boxsmix-accent:#4cc3ff; }
	.boxsmix-actions { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(130px, 100%), 1fr)); gap:8px; }
	.boxsmix-actions button { min-height:40px; padding:7px 12px; border-radius:8px; border:1px solid var(--boxsmix-line);
		background:transparent; color:inherit; font:inherit; font-weight:700; cursor:pointer; }
	.boxsmix-actions [data-now]:enabled { border-color:transparent; background:var(--boxsmix-accent); color:#09160c; }
	.boxsmix-actions button:hover:enabled { filter:brightness(1.08); text-decoration:underline; }
	.boxsmix-actions button:active:enabled { filter:brightness(.92); }
	.boxsmix-actions button:disabled { color:var(--boxsmix-muted); opacity:.68; cursor:default; }
	.boxsmix-group { min-width:0; border-block-start:1px solid var(--boxsmix-line); padding-block-start:12px; }
	.boxsmix h3 { font-size:14px; font-weight:700; margin:0 0 4px; }
	.boxsmix-row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 12px; min-height:38px; }
	.boxsmix-row label { flex:1 1 160px; min-width:0; }
	.boxsmix-row label[for]:has(+ input) { cursor:pointer; padding-block:7px; }
	.boxsmix-row input { flex:none; width:18px; height:18px; margin:0; accent-color:var(--boxsmix-accent); cursor:pointer; }
	.boxsmix-row select { max-width:100%; min-height:32px; background:var(--spice-highlight, #252525); color:inherit;
		border:1px solid var(--boxsmix-line); border-radius:6px; padding:4px 8px; font:inherit; cursor:pointer; }
	.boxsmix :focus-visible { outline:2px solid currentColor; outline-offset:2px; }
	.boxsmix-reset { justify-self:start; min-height:36px; padding:4px 0; border:0; background:transparent;
		color:var(--boxsmix-muted); font:inherit; text-decoration:underline; cursor:pointer; }
	.boxsmix-reset:hover { color:inherit; }
	.boxsmix-history-section summary { min-height:36px; padding:7px 0; font-weight:700; cursor:pointer; }
	.boxsmix-history-section summary:hover { text-decoration:underline; }
	.boxsmix-history { list-style:none; margin:4px 0 0; padding:0; }
	.boxsmix-history li { display:grid; gap:3px; padding:9px 0; border-block-start:1px solid var(--boxsmix-line); font-size:13px; }
	.boxsmix-stats { margin:4px 0 8px; }
	@media (max-width:440px) {
		.spicetify-popup-header:has(+ .spicetify-popup-content .boxsmix) { padding:16px 16px 12px; }
		.spicetify-popup-content:has(.boxsmix) { padding:0 16px 16px; }
	}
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

function transitionStatus(mixer: Mixer, plan: Mixer['plan'], progress: number) {
	if (!mixer.settings.enabled) {
		return {
			label: 'Boxsmix is off',
			detail: mixer.session ? 'Finishing the current song in mix mode' : '',
		}
	}

	const { fade, session } = mixer
	if (fade) {
		return {
			label: fade.phase === 'out' ? 'Fading into' : 'Bringing in',
			track: fade.plan.to.name ?? 'Next track',
			detail: describePlan(fade.plan),
			mode: 'fade',
		}
	}
	if (session?.pendingIndex != null) {
		return {
			label: 'Mixing into',
			track: session.queue[session.pendingIndex].name ?? 'Next track',
			detail: describeOverlap(session.plan.overlap),
		}
	}
	if (plan) {
		const at = mixAt(plan)
		const remaining = Math.ceil((at - progress) / 1000) * 1000
		const bars = mixer.settings.mixBars
		const autoLength =
			plan.mode === 'native' &&
			plan.overlap.isBeatmatched &&
			bars !== 0 &&
			plan.overlap.durationBars !== bars
				? `Auto length (${bars} bars unavailable)`
				: ''
		const detail = [`At ${formatTime(at)}`, describePlan(plan), autoLength]
			.filter(Boolean)
			.join(' · ')
		return {
			label: plan.mode === 'fade' ? 'Next fade' : 'Next mix',
			track: plan.to.name ?? 'Next track',
			detail,
			countdown: remaining > 0 ? `In ${formatTime(remaining)}` : '',
			mode: plan.mode,
		}
	}
	return { label: mixer.reason || 'Waiting for the next song…', detail: '' }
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
	const lookupMetadata = createTrackMetadata(spicetify)
	const style = document.createElement('style')
	style.textContent = STYLES + DJ_STYLES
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
	button.innerHTML = ICON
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
			key: 'engine' | 'fadeSec' | 'maxTempo' | 'mixBars',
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
			<section class="boxsmix-status" aria-label="Transition">
				<div class="boxsmix-status-head">
					<span role="status" data-status></span><span class="boxsmix-countdown" data-countdown hidden></span>
				</div>
				<strong class="boxsmix-track" data-track hidden></strong>
				<div class="boxsmix-details" data-details hidden></div>
				<div class="boxsmix-meter" data-progress aria-hidden="true" hidden><i data-meter></i></div>
				<div class="boxsmix-engine" data-engine></div>
			</section>
			<div class="boxsmix-actions">
				<button type="button" data-now>Mix now</button>
				<button type="button" data-skip>Skip this mix</button>
			</div>
			<section class="boxsmix-group" aria-labelledby="boxsmix-playback-heading">
				<h3 id="boxsmix-playback-heading">Playback</h3>
				${checkbox('enabled', 'Mix songs (Ctrl+Alt+D)')}
				${checkbox('notify', 'Notify me when a mix starts')}
				${checkbox('marker', 'Mark the next mix on the seek bar')}
			</section>
			<section class="boxsmix-group" aria-labelledby="boxsmix-engine-heading">
				<h3 id="boxsmix-engine-heading">Engine</h3>
				${selectRow('engine', 'Mix engine', [
					['auto', 'Auto'],
					['native', 'Beat-match (Premium)'],
					['fade', 'Smooth fade'],
				])}
				${checkbox('fallbackFade', 'Fade songs beat-match can’t mix')}
				${selectRow(
					'fadeSec',
					'Fade length',
					FADE_LENGTH_OPTIONS.map((seconds) => [seconds, `${seconds}s`])
				)}
				${checkbox('smartEntry', 'Start the next song past its quiet intro')}
			</section>
			<section class="boxsmix-group" data-native aria-labelledby="boxsmix-native-heading" hidden>
				<h3 id="boxsmix-native-heading">Beat-match filters</h3>
				${selectRow(
					'mixBars',
					'Beat-match length',
					MIX_BAR_OPTIONS.map((bars) => [
						bars,
						bars === 0 ? 'Auto' : `${bars} bars`,
					])
				)}
				${checkbox('beatOnly', 'Require a beat-matched transition')}
				${selectRow('maxTempo', 'Maximum tempo change', [
					[0, 'Any'],
					[2, '±2%'],
					[4, '±4%'],
					[6, '±6%'],
					[8, '±8%'],
				])}
			</section>
			<button type="button" class="boxsmix-reset" data-reset hidden>Reset settings to defaults</button>
			<details class="boxsmix-group boxsmix-history-section">
				<summary>Recent mixes</summary>
				<div class="boxsmix-meta boxsmix-stats" data-stats hidden></div>
				<ul class="boxsmix-history" data-history></ul>
			</details>`

		const statusCard = root.querySelector<HTMLElement>('.boxsmix-status')!
		const status = root.querySelector<HTMLElement>('[data-status]')!
		const countdown = root.querySelector<HTMLElement>('[data-countdown]')!
		const track = root.querySelector<HTMLElement>('[data-track]')!
		const progressBar = root.querySelector<HTMLElement>('[data-progress]')!
		const nativeOptions = root.querySelector<HTMLElement>('[data-native]')!
		const details = root.querySelector<HTMLElement>('[data-details]')!
		const engine = root.querySelector<HTMLElement>('[data-engine]')!
		const meter = root.querySelector<HTMLElement>('[data-meter]')!
		const history = root.querySelector<HTMLElement>('[data-history]')!
		const stats = root.querySelector<HTMLElement>('[data-stats]')!
		const reset = root.querySelector<HTMLButtonElement>('[data-reset]')!
		const toggles = root.querySelectorAll<HTMLInputElement>('[data-toggle]')
		const selects = root.querySelectorAll<HTMLSelectElement>('[data-select]')
		const now = root.querySelector<HTMLButtonElement>('[data-now]')!
		const skip = root.querySelector<HTMLButtonElement>('[data-skip]')!
		const dj = createDjView(lookupMetadata)
		root.querySelector('.boxsmix-actions')!.after(dj.section)
		let shownMixes = -1

		function refresh() {
			const current = mixer.state()
			const plan = mixer.livePlan(current)
			const progress = position(current)
			const transition = transitionStatus(mixer, plan, progress)
			dj.update(current?.item, mixer.upNext(current))
			if (status.textContent !== transition.label) {
				status.textContent = transition.label
			}
			countdown.textContent = transition.countdown ?? ''
			countdown.hidden = !transition.countdown
			track.textContent = transition.track ?? ''
			track.hidden = !transition.track
			details.textContent = transition.detail
			details.hidden = !transition.detail
			statusCard.dataset.mode = transition.mode ?? ''
			engine.textContent = mixer.engine
			reset.hidden = !mixer.hasCustomSettings
			for (const input of toggles) {
				input.checked = settings[input.dataset.toggle as ToggleKey]
			}
			for (const select of selects) {
				const key = select.dataset.select
				if (
					key === 'engine' ||
					key === 'fadeSec' ||
					key === 'maxTempo' ||
					key === 'mixBars'
				) {
					select.value = String(settings[key])
				}
			}

			nativeOptions.hidden = !mixer.usesNativeEngine

			const isMixing = mixer.mixing()
			progressBar.hidden = !settings.enabled || (!plan && !isMixing)
			meter.style.width = isMixing
				? '100%'
				: plan
					? `${Math.min(100, Math.max(0, (progress / Math.max(1, mixAt(plan))) * 100))}%`
					: '0%'
			now.disabled = !mixer.canMixNow(current, plan)
			const canUndoSkip = mixer.canUndoSkip
			skip.textContent = canUndoSkip ? 'Undo skip' : 'Skip this mix'
			skip.disabled = isMixing || (!canUndoSkip && (!settings.enabled || !plan))
			if (shownMixes !== mixer.stats.mixes) {
				shownMixes = mixer.stats.mixes
				renderHistory(history, mixer.history)
				stats.textContent = statsLine(mixer.stats)
				stats.hidden = !mixer.stats.mixes
			}
		}

		for (const input of toggles) {
			input.addEventListener('change', () => {
				toggle(input.dataset.toggle as ToggleKey, input.checked)
				refresh()
			})
		}
		for (const select of selects) {
			select.addEventListener('change', () => {
				const key = select.dataset.select
				if (key === 'engine' && isEngine(select.value)) {
					mixer.setEngine(select.value)
				}
				if (key === 'fadeSec' || key === 'maxTempo' || key === 'mixBars') {
					mixer.setNumber(key, Number(select.value))
				}
				paintMarker()
				refresh()
			})
		}
		reset.addEventListener('click', () => {
			mixer.resetSettings()
			button.dataset.enabled = String(settings.enabled)
			paintMarker()
			root
				.querySelector<HTMLSelectElement>('#boxsmix-engine')
				?.focus({ preventScroll: true })
			refresh()
		})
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
		const dialog = root.closest<HTMLElement>('[role="dialog"]')
		dialog?.focus({ preventScroll: true })
		dialog?.addEventListener('keydown', (event) => {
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
		})
		const timer = setInterval(() => {
			if (root.isConnected) {
				refresh()
			} else {
				clearInterval(timer)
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
