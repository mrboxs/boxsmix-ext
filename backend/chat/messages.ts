import { isArray } from 'effect/Array'
import { isObject } from 'effect/Predicate'
import type { BackendEnv, Database } from '../bindings.ts'
import { body, fail, json, rateLimit } from '../http.ts'
import {
	discardUploads,
	removeQueuedAttachments,
	uploadAttachments,
	uploadsPending,
} from './attachments.ts'
import type { Attachment } from './attachments.ts'
import { messageId, parseField } from './fields.ts'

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

type Mutation = 'send' | 'edit' | 'delete' | 'react'

const secretPattern = /^[0-9a-f]{64}$/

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

export async function checkAdminPassword(
	request: Request,
	env: BackendEnv,
	password: unknown
) {
	await rateLimit(request, env, 'chat-auth', 5)
	return !!env.CHAT_ADMIN_PASSWORD && password === env.CHAT_ADMIN_PASSWORD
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

export async function mutate(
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
		attachments = await uploadAttachments(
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

export async function readMessages(
	request: Request,
	env: BackendEnv,
	url: URL,
	action: string
) {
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
