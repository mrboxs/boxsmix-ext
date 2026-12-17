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

function setup(githubToken?: string) {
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
	const env = {
		BOXSMIX_GITHUB_TOKEN: githubToken,
		DB: {
			prepare,
			batch: <Row>(statements: Array<PreparedStatement>) =>
				Promise.all(statements.map((statement) => statement.all<Row>())),
		},
	} satisfies BackendEnv
	const call = (path: string, payload?: Record<string, unknown>) =>
		worker.fetch(
			new Request(
				'https://boxsmix.test' + path,
				payload === undefined
					? undefined
					: {
							method: 'POST',

							body: JSON.stringify(payload),
						}
			),
			env
		)
	return { call, sqlite, beforeQuery }
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

test('retired messaging routes and storage are absent after migration', async () => {
	const { call, sqlite } = setup()
	expect((await call('/chat/messages')).status).toBe(404)
	expect((await call('/chat/send', {})).status).toBe(404)
	expect(
		sqlite
			.prepare(
				"SELECT name FROM sqlite_schema WHERE name GLOB 'chat_*' OR name GLOB 'messages*'"
			)
			.all()
	).toEqual([])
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

test('rejects GitHub redirects in Workers and retries after the backoff', async () => {
	const { call, sqlite } = setup()
	const fetcher = vi
		.fn()
		.mockResolvedValueOnce(Response.redirect('https://example.org/'))
		.mockResolvedValueOnce(Response.json({ tag_name: 'v0.2.0' }))
	vi.stubGlobal('fetch', fetcher)
	const path = '/updates/latest'
	expect((await call(path)).status).toBe(503)
	expect(fetcher).toHaveBeenCalledWith(
		expect.any(String),
		expect.objectContaining({ redirect: 'manual' })
	)
	sqlite.exec('UPDATE update_cache SET next_check=0')
	expect(await (await call(path)).json()).toEqual({
		tag_name: 'v0.2.0',
		assets: [],
	})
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

test('reads Marketplace history without serving cached master commits', async () => {
	const { call, sqlite } = setup()
	sqlite.exec(`
		INSERT INTO update_cache VALUES ('history', '[]', unixepoch(), unixepoch() + 300)
	`)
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
	expect(fetcher).toHaveBeenCalledExactlyOnceWith(
		'https://api.github.com/repos/mrboxs/boxsmix-ext/commits?sha=marketplace&path=dist%2Fboxsmix.js&per_page=15',
		expect.anything()
	)
	expect((await call('/updates/latest')).status).toBe(503)
})

test('revalidates full history by ordered Atom IDs and never refreshes mismatched rows on quota failure', async () => {
	const { call, sqlite } = setup('test-only')
	const rows = ['a', 'b'].map((id) => ({
		sha: id.repeat(40),
		commit: {
			message: 'Summary\n\nFull message',
			author: { date: '2026-12-01T12:00:00Z' },
		},
	}))
	const atom = (ids: typeof rows) =>
		new Response(
			'<feed>' +
				ids
					.map(
						(row) =>
							'<entry><id>tag:github.com,2008:Grit::Commit/' +
							row.sha +
							'</id></entry>'
					)
					.join('') +
				'</feed>'
		)
	const fetcher = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(Response.json(rows))
		.mockResolvedValueOnce(atom(rows))
		.mockResolvedValueOnce(atom(rows.toReversed()))
		.mockResolvedValueOnce(
			new Response(null, {
				status: 403,
				headers: { 'X-RateLimit-Remaining': '0' },
			})
		)
		.mockResolvedValueOnce(new Response('bad feed'))
		.mockResolvedValueOnce(Response.json(rows.toReversed()))
	vi.stubGlobal('fetch', fetcher)
	const refresh = () => {
		sqlite.exec(
			'UPDATE update_cache SET next_check=0,fetched_at=fetched_at-301'
		)
		return call('/updates/history')
	}
	expect(await (await refresh()).json()).toEqual(rows)
	const fresh = await refresh()
	expect(fresh.headers.get('X-Boxsmix-Refresh')).toBe('atom')
	expect(fetcher.mock.calls[1][0]).toBe(
		'https://github.com/mrboxs/boxsmix-ext/commits/marketplace/dist/boxsmix.js.atom'
	)
	expect(
		new Headers(fetcher.mock.calls[0][1]?.headers).get('Authorization')
	).toBe('Bearer test-only')
	expect(
		new Headers(fetcher.mock.calls[1][1]?.headers).has('Authorization')
	).toBe(false)
	expect(await fresh.json()).toEqual(rows)
	expect(fetcher).toHaveBeenCalledTimes(2)
	const stale = await refresh()
	expect(stale.headers.get('X-Boxsmix-Stale')).toBe('1')
	expect(stale.headers.get('X-Boxsmix-Refresh')).toBe('rate-limit')
	expect(await stale.json()).toEqual(rows)
	expect(await (await refresh()).json()).toEqual(rows.toReversed())
})

test('authenticates release checks only on the fixed GitHub API URL without forwarding credentials', async () => {
	const { call } = setup('test-only')
	const fetcher = vi
		.fn<typeof fetch>()
		.mockResolvedValue(Response.json({ tag_name: 'v0.2.1' }))
	vi.stubGlobal('fetch', fetcher)
	const response = await call('/updates/latest?url=https://example.org')
	expect(fetcher).toHaveBeenCalledExactlyOnceWith(
		'https://api.github.com/repos/mrboxs/boxsmix-ext/releases/latest',
		expect.objectContaining({
			redirect: 'manual',
			headers: {
				Authorization: 'Bearer test-only',
				Accept: 'application/vnd.github+json',
				'User-Agent': 'Boxsmix-update-service',
			},
		})
	)
	expect(response.headers.get('X-Boxsmix-Refresh')).toBe('rest-auth')
	expect(response.headers.has('Authorization')).toBe(false)
	expect(await response.json()).toEqual({ tag_name: 'v0.2.1', assets: [] })
})
