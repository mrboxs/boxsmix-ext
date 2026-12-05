import { isArray } from 'effect/Array'
import * as Effect from 'effect/Effect'
import { isObject } from 'effect/Predicate'
import type { BackendEnv } from './bindings.ts'
import { canonicalIsrc, writeGenres } from './genres.ts'
import { attempt, fail, HttpError, json, rateLimit } from './http.ts'

async function providerFetch(url: string) {
	const original = new URL(url)
	let target = original
	const signal = AbortSignal.timeout(15_000)
	for (let redirects = 0; redirects < 3; redirects++) {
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

async function readProviderJson(response: Response) {
	const payload: unknown = await response.json()
	if (!isObject(payload)) throw new Error('Invalid Deezer response')
	return payload
}

export function providers(request: Request, env: BackendEnv, url: URL) {
	return Effect.gen(function* () {
		if (url.pathname !== '/providers/deezer') {
			return yield* Effect.fail(new HttpError(404, 'Unknown provider'))
		}
		if (request.method !== 'GET') {
			return yield* Effect.fail(new HttpError(405, 'Method not allowed'))
		}
		yield* attempt(() => rateLimit(request, env, 'deezer', 100, 250))
		const isrc = canonicalIsrc(url.searchParams.get('isrc'))
		if (!isrc) return yield* Effect.fail(new HttpError(400, 'Invalid ISRC'))

		const track = yield* attempt(() =>
			providerFetch('https://api.deezer.com/track/isrc:' + isrc)
		)
		if (track.status === 404) return json({ isNotFound: true })
		const data = yield* attempt(() => readProviderJson(track))
		if (isObject(data.error) && data.error.code === 800) {
			return json({ isNotFound: true })
		}
		if (!track.ok || data.error) {
			return json({ error: data.error }, track.ok ? 502 : track.status)
		}

		const albumId = isObject(data.album) ? data.album.id : undefined
		if (
			typeof albumId !== 'number' ||
			!Number.isSafeInteger(albumId) ||
			albumId <= 0
		) {
			return json({ data: {} })
		}
		const album = yield* attempt(() =>
			providerFetch('https://api.deezer.com/album/' + albumId)
		)
		if (album.status === 404) return json({ isNotFound: true })
		const albumData = yield* attempt(() => readProviderJson(album))
		if (isObject(albumData.error) && albumData.error.code === 800) {
			return json({ isNotFound: true })
		}
		if (!album.ok || albumData.error) {
			return json({ error: albumData.error }, album.ok ? 502 : album.status)
		}
		const genres = isObject(albumData.genres)
			? albumData.genres.data
			: undefined
		if (isArray(genres)) {
			const tags = genres
				.flatMap((entry) =>
					isObject(entry) && typeof entry.name === 'string'
						? entry.name.toLowerCase().split('/')
						: []
				)
				.map((name) => name.trim())
				.filter((name) => name.length > 0 && name.length <= 120)
			if (tags.length > 0 && tags.length <= 150) {
				yield* attempt(() =>
					writeGenres(env.DB, [{ isrc, deezer_genres: tags }])
				).pipe(
					Effect.catch(() =>
						Effect.sync(() =>
							console.error('BoxsMix could not cache Deezer genres')
						)
					)
				)
			}
		}
		return json({ data: { genres: albumData.genres } })
	})
}
