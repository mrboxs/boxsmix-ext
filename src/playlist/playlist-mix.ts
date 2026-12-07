import type {
	Overlap,
	PlaylistRow,
	TransitionCandidate,
} from '../spotify/spicetify.ts'
import { isTrackUri } from '../spotify/track-metadata.ts'

export type SortMode = 'bpm' | 'key'
export type BarPreference = 'auto' | 16 | 8 | 4
export type TrackPair = readonly [PlaylistRow, PlaylistRow]
export type RankedPair = TransitionCandidate & { overlap: Overlap }

const CAMELOT = /^([1-9]|1[0-2])([AB])$/
const GOOD_SCORE = 3
const UNRATED_TRANSITION_COST = 12

const positive = (value: number | undefined, fallback: number) =>
	Number.isFinite(value) && (value ?? 0) > 0 ? (value ?? fallback) : fallback

export const itemSpeed = (row: Pick<PlaylistRow, 'formatListAttributes'>) =>
	positive(Number.parseFloat(row.formatListAttributes?.['item.speed'] ?? ''), 1)

export const canAnalyze = (row: PlaylistRow) =>
	isTrackUri(row.uri) && !row.isLocal && row.isPlayable !== false

export const pairsOf = (rows: Array<PlaylistRow>): Array<TrackPair> =>
	rows.slice(0, -1).map((row, index) => [row, rows[index + 1]])

function sortData(row: PlaylistRow, applyItemSpeed: boolean) {
	const speed = applyItemSpeed ? itemSpeed(row) : 1
	const bpm = Math.round(positive(row.bpm, 0) * speed)
	const key = CAMELOT.exec(row.key?.camelotKey ?? '')
	return {
		bpm: positive(bpm, 0),
		key: key ? (Number(key[1]) - 1) * 2 + Number(key[2] === 'B') : -1,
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
		const { bpm, key } = sortData(row, applyItemSpeed)
		if (canAnalyze(row) && bpm > 0 && (mode === 'bpm' || key >= 0)) {
			sortable.push({ row, bpm, key })
		} else {
			missing.push(row)
		}
	}
	sortable.sort((a, b) => (mode === 'key' ? a.key - b.key : 0) || a.bpm - b.bpm)
	return { sortable, missing }
}

type Analyzed = ReturnType<typeof orderPlaylist>['sortable'][number]
type MixTrack = Analyzed & { rank: number }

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

	*nearby(from: MixTrack, limit: number, excluded: ReadonlyArray<MixTrack>) {
		const split = this.lowerBound(from.bpm)
		for (const direction of [-1, 1]) {
			const removed = direction === -1 ? this.removedBefore : this.removedAfter
			let index = direction === -1 ? split - 1 : split
			let found = 0
			while (found < limit) {
				index = this.activeIndex(index, removed)
				if (index < 0 || index >= this.groups.length) break
				const group = this.groups[index]
				for (const track of group.tracks) {
					if (track === from || excluded.includes(track)) continue
					yield track
					if (++found === limit) break
				}
				index += direction
			}
		}
	}
}

function compatibility(a: Analyzed, b: Analyzed) {
	const gap = Math.abs(Math.floor(a.key / 2) - Math.floor(b.key / 2))
	const distance = Math.min(gap, 12 - gap)
	return distance === 0 || (distance === 1 && a.key % 2 === b.key % 2)
		? 0
		: distance + Number(a.key % 2 !== b.key % 2)
}

function tempoCost(a: Analyzed, b: Analyzed) {
	const delta = ((b.bpm - a.bpm) / a.bpm) * 100
	return Math.abs(delta) + Math.max(0, -delta) * 0.75
}

function bestLength(candidates: Array<RankedPair>, bars: number) {
	let best: RankedPair | undefined
	for (const candidate of candidates) {
		if (
			candidate.overlap.isBeatmatched &&
			candidate.overlap.durationBars === bars &&
			(!best || (candidate.computedScore ?? 0) > (best.computedScore ?? 0))
		) {
			best = candidate
		}
	}
	return best
}

export function chooseTransition(
	candidates: Array<RankedPair>,
	preference: BarPreference
): RankedPair | undefined {
	if (preference === 'auto') return candidates[0]
	const preferred = bestLength(candidates, preference)
	if (preferred && (preferred.computedScore ?? 0) >= GOOD_SCORE) {
		return preferred
	}
	return bestLength(candidates, preference / 2) ?? candidates[0]
}

function transitionCost(
	candidates: Array<RankedPair> | undefined,
	preference: BarPreference
) {
	if (!candidates) return UNRATED_TRANSITION_COST
	const selected = chooseTransition(candidates, preference)
	if (!selected?.overlap.isBeatmatched) return 25
	const lengthPenalty =
		preference === 'auto' || selected.overlap.durationBars === preference
			? 0
			: 7
	return lengthPenalty + Math.max(0, 4 - (selected.computedScore ?? 0))
}

export const pairKey = ([a, b]: TrackPair) =>
	JSON.stringify([a.uri, itemSpeed(a), b.uri, itemSpeed(b)])

export async function orderForAutomix(
	tracks: Array<Analyzed>,
	preference: BarPreference,
	load: (pairs: Array<TrackPair>) => Promise<Map<string, Array<RankedPair>>>
) {
	const sorted = new Set(tracks.toSorted((a, b) => a.bpm - b.bpm))
	const remaining = new Set(
		Array.from(sorted, (track, rank) => ({ ...track, rank }))
	)
	const buckets = new Map<number, TempoBucket>()
	for (const track of remaining) {
		const bucket = buckets.get(track.key) ?? new TempoBucket()
		bucket.add(track)
		buckets.set(track.key, bucket)
	}
	function* nearby(
		from: MixTrack,
		limit: number,
		excluded: ReadonlyArray<MixTrack> = []
	) {
		for (const bucket of buckets.values()) {
			yield* bucket.nearby(from, limit, excluded)
		}
	}

	const successors = Math.min(6, Math.max(1, Math.floor(1200 / tracks.length)))
	const shortlists = new Map<MixTrack, Array<MixTrack>>()
	const pairs: Array<TrackPair> = []
	let scanned = 0
	for (const track of remaining) {
		if (++scanned % 64 === 0) {
			await new Promise((resolve) => setTimeout(resolve, 0))
		}
		const shortlist: Array<{ track: MixTrack; cost: number }> = []
		// For each key, tempo cost increases with distance on either side of the current BPM.
		for (const next of nearby(track, successors)) {
			const cost = compatibility(track, next) * 1000 + tempoCost(track, next)
			const index = shortlist.findIndex(
				(entry) =>
					entry.cost > cost ||
					(entry.cost === cost && entry.track.rank > next.rank)
			)
			if (index >= 0) shortlist.splice(index, 0, { track: next, cost })
			else if (shortlist.length < successors) {
				shortlist.push({ track: next, cost })
			}
			if (shortlist.length > successors) shortlist.pop()
		}
		const outgoing = shortlist.map(({ track: next }) => next)
		shortlists.set(track, outgoing)
		for (const next of outgoing) pairs.push([track.row, next.row])
	}
	const transitions = await load(pairs)
	const ordered: Array<PlaylistRow> = []
	let current = remaining.values().next().value
	while (current) {
		if (ordered.length > 0 && ordered.length % 64 === 0) {
			await new Promise((resolve) => setTimeout(resolve, 0))
		}
		const from: MixTrack = current
		remaining.delete(from)
		buckets.get(from.key)?.remove(from)
		ordered.push(from.row)
		current = undefined
		const outgoing = shortlists.get(from) ?? []
		let best = Number.POSITIVE_INFINITY
		const consider = (next: MixTrack, penalty: number) => {
			const cost =
				compatibility(from, next) * 1000 + tempoCost(from, next) + penalty
			if (
				!current ||
				cost < best ||
				(cost === best && next.rank < current.rank)
			) {
				best = cost
				current = next
			}
		}
		for (const next of outgoing) {
			if (!remaining.has(next)) continue
			consider(
				next,
				transitionCost(
					transitions.get(pairKey([from.row, next.row])),
					preference
				)
			)
		}
		// Unrated pairs share one penalty, so only the closest per key and direction can win.
		for (const next of nearby(from, 1, outgoing)) {
			consider(next, UNRATED_TRANSITION_COST)
		}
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
