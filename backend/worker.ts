import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import type { BackendEnv } from './bindings.ts'
import { retryAttachmentCleanup } from './chat/attachments.ts'
import { chat } from './chat/index.ts'
import { metadata } from './genres.ts'
import { attempt, HttpError, json, rateLimit } from './http.ts'
import { providers } from './providers.ts'
import { updates } from './updates.ts'

function route(request: Request, env: BackendEnv) {
	return Effect.gen(function* () {
		const url = new URL(request.url)
		if (request.method === 'OPTIONS') return new Response(null, { status: 204 })
		if (request.method === 'GET' && url.pathname === '/health') {
			return json({ service: 'boxsmix-api' })
		}
		if (
			url.pathname === '/updates/latest' ||
			url.pathname === '/updates/history'
		) {
			if (request.method !== 'GET') {
				return json({ error: 'Method not allowed' }, 405)
			}
			const feed = url.pathname === '/updates/latest' ? 'latest' : 'history'
			return yield* attempt(() => updates(env.DB, feed))
		}
		if (url.pathname.startsWith('/chat/')) {
			return yield* attempt(() => chat(request, env, url))
		}
		if (url.pathname.startsWith('/metadata/')) {
			const path = url.pathname.slice('/metadata'.length)
			return yield* metadata(request, env, path)
		}
		if (url.pathname.startsWith('/providers/')) {
			return yield* providers(request, env, url)
		}
		if (request.method === 'GET' && url.pathname === '/stats/counts') {
			const { results } = yield* attempt(() =>
				env.DB.prepare('SELECT key, count FROM sort_counts').all<{
					key: string
					count: number
				}>()
			)
			return json(
				Object.fromEntries(results.map((row) => [row.key, row.count]))
			)
		}
		if (request.method === 'POST' && url.pathname === '/stats/increment') {
			const key = url.searchParams.get('key') ?? ''
			if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(key)) {
				return yield* Effect.fail(new HttpError(400, 'Invalid counter'))
			}
			yield* attempt(() => rateLimit(request, env, 'stats', 30, 1000))
			yield* attempt(() =>
				env.DB.prepare(
					'INSERT INTO sort_counts (key, count) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET count = count + 1'
				)
					.bind(key)
					.run()
			)
			return json({ success: true })
		}
		return yield* Effect.fail(new HttpError(404, 'Not found'))
	})
}

export default {
	async fetch(request: Request, env: BackendEnv) {
		const response = await Effect.runPromise(
			route(request, env).pipe(
				Effect.catchCause((cause) =>
					Effect.sync(() => {
						const failure = Cause.squash(cause)
						if (failure instanceof HttpError) {
							return json({ error: failure.message }, failure.status)
						}
						const error = Cause.isUnknownError(failure)
							? failure.cause
							: failure
						console.error(
							'BoxsMix API request failed',
							error instanceof Error ? error.name : 'UnknownError'
						)
						return json({ error: 'Service unavailable' }, 502)
					})
				)
			)
		)

		const headers = new Headers(response.headers)
		headers.set('Access-Control-Allow-Origin', '*')
		headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
		headers.set(
			'Access-Control-Allow-Headers',
			'Content-Type, Authorization, If-None-Match'
		)
		headers.set(
			'Access-Control-Expose-Headers',
			'ETag, Retry-After, X-Boxsmix-Stale'
		)
		if (response.status === 429 && !headers.has('Retry-After')) {
			headers.set('Retry-After', '60')
		}
		headers.set('X-Content-Type-Options', 'nosniff')
		headers.set('Cache-Control', 'no-store')
		return new Response(response.body, { status: response.status, headers })
	},
	scheduled(_event: unknown, env: BackendEnv) {
		return Effect.runPromise(
			Effect.all(
				[
					attempt(() =>
						env.DB.prepare(
							'DELETE FROM rate_limits WHERE window < unixepoch() / 60 - 120'
						).run()
					),
					attempt(() => retryAttachmentCleanup(env)),
				],
				{ concurrency: 2, discard: true }
			)
		)
	},
}
