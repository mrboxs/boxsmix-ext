import * as Effect from 'effect/Effect'
import type {
	MixingAPI,
	Overlap,
	Track,
	Transition,
} from '../spotify/spicetify.ts'
import type { Settings } from '../spotify/storage.ts'
import {
	blockedBy,
	chooseTransition,
	preferredBars,
	rankedPairs,
	rankedRecipe,
	transitionPair,
	validOverlap,
} from '../spotify/transitions.ts'
import type { RankedPair } from '../spotify/transitions.ts'

const RECIPE_TIMEOUT_MS = 2000
const RANKED_TIMEOUT_MS = 600

function resizeBeatmatchedOverlap(
	overlap: Overlap,
	bars: number,
	outgoingMs: number,
	incoming: Track
): Overlap {
	const { durationBars, durationMs } = overlap
	if (
		!overlap.isBeatmatched ||
		bars === 0 ||
		bars === durationBars ||
		durationBars === undefined ||
		!Number.isInteger(durationBars) ||
		durationBars <= 0 ||
		durationMs === undefined ||
		!Number.isFinite(durationMs) ||
		durationMs <= 0
	) {
		return overlap
	}
	const duration = Math.round((durationMs / durationBars) * bars)
	if (duration > durationMs) {
		const incomingMs =
			typeof incoming.duration === 'number'
				? incoming.duration
				: incoming.duration?.milliseconds
		const endA = overlap.startAMs + duration * (overlap.speedA ?? 1)
		const endB = (overlap.startBMs ?? 0) + duration * (overlap.speedB ?? 1)
		if (
			!(endA <= outgoingMs && incomingMs !== undefined && endB <= incomingMs)
		) {
			return overlap
		}
	}
	// Keep Spotify's beat-aligned entry points and scale its overlap in whole bars.
	return { ...overlap, durationBars: bars, durationMs: duration }
}

interface PairRecipes {
	key: string
	ranked?: Effect.Effect<Array<RankedPair> | undefined>
	auto?: Effect.Effect<Transition | null | undefined>
}

function cachedLookup<A>(lookup: () => Promise<A>, timeout: number) {
	return Effect.cached(
		Effect.tryPromise(lookup).pipe(
			Effect.timeout(timeout),
			Effect.catch((error) =>
				Effect.sync(() => {
					console.debug('[Boxsmix] transition lookup failed', error)
					return undefined
				})
			)
		)
	)
}

// Cache Spotify's inputs, not the winner. A settings change can select a
// different preset or different cue points for the same pair without refetching.
export function createRecipeLookup(api: MixingAPI | undefined) {
	let cached: PairRecipes | undefined
	return Effect.fnUntraced(function* (
		{ key, from, to }: { key: string; from: Track; to: Track },
		native: boolean,
		settings: Settings,
		duration: number
	) {
		if (cached?.key !== key) cached = { key }
		const pair = cached
		const deadline = Date.now() + RECIPE_TIMEOUT_MS
		const client = api?._automixClient
		if (native && client?.getComputedTransitions && !pair.ranked) {
			pair.ranked = yield* cachedLookup(async () => {
				const response = await client.getComputedTransitions({
					trackPairs: [transitionPair(from, to)],
				})
				return rankedPairs(response.computedTransitions[0]?.rankedTransitions)
			}, RANKED_TIMEOUT_MS)
		}
		const candidates = native && pair.ranked ? ((yield* pair.ranked) ?? []) : []
		const bars = settings.mixBars
		const selected = chooseTransition(candidates, bars, settings)
		if (selected && (!bars || preferredBars(selected, bars))) {
			return rankedRecipe(from, to, selected)
		}

		// Ask for Spotify's automatic mix before considering a synthetic length.
		pair.auto ??= yield* cachedLookup(
			() => {
				const { itemSpeedA, itemSpeedB } = transitionPair(from, to)
				return (
					api?.getAutoTransitionForTrackPair?.(from.uri, to.uri, {
						itemSpeedA,
						itemSpeedB,
					}) ?? Promise.resolve(null)
				)
			},
			Math.max(0, deadline - Date.now())
		)
		const auto = yield* pair.auto
		if (!native) return auto
		if (!auto || !validOverlap(auto.overlap)) {
			// Keep the filter reason even when Spotify has no automatic recipe.
			const fallback = selected ?? candidates.at(0)
			return fallback ? rankedRecipe(from, to, fallback) : null
		}
		const overlap = auto.overlap
		if (blockedBy(overlap, settings)) {
			return selected ? rankedRecipe(from, to, selected) : auto
		}
		if (candidates.length > 0 || !bars) return auto
		const adjusted = resizeBeatmatchedOverlap(overlap, bars, duration, to)
		return adjusted === overlap ? auto : { ...auto, overlap: adjusted }
	})
}
