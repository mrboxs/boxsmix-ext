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
