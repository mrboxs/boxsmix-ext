/* oxlint-disable typescript/prefer-nullish-coalescing -- Preserve the audio defaults for falsy values such as zero BPM and NaN. */

import { VIBE_DEFS } from './definitions.ts'
import type { VibeId } from './definitions.ts'
import type { VibeScores } from './types.ts'

type VibeFeatures = Partial<
	Record<
		| 'energy'
		| 'danceability'
		| 'acousticness'
		| 'instrumentalness'
		| 'valence'
		| 'speechiness'
		| 'tempo',
		number | null
	>
>

export function calculateTrackVibeScores(
	trackOrFeatures: VibeFeatures & { features?: VibeFeatures }
): VibeScores {
	const f = trackOrFeatures.features || trackOrFeatures
	if (f.energy == null || f.valence == null) return {}

	const getMatch = (val: number, ideal: number, weight: number) =>
		Math.max(0, 1 - Math.abs(val - ideal)) * weight

	const nE = f.energy / 100
	const nD = (f.danceability || 0) / 100
	const nA = (f.acousticness || 0) / 100
	const nI = (f.instrumentalness || 0) / 100
	const nV = (f.valence || 0) / 100
	const nS = (f.speechiness || 0) / 100
	const tRaw = f.tempo || 120
	const nT = Math.max(0, Math.min(1, (tRaw - 60) / 120))

	const scores = {
		workout:
			(getMatch(nE, 0.9, 0.45) +
				getMatch(nT, 0.8, 0.25) +
				getMatch(nD, 0.7, 0.2) +
				getMatch(nA, 0.0, 0.1)) *
			(nE > 0.65 && nD > 0.4 && nA < 0.25 ? 1 : 0.1),
		party:
			(getMatch(nV, 0.8, 0.3) +
				getMatch(nE, 0.8, 0.3) +
				getMatch(nD, 0.8, 0.3) +
				getMatch(nA, 0.0, 0.1)) *
			(nE > 0.55 && nD > 0.6 && nA < 0.3 ? 1 : 0.1),
		focus:
			(getMatch(nI, 0.8, 0.5) +
				getMatch(nA, 0.7, 0.3) +
				getMatch(nE, 0.2, 0.2)) *
			(nE < 0.55 && nS < 0.15 && (nI > 0.3 || (nA > 0.8 && nE < 0.25))
				? 1
				: 0.1),
		chill:
			(getMatch(nA, 0.7, 0.4) +
				getMatch(nE, 0.3, 0.3) +
				getMatch(nV, 0.5, 0.2) +
				getMatch(nD, 0.4, 0.1)) *
			(nE < 0.65 && nD < 0.85 && tRaw < 160 ? 1 : 0.1),
		drive:
			(getMatch(nE, 0.55, 0.3) +
				getMatch(nD, 0.6, 0.3) +
				getMatch(nV, 0.4, 0.2) +
				getMatch(nA, 0.1, 0.2)) *
			(nE >= 0.3 && nE < 0.8 && nD <= 0.75 && nV <= 0.55 ? 1 : 0.1),
		morning:
			(getMatch(nA, 0.6, 0.3) +
				getMatch(nV, 0.7, 0.3) +
				getMatch(nE, 0.4, 0.3) +
				getMatch(nD, 0.5, 0.1)) *
			(nE < 0.65 && nV > 0.45 && nS < 0.15 ? 1 : 0.1),
		gaming:
			(getMatch(nE, 0.85, 0.35) +
				getMatch(nI, 0.5, 0.25) +
				getMatch(nT, 0.7, 0.2) +
				getMatch(nV, 0.3, 0.2)) *
			(nE > 0.65 && nA < 0.25 && nV < 0.75 ? 1 : 0.1),
		rainy:
			(getMatch(nV, 0.2, 0.4) +
				getMatch(nA, 0.8, 0.3) +
				getMatch(nE, 0.2, 0.3)) *
			(nE < 0.55 && nV < 0.55 && nD < 0.65 ? 1 : 0.1),
		pregame:
			(getMatch(nE, 0.85, 0.35) +
				getMatch(nV, 0.65, 0.25) +
				getMatch(nD, 0.7, 0.2) +
				getMatch(nT, 0.7, 0.15) +
				getMatch(nA, 0.0, 0.05)) *
			(nE > 0.65 && nD > 0.45 && nA < 0.25 ? 1 : 0.1),
	} satisfies Record<VibeId, number>

	const validScores: VibeScores = {}
	for (const { id: vibe } of VIBE_DEFS) {
		const score = scores[vibe]
		if (score >= 0.4) {
			validScores[vibe] = score
		}
	}
	return validScores
}

export function evaluateTrackVibeMatch(
	track: { vibeScores: VibeScores },
	activeVibesMap: Partial<Record<VibeId, number>>,
	strictness: number
) {
	const keys = Object.keys(activeVibesMap)
	if (keys.length === 0) return false

	let maxWeightedScore = 0

	for (const { id: vibe } of VIBE_DEFS) {
		const weight = activeVibesMap[vibe] ?? 0
		if (weight <= 0) continue

		const score = track.vibeScores[vibe] || 0

		const weightedScore = score * weight

		if (weightedScore > maxWeightedScore) {
			maxWeightedScore = weightedScore
		}
	}

	return maxWeightedScore >= strictness
}
