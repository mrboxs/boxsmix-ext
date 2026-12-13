type Vector = ReadonlyArray<number>
type Matrix = ReadonlyArray<Vector>
type Projection = {
	projected: Array<Array<number>>
	components: Array<Array<number>>
	mu: Array<number>
}

export const statistics = {
	dot: (a: Vector, b: Vector): number =>
		a.reduce((sum, val, i) => sum + val * b[i], 0),
	norm: (a: Vector): number =>
		Math.sqrt(a.reduce((sum, val) => sum + val * val, 0)),
	normalize: (vec: Vector): Array<number> => {
		const n = statistics.norm(vec)
		return n === 0 ? vec.map(() => 0) : vec.map((v) => v / n)
	},
	mean: (data: Matrix, weights: Vector | null = null): Array<number> => {
		if (data.length === 0) return []
		const d = data[0].length
		const n = data.length
		const mu = Array.from({ length: d }, () => 0)
		let wSum = 0
		for (let i = 0; i < n; i++) {
			const w = weights ? weights[i] : 1
			wSum += w
			for (let j = 0; j < d; j++) mu[j] += data[i][j] * w
		}
		return wSum > 0 ? mu.map((x) => x / wSum) : mu
	},
	covariance: (
		centeredData: Matrix,
		weights: Vector | null = null
	): Array<Array<number>> => {
		const n = centeredData.length
		const d = centeredData[0].length
		const cov = Array.from({ length: d }, () =>
			Array.from({ length: d }, () => 0)
		)
		let wSum = 0
		for (let i = 0; i < n; i++) wSum += weights ? weights[i] : 1
		const denom = Math.max(1e-9, wSum > 1 ? wSum - 1 : wSum)
		for (let i = 0; i < n; i++) {
			const w = (weights ? weights[i] : 1) / denom
			for (let r = 0; r < d; r++) {
				for (let c = 0; c < d; c++) {
					cov[r][c] += centeredData[i][r] * centeredData[i][c] * w
				}
			}
		}
		return cov
	},
	powerIteration: (matrix: Matrix, iters = 100): Array<number> => {
		const n = matrix.length
		let vec = statistics.normalize(
			Array.from({ length: n }, (_, i) => 1 / Math.sqrt(i + 1))
		)
		for (let i = 0; i < iters; i++) {
			const nextVec = Array.from({ length: n }, () => 0)
			for (let r = 0; r < n; r++) {
				for (let c = 0; c < n; c++) {
					nextVec[r] += matrix[r][c] * vec[c]
				}
			}
			vec = statistics.normalize(nextVec)
		}
		return vec
	},
	pca: (
		data: Matrix | null | undefined,
		targetVariance = 0.85,
		maxDims = 10,
		weights: Vector | null = null
	): Projection => {
		if (!data || data.length === 0) {
			return { projected: [], components: [], mu: [] }
		}
		const d = data[0].length
		const n = data.length
		const maxComponents = Math.min(n - 1, d, maxDims)
		if (maxComponents <= 0) {
			return {
				projected: data.map(() => []),
				components: [],
				mu: Array.from({ length: d }, () => 0),
			}
		}

		const mu = statistics.mean(data, weights)
		const centered = data.map((v) => v.map((x, i) => x - mu[i]))
		let matrix = statistics.covariance(centered, weights)

		const totalVar = matrix.reduce((sum, row, i) => sum + row[i], 0)
		if (totalVar <= 1e-10) {
			return {
				projected: data.map(() => [0]),
				components: [Array.from({ length: d }, () => 1 / Math.sqrt(d))],
				mu,
			}
		}

		const components: Array<Array<number>> = []
		let explainedVar = 0

		for (let i = 0; i < maxComponents; i++) {
			const vec = statistics.powerIteration(matrix)
			components.push(vec)
			const lambda = statistics.dot(
				vec,
				matrix.map((row) => statistics.dot(row, vec))
			)
			explainedVar += lambda
			matrix = matrix.map((row, r) =>
				row.map((val, c) => val - lambda * vec[r] * vec[c])
			)
			if (explainedVar / totalVar >= targetVariance) break
		}

		const projected = centered.map((v) =>
			components.map((c) => statistics.dot(v, c))
		)
		return { projected, components, mu }
	},
	pmi: (jointProb: number, probA: number, probB: number) => {
		if (jointProb <= 0 || probA <= 0 || probB <= 0) return 0
		return Math.max(0, Math.log2(jointProb / (probA * probB)))
	},
	getNormalizedEntropy: (distribution: Vector | null | undefined) => {
		if (!distribution || distribution.length < 2) return 0
		const sum = distribution.reduce((a, b) => a + b, 0)
		if (sum === 0) return 0
		let entropy = 0
		for (const p of distribution) {
			const prob = p / sum
			if (prob > 0) entropy -= prob * Math.log2(prob)
		}
		return entropy / Math.log2(distribution.length)
	},
	cosineSimilarity: (vecA: Vector, vecB: Vector) => {
		const dotProduct = statistics.dot(vecA, vecB)
		const normA = statistics.norm(vecA)
		const normB = statistics.norm(vecB)
		if (normA === 0 || normB === 0) return 0
		return dotProduct / (normA * normB)
	},
	clamp: (val: number, min: number, max: number) =>
		Math.min(Math.max(val, min), max),
}

export class DiagonalGaussianMixture {
	declare k: number
	declare maxIters: number
	declare tol: number
	declare bic: number
	declare means: Array<Array<number>>
	declare vars: Array<Array<number>>
	declare weights: Array<number>
	constructor(k: number, maxIters = 50, tol = 1e-4) {
		this.k = k
		this.maxIters = maxIters
		this.tol = tol
		this.bic = Infinity
	}
	fit(
		data: ReadonlyArray<ReadonlyArray<number>>,
		weights: ArrayLike<number> | null = null
	) {
		const n = data.length
		if (n === 0) return false
		const d = data[0].length
		if (n < this.k) this.k = 1

		let normW: Float64Array | null = null
		if (weights?.length === n) {
			let wSum = 0
			for (let i = 0; i < n; i++) wSum += weights[i]
			if (wSum > 0) {
				const scale = n / wSum
				normW = new Float64Array(n)
				for (let i = 0; i < n; i++) normW[i] = weights[i] * scale
			}
		}

		this.means = []
		this.vars = []
		this.weights = Array.from({ length: this.k }, () => 1 / this.k)

		const sortedIndices = Array.from({ length: n }, (_, i) => i)
		sortedIndices.sort((a, b) => data[a][0] - data[b][0])
		for (let i = 0; i < this.k; i++) {
			const sliceStart = Math.floor((i * n) / this.k)
			const sliceEnd = Math.max(
				sliceStart + 1,
				Math.floor(((i + 1) * n) / this.k)
			)
			const mean = Array.from({ length: d }, () => 0)
			let sliceWSum = 0
			for (let s = sliceStart; s < sliceEnd; s++) {
				const idx = sortedIndices[s]
				const w = normW ? normW[idx] : 1
				sliceWSum += w
				for (let dim = 0; dim < d; dim++) mean[dim] += data[idx][dim] * w
			}
			if (sliceWSum > 0) {
				for (let dim = 0; dim < d; dim++) mean[dim] /= sliceWSum
			} else {
				const qIdx = sortedIndices[Math.floor(((i + 0.5) * n) / this.k)]
				for (let dim = 0; dim < d; dim++) mean[dim] = data[qIdx][dim]
			}
			if (
				i > 0 &&
				this.means.some((m) =>
					m.every((v, idx) => Math.abs(v - mean[idx]) < 1e-4)
				)
			) {
				mean[0] += i * 0.01
			}
			this.means.push(mean)
			this.vars.push(Array.from({ length: d }, () => 0.05))
		}

		let logLikelihood = -Infinity
		const resps = Array.from({ length: n }, () => new Float64Array(this.k))
		const logWeights = new Float64Array(this.k)
		const invTwoVars = Array.from({ length: this.k }, () => new Float64Array(d))
		const logVarConsts = Array.from(
			{ length: this.k },
			() => new Float64Array(d)
		)

		for (let iter = 0; iter < this.maxIters; iter++) {
			for (let j = 0; j < this.k; j++) {
				logWeights[j] = Math.log(this.weights[j] + 1e-10)
				for (let dim = 0; dim < d; dim++) {
					const var_ = this.vars[j][dim] + 1e-6
					invTwoVars[j][dim] = 1 / (2 * var_)
					logVarConsts[j][dim] = -0.5 * Math.log(2 * Math.PI * var_)
				}
			}

			let iterLL = 0
			for (let i = 0; i < n; i++) {
				const row = resps[i]
				const dataI = data[i]
				let maxLogP = -Infinity
				for (let j = 0; j < this.k; j++) {
					let logP = logWeights[j]
					const meanJ = this.means[j]
					const invVarJ = invTwoVars[j]
					const logConstJ = logVarConsts[j]
					for (let dim = 0; dim < d; dim++) {
						const diff = dataI[dim] - meanJ[dim]
						logP += logConstJ[dim] - diff * diff * invVarJ[dim]
					}
					row[j] = logP
					if (logP > maxLogP) maxLogP = logP
				}
				let sumP = 0
				for (let j = 0; j < this.k; j++) {
					row[j] = Math.exp(row[j] - maxLogP)
					sumP += row[j]
				}
				const wI = normW ? normW[i] : 1
				iterLL += wI * (maxLogP + Math.log(sumP + 1e-10))

				if (sumP === 0) {
					for (let j = 0; j < this.k; j++) row[j] = 1 / this.k
				} else {
					const invSum = 1 / sumP
					for (let j = 0; j < this.k; j++) row[j] *= invSum
				}
			}

			if (Math.abs(iterLL - logLikelihood) < this.tol) break
			logLikelihood = iterLL

			const Nk = Array.from({ length: this.k }, () => 1e-10)
			for (let i = 0; i < n; i++) {
				const row = resps[i]
				const wI = normW ? normW[i] : 1
				for (let j = 0; j < this.k; j++) Nk[j] += row[j] * wI
			}

			for (let j = 0; j < this.k; j++) {
				this.weights[j] = Nk[j] / n
				const invNk = 1 / Nk[j]
				for (let dim = 0; dim < d; dim++) {
					let sumMu = 0
					for (let i = 0; i < n; i++) {
						const wI = normW ? normW[i] : 1
						sumMu += resps[i][j] * wI * data[i][dim]
					}
					this.means[j][dim] = sumMu * invNk

					let sumVar = 0
					for (let i = 0; i < n; i++) {
						const wI = normW ? normW[i] : 1
						const diff = data[i][dim] - this.means[j][dim]
						sumVar += resps[i][j] * wI * diff * diff
					}
					this.vars[j][dim] = Math.max(1e-6, sumVar * invNk)
				}
			}
		}

		const numParams = this.k * d + this.k * d + (this.k - 1)
		this.bic = -2 * logLikelihood + numParams * Math.log(n)
		return true
	}

	predict(vector: Vector) {
		const d = vector.length
		const resps = []
		let maxLogP = -Infinity
		for (let j = 0; j < this.k; j++) {
			let logP = Math.log(this.weights[j] + 1e-10)
			for (let dim = 0; dim < d; dim++) {
				const diff = vector[dim] - this.means[j][dim]
				const var_ = this.vars[j][dim] + 1e-6
				logP += -0.5 * Math.log(2 * Math.PI * var_) - (diff * diff) / (2 * var_)
			}
			resps.push(logP)
			if (logP > maxLogP) maxLogP = logP
		}
		let sumP = 0
		for (let j = 0; j < this.k; j++) {
			resps[j] = Math.exp(resps[j] - maxLogP)
			sumP += resps[j]
		}
		if (sumP === 0) {
			return Array.from({ length: this.k }, () => 1 / this.k)
		}
		return resps.map((p) => p / sumP)
	}
}
