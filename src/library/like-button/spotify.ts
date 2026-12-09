import { isRecord } from '../../spotify/storage.ts'
import { firstNonempty } from '../track-format.ts'
import type {
	LibraryChange,
	LibraryTrack,
	LikeButtonSpotify,
	PlayingTrack,
} from './dependencies.ts'
import { isLikeTrackUri } from './tracks.ts'

const collection = 'spotify:user:@me:collection'

type EventSource = {
	addListener?: (name: string, listener: (event: unknown) => void) => void
	removeListener?: (name: string, listener: (event: unknown) => void) => void
}

type EventsAPI = { getEvents?: () => EventSource | undefined }

type LikeButtonPlatform = {
	Session?: { username?: string }
	UserAPI?: { _user?: { username?: string } }
	LibraryAPI?: EventsAPI & {
		getTracks?: (options: {
			limit: number
		}) => Promise<
			| ReadonlyArray<LibraryTrack>
			| { items?: ReadonlyArray<LibraryTrack> }
			| null
		>
		add?: (options: { uris: Array<string> }) => Promise<unknown>
		remove?: (options: { uris: Array<string> }) => Promise<unknown>
	}
	PlaylistAPI?: EventsAPI & { resync?: (uri: string) => unknown }
	RootlistAPI?: EventsAPI
}

type LikeButtonPlayer = {
	data?: { item?: PlayingTrack | null }
	addEventListener: (name: string, listener: (event: unknown) => void) => void
	removeEventListener?: (
		name: string,
		listener: (event: unknown) => void
	) => void
}

function eventData(event: unknown) {
	return isRecord(event)
		? isRecord(event.data)
			? event.data
			: event
		: undefined
}

function readOperation(event: unknown) {
	const data = eventData(event)
	const operation = data?.operation
	if (operation !== 'add' && operation !== 'remove') return
	const items = Array.isArray(data?.items) ? (data.items as Array<unknown>) : []
	const uris = items
		.map((item) => (isRecord(item) ? item.uri : item))
		.filter(isLikeTrackUri)
	if (uris.length === 0) return
	const uri = typeof data?.uri === 'string' ? data.uri : ''
	const isCollection =
		uri.includes('collection') ||
		uri.includes('37i9dQZF1F5p3rmiWPIYgZ') ||
		uri.includes('tracks')
	return { isCollection, change: { uris, liked: operation === 'add' } }
}

function observe(
	api: EventsAPI | undefined,
	name: string,
	listener: (event: unknown) => void
) {
	try {
		const events = api?.getEvents?.()
		events?.addListener?.(name, listener)
		return () => events?.removeListener?.(name, listener)
	} catch {
		// Some Spotify builds do not expose the event emitter.
	}
}

export function createLikeButtonSpotify(
	{
		Platform: platform,
		Player: player,
	}: { Platform: LikeButtonPlatform; Player: LikeButtonPlayer },
	isSyntheticPlaylistUpdate: () => boolean
): LikeButtonSpotify {
	return {
		getAccount: () =>
			firstNonempty(
				platform.Session?.username,
				platform.UserAPI?._user?.username
			) ?? 'default',
		getPlayingTrack: () => player.data?.item,
		async readLibraryTracks() {
			const result = await platform.LibraryAPI?.getTracks?.({
				limit: Number.MAX_SAFE_INTEGER,
			})
			if (!result) return []
			if ('items' in result) return result.items ?? []
			return Array.isArray(result)
				? (result as ReadonlyArray<LibraryTrack>)
				: []
		},
		async setMembership(uri, liked) {
			const library = platform.LibraryAPI
			const update = liked ? library?.add : library?.remove
			if (!update) throw new Error('Spotify library action is unavailable')
			await update.call(library, { uris: [uri] })
		},
		resyncCollection() {
			try {
				void Promise.resolve(platform.PlaylistAPI?.resync?.(collection)).catch(
					() => undefined
				)
			} catch {
				// Resync is a best-effort refresh after the library action.
			}
		},
		onLibraryUpdate(listener: (change?: LibraryChange) => void) {
			const update = () => {
				if (!isSyntheticPlaylistUpdate()) listener()
			}
			const operation = (event: unknown) => {
				const result = readOperation(event)
				if (result) listener(result.isCollection ? result.change : undefined)
			}
			const stops = [
				observe(platform.PlaylistAPI, 'operation', operation),
				observe(platform.PlaylistAPI, 'update', update),
				observe(platform.RootlistAPI, 'update', update),
				observe(platform.LibraryAPI, 'update', update),
			]
			return () => {
				for (const stop of stops) stop?.()
			}
		},
		onSongChange(listener) {
			const onChange = (event: unknown) => {
				const item = eventData(event)?.item
				listener(
					isRecord(item) && typeof item.uri === 'string'
						? item.uri
						: (player.data?.item?.uri ?? undefined)
				)
			}
			player.addEventListener('songchange', onChange)
			return () => player.removeEventListener?.('songchange', onChange)
		},
	}
}
