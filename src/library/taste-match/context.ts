import { isArray } from 'effect/Array'
import { statistics } from '../statistics.ts'
import { firstNonempty } from '../track-format.ts'
import type { WeightedValue } from './density.ts'
import { getHierarchicalTokens } from './genres.ts'
import { genreName, genreScore } from './types.ts'
import type {
	FeatureVector,
	ScoreTable,
	TasteFeatures,
	TasteTrack,
	TrackMusicProfile,
} from './types.ts'

type ContextFeatures = FeatureVector & { t: number }
type ContextProfile =
	| { isValid: false }
	| {
			isValid: true
			featureMeans: ContextFeatures
			genreProfile: ScoreTable
			coherence: number
			rawCoherence: number
			popProfile: Array<number>
			hasValidPopProfile: boolean
			musicProfile: Array<number>
	  }

type ContextInputs = {
	likedUris: ReadonlySet<string>
	likedIsrcs: ReadonlySet<string>
	moodDescriptors: ReadonlySet<string>
	getTrackMusicProfile: TrackMusicProfile
}

const featureKeys = ['e', 'v', 'd', 'a', 's', 'i', 't'] as const

function contextFeatures(features: TasteFeatures): ContextFeatures {
	return {
		e: Number(features.energy) / 100,
		v: features.valence != null ? features.valence / 100 : 0.5,
		d: features.danceability != null ? features.danceability / 100 : 0.5,
		a: features.acousticness != null ? features.acousticness / 100 : 0.5,
		s: features.speechiness != null ? features.speechiness / 100 : 0.1,
		i: features.instrumentalness != null ? features.instrumentalness / 100 : 0,
		t: (firstNonempty(features.tempo) ?? 120) / 220,
	}
}

export function buildContextProfile(
	tracks: ReadonlyArray<TasteTrack>,
	{
		likedUris,
		likedIsrcs,
		moodDescriptors,
		getTrackMusicProfile,
	}: ContextInputs
): ContextProfile {
	const count = tracks.length
	if (count === 0) return { isValid: false }

	const artistFrequency = new Map<string, number>()
	let maxArtistFrequency = 0
	for (const track of tracks) {
		const artist = firstNonempty(
			track.artistId,
			track.artistUris?.[0]?.split(':')[2],
			track.artists?.[0]?.id,
			track.artistName,
			track.artists?.[0]?.name
		)
		if (artist) {
			const frequency = (artistFrequency.get(artist) ?? 0) + 1
			artistFrequency.set(artist, frequency)
			maxArtistFrequency = Math.max(maxArtistFrequency, frequency)
		}
	}
	const singleArtist = count >= 10 && maxArtistFrequency / count >= 0.85
	const isLiked = (track: TasteTrack) => {
		const isrc = firstNonempty(track.track?.external_ids?.isrc, track.isrc)
		return (
			Boolean(track.uri && likedUris.has(track.uri)) ||
			Boolean(isrc && likedIsrcs.has(isrc))
		)
	}
	const hasLikes = tracks.some(isLiked)
	const weightOf = (track: TasteTrack) => (hasLikes && isLiked(track) ? 1.7 : 1)

	let totalWeight = 0
	const featureMeans: ContextFeatures = {
		e: 0,
		v: 0,
		d: 0,
		a: 0,
		s: 0,
		i: 0,
		t: 0,
	}
	const samples: Record<'e' | 'v' | 'd' | 'a', Array<WeightedValue>> = {
		e: [],
		v: [],
		d: [],
		a: [],
	}
	const genreCounts = new Map<string | undefined, number>()
	const musicProfileSum = [0, 0, 0, 0, 0]
	const popularity: Array<number> = []
	for (const track of tracks) {
		const weight = weightOf(track)
		const pop = Number(track.popularity)
		if (pop > 0) popularity.push(pop)

		const features = track.features
		if (features?.energy != null) {
			const values = contextFeatures(features)
			for (const feature of featureKeys) {
				featureMeans[feature] += values[feature] * weight
			}
			for (const feature of ['e', 'v', 'd', 'a'] as const) {
				samples[feature].push({ val: values[feature], weight })
			}
			totalWeight += weight
		}

		if (isArray(track.genres)) {
			for (const genre of track.genres) {
				const name = genreName(genre)
				if (!name || moodDescriptors.has(name.toLowerCase().trim())) continue
				const baseWeight = genreScore(genre, 1) * weight
				for (const token of getHierarchicalTokens(name)) {
					genreCounts.set(
						token.name,
						(firstNonempty(genreCounts.get(token.name)) ?? 0) +
							baseWeight * token.weight
					)
				}
			}
		}

		const vector =
			track.musicVector ?? getTrackMusicProfile(track.genres, track.features)
		for (let j = 0; j < 5; j++) musicProfileSum[j] += vector[j] * weight
	}
	if (totalWeight === 0) return { isValid: false }
	for (const feature of featureKeys) featureMeans[feature] /= totalWeight

	const variance = (feature: keyof typeof samples) => {
		let squares = 0
		for (const { val, weight } of samples[feature]) {
			squares += weight * Math.pow(val - featureMeans[feature], 2)
		}
		return squares / totalWeight
	}
	const totalVariance =
		variance('e') + variance('v') + variance('d') + variance('a')
	const rawCoherence = Math.max(0, Math.min(1, 1 - totalVariance / 0.25))
	const coherence = Math.min(rawCoherence, singleArtist ? 0.05 : 0.15)

	if (genreCounts.size === 0) {
		for (const track of tracks) {
			if (!isArray(track.genres)) continue
			const weight = weightOf(track)
			for (const genre of track.genres) {
				const name = typeof genre === 'string' ? undefined : genre.name
				const score =
					typeof genre === 'string' ? 1 : (firstNonempty(genre.score) ?? 1)
				genreCounts.set(
					name,
					(firstNonempty(genreCounts.get(name)) ?? 0) + score * weight
				)
			}
		}
	}
	const ranked = Array.from(genreCounts)
	ranked.sort((a, b) => b[1] - a[1])
	const topGenres = ranked.slice(0, 50)
	const maxGenre = topGenres[0]?.[1] ?? 1
	const genreProfile: ScoreTable = {}
	for (const [name, frequency] of topGenres) {
		genreProfile[String(name)] = frequency / maxGenre
	}

	const popProfile = Array.from({ length: 10 }, () => 0)
	const hasValidPopProfile =
		popularity.length >= Math.max(5, Math.floor(count * 0.3))
	if (hasValidPopProfile) {
		for (const pop of popularity) {
			popProfile[Math.min(9, Math.floor(pop / 10))]++
		}
		const peak = Math.max(...popProfile, 1)
		for (let i = 0; i < popProfile.length; i++) popProfile[i] /= peak
	}

	return {
		isValid: true,
		featureMeans,
		genreProfile,
		coherence,
		rawCoherence,
		popProfile,
		hasValidPopProfile,
		musicProfile: statistics.normalize(musicProfileSum),
	}
}

export function scoreTrackAgainstContext(
	track: TasteTrack,
	context: Extract<ContextProfile, { isValid: true }>,
	moodDescriptors: ReadonlySet<string>,
	getTrackMusicProfile: TrackMusicProfile
) {
	let vibeScore = 50
	let penalty = 1
	if (track.features?.energy != null) {
		const { e, v, d, a, s, i, t } = contextFeatures(track.features)
		const means = context.featureMeans
		if (means.i > 0.8) {
			if (s > 0.15) penalty *= Math.exp(-(s - 0.15) * 8)
		} else if (means.s > 0.4 && i > 0.5) {
			penalty *= Math.exp(-(i - 0.5) * 6)
		}
		const distance = (value: number, mean: number, weight: number) =>
			weight * Math.pow(value - mean, 2)
		const difference =
			distance(e, means.e, 1.2) +
			distance(v, means.v, 1.1) +
			distance(t, means.t, 1) +
			distance(a, means.a, 1.1) +
			distance(d, means.d, 1.2) +
			distance(s, means.s, 1) +
			distance(i, means.i, 0.8)
		vibeScore = Math.max(0, 100 * Math.exp(-difference * 1.35))
	}

	let genreFit = vibeScore
	const genres = (track.genres ?? [])
		.map(genreName)
		.filter(
			(name) =>
				!moodDescriptors.has((firstNonempty(name) ?? '').toLowerCase().trim())
		)
	if (genres.length > 0 && Object.keys(context.genreProfile).length > 0) {
		const matches = genres.map((rawName) => {
			const name = firstNonempty(rawName) ?? ''
			let hierarchical = 0
			for (const token of getHierarchicalTokens(name)) {
				if (token.name !== name) {
					hierarchical = Math.max(
						hierarchical,
						(firstNonempty(context.genreProfile[token.name]) ?? 0) * 0.6
					)
				}
			}
			return Math.max(
				firstNonempty(context.genreProfile[name]) ?? 0,
				hierarchical
			)
		})
		const peak = Math.max(...matches)
		const average =
			matches.reduce((sum, match) => sum + match, 0) / matches.length
		genreFit = (0.6 * peak + 0.4 * average) * 100
	}

	const vibeWeight = 0.3 + 0.4 * context.rawCoherence
	const musicWeight = 0.2
	const genreWeight = 1 - vibeWeight - musicWeight
	const musicModel =
		track.musicVector ?? getTrackMusicProfile(track.genres, track.features)
	const musicFit =
		statistics.cosineSimilarity(musicModel, context.musicProfile) * 100
	let score =
		vibeScore * vibeWeight + genreFit * genreWeight + musicFit * musicWeight
	const pop = Number(track.popularity)
	if (context.hasValidPopProfile && pop > 0) {
		const bucket = statistics.clamp(Math.floor(pop / 10), 0, 9)
		score =
			score * 0.92 +
			(firstNonempty(context.popProfile[bucket]) ?? 0) * 100 * 0.08
	}
	return Math.min(100, score * penalty)
}
