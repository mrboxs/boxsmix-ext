/* oxlint-disable typescript/prefer-nullish-coalescing -- Taste scoring uses truthy defaults for zero and NaN. */
import { statistics } from '../statistics.ts'
import { describeArchetype, TASTE_ARCHETYPES } from './archetypes.ts'
import { getDensityScore1D, getDensityScore2D } from './density.ts'
import { getHierarchicalTokens } from './genres.ts'
import { genreName, genreScore as genreScoreFor } from './types.ts'
import type {
	PmiMatrix,
	ScoreWeights,
	TasteCluster,
	TasteFeatures,
	TasteGenre,
	TasteTrack,
	TrackMusicProfile,
} from './types.ts'

type GenreScoring = {
	moodDescriptors: ReadonlySet<string>
	normalizeGenre: (name: string) => string
}
export type TasteScoring = GenreScoring & {
	getTrackMusicProfile: TrackMusicProfile
}
type Features = TasteFeatures | null | undefined

function scoreGenres(
	track: TasteTrack,
	cluster: TasteCluster,
	pmiMatrix: PmiMatrix | null | undefined,
	{ moodDescriptors, normalizeGenre }: GenreScoring
) {
	const moodProfile = cluster.moodProfile
	let genreScore = 40,
		genreConf = 0.45,
		noveltyContrib = 0
	const candidateMusicalGenres: Array<TasteGenre> = []
	const candidateMoodGenres: Array<TasteGenre> = []
	;(track.genres || []).forEach((g) => {
		const name = (genreName(g) || '').toLowerCase().trim()
		if (!name || name === "children's music") return
		if (
			moodDescriptors.has(name) ||
			moodDescriptors.has(normalizeGenre(name))
		) {
			candidateMoodGenres.push(g)
		} else {
			candidateMusicalGenres.push(g)
		}
	})

	let moodMatchScore = null
	if (
		candidateMoodGenres.length > 0 &&
		moodProfile &&
		Object.keys(moodProfile).length > 0
	) {
		const moodMatches = candidateMoodGenres.map((g) => {
			const mName = normalizeGenre(genreName(g) || '')
			const mWeight = moodProfile[mName] || 0
			const mConf = genreScoreFor(g, 0.6)
			return (
				mWeight *
				(mConf >= 0.35 ? 1.0 : statistics.clamp(mConf / 0.35, 0.4, 1.0))
			)
		})
		moodMatches.sort((a, b) => b - a)
		const mTop1 = moodMatches[0]
		const mTop2 = moodMatches.length > 1 ? moodMatches[1] : mTop1
		moodMatchScore = (0.75 * mTop1 + 0.25 * mTop2) * 100
	}

	if (candidateMusicalGenres.length > 0) {
		const sortedByScore = candidateMusicalGenres
		sortedByScore.sort((a, b) => genreScoreFor(b, 0.5) - genreScoreFor(a, 0.5))
		const primaryScore = genreScoreFor(sortedByScore[0], 1)
		const threshold = Math.min(primaryScore, Math.max(0.08, primaryScore * 0.2))
		const gatedGenres = sortedByScore.filter(
			(g) => genreScoreFor(g, 0.5) >= threshold
		)
		const plateauFloor = Math.min(0.38, primaryScore * 0.45)

		const rootMatches: Array<number> = []
		gatedGenres.forEach((g) => {
			const rawName = genreName(g) || ''
			const gName = normalizeGenre(rawName)
			const gScore = genreScoreFor(g, 0.5)
			const confMultiplier =
				gScore >= 0.38 || gScore / primaryScore >= 0.45
					? 1.0
					: statistics.clamp(gScore / Math.max(0.08, plateauFloor), 0.35, 1.0)

			const directWeight =
				cluster.genreProfile[gName] || cluster.genreProfile[rawName] || 0
			const isKnown = directWeight > 0

			let subMatch = 0
			const hierTokens = getHierarchicalTokens(gName)
			hierTokens.forEach((ht) => {
				if (ht.name !== gName) {
					const sw = cluster.genreProfile[ht.name] || 0
					subMatch = Math.max(subMatch, sw * 0.6)
				}
			})

			let pmiMatch = 0
			let maxPmiForGenre = 0
			const pmiMap = pmiMatrix?.[gName]
			if (pmiMap) {
				Object.entries(pmiMap).forEach(([U, pmiVal]) => {
					const uWeight = cluster.genreProfile[U] || 0
					if (uWeight > 0) {
						pmiMatch = Math.max(
							pmiMatch,
							uWeight * Math.min(0.4, pmiVal * 0.12)
						)
						if (!isKnown) maxPmiForGenre = Math.max(maxPmiForGenre, pmiVal)
					}
				})
			}

			if (!isKnown && maxPmiForGenre > 0) {
				noveltyContrib += Math.min(2.0, maxPmiForGenre * 0.3) * confMultiplier
			}
			rootMatches.push(
				Math.max(directWeight, subMatch, pmiMatch) * confMultiplier
			)
		})

		if (rootMatches.length > 0) {
			rootMatches.sort((a, b) => b - a)
			const top1 = rootMatches[0]
			const top2 = rootMatches.length > 1 ? rootMatches[1] : top1
			let musicalScore = (0.75 * top1 + 0.25 * top2) * 100
			if (moodMatchScore !== null) {
				musicalScore = statistics.clamp(
					musicalScore * 0.92 + moodMatchScore * 0.14,
					Math.max(0, musicalScore - 4),
					100
				)
			}
			genreScore = musicalScore
			genreConf = 1.0
		}
	} else if (moodMatchScore !== null) {
		genreScore = statistics.clamp(35 + 0.45 * moodMatchScore, 35, 80)
		genreConf = 0.65
	}
	return {
		genreScore,
		genreConf,
		noveltyContrib,
		needsSonicAnchor:
			candidateMusicalGenres.length === 0 && moodMatchScore === null,
	}
}

function scorePartialVibe(
	f: TasteFeatures,
	marginals: TasteCluster['vibe1D'],
	joints: TasteCluster['vibe2D'] | null | undefined
) {
	let sum = 0
	let count = 0
	for (const feature of [
		'energy',
		'valence',
		'danceability',
		'acousticness',
	] as const) {
		const value = f[feature]
		if (value != null) {
			sum += getDensityScore1D(marginals[feature], value / 100, 0, 1)
			count++
		}
	}
	const marginal = count > 0 ? sum / count : 0
	const energyAndDanceability = joints?.ed
	if (f.energy != null && f.danceability != null && energyAndDanceability) {
		const joint = getDensityScore2D(
			energyAndDanceability,
			f.energy / 100,
			f.danceability / 100,
			0,
			1
		)
		return 0.65 * marginal + 0.35 * joint
	}
	return marginal
}

function scoreVibe(f: Features, cluster: TasteCluster) {
	let vibeScore = 50,
		vibeConf = 0.0
	let hardGateMultiplier = 1.0
	if (
		f?.energy != null &&
		f.valence != null &&
		f.danceability != null &&
		f.acousticness != null
	) {
		const e = f.energy / 100,
			v = f.valence / 100,
			d = f.danceability / 100,
			a = f.acousticness / 100,
			s = f.speechiness != null ? f.speechiness / 100 : 0.1,
			i = f.instrumentalness != null ? f.instrumentalness / 100 : 0.0

		if (cluster.featureMeans.i > 0.8 && s > 0.15) {
			hardGateMultiplier *= Math.exp(-(s - 0.15) * 8)
		} else if (cluster.featureMeans.s > 0.4 && i > 0.5) {
			hardGateMultiplier *= Math.exp(-(i - 0.5) * 6)
		}

		const getGaussianDistance = (val: number, mean: number, variance: number) =>
			Math.exp(-Math.pow(val - mean, 2) / (2 * variance)) * 100

		const distE = getGaussianDistance(
			e,
			cluster.featureMeans.e,
			cluster.featureVars.e
		)
		const distV = getGaussianDistance(
			v,
			cluster.featureMeans.v,
			cluster.featureVars.v
		)
		const distD = getGaussianDistance(
			d,
			cluster.featureMeans.d,
			cluster.featureVars.d
		)
		const distA = getGaussianDistance(
			a,
			cluster.featureMeans.a,
			cluster.featureVars.a
		)
		const distS = getGaussianDistance(
			s,
			cluster.featureMeans.s,
			cluster.featureVars.s
		)
		const distI = getGaussianDistance(
			i,
			cluster.featureMeans.i,
			cluster.featureVars.i
		)

		const mE =
			0.75 * getDensityScore1D(cluster.vibe1D.energy, e, 0, 1) + 0.25 * distE
		const mV =
			0.75 * getDensityScore1D(cluster.vibe1D.valence, v, 0, 1) + 0.25 * distV
		const mD =
			0.75 * getDensityScore1D(cluster.vibe1D.danceability, d, 0, 1) +
			0.25 * distD
		const mA =
			0.75 * getDensityScore1D(cluster.vibe1D.acousticness, a, 0, 1) +
			0.25 * distA
		const mS =
			0.75 * getDensityScore1D(cluster.vibe1D.speechiness, s, 0, 1) +
			0.25 * distS
		const mI =
			0.75 * getDensityScore1D(cluster.vibe1D.instrumentalness, i, 0, 1) +
			0.25 * distI
		const marginalScore =
			(1.2 * mE + 1.0 * mV + 1.2 * mD + 1.1 * mA + 1.0 * mS + 0.8 * mI) / 6.3

		const jEV = getDensityScore2D(cluster.vibe2D.ev, e, v, 0, 1)
		const jED = getDensityScore2D(cluster.vibe2D.ed, e, d, 0, 1)
		const jEA = getDensityScore2D(cluster.vibe2D.ea, e, a, 0, 1)
		const jVD = getDensityScore2D(cluster.vibe2D.vd, v, d, 0, 1)
		const jVA = getDensityScore2D(cluster.vibe2D.va, v, a, 0, 1)
		const jDA = getDensityScore2D(cluster.vibe2D.da, d, a, 0, 1)
		const jEI = getDensityScore2D(cluster.vibe2D.ei, e, i, 0, 1)
		const jES = getDensityScore2D(cluster.vibe2D.es, e, s, 0, 1)

		const jointScore =
			(jEV * 1.2 +
				jEA * 1.1 +
				jVA * 1.0 +
				jEI * 0.8 +
				jES * 0.9 +
				jED * 1.2 +
				jVD * 1.1 +
				jDA * 1.0) /
			8.3
		vibeScore = 0.6 * marginalScore + 0.4 * jointScore
		vibeConf = 1.0
	} else if (f?.energy != null || f?.valence != null) {
		vibeConf = 0.6
		vibeScore = scorePartialVibe(f, cluster.vibe1D, cluster.vibe2D)
	}
	return { vibeScore, vibeConf, hardGateMultiplier }
}

function scoreArchetypes(f: Features, cluster: TasteCluster, vibeConf: number) {
	let archScore = 50,
		archConf = 0.0
	if (f && vibeConf >= 1) {
		const normF = describeArchetype(f)
		const trackArchVec = TASTE_ARCHETYPES.map((arch) => arch.affinity(normF))
		const profileArchVec = TASTE_ARCHETYPES.map(
			(arch) => cluster.archetypes[arch.id] || 0
		)

		const normA = statistics.norm(trackArchVec)
		if (normA >= 0.25) {
			const rawCos = statistics.cosineSimilarity(trackArchVec, profileArchVec)
			archScore = Math.pow(rawCos, 2) * 100
			archConf = vibeConf
		} else {
			archScore = 50
			archConf = 0.0
		}
	}
	return { archScore, archConf }
}

function scorePlayCount(track: TasteTrack, cluster: TasteCluster) {
	let streamScore = 50,
		streamConf = 0.0
	if (Number(track.playCount) > 0) {
		const safePlayCount = Number(track.playCount) || 0
		const logPc = Math.log10(safePlayCount + 1)
		const globalScore = getDensityScore1D(cluster.globalPlaysHist, logPc, 0, 10)

		let expectedLog = 5.0
		let matchCount = 0
		if (track.genres) {
			let sumMedians = 0
			for (const genre of track.genres) {
				const median = cluster.genreMedians[genreName(genre)]
				if (median !== undefined) {
					sumMedians += Math.log10(median + 1)
					matchCount++
				}
			}
			if (matchCount > 0) expectedLog = sumMedians / matchCount
		}

		const zScore = (logPc - expectedLog) / 1.5
		let relativeScore = getDensityScore1D(
			cluster.relativePlaysHist,
			zScore,
			-3.0,
			3.0
		)
		if (zScore > 0) {
			relativeScore = Math.max(relativeScore, Math.min(100, 75 + zScore * 12.5))
		}
		let adjustedGlobal = globalScore
		if (logPc >= 7.0) {
			adjustedGlobal = Math.max(
				globalScore,
				Math.min(100, 75 + (logPc - 7.0) * 10)
			)
		}
		const rawStreamScore = 0.6 * adjustedGlobal + 0.4 * relativeScore
		streamScore =
			safePlayCount > 1000 ? Math.max(50, rawStreamScore) : rawStreamScore
		streamConf = 1.0
	}
	return { streamScore, streamConf }
}

function scoreTempo(f: Features, cluster: TasteCluster) {
	let tempoScore = 50,
		tempoConf = 0.0
	if (f?.tempo) {
		const t = f.tempo
		const normT = statistics.clamp((t - 40) / 180, 0, 1)
		const normTh = statistics.clamp((t / 2 - 40) / 180, 0, 1)
		const normTd = statistics.clamp((t * 2 - 40) / 180, 0, 1)
		const e = f.energy != null ? f.energy / 100 : 0.5

		const s1 = getDensityScore1D(cluster.tempoHist, t, 40, 220)
		const s2 =
			t / 2 >= 40 ? getDensityScore1D(cluster.tempoHist, t / 2, 40, 220) : 0
		const s3 =
			t * 2 <= 220 ? getDensityScore1D(cluster.tempoHist, t * 2, 40, 220) : 0
		const kde1D = Math.max(s1, s2, s3)

		const te1 = getDensityScore2D(cluster.vibe2D.te, normT, e, 0, 1)
		const te2 =
			t / 2 >= 40 ? getDensityScore2D(cluster.vibe2D.te, normTh, e, 0, 1) : 0
		const te3 =
			t * 2 <= 220 ? getDensityScore2D(cluster.vibe2D.te, normTd, e, 0, 1) : 0
		const kde2D = Math.max(te1, te2, te3)

		tempoScore = 0.4 * kde1D + 0.6 * kde2D
		tempoConf = 1.0
	}
	return { tempoScore, tempoConf }
}

function scoreKey(f: Features, cluster: TasteCluster) {
	let keyScore = 50,
		keyConf = 0.0
	if (
		f &&
		f.key_raw !== -1 &&
		f.mode !== -1 &&
		cluster.adaptiveWeights.key > 0
	) {
		const tKey = Number(f.key_raw),
			tMode = f.mode ?? NaN
		const compatMatrix = [
			1.0, 0.6, 0.6, 0.2, 0.2, 0.85, 0.2, 0.85, 0.2, 0.2, 0.6, 0.6,
		]
		let harmonicSum = 0
		const totalKeyWeight = cluster.keyDist.reduce((a, b) => a + b, 0) || 1e-9
		for (let k = 0; k < 12; k++) {
			const diff = Math.min(Math.abs(tKey - k), 12 - Math.abs(tKey - k))
			harmonicSum +=
				(cluster.keyDist[k] / totalKeyWeight) * (compatMatrix[diff] || 0.2)
		}
		const modePeak = Math.max(...cluster.modeDist, 1e-9)
		const modeFactor = cluster.modeDist[tMode] / modePeak
		keyScore = statistics.clamp(
			harmonicSum * 100 * (0.7 + 0.3 * modeFactor),
			0,
			100
		)
		keyConf = 1.0
	}
	return { keyScore, keyConf }
}

export function scoreTrackAgainstCluster(
	track: TasteTrack,
	cluster: TasteCluster,
	pmiMatrix: PmiMatrix | null | undefined,
	scoring: TasteScoring
) {
	const { getTrackMusicProfile } = scoring
	const f = track.features
	const genre = scoreGenres(track, cluster, pmiMatrix, scoring)
	let { genreScore, genreConf } = genre
	const { vibeScore, vibeConf, hardGateMultiplier } = scoreVibe(f, cluster)
	const { archScore, archConf } = scoreArchetypes(f, cluster, vibeConf)
	const { streamScore, streamConf } = scorePlayCount(track, cluster)
	const { tempoScore, tempoConf } = scoreTempo(f, cluster)
	const { keyScore, keyConf } = scoreKey(f, cluster)
	const hasMusicData = Boolean(track.genres?.length) || f?.energy != null
	const mVec =
		track.musicVector || getTrackMusicProfile(track.genres, track.features)
	const musicModelScore =
		statistics.cosineSimilarity(mVec, cluster.musicProfile) * 100
	const musicModelConf = hasMusicData ? 1.0 : 0.0

	if (genre.needsSonicAnchor) {
		const sonicAnchor =
			vibeConf > 0 ? 0.6 * vibeScore + 0.4 * musicModelScore : musicModelScore
		genreScore = statistics.clamp(0.55 * sonicAnchor, 35, 65)
		genreConf = 0.45
	}

	const scores = {
		genre: statistics.clamp(genreScore, 0, 100),
		musicModel: statistics.clamp(musicModelScore, 0, 100),
		vibe: statistics.clamp(vibeScore, 0, 100),
		archetype: statistics.clamp(archScore, 0, 100),
		streamCount: statistics.clamp(streamScore, 0, 100),
		tempo: statistics.clamp(tempoScore, 0, 100),
		key: statistics.clamp(keyScore, 0, 100),
	}
	const confs = {
		genre: genreConf,
		musicModel: musicModelConf,
		vibe: vibeConf,
		archetype: archConf,
		streamCount: streamConf,
		tempo: tempoConf,
		key: keyConf,
	}

	let rawSum = 0,
		weightSum = 0
	for (const dim of Object.keys(cluster.adaptiveWeights) as Array<
		keyof ScoreWeights
	>) {
		const effectiveWeight = cluster.adaptiveWeights[dim] * confs[dim]
		if (effectiveWeight > 0) {
			rawSum += scores[dim] * effectiveWeight
			weightSum += effectiveWeight
		}
	}

	const meanScore = weightSum > 0 ? rawSum / weightSum : 50.0
	return {
		rawScore: meanScore,
		penalty: hardGateMultiplier,
		noveltyContrib: genre.noveltyContrib,
	}
}
