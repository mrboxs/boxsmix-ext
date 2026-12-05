import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import type { BackendEnv } from './bindings.ts'

export class HttpError extends Error {
	readonly status: number

	constructor(status: number, message: string) {
		super(message)
		this.status = status
	}
}

export function fail(status: number, message: string): never {
	throw new HttpError(status, message)
}

export function attempt<A>(run: () => PromiseLike<A>) {
	return Effect.tryPromise({
		try: run,
		catch: (error) =>
			error instanceof HttpError ? error : new Cause.UnknownError(error),
	})
}

export function json(data: unknown, status = 200) {
	return Response.json(data, { status })
}

export async function body(request: Request, max = 512_000): Promise<unknown> {
	if (Number(request.headers.get('Content-Length')) > max) {
		fail(413, 'Request too large')
	}
	if (!request.body) fail(400, 'JSON body required')
	const reader = request.body.getReader()
	const decoder = new TextDecoder()
	let length = 0
	let text = ''
	for (;;) {
		const { done, value } = await reader.read()
		if (done) break
		length += value.length
		if (length > max) {
			await reader.cancel()
			fail(413, 'Request too large')
		}
		text += decoder.decode(value, { stream: true })
	}
	try {
		return JSON.parse(text + decoder.decode())
	} catch {
		return fail(400, 'Invalid JSON')
	}
}

export async function rateLimit(
	request: Request,
	env: BackendEnv,
	scope: string,
	perIp: number,
	global: number | null = null
) {
	const ip = request.headers.get('CF-Connecting-IP') ?? 'local'
	const increment = (key: string) =>
		env.DB.prepare(
			'INSERT INTO rate_limits (key, window, count) VALUES (?, unixepoch() / 60, 1) ' +
				'ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window >= excluded.window THEN count + 1 ELSE 1 END, ' +
				'window = MAX(window, excluded.window) RETURNING count'
		)
			.bind(key)
			.first<{ count: number }>()
	const client = await increment(scope + ':' + ip)
	if (client === null) throw new Error('Missing rate limit count')
	if (client.count > perIp) fail(429, 'Try again in a minute')
	if (global !== null) {
		const total = await increment(scope + ':total')
		if (total === null) throw new Error('Missing rate limit count')
		if (total.count > global) {
			fail(429, 'Provider quota reached. Try again in a minute.')
		}
	}
}
