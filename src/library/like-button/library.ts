import { isRecord } from '../../spotify/storage.ts'
import { firstNonempty } from '../track-format.ts'
import type {
	LibraryChange,
	LikeLibraryDependencies,
	LikedTrack,
	TrackMembership,
} from './dependencies.ts'
import { getLikeTrackId, isLikeTrackUri, toLikedTrack } from './tracks.ts'

const saveDelay = 600
const refreshDelay = 800
const syncInterval = 600_000

function readCachedTracks(value: unknown) {
	const tracks: Array<LikedTrack> = []
	if (!Array.isArray(value)) return tracks
	for (const item of value as Array<unknown>) {
		if (!isRecord(item) || !isLikeTrackUri(item.uri)) continue
		const track = toLikedTrack({
			uri: item.uri,
			name: typeof item.name === 'string' ? item.name : undefined,
			album: {
				id: typeof item.albumId === 'string' ? item.albumId : null,
				name: typeof item.albumName === 'string' ? item.albumName : null,
			},
			external_ids: { isrc: typeof item.isrc === 'string' ? item.isrc : null },
		})
		if (!track) continue
		const artists: ReadonlyArray<unknown> = Array.isArray(item.artistIds)
			? item.artistIds
			: []
		track.artistIds = artists.filter(
			(id): id is string => typeof id === 'string' && Boolean(id)
		)
		tracks.push(track)
	}
	return tracks
}

function makeEntry(track: TrackMembership, previous?: LikedTrack): LikedTrack {
	return {
		uri: track.uri,
		trackId: getLikeTrackId(track.uri),
		name: firstNonempty(track.name, previous?.name) ?? 'Track',
		albumId: firstNonempty(track.albumId, previous?.albumId) ?? null,
		albumName: firstNonempty(track.albumName, previous?.albumName) ?? 'Album',
		isrc: track.uri.startsWith('spotify:local:')
			? null
			: (firstNonempty(track.isrc, previous?.isrc) ?? null),
		artistIds: track.artistIds?.length
			? track.artistIds
			: (previous?.artistIds ?? []),
	}
}

function createAccountLibrary(
	account: string,
	deps: LikeLibraryDependencies,
	emit: () => void
) {
	const cacheKey = `liked_songs_cache_${account}`
	const byId = new Map<string, LikedTrack>()
	const byIsrc = new Map<string, Map<string, LikedTrack>>()
	const changed = new Map<string, number>()
	let revision = 0
	let active = true
	let syncing = false
	let needsRefresh = false
	let refreshTimer: ReturnType<typeof setTimeout> | undefined
	let saveTimer: ReturnType<typeof setTimeout> | undefined
	let unsubscribe: (() => void) | undefined

	const current = () => active && deps.spotify.getAccount() === account

	function unlink(id: string) {
		const isrc = byId.get(id)?.isrc
		if (isrc) {
			const tracks = byIsrc.get(isrc)
			tracks?.delete(id)
			if (tracks?.size === 0) byIsrc.delete(isrc)
		}
		byId.delete(id)
	}

	function put(track: LikedTrack) {
		unlink(track.trackId)
		byId.set(track.trackId, track)
		if (!track.isrc) return
		let tracks = byIsrc.get(track.isrc)
		if (!tracks) {
			tracks = new Map()
			byIsrc.set(track.isrc, tracks)
		}
		tracks.set(track.trackId, track)
	}

	function matches(
		isrc: string | null | undefined,
		artistIds: ReadonlyArray<string>
	) {
		const tracks = isrc ? byIsrc.get(isrc) : undefined
		return tracks
			? [...tracks.values()].filter(
					(track) =>
						artistIds.length === 0 ||
						track.artistIds.length === 0 ||
						track.artistIds.some((id) => artistIds.includes(id))
				)
			: []
	}

	function flushCache() {
		clearTimeout(saveTimer)
		saveTimer = undefined
		void deps.cache.save(cacheKey, [...byId.values()]).catch(() => undefined)
	}

	function scheduleSave() {
		clearTimeout(saveTimer)
		saveTimer = setTimeout(flushCache, saveDelay)
	}

	function record(track: TrackMembership, liked: boolean) {
		const entry = makeEntry(track, byId.get(getLikeTrackId(track.uri)))
		changed.set(entry.trackId, ++revision)
		if (liked) put(entry)
		else unlink(entry.trackId)
		deps.onMembershipChanged(entry, liked)
		scheduleSave()
	}

	function setDetails(track: TrackMembership) {
		const previous = byId.get(getLikeTrackId(track.uri))
		if (!previous || !current()) return
		const next = makeEntry(track, previous)
		if (
			next.name === previous.name &&
			next.albumId === previous.albumId &&
			next.albumName === previous.albumName &&
			next.isrc === previous.isrc &&
			next.artistIds.join(',') === previous.artistIds.join(',')
		) {
			return
		}
		put(next)
		scheduleSave()
		emit()
	}

	function reconcile(tracks: ReadonlyArray<LikedTrack>, startedAt: number) {
		const next = new Map<string, LikedTrack>()
		for (const track of tracks) {
			const old = byId.get(track.trackId)
			// Keep a membership change that arrived while the snapshot was loading.
			if ((changed.get(track.trackId) ?? 0) > startedAt) continue
			next.set(track.trackId, {
				...track,
				isrc: track.isrc ?? old?.isrc ?? null,
				artistIds:
					track.artistIds.length > 0 ? track.artistIds : (old?.artistIds ?? []),
			})
		}
		for (const [id, updatedAt] of changed) {
			const track = byId.get(id)
			if (updatedAt > startedAt && track) next.set(id, track)
		}
		byId.clear()
		byIsrc.clear()
		for (const track of next.values()) put(track)
		emit()
	}

	function scheduleRefresh(delay = refreshDelay) {
		if (!current()) return
		clearTimeout(refreshTimer)
		refreshTimer = setTimeout(() => {
			refreshTimer = undefined
			void refresh()
		}, delay)
	}

	async function populateIsrcs(tracks: ReadonlyArray<LikedTrack>) {
		const missing = tracks.filter(
			(track) => !track.isrc && !track.uri.startsWith('spotify:local:')
		)
		if (missing.length === 0) return

		const cached = await deps.metadata.readCachedIsrcs(
			missing.map(({ trackId }) => trackId)
		)
		const remaining = missing.filter((track) => {
			track.isrc = cached.get(track.trackId) ?? null
			return !track.isrc
		})
		for (let index = 0; index < remaining.length && current(); index += 500) {
			const batch = remaining.slice(index, index + 500)
			try {
				const fetched = await deps.metadata.fetchIsrcs(
					batch.map(({ uri }) => uri)
				)
				for (const track of batch) track.isrc = fetched.get(track.uri) ?? null
			} catch {
				// Direct membership is available even when ISRC lookup fails.
			}
		}
	}

	async function refresh() {
		if (!current()) return
		if (syncing) {
			needsRefresh = true
			return
		}
		syncing = true
		const startedAt = revision
		let nextRefresh = syncInterval
		try {
			const items = await deps.readLikedSongs()
			if (!current()) return
			if (!items) {
				nextRefresh = 30_000
				return
			}
			if (
				(items.length === 0 && byId.size > 20) ||
				(items.length < 10 && byId.size > 100)
			) {
				console.warn(
					'[BoxsMix] Liked tracks sync returned suspicious item count while cache has items. Aborting sync.'
				)
				nextRefresh = 60_000
				return
			}
			const fresh = items
				.map(toLikedTrack)
				.filter((track) => track !== undefined)
			for (const track of fresh) {
				track.isrc ??= byId.get(track.trackId)?.isrc ?? null
			}
			await populateIsrcs(fresh).catch(() => undefined)
			if (!current()) return
			reconcile(fresh, startedAt)
			for (const [id, updatedAt] of changed) {
				if (updatedAt <= startedAt) changed.delete(id)
			}
			scheduleSave()
		} catch {
			nextRefresh = 30_000
		} finally {
			syncing = false
			if (needsRefresh) {
				needsRefresh = false
				scheduleRefresh(1000)
			} else if (refreshTimer === undefined) {
				scheduleRefresh(nextRefresh)
			}
		}
	}

	function onUpdate(change?: LibraryChange) {
		if (!current()) return
		deps.invalidateLikedSongs()
		if (change) {
			for (const uri of change.uris) record({ uri }, change.liked)
			emit()
		}
		scheduleRefresh()
	}

	async function start() {
		syncing = true
		const startedAt = revision
		unsubscribe = deps.spotify.onLibraryUpdate(onUpdate)
		try {
			let cached: Array<LikedTrack> = []
			try {
				cached = readCachedTracks(await deps.cache.load(cacheKey))
			} catch {
				// Spotify can provide direct membership while the cache is unavailable.
			}
			if (!current()) return
			const tracks =
				cached.length > 0
					? cached
					: (await deps.spotify.readLibraryTracks())
							.map(toLikedTrack)
							.filter((track) => track !== undefined)
			if (current() && tracks.length > 0) reconcile(tracks, startedAt)
		} catch {
			// The regular collection sync still runs when startup data is unavailable.
		} finally {
			syncing = false
		}
		await refresh()
	}

	return {
		account,
		byId,
		byIsrc,
		matches,
		record,
		setDetails,
		scheduleRefresh,
		start,
		stop() {
			active = false
			unsubscribe?.()
			clearTimeout(refreshTimer)
			if (saveTimer !== undefined) flushCache()
		},
	}
}

export function createLikedLibrary(deps: LikeLibraryDependencies) {
	const listeners = new Set<() => void>()
	const pending = new Map<string, Promise<void>>()
	let state: ReturnType<typeof createAccountLibrary> | undefined
	const publish = () => listeners.forEach((listener) => listener())

	function stop() {
		state?.stop()
		state = undefined
		publish()
	}

	function start() {
		const account = deps.spotify.getAccount()
		if (state?.account === account) return
		stop()
		state = createAccountLibrary(account, deps, publish)
		void state.start()
	}

	function currentState() {
		return state?.account === deps.spotify.getAccount() ? state : undefined
	}

	function recordChanges(
		tracks: ReadonlyArray<TrackMembership>,
		liked: boolean
	) {
		deps.invalidateLikedSongs()
		const current = currentState()
		for (const track of tracks) {
			if (current) current.record(track, liked)
			else deps.onMembershipChanged(makeEntry(track), liked)
		}
		publish()
		current?.scheduleRefresh()
		deps.spotify.resyncCollection()
	}

	function setMembership(track: TrackMembership, liked: boolean) {
		const account = deps.spotify.getAccount()
		const key = `${account}:${track.uri}`
		const previous = pending.get(key)
		const write = async () => {
			if (account !== deps.spotify.getAccount()) return
			await deps.spotify.setMembership(track.uri, liked)
			if (account === deps.spotify.getAccount()) recordChanges([track], liked)
		}
		const action = previous
			? previous.catch(() => undefined).then(write)
			: write()
		pending.set(key, action)
		return action.finally(() => {
			if (pending.get(key) === action) pending.delete(key)
		})
	}

	return {
		start,
		stop,
		get: (id: string) => currentState()?.byId.get(id),
		has: (id: string) => currentState()?.byId.has(id) ?? false,
		hasIsrc: (isrc: string) => currentState()?.byIsrc.has(isrc) ?? false,
		matches: (
			isrc: string | null | undefined,
			artistIds: ReadonlyArray<string>
		) => currentState()?.matches(isrc, artistIds) ?? [],
		setDetails: (track: TrackMembership) => currentState()?.setDetails(track),
		subscribe(listener: () => void) {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		recordChanges,
		setMembership,
		isPending: (uri: string) =>
			pending.has(`${deps.spotify.getAccount()}:${uri}`),
	}
}

export type LikedLibrary = ReturnType<typeof createLikedLibrary>
