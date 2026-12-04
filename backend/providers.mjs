import { body, fail, json, rateLimit } from './http.mjs'
import { canonicalIsrc, writeGenres } from './genres.mjs'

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

async function deezer(env, rawIsrc) {
	const isrc = canonicalIsrc(rawIsrc)
	if (!isrc) fail(400, 'Invalid ISRC')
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
	if (album.status === 404) return json({ isNotFound: true })
	const albumData = await album.json()
	if (albumData.error?.code === 800) {
		return json({ isNotFound: true })
	}
	if (!album.ok || albumData.error) {
		return json({ error: albumData.error }, album.ok ? 502 : album.status)
	}
	const genres = albumData.genres?.data
	if (Array.isArray(genres)) {
		const tags = genres
			.flatMap((entry) =>
				typeof entry?.name === 'string'
					? entry.name.toLowerCase().split('/')
					: []
			)
			.map((name) => name.trim())
			.filter((name) => name.length > 0 && name.length <= 120)
		if (tags.length > 0 && tags.length <= 150) {
			try {
				await writeGenres(env.DB, [{ isrc, deezer_genres: tags }])
			} catch {
				console.error('BoxsMix could not cache Deezer genres')
			}
		}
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
		typeof input.model !== 'string' ||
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
	if (!result.ok) {
		return json(
			{ error: 'Gemini provider returned ' + result.status },
			result.status
		)
	}
	const data = await result.json()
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
		case '/providers/deezer':
			await rateLimit(request, env, 'deezer', 100, 250)
			return deezer(env, params.get('isrc'))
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
			if (result.ok) return json(await result.json(), result.status)
			const data = await result.json().catch(() => ({
				error: 'Lyrics provider returned ' + result.status,
			}))
			const retryAfter = result.headers.get('Retry-After')
			return Response.json(data, {
				status: result.status,
				headers:
					retryAfter === null ? undefined : { 'Retry-After': retryAfter },
			})
		}
		default:
			fail(404, 'Unknown provider')
	}
}
