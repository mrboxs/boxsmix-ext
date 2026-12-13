import {
	formatKey,
	getCamelotKey,
	getCamelotSortValue,
} from '../spotify/camelot.ts'
import type { createPlaylistContents } from '../spotify/playlist-contents.ts'
import { boxsmixApi } from './backend.ts'
import { createBoxsmixCache } from './cache.ts'
import { createChatController } from './chat/controller.ts'
import { getBoxsmixChatIdentity } from './chat/identity.ts'
import { createAndInitializeChatPanel } from './chat/panel.ts'
import { fastYield, wait } from './effects.ts'
import { createCustomFilter } from './custom-filter/controller.ts'
import type { BoxsmixHost } from '../spotify/host.ts'
import type { BoxsmixStoreValues, SortMenuItem } from './models.ts'
import { createLikeButtonFeature } from './like-button/controller.ts'
import { createLikeButtonSpotify } from './like-button/spotify.ts'
import { createExtraColumns } from './extra-columns/controller.ts'
import { createExtraColumnMetadataCache } from './extra-columns/metadata-cache.ts'
import { createPlaylistAnalysis } from './playlist-analysis/entry.ts'
import { createPlaylistAudit } from './playlist-audit/entry.ts'
import { createTrackDeduplication } from './deduplication/deduplicate.ts'
import { createEnergyWaveSorting } from './energy-wave/sort.ts'
import { createArtistDiscography } from './artist-discography/controller.ts'
import type { ArtistCatalogMetadata } from './artist-discography/catalog.ts'
import { createPlaylistActionHandlers } from './playlist-actions/handlers.ts'
import { createPlaylistServices } from './playlist-actions/services.ts'
import {
	createPlaylistCoverWriter,
	cropCoverToBase64 as toBase64,
	imageUrlToBase64,
	isDefaultMosaicCover,
} from './playlist-actions/covers.ts'
import { shuffleArray } from './shuffle.ts'
import { getSortTypeInfo as sortTypeInfo } from './playlist-actions/sort-types.ts'
import { createStandardSort } from './playlist-actions/standard-sort.ts'
import { createSettingsBackupFeature } from './settings-backup/controller.ts'
import { createNotificationHistory } from './settings-backup/notification-history.ts'
import {
	createLibraryPreferences,
	STORAGE_KEY_GENRE_FILTER_SOURCES,
} from './settings-backup/preferences.ts'
import { createSettingsStorage } from './settings-backup/storage.ts'
import { readPlaylistSources } from './playlist-picker/library.ts'
import { createPlaylistSourcePicker } from './playlist-picker/modal.ts'
import {
	addLinkIconSvg,
	folderIconSvg,
	removeManualIconSvg,
	selectAllIconSvg,
} from './icons.ts'
import { formatDuration } from './track-format.ts'
import { FALLBACK_COVER_URI, LOCAL_FILES_COVER_URI } from './ui/artwork.ts'
import { createJsonExporter } from './ui/json-export.ts'
import { installLibraryStyles } from './ui/styles.ts'
import { escapeHtml } from './ui/text.ts'
import { createLibraryDialogs } from './ui/dialogs.ts'
import { createKeywordInput } from './ui/keywords.ts'
import { createLibraryNotifications } from './ui/notifications.ts'
import { createVibeFilter } from './vibe-filter/controller.ts'
import { createGenreFilter } from './genre-filter/controller.ts'
import { createGenreFilterSettings } from './genre-filter/settings.ts'
import { createTrackPreview } from './ui/track-preview.ts'
import { createPlaylistReports } from './playlist-actions/reports.ts'
import {
	createContextMenuToggle,
	createShuffleContextMenu,
} from './menu/context-menu.ts'
import { createLibraryMenuEntry } from './menu/entry.ts'
import { parseAndResizeIcon, settingsIconSvg } from './menu/icons.ts'
import { getNativeMenuTextColor } from './menu/theme.ts'
import { createLibraryPlaybackFeatures } from './playback/features.ts'
import { createScheduledPlaylists } from './scheduled-playlists.ts'
import { getLibraryHistory, readLibrarySpotify } from './spotify.ts'
import { createLibraryQueries } from './spotify-queries.ts'
import { startLibrary } from './startup.ts'

import { createGenreCatalog } from './genres/catalog.ts'
import { createLibraryGenres } from './genres/services.ts'
import { registerLibraryGraphqlDefinitions } from '../spotify/graphql-definitions.ts'
import { createLibraryReads } from '../spotify/library-reads.ts'
import { getCurrentPlaylistName } from '../spotify/current-view.ts'
import { createLibraryTrackSources } from './track-sources/library.ts'
import { stripSortSuffixes } from './track-sources/names.ts'
import { createLibraryMetadata } from './metadata/services.ts'
import { getCleanTitle } from './metadata/track-title.ts'
import { createTasteMatch } from './taste-match/controller.ts'

export async function initializeLibrary(Spicetify: BoxsmixHost) {
	const chatIdentity = boxsmixApi
		? await getBoxsmixChatIdentity(boxsmixApi).catch(() => null)
		: null
	const spotify = readLibrarySpotify(Spicetify)
	const { React, URI, GraphQL, Platform } = spotify
	const { PlaylistAPI } = Platform
	const getPathname = () => Platform.History?.location?.pathname
	const navigate = (path: string) => getLibraryHistory(Platform).push(path)
	const getPlaylistContents = (): ReturnType<typeof createPlaylistContents> =>
		extraColumns.playlist
	const getFastPlaylistMetadata = (uri: string) =>
		getPlaylistContents().getFastMetadata(uri)
	const getUser = () => Platform.UserAPI.getUser()
	async function requireUser() {
		const user = await getUser()
		if (!user) throw new Error('Spotify user unavailable.')
		return user
	}
	async function getRootlistItems() {
		const contents = await Platform.RootlistAPI.getContents()
		if (!contents) throw new Error('Spotify rootlist unavailable.')
		return contents.items
	}

	const libraryPreferences = createLibraryPreferences()
	const { values: preferences, sortOrder: sortOrderState } = libraryPreferences

	const toggleContextMenuItem = createContextMenuToggle(() => ({
		React,
		ReactComponent: spotify.ReactComponent,
		ContextMenu: spotify.ContextMenu,
		SVGIcons: spotify.SVGIcons,
	}))

	const genreCatalog = createGenreCatalog(preferences)

	const spotifyImageCache: Parameters<typeof createTrackPreview>[2] = new Map()

	registerLibraryGraphqlDefinitions(GraphQL)
	const reads = createLibraryReads({ GraphQL, Platform })
	const { getTopItems, getAllFollowedArtists } = reads
	const queries = createLibraryQueries(spotify)

	const idb = createBoxsmixCache<BoxsmixStoreValues>()
	const notificationHistory = createNotificationHistory(idb)
	const notifications = createLibraryNotifications(notificationHistory)
	const { showNotification } = notifications
	const exportJsonFile = createJsonExporter(showNotification)
	const columnMetadataCache = createExtraColumnMetadataCache()
	const libraryMetadata = createLibraryMetadata({
		Spicetify,
		idb,
		setExtraColMem: columnMetadataCache.set,
	})
	const {
		client: {
			getMetadataClient,
			fetchWithSpotifyAuth,
			fetchInternalTrackMetadataHttp,
			searchTracks,
			getArtistImageUrl,
		},
		albums: { getAlbumTracks },
		core: { fetchCoreMetadataBatch, fetchInternalTrackMetadata },
		artistListeners: {
			enrichTracksWithArtistMonthlyListeners,
			sortTracksByArtistMonthlyListeners,
		},
		playCounts: { fetchPlayCountsBatchNew, enrichTracksWithPlayCounts },
		releaseDates: {
			processReleaseDatesConcurrently,
			processTrueReleaseDatesConcurrently,
		},
		trackDetails: {
			getLikedIsrcsSet,
			refreshTrackAlbumInfo,
			fetchPopularityForMultipleTracks,
		},
		audioStats: { getBatchTrackStats },
	} = libraryMetadata
	const setPlaylistImage = createPlaylistCoverWriter(
		() => spotify.Platform.PlaylistAPI,
		fetchWithSpotifyAuth
	)
	const { applyStandardSort, getPlayCountSortValue } = createStandardSort({
		isLocal: (uri) => URI.isLocal(uri),
		sortOrder: sortOrderState,
		sortTracksByArtistMonthlyListeners,
		shuffleArray,
	})
	const { energyWaveSort, randomizedEnergyWaveSort } = createEnergyWaveSorting({
		idb,
		fetchCoreMetadataBatch,
		getCamelotKey,
		shuffleArray,
		fastYield,
	})

	const likeButtonSpotify = createLikeButtonSpotify(Spicetify, () =>
		extraColumns.isSyntheticPlaylistUpdate()
	)
	const {
		sources: playlistSources,
		names: sourceNames,
		likedSongs,
		getPlaylistTracksWithArtists,
	} = createLibraryTrackSources({
		spotify,
		getPlaylistContents,
		getRootlistItems,
		getAlbumTracks,
		getAccount: likeButtonSpotify.getAccount,
		getLikedIsrcsSet,
		hasLikedTrack: (id) => likeButton.library.has(id),
		hasLikedIsrc: (isrc) => likeButton.library.hasIsrc(isrc),
		notify: showNotification,
	})
	const {
		getCurrentUri,
		isLikedSongsPage,
		isLocalFilesPage,
		getLocalFilesTracks,
		getLikedSongs,
	} = playlistSources
	const { fetchSourceNameAndArtist, fetchCleanSourceNameAndArtist } =
		sourceNames

	const localStorage = createSettingsStorage({
		cache: idb,
		storage: window.localStorage,
		spicetifyStorage: spotify.LocalStorage,
	})

	const dialogs = createLibraryDialogs(Spicetify, escapeHtml)
	const { preventDragCloseModal, showSimpleInputModal, showConfirmationModal } =
		dialogs
	const genreFilterSettings = createGenreFilterSettings(
		localStorage,
		showSimpleInputModal
	)
	const { getGenreFilterSources, showGenreFilterSettingsModal } =
		genreFilterSettings
	const keywordInput = createKeywordInput({
		escapeHtml,
		fetchSourceNameAndArtist,
		localStorage,
		showConfirmationModal,
		showNotification,
		showSimpleInputModal,
	})
	const { createKeywordTag, setupKeywordInput } = keywordInput
	const fetchUserLibrary = () =>
		readPlaylistSources(
			{
				getRootlistItems,
				getPlaylistMetadata: (uri) => PlaylistAPI.getMetadata(uri),
				getLibraryContents: (options) =>
					Platform.LibraryAPI.getContents(options),
			},
			getLocalFilesTracks,
			LOCAL_FILES_COVER_URI
		)
	const showChangeSourceModal = createPlaylistSourcePicker({
		uri: URI,
		graphQL: GraphQL,
		getPlaylistMetadata: (uri) => PlaylistAPI.getMetadata(uri),
		FALLBACK_COVER_URI,
		LOCAL_FILES_COVER_URI,
		addLinkIconSvg,
		escapeHtml,
		folderIconSvg,
		getAllFollowedArtists,
		getLikedSongs,
		getLocalFilesTracks,
		isLikedSongsPage,
		isLocalFilesPage,
		localStorage,
		removeManualIconSvg,
		showNotification,
	})

	const preview = createTrackPreview(
		Spicetify,
		FALLBACK_COVER_URI,
		spotifyImageCache
	)
	const {
		createTrackRowMenu,
		createTrackImageObserver,
		getCachedSpotifyImage,
		cacheSpotifyImage,
		createMiniPlayerController,
	} = preview
	const trackDisplay = {
		fallbackCover: FALLBACK_COVER_URI,
		formatDuration,
		getCachedSpotifyImage,
	}

	const setPlaylistActionProgress = (message: string) =>
		menu.setProgress(message)
	const libraryGenres = createLibraryGenres({
		Spicetify,
		idb,
		catalog: genreCatalog,
		getMetadataClient,
		fetchCoreMetadataBatch,
		fetchInternalTrackMetadata,
		getGenreFilterSources,
		setProgress: setPlaylistActionProgress,
		getBlacklistSources: () => genreBlacklist.getSettings().sources,
		getDisplaySources: () => ({
			spotify_artist: genreTags.settings.genreSourcesNpSpotify,
			everynoise_artist: genreTags.settings.genreSourcesNpEveryNoise,
			deezer: genreTags.settings.genreSourcesNpDeezer,
		}),
	})
	const { fetchAllTrackGenres, native } = libraryGenres
	const { evaluateTasteMatch, loadCachedProfile: loadCachedTasteProfile } =
		createTasteMatch({
			idb,
			catalog: genreCatalog,
			native,
			getTopItems,
			getLikedSongs,
			getBatchTrackStats,
			getMetadataClient,
			fetchPlayCountsBatchNew,
			shuffleArray,
			isLocal: (uri) => spotify.URI.isLocal(uri),
			getCurrentUri,
			isLikedSongsPage,
			getCurrentPath: () =>
				getLibraryHistory(spotify.Platform).location?.pathname,
			wait,
			fastYield,
		})
	const playlistServices = createPlaylistServices({
		Spicetify,
		preferences,
		notify: showNotification,
		search: async (query, limit) =>
			(await searchTracks(query, limit)).tracks.items,
		getPlaylistContents,
		clearViewSort: (uri, refresh) =>
			extraColumns.clearPlaylistViewSort(uri, refresh),
		getPath: () => {
			const path = getLibraryHistory(Platform).location?.pathname
			if (path === undefined) throw new Error('Spotify path unavailable.')
			return path
		},
		pushPath: navigate,
		setPermission: (uri, permission) =>
			Platform.PlaylistPermissionsAPI.setBasePermission(uri, permission),
	})
	const {
		playlists: playlistActions,
		localTracks,
		setQueueFromTracks,
		refreshCurrentPlaylist,
	} = playlistServices
	const {
		createPlaylist,
		addTracksToPlaylist,
		replacePlaylistTracks,
		addPlaylistToLibrary,
		navigateToPlaylist,
	} = playlistActions
	const { convertLocalTracksToSpotify } = localTracks

	const artistCatalogReads: Omit<
		ArtistCatalogMetadata,
		'refreshTrackAlbumInfo'
	> = {
		getCatalogArtistName: queries.getCatalogArtistName,
		getReleases: queries.getReleases,
		getAppearances: queries.getAppearances,
		searchTracks: queries.searchCatalogTracks,
		getAlbumTracks,
	}

	const artistDiscography = createArtistDiscography({
		storage: localStorage,
		metadata: {
			...artistCatalogReads,
			refreshTrackAlbumInfo,
			enrichTracksWithPlayCounts,
			getCleanTitle,
			fetchPopularity: (tracks, progress, skip) =>
				fetchPopularityForMultipleTracks(tracks, progress, 1, skip),
			deduplicateArtistTracks: async (tracks, progress, sortType) =>
				(await deduplicateTracks(tracks, true, true, progress, sortType))
					.unique,
			getArtistName: async (uri) =>
				(await fetchSourceNameAndArtist(uri)).sourceName,
			getArtistImageUrl,
		},
		playlists: {
			getUser: requireUser,
			getRootlistItems,
			getFastMetadata: getFastPlaylistMetadata,
			toBase64,
			setPlaylistImage,
		},
		getEnergyWaveShuffle: () => preferences.useEnergyWaveShuffle,
		runSort: (sortType, options) =>
			handleSortAndCreatePlaylist(sortType, options),
		ui: {
			isProcessing: () => menu.isProcessing(),
			setButtonProcessing: () => menu.setProcessing(true),
			setProgress: setPlaylistActionProgress,
			resetButtons,
			showNotification,
			escapeHtml,
			fallbackCover: FALLBACK_COVER_URI,
			startCatalogLoading: () => {
				menu.showLoader()
				menu.setProcessing(true)
			},
			clearSortMenus: closeAllMenus,
			saveSettings,
			showSortOptions: showSimpleInputModal,
			toggleContextMenuItem,
		},
	})

	const { deduplicateTracks, compareDuplicateKeepers } =
		createTrackDeduplication({
			idb,
			fetchCoreMetadataBatch,
			fetchInternalTrackMetadataHttp,
			isLocal: (uri) => spotify.URI.isLocal(uri),
			ensureLikedSongsIndex: likedSongs.ensureIndex,
			getTrackLikedRank: likedSongs.getTrackLikedRank,
			fastYield,
			keepsTrackVersions: artistDiscography.keepsTrackVersions,
		})
	const { dynamicPlaylists, dedicatedPlaylists } = createScheduledPlaylists({
		Spicetify: spotify,
		idb,
		storage: localStorage,
		preferences: libraryPreferences,
		libraryMetadata,
		reads,
		queries,
		sources: playlistSources,
		artistDiscography,
		playlistServices,
		setPlaylistImage,
		getUser: requireUser,
		getRootlistItems,
		catalog: genreCatalog,
		genres: libraryGenres,
		genreFilterSettings,
		sorting: {
			deduplicateTracks,
			applyStandardSort,
			randomizedEnergyWaveSort,
			energyWaveSort,
			evaluateTasteMatch,
		},
		getMenuItems: (): ReadonlyArray<SortMenuItem> => menuItems,
		dialogs,
		notifications,
		keywordInput,
		fetchUserLibrary,
		showChangeSourceModal,
		startProcessing,
		setPlaylistActionProgress,
		resetButtons,
	})

	const playlistReports = createPlaylistReports({
		escapeHtml,
		exportJsonFile,
		navigateToPlaylist,
		showNotification,
		trackDisplay,
		createTrackImageObserver,
		createTrackRowMenu,
	})

	const {
		handleSortAndCreatePlaylist,
		shuffleAndPlay,
		convertLocalPlaylistToSpotify,
	} = createPlaylistActionHandlers({
		Spicetify,
		services: playlistServices,
		sources: playlistSources,
		libraryMetadata,
		getAllFollowedArtists,
		fetchAllTrackGenres,
		artistDiscography,
		artistCatalogReads,
		sorting: {
			deduplicateTracks,
			applyStandardSort,
			randomizedEnergyWaveSort,
			evaluateTasteMatch,
			energyWaveSort: (tracks, reverse) =>
				energyWaveSort(tracks, 'wave', { reverse }),
		},
		getFastPlaylistMetadata,
		getUser,
		fetchSourceNameAndArtist,
		setPlaylistImage,
		runDedicatedSort: (...args) => dedicatedPlaylists.runSort(...args),
		preferences: libraryPreferences,
		storage: localStorage,
		ui: {
			startProcessing,
			resetButtons,
			setProgress: setPlaylistActionProgress,
			showLoader: () => menu.showLoader(),
			notify: showNotification,
		},
		confirm: showConfirmationModal,
		fetchUserLibrary,
		showChangeSourceModal,
		reports: playlistReports,
	})

	const likeButton = createLikeButtonFeature({
		storage: localStorage,
		spotify: likeButtonSpotify,
		cache: {
			load: (key) => idb.get('staticData', key),
			save: (key, tracks) => idb.set('staticData', key, tracks),
		},
		metadata: libraryMetadata.likes,
		readLikedSongs: likedSongs.readLikedSongs,
		invalidateLikedSongs: () => {
			likedSongs.invalidate()
			genreBlacklist.invalidatePrefetch({ retryLive: true })
		},
		onMembershipChanged: likedSongs.updateIndex,
		getCurrentUri,
		getPathname,
		isArtist: (uri) => URI.isArtist(uri),
		isAlbum: (uri) => URI.isAlbum(uri),
		navigate,
		notify: showNotification,
		closeAllMenus,
		styleMenu: (element) => menu.styleMenu(element),
		getMenuTextColor: getNativeMenuTextColor,
		parseMenuIcon: (svg) => parseAndResizeIcon(svg),
		openLocationSettings: (toggleOptions, save) =>
			showSimpleInputModal({
				mode: 'toggles',
				title: 'Like Button Locations',
				toggleOptions,
				onSave: (result, _saveButton, closeModal) => {
					save(result)
					closeModal()
				},
			}),
		onSettingsChange: saveSettings,
		onLocationsChange: () => extraColumns.onPageChange(),
	})

	const playback = createLibraryPlaybackFeatures({
		Spicetify: spotify,
		storage: localStorage,
		sources: playlistSources,
		libraryMetadata,
		libraryGenres,
		queries,
		isCachedLiked: likedSongs.isCachedLiked,
		notificationHistory,
		showNotification,
		showConfirmationModal,
		saveSettings,
		toggleContextMenuItem,
	})
	const { nowPlayingData, genreBlacklist, genreTags } = playback
	const chatController = createChatController({
		storage: localStorage,
		createPanel: chatIdentity
			? () =>
					createAndInitializeChatPanel({
						identity: chatIdentity,
						storage: localStorage,
						getSpotifyUser: async () =>
							(await spotify.Platform.UserAPI.getUser()) ?? {},
						showNotification,
					})
			: null,
		showNotification,
	})

	const { handleVibeFilter, showVibeFilterModal } = createVibeFilter({
		Spicetify,
		artistDiscography,
		storage: localStorage,
		preferences,
		convertLocalTracksToSpotify,
		getBatchTrackStats,
		getArtistImageUrl,
		fetchSourceNameAndArtist,
		stripSortSuffixes,
		sources: playlistSources,
		playlists: {
			createPlaylist,
			addTracksToPlaylist,
			addPlaylistToLibrary,
			navigateToPlaylist,
			setPlaylistImage,
			setQueueFromTracks,
			imageUrlToBase64,
			toBase64,
			isDefaultMosaicCover,
		},
		sorting: { energyWaveSort, randomizedEnergyWaveSort, shuffleArray },
		ui: {
			escapeHtml,
			resetButtons,
			settingsIconSvg,
			showNotification,
			setProgress: setPlaylistActionProgress,
			startProcessing,
		},
	})

	const handleGenreFilter = createGenreFilter({
		uri: URI,
		artistDiscography,
		convertLocalTracksToSpotify,
		storage: localStorage,
		preferences,
		settings: genreFilterSettings,
		sources: playlistSources,
		genres: { ...genreCatalog, fetchAllTrackGenres },
		metadata: {
			enrichTracksWithPlayCounts,
			fetchPopularityForMultipleTracks,
			enrichTracksWithArtistMonthlyListeners,
			getReleaseDates: (tracks, progress) =>
				processReleaseDatesConcurrently(tracks, progress),
			getTrueReleaseDates: processTrueReleaseDatesConcurrently,
			fetchCleanSourceNameAndArtist,
		},
		sorting: { deduplicateTracks, applyStandardSort, getSortTypeInfo },
		playlists: {
			addPlaylistToLibrary,
			addTracksToPlaylist,
			createPlaylist,
			replacePlaylistTracks,
			navigateToPlaylist,
			setAttributes: playlistActions.setAttributes,
			getMetadata: (uri) => PlaylistAPI.getMetadata(uri),
			getUser,
			refreshCurrentPlaylist,
		},
		setQueueFromTracks,
		ui: {
			showConfirmationModal,
			preventDragCloseModal,
			escapeHtml,
			resetButtons,
			saveSettings,
			selectAllIconSvg,
			setButtonProcessing: (processing) => menu.setProcessing(processing),
			settingsIconSvg,
			showNotification,
			setProgress: setPlaylistActionProgress,
			startProcessing,
		},
	})

	const extraColumns = createExtraColumns(
		{
			storage: localStorage,
			playlistAPI: PlaylistAPI,
			player: Platform.PlayerAPI,
			nativePlaylistSettings: Platform.LocalStorageAPI,
			getCurrentUri,
			getPathname,
			getCurrentPlaylistName,
			isPlaylist: (uri) => URI.isPlaylistV1OrV2(uri),
			isAlbum: (uri) => URI.isAlbum(uri),
			isArtist: (uri) => URI.isArtist(uri),
			isLikedSongs: isLikedSongsPage,
			isLocalFiles: isLocalFilesPage,
			isLocalTrack: (uri) => URI.isLocal(uri),
			navigate,
			notify: showNotification,
			escapeHtml,
			getReleaseDateFormat: () => preferences.releaseDateFormat,
			getKeyDisplayMode: () => preferences.keyDisplayMode,
			formatKey,
			getCamelotSortValue,
			hasLikeButtonOnRows: likeButton.hasTrackRows,
			saveSettings,
			closeAllMenus,
			preventDragCloseModal,
			metadata: { idb, ...libraryMetadata.columns },
		},
		columnMetadataCache
	)

	const updateShuffleContextMenu = createShuffleContextMenu(
		URI,
		toggleContextMenuItem,
		() => preferences.showShuffleContextMenu,
		(uri) => shuffleAndPlay(uri, 'Error from context menu shuffle:')
	)
	const settingsBackup = createSettingsBackupFeature({
		storage: localStorage,
		preferences: libraryPreferences,
		notificationHistory,
		artistDiscography,
		chatController,
		dedicatedPlaylists,
		dynamicPlaylists,
		extraColumns,
		genreBlacklist,
		genreTags,
		likeButton,
		nowPlayingData,
		ui: {
			escapeHtml,
			exportJsonFile,
			onPageChange,
			preventDragCloseModal,
			showSimpleInputModal,
			notify: showNotification,
			confirm: showConfirmationModal,
			reload: () => location.reload(),
			closeMenu: () => menu.closeIfOpen(),
			updateShuffleContextMenu,
			resetSubmenus: () => menu.resetSubmenus(),
		},
	})

	function saveSettings() {
		settingsBackup.saveSettings()
	}

	function getSortTypeInfo(sortType: string) {
		return sortTypeInfo(sortType, preferences.useEnergyWaveShuffle)
	}

	const handleCustomFilter = createCustomFilter({
		Spicetify,
		sources: playlistSources,
		getUser: requireUser,
		artistDiscography,
		libraryMetadata,
		getAllFollowedArtists,
		deduplicateTracks,
		getPlayCountSortValue,
		randomizedEnergyWaveSort,
		preview,
		playlistServices,
		sourceNames: { fetchSourceNameAndArtist, fetchCleanSourceNameAndArtist },
		preferences: libraryPreferences,
		storage: localStorage,
		saveSettings,
		ui: {
			startProcessing,
			resetButtons,
			setProgress: setPlaylistActionProgress,
			showNotification,
			confirmModify: showConfirmationModal,
			createKeywordTag,
			setupKeywordInput,
			setButtonProcessing: (processing) => menu.setProcessing(processing),
			closeMenus: () => menu.closeIfOpen(),
		},
	})
	const handlePlaylistAudit = createPlaylistAudit({
		Spicetify,
		sources: playlistSources,
		getUser: async () => (await getUser()) ?? undefined,
		storage: localStorage,
		libraryMetadata,
		getLibraryAPI: () => spotify.Platform.LibraryAPI,
		getArtistTracks: (...args) => artistDiscography.getTracks(...args),
		fetchCleanSourceNameAndArtist,
		deduplicateTracks,
		compareDuplicateKeepers,
		getCachedTrackMetadata: (ids) => idb.getMany('trackMetadata', ids),
		playlists: playlistActions,
		fetchAllPlaylistItems: extraColumns.playlist.fetchAll,
		createMiniPlayer: createMiniPlayerController,
		getCurrentTrackUri: preview.getCurrentTrackUri,
		trackDisplay,
		likes: {
			isDirectlyLiked: likedSongs.isTrackDirectlyLiked,
			isIsrcLiked: likedSongs.isTrackRecordingLiked,
			setTrackLiked: likeButton.library.setMembership,
			recordChanges: likeButton.library.recordChanges,
		},
		ui: {
			closeMenus: closeAllMenus,
			showNotification,
			confirm: showConfirmationModal,
			startProcessing,
			resetButtons,
			setProgress: setPlaylistActionProgress,
			exportJsonFile,
			createTrackRowMenu,
			createTrackImageObserver,
		},
	})

	installLibraryStyles()

	const handlePlaylistAnalysis = createPlaylistAnalysis({
		Spicetify,
		sources: playlistSources,
		artistDiscography,
		fetchSourceNameAndArtist,
		libraryMetadata,
		getPlaylistTracksWithArtists,
		imageCache: spotifyImageCache,
		cacheImage: cacheSpotifyImage,
		convertLocalTracksToSpotify,
		storage: localStorage,
		genres: libraryGenres.analysis,
		showVibeFilter: showVibeFilterModal,
		showNotification,
		showSimpleInputModal,
		startProcessing,
		resetButtons,
		closeMenus: closeAllMenus,
		setProgress: setPlaylistActionProgress,
	})

	const { menu, items: menuItems } = createLibraryMenuEntry({
		actions: {
			audit: handlePlaylistAudit,
			openVibeFilter: handleVibeFilter,
			openGenreFilter: handleGenreFilter,
			openGenreSettings: () => {
				showGenreFilterSettingsModal(getGenreFilterSources(), (sources) => {
					localStorage.setItem(
						STORAGE_KEY_GENRE_FILTER_SOURCES,
						JSON.stringify(sources)
					)
					showNotification('Genre Filter sources updated.')
				})
			},
			openCustomFilter: handleCustomFilter,
			convertToSpotify: convertLocalPlaylistToSpotify,
			createPlaylist: () => dedicatedPlaylists.showWindow(),
			openDynamicPlaylists: () => dynamicPlaylists.showWindow(),
			analyze: handlePlaylistAnalysis,
			openSettings: () => {
				settingsBackup.showSettingsModal()
			},
		},
		hasTrash:
			Boolean(localStorage.getItem('TrashSongList')) ||
			Boolean(spotify.LocalStorage?.get('TrashSongList')),
		sortOrder: sortOrderState,
		uri: URI,
		getCurrentUri,
		isLikedSongsPage,
		isLocalFilesPage,
		runSort: handleSortAndCreatePlaylist,
		shuffleAndQueue: () =>
			shuffleAndPlay(getCurrentUri(), 'Error during shuffle and play:'),
		confirm: showConfirmationModal,
		closeLikeOverlays: likeButton.closeOverlays,
		closeColumnSelector: extraColumns.closeSelector,
	})
	function closeAllMenus() {
		menu.close()
	}

	function startProcessing(buttonText?: string | null) {
		menu.startProcessing(buttonText)
	}

	function resetButtons() {
		menu.resetButtons()
	}

	function onPageChange() {
		likeButton.onPageChange()
		menu.mount()
		void genreTags.updateArtistPageGenres()
		extraColumns.onPageChange()
	}

	await startLibrary({
		idb,
		settings: settingsBackup,
		dynamicPlaylists,
		dedicatedPlaylists,
		notificationHistory,
		loadCachedTasteProfile,
		loadGenreMapping: genreCatalog.getGenreMapping,
		likeButton,
		extraColumns,
		menu,
		playback,
		artistDiscography,
		listenToHistory: (listener) =>
			getLibraryHistory(spotify.Platform).listen(listener),
		onPageChange,
		updateShuffleContextMenu,
	})
}
