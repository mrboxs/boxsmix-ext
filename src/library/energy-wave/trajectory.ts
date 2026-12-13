import type { WaveProfile } from './profile.ts'

export type WaveStep = {
	cycleIndex: number
	targetEnergy: number
	targetValence: number
	locomotionBasin: boolean
	isPalateSlot: boolean
}

function quantile(sorted: ReadonlyArray<number>, ratio: number) {
	return sorted[Math.floor((sorted.length - 1) * ratio)]
}

export function buildWaveTrajectory(
	profiles: ReadonlyArray<WaveProfile>,
	persona: string,
	randomized: boolean,
	reverse: boolean
) {
	const energies = profiles.map((profile) => profile.energy)
	const valences = profiles.map((profile) => profile.valence)
	energies.sort((a, b) => a - b)
	valences.sort((a, b) => a - b)

	let energyFloor = quantile(energies, 0.1)
	const energyMedian = quantile(energies, 0.5)
	let energyCrest = quantile(energies, 0.9)
	let valenceFloor = quantile(valences, 0.15)
	const valenceMedian = quantile(valences, 0.5)
	let valenceCrest = quantile(valences, 0.85)

	if (persona === 'workout' || persona === 'party') {
		energyFloor = energyMedian - 0.25 * (energyMedian - energyFloor)
		valenceFloor = valenceMedian - 0.2 * (valenceMedian - valenceFloor)
	} else if (persona === 'gaming') {
		energyFloor = energyMedian - 0.3 * (energyMedian - energyFloor)
	} else if (persona === 'pregame') {
		energyFloor = energyMedian - 0.35 * (energyMedian - energyFloor)
		valenceFloor = valenceMedian - 0.25 * (valenceMedian - valenceFloor)
	} else if (persona === 'chill' || persona === 'focus') {
		energyCrest = energyMedian + 0.25 * (energyCrest - energyMedian)
		valenceCrest = valenceMedian + 0.2 * (valenceCrest - valenceMedian)
	} else if (persona === 'rainy') {
		energyCrest = energyMedian + 0.2 * (energyCrest - energyMedian)
		valenceCrest = valenceMedian + 0.15 * (valenceCrest - valenceMedian)
	} else if (persona === 'drive') {
		energyFloor = energyMedian - 0.6 * (energyMedian - energyFloor)
		energyCrest = energyMedian + 0.75 * (energyCrest - energyMedian)
	} else if (persona === 'morning') {
		energyFloor = energyMedian - 0.55 * (energyMedian - energyFloor)
		energyCrest = energyMedian + 0.65 * (energyCrest - energyMedian)
		valenceFloor = valenceMedian - 0.4 * (valenceMedian - valenceFloor)
	}

	const length = profiles.length
	let energySum = 0
	let valenceSum = 0
	for (const { energy, valence } of profiles) {
		energySum += energy
		valenceSum += valence
	}
	const meanEnergy = energySum / length
	const meanValence = valenceSum / length
	let covariance = 0
	let energyVariance = 0
	let valenceVariance = 0
	for (const { energy, valence } of profiles) {
		const energyDelta = energy - meanEnergy
		const valenceDelta = valence - meanValence
		covariance += energyDelta * valenceDelta
		energyVariance += energyDelta * energyDelta
		valenceVariance += valenceDelta * valenceDelta
	}
	const correlation =
		energyVariance > 1e-6 && valenceVariance > 1e-6
			? covariance / Math.sqrt(energyVariance * valenceVariance)
			: 0.5
	const valenceCoupling =
		correlation >= 0.1 ? 1 : Math.max(-0.5, correlation + 0.35)
	const isFlatline = Math.sqrt(energyVariance / length) < 0.04

	let cycles = 1
	if (length >= 37) cycles = Math.max(3, Math.round(length / 12))
	else if (length >= 23) cycles = Math.max(2, Math.round(length / 11))
	else if (length >= 11) cycles = 2

	const baseCycleLength = Math.floor(length / cycles)
	const extraSteps = length % cycles
	const chillCount = profiles.filter((profile) => profile.isChill).length
	const targetChillPerCycle =
		chillCount === 0 ? 0 : Math.max(1, Math.round(chillCount / cycles))
	const phase = randomized
		? Math.random() < 0.5
			? Math.PI
			: 0
		: reverse
			? Math.PI
			: 0

	const steps: Array<WaveStep> = []
	for (let cycle = 0; cycle < cycles; cycle++) {
		const cycleLength = baseCycleLength + (cycle < extraSteps ? 1 : 0)
		for (let index = 0; index < cycleLength; index++) {
			const wave = Math.sin(2 * Math.PI * (index / cycleLength) + phase)
			const valenceWave = wave * valenceCoupling
			const energyDelta =
				wave >= 0 ? energyCrest - energyMedian : energyMedian - energyFloor
			const valenceDelta =
				valenceWave >= 0
					? valenceCrest - valenceMedian
					: valenceMedian - valenceFloor
			steps.push({
				cycleIndex: cycle,
				targetEnergy: isFlatline
					? energyMedian
					: energyMedian + wave * energyDelta,
				targetValence: valenceMedian + valenceWave * valenceDelta,
				locomotionBasin: wave > 0.45,
				isPalateSlot: wave < -0.45,
			})
		}
	}
	return { steps, isFlatline, targetChillPerCycle }
}
