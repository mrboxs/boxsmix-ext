import type { PlaylistAPI, PlaylistMetadata, PlaylistRow } from './spicetify.ts'

export type PlaylistQuery = {
	trackExtensions?: Array<number>
	sort?: unknown
	offset?: number
	limit?: number
	filter?: string | number
	filterPredicates?: Array<unknown>
	descriptorFilter?: string | number
}

export type PlaylistItem = PlaylistRow & {
	album?: {
		uri?: string
		name?: string
		discNumber?: number
		trackNumber?: number
	}
	discNumber?: number
	trackNumber?: number
	release?: { isoString?: string; precision?: string }
}
export type PlaylistContents = {
	items: Array<PlaylistItem | null>
	totalLength?: number
	unfilteredTotalLength?: number
	offset?: number
	limit?: number
}

type DecorationPolicy = Record<string, unknown> & {
	track?: Record<string, unknown> & {
		track?: Record<string, unknown> & { extension?: Array<number> }
	}
}

type PlaylistChange = { uri?: string; operation?: string }
export type HostEvents<Event> = {
	addListener?: (
		event: string,
		listener: (payload: Event | { data: Event }) => void
	) => unknown
	removeListener?: (
		event: string,
		listener: (payload: Event | { data: Event }) => void
	) => unknown
	emit?: (event: string, payload: Event) => unknown
}

export function eventData<Event extends object>(
	event: Event | { data: Event }
): Event {
	return 'data' in event ? event.data : event
}

export type PlaylistContentsAPI = Pick<PlaylistAPI, 'move'> & {
	getContents: (
		uri: string,
		options?: PlaylistQuery
	) => Promise<PlaylistContents>
	getPlaylist?: (
		uri: string,
		metadataOptions?: unknown,
		contentsOptions?: PlaylistQuery
	) => Promise<{ contents?: PlaylistContents } | null | undefined>
	getMetadata: (uri: string) => Promise<
		| (PlaylistMetadata & {
				owner?: { username?: string; name?: string; uri?: string }
				images?: Array<{ url?: string }>
				totalLength?: number
		  })
		| null
		| undefined
	>
	getEvents?: () => HostEvents<PlaylistChange> | undefined
	_getPlaylistDecorationPolicies?: (
		...args: Array<unknown>
	) => DecorationPolicy | null | undefined
}

type CachedItems = {
	items: PlaylistContents['items']
	hasReleaseExt: boolean
	ts: number
}

type FetchOptions = {
	keepReleaseExt?: boolean
	forceRefresh?: boolean
	requireComplete?: boolean
}

export function createPlaylistContents(api: PlaylistContentsAPI) {
	const { getContents, getPlaylist, move } = api
	const cachedItems = new Map<string, CachedItems>()

	function invalidate(uri: string) {
		cachedItems.delete(uri)
	}

	function getRaw(uri: string, options?: PlaylistQuery) {
		return options === undefined
			? getContents.call(api, uri)
			: getContents.call(api, uri, options)
	}

	function withDecoration<Result>(
		read: () => Result,
		decorate: (
			policy: DecorationPolicy | null | undefined
		) => DecorationPolicy | null | undefined
	) {
		const original = api._getPlaylistDecorationPolicies
		if (!original) return read()
		api._getPlaylistDecorationPolicies = function (...args) {
			return decorate(original.apply(this, args))
		}
		try {
			// The client constructs the request synchronously before returning its promise.
			return read()
		} finally {
			api._getPlaylistDecorationPolicies = original
		}
	}

	function getFast(
		uri: string,
		options?: PlaylistQuery,
		keepReleaseExt = false
	) {
		return withDecoration(
			() => getRaw(uri, options),
			(policy) => {
				const track = policy?.track?.track
				if (!track || !Array.isArray(track.extension)) return policy
				const extension = keepReleaseExt
					? track.extension.filter((value: unknown) => value === 183)
					: []
				return {
					...policy,
					track: { ...policy.track, track: { ...track, extension } },
				}
			}
		)
	}

	async function getMinimal(uri: string, mode: 'tracks' | 'uid' = 'tracks') {
		if (api._getPlaylistDecorationPolicies) {
			try {
				const result = await withDecoration(
					() => getRaw(uri),
					(policy) =>
						mode === 'uid'
							? {
									...policy,
									playlist: { link: true, totalLength: true, extension: [] },
									track: {
										track: { link: true, isLocal: true, extension: [] },
										rowId: true,
									},
									episode: {
										episode: { link: true, extension: [] },
										rowId: true,
									},
									item: {
										uri: true,
										extensionPolicy: [],
										collectionState: false,
										rowId: true,
									},
								}
							: {
									...policy,
									playlist: {
										link: true,
										totalLength: true,
										length: true,
										loaded: true,
										extension: [],
									},
									track: {
										track: {
											link: true,
											name: true,
											length: true,
											playable: true,
											isAvailableInMetadataCatalogue: true,
											locallyPlayable: true,
											playableLocalTrack: true,
											discNumber: true,
											trackNumber: true,
											isExplicit: true,
											isLocal: true,
											playableTrackLink: true,
											extension: [],
										},
										rowId: true,
										addTime: true,
										localFile: true,
										album: {
											album: {
												link: true,
												name: true,
												covers: false,
												year: false,
											},
										},
										artist: {
											link: true,
											name: true,
											isVariousArtists: false,
											portraits: false,
										},
									},
									episode: { episode: { link: true, extension: [] } },
									item: {
										uri: true,
										extensionPolicy: [],
										collectionState: false,
										rowId: false,
										addTime: false,
									},
								}
				)
				if (Array.isArray(result.items)) return result
			} catch (error) {
				console.warn(
					'[BoxsMix] Minimal playlist fetch failed, falling back to full getContents',
					error
				)
			}
		}
		return getRaw(uri)
	}

	async function getFastMetadata(uri: string) {
		if (api._getPlaylistDecorationPolicies) {
			try {
				const metadata = await withDecoration(
					() => api.getMetadata(uri),
					(policy) => ({
						...policy,
						playlist: {
							link: true,
							name: true,
							description: true,
							totalLength: true,
							length: true,
							unrangedLength: true,
							numberOfTracks: true,
							picture: true,
							ownedBySelf: true,
							owner: { username: true, link: true, name: true },
							extension: [],
						},
					})
				)
				if (metadata) return metadata
			} catch (error) {
				console.warn(
					'[BoxsMix] Fast playlist metadata failed, falling back',
					error
				)
			}
		}
		return api.getMetadata(uri)
	}

	function getCached(uri: string, requireReleaseExt = false) {
		const entry = cachedItems.get(uri)
		if (!entry) return
		if (Date.now() - entry.ts >= 3 * 60 * 1000) {
			invalidate(uri)
			return
		}
		if (requireReleaseExt && !entry.hasReleaseExt) return
		invalidate(uri)
		cachedItems.set(uri, entry)
		return entry.items
	}

	function checkLength(uri: string, length: number) {
		const entry = cachedItems.get(uri)
		if (entry && entry.items.length !== length) invalidate(uri)
	}

	async function fetchAll(
		uri: string,
		options?: PlaylistQuery | null,
		isCancelled = () => false,
		{
			keepReleaseExt = false,
			forceRefresh = false,
			requireComplete = false,
		}: FetchOptions = {}
	) {
		if (!options && !forceRefresh) {
			const cached = getCached(uri, keepReleaseExt)
			if (cached) return cached
		}

		const query = options ? { ...options, offset: 0, limit: 10000 } : undefined
		if (query) delete query.sort
		const first = await getFast(uri, query, keepReleaseExt)
		if (isCancelled()) return null
		const items = Array.isArray(first.items) ? [...first.items] : []
		const total = first.totalLength ?? items.length
		if (items.length > 0 && items.length < total) {
			const limit = Math.max(items.length, 500)
			while (items.length < total && !isCancelled()) {
				const page = await getFast(
					uri,
					{ ...query, offset: items.length, limit },
					keepReleaseExt
				)
				if (isCancelled()) return null
				if (page.items.length === 0) break
				items.push(...page.items)
			}
		}
		if (isCancelled()) return null
		if (
			requireComplete &&
			(!Array.isArray(first.items) || items.length !== total)
		) {
			throw new Error('Could not read the full playlist contents.')
		}
		if (!options && items.length > 0) {
			invalidate(uri)
			cachedItems.set(uri, {
				items,
				hasReleaseExt: keepReleaseExt,
				ts: Date.now(),
			})
			if (cachedItems.size > 4) {
				const oldest = cachedItems.keys().next().value
				if (oldest) invalidate(oldest)
			}
		}
		return items
	}

	return {
		getRaw,
		getMinimal,
		getFastMetadata,
		getCached,
		checkLength,
		fetchAll,
		invalidate,
		originals: { getContents, getPlaylist, move },
	}
}
