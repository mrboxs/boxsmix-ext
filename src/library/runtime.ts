import { formatKey, getCamelotKey, getCamelotSortValue } from '../spotify/camelot.ts';
import { playlistToolsMenu } from '../playlist/playlist-tools-menu.ts';
import { boxsmixApi, requestBackend } from './backend.ts';
import { createBoxsmixCache } from './cache.ts';
import { createChatController } from './chat/controller.ts';
import { getBoxsmixChatIdentity } from './chat/identity.ts';
import { createAndInitializeChatPanel } from './chat/panel.ts';
import { fastYield, startBoxsmixScheduler, wait } from './effects.ts';
import { createCustomFilter } from './custom-filter/controller.ts';
import type { BoxsmixHost } from '../spotify/host.ts';
import type { BoxsmixStoreValues, GenreSource } from './models.ts';
import { createLikeButtonFeature } from './like-button/controller.ts';
import { createLikeButtonSpotify } from './like-button/spotify.ts';
import { createExtraColumns } from './extra-columns/controller.ts';
import { createExtraColumnMetadataCache } from './extra-columns/metadata-cache.ts';
import { createPlaylistAnalysis } from './playlist-analysis/entry.ts';
import { createPlaylistAudit } from './playlist-audit/entry.ts';
import { createDynamicPlaylists } from './dynamic-playlists/controller.ts';
import { createDedicatedPlaylists } from './dedicated-playlists/controller.ts';
import { createTrackDeduplication } from './deduplication/deduplicate.ts';
import { createEnergyWaveSorting } from './energy-wave/sort.ts';
import { createArtistDiscography } from './artist-discography/controller.ts';
import { customCoverKey } from './dedicated-playlists/cover-backup.ts';
import { generateSpotifyRecommendations } from './dedicated-playlists/discovery.ts';
import type { ArtistCatalogMetadata } from './artist-discography/catalog.ts';
import { createPlaylistActionHandlers } from './playlist-actions/handlers.ts';
import { createPlaylistServices } from './playlist-actions/services.ts';
import { createPlaylistCoverWriter, cropCoverToBase64 as toBase64, imageUrlToBase64, isDefaultMosaicCover } from './playlist-actions/covers.ts';
import type { PlaylistSources } from './playlist-actions/dependencies.ts';
import { shuffleArray } from './shuffle.ts';
import { getSortTypeInfo as sortTypeInfo } from './playlist-actions/sort-types.ts';
import { createStandardSort } from './playlist-actions/standard-sort.ts';
import { createCustomSchedulePicker, SCHEDULER_INTERVAL_MINUTES } from './playlist-schedule.ts';
import { createSettingsBackupFeature } from './settings-backup/controller.ts';
import { createNotificationHistory } from './settings-backup/notification-history.ts';
import { createLibraryPreferences, STORAGE_KEY_GENRE_FILTER_SOURCES } from './settings-backup/preferences.ts';
import { createSettingsStorage } from './settings-backup/storage.ts';
import { createGenreBlacklist } from './genre-blacklist/controller.ts';
import { createGenreTags } from './genre-tags/controller.ts';
import type { GenreMap } from './genre-tags/types.ts';
import { getNowPlayingBarElements } from './now-playing-data/bar.ts';
import { createNowPlayingData } from './now-playing-data/controller.ts';
import { readPlaylistSources } from './playlist-picker/library.ts';
import { createPlaylistSourcePicker } from './playlist-picker/modal.ts';
import { addLinkIconSvg, folderIconSvg, plusSvgIcon, removeManualIconSvg, removeSvgIcon, selectAllIconSvg } from './icons.ts';
import { formatDuration } from './track-format.ts';
import { FALLBACK_COVER_URI, LOCAL_FILES_COVER_URI, PLACEHOLDER_SVG_DATA_URI } from './ui/artwork.ts';
import { normalizeDateInputString, parseDateFilterString, setupDatePicker } from './ui/date-input.ts';
import { createJsonExporter } from './ui/json-export.ts';
import { installLibraryStyles } from './ui/styles.ts';
import { escapeHtml, escapeRegExp } from './ui/text.ts';
import { addHoverEffect, createLibraryDialogs } from './ui/dialogs.ts';
import { createKeywordInput } from './ui/keywords.ts';
import { createLibraryNotifications } from './ui/notifications.ts';
import { createVibeFilter } from './vibe-filter/controller.ts';
import { createGenreFilter } from './genre-filter/controller.ts';
import { createGenreFilterSettings } from './genre-filter/settings.ts';
import { createTrackPreview } from './ui/track-preview.ts';
import { createPlaylistReports } from './playlist-actions/reports.ts';
import { createContextMenuToggle, createShuffleContextMenu } from './menu/context-menu.ts';
import { createLibraryMenu } from './menu/controller.ts';
import { parseAndResizeIcon, settingsIconSvg } from './menu/icons.ts';
import { createMenuItems } from './menu/items.ts';
import { getNativeMenuTextColor } from './menu/theme.ts';
import { observeLibraryPage } from './page-observer.ts';

import { createGenreCatalog } from './genres/catalog.ts';
import { createLibraryGenres } from './genres/services.ts';
import { SPOTIFY_TRACK_GENRE_MIN_SCORE } from './genres/native-track.ts';
import { registerLibraryGraphqlDefinitions } from '../spotify/graphql-definitions.ts';
import { createLibraryReads } from '../spotify/library-reads.ts';
import { createCurrentView, getCurrentPlaylistName } from '../spotify/current-view.ts';
import { createLikedSongs } from './track-sources/liked-songs.ts';
import { createLocalFilesSource } from './track-sources/local-files.ts';
import { createSourceNames, stripSortSuffixes } from './track-sources/names.ts';
import { createPlaylistTrackSources } from './track-sources/playlists.ts';
import { CACHE_EXPIRE_METADATA } from './metadata/cache.ts';
import { createLibraryMetadata } from './metadata/services.ts';
import { getCleanTitle, trackVersionPatterns } from './metadata/track-title.ts';
import { DiagonalGaussianMixture, statistics } from './statistics.ts';
import { createTasteMatch } from './taste-match/controller.ts';
import { musicModelGenres } from './taste-match/genres.ts';
import { VARIOUS_ARTISTS_URI, getPrimaryArtistName, inferDatePrecision, isStrictlyEarlierDate } from './metadata/track-utils.ts';

export async function runBoxsmix(Spicetify: BoxsmixHost) {
  const chatIdentity = boxsmixApi ? await getBoxsmixChatIdentity(boxsmixApi).catch(() => null) : null;
  const { React, URI, GraphQL, Platform } = Spicetify;
  const { PlaylistAPI } = Platform;
  const getUser = () => Platform.UserAPI.getUser();

  const libraryPreferences = createLibraryPreferences();
  const { values: preferences, columnFormats: cfColumnFormats, sortOrder: sortOrderState } = libraryPreferences;

  const toggleContextMenuItem = createContextMenuToggle(() => ({
    React, ReactComponent: Spicetify.ReactComponent,
    ContextMenu: Spicetify.ContextMenu, SVGIcons: Spicetify.SVGIcons,
  }));

  const genreCatalog = createGenreCatalog(preferences);
  const {
    getCachedGenreMapping, getGenreMapping, MOOD_DESCRIPTORS_SET, VARIANT_TO_MAIN_COUNTRY_MAP,
    VARIANT_TO_MAIN_GENRE_MAP, buildGenreFilterTrackMap, buildGenreSearchMatchSet, buildTrackGenresForFilter,
    filterTracksByGenres, formatGenreTitle, getFilterCatalogSubgenresPool, getNormalizedGenreKey, getSubgenreParentLabel,
    isCountryOnly, isSpotifyTrackExcludedConcept, isWhitelistedGenre,
    mapAndNormalizeGenres, normalizeGenre, normalizeGenreTags, resolveGenreForFilter, resolveMappedGenreScore,
    translateGenreSelectionForGrouping,
  } = genreCatalog;

  const spotifyImageCache: Parameters<typeof createTrackPreview>[2] = new Map();

  const STATS_URL = `${boxsmixApi}/stats`;

  registerLibraryGraphqlDefinitions(GraphQL);
  const { getTopItems, getAllFollowedArtists, getRecentlyPlayedTracks } = createLibraryReads({ GraphQL, Platform });

  const idb = createBoxsmixCache<BoxsmixStoreValues>();
  const notificationHistory = createNotificationHistory(idb);
  const { showNotification, showDetailedError } = createLibraryNotifications(notificationHistory);
  const exportJsonFile = createJsonExporter(showNotification);
  const columnMetadataCache = createExtraColumnMetadataCache();
  const libraryMetadata = createLibraryMetadata({ Spicetify, idb, setExtraColMem: columnMetadataCache.set });
  const {
    client: { getMetadataClient, fetchWithSpotifyAuth, fetchInternalTrackMetadataHttp, searchTracks, getArtistImageUrl },
    albums: { getAlbumTracks },
    core: { fetchCoreMetadataBatch, fetchAlbumTrackUrisBatch, fetchInternalTrackMetadata, fetchInternalTrackMetadataBatch },
    artistListeners: { enrichTracksWithArtistMonthlyListeners, sortTracksByArtistMonthlyListeners },
    playCounts: { fetchPlayCountsBatchNew, enrichTracksWithPlayCounts },
    releaseDates: { getTrackDetailsWithReleaseDate, processReleaseDatesConcurrently, processTrueReleaseDatesConcurrently },
    trackDetails: { getLikedIsrcsSet, refreshTrackAlbumInfo, fetchPopularityForMultipleTracks },
    audioStats: { getBatchTrackStats },
    colors: { getCachedDominantColor, getDominantColor },
  } = libraryMetadata;
  const setPlaylistImage = createPlaylistCoverWriter(() => Spicetify.Platform.PlaylistAPI, fetchWithSpotifyAuth);
  const { applyStandardSort, getPlayCountSortValue } = createStandardSort({
    isLocal: uri => URI.isLocal(uri),
    sortOrder: sortOrderState,
    sortTracksByArtistMonthlyListeners,
    shuffleArray,
  });
  const { energyWaveSort, randomizedEnergyWaveSort } = createEnergyWaveSorting({
    idb, fetchCoreMetadataBatch, getCamelotKey, shuffleArray, fastYield,
  });

  const { getCurrentUri, isLikedSongsPage, isLocalFilesPage } = createCurrentView(URI, () => Platform.History?.location?.pathname);
  const { fetchSourceNameAndArtist, fetchCleanSourceNameAndArtist } = createSourceNames({
    Spicetify, isLikedSongsPage, isLocalFilesPage,
    getPlaylistMetadata: uri => getFastPlaylistMetadata(uri),
  });
  const { getPlaylistTracks, getTracksFromFolder, getPlaylistTracksWithArtists } = createPlaylistTrackSources({
    uriApi: URI,
    readPlaylistContents: uri => getRawPlaylistContentsMinimal(uri, 'tracks'),
    readRootlistItems: async () => (await Platform.RootlistAPI.getContents()).items,
    notify: showNotification,
  });
  const getLocalFilesTracks = createLocalFilesSource(() => Platform.LocalFilesAPI.getTracks(), showNotification);
  const likeButtonSpotify = createLikeButtonSpotify(Spicetify, () => extraColumns.isSyntheticPlaylistUpdate());
  const {
    getLikedSongs, readLikedSongs, isTrackDirectlyLiked, isTrackRecordingLiked, getTrackLikedRank,
    ensureIndex: ensureLikedSongsIndex, updateIndex: updateLikedSongsIndex, invalidate: invalidateLikedSongsCache, isCachedLiked,
  } = createLikedSongs({
    readCollection: () => Platform.PlaylistAPI?.getContents?.('spotify:user:@me:collection'),
    readLibraryTracks: () => Platform.LibraryAPI.getTracks({ limit: Number.MAX_SAFE_INTEGER }),
    isLocal: uri => URI.isLocal(uri),
    getAccount: likeButtonSpotify.getAccount,
    getLikedIsrcsSet,
    hasLikedTrack: id => likeButton.library.has(id),
    hasLikedIsrc: isrc => likeButton.library.hasIsrc(isrc),
    notify: showNotification,
  });

  const localStorage = createSettingsStorage({
    cache: idb,
    storage: window.localStorage,
    spicetifyStorage: Spicetify.LocalStorage,
  });

  const { preventDragCloseModal, showSimpleInputModal, showConfirmationModal } = createLibraryDialogs(Spicetify, escapeHtml);
  const genreFilterSettings = createGenreFilterSettings(localStorage, showSimpleInputModal);
  const { getGenreFilterSources, showGenreFilterSettingsModal } = genreFilterSettings;
  const { createKeywordTag, setupKeywordInput } = createKeywordInput({
    escapeHtml, fetchSourceNameAndArtist, localStorage, showConfirmationModal, showNotification, showSimpleInputModal,
  });
  const fetchUserLibrary = () => readPlaylistSources({
    getRootlistItems: async () => (await Platform.RootlistAPI.getContents()).items,
    getPlaylistMetadata: uri => PlaylistAPI.getMetadata(uri),
    getLibraryContents: options => Platform.LibraryAPI.getContents(options),
  }, getLocalFilesTracks, LOCAL_FILES_COVER_URI);
  const showChangeSourceModal = createPlaylistSourcePicker({
    uri: URI, graphQL: GraphQL, getPlaylistMetadata: uri => PlaylistAPI.getMetadata(uri),
    FALLBACK_COVER_URI, LOCAL_FILES_COVER_URI, addLinkIconSvg, escapeHtml,
    folderIconSvg, getAllFollowedArtists, getLikedSongs, getLocalFilesTracks,
    isLikedSongsPage, isLocalFilesPage, localStorage, removeManualIconSvg, showNotification,
  });

  const preview = createTrackPreview(Spicetify, FALLBACK_COVER_URI, spotifyImageCache);
  const { createTrackRowMenu, createTrackImageObserver, getCachedSpotifyImage, cacheSpotifyImage, createMiniPlayerController } = preview;
  const trackDisplay = {
    fallbackCover: FALLBACK_COVER_URI,
    formatDuration,
    getCachedSpotifyImage,
  };

  const setPlaylistActionProgress = (message: string) => menu.setProgress(message);
  const libraryGenres = createLibraryGenres({
    Spicetify, idb, catalog: genreCatalog, getMetadataClient, fetchCoreMetadataBatch, fetchInternalTrackMetadata,
    getGenreFilterSources, setProgress: setPlaylistActionProgress,
    getBlacklistSources: () => genreBlacklist.getSettings().sources,
    getDisplaySources: () => ({
      spotify_artist: genreTags.settings.genreSourcesNpSpotify,
      everynoise_artist: genreTags.settings.genreSourcesNpEveryNoise,
      deezer: genreTags.settings.genreSourcesNpDeezer,
    }),
  });
  const { fetchAllTrackGenres, native, queue: { prefetchQueueTursoCache, clearQueueGenrePrefetch } } = libraryGenres;
  const { fetchNativeSpotifyTrackGenresBatch } = native;
  const { evaluateTasteMatch, loadCachedProfile: loadCachedTasteProfile } = createTasteMatch({
    idb, catalog: genreCatalog, native, getTopItems, getLikedSongs, getBatchTrackStats,
    getMetadataClient, fetchPlayCountsBatchNew, shuffleArray,
    isLocal: uri => Spicetify.URI.isLocal(uri), getCurrentUri, isLikedSongsPage,
    getCurrentPath: () => Spicetify.Platform.History.location?.pathname, wait, fastYield,
  });
  const playlistServices = createPlaylistServices({
    Spicetify, preferences, notify: showNotification,
    search: async (query, limit) => (await searchTracks(query, limit)).tracks.items,
    getPlaylistContents: () => extraColumns.playlist,
    clearViewSort: (uri, refresh) => extraColumns.clearPlaylistViewSort(uri, refresh),
    getPath: () => Platform.History.location.pathname,
    pushPath: path => Platform.History.push(path),
    setPermission: async (uri, permission) => Platform.PlaylistPermissionsAPI.setBasePermission(uri, permission),
  });
  const { playlists: playlistActions, localTracks, setQueueFromTracks, refreshCurrentPlaylist } = playlistServices;
  const {
    createPlaylist, addTracksToPlaylist, replacePlaylistTracks, replaceManagedPlaylistTracks,
    getReplacementTrackUris, writeManagedPlaylistTracks,
    addPlaylistToLibrary, movePlaylistToTop, navigateToPlaylist,
  } = playlistActions;
  const { convertLocalTracksToSpotify } = localTracks;

  const artistCatalogReads: Omit<ArtistCatalogMetadata, 'refreshTrackAlbumInfo'> = {
      getCatalogArtistName: async uri => {
        const result = await GraphQL.Request(GraphQL.Definitions.queryArtistOverview, {
          uri, locale: Spicetify.Locale.getLocale(), includePrerelease: false,
        });
        if (result.errors?.length) throw new Error(result.errors[0].message);
        return result.data.artistUnion.profile.name;
      },
      getReleases: async query => {
        const result = await GraphQL.Request(GraphQL.Definitions.queryArtistDiscographyAll, query);
        return result?.data?.artistUnion?.discography?.all;
      },
      getAppearances: async query => {
        const result = await GraphQL.Request(GraphQL.Definitions.queryArtistAppearsOn, query);
        return result?.data?.artistUnion?.relatedContent?.appearsOn;
      },
      searchTracks: async query => {
        const result = await GraphQL.Request(GraphQL.Definitions.searchTracks, query);
        return result?.data?.searchV2?.tracksV2?.items || [];
      },
      getAlbumTracks,
  };

  const artistDiscography = createArtistDiscography({
    storage: localStorage,
    metadata: {
      ...artistCatalogReads,
      refreshTrackAlbumInfo, enrichTracksWithPlayCounts, getCleanTitle,
      fetchPopularity: (tracks, progress, skip) => fetchPopularityForMultipleTracks(tracks, progress, 1, skip),
      deduplicateArtistTracks: async (tracks, progress, sortType) =>
        (await deduplicateTracks(tracks, true, true, progress, sortType)).unique,
      getArtistName: async uri => (await fetchSourceNameAndArtist(uri)).sourceName,
      getArtistImageUrl,
    },
    playlists: {
      getUser: () => Platform.UserAPI.getUser(),
      getRootlistItems: async () => (await Platform.RootlistAPI.getContents()).items,
      getFastMetadata: uri => getFastPlaylistMetadata(uri),
      toBase64, setPlaylistImage,
    },
    getEnergyWaveShuffle: () => preferences.useEnergyWaveShuffle,
    runSort: (sortType, options) => handleSortAndCreatePlaylist(sortType, options),
    ui: {
      isProcessing: () => menu.isProcessing(),
      setButtonProcessing: () => menu.setProcessing(true),
      setProgress: setPlaylistActionProgress,
      resetButtons, showNotification, escapeHtml,
      fallbackCover: FALLBACK_COVER_URI,
      startCatalogLoading: () => {
        menu.showLoader();
        menu.setProcessing(true);
      },
      clearSortMenus: closeAllMenus,
      saveSettings, showSortOptions: showSimpleInputModal, toggleContextMenuItem,
    },
  });

  const { deduplicateTracks, compareDuplicateKeepers } = createTrackDeduplication({
    idb, fetchCoreMetadataBatch, fetchInternalTrackMetadataHttp,
    isLocal: uri => Spicetify.URI.isLocal(uri),
    ensureLikedSongsIndex, getTrackLikedRank, fastYield,
    keepsTrackVersions: artistDiscography.keepsTrackVersions,
  });
  const customSchedules = createCustomSchedulePicker(localStorage, showConfirmationModal, showNotification);
  const dynamicPlaylists = createDynamicPlaylists({
    storage: localStorage,
    schedules: customSchedules,
    history: {
      read: key => idb.get('jobHistory', key),
      write: (key, uris) => idb.setCommitted('jobHistory', key, uris),
      insertIfAbsent: (key, uris) => idb.insertIfAbsentCommitted('jobHistory', key, uris),
      remove: keys => idb.delMany('jobHistory', keys),
      readAll: () => idb.getAll('jobHistory'),
      restore: async entries => {
        await idb.clear('jobHistory');
        await idb.setMany('jobHistory', Object.entries(entries).map(([key, val]) => ({ key, val })));
      },
    },
    sources: {
      uri: URI,
      isLikedSongsPage, isLocalFilesPage, getPlaylistTracks, getLikedSongs,
      getLocalFilesTracks, getAlbumTracks, getTracksFromFolder,
      getArtistTracks: uri => artistDiscography.getTracks(uri, { isHeadless: true }),
      prepareArtistTracks: (tracks, sortType) => artistDiscography.prepareTracks(tracks, { isHeadless: true, sortType }),
      convertLocalTracks: async (tracks, mode) => (await convertLocalTracksToSpotify(tracks, () => {}, mode)).convertedTracks,
    },
    playlists: {
      getMetadata: async uri => (await PlaylistAPI.getMetadata(uri)) ?? {},
      getRootlistItems: async () => (await Platform.RootlistAPI.getContents())?.items ?? [],
      getUser: async () => (await Platform.UserAPI.getUser()) ?? {},
      createPlaylist, addPlaylistToLibrary, replacePlaylistTracks: replaceManagedPlaylistTracks, setPlaylistImage,
      isDefaultMosaicCover, imageUrlToBase64, toBase64,
      prependTracks: (uri, tracks) => PlaylistAPI.add(uri, tracks, { before: 0 }),
      setAttributes: (uri, attributes) => PlaylistAPI.setAttributes(uri, attributes),
    },
    metadata: {
      fetchCoreMetadataBatch, getLikedIsrcsSet, getAllFollowedArtists, enrichTracksWithPlayCounts,
      enrichTracksWithArtistMonthlyListeners, getBatchTrackStats,
      fetchPopularity: (tracks, skipNetwork) => fetchPopularityForMultipleTracks(tracks, () => {}, 1, skipNetwork),
      getReleaseDates: tracks => processReleaseDatesConcurrently(tracks, () => {}, getTrackDetailsWithReleaseDate),
      getTrueReleaseDates: tracks => processTrueReleaseDatesConcurrently(tracks, () => {}),
    },
    genres: {
      getGenreFilterSources, getGenreMapping, showGenreFilterSettingsModal, fetchAllTrackGenres,
      buildGenreFilterTrackMap, filterTracksByGenres, normalizeGenre, resolveGenreForFilter,
      isSpotifyTrackExcludedConcept, getFilterCatalogSubgenresPool, buildGenreSearchMatchSet,
      getSubgenreParentLabel, buildTrackGenresForFilter, translateGenreSelectionForGrouping,
      saveGenreFilterSources: sources => localStorage.setItem(STORAGE_KEY_GENRE_FILTER_SOURCES, JSON.stringify(sources)),
      getCachedGenreMapping,
      hasCachedGenres: libraryGenres.hasCachedGenres,
      isMappedGenre: (genre, catalog) => {
        const key = getNormalizedGenreKey(genre);
        return !!VARIANT_TO_MAIN_GENRE_MAP[key] ||
          !!VARIANT_TO_MAIN_COUNTRY_MAP[key] ||
          isWhitelistedGenre(genre, catalog) ||
          normalizeGenreTags(genre, catalog).length > 0;
      },
    },
    sorting: {
      getMenuItems: () => menuItems,
      isSortReversed: sortType => !!sortOrderState[sortType],
      getEnergyWaveShuffleEnabled: () => preferences.useEnergyWaveShuffle,
      getCleanTitle, applyStandardSort, getCamelotSortValue, randomizedEnergyWaveSort, shuffleArray,
      deduplicateTracks: async (tracks, artistContext, sortType) => (await deduplicateTracks(tracks, true, artistContext, undefined, sortType)).unique,
      energyWaveSort: (tracks, reverse) => energyWaveSort(tracks, 'wave', { reverse }),
      evaluateTasteMatch: tracks => evaluateTasteMatch(tracks, () => {}),
    },
    ui: {
      showNotification, showDetailedError, showConfirmationModal, showSimpleInputModal, showChangeSourceModal,
      escapeHtml, parseDateFilterString, normalizeDateInputString, setupDatePicker, createKeywordTag, setupKeywordInput,
      fallbackCover: FALLBACK_COVER_URI, placeholderSvg: PLACEHOLDER_SVG_DATA_URI, settingsIcon: settingsIconSvg,
    },
    getCurrentUri, fetchUserLibrary, escapeRegExp,
    getLocalFilesHandling: () => preferences.localFilesHandling,
    getArtistDetails: async uri => {
      const response = await GraphQL.Request(GraphQL.Definitions.queryArtistOverview, { uri, locale: 'en', includePrerelease: false });
      const artist = response.data.artistUnion;
      return { name: artist.profile.name, coverUrl: artist.visuals.avatarImage?.sources?.[0]?.url };
    },
    getAlbumDetails: async uri => {
      const response = await GraphQL.Request(GraphQL.Definitions.getAlbum, { uri, locale: 'en', offset: 0, limit: 1 });
      const album = response.data.albumUnion;
      return {
        name: album.name,
        artistNames: album.artists.items.map(artist => artist.profile ? artist.profile.name : artist.name),
        coverUrl: album.coverArt.sources[0].url,
        totalTracks: album.tracksV2 ? album.tracksV2.totalCount : album.tracks.totalCount,
      };
    },
  });

  const dedicatedPlaylists = createDedicatedPlaylists({
    storage: localStorage,
    schedules: customSchedules,
    playlists: {
      createPlaylist,
      getRootlistItems: async () => (await Platform.RootlistAPI.getContents()).items,
      getMetadata: uri => PlaylistAPI.getMetadata(uri),
      setAttributes: (uri, attributes) => PlaylistAPI.setAttributes(uri, attributes),
      getUserDisplayName: async () => (await Platform.UserAPI.getUser()).displayName,
      getOverwriteCustomDescription: () => preferences.overwriteCustomDescription,
      movePlaylistToTop, addPlaylistToLibrary, isDefaultMosaicCover, setPlaylistImage,
      writeTracks: (id, uris, replace) => writeManagedPlaylistTracks(id, getReplacementTrackUris(uris), replace),
      navigateToPlaylist,
    },
    tracks: {
      getTopTracks: (range, limit) => getTopItems('tracks', range, limit),
      getAllFollowedArtists,
      getArtistReleases: async uri => {
        const response = await GraphQL.Request(GraphQL.Definitions.queryArtistDiscographyAll, { uri, order: 'DATE_DESC', offset: 0, limit: 20 });
        if (response?.errors) return [];
        const releases = response?.data?.artistUnion?.discography?.all?.items ?? [];
        return releases.flatMap(release => {
          const album = release.releases?.items?.[0];
          return album ? [album] : [];
        });
      },
      getAlbumTracks: (id, date, name) => getAlbumTracks(id, date, false, name),
      processTrueReleaseDates: processTrueReleaseDatesConcurrently,
      getPlaylistTracks,
      getCandidateTracks: fetchInternalTrackMetadataBatch,
      getTrackPlayability: async uri => (await GraphQL.Request(GraphQL.Definitions.getTrack, { uri }))?.data?.trackUnion?.playability,
      searchGenreTracks: async (genre, offset) => {
        const response = await GraphQL.Request(GraphQL.Definitions.searchTracks, {
          searchTerm: `genre:"${genre}"`, offset, limit: 50, numberOfTopResults: 50, includePreReleases: false,
        });
        return response?.data?.searchV2?.tracksV2?.items ?? [];
      },
    },
    genres: {
      getCatalog: getGenreMapping,
      fetchAllTrackGenres,
      shuffleArray,
    },
    discovery: {
      getTopItems, getLikedSongs, getLikedIsrcsSet, getRecentlyPlayedTracks,
      fetchRadioSeed: uri => fetchWithSpotifyAuth(`https://spclient.wg.spotify.com/inspiredby-mix/v2/seed_to_playlist/${uri}?response-format=json`, {}, 10000),
      getRadioContents: uri => PlaylistAPI.getContents(uri),
      getRelatedArtists: async uri => (await GraphQL.Request(GraphQL.Definitions.queryArtistRelated, { uri }))?.data?.artistUnion?.relatedContent?.relatedArtists?.items,
      getArtistOverview: uri => GraphQL.Request(GraphQL.Definitions.queryArtistOverview, { uri, locale: 'en', includePrerelease: false }),
      getExternalSetting: key => Spicetify.LocalStorage.get(key),
      isLocal: uri => URI.isLocal(uri),
      fetchAlbumTrackUrisBatch, fetchCoreMetadataBatch, fetchNativeSpotifyTrackGenresBatch,
      fetchPopularityForMultipleTracks, getBatchTrackStats, getCleanTitle, isCountryOnly,
      mapAndNormalizeGenres, normalizeGenre, resolveMappedGenreScore, energyWaveSort,
      pca: statistics.pca, createClusterModel: count => new DiagonalGaussianMixture(count), clamp: statistics.clamp, moodDescriptors: MOOD_DESCRIPTORS_SET,
      minimumGenreScore: SPOTIFY_TRACK_GENRE_MIN_SCORE, metadataMaxAge: CACHE_EXPIRE_METADATA,
    },
    cache: {
      getAllCovers: () => idb.getAll('generatedCovers'),
      removeCoverKeys: keys => idb.delMany('generatedCovers', keys),
      saveCoverEntries: entries => idb.setMany('generatedCovers', entries),
      getCover: id => idb.get('generatedCovers', customCoverKey(id)),
      setCover: (id, image) => idb.set('generatedCovers', customCoverKey(id), image),
      removeCover: id => idb.del('generatedCovers', customCoverKey(id)),
      readTrackMetadata: (ids, maxAge) => idb.getMany('trackMetadata', ids, maxAge),
    },
    ui: {
      showNotification, showConfirmationModal: options => showConfirmationModal(options), startProcessing, resetButtons, escapeHtml,
      setProgress: setPlaylistActionProgress,
      createKeywordTag, setupKeywordInput, settingsIcon: settingsIconSvg,
      fallbackCover: FALLBACK_COVER_URI, plusIcon: plusSvgIcon, removeIcon: removeSvgIcon,
    },
    stats: {
      getCounts: async () => {
        const response = await requestBackend(`${STATS_URL}/counts`);
        return response.ok ? response.json() : {};
      },
      increment: async type => { await requestBackend(`${STATS_URL}/increment?key=${type}`, { method: 'POST' }); },
    },
    escapeRegExp, inferDatePrecision, isStrictlyEarlierDate,
    versionPatterns: trackVersionPatterns,
  }, generateSpotifyRecommendations);

  const playlistSources: PlaylistSources = {
    uri: URI,
    getCurrentUri, isLikedSongsPage, isLocalFilesPage, getPlaylistTracks, getLikedSongs,
    getLocalFilesTracks, getAlbumTracks, getTracksFromFolder,
  };
  const playlistReports = createPlaylistReports({
    escapeHtml, exportJsonFile, navigateToPlaylist, showNotification, trackDisplay,
    createTrackImageObserver, createTrackRowMenu,
  });

  const { handleSortAndCreatePlaylist, shuffleAndPlay, convertLocalPlaylistToSpotify } =
    createPlaylistActionHandlers({
      Spicetify, services: playlistServices, sources: playlistSources, libraryMetadata,
      getAllFollowedArtists, fetchAllTrackGenres, artistDiscography, artistCatalogReads,
      sorting: {
        deduplicateTracks, applyStandardSort, randomizedEnergyWaveSort, evaluateTasteMatch,
        energyWaveSort: (tracks, reverse) => energyWaveSort(tracks, 'wave', { reverse }),
      },
      getFastPlaylistMetadata: uri => getFastPlaylistMetadata(uri), getUser,
      fetchSourceNameAndArtist, setPlaylistImage, runDedicatedSort: dedicatedPlaylists.runSort,
      preferences: libraryPreferences, storage: localStorage,
      ui: { startProcessing, resetButtons, setProgress: setPlaylistActionProgress, showLoader: () => menu.showLoader(), notify: showNotification },
      confirm: showConfirmationModal, fetchUserLibrary, showChangeSourceModal, reports: playlistReports,
    });

  const likeButton = createLikeButtonFeature({
    storage: localStorage,
    spotify: likeButtonSpotify,
    cache: {
      load: key => idb.get('staticData', key),
      save: (key, tracks) => idb.set('staticData', key, tracks),
    },
    metadata: libraryMetadata.likes,
    readLikedSongs,
    invalidateLikedSongs: () => {
      invalidateLikedSongsCache();
      genreBlacklist.invalidatePrefetch({ retryLive: true });
    },
    onMembershipChanged: updateLikedSongsIndex,
    getCurrentUri,
    getPathname: () => Platform.History.location?.pathname,
    isArtist: uri => URI.isArtist(uri),
    isAlbum: uri => URI.isAlbum(uri),
    navigate: path => Platform.History.push(path),
    notify: showNotification,
    closeAllMenus,
    styleMenu: element => menu.styleMenu(element),
    getMenuTextColor: getNativeMenuTextColor,
    parseMenuIcon: svg => parseAndResizeIcon(svg),
    openLocationSettings: (toggleOptions, save) => showSimpleInputModal({
      mode: 'toggles',
      title: "Like Button Locations",
      toggleOptions,
      onSave: (result, _saveButton, closeModal) => {
        save(result);
        closeModal();
      },
    }),
    onSettingsChange: saveSettings,
    onLocationsChange: () => extraColumns.onPageChange(),
  });

  const nowPlayingData = createNowPlayingData({
    storage: localStorage,
    spotify: {
      getPlayingTrack: () => Spicetify.Player.data?.item,
      isLocalTrack: uri => URI.isLocalTrack(uri),
      navigate: path => Platform.History.push(path),
    },
    metadata: libraryMetadata.nowPlaying,
    formatKey,
    escapeHtml,
    notify: showNotification,
    onSettingsChange: saveSettings,
  });

  const genreBlacklist = createGenreBlacklist({
    storage: localStorage,
    spotify: {
      getPlayback: () => Spicetify.Player.data,
      isLocal: uri => URI.isLocal(uri),
      contains: async uri => Platform.LibraryAPI?.contains?.(uri),
      isCachedLiked,
      next: () => Spicetify.Player.next(),
      pause: () => Spicetify.Player.pause(),
    },
    data: {
      ...libraryGenres.blacklist,
      musicModelGenres,
      readDisplayGenres: (uri): Promise<GenreMap | undefined> => genreTags.readTrackGenresForBlacklist(uri),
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
      recordSilentSkip: message => notificationHistory.record(message, 'info', false),
      refreshWindowDisplay: (): void => { genreTags.refreshWindowDisplay(); },
      isBlocking: (): boolean => genreTags.isBlocking(),
      onSettingsChange: saveSettings,
    },
  });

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
      getPlaylistInfo: async uri => {
        const metadata = await PlaylistAPI.getMetadata(uri);
        return { title: metadata?.name, coverUrl: metadata?.images?.[0]?.url };
      },
      getAlbumInfo: async uri => {
        const result = await GraphQL.Request(GraphQL.Definitions.getAlbum, { uri, locale: "en", offset: 0, limit: 1 });
        const album = result?.data?.albumUnion;
        return { title: album?.name, coverUrl: album?.coverArt?.sources?.[0]?.url };
      },
      getArtistName: async uri => {
        const result = await GraphQL.Request(GraphQL.Definitions.queryArtistOverview, {
          uri, locale: Spicetify.Locale.getLocale(), includePrerelease: false,
        });
        return result?.data?.artistUnion?.profile?.name;
      },
      localFilesCover: LOCAL_FILES_COVER_URI,
      getCollectionGenres: async (tracks, progress, sources) => {
        const { rawTrackGenres } = await fetchAllTrackGenres(tracks, progress, null, sources);
        return rawTrackGenres;
      },
    },
    blacklist: genreBlacklist,
    getCurrentUri,
    getPlayingTrack: () => Spicetify.Player.data?.item,
    getNowPlayingTrackInfo: () => getNowPlayingBarElements().trackInfo,
    getPlaylistPath: uri => URI.fromString(uri)?.toURLPath(true),
    navigate: path => Spicetify.Platform.History.push(path),
    getCachedColor: getCachedDominantColor,
    getDominantColor: (url, uri) => getDominantColor(url, uri),
    escapeHtml,
    addHoverEffect,
    notify: showNotification,
    onSettingsChange: saveSettings,
    resetQueuePrefetch: clearQueueGenrePrefetch,
    toggleContextMenuItem,
  });
  const chatController = createChatController({
    storage: localStorage,
    createPanel: chatIdentity ? () => createAndInitializeChatPanel({
      identity: chatIdentity,
      storage: localStorage,
      getSpotifyUser: () => Spicetify.Platform.UserAPI.getUser(),
      showNotification,
    }) : null,
    showNotification,
  });

  const { handleVibeFilter, showVibeFilterModal } = createVibeFilter({
    Spicetify, artistDiscography, storage: localStorage, preferences, convertLocalTracksToSpotify,
    getBatchTrackStats, getArtistImageUrl, fetchSourceNameAndArtist, stripSortSuffixes,
    sources: {
      getCurrentUri, getPlaylistTracks, getLikedSongs, getLocalFilesTracks, getAlbumTracks, isLikedSongsPage, isLocalFilesPage,
    },
    playlists: {
      createPlaylist, addTracksToPlaylist, addPlaylistToLibrary, navigateToPlaylist, setPlaylistImage,
      setQueueFromTracks, imageUrlToBase64, toBase64, isDefaultMosaicCover,
    },
    sorting: { energyWaveSort, randomizedEnergyWaveSort, shuffleArray },
    ui: { escapeHtml, resetButtons, settingsIconSvg, showNotification, setProgress: setPlaylistActionProgress, startProcessing },
  });

  const handleGenreFilter = createGenreFilter({
    uri: URI, artistDiscography, convertLocalTracksToSpotify, storage: localStorage, preferences, settings: genreFilterSettings,
    sources: {
      getCurrentUri, getPlaylistTracks, getLikedSongs, getLocalFilesTracks, getAlbumTracks, isLikedSongsPage, isLocalFilesPage,
    },
    genres: {
      getCachedGenreMapping, getGenreMapping, getNormalizedGenreKey, getSubgenreParentLabel, buildGenreSearchMatchSet,
      isWhitelistedGenre, normalizeGenre, normalizeGenreTags, translateGenreSelectionForGrouping,
      VARIANT_TO_MAIN_COUNTRY_MAP, VARIANT_TO_MAIN_GENRE_MAP, fetchAllTrackGenres, filterTracksByGenres, buildGenreFilterTrackMap,
    },
    metadata: {
      enrichTracksWithPlayCounts, fetchPopularityForMultipleTracks, enrichTracksWithArtistMonthlyListeners,
      getReleaseDates: (tracks, progress) => processReleaseDatesConcurrently(tracks, progress),
      getTrueReleaseDates: processTrueReleaseDatesConcurrently, fetchCleanSourceNameAndArtist,
    },
    sorting: { deduplicateTracks, applyStandardSort, getSortTypeInfo },
    playlists: {
      addPlaylistToLibrary, addTracksToPlaylist, createPlaylist, replacePlaylistTracks, navigateToPlaylist,
      setAttributes: playlistActions.setAttributes,
      getMetadata: uri => PlaylistAPI.getMetadata(uri),
      getUser: () => Platform.UserAPI.getUser(),
      refreshCurrentPlaylist,
    },
    setQueueFromTracks,
    ui: {
      showConfirmationModal, preventDragCloseModal, escapeHtml, resetButtons, saveSettings, selectAllIconSvg,
      setButtonProcessing: processing => menu.setProcessing(processing),
      settingsIconSvg, showNotification, setProgress: setPlaylistActionProgress, startProcessing,
    },
  });

  const extraColumns = createExtraColumns({
      storage: localStorage,
      playlistAPI: PlaylistAPI,
      player: Platform.PlayerAPI,
      nativePlaylistSettings: Platform.LocalStorageAPI,
      getCurrentUri,
      getPathname: () => Platform.History.location?.pathname,
      getCurrentPlaylistName,
      isPlaylist: (uri) => URI.isPlaylistV1OrV2(uri),
      isAlbum: (uri) => URI.isAlbum(uri),
      isArtist: (uri) => URI.isArtist(uri),
      isLikedSongs: isLikedSongsPage,
      isLocalFiles: isLocalFilesPage,
      isLocalTrack: (uri) => URI.isLocal(uri),
      navigate: (path) => Platform.History.push(path),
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
  }, columnMetadataCache);
  const {
      getMinimal: getRawPlaylistContentsMinimal,
      getFastMetadata: getFastPlaylistMetadata,
      fetchAll: fetchAllRawPlaylistItems,
      invalidate: invalidateRawPlaylistItems,
  } = extraColumns.playlist;

  const updateShuffleContextMenu = createShuffleContextMenu(
    URI, toggleContextMenuItem, () => preferences.showShuffleContextMenu,
    uri => shuffleAndPlay(uri, "Error from context menu shuffle:"),
  );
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
      escapeHtml, exportJsonFile, onPageChange, preventDragCloseModal, showSimpleInputModal,
      notify: showNotification,
      confirm: showConfirmationModal,
      reload: () => location.reload(),
      closeMenu: () => menu.closeIfOpen(),
      updateShuffleContextMenu,
      resetSubmenus: () => menu.resetSubmenus(),
    },
  });

  function saveSettings() {
    settingsBackup.saveSettings();
  }


  async function prefetchNextTrackData() {
      if (!Spicetify.Platform?.PlayerAPI?.getQueue) return;

      const shouldPrefetchDisplayGenres = Boolean(genreTags.settings.showGenreTags && genreTags.settings.showGenreTagsNowPlaying);
      const shouldPrefetchBlacklist = genreBlacklist.hasActiveRules();

      if (!shouldPrefetchDisplayGenres && !shouldPrefetchBlacklist && !nowPlayingData.hasPrefetchData()) return;

      try {
          await wait(500);

          const queueData = await Spicetify.Platform.PlayerAPI.getQueue();
          const allUpcoming = [...(queueData.queued || []), ...(queueData.nextUp || [])];

          if (allUpcoming.length === 0) return;
          const nextTrack = allUpcoming[0];

          if (!nextTrack || !nextTrack.uri || Spicetify.URI.isLocal(nextTrack.uri)) return;

          if (shouldPrefetchDisplayGenres || shouldPrefetchBlacklist) {
              await prefetchQueueTursoCache(allUpcoming, { shouldPrefetchDisplayGenres, shouldPrefetchBlacklist }).catch(() => {});
          }

          const trackId = nextTrack.uri.split(":")[2];
          let albumId = nextTrack.album?.uri?.split(":")[2];

          if (!albumId && nextTrack.metadata?.album_uri) {
              albumId = nextTrack.metadata.album_uri.split(":")[2];
          }

          const extractedArtists = Array.isArray(nextTrack.artists) && nextTrack.artists.length > 0
              ? nextTrack.artists
              : (nextTrack.metadata?.artist_name || nextTrack.metadata?.artist_uri
                  ? [{
                      name: nextTrack.metadata.artist_name || "",
                      uri: nextTrack.metadata.artist_uri || null,
                      id: nextTrack.metadata.artist_uri ? nextTrack.metadata.artist_uri.split(":")[2] : null
                  }]
                  : []);

          const mockTrackObj = {
              uri: nextTrack.uri,
              name: nextTrack.name || nextTrack.metadata?.title || "",
              artists: extractedArtists,
              metadata: nextTrack.metadata || {},
              albumUri: albumId ? `spotify:album:${albumId}` : null,
              albumId: albumId,
              artistName: extractedArtists[0]?.name || nextTrack.metadata?.artist_name || "",
              track: {
                  id: trackId,
                  album: { id: albumId }
              }
          };

          const displayGenresPromise = shouldPrefetchDisplayGenres
              ? genreTags.fetchDisplayGenres(mockTrackObj).catch(() => {})
              : Promise.resolve();

          if (shouldPrefetchBlacklist) {
              genreBlacklist.prefetch(mockTrackObj, displayGenresPromise).catch(() => {});
          }

          nowPlayingData.prefetch(mockTrackObj);
      } catch (e) {
      }
  }

  function getSortTypeInfo(sortType: string) {
    return sortTypeInfo(sortType, preferences.useEnergyWaveShuffle);
  }

  const handleCustomFilter = createCustomFilter({
    Spicetify, sources: playlistSources, getUser, artistDiscography, libraryMetadata, getAllFollowedArtists,
    deduplicateTracks, getPlayCountSortValue, randomizedEnergyWaveSort, preview,
    playlistServices, sourceNames: { fetchSourceNameAndArtist, fetchCleanSourceNameAndArtist },
    preferences: libraryPreferences, storage: localStorage, saveSettings,
    ui: {
      startProcessing, resetButtons, setProgress: setPlaylistActionProgress, showNotification,
      confirmModify: showConfirmationModal, createKeywordTag, setupKeywordInput,
      setButtonProcessing: (processing) => menu.setProcessing(processing), closeMenus: () => menu.closeIfOpen(),
    },
  });
  const handlePlaylistAudit = createPlaylistAudit({
    Spicetify, sources: playlistSources, getUser, storage: localStorage, libraryMetadata,
    getLibraryAPI: () => Spicetify.Platform?.LibraryAPI,
    getArtistTracks: artistDiscography.getTracks, fetchCleanSourceNameAndArtist,
    deduplicateTracks, compareDuplicateKeepers, getCachedTrackMetadata: ids => idb.getMany('trackMetadata', ids),
    playlists: playlistActions, fetchAllPlaylistItems: fetchAllRawPlaylistItems,
    createMiniPlayer: createMiniPlayerController, getCurrentTrackUri: preview.getCurrentTrackUri, trackDisplay,
    likes: {
      isDirectlyLiked: isTrackDirectlyLiked, isIsrcLiked: isTrackRecordingLiked,
      setTrackLiked: likeButton.library.setMembership, recordChanges: likeButton.library.recordChanges,
    },
    ui: {
      closeMenus: closeAllMenus, showNotification, confirm: showConfirmationModal,
      startProcessing, resetButtons, setProgress: setPlaylistActionProgress,
      exportJsonFile, createTrackRowMenu, createTrackImageObserver,
    },
  });

  installLibraryStyles();

  const handlePlaylistAnalysis = createPlaylistAnalysis({
    Spicetify, sources: playlistSources, artistDiscography, fetchSourceNameAndArtist, libraryMetadata,
    getPlaylistTracksWithArtists,
    imageCache: spotifyImageCache, cacheImage: cacheSpotifyImage, convertLocalTracksToSpotify,
    storage: localStorage, genres: libraryGenres.analysis, showVibeFilter: showVibeFilterModal,
    showNotification, showSimpleInputModal, startProcessing, resetButtons,
    closeMenus: closeAllMenus, setProgress: setPlaylistActionProgress,
  });

  const menuItems = createMenuItems({
    openMixTools: () => {
      closeAllMenus();
      playlistToolsMenu?.open(menu.button);
    },
    audit: handlePlaylistAudit,
    openVibeFilter: handleVibeFilter,
    openGenreFilter: handleGenreFilter,
    openGenreSettings: () => {
      closeAllMenus();
      showGenreFilterSettingsModal(getGenreFilterSources(), (sources) => {
        localStorage.setItem(STORAGE_KEY_GENRE_FILTER_SOURCES, JSON.stringify(sources));
        showNotification("Genre Filter sources updated.");
      });
    },
    openCustomFilter: handleCustomFilter,
    convertToSpotify: convertLocalPlaylistToSpotify,
    createPlaylist: () => {
      closeAllMenus();
      dedicatedPlaylists.showWindow();
    },
    openDynamicPlaylists: () => {
      closeAllMenus();
      dynamicPlaylists.showWindow();
    },
    analyze: handlePlaylistAnalysis,
    openSettings: () => { settingsBackup.showSettingsModal(); },
  }, Boolean(localStorage.getItem("TrashSongList") || (Spicetify.LocalStorage && Spicetify.LocalStorage.get("TrashSongList"))));

  const menu = createLibraryMenu({
    items: menuItems, sortOrder: sortOrderState, uri: URI,
    getCurrentUri, isLikedSongsPage, isLocalFilesPage,
    runSort: handleSortAndCreatePlaylist,
    shuffleAndQueue: () => shuffleAndPlay(getCurrentUri(), "Error during shuffle and play:"),
    confirm: showConfirmationModal,
    closeLikeOverlays: likeButton.closeOverlays,
    closeColumnSelector: extraColumns.closeSelector,
  });
  function closeAllMenus() {
    menu.close();
  }

  function startProcessing(buttonText?: string | null) {
    menu.startProcessing(buttonText);
  }

  function resetButtons() {
    menu.resetButtons();
  }

  function onPageChange() {
    likeButton.onPageChange();
    menu.mount();
    genreTags.updateArtistPageGenres();
    extraColumns.onPageChange();
  }

  observeLibraryPage(document.body, {
    onPageChange,
    onNowPlayingChange: () => nowPlayingData.scheduleUiCheck(genreTags.reconcileNowPlayingTags),
  });

  Spicetify.Platform.History.listen(onPageChange);

  const startupInterval = setInterval(() => {
    if (Spicetify.Player?.data) {
      clearInterval(startupInterval);
      menu.refreshTheme();
    }
  }, 100);

  await idb.init();
  // The bundled catalog replaces the old CDN snapshot on every build.
  await idb.del('staticData', 'genre_playlist_map');
  await settingsBackup.hydrateSettings();
  await dynamicPlaylists.migrateJobHistory();

  await loadCachedTasteProfile();
  await notificationHistory.load();
  settingsBackup.loadSettings();
  getGenreMapping().catch(() => {});

  likeButton.applySettings();

  startBoxsmixScheduler(dedicatedPlaylists.checkAndRunJobs, dynamicPlaylists.checkAndRunJobs, SCHEDULER_INTERVAL_MINUTES * 60 * 1000);

  extraColumns.install();

  Spicetify.Player.addEventListener("songchange", async () => {
      if (await genreBlacklist.onSongChange()) return;

      const p1 = nowPlayingData.display();
      const p2 = genreTags.displayGenreTags();

      await Promise.allSettled([p1, p2]);

      prefetchNextTrackData();

      genreTags.refreshOnSongChange();
  });

  void nowPlayingData.display();
  genreTags.displayGenreTags();
  prefetchNextTrackData();
  genreTags.updateGenresContextMenu();

  artistDiscography.updateContextMenu();
  updateShuffleContextMenu();
  console.log(`BoxsMix loaded`);
  onPageChange();
}
