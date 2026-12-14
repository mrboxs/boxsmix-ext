import { request } from './effects.ts'

declare const __BOXSMIX_API_URL__: string

export const boxsmixApi =
	typeof __BOXSMIX_API_URL__ === 'string' ? __BOXSMIX_API_URL__ : ''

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
