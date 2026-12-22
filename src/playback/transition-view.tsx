import type { ReactNode } from 'react'
import type { Overlap } from '../spotify/spicetify.ts'
import {
	formatTime,
	mixAt,
	mixLength,
	position,
	signedPercent,
	tempoChange,
} from './mixer.ts'
import type { Mixer } from './mixer.ts'
import styles from './panel.module.css'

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
			mode: 'native',
		}
	}
	if (plan) {
		const at = mixAt(plan)
		const remaining = Math.ceil((at - progress) / 1000) * 1000
		const bars = mixer.localMix
			? (mixer.localMix.ranked?.bars ?? 0)
			: mixer.settings.mixBars
		const lengthNote =
			plan.mode === 'native' &&
			plan.overlap.isBeatmatched &&
			bars !== 0 &&
			plan.overlap.durationBars !== bars
				? `${bars} bars requested`
				: ''
		const detail = [describePlan(plan), lengthNote].filter(Boolean).join(' · ')
		return {
			label: plan.mode === 'fade' ? 'Next fade' : 'Next mix',
			track: plan.to.name ?? 'Next track',
			detail,
			mixPoint: formatTime(at),
			countdown: remaining > 0 ? `In ${formatTime(remaining)}` : '',
			mode: plan.mode,
		}
	}
	return { label: mixer.reason || 'Waiting for the next song…', detail: '' }
}

export function readTransitionControls(
	mixer: Mixer,
	current: ReturnType<Mixer['state']>,
	plan: Mixer['plan']
) {
	const progress = position(current)
	const isMixing = mixer.mixing()
	const enabled = mixer.settings.enabled
	const canUndoSkip = mixer.canUndoSkip
	const percent = isMixing
		? 100
		: plan
			? Math.min(100, Math.max(0, (progress / Math.max(1, mixAt(plan))) * 100))
			: 0
	return {
		status: transitionStatus(mixer, plan, progress),
		engine: mixer.engine,
		percent: enabled && (plan || isMixing) ? percent : null,
		canMixNow: mixer.canMixNow(current, plan),
		canSkip: !isMixing && (canUndoSkip || Boolean(enabled && plan)),
		canUndoSkip,
	}
}

export function TransitionCard({
	status,
	engine,
	percent,
	children,
}: Pick<
	ReturnType<typeof readTransitionControls>,
	'status' | 'engine' | 'percent'
> & { children: ReactNode }) {
	return (
		<section
			className={styles.status}
			data-mode={status.mode ?? ''}
			aria-label="Transition"
		>
			<div className={styles.statusHead}>
				<span role="status" data-status>
					{status.label}
				</span>
				<span
					className={styles.countdown}
					data-countdown
					hidden={!status.countdown}
				>
					{status.countdown}
				</span>
			</div>
			<strong className={styles.track} data-track hidden={!status.track}>
				{status.track}
			</strong>
			<div className={styles.meta} data-details hidden={!status.detail}>
				{status.detail}
			</div>
			<div
				className={styles.meter}
				data-progress
				aria-hidden="true"
				hidden={percent === null}
			>
				<i data-meter style={{ width: `${percent ?? 0}%` }} />
			</div>
			<div className={`${styles.statusFooter} ${styles.meta}`}>
				<span data-engine>{engine}</span>
				{status.mixPoint && (
					<span className={styles.mixPoint}>
						Mix at <strong>{status.mixPoint}</strong>
					</span>
				)}
			</div>
			{children}
		</section>
	)
}
