export const CHAT_IDENTITY_PREFIX = 'boxsmix-chat-identity:'
export const STORAGE_KEY_CHAT_CUSTOM_NAME = 'sp-chat-custom-name'

export type ChatIdentity = { token: string; id: string }

function hex(data: Uint8Array) {
	return Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function getBoxsmixChatIdentity(
	apiOrigin: string,
	storage: Pick<Storage, 'getItem' | 'setItem'> = window.localStorage
): Promise<ChatIdentity> {
	const key = `${CHAT_IDENTITY_PREFIX}${apiOrigin}`
	const existing = storage.getItem(key)
	const token =
		existing && /^[0-9a-f]{64}$/.test(existing)
			? existing
			: hex(crypto.getRandomValues(new Uint8Array(32)))
	if (token !== existing) storage.setItem(key, token)
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(token)
	)
	return { token, id: hex(new Uint8Array(hash)) }
}
