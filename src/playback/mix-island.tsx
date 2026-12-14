import type { ReadySpicetify, Track } from '../spotify/spicetify.ts'
import type { createTrackMetadata } from '../spotify/track-metadata.ts'
import { mixLength, position } from './mixer.ts'
import type { Mixer } from './mixer.ts'
import { createRenderer } from './renderer.ts'
import styles from './mix-island.module.css'
import vinyl from './vinyl.module.css'

type Plan = NonNullable<Mixer['plan']>

function artwork(track: Track) {
	const meta = track.metadata
	const url =
		meta?.image_url ??
		meta?.image_small_url ??
		meta?.image_large_url ??
		meta?.image_xlarge_url ??
		track.album?.images?.[0]?.url
	if (!url) return
	const src = url.replace('spotify:image:', 'https://i.scdn.co/image/')
	return `url(${JSON.stringify(src)})`
}

function Deck({ backgroundImage }: { backgroundImage?: string }) {
	return (
		<div className={styles.deck} aria-hidden="true">
			<div className={vinyl.record}>
				<div className={vinyl.tint} style={{ backgroundImage }} />
				<div className={vinyl.label} style={{ backgroundImage }} />
			</div>
			<div className={styles.cover} style={{ backgroundImage }} />
		</div>
	)
}

function Island({
	plan,
	bpmA,
	bpmB,
}: {
	plan: Plan
	bpmA?: number
	bpmB?: number
}) {
	const a = artwork(plan.from)
	const b = artwork(plan.to)
	const beat = plan.mode === 'native' && plan.overlap.isBeatmatched
	const bpm = (value?: number) => (value ? `${Math.round(value)} BPM` : '')
	return (
		<>
			<div className={styles.ambient}>
				<div style={{ backgroundImage: a }} />
				<div style={{ backgroundImage: b }} />
			</div>
			<div className={styles.island} role="status" dir="ltr">
				<Deck backgroundImage={a} />
				<div className={styles.middle}>
					<div className={styles.titles}>
						<span dir="auto">
							{plan.from.name ?? plan.from.metadata?.title ?? 'Current track'}
						</span>
						<span dir="auto">
							{plan.to.name ?? plan.to.metadata?.title ?? 'Next track'}
						</span>
					</div>
					<div className={styles.wave} aria-hidden="true">
						{Array.from({ length: 61 }, (_, i) => (
							<i
								key={i}
								style={{
									height:
										3 + Math.abs(Math.sin(i * 13.2) * Math.cos(i * 0.21)) * 19,
								}}
							/>
						))}
					</div>
					<div className={styles.meta}>
						<span>{bpm(bpmA)}</span>
						{beat
							? 'Beat mix'
							: plan.mode === 'fade'
								? 'Smooth fade'
								: 'Crossfade'}
						<span>{bpm(bpmB)}</span>
					</div>
				</div>
				<Deck backgroundImage={b} />
			</div>
		</>
	)
}

function progress(
	mixer: Mixer,
	plan: Plan,
	current: ReturnType<Mixer['state']>
) {
	const length = mixLength(plan)
	if (plan.mode === 'fade') {
		const fade = mixer.fade
		if (fade?.plan !== plan) return 1
		const elapsed =
			fade.phase === 'out'
				? position(current) - plan.fadeStart
				: length + (fade.phase === 'in' ? Date.now() - fade.started : 0)
		return elapsed / (length + plan.fadeInMs)
	}
	if (mixer.session?.plan !== plan) return 1
	if (!current?.item) return 1
	const { startAMs, startBMs, speedA, speedB, trackBPlayableUri } = plan.overlap
	const incoming =
		current.item.uri === plan.to.uri || current.item.uri === trackBPlayableUri
	const start = incoming ? (startBMs ?? 0) : startAMs
	const speed = incoming ? speedB : speedA
	const elapsed = current.isBuffering
		? current.positionAsOfTimestamp
		: position(current)
	return (elapsed - start) / ((speed ?? 1) * length)
}

export function createMixIsland(
	spicetify: ReadySpicetify,
	mixer: Mixer,
	lookup: ReturnType<typeof createTrackMetadata>
) {
	let dismiss: (() => void) | undefined
	return (plan: Plan) => {
		const bar = document.querySelector(
			'[data-testid="now-playing-bar"], .main-nowPlayingBar-nowPlayingBar'
		)
		if (!bar || !spicetify.React || !mixLength(plan)) return false
		const root = document.createElement('div')
		const renderer = createRenderer(spicetify.ReactDOM, root)
		if (!renderer) return false
		dismiss?.()
		root.className = styles.root
		document.body.append(root)
		let shown: { a?: number; b?: number } | undefined
		let fraction = 0
		function update() {
			if (
				!bar?.isConnected ||
				!mixer.settings.notify ||
				!mixer.settings.island ||
				!mixer.settings.enabled
			) {
				return close()
			}
			const current = mixer.state()
			fraction = Math.max(fraction, progress(mixer, plan, current))
			if (fraction >= 1) return close()
			const a = plan.overlap?.bpmA ?? lookup(plan.from.uri)?.bpm
			const b = plan.overlap?.bpmB ?? lookup(plan.to.uri)?.bpm
			if (!shown || shown.a !== a || shown.b !== b) {
				shown = { a, b }
				renderer?.render(<Island plan={plan} bpmA={a} bpmB={b} />)
			}
			root.style.bottom = `${window.innerHeight - bar.getBoundingClientRect().top}px`
			root.style.setProperty('--mix', String(fraction))
			root.dataset.paused = String(
				!!current?.isPaused || !!current?.isBuffering
			)
		}
		function close() {
			clearInterval(timer)
			dismiss = undefined
			root.classList.add(styles.leaving)
			setTimeout(() => {
				renderer?.unmount()
				root.remove()
			}, 300)
		}
		dismiss = close
		const timer = setInterval(update, 80)
		update()
		return true
	}
}
