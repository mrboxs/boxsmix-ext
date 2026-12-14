import type { TrackCacheData } from '../metadata/track-utils.ts'
import { firstNonempty } from '../track-format.ts'
import { describeWaveTrack } from './profile.ts'
import type {
	ReadCamelotKey,
	TimedWaveProfile,
	WaveProfile,
	WaveTrack,
} from './profile.ts'
import { buildWaveTrajectory } from './trajectory.ts'
import type { WaveStep } from './trajectory.ts'
import {
	createTransitionScorer,
	createWavePenalties,
	harmonicScore,
	tempoScore,
} from './transitions.ts'

type PopularityMetadata = Pick<TrackCacheData, 'popularity'>

type WaveDependencies = {
	idb: {
		getMany: (
			store: 'trackMetadata',
			ids: ReadonlyArray<string>
		) => Promise<ReadonlyMap<string, PopularityMetadata | null>>
	}
	fetchCoreMetadataBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, PopularityMetadata>>
	getCamelotKey: ReadCamelotKey
	shuffleArray: <Track>(tracks: Array<Track>) => Array<Track>
	fastYield: () => Promise<unknown>
}

type EnergyWaveOptions = {
	reverse?: boolean
	previousTrack?: WaveTrack
	anchorUris?: ReadonlySet<string>
}

type RandomizedWaveOptions = { persona?: string; chaos?: number }
type WaveMode =
	| (EnergyWaveOptions & { randomized: false })
	| { randomized: true; chaos: number }
type ProfiledTrack<Track> = { track: Track; profile: TimedWaveProfile }
type Candidate = { index: number; score: number }
type TransitionScorer = ReturnType<typeof createTransitionScorer>

type WavePenalties = ReturnType<typeof createWavePenalties>

function popularityId(track: WaveTrack) {
	if (
		Number(track.popularity) > 0 ||
		!track.uri?.startsWith('spotify:track:')
	) {
		return null
	}
	return firstNonempty(track.trackId, track.id) ?? track.uri.split(':')[2]
}

function withTempo(profile: WaveProfile, average: number): TimedWaveProfile {
	return { ...profile, tempo: profile.tempo ?? average }
}

function openerScore(profile: WaveProfile, step: WaveStep) {
	const distance =
		Math.abs(profile.energy - step.targetEnergy) +
		Math.abs(profile.valence - step.targetValence) * 0.7
	return 100 - distance * 80 + profile.popularity * 0.1
}

function chooseOpener(
	tracks: ReadonlyArray<ProfiledTrack<WaveTrack>>,
	step: WaveStep,
	previous: TimedWaveProfile | null,
	{ sharedArtistPenalty, albumPenaltyScale }: WavePenalties,
	anchorUris: ReadonlySet<string> | undefined
) {
	const bestIndex = (anchors?: ReadonlySet<string>) => {
		let best = -1
		let bestScore = -Infinity
		for (const [index, { track, profile }] of tracks.entries()) {
			if (anchors && (track.uri == null || !anchors.has(track.uri))) continue

			let score = openerScore(profile, step)
			if (previous) {
				score +=
					harmonicScore(previous, profile) * 0.6 +
					tempoScore(previous, profile) * 0.7
				score -= sharedArtistPenalty(profile, previous, 140, 95)
				if (
					profile.albumKey !== 'unknown' &&
					profile.albumKey === previous.albumKey
				) {
					score -= 80 * albumPenaltyScale
				}
			}
			if (score > bestScore) {
				bestScore = score
				best = index
			}
		}
		return best
	}

	if (anchorUris?.size) {
		const anchor = bestIndex(anchorUris)
		if (anchor >= 0) return anchor
	}
	return Math.max(0, bestIndex())
}

function sampleOpener(
	tracks: ReadonlyArray<ProfiledTrack<WaveTrack>>,
	step: WaveStep
) {
	const candidates = tracks.map(({ profile }, index) => ({
		index,
		score: openerScore(profile, step),
	}))
	candidates.sort((a, b) => b.score - a.score)
	const poolSize = Math.max(3, Math.floor(candidates.length * 0.15))
	return candidates[Math.floor(Math.random() * poolSize)].index
}

function takeTrack<Track>(remaining: Array<Track>, index: number) {
	const track = remaining[index]
	remaining[index] = remaining[remaining.length - 1]
	remaining.pop()
	return track
}

function rankCandidates(
	top: Array<Candidate | undefined>,
	limit: number,
	count: number,
	scoreAt: (index: number) => number
) {
	top.fill(undefined, 0, limit)
	for (let index = 0; index < count; index++) {
		const score = scoreAt(index)
		if (!(score > (top[limit - 1]?.score ?? -Infinity))) continue

		let position = limit - 1
		while (position > 0 && score > (top[position - 1]?.score ?? -Infinity)) {
			top[position] = top[position - 1]
			position--
		}
		top[position] = { index, score }
	}
}

function chooseWithLookahead(
	top: ReadonlyArray<Candidate | undefined>,
	limit: number,
	remaining: ReadonlyArray<ProfiledTrack<WaveTrack>>,
	previous: TimedWaveProfile,
	nextStep: WaveStep,
	chillInCycle: number,
	scoreTransition: TransitionScorer
) {
	let chosen = top[0]?.index ?? 0
	let bestCombined = -Infinity
	const count = remaining.length
	if (count === 1) return chosen

	const stride = count > 48 ? Math.floor(count / 24) : 1
	for (let slot = 0; slot < limit; slot++) {
		const candidate = top[slot]
		if (!candidate) continue

		const profile = remaining[candidate.index].profile
		const nextChill = chillInCycle + Number(profile.isChill)
		const scoreAfter = (index: number) =>
			scoreTransition(
				remaining[index].profile,
				profile,
				previous,
				nextStep,
				count - 1,
				nextChill
			)
		let bestNext = -Infinity
		if (stride > 1) {
			for (let otherSlot = 0; otherSlot < limit; otherSlot++) {
				const other = top[otherSlot]
				if (other && otherSlot !== slot) {
					const score = scoreAfter(other.index)
					if (score > bestNext) bestNext = score
				}
			}
		}
		for (let index = 0; index < count; index += stride) {
			if (index === candidate.index) continue
			const score = scoreAfter(index)
			if (score > bestNext) bestNext = score
		}

		const combined =
			candidate.score + 0.45 * (bestNext === -Infinity ? 0 : bestNext)
		if (combined > bestCombined) {
			bestCombined = combined
			chosen = candidate.index
		}
	}
	return chosen
}

function sampleCandidate(
	top: ReadonlyArray<Candidate | undefined>,
	limit: number,
	temperature: number
) {
	const maxScore = top[0]?.score ?? -Infinity
	const weights: Array<number> = []
	let total = 0
	for (let slot = 0; slot < limit; slot++) {
		const candidate = top[slot]
		const weight = candidate
			? Math.exp((candidate.score - maxScore) / temperature)
			: 0
		total += weight
		weights.push(weight)
	}
	let position = Math.random() * total
	for (let slot = 0; slot < limit; slot++) {
		position -= weights[slot]
		if (position <= 0) return top[slot]?.index ?? 0
	}
	return top[0]?.index ?? 0
}

export function createEnergyWaveSorting({
	idb,
	fetchCoreMetadataBatch,
	getCamelotKey,
	shuffleArray,
	fastYield,
}: WaveDependencies) {
	async function enrichPopularity<Track extends WaveTrack>(
		tracks: Array<Track>,
		ids: Array<string>
	): Promise<Array<Track>> {
		const cached = await idb.getMany('trackMetadata', ids)
		const missingUris = [...new Set(ids)]
			.filter((id) => cached.get(id)?.popularity == null)
			.map((id) => 'spotify:track:' + id)
		const fetched =
			missingUris.length > 0
				? await fetchCoreMetadataBatch(missingUris).catch(() => null)
				: null

		return tracks.map((track) => {
			const id = popularityId(track)
			if (id === null) return track

			const cachedPopularity = cached.get(id)?.popularity
			const popularity =
				Number(cachedPopularity) > 0
					? cachedPopularity
					: fetched?.get('spotify:track:' + id)?.popularity
			return Number(popularity) > 0 ? { ...track, popularity } : track
		})
	}

	async function orderWave<Track extends WaveTrack>(
		tracks: Array<Track>,
		persona: string,
		mode: WaveMode
	) {
		const described = tracks.map((track) => ({
			track,
			profile: describeWaveTrack(track, getCamelotKey),
		}))
		const profiles = described.map(({ profile }) => profile)
		const validTempos = profiles
			.map(({ tempo }) => tempo)
			.filter((tempo) => tempo !== null)
		const averageTempo =
			validTempos.length > 0
				? validTempos.reduce((sum, tempo) => sum + tempo, 0) /
					validTempos.length
				: 120
		const remaining = described.map(({ track, profile }) => ({
			track,
			profile: withTempo(profile, averageTempo),
		}))

		const penalties = createWavePenalties(profiles)
		const deterministic = mode.randomized === false ? mode : null
		const { steps, isFlatline, targetChillPerCycle } = buildWaveTrajectory(
			profiles,
			persona,
			mode.randomized,
			Boolean(deterministic?.reverse)
		)
		const previousTrack = deterministic?.previousTrack
		const previous = previousTrack
			? withTempo(describeWaveTrack(previousTrack, getCamelotKey), averageTempo)
			: null
		const openerIndex = mode.randomized
			? sampleOpener(remaining, steps[0])
			: chooseOpener(
					remaining,
					steps[0],
					previous,
					penalties,
					deterministic?.anchorUris
				)
		const opener = takeTrack(remaining, openerIndex)
		const sorted = [opener]
		let currentCycle = 0
		let chillInCycle = Number(opener.profile.isChill)

		const scoreTransition = createTransitionScorer({
			...penalties,
			isFlatline,
			targetChillPerCycle,
			loopProfile: previous ? null : opener.profile,
		})
		const capacity = mode.randomized
			? Math.max(1, Math.floor(3 + mode.chaos * 3))
			: 6
		const temperature = mode.randomized ? Math.max(6, 10 + mode.chaos * 20) : 0
		// oxlint-disable-next-line unicorn/no-new-array -- Reuse a fixed set of ranked slots for each step.
		const top = new Array<Candidate | undefined>(capacity)

		while (remaining.length > 0) {
			if (sorted.length % 75 === 0) await fastYield()

			const index = sorted.length
			const step = steps[index]
			if (step.cycleIndex !== currentCycle) {
				currentCycle = step.cycleIndex
				chillInCycle = 0
			}

			const last = sorted[index - 1].profile
			const beforeLast = sorted[index - 2]?.profile ?? previous
			const count = remaining.length
			const limit = Math.min(capacity, count)
			rankCandidates(top, limit, count, (candidate) =>
				scoreTransition(
					remaining[candidate].profile,
					last,
					beforeLast,
					step,
					count,
					chillInCycle
				)
			)

			const nextStep = steps[index + 1] ?? step
			const chosenIndex = mode.randomized
				? sampleCandidate(top, limit, temperature)
				: chooseWithLookahead(
						top,
						limit,
						remaining,
						last,
						nextStep,
						nextStep.cycleIndex === step.cycleIndex ? chillInCycle : 0,
						scoreTransition
					)
			const chosen = takeTrack(remaining, chosenIndex)
			sorted.push(chosen)
			if (chosen.profile.isChill) chillInCycle++
		}
		return sorted.map(({ track }) => track)
	}

	async function energyWaveSort<Track extends WaveTrack>(
		tracks: Array<Track> | null | undefined,
		persona = 'wave',
		options: EnergyWaveOptions = {}
	) {
		if (!tracks) return []
		if (tracks.length < 3) {
			if (!options.reverse) return tracks
			const reversed = [...tracks]
			reversed.reverse()
			return reversed
		}

		const ids = tracks.map(popularityId).filter((id) => id !== null)
		const withPopularity =
			ids.length > 0 ? await enrichPopularity(tracks, ids) : tracks
		return orderWave(withPopularity, persona, { ...options, randomized: false })
	}

	async function randomizedEnergyWaveSort<Track extends WaveTrack>(
		tracks: Array<Track> | null | undefined,
		{ persona = 'wave', chaos = 0.5 }: RandomizedWaveOptions = {}
	) {
		if (!tracks) return shuffleArray([])
		if (tracks.length < 3) return shuffleArray(tracks)
		return orderWave(tracks, persona, { randomized: true, chaos })
	}

	return { energyWaveSort, randomizedEnergyWaveSort }
}
