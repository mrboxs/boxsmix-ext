import { isArray } from 'effect/Array'
import { isObject } from 'effect/Predicate'

export type ChatAttachment = {
	key?: string
	url?: string
	width?: number
	height?: number
	preview?: string
	isFile?: boolean
	hasFile?: boolean
	hasImage?: boolean
	name?: string
	size?: number
	mime?: string
}

export type ChatReply = {
	user: string
	text: string
	authorId?: string
	isAdmin?: boolean
	hasAttachment?: boolean
	hasImage?: boolean
	attachmentId?: string | null
	messageId?: string
	preview?: string | null
	width?: number
	height?: number
	isFile?: boolean
	fileName?: string
	attachmentCount?: number
	isDeleted?: boolean
	url?: string
}

type ChatReaction = { emoji: string; name: string }
export type ChatReactions = Record<string, ChatReaction | undefined>

export type ChatMessage = {
	id: string
	timestamp: number
	text: string
	user: string
	authorId?: string
	deviceId?: string
	isAdmin?: boolean
	edited?: boolean
	editedAt?: number
	attachment?: string | null
	replyTo?: string | null
	reactions?: string | ChatReactions
	status?: 'sending' | 'sent' | 'cancelled' | 'deleting'
	abortController?: AbortController
	isNew?: boolean
	pendingReactionUntil?: number
}

function readString(value: unknown) {
	return typeof value === 'string' && value ? value : undefined
}

function readNumber(value: unknown) {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function parseJson(serialized: string | null | undefined): unknown {
	if (!serialized) return
	try {
		return JSON.parse(serialized)
	} catch {
		return undefined
	}
}

export function parseChatAttachments(serialized: string | null | undefined) {
	const value = parseJson(serialized)
	const entries = isArray(value) ? value : isObject(value) ? [value] : []
	// Attachment URLs use the original positions, even when an entry is malformed.
	return entries.map((entry): ChatAttachment | undefined => {
		if (!isObject(entry)) return undefined
		return {
			key: readString(entry.key),
			url: readString(entry.url),
			width: readNumber(entry.width),
			height: readNumber(entry.height),
			preview: readString(entry.preview),
			isFile: entry.isFile === true || entry.hasFile === true,
			hasFile: entry.hasFile === true,
			hasImage: entry.hasImage === true,
			name: readString(entry.name),
			size: readNumber(entry.size),
			mime: readString(entry.mime),
		}
	})
}

export function parseChatReply(serialized: string): ChatReply | undefined {
	const value = parseJson(serialized)
	if (!isObject(value)) return
	return {
		user: readString(value.user) ?? '',
		text: readString(value.text) ?? '',
		authorId: readString(value.authorId),
		isAdmin: value.isAdmin === true,
		hasAttachment: value.hasAttachment === true,
		hasImage: value.hasImage === true,
		attachmentId: readString(value.attachmentId),
		messageId: readString(value.messageId),
		preview: readString(value.preview),
		width: readNumber(value.width),
		height: readNumber(value.height),
		isFile: value.isFile === true,
		fileName: readString(value.fileName),
		attachmentCount: readNumber(value.attachmentCount),
		isDeleted: value.isDeleted === true,
		url: readString(value.url),
	}
}

export function readChatReactions(value: unknown): ChatReactions {
	const parsed = typeof value === 'string' ? parseJson(value) : value
	if (!isObject(parsed)) return {}
	return Object.fromEntries(
		Object.entries(parsed).flatMap(([id, reaction]) =>
			isObject(reaction) && typeof reaction.emoji === 'string' && reaction.emoji
				? [
						[
							id,
							{ emoji: reaction.emoji, name: readString(reaction.name) ?? '' },
						],
					]
				: []
		)
	)
}

export async function readChatMessages(response: Response) {
	const payload: unknown = await response.json()
	if (!isArray(payload)) throw new Error('Invalid chat message list')

	const messages: Array<ChatMessage> = []
	for (const value of payload) {
		if (!isObject(value) || typeof value.id !== 'string' || !value.id) continue
		const timestamp = readNumber(value.timestamp)
		if (timestamp === undefined) continue

		messages.push({
			id: value.id,
			timestamp,
			text: readString(value.text) ?? '',
			user: readString(value.user) ?? '',
			deviceId: readString(value.deviceId),
			authorId: readString(value.authorId),
			isAdmin: value.isAdmin === true,
			edited: value.edited === true,
			editedAt: readNumber(value.editedAt),
			attachment: readString(value.attachment) ?? null,
			replyTo: readString(value.replyTo) ?? null,
			reactions:
				typeof value.reactions === 'string'
					? value.reactions
					: readChatReactions(value.reactions),
		})
	}
	return messages
}
