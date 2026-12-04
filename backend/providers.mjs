import { fail, json, rateLimit } from './http.mjs'
import { canonicalIsrc, writeGenres } from './genres.mjs'

async function providerFetch(url) {
	const original = new URL(url)
	let target = original
	const signal = AbortSignal.timeout(15_000)
	for (let attempt = 0; attempt < 3; attempt++) {
		const response = await fetch(target, {
			redirect: 'manual',
			signal,
		})
		if (response.status < 300 || response.status >= 400) return response
		const location = response.headers.get('Location')
		if (!location) fail(502, 'Provider redirected')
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

export async function providers(request, env, url) {
	if (url.pathname !== '/providers/deezer') fail(404, 'Unknown provider')
	if (request.method !== 'GET') fail(405, 'Method not allowed')
	await rateLimit(request, env, 'deezer', 100, 250)
	return deezer(env, url.searchParams.get('isrc'))
}
