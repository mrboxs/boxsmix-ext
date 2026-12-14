import type { ReadySpicetify } from '../spotify/spicetify.ts'
import type { Mixer } from './mixer.ts'
import { createRenderer } from './renderer.ts'
import styles from './vinyl.module.css'

const coverSelector = [
	'[data-testid="cover-art-container"]',
	'.main-coverSlotCollapsed-container',
	'.main-nowPlayingWidget-coverArtContainer',
	'[data-testid="cover-art-button"]',
].join(', ')

type VinylProps = {
	artwork: string
	paused: boolean
	waitingForCover: boolean
}

function Vinyl({
	React,
	artwork,
	paused,
	waitingForCover,
}: VinylProps & { React: NonNullable<ReadySpicetify['React']> }) {
	const [cover, setCover] = React.useState({ current: artwork, previous: '' })
	const [ready, setReady] = React.useState(false)
	const [spinning, setSpinning] = React.useState(false)
	const slide = React.useRef<HTMLDivElement>(null)
	const extend =
		ready && !paused && !waitingForCover && cover.current === artwork

	React.useLayoutEffect(() => {
		const disc = slide.current
		if (!disc) return
		let cancelled = false
		if (!extend) setSpinning(false)
		// A reversed transition can finish early, or be skipped for reduced motion.
		const moves = disc.getAnimations().map((animation) => animation.finished)
		void Promise.allSettled(moves).then(() => {
			if (cancelled) return
			if (extend) setSpinning(true)
			else if (artwork !== cover.current) {
				setReady(false)
				setCover({ current: artwork, previous: cover.current })
			}
		})
		return () => {
			cancelled = true
		}
	}, [extend, artwork, cover.current])

	const backgroundImage = `url("${cover.current}")`
	return (
		<>
			<div className={styles.sleeve} style={{ backgroundImage }}>
				{!ready && (
					<div
						key={cover.current}
						className={cover.previous ? styles.outgoing : styles.intro}
						style={{
							backgroundImage: cover.previous
								? `url("${cover.previous}")`
								: backgroundImage,
						}}
						onAnimationEnd={() => setReady(true)}
					/>
				)}
			</div>
			<div className={styles.clip}>
				<div ref={slide} className={styles.slide} data-extended={extend}>
					<div className={styles.record} data-spinning={spinning && extend}>
						<div className={styles.tint} style={{ backgroundImage }} />
						<div className={styles.label} style={{ backgroundImage }} />
					</div>
				</div>
			</div>
		</>
	)
}

export function createVinyl(spicetify: ReadySpicetify, mixer: Mixer) {
	const slot = document.createElement('div')
	slot.className = styles.slot
	slot.setAttribute('aria-hidden', 'true')
	let size = 0
	let renderer: ReturnType<typeof createRenderer>
	let previous: VinylProps | undefined
	let handledPlan: Mixer['plan'] = null
	let artworkDeadline = 0

	function clear() {
		if (!renderer) return
		renderer.unmount()
		slot.remove()
		size = 0
		renderer = undefined
		previous = undefined
	}

	function syncVinyl() {
		if (!mixer.settings.vinyl || !spicetify.React) return clear()
		const bar = document.querySelector(
			'.main-nowPlayingBar-left, [data-testid="now-playing-bar"]'
		)
		const cover = bar?.querySelector<HTMLElement>(coverSelector)
		const image = cover?.querySelector('img')
		const current = mixer.state()
		const height = cover?.offsetHeight
		if (!cover || !current?.item || !height) return clear()
		if (image?.complete && !image.naturalWidth && image.currentSrc) {
			return clear()
		}
		const loaded =
			image?.complete && image.naturalWidth ? image.currentSrc : undefined
		if (!loaded && !previous) return clear()

		const session = mixer.session
		if (!renderer) {
			renderer = createRenderer(spicetify.ReactDOM, slot)
			if (!renderer) return
			handledPlan = session?.started ? session.plan : null
		}
		if (slot.previousElementSibling !== cover) {
			cover.after(slot)
			size = 0
		}
		if (size !== height) {
			size = height
			slot.style.height = `${size}px`
			slot.style.insetInlineStart = `-${getComputedStyle(cover).marginInlineEnd}`
		}

		let waitingForCover = !loaded
		if (
			session?.started &&
			session.plan !== handledPlan &&
			session.plan.overlap.isBeatmatched
		) {
			if (session.pendingIndex !== null) {
				waitingForCover = true
			} else if (loaded) {
				// Spotify can advance playback before replacing the outgoing image.
				const metadata = current.item.metadata
				const incomingCovers = [
					metadata?.image_url,
					metadata?.image_small_url,
					metadata?.image_large_url,
					metadata?.image_xlarge_url,
				]
				const sameCover = incomingCovers.some(
					(url) =>
						url?.replace('spotify:image:', 'https://i.scdn.co/image/') ===
						loaded
				)
				// Shared artwork may produce no DOM update or comparable metadata.
				if (!artworkDeadline) artworkDeadline = Date.now() + 2500
				waitingForCover =
					loaded === previous?.artwork &&
					!sameCover &&
					(incomingCovers.some(Boolean) || Date.now() < artworkDeadline)
				if (!waitingForCover) handledPlan = session.plan
			}
		} else {
			artworkDeadline = 0
		}
		const artwork = waitingForCover ? previous?.artwork : loaded
		if (!artwork) return
		const paused = !!current.isPaused
		if (
			previous?.artwork === artwork &&
			previous.paused === paused &&
			previous.waitingForCover === waitingForCover
		) {
			return
		}
		previous = { artwork, paused, waitingForCover }
		renderer.render(<Vinyl React={spicetify.React} {...previous} />)
	}

	spicetify.Player?.addEventListener?.('onplaypause', syncVinyl)
	return syncVinyl
}
