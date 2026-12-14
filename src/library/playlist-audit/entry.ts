import type { BoxsmixHost } from '../../spotify/host.ts'
import type { createPlaylistContents } from '../../spotify/playlist-contents.ts'
import type { Spicetify as SpicetifyAPI } from '../../types/spicetify.d.ts'
import type { createArtistDiscography } from '../artist-discography/controller.ts'
import type { createTrackDeduplication } from '../deduplication/deduplicate.ts'
import { wait } from '../effects.ts'
import type { createLibraryMetadata } from '../metadata/services.ts'
import { getCleanTitle } from '../metadata/track-title.ts'
import { isTrackItemPlayable } from '../metadata/track-utils.ts'
import type { PlaylistSources } from '../playlist-actions/dependencies.ts'
import type { createPlaylistWrites } from '../playlist-actions/playlists.ts'
import type { createSourceNames } from '../track-sources/names.ts'
import { escapeHtml } from '../ui/text.ts'
import { auditCurrentView } from './controller.ts'
import type { PlaylistAuditDependencies } from './dependencies.ts'
import type { AuditMode } from './types.ts'

type AuditEntryDependencies = Pick<
	PlaylistAuditDependencies,
	'storage' | 'trackDisplay'
> & {
	Spicetify: Pick<BoxsmixHost, 'URI'> & {
		Platform: {
			PlaylistAPI: {
				getMetadata: PlaylistAuditDependencies['source']['getPlaylistMetadata']
				resync?: (uri: string) => Promise<unknown>
			}
		}
		Player: Pick<
			typeof SpicetifyAPI.Player,
			'addEventListener' | 'removeEventListener' | 'play' | 'pause'
		> &
			Partial<Pick<typeof SpicetifyAPI.Player, 'isPlaying'>>
	}
	sources: Omit<PlaylistSources, 'getTracksFromFolder'>
	getUser: PlaylistAuditDependencies['source']['getUser']
	getLibraryAPI: () => RemoveFromLibrary | undefined
	getArtistTracks: ReturnType<typeof createArtistDiscography>['getTracks']
	fetchCleanSourceNameAndArtist: ReturnType<
		typeof createSourceNames
	>['fetchCleanSourceNameAndArtist']
	libraryMetadata: Pick<
		ReturnType<typeof createLibraryMetadata>,
		'playCounts' | 'trackDetails'
	>
	deduplicateTracks: ReturnType<
		typeof createTrackDeduplication
	>['deduplicateTracks']
	compareDuplicateKeepers: PlaylistAuditDependencies['duplicates']['compareKeepers']
	getCachedTrackMetadata: PlaylistAuditDependencies['duplicates']['getCachedTrackMetadata']
	playlists: ReturnType<typeof createPlaylistWrites>
	fetchAllPlaylistItems: ReturnType<typeof createPlaylistContents>['fetchAll']
	createMiniPlayer: PlaylistAuditDependencies['playback']['createMiniPlayer']
	getCurrentTrackUri: PlaylistAuditDependencies['playback']['getCurrentTrackUri']
	likes: PlaylistAuditDependencies['likes'] & {
		recordChanges: (
			tracks: ReadonlyArray<{ uri: string }>,
			liked: boolean
		) => void
	}
	ui: Omit<PlaylistAuditDependencies['ui'], 'escapeHtml'> & {
		closeMenus: () => void
	}
}

type RemoveFromLibrary = {
	remove?: (options: { uris: Array<string> }) => Promise<unknown>
}

export function createPlaylistAudit({
	Spicetify,
	sources,
	getUser,
	getLibraryAPI,
	getArtistTracks,
	fetchCleanSourceNameAndArtist,
	libraryMetadata,
	deduplicateTracks,
	compareDuplicateKeepers,
	getCachedTrackMetadata,
	playlists,
	fetchAllPlaylistItems,
	createMiniPlayer,
	getCurrentTrackUri,
	likes,
	ui: { closeMenus, ...ui },
	storage,
	trackDisplay,
}: AuditEntryDependencies) {
	const { URI, Platform } = Spicetify
	const { PlaylistAPI } = Platform
	const { playCounts, trackDetails } = libraryMetadata
	const missingRemove =
		'LibraryAPI.remove is not available in this Spicetify version.'

	async function unlikeTracksFromLibrary(
		trackUris: ReadonlyArray<unknown>,
		updateProgress: (progress: string) => void
	) {
		if (!getLibraryAPI()?.remove) throw new Error(missingRemove)
		const validUris = [
			...new Set(
				trackUris.filter(
					(uri): uri is string =>
						typeof uri === 'string' && uri.startsWith('spotify:track:')
				)
			),
		]
		let unlikedCount = 0
		let failedCount = 0
		const batchSize = 100
		for (let index = 0; index < validUris.length; index += batchSize) {
			const batch = validUris.slice(index, index + batchSize)
			for (let attempt = 0; ; attempt++) {
				try {
					const library = getLibraryAPI()
					if (!library?.remove) throw new Error(missingRemove)
					await library.remove({ uris: batch })
				} catch (error) {
					if (attempt < 2) {
						await wait(400 * 2 ** attempt)
						continue
					}
					console.warn(
						`[BoxsMix] Failed to unlike batch of ${batch.length} tracks:`,
						error
					)
					failedCount += batch.length
					break
				}
				unlikedCount += batch.length
				likes.recordChanges(
					batch.map((uri) => ({ uri })),
					false
				)
				break
			}

			const percent = Math.floor(
				((index + batch.length) / validUris.length) * 100
			)
			updateProgress(`Unliking ${Math.min(100, percent)}%`)
			if (index + batchSize < validUris.length) await wait(50)
		}
		return { unlikedCount, failedCount }
	}

	const dependencies: PlaylistAuditDependencies = {
		uri: URI,
		source: {
			getCurrentUri: sources.getCurrentUri,
			isLikedSongsPage: sources.isLikedSongsPage,
			isLocalFilesPage: sources.isLocalFilesPage,
			getPlaylistTracks: sources.getPlaylistTracks,
			getArtistTracks: (uri, progress) => getArtistTracks(uri, { progress }),
			getAlbumTracks: sources.getAlbumTracks,
			getLikedSongs: sources.getLikedSongs,
			getLocalFiles: sources.getLocalFilesTracks,
			getUser,
			getPlaylistMetadata: (uri) => PlaylistAPI.getMetadata(uri),
			getSourceName: async (uri) =>
				(await fetchCleanSourceNameAndArtist(uri)).sourceName,
		},
		duplicates: {
			enrichTracksWithPlayCounts: playCounts.enrichTracksWithPlayCounts,
			refreshTrackAlbumInfo: trackDetails.refreshTrackAlbumInfo,
			fetchPopularity: (tracks, progress, skipNetwork) =>
				trackDetails.fetchPopularityForMultipleTracks(
					tracks,
					progress,
					1,
					skipNetwork
				),
			deduplicate: (tracks, isArtistPage, progress) =>
				deduplicateTracks(
					tracks,
					true,
					isArtistPage,
					progress,
					'deduplicateOnly'
				),
			getCachedTrackMetadata,
			getCleanTitle,
			compareKeepers: compareDuplicateKeepers,
		},
		playlists: {
			createPlaylist: playlists.createPlaylist,
			addTracksToPlaylist: (id, uris) =>
				playlists.addTracksToPlaylist(id, uris, { knownEmpty: true }),
			getPlaylistTrackUris: async (uri) => {
				const rows = await fetchAllPlaylistItems(uri, null, undefined, {
					forceRefresh: true,
					requireComplete: true,
				})
				if (!rows) throw new Error('Could not read the full playlist contents.')
				return rows.map((row) => {
					if (!row) throw new Error('Could not verify a track in the playlist.')
					return row.uri
				})
			},
			addPlaylistToLibrary: playlists.addPlaylistToLibrary,
			navigateToPlaylist: playlists.navigateToPlaylist,
			removeTracksFromPlaylist: (uri, rows) =>
				playlists.removeTracksFromPlaylist(uri, rows, {
					notifyOnFailure: false,
				}),
			resyncPlaylist: async (uri) => {
				if (typeof PlaylistAPI.resync === 'function') {
					await PlaylistAPI.resync(uri)
				}
			},
			unlikeTracksFromLibrary,
		},
		playback: {
			getCurrentTrackUri,
			isPlaying: () => Spicetify.Player.isPlaying?.() ?? false,
			play: () => Spicetify.Player.play(),
			pause: () => Spicetify.Player.pause(),
			subscribe: (listener) => {
				Spicetify.Player.addEventListener('onplaypause', listener)
				Spicetify.Player.addEventListener('songchange', listener)
				return () => {
					Spicetify.Player.removeEventListener('onplaypause', listener)
					Spicetify.Player.removeEventListener('songchange', listener)
				}
			},
			createMiniPlayer,
		},
		likes,
		ui: { ...ui, escapeHtml },
		storage,
		trackDisplay,
		isTrackItemPlayable,
	}

	return function handlePlaylistAudit(mode: AuditMode) {
		closeMenus()
		return auditCurrentView(mode, dependencies)
	}
}
