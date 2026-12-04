import { chat, retryAttachmentCleanup } from './chat.mjs'
import { metadata } from './genres.mjs'
import { fail, HttpError, json, rateLimit } from './http.mjs'
import { providers } from './providers.mjs'

async function route(request, env, url) {
	if (request.method === 'OPTIONS') return new Response(null, { status: 204 })
	if (request.method === 'GET' && url.pathname === '/health') {
		return json({ service: 'boxsmix-api' })
	}
	if (url.pathname.startsWith('/chat/')) return chat(request, env, url)
	if (url.pathname.startsWith('/metadata/')) {
		return metadata(request, env, url.pathname.slice('/metadata'.length))
	}
	if (url.pathname.startsWith('/providers/')) {
		return providers(request, env, url)
	}
	if (request.method === 'GET' && url.pathname === '/stats/counts') {
		const { results } = await env.DB.prepare(
			'SELECT key, count FROM sort_counts'
		).all()
		return json(Object.fromEntries(results.map((row) => [row.key, row.count])))
	}
	if (request.method === 'POST' && url.pathname === '/stats/increment') {
		const key = url.searchParams.get('key')
		if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(key ?? '')) {
			fail(400, 'Invalid counter')
		}
		await rateLimit(request, env, 'stats', 30, 1000)
		await env.DB.prepare(
			'INSERT INTO sort_counts (key, count) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET count = count + 1'
		)
			.bind(key)
			.run()
		return json({ success: true })
	}
	fail(404, 'Not found')
}

export default {
	async fetch(request, env) {
		let response
		try {
			response = await route(request, env, new URL(request.url))
		} catch (error) {
			if (error instanceof HttpError) {
				response = json({ error: error.message }, error.status)
			} else {
				console.error('BoxsMix API request failed', error.name)
				response = json({ error: 'Service unavailable' }, 502)
			}
		}

		const headers = new Headers(response.headers)
		headers.set('Access-Control-Allow-Origin', '*')
		headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
		headers.set(
			'Access-Control-Allow-Headers',
			'Content-Type, Authorization, If-None-Match'
		)
		headers.set('Access-Control-Expose-Headers', 'ETag, Retry-After')
		if (response.status === 429 && !headers.has('Retry-After')) {
			headers.set('Retry-After', '60')
		}
		headers.set('X-Content-Type-Options', 'nosniff')
		headers.set('Cache-Control', 'no-store')
		return new Response(response.body, { status: response.status, headers })
	},
	async scheduled(_event, env) {
		await Promise.all([
			env.DB.prepare(
				'DELETE FROM rate_limits WHERE window < unixepoch() / 60 - 120'
			).run(),
			retryAttachmentCleanup(env),
		])
	},
}
