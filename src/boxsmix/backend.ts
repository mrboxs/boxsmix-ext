import { request } from './effects.ts'

declare const __BOXSMIX_API_URL__: string

export const boxsmixApi = __BOXSMIX_API_URL__

export function requestBackend(url: string, options?: RequestInit) {
	if (!boxsmixApi) {
		return Promise.resolve(
			Response.json(
				{ error: 'BoxsMix backend is not configured.' },
				{ status: 503 }
			)
		)
	}
	return request(url, options)
}

function hex(data: Uint8Array) {
	return Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function getBoxsmixChatIdentity() {
	const key = `boxsmix-chat-identity:${boxsmixApi}`
	const existing = localStorage.getItem(key)
	const token =
		existing && /^[0-9a-f]{64}$/.test(existing)
			? existing
			: hex(crypto.getRandomValues(new Uint8Array(32)))
	if (token !== existing) localStorage.setItem(key, token)
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(token)
	)
	return { token, id: hex(new Uint8Array(hash)) }
}
