import type { Overlap, PlaylistRow } from '../spotify/spicetify.ts'
import { chooseTransition, itemSpeed } from '../spotify/transitions.ts'
import type { RankedPair, TransitionFilters } from '../spotify/transitions.ts'
import { isTrackUri } from '../spotify/track-metadata.ts'

export type SortMode = 'bpm' | 'key'
export type BarPreference = 'auto' | 16 | 8 | 4
export type TrackPair = readonly [PlaylistRow, PlaylistRow]
export { chooseTransition, itemSpeed }
export type { RankedPair }

const CAMELOT = /^([1-9]|1[0-2])([AB])$/
const UNRATED_TRANSITION_COST = 12
const NEIGHBORS = 10
// Scan past a run of close tempos by one artist without walking every row
// in a large, single-tempo playlist for each transition.
const SCAN_LIMIT = 3 * NEIGHBORS
const PLANNING_SLICE_MS = 12
const SEARCH_WIDTH = 4
const SEARCH_DEPTH = 3

const positive = (value: number | undefined, fallback: number) =>
	Number.isFinite(value) && (value ?? 0) > 0 ? (value ?? fallback) : fallback

export const canAnalyze = (row: PlaylistRow) =>
	isTrackUri(row.uri) && !row.isLocal && row.isPlayable !== false

export const pairsOf = (rows: Array<PlaylistRow>): Array<TrackPair> =>
	rows.slice(0, -1).map((row, index) => [row, rows[index + 1]])

function normalizedEnergy(value: PlaylistRow['energy']) {
	if (value != null && value >= 0 && value <= 100) {
		return value > 1 ? value / 100 : value
	}
}

function sortData(row: PlaylistRow, applyItemSpeed: boolean) {
	const speed = applyItemSpeed ? itemSpeed(row) : 1
	const bpm = Math.round(positive(row.bpm, 0) * speed)
	const key = CAMELOT.exec(row.key?.camelotKey ?? '')
	return {
		bpm: positive(bpm, 0),
		key: key ? (Number(key[1]) - 1) * 2 + Number(key[2] === 'B') : -1,
		energy: normalizedEnergy(row.energy),
	}
}

export function orderPlaylist(
	rows: Array<PlaylistRow>,
	mode: SortMode,
	applyItemSpeed = true
) {
	const sortable = []
	const missing = []
	for (const row of rows) {
		const { bpm, key, energy } = sortData(row, applyItemSpeed)
		if (canAnalyze(row) && bpm > 0 && (mode === 'bpm' || key >= 0)) {
			sortable.push({ row, bpm, key, energy })
		} else {
			missing.push(row)
		}
	}
	sortable.sort((a, b) => (mode === 'key' ? a.key - b.key : 0) || a.bpm - b.bpm)
	return { sortable, missing }
}

type Analyzed = ReturnType<typeof orderPlaylist>['sortable'][number]
type MixTrack = Analyzed & {
	rank: number
	artists: Array<string>
	neighbors: Array<Choice & { rating?: number }>
}
type Choice = { track: MixTrack; cost: number }

class TempoBucket {
	private readonly groups: Array<{ bpm: number; tracks: Set<MixTrack> }> = []
	private readonly removedBefore = new Map<number, number>()
	private readonly removedAfter = new Map<number, number>()

	add(track: MixTrack) {
		const last = this.groups.at(-1)
		if (last?.bpm === track.bpm) last.tracks.add(track)
		else this.groups.push({ bpm: track.bpm, tracks: new Set([track]) })
	}

	private lowerBound(bpm: number) {
		let low = 0
		let high = this.groups.length
		while (low < high) {
			const middle = Math.floor((low + high) / 2)
			if (this.groups[middle].bpm < bpm) low = middle + 1
			else high = middle
		}
		return low
	}

	private activeIndex(index: number, removed: Map<number, number>) {
		let next = removed.get(index)
		while (next !== undefined) {
			const after = removed.get(next)
			if (after !== undefined) removed.set(index, after)
			index = after ?? next
			next = removed.get(index)
		}
		return index
	}

	remove(track: MixTrack) {
		const index = this.lowerBound(track.bpm)
		const { tracks } = this.groups[index]
		tracks.delete(track)
		if (tracks.size === 0) {
			this.removedBefore.set(
				index,
				this.activeIndex(index - 1, this.removedBefore)
			)
			this.removedAfter.set(
				index,
				this.activeIndex(index + 1, this.removedAfter)
			)
		}
	}

	collect(
		from: MixTrack,
		scale: number,
		keyCost: number,
		choices: Array<Choice>
	) {
		const bpm = from.bpm * scale
		const split = this.lowerBound(bpm)
		for (const direction of [-1, 1]) {
			const removed = direction === -1 ? this.removedBefore : this.removedAfter
			let index = direction === -1 ? split - 1 : split
			let found = 0
			while (found < SCAN_LIMIT) {
				index = this.activeIndex(index, removed)
				if (index < 0 || index >= this.groups.length) break
				const group = this.groups[index]
				// Search each BPM only on its closest beat grid. The logarithmic
				// distance is symmetric and approximates percent for small changes.
				const ratio = group.bpm / bpm
				if (
					(scale !== 2 && ratio > Math.SQRT2) ||
					(scale !== 0.5 && ratio < Math.SQRT1_2)
				) {
					break
				}
				const base = keyCost + 100 * Math.abs(Math.log(ratio))
				if (
					choices.length === NEIGHBORS &&
					base > choices[NEIGHBORS - 1].cost
				) {
					break
				}
				for (const track of group.tracks) {
					if (track === from) continue
					const cost = base + energyCost(from, track) + repeatCost(from, track)
					offer(choices, { track, cost }, NEIGHBORS)
					if (++found === SCAN_LIMIT) break
				}
				index += direction
			}
		}
	}
}

function harmonicCost(a: number, b: number) {
	const gap = Math.abs(Math.floor(a / 2) - Math.floor(b / 2))
	const distance = Math.min(gap, 12 - gap)
	if (distance === 0) return 0
	const sameMode = a % 2 === b % 2
	if (distance === 1 && sameMode) return 1
	return 3 * (distance + Number(!sameMode))
}

function energyCost(a: Analyzed, b: Analyzed) {
	if (a.energy === undefined || b.energy === undefined) return 0
	const change = b.energy - a.energy
	// Prefer gradual builds and give sudden drops a little more weight.
	return 14 * Math.abs(change) + 8 * Math.max(0, -change)
}

function artistIds(row: PlaylistRow) {
	return (row.artists ?? [])
		.map(
			(artist) =>
				artist.uri?.replace(/^spotify:artist:/, '') ??
				artist.id ??
				artist.name?.trim().toLowerCase() ??
				''
		)
		.filter(Boolean)
}

function repeatCost(a: MixTrack | undefined, b: MixTrack) {
	if (!a) return 0
	if (a.row.uri === b.row.uri) return 80
	return a.artists.some((artist) => b.artists.includes(artist)) ? 14 : 0
}

function transitionCost(
	candidates: Array<RankedPair> | undefined,
	preference: BarPreference,
	filters?: TransitionFilters
) {
	if (!candidates) return UNRATED_TRANSITION_COST
	const selected = chooseTransition(candidates, preference, filters)
	if (!selected?.overlap.isBeatmatched) return 25
	const { speedA = 1, speedB = 1, durationBars } = selected.overlap
	const stretch = Math.abs(speedA - 1) + Math.abs(speedB - 1)
	const score = selected.computedScore ?? 0
	const quality = Number.isFinite(score) ? Math.max(0, 4 - score) : 4
	const length = preference === 'auto' || durationBars === preference ? 0 : 4
	return length + 3 * quality + 100 * stretch
}

export const pairKey = ([a, b]: TrackPair) =>
	JSON.stringify([a.uri, itemSpeed(a), b.uri, itemSpeed(b)])

function compareChoices(a: Choice, b: Choice) {
	return a.cost - b.cost || a.track.rank - b.track.rank
}

function offer(list: Array<Choice>, choice: Choice, limit: number) {
	if (list.length === limit && compareChoices(choice, list[limit - 1]) >= 0) {
		return
	}
	const index = list.findIndex((other) => compareChoices(choice, other) < 0)
	if (index < 0) list.push(choice)
	else list.splice(index, 0, choice)
	if (list.length > limit) list.pop()
}

export async function orderForAutomix(
	tracks: Array<Analyzed>,
	preference: BarPreference,
	load: (pairs: Array<TrackPair>) => Promise<Map<string, Array<RankedPair>>>,
	filters?: TransitionFilters
) {
	const remaining = new Set<MixTrack>(
		tracks
			.toSorted((a, b) => a.bpm - b.bpm)
			.map((track, rank) => ({
				...track,
				rank,
				artists: artistIds(track.row),
				neighbors: [],
			}))
	)
	const buckets = new Map<number, TempoBucket>()
	for (const track of remaining) {
		const bucket = buckets.get(track.key) ?? new TempoBucket()
		bucket.add(track)
		buckets.set(track.key, bucket)
	}

	// Search compatible keys first. All other costs are nonnegative, so a
	// key alone can rule out an entire bucket once the shortlist fills up.
	const byKey = new Map(
		Array.from(buckets.keys(), (key) => [
			key,
			Array.from(buckets, ([other, bucket]) => ({
				bucket,
				cost: harmonicCost(key, other),
			})).toSorted((a, b) => a.cost - b.cost),
		])
	)
	function neighbors(from: MixTrack) {
		const choices: Array<Choice> = []
		for (const { bucket, cost } of byKey.get(from.key) ?? []) {
			if (choices.length === NEIGHBORS && cost > choices[NEIGHBORS - 1].cost) {
				break
			}
			for (const scale of [1, 0.5, 2]) {
				bucket.collect(from, scale, cost, choices)
			}
		}
		return choices
	}

	const successors = Math.min(6, Math.max(1, Math.floor(1200 / tracks.length)))
	const pairs: Array<TrackPair> = []
	let deadline = performance.now() + PLANNING_SLICE_MS
	for (const track of remaining) {
		if (performance.now() >= deadline) {
			await new Promise((resolve) => setTimeout(resolve, 0))
			deadline = performance.now() + PLANNING_SLICE_MS
		}
		track.neighbors = neighbors(track)
		for (const { track: next } of track.neighbors.slice(0, successors)) {
			pairs.push([track.row, next.row])
		}
	}
	const transitions = await load(pairs)
	// Explore up to three transitions but commit only the first row. The
	// remaining two choices can change as the recent artist history changes.
	function search(
		from: MixTrack,
		previous: MixTrack | undefined,
		older: MixTrack | undefined,
		depth: number
	): Choice | undefined {
		const available = remaining.size - Number(remaining.has(from))
		const needed = Math.min(SEARCH_WIDTH + SEARCH_DEPTH - 1, available)
		if (
			from.neighbors.filter(({ track }) => remaining.has(track)).length < needed
		) {
			from.neighbors = neighbors(from)
		}
		const choices: Array<Choice> = []
		for (const edge of from.neighbors) {
			const { track } = edge
			if (!remaining.has(track) || track === previous || track === older) {
				continue
			}
			edge.rating ??= transitionCost(
				transitions.get(pairKey([from.row, track.row])),
				preference,
				filters
			)
			const cost =
				edge.cost +
				edge.rating +
				0.4 * repeatCost(previous, track) +
				0.16 * repeatCost(older, track)
			offer(choices, { track, cost }, SEARCH_WIDTH)
		}
		if (depth === 1) return choices[0]
		let best: Choice | undefined
		for (const choice of choices) {
			const future = search(choice.track, from, previous, depth - 1)
			choice.cost += 0.55 * (future?.cost ?? 0)
			if (!best || compareChoices(choice, best) < 0) best = choice
		}
		return best
	}

	const ordered: Array<PlaylistRow> = []
	let current = remaining.values().next().value
	let previous: MixTrack | undefined
	let older: MixTrack | undefined
	while (current) {
		if (performance.now() >= deadline) {
			await new Promise((resolve) => setTimeout(resolve, 0))
			deadline = performance.now() + PLANNING_SLICE_MS
		}
		remaining.delete(current)
		buckets.get(current.key)?.remove(current)
		ordered.push(current.row)
		const next = search(current, previous, older, SEARCH_DEPTH)
		older = previous
		previous = current
		current = next?.track
	}
	return { ordered, transitions }
}

export interface MixStats {
	rawMs: number
	speedDifferenceMs: number
	introsMs: number
	outrosMs: number
	overlapMs: number
	mixedMs: number
	custom: number
	total: number
}

export function calculateMixStats(
	rows: ReadonlyArray<Pick<PlaylistRow, 'duration' | 'formatListAttributes'>>,
	transitions: Array<{ overlap?: Overlap; custom: boolean }>
): MixStats {
	const lengths = rows.map((row) =>
		positive(
			typeof row.duration === 'number'
				? row.duration
				: row.duration?.milliseconds,
			0
		)
	)
	const rawMs = lengths.reduce((total, length) => total + length, 0)
	let introsMs = 0
	let outrosMs = 0
	let overlapMs = 0
	let speedDifferenceMs = 0
	let previousIntro = 0

	for (let i = 0; i < rows.length; i++) {
		const a = lengths[i]
		const speed = itemSpeed(rows[i])
		speedDifferenceMs += a / speed - a
		const overlap = transitions[i]?.overlap
		const b = lengths[i + 1]
		if (
			!overlap ||
			!Number.isFinite(overlap.startAMs) ||
			overlap.startAMs <= 0 ||
			!b
		) {
			previousIntro = 0
			continue
		}
		const bSpeed = itemSpeed(rows[i + 1])
		const startA = Math.min(a, Math.max(previousIntro, overlap.startAMs))
		const rawStartB = overlap.startBMs ?? 0
		const startB = Math.min(
			b,
			Math.max(0, Number.isFinite(rawStartB) ? rawStartB : 0)
		)
		const transitionMs = positive(overlap.durationMs, 0) / speed
		const outgoingMs = Math.min(transitionMs, (a - startA) / speed)
		const entryDelay = Number.isFinite(rawStartB)
			? Math.max(0, -rawStartB / bSpeed)
			: 0
		const incomingMs = Math.min(
			Math.max(0, outgoingMs - entryDelay),
			(b - startB) / bSpeed
		)
		introsMs += startB / bSpeed
		outrosMs += (a - startA) / speed - outgoingMs
		overlapMs += incomingMs
		previousIntro = startB
	}

	return {
		rawMs,
		speedDifferenceMs,
		introsMs,
		outrosMs,
		overlapMs,
		mixedMs: Math.max(
			0,
			rawMs + speedDifferenceMs - introsMs - outrosMs - overlapMs
		),
		custom: transitions.filter((transition) => transition.custom).length,
		total: Math.max(0, rows.length - 1),
	}
}
