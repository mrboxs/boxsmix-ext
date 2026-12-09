import type { LikeMetadata, TrackDetails } from './dependencies.ts'

export function createLikeMetadata(deps: LikeMetadata) {
	const fetching = new Map<string, Promise<TrackDetails | null | undefined>>()

	function fetchTrack(id: string) {
		const inFlight = fetching.get(id)
		if (inFlight) return inFlight
		const request = deps
			.fetchTrack(id)
			.catch(() => null)
			.finally(() => fetching.delete(id))
		fetching.set(id, request)
		return request
	}

	return {
		readTrack: (id: string) => deps.readTrack(id).catch(() => null),
		fetchTrack,
		getCoreIsrc: async (uri: string) => (await deps.fetchIsrcs([uri])).get(uri),
		searchIsrc: deps.searchIsrc,
	}
}

export type LikeTrackMetadata = ReturnType<typeof createLikeMetadata>
