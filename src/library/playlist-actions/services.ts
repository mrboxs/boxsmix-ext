import type { BoxsmixHost } from '../../spotify/host.ts'
import {
	getSpotifyTransport,
	getWebpackService,
} from '../../spotify/metadata/client.ts'
import { wait } from '../effects.ts'
import type { LibraryPreferences } from '../settings-backup/preferences.ts'
import { createLocalTrackActions } from './local-tracks.ts'
import { createPlaylistWrites } from './playlists.ts'
import { createPlaylistQueue } from './queue.ts'
import type { QueuePlayerAPI } from './queue.ts'
import { createPlaylistReorder } from './reorder.ts'
import type { Notify } from './types.ts'

type WriteDependencies = Parameters<typeof createPlaylistWrites>[0]
type PlaylistHost = Pick<BoxsmixHost, 'URI'> & {
	Platform: NonNullable<Parameters<typeof getSpotifyTransport>[0]> & {
		PlaylistAPI: WriteDependencies['api']
		RootlistAPI?: ReturnType<WriteDependencies['getRootlist']>
		CosmosAsync?: ReturnType<WriteDependencies['getPlatformRootlistRequests']>
		PlayerAPI?: QueuePlayerAPI
	}
	CosmosAsync?: ReturnType<WriteDependencies['getRootlistRequests']>
	Player: Parameters<typeof createPlaylistQueue>[0]['player']
}
type PlaylistServiceDependencies = {
	Spicetify: PlaylistHost
	getPlaylistContents: () => WriteDependencies['contents']
	clearViewSort: WriteDependencies['clearViewSort']
	getPath: () => string
	pushPath: WriteDependencies['pushPath']
	setPermission: WriteDependencies['setPermission']
	preferences: Pick<
		LibraryPreferences,
		| 'createPlaylistPrivate'
		| 'changeDescriptionOnCreate'
		| 'placePlaylistsInFolder'
		| 'boxsmixFolderName'
		| 'openPlaylistAfterSortEnabled'
		| 'useEnergyWaveShuffle'
	>
	search: Parameters<typeof createLocalTrackActions>[0]['search']
	notify: Notify
}

export function createPlaylistServices({
	Spicetify,
	getPlaylistContents,
	clearViewSort,
	getPath,
	pushPath,
	setPermission,
	preferences,
	search,
	notify,
}: PlaylistServiceDependencies) {
	const { URI, Platform } = Spicetify
	const { PlaylistAPI } = Platform
	const isLocal = (uri: string) => URI.isLocal(uri)

	async function refreshCurrentPlaylist() {
		const path = getPath()
		pushPath('/library')
		await wait(500)
		pushPath(path)
	}

	const playlists = createPlaylistWrites({
		api: PlaylistAPI,
		contents: {
			fetchAll: (...args) => getPlaylistContents().fetchAll(...args),
			invalidate: (uri) => getPlaylistContents().invalidate(uri),
		},
		clearViewSort,
		getRootlist: () => Platform.RootlistAPI,
		getRootlistRequests: () => Spicetify.CosmosAsync,
		getPlatformRootlistRequests: () => Platform.CosmosAsync,
		setPermission,
		getSettings: () => ({
			privatePlaylist: preferences.createPlaylistPrivate,
			changeDescriptionOnCreate: preferences.changeDescriptionOnCreate,
			placeInFolder: preferences.placePlaylistsInFolder,
			folderName: preferences.boxsmixFolderName,
			openAfterSort: preferences.openPlaylistAfterSortEnabled,
		}),
		isLocal,
		toPlaylistPath: (uri) => URI.fromString(uri)?.toURLPath(true),
		pushPath,
		decodeDescription: (description) => {
			const textArea = document.createElement('textarea')
			textArea.innerHTML = description
			return textArea.value
		},
		notify,
	})
	const reorder = createPlaylistReorder({
		playlists,
		isLocal,
		getFastMove: () => {
			const PlaylistService = getWebpackService(
				'spotify.playlist_esperanto.proto.PlaylistService'
			)
			if (!PlaylistService) return undefined
			const transport = getSpotifyTransport(Platform)
			if (!transport) return undefined
			const client = new PlaylistService(transport)
			return (uri, rows) =>
				client.modify({
					uri,
					request: {
						operation: 'move',
						before: 'start',
						after: '',
						name: '',
						playlist: false,
						uris: [],
						rows,
						contents: false,
						itemId: '',
						attributesToClear: [],
						createItemKind: 0,
					},
				})
		},
		getPath,
		pushPath,
		notify,
	})
	const localTracks = createLocalTrackActions({ isLocal, search })
	const setQueueFromTracks = createPlaylistQueue({
		getPlayerAPI: () => Platform.PlayerAPI,
		player: Spicetify.Player,
		getEnergyWaveShuffle: () => preferences.useEnergyWaveShuffle,
		notify,
	})

	return {
		playlists,
		reorder,
		localTracks,
		setQueueFromTracks,
		refreshCurrentPlaylist,
		getPath,
		pushPath,
	}
}
