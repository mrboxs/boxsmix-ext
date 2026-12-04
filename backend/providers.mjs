import { body, fail, json, rateLimit } from './http.mjs'

const lastfmMethods = new Set([
	'artist.getcorrection',
	'artist.getinfo',
	'artist.getsimilar',
	'artist.gettopalbums',
	'artist.gettoptags',
	'artist.gettoptracks',
	'artist.search',
	'track.getcorrection',
	'track.getinfo',
	'track.getsimilar',
	'track.gettoptags',
	'user.getlovedtracks',
	'user.getrecenttracks',
	'user.gettoptracks',
	'user.gettrackscrobbles',
	'user.getweeklytrackchart',
])

async function providerFetch(url, options = {}) {
	const original = new URL(url)
	let target = original
	const signal = AbortSignal.timeout(15_000)
	for (let attempt = 0; attempt < 3; attempt++) {
		const response = await fetch(target, {
			...options,
			redirect: 'manual',
			signal,
		})
		if (response.status < 300 || response.status >= 400) return response
		const location = response.headers.get('Location')
		if (!location || options.method) fail(502, 'Provider redirected')
		target = new URL(location, target)
		if (target.origin !== original.origin) {
			fail(502, 'Provider redirected outside its origin')
		}
		await response.body?.cancel()
	}
	return fail(502, 'Too many provider redirects')
}

async function lastfm(env, params) {
	if (!env.LASTFM_API_KEY) fail(503, 'Last.fm is not configured')
	if (!lastfmMethods.has(params.get('method')?.toLowerCase())) {
		fail(400, 'Unknown Last.fm method')
	}
	params.set('api_key', env.LASTFM_API_KEY)
	params.set('format', 'json')
	const result = await providerFetch(
		'https://ws.audioscrobbler.com/2.0/?' + params,
		{
			headers: {
				'User-Agent': 'BoxsMix (https://github.com/mrboxs/boxsmix-ext)',
			},
		}
	)
	const response = await result.json()
	if (response.error === 29) return json(response, 429)
	return json(response, result.status)
}

function segment(params, key) {
	const value = params.get(key)
	if (!value || value.length > 400 || value === '.' || value === '..') {
		fail(400, 'Invalid ' + key)
	}
	return encodeURIComponent(value)
}

async function lastfmPage(env, params) {
	const type = params.get('type')
	if (type === 'trend') {
		const response = await lastfm(
			env,
			new URLSearchParams({
				method: 'track.getInfo',
				artist: params.get('artist')?.replace(/%2B/gi, '+') ?? '',
				track: params.get('track')?.replace(/%2B/gi, '+') ?? '',
				autocorrect: params.has('noredirect') ? '0' : '1',
			})
		)
		if (!response.ok) return response
		const { track } = await response.json()
		return json(
			track
				? {
						listeners: Number(track.listeners),
						playcount: Number(track.playcount),
					}
				: {}
		)
	}
	let path
	if (type === 'obsessions' || type === 'neighbours') {
		path = '/user/' + segment(params, 'user') + '/' + type
	} else {
		path =
			'/music/' +
			segment(params, 'artist') +
			'/_/' +
			segment(params, 'track') +
			'/+shoutbox'
	}
	const page = new URL('https://www.last.fm' + path)
	for (const key of ['page', 'sort']) {
		if (params.has(key)) page.searchParams.set(key, params.get(key))
	}
	const response = await providerFetch(page)
	const html = await response.text()
	if (/<title>\s*Client Challenge\s*<\/title>/i.test(html)) {
		fail(503, 'Last.fm did not serve the public page')
	}
	return new Response(html, {
		status: response.status,
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	})
}

async function deezer(isrc) {
	if (!/^[A-Z0-9]{12}$/i.test(isrc ?? '')) fail(400, 'Invalid ISRC')
	const track = await providerFetch('https://api.deezer.com/track/isrc:' + isrc)
	if (track.status === 404) return json({ isNotFound: true })
	const data = await track.json()
	if (data.error?.code === 800) return json({ isNotFound: true })
	if (!track.ok || data.error) {
		return json({ error: data.error }, track.ok ? 502 : track.status)
	}

	const albumId = data.album?.id
	if (!Number.isSafeInteger(albumId) || albumId <= 0) return json({ data: {} })
	const album = await providerFetch('https://api.deezer.com/album/' + albumId)
	const albumData = await album.json()
	if (album.status === 404 || albumData.error?.code === 800) {
		return json({ isNotFound: true })
	}
	if (!album.ok || albumData.error) {
		return json({ error: albumData.error }, album.ok ? 502 : album.status)
	}
	return json({ data: { genres: albumData.genres } })
}

async function gemini(request, env) {
	if (!env.GEMINI_API_KEY) {
		fail(
			503,
			'Gemini is not configured. Add your own API key in BoxsMix settings.'
		)
	}
	const input = await body(request, 1_000_000)
	if (
		!input ||
		!/^gemini-(?:flash(?:-lite)?-latest|3\.[78]-flash)$/.test(input.model) ||
		typeof input.contents !== 'string' ||
		input.contents.length === 0
	) {
		fail(400, 'Invalid Gemini request')
	}
	await rateLimit(request, env, 'gemini', 4, 12)
	const result = await providerFetch(
		'https://generativelanguage.googleapis.com/v1beta/models/' +
			input.model +
			':generateContent',
		{
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'x-goog-api-key': env.GEMINI_API_KEY,
			},
			body: JSON.stringify({
				contents: [{ parts: [{ text: input.contents }] }],
				generationConfig: { maxOutputTokens: 4096 },
			}),
		}
	)
	const data = await result.json()
	if (!result.ok) {
		return json(
			{ error: 'Gemini provider returned ' + result.status },
			result.status
		)
	}
	const text = (data.candidates?.[0]?.content?.parts ?? [])
		.filter((part) => !part.thought)
		.map((part) => part.text ?? '')
		.join('')
	return json({ text, promptFeedback: data.promptFeedback })
}

export async function providers(request, env, url) {
	if (url.pathname === '/providers/gemini' && request.method === 'POST') {
		return gemini(request, env)
	}
	if (request.method !== 'GET') fail(405, 'Method not allowed')

	const params = url.searchParams
	switch (url.pathname) {
		case '/providers/lastfm':
			await rateLimit(request, env, 'lastfm', 90, 180)
			return lastfm(env, params)
		case '/providers/lastfm-page':
			await rateLimit(request, env, 'lastfm-page', 20, 100)
			return lastfmPage(env, params)
		case '/providers/deezer':
			await rateLimit(request, env, 'deezer', 100, 250)
			return deezer(params.get('isrc'))
		case '/providers/lyrics': {
			await rateLimit(request, env, 'lyrics', 80, 200)
			const lyricsUrl = new URL('https://lrclib.net/api/get')
			for (const key of [
				'track_name',
				'artist_name',
				'album_name',
				'duration',
			]) {
				const value = params.get(key)
				if (!value || value.length > 400) fail(400, 'Invalid lyrics lookup')
				lyricsUrl.searchParams.set(key, value)
			}
			const result = await providerFetch(lyricsUrl)
			return json(await result.json(), result.status)
		}
		default:
			fail(404, 'Unknown provider')
	}
}
