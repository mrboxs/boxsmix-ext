import { formatKey, getCamelotKey, getCamelotSortValue } from '../spotify/camelot.ts';
import { isRecord } from '../spotify/storage.ts';
import { playlistToolsMenu } from '../playlist/playlist-tools-menu.ts';
import topTracksCoverUrl from '../../assets/base-covers/top.jpg';
import { boxsmixApi, requestBackend } from './backend.ts';
import { createBoxsmixCache } from './cache.ts';
import { createChatController } from './chat/controller.ts';
import { getBoxsmixChatIdentity } from './chat/identity.ts';
import { createAndInitializeChatPanel } from './chat/panel.ts';
import { request, startBoxsmixScheduler, wait } from './effects.ts';
import { showCustomFilterModal } from './custom-filter/modal.ts';
import { prepareFilterTracks } from './custom-filter/tracks.ts';
import type { BoxsmixHost } from '../spotify/host.ts';
import type { BoxsmixStoreValues, GenreSource } from './models.ts';
import type { ClientData } from '../spotify/host.ts';
import { createLikeButtonFeature } from './like-button/controller.ts';
import { createLikeButtonSpotify } from './like-button/spotify.ts';
import { likeWrapperSelector } from './like-button/styles.ts';
import { createExtraColumns } from './extra-columns/controller.ts';
import { createExtraColumnMetadataCache } from './extra-columns/metadata-cache.ts';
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
import { shuffleArray } from './shuffle.ts';
import { getSortTypeInfo as sortTypeInfo } from './playlist-actions/sort-types.ts';
import { compareNullableNumeric, createStandardSort } from './playlist-actions/standard-sort.ts';
import { createCustomSchedulePicker, SCHEDULER_INTERVAL_MINUTES } from './playlist-schedule.ts';
import { createSettingsBackupFeature } from './settings-backup/controller.ts';
import { createNotificationHistory } from './settings-backup/notification-history.ts';
import { createLibraryPreferences, STORAGE_KEY_GENRE_FILTER_SOURCES } from './settings-backup/preferences.ts';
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
import { errorMessage } from './playlist-actions/types.ts';
import { createContextMenuToggle, createShuffleContextMenu } from './menu/context-menu.ts';
import { createLibraryMenu } from './menu/controller.ts';
import { getSortArrowSvg, parseAndResizeIcon, settingsIconSvg } from './menu/icons.ts';
import { createMenuItems } from './menu/items.ts';
import { getNativeMenuTextColor } from './menu/theme.ts';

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

  const shoutboxCache = new Map();

  const spotifyImageCache = new Map();

  const CACHE_EXPIRE_SHOUTBOX = 60 * 60 * 1000;

  const STATS_URL = `${boxsmixApi}/stats`;

  registerLibraryGraphqlDefinitions(GraphQL);
  const { getTopItems, getAllFollowedArtists, getRecentlyPlayedTracks } = createLibraryReads({ GraphQL, Platform });

  const folderIconSvg = `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" style="color: #b3b3b3;"><path d="M1 4a2 2 0 0 1 2-2h5.155a3 3 0 0 1 2.357 1.158L12.557 6H21a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V4z"></path></svg>`;
  const PLACEHOLDER_SVG_DATA_URI = `url("data:image/svg+xml,%3csvg viewBox='0 0 24 24' fill='none' xmlns='http://www.w3.org/2000/svg'%3e%3cpath d='M12.5 8.89001V18.5M12.5 8.89001V5.57656C12.5 5.36922 12.5 5.26554 12.5347 5.17733C12.5653 5.09943 12.615 5.03047 12.6792 4.97678C12.752 4.91597 12.8503 4.88318 13.047 4.81761L17.447 3.35095C17.8025 3.23245 17.9803 3.17319 18.1218 3.20872C18.2456 3.23982 18.3529 3.31713 18.4216 3.42479C18.5 3.54779 18.5 3.73516 18.5 4.10989V7.42335C18.5 7.63069 18.5 7.73436 18.4653 7.82258C18.4347 7.90048 18.385 7.96943 18.3208 8.02313C18.248 8.08394 18.1497 8.11672 17.953 8.18229L13.553 9.64896C13.1975 9.76746 13.0197 9.82671 12.8782 9.79119C12.7544 9.76009 12.6471 9.68278 12.5784 9.57512C12.5 9.45212 12.5 9.26475 12.5 8.89001ZM12.5 18.5C12.5 19.8807 10.933 21 9 21C7.067 21 5.5 19.8807 5.5 18.5C5.5 17.1192 7.067 16 9 16C10.933 16 12.5 17.1192 12.5 18.5Z' stroke='%23555' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3e%3c/svg%3e")`;
  const LOCAL_FILES_COVER_URI = "data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3e%3crect width='24' height='24' fill='%23202D71'/%3e%3cg transform='translate(12, 12) scale(0.5)'%3e%3cpath d='M1 4a2 2 0 0 1 2-2h5.155a3 3 0 0 1 2.598 1.5l.866 1.5H21a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z' fill='%231DD25D' transform='translate(-12, -12)'/%3e%3c/g%3e%3c/svg%3e";
  const FALLBACK_COVER_URI = "data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3e%3crect width='24' height='24' fill='%23282828'/%3e%3cg transform='translate(12, 12) scale(0.65) translate(-9, -12)'%3e%3cpath d='m18.07.169c-.148-.106-.333-.169-.532-.169-.111 0-.217.02-.316.055l.006-.002-11.077 3.938c-.361.131-.613.471-.613.869v12.84c-.534-.295-1.169-.469-1.846-.471h-.001c-.043-.002-.093-.003-.143-.003-1.904 0-3.458 1.497-3.549 3.379v.008c.091 1.89 1.645 3.388 3.549 3.388.05 0 .1-.001.15-.003h-.007c.043.002.093.003.143.003 1.904 0 3.458-1.497 3.549-3.379v-12.891l9.23-3.223v8.973c-.534-.294-1.17-.468-1.846-.47h-.001c-.043-.002-.094-.003-.144-.003-1.904 0-3.457 1.498-3.547 3.379v.008c.09 1.89 1.644 3.388 3.548 3.388.051 0 .101-.001.151-.003h-.007c.031.001.068.002.105.002 1.696 0 3.12-1.166 3.513-2.74l.005-.025c.042-.101.068-.217.069-.34v-15.754c0-.31-.153-.585-.388-.752l-.003-.002z' fill='%23b3b3b3'/%3e%3c/g%3e%3c/svg%3e";
  const barsIcon = `<svg width="18px" height="18px" viewBox="0 0 16 16" fill="currentColor"><path d="M12 2a1 1 0 011 1v10a1 1 0 11-2 0V3a1 1 0 011-1zM8 6a1 1 0 011 1v6a1 1 0 11-2 0V7a1 1 0 011-1zM5 10a1 1 0 00-2 0v3a1 1 0 102 0v-3z"/></svg>`;
  const myPlaysIcon = `<svg viewBox="0 0 24 24" width="20px" height="20px" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 7C16 9.20914 14.2091 11 12 11C9.79086 11 8 9.20914 8 7C8 4.79086 9.79086 3 12 3C14.2091 3 16 4.79086 16 7Z"></path><path d="M12 14C8.13401 14 5 17.134 5 21H19C19 17.134 15.866 14 12 14Z"></path></svg>`;
  const listenersIcon = `<svg width="20px" height="20px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 20V18C13 15.2386 10.7614 13 8 13C5.23858 13 3 15.2386 3 18V20H13ZM13 20H21V19C21 16.0545 18.7614 14 16 14C14.5867 14 13.3103 14.6255 12.4009 15.6311M11 7C11 8.65685 9.65685 10 8 10C6.34315 10 5 8.65685 5 7C5 5.34315 6.34315 4 8 4C9.65685 4 11 5.34315 11 7ZM18 9C18 10.1046 17.1046 11 16 11C14.8954 11 14 10.1046 14 9C14 7.89543 14.8954 7 16 7C17.1046 7 18 7.89543 18 9Z"/></svg>`;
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
      showLoader: () => menu.showLoader(),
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
            setPlaylistActionProgress,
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
        menu.setProgress("Loading...");

        const setProgress = setPlaylistActionProgress;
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
                setButtonProcessing: menu.setProcessing,
                resetButtons,
                closeMenus: menu.closeIfOpen,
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
        setProgress: setPlaylistActionProgress,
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

  async function handlePlaylistAnalysis() {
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
    }, setPlaylistActionProgress);
  }

  const menuItems = createMenuItems({
    openMixTools: () => {
      closeAllMenus();
      playlistToolsMenu?.open(menu.button);
    },
    audit: (mode) => {
      closeAllMenus();
      return handlePlaylistAudit(mode);
    },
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
  async function shuffleAndPlay(uri: string | null, logMessage: string) {
    startProcessing();
    try {
      await executeShuffleAndPlay(uri);
    } catch (error) {
      console.error(logMessage, error);
      const message = isRecord(error) && typeof error.message === 'string'
        ? error.message
        : errorMessage(error);
      showNotification(message, true);
    } finally {
      resetButtons();
    }
  }

  function closeAllMenus() {
    menu.close();
  }

  function startProcessing(buttonText?: string | null) {
    menu.startProcessing(buttonText);
  }

  function resetButtons() {
    menu.resetButtons();
  }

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

  function onPageChange() {
    likeButton.onPageChange();
    menu.mount();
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
                      testId === 'action-bar' ||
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
                      if ((node as HTMLElement).querySelector<HTMLElement>('.main-trackList-indexable, .main-actionBar-ActionBarRow, .playlist-playlist-searchBoxContainer, .playlist-playlist-searchBoxContainerFlexCenter, .x-sortBox-sortDropdown, [data-testid="action-bar-row"], [data-testid="action-bar"], [data-testid="entity-header"], [data-testid="adaptiveEntityTitle"], .main-entityHeader-container, .main-entityHeader-headerText, [role="grid"], [data-testid^="now-playing-widget"], [role="combobox"], [role="search"]')) {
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
