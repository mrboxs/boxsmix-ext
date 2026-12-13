import { formatKey } from '../../spotify/camelot.ts'
import { createGenreBlacklist } from '../genre-blacklist/controller.ts'
import { createGenreTags } from '../genre-tags/controller.ts'
import type { GenreMap } from '../genre-tags/types.ts'
import type { createLibraryGenres } from '../genres/services.ts'
import type { createContextMenuToggle } from '../menu/context-menu.ts'
import type { createLibraryMetadata } from '../metadata/services.ts'
import type { GenreSource } from '../models.ts'
import { getNowPlayingBarElements } from '../now-playing-data/bar.ts'
import { createNowPlayingData } from '../now-playing-data/controller.ts'
import type { createNotificationHistory } from '../settings-backup/notification-history.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'
import { getLibraryHistory } from '../spotify.ts'
import type { LibrarySpotify } from '../spotify.ts'
import type { createLibraryQueries } from '../spotify-queries.ts'
import { musicModelGenres } from '../taste-match/genres.ts'
import type { createLibraryTrackSources } from '../track-sources/library.ts'
import type { createLikedSongs } from '../track-sources/liked-songs.ts'
import { LOCAL_FILES_COVER_URI } from '../ui/artwork.ts'
import { addHoverEffect } from '../ui/dialogs.ts'
import type { createLibraryDialogs } from '../ui/dialogs.ts'
import type { createLibraryNotifications } from '../ui/notifications.ts'
import { escapeHtml, escapeRegExp } from '../ui/text.ts'
import { createLibraryPlaybackEvents } from './events.ts'
import { createPlaybackPrefetch } from './prefetch.ts'

type PlaybackFeatureDependencies = {
	Spicetify: LibrarySpotify
	storage: SettingsStorage
	sources: ReturnType<typeof createLibraryTrackSources>['sources']
	libraryMetadata: Pick<
		ReturnType<typeof createLibraryMetadata>,
		'nowPlaying' | 'colors'
	>
	libraryGenres: ReturnType<typeof createLibraryGenres>
	queries: Pick<
		ReturnType<typeof createLibraryQueries>,
		'getArtistName' | 'getAlbumInfo'
	>
	isCachedLiked: ReturnType<typeof createLikedSongs>['isCachedLiked']
	notificationHistory: Pick<
		ReturnType<typeof createNotificationHistory>,
		'record'
	>
	showNotification: ReturnType<
		typeof createLibraryNotifications
	>['showNotification']
	showConfirmationModal: ReturnType<
		typeof createLibraryDialogs
	>['showConfirmationModal']
	saveSettings: () => void
	toggleContextMenuItem: ReturnType<typeof createContextMenuToggle>
}

export function createLibraryPlaybackFeatures({
	Spicetify,
	storage: localStorage,
	sources,
	libraryMetadata,
	libraryGenres,
	queries,
	isCachedLiked,
	notificationHistory,
	showNotification,
	showConfirmationModal,
	saveSettings,
	toggleContextMenuItem,
}: PlaybackFeatureDependencies) {
	const { URI, Platform } = Spicetify
	const { PlaylistAPI } = Platform
	const {
		fetchAllTrackGenres,
		queue: { clearQueueGenrePrefetch, prefetchQueueTursoCache },
	} = libraryGenres
	const { getCachedDominantColor, getDominantColor } = libraryMetadata.colors
	const {
		isLikedSongsPage,
		isLocalFilesPage,
		getPlaylistTracks,
		getAlbumTracks,
		getLikedSongs,
		getLocalFilesTracks,
		getCurrentUri,
	} = sources

	const nowPlayingData = createNowPlayingData({
		storage: localStorage,
		spotify: {
			getPlayingTrack: () => Spicetify.Player.data?.item,
			isLocalTrack: (uri) => URI.isLocalTrack(uri),
			navigate: (path) => getLibraryHistory(Platform).push(path),
		},
		metadata: libraryMetadata.nowPlaying,
		formatKey,
		escapeHtml,
		notify: showNotification,
		onSettingsChange: saveSettings,
	})

	const genreBlacklist = createGenreBlacklist({
		storage: localStorage,
		spotify: {
			getPlayback: () => Spicetify.Player.data,
			isLocal: (uri) => URI.isLocal(uri),
			contains: async (uri) => await Platform.LibraryAPI.contains?.(uri),
			isCachedLiked,
			next: () => Spicetify.Player.next(),
			pause: () => Spicetify.Player.pause(),
		},
		data: {
			...libraryGenres.blacklist,
			musicModelGenres,
			readDisplayGenres: (uri): Promise<GenreMap | undefined> =>
				genreTags.readTrackGenresForBlacklist(uri),
			getDisplaySources: (): Record<GenreSource, boolean> => ({
				spotify_track: genreTags.settings.genreSourcesNpSpotifyTrack,
				spotify_artist: genreTags.settings.genreSourcesNpSpotify,
				everynoise_artist: genreTags.settings.genreSourcesNpEveryNoise,
				deezer: genreTags.settings.genreSourcesNpDeezer,
			}),
		},
		ui: {
			escapeHtml,
			escapeRegExp,
			addHoverEffect,
			confirm: showConfirmationModal,
			notify: showNotification,
			recordSilentSkip: (message) =>
				notificationHistory.record(message, 'info', false),
			refreshWindowDisplay: (): void => {
				genreTags.refreshWindowDisplay()
			},
			isBlocking: (): boolean => Boolean(genreTags.isBlocking()),
			onSettingsChange: saveSettings,
		},
	})

	const genreTags = createGenreTags({
		storage: localStorage,
		uri: URI,
		data: libraryGenres.tags,
		source: {
			isLikedSongsPage,
			isLocalFilesPage,
			getPlaylistTracks,
			getAlbumTracks,
			getLikedSongs,
			getLocalFiles: getLocalFilesTracks,
			getPlaylistInfo: async (uri) => {
				const metadata = await PlaylistAPI.getMetadata(uri)
				return { title: metadata?.name, coverUrl: metadata?.images?.[0]?.url }
			},
			getAlbumInfo: queries.getAlbumInfo,
			getArtistName: queries.getArtistName,
			localFilesCover: LOCAL_FILES_COVER_URI,
			getCollectionGenres: async (tracks, progress, genreSources) => {
				const { rawTrackGenres } = await fetchAllTrackGenres(
					tracks,
					progress,
					null,
					genreSources
				)
				return rawTrackGenres
			},
		},
		blacklist: genreBlacklist,
		getCurrentUri,
		getPlayingTrack: () => Spicetify.Player.data?.item,
		getNowPlayingTrackInfo: () => getNowPlayingBarElements().trackInfo,
		getPlaylistPath: (uri) => URI.fromString(uri)?.toURLPath(true),
		navigate: (path) => getLibraryHistory(Spicetify.Platform).push(path),
		getCachedColor: getCachedDominantColor,
		getDominantColor,
		escapeHtml,
		addHoverEffect,
		notify: showNotification,
		onSettingsChange: saveSettings,
		resetQueuePrefetch: clearQueueGenrePrefetch,
		toggleContextMenuItem,
	})

	const playbackHost: Partial<Pick<LibrarySpotify, 'Platform' | 'Player'>> =
		Spicetify
	const prefetchNextTrackData = createPlaybackPrefetch({
		getPlayerAPI: () => playbackHost.Platform?.PlayerAPI,
		isLocal: (uri) => Spicetify.URI.isLocal(uri),
		genreTags,
		genreBlacklist,
		nowPlayingData,
		prefetchQueueTursoCache,
	})
	const events = createLibraryPlaybackEvents({
		genreTags,
		genreBlacklist,
		nowPlayingData,
		prefetchNextTrackData,
	})

	return {
		nowPlayingData,
		genreBlacklist,
		genreTags,
		events,
		hasPlayerData: () => Boolean(playbackHost.Player?.data),
		listenToSongChanges: (listener: () => void) =>
			Spicetify.Player.addEventListener('songchange', listener),
	}
}
