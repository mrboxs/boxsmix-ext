import { updateSources } from '../../../shared/api/updates.ts'
import type { UpdateFeed } from '../../../shared/api/updates.ts'
import { boxsmixApi, requestBackend } from '../backend.ts'
import { request } from '../effects.ts'

export async function requestUpdate(feed: UpdateFeed) {
	const options: RequestInit = {
		cache: 'no-store',
		signal: AbortSignal.timeout(10000),
	}
	if (boxsmixApi) {
		const response = await requestBackend(
			`${boxsmixApi}/updates/${feed}`,
			options
		)
		// Older Workers do not have update endpoints yet.
		if (response.status !== 404) return response
	}
	return request(updateSources[feed], options)
}
