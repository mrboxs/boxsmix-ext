import * as Effect from 'effect/Effect'
import { attempt, browserDelay } from './effects.ts'
import { hasPlaylistAPI, readSpicetify } from '../spotify/host.ts'
import type { BoxsmixHost } from '../spotify/host.ts'

declare global {
	interface Window {
		__BOXSMIX_LIBRARY_ACTIVE__?: boolean
	}
}

const waitForSpicetify = Effect.gen(function* () {
	for (;;) {
		const host = readSpicetify()
		if (!(host?.React && host.ReactDOM && host.GraphQL && host.Platform)) {
			yield* browserDelay(10)
			continue
		}
		if (
			typeof host.Player?.addEventListener === 'function' &&
			hasPlaylistAPI(host)
		) {
			return host
		}
		yield* browserDelay(50)
	}
})

export function startBoxsmix(runBoxsmix: (host: BoxsmixHost) => Promise<void>) {
	if (window.__BOXSMIX_LIBRARY_ACTIVE__) return
	window.__BOXSMIX_LIBRARY_ACTIVE__ = true
	Effect.runFork(
		waitForSpicetify.pipe(
			Effect.flatMap((host) => attempt(() => runBoxsmix(host))),
			Effect.catch((error) =>
				Effect.sync(() => {
					console.error('[BoxsMix] Initialization failed:', error.cause)
				})
			)
		)
	)
}
