import { isArray } from 'effect/Array'
import type { LikedTrack } from '../like-button/dependencies.ts'
import { getLikeTrackId } from '../like-button/tracks.ts'
import { normalizeArtistNames } from '../metadata/track-utils.ts'
import type { SourceLoadOptions } from '../playlist-actions/dependencies.ts'
import type { TrackIsrcMetadata } from '../track-details.ts'
import { firstNonempty } from '../track-format.ts'
import { hasSourceUri, sourceArtists, sourceDurationMs } from './rows.ts'
import type {
	SourceContents,
	SourceNotify,
	TrackSourceRow,
	TrackSourceRows,
} from './rows.ts'

const cacheLifetime = 2 * 60 * 1000

type LikedLookup = TrackIsrcMetadata & {
	uri?: string | null
	trackId?: string | null
	isrc?: string | null
	track?: TrackIsrcMetadata | null
}
type LikedSongsDependencies = {
	readCollection: () => Promise<SourceContents> | undefined
	readLibraryTracks: () => Promise<SourceContents | TrackSourceRows>
	isLocal: (uri: string) => boolean
	getAccount: () => string
	getLikedIsrcsSet: (
		tracks: ReadonlyArray<{ uri: string }>
	) => Promise<Set<string>>
	hasLikedTrack: (id: string) => boolean
	hasLikedIsrc: (isrc: string) => boolean
	notify: SourceNotify
}

function formatLikedTrack(
	row: TrackSourceRow & { uri: string },
	isLocal: (uri: string) => boolean
) {
	const { uri, album } = row
	const name = row.name ?? undefined
	const albumUri =
		firstNonempty(album?.uri) ??
		(album?.id ? `spotify:album:${album.id}` : null)
	const albumName = firstNonempty(album?.name) ?? 'Unknown Album'
	const artists = sourceArtists(row).map((artist) => ({
		...artist,
		id: artist.id ?? undefined,
		uri: artist.uri ?? undefined,
		name: artist.name ?? '',
	}))
	const durationMs =
		firstNonempty(
			sourceDurationMs(row.duration),
			row.duration_ms,
			row.durationMs
		) ?? 0
	const explicit = row.isExplicit === true ? true : (row.explicit ?? undefined)
	const isPlayable =
		row.isPlayable ?? row.playable ?? row.playability?.playable ?? true
	const trackNumber =
		firstNonempty(row.trackNumber, parseInt(String(album?.trackNumber), 10)) ??
		0
	const discNumber =
		firstNonempty(row.discNumber, parseInt(String(album?.discNumber), 10)) ?? 1

	return {
		uri,
		uid: firstNonempty(row.uid) ?? null,
		name,
		songTitle: name,
		albumUri,
		albumName,
		artistUris: artists.flatMap((artist) => (artist.uri ? [artist.uri] : [])),
		artists,
		artistName: firstNonempty(artists[0]?.name) ?? 'Unknown Artist',
		allArtists: normalizeArtistNames(artists),
		durationMilis: durationMs,
		durationMs,
		playcount: 0,
		playCount: 'N/A',
		popularity: null,
		releaseDate:
			firstNonempty(
				row.release?.isoString,
				row.releaseDate,
				album?.release_date
			) ?? null,
		addedAt: firstNonempty(row.addedAt) ?? null,
		explicit,
		trackNumber,
		discNumber,
		isPlayable,
		is_playable: isPlayable,
		track: {
			album: { id: albumUri ? albumUri.split(':')[2] : null, name: albumName },
			name,
			duration_ms: durationMs,
			id: isLocal(uri) ? uri : uri.split(':')[2],
			explicit,
			trackNumber,
			discNumber,
			isPlayable,
			is_playable: isPlayable,
		},
	}
}

type LikedSong = ReturnType<typeof formatLikedTrack>
type LikedRequest = {
	callers: Array<SourceLoadOptions | undefined>
	promise: Promise<Array<LikedSong> | null>
}

export function createLikedSongs({
	readCollection,
	readLibraryTracks,
	isLocal,
	getAccount,
	getLikedIsrcsSet,
	hasLikedTrack,
	hasLikedIsrc,
	notify,
}: LikedSongsDependencies) {
	let account: { username: string } | undefined
	let cachedSongs: { tracks: Array<LikedSong>; readAt: number } | undefined
	let activeRequest: LikedRequest | undefined
	let revision = 0
	let indexRevision = -1
	let likedUris: Set<string> | undefined
	let likedIsrcs: Set<string> | undefined

	function invalidate() {
		revision++
		cachedSongs = undefined
		activeRequest = undefined
	}

	function syncAccount() {
		const username = getAccount()
		if (account?.username === username) return account
		// Returning to the same username starts a new account session.
		account = { username }
		invalidate()
		likedUris = undefined
		likedIsrcs = undefined
		return account
	}

	function isFresh(snapshot: NonNullable<typeof cachedSongs>) {
		return Date.now() - snapshot.readAt < cacheLifetime
	}

	async function readLikedSongs(
		forceRefresh = false,
		options?: SourceLoadOptions
	) {
		const requestAccount = syncAccount()
		if (!forceRefresh && cachedSongs && isFresh(cachedSongs)) {
			return cachedSongs.tracks
		}
		if (activeRequest) {
			activeRequest.callers.push(options)
			return await activeRequest.promise
		}

		const callers = [options]
		let failure: { error: unknown } | undefined
		const loaded = (async () => {
			try {
				let rows: TrackSourceRows | undefined
				try {
					const collection = await readCollection()
					if (isArray(collection?.items)) rows = collection.items
				} catch {
					// Older clients expose Liked Songs through LibraryAPI instead.
				}
				if (syncAccount() !== requestAccount) return null
				if (!rows) {
					const library = await readLibraryTracks()
					if (syncAccount() !== requestAccount) return null
					rows = isArray<typeof library>(library)
						? library
						: (library?.items ?? [])
				}
				return rows
					.filter(hasSourceUri)
					.map((row) => formatLikedTrack(row, isLocal))
			} catch (error) {
				syncAccount()
				failure = { error }
				return null
			}
		})()

		const request: LikedRequest = {
			callers,
			promise: loaded.then((tracks) => {
				if (syncAccount() !== requestAccount) return null
				if (activeRequest === request) {
					activeRequest = undefined
					if (tracks) cachedSongs = { tracks, readAt: Date.now() }
				}
				// A caller can join the request between its failure and publication.
				if (failure && callers.some((caller) => !caller?.isCancelled())) {
					console.error('Error fetching liked songs:', failure.error)
					notify('Failed to fetch liked songs.', true)
				}
				return tracks
			}),
		}
		if (account === requestAccount) activeRequest = request
		return await request.promise
	}

	async function getLikedSongs(
		forceRefresh = false,
		options?: SourceLoadOptions
	) {
		return (await readLikedSongs(forceRefresh, options)) ?? []
	}

	async function ensureIndex() {
		syncAccount()
		while (
			indexRevision !== revision ||
			!cachedSongs ||
			!isFresh(cachedSongs)
		) {
			const readRevision = revision
			const liked = await readLikedSongs()
			syncAccount()
			if (readRevision !== revision) continue
			if (!liked) return
			const isrcs = await getLikedIsrcsSet(liked).catch(() => new Set<string>())
			syncAccount()
			if (readRevision !== revision) continue
			likedUris = new Set(
				liked.flatMap((song) => [song.uri, getLikeTrackId(song.uri)])
			)
			likedIsrcs = isrcs
			indexRevision = readRevision
			return
		}
	}

	function isTrackDirectlyLiked(track: LikedLookup | null | undefined) {
		if (!track) return false
		syncAccount()
		const uri =
			firstNonempty(track.uri) ??
			(track.trackId ? `spotify:track:${track.trackId}` : null)
		if (!uri) return false
		const id = getLikeTrackId(uri)
		return (
			likedUris?.has(uri) === true ||
			likedUris?.has(id) === true ||
			hasLikedTrack(id)
		)
	}

	function isTrackRecordingLiked(isrc: string) {
		syncAccount()
		return likedIsrcs?.has(isrc) === true || hasLikedIsrc(isrc)
	}

	function getTrackLikedRank(track: LikedLookup | null | undefined) {
		if (!track) return 0
		if (isTrackDirectlyLiked(track)) return 2
		const isrc = firstNonempty(
			track.isrc,
			track.track?.external_ids?.isrc,
			track.external_ids?.isrc
		)
		return isrc && isTrackRecordingLiked(isrc) ? 1 : 0
	}

	function isCachedLiked(uri: string) {
		return (
			isTrackDirectlyLiked({ uri }) ||
			Boolean(cachedSongs?.tracks.some((song) => song.uri === uri))
		)
	}

	function updateIndex(
		{ uri, trackId, isrc }: Pick<LikedTrack, 'uri' | 'trackId' | 'isrc'>,
		liked: boolean
	) {
		syncAccount()
		if (liked) {
			likedUris?.add(uri)
			likedUris?.add(trackId)
			if (isrc) likedIsrcs?.add(isrc)
		} else {
			likedUris?.delete(uri)
			likedUris?.delete(trackId)
			if (isrc && !hasLikedIsrc(isrc)) likedIsrcs?.delete(isrc)
		}
	}

	return {
		getLikedSongs,
		readLikedSongs,
		invalidate,
		ensureIndex,
		isTrackDirectlyLiked,
		isTrackRecordingLiked,
		getTrackLikedRank,
		isCachedLiked,
		updateIndex,
	}
}
