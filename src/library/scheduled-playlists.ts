import { getCamelotSortValue } from '../spotify/camelot.ts'
import type { createLibraryReads } from '../spotify/library-reads.ts'
import type { createArtistDiscography } from './artist-discography/controller.ts'
import { boxsmixApi, requestBackend } from './backend.ts'
import type { createBoxsmixCache } from './cache.ts'
import type { createTrackDeduplication } from './deduplication/deduplicate.ts'
import { createDedicatedPlaylists } from './dedicated-playlists/controller.ts'
import { customCoverKey } from './dedicated-playlists/cover-backup.ts'
import { generateSpotifyRecommendations } from './dedicated-playlists/discovery.ts'
import { createDynamicPlaylists } from './dynamic-playlists/controller.ts'
import type { createEnergyWaveSorting } from './energy-wave/sort.ts'
import type { createGenreFilterSettings } from './genre-filter/settings.ts'
import type { createGenreCatalog } from './genres/catalog.ts'
import { SPOTIFY_TRACK_GENRE_MIN_SCORE } from './genres/native-track.ts'
import type { createLibraryGenres } from './genres/services.ts'
import { plusSvgIcon, removeSvgIcon } from './icons.ts'
import { settingsIconSvg } from './menu/icons.ts'
import { CACHE_EXPIRE_METADATA } from './metadata/cache.ts'
import type { createLibraryMetadata } from './metadata/services.ts'
import { getCleanTitle, trackVersionPatterns } from './metadata/track-title.ts'
import {
	inferDatePrecision,
	isStrictlyEarlierDate,
} from './metadata/track-utils.ts'
import type { BoxsmixStoreValues, SortMenuItem } from './models.ts'
import {
	cropCoverToBase64 as toBase64,
	imageUrlToBase64,
	isDefaultMosaicCover,
} from './playlist-actions/covers.ts'
import type { createPlaylistCoverWriter } from './playlist-actions/covers.ts'
import type { createPlaylistServices } from './playlist-actions/services.ts'
import type { createStandardSort } from './playlist-actions/standard-sort.ts'
import type { readPlaylistSources } from './playlist-picker/library.ts'
import type { createPlaylistSourcePicker } from './playlist-picker/modal.ts'
import { createCustomSchedulePicker } from './playlist-schedule.ts'
import { STORAGE_KEY_GENRE_FILTER_SOURCES } from './settings-backup/preferences.ts'
import type { createLibraryPreferences } from './settings-backup/preferences.ts'
import type { createSettingsStorage } from './settings-backup/storage.ts'
import { shuffleArray } from './shuffle.ts'
import type { LibrarySpotify } from './spotify.ts'
import type { createLibraryQueries } from './spotify-queries.ts'
import { DiagonalGaussianMixture, statistics } from './statistics.ts'
import type { createTasteMatch } from './taste-match/controller.ts'
import type { createLibraryTrackSources } from './track-sources/library.ts'
import { FALLBACK_COVER_URI, PLACEHOLDER_SVG_DATA_URI } from './ui/artwork.ts'
import {
	normalizeDateInputString,
	parseDateFilterString,
	setupDatePicker,
} from './ui/date-input.ts'
import type { createLibraryDialogs } from './ui/dialogs.ts'
import type { createKeywordInput } from './ui/keywords.ts'
import type { createLibraryNotifications } from './ui/notifications.ts'
import { escapeHtml, escapeRegExp } from './ui/text.ts'

type ScheduledPlaylistDependencies = {
	Spicetify: LibrarySpotify
	idb: ReturnType<typeof createBoxsmixCache<BoxsmixStoreValues>>
	storage: ReturnType<typeof createSettingsStorage>
	preferences: Pick<
		ReturnType<typeof createLibraryPreferences>,
		'values' | 'sortOrder'
	>
	libraryMetadata: ReturnType<typeof createLibraryMetadata>
	reads: ReturnType<typeof createLibraryReads>
	queries: ReturnType<typeof createLibraryQueries>
	sources: ReturnType<typeof createLibraryTrackSources>['sources']
	artistDiscography: ReturnType<typeof createArtistDiscography>
	playlistServices: Pick<
		ReturnType<typeof createPlaylistServices>,
		'playlists' | 'localTracks'
	>
	setPlaylistImage: ReturnType<typeof createPlaylistCoverWriter>
	getRootlistItems: () => Promise<
		NonNullable<
			Awaited<
				ReturnType<LibrarySpotify['Platform']['RootlistAPI']['getContents']>
			>
		>['items']
	>
	getUser: () => Promise<
		NonNullable<
			Awaited<ReturnType<LibrarySpotify['Platform']['UserAPI']['getUser']>>
		>
	>
	catalog: ReturnType<typeof createGenreCatalog>
	genres: ReturnType<typeof createLibraryGenres>
	genreFilterSettings: ReturnType<typeof createGenreFilterSettings>
	sorting: ReturnType<typeof createEnergyWaveSorting> &
		Pick<ReturnType<typeof createTrackDeduplication>, 'deduplicateTracks'> &
		Pick<ReturnType<typeof createStandardSort>, 'applyStandardSort'> &
		Pick<ReturnType<typeof createTasteMatch>, 'evaluateTasteMatch'>
	getMenuItems: () => ReadonlyArray<SortMenuItem>
	dialogs: Pick<
		ReturnType<typeof createLibraryDialogs>,
		'showConfirmationModal' | 'showSimpleInputModal'
	>
	notifications: ReturnType<typeof createLibraryNotifications>
	keywordInput: ReturnType<typeof createKeywordInput>
	fetchUserLibrary: () => ReturnType<typeof readPlaylistSources>
	showChangeSourceModal: ReturnType<typeof createPlaylistSourcePicker>
	startProcessing: () => void
	setPlaylistActionProgress: (message: string) => void
	resetButtons: () => void
}

export function createScheduledPlaylists({
	Spicetify,
	idb,
	storage: localStorage,
	preferences: { values: preferences, sortOrder },
	libraryMetadata,
	reads,
	queries,
	sources,
	artistDiscography,
	playlistServices,
	setPlaylistImage,
	getRootlistItems,
	getUser,
	catalog,
	genres: libraryGenres,
	genreFilterSettings,
	sorting: {
		deduplicateTracks,
		applyStandardSort,
		randomizedEnergyWaveSort,
		energyWaveSort,
		evaluateTasteMatch,
	},
	getMenuItems,
	dialogs: { showConfirmationModal, showSimpleInputModal },
	notifications: { showNotification, showDetailedError },
	keywordInput: { createKeywordTag, setupKeywordInput },
	fetchUserLibrary,
	showChangeSourceModal,
	startProcessing,
	setPlaylistActionProgress,
	resetButtons,
}: ScheduledPlaylistDependencies) {
	const { URI, Platform } = Spicetify
	const { PlaylistAPI } = Platform
	const statsUrl = `${boxsmixApi}/stats`
	const { getCurrentUri, getLikedSongs, getPlaylistTracks } = sources
	const { getTopItems, getAllFollowedArtists, getRecentlyPlayedTracks } = reads
	const {
		albums: { getAlbumTracks },
		client: { fetchWithSpotifyAuth },
		core: {
			fetchCoreMetadataBatch,
			fetchAlbumTrackUrisBatch,
			fetchInternalTrackMetadataBatch,
		},
		artistListeners: { enrichTracksWithArtistMonthlyListeners },
		playCounts: { enrichTracksWithPlayCounts },
		releaseDates: {
			processReleaseDatesConcurrently,
			getTrackDetailsWithReleaseDate,
			processTrueReleaseDatesConcurrently,
		},
		audioStats: { getBatchTrackStats },
		trackDetails: { getLikedIsrcsSet, fetchPopularityForMultipleTracks },
	} = libraryMetadata
	const {
		createPlaylist,
		addPlaylistToLibrary,
		replaceManagedPlaylistTracks,
		getReplacementTrackUris,
		writeManagedPlaylistTracks,
		movePlaylistToTop,
		navigateToPlaylist,
	} = playlistServices.playlists
	const { convertLocalTracksToSpotify } = playlistServices.localTracks
	const { getGenreFilterSources, showGenreFilterSettingsModal } =
		genreFilterSettings
	const {
		fetchAllTrackGenres,
		native: { fetchNativeSpotifyTrackGenresBatch },
	} = libraryGenres
	const {
		getCachedGenreMapping,
		getGenreMapping,
		MOOD_DESCRIPTORS_SET,
		VARIANT_TO_MAIN_COUNTRY_MAP,
		VARIANT_TO_MAIN_GENRE_MAP,
		buildGenreFilterTrackMap,
		buildGenreSearchMatchSet,
		buildTrackGenresForFilter,
		filterTracksByGenres,
		getFilterCatalogSubgenresPool,
		getNormalizedGenreKey,
		getSubgenreParentLabel,
		isCountryOnly,
		isSpotifyTrackExcludedConcept,
		isWhitelistedGenre,
		mapAndNormalizeGenres,
		normalizeGenre,
		normalizeGenreTags,
		resolveGenreForFilter,
		resolveMappedGenreScore,
		translateGenreSelectionForGrouping,
	} = catalog

	const customSchedules = createCustomSchedulePicker(
		localStorage,
		showConfirmationModal,
		showNotification
	)
	const dynamicPlaylists = createDynamicPlaylists({
		storage: localStorage,
		schedules: customSchedules,
		history: {
			read: (key) => idb.get('jobHistory', key),
			write: (key, uris) => idb.setCommitted('jobHistory', key, uris),
			insertIfAbsent: (key, uris) =>
				idb.insertIfAbsentCommitted('jobHistory', key, uris),
			remove: (keys) => idb.delMany('jobHistory', keys),
			readAll: () => idb.getAll('jobHistory'),
			restore: async (entries) => {
				await idb.clear('jobHistory')
				await idb.setMany(
					'jobHistory',
					Object.entries(entries).map(([key, val]) => ({ key, val }))
				)
			},
		},
		sources: {
			...sources,
			getArtistTracks: (uri) =>
				artistDiscography.getTracks(uri, { isHeadless: true }),
			prepareArtistTracks: (tracks, sortType) =>
				artistDiscography.prepareTracks(tracks, { isHeadless: true, sortType }),
			convertLocalTracks: async (tracks, mode) =>
				(await convertLocalTracksToSpotify(tracks, () => undefined, mode))
					.convertedTracks,
		},
		playlists: {
			getMetadata: async (uri) => (await PlaylistAPI.getMetadata(uri)) ?? {},
			getRootlistItems: async () =>
				(await Platform.RootlistAPI.getContents())?.items ?? [],
			getUser: async () => (await Platform.UserAPI.getUser()) ?? {},
			createPlaylist,
			addPlaylistToLibrary,
			replacePlaylistTracks: replaceManagedPlaylistTracks,
			setPlaylistImage,
			isDefaultMosaicCover,
			imageUrlToBase64,
			toBase64,
			prependTracks: (uri, tracks) =>
				PlaylistAPI.add(uri, tracks, { before: 0 }),
			setAttributes: (uri, attributes) =>
				PlaylistAPI.setAttributes(uri, attributes),
		},
		metadata: {
			fetchCoreMetadataBatch,
			getLikedIsrcsSet,
			getAllFollowedArtists,
			enrichTracksWithPlayCounts,
			enrichTracksWithArtistMonthlyListeners,
			getBatchTrackStats,
			fetchPopularity: (tracks, skipNetwork) =>
				fetchPopularityForMultipleTracks(
					tracks,
					() => undefined,
					1,
					skipNetwork
				),
			getReleaseDates: (tracks) =>
				processReleaseDatesConcurrently(
					tracks,
					() => undefined,
					getTrackDetailsWithReleaseDate
				),
			getTrueReleaseDates: (tracks) =>
				processTrueReleaseDatesConcurrently(tracks, () => undefined),
		},
		genres: {
			getGenreFilterSources,
			getGenreMapping,
			showGenreFilterSettingsModal,
			fetchAllTrackGenres,
			buildGenreFilterTrackMap,
			filterTracksByGenres,
			normalizeGenre,
			resolveGenreForFilter,
			isSpotifyTrackExcludedConcept,
			getFilterCatalogSubgenresPool,
			buildGenreSearchMatchSet,
			getSubgenreParentLabel,
			buildTrackGenresForFilter,
			translateGenreSelectionForGrouping,
			saveGenreFilterSources: (selection) =>
				localStorage.setItem(
					STORAGE_KEY_GENRE_FILTER_SOURCES,
					JSON.stringify(selection)
				),
			getCachedGenreMapping,
			hasCachedGenres: libraryGenres.hasCachedGenres,
			isMappedGenre: (genre, mapping) => {
				const key = getNormalizedGenreKey(genre)
				return (
					Boolean(VARIANT_TO_MAIN_GENRE_MAP[key]) ||
					Boolean(VARIANT_TO_MAIN_COUNTRY_MAP[key]) ||
					isWhitelistedGenre(genre, mapping) ||
					normalizeGenreTags(genre, mapping).length > 0
				)
			},
		},
		sorting: {
			getMenuItems,
			isSortReversed: (sortType) => Boolean(sortOrder[sortType]),
			getEnergyWaveShuffleEnabled: () => preferences.useEnergyWaveShuffle,
			getCleanTitle,
			applyStandardSort,
			getCamelotSortValue,
			randomizedEnergyWaveSort,
			shuffleArray,
			deduplicateTracks: async (tracks, artistContext, sortType) =>
				(
					await deduplicateTracks(
						tracks,
						true,
						artistContext,
						undefined,
						sortType
					)
				).unique,
			energyWaveSort: (tracks, reverse) =>
				energyWaveSort(tracks, 'wave', { reverse }),
			evaluateTasteMatch: (tracks) =>
				evaluateTasteMatch(tracks, () => undefined),
		},
		ui: {
			showNotification,
			showDetailedError,
			showConfirmationModal,
			showSimpleInputModal,
			showChangeSourceModal,
			escapeHtml,
			parseDateFilterString,
			normalizeDateInputString,
			setupDatePicker,
			createKeywordTag,
			setupKeywordInput,
			fallbackCover: FALLBACK_COVER_URI,
			placeholderSvg: PLACEHOLDER_SVG_DATA_URI,
			settingsIcon: settingsIconSvg,
		},
		getCurrentUri,
		fetchUserLibrary,
		escapeRegExp,
		getLocalFilesHandling: () => preferences.localFilesHandling,
		getArtistDetails: queries.getArtistDetails,
		getAlbumDetails: queries.getAlbumDetails,
	})

	const dedicatedPlaylists = createDedicatedPlaylists(
		{
			storage: localStorage,
			schedules: customSchedules,
			playlists: {
				createPlaylist,
				getRootlistItems,
				getMetadata: (uri) => PlaylistAPI.getMetadata(uri),
				setAttributes: (uri, attributes) =>
					PlaylistAPI.setAttributes(uri, attributes),
				getUserDisplayName: async () => (await getUser()).displayName,
				getOverwriteCustomDescription: () =>
					preferences.overwriteCustomDescription,
				movePlaylistToTop,
				addPlaylistToLibrary,
				isDefaultMosaicCover,
				setPlaylistImage,
				writeTracks: (id, uris, replace) =>
					writeManagedPlaylistTracks(
						id,
						getReplacementTrackUris(uris),
						replace
					),
				navigateToPlaylist,
			},
			tracks: {
				getTopTracks: (range, limit) => getTopItems('tracks', range, limit),
				getAllFollowedArtists,
				getArtistReleases: queries.getArtistReleases,
				getAlbumTracks: (id, date, name) =>
					getAlbumTracks(id, date, false, name),
				processTrueReleaseDates: processTrueReleaseDatesConcurrently,
				getPlaylistTracks,
				getCandidateTracks: fetchInternalTrackMetadataBatch,
				getTrackPlayability: queries.getTrackPlayability,
				searchGenreTracks: queries.searchGenreTracks,
			},
			genres: {
				getCatalog: getGenreMapping,
				fetchAllTrackGenres,
				shuffleArray,
			},
			discovery: {
				getTopItems,
				getLikedSongs,
				getLikedIsrcsSet,
				getRecentlyPlayedTracks,
				fetchRadioSeed: (uri) =>
					fetchWithSpotifyAuth(
						`https://spclient.wg.spotify.com/inspiredby-mix/v2/seed_to_playlist/${uri}?response-format=json`,
						{},
						10000
					),
				getRadioContents: (uri) => PlaylistAPI.getContents(uri),
				getRelatedArtists: queries.getRelatedArtists,
				getArtistOverview: (uri) => queries.readArtist(uri, 'en'),
				getExternalSetting: (key) => Spicetify.LocalStorage?.get(key),
				isLocal: (uri) => URI.isLocal(uri),
				fetchAlbumTrackUrisBatch,
				fetchCoreMetadataBatch,
				fetchNativeSpotifyTrackGenresBatch,
				fetchPopularityForMultipleTracks,
				getBatchTrackStats,
				getCleanTitle,
				isCountryOnly,
				mapAndNormalizeGenres,
				normalizeGenre,
				resolveMappedGenreScore,
				energyWaveSort,
				pca: statistics.pca,
				createClusterModel: (count) => new DiagonalGaussianMixture(count),
				clamp: statistics.clamp,
				moodDescriptors: MOOD_DESCRIPTORS_SET,
				minimumGenreScore: SPOTIFY_TRACK_GENRE_MIN_SCORE,
				metadataMaxAge: CACHE_EXPIRE_METADATA,
			},
			cache: {
				getAllCovers: () => idb.getAll('generatedCovers'),
				removeCoverKeys: (keys) => idb.delMany('generatedCovers', keys),
				saveCoverEntries: (entries) => idb.setMany('generatedCovers', entries),
				getCover: (id) => idb.get('generatedCovers', customCoverKey(id)),
				setCover: (id, image) =>
					idb.set('generatedCovers', customCoverKey(id), image),
				removeCover: (id) => idb.del('generatedCovers', customCoverKey(id)),
				readTrackMetadata: (ids, maxAge) =>
					idb.getMany('trackMetadata', ids, maxAge),
			},
			ui: {
				showNotification,
				showConfirmationModal: (options) => showConfirmationModal(options),
				startProcessing,
				resetButtons,
				escapeHtml,
				setProgress: setPlaylistActionProgress,
				createKeywordTag,
				setupKeywordInput,
				settingsIcon: settingsIconSvg,
				fallbackCover: FALLBACK_COVER_URI,
				plusIcon: plusSvgIcon,
				removeIcon: removeSvgIcon,
			},
			stats: {
				getCounts: async () => {
					const response = await requestBackend(`${statsUrl}/counts`)
					return response.ok
						? ((await response.json()) as Record<string, number>)
						: {}
				},
				increment: async (type) => {
					await requestBackend(`${statsUrl}/increment?key=${type}`, {
						method: 'POST',
					})
				},
			},
			escapeRegExp,
			inferDatePrecision,
			isStrictlyEarlierDate,
			versionPatterns: trackVersionPatterns,
		},
		generateSpotifyRecommendations
	)

	return { dynamicPlaylists, dedicatedPlaylists }
}
