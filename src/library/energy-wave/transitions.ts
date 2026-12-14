import type { TimedWaveProfile, WaveProfile } from './profile.ts'
import type { WaveStep } from './trajectory.ts'

export function harmonicScore(previous: WaveProfile, candidate: WaveProfile) {
	const previousKey = previous.camelotKey
	const candidateKey = candidate.camelotKey
	if (!previousKey || !candidateKey) return 0
	const previousNumber = Number.parseInt(previousKey.slice(0, -1), 10)
	const candidateNumber = Number.parseInt(candidateKey.slice(0, -1), 10)
	if (Number.isNaN(previousNumber) || Number.isNaN(candidateNumber)) return 0

	const previousMode = previousKey.slice(-1).toUpperCase()
	const candidateMode = candidateKey.slice(-1).toUpperCase()
	const sameMode = previousMode === candidateMode
	const clockDiff = (candidateNumber - previousNumber + 12) % 12
	const distance = Math.min(clockDiff, 12 - clockDiff)
	let base = 0
	if (distance === 0) {
		base = sameMode ? 100 : 95
	} else if (distance === 1) {
		const diagonal =
			(previousMode === 'A' && clockDiff === 11) ||
			(previousMode === 'B' && clockDiff === 1)
		base = sameMode ? 85 : diagonal ? 65 : 30
	} else if (distance === 2 && sameMode) {
		base = clockDiff === 2 ? 60 : 45
	} else if (
		!sameMode &&
		((previousMode === 'A' && clockDiff === 3) ||
			(previousMode === 'B' && clockDiff === 9))
	) {
		base = 55
	} else if (distance === 5 && sameMode) {
		base = clockDiff === 7 ? 40 : 20
	} else if (distance === 6) {
		base = -15
	}

	return base * Math.min(previous.tonalityWeight, candidate.tonalityWeight)
}

export function tempoScore(
	previous: TimedWaveProfile,
	candidate: TimedWaveProfile
) {
	const lastTempo = previous.tempo
	const tempo = candidate.tempo
	const distance = Math.min(
		Math.abs(tempo - lastTempo),
		Math.abs(tempo - lastTempo / 2),
		Math.abs(tempo - lastTempo * 2),
		Math.abs(tempo - (lastTempo * 2) / 3),
		Math.abs(tempo - (lastTempo * 3) / 2)
	)
	const percent = (distance / Math.max(40, lastTempo)) * 100

	let score: number
	if (percent < 3.5) score = 65
	else if (percent < 7) score = 50
	else if (percent < 12) score = 35
	else if (percent < 18) score = 15
	else if (percent < 25) score = -5
	else if (percent < 35) score = -30
	else score = -60

	return Math.abs(candidate.loudness - previous.loudness) > 6.5
		? score - 20
		: score
}

export function createWavePenalties(profiles: ReadonlyArray<WaveProfile>) {
	const artistCounts = new Map<string, number>()
	const albumCounts = new Map<string, number>()
	let maxAlbumCount = 0
	for (const { artistKeys, albumKey } of profiles) {
		for (const artist of artistKeys) {
			if (artist && artist !== 'unknown') {
				artistCounts.set(artist, (artistCounts.get(artist) ?? 0) + 1)
			}
		}
		if (albumKey !== 'unknown') {
			const count = (albumCounts.get(albumKey) ?? 0) + 1
			albumCounts.set(albumKey, count)
			maxAlbumCount = Math.max(maxAlbumCount, count)
		}
	}

	const artistWeight = (artist: string) => {
		if (!artist || artist === 'unknown') return 0
		const share = (artistCounts.get(artist) ?? 0) / profiles.length
		return share > 0.6 ? Math.max(0, (1 - share) / 0.4) : 1
	}
	const albumShare = maxAlbumCount / profiles.length
	const albumPenaltyScale =
		albumShare > 0.7 ? Math.max(0, (1 - albumShare) / 0.3) : 1

	function sharedArtistPenalty(
		candidate: WaveProfile,
		previous: WaveProfile,
		primary: number,
		secondary: number
	) {
		let maximum =
			candidate.artistKey === previous.artistKey
				? primary * artistWeight(candidate.artistKey)
				: 0
		if (candidate.artistKeys.length > 1 || previous.artistKeys.length > 1) {
			for (const artist of candidate.artistKeys) {
				if (previous.artistKeys.includes(artist)) {
					const penalty =
						artist === candidate.artistKey && artist === previous.artistKey
							? primary
							: secondary
					maximum = Math.max(maximum, penalty * artistWeight(artist))
				}
			}
		}
		return maximum
	}

	return { sharedArtistPenalty, albumPenaltyScale }
}

type TransitionOptions = ReturnType<typeof createWavePenalties> & {
	isFlatline: boolean
	targetChillPerCycle: number
	loopProfile: TimedWaveProfile | null
}

export function createTransitionScorer({
	isFlatline,
	targetChillPerCycle,
	albumPenaltyScale,
	sharedArtistPenalty,
	loopProfile,
}: TransitionOptions) {
	return (
		candidate: TimedWaveProfile,
		previous: TimedWaveProfile,
		secondPrevious: TimedWaveProfile | null,
		step: WaveStep,
		remaining: number,
		chillInCycle: number
	) => {
		let score = 80
		if (!isFlatline) {
			const energyDelta = Math.abs(candidate.energy - step.targetEnergy)
			const valenceDelta = Math.abs(candidate.valence - step.targetValence)
			score = 100 * Math.exp(-2.2 * (energyDelta + 0.6 * valenceDelta))
		}

		score += harmonicScore(previous, candidate) * 0.75
		score += tempoScore(previous, candidate)
		if (step.locomotionBasin) {
			const distance = Math.min(
				Math.abs(candidate.tempo - 120),
				Math.abs(candidate.tempo * 2 - 120)
			)
			score +=
				25 * Math.exp(-Math.pow(distance, 2) / 1152) * candidate.danceDrive
		}
		if (step.isPalateSlot && candidate.isChill) score += 35
		if (
			candidate.isChill &&
			targetChillPerCycle > 0 &&
			chillInCycle >= targetChillPerCycle
		) {
			score -= 35 * (chillInCycle - targetChillPerCycle + 1)
		}

		const energyChange = Math.abs(candidate.energy - previous.energy)
		if (energyChange < 0.15) score += 20
		else if (energyChange < 0.3) score += 8
		else score -= 25

		score +=
			Math.abs(candidate.danceDrive - previous.danceDrive) < 0.2 ? 12 : -10
		if (candidate.cleanTitle && candidate.cleanTitle === previous.cleanTitle) {
			score -= 1000
		}

		const relaxFactor = remaining <= 5 ? Math.max(0, remaining / 5) : 1
		if (relaxFactor > 0.05) {
			if (secondPrevious) {
				if (
					previous.energy < 0.35 &&
					secondPrevious.energy < 0.35 &&
					candidate.energy < 0.35
				) {
					score -= 90 * relaxFactor
				}
				if (
					previous.acousticness > 0.7 &&
					secondPrevious.acousticness > 0.7 &&
					candidate.acousticness > 0.7
				) {
					score -= 80 * relaxFactor
				}
			}

			const previousPenalty = sharedArtistPenalty(candidate, previous, 140, 95)
			if (previousPenalty > 0) {
				score -= previousPenalty * relaxFactor
			} else if (secondPrevious) {
				score -=
					sharedArtistPenalty(candidate, secondPrevious, 55, 45) * relaxFactor
			}

			if (
				albumPenaltyScale > 0 &&
				candidate.albumKey !== 'unknown' &&
				candidate.albumKey === previous.albumKey
			) {
				score -= 80 * relaxFactor * albumPenaltyScale
			}
		}

		if (loopProfile && remaining <= 3) {
			const harmonic = harmonicScore(candidate, loopProfile)
			const tempo = tempoScore(candidate, loopProfile)
			score += (harmonic * 0.35 + tempo * 0.25) * (4 - remaining) * 0.33
		}
		return score
	}
}
