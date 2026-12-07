import type { Headers as WorkerHeaders } from '@cloudflare/workers-types'
import { isArray } from 'effect/Array'
import { isObject } from 'effect/Predicate'
import type { BackendEnv } from '../bindings.ts'
import { fail, json } from '../http.ts'
import { messageId, parseField } from './fields.ts'

export type Attachment = { key: string } & (
	| { isFile: true; hasFile: true; size: number; name: string }
	| { hasImage: true; width?: number; height?: number; preview?: string }
)

const imagePattern =
	/^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/]+=*)$/
const filePattern = /^data:[^;,]*;base64,([A-Za-z0-9+/]+=*)$/
const uploadGraceSeconds = 3600

// A cleanup claim sets delete_after to zero and prevents a late message from linking the file.
export const uploadsPending =
	'NOT EXISTS (SELECT 1 FROM json_each(?) AS upload WHERE NOT EXISTS (' +
	'SELECT 1 FROM chat_attachment_cleanup WHERE key = upload.value AND delete_after > 0))'

export async function uploadAttachments(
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

export async function removeQueuedAttachments(
	env: BackendEnv,
	keys: Array<string>
) {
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

export async function discardUploads(env: BackendEnv, keys: Array<string>) {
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

export async function readAttachmentUrls(env: BackendEnv, url: URL) {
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
		.all<{ id: string; files: string }>()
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

export async function readAttachment(env: BackendEnv, key: string) {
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
