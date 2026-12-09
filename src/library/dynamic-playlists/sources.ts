import { firstNonempty } from '../track-format.ts'
import type { PlaylistSource } from '../playlist-sources.ts'
import type { DynamicPlaylists, DynamicTrackSources } from './dependencies.ts'
import type { DynamicJob } from './types.ts'

export async function readSourceTracks(
	source: PlaylistSource,
	deps: DynamicTrackSources,
	localFilesMode: string,
	sortType?: string
) {
	const { uri } = source
	let tracks
	if (deps.uri.isPlaylistV1OrV2(uri)) {
		tracks = await deps.getPlaylistTracks(uri.split(':').at(-1) ?? '')
	} else if (deps.uri.isArtist(uri)) {
		const raw = await deps.getArtistTracks(uri)
		tracks =
			sortType === undefined
				? raw
				: await deps.prepareArtistTracks(raw, sortType)
	} else if (deps.isLikedSongsPage(uri)) {
		tracks = await deps.getLikedSongs()
	} else if (deps.isLocalFilesPage(uri)) {
		tracks = await deps.getLocalFilesTracks()
	} else if (deps.uri.isAlbum(uri)) {
		tracks = await deps.getAlbumTracks(uri.split(':')[2])
	} else if (
		source.type === 'folder' ||
		uri.includes('start-group') ||
		uri.includes(':folder:')
	) {
		tracks = await deps.getTracksFromFolder(uri)
	} else {
		return null
	}

	return tracks.some((track) => deps.uri.isLocal(track.uri))
		? deps.convertLocalTracks(tracks, localFilesMode)
		: tracks
}

export function filterTargetPlaylists(
	items: Array<PlaylistSource>,
	isPlaylist: (uri: string) => boolean
): Array<PlaylistSource> {
	const eligible: Array<PlaylistSource> = []
	for (const item of items) {
		if (item.type === 'folder') {
			const children = filterTargetPlaylists(item.children ?? [], isPlaylist)
			if (children.length > 0) eligible.push({ ...item, children })
		} else if (item.type === 'playlist' && item.uri && isPlaylist(item.uri)) {
			eligible.push(item)
		}
	}
	return eligible
}

export async function validateTargetPlaylist(
	selectedItems: Array<PlaylistSource>,
	currentJobId: string | null,
	jobs: Array<DynamicJob>,
	isPlaylist: (uri: string) => boolean,
	playlists: Pick<DynamicPlaylists, 'getUser' | 'getMetadata'>
) {
	const target = selectedItems.at(0)
	if (!target) throw new Error('Please select a target playlist.')
	if (!target.uri || !isPlaylist(target.uri)) {
		throw new Error(
			'Only Spotify playlists can be selected as a target playlist.'
		)
	}
	if (
		jobs.some(
			(job) => job.id !== currentJobId && job.targetPlaylistUri === target.uri
		)
	) {
		throw new Error(
			`"${firstNonempty(target.name) ?? 'This playlist'}" is already managed by another Dynamic Playlist job.`
		)
	}

	const [user, meta] = await Promise.all([
		playlists.getUser(),
		playlists.getMetadata(target.uri),
	])
	const userId = firstNonempty(user.username, user.id)
	const ownerUri = meta.owner?.uri ?? ''
	const ownerUsername = firstNonempty(
		meta.owner?.username,
		meta.owner?.id,
		ownerUri.split(':')[2]
	)
	const isOwner =
		userId && (ownerUsername === userId || ownerUri.includes(userId))
	if (!(isOwner || meta.collaborative || meta.canEdit || meta.canModify)) {
		throw new Error(
			'You can only select a playlist that you own or have permission to edit.'
		)
	}

	if (meta.name) target.name = meta.name
	const cover = meta.images?.at(-1)
	if (cover) target.coverUrl = cover.url
}
