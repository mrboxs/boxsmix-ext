import { fail } from '../http.ts'

export const messageId = /^[0-9a-f-]{36}$/i

export function parseField(value: unknown): unknown {
	if (!value) return null
	if (typeof value !== 'string') fail(400, 'Invalid message')
	try {
		return JSON.parse(value)
	} catch {
		return fail(400, 'Invalid message')
	}
}
