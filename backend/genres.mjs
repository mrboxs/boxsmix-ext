import { body, fail, json, rateLimit } from './http.mjs'

const trackFields = [
	'spotify_artist_genres',
	'deezer_genres',
	'apple_music_genres',
	'release_date',
]
const spotifyId = /^[a-zA-Z0-9]{22}$/
const isrcId = /^[a-zA-Z0-9]{12}$/

export function canonicalIsrc(value) {
	return typeof value === 'string' && isrcId.test(value)
		? value.toUpperCase()
		: null
}

async function lookup(db, kind, ids, valid) {
	if (
		!Array.isArray(ids) ||
		ids.length > 500 ||
		ids.some((id) => typeof id !== 'string' || !valid.test(id))
	) {
		fail(400, 'Invalid metadata identifiers')
	}
	if (ids.length === 0) return {}
	const keys = [...new Set(kind === 'isrc' ? ids.map(canonicalIsrc) : ids)]
	const query =
		kind === 'everynoise'
			? 'SELECT artist_id AS id, genres AS data FROM everynoise'
			: 'SELECT id, data FROM genre_cache WHERE kind = ? AND verified = 1 AND'
	const statements = []
	for (let index = 0; index < keys.length; index += 90) {
		const batch = keys.slice(index, index + 90)
		const predicate = kind === 'everynoise' ? 'WHERE artist_id' : 'id'
		const sql =
			query + ' ' + predicate + ' IN (' + batch.map(() => '?').join(',') + ')'
		statements.push(
			db
				.prepare(sql)
				.bind(...(kind === 'everynoise' ? batch : [kind, ...batch]))
		)
	}
	const results = await db.batch(statements)
	const rows = Object.fromEntries(
		results.flatMap((result) =>
			result.results.map(({ id, data }) => {
				const value = JSON.parse(data)
				if (kind === 'everynoise') return [id, value]
				const allowed = [...trackFields, 'track_id', 'isrc']
				return [
					id,
					Object.fromEntries(
						allowed
							.filter((field) => field in value)
							.map((field) => [field, value[field]])
					),
				]
			})
		)
	)
	if (kind !== 'isrc') return rows
	return Object.fromEntries(
		ids.flatMap((id) => {
			const row = rows[canonicalIsrc(id)]
			return row ? [[id, row]] : []
		})
	)
}

function genres(value) {
	let tags
	try {
		tags = Array.isArray(value) ? value : JSON.parse(value)
	} catch {
		fail(400, 'Invalid genre data')
	}
	if (
		!Array.isArray(tags) ||
		tags.length > 150 ||
		tags.some((tag) => typeof tag !== 'string' || tag.length > 120)
	) {
		fail(400, 'Invalid genre data')
	}
	return [...new Set(tags)]
}

export async function writeGenres(db, tracks) {
	if (!Array.isArray(tracks) || tracks.length > 600) {
		fail(400, 'Invalid metadata batch')
	}
	const statements = []
	function upsert(kind, id, data) {
		statements.push(
			db
				.prepare(
					'INSERT INTO genre_cache (kind, id, data, verified) VALUES (?, ?, ?, 1) ' +
						'ON CONFLICT(kind, id) DO UPDATE SET verified = 1, ' +
						'data = CASE WHEN genre_cache.verified = 1 THEN json_patch(genre_cache.data, excluded.data) ELSE excluded.data END'
				)
				.bind(kind, id, JSON.stringify(data))
		)
	}
	for (const track of tracks) {
		if (!track || typeof track !== 'object') fail(400, 'Invalid track')
		const data = {}
		for (const field of trackFields) {
			const value = track[field]
			if (value == null) continue
			if (field !== 'release_date') data[field] = genres(value)
			else if (
				typeof value === 'string' &&
				/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value)
			) {
				data[field] = value
			}
		}
		if (Object.keys(data).length === 0) continue
		if (typeof track.track_id === 'string' && spotifyId.test(track.track_id)) {
			upsert('track', track.track_id, { ...data, track_id: track.track_id })
		}
		const isrc = canonicalIsrc(track.isrc)
		if (isrc) upsert('isrc', isrc, { ...data, isrc })
	}
	if (statements.length > 0) await db.batch(statements)
}

async function requireGenreWriter(request, env) {
	const token = /^Bearer (\S+)$/.exec(
		request.headers.get('Authorization') ?? ''
	)?.[1]
	if (!env.GENRE_WRITE_TOKEN || !token) {
		fail(401, 'Trusted metadata credentials required')
	}
	const encoder = new TextEncoder()
	const [expected, provided] = await Promise.all([
		crypto.subtle.digest('SHA-256', encoder.encode(env.GENRE_WRITE_TOKEN)),
		crypto.subtle.digest('SHA-256', encoder.encode(token)),
	])
	if (!crypto.subtle.timingSafeEqual(expected, provided)) {
		fail(401, 'Trusted metadata credentials required')
	}
}

async function artists(db, ids, includeEveryNoise) {
	if (!includeEveryNoise) return {}
	const tags = await lookup(db, 'everynoise', ids, spotifyId)
	return Object.fromEntries(
		Object.entries(tags).map(([id, artistGenres]) => [
			id,
			{ genres: artistGenres },
		])
	)
}

export async function metadata(request, env, path) {
	const db = env.DB
	if (request.method === 'GET' && path.startsWith('/everynoise/')) {
		const ids = path.slice('/everynoise/'.length).split(',')
		return json(await lookup(db, 'everynoise', ids, spotifyId))
	}
	if (request.method !== 'POST') fail(405, 'Method not allowed')
	if (path === '/sync/write' || path === '/genres') {
		await rateLimit(request, env, 'genre-write', 120)
		await requireGenreWriter(request, env)
	}
	const input = await body(request)
	if (!input || typeof input !== 'object') fail(400, 'Expected metadata input')
	switch (path) {
		case '/genres/read': {
			const rows = input.isrcs
				? await lookup(db, 'isrc', input.isrcs, isrcId)
				: await lookup(db, 'track', input.ids, spotifyId)
			return json(input.isrcs ? rows : withTrackUris(rows))
		}
		case '/artists/read':
			return json(await artists(db, input.ids, input.include_everynoise))
		case '/sync/read': {
			const [artistRows, isrcs, tracks] = await Promise.all([
				artists(db, input.artist_ids ?? [], input.include_everynoise),
				lookup(db, 'isrc', input.track_isrcs ?? [], isrcId),
				lookup(db, 'track', input.track_ids ?? [], spotifyId),
			])
			return json({
				artists: artistRows,
				tracks_by_isrc: isrcs,
				tracks_by_id: withTrackUris(tracks),
			})
		}
		case '/sync/write':
		case '/genres':
			await writeGenres(db, path === '/genres' ? input : (input.tracks ?? []))
			return json({ success: true })
		case '/artists':
			// EveryNoise comes from the local dataset. Clients only echo entries already read from it.
			return json({ success: true })
		default:
			fail(404, 'Unknown metadata endpoint')
	}
}

function withTrackUris(rows) {
	return Object.fromEntries(
		Object.entries(rows).map(([id, data]) => ['spotify:track:' + id, data])
	)
}
