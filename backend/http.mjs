export class HttpError extends Error {
	constructor(status, message) {
		super(message)
		this.status = status
	}
}

export function fail(status, message) {
	throw new HttpError(status, message)
}

export function json(data, status = 200) {
	return Response.json(data, { status })
}

export async function body(request, max = 512_000) {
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

export async function rateLimit(request, env, scope, perIp, global = null) {
	const window = Math.floor(Date.now() / 60_000)
	const ip = request.headers.get('CF-Connecting-IP') ?? 'local'
	const statement = (key) =>
		env.DB.prepare(
			'INSERT INTO rate_limits (key, window, count) VALUES (?, ?, 1) ' +
				'ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window = excluded.window THEN count + 1 ELSE 1 END, ' +
				'window = excluded.window WHERE excluded.window >= rate_limits.window RETURNING count'
		).bind(key, window)
	const client = await statement(scope + ':' + ip).first()
	if (!client || client.count > perIp) fail(429, 'Try again in a minute')
	if (global !== null) {
		const total = await statement(scope + ':total').first()
		if (!total || total.count > global) {
			fail(429, 'Provider quota reached. Try again in a minute.')
		}
	}
}
