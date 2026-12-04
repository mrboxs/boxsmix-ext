import { isRecord } from '../storage.ts'
import { request } from './effects.ts'

export async function generateGeminiContent(
	apiKey: string,
	model: string,
	contents: string
) {
	const url =
		'https://generativelanguage.googleapis.com/v1beta/models/' +
		encodeURIComponent(model) +
		':generateContent'
	const response = await request(url, {
		method: 'POST',
		redirect: 'error',
		headers: {
			'Content-Type': 'application/json',
			'x-goog-api-key': apiKey,
		},
		body: JSON.stringify({
			contents: [{ role: 'user', parts: [{ text: contents }] }],
		}),
	})
	const data: unknown = await response.json().catch(() => null)
	if (!response.ok) {
		const error = isRecord(data) ? data.error : null
		throw Object.assign(
			new Error(
				isRecord(error) && typeof error.message === 'string'
					? error.message
					: `Gemini returned HTTP ${response.status}`
			),
			{ status: response.status }
		)
	}
	if (!isRecord(data)) throw new Error('Invalid Gemini response')

	const candidate: unknown = Array.isArray(data.candidates)
		? data.candidates[0]
		: null
	const content = isRecord(candidate) ? candidate.content : null
	const parts: ReadonlyArray<unknown> =
		isRecord(content) && Array.isArray(content.parts) ? content.parts : []
	const text = parts
		.flatMap((part) =>
			isRecord(part) && part.thought !== true && typeof part.text === 'string'
				? [part.text]
				: []
		)
		.join('')
	const feedback = data.promptFeedback
	const promptFeedback =
		isRecord(feedback) && typeof feedback.blockReason === 'string'
			? { blockReason: feedback.blockReason }
			: undefined
	return { text, promptFeedback }
}
