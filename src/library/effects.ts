import * as Cause from 'effect/Cause'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'

class MetadataTimeout extends Data.TaggedError('MetadataTimeout')<{
	message: string
}> {}

export const attempt = Effect.tryPromise

export function runBrowser<A, E>(program: Effect.Effect<A, E>) {
	return Effect.runPromise(program).catch((error: unknown) => {
		// The existing Spotify branches inspect native rejection values.
		// oxlint-disable-next-line typescript/prefer-promise-reject-errors
		return Promise.reject(Cause.isUnknownError(error) ? error.cause : error)
	})
}

export const request = (input: RequestInfo | URL, options?: RequestInit) =>
	runBrowser(attempt(() => fetch(input, options)))

export const browserDelay = (ms: number) =>
	Effect.callback<void>((resume) => {
		// Keep browser timer semantics even for a zero-delay yield.
		const timer = setTimeout(() => resume(Effect.void), ms)
		return Effect.sync(() => clearTimeout(timer))
	})

export const wait = (ms: number) => Effect.runPromise(browserDelay(ms))

export const fastYield = () =>
	new Promise<MessageEvent>((resolve) => {
		const channel = new MessageChannel()
		channel.port1.onmessage = resolve
		channel.port2.postMessage(null)
	})

export function fetchMetadataWithTimeout<Query, Result>(
	client: { fetch(query: Query): PromiseLike<Result> },
	query: Query,
	timeoutMs = 20_000
) {
	return runBrowser(
		attempt(() => client.fetch(query)).pipe(
			Effect.timeoutOrElse({
				duration: timeoutMs,
				orElse: () =>
					Effect.fail(
						new MetadataTimeout({ message: 'Esperanto metadata fetch timeout' })
					),
			})
		)
	)
}

export function startBoxsmixScheduler(
	dedicated: () => Promise<void>,
	dynamic: () => Promise<void>,
	intervalMs: number
) {
	let running = false
	const cycle = Effect.gen(function* () {
		yield* attempt(dedicated)
		yield* browserDelay(2000)
		yield* attempt(dynamic)
	}).pipe(
		Effect.catch((error) =>
			Effect.sync(() => {
				console.error('[BoxsMix] Scheduler error:', error.cause)
			})
		),
		Effect.ensuring(
			Effect.sync(() => {
				running = false
			})
		)
	)
	const run = () => {
		if (running) return
		running = true
		Effect.runFork(cycle)
	}
	run()
	setInterval(run, intervalMs)
}
