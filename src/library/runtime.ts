import { BOXSMIX_ICON } from '../icon.ts';
import { playlistToolsMenu } from '../playlist/playlist-tools-menu.ts';
import topTracksCoverUrl from '../../assets/base-covers/top.jpg';
import { boxsmixApi, requestBackend } from './backend.ts';
import { createBoxsmixCache } from './cache.ts';
import { createChatController } from './chat/controller.ts';
import { getBoxsmixChatIdentity } from './chat/identity.ts';
import { createAndInitializeChatPanel } from './chat/panel.ts';
import { request, startBoxsmixScheduler, wait } from './effects.ts';
import { createPlaylistIconSvg, genreFilterIconSvg, settingsSvg } from './icons.ts';
import { customFilterIconSvg } from './custom-filter/icons.ts';
import { showCustomFilterModal } from './custom-filter/modal.ts';
import { prepareFilterTracks } from './custom-filter/tracks.ts';
import type { BoxsmixHost } from '../spotify/host.ts';
import type { BoxsmixStoreValues, GenreSource, SortMenuItem } from './models.ts';
import type { ClientData } from '../spotify/host.ts';
import { createLikeButtonFeature } from './like-button/controller.ts';
import { createLikeButtonSpotify } from './like-button/spotify.ts';
import { likeWrapperSelector } from './like-button/styles.ts';
import { createExtraColumns } from './extra-columns/controller.ts';
import { createExtraColumnMetadataCache } from './extra-columns/metadata-cache.ts';
import { COLUMN_SELECTOR_ID } from './extra-columns/selector.ts';
import { extraColumnGridStyles } from './extra-columns/styles.ts';
import { analyzeCurrentView } from './playlist-analysis/controller.ts';
import { auditCurrentView } from './playlist-audit/controller.ts';
import type { AuditMode } from './playlist-audit/types.ts';
import { createDynamicPlaylists } from './dynamic-playlists/controller.ts';
import { createDedicatedPlaylists } from './dedicated-playlists/controller.ts';
import { createTrackDeduplication } from './deduplication/deduplicate.ts';
import { createEnergyWaveSorting } from './energy-wave/sort.ts';
import { createArtistDiscography } from './artist-discography/controller.ts';
import { customCoverKey } from './dedicated-playlists/cover-backup.ts';
import { generateSpotifyRecommendations } from './dedicated-playlists/discovery.ts';
import type { ArtistCatalogMetadata } from './artist-discography/catalog.ts';
import { createSortAction } from './playlist-actions/controller.ts';
import type { PlaylistSources, SortMetadata, TrackSorting } from './playlist-actions/dependencies.ts';
import { createLocalTrackActions } from './playlist-actions/local-tracks.ts';
import { createPlaylistWrites } from './playlist-actions/playlists.ts';
import { createPlaylistQueue } from './playlist-actions/queue.ts';
import { createPlaylistReorder } from './playlist-actions/reorder.ts';
import { createShuffleAndPlay, getShuffleArtistTracks } from './playlist-actions/shuffle.ts';
import { GROUPING_SORT_TYPES, getSortTypeInfo as sortTypeInfo } from './playlist-actions/sort-types.ts';
import { compareNullableNumeric, createStandardSort } from './playlist-actions/standard-sort.ts';
import { createCustomSchedulePicker, SCHEDULER_INTERVAL_MINUTES } from './playlist-schedule.ts';
import { createSettingsBackupFeature } from './settings-backup/controller.ts';
import { createNotificationHistory } from './settings-backup/notification-history.ts';
import { createLibraryPreferences, sortReverseKey, STORAGE_KEY_GENRE_FILTER_SOURCES } from './settings-backup/preferences.ts';
import { createSettingsStorage } from './settings-backup/storage.ts';
import { createGenreBlacklist } from './genre-blacklist/controller.ts';
import { createGenreTags } from './genre-tags/controller.ts';
import type { GenreMap } from './genre-tags/types.ts';
import { genreTagStyles } from './genre-tags/tags.ts';
import { getNowPlayingBarElements, NOW_PLAYING_DATA_CLASS, nowPlayingDataStyles } from './now-playing-data/bar.ts';
import { createNowPlayingData } from './now-playing-data/controller.ts';
import { readPlaylistSources } from './playlist-picker/library.ts';
import { createPlaylistSourcePicker } from './playlist-picker/modal.ts';
import { addHoverEffect, createLibraryDialogs } from './ui/dialogs.ts';
import { createKeywordInput } from './ui/keywords.ts';
import { createVibeFilter } from './vibe-filter/controller.ts';
import { VIBE_DEFS } from './vibe-filter/definitions.ts';
import { calculateTrackVibeScores } from './vibe-filter/scores.ts';
import { createGenreFilter } from './genre-filter/controller.ts';
import { createGenreFilterSettings } from './genre-filter/settings.ts';
import { createTrackPreview } from './ui/track-preview.ts';
import { createPlaylistReports } from './playlist-actions/reports.ts';

import { createGenreCatalog } from './genres/catalog.ts';
import { createLibraryGenres } from './genres/services.ts';
import { SPOTIFY_TRACK_GENRE_MIN_SCORE } from './genres/native-track.ts';
import { registerLibraryGraphqlDefinitions } from '../spotify/graphql-definitions.ts';
import { createLibraryReads } from '../spotify/library-reads.ts';
import { createCurrentView, getCurrentPlaylistName } from '../spotify/current-view.ts';
import { createLikedSongs } from './track-sources/liked-songs.ts';
import { createLocalFilesSource } from './track-sources/local-files.ts';
import { createPlaylistTrackSources } from './track-sources/playlists.ts';
import { getWebpackService } from '../spotify/metadata/client.ts';
import { CACHE_EXPIRE_METADATA } from './metadata/cache.ts';
import { createLibraryMetadata } from './metadata/services.ts';
import { getCleanTitle } from './metadata/track-title.ts';
import { DiagonalGaussianMixture, statistics } from './statistics.ts';
import { createTasteMatch } from './taste-match/controller.ts';
import { musicModelGenres } from './taste-match/genres.ts';
import { VARIOUS_ARTISTS_URI, getPrimaryArtistName, inferDatePrecision, isStrictlyEarlierDate, isTrackItemPlayable } from './metadata/track-utils.ts';

export async function runBoxsmix(Spicetify: BoxsmixHost) {
  const chatIdentity = boxsmixApi ? await getBoxsmixChatIdentity(boxsmixApi).catch(() => null) : null;
  const { React, ReactDOM, URI, GraphQL, Platform } = Spicetify;
  const { PlaylistAPI } = Platform;

  const libraryPreferences = createLibraryPreferences();
  const { values: preferences, columnFormats: cfColumnFormats, sortOrder: sortOrderState } = libraryPreferences;

  const STRICT_VERSION_REGEX_STR = "(?:\\(|\\[|-).*?\\b";
  const STRICT_LIVE_REGEX = new RegExp(STRICT_VERSION_REGEX_STR + "live\\b.*?(?:\\)|\\]|$)", "i");
  const STRICT_REMIX_REGEX = new RegExp(STRICT_VERSION_REGEX_STR + "remix\\b.*?(?:\\)|\\]|$)", "i");
  const STRICT_ACOUSTIC_REGEX = new RegExp(STRICT_VERSION_REGEX_STR + "acoustic\\b.*?(?:\\)|\\]|$)", "i");
  const STRICT_INSTRUMENTAL_REGEX = new RegExp(STRICT_VERSION_REGEX_STR + "instrumental\\b.*?(?:\\)|\\]|$)", "i");
  let isProcessing = false;
  let isMenuOpen = false;
  let areSubMenusCreated = false;
  let activeSubMenuParent = null;
  let isAdjustingStyle = false;

  let updateDebounceTimeout;

  let shuffleContextMenuItem = null;

  const genreCatalog = createGenreCatalog(preferences);
  const {
    getCachedGenreMapping, getGenreMapping, MOOD_DESCRIPTORS_SET, VARIANT_TO_MAIN_COUNTRY_MAP,
    VARIANT_TO_MAIN_GENRE_MAP, buildGenreFilterTrackMap, buildGenreSearchMatchSet, buildTrackGenresForFilter,
    filterTracksByGenres, formatGenreTitle, getFilterCatalogSubgenresPool, getNormalizedGenreKey, getSubgenreParentLabel,
    isCountryOnly, isSpotifyTrackExcludedConcept, isWhitelistedGenre,
    mapAndNormalizeGenres, normalizeGenre, normalizeGenreTags, resolveGenreForFilter, resolveMappedGenreScore,
    translateGenreSelectionForGrouping,
  } = genreCatalog;

  const shoutboxCache = new Map();

  const spotifyImageCache = new Map();
  let cachedNativeMenuStyles = null;

  const CACHE_EXPIRE_SHOUTBOX = 60 * 60 * 1000;

  const STATS_URL = `${boxsmixApi}/stats`;

  registerLibraryGraphqlDefinitions(GraphQL);
  const { getTopItems, getAllFollowedArtists, getRecentlyPlayedTracks } = createLibraryReads({ GraphQL, Platform });

  const sortIconSvg = `<svg width="22px" height="22px" viewBox="0 0 24 24" fill="none"><path d="M13 12H21M13 8H21M13 16H21M6 7V17M6 17L3 14M6 17L9 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const quickFiltersIconSvg = `<svg width="22px" height="21px" viewBox="0 0 24 24" fill="none"><path d="M21 6H19M21 12H16M21 18H16M7 20V13.5612C7 13.3532 7 13.2492 6.97958 13.1497C6.96147 13.0615 6.93151 12.9761 6.89052 12.8958C6.84431 12.8054 6.77934 12.7242 6.64939 12.5617L3.35061 8.43826C3.22066 8.27583 3.15569 8.19461 3.10948 8.10417C3.06849 8.02393 3.03853 7.93852 3.02042 7.85026C3 7.75078 3 7.64677 3 7.43875V5.6C3 5.03995 3 4.75992 3.10899 4.54601C3.20487 4.35785 3.35785 4.20487 3.54601 4.10899C3.75992 4 4.03995 4 4.6 4H13.4C13.9601 4 14.2401 4 14.454 4.10899C14.6422 4.20487 14.7951 4.35785 14.891 4.54601C15 4.75992 15 5.03995 15 5.6V7.43875C15 7.64677 15 7.75078 14.9796 7.85026C14.9615 7.93852 14.9315 8.02393 14.8905 8.10417C14.8443 8.19461 14.7793 8.27583 14.6494 8.43826L11.3506 12.5617C11.2207 12.7242 11.1557 12.8054 11.1095 12.8958C11.0685 12.9761 11.0385 13.0615 11.0204 13.1497C11 13.2492 11 13.3532 11 13.5612V17L7 20Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`;
  const dynamicPlaylistIconSvg = `<svg width="22px" height="21px" viewBox="0 0 24 24" fill="none"><path fill="none" d="M5.06152 12C5.55362 8.05369 8.92001 5 12.9996 5C17.4179 5 20.9996 8.58172 20.9996 13C20.9996 17.4183 17.4179 21 12.9996 21H8M13 13V9M11 3H15M3 15H8M5 18H10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const analyzeIconSvg = `<svg width="22px" height="22px" viewBox="0 0 24 24" fill="none"><path fill="none" d="M3 12H7L9 19L12 5L15 17L17 12H21" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const shuffleIconSvg = `<svg width="22px" height="22px" viewBox="0 0 24 24" fill="none"><path fill="none" d="M18 4L21 7M21 7L18 10M21 7H17C16.0707 7 15.606 7 15.2196 7.07686C13.6329 7.39249 12.3925 8.63288 12.0769 10.2196C12 10.606 12 11.0707 12 12C12 12.9293 12 13.394 11.9231 13.7804C11.6075 15.3671 10.3671 16.6075 8.78036 16.9231C8.39397 17 7.92931 17 7 17H3M18 20L21 17M21 17L18 14M21 17H17C16.0707 17 15.606 17 15.2196 16.9231C15.1457 16.9084 15.0724 16.8917 15 16.873M3 7H7C7.92931 7 8.39397 7 8.78036 7.07686C8.85435 7.09158 8.92758 7.1083 9 7.12698" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const convertToSpotifyIconSvg = `<svg width="22px" height="22px" viewBox="0 0 24 24" fill="none"><path fill="none" d="M12 9.5V15.5M9 12.5H15M8.4 19C5.41766 19 3 16.6044 3 13.6493C3 11.2001 4.8 8.9375 7.5 8.5C8.34694 6.48637 10.3514 5 12.6893 5C15.684 5 18.1317 7.32251 18.3 10.25C19.8893 10.9449 21 12.6503 21 14.4969C21 16.9839 18.9853 19 16.5 19L8.4 19Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const settingsIconSvg = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM12.9 3.06C12.7 3 12.47 3 12 3s-.7 0-.9.06c-.31.09-.57.27-.77.52-.13.16-.21.38-.39.81-.25.62-.94.94-1.57.73l-.57-.19c-.4-.14-.6-.2-.8-.22-.29-.02-.58.05-.83.2-.18.1-.33.25-.63.55-.32.32-.48.48-.58.66-.15.27-.21.58-.18.89.02.21.1.42.27.84.27.66 0 1.41-.6 1.77l-.28.17c-.42.25-.63.38-.79.55-.14.16-.24.34-.3.54-.07.22-.07.47-.07.97 0 .59 0 .89.09 1.14.09.22.22.42.4.58.2.18.47.29 1.02.51.55.22.84.83.65 1.4l-.22.65c-.15.44-.22.67-.23.89-.01.26.05.52.18.75.1.2.27.36.6.7.33.33.5.5.69.6.23.13.49.19.76.18.22-.01.44-.08.89-.23l.52-.17c.64-.21 1.33.11 1.58.73.17.43.26.65.39.81.2.25.46.43.77.52.2.06.43.06.9.06s.7 0 .9-.06c.31-.09.57-.27.77-.52.13-.16.21-.38.39-.81.25-.62.94-.94 1.57-.73l.53.17c.44.15.67.22.89.23.26.01.52-.05.75-.18.2-.1.37-.27.7-.6.33-.33.5-.5.6-.7.13-.23.19-.49.18-.76-.01-.22-.08-.44-.23-.89l-.21-.65c-.19-.57.09-1.18.65-1.4.55-.22.82-.33 1.02-.51.18-.16.31-.36.4-.58.09-.25.09-.55.09-1.14 0-.5 0-.75-.07-.97-.06-.2-.17-.38-.3-.54-.16-.17-.37-.3-.79-.55l-.28-.17c-.6-.36-.86-1.11-.59-1.77.17-.42.25-.63.27-.84.03-.31-.03-.62-.18-.89-.1-.18-.26-.34-.58-.66-.3-.3-.45-.45-.63-.55-.25-.15-.54-.22-.83-.2-.2.01-.4.08-.8.22l-.57.19c-.63.21-1.32-.11-1.57-.73-.18-.43-.26-.65-.39-.81-.2-.25-.46-.43-.77-.52-.21-.06-.44-.06-.91-.06Z"/></svg>`;
  const folderIconSvg = `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" style="color: #b3b3b3;"><path d="M1 4a2 2 0 0 1 2-2h5.155a3 3 0 0 1 2.357 1.158L12.557 6H21a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V4z"></path></svg>`;
  const PLACEHOLDER_SVG_DATA_URI = `url("data:image/svg+xml,%3csvg viewBox='0 0 24 24' fill='none' xmlns='http://www.w3.org/2000/svg'%3e%3cpath d='M12.5 8.89001V18.5M12.5 8.89001V5.57656C12.5 5.36922 12.5 5.26554 12.5347 5.17733C12.5653 5.09943 12.615 5.03047 12.6792 4.97678C12.752 4.91597 12.8503 4.88318 13.047 4.81761L17.447 3.35095C17.8025 3.23245 17.9803 3.17319 18.1218 3.20872C18.2456 3.23982 18.3529 3.31713 18.4216 3.42479C18.5 3.54779 18.5 3.73516 18.5 4.10989V7.42335C18.5 7.63069 18.5 7.73436 18.4653 7.82258C18.4347 7.90048 18.385 7.96943 18.3208 8.02313C18.248 8.08394 18.1497 8.11672 17.953 8.18229L13.553 9.64896C13.1975 9.76746 13.0197 9.82671 12.8782 9.79119C12.7544 9.76009 12.6471 9.68278 12.5784 9.57512C12.5 9.45212 12.5 9.26475 12.5 8.89001ZM12.5 18.5C12.5 19.8807 10.933 21 9 21C7.067 21 5.5 19.8807 5.5 18.5C5.5 17.1192 7.067 16 9 16C10.933 16 12.5 17.1192 12.5 18.5Z' stroke='%23555' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3e%3c/svg%3e")`;
  const LOCAL_FILES_COVER_URI = "data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3e%3crect width='24' height='24' fill='%23202D71'/%3e%3cg transform='translate(12, 12) scale(0.5)'%3e%3cpath d='M1 4a2 2 0 0 1 2-2h5.155a3 3 0 0 1 2.598 1.5l.866 1.5H21a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z' fill='%231DD25D' transform='translate(-12, -12)'/%3e%3c/g%3e%3c/svg%3e";
  const FALLBACK_COVER_URI = "data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3e%3crect width='24' height='24' fill='%23282828'/%3e%3cg transform='translate(12, 12) scale(0.65) translate(-9, -12)'%3e%3cpath d='m18.07.169c-.148-.106-.333-.169-.532-.169-.111 0-.217.02-.316.055l.006-.002-11.077 3.938c-.361.131-.613.471-.613.869v12.84c-.534-.295-1.169-.469-1.846-.471h-.001c-.043-.002-.093-.003-.143-.003-1.904 0-3.458 1.497-3.549 3.379v.008c.091 1.89 1.645 3.388 3.549 3.388.05 0 .1-.001.15-.003h-.007c.043.002.093.003.143.003 1.904 0 3.458-1.497 3.549-3.379v-12.891l9.23-3.223v8.973c-.534-.294-1.17-.468-1.846-.47h-.001c-.043-.002-.094-.003-.144-.003-1.904 0-3.457 1.498-3.547 3.379v.008c.09 1.89 1.644 3.388 3.548 3.388.051 0 .101-.001.151-.003h-.007c.031.001.068.002.105.002 1.696 0 3.12-1.166 3.513-2.74l.005-.025c.042-.101.068-.217.069-.34v-15.754c0-.31-.153-.585-.388-.752l-.003-.002z' fill='%23b3b3b3'/%3e%3c/g%3e%3c/svg%3e";
  const barsIcon = `<svg width="18px" height="18px" viewBox="0 0 16 16" fill="currentColor"><path d="M12 2a1 1 0 011 1v10a1 1 0 11-2 0V3a1 1 0 011-1zM8 6a1 1 0 011 1v6a1 1 0 11-2 0V7a1 1 0 011-1zM5 10a1 1 0 00-2 0v3a1 1 0 102 0v-3z"/></svg>`;
  const myPlaysIcon = `<svg viewBox="0 0 24 24" width="20px" height="20px" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 7C16 9.20914 14.2091 11 12 11C9.79086 11 8 9.20914 8 7C8 4.79086 9.79086 3 12 3C14.2091 3 16 4.79086 16 7Z"></path><path d="M12 14C8.13401 14 5 17.134 5 21H19C19 17.134 15.866 14 12 14Z"></path></svg>`;
  const listenersIcon = `<svg width="20px" height="20px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 20V18C13 15.2386 10.7614 13 8 13C5.23858 13 3 15.2386 3 18V20H13ZM13 20H21V19C21 16.0545 18.7614 14 16 14C14.5867 14 13.3103 14.6255 12.4009 15.6311M11 7C11 8.65685 9.65685 10 8 10C6.34315 10 5 8.65685 5 7C5 5.34315 6.34315 4 8 4C9.65685 4 11 5.34315 11 7ZM18 9C18 10.1046 17.1046 11 16 11C14.8954 11 14 10.1046 14 9C14 7.89543 14.8954 7 16 7C17.1046 7 18 7.89543 18 9Z"/></svg>`;
  const innerPlayPlusIconSvg = `<svg width="17px" height="17px" viewBox="0 0 24 24" fill="none"><path d="M6 12H18M12 6V18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const minimizeIconSvg = `<svg width="25" height="25" viewBox="0 0 24 24" fill="none" style="margin: -2px -2px -3px;"><path d="M6 15L12 9L18 15" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const restoreWindowIconSvg = `<svg width="25" height="25" viewBox="0 0 24 24" fill="none" style="margin: -2px -2px -3px;"><path d="M6 9L12 15L18 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const toastCloseIconSvg = `<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M1.47 1.47a.75.75 0 0 1 1.06 0L8 6.94l5.47-5.47a.75.75 0 1 1 1.06 1.06L9.06 8l5.47 5.47a.75.75 0 1 1-1.06 1.06L8 9.06l-5.47 5.47a.75.75 0 0 1-1.06-1.06L6.94 8 1.47 2.53a.75.75 0 0 1 0-1.06z"/></svg>`;
  const addLinkIconSvg = `<svg viewBox="0 0 24 24"><path d="M11.75 3a.75.75 0 0 1 .75.75V11h7.25a.75.75 0 0 1 0 1.5h-7.25v7.25a.75.75 0 0 1-1.5 0V12.5H3.75a.75.75 0 0 1 0-1.5h7.25V3.75a.75.75 0 0 1 .75-.75z"></path></svg>`;
  const removeManualIconSvg = `<svg role="img" height="16" width="16" viewBox="0 0 16 16" fill="currentColor"><path d="M1.47 1.47a.75.75 0 0 1 1.06 0L8 6.94l5.47-5.47a.75.75 0 1 1 1.06 1.06L9.06 8l5.47 5.47a.75.75 0 1 1-1.06 1.06L8 9.06l-5.47 5.47a.75.75 0 0 1-1.06-1.06L6.94 8 1.47 2.53a.75.75 0 0 1 0-1.06z"></path></svg>`;
  const externalLinkIconSvg = `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M8.636 3.5a.5.5 0 0 0-.5-.5H1.5A1.5 1.5 0 0 0 0 4.5v10A1.5 1.5 0 0 0 1.5 16h10a1.5 1.5 0 0 0 1.5-1.5V7.864a.5.5 0 0 0-1 0V14.5a.5.5 0 0 1-.5.5h-10a.5.5 0 0 1-.5-.5v-10a.5.5 0 0 1 .5-.5h6.636a.5.5 0 0 0 .5-.5z"/><path d="M16 .5a.5.5 0 0 0-.5-.5h-5a.5.5 0 0 0 0 1h3.793L6.146 9.146a.5.5 0 1 0 .708.708L15 1.707V5.5a.5.5 0 0 0 1 0v-5z"/></svg>`;
  const thumbsUpIconSvg = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#888" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"></path></svg>`;
  const replyIconSvg = `<svg width="13" height="13" viewBox="0 0 52 52" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M32 18l13 13-13 13M45 31H24C15 31 8 24 8 15V6"/></svg>`;
  const selectAllIconSvg = `<svg viewBox="0 0 24 24" width="18px" height="18px"><path d="M 4 2 C 2.895 2 2 2.895 2 4 L 2 16 C 2 17.105 2.895 18 4 18 L 16 18 C 17.105 18 18 17.105 18 16 L 18 4 C 18 2.895 17.105 2 16 2 L 4 2 z M 4 4 L 16 4 L 16 16 L 4 16 L 4 4 z M 20 6 L 20 20 L 6 20 L 6 22 L 20 22 C 21.105 22 22 21.105 22 20 L 22 6 L 20 6 z M 13.292969 6.2929688 L 9 10.585938 L 6.7070312 8.2929688 L 5.2929688 9.7070312 L 9 13.414062 L 14.707031 7.7070312 L 13.292969 6.2929688 z"/></svg>`;
  const durationIconSvg = `<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" class="Svg-sc-ytk21e-0 Svg-img-icon-small"><path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8z"></path><path d="M8 3.25a.75.75 0 0 1 .75.75v3.25H11a.75.75 0 0 1 0 1.5H7.25V4A.75.75 0 0 1 8 3.25z"></path></svg>`;

  const spSpinnerLoaderStyle = `.sp-spinner-loader { border: 2px solid rgba(255, 255, 255, 0.2); border-top: 2px solid #1db954; border-radius: 50%; width: 24px; height: 24px; animation: spSpinnerSpin 1s linear infinite; box-sizing: border-box; display: block; } @keyframes spSpinnerSpin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`;
  const warningIcon = `<svg width="20" height="20" viewBox="0 0 24 24" style="vertical-align: -2px; margin-right: 8px; filter: drop-shadow(0 0 5px rgba(255, 193, 7, 0.8));"><circle cx="12" cy="12" r="9" fill="#FFC107"/></svg>`;
  const plusSvgIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>`;
  const removeSvgIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;


  const ICON_PATHS = {
    sortAsc: "M.998 8.81A.749.749 0 0 1 .47 7.53L7.99 0l7.522 7.53a.75.75 0 1 1-1.06 1.06L8.74 2.87v12.38a.75.75 0 1 1-1.498 0V2.87L1.528 8.59a.751.751 0 0 1-.53.22z",
    sortDesc: "M.998 7.19A.749.749 0 0 0 .47 8.47L7.99 16l7.522-7.53a.75.75 0 1 0-1.06-1.06L8.74 13.13V.75a.75.75 0 1 0-1.498 0v12.38L1.528 7.41a.749.749 0 0 0-.53-.22z",
    groupAlbum: "M4 6.1c0-.56 0-.84.109-1.054a1 1 0 0 1 .437-.437C4.76 4.5 5.04 4.5 5.6 4.5h2.8c.56 0 .84 0 1.054.109a1 1 0 0 1 .437.437C10 5.26 10 5.54 10 6.1v2.8c0 .56 0 .84-.109 1.054a1 1 0 0 1-.437.437c-.214.109-.494.109-1.054.109H5.6c-.56 0-.84 0-1.054-.109a1 1 0 0 1-.437-.437C4 9.74 4 9.46 4 8.9V6.1zm9-.1c0-.466 0-.699.076-.883a1 1 0 0 1 .541-.541c.184-.076.417-.076.883-.076h4c.466 0 .699 0 .883.076a1 1 0 0 1 .541.541C20 5.301 20 5.534 20 6s0 .699-.076.883a1 1 0 0 1-.541.541c-.184.076-.417.076-.883.076h-4c-.466 0-.699 0-.883-.076a1 1 0 0 1-.541-.541C13 6.699 13 6.466 13 6zm0 6c0-.466 0-.699.076-.883a1 1 0 0 1 .541-.541c.184-.076.417-.076.883-.076h4c.466 0 .699 0 .883.076a1 1 0 0 1 .541.541c.076.184.076.417.076.883s0 .699-.076.883a1 1 0 0 1-.541.541c-.184.076-.417.076-.883.076h-4c-.466 0-.699 0-.883-.076a1 1 0 0 1-.541-.541C13 12.699 13 12.466 13 12zm0 6c0-.466 0-.699.076-.883a1 1 0 0 1 .541-.541c.184-.076.417-.076.883-.076h4c.466 0 .699 0 .883.076a1 1 0 0 1 .541.541c.076.184.076.417.076.883s0 .699-.076.883a1 1 0 0 1-.541.541c-.184.076-.417.076-.883.076h-4c-.466 0-.699 0-.883-.076a1 1 0 0 1-.541-.541C13 18.699 13 18.466 13 18zm-9-2.9c0-.56 0-.84.109-1.054a1 1 0 0 1 .437-.437C4.76 13.5 5.04 13.5 5.6 13.5h2.8c.56 0 .84 0 1.054.109a1 1 0 0 1 .437.437C10 14.26 10 14.54 10 15.1v2.8c0 .56 0 .84-.109 1.054a1 1 0 0 1-.437.437c-.214.109-.494.109-1.054.109H5.6c-.56 0-.84 0-1.054-.109a1 1 0 0 1-.437-.437C4 18.74 4 18.46 4 17.9v-2.8z",
    ungroupList: "M8 6L21 6.00078M8 12L21 12.0008M8 18L21 18.0007M3 6.5H4V5.5H3V6.5ZM3 12.5H4V11.5H3V12.5ZM3 18.5H4V17.5H3V18.5Z"
  };

  function getSortArrowSvg(reverse) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14px");
    svg.setAttribute("height", "14px");
    svg.style.fill = 'currentColor';
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", reverse ? ICON_PATHS.sortAsc : ICON_PATHS.sortDesc);
    svg.appendChild(path);
    return svg;
  }

  function getGroupingIconSvg(isGrouped) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "16px");
    svg.setAttribute("height", "16px");
    svg.style.fill = 'none';
    svg.style.stroke = isGrouped ? '#1ED760' : 'currentColor';
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("fill", "none");
    path.setAttribute("d", isGrouped ? ICON_PATHS.groupAlbum : ICON_PATHS.ungroupList);
    svg.appendChild(path);
    return svg;
  }

  function debounce(func, delay) {
      let timeout;
      return function(this: unknown, ...args) {
          const context = this;
          clearTimeout(timeout);
          timeout = setTimeout(() => func.apply(context, args), delay);
      };
  }

  const fastYield = () => new Promise<MessageEvent>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = resolve;
      channel.port2.postMessage(null);
  });

  function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function formatDuration(ms) {
    if (ms === null || ms === undefined || isNaN(ms)) {
        return "N/A";
    }
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function formatKey(key, mode, format, rawCamelot?) {
    if (format === 'camelot' && rawCamelot) return rawCamelot;
    if (key === null || key === -1 || isNaN(key) || mode === null || isNaN(mode)) return '―';

    const pitchClasses = ["C", "C♯/D♭", "D", "D♯/E♭", "E", "F", "F♯/G♭", "G", "G♯/A♭", "A", "A♯/B♭", "B"];

    const camelotMap = [
        { major: '8B', minor: '5A' }, { major: '3B', minor: '12A' }, { major: '10B', minor: '7A' },
        { major: '5B', minor: '2A' }, { major: '12B', minor: '9A' }, { major: '7B', minor: '4A' },
        { major: '2B', minor: '11A' }, { major: '9B', minor: '6A' }, { major: '4B', minor: '1A' },
        { major: '11B', minor: '8A' }, { major: '6B', minor: '3A' }, { major: '1B', minor: '10A' }
    ];

    const openKeyMap = [
        { major: '1d', minor: '10m' }, { major: '8d', minor: '5m' }, { major: '3d', minor: '12m' },
        { major: '10d', minor: '7m' }, { major: '5d', minor: '2m' }, { major: '12d', minor: '9m' },
        { major: '7d', minor: '4m' }, { major: '2d', minor: '11m' }, { major: '9d', minor: '6m' },
        { major: '4d', minor: '1m' }, { major: '11d', minor: '8m' }, { major: '6d', minor: '3m' }
    ];

    const standardKey = mode === 0 ? `${pitchClasses[key]}m` : pitchClasses[key];
    const camelotKey = rawCamelot || (mode === 1 ? camelotMap[key].major : camelotMap[key].minor);

    switch (format) {
        case 'camelot':
            return camelotKey;
        case 'openkey':
            return mode === 1 ? openKeyMap[key].major : openKeyMap[key].minor;
        case 'full_name':
            return `${pitchClasses[key]} ${mode === 1 ? 'Major' : 'Minor'}`;
        case 'standard_camelot':
             return `${standardKey} (${camelotKey})`;
        case 'standard':
        default:
            return standardKey;
    }
  }

  function formatSpotifyDateAdded(timestamp) {
      if (!timestamp) return "N/A";
      const date = new Date(timestamp);
      if (isNaN(date.getTime())) return "N/A";
      const now = new Date();
      const diffMs = Math.max(0, now.getTime() - date.getTime());

      const diffSec = Math.floor(diffMs / 1000);
      const diffMin = Math.floor(diffSec / 60);
      const diffHour = Math.floor(diffMin / 60);
      const diffDay = Math.floor(diffHour / 24);
      const diffWeek = Math.floor(diffDay / 7);

      if (diffSec < 60) return diffSec === 0 ? "Just now" : `${diffSec} second${diffSec === 1 ? '' : 's'} ago`;
      if (diffMin < 60) return `${diffMin} minute${diffMin === 1 ? '' : 's'} ago`;
      if (diffHour < 24) return `${diffHour} hour${diffHour === 1 ? '' : 's'} ago`;
      if (diffDay < 7) return `${diffDay} day${diffDay === 1 ? '' : 's'} ago`;
      if (diffWeek <= 4) return `${diffWeek} week${diffWeek === 1 ? '' : 's'} ago`;

      const monthShort = date.toLocaleString('en-US', { month: 'short' });
      return `${monthShort} ${date.getDate()}, ${date.getFullYear()}`;
  }



  function normalizeDateInputString(val) {
    if (!val) return "";
    const cleanVal = String(val).trim().replace(/\//g, '-');
    if (/^\d{4}$/.test(cleanVal)) {
      const y = parseInt(cleanVal, 10);
      return (y >= 1000 && y <= 9999) ? `${y}` : "";
    }
    if (/^\d{4}-\d{1,2}$/.test(cleanVal)) {
      const [yStr, mStr] = cleanVal.split('-');
      const y = parseInt(yStr, 10);
      const m = parseInt(mStr, 10);
      return (y >= 1000 && y <= 9999 && m >= 1 && m <= 12) ? `${y}-${String(m).padStart(2, '0')}` : "";
    }
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(cleanVal)) {
      const [yStr, mStr, dStr] = cleanVal.split('-');
      const y = parseInt(yStr, 10);
      const m = parseInt(mStr, 10);
      const d = parseInt(dStr, 10);
      const dateObj = new Date(y, m - 1, d);
      return (dateObj.getFullYear() === y && dateObj.getMonth() === m - 1 && dateObj.getDate() === d)
        ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : "";
    }
    const d = new Date(cleanVal);
    if (!isNaN(d.getTime()) && d.getFullYear() >= 1000 && d.getFullYear() <= 9999) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    return "";
  }

  function formatDatePickerValue(val) {
    const norm = normalizeDateInputString(val);
    if (!norm) return "";
    if (/^\d{4}$/.test(norm)) return `${norm}-01-01`;
    if (/^\d{4}-\d{2}$/.test(norm)) return `${norm}-01`;
    return norm;
  }

  function parseDateFilterString(val, isMax = false, isLocal = false) {
    if (!val) return NaN;
    const cleanVal = String(val).trim().replace(/\//g, '-');
    let y, m, d;
    if (/^\d{4}$/.test(cleanVal)) {
      y = parseInt(cleanVal, 10);
      if (y < 1000 || y > 9999) return NaN;
      m = isMax ? 11 : 0;
      d = isMax ? 31 : 1;
    } else if (/^\d{4}-\d{1,2}$/.test(cleanVal)) {
      const parts = cleanVal.split('-');
      y = parseInt(parts[0], 10);
      m = parseInt(parts[1], 10) - 1;
      if (y < 1000 || y > 9999 || m < 0 || m > 11) return NaN;
      if (isMax) { m += 1; d = 0; } else { d = 1; }
    } else if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(cleanVal)) {
      const parts = cleanVal.split('-');
      y = parseInt(parts[0], 10);
      m = parseInt(parts[1], 10) - 1;
      d = parseInt(parts[2], 10);
      if (y < 1000 || y > 9999 || m < 0 || m > 11 || d < 1 || d > 31) return NaN;
    } else {
      const parsed = new Date(cleanVal);
      if (isNaN(parsed.getTime())) return NaN;
      const isISO = /^\d{4}-\d{2}-\d{2}/.test(cleanVal);
      if (isISO) {
        y = parsed.getUTCFullYear();
        m = parsed.getUTCMonth();
        d = parsed.getUTCDate();
      } else {
        y = parsed.getFullYear();
        m = parsed.getMonth();
        d = parsed.getDate();
      }
      if (y < 1000 || y > 9999) return NaN;
    }
    const h = isMax ? 23 : 0, min = isMax ? 59 : 0, s = isMax ? 59 : 0, ms = isMax ? 999 : 0;
    return isLocal ? new Date(y, m, d, h, min, s, ms).getTime() : Date.UTC(y, m, d, h, min, s, ms);
  }

  function setupDatePicker(root, inputId, pickerId, btnId) {
    const input = root.querySelector(`#${inputId}`);
    const picker = root.querySelector(`#${pickerId}`);
    const btn = root.querySelector(`#${btnId}`);
    if (!picker || !input || !btn) return;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pVal = formatDatePickerValue(input.value);
      picker.value = pVal || "";
      try {
        picker.showPicker();
      } catch (err) {
        console.warn("[BoxsMix] showPicker not supported or element blocked.", err);
      }
    });

    picker.addEventListener('change', (e) => {
      if (e.target.value) {
        input.value = e.target.value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.dispatchEvent(new Event('blur', { bubbles: true }));
      }
    });
  }

  async function exportJsonFile(data, fileName, successNotification = null) {
    const jsonString = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: 'JSON Files', accept: { 'application/json': ['.json'] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        if (successNotification) showNotification(successNotification);
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
        console.error('Error saving file:', err);
        showNotification('Failed to export data.', true);
        return;
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    if (successNotification) showNotification(successNotification);
  }


  const HTML_ESCAPE_MAP = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
  };

  const escapeHtml = (str, fallback = "Unknown") => {
      if (str == null || str === "") return fallback;
      return String(str).replace(/[&<>"']/g, c => HTML_ESCAPE_MAP[c]);
  };

  const idb = createBoxsmixCache<BoxsmixStoreValues>();
  const columnMetadataCache = createExtraColumnMetadataCache();
  const libraryMetadata = createLibraryMetadata({ Spicetify, idb, setExtraColMem: columnMetadataCache.set });
  const {
    client: { getMetadataClient, fetchWithSpotifyAuth, fetchInternalTrackMetadataHttp, searchTracks, getArtistImageUrl },
    albums: { getAlbumTracks },
    core: { fetchCoreMetadataBatch, fetchAlbumTrackUrisBatch, fetchInternalTrackMetadata, fetchInternalTrackMetadataBatch },
    artistListeners: { enrichTracksWithArtistMonthlyListeners, sortTracksByArtistMonthlyListeners },
    playCounts: { fetchPlayCountsBatchNew, enrichTracksWithPlayCounts },
    releaseDates: { getTrackDetailsWithReleaseDate, getTrackDetailsWithReleaseDateForFilter, processReleaseDatesConcurrently, processTrueReleaseDatesConcurrently },
    trackDetails: { getLikedIsrcsSet, refreshTrackAlbumInfo, fetchPopularityForMultipleTracks },
    audioStats: { getBatchTrackStats },
    colors: { getCachedDominantColor, getDominantColor, fetchAlbumColorsBatch, getAlbumColorAnalysis },
  } = libraryMetadata;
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
  const { getPlaylistTracks, getTracksFromFolder } = createPlaylistTrackSources({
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
  const notificationHistory = createNotificationHistory(idb);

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

  const { createTrackRowMenu, createTrackImageObserver, getCachedSpotifyImage, createMiniPlayerController } =
    createTrackPreview(Spicetify, FALLBACK_COVER_URI, spotifyImageCache);
  const trackDisplay = {
    fallbackCover: FALLBACK_COVER_URI,
    formatDuration,
    getCachedSpotifyImage,
  };

  const setPlaylistActionProgress = (message: string) => { mainButton.innerText = message; };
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
  const pushPlaylistPath = (path: string) => Platform.History.push(path);
  const refreshCurrentPlaylist = async () => {
    const path = Platform.History.location.pathname;
    Platform.History.push("/library");
    await wait(500);
    Platform.History.push(path);
  };
  const playlistActions = createPlaylistWrites({
    api: PlaylistAPI,
    contents: {
      fetchAll: (...args) => extraColumns.playlist.fetchAll(...args),
      invalidate: uri => extraColumns.playlist.invalidate(uri),
    },
    clearViewSort: (uri, refresh) => extraColumns.clearPlaylistViewSort(uri, refresh),
    getRootlist: () => Platform.RootlistAPI,
    getRootlistRequests: () => Spicetify.CosmosAsync,
    getPlatformRootlistRequests: () => Platform.CosmosAsync,
    setPermission: async (uri, permission) => Platform.PlaylistPermissionsAPI.setBasePermission(uri, permission),
    getSettings: () => ({
      privatePlaylist: preferences.createPlaylistPrivate, changeDescriptionOnCreate: preferences.changeDescriptionOnCreate, placeInFolder: preferences.placePlaylistsInFolder,
      folderName: preferences.boxsmixFolderName, openAfterSort: preferences.openPlaylistAfterSortEnabled,
    }),
    isLocal: uri => URI.isLocal(uri),
    toPlaylistPath: uri => URI.fromString(uri)?.toURLPath(true),
    pushPath: pushPlaylistPath,
    decodeDescription: description => {
      const textArea = document.createElement("textarea");
      textArea.innerHTML = description;
      return textArea.value;
    },
    notify: showNotification,
  });
  const {
    createPlaylist, addTracksToPlaylist, replacePlaylistTracks, replaceManagedPlaylistTracks,
    removeTracksFromPlaylist, getReplacementTrackUris, writeManagedPlaylistTracks,
    addPlaylistToLibrary, movePlaylistToTop, navigateToPlaylist,
  } = playlistActions;
  const localTrackActions = createLocalTrackActions({
    isLocal: uri => URI.isLocal(uri),
    search: async (query, limit) => (await searchTracks(query, limit)).tracks.items,
  });
  const { convertLocalTracksToSpotify } = localTrackActions;
  const setQueueFromTracks = createPlaylistQueue({
    getPlayerAPI: () => Platform.PlayerAPI,
    player: Spicetify.Player,
    getEnergyWaveShuffle: () => preferences.useEnergyWaveShuffle,
    notify: showNotification,
  });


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
      isProcessing: () => isProcessing,
      setButtonProcessing: () => setButtonProcessing(true),
      setProgress: message => { mainButton.innerText = message; },
      resetButtons, showNotification, escapeHtml,
      fallbackCover: FALLBACK_COVER_URI,
      startCatalogLoading: () => {
        mainButton.innerHTML = '<div class="loader"></div>';
        setButtonProcessing(true);
      },
      clearSortMenus: () => {
        menuButtons.forEach(btn => {
          if (btn.tagName.toLowerCase() === 'button' && !(btn as HTMLButtonElement).disabled) {
            btn.style.backgroundColor = "transparent";
          }
        });
        closeAllMenus();
      },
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
      getMenuItems: () => buttonStyles.menuItems,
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
      setProgress: message => { mainButton.innerText = message; },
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
    versionPatterns: { live: STRICT_LIVE_REGEX, remix: STRICT_REMIX_REGEX, acoustic: STRICT_ACOUSTIC_REGEX, instrumental: STRICT_INSTRUMENTAL_REGEX },
  }, generateSpotifyRecommendations);

  const playlistSources: PlaylistSources = {
    uri: URI,
    getCurrentUri, isLikedSongsPage, isLocalFilesPage, getPlaylistTracks, getLikedSongs,
    getLocalFilesTracks, getAlbumTracks, getTracksFromFolder,
  };
  const playlistSortMetadata: SortMetadata = {
    enrichPlayCounts: enrichTracksWithPlayCounts,
    fetchPopularity: fetchPopularityForMultipleTracks,
    getReleaseDates: (tracks, progress) => processReleaseDatesConcurrently(tracks, progress, getTrackDetailsWithReleaseDate),
    getTrueReleaseDates: processTrueReleaseDatesConcurrently,
    enrichArtistListeners: enrichTracksWithArtistMonthlyListeners,
    refreshTrackAlbumInfo, getBatchTrackStats,
    getAlbumColors: (ids, onProgress) => fetchAlbumColorsBatch(ids, { onProgress }),
    getAlbumColor: getAlbumColorAnalysis,
    getTasteGenres: async (tracks, progress) => (await fetchAllTrackGenres(tracks, progress, null, { spotify_track: true })).trackGenreMap,
    getLikedIsrcsSet, fetchCoreMetadataBatch, getAllFollowedArtists,
  };
  const playlistSorting: TrackSorting = {
    deduplicateTracks, applyStandardSort, getCamelotSortValue, randomizedEnergyWaveSort,
    energyWaveSort: (tracks, reverse) => energyWaveSort(tracks, 'wave', { reverse }),
    shuffleArray, evaluateTasteMatch,
  };
  const executeShuffleAndPlay = createShuffleAndPlay({
    sources: playlistSources,
    getArtistTracks: (uri, progress) => getShuffleArtistTracks(uri, artistCatalogReads, progress),
    metadata: playlistSortMetadata,
    sorting: playlistSorting,
    getSettings: () => ({ useEnergyWaveShuffle: preferences.useEnergyWaveShuffle, energyWaveShuffleLimit: preferences.energyWaveShuffleLimit }),
    setQueueFromTracks,
    progress: setPlaylistActionProgress,
  });
  const reorderPlaylist = createPlaylistReorder({
    playlists: playlistActions,
    isLocal: uri => URI.isLocal(uri),
    getFastMove: () => {
      const PlaylistService = getWebpackService("spotify.playlist_esperanto.proto.PlaylistService");
      if (!PlaylistService) return undefined;
      const transport = Platform.ProductStateAPI?.productStateApi?.transport || Platform.Transport || Platform.PlayerAPI?._queue?._client?._transport;
      if (!transport) return undefined;
      const client = new PlaylistService(transport);
      return (uri, rows) => client.modify({
        uri,
        request: {
          operation: "move", before: "start", after: "", name: "", playlist: false,
          uris: [], rows, contents: false, itemId: "", attributesToClear: [], createItemKind: 0,
        },
      });
    },
    getPath: () => Platform.History.location.pathname,
    pushPath: pushPlaylistPath,
    notify: showNotification,
  });
  const { showConversionReportModal, showFilterReportModal } = createPlaylistReports({
    escapeHtml, exportJsonFile, navigateToPlaylist, showNotification, trackDisplay,
    createTrackImageObserver, createTrackRowMenu,
  });

  const handleSortAndCreatePlaylist = createSortAction({
    sources: playlistSources,
    metadata: playlistSortMetadata,
    sorting: playlistSorting,
    artistDiscography: {
      ...artistDiscography,
      prepareTracks: (tracks, options) => artistDiscography.prepareTracks(tracks, options),
    },
    playlists: {
      ...playlistActions,
      getFastPlaylistMetadata: uri => getFastPlaylistMetadata(uri),
      getAlbumCover: async uri => {
        const result = await GraphQL.Request(GraphQL.Definitions.getAlbum, { uri, locale: "en", offset: 0, limit: 1 });
        return result.data.albumUnion.coverArt.sources[0].url;
      },
      getUser: () => Platform.UserAPI.getUser(),
      fetchSourceNameAndArtist, stripSortSuffixes, isDefaultMosaicCover,
      copyCover: async (id, url) => setPlaylistImage(id, await imageUrlToBase64(url)),
    },
    reorder: reorderPlaylist,
    convertLocalTracks: convertLocalTracksToSpotify,
    setQueueFromTracks,
    runDedicatedSort: dedicatedPlaylists.runSort,
    settings: {
      storage: localStorage,
      getTargets: () => ({
        addToQueue: preferences.addToQueueEnabled, createPlaylist: preferences.createPlaylistAfterSort, sortCurrentPlaylist: preferences.sortCurrentPlaylistEnabled,
        openAfterSort: preferences.openPlaylistAfterSortEnabled, changeTitleOnCreate: preferences.changeTitleOnCreate, changeTitleOnModify: preferences.changeTitleOnModify, changeDescriptionOnModify: preferences.changeDescriptionOnModify, overwriteCustomDescription: preferences.overwriteCustomDescription,
      }),
      isReversed: sortType => !!sortOrderState[sortType],
      getPreserveDateBehavior: () => preferences.preserveDateBehavior,
      setPreserveDateBehavior: choice => { preferences.preserveDateBehavior = choice; },
      getLocalFilesHandling: () => preferences.localFilesHandling,
      getEnergyWaveShuffle: () => preferences.useEnergyWaveShuffle,
      getColorSortMode: () => preferences.colorSortMode,
      readTrash: () => {
        let songs = {};
        let artists = {};
        try {
          const savedSongs = Spicetify.LocalStorage.get("TrashSongList");
          const savedArtists = Spicetify.LocalStorage.get("TrashArtistList");
          if (savedSongs) songs = JSON.parse(savedSongs);
          if (savedArtists) artists = JSON.parse(savedArtists);
        } catch {
          try {
            songs = JSON.parse(localStorage.getItem("TrashSongList") || "{}");
            artists = JSON.parse(localStorage.getItem("TrashArtistList") || "{}");
          } catch {}
        }
        return { songs, artists };
      },
    },
    ui: {
      getPath: () => Platform.History.location.pathname,
      pushPath: pushPlaylistPath,
      startProcessing, resetButtons, notify: showNotification,
      setProgress: setPlaylistActionProgress,
      showLoader: () => { mainButton.innerHTML = '<div class="loader"></div>'; },
      confirmModify: showConfirmationModal,
      confirmDateAdded: showConfirmationModal,
      warningIcon,
      selectExclusionSources: () => new Promise((resolve, reject) => {
        showChangeSourceModal(
          "Select Playlists to Exclude", fetchUserLibrary(), sources => resolve(sources || []), {
            isMultiSelect: true,
            descriptionText: "Tracks in the selected playlists will be removed from your current list.",
            onCancel: () => resolve([]),
          }
        ).catch(reject);
      }),
      showFilterReport: showFilterReportModal,
    },
  });
  const convertLocalPlaylistToSpotify = () => localTrackActions.convertLocalPlaylistToSpotify({
    getLocalFilesTracks, createPlaylist, addTracksToPlaylist, addPlaylistToLibrary,
    startProcessing, resetButtons, progress: setPlaylistActionProgress,
    notify: showNotification, showReport: showConversionReportModal,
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
    styleMenu: menu => applyNativeMenuStyles(menu, menuContainer),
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

  const notificationStyles = document.createElement('style');
  notificationStyles.innerHTML = `
      #boxsmix-notifications-wrapper { position: fixed; bottom: 108px; left: 0; z-index: 2147483647; display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-end; gap: 0; pointer-events: none; height: 75vh; overflow: hidden; -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 15%); mask-image: linear-gradient(to bottom, transparent 0%, black 15%); }
      .sp-notification-section { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; width: 100%; transition: margin-top 0.2s ease; flex-shrink: 0; }
      .sp-notification-divider { height: 1px; background: rgba(255, 255, 255, 0.15); width: 100%; margin: 0; opacity: 0; visibility: hidden; max-width: 450px; transition: opacity 0.1s ease, margin 0.1s ease, visibility 0.1s ease; pointer-events: none; flex-shrink: 0; }
      .boxsmix-notification-toast { position: relative; background-color: #fff; color: #000; padding: 14px 24px 14px 20px; border-radius: 0 8px 8px 0; box-shadow: 4px 4px 12px rgba(0,0,0,0.3); font-family: 'SpotifyMixUI', sans-serif; font-size: 16px; font-weight: 500; opacity: 0; transform: translateX(-100%); transition: opacity 0.3s cubic-bezier(0.25, 0.8, 0.25, 1), transform 0.35s cubic-bezier(0.1, 0.9, 0.2, 1), margin-bottom 0.25s ease, max-height 0.25s ease; pointer-events: auto; cursor: pointer; max-width: 450px; text-align: left; border-left: 10px solid #1db954; word-wrap: break-word; }
      .boxsmix-notification-toast:hover { filter: brightness(0.95); }
      .sp-toast-close { position: absolute; top: 4px; right: 4px; width: 14px; height: 14px; opacity: 0; cursor: pointer; transition: opacity 0.2s ease; display: flex; align-items: center; justify-content: center; }
      .boxsmix-notification-toast:hover .sp-toast-close { opacity: 0.5; }
      .sp-toast-close:hover { opacity: 1 !important; }
      .boxsmix-notification-toast.visible { opacity: 1; transform: translateX(0); }
      .boxsmix-notification-toast.sp-error { background-color: #e91429; color: white; border-left: 10px solid #8a0c18; }
      .boxsmix-notification-toast.sp-warning { background-color: #FFC107; color: #000; border-left: 10px solid #ff7600; }
      .boxsmix-notification-toast.sp-sticky { background-color: #2e77d0; color: white; border-left: 10px solid #16457a; }
      .boxsmix-notification-toast.hiding { opacity: 0; transform: translateX(-100%); pointer-events: none; transition: transform 0.35s ease, opacity 0.3s ease; }
  `;

  document.head.appendChild(notificationStyles);

  let notificationContainer = document.getElementById('boxsmix-notifications-wrapper');
  let normalNotificationContainer, stickyNotificationContainer, notificationDivider;

  if (!notificationContainer) {
      notificationContainer = document.createElement('div');
      notificationContainer.id = 'boxsmix-notifications-wrapper';
      document.body.appendChild(notificationContainer);
  }

  if (!notificationContainer.querySelector<HTMLElement>('.sp-notification-section')) {
      notificationContainer.innerHTML = '';
      normalNotificationContainer = document.createElement('div');
      normalNotificationContainer.className = 'sp-notification-section';

      notificationDivider = document.createElement('div');
      notificationDivider.className = 'sp-notification-divider';

      stickyNotificationContainer = document.createElement('div');
      stickyNotificationContainer.className = 'sp-notification-section';

      notificationContainer.appendChild(normalNotificationContainer);
      notificationContainer.appendChild(notificationDivider);
      notificationContainer.appendChild(stickyNotificationContainer);
  } else {
      normalNotificationContainer = notificationContainer.children[0];
      notificationDivider = notificationContainer.children[1];
      stickyNotificationContainer = notificationContainer.children[2];
  }

  function showNotification(text, typeOrIsError: boolean | string = false, duration = 5000) {
      let type = 'info';
      if (typeof typeOrIsError === 'boolean') {
          type = typeOrIsError ? 'error' : 'info';
      } else if (typeof typeOrIsError === 'string') {
          type = typeOrIsError;
      } else if (typeof typeOrIsError === 'number') {
          duration = typeOrIsError;
      }

      const isSticky = type === 'sticky';
      if (isSticky && arguments.length < 3) duration = 0;

      notificationHistory.record(text, type);

      const container = isSticky ? stickyNotificationContainer : normalNotificationContainer;
      const toast = document.createElement('div');
      toast.className = 'boxsmix-notification-toast';

      if (type === 'error') toast.classList.add('sp-error');
      else if (type === 'warning') toast.classList.add('sp-warning');
      else if (type === 'sticky') toast.classList.add('sp-sticky');

      const textSpan = document.createElement('span');
      textSpan.innerText = text;
      toast.appendChild(textSpan);

      if (isSticky) {
          toast.ondblclick = () => removeToast(toast);
          toast.title = "Double-click or click the 'x' to dismiss";

          const closeBtn = document.createElement('div');
          closeBtn.className = 'sp-toast-close';
          closeBtn.innerHTML = toastCloseIconSvg;
          closeBtn.onclick = (e) => {
              e.stopPropagation();
              removeToast(toast);
          };
          toast.appendChild(closeBtn);
      } else {
          toast.onclick = () => removeToast(toast);
          if (duration === 0) {
              toast.title = "Click to dismiss";
          }
      }

      container.appendChild(toast);
      updateDivider();

      setTimeout(() => {
          toast.classList.add('visible');
      }, 50);

      let autoDismiss;
      if (duration > 0) {
          const startCountdown = () => {
              if (!autoDismiss) {
                  autoDismiss = setTimeout(() => removeToast(toast), duration);
              }
          };

          const attachInteractionListeners = () => {
              const interactionEvents = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'];
              const onInteract = () => {
                  interactionEvents.forEach(e => document.removeEventListener(e, onInteract));
                  startCountdown();
              };
              interactionEvents.forEach(e => document.addEventListener(e, onInteract));
          };

          if (document.hasFocus()) {
              attachInteractionListeners();
          } else {
              const onFocus = () => {
                  window.removeEventListener('focus', onFocus);
                  attachInteractionListeners();
              };
              window.addEventListener('focus', onFocus);
          }
      }

      function removeToast(element) {
          if (!element || element.classList.contains('hiding')) return;
          if (autoDismiss) clearTimeout(autoDismiss);
          element.classList.remove('visible');
          element.classList.add('hiding');
          setTimeout(() => {
              if (element.parentNode) element.parentNode.removeChild(element);
              updateDivider();
          }, 400);
      }

      function updateDivider() {
          const hasNormal = normalNotificationContainer.children.length > 0;
          const hasSticky = stickyNotificationContainer.children.length > 0;
          if (hasNormal && hasSticky) notificationDivider.classList.add('visible');
          else notificationDivider.classList.remove('visible');
      }

      return {
          update: (newText) => { textSpan.innerText = newText; },
          remove: () => removeToast(toast),
          element: toast
      };
  }


  const possibleSuffixes = [
    "\\(Unavailable\\)",
    "\\(PlayCount\\)",
    "\\(Popularity\\)",
    "\\(Monthly Listeners\\)",
    "\\(ReleaseDate\\)",
    "\\(True Date\\)",
    "\\(Artist & Date\\)",
    "\\(Artist & Release Date\\)",

    "\\(Shuffle\\)",
    "\\(Deduplicated\\)",
    "\\(AI Pick\\)", // Strip the suffix from playlists created by older versions.
    "\\(Energy Wave\\)",
    "\\(Color\\)",
    "\\(Genre Filter\\)",
    "\\(Custom Filter\\)",
    "\\(Dynamic\\)",
    "\\(Tempo\\)",
    "\\(Energy\\)",
    "\\(Danceability\\)",
    "\\(Valence\\)",
    "\\(Acousticness\\)",
    "\\(Instrumentalness\\)",
    "\\(Unliked\\)",
    "\\(Liked Only\\)",
    "\\(Liked\\)",
    "\\(Singles & EPs\\)",
    "\\(Singles\\)",
    "\\(Albums & EPs\\)",
    "\\(Albums, EPs & Singles\\)",
    "\\(Albums & Compilations\\)",
    "\\(Albums, EPs & Compilations\\)",
    "\\(Albums\\)",
    "\\(EPs\\)",
    "\\(Compilations\\)",
    "\\(Clean\\)",
    "\\(Cleaned\\)",
    "\\(Vibe Blend\\)",
    "\\(Workout\\)",
    "\\(Party\\)",
    "\\(Focus\\)",
    "\\(Chill\\)",
    "\\(Late Night Drive\\)",
    "\\(Morning Coffee\\)",
    "\\(Gaming\\)",
    "\\(Rainy\\)",
    "\\(Pre-Game\\)",
  ];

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
      setButtonProcessing: processing => setButtonProcessing(processing),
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
      closeMenu: () => { if (isMenuOpen) closeAllMenus(); },
      updateShuffleContextMenu,
      resetSubmenus: () => {
        document.querySelectorAll(".submenu").forEach(submenu => submenu.remove());
        areSubMenusCreated = false;
      },
    },
  });

  function saveSettings() {
    settingsBackup.saveSettings();
  }


  function showDetailedError(error, context) {
    let location = "unknown location";
    if (error.stack) {
        const stackLines = error.stack.split('\n');
        if (stackLines.length > 1) {
            location = stackLines[1].trim();
        }
    }
    const errorMessage = `${context}: ${error.message}\n${location}`;
    showNotification(errorMessage, true, 8000);
    console.error(`[BoxsMix] ${context}:`, error);
  }

  function ensureContextMenuCompat() {
    const orig = Spicetify.ReactComponent?.MenuItem;
    if (!orig || orig._spPatched || typeof orig !== 'function') return;
    if (!orig.toString().includes('shouldCloseOnSelect')) return;

    try {
      const chunk = window.rspackChunk ?? window.webpackChunkclient_web ?? window.rspackChunkclient_web;
      if (!chunk) return;
      let req = null;
      chunk.push([[Symbol()], {}, r => { req = r; return r; }]);
      if (!req?.m) return;

      let WrapperMenuItem = null;
      for (const [id, mod] of Object.entries<ClientData>(req.m)) {
        const s = mod.toString();
        if (s.includes('dividerBefore') && s.includes('forceV2LeadingIcon')) {
          const exp = req(id);
          WrapperMenuItem = exp && Object.values<ClientData>(exp).find(v => typeof v === 'function');
          if (WrapperMenuItem) break;
        }
      }
      if (!WrapperMenuItem) return;

      const origUseContext = Spicetify.React.useContext;
      let NativeLegacyMenuItem = null;
      try {
        Spicetify.React.useContext = () => false;
        NativeLegacyMenuItem = WrapperMenuItem({})?.type;
      } finally {
        Spicetify.React.useContext = origUseContext;
      }

      if (typeof NativeLegacyMenuItem === 'function') {
        const PatchedMenuItem = (props) =>
          Spicetify.React.createElement(NativeLegacyMenuItem, { ...props, forceV2LeadingIcon: true });
        Object.assign(PatchedMenuItem, orig);
        PatchedMenuItem._spPatched = true;
        Spicetify.ReactComponent.MenuItem = PatchedMenuItem;
      }
    } catch (e) {
      console.warn('[BoxsMix] ContextMenu compatibility shim failed:', e);
    }
  }

  function toggleContextMenuItem(condition, currentItem, title, onClick, shouldAdd, iconName, iconSvg = null) {
      if (condition && !currentItem) {
          ensureContextMenuCompat();
          if (iconName && iconSvg && !Spicetify.SVGIcons[iconName]) {
              Spicetify.SVGIcons[iconName] = iconSvg;
          }
          const newItem = new Spicetify.ContextMenu.Item(title, onClick, shouldAdd, iconName);
          newItem.register();
          return newItem;
      } else if (!condition && currentItem) {
          currentItem.deregister();
          return null;
      }
      return currentItem;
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

  async function fetchSourceNameAndArtist(uri) {
    let sourceName = "Source";
    let artistName = "Unknown Artist";
    if (!uri) return { sourceName, artistName };

    const maxRetries = 3;
    let delay = 1000;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            if (Spicetify.URI.isArtist(uri)) {
                const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.queryArtistOverview, { uri, locale: "en", includePrerelease: false });
                sourceName = res.data?.artistUnion?.profile?.name || "Unknown Artist";
            } else if (isLikedSongsPage(uri)) {
                sourceName = "Liked Songs";
            } else if (isLocalFilesPage(uri)) {
                sourceName = "Local Files";
            } else if (Spicetify.URI.isAlbum(uri)) {
                const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.getAlbum, { uri, locale: "en", offset: 0, limit: 1 });
                sourceName = res.data?.albumUnion?.name || "Unknown Album";
                artistName = res.data?.albumUnion?.artists?.items?.[0]?.profile?.name || "Unknown Artist";
            } else if (Spicetify.URI.isPlaylistV1OrV2(uri)) {
                const meta = await getFastPlaylistMetadata(uri);
                sourceName = meta?.name || "Unknown Playlist";
            }
            break;
        } catch (e) {
            if (attempt === maxRetries) {
                console.warn("Failed to fetch source name and artist for:", uri, e);
            } else {
                console.warn(`[BoxsMix] Fetch source name failed (Attempt ${attempt + 1}/${maxRetries}), retrying in ${delay}ms...`, e.message || e);
                await wait(delay);
                delay *= 2;
            }
        }
    }

    return { sourceName, artistName };
  }

  function stripSortSuffixes(sourceName: string) {
    let suffixPattern = new RegExp(`\\s*(${possibleSuffixes.join("|")})\\s*`);
    while (suffixPattern.test(sourceName)) {
        sourceName = sourceName.replace(suffixPattern, "");
    }
    return sourceName;
  }

  async function fetchCleanSourceNameAndArtist(uri) {
    const { sourceName, artistName } = await fetchSourceNameAndArtist(uri);
    return { sourceName: stripSortSuffixes(sourceName), artistName };
  }

  async function handleCustomFilter() {
    startProcessing();

    try {
        const currentUri = getCurrentUri();
        if (!currentUri) {
            resetButtons();
            showNotification("Please select a playlist or artist first");
            return;
        }

        let tracks;
        let isArtistPage = false;

        if (URI.isPlaylistV1OrV2(currentUri)) {
            const playlistId = currentUri.split(":")[2];
            tracks = await getPlaylistTracks(playlistId);
        } else if (URI.isArtist(currentUri)) {
            tracks = await artistDiscography.getTracks(currentUri);
            isArtistPage = true;
        } else if (isLikedSongsPage(currentUri)) {
            tracks = await getLikedSongs();
        } else if (isLocalFilesPage(currentUri)) {
            tracks = await getLocalFilesTracks();
        } else if (URI.isAlbum(currentUri)) {
            const albumId = currentUri.split(":")[2];
            tracks = await getAlbumTracks(albumId);
        } else {
            throw new Error('Invalid playlist or artist page');
        }

        if (!tracks || tracks.length === 0) {
            throw new Error('No tracks found');
        }

        if (isArtistPage) {
            tracks = await artistDiscography.prepareTracks(tracks);
        }

        const { convertedTracks, unconvertedCount } = await convertLocalTracksToSpotify(
            tracks,
            (progress) => { mainButton.innerText = progress; },
            'strict_remove'
        );

        if (unconvertedCount > 0) {
            const plural = unconvertedCount === 1 ? "track" : "tracks";
            showNotification(`${unconvertedCount} local ${plural} not found on Spotify and were skipped.`, 'warning');
        }

        if (convertedTracks.length === 0) {
            throw new Error('No tracks found');
        }
        tracks = convertedTracks;
        mainButton.innerText = "Loading...";

        const setProgress = (label: string) => { mainButton.innerText = label; };
        const tracksWithFeatures = await prepareFilterTracks(tracks, {
            isArtistPage,
            isLocalTrack: (uri) => URI.isLocal(uri),
            setProgress,
            fetchCoreMetadata: (uris, onProgress) => fetchCoreMetadataBatch(uris, { onProgress }),
            refreshTrackAlbumInfo,
            enrichTracksWithPlayCounts,
            fetchPopularity: fetchPopularityForMultipleTracks,
            fetchReleaseDates: (tracks, onProgress) =>
                processReleaseDatesConcurrently(tracks, onProgress, getTrackDetailsWithReleaseDateForFilter),
            getBatchTrackStats,
        });

        setProgress("Opening...");
        await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 15)));

        await showCustomFilterModal(tracksWithFeatures, currentUri, {
            uri: URI,
            storage: localStorage,
            readSpotifyStorage: (key) => Spicetify.LocalStorage.get(key),
            columnFormats: cfColumnFormats,
            saveSettings,
            setProgress,
            showNotification,
            isEnergyWaveShuffleEnabled: () => preferences.useEnergyWaveShuffle,
            metadata: {
                getLikedSongs,
                getLikedIsrcsSet,
                getAllFollowedArtists,
                getCachedSpotifyImage: (uri) => {
                    const cached = getCachedSpotifyImage(uri);
                    return cached === FALLBACK_COVER_URI ? null : cached;
                },
                cacheSpotifyImage: (uri, url) => {
                    spotifyImageCache.set(uri, { ts: Date.now(), data: url });
                },
                fetchCoverArt: async (uri) => {
                    const details = await GraphQL.Request(GraphQL.Definitions.decorateContextTracks, { uris: [uri] });
                    const track = details?.data?.tracks?.[0];
                    return { status: track?.response?.status, sources: track?.albumOfTrack?.coverArt?.sources };
                },
                fetchPopularity: (tracks) => fetchPopularityForMultipleTracks(tracks, null),
                getBatchTrackStats,
                processTrueReleaseDatesConcurrently,
                deduplicate: (tracks, onePerArtist) =>
                    deduplicateTracks(tracks, true, false, undefined, onePerArtist ? 'filterOnePerArtist' : 'deduplicateOnly'),
                getPlayCountSortValue,
                getCamelotKey,
                versionPatterns: {
                    live: STRICT_LIVE_REGEX,
                    remix: STRICT_REMIX_REGEX,
                    acoustic: STRICT_ACOUSTIC_REGEX,
                    instrumental: STRICT_INSTRUMENTAL_REGEX,
                },
            },
            playback: {
                getCurrentTrackUri: () => Spicetify.Player.data?.item?.uri || null,
                createMiniPlayerController,
                randomizedEnergyWaveSort,
                shuffleArray,
            },
            playlists: {
                fetchSourceNameAndArtist,
                fetchCleanSourceNameAndArtist,
                getMetadata: (uri) => PlaylistAPI.getMetadata(uri),
                getCurrentUsername: async () => (await Platform.UserAPI.getUser()).username,
                getModifySettings: () => ({ changeTitleOnModify: preferences.changeTitleOnModify, changeDescriptionOnModify: preferences.changeDescriptionOnModify, overwriteCustomDescription: preferences.overwriteCustomDescription }),
                getSortName: (sortType) => getSortTypeInfo(sortType).fullName,
                setQueueFromTracks,
                setAttributes: (uri, attributes) => PlaylistAPI.setAttributes(uri, attributes),
                replacePlaylistTracks,
                refreshCurrentPlaylist,
                createPlaylist,
                addTracksToPlaylist: (id, uris) => addTracksToPlaylist(id, uris, { knownEmpty: true }),
                addPlaylistToLibrary,
                navigateToPlaylist,
            },
            ui: {
                confirmModify: showConfirmationModal,
                createKeywordTag,
                setupKeywordInput,
                setupDatePicker,
                getSortArrowSvg,
                setButtonProcessing,
                resetButtons,
                closeMenus: () => { if (isMenuOpen) closeAllMenus(); },
            },
            format: {
                escapeHtml,
                escapeRegExp,
                duration: formatDuration,
                key: formatKey,
                dateAdded: formatSpotifyDateAdded,
                parseDateFilterString,
                compareNullableNumeric,
            },
        });

    } catch (error) {
        console.error("Error in custom filter:", error);
        showNotification(
            "An error occurred while preparing the custom filter.",
            true
        );
    } finally {
        resetButtons();
    }
  }


  function handlePlaylistAudit(mode: AuditMode) {
    return auditCurrentView(mode, {
      uri: URI,
      source: {
        getCurrentUri,
        isLikedSongsPage,
        isLocalFilesPage,
        getPlaylistTracks,
        getArtistTracks: (uri, progress) => artistDiscography.getTracks(uri, { progress }),
        getAlbumTracks,
        getLikedSongs,
        getLocalFiles: getLocalFilesTracks,
        getUser: () => Platform.UserAPI.getUser(),
        getPlaylistMetadata: (uri) => PlaylistAPI.getMetadata(uri),
        getSourceName: async (uri) => (await fetchCleanSourceNameAndArtist(uri)).sourceName,
      },
      duplicates: {
        enrichTracksWithPlayCounts,
        refreshTrackAlbumInfo,
        fetchPopularity: (tracks, progress, skipNetwork) =>
          fetchPopularityForMultipleTracks(tracks, progress, 1, skipNetwork),
        deduplicate: (tracks, isArtistPage, progress) =>
          deduplicateTracks(tracks, true, isArtistPage, progress, 'deduplicateOnly'),
        getCachedTrackMetadata: (ids) => idb.getMany('trackMetadata', ids),
        getCleanTitle,
        compareKeepers: compareDuplicateKeepers,
      },
      playlists: {
        createPlaylist,
        addTracksToPlaylist: (id, uris) => addTracksToPlaylist(id, uris, { knownEmpty: true }),
        getPlaylistTrackUris: async (uri) => {
          const rows = await fetchAllRawPlaylistItems(uri, null, undefined, { forceRefresh: true, requireComplete: true });
          return rows.map((row) => row.uri);
        },
        addPlaylistToLibrary,
        navigateToPlaylist,
        removeTracksFromPlaylist: (uri, rows) => removeTracksFromPlaylist(uri, rows, { notifyOnFailure: false }),
        resyncPlaylist: async (uri) => {
          if (typeof PlaylistAPI.resync === 'function') await PlaylistAPI.resync(uri);
        },
        unlikeTracksFromLibrary,
      },
      playback: {
        getCurrentTrackUri: () => Spicetify.Player.data?.item?.uri || null,
        isPlaying: () => Spicetify.Player.isPlaying?.() || false,
        play: () => Spicetify.Player.play(),
        pause: () => Spicetify.Player.pause(),
        subscribe: (listener) => {
          Spicetify.Player.addEventListener('onplaypause', listener);
          Spicetify.Player.addEventListener('songchange', listener);
          return () => {
            Spicetify.Player.removeEventListener('onplaypause', listener);
            Spicetify.Player.removeEventListener('songchange', listener);
          };
        },
        createMiniPlayer: createMiniPlayerController,
      },
      likes: {
        isDirectlyLiked: isTrackDirectlyLiked,
        isIsrcLiked: isTrackRecordingLiked,
        setTrackLiked: likeButton.library.setMembership,
      },
      ui: {
        showNotification,
        confirm: showConfirmationModal,
        startProcessing,
        resetButtons,
        setProgress: (label) => { mainButton.innerText = label; },
        escapeHtml,
        exportJsonFile,
        createTrackRowMenu,
        createTrackImageObserver,
      },
      trackDisplay,
      isTrackItemPlayable,
      storage: localStorage,
    });
  }







  const CONFIG = {
    concurrencyLimit: 20,
    batchDelay: 200,
    spotify: {
      retryAttempts: 3,
      retryDelay: 1000,
    }
  };

  function containsYear(str) {
    return /(?:19|20)\d{2}|\d{2}s|\d{2}th/.test(str);
  }

  const styleElement = document.createElement("style");
  styleElement.innerHTML = `
    ${spSpinnerLoaderStyle}
    .boxsmix-font-scope,
    .boxsmix-font-scope * {
      font-family: 'SpotifyMixUI', sans-serif !important;
    }
    .boxsmix-failed-cell {
      position: relative;
      cursor: help;
      text-decoration: underline;
      text-decoration-style: dotted;
      text-decoration-color: var(--spice-subtext);
      text-underline-offset: 2px;
    }
    .boxsmix-tooltip {
      visibility: hidden;
      width: max-content;
      max-width: 300px;
      background-color: #282828;
      color: #fff;
      text-align: center;
      border-radius: 4px;
      padding: 6px 10px;
      position: absolute;
      z-index: 1;
      bottom: 125%;
      left: 50%;
      transform: translateX(-50%);
      opacity: 0;
      transition: opacity 0.2s;
      font-size: 12px;
      box-shadow: 0 2px 4px rgba(0,0,0,0.2);
      pointer-events: none;
      text-decoration: none;
      white-space: normal;
      word-wrap: break-word;
      line-height: 1.4;
    }
    .boxsmix-failed-cell:hover .boxsmix-tooltip {
      visibility: visible;
      opacity: 1;
    }
    .loader {
      position: relative;
      width: 8px;
      height: 8px;
      border-radius: 5px;
      background-color: #b3b3b3;
      color: #b3b3b3;
      animation: 0.4s linear 0.2s infinite alternate none running loader;
    }

    .loader::before,
    .loader::after {
      content: "";
      display: inline-block;
      position: absolute;
      top: 0px;
    }

    .loader::before {
      left: -15px;
      width: 8px;
      height: 8px;
      border-radius: 5px;
      background-color: #b3b3b3;
      color: #b3b3b3;
      animation: 0.4s ease 0s infinite alternate none running loader;
    }

    .loader::after {
      left: 15px;
      width: 8px;
      height: 8px;
      border-radius: 5px;
      background-color: #b3b3b3;
      color: #b3b3b3;
      animation: 0.4s ease 0.4s infinite alternate none running loader;
    }

    @keyframes loader {
      0% {
        background-color: #8d8d8d;
      }
      50%,
      100% {
        background-color: #cccccc;
      }
    }
    .Button-sc-qlcn5g-0.Button-small-buttonTertiary-useBrowserDefaultFocusStyle {
      cursor: default;
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 5px;
    }
${extraColumnGridStyles}
${nowPlayingDataStyles}
${genreTagStyles}
  `;
  document.head.appendChild(styleElement);

  function setPlaylistImage(playlistId, base64Image, maxRetries = 10, retryInterval = 4000) {
    (async () => {
        const playlistUri = `spotify:playlist:${playlistId}`;

        const setInternalImage = async () => {
            const bufferToHex = (buffer) => Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('');
            const getFileFromBase64 = async (b64) => {
                const res = await request(b64);
                const blob = await res.blob();
                return new File([blob], "cover.jpg", { type: "image/jpeg" });
            };

            const file = await getFileFromBase64(base64Image);
            const uploadToken = await Spicetify.Platform.PlaylistAPI.uploadImage(file);

            if (!uploadToken) throw new Error("Upload failed: No token returned");

            const regRes = await fetchWithSpotifyAuth(
                `https://spclient.wg.spotify.com/playlist/v2/playlist/${playlistId}/register-image`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ uploadToken })
                },
                15000
            );

            if (!regRes || !regRes.ok) throw new Error(`Registration failed: ${regRes?.status}`);

            const buffer = await regRes.arrayBuffer();
            const fullHex = bufferToHex(buffer);
            const cleanHexId = fullHex.startsWith('0a14') ? fullHex.slice(4) : fullHex;

            await Spicetify.Platform.PlaylistAPI.setAttributes(playlistUri, { picture: cleanHexId });
            if (typeof Spicetify.Platform.PlaylistAPI.resync === 'function') await Spicetify.Platform.PlaylistAPI.resync(playlistUri);
        };

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                await setInternalImage();

                await wait(1500);

                const meta = await Spicetify.Platform.PlaylistAPI.getMetadata(playlistUri);
                if (meta && meta.images && meta.images.length > 0 && !isDefaultMosaicCover(meta.images[0].url)) {
                    return;
                }

                throw new Error("Verification failed: Image not updated on Spotify side yet.");

            } catch (error) {
                if (attempt < maxRetries) {
                    await wait(retryInterval);
                } else {
                    console.error(`[BoxsMix] Failed to set and verify playlist image for ${playlistId} after ${maxRetries} attempts.`, error);
                }
            }
        }
    })();
  }

  async function imageUrlToBase64(url) {
    if (typeof url === 'string') {
        if (url.startsWith("spotify:image:")) {
            const imageId = url.split(":")[2];
            url = `https://i.scdn.co/image/${imageId}`;
        } else if (url.startsWith("spotify:")) {
            throw new Error("Unsupported URI scheme for image fetch");
        }
    }

    const response = await request(url);
    const blob = await response.blob();
    return new Promise<string | ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
  }

  async function toBase64(imageUrl) {
    if (imageUrl.startsWith('spotify:')) {
        return Promise.reject(new Error("Cannot convert spotify: URIs to base64 using canvas"));
    }
    return new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "Anonymous";
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        const size = 640;
        canvas.width = size;
        canvas.height = size;

        const sourceWidth = img.naturalWidth;
        const sourceHeight = img.naturalHeight;

        const cropSize = Math.min(sourceWidth, sourceHeight);
        const sx = (sourceWidth - cropSize) / 2;
        const sy = (sourceHeight - cropSize) / 2;

        ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, size, size);

        const dataUrl = canvas.toDataURL("image/jpeg");
        resolve(dataUrl);
      };
      img.onerror = (error) => reject(error);
      img.src = imageUrl;
    });
  }

  const INNER_BUTTON_TOOLTIP_MAP = {
    playCount: ["Most Played First", "Least Played First"],
    popularity: ["Most Popular First", "Least Popular First"],
    artistMonthlyListeners: ["Most Listeners First", "Fewest Listeners First"],
    releaseDate: ["Newest First", "Oldest First"],
    trueReleaseDate: ["Newest First", "Oldest First"],
    artistReleaseDate: ["Artist A–Z · Oldest First", "Artist A–Z · Newest First"],
    tasteMatch: ["Best Match First", "Lowest Match First"],
    energyWave: ["Standard Wave (Rise → Dip)", "Inverted Wave (Dip → Rise)"],
    sortByLiked: ["Liked First", "Unliked First"],
    averageColor: ["Spectrum: Red → Violet", "Spectrum: Violet → Red"],

    tempo: ["Fastest First (High → Low BPM)", "Slowest First (Low → High BPM)"],
    energy: ["Highest Energy First", "Lowest Energy First"],
    danceability: ["Most Danceable First", "Least Danceable First"],
    valence: ["Happiest First (High → Low)", "Saddest First (Low → High)"],
    acousticness: ["Most Acoustic First", "Least Acoustic First"],
    instrumentalness: ["Most Instrumental First", "Least Instrumental First"],
    key: ["Camelot: 12B → 1A", "Camelot: 1A → 12B"]
  };

  function getInnerButtonTooltip(sortType, isReverse) {
    if (GROUPING_SORT_TYPES.has(sortType)) {
      return isReverse ? "Group by Album: On" : "Group by Album: Off";
    }
    const pair = INNER_BUTTON_TOOLTIP_MAP[sortType];
    return pair ? pair[isReverse ? 1 : 0] : (isReverse ? "Ascending" : "Descending");
  }

  function removeAllMenuTooltips() {
    document.querySelectorAll<HTMLElement>('.boxsmix-custom-tooltip').forEach(el => el.remove());
  }

  function positionMenuTooltip(anchorEl, tooltip) {
    if (!anchorEl || !tooltip) return;
    const rect = anchorEl.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const margin = 10;
    const left = Math.max(margin, Math.min(rect.left + (rect.width / 2) - (tooltipRect.width / 2), window.innerWidth - tooltipRect.width - margin));
    const topAbove = rect.top - tooltipRect.height - 8;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${topAbove < margin ? rect.bottom + 8 : topAbove}px`;
  }

  function createMenuTooltip(anchorEl, text) {
    removeAllMenuTooltips();
    const tooltip = document.createElement("div");
    tooltip.className = "boxsmix-custom-tooltip";
    tooltip.innerText = text;
    tooltip.style.cssText = `
      position: fixed;
      background-color: #282828;
      color: #fff;
      padding: 5px 10px;
      border-radius: 4px;
      font-size: 12px;
      box-shadow: 0 4px 8px rgba(0,0,0,0.4);
      z-index: 10000;
      pointer-events: none;
      white-space: nowrap;
      opacity: 0;
      transition: opacity 0.2s;
    `;
    document.body.appendChild(tooltip);
    positionMenuTooltip(anchorEl, tooltip);
    requestAnimationFrame(() => { tooltip.style.opacity = "1"; });
    return tooltip;
  }

  function resetSubMenuHoverStates(container) {
    if (!container) return;
    container.querySelectorAll('button[data-sp-inner-btn]').forEach(btn => btn._resetHoverState?.());
    container.querySelectorAll(':scope > button').forEach(btn => {
      if (!btn.disabled) btn.style.backgroundColor = "transparent";
    });
  }

  function createInnerButton(sortType, parentButton, svg) {
    const innerButton = document.createElement("button");
    const isGroupingSort = GROUPING_SORT_TYPES.has(sortType);

    innerButton.removeAttribute("title");
    innerButton.dataset.spInnerBtn = isGroupingSort ? "grouping" : "sort";
    innerButton.appendChild(svg);

    innerButton.style.cssText = `
      background-color: transparent;
      border: none;
      border-radius: 2px;
      padding: 0;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      margin-left: 10px;
      margin-right: -8px;
      flex-shrink: 0;
      color: inherit;
      opacity: 0.46;
      transition: opacity 0.15s ease;
    `;
    svg.style.transition = isGroupingSort ? "stroke 0.15s ease" : "fill 0.15s ease";

    let isRowHovered = false;
    let isBtnHovered = false;

    const clearTooltip = () => {
      if (innerButton._tooltip) {
        innerButton._tooltip.remove();
        innerButton._tooltip = null;
      }
    };

    const syncVisualState = () => {
      const isActive = !!sortOrderState[sortType];
      if (isGroupingSort) {
        svg.style.stroke = (isBtnHovered || isActive) ? "#1ED760" : "currentColor";
        innerButton.style.opacity = isBtnHovered ? "1" : (isActive ? (isRowHovered ? "0.95" : "0.85") : (isRowHovered ? "0.82" : "0.46"));
      } else {
        svg.style.fill = isBtnHovered ? "#1ED760" : "currentColor";
        innerButton.style.opacity = isBtnHovered ? "1" : (isRowHovered ? "0.82" : "0.46");
      }
    };

    const syncFromState = () => {
      const isReverse = !!sortOrderState[sortType];
      const path = svg.querySelector("path");
      if (path) {
        path.setAttribute("d", isGroupingSort
          ? (isReverse ? ICON_PATHS.groupAlbum : ICON_PATHS.ungroupList)
          : (isReverse ? ICON_PATHS.sortAsc : ICON_PATHS.sortDesc));
      }
      syncVisualState();
    };

    const resetHoverState = () => {
      isRowHovered = false;
      isBtnHovered = false;
      clearTooltip();
      syncVisualState();
    };

    innerButton._syncFromState = syncFromState;
    innerButton._resetHoverState = resetHoverState;
    syncVisualState();

    if (parentButton) {
      parentButton.addEventListener("mouseenter", () => {
        isRowHovered = true;
        syncVisualState();
      });
      parentButton.addEventListener("mouseleave", resetHoverState);
    }

    innerButton.addEventListener("mouseenter", () => {
      isBtnHovered = true;
      syncVisualState();
      innerButton._tooltip = createMenuTooltip(innerButton, getInnerButtonTooltip(sortType, !!sortOrderState[sortType]));
    });

    innerButton.addEventListener("mouseleave", () => {
      isBtnHovered = false;
      syncVisualState();
      clearTooltip();
    });

    innerButton.addEventListener("click", (event) => {
      event.stopPropagation();
      sortOrderState[sortType] = !sortOrderState[sortType];
      localStorage.setItem(sortReverseKey(sortType), sortOrderState[sortType]);
      syncFromState();
      if (innerButton._tooltip) {
        innerButton._tooltip.innerText = getInnerButtonTooltip(sortType, !!sortOrderState[sortType]);
        positionMenuTooltip(innerButton, innerButton._tooltip);
      }
    });

    return innerButton;
  }

  function createInnerPlayButton() {
    const innerButton = document.createElement("button");
    innerButton.title = "Shuffle and Add to Queue";
    innerButton.innerHTML = innerPlayPlusIconSvg;

    const buttonBgColor = "rgba(var(--spice-rgb-selected-row), 0.03)";
    const buttonHoverBgColor = "rgba(var(--spice-rgb-selected-row), 0.2)";

    innerButton.style.cssText = `
      color: #ffffffe6;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 8px;
      padding: 0;
      width: 35px;
      height: 25px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background-color 0.1s ease;
      margin-left: auto;
      margin-right: -3px;
      flex-shrink: 0;
    `;

    innerButton.style.backgroundColor = buttonBgColor;

    innerButton.addEventListener("mouseenter", () => {
      innerButton.style.backgroundColor = buttonHoverBgColor;
    });

    innerButton.addEventListener("mouseleave", () => {
      innerButton.style.backgroundColor = buttonBgColor;
    });

    innerButton.addEventListener("click", async (event) => {
      event.stopPropagation();
      innerButton.style.backgroundColor = buttonBgColor;

      startProcessing();

      try {
        await executeShuffleAndPlay(getCurrentUri());
      } catch (error) {
        console.error("Error during shuffle and play:", error);
        showNotification(error.message, true);
      } finally {
        resetButtons();
      }
    });

    return innerButton;
  }

  function createInnerSettingsButton(onClickCallback, parentButton = null) {
    const innerButton = document.createElement("button");
    innerButton.dataset.spInnerBtn = "settings";
    innerButton.innerHTML = settingsSvg.replace('<svg', '<svg width="15" height="15" fill="currentColor"');

    innerButton.style.cssText = `
      background-color: transparent;
      border: none;
      border-radius: 2px;
      padding: 0;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      margin-left: 10px;
      margin-right: -8px;
      flex-shrink: 0;
      color: inherit;
      opacity: 0.46;
      transition: opacity 0.15s ease;
    `;

    let isRowHovered = false;
    let isBtnHovered = false;

    const clearTooltip = () => {
      if (innerButton._tooltip) {
        innerButton._tooltip.remove();
        innerButton._tooltip = null;
      }
    };

    const syncVisualState = () => {
      innerButton.style.opacity = isBtnHovered ? "1" : (isRowHovered ? "0.82" : "0.46");
    };

    const resetHoverState = () => {
      isRowHovered = false;
      isBtnHovered = false;
      clearTooltip();
      syncVisualState();
    };

    innerButton._syncFromState = syncVisualState;
    innerButton._resetHoverState = resetHoverState;

    if (parentButton) {
      parentButton.addEventListener("mouseenter", () => {
        isRowHovered = true;
        syncVisualState();
      });
      parentButton.addEventListener("mouseleave", resetHoverState);
    }

    innerButton.addEventListener("mouseenter", () => {
      isBtnHovered = true;
      syncVisualState();
      innerButton._tooltip = createMenuTooltip(innerButton, "Source Settings");
    });

    innerButton.addEventListener("mouseleave", () => {
      isBtnHovered = false;
      syncVisualState();
      clearTooltip();
    });

    innerButton.addEventListener("click", (event) => {
      event.stopPropagation();
      clearTooltip();
      if (onClickCallback) onClickCallback(event);
    });

    return innerButton;
  }

  const buttonStyles: { main: Record<string, string>; menuItems: Array<SortMenuItem> } = {
    main: {
      backgroundColor: "transparent",
      color: "#FFFFFFB3",
      clickBackgroundColor: "transparent",
      disabledBackgroundColor: "rgba(255, 255, 255, 0.25)",
      disabledColor: "rgba(255, 255, 255, 0.8)",
    },
    menuItems: [
      {
        text: "BPM & Key",
        sortType: "playlistMixTools",
        onClick: () => {
          closeAllMenus();
          playlistToolsMenu?.open(mainButton);
        }
      },
      {
        type: "parent",
        text: "Sort By",
        sortType: "sortByParent",
        children: [
          { backgroundColor: "transparent", color: "white", text: "Play Count", sortType: "playCount", hasInnerButton: true },
          { backgroundColor: "transparent", color: "white", text: "Popularity", sortType: "popularity", hasInnerButton: true },
          { backgroundColor: "transparent", color: "white", text: "Monthly Listeners", sortType: "artistMonthlyListeners", hasInnerButton: true },
          { type: "divider" },
          { backgroundColor: "transparent", color: "white", text: "Release Date", sortType: "releaseDate", hasInnerButton: true },
          { backgroundColor: "transparent", color: "white", text: "True Release Date", sortType: "trueReleaseDate", hasInnerButton: true },
          { backgroundColor: "transparent", color: "white", text: "Artist & Date", sortType: "artistReleaseDate", hasInnerButton: true },
          { type: "divider" },
          { backgroundColor: "transparent", color: "white", text: "Taste Match", sortType: "tasteMatch", hasInnerButton: true },
          { backgroundColor: "transparent", color: "white", text: "Energy Wave", sortType: "energyWave", hasInnerButton: true },
          { backgroundColor: "transparent", color: "white", text: "Liked Status", sortType: "sortByLiked", hasInnerButton: true },
          { backgroundColor: "transparent", color: "white", text: "Album Color", sortType: "averageColor", hasInnerButton: true },
          { type: "divider" },

          {
            type: "parent",
            text: "Audio Features",
            sortType: "audioFeaturesParent",
            children: [
              { backgroundColor: "transparent", color: "white", text: "Tempo (BPM)", sortType: "tempo", hasInnerButton: true },
              { backgroundColor: "transparent", color: "white", text: "Energy", sortType: "energy", hasInnerButton: true },
              { backgroundColor: "transparent", color: "white", text: "Danceability", sortType: "danceability", hasInnerButton: true },
              { backgroundColor: "transparent", color: "white", text: "Valence", sortType: "valence", hasInnerButton: true },
              { backgroundColor: "transparent", color: "white", text: "Acousticness", sortType: "acousticness", hasInnerButton: true },
              { backgroundColor: "transparent", color: "white", text: "Instrumentalness", sortType: "instrumentalness", hasInnerButton: true },
              { backgroundColor: "transparent", color: "white", text: "Key (Camelot)", sortType: "key", hasInnerButton: true },
            ],
          },
        ],
      },
      {
        type: "parent",
        text: "Quick Filters",
        sortType: "quickFiltersParent",
        children: [
             { backgroundColor: "transparent", color: "white", text: "Remove Duplicates...", sortType: "deduplicateOnly", onClick: async function(event) {
                event.stopPropagation();
                closeAllMenus();
                await handlePlaylistAudit('duplicates');
             }},
             { backgroundColor: "transparent", color: "white", text: "Remove Unavailable...", sortType: "unavailableTracks", onClick: async function(event) {
                event.stopPropagation();
                closeAllMenus();
                await handlePlaylistAudit('unavailable');
             }},
             { backgroundColor: "transparent", color: "white", text: "One Track per Artist", sortType: "filterOnePerArtist" },
             ...( (localStorage.getItem("TrashSongList") || (Spicetify.LocalStorage && Spicetify.LocalStorage.get("TrashSongList"))) ? [
                { backgroundColor: "transparent", color: "white", text: "Remove Trashed", sortType: "removeTrashed" }
             ] : []),
             { backgroundColor: "transparent", color: "white", text: "Exclude via Playlist...", sortType: "excludeByPlaylist" },
             {
                type: "divider",
             },
             { backgroundColor: "transparent", color: "white", text: "Remove Liked", sortType: "filterLiked" },
             { backgroundColor: "transparent", color: "white", text: "Liked Only", sortType: "keepLiked" },
             {
                type: "divider",
             },
             {
                type: "parent",
                text: "Followed Artists",
                sortType: "artistStatusParent",
                children: [
                    { backgroundColor: "transparent", color: "white", text: "Followed (Any)", sortType: "filterFollowedAny" },
                    { backgroundColor: "transparent", color: "white", text: "Followed (Main)", sortType: "filterFollowedMain" },
                    { backgroundColor: "transparent", color: "white", text: "Not Followed", sortType: "removeFollowed" }
                ]
             },
             {
                type: "parent",
                text: "Release Type",
                sortType: "albumTypeFiltersParent",
                children: [
                    { backgroundColor: "transparent", color: "white", text: "Albums", sortType: "filterAlbums", hasInnerButton: true },
                    { backgroundColor: "transparent", color: "white", text: "Albums & EPs", sortType: "filterAlbumsEPs", hasInnerButton: true },
                    { backgroundColor: "transparent", color: "white", text: "Albums, EPs & Singles", sortType: "filterAlbumsEPsSingles", hasInnerButton: true },
                    { backgroundColor: "transparent", color: "white", text: "Albums & Compilations", sortType: "filterAlbumsCompilations", hasInnerButton: true },
                    { backgroundColor: "transparent", color: "white", text: "Albums, EPs & Compilations", sortType: "filterAlbumsEPsCompilations", hasInnerButton: true },
                    { type: "divider" },
                    { backgroundColor: "transparent", color: "white", text: "EPs", sortType: "filterEPs" },
                    { backgroundColor: "transparent", color: "white", text: "Singles", sortType: "filterSingles" },
                    { backgroundColor: "transparent", color: "white", text: "Singles & EPs", sortType: "filterSinglesEPs" },
                    { backgroundColor: "transparent", color: "white", text: "Compilations", sortType: "filterCompilations" }
                ]
             }
        ]
      },
      {
        type: "parent",
        text: "Advanced Filters",
        sortType: "advancedFiltersParent",
        children: [
              {
                backgroundColor: "transparent",
                color: "white",
                text: "Vibe Filter",
                sortType: "vibeFilter",
                onClick: async function(event) {
                    event.stopPropagation();
                    await handleVibeFilter();
                }
            },
            {
                backgroundColor: "transparent",
                color: "white",
                text: "Genre Filter",
                sortType: "genreFilter",
                hasSettingsButton: true,
                onSettingsClick: (event) => {
                    event.stopPropagation();
                    closeAllMenus();
                    const currentSources = getGenreFilterSources();
                    showGenreFilterSettingsModal(currentSources, (newSources) => {
                        localStorage.setItem(STORAGE_KEY_GENRE_FILTER_SOURCES, JSON.stringify(newSources));
                        showNotification("Genre Filter sources updated.");
                    });
                },
                onClick: async function(event) {
                    event.stopPropagation();
                    await handleGenreFilter();
                }
            },
            {
                backgroundColor: "transparent",
                color: "white",
                text: "Custom Filter",
                sortType: "customFilter",
                onClick: async function(event) {
                    event.stopPropagation();
                    await handleCustomFilter();
                }
            }
        ]
      },
      {
        backgroundColor: "transparent",
        color: "white",
        text: "Shuffle",
        sortType: "shuffle",
        hasInnerPlayButton: true,
      },
      {
        backgroundColor: "transparent",
        color: "white",
        text: "Convert to Spotify",
        sortType: "convertToSpotify",
        onClick: async function(event) {
            event.stopPropagation();
            menuButtons.forEach((btn) => {
                if (btn.tagName.toLowerCase() === 'button' && !(btn as HTMLButtonElement).disabled) {
                    btn.style.backgroundColor = "transparent";
                }
            });
            await convertLocalPlaylistToSpotify();
        }
      },
      {
        type: "divider",
      },
      {
        backgroundColor: "transparent",
        color: "white",
        text: "Create Playlist",
        sortType: "createNewPlaylist",
        onClick: (event) => {
          event.stopPropagation();
          menuButtons.forEach((btn) => {
            if (btn.tagName.toLowerCase() === 'button' && !(btn as HTMLButtonElement).disabled) {
                btn.style.backgroundColor = "transparent";
            }
          });
          closeAllMenus();
          dedicatedPlaylists.showWindow();
        },
      },
      {
        backgroundColor: "transparent",
        color: "white",
        text: "Dynamic Playlists",
        sortType: "dynamicPlaylists",
        onClick: (event) => {
          event.stopPropagation();
          menuButtons.forEach((btn) => {
            if (btn.tagName.toLowerCase() === 'button' && !(btn as HTMLButtonElement).disabled) {
                btn.style.backgroundColor = "transparent";
            }
          });
          closeAllMenus();
          dynamicPlaylists.showWindow();
        },
      },
      {
        type: "divider",
      },
      {
        backgroundColor: "transparent",
        color: "white",
        text: "Analyze Playlist",
        sortType: "analyzeCurrentView",
        onClick: async function(event) {
            event.stopPropagation();
            closeAllMenus();
            const getAlbumMetadata = async (uri: string) => {
                const res = await GraphQL.Request(GraphQL.Definitions.getAlbum, { uri, locale: "en", offset: 0, limit: 1 });
                return res.data?.albumUnion;
            };
            await analyzeCurrentView({
                uri: URI,
                getCurrentUri,
                startProcessing,
                resetButtons,
                storage: localStorage,
                fallbackCover: topTracksCoverUrl,
                escapeHtml,
                getCamelotKey,
                getVibeScores: calculateTrackVibeScores,
                vibeDefinitions: VIBE_DEFS,
                showNotification,
                showSimpleInputModal,
                showVibeFilter: showVibeFilterModal,
                source: {
                    isLikedSongsPage,
                    isLocalFilesPage,
                    getPlaylistTracks,
                    getPlaylistDetails: async (uri) => {
                        const meta = await PlaylistAPI.getMetadata(uri);
                        return { name: meta.name, ownerName: meta.owner?.name || meta.owner?.display_name || "", coverImage: meta.images?.[0]?.url || null };
                    },
                    getLikedSongs,
                    getLocalFiles: getLocalFilesTracks,
                    getArtistTracks: (uri, progress) => artistDiscography.getTracks(uri, { progress }),
                    prepareArtistTracks: (tracks, progress) => artistDiscography.prepareTracks(tracks, { sortType: 'analyzeCurrentView', progress }),
                    getArtistName: async (uri) => (await fetchSourceNameAndArtist(uri)).sourceName,
                    getArtistCover: getArtistImageUrl,
                    getAlbumTracks,
                    getAlbumDetails: async (uri) => {
                        const album = await getAlbumMetadata(uri);
                        return { name: album.name, ownerName: album.artists?.items?.[0]?.profile?.name || "", coverImage: album.coverArt?.sources?.[0]?.url || null };
                    },
                    convertLocalTracks: (tracks, progress) => convertLocalTracksToSpotify(tracks, progress, 'strict_remove'),
                },
                metadata: {
                    getDominantColor,
                    getReleaseDates: (tracks, progress) => processReleaseDatesConcurrently(tracks, progress, getTrackDetailsWithReleaseDate),
                    getPlayCounts: enrichTracksWithPlayCounts,
                    getAudioStats: getBatchTrackStats,
                    getArtistImages: async (id) => {
                        const res = await GraphQL.Request(GraphQL.Definitions.queryArtistOverview, {
                            uri: 'spotify:artist:' + id, locale: "en", includePrerelease: false,
                        });
                        return res.data?.artistUnion?.visuals?.avatarImage?.sources;
                    },
                    getAlbumImages: async (id) => (await getAlbumMetadata('spotify:album:' + id))?.coverArt?.sources,
                    getCachedImage: (key) => spotifyImageCache.get(key)?.data,
                    cacheImage: (key, url) => spotifyImageCache.set(key, { ts: Date.now(), data: url }),
                },
                genres: libraryGenres.analysis,
            }, (message) => { mainButton.innerText = message; });
        }
      },
      {
        type: "divider",
      },
      {
        backgroundColor: "transparent",
        color: "white",
        text: "Settings",
        isSetting: true,
        onClick: (event) => {
            event.stopPropagation();
            settingsBackup.showSettingsModal();
        }
      },
    ],
  };

  const buttonContainer = document.createElement("div");
  buttonContainer.style.position = "relative";
  buttonContainer.style.display = "inline-block";
  buttonContainer.style.width = "100px";
  const mainButton = document.createElement("button");
  mainButton.title = "BoxsMix";
  mainButton.className = "Button-sc-qlcn5g-0 Button-small-buttonTertiary-useBrowserDefaultFocusStyle";
  mainButton.innerText = "BoxsMix";
  mainButton.style.backgroundColor = buttonStyles.main.backgroundColor;
  mainButton.style.color = 'var(--boxsmix-text-color)';
  mainButton.style.borderRadius = "16px";
  mainButton.style.border = "none";
  mainButton.style.padding = "4px 10px";
  mainButton.style.fontWeight = "400";
  mainButton.style.fontSize = "14px";
  mainButton.style.height = "30px";
  mainButton.style.overflow = "hidden";
  mainButton.style.width = "auto";
  mainButton.style.minWidth = "100px";
  mainButton.style.display = "flex";
  mainButton.style.justifyContent = "center";
  mainButton.style.alignItems = "center";
  mainButton.style.alignSelf = "center";
  mainButton.style.verticalAlign = "middle";
  mainButton.style.transition = "min-width 0.2s ease, background-color 0.1s ease, color 0.1s ease";

  const tempDiv = document.createElement("div");
  tempDiv.innerHTML = BOXSMIX_ICON.trim();
  const svgElement = (tempDiv.firstElementChild as HTMLElement);
  svgElement.style.position = "relative";
  svgElement.style.marginLeft = "6px";
  mainButton.appendChild(svgElement);

  const originalFontSize = "14px";
  const originalLineHeight = "normal";
  mainButton.style.lineHeight = originalLineHeight;

  const buttonTextObserver = new MutationObserver(() => {
      if (isAdjustingStyle) return;
      isAdjustingStyle = true;

      if (mainButton.querySelector<HTMLElement>('.loader')) {
          mainButton.style.fontSize = originalFontSize;
          mainButton.style.lineHeight = originalLineHeight;
          requestAnimationFrame(() => { isAdjustingStyle = false; });
          return;
      }

      mainButton.style.fontSize = originalFontSize;
      mainButton.style.lineHeight = originalLineHeight;

      requestAnimationFrame(() => {
          if (mainButton.scrollHeight > mainButton.clientHeight) {
              mainButton.style.fontSize = "13px";
              mainButton.style.lineHeight = "1.0";
          }

          isAdjustingStyle = false;
      });
  });

  buttonTextObserver.observe(mainButton, {
      childList: true,
      characterData: true,
      subtree: true
  });

  mainButton.addEventListener("mouseenter", () => {
    mainButton.style.cursor = "pointer";
    if (!isProcessing && !isMenuOpen) {
      mainButton.style.filter = "brightness(1.5)";
    }
  });

  mainButton.addEventListener("mouseleave", () => {
    mainButton.style.cursor = "pointer";
    if (!isProcessing) {
      mainButton.style.filter = "brightness(1)";
    }
  });

  function getNativeMenuTextColor() {
    try {
      const liveBtn = document.querySelector<HTMLButtonElement>('ul[role="menu"]:not(.boxsmix-font-scope) button, .main-contextMenu-menu:not(.boxsmix-font-scope) button');
      if (liveBtn) {
        const liveColor = window.getComputedStyle(liveBtn).color;
        if (liveColor && liveColor !== 'rgba(0, 0, 0, 0)' && liveColor !== 'transparent' && liveColor !== 'rgb(179, 179, 179)') {
          return liveColor;
        }
      }

      const bodyStyles = window.getComputedStyle(document.body);
      const spiceText = bodyStyles.getPropertyValue('--spice-text').trim();
      if (spiceText) {
        const lower = spiceText.toLowerCase();
        if (lower === '#ffffff' || lower === '#fff' || lower === 'rgb(255, 255, 255)') {
          return 'rgba(255, 255, 255, 0.9)';
        }
        return spiceText;
      }

      const textBase = bodyStyles.getPropertyValue('--text-base').trim();
      if (textBase) {
        return textBase;
      }
    } catch (e) {}

    return 'rgba(255, 255, 255, 0.9)';
  }


  function getNativeTertiaryButtonColor() {
    const rgbaToSolidRgb = (colorStr) => {
      const match = colorStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!match) return colorStr;

      const a = match[4] !== undefined ? parseFloat(match[4]) : 1;
      if (a === 1) return colorStr;

      const r = parseInt(match[1], 10);
      const g = parseInt(match[2], 10);
      const b = parseInt(match[3], 10);
      const bg = 24;

      const newR = Math.round((1 - a) * bg + a * r);
      const newG = Math.round((1 - a) * bg + a * g);
      const newB = Math.round((1 - a) * bg + a * b);

      return `rgb(${newR}, ${newG}, ${newB})`;
    };

    const existingSortBtn = document.querySelector<HTMLElement>('.x-sortBox-sortDropdown');
    if (existingSortBtn) {
      let color = window.getComputedStyle(existingSortBtn).color;
      const opacity = parseFloat(window.getComputedStyle(existingSortBtn).opacity || "1");
      if (opacity < 1 && color.startsWith('rgb(')) {
           const rgbVals = color.match(/\d+/g);
           if (rgbVals && rgbVals.length >= 3) {
               color = `rgba(${rgbVals[0]}, ${rgbVals[1]}, ${rgbVals[2]}, ${opacity})`;
           }
      }
      if (color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
        return rgbaToSolidRgb(color);
      }
    }

    const existingSearchIcon = document.querySelector<HTMLElement>('.x-filterBox-expandButton');
    if (existingSearchIcon) {
      let color = window.getComputedStyle(existingSearchIcon).color;
      if (color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
        return rgbaToSolidRgb(color);
      }
    }

    const tempBtn = document.createElement('button');
    tempBtn.className = 'x-sortBox-sortDropdown';
    tempBtn.style.cssText = 'position: absolute; top: -9999px; left: -9999px; visibility: hidden; color: var(--spice-subtext, #b3b3b3);';
    document.body.appendChild(tempBtn);

    let textColor = window.getComputedStyle(tempBtn).color;
    document.body.removeChild(tempBtn);

    if (!textColor || textColor === 'rgba(0, 0, 0, 0)' || textColor === 'transparent') {
        textColor = '#b3b3b3';
    }

    return rgbaToSolidRgb(textColor);
  }

  const menuContainer = document.createElement("div");
  menuContainer.setAttribute("role", "menu");
  menuContainer.classList.add('main-contextMenu-menu', 'encore-dark-theme', 'encore-layout-themes', 'boxsmix-font-scope');
  menuContainer.style.position = "fixed";
  menuContainer.style.display = "none";
  menuContainer.style.flexDirection = "column";
  menuContainer.style.zIndex = "2000";
  menuContainer.style.padding = "4px 4px";
  menuContainer.style.transform = "translateX(-50%)";
  menuContainer.style.borderRadius = "4px";
  menuContainer.style.boxShadow = "0 16px 24px rgba(var(--spice-rgb-shadow), .3), 0 6px 8px rgba(var(--spice-rgb-shadow), .2)";
  menuContainer.style.backdropFilter = "blur(8px)";
  applyNativeMenuStyles(menuContainer);

  const parseAndResizeIcon = (svgString) => {
    const tempDiv = document.createElement("div");
    tempDiv.innerHTML = svgString.trim();
    const icon = tempDiv.firstElementChild;
    if (icon && icon.tagName.toLowerCase() === 'svg') {
      const w = icon.getAttribute('width');
      const h = icon.getAttribute('height');
      if (w) icon.setAttribute('width', `${parseFloat(w) - 1}${w.includes('px') ? 'px' : ''}`);
      if (h) icon.setAttribute('height', `${parseFloat(h) - 1}${h.includes('px') ? 'px' : ''}`);
    }
    return icon;
  };

  const menuButtons = buttonStyles.menuItems.map((style) => {
    if (style.type === "divider") {
      const divider = document.createElement("hr");
      divider.style.cssText = `
        width: 100%;
        border: none;
        height: 1px;
        background-color: rgba(255, 255, 255, 0.1);
        margin: 0 auto;
      `;
      return divider;
    }

    if (style.type === "parent") {
      const parentButton = document.createElement("button");
      parentButton.style.backgroundColor = "transparent";
      parentButton.style.color = '#ffffffe6';
      parentButton.style.border = "none";
      parentButton.style.borderRadius = "2px";
      parentButton.style.margin = "0";
      parentButton.style.padding = "4px 10px 4px 8px";
      parentButton.style.fontWeight = "400";
      parentButton.style.fontSize = "0.875rem";
      parentButton.style.height = "39px";
      parentButton.style.width = "auto";
      parentButton.style.minWidth = "183px";
      parentButton.style.whiteSpace = "nowrap";
      parentButton.style.textAlign = "center";
      parentButton.style.opacity = "0";
      parentButton.style.transform = "translateY(-10px)";
      parentButton.style.position = "relative";
      parentButton.style.display = "flex";
      parentButton.style.alignItems = "center";
      parentButton.style.justifyContent = "space-between";
      parentButton.dataset.isParent = 'true';
      parentButton.dataset.sortType = style.sortType;

      const leftContainer = document.createElement("div");
      leftContainer.style.display = "flex";
      leftContainer.style.alignItems = "center";
      leftContainer.style.gap = "10px";

      let iconSvgString;
      if (style.text === "Quick Filters") {
        iconSvgString = quickFiltersIconSvg;
      } else if (style.text === "Advanced Filters") {
        iconSvgString = genreFilterIconSvg;
      } else {
        iconSvgString = sortIconSvg;
      }

      const icon = parseAndResizeIcon(iconSvgString);
      if (icon) leftContainer.appendChild(icon);

      const buttonTextSpan = document.createElement("span");
      buttonTextSpan.innerText = style.text;
      leftContainer.appendChild(buttonTextSpan);
      parentButton.appendChild(leftContainer);

      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("width", "16px");
      svg.setAttribute("height", "16px");
      svg.style.fill = 'var(--boxsmix-icon-color)';
      svg.style.transform = "translateX(2px)";

      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M6 14l6-6-6-6v12z");

      svg.appendChild(path);
      parentButton.appendChild(svg);

      parentButton.addEventListener("mouseenter", () => {
        if (!parentButton.disabled) {
          if (activeSubMenuParent && activeSubMenuParent !== parentButton) {
            hideSubMenuRecursive(activeSubMenuParent);
          }
          parentButton.style.backgroundColor = "rgba(var(--spice-rgb-selected-row), 0.1)";
          activeSubMenuParent = parentButton;
          showSubMenu(parentButton);
        }
      });

      parentButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        return false;
      });

      return parentButton;
    } else {
      const button = document.createElement("button");
      button.style.backgroundColor = "transparent";
      button.style.color = '#ffffffe6';
      button.style.border = "none";
      button.style.borderRadius = "2px";
      button.style.margin = "0";
      button.style.padding = "4px 10px 4px 8px";
      button.style.fontWeight = "400";
      button.style.fontSize = "0.875rem";
      button.style.height = "39px";
      button.style.width = "auto";
      button.style.minWidth = "183px";
      button.style.whiteSpace = "nowrap";
      button.style.textAlign = "left";
      button.style.opacity = "0";
      button.style.transform = "translateY(-10px)";
      button.style.position = "relative";
      button.style.display = "flex";
      button.style.alignItems = "center";
      button.style.justifyContent = "flex-start";
      button.style.gap = "10px";

      button.addEventListener("mouseenter", () => {
        button.style.backgroundColor = "rgba(var(--spice-rgb-selected-row), 0.1)";
        if (activeSubMenuParent) {
          hideSubMenuRecursive(activeSubMenuParent);
          activeSubMenuParent = null;
        }
      });

      button.addEventListener("mouseleave", () => {
        if (!button.disabled) {
          button.style.backgroundColor = "transparent";
        }
      });

      let iconSvgString;
      if (style.text === "Create Playlist") {
        iconSvgString = createPlaylistIconSvg;
      } else if (style.text === "Dynamic Playlists") {
        iconSvgString = dynamicPlaylistIconSvg;
      } else if (style.text === "Genre Filter") {
        iconSvgString = genreFilterIconSvg;
      } else if (style.text === "Custom Filter") {
        iconSvgString = customFilterIconSvg;
      } else if (style.text === "Shuffle") {
        iconSvgString = shuffleIconSvg;
      } else if (style.text === "Convert to Spotify") {
        iconSvgString = convertToSpotifyIconSvg;
      } else if (style.sortType === "analyzeCurrentView") {
        iconSvgString = analyzeIconSvg;
      } else if (style.isSetting) {
        iconSvgString = settingsIconSvg;
      } else {
        iconSvgString = sortIconSvg;
      }

      const icon = parseAndResizeIcon(iconSvgString);
      if (icon) button.appendChild(icon);

      const buttonTextSpan = document.createElement("span");
      buttonTextSpan.innerText = style.text;
      button.appendChild(buttonTextSpan);

      if (style.hasInnerPlayButton) {
        const innerPlayButton = createInnerPlayButton();
        button.appendChild(innerPlayButton);
      }

      if (style.hasSettingsButton) {
        const innerSettingsButton = createInnerSettingsButton(style.onSettingsClick, button);
        button.appendChild(innerSettingsButton);
      }

      button.addEventListener("click", async (event) => {
        event.stopPropagation();
        if (style.isSetting) {
            button.style.backgroundColor = "transparent";
        }
        if (style.onClick) {
          await style.onClick(event);
        } else {
          menuButtons.forEach((btn) => {
              if (btn.tagName.toLowerCase() === "button" && !(btn as HTMLButtonElement).disabled) {
                  btn.style.backgroundColor = "transparent";
              }
          });
          await handleSortAndCreatePlaylist(style.sortType);
        }
        closeAllMenus();
      });

      return button;
    }
  });

  menuButtons.forEach(button => menuContainer.appendChild(button));

  function toggleMenu() {
    isMenuOpen = !isMenuOpen;
    if (isMenuOpen) {
      if (!areSubMenusCreated) {
        const processMenuItems = (buttons, itemConfigs) => {
            buttons.forEach(button => {
                const sortType = button.dataset.sortType;
                if (sortType) {
                    const style = itemConfigs.find(item => item.sortType === sortType);
                    if (style && style.type === 'parent' && style.children) {
                        let width = '155px';
                        if (style.sortType === 'quickFiltersParent') width = '170px';
                        else if (style.sortType === 'albumTypeFiltersParent') width = '185px';

                        const subMenu = createSubMenu(style.children, width);
                        document.body.appendChild(subMenu);
                        button._submenu = subMenu;

                        const subMenuParentButtons = Array.from(subMenu.querySelectorAll<HTMLButtonElement>('button[data-is-parent]'));
                        processMenuItems(subMenuParentButtons, style.children);
                    }
                }
            });
        };
        processMenuItems(menuButtons, buttonStyles.menuItems);
        areSubMenusCreated = true;
      }

      applyNativeMenuStyles(menuContainer);
      document.querySelectorAll<HTMLElement>('.submenu').forEach(sm => applyNativeMenuStyles(sm, menuContainer));

      const isLocalPage = isLocalFilesPage(getCurrentUri());
      const currentUriForAnalysis = getCurrentUri();

      menuButtons.forEach((button, index) => {
          const style = buttonStyles.menuItems[index];
          let shouldShow;

          if (isLocalPage) {
              shouldShow = true;
          } else {
              shouldShow = style.sortType !== 'convertToSpotify';
          }

          if (style.sortType === 'playlistMixTools') {
              shouldShow = !!(playlistToolsMenu && currentUriForAnalysis && URI.isPlaylistV1OrV2(currentUriForAnalysis));
          }

          button.style.display = shouldShow ? (style.type === 'divider' ? 'block' : 'flex') : 'none';

          if (style.sortType === 'analyzeCurrentView') {
              const span = button.querySelector('span');
              const isPlaylist = currentUriForAnalysis && (URI.isPlaylistV1OrV2(currentUriForAnalysis) || isLikedSongsPage(currentUriForAnalysis) || isLocalFilesPage(currentUriForAnalysis));
              const isArtist = currentUriForAnalysis && URI.isArtist(currentUriForAnalysis);
              const isAlbum = currentUriForAnalysis && URI.isAlbum(currentUriForAnalysis);

              let targetText = "Analyze Current View";
              if (isPlaylist) targetText = "Analyze Playlist";
              else if (isArtist) targetText = "Analyze Artist";
              else if (isAlbum) targetText = "Analyze Album";

              if (span) {
                  span.innerText = targetText;
              } else {
                  button.innerText = targetText;
              }

              if (isPlaylist || isArtist || isAlbum) {
                  button.style.opacity = "1";
                  button.style.pointerEvents = "auto";
              } else {
                  button.style.opacity = "0.4";
                  button.style.pointerEvents = "none";
              }
          }

          if (style.type === 'parent' && button._submenu) {
              const subMenuItems = Array.from((button._submenu.children as HTMLCollectionOf<HTMLElement>));
              const subItemConfigs = style.children;

              subMenuItems.forEach((subItem, subIndex) => {
                  const subStyle = subItemConfigs[subIndex];
                  let shouldShowSub = true;

                  subItem.style.display = shouldShowSub ? (subStyle && subStyle.type === 'divider' ? 'block' : 'flex') : 'none';
              });
          }
      });

      applyCurrentThemeColors();
      const buttonRect = mainButton.getBoundingClientRect();
      const { bottom: headerBottom } = getHeaderInfo();

      if (buttonRect.bottom <= headerBottom) {
        isMenuOpen = false;
        return;
      }

      menuContainer.style.top = '0px';
      menuContainer.style.left = '0px';
      menuContainer.style.transform = 'none';
      menuContainer.style.display = 'flex';
      document.body.appendChild(menuContainer);

      checkAndUpdateMenuPosition();

      menuButtons.forEach((button) => {
        button.style.opacity = "1";
        button.style.transform = "translateY(0)";
      });

      menuPositionObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class']
      });

      if (window.mainMenuAbortController) window.mainMenuAbortController.abort();
      window.mainMenuAbortController = new AbortController();
      const signal = window.mainMenuAbortController.signal;

      const isTargetInsideMenu = (target) => !!(target && (mainButton.contains(target) || menuContainer.contains(target) || target.closest('.submenu')));
      const handleOutsideInteraction = (event) => {
        if (isMenuOpen && !isTargetInsideMenu(event.target)) {
          closeAllMenus();
        }
      };

      document.addEventListener("pointerdown", handleOutsideInteraction, { signal });
      document.addEventListener("contextmenu", handleOutsideInteraction, { signal });
      document.addEventListener("click", handleOutsideInteraction, { signal });
      document.addEventListener("keydown", (event) => {
        if (isMenuOpen && event.key === "Escape") {
          closeAllMenus();
          mainButton.focus();
        }
      }, { signal });

      window.addEventListener('blur', closeAllMenus, { signal });
      window.addEventListener('resize', closeAllMenus, { signal });
      window.addEventListener('wheel', preventScroll, { passive: false, signal });
      window.addEventListener('touchmove', preventScroll, { passive: false, signal });

    } else {
      closeAllMenus();
    }
  }

  function closeAllMenus() {
    isMenuOpen = false;
    menuContainer.style.display = "none";
    if (menuContainer.parentElement === document.body) {
      document.body.removeChild(menuContainer);
    }

    if (activeSubMenuParent) {
      activeSubMenuParent.style.backgroundColor = "transparent";
      activeSubMenuParent = null;
    }
    hideAllSubMenus();
    removeAllMenuTooltips();
    resetSubMenuHoverStates(menuContainer);
    likeButton.closeOverlays();

    mainButton.style.filter = "brightness(1)";

    menuPositionObserver.disconnect();

    if (window.mainMenuAbortController) {
      window.mainMenuAbortController.abort();
      window.mainMenuAbortController = null;
    }

    extraColumns.closeSelector();
  }

  function hideSubMenuRecursive(parentBtn) {
    if (parentBtn._submenu) {
        const wasVisible = parentBtn._submenu.style.display !== 'none';
        parentBtn._submenu.style.display = 'none';
        if (wasVisible) {
            removeAllMenuTooltips();
            resetSubMenuHoverStates(parentBtn._submenu);
        }
        if (parentBtn._submenu._activeSubMenuParent) {
            hideSubMenuRecursive(parentBtn._submenu._activeSubMenuParent);
            parentBtn._submenu._activeSubMenuParent = null;
        }
    }
    parentBtn.style.backgroundColor = "transparent";
  }

  function preventScroll(e) {
    if (e.target.closest('.main-contextMenu-menu') || e.target.closest(`#${COLUMN_SELECTOR_ID}`)) {
        return;
    }
    e.preventDefault();
  }

  function hideAllSubMenus() {
    removeAllMenuTooltips();
    document.querySelectorAll<HTMLElement>('.submenu').forEach(sm => {
      sm.style.display = 'none';
      resetSubMenuHoverStates(sm);
      if (sm._activeSubMenuParent) {
        sm._activeSubMenuParent.style.backgroundColor = 'transparent';
        sm._activeSubMenuParent = null;
      }
    });
  }

  function createSubMenu(items, width = "155px") {
    const subMenu = document.createElement("div");
    subMenu.classList.add("submenu", "main-contextMenu-menu", "encore-dark-theme", "encore-layout-themes", "boxsmix-font-scope");
    subMenu.setAttribute("role", "menu");
    subMenu.style.position = "fixed";
    subMenu.style.display = "none";
    subMenu.style.flexDirection = "column";
    subMenu.style.zIndex = "2001";
    subMenu.style.padding = "4px";
    subMenu.style.borderRadius = "4px";
    subMenu.style.boxShadow = "0 16px 24px rgba(var(--spice-rgb-shadow), .3), 0 6px 8px rgba(var(--spice-rgb-shadow), .2)";
    subMenu.style.backdropFilter = "blur(8px)";
    applyNativeMenuStyles(subMenu, menuContainer);

    subMenu._activeSubMenuParent = null;

    items.forEach((item) => {
      if (item.type === "divider") {
        const divider = document.createElement("hr");
        divider.style.cssText = `
          width: 100%;
          border: none;
          height: 1px;
          background-color: rgba(255, 255, 255, 0.1);
          margin: 0;
        `;
        subMenu.appendChild(divider);
        return;
      }

      if (item.type === "title") {
        const titleElement = document.createElement("div");
        titleElement.innerText = item.text;
        titleElement.style.cssText = `
          color: #878787;
          font-size: 0.600rem;
          font-weight: 700;
          letter-spacing: .08em;
          line-height: 16px;
          text-transform: uppercase;
          padding: 8px 12px 4px;
          pointer-events: none;
          margin-left: -2px;
        `;
        subMenu.appendChild(titleElement);
        return;
      }

      if (item.type === "parent") {
        const parentButton = document.createElement("button");
        parentButton.style.cssText = `
          background-color: transparent;
          color: #ffffffe6;
          border: none;
          border-radius: 2px;
          margin: 0;
          padding: 0 10px;
          font-weight: 400;
          font-size: 0.875rem;
          height: 32px;
          width: auto;
          min-width: ${width};
          white-space: nowrap;
          text-align: left;
          position: relative;
          display: flex;
          align-items: center;
          justify-content: space-between;
        `;
        parentButton.dataset.isParent = 'true';
        parentButton.dataset.sortType = item.sortType;

        const buttonTextSpan = document.createElement("span");
        buttonTextSpan.innerText = item.text;
        parentButton.appendChild(buttonTextSpan);

        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 16 16");
        svg.setAttribute("width", "16px");
        svg.setAttribute("height", "16px");
        svg.style.fill = 'var(--boxsmix-icon-color)';
        svg.style.transform = "translateX(2px)";

        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", "M6 14l6-6-6-6v12z");

        svg.appendChild(path);
        parentButton.appendChild(svg);

        parentButton.addEventListener("mouseenter", () => {
          if (!parentButton.disabled) {
            if (subMenu._activeSubMenuParent && subMenu._activeSubMenuParent !== parentButton) {
              hideSubMenuRecursive(subMenu._activeSubMenuParent);
            }
            parentButton.style.backgroundColor = "rgba(var(--spice-rgb-selected-row), 0.1)";
            subMenu._activeSubMenuParent = parentButton;
            showSubMenu(parentButton);
          }
        });

        parentButton.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          return false;
        });

        subMenu.appendChild(parentButton);
        return;
      }

      const button = document.createElement("button");
      button.style.backgroundColor = item.backgroundColor;
      button.style.color = '#ffffffe6';
      button.style.border = "none";
      button.style.borderRadius = "2px";
      button.style.margin = "0";
      button.style.padding = "0 10px";
      button.style.fontWeight = "400";
      button.style.fontSize = "0.875rem";
      button.style.height = "32px";
      button.style.width = "auto";
      button.style.minWidth = width;
      button.style.whiteSpace = "nowrap";
      button.style.textAlign = "center";
      button.style.position = "relative";
      button.style.display = "flex";
      button.style.alignItems = "center";
      button.style.justifyContent = "space-between";
      button.innerText = item.text;

      button.addEventListener("mouseenter", () => {
        if (!button.disabled) {
          button.style.backgroundColor = "rgba(var(--spice-rgb-selected-row), 0.1)";
          if (subMenu._activeSubMenuParent) {
            hideSubMenuRecursive(subMenu._activeSubMenuParent);
            subMenu._activeSubMenuParent = null;
          }
        }
      });

      button.addEventListener("mouseleave", () => {
        button.style.backgroundColor = item.backgroundColor;
      });

      if (item.hasInnerButton) {
        const isGrouping = GROUPING_SORT_TYPES.has(item.sortType);
        const svg = isGrouping
            ? getGroupingIconSvg(sortOrderState[item.sortType])
            : getSortArrowSvg(sortOrderState[item.sortType]);

        const innerButton = createInnerButton(item.sortType, button, svg);
        button.appendChild(innerButton);
      }

      if (item.hasSettingsButton) {
        const innerSettingsButton = createInnerSettingsButton(item.onSettingsClick, button);
        button.appendChild(innerSettingsButton);
      }

      button.addEventListener("click", async (event) => {
        event.stopPropagation();
        if (item.onClick) {
          await item.onClick(event);
        } else {
          await handleSortAndCreatePlaylist(item.sortType);
        }
        closeAllMenus();
      });

      button.dataset.action = item.sortType;
      subMenu.appendChild(button);
    });

    return subMenu;
  }

  function showSubMenu(parentButton) {
    const parentMenu = parentButton.parentElement;
    if (parentMenu) {
        parentMenu.querySelectorAll('button[data-is-parent]').forEach(siblingParent => {
            if (siblingParent !== parentButton) {
                hideSubMenuRecursive(siblingParent);
            }
        });
    }

    const subMenu = parentButton._submenu;
    if (!subMenu) return;

    subMenu.querySelectorAll('button[data-sp-inner-btn]').forEach(btn => btn._syncFromState?.());
    const sourceMenu = parentButton.closest('.main-contextMenu-menu') || menuContainer;
    applyNativeMenuStyles(subMenu, sourceMenu);

    const dpr = window.devicePixelRatio || 1;
    const wasHidden = subMenu.style.display !== 'flex';
    if (wasHidden) {
        subMenu.style.visibility = 'hidden';
        subMenu.style.width = '';
        subMenu.style.display = 'flex';
    } else if (subMenu._snappedDpr !== dpr) {
        subMenu.style.width = '';
    }

    if (wasHidden || subMenu._snappedDpr !== dpr) {
        const snappedWidth = Math.ceil(subMenu.getBoundingClientRect().width * dpr) / dpr;
        subMenu.style.width = `${snappedWidth}px`;
        subMenu._snappedDpr = dpr;
    }

    const subMenuRect = subMenu.getBoundingClientRect();
    const subMenuHeight = subMenuRect.height;
    const subMenuWidth = subMenuRect.width;

    const parentRect = parentButton.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    const margin = 8;

    let finalTop;
    let finalLeft;

    const spaceRight = viewportWidth - parentRect.right;
    const spaceLeft = parentRect.left;

    if (spaceRight >= subMenuWidth + margin) {
        finalLeft = parentRect.right;
    } else if (spaceLeft >= subMenuWidth + margin) {
        finalLeft = parentRect.left - subMenuWidth;
    } else {
        finalLeft = (spaceRight > spaceLeft)
            ? viewportWidth - subMenuWidth - margin
            : margin;
    }
    const topAlignedTop = parentRect.top;
    if ((topAlignedTop + subMenuHeight) <= (viewportHeight - margin)) {
        finalTop = topAlignedTop;
    } else {
        const centerAlignedTop = parentRect.top + (parentRect.height / 2) - (subMenuHeight / 2);
        if (centerAlignedTop >= margin && (centerAlignedTop + subMenuHeight) <= (viewportHeight - margin)) {
            finalTop = centerAlignedTop;
        } else {
            finalTop = parentRect.bottom - subMenuHeight;
        }
    }

    finalTop = Math.max(margin, Math.min(finalTop, viewportHeight - subMenuHeight - margin));

    const snappedLeftVal = Math.round(finalLeft * dpr) / dpr;
    const snappedTopVal = Math.round(finalTop * dpr) / dpr;
    if (Math.abs((parseFloat(subMenu.style.left) || 0) - snappedLeftVal) > 0.01 || !subMenu.style.left) {
        subMenu.style.left = `${snappedLeftVal}px`;
    }
    if (Math.abs((parseFloat(subMenu.style.top) || 0) - snappedTopVal) > 0.01 || !subMenu.style.top) {
        subMenu.style.top = `${snappedTopVal}px`;
    }
    if (subMenu.style.visibility !== 'visible') subMenu.style.visibility = 'visible';
  }

  let setButtonProcessing = (processing) => {
    isProcessing = processing;
    if (processing) {
      mainButton.style.cursor = "default";
      mainButton.style.backgroundColor = buttonStyles.main.disabledBackgroundColor;
      mainButton.style.color = buttonStyles.main.disabledColor;
      svgElement.style.fill = buttonStyles.main.disabledColor;
      menuButtons.forEach((button) => ((button as HTMLButtonElement).disabled = true));
    } else {
      mainButton.style.cursor = "pointer";
      const nativeColor = getNativeTertiaryButtonColor();
      mainButton.style.backgroundColor = buttonStyles.main.backgroundColor;
      mainButton.style.color = nativeColor;
      svgElement.style.fill = nativeColor;
      menuButtons.forEach((button) => ((button as HTMLButtonElement).disabled = false));
    }
  };

  const container = document.createElement("div");
  document.body.appendChild(container);

  mainButton.addEventListener("click", async (event) => {
    event.stopPropagation();
    playlistToolsMenu?.close();
    if (isProcessing) {
      const confirmed = await showConfirmationModal({
        title: "Stop and Reload Spotify?",
        description: "This will stop the current BoxsMix operation and reload Spotify. Unsaved changes may be lost.",
        confirmText: "Confirm",
        cancelText: "Cancel",
      });

      if (confirmed === 'confirm') {
        closeAllMenus();
        mainButton.style.backgroundColor = buttonStyles.main.backgroundColor;
        mainButton.innerText = "Stopping...";
        setButtonProcessing(false);
        location.reload();
      }
      return;
    }

    if (!isMenuOpen) {
      mainButton.style.filter = "brightness(1)";
      toggleMenu();
    } else {
      closeAllMenus();
    }
  });

  function getHeaderInfo() {
    const header = document.querySelector<HTMLElement>('[data-testid="topbar"]');
    if (!header) return { height: 0, bottom: 0 };
    const headerRect = header.getBoundingClientRect();
    return {
        height: headerRect.height,
        bottom: headerRect.bottom
    };
  }

  function checkAndUpdateMenuPosition() {
    if (!isMenuOpen) return;

    const buttonRect = mainButton.getBoundingClientRect();
    if (buttonRect.width === 0 && buttonRect.height === 0) return;

    const { bottom: headerBottom } = getHeaderInfo();
    const menuHeight = menuContainer.offsetHeight;
    const menuWidth = menuContainer.offsetWidth;

    if (buttonRect.bottom <= headerBottom) {
        closeAllMenus();
        return;
    }

    const spaceBelow = window.innerHeight - buttonRect.bottom;
    const usableSpaceAbove = buttonRect.top - headerBottom;

    let topPosition;
    let leftPosition;

    if (spaceBelow >= menuHeight + 8) {
        topPosition = buttonRect.bottom + 8;
        leftPosition = buttonRect.right - menuWidth;
    }
    else if (usableSpaceAbove >= menuHeight + 8) {
        topPosition = buttonRect.top - menuHeight - 8;
        leftPosition = buttonRect.right - menuWidth;
    }
    else {
        topPosition = Math.max(headerBottom + 8, (window.innerHeight - menuHeight) / 2);
        leftPosition = Math.max(8, buttonRect.left - menuWidth - 8);

        if (leftPosition + menuWidth < 20 || topPosition + menuHeight > window.innerHeight) {
            closeAllMenus();
            return;
        }
    }

    menuContainer.style.top = `${topPosition}px`;
    menuContainer.style.left = `${leftPosition}px`;
    menuContainer.style.transform = "none";

    if (activeSubMenuParent) {
        showSubMenu(activeSubMenuParent);
    }
  }

  window.addEventListener("scroll", checkAndUpdateMenuPosition, true);
  window.addEventListener("resize", checkAndUpdateMenuPosition);
  const menuPositionObserver = new MutationObserver((mutations) => {
    const isInternalOnly = mutations.every(m => {
      if (m.type === "attributes") {
        return m.target?.nodeType === 1 && !!((m.target as HTMLElement).closest?.('.boxsmix-font-scope') || (m.target as HTMLElement).classList.contains('boxsmix-custom-tooltip'));
      }
      if (m.type === "childList") {
        const nodes = [...m.addedNodes, ...m.removedNodes];
        return nodes.length > 0 && nodes.every(n => n.nodeType === 1 && ((n as HTMLElement).classList.contains("boxsmix-custom-tooltip") || (n as HTMLElement).classList.contains("boxsmix-font-scope")));
      }
      return false;
    });
    if (!isInternalOnly) checkAndUpdateMenuPosition();
  });

  async function unlikeTracksFromLibrary(trackUris, updateProgress: (progress: string) => void = () => {}, batchSize = 100) {
    if (!Spicetify.Platform?.LibraryAPI?.remove) {
      throw new Error("LibraryAPI.remove is not available in this Spicetify version.");
    }
    const validUris = [...new Set<ClientData>(trackUris.filter(u => typeof u === "string" && u.startsWith("spotify:track:"))) ];
    if (validUris.length === 0) return { unlikedCount: 0, failedCount: 0 };

    let unlikedCount = 0;
    let failedCount = 0;
    const MAX_RETRIES = 3;
    const DELAY_BETWEEN_BATCHES_MS = 50;

    for (let i = 0; i < validUris.length; i += batchSize) {
      const batch = validUris.slice(i, i + batchSize);
      let success = false;
      let attempt = 0;
      let delayMs = 400;

      while (!success && attempt < MAX_RETRIES) {
        try {
          await Spicetify.Platform.LibraryAPI.remove({ uris: batch });
          success = true;
        } catch (err) {
          attempt++;
          if (attempt >= MAX_RETRIES) {
            console.warn(`[BoxsMix] Failed to unlike batch of ${batch.length} tracks:`, err);
            failedCount += batch.length;
            break;
          }
          await wait(delayMs);
          delayMs *= 2;
        }
      }

      if (success) {
        unlikedCount += batch.length;
        likeButton.library.recordChanges(batch.map(uri => ({ uri })), false);
      }

      const pct = Math.floor(((i + batch.length) / validUris.length) * 100);
      updateProgress(`Unliking ${Math.min(100, pct)}%`);

      if (i + batchSize < validUris.length) {
        await wait(DELAY_BETWEEN_BATCHES_MS);
      }
    }

    return { unlikedCount, failedCount };
  }

  function isDefaultMosaicCover(url) {
    if (!url) return false;
    return url.startsWith("spotify:mosaic:") || url.includes("mosaic.scdn.co") || url.includes("ab67616d");
  }

  function shouldShowShufflePlayOption(uris) {
    if (uris.length !== 1) {
        return false;
    }
    const uri = Spicetify.URI.fromString(uris[0]);
    switch (uri.type) {
        case Spicetify.URI.Type.PLAYLIST:
        case Spicetify.URI.Type.PLAYLIST_V2:
        case Spicetify.URI.Type.ALBUM:
        case Spicetify.URI.Type.ARTIST:
        case Spicetify.URI.Type.COLLECTION:
            return true;
    }
    return false;
  }

  function updateShuffleContextMenu() {
      shuffleContextMenuItem = toggleContextMenuItem(
          preferences.showShuffleContextMenu,
          shuffleContextMenuItem,
          "Shuffle & Play",
          async (uris) => {
              startProcessing();
              try {
                  await executeShuffleAndPlay(uris[0]);
              } catch (error) {
                  console.error("Error from context menu shuffle:", error);
                  showNotification(error.message, true);
              } finally {
                  resetButtons();
              }
          },
          shouldShowShufflePlayOption,
          "shuffle",
          shuffleIconSvg
      );
  }


  const KEY_TO_CAMELOT_MAP = {
    "B": "1B", "F♯/G♭": "2B", "C♯/D♭": "3B", "G♯/A♭": "4B", "D♯/E♭": "5B",
    "A♯/B♭": "6B", "F": "7B", "C": "8B", "G": "9B", "D": "10B", "A": "11B", "E": "12B",
    "G♯/A♭m": "1A", "D♯/E♭m": "2A", "A♯/B♭m": "3A", "Fm": "4A", "Cm": "5A",
    "Gm": "6A", "Dm": "7A", "Am": "8A", "Em": "9A", "Bm": "10A", "F♯/G♭m": "11A", "C♯/D♭m": "12A"
  };

  function getCamelotKey(features) {
      if (!features) return null;
      let camelotKey = features.camelot;
      if (!camelotKey && (features.key_raw !== undefined && features.key_raw !== -1 && features.mode !== undefined)) {
          const pitchClasses = ["C", "C♯/D♭", "D", "D♯/E♭", "E", "F", "F♯/G♭", "G", "G♯/A♭", "A", "A♯/B♭", "B"];
          const keyName = pitchClasses[features.key_raw];
          const modeSuffix = features.mode === 0 ? 'm' : '';
          camelotKey = KEY_TO_CAMELOT_MAP[keyName + modeSuffix] || KEY_TO_CAMELOT_MAP[keyName] || null;
      }
      return camelotKey;
  }

  function getCamelotSortValue(features) {
      const camelot = getCamelotKey(features);
      if (!camelot) return null;
      const num = parseInt(camelot, 10);
      if (isNaN(num)) return null;
      const isB = camelot.slice(-1).toUpperCase() === 'B';
      return num * 2 + (isB ? 1 : 0);
  }

  function startProcessing(buttonText = null) {
      menuButtons.forEach((btn) => {
          if (btn.tagName.toLowerCase() === 'button') {
              btn.style.backgroundColor = "transparent";
          }
      });
      setButtonProcessing(true);
      if (buttonText) {
          mainButton.innerText = buttonText;
      } else {
          mainButton.innerHTML = '<div class="loader"></div>';
      }
      closeAllMenus();
  }

  function shuffleArray(array) {
    if (array.length < 10) {
      return simpleShuffle(array);
    } else {
      return complexShuffle(array);
    }
  }

  function simpleShuffle(array) {
    const shuffled = [...array];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  function complexShuffle(array) {
    let shuffled = [...array];

    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const mid = Math.floor(shuffled.length / 2);
    const firstHalf = shuffled.slice(0, mid);
    const secondHalf = shuffled.slice(mid);

    shuffled = [];
    while (firstHalf.length || secondHalf.length) {
        if (Math.random() < 0.5 && firstHalf.length) {
            shuffled.push(firstHalf.pop());
        } else if (secondHalf.length) {
            shuffled.push(secondHalf.pop());
        } else if (firstHalf.length) {
            shuffled.push(firstHalf.pop());
        }
    }
    const chunkSize = Math.floor(Math.random() * 5) + 3;
    for (let i = 0; i < shuffled.length; i += chunkSize) {
        const chunk = shuffled.slice(i, i + chunkSize);
        const rotateBy = Math.floor(Math.random() * chunk.length);
        const rotatedChunk = [
            ...chunk.slice(rotateBy),
            ...chunk.slice(0, rotateBy)
        ];
        shuffled.splice(i, chunk.length, ...rotatedChunk);
    }
    const breakUpClusters = (arr) => {
        for (let i = 0; i < arr.length - 2; i++) {
            if (arr[i].artists?.[0]?.uri === arr[i + 1].artists?.[0]?.uri &&
                arr[i].artists?.[0]?.uri === arr[i + 2].artists?.[0]?.uri) {
                const moveIdx = i + 1;
                const trackToMove = arr[moveIdx];
                const minDistance = 5;
                let newPosition;
                do {
                    newPosition = Math.floor(Math.random() * arr.length);
                } while (Math.abs(newPosition - moveIdx) < minDistance);

                arr.splice(moveIdx, 1);
                arr.splice(newPosition, 0, trackToMove);
                i++;
            }
        }
        return arr;
    };

    return breakUpClusters(shuffled);
  }


  function resetButtons() {
    setButtonProcessing(false);
    mainButton.innerText = "BoxsMix";
    mainButton.appendChild(svgElement);
    applyCurrentThemeColors();
    mainButton.style.filter = "brightness(1)";
  }

  function insertButton() {
    const currentUri = getCurrentUri();
    if (!currentUri) {
      if (mainButton.parentElement) mainButton.remove();
      return;
    }

    const mainView = document.querySelector("main") || document.querySelector(".main-view-container");
    if (!mainView) {
      if (mainButton.parentElement) mainButton.remove();
      return;
    }

    if (mainButton.parentElement && !mainView.contains(mainButton.parentElement)) {
      mainButton.remove();
    }

    let inserted = false;

    if (URI.isPlaylistV1OrV2(currentUri) || isLikedSongsPage(currentUri) || isLocalFilesPage(currentUri)) {
      const legacyContainer = mainView.querySelector<HTMLElement>(".playlist-playlist-searchBoxContainer, .playlist-playlist-searchBoxContainerFlexCenter");
      if (legacyContainer) {
        if (!legacyContainer.contains(mainButton)) {
          mainButton.style.marginLeft = "";
          mainButton.style.marginRight = "";
          legacyContainer.firstChild ? legacyContainer.insertBefore(mainButton, legacyContainer.firstChild) : legacyContainer.appendChild(mainButton);
        }
        return;
      }

      const actionBar = mainView.querySelector<HTMLElement>('[data-testid="action-bar-row"]') || mainView.querySelector<HTMLElement>('[data-testid="action-bar"]');
      if (actionBar) {
        const searchBox = actionBar.querySelector<HTMLElement>('[role="search"], button[aria-label*="Search in playlist" i], [data-testid="search-input"], .x-filterBox-expandButton');
        const rawSortBtn = actionBar.querySelector<HTMLElement>('[role="combobox"], .x-sortBox-sortDropdown, [data-sortbox-label="true"]');
        const sortBtn = rawSortBtn ? (rawSortBtn.closest<HTMLElement>('button, [role="combobox"]') || rawSortBtn) : null;

        const searchTarget = searchBox ? (searchBox.closest<HTMLElement>('[role="search"]') || searchBox) : null;
        const target = searchTarget || sortBtn;

        if (target && target.parentElement) {
          if (!target.parentElement.contains(mainButton) || mainButton.nextElementSibling !== target) {
            mainButton.style.marginLeft = "";
            mainButton.style.marginRight = "";
            mainButton.style.alignSelf = "center";
            target.parentElement.insertBefore(mainButton, target);
          }
          inserted = true;
          return;
        }
      }

      if (isLocalFilesPage(currentUri)) {
        const legacyBar = mainView.querySelector<HTMLElement>(".main-actionBar-ActionBarRow");
        if (legacyBar) {
          const controlsContainer = legacyBar.querySelector<HTMLElement>("div:last-child");
          if (controlsContainer && !controlsContainer.contains(mainButton)) {
            mainButton.style.marginLeft = "";
            mainButton.style.marginRight = "8px";
            controlsContainer.firstChild ? controlsContainer.insertBefore(mainButton, controlsContainer.firstChild) : controlsContainer.appendChild(mainButton);
            return;
          }
        }
      }

      if (actionBar) {
        if (!actionBar.contains(mainButton)) {
          mainButton.style.marginLeft = "auto";
          mainButton.style.marginRight = "16px";
          actionBar.appendChild(mainButton);
        }
        inserted = true;
        return;
      }
    } else if (URI.isArtist(currentUri)) {
      const legacyBar = mainView.querySelector<HTMLElement>(".main-actionBar-ActionBarRow");
      if (legacyBar) {
        if (!legacyBar.contains(mainButton)) {
          mainButton.style.marginLeft = "auto";
          mainButton.style.marginRight = "31px";
          legacyBar.appendChild(mainButton);
        }
        return;
      }

      const actionBar = mainView.querySelector<HTMLElement>('[data-testid="action-bar-row"]') || mainView.querySelector<HTMLElement>('[data-testid="action-bar"]');
      if (actionBar) {
        if (!actionBar.contains(mainButton)) {
          mainButton.style.marginLeft = "auto";
          mainButton.style.marginRight = "16px";
          actionBar.appendChild(mainButton);
        }
        inserted = true;
        return;
      }
    } else if (URI.isAlbum(currentUri)) {
      const listButton = mainView.querySelector<HTMLElement>(".x-sortBox-sortDropdown");
      if (listButton && listButton.parentElement) {
        const container = listButton.parentElement;
        if (!container.contains(mainButton)) {
          mainButton.style.marginLeft = "";
          mainButton.style.marginRight = "";
          mainButton.style.alignSelf = "center";
          container.insertBefore(mainButton, listButton);
        }
        return;
      }

      const actionBar = mainView.querySelector<HTMLElement>('[data-testid="action-bar-row"]') || mainView.querySelector<HTMLElement>('[data-testid="action-bar"]');
      if (actionBar) {
        const rawSortCombobox = actionBar.querySelector<HTMLElement>('[role="combobox"], .x-sortBox-sortDropdown, [data-sortbox-label="true"]');
        const sortCombobox = rawSortCombobox ? (rawSortCombobox.closest<HTMLElement>('button, [role="combobox"]') || rawSortCombobox) : null;
        if (sortCombobox && sortCombobox.parentElement) {
          const parentContainer = sortCombobox.parentElement;
          const parentDisplay = window.getComputedStyle(parentContainer).display;
          if (parentDisplay !== 'flex' && parentDisplay !== 'inline-flex') {
            parentContainer.style.display = 'flex';
            parentContainer.style.alignItems = 'center';
            parentContainer.style.gap = '8px';
          }
          if (!parentContainer.contains(mainButton) || mainButton.nextElementSibling !== sortCombobox) {
            mainButton.style.marginLeft = "";
            mainButton.style.marginRight = "";
            mainButton.style.alignSelf = "center";
            parentContainer.insertBefore(mainButton, sortCombobox);
          }
          inserted = true;
          return;
        }
      }

      const legacyBar = mainView.querySelector<HTMLElement>(".main-actionBar-ActionBarRow");
      if (legacyBar) {
        if (!legacyBar.contains(mainButton)) {
          mainButton.style.marginLeft = "auto";
          mainButton.style.marginRight = "31px";
          legacyBar.appendChild(mainButton);
        }
        return;
      }

      if (actionBar) {
        if (!actionBar.contains(mainButton)) {
          mainButton.style.marginLeft = "auto";
          mainButton.style.marginRight = "16px";
          actionBar.appendChild(mainButton);
        }
        inserted = true;
        return;
      }
    } else {
      if (mainButton.parentElement) mainButton.remove();
      return;
    }

    if (!inserted) {
      setTimeout(() => {
        const currentUriNow = getCurrentUri();
        if (currentUriNow === currentUri) insertButton();
      }, 100);
    }
  }

  function extractMenuStyles(comp) {
    let bg = comp?.backgroundColor;
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') {
      const bodyStyle = window.getComputedStyle(document.body);
      const parseColor = (val) => {
        if (!val) return '';
        const trimmed = val.trim();
        return (!trimmed.startsWith('#') && !trimmed.startsWith('rgb') && !trimmed.startsWith('hsl') && /^[0-9a-fA-F]{3,8}$/.test(trimmed)) ? `#${trimmed}` : trimmed;
      };
      bg = parseColor(bodyStyle.getPropertyValue('--spice-card'))
        || parseColor(bodyStyle.getPropertyValue('--spice-main-elevated'))
        || parseColor(bodyStyle.getPropertyValue('--background-elevated-base'))
        || '#282828';
    }
    return {
      backgroundColor: bg,
      backgroundImage: comp?.backgroundImage && comp.backgroundImage !== 'none' ? comp.backgroundImage : '',
      backdropFilter: comp?.backdropFilter || comp?.webkitBackdropFilter || '',
      borderRadius: comp?.borderRadius ?? '',
      boxShadow: comp?.boxShadow && comp.boxShadow !== 'none' ? comp.boxShadow : '',
      borderTopWidth: comp?.borderTopWidth ?? '',
      borderTopStyle: comp?.borderTopStyle ?? '',
      borderTopColor: comp?.borderTopColor ?? '',
      borderRightWidth: comp?.borderRightWidth ?? '',
      borderRightStyle: comp?.borderRightStyle ?? '',
      borderRightColor: comp?.borderRightColor ?? '',
      borderBottomWidth: comp?.borderBottomWidth ?? '',
      borderBottomStyle: comp?.borderBottomStyle ?? '',
      borderBottomColor: comp?.borderBottomColor ?? '',
      borderLeftWidth: comp?.borderLeftWidth ?? '',
      borderLeftStyle: comp?.borderLeftStyle ?? '',
      borderLeftColor: comp?.borderLeftColor ?? ''
    };
  }


  function getNativeMenuStyles() {
    if (cachedNativeMenuStyles) return cachedNativeMenuStyles;

    const liveMenu = document.querySelector<HTMLElement>('.main-contextMenu-menu:not(.boxsmix-font-scope), ul[role="menu"]:not(.boxsmix-font-scope)');
    if (liveMenu) {
      const comp = window.getComputedStyle(liveMenu);
      if (comp.backgroundColor && comp.backgroundColor !== 'transparent' && comp.backgroundColor !== 'rgba(0, 0, 0, 0)') {
        cachedNativeMenuStyles = extractMenuStyles(comp);
        return cachedNativeMenuStyles;
      }
    }

    let wrapper = null;
    try {
      wrapper = document.createElement('div');
      wrapper.style.cssText = 'position: fixed; top: -9999px; left: -9999px; visibility: hidden; pointer-events: none; z-index: -9999;';

      const tippy = document.createElement('div');
      tippy.className = 'main-contextMenu-tippy';

      const menu = document.createElement('div');
      menu.className = 'main-contextMenu-menu encore-dark-theme encore-layout-themes';
      menu.setAttribute('role', 'menu');

      const ul = document.createElement('ul');
      ul.className = 'main-contextMenu-menu';
      ul.setAttribute('role', 'menu');
      menu.appendChild(ul);

      tippy.appendChild(menu);
      wrapper.appendChild(tippy);
      document.body.appendChild(wrapper);

      let comp = window.getComputedStyle(menu);
      if (!comp.backgroundColor || comp.backgroundColor === 'transparent' || comp.backgroundColor === 'rgba(0, 0, 0, 0)') {
        const ulComp = window.getComputedStyle(ul);
        if (ulComp.backgroundColor && ulComp.backgroundColor !== 'transparent' && ulComp.backgroundColor !== 'rgba(0, 0, 0, 0)') {
          comp = ulComp;
        }
      }
      cachedNativeMenuStyles = extractMenuStyles(comp);
      return cachedNativeMenuStyles;
    } catch (e) {
      return null;
    } finally {
      if (wrapper?.parentNode) wrapper.parentNode.removeChild(wrapper);
    }
  }

  function applyNativeMenuStyles(targetMenu, sourceElement = null) {
    if (!targetMenu) return;
    let styles = null;
    if (sourceElement && sourceElement !== targetMenu && sourceElement.isConnected) {
      const comp = window.getComputedStyle(sourceElement);
      if (comp.backgroundColor && comp.backgroundColor !== 'transparent' && comp.backgroundColor !== 'rgba(0, 0, 0, 0)') {
        styles = extractMenuStyles(comp);
      }
    }
    if (!styles) styles = getNativeMenuStyles();
    if (!styles) return;

    if (styles.backgroundColor && styles.backgroundColor !== 'transparent' && styles.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      targetMenu.style.backgroundColor = styles.backgroundColor;
    }
    if (styles.backgroundImage) {
      targetMenu.style.backgroundImage = styles.backgroundImage;
    }
    if (styles.backdropFilter && styles.backdropFilter !== 'none') {
      targetMenu.style.backdropFilter = styles.backdropFilter;
      targetMenu.style.webkitBackdropFilter = styles.backdropFilter;
    } else {
      targetMenu.style.backdropFilter = "blur(8px)";
      targetMenu.style.webkitBackdropFilter = "blur(8px)";
    }
    if (styles.borderRadius && styles.borderRadius !== '0px') {
      targetMenu.style.borderRadius = styles.borderRadius;
    }
    if (styles.boxShadow) {
      targetMenu.style.boxShadow = styles.boxShadow;
    } else {
      targetMenu.style.boxShadow = "0 16px 24px rgba(var(--spice-rgb-shadow), .3), 0 6px 8px rgba(var(--spice-rgb-shadow), .2)";
    }
    if (styles.borderTopWidth && styles.borderTopWidth !== '0px' && styles.borderTopStyle !== 'none') {
      targetMenu.style.borderTop = `${styles.borderTopWidth} ${styles.borderTopStyle} ${styles.borderTopColor}`;
      targetMenu.style.borderRight = `${styles.borderRightWidth} ${styles.borderRightStyle} ${styles.borderRightColor}`;
      targetMenu.style.borderBottom = `${styles.borderBottomWidth} ${styles.borderBottomStyle} ${styles.borderBottomColor}`;
      targetMenu.style.borderLeft = `${styles.borderLeftWidth} ${styles.borderLeftStyle} ${styles.borderLeftColor}`;
    } else {
      targetMenu.style.border = 'none';
    }
  }

  function applyCurrentThemeColors(elementToUpdate = null) {
    requestAnimationFrame(() => {
        if (!elementToUpdate) {
            const nativeButtonColor = getNativeTertiaryButtonColor();
            if (mainButton && !isProcessing) {
                mainButton.style.color = nativeButtonColor;
                if (svgElement) svgElement.style.fill = nativeButtonColor;
            }
        }

        const allMenus = new Set([menuContainer, ...document.querySelectorAll<HTMLElement>('.main-contextMenu-menu.boxsmix-font-scope')]);
        const nativeMenuColor = getNativeMenuTextColor();

        allMenus.forEach(menu => {
            applyNativeMenuStyles(menu, menuContainer);
            const childButtons = menu.querySelectorAll('button');
            childButtons.forEach(button => {
                button.style.color = nativeMenuColor;
            });

            const childIcons = menu.querySelectorAll('svg');
            childIcons.forEach(svg => {
                if (!svg.style) return;
                const isStrokeOnly = svg.style.fill === 'none' || svg.getAttribute('fill') === 'none';
                if (isStrokeOnly) {
                    if (svg.style.stroke && svg.style.stroke !== 'rgb(30, 215, 96)') {
                        svg.style.stroke = 'currentColor';
                    }
                    return;
                }
                if (svg.style.fill !== 'rgb(30, 215, 96)') {
                    svg.style.fill = nativeMenuColor;
                }
            });
        });
    });
  }

  function onPageChange() {
    likeButton.onPageChange();
    insertButton();
    genreTags.updateArtistPageGenres();
    extraColumns.onPageChange();
  }

  const isOwnNpNode = (node) =>
      node instanceof Element && node.matches(`.${NOW_PLAYING_DATA_CLASS}, .boxsmix-genre-container, ${likeWrapperSelector}`);

  const mainPageObserver = new MutationObserver((mutations) => {
      let shouldTrigger = false;
      let shouldCheckNowPlaying = false;
      for (const mutation of mutations) {
          if (!shouldCheckNowPlaying && mutation.target?.nodeType === 1) {
              const inNpBar = (mutation.target as HTMLElement).closest?.('.main-nowPlayingBar-left, [data-testid^="now-playing-widget"]');
              if (inNpBar && !inNpBar.closest<HTMLElement>('.main-nowPlayingView-panel') && !(mutation.target as HTMLElement).closest?.(`.${NOW_PLAYING_DATA_CLASS}, .boxsmix-genre-container, ${likeWrapperSelector}`)) {
                  for (const n of mutation.addedNodes) {
                      if (n.nodeType === 1 && !isOwnNpNode(n)) {
                          shouldCheckNowPlaying = true;
                          break;
                      }
                  }
              }
          }

          for (const node of mutation.addedNodes) {
              if (node.nodeType === 1) {
                  const testId = (node as HTMLElement).getAttribute?.('data-testid');
                  const cls = typeof (node as HTMLElement).className === 'string' ? (node as HTMLElement).className : '';

                  if (!shouldCheckNowPlaying && !isOwnNpNode(node) && !(node as HTMLElement).closest?.('main, .main-nowPlayingView-panel')) {
                      if (
                          (testId && testId.startsWith('now-playing-widget') && !testId.includes('byline')) ||
                          cls.includes('main-nowPlayingBar-left') ||
                          cls.includes('main-nowPlayingWidget-nowPlaying') ||
                          cls.includes('main-nowPlayingWidget-trackInfo') ||
                          (node as HTMLElement).querySelector?.('.main-nowPlayingBar-left, .main-nowPlayingWidget-nowPlaying, .main-nowPlayingWidget-trackInfo, [data-testid="now-playing-widget"], [data-testid="now-playing-widget-v2"]')
                      ) {
                          shouldCheckNowPlaying = true;
                      }
                  }

                  if (shouldTrigger) continue;

                  if ((node as HTMLElement).tagName === 'MAIN' || (node as HTMLElement).tagName === 'SECTION') {
                      shouldTrigger = true;
                      continue;
                  }

                  if (
                      cls.includes('main-view-container') ||
                      cls.includes('main-trackList-indexable') ||
                      cls.includes('main-trackList-trackList') ||
                      cls.includes('main-actionBar-ActionBarRow') ||
                      cls.includes('playlist-playlist-searchBoxContainer') ||
                      cls.includes('playlist-playlist-searchBoxContainerFlexCenter') ||
                      cls.includes('x-sortBox-sortDropdown')
                  ) {
                      shouldTrigger = true;
                      continue;
                  }

                  if (
                      testId === 'action-bar-row' ||
                      testId === 'entity-header' ||
                      testId === 'adaptiveEntityTitle' ||
                      (node as HTMLElement).getAttribute?.('role') === 'grid' ||
                      (testId && testId.startsWith('now-playing-widget')) ||
                      (node as HTMLElement).getAttribute?.('role') === 'combobox' ||
                      (node as HTMLElement).getAttribute?.('role') === 'search'
                  ) {
                      shouldTrigger = true;
                      continue;
                  }

                  if ((node as HTMLElement).querySelector) {
                      if ((node as HTMLElement).querySelector<HTMLElement>('.main-trackList-indexable, .main-actionBar-ActionBarRow, .playlist-playlist-searchBoxContainer, .playlist-playlist-searchBoxContainerFlexCenter, .x-sortBox-sortDropdown, [data-testid="action-bar-row"], [data-testid="entity-header"], [data-testid="adaptiveEntityTitle"], .main-entityHeader-container, .main-entityHeader-headerText, [role="grid"], [data-testid^="now-playing-widget"], [role="combobox"], [role="search"]')) {
                          shouldTrigger = true;
                      }
                  }
              }
          }
          if (shouldTrigger && shouldCheckNowPlaying) break;
      }

      if (shouldTrigger) {
          onPageChange();
      }
      if (shouldCheckNowPlaying) {
          nowPlayingData.scheduleUiCheck(genreTags.reconcileNowPlayingTags);
      }
  });

  mainPageObserver.observe(document.body, {
    childList: true,
    subtree: true,
  });

  Spicetify.Platform.History.listen(onPageChange);

  const themeObserver = new MutationObserver(() => {
    requestAnimationFrame(() => {
      cachedNativeMenuStyles = null;
      applyCurrentThemeColors();
    });
  });

  themeObserver.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  });

  const startupInterval = setInterval(() => {
    if (Spicetify.Player?.data) {
      clearInterval(startupInterval);
      applyCurrentThemeColors();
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
