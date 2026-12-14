import { createCurrentView } from '../../spotify/current-view.ts'
import type { createPlaylistContents } from '../../spotify/playlist-contents.ts'
import type { createLibraryMetadata } from '../metadata/services.ts'
import type { PlaylistSources } from '../playlist-actions/dependencies.ts'
import type { LibrarySpotify } from '../spotify.ts'
import { createLikedSongs } from './liked-songs.ts'
import { createLocalFilesSource } from './local-files.ts'
import { createSourceNames } from './names.ts'
import { createPlaylistTrackSources } from './playlists.ts'

type PlaylistContents = ReturnType<typeof createPlaylistContents>
type LikedSongsDependencies = Parameters<typeof createLikedSongs>[0]
type LibraryTrackSourceDependencies = Pick<
	LikedSongsDependencies,
	| 'notify'
	| 'getAccount'
	| 'getLikedIsrcsSet'
	| 'hasLikedTrack'
	| 'hasLikedIsrc'
> & {
	spotify: LibrarySpotify
	getPlaylistContents: () => PlaylistContents
	getRootlistItems: Parameters<
		typeof createPlaylistTrackSources
	>[0]['readRootlistItems']
	getAlbumTracks: ReturnType<
		typeof createLibraryMetadata
	>['albums']['getAlbumTracks']
}

export function createLibraryTrackSources({
	spotify,
	getPlaylistContents,
	getRootlistItems,
	getAlbumTracks,
	getAccount,
	getLikedIsrcsSet,
	hasLikedTrack,
	hasLikedIsrc,
	notify,
}: LibraryTrackSourceDependencies) {
	const { URI, Platform } = spotify
	const view = createCurrentView(
		URI,
		() => Platform.History?.location?.pathname
	)
	const names = createSourceNames({
		Spicetify: spotify,
		isLikedSongsPage: view.isLikedSongsPage,
		isLocalFilesPage: view.isLocalFilesPage,
		getPlaylistMetadata: (uri) => getPlaylistContents().getFastMetadata(uri),
	})
	const {
		getPlaylistTracks,
		getTracksFromFolder,
		getPlaylistTracksWithArtists,
	} = createPlaylistTrackSources({
		uriApi: URI,
		readPlaylistContents: (uri) =>
			getPlaylistContents().getMinimal(uri, 'tracks'),
		readRootlistItems: getRootlistItems,
		notify,
	})
	const getLocalFilesTracks = createLocalFilesSource(
		() => Platform.LocalFilesAPI.getTracks(),
		notify
	)
	const likedSongs = createLikedSongs({
		readCollection: () =>
			Platform.PlaylistAPI.getContents('spotify:user:@me:collection'),
		readLibraryTracks: () =>
			Platform.LibraryAPI.getTracks({ limit: Number.MAX_SAFE_INTEGER }),
		isLocal: (uri) => URI.isLocal(uri),
		getAccount,
		getLikedIsrcsSet,
		hasLikedTrack,
		hasLikedIsrc,
		notify,
	})
	const sources = {
		...view,
		uri: URI,
		getPlaylistTracks,
		getTracksFromFolder,
		getLikedSongs: likedSongs.getLikedSongs,
		getLocalFilesTracks,
		getAlbumTracks,
	} satisfies PlaylistSources
	return { sources, names, likedSongs, getPlaylistTracksWithArtists }
}
