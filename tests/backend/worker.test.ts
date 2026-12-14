import type { ReadableStream as WorkerReadableStream } from '@cloudflare/workers-types'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue, StatementSync } from 'node:sqlite'
import { afterEach, expect, onTestFinished, test, vi } from 'vite-plus/test'
import type { BackendEnv, PreparedStatement } from '../../backend/bindings.ts'
import worker from '../../backend/worker.ts'
import {
	cacheSpotifyArtistGenres,
	createArtistGenreRead,
	readArtistGenreRows,
	readTrackSpotifyArtistGenres,
	restoreSpotifyArtistGenres,
	trackSpotifyArtistGenres,
} from '../../src/library/artist-genres.ts'
import { isRecord } from '../../src/spotify/storage.ts'

const owner = 'a'.repeat(64)
const guest = 'b'.repeat(64)
const messageId = '00000000-0000-4000-8000-000000000001'
const otherId = '00000000-0000-4000-8000-000000000002'
const attachment = JSON.stringify([{ url: 'data:image/png;base64,AA==' }])

function setup() {
	const sqlite = new DatabaseSync(':memory:')
	onTestFinished(() => sqlite.close())
	sqlite.exec('PRAGMA foreign_keys = ON')
	const migrations = new URL('../../backend/db/migrations/', import.meta.url)
	for (const filename of readdirSync(migrations).toSorted((a, b) =>
		a.localeCompare(b)
	)) {
		sqlite.exec(readFileSync(new URL(filename, migrations), 'utf8'))
	}
	const beforeQuery = vi.fn((_sql: string, _bindings: Array<SQLInputValue>) =>
		Promise.resolve()
	)
	function prepare(
		sql: string,
		bindings: Array<SQLInputValue> = []
	): PreparedStatement {
		const execute = async <Result>(
			run: (statement: StatementSync) => Result
		) => {
			await beforeQuery(sql, bindings)
			return run(sqlite.prepare(sql))
		}
		return {
			bind: (...values) => prepare(sql, values),
			first: <Row>() =>
				execute(
					(statement) => (statement.get(...bindings) as Row | undefined) ?? null
				),
			all: <Row>() =>
				execute((statement) => ({
					results: statement.all(...bindings) as Array<Row>,
				})),
			run: () =>
				execute((statement) => ({
					meta: { changes: Number(statement.run(...bindings).changes) },
				})),
		}
	}
	const objects = new Set<string>()
	const env = {
		DB: {
			prepare,
			batch: <Row>(statements: Array<PreparedStatement>) =>
				Promise.all(statements.map((statement) => statement.all<Row>())),
		},
		ATTACHMENTS: {
			put: vi.fn((key: string) => {
				objects.add(key)
				return Promise.resolve()
			}),
			delete: vi.fn((keys: Array<string>) => {
				for (const key of keys) objects.delete(key)
				return Promise.resolve()
			}),
			get: vi.fn<BackendEnv['ATTACHMENTS']['get']>(() => Promise.resolve(null)),
		},
		CHAT_ADMIN_PASSWORD: 'test-admin-password',
	} satisfies BackendEnv
	const call = (
		path: string,
		payload?: Record<string, unknown>,
		token = owner
	) =>
		worker.fetch(
			new Request(
				'https://boxsmix.test' + path,
				payload === undefined
					? undefined
					: {
							method: 'POST',
							headers: { Authorization: 'Bearer ' + token },
							body: JSON.stringify(payload),
						}
			),
			env
		)
	return { call, env, sqlite, beforeQuery, objects }
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

test('shares the admin password budget across auth, sends, edits, and deletes', async () => {
	const { call, env } = setup()
	const message = { id: messageId, text: 'Original' }
	expect((await call('/chat/send', message)).status).toBe(200)
	for (let i = 0; i < 3; i++) {
		expect((await call('/chat/auth', { password: 'wrong' })).status).toBe(403)
	}
	expect(
		(await call('/chat/edit', { ...message, adminToken: 'wrong' }, guest))
			.status
	).toBe(403)
	expect(
		(
			await call('/chat/send', {
				...message,
				id: otherId,
				adminToken: env.CHAT_ADMIN_PASSWORD,
			})
		).status
	).toBe(200)
	const blocked = await call(
		'/chat/delete',
		{ id: messageId, adminToken: env.CHAT_ADMIN_PASSWORD },
		guest
	)
	expect(blocked.status).toBe(429)
	expect(blocked.headers.get('Retry-After')).toBe('60')
	expect(
		(await call('/chat/delete', { id: messageId, adminToken: null })).status
	).toBe(200)
})

test('increments the live global quota when a request crosses a minute boundary', async () => {
	const { call, sqlite, beforeQuery } = setup()
	const minute = Math.floor(Date.now() / 60_000)
	let now = minute * 60
	sqlite.function('unixepoch', () => now)
	beforeQuery.mockImplementation((_sql, [key]) => {
		if (key === 'stats:total') {
			now += 60
			sqlite
				.prepare('INSERT INTO rate_limits VALUES (?, ?, 1)')
				.run(key, minute + 1)
		}
		return Promise.resolve()
	})
	expect((await call('/stats/increment?key=test', {})).status).toBe(200)
	expect(
		sqlite
			.prepare('SELECT window, count FROM rate_limits WHERE key = ?')
			.get('stats:total')
	).toEqual({
		window: minute + 1,
		count: 2,
	})
})

test('returns Deezer genres through the provider route', async () => {
	const { call } = setup()
	const genres = { data: [{ name: 'Rock' }] }
	const fetchProvider = vi
		.fn()
		.mockResolvedValueOnce(Response.json({ album: { id: 123 } }))
		.mockResolvedValueOnce(Response.json({ genres }))
	vi.stubGlobal('fetch', fetchProvider)
	const path = '/providers/deezer?isrc=USABC2400001'
	expect((await call(path, {})).status).toBe(405)
	const response = await call(path)
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({ data: { genres } })
	const cached = await call('/metadata/genres/read', {
		isrcs: ['usabc2400001'],
	})
	expect(cached.status).toBe(200)
	expect(await cached.json()).toEqual({
		usabc2400001: { isrc: 'USABC2400001', deezer_genres: ['rock'] },
	})
})

test.each([false, true])(
	'preserves verified track genres when the Worker cannot resolve Spotify artists (EveryNoise: %s)',
	async (includeEveryNoise) => {
		const { call, sqlite } = setup()
		const artist = 'a'.repeat(22)
		const track = 'b'.repeat(22)
		sqlite
			.prepare('INSERT INTO everynoise (artist_id, genres) VALUES (?, ?)')
			.run(artist, JSON.stringify(['electronic']))
		sqlite
			.prepare(
				'INSERT INTO genre_cache (kind, id, data, verified) VALUES (?, ?, ?, 1)'
			)
			.run(
				'track',
				track,
				JSON.stringify({ spotify_artist_genres: ['house', '', '  '] })
			)
		const sources = {
			include_everynoise: includeEveryNoise,
			include_spotify: true,
		}
		const [artistResponse, syncResponse] = await Promise.all([
			call('/metadata/artists/read', { ids: [artist], ...sources }),
			call('/metadata/sync/read', {
				artist_ids: [artist],
				track_ids: [track],
				...sources,
			}),
		])
		expect(artistResponse.status).toBe(200)
		expect(syncResponse.status).toBe(200)
		const sync: unknown = await syncResponse.json()
		if (!isRecord(sync) || !isRecord(sync.tracks_by_id)) {
			throw new Error('Missing track response')
		}
		const row = sync.tracks_by_id[`spotify:track:${track}`]
		if (!isRecord(row)) throw new Error('Missing verified track')
		expect(readTrackSpotifyArtistGenres(row.spotify_artist_genres)).toEqual([
			'house',
		])
		const artistRows: unknown = await artistResponse.json()
		for (const payload of [artistRows, sync.artists]) {
			const results = createArtistGenreRead(includeEveryNoise, true)
			readArtistGenreRows(results, [artist], payload)
			expect(results.queriedIds.has(artist)).toBe(true)
			expect(results.rows.get(artist)?.genres).toEqual(
				includeEveryNoise ? ['electronic'] : undefined
			)
			const cache = new Map<string, Array<string>>()
			expect(cacheSpotifyArtistGenres(cache, [artist], results)).toEqual([])
			expect(cache.has(artist)).toBe(false)
			expect(
				trackSpotifyArtistGenres([artist], cache, row.spotify_artist_genres)
			).toEqual(['house'])
		}
	}
)

test('an explicit empty artist result stays distinct from an old unverified empty cache entry', () => {
	const cache = new Map<string, Array<string>>()
	restoreSpotifyArtistGenres(
		cache,
		new Map([
			['old-empty', []],
			['old-positive', ['house']],
		])
	)
	const result = createArtistGenreRead(true, true)
	readArtistGenreRows(
		result,
		['known-empty', 'unavailable', 'malformed', 'blank-tag'],
		{
			'known-empty': { spotify_genres: [] },
			unavailable: { genres: ['electronic'] },
			malformed: { spotify_genres: [123] },
			'blank-tag': { spotify_genres: ['house', '  '] },
		}
	)
	const persisted = cacheSpotifyArtistGenres(cache, result.queriedIds, result)
	expect(persisted).toEqual([
		{ key: 'known-empty', val: { spotifyGenres: [] } },
	])
	expect(cache.has('old-empty')).toBe(false)
	expect(cache.has('unavailable')).toBe(false)
	expect(cache.has('malformed')).toBe(false)
	expect(cache.has('blank-tag')).toBe(false)
	const afterRestart = new Map<string, Array<string>>()
	restoreSpotifyArtistGenres(
		afterRestart,
		new Map(persisted.map(({ key, val }) => [key, val]))
	)
	expect(
		trackSpotifyArtistGenres(['known-empty'], afterRestart, ['verified tag'])
	).toEqual([])
	expect(
		trackSpotifyArtistGenres(['old-positive', 'unavailable'], cache, [
			'verified tag',
			'house',
		])
	).toEqual(['house', 'verified tag'])
})

test.each([
	{ path: '/providers/gemini', payload: {} },
	{ path: '/providers/lyrics', payload: undefined },
])('returns 404 for the retired provider $path', async ({ path, payload }) => {
	const { call } = setup()
	const fetchProvider = vi.fn()
	vi.stubGlobal('fetch', fetchProvider)
	const response = await call(path, payload)
	expect(response.status).toBe(404)
	expect(fetchProvider).not.toHaveBeenCalled()
})

test('serves the uploaded attachment while its message references it', async () => {
	const { call, env, objects } = setup()
	expect((await call('/chat/send', { id: messageId, attachment })).status).toBe(
		200
	)
	const [key] = objects
	const filePath = '/chat/file/' + key
	const attachmentPath = '/chat/attachments?ids=' + messageId
	const urls = await call(attachmentPath)
	expect(urls.status).toBe(200)
	expect(await urls.json()).toEqual({
		[messageId]: ['https://boxsmix.test' + filePath],
	})

	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(Uint8Array.of(0))
			controller.close()
		},
	})
	env.ATTACHMENTS.get.mockResolvedValueOnce({
		body: body as typeof body & WorkerReadableStream,
		writeHttpMetadata(headers) {
			headers.set('Content-Type', 'image/png')
		},
	})
	const file = await call(filePath)
	expect(file.status).toBe(200)
	expect(file.headers.get('Content-Type')).toBe('image/png')
	expect(file.headers.get('Content-Security-Policy')).toBe(
		"default-src 'none'; sandbox"
	)
	expect(new Uint8Array(await file.arrayBuffer())).toEqual(Uint8Array.of(0))

	expect((await call('/chat/delete', { id: messageId })).status).toBe(200)
	expect(await (await call(attachmentPath)).json()).toEqual({})
	expect((await call(filePath)).status).toBe(404)
	expect(env.ATTACHMENTS.get).toHaveBeenCalledExactlyOnceWith(key)
})

test('recovers an unlinked upload after D1 returns and leaves linked attachments intact', async () => {
	const { call, env, sqlite, beforeQuery, objects } = setup()
	vi.spyOn(console, 'error').mockImplementation(() => undefined)
	expect((await call('/chat/send', { id: messageId, attachment })).status).toBe(
		200
	)
	const [linked] = objects
	env.ATTACHMENTS.put.mockImplementationOnce((key) => {
		expect(
			sqlite
				.prepare(
					'SELECT delete_after FROM chat_attachment_cleanup WHERE key = ?'
				)
				.get(key)?.delete_after
		).toBeGreaterThan(0)
		objects.add(key)
		beforeQuery.mockRejectedValue(new Error('D1 unavailable'))
		return Promise.resolve()
	})
	expect((await call('/chat/send', { id: otherId, attachment })).status).toBe(
		502
	)
	const orphan = env.ATTACHMENTS.put.mock.lastCall?.[0]
	beforeQuery.mockReset()
	await worker.scheduled(null, env)
	expect(objects).toEqual(new Set([linked, orphan]))
	sqlite.exec('UPDATE chat_attachment_cleanup SET delete_after = unixepoch()')
	await worker.scheduled(null, env)
	expect(objects).toEqual(new Set([linked]))
	expect(
		sqlite.prepare('SELECT key FROM chat_attachment_cleanup').all()
	).toEqual([])
	const edited = await call('/chat/edit', { id: messageId, attachment })
	expect(edited.status).toBe(200)
	const replacement = env.ATTACHMENTS.put.mock.lastCall?.[0]
	expect(objects).toEqual(new Set([replacement]))
})

test('an upload already reclaimed by cron cannot be linked by a late message write', async () => {
	const { call, env, sqlite, objects } = setup()
	env.ATTACHMENTS.put.mockImplementationOnce(async (key) => {
		objects.add(key)
		sqlite.exec('UPDATE chat_attachment_cleanup SET delete_after = unixepoch()')
		await worker.scheduled(null, env)
	})
	expect((await call('/chat/send', { id: messageId, attachment })).status).toBe(
		409
	)
	expect(sqlite.prepare('SELECT * FROM messages').all()).toEqual([])
	expect(objects.size).toBe(0)
})

test('an in-flight reaction cannot modify a replacement with the same message ID', async () => {
	const { call, beforeQuery, sqlite } = setup()
	const send = (text: string) => call('/chat/send', { id: messageId, text })
	const react = (emoji: string, token: string) =>
		call('/chat/react', { id: messageId, emoji }, token)
	expect((await send('Original')).status).toBe(200)
	beforeQuery.mockImplementation(async (sql) => {
		if (!sql.startsWith('UPDATE messages SET data = json_set')) return
		beforeQuery.mockReset()
		expect((await call('/chat/delete', { id: messageId })).status).toBe(200)
		expect((await send('Replacement')).status).toBe(200)
	})
	expect((await react('👍', guest)).status).toBe(404)
	const reactions = await Promise.all([react('👍', guest), react('👋', owner)])
	expect(reactions.map(({ status }) => status)).toEqual([200, 200])
	expect(
		sqlite
			.prepare(
				"SELECT json_extract(value, '$.emoji') AS emoji FROM messages, json_each(data, '$.reactions') ORDER BY emoji"
			)
			.all()
	).toEqual([{ emoji: '👋' }, { emoji: '👍' }])
})

test('shares stable release metadata and backs off after a failed refresh', async () => {
	const { call, sqlite } = setup()
	const digest = 'sha256:' + 'a'.repeat(64)
	const release = {
		tag_name: 'v1.0.0',
		assets: [{ name: 'boxsmix.js', state: 'uploaded', digest }],
	}
	const fetcher = vi
		.fn()
		.mockResolvedValueOnce(
			Response.json({ ...release, author: { login: 'owner' } })
		)
		.mockResolvedValueOnce(new Response(null, { status: 429 }))
	vi.stubGlobal('fetch', fetcher)
	const path = '/updates/latest'
	expect(await (await call(path)).json()).toEqual(release)
	expect(await (await call(path + '?nocache=1')).json()).toEqual(release)
	expect(fetcher).toHaveBeenCalledTimes(1)
	sqlite.exec('UPDATE update_cache SET next_check=0,fetched_at=fetched_at-301')
	const stale = await call(path)
	expect(stale.headers.get('X-Boxsmix-Stale')).toBe('1')
	expect(await stale.json()).toEqual(release)
	expect((await call(path)).status).toBe(200)
	sqlite.exec('UPDATE update_cache SET fetched_at=fetched_at-86400')
	expect((await call(path)).status).toBe(503)
	expect(fetcher).toHaveBeenCalledTimes(2)
})

test('limits cold refreshes and rejects invalid GitHub data without caching it as a release', async () => {
	const { call } = setup()
	const fetcher = vi.fn(() =>
		Promise.resolve(Response.json({ tag_name: 'v2.0.0', prerelease: true }))
	)
	vi.stubGlobal('fetch', fetcher)
	const results = await Promise.all([
		call('/updates/latest'),
		call('/updates/latest'),
	])
	expect(results.map((r) => r.status)).toEqual([503, 503])
	expect(fetcher).toHaveBeenCalledTimes(1)
})

test('only returns the fields used by history and keeps its cache separate from releases', async () => {
	const { call } = setup()
	const row = {
		sha: 'b'.repeat(40),
		commit: {
			message: 'Fix track sorting',
			author: { date: '2026-10-01T00:00:00Z' },
		},
	}
	const fetcher = vi.fn(() =>
		Promise.resolve(
			Response.json([{ ...row, html_url: 'https://example.org/' }])
		)
	)
	vi.stubGlobal('fetch', fetcher)
	expect(await (await call('/updates/history')).json()).toEqual([row])
	expect(await (await call('/updates/history')).json()).toEqual([row])
	expect(fetcher).toHaveBeenCalledTimes(1)
	expect((await call('/updates/latest')).status).toBe(503)
})
