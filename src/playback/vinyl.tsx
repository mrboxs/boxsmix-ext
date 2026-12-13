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
	mixing: boolean
}

function Vinyl({ artwork, paused, mixing }: VinylProps) {
	return (
		<div className={styles.slide} data-mixing={mixing} data-paused={paused}>
			<div className={styles.record}>
				<div
					className={styles.tint}
					style={{ backgroundImage: `url("${artwork}")` }}
				/>
				<div
					className={styles.label}
					style={{ backgroundImage: `url("${artwork}")` }}
				/>
			</div>
		</div>
	)
}

export function createVinyl(spicetify: ReadySpicetify, mixer: Mixer) {
	const slot = document.createElement('div')
	slot.className = styles.slot
	slot.setAttribute('aria-hidden', 'true')
	let size = 0
	let renderer: ReturnType<typeof createRenderer>
	let previous: VinylProps | undefined
	let startedAtMount: Mixer['plan'] = null

	function clear() {
		if (!renderer) return
		renderer.unmount()
		slot.remove()
		size = 0
		renderer = undefined
		previous = undefined
	}

	return function syncVinyl() {
		if (!mixer.settings.vinyl || !spicetify.React) return clear()
		const bar = document.querySelector(
			'.main-nowPlayingBar-left, [data-testid="now-playing-bar"]'
		)
		const cover = bar?.querySelector<HTMLElement>(coverSelector)
		const image = cover?.querySelector('img')
		const artwork = image?.currentSrc
		const current = mixer.state()
		const height = cover?.offsetHeight
		if (!cover || !artwork || !current?.item || !height) {
			return clear()
		}

		const session = mixer.session
		if (slot.previousElementSibling !== cover) {
			clear()
			renderer = createRenderer(spicetify.ReactDOM, slot)
			if (!renderer) return
			startedAtMount = session?.started ? session.plan : null
			cover.after(slot)
		}
		if (size !== height) {
			size = height
			slot.style.height = `${size}px`
			slot.style.insetInlineStart = `-${getComputedStyle(cover).marginInlineEnd}`
		}

		const mixing = !!(
			session?.started &&
			session.plan !== startedAtMount &&
			session.plan.overlap.isBeatmatched
		)
		const paused = !!current.isPaused
		if (
			previous?.artwork === artwork &&
			previous.paused === paused &&
			previous.mixing === mixing
		) {
			return
		}
		previous = { artwork, paused, mixing }
		renderer?.render(<Vinyl {...previous} />)
	}
}
