/* oxlint-disable typescript/prefer-nullish-coalescing -- Version 6 training uses truthy defaults for zero and NaN. */
import { DiagonalGaussianMixture, statistics } from '../statistics.ts'
import { describeArchetype, TASTE_ARCHETYPES } from './archetypes.ts'
import { kernelDensity } from './density.ts'
import type { WeightedPoint, WeightedValue } from './density.ts'
import type {
	ClusterDistributions,
	CorpusTrack,
	FeatureVector,
	MatchProgress,
	PmiMatrix,
	ScoreTable,
	ScoreWeights,
	TasteCluster,
	TasteFeatures,
	TrackMusicProfile,
} from './types.ts'

type TrainingTrack = CorpusTrack & { tfidf: ReadonlyMap<string, number> }
type TrackWeight = { item: TrainingTrack; weight: number }
type AudioFeature = keyof ClusterDistributions['vibe1D']

type ProfileDependencies = {
	moodDescriptors: ReadonlySet<string>
	getTrackMusicProfile: TrackMusicProfile
	fastYield: () => Promise<unknown>
}

function mostWeighted(weights: ReadonlyMap<string, number>, limit: number) {
	const ranked = Array.from(weights)
	ranked.sort((a, b) => b[1] - a[1])
	return ranked.slice(0, limit)
}

function audioValue(
	features: TasteFeatures,
	key: AudioFeature,
	fallback: number
) {
	const value = features[key]
	return value != null ? value / 100 : fallback
}

function calculateAdaptiveWeights(
	profile: ClusterDistributions,
	trackWeights: ReadonlyArray<TrackWeight>
): ScoreWeights {
	const entropies = {
		genre: statistics.getNormalizedEntropy(Object.values(profile.genreProfile)),
		musicModel: statistics.getNormalizedEntropy(profile.musicProfile),
		vibe: statistics.getNormalizedEntropy(profile.vibe1D.energy),
		archetype: statistics.getNormalizedEntropy(
			Object.values(profile.archetypes)
		),
		streamCount: statistics.getNormalizedEntropy(profile.globalPlaysHist),
		tempo: statistics.getNormalizedEntropy(profile.tempoHist),
		key: statistics.getNormalizedEntropy(profile.keyDist),
	}

	const weights: ScoreWeights = {
		genre: 35,
		musicModel: 15,
		vibe: 26,
		archetype: 7,
		streamCount: 5,
		tempo: 8,
		key: 4,
	}

	const dimensions = Object.keys(weights) as Array<keyof ScoreWeights>
	for (const key of dimensions) {
		const discrimination = statistics.clamp(
			1 - (Number(entropies[key]) || 0),
			0,
			1
		)
		weights[key] *= 0.5 + 0.5 * discrimination
	}
	weights.genre = Math.max(weights.genre, 30)

	const jointXY = new Map<string, number>()
	const margX = new Map<string, number>()
	const margY = new Map<string, number>()
	let totalW = 0

	trackWeights.forEach((tw) => {
		const f = tw.item.features
		if (f.energy == null || f.valence == null) return

		const energyTier = f.energy < 33 ? 'L' : f.energy < 66 ? 'M' : 'H'
		const valenceTier = f.valence < 33 ? 'L' : f.valence < 66 ? 'M' : 'H'
		const moodBucket = `${energyTier}${valenceTier}`

		let archId = 'none'
		let maxAff = 0
		const normF = describeArchetype(f)
		for (const arch of TASTE_ARCHETYPES) {
			const aff = arch.affinity(normF)
			if (aff > maxAff) {
				maxAff = aff
				archId = arch.id
			}
		}
		if (maxAff < 0.2) archId = 'none'

		const w = tw.weight
		totalW += w

		margX.set(moodBucket, (margX.get(moodBucket) || 0) + w)
		margY.set(archId, (margY.get(archId) || 0) + w)

		const jointKey = `${moodBucket}|${archId}`
		jointXY.set(jointKey, (jointXY.get(jointKey) || 0) + w)
	})

	let mutualInformation = 0
	if (totalW > 0) {
		jointXY.forEach((w, key) => {
			const pXY = w / totalW
			const [x, y] = key.split('|')
			const pX = margX.get(x)! / totalW
			const pY = margY.get(y)! / totalW
			if (pXY > 0 && pX > 0 && pY > 0) {
				mutualInformation += pXY * Math.log2(pXY / (pX * pY))
			}
		})
	}

	const meanEntropy = (entropies.vibe + entropies.archetype) / 2
	if (meanEntropy > 0.05) {
		const redundancy = statistics.clamp(mutualInformation / meanEntropy, 0, 1)
		weights.archetype *= 1.0 - 0.3 * redundancy
	}

	for (const k of dimensions) {
		weights[k] = Math.max(0.01, weights[k])
	}

	if (entropies.key > 0.9) {
		weights.key = 0
	}

	const sum = Object.values(weights).reduce((a, b) => a + b, 0)
	if (sum > 0) {
		for (const k of dimensions) weights[k] /= sum
	} else {
		for (const k of dimensions) weights[k] = 1 / dimensions.length
	}

	return weights
}

async function buildSingleClusterProfile(
	trackWeights: ReadonlyArray<TrackWeight>,
	{ moodDescriptors, getTrackMusicProfile, fastYield }: ProfileDependencies
): Promise<TasteCluster> {
	const cTfIdf = new Map<string, number>()
	const cMoodWeights = new Map<string, number>()
	trackWeights.forEach((tw) => {
		tw.item.tfidf.forEach((val, token) => {
			cTfIdf.set(token, (cTfIdf.get(token) || 0) + val * tw.weight)
		})
		tw.item.genres.forEach((g) => {
			if (moodDescriptors.has(g.name) && g.name !== "children's music") {
				cMoodWeights.set(
					g.name,
					(cMoodWeights.get(g.name) || 0) + (g.score ?? 0.5) * tw.weight
				)
			}
		})
	})
	const topGenres = mostWeighted(cTfIdf, 150)
	const maxVal = topGenres.length > 0 ? topGenres[0][1] : 1
	const genreProfile = Object.fromEntries(
		topGenres.map((e) => [e[0], e[1] / maxVal])
	)

	const topMoods = mostWeighted(cMoodWeights, 30)
	const maxMoodVal = topMoods.length > 0 ? topMoods[0][1] : 1
	const moodProfile = Object.fromEntries(
		topMoods.map((e) => [e[0], e[1] / maxMoodVal])
	)

	const extract = (key: AudioFeature, defaultVal: number) =>
		trackWeights.map(({ item, weight }) => ({
			val: audioValue(item.features, key, defaultVal),
			weight,
		}))
	const eData = extract('energy', 0.5)
	const vData = extract('valence', 0.5)
	const dData = extract('danceability', 0.5)
	const aData = extract('acousticness', 0.5)
	const sData = extract('speechiness', 0.1)
	const iData = extract('instrumentalness', 0.0)

	const vibe1D = {
		energy: kernelDensity.estimate1D(eData, 0.1),
		valence: kernelDensity.estimate1D(vData, 0.1),
		danceability: kernelDensity.estimate1D(dData, 0.1),
		acousticness: kernelDensity.estimate1D(aData, 0.1),
		speechiness: kernelDensity.estimate1D(sData, 0.1),
		instrumentalness: kernelDensity.estimate1D(iData, 0.1),
	}

	const extract2D = (
		k1: AudioFeature,
		def1: number,
		k2: AudioFeature,
		def2: number
	) =>
		trackWeights.map((tw) => ({
			x: audioValue(tw.item.features, k1, def1),
			y: audioValue(tw.item.features, k2, def2),
			weight: tw.weight,
		}))

	const vibe2D: Record<string, Array<Array<number>>> = {
		ev: kernelDensity.estimate2D(extract2D('energy', 0.5, 'valence', 0.5), 0.1),
		ed: kernelDensity.estimate2D(
			extract2D('energy', 0.5, 'danceability', 0.5),
			0.1
		),
		ea: kernelDensity.estimate2D(
			extract2D('energy', 0.5, 'acousticness', 0.5),
			0.1
		),
	}
	await fastYield()

	vibe2D.vd = kernelDensity.estimate2D(
		extract2D('valence', 0.5, 'danceability', 0.5),
		0.1
	)
	vibe2D.va = kernelDensity.estimate2D(
		extract2D('valence', 0.5, 'acousticness', 0.5),
		0.1
	)
	vibe2D.da = kernelDensity.estimate2D(
		extract2D('danceability', 0.5, 'acousticness', 0.5),
		0.1
	)
	await fastYield()

	vibe2D.ei = kernelDensity.estimate2D(
		extract2D('energy', 0.5, 'instrumentalness', 0.0),
		0.1
	)
	vibe2D.es = kernelDensity.estimate2D(
		extract2D('energy', 0.5, 'speechiness', 0.1),
		0.1
	)

	const teData: Array<WeightedPoint> = []
	trackWeights.forEach((tw) => {
		const t = tw.item.features.tempo
		const e =
			tw.item.features.energy != null ? tw.item.features.energy / 100 : 0.5
		if (t) {
			teData.push({
				x: statistics.clamp((t - 40) / 180, 0, 1),
				y: e,
				weight: tw.weight,
			})
			if (t / 2 >= 40) {
				teData.push({
					x: statistics.clamp((t / 2 - 40) / 180, 0, 1),
					y: e,
					weight: tw.weight * 0.3,
				})
			}
			if (t * 2 <= 220) {
				teData.push({
					x: statistics.clamp((t * 2 - 40) / 180, 0, 1),
					y: e,
					weight: tw.weight * 0.3,
				})
			}
		}
	})
	vibe2D.te = kernelDensity.estimate2D(teData, 0.11)
	await fastYield()

	const archetypes: ScoreTable = {}
	TASTE_ARCHETYPES.forEach((arch) => {
		let affinitySum = 0
		trackWeights.forEach((tw) => {
			const normF = {
				energy:
					tw.item.features.energy != null ? tw.item.features.energy / 100 : 0.5,
				valence:
					tw.item.features.valence != null
						? tw.item.features.valence / 100
						: 0.5,
				danceability:
					tw.item.features.danceability != null
						? tw.item.features.danceability / 100
						: 0.5,
				acousticness:
					tw.item.features.acousticness != null
						? tw.item.features.acousticness / 100
						: 0.5,
				speechiness:
					tw.item.features.speechiness != null
						? tw.item.features.speechiness / 100
						: 0.1,
				instrumentalness:
					tw.item.features.instrumentalness != null
						? tw.item.features.instrumentalness / 100
						: 0.0,
			}
			affinitySum += tw.weight * arch.affinity(normF)
		})
		archetypes[arch.id] = affinitySum
	})

	const archNorm = statistics.norm(Object.values(archetypes))
	if (archNorm > 0) {
		Object.keys(archetypes).forEach((k) => (archetypes[k] /= archNorm))
	}

	const tempoData: Array<WeightedValue> = []
	trackWeights.forEach((tw) => {
		const t = tw.item.features.tempo
		if (t) {
			tempoData.push({ val: t, weight: tw.weight })
			if (t / 2 >= 40) tempoData.push({ val: t / 2, weight: tw.weight * 0.3 })
			if (t * 2 <= 220) tempoData.push({ val: t * 2, weight: tw.weight * 0.3 })
		}
	})
	const tempoHist = kernelDensity.estimate1D(tempoData, 8.0, 36, 40, 220)

	const modeDist = [0, 0]
	const keyDist = Array.from({ length: 12 }, () => 0)
	trackWeights.forEach((tw) => {
		const m = tw.item.features.mode
		const k = tw.item.features.key_raw
		if (m === 0 || m === 1) modeDist[m] += tw.weight
		if (k != null && k >= 0 && k < 12) keyDist[k] += tw.weight
	})

	const logPlays = trackWeights.map((tw) => ({
		val: Math.log10((Number(tw.item.playCount) || 0) + 1),
		weight: tw.weight,
	}))
	const globalPlaysHist = kernelDensity.estimate1D(logPlays, 0.3, 40, 0, 10)

	const genrePlayMap = new Map<string, Array<number>>()
	trackWeights.forEach((tw) => {
		tw.item.genres.forEach((g) => {
			if (!genrePlayMap.has(g.name)) genrePlayMap.set(g.name, [])
			genrePlayMap.get(g.name)!.push(Number(tw.item.playCount) || 0)
		})
	})
	const genreMedians: Partial<ScoreTable> = {}
	genrePlayMap.forEach((plays, gName) => {
		if (plays.length === 0) {
			genreMedians[gName] = 0
		} else {
			plays.sort((a, b) => a - b)
			genreMedians[gName] = plays[Math.floor(plays.length / 2)]
		}
	})

	const zScores = trackWeights.map((tw) => {
		let sumMedian = 0
		let c = 0
		for (const { name } of tw.item.genres) {
			const median = genreMedians[name]
			if (median !== undefined) {
				sumMedian += Math.log10(median + 1)
				c++
			}
		}
		const expectedLog = c > 0 ? sumMedian / c : 5.0
		const actualLog = Math.log10((Number(tw.item.playCount) || 0) + 1)
		const z = (actualLog - expectedLog) / 1.5
		return { val: z, weight: tw.weight }
	})
	const relativePlaysHist = kernelDensity.estimate1D(
		zScores,
		0.3,
		30,
		-3.0,
		3.0
	)

	const featureMeans = { e: 0, v: 0, d: 0, a: 0, s: 0, i: 0 }
	const featureVars: FeatureVector = { e: 0, v: 0, d: 0, a: 0, s: 0, i: 0 }

	trackWeights.forEach((tw) => {
		featureMeans.e +=
			(tw.item.features.energy != null ? tw.item.features.energy / 100 : 0.5) *
			tw.weight
		featureMeans.v +=
			(tw.item.features.valence != null
				? tw.item.features.valence / 100
				: 0.5) * tw.weight
		featureMeans.d +=
			(tw.item.features.danceability != null
				? tw.item.features.danceability / 100
				: 0.5) * tw.weight
		featureMeans.a +=
			(tw.item.features.acousticness != null
				? tw.item.features.acousticness / 100
				: 0.5) * tw.weight
		featureMeans.s +=
			(tw.item.features.speechiness != null
				? tw.item.features.speechiness / 100
				: 0.1) * tw.weight
		featureMeans.i +=
			(tw.item.features.instrumentalness != null
				? tw.item.features.instrumentalness / 100
				: 0.0) * tw.weight
	})

	trackWeights.forEach((tw) => {
		const diffE =
			(tw.item.features.energy != null ? tw.item.features.energy / 100 : 0.5) -
			featureMeans.e
		const diffV =
			(tw.item.features.valence != null
				? tw.item.features.valence / 100
				: 0.5) - featureMeans.v
		const diffD =
			(tw.item.features.danceability != null
				? tw.item.features.danceability / 100
				: 0.5) - featureMeans.d
		const diffA =
			(tw.item.features.acousticness != null
				? tw.item.features.acousticness / 100
				: 0.5) - featureMeans.a
		const diffS =
			(tw.item.features.speechiness != null
				? tw.item.features.speechiness / 100
				: 0.1) - featureMeans.s
		const diffI =
			(tw.item.features.instrumentalness != null
				? tw.item.features.instrumentalness / 100
				: 0.0) - featureMeans.i

		featureVars.e += diffE * diffE * tw.weight
		featureVars.v += diffV * diffV * tw.weight
		featureVars.d += diffD * diffD * tw.weight
		featureVars.a += diffA * diffA * tw.weight
		featureVars.s += diffS * diffS * tw.weight
		featureVars.i += diffI * diffI * tw.weight
	})

	for (const key of Object.keys(featureVars) as Array<keyof FeatureVector>) {
		featureVars[key] = Math.max(0.0225, featureVars[key])
	}

	const musicProfileSum = [0, 0, 0, 0, 0]
	trackWeights.forEach((tw) => {
		const mVec = getTrackMusicProfile(tw.item.genres, tw.item.features)
		for (let j = 0; j < 5; j++) musicProfileSum[j] += mVec[j] * tw.weight
	})
	const musicProfile = statistics.normalize(musicProfileSum)

	const labelGenreCandidates = topGenres.filter(
		(g) => !moodDescriptors.has(g[0])
	)
	const chosenLabelTokens = (
		labelGenreCandidates.length > 0 ? labelGenreCandidates : topGenres
	).slice(0, 3)
	let topLabelTokens = chosenLabelTokens
		.map((g) => g[0].replace(/\b\w/g, (l) => l.toUpperCase()))
		.join(' / ')
	if (!topLabelTokens) topLabelTokens = 'Mixed Vibe'
	const archetypeRank = Object.entries(archetypes)
	archetypeRank.sort((a, b) => b[1] - a[1])
	const topArchetype = archetypeRank[0]
	const labelArchetype =
		topArchetype[1] > 0.1
			? topArchetype[0]
					.replace('_', ' ')
					.replace(/\b\w/g, (l) => l.toUpperCase())
			: 'Balanced'
	const clusterLabel = `${topLabelTokens} — ${labelArchetype}`

	const profile = {
		label: clusterLabel,
		genreProfile,
		moodProfile,
		vibe1D,
		vibe2D,
		archetypes,
		tempoHist,
		modeDist,
		keyDist,
		globalPlaysHist,
		relativePlaysHist,
		genreMedians,
		featureMeans,
		featureVars,
		musicProfile,
	}

	return {
		...profile,
		adaptiveWeights: calculateAdaptiveWeights(profile, trackWeights),
	}
}

export async function buildTasteProfileClusters(
	tracks: ReadonlyArray<CorpusTrack>,
	updateProgress: MatchProgress,
	dependencies: ProfileDependencies
) {
	const { moodDescriptors, fastYield } = dependencies
	const corpus = tracks.map((item) => ({
		...item,
		tfidf: new Map<string, number>(),
	}))
	const df = new Map<string, number>()
	const docCount = corpus.length
	const safeDocCount = Math.max(docCount + 1, 10)

	corpus.forEach((item) => {
		item.genres.forEach((g) => {
			df.set(g.name, (df.get(g.name) || 0) + 1)
		})
	})

	const idf = new Map<string, number>()
	df.forEach((count, token) => {
		idf.set(token, Math.log10(safeDocCount / count))
	})

	corpus.forEach((item) => {
		item.genres.forEach((g) => {
			if (!moodDescriptors.has(g.name)) {
				item.tfidf.set(g.name, Math.sqrt(g.score || 0.85) * idf.get(g.name)!)
			}
		})
	})

	let totalTfIdfCount = 0
	corpus.forEach((item) => {
		totalTfIdfCount += item.tfidf.size
	})
	if (totalTfIdfCount === 0) {
		corpus.forEach((item) => {
			item.genres.forEach((g) => {
				item.tfidf.set(g.name, Math.sqrt(g.score || 0.85) * idf.get(g.name)!)
			})
		})
	}

	updateProgress('Mapping...')
	const coOccur = new Map<string, Map<string, number>>()
	const tokenProb = new Map<string, number>()

	corpus.forEach((item) => {
		const confMap = new Map(item.genres.map((g) => [g.name, g.score] as const))
		const tokens = Array.from(item.tfidf.keys())
		tokens.forEach((tA) => {
			const confA = confMap.get(tA) || 0.85
			tokenProb.set(tA, (tokenProb.get(tA) || 0) + item.weight * confA)
			if (!coOccur.has(tA)) coOccur.set(tA, new Map())
			const mapA = coOccur.get(tA)!
			tokens.forEach((tB) => {
				const confB = confMap.get(tB) || 0.85
				mapA.set(tB, (mapA.get(tB) || 0) + item.weight * Math.min(confA, confB))
			})
		})
	})

	const pmiMatrixObj: PmiMatrix = {}
	coOccur.forEach((mapA, tA) => {
		let hasEntries = false
		const row: ScoreTable = {}
		for (const [tB, joint] of mapA) {
			const pA = tokenProb.get(tA)!
			const pB = tokenProb.get(tB)!
			const pmi = statistics.pmi(joint, pA, pB)
			if (pmi > 0.05) {
				row[tB] = Number.parseFloat(pmi.toFixed(3))
				hasEntries = true
			}
		}
		if (hasEntries) pmiMatrixObj[tA] = row
	})

	const globalTfIdf = new Map<string, number>()
	corpus.forEach((item) => {
		item.tfidf.forEach((val, token) => {
			globalTfIdf.set(token, (globalTfIdf.get(token) || 0) + val * item.weight)
		})
	})
	const topTokens = mostWeighted(globalTfIdf, 15).map((e) => e[0])

	updateProgress('Clustering...')
	await fastYield()

	const dataVectors = corpus.map((item) => {
		let maxItemTfIdf = 0
		topTokens.forEach((t) => {
			const v = item.tfidf.get(t) || 0
			if (v > maxItemTfIdf) maxItemTfIdf = v
		})
		const vec = topTokens.map((t) => {
			if (!item.tfidf.has(t)) return 0.0
			return maxItemTfIdf > 0
				? 0.35 + 0.65 * (item.tfidf.get(t)! / maxItemTfIdf)
				: 1.0
		})
		vec.push(item.features.energy != null ? item.features.energy / 100 : 0.5)
		vec.push(item.features.valence != null ? item.features.valence / 100 : 0.5)
		vec.push(
			item.features.danceability != null
				? item.features.danceability / 100
				: 0.5
		)
		vec.push(
			item.features.acousticness != null
				? item.features.acousticness / 100
				: 0.5
		)

		const safePlayCount = Number(item.playCount) || 0
		vec.push(Math.log10(safePlayCount + 1) / 10.0)
		vec.push((item.features.tempo || 120) / 220.0)
		return vec
	})

	const nCorpus = Math.max(1, corpus.length)
	const clusterSampleWeights = corpus.map((item) =>
		statistics.clamp(
			Math.sqrt((item.weight || 1 / nCorpus) * nCorpus),
			0.5,
			2.5
		)
	)

	const pcaResult = statistics.pca(dataVectors, 0.85, 10, clusterSampleWeights)
	const projected = pcaResult.projected

	let bestGMM: Pick<DiagonalGaussianMixture, 'k' | 'predict'> | null = null
	let bestBIC = Infinity

	if (corpus.length < 5 || projected[0].length === 0) {
		bestGMM = { k: 1, predict: () => [1.0] }
	} else {
		const minK = corpus.length >= 300 ? 3 : 1
		const maxK = Math.min(7, Math.max(minK, Math.floor(corpus.length / 25)))
		for (let k = minK; k <= maxK; k++) {
			const gmm = new DiagonalGaussianMixture(k)
			if (gmm.fit(projected, clusterSampleWeights)) {
				if (gmm.bic < bestBIC) {
					bestBIC = gmm.bic
					bestGMM = gmm
				}
			}
			await fastYield()
		}
		if (!bestGMM) {
			const fallbackGmm = new DiagonalGaussianMixture(minK)
			if (fallbackGmm.fit(projected, clusterSampleWeights)) {
				bestGMM = fallbackGmm
			} else bestGMM = { k: 1, predict: () => [1.0] }
		}
	}

	updateProgress('Profiles...')
	await fastYield()
	const clusters = []
	for (let c = 0; c < bestGMM.k; c++) {
		let clusterWeight = 0
		const trackWeights = corpus.map((item, i) => {
			const resps = bestGMM.predict(projected[i])
			const w = item.weight * resps[c]
			clusterWeight += w
			return { item, weight: w }
		})

		if (clusterWeight <= 0.0001) continue
		if (clusterWeight < 0.05 && bestGMM.k > 1) continue

		trackWeights.forEach((tw) => (tw.weight /= clusterWeight))

		const profile = await buildSingleClusterProfile(trackWeights, dependencies)
		profile.mass = clusterWeight
		profile.trackCount = Math.round(clusterWeight * corpus.length)
		clusters.push(profile)
		await fastYield()
	}

	return { clusters, pmiMatrix: pmiMatrixObj }
}
