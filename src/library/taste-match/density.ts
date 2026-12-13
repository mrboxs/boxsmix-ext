import { statistics } from '../statistics.ts'
export type WeightedValue = { val: number; weight: number }
export type WeightedPoint = { x: number; y: number; weight: number }

function gaussianKernel(value: number) {
	return Math.exp(-0.5 * value * value) / Math.sqrt(2 * Math.PI)
}

export const kernelDensity = {
	estimate1D: (
		dataWeights: ReadonlyArray<WeightedValue>,
		bandwidth: number,
		bins = 20,
		minVal = 0,
		maxVal = 1
	) => {
		const densities = Array.from({ length: bins }, () => 0)
		const range = maxVal - minVal
		for (let b = 0; b < bins; b++) {
			const x = minVal + ((b + 0.5) / bins) * range
			let density = 0
			let sumWeight = 0
			for (const item of dataWeights) {
				const v = item.val
				const u = (x - v) / bandwidth
				const uLeft = (x - (2 * minVal - v)) / bandwidth
				const uRight = (x - (2 * maxVal - v)) / bandwidth
				density +=
					item.weight *
					(gaussianKernel(u) + gaussianKernel(uLeft) + gaussianKernel(uRight))
				sumWeight += item.weight
			}
			densities[b] = sumWeight > 0 ? density / (sumWeight * bandwidth) : 0
		}
		return densities
	},
	estimate2D: (
		dataWeights: ReadonlyArray<WeightedPoint>,
		bandwidth: number,
		bins = 20,
		minVal = 0,
		maxVal = 1
	) => {
		const grid = Array.from({ length: bins }, () =>
			Array.from({ length: bins }, () => 0)
		)
		const n = dataWeights.length
		if (n === 0) return grid
		const range = maxVal - minVal
		let sumWeight = 0
		for (let i = 0; i < n; i++) sumWeight += dataWeights[i].weight
		if (sumWeight <= 0) return grid
		const normFactor = 1 / (sumWeight * bandwidth * bandwidth)

		const kYTable = Array.from({ length: bins }, (_, by) => {
			const y = minVal + ((by + 0.5) / bins) * range
			const arr = new Float64Array(n)
			for (let i = 0; i < n; i++) {
				const vy = dataWeights[i].y
				const uy = (y - vy) / bandwidth
				const uyL = (y - (2 * minVal - vy)) / bandwidth
				const uyR = (y - (2 * maxVal - vy)) / bandwidth
				arr[i] = gaussianKernel(uy) + gaussianKernel(uyL) + gaussianKernel(uyR)
			}
			return arr
		})

		const kXBuf = new Float64Array(n)
		for (let bx = 0; bx < bins; bx++) {
			const x = minVal + ((bx + 0.5) / bins) * range
			for (let i = 0; i < n; i++) {
				const vx = dataWeights[i].x
				const ux = (x - vx) / bandwidth
				const uxL = (x - (2 * minVal - vx)) / bandwidth
				const uxR = (x - (2 * maxVal - vx)) / bandwidth
				kXBuf[i] =
					(gaussianKernel(ux) + gaussianKernel(uxL) + gaussianKernel(uxR)) *
					dataWeights[i].weight
			}
			for (let by = 0; by < bins; by++) {
				const kY = kYTable[by]
				let density = 0
				for (let i = 0; i < n; i++) density += kXBuf[i] * kY[i]
				grid[bx][by] = density * normFactor
			}
		}
		return grid
	},
}

export function getDensityScore1D(
	hist: ReadonlyArray<number>,
	val: number | null | undefined,
	min: number,
	max: number
) {
	if (val == null || Number.isNaN(Number(val))) return 0
	const bins = hist.length
	const peak = Math.max(...hist, 1e-9)
	let idx = Math.floor(((val - min) / (max - min)) * bins)
	idx = statistics.clamp(idx, 0, bins - 1)
	return ((hist[idx] + 1e-3 * peak) / (peak * 1.001)) * 100
}

export function getDensityScore2D(
	grid: ReadonlyArray<ReadonlyArray<number>>,
	vx: number | null | undefined,
	vy: number | null | undefined,
	min: number,
	max: number
) {
	if (vx == null || vy == null || Number.isNaN(vx) || Number.isNaN(vy)) return 0
	const bins = grid.length
	let maxVal = 1e-9
	for (let i = 0; i < bins; i++) {
		for (let j = 0; j < bins; j++) maxVal = Math.max(maxVal, grid[i][j])
	}
	let ix = Math.floor(((vx - min) / (max - min)) * bins)
	let iy = Math.floor(((vy - min) / (max - min)) * bins)
	ix = statistics.clamp(ix, 0, bins - 1)
	iy = statistics.clamp(iy, 0, bins - 1)
	return ((grid[ix][iy] + 1e-3 * maxVal) / (maxVal * 1.001)) * 100
}
