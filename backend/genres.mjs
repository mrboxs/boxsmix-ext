import { body, fail, json, rateLimit } from './http.mjs'

const trackFields = [
	'spotify_artist_genres',
	'lastfm_track_genres',
	'lastfm_artist_genres',
	'deezer_genres',
	'apple_music_genres',
	'release_date',
]
const spotifyId = /^[a-zA-Z0-9]{22}$/
const isrcId = /^[a-zA-Z0-9]{12}$/

async function lookup(db, kind, ids, valid) {
	if (
		!Array.isArray(ids) ||
		ids.length > 500 ||
		ids.some((id) => typeof id !== 'string' || !valid.test(id))
	) {
		fail(400, 'Invalid metadata identifiers')
	}
	if (ids.length === 0) return {}
	const query =
		kind === 'everynoise'
			? 'SELECT artist_id AS id, genres AS data FROM everynoise'
			: 'SELECT id, data FROM genre_cache WHERE kind = ? AND'
	const statements = []
	for (let index = 0; index < ids.length; index += 90) {
		const batch = ids.slice(index, index + 90)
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
	return Object.fromEntries(
		results.flatMap((result) =>
			result.results.map(({ id, data }) => [id, JSON.parse(data)])
		)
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

async function write(db, tracks, lastfm) {
	if (
		!Array.isArray(tracks) ||
		!Array.isArray(lastfm) ||
		tracks.length + lastfm.length > 600
	) {
		fail(400, 'Invalid metadata batch')
	}
	const statements = []
	function upsert(kind, id, data) {
		if (Object.keys(data).length === 0) return
		statements.push(
			db
				.prepare(
					'INSERT INTO genre_cache (kind, id, data) VALUES (?, ?, ?) ' +
						'ON CONFLICT(kind, id) DO UPDATE SET data = json_patch(genre_cache.data, excluded.data)'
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
			else if (/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value)) data[field] = value
		}
		if (spotifyId.test(track.track_id)) {
			upsert('track', track.track_id, { ...data, track_id: track.track_id })
		}
		if (isrcId.test(track.isrc)) {
			upsert('isrc', track.isrc, { ...data, isrc: track.isrc })
		}
	}
	for (const artist of lastfm) {
		if (!artist || !spotifyId.test(artist.artist_id)) {
			fail(400, 'Invalid artist')
		}
		upsert('artist', artist.artist_id, { lastfm_genres: genres(artist.genres) })
	}
	if (statements.length > 0) await db.batch(statements)
}

async function artists(db, ids, includeEveryNoise, includeLastfm) {
	const [tags, lastfm] = await Promise.all([
		includeEveryNoise ? lookup(db, 'everynoise', ids, spotifyId) : {},
		includeLastfm ? lookup(db, 'artist', ids, spotifyId) : {},
	])
	for (const [id, data] of Object.entries(tags)) {
		lastfm[id] = { ...lastfm[id], genres: data }
	}
	return lastfm
}

export async function metadata(request, env, path) {
	const db = env.DB
	if (request.method === 'GET' && path.startsWith('/everynoise/')) {
		const ids = path.slice('/everynoise/'.length).split(',')
		return json(await lookup(db, 'everynoise', ids, spotifyId))
	}
	if (request.method !== 'POST') fail(405, 'Method not allowed')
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
			return json(
				await artists(
					db,
					input.ids,
					input.include_everynoise,
					input.include_lastfm
				)
			)
		case '/sync/read': {
			const [artistRows, isrcs, tracks] = await Promise.all([
				artists(
					db,
					input.artist_ids ?? [],
					input.include_everynoise,
					input.include_lastfm
				),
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
		case '/artists/lastfm':
			await rateLimit(request, env, 'genre-write', 120)
			await write(
				db,
				path === '/genres' ? input : (input.tracks ?? []),
				path === '/artists/lastfm' ? input : (input.lastfm_artists ?? [])
			)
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
