import * as Effect from 'effect/Effect'
import { attempt, browserDelay, runBrowser } from './effects.ts'

export type ProgressCallback = (percent: number) => void

export function processBatchesWithDelay<Track, Result>(
	tracks: ReadonlyArray<Track>,
	batchSize = 200,
	delayMs = 1000,
	updateProgress: ProgressCallback = () => undefined,
	processTrack: (track: Track) => Promise<Result | null>,
	totalProgressSteps = 1
) {
	return runBrowser(
		Effect.gen(function* () {
			const results: Array<Result> = []
			for (let i = 0; i < tracks.length; i += batchSize) {
				const batch = tracks.slice(i, i + batchSize)
				const batchResults = yield* attempt(() =>
					Promise.all(batch.map((track) => processTrack(track)))
				)
				for (const result of batchResults) {
					if (result !== null) results.push(result)
				}
				updateProgress(
					Math.round(
						(((i + batch.length) / tracks.length) * 100) / totalProgressSteps
					)
				)
				if (i + batchSize < tracks.length) yield* browserDelay(delayMs)
			}
			return results
		})
	)
}

export function processBatchWithRateLimit<Item, Result>(
	items: ReadonlyArray<Item>,
	batchSize: number,
	delayMs: number,
	processItem: (item: Item) => Promise<Result | null>
) {
	return runBrowser(
		Effect.gen(function* () {
			const results: Array<Result> = []
			for (let i = 0; i < items.length; i += batchSize) {
				const batch = items.slice(i, i + batchSize)
				const batchResults = yield* Effect.forEach(
					batch,
					(item) =>
						attempt(() => processItem(item)).pipe(
							Effect.catch((error) =>
								Effect.sync(() => {
									console.warn(
										`Error processing item in batch: ${(error.cause as Error).message}`
									)
									return null
								})
							)
						),
					{ concurrency: 'unbounded' }
				)
				for (const result of batchResults) {
					if (result !== null) results.push(result)
				}
				if (i + batchSize < items.length) yield* browserDelay(delayMs)
			}
			return results
		})
	)
}
