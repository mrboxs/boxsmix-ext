/// <reference lib="es2023.array" />
/// <reference types="node" />

import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, onTestFinished, test, vi } from 'vite-plus/test'
import worker from '../backend/worker.mjs'

/** @import { SQLInputValue, StatementSync } from 'node:sqlite' */

const owner = 'a'.repeat(64)
const guest = 'b'.repeat(64)
const messageId = '00000000-0000-4000-8000-000000000001'
const otherId = '00000000-0000-4000-8000-000000000002'
const attachment = JSON.stringify([{ url: 'data:image/png;base64,AA==' }])

function setup() {
	const sqlite = new DatabaseSync(':memory:')
	onTestFinished(() => sqlite.close())
	sqlite.exec('PRAGMA foreign_keys = ON')
	const migrations = new URL('../backend/db/migrations/', import.meta.url)
	for (const filename of readdirSync(migrations).toSorted((a, b) =>
		a.localeCompare(b)
	)) {
		sqlite.exec(readFileSync(new URL(filename, migrations), 'utf8'))
	}
	const beforeQuery = vi.fn(
		(
			/** @type {string} */ _sql,
			/** @type {Array<SQLInputValue>} */ _bindings
		) => Promise.resolve()
	)
	/** @param {string} sql @param {Array<SQLInputValue>} [bindings] */
	function prepare(sql, bindings = []) {
		/** @template Result @param {(statement: StatementSync) => Result} run */
		const execute = async (run) => {
			await beforeQuery(sql, bindings)
			return run(sqlite.prepare(sql))
		}
		return {
			bind: (/** @type {Array<SQLInputValue>} */ ...values) =>
				prepare(sql, values),
			first: () => execute((statement) => statement.get(...bindings) ?? null),
			all: () =>
				execute((statement) => ({ results: statement.all(...bindings) })),
			run: () => execute((statement) => ({ meta: statement.run(...bindings) })),
		}
	}
	const objects = new Set(/** @type {Array<string>} */ ([]))
	const env = {
		DB: { prepare },
		ATTACHMENTS: {
			put: vi.fn((/** @type {string} */ key) => {
				objects.add(key)
				return Promise.resolve()
			}),
			delete: vi.fn((/** @type {Array<string>} */ keys) => {
				for (const key of keys) objects.delete(key)
			}),
		},
		CHAT_ADMIN_PASSWORD: 'test-admin-password',
	}
	/** @param {string} path @param {Record<string, unknown>} [payload] */
	const call = (path, payload, token = owner) =>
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
	const send = (/** @type {string} */ text) =>
		call('/chat/send', { id: messageId, text })
	const react = (/** @type {string} */ emoji, /** @type {string} */ token) =>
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
