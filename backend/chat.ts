import type { Headers as WorkerHeaders } from '@cloudflare/workers-types'
import { isArray } from 'effect/Array'
import { isObject } from 'effect/Predicate'
import type { BackendEnv, Database } from './bindings.ts'
import { body, fail, json, rateLimit } from './http.ts'

interface MessageRow {
	id: string
	owner: string
	timestamp: number
	edited_at: number | null
	revision: string
	instance_id: string
	data: string
	files: string
}

interface MessageData extends Record<string, unknown> {
	text?: string
	user?: string
	attachment?: string | null
	replyTo?: string | null
}

type Attachment = { key: string } & (
	| { isFile: true; hasFile: true; size: number; name: string }
	| { hasImage: true; width?: number; height?: number; preview?: string }
)

type Mutation = 'send' | 'edit' | 'delete' | 'react'

const messageId = /^[0-9a-f-]{36}$/i
const secretPattern = /^[0-9a-f]{64}$/
const imagePattern =
	/^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/]+=*)$/
const filePattern = /^data:[^;,]*;base64,([A-Za-z0-9+/]+=*)$/
const uploadGraceSeconds = 3600

// A cleanup claim sets delete_after to zero and prevents a late message from linking the file.
const uploadsPending =
	'NOT EXISTS (SELECT 1 FROM json_each(?) AS upload WHERE NOT EXISTS (' +
	'SELECT 1 FROM chat_attachment_cleanup WHERE key = upload.value AND delete_after > 0))'

async function digest(text: string) {
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(text)
	)
	return Array.from(new Uint8Array(hash), (byte) =>
		byte.toString(16).padStart(2, '0')
	).join('')
}

function render(row: MessageRow) {
	return {
		...(JSON.parse(row.data) as MessageData),
		id: row.id,
		deviceId: row.owner,
		authorId: row.owner,
		timestamp: row.timestamp,
		edited: row.edited_at !== null,
		editedAt: row.edited_at,
	}
}

function message(db: Database, id: string) {
	return db
		.prepare('SELECT * FROM messages WHERE id = ?')
		.bind(id)
		.first<MessageRow>()
}

async function checkAdminPassword(
	request: Request,
	env: BackendEnv,
	password: unknown
) {
	await rateLimit(request, env, 'chat-auth', 5)
	return !!env.CHAT_ADMIN_PASSWORD && password === env.CHAT_ADMIN_PASSWORD
}

function parseField(value: unknown): unknown {
	if (!value) return null
	if (typeof value !== 'string') fail(400, 'Invalid message')
	try {
		return JSON.parse(value)
	} catch {
		return fail(400, 'Invalid message')
	}
}

function reply(row: MessageRow | undefined, id: string) {
	if (!row) {
		return JSON.stringify({
			messageId: id,
			user: 'Deleted',
			text: 'Deleted message',
			isDeleted: true,
		})
	}
	const original = render(row)
	const parsed = parseField(original.attachment)
	const attachments = isArray(parsed) ? parsed : []
	const first = isObject(attachments[0]) ? attachments[0] : undefined
	return JSON.stringify({
		messageId: row.id,
		attachmentId: row.id,
		text: original.text,
		user: original.user,
		authorId: row.owner,
		hasAttachment: attachments.length > 0,
		attachmentCount: attachments.length,
		isFile: !!first?.isFile,
		hasImage: !!first?.hasImage,
		fileName: first?.name,
		width: first?.width,
		height: first?.height,
		preview: first?.preview,
	})
}

async function files(
	env: BackendEnv,
	input: unknown,
	previous: Array<Attachment>,
	revision: string,
	uploaded: Array<string>
) {
	const entries = parseField(input) ?? []
	if (!isArray(entries) || entries.length > 10) {
		fail(400, 'Invalid attachments')
	}
	const retained = new Set<string>()
	const metadata: Array<Attachment> = []
	let bytes = 0
	for (const [index, entry] of entries.entries()) {
		if (!isObject(entry)) fail(400, 'Invalid attachment')
		if (!entry.url) {
			const existing = previous.find((file) => file.key === entry.key)
			if (!existing || retained.has(existing.key)) {
				fail(400, 'Invalid retained attachment')
			}
			retained.add(existing.key)
			metadata.push(existing)
			continue
		}

		if (typeof entry.url !== 'string') fail(400, 'Invalid attachment encoding')
		const isFile = entry.isFile === true
		const match = (isFile ? filePattern : imagePattern).exec(entry.url)
		const encoded = isFile ? match?.[1] : match?.[2]
		if (!match || !encoded || encoded.length > 4_194_304) {
			fail(400, 'Invalid attachment encoding')
		}
		let data
		try {
			data = Uint8Array.from(atob(encoded), (character) =>
				character.charCodeAt(0)
			)
		} catch {
			fail(400, 'Invalid attachment encoding')
		}
		bytes += data.byteLength
		if (data.byteLength > 3 * 1024 * 1024 || bytes > 8 * 1024 * 1024) {
			fail(413, 'Attachments too large')
		}

		const key = revision + '/' + index
		const preview =
			typeof entry.preview === 'string' &&
			entry.preview.length < 4096 &&
			imagePattern.test(entry.preview)
				? entry.preview
				: undefined
		const dimensions = (value: unknown) =>
			typeof value === 'number' &&
			Number.isInteger(value) &&
			value >= 1 &&
			value <= 8192
				? value
				: undefined
		const contentType = isFile ? 'application/octet-stream' : match[1]
		await env.DB.prepare(
			'INSERT INTO chat_attachment_cleanup (key, delete_after) VALUES (?, unixepoch() + ?)'
		)
			.bind(key, uploadGraceSeconds)
			.run()
		uploaded.push(key)
		await env.ATTACHMENTS.put(key, data, {
			httpMetadata: {
				contentType,
				contentDisposition: isFile ? 'attachment' : 'inline',
			},
		})
		const filename =
			typeof entry.name === 'string' ? entry.name.trim().slice(0, 180) : ''
		metadata.push(
			isFile
				? {
						key,
						isFile: true,
						hasFile: true,
						size: data.byteLength,
						name: filename.length > 0 ? filename : 'Attachment',
					}
				: {
						key,
						hasImage: true,
						width: dimensions(entry.width),
						height: dimensions(entry.height),
						preview,
					}
		)
	}
	return metadata
}

async function removeQueuedAttachments(env: BackendEnv, keys: Array<string>) {
	if (keys.length === 0) return
	try {
		await env.ATTACHMENTS.delete(keys)
		await env.DB.prepare(
			'DELETE FROM chat_attachment_cleanup WHERE key IN (SELECT value FROM json_each(?))'
		)
			.bind(JSON.stringify(keys))
			.run()
	} catch {
		console.error('BoxsMix chat attachment cleanup will retry')
	}
}

async function discardUploads(env: BackendEnv, keys: Array<string>) {
	if (keys.length === 0) return
	try {
		const { results } = await env.DB.prepare(
			'INSERT INTO chat_attachment_cleanup (key) ' +
				'SELECT value FROM json_each(?) AS upload ' +
				'WHERE NOT EXISTS (SELECT 1 FROM chat_attachments WHERE key = upload.value) ' +
				'ON CONFLICT(key) DO UPDATE SET delete_after = 0 ' +
				'RETURNING key'
		)
			.bind(JSON.stringify(keys))
			.all<{ key: string }>()
		await removeQueuedAttachments(
			env,
			results.map(({ key }) => key)
		)
	} catch {
		console.error('BoxsMix chat could not queue unused uploads for cleanup')
	}
}

export async function retryAttachmentCleanup(env: BackendEnv) {
	const { results } = await env.DB.prepare(
		'UPDATE chat_attachment_cleanup SET delete_after = 0 WHERE key IN (' +
			'SELECT key FROM chat_attachment_cleanup AS pending WHERE delete_after <= unixepoch() ' +
			'AND NOT EXISTS (SELECT 1 FROM chat_attachments WHERE key = pending.key) ' +
			'ORDER BY delete_after, rowid LIMIT 1000) RETURNING key'
	).all<{ key: string }>()
	await removeQueuedAttachments(
		env,
		results.map(({ key }) => key)
	)
}

async function mutate(
	request: Request,
	env: BackendEnv,
	requestedAction: Mutation
) {
	const token =
		/^Bearer ([0-9a-f]{64})$/.exec(
			request.headers.get('Authorization') ?? ''
		)?.[1] ?? ''
	if (!secretPattern.test(token)) fail(401, 'Chat identity required')
	const owner = await digest(token)
	const input = await body(
		request,
		requestedAction === 'send' || requestedAction === 'edit' ? 12_000_000 : 8192
	)
	if (
		!isObject(input) ||
		typeof input.id !== 'string' ||
		!messageId.test(input.id)
	) {
		fail(400, 'Invalid message')
	}
	const existing = await message(env.DB, input.id)
	if (requestedAction === 'send' && existing) {
		if (existing.owner !== owner) fail(409, 'Message ID already in use')
		return json({ success: true, attachment: render(existing).attachment })
	}
	await rateLimit(
		request,
		env,
		'chat-' + requestedAction,
		requestedAction === 'send' ? 12 : 30,
		400
	)
	const { action, row } =
		requestedAction === 'send'
			? ({ action: requestedAction, row: null } as const)
			: ({
					action: requestedAction,
					row: existing ?? fail(404, 'Message not found'),
				} as const)
	if (action === 'react') {
		if (
			input.emoji !== null &&
			(typeof input.emoji !== 'string' ||
				!/^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u.test(
					input.emoji
				) ||
				input.emoji.length > 16)
		) {
			fail(400, 'Invalid reaction')
		}
		const name =
			typeof input.userName === 'string'
				? input.userName.slice(0, 30)
				: 'Listener'
		const key = '$.reactions.' + owner
		const revision = crypto.randomUUID()
		const query =
			input.emoji === null
				? env.DB.prepare(
						'UPDATE messages SET data = json_remove(data, ?), revision = ? WHERE id = ? AND instance_id = ?'
					).bind(key, revision, row.id, row.instance_id)
				: env.DB.prepare(
						'UPDATE messages SET data = json_set(data, ?, json(?)), revision = ? WHERE id = ? AND instance_id = ?'
					).bind(
						key,
						JSON.stringify({ emoji: input.emoji, name }),
						revision,
						row.id,
						row.instance_id
					)
		const result = await query.run()
		if (!result.meta.changes) fail(404, 'Message not found')
		return json({ success: true })
	}
	const admin =
		input.adminToken != null &&
		(action === 'send' || row.owner !== owner) &&
		(await checkAdminPassword(request, env, input.adminToken))
	if (row && row.owner !== owner && !admin) {
		fail(403, 'Message belongs to another user')
	}
	const previous = row ? (JSON.parse(row.files) as Array<Attachment>) : []
	if (action === 'delete') {
		const result = await env.DB.prepare(
			'DELETE FROM messages WHERE id = ? AND revision = ?'
		)
			.bind(row.id, row.revision)
			.run()
		if (!result.meta.changes) fail(409, 'Message changed. Please retry.')
		await removeQueuedAttachments(
			env,
			previous.map((file) => file.key)
		)
		return json({ success: true })
	}

	const text = typeof input.text === 'string' ? input.text.trim() : ''
	if (text.length > 4000) fail(400, 'Message too long')
	const revision = crypto.randomUUID()
	const uploaded: Array<string> = []
	let attachments
	const time = Date.now()
	try {
		attachments = await files(
			env,
			input.attachment,
			previous,
			revision,
			uploaded
		)
		if (!text && attachments.length === 0) fail(400, 'Message is empty')
		const attachment =
			attachments.length > 0 ? JSON.stringify(attachments) : null
		const serialized = JSON.stringify(attachments)
		if (action === 'send') {
			const user =
				typeof input.user === 'string' ? input.user.trim().slice(0, 30) : ''
			const replyData = parseField(input.replyTo)
			const replyId = (isObject(replyData) ? replyData.messageId : null) ?? null
			if (
				replyId !== null &&
				(typeof replyId !== 'string' || !messageId.test(replyId))
			) {
				fail(400, 'Invalid reply')
			}
			const data = JSON.stringify({
				text,
				user: admin ? 'BoxsMix Admin' : user.length > 0 ? user : 'Listener',
				isAdmin: admin,
				attachment,
				replyTo: replyId,
				reactions: {},
			})
			const result = await env.DB.prepare(
				'INSERT INTO messages (id, owner, timestamp, revision, data, files) ' +
					'SELECT ?, ?, MAX(?, COALESCE((SELECT MAX(timestamp) + 1 FROM messages), 0)), ?, ?, ? ' +
					'WHERE ' +
					uploadsPending +
					' ON CONFLICT(id) DO NOTHING'
			)
				.bind(
					input.id,
					owner,
					time,
					revision,
					data,
					serialized,
					JSON.stringify(uploaded)
				)
				.run()
			if (!result.meta.changes) {
				const concurrentMessage = await message(env.DB, input.id)
				if (!concurrentMessage) fail(409, 'Message changed. Please retry.')
				if (concurrentMessage.owner !== owner) {
					fail(409, 'Message ID already in use')
				}
				await discardUploads(env, uploaded)
				return json({
					success: true,
					attachment: render(concurrentMessage).attachment,
				})
			}
		} else {
			const data = JSON.stringify({
				...(JSON.parse(row.data) as MessageData),
				text,
				attachment,
			})
			const result = await env.DB.prepare(
				'UPDATE messages SET edited_at = ?, revision = ?, data = ?, files = ? ' +
					'WHERE id = ? AND revision = ? AND ' +
					uploadsPending
			)
				.bind(
					time,
					revision,
					data,
					serialized,
					row.id,
					row.revision,
					JSON.stringify(uploaded)
				)
				.run()
			if (!result.meta.changes) fail(409, 'Message changed. Please retry.')
		}
	} catch (error) {
		await discardUploads(env, uploaded)
		throw error
	}
	const kept = new Set(attachments.map((file) => file.key))
	await removeQueuedAttachments(
		env,
		previous.filter((file) => !kept.has(file.key)).map((file) => file.key)
	)
	const attachment = attachments.length > 0 ? JSON.stringify(attachments) : null
	return json(
		action === 'edit'
			? { editedAt: time, attachment }
			: { success: true, attachment }
	)
}

async function read(request: Request, env: BackendEnv, url: URL) {
	const action = url.pathname.slice('/chat/'.length)
	if (action === 'attachments') {
		const ids = (url.searchParams.get('ids') ?? '').split(',')
		if (ids.length > 30 || ids.some((id) => !messageId.test(id))) {
			fail(400, 'Invalid message IDs')
		}
		const { results } = await env.DB.prepare(
			'SELECT id, files FROM messages WHERE id IN (' +
				ids.map(() => '?').join(',') +
				')'
		)
			.bind(...ids)
			.all<Pick<MessageRow, 'id' | 'files'>>()
		return json(
			Object.fromEntries(
				results.map((row) => [
					row.id,
					(JSON.parse(row.files) as Array<Attachment>).map(
						(file) => new URL('/chat/file/' + file.key, url).href
					),
				])
			)
		)
	}
	if (action.startsWith('file/')) {
		const key = action.slice('file/'.length)
		if (!/^[0-9a-f-]{36}\/\d{1,2}$/.test(key)) fail(404, 'Attachment not found')
		const reference = await env.DB.prepare(
			'SELECT 1 FROM chat_attachments WHERE key = ?'
		)
			.bind(key)
			.first()
		if (!reference) fail(404, 'Attachment not found')
		const object = await env.ATTACHMENTS.get(key)
		if (!object) fail(404, 'Attachment not found')
		const headers = new Headers()
		object.writeHttpMetadata(headers as Headers & WorkerHeaders)
		headers.set('Content-Security-Policy', "default-src 'none'; sandbox")
		return new Response(object.body as typeof object.body & ReadableStream, {
			headers,
		})
	}
	if (action !== 'messages' && action !== 'jump') {
		fail(404, 'Unknown chat endpoint')
	}
	const before = url.searchParams.get('before')
	let upperBound = before === null ? Number.MAX_SAFE_INTEGER : Number(before)
	if (action === 'jump') {
		const id = url.searchParams.get('id') ?? ''
		if (!messageId.test(id)) fail(400, 'Invalid message ID')
		const row = await message(env.DB, id)
		if (!row) return json([])
		upperBound = row.timestamp + 1
	}
	if (!Number.isSafeInteger(upperBound) || upperBound < 0) {
		fail(400, 'Invalid cursor')
	}
	const { results } = await env.DB.prepare(
		'SELECT * FROM messages WHERE timestamp < ? ORDER BY timestamp DESC, id DESC LIMIT 40'
	)
		.bind(upperBound)
		.all<MessageRow>()
	const messages = results.toReversed().map(render)
	const replyIds = [
		...new Set(
			messages
				.map((row) => row.replyTo)
				.filter((id): id is string => Boolean(id))
		),
	]
	const replies = new Map<string, MessageRow>()
	if (replyIds.length > 0) {
		const { results: originals } = await env.DB.prepare(
			'SELECT * FROM messages WHERE id IN (' +
				replyIds.map(() => '?').join(',') +
				')'
		)
			.bind(...replyIds)
			.all<MessageRow>()
		for (const original of originals) replies.set(original.id, original)
	}
	for (const row of messages) {
		if (row.replyTo) row.replyTo = reply(replies.get(row.replyTo), row.replyTo)
	}
	const etag = '"' + (await digest(JSON.stringify(messages))) + '"'
	if (request.headers.get('If-None-Match') === etag) {
		return new Response(null, { status: 304, headers: { ETag: etag } })
	}
	return Response.json(messages, { headers: { ETag: etag } })
}

export async function chat(request: Request, env: BackendEnv, url: URL) {
	if (request.method === 'GET') return read(request, env, url)
	if (request.method !== 'POST') fail(405, 'Method not allowed')
	const action = url.pathname.slice('/chat/'.length)
	if (action === 'auth') {
		const input = await body(request, 1024)
		const password = isObject(input) ? input.password : undefined
		if (!(await checkAdminPassword(request, env, password))) {
			fail(403, 'Invalid admin password')
		}
		return json({ success: true, adminName: 'BoxsMix Admin' })
	}
	if (
		action !== 'send' &&
		action !== 'edit' &&
		action !== 'delete' &&
		action !== 'react'
	) {
		fail(404, 'Unknown chat endpoint')
	}
	return mutate(request, env, action)
}
