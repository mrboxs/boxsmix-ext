import type {
	Overlap,
	Track,
	Transition,
	TransitionCandidate,
} from './spicetify.ts'
import { isMixBarOption } from './storage.ts'
import type { Settings } from './storage.ts'

export type TransitionFilters = Pick<Settings, 'beatOnly' | 'maxTempo'>
export type RankedPair = TransitionCandidate & { overlap: Overlap }

const GOOD_SCORE = 3

export function itemSpeed(
	track: Pick<Track, 'formatListAttributes' | 'metadata'>
) {
	const speed = Number.parseFloat(
		track.formatListAttributes?.['item.speed'] ??
			track.metadata?.['item.speed'] ??
			''
	)
	return Number.isFinite(speed) && speed > 0 ? speed : 1
}

export function transitionPair(from: Track, to: Track) {
	return {
		trackAUri: from.uri,
		trackBUri: to.uri,
		itemSpeedA: itemSpeed(from),
		itemSpeedB: itemSpeed(to),
	}
}

export function validOverlap(overlap?: Overlap): overlap is Overlap {
	if (!overlap || !Number.isFinite(overlap.startAMs) || overlap.startAMs <= 0) {
		return false
	}
	const { startBMs, durationMs, speedA, speedB } = overlap
	return (
		Number.isFinite(startBMs ?? 0) &&
		[durationMs, speedA, speedB].every(
			(value) => value === undefined || (Number.isFinite(value) && value > 0)
		)
	)
}

export function rankedPairs(
	candidates: Array<TransitionCandidate | null> = []
) {
	return candidates.filter((candidate): candidate is RankedPair =>
		validOverlap(candidate?.overlap)
	)
}

export function blockedBy(overlap: Overlap, filters: TransitionFilters) {
	if (!overlap.isBeatmatched) return filters.beatOnly ? 'beat' : undefined
	const limit = filters.maxTempo / 100
	const speed = overlap.speedB ?? 1
	// Compare ratios directly so both endpoints of e.g. ±4% are inclusive.
	if (limit > 0 && (speed < 1 - limit || speed > 1 + limit)) return 'tempo'
}

const score = ({ computedScore = 0 }: RankedPair) =>
	Number.isFinite(computedScore) ? computedScore : 0

const stretch = ({ overlap }: RankedPair) => Math.abs((overlap.speedB ?? 1) - 1)

export function preferredBars(candidate: RankedPair, bars: number) {
	const { durationBars, isBeatmatched } = candidate.overlap
	if (!isBeatmatched || !durationBars || score(candidate) < GOOD_SCORE) return 0
	// Keep 2 bars as an explicit choice, not a substitute for a long mix.
	if (durationBars === bars) return bars
	return durationBars >= 4 &&
		durationBars < bars &&
		isMixBarOption(durationBars)
		? durationBars
		: 0
}

export function chooseTransition(
	candidates: Array<RankedPair>,
	preference: number | 'auto',
	filters?: TransitionFilters
): RankedPair | undefined {
	const bars = preference === 'auto' ? 0 : preference
	let best: RankedPair | undefined
	let bestBars = 0
	for (const candidate of candidates) {
		if (filters && blockedBy(candidate.overlap, filters)) continue
		const length = preferredBars(candidate, bars)
		if (
			!best ||
			length > bestBars ||
			(length === bestBars &&
				(score(candidate) > score(best) ||
					(score(candidate) === score(best) &&
						stretch(candidate) < stretch(best))))
		) {
			best = candidate
			bestBars = length
		}
	}
	return best
}

export function rankedRecipe(
	from: Track,
	to: Track,
	selected: RankedPair,
	automatic?: Transition | null
): Transition {
	const preset = selected.rankedPresets?.[0]?.preset ?? automatic?.preset
	return {
		...automatic,
		overlap: {
			// The automatic mix can refer to relinked tracks. Its timing and
			// tempo belong to a different candidate.
			trackAPlayableUri: automatic?.overlap?.trackAPlayableUri,
			trackBPlayableUri: automatic?.overlap?.trackBPlayableUri,
			...selected.overlap,
			...transitionPair(from, to),
			trackARowId: from.uid,
			trackBRowId: to.uid,
		},
		preset,
		isOverlapOverride: true,
		isPresetIdOverride: !!preset,
	}
}

// Retain only candidates for adjacent rows so changing a filter doesn't require
// another playlist analysis or a change to the session's play order.
export interface SessionTransitions {
	bars: number
	pairs: Array<Array<RankedPair>>
}

export function sessionRecipes(
	queue: Array<Track>,
	ranked: SessionTransitions,
	filters?: TransitionFilters
) {
	return ranked.pairs.map((candidates, index) => {
		const selected = chooseTransition(candidates, ranked.bars, filters)
		return selected
			? rankedRecipe(queue[index], queue[index + 1], selected)
			: null
	})
}
