import { statistics } from '../statistics.ts'
import { firstNonempty } from '../track-format.ts'
import type { TasteFeatures } from './types.ts'

type ArchetypeFeatures = {
	energy: number
	valence: number
	danceability: number
	acousticness: number
	speechiness: number
	instrumentalness: number
	tempo?: number
}

export function describeArchetype(features: TasteFeatures): ArchetypeFeatures {
	return {
		energy: features.energy != null ? features.energy / 100 : 0.5,
		valence: features.valence != null ? features.valence / 100 : 0.5,
		danceability: (firstNonempty(features.danceability) ?? 50) / 100,
		acousticness: (firstNonempty(features.acousticness) ?? 50) / 100,
		speechiness: (firstNonempty(features.speechiness) ?? 10) / 100,
		instrumentalness: (firstNonempty(features.instrumentalness) ?? 0) / 100,
		tempo: firstNonempty(features.tempo) ?? 120,
	}
}

const softGte = (val: number, t: number, m = 0.15) =>
	statistics.clamp((val - (t - m)) / (2 * m), 0, 1)
const softLte = (val: number, t: number, m = 0.15) =>
	statistics.clamp((t + m - val) / (2 * m), 0, 1)

export const TASTE_ARCHETYPES: ReadonlyArray<{
	id: string
	affinity: (features: ArchetypeFeatures) => number
}> = [
	{
		id: 'dark_intensity',
		affinity: (f) =>
			softGte(f.energy, 0.7) *
			softLte(f.valence, 0.35) *
			softLte(f.acousticness, 0.2),
	},
	{
		id: 'euphoric',
		affinity: (f) => softGte(f.energy, 0.65) * softGte(f.valence, 0.65),
	},
	{
		id: 'melancholic',
		affinity: (f) => softLte(f.energy, 0.45) * softLte(f.valence, 0.35),
	},
	{
		id: 'warm_acoustic',
		affinity: (f) => softLte(f.energy, 0.5) * softGte(f.acousticness, 0.65),
	},
	{
		id: 'club_banger',
		affinity: (f) =>
			softGte(f.energy, 0.65) *
			Math.exp(-Math.pow(Number(f.tempo) - 120, 2) / 450) *
			(0.4 + 0.6 * f.danceability),
	},
	{
		id: 'chill_groove',
		affinity: (f) =>
			softLte(f.energy, 0.55) *
			Math.exp(-Math.pow(Number(f.tempo) - 100, 2) / 600) *
			(0.5 + 0.5 * f.danceability),
	},
	{
		id: 'lyrical_heavy',
		affinity: (f) =>
			softGte(f.speechiness, 0.4) * softLte(f.instrumentalness, 0.1),
	},
	{
		id: 'pure_instrumental',
		affinity: (f) =>
			softGte(f.instrumentalness, 0.8) * softLte(f.speechiness, 0.05),
	},
]
