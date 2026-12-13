import { isArray } from 'effect/Array'
import type { BoxsmixHost } from '../../spotify/host.ts'
import { wait } from '../effects.ts'
import { normalizeArtistNames } from '../metadata/track-utils.ts'
import type {
	PlaylistSources,
	SourceLoadOptions,
} from '../playlist-actions/dependencies.ts'
import { errorMessage } from '../playlist-actions/types.ts'
import { firstNonempty } from '../track-format.ts'
import { hasSourceUri, sourceArtists, sourceDurationMs } from './rows.ts'
import type { SourceContents, SourceNotify, TrackSourceRow } from './rows.ts'

const maxAttempts = 5

type RootlistItem = {
	uri: string
	type: string
	name?: string
	items?: ReadonlyArray<RootlistItem | null> | null
}
type PlaylistLoadOptions = Partial<SourceLoadOptions> & {
	silent?: boolean
	includeArtists?: boolean
}
type PlaylistSourceDependencies = {
	uriApi: Pick<BoxsmixHost['URI'], 'isLocal' | 'isPlaylistV1OrV2'>
	readPlaylistContents: (uri: string) => Promise<SourceContents>
	readRootlistItems: () => Promise<ReadonlyArray<RootlistItem | null>>
	notify: SourceNotify
}

function formatPlaylistTrack(
	row: TrackSourceRow & { uri: string },
	isLocal: boolean,
	includeArtists = false
) {
	const { uri, uid, album } = row
	if (!album || !row.artists || row.duration == null) {
		throw new Error('Playlist track metadata is incomplete')
	}
	const name = row.name ?? undefined
	const artists = sourceArtists(row)
	const durationMs = sourceDurationMs(row.duration)
	const explicit = row.isExplicit === true ? true : (row.explicit ?? undefined)
	const isPlayable =
		row.isPlayable ?? row.playable ?? row.playability?.playable ?? true
	const trackNumber = firstNonempty(album.trackNumber, row.trackNumber) ?? 0
	const discNumber = firstNonempty(row.discNumber, album.discNumber) ?? 1

	return {
		uri,
		uid,
		name,
		albumUri: album.uri,
		albumName: album.name ?? undefined,
		artistUris: artists.map((artist) => artist.uri),
		allArtists: normalizeArtistNames(artists),
		artistName: artists[0]?.name ?? undefined,
		durationMilis: durationMs,
		durationMs,
		playcount: 0,
		popularity: 0,
		releaseDate: 0,
		addedAt: row.addedAt,
		trackNumber,
		discNumber,
		explicit,
		isPlayable,
		is_playable: isPlayable,
		track: {
			album: { id: album.uri ? album.uri.split(':')[2] : null },
			...(includeArtists && {
				artists: artists.map((artist) => ({
					...artist,
					name: artist.name ?? '',
				})),
			}),
			name,
			duration_ms: durationMs,
			id: isLocal ? uri : uri.split(':')[2],
			explicit,
			trackNumber,
			discNumber,
			isPlayable,
			is_playable: isPlayable,
		},
	}
}

function findFolderItems(
	items: ReadonlyArray<RootlistItem | null>,
	uri: string
): ReadonlyArray<RootlistItem | null> | undefined {
	for (const item of items) {
		if (!item) continue
		if (item.uri === uri) return item.items ?? []
		if (item.type === 'folder' && item.items) {
			const found = findFolderItems(item.items, uri)
			if (found) return found
		}
	}
}

type PlaylistTrack = ReturnType<typeof formatPlaylistTrack>

export function createPlaylistTrackSources({
	uriApi,
	readPlaylistContents,
	readRootlistItems,
	notify,
}: PlaylistSourceDependencies) {
	async function loadPlaylistTracks(
		playlistUri: string,
		options: PlaylistLoadOptions | null
	) {
		for (let attempt = 1; attempt <= maxAttempts; attempt++) {
			if (options?.isCancelled?.()) return []
			try {
				const contents = await readPlaylistContents(playlistUri)
				if (options?.isCancelled?.()) return []
				if (!isArray(contents?.items)) {
					throw new Error('Failed to fetch playlist contents')
				}

				const tracks: Array<PlaylistTrack> = []
				for (const row of contents.items) {
					if (!hasSourceUri(row)) continue
					const local = uriApi.isLocal(row.uri)
					if (!row.uri.startsWith('spotify:track:') && !local) continue
					try {
						tracks.push(
							formatPlaylistTrack(row, local, options?.includeArtists)
						)
					} catch {
						if (!options?.isCancelled?.() && !options?.silent) {
							notify('Error processing some tracks. Please try again.', true)
						}
					}
				}
				if (tracks.length > 0) return tracks
				throw new Error('No valid tracks found in playlist')
			} catch (error) {
				if (options?.isCancelled?.()) return []
				console.error(
					`Error fetching playlist tracks (Attempt ${attempt}/${maxAttempts}):`,
					error
				)
				if (attempt === maxAttempts) {
					console.error(
						`Failed to fetch playlist tracks after ${maxAttempts} attempts.`
					)
					throw error
				}
				await wait(1000 * 2 ** (attempt - 1))
			}
		}
		return []
	}

	async function getPlaylistTracks(
		idOrUri: string,
		options: PlaylistLoadOptions | null = null
	) {
		try {
			if (typeof idOrUri !== 'string' || !idOrUri) {
				throw new Error('Invalid playlist format')
			}
			const uri =
				idOrUri.startsWith('spotify:') && uriApi.isPlaylistV1OrV2(idOrUri)
					? idOrUri
					: `spotify:playlist:${idOrUri}`
			const tracks = await loadPlaylistTracks(uri, options)
			return options?.isCancelled?.() ? [] : tracks
		} catch (error) {
			if (options?.isCancelled?.() || options?.silent) return []
			console.error('Error in getPlaylistTracks:', error)
			notify(
				`Failed to fetch playlist tracks: ${errorMessage(error)}. Please try again.`,
				true
			)
			return []
		}
	}

	async function getTracksFromFolder(folderUri: string) {
		try {
			const items = findFolderItems(await readRootlistItems(), folderUri)
			const tracks: Array<PlaylistTrack> = []

			async function appendFolderTracks(
				children: ReadonlyArray<RootlistItem | null>
			) {
				for (const child of children) {
					if (child?.type === 'playlist') {
						try {
							tracks.push(...(await getPlaylistTracks(child.uri)))
						} catch (error) {
							console.warn(
								`Failed to fetch tracks from playlist ${child.name} inside folder`,
								error
							)
						}
					} else if (child?.type === 'folder' && child.items) {
						await appendFolderTracks(child.items)
					}
				}
			}

			if (items) await appendFolderTracks(items)
			return tracks
		} catch (error) {
			console.error('Error getting tracks from folder:', error)
			return []
		}
	}

	const sources = {
		getPlaylistTracks,
		getTracksFromFolder,
		getPlaylistTracksWithArtists: (idOrUri: string) =>
			getPlaylistTracks(idOrUri, { includeArtists: true }),
	}
	return sources satisfies Pick<
		PlaylistSources,
		'getPlaylistTracks' | 'getTracksFromFolder'
	>
}
