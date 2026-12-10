import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import type { createArtistDiscography } from '../artist-discography/controller.ts'
import type { ProgressCallback } from '../batch.ts'
import type { DynamicGenres } from '../dynamic-playlists/dependencies.ts'
import { wait } from '../effects.ts'
import type { GenreCatalog } from '../genre-tags/types.ts'
import { closeIconSmall2Svg, infoIconSvg, searchIconSvg } from '../icons.ts'
import type { PlaylistSources, TrackSorting } from '../playlist-actions/dependencies.ts'
import type { createLocalTrackActions } from '../playlist-actions/local-tracks.ts'
import type { createPlaylistWrites } from '../playlist-actions/playlists.ts'
import type { createPlaylistQueue } from '../playlist-actions/queue.ts'
import type { getSortTypeInfo as sortTypeInfo } from '../playlist-actions/sort-types.ts'
import type { Notify, SetProgress } from '../playlist-actions/types.ts'
import { STORAGE_KEY_GENRE_FILTER_SORT, STORAGE_KEY_GENRE_FILTER_SOURCES } from '../settings-backup/preferences.ts'
import type { LibraryPreferences } from '../settings-backup/preferences.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'
import type { createLibraryDialogs } from '../ui/dialogs.ts'
import type { createGenreFilterSettings } from './settings.ts'

type Catalog = GenreCatalog & { _normalizedSet?: Set<string> }
type TrackEnrichment = (tracks: Array<ClientData>, progress?: ProgressCallback) => Promise<Array<ClientData>>

type GenreFilterDependencies = {
  Spicetify: BoxsmixHost
  sources: Omit<PlaylistSources, 'uri' | 'getTracksFromFolder'>
  artistDiscography: Pick<ReturnType<typeof createArtistDiscography>, 'getTracks' | 'prepareTracks'>
  convertLocalTracksToSpotify: ReturnType<typeof createLocalTrackActions>['convertLocalTracksToSpotify']
  storage: Pick<SettingsStorage, 'getItem' | 'setItem'>
  preferences: LibraryPreferences
  settings: ReturnType<typeof createGenreFilterSettings>
  genres: Pick<DynamicGenres, 'fetchAllTrackGenres' | 'filterTracksByGenres' | 'buildGenreFilterTrackMap' | 'getGenreMapping'> & {
    getCachedGenreMapping: () => Catalog | null
    getNormalizedGenreKey: (genre: string) => string
    getSubgenreParentLabel: (genre: string) => string
    buildGenreSearchMatchSet: (term: string, groupGenres: boolean) => ReadonlySet<string>
    isWhitelistedGenre: (genre: string, catalog: Catalog) => boolean
    normalizeGenre: (genre: string) => string
    normalizeGenreTags: (genre: string, catalog: Catalog) => ReadonlyArray<string>
    translateGenreSelectionForGrouping: (selection: Array<string>, genres: Array<ClientData>, group: boolean, filterNoise: boolean, catalog: Catalog) => Array<string>
    VARIANT_TO_MAIN_COUNTRY_MAP: Record<string, ClientData>
    VARIANT_TO_MAIN_GENRE_MAP: Record<string, ClientData>
  }
  metadata: {
    enrichTracksWithPlayCounts: TrackEnrichment
    fetchPopularityForMultipleTracks: TrackEnrichment
    enrichTracksWithArtistMonthlyListeners: TrackEnrichment
    processTrueReleaseDatesConcurrently: TrackEnrichment
    getTrackDetailsWithReleaseDate: (track: ClientData) => Promise<ClientData>
    processReleaseDatesConcurrently: (tracks: Array<ClientData>, progress: ProgressCallback, fetch: (track: ClientData) => Promise<ClientData>) => Promise<Array<ClientData>>
    fetchCleanSourceNameAndArtist: (uri: string) => Promise<{ sourceName: string; artistName: string }>
  }
  sorting: Pick<TrackSorting, 'deduplicateTracks'> & {
    applyStandardSort: (tracks: Array<ClientData>, sortType: string, ascending?: boolean) => Array<ClientData>
    getSortTypeInfo: (sortType: string) => ReturnType<typeof sortTypeInfo>
  }
  playlists: Pick<ReturnType<typeof createPlaylistWrites>, 'addPlaylistToLibrary' | 'addTracksToPlaylist' | 'createPlaylist' | 'replacePlaylistTracks' | 'navigateToPlaylist'>
  setQueueFromTracks: ReturnType<typeof createPlaylistQueue>
  ui: Pick<ReturnType<typeof createLibraryDialogs>, 'showConfirmationModal' | 'preventDragCloseModal'> & {
    escapeHtml: (value: unknown, fallback?: string) => string
    resetButtons: () => void
    saveSettings: () => void
    selectAllIconSvg: string
    setButtonProcessing: (processing: boolean) => void
    settingsIconSvg: string
    showNotification: Notify
    setProgress: SetProgress
    startProcessing: (label?: string) => void
  }
}

export function createGenreFilter({
  Spicetify, sources, artistDiscography, convertLocalTracksToSpotify,
  storage: localStorage, preferences, settings, genres, metadata, sorting, playlists, setQueueFromTracks, ui,
}: GenreFilterDependencies) {
  const { URI } = Spicetify;
  const {
    getCurrentUri, getPlaylistTracks, getLikedSongs, getLocalFilesTracks, getAlbumTracks, isLikedSongsPage, isLocalFilesPage,
  } = sources;
  const { getGenreFilterSources, showGenreFilterSettingsModal } = settings;
  const {
    getCachedGenreMapping, getGenreMapping, getNormalizedGenreKey, getSubgenreParentLabel, buildGenreSearchMatchSet,
    isWhitelistedGenre, normalizeGenre, normalizeGenreTags, translateGenreSelectionForGrouping,
    VARIANT_TO_MAIN_COUNTRY_MAP, VARIANT_TO_MAIN_GENRE_MAP, fetchAllTrackGenres, filterTracksByGenres, buildGenreFilterTrackMap,
  } = genres;
  const {
    enrichTracksWithPlayCounts, fetchPopularityForMultipleTracks, enrichTracksWithArtistMonthlyListeners,
    processTrueReleaseDatesConcurrently, getTrackDetailsWithReleaseDate, processReleaseDatesConcurrently, fetchCleanSourceNameAndArtist,
  } = metadata;
  const { deduplicateTracks, applyStandardSort, getSortTypeInfo } = sorting;
  const { addPlaylistToLibrary, addTracksToPlaylist, createPlaylist, replacePlaylistTracks, navigateToPlaylist } = playlists;
  const {
    showConfirmationModal, preventDragCloseModal, escapeHtml, resetButtons, saveSettings,
    selectAllIconSvg, setButtonProcessing, settingsIconSvg, showNotification, setProgress, startProcessing,
  } = ui;

  async function handleGenreFilter() {
    startProcessing();

    try {
        const currentUri = getCurrentUri();
        if (!currentUri) {
            resetButtons();
            showNotification("Please select a playlist first");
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
            throw new Error("Invalid URI type");
        }

        if (!tracks || tracks.length === 0) {
            throw new Error("No tracks found");
        }

        if (isArtistPage) {
            tracks = await artistDiscography.prepareTracks(tracks);
        }

        const { convertedTracks, unconvertedCount } = await convertLocalTracksToSpotify(
            tracks,
            setProgress,
            'strict_remove'
        );

        if (unconvertedCount > 0) {
            const plural = unconvertedCount === 1 ? "track" : "tracks";
            showNotification(`${unconvertedCount} local ${plural} not found on Spotify and were skipped.`, 'warning');
        }

        if (!convertedTracks || convertedTracks.length === 0) {
            throw new Error("No tracks found");
        }
        tracks = convertedTracks;

        const openModal = async () => {
            const gfSources = getGenreFilterSources();
            const { trackGenreMap, rawTrackGenres } = await fetchAllTrackGenres(
                tracks,
                null,
                null,
                gfSources
            );
            const modalPromise = showGenreFilterModal(tracks, trackGenreMap, rawTrackGenres, currentUri);
            setTimeout(() => resetButtons(), 100);
            await modalPromise;
        };

        await openModal();
    } catch (error) {
        console.error("Error during genre filtering:", error);
        showNotification(
            "An error occurred during the genre filtering process."
        );
        resetButtons();
    }
  }

  async function showGenreFilterModal(tracks, initialTrackGenreMap, rawGenreData, sourceUri) {
    const abortController = new AbortController();
    let gfSources = getGenreFilterSources();
    let activeTitleSources = { ...gfSources };
    const originallyFetchedSources = { ...gfSources };

    const getDynamicGenreSourcesHtml = (activeSources, fetchedSources) => {
        const groups = [
            { label: "Spotify (Track)", keys: ["spotify_track"] },
            { label: "Spotify (Artist)", keys: ["spotify_artist"] },
            { label: "Deezer (Album)", keys: ["deezer"] },
            { label: "EveryNoise (Artist)", keys: ["everynoise_artist"] }
        ];

        const activePills = [];

        groups.forEach(group => {
            const activeKeys = group.keys.filter(k => activeSources[k]);
            if (activeKeys.length > 0) {
                const hasPending = activeKeys.some(k => !fetchedSources[k]);
                if (hasPending) {
                    activePills.push(`<span title="Source enabled but not fetched. Re-run filter to apply." style="background: rgba(233, 20, 41, 0.15); border: 1px solid rgba(233, 20, 41, 0.4); color: #ffbaba; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 500; cursor: help;">${group.label}</span>`);
                } else {
                    activePills.push(`<span style="background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.05); color: #fff; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 500;">${group.label}</span>`);
                }
            }
        });

        if (activePills.length === 0) return `<span style="color: #b3b3b3; font-size: 11px;">None</span>`;
        return activePills.join('');
    };

    const genrePlaylistsCache = getCachedGenreMapping() ?? await getGenreMapping();
    if (genrePlaylistsCache && !genrePlaylistsCache._normalizedSet) {
        genrePlaylistsCache._normalizedSet = new Set<ClientData>(genrePlaylistsCache.map(p => normalizeGenre(p.genre)));
    }

    let trackGenreMap = new Map() as Map<string, ClientData> & { _nameSetsMap?: Map<string, Set<string>>; _ungroupedNameSetsMap?: Map<string, Set<string>> };
    let allGenres = new Set<ClientData>();
    let genreCounts = new Map();
    let masterSortedGenres = [];
    let ungroupedAllGenres = new Set<ClientData>();
    let ungroupedGenreCounts = new Map();
    let masterUngroupedSubgenres = [];
    let groupGenres = preferences.groupSimilarGenres;
    let filterNoise = preferences.filterNoiseGenres;

    const uriToArtistMap = new Map();
    const playlistArtistNames = new Set<ClientData>();
    tracks.forEach(t => {
        const name = (t.artistName || t.artists?.[0]?.name || "").toLowerCase();
        if (name) {
            playlistArtistNames.add(name);
            uriToArtistMap.set(t.uri, name);
        }
    });
    const totalUniqueArtistsInPlaylist = playlistArtistNames.size;
    const isMappedGenreCache = new Map();

    const checkIsGenreMapped = (genreName) => {
        if (isMappedGenreCache.has(genreName)) return isMappedGenreCache.get(genreName);
        const normalizedKey = getNormalizedGenreKey(genreName);
        const isMapped = !!VARIANT_TO_MAIN_GENRE_MAP[normalizedKey] ||
                         !!VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey] ||
                         isWhitelistedGenre(genreName, genrePlaylistsCache) ||
                         normalizeGenreTags(genreName, genrePlaylistsCache).length > 0;
        isMappedGenreCache.set(genreName, isMapped);
        return isMapped;
    };

    const refreshGenreStatsAndOrder = () => {
        allGenres.clear();
        genreCounts.clear();
        const nameSetsMap = new Map();
        const genreDetails = new Map();

        trackGenreMap.forEach((genres, trackUri) => {
            const trackArtist = uriToArtistMap.get(trackUri) || "";
            const nameSet = new Set<ClientData>();

            for (let i = 0; i < genres.length; i++) {
                const g = genres[i];
                const genreName = g.name;
                let details = genreDetails.get(genreName);
                if (!details) {
                    details = {
                        name: genreName,
                        isTrusted: false,
                        count: 0,
                        artists: new Set<ClientData>(),
                        isMapped: checkIsGenreMapped(genreName),
                        isSelfTitle: false
                    };
                    genreDetails.set(genreName, details);
                }

                if (g.source === 'spotify' || g.source === 'spotify_track' || g.source === 'everynoise' || g.source === 'deezer' || g.source === 'apple_music') {
                    details.isTrusted = true;
                }
                if (trackArtist) {
                    details.artists.add(trackArtist);
                    if (genreName.toLowerCase() === trackArtist) details.isSelfTitle = true;
                }

                if (!nameSet.has(genreName)) {
                    nameSet.add(genreName);
                    allGenres.add(genreName);
                    details.count++;
                    genreCounts.set(genreName, details.count);
                }
            }

            nameSetsMap.set(trackUri, nameSet);
        });

        trackGenreMap._nameSetsMap = nameSetsMap;

        const getTier = (details) => {
            if (filterNoise) return 1;
            if (details.isTrusted || details.isMapped) return 1;
            if (details.isSelfTitle || details.name.length < 2) return 2;
            if (details.artists.size >= 3) return 1;
            if (details.count >= 15 && details.artists.size >= 2) return 1;
            if (totalUniqueArtistsInPlaylist < 3) {
                const threshold = Math.min(4, Math.max(2, Math.ceil(tracks.length * 0.05)));
                if (details.count >= threshold) return 1;
            }
            return 2;
        };

        masterSortedGenres = Array.from(allGenres).sort((a, b) => {
            const detailsA = genreDetails.get(a);
            const detailsB = genreDetails.get(b);
            const tierA = getTier(detailsA);
            const tierB = getTier(detailsB);
            if (tierA !== tierB) return tierA - tierB;
            if (detailsB.count !== detailsA.count) return detailsB.count - detailsA.count;
            if (detailsA.isTrusted !== detailsB.isTrusted) return detailsA.isTrusted ? -1 : 1;
            return a.localeCompare(b);
        });

        ungroupedAllGenres.clear();
        ungroupedGenreCounts.clear();
        if (groupGenres && trackGenreMap._ungroupedNameSetsMap) {
            trackGenreMap._ungroupedNameSetsMap.forEach((uSet) => {
                uSet.forEach(gName => {
                    if (!allGenres.has(gName)) {
                        ungroupedAllGenres.add(gName);
                        ungroupedGenreCounts.set(gName, (ungroupedGenreCounts.get(gName) || 0) + 1);
                    }
                });
            });
            masterUngroupedSubgenres = Array.from(ungroupedAllGenres).sort((a, b) => {
                const diff = (ungroupedGenreCounts.get(b) || 0) - (ungroupedGenreCounts.get(a) || 0);
                return diff !== 0 ? diff : a.localeCompare(b);
            });
        } else {
            masterUngroupedSubgenres = [];
        }
    };

    const rebuildGenreMap = (updateDomStat = true) => {
        trackGenreMap = buildGenreFilterTrackMap(tracks, rawGenreData, gfSources, groupGenres, filterNoise, genrePlaylistsCache);
        refreshGenreStatsAndOrder();

        if (updateDomStat && typeof totalTracksStat !== "undefined" && totalTracksStat) {
            let tracksWithGenresCount = 0;
            trackGenreMap.forEach(genres => {
                if (genres.length > 0) tracksWithGenresCount++;
            });
            totalTracksStat.innerHTML = `
                <span class="tooltip-container" style="cursor: help;">
                    Total tracks: ${tracksWithGenresCount} (${tracks.length})
                    <span class="custom-tooltip" style="text-align: center; white-space: nowrap; font-weight: normal; z-index: 10000;">
                        Tracks with genres: ${tracksWithGenresCount}<br>Total tracks: ${tracks.length}
                    </span>
                </span>
            `;
        }
    };

    rebuildGenreMap(false);

    let canModifyCurrentPlaylist = false;
    if (URI.isPlaylistV1OrV2(sourceUri)) {
        try {
            const meta = await Spicetify.Platform.PlaylistAPI.getMetadata(sourceUri);
            const user = await Spicetify.Platform.UserAPI.getUser();
            if (meta.owner && (meta.owner.username === user.username || meta.owner.uri.includes(user.username))) {
                canModifyCurrentPlaylist = true;
            }
        } catch (e) {}
    }

    const existingModal = document.getElementById('genre-filter-modal-overlay');
    if (existingModal) {
        existingModal._cleanup?.();
        existingModal.remove();
    }

    const overlay = document.createElement("div");
    overlay.id = "genre-filter-modal-overlay";
    overlay.className = "boxsmix-font-scope";
    overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7);
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        z-index: 2002; display: flex; justify-content: center; align-items: center;
        opacity: 0; transition: opacity 0.2s ease;
    `;

    let genreResizeObserver = null;
    let searchRaf = null;
    let isClosing = false;
    const cleanup = () => {
        abortController.abort();
        if (genreResizeObserver) {
            genreResizeObserver.disconnect();
            genreResizeObserver = null;
        }
        if (searchRaf) {
            cancelAnimationFrame(searchRaf);
            searchRaf = null;
        }
    };
    overlay._cleanup = cleanup;

    const closeModal = () => {
        if (isClosing) return;
        isClosing = true;
        cleanup();
        overlay.style.pointerEvents = "none";
        overlay.style.opacity = "0";
        setTimeout(() => overlay.remove(), 200);
    };
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            if (document.getElementById("boxsmix-confirmation-overlay") || document.getElementById("boxsmix-simple-input-overlay") || document.querySelector(".boxsmix-simple-input-modal")) return;
            e.preventDefault();
            e.stopPropagation();
            closeModal();
        }
    }, { capture: true, signal: abortController.signal });
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            e.preventDefault();
            e.stopPropagation();
        }
    });

    const modalContainer = document.createElement("div");
    modalContainer.className = "genre-filter-modal boxsmix-modal-container boxsmix-font-scope";
    modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        width: min(620px, 92vw) !important;
        max-width: 620px !important;
        min-width: min(320px, 92vw) !important;
        height: min(780px, 85vh) !important;
        max-height: 85vh !important;
        flex-shrink: 0 !important;
        display: flex;
        flex-direction: column;
        border-radius: 30px;
        overflow: hidden;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 2px solid #282828;
        box-shadow: 0 16px 48px rgba(0,0,0,0.5);
    `;
    const shadowRoot = modalContainer.attachShadow({ mode: 'open' });
    modalContainer.querySelector = (sel) => shadowRoot.querySelector(sel);
    modalContainer.querySelectorAll = (sel) => shadowRoot.querySelectorAll(sel);

    shadowRoot.innerHTML = `
    <style>
      :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; height: 100%; }
      *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
      h1 { margin: 0; line-height: normal; }
      .sp-gf-header { padding: 32px 32px 19px 32px !important; display: flex; justify-content: space-between; align-items: center; flex-shrink: 0; }
      .sp-gf-body { overflow-y: auto; overflow-x: hidden; padding: 0 32px 32px 32px; display: flex; flex-direction: column; flex: 1; min-height: 0; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
      .genre-button { padding: 6px 7px 6px 16px; margin: 0; border-radius: 20px; border: none; cursor: pointer; background-color: #303030; color: white; font-weight: 500; font-size: 14px; display: flex; justify-content: space-between; align-items: center; gap: 8px; position: relative; overflow: hidden; z-index: 0; flex-shrink: 0; max-width: 100%; transition: background-color 0.2s ease, color 0.2s ease; }
      .genre-button > * { position: relative; z-index: 2; pointer-events: none; }
      .genre-button-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .genre-button::before { content: ""; position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 1; opacity: 0; transition: opacity 0.2s ease; pointer-events: none; }
      .genre-button.related { background-color: rgb(52 123 77 / 30%); border: none; color: white; }
      .genre-button.selected { border: none; color: #ffffff; }
      .genre-button.selected::before { background: linear-gradient(to right, rgb(30 215 96 / 35%), rgb(30 215 96 / 80%)); opacity: 1; }
      .genre-button.excluded { color: #ffffff; border: none; }
      .genre-button.excluded::before { background: linear-gradient(to right, rgb(169 33 33 / 45%), rgb(169 33 33 / 85%)); opacity: 1; }
      .genre-parent-tag { font-size: 11px; font-weight: 400; color: #9e9e9e; background: rgba(255, 255, 255, 0.07); padding: 1px 6px; border-radius: 8px; white-space: nowrap; flex-shrink: 0; }
      .genre-button.selected .genre-parent-tag, .genre-button.excluded .genre-parent-tag { color: rgba(255, 255, 255, 0.85); background: rgba(0, 0, 0, 0.22); }
      .genre-count-badge { background-color: #454545; color: #e0e0e0; padding: 1px 8px; border-radius: 12px; font-size: 13px; font-weight: 400; min-width: 22px; text-align: center; line-height: 1.5; flex-shrink: 0; transition: background-color 0.1s ease, color 0.1s ease; }
      .genre-button.selected .genre-count-badge { background-color: rgb(20, 109, 52); color: #ffffff; }
      .genre-button.excluded .genre-count-badge { background-color: rgb(91, 21, 21); color: #ffffff; }
      .genre-button.related .genre-count-badge { background-color: rgb(59, 78, 66); color: #ffffff; }
      .search-bar { width: 100%; padding-top: 10px; padding-right: 35px; padding-bottom: 10px; padding-left: 40px; border-radius: 12px; border: 1px solid #343434; background: #1e1e1e; color: white; outline: none !important; box-shadow: none !important; transition: border-color 0.15s ease; }
      .search-bar:focus, .search-bar:focus-visible { border-color: #555 !important; outline: none !important; box-shadow: none !important; }
      .search-bar-container { position: relative; flex: 1; display: flex; align-items: center; }
      .search-icon { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); pointer-events: none; color: #b3b3b3; }
      .clear-search-button { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); background: none; border: none; color: #b3b3b3; cursor: pointer; font-size: 24px; padding: 0 5px; line-height: 1; display: none; }
      .clear-search-button:hover { color: white; }
      .gf-active-pills-bar { display: flex; align-items: center; gap: 8px; width: 100%; max-width: 100%; min-width: 0; height: 38px; overflow: hidden; background: #1e1e1e; border: 1px solid #343434; border-radius: 10px; padding: 0 10px 0 0; flex-shrink: 0; margin-top: -4px; margin-bottom: -4px; box-sizing: border-box; }
      .gf-active-pills-scroll-wrap { position: relative; flex: 1 1 0%; min-width: 0; max-width: 100%; height: 100%; display: flex; align-items: center; overflow: hidden; }
      .gf-active-pills-scroll-wrap::before, .gf-active-pills-scroll-wrap::after { content: ""; position: absolute; top: 0; bottom: 5px; width: 28px; z-index: 5; pointer-events: none; opacity: 0; transition: opacity 0.2s ease; }
      .gf-active-pills-scroll-wrap::before { left: 0; background: linear-gradient(to right, #1e1e1e 0%, rgba(30, 30, 30, 0.85) 35%, rgba(30, 30, 30, 0) 100%); }
      .gf-active-pills-scroll-wrap::after { right: 0; background: linear-gradient(to left, #1e1e1e 0%, rgba(30, 30, 30, 0.85) 35%, rgba(30, 30, 30, 0) 100%); }
      .gf-active-pills-scroll-wrap.can-scroll-left::before { opacity: 1; }
      .gf-active-pills-scroll-wrap.can-scroll-right::after { opacity: 1; }
      .gf-active-pills-scroll { display: flex; align-items: center; gap: 6px; overflow-x: scroll; overflow-y: hidden; width: 100%; min-width: 0; max-width: 100%; height: 100%; padding: 5px 2px 0 12px; transition: padding-top 0.15s ease; scrollbar-width: auto !important; scrollbar-color: auto !important; }
      .gf-active-pills-scroll.has-overflow { padding: 2px 2px 0 12px; }
      .gf-active-pills-scroll::-webkit-scrollbar { width: 5px !important; height: 5px !important; background-color: transparent !important; display: block !important; }
      .gf-active-pills-scroll::-webkit-scrollbar-button { display: none !important; height: 0 !important; width: 0 !important; background-color: transparent !important; }
      .gf-active-pills-scroll::-webkit-scrollbar-thumb { background-color: #535353 !important; border-radius: 20px !important; border-top: 1px solid transparent !important; border-bottom: 1px solid transparent !important; border-left: none !important; border-right: none !important; background-clip: padding-box !important; }
      .gf-active-pills-scroll::-webkit-scrollbar-thumb:hover { background-color: #777 !important; }
      .gf-active-pills-scroll::-webkit-scrollbar-track { background: transparent !important; border: none !important; box-shadow: none !important; margin: 0 4px !important; }
      .gf-active-pills-scroll::-webkit-scrollbar-corner { background: transparent !important; }
      .gf-active-empty-state { display: flex; align-items: center; justify-content: space-between; width: 100%; min-width: 0; user-select: none; white-space: nowrap; }
      .gf-empty-label { color: #777; font-size: 13px; font-weight: 400; }
      .gf-empty-hints { display: flex; align-items: center; gap: 10px; color: #888; font-size: 12px; font-weight: 400; }
      .gf-hint-item { display: inline-flex; align-items: center; gap: 6px; }
      .gf-hint-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
      .gf-hint-dot.inc { background-color: rgba(30, 215, 96, 0.75); box-shadow: 0 0 6px rgba(30, 215, 96, 0.35); }
      .gf-hint-dot.exc { background-color: rgba(229, 115, 115, 0.8); box-shadow: 0 0 6px rgba(229, 115, 115, 0.3); }
      .gf-hint-sep { color: #484848; font-size: 11px; }
      .gf-active-pill { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 8px 0 10px; border-radius: 12px; font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap; flex-shrink: 0; border: 1px solid transparent; user-select: none; transition: filter 0.15s ease; }
      .gf-active-pill:hover { filter: brightness(1.15); }
      .gf-active-pill.is-inc { background: rgba(30, 215, 96, 0.18); border-color: rgba(30, 215, 96, 0.45); color: #7ef0a6; }
      .gf-active-pill.is-exc { background: rgba(233, 20, 41, 0.2); border-color: rgba(233, 20, 41, 0.45); color: #ff9b9b; }
      .gf-active-pill-x { font-size: 14px; line-height: 1; opacity: 0.8; }
      .gf-clear-all-btn { display: none; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.12); color: #ccc; border-radius: 8px; height: 24px; padding: 0 8px; font-size: 11px; font-weight: 600; cursor: pointer; flex-shrink: 0; transition: all 0.15s ease; }
      .gf-clear-all-btn:hover { background: rgba(255,255,255,0.16); color: #fff; }
      .genre-filter-footer-actions { display: flex; flex-wrap: wrap; gap: 12px; width: 100%; margin-top: 8px; flex-shrink: 0; }
      .action-btn { flex: 1; padding: 7px 0; border-radius: 12px; border: none; font-size: 14px; font-weight: 700; cursor: pointer; transition: background-color 0.2s ease, filter 0.2s ease; }
      .action-btn:hover { filter: brightness(1.1); }
      .action-btn-primary { background: #1db954; color: black; }
      .action-btn-primary:hover { background: #1ed760; filter: brightness(1.1); }
      .action-btn-secondary { background: #333; color: white; }
      .action-btn-secondary:hover { background: #444; filter: brightness(1.1); }
      .genre-container { position: relative; height: 100%; width: 100%; overflow-y: auto; overflow-x: hidden; overflow-anchor: none; background-color: #1e1e1e; border: 1px solid #343434; padding: 0; box-sizing: border-box; border-bottom-left-radius: 0; border-bottom-right-radius: 0; border-top-left-radius: 12px; border-top-right-radius: 12px; scrollbar-width: auto; scrollbar-color: auto; transform: translateZ(0); backface-visibility: hidden; }
      .genre-virtual-spacer { position: relative; width: 100%; }
      .genre-virtual-row { position: absolute; left: 0; width: 100%; height: 34px; display: flex; align-items: center; gap: 8px; padding: 0 14px; box-sizing: border-box; }
      .genre-scroll-wrapper { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; margin-bottom: -15px; margin-top: 2px; z-index: 0; }
      .genre-scroll-wrapper::before, .genre-scroll-wrapper::after { content: ""; position: absolute; left: 1px; right: 8px; height: 26px; z-index: 10; pointer-events: none; transition: opacity 0.2s ease; opacity: 0; }
      .genre-scroll-wrapper::before { top: 1px; border-top-left-radius: 12px; border-top-right-radius: 12px; background: linear-gradient(to bottom, #1e1e1e 0%, rgba(30, 30, 30, 0) 100%); }
      .genre-scroll-wrapper::after { bottom: 1px; background: linear-gradient(to top, #1e1e1e 0%, rgba(30, 30, 30, 0) 100%); }
      .genre-scroll-wrapper.no-transition::before, .genre-scroll-wrapper.no-transition::after { transition: none !important; }
      .genre-scroll-wrapper.can-scroll-top::before { opacity: 1; }
      .genre-scroll-wrapper.can-scroll-bottom::after { opacity: 1; }
      .genre-container::-webkit-scrollbar { width: 6px !important; }
      .genre-container::-webkit-scrollbar-button { display: none !important; height: 0 !important; width: 0 !important; }
      .genre-container::-webkit-scrollbar-track { background: transparent !important; margin-top: 20px !important; }
      .genre-container::-webkit-scrollbar-thumb { background-color: #343434 !important; border-radius: 20px !important; }
      .genre-container::-webkit-scrollbar-thumb:hover { background-color: #777 !important; }
      .genre-container::-webkit-scrollbar-corner { background: transparent !important; }
      .select-all-button { padding: 10px; border-radius: 12px; border: 1px solid #343434; cursor: pointer; background-color: #252525; color: white; font-weight: 500; font-size: 14px; transition: all 0.4s ease; display: flex; align-items: center; justify-content: center; }
      .select-all-button:hover { filter: brightness(1.2); }
      .select-all-button:active { background-color: #B3B3B3; color: black; transition: none; }
      .select-all-button svg { fill: #b3b3b3; }
      .genre-header { display: flex; gap: 12px; align-items: center; flex-shrink: 0; }
      .setting-row { display: flex; justify-content: space-between; align-items: center; padding: 1px 0; width: auto; }
      .switch { position: relative; display: inline-block; width: 40px; height: 24px; }
      .switch input { opacity: 0; width: 0; height: 0; }
      .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
      .sliderx:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
      input:checked + .sliderx { background-color: #1DB954; }
      input:checked + .sliderx:before { transform: translateX(16px); }
      .settings-container { display: flex; gap: 12px; flex-shrink: 0; }
      .settings-box { flex: 1; background-color: #252525; border-radius: 12px; border: 1px solid #343434; padding: 10px 16px; display: flex; flex-direction: column; justify-content: center; gap: 5px; }
      .setting-label { color: #ccc; font-size: 14px; display: flex; align-items: center; gap: 4px; }
      .setting-label svg { margin-left: 0 !important; margin-bottom: 1px !important; }
      .sort-type-select { padding: 6px 10px !important; border-radius: 6px !important; border: 1px solid #444 !important; background: #333 !important; color: white !important; width: 100% !important; cursor: pointer !important; font-size: 14px !important; }
      .sort-type-select:hover { border: 1px solid #5b5b5b !important; }
      .tooltip-container { position: relative; display: inline-block; }
      .custom-tooltip { visibility: hidden; opacity: 0; transition: opacity 0.1s ease, visibility 0s linear 0.1s; position: absolute; z-index: 1; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 14px; max-width: min(240px, 75vw); width: max-content; bottom: 100%; left: 50%; transform: translateX(-50%); margin-bottom: 5px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); line-height: 1.4; word-wrap: break-word; }
      .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: 50%; margin-left: -5px; border-width: 5px; border-style: solid; border-color: #373737 transparent transparent transparent; }
      .tooltip-container:hover .custom-tooltip { visibility: visible; opacity: 1; transition: opacity 0.1s ease 0.1s, visibility 0s linear 0.1s; }
      .genre-stats { display: flex; justify-content: center; align-items: center; color: #c1c1c1; font-size: 14px; background-color: #252525; padding: 10px 0; border: 1px solid #343434; border-top: none; border-bottom-left-radius: 12px; border-bottom-right-radius: 12px; margin-bottom: 5px; position: relative; z-index: 1; flex-shrink: 0; }
      .genre-stats span { margin: 0 25px; }
      .top-right-controls { position: absolute; top: 20px; right: 20px; display: flex; gap: 8px; z-index: 10; }
      .top-icon-btn { background: rgba(0,0,0,0.3) !important; border: 1px solid rgba(255,255,255,0.1) !important; border-radius: 50% !important; width: 32px !important; height: 32px !important; color: white !important; cursor: pointer !important; display: flex !important; align-items: center !important; justify-content: center !important; transition: background 0.2s, border-color 0.2s; backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); padding: 0 !important; margin: 0 !important; line-height: 0 !important; font-size: 0 !important; box-sizing: border-box !important; }
      .top-icon-btn:hover { background: rgba(255,255,255,0.15) !important; border-color: rgba(255,255,255,0.3) !important; }
      .top-icon-btn svg { display: block !important; margin: 0 !important; padding: 0 !important; transform: none !important; }
      #closeGenreModalBtn svg { width: 17px !important; height: 17px !important; }
      #gfSettingsBtn svg { width: 19px !important; height: 19px !important; }
      @media (max-height: 620px) {
        .genre-scroll-wrapper { min-height: 140px; }
        .sp-gf-header { padding: 20px 24px 12px 24px !important; }
        .sp-gf-body { padding: 0 24px 20px 24px; }
      }
      @media (max-width: 520px) {
        .settings-container { flex-direction: column; }
        .genre-stats { flex-wrap: wrap; gap: 6px 12px; }
        .genre-stats span { margin: 0 10px; }
        .action-btn { min-width: 110px; }
      }
    </style>
    <div class="genre-filter-modal" style="position: relative; display: flex; flex-direction: column; height: 100%; overflow: hidden;">
    <div class="top-right-controls">
        <button id="gfSettingsBtn" class="top-icon-btn" title="Filter Settings">${settingsIconSvg}</button>
        <button id="closeGenreModalBtn" class="top-icon-btn" title="Close">${closeIconSmall2Svg}</button>
    </div>
    <div class="sp-gf-header">
        <h1 style="font-size: 26px; font-weight: 700; color: white; margin:0;">Genre Filter</h1>
    </div>

    <div class="sp-gf-body">
        <div style="display: flex; flex-direction: column; gap: 15px; flex: 1; min-height: 0; min-width: 0; width: 100%;">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: -5px;">
                <span style="color: #b3b3b3; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">Sources:</span>
                <div id="gf-dynamic-sources-container" style="display: flex; gap: 6px; flex-wrap: wrap;">
                    ${getDynamicGenreSourcesHtml(activeTitleSources, originallyFetchedSources)}
                </div>
            </div>
            <div class="genre-header">
                <div class="search-bar-container">
                    ${searchIconSvg}
                    <input type="text" class="search-bar" placeholder="Search genres...">
                    <button class="clear-search-button">&times;</button>
                </div>
                <button class="select-all-button" title="Select All">
                    ${selectAllIconSvg}
                </button>
            </div>
            <div class="gf-active-pills-bar" id="gf-active-pills-bar">
                <div class="gf-active-pills-scroll-wrap" id="gf-active-pills-scroll-wrap">
                    <div class="gf-active-pills-scroll" id="gf-active-pills-scroll"></div>
                </div>
                <button class="gf-clear-all-btn" id="gf-clear-all-btn" title="Clear all selected and excluded genres">Clear</button>
            </div>
            <div class="genre-scroll-wrapper">
                <div class="genre-container">
                    <div class="genre-virtual-spacer" id="gf-virtual-spacer"></div>
                </div>
            </div>
            <div class="genre-stats">
                <span id="total-tracks-stat">Total tracks: 0</span>
                <span id="filtered-tracks-stat">Filtered tracks: 0</span>
            </div>
            <div class="settings-container">
                <div class="settings-box">
                    <div class="setting-row">
                        <span class="setting-label">Sort Order</span>
                    </div>
                    <div class="setting-row">
                        <select class="sort-type-select">
                            <option value="default">Default</option>
                            <option value="playCount">Play Count</option>
                            <option value="popularity">Popularity</option>
                            <option value="artistMonthlyListeners">Monthly Listeners</option>
                            <option value="releaseDate">Release Date</option>
                            <option value="trueReleaseDate">True Release Date</option>
                            <option value="shuffle">Shuffle</option>
                        </select>
                    </div>
                </div>
                <div class="settings-box">
                    <div class="setting-row">
                        <label class="setting-label" for="groupGenresToggle">
                            Group Similar Genres
                            <span class="tooltip-container">
                                ${infoIconSvg}
                                <span class="custom-tooltip">Groups micro-genres and regional variations into main genres (e.g. 'bedroom pop' → 'indie pop'). Specific subgenres can still be found and selected by searching.</span>
                            </span>
                        </label>
                        <label class="switch">
                            <input type="checkbox" id="groupGenresToggle" ${groupGenres ? 'checked' : ''}>
                            <span class="sliderx"></span>
                        </label>
                    </div>
                    <div class="setting-row">
                        <label class="setting-label" for="filterNoiseToggle">
                            Filter Noise Tags
                            <span class="tooltip-container">
                                ${infoIconSvg}
                                <span class="custom-tooltip">Filters out noise and mood descriptors, keeping only valid genres.</span>
                            </span>
                        </label>
                        <label class="switch">
                            <input type="checkbox" id="filterNoiseToggle" ${filterNoise ? 'checked' : ''}>
                            <span class="sliderx"></span>
                        </label>
                    </div>
                    <div class="setting-row">
                        <label class="setting-label" for="matchAllGenresToggle">
                            Match All Selected
                            <span class="tooltip-container">
                                ${infoIconSvg}
                                <span class="custom-tooltip">Only includes tracks that match every selected genre.</span>
                            </span>
                        </label>
                        <label class="switch">
                            <input type="checkbox" id="matchAllGenresToggle" ${preferences.matchAllGenres ? 'checked' : ''}>
                            <span class="sliderx"></span>
                        </label>
                    </div>
                </div>
            </div>
            <div id="genre-selection-error" style="color: #f15e6c; font-size: 13px; text-align: center; display: none;"></div>
            <div class="genre-filter-footer-actions">
                <button id="gfBtnQueue" class="action-btn action-btn-secondary">Add to Queue</button>
                ${canModifyCurrentPlaylist ? `<button id="gfBtnModify" class="action-btn action-btn-secondary">Modify Current</button>` : ''}
                <button id="gfBtnCreate" class="action-btn action-btn-primary">Create Playlist</button>
            </div>
        </div>
    </div>
    </div>
  `;

    document.body.appendChild(overlay);
    overlay.appendChild(modalContainer);

    const matchAllGenresToggle = modalContainer.querySelector<HTMLInputElement>("#matchAllGenresToggle");
    const groupGenresToggle = modalContainer.querySelector<HTMLInputElement>("#groupGenresToggle");
    const filterNoiseToggle = modalContainer.querySelector<HTMLInputElement>("#filterNoiseToggle");
    const genreContainer = modalContainer.querySelector<HTMLElement>(".genre-container");
    const virtualSpacer = modalContainer.querySelector<HTMLElement>("#gf-virtual-spacer");
    const genreScrollWrapper = modalContainer.querySelector<HTMLElement>(".genre-scroll-wrapper");
    const searchBar = modalContainer.querySelector<HTMLInputElement>(".search-bar");
    const clearSearchButton = modalContainer.querySelector<HTMLElement>(".clear-search-button");
    const activePillsScrollWrap = modalContainer.querySelector<HTMLElement>("#gf-active-pills-scroll-wrap");
    const activePillsScroll = modalContainer.querySelector<HTMLElement>("#gf-active-pills-scroll");
    const clearAllBtn = modalContainer.querySelector<HTMLButtonElement>("#gf-clear-all-btn");

    const updateActivePillsFades = () => {
        const sl = activePillsScroll.scrollLeft;
        const sw = activePillsScroll.scrollWidth;
        const cw = activePillsScroll.clientWidth;
        const hasOverflow = sw - cw > 4;
        activePillsScroll.classList.toggle('has-overflow', hasOverflow);
        activePillsScrollWrap.classList.toggle('can-scroll-left', hasOverflow && sl > 4);
        activePillsScrollWrap.classList.toggle('can-scroll-right', hasOverflow && (sw - cw - sl) > 4);
    };
    const sortTypeSelect = modalContainer.querySelector<HTMLSelectElement>(".sort-type-select");
    const btnQueue = modalContainer.querySelector<HTMLButtonElement>("#gfBtnQueue");
    const btnModify = modalContainer.querySelector<HTMLButtonElement>("#gfBtnModify");
    const btnCreate = modalContainer.querySelector<HTMLButtonElement>("#gfBtnCreate");
    const selectAllButton = modalContainer.querySelector<HTMLElement>(".select-all-button");
    const selectionErrorDiv = modalContainer.querySelector<HTMLElement>("#genre-selection-error");
    const totalTracksStat = modalContainer.querySelector<HTMLElement>("#total-tracks-stat");
    const filteredTracksStat = modalContainer.querySelector<HTMLElement>("#filtered-tracks-stat");

    let selectedGenres = [];
    let excludedGenres = [];
    const selectedSet = new Set<ClientData>();
    const excludedSet = new Set<ClientData>();
    const relatedGenres = new Set<ClientData>();

    const syncSelectionSets = () => {
        selectedSet.clear();
        excludedSet.clear();
        for (let i = 0; i < selectedGenres.length; i++) selectedSet.add(selectedGenres[i]);
        for (let i = 0; i < excludedGenres.length; i++) excludedSet.add(excludedGenres[i]);
    };

    const ROW_HEIGHT = 42;
    const TOP_PAD = 14;
    const BOTTOM_PAD = 14;
    let currentFilteredGenres = [];
    let virtualRows = [];
    const renderedRows = new Map();
    let lastStartRow = -1;
    let lastEndRow = -1;
    let lastPackedWidth = 0;

    const measureCanvas = document.createElement("canvas");
    const measureCtx = measureCanvas.getContext("2d");
    const pillWidthCache = new Map();

    const getPillWidth = (genreName, count) => {
        const isSurfacedSub = groupGenres && !allGenres.has(genreName);
        const parentLabel = isSurfacedSub ? getSubgenreParentLabel(genreName) : "";
        const cacheKey = `${genreName}\0${count}\0${parentLabel}`;
        let cached = pillWidthCache.get(cacheKey);
        if (cached !== undefined) return cached;

        measureCtx.font = "500 14px 'SpotifyMixUI', sans-serif";
        const textWidth = Math.ceil(measureCtx.measureText(genreName).width);

        let parentTagWidth = 0;
        if (parentLabel) {
            measureCtx.font = "400 11px 'SpotifyMixUI', sans-serif";
            parentTagWidth = Math.ceil(measureCtx.measureText(parentLabel).width) + 12 + 8;
        }

        const countStr = String(count);
        measureCtx.font = "400 13px 'SpotifyMixUI', sans-serif";
        const badgeTextWidth = Math.ceil(measureCtx.measureText(countStr).width);
        const badgeWidth = Math.max(22, badgeTextWidth + 16);

        cached = 16 + textWidth + parentTagWidth + 8 + badgeWidth + 7 + 4;
        pillWidthCache.set(cacheKey, cached);
        return cached;
    };

    const buildVirtualRows = () => {
        const rawWidth = genreContainer.clientWidth || 548;
        lastPackedWidth = rawWidth;
        const availWidth = Math.max(200, rawWidth - 28);
        const GAP = 8;
        const rows = [];
        let currentRow = [];
        let currentWidth = 0;

        for (let i = 0; i < currentFilteredGenres.length; i++) {
            const g = currentFilteredGenres[i];
            const count = genreCounts.get(g) ?? ungroupedGenreCounts.get(g) ?? 0;
            const w = getPillWidth(g, count);

            if (currentRow.length > 0 && currentWidth + GAP + w > availWidth) {
                rows.push(currentRow);
                currentRow = [g];
                currentWidth = w;
            } else {
                currentWidth = currentRow.length > 0 ? currentWidth + GAP + w : w;
                currentRow.push(g);
            }
        }
        if (currentRow.length > 0) rows.push(currentRow);
        virtualRows = rows;
    };

    let gfAutoscrollEl = null;

    const getRowHtml = (rowGenres, rowIdx) => {
        const topPx = TOP_PAD + rowIdx * ROW_HEIGHT;
        let inner = "";
        for (let i = 0; i < rowGenres.length; i++) {
            const genre = rowGenres[i];
            const count = genreCounts.get(genre) ?? ungroupedGenreCounts.get(genre) ?? 0;
            const escaped = escapeHtml(genre, "");
            const isSurfacedSub = groupGenres && !allGenres.has(genre);
            const parentLabel = isSurfacedSub ? getSubgenreParentLabel(genre) : "";
            const parentHtml = parentLabel ? `<span class="genre-parent-tag">${escapeHtml(parentLabel, "")}</span>` : "";
            const titleAttr = parentLabel ? ` title="Subgenre grouped under ${escapeHtml(parentLabel, "")}"` : "";
            let stateClass = "";
            if (selectedSet.has(genre)) stateClass = "selected";
            else if (excludedSet.has(genre)) stateClass = "excluded";
            else if (relatedGenres.has(genre)) stateClass = "related";

            inner += `<button class="genre-button ${stateClass}" data-genre="${escaped}"${titleAttr}><span class="genre-button-label">${escaped}</span>${parentHtml}<span class="genre-count-badge">${count}</span></button>`;
        }
        return `<div class="genre-virtual-row" data-row="${rowIdx}" style="top: ${topPx}px;">${inner}</div>`;
    };

    const renderVisibleRows = (force = false) => {
        if (!modalContainer.isConnected) return;
        if (virtualRows.length === 0) {
            renderedRows.clear();
            gfAutoscrollEl = null;
            lastStartRow = -1;
            lastEndRow = -1;
            virtualSpacer.style.height = "100%";
            virtualSpacer.innerHTML = `<div style="color: #666; text-align: center; padding: 28px 10px; font-size: 14px;">No genre found</div>`;
            return;
        }

        const clientHeight = genreContainer.clientHeight || 300;
        const rawTotalHeight = TOP_PAD + virtualRows.length * ROW_HEIGHT - 8 + BOTTOM_PAD;
        const totalHeight = (rawTotalHeight > clientHeight && rawTotalHeight - clientHeight <= 10) ? clientHeight : rawTotalHeight;
        virtualSpacer.style.height = `${totalHeight}px`;

        const scrollTop = genreContainer.scrollTop;
        const firstVis = Math.max(0, Math.floor((scrollTop - TOP_PAD) / ROW_HEIGHT));
        const lastVis = Math.min(virtualRows.length - 1, Math.ceil((scrollTop + clientHeight - TOP_PAD) / ROW_HEIGHT));

        if (!force && lastStartRow !== -1 && lastEndRow !== -1) {
            const topOk = lastStartRow === 0 || firstVis >= lastStartRow + 4;
            const bottomOk = lastEndRow === virtualRows.length - 1 || lastVis <= lastEndRow - 4;
            if (topOk && bottomOk) return;
        }

        const buffer = 16;
        const startRow = Math.max(0, firstVis - buffer);
        const endRow = Math.min(virtualRows.length - 1, lastVis + buffer);

        if (!force && startRow === lastStartRow && endRow === lastEndRow) return;
        lastStartRow = startRow;
        lastEndRow = endRow;

        if (force) {
            renderedRows.clear();
            gfAutoscrollEl = null;
            virtualSpacer.innerHTML = "";
        } else {
            for (const [rIdx, el] of renderedRows.entries()) {
                if (rIdx < startRow || rIdx > endRow) {
                    if (el === gfAutoscrollEl) continue;
                    el.remove();
                    renderedRows.delete(rIdx);
                }
            }
        }

        let htmlToAppend = "";
        const addedIndices = [];
        for (let r = startRow; r <= endRow; r++) {
            if (!renderedRows.has(r)) {
                htmlToAppend += getRowHtml(virtualRows[r], r);
                addedIndices.push(r);
            }
        }

        if (htmlToAppend) {
            virtualSpacer.insertAdjacentHTML("beforeend", htmlToAppend);
            const children = virtualSpacer.children;
            for (let i = children.length - addedIndices.length; i < children.length; i++) {
                const child = (children[i] as HTMLElement);
                if (child && child.dataset.row !== undefined) {
                    renderedRows.set(Number(child.dataset.row), child);
                }
            }
        }
    };

    const renderActivePillsBar = () => {
        if (selectedGenres.length === 0 && excludedGenres.length === 0) {
            clearAllBtn.style.display = "none";
            activePillsScroll.scrollLeft = 0;
            activePillsScroll.innerHTML = `<div class="gf-active-empty-state"><span class="gf-empty-label">No genres selected</span><div class="gf-empty-hints"><span class="gf-hint-item"><span class="gf-hint-dot inc"></span>Left-click to include</span><span class="gf-hint-sep">&bull;</span><span class="gf-hint-item"><span class="gf-hint-dot exc"></span>Right-click to exclude</span></div></div>`;
            updateActivePillsFades();
            return;
        }
        clearAllBtn.style.display = "inline-block";
        let html = "";
        for (let i = 0; i < selectedGenres.length; i++) {
            const g = selectedGenres[i];
            const esc = escapeHtml(g, "");
            html += `<span class="gf-active-pill is-inc" data-genre="${esc}" title="Click to remove">${esc}<span class="gf-active-pill-x">&times;</span></span>`;
        }
        for (let i = 0; i < excludedGenres.length; i++) {
            const g = excludedGenres[i];
            const esc = escapeHtml(g, "");
            html += `<span class="gf-active-pill is-exc" data-genre="${esc}" title="Click to remove">${esc}<span class="gf-active-pill-x">&times;</span></span>`;
        }
        activePillsScroll.innerHTML = html;
        requestAnimationFrame(updateActivePillsFades);
    };

    const updateMountedButtonClasses = () => {
        for (const rowEl of renderedRows.values()) {
            const buttons = rowEl.children;
            for (let i = 0; i < buttons.length; i++) {
                const button = buttons[i];
                const genreName = button.dataset.genre;
                button.classList.remove('selected', 'excluded', 'related');
                if (selectedSet.has(genreName)) button.classList.add('selected');
                else if (excludedSet.has(genreName)) button.classList.add('excluded');
                else if (relatedGenres.has(genreName)) button.classList.add('related');
            }
        }
    };

    function updateFilteredTracksCount() {
        syncSelectionSets();
        relatedGenres.clear();
        let filteredCount = 0;

        if (selectedSet.size > 0 || excludedSet.size > 0) {
            const nameSetsMap = trackGenreMap._nameSetsMap;
            const ungroupedNameSetsMap = trackGenreMap._ungroupedNameSetsMap;
            const hasSelected = selectedSet.size > 0;
            const hasExcluded = excludedSet.size > 0;

            for (let t = 0; t < tracks.length; t++) {
                const trackUri = tracks[t].uri;
                const trackGenreNames = nameSetsMap ? nameSetsMap.get(trackUri) : null;
                const ungroupedNames = ungroupedNameSetsMap ? ungroupedNameSetsMap.get(trackUri) : null;
                if ((!trackGenreNames || trackGenreNames.size === 0) && (!ungroupedNames || ungroupedNames.size === 0)) {
                    if (!hasSelected) filteredCount++;
                    continue;
                }

                const hasGenre = (g) => (trackGenreNames && trackGenreNames.has(g)) || (ungroupedNames && ungroupedNames.has(g));

                if (hasExcluded) {
                    let isExcluded = false;
                    for (const g of excludedSet) {
                        if (hasGenre(g)) {
                            isExcluded = true;
                            break;
                        }
                    }
                    if (isExcluded) continue;
                }

                let isMatched = true;
                if (hasSelected) {
                    if (preferences.matchAllGenres) {
                        for (const s of selectedSet) {
                            if (!hasGenre(s)) {
                                isMatched = false;
                                break;
                            }
                        }
                    } else {
                        isMatched = false;
                        for (const s of selectedSet) {
                            if (hasGenre(s)) {
                                isMatched = true;
                                break;
                            }
                        }
                    }
                }

                if (isMatched) {
                    filteredCount++;
                    if (hasSelected) {
                        if (trackGenreNames) {
                            for (const g of trackGenreNames) {
                                if (!selectedSet.has(g)) relatedGenres.add(g);
                            }
                        }
                        if (ungroupedNames) {
                            for (const g of ungroupedNames) {
                                if (!selectedSet.has(g)) relatedGenres.add(g);
                            }
                        }
                    }
                }
            }
        }

        filteredTracksStat.textContent = `Filtered tracks: ${filteredCount}`;
        updateMountedButtonClasses();
        renderActivePillsBar();
    }

    function updateGenreButtons() {
        syncSelectionSets();
        const searchTerm = searchBar.value.trim().toLowerCase();
        if (!searchTerm) {
            if (groupGenres && masterUngroupedSubgenres.length > 0) {
                const activeSubs = masterUngroupedSubgenres.filter(g => selectedSet.has(g) || excludedSet.has(g));
                currentFilteredGenres = activeSubs.length > 0 ? [...masterSortedGenres, ...activeSubs] : masterSortedGenres;
            } else {
                currentFilteredGenres = masterSortedGenres;
            }
        } else {
            const aliasMatchedSet = buildGenreSearchMatchSet(searchTerm, groupGenres);
            const matchedMains = masterSortedGenres.filter(genre => {
                const lower = genre.toLowerCase();
                return lower.includes(searchTerm) || aliasMatchedSet.has(lower) || aliasMatchedSet.has(normalizeGenre(lower));
            });
            if (groupGenres && masterUngroupedSubgenres.length > 0) {
                const subAliasSet = buildGenreSearchMatchSet(searchTerm, false);
                const matchedSubs = masterUngroupedSubgenres.filter(genre => {
                    const lower = genre.toLowerCase();
                    return lower.includes(searchTerm) || subAliasSet.has(lower) || subAliasSet.has(normalizeGenre(lower));
                });
                currentFilteredGenres = matchedSubs.length > 0 ? [...matchedMains, ...matchedSubs] : matchedMains;
            } else {
                currentFilteredGenres = matchedMains;
            }
        }

        genreContainer.scrollTop = 0;
        buildVirtualRows();
        renderVisibleRows(true);
        updateFilteredTracksCount();
        updateScrollFades();
    }

    modalContainer.querySelector<HTMLButtonElement>('#closeGenreModalBtn').addEventListener('click', closeModal);
    modalContainer.querySelector<HTMLButtonElement>('#gfSettingsBtn').addEventListener('click', () => {
        showGenreFilterSettingsModal(gfSources, (newSources) => {
            const needsRefetch = Object.keys(newSources).some(k => newSources[k] && !originallyFetchedSources[k]);
            gfSources = newSources;
            localStorage.setItem(STORAGE_KEY_GENRE_FILTER_SOURCES, JSON.stringify(gfSources));
            activeTitleSources = { ...newSources };

            const sourcesContainer = modalContainer.querySelector<HTMLElement>('#gf-dynamic-sources-container');
            if (sourcesContainer) sourcesContainer.innerHTML = getDynamicGenreSourcesHtml(activeTitleSources, originallyFetchedSources);

            rebuildGenreMap();
            selectedGenres = selectedGenres.filter(g => allGenres.has(g) || ungroupedAllGenres.has(g));
            excludedGenres = excludedGenres.filter(g => allGenres.has(g) || ungroupedAllGenres.has(g));
            updateGenreButtons();
            if (needsRefetch) {
                showNotification("Settings saved. Close and reopen the Genre Filter to fetch newly enabled sources.", "warning");
            }
        });
    });
    preventDragCloseModal(abortController.signal);

    const lastSelectedSort = localStorage.getItem(STORAGE_KEY_GENRE_FILTER_SORT) || "default";
    sortTypeSelect.value = lastSelectedSort;

    sortTypeSelect.addEventListener("change", () => {
        localStorage.setItem(STORAGE_KEY_GENRE_FILTER_SORT, sortTypeSelect.value);
    });

    const updateScrollFades = () => {
        const scrollTop = genreContainer.scrollTop;
        const scrollHeight = genreContainer.scrollHeight;
        const clientHeight = genreContainer.clientHeight;
        const scrollableDist = scrollHeight - clientHeight;

        genreScrollWrapper.classList.toggle('can-scroll-top', scrollableDist > 10 && scrollTop > 8);
        genreScrollWrapper.classList.toggle('can-scroll-bottom', scrollableDist > 10 && (scrollHeight - (scrollTop + clientHeight)) > 8);
    };

    genreContainer.addEventListener('mousedown', (e) => {
        gfAutoscrollEl = e.button === 1 ? (e.target as HTMLElement).closest('.genre-virtual-row') : null;
    }, { passive: true });
    let scrollTicking = false;

    genreContainer.addEventListener('scroll', () => {
        if (!scrollTicking) {
            window.requestAnimationFrame(() => {
                try {
                    renderVisibleRows(false);
                    updateScrollFades();
                } finally {
                    scrollTicking = false;
                }
            });
            scrollTicking = true;
        }
    }, { passive: true });

    genreResizeObserver = new ResizeObserver(() => {
        const w = genreContainer.clientWidth;
        if (w > 0 && Math.abs(w - lastPackedWidth) > 2) {
            buildVirtualRows();
            renderVisibleRows(true);
        }
        updateScrollFades();
        updateActivePillsFades();
    });
    genreResizeObserver.observe(genreContainer);

    genreContainer.addEventListener("click", (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLElement>(".genre-button");
        if (!btn) return;
        const genre = btn.dataset.genre;
        if (!genre) return;

        if (excludedSet.has(genre)) {
            excludedGenres = excludedGenres.filter(g => g !== genre);
        }
        if (selectedSet.has(genre)) {
            selectedGenres = selectedGenres.filter(g => g !== genre);
        } else {
            selectedGenres.push(genre);
        }
        updateFilteredTracksCount();
    });

    genreContainer.addEventListener("contextmenu", (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLElement>(".genre-button");
        if (!btn) return;
        e.preventDefault();
        const genre = btn.dataset.genre;
        if (!genre) return;

        if (selectedSet.has(genre)) {
            selectedGenres = selectedGenres.filter(g => g !== genre);
        }
        if (excludedSet.has(genre)) {
            excludedGenres = excludedGenres.filter(g => g !== genre);
        } else {
            excludedGenres.push(genre);
        }
        updateFilteredTracksCount();
    });

    activePillsScroll.addEventListener("scroll", updateActivePillsFades, { passive: true });
    activePillsScroll.addEventListener("wheel", (e) => {
        if (e.deltaY !== 0 && e.deltaX === 0) {
            e.preventDefault();
            activePillsScroll.scrollLeft += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
        }
    }, { passive: false });

    activePillsScroll.addEventListener("click", (e) => {
        const pill = (e.target as HTMLElement).closest<HTMLElement>(".gf-active-pill");
        if (!pill) return;
        const genre = pill.dataset.genre;
        if (!genre) return;
        selectedGenres = selectedGenres.filter(g => g !== genre);
        excludedGenres = excludedGenres.filter(g => g !== genre);
        if (groupGenres && !searchBar.value.trim() && !allGenres.has(genre)) {
            updateGenreButtons();
        } else {
            updateFilteredTracksCount();
        }
    });

    clearAllBtn.addEventListener("click", () => {
        const hadUngroupedSub = groupGenres && !searchBar.value.trim() && (selectedGenres.some(g => !allGenres.has(g)) || excludedGenres.some(g => !allGenres.has(g)));
        selectedGenres = [];
        excludedGenres = [];
        if (hadUngroupedSub) {
            updateGenreButtons();
        } else {
            updateFilteredTracksCount();
        }
    });

    matchAllGenresToggle.addEventListener("change", () => {
        preferences.matchAllGenres = matchAllGenresToggle.checked;
        saveSettings();
        updateFilteredTracksCount();
        setTimeout(updateScrollFades, 50);
    });

    const collectActiveRawItemsWithSources = () => {
        const seen = new Set<ClientData>();
        const out = [];
        const add = (name, source) => {
            if (!name) return;
            const key = `${name}\0${source}`;
            if (!seen.has(key)) {
                seen.add(key);
                out.push({ name, source });
            }
        };
        tracks.forEach(track => {
            const rawData = rawGenreData.get(track.uri);
            if (!rawData) return;
            if (gfSources.spotify_track && rawData.spotify_track_genres) rawData.spotify_track_genres.forEach(r => add(r, 'spotify_track'));
            if (gfSources.spotify_artist && rawData.spotify_artist_genres) rawData.spotify_artist_genres.forEach(r => add(r, 'spotify'));
            if (gfSources.everynoise_artist && rawData.everynoise_artist_genres) rawData.everynoise_artist_genres.forEach(r => add(r, 'everynoise'));
            if (gfSources.deezer) {
                if (rawData.deezer_genres) rawData.deezer_genres.forEach(r => add(r, 'deezer'));
                if (rawData.apple_music_genres) rawData.apple_music_genres.forEach(r => add(r, 'apple_music'));
            }

        });
        return out;
    };

    groupGenresToggle.addEventListener("change", () => {
        groupGenres = groupGenresToggle.checked;
        preferences.groupSimilarGenres = groupGenres;
        saveSettings();

        const rawItems = collectActiveRawItemsWithSources();
        selectedGenres = translateGenreSelectionForGrouping(selectedGenres, rawItems, groupGenres, filterNoise, genrePlaylistsCache);
        excludedGenres = translateGenreSelectionForGrouping(excludedGenres, rawItems, groupGenres, filterNoise, genrePlaylistsCache);

        rebuildGenreMap();
        selectedGenres = selectedGenres.filter(g => allGenres.has(g) || ungroupedAllGenres.has(g));
        excludedGenres = excludedGenres.filter(g => allGenres.has(g) || ungroupedAllGenres.has(g));
        updateGenreButtons();
    });

    filterNoiseToggle.addEventListener("change", () => {
        filterNoise = filterNoiseToggle.checked;
        preferences.filterNoiseGenres = filterNoise;
        saveSettings();

        rebuildGenreMap();
        selectedGenres = selectedGenres.filter(g => allGenres.has(g) || ungroupedAllGenres.has(g));
        excludedGenres = excludedGenres.filter(g => allGenres.has(g) || ungroupedAllGenres.has(g));
        updateGenreButtons();
    });

    let tracksWithGenresCount = 0;
    trackGenreMap.forEach(genres => {
        if (genres.length > 0) tracksWithGenresCount++;
    });
    totalTracksStat.innerHTML = `
        <span class="tooltip-container" style="cursor: help;">
            Total tracks: ${tracksWithGenresCount} (${tracks.length})
            <span class="custom-tooltip" style="text-align: center; white-space: nowrap; font-weight: normal; z-index: 10000;">
                Tracks with genres: ${tracksWithGenresCount}<br>Total tracks: ${tracks.length}
            </span>
        </span>
    `;
    filteredTracksStat.textContent = `Filtered tracks: 0`;

    searchBar.addEventListener("input", () => {
        clearSearchButton.style.display = searchBar.value.length > 0 ? 'block' : 'none';
        if (searchRaf) cancelAnimationFrame(searchRaf);
        searchRaf = requestAnimationFrame(() => {
            updateGenreButtons();
        });
    });

    clearSearchButton.addEventListener("click", () => {
        searchBar.value = "";
        clearSearchButton.style.display = 'none';
        updateGenreButtons();
        searchBar.focus();
    });

    selectAllButton.addEventListener("click", () => {
        const filteredSet = new Set(currentFilteredGenres);
        const mainTargets = groupGenres ? currentFilteredGenres.filter(g => allGenres.has(g)) : currentFilteredGenres;
        const mainTargetSet = new Set(mainTargets);
        const subTargets = groupGenres
            ? currentFilteredGenres.filter(g => !allGenres.has(g) && !mainTargetSet.has(getSubgenreParentLabel(g)))
            : [];
        const targetGenres = [...mainTargets, ...subTargets];
        const allSelected = targetGenres.length > 0 && targetGenres.every(genre => selectedSet.has(genre));

        selectedGenres = selectedGenres.filter(genre => !filteredSet.has(genre));
        excludedGenres = excludedGenres.filter(genre => !filteredSet.has(genre));

        if (!allSelected) {
            for (let i = 0; i < targetGenres.length; i++) {
                selectedGenres.push(targetGenres[i]);
            }
        }

        updateFilteredTracksCount();
    });

    genreScrollWrapper.classList.add('no-transition');

    requestAnimationFrame(() => {
        updateGenreButtons();
        requestAnimationFrame(() => {
            overlay.style.opacity = "1";
            setTimeout(() => {
                genreScrollWrapper.classList.remove('no-transition');
            }, 200);
        });
    });

    const executeAction = async (actionType) => {
        let mainButton;
        if (actionType === 'queue') mainButton = btnQueue;
        else if (actionType === 'modify') mainButton = btnModify;
        else mainButton = btnCreate;

        const setLocalButtonsDisabled = (disabled) => {
            if (btnQueue) btnQueue.disabled = disabled;
            if (btnModify) btnModify.disabled = disabled;
            if (btnCreate) btnCreate.disabled = disabled;
        };

        selectionErrorDiv.style.display = 'none';
        if (selectedGenres.length === 0 && excludedGenres.length === 0) {
            showNotification("Please select at least one genre to include or exclude.", true);
            return;
        }

        const filteredTracks = filterTracksByGenres(
            tracks,
            selectedGenres,
            excludedGenres,
            trackGenreMap
        );

        if (filteredTracks.length === 0) {
            showNotification("No tracks found for the selected genres.");
            return;
        }

        if (actionType === 'modify') {
            const userChoice = await showConfirmationModal({
                title: "Modify Current Playlist?",
                description: `This will replace all tracks in this playlist with the filtered version. Do you want to modify the current playlist, or create a new one instead?`,
                confirmText: "Modify Current",
                cancelText: "Cancel",
                neutralText: "Create New",
            });

            if (userChoice === 'cancel') {
                return;
            } else if (userChoice === 'neutral') {
                actionType = 'create';
            }
        }

        const sortType = sortTypeSelect.value;
        closeModal();

        let sortedTracks;

        async function createAndPopulatePlaylist(sortedTracks, playlistName, playlistDescription) {
            try {
                if (mainButton) mainButton.innerText = "Creating...";
                const newPlaylist = await createPlaylist(playlistName, playlistDescription);
                await wait(1250);
                if (mainButton) mainButton.innerText = "Saving...";

                const trackUris = sortedTracks.map((track) => track.uri);
                await addTracksToPlaylist(newPlaylist.id, trackUris, { knownEmpty: true });

                await addPlaylistToLibrary(newPlaylist.uri);

                const sortTypeInfo = getSortTypeInfo(sortType);

                let notificationMsg = `Playlist filtered by genre & sorted by ${sortTypeInfo.fullName}!`;
                if (URI.isArtist(sourceUri)) {
                    notificationMsg = `Discography of ${sourceName} filtered by genre & sorted by ${sortTypeInfo.fullName}!`;
                } else if (URI.isAlbum(sourceUri)) {
                    notificationMsg = `Album filtered by genre & sorted by ${sortTypeInfo.fullName}!`;
                } else if (isLikedSongsPage(sourceUri)) {
                    notificationMsg = `Liked Songs filtered by genre & sorted by ${sortTypeInfo.fullName}!`;
                } else if (isLocalFilesPage(sourceUri)) {
                    notificationMsg = `Local Files filtered by genre & sorted by ${sortTypeInfo.fullName}!`;
                }

                showNotification(notificationMsg);

                await navigateToPlaylist(newPlaylist);
            } catch (error) {
                console.error("Error creating or updating playlist:", error);
                showNotification(
                    `An error occurred while creating or updating the playlist. Please check your internet connection and try again.`
                );
                throw error;
            }
        }

        let { sourceName, artistName } = await fetchCleanSourceNameAndArtist(sourceUri);

        let baseDescription = `Filtered using BoxsMix by genres: `;
        if (URI.isArtist(sourceUri)) {
            baseDescription = `Tracks by ${sourceName} ` + baseDescription;
        } else if (URI.isAlbum(sourceUri)) {
            baseDescription = `Tracks from ${sourceName} by ${artistName} ` + baseDescription;
        }

        let playlistDescription = baseDescription;
        let genreList = "";
        let addedGenres = 0;

        for (const genre of selectedGenres) {
            const potentialGenreList = genreList ? `${genreList}, ${genre}` : genre;
            if ((playlistDescription.length + potentialGenreList.length) <= 247) {
                genreList = potentialGenreList;
                addedGenres++;
            } else {
                break;
            }
        }
        if (addedGenres < selectedGenres.length) {
            playlistDescription += genreList + ",...";
        } else {
            playlistDescription += genreList + ".";
        }

        const playlistName = `${sourceName} (Genre Filter)`;

        try {
            if (typeof setButtonProcessing === 'function') setButtonProcessing(true);
            setLocalButtonsDisabled(true);
            if (mainButton) mainButton.innerHTML = "0%";

            if (sortType === "default") {
              sortedTracks = filteredTracks;
              mainButton.innerHTML = "100%";
            } else if (sortType === "artistMonthlyListeners") {
                const tracksWithListeners = await enrichTracksWithArtistMonthlyListeners(
                    filteredTracks,
                    (progress) => {
                        if (mainButton) mainButton.innerText = `${Math.floor(progress * 0.90)}%`;
                    }
                );
                sortedTracks = applyStandardSort(tracksWithListeners, sortType);
                if (mainButton) mainButton.innerText = "100%";
            } else if (sortType === "playCount" || sortType === "popularity" || sortType === "shuffle" || sortType === "releaseDate" || sortType === "trueReleaseDate") {
                const tracksWithPlayCounts = await enrichTracksWithPlayCounts(
                    filteredTracks,
                    (progress) => {
                        mainButton.innerText = `${Math.floor(progress * 0.33)}%`;
                    }
                );
                const tracksWithPopularity = await fetchPopularityForMultipleTracks(
                    tracksWithPlayCounts,
                    (progress) => {
                        mainButton.innerText = `${33 + Math.floor(progress * 0.33)}%`;
                    }
                );

                let uniqueTracks;

                if (sortType === "releaseDate") {
                    const tracksWithReleaseDates = await processReleaseDatesConcurrently(
                        tracksWithPopularity,
                        (progress) => {
                            mainButton.innerText = `${66 + Math.floor(progress * 0.34)}%`;
                        },
                        getTrackDetailsWithReleaseDate
                    );
                    uniqueTracks = (await deduplicateTracks(
                        tracksWithReleaseDates,
                        false,
                        false,
                        (progress) => { mainButton.innerText = `Dedup ${progress}%`; }
                    )).unique;
                } else if (sortType === "trueReleaseDate") {
                    const tracksWithTrueReleaseDates = await processTrueReleaseDatesConcurrently(
                        tracksWithPopularity,
                        (progress) => {
                            mainButton.innerText = `${60 + Math.floor(progress * 0.20)}%`;
                        }
                    );
                    uniqueTracks = (await deduplicateTracks(
                        tracksWithTrueReleaseDates,
                        false,
                        false,
                        (progress) => { mainButton.innerText = `Dedup ${progress}%`; }
                    )).unique;
                } else {
                    uniqueTracks = (await deduplicateTracks(
                        tracksWithPopularity,
                        false,
                        false,
                        (progress) => { mainButton.innerText = `Dedup ${progress}%`; }
                    )).unique;
                }

                sortedTracks = applyStandardSort(uniqueTracks, sortType);

                mainButton.innerText = "100%";

            } else {}

            if (actionType === 'queue') {
                await setQueueFromTracks(sortedTracks, sourceUri, sortType === 'shuffle' ? 'shuffle' : 'default');
            } else if (actionType === 'modify') {
                const playlistIdToModify = sourceUri.split(":")[2];
                const trackUris = sortedTracks.map((track) => track.uri);
                if (trackUris.length > 10000) {
                    showNotification("Playlist exceeded 10,000 tracks. Truncating to 10,000.", "warning");
                    trackUris.length = 10000;
                }
                await replacePlaylistTracks(playlistIdToModify, trackUris);

                let requestBody: { name?: string; description?: string } = {};
                if (preferences.changeDescriptionOnModify) {
                    let shouldUpdateDescription = true;
                    if (!preferences.overwriteCustomDescription) {
                        try {
                            const meta = await Spicetify.Platform.PlaylistAPI.getMetadata(sourceUri);
                            let currentDesc = meta.description || "";
                            if (currentDesc) {
                                const textArea = document.createElement("textarea");
                                textArea.innerHTML = currentDesc;
                                currentDesc = textArea.value;
                            }
                            if (currentDesc.trim() !== "" && !currentDesc.includes("BoxsMix")) {
                                shouldUpdateDescription = false;
                            }
                        } catch (e) {}
                    }
                    if (shouldUpdateDescription) {
                        requestBody.description = playlistDescription;
                    }
                }
                if (preferences.changeTitleOnModify) {
                    const sortTypeInfo = getSortTypeInfo(sortType);
                    requestBody.name = `${sourceName} (${sortTypeInfo.shortName})`;
                }

                if (Object.keys(requestBody).length > 0) {
                    try {
                        await Spicetify.Platform.PlaylistAPI.setAttributes(`spotify:playlist:${playlistIdToModify}`, requestBody);
                    } catch (e) {}
                }

                showNotification("Current playlist modified successfully!");
                const currentPathAfterSort = Spicetify.Platform.History.location.pathname;
                const tempPath = "/library";
                Spicetify.Platform.History.push(tempPath);
                await wait(500);
                Spicetify.Platform.History.push(currentPathAfterSort);
            } else if (actionType === 'create') {
                await createAndPopulatePlaylist(sortedTracks, playlistName, playlistDescription);
            }
        } catch (error) {
            console.error("Error executing genre filter action:", error);
            showNotification(error.message || `An error occurred while processing the playlist.`, true);
        } finally {
            if (typeof resetButtons === 'function') resetButtons();
            setLocalButtonsDisabled(false);
            if (mainButton) {
                if (actionType === 'queue') mainButton.innerText = "Add to Queue";
                else if (actionType === 'modify') mainButton.innerText = "Modify Current";
                else mainButton.innerText = "Create Playlist";
            }
        }
      };

      btnQueue?.addEventListener("click", () => executeAction('queue'));
      btnModify?.addEventListener("click", () => executeAction('modify'));
      btnCreate?.addEventListener("click", () => executeAction('create'));
  }

  return handleGenreFilter;
}
