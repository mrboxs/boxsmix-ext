import type { SubtleCrypto as WorkerSubtleCrypto } from '@cloudflare/workers-types'
import { isArray } from 'effect/Array'
import * as Effect from 'effect/Effect'
import { isObject, isObjectOrArray } from 'effect/Predicate'
import type {
	ArtistGenreRows,
	MetadataRows,
	MetadataSyncResponse,
} from '../shared/api/metadata.ts'
import type { BackendEnv, Database, PreparedStatement } from './bindings.ts'
import { attempt, body, fail, HttpError, json, rateLimit } from './http.ts'

const trackFields = [
	'spotify_artist_genres',
	'deezer_genres',
	'apple_music_genres',
	'release_date',
] as const
const lookupFields = [...trackFields, 'track_id', 'isrc'] as const
const spotifyId = /^[a-zA-Z0-9]{22}$/
const isrcId = /^[a-zA-Z0-9]{12}$/

type LookupKind = 'track' | 'isrc' | 'everynoise'
type VerifiedTrack = Partial<
	Record<
		Exclude<(typeof trackFields)[number], 'release_date'>,
		Array<string>
	> & {
		release_date: string
		track_id: string
		isrc: string
	}
>

export function canonicalIsrc(value: unknown) {
	return typeof value === 'string' && isrcId.test(value)
		? value.toUpperCase()
		: null
}

async function lookup(
	db: Database,
	kind: LookupKind,
	ids: unknown,
	valid: RegExp
): Promise<MetadataRows> {
	if (
		!isArray(ids) ||
		ids.length > 500 ||
		!ids.every((id): id is string => typeof id === 'string' && valid.test(id))
	) {
		fail(400, 'Invalid metadata identifiers')
	}
	if (ids.length === 0) return {}
	const keys = [
		...new Set(kind === 'isrc' ? ids.map((id) => id.toUpperCase()) : ids),
	]
	const query =
		kind === 'everynoise'
			? 'SELECT artist_id AS id, genres AS data FROM everynoise'
			: 'SELECT id, data FROM genre_cache WHERE kind = ? AND verified = 1 AND'
	const statements: Array<PreparedStatement> = []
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
	const results = await db.batch<{ id: string; data: string }>(statements)
	const rows = Object.fromEntries<unknown>(
		results.flatMap((result) =>
			result.results.map(({ id, data }) => {
				const value: unknown = JSON.parse(data)
				if (kind === 'everynoise') return [id, value]
				if (!isObject(value)) throw new Error('Invalid cached genre data')
				return [
					id,
					Object.fromEntries(
						lookupFields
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
			const row = rows[id.toUpperCase()]
			return row ? [[id, row]] : []
		})
	)
}

function genres(value: unknown) {
	let tags: unknown
	try {
		tags = typeof value === 'string' ? JSON.parse(value) : value
	} catch {
		fail(400, 'Invalid genre data')
	}
	if (
		!isArray(tags) ||
		tags.length > 150 ||
		!tags.every(
			(tag): tag is string => typeof tag === 'string' && tag.length <= 120
		)
	) {
		fail(400, 'Invalid genre data')
	}
	return [...new Set(tags)]
}

export async function writeGenres(db: Database, tracks: unknown) {
	if (!isArray(tracks) || tracks.length > 600) {
		fail(400, 'Invalid metadata batch')
	}
	const statements: Array<PreparedStatement> = []
	function upsert(kind: 'track' | 'isrc', id: string, data: VerifiedTrack) {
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
		if (isArray(track)) continue
		if (!isObject(track)) fail(400, 'Invalid track')
		const data: VerifiedTrack = {}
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

async function requireGenreWriter(request: Request, env: BackendEnv) {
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
	const subtle = crypto.subtle as SubtleCrypto &
		Pick<WorkerSubtleCrypto, 'timingSafeEqual'>
	if (!subtle.timingSafeEqual(expected, provided)) {
		fail(401, 'Trusted metadata credentials required')
	}
}

async function artists(
	db: Database,
	ids: unknown,
	includeEveryNoise: unknown
): Promise<ArtistGenreRows> {
	if (!includeEveryNoise) return {}
	const tags = await lookup(db, 'everynoise', ids, spotifyId)
	return Object.fromEntries(
		Object.entries(tags).map(([id, artistGenres]) => [
			id,
			{ genres: artistGenres },
		])
	)
}

export function metadata(request: Request, env: BackendEnv, path: string) {
	return Effect.gen(function* () {
		const db = env.DB
		if (request.method === 'GET' && path.startsWith('/everynoise/')) {
			const ids = path.slice('/everynoise/'.length).split(',')
			return json(
				yield* attempt(() => lookup(db, 'everynoise', ids, spotifyId))
			)
		}
		if (request.method !== 'POST') {
			return yield* Effect.fail(new HttpError(405, 'Method not allowed'))
		}
		if (path === '/sync/write' || path === '/genres') {
			yield* attempt(() => rateLimit(request, env, 'genre-write', 120))
			yield* attempt(() => requireGenreWriter(request, env))
		}
		const input = yield* attempt(() => body(request))
		if (!isObjectOrArray(input)) {
			return yield* Effect.fail(new HttpError(400, 'Expected metadata input'))
		}
		const fields: Record<string, unknown> = isObject(input) ? input : {}
		switch (path) {
			case '/genres/read': {
				const rows = yield* attempt(() =>
					fields.isrcs
						? lookup(db, 'isrc', fields.isrcs, isrcId)
						: lookup(db, 'track', fields.ids, spotifyId)
				)
				return json(fields.isrcs ? rows : withTrackUris(rows))
			}
			case '/artists/read':
				return json(
					yield* attempt(() =>
						artists(db, fields.ids, fields.include_everynoise)
					)
				)
			case '/sync/read': {
				const [artistRows, isrcs, tracks] = yield* Effect.all(
					[
						attempt(() =>
							artists(db, fields.artist_ids ?? [], fields.include_everynoise)
						),
						attempt(() => lookup(db, 'isrc', fields.track_isrcs ?? [], isrcId)),
						attempt(() =>
							lookup(db, 'track', fields.track_ids ?? [], spotifyId)
						),
					],
					{ concurrency: 3 }
				)
				return json({
					artists: artistRows,
					tracks_by_isrc: isrcs,
					tracks_by_id: withTrackUris(tracks),
				} satisfies MetadataSyncResponse)
			}
			case '/sync/write':
			case '/genres':
				yield* attempt(() =>
					writeGenres(db, path === '/genres' ? input : (fields.tracks ?? []))
				)
				return json({ success: true })
			case '/artists':
				// EveryNoise comes from the local dataset. Clients only echo entries already read from it.
				return json({ success: true })
			default:
				return yield* Effect.fail(
					new HttpError(404, 'Unknown metadata endpoint')
				)
		}
	})
}

function withTrackUris(rows: MetadataRows) {
	return Object.fromEntries(
		Object.entries(rows).map(([id, data]) => ['spotify:track:' + id, data])
	)
}
