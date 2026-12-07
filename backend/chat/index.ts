import { isObject } from 'effect/Predicate'
import type { BackendEnv } from '../bindings.ts'
import { body, fail, json } from '../http.ts'
import { readAttachment, readAttachmentUrls } from './attachments.ts'
import { checkAdminPassword, mutate, readMessages } from './messages.ts'

export async function chat(request: Request, env: BackendEnv, url: URL) {
	if (request.method === 'GET') {
		const action = url.pathname.slice('/chat/'.length)
		if (action === 'attachments') return readAttachmentUrls(env, url)
		if (action.startsWith('file/')) {
			return readAttachment(env, action.slice('file/'.length))
		}
		return readMessages(request, env, url, action)
	}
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
