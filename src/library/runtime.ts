import { getPaletteSync } from 'colorthief';
import { BOXSMIX_ICON } from '../icon.ts';
import { playlistToolsMenu } from '../playlist/playlist-tools-menu.ts';
// Library tools adapted from hoeci v6.16.0 (752d9b8), MIT. See THIRD_PARTY_LICENSES.
import topTracksCoverUrl from '../../assets/base-covers/top.jpg';
import genrePlaylistIds from './data/genre_playlist_ids.json' with { type: 'json' };
import type { ArtistGenreRows, MetadataSyncResponse } from '../../shared/api/metadata.ts';
import { cacheSpotifyArtistGenres, createArtistGenreRead, readArtistGenreRows, readTrackSpotifyArtistGenres, restoreSpotifyArtistGenres, trackSpotifyArtistGenres } from './artist-genres.ts';
import type { ArtistGenreRead } from './artist-genres.ts';
import { boxsmixApi, requestBackend } from './backend.ts';
import type { ProgressCallback } from './batch.ts';
import { createBoxsmixCache } from './cache.ts';
import { createChatController } from './chat/controller.ts';
import { getBoxsmixChatIdentity } from './chat/identity.ts';
import { createAndInitializeChatPanel } from './chat/panel.ts';
import { fetchMetadataWithTimeout, request, startBoxsmixScheduler, wait } from './effects.ts';
import { createPlaylistIconSvg, genreFilterIconSvg, settingsSvg } from './icons.ts';
import { customFilterIconSvg } from './custom-filter/icons.ts';
import { showCustomFilterModal } from './custom-filter/modal.ts';
import { prepareFilterTracks } from './custom-filter/tracks.ts';
import { decodeAudioFeaturesResponse, encodeAudioFeaturesRequest } from '../spotify/extended-metadata.ts';
import { COUNTRY_MAPPINGS, GENRE_ALIASES_RAW, GENRE_MAPPINGS } from './data/genre-data.ts';
import { GENRE_UMBRELLAS } from './data/genre-umbrellas.ts';
import type { BoxsmixHost } from '../spotify/host.ts';
import type { GenreSource, GenreSources, MetadataClient, BoxsmixStoreValues, SortMenuItem, SortTrack } from './models.ts';
import type { ClientData } from '../spotify/host.ts';
import { createLikeButtonFeature } from './like-button/controller.ts';
import type { LikedTrack } from './like-button/dependencies.ts';
import { createLikeButtonSpotify } from './like-button/spotify.ts';
import { likeWrapperSelector } from './like-button/styles.ts';
import { getLikeTrackId } from './like-button/tracks.ts';
import { createExtraColumns } from './extra-columns/controller.ts';
import { COLUMN_SELECTOR_ID } from './extra-columns/selector.ts';
import { extraColumnGridStyles } from './extra-columns/styles.ts';
import { analyzeCurrentView } from './playlist-analysis/controller.ts';
import { auditCurrentView } from './playlist-audit/controller.ts';
import type { AuditMode } from './playlist-audit/types.ts';
import { createDynamicPlaylists } from './dynamic-playlists/controller.ts';
import { createDedicatedPlaylists } from './dedicated-playlists/controller.ts';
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
import { createCustomSchedulePicker, SCHEDULER_INTERVAL_MINUTES } from './playlist-schedule.ts';
import { createSettingsBackupFeature } from './settings-backup/controller.ts';
import { createNotificationHistory } from './settings-backup/notification-history.ts';
import { createLibraryPreferences, sortReverseKey, STORAGE_KEY_GENRE_FILTER_SOURCES } from './settings-backup/preferences.ts';
import { createSettingsStorage } from './settings-backup/storage.ts';
import { createGenreBlacklist } from './genre-blacklist/controller.ts';
import { createGenreTags } from './genre-tags/controller.ts';
import type { GenreCatalog, GenreMap, SharedTrackGenreRow } from './genre-tags/types.ts';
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

export async function runBoxsmix(Spicetify: BoxsmixHost) {
  const chatIdentity = boxsmixApi ? await getBoxsmixChatIdentity(boxsmixApi).catch(() => null) : null;
  const { React, ReactDOM, URI, GraphQL, Platform } = Spicetify;
  const { PlaylistAPI } = Platform;

  const libraryPreferences = createLibraryPreferences();
  const { values: preferences, columnFormats: cfColumnFormats, sortOrder: sortOrderState } = libraryPreferences;
  const STORAGE_KEY_TASTE_PROFILE = "boxsmix-taste-profile";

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
  let internalTokenRefreshPromise = null;
  let cachedSpotifyAccessToken = null;
  let cachedSpotifyAccessTokenExp = 0;

  let genrePlaylistsCache: GenreCatalog & {
        _normalizedSet?: Set<string>;
  } = null;

  let updateDebounceTimeout;

  let shuffleContextMenuItem = null;
  let metadataServiceClient: MetadataClient | null = null;
  const artistGenreCache = new Map<string, Array<string>>();

  const sessionGenreCache = new Map();
  const everyNoiseCache = new Map<string, Array<string>>();
  const pendingEveryNoiseFetches = new Map<string, Promise<unknown>>();
  const pendingSpotifyArtistFetches = new Map<string, Promise<unknown>>();
  const tursoPrefetchedTrackCache = new Map<string, SharedTrackGenreRow | null>();
  const tursoQueueWarmedUris = new Set<ClientData>();
  const albumDataCache = {};
  const albumReleaseDateCache = {};
  const albumTracksDataCache = {};
  const inFlightAlbumRequests = {};


  const GENRE_ALIAS_MAP = new Map();
  for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
      GENRE_ALIAS_MAP.set(canonical, canonical);
      aliases.forEach(alias => GENRE_ALIAS_MAP.set(alias, canonical));
  }

  function normalizeGenre(genre: string) {
      if (!genre) return "";
      let lower = genre.toLowerCase().trim();

      if (GENRE_ALIAS_MAP.has(lower)) {
          return GENRE_ALIAS_MAP.get(lower);
      }

      const cleaned = lower
          .replace(/-/g, ' ')
          .replace(/&/g, 'and')
          .replace(/\s+/g, ' ');

      return GENRE_ALIAS_MAP.get(cleaned) || cleaned;
  }

  const UPPER_ACRONYMS = new Set(["idm", "edm", "ost", "r&b", "rnb", "uk", "us", "bpm", "hi-nrg", "dj", "ep", "lp", "ai", "dnb", "ebm", "mpb", "opm", "vgm", "nyc", "nz", "dc", "uae", "czsk"]);
  const genreTitleCache = new Map();
  const formatGenreTitle = (rawName) => {
      if (!rawName) return "";
      let cached = genreTitleCache.get(rawName);
      if (cached) return cached;
      cached = rawName.split(' ').map(word => {
          return word.split('-').map(part => {
              const lower = part.toLowerCase();
              if (UPPER_ACRONYMS.has(lower)) return lower.toUpperCase();
              return part.charAt(0).toUpperCase() + part.slice(1);
          }).join('-');
      }).join(' ');
      genreTitleCache.set(rawName, cached);
      return cached;
  };
  const MOOD_DESCRIPTORS_SET = new Set([
      "chill", "relaxing", "calm", "love", "fast", "slow", "soothing", "peaceful", "tranquil",
      "mellow", "soft", "smooth", "quiet", "energetic", "sad", "upbeat", "pump up", "romantic",
      "moody", "melancholy", "nostalgia", "emotional", "cozy", "gentle", "happy", "rain", "children's music",
      "motivation", "angst", "aggressive", "atmospheric", "nature", "angry", "dark", "classy",
      "funny", "spooky", "epic", "sensual", "ethereal", "beats", "ibiza", "club", "gaming", "spiritual", "soulful"
  ]);



  const mainGenres = Object.keys(GENRE_MAPPINGS);

  const VARIANT_TO_MAIN_GENRE_MAP = {};
  const VARIANT_TO_MAIN_COUNTRY_MAP = {};
  function getNormalizedGenreKey(genre) {
    return genre
      .toLowerCase()
      .replace(/&/g, 'and')
      .replace(/[\s-]+/g, '');
  }

  Object.entries(GENRE_MAPPINGS).forEach(([mainGenre, variants]) => {
    const canonicalMainGenre = mainGenre;
    variants.forEach(variant => {
      const normalizedKey = getNormalizedGenreKey(variant);
      if (!VARIANT_TO_MAIN_GENRE_MAP[normalizedKey]) {
        VARIANT_TO_MAIN_GENRE_MAP[normalizedKey] = [];
      }
      if (!VARIANT_TO_MAIN_GENRE_MAP[normalizedKey].includes(canonicalMainGenre)) {
          VARIANT_TO_MAIN_GENRE_MAP[normalizedKey].push(canonicalMainGenre);
      }
    });
    const normalizedMainKey = getNormalizedGenreKey(mainGenre);
    if (!VARIANT_TO_MAIN_GENRE_MAP[normalizedMainKey]) {
        VARIANT_TO_MAIN_GENRE_MAP[normalizedMainKey] = [canonicalMainGenre];
    }
  });

  if (typeof GENRE_ALIASES_RAW !== "undefined") {
    for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
      const canonicalKey = getNormalizedGenreKey(canonical);
      const targetMains = VARIANT_TO_MAIN_GENRE_MAP[canonicalKey] || (GENRE_MAPPINGS[canonical] ? [canonical] : null);
      if (targetMains && targetMains.length > 0) {
        aliases.forEach(alias => {
          const aliasKey = getNormalizedGenreKey(alias);
          if (!VARIANT_TO_MAIN_GENRE_MAP[aliasKey]) {
            VARIANT_TO_MAIN_GENRE_MAP[aliasKey] = [];
          }
          targetMains.forEach(mainGenre => {
            if (!VARIANT_TO_MAIN_GENRE_MAP[aliasKey].includes(mainGenre)) {
              VARIANT_TO_MAIN_GENRE_MAP[aliasKey].push(mainGenre);
            }
          });
        });
      }
    }
  }

  Object.entries(COUNTRY_MAPPINGS).forEach(([mainCountry, variants]) => {
    variants.forEach(variant => {
      const normalizedKey = getNormalizedGenreKey(variant);
      if (!VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey]) {
        VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey] = mainCountry;
      }
    });
    const normalizedMainKey = getNormalizedGenreKey(mainCountry);
    if (!VARIANT_TO_MAIN_COUNTRY_MAP[normalizedMainKey]) {
        VARIANT_TO_MAIN_COUNTRY_MAP[normalizedMainKey] = mainCountry;
    }
  });

  let isCountryOnly_Set = null;
  function isCountryOnly(tag) {
      if (!tag) return false;
      const lowerTag = tag.toLowerCase().trim();

      if (!isCountryOnly_Set) {
          isCountryOnly_Set = new Set<ClientData>();
          Object.keys(COUNTRY_MAPPINGS).forEach(c => isCountryOnly_Set.add(c.toLowerCase().trim()));
          Object.values(COUNTRY_MAPPINGS).forEach(variants => {
              variants.forEach(v => isCountryOnly_Set.add(v.toLowerCase().trim()));
          });
      }

      return isCountryOnly_Set.has(lowerTag);
  }

  let isWhitelistedGenre_MappedSet = null;
  function isWhitelistedGenre(tag, genreMap) {
      if (!tag) return false;
      const normalizedTag = normalizeGenre(tag);

      if (!isWhitelistedGenre_MappedSet) {
          isWhitelistedGenre_MappedSet = new Set<ClientData>();
          Object.keys(GENRE_MAPPINGS).forEach(g => isWhitelistedGenre_MappedSet.add(normalizeGenre(g)));
          Object.values(GENRE_MAPPINGS).forEach(variants => {
              variants.forEach(v => isWhitelistedGenre_MappedSet.add(normalizeGenre(v)));
          });
          if (typeof GENRE_ALIASES_RAW !== "undefined") {
              Object.keys(GENRE_ALIASES_RAW).forEach(g => isWhitelistedGenre_MappedSet.add(normalizeGenre(g)));
              Object.values(GENRE_ALIASES_RAW).forEach(aliases => {
                  aliases.forEach(a => isWhitelistedGenre_MappedSet.add(normalizeGenre(a)));
              });
          }
            Object.keys(GENRE_UMBRELLAS).forEach(g => isWhitelistedGenre_MappedSet.add(normalizeGenre(g)));
            Object.values(GENRE_UMBRELLAS).forEach(subgenres => {
                subgenres.forEach(s => isWhitelistedGenre_MappedSet.add(normalizeGenre(s)));
            });
      }

      const isMapped = isWhitelistedGenre_MappedSet.has(normalizedTag);

      let isInJson = false;
      if (genreMap) {
          if (!genreMap._normalizedSet) {
              genreMap._normalizedSet = new Set<ClientData>(genreMap.map(p => normalizeGenre(p.genre)));
          }
          isInJson = genreMap._normalizedSet.has(normalizedTag);
      }

      return isMapped || isInJson;
  }


  const MUSIC_MODEL_MAP = {
    "chill": { M: 1.0 }, "nostalgia": { M: 1.0 }, "easy listening": { M: 1.0 }, "relaxing": { M: 1.0 },
    "slow": { M: 1.0 }, "mellow": { M: 1.0 }, "love": { M: 1.0 }, "soft": { M: 1.0 },
    "melancholy": { M: 1.0 }, "moody": { M: 1.0 }, "calm": { M: 1.0 }, "sad": { M: 1.0 },
    "romantic": { M: 1.0 }, "tranquil": { M: 1.0 }, "smooth": { M: 1.0 }, "quiet": { M: 1.0 },
    "dark": { M: 1.0 }, "acoustic": { M: 0.8, U: 0.2 }, "lounge": { M: 1.0 }, "chill beats": { M: 0.8, C: 0.2 },
    "emotional": { M: 1.0 }, "new age": { M: 0.8, S: 0.2 }, "downtempo": { M: 0.7, C: 0.3 }, "soothing": { M: 1.0 },
    "peaceful": { M: 1.0 }, "gentle": { M: 1.0 }, "atmospheric": { M: 0.8, S: 0.2 }, "cozy": { M: 1.0 },
    "sensual": { M: 1.0 }, "ambient": { M: 0.9, S: 0.1 }, "children's music": { M: 0.8, U: 0.2 }, "ethereal": { M: 0.8, S: 0.2 },
    "nature": { M: 1.0 }, "rain": { M: 1.0 }, "lullaby": { M: 1.0 }, "chanson": { M: 0.7, S: 0.3 }, "spiritual": { M: 0.6, U: 0.4 }, "soulful": { M: 0.6, S: 0.4 },
    "country": { U: 1.0 }, "singer-songwriter": { U: 0.7, M: 0.3 }, "folk": { U: 0.9, M: 0.1 }, "americana": { U: 1.0 },
    "gospel": { U: 0.8, S: 0.2 }, "bluegrass": { S: 0.6, U: 0.4 }, "worship": { U: 0.8, M: 0.2 }, "devotional": { U: 0.8, M: 0.2 }, "ccm": { U: 0.6, C: 0.4 }, "sertanejo": { U: 1.0 },
    "tejano": { U: 1.0 }, "norteno": { U: 1.0 }, "sierreno": { U: 1.0 }, "banda": { U: 1.0 }, "country blues": { U: 0.7, S: 0.3 },
    "classical": { S: 1.0 }, "jazz": { S: 1.0 }, "blues": { S: 0.8, U: 0.2 }, "classy": { S: 1.0 },
    "soundtrack": { S: 0.8, M: 0.2 }, "soul funk": { S: 0.6, C: 0.4 }, "latin": { S: 0.5, C: 0.5 },
    "orchestral": { S: 1.0 }, "symphony": { S: 1.0 }, "acid jazz": { S: 0.7, C: 0.3 }, "epic": { S: 0.6, I: 0.4 },
    "swing music": { S: 0.8, C: 0.2 }, "classical piano": { S: 0.9, M: 0.1 }, "gregorian chant": { S: 0.8, M: 0.2 },
    "tango": { S: 0.9, I: 0.1 }, "bolero": { S: 0.8, M: 0.2 }, "cumbia": { S: 0.6, C: 0.4 }, "mariachi": { S: 0.8, U: 0.2 },
    "bossa nova": { S: 0.7, M: 0.3 }, "flamenco": { S: 0.8, I: 0.2 }, "samba": { S: 0.7, C: 0.3 }, "salsa": { S: 0.6, C: 0.4 }, "pagode": { C: 0.6, S: 0.4 }, "big band": { S: 1.0 },
    "cabaret": { S: 1.0 }, "minimalism": { S: 0.8, M: 0.2 }, "opera": { S: 1.0 }, "musicals": { S: 0.8, M: 0.2 }, "a cappella": { S: 0.7, M: 0.3 }, "progressive rock": { S: 0.7, I: 0.3 },
    "rock": { I: 1.0 }, "rock and roll": { U: 0.6, I: 0.4 }, "metal": { I: 1.0 }, "hard rock": { I: 1.0 },
    "aggressive": { I: 1.0 }, "punk": { I: 1.0 }, "angst": { I: 1.0 }, "emo": { I: 0.7, M: 0.3 },
    "heavy metal": { I: 1.0 }, "angry": { I: 1.0 }, "nu metal": { I: 0.9, C: 0.1 }, "alternative metal": { I: 0.9, C: 0.1 }, "rock en espanol": { I: 0.9, C: 0.1 },
    "grunge": { I: 1.0 }, "death metal": { I: 1.0 }, "metalcore": { I: 1.0 }, "screamo": { I: 1.0 }, "post-hardcore": { I: 0.9, C: 0.1 },
    "rockabilly": { I: 0.8, U: 0.2 }, "industrial": { I: 0.8, C: 0.2 }, "hardcore punk": { I: 1.0 },
    "black metal": { I: 1.0 }, "doom metal": { I: 1.0 }, "southern rock": { I: 0.7, U: 0.3 },
    "pop": { U: 0.4, C: 0.4, M: 0.2 }, "electronic": { M: 0.6, C: 0.4 }, "electronica": { M: 0.6, C: 0.4 }, "dance pop": { C: 0.6, U: 0.4 },
    "dance": { C: 0.6, M: 0.4 }, "electropop": { C: 0.8, M: 0.2 }, "upbeat": { C: 1.0 }, "energetic": { C: 0.7, I: 0.3 }, "electro": { C: 0.8, M: 0.2 },
    "edm": { C: 1.0 }, "fast": { C: 1.0 }, "happy": { C: 0.7, M: 0.3 }, "pump up": { C: 0.8, I: 0.2 }, "anime": { C: 0.7, I: 0.3 },
    "beats": { C: 0.8, M: 0.2 }, "hip hop": { C: 1.0 }, "club": { C: 1.0 }, "rap": { C: 1.0 },
    "disco": { C: 1.0 }, "house": { C: 1.0 }, "garage": { C: 1.0 }, "gaming": { C: 0.7, I: 0.3 },
    "bubblegum pop": { C: 1.0 }, "ibiza": { C: 1.0 }, "funk": { C: 0.8, S: 0.2 }, "techno": { C: 1.0 }, "minimal techno": { C: 0.7, M: 0.3 },
    "motivation": { C: 0.8, I: 0.2 }, "trap": { C: 1.0 }, "trance": { C: 1.0 }, "goa trance": { C: 0.8, I: 0.2 }, "funny": { C: 0.8, U: 0.2 },
    "motown": { C: 0.6, S: 0.4 }, "reggaeton": { C: 1.0 }, "reggae": { S: 0.5, C: 0.5 }, "k-pop": { C: 1.0 },
    "dub": { C: 0.8, M: 0.2 }, "ska": { C: 0.7, I: 0.3 }, "drum and bass": { C: 0.8, I: 0.2 }, "j-pop": { C: 1.0 },
    "dubstep": { C: 0.8, I: 0.2 }, "trap latino": { C: 1.0 }, "gangster rap": { C: 1.0 }, "crunk": { C: 1.0 },
    "hardstyle": { C: 0.8, I: 0.2 }, "hardcore techno": { C: 0.8, I: 0.2 }, "afrobeats": { C: 1.0 }, "dancehall": { C: 1.0 },
    "funk carioca": { C: 1.0 }, "merengue": { C: 1.0 }, "bachata": { C: 1.0 }, "roots reggae": { S: 0.5, C: 0.3, U: 0.2 },
    "grime": { C: 0.8, I: 0.2 }, "happy hardcore": { C: 0.8, I: 0.2 }, "chillwave": { M: 0.6, C: 0.4 },
    "pop rock": { C: 0.6, I: 0.4 },
    "alternative rock": { I: 0.7, C: 0.3 },
    "modern rock": { I: 0.7, C: 0.3 },
    "indie": { C: 0.5, M: 0.3, U: 0.2 },
    "classic rock": { I: 0.8, S: 0.2 },
    "soft rock": { M: 0.7, I: 0.3 },
    "indie rock": { I: 0.6, C: 0.3, M: 0.1 },
    "pop rap": { C: 1.0 },
    "indie pop": { C: 0.6, M: 0.4 },
    "synthpop": { C: 0.8, M: 0.2 },
    "synth pop": { C: 0.8, M: 0.2 },
    "alternative pop": { C: 0.7, M: 0.3 },
    "garage rock": { I: 0.8, U: 0.2 },
    "r&b": { M: 0.6, C: 0.4 },
    "electro house": { C: 0.8, I: 0.2 },
    "roots rock": { I: 0.6, U: 0.4 },
    "folk rock": { U: 0.6, I: 0.4 },
    "psychedelic rock": { I: 0.6, S: 0.4 },
    "pop punk": { I: 0.6, C: 0.4 },
    "new wave": { C: 0.6, I: 0.4 },
    "jazz blues": { S: 0.8, U: 0.2 },
    "britpop": { C: 0.6, I: 0.4 },
    "folk pop": { U: 0.5, C: 0.3, M: 0.2 },
    "soul": { M: 0.6, S: 0.4 },
    "jazz funk": { S: 0.7, C: 0.3 },
    "trip hop": { C: 0.5, M: 0.3, S: 0.2 },
    "deep house": { C: 0.8, M: 0.2 },
    "aor": { I: 0.5, M: 0.3, S: 0.2 },
    "spooky": { M: 0.5, I: 0.5 },
    "indie folk": { U: 0.6, M: 0.4 },
    "chillstep": { C: 0.6, M: 0.4 },
    "blues rock": { I: 0.7, S: 0.3 },
    "dream pop": { M: 0.7, C: 0.3 },
    "funk rock": { I: 0.6, C: 0.4 },
    "synthwave": { C: 0.6, M: 0.4 },
    "smooth jazz": { S: 0.7, M: 0.3 },
    "alternative hip hop": { C: 0.7, S: 0.3 },
    "country rock": { U: 0.6, I: 0.4 },
    "post-punk": { I: 0.7, S: 0.3 },
    "southern hip hop": { C: 1.0 },
    "vaporwave": { M: 0.6, C: 0.4 },
    "post-rock": { S: 0.5, I: 0.5 },
    "shoegaze": { I: 0.6, M: 0.4 }
  };

  const NORMALIZED_MUSIC_MODEL_MAP = {};
  for (const [k, v] of Object.entries(MUSIC_MODEL_MAP)) {
      NORMALIZED_MUSIC_MODEL_MAP[k] = v;
      NORMALIZED_MUSIC_MODEL_MAP[normalizeGenre(k)] = v;
      NORMALIZED_MUSIC_MODEL_MAP[getNormalizedGenreKey(k)] = v;
  }

  const shoutboxCache = new Map();

  const spotifyImageCache = new Map();
  const dominantColorCache = new Map();
  let cachedNativeMenuStyles = null;
  let cachedLikedSongs = null;
  let cachedLikedSongsTimestamp = 0;
  let activeLikedSongsPromise = null;
  let likedSongsAccount: string | null = null;
  let likedSongsRevision = 0;
  let likedSongsIndexRevision = -1;
  let activeLikedUriSet = null;
  let activeLikedIsrcSet = null;
  const CACHE_EXPIRE_LIKED_SONGS = 2 * 60 * 1000;

  let cachedTasteProfile = null;
  let cachedTasteProfileTimestamp = 0;
  const TASTE_PROFILE_VERSION = "6";
  const TASTE_PROFILE_UPDATE_INTERVAL = 24 * 60 * 60 * 1000;
  const TASTE_PROFILE_FULL_REBUILD_INTERVAL = 30 * 24 * 60 * 60 * 1000;
  let isBuildingTasteProfile = false;

  const CACHE_EXPIRE_PLAYCOUNTS = 1 * 60 * 60 * 1000;

  const CACHE_EXPIRE_RELEASE_DATE = null;
  const CACHE_EXPIRE_AUDIO_FEATURES = null;
  const CACHE_EXPIRE_PALETTE = null;
  const CACHE_EXPIRE_METADATA = 24 * 60 * 60 * 1000;
  const CACHE_EXPIRE_ARTIST_LISTENERS = 1 * 60 * 60 * 1000;
  const CACHE_EXPIRE_GENRES = 7 * 24 * 60 * 60 * 1000;
  const CACHE_EXPIRE_EVERYNOISE = null;
  const CACHE_EXPIRE_SHOUTBOX = 60 * 60 * 1000;
  const CACHE_EXPIRE_MODAL_ASSETS = 60 * 60 * 1000;

  const GENRE_CACHE_URL = `${boxsmixApi}/metadata`;
  const EVERYNOISE_GATEWAY_URL = `${GENRE_CACHE_URL}/everynoise/`;
  const DEEZER_GATEWAY_URL = `${boxsmixApi}/providers/deezer`;
  const STATS_URL = `${boxsmixApi}/stats`;

  const GRAPHQL_DEFINITIONS = {
    queryArtistDiscographyAll: {
      name: "queryArtistDiscographyAll",
      operation: "query",
      sha256Hash: "5e07d323febb57b4a56a42abbf781490e58764aa45feb6e3dc0591564fc56599",
      value: null
    },
    queryArtistAppearsOn: {
      name: "queryArtistAppearsOn",
      operation: "query",
      sha256Hash: "9a4bb7a20d6720fe52d7b47bc001cfa91940ddf5e7113761460b4a288d18a4c1",
      value: null
    },
    queryArtistOverview: {
      name: "queryArtistOverview",
      operation: "query",
      sha256Hash: "7bdc7185c219898c7a2b659cfff2f8ce066dd2d9a97f8b7c4bde92ccfec28310",
      value: null
    },
    searchTracks: {
      name: "searchTracks",
      operation: "query",
      sha256Hash: "59ee4a659c32e9ad894a71308207594a65ba67bb6b632b183abe97303a51fa55",
      value: null
    },
    searchDesktop: {
      name: "searchDesktop",
      operation: "query",
      sha256Hash: "db61238974d27839a136c9dc02bfdbe3fab7635f21cf85976ebff9a1ee281345",
      value: null
    },
    userTopContent: {
      name: "userTopContent",
      operation: "query",
      sha256Hash: "49ee15704de4a7fdeac65a02db20604aa11e46f02e809c55d9a89f6db9754356",
      value: null
    },
    queryArtistRelated: {
      name: "queryArtistRelated",
      operation: "query",
      sha256Hash: "3d031d6cb22a2aa7c8d203d49b49df731f58b1e2799cc38d9876d58771aa66f3",
      value: null
    },
    fetchExtractedColorForPlaylistEntity: {
      name: "fetchExtractedColorForPlaylistEntity",
      operation: "query",
      sha256Hash: "b2d6d99fb6237952dfa6638385f9c6085f1b1fb9d0468753ca6ad98ff45adc6f",
      value: null
    },
    fetchExtractedColorForAlbumEntity: {
      name: "fetchExtractedColorForAlbumEntity",
      operation: "query",
      sha256Hash: "b2d6d99fb6237952dfa6638385f9c6085f1b1fb9d0468753ca6ad98ff45adc6f",
      value: null
    },
    fetchExtractedColorForArtistEntity: {
      name: "fetchExtractedColorForArtistEntity",
      operation: "query",
      sha256Hash: "b2d6d99fb6237952dfa6638385f9c6085f1b1fb9d0468753ca6ad98ff45adc6f",
      value: null
    },
    getAlbum: {
      name: "getAlbum",
      operation: "query",
      sha256Hash: "6a74b456cd1735c9193d9e8ec8cc5184cad7ce13572210315229db3975964361",
      value: null
    },
    queryAlbumTracks: {
      name: "queryAlbumTracks",
      operation: "query",
      sha256Hash: "6a74b456cd1735c9193d9e8ec8cc5184cad7ce13572210315229db3975964361",
      value: null
    },
    getTrack: {
      name: "getTrack",
      operation: "query",
      sha256Hash: "a8ef9e9f02b836feb0da3003c31dbb30decc6f4b473ef89ca88c882386d668de",
      value: null
    },
    decorateContextTracks: {
      name: "decorateContextTracks",
      operation: "query",
      sha256Hash: "383de00240775c39a6afe0b1055dc562b2a3930894201f9762f3fc32a74971c7",
      value: null
    }
  };

  GraphQL.Definitions = GraphQL.Definitions || {};
  for (const [key, def] of Object.entries(GRAPHQL_DEFINITIONS)) {
    if (!GraphQL.Definitions[key]) {
      GraphQL.Definitions[key] = def;
    }
  }

  const SPOTIFY_TRACK_GENRES_WORKING = true;
  const SPOTIFY_TRACK_GENRE_MIN_SCORE = 0.05;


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

  function spotifyHex(base62) {
    const INVALID = "00000000000000000000000000000000";
    if (!base62 || base62.length > 22) return INVALID;
    const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let val = BigInt(0);
    for (let i = 0; i < base62.length; i++) {
        const idx = chars.indexOf(base62[i]);
        if (idx === -1) return INVALID;
        val = val * BigInt(62) + BigInt(idx);
    }
    return val.toString(16).padStart(32, "0");
  }

  const hexToBase62 = (hex) => {
    const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let val = BigInt("0x" + hex);
    let base62 = "";
    while (val > 0n) {
        base62 = alphabet[Number(val % 62n)] + base62;
        val /= 62n;
    }
    return base62.padStart(22, "0");
  };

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

  function formatTrackCacheData(trackData) {
      const albumType = trackData.album?.album_type || trackData.albumType || undefined;
      return {
          name: trackData.name,
          album: {
              name: trackData.album?.name,
              id: trackData.album?.id,
              uri: trackData.album?.uri || (trackData.album?.id ? `spotify:album:${trackData.album.id}` : null),
              release_date: trackData.album?.release_date ?? trackData.releaseDate ?? null,
              release_date_precision: trackData.album?.release_date_precision || trackData.datePrecision || null,
              album_type: albumType || 'album',
              ...(trackData.album?.label ? { label: trackData.album.label } : {}),
              ...(Array.isArray(trackData.album?.images) ? { images: trackData.album.images } : {})
          },
          artists: (trackData.artists || []).map(a => ({
              id: a.id,
              name: a.name,
              uri: a.uri || (a.id ? `spotify:artist:${a.id}` : null)
          })),
          duration_ms: trackData.duration_ms,
          popularity: trackData.popularity,
          trackNumber: trackData.trackNumber || trackData.track_number || 0,
          discNumber: trackData.discNumber || trackData.disc_number || 1,
          explicit: (trackData.explicit),
          external_ids: trackData.external_ids || {},
          id: trackData.id,
          uri: trackData.uri || `spotify:track:${trackData.id}`,
          albumType: albumType || 'album'
      };
  }

  function mergeTrackCacheData(existing, incomingRaw, hasExplicitAlbumType = true) {
      const incoming = formatTrackCacheData(incomingRaw);
      if (!existing) return incoming;

      const exAlb = existing.album || {};
      const inAlb: Partial<ReturnType<typeof formatTrackCacheData>["album"]> = incoming.album || {};
      const mergedAlbum = { ...exAlb };
      if (inAlb.id) mergedAlbum.id = inAlb.id;
      if (inAlb.uri) mergedAlbum.uri = inAlb.uri;
      if (inAlb.name) mergedAlbum.name = inAlb.name;
      if (inAlb.label) mergedAlbum.label = inAlb.label;
      if (inAlb.release_date) mergedAlbum.release_date = inAlb.release_date;
      if (inAlb.release_date_precision) mergedAlbum.release_date_precision = inAlb.release_date_precision;
      if (hasExplicitAlbumType && inAlb.album_type) mergedAlbum.album_type = inAlb.album_type;
      else if (exAlb.album_type) mergedAlbum.album_type = exAlb.album_type;
      else if (inAlb.album_type) mergedAlbum.album_type = inAlb.album_type;
      if (Array.isArray(inAlb.images) && inAlb.images.length > 0) mergedAlbum.images = inAlb.images;
      else if (Array.isArray(exAlb.images)) mergedAlbum.images = exAlb.images;
      else if (Array.isArray(inAlb.images)) mergedAlbum.images = inAlb.images;

      const mergedExtIds = { ...(existing.external_ids || {}) };
      if (incoming.external_ids) {
          for (const [k, v] of Object.entries<ClientData>(incoming.external_ids)) {
              if (v !== undefined && v !== null && v !== '') mergedExtIds[k] = v;
          }
      }

      const finalAlbumType = (hasExplicitAlbumType && incoming.albumType)
          ? incoming.albumType
          : (existing.albumType || mergedAlbum.album_type || incoming.albumType || 'album');

      return {
          ...existing,
          id: incoming.id || existing.id,
          uri: incoming.uri || existing.uri,
          name: incoming.name || existing.name,
          artists: incoming.artists?.length ? incoming.artists : (existing.artists || []),
          duration_ms: incoming.duration_ms ?? existing.duration_ms,
          popularity: (incoming.popularity !== undefined && incoming.popularity !== null) ? incoming.popularity : existing.popularity,
          trackNumber: incoming.trackNumber > 0 ? incoming.trackNumber : (existing.trackNumber || 0),
          discNumber: incoming.discNumber || existing.discNumber || 1,
          explicit: incoming.explicit || Boolean(existing.explicit),
          album: mergedAlbum,
          albumType: finalAlbumType,
          external_ids: mergedExtIds
      };
  }

  function getPrimaryArtistName(track) {
      let artistName = track.artistName;
      if (!artistName && track.artists && track.artists.length > 0) {
          artistName = track.artists[0]?.name;
      }
      if (!artistName && track.allArtists) {
          artistName = track.allArtists.split(',')[0].trim();
      }
      if (artistName && artistName.includes(';')) {
          artistName = artistName.split(';')[0].trim();
      }
      return artistName ? artistName.trim() : null;
  }

  function normalizeArtistNames(artists) {
    if (!artists || artists.length === 0) return "Unknown Artist";

    const firstArtistName = artists[0].name || "";

    if (firstArtistName.includes(';')) {
        const uniqueArtists = [...new Set<ClientData>(firstArtistName.split(';').map(a => a.trim()))];
        return uniqueArtists.join(', ');
    }

    return artists.map(artist => artist.name).join(", ");
  }

  function isTrackItemPlayable(track) {
    if (!track) return true;
    if (track.isPlayable === false || track.is_playable === false || track.playable === false || track.playability?.playable === false) return false;
    const inner = track.track;
    if (inner && (inner.isPlayable === false || inner.is_playable === false || inner.playable === false || inner.playability?.playable === false)) return false;
    return true;
  }

  function getPlayCountSortValue(track) {
    if (!track) return null;
    if (track.uri && Spicetify.URI.isLocal(track.uri)) return null;
    const raw = track.playCount !== undefined ? track.playCount : track.playcount;
    if (raw === null || raw === undefined || raw === "N/A" || raw === "_" || raw === "―") return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    if (n === 0) return isTrackItemPlayable(track) ? 0 : null;
    return n;
  }

  function compareNullableNumeric(aVal, bVal, isAsc) {
    const hasA = typeof aVal === 'number' && Number.isFinite(aVal);
    const hasB = typeof bVal === 'number' && Number.isFinite(bVal);
    if (!hasA && !hasB) return 0;
    if (!hasA) return 1;
    if (!hasB) return -1;
    return isAsc ? aVal - bVal : bVal - aVal;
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


  const spMath = {
    dot: (a, b) => a.reduce((sum, val, i) => sum + val * b[i], 0),
    norm: (a) => Math.sqrt(a.reduce((sum, val) => sum + val * val, 0)),
    normalize: (vec) => {
      const n = spMath.norm(vec);
      return n === 0 ? vec.map(() => 0) : vec.map(v => v / n);
    },
    mean: (data, weights = null) => {
      if (data.length === 0) return [];
      const d = data[0].length;
      const n = data.length;
      const mu = new Array(d).fill(0);
      let wSum = 0;
      for(let i=0; i<n; i++){
          const w = weights ? weights[i] : 1;
          wSum += w;
          for(let j=0; j<d; j++) mu[j] += data[i][j] * w;
      }
      return wSum > 0 ? mu.map(x => x / wSum) : mu;
    },
    covariance: (centeredData, weights = null) => {
      const n = centeredData.length;
      const d = centeredData[0].length;
      const cov = Array.from({length: d}, () => new Array(d).fill(0));
      let wSum = 0;
      for (let i = 0; i < n; i++) wSum += weights ? weights[i] : 1;
      const denom = Math.max(1e-9, wSum > 1 ? wSum - 1 : wSum);
      for (let i = 0; i < n; i++) {
          const w = (weights ? weights[i] : 1) / denom;
          for (let r = 0; r < d; r++) {
              for (let c = 0; c < d; c++) {
                  cov[r][c] += (centeredData[i][r] * centeredData[i][c]) * w;
              }
          }
      }
      return cov;
    },
    powerIteration: (matrix, iters = 100) => {
      const n = matrix.length;
      let vec = spMath.normalize(new Array(n).fill(0).map((_, i) => 1 / Math.sqrt(i + 1)));
      for (let i = 0; i < iters; i++) {
          const nextVec = new Array(n).fill(0);
          for (let r = 0; r < n; r++) {
              for (let c = 0; c < n; c++) {
                  nextVec[r] += matrix[r][c] * vec[c];
              }
          }
          vec = spMath.normalize(nextVec);
      }
      return vec;
    },
    pca: (data, targetVariance = 0.85, maxDims = 10, weights = null) => {
      if (!data || data.length === 0) return { projected: [], components: [], mu: [] };
      const d = data[0].length;
      const n = data.length;
      const maxComponents = Math.min(n - 1, d, maxDims);
      if (maxComponents <= 0) return { projected: data.map(() => []), components: [], mu: new Array(d).fill(0) };

      const mu = spMath.mean(data, weights);
      const centered = data.map(v => v.map((x, i) => x - mu[i]));
      let matrix = spMath.covariance(centered, weights);

      const totalVar = matrix.reduce((sum, row, i) => sum + row[i], 0);
      if (totalVar <= 1e-10) return { projected: data.map(() => new Array(1).fill(0)), components: [new Array(d).fill(1/Math.sqrt(d))], mu };

      const components = [];
      let explainedVar = 0;

      for (let i = 0; i < maxComponents; i++) {
          let vec = spMath.powerIteration(matrix);
          components.push(vec);
          const lambda = spMath.dot(vec, matrix.map(row => spMath.dot(row, vec)));
          explainedVar += lambda;
          matrix = matrix.map((row, r) => row.map((val, c) => val - lambda * vec[r] * vec[c]));
          if (explainedVar / totalVar >= targetVariance) break;
      }

      const projected = centered.map(v => components.map(c => spMath.dot(v, c)));
      return { projected, components, mu };
    },
    pmi: (jointProb, probA, probB) => {
      if (jointProb <= 0 || probA <= 0 || probB <= 0) return 0;
      return Math.max(0, Math.log2(jointProb / (probA * probB)));
    },
    getNormalizedEntropy: (distribution) => {
      if (!distribution || distribution.length < 2) return 0;
      let sum = distribution.reduce((a, b) => a + b, 0);
      if (sum === 0) return 0;
      let entropy = 0;
      for (const p of distribution) {
          const prob = p / sum;
          if (prob > 0) entropy -= prob * Math.log2(prob);
      }
      return entropy / Math.log2(distribution.length);
    },
    cosineSimilarity: (vecA, vecB) => {
      const dotProduct = spMath.dot(vecA, vecB);
      const normA = spMath.norm(vecA);
      const normB = spMath.norm(vecB);
      if (normA === 0 || normB === 0) return 0;
      return dotProduct / (normA * normB);
    },
    clamp: (val, min, max) => Math.min(Math.max(val, min), max)
  };

  const spKDE = {
    gaussianKernel: (u) => Math.exp(-0.5 * u * u) / Math.sqrt(2 * Math.PI),
    estimate1D: (dataWeights, bandwidth, bins = 20, minVal = 0, maxVal = 1) => {
      const densities = new Array(bins).fill(0);
      const range = maxVal - minVal;
      for (let b = 0; b < bins; b++) {
          const x = minVal + ((b + 0.5) / bins) * range;
          let density = 0;
          let sumWeight = 0;
          for (const item of dataWeights) {
              const v = item.val;
              const u = (x - v) / bandwidth;
              const uLeft = (x - (2 * minVal - v)) / bandwidth;
              const uRight = (x - (2 * maxVal - v)) / bandwidth;
              density += item.weight * (spKDE.gaussianKernel(u) + spKDE.gaussianKernel(uLeft) + spKDE.gaussianKernel(uRight));
              sumWeight += item.weight;
          }
          densities[b] = sumWeight > 0 ? density / (sumWeight * bandwidth) : 0;
      }
      return densities;
    },
    estimate2D: (dataWeights, bandwidth, bins = 20, minVal = 0, maxVal = 1) => {
      const grid = Array.from({length: bins}, () => new Array(bins).fill(0));
      const n = dataWeights.length;
      if (n === 0) return grid;
      const range = maxVal - minVal;
      let sumWeight = 0;
      for (let i = 0; i < n; i++) sumWeight += dataWeights[i].weight;
      if (sumWeight <= 0) return grid;
      const normFactor = 1 / (sumWeight * bandwidth * bandwidth);

      const kYTable = Array.from({length: bins}, (_, by) => {
          const y = minVal + ((by + 0.5) / bins) * range;
          const arr = new Float64Array(n);
          for (let i = 0; i < n; i++) {
              const vy = dataWeights[i].y;
              const uy = (y - vy) / bandwidth;
              const uyL = (y - (2 * minVal - vy)) / bandwidth;
              const uyR = (y - (2 * maxVal - vy)) / bandwidth;
              arr[i] = spKDE.gaussianKernel(uy) + spKDE.gaussianKernel(uyL) + spKDE.gaussianKernel(uyR);
          }
          return arr;
      });

      const kXBuf = new Float64Array(n);
      for (let bx = 0; bx < bins; bx++) {
          const x = minVal + ((bx + 0.5) / bins) * range;
          for (let i = 0; i < n; i++) {
              const vx = dataWeights[i].x;
              const ux = (x - vx) / bandwidth;
              const uxL = (x - (2 * minVal - vx)) / bandwidth;
              const uxR = (x - (2 * maxVal - vx)) / bandwidth;
              kXBuf[i] = (spKDE.gaussianKernel(ux) + spKDE.gaussianKernel(uxL) + spKDE.gaussianKernel(uxR)) * dataWeights[i].weight;
          }
          for (let by = 0; by < bins; by++) {
              const kY = kYTable[by];
              let density = 0;
              for (let i = 0; i < n; i++) density += kXBuf[i] * kY[i];
              grid[bx][by] = density * normFactor;
          }
      }
      return grid;
    }
  };

  class spDiagonalGMM {
    declare k: number;
    declare maxIters: number;
    declare tol: number;
    declare bic: number;
    declare means: Array<Array<number>>;
    declare vars: Array<Array<number>>;
    declare weights: Array<number>;
    constructor(k: number, maxIters = 50, tol = 1e-4) {
      this.k = k;
      this.maxIters = maxIters;
      this.tol = tol;
      this.bic = Infinity;
    }
    fit(data: ReadonlyArray<ReadonlyArray<number>>, weights: ArrayLike<number> | null = null) {
      const n = data.length;
      if (n === 0) return false;
      const d = data[0].length;
      if (n < this.k) this.k = 1;

      let normW = null;
      if (weights && weights.length === n) {
          let wSum = 0;
          for (let i = 0; i < n; i++) wSum += weights[i];
          if (wSum > 0) {
              const scale = n / wSum;
              normW = new Float64Array(n);
              for (let i = 0; i < n; i++) normW[i] = weights[i] * scale;
          }
      }

      this.means = [];
      this.vars = [];
      this.weights = new Array(this.k).fill(1/this.k);

      const sortedIndices = Array.from({ length: n }, (_, i) => i).sort((a, b) => data[a][0] - data[b][0]);
      for (let i = 0; i < this.k; i++) {
          const sliceStart = Math.floor((i * n) / this.k);
          const sliceEnd = Math.max(sliceStart + 1, Math.floor(((i + 1) * n) / this.k));
          const mean = new Array(d).fill(0);
          let sliceWSum = 0;
          for (let s = sliceStart; s < sliceEnd; s++) {
              const idx = sortedIndices[s];
              const w = normW ? normW[idx] : 1;
              sliceWSum += w;
              for (let dim = 0; dim < d; dim++) mean[dim] += data[idx][dim] * w;
          }
          if (sliceWSum > 0) {
              for (let dim = 0; dim < d; dim++) mean[dim] /= sliceWSum;
          } else {
              const qIdx = sortedIndices[Math.floor((i + 0.5) * n / this.k)];
              for (let dim = 0; dim < d; dim++) mean[dim] = data[qIdx][dim];
          }
          if (i > 0 && this.means.some(m => m.every((v, idx) => Math.abs(v - mean[idx]) < 1e-4))) {
              mean[0] += (i * 0.01);
          }
          this.means.push(mean);
          this.vars.push(new Array(d).fill(0.05));
      }

      let logLikelihood = -Infinity;
      const resps = Array.from({ length: n }, () => new Float64Array(this.k));
      const logWeights = new Float64Array(this.k);
      const invTwoVars = Array.from({ length: this.k }, () => new Float64Array(d));
      const logVarConsts = Array.from({ length: this.k }, () => new Float64Array(d));

      for (let iter = 0; iter < this.maxIters; iter++) {
          for (let j = 0; j < this.k; j++) {
              logWeights[j] = Math.log(this.weights[j] + 1e-10);
              for (let dim = 0; dim < d; dim++) {
                  const var_ = this.vars[j][dim] + 1e-6;
                  invTwoVars[j][dim] = 1 / (2 * var_);
                  logVarConsts[j][dim] = -0.5 * Math.log(2 * Math.PI * var_);
              }
          }

          let iterLL = 0;
          for (let i = 0; i < n; i++) {
              const row = resps[i];
              const dataI = data[i];
              let maxLogP = -Infinity;
              for (let j = 0; j < this.k; j++) {
                  let logP = logWeights[j];
                  const meanJ = this.means[j];
                  const invVarJ = invTwoVars[j];
                  const logConstJ = logVarConsts[j];
                  for (let dim = 0; dim < d; dim++) {
                      const diff = dataI[dim] - meanJ[dim];
                      logP += logConstJ[dim] - (diff * diff) * invVarJ[dim];
                  }
                  row[j] = logP;
                  if (logP > maxLogP) maxLogP = logP;
              }
              let sumP = 0;
              for (let j = 0; j < this.k; j++) {
                  row[j] = Math.exp(row[j] - maxLogP);
                  sumP += row[j];
              }
              const wI = normW ? normW[i] : 1;
              iterLL += wI * (maxLogP + Math.log(sumP + 1e-10));

              if (sumP === 0) {
                  for (let j = 0; j < this.k; j++) row[j] = 1 / this.k;
              } else {
                  const invSum = 1 / sumP;
                  for (let j = 0; j < this.k; j++) row[j] *= invSum;
              }
          }

          if (Math.abs(iterLL - logLikelihood) < this.tol) break;
          logLikelihood = iterLL;

          const Nk = new Array(this.k).fill(1e-10);
          for (let i = 0; i < n; i++) {
              const row = resps[i];
              const wI = normW ? normW[i] : 1;
              for (let j = 0; j < this.k; j++) Nk[j] += row[j] * wI;
          }

          for (let j = 0; j < this.k; j++) {
              this.weights[j] = Nk[j] / n;
              const invNk = 1 / Nk[j];
              for (let dim = 0; dim < d; dim++) {
                  let sumMu = 0;
                  for (let i = 0; i < n; i++) {
                      const wI = normW ? normW[i] : 1;
                      sumMu += resps[i][j] * wI * data[i][dim];
                  }
                  this.means[j][dim] = sumMu * invNk;

                  let sumVar = 0;
                  for (let i = 0; i < n; i++) {
                      const wI = normW ? normW[i] : 1;
                      const diff = data[i][dim] - this.means[j][dim];
                      sumVar += resps[i][j] * wI * diff * diff;
                  }
                  this.vars[j][dim] = Math.max(1e-6, sumVar * invNk);
              }
          }
      }

      const numParams = this.k * d + this.k * d + (this.k - 1);
      this.bic = -2 * logLikelihood + numParams * Math.log(n);
      return true;
    }

    predict(vector) {
      const d = vector.length;
      const resps = [];
      let maxLogP = -Infinity;
      for (let j = 0; j < this.k; j++) {
          let logP = Math.log(this.weights[j] + 1e-10);
          for (let dim = 0; dim < d; dim++) {
              const diff = vector[dim] - this.means[j][dim];
              const var_ = this.vars[j][dim] + 1e-6;
              logP += -0.5 * Math.log(2 * Math.PI * var_) - (diff * diff) / (2 * var_);
          }
          resps.push(logP);
          if (logP > maxLogP) maxLogP = logP;
      }
      let sumP = 0;
      for (let j = 0; j < this.k; j++) {
          resps[j] = Math.exp(resps[j] - maxLogP);
          sumP += resps[j];
      }
      if (sumP === 0) {
          return new Array(this.k).fill(1 / this.k);
      }
      return resps.map(p => p / sumP);
    }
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

  const protoTextDecoder = new TextDecoder();

  const toUint8Array = (raw) => {
    if (!raw) return new Uint8Array(0);
    if (raw instanceof Uint8Array) return raw;
    if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
    return new Uint8Array(Array.isArray(raw) ? raw : Object.values(raw));
  };

  const bytesToHex = (bytes) => {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  };

  const getWebpackService = (id) => {
    const chunk = window.rspackChunk ?? window.webpackChunkclient_web ?? window.rspackChunkclient_web;
    if (!chunk) return null;

    let req = null;
    try {
      const ret = chunk.push([[Symbol()], {}, (r) => { req = r; return r; }]);
      if (!req && typeof ret === "function") req = ret;
    } catch {
      return null;
    }
    if (!req?.m) return null;

    for (const k of Object.keys(req.m)) {
      if (!String(req.m[k]).includes(id)) continue;
      try {
        const mod = req(k);
        if (!mod || typeof mod !== "object") continue;
        const svc = Object.values<ClientData>(mod).find(c => c?.SERVICE_ID === id);
        if (svc) return svc;
      } catch {}
    }
    return null;
  };

  const parseVarint = (obj) => {
    if (!obj) return null;
    const bytes = toUint8Array(obj);
    const len = bytes.length;
    if (len < 2) return null;
    let i = 0;
    const readVarint = () => {
      let val = 0n, shift = 0n;
      while (i < len) {
        const b = bytes[i++];
        val |= BigInt(b & 0x7f) << shift;
        if (!(b & 0x80)) return val;
        shift += 7n;
        if (shift > 63n) return null;
      }
      return null;
    };
    while (i < len) {
      const tagBig = readVarint();
      if (tagBig === null) break;
      const tag = Number(tagBig);
      const field = tag >>> 3;
      const wire = tag & 7;
      if (wire === 0) {
        const vBig = readVarint();
        if (vBig === null) break;
        const v = Number(vBig);
        if (field === 3 && Number.isFinite(v) && v >= 0) return v;
      } else if (wire === 1) {
        if (i + 8 > len) break;
        i += 8;
      } else if (wire === 2) {
        const subLen = Number(readVarint());
        if (!Number.isFinite(subLen) || subLen < 0 || i + subLen > len) break;
        i += subLen;
      } else if (wire === 5) {
        if (i + 4 > len) break;
        i += 4;
      } else {
        break;
      }
    }
    return null;
  };

  const getMetadataClient = () => {
    if (metadataServiceClient) return metadataServiceClient;
    try {
      const plat = Spicetify.Platform;
      const existing = plat?.PlaylistAPI?._metadataExtensionsAPI?._metadataServiceClient
        || plat?.RecentsAPI?.metadataExtensionsAPI?._metadataServiceClient
        || plat?.CurationAPI?._metadataExtensionsAPI?._metadataServiceClient
        || plat?.ShowAPI?._metadataExtensionsAPI?._metadataServiceClient
        || plat?.SmartShuffleEligibilityAPI?._metadataExtensionsAPI?._metadataServiceClient
        || plat?.PlaylistMixingAPI?._metadataExtensionsAPI?._metadataServiceClient;
      if (existing && typeof existing.fetch === "function") {
        metadataServiceClient = existing;
        return metadataServiceClient;
      }

      const MetadataService = getWebpackService("spotify.mdata_esperanto.proto.MetadataService");
      if (!MetadataService) return null;

      const transport = plat?.ProductStateAPI?.productStateApi?.transport
        || plat?.Transport
        || plat?.PlayerAPI?._queue?._client?._transport;
      if (!transport) return null;
      metadataServiceClient = new MetadataService(transport);
    } catch (e) {
      console.error("[BoxsMix] Failed to initialize MetadataService", e);
    }
    return metadataServiceClient;
  };

  async function fetchPlayCountsBatchNew(uris) {
    const client = getMetadataClient();
    if (!client) throw new Error("Metadata client not available");

    const validUris = uris.filter(uri => uri && uri.startsWith("spotify:track:"));
    if (validUris.length === 0) return new Map();

    const response = await fetchMetadataWithTimeout(client, {
      extensionQuery: [{ extensionKind: 185, entityUri: validUris }],
    });

    const results = new Map();
    const ext = response?.extension?.find(e => e.extensionKind === 185) || response?.extension?.[0];
    if (ext?.entityExtension) {
      ext.entityExtension.forEach(item => {
        const status = item?.header?.statusCode;
        if (status !== undefined && status !== 200) return;
        if (item?.header?.isEmpty) return;
        const rawVal = item?.extensionData?.value;
        if (!rawVal) return;
        const parsed = parseVarint(rawVal);
        if (parsed !== null && Number.isFinite(parsed) && parsed >= 0) {
          results.set(item.entityUri, parsed);
        }
      });
    }
    return results;
  }

  const VARIOUS_ARTISTS_URI = "spotify:artist:0LyfQWJT6nXafLPZqxe9Of";

  function parseArtistMonthlyListenersFromExt185(bytes) {
      let i = 0;
      const len = bytes.length;
      const readVarint = () => {
          let val = 0n, shift = 0n;
          while (i < len) {
              const b = bytes[i++];
              val |= BigInt(b & 0x7f) << shift;
              if (!(b & 0x80)) break;
              shift += 7n;
              if (shift > 63n) break;
          }
          return val;
      };
      let monthlyListeners = null;
      let followers = null;
      while (i < len) {
          const tag = Number(readVarint());
          if (!tag || !Number.isFinite(tag)) break;
          const field = tag >>> 3;
          const wire = tag & 7;
          if (wire === 0) {
              const v = Number(readVarint());
              if (Number.isFinite(v) && v >= 0) {
                  if (field === 1) followers = v;
                  else if (field === 4) monthlyListeners = v;
              }
          } else if (wire === 1) {
              if (i + 8 > len) break;
              i += 8;
          } else if (wire === 2) {
              const subLen = Number(readVarint());
              if (!Number.isFinite(subLen) || subLen < 0 || i + subLen > len) break;
              i += subLen;
          } else if (wire === 5) {
              if (i + 4 > len) break;
              i += 4;
          } else {
              break;
          }
      }
      return { monthlyListeners, followers };
  }

  function extractTrackArtistUris(track) {
      const rawUris = [];
      if (Array.isArray(track?.artistUris)) rawUris.push(...track.artistUris);
      if (Array.isArray(track?.artists)) {
          for (const a of track.artists) {
              if (a?.uri) rawUris.push(a.uri);
              else if (a?.id) rawUris.push(`spotify:artist:${a.id}`);
          }
      }
      if (Array.isArray(track?.track?.artists)) {
          for (const a of track.track.artists) {
              if (a?.uri) rawUris.push(a.uri);
              else if (a?.id) rawUris.push(`spotify:artist:${a.id}`);
          }
      }
      const seen = new Set<ClientData>();
      const valid = [];
      for (const u of rawUris) {
          if (typeof u === "string" && u.startsWith("spotify:artist:") && u.split(":")[2] && !seen.has(u)) {
              seen.add(u);
              valid.push(u);
          }
      }
      return valid;
  }

  async function fetchArtistMonthlyListenersBatch(artistUris, onProgress: (progress: number) => void = () => {}) {
      const uniqueUris = [...new Set<ClientData>((artistUris || []).filter(u => typeof u === "string" && u.startsWith("spotify:artist:") && Boolean(u.split(":")[2]) && u !== VARIOUS_ARTISTS_URI))];
      const results = new Map();
      if (uniqueUris.length === 0) {
          onProgress(100);
          return results;
      }

      const uniqueIds = uniqueUris.map(u => u.split(":")[2]);
      const cachedMap = await idb.getMany('artistMonthlyListeners', uniqueIds, CACHE_EXPIRE_ARTIST_LISTENERS);
      const missingUris = [];

      for (let i = 0; i < uniqueUris.length; i++) {
          const uri = uniqueUris[i];
          const val = cachedMap.get(uniqueIds[i]);
          if (typeof val === "number" && !Number.isNaN(val)) {
              results.set(uri, val);
          } else {
              missingUris.push(uri);
          }
      }

      if (missingUris.length === 0) {
          onProgress(100);
          return results;
      }

      const entriesToSave = [];
      const total = uniqueUris.length;
      let resolvedCount = results.size;
      onProgress(Math.floor((resolvedCount / total) * 100));

      const client = getMetadataClient();
      const stillMissing = [];

      if (client) {
          const BATCH_SIZE = 500;
          for (let i = 0; i < missingUris.length; i += BATCH_SIZE) {
              const batch = missingUris.slice(i, i + BATCH_SIZE);
              const batchResolved = new Set<ClientData>();
              try {
                  const response = await fetchMetadataWithTimeout(client, {
                      extensionQuery: [{ extensionKind: 185, entityUri: batch }]
                  });
                  const ext = response?.extension?.find(e => e.extensionKind === 185) || response?.extension?.[0];
                  const items = ext?.entityExtension || [];
                  for (const item of items) {
                      if ((item?.header?.statusCode !== undefined && item.header.statusCode !== 200) || item?.header?.isEmpty || !item.entityUri) continue;
                      const bytes = toUint8Array(item.extensionData?.value);
                      if (bytes.length === 0) continue;
                      const { monthlyListeners, followers } = parseArtistMonthlyListenersFromExt185(bytes);
                      const ml = monthlyListeners !== null ? monthlyListeners : (followers !== null ? 0 : null);
                      if (typeof ml === "number" && !Number.isNaN(ml)) {
                          results.set(item.entityUri, ml);
                          batchResolved.add(item.entityUri);
                          entriesToSave.push({ key: item.entityUri.split(":")[2], val: ml });
                      }
                  }
              } catch (e) {
                  console.warn("[BoxsMix] MetadataService artist monthly listeners batch failed, falling back to GraphQL", e);
              }
              for (const uri of batch) {
                  if (!batchResolved.has(uri)) stillMissing.push(uri);
              }
              resolvedCount = results.size;
              onProgress(Math.min(99, Math.floor((resolvedCount / total) * 100)));
          }
      } else {
          stillMissing.push(...missingUris);
      }

      if (stillMissing.length > 0 && Spicetify.GraphQL?.Request) {
          const aboutDef = Spicetify.GraphQL.Definitions?.queryArtistAboutModal;
          const overviewDef = Spicetify.GraphQL.Definitions?.queryArtistOverview;
          const gqlDefs = [
              aboutDef ? { def: aboutDef, makeVars: (uri) => ({ artistUri: uri }) } : null,
              overviewDef ? { def: overviewDef, makeVars: (uri) => ({ uri, locale: Spicetify.Locale?.getLocale?.() || "en", includePrerelease: false }) } : null
          ].filter(Boolean);
          if (gqlDefs.length > 0) {
              const CONCURRENCY = 8;
              let cursor = 0;
              const worker = async () => {
                  while (cursor < stillMissing.length) {
                      const uri = stillMissing[cursor++];
                      let fetched = false;
                      for (const { def, makeVars } of gqlDefs) {
                          if (fetched) break;
                          for (let attempt = 0; attempt < 2; attempt++) {
                              try {
                                  const res = await Spicetify.GraphQL.Request(def, makeVars(uri));
                                  const ml = res?.data?.artistUnion?.stats?.monthlyListeners;
                                  if (typeof ml === "number" && !Number.isNaN(ml)) {
                                      results.set(uri, ml);
                                      entriesToSave.push({ key: uri.split(":")[2], val: ml });
                                      fetched = true;
                                      break;
                                  }
                                  if (!res?.errors) {
                                      fetched = true;
                                      break;
                                  }
                              } catch (e) {
                                  if (attempt === 0) await wait(350);
                              }
                          }
                      }
                      resolvedCount++;
                      onProgress(Math.min(99, Math.floor((Math.min(resolvedCount, total) / total) * 100)));
                  }
              };
              await Promise.all(Array.from({ length: Math.min(CONCURRENCY, stillMissing.length) }, worker));
          }
      }

      if (entriesToSave.length > 0) {
          await idb.setMany('artistMonthlyListeners', entriesToSave);
      }
      onProgress(100);
      return results;
  }

  async function enrichTracksWithArtistMonthlyListeners(tracks, onProgress: ProgressCallback = () => {}) {
      if (!Array.isArray(tracks) || tracks.length === 0) return [];
      const allArtistUris = [];
      const trackUrisList = tracks.map(t => {
          const uris = extractTrackArtistUris(t).filter(u => u !== VARIOUS_ARTISTS_URI);
          for (const u of uris) allArtistUris.push(u);
          return uris;
      });
      const listenerMap = await fetchArtistMonthlyListenersBatch(allArtistUris, onProgress);
      return tracks.map((track, idx) => {
          const profile = [];
          for (const uri of trackUrisList[idx]) {
              const ml = listenerMap.get(uri);
              if (typeof ml === "number" && !Number.isNaN(ml)) {
                  profile.push({ uri, ml });
              }
          }
          return {
              ...track,
              _origIndex: track._origIndex ?? idx,
              _artistListenerProfile: profile,
              artistMonthlyListeners: profile.length > 0 ? profile[0].ml : null
          };
      });
  }

  function sortTracksByArtistMonthlyListeners(tracks, isAscending = false) {
      if (!Array.isArray(tracks) || tracks.length <= 1) return [...(tracks || [])];

      const profiles = new Map();
      const validArtistSets = [];
      const uriToName = new Map();

      tracks.forEach((t, idx) => {
          const registerArtist = (uri, name) => {
              if (typeof uri === "string" && uri.startsWith("spotify:artist:") && uri !== VARIOUS_ARTISTS_URI && typeof name === "string" && name.trim() && !uriToName.has(uri)) {
                  uriToName.set(uri, name.toLowerCase().trim());
              }
          };
          if (Array.isArray(t?.artists)) {
              for (const a of t.artists) registerArtist(a?.uri || (a?.id ? `spotify:artist:${a.id}` : null), a?.name);
          }
          if (Array.isArray(t?.track?.artists)) {
              for (const a of t.track.artists) registerArtist(a?.uri || (a?.id ? `spotify:artist:${a.id}` : null), a?.name);
          }
          if (Array.isArray(t?.artistUris) && t.artistUris[0] && t.artistName) {
              registerArtist(t.artistUris[0], t.artistName);
          }

          const profile = Array.isArray(t._artistListenerProfile)
              ? t._artistListenerProfile.filter(a => a && a.uri && a.uri !== VARIOUS_ARTISTS_URI && typeof a.ml === "number" && !Number.isNaN(a.ml))
              : [];
          profiles.set(t, { profile, origIndex: t._origIndex ?? idx });
          if (profile.length > 0) {
              validArtistSets.push(new Set<ClientData>(profile.map(a => a.uri)));
          }
      });

      let commonArtistUris = new Set<ClientData>();
      if (validArtistSets.length >= 2) {
          commonArtistUris = new Set<ClientData>(validArtistSets[0]);
          for (let i = 1; i < validArtistSets.length && commonArtistUris.size > 0; i++) {
              for (const uri of commonArtistUris) {
                  if (!validArtistSets[i].has(uri)) commonArtistUris.delete(uri);
              }
          }
      }

      const isSharedArtistContext = commonArtistUris.size > 0;
      const sortKeyMap = new Map();

      tracks.forEach((t) => {
          const { profile, origIndex } = profiles.get(t);
          if (profile.length === 0) {
              sortKeyMap.set(t, { hasData: false, origIndex });
              return;
          }

          if (isSharedArtistContext) {
              const commonEntries = profile.filter(a => commonArtistUris.has(a.uri));
              const otherEntries = profile.filter(a => !commonArtistUris.has(a.uri));
              const baselineML = Math.max(...commonEntries.map(a => a.ml));

              if (otherEntries.length === 0) {
                  sortKeyMap.set(t, {
                      hasData: true,
                      primaryML: baselineML,
                      primaryGroupKey: "__common__",
                      secondaryMLs: [],
                      baselineML,
                      collabGroupKey: "",
                      origIndex
                  });
              } else {
                  const sortedOthers = [...otherEntries].sort((x, y) => (y.ml - x.ml) || x.uri.localeCompare(y.uri));
                  sortKeyMap.set(t, {
                      hasData: true,
                      primaryML: sortedOthers[0].ml,
                      primaryGroupKey: `${uriToName.get(sortedOthers[0].uri) || ""}\0${sortedOthers[0].uri}`,
                      secondaryMLs: sortedOthers.slice(1).map(a => a.ml),
                      baselineML,
                      collabGroupKey: sortedOthers.map(a => a.uri).join("|"),
                      origIndex
                  });
              }
          } else {
              const primary = profile[0];
              const others = profile.slice(1).sort((x, y) => (y.ml - x.ml) || x.uri.localeCompare(y.uri));
              sortKeyMap.set(t, {
                  hasData: true,
                  primaryML: primary.ml,
                  primaryGroupKey: `${uriToName.get(primary.uri) || ""}\0${primary.uri}`,
                  secondaryMLs: others.map(a => a.ml),
                  baselineML: primary.ml,
                  collabGroupKey: others.map(a => a.uri).join("|"),
                  origIndex
              });
          }
      });

      const dir = isAscending ? 1 : -1;

      return [...tracks].sort((a, b) => {
          const ka = sortKeyMap.get(a);
          const kb = sortKeyMap.get(b);

          if (!ka.hasData && !kb.hasData) return ka.origIndex - kb.origIndex;
          if (!ka.hasData) return 1;
          if (!kb.hasData) return -1;

          if (ka.primaryML !== kb.primaryML) {
              return (ka.primaryML - kb.primaryML) * dir;
          }

          if (ka.primaryGroupKey !== kb.primaryGroupKey) {
              return ka.primaryGroupKey.localeCompare(kb.primaryGroupKey);
          }

          const maxLen = Math.max(ka.secondaryMLs.length, kb.secondaryMLs.length);
          for (let i = 0; i < maxLen; i++) {
              const valA = i < ka.secondaryMLs.length ? ka.secondaryMLs[i] : ka.baselineML;
              const valB = i < kb.secondaryMLs.length ? kb.secondaryMLs[i] : kb.baselineML;
              if (valA !== valB) {
                  return (valA - valB) * dir;
              }
          }

          if (ka.collabGroupKey !== kb.collabGroupKey) {
              return ka.collabGroupKey.localeCompare(kb.collabGroupKey);
          }

          return ka.origIndex - kb.origIndex;
      });
  }

  function inferDatePrecision(dateStr) {
      if (!dateStr || typeof dateStr !== 'string') return null;
      const trimmed = dateStr.trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return 'day';
      if (/^\d{4}-\d{2}$/.test(trimmed)) return 'month';
      if (/^\d{4}$/.test(trimmed)) return 'year';
      return null;
  }

  function isStrictlyEarlierDate(candDate, candPrecision, bestDate, bestPrecision) {
      if (!candDate) return false;
      const candTime = new Date(candDate).getTime();
      if (isNaN(candTime)) return false;
      if (!bestDate) return true;
      const bestTime = new Date(bestDate).getTime();
      if (isNaN(bestTime)) return true;
      if (candTime >= bestTime) return false;
      const rank = { year: 1, month: 2, day: 3 };
      const cPrec = candPrecision || inferDatePrecision(candDate) || 'day';
      const bPrec = bestPrecision || inferDatePrecision(bestDate) || 'day';
      if (rank[cPrec] < rank[bPrec]) {
          const cMatch = String(candDate).match(/^(\d{4})(?:-(\d{2}))?/);
          const bMatch = String(bestDate).match(/^(\d{4})(?:-(\d{2}))?/);
          if (cMatch && bMatch) {
              if (cPrec === 'year' && cMatch[1] === bMatch[1]) return false;
              if (cPrec === 'month' && cMatch[1] === bMatch[1] && cMatch[2] && cMatch[2] === bMatch[2]) return false;
          }
      }
      return true;
  }

  function parseDateProtobuf(rawBytes) {
      const bytes = toUint8Array(rawBytes);
      let year = null, month = null, day = null;
      let i = 0;
      const len = bytes.length;
      const readVarint = () => {
          let val = 0n, shift = 0n;
          while (i < len) {
              const b = bytes[i++];
              val |= BigInt(b & 0x7f) << shift;
              if (!(b & 0x80)) return val;
              shift += 7n;
              if (shift > 63n) return null;
          }
          return null;
      };
      while (i < len) {
          const tagBig = readVarint();
          if (tagBig === null) break;
          const tag = Number(tagBig);
          const field = tag >>> 3;
          const wire = tag & 7;
          if (wire !== 0) break;
          const vBig = readVarint();
          if (vBig === null) break;
          const decoded = Number((vBig >> 1n) ^ -(vBig & 1n));
          if (field === 1) year = decoded;
          else if (field === 2) month = decoded;
          else if (field === 3) day = decoded;
      }
      if (year) {
          return {
              date: `${year}-${String(month || 1).padStart(2, '0')}-${String(day || 1).padStart(2, '0')}`,
              precision: day ? 'day' : (month ? 'month' : 'year')
          };
      }
      return null;
  }

  function extractCoreMetadataFromExtKind10(rawBytes, fallbackTrackId = null) {
      const bytes = toUint8Array(rawBytes);
      const len = bytes.length;
      let pos = 0;
      const readVarint = (limit = len) => {
          let val = 0n, shift = 0n;
          while (pos < limit) {
              const b = bytes[pos++];
              val |= BigInt(b & 0x7f) << shift;
              if (!(b & 0x80)) return val;
              shift += 7n;
              if (shift > 63n) return null;
          }
          return null;
      };
      const decodeSint = (vBig) => Number((vBig >> 1n) ^ -(vBig & 1n));
      const skipWire = (wire, limit = len) => {
          if (wire === 0) {
              if (readVarint(limit) === null) return false;
          } else if (wire === 1) {
              if (pos + 8 > limit) return false;
              pos += 8;
          } else if (wire === 2) {
              const lBig = readVarint(limit);
              if (lBig === null) return false;
              const l = Number(lBig);
              if (!Number.isFinite(l) || l < 0 || pos + l > limit) return false;
              pos += l;
          } else if (wire === 5) {
              if (pos + 4 > limit) return false;
              pos += 4;
          } else {
              return false;
          }
          return true;
      };
      const parseImageGroup = (groupEnd) => {
          const images = [];
          while (pos < groupEnd) {
              const gTagBig = readVarint(groupEnd);
              if (!gTagBig) break;
              const gTag = Number(gTagBig);
              const gField = gTag >>> 3;
              const gWire = gTag & 7;
              if (gField === 1 && gWire === 2) {
                  const iLenBig = readVarint(groupEnd);
                  if (iLenBig === null) break;
                  const iLen = Number(iLenBig);
                  if (iLen < 0 || pos + iLen > groupEnd) break;
                  const imgEnd = pos + iLen;
                  let fileHex = null, width = 0, height = 0;
                  while (pos < imgEnd) {
                      const imTagBig = readVarint(imgEnd);
                      if (!imTagBig) break;
                      const imTag = Number(imTagBig);
                      const imField = imTag >>> 3;
                      const imWire = imTag & 7;
                      if (imField === 1 && imWire === 2) {
                          const fLenBig = readVarint(imgEnd);
                          if (fLenBig === null) break;
                          const fLen = Number(fLenBig);
                          if (fLen < 0 || pos + fLen > imgEnd) break;
                          fileHex = bytesToHex(bytes.subarray(pos, pos + fLen));
                          pos += fLen;
                      } else if ((imField === 3 || imField === 4) && imWire === 0) {
                          const vBig = readVarint(imgEnd);
                          if (vBig === null) break;
                          const dim = decodeSint(vBig);
                          if (imField === 3) width = dim;
                          else height = dim;
                      } else if (!skipWire(imWire, imgEnd)) {
                          break;
                      }
                  }
                  pos = imgEnd;
                  if (fileHex) images.push({ url: `https://i.scdn.co/image/${fileHex}`, width, height });
              } else if (!skipWire(gWire, groupEnd)) {
                  break;
              }
          }
          pos = groupEnd;
          images.sort((a, b) => (b.width || 0) - (a.width || 0));
          return images;
      };

      let id = null;
      let name = null;
      let isrc = null;
      let releaseDate = null;
      let datePrecision = null;
      let albumTypeEnum = 1;
      let albumId = null;
      let albumName = null;
      let albumLabel = null;
      let albumImages = [];
      let trackNumber = 0;
      let discNumber = 1;
      let durationMs = null;
      let popularity = null;
      let explicit = false;
      let hasLyrics = false;
      const artists = [];
      const currentYear = new Date().getFullYear();

      try {
          while (pos < len) {
              const tagBig = readVarint(len);
              if (!tagBig) break;
              const tag = Number(tagBig);
              const field = tag >>> 3;
              const wire = tag & 7;

              if (field === 1 && wire === 2) {
                  const fLen = Number(readVarint(len));
                  if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > len) break;
                  if (fLen === 16) id = hexToBase62(bytesToHex(bytes.subarray(pos, pos + fLen)));
                  pos += fLen;
              } else if (field === 2 && wire === 2) {
                  const fLen = Number(readVarint(len));
                  if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > len) break;
                  name = protoTextDecoder.decode(bytes.subarray(pos, pos + fLen));
                  pos += fLen;
              } else if (field === 3 && wire === 2) {
                  const aLen = Number(readVarint(len));
                  if (!Number.isFinite(aLen) || aLen < 0 || pos + aLen > len) break;
                  const albumEnd = pos + aLen;
                  while (pos < albumEnd) {
                      const aTagBig = readVarint(albumEnd);
                      if (!aTagBig) break;
                      const aTag = Number(aTagBig);
                      const aField = aTag >>> 3;
                      const aWire = aTag & 7;

                      if (aField === 1 && aWire === 2) {
                          const gLen = Number(readVarint(albumEnd));
                          if (!Number.isFinite(gLen) || gLen < 0 || pos + gLen > albumEnd) break;
                          if (gLen === 16) albumId = hexToBase62(bytesToHex(bytes.subarray(pos, pos + gLen)));
                          pos += gLen;
                      } else if (aField === 2 && aWire === 2) {
                          const nLen = Number(readVarint(albumEnd));
                          if (!Number.isFinite(nLen) || nLen < 0 || pos + nLen > albumEnd) break;
                          albumName = protoTextDecoder.decode(bytes.subarray(pos, pos + nLen));
                          pos += nLen;
                      } else if (aField === 4 && aWire === 0) {
                          const vBig = readVarint(albumEnd);
                          if (vBig === null) break;
                          albumTypeEnum = Number(vBig);
                      } else if (aField === 5 && aWire === 2) {
                          const lLen = Number(readVarint(albumEnd));
                          if (!Number.isFinite(lLen) || lLen < 0 || pos + lLen > albumEnd) break;
                          albumLabel = protoTextDecoder.decode(bytes.subarray(pos, pos + lLen));
                          pos += lLen;
                      } else if (aField === 6 && aWire === 2) {
                          const dLen = Number(readVarint(albumEnd));
                          if (!Number.isFinite(dLen) || dLen < 0 || pos + dLen > albumEnd) break;
                          const dBytes = bytes.subarray(pos, pos + dLen);
                          pos += dLen;
                          if (!releaseDate) {
                              const parsed = parseDateProtobuf(dBytes);
                              if (parsed?.date) {
                                  const y = parseInt(parsed.date.split('-')[0], 10);
                                  if (y >= 1800 && y <= currentYear + 2) {
                                      releaseDate = parsed.date;
                                      datePrecision = parsed.precision;
                                  }
                              }
                          }
                      } else if (aField === 17 && aWire === 2) {
                          const cLen = Number(readVarint(albumEnd));
                          if (!Number.isFinite(cLen) || cLen < 0 || pos + cLen > albumEnd) break;
                          albumImages = parseImageGroup(pos + cLen);
                      } else if (!skipWire(aWire, albumEnd)) {
                          break;
                      }
                  }
                  pos = albumEnd;
              } else if (field === 4 && wire === 2) {
                  const arLen = Number(readVarint(len));
                  if (!Number.isFinite(arLen) || arLen < 0 || pos + arLen > len) break;
                  const arEnd = pos + arLen;
                  let arId = null, arName = null;
                  while (pos < arEnd) {
                      const arTagBig = readVarint(arEnd);
                      if (!arTagBig) break;
                      const arTag = Number(arTagBig);
                      const arField = arTag >>> 3;
                      const arWire = arTag & 7;
                      if (arField === 1 && arWire === 2) {
                          const gLen = Number(readVarint(arEnd));
                          if (!Number.isFinite(gLen) || gLen < 0 || pos + gLen > arEnd) break;
                          if (gLen === 16) arId = hexToBase62(bytesToHex(bytes.subarray(pos, pos + gLen)));
                          pos += gLen;
                      } else if (arField === 2 && arWire === 2) {
                          const nLen = Number(readVarint(arEnd));
                          if (!Number.isFinite(nLen) || nLen < 0 || pos + nLen > arEnd) break;
                          arName = protoTextDecoder.decode(bytes.subarray(pos, pos + nLen));
                          pos += nLen;
                      } else if (!skipWire(arWire, arEnd)) {
                          break;
                      }
                  }
                  pos = arEnd;
                  if (arId || arName) {
                      artists.push({ id: arId, name: arName, uri: arId ? `spotify:artist:${arId}` : null });
                  }
              } else if (field === 5 && wire === 0) {
                  const vBig = readVarint(len);
                  if (vBig === null) break;
                  trackNumber = decodeSint(vBig);
              } else if (field === 6 && wire === 0) {
                  const vBig = readVarint(len);
                  if (vBig === null) break;
                  discNumber = decodeSint(vBig) || 1;
              } else if (field === 7 && wire === 0) {
                  const vBig = readVarint(len);
                  if (vBig === null) break;
                  durationMs = decodeSint(vBig);
              } else if (field === 8 && wire === 0) {
                  const vBig = readVarint(len);
                  if (vBig === null) break;
                  const p = decodeSint(vBig);
                  if (Number.isFinite(p) && p >= 0 && p <= 100) popularity = p;
              } else if (field === 9 && wire === 0) {
                  const vBig = readVarint(len);
                  if (vBig === null) break;
                  explicit = vBig !== 0n;
              } else if (field === 10 && wire === 2) {
                  const eLen = Number(readVarint(len));
                  if (!Number.isFinite(eLen) || eLen < 0 || pos + eLen > len) break;
                  const extEnd = pos + eLen;
                  let extType = null, extVal = null;
                  while (pos < extEnd) {
                      const eTagBig = readVarint(extEnd);
                      if (!eTagBig) break;
                      const eTag = Number(eTagBig);
                      const eField = eTag >>> 3;
                      const eWire = eTag & 7;
                      if ((eField === 1 || eField === 2) && eWire === 2) {
                          const sLen = Number(readVarint(extEnd));
                          if (!Number.isFinite(sLen) || sLen < 0 || pos + sLen > extEnd) break;
                          const s = protoTextDecoder.decode(bytes.subarray(pos, pos + sLen));
                          pos += sLen;
                          if (eField === 1) extType = s;
                          else extVal = s;
                      } else if (!skipWire(eWire, extEnd)) {
                          break;
                      }
                  }
                  pos = extEnd;
                  if (!isrc && extType === "isrc" && extVal) isrc = extVal;
              } else if (field === 18 && wire === 0) {
                  const vBig = readVarint(len);
                  if (vBig === null) break;
                  hasLyrics = vBig !== 0n;
              } else if (!skipWire(wire, len)) {
                  break;
              }
          }
      } catch {}

      const ALBUM_TYPE_MAP = { 1: "album", 2: "single", 3: "compilation", 4: "ep" };
      const albumType = ALBUM_TYPE_MAP[albumTypeEnum] || "album";
      const finalId = id || fallbackTrackId;
      const finalPopularity = (popularity !== null) ? popularity : ((pos >= len && (id || name)) ? 0 : null);

      return {
          id: finalId,
          uri: finalId ? `spotify:track:${finalId}` : null,
          name,
          isrc,
          releaseDate,
          datePrecision,
          albumType,
          popularity: finalPopularity,
          explicit,
          trackNumber,
          discNumber,
          duration_ms: durationMs,
          has_lyrics: hasLyrics,
          album: {
              id: albumId,
              uri: albumId ? `spotify:album:${albumId}` : null,
              name: albumName,
              label: albumLabel,
              album_type: albumType,
              release_date: releaseDate,
              release_date_precision: datePrecision,
              images: albumImages
          },
          artists,
          external_ids: isrc ? { isrc } : {}
      };
  }

  const pendingCoreMetadataFetches = new Map();

  async function fetchCoreMetadataBatch(uris, options: { requireFull?: boolean; isCancelled?: () => boolean; onProgress?: ProgressCallback } = {}) {
      const client = getMetadataClient();
      if (!client) throw new Error("Metadata client not available");

      const { requireFull = false, isCancelled = () => false, onProgress = null } = options || {};
      const validUris = [...new Set<ClientData>((uris || []).filter(uri => uri && uri.startsWith("spotify:track:")))];
      if (validUris.length === 0) return new Map();

      const trackIds = validUris.map(u => u.split(':')[2]);
      const cachedMetaMap = await idb.getMany('trackMetadata', trackIds, CACHE_EXPIRE_METADATA);
      if (isCancelled()) return new Map();

      const results = new Map();
      const urisToFetch = [];
      const awaitedInFlight = [];

      validUris.forEach(uri => {
          const id = uri.split(':')[2];
          const meta = cachedMetaMap.get(id);
          const hasPop = meta && meta.popularity !== undefined && meta.popularity !== null;
          const hasFull = !requireFull || (meta?.name && Array.isArray(meta?.artists) && meta.artists.length > 0 && meta?.album?.id && Array.isArray(meta?.album?.images));
          if (meta && meta.album?.album_type && hasPop && hasFull) {
              setExtraColMem('popularity', id, meta.popularity);
              results.set(uri, {
                  id,
                  uri,
                  name: meta.name || null,
                  isrc: meta.external_ids?.isrc || null,
                  releaseDate: meta.album.release_date || null,
                  datePrecision: meta.album.release_date_precision || null,
                  albumType: meta.album.album_type,
                  popularity: meta.popularity,
                  explicit: Boolean(meta.explicit),
                  trackNumber: meta.trackNumber || 0,
                  discNumber: meta.discNumber || 1,
                  duration_ms: meta.duration_ms ?? null,
                  album: meta.album,
                  artists: meta.artists || [],
                  external_ids: meta.external_ids || {}
              });
          } else if (pendingCoreMetadataFetches.has(uri)) {
              awaitedInFlight.push({ uri, promise: pendingCoreMetadataFetches.get(uri) });
          } else {
              urisToFetch.push(uri);
          }
      });

      const runNetworkBatches = async (targetUris) => {
          const BATCH_SIZE = 1000;
          let processed = 0;
          for (let i = 0; i < targetUris.length; i += BATCH_SIZE) {
              if (isCancelled()) break;
              const batch = targetUris.slice(i, i + BATCH_SIZE);
              const batchPromise = (async () => {
                  const batchMap = new Map();
                  try {
                      const response = await fetchMetadataWithTimeout(client, {
                          extensionQuery: [{ extensionKind: 10, entityUri: batch }],
                      });

                      const ext = response?.extension?.find(e => e.extensionKind === 10) || response?.extension?.[0];
                      if (ext?.entityExtension) {
                          const entriesToSave = [];
                          for (const item of ext.entityExtension) {
                              const status = item?.header?.statusCode;
                              if ((status !== undefined && status !== 200) || item?.header?.isEmpty || !item?.extensionData?.value || !item?.entityUri) continue;
                              const id = item.entityUri.split(':')[2];
                              const extracted = extractCoreMetadataFromExtKind10(item.extensionData.value, id);
                              batchMap.set(item.entityUri, extracted);

                              const existingMeta = cachedMetaMap.get(id);
                              const mergedMeta = mergeTrackCacheData(existingMeta, extracted, Boolean(extracted.albumType));
                              cachedMetaMap.set(id, mergedMeta);
                              if (mergedMeta.popularity !== undefined && mergedMeta.popularity !== null) setExtraColMem('popularity', id, mergedMeta.popularity);
                              entriesToSave.push({ key: id, val: mergedMeta });
                          }
                          if (idb.setMany && entriesToSave.length > 0) {
                              await idb.setMany('trackMetadata', entriesToSave);
                          }
                      }
                  } catch (e) {
                      console.warn("[BoxsMix] fetchCoreMetadataBatch network fetch failed for a batch", e);
                  }
                  return batchMap;
              })();

              for (const u of batch) pendingCoreMetadataFetches.set(u, batchPromise);
              try {
                  const batchMap = await batchPromise;
                  batchMap.forEach((v, k) => results.set(k, v));
              } finally {
                  for (const u of batch) {
                      if (pendingCoreMetadataFetches.get(u) === batchPromise) pendingCoreMetadataFetches.delete(u);
                  }
              }

              processed += batch.length;
              if (onProgress) onProgress(Math.min(100, Math.round((processed / targetUris.length) * 100)));
          }
      };

      const tasks = [];
      if (urisToFetch.length > 0) tasks.push(runNetworkBatches(urisToFetch));
      if (awaitedInFlight.length > 0) {
          tasks.push((async () => {
              const uniquePromises = [...new Set(awaitedInFlight.map(a => a.promise))];
              await Promise.allSettled(uniquePromises);
              const unresolved = [];
              for (const { uri, promise } of awaitedInFlight) {
                  try {
                      const bm = await promise;
                      const val = bm?.get(uri);
                      if (val) { results.set(uri, val); continue; }
                  } catch {}
                  unresolved.push(uri);
              }
              if (unresolved.length > 0 && !isCancelled()) {
                  await runNetworkBatches(unresolved);
              }
          })());
      }

      if (tasks.length > 0) {
          await Promise.all(tasks);
      }
      if (onProgress && !isCancelled()) onProgress(100);
      return results;
  }

  function extractAlbumMetadataFromExtKind9(rawBytes, fallbackAlbumId = null) {
      const bytes = toUint8Array(rawBytes);
      const len = bytes.length;
      let pos = 0;
      const readVarint = (limit = len) => {
          let val = 0n, shift = 0n;
          while (pos < limit) {
              const b = bytes[pos++];
              val |= BigInt(b & 0x7f) << shift;
              if (!(b & 0x80)) return val;
              shift += 7n;
              if (shift > 63n) return null;
          }
          return null;
      };
      const decodeSint = (vBig) => Number((vBig >> 1n) ^ -(vBig & 1n));
      const skipWire = (wire, limit = len) => {
          if (wire === 0) {
              if (readVarint(limit) === null) return false;
          } else if (wire === 1) {
              if (pos + 8 > limit) return false;
              pos += 8;
          } else if (wire === 2) {
              const lBig = readVarint(limit);
              if (lBig === null) return false;
              const l = Number(lBig);
              if (!Number.isFinite(l) || l < 0 || pos + l > limit) return false;
              pos += l;
          } else if (wire === 5) {
              if (pos + 4 > limit) return false;
              pos += 4;
          } else {
              return false;
          }
          return true;
      };

      let id = null;
      let name = null;
      let albumTypeEnum = 1;
      let releaseDate = null;
      let datePrecision = null;
      let popularity = null;
      const trackUris = [];
      const images = [];

      try {
          while (pos < len) {
              const tagBig = readVarint(len);
              if (!tagBig) break;
              const tag = Number(tagBig);
              const field = tag >>> 3;
              const wire = tag & 7;

              if (field === 1 && wire === 2) {
                  const fLen = Number(readVarint(len));
                  if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > len) break;
                  if (fLen === 16) id = hexToBase62(bytesToHex(bytes.subarray(pos, pos + fLen)));
                  pos += fLen;
              } else if (field === 2 && wire === 2) {
                  const fLen = Number(readVarint(len));
                  if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > len) break;
                  name = protoTextDecoder.decode(bytes.subarray(pos, pos + fLen));
                  pos += fLen;
              } else if (field === 4 && wire === 0) {
                  const vBig = readVarint(len);
                  if (vBig === null) break;
                  albumTypeEnum = Number(vBig);
              } else if (field === 6 && wire === 2) {
                  const dLen = Number(readVarint(len));
                  if (!Number.isFinite(dLen) || dLen < 0 || pos + dLen > len) break;
                  const parsed = parseDateProtobuf(bytes.subarray(pos, pos + dLen));
                  pos += dLen;
                  if (parsed?.date) {
                      releaseDate = parsed.date;
                      datePrecision = parsed.precision;
                  }
              } else if (field === 7 && wire === 0) {
                  const vBig = readVarint(len);
                  if (vBig === null) break;
                  const p = decodeSint(vBig);
                  if (Number.isFinite(p) && p >= 0 && p <= 100) popularity = p;
              } else if (field === 11 && wire === 2) {
                  const dLen = Number(readVarint(len));
                  if (!Number.isFinite(dLen) || dLen < 0 || pos + dLen > len) break;
                  const discEnd = pos + dLen;
                  while (pos < discEnd) {
                      const dTagBig = readVarint(discEnd);
                      if (!dTagBig) break;
                      const dTag = Number(dTagBig);
                      const dField = dTag >>> 3;
                      const dWire = dTag & 7;
                      if (dField === 3 && dWire === 2) {
                          const tLen = Number(readVarint(discEnd));
                          if (!Number.isFinite(tLen) || tLen < 0 || pos + tLen > discEnd) break;
                          const trkEnd = pos + tLen;
                          while (pos < trkEnd) {
                              const tTagBig = readVarint(trkEnd);
                              if (!tTagBig) break;
                              const tTag = Number(tTagBig);
                              const tField = tTag >>> 3;
                              const tWire = tTag & 7;
                              if (tField === 1 && tWire === 2) {
                                  const gLen = Number(readVarint(trkEnd));
                                  if (!Number.isFinite(gLen) || gLen < 0 || pos + gLen > trkEnd) break;
                                  if (gLen === 16) trackUris.push(`spotify:track:${hexToBase62(bytesToHex(bytes.subarray(pos, pos + gLen)))}`);
                                  pos += gLen;
                              } else if (!skipWire(tWire, trkEnd)) {
                                  break;
                              }
                          }
                          pos = trkEnd;
                      } else if (!skipWire(dWire, discEnd)) {
                          break;
                      }
                  }
                  pos = discEnd;
              } else if (field === 17 && wire === 2) {
                  const cLen = Number(readVarint(len));
                  if (!Number.isFinite(cLen) || cLen < 0 || pos + cLen > len) break;
                  const groupEnd = pos + cLen;
                  while (pos < groupEnd) {
                      const gTagBig = readVarint(groupEnd);
                      if (!gTagBig) break;
                      const gTag = Number(gTagBig);
                      const gField = gTag >>> 3;
                      const gWire = gTag & 7;
                      if (gField === 1 && gWire === 2) {
                          const iLen = Number(readVarint(groupEnd));
                          if (!Number.isFinite(iLen) || iLen < 0 || pos + iLen > groupEnd) break;
                          const imgEnd = pos + iLen;
                          let fileHex = null, width = 0, height = 0;
                          while (pos < imgEnd) {
                              const imTagBig = readVarint(imgEnd);
                              if (!imTagBig) break;
                              const imTag = Number(imTagBig);
                              const imField = imTag >>> 3;
                              const imWire = imTag & 7;
                              if (imField === 1 && imWire === 2) {
                                  const fLen = Number(readVarint(imgEnd));
                                  if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > imgEnd) break;
                                  fileHex = bytesToHex(bytes.subarray(pos, pos + fLen));
                                  pos += fLen;
                              } else if ((imField === 3 || imField === 4) && imWire === 0) {
                                  const vBig = readVarint(imgEnd);
                                  if (vBig === null) break;
                                  const dim = decodeSint(vBig);
                                  if (imField === 3) width = dim;
                                  else height = dim;
                              } else if (!skipWire(imWire, imgEnd)) {
                                  break;
                              }
                          }
                          pos = imgEnd;
                          if (fileHex) images.push({ url: `https://i.scdn.co/image/${fileHex}`, width, height });
                      } else if (!skipWire(gWire, groupEnd)) {
                          break;
                      }
                  }
                  pos = groupEnd;
              } else if (!skipWire(wire, len)) {
                  break;
              }
          }
      } catch {}

      images.sort((a, b) => (b.width || 0) - (a.width || 0));
      const ALBUM_TYPE_MAP = { 1: "album", 2: "single", 3: "compilation", 4: "ep" };
      return {
          id: id || fallbackAlbumId,
          name,
          albumType: ALBUM_TYPE_MAP[albumTypeEnum] || "album",
          releaseDate,
          datePrecision,
          popularity,
          trackUris,
          images
      };
  }

  async function fetchAlbumMetadataBatch(albumUris) {
      const client = getMetadataClient();
      const results = new Map();
      if (!client) return results;

      const validUris = [...new Set<ClientData>((albumUris || []).filter(u => typeof u === "string" && u.startsWith("spotify:album:")))];
      if (validUris.length === 0) return results;

      const BATCH_SIZE = 500;
      for (let i = 0; i < validUris.length; i += BATCH_SIZE) {
          const batch = validUris.slice(i, i + BATCH_SIZE);
          try {
              const response = await fetchMetadataWithTimeout(client, {
                  extensionQuery: [{ extensionKind: 9, entityUri: batch }]
              });
              const ext = response?.extension?.find(e => e.extensionKind === 9) || response?.extension?.[0];
              if (ext?.entityExtension) {
                  for (const item of ext.entityExtension) {
                      const status = item?.header?.statusCode;
                      if ((status !== undefined && status !== 200) || item?.header?.isEmpty || !item?.extensionData?.value || !item?.entityUri) continue;
                      const albumId = item.entityUri.split(':')[2];
                      results.set(albumId, extractAlbumMetadataFromExtKind9(item.extensionData.value, albumId));
                  }
              }
          } catch (e) {
              console.warn("[BoxsMix] fetchAlbumMetadataBatch failed for a batch", e);
          }
      }
      return results;
  }

  async function fetchAlbumTrackUrisBatch(albumIds) {
      const uniqueIds = [...new Set<ClientData>((albumIds || []).filter(Boolean))];
      const albumTrackUrisMap = new Map();
      if (uniqueIds.length === 0) return albumTrackUrisMap;

      const missingIds = [];
      try {
          const ext9Map = await fetchAlbumMetadataBatch(uniqueIds.map(id => `spotify:album:${id}`));
          for (const albumId of uniqueIds) {
              const meta = ext9Map.get(albumId);
              if (meta?.trackUris?.length > 0) albumTrackUrisMap.set(albumId, meta.trackUris);
              else missingIds.push(albumId);
          }
      } catch {
          missingIds.push(...uniqueIds);
      }

      const CONCURRENCY = 25;
      for (let i = 0; i < missingIds.length; i += CONCURRENCY) {
          const batch = missingIds.slice(i, i + CONCURRENCY);
          await Promise.all(batch.map(async (albumId) => {
              let uris = [];
              try {
                  const hexId = spotifyHex(albumId);
                  const res = await fetchWithSpotifyAuth(
                      `https://spclient.wg.spotify.com/metadata/4/album/${hexId}?market=from_token&alt=json`,
                      { headers: { Accept: "application/json" } },
                      10000
                  );
                  if (res && res.ok) {
                      const body = await res.json();
                      if (body.disc) {
                          for (const disc of body.disc) {
                              if (disc.track) {
                                  for (const track of disc.track) {
                                      if (track.gid) uris.push(`spotify:track:${hexToBase62(track.gid)}`);
                                  }
                              }
                          }
                      }
                  }
              } catch {}
              if (uris.length === 0) {
                  try {
                      const fallbackTracks = await getAlbumTracks(albumId);
                      if (fallbackTracks) uris = fallbackTracks.map(t => t.uri);
                  } catch {}
              }
              if (uris.length > 0) albumTrackUrisMap.set(albumId, uris);
          }));
      }
      return albumTrackUrisMap;
  }

  async function fetchReleaseDatesBatchNew(uris) {
      const coreMetaMap = await fetchCoreMetadataBatch(uris);
      const results = new Map();
      coreMetaMap.forEach((val, uri) => {
          if (val && val.releaseDate) {
              results.set(uri, val.releaseDate);
          }
      });
      return results;
  }

  async function getLikedIsrcsSet(likedSongs, updateProgress: (progress: string) => void = () => {}) {
      const likedTrackIds = likedSongs.map(s => Spicetify.URI.isLocal(s.uri) ? null : s.uri.split(':')[2]).filter(Boolean);
      const cachedLikedMetadata = await idb.getMany('trackMetadata', likedTrackIds, CACHE_EXPIRE_METADATA);
      const likedIsrcSet = new Set<ClientData>();
      const missingLikedIds = [];

      likedTrackIds.forEach(id => {
          const meta = cachedLikedMetadata.get(id);
          if (meta && meta.external_ids && meta.external_ids.isrc) {
              likedIsrcSet.add(meta.external_ids.isrc);
          } else {
              missingLikedIds.push(id);
          }
      });

      if (missingLikedIds.length > 0) {
          let processed = 0;
          for (let i = 0; i < missingLikedIds.length; i += 1000) {
              const batchIds = missingLikedIds.slice(i, i + 1000);
              const batchUris = batchIds.map(id => `spotify:track:${id}`);
              try {
                  const res = await fetchCoreMetadataBatch(batchUris);
                  res.forEach((val, uri) => {
                      if (val && val.isrc) {
                          likedIsrcSet.add(val.isrc);
                      }
                  });
              } catch(e){}
              processed += batchIds.length;
              updateProgress(`Liked ISRCs ${Math.floor((processed / missingLikedIds.length) * 100)}%`);
          }
      }
      return likedIsrcSet;
  }

  async function getSpotifyAccessToken(forceRefresh = false) {
      const now = Date.now();
      if (!forceRefresh && cachedSpotifyAccessToken && now < cachedSpotifyAccessTokenExp - 30000) {
          return cachedSpotifyAccessToken;
      }
      if (internalTokenRefreshPromise) {
          try {
              const awaited = await internalTokenRefreshPromise;
              if (awaited) return awaited;
          } catch {}
      }

      internalTokenRefreshPromise = (async () => {
          const withTimeout = (promise, ms) => Promise.race([
              promise,
              new Promise((_, rej) => setTimeout(() => rej(new Error("Token fetch timeout")), ms))
          ]);
          const storeToken = (token, expMs) => {
              if (!token || typeof token !== "string") return null;
              cachedSpotifyAccessToken = token;
              cachedSpotifyAccessTokenExp = (typeof expMs === "number" && expMs > Date.now()) ? expMs : (Date.now() + 5 * 60 * 1000);
              return token;
          };

          const tryAuthApi = async () => {
              const auth = Spicetify.Platform?.AuthorizationAPI;
              if (!auth) return null;
              try {
                  const st = auth.getState ? await withTimeout(auth.getState(), 4000) : auth._state;
                  const t = st?.token;
                  if (t?.accessToken && (!t.accessTokenExpirationTimestampMs || t.accessTokenExpirationTimestampMs > Date.now() + 15000)) {
                      return storeToken(t.accessToken, t.accessTokenExpirationTimestampMs);
                  }
              } catch {}
              try {
                  if (auth._tokenProvider?.getToken) {
                      const t = await withTimeout(auth._tokenProvider.getToken(), 4000);
                      if (t?.accessToken) return storeToken(t.accessToken, t.accessTokenExpirationTimestampMs);
                  }
              } catch {}
              return null;
          };

          const tryCosmosAuth = async () => {
              try {
                  const tokenData = await withTimeout(Spicetify.CosmosAsync.get('sp://auth/v2/token'), 5000);
                  if (tokenData?.accessToken) {
                      return storeToken(tokenData.accessToken, tokenData.expiresAtTime);
                  }
              } catch {}
              return null;
          };

          try {
              if (forceRefresh) {
                  cachedSpotifyAccessToken = null;
                  cachedSpotifyAccessTokenExp = 0;
                  const cosmosTok = await tryCosmosAuth();
                  if (cosmosTok) return cosmosTok;
                  const authTok = await tryAuthApi();
                  if (authTok) return authTok;
              } else {
                  const authTok = await tryAuthApi();
                  if (authTok) return authTok;
                  const lastTok = Spicetify.Platform?.Transport?.getLastToken?.();
                  if (typeof lastTok === "string" && lastTok.length > 20) {
                      return storeToken(lastTok, Date.now() + 2 * 60 * 1000);
                  }
                  const cosmosTok = await tryCosmosAuth();
                  if (cosmosTok) return cosmosTok;
              }
              const sessionTok = Spicetify.Platform?.Session?.accessToken;
              if (typeof sessionTok === "string" && sessionTok.length > 20) {
                  return storeToken(sessionTok, Date.now() + 2 * 60 * 1000);
              }
              return null;
          } finally {
              internalTokenRefreshPromise = null;
          }
      })();

      return await internalTokenRefreshPromise;
  }

  async function fetchWithSpotifyAuth(url, options: RequestInit = {}, timeoutMs = 12000, maxRetries = 2) {
      let lastRes = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
          const token = await getSpotifyAccessToken(attempt > 0);
          if (!token) return null;

          const headers = { ...(options.headers || {}), Authorization: `Bearer ${token}` };
          const timeoutSig = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined;
          const signal = (options.signal && timeoutSig && typeof AbortSignal?.any === "function")
              ? AbortSignal.any([options.signal, timeoutSig])
              : (options.signal || timeoutSig);

          const res = await request(url, { ...options, headers, signal });
          lastRes = res;
          if (res.status === 401 && attempt < maxRetries) {
              cachedSpotifyAccessToken = null;
              cachedSpotifyAccessTokenExp = 0;
              await wait(200);
              continue;
          }
          return res;
      }
      return lastRes;
  }

  async function fetchInternalTrackMetadataHttp(trackId, statusOut = null) {
      try {
          const hexId = spotifyHex(trackId);
          const url = `https://spclient.wg.spotify.com/metadata/4/track/${hexId}?market=from_token&alt=json`;
          const response = await fetchWithSpotifyAuth(url, { headers: { Accept: "application/json" } }, 10000);
          if (statusOut) statusOut.status = response?.status ?? 0;
          if (!response || !response.ok) return null;
          const body = await response.json();
          if (!body) return null;

          return {
              name: body.name,
              id: trackId,
              uri: `spotify:track:${trackId}`,
              popularity: body.popularity,
              duration_ms: body.duration,
              trackNumber: body.number || body.track_number || 0,
              discNumber: body.disc_number || 1,
              explicit: body.explicit,
              album: {
                  name: body.album?.name,
                  id: body.album?.gid ? hexToBase62(body.album.gid) : null,
                  uri: body.album?.gid ? `spotify:album:${hexToBase62(body.album.gid)}` : null,
                  album_type: body.album?.type ? String(body.album.type).toLowerCase() : undefined,
                  release_date: body.album?.date ? `${body.album.date.year}-${String(body.album.date.month || 1).padStart(2, '0')}-${String(body.album.date.day || 1).padStart(2, '0')}` : null,
                  release_date_precision: body.album?.date ? (body.album.date.day ? 'day' : (body.album.date.month ? 'month' : 'year')) : null,
                  images: body.album?.cover_group?.image?.map(img => ({ url: `https://i.scdn.co/image/${img.file_id}` })) || []
              },
              artists: body.artist?.map(a => {
                  const artistId = a.gid ? hexToBase62(a.gid) : null;
                  return {
                      name: a.name,
                      id: artistId,
                      uri: artistId ? `spotify:artist:${artistId}` : null
                  };
              }) || [],
              external_ids: body.external_id ? { isrc: body.external_id.find(i => i.type === 'isrc')?.id } : {}
          };
      } catch (e) {
          console.error("[BoxsMix] Internal Metadata Fetch Error:", e);
          return null;
      }
  }

  async function fetchInternalTrackMetadata(trackId) {
      if (!trackId) return null;
      const uri = `spotify:track:${trackId}`;
      try {
          const metaMap = await fetchCoreMetadataBatch([uri], { requireFull: true });
          const meta = metaMap.get(uri);
          if (meta && (meta.name || meta.popularity !== null)) return meta;
      } catch {}
      return await fetchInternalTrackMetadataHttp(trackId);
  }

  async function fetchInternalTrackMetadataBatch(trackIds) {
      const ids = (trackIds || []).filter(Boolean);
      if (ids.length === 0) return [];
      const uniqueIds = [...new Set<ClientData>(ids)];
      const resolvedMap = new Map();
      try {
          const metaMap = await fetchCoreMetadataBatch(uniqueIds.map(id => `spotify:track:${id}`), { requireFull: true });
          for (const id of uniqueIds) {
              const meta = metaMap.get(`spotify:track:${id}`);
              if (meta && (meta.name || meta.popularity !== null)) resolvedMap.set(id, meta);
          }
      } catch {}
      const missingIds = uniqueIds.filter(id => !resolvedMap.has(id));
      if (missingIds.length > 0) {
          const httpResults = await Promise.all(missingIds.map(id => fetchInternalTrackMetadataHttp(id).catch(() => null)));
          httpResults.forEach((m, idx) => { if (m) resolvedMap.set(missingIds[idx], m); });
      }
      return ids.map(id => resolvedMap.get(id) || null);
  }

  async function searchTracks(query, limit = 5) {
      const res = await Spicetify.GraphQL.Request(GraphQL.Definitions.searchTracks, {
          searchTerm: query,
          offset: 0,
          limit: limit,
          numberOfTopResults: limit,
          includePreReleases: false
      });

      if (res.errors && res.errors.length > 0) {
          throw new Error(res.errors[0].message || "GraphQL search error");
      }

      const rawItems = res.data?.searchV2?.tracksV2?.items || [];

      return {
          tracks: {
              items: rawItems.map(i => {
                  const t = i.item.data;
                  return {
                      uri: t.uri,
                      id: t.uri.split(':')[2],
                      name: t.name,
                      artists: t.artists.items.map(a => ({
                          name: a.profile.name,
                          uri: a.uri,
                          id: a.uri ? a.uri.split(':')[2] : null
                      })),
                      album: {
                          name: t.albumOfTrack.name,
                          uri: t.albumOfTrack.uri,
                          id: t.albumOfTrack.uri ? t.albumOfTrack.uri.split(':')[2] : null,
                          images: t.albumOfTrack.coverArt?.sources?.map(s => ({ url: s.url })) || []
                      },
                      duration_ms: t.duration.totalMilliseconds,
                      explicit: (t.explicit),
                      trackNumber: parseInt(t.trackNumber, 10) || 0,
                      discNumber: parseInt(t.discNumber, 10) || 1,
                      is_playable: t.playability?.playable
                  };
              })
          }
      };
  }

  const idb = createBoxsmixCache<BoxsmixStoreValues>();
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
  const fetchUserLibrary = () => readPlaylistSources(Spicetify, getLocalFilesTracks, LOCAL_FILES_COVER_URI);
  const showChangeSourceModal = createPlaylistSourcePicker({
    Spicetify, FALLBACK_COVER_URI, LOCAL_FILES_COVER_URI, addLinkIconSvg, escapeHtml,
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
  const pushPlaylistPath = (path: string) => Platform.History.push(path);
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
      getCachedGenreMapping: () => genrePlaylistsCache,
      hasCachedGenres: uri => sessionGenreCache.has(uri),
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
      deduplicateTracks: async (tracks, artistContext, sortType) => (await deduplicateTracks(tracks, true, artistContext, () => {}, sortType)).unique,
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
      getCatalog: async () => genrePlaylistsCache ??= await getGenreMapping(),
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
      pca: spMath.pca, createClusterModel: count => new spDiagonalGMM(count), clamp: spMath.clamp, moodDescriptors: MOOD_DESCRIPTORS_SET,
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
          "Select Playlists to Exclude", fetchUserLibrary(), sources => resolve(sources || []), true,
          "Tracks in the selected playlists will be removed from your current list.", () => resolve([])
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


  const likeButtonSpotify = createLikeButtonSpotify(Spicetify, () => extraColumns.isSyntheticPlaylistUpdate());
  const likeButton = createLikeButtonFeature({
    storage: localStorage,
    spotify: likeButtonSpotify,
    cache: {
      load: key => idb.get('staticData', key),
      save: (key, tracks) => idb.set('staticData', key, tracks),
    },
    metadata: {
      readTrack: id => idb.get('trackMetadata', id),
      fetchTrack: async id => {
        const fetched = await fetchInternalTrackMetadata(id);
        if (!fetched) return null;
        const existing = await idb.get('trackMetadata', id);
        const merged = mergeTrackCacheData(existing, fetched, Boolean(fetched.albumType || fetched.album?.album_type));
        await idb.set('trackMetadata', id, merged);
        return merged;
      },
      readCachedIsrcs: async ids => {
        const stored = await idb.getMany('trackMetadata', ids, CACHE_EXPIRE_METADATA);
        const isrcs = new Map<string, string>();
        for (const [id, meta] of stored) {
          if (typeof meta?.external_ids?.isrc === 'string') isrcs.set(id, meta.external_ids.isrc);
        }
        return isrcs;
      },
      fetchIsrcs: async uris => {
        const tracks = await fetchCoreMetadataBatch(uris);
        const isrcs = new Map<string, string>();
        for (const uri of uris) {
          const isrc = tracks.get(uri)?.isrc;
          if (typeof isrc === 'string') isrcs.set(uri, isrc);
        }
        return isrcs;
      },
      searchIsrc: async isrc => (await searchTracks(`isrc:${isrc}`, 20)).tracks.items,
    },
    readLikedSongs,
    invalidateLikedSongs: invalidateLikedSongsCache,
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
    metadata: {
      getReleaseDate: getTrackDetailsWithReleaseDate,
      getTrueReleaseDate: getTrackDetailsWithTrueReleaseDate,
      getPlayCount: getTrackDetailsWithPlayCount,
      getPopularity: async trackId => {
        const cached = await idb.get('trackMetadata', trackId, CACHE_EXPIRE_METADATA);
        if (cached?.popularity != null) return cached.popularity;
        const metadata = await fetchInternalTrackMetadata(trackId);
        if (!metadata) return null;
        const merged = mergeTrackCacheData(cached, metadata, Boolean(metadata.albumType || metadata.album?.album_type));
        await idb.set('trackMetadata', trackId, merged);
        return metadata.popularity;
      },
      prefetchPopularity: fetchInternalTrackMetadata,
      getAudioStats: getBatchTrackStats,
    },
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
      isCachedLiked: uri => isTrackDirectlyLiked({ uri }) || Boolean(cachedLikedSongs?.some(song => song.uri === uri)),
      next: () => Spicetify.Player.next(),
      pause: () => Spicetify.Player.pause(),
    },
    data: {
      normalizeGenre,
      formatGenreTitle,
      isCountryOnly,
      isMood: name => MOOD_DESCRIPTORS_SET.has(name),
      isWhitelistedGenre,
      musicModelGenres: Object.keys(MUSIC_MODEL_MAP),
      getCatalog: () => genrePlaylistsCache,
      loadCatalog: getGenreMapping,
      readDisplayGenres: (uri): Promise<GenreMap | undefined> => genreTags.readTrackGenresForBlacklist(uri),
      getDisplaySources: (): Record<GenreSource, boolean> => ({
        spotify_track: genreTags.settings.genreSourcesNpSpotifyTrack,
        spotify_artist: genreTags.settings.genreSourcesNpSpotify,
        everynoise_artist: genreTags.settings.genreSourcesNpEveryNoise,
        deezer: genreTags.settings.genreSourcesNpDeezer,
      }),
      readSessionGenres: key => sessionGenreCache.get(key),
      getNativeTrackGenres: fetchNativeSpotifyTrackGenres,
      loadSpotifyArtistGenres: fetchSpotifyArtistGenresFromCache,
      spotifyArtists: artistGenreCache,
      everyNoiseArtists: everyNoiseCache,
      pendingEveryNoiseArtists: pendingEveryNoiseFetches,
      everyNoiseExpiry: CACHE_EXPIRE_EVERYNOISE,
      getEveryNoiseGenres: readEveryNoiseGenres,
      getCoreIsrc: async uri => (await fetchCoreMetadataBatch([uri])).get(uri)?.isrc,
      getDeezerGenres,
      idb,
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
    data: {
      getGenreMapping,
      normalizeGenre,
      formatGenreTitle,
      isCountryOnly,
      isMood: name => MOOD_DESCRIPTORS_SET.has(name),
      isPureMoodDescriptor: isPureMoodDescriptorForFilter,
      isSpotifyTrackExcludedConcept,
      isWhitelistedGenre,
      minSpotifyTrackScore: SPOTIFY_TRACK_GENRE_MIN_SCORE,
      getNativeTrackGenres: fetchNativeSpotifyTrackGenres,
      getTrack: fetchInternalTrackMetadata,
      getCoreIsrc: async uri => (await fetchCoreMetadataBatch([uri])).get(uri)?.isrc,
      getDeezerGenres,
      getSharedArtistGenres: getArtistGenresFromTurso,
      getEveryNoiseGenres: readEveryNoiseGenres,
      getSharedTrackGenres: getGenresFromTurso,
      getSharedGenres: syncReadFromTurso,
      rememberSpotifyArtistGenres,
      idb,
      spotifyArtistExpiry: CACHE_EXPIRE_GENRES,
      everyNoiseExpiry: CACHE_EXPIRE_EVERYNOISE,
      spotifyArtists: artistGenreCache,
      everyNoiseArtists: everyNoiseCache,
      pendingSpotifyArtists: pendingSpotifyArtistFetches,
      pendingEveryNoiseArtists: pendingEveryNoiseFetches,
      prefetchedTracks: tursoPrefetchedTrackCache,
      rememberPrefetchedTrack,
      sharedMetadataEnabled: Boolean(boxsmixApi),
    },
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
    resetQueuePrefetch: () => tursoQueueWarmedUris.clear(),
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

  async function setCachedReleaseDate(trackId, rawReleaseDate, trackNumber = 0, discNumber = 1) {
    await idb.set('releaseDates', trackId, { date: rawReleaseDate, trackNumber: trackNumber, discNumber: discNumber });
    setExtraColMem('releaseDates', trackId, rawReleaseDate);
  }

  async function setCachedPlayCount(trackId, playCount) {
    await idb.set('playCounts', trackId, playCount);
    setExtraColMem('playCounts', trackId, playCount);
  }


  async function getCachedPaletteAnalysis(albumId) {
      return await idb.get('palettes', albumId, CACHE_EXPIRE_PALETTE);
  }
  async function setCachedPaletteAnalysis(albumId, analysisData) {
      await idb.set('palettes', albumId, analysisData);
  }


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
    getBatchTrackStats, getArtistImageUrl, fetchSourceNameAndArtist,
    sources: {
      getCurrentUri, getPlaylistTracks, getLikedSongs, getLocalFilesTracks, getAlbumTracks, isLikedSongsPage, isLocalFilesPage,
    },
    playlists: {
      createPlaylist, addTracksToPlaylist, addPlaylistToLibrary, navigateToPlaylist, setPlaylistImage,
      setQueueFromTracks, imageUrlToBase64, toBase64, isDefaultMosaicCover,
    },
    sorting: { energyWaveSort, randomizedEnergyWaveSort, shuffleArray, possibleSuffixes },
    ui: { escapeHtml, resetButtons, settingsIconSvg, showNotification, setProgress: setPlaylistActionProgress, startProcessing },
  });

  const handleGenreFilter = createGenreFilter({
    Spicetify, artistDiscography, convertLocalTracksToSpotify, storage: localStorage, preferences, settings: genreFilterSettings,
    sources: {
      getCurrentUri, getPlaylistTracks, getLikedSongs, getLocalFilesTracks, getAlbumTracks, isLikedSongsPage, isLocalFilesPage,
    },
    genres: {
      getCachedGenreMapping: () => genrePlaylistsCache, getGenreMapping, getNormalizedGenreKey, getSubgenreParentLabel, buildGenreSearchMatchSet,
      isWhitelistedGenre, normalizeGenre, normalizeGenreTags, translateGenreSelectionForGrouping,
      VARIANT_TO_MAIN_COUNTRY_MAP, VARIANT_TO_MAIN_GENRE_MAP, fetchAllTrackGenres, filterTracksByGenres, buildGenreFilterTrackMap,
    },
    metadata: {
      enrichTracksWithPlayCounts, fetchPopularityForMultipleTracks, enrichTracksWithArtistMonthlyListeners,
      processTrueReleaseDatesConcurrently, getTrackDetailsWithReleaseDate, processReleaseDatesConcurrently, fetchCleanSourceNameAndArtist,
    },
    sorting: { deduplicateTracks, applyStandardSort, getSortTypeInfo },
    playlists: { addPlaylistToLibrary, addTracksToPlaylist, createPlaylist, replacePlaylistTracks, navigateToPlaylist },
    setQueueFromTracks,
    ui: {
      showConfirmationModal, preventDragCloseModal, escapeHtml, resetButtons, saveSettings, selectAllIconSvg,
      setButtonProcessing: processing => setButtonProcessing(processing),
      settingsIconSvg, showNotification, setProgress: setPlaylistActionProgress, startProcessing,
    },
  });

  const BPM_KEY_CACHE_PREFIX = 'sp-bpmkey-v1-';

  function getAudioStatsCacheKey(trackId: string) {
    // Keep the persisted key format for existing audio stats.
    return `boxsmix-playlist-cache-v1-${trackId}-statstrue-lyricsfalse-modelstats-column`;
  }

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
      metadata: {
          idb, CACHE_EXPIRE_PLAYCOUNTS, CACHE_EXPIRE_RELEASE_DATE, CACHE_EXPIRE_AUDIO_FEATURES,
          CACHE_EXPIRE_METADATA, BPM_KEY_CACHE_PREFIX, getAudioStatsCacheKey,
          getMetadataClient, parsePlayCount: parseVarint, parseCoreMetadata: extractCoreMetadataFromExtKind10,
          parseTempoKey: parseAudioAttributesV2Buffer,
          fetchInternalTrackMetadata, fetchInternalAudioFeaturesBatch,
          getAudioStats: (ids, isCancelled) => getBatchTrackStats(ids, undefined, isCancelled),
          enrichPlayCounts: (tracks, isCancelled) => enrichTracksWithPlayCounts(tracks, undefined, isCancelled),
          enrichPopularity: (tracks, isCancelled) => fetchPopularityForMultipleTracks(tracks, undefined, 1, new Set(), isCancelled),
          enrichReleaseDates: (tracks, isCancelled) => processReleaseDatesConcurrently(tracks, undefined, getTrackDetailsWithReleaseDate, isCancelled),
          enrichTrueReleaseDates: (tracks, isCancelled) => processTrueReleaseDatesConcurrently(tracks, undefined, isCancelled),
          getTrackDetailsWithPlayCount, getTrackDetailsWithTrueReleaseDate,
          mergeTrackCacheData, setCachedPlayCount, setCachedReleaseDate,
          isTrackItemPlayable, normalizeArtistNames,
      },
  });
  const { get: getExtraColMem, set: setExtraColMem } = extraColumns.metadataCache;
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

  function getCachedDominantColor(src: string, entityUri: string | null) {
      for (const key of [entityUri || src, src]) {
          const cached = key && dominantColorCache.get(key);
          if (cached && Date.now() - cached.ts < CACHE_EXPIRE_MODAL_ASSETS) return cached.data;
      }
  }

  const getDominantColor = async (src, entityUri = null) => {
      const processFinalColor = (r, g, b) => {
          const { h, s, l } = rgbToHsl(r, g, b);
          if (s > 0.75) {
              const cappedS = 0.75;
              const hNorm = h / 360;
              const q = l < 0.5 ? l * (1 + cappedS) : l + cappedS - l * cappedS;
              const p = 2 * l - q;
              const hue2rgb = (p, q, t) => {
                  if (t < 0) t += 1;
                  if (t > 1) t -= 1;
                  if (t < 1/6) return p + (q - p) * 6 * t;
                  if (t < 1/2) return q;
                  if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
                  return p;
              };
              return [
                  Math.round(hue2rgb(p, q, hNorm + 1/3) * 255),
                  Math.round(hue2rgb(p, q, hNorm) * 255),
                  Math.round(hue2rgb(p, q, hNorm - 1/3) * 255)
              ];
          }
          return [r, g, b];
      };

      const cacheKey = entityUri || src;
      const cached = getCachedDominantColor(src, entityUri);
      if (cached) return cached;

      if (entityUri) {
          try {
              let queryName, dataPath;
              if (entityUri.includes(':playlist:')) {
                  queryName = 'fetchExtractedColorForPlaylistEntity';
                  dataPath = ['playlistV2', 'images', 'items', 0, 'extractedColors', 'colorDark', 'hex'];
              } else if (entityUri.includes(':album:')) {
                  queryName = 'fetchExtractedColorForAlbumEntity';
                  dataPath = ['albumUnion', 'coverArt', 'extractedColors', 'colorDark', 'hex'];
              } else if (entityUri.includes(':artist:')) {
                  queryName = 'fetchExtractedColorForArtistEntity';
                  dataPath = ['artistUnion', 'visuals', 'avatarImage', 'extractedColors', 'colorDark', 'hex'];
              }

              if (queryName) {
                  const res = await Spicetify.GraphQL.Request(GraphQL.Definitions[queryName], { uri: entityUri });

                  let current = res.data;
                  for (const key of dataPath) {
                      if (current === undefined || current === null) break;
                      current = current[key];
                  }

                  if (typeof current === 'string' && current.startsWith('#')) {
                      const hex = current.replace('#', '');
                      const r = parseInt(hex.substring(0, 2), 16);
                      const g = parseInt(hex.substring(2, 4), 16);
                      const b = parseInt(hex.substring(4, 6), 16);
                      const finalColor = processFinalColor(r, g, b);
                      if (cacheKey) {
                          dominantColorCache.set(cacheKey, { ts: Date.now(), data: finalColor });
                          idb.set('palettes', cacheKey, finalColor);
                      }
                      if (src) {
                          dominantColorCache.set(src, { ts: Date.now(), data: finalColor });
                          idb.set('palettes', src, finalColor);
                      }
                      return finalColor;
                  }
              }
          } catch (e) {
              console.warn("[BoxsMix] Native color extraction failed, falling back to ColorThief", e);
          }
      }

      if (!src || src.startsWith('spotify:')) return [40, 40, 40];

      return new Promise<Array<number>>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'Anonymous';
          img.onload = () => {
              const canvas = document.createElement('canvas');
              canvas.width = 50; canvas.height = 50;
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0, 50, 50);
              try {
                  const data = ctx.getImageData(0, 0, 50, 50).data;
                  let r = 0, g = 0, b = 0, count = 0;
                  for (let i = 0; i < data.length; i += 4) {
                      if (data[i+3] < 128) continue;
                      r += data[i]; g += data[i+1]; b += data[i+2];
                      count++;
                  }
                  if(count === 0) return resolve([40, 40, 40]);
                  const finalColor = processFinalColor(Math.round(r/count), Math.round(g/count), Math.round(b/count));
                  dominantColorCache.set(src, { ts: Date.now(), data: finalColor });
                  if (cacheKey) idb.set('palettes', cacheKey, finalColor);
                  idb.set('palettes', src, finalColor);
                  resolve(finalColor);
              } catch(e) { resolve([40, 40, 40]); }
          };
          img.onerror = () => resolve([40, 40, 40]);
          img.src = src;
      });
  };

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

  async function getGenreMapping() {
      return genrePlaylistsCache ??= [...genrePlaylistIds];
  }


  const nativeConceptTextDecoder = new TextDecoder();

  function parseNativeTrackConceptsBuffer(rawBytes) {
      if (!rawBytes) return [];
      const bytes = toUint8Array(rawBytes);
      const len = bytes.byteLength;
      if (len === 0) return [];
      const view = new DataView(bytes.buffer, bytes.byteOffset, len);
      const results = [];
      let pos = 0;

      const readVarint = (limit = len) => {
          let val = 0n, shift = 0n;
          while (pos < limit) {
              const b = bytes[pos++];
              val |= BigInt(b & 0x7f) << shift;
              if (!(b & 0x80)) return val;
              shift += 7n;
              if (shift > 63n) return null;
          }
          return null;
      };

      while (pos < len) {
          const tagBig = readVarint(len);
          if (!tagBig) break;
          const tag = Number(tagBig);
          const field = tag >>> 3;
          const wire = tag & 7;

          if (field === 1 && wire === 2) {
              const msgLenBig = readVarint(len);
              if (msgLenBig === null) break;
              const msgLen = Number(msgLenBig);
              if (!Number.isFinite(msgLen) || msgLen < 0 || pos + msgLen > len) break;
              const end = pos + msgLen;
              let conceptName = "";
              let score = 0.5;
              const categories = [];

              while (pos < end) {
                  const subTagBig = readVarint(end);
                  if (!subTagBig) break;
                  const subTag = Number(subTagBig);
                  const subField = subTag >>> 3;
                  const subWire = subTag & 7;

                  if (subField === 1 && subWire === 2) {
                      const sLenBig = readVarint(end);
                      if (sLenBig === null) break;
                      const sLen = Number(sLenBig);
                      if (sLen >= 0 && pos + sLen <= end) {
                          conceptName = nativeConceptTextDecoder.decode(bytes.subarray(pos, pos + sLen)).toLowerCase().trim();
                          pos += sLen;
                      } else {
                          break;
                      }
                  } else if (subField === 2 && subWire === 5) {
                      if (pos + 4 <= end) {
                          const fVal = view.getFloat32(pos, true);
                          score = Number.isFinite(fVal) ? fVal : 0.5;
                          pos += 4;
                      } else {
                          break;
                      }
                  } else if (subField === 2 && subWire === 1) {
                      if (pos + 8 <= end) {
                          const fVal = view.getFloat64(pos, true);
                          score = Number.isFinite(fVal) ? fVal : 0.5;
                          pos += 8;
                      } else {
                          break;
                      }
                  } else if (subField === 3 && subWire === 2) {
                      const cLenBig = readVarint(end);
                      if (cLenBig === null) break;
                      const cLen = Number(cLenBig);
                      if (cLen >= 0 && pos + cLen <= end) {
                          const catEnd = pos + cLen;
                          while (pos < catEnd) {
                              const cidBig = readVarint(catEnd);
                              if (cidBig === null) break;
                              categories.push(Number(cidBig));
                          }
                          pos = catEnd;
                      } else {
                          break;
                      }
                  } else if (subField === 3 && subWire === 0) {
                      const cidBig = readVarint(end);
                      if (cidBig === null) break;
                      categories.push(Number(cidBig));
                  } else if (subWire === 0) {
                      if (readVarint(end) === null) break;
                  } else if (subWire === 1) {
                      if (pos + 8 > end) break;
                      pos += 8;
                  } else if (subWire === 2) {
                      const skipLenBig = readVarint(end);
                      if (skipLenBig === null) break;
                      const skipLen = Number(skipLenBig);
                      if (skipLen >= 0 && pos + skipLen <= end) {
                          pos += skipLen;
                      } else {
                          break;
                      }
                  } else if (subWire === 5) {
                      if (pos + 4 > end) break;
                      pos += 4;
                  } else {
                      break;
                  }
              }
              pos = end;

              if (conceptName.startsWith("spotify:concept:")) {
                  conceptName = conceptName.slice(16).trim();
              }
              conceptName = conceptName.replace(/_/g, ' ').trim();

              if (conceptName && conceptName !== "track") {
                  results.push({ name: conceptName, score: Math.max(0.01, Math.min(1.0, score)), categories });
              }
          } else if (wire === 0) {
              if (readVarint(len) === null) break;
          } else if (wire === 1) {
              if (pos + 8 > len) break;
              pos += 8;
          } else if (wire === 2) {
              const skipLenBig = readVarint(len);
              if (skipLenBig === null) break;
              const skipLen = Number(skipLenBig);
              if (skipLen >= 0 && pos + skipLen <= len) {
                  pos += skipLen;
              } else {
                  break;
              }
          } else if (wire === 5) {
              if (pos + 4 > len) break;
              pos += 4;
          } else {
              break;
          }
      }

      if (results.length === 0) return [];
      const uniqueMap = new Map();
      results.forEach(r => {
          const prev = uniqueMap.get(r.name);
          if (!prev) {
              uniqueMap.set(r.name, { name: r.name, score: r.score, categories: r.categories });
          } else {
              if (r.score > prev.score) prev.score = r.score;
              if (r.categories?.length) {
                  for (const cid of r.categories) {
                      if (!prev.categories.includes(cid)) prev.categories.push(cid);
                  }
              }
          }
      });

      return Array.from(uniqueMap.values()).sort((a, b) => b.score - a.score);
  }

  const nativeSpotifyTrackGenreCache = new Map();
  const pendingNativeTrackGenreFetches = new Map();

  const setNativeTrackGenreCache = (uri, val) => {
      nativeSpotifyTrackGenreCache.set(uri, val);
      if (nativeSpotifyTrackGenreCache.size > 5000) {
          nativeSpotifyTrackGenreCache.delete(nativeSpotifyTrackGenreCache.keys().next().value);
      }
  };

  async function fetchNativeSpotifyTrackGenres(trackUri) {
      if (!trackUri || !trackUri.startsWith("spotify:track:")) return [];
      if (nativeSpotifyTrackGenreCache.has(trackUri)) {
          return nativeSpotifyTrackGenreCache.get(trackUri);
      }
      if (pendingNativeTrackGenreFetches.has(trackUri)) {
          return await pendingNativeTrackGenreFetches.get(trackUri);
      }

      const promise = (async () => {
          try {
              const client = getMetadataClient();
              if (!client) return [];

              const response = await fetchMetadataWithTimeout(client, { extensionQuery: [
                  { extensionKind: 6, entityUri: [trackUri] }
              ]}, 15000);

              const ext = response?.extension?.find(e => e.extensionKind === 6) || response?.extension?.[0];
              const item = ext?.entityExtension?.find(e => e.entityUri === trackUri) || ext?.entityExtension?.[0];
              const status = item?.header?.statusCode;
              if (status !== undefined && status !== 200 && status !== 404) return [];
              const parsed = (status === 404 || item?.header?.isEmpty || !item?.extensionData?.value)
                  ? []
                  : parseNativeTrackConceptsBuffer(item.extensionData.value);
              setNativeTrackGenreCache(trackUri, parsed);
              return parsed;
          } catch (e) {
              console.warn("[BoxsMix] Failed to fetch Native Spotify Track Genres:", e);
              return [];
          } finally {
              pendingNativeTrackGenreFetches.delete(trackUri);
          }
      })();

      pendingNativeTrackGenreFetches.set(trackUri, promise);
      return await promise;
  }

  async function fetchNativeSpotifyTrackGenresBatch(trackUris) {
      const finalMap = new Map();
      if (!trackUris || trackUris.length === 0) return finalMap;
      trackUris.forEach(uri => finalMap.set(uri, []));

      try {
          const validUris = [...new Set<ClientData>(trackUris.filter(uri => uri && uri.startsWith("spotify:track:")))];
          if (validUris.length === 0) return finalMap;

          const missingUris = [];
          for (const uri of validUris) {
              if (nativeSpotifyTrackGenreCache.has(uri)) {
                  finalMap.set(uri, nativeSpotifyTrackGenreCache.get(uri));
              } else {
                  missingUris.push(uri);
              }
          }
          if (missingUris.length === 0) return finalMap;

          const client = getMetadataClient();
          if (!client) return finalMap;

          const BATCH_SIZE = 1000;
          for (let i = 0; i < missingUris.length; i += BATCH_SIZE) {
              const batch = missingUris.slice(i, i + BATCH_SIZE);

              try {
                  const response = await fetchMetadataWithTimeout(client, { extensionQuery: [
                      { extensionKind: 6, entityUri: batch }
                  ]});

                  const ext = response?.extension?.find(e => e.extensionKind === 6) || response?.extension?.[0];
                  if (ext?.entityExtension) {
                      ext.entityExtension.forEach(item => {
                          if (!item?.entityUri) return;
                          const status = item?.header?.statusCode;
                          if (status !== undefined && status !== 200 && status !== 404) return;
                          const parsed = (status === 404 || item?.header?.isEmpty || !item?.extensionData?.value)
                              ? []
                              : parseNativeTrackConceptsBuffer(item.extensionData.value);
                          finalMap.set(item.entityUri, parsed);
                          setNativeTrackGenreCache(item.entityUri, parsed);
                      });
                  }
              } catch (batchError) {
                  console.warn(`[BoxsMix] Failed to fetch Native Spotify Track Genres Batch for slice ${i}-${i + BATCH_SIZE}:`, batchError);
              }
          }

          return finalMap;
      } catch (e) {
          console.warn("[BoxsMix] Failed to fetch Native Spotify Track Genres Batch:", e);
          return finalMap;
      }
  }

  function rememberPrefetchedTrack(key: string, row: SharedTrackGenreRow | null) {
      tursoPrefetchedTrackCache.set(key, row);
      if (tursoPrefetchedTrackCache.size > 250) {
          tursoPrefetchedTrackCache.delete(tursoPrefetchedTrackCache.keys().next().value);
      }
  }

  async function readEveryNoiseGenres(ids: Array<string>) {
      const response = await requestBackend(EVERYNOISE_GATEWAY_URL + ids.join(','), { signal: AbortSignal.timeout(11000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json() as ReadonlyArray<unknown> | Record<string, unknown> | null;
      const entries = ids.map(id => {
          const raw: unknown = ids.length === 1 && Array.isArray(data) ? data : data?.[id];
          const genres = Array.isArray(raw) ? raw.filter((tag): tag is string => typeof tag === 'string') : [];
          return [id, genres] as const;
      });
      return new Map(entries);
  }

  async function prefetchQueueTursoCache(upcomingTracks, { shouldPrefetchDisplayGenres = false, shouldPrefetchBlacklist = false } = {}) {
      const headTrack = upcomingTracks?.[0];
      if (!headTrack?.uri || !headTrack.uri.startsWith('spotify:track:') || Spicetify.URI.isLocal(headTrack.uri)) return;
      if (tursoQueueWarmedUris.has(headTrack.uri)) return;

      const confSources: GenreSources = shouldPrefetchBlacklist ? genreBlacklist.getSettings().sources : {};
      const wantSp = Boolean((shouldPrefetchDisplayGenres && genreTags.settings.genreSourcesNpSpotify) || (shouldPrefetchBlacklist && confSources.spotify_artist));
      const wantEn = Boolean((shouldPrefetchDisplayGenres && genreTags.settings.genreSourcesNpEveryNoise) || (shouldPrefetchBlacklist && confSources.everynoise_artist));

      const wantDz = Boolean((shouldPrefetchDisplayGenres && genreTags.settings.genreSourcesNpDeezer) || (shouldPrefetchBlacklist && confSources.deezer));
      if (((!wantSp && !wantEn)) && !wantDz) return;

      const batchTracks = upcomingTracks
          .slice(0, 20)
          .filter(t => t?.uri && t.uri.startsWith('spotify:track:') && !Spicetify.URI.isLocal(t.uri) && !tursoQueueWarmedUris.has(t.uri));
      if (batchTracks.length === 0) return;

      const extractArtists = (t) => {
          const list = Array.isArray(t.artists) && t.artists.length > 0
              ? t.artists
              : (t.metadata?.artist_uri || t.metadata?.artist_name
                  ? [{ id: t.metadata.artist_uri ? t.metadata.artist_uri.split(':')[2] : null, uri: t.metadata.artist_uri || null, name: t.metadata.artist_name || "" }]
                  : []);
          return list
              .map(a => ({ id: a.id || (a.uri ? a.uri.split(':')[2] : null), name: a.name || "" }))
              .filter(a => a.id || a.name);
      };

      const artistIdSet = new Set<ClientData>();
      const primaryArtistByName = new Map();
      const parsedTracks = batchTracks.map(t => {
          const artists = extractArtists(t);
          artists.forEach(a => { if (a.id) artistIdSet.add(a.id); });
          const primaryName = artists[0]?.name || t.metadata?.artist_name || "";
          const primaryId = artists[0]?.id || null;
          if (primaryName && primaryId && !primaryArtistByName.has(primaryName)) {
              primaryArtistByName.set(primaryName, primaryId);
          }
          return {
              uri: t.uri,
              trackId: t.uri.split(':')[2],
              name: t.name || t.metadata?.title || "",
              artistName: primaryName,
              primaryArtistId: primaryId,
              isrc: t.metadata?.isrc || t.external_ids?.isrc || null
          };
      });

      const allArtistIds = Array.from(artistIdSet);

      const urisMissingIsrc = wantDz ? parsedTracks.filter(t => !t.isrc).map(t => t.uri) : [];

      const metaMap = urisMissingIsrc.length ? await fetchCoreMetadataBatch(urisMissingIsrc).catch(() => new Map()) : new Map();
      parsedTracks.forEach(t => { if (!t.isrc) t.isrc = metaMap.get(t.uri)?.isrc || null; });

      const isrcsForDz = wantDz ? [...new Set<ClientData>(parsedTracks.map(t => t.isrc).filter(Boolean))] : [];
      const cachedDzMap = isrcsForDz.length > 0 ? await idb.getMany('deezerGenres', isrcsForDz).catch(() => new Map()) : new Map();

      const missingSpIds = wantSp ? allArtistIds.filter(id => !artistGenreCache.has(id) && !pendingSpotifyArtistFetches.has(id)) : [];
      const missingEnIds = wantEn ? allArtistIds.filter(id => !everyNoiseCache.has(id) && !pendingEveryNoiseFetches.has(id)) : [];

      const unionIds = [...new Set([...missingSpIds, ...missingEnIds])];

      const isrcsToQuery = [];
      const trackIdsToQuery = [];
      const trackByIsrc = new Map();
      const trackByUri = new Map();
      if (wantDz) {
          parsedTracks.forEach(t => {

              const needDz = Boolean(wantDz && t.isrc && !Array.isArray(cachedDzMap.get(t.isrc)));
              if (!needDz) return;
              if (t.isrc) {
                  if (!tursoPrefetchedTrackCache.has(t.isrc)) {
                      isrcsToQuery.push(t.isrc);
                      trackByIsrc.set(t.isrc, t);
                  }
              } else if (!tursoPrefetchedTrackCache.has(t.uri)) {
                  trackIdsToQuery.push(t.trackId);
                  trackByUri.set(t.uri, t);
              }
          });
      }

      let artistQueryOk = true;
      let trackQueryOk = true;

      if (unionIds.length > 0 || isrcsToQuery.length > 0 || trackIdsToQuery.length > 0) {
          const syncRes = await syncReadFromTurso({
              artistIds: unionIds,
              includeEveryNoise: missingEnIds.length > 0,

              includeSpotify: missingSpIds.length > 0,
              trackIsrcs: isrcsToQuery,
              trackIds: trackIdsToQuery
          }).catch(() => null);

          const idbEn = [];

          const idbDz = [];

          if (unionIds.length > 0) {
              const tursoMap = syncRes?.artists;
              if (!tursoMap?.queriedIds.size) {
                  artistQueryOk = false;
              } else {
                  missingEnIds.forEach(id => {
                      const val = tursoMap.rows.get(id);
                      if (val && Array.isArray(val.genres)) {
                          everyNoiseCache.set(id, val.genres);
                          idbEn.push({ key: id, val: val.genres });
                      }
                  });

              }
          }

          const recordRow = (key, row, trackMeta) => {
              rememberPrefetchedTrack(key, row || null);
              if (!row) return;
              if (wantDz && trackMeta?.isrc && Array.isArray(row.deezer_genres) && row.deezer_genres.length > 0 && !Array.isArray(cachedDzMap.get(trackMeta.isrc))) {
                  idbDz.push({ key: trackMeta.isrc, val: row.deezer_genres });
              }

          };

          if (isrcsToQuery.length > 0) {
              const byIsrcRes = syncRes?.tracksByIsrc;
              if (!byIsrcRes?._queriedKeys?.size) trackQueryOk = false;
              else isrcsToQuery.forEach(isrc => {
                  if (byIsrcRes._queriedKeys.has(isrc)) recordRow(isrc, byIsrcRes.get(isrc) || null, trackByIsrc.get(isrc));
              });
          }
          if (trackIdsToQuery.length > 0) {
              const byIdRes = syncRes?.tracksById;
              if (!byIdRes?._queriedKeys?.size) trackQueryOk = false;
              else trackByUri.forEach((t, uri) => {
                  if (byIdRes._queriedKeys.has(uri)) recordRow(uri, byIdRes.get(uri) || null, t);
              });
          }

          await Promise.all([
              rememberSpotifyArtistGenres(missingSpIds, syncRes?.artists),
              idbEn.length > 0 && idb.setMany ? idb.setMany('everyNoiseArtistTags', idbEn) : Promise.resolve(),
              idbDz.length > 0 && idb.setMany ? idb.setMany('deezerGenres', idbDz) : Promise.resolve()
          ]);
      }

      if (artistQueryOk && trackQueryOk) {
          batchTracks.forEach(t => {
              tursoQueueWarmedUris.add(t.uri);
              if (tursoQueueWarmedUris.size > 300) {
                  tursoQueueWarmedUris.delete(tursoQueueWarmedUris.values().next().value);
              }
          });
      }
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

  function rgbToHsl(r, g, b) {
    r /= 255, g /= 255, b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h, s, l = (max + min) / 2;

    if (max === min) {
      h = s = 0;
    } else {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    return { h: h * 360, s, l };
  }

  async function loadImageDirectly(imageUrl) {
      if (imageUrl.startsWith('spotify:')) {
          return Promise.reject(new Error("Cannot load spotify: URIs directly with crossOrigin"));
      }
      return new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'Anonymous';
          img.onload = () => resolve(img);
          img.onerror = (err) => {
              const error = new Error(`Failed to load image directly from ${imageUrl}`);
              reject(error);
          };
          img.src = imageUrl;
      });
  }

  async function getPaletteAnalysis(imageUrl) {
      try {
          const img = await loadImageDirectly(imageUrl);
          const palette = getPaletteSync(img, { colorCount: 5, colorSpace: 'rgb' });

          if (!palette?.length) {
              throw new Error("ColorThief could not extract a palette.");
          }

          const paletteHsl = palette.map(color => {
              const { r, g, b } = color.rgb();
              return rgbToHsl(r, g, b);
          });
          const dominantHsl = paletteHsl[0];

          const MONOCHROME_SATURATION_THRESHOLD = 0.10;
          const isMonochrome = paletteHsl.every(color => color.s < MONOCHROME_SATURATION_THRESHOLD);

          return {
              isMonochrome: isMonochrome,
              dominantHsl: dominantHsl
          };
      } catch (error) {
          console.error("Failed to get palette analysis:", error);
          throw error;
      }
  }

  async function fetchAlbumColorsBatch(albumIds, options: { onProgress?: ProgressCallback; isCancelled?: () => boolean } = {}) {
      const { onProgress = null, isCancelled = () => false } = options || {};
      const uniqueIds = [...new Set<ClientData>((albumIds || []).filter(Boolean).map(id => id.startsWith("spotify:album:") ? id.split(":")[2] : id))];
      const results = new Map();
      if (uniqueIds.length === 0) return results;

      const cachedMap = await idb.getMany('palettes', uniqueIds, CACHE_EXPIRE_PALETTE);
      if (isCancelled()) return results;

      const missingIds = [];
      for (const id of uniqueIds) {
          const cached = cachedMap.get(id);
          if (cached && cached.dominantHsl) {
              results.set(id, cached);
          } else {
              missingIds.push(id);
          }
      }

      if (missingIds.length === 0) {
          if (onProgress) onProgress(100);
          return results;
      }

      const workItems = [];
      const META_BATCH_SIZE = 500;
      for (let i = 0; i < missingIds.length; i += META_BATCH_SIZE) {
          if (isCancelled()) break;
          const chunk = missingIds.slice(i, i + META_BATCH_SIZE);
          try {
              const metaMap = await fetchAlbumMetadataBatch(chunk.map(id => `spotify:album:${id}`));
              for (const id of chunk) {
                  const imgs = metaMap.get(id)?.images;
                  const url = imgs?.length > 0 ? imgs[imgs.length - 1]?.url : null;
                  if (url) workItems.push({ id, url });
              }
          } catch (e) {
              console.warn("[BoxsMix] fetchAlbumColorsBatch metadata batch failed", e);
          }
          if (onProgress) onProgress(Math.min(10, Math.round((Math.min(i + META_BATCH_SIZE, missingIds.length) / missingIds.length) * 10)));
      }

      if (workItems.length === 0 || isCancelled()) {
          if (onProgress && !isCancelled()) onProgress(100);
          return results;
      }

      const CONCURRENCY = 30;
      const FLUSH_SIZE = 60;
      let idx = 0;
      let completed = 0;
      let pendingSaves = [];
      const flushSaves = async () => {
          if (!idb.setMany || pendingSaves.length === 0) return;
          const batch = pendingSaves;
          pendingSaves = [];
          try { await idb.setMany('palettes', batch); } catch {}
      };

      const worker = async () => {
          while (idx < workItems.length && !isCancelled()) {
              const item = workItems[idx++];
              try {
                  const analysis = await getPaletteAnalysis(item.url);
                  if (analysis?.dominantHsl) {
                      results.set(item.id, analysis);
                      pendingSaves.push({ key: item.id, val: analysis });
                      if (pendingSaves.length >= FLUSH_SIZE) await flushSaves();
                  }
              } catch {}
              completed++;
              if (onProgress) onProgress(10 + Math.round((completed / workItems.length) * 90));
          }
      };

      await Promise.all(Array(Math.min(CONCURRENCY, workItems.length)).fill(null).map(() => worker()));
      await flushSaves();
      if (onProgress && !isCancelled()) onProgress(100);
      return results;
  }

  async function getAlbumColorAnalysis(albumId) {
      const cachedAnalysis = await getCachedPaletteAnalysis(albumId);
      if (cachedAnalysis) {
          return cachedAnalysis;
      }

      try {
          let albumDetails;
          try {
              const albMap = await fetchAlbumMetadataBatch([`spotify:album:${albumId}`]);
              const albMeta = albMap.get(albumId);
              if (albMeta?.images?.length > 0) {
                  albumDetails = { images: albMeta.images };
              }
          } catch {}

          if (!albumDetails) {
              try {
                  const hexId = spotifyHex(albumId);
                  const res = await fetchWithSpotifyAuth(
                      `https://spclient.wg.spotify.com/metadata/4/album/${hexId}?market=from_token&alt=json`,
                      { headers: { Accept: "application/json" } },
                      10000
                  );
                  if (res && res.ok) {
                      const body = await res.json();
                      if (body.cover_group && body.cover_group.image) {
                          const images = body.cover_group.image.map(img => ({
                              url: `https://i.scdn.co/image/${img.file_id}`,
                              width: img.width || 0,
                              height: img.height || 0
                          }));
                          images.sort((a, b) => b.width - a.width);
                          albumDetails = { images: images };
                      }
                  }
              } catch {}
          }

          if (!albumDetails) {
              const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.getAlbum, {
                  uri: `spotify:album:${albumId}`,
                  locale: "en",
                  offset: 0,
                  limit: 1
              });
              const u = res.data.albumUnion;
              if (u && u.coverArt && u.coverArt.sources && u.coverArt.sources.length > 0) {
                  albumDetails = { images: u.coverArt.sources };
              } else {
                  throw new Error(`No images found for album ${albumId} via Internal APIs`);
              }
          }

          const images = albumDetails.images;
          const imageUrl = images[images.length - 1].url;
          const analysisData = await getPaletteAnalysis(imageUrl);

          await setCachedPaletteAnalysis(albumId, analysisData);
          return analysisData;
      } catch (error) {
          console.warn(`Could not get palette analysis for album ${albumId}:`, error);
          await setCachedPaletteAnalysis(albumId, null);
          return null;
      }
  }

  async function getTrackDetailsWithPaletteAnalysis(track) {
      if (Spicetify.URI.isLocal(track.uri)) return { ...track, averageColor: null };
      const albumId = track.albumId || track.track?.album?.id
          || (track.albumUri?.startsWith("spotify:album:") ? track.albumUri.split(":")[2] : null)
          || (track.album?.uri?.startsWith("spotify:album:") ? track.album.uri.split(":")[2] : null);
      if (!albumId) {
          console.warn(`Could not determine album ID for track ${track.songTitle}`);
          return { ...track, averageColor: null };
      }

      const analysisData = await getAlbumColorAnalysis(albumId);

      return { ...track, averageColor: analysisData };
  }

  async function getTrackDetailsWithTrueReleaseDate(track, forceRefetch = false) {
    if (Spicetify.URI.isLocal(track.uri)) {
        return { ...track, trueReleaseDate: null };
    }
    const trackId = track.uri.split(":")[2];

    if (!forceRefetch) {
        const cached = await idb.get('trueReleaseDates', trackId, CACHE_EXPIRE_RELEASE_DATE);
        if (cached && typeof cached === 'object' && cached.date !== undefined) {
            setExtraColMem('trueReleaseDates', trackId, cached);
            return {
                ...track,
                trueReleaseDate: cached.date,
                trueReleaseDatePrecision: cached.precision || inferDatePrecision(cached.date),
                trueTrackNumber: cached.trackNumber !== undefined ? cached.trackNumber : track.trackNumber,
                trueDiscNumber: cached.discNumber !== undefined ? cached.discNumber : (track.discNumber || 1),
                trueAlbumId: cached.albumId || track.albumId || track.album?.id || track.track?.album?.id || "",
                trueAlbumName: cached.albumName || track.albumName || "",
                _exactAlbumIdFound: !!cached.albumId
            };
        }
    }

    let targetIsrc = track.track?.external_ids?.isrc || track.external_ids?.isrc;
    let targetDate = track.releaseDate || track.album?.release_date || track.track?.album?.release_date;
    let targetPrecision = track.releaseDatePrecision || track.album?.release_date_precision || track.track?.album?.release_date_precision || inferDatePrecision(targetDate);
    let targetPlaycount = (track.playCount && track.playCount !== "N/A") ? Number(track.playCount) : 0;
    let targetDuration = track.durationMs || track.durationMilis || track.duration_ms || track.track?.duration_ms || 0;

    let albumType = track.albumType || track.album_type || track.album?.album_type || track.track?.album?.album_type || 'album';
    let albumName = track.albumName || track.album?.name || track.track?.album?.name || "";
    let trackNumber = track.trackNumber || track.track_number || track.track?.track_number || 0;
    let albumId = track.albumId || track.album?.id || track.track?.album?.id || "";

    if (!targetIsrc || !targetDate) {
        try {
            const metaMap = await fetchCoreMetadataBatch([track.uri]);
            const coreMeta = metaMap.get(track.uri);
            if (coreMeta) {
                if (!targetIsrc) targetIsrc = coreMeta.isrc;
                if (!targetDate) {
                    targetDate = coreMeta.releaseDate;
                    targetPrecision = coreMeta.datePrecision || inferDatePrecision(coreMeta.releaseDate);
                } else if (!targetPrecision && coreMeta.datePrecision) {
                    targetPrecision = coreMeta.datePrecision;
                }
                if (!track.albumType && !track.album?.album_type) albumType = coreMeta.albumType;
            }
        } catch(e) {}

        if (!targetIsrc || !targetDate) {
            try {
                const meta = await fetchInternalTrackMetadata(trackId);
                if (meta) {
                    if (!targetIsrc) targetIsrc = meta.external_ids?.isrc;
                    if (!targetDate) {
                        targetDate = meta.album?.release_date;
                        targetPrecision = meta.album?.release_date_precision || inferDatePrecision(meta.album?.release_date);
                    } else if (!targetPrecision && meta.album?.release_date_precision) {
                        targetPrecision = meta.album.release_date_precision;
                    }
                    if (!track.albumType && !track.album?.album_type) albumType = meta.albumType || meta.album?.album_type || 'album';
                }
            } catch(e) {}
        }
    }

    if (!targetPlaycount && !track._playCountChecked) {
        try {
            const pcRes = await fetchPlayCountsBatchNew([track.uri]);
            targetPlaycount = pcRes.get(track.uri) || 0;
        } catch(e) {}

        if (!targetPlaycount && Spicetify.GraphQL.Definitions.getTrack) {
            try {
                const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.getTrack, { uri: track.uri });
                if (res?.data?.trackUnion?.playcount) {
                    targetPlaycount = parseInt(res.data.trackUnion.playcount, 10) || 0;
                }
            } catch (e) {}
        }
    }

    albumType = (albumType || 'album').toLowerCase();

    const SAFE_COMPILATION_KEYWORDS = ['soundtrack', '\\bost\\b', 'motion picture', 'music from', 'original score'];
    const isTargetComp = albumType === 'compilation' || albumType === 'appears_on' || (track.allArtists || '').toLowerCase().includes('various artists');

    let isTargetTrustable = true;
    if (isTargetComp) {
        const albumNameLower = albumName.toLowerCase();
        const hasSafeKeyword = SAFE_COMPILATION_KEYWORDS.some(kw => new RegExp(kw).test(albumNameLower));
        if (!hasSafeKeyword) isTargetTrustable = false;
    }

    const rawTrackName = track.songTitle || track.name || "";
    const cleanName = getCleanTitle(rawTrackName);
    const searchBaseName = rawTrackName.split(/[-(\[\/\u2010-\u2015\u2212]/)[0].trim().replace(/"/g, '');

    let artistName = getPrimaryArtistName(track);
    if (!artistName && track.artists && track.artists.length > 0) {
        artistName = track.artists[0]?.name;
    }
    artistName = artistName || "";
    const safeArtistName = artistName.replace(/"/g, '\\"');

    const versionRegexStr = "(?:\\(|\\[|-).*?\\b";
    const isLive = new RegExp(versionRegexStr + "live\\b.*?(?:\\)|\\]|$)", "i").test(rawTrackName);
    const isRemix = new RegExp(versionRegexStr + "remix\\b.*?(?:\\)|\\]|$)", "i").test(rawTrackName);
    const isAcoustic = new RegExp(versionRegexStr + "acoustic\\b.*?(?:\\)|\\]|$)", "i").test(rawTrackName);
    const isDemo = new RegExp(versionRegexStr + "demo\\b.*?(?:\\)|\\]|$)", "i").test(rawTrackName);

    let searchName = searchBaseName || cleanName;
    if (isLive) searchName += " live";
    if (isRemix) searchName += " remix";
    if (isAcoustic) searchName += " acoustic";
    if (isDemo) searchName += " demo";

    let targetYear = new Date().getFullYear();
    if (targetDate) {
        const d = new Date(targetDate);
        if (!isNaN(d.getTime())) targetYear = d.getUTCFullYear();
    }

    const queries = [];
    if (targetIsrc) queries.push(`isrc:"${targetIsrc}"`);
    queries.push(`track:"${searchName}" artist:"${safeArtistName}"`);

    if (targetYear > 1980) {
        queries.push(`track:"${searchName}" artist:"${safeArtistName}" year:1900-${targetYear - 1}`);
    }

    const searchPromises = queries.map(query => {
        return searchTracks(query, 50).catch(() => ({ tracks: { items: [] } }));
    });

    const searchResultsArray = await Promise.all(searchPromises);

    let allItems = [];
    searchResultsArray.forEach(res => {
        if (res && res.tracks && res.tracks.items) {
            allItems.push(...res.tracks.items);
        }
    });

    let bestDate = isTargetTrustable ? targetDate : null;
    let bestPrecision = isTargetTrustable ? targetPrecision : null;
    let bestTrackNumber = trackNumber;
    let bestDiscNumber = track.discNumber || track.disc_number || 1;
    let bestAlbumName = albumName;
    let bestAlbumId = albumId;

    if (allItems.length > 0) {
        const itemUris = [...new Set(allItems.map(i => i.uri))];
        const itemIds = itemUris.map(u => u.split(":")[2]);

        const metaMap = new Map();
        try {
            const fetchedCoreMeta = await fetchCoreMetadataBatch(itemUris);

            allItems.forEach(item => {
                const coreData = fetchedCoreMeta.get(item.uri);
                metaMap.set(item.id, {
                    id: item.id,
                    name: item.name,
                    duration_ms: item.duration_ms,
                    artists: item.artists,
                    album: {
                        name: item.album?.name,
                        release_date: coreData?.releaseDate || null,
                        release_date_precision: coreData?.datePrecision || inferDatePrecision(coreData?.releaseDate),
                        uri: item.album?.uri,
                        id: item.album?.id,
                        albumType: coreData?.albumType || 'album'
                    },
                    external_ids: { isrc: coreData?.isrc || null },
                    trackNumber: item.trackNumber,
                    discNumber: item.discNumber || 1
                });
            });
        } catch (e) {
            console.warn("[BoxsMix] Fast batch meta fetch failed in True Date, falling back", e);
            const MAX_META_CONCURRENCY = 50;
            for (let i = 0; i < itemIds.length; i += MAX_META_CONCURRENCY) {
                const batch = itemIds.slice(i, i + MAX_META_CONCURRENCY);
                const metaBatch = await Promise.all(batch.map(id => fetchInternalTrackMetadataHttp(id).catch(() => null)));
                metaBatch.forEach(m => {
                    if (m) {
                        if (!m.album) m.album = {};
                        m.album.albumType = m.albumType || m.album.album_type || 'album';
                        if (!m.album.release_date_precision) m.album.release_date_precision = inferDatePrecision(m.album.release_date);
                        metaMap.set(m.id, m);
                    }
                });
            }
        }

        const playsMap = await fetchPlayCountsBatchNew(itemUris).catch(() => new Map());

        const targetArtistIds = (track.artists || []).map(a => a.id || (a.uri ? a.uri.split(':')[2] : null)).filter(Boolean);
        const targetArtistNames = (track.artists || []).map(a => a.name.toLowerCase().trim());
        if (targetArtistNames.length === 0 && artistName) targetArtistNames.push(artistName.toLowerCase().trim());

        itemUris.forEach(uri => {
            const id = uri.split(":")[2];
            const meta = metaMap.get(id);
            const playcount = playsMap.get(uri) || 0;

            if (!meta || !meta.album || !meta.album.release_date) return;

            const mAlbumType = (meta.album.albumType || meta.albumType || meta.album.album_type || 'album').toLowerCase();
            const metaAllArtists = (meta.artists || []).map(a => a.name).join(", ").toLowerCase();
            const mIsComp = mAlbumType === 'compilation' || mAlbumType === 'appears_on' || metaAllArtists.includes('various artists');

            if (mIsComp) {
                const mAlbumNameLower = (meta.album.name || "").toLowerCase();
                const mHasSafeKeyword = SAFE_COMPILATION_KEYWORDS.some(kw => new RegExp(kw).test(mAlbumNameLower));
                if (!mHasSafeKeyword) return;
            }

            const metaName = meta.name || "";
            const metaCleanName = getCleanTitle(metaName);

            const metaIsLive = new RegExp(versionRegexStr + "live\\b.*?(?:\\)|\\]|$)", "i").test(metaName);
            const metaIsRemix = new RegExp(versionRegexStr + "remix\\b.*?(?:\\)|\\]|$)", "i").test(metaName);
            const metaIsAcoustic = new RegExp(versionRegexStr + "acoustic\\b.*?(?:\\)|\\]|$)", "i").test(metaName);
            const metaIsDemo = new RegExp(versionRegexStr + "demo\\b.*?(?:\\)|\\]|$)", "i").test(metaName);

            if (isLive !== metaIsLive) return;
            if (isRemix !== metaIsRemix) return;
            if (isAcoustic !== metaIsAcoustic) return;
            if (isDemo !== metaIsDemo) return;

            let isrcMatch = (targetIsrc && meta.external_ids?.isrc === targetIsrc);
            let playMatch = (targetPlaycount > 0 && playcount === targetPlaycount);

            let softMatch = false;
            const metaBaseName = metaName.split(/[-(\[\/\u2010-\u2015\u2212]/)[0].trim().toLowerCase();
            const candBaseName = rawTrackName.split(/[-(\[\/\u2010-\u2015\u2212]/)[0].trim().toLowerCase();

            if (metaCleanName === cleanName || (candBaseName === metaBaseName && candBaseName.length > 2)) {
                const metaArtistIds = (meta.artists || []).map(a => a.id || (a.uri ? a.uri.split(':')[2] : null)).filter(Boolean);

                let artistMatch = false;
                if (targetArtistIds.length > 0 && metaArtistIds.length > 0) {
                    artistMatch = targetArtistIds.some(id => metaArtistIds.includes(id));
                } else {
                    const metaArtistNames = (meta.artists || []).map(a => a.name.toLowerCase().trim());
                    artistMatch = targetArtistNames.some(ta => metaArtistNames.includes(ta));
                }

                if (artistMatch) {
                    if (targetDuration > 0 && meta.duration_ms) {
                        const durationDiff = Math.abs(targetDuration - meta.duration_ms);
                        if (durationDiff <= 3500) {
                            softMatch = true;
                        }
                    } else {
                        softMatch = true;
                    }
                }
            }

            if (isrcMatch || playMatch || softMatch) {
                const candPrec = meta.album.release_date_precision || inferDatePrecision(meta.album.release_date);
                if (isStrictlyEarlierDate(meta.album.release_date, candPrec, bestDate, bestPrecision)) {
                    bestDate = meta.album.release_date;
                    bestPrecision = candPrec;
                    if (meta.trackNumber !== undefined) bestTrackNumber = meta.trackNumber;
                    if (meta.discNumber !== undefined) bestDiscNumber = meta.discNumber;
                    if (meta.album.name) bestAlbumName = meta.album.name;
                    if (meta.album.id) bestAlbumId = meta.album.id;
                    else if (meta.album.uri) bestAlbumId = meta.album.uri.split(':')[2];
                }
            }
        });
    }

    if (!bestDate) {
        bestDate = targetDate;
        bestPrecision = targetPrecision;
        bestTrackNumber = trackNumber;
        bestAlbumName = albumName;
        bestAlbumId = albumId;
    }

    const trdCacheVal = { date: bestDate, precision: bestPrecision, trackNumber: bestTrackNumber, discNumber: bestDiscNumber, albumName: bestAlbumName, albumId: bestAlbumId };
    await idb.set('trueReleaseDates', trackId, trdCacheVal);
    if (bestDate) setExtraColMem('trueReleaseDates', trackId, trdCacheVal);

    return { ...track, trueReleaseDate: bestDate, trueReleaseDatePrecision: bestPrecision, trueTrackNumber: bestTrackNumber, trueDiscNumber: bestDiscNumber, trueAlbumName: bestAlbumName, trueAlbumId: bestAlbumId, _exactAlbumIdFound: true };
  }

  async function getTrackDetailsWithReleaseDateForFilter(track) {
    const trackWithStandardReleaseDate = await getTrackDetailsWithReleaseDate(track);

    if (trackWithStandardReleaseDate.releaseDate) {
      return trackWithStandardReleaseDate;
    }

    let albumId;
    if (track.albumId) {
      albumId = track.albumId;
    } else if (track.albumUri) {
      albumId = track.albumUri.split(":")[2];
    } else {
      return trackWithStandardReleaseDate;
    }

    if (Spicetify.URI.isLocal(track.uri)) return trackWithStandardReleaseDate;
    const trackId = track.uri.split(":")[2];

    try {
        let releaseDate = null;

        const meta = await fetchInternalTrackMetadata(trackId);
        if (meta && meta.album && meta.album.release_date) {
            releaseDate = meta.album.release_date;
        }

      if (releaseDate) {
        return {
          ...trackWithStandardReleaseDate,
          releaseDate: releaseDate
        };
      }

      return trackWithStandardReleaseDate;

    } catch (error) {
      return trackWithStandardReleaseDate;
    }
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
                refreshCurrentPlaylist: async () => {
                    const path = Platform.History.location.pathname;
                    Platform.History.push("/library");
                    await wait(500);
                    Platform.History.push(path);
                },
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


  async function getDeezerGenres(isrc, gatewayUrl = null) {
    const MAX_RETRIES = 3;
    let retryDelay = 1500;

    let rawGatewayUrl = gatewayUrl || DEEZER_GATEWAY_URL;
    let baseUrl = rawGatewayUrl.split('?')[0];

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
            const requestUrl = `${baseUrl}?isrc=${isrc}`;

            const response = await requestBackend(requestUrl);

            if (response.status === 429) throw new Error("Gateway Rate Limit");
            if (!response.ok) throw new Error(`Gateway Error: HTTP ${response.status}`);

            const result = await response.json();

            if (result.isNotFound) return [];

            if (result.error) {
                const msg = result.error.message || "";
                if (result.error.code === 800) return [];
                if (msg.includes("Quota")) throw new Error("Deezer API Quota");
                throw new Error(`Deezer API Error: ${msg}`);
            }

            const genreData = result.data?.genres?.data;
            if (genreData && Array.isArray(genreData)) {
                return genreData.flatMap(genre =>
                    genre.name.toLowerCase().split('/').map(g => g.trim()).filter(g => g.length > 0)
                );
            }

            return [];

        } catch (error) {
            if (error.message.includes("Gateway") || error.message.includes("Network") || error.message.includes("Quota")) {
                throw error;
            }

            if (attempt === MAX_RETRIES) throw error;
            await wait(retryDelay);
            retryDelay *= 1.5;
        }
    }
  }

  function containsYear(str) {
    return /(?:19|20)\d{2}|\d{2}s|\d{2}th/.test(str);
  }

  async function getGenresFromTurso(identifiers, type = 'ids') {
    const results = new Map() as Map<string, ClientData> & { _queriedKeys?: Set<string> };
    results._queriedKeys = new Set<ClientData>();
    if (!identifiers || identifiers.length === 0) return results;

    const BATCH_SIZE = 400;
    const validId = type === 'isrcs' ? /^[a-zA-Z0-9]{12}$/ : /^[a-zA-Z0-9]{22}$/;
    const cleanIds = [...new Set<string>(identifiers
      .filter(id => typeof id === 'string')
      .map(id => type === 'ids' ? id.replace(/^spotify:track:/, '') : id)
      .filter(id => validId.test(id)))];
    if (cleanIds.length === 0) return results;

    const batches = [];
    for (let i = 0; i < cleanIds.length; i += BATCH_SIZE) {
      batches.push(cleanIds.slice(i, i + BATCH_SIZE));
    }

    let idx = 0;
    const worker = async () => {
      while (idx < batches.length) {
        const batch = batches[idx++];
        const payload = type === 'isrcs' ? { isrcs: batch } : { ids: batch };
        try {
          const response = await requestBackend(`${GENRE_CACHE_URL}/genres/read`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify(payload)
          });
          if (!response.ok) {
            const errorText = await response.text();
            console.error(`Gateway error (${response.status}):`, errorText);
            continue;
          }
          const data = await response.json();
          for (const key in data) results.set(key, data[key]);
          for (let j = 0; j < batch.length; j++) {
            results._queriedKeys.add(type === 'ids' ? `spotify:track:${batch[j]}` : batch[j]);
          }
        } catch (error) {
          console.error(`Error fetching genres from Turso gateway (${type}):`, error);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(5, batches.length) }, worker));
    return results;
  }


  async function getArtistGenresFromTurso(artistIds, { includeEveryNoise = true,  includeSpotify = false } = {}) {
    const results = createArtistGenreRead(includeEveryNoise, includeSpotify);
    if (!artistIds || artistIds.length === 0 || ((!includeEveryNoise) && !includeSpotify)) return results;
    const BATCH_SIZE = 400;
    const cleanIds = [...new Set<ClientData>(artistIds.map(id => id?.includes(':') ? id.split(':').pop() : id).filter(Boolean))];
    if (cleanIds.length === 0) return results;

    const batches = [];
    for (let i = 0; i < cleanIds.length; i += BATCH_SIZE) {
      batches.push(cleanIds.slice(i, i + BATCH_SIZE));
    }

    let idx = 0;
    const worker = async () => {
      while (idx < batches.length) {
        const batch = batches[idx++];
        try {

          const payload = { ids: batch, include_everynoise: includeEveryNoise, include_spotify: includeSpotify };
          const response = await requestBackend(`${GENRE_CACHE_URL}/artists/read`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify(payload)
          });
          if (!response.ok) continue;
          readArtistGenreRows(results, batch, await response.json() as ArtistGenreRows);
        } catch (e) {
          console.warn("[BoxsMix] Failed to fetch artist genres from Turso:", e);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(5, batches.length) }, worker));
    return results;
  }

  async function getArtistEveryNoiseFromTurso(artistIds) {
    return getArtistGenresFromTurso(artistIds, { includeEveryNoise: true,  includeSpotify: false });
  }

  function rememberSpotifyArtistGenres(artistIds: Iterable<string>, result?: ArtistGenreRead | null) {
    return idb.setMany('artistGenres', cacheSpotifyArtistGenres(artistGenreCache, artistIds, result));
  }

  async function fetchSpotifyArtistGenresFromCache(artistIds, preFetchedTursoMap: ArtistGenreRead | null = null) {
    const cleanIds = [...new Set<ClientData>((artistIds || []).map(id => (typeof id === 'string' && id.includes(':')) ? id.split(':').pop() : id).filter(Boolean))];
    if (cleanIds.length === 0) return artistGenreCache;

    const missingInMem = cleanIds.filter(id => !artistGenreCache.has(id));
    if (missingInMem.length > 0) {
      const cachedIdb = await idb.getMany('artistGenres', missingInMem, CACHE_EXPIRE_GENRES);
      restoreSpotifyArtistGenres(artistGenreCache, cachedIdb);
    }

    const inFlight = cleanIds.filter(id => !artistGenreCache.has(id) && pendingSpotifyArtistFetches.has(id));
    if (inFlight.length > 0) {
      await Promise.allSettled(inFlight.map(id => pendingSpotifyArtistFetches.get(id)));
    }

    const missingInIdb = cleanIds.filter(id => !artistGenreCache.has(id));
    if (missingInIdb.length > 0) {
      const prefetched = preFetchedTursoMap?.includeSpotify ? preFetchedTursoMap : null;
      const fromPrefetch = missingInIdb.filter(id => prefetched?.queriedIds.has(id));
      const persistedPrefetch = rememberSpotifyArtistGenres(fromPrefetch, prefetched);
      const stillMissing = missingInIdb.filter(id => !prefetched?.queriedIds.has(id));

      if (stillMissing.length > 0) {
        const fetchPromise = (async () => {
          const tursoResults = await getArtistGenresFromTurso(stillMissing, { includeEveryNoise: false,  includeSpotify: true });
          await rememberSpotifyArtistGenres(stillMissing, tursoResults);
        })();
        stillMissing.forEach(id => pendingSpotifyArtistFetches.set(id, fetchPromise));
        try {
          await Promise.all([fetchPromise, persistedPrefetch]);
        } finally {
          stillMissing.forEach(id => pendingSpotifyArtistFetches.delete(id));
        }
      } else {
        await persistedPrefetch;
      }
    }

    return artistGenreCache;
  }

  let metadataSyncSupported = true;

  async function syncReadFromTurso({ artistIds = [], includeEveryNoise = false,  includeSpotify = false, trackIsrcs = [], trackIds = [] } = {}) {
    const cleanArtistIds = [...new Set((artistIds || []).map(id => id?.includes(':') ? id.split(':').pop() : id).filter(Boolean))];
    const cleanIsrcs = [...new Set((trackIsrcs || []).filter(Boolean))];
    const cleanTrackIds = [...new Set((trackIds || []).map(id => id?.includes(':') ? id.split(':').pop() : id).filter(Boolean))];
    const wantArtists = cleanArtistIds.length > 0 && ((includeEveryNoise) || includeSpotify);

    const artists = createArtistGenreRead(includeEveryNoise, includeSpotify);
    const tracksByIsrc = new Map() as Map<string, ClientData> & { _queriedKeys?: Set<string> };
    tracksByIsrc._queriedKeys = new Set<ClientData>();
    const tracksById = new Map() as Map<string, ClientData> & { _queriedKeys?: Set<string> };
    tracksById._queriedKeys = new Set<ClientData>();

    if (!wantArtists && cleanIsrcs.length === 0 && cleanTrackIds.length === 0) {
      return { artists, tracksByIsrc, tracksById };
    }

    if (metadataSyncSupported && cleanArtistIds.length <= 400 && cleanIsrcs.length <= 400 && cleanTrackIds.length <= 400) {
      try {
        const response = await requestBackend(`${GENRE_CACHE_URL}/sync/read`, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({
            artist_ids: wantArtists ? cleanArtistIds : [],
            include_everynoise: includeEveryNoise,

            include_spotify: includeSpotify,
            track_isrcs: cleanIsrcs,
            track_ids: cleanTrackIds
          })
        });
        if (response.status === 404) {
          metadataSyncSupported = false;
        } else {
          if (!response.ok) return { artists, tracksByIsrc, tracksById };
          const data = await response.json() as MetadataSyncResponse;
          if (wantArtists) {
            readArtistGenreRows(artists, cleanArtistIds, data.artists);
          }
          if (cleanIsrcs.length > 0) {
            for (const k in (data.tracks_by_isrc || {})) tracksByIsrc.set(k, data.tracks_by_isrc[k]);
            for (let i = 0; i < cleanIsrcs.length; i++) tracksByIsrc._queriedKeys.add(cleanIsrcs[i]);
          }
          if (cleanTrackIds.length > 0) {
            for (const k in (data.tracks_by_id || {})) tracksById.set(k, data.tracks_by_id[k]);
            for (let i = 0; i < cleanTrackIds.length; i++) tracksById._queriedKeys.add(`spotify:track:${cleanTrackIds[i]}`);
          }
          return { artists, tracksByIsrc, tracksById };
        }
      } catch (e) {
        console.warn("[BoxsMix] Failed to sync read genres from Turso:", e);
        return { artists, tracksByIsrc, tracksById };
      }
    }

    const [fbArtists, fbIsrc, fbId] = await Promise.all([
      wantArtists ? getArtistGenresFromTurso(cleanArtistIds, { includeEveryNoise,  includeSpotify }) : Promise.resolve(artists),
      cleanIsrcs.length > 0 ? getGenresFromTurso(cleanIsrcs, 'isrcs') : Promise.resolve(tracksByIsrc),
      cleanTrackIds.length > 0 ? getGenresFromTurso(cleanTrackIds, 'ids') : Promise.resolve(tracksById)
    ]);
    return { artists: fbArtists, tracksByIsrc: fbIsrc, tracksById: fbId };
  }

  async function fetchEveryNoiseArtistGenres(artistIds, onProgress = null, preFetchedTursoMap = null) {
    const uniqueIds = [...new Set<ClientData>((artistIds || []).filter(Boolean))];
    if (uniqueIds.length === 0) {
      onProgress?.(100);
      return everyNoiseCache;
    }

    const missingInMem = uniqueIds.filter(id => !everyNoiseCache.has(id));
    if (missingInMem.length > 0) {
      const cachedIdb = await idb.getMany('everyNoiseArtistTags', missingInMem, CACHE_EXPIRE_EVERYNOISE);
      cachedIdb.forEach((val, key) => {
        if (val !== null && val !== undefined) everyNoiseCache.set(key, val);
      });
    }

    const inFlight = uniqueIds.filter(id => !everyNoiseCache.has(id) && pendingEveryNoiseFetches.has(id));
    if (inFlight.length > 0) {
      await Promise.allSettled(inFlight.map(id => pendingEveryNoiseFetches.get(id)));
    }

    const missingInIdb = uniqueIds.filter(id => !everyNoiseCache.has(id));
    if (missingInIdb.length > 0) {
      const prefetched = preFetchedTursoMap?.includeEveryNoise ? preFetchedTursoMap : null;
      const idsForTurso = missingInIdb.filter(id => !prefetched?.queriedIds.has(id));
      const fetchedTurso = idsForTurso.length > 0 ? await getArtistEveryNoiseFromTurso(idsForTurso) : null;
      const idbEntriesFromTurso = [];
      missingInIdb.forEach(id => {
        const val = prefetched?.queriedIds.has(id) ? prefetched.rows.get(id) : fetchedTurso?.rows.get(id);
        if (val && Array.isArray(val.genres)) {
          everyNoiseCache.set(id, val.genres);
          idbEntriesFromTurso.push({ key: id, val: val.genres });
        }
      });
      if (idbEntriesFromTurso.length > 0 && idb.setMany) {
        await idb.setMany('everyNoiseArtistTags', idbEntriesFromTurso);
      }
    }

    const missingEverywhere = uniqueIds.filter(id => !everyNoiseCache.has(id));
    if (missingEverywhere.length > 0) {
      const idbEntriesFromGw = [];
      const chunks = [];
      for (let i = 0; i < missingEverywhere.length; i += 50) {
        chunks.push(missingEverywhere.slice(i, i + 50));
      }

      let processedCount = 0;
      let chunkIndex = 0;
      const CONCURRENCY = Math.min(6, chunks.length);

      const processChunk = async (batch) => {
        const sortedBatch = [...batch].sort();
        const idsString = sortedBatch.join(',');
        let data = null;

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const res = await requestBackend(`${EVERYNOISE_GATEWAY_URL}${idsString}`, { signal: AbortSignal.timeout(16000) });
            if (res.ok) {
              data = await res.json();
              break;
            }
          } catch (_) {
            if (attempt === 0) await wait(250);
          }
        }

        sortedBatch.forEach(artistId => {
          if (data !== null) {
            const rawGenres = (sortedBatch.length === 1 && Array.isArray(data)) ? data : ((typeof data === 'object' && !Array.isArray(data) && data[artistId]) || []);
            everyNoiseCache.set(artistId, rawGenres);
            idbEntriesFromGw.push({ key: artistId, val: rawGenres });
          } else {
            everyNoiseCache.set(artistId, []);
          }
        });

        processedCount += sortedBatch.length;
        onProgress?.(Math.round((processedCount / missingEverywhere.length) * 100));
      };

      const worker = async () => {
        while (chunkIndex < chunks.length) {
          const batch = chunks[chunkIndex++];
          const batchPromise = processChunk(batch);
          batch.forEach(id => pendingEveryNoiseFetches.set(id, batchPromise));
          try {
            await batchPromise;
          } finally {
            batch.forEach(id => pendingEveryNoiseFetches.delete(id));
          }
        }
      };

      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

      if (idbEntriesFromGw.length > 0 && idb.setMany) {
        await idb.setMany('everyNoiseArtistTags', idbEntriesFromGw);
      }
    }

    onProgress?.(100);
    return everyNoiseCache;
  }


  async function fetchAllTrackGenres(tracks, updateProgressCallback = null, onGenresReadyCallback = null, requestedSources = null) {
    if (!tracks || tracks.length === 0) {
      return { trackGenreMap: new Map(), rawTrackGenres: new Map() };
    }

    let reqSources;
    if (requestedSources) {
      reqSources = { ...requestedSources };
    } else {
      reqSources = getGenreFilterSources();
      if (!SPOTIFY_TRACK_GENRES_WORKING) {
        reqSources.spotify_artist = true;

        reqSources.deezer = true;
        reqSources.everynoise_artist = true;
      }
    }
    reqSources.apple_music = reqSources.deezer;

    const needsExternal = (reqSources.deezer) || reqSources.apple_music;
    const needsTurso = needsExternal || Boolean(boxsmixApi && reqSources.spotify_artist);

    const updateProgress = (msg) => {
      if (updateProgressCallback) updateProgressCallback(msg);
      else mainButton.innerText = msg;
    };

    if (sessionGenreCache.size > 30000) {
      sessionGenreCache.clear();
    }

    const cleanArtistId = (val) => {
      if (!val || typeof val !== 'string') return null;
      if (Spicetify?.URI?.isLocal ? Spicetify.URI.isLocal(val) : val.startsWith('spotify:local:')) return null;
      return val.includes(':') ? val.split(':').pop() : val;
    };

    const getTrackArtistIds = (t) => {
      const ids = [];
      if (t.artistUris && Array.isArray(t.artistUris)) {
        t.artistUris.forEach(uri => {
          const id = cleanArtistId(uri);
          if (id) ids.push(id);
        });
      }
      if (ids.length === 0 && t.artists && Array.isArray(t.artists)) {
        t.artists.forEach(a => {
          const id = cleanArtistId(a.id || a.uri);
          if (id) ids.push(id);
        });
      }
      if (ids.length === 0 && t.track?.artists && Array.isArray(t.track.artists)) {
        t.track.artists.forEach(a => {
          const id = cleanArtistId(a.id || a.uri);
          if (id) ids.push(id);
        });
      }
      return ids;
    };

    const trackInfoList = tracks.map(t => {
      const isLocal = Spicetify.URI.isLocal(t.uri);
      const artistIds = isLocal ? [] : getTrackArtistIds(t);
      const primaryArtistName = (t.artistName || t.artists?.[0]?.name || t.track?.artists?.[0]?.name || '').trim();
      const namesLower = new Set<ClientData>();
      if (primaryArtistName && primaryArtistName !== 'Unknown Artist') namesLower.add(primaryArtistName.toLowerCase());
      const rawArtists = t.artists?.length ? t.artists : (t.track?.artists?.length ? t.track.artists : []);
      rawArtists.forEach(a => {
        const n = a?.name?.trim()?.toLowerCase();
        if (n && n !== 'unknown artist') namesLower.add(n);
      });
      if (t.allArtists) {
        t.allArtists.split(', ').forEach(n => {
          const trimmed = n.trim().toLowerCase();
          if (trimmed && trimmed !== 'unknown artist') namesLower.add(trimmed);
        });
      }
      const trackId = isLocal ? null : (t.trackId || (t.uri?.startsWith('spotify:track:') ? t.uri.split(':')[2] : null));
      return { isLocal, artistIds, primaryArtistId: artistIds[0] || null, primaryArtistName, artistNamesLower: Array.from(namesLower), trackId };
    });

    const flattenAudioFeatures = (data) => {
      if (data && data.audio_features) {
        Object.assign(data, data.audio_features);
      }
      return data;
    };

    const genreMap = await getGenreMapping();

    const branchWeights = {
      en: reqSources.everynoise_artist ? 25 : 0,
      spArtist: reqSources.spotify_artist ? 15 : 0,

      native: reqSources.spotify_track ? 35 : 0,
      ext: (needsTurso || needsExternal) ? 40 : 0
    };
    const totalBranchWeight = (branchWeights.en + branchWeights.spArtist + branchWeights.native + branchWeights.ext) || 1;
    const branchProgress = { en: 0, spArtist: 0,  native: 0, ext: 0 };
    const activeBranches = Object.keys(branchWeights).filter(k => branchWeights[k] > 0);
    let lastReportedText = "";
    let soloStartTime = null;
    let soloTimer = null;
    let isCheckingTurso = needsTurso;
    const tursoSafetyTimer = needsTurso ? setTimeout(() => { isCheckingTurso = false; }, 10000) : null;

    const getSlowSourceLabel = (branchKey) => {
      if (branchKey === 'en') return "EveryNoise";
      if (branchKey === 'spArtist') return "Spotify Artist";

      if (branchKey === 'native') return "Spotify Track";
      if (branchKey === 'ext') {
        if (reqSources.deezer || reqSources.apple_music) return "Deezer";

        return "External";
      }
      return "";
    };

    const calcOverall = () => (
      (branchProgress.en * branchWeights.en) +
      (branchProgress.spArtist * branchWeights.spArtist) +
      (branchProgress.native * branchWeights.native) +
      (branchProgress.ext * branchWeights.ext)
    ) / totalBranchWeight;

    const notifyProgress = (branch, pct) => {
      branchProgress[branch] = Math.max(0, Math.min(100, pct));
      if (isCheckingTurso) return;

      const rounded = Math.floor(calcOverall());
      if (rounded > 0 && rounded < 100) {
        const unfinished = activeBranches.filter(k => branchProgress[k] < 100);
        let prefix = "";

        if (unfinished.length === 1 && activeBranches.length > 1) {
          if (!soloStartTime) {
            soloStartTime = Date.now();
            soloTimer = setTimeout(() => {
              const currentUnfinished = activeBranches.filter(k => branchProgress[k] < 100);
              if (currentUnfinished.length === 1) {
                const updatedOverall = Math.floor(calcOverall());
                if (updatedOverall > 0 && updatedOverall < 100) {
                  const delayedText = `${getSlowSourceLabel(currentUnfinished[0])} ${updatedOverall}%`;
                  lastReportedText = delayedText;
                  updateProgress(delayedText);
                }
              }
            }, 15000);
          } else if (Date.now() - soloStartTime >= 15000) {
            prefix = `${getSlowSourceLabel(unfinished[0])} `;
          }
        } else if (unfinished.length > 1) {
          soloStartTime = null;
          if (soloTimer) {
            clearTimeout(soloTimer);
            soloTimer = null;
          }
        }

        const textToReport = `${prefix}${rounded}%`;
        if (textToReport !== lastReportedText) {
          lastReportedText = textToReport;
          updateProgress(textToReport);
        }
      }
    };

    updateProgress("Checking...");

    const runArtistBranches = async () => {
      if ((!reqSources.everynoise_artist && !reqSources.spotify_artist)) {
        notifyProgress('en', 100);
        notifyProgress('spArtist', 100);
        return;
      }

      try {
        const allPlaylistArtistIdsSet = new Set<ClientData>();
        const primaryArtistEntryMap = new Map();
        for (let i = 0; i < trackInfoList.length; i++) {
          const info = trackInfoList[i];
          if (info.isLocal) continue;
          if (reqSources.everynoise_artist || reqSources.spotify_artist) {
            info.artistIds.forEach(id => allPlaylistArtistIdsSet.add(id));
          }

        }
        const allPlaylistArtistIds = Array.from(allPlaylistArtistIdsSet);
        const primaryArtistEntries = Array.from(primaryArtistEntryMap.values());

        let preFetchedArtistTurso = null;
        const enabledArtistCount = (reqSources.everynoise_artist ? 1 : 0) + (reqSources.spotify_artist ? 1 : 0) + (0);
        if (enabledArtistCount >= 2 && (allPlaylistArtistIds.length > 0 || primaryArtistEntries.length > 0)) {
          await Promise.all([
            (reqSources.everynoise_artist && allPlaylistArtistIds.length > 0) ? (async () => {
              const missingMem = allPlaylistArtistIds.filter(id => !everyNoiseCache.has(id));
              if (missingMem.length > 0) {
                const cached = await idb.getMany('everyNoiseArtistTags', missingMem, CACHE_EXPIRE_EVERYNOISE);
                cached.forEach((val, key) => { if (val !== null && val !== undefined) everyNoiseCache.set(key, val); });
              }
            })() : Promise.resolve(),
            (reqSources.spotify_artist && allPlaylistArtistIds.length > 0) ? (async () => {
              const missingMem = allPlaylistArtistIds.filter(id => !artistGenreCache.has(id));
              if (missingMem.length > 0) {
                const cached = await idb.getMany('artistGenres', missingMem, CACHE_EXPIRE_GENRES);
                restoreSpotifyArtistGenres(artistGenreCache, cached);
              }
            })() : Promise.resolve(),
            Promise.resolve()
          ]);
          const missingEnIds = reqSources.everynoise_artist ? allPlaylistArtistIds.filter(id => !everyNoiseCache.has(id) && !pendingEveryNoiseFetches.has(id)) : [];
          const missingSpIds = reqSources.spotify_artist ? allPlaylistArtistIds.filter(id => !artistGenreCache.has(id) && !pendingSpotifyArtistFetches.has(id)) : [];

          const nonEmptyCount = (missingEnIds.length > 0 ? 1 : 0) + (missingSpIds.length > 0 ? 1 : 0);
          if (nonEmptyCount >= 2) {
            preFetchedArtistTurso = await getArtistGenresFromTurso(
              [...new Set([...missingEnIds, ...missingSpIds])],
              { includeEveryNoise: missingEnIds.length > 0,  includeSpotify: missingSpIds.length > 0 }
            );
          }
        }

        await Promise.all([
          reqSources.everynoise_artist
            ? fetchEveryNoiseArtistGenres(allPlaylistArtistIds, (p) => notifyProgress('en', p), preFetchedArtistTurso).catch(() => {}).finally(() => notifyProgress('en', 100))
            : (notifyProgress('en', 100), Promise.resolve()),
          reqSources.spotify_artist
            ? fetchSpotifyArtistGenresFromCache(allPlaylistArtistIds, preFetchedArtistTurso).catch(() => {}).finally(() => notifyProgress('spArtist', 100))
            : (notifyProgress('spArtist', 100), Promise.resolve()),
        ]);
      } catch (err) {
        notifyProgress('en', 100);
        notifyProgress('spArtist', 100);
      }
    };

    const runNativeTrackBranch = async () => {
      if (!reqSources.spotify_track) {
        notifyProgress('native', 100);
        return new Map();
      }

      try {
        const resultMap = new Map() as Map<string, ClientData> & { _scoresMap?: Map<string, ClientData> };
        const scoresMap = new Map();
        resultMap._scoresMap = scoresMap;
        const urisToFetch = [];

        tracks.forEach(t => {
          if (Spicetify.URI.isLocal(t.uri) || !t.uri.startsWith('spotify:track:')) return;
          const cachedSession = sessionGenreCache.get(t.uri);
          if (cachedSession && Array.isArray(cachedSession.spotify_track_genres) && cachedSession._spotify_track_genre_scores) {
            resultMap.set(t.uri, cachedSession.spotify_track_genres);
            scoresMap.set(t.uri, cachedSession._spotify_track_genre_scores);
          } else {
            urisToFetch.push(t.uri);
          }
        });

        const uniqueUris = [...new Set(urisToFetch)];
        if (uniqueUris.length === 0) {
          notifyProgress('native', 100);
          return resultMap;
        }

        const BATCH_SIZE = 1000;
        let processed = 0;

        for (let i = 0; i < uniqueUris.length; i += BATCH_SIZE) {
          const batch = uniqueUris.slice(i, i + BATCH_SIZE);
          const nativeGenresMap = await fetchNativeSpotifyTrackGenresBatch(batch);

          batch.forEach(uri => {
            const nativeGenres = nativeGenresMap.get(uri) || [];
            const validNative = nativeGenres.filter(g => {
              const name = g.name.toLowerCase();
              return !/^\d+$/.test(name) && !isCountryOnly(name) && isWhitelistedGenre(name, genreMap);
            });

            const finalNative = [];
            const trackScores = {};
            validNative.forEach(g => {
              if (g.score >= SPOTIFY_TRACK_GENRE_MIN_SCORE) {
                finalNative.push(g.name);
                trackScores[g.name] = g.score;
              }
            });

            resultMap.set(uri, finalNative);
            scoresMap.set(uri, trackScores);
          });

          processed += batch.length;
          notifyProgress('native', Math.round((processed / uniqueUris.length) * 100));
          await wait(0);
        }

        notifyProgress('native', 100);
        return resultMap;
      } catch (err) {
        notifyProgress('native', 100);
        return new Map();
      }
    };

    const runExternalPipelineBranch = async () => {
      if (!needsTurso && !needsExternal) {
        notifyProgress('ext', 100);
        return new Map();
      }

      try {
        const trackUris = tracks.map(t => t.uri);
        const finalGenresMap = new Map();
        const urisNotInSession = [];
        const missingUris = [];
        const todayInDays = Math.floor(Date.now() / 86400000);

        const isStaleByAge = (cached) => {
          const daysSinceLastUpdate = cached.updated_at ? (todayInDays - cached.updated_at) : 9999;
          if (!cached.release_date) return false;
          const daysSinceRelease = todayInDays - cached.release_date;
          let refetchCooldown = daysSinceRelease <= 5 ? 2 : 5;
          if (daysSinceLastUpdate < refetchCooldown) return false;
          if (daysSinceRelease < 30) return true;
          const allGenresEmpty = (!cached.spotify_artist_genres?.length) &&
                                 (!cached.deezer_genres?.length) &&
                                 (!cached.apple_music_genres?.length);
          if (allGenresEmpty && (daysSinceLastUpdate > 180 || daysSinceRelease < 70)) return true;
          let sourceCount = 0;
          if (cached.spotify_artist_genres?.length > 0) sourceCount++;
          if (cached.deezer_genres?.length > 0) sourceCount++;
          if (cached.apple_music_genres?.length > 0) sourceCount++;
          return sourceCount === 1 && daysSinceRelease < 40;
        };

        const isDataStale = (cached) => {
          if (!cached) return true;

          if (reqSources.deezer && !cached.deezer_genres?.length && !cached._deezer_checked) return true;
          return needsExternal ? isStaleByAge(cached) : false;
        };

        trackUris.forEach(uri => {
          const cached = sessionGenreCache.get(uri);
          if (cached && cached._turso_checked) {
            if (!isDataStale(cached)) finalGenresMap.set(uri, cached);
            else missingUris.push(uri);
          } else {
            urisNotInSession.push(uri);
          }
        });

        let cachedGenresByUri = new Map();
        try {
          if (urisNotInSession.length > 0 && needsTurso) {
            cachedGenresByUri = await getGenresFromTurso(urisNotInSession, 'ids');
            cachedGenresByUri.forEach(val => {
              val._turso_checked = true;

              val._deezer_checked = true;
              val._sp_artist_checked = readTrackSpotifyArtistGenres(val.spotify_artist_genres) !== undefined;
            });
          }
        } finally {
          if (tursoSafetyTimer) clearTimeout(tursoSafetyTimer);
          isCheckingTurso = false;
        }

        urisNotInSession.forEach(uri => {
          let cached = cachedGenresByUri.get(uri);
          if (cached) cached = flattenAudioFeatures(cached);
          if (!cached || isDataStale(cached)) {
            missingUris.push(uri);
          } else {
            finalGenresMap.set(uri, cached);
          }
        });

        const tracksToFetch = tracks.filter(t => missingUris.includes(t.uri));
        const tracksWithIsrcs = [];

        if (tracksToFetch.length > 0) {
          if (needsTurso) {
            const CHUNK_SIZE = 500;
            let processedCount = 0;
            for (let i = 0; i < tracksToFetch.length; i += CHUNK_SIZE) {
              const chunk = tracksToFetch.slice(i, i + CHUNK_SIZE);
              const chunkUris = chunk.map(t => t.uri);
              try {
                const fetchedMetaMap = await fetchCoreMetadataBatch(chunkUris);
                chunk.forEach(t => {
                  const meta = fetchedMetaMap.get(t.uri);
                  tracksWithIsrcs.push({
                    uri: t.uri,
                    isrc: meta?.isrc || null,
                    details: null,
                    originalTrack: t
                  });
                });
              } catch (error) {
                chunk.forEach(t => tracksWithIsrcs.push({ uri: t.uri, isrc: null, details: null, originalTrack: t }));
              }
              processedCount += chunk.length;
              notifyProgress('ext', Math.round((processedCount / tracksToFetch.length) * 20));
            }
          } else {
            tracksToFetch.forEach(t => tracksWithIsrcs.push({ uri: t.uri, isrc: null, details: null, originalTrack: t }));
          }
        }

        const isrcsToCheck = [...new Set(tracksWithIsrcs.map(t => t.isrc).filter(Boolean))];
        const cachedGenresByIsrc = new Map();
        const isrcsNotInSession = [];

        isrcsToCheck.forEach(isrc => {
          const cachedByIsrc = sessionGenreCache.get(isrc);
          if (cachedByIsrc && cachedByIsrc._turso_checked) {
            cachedGenresByIsrc.set(isrc, cachedByIsrc);
          } else {
            isrcsNotInSession.push(isrc);
          }
        });

        if (isrcsNotInSession.length > 0 && needsTurso) {
          const tursoResults = await getGenresFromTurso(isrcsNotInSession, 'isrcs');
          tursoResults.forEach((val, key) => {
            const flattenedVal = flattenAudioFeatures(val);
            flattenedVal._turso_checked = true;

            flattenedVal._deezer_checked = true;
            flattenedVal._sp_artist_checked = readTrackSpotifyArtistGenres(flattenedVal.spotify_artist_genres) !== undefined;
            cachedGenresByIsrc.set(key, flattenedVal);
            sessionGenreCache.set(key, flattenedVal);
          });
        }

        const tracksNeedingExternalFetch = [];

        tracksWithIsrcs.forEach(item => {
          const { uri, isrc } = item;
          if (isrc && cachedGenresByIsrc.has(isrc)) {
            const cached = cachedGenresByIsrc.get(isrc);
            if (!isDataStale(cached)) {
              finalGenresMap.set(uri, cached);
              return;
            }
          }
          tracksNeedingExternalFetch.push(item);
        });

        const fetchSingleTrackGenresExternal = async (trackUri, preFetchedTrackDetails = null, deezerGatewayUrl = null, existingData = null) => {
          const spotifyGenres = readTrackSpotifyArtistGenres(existingData?.spotify_artist_genres);
          const trackDetails = Spicetify.URI.isLocal(trackUri)
            ? null
            : (preFetchedTrackDetails || await fetchInternalTrackMetadata(trackUri.split(':')[2]));
          if (!trackDetails || trackDetails.error || !trackDetails?.artists?.length) {
            return {
              isrc: null,
              spotify_artist_genres: spotifyGenres,
              deezer_genres: [],
              apple_music_genres: [],
              release_date: null,
              _turso_checked: true,
              _deezer_checked: reqSources.deezer,
              _sp_artist_checked: existingData?._sp_artist_checked === true
            };
          }

          const isrc = trackDetails.external_ids?.isrc || null;
          let deezer_genres = existingData?.deezer_genres || [];
          if (reqSources.deezer && !existingData?._deezer_checked && isrc && deezerGatewayUrl) {
            deezer_genres = await getDeezerGenres(isrc, deezerGatewayUrl);
          }

          const apple_music_genres = existingData?.apple_music_genres || [];
          const releaseDateStr = trackDetails.album?.release_date;
          let releaseDateInDays = existingData?.release_date || null;
          if (releaseDateStr) {
            const dateObj = new Date(releaseDateStr);
            if (!isNaN(dateObj.getTime())) {
              releaseDateInDays = Math.floor(dateObj.getTime() / 86400000);
            }
          }

          return {
            isrc,
            spotify_artist_genres: spotifyGenres,
            deezer_genres,
            apple_music_genres,
            release_date: releaseDateInDays,
            _turso_checked: true,
            _deezer_checked: (reqSources.deezer || existingData?._deezer_checked),
            _sp_artist_checked: existingData?._sp_artist_checked === true
          };
        };

        if (tracksNeedingExternalFetch.length > 0 && needsExternal) {
          const totalToFetch = tracksNeedingExternalFetch.length;
          let fetchedCount = 0;
          const sharedQueue = [...tracksNeedingExternalFetch];

          const processItemResult = async (item, gatewayUrl = null) => {
            const existingData = cachedGenresByUri.get(item.uri) || cachedGenresByIsrc.get(item.isrc) || (sessionGenreCache.get(item.uri)?._turso_checked ? sessionGenreCache.get(item.uri) : null);
            if (existingData && isStaleByAge(existingData)) {
              existingData._deezer_checked = false;
            }

            let synthDetails = item.details;
            if (!synthDetails && item.originalTrack) {
              const trk = item.originalTrack;
              let artistsArr = trk.artists || trk.track?.artists || [];
              if (artistsArr.length === 0 && trk.artistUris) {
                const fallbacks = trk.allArtists ? trk.allArtists.split(', ') : [trk.artistName];
                artistsArr = trk.artistUris.map((u, idx) => ({
                  uri: u,
                  id: u ? u.split(':')[2] : null,
                  name: fallbacks[idx] || trk.artistName || 'Unknown Artist'
                }));
              }
              if (artistsArr.length > 0) {
                synthDetails = {
                  name: trk.songTitle || trk.name || '',
                  artists: artistsArr,
                  album: { release_date: trk.releaseDate || trk.track?.album?.release_date || null },
                  external_ids: { isrc: item.isrc }
                };
              }
            }

            const result = await fetchSingleTrackGenresExternal(item.uri, synthDetails, gatewayUrl, existingData);
            if (!result.isrc) result.isrc = item.isrc;
            finalGenresMap.set(item.uri, result);
          };

          if (reqSources.deezer || reqSources.apple_music) {
            const gateways = [
              { url: DEEZER_GATEWAY_URL, active: true, failures: 0, rateLimitedUntil: 0 }
            ];

            for (let i = gateways.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              [gateways[i], gateways[j]] = [gateways[j], gateways[i]];
            }

            const WORKERS_PER_GATEWAY = 3;
            const startGatewayWorkers = (gateway) => {
              const workers = [];
              for (let i = 0; i < WORKERS_PER_GATEWAY; i++) {
                workers.push(async () => {
                  while (sharedQueue.length > 0 && gateway.active) {
                    if (gateway.rateLimitedUntil > Date.now()) {
                      const waitTime = gateway.rateLimitedUntil - Date.now();
                      if (waitTime > 0) await wait(waitTime + Math.random() * 500);
                    }

                    if (sharedQueue.length === 0 || !gateway.active) break;
                    const item = sharedQueue.shift();
                    if (!item) break;

                    try {
                      await processItemResult(item, gateway.url);
                      fetchedCount++;
                      notifyProgress('ext', 20 + Math.round((fetchedCount / totalToFetch) * 80));
                      await wait(250);
                    } catch (error) {
                      const msg = error.message || '';
                      if (msg.includes('Rate Limit') || msg.includes('Quota') || msg.includes('429') || msg.includes('HTTP 5')) {
                        sharedQueue.push(item);
                        const newLimit = Date.now() + 5000 + (Math.random() * 3000);
                        if (newLimit > gateway.rateLimitedUntil) gateway.rateLimitedUntil = newLimit;
                      } else if (msg.includes('Gateway') || msg.includes('Network')) {
                        gateway.failures++;
                        sharedQueue.push(item);
                        if (gateway.failures >= 10) {
                          gateway.active = false;
                          break;
                        }
                        await wait(1000);
                      } else {
                        fetchedCount++;
                      }
                    }
                  }
                });
              }
              return Promise.all(workers.map(w => w()));
            };

            await Promise.all(gateways.map(gw => startGatewayWorkers(gw)));

            if (sharedQueue.length > 0) {
              for (const item of sharedQueue) {
                try {
                  await processItemResult(item, null);
                } catch (e) {} finally {
                  fetchedCount++;
                  notifyProgress('ext', 20 + Math.round((fetchedCount / totalToFetch) * 80));
                }
              }
            }
          } else {

            const totalConcurrency = 3;
            let currentIndex = 0;

            const worker = async () => {
              while (currentIndex < sharedQueue.length) {
                const item = sharedQueue[currentIndex++];
                if (!item) continue;
                try {
                  await processItemResult(item, null);
                } catch (e) {} finally {
                  fetchedCount++;
                  notifyProgress('ext', 20 + Math.round((fetchedCount / totalToFetch) * 80));
                }
              }
            };

            const workers = Array(Math.min(totalConcurrency, sharedQueue.length)).fill(null).map(() => worker());
            await Promise.all(workers);
          }
        }

        notifyProgress('ext', 100);
        return finalGenresMap;
      } catch (err) {
        if (tursoSafetyTimer) clearTimeout(tursoSafetyTimer);
        isCheckingTurso = false;
        notifyProgress('ext', 100);
        return new Map();
      }
    };

    const [, nativeTrackMap, externalMap] = await Promise.all([
      runArtistBranches(),
      runNativeTrackBranch(),
      runExternalPipelineBranch()
    ]);

    const finalGenresMap = new Map();
    const trackGenreMap = new Map();

    tracks.forEach((track, idx) => {
      const uri = track.uri;
      const info = trackInfoList[idx];
      const isLocal = info.isLocal;

      const sessionPrev = sessionGenreCache.get(uri) || null;
      const extData = externalMap.get(uri) || sessionPrev || {};

      let nativeGenres = isLocal ? [] : (extData.spotify_track_genres ?? sessionPrev?.spotify_track_genres);
      let nativeScores = isLocal ? null : (extData._spotify_track_genre_scores || sessionPrev?._spotify_track_genre_scores || null);
      if (reqSources.spotify_track && !isLocal) {
        nativeGenres = nativeTrackMap.get(uri) || extData.spotify_track_genres || sessionPrev?.spotify_track_genres || [];
        nativeScores = (nativeTrackMap as Map<string, Array<string>> & { _scoresMap?: Map<string, ClientData> })._scoresMap?.get(uri) || extData._spotify_track_genre_scores || sessionPrev?._spotify_track_genre_scores || null;
      }

      const trackArtistIds = !isLocal && (reqSources.everynoise_artist || reqSources.spotify_artist) ? info.artistIds : [];

      let enGenres = isLocal ? [] : (extData.everynoise_artist_genres || sessionPrev?.everynoise_artist_genres || []);
      if (reqSources.everynoise_artist && !isLocal) {
        const enSet = new Set<ClientData>();
        trackArtistIds.forEach(id => {
          const fromCache = everyNoiseCache.get(id);
          if (Array.isArray(fromCache)) fromCache.forEach(g => enSet.add(g));
        });
        enGenres = Array.from(enSet);
      }

      let spArtistGenres = isLocal ? [] : (extData.spotify_artist_genres || sessionPrev?.spotify_artist_genres || []);
      if (reqSources.spotify_artist && !isLocal) {
        spArtistGenres = trackSpotifyArtistGenres(trackArtistIds, artistGenreCache, spArtistGenres);
      }


      let parsedReleaseDate = extData.release_date || sessionPrev?.release_date || null;
      if (!parsedReleaseDate && track.releaseDate) {
        const ms = new Date(track.releaseDate).getTime();
        if (!isNaN(ms)) parsedReleaseDate = Math.floor(ms / 86400000);
      }

      const trackRecord = {
        isrc: extData.isrc || sessionPrev?.isrc || track.track?.external_ids?.isrc || track.external_ids?.isrc || null,
        spotify_artist_genres: spArtistGenres,

        deezer_genres: extData.deezer_genres || sessionPrev?.deezer_genres || [],
        apple_music_genres: extData.apple_music_genres || sessionPrev?.apple_music_genres || [],
        everynoise_artist_genres: enGenres,
        spotify_track_genres: nativeGenres,
        _spotify_track_genre_scores: nativeScores,
        release_date: parsedReleaseDate,
        _turso_checked: Boolean(extData._turso_checked || sessionPrev?._turso_checked),

        _deezer_checked: (extData._deezer_checked || sessionPrev?._deezer_checked || reqSources.deezer),
        _sp_artist_checked: Boolean(extData._sp_artist_checked || sessionPrev?._sp_artist_checked ||
          (reqSources.spotify_artist && trackArtistIds.length > 0 && trackArtistIds.every(id => artistGenreCache.has(id)))),
        _everynoise_checked: (reqSources.everynoise_artist || extData._everynoise_checked || sessionPrev?._everynoise_checked)
      };

      finalGenresMap.set(uri, trackRecord);
      sessionGenreCache.set(uri, trackRecord);
      if (trackRecord.isrc) sessionGenreCache.set(trackRecord.isrc, trackRecord);

      const combined = [];
      if (reqSources.spotify_track && nativeGenres?.length) combined.push(...nativeGenres.map(g => ({ name: g, source: 'spotify_track' })));

      if (reqSources.spotify_artist) combined.push(...trackRecord.spotify_artist_genres.map(g => ({ name: g, source: 'spotify' })));

      if (reqSources.deezer) combined.push(...trackRecord.deezer_genres.map(g => ({ name: g, source: 'deezer' })));
      if (reqSources.apple_music) combined.push(...trackRecord.apple_music_genres.map(g => ({ name: g, source: 'apple_music' })));
      if (reqSources.everynoise_artist) combined.push(...enGenres.map(g => ({ name: g, source: 'everynoise' })));

      const mappedAndNormalized = mapAndNormalizeGenres(combined);
      const finalUnique = Array.from(new Set(mappedAndNormalized.map(g => JSON.stringify(g)))).map(s => JSON.parse(s));
      if (nativeScores) {
        const rawEntries = Object.entries<ClientData>(nativeScores).map(([name, score]) => ({ name, score }));
        finalUnique.forEach(g => {
          if (g.source === 'spotify_track') {
            g.score = resolveMappedGenreScore(g.name, rawEntries);
          }
        });
      }
      trackGenreMap.set(uri, finalUnique);
    });

    if (soloTimer) {
      clearTimeout(soloTimer);
      soloTimer = null;
    }

    updateProgress("Ready");

    if (onGenresReadyCallback) {
      onGenresReadyCallback({ trackGenreMap, rawTrackGenres: finalGenresMap });
    }

    return { trackGenreMap, rawTrackGenres: finalGenresMap };
  }

  const GENRE_FILTER_CLEANUP_KEYWORDS = [
    "spotify", "deezer",
    "my top", "favorite", "fave", "playlist",
    "library", "seen live", "radio", "stream"
  ];

  const GENRE_FILTER_ALLOWED_MOOD_GENRES = new Set(["club", "epic", "rain", "ethereal"]);

  const CURATED_GENRE_MULTIWORD_MODIFIERS = [
    "female fronted", "male fronted", "old school", "old skool", "new school",
    "new wave of", "lo fi", "hi fi", "avant garde",
    "early 50s", "early 60s", "early 70s", "early 80s", "early 90s", "early 00s",
    "late 50s", "late 60s", "late 70s", "late 80s", "late 90s", "late 00s",
    "mid 60s", "mid 70s", "mid 80s", "mid 90s", "mid 00s"
  ];

  const CURATED_GENRE_MODIFIER_WORDS = new Set([
    "50s", "60s", "70s", "80s", "90s", "00s", "10s", "20s",
    "1950s", "1960s", "1970s", "1980s", "1990s", "2000s", "2010s", "2020s",
    "early", "late", "mid", "vintage", "retro", "classic", "modern", "contemporary",
    "traditional", "trad", "oldschool", "oldskool", "newschool", "underground", "mainstream",
    "experimental", "avant", "avantgarde", "progressive", "prog", "psychedelic", "psych",
    "melodic", "atmospheric", "symphonic", "orchestral", "cinematic", "acoustic", "instrumental",
    "vocal", "electric", "electronic", "electro", "synth", "cyber", "digital", "analog",
    "dark", "heavy", "soft", "light", "deep", "raw", "pure", "true", "brutal", "technical",
    "tech", "blackened", "cosmic", "ethereal", "dreamy", "ambient", "chill", "sad", "happy",
    "emotional", "aggressive", "fast", "slow", "uplifting", "euphoric", "hypnotic", "minimal",
    "minimalist", "industrial", "gothic", "goth", "pagan", "celtic", "medieval", "folk",
    "jazzy", "funky", "soulful", "bluesy", "groovy", "lofi", "indie", "alternative", "alt",
    "post", "neo", "nu", "proto", "hyper", "micro", "diy", "queer", "christian", "gospel",
    "islamic", "jewish", "sacred", "spiritual", "political", "conscious", "anarcho", "chaotic",
    "dissonant", "sludge", "stoner", "doom", "fuzz", "noise", "acid", "dub", "liquid", "neuro",
    "hard", "hardcore", "extreme", "crossover", "fusion", "revival"
  ]);

  let canonicalSubgenreMap = null;
  let cachedFilterCatalogSubgenres = null;

  function ensureCanonicalSubgenreMap(genreMap = genrePlaylistsCache) {
    const hasEveryNoise = Boolean(genreMap && Array.isArray(genreMap) && genreMap.length > 0);
    if (canonicalSubgenreMap && (!hasEveryNoise || canonicalSubgenreMap._hasEveryNoise)) {
      return canonicalSubgenreMap;
    }

    const wasUpgraded = Boolean(canonicalSubgenreMap && !canonicalSubgenreMap._hasEveryNoise && hasEveryNoise);
    const map = new Map() as Map<string, ClientData> & { _hasEveryNoise?: boolean };
    const register = (rawStr) => {
      if (!rawStr) return;
      const clean = rawStr.toLowerCase().trim();
      if (!clean) return;
      const norm = normalizeGenre(clean);
      const key = getNormalizedGenreKey(clean);
      const canonical = GENRE_ALIAS_MAP.get(clean) || GENRE_ALIAS_MAP.get(norm) || map.get(norm) || map.get(key) || clean;
      if (!map.has(clean)) map.set(clean, canonical);
      if (norm && !map.has(norm)) map.set(norm, canonical);
      if (key && !map.has(key)) map.set(key, canonical);
    };

    if (typeof GENRE_ALIASES_RAW !== "undefined" && GENRE_ALIASES_RAW) {
      Object.keys(GENRE_ALIASES_RAW).forEach(register);
    }
    if (typeof GENRE_MAPPINGS !== "undefined" && GENRE_MAPPINGS) {
      Object.keys(GENRE_MAPPINGS).forEach(register);
    }
    if (hasEveryNoise) {
      genreMap.forEach(p => { if (p?.genre) register(p.genre); });
    }
    if (typeof GENRE_MAPPINGS !== "undefined" && GENRE_MAPPINGS) {
      Object.values(GENRE_MAPPINGS).forEach(arr => arr.forEach(register));
    }
    Object.keys(GENRE_UMBRELLAS).forEach(register);
    Object.values(GENRE_UMBRELLAS).forEach(arr => arr.forEach(register));

    map._hasEveryNoise = hasEveryNoise;
    canonicalSubgenreMap = map;
    if (wasUpgraded) {
      normalizedGenreTagsCache.clear();
      resolvedFilterGenreCache.clear();
    }
    return map;
  }

  function buildGenreSearchMatchSet(searchTerm, groupGenres = true) {
    const matched = new Set<ClientData>();
    if (!searchTerm) return matched;

    if (typeof GENRE_ALIASES_RAW !== "undefined" && GENRE_ALIASES_RAW) {
      for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
        if (aliases.some(a => a.includes(searchTerm))) {
          const norm = normalizeGenre(canonical);
          const canonSub = toCanonicalSubgenreName(canonical, genrePlaylistsCache);
          matched.add(canonical.toLowerCase());
          if (norm) matched.add(norm);
          if (canonSub) matched.add(canonSub);
        }
      }
    }

    if (typeof COUNTRY_MAPPINGS !== "undefined" && COUNTRY_MAPPINGS) {
      for (const [mainCountry, variants] of Object.entries(COUNTRY_MAPPINGS)) {
        if (mainCountry.includes(searchTerm) || variants.some(v => v.includes(searchTerm))) {
          matched.add(mainCountry.toLowerCase());
        }
      }
    }

    return matched;
  }

  function getSubgenreParentLabel(genreName) {
    if (!genreName) return "";
    const normKey = getNormalizedGenreKey(normalizeGenre(genreName));
    const mains = VARIANT_TO_MAIN_GENRE_MAP[normKey];
    if (!mains || mains.length === 0) return "";
    const lower = genreName.toLowerCase();
    const filtered = mains.filter(m => m.toLowerCase() !== lower);
    return filtered.length > 0 ? filtered[0] : "";
  }

  function toCanonicalSubgenreName(tag, genreMap = genrePlaylistsCache) {
    if (!tag) return "";
    const lower = (typeof tag === 'string' ? tag : (tag?.name || '')).toLowerCase().trim();
    if (!lower) return "";
    if (GENRE_ALIAS_MAP.has(lower)) return GENRE_ALIAS_MAP.get(lower);
    const map = ensureCanonicalSubgenreMap(genreMap);
    const norm = normalizeGenre(lower);
    return map.get(lower) || map.get(norm) || map.get(getNormalizedGenreKey(norm)) || norm || lower;
  }

  function getFilterCatalogSubgenresPool(genreMap = genrePlaylistsCache) {
    const hasEveryNoise = Boolean(genreMap && Array.isArray(genreMap) && genreMap.length > 0);
    if (cachedFilterCatalogSubgenres && (!hasEveryNoise || cachedFilterCatalogSubgenres._hasEveryNoise)) {
      return cachedFilterCatalogSubgenres;
    }

    const rawSet = new Set<ClientData>();
    if (typeof GENRE_MAPPINGS !== "undefined" && GENRE_MAPPINGS) {
      Object.keys(GENRE_MAPPINGS).forEach(g => rawSet.add(g));
      Object.values(GENRE_MAPPINGS).forEach(arr => arr.forEach(g => rawSet.add(g)));
    }
    if (typeof GENRE_ALIASES_RAW !== "undefined" && GENRE_ALIASES_RAW) {
      Object.keys(GENRE_ALIASES_RAW).forEach(g => rawSet.add(g));
    }
    if (hasEveryNoise) {
      genreMap.forEach(p => { if (p?.genre) rawSet.add(p.genre); });
    }

    const canonicalSet = new Set<ClientData>();
    for (const g of rawSet) {
      const canon = toCanonicalSubgenreName(g, genreMap);
      if (!canon || isPureMoodDescriptorForFilter(canon) || isCountryOnly(canon)) continue;
      canonicalSet.add(canon);
    }

    cachedFilterCatalogSubgenres = Array.from(canonicalSet).sort();
    cachedFilterCatalogSubgenres._hasEveryNoise = hasEveryNoise;
    return cachedFilterCatalogSubgenres;
  }

  function isPureMoodDescriptorForFilter(tag) {
    if (!tag) return false;
    const lower = (typeof tag === 'string' ? tag : (tag?.name || '')).toLowerCase().trim();
    if (lower === "children's music" || GENRE_FILTER_ALLOWED_MOOD_GENRES.has(lower)) return false;
    return MOOD_DESCRIPTORS_SET.has(lower);
  }

  function isSpotifyTrackExcludedConcept(tag) {
    if (!tag) return false;
    const lower = (typeof tag === 'string' ? tag : (tag?.name || '')).toLowerCase().trim();
    if (GENRE_FILTER_ALLOWED_MOOD_GENRES.has(lower)) return false;
    if (lower === "children's music" || MOOD_DESCRIPTORS_SET.has(lower)) return true;
    const norm = normalizeGenre(lower);
    if (GENRE_FILTER_ALLOWED_MOOD_GENRES.has(norm)) return false;
    return norm === "children's music" || MOOD_DESCRIPTORS_SET.has(norm);
  }

  function isCuratedModifierOrCountryWord(word) {
    if (!word) return false;
    return CURATED_GENRE_MODIFIER_WORDS.has(word) || isCountryOnly(word);
  }

  const CURATED_GENRE_MULTIWORD_MODIFIER_SET = new Set(CURATED_GENRE_MULTIWORD_MODIFIERS);

  function getGenreModifierStepAt(words, idx, limitIdx) {
    if (idx + 2 <= limitIdx) {
      const tri = `${words[idx]} ${words[idx + 1]} ${words[idx + 2]}`;
      if (CURATED_GENRE_MULTIWORD_MODIFIER_SET.has(tri)) return 3;
    }
    if (idx + 1 <= limitIdx) {
      const bi = `${words[idx]} ${words[idx + 1]}`;
      if (CURATED_GENRE_MULTIWORD_MODIFIER_SET.has(bi)) return 2;
    }
    if (isCuratedModifierOrCountryWord(words[idx])) return 1;
    return 0;
  }

  function areAllWordsGenreModifiers(words, fromIdx, toIdx) {
    let k = fromIdx;
    while (k <= toIdx) {
      const step = getGenreModifierStepAt(words, k, toIdx);
      if (step === 0) return false;
      k += step;
    }
    return true;
  }

  const normalizedGenreTagsCache = new Map();

  function normalizeGenreTags(rawTag, genreMap = genrePlaylistsCache) {
    const tagStr = typeof rawTag === 'string' ? rawTag : (rawTag?.name || '');
    const lower = tagStr.toLowerCase().trim();
    if (!lower || lower.length < 2 || /^\d+$/.test(lower)) return [];
    if (GENRE_FILTER_CLEANUP_KEYWORDS.some(kw => lower.includes(kw))) return [];

    const hasEveryNoise = Boolean(genreMap && genreMap.length > 0);
    const cacheKey = `${lower}\0${hasEveryNoise ? 1 : 0}`;
    if (normalizedGenreTagsCache.has(cacheKey)) {
      return normalizedGenreTagsCache.get(cacheKey);
    }

    const norm = normalizeGenre(lower);
    if (isPureMoodDescriptorForFilter(lower) || isPureMoodDescriptorForFilter(norm)) {
      normalizedGenreTagsCache.set(cacheKey, []);
      return [];
    }

    const normKey = getNormalizedGenreKey(norm);
    if (VARIANT_TO_MAIN_COUNTRY_MAP[normKey]) {
      const res = [lower];
      normalizedGenreTagsCache.set(cacheKey, res);
      return res;
    }

    if (VARIANT_TO_MAIN_GENRE_MAP[normKey] || isWhitelistedGenre(lower, genreMap) || isWhitelistedGenre(norm, genreMap)) {
      const res = [toCanonicalSubgenreName(lower, genreMap)];
      normalizedGenreTagsCache.set(cacheKey, res);
      return res;
    }

    if (/[\/,;]/.test(lower)) {
      const parts = lower.split(/[\/,;]+/).map(p => p.trim()).filter(Boolean);
      if (parts.length > 1 && parts.length <= 4) {
        const collected = [];
        let allPartsValid = true;
        for (let i = 0; i < parts.length; i++) {
          const partRes = normalizeGenreTags(parts[i], genreMap);
          if (partRes.length === 0) {
            allPartsValid = false;
            break;
          }
          collected.push(...partRes);
        }
        if (allPartsValid && collected.length > 0) {
          const uniqueRes = [...new Set(collected)];
          normalizedGenreTagsCache.set(cacheKey, uniqueRes);
          return uniqueRes;
        }
      }
    }

    const words = norm.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && words.length <= 7) {
      for (let span = words.length - 1; span >= 1; span--) {
        for (let start = 0; start <= words.length - span; start++) {
          const end = start + span - 1;
          if (start > 0 && !areAllWordsGenreModifiers(words, 0, start - 1)) continue;
          if (end < words.length - 1 && !areAllWordsGenreModifiers(words, end + 1, words.length - 1)) continue;

          const rawSlice = words.slice(start, end + 1).join(" ");
          const candidate = normalizeGenre(rawSlice);
          const candidateKey = getNormalizedGenreKey(candidate);
          if (candidate && !isPureMoodDescriptorForFilter(candidate) && (VARIANT_TO_MAIN_GENRE_MAP[candidateKey] || isWhitelistedGenre(candidate, genreMap))) {
            const res = [toCanonicalSubgenreName(rawSlice, genreMap)];
            normalizedGenreTagsCache.set(cacheKey, res);
            return res;
          }
        }
      }

      const matchedGenres = [];
      let idx = 0;
      let allTokensAccounted = true;

      while (idx < words.length) {
        let matchedSpan = 0;
        const maxSpan = Math.min(4, words.length - idx);
        for (let span = maxSpan; span >= 1; span--) {
          if (span === words.length) continue;
          const rawPhrase = words.slice(idx, idx + span).join(" ");
          const phrase = normalizeGenre(rawPhrase);
          const phraseKey = getNormalizedGenreKey(phrase);
          if (!isPureMoodDescriptorForFilter(phrase) && (VARIANT_TO_MAIN_GENRE_MAP[phraseKey] || isWhitelistedGenre(phrase, genreMap))) {
            matchedGenres.push(toCanonicalSubgenreName(rawPhrase, genreMap));
            matchedSpan = span;
            break;
          }
        }
        if (matchedSpan > 0) {
          idx += matchedSpan;
        } else {
          const modStep = getGenreModifierStepAt(words, idx, words.length - 1);
          if (modStep > 0) {
            idx += modStep;
          } else {
            allTokensAccounted = false;
            break;
          }
        }
      }

      if (allTokensAccounted && matchedGenres.length > 0) {
        const uniqueRes = [...new Set(matchedGenres)];
        normalizedGenreTagsCache.set(cacheKey, uniqueRes);
        return uniqueRes;
      }
    }

    normalizedGenreTagsCache.set(cacheKey, []);
    return [];
  }

  const resolvedFilterGenreCache = new Map();

  function resolveGenreForFilter(rawGenreName, source, groupGenres = true, filterNoise = true, genreMap = genrePlaylistsCache) {
    const rawStr = typeof rawGenreName === 'string' ? rawGenreName : (rawGenreName?.name || '');
    if (!rawStr) return [];
    const lowerName = rawStr.toLowerCase().trim();
    if (!lowerName || /^\d+$/.test(lowerName)) return [];

    const isSpotifyTrack = source === 'spotify_track';

    const hasEveryNoise = Boolean(genreMap && genreMap.length > 0);
    const cacheKey = `${lowerName}\0${isSpotifyTrack ? 'sp' : ('o')}\0${groupGenres ? 1 : 0}\0${filterNoise ? 1 : 0}\0${hasEveryNoise ? 1 : 0}`;

    if (resolvedFilterGenreCache.has(cacheKey)) {
      return resolvedFilterGenreCache.get(cacheKey);
    }

    if (GENRE_FILTER_CLEANUP_KEYWORDS.some(kw => lowerName.includes(kw))) {
      resolvedFilterGenreCache.set(cacheKey, []);
      return [];
    }

    if (isSpotifyTrack && isSpotifyTrackExcludedConcept(lowerName)) {
      resolvedFilterGenreCache.set(cacheKey, []);
      return [];
    }

    let candidateTags;
    {
      const norm = normalizeGenre(lowerName);
      if (filterNoise && (isPureMoodDescriptorForFilter(lowerName) || isPureMoodDescriptorForFilter(norm))) {
        resolvedFilterGenreCache.set(cacheKey, []);
        return [];
      }
      candidateTags = [lowerName];
    }

    const out = [];
    const seen = new Set<ClientData>();

    for (let i = 0; i < candidateTags.length; i++) {
      const tag = candidateTags[i];
      const normGenre = normalizeGenre(tag);
      const normKey = getNormalizedGenreKey(normGenre);

      let mappedList;
      if (VARIANT_TO_MAIN_COUNTRY_MAP[normKey]) {
        const mainCountry = VARIANT_TO_MAIN_COUNTRY_MAP[normKey];
        mappedList = [mainCountry.charAt(0).toUpperCase() + mainCountry.slice(1)];
      } else if (groupGenres && VARIANT_TO_MAIN_GENRE_MAP[normKey]) {
        mappedList = VARIANT_TO_MAIN_GENRE_MAP[normKey];
      } else {
        mappedList = [toCanonicalSubgenreName(tag, genreMap)];
      }

      for (let j = 0; j < mappedList.length; j++) {
        const item = mappedList[j];
        if (!item) continue;
        if (isSpotifyTrack && isSpotifyTrackExcludedConcept(item)) continue;
        if (filterNoise && isPureMoodDescriptorForFilter(item)) continue;
        if (!seen.has(item)) {
          seen.add(item);
          out.push(item);
        }
      }
    }

    resolvedFilterGenreCache.set(cacheKey, out);
    return out;
  }

  function buildTrackGenresForFilter(rawData, gfSources, groupGenres = true, filterNoise = true, genreMap = genrePlaylistsCache) {
    if (!rawData) return [];

    const combined = [];
    if (gfSources.spotify_track && rawData.spotify_track_genres) {
      for (let i = 0; i < rawData.spotify_track_genres.length; i++) {
        combined.push({ name: rawData.spotify_track_genres[i], source: 'spotify_track' });
      }
    }
    if (gfSources.everynoise_artist && rawData.everynoise_artist_genres) {
      for (let i = 0; i < rawData.everynoise_artist_genres.length; i++) {
        combined.push({ name: rawData.everynoise_artist_genres[i], source: 'everynoise' });
      }
    }
    if (gfSources.deezer) {
      if (rawData.deezer_genres) {
        for (let i = 0; i < rawData.deezer_genres.length; i++) {
          combined.push({ name: rawData.deezer_genres[i], source: 'deezer' });
        }
      }
      if (rawData.apple_music_genres) {
        for (let i = 0; i < rawData.apple_music_genres.length; i++) {
          combined.push({ name: rawData.apple_music_genres[i], source: 'apple_music' });
        }
      }
    }
    if (gfSources.spotify_artist && rawData.spotify_artist_genres) {
      for (let i = 0; i < rawData.spotify_artist_genres.length; i++) {
        combined.push({ name: rawData.spotify_artist_genres[i], source: 'spotify' });
      }
    }


    if (combined.length === 0) return [];

    const byName = new Map();
    for (let i = 0; i < combined.length; i++) {
      const { name: rawName, source } = combined[i];
      const resolvedNames = resolveGenreForFilter(rawName, source, groupGenres, filterNoise, genreMap);
      for (let j = 0; j < resolvedNames.length; j++) {
        const finalName = resolvedNames[j];
        const existing = byName.get(finalName);
        if ((!existing)) {
          byName.set(finalName, { name: finalName, source });
        }
      }
    }

    return Array.from(byName.values());
  }

  function buildGenreFilterTrackMap(tracks, rawGenresMap, gfSources, groupGenres = true, filterNoise = true, genreMap = genrePlaylistsCache) {
    const map = new Map() as Map<string, ClientData> & { _nameSetsMap?: Map<string, Set<string>>; _ungroupedNameSetsMap?: Map<string, Set<string>> };
    const nameSetsMap = new Map();
    const ungroupedNameSetsMap = new Map();
    if (!tracks || !rawGenresMap) {
      map._nameSetsMap = nameSetsMap;
      map._ungroupedNameSetsMap = ungroupedNameSetsMap;
      return map;
    }

    for (let i = 0; i < tracks.length; i++) {
      const uri = tracks[i].uri;
      const rawData = rawGenresMap.get(uri);
      const genres = rawData ? buildTrackGenresForFilter(rawData, gfSources, groupGenres, filterNoise, genreMap) : [];
      map.set(uri, genres);
      const nameSet = new Set<ClientData>();
      for (let j = 0; j < genres.length; j++) {
        nameSet.add(genres[j].name);
      }
      nameSetsMap.set(uri, nameSet);

      if (groupGenres && rawData) {
        const ungrouped = buildTrackGenresForFilter(rawData, gfSources, false, filterNoise, genreMap);
        const uSet = new Set<ClientData>();
        for (let j = 0; j < ungrouped.length; j++) {
          uSet.add(ungrouped[j].name);
        }
        ungroupedNameSetsMap.set(uri, uSet);
      } else {
        ungroupedNameSetsMap.set(uri, nameSet);
      }
    }

    map._nameSetsMap = nameSetsMap;
    map._ungroupedNameSetsMap = ungroupedNameSetsMap;
    return map;
  }

  function translateGenreSelectionForGrouping(selectedList, rawItemsWithSources, targetGroupGenres, filterNoise = true, genreMap = genrePlaylistsCache) {
    if (!selectedList || selectedList.length === 0) return [];
    const targetSet = new Set<ClientData>(selectedList);
    const newSet = new Set<ClientData>();

    if (targetGroupGenres) {
      const sVotes = new Set<ClientData>();
      const wVotes = new Set<ClientData>();

      for (let i = 0; i < selectedList.length; i++) {
        const sel = selectedList[i];
        const grouped = resolveGenreForFilter(sel, 'everynoise', true, filterNoise, genreMap);
        if (grouped.length === 1) sVotes.add(grouped[0]);
        else grouped.forEach(g => wVotes.add(g));
      }

      if (rawItemsWithSources && rawItemsWithSources.length > 0) {
        for (let i = 0; i < rawItemsWithSources.length; i++) {
          const { name, source } = rawItemsWithSources[i];
          const ungrouped = resolveGenreForFilter(name, source, false, filterNoise, genreMap);
          if (!ungrouped.some(u => targetSet.has(u))) continue;
          const grouped = resolveGenreForFilter(name, source, true, filterNoise, genreMap);
          if (grouped.length === 1) sVotes.add(grouped[0]);
          else grouped.forEach(g => wVotes.add(g));
        }
      }

      const finalVotes = sVotes.size > 0 ? sVotes : wVotes;
      finalVotes.forEach(g => newSet.add(g));
    } else if (rawItemsWithSources && rawItemsWithSources.length > 0) {
      const matchedParents = new Set<ClientData>();
      for (let i = 0; i < rawItemsWithSources.length; i++) {
        const { name, source } = rawItemsWithSources[i];
        const grouped = resolveGenreForFilter(name, source, true, filterNoise, genreMap);
        let hit = false;
        for (let j = 0; j < grouped.length; j++) {
          if (targetSet.has(grouped[j])) {
            matchedParents.add(grouped[j]);
            hit = true;
          }
        }
        if (hit) {
          const ungrouped = resolveGenreForFilter(name, source, false, filterNoise, genreMap);
          ungrouped.forEach(u => newSet.add(u));
        }
      }
      for (let i = 0; i < selectedList.length; i++) {
        const sel = selectedList[i];
        if (!matchedParents.has(sel)) {
          const ungrouped = resolveGenreForFilter(sel, 'everynoise', false, filterNoise, genreMap);
          ungrouped.forEach(u => newSet.add(u));
        }
      }
    } else {
      for (let i = 0; i < selectedList.length; i++) {
        const ungrouped = resolveGenreForFilter(selectedList[i], 'everynoise', false, filterNoise, genreMap);
        ungrouped.forEach(u => newSet.add(u));
      }
    }

    return Array.from(newSet);
  }

  const mappedSingleGenreCache = new Map();

  function mapSingleRawGenre(rawGenreName) {
    const lowerName = rawGenreName.toLowerCase().trim();
    if (mappedSingleGenreCache.has(lowerName)) {
      return mappedSingleGenreCache.get(lowerName);
    }

    const GENRE_CLEANUP_KEYWORDS = [
      "spotify", "deezer",
      "my top", "favorite", "fave", "playlist",
      "library", "seen live", "radio", "stream"
    ];

    if (GENRE_CLEANUP_KEYWORDS.some(keyword => lowerName.includes(keyword))) {
      mappedSingleGenreCache.set(lowerName, []);
      return [];
    }

    const normalizedGenre = normalizeGenre(lowerName);
    const normalizedKey = getNormalizedGenreKey(normalizedGenre);
    let result;

    if (VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey]) {
      const mainCountry = VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey];
      result = [mainCountry.charAt(0).toUpperCase() + mainCountry.slice(1)];
    } else if (VARIANT_TO_MAIN_GENRE_MAP[normalizedKey]) {
      result = VARIANT_TO_MAIN_GENRE_MAP[normalizedKey];
    } else {
      result = [normalizedGenre || lowerName];
    }

    mappedSingleGenreCache.set(lowerName, result);
    return result;
  }

  function mapAndNormalizeGenres(rawGenres) {
    if (!rawGenres || rawGenres.length === 0) return [];
    const seen = new Set<ClientData>();
    const result = [];

    for (let i = 0; i < rawGenres.length; i++) {
      const genreObj = rawGenres[i];
      const rawGenreName = typeof genreObj === 'string' ? genreObj : genreObj.name;
      if (!rawGenreName) continue;
      const source = typeof genreObj === 'string' ? 'unknown' : genreObj.source;

      if (source === 'spotify_track') {
        const mappedList = mapSingleRawGenre(rawGenreName);
        if (mappedList.length === 0) continue;
        const normName = normalizeGenre(rawGenreName);
        const key = `${normName}\0${source}`;
        if (!seen.has(key)) {
          seen.add(key);
          result.push({ name: normName, source });
        }
        continue;
      }

      const mappedNames = mapSingleRawGenre(rawGenreName);
      for (let j = 0; j < mappedNames.length; j++) {
        const name = mappedNames[j];
        const key = `${name}\0${source}`;
        if (!seen.has(key)) {
          seen.add(key);
          result.push({ name, source });
        }
      }
    }

    return result;
  }

  function filterTracksByGenres(tracks, selectedGenres, excludedGenres, trackGenreMap, matchAll = null) {
    const effectiveMatchAll = matchAll !== null ? matchAll : preferences.matchAllGenres;
    const hasSelected = selectedGenres.length > 0;
    const hasExcluded = excludedGenres.length > 0;

    if (!hasSelected && !hasExcluded) {
      return tracks;
    }

    const excludedSet = hasExcluded ? new Set<ClientData>(excludedGenres) : null;
    const nameSetsMap = trackGenreMap._nameSetsMap;
    const ungroupedNameSetsMap = trackGenreMap._ungroupedNameSetsMap;

    return tracks.filter(track => {
      let trackGenreNames = nameSetsMap ? nameSetsMap.get(track.uri) : null;
      const ungroupedNames = ungroupedNameSetsMap ? ungroupedNameSetsMap.get(track.uri) : null;
      if (!trackGenreNames) {
        const trackGenres = trackGenreMap.get(track.uri);
        if (!trackGenres || trackGenres.length === 0) return !hasSelected;
        trackGenreNames = new Set<ClientData>();
        for (let i = 0; i < trackGenres.length; i++) {
          trackGenreNames.add(trackGenres[i].name);
        }
      } else if (trackGenreNames.size === 0 && (!ungroupedNames || ungroupedNames.size === 0)) {
        return !hasSelected;
      }

      const hasGenre = (g) => trackGenreNames.has(g) || (ungroupedNames ? ungroupedNames.has(g) : false);

      if (hasExcluded) {
        for (const g of excludedSet) {
          if (hasGenre(g)) return false;
        }
      }

      if (!hasSelected) return true;

      if (effectiveMatchAll) {
        for (let i = 0; i < selectedGenres.length; i++) {
          if (!hasGenre(selectedGenres[i])) return false;
        }
        return true;
      } else {
        for (let i = 0; i < selectedGenres.length; i++) {
          if (hasGenre(selectedGenres[i])) return true;
        }
        return false;
      }
    });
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

  function getCurrentPlaylistName() {
    const playlistNameElement = document.querySelector<HTMLElement>(
      ".encore-text.encore-text-headline-large"
    );
    return playlistNameElement ? playlistNameElement.textContent.trim() : null;
  }

  function isLikedSongsPage(uri) {
    if (!uri || typeof uri !== 'string') return false;
    try {
      const uriObj = Spicetify.URI.fromString(uri);
      return uriObj && uriObj.type === Spicetify.URI.Type.COLLECTION && uriObj.category === "tracks";
    } catch (e) {
      return false;
    }
  }

  function isLocalFilesPage(uri) {
    if (!uri || typeof uri !== 'string') return false;
    return uri === "spotify:collection:local-files";
  }

  function getCurrentUri() {
    const path = Spicetify.Platform.History.location?.pathname;
    if (!path) return null;

    const segments = path.split('/').filter(segment => segment.length > 0);

    const albumIndex = segments.indexOf('album');
    if (albumIndex > -1 && segments[albumIndex + 1]) {
        return `spotify:album:${segments[albumIndex + 1]}`;
    }

    const artistIndex = segments.indexOf('artist');
    if (artistIndex > -1 && segments[artistIndex + 1]) {
        return `spotify:artist:${segments[artistIndex + 1]}`;
    }

    const playlistIndex = segments.indexOf('playlist');
    if (playlistIndex > -1 && segments[playlistIndex + 1]) {
        return `spotify:playlist:${segments[playlistIndex + 1]}`;
    }

    if (segments.includes('collection') && segments.includes('tracks')) {
        return "spotify:collection:tracks";
    }

    if (segments.includes('collection') && segments.includes('local-files')) {
        return "spotify:collection:local-files";
    }

    return null;
  }

  async function getLikedSongs(forceRefresh = false) {
    return (await readLikedSongs(forceRefresh)) ?? [];
  }

  async function readLikedSongs(forceRefresh = false) {
    syncLikedSongsAccount();
    if (!forceRefresh && cachedLikedSongs && (Date.now() - cachedLikedSongsTimestamp < CACHE_EXPIRE_LIKED_SONGS)) {
      return cachedLikedSongs;
    }

    if (activeLikedSongsPromise) {
      return await activeLikedSongsPromise;
    }

    const request = (async () => {
      try {
        let rawItems = null;

        try {
          if (Spicetify.Platform?.PlaylistAPI?.getContents) {
            const playlistRes = await Spicetify.Platform.PlaylistAPI.getContents("spotify:user:@me:collection");
            if (playlistRes && Array.isArray(playlistRes.items)) {
              rawItems = playlistRes.items;
            }
          }
        } catch (_) {}

        if (!rawItems) {
          const libraryRes = await Spicetify.Platform.LibraryAPI.getTracks({
            limit: Number.MAX_SAFE_INTEGER,
          });
          rawItems = Array.isArray(libraryRes) ? libraryRes : libraryRes?.items || [];
        }

        const validRawItems = (rawItems || []).filter((item) => item && item.uri);

        const likedTracks = validRawItems.map((item) => {
          const durationMs = item.duration?.milliseconds || item.duration_ms || item.durationMs || 0;
          const albumUri = item.album?.uri || (item.album?.id ? `spotify:album:${item.album.id}` : null);
          const albumId = albumUri ? albumUri.split(":")[2] : (item.album?.id || null);
          const isPlayable = item.isPlayable ?? item.playable ?? item.playability?.playable ?? true;
          const rawReleaseDate = item.release?.isoString || item.releaseDate || item.album?.release_date || null;
          const artists = item.artists || [];
          const artistUris = artists.map((a) => a.uri).filter(Boolean);

          return {
            uri: item.uri,
            uid: item.uid || null,
            name: item.name,
            songTitle: item.name,
            albumUri: albumUri,
            albumName: item.album?.name || "Unknown Album",
            artistUris: artistUris,
            artists: artists,
            artistName: artists[0]?.name || "Unknown Artist",
            allArtists: normalizeArtistNames(artists),
            durationMilis: durationMs,
            durationMs: durationMs,
            playcount: 0,
            playCount: "N/A",
            popularity: null,
            releaseDate: rawReleaseDate,
            addedAt: item.addedAt || null,
            explicit: (item.isExplicit || item.explicit),
            trackNumber: item.trackNumber || parseInt(item.album?.trackNumber, 10) || 0,
            discNumber: item.discNumber || parseInt(item.album?.discNumber, 10) || 1,
            isPlayable: isPlayable,
            is_playable: isPlayable,
            track: {
              album: {
                id: albumId,
                name: item.album?.name || "Unknown Album"
              },
              name: item.name,
              duration_ms: durationMs,
              id: Spicetify.URI.isLocal(item.uri) ? item.uri : item.uri.split(":")[2],
              explicit: (item.isExplicit || item.explicit),
              trackNumber: item.trackNumber || parseInt(item.album?.trackNumber, 10) || 0,
              discNumber: item.discNumber || parseInt(item.album?.discNumber, 10) || 1,
              isPlayable: isPlayable,
              is_playable: isPlayable
            }
          };
        });

        return likedTracks;
      } catch (error) {
        console.error("Error fetching liked songs:", error);
        showNotification("Failed to fetch liked songs.", true);
        return null;
      }
    })();

    activeLikedSongsPromise = request;
    try {
      const tracks = await request;
      syncLikedSongsAccount();
      if (tracks && activeLikedSongsPromise === request) {
        cachedLikedSongs = tracks;
        cachedLikedSongsTimestamp = Date.now();
      }
      return tracks;
    } finally {
      if (activeLikedSongsPromise === request) activeLikedSongsPromise = null;
    }
  }

  function clearLikedSongsCache() {
    likedSongsRevision++;
    cachedLikedSongs = null;
    cachedLikedSongsTimestamp = 0;
    activeLikedSongsPromise = null;
  }

  function syncLikedSongsAccount() {
    const account = likeButtonSpotify.getAccount();
    if (likedSongsAccount === account) return;
    likedSongsAccount = account;
    clearLikedSongsCache();
    activeLikedUriSet = null;
    activeLikedIsrcSet = null;
  }

  function invalidateLikedSongsCache() {
    clearLikedSongsCache();
    genreBlacklist.invalidatePrefetch({ retryLive: true });
  }

  async function ensureLikedSongsIndex() {
    syncLikedSongsAccount();
    while (likedSongsIndexRevision !== likedSongsRevision || Date.now() - cachedLikedSongsTimestamp >= CACHE_EXPIRE_LIKED_SONGS) {
      const revision = likedSongsRevision;
      const liked = await readLikedSongs();
      if (!liked) return;
      const isrcs = await getLikedIsrcsSet(liked).catch(() => new Set<string>());
      syncLikedSongsAccount();
      if (revision !== likedSongsRevision) continue;
      activeLikedUriSet = new Set<string>(liked.flatMap(song => [song.uri, getLikeTrackId(song.uri)]));
      activeLikedIsrcSet = isrcs;
      likedSongsIndexRevision = revision;
      return;
    }
  }

  function isTrackDirectlyLiked(track) {
    if (!track) return false;
    syncLikedSongsAccount();
    const uri = track.uri || (track.trackId ? `spotify:track:${track.trackId}` : null);
    if (!uri) return false;
    const id = getLikeTrackId(uri);
    return Boolean(activeLikedUriSet?.has(uri) || activeLikedUriSet?.has(id) || likeButton.library.has(id));
  }

  function isTrackRecordingLiked(isrc: string) {
    syncLikedSongsAccount();
    return Boolean(activeLikedIsrcSet?.has(isrc) || likeButton.library.hasIsrc(isrc));
  }

  function getTrackLikedRank(track) {
    if (!track) return 0;
    if (isTrackDirectlyLiked(track)) return 2;
    const isrc = track.isrc || track.track?.external_ids?.isrc || track.external_ids?.isrc;
    if (isrc && isTrackRecordingLiked(isrc)) return 1;
    return 0;
  }

  function updateLikedSongsIndex({ uri, trackId, isrc }: LikedTrack, liked: boolean) {
    syncLikedSongsAccount();
    if (liked) {
      activeLikedUriSet?.add(uri);
      activeLikedUriSet?.add(trackId);
      if (isrc) activeLikedIsrcSet?.add(isrc);
    } else {
      activeLikedUriSet?.delete(uri);
      activeLikedUriSet?.delete(trackId);
      if (isrc && !likeButton.library.hasIsrc(isrc)) activeLikedIsrcSet?.delete(isrc);
    }
  }

  async function getLocalFilesTracks() {
    try {
        const localTracksData = await Spicetify.Platform.LocalFilesAPI.getTracks();
        if (!localTracksData) {
            throw new Error("Failed to fetch local files data.");
        }

        return localTracksData.map((item) => ({
            uri: item.uri,
            uid: item.uid,
            name: item.name,
            albumUri: item.album.uri,
            albumName: item.album.name,
            artistUris: item.artists.map((artist) => artist.uri),
            artistName: item.artists[0]?.name,
            allArtists: normalizeArtistNames(item.artists),
            durationMilis: item.duration.milliseconds,
            durationMs: item.duration.milliseconds,
            playCount: "N/A",
            popularity: null,
            releaseDate: null,
            addedAt: item.addedAt || null,
            explicit: (item.isExplicit || item.explicit),
            trackNumber: item.trackNumber || item.album?.trackNumber || 0,
            discNumber: item.discNumber || item.album?.discNumber || 1,
            track: {
                album: {
                    id: item.album.uri ? item.album.uri.split(":")[2] : null,
                    name: item.album.name,
                },
                name: item.name,
                duration_ms: item.duration.milliseconds,
                id: item.uri,
                explicit: (item.isExplicit || item.explicit),
                trackNumber: item.trackNumber || item.album?.trackNumber || 0,
                discNumber: item.discNumber || item.album?.discNumber || 1
            }
        }));
    } catch (error) {
        console.error("Error fetching local files:", error);
        showNotification("Failed to fetch local files.", true);
        return [];
    }
  }

  const fetchPlaylistContents = async (uri) => (await getRawPlaylistContentsMinimal(uri, 'tracks')).items;

  const parsePlaylistAPITrack = (track) => ({
    uri: track.uri,
    uid: track.uid,
    name: track.name,
    albumUri: track.album.uri,
    albumName: track.album.name,
    artistUris: track.artists.map((artist) => artist.uri),
    allArtists: normalizeArtistNames(track.artists),
    artistName: track.artists[0]?.name,
    durationMilis: track.duration.milliseconds,
    durationMs: track.duration.milliseconds,
    playcount: 0,
    popularity: 0,
    releaseDate: 0,
    addedAt: track.addedAt,
    trackNumber: track.album?.trackNumber || track.trackNumber || 0,
    discNumber: track.discNumber || track.album?.discNumber || 1,
    explicit: (track.isExplicit || track.explicit),
    isPlayable: track.isPlayable ?? track.playable ?? track.playability?.playable ?? true,
    is_playable: track.isPlayable ?? track.playable ?? track.playability?.playable ?? true,
    track: {
      album: {
        id: track.album.uri ? track.album.uri.split(":")[2] : null
      },
      name: track.name,
      duration_ms: track.duration.milliseconds,
      id: Spicetify.URI.isLocal(track.uri) ? track.uri : track.uri.split(":")[2],
      explicit: (track.isExplicit || track.explicit),
      trackNumber: track.album?.trackNumber || track.trackNumber || 0,
      discNumber: track.discNumber || track.album?.discNumber || 1,
      isPlayable: track.isPlayable ?? track.playable ?? track.playability?.playable ?? true,
      is_playable: track.isPlayable ?? track.playable ?? track.playability?.playable ?? true
    }
  });

  const getPlaylistTracksSpicetify = async (playlistId, options = null) => {
    const playlistUri = `spotify:playlist:${playlistId}`;
    const isCancelled = options?.isCancelled || null;
    const retries = 5;
    let delay = 1000;

    for (let attempt = 1; attempt <= retries; attempt++) {
        if (isCancelled?.()) return [];
        try {
            if (!Spicetify || !URI) {
                throw new Error('Spicetify is not properly initialized');
            }

            if (!playlistId) {
                throw new Error('Invalid playlist ID');
            }

            const playlistContents = await fetchPlaylistContents(playlistUri);
            if (isCancelled?.()) return [];

            if (!playlistContents || !Array.isArray(playlistContents)) {
                throw new Error('Failed to fetch playlist contents');
            }

            const parsedTracks = playlistContents
                .filter(track => {
                    if (!track || !track.uri) {
                        return false;
                    }
                    return track.uri.startsWith("spotify:track:") || Spicetify.URI.isLocal(track.uri);
                })
                .map(track => {
                    try {
                        return parsePlaylistAPITrack(track);
                    } catch (parseError) {
                        showNotification(
                            'Error processing some tracks. Please try again.',
                            true
                        );
                        return null;
                    }
                })
                .filter(track => track !== null);

            if (parsedTracks.length === 0) {
                throw new Error('No valid tracks found in playlist');
            }

            return parsedTracks;
        } catch (error) {
            if (isCancelled?.()) return [];
            console.error(
                `Error fetching playlist tracks (Attempt ${attempt}/${retries}):`,
                error
            );

            if (attempt < retries) {
                await wait(delay);
                delay *= 2;
            } else {
                console.error(
                    `Failed to fetch playlist tracks after ${retries} attempts.`
                );
                throw error;
            }
        }
    }
  };

  async function getTracksFromFolder(folderUri) {
      try {
          const rootlist = await Spicetify.Platform.RootlistAPI.getContents();

          const findFolderItems = (items, targetUri) => {
              for (const item of items) {
                  if (item.uri === targetUri) return item.items || [];
                  if (item.type === 'folder' && item.items) {
                      const found = findFolderItems(item.items, targetUri);
                      if (found) return found;
                  }
              }
              return null;
          };

          const folderItems = findFolderItems(rootlist.items, folderUri);
          if (!folderItems) return [];

          const allTracks = [];

          const traverseAndFetch = async (items) => {
              for (const item of items) {
                  if (item.type === 'playlist') {
                      try {
                          const tracks = await getPlaylistTracks(item.uri.split(':')[2]);
                          if (tracks) allTracks.push(...tracks);
                      } catch (e) {
                          console.warn(`Failed to fetch tracks from playlist ${item.name} inside folder`, e);
                      }
                  } else if (item.type === 'folder' && item.items) {
                      await traverseAndFetch(item.items);
                  }
              }
          };

          await traverseAndFetch(folderItems);
          return allTracks;
      } catch (e) {
          console.error("Error getting tracks from folder:", e);
          return [];
      }
  }

  async function getPlaylistTracks(playlistId, options = null) {
    try {
        if (!playlistId || typeof playlistId !== 'string') {
            throw new Error('Invalid playlist format');
        }

        const tracks = await getPlaylistTracksSpicetify(playlistId, options);
        if (options?.isCancelled?.()) return [];

        if (!Array.isArray(tracks)) {
            throw new Error('Failed to process playlist tracks');
        }

        if (tracks.length > 0) {
            return tracks;
        } else {
            throw new Error('No tracks found in playlist');
        }
    } catch (error) {
        if (options?.isCancelled?.() || options?.silent) return [];
        console.error('Error in getPlaylistTracks:', error);
        showNotification(
            `Failed to fetch playlist tracks: ${error.message}. Please try again.`,
            true
        );
    }

    return [];
  }

  async function getAlbumTracks(albumId, knownReleaseDate = null, usePlaylistApi = false, knownAlbumName = null) {
    const { CosmosAsync, GraphQL } = Spicetify;
    const albumUri = `spotify:album:${albumId}`;

    const formatImageUrl = (url) => {
        if (!url) return null;
        if (url.startsWith("spotify:image:")) return `https://i.scdn.co/image/${url.split(":")[2]}`;
        return url;
    };

    const fetchAlbumTracksPlaylistAPI = async () => {
        const promise = Spicetify.Platform.PlaylistAPI.getContents(albumUri);
        const contents = await Promise.race([
            promise,
            new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 10000))
        ]);
        if (!contents || !contents.items) throw new Error("PlaylistAPI getContents failed or returned no items");

        const items = contents.items.filter(item => item.type === "track");
        if (items.length === 0) throw new Error("PlaylistAPI returned 0 tracks");

        const releaseDate = knownReleaseDate || null;

        return items.map(item => {
            const artists = item.artists.map(a => ({
                name: a.name,
                uri: a.uri,
                id: a.uri ? a.uri.split(':')[2] : null
            }));

            const isExplicit = (item.isExplicit || item.explicit);
            const durationMs = item.duration?.milliseconds || 0;

            const finalAlbumName = item.album?.name || knownAlbumName || "Unknown Album";

            return {
                uri: item.uri,
                uid: item.uid || null,
                name: item.name,
                songTitle: item.name,
                albumUri: albumUri,
                albumName: finalAlbumName,
                artistUris: artists.map(a => a.uri),
                allArtists: artists.map(a => a.name).join(", "),
                artistName: artists[0]?.name,
                durationMilis: durationMs,
                durationMs: durationMs,
                playcount: 0,
                playCount: "N/A",
                popularity: null,
                releaseDate: releaseDate,
                addedAt: null,
                trackNumber: item.trackNumber || parseInt(item.album?.trackNumber, 10) || 0,
                discNumber: item.discNumber || parseInt(item.album?.discNumber, 10) || 1,
                explicit: isExplicit,
                isPlayable: item.isPlayable ?? item.playable ?? item.playability?.playable ?? true,
                is_playable: item.isPlayable ?? item.playable ?? item.playability?.playable ?? true,
                track: {
                    album: {
                        id: albumId,
                        name: finalAlbumName,
                        release_date: releaseDate,
                        images: item.album?.images ? item.album.images.map(img => ({ url: formatImageUrl(img.url) })) : []
                    },
                    name: item.name,
                    duration_ms: durationMs,
                    id: Spicetify.URI.isLocal(item.uri) ? item.uri : item.uri.split(':')[2],
                    artists: artists,
                    external_ids: {},
                    trackNumber: item.trackNumber || parseInt(item.album?.trackNumber, 10) || 0,
                    discNumber: item.discNumber || parseInt(item.album?.discNumber, 10) || 1,
                    explicit: isExplicit,
                    isPlayable: item.isPlayable ?? item.playable ?? item.playability?.playable ?? true,
                    is_playable: item.isPlayable ?? item.playable ?? item.playability?.playable ?? true
                }
            };
        });
    };

    const fetchAlbumTracksGQL = async () => {
        const promise = GraphQL.Request(GraphQL.Definitions.queryAlbumTracks, {
            uri: albumUri,
            offset: 0,
            limit: 500,
            locale: "en"
        });
        const res = await Promise.race([
            promise,
            new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 10000))
        ]);

        const album = res.data?.albumUnion;
        const tracks = album?.tracksV2?.items || album?.tracks?.items;
        if (!tracks) throw new Error("GraphQL Album fetch failed");

        const releaseDate = knownReleaseDate || album.date?.isoString || album.date?.year?.toString();
        const finalAlbumName = album.name || knownAlbumName || "Unknown Album";

        return tracks.map(item => {
            const t = item.track;
            const artists = t.artists.items.map(a => ({
                name: a.profile.name,
                uri: a.uri,
                id: a.uri ? a.uri.split(':')[2] : null
            }));
            const rawPlaycount = t.playcount ? parseInt(t.playcount, 10) : 0;
            const isExplicit = (t.isExplicit || t.explicit);

            return {
                uri: t.uri,
                uid: null,
                name: t.name,
                songTitle: t.name,
                albumUri: albumUri,
                albumName: finalAlbumName,
                artistUris: artists.map(a => a.uri),
                allArtists: artists.map(a => a.name).join(", "),
                artistName: artists[0]?.name,
                durationMilis: t.duration.totalMilliseconds,
                durationMs: t.duration.totalMilliseconds,
                playcount: rawPlaycount,
                playCount: rawPlaycount > 0 ? rawPlaycount : "N/A",
                _playCountFromGql: true,
                popularity: null,
                releaseDate: releaseDate,
                addedAt: null,
                trackNumber: parseInt(t.trackNumber, 10) || 0,
                discNumber: parseInt(t.discNumber, 10) || 1,
                explicit: isExplicit,
                isPlayable: t.playability?.playable ?? t.is_playable ?? t.isPlayable ?? true,
                is_playable: t.playability?.playable ?? t.is_playable ?? t.isPlayable ?? true,
                track: {
                    album: {
                        id: albumId,
                        name: finalAlbumName,
                        release_date: releaseDate,
                        images: album.coverArt?.sources?.map(s => ({ url: s.url })) || []
                    },
                    name: t.name,
                    duration_ms: t.duration.totalMilliseconds,
                    id: Spicetify.URI.isLocal(t.uri) ? t.uri : t.uri.split(':')[2],
                    artists: artists,
                    external_ids: {},
                    trackNumber: parseInt(t.trackNumber, 10) || 0,
                    discNumber: parseInt(t.discNumber, 10) || 1,
                    explicit: isExplicit,
                    isPlayable: t.playability?.playable ?? t.is_playable ?? t.isPlayable ?? true,
                    is_playable: t.playability?.playable ?? t.is_playable ?? t.isPlayable ?? true
                }
            };
        });
    };

    if (usePlaylistApi) {
        try {
            return await fetchAlbumTracksPlaylistAPI();
        } catch (err) {
            console.warn(`[BoxsMix] PlaylistAPI fetch failed for ${albumId}, falling back to GraphQL:`, err);
            try { return await fetchAlbumTracksGQL(); } catch (e) { return []; }
        }
    } else {
        try {
            return await fetchAlbumTracksGQL();
        } catch (err) {
            console.warn(`[BoxsMix] GraphQL fetch failed for ${albumId}, falling back to PlaylistAPI:`, err);
            try { return await fetchAlbumTracksPlaylistAPI(); } catch (e) { return []; }
        }
    }
  }

  async function getArtistImageUrl(artistId) {
    const fetchGQL = async () => {
        const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.queryArtistOverview, {
            uri: `spotify:artist:${artistId}`,
            locale: "en",
            includePrerelease: false
        });

        const sources = res.data.artistUnion.visuals.avatarImage?.sources;
        if (!sources || sources.length === 0) return null;

        const bestSource = sources.reduce((prev, curr) => (prev.width > curr.width ? prev : curr));
        return bestSource.url;
    };

    try { return await fetchGQL(); } catch(e) { return null; }
  }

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

  async function getUnifiedAlbumData(albumId, retries = 3, retryDelay = 1000, isCancelled = () => false) {
    if (albumDataCache[albumId] && albumReleaseDateCache[albumId] !== undefined) {
      return { playCounts: albumDataCache[albumId], releaseDate: albumReleaseDateCache[albumId] };
    }

    if (!inFlightAlbumRequests[albumId]) {
      inFlightAlbumRequests[albumId] = new Promise<ClientData>(async (resolve, reject) => {
        const { Locale, GraphQL } = Spicetify;

        for (let attempt = 1; attempt <= retries; attempt++) {
          if (isCancelled()) {
            resolve({ playCounts: [], releaseDate: null });
            return;
          }
          try {
            const promise = GraphQL.Request(GraphQL.Definitions.getAlbum, {
              uri: `spotify:album:${albumId}`,
              locale: Locale.getLocale(),
              offset: 0,
              limit: 500,
            });
            const res = await Promise.race([
              promise,
              new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 10000))
            ]);

            if (isCancelled()) {
              resolve({ playCounts: [], releaseDate: null });
              return;
            }

            if (!res?.data?.albumUnion) {
              if (res?.data && (!Array.isArray(res.errors) || res.errors.length === 0)) {
                albumDataCache[albumId] = [];
                albumReleaseDateCache[albumId] = null;
                resolve({ playCounts: [], releaseDate: null });
                return;
              }
              throw new Error(`No albumUnion in response for album ID: ${albumId}`);
            }

            const u = res.data.albumUnion;

            let releaseDate = null;
            if (u.date) {
              if (u.date.isoString) {
                const ts = new Date(u.date.isoString).getTime();
                if (Number.isFinite(ts)) releaseDate = ts;
              } else if (u.date.year) {
                const ts = new Date(u.date.year.toString()).getTime();
                if (Number.isFinite(ts)) releaseDate = ts;
              }
            }
            albumReleaseDateCache[albumId] = releaseDate;

            const tracks = u.tracksV2?.items || u.tracks?.items || [];
            const albumTracks = [];
            const entriesToSave = [];

            tracks.forEach((item) => {
              const track = item.track;
              if (!track) return;
              const tNum = parseInt(track.trackNumber || track.track_number, 10) || 0;
              const dNum = parseInt(track.discNumber || track.disc_number, 10) || 1;
              const pCount = parseInt(track.playcount, 10) || 0;
              const tId = track.uri.split(":")[2];

              if (releaseDate !== null) {
                entriesToSave.push({ key: tId, val: { date: releaseDate, trackNumber: tNum, discNumber: dNum } });
                setExtraColMem('releaseDates', tId, releaseDate);
              }

              albumTracks.push({
                uri: track.uri,
                name: track.name,
                trackNumber: tNum,
                discNumber: dNum,
                playcount: pCount,
                releaseDate: releaseDate
              });
            });

            if (idb.setMany && entriesToSave.length > 0) {
                idb.setMany('releaseDates', entriesToSave).catch(() => {});
            }

            albumDataCache[albumId] = albumTracks;
            albumTracksDataCache[albumId] = albumTracks;

            resolve({ playCounts: albumTracks, releaseDate });
            return;
          } catch (error) {
            if (attempt < retries && !isCancelled()) {
              await wait(retryDelay);
              retryDelay *= 2;
            } else {
              reject(error);
              return;
            }
          }
        }
      });
    }

    try {
      return await inFlightAlbumRequests[albumId];
    } catch (error) {
      console.error(`Final failure for unified album ID ${albumId}:`, error);
      return { playCounts: [], releaseDate: null };
    } finally {
      setTimeout(() => delete inFlightAlbumRequests[albumId], 500);
    }
  }

  async function getPlayCountsForAlbum(albumId, isCancelled = () => false) {
    const data = await getUnifiedAlbumData(albumId, 3, 1000, isCancelled);
    return data.playCounts || [];
  }

  async function getReleaseDatesForAlbum(albumId) {
    const data = await getUnifiedAlbumData(albumId);
    return data.releaseDate;
  }

  async function getTrackDetailsWithPlayCount(track, retries = 3, retryDelay = 1000, skipBatchNew = false) {
    const trackId = track.trackId || track.id || track.track?.id;
    const albumId = track.albumId || track.album?.id || track.track?.album?.id;

    if (!trackId) return track;

    const cachedCount = await idb.get('playCounts', trackId, CACHE_EXPIRE_PLAYCOUNTS);

    if (cachedCount !== null && cachedCount !== undefined && cachedCount !== "N/A") {
        setExtraColMem('playCounts', trackId, cachedCount);
        return {
            ...track,
            playCount: cachedCount,
            songTitle: track.songTitle || track.name,
            albumName: track.albumName || track.album?.name || track.track?.album?.name || "Unknown Album",
            trackId: trackId,
            albumId: albumId,
            uri: track.uri || `spotify:track:${trackId}`,
            artistName: track.artistName,
            allArtists: track.allArtists
        };
    }

    try {
      let playCount: number | string = "N/A";
      let trackNumber = track.trackNumber || track.track?.track_number || track.track?.trackNumber || 0;

      if (!skipBatchNew) {
        try {
            const resMap = await fetchPlayCountsBatchNew([`spotify:track:${trackId}`]);
            const pc = resMap.get(`spotify:track:${trackId}`);
            if (pc !== undefined) {
                playCount = pc;
                await setCachedPlayCount(trackId, playCount);
            }
        } catch (e) {
            console.warn("[BoxsMix] New playcount fetch failed for single track", e);
        }
      }

      if (playCount === "N/A" && albumId) {
          const albumTracksWithPlayCounts = await getPlayCountsForAlbum(albumId);
          const foundTrack = albumTracksWithPlayCounts.find(
            (albumTrack) => albumTrack.uri === `spotify:track:${trackId}`
          );

          if (foundTrack) {
            playCount = foundTrack.playcount;
            trackNumber = foundTrack.trackNumber;
            track.discNumber = foundTrack.discNumber || track.discNumber || 1;
            if (playCount !== "N/A") {
                await setCachedPlayCount(trackId, playCount);
            }
          }
      }

      if ((playCount === "N/A" || playCount === undefined) && Spicetify.GraphQL.Definitions.getTrack) {
          try {
              const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.getTrack, { uri: `spotify:track:${trackId}` });
              if (res?.data?.trackUnion?.playcount) {
                  const pc = parseInt(res.data.trackUnion.playcount, 10);
                  if (!isNaN(pc)) {
                      playCount = pc;
                      await setCachedPlayCount(trackId, playCount);
                  }
              }
          } catch (e) {
              console.warn("[BoxsMix] GraphQL single playcount fallback failed", e);
          }
      }

      return {
        ...track,
        trackNumber: trackNumber,
        discNumber: track.discNumber || 1,
        songTitle: track.songTitle || track.name,
        albumName: track.albumName || track.album?.name || track.track?.album?.name || "Unknown Album",
        trackId: trackId,
        albumId: albumId,
        durationMs: track.durationMs || track.track?.duration_ms,
        playCount: playCount,
        uri: track.uri || `spotify:track:${trackId}`,
        artistName: track.artistName,
        allArtists: track.allArtists,
      };
    } catch (error) {
      console.error(`Error getting details for track ${track.name}:`, error);
      if (retries > 0) {
        await wait(retryDelay);
        return getTrackDetailsWithPlayCount(track, retries - 1, retryDelay * 2);
      }
      return { ...track, playCount: "N/A" };
    }
  }

  async function enrichTracksWithPlayCounts(tracks, updateProgress: (progress: number) => void = () => {}, isCancelled = () => false) {
    const tracksWithIds = tracks.map(t => {
        const isLocal = Spicetify.URI.isLocal(t.uri);
        const id = isLocal ? null : (t.trackId || t.id || t.track?.id || (t.uri ? t.uri.split(':')[2] : null));
        const albumId = isLocal ? null : (t.albumId || t.album?.id || t.track?.album?.id);
        return { ...t, _tempId: id, _tempAlbumId: albumId, _isLocal: isLocal };
    });

    const trackIdsToCheck = [...new Set<ClientData>(tracksWithIds.map(t => t._tempId).filter(Boolean))];
    const cachedPlayCounts = await idb.getMany('playCounts', trackIdsToCheck, CACHE_EXPIRE_PLAYCOUNTS);
    if (isCancelled()) return tracks;

    const playCountMap = new Map();
    const missingUris = [];
    const missingTracks = [];

    tracksWithIds.forEach(track => {
        if (!track._tempId) return;
        const cachedVal = cachedPlayCounts.get(track._tempId);
        if (cachedVal !== undefined && cachedVal !== null && cachedVal !== "N/A") {
            playCountMap.set(track._tempId, cachedVal);
            setExtraColMem('playCounts', track._tempId, cachedVal);
        } else {
            missingUris.push(`spotify:track:${track._tempId}`);
            missingTracks.push(track);
        }
    });

    const uniqueMissingUris = [...new Set(missingUris)];

    if (uniqueMissingUris.length > 0) {
        try {
            const BATCH_SIZE = 3000;
            const DELAY = 100;
            let processedTracks = 0;

            for (let i = 0; i < uniqueMissingUris.length; i += BATCH_SIZE) {
                if (isCancelled()) return tracks;
                const batch = uniqueMissingUris.slice(i, i + BATCH_SIZE);
                const batchResults = await fetchPlayCountsBatchNew(batch);
                const entriesToSave = [];

                for (const [uri, count] of batchResults.entries()) {
                    const tId = uri.split(":")[2];
                    playCountMap.set(tId, count);
                    setExtraColMem('playCounts', tId, count);
                    entriesToSave.push({ key: tId, val: count });
                }

                if (idb.setMany && entriesToSave.length > 0) {
                    await idb.setMany('playCounts', entriesToSave);
                }
                if (isCancelled()) return tracks;

                processedTracks += batch.length;
                if (updateProgress) {
                    updateProgress(Math.floor((processedTracks / uniqueMissingUris.length) * 100));
                }

                if (i + BATCH_SIZE < uniqueMissingUris.length) {
                    await wait(DELAY);
                }
            }
        } catch (e) {
            console.warn("[BoxsMix] New playcount fetch method failed, falling back to album parsing", e);
        }

        if (isCancelled()) return tracks;
        const stillMissingTracks = missingTracks.filter(track => !playCountMap.has(track._tempId));

        if (stillMissingTracks.length > 0) {
            const albumGroups = new Map();
            stillMissingTracks.forEach(track => {
                if (track._tempAlbumId) {
                    if (!albumGroups.has(track._tempAlbumId)) {
                        albumGroups.set(track._tempAlbumId, []);
                    }
                    albumGroups.get(track._tempAlbumId).push(track);
                }
            });

            const uniqueAlbumIds = Array.from(albumGroups.keys());
            if (uniqueAlbumIds.length > 0) {
                let processedAlbums = 0;
                const totalAlbums = uniqueAlbumIds.length;

                let CONCURRENCY_LIMIT = 6;
                if (totalAlbums <= 50) {
                    CONCURRENCY_LIMIT = 15;
                } else if (totalAlbums <= 400) {
                    CONCURRENCY_LIMIT = 10;
                } else if (totalAlbums <= 1000) {
                    CONCURRENCY_LIMIT = 8;
                }

                async function worker(queue) {
                    while (queue.length > 0 && !isCancelled()) {
                        const albumId = queue.shift();
                        try {
                            const albumTracks = await getPlayCountsForAlbum(albumId, isCancelled);

                            albumTracks.forEach(t => {
                                const tId = t.uri.split(":")[2];
                                if (t.playcount !== undefined && t.playcount !== "N/A") {
                                    playCountMap.set(tId, t.playcount);
                                    setExtraColMem('playCounts', tId, t.playcount);
                                    idb.set('playCounts', tId, t.playcount);
                                }
                            });
                        } catch (error) {
                            console.error(`Failed to process album ${albumId}`, error);
                        } finally {
                            processedAlbums++;
                            if (totalAlbums > 0 && updateProgress) {
                                updateProgress(Math.floor((processedAlbums / totalAlbums) * 100));
                            }
                        }
                    }
                }

                const queue = [...uniqueAlbumIds];
                const workers = Array(Math.min(CONCURRENCY_LIMIT, uniqueAlbumIds.length)).fill(null).map(() => worker(queue));
                await Promise.all(workers);
            }
        }

        if (isCancelled()) return tracks;
        const finalMissingTracks = stillMissingTracks.filter(track => !playCountMap.has(track._tempId));
        if (finalMissingTracks.length > 0 && Spicetify.GraphQL.Definitions.getTrack) {
            const GQL_CONCURRENCY = 10;
            const gqlQueue = [...finalMissingTracks];

            let currentIndex = 0;
            async function gqlWorker() {
                const entriesToSave = [];
                while (currentIndex < gqlQueue.length && !isCancelled()) {
                    const track = gqlQueue[currentIndex++];
                    const uri = `spotify:track:${track._tempId}`;
                    try {
                        const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.getTrack, { uri });
                        if (res?.data?.trackUnion?.playcount) {
                            const pc = parseInt(res.data.trackUnion.playcount, 10);
                            if (!isNaN(pc)) {
                                playCountMap.set(track._tempId, pc);
                                setExtraColMem('playCounts', track._tempId, pc);
                                entriesToSave.push({ key: track._tempId, val: pc });
                            }
                        }
                    } catch (e) {}
                }
                if (idb.setMany && entriesToSave.length > 0) {
                    await idb.setMany('playCounts', entriesToSave);
                }
            }

            const gqlWorkers = Array(Math.min(GQL_CONCURRENCY, finalMissingTracks.length)).fill(null).map(() => gqlWorker());
            await Promise.all(gqlWorkers);
        }
    } else {
        if (updateProgress) updateProgress(100);
    }

    const enrichedTracks = tracks.map(track => {
        const isLocal = Spicetify.URI.isLocal(track.uri);
        const albumId = isLocal ? null : (track.albumId || track.album?.id || track.track?.album?.id);
        const trackId = isLocal ? null : (track.trackId || track.id || track.track?.id || (track.uri ? track.uri.split(':')[2] : null));
        const duration = track.durationMs || track.durationMilis || track.duration_ms || track.track?.duration_ms || 0;

        if (!trackId || isLocal) {
            return {
                ...track,
                playCount: "N/A",
                trackNumber: track.trackNumber || track.track_number || 0,
                discNumber: track.discNumber || track.disc_number || 1,
                songTitle: track.name || track.songTitle || "Unknown Title",
                trackId: trackId,
                albumId: albumId,
                durationMs: duration,
                uri: track.uri || (trackId ? `spotify:track:${trackId}` : undefined)
            };
        }

        const playCount = playCountMap.has(trackId) ? playCountMap.get(trackId) : "N/A";

        const enrichedData = {
            trackNumber: track.trackNumber || track.track_number || 0,
            discNumber: track.discNumber || track.disc_number || 1,
            songTitle: track.songTitle || track.name,
            albumName: track.albumName || track.album?.name || track.track?.album?.name || "Unknown Album",
            trackId: trackId,
            albumId: albumId,
            durationMs: duration,
            playcount: playCount,
            playCount: playCount,
            uri: track.uri || `spotify:track:${trackId}`,
            artistName: track.artistName || track.artists?.[0]?.name,
            allArtists: track.allArtists || track.artists?.map(a => a.name).join(", "),
        };

        return { ...track, ...enrichedData };
    });

    return enrichedTracks;
  }

  async function refreshTrackAlbumInfo(tracks, updateProgress: (progress: number) => void = () => {}) {
      const validUris = [];
      const uniqueIds = new Set<ClientData>();

      tracks.forEach(t => {
          if (!Spicetify.URI.isLocal(t.uri) && t.uri.startsWith('spotify:track:')) {
              const id = t.id || t.track?.id || t.uri.split(':')[2];
              if (!uniqueIds.has(id)) {
                  uniqueIds.add(id);
                  validUris.push(t.uri);
              }
          }
      });

      let fetchedData = new Map();
      if (validUris.length > 0) {
          try {
              fetchedData = await fetchCoreMetadataBatch(validUris);
          } catch (e) {
              console.warn("[BoxsMix] Fast batch metadata fetch failed in refreshTrackAlbumInfo", e);
          }
      }

      updateProgress(100);

      return tracks.map(track => {
          if (Spicetify.URI.isLocal(track.uri) || !track.uri.startsWith('spotify:track:')) {
              track.albumType = 'album';
              track.album_type = 'album';
              if (track.track && track.track.album) track.track.album.album_type = 'album';
              return track;
          }

          const meta = fetchedData.get(track.uri);
          if (meta) {
              const accurateType = meta.albumType || 'album';
              const result = {
                  ...track,
                  albumType: accurateType,
                  album_type: accurateType,
                  _hasAccurateType: true
              };

              if (result.track && result.track.album) {
                  result.track.album.album_type = accurateType;
              }

              if (meta.releaseDate) {
                  if (!result.releaseDate || meta.releaseDate.length >= result.releaseDate.length) {
                      result.releaseDate = meta.releaseDate;
                      if (result.track && result.track.album) {
                          result.track.album.release_date = meta.releaseDate;
                      }
                  }
              }

              if (meta.isrc) {
                  if (!result.track) result.track = {};
                  if (!result.track.external_ids) result.track.external_ids = {};
                  result.track.external_ids.isrc = meta.isrc;
              }

              return result;
          }

          const fallbackType = track.albumType || track.album_type || track.track?.album?.album_type || 'album';
          track.albumType = fallbackType;
          track.album_type = fallbackType;
          if (track.track && track.track.album) track.track.album.album_type = fallbackType;
          return track;
      });
  }

  async function processReleaseDatesConcurrently(tracks, updateProgress: (progress: number) => void = () => {}, fetchFunction = getTrackDetailsWithReleaseDate, isCancelled = () => false) {
    const trackIds = [...new Set<ClientData>(tracks.map(t => t.trackId || (t.uri ? t.uri.split(':')[2] : null)).filter(Boolean))];
    const cachedMap = await idb.getMany('releaseDates', trackIds, CACHE_EXPIRE_RELEASE_DATE);
    if (isCancelled()) return tracks;

    const missingUris = [];
    const results = new Array(tracks.length);

    tracks.forEach((track, index) => {
        if (Spicetify.URI.isLocal(track.uri)) {
            results[index] = { ...track, releaseDate: null, trackNumber: track.trackNumber || 0, discNumber: track.discNumber || 1 };
            return;
        }
        const trackId = track.trackId || (track.uri ? track.uri.split(':')[2] : null);
        let cached = trackId ? cachedMap.get(trackId) : null;

        if (cached && typeof cached === 'object' && cached.trackNumber !== undefined) {
            const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : cached.trackNumber;
            const finalDiscNum = track.discNumber || cached.discNumber || 1;
            if (trackId && cached.date !== undefined && cached.date !== null) setExtraColMem('releaseDates', trackId, cached.date);
            results[index] = { ...track, releaseDate: cached.date, trackNumber: finalTrackNum, discNumber: finalDiscNum };
        } else {
            missingUris.push({ track, index, trackId });
        }
    });

    if (missingUris.length > 0) {
        const BATCH_SIZE = 1000;
        let processedCount = 0;

        for (let i = 0; i < missingUris.length; i += BATCH_SIZE) {
            if (isCancelled()) return results;
            const batch = missingUris.slice(i, i + BATCH_SIZE);
            const urisToFetch = batch.map(b => b.track.uri);

            try {
                const fetchedMetaMap = await fetchCoreMetadataBatch(urisToFetch);
                if (isCancelled()) return results;
                const entriesToSave = [];

                for (const item of batch) {
                    if (isCancelled()) break;
                    const { track, index, trackId } = item;
                    const meta = fetchedMetaMap.get(track.uri);

                    if (meta && meta.releaseDate) {
                        const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : (meta.trackNumber || 0);
                        const finalDiscNum = track.discNumber || meta.discNumber || 1;
                        results[index] = { ...track, releaseDate: meta.releaseDate, trackNumber: finalTrackNum, discNumber: finalDiscNum };
                        if (trackId) {
                            entriesToSave.push({ key: trackId, val: { date: meta.releaseDate, trackNumber: finalTrackNum, discNumber: finalDiscNum } });
                            setExtraColMem('releaseDates', trackId, meta.releaseDate);
                        }
                    } else {
                        results[index] = await fetchFunction(track);
                    }
                }

                if (idb.setMany && entriesToSave.length > 0) {
                    await idb.setMany('releaseDates', entriesToSave);
                }
                if (isCancelled()) return results;
            } catch (e) {
                console.warn("[BoxsMix] Batch core metadata fetch failed, falling back", e);
                for (const item of batch) {
                    if (isCancelled()) return results;
                    results[item.index] = await fetchFunction(item.track);
                }
            }

            processedCount += batch.length;
            updateProgress(Math.floor((processedCount / missingUris.length) * 100));
        }
    } else {
        updateProgress(100);
    }

    return results;
  }

  async function fetchPopularityForMultipleTracks(
    tracks,
    updateProgress,
    totalProgressSteps = 1,
    skipNetworkForIds = new Set<ClientData>(),
    isCancelled = () => false
  ) {
    const trackIds = tracks.map((track) => {
        if (Spicetify.URI.isLocal(track.uri)) return null;
        return track.trackId || (track.uri ? track.uri.split(':')[2] : null);
    }).filter(Boolean);
    const uniqueTrackIds = [...new Set<ClientData>(trackIds)];

    const cachedMetadata = await idb.getMany('trackMetadata', uniqueTrackIds, CACHE_EXPIRE_METADATA);
    if (isCancelled()) return tracks;

    const missingIds = uniqueTrackIds.filter(id => {
        const meta = cachedMetadata.get(id);
        if (meta && meta.popularity !== undefined && meta.popularity !== null) {
            setExtraColMem('popularity', id, meta.popularity);
            return false;
        }
        return true;
    });

    let tracksProcessed = 0;
    let failedCount = 0;
    const fallbackIds = [];

    if (missingIds.length > 0 && !isCancelled()) {
        try {
            const coreMap = await fetchCoreMetadataBatch(
                missingIds.map(id => `spotify:track:${id}`),
                {
                    isCancelled,
                    onProgress: (pct) => {
                        if (updateProgress) updateProgress(Math.round((pct * 0.9) / totalProgressSteps));
                    }
                }
            );
            for (const id of missingIds) {
                const uri = `spotify:track:${id}`;
                const meta = coreMap.get(uri);
                if (meta && meta.popularity !== undefined && meta.popularity !== null) {
                    const existing = cachedMetadata.get(id);
                    const merged = mergeTrackCacheData(existing, meta, Boolean(meta.albumType));
                    cachedMetadata.set(id, merged);
                    tracksProcessed++;
                } else if (!skipNetworkForIds.has(id)) {
                    fallbackIds.push(id);
                }
            }
        } catch (e) {
            console.warn("[BoxsMix] Batch extKind 10 popularity fetch failed, falling back to HTTP", e);
            for (const id of missingIds) {
                if (!skipNetworkForIds.has(id)) fallbackIds.push(id);
            }
        }
    }

    const processInternalItem = async (id) => {
        let data = null;
        const maxRetries = 3;
        let delay = 800;

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            if (isCancelled()) return null;
            const statusOut = { status: 0 };
            data = await fetchInternalTrackMetadataHttp(id, statusOut);
            if (isCancelled()) return null;
            if (statusOut.status === 404) break;

            if (data && (data.popularity === null || data.popularity === undefined) && attempt < maxRetries) {
                data = null;
            }

            if (data) break;

            if (attempt < maxRetries) {
                const jitter = Math.floor(Math.random() * 300);
                await wait(delay + jitter);
                if (isCancelled()) return null;
                delay *= 1.5;
            }
        }

        if (data) {
            const existing = cachedMetadata.get(id);
            const merged = mergeTrackCacheData(existing, data, !existing?.album?.album_type);
            cachedMetadata.set(data.id, merged);
            if (merged.popularity !== undefined && merged.popularity !== null) setExtraColMem('popularity', data.id, merged.popularity);
            return { key: data.id, val: merged };
        } else {
            failedCount++;
            return null;
        }
    };

    if (fallbackIds.length > 0 && !isCancelled()) {
        const CONCURRENCY_LIMIT = 30;
        const totalToProcess = (tracksProcessed + fallbackIds.length) || 1;
        let currentIndex = 0;
        const entriesToSave = [];

        const worker = async () => {
            while (currentIndex < fallbackIds.length && !isCancelled()) {
                const id = fallbackIds[currentIndex++];
                const result = await processInternalItem(id);

                if (result) {
                    entriesToSave.push(result);
                }

                tracksProcessed++;

                if (tracksProcessed % 10 === 0 || tracksProcessed >= totalToProcess) {
                    const intermediateProgress = Math.min(100, Math.round(
                        ((tracksProcessed / totalToProcess) * 100) / totalProgressSteps
                    ));
                    if (updateProgress) updateProgress(intermediateProgress);
                }

                if (entriesToSave.length >= 50) {
                    const toSave = entriesToSave.splice(0, entriesToSave.length);
                    if (idb.setMany) {
                        await idb.setMany('trackMetadata', toSave);
                    }
                }
            }
        };

        const workers = Array(Math.min(CONCURRENCY_LIMIT, fallbackIds.length))
            .fill(null)
            .map(() => worker());

        await Promise.all(workers);

        if (entriesToSave.length > 0 && idb.setMany) {
            await idb.setMany('trackMetadata', entriesToSave);
        }
    } else if (updateProgress && !isCancelled()) {
        updateProgress(Math.round(100 / totalProgressSteps));
    }

    if (failedCount > 0) {
        console.warn(`[BoxsMix] failed to fetch popularity for ${failedCount} tracks (Network error/Dropped connection).`);
    }

    return tracks.map(track => {
        const id = track.trackId || (track.uri ? track.uri.split(':')[2] : null);
        const meta = cachedMetadata.get(id);

        let releaseDate = track.releaseDate;
        let albumName = track.albumName;
        let explicit = (track.explicit || track.track?.explicit);

        if (meta) {
            if (meta.album && meta.album.release_date) releaseDate = meta.album.release_date;
            if (!albumName || albumName === "Unknown Album") {
                if (meta.album && meta.album.name) albumName = meta.album.name;
            }
            if (meta.explicit !== undefined) explicit = meta.explicit;
        }

        let finalPop = track.popularity;
        if (meta && meta.popularity !== undefined && meta.popularity !== null) {
            finalPop = meta.popularity;
        } else if (finalPop === undefined) {
            finalPop = null;
        }

        return {
            ...track,
            popularity: finalPop,
            releaseDate: releaseDate,
            albumName: albumName,
            explicit: explicit
        };
    });
  }

  async function getTrackDetailsWithReleaseDate(track) {
    if (Spicetify.URI.isLocal(track.uri)) {
        return { ...track, releaseDate: null, trackNumber: track.trackNumber || 0 };
    }
    const trackId = track.uri.split(":")[2];

    const cached = await idb.get('releaseDates', trackId, CACHE_EXPIRE_RELEASE_DATE);

    if (cached && typeof cached === 'object' && cached.trackNumber !== undefined) {
        const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : cached.trackNumber;
        const finalDiscNum = track.discNumber || cached.discNumber || 1;
        return { ...track, releaseDate: cached.date, trackNumber: finalTrackNum, discNumber: finalDiscNum };
    }

    try {
        const fetchedMetaMap = await fetchCoreMetadataBatch([track.uri]);
        const meta = fetchedMetaMap.get(track.uri);
        if (meta && meta.releaseDate) {
            const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : (meta.trackNumber || 0);
            const finalDiscNum = track.discNumber || meta.discNumber || 1;
            await setCachedReleaseDate(trackId, meta.releaseDate, finalTrackNum, finalDiscNum);
            return { ...track, releaseDate: meta.releaseDate, trackNumber: finalTrackNum, discNumber: finalDiscNum };
        }
    } catch (e) {
        console.warn("[BoxsMix] Fast single release date fetch failed, falling back", e);
    }

    let albumId;
    if (track.albumId) {
      albumId = track.albumId;
    } else if (track.albumUri) {
      albumId = track.albumUri.split(":")[2];
    } else {
      console.warn(`Could not determine album ID for track ${track.name}`);
      const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : (cached?.trackNumber || 0);
      return { ...track, releaseDate: cached?.date || cached || null, trackNumber: finalTrackNum };
    }

    try {
      if (albumTracksDataCache[albumId]) {
        const trackData = albumTracksDataCache[albumId].find(t => t.uri === track.uri);
        if (trackData && trackData.releaseDate) {
          const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : trackData.trackNumber;
          const finalDiscNum = trackData.discNumber || track.discNumber || 1;
          setCachedReleaseDate(trackId, trackData.releaseDate, finalTrackNum, finalDiscNum).catch(() => {});
          return { ...track, releaseDate: trackData.releaseDate, trackNumber: finalTrackNum, discNumber: finalDiscNum };
        }
      }

      const releaseDate = await getReleaseDatesForAlbum(albumId);

      let trackNumber = track.trackNumber > 0 ? track.trackNumber : 0;
      let discNumber = track.discNumber || 1;
      if (albumTracksDataCache[albumId]) {
          const trackData = albumTracksDataCache[albumId].find(t => t.uri === track.uri);
          if (trackData) {
              if (trackNumber === 0) trackNumber = trackData.trackNumber;
              discNumber = trackData.discNumber || discNumber;
          }
      }

      const finalReleaseDate = releaseDate || track.releaseDate || cached?.date || cached || null;
      return { ...track, releaseDate: finalReleaseDate, trackNumber: trackNumber, discNumber: discNumber };
    } catch (error) {
      try {
          const meta = await fetchInternalTrackMetadata(trackId);
          if (meta && meta.album && meta.album.release_date) {
              const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : 0;
              const finalDiscNum = meta.discNumber || track.discNumber || 1;
              await setCachedReleaseDate(trackId, meta.album.release_date, finalTrackNum, finalDiscNum);
              return { ...track, releaseDate: meta.album.release_date, trackNumber: finalTrackNum, discNumber: finalDiscNum };
          }
      } catch (e) {}
      console.error(`Error getting release date for track ${track.name} (album ${albumId}):`, error);
      const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : (cached?.trackNumber || 0);
      return { ...track, releaseDate: cached?.date || cached || track.releaseDate || null, trackNumber: finalTrackNum };
    }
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
                genres: {
                    isLocal: (uri) => URI.isLocal(uri),
                    getArtistUris: extractTrackArtistUris,
                    variousArtistsUri: VARIOUS_ARTISTS_URI,
                    minSpotifyTrackGenreScore: SPOTIFY_TRACK_GENRE_MIN_SCORE,
                    loadTrackGenreFilter: async () => {
                        const genreMap = await getGenreMapping();
                        return (tag) => !isSpotifyTrackExcludedConcept(tag) && isWhitelistedGenre(tag, genreMap);
                    },
                    fetchTrackGenres: fetchNativeSpotifyTrackGenresBatch,
                    restoreCachedEveryNoise: async (ids) => {
                        const missing = ids.filter(id => !everyNoiseCache.has(id));
                        if (missing.length === 0) return;
                        const cached = await idb.getMany('everyNoiseArtistTags', missing, CACHE_EXPIRE_EVERYNOISE);
                        for (const [id, tags] of cached) {
                            if (tags !== null && tags !== undefined) everyNoiseCache.set(id, tags);
                        }
                    },
                    restoreCachedSpotifyArtists: async (ids) => {
                        const missing = ids.filter(id => !artistGenreCache.has(id));
                        if (missing.length === 0) return;
                        const cached = await idb.getMany('artistGenres', missing, CACHE_EXPIRE_GENRES);
                        restoreSpotifyArtistGenres(artistGenreCache, cached);
                    },
                    readEveryNoise: (id) => everyNoiseCache.get(id),
                    readSpotifyArtist: (id) => artistGenreCache.get(id),
                    fetchSharedArtistGenres: (ids) => getArtistGenresFromTurso(ids, { includeEveryNoise: true, includeSpotify: true }),
                    fetchSpotifyArtists: fetchSpotifyArtistGenresFromCache,
                    fetchEveryNoise: fetchEveryNoiseArtistGenres,
                    normalizeGenre,
                    formatGenreTitle,
                    isCountryOnly,
                    isMoodDescriptor: isPureMoodDescriptorForFilter,
                },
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

  async function processTrueReleaseDatesConcurrently(tracks, updateProgress: (progress: number) => void = () => {}, isCancelled = () => false) {
    const trackIds = tracks.map(t => t.trackId || (t.uri ? t.uri.split(':')[2] : null)).filter(Boolean);
    const cachedMap = await idb.getMany('trueReleaseDates', trackIds, CACHE_EXPIRE_RELEASE_DATE);
    if (isCancelled()) return tracks;

    const missingTracks = [];
    const results = new Array(tracks.length);

    tracks.forEach((track, index) => {
        if (Spicetify.URI.isLocal(track.uri)) {
            results[index] = {
                ...track,
                trueReleaseDate: null,
                trueTrackNumber: track.trackNumber || 0,
                trueAlbumName: track.albumName || ""
            };
            return;
        }
        const trackId = track.trackId || (track.uri ? track.uri.split(':')[2] : null);
        let cached = trackId ? cachedMap.get(trackId) : null;
        if (cached && typeof cached === 'object' && cached.date !== undefined) {
            const finalTrackNum = (track.trackNumber > 0) ? track.trackNumber : (cached.trackNumber !== undefined ? cached.trackNumber : 0);
            const finalDiscNum = cached.discNumber !== undefined ? cached.discNumber : (track.discNumber || 1);
            results[index] = {
                ...track,
                trueReleaseDate: cached.date,
                trueReleaseDatePrecision: cached.precision || inferDatePrecision(cached.date),
                trueTrackNumber: finalTrackNum,
                trueDiscNumber: finalDiscNum,
                trueAlbumName: cached.albumName !== undefined ? cached.albumName : (track.albumName || ""),
                trueAlbumId: cached.albumId !== undefined ? cached.albumId : (track.albumId || track.album?.id || track.track?.album?.id || "")
            };
        } else {
            missingTracks.push({ track, index });
        }
    });

    if (missingTracks.length > 0) {
        const BATCH_SIZE = 1000;
        let processedCount = 0;

        for (let i = 0; i < missingTracks.length; i += BATCH_SIZE) {
            if (isCancelled()) return results;
            const batch = missingTracks.slice(i, i + BATCH_SIZE);
            const urisToFetch = batch.map(b => b.track.uri);
            const playCountUrisToFetch = batch
                .filter(b => !(b.track.playCount && b.track.playCount !== "N/A" && Number(b.track.playCount) > 0) && !b.track._playCountChecked)
                .map(b => b.track.uri);

            let fetchedMetaMap = new Map();
            let fetchedPlaysMap = new Map();
            let playCountBatchOk = false;

            const [metaRes, playsRes] = await Promise.all([
                fetchCoreMetadataBatch(urisToFetch).catch(e => {
                    console.warn("[BoxsMix] Batch core meta fetch failed in true dates", e);
                    return new Map();
                }),
                playCountUrisToFetch.length > 0
                    ? fetchPlayCountsBatchNew(playCountUrisToFetch).then(m => { playCountBatchOk = true; return m; }).catch(() => new Map())
                    : Promise.resolve(new Map())
            ]);
            if (isCancelled()) return results;
            fetchedMetaMap = metaRes;
            fetchedPlaysMap = playsRes;

            const CONCURRENCY_LIMIT = 10;
            const queue = [...batch];
            let currentIndex = 0;

            const workers = Array(Math.min(CONCURRENCY_LIMIT, queue.length)).fill(null).map(async () => {
                while (currentIndex < queue.length && !isCancelled()) {
                    const { track, index } = queue[currentIndex++];

                    const meta = fetchedMetaMap.get(track.uri);
                    if (meta) {
                        if (!track.track) track.track = {};
                        if (!track.track.external_ids) track.track.external_ids = {};
                        if (meta.isrc && !track.track.external_ids.isrc) track.track.external_ids.isrc = meta.isrc;
                        if (meta.releaseDate && !track.releaseDate) track.releaseDate = meta.releaseDate;
                        if (meta.datePrecision && !track.releaseDatePrecision) track.releaseDatePrecision = meta.datePrecision;
                        if (meta.albumType && !track.albumType && !track.album?.album_type) track.albumType = meta.albumType;
                    }
                    if (playCountBatchOk && !track._playCountChecked && !(track.playCount && track.playCount !== "N/A" && Number(track.playCount) > 0)) {
                        const pc = fetchedPlaysMap.get(track.uri) || 0;
                        if (pc > 0) track.playCount = pc;
                        track._playCountChecked = true;
                    }

                    results[index] = await getTrackDetailsWithTrueReleaseDate(track);

                    processedCount++;
                    if (processedCount % 10 === 0 || processedCount === missingTracks.length) {
                        updateProgress(Math.floor((processedCount / missingTracks.length) * 100));
                    }
                }
            });
            await Promise.all(workers);
        }
    } else {
        updateProgress(100);
    }

    return results;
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


  async function getTopItems(type, time_range, totalLimit) {
        const timeRangeMap = {
            'short_term': 'SHORT_TERM',
            'long_term': 'LONG_TERM',
            'medium_term': 'MID_TERM'
        };
        const gqlTimeRange = timeRangeMap[time_range];

        if (!gqlTimeRange) {
            return [];
        }

        let allItems = [];
        let offset = 0;

        while (allItems.length < totalLimit) {
            let success = false;
            let reachedEnd = false;
            let maxRetries = 3;
            let retryDelay = 1000;

            for (let attempt = 1; attempt <= maxRetries; attempt++) {
                try {
                    const variables = {
                        includeTopArtists: type === 'artists',
                        topArtistsInput: {
                            offset: offset,
                            limit: 50,
                            sortBy: "AFFINITY",
                            timeRange: gqlTimeRange
                        },
                        includeTopTracks: type === 'tracks',
                        topTracksInput: {
                            offset: offset,
                            limit: 50,
                            sortBy: "AFFINITY",
                            timeRange: gqlTimeRange
                        }
                    };

                    const res = await Spicetify.GraphQL.Request(GraphQL.Definitions.userTopContent, variables);

                    let items = [];
                    if (type === 'artists' && res?.data?.me?.profile?.topArtists?.items) {
                        items = res.data.me.profile.topArtists.items.map(i => {
                            const d = i.data;
                            return {
                                id: d.uri.split(':')[2],
                                uri: d.uri,
                                name: d.profile?.name,
                                genres: [],
                                images: d.visuals?.avatarImage?.sources || []
                            };
                        });
                    } else if (type === 'tracks' && res?.data?.me?.profile?.topTracks?.items) {
                        items = res.data.me.profile.topTracks.items.map(i => {
                            const d = i.data;
                            return {
                                id: d.uri.split(':')[2],
                                uri: d.uri,
                                name: d.name,
                                explicit: (d.explicit),
                                artists: d.artists?.items?.map(a => ({
                                    name: a.profile?.name,
                                    uri: a.uri,
                                    id: a.uri.split(':')[2]
                                })) || [],
                                album: {
                                    name: d.albumOfTrack?.name,
                                    uri: d.albumOfTrack?.uri,
                                    images: d.albumOfTrack?.coverArt?.sources || []
                                },
                                duration_ms: d.duration?.totalMilliseconds,
                                trackNumber: parseInt(d.trackNumber || d.track_number, 10) || 0,
                                discNumber: parseInt(d.discNumber || d.disc_number, 10) || 1
                            };
                        });
                    }

                    if (items.length === 0) {
                        reachedEnd = true;
                    } else {
                        allItems = allItems.concat(items);
                        if (items.length < 50) {
                            reachedEnd = true;
                        }
                    }

                    success = true;
                    break;

                } catch (e) {
                    console.error(`[BoxsMix] GQL Top Items fetch failed for offset ${offset} (Attempt ${attempt}/${maxRetries})`, e);
                    if (attempt < maxRetries) {
                        await wait(retryDelay);
                        retryDelay *= 2;
                    }
                }
            }

            if (!success) {
                console.warn(`[BoxsMix] Fetching top items failed at offset ${offset} after ${maxRetries} attempts. Returning accumulated items.`);
                break;
            }

            if (reachedEnd) {
                break;
            }

            offset += 50;
        }

        return allItems.slice(0, totalLimit);
  }

  async function getAllFollowedArtists() {
        try {
            if (Spicetify.Platform?.LibraryAPI?.getContents) {
                const res = await Spicetify.Platform.LibraryAPI.getContents({
                    limit: 50000,
                    sort: { field: "NAME", order: "ASC" }
                });

                const items = res.items || [];
                const artists = items
                    .filter(item => item.type === 'artist' || (item.uri && item.uri.includes(':artist:')))
                    .map(a => {
                        let coverUrl = null;
                        if (a.images && a.images.length > 0) coverUrl = a.images[0].url;
                        else if (a.image && a.image.url) coverUrl = a.image.url;
                        return {
                            uri: a.uri,
                            name: a.name,
                            id: a.uri ? a.uri.split(':')[2] : null,
                            coverUrl: coverUrl
                        };
                    })
                    .filter(a => a.id);

                if (artists.length > 0) return artists;
            }
        } catch (e) {
            console.warn("[BoxsMix] LibraryAPI fetch failed", e);
        }
        return [];
  }

  async function getRecentlyPlayedTracks() {
    const PlayHistoryAPI = Spicetify.Platform?.PlayHistoryAPI;
    if (!PlayHistoryAPI || typeof PlayHistoryAPI.getContents !== "function") return [];
    try {
      const history = await PlayHistoryAPI.getContents();
      const rawItems = history?.items || (Array.isArray(history) ? history : []);
      return rawItems
        .map(item => {
          if (!item) return null;
          const t = (item.track && item.track.uri) ? item.track : item;
          if (!t || !t.uri || !t.uri.startsWith("spotify:track:")) return null;

          const rawArtists = t.artists || [];
          const artists = rawArtists.map(a => ({
            id: a.id || (a.uri ? a.uri.split(":")[2] : null),
            uri: a.uri || (a.id ? `spotify:artist:${a.id}` : null),
            name: a.name || "Unknown Artist"
          }));
          const artistName = artists[0]?.name || "Unknown Artist";
          const allArtists = typeof normalizeArtistNames === "function" ? normalizeArtistNames(artists) : (artists.map(a => a.name).join(", ") || artistName);

          const albumUri = t.album?.uri || (t.album?.id ? `spotify:album:${t.album.id}` : null);
          const albumId = albumUri ? albumUri.split(":")[2] : (t.album?.id || null);
          const albumName = t.album?.name || "Unknown Album";
          const albumType = t.album?.album_type || t.album?.type || "album";

          const durationMs = t.duration?.milliseconds || t.duration_ms || t.durationMs || t.durationMilis || 0;
          const trackId = t.uri.split(":")[2];
          const trackNumber = t.trackNumber || t.track_number || t.album?.trackNumber || 0;
          const discNumber = t.discNumber || t.disc_number || t.album?.discNumber || 1;
          const explicit = (t.isExplicit || t.explicit);
          const isPlayable = t.is_playable !== false && t.isPlayable !== false;
          const playedAt = item.playedAt || item.timestamp || item.addedAt || null;

          return {
            uri: t.uri,
            id: trackId,
            trackId: trackId,
            uid: item.uid || t.uid || null,
            name: t.name || "Unknown Title",
            songTitle: t.name || "Unknown Title",
            artistName: artistName,
            allArtists: allArtists,
            artistUris: artists.map(a => a.uri).filter(Boolean),
            artists: artists,
            albumName: albumName,
            albumUri: albumUri,
            albumId: albumId,
            albumType: albumType,
            album_type: albumType,
            durationMs: durationMs,
            durationMilis: durationMs,
            playCount: "N/A",
            playcount: 0,
            popularity: null,
            releaseDate: null,
            addedAt: playedAt,
            trackNumber: trackNumber,
            discNumber: discNumber,
            explicit: explicit,
            is_playable: isPlayable,
            isPlayable: isPlayable,
            track: {
              id: trackId,
              name: t.name || "Unknown Title",
              duration_ms: durationMs,
              explicit: explicit,
              trackNumber: trackNumber,
              discNumber: discNumber,
              artists: artists,
              external_ids: t.external_ids || {},
              album: {
                id: albumId,
                name: albumName,
                uri: albumUri,
                album_type: albumType,
                images: t.album?.images || []
              }
            }
          };
        })
        .filter(Boolean);
    } catch (e) {
      return [];
    }
  }

  function resolveMappedGenreScore(genreName, rawGenres, fallbackScore = 0.5) {
      if (!genreName || !rawGenres || rawGenres.length === 0) return fallbackScore;
      const targetKey = getNormalizedGenreKey(genreName);
      const targetNorm = normalizeGenre(genreName);
      let directMax = 0;
      let parentMax = 0;

      for (let i = 0; i < rawGenres.length; i++) {
          const g = rawGenres[i];
          if (!g || !g.name) continue;
          const gScore = typeof g.score === 'number' ? g.score : fallbackScore;
          const rawKey = getNormalizedGenreKey(g.name);
          if (rawKey === targetKey || normalizeGenre(g.name) === targetNorm) {
              if (gScore > directMax) directMax = gScore;
          } else {
              const mappedMains = VARIANT_TO_MAIN_GENRE_MAP[rawKey];
              if (mappedMains) {
                  for (let j = 0; j < mappedMains.length; j++) {
                      const main = mappedMains[j];
                      if (getNormalizedGenreKey(main) === targetKey || normalizeGenre(main) === targetNorm) {
                          const inherited = gScore * 0.9;
                          if (inherited > parentMax) parentMax = inherited;
                      }
                  }
              }
          }
      }
      if (directMax > 0) return directMax;
      if (parentMax > 0) return parentMax;
      return fallbackScore;
  }

  const VALID_HIERARCHICAL_GENRE_TOKENS = new Set([
      "pop", "rock", "rap", "hip hop", "metal", "jazz", "blues", "folk", "country",
      "soul", "funk", "house", "techno", "trance", "electro", "electronic", "electronica",
      "dance", "indie", "punk", "reggae", "reggaeton", "latin", "trap", "dub", "dubstep",
      "classical", "ambient", "gospel", "disco", "ska", "grunge", "emo", "opera", "industrial",
      "americana", "bluegrass", "cumbia", "salsa", "samba", "flamenco", "tango", "bolero",
      "bachata", "merengue", "afrobeats", "dancehall", "grime", "synthwave", "vaporwave", "shoegaze",
      "acoustic", "lounge", "downtempo", "soundtrack", "synthpop", "synth pop", "electropop", "britpop",
      "garage", "metalcore", "hardstyle"
  ]);

  function getHierarchicalTokens(genreStr) {
      const tokens = [];
      if (!genreStr) return tokens;
      const full = genreStr.trim().toLowerCase();
      tokens.push({ name: full, weight: 1.0 });

      const words = full.split(/\s+/);
      if (words.length > 1) {
          words.forEach(w => {
              if (w.length > 2 && VALID_HIERARCHICAL_GENRE_TOKENS.has(w)) {
                  tokens.push({ name: w, weight: 0.2 });
              }
          });
          if (words.length > 2) {
              const tail = words.slice(1).join(' ');
              const head = words.slice(0, -1).join(' ');
              if (VALID_HIERARCHICAL_GENRE_TOKENS.has(tail)) tokens.push({ name: tail, weight: 0.4 });
              if (VALID_HIERARCHICAL_GENRE_TOKENS.has(head)) tokens.push({ name: head, weight: 0.4 });
          }
      }
      return tokens;
  }

  const softGte = (val, t, m = 0.15) => spMath.clamp((val - (t - m)) / (2 * m), 0, 1);
  const softLte = (val, t, m = 0.15) => spMath.clamp(((t + m) - val) / (2 * m), 0, 1);

  function getTrackMusicProfile(genres, features) {
      let m = 0, u = 0, s = 0, i = 0, c = 0;
      let weightSum = 0;

      const resolveModel = (name, allowMoodFallback = false) => {
          if (!name) return null;
          const lower = name.toLowerCase().trim();
          const norm = normalizeGenre(lower);
          const compactKey = getNormalizedGenreKey(lower);
          const isMood = MOOD_DESCRIPTORS_SET.has(lower) || MOOD_DESCRIPTORS_SET.has(norm);
          if (isMood && (!allowMoodFallback || lower === "children's music" || norm === "children's music")) return null;

          if (NORMALIZED_MUSIC_MODEL_MAP[lower]) return NORMALIZED_MUSIC_MODEL_MAP[lower];
          if (NORMALIZED_MUSIC_MODEL_MAP[norm]) return NORMALIZED_MUSIC_MODEL_MAP[norm];
          if (NORMALIZED_MUSIC_MODEL_MAP[compactKey]) return NORMALIZED_MUSIC_MODEL_MAP[compactKey];

          for (const key in MUSIC_MODEL_MAP) {
              if (!MOOD_DESCRIPTORS_SET.has(key) && (lower.includes(key) || key.includes(lower) || norm.includes(key))) {
                  return MUSIC_MODEL_MAP[key];
              }
          }
          const tokens = norm.split(/\s+/);
          for (const tok of tokens) {
              if (tok.length > 2 && !MOOD_DESCRIPTORS_SET.has(tok) && NORMALIZED_MUSIC_MODEL_MAP[tok]) {
                  return NORMALIZED_MUSIC_MODEL_MAP[tok];
              }
          }
          return null;
      };

      if (genres && genres.length > 0) {
          genres.forEach(g => {
              const gName = typeof g === 'string' ? g : g.name;
              const lower = (gName || "").toLowerCase().trim();
              if (MOOD_DESCRIPTORS_SET.has(lower) || MOOD_DESCRIPTORS_SET.has(normalizeGenre(lower))) return;
              const model = resolveModel(gName, false);
              if (model) {
                  const w = g.score ?? 1;
                  if (model.M) m += model.M * w;
                  if (model.U) u += model.U * w;
                  if (model.S) s += model.S * w;
                  if (model.I) i += model.I * w;
                  if (model.C) c += model.C * w;
                  weightSum += w;
              }
          });

          if (weightSum === 0) {
              genres.forEach(g => {
                  const gName = typeof g === 'string' ? g : g.name;
                  const model = resolveModel(gName, true);
                  if (model) {
                      const w = g.score ?? 0.5;
                      if (model.M) m += model.M * w;
                      if (model.U) u += model.U * w;
                      if (model.S) s += model.S * w;
                      if (model.I) i += model.I * w;
                      if (model.C) c += model.C * w;
                      weightSum += w;
                  }
              });
              if (weightSum > 0 && features && features.energy != null) {
                  const moodVec = spMath.normalize([m, u, s, i, c]);
                  const nE = Number(features.energy) / 100;
                  const nA = Number(features.acousticness || 0) / 100;
                  const nI = Number(features.instrumentalness || 0) / 100;
                  const nD = Number(features.danceability || 0) / 100;
                  const featVec = spMath.normalize([
                      (1 - nE) * nA,
                      nA * 0.5 + 0.2,
                      nI * nA + 0.1,
                      nE * (1 - nA),
                      nD * nE
                  ]);
                  return spMath.normalize(moodVec.map((val, idx) => 0.5 * val + 0.5 * featVec[idx]));
              }
          }
      }

      if (weightSum > 0) {
          return spMath.normalize([m, u, s, i, c]);
      }

      if (features && features.energy != null) {
          const nE = Number(features.energy) / 100;
          const nA = Number(features.acousticness || 0) / 100;
          const nI = Number(features.instrumentalness || 0) / 100;
          const nD = Number(features.danceability || 0) / 100;

          m = (1 - nE) * nA;
          u = nA * 0.5 + 0.2;
          s = nI * nA + 0.1;
          i = nE * (1 - nA);
          c = nD * nE;

          return spMath.normalize([m, u, s, i, c]);
      }

      return [0.2, 0.2, 0.2, 0.2, 0.2];
  }

  const TASTE_ARCHETYPES = [
    { id: 'dark_intensity', affinity: (f) => softGte(f.energy, 0.7) * softLte(f.valence, 0.35) * softLte(f.acousticness, 0.2) },
    { id: 'euphoric', affinity: (f) => softGte(f.energy, 0.65) * softGte(f.valence, 0.65) },
    { id: 'melancholic', affinity: (f) => softLte(f.energy, 0.45) * softLte(f.valence, 0.35) },
    { id: 'warm_acoustic', affinity: (f) => softLte(f.energy, 0.5) * softGte(f.acousticness, 0.65) },
    { id: 'club_banger', affinity: (f) => softGte(f.energy, 0.65) * Math.exp(-Math.pow(f.tempo - 120, 2) / 450) * (0.4 + 0.6 * f.danceability) },
    { id: 'chill_groove', affinity: (f) => softLte(f.energy, 0.55) * Math.exp(-Math.pow(f.tempo - 100, 2) / 600) * (0.5 + 0.5 * f.danceability) },
    { id: 'lyrical_heavy', affinity: (f) => softGte(f.speechiness, 0.4) * softLte(f.instrumentalness, 0.1) },
    { id: 'pure_instrumental', affinity: (f) => softGte(f.instrumentalness, 0.8) * softLte(f.speechiness, 0.05) }
  ];

  async function buildWeightedTasteCorpus(updateProgress, cachedEnrichedData = new Map(), needFullRebuild = false) {
      updateProgress("History...");
      const [topLong, topMed, topShort, allLikedSongs] = await Promise.all([
          getTopItems('tracks', 'long_term', 250),
          getTopItems('tracks', 'medium_term', 150),
          getTopItems('tracks', 'short_term', 100),
          getLikedSongs()
      ]);

      let likedSongs = allLikedSongs;
      if (likedSongs.length > 10000) {
          likedSongs = shuffleArray(likedSongs).slice(0, 10000);
      }

      const trackMap = new Map();
      const likedUris = new Set<ClientData>();
      const now = Date.now();

      likedSongs.forEach(t => {
          likedUris.add(t.uri);
          const daysAgo = (now - new Date(t.addedAt || now).getTime()) / 86400000;
          const recencyDecay = 0.5 + 0.5 * Math.exp(-daysAgo / 365);
          trackMap.set(t.uri, { track: t, pools: 1, baseWeight: 1.0 * recencyDecay });
      });

      const topTrackUris = new Set<ClientData>();
      const processTopPool = (tracks, baseMult, maxRank) => {
          tracks.forEach((t, i) => {
              topTrackUris.add(t.uri);
              const rankMult = Math.exp(-i / (maxRank * 0.5));
              const weight = baseMult * rankMult;
              if (trackMap.has(t.uri)) {
                  const entry = trackMap.get(t.uri);
                  entry.pools += 1;
                  entry.baseWeight += weight;
              } else {
                  trackMap.set(t.uri, { track: t, pools: 1, baseWeight: weight });
              }
          });
      };

      const topIds = [...new Set([...topShort, ...topMed, ...topLong].map(t => t.id || t.uri.split(':')[2]).filter(Boolean))];
      const cachedTopMeta = await idb.getMany('trackMetadata', topIds);
      const getTopIsrc = (t) => t.external_ids?.isrc || t.track?.external_ids?.isrc || cachedTopMeta.get(t.id || t.uri.split(':')[2])?.external_ids?.isrc;

      const personalAffinityMap = { uris: {}, isrcs: {} };
      topShort.forEach(t => {
          personalAffinityMap.uris[t.uri] = 1.0;
          const isrc = getTopIsrc(t);
          if (isrc) personalAffinityMap.isrcs[isrc] = 1.0;
      });
      topMed.forEach(t => {
          if (!personalAffinityMap.uris[t.uri]) personalAffinityMap.uris[t.uri] = 0.8;
          const isrc = getTopIsrc(t);
          if (isrc && !personalAffinityMap.isrcs[isrc]) personalAffinityMap.isrcs[isrc] = 0.8;
      });
      topLong.forEach(t => {
          if (!personalAffinityMap.uris[t.uri]) personalAffinityMap.uris[t.uri] = 0.6;
          const isrc = getTopIsrc(t);
          if (isrc && !personalAffinityMap.isrcs[isrc]) personalAffinityMap.isrcs[isrc] = 0.6;
      });

      processTopPool(topLong, 2.0, 250);
      processTopPool(topMed, 1.5, 150);
      processTopPool(topShort, 1.2, 100);

      const corpus = [];
      for (const [uri, entry] of trackMap.entries()) {
          if (Spicetify.URI.isLocal(uri)) continue;
          const overlapBonus = 1.0 + 0.15 * (entry.pools - 1);
          const likedMult = likedUris.has(uri) ? 1.0 : 0.6;
          const finalWeight = entry.baseWeight * overlapBonus * likedMult;
          corpus.push({ track: entry.track, weight: finalWeight, isTopTrack: topTrackUris.has(uri) });
      }

      const itemsToEnrich = [];
      const validCachedItems = new Map();

      for (const item of corpus) {
          const uri = item.track.uri;
          if (needFullRebuild || item.isTopTrack || !cachedEnrichedData.has(uri)) {
              itemsToEnrich.push(item);
          } else {
              validCachedItems.set(uri, cachedEnrichedData.get(uri));
          }
      }

      let stats = {};
      const playCounts = new Map();
      const nativeGenres = new Map();

      if (itemsToEnrich.length > 0) {
          updateProgress("Details...");
          const trackIdsToEnrich = itemsToEnrich.map(c => c.track.id || c.track.uri.split(':')[2]);
          stats = await getBatchTrackStats(trackIdsToEnrich, (p) => updateProgress(`Stats ${Math.floor(p)}%`));

          updateProgress("Plays & Genres...");
          const urisToFetch = itemsToEnrich.map(c => c.track.uri).filter(u => u && u.startsWith("spotify:track:"));
          const mdataClient = getMetadataClient();
          const BUNDLE_BATCH = 1000;

          if (mdataClient && urisToFetch.length > 0) {
              for (let i = 0; i < urisToFetch.length; i += BUNDLE_BATCH) {
                  const batch = urisToFetch.slice(i, i + BUNDLE_BATCH);
                  const genreBatch = batch.filter(u => {
                      if (nativeSpotifyTrackGenreCache.has(u)) {
                          nativeGenres.set(u, nativeSpotifyTrackGenreCache.get(u));
                          return false;
                      }
                      return true;
                  });
                  try {
                      const extensionQuery = [{ extensionKind: 185, entityUri: batch }];
                      if (genreBatch.length > 0) extensionQuery.push({ extensionKind: 6, entityUri: genreBatch });
                      const resp = await fetchMetadataWithTimeout(mdataClient, { extensionQuery });

                      const ext185 = resp?.extension?.find(e => e.extensionKind === 185);
                      if (ext185?.entityExtension) {
                          for (const item of ext185.entityExtension) {
                              const status = item?.header?.statusCode;
                              if ((status !== undefined && status !== 200) || item?.header?.isEmpty || !item?.extensionData?.value) continue;
                              const parsed = parseVarint(item.extensionData.value);
                              if (parsed !== null && Number.isFinite(parsed) && parsed >= 0) {
                                  playCounts.set(item.entityUri, parsed);
                              }
                          }
                      }

                      const ext6 = resp?.extension?.find(e => e.extensionKind === 6);
                      if (ext6?.entityExtension) {
                          for (const item of ext6.entityExtension) {
                              if (!item?.entityUri) continue;
                              const status = item?.header?.statusCode;
                              if (status !== undefined && status !== 200 && status !== 404) continue;
                              const parsed = (status === 404 || item?.header?.isEmpty || !item?.extensionData?.value)
                                  ? []
                                  : parseNativeTrackConceptsBuffer(item.extensionData.value);
                              nativeGenres.set(item.entityUri, parsed);
                              setNativeTrackGenreCache(item.entityUri, parsed);
                          }
                      }
                  } catch {
                      const [pcRes, ngRes] = await Promise.all([
                          fetchPlayCountsBatchNew(batch).catch(() => new Map()),
                          genreBatch.length > 0 ? fetchNativeSpotifyTrackGenresBatch(genreBatch).catch(() => new Map()) : Promise.resolve(new Map())
                      ]);
                      pcRes.forEach((v, k) => playCounts.set(k, v));
                      ngRes.forEach((v, k) => nativeGenres.set(k, v));
                  }
                  updateProgress(`Enriching ${Math.min(100, Math.floor(((i + batch.length) / urisToFetch.length) * 100))}%`);
              }
          } else {
              updateProgress("Plays...");
              for (let i = 0; i < urisToFetch.length; i += 500) {
                  const batch = urisToFetch.slice(i, i + 500);
                  const res = await fetchPlayCountsBatchNew(batch).catch(() => new Map());
                  res.forEach((v, k) => playCounts.set(k, v));
                  updateProgress(`Plays ${Math.floor((i / urisToFetch.length) * 100)}%`);
              }
              updateProgress("Genres...");
              for (let i = 0; i < urisToFetch.length; i += 1000) {
                  const batch = urisToFetch.slice(i, i + 1000);
                  const res = await fetchNativeSpotifyTrackGenresBatch(batch).catch(() => new Map());
                  res.forEach((v, k) => nativeGenres.set(k, v));
                  updateProgress(`Genres ${Math.floor((i / urisToFetch.length) * 100)}%`);
              }
          }
      }

      let totalWeight = 0;
      const enrichedCorpus = [];
      const newCachedEnrichedData = new Map();

      for (const item of corpus) {
          const uri = item.track.uri;

          if (validCachedItems.has(uri)) {
              const cachedData = validCachedItems.get(uri);
              item.features = cachedData.features;
              item.playCount = cachedData.playCount;
              item.genres = cachedData.genres;

              enrichedCorpus.push(item);
              totalWeight += item.weight;
              newCachedEnrichedData.set(uri, cachedData);
          } else {
              const id = item.track.id || uri.split(':')[2];
              const prevCached = cachedEnrichedData.get(uri);
              const f = stats[id] || prevCached?.features;
              if (!f || f.energy == null) continue;

              item.features = f;
              item.playCount = playCounts.get(uri) ?? prevCached?.playCount ?? 0;
              const rawNg = nativeGenres.get(uri);
              if (rawNg && rawNg.length > 0) {
                  const ng = rawNg.filter(g => g.score >= SPOTIFY_TRACK_GENRE_MIN_SCORE && !isCountryOnly(g.name));
                  const toMap = ng.map(g => ({name: g.name, source: 'spotify_track'}));
                  const mapped = mapAndNormalizeGenres(toMap);

                  const expandedGenres = new Map();
                  mapped.forEach(m => {
                      const baseScore = resolveMappedGenreScore(m.name, ng, 0.5);
                      const hierTokens = getHierarchicalTokens(m.name);

                      hierTokens.forEach(ht => {
                          const currentScore = expandedGenres.get(ht.name) || 0;
                          expandedGenres.set(ht.name, Math.max(currentScore, baseScore * ht.weight));
                      });
                  });

                  item.genres = Array.from(expandedGenres.entries()).map(([name, score]) => ({ name, score }));
              } else {
                  item.genres = prevCached?.genres || [];
              }
              enrichedCorpus.push(item);
              totalWeight += item.weight;

              newCachedEnrichedData.set(uri, {
                  features: item.features,
                  playCount: item.playCount,
                  genres: item.genres
              });
          }
      }

      enrichedCorpus.forEach(item => item.weight /= totalWeight);
      return { enrichedCorpus, updatedEnrichedData: newCachedEnrichedData, personalAffinityMap };
  }

  function calculateAdaptiveWeights(profile, trackWeights) {
      const getValDist = (obj) => Object.values<ClientData>(obj);
      const entropies = {
          genre: spMath.getNormalizedEntropy(getValDist(profile.genreProfile)),
          musicModel: spMath.getNormalizedEntropy(profile.musicProfile),
          vibe: spMath.getNormalizedEntropy(profile.vibe1D.energy),
          archetype: spMath.getNormalizedEntropy(getValDist(profile.archetypes)),
          streamCount: spMath.getNormalizedEntropy(profile.globalPlaysHist),
          tempo: spMath.getNormalizedEntropy(profile.tempoHist),
          key: spMath.getNormalizedEntropy(profile.keyDist)
      };

      const disc = {};
      for (const k in entropies) disc[k] = Math.max(0, Math.min(1.0, 1 - (Number(entropies[k]) || 0)));

      let weights = {
          genre: 35,
          musicModel: 15,
          vibe: 26,
          archetype: 7,
          streamCount: 5,
          tempo: 8,
          key: 4
      };

      for (const k in weights) {
          weights[k] = weights[k] * (0.5 + 0.5 * disc[k]);
      }
      weights.genre = Math.max(weights.genre, 30);

      const jointXY = new Map();
      const margX = new Map();
      const margY = new Map();
      let totalW = 0;

      trackWeights.forEach(tw => {
          const f = tw.item.features;
          if (!f || f.energy == null || f.valence == null) return;

          const energyTier = f.energy < 33 ? 'L' : f.energy < 66 ? 'M' : 'H';
          const valenceTier = f.valence < 33 ? 'L' : f.valence < 66 ? 'M' : 'H';
          const moodBucket = `${energyTier}${valenceTier}`;

          let archId = 'none';
          let maxAff = 0;
          const normF = {
              energy: f.energy != null ? f.energy/100 : 0.5,
              valence: f.valence != null ? f.valence/100 : 0.5,
              danceability: (f.danceability||50)/100,
              acousticness: (f.acousticness||50)/100,
              speechiness: (f.speechiness||10)/100,
              instrumentalness: (f.instrumentalness||0)/100,
              tempo: f.tempo || 120
          };
          for (const arch of TASTE_ARCHETYPES) {
              const aff = arch.affinity(normF);
              if (aff > maxAff) { maxAff = aff; archId = arch.id; }
          }
          if (maxAff < 0.2) archId = 'none';

          const w = tw.weight;
          totalW += w;

          margX.set(moodBucket, (margX.get(moodBucket) || 0) + w);
          margY.set(archId, (margY.get(archId) || 0) + w);

          const jointKey = `${moodBucket}|${archId}`;
          jointXY.set(jointKey, (jointXY.get(jointKey) || 0) + w);
      });

      let mutualInformation = 0;
      if (totalW > 0) {
          jointXY.forEach((w, key) => {
              const pXY = w / totalW;
              const [x, y] = key.split('|');
              const pX = margX.get(x) / totalW;
              const pY = margY.get(y) / totalW;
              if (pXY > 0 && pX > 0 && pY > 0) {
                  mutualInformation += pXY * Math.log2(pXY / (pX * pY));
              }
          });
      }

      const meanEntropy = (entropies.vibe + entropies.archetype) / 2;
      if (meanEntropy > 0.05) {
          const redundancy = spMath.clamp(mutualInformation / meanEntropy, 0, 1);
          weights.archetype *= (1.0 - 0.3 * redundancy);
      }

      for (const k in weights) {
          weights[k] = Math.max(0.01, weights[k]);
      }

      if (entropies.key > 0.90) {
          weights.key = 0;
      }

      let sum = Object.values(weights).reduce((a,b) => a + b, 0);
      if (sum > 0) {
          for (const k in weights) weights[k] /= sum;
      } else {
          for (const k in weights) weights[k] = 1 / Object.keys(weights).length;
      }

      return weights;
  }

  async function buildSingleClusterProfile(trackWeights, pmiMatrix) {
    const cTfIdf = new Map();
    const cMoodWeights = new Map();
    trackWeights.forEach(tw => {
        tw.item.tfidf.forEach((val, token) => {
            cTfIdf.set(token, (cTfIdf.get(token) || 0) + val * tw.weight);
        });
        (tw.item.genres || []).forEach(g => {
            if (MOOD_DESCRIPTORS_SET.has(g.name) && g.name !== "children's music") {
                cMoodWeights.set(g.name, (cMoodWeights.get(g.name) || 0) + (g.score ?? 0.5) * tw.weight);
            }
        });
    });
    const topGenres = Array.from(cTfIdf.entries()).sort((a,b) => b[1] - a[1]).slice(0, 150);
    const maxVal = topGenres.length > 0 ? topGenres[0][1] : 1;
    const genreProfile = Object.fromEntries(topGenres.map(e => [e[0], e[1]/maxVal]));

    const topMoods = Array.from(cMoodWeights.entries()).sort((a,b) => b[1] - a[1]).slice(0, 30);
    const maxMoodVal = topMoods.length > 0 ? topMoods[0][1] : 1;
    const moodProfile = Object.fromEntries(topMoods.map(e => [e[0], e[1]/maxMoodVal]));

      const extract = (key, defaultVal) => trackWeights.map(tw => ({ val: (tw.item.features[key] != null ? tw.item.features[key] / 100 : defaultVal), weight: tw.weight }));
      const eData = extract('energy', 0.5);
      const vData = extract('valence', 0.5);
      const dData = extract('danceability', 0.5);
      const aData = extract('acousticness', 0.5);
      const sData = extract('speechiness', 0.1);
      const iData = extract('instrumentalness', 0.0);

      const vibe1D = {
          energy: spKDE.estimate1D(eData, 0.10),
          valence: spKDE.estimate1D(vData, 0.10),
          danceability: spKDE.estimate1D(dData, 0.10),
          acousticness: spKDE.estimate1D(aData, 0.10),
          speechiness: spKDE.estimate1D(sData, 0.10),
          instrumentalness: spKDE.estimate1D(iData, 0.10)
      };

      const extract2D = (k1, def1, k2, def2) => trackWeights.map(tw => ({
          x: (tw.item.features[k1] != null ? tw.item.features[k1] / 100 : def1),
          y: (tw.item.features[k2] != null ? tw.item.features[k2] / 100 : def2),
          weight: tw.weight
      }));

      const vibe2D: Record<string, Array<Array<number>>> = {
          ev: spKDE.estimate2D(extract2D('energy', 0.5, 'valence', 0.5), 0.10),
          ed: spKDE.estimate2D(extract2D('energy', 0.5, 'danceability', 0.5), 0.10),
          ea: spKDE.estimate2D(extract2D('energy', 0.5, 'acousticness', 0.5), 0.10)
      };
      await fastYield();

      vibe2D.vd = spKDE.estimate2D(extract2D('valence', 0.5, 'danceability', 0.5), 0.10);
      vibe2D.va = spKDE.estimate2D(extract2D('valence', 0.5, 'acousticness', 0.5), 0.10);
      vibe2D.da = spKDE.estimate2D(extract2D('danceability', 0.5, 'acousticness', 0.5), 0.10);
      await fastYield();

      vibe2D.ei = spKDE.estimate2D(extract2D('energy', 0.5, 'instrumentalness', 0.0), 0.10);
      vibe2D.es = spKDE.estimate2D(extract2D('energy', 0.5, 'speechiness', 0.1), 0.10);

      const teData = [];
      trackWeights.forEach(tw => {
          const t = tw.item.features.tempo;
          const e = tw.item.features.energy != null ? tw.item.features.energy / 100 : 0.5;
          if (t) {
              teData.push({ x: spMath.clamp((t - 40) / 180, 0, 1), y: e, weight: tw.weight });
              if (t / 2 >= 40) teData.push({ x: spMath.clamp((t / 2 - 40) / 180, 0, 1), y: e, weight: tw.weight * 0.3 });
              if (t * 2 <= 220) teData.push({ x: spMath.clamp((t * 2 - 40) / 180, 0, 1), y: e, weight: tw.weight * 0.3 });
          }
      });
      vibe2D.te = spKDE.estimate2D(teData, 0.11);
      await fastYield();

      const archetypes = {};
      TASTE_ARCHETYPES.forEach(arch => {
          let affinitySum = 0;
          trackWeights.forEach(tw => {
              const normF = {
                  energy: tw.item.features.energy != null ? tw.item.features.energy / 100 : 0.5,
                  valence: tw.item.features.valence != null ? tw.item.features.valence / 100 : 0.5,
                  danceability: tw.item.features.danceability != null ? tw.item.features.danceability / 100 : 0.5,
                  acousticness: tw.item.features.acousticness != null ? tw.item.features.acousticness / 100 : 0.5,
                  speechiness: tw.item.features.speechiness != null ? tw.item.features.speechiness / 100 : 0.1,
                  instrumentalness: tw.item.features.instrumentalness != null ? tw.item.features.instrumentalness / 100 : 0.0
              };
              affinitySum += tw.weight * arch.affinity(normF);
          });
          archetypes[arch.id] = affinitySum;
      });

      let archNorm = spMath.norm(Object.values<ClientData>(archetypes));
      if (archNorm > 0) {
          Object.keys(archetypes).forEach(k => archetypes[k] /= archNorm);
      }

      const tempoData = [];
      trackWeights.forEach(tw => {
          const t = tw.item.features.tempo;
          if (t) {
              tempoData.push({ val: t, weight: tw.weight });
              if (t / 2 >= 40) tempoData.push({ val: t / 2, weight: tw.weight * 0.3 });
              if (t * 2 <= 220) tempoData.push({ val: t * 2, weight: tw.weight * 0.3 });
          }
      });
      const tempoHist = spKDE.estimate1D(tempoData, 8.0, 36, 40, 220);

      const modeDist = [0, 0];
      const keyDist = new Array(12).fill(0);
      trackWeights.forEach(tw => {
          const m = tw.item.features.mode;
          const k = tw.item.features.key_raw;
          if (m === 0 || m === 1) modeDist[m] += tw.weight;
          if (k >= 0 && k < 12) keyDist[k] += tw.weight;
      });

      const logPlays = trackWeights.map(tw => ({ val: Math.log10((Number(tw.item.playCount) || 0) + 1), weight: tw.weight }));
      const globalPlaysHist = spKDE.estimate1D(logPlays, 0.3, 40, 0, 10);

      const genrePlayMap = new Map();
      trackWeights.forEach(tw => {
          tw.item.genres.forEach(g => {
              if (!genrePlayMap.has(g.name)) genrePlayMap.set(g.name, []);
              genrePlayMap.get(g.name).push(Number(tw.item.playCount) || 0);
          });
      });
      const genreMedians = {};
      genrePlayMap.forEach((plays, gName) => {
          if (plays.length === 0) {
              genreMedians[gName] = 0;
          } else {
              plays.sort((a,b) => a - b);
              genreMedians[gName] = plays[Math.floor(plays.length/2)];
          }
      });

      const zScores = trackWeights.map(tw => {
          let sumMedian = 0;
          let c = 0;
          tw.item.genres.forEach(g => {
              if(genreMedians[g.name] !== undefined) { sumMedian += Math.log10(genreMedians[g.name]+1); c++; }
          });
          const expectedLog = c > 0 ? sumMedian / c : 5.0;
          const actualLog = Math.log10((Number(tw.item.playCount) || 0) + 1);
          const z = (actualLog - expectedLog) / 1.5;
          return { val: z, weight: tw.weight };
      });
      const relativePlaysHist = spKDE.estimate1D(zScores, 0.3, 30, -3.0, 3.0);

      const featureMeans = { e: 0, v: 0, d: 0, a: 0, s: 0, i: 0 };
      const featureVars = { e: 0, v: 0, d: 0, a: 0, s: 0, i: 0 };

      trackWeights.forEach(tw => {
          featureMeans.e += (tw.item.features.energy != null ? tw.item.features.energy / 100 : 0.5) * tw.weight;
          featureMeans.v += (tw.item.features.valence != null ? tw.item.features.valence / 100 : 0.5) * tw.weight;
          featureMeans.d += (tw.item.features.danceability != null ? tw.item.features.danceability / 100 : 0.5) * tw.weight;
          featureMeans.a += (tw.item.features.acousticness != null ? tw.item.features.acousticness / 100 : 0.5) * tw.weight;
          featureMeans.s += (tw.item.features.speechiness != null ? tw.item.features.speechiness / 100 : 0.1) * tw.weight;
          featureMeans.i += (tw.item.features.instrumentalness != null ? tw.item.features.instrumentalness / 100 : 0.0) * tw.weight;
      });

      trackWeights.forEach(tw => {
          const diffE = (tw.item.features.energy != null ? tw.item.features.energy / 100 : 0.5) - featureMeans.e;
          const diffV = (tw.item.features.valence != null ? tw.item.features.valence / 100 : 0.5) - featureMeans.v;
          const diffD = (tw.item.features.danceability != null ? tw.item.features.danceability / 100 : 0.5) - featureMeans.d;
          const diffA = (tw.item.features.acousticness != null ? tw.item.features.acousticness / 100 : 0.5) - featureMeans.a;
          const diffS = (tw.item.features.speechiness != null ? tw.item.features.speechiness / 100 : 0.1) - featureMeans.s;
          const diffI = (tw.item.features.instrumentalness != null ? tw.item.features.instrumentalness / 100 : 0.0) - featureMeans.i;

          featureVars.e += (diffE * diffE) * tw.weight;
          featureVars.v += (diffV * diffV) * tw.weight;
          featureVars.d += (diffD * diffD) * tw.weight;
          featureVars.a += (diffA * diffA) * tw.weight;
          featureVars.s += (diffS * diffS) * tw.weight;
          featureVars.i += (diffI * diffI) * tw.weight;
      });

      for(let k in featureVars) featureVars[k] = Math.max(0.0225, featureVars[k]);

      let musicProfileSum = [0, 0, 0, 0, 0];
      trackWeights.forEach(tw => {
          const mVec = tw.item.musicVector || getTrackMusicProfile(tw.item.genres, tw.item.features);
          for(let j=0; j<5; j++) musicProfileSum[j] += mVec[j] * tw.weight;
      });
      const musicProfile = spMath.normalize(musicProfileSum);

      const labelGenreCandidates = topGenres.filter(g => !MOOD_DESCRIPTORS_SET.has(g[0]));
      const chosenLabelTokens = (labelGenreCandidates.length > 0 ? labelGenreCandidates : topGenres).slice(0, 3);
      let topLabelTokens = chosenLabelTokens.map(g => g[0].replace(/\b\w/g, l => l.toUpperCase())).join(' / ');
      if (!topLabelTokens) topLabelTokens = "Mixed Vibe";
      let topArchetype = Object.entries<ClientData>(archetypes).sort((a,b) => b[1] - a[1])[0];
      let labelArchetype = topArchetype && topArchetype[1] > 0.1 ? topArchetype[0].replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase()) : "Balanced";
      const clusterLabel = `${topLabelTokens} — ${labelArchetype}`;

      const profile = {
          label: clusterLabel,
          genreProfile,
          moodProfile,
          vibe1D,
          vibe2D,
          archetypes,
          tempoHist,
          modeDist,
          keyDist,
          globalPlaysHist,
          relativePlaysHist,
          genreMedians,
          featureMeans,
          featureVars,
          musicProfile
      };

      const weightedProfile = profile as typeof profile & { adaptiveWeights?: ReturnType<typeof calculateAdaptiveWeights>; mass?: number; trackCount?: number };
      weightedProfile.adaptiveWeights = calculateAdaptiveWeights(profile, trackWeights);
      return weightedProfile;
  }

  async function buildTasteProfileClusters(corpus, updateProgress) {
      const df = new Map();
      const docCount = corpus.length;
      const safeDocCount = Math.max(docCount + 1, 10);

      corpus.forEach(item => {
          item.genres.forEach(g => {
              df.set(g.name, (df.get(g.name) || 0) + 1);
          });
      });

      const idf = new Map();
      df.forEach((count, token) => {
          idf.set(token, Math.log10(safeDocCount / count));
      });

      corpus.forEach(item => {
          item.tfidf = new Map();
          item.genres.forEach(g => {
              if (!MOOD_DESCRIPTORS_SET.has(g.name)) {
                  item.tfidf.set(g.name, Math.sqrt(g.score || 0.85) * idf.get(g.name));
              }
          });
      });

      let totalTfIdfCount = 0;
      corpus.forEach(item => { totalTfIdfCount += item.tfidf.size; });
      if (totalTfIdfCount === 0) {
          corpus.forEach(item => {
              item.genres.forEach(g => {
                  item.tfidf.set(g.name, Math.sqrt(g.score || 0.85) * idf.get(g.name));
              });
          });
      }

      updateProgress("Mapping...");
      const coOccur = new Map();
      const tokenProb = new Map();

      corpus.forEach(item => {
          const confMap = new Map<string, number>(item.genres.map(g => [g.name, g.score]));
          const tokens = Array.from<ClientData>(item.tfidf.keys());
          tokens.forEach(tA => {
              const confA = confMap.get(tA) || 0.85;
              tokenProb.set(tA, (tokenProb.get(tA) || 0) + item.weight * confA);
              if (!coOccur.has(tA)) coOccur.set(tA, new Map());
              const mapA = coOccur.get(tA);
              tokens.forEach(tB => {
                  const confB = confMap.get(tB) || 0.85;
                  mapA.set(tB, (mapA.get(tB) || 0) + item.weight * Math.min(confA, confB));
              });
          });
      });

      const pmiMatrixObj = {};
      coOccur.forEach((mapA, tA) => {
          let hasEntries = false;
          const row = {};
          mapA.forEach((joint, tB) => {
              const pA = tokenProb.get(tA);
              const pB = tokenProb.get(tB);
              const pmi = spMath.pmi(joint, pA, pB);
              if (pmi > 0.05) {
                  row[tB] = parseFloat(pmi.toFixed(3));
                  hasEntries = true;
              }
          });
          if (hasEntries) pmiMatrixObj[tA] = row;
      });

      const globalTfIdf = new Map();
      corpus.forEach(item => {
          item.tfidf.forEach((val, token) => {
              globalTfIdf.set(token, (globalTfIdf.get(token) || 0) + val * item.weight);
          });
      });
      const topTokens = Array.from(globalTfIdf.entries()).sort((a,b) => b[1] - a[1]).slice(0, 15).map(e => e[0]);

      updateProgress("Clustering...");
      await fastYield();

      const dataVectors = corpus.map(item => {
          let maxItemTfIdf = 0;
          topTokens.forEach(t => {
              const v = item.tfidf.get(t) || 0;
              if (v > maxItemTfIdf) maxItemTfIdf = v;
          });
          const vec = topTokens.map(t => {
              if (!item.tfidf.has(t)) return 0.0;
              return maxItemTfIdf > 0 ? (0.35 + 0.65 * (item.tfidf.get(t) / maxItemTfIdf)) : 1.0;
          });
          vec.push(item.features.energy != null ? item.features.energy / 100 : 0.5);
          vec.push(item.features.valence != null ? item.features.valence / 100 : 0.5);
          vec.push(item.features.danceability != null ? item.features.danceability / 100 : 0.5);
          vec.push(item.features.acousticness != null ? item.features.acousticness / 100 : 0.5);

          const safePlayCount = Number(item.playCount) || 0;
          vec.push(Math.log10(safePlayCount + 1) / 10.0);
          vec.push((item.features.tempo || 120) / 220.0);
          return vec;
      });

      const nCorpus = Math.max(1, corpus.length);
      const clusterSampleWeights = corpus.map(item => spMath.clamp(Math.sqrt((item.weight || (1 / nCorpus)) * nCorpus), 0.5, 2.5));

      const pcaResult = spMath.pca(dataVectors, 0.85, 10, clusterSampleWeights);
      const projected = pcaResult.projected;

      let bestGMM = null;
      let bestBIC = Infinity;

      if (corpus.length < 5 || projected[0].length === 0) {
          bestGMM = { k: 1, predict: () => [1.0] };
      } else {
          const minK = corpus.length >= 300 ? 3 : 1;
          const maxK = Math.min(7, Math.max(minK, Math.floor(corpus.length / 25)));
          for (let k = minK; k <= maxK; k++) {
              const gmm = new spDiagonalGMM(k);
              if (gmm.fit(projected, clusterSampleWeights)) {
                  if (gmm.bic < bestBIC) {
                      bestBIC = gmm.bic;
                      bestGMM = gmm;
                  }
              }
              await fastYield();
          }
          if (!bestGMM) {
              const fallbackGmm = new spDiagonalGMM(minK);
              if (fallbackGmm.fit(projected, clusterSampleWeights)) bestGMM = fallbackGmm;
              else bestGMM = { k: 1, predict: () => [1.0] };
          }
      }

      updateProgress("Profiles...");
      await fastYield();
      const clusters = [];
      for (let c = 0; c < bestGMM.k; c++) {
          let clusterWeight = 0;
          const trackWeights = corpus.map((item, i) => {
              const resps = bestGMM.predict(projected[i]);
              const w = item.weight * resps[c];
              clusterWeight += w;
              return { item, weight: w };
          });

          if (clusterWeight <= 0.0001) continue;
          if (clusterWeight < 0.05 && bestGMM.k > 1) continue;

          trackWeights.forEach(tw => tw.weight /= clusterWeight);

          const profile = await buildSingleClusterProfile(trackWeights, pmiMatrixObj);
          profile.mass = clusterWeight;
          profile.trackCount = Math.round(clusterWeight * corpus.length);
          clusters.push(profile);
          await fastYield();
      }

      return { clusters, pmiMatrix: pmiMatrixObj };
  }

  async function getOrBuildTasteProfile(force = false, updateProgress: (progress: string) => void = () => {}) {
      const savedProfile = await idb.get('staticData', STORAGE_KEY_TASTE_PROFILE);

      let needUpdate = force;
      let needFullRebuild = force;
      let cachedEnrichedDataMap = new Map();
      let lastFullRebuildTs = 0;

      if (savedProfile) {
          const now = Date.now();
          if (savedProfile.version !== TASTE_PROFILE_VERSION) {
              needUpdate = true;
              needFullRebuild = true;
          } else {
              lastFullRebuildTs = savedProfile.lastFullRebuildTs || 0;
              if (now - savedProfile.ts > TASTE_PROFILE_UPDATE_INTERVAL) needUpdate = true;
              if (now - lastFullRebuildTs > TASTE_PROFILE_FULL_REBUILD_INTERVAL) needFullRebuild = true;
          }

          if (!needUpdate && !force) {
              cachedTasteProfile = savedProfile.data;
              cachedTasteProfileTimestamp = savedProfile.ts;
              return cachedTasteProfile;
          }

          if (savedProfile.enrichedLikedSongs && !needFullRebuild) {
              const arr = savedProfile.enrichedLikedSongs;
              if (Array.isArray(arr)) {
                  arr.forEach(item => cachedEnrichedDataMap.set(item.uri, item.data));
              }
          }
      } else {
          needUpdate = true;
          needFullRebuild = true;
      }

      if (isBuildingTasteProfile) {
          while (isBuildingTasteProfile) await wait(200);
          return cachedTasteProfile;
      }

      isBuildingTasteProfile = true;
      try {
          const { enrichedCorpus, updatedEnrichedData, personalAffinityMap } = await buildWeightedTasteCorpus(updateProgress, cachedEnrichedDataMap, needFullRebuild);
          updateProgress("Mapping...");
          const result = await buildTasteProfileClusters(enrichedCorpus, updateProgress);

          cachedTasteProfile = {
              clusters: result.clusters,
              pmiMatrix: result.pmiMatrix,
              personalAffinityMap: personalAffinityMap || { uris: {}, isrcs: {} }
          };
          cachedTasteProfileTimestamp = Date.now();

          const enrichedArr = [];
          updatedEnrichedData.forEach((data, uri) => enrichedArr.push({ uri, data }));

          await idb.set('staticData', STORAGE_KEY_TASTE_PROFILE, {
              version: TASTE_PROFILE_VERSION,
              ts: cachedTasteProfileTimestamp,
              lastFullRebuildTs: needFullRebuild ? cachedTasteProfileTimestamp : lastFullRebuildTs,
              data: cachedTasteProfile,
              enrichedLikedSongs: enrichedArr
          });

          return cachedTasteProfile;
      } catch (err) {
          console.error("Taste Profile build failed:", err);
          throw err;
      } finally {
          isBuildingTasteProfile = false;
      }
  }

  function getDensityScore1D(hist, val, min, max) {
        if (val == null || isNaN(val)) return 0;
        const bins = hist.length;
        const peak = Math.max(...hist, 1e-9);
        let idx = Math.floor(((val - min) / (max - min)) * bins);
        idx = spMath.clamp(idx, 0, bins - 1);
        return ((hist[idx] + 1e-3 * peak) / (peak * 1.001)) * 100;
    }

    function getDensityScore2D(grid, vx, vy, min, max) {
        if (vx == null || vy == null || isNaN(vx) || isNaN(vy)) return 0;
        const bins = grid.length;
        let maxVal = 1e-9;
        for(let i=0; i<bins; i++) for(let j=0; j<bins; j++) maxVal = Math.max(maxVal, grid[i][j]);
        let ix = Math.floor(((vx - min) / (max - min)) * bins);
        let iy = Math.floor(((vy - min) / (max - min)) * bins);
        ix = spMath.clamp(ix, 0, bins - 1);
        iy = spMath.clamp(iy, 0, bins - 1);
        return ((grid[ix][iy] + 1e-3 * maxVal) / (maxVal * 1.001)) * 100;
    }

    function buildContextProfile(tracks, likedUris = new Set<ClientData>(), likedIsrcs = new Set<ClientData>()) {
        const totalCount = tracks.length;
        if (totalCount === 0) return { isValid: false };

        const artistFreqMap = new Map();
        tracks.forEach(t => {
            const aId = t.artistId || t.artistUris?.[0]?.split(':')[2] || t.artists?.[0]?.id || t.artistName || t.artists?.[0]?.name;
            if (aId) artistFreqMap.set(aId, (artistFreqMap.get(aId) || 0) + 1);
        });
        const maxArtistFreq = artistFreqMap.size > 0 ? Math.max(...artistFreqMap.values()) : 0;
        const isSingleArtistContext = totalCount >= 10 && (maxArtistFreq / totalCount) >= 0.85;

        let hasAnyLiked = false;
        for (const t of tracks) {
            const isrc = t.track?.external_ids?.isrc || t.isrc;
            if ((t.uri && likedUris.has(t.uri)) || (isrc && likedIsrcs.has(isrc))) {
                hasAnyLiked = true;
                break;
            }
        }

        let totalWeight = 0;
        const featureSums = { e: 0, v: 0, d: 0, a: 0, s: 0, i: 0, t: 0 };
        const genreCounts = new Map();
        let musicProfileSum = [0, 0, 0, 0, 0];

        const fData = { e: [], v: [], d: [], a: [], s: [], i: [], t: [] };
        const popValues = [];

        tracks.forEach(t => {
            const f = t.features;
            const isrc = t.track?.external_ids?.isrc || t.isrc;
            const isLiked = (t.uri && likedUris.has(t.uri)) || (isrc && likedIsrcs.has(isrc));

            const weight = (hasAnyLiked && isLiked) ? 1.7 : 1.0;

            if (t.popularity !== null && t.popularity !== undefined && !isNaN(t.popularity) && Number(t.popularity) > 0) {
                popValues.push(Number(t.popularity));
            }

            if (f && f.energy != null) {
                const e = f.energy / 100;
                const v = f.valence != null ? f.valence / 100 : 0.5;
                const d = f.danceability != null ? f.danceability / 100 : 0.5;
                const a = f.acousticness != null ? f.acousticness / 100 : 0.5;
                const s = f.speechiness != null ? f.speechiness / 100 : 0.1;
                const i = f.instrumentalness != null ? f.instrumentalness / 100 : 0.0;
                const t = (f.tempo || 120) / 220;

                featureSums.e += e * weight;
                featureSums.v += v * weight;
                featureSums.d += d * weight;
                featureSums.a += a * weight;
                featureSums.s += s * weight;
                featureSums.i += i * weight;
                featureSums.t += t * weight;

                fData.e.push({val: e, weight});
                fData.v.push({val: v, weight});
                fData.d.push({val: d, weight});
                fData.a.push({val: a, weight});
                fData.s.push({val: s, weight});
                fData.i.push({val: i, weight});
                fData.t.push({val: t, weight});

                totalWeight += weight;
            }

            if (t.genres && Array.isArray(t.genres)) {
                t.genres.forEach(g => {
                    const gName = (typeof g === 'string' ? g : g.name) || "";
                    if (gName && !MOOD_DESCRIPTORS_SET.has(gName.toLowerCase().trim())) {
                        const baseW = (g.score ?? 1) * weight;
                        const hierTokens = getHierarchicalTokens(gName);
                        hierTokens.forEach(ht => {
                            genreCounts.set(ht.name, (genreCounts.get(ht.name) || 0) + (baseW * ht.weight));
                        });
                    }
                });
            }

            const mVec = t.musicVector || getTrackMusicProfile(t.genres, t.features);
            for(let j=0; j<5; j++) musicProfileSum[j] += mVec[j] * weight;
        });

        if (totalWeight === 0) return { isValid: false };

        const featureMeans = {
            e: featureSums.e / totalWeight,
            v: featureSums.v / totalWeight,
            d: featureSums.d / totalWeight,
            a: featureSums.a / totalWeight,
            s: featureSums.s / totalWeight,
            i: featureSums.i / totalWeight,
            t: featureSums.t / totalWeight,
        };

        let totalVar = 0;
        const calcVar = (key) => {
            let sumSqDiff = 0;
            fData[key].forEach(item => {
                sumSqDiff += item.weight * Math.pow(item.val - featureMeans[key], 2);
            });
            return sumSqDiff / totalWeight;
        };

        totalVar += calcVar('e') + calcVar('v') + calcVar('d') + calcVar('a');

        const rawCoherence = Math.max(0.0, Math.min(1.0, 1.0 - (totalVar / 0.25)));
        const coherence = isSingleArtistContext ? Math.min(rawCoherence, 0.05) : Math.min(rawCoherence, 0.15);

        if (genreCounts.size === 0) {
            tracks.forEach(t => {
                if (t.genres && Array.isArray(t.genres)) {
                    const isrc = t.track?.external_ids?.isrc || t.isrc;
                    const isLiked = (t.uri && likedUris.has(t.uri)) || (isrc && likedIsrcs.has(isrc));
                    const weight = (hasAnyLiked && isLiked) ? 1.7 : 1.0;
                    t.genres.forEach(g => {
                        genreCounts.set(g.name, (genreCounts.get(g.name) || 0) + ((g.score || 1) * weight));
                    });
                }
            });
        }

        const topGenres = Array.from(genreCounts.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 50);

        const maxGenreVal = topGenres.length > 0 ? topGenres[0][1] : 1;
        const genreProfile = {};
        topGenres.forEach(([name, count]) => {
            genreProfile[name] = count / maxGenreVal;
        });

        const popProfile = new Array(10).fill(0);
        const hasValidPopProfile = popValues.length >= Math.max(5, Math.floor(totalCount * 0.3));
        if (hasValidPopProfile) {
            popValues.forEach(pop => {
                const bucketIdx = Math.min(9, Math.floor(pop / 10));
                popProfile[bucketIdx]++;
            });
            const maxBucketVal = Math.max(...popProfile, 1);
            for (let i = 0; i < 10; i++) {
                popProfile[i] = popProfile[i] / maxBucketVal;
            }
        }

        const musicProfile = spMath.normalize(musicProfileSum);

        return { isValid: true, featureMeans, genreProfile, coherence, rawCoherence, popProfile, hasValidPopProfile, musicProfile };
    }

    function scoreTrackAgainstContext(track, context) {
        if (!context.isValid) return 50;

        let vibeScore = 50;
        let hardGateMultiplier = 1.0;
        const f = track.features;
        if (f && f.energy != null) {
            const e = f.energy / 100;
            const v = f.valence != null ? f.valence / 100 : 0.5;
            const d = f.danceability != null ? f.danceability / 100 : 0.5;
            const a = f.acousticness != null ? f.acousticness / 100 : 0.5;
            const s = f.speechiness != null ? f.speechiness / 100 : 0.1;
            const i = f.instrumentalness != null ? f.instrumentalness / 100 : 0.0;

            if (context.featureMeans.i > 0.80) {
                if (s > 0.15) hardGateMultiplier *= Math.exp(-(s - 0.15) * 8);
            } else if (context.featureMeans.s > 0.40) {
                if (i > 0.50) hardGateMultiplier *= Math.exp(-(i - 0.50) * 6);
            }

            const t = (f.tempo || 120) / 220;

            const calcDist = (val, mean, weight = 1.0) => weight * Math.pow(val - mean, 2);

            let dist = calcDist(e, context.featureMeans.e, 1.2) +
                       calcDist(v, context.featureMeans.v, 1.1) +
                       calcDist(t, context.featureMeans.t, 1.0) +
                       calcDist(a, context.featureMeans.a, 1.1) +
                       calcDist(d, context.featureMeans.d, 1.2) +
                       calcDist(s, context.featureMeans.s, 1.0) +
                       calcDist(i, context.featureMeans.i, 0.8);

            vibeScore = Math.max(0, 100 * Math.exp(-dist * 1.35));
        }

        let genreScore = 50;
        const candidateMusicalGenres = (track.genres || []).filter(g => !MOOD_DESCRIPTORS_SET.has(((typeof g === 'string' ? g : g.name) || "").toLowerCase().trim()));
        const hasValidContextGenres = Object.keys(context.genreProfile || {}).length > 0;

        if (candidateMusicalGenres.length > 0 && hasValidContextGenres) {
            const rootMatches = [];
            candidateMusicalGenres.forEach(g => {
                const gName = (typeof g === 'string' ? g : g.name) || "";
                const directWeight = context.genreProfile[gName] || 0;

                let subMatch = 0;
                const hierTokens = getHierarchicalTokens(gName);
                hierTokens.forEach(ht => {
                    if (ht.name !== gName) {
                        const sw = context.genreProfile[ht.name] || 0;
                        subMatch = Math.max(subMatch, sw * 0.6);
                    }
                });
                rootMatches.push(Math.max(directWeight, subMatch));
            });

            if (rootMatches.length > 0) {
                const peakMatch = Math.max(...rootMatches);
                const avgMatch = rootMatches.reduce((a, b) => a + b, 0) / rootMatches.length;
                genreScore = (0.60 * peakMatch + 0.40 * avgMatch) * 100;
            }
        } else {
            genreScore = vibeScore;
        }

        const coh = context.rawCoherence ?? context.coherence ?? 0.6;
        const vibeWeight = 0.30 + (0.40 * coh);
        const musicModelWeight = 0.20;
        const genreWeight = 1.0 - vibeWeight - musicModelWeight;

        const mVec = track.musicVector || getTrackMusicProfile(track.genres, track.features);
        const musicModelScore = spMath.cosineSimilarity(mVec, context.musicProfile) * 100;

        let baseScore = (vibeScore * vibeWeight) + (genreScore * genreWeight) + (musicModelScore * musicModelWeight);
        if (context.hasValidPopProfile && track.popularity != null && !isNaN(track.popularity) && Number(track.popularity) > 0 && context.popProfile) {
            const bucketIdx = spMath.clamp(Math.floor(Number(track.popularity) / 10), 0, 9);
            const popFit = (context.popProfile[bucketIdx] || 0) * 100;
            baseScore = (baseScore * 0.92) + (popFit * 0.08);
        }
        return Math.min(100, baseScore * hardGateMultiplier);
    }

    function scoreTrackAgainstCluster(track, cluster, pmiMatrix) {
        let genreScore = 40, genreConf = 0.45, noveltyContrib = 0;
        const candidateMusicalGenres = [];
        const candidateMoodGenres = [];
        (track.genres || []).forEach(g => {
            const name = ((typeof g === 'string' ? g : g.name) || "").toLowerCase().trim();
            if (!name || name === "children's music") return;
            if (MOOD_DESCRIPTORS_SET.has(name) || MOOD_DESCRIPTORS_SET.has(normalizeGenre(name))) {
                candidateMoodGenres.push(g);
            } else {
                candidateMusicalGenres.push(g);
            }
        });

        let moodMatchScore = null;
        if (candidateMoodGenres.length > 0 && cluster.moodProfile && Object.keys(cluster.moodProfile).length > 0) {
            const moodMatches = candidateMoodGenres.map(g => {
                const mName = normalizeGenre((typeof g === 'string' ? g : g.name) || "");
                const mWeight = cluster.moodProfile[mName] || 0;
                const mConf = g.score ?? 0.6;
                return mWeight * (mConf >= 0.35 ? 1.0 : spMath.clamp(mConf / 0.35, 0.4, 1.0));
            });
            moodMatches.sort((a, b) => b - a);
            const mTop1 = moodMatches[0];
            const mTop2 = moodMatches.length > 1 ? moodMatches[1] : mTop1;
            moodMatchScore = (0.75 * mTop1 + 0.25 * mTop2) * 100;
        }

        if (candidateMusicalGenres.length > 0) {
            const sortedByScore = [...candidateMusicalGenres].sort((a, b) => (b.score ?? 0.5) - (a.score ?? 0.5));
            const primaryScore = sortedByScore[0].score ?? 1.0;
            const threshold = Math.min(primaryScore, Math.max(0.08, primaryScore * 0.20));
            const gatedGenres = sortedByScore.filter(g => (g.score ?? 0.5) >= threshold);
            const plateauFloor = Math.min(0.38, primaryScore * 0.45);

            const rootMatches = [];
            gatedGenres.forEach(g => {
                const rawName = (typeof g === 'string' ? g : g.name) || "";
                const gName = normalizeGenre(rawName);
                const gScore = g.score ?? 0.5;
                const confMultiplier = (gScore >= 0.38 || (gScore / primaryScore) >= 0.45)
                    ? 1.0
                    : spMath.clamp(gScore / Math.max(0.08, plateauFloor), 0.35, 1.0);

                const directWeight = cluster.genreProfile[gName] || cluster.genreProfile[rawName] || 0;
                const isKnown = directWeight > 0;

                let subMatch = 0;
                const hierTokens = getHierarchicalTokens(gName);
                hierTokens.forEach(ht => {
                    if (ht.name !== gName) {
                        const sw = cluster.genreProfile[ht.name] || 0;
                        subMatch = Math.max(subMatch, sw * 0.6);
                    }
                });

                let pmiMatch = 0;
                let maxPmiForGenre = 0;
                const pmiMap = pmiMatrix?.[gName];
                if (pmiMap) {
                    Object.entries<ClientData>(pmiMap).forEach(([U, pmiVal]) => {
                        const uWeight = cluster.genreProfile[U] || 0;
                        if (uWeight > 0) {
                            pmiMatch = Math.max(pmiMatch, uWeight * Math.min(0.40, pmiVal * 0.12));
                            if (!isKnown) maxPmiForGenre = Math.max(maxPmiForGenre, pmiVal);
                        }
                    });
                }

                if (!isKnown && maxPmiForGenre > 0) noveltyContrib += Math.min(2.0, maxPmiForGenre * 0.3) * confMultiplier;
                rootMatches.push(Math.max(directWeight, subMatch, pmiMatch) * confMultiplier);
            });

            if (rootMatches.length > 0) {
                rootMatches.sort((a, b) => b - a);
                const top1 = rootMatches[0];
                const top2 = rootMatches.length > 1 ? rootMatches[1] : top1;
                let musicalScore = (0.75 * top1 + 0.25 * top2) * 100;
                if (moodMatchScore !== null) {
                    musicalScore = spMath.clamp(musicalScore * 0.92 + moodMatchScore * 0.14, Math.max(0, musicalScore - 4), 100);
                }
                genreScore = musicalScore;
                genreConf = 1.0;
            }
        } else if (moodMatchScore !== null) {
            genreScore = spMath.clamp(35 + 0.45 * moodMatchScore, 35, 80);
            genreConf = 0.65;
        }

        let vibeScore = 50, vibeConf = 0.0;
        let hardGateMultiplier = 1.0;
        const f = track.features;
        if (f && f.energy != null && f.valence != null && f.danceability != null && f.acousticness != null) {
            const e = f.energy / 100, v = f.valence / 100, d = f.danceability / 100,
                  a = f.acousticness / 100, s = f.speechiness != null ? f.speechiness / 100 : 0.1,
                  i = f.instrumentalness != null ? f.instrumentalness / 100 : 0.0;

            if (cluster.featureMeans.i > 0.80 && s > 0.15) hardGateMultiplier *= Math.exp(-(s - 0.15) * 8);
            else if (cluster.featureMeans.s > 0.40 && i > 0.50) hardGateMultiplier *= Math.exp(-(i - 0.50) * 6);

            const getGaussianDistance = (val, mean, variance) => Math.exp(-Math.pow(val - mean, 2) / (2 * variance)) * 100;

            const distE = getGaussianDistance(e, cluster.featureMeans.e, cluster.featureVars.e);
            const distV = getGaussianDistance(v, cluster.featureMeans.v, cluster.featureVars.v);
            const distD = getGaussianDistance(d, cluster.featureMeans.d, cluster.featureVars.d);
            const distA = getGaussianDistance(a, cluster.featureMeans.a, cluster.featureVars.a);
            const distS = getGaussianDistance(s, cluster.featureMeans.s, cluster.featureVars.s);
            const distI = getGaussianDistance(i, cluster.featureMeans.i, cluster.featureVars.i);

            const mE = 0.75 * getDensityScore1D(cluster.vibe1D.energy, e, 0, 1) + 0.25 * distE;
            const mV = 0.75 * getDensityScore1D(cluster.vibe1D.valence, v, 0, 1) + 0.25 * distV;
            const mD = 0.75 * getDensityScore1D(cluster.vibe1D.danceability, d, 0, 1) + 0.25 * distD;
            const mA = 0.75 * getDensityScore1D(cluster.vibe1D.acousticness, a, 0, 1) + 0.25 * distA;
            const mS = 0.75 * getDensityScore1D(cluster.vibe1D.speechiness, s, 0, 1) + 0.25 * distS;
            const mI = 0.75 * getDensityScore1D(cluster.vibe1D.instrumentalness, i, 0, 1) + 0.25 * distI;
            const marginalScore = (1.2 * mE + 1.0 * mV + 1.2 * mD + 1.1 * mA + 1.0 * mS + 0.8 * mI) / 6.3;

            const jEV = getDensityScore2D(cluster.vibe2D.ev, e, v, 0, 1);
            const jED = getDensityScore2D(cluster.vibe2D.ed, e, d, 0, 1);
            const jEA = getDensityScore2D(cluster.vibe2D.ea, e, a, 0, 1);
            const jVD = getDensityScore2D(cluster.vibe2D.vd, v, d, 0, 1);
            const jVA = getDensityScore2D(cluster.vibe2D.va, v, a, 0, 1);
            const jDA = getDensityScore2D(cluster.vibe2D.da, d, a, 0, 1);
            const jEI = getDensityScore2D(cluster.vibe2D.ei, e, i, 0, 1);
            const jES = getDensityScore2D(cluster.vibe2D.es, e, s, 0, 1);

            const jointScore = ((jEV * 1.2) + (jEA * 1.1) + (jVA * 1.0) + (jEI * 0.8) + (jES * 0.9) + (jED * 1.2) + (jVD * 1.1) + (jDA * 1.0)) / 8.3;
            vibeScore = 0.60 * marginalScore + 0.40 * jointScore;
            vibeConf = 1.0;
        } else if (f && (f.energy != null || f.valence != null)) {
            vibeConf = 0.6;
            let sum = 0, count = 0;
            if (f.energy != null) { sum += getDensityScore1D(cluster.vibe1D.energy, f.energy/100, 0, 1); count++; }
            if (f.valence != null) { sum += getDensityScore1D(cluster.vibe1D.valence, f.valence/100, 0, 1); count++; }
            if (f.danceability != null) { sum += getDensityScore1D(cluster.vibe1D.danceability, f.danceability/100, 0, 1); count++; }
            if (f.acousticness != null) { sum += getDensityScore1D(cluster.vibe1D.acousticness, f.acousticness/100, 0, 1); count++; }
            const margPartial = count > 0 ? sum / count : 0;
            if (f.energy != null && f.danceability != null && cluster.vibe2D?.ed) {
                const jED = getDensityScore2D(cluster.vibe2D.ed, f.energy/100, f.danceability/100, 0, 1);
                vibeScore = 0.65 * margPartial + 0.35 * jED;
            } else {
                vibeScore = margPartial;
            }
        }

        let archScore = 50, archConf = 0.0;
        if (vibeConf >= 1.0) {
            const normF = {
                energy: f.energy != null ? f.energy/100 : 0.5,
                valence: f.valence != null ? f.valence/100 : 0.5,
                danceability: (f.danceability||50)/100,
                acousticness: (f.acousticness||50)/100,
                speechiness: (f.speechiness||10)/100,
                instrumentalness: (f.instrumentalness||0)/100,
                tempo: f.tempo || 120
            };

            const trackArchVec = TASTE_ARCHETYPES.map(arch => arch.affinity(normF));
            const profileArchVec = TASTE_ARCHETYPES.map(arch => cluster.archetypes[arch.id] || 0);

            const normA = spMath.norm(trackArchVec);
            if (normA >= 0.25) {
                const rawCos = spMath.cosineSimilarity(trackArchVec, profileArchVec);
                archScore = Math.pow(rawCos, 2) * 100;
                archConf = vibeConf;
            } else {
                archScore = 50;
                archConf = 0.0;
            }
        }

        let streamScore = 50, streamConf = 0.0;
        if (track.playCount !== undefined && track.playCount !== null && track.playCount !== "N/A" && track.playCount > 0) {
            const safePlayCount = Number(track.playCount) || 0;
            const logPc = Math.log10(safePlayCount + 1);
            const globalScore = getDensityScore1D(cluster.globalPlaysHist, logPc, 0, 10);

            let expectedLog = 5.0;
            let matchCount = 0;
            if (track.genres) {
                let sumMedians = 0;
                track.genres.forEach(g => {
                    const gName = typeof g === 'string' ? g : g.name;
                    if (cluster.genreMedians[gName] !== undefined) {
                        sumMedians += Math.log10(cluster.genreMedians[gName] + 1);
                        matchCount++;
                    }
                });
                if (matchCount > 0) expectedLog = sumMedians / matchCount;
            }

            const zScore = (logPc - expectedLog) / 1.5;
            let relativeScore = getDensityScore1D(cluster.relativePlaysHist, zScore, -3.0, 3.0);
            if (zScore > 0) relativeScore = Math.max(relativeScore, Math.min(100, 75 + zScore * 12.5));
            let adjustedGlobal = globalScore;
            if (logPc >= 7.0) adjustedGlobal = Math.max(globalScore, Math.min(100, 75 + (logPc - 7.0) * 10));
            const rawStreamScore = 0.6 * adjustedGlobal + 0.4 * relativeScore;
            streamScore = safePlayCount > 1000 ? Math.max(50, rawStreamScore) : rawStreamScore;
            streamConf = 1.0;
        }

        let tempoScore = 50, tempoConf = 0.0;
        if (f && f.tempo) {
            const t = f.tempo;
            const normT = spMath.clamp((t - 40) / 180, 0, 1);
            const normTh = spMath.clamp((t/2 - 40) / 180, 0, 1);
            const normTd = spMath.clamp((t*2 - 40) / 180, 0, 1);
            const e = f.energy != null ? f.energy / 100 : 0.5;

            const s1 = getDensityScore1D(cluster.tempoHist, t, 40, 220);
            const s2 = t/2 >= 40 ? getDensityScore1D(cluster.tempoHist, t/2, 40, 220) : 0;
            const s3 = t*2 <= 220 ? getDensityScore1D(cluster.tempoHist, t*2, 40, 220) : 0;
            const kde1D = Math.max(s1, s2, s3);

            const te1 = getDensityScore2D(cluster.vibe2D.te, normT, e, 0, 1);
            const te2 = t/2 >= 40 ? getDensityScore2D(cluster.vibe2D.te, normTh, e, 0, 1) : 0;
            const te3 = t*2 <= 220 ? getDensityScore2D(cluster.vibe2D.te, normTd, e, 0, 1) : 0;
            const kde2D = Math.max(te1, te2, te3);

            tempoScore = 0.4 * kde1D + 0.6 * kde2D;
            tempoConf = 1.0;
        }

        let keyScore = 50, keyConf = 0.0;
        if (f && f.key_raw !== -1 && f.mode !== -1 && cluster.adaptiveWeights.key > 0) {
            const tKey = f.key_raw, tMode = f.mode;
            const compatMatrix = [1.0, 0.6, 0.6, 0.2, 0.2, 0.85, 0.2, 0.85, 0.2, 0.2, 0.6, 0.6];
            let harmonicSum = 0;
            let totalKeyWeight = cluster.keyDist.reduce((a, b) => a + b, 0) || 1e-9;
            for(let k=0; k<12; k++) {
                const diff = Math.min(Math.abs(tKey - k), 12 - Math.abs(tKey - k));
                harmonicSum += (cluster.keyDist[k] / totalKeyWeight) * (compatMatrix[diff] || 0.2);
            }
            let modePeak = Math.max(...cluster.modeDist, 1e-9);
            const modeFactor = cluster.modeDist[tMode] / modePeak;
            keyScore = spMath.clamp(harmonicSum * 100 * (0.7 + 0.3 * modeFactor), 0, 100);
            keyConf = 1.0;
        }

        const hasMusicData = (track.genres && track.genres.length > 0) || (f && f.energy != null);
        const mVec = track.musicVector || getTrackMusicProfile(track.genres, track.features);
        const musicModelScore = spMath.cosineSimilarity(mVec, cluster.musicProfile) * 100;
        const musicModelConf = hasMusicData ? 1.0 : 0.0;

        if (candidateMusicalGenres.length === 0 && moodMatchScore === null) {
            const sonicAnchor = vibeConf > 0 ? (0.6 * vibeScore + 0.4 * musicModelScore) : musicModelScore;
            genreScore = spMath.clamp(0.55 * sonicAnchor, 35, 65);
            genreConf = 0.45;
        }

        const scores = {
            genre: spMath.clamp(genreScore, 0, 100),
            musicModel: spMath.clamp(musicModelScore, 0, 100),
            vibe: spMath.clamp(vibeScore, 0, 100),
            archetype: spMath.clamp(archScore, 0, 100),
            streamCount: spMath.clamp(streamScore, 0, 100),
            tempo: spMath.clamp(tempoScore, 0, 100),
            key: spMath.clamp(keyScore, 0, 100)
        };
        const confs = { genre: genreConf, musicModel: musicModelConf, vibe: vibeConf, archetype: archConf, streamCount: streamConf, tempo: tempoConf, key: keyConf };

        let rawSum = 0, weightSum = 0;
        for (const dim in cluster.adaptiveWeights) {
            const effectiveWeight = cluster.adaptiveWeights[dim] * confs[dim];
            if (effectiveWeight > 0) {
                rawSum += scores[dim] * effectiveWeight;
                weightSum += effectiveWeight;
            }
        }

        const meanScore = weightSum > 0 ? rawSum / weightSum : 50.0;
        const penalty = hardGateMultiplier;

        return { rawScore: meanScore, penalty, noveltyContrib };
    }

    async function evaluateTasteMatch(tracks, updateProgress) {
        const profile = await getOrBuildTasteProfile(false, updateProgress);

        if (!profile || !profile.clusters || profile.clusters.length === 0) {
            return tracks.map(t => ({ ...t, tasteMatchScore: 50.0, calibratedTasteMatch: 50.0 }));
        }

        updateProgress("Library...");
        const likedSongs = await getLikedSongs();
        const likedUris = new Set<ClientData>(likedSongs.map(s => s.uri));

        const likedTrackIds = likedSongs.map(s => s.uri.split(':')[2]).filter(Boolean);
        const cachedLikedMetadata = await idb.getMany('trackMetadata', likedTrackIds, CACHE_EXPIRE_METADATA);
        const likedIsrcs = new Set<ClientData>();
        cachedLikedMetadata.forEach(meta => {
            if (meta?.external_ids?.isrc) likedIsrcs.add(meta.external_ids.isrc);
        });

        updateProgress("Anchoring...");
        const currentUri = getCurrentUri();
        const currentPath = Spicetify.Platform.History.location?.pathname || "";
        const isMacroSort = tracks.length > 1000 || isLikedSongsPage(currentUri) || currentPath.includes("/collection/tracks") || currentPath.includes("liked");
        const contextProfile = isMacroSort ? { isValid: false } : buildContextProfile(tracks, likedUris, likedIsrcs);

        const maxClusterMass = Math.max(...profile.clusters.map(c => c.mass || 0.01), 0.01);

        updateProgress("Matching...");
        const scoredTracks = [];

        for (let idx = 0; idx < tracks.length; idx++) {
            if (idx % 100 === 0) {
                updateProgress(`Scoring ${Math.floor((idx/tracks.length)*100)}%`);
                await wait(0);
            }

            const track = tracks[idx];
            const clusterResults = profile.clusters.map(cluster => {
                const res = scoreTrackAgainstCluster(track, cluster, profile.pmiMatrix);
                const clusterMass = cluster.mass || 0.01;
                const massRatio = Math.min(1.0, clusterMass / Math.max(0.24, maxClusterMass * 0.75));
                const dietMultiplier = 0.92 + 0.08 * Math.sqrt(massRatio);
                const effectiveScore = res.rawScore * res.penalty * dietMultiplier;
                return { ...res, effectiveScore, dietMultiplier };
            });

            let bestResult = clusterResults[0];
            let secondBestScore = -1;
            for (let c = 1; c < clusterResults.length; c++) {
                if (clusterResults[c].effectiveScore > bestResult.effectiveScore) {
                    secondBestScore = bestResult.effectiveScore;
                    bestResult = clusterResults[c];
                } else if (clusterResults[c].effectiveScore > secondBestScore) {
                    secondBestScore = clusterResults[c].effectiveScore;
                }
            }

            let aggregatedScore = bestResult.effectiveScore;
            if (secondBestScore >= 70 && bestResult.effectiveScore > 0) {
                const synergyRatio = secondBestScore / bestResult.effectiveScore;
                aggregatedScore += Math.min(3.0, (secondBestScore - 68) * 0.12 * synergyRatio);
            }

            const noveltyBonus = Math.min(4, (bestResult.noveltyContrib || 0) * 1.5);
            if (aggregatedScore >= 65) aggregatedScore += noveltyBonus;

            const trackId = track.trackId || (track.uri ? track.uri.split(':')[2] : null);
            const trackIsrc = track.isrc || track.external_ids?.isrc || track.track?.external_ids?.isrc || (trackId ? cachedLikedMetadata.get(trackId)?.external_ids?.isrc : null);
            const personalAffinity = profile.personalAffinityMap?.uris?.[track.uri]
                ?? (trackIsrc ? profile.personalAffinityMap?.isrcs?.[trackIsrc] : null);
            if (personalAffinity) {
                aggregatedScore = Math.min(100, aggregatedScore + (personalAffinity * 8.5));
            }

            aggregatedScore = spMath.clamp(aggregatedScore, 0, 100);

            if (contextProfile.isValid) {
                const contextScore = scoreTrackAgainstContext(track, contextProfile);
                const contextWeight = contextProfile.coherence;
                const globalWeight = 1.0 - contextWeight;
                aggregatedScore = (aggregatedScore * globalWeight) + (contextScore * contextWeight);
            }

            scoredTracks.push({ ...track, tasteMatchScore: aggregatedScore });
        }

        const sortedByScore = [...scoredTracks].sort((a,b) => a.tasteMatchScore - b.tasteMatchScore);
        const total = sortedByScore.length;

        if (total > 0) {
            const lowIdx = total >= 20 ? Math.floor(total * 0.05) : 0;
            const highIdx = total >= 20 ? Math.min(total - 1, Math.floor(total * 0.95)) : total - 1;
            const minScore = sortedByScore[lowIdx].tasteMatchScore;
            const maxScore = sortedByScore[highIdx].tasteMatchScore;
            const range = maxScore - minScore;

            sortedByScore.forEach(t => {
                if (range >= 8.0) {
                    const normalized = spMath.clamp((t.tasteMatchScore - minScore) / range, 0, 1);
                    const stretchMin = Math.min(minScore, 20);
                    const stretchMax = Math.max(maxScore, 85);
                    const stretched = stretchMin + normalized * (stretchMax - stretchMin);
                    t.calibratedTasteMatch = spMath.clamp(0.7 * t.tasteMatchScore + 0.3 * stretched, 0, 100);
                } else {
                    t.calibratedTasteMatch = t.tasteMatchScore;
                }
            });
        }

        return scoredTracks;
    }


  const KEY_TO_CAMELOT_MAP = {
    "B": "1B", "F♯/G♭": "2B", "C♯/D♭": "3B", "G♯/A♭": "4B", "D♯/E♭": "5B",
    "A♯/B♭": "6B", "F": "7B", "C": "8B", "G": "9B", "D": "10B", "A": "11B", "E": "12B",
    "G♯/A♭m": "1A", "D♯/E♭m": "2A", "A♯/B♭m": "3A", "Fm": "4A", "Cm": "5A",
    "Gm": "6A", "Dm": "7A", "Am": "8A", "Em": "9A", "Bm": "10A", "F♯/G♭m": "11A", "C♯/D♭m": "12A"
  };

  const VERSION_KEYWORDS = [
      'remastered', 'remaster', '\\d{4} remaster', 'restored', '\\d{4} restored', 'anniversary edition',
      'deluxe edition', 'super deluxe', 'legacy edition', 'mono', 'stereo',
      'radio edit', 'radio mix', 'radio', 'single version', 'single edit', 'album version',
      'extended mix', 'extended version', 'club mix', 'clean', 'explicit',
      'special edition', 'special version', 'bonus track', 'bonus tracks', 'commentary', 'original mix', 'original version', 'live', 'live at',
      'live in', 'live from', 'feat\\.?', 'ft\\.?', 'featuring', 'demo',
      'instrumental', 'acoustic'
  ];
  const VERSION_REGEX_STR = `[\\(\\[\\-\\u2010-\\u2015\\u2212]?\\s*(${VERSION_KEYWORDS.join('|')})[^\\)\\]]*[\\)\\]\\-\\u2010-\\u2015\\u2212]?`;
  const VERSION_REGEX_REPLACE = new RegExp(VERSION_REGEX_STR, 'gi');

  function getCleanTitle(rawTitle) {
      if (!rawTitle) return "";
      let clean = rawTitle
          .toLowerCase()
          .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
          .replace(VERSION_REGEX_REPLACE, '')
          .replace(/['’ʼ]/g, "'")
          .replace(/[^a-z0-9\s]/g, '')
          .replace(/\s+/g, ' ')
          .trim();

      if (!clean) {
          clean = rawTitle
            .toLowerCase()
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .replace(/['’ʼ]/g, "'")
            .replace(/[^a-z0-9\s]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
      }
      return clean;
  }

  function getNormalizedTitle(rawTitle) {
      if (!rawTitle) return "";
      return rawTitle
          .trim()
          .toLowerCase()
          .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
          .replace(/['’ʼ]/g, "'")
          .replace(/[()\[\],.:\-\u2010-\u2015\u2212]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
  }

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

  function getHarmonicCompatibilityScore(camelotKey1, camelotKey2, tonalityDamping = 1.0) {
    if (!camelotKey1 || !camelotKey2) return 0;
    const num1 = parseInt(camelotKey1.slice(0, -1), 10);
    const mode1 = camelotKey1.slice(-1).toUpperCase();
    const num2 = parseInt(camelotKey2.slice(0, -1), 10);
    const mode2 = camelotKey2.slice(-1).toUpperCase();
    if (isNaN(num1) || isNaN(num2)) return 0;

    const clockDiff = (num2 - num1 + 12) % 12;
    const dist = Math.min(clockDiff, 12 - clockDiff);

    let base = 0;
    if (dist === 0 && mode1 === mode2) base = 100;
    else if (dist === 0 && mode1 !== mode2) base = 95;
    else if (dist === 1 && mode1 === mode2) base = 85;
    else if (dist === 1 && mode1 !== mode2) {
      const isCompatibleDiag = (mode1 === 'A' && clockDiff === 11) || (mode1 === 'B' && clockDiff === 1);
      base = isCompatibleDiag ? 65 : 30;
    } else if (dist === 2 && mode1 === mode2) {
      base = clockDiff === 2 ? 60 : 45;
    } else if (mode1 !== mode2 && ((mode1 === 'A' && clockDiff === 3) || (mode1 === 'B' && clockDiff === 9))) {
      base = 55;
    } else if (dist === 5 && mode1 === mode2) {
      base = clockDiff === 7 ? 40 : 20;
    } else if (dist === 6) {
      base = -15;
    }

    return base * tonalityDamping;
  }

  function extractTrackAudioProfile(track) {
    const f = (track.features && track.features.energy != null) ? track.features : (track || {});
    const norm = (val) => {
      if (val === null || val === undefined || val === "" || typeof val === "boolean") return null;
      const num = Number(val);
      if (!Number.isFinite(num)) return null;
      if (num > 0 && num < 1) return num;
      return Math.max(0, Math.min(1, num / 100));
    };

    const energy = norm(f.energy) ?? 0.5;
    const danceability = norm(f.danceability) ?? 0.5;
    const acousticness = norm(f.acousticness) ?? 0.5;
    const instrumentalness = norm(f.instrumentalness) ?? 0;
    const speechiness = norm(f.speechiness) ?? 0.1;
    const loudness = (f.loudness != null && !isNaN(f.loudness)) ? Number(f.loudness) : -10;
    const tempo = (f.tempo != null && !isNaN(f.tempo) && Number(f.tempo) > 0) ? Number(f.tempo) : null;
    const effectiveTempo = tempo ?? 120;
    const camelotKey = getCamelotKey(f);

    let valence = norm(f.valence) ?? Math.max(0.15, Math.min(0.85, 0.35 * energy + 0.35 * danceability + (f.mode === 1 ? 0.12 : 0.04) + 0.10 * (1 - acousticness)));

    if (loudness > -6.0 && acousticness < 0.05 && energy > 0.75 && (speechiness > 0.12 || effectiveTempo > 130)) {
      valence = Math.min(valence, 0.35 + 0.3 * (1 - energy));
    }

    const danceDrive = danceability * (1 - 0.7 * acousticness) * (energy >= 0.5 ? 1.0 : Math.max(0.2, energy / 0.5));
    const normLoudness = Math.max(0, Math.min(1, (loudness + 20) / 16));
    const intensity = 0.7 * energy + 0.3 * normLoudness;
    const tonalityWeight = Math.max(0.15, Math.min(1.0, (1 - speechiness * 1.5) * (1 - Math.max(0, instrumentalness - 0.7))));

    let archetype = 'groove';
    if (acousticness > 0.55 && energy < 0.45) archetype = 'softAcoustic';
    else if (instrumentalness > 0.45 && energy < 0.60) archetype = 'sadInstrumental';
    else if (speechiness > 0.20 || (effectiveTempo > 130 && speechiness > 0.10)) archetype = 'fastLyrical';
    else if (energy > 0.70 && valence < 0.40 && loudness > -7.5) archetype = 'sadEnergy';
    else if (energy > 0.60 && valence >= 0.40) archetype = 'happyEnergy';

    const cleanTitle = getCleanTitle(track.songTitle || track.name || track.track?.name || "");

    const stripPrefix = (val, prefix) => {
      if (!val) return null;
      const str = String(val).trim();
      return str.startsWith(prefix) ? str.slice(prefix.length) : str;
    };

    const artistKeys = [];
    const addArtistId = (raw) => {
      const cleaned = stripPrefix(raw, "spotify:artist:");
      if (cleaned && !artistKeys.includes(cleaned)) artistKeys.push(cleaned);
    };

    if (Array.isArray(track.artists)) {
      track.artists.forEach(a => addArtistId(a?.id || a?.uri));
    }
    if (Array.isArray(track.artistUris)) {
      track.artistUris.forEach(u => addArtistId(u));
    }
    if (Array.isArray(track.track?.artists)) {
      track.track.artists.forEach(a => addArtistId(a?.id || a?.uri));
    }
    if (artistKeys.length === 0) {
      if (Array.isArray(track.artists)) {
        track.artists.forEach(a => addArtistId(a?.name ? a.name.toLowerCase().trim() : null));
      }
      if (Array.isArray(track.track?.artists)) {
        track.track.artists.forEach(a => addArtistId(a?.name ? a.name.toLowerCase().trim() : null));
      }
      if (artistKeys.length === 0 && track.artistName) {
        addArtistId(track.artistName.toLowerCase().trim());
      }
    }

    const artistKey = artistKeys[0] || "unknown";
    const rawAlbumId = track.albumId || track.album?.id || track.track?.album?.id || track.albumUri || track.album?.uri || track.track?.album?.uri;
    const albumKey = stripPrefix(rawAlbumId, "spotify:album:") || ((track.albumName || track.album?.name || track.track?.album?.name) ? (track.albumName || track.album?.name || track.track?.album?.name).toLowerCase().trim() : "unknown");
    const rawPop = track.popularity != null ? Number(track.popularity) : 0;

    return {
      energy,
      valence,
      danceability,
      danceDrive,
      acousticness,
      instrumentalness,
      speechiness,
      loudness,
      normLoudness,
      intensity,
      tempo,
      camelotKey,
      tonalityWeight,
      archetype,
      cleanTitle,
      artistKey,
      artistKeys,
      albumKey,
      popularity: rawPop > 0 ? rawPop : 50
    };
  }

  function getTempoScoreWithOctave(lastTempo, candTempo, lastLoudness, candLoudness) {
    const diffs = [
      Math.abs(candTempo - lastTempo),
      Math.abs(candTempo - (lastTempo / 2)),
      Math.abs(candTempo - (lastTempo * 2)),
      Math.abs(candTempo - (lastTempo * 2 / 3)),
      Math.abs(candTempo - (lastTempo * 3 / 2))
    ];
    const effectiveDiff = Math.min(...diffs);
    const pct = (effectiveDiff / Math.max(40, lastTempo)) * 100;

    let score = 0;
    if (pct < 3.5) score = 65;
    else if (pct < 7.0) score = 50;
    else if (pct < 12.0) score = 35;
    else if (pct < 18.0) score = 15;
    else if (pct < 25.0) score = -5;
    else if (pct < 35.0) score = -30;
    else score = -60;

    if (Math.abs(candLoudness - lastLoudness) > 6.5) {
      score -= 20;
    }
    return score;
  }

  function buildAdaptiveWaveTrajectory(trackProfiles, persona = 'wave', totalLength, isRandomized = false, reverse = false) {
    const sortedEnergy = trackProfiles.map(p => p.energy).sort((a, b) => a - b);
    const sortedValence = trackProfiles.map(p => p.valence).sort((a, b) => a - b);
    const getQuantile = (arr, q) => arr[Math.floor(Math.max(0, Math.min(arr.length - 1, (arr.length - 1) * q)))];

    let eFloor = getQuantile(sortedEnergy, 0.10);
    const eMedian = getQuantile(sortedEnergy, 0.50);
    let eCrest = getQuantile(sortedEnergy, 0.90);

    let vFloor = getQuantile(sortedValence, 0.15);
    const vMedian = getQuantile(sortedValence, 0.50);
    let vCrest = getQuantile(sortedValence, 0.85);

    if (persona === 'workout' || persona === 'party') {
      eFloor = eMedian - 0.25 * (eMedian - eFloor);
      vFloor = vMedian - 0.20 * (vMedian - vFloor);
    } else if (persona === 'gaming') {
      eFloor = eMedian - 0.30 * (eMedian - eFloor);
    } else if (persona === 'pregame') {
      eFloor = eMedian - 0.35 * (eMedian - eFloor);
      vFloor = vMedian - 0.25 * (vMedian - vFloor);
    } else if (persona === 'chill' || persona === 'focus') {
      eCrest = eMedian + 0.25 * (eCrest - eMedian);
      vCrest = vMedian + 0.20 * (vCrest - vMedian);
    } else if (persona === 'rainy') {
      eCrest = eMedian + 0.20 * (eCrest - eMedian);
      vCrest = vMedian + 0.15 * (vCrest - vMedian);
    } else if (persona === 'drive') {
      eFloor = eMedian - 0.60 * (eMedian - eFloor);
      eCrest = eMedian + 0.75 * (eCrest - eMedian);
    } else if (persona === 'morning') {
      eFloor = eMedian - 0.55 * (eMedian - eFloor);
      eCrest = eMedian + 0.65 * (eCrest - eMedian);
      vFloor = vMedian - 0.40 * (vMedian - vFloor);
    }

    const n = trackProfiles.length || 1;
    let sumE = 0, sumV = 0;
    for (let i = 0; i < n; i++) {
      sumE += trackProfiles[i].energy;
      sumV += trackProfiles[i].valence;
    }
    const meanE = sumE / n;
    const meanV = sumV / n;
    let covEV = 0, varE = 0, varV = 0;
    for (let i = 0; i < n; i++) {
      const de = trackProfiles[i].energy - meanE;
      const dv = trackProfiles[i].valence - meanV;
      covEV += de * dv;
      varE += de * de;
      varV += dv * dv;
    }
    const evCorr = (varE > 1e-6 && varV > 1e-6) ? (covEV / Math.sqrt(varE * varV)) : 0.5;
    const valencePhaseCoupling = evCorr >= 0.10 ? 1.0 : Math.max(-0.5, evCorr + 0.35);

    const energyVariance = varE / n;
    const isFlatline = Math.sqrt(energyVariance) < 0.04;

    let numCycles = 1;
    if (totalLength >= 37) numCycles = Math.max(3, Math.round(totalLength / 12));
    else if (totalLength >= 23) numCycles = Math.max(2, Math.round(totalLength / 11));
    else if (totalLength >= 11) numCycles = 2;

    const baseCycleLen = Math.floor(totalLength / numCycles);
    let remainder = totalLength % numCycles;
    const cycleLengths = [];
    for (let c = 0; c < numCycles; c++) {
      cycleLengths.push(baseCycleLen + (remainder > 0 ? 1 : 0));
      if (remainder > 0) remainder--;
    }

    const chillCount = trackProfiles.filter(p => p.archetype === 'softAcoustic' || p.archetype === 'sadInstrumental').length;
    const targetChillPerCycle = chillCount === 0 ? 0 : Math.max(1, Math.round(chillCount / numCycles));

    const trajectory = [];
    const globalPhase = isRandomized ? (Math.random() < 0.5 ? Math.PI : 0) : (reverse ? Math.PI : 0);

    for (let c = 0; c < numCycles; c++) {
      const len = cycleLengths[c];

      for (let s = 0; s < len; s++) {
        const t = s / Math.max(1, len);
        const waveAngle = 2 * Math.PI * t + globalPhase;
        const sinVal = Math.sin(waveAngle);
        const vSinVal = sinVal * valencePhaseCoupling;

        const eTarget = sinVal >= 0
          ? eMedian + sinVal * (eCrest - eMedian)
          : eMedian + sinVal * (eMedian - eFloor);

        const vTarget = vSinVal >= 0
          ? vMedian + vSinVal * (vCrest - vMedian)
          : vMedian + vSinVal * (vMedian - vFloor);

        const locomotionBasin = sinVal > 0.45;
        const isPalateSlot = sinVal < -0.45;

        trajectory.push({
          cycleIndex: c,
          stepIndex: s,
          targetEnergy: isFlatline ? eMedian : eTarget,
          targetValence: vTarget,
          locomotionBasin,
          isPalateSlot,
          isCycleEnd: s === len - 1
        });
      }
    }

    return { trajectory, isFlatline, numCycles, targetChillPerCycle, eMedian, vMedian };
  }

  async function energyWaveSort(tracks, persona = 'wave', options: { reverse?: boolean; previousTrack?: SortTrack; nextTrack?: SortTrack; anchorUris?: ReadonlySet<string>; chaos?: number } = {}) {
    if (!tracks || tracks.length < 3) {
      return options.reverse ? [...(tracks || [])].reverse() : (tracks || []);
    }

    const missingPopIds = [];
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      if (!(t.popularity > 0) && t.uri && t.uri.startsWith("spotify:track:")) {
        missingPopIds.push(t.trackId || t.id || t.uri.split(":")[2]);
      }
    }
    const cachedMetaMap = missingPopIds.length > 0 ? await idb.getMany('trackMetadata', missingPopIds) : null;
    const stillMissingUris = [];
    if (missingPopIds.length > 0) {
      for (const id of new Set(missingPopIds)) {
        const meta = cachedMetaMap?.get(id);
        if (!meta || meta.popularity === undefined || meta.popularity === null) {
          stillMissingUris.push(`spotify:track:${id}`);
        }
      }
    }
    const fetchedCoreMap = stillMissingUris.length > 0
      ? await fetchCoreMetadataBatch(stillMissingUris).catch(() => new Map())
      : null;

    const profiled = tracks.map(t => {
      if (!(t.popularity > 0) && t.uri && t.uri.startsWith("spotify:track:")) {
        const id = t.trackId || t.id || t.uri.split(":")[2];
        const meta = cachedMetaMap?.get(id);
        const pop = (meta && meta.popularity > 0) ? meta.popularity : fetchedCoreMap?.get(`spotify:track:${id}`)?.popularity;
        if (pop > 0) t = { ...t, popularity: pop };
      }
      return { track: t, profile: extractTrackAudioProfile(t) };
    });
    const validTempos = profiled.map(p => p.profile.tempo).filter(Boolean);
    const avgTempo = validTempos.length ? validTempos.reduce((a, b) => a + b, 0) / validTempos.length : 120;
    profiled.forEach(p => { if (!p.profile.tempo) p.profile.tempo = avgTempo; });

    const totalLen = profiled.length;
    const artistCounts = new Map();
    const albumCounts = new Map();
    for (let i = 0; i < totalLen; i++) {
      const p = profiled[i].profile;
      if (p.artistKeys && p.artistKeys.length > 0) {
        for (let a = 0; a < p.artistKeys.length; a++) {
          const ak = p.artistKeys[a];
          if (ak && ak !== "unknown") artistCounts.set(ak, (artistCounts.get(ak) || 0) + 1);
        }
      }
      if (p.albumKey !== "unknown") albumCounts.set(p.albumKey, (albumCounts.get(p.albumKey) || 0) + 1);
    }

    const getArtistPenaltyWeight = (ak) => {
      if (!ak || ak === "unknown") return 0;
      const share = (artistCounts.get(ak) || 0) / totalLen;
      return share > 0.60 ? Math.max(0, (1 - share) / 0.40) : 1.0;
    };

    const maxAlbumShare = albumCounts.size > 0 ? Math.max(...albumCounts.values()) / totalLen : 0;
    const albumPenaltyScale = maxAlbumShare > 0.70 ? Math.max(0, (1 - maxAlbumShare) / 0.30) : 1.0;

    const { trajectory, isFlatline, targetChillPerCycle, eMedian, vMedian } = buildAdaptiveWaveTrajectory(
      profiled.map(p => p.profile), persona, totalLen, false, !!options.reverse
    );

    const remaining = [...profiled];
    const prevBoundaryProfile = options.previousTrack ? extractTrackAudioProfile(options.previousTrack) : null;
    if (prevBoundaryProfile && !prevBoundaryProfile.tempo) prevBoundaryProfile.tempo = avgTempo;
    const initialTarget = trajectory[0] || { targetEnergy: eMedian, targetValence: vMedian };

    const getSharedArtistPenalty = (cp, pp, primaryPen, secondaryPen) => {
      let maxPen = 0;
      if (cp.artistKey !== "unknown" && cp.artistKey === pp.artistKey) {
        maxPen = primaryPen * getArtistPenaltyWeight(cp.artistKey);
      }
      if (cp.artistKeys && pp.artistKeys && (cp.artistKeys.length > 1 || pp.artistKeys.length > 1)) {
        for (let i = 0; i < cp.artistKeys.length; i++) {
          const ak = cp.artistKeys[i];
          if (pp.artistKeys.includes(ak)) {
            const pen = (ak === cp.artistKey && ak === pp.artistKey ? primaryPen : secondaryPen) * getArtistPenaltyWeight(ak);
            if (pen > maxPen) maxPen = pen;
          }
        }
      }
      return maxPen;
    };

    const scoreOpenerCandidate = (p) => {
      const dist = Math.abs(p.profile.energy - initialTarget.targetEnergy) + Math.abs(p.profile.valence - initialTarget.targetValence) * 0.7;
      const popBonus = (p.profile.popularity || 50) * 0.10;
      let sc = 100 - dist * 80 + popBonus;
      if (prevBoundaryProfile) {
        const harm = getHarmonicCompatibilityScore(prevBoundaryProfile.camelotKey, p.profile.camelotKey, Math.min(prevBoundaryProfile.tonalityWeight, p.profile.tonalityWeight));
        const tempoSc = getTempoScoreWithOctave(prevBoundaryProfile.tempo, p.profile.tempo, prevBoundaryProfile.loudness, p.profile.loudness);
        sc += harm * 0.6 + tempoSc * 0.7;
        sc -= getSharedArtistPenalty(p.profile, prevBoundaryProfile, 140, 95);
        if (p.profile.albumKey !== "unknown" && p.profile.albumKey === prevBoundaryProfile.albumKey) sc -= 80 * albumPenaltyScale;
      }
      return sc;
    };

    let openerIdx = -1;
    if (options.anchorUris && options.anchorUris.size > 0) {
      let bestAnchorScore = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        if (options.anchorUris.has(remaining[i].track.uri)) {
          const sc = scoreOpenerCandidate(remaining[i]);
          if (sc > bestAnchorScore) {
            bestAnchorScore = sc;
            openerIdx = i;
          }
        }
      }
    }

    if (openerIdx === -1) {
      let bestOpenerScore = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const sc = scoreOpenerCandidate(remaining[i]);
        if (sc > bestOpenerScore) {
          bestOpenerScore = sc;
          openerIdx = i;
        }
      }
    }
    if (openerIdx === -1) openerIdx = 0;

    const opener = remaining[openerIdx];
    remaining[openerIdx] = remaining[remaining.length - 1];
    remaining.pop();

    const sorted = [opener];
    let last = opener;
    let currentCycle = 0;
    const isChillProfile = (prof) => prof.archetype === 'softAcoustic' || prof.archetype === 'sadInstrumental';
    let chillInCurrentCycle = isChillProfile(opener.profile) ? 1 : 0;

    const calcStepScore = (cand, prev, prev2, step, remLen, chillCountInCycle) => {
      const cp = cand.profile;
      const pp = prev.profile;

      let score = 0;
      if (!isFlatline) {
        const eDiff = Math.abs(cp.energy - step.targetEnergy);
        const vDiff = Math.abs(cp.valence - step.targetValence);
        score += 100 * Math.exp(-2.2 * (eDiff + 0.6 * vDiff));
      } else {
        score += 80;
      }

      const harmonic = getHarmonicCompatibilityScore(pp.camelotKey, cp.camelotKey, Math.min(pp.tonalityWeight, cp.tonalityWeight));
      score += harmonic * 0.75;

      score += getTempoScoreWithOctave(pp.tempo, cp.tempo, pp.loudness, cp.loudness);

      if (step.locomotionBasin) {
        const tempoDist = Math.min(Math.abs(cp.tempo - 120), Math.abs(cp.tempo * 2 - 120));
        score += 25 * Math.exp(-Math.pow(tempoDist, 2) / 1152) * cp.danceDrive;
      }

      const isChill = isChillProfile(cp);
      if (step.isPalateSlot && isChill) score += 35;
      if (isChill && targetChillPerCycle > 0 && chillCountInCycle >= targetChillPerCycle) {
        score -= 35 * (chillCountInCycle - targetChillPerCycle + 1);
      }

      const eDelta = Math.abs(cp.energy - pp.energy);
      if (eDelta < 0.15) score += 20;
      else if (eDelta < 0.30) score += 8;
      else score -= 25;

      const dDelta = Math.abs(cp.danceDrive - pp.danceDrive);
      if (dDelta < 0.20) score += 12;
      else score -= 10;

      if (cp.cleanTitle && cp.cleanTitle === pp.cleanTitle) score -= 1000;

      const relaxFactor = remLen <= 5 ? Math.max(0, remLen / 5) : 1.0;
      if (relaxFactor > 0.05) {
        if (prev2) {
          const p2 = prev2.profile;
          if (pp.energy < 0.35 && p2.energy < 0.35 && cp.energy < 0.35) score -= 90 * relaxFactor;
          if (pp.acousticness > 0.70 && p2.acousticness > 0.70 && cp.acousticness > 0.70) score -= 80 * relaxFactor;
        }

        const step1Pen = getSharedArtistPenalty(cp, pp, 140, 95);
        if (step1Pen > 0) {
          score -= step1Pen * relaxFactor;
        } else if (prev2) {
          const step2Pen = getSharedArtistPenalty(cp, prev2.profile, 55, 45);
          if (step2Pen > 0) score -= step2Pen * relaxFactor;
        }

        if (albumPenaltyScale > 0 && cp.albumKey !== "unknown" && cp.albumKey === pp.albumKey) {
          score -= 80 * relaxFactor * albumPenaltyScale;
        }
      }

      if (!prevBoundaryProfile && remLen <= 3) {
        const loopHarmonic = getHarmonicCompatibilityScore(cp.camelotKey, opener.profile.camelotKey, Math.min(cp.tonalityWeight, opener.profile.tonalityWeight));
        const loopTempo = getTempoScoreWithOctave(cp.tempo, opener.profile.tempo, cp.loudness, opener.profile.loudness);
        score += (loopHarmonic * 0.35 + loopTempo * 0.25) * (4 - remLen) * 0.33;
      }

      return score;
    };

    const TOP_K = 6;
    const topItems = new Array(TOP_K);
    const topScores = new Array(TOP_K);
    const topIndices = new Array(TOP_K);

    while (remaining.length > 0) {
      if (sorted.length % 75 === 0) await fastYield();

      const stepIdx = sorted.length;
      const step = trajectory[stepIdx] || trajectory[trajectory.length - 1];

      if (step.cycleIndex !== currentCycle) {
        currentCycle = step.cycleIndex;
        chillInCurrentCycle = 0;
      }

      const remLen = remaining.length;
      const secondLast = sorted.length >= 2 ? sorted[sorted.length - 2] : prevBoundaryProfile ? { profile: prevBoundaryProfile } : null;
      const kLimit = Math.min(TOP_K, remLen);

      for (let k = 0; k < kLimit; k++) {
        topScores[k] = -Infinity;
        topItems[k] = null;
        topIndices[k] = -1;
      }

      for (let i = 0; i < remLen; i++) {
        const cand = remaining[i];
        const sc = calcStepScore(cand, last, secondLast, step, remLen, chillInCurrentCycle);
        if (sc > topScores[kLimit - 1]) {
          let insertPos = kLimit - 1;
          while (insertPos > 0 && sc > topScores[insertPos - 1]) {
            topScores[insertPos] = topScores[insertPos - 1];
            topItems[insertPos] = topItems[insertPos - 1];
            topIndices[insertPos] = topIndices[insertPos - 1];
            insertPos--;
          }
          topScores[insertPos] = sc;
          topItems[insertPos] = cand;
          topIndices[insertPos] = i;
        }
      }

      let chosenIdx = topIndices[0] !== -1 ? topIndices[0] : 0;
      let chosen = topItems[0] || remaining[0];

      if (remLen > 1) {
        const nextStep = trajectory[stepIdx + 1] || step;
        let bestCombined = -Infinity;
        const sampleStride = remLen > 48 ? Math.max(1, Math.floor(remLen / 24)) : 1;

        for (let k = 0; k < kLimit; k++) {
          const candItem = topItems[k];
          if (!candItem) continue;
          const candScore = topScores[k];
          const candRemIdx = topIndices[k];
          const nextChillBase = (nextStep.cycleIndex !== step.cycleIndex ? 0 : chillInCurrentCycle) + (isChillProfile(candItem.profile) ? 1 : 0);

          let bestSub = -Infinity;
          if (sampleStride > 1) {
            for (let m = 0; m < kLimit; m++) {
              if (m === k || !topItems[m]) continue;
              const sc = calcStepScore(topItems[m], candItem, last, nextStep, remLen - 1, nextChillBase);
              if (sc > bestSub) bestSub = sc;
            }
          }

          for (let j = 0; j < remLen; j += sampleStride) {
            if (j === candRemIdx) continue;
            const subCand = remaining[j];
            const sc = calcStepScore(subCand, candItem, last, nextStep, remLen - 1, nextChillBase);
            if (sc > bestSub) bestSub = sc;
          }

          const combined = candScore + 0.45 * (bestSub === -Infinity ? 0 : bestSub);
          if (combined > bestCombined) {
            bestCombined = combined;
            chosen = candItem;
            chosenIdx = candRemIdx;
          }
        }
      }

      sorted.push(chosen);
      remaining[chosenIdx] = remaining[remLen - 1];
      remaining.pop();
      last = chosen;
      if (isChillProfile(chosen.profile)) {
        chillInCurrentCycle++;
      }
    }

    return sorted.map(p => p.track);
  }

  async function randomizedEnergyWaveSort(tracks, options: { persona?: string; chaos?: number } = {}) {
    const { persona = 'wave', chaos = 0.5 } = options;
    if (!tracks || tracks.length < 3) {
      return shuffleArray(tracks || []);
    }

    const profiled = tracks.map(t => ({ track: t, profile: extractTrackAudioProfile(t) }));
    const validTempos = profiled.map(p => p.profile.tempo).filter(Boolean);
    const avgTempo = validTempos.length ? validTempos.reduce((a, b) => a + b, 0) / validTempos.length : 120;
    profiled.forEach(p => { if (!p.profile.tempo) p.profile.tempo = avgTempo; });

    const totalLen = profiled.length;
    const artistCounts = new Map();
    const albumCounts = new Map();
    for (let i = 0; i < totalLen; i++) {
      const p = profiled[i].profile;
      if (p.artistKeys && p.artistKeys.length > 0) {
        for (let a = 0; a < p.artistKeys.length; a++) {
          const ak = p.artistKeys[a];
          if (ak && ak !== "unknown") artistCounts.set(ak, (artistCounts.get(ak) || 0) + 1);
        }
      }
      if (p.albumKey !== "unknown") albumCounts.set(p.albumKey, (albumCounts.get(p.albumKey) || 0) + 1);
    }

    const getArtistPenaltyWeight = (ak) => {
      if (!ak || ak === "unknown") return 0;
      const share = (artistCounts.get(ak) || 0) / totalLen;
      return share > 0.60 ? Math.max(0, (1 - share) / 0.40) : 1.0;
    };

    const maxAlbumShare = albumCounts.size > 0 ? Math.max(...albumCounts.values()) / totalLen : 0;
    const albumPenaltyScale = maxAlbumShare > 0.70 ? Math.max(0, (1 - maxAlbumShare) / 0.30) : 1.0;

    const { trajectory, isFlatline, targetChillPerCycle, eMedian, vMedian } = buildAdaptiveWaveTrajectory(
      profiled.map(p => p.profile), persona, totalLen, true
    );

    const remaining = [...profiled];

    const initialTarget = trajectory[0] || { targetEnergy: eMedian, targetValence: vMedian };
    const scoredOpeners = remaining.map((p, idx) => {
      const dist = Math.abs(p.profile.energy - initialTarget.targetEnergy) + Math.abs(p.profile.valence - initialTarget.targetValence) * 0.7;
      const popBonus = (p.profile.popularity || 50) * 0.10;
      return { idx, score: 100 - dist * 80 + popBonus };
    });
    scoredOpeners.sort((a, b) => b.score - a.score);
    const openerPoolSize = Math.max(3, Math.min(scoredOpeners.length, Math.floor(scoredOpeners.length * 0.15)));
    const pickedOpenerIdx = scoredOpeners[Math.floor(Math.random() * openerPoolSize)].idx;
    const opener = remaining[pickedOpenerIdx];
    remaining[pickedOpenerIdx] = remaining[remaining.length - 1];
    remaining.pop();

    const sorted = [opener];
    let last = opener;
    let currentCycle = 0;
    const isChillProfile = (prof) => prof.archetype === 'softAcoustic' || prof.archetype === 'sadInstrumental';
    let chillInCurrentCycle = isChillProfile(opener.profile) ? 1 : 0;

    const getSharedArtistPenalty = (cp, pp, primaryPen, secondaryPen) => {
      let maxPen = 0;
      if (cp.artistKey !== "unknown" && cp.artistKey === pp.artistKey) {
        maxPen = primaryPen * getArtistPenaltyWeight(cp.artistKey);
      }
      if (cp.artistKeys && pp.artistKeys && (cp.artistKeys.length > 1 || pp.artistKeys.length > 1)) {
        for (let i = 0; i < cp.artistKeys.length; i++) {
          const ak = cp.artistKeys[i];
          if (pp.artistKeys.includes(ak)) {
            const pen = (ak === cp.artistKey && ak === pp.artistKey ? primaryPen : secondaryPen) * getArtistPenaltyWeight(ak);
            if (pen > maxPen) maxPen = pen;
          }
        }
      }
      return maxPen;
    };

    const calcStepScore = (cand, prev, prev2, step, remLen, chillCountInCycle) => {
      const cp = cand.profile;
      const pp = prev.profile;

      let score = 0;
      if (!isFlatline) {
        const eDiff = Math.abs(cp.energy - step.targetEnergy);
        const vDiff = Math.abs(cp.valence - step.targetValence);
        score += 100 * Math.exp(-2.2 * (eDiff + 0.6 * vDiff));
      } else {
        score += 80;
      }

      const harmonic = getHarmonicCompatibilityScore(pp.camelotKey, cp.camelotKey, Math.min(pp.tonalityWeight, cp.tonalityWeight));
      score += harmonic * 0.75;

      score += getTempoScoreWithOctave(pp.tempo, cp.tempo, pp.loudness, cp.loudness);

      if (step.locomotionBasin) {
        const tempoDist = Math.min(Math.abs(cp.tempo - 120), Math.abs(cp.tempo * 2 - 120));
        score += 25 * Math.exp(-Math.pow(tempoDist, 2) / 1152) * cp.danceDrive;
      }

      const isChill = isChillProfile(cp);
      if (step.isPalateSlot && isChill) score += 35;
      if (isChill && targetChillPerCycle > 0 && chillCountInCycle >= targetChillPerCycle) {
        score -= 35 * (chillCountInCycle - targetChillPerCycle + 1);
      }

      const eDelta = Math.abs(cp.energy - pp.energy);
      if (eDelta < 0.15) score += 20;
      else if (eDelta < 0.30) score += 8;
      else score -= 25;

      const dDelta = Math.abs(cp.danceDrive - pp.danceDrive);
      if (dDelta < 0.20) score += 12;
      else score -= 10;

      if (cp.cleanTitle && cp.cleanTitle === pp.cleanTitle) score -= 1000;

      const relaxFactor = remLen <= 5 ? Math.max(0, remLen / 5) : 1.0;
      if (relaxFactor > 0.05) {
        if (prev2) {
          const p2 = prev2.profile;
          if (pp.energy < 0.35 && p2.energy < 0.35 && cp.energy < 0.35) score -= 90 * relaxFactor;
          if (pp.acousticness > 0.70 && p2.acousticness > 0.70 && cp.acousticness > 0.70) score -= 80 * relaxFactor;
        }

        const step1Pen = getSharedArtistPenalty(cp, pp, 140, 95);
        if (step1Pen > 0) {
          score -= step1Pen * relaxFactor;
        } else if (prev2) {
          const step2Pen = getSharedArtistPenalty(cp, prev2.profile, 55, 45);
          if (step2Pen > 0) score -= step2Pen * relaxFactor;
        }

        if (albumPenaltyScale > 0 && cp.albumKey !== "unknown" && cp.albumKey === pp.albumKey) {
          score -= 80 * relaxFactor * albumPenaltyScale;
        }
      }

      if (remLen <= 3) {
        const loopHarmonic = getHarmonicCompatibilityScore(cp.camelotKey, opener.profile.camelotKey, Math.min(cp.tonalityWeight, opener.profile.tonalityWeight));
        const loopTempo = getTempoScoreWithOctave(cp.tempo, opener.profile.tempo, cp.loudness, opener.profile.loudness);
        score += (loopHarmonic * 0.35 + loopTempo * 0.25) * (4 - remLen) * 0.33;
      }

      return score;
    };

    const maxPoolCap = Math.max(1, Math.floor(3 + chaos * 3));
    const topItems = new Array(maxPoolCap);
    const topScores = new Array(maxPoolCap);
    const topIndices = new Array(maxPoolCap);
    const temperature = Math.max(6, 10 + chaos * 20);

    while (remaining.length > 0) {
      if (sorted.length % 75 === 0) await fastYield();

      const stepIdx = sorted.length;
      const step = trajectory[stepIdx] || trajectory[trajectory.length - 1];

      if (step.cycleIndex !== currentCycle) {
        currentCycle = step.cycleIndex;
        chillInCurrentCycle = 0;
      }

      const remLen = remaining.length;
      const secondLast = sorted.length >= 2 ? sorted[sorted.length - 2] : null;
      const poolSize = Math.min(remLen, maxPoolCap);

      for (let k = 0; k < poolSize; k++) {
        topScores[k] = -Infinity;
        topItems[k] = null;
        topIndices[k] = -1;
      }

      for (let i = 0; i < remLen; i++) {
        const cand = remaining[i];
        const sc = calcStepScore(cand, last, secondLast, step, remLen, chillInCurrentCycle);
        if (sc > topScores[poolSize - 1]) {
          let insertPos = poolSize - 1;
          while (insertPos > 0 && sc > topScores[insertPos - 1]) {
            topScores[insertPos] = topScores[insertPos - 1];
            topItems[insertPos] = topItems[insertPos - 1];
            topIndices[insertPos] = topIndices[insertPos - 1];
            insertPos--;
          }
          topScores[insertPos] = sc;
          topItems[insertPos] = cand;
          topIndices[insertPos] = i;
        }
      }

      const maxScore = topScores[0];
      let totalWeight = 0;
      const weights = new Array(poolSize);
      for (let k = 0; k < poolSize; k++) {
        const w = topItems[k] ? Math.exp((topScores[k] - maxScore) / temperature) : 0;
        weights[k] = w;
        totalWeight += w;
      }

      let r = Math.random() * totalWeight;
      let chosenSlot = 0;
      for (let k = 0; k < poolSize; k++) {
        r -= weights[k];
        if (r <= 0) {
          chosenSlot = k;
          break;
        }
      }

      const chosen = topItems[chosenSlot] || remaining[0];
      const chosenIdx = topIndices[chosenSlot] !== -1 ? topIndices[chosenSlot] : 0;

      sorted.push(chosen);
      remaining[chosenIdx] = remaining[remLen - 1];
      remaining.pop();
      last = chosen;
      if (isChillProfile(chosen.profile)) {
        chillInCurrentCycle++;
      }
    }

    return sorted.map(p => p.track);
  }

  function applyStandardSort(uniqueTracks, sortType, isAscending?) {
    const isAsc = isAscending !== undefined ? isAscending : !!sortOrderState[sortType];
    if (sortType === "playCount") {
        return [...uniqueTracks].sort((a, b) => compareNullableNumeric(getPlayCountSortValue(a), getPlayCountSortValue(b), isAsc));
    } else if (sortType === "popularity") {
        const getPop = (t) => (typeof t.popularity === 'number' && Number.isFinite(t.popularity)) ? t.popularity : null;
        return [...uniqueTracks].sort((a, b) => compareNullableNumeric(getPop(a), getPop(b), isAsc));
    } else if (sortType === "artistMonthlyListeners") {
        return sortTracksByArtistMonthlyListeners(uniqueTracks, isAsc);
    } else if (sortType === "releaseDate" || sortType === "trueReleaseDate") {
        return [...uniqueTracks].sort((a, b) => {
            const valAStr = a._unifiedReleaseDate || (sortType === "trueReleaseDate" ? (a.trueReleaseDate || a.releaseDate) : (a.releaseDate || a.trueReleaseDate));
            const valBStr = b._unifiedReleaseDate || (sortType === "trueReleaseDate" ? (b.trueReleaseDate || b.releaseDate) : (b.releaseDate || b.trueReleaseDate));
            let valA = valAStr ? new Date(valAStr).getTime() : NaN;
            let valB = valBStr ? new Date(valBStr).getTime() : NaN;
            const hasDateA = !isNaN(valA);
            const hasDateB = !isNaN(valB);

            if (!hasDateA && hasDateB) return 1;
            if (hasDateA && !hasDateB) return -1;
            if (hasDateA && hasDateB) {
                const dateComparison = isAsc ? valA - valB : valB - valA;
                if (dateComparison !== 0) return dateComparison;
            }

            const albumA = a._unifiedAlbumName || (sortType === "trueReleaseDate" ? (a.trueAlbumName || a.albumName || "") : (a.albumName || a.trueAlbumName || ""));
            const albumB = b._unifiedAlbumName || (sortType === "trueReleaseDate" ? (b.trueAlbumName || b.albumName || "") : (b.albumName || b.trueAlbumName || ""));

            const albumCompare = albumA.toLowerCase().localeCompare(albumB.toLowerCase());
            if (albumCompare !== 0) return albumCompare;

            const origDateAStr = a._originalReleaseDate || (sortType === "trueReleaseDate" ? (a.trueReleaseDate || a.releaseDate) : (a.releaseDate || a.trueReleaseDate));
            const origDateBStr = b._originalReleaseDate || (sortType === "trueReleaseDate" ? (b.trueReleaseDate || b.releaseDate) : (b.releaseDate || b.trueReleaseDate));
            let origDateA = origDateAStr ? new Date(origDateAStr).getTime() : NaN;
            let origDateB = origDateBStr ? new Date(origDateBStr).getTime() : NaN;
            const hasOrigDateA = !isNaN(origDateA);
            const hasOrigDateB = !isNaN(origDateB);

            if (!hasOrigDateA && hasOrigDateB) return 1;
            if (hasOrigDateA && !hasOrigDateB) return -1;
            if (hasOrigDateA && hasOrigDateB) {
                const origDateComparison = origDateA - origDateB;
                if (origDateComparison !== 0) return origDateComparison;
            }

            const origAlbumA = a._originalAlbumName || (sortType === "trueReleaseDate" ? (a.trueAlbumName || a.albumName || "") : (a.albumName || a.trueAlbumName || ""));
            const origAlbumB = b._originalAlbumName || (sortType === "trueReleaseDate" ? (b.trueAlbumName || b.albumName || "") : (b.albumName || b.trueAlbumName || ""));
            const origAlbumCompare = origAlbumA.toLowerCase().localeCompare(origAlbumB.toLowerCase());
            if (origAlbumCompare !== 0) return origAlbumCompare;

            const typeRank = { "album": 1, "compilation": 2, "ep": 3, "single": 4, "appears_on": 5 };
            const typeAStr = (a.albumType || a.album_type || "album").toLowerCase();
            const typeBStr = (b.albumType || b.album_type || "album").toLowerCase();
            const rankA = typeRank[typeAStr] || 6;
            const rankB = typeRank[typeBStr] || 6;

            const idA = (sortType === "trueReleaseDate" ? a.trueAlbumId : null) || a.albumId || a.track?.album?.id || "A";
            const idB = (sortType === "trueReleaseDate" ? b.trueAlbumId : null) || b.albumId || b.track?.album?.id || "B";
            const isSameAlbumId = (idA === idB);

            if (!isSameAlbumId && rankA !== rankB) return rankA - rankB;

            let discNumA = sortType === "trueReleaseDate" ? (a.trueDiscNumber || a.discNumber || a.track?.discNumber || a.track?.disc_number || 1) : (a.discNumber || a.track?.discNumber || a.track?.disc_number || 1);
            let discNumB = sortType === "trueReleaseDate" ? (b.trueDiscNumber || b.discNumber || b.track?.discNumber || b.track?.disc_number || 1) : (b.discNumber || b.track?.discNumber || b.track?.disc_number || 1);
            if (isNaN(discNumA)) discNumA = 1;
            if (isNaN(discNumB)) discNumB = 1;
            if (discNumA !== discNumB) return discNumA - discNumB;

            let trackNumA = sortType === "trueReleaseDate" ? (a.trueTrackNumber || a.trackNumber || a.track?.trackNumber || a.track?.track_number || 0) : (a.trackNumber || a.track?.trackNumber || a.track?.track_number || 0);
            let trackNumB = sortType === "trueReleaseDate" ? (b.trueTrackNumber || b.trackNumber || b.track?.trackNumber || b.track?.track_number || 0) : (b.trackNumber || b.track?.trackNumber || b.track?.track_number || 0);
            if (isNaN(trackNumA)) trackNumA = 0;
            if (isNaN(trackNumB)) trackNumB = 0;

            return trackNumA - trackNumB;
        });
    } else if (sortType === "artistReleaseDate") {
        const artistMetaMap = new Map();
        uniqueTracks.forEach(t => {
            let raw = t.artists?.[0]?.name || getPrimaryArtistName(t) || "";
            if (raw.includes(',')) raw = raw.split(',')[0].trim();
            if (raw.includes(';')) raw = raw.split(';')[0].trim();
            const norm = raw ? raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^(the|a|an)\s+/i, "").replace(/[^a-z0-9\s]/g, "").trim() : "";
            const realId = t.artists?.[0]?.id || (t.artists?.[0]?.uri ? t.artists[0].uri.split(':')[2] : null) || (t.artistUris?.[0] ? t.artistUris[0].split(':')[2] : null) || null;
            const id = realId || raw.toLowerCase();
            artistMetaMap.set(t, { raw, norm, id, hasRealId: !!realId });
        });

        const typeRank = { "album": 1, "compilation": 2, "ep": 3, "single": 4, "appears_on": 5 };

        return [...uniqueTracks].sort((a, b) => {
            const aMeta = artistMetaMap.get(a);
            const bMeta = artistMetaMap.get(b);

            if (!aMeta.norm && bMeta.norm) return 1;
            if (aMeta.norm && !bMeta.norm) return -1;
            if (aMeta.norm && bMeta.norm) {
                const artComp = aMeta.norm.localeCompare(bMeta.norm);
                if (artComp !== 0) return artComp;
                const rawComp = aMeta.raw.localeCompare(bMeta.raw);
                if (rawComp !== 0) return rawComp;
            }

            if (aMeta.hasRealId && bMeta.hasRealId && aMeta.id !== bMeta.id) {
                return String(aMeta.id).localeCompare(String(bMeta.id));
            }

            const valAStr = a._unifiedReleaseDate || a.releaseDate || a.trueReleaseDate;
            const valBStr = b._unifiedReleaseDate || b.releaseDate || b.trueReleaseDate;
            let valA = valAStr ? new Date(valAStr).getTime() : NaN;
            let valB = valBStr ? new Date(valBStr).getTime() : NaN;
            const hasDateA = !isNaN(valA);
            const hasDateB = !isNaN(valB);

            if (!hasDateA && hasDateB) return 1;
            if (hasDateA && !hasDateB) return -1;
            if (hasDateA && hasDateB) {
                const dateComparison = isAsc ? valB - valA : valA - valB;
                if (dateComparison !== 0) return dateComparison;
            }

            const albumA = a._unifiedAlbumName || a.albumName || "";
            const albumB = b._unifiedAlbumName || b.albumName || "";
            const albumCompare = albumA.toLowerCase().localeCompare(albumB.toLowerCase());
            if (albumCompare !== 0) return albumCompare;

            const origDateAStr = a._originalReleaseDate || a.releaseDate || a.trueReleaseDate;
            const origDateBStr = b._originalReleaseDate || b.releaseDate || b.trueReleaseDate;
            let origDateA = origDateAStr ? new Date(origDateAStr).getTime() : NaN;
            let origDateB = origDateBStr ? new Date(origDateBStr).getTime() : NaN;
            const hasOrigDateA = !isNaN(origDateA);
            const hasOrigDateB = !isNaN(origDateB);

            if (!hasOrigDateA && hasOrigDateB) return 1;
            if (hasOrigDateA && !hasOrigDateB) return -1;
            if (hasOrigDateA && hasOrigDateB) {
                const origDateComparison = origDateA - origDateB;
                if (origDateComparison !== 0) return origDateComparison;
            }

            const origAlbumA = a._originalAlbumName || a.albumName || "";
            const origAlbumB = b._originalAlbumName || b.albumName || "";
            const origAlbumCompare = origAlbumA.toLowerCase().localeCompare(origAlbumB.toLowerCase());
            if (origAlbumCompare !== 0) return origAlbumCompare;

            const typeAStr = (a.albumType || a.album_type || "album").toLowerCase();
            const typeBStr = (b.albumType || b.album_type || "album").toLowerCase();
            const rankA = typeRank[typeAStr] || 6;
            const rankB = typeRank[typeBStr] || 6;

            const idA = a.albumId || a.track?.album?.id || "A";
            const idB = b.albumId || b.track?.album?.id || "B";
            if (idA !== idB && rankA !== rankB) return rankA - rankB;

            let discNumA = a.discNumber || 1;
            let discNumB = b.discNumber || 1;
            if (isNaN(discNumA)) discNumA = 1;
            if (isNaN(discNumB)) discNumB = 1;
            if (discNumA !== discNumB) return discNumA - discNumB;

            let trackNumA = a.trackNumber || 0;
            let trackNumB = b.trackNumber || 0;
            if (isNaN(trackNumA)) trackNumA = 0;
            if (isNaN(trackNumB)) trackNumB = 0;

            return trackNumA - trackNumB;
        });
    } else if (sortType === "shuffle") {
        return shuffleArray(uniqueTracks);
    }
    return uniqueTracks;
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


  function compareDuplicateKeepers(a, b, sortType = null) {
      if (!a && !b) return 0;
      if (!a) return 1;
      if (!b) return -1;
      if (a === b) return 0;

      if (sortType === 'excludeByPlaylist') {
          if (a._isExclusion && !b._isExclusion) return -1;
          if (!a._isExclusion && b._isExclusion) return 1;
      }

      if (a.uri && b.uri && a.uri === b.uri && a._instanceId && b._instanceId && a._instanceId === b._instanceId) return 0;

      const isPlayableA = a.isPlayable !== false && a.is_playable !== false && a.track?.isPlayable !== false && a.track?.is_playable !== false;
      const isPlayableB = b.isPlayable !== false && b.is_playable !== false && b.track?.isPlayable !== false && b.track?.is_playable !== false;
      if (isPlayableA !== isPlayableB) return isPlayableA ? -1 : 1;

      const isLocalA = Boolean(a.uri?.startsWith("spotify:local:"));
      const isLocalB = Boolean(b.uri?.startsWith("spotify:local:"));
      if (isLocalA !== isLocalB) return isLocalA ? 1 : -1;

      const altVersionRegex = /(?:[\(\[\-—–\u2010-\u2015\u2212]\s*.*?\b(instrumental|acoustic|live(\s+(at|in|from|on))?|karaoke|demo|a\s*cappella|acapella|sped\s*up|slowed|remix|mashup|commentary|orchestral|stripped)\b|\b(live\s+(at|in|from|on)|acoustic\s+(version|mix)|instrumental\s+(version|mix)|sped\s*up\s+version)\b)/i;
      const rawTitleA = a.songTitle || a.name || a.track?.name || "";
      const rawTitleB = b.songTitle || b.name || b.track?.name || "";
      const isAltA = altVersionRegex.test(rawTitleA) ? 1 : 0;
      const isAltB = altVersionRegex.test(rawTitleB) ? 1 : 0;
      if (isAltA !== isAltB) return isAltA - isAltB;

      const likedRankA = getTrackLikedRank(a);
      const likedRankB = getTrackLikedRank(b);
      if (likedRankA !== likedRankB) return likedRankB - likedRankA;

      const isExpA = a.explicit || (a.track && a.track.explicit) ? 1 : 0;
      const isExpB = b.explicit || (b.track && b.track.explicit) ? 1 : 0;
      if (isExpA !== isExpB) return isExpB - isExpA;

      const typeA = (a.albumType || a.album_type || a.track?.album?.album_type || 'album').toLowerCase();
      const typeB = (b.albumType || b.album_type || b.track?.album?.album_type || 'album').toLowerCase();

      const albumA = a._originalAlbumName || a.trueAlbumName || a.albumName || a.track?.album?.name || "";
      const albumB = b._originalAlbumName || b.trueAlbumName || b.albumName || b.track?.album?.name || "";

      const isCompA = typeA === 'compilation' || typeA === 'appears_on' || Boolean(a._isAppearsOn) || (a.allArtists || '').toLowerCase().includes('various artists');
      const isCompB = typeB === 'compilation' || typeB === 'appears_on' || Boolean(b._isAppearsOn) || (b.allArtists || '').toLowerCase().includes('various artists');

      if (sortType === 'filterSingles' || sortType === 'filterSinglesEPs') {
          const isSingleA = (typeA === 'single' || (sortType === 'filterSinglesEPs' && typeA === 'ep')) ? 1 : 0;
          const isSingleB = (typeB === 'single' || (sortType === 'filterSinglesEPs' && typeB === 'ep')) ? 1 : 0;
          if (isSingleA !== isSingleB) return isSingleB - isSingleA;
      } else if (sortType === 'filterEPs') {
          const isEpA = typeA === 'ep' ? 1 : 0;
          const isEpB = typeB === 'ep' ? 1 : 0;
          if (isEpA !== isEpB) return isEpB - isEpA;
      } else if (sortType === 'filterCompilations') {
          const cA = isCompA ? 1 : 0;
          const cB = isCompB ? 1 : 0;
          if (cA !== cB) return cB - cA;
      }

      const ostRegex = /\b(soundtrack|ost|motion picture|music from|original score)\b/i;
      const isGenericCompA = isCompA && !ostRegex.test(albumA);
      const isGenericCompB = isCompB && !ostRegex.test(albumB);

      const popA = a.popularity ?? 0;
      const popB = b.popularity ?? 0;

      const getRank = (type, isGenComp, isComp) => {
          if (isGenComp) return 5;
          if (isComp) return 4;
          if (type === 'single') return 3;
          if (type === 'ep') return 2;
          if (type === 'album') return 1;
          return 3;
      };

      const rankA = getRank(typeA, isGenericCompA, isCompA);
      const rankB = getRank(typeB, isGenericCompB, isCompB);

      if (rankA !== rankB) {
          if (isGenericCompA && !isGenericCompB) {
              return (popA - popB >= 20) ? -1 : 1;
          }
          if (!isGenericCompA && isGenericCompB) {
              return (popB - popA >= 20) ? 1 : -1;
          }
          if (rankA < rankB) {
              return (popB - popA >= 20) ? 1 : -1;
          }
          if (rankA > rankB) {
              return (popA - popB >= 20) ? -1 : 1;
          }
      }

      const cleanAlbum = (name) => (name || "").trim()
          .replace(/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i, '')
          .replace(/\s+(10|15|20|25|30|35|40|45|50)$/, '')
          .replace(/\s*(?:[\(\[\-:\u2010-\u2015\u2212]\s*.*?(deluxe|expanded|anniversary|special|bonus|tour|definitive|complete|remaster|international|gold|platinum|diamond|scary hours|edition|version|commentary)\b.*|(?:\s+(deluxe|deluxe edition|scary hours edition|bonus tracks|extended version)\b.*))$/i, '')
          .replace(/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i, '')
          .replace(/\s+(10|15|20|25|30|35|40|45|50)$/, '')
          .replace(/\s*\+$/, '');

      const baseA = getNormalizedTitle(cleanAlbum(albumA));
      const baseB = getNormalizedTitle(cleanAlbum(albumB));

      const dateA = a.trueReleaseDate || a.releaseDate;
      const dateB = b.trueReleaseDate || b.releaseDate;
      const msA = dateA ? new Date(dateA).getTime() : Infinity;
      const msB = dateB ? new Date(dateB).getTime() : Infinity;

      if (baseA && baseB && baseA === baseB) {
          if (!isNaN(msA) && !isNaN(msB) && msA !== msB) return msA - msB;
          if (albumA.length !== albumB.length) return albumA.length - albumB.length;
      }

      const playsA = (a.playCount !== "N/A" && a.playCount != null) ? Number(a.playCount) : -1;
      const playsB = (b.playCount !== "N/A" && b.playCount != null) ? Number(b.playCount) : -1;
      if (playsA !== playsB && playsA !== -1 && playsB !== -1) return playsB - playsA;

      if (popB !== popA) return popB - popA;

      if (!isNaN(msA) && !isNaN(msB) && msA !== msB) return msA - msB;

      if (albumA.length !== albumB.length) return albumA.length - albumB.length;

      return (a.uri || "").localeCompare(b.uri || "");
  }

  async function deduplicateTracks(tracks, force = false, isArtistPageContext = false, updateProgress: ProgressCallback = () => {}, sortType = null) {
    if (!force && !isArtistPageContext) {
        return { unique: tracks, removed: [] };
    }

    await ensureLikedSongsIndex();

    const tracksWithIds = tracks.filter(t => t.uri.startsWith("spotify:track:"));
    const trackIds = tracksWithIds.map(t => t.uri.split(":")[2]);
    const uniqueTrackIds = [...new Set<ClientData>(trackIds)];

    const cachedMetadata = await idb.getMany('trackMetadata', uniqueTrackIds, CACHE_EXPIRE_METADATA);
    const missingIds = uniqueTrackIds.filter(id => {
        const meta = cachedMetadata.get(id);
        return !meta || !meta.external_ids || !meta.external_ids.isrc;
    });

    if (missingIds.length > 0) {
        const BATCH_SIZE = 1000;
        for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
            const batchIds = missingIds.slice(i, i + BATCH_SIZE);
            const urisToFetch = batchIds.map(id => `spotify:track:${id}`);

            try {
                const fetchedMetaMap = await fetchCoreMetadataBatch(urisToFetch);
                for (const id of batchIds) {
                    const uri = `spotify:track:${id}`;
                    const meta = fetchedMetaMap.get(uri);
                    if (meta && meta.isrc) {
                        const existing = cachedMetadata.get(id) || { id, external_ids: {} };
                        if (!existing.external_ids) existing.external_ids = {};
                        existing.external_ids.isrc = meta.isrc;
                        if (meta.popularity !== undefined && meta.popularity !== null) existing.popularity = meta.popularity;
                        cachedMetadata.set(id, existing);
                    }
                }
            } catch (e) {
                console.warn("[BoxsMix] Fast ISRC fetch failed during deduplication", e);
                const fallbackBatch = batchIds.slice(0, 50);
                await Promise.all(fallbackBatch.map(async id => {
                    const data = await fetchInternalTrackMetadataHttp(id);
                    if (data) {
                        const existing = cachedMetadata.get(id);
                        const merged = mergeTrackCacheData(existing, data, !existing?.album?.album_type);
                        cachedMetadata.set(data.id, merged);
                        idb.set('trackMetadata', data.id, merged);
                    }
                }));
            }
        }
    }

    tracksWithIds.forEach(t => {
        if (!t.isrc) {
            const id = t.uri.split(":")[2];
            const meta = cachedMetadata.get(id);
            if (meta?.external_ids?.isrc) t.isrc = meta.external_ids.isrc;
        }
    });

    const DURATION_THRESHOLD = 2500;
    const finalUniqueTracks = [];
    const finalRemovedTracks = [];

    const shouldMarkAsDuplicate = (candidate, existing, isIsrcMatch = false) => {
        if (!isIsrcMatch) {
            const cTitle = (candidate.songTitle || candidate.name || "").toLowerCase();
            const eTitle = (existing.songTitle || existing.name || "").toLowerCase();

            const perfKeywords = ['instrumental', 'acoustic', 'live', 'karaoke', 'demo', 'a cappella', 'acapella', 'sped up', 'slowed', 'remix', 'mashup', 'vocal', 'sing-along', 'sing along', 'orchestral', 'stripped'];
            for (const kw of perfKeywords) {
                const regex = new RegExp(`\\b${kw}\\b`, 'i');
                if (regex.test(cTitle) !== regex.test(eTitle)) {
                    return false;
                }
            }

            const seqRegex = /\b(part|pt|vol|volume)\s*(\d+[a-z]?|[a-z])\b/i;
            const cSeq = cTitle.match(seqRegex);
            const eSeq = eTitle.match(seqRegex);
            if (cSeq || eSeq) {
                if (!cSeq || !eSeq || cSeq[0] !== eSeq[0]) return false;
            }

            if (cTitle.includes('remix') && eTitle.includes('remix')) {
                const getRemixText = (t) => {
                    const match = t.match(/[\(\[\-]\s*([^)\]]*remix[^)\]]*)/i);
                    return match ? match[1].replace(/remix/i, '').trim() : "";
                };
                const cRemixer = getRemixText(cTitle);
                const eRemixer = getRemixText(eTitle);
                if (cRemixer && eRemixer && !cRemixer.includes(eRemixer) && !eRemixer.includes(cRemixer)) {
                    return false;
                }
            }
        }

        if (sortType === 'excludeByPlaylist' && !candidate._isExclusion && !existing._isExclusion) {
            return false;
        }
        if (isArtistPageContext && artistDiscography.keepsTrackVersions(candidate, existing)) return false;
        return true;
    };

    const versionKeywords = [
        'remastered', 'remaster', '\\d{4} remaster', 'restored', 'restored \\d{4}', '\\d{4} restored', 'anniversary edition',
        'deluxe edition', 'super deluxe', 'legacy edition', 'mono', 'stereo',
        'radio edit', 'radio mix', 'single version', 'single edit', 'album version',
        'extended mix', 'extended version', 'club mix', 'clean', 'explicit',
        'special edition', 'special version', 'bonus track', 'bonus tracks', 'commentary', 'original mix', 'original version'
    ];
    const versionRegex = new RegExp(`[\\(\\[\\-\\u2010-\\u2015\\u2212]?\\s*(${versionKeywords.join('|')})\\s*[\\)\\]\\-\\u2010-\\u2015\\u2212]?`, 'i');

    const getCleanTitleLocal = (rawTitle) => {
        let clean = rawTitle
            .toLowerCase()
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .replace(versionRegex, '')
            .replace(/['’ʼ]/g, "'")
            .replace(/[^a-z0-9\s]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        if (!clean) {
            clean = rawTitle.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’ʼ]/g, "'").replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
        }
        return clean;
    };

    const normalizeAndSplitArtists = (artistStr) => {
        const clean = (name) => name.toLowerCase().replace(/[.&]/g, '').replace(/\s+/g, ' ').trim();
        return artistStr.split(',').map(a => clean(a.trim()));
    };

    const wordBuckets = new Map();
    const fallbackBucket = [];
    const isrcBuckets = new Map();

    const getTokens = (str) => {
        if (!str) return [];
        return str.toLowerCase()
            .replace(/[^\p{L}\p{N}\s]/gu, ' ')
            .split(/\s+/)
            .filter(w => w.length > 0);
    };

    const isChronologicalOrPop = sortType === 'releaseDate' || sortType === 'trueReleaseDate' || sortType === 'artistReleaseDate' || sortType === 'analyzeCurrentView' || sortType === 'popularity';
    const useEffectivePop = isArtistPageContext && !isChronologicalOrPop;

    const trackEffectivePop = new Map();

    if (useEffectivePop) {
        const pops = tracks.map(t => t.popularity).filter(p => p !== null && p > 0).sort((a, b) => a - b);
        let medianPop = 0;
        if (pops.length > 0) {
            const mid = Math.floor(pops.length / 2);
            medianPop = pops.length % 2 !== 0 ? pops[mid] : (pops[mid - 1] + pops[mid]) / 2;
        }
        const relevanceThreshold = Math.max(10, medianPop * 0.75);

        const albumCounts = new Map();
        tracks.forEach(t => {
            const type = (t.album_type || t.albumType || 'album').toLowerCase();
            const isComp = type === 'compilation' || type === 'appears_on' || t._isAppearsOn || (t.allArtists || '').toLowerCase().includes('various artists');
            if (isComp) return;

            const albumId = t.albumId || t.track?.album?.id || t.albumName || "";
            if (!albumId) return;

            if (t.popularity && t.popularity >= relevanceThreshold) {
                albumCounts.set(albumId, (albumCounts.get(albumId) || 0) + 1);
            }
        });

        tracks.forEach(t => {
            const rawPop = t.popularity || 0;
            const albumId = t.albumId || t.track?.album?.id || t.albumName || "";

            const strength = Math.min(15, albumCounts.get(albumId) || 0);

            const type = (t.album_type || t.albumType || 'album').toLowerCase();
            const isComp = type === 'compilation' || type === 'appears_on' || t._isAppearsOn || (t.allArtists || '').toLowerCase().includes('various artists');

            const compPenalty = isComp ? -15 : 0;
            const albumBonus = (!isComp && type === 'album') ? strength : (!isComp ? Math.min(strength, 3) : 0);

            trackEffectivePop.set(t.uri, rawPop + albumBonus + compPenalty);
        });
    }

    const sortedInputTracks = [...tracks].sort((a, b) => {
        const isPlayableA = a.isPlayable !== false && a.is_playable !== false && a.track?.isPlayable !== false && a.track?.is_playable !== false;
        const isPlayableB = b.isPlayable !== false && b.is_playable !== false && b.track?.isPlayable !== false && b.track?.is_playable !== false;
        if (isPlayableA !== isPlayableB) return isPlayableA ? -1 : 1;

        const popA = a.popularity || 0;
        const popB = b.popularity || 0;

        const dateA = a.trueReleaseDate || a.releaseDate;
        const dateB = b.trueReleaseDate || b.releaseDate;
        const msA = dateA ? new Date(dateA).getTime() : Infinity;
        const msB = dateB ? new Date(dateB).getTime() : Infinity;
        const albumA = a._originalAlbumName || a.trueAlbumName || a.albumName || a.track?.album?.name || "";
        const albumB = b._originalAlbumName || b.trueAlbumName || b.albumName || b.track?.album?.name || "";

        if (isArtistPageContext) {
            const isChronological = sortType === 'releaseDate' || sortType === 'trueReleaseDate' || sortType === 'artistReleaseDate' || sortType === 'analyzeCurrentView';
            const isPopularity = sortType === 'popularity';

            if (isChronological || isPopularity) {
                const likedRankA = getTrackLikedRank(a);
                const likedRankB = getTrackLikedRank(b);
                if (likedRankA !== likedRankB) return likedRankB - likedRankA;

                const typeA = (a.album_type || a.albumType || 'album').toLowerCase();
                const typeB = (b.album_type || b.albumType || 'album').toLowerCase();

                const isCompA = typeA === 'compilation' || typeA === 'appears_on' || a._isAppearsOn || (a.allArtists || '').toLowerCase().includes('various artists');
                const isCompB = typeB === 'compilation' || typeB === 'appears_on' || b._isAppearsOn || (b.allArtists || '').toLowerCase().includes('various artists');

                const popDiff = popA - popB;

                if (isCompA && !isCompB) {
                    if (!isChronological && popDiff >= 15) return -1;
                    return 1;
                }
                if (!isCompA && isCompB) {
                    if (!isChronological && popDiff <= -15) return 1;
                    return -1;
                }

                if (isChronological) {
                    const isAlbumA = typeA === 'album';
                    const isAlbumB = typeB === 'album';

                    if (isAlbumA && !isAlbumB) return -1;
                    if (!isAlbumA && isAlbumB) return 1;
                }

                if (isChronological) {
                    const cleanA = albumA.trim()
                        .replace(/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i, '').replace(/\s+(10|15|20|25|30|35|40|45|50)$/, '')
                        .replace(/\s*(?:[\(\[\-:\u2010-\u2015\u2212]\s*.*?(deluxe|expanded|anniversary|special|bonus|tour|definitive|complete|remaster|international|gold|platinum|diamond|scary hours|edition|version|commentary)\b.*|(?:\s+(deluxe|deluxe edition|scary hours edition|bonus tracks|extended version)\b.*))$/i, '')
                        .replace(/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i, '').replace(/\s+(10|15|20|25|30|35|40|45|50)$/, '')
                        .replace(/\s*\+$/, '');
                    const cleanB = albumB.trim()
                        .replace(/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i, '').replace(/\s+(10|15|20|25|30|35|40|45|50)$/, '')
                        .replace(/\s*(?:[\(\[\-:\u2010-\u2015\u2212]\s*.*?(deluxe|expanded|anniversary|special|bonus|tour|definitive|complete|remaster|international|gold|platinum|diamond|scary hours|edition|version|commentary)\b.*|(?:\s+(deluxe|deluxe edition|scary hours edition|bonus tracks|extended version)\b.*))$/i, '')
                        .replace(/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i, '').replace(/\s+(10|15|20|25|30|35|40|45|50)$/, '')
                        .replace(/\s*\+$/, '');
                    const baseA = getNormalizedTitle(cleanA);
                    const baseB = getNormalizedTitle(cleanB);

                    if (baseA && baseB && baseA === baseB) {
                        if (msA !== msB) return msA - msB;

                        const origDateA = a._originalReleaseDate || a.releaseDate;
                        const origDateB = b._originalReleaseDate || b.releaseDate;
                        const origMsA = origDateA ? new Date(origDateA).getTime() : Infinity;
                        const origMsB = origDateB ? new Date(origDateB).getTime() : Infinity;
                        if (origMsA !== origMsB) return origMsA - origMsB;

                        const isExpA = a.explicit || (a.track && a.track.explicit) ? 1 : 0;
                        const isExpB = b.explicit || (b.track && b.track.explicit) ? 1 : 0;
                        if (isExpB !== isExpA) return isExpB - isExpA;

                        const origAlbumA = a._originalAlbumName || a.albumName || "";
                        const origAlbumB = b._originalAlbumName || b.albumName || "";

                        const badRegex = /(commentary|instrumental|a cappella|acapella|karaoke)/i;
                        const isBadA = badRegex.test(origAlbumA) ? 1 : 0;
                        const isBadB = badRegex.test(origAlbumB) ? 1 : 0;
                        if (isBadA !== isBadB) return isBadA - isBadB;

                        if (origAlbumA.length !== origAlbumB.length) return origAlbumB.length - origAlbumA.length;

                        if (albumA.length !== albumB.length) return albumB.length - albumA.length;

                        if (popB !== popA) return popB - popA;
                    }

                    if (msA !== msB) return msA - msB;
                }
            } else {
                const likedRankA = getTrackLikedRank(a);
                const likedRankB = getTrackLikedRank(b);
                if (likedRankA !== likedRankB) return likedRankB - likedRankA;

                const effPopA = trackEffectivePop.get(a.uri) || 0;
                const effPopB = trackEffectivePop.get(b.uri) || 0;

                if (effPopA !== effPopB) {
                    return effPopB - effPopA;
                }

                const isExplicitA = a.explicit || (a.track && a.track.explicit) ? 1 : 0;
                const isExplicitB = b.explicit || (b.track && b.track.explicit) ? 1 : 0;
                if (isExplicitB !== isExplicitA) {
                    return isExplicitB - isExplicitA;
                }

                if (msA !== msB) {
                    return msA - msB;
                }

                if (albumA.length !== albumB.length) {
                    return albumA.length - albumB.length;
                }

                return (a.uri || "").localeCompare(b.uri || "");
            }
        }

        return compareDuplicateKeepers(a, b, sortType);
    });

    const BATCH_PROCESS_SIZE = 200;

    const trackCleanData = new Map();
    for (const track of sortedInputTracks) {
        const rawTitle = track.songTitle || track.name || "Unknown Title";
        const artist = track.allArtists || track.artistName || "";
        const tId = Spicetify.URI.isLocal(track.uri) ? null : track.uri.split(':')[2];
        const isrc = tId ? (cachedMetadata.get(tId)?.external_ids?.isrc || track.track?.external_ids?.isrc) : null;

        trackCleanData.set(track, {
            rawTitle,
            rawTitleLower: rawTitle.trim().toLowerCase(),
            cleanTitle: getCleanTitleLocal(rawTitle),
            normalizedTitle: getNormalizedTitle(rawTitle),
            tokens: getTokens(rawTitle),
            artistSet: new Set<ClientData>(normalizeAndSplitArtists(artist)),
            artist,
            duration: track.durationMs || track.durationMilis || (track.track && track.track.duration_ms) || 0,
            hasVersionKeyword: versionRegex.test(rawTitle),
            isrc
        });
    }

    for (let i = 0; i < sortedInputTracks.length; i++) {
        if (i % BATCH_PROCESS_SIZE === 0 && i > 0) {
            await fastYield();
            updateProgress(Math.floor((i / sortedInputTracks.length) * 100));
        }

        const candidateTrack = sortedInputTracks[i];

        if (Spicetify.URI.isLocal(candidateTrack.uri)) {
            finalUniqueTracks.push(candidateTrack);
            continue;
        }

        let isConsideredDuplicateOfAnExistingUnique = false;
        let matchedExistingTrack = null;

        const candData = trackCleanData.get(candidateTrack);
        const candidateDuration = candData.duration;
        const candidateArtist = candData.artist;
        const candTokens = candData.tokens;
        const candidateCleanTitle = candData.cleanTitle;
        const candidateArtistSet = candData.artistSet;

        const candidateHasValidPlayCount = candidateTrack.playCount !== "N/A" &&
                                          candidateTrack.playCount !== 0 &&
                                          candidateTrack.playCount !== null &&
                                          candidateTrack.playCount !== undefined;

        const potentialMatches = new Set<ClientData>();

        if (candTokens.length === 0) {
            for (let k = 0; k < fallbackBucket.length; k++) {
                potentialMatches.add(fallbackBucket[k]);
            }
        } else {
            for (let t = 0; t < candTokens.length; t++) {
                const token = candTokens[t];
                const bucket = wordBuckets.get(token);
                if (bucket) {
                    for (let k = 0; k < bucket.length; k++) {
                        potentialMatches.add(bucket[k]);
                    }
                }
            }
        }

        const potentialMatchesArray = [...potentialMatches];
        const MATCH_BATCH_SIZE = 2500;

        for (let m = 0; m < potentialMatchesArray.length; m++) {
            if (m > 0 && m % MATCH_BATCH_SIZE === 0) {
                await fastYield();
            }

            const existingUniqueTrack = potentialMatchesArray[m];
            const existingHasValidPlayCount = existingUniqueTrack.playCount !== "N/A" &&
                                              existingUniqueTrack.playCount !== 0 &&
                                              existingUniqueTrack.playCount !== null &&
                                              existingUniqueTrack.playCount !== undefined;

            const existData = trackCleanData.get(existingUniqueTrack);
            const existingDuration = existData.duration;
            const existingArtist = existData.artist;
            const existingArtistSet = existData.artistSet;

            let areDuplicatesByNewRules = false;

            let artistsOverlap = false;
            if (candidateArtist && existingArtist) {
                for (const artist of candidateArtistSet) {
                    if (existingArtistSet.has(artist)) {
                        artistsOverlap = true;
                        break;
                    }
                }
            }

            if (candidateHasValidPlayCount && existingHasValidPlayCount) {
                if (Number(candidateTrack.playCount) === Number(existingUniqueTrack.playCount)) {

                    if (!areDuplicatesByNewRules &&
                        candData.rawTitleLower === existData.rawTitleLower &&
                        artistsOverlap) {
                        areDuplicatesByNewRules = true;
                    }

                    if (!areDuplicatesByNewRules && artistsOverlap) {
                        const hasVersionKeyword = candData.hasVersionKeyword || existData.hasVersionKeyword;
                        if (hasVersionKeyword) {
                            const cleanExistingTitle = existData.cleanTitle;
                            if (candidateCleanTitle === cleanExistingTitle) {
                                areDuplicatesByNewRules = true;
                            }
                        }
                    }

                    if (!areDuplicatesByNewRules && artistsOverlap) {
                        const durationDiff = Math.abs(candidateDuration - existingDuration);
                        if (durationDiff <= 3500) {
                            const cTitle = candidateCleanTitle;
                            const eTitle = existData.cleanTitle;
                            const cBase = candData.rawTitleLower.split(/[-(\[\/]/)[0].trim();
                            const eBase = existData.rawTitleLower.split(/[-(\[\/]/)[0].trim();

                            if (cTitle === eTitle) {
                                areDuplicatesByNewRules = true;
                            } else if ((cTitle.includes(eTitle) && eTitle.length > 3) || (eTitle.includes(cTitle) && cTitle.length > 3)) {
                                areDuplicatesByNewRules = true;
                            } else if (cBase === eBase && cBase.length > 2) {
                                areDuplicatesByNewRules = true;
                            } else {
                                const getLev = (a, b) => {
                                    if (a === b) return 0;
                                    if (a.length === 0) return b.length;
                                    if (b.length === 0) return a.length;
                                    let v0 = new Array(b.length + 1);
                                    let v1 = new Array(b.length + 1);
                                    for (let i = 0; i <= b.length; i++) v0[i] = i;
                                    for (let i = 0; i < a.length; i++) {
                                        v1[0] = i + 1;
                                        for (let j = 0; j < b.length; j++) {
                                            const cost = a[i] === b[j] ? 0 : 1;
                                            v1[j + 1] = Math.min(v1[j] + 1, v0[j + 1] + 1, v0[j] + cost);
                                        }
                                        for (let j = 0; j <= b.length; j++) v0[j] = v1[j];
                                    }
                                    return v0[b.length];
                                };

                                if (getLev(cTitle, eTitle) <= 3 || (cBase.length > 3 && getLev(cBase, eBase) <= 1)) {
                                    areDuplicatesByNewRules = true;
                                }
                            }
                        }
                    }
                }
            } else {
                if (artistsOverlap) {
                    const durationDiff = Math.abs(candidateDuration - existingDuration);
                    if (durationDiff <= 3500) {
                        const nCand = candData.normalizedTitle;
                        const nExist = existData.normalizedTitle;
                        const cBase = candData.rawTitleLower.split(/[-(\[\/]/)[0].trim();
                        const eBase = existData.rawTitleLower.split(/[-(\[\/]/)[0].trim();

                        if (nCand === nExist) {
                            areDuplicatesByNewRules = true;
                        } else if (cBase === eBase && cBase.length > 2) {
                            areDuplicatesByNewRules = true;
                        }
                    }
                }
            }

            if (areDuplicatesByNewRules) {
                const cIsrc = candData.isrc;
                const eIsrc = existData.isrc;
                const isIsrcMatch = !!(cIsrc && eIsrc && cIsrc === eIsrc);

                if (shouldMarkAsDuplicate(candidateTrack, existingUniqueTrack, isIsrcMatch)) {
                    isConsideredDuplicateOfAnExistingUnique = true;
                    matchedExistingTrack = existingUniqueTrack;
                    break;
                }
            }
        }

        if (!isConsideredDuplicateOfAnExistingUnique && candData.isrc) {
            const isrcMatches = isrcBuckets.get(candData.isrc);
            if (isrcMatches && isrcMatches.length > 0) {
                for (const existingMatch of isrcMatches) {
                    const existDataForIsrc = trackCleanData.get(existingMatch);

                    const durationDiff = Math.abs(candData.duration - existDataForIsrc.duration);
                    if (durationDiff > 3500) {
                        continue;
                    }

                    const existingHasValidPlayCount = existingMatch.playCount !== "N/A" &&
                                                      existingMatch.playCount !== 0 &&
                                                      existingMatch.playCount !== null &&
                                                      existingMatch.playCount !== undefined;

                    if (candidateHasValidPlayCount && existingHasValidPlayCount) {
                        if (Number(candidateTrack.playCount) !== Number(existingMatch.playCount)) {
                            continue;
                        }
                    }

                    if (shouldMarkAsDuplicate(candidateTrack, existingMatch, true)) {
                        isConsideredDuplicateOfAnExistingUnique = true;
                        matchedExistingTrack = existingMatch;
                        break;
                    }
                }
            }
        }

        if (isConsideredDuplicateOfAnExistingUnique) {
            candidateTrack._keptTrack = matchedExistingTrack;
            finalRemovedTracks.push(candidateTrack);
        } else {
            finalUniqueTracks.push(candidateTrack);

            if (candData.isrc) {
                if (!isrcBuckets.has(candData.isrc)) {
                    isrcBuckets.set(candData.isrc, []);
                }
                isrcBuckets.get(candData.isrc).push(candidateTrack);
            }

            if (candTokens.length === 0) {
                fallbackBucket.push(candidateTrack);
            } else {
                for (let t = 0; t < candTokens.length; t++) {
                    const token = candTokens[t];
                    if (!wordBuckets.has(token)) {
                        wordBuckets.set(token, []);
                    }
                    wordBuckets.get(token).push(candidateTrack);
                }
            }
        }
    }

    if (isArtistPageContext) {
        const getTrackDnaName = (name) => {
            const lower = (name || "").toLowerCase().trim();
            let suffix = "";
            if (lower.includes("remix")) suffix += " remix";
            if (lower.includes("live")) suffix += " live";
            if (lower.includes("acoustic")) suffix += " acoustic";
            if (lower.includes("demo")) suffix += " demo";
            if (lower.includes("instrumental")) suffix += " instrumental";
            return lower.split(/[\(\[\-\/:\u2010-\u2015\u2212]/)[0].trim() + suffix;
        };

        const allSourceTracks = [...finalUniqueTracks, ...finalRemovedTracks];
        const albumGroups = new Map();

        for (let i = 0; i < allSourceTracks.length; i++) {
            const track = allSourceTracks[i];
            const albumName = track.albumName || track.track?.album?.name;
            const albumId = track.albumId || track.track?.album?.id;

            const fallbackName = (albumName || `UNKNOWN_ALBUM_${albumId}`).trim();
            if (!albumId && !albumName) continue;

            const clean1 = fallbackName.replace(/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i, '').replace(/\s+(10|15|20|25|30|35|40|45|50)$/, '');
            const clean2 = clean1.replace(/\s*(?:[\(\[\-:\u2010-\u2015\u2212]\s*.*?(deluxe|expanded|anniversary|special|bonus|tour|definitive|complete|remaster|international|gold|platinum|diamond|scary hours|edition|version|commentary)\b.*|(?:\s+(deluxe|deluxe edition|scary hours edition|bonus tracks|extended version)\b.*))$/i, '');
            const clean3 = clean2.replace(/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i, '').replace(/\s+(10|15|20|25|30|35|40|45|50)$/, '').replace(/\s*\+$/, '');
            const baseName = getNormalizedTitle(clean3);

            const exactEditionKey = albumId ? albumId : getNormalizedTitle(fallbackName);

            if (!albumGroups.has(exactEditionKey)) {
                albumGroups.set(exactEditionKey, {
                    rawName: albumName || "Unknown Album",
                    baseName: baseName,
                    realAlbumId: albumId,
                    dateMs: Infinity,
                    allTracks: [],
                    originalDate: null,
                    type: track.albumType || track.album_type || 'album'
                });
            }

            const group = albumGroups.get(exactEditionKey);
            group.allTracks.push(track);

            const trackDate = track.trueReleaseDate || track.releaseDate;
            const dateMs = trackDate ? new Date(trackDate).getTime() : Infinity;
            if (!isNaN(dateMs) && dateMs < group.dateMs) {
                group.dateMs = dateMs;
                group.originalDate = trackDate;
            }
        }

        let albums = Array.from(albumGroups.values());
        const clusters = [];

        albums.sort((a, b) => b.allTracks.length - a.allTracks.length);
        const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

        for (const album of albums) {
            let addedToCluster = false;
            const albumDna = new Set<ClientData>(album.allTracks.map(t => getTrackDnaName(t.songTitle || t.name)));

            for (const cluster of clusters) {
                let canMerge = false;

                const isExactNameMatch = (album.rawName.toLowerCase().trim() === cluster.rawName.toLowerCase().trim());
                const timeDiff = Math.abs(album.dateMs - cluster.dateMs);
                const isWithinOneYear = (album.dateMs !== Infinity && cluster.dateMs !== Infinity && timeDiff <= ONE_YEAR_MS);

                if (isExactNameMatch && isWithinOneYear) {
                    let sharedCount = 0;
                    for (const dna of albumDna) {
                        if (cluster.baseDna.has(dna)) sharedCount++;
                    }

                    const maxLen = Math.max(cluster.baseDna.size, album.allTracks.length);
                    const requiredShared = maxLen <= 2 ? maxLen : Math.max(2, Math.floor(maxLen * 0.6));

                    if (requiredShared > 0 && sharedCount >= requiredShared) {
                        canMerge = true;
                    }
                }

                if (canMerge) {
                    cluster.albums.push(album);
                    for (const dna of albumDna) cluster.dna.add(dna);
                    cluster.tracks.push(...album.allTracks);
                    addedToCluster = true;
                    break;
                }
            }

            if (!addedToCluster) {
                clusters.push({
                    rawName: album.rawName,
                    baseName: album.baseName,
                    dateMs: album.dateMs,
                    albums: [album],
                    baseDna: new Set<ClientData>(albumDna),
                    dna: new Set<ClientData>(albumDna),
                    tracks: [...album.allTracks]
                });
            }
        }

        const preferEarliest = sortType === 'releaseDate' || sortType === 'trueReleaseDate' || sortType === 'artistReleaseDate' || sortType === 'analyzeCurrentView';

        for (const cluster of clusters) {
            let masterAlbum = cluster.albums.reduce((prev, curr) => {
                const isInstAca = (name) => /(instrumental|a cappella|acapella)/i.test(name);
                const pBad = isInstAca(prev.rawName);
                const cBad = isInstAca(curr.rawName);
                if (!pBad && cBad) return prev;
                if (pBad && !cBad) return curr;

                if (prev.rawName.length !== curr.rawName.length) {
                    return prev.rawName.length < curr.rawName.length ? prev : curr;
                }

                if (preferEarliest && prev.dateMs !== curr.dateMs) {
                    return prev.dateMs < curr.dateMs ? prev : curr;
                }

                return curr.allTracks.length > prev.allTracks.length ? curr : prev;
            }, cluster.albums[0]);

            let absoluteEarliestDateMs = Infinity;
            let absoluteEarliestDate = null;
            for (const a of cluster.albums) {
                if (a.dateMs < absoluteEarliestDateMs) {
                    absoluteEarliestDateMs = a.dateMs;
                    absoluteEarliestDate = a.originalDate;
                }
            }

            for (const t of cluster.tracks) {
                t._originalAlbumName = t._originalAlbumName || t.albumName || t.track?.album?.name || t.trueAlbumName || "";
                t._originalReleaseDate = t._originalReleaseDate || t.releaseDate || t.trueReleaseDate;

                t._unifiedAlbumName = masterAlbum.rawName;
                t.albumName = masterAlbum.rawName;
                t.trueAlbumName = masterAlbum.rawName;
                t.albumId = masterAlbum.realAlbumId;
                t.trueAlbumId = masterAlbum.realAlbumId;

                t.albumType = masterAlbum.type;
                t.album_type = masterAlbum.type;
                if (t.track && t.track.album) t.track.album.album_type = masterAlbum.type;

                if (absoluteEarliestDate) {
                    t._unifiedReleaseDate = absoluteEarliestDate;
                    t.releaseDate = absoluteEarliestDate;
                    t.trueReleaseDate = absoluteEarliestDate;
                }
                if (t.album) {
                    t.album.name = masterAlbum.rawName;
                    t.album.id = masterAlbum.realAlbumId;
                }
                if (t.track && t.track.album) {
                    t.track.album.name = masterAlbum.rawName;
                    t.track.album.id = masterAlbum.realAlbumId;
                }
            }
        }

        const uniqueUnified = [];
        for (let i = 0; i < finalUniqueTracks.length; i++) {
            const track = finalUniqueTracks[i];
            const albumKey = track._unifiedAlbumName || track.trueAlbumName || track.albumName || track.track?.album?.name || "";
            const normTitle = getNormalizedTitle(track.songTitle || track.name || "");

            let isDup = false;
            for (let j = 0; j < uniqueUnified.length; j++) {
                const existing = uniqueUnified[j];
                const existingAlbumKey = existing._unifiedAlbumName || existing.trueAlbumName || existing.albumName || existing.track?.album?.name || "";

                if (albumKey.toLowerCase() === existingAlbumKey.toLowerCase() && normTitle === getNormalizedTitle(existing.songTitle || existing.name || "")) {
                    if (Math.abs(track.durationMs - existing.durationMs) <= 2500) {
                        isDup = true;
                        track._keptTrack = existing;
                        break;
                    }
                }
            }

            if (isDup) {
                if (!finalRemovedTracks.includes(track)) {
                    finalRemovedTracks.push(track);
                }
            } else {
                uniqueUnified.push(track);
            }
        }

        finalUniqueTracks.length = 0;
        finalUniqueTracks.push(...uniqueUnified);
    }

    const seenUris = new Set<ClientData>();
    const cleanedUniqueTracks = [];
    for (const track of finalUniqueTracks) {
        if (!seenUris.has(track.uri)) {
            seenUris.add(track.uri);
            cleanedUniqueTracks.push(track);
        } else {
            if (!finalRemovedTracks.includes(track)) {
                finalRemovedTracks.push(track);
            }
        }
    }

    return { unique: cleanedUniqueTracks, removed: finalRemovedTracks };
  }


  function resetButtons() {
    setButtonProcessing(false);
    mainButton.innerText = "BoxsMix";
    mainButton.appendChild(svgElement);
    applyCurrentThemeColors();
    mainButton.style.filter = "brightness(1)";
  }

  function formatAudioAttributesV2(bpm, keyStr, majorMinor, camelotVal, danceability = null, energy = null) {
    const keyStringToInt = {
      "C": 0, "C#": 1, "Db": 1, "DB": 1,
      "D": 2, "D#": 3, "Eb": 3, "EB": 3,
      "E": 4,
      "F": 5, "F#": 6, "Gb": 6, "GB": 6,
      "G": 7, "G#": 8, "Ab": 8, "AB": 8,
      "A": 9, "A#": 10, "Bb": 10, "BB": 10,
      "B": 11
    };
    const pitchClasses = ["C", "C♯/D♭", "D", "D♯/E♭", "E", "F", "F♯/G♭", "G", "G♯/A♭", "A", "A♯/B♭", "B"];

    let keyRaw = -1;
    let mode = -1;
    if (typeof keyStr === 'string' && keyStr.length > 0) {
      const kIdx = parseInt(keyStr, 10);
      if (!isNaN(kIdx) && String(kIdx) === keyStr && kIdx >= 0 && kIdx <= 11) {
        keyRaw = kIdx;
      } else {
        const upperKey = keyStr.toUpperCase();
        if (keyStringToInt[keyStr] !== undefined) keyRaw = keyStringToInt[keyStr];
        else if (keyStringToInt[upperKey] !== undefined) keyRaw = keyStringToInt[upperKey];
      }
    }
    if (majorMinor !== undefined && majorMinor !== null) {
      mode = majorMinor === 2 ? 1 : 0;
    }

    let keyString = "Undefined";
    if (keyRaw !== -1) {
      keyString = pitchClasses[keyRaw];
      if (mode === 0) keyString += "m";
    }

    return {
      tempo: bpm ? Math.round(bpm) : null,
      key_raw: keyRaw,
      mode,
      key: keyString,
      camelot: camelotVal || null,
      energy: (energy !== null && energy !== undefined) ? Math.round(100 * energy) : null,
      danceability: (danceability !== null && danceability !== undefined) ? Math.round(100 * danceability) : null,
      valence: null, acousticness: null,
      instrumentalness: null, speechiness: null,
      liveness: null, loudness: null
    };
  }

  function parseAudioAttributesV2Buffer(rawBytes, allowPartial = false) {
    const bytes = toUint8Array(rawBytes);
    const len = bytes.byteLength;
    const view = new DataView(bytes.buffer, bytes.byteOffset, len);
    let pos = 0;

    const readVarint = (limit = len) => {
      let val = 0n, shift = 0n;
      while (pos < limit) {
        const b = bytes[pos++];
        val |= BigInt(b & 0x7f) << shift;
        if (!(b & 0x80)) return val;
        shift += 7n;
        if (shift > 63n) return null;
      }
      return null;
    };
    const skipWire = (wire, limit = len) => {
      if (wire === 0) return readVarint(limit) !== null;
      if (wire === 1) { if (pos + 8 > limit) return false; pos += 8; return true; }
      if (wire === 2) {
        const lBig = readVarint(limit);
        if (lBig === null) return false;
        const l = Number(lBig);
        if (!Number.isFinite(l) || l < 0 || pos + l > limit) return false;
        pos += l;
        return true;
      }
      if (wire === 5) { if (pos + 4 > limit) return false; pos += 4; return true; }
      return false;
    };

    let bpm = null, keyStr = null, majorMinor = undefined, camelotVal = null, danceability = null, energy = null;
    try {
      while (pos < len) {
        const tagBig = readVarint(len);
        if (!tagBig) break;
        const tag = Number(tagBig);
        const field = tag >>> 3;
        const wire = tag & 7;

        if (field === 1 && wire === 1 && pos + 8 <= len) {
          bpm = view.getFloat64(pos, true);
          pos += 8;
        } else if (field === 2 && wire === 2) {
          const kLen = Number(readVarint(len));
          if (!Number.isFinite(kLen) || kLen < 0 || pos + kLen > len) break;
          const keyEnd = pos + kLen;
          while (pos < keyEnd) {
            const kTagBig = readVarint(keyEnd);
            if (!kTagBig) break;
            const kTag = Number(kTagBig);
            const kField = kTag >>> 3;
            const kWire = kTag & 7;
            if (kField === 1 && kWire === 2) {
              const sLen = Number(readVarint(keyEnd));
              if (!Number.isFinite(sLen) || sLen < 0 || pos + sLen > keyEnd) break;
              keyStr = protoTextDecoder.decode(bytes.subarray(pos, pos + sLen));
              pos += sLen;
            } else if (kField === 2 && kWire === 0) {
              const mmBig = readVarint(keyEnd);
              if (mmBig === null) break;
              majorMinor = Number(mmBig);
            } else if (kField === 3 && kWire === 2) {
              const cLen = Number(readVarint(keyEnd));
              if (!Number.isFinite(cLen) || cLen < 0 || pos + cLen > keyEnd) break;
              const camEnd = pos + cLen;
              while (pos < camEnd) {
                const cTagBig = readVarint(camEnd);
                if (!cTagBig) break;
                const cTag = Number(cTagBig);
                const cField = cTag >>> 3;
                const cWire = cTag & 7;
                if (cField === 1 && cWire === 2) {
                  const csLen = Number(readVarint(camEnd));
                  if (!Number.isFinite(csLen) || csLen < 0 || pos + csLen > camEnd) break;
                  camelotVal = protoTextDecoder.decode(bytes.subarray(pos, pos + csLen));
                  pos += csLen;
                } else if (!skipWire(cWire, camEnd)) {
                  break;
                }
              }
              pos = camEnd;
            } else if (!skipWire(kWire, keyEnd)) {
              break;
            }
          }
          pos = keyEnd;
        } else if (field === 3 && wire === 1 && pos + 8 <= len) {
          danceability = view.getFloat64(pos, true);
          pos += 8;
        } else if (field === 4 && wire === 1 && pos + 8 <= len) {
          energy = view.getFloat64(pos, true);
          pos += 8;
        } else if (!skipWire(wire, len)) {
          break;
        }
      }
    } catch {}

    if (!allowPartial && bpm === null && keyStr === null && camelotVal === null) return null;
    return formatAudioAttributesV2(bpm, keyStr, majorMinor, camelotVal, danceability, energy);
  }

  async function fetchInternalAudioFeaturesBatch(trackIds) {
    if (!trackIds || trackIds.length === 0) return {};

    const uniqueIds = [...new Set<ClientData>(trackIds.filter(Boolean))];
    const results = {};
    const missingIds = [];

    const client = getMetadataClient();
    if (client) {
        const ESP_BATCH_SIZE = 500;
        for (let i = 0; i < uniqueIds.length; i += ESP_BATCH_SIZE) {
            const batchIds = uniqueIds.slice(i, i + ESP_BATCH_SIZE);
            const resolved = new Set<ClientData>();
            try {
                const response = await fetchMetadataWithTimeout(client, {
                    extensionQuery: [{ extensionKind: 222, entityUri: batchIds.map(id => `spotify:track:${id}`) }]
                });
                const ext = response?.extension?.find(e => e.extensionKind === 222) || response?.extension?.[0];
                if (ext?.entityExtension) {
                    for (const item of ext.entityExtension) {
                        const status = item?.header?.statusCode;
                        if ((status !== undefined && status !== 200) || item?.header?.isEmpty || !item?.extensionData?.value || !item?.entityUri) continue;
                        const parsed = parseAudioAttributesV2Buffer(item.extensionData.value);
                        if (parsed) {
                            const tid = item.entityUri.split(':')[2];
                            results[tid] = parsed;
                            resolved.add(tid);
                        }
                    }
                }
            } catch (e) {
                console.warn("[BoxsMix] Esperanto extKind 222 audio attributes batch failed, falling back to HTTP", e);
            }
            for (const id of batchIds) {
                if (!resolved.has(id)) missingIds.push(id);
            }
        }
    } else {
        missingIds.push(...uniqueIds);
    }

    if (missingIds.length === 0) return results;

    try {
        const { ProductStateAPI, PlatformData } = Spicetify.Platform;
        const productState = await ProductStateAPI.getValues();
        const country = productState.country || "US";
        const catalogue = productState.catalogue || "premium";

        const taskId = new Uint8Array(16);
        crypto.getRandomValues(taskId);

        const BATCH_SIZE = 100;
        for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
            const batch = missingIds.slice(i, i + BATCH_SIZE);
            const buffer = encodeAudioFeaturesRequest(country, catalogue, taskId, batch);
            const res = await fetchWithSpotifyAuth(
                "https://spclient.wg.spotify.com/extended-metadata/v0/extended-metadata",
                {
                    method: "POST",
                    body: buffer,
                    headers: {
                        "Content-Type": "application/protobuf",
                        "Spotify-App-Version": Spicetify.Platform.version,
                        "App-Platform": PlatformData.app_platform
                    }
                },
                12000
            );
            if (!res || !res.ok) continue;

            const tracks = decodeAudioFeaturesResponse(new Uint8Array(await res.arrayBuffer()));
            for (const { trackUri, attributes } of tracks) {
                const trackId = trackUri.split(":")[2];
                if (trackId) results[trackId] = parseAudioAttributesV2Buffer(attributes, true);
            }
        }
        return results;
    } catch (e) {
        console.error("Internal Audio Features fetch failed:", e);
        return results;
    }
  }

  async function getBatchTrackStats(trackIds, updateProgress: (progress: number) => void = () => {}, isCancelled = () => false) {
    if (trackIds.length === 0) return {};

    const cacheKeys = trackIds.map(getAudioStatsCacheKey);
    const cachedDataMap = await idb.getMany('aiData', cacheKeys);
    if (isCancelled()) return {};

    const results = {};
    const missingIds = [];
    const now = Date.now();

    trackIds.forEach((id, index) => {
        const key = cacheKeys[index];
        const cached = cachedDataMap.get(key);
        const stats = cached ? (cached.stats || cached) : null;

        const hasFull = stats && !stats._partialFallback && stats.energy !== undefined && stats.energy !== null && stats.key_raw !== undefined && stats.key_raw !== -1;
        const hasRecentPartial = stats && stats._partialFallback && stats.key_raw !== undefined && stats.key_raw !== -1 && stats.tempo && (now - (stats._partialTs || 0) < CACHE_EXPIRE_METADATA);

        if (hasFull || hasRecentPartial) {
            setExtraColMem('audioStats', id, stats);
            results[id] = stats;
        } else {
            missingIds.push(id);
        }
    });

    if (missingIds.length === 0) {
        if (updateProgress) updateProgress(100);
        return results;
    }

    const pitchClasses = ["C", "C♯/D♭", "D", "D♯/E♭", "E", "F", "F♯/G♭", "G", "G♯/A♭", "A", "A♯/B♭", "B"];
    const BATCH_SIZE = 250;
    let tracksProcessed = 0;

    for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
        if (isCancelled()) break;
        const batchIds = missingIds.slice(i, i + BATCH_SIZE);

        const batchPromises = batchIds.map(async (id) => {
            if (isCancelled()) return { id, features: null, success: false };
            try {
                const url = `https://spclient.wg.spotify.com/audio-attributes/v1/audio-features/${id}`;
                const res = await fetchWithSpotifyAuth(url, {}, 10000);
                if (!res || !res.ok) return { id, features: null, success: false };
                const features = await res.json();
                if (features && features.id) {
                    return { id, features, success: true };
                }
            } catch {}
            return { id, features: null, success: false };
        });

        const batchResults = await Promise.all(batchPromises);
        const idsNeedingInternal = [];
        const entriesToSave = [];

        for (const res of batchResults) {
            if (res.success && res.features) {
                const features = res.features;
                const stats = {
                    danceability: (features.danceability !== null && features.danceability !== undefined) ? Math.round(100 * features.danceability) : null,
                    energy: (features.energy !== null && features.energy !== undefined) ? Math.round(100 * features.energy) : null,
                    key_raw: features.key ?? -1,
                    mode: features.mode ?? -1,
                    key: (features.key === -1 || features.key === undefined) ? "Undefined" : pitchClasses[features.key],
                    loudness: features.loudness ?? null,
                    speechiness: (features.speechiness !== null && features.speechiness !== undefined) ? Math.round(100 * features.speechiness) : null,
                    acousticness: (features.acousticness !== null && features.acousticness !== undefined) ? Math.round(100 * features.acousticness) : null,
                    instrumentalness: (features.instrumentalness !== null && features.instrumentalness !== undefined) ? Math.round(100 * features.instrumentalness) : null,
                    liveness: (features.liveness !== null && features.liveness !== undefined) ? Math.round(100 * features.liveness) : null,
                    valence: (features.valence !== null && features.valence !== undefined) ? Math.round(100 * features.valence) : null,
                    tempo: features.tempo ? Math.round(features.tempo) : null,
                    popularity: null,
                    releaseDate: null
                };
                results[res.id] = stats;

                if (stats.key_raw === -1 || !stats.tempo) {
                    idsNeedingInternal.push(res.id);
                } else {
                    setExtraColMem('audioStats', res.id, stats);
                    entriesToSave.push({ key: getAudioStatsCacheKey(res.id), val: { stats } });
                }
            } else {
                idsNeedingInternal.push(res.id);
            }
        }

        if (idb.setMany && entriesToSave.length > 0) await idb.setMany('aiData', entriesToSave);
        if (isCancelled()) break;

        if (idsNeedingInternal.length > 0) {
            try {
                const internalData = await fetchInternalAudioFeaturesBatch(idsNeedingInternal);
                const internalEntriesToSave = [];
                const partialNow = Date.now();
                for (const id of idsNeedingInternal) {
                    if (internalData[id]) {
                        if (results[id]) {
                            if (internalData[id].key_raw !== -1) {
                                results[id].key_raw = internalData[id].key_raw;
                                results[id].mode = internalData[id].mode;
                                results[id].key = internalData[id].key;
                                results[id].camelot = internalData[id].camelot;
                            }
                            if (internalData[id].tempo) results[id].tempo = internalData[id].tempo;
                        } else {
                            results[id] = { ...internalData[id], _partialFallback: true, _partialTs: partialNow };
                        }
                        setExtraColMem('audioStats', id, results[id]);
                        internalEntriesToSave.push({ key: getAudioStatsCacheKey(id), val: { stats: results[id] } });
                    }
                }
                if (idb.setMany && internalEntriesToSave.length > 0) await idb.setMany('aiData', internalEntriesToSave);
            } catch (e) {
                console.warn("Secondary internal fetch failed for audio features", e);
            }
        }

        tracksProcessed += batchIds.length;
        if (updateProgress) updateProgress(Math.min(100, Math.floor((tracksProcessed / missingIds.length) * 100)));

        if (i + BATCH_SIZE < missingIds.length && !isCancelled()) {
            await wait(50);
        }
    }

    return results;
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

  const savedProfile = await idb.get('staticData', STORAGE_KEY_TASTE_PROFILE);
  if (savedProfile && savedProfile.version === TASTE_PROFILE_VERSION && (Date.now() - savedProfile.ts < TASTE_PROFILE_UPDATE_INTERVAL)) {
      cachedTasteProfile = savedProfile.data;
      cachedTasteProfileTimestamp = savedProfile.ts;
  }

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
