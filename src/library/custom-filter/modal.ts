import { isRecord } from '../../spotify/storage.ts';
import { calendarIconSvg, infoIconSvg, removeIconSVG } from '../icons.ts';
import { firstNonempty, formatReleaseDate } from '../track-format.ts';
import { applyFilterAction, canModifyFilterSource } from './actions.ts';
import type { FilterAction } from './actions.ts';
import { showColumnManagementModal } from './column-modal.ts';
import { loadColumnLayout, STORAGE_KEY_COLUMN_LAYOUT } from './columns.ts';
import type { FilterColumn } from './columns.ts';
import { createFilterUpdates } from './filter-updates.ts';
import { compactIconSvg, normalIconSvg, restoreIconSVG } from './icons.ts';
import type { CustomFilterDependencies } from './modal-dependencies.ts';
import { CUSTOM_FILTER_OVERLAY_ID, renderCustomFilter } from './modal-markup.ts';
import {
    loadKeywords, saveKeywords, STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE,
    STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE, STORAGE_KEY_FILTER_ALBUM, STORAGE_KEY_FILTER_ARTIST,
    STORAGE_KEY_FILTER_TITLE, STORAGE_KEY_MATCH_WHOLE_WORD,
} from './settings.ts';
import { applyFilterRowSelection, markExcludedFilterRows } from './tracks.ts';
import type { FilterTrack, FilterTrackRow } from './tracks.ts';

export { CUSTOM_FILTER_OVERLAY_ID };

type ModalTrack = FilterTrackRow & {
    originalIndex?: number;
    albumTypeFormatted?: string;
    isLiked?: boolean;
    likedStr?: string;
    isTrashed?: boolean;
    trashedStr?: string;
    explicitStr?: string;
    trueAlbumName?: string;
    trueReleaseDate?: string | null;
    trueDiscNumber?: number;
    trueTrackNumber?: number;
};

type FilterOverlay = HTMLElement & { _cleanup?: () => void };
type FilterMode = 'all' | 'require' | 'exclude';
type SortDirection = 'none' | 'ascending' | 'descending';
type PageDirection = 'up' | 'down';
type RangeLimits = { min: number; max: number };
type RangeSlider = {
    updateGradient: (min: number | null, max: number | null) => void;
    valToPos: (value: number) => number;
};

function requireControl<T extends HTMLElement>(root: ParentNode, selector: string) {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`Missing custom filter control ${selector}`);
    return element;
}

function readSavedMap(readJson: () => string | null | undefined): Record<string, unknown> {
    try {
        const json = readJson();
        if (!json) return {};
        const value: unknown = JSON.parse(json);
        if (isRecord(value)) return value;
    } catch {
        return {};
    }
    return {};
}

function getFeature(track: FilterTrack, key: string) {
    const features: Record<string, number | string | null | undefined> | null | undefined = track.features;
    return features?.[key];
}

function getSortValue(track: ModalTrack, key: string) {
    const fields: Record<string, unknown> = track;
    const value = key.startsWith('features.') ? getFeature(track, key.slice('features.'.length)) : fields[key];
    return typeof value === 'string' || typeof value === 'number' ? value : undefined;
}

function getRangeValue(track: FilterTrack, type: string) {
    if (type === 'releaseDate' || type === 'addedAt') {
        const value = track[type];
        if (!value) return NaN;
        const date = new Date(value);
        return type === 'releaseDate'
            ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
            : Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    }
    if (type === 'durationMs') return Number(firstNonempty(track.durationMs) ?? 0);
    if (type === 'playCount') return parseInt(String(track.playCount), 10) || 0;
    if (type === 'popularity') return Number(firstNonempty(track.popularity) ?? 0);
    const feature = type.startsWith('features.') ? getFeature(track, type.slice('features.'.length)) : undefined;
    return Number(feature ?? 0);
}

function getBestTracksPerArtist(tracks: ReadonlyArray<FilterTrack>) {
    const bestByArtist = new Map<string, FilterTrack>();
    const score = (track: FilterTrack) =>
        track.playCount != null && track.playCount !== 'N/A'
            ? Number(track.playCount)
            : (firstNonempty(track.popularity) ?? 0);

    for (const track of tracks) {
        const artist = firstNonempty(track.artists?.[0]?.name, track.artistName) ?? 'Unknown Artist';
        const key = artist.toLowerCase().trim();
        const best = bestByArtist.get(key);
        if (!best || score(track) > score(best)) bestByArtist.set(key, track);
    }
    return Array.from(bestByArtist.values());
}

export async function showCustomFilterModal(
    tracks: Array<ModalTrack>,
    currentUri: string,
    dependencies: CustomFilterDependencies,
    { fetchPop = true }: { fetchPop?: boolean } = {}
) {
    const {
        uri: URI, storage: localStorage, readSpotifyStorage, columnFormats, saveSettings,
        metadata, playlists, playback, ui, format, isEnergyWaveShuffleEnabled,
        setProgress, showNotification,
    } = dependencies;
    const existing: FilterOverlay | null = document.getElementById(CUSTOM_FILTER_OVERLAY_ID);
    if (existing) {
        existing._cleanup?.();
        existing.remove();
    }

    const abortController = new AbortController();
    const { signal } = abortController;
    const isClosed = () => signal.aborted;

    const { sourceName } = await playlists.fetchSourceNameAndArtist(currentUri);

    const overlay: FilterOverlay = document.createElement("div");
    overlay.id = CUSTOM_FILTER_OVERLAY_ID;
    overlay.className = "boxsmix-font-scope";
    overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7); z-index: 2006;
        display: flex; justify-content: center; align-items: center;
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        box-sizing: border-box; padding: 20px 0;
        opacity: 0;
        transition: opacity 0.2s ease;
    `;

    const modalContainer = document.createElement("div");
    modalContainer.className = "custom-filter-modal boxsmix-modal-container boxsmix-font-scope";
    modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        z-index: 2007;
        width: clamp(850px, 92vw, 1260px) !important;
        max-width: 95vw !important;
        min-width: min(340px, 95vw) !important;
        height: 92vh;
        max-height: calc(100vh - 40px);
        flex-shrink: 0 !important;
        margin: auto !important;
        background-color: #121212 !important;
        color: var(--spice-text, #ffffff);
        border: 1px solid #333;
        display: flex;
        flex-direction: column;
        border-radius: 30px;
        box-shadow: 0 20px 50px rgba(0,0,0,0.6);
        overflow: hidden;
    `;

    const shadowRoot = modalContainer.attachShadow({ mode: 'open' });
    const control = <T extends HTMLElement>(selector: string) => requireControl<T>(shadowRoot, selector);

    tracks.forEach((t, i) => t.originalIndex = i);
    const originalTracks = [...tracks];
    let displayedTracks: Array<ModalTrack> = [];
    let startIndex = 0;
    let pageSize: number;
    const paginationThreshold = 20;
    let isFirstLoad = true;
    let isLastLoad = false;
    let matchWholeWord = false;
    let isCompactMode = localStorage.getItem(STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE) === "true";

    const activeRanges = new Map<string, RangeLimits>();
    const rangeSliders = new Map<HTMLElement, RangeSlider>();
    let activeNeedsDeferredPop = false;


    let followedDataLoaded = false;
    let followedArtistIds = new Set<string>();

    const likedInit = await metadata.getLikedSongs();
    const likedSongUris = new Set(likedInit.map(t => t.uri));
    const likedIsrcSet = await metadata.getLikedIsrcsSet(likedInit);

    const readTrashMap = (key: string) => readSavedMap(
        () => firstNonempty(readSpotifyStorage(key)) ?? localStorage.getItem(key)
    );
    const trashSongsMap = readTrashMap('TrashSongList');
    const trashArtistsMap = readTrashMap('TrashArtistList');

    tracks.forEach(track => {
        track.isRemovedByRange = false;
        track.isRemovedByKeyword = false;
        track.isRemoved = false;

        const typeRaw = (firstNonempty(track.albumType, track.album_type, track.track?.album?.album_type) ?? 'album').toLowerCase();
        track.albumTypeFormatted = typeRaw === 'ep' ? 'EP' : typeRaw.charAt(0).toUpperCase() + typeRaw.slice(1);

        let isLiked = likedSongUris.has(track.uri);
        if (!isLiked && track.track?.external_ids?.isrc) {
            if (likedIsrcSet.has(track.track.external_ids.isrc)) isLiked = true;
        }
        track.isLiked = isLiked;
        track.likedStr = isLiked ? 'Yes' : 'No';

        let isTrashed = false;
        if (trashSongsMap[track.uri]) isTrashed = true;
        if (!isTrashed && track.artistUris?.some(uri => uri && trashArtistsMap[uri])) isTrashed = true;
        track.isTrashed = isTrashed;
        track.trashedStr = isTrashed ? 'Yes' : 'No';

        track.explicitStr = track.explicit ? 'Explicit' : 'Clean';
    });

    let currentColumnLayout = loadColumnLayout(localStorage);

    function getHeadersHtml(layout: ReadonlyArray<FilterColumn>) {
        return layout.filter(col => col.visible).map(col => {
            if (col.id === "popularity" && !fetchPop) return '';


            if (col.id === "index") return `<th class="sticky-col index-col" data-sort-key="index">#</th>`;
            if (col.id === "titleArtist") {
                return `
                <th class="sticky-col title-col" data-sort-key="songTitle">Title</th>
                <th class="sticky-col artist-col" data-sort-key="allArtists">Artist</th>
            `;
            }
            if (col.id === "actions") return `<th class="sticky-col actions-col">Filter</th>`;
            if (col.id === "albumTypeFormatted") return `<th data-sort-key="${col.id}">Type</th>`;


            return `<th data-sort-key="${col.id}">${col.label}</th>`;
        }).join('');
    }

    const tableHeaders = getHeadersHtml(currentColumnLayout);

    let miniPlayer: ReturnType<CustomFilterDependencies['playback']['createMiniPlayerController']> | null = null;
    let currentPlayingUri = playback.getCurrentTrackUri();
    let observer: IntersectionObserver | null = null;
    let titleAlbumKeywords = new Set<string>();
    let artistKeywords = new Set<string>();
    let keepMatchingMode = false;
    let cfLikedMode: FilterMode = 'all';
    let cfExplicitMode: FilterMode = 'all';
    let cfFollowedMode: FilterMode = 'all';

    let cfLiveMode: FilterMode = 'all';
    let cfRemixMode: FilterMode = 'all';
    let cfAcousticMode: FilterMode = 'all';
    let cfInstrumentalMode: FilterMode = 'all';
    let cfReleaseTypes = new Set(['album', 'ep', 'single', 'compilation']);
    const cfSelectedKeys = new Set<string>();
    const cfPrimaryKeys = new Set<string>();
    let cfHarmonicMode = false;
    let cfRemoveDuplicates = false;
    let cfOnePerArtist = false;
    let cfRemoveTrashed = false;
    let calculationTimeout: ReturnType<typeof setTimeout> | undefined;
    let observerRefreshTimeout: ReturnType<typeof setTimeout>;
    const albumArtRetryTimers = new Set<ReturnType<typeof setTimeout>>();
    const requestedAlbumArt = new WeakSet<HTMLImageElement>();
    // Row edits made after a filter change take precedence over its pending calculation.
    const manuallyEditedRows = new Set<FilterTrackRow>();

    const filterUpdates = createFilterUpdates(async () => {
        try {
            await recomputeTrackFilters();
        } finally {
            clearTimeout(calculationTimeout);
        }
    }, signal);

    function calculateTotalDuration(trackList: ReadonlyArray<FilterTrack>) {
        let totalDurationMs = 0;
        trackList.forEach(track => {
            totalDurationMs += firstNonempty(track.durationMs) ?? 0;
        });
        return totalDurationMs;
    }

    function formatTotalDuration(totalMs: number) {
        const totalSeconds = Math.floor(totalMs / 1000);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        if (hours > 0) return `${hours}h ${minutes}m`;
        return `${minutes}m ${seconds}s`;
    }

    function updatePlaylistStats(isCalculating = false) {
        const totalTracks = tracks.length;
        const displayedTracksCount = tracks.filter(track => !track.isRemoved).length;
        const totalDuration = calculateTotalDuration(tracks);
        const displayedDuration = calculateTotalDuration(tracks.filter(track => !track.isRemoved));
        const hasDeferred = ((activeNeedsDeferredPop));

        const statsContainer = shadowRoot.querySelector<HTMLElement>(".playlist-stats-container");
        if (statsContainer) {
            const countDisplay = isCalculating ? `<div class="sp-spinner-loader" style="width: 16px; height: 16px; border-width: 2px; display: inline-block;"></div>` : displayedTracksCount;
            const durationDisplay = isCalculating ? `<div class="sp-spinner-loader" style="width: 14px; height: 14px; border-width: 2px; display: inline-block;"></div>` : formatTotalDuration(displayedDuration);

            statsContainer.innerHTML = `
                ${hasDeferred ? `<span class="tooltip-container" style="display: inline-flex; align-self: center; cursor: help; font-size: 16px; top: -2px;">\u26A0\uFE0F<span class="custom-tooltip" style="bottom: 140%; max-width: 200px; text-align: center;">Some filters apply during creation. Final size may vary.</span></span>` : ''}
                <div style="display: flex; align-items: baseline; gap: 4px;">
                    <span style="display: inline-flex; align-items: center; justify-content: flex-end; min-width: 48px; text-align: right; font-size: 18px; font-weight: 800; color: ${displayedTracksCount > 0 || isCalculating ? '#1ed760' : '#f15e6c'}; font-variant-numeric: tabular-nums; line-height: 1;">${countDisplay}</span>
                    <span style="font-size: 13px; font-weight: 700; color: #b3b3b3;">/ ${totalTracks} tracks</span>
                </div>
                <div style="width: 1px; height: 16px; background-color: rgba(255,255,255,0.2); margin: 0 12px;"></div>
                <div style="display: flex; align-items: baseline; gap: 4px; color: #b3b3b3;">
                    <span style="display: inline-flex; align-items: center; justify-content: flex-end; min-width: 65px; text-align: right; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; color: #fff;">${durationDisplay}</span>
                    <span style="font-size: 12px; font-weight: 500; opacity: 0.7;">/ ${formatTotalDuration(totalDuration)}</span>
                </div>
            `;
        }
    }

    function loadAlbumArt(track: FilterTrack, imgElement: HTMLImageElement, maxRetries = 3, baseDelay = 200) {
        if (isClosed() || imgElement.style.opacity === '1') {
            return;
        }

        const cached = metadata.getCachedSpotifyImage(track.uri);
        if (cached) {
            imgElement.src = cached;
            imgElement.style.opacity = '1';
            return;
        }

        if (requestedAlbumArt.has(imgElement)) return;
        requestedAlbumArt.add(imgElement);
        let attempt = 0;
        const scheduleRetry = (delay: number) => {
            if (isClosed()) return;
            const timer = setTimeout(() => {
                albumArtRetryTimers.delete(timer);
                void attemptLoad();
            }, delay);
            albumArtRetryTimers.add(timer);
        };

        const attemptLoad = async () => {
            if (isClosed()) return;
            try {
                const { status, sources } = await metadata.fetchCoverArt(track.uri);
                if (isClosed()) return;
                if (status === 429) {
                    attempt++;
                    if (attempt <= maxRetries) {
                        const waitTime = baseDelay * Math.pow(2, attempt - 1);
                        console.warn(`Rate limit hit for track ${track.uri}, retrying in ${waitTime}ms (attempt ${attempt}/${maxRetries})`);
                        scheduleRetry(waitTime);
                    }
                    return;
                }

                if (sources?.length) {
                    let bestSource: (typeof sources)[number] | undefined;
                    for (const source of sources) {
                        if (source.width >= 40 && source.height >= 40) {
                            if (!bestSource || source.width < bestSource.width) {
                                bestSource = source;
                            }
                        }
                    }
                    const albumArtSrc = (bestSource ?? sources[sources.length - 1]).url;
                    if (!albumArtSrc) return;

                    const tempImage = new Image();
                    tempImage.onload = () => {
                        if (isClosed()) return;
                        metadata.cacheSpotifyImage(track.uri, albumArtSrc);
                        imgElement.src = albumArtSrc;
                        imgElement.style.opacity = '1';
                    };
                    tempImage.onerror = () => {
                        attempt++;
                        if (attempt <= maxRetries) {
                            console.warn(`Failed to load image for track ${track.uri}, retrying (${attempt}/${maxRetries})`);
                            const waitTime = baseDelay * Math.pow(2, attempt - 1);
                            scheduleRetry(waitTime);
                        }
                    };
                    tempImage.src = albumArtSrc;
                } else {
                    console.warn(`No image sources found for track ${track.uri}`);
                }
            } catch {
                attempt++;
                if (attempt <= maxRetries) {
                    const waitTime = baseDelay * Math.pow(2, attempt - 1);
                    scheduleRetry(waitTime);
                }
            }
        };

        void attemptLoad();
    }

    function generateTableRows(tracksToDisplay: ReadonlyArray<ModalTrack>) {
        return tracksToDisplay.map((track, index) => {
            const displayedIndex = startIndex + index;
            const originalIndex = track.originalIndex ?? originalTracks.findIndex(t => t.uri === track.uri);
            const isPlaying = currentPlayingUri && track.uri === currentPlayingUri;

            let row = `<tr data-track-uri="${track.uri}" data-row-index="${originalIndex}" class="${track.isRemoved ? 'removed' : ''} ${isPlaying ? 'is-playing' : ''}">`;

            currentColumnLayout.filter(col => col.visible).forEach(col => {
                if (col.id === "popularity" && !fetchPop) return;


                if (col.id === "index") {
                    row += `<td class="sticky-col index-col">${displayedIndex + 1}</td>`;
                } else if (col.id === "titleArtist") {
                    const title = firstNonempty(track.songTitle) ?? track.name;
                    row += `
                    <td class="sticky-col title-col">
                        <div class="song-info">
                            <div class="main-image-container">
                                <img aria-hidden="false" draggable="false" loading="eager" src="/api/placeholder/40/40" alt="" class="main-image-image2 main-trackList-rowImage" width="40" height="40" style="border-radius: 4px; opacity: 0;" data-track-uri="${track.uri}" />
                            </div>
                            <div class="song-title-artist-wrapper">
                                <span class="song-title text-overflow" title="${format.escapeHtml(title)}">${format.escapeHtml(title)}</span>
                                <span class="track-item-artist-sub text-overflow" title="${format.escapeHtml(track.allArtists)}">${format.escapeHtml(track.allArtists)}</span>
                            </div>
                        </div>
                    </td>
                    <td class="sticky-col artist-col">
                        <span class="text-overflow" title="${format.escapeHtml(track.allArtists)}">${format.escapeHtml(track.allArtists)}</span>\x20
                    </td>`;
                } else if (col.id === "albumName") {
                    row += `<td data-col="albumName"><span class="text-overflow" title="${format.escapeHtml(track.albumName)}">${format.escapeHtml(track.albumName)}</span></td>`;
                } else if (col.id === "albumTypeFormatted") {
                    row += `<td class="center-text" data-col="albumTypeFormatted">${format.escapeHtml(track.albumTypeFormatted)}</td>`;
                } else if (col.id === "releaseDate") {
                    row += `<td class="center-text" data-col="releaseDate">${track.releaseDate ? formatReleaseDate(track.releaseDate, columnFormats.releaseDate) : "N/A"}</td>`;
                } else if (col.id === "durationMs") {
                    row += `<td class="center-text" data-col="durationMs">${format.duration(track.durationMs)}</td>`;
                } else if (col.id === "playCount") {
                    const pcVal = metadata.getPlayCountSortValue(track);
                    row += `<td class="center-text" data-col="playCount">${pcVal === null ? "N/A" : (pcVal === 0 ? "&lt;1,000" : Number(pcVal).toLocaleString())}</td>`;
                } else if (col.id === "popularity") {
                    row += `<td class="center-text" data-col="popularity">${track.popularity ?? "N/A"}</td>`;
                } else if (col.id === "likedStr") {
                    row += `<td class="center-text" data-col="likedStr">${track.likedStr}</td>`;
                } else if (col.id === "trashedStr") {
                    row += `<td class="center-text" data-col="trashedStr">${track.trashedStr}</td>`;
                } else if (col.id === "addedAt") {
                    row += `<td class="center-text" data-col="addedAt">${format.dateAdded(track.addedAt)}</td>`;
                } else if (col.id === "explicitStr") {
                    row += `<td class="center-text" data-col="explicitStr">${track.explicitStr}</td>`;
                } else if (col.id === "features.tempo") {
                    row += `<td class="center-text" data-col="${col.id}">${track.features?.tempo ? Math.round(track.features.tempo) : "N/A"}</td>`;
                } else if (col.id === "features.key") {
                    let keyStr = "N/A";
                    if (track.features?.key_raw !== undefined && track.features.key_raw !== -1) {
                        keyStr = format.key(track.features.key_raw, track.features.mode, columnFormats.key, track.features.camelot);
                    }
                    row += `<td class="center-text" data-col="${col.id}">${format.escapeHtml(keyStr)}</td>`;
                } else if (col.id === "features.loudness") {
                    const loud = track.features?.loudness;
                    row += `<td class="center-text" data-col="${col.id}">${loud !== null && loud !== undefined ? loud.toFixed(1) + " dB" : "N/A"}</td>`;
                } else if (col.id.startsWith("features.")) {
                    const val = getFeature(track, col.id.slice('features.'.length));
                    row += `<td class="center-text" data-col="${col.id}">${val !== null && val !== undefined ? val + "%" : "N/A"}</td>`;
                } else if (col.id === "actions") {
                    row += `
                    <td class="sticky-col actions-col">
                        <button class="remove-button" data-track-uri="${track.uri}">
                            ${track.isRemoved ? restoreIconSVG : removeIconSVG}
                        </button>
                    </td>`;
                }
            });

            row += `</tr>`;
            return row;
        }).join('');
    }

    function loadMore(direction: PageDirection) {
        if (direction === 'down' && !isLastLoad) {
            startIndex += pageSize;
            if (startIndex + pageSize >= tracks.length) {
                isLastLoad = true;
            }
            isFirstLoad = false;
        } else if (direction === 'up' && !isFirstLoad) {
            startIndex -= pageSize;
            if (startIndex <= 0) {
                startIndex = 0;
                isFirstLoad = true;
            }
            isLastLoad = false;
        }

        displayedTracks = tracks.slice(startIndex, startIndex + pageSize);

        if (tracks.length <= startIndex + pageSize + paginationThreshold) {
            isLastLoad = true;
            displayedTracks = tracks.slice(startIndex, tracks.length);
        }

        updateTable(displayedTracks);

        const playlistWrapper = shadowRoot.querySelector<HTMLElement>(".playlist-wrapper");
        if (playlistWrapper) {
            if (direction === 'down') {
                playlistWrapper.scrollTop = 0;
            } else {
                playlistWrapper.scrollTop = playlistWrapper.scrollHeight;
            }
        }
    }

    function generateLoadMoreRow(direction: PageDirection) {
        const row = document.createElement("tr");
        row.className = `load-more-row load-more-row-${direction}`;
        row.innerHTML = `<td colspan="100%" class="load-more-cell">. . . Load More . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . Load More . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . Load More . . .</td>`;

        row.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            loadMore(direction);
        });

        return row;
    }

    function sortTracks(tracksToSort: ReadonlyArray<ModalTrack>, sortKey: string | null, direction: SortDirection) {
        const sortedTracks = [...tracksToSort];
        if (!sortKey || direction === 'none') return sortedTracks;

        if (sortKey === 'index') {
            sortedTracks.sort((a, b) => {
                const difference = (a.originalIndex ?? 0) - (b.originalIndex ?? 0);
                return direction === 'ascending' ? difference : -difference;
            });
            return sortedTracks;
        }

        const isStringField = ['songTitle', 'allArtists', 'albumName', 'albumTypeFormatted', 'likedStr', 'trashedStr', 'explicitStr', 'features.key'].includes(sortKey);

        sortedTracks.sort((a, b) => {
            if (sortKey === 'releaseDate' || sortKey === 'trueReleaseDate' || sortKey === 'addedAt') {
                const dateA = a[sortKey] ? new Date(a[sortKey]).getTime() : (direction === 'ascending' ? Infinity : -Infinity);
                const dateB = b[sortKey] ? new Date(b[sortKey]).getTime() : (direction === 'ascending' ? Infinity : -Infinity);

                if (dateA !== dateB) {
                    return direction === 'ascending' ? dateA - dateB : dateB - dateA;
                }

                if (sortKey === 'addedAt') return 0;

                const useTrueDate = sortKey === 'trueReleaseDate';
                const albumA = (firstNonempty(useTrueDate ? a.trueAlbumName : undefined, a.albumName) ?? '').toLowerCase();
                const albumB = (firstNonempty(useTrueDate ? b.trueAlbumName : undefined, b.albumName) ?? '').toLowerCase();
                const albumCompare = albumA.localeCompare(albumB);
                if (albumCompare !== 0) return direction === 'ascending' ? albumCompare : -albumCompare;

                const discNumA = firstNonempty(useTrueDate ? a.trueDiscNumber : undefined, a.discNumber) ?? 1;
                const discNumB = firstNonempty(useTrueDate ? b.trueDiscNumber : undefined, b.discNumber) ?? 1;
                if (discNumA !== discNumB) return direction === 'ascending' ? Number(discNumA) - Number(discNumB) : Number(discNumB) - Number(discNumA);

                const trackNumA = (useTrueDate ? a.trueTrackNumber : undefined) ?? firstNonempty(a.trackNumber) ?? 0;
                const trackNumB = (useTrueDate ? b.trueTrackNumber : undefined) ?? firstNonempty(b.trackNumber) ?? 0;
                return direction === 'ascending' ? Number(trackNumA) - Number(trackNumB) : Number(trackNumB) - Number(trackNumA);
            }

            if (sortKey === 'playCount') {
                return format.compareNullableNumeric(metadata.getPlayCountSortValue(a), metadata.getPlayCountSortValue(b), direction === 'ascending');
            }

            const valueA = getSortValue(a, sortKey);
            const valueB = getSortValue(b, sortKey);
            if (isStringField) {
                const textA = String(valueA ?? '');
                const textB = String(valueB ?? '');
                return direction === 'ascending' ? textA.localeCompare(textB) : textB.localeCompare(textA);
            }

            const parseSortNum = (val: ReturnType<typeof getSortValue>) => {
                if (val === "N/A" || val === undefined) return null;
                const n = Number(val);
                if (!Number.isFinite(n)) return null;

                if (sortKey === 'features.tempo' && n <= 0) return null;
                return n;
            };
            return format.compareNullableNumeric(parseSortNum(valueA), parseSortNum(valueB), direction === 'ascending');
        });
        return sortedTracks;
    }

    function setupIntersectionObserver() {
        if (isClosed()) return;
        if (observer) {
            observer.disconnect();
        }

        const observerCallback: IntersectionObserverCallback = (entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    const row = entry.target;
                    const img = row.querySelector<HTMLImageElement>('img[data-track-uri]');
                    if (!img) return;

                    const trackUri = img.dataset.trackUri;
                    const track = originalTracks.find(t => t.uri === trackUri);
                    if (track) {
                        loadAlbumArt(track, img);
                    }
                }
            });
        };

        observer = new IntersectionObserver(observerCallback, {
            root: shadowRoot.querySelector<HTMLElement>('.playlist-wrapper'),
            rootMargin: '1200px 0px',
            threshold: 0.1
        });

        const rows = tableBody.querySelectorAll('tr[data-track-uri]');
        for (const row of rows) observer.observe(row);

        const visibleImages = tableBody.querySelectorAll<HTMLImageElement>('img[data-track-uri][style="opacity: 0;"]');
        visibleImages.forEach(img => {
            const trackUri = img.dataset.trackUri;
            const track = originalTracks.find(t => t.uri === trackUri);
            if (track) loadAlbumArt(track, img);
        });
    }

    function updateTable(updatedTracks: ReadonlyArray<ModalTrack>) {
        tableBody.innerHTML = generateTableRows(updatedTracks);
        setupIntersectionObserver();

        if (!isFirstLoad) {
            tableBody.prepend(generateLoadMoreRow("up"));
        }

        if (!isLastLoad) {
            const bottomLoadMoreRow = generateLoadMoreRow("down");
            tableBody.appendChild(bottomLoadMoreRow);
        }
      updatePlaylistStats();
    }

    function calculateMinMax(sourceTracks: ReadonlyArray<FilterTrack>, filterType: string) {
        if (filterType === 'popularity' && !fetchPop) return { min: 0, max: 100, visualMin: 0, visualMax: 100, isLog: false };

        if (sourceTracks.length === 0) return { min: 0, max: 0, visualMin: 0, visualMax: 0, isLog: false };
        const isDate = filterType === 'releaseDate' || filterType === 'addedAt';
        const isLog = filterType === 'playCount';
        const values: Array<number> = [];
        for (const track of sourceTracks) {
            const value = isLog ? parseInt(String(track.playCount)) || 0 : getRangeValue(track, filterType);
            if (!isDate || !Number.isNaN(value)) values.push(value);
        }
        if (values.length === 0) {
            const now = new Date();
            const min = Date.UTC(now.getFullYear() - 5, 0, 1);
            const max = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
            return { min, max, visualMin: min, visualMax: max, isLog: false };
        }

        const min = Math.min(...values);
        const max = Math.max(...values);
        let visualMin = min;
        let visualMax = max;

        if ((isDate || filterType === 'durationMs') && values.length > 10) {
            values.sort((a, b) => a - b);
            const p02 = values[Math.floor(values.length * 0.02)];
            const p98 = values[Math.floor(values.length * 0.98)];
            const range = max - min;
            if (range > 0) {
                if (p02 - min > range * 0.15) visualMin = p02;
                if (max - p98 > range * 0.15) visualMax = p98;
            }
        }

        return { min, max, visualMin, visualMax, isLog };
    }

    function formatNumber(number: number, isMin: boolean, filterType: string) {
        if (Number.isNaN(number)) return "";
        if (filterType === 'releaseDate' || filterType === 'addedAt') {
            const date = new Date(number);
            const month = (date.getUTCMonth() + 1).toString().padStart(2, '0');
            const day = date.getUTCDate().toString().padStart(2, '0');
            const year = date.getUTCFullYear();
            return `${year}-${month}-${day}`;
        } else if (filterType === 'durationMs') {
            return format.duration(number);
        } else if (filterType === 'playCount') {
            if (number >= 1000000000) {
                return (isMin ? Math.floor(number / 10000000) / 100 : Math.ceil(number / 10000000) / 100) + "B";
            } else if (number >= 1000000) {
                return (isMin ? Math.floor(number / 10000) / 100 : Math.ceil(number / 10000) / 100) + "M";
            } else if (number >= 1000) {
                return (isMin ? Math.floor(number / 10) / 100 : Math.ceil(number / 10) / 100) + "k";
            }
            return Math.round(number).toString();
        }
        return Math.round(number).toString();
    }

    function parseFormattedNumber(formattedNumber: string) {
        if (!formattedNumber) return 0;
        formattedNumber = formattedNumber.trim();

        if (formattedNumber.includes('-') || formattedNumber.includes('/')) {
            const ts = format.parseDateFilterString(formattedNumber, false);
            if (!isNaN(ts)) return ts;
        }

        const durationMatch = /^(\d+):(\d+)$/.exec(formattedNumber);
        if (durationMatch) {
            const minutes = parseInt(durationMatch[1]);
            const seconds = parseInt(durationMatch[2]);
            return minutes * 60000 + seconds * 1000;
        }

        const match = /^([0-9.]+)([BMK])?$/i.exec(formattedNumber);
        if (!match) return 0;

        const numberPart = parseFloat(match[1]);
        const suffix = match[2]?.toUpperCase();

        if (isNaN(numberPart)) return 0;

        switch (suffix) {
            case "B": return numberPart * 1000000000;
            case "M": return numberPart * 1000000;
            case "K": return numberPart * 1000;
            default: return numberPart;
        }
    }

    const setSegmentedValue = (id: string, val: FilterMode) => {
        const group = shadowRoot.querySelector<HTMLElement>(`#${id}`);
        if (!group) return;
        group.querySelectorAll<HTMLElement>('.segment-btn').forEach(b => b.classList.remove('active'));
        const target = group.querySelector<HTMLElement>(`.segment-btn[data-value="${val}"]`);
        if (target) target.classList.add('active');
    };

    function updateSummary() {
        const summaryWrapper = shadowRoot.querySelector<HTMLElement>('#filter-summary-content');
        if (!summaryWrapper) return;
        const badges: Array<{ text: string; clear: () => void }> = [];

        if (cfLikedMode === 'require') badges.push({ text: 'Only Liked', clear: () => { cfLikedMode = 'all'; setSegmentedValue('cf-liked-control', 'all'); debouncedUpdateTrackFilters(); } });
        else if (cfLikedMode === 'exclude') badges.push({ text: 'Exclude Liked', clear: () => { cfLikedMode = 'all'; setSegmentedValue('cf-liked-control', 'all'); debouncedUpdateTrackFilters(); } });

        if (cfFollowedMode === 'require') badges.push({ text: 'Only Followed', clear: () => { cfFollowedMode = 'all'; setSegmentedValue('cf-followed-control', 'all'); debouncedUpdateTrackFilters(); } });
        else if (cfFollowedMode === 'exclude') badges.push({ text: 'Exclude Followed', clear: () => { cfFollowedMode = 'all'; setSegmentedValue('cf-followed-control', 'all'); debouncedUpdateTrackFilters(); } });


        if (cfLiveMode === 'require') badges.push({ text: 'Only Live', clear: () => { cfLiveMode = 'all'; setSegmentedValue('cf-live-control', 'all'); debouncedUpdateTrackFilters(); } });
        else if (cfLiveMode === 'exclude') badges.push({ text: 'Exclude Live', clear: () => { cfLiveMode = 'all'; setSegmentedValue('cf-live-control', 'all'); debouncedUpdateTrackFilters(); } });

        if (cfRemixMode === 'require') badges.push({ text: 'Only Remix', clear: () => { cfRemixMode = 'all'; setSegmentedValue('cf-remix-control', 'all'); debouncedUpdateTrackFilters(); } });
        else if (cfRemixMode === 'exclude') badges.push({ text: 'Exclude Remix', clear: () => { cfRemixMode = 'all'; setSegmentedValue('cf-remix-control', 'all'); debouncedUpdateTrackFilters(); } });

        if (cfAcousticMode === 'require') badges.push({ text: 'Only Acoustic', clear: () => { cfAcousticMode = 'all'; setSegmentedValue('cf-acoustic-control', 'all'); debouncedUpdateTrackFilters(); } });
        else if (cfAcousticMode === 'exclude') badges.push({ text: 'Exclude Acoustic', clear: () => { cfAcousticMode = 'all'; setSegmentedValue('cf-acoustic-control', 'all'); debouncedUpdateTrackFilters(); } });

        if (cfInstrumentalMode === 'require') badges.push({ text: 'Only Instrumental', clear: () => { cfInstrumentalMode = 'all'; setSegmentedValue('cf-instrumental-control', 'all'); debouncedUpdateTrackFilters(); } });
        else if (cfInstrumentalMode === 'exclude') badges.push({ text: 'Exclude Instrumental', clear: () => { cfInstrumentalMode = 'all'; setSegmentedValue('cf-instrumental-control', 'all'); debouncedUpdateTrackFilters(); } });

        if (cfExplicitMode === 'require') badges.push({ text: 'Only Explicit', clear: () => { cfExplicitMode = 'all'; setSegmentedValue('cf-explicit-control', 'all'); debouncedUpdateTrackFilters(); } });
        else if (cfExplicitMode === 'exclude') badges.push({ text: 'Exclude Explicit', clear: () => { cfExplicitMode = 'all'; setSegmentedValue('cf-explicit-control', 'all'); debouncedUpdateTrackFilters(); } });

        if (cfReleaseTypes.size > 0 && cfReleaseTypes.size < 4) {
            const types = Array.from(cfReleaseTypes).map(t => t.charAt(0).toUpperCase() + t.slice(1) + 's').join(', ');
            badges.push({
                text: `Release Type: ${types}`,
                clear: () => {
                    cfReleaseTypes = new Set(['album', 'ep', 'single', 'compilation']);
                    shadowRoot.querySelectorAll<HTMLElement>('#cf-release-types .pill-btn').forEach(b => b.classList.add('active'));
                    debouncedUpdateTrackFilters();
                }
            });
        }

        if (cfSelectedKeys.size > 0) {
            badges.push({
                text: `Key: ${Array.from(cfSelectedKeys).join(', ')}`,
                clear: () => {
                    cfSelectedKeys.clear();
                    cfPrimaryKeys.clear();
                    shadowRoot.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(b => b.classList.remove('active', 'harmonic-active'));
                    debouncedUpdateTrackFilters();
                }
            });
        }

        if (cfRemoveDuplicates) badges.push({ text: 'Remove Duplicates', clear: () => { cfRemoveDuplicates = false; control<HTMLInputElement>('#cf-remove-duplicates').checked = false; debouncedUpdateTrackFilters(); } });
        if (cfOnePerArtist) badges.push({ text: 'One per Artist', clear: () => { cfOnePerArtist = false; control<HTMLInputElement>('#cf-one-per-artist').checked = false; debouncedUpdateTrackFilters(); } });
        if (cfRemoveTrashed) badges.push({ text: 'Remove Trashed', clear: () => { cfRemoveTrashed = false; control<HTMLInputElement>('#cf-remove-trashed').checked = false; debouncedUpdateTrackFilters(); } });

        if (rangeFilterToggle.checked) {
            shadowRoot.querySelectorAll<HTMLElement>('.range-filter-block').forEach(block => {
                if (block.dataset.disabled === "true") return;

                const type = block.dataset.filterType;
                if (!type) return;
                const isDeferred = block.dataset.deferred === 'true';
                const inputMin = requireControl<HTMLInputElement>(block, '.min-val');
                const inputMax = requireControl<HTMLInputElement>(block, '.max-val');

                if (isDeferred) {
                    const minStr = inputMin.value.trim();
                    const maxStr = inputMax.value.trim();

                    if (minStr || maxStr) {
                        const label = requireControl(block, '.range-filter-title').textContent;
                        badges.push({
                            text: `${label}: ${minStr || '0'} - ${maxStr || 'Max'}`,
                            clear: () => {
                                inputMin.value = '';
                                inputMax.value = '';
                                debouncedUpdateTrackFilters();
                            }
                        });
                    }
                } else {
                    const sMin = requireControl<HTMLInputElement>(block, '.slider-min');
                    const sMax = requireControl<HTMLInputElement>(block, '.slider-max');

                    const rawMin = parseFloat(block.dataset.rawMin ?? '');
                    const rawMax = parseFloat(block.dataset.rawMax ?? '');
                    const currentMin = parseFloat(sMin.dataset.realValue ?? '');
                    const currentMax = parseFloat(sMax.dataset.realValue ?? '');

                    if (currentMin > rawMin || currentMax < rawMax) {
                        const label = requireControl(block, '.range-filter-title').textContent;

                        badges.push({
                            text: `${label}: ${inputMin.value} - ${inputMax.value}`,
                            clear: () => {
                                sMin.value = String(0);
                                sMax.value = String(1000);
                                sMin.dataset.realValue = String(rawMin);
                                sMax.dataset.realValue = String(rawMax);
                                inputMin.value = formatNumber(rawMin, true, type);
                                inputMax.value = formatNumber(rawMax, false, type);

                                rangeSliders.get(block)?.updateGradient(null, null);

                                debouncedUpdateTrackFilters();
                            }
                        });
                    }
                }
            });
        }

        if (keywordFilterToggle.checked) {
            const mode = keepMatchingMode ? 'Keep' : 'Exclude';

            if (titleAlbumKeywords.size > 0) {
                const titleOn = titleToggle.checked;
                const albumOn = albumToggle.checked;
                let target = "";
                if (titleOn && albumOn) target = "Title/Album";
                else if (titleOn) target = "Title";
                else if (albumOn) target = "Album";

                if (target) {
                    badges.push({
                        text: `${mode} ${titleAlbumKeywords.size} ${target} keyword(s)`,
                        clear: () => {
                            titleAlbumKeywords.clear();
                            control("#titleAlbumKeywords .keyword-tags-container").innerHTML = "";
                            persistKeywords();
                            debouncedUpdateTrackFilters();
                        }
                    });
                }
            }

            if (artistKeywords.size > 0 && artistToggle.checked) {
                badges.push({
                    text: `${mode} ${artistKeywords.size} Artist keyword(s)`,
                    clear: () => {
                        artistKeywords.clear();
                        control("#artistKeywords .keyword-tags-container").innerHTML = "";
                        persistKeywords();
                        debouncedUpdateTrackFilters();
                    }
                });
            }
        }

        summaryWrapper.innerHTML = '';
        const resetAllBtn = shadowRoot.querySelector<HTMLButtonElement>('#resetAllFiltersBtn');
        if (badges.length === 0) {
            summaryWrapper.innerHTML = `<div style="color: #888; font-style: italic; font-size: 13px; height: 26px; display: flex; align-items: center; margin: 0;">No active filters.</div>`;
            if (resetAllBtn) resetAllBtn.style.display = 'none';
        } else {
            if (resetAllBtn) resetAllBtn.style.display = 'block';
            badges.forEach(b => {
                const badge = document.createElement("span");
                badge.className = "summary-badge";
                badge.innerHTML = `${b.text} <span class="badge-remove" style="margin-left: 6px; cursor: pointer; opacity: 0.7;" title="Remove Filter">&times;</span>`;
                const removeBtn = requireControl(badge, '.badge-remove');
                removeBtn.addEventListener('click', () => { b.clear(); });
                removeBtn.addEventListener('mouseenter', function() { this.style.opacity = '1'; });
                removeBtn.addEventListener('mouseleave', function() { this.style.opacity = '0.7'; });
                summaryWrapper.appendChild(badge);
            });
        }
    }

    function persistKeywords() {
        if (isClosed()) return;
        saveKeywords(localStorage, titleAlbumKeywords, artistKeywords);
    }

    function onKeywordsChanged() {
        persistKeywords();
        updateTrackFilters();
    }

    function reportFilterUpdateError(error: unknown) {
        console.error("Error updating custom filter:", error);
    }

    function updateTrackFilters() {
        manuallyEditedRows.clear();
        void filterUpdates.update().catch(reportFilterUpdateError);
    }

    async function recomputeTrackFilters() {
        if (isClosed()) return;
        const keywordFilterEnabled = keywordFilterToggle.checked;
        const keepMatching = keepMatchingMode;
        const filterTitle = titleToggle.checked;
        const filterAlbum = albumToggle.checked;
        const filterArtist = artistToggle.checked;
        const rangeFilterEnabled = rangeFilterToggle.checked;

        if (cfRemoveDuplicates || cfOnePerArtist || cfLikedMode !== 'all' || cfFollowedMode !== 'all' || cfRemoveTrashed) {
            calculationTimeout = setTimeout(() => updatePlaylistStats(true), 250);
        }

        if (cfFollowedMode !== 'all' && !followedDataLoaded) {
            const followed = await metadata.getAllFollowedArtists();
            if (isClosed()) return;
            followedArtistIds = new Set(followed.map(a => a.id));
            followedDataLoaded = true;
        }

        activeRanges.clear();
        if (rangeFilterEnabled) {
            shadowRoot.querySelectorAll<HTMLElement>('.range-filter-block').forEach(block => {
                const type = block.dataset.filterType;
                if (!type || block.dataset.disabled === 'true') return;
                const isDeferred = block.dataset.deferred === 'true';

                if (isDeferred) {
                    const inputMin = requireControl<HTMLInputElement>(block, '.min-val');
                    const inputMax = requireControl<HTMLInputElement>(block, '.max-val');
                    const minStr = inputMin.value.trim();
                    const maxStr = inputMax.value.trim();

                    if (minStr !== "" || maxStr !== "") {
                        activeRanges.set(type, {
                            min: minStr !== "" ? parseFormattedNumber(minStr) : 0,
                            max: maxStr !== "" ? parseFormattedNumber(maxStr) : Infinity
                        });
                    }
                } else {
                    const sMin = requireControl<HTMLInputElement>(block, '.slider-min');
                    const sMax = requireControl<HTMLInputElement>(block, '.slider-max');

                    const rawMin = parseFloat(block.dataset.rawMin ?? '');
                    const rawMax = parseFloat(block.dataset.rawMax ?? '');
                    const currentMin = parseFloat(sMin.dataset.realValue ?? '');
                    const currentMax = parseFloat(sMax.dataset.realValue ?? '');

                    if (currentMin > rawMin || currentMax < rawMax) {
                        activeRanges.set(type, {
                            min: currentMin,
                            max: currentMax
                        });
                    }
                }
            });
        }

        let needsDeferredPop = false;


        tracks.forEach((track) => {
            track.isRemovedByRange = false;
            track.isRemovedByKeyword = false;
            track.isRemovedByStatus = false;

            if (rangeFilterEnabled) {
                for (const [type, limits] of activeRanges) {
                    if (type === 'popularity' && !fetchPop) {
                        needsDeferredPop = true;
                        continue;
                    }


                    const trackValue = getRangeValue(track, type);
                    if (Number.isNaN(trackValue) || trackValue < limits.min || trackValue > limits.max) {
                        track.isRemovedByRange = true;
                        break;
                    }
                }
            }

            if (keywordFilterEnabled && !track.isRemovedByRange) {
                if (titleAlbumKeywords.size === 0 && artistKeywords.size === 0) {
                    track.isRemovedByKeyword = false;
                } else {
                    const titleAlbumMatch =
                        titleAlbumKeywords.size === 0
                            ? null
                            : [...titleAlbumKeywords].some((keyword) => {
                                const regex = matchWholeWord
                                    ? new RegExp(`\\b${format.escapeRegExp(keyword)}\\b`, "i")
                                    : new RegExp(format.escapeRegExp(keyword), "i");
                                return (
                                    (filterTitle && regex.test(firstNonempty(track.songTitle, track.name) ?? '')) ||
                                    (filterAlbum && regex.test(firstNonempty(track.albumName, track.track?.album?.name) ?? ''))
                                );
                            });

                    const artistMatch =
                        artistKeywords.size === 0
                            ? null
                            : [...artistKeywords].some((keyword) => {
                                const regex = matchWholeWord
                                    ? new RegExp(`\\b${format.escapeRegExp(keyword)}\\b`, "i")
                                    : new RegExp(format.escapeRegExp(keyword), "i");
                                return filterArtist && regex.test(
                                    firstNonempty(track.allArtists, track.artistName) ?? track.artists?.map(a => a.name).join(', ') ?? ''
                                );
                            });

                    if (keepMatching) {
                        track.isRemovedByKeyword = !(
                            (titleAlbumMatch === true || titleAlbumMatch === null) &&
                            (artistMatch === true || artistMatch === null)
                        );
                    } else {
                        track.isRemovedByKeyword =
                            titleAlbumMatch === true || artistMatch === true;
                    }
                }
            }

            if (!track.isRemovedByRange && !track.isRemovedByKeyword) {
                const rawTrackName = firstNonempty(track.songTitle, track.name) ?? '';
                const isLive = metadata.versionPatterns.live.test(rawTrackName);
                const isRemix = metadata.versionPatterns.remix.test(rawTrackName);
                const isAcoustic = metadata.versionPatterns.acoustic.test(rawTrackName);
                const isInstrumental = metadata.versionPatterns.instrumental.test(rawTrackName);

                if (cfLiveMode === 'exclude' && isLive) track.isRemovedByStatus = true;
                if (cfRemixMode === 'exclude' && isRemix) track.isRemovedByStatus = true;
                if (cfAcousticMode === 'exclude' && isAcoustic) track.isRemovedByStatus = true;
                if (cfInstrumentalMode === 'exclude' && isInstrumental) track.isRemovedByStatus = true;

                if (!track.isRemovedByStatus) {
                    const onlyReqs = [];
                    if (cfLiveMode === 'require') onlyReqs.push(isLive);
                    if (cfRemixMode === 'require') onlyReqs.push(isRemix);
                    if (cfAcousticMode === 'require') onlyReqs.push(isAcoustic);
                    if (cfInstrumentalMode === 'require') onlyReqs.push(isInstrumental);

                    if (onlyReqs.length > 0 && !onlyReqs.some(Boolean)) {
                        track.isRemovedByStatus = true;
                    }
                }

                if (!track.isRemovedByStatus && cfReleaseTypes.size > 0 && cfReleaseTypes.size < 4) {
                    const type = (firstNonempty(track.albumType, track.album_type, track.track?.album?.album_type) ?? 'album').toLowerCase();
                    const albumName = (firstNonempty(track.albumName, track.track?.album?.name) ?? '').toLowerCase();
                    const artist = (firstNonempty(track.artistName, track.artists?.[0]?.name) ?? '').toLowerCase();
                    const isCompilation = type === 'compilation' || artist.includes('various artists');
                    const hasEPInName = /\bep\b/i.test(albumName);

                    let resolvedType = 'album';
                    if (isCompilation) resolvedType = 'compilation';
                    else if (type === 'ep' || ((type === 'single' || type === 'album') && hasEPInName)) resolvedType = 'ep';
                    else if (type === 'single') resolvedType = 'single';

                    if (!cfReleaseTypes.has(resolvedType)) {
                        track.isRemovedByStatus = true;
                    }
                }

                if (!track.isRemovedByStatus && cfSelectedKeys.size > 0) {
                    const camelot = metadata.getCamelotKey(track.features);
                    if (!camelot || !cfSelectedKeys.has(camelot)) {
                        track.isRemovedByStatus = true;
                    }
                }

                if (!track.isRemovedByStatus && cfLikedMode !== 'all') {
                    let isLiked = likedSongUris.has(track.uri);
                    if (!isLiked && track.track?.external_ids?.isrc) {
                        if (likedIsrcSet.has(track.track.external_ids.isrc)) isLiked = true;
                    }
                    if (cfLikedMode === 'require' && !isLiked) track.isRemovedByStatus = true;
                    if (cfLikedMode === 'exclude' && isLiked) track.isRemovedByStatus = true;
                }

                if (!track.isRemovedByStatus && cfExplicitMode !== 'all') {
                    const isExplicit = !!track.explicit;
                    if (cfExplicitMode === 'require' && !isExplicit) track.isRemovedByStatus = true;
                    if (cfExplicitMode === 'exclude' && isExplicit) track.isRemovedByStatus = true;
                }

                if (!track.isRemovedByStatus && cfFollowedMode !== 'all') {
                    const trackArtistIds = track.artistUris?.map(uri => uri?.split(':')[2])
                        ?? track.artists?.map(artist => firstNonempty(artist.id, artist.uri?.split(':')[2]))
                        ?? [];

                    const isAnyFollowed = trackArtistIds.some(id => id !== undefined && followedArtistIds.has(id));
                    if (cfFollowedMode === 'require' && !isAnyFollowed) track.isRemovedByStatus = true;
                    if (cfFollowedMode === 'exclude' && isAnyFollowed) track.isRemovedByStatus = true;
                }

                if (!track.isRemovedByStatus && cfRemoveTrashed) {
                    if (trashSongsMap[track.uri]) track.isRemovedByStatus = true;
                    if (!track.isRemovedByStatus && track.artistUris?.some(uri => uri && trashArtistsMap[uri])) track.isRemovedByStatus = true;
                }
            }
        });

        let survivingTracks: Array<FilterTrack> = tracks.filter(t => !t.isRemovedByRange && !t.isRemovedByKeyword && !t.isRemovedByStatus);

        if ((cfRemoveDuplicates || cfOnePerArtist) && survivingTracks.length > 0) {
            if (!fetchPop) {
                needsDeferredPop = true;
            } else {
                const { unique } = await metadata.deduplicate(survivingTracks, cfOnePerArtist);
                if (isClosed()) return;
                markExcludedFilterRows(tracks, new Set(unique));
                survivingTracks = unique;
            }
        }

        if (cfOnePerArtist && survivingTracks.length > 0) {
            markExcludedFilterRows(tracks, new Set(getBestTracksPerArtist(survivingTracks)));
        }

        activeNeedsDeferredPop = needsDeferredPop;


        applyFilterRowSelection(tracks, manuallyEditedRows);

        const finalSurvivingTracks = tracks.filter(t => !t.isRemoved);

        shadowRoot.querySelectorAll<HTMLElement>('.range-filter-block').forEach(block => {
            const type = block.dataset.filterType;
            const slider = rangeSliders.get(block);
            if (!type || !slider || block.dataset.disabled === 'true') return;

            let minVal = Infinity;
            let maxVal = -Infinity;

            for (const track of finalSurvivingTracks) {
                const trackValue = getRangeValue(track, type);
                if (!Number.isNaN(trackValue)) {
                    if (trackValue < minVal) minVal = trackValue;
                    if (trackValue > maxVal) maxVal = trackValue;
                }
            }

            if (minVal === Infinity || maxVal === -Infinity) {
                const p1 = Number(requireControl<HTMLInputElement>(block, '.slider-min').value);
                slider.updateGradient(p1, p1);
            } else {
                slider.updateGradient(slider.valToPos(minVal), slider.valToPos(maxVal));
            }
        });

        startIndex = 0;
        isFirstLoad = true;
        isLastLoad = tracks.length <= pageSize + paginationThreshold;
        displayedTracks = tracks.slice(startIndex, isLastLoad ? tracks.length : pageSize);
        updateTable(displayedTracks);
        updatePlaylistStats();

        updateSummary();
    }

    function initializeRangeFilters() {
        const blocks = shadowRoot.querySelectorAll<HTMLElement>('.range-filter-block');
        blocks.forEach(block => {
            const type = block.dataset.filterType;
            if (!type) return;
            const isDeferred = block.dataset.deferred === 'true';

            const scaleParams = calculateMinMax(tracks, type);

            block.dataset.rawMin = String(scaleParams.min);
            block.dataset.rawMax = String(scaleParams.max);

            if (scaleParams.min === scaleParams.max && type !== 'durationMs') {
                block.dataset.disabled = "true";
                const titleEl = block.querySelector<HTMLElement>('.range-filter-title');
                const inputsEl = block.querySelector<HTMLElement>('.range-filter-inputs');
                const sliderWrapper = block.querySelector<HTMLElement>('.dual-range-slider-wrapper');

                if (titleEl) titleEl.style.opacity = '0.5';
                if (inputsEl) {
                    inputsEl.style.opacity = '0.5';
                    inputsEl.style.pointerEvents = 'none';
                }
                if (sliderWrapper) {
                    sliderWrapper.style.opacity = '0.5';
                    sliderWrapper.style.pointerEvents = 'none';
                }

                block.querySelectorAll('input').forEach(inp => {
                    inp.disabled = true;
                });

                const trackEl = block.querySelector<HTMLElement>('.slider-track');
                if (trackEl) trackEl.style.pointerEvents = 'none';
            }

            const inputMin = requireControl<HTMLInputElement>(block, '.min-val');
            const inputMax = requireControl<HTMLInputElement>(block, '.max-val');

            const attachWheelPrevent = (input: HTMLInputElement, handler: () => void, minB: number, maxB: number) => {
                if (input.type === 'number') {
                    input.min = String(minB);
                    input.max = String(maxB);
                    input.addEventListener('wheel', (e) => {
                        if (e.deltaY === 0 || shadowRoot.activeElement !== input) return;
                        e.preventDefault();
                        const stepAttr = input.getAttribute('step');
                        const step = (stepAttr && stepAttr !== 'any') ? parseFloat(stepAttr) : 1;
                        let val = parseFloat(input.value) || 0;
                        val = e.deltaY < 0 ? val + step : val - step;

                        if (val < minB) val = minB;
                        if (val > maxB) val = maxB;

                        input.value = String(val);
                        handler();
                    }, { passive: false, signal });
                }
            };

            if (isDeferred) {
                const handleManualInput = () => debouncedUpdateTrackFilters();
                inputMin.addEventListener('blur', handleManualInput);
                inputMax.addEventListener('blur', handleManualInput);
                inputMin.addEventListener('keydown', e => { if (e.key === 'Enter') handleManualInput(); });
                inputMax.addEventListener('keydown', e => { if (e.key === 'Enter') handleManualInput(); });
                attachWheelPrevent(inputMin, handleManualInput, scaleParams.min, scaleParams.max);
                attachWheelPrevent(inputMax, handleManualInput, scaleParams.min, scaleParams.max);
                return;
            }

            const minGap = type === 'durationMs' ? 1000 : (type.startsWith('features.') ? 1 : 0);

            const sliderMin = requireControl<HTMLInputElement>(block, '.slider-min');
            const sliderMax = requireControl<HTMLInputElement>(block, '.slider-max');
            const trackEl = requireControl(block, '.slider-track');

            const posToVal = (pos: number) => {
                if (pos <= 0) return scaleParams.min;
                if (pos >= 1000) return scaleParams.max;
                const mappedPos = pos / 1000;
                let val;
                if (scaleParams.isLog) {
                    const minL = Math.log(scaleParams.min + 1);
                    const maxL = Math.log(scaleParams.max + 1);
                    val = Math.exp(minL + mappedPos * (maxL - minL)) - 1;

                    if (val >= 100) {
                        const magnitude = Math.pow(10, Math.floor(Math.log10(val)) - 1);
                        val = Math.round(val / magnitude) * magnitude;
                    }
                    if (val < scaleParams.min) val = scaleParams.min;
                    if (val > scaleParams.max) val = scaleParams.max;
                } else {
                    val = scaleParams.visualMin + mappedPos * (scaleParams.visualMax - scaleParams.visualMin);
                }
                return Math.round(val);
            };

            const valToPos = (val: number) => {
                if (val <= scaleParams.min) return 0;
                if (val >= scaleParams.max) return 1000;
                if (scaleParams.isLog) {
                    const minL = Math.log(scaleParams.min + 1);
                    const maxL = Math.log(scaleParams.max + 1);
                    if (maxL === minL) return 0;
                    const valL = Math.log(val + 1);
                    return Math.round(((valL - minL) / (maxL - minL)) * 1000);
                }
                if (val <= scaleParams.visualMin) return 1;
                if (val >= scaleParams.visualMax) return 999;
                if (scaleParams.visualMax === scaleParams.visualMin) return 0;
                return Math.round(((val - scaleParams.visualMin) / (scaleParams.visualMax - scaleParams.visualMin)) * 1000);
            };

            sliderMin.min = String(0); sliderMin.max = String(1000); sliderMin.value = String(0);
            sliderMax.min = String(0); sliderMax.max = String(1000); sliderMax.value = String(1000);

            sliderMin.dataset.realValue = String(scaleParams.min);
            sliderMax.dataset.realValue = String(scaleParams.max);

            inputMin.value = formatNumber(scaleParams.min, true, type);
            inputMax.value = formatNumber(scaleParams.max, false, type);

            let isTrackDragging = false;
            let trueSurvivingMinPos: number | null = null;
            let trueSurvivingMaxPos: number | null = null;
            let syncedP1 = 0;
            let syncedP2 = 1000;

            const fillColor = (
                newTrueMin: number | null = trueSurvivingMinPos,
                newTrueMax: number | null = trueSurvivingMaxPos,
                isFromFilterUpdate = false
            ) => {
                const currentP1 = parseInt(sliderMin.value);
                const currentP2 = parseInt(sliderMax.value);

                if (isFromFilterUpdate) {
                    trueSurvivingMinPos = newTrueMin;
                    trueSurvivingMaxPos = newTrueMax;
                    syncedP1 = currentP1;
                    syncedP2 = currentP2;
                }

                let visualMin = trueSurvivingMinPos;
                let visualMax = trueSurvivingMaxPos;

                if (!isFromFilterUpdate && trueSurvivingMinPos !== null && trueSurvivingMaxPos !== null) {
                    if (trueSurvivingMinPos <= syncedP1 + 2) {
                        visualMin = Math.min(trueSurvivingMinPos, currentP1);
                    }
                    if (trueSurvivingMaxPos >= syncedP2 - 2) {
                        visualMax = Math.max(trueSurvivingMaxPos, currentP2);
                    }
                }

                const p1 = (currentP1 / 1000) * 100;
                const p2 = (currentP2 / 1000) * 100;

                if (visualMin === null || visualMax === null) {
                    trackEl.style.background = `linear-gradient(to right, #4d4d4d 0%, #4d4d4d ${p1}%, #1ed760 ${p1}%, #1ed760 ${p2}%, #4d4d4d ${p2}%, #4d4d4d 100%)`;
                    return;
                }

                const s1 = (visualMin / 1000) * 100;
                const s2 = (visualMax / 1000) * 100;

                const dzLeftEnd = Math.max(p1, Math.min(s1, p2));
                const dzRightStart = Math.min(p2, Math.max(s2, p1));

                trackEl.style.background = `linear-gradient(to right, #4d4d4d 0%, #4d4d4d ${p1}%, #5a1919 ${p1}%, #5a1919 ${dzLeftEnd}%, #1ed760 ${dzLeftEnd}%, #1ed760 ${dzRightStart}%, #5a1919 ${dzRightStart}%, #5a1919 ${p2}%, #4d4d4d ${p2}%, #4d4d4d 100%)`;
            };

            rangeSliders.set(block, {
                updateGradient: (min, max) => fillColor(min, max, true),
                valToPos,
            });

            const slideOne = () => {
                sliderMin.style.zIndex = '10';
                sliderMax.style.zIndex = '9';

                const pos = parseInt(sliderMin.value);
                let v = posToVal(pos);

                if (type === 'releaseDate') {
                    if (pos === 0) {
                        v = scaleParams.min;
                    } else if (pos === 1000) {
                        v = scaleParams.max;
                    } else {
                        const d = new Date(v);
                        let snapped = Date.UTC(d.getUTCFullYear(), 0, 1);
                        if (snapped < scaleParams.min) {
                            snapped = Date.UTC(d.getUTCFullYear() + 1, 0, 1);
                        }
                        v = snapped;
                    }
                }

                const maxV = parseFloat(sliderMax.dataset.realValue ?? '');
                if (maxV - v < minGap) {
                    v = Math.max(scaleParams.min, maxV - minGap);
                    sliderMin.value = String(valToPos(v));
                }

                sliderMin.dataset.realValue = String(v);
                inputMin.value = formatNumber(v, true, type);
                fillColor();
                debouncedUpdateTrackFilters();
            };

            const slideTwo = () => {
                sliderMax.style.zIndex = '10';
                sliderMin.style.zIndex = '9';

                const pos = parseInt(sliderMax.value);
                let v = posToVal(pos);

                if (type === 'releaseDate') {
                    if (pos === 0) {
                        v = scaleParams.min;
                    } else if (pos === 1000) {
                        v = scaleParams.max;
                    } else {
                        const d = new Date(v);
                        v = Date.UTC(d.getUTCFullYear(), 0, 1);
                    }
                }

                const minV = parseFloat(sliderMin.dataset.realValue ?? '');
                if (v - minV < minGap) {
                    v = Math.min(scaleParams.max, minV + minGap);
                    sliderMax.value = String(valToPos(v));
                }

                sliderMax.dataset.realValue = String(v);
                inputMax.value = formatNumber(v, false, type);
                fillColor();
                debouncedUpdateTrackFilters();
            };

            const handleInputBlur = () => {
                let v1, v2;
                if (type === 'releaseDate' || type === 'addedAt') {
                    v1 = format.parseDateFilterString(inputMin.value, false);
                    v2 = format.parseDateFilterString(inputMax.value, true);

                    if (isNaN(v1)) v1 = parseFloat(sliderMin.dataset.realValue ?? '');
                    if (isNaN(v2)) v2 = parseFloat(sliderMax.dataset.realValue ?? '');
                } else {
                    v1 = parseFormattedNumber(inputMin.value);
                    v2 = parseFormattedNumber(inputMax.value);

                    if (v1 === 0 && !inputMin.value.includes("0")) v1 = parseFloat(sliderMin.dataset.realValue ?? '');
                    if (v2 === 0 && !inputMax.value.includes("0")) v2 = parseFloat(sliderMax.dataset.realValue ?? '');
                }

                v1 = Math.max(scaleParams.min, Math.min(v1, scaleParams.max));
                v2 = Math.max(scaleParams.min, Math.min(scaleParams.max, v2));

                if (v2 < v1 + minGap) v2 = Math.min(scaleParams.max, v1 + minGap);

                v1 = Math.round(v1);
                v2 = Math.round(v2);

                inputMin.value = formatNumber(v1, true, type);
                inputMax.value = formatNumber(v2, false, type);

                sliderMin.dataset.realValue = String(v1);
                sliderMax.dataset.realValue = String(v2);

                sliderMin.value = String(valToPos(v1));
                sliderMax.value = String(valToPos(v2));

                if (parseInt(sliderMax.value) <= parseInt(sliderMin.value)) {
                    if (Number(sliderMin.value) > 0) sliderMin.value = String(parseInt(sliderMax.value) - 1);
                    else sliderMax.value = String(parseInt(sliderMin.value) + 1);
                }

                fillColor();
                debouncedUpdateTrackFilters();
            };

            const handleTrackClick = (e: MouseEvent) => {
                const rect = trackEl.getBoundingClientRect();
                let p = (e.clientX - rect.left) / rect.width;
                p = Math.max(0, Math.min(1, p));
                const pos = Math.round(p * 1000);

                const d1 = Math.abs(pos - parseInt(sliderMin.value));
                const d2 = Math.abs(pos - parseInt(sliderMax.value));
                if (d1 <= d2) { sliderMin.value = String(pos); slideOne(); }
                else { sliderMax.value = String(pos); slideTwo(); }
            };

            const snapHandles = () => {
                sliderMin.value = String(valToPos(parseFloat(sliderMin.dataset.realValue ?? '')));
                sliderMax.value = String(valToPos(parseFloat(sliderMax.dataset.realValue ?? '')));
                fillColor();
            };

            sliderMin.addEventListener('input', slideOne);
            sliderMin.addEventListener('change', snapHandles);
            sliderMin.addEventListener('mousedown', () => { sliderMin.style.zIndex = '10'; sliderMax.style.zIndex = '9'; });
            sliderMin.addEventListener('touchstart', () => { sliderMin.style.zIndex = '10'; sliderMax.style.zIndex = '9'; }, {passive: true});

            sliderMax.addEventListener('input', slideTwo);
            sliderMax.addEventListener('change', snapHandles);
            sliderMax.addEventListener('mousedown', () => { sliderMax.style.zIndex = '10'; sliderMin.style.zIndex = '9'; });
            sliderMax.addEventListener('touchstart', () => { sliderMax.style.zIndex = '10'; sliderMin.style.zIndex = '9'; }, {passive: true});

            inputMin.addEventListener('blur', handleInputBlur);
            inputMax.addEventListener('blur', handleInputBlur);
            inputMin.addEventListener('keydown', e => { if (e.key === 'Enter') handleInputBlur(); });
            inputMax.addEventListener('keydown', e => { if (e.key === 'Enter') handleInputBlur(); });

            attachWheelPrevent(inputMin, handleInputBlur, scaleParams.min, scaleParams.max);
            attachWheelPrevent(inputMax, handleInputBlur, scaleParams.min, scaleParams.max);

            trackEl.addEventListener('mousedown', e => { isTrackDragging = true; handleTrackClick(e); });
            document.addEventListener('mousemove', e => { if (isTrackDragging) handleTrackClick(e); }, { signal });
            document.addEventListener('mouseup', () => {
                if (isTrackDragging) snapHandles();
                isTrackDragging = false;
            }, { signal });

            fillColor();
        });
    }

    function debouncedUpdateTrackFilters() {
        manuallyEditedRows.clear();
        filterUpdates.schedule(() => {
            if (isClosed()) return;
            clearTimeout(observerRefreshTimeout);
            observerRefreshTimeout = setTimeout(setupIntersectionObserver, 100);
        }, reportFilterUpdateError);
    }

    const rangeFiltersConfig = [
        { group: 'General', id: 'playCount', label: 'Plays', type: 'text' },
        { group: 'General', id: 'popularity', label: 'Popularity', type: 'number' },
        { group: 'General', id: 'durationMs', label: 'Duration', type: 'text', tooltip: 'Format: MM:SS or raw milliseconds' },
        { group: 'General', id: 'releaseDate', label: 'Release Date', type: 'date', tooltip: 'Slider snaps to years. Use calendar or type YYYY-MM-DD for exact dates.' },
        { group: 'General', id: 'addedAt', label: 'Date Added', type: 'date', tooltip: 'Format: YYYY-MM-DD.' },

        { group: 'Audio Features', id: 'features.tempo', label: 'Tempo (BPM)', type: 'number' },
        { group: 'Audio Features', id: 'features.energy', label: 'Energy', type: 'number' },
        { group: 'Audio Features', id: 'features.danceability', label: 'Danceability', type: 'number' },
        { group: 'Audio Features', id: 'features.valence', label: 'Valence', type: 'number' },
        { group: 'Audio Features', id: 'features.acousticness', label: 'Acousticness', type: 'number' },
        { group: 'Audio Features', id: 'features.instrumentalness', label: 'Instrumentalness', type: 'number' },
        { group: 'Audio Features', id: 'features.speechiness', label: 'Speechiness', type: 'number' }
    ];

    const availableCamelotKeys = new Set<string>();
    tracks.forEach(t => {
        const camelot = metadata.getCamelotKey(t.features);
        if (camelot) availableCamelotKeys.add(camelot);
    });

    const camelotFilterEntries: Array<{ camelot: string; standard: string }> = [];
    for (let k = 0; k < 12; k++) {
        for (let m = 0; m <= 1; m++) {
            const camelot = format.key(k, m, 'camelot');
            const standard = format.key(k, m, 'standard');
            camelotFilterEntries.push({ camelot, standard });
        }
    }
    camelotFilterEntries.sort((a, b) => {
        const aAvailable = availableCamelotKeys.has(a.camelot);
        const bAvailable = availableCamelotKeys.has(b.camelot);

        if (aAvailable !== bAvailable) {
            return aAvailable ? -1 : 1;
        }

        const numA = parseInt(a.camelot, 10);
        const numB = parseInt(b.camelot, 10);
        const isMajorA = a.camelot.endsWith('B');
        const isMajorB = b.camelot.endsWith('B');
        const groupA = numA <= 6 ? 1 : 2;
        const groupB = numB <= 6 ? 1 : 2;
        if (groupA !== groupB) return groupA - groupB;
        if (isMajorA !== isMajorB) return (isMajorA ? 1 : 0) - (isMajorB ? 1 : 0);
        return numA - numB;
    });
    const keyFilterHtml = camelotFilterEntries.map(e => {
        const isAvailable = availableCamelotKeys.has(e.camelot);
        return `<button class="key-pill-btn ${isAvailable ? '' : 'unavailable'}" data-camelot="${e.camelot}"><span class="key-pill-camelot">${e.camelot}</span><span class="key-pill-standard">${e.standard}</span></button>`;
    }).join('');

    let currentFilterGroup = '';
    const rangeFiltersHtml = rangeFiltersConfig.map(cfg => {
        let isDeferred = false;
        if (cfg.id === 'popularity' && !fetchPop) isDeferred = true;


        let sliderHtml = '';
        if (!isDeferred) {
            sliderHtml = `
            <div class="dual-range-slider-wrapper">
                <div class="slider-track"></div>
                <input type="range" class="slider-min" value="0">
                <input type="range" class="slider-max" value="100">
            </div>
            `;
        }

        let tooltipHtml = '';
        if (cfg.tooltip) {
            tooltipHtml = `
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">${cfg.tooltip}</span>
            </span>
            `;
        }

        let inputsHtml = '';
        if (cfg.type === 'date') {
            inputsHtml = `
                <div class="date-input-wrapper">
                    <input type="text" class="range-filter-input min-val" id="cf-min-val-${cfg.id.replace('.','-')}" placeholder="Min" autocomplete="off">
                    <input type="date" class="date-picker-hidden" id="cf-min-picker-${cfg.id.replace('.','-')}">
                    <button class="date-icon-btn" id="cf-min-btn-${cfg.id.replace('.','-')}" title="Pick Date">${calendarIconSvg}</button>
                </div>
                <span style="color: #888;">-</span>
                <div class="date-input-wrapper">
                    <input type="text" class="range-filter-input max-val" id="cf-max-val-${cfg.id.replace('.','-')}" placeholder="Max" autocomplete="off">
                    <input type="date" class="date-picker-hidden" id="cf-max-picker-${cfg.id.replace('.','-')}">
                    <button class="date-icon-btn" id="cf-max-btn-${cfg.id.replace('.','-')}" title="Pick Date">${calendarIconSvg}</button>
                </div>
            `;
        } else {
            inputsHtml = `
                <input type="${cfg.type === 'number' ? 'number' : 'text'}" class="range-filter-input min-val" placeholder="Min" ${cfg.type === 'number' ? 'step="any"' : ''}>
                <span style="color: #888;">-</span>
                <input type="${cfg.type === 'number' ? 'number' : 'text'}" class="range-filter-input max-val" placeholder="Max" ${cfg.type === 'number' ? 'step="any"' : ''}>
            `;
        }

        let groupTitleHtml = '';
        if (cfg.group && cfg.group !== currentFilterGroup) {
            currentFilterGroup = cfg.group;
            groupTitleHtml = `<div class="range-filter-group-title">${currentFilterGroup}</div>`;
        }

        return `
        ${groupTitleHtml}
        <div class="range-filter-block" data-filter-type="${cfg.id}" data-deferred="${isDeferred}">
            <div class="range-filter-header">
                <span class="range-filter-title-wrapper" style="display: flex; align-items: center;">
                    <span class="range-filter-title">${cfg.label}</span>
                    ${tooltipHtml}
                </span>
                <div class="range-filter-inputs" style="display: flex; gap: 4px; align-items: center;">
                    ${inputsHtml}
                </div>
            </div>
            ${sliderHtml}
        </div>
        `;
    }).join('');

    const canModifyCurrentPlaylist = URI.isPlaylistV1OrV2(currentUri)
        && await canModifyFilterSource(currentUri, playlists);

    shadowRoot.innerHTML = renderCustomFilter({
        sourceLabel: format.escapeHtml(sourceName),
        rangeFiltersHtml,
        keyFilterHtml,
        tableHeaders,
        tableRows: generateTableRows(displayedTracks),
        isCompactMode,
        canModifyCurrentPlaylist,
    });

    document.body.appendChild(overlay);
    overlay.appendChild(modalContainer);

    requestAnimationFrame(() => {
        if (!isClosed()) overlay.style.opacity = "1";
    });

    updatePlaylistStats();

    const controlsEl = shadowRoot.querySelector<HTMLElement>('.top-right-controls');
    const headerEl = shadowRoot.querySelector<HTMLElement>('.sp-cf-header');

    const updatePosition = () => {
        if (isClosed() || !controlsEl || !overlay.isConnected) return;
        const modalTop = modalContainer.getBoundingClientRect().top;
        const unshiftedTop = modalTop + 20;

        if (unshiftedTop < 46) {
            const maxShift = headerEl ? Math.max(0, headerEl.offsetHeight - 52) : 35;
            const delta = Math.min(Math.max(0, (54 - unshiftedTop)), maxShift);
            controlsEl.style.transform = `translateY(${delta}px)`;
        } else {
            controlsEl.style.transform = "";
        }
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
            const hasVisibleAutocomplete = Array.from(shadowRoot.querySelectorAll<HTMLElement>('.keyword-autocomplete-dropdown')).some(el => el.style.display !== 'none' && el.offsetParent !== null);
            if (document.getElementById('boxsmix-confirmation-overlay') || hasVisibleAutocomplete || shadowRoot.querySelector<HTMLElement>('.load-keywords-dropdown, .sp-col-selector-dropdown') || document.querySelector<HTMLElement>('.load-keywords-dropdown, .sp-col-selector-dropdown')) return;
            const openModals = document.querySelectorAll<HTMLElement>('.boxsmix-modal-container, .main-embedWidgetGenerator-container');
            if (openModals.length > 1) return;
            e.preventDefault();
            e.stopPropagation();
            cleanup();
        }
    };

    const cleanup = () => {
        if (isClosed()) return;
        abortController.abort();
        clearTimeout(calculationTimeout);
        clearTimeout(observerRefreshTimeout);
        albumArtRetryTimers.forEach(timer => clearTimeout(timer));
        albumArtRetryTimers.clear();
        observer?.disconnect();
        miniPlayer?.destroy();

        overlay.style.pointerEvents = "none";
        overlay.style.opacity = "0";
        setTimeout(() => overlay.remove(), 200);
    };
    overlay._cleanup = cleanup;

    window.addEventListener('resize', updatePosition, { signal });
    document.addEventListener('keydown', onKeyDown, { signal });

    requestAnimationFrame(updatePosition);

    const closeBtn = shadowRoot.querySelector<HTMLButtonElement>("#closeCustomFilterModalBtn");
    if (closeBtn) {
        closeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            cleanup();
        }, { signal });
    }

    const tableBody = control<HTMLTableSectionElement>(".tracklist-table tbody");
    const settingsLeftWrapper = control('.keyword-wrapper');
    const keywordFilterToggle = control<HTMLInputElement>("#keywordFilterToggle");
    const rangeFilterToggle = control<HTMLInputElement>("#rangeFilterToggle");
    const titleToggle = control<HTMLInputElement>("#titleToggle");
    const albumToggle = control<HTMLInputElement>("#albumToggle");
    const artistToggle = control<HTMLInputElement>("#artistToggle");
    const matchWholeWordToggle = control<HTMLInputElement>("#matchWholeWordToggle");
    const maxRowsSelect = control<HTMLSelectElement>(".max-rows-select");
    const filterModeRadios = shadowRoot.querySelectorAll<HTMLInputElement>('input[name="filterMode"]');

    bindTableEvents();

    shadowRoot.querySelectorAll<HTMLElement>('.pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const type = btn.dataset.type;
            if (!type) return;
            if (btn.classList.contains('active')) {
                if (cfReleaseTypes.size > 1) {
                    btn.classList.remove('active');
                    cfReleaseTypes.delete(type);
                    debouncedUpdateTrackFilters();
                } else {
                    btn.animate([
                        { transform: 'translateX(0)' },
                        { transform: 'translateX(-3px)' },
                        { transform: 'translateX(3px)' },
                        { transform: 'translateX(0)' }
                    ], { duration: 200 });
                }
            } else {
                btn.classList.add('active');
                cfReleaseTypes.add(type);
                debouncedUpdateTrackFilters();
            }
        });
    });

    const harmonicGroup = (camelot: string) => {
        const num = parseInt(camelot, 10);
        const letter = camelot.slice(-1);
        if (isNaN(num) || (letter !== 'A' && letter !== 'B')) return [camelot];
        const wrap = (n: number) => ((n - 1 + 12) % 12) + 1;
        const relative = letter === 'A' ? 'B' : 'A';
        return [`${num}${letter}`, `${wrap(num + 1)}${letter}`, `${wrap(num - 1)}${letter}`, `${num}${relative}`];
    };

    const updateKeyPillUI = () => {
        shadowRoot.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(b => {
            const cam = b.dataset.camelot;
            if (!cam) return;
            b.classList.remove('active', 'harmonic-active');
            if (cfPrimaryKeys.has(cam)) {
                b.classList.add('active');
            } else if (cfSelectedKeys.has(cam) && !b.classList.contains('unavailable')) {
                b.classList.add('harmonic-active');
            }
        });
    };

    const refreshKeySelection = () => {
        cfSelectedKeys.clear();
        cfPrimaryKeys.forEach(primary => {
            cfSelectedKeys.add(primary);
            if (cfHarmonicMode) {
                harmonicGroup(primary).forEach(g => cfSelectedKeys.add(g));
            }
        });
        updateKeyPillUI();
    };

    shadowRoot.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const cam = btn.dataset.camelot;
            if (!cam) return;
            if (cfPrimaryKeys.has(cam)) {
                cfPrimaryKeys.delete(cam);
            } else {
                cfPrimaryKeys.add(cam);
            }
            refreshKeySelection();
            debouncedUpdateTrackFilters();
        });
    });

    const keyFilterHeaderBtn = shadowRoot.querySelector<HTMLElement>('#keyFilterHeaderBtn');
    const keyFilterBlock = shadowRoot.querySelector<HTMLElement>('#keyFilterBlock');
    if (keyFilterHeaderBtn && keyFilterBlock) {
        keyFilterHeaderBtn.addEventListener('click', (e) => {
            if ((e.target as HTMLElement).closest<HTMLElement>('button:not(.caret-btn)') || (e.target as HTMLElement).closest<HTMLElement>('.tooltip-container')) return;
            keyFilterBlock.classList.toggle('expanded');
            const isExpanded = keyFilterBlock.classList.contains('expanded');
            const caret = keyFilterHeaderBtn.querySelector<HTMLElement>('.caret-icon');
            if (caret) caret.classList.toggle('rotated', isExpanded);

            keyFilterBlock.querySelectorAll<HTMLElement>('.custom-tooltip').forEach(t => {
                t.classList.toggle('custom-tooltip-bottom', isExpanded);
            });
        });
    }

    const cfHarmonicToggleBtn = shadowRoot.querySelector<HTMLButtonElement>('#cfHarmonicToggleBtn');
    if (cfHarmonicToggleBtn) {
        cfHarmonicToggleBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            cfHarmonicMode = !cfHarmonicMode;
            cfHarmonicToggleBtn.classList.toggle('active', cfHarmonicMode);
            refreshKeySelection();
            debouncedUpdateTrackFilters();
        });
    }

    const resetKeyFilterBtn = shadowRoot.querySelector<HTMLButtonElement>('#resetKeyFilterBtn');
    if (resetKeyFilterBtn) {
        resetKeyFilterBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            cfSelectedKeys.clear();
            cfPrimaryKeys.clear();
            updateKeyPillUI();
            debouncedUpdateTrackFilters();
        });
    }

    const setSegmented = (id: string, callback: (mode: FilterMode) => void) => {
        const group = shadowRoot.querySelector<HTMLElement>(`#${id}`);
        if (!group) return;
        const buttons = group.querySelectorAll<HTMLElement>('.segment-btn');
        buttons.forEach(btn => {
            btn.addEventListener('click', () => {
                const value = btn.dataset.value;
                if (value !== 'all' && value !== 'require' && value !== 'exclude') return;
                buttons.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                callback(value);
                debouncedUpdateTrackFilters();
            });
        });
    };
    setSegmented('cf-liked-control', val => cfLikedMode = val);
    setSegmented('cf-explicit-control', val => cfExplicitMode = val);
    setSegmented('cf-followed-control', val => cfFollowedMode = val);

    setSegmented('cf-live-control', val => cfLiveMode = val);
    setSegmented('cf-remix-control', val => cfRemixMode = val);
    setSegmented('cf-acoustic-control', val => cfAcousticMode = val);
    setSegmented('cf-instrumental-control', val => cfInstrumentalMode = val);

    const duplicateToggle = control<HTMLInputElement>('#cf-remove-duplicates');
    const onePerArtistToggle = control<HTMLInputElement>('#cf-one-per-artist');
    const trashToggle = control<HTMLInputElement>('#cf-remove-trashed');
    duplicateToggle.addEventListener('change', () => { cfRemoveDuplicates = duplicateToggle.checked; debouncedUpdateTrackFilters(); });
    onePerArtistToggle.addEventListener('change', () => { cfOnePerArtist = onePerArtistToggle.checked; debouncedUpdateTrackFilters(); });
    trashToggle.addEventListener('change', () => { cfRemoveTrashed = trashToggle.checked; debouncedUpdateTrackFilters(); });
    const titleAlbumContainer = control("#titleAlbumKeywords");
    const artistContainer = control("#artistKeywords");

    const compactBtn = control<HTMLButtonElement>('#compactModeToggleBtn');
    const tracklistTable = control('.tracklist-table');

    compactBtn.addEventListener('click', () => {
        isCompactMode = !isCompactMode;
        localStorage.setItem(STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE, String(isCompactMode));
        tracklistTable.classList.toggle('compact-mode', isCompactMode);

        compactBtn.classList.toggle('active', isCompactMode);
        compactBtn.innerHTML = isCompactMode ? compactIconSvg : normalIconSvg;
        compactBtn.title = isCompactMode ? 'Switch to Normal View' : 'Switch to Compact View';
    });

    titleToggle.checked = localStorage.getItem(STORAGE_KEY_FILTER_TITLE) !== "false";
    albumToggle.checked = localStorage.getItem(STORAGE_KEY_FILTER_ALBUM) !== "false";
    artistToggle.checked = localStorage.getItem(STORAGE_KEY_FILTER_ARTIST) !== "false";
    matchWholeWord = localStorage.getItem(STORAGE_KEY_MATCH_WHOLE_WORD) === "true";
    const savedPageSize = localStorage.getItem(STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE);
    maxRowsSelect.value = firstNonempty(savedPageSize) ?? "100";
    if (!maxRowsSelect.value) maxRowsSelect.value = "100";
    matchWholeWordToggle.checked = matchWholeWord;

    pageSize = maxRowsSelect.value === "all" ? tracks.length : parseInt(maxRowsSelect.value);

    maxRowsSelect.addEventListener("change", () => {
        const selectedValue = maxRowsSelect.value;

        if (selectedValue === "all") {
            pageSize = tracks.length;
        } else {
            pageSize = parseInt(selectedValue);
        }

        localStorage.setItem(STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE, selectedValue);

        startIndex = 0;
        isFirstLoad = true;
        isLastLoad = tracks.length <= pageSize + paginationThreshold;
        displayedTracks = tracks.slice(startIndex, isLastLoad ? tracks.length : pageSize);
        updateTable(displayedTracks);

        const playlistWrapper = shadowRoot.querySelector<HTMLElement>(".playlist-wrapper");
        if (playlistWrapper) {
            playlistWrapper.scrollTop = 0;
        }
    });

    startIndex = 0;
    isFirstLoad = true;
    isLastLoad = tracks.length <= pageSize + paginationThreshold;

    displayedTracks = tracks.slice(startIndex, isLastLoad ? tracks.length : pageSize);
    updateTable(displayedTracks);
    const loadedKeywords = loadKeywords(localStorage);
    titleAlbumKeywords = loadedKeywords.titleAlbumKeywords;
    artistKeywords = loadedKeywords.artistKeywords;

    titleAlbumKeywords.forEach(keyword => ui.createKeywordTag(keyword, titleAlbumContainer, titleAlbumKeywords, onKeywordsChanged));
    artistKeywords.forEach(keyword => ui.createKeywordTag(keyword, artistContainer, artistKeywords, onKeywordsChanged));

    const uniqueArtistNames = new Set<string>();
    tracks.forEach(t => {
        if (t.artists) {
            t.artists.forEach(a => { if (a.name) uniqueArtistNames.add(a.name); });
        } else if (t.artistName) uniqueArtistNames.add(t.artistName);
        else if (t.allArtists) t.allArtists.split(",").forEach(a => uniqueArtistNames.add(a.trim()));
    });
    const autocompleteArtists = Array.from(uniqueArtistNames).filter(Boolean);

    ui.setupKeywordInput(titleAlbumContainer, titleAlbumKeywords, onKeywordsChanged, signal, 'general');
    ui.setupKeywordInput(artistContainer, artistKeywords, onKeywordsChanged, signal, 'artist', autocompleteArtists);

    updateSummary();

    const currentSort: { key: string | null; direction: SortDirection } = { key: null, direction: 'none' };
    function updateHeaderText(header: HTMLElement, direction: SortDirection) {
        const baseText = header.textContent.replace(' ▲', '').replace(' ▼', '');

        if (direction === 'none') {
            header.textContent = baseText;
            header.classList.remove('sorted');
        } else {
            const arrow = direction === 'ascending' ? ' ▲' : ' ▼';
            header.textContent = baseText + arrow;
            header.classList.add('sorted');
        }
    }

    function attachSortListeners() {
        shadowRoot.querySelectorAll<HTMLElement>(".tracklist-table th[data-sort-key]").forEach(header => {
            header.addEventListener('click', () => {
                const sortKey = header.dataset.sortKey;
                if (!sortKey) return;

                shadowRoot.querySelectorAll<HTMLElement>(".tracklist-table th[data-sort-key]").forEach(h => {
                    if (h !== header) {
                        updateHeaderText(h, 'none');
                    }
                });

                if (currentSort.key === sortKey) {
                    currentSort.direction = currentSort.direction === 'ascending' ? 'descending' :
                        (currentSort.direction === 'descending' ? 'none' : 'ascending');
                } else {
                    currentSort.key = sortKey;
                    currentSort.direction = 'ascending';
                }

                updateHeaderText(header, currentSort.direction);

                tracks = currentSort.direction === 'none'
                    ? [...originalTracks]
                    : sortTracks(tracks, currentSort.key, currentSort.direction);
                startIndex = 0;
                isFirstLoad = true;
                isLastLoad = tracks.length <= pageSize + paginationThreshold;
                displayedTracks = tracks.slice(startIndex, isLastLoad ? tracks.length : pageSize);
                updateTable(displayedTracks);
            });
        });
    }

    updateTable(displayedTracks);
    attachSortListeners();

    const viewControls = shadowRoot.querySelector<HTMLElement>(".view-controls-container");
    if (viewControls) viewControls.style.display = "flex";

    miniPlayer = playback.createMiniPlayerController({
      root: shadowRoot,
      rightSlotContent: viewControls,
      signal: signal,
      onTrackChange: (uri) => {
        currentPlayingUri = uri;
        const rows = tableBody.querySelectorAll<HTMLTableRowElement>("tr[data-track-uri]");
        rows.forEach(r => r.classList.toggle("is-playing", r.dataset.trackUri === uri));
      }
    });

    if (isClosed()) return;

    const playerWrapper = shadowRoot.querySelector<HTMLElement>(".playlist-player-wrapper");
    if (playerWrapper) playerWrapper.appendChild(miniPlayer.element);

    const refreshColumns = () => {
        const thead = shadowRoot.querySelector<HTMLElement>(".tracklist-table thead tr");
        if (thead) {
            thead.innerHTML = getHeadersHtml(currentColumnLayout);
            attachSortListeners();
            if (currentSort.key && currentSort.direction !== 'none') {
                const activeHeader = thead.querySelector<HTMLElement>(`th[data-sort-key="${currentSort.key}"]`);
                if (activeHeader) updateHeaderText(activeHeader, currentSort.direction);
            }
        }
        updateTable(displayedTracks);
    };

    control<HTMLButtonElement>("#manageColumnsBtn").addEventListener("click", () => {
        showColumnManagementModal(currentColumnLayout, {
            formats: columnFormats,
            saveSettings,
            signal: signal,
            onSave: (newLayout) => {
                currentColumnLayout = newLayout;
                localStorage.setItem(STORAGE_KEY_COLUMN_LAYOUT, JSON.stringify(currentColumnLayout));
                refreshColumns();
            },
            onFormatChange: refreshColumns,
        });
    });

    initializeRangeFilters();

    rangeFiltersConfig.forEach(cfg => {
        if (cfg.type === 'date') {
            ui.setupDatePicker(shadowRoot, `cf-min-val-${cfg.id.replace('.','-')}`, `cf-min-picker-${cfg.id.replace('.','-')}`, `cf-min-btn-${cfg.id.replace('.','-')}`);
            ui.setupDatePicker(shadowRoot, `cf-max-val-${cfg.id.replace('.','-')}`, `cf-max-picker-${cfg.id.replace('.','-')}`, `cf-max-btn-${cfg.id.replace('.','-')}`);
        }
    });

    control<HTMLButtonElement>('#resetTrackVersionsBtn').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();

        cfLiveMode = 'all';
        setSegmentedValue('cf-live-control', 'all');
        cfRemixMode = 'all';
        setSegmentedValue('cf-remix-control', 'all');
        cfAcousticMode = 'all';
        setSegmentedValue('cf-acoustic-control', 'all');
        cfInstrumentalMode = 'all';
        setSegmentedValue('cf-instrumental-control', 'all');

        debouncedUpdateTrackFilters();
    });

    control<HTMLButtonElement>('#resetTrackStatusBtn').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();

        cfLikedMode = 'all';
        setSegmentedValue('cf-liked-control', 'all');

        cfExplicitMode = 'all';
        setSegmentedValue('cf-explicit-control', 'all');

        cfFollowedMode = 'all';
        setSegmentedValue('cf-followed-control', 'all');


        cfLiveMode = 'all';
        setSegmentedValue('cf-live-control', 'all');
        cfRemixMode = 'all';
        setSegmentedValue('cf-remix-control', 'all');
        cfAcousticMode = 'all';
        setSegmentedValue('cf-acoustic-control', 'all');
        cfInstrumentalMode = 'all';
        setSegmentedValue('cf-instrumental-control', 'all');

        cfReleaseTypes = new Set(['album', 'ep', 'single', 'compilation']);
        shadowRoot.querySelectorAll<HTMLElement>('#cf-release-types .pill-btn').forEach(b => b.classList.add('active'));

        cfSelectedKeys.clear();
        cfPrimaryKeys.clear();
        shadowRoot.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(b => b.classList.remove('active', 'harmonic-active'));

        cfRemoveDuplicates = false;
        duplicateToggle.checked = false;

        cfOnePerArtist = false;
        onePerArtistToggle.checked = false;

        cfRemoveTrashed = false;
        trashToggle.checked = false;

        debouncedUpdateTrackFilters();
    });

    control<HTMLButtonElement>('#resetAllFiltersBtn').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();

        cfLikedMode = 'all';
        setSegmentedValue('cf-liked-control', 'all');

        cfExplicitMode = 'all';
        setSegmentedValue('cf-explicit-control', 'all');

        cfFollowedMode = 'all';
        setSegmentedValue('cf-followed-control', 'all');


        cfLiveMode = 'all';
        setSegmentedValue('cf-live-control', 'all');

        cfRemixMode = 'all';
        setSegmentedValue('cf-remix-control', 'all');

        cfAcousticMode = 'all';
        setSegmentedValue('cf-acoustic-control', 'all');

        cfInstrumentalMode = 'all';
        setSegmentedValue('cf-instrumental-control', 'all');

        cfReleaseTypes = new Set(['album', 'ep', 'single', 'compilation']);
        shadowRoot.querySelectorAll<HTMLElement>('#cf-release-types .pill-btn').forEach(b => b.classList.add('active'));

        cfSelectedKeys.clear();
        cfPrimaryKeys.clear();
        shadowRoot.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(b => b.classList.remove('active', 'harmonic-active'));

        cfRemoveDuplicates = false;
        duplicateToggle.checked = false;

        cfOnePerArtist = false;
        onePerArtistToggle.checked = false;

        cfRemoveTrashed = false;
        trashToggle.checked = false;

        shadowRoot.querySelectorAll<HTMLElement>('.range-filter-block').forEach(block => {
            if (block.dataset.disabled === "true") return;

            const type = block.dataset.filterType;
            if (!type) return;
            const isDeferred = block.dataset.deferred === 'true';
            const inputMin = requireControl<HTMLInputElement>(block, '.min-val');
            const inputMax = requireControl<HTMLInputElement>(block, '.max-val');

            if (isDeferred) {
                inputMin.value = '';
                inputMax.value = '';
            } else {
                const rawMin = parseFloat(block.dataset.rawMin ?? '');
                const rawMax = parseFloat(block.dataset.rawMax ?? '');
                const sMin = requireControl<HTMLInputElement>(block, '.slider-min');
                const sMax = requireControl<HTMLInputElement>(block, '.slider-max');

                sMin.value = String(0);
                sMax.value = String(1000);
                sMin.dataset.realValue = String(rawMin);
                sMax.dataset.realValue = String(rawMax);

                sMin.style.zIndex = '9';
                sMax.style.zIndex = '10';

                inputMin.value = formatNumber(rawMin, true, type);
                inputMax.value = formatNumber(rawMax, false, type);

                if (type === 'releaseDate' || type === 'addedAt') {
                    const minPicker = block.querySelector<HTMLInputElement>('.date-picker-hidden[id^="cf-min-picker"]');
                    const maxPicker = block.querySelector<HTMLInputElement>('.date-picker-hidden[id^="cf-max-picker"]');
                    if (minPicker) minPicker.value = '';
                    if (maxPicker) maxPicker.value = '';
                }

                rangeSliders.get(block)?.updateGradient(null, null);
            }
        });

        if (keywordFilterToggle.checked) {
            keywordFilterToggle.checked = false;
            keywordFilterToggle.dispatchEvent(new Event('change'));
        }

        debouncedUpdateTrackFilters();
    });

    rangeFilterToggle.addEventListener("change", () => {
        updateTrackFilters();
    });

    matchWholeWordToggle.addEventListener("change", () => {
        matchWholeWord = matchWholeWordToggle.checked;
        localStorage.setItem(STORAGE_KEY_MATCH_WHOLE_WORD, String(matchWholeWord));
        updateTrackFilters();
    });

    settingsLeftWrapper.classList.toggle('disabled', !keywordFilterToggle.checked);

    keywordFilterToggle.addEventListener("change", () => {
        settingsLeftWrapper.classList.toggle('disabled', !keywordFilterToggle.checked);

        if (!keywordFilterToggle.checked) {
            tracks.forEach(track => {
                track.isRemovedByKeyword = false;
            });
        }
        updateTrackFilters();
    });

    filterModeRadios.forEach(radio => {
        if ((keepMatchingMode && radio.value === "keep") || (!keepMatchingMode && radio.value === "exclude")) {
            radio.checked = true;
        }
    });

    filterModeRadios.forEach(radio => {
        radio.addEventListener("change", () => {
            keepMatchingMode = radio.value === "keep";
            updateTrackFilters();
        });
    });

    const titleAlbumInput = shadowRoot.querySelector<HTMLInputElement>("#titleAlbumKeywords .keyword-input");
    const updateTitleAlbumPlaceholder = () => {
        if (!titleAlbumInput) return;
        const tOn = titleToggle.checked;
        const aOn = albumToggle.checked;
        if (tOn && aOn) titleAlbumInput.placeholder = "Add title/album keywords...";
        else if (tOn) titleAlbumInput.placeholder = "Add title keywords...";
        else if (aOn) titleAlbumInput.placeholder = "Add album keywords...";
        else titleAlbumInput.placeholder = "Add keywords...";
    };

    titleToggle.addEventListener("change", () => {
        localStorage.setItem(STORAGE_KEY_FILTER_TITLE, String(titleToggle.checked));
        updateTitleAlbumPlaceholder();
        updateTrackFilters();
    });
    albumToggle.addEventListener("change", () => {
        localStorage.setItem(STORAGE_KEY_FILTER_ALBUM, String(albumToggle.checked));
        updateTitleAlbumPlaceholder();
        updateTrackFilters();
    });
    artistToggle.addEventListener("change", () => {
        localStorage.setItem(STORAGE_KEY_FILTER_ARTIST, String(artistToggle.checked));
        updateTrackFilters();
    });

    updateTitleAlbumPlaceholder();

    const sortTypeSelect = control<HTMLSelectElement>(".sort-type-select");
    let isAscending = false;

    const sortDirectionBtn = control<HTMLButtonElement>('#sortDirectionBtn');
    const updateSortDirectionIcon = () => {
        sortDirectionBtn.innerHTML = ui.getSortArrowSvg(isAscending).outerHTML;
        const svg = sortDirectionBtn.querySelector('svg');
        if (svg) {
            svg.style.width = '16px';
            svg.style.height = '16px';
            svg.style.fill = '#fff';
        }
    };
    updateSortDirectionIcon();

    sortDirectionBtn.addEventListener('click', () => {
        isAscending = !isAscending;
        updateSortDirectionIcon();
    });

    shadowRoot.querySelectorAll<HTMLElement>('.sp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const content = shadowRoot.querySelector<HTMLElement>(`#tab-${btn.dataset.tab}`);
            if (!content) return;
            shadowRoot.querySelectorAll<HTMLElement>('.sp-tab-btn').forEach(b => b.classList.remove('active'));
            shadowRoot.querySelectorAll<HTMLElement>('.sp-tab-content').forEach(c => c.classList.remove('active'));
            btn.classList.add('active');
            content.classList.add('active');
        });
    });

    function bindTableEvents() {
      let isRemoveDragging = false;
      let dragTargetState = false;
      let lastProcessedRowIndex: string | undefined;
      let activeRow: HTMLTableRowElement | null = null;
      let statsScheduled = false;

      const scheduleStatsUpdate = () => {
        if (statsScheduled) return;
        statsScheduled = true;
        requestAnimationFrame(() => {
          if (!isClosed()) updatePlaylistStats();
          statsScheduled = false;
        });
      };

      const getTrackFromRow = (row: HTMLTableRowElement) => {
        const idx = parseInt(row.dataset.rowIndex ?? '', 10);
        const track = idx >= 0 ? originalTracks.at(idx) : undefined;
        return track ?? originalTracks.find(t => t.uri === row.dataset.trackUri);
      };

      const applyRowRemovalState = (row: HTMLTableRowElement, track: ModalTrack, targetState: boolean) => {
        if (track.isRemoved === targetState) return false;
        track.isRemoved = targetState;
        manuallyEditedRows.add(track);
        row.classList.toggle("removed", targetState);
        const btn = row.querySelector(".remove-button");
        if (btn) btn.innerHTML = targetState ? restoreIconSVG : removeIconSVG;
        return true;
      };

      tableBody.addEventListener("mousedown", (event) => {
        if (event.button !== 0 || !(event.target instanceof Element)) return;
        const actionsCell = event.target.closest(".actions-col");
        if (!actionsCell) return;
        const row = actionsCell.closest("tr");
        if (!row) return;
        const track = getTrackFromRow(row);
        if (!track) return;
        event.preventDefault();
        dragTargetState = !track.isRemoved;
        isRemoveDragging = true;
        lastProcessedRowIndex = row.dataset.rowIndex ?? row.dataset.trackUri;
        if (applyRowRemovalState(row, track, dragTargetState)) {
          scheduleStatsUpdate();
        }
      }, { signal });

      tableBody.addEventListener("mouseover", (event) => {
        if (!isRemoveDragging || !(event.target instanceof Element)) return;
        const actionsCell = event.target.closest(".actions-col");
        if (!actionsCell) return;
        const row = actionsCell.closest("tr");
        if (!row) return;
        const rowId = row.dataset.rowIndex ?? row.dataset.trackUri;
        if (!rowId || rowId === lastProcessedRowIndex) return;
        lastProcessedRowIndex = rowId;
        const track = getTrackFromRow(row);
        if (!track) return;
        if (applyRowRemovalState(row, track, dragTargetState)) {
          scheduleStatsUpdate();
        }
      }, { signal });

      const stopDragging = () => {
        if (isRemoveDragging) {
          isRemoveDragging = false;
          lastProcessedRowIndex = undefined;
          updatePlaylistStats();
        }
      };

      window.addEventListener("mouseup", stopDragging, { signal });
      window.addEventListener("blur", stopDragging, { signal });

      tableBody.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const actionsCell = event.target.closest(".actions-col");
        if (actionsCell) {
          if (event.detail > 0) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const row = actionsCell.closest("tr");
          if (!row) return;
          const track = getTrackFromRow(row);
          if (track) {
            applyRowRemovalState(row, track, !track.isRemoved);
            updatePlaylistStats();
          }
          return;
        }

        const row = event.target.closest("tr");
        if (!row || row.classList.contains("load-more-row")) return;
        if (activeRow) activeRow.classList.remove("active");
        row.classList.add("active");
        activeRow = row;
      }, { signal });

      tableBody.addEventListener("dblclick", (event) => {
        if (!(event.target instanceof Element)) return;
        if (event.target.closest(".actions-col")) return;
        const row = event.target.closest("tr");
        if (!row || row.classList.contains("load-more-row")) return;
        const trackUri = row.dataset.trackUri;
        if (trackUri) {
          if (activeRow && activeRow !== row) activeRow.classList.remove("active");
          row.classList.add("active");
          activeRow = row;
          const track = getTrackFromRow(row);
          miniPlayer?.playTrack(trackUri, track ?? { uri: trackUri });
        }
      }, { signal });
    }

    let isSubmitting = false;
    const executeAction = async (actionType: FilterAction) => {
        if (isSubmitting || isClosed()) return;
        isSubmitting = true;
        let processing = false;
        try {
            await filterUpdates.flush();
            if (isClosed()) return;

            if (actionType === 'modify' && tracks.some(track => !track.isRemoved)) {
                const userChoice = await ui.confirmModify({
                    title: "Modify Current Playlist?",
                    description: `This will replace all tracks in this playlist with the sorted/filtered version. Do you want to modify the current playlist, or create a new one instead?`,
                    confirmText: "Modify Current",
                    cancelText: "Cancel",
                    neutralText: "Create New",
                });

                if (userChoice === 'cancel') return;
                if (userChoice === 'neutral') actionType = 'create';

                await filterUpdates.flush();
                if (isClosed()) return;
            }

            let filteredTracks = tracks.filter(track => !track.isRemoved);
            if (filteredTracks.length === 0) {
                showNotification("No tracks selected.");
                return;
            }

            cleanup();
            processing = true;
            ui.setButtonProcessing(true);
            setProgress("0%");

            const selectedSortType = sortTypeSelect.value;

            const needsPop = (!fetchPop) && (
                activeNeedsDeferredPop ||
                selectedSortType === 'popularity' ||
                selectedSortType === 'tasteMatch' ||
                selectedSortType === 'energyWave' ||
                selectedSortType === 'filterOnePerArtist' ||
                selectedSortType === 'deduplicateOnly'
            );

            if (needsPop) {
                setProgress("Fetching...");

                const popTracks = await metadata.fetchPopularity(filteredTracks);
                const popMap = new Map(popTracks.map(track => [track.uri, track.popularity]));
                filteredTracks.forEach(track => {
                    if (popMap.has(track.uri)) track.popularity = popMap.get(track.uri);
                });
            }

            if (activeNeedsDeferredPop) {
                const popularityLimits = rangeFilterToggle.checked ? activeRanges.get('popularity') : undefined;
                if (popularityLimits) {
                    filteredTracks = filteredTracks.filter(track => {
                        const popularity = firstNonempty(track.popularity) ?? 0;
                        return !(popularity < popularityLimits.min || popularity > popularityLimits.max);
                    });
                }


                if (cfRemoveDuplicates || cfOnePerArtist) {
                    const { unique } = await metadata.deduplicate(filteredTracks, cfOnePerArtist);
                    filteredTracks = unique;
                }

                if (cfOnePerArtist) {
                    filteredTracks = getBestTracksPerArtist(filteredTracks);
                }
            }

            let sortedTracksForPlaylist: Array<FilterTrack>;

            if (selectedSortType === "default") {
                sortedTracksForPlaylist = sortTracks(filteredTracks, 'index', 'ascending');
            } else if (selectedSortType === "current") {
                sortedTracksForPlaylist = [...filteredTracks];
            } else if (selectedSortType === "shuffle") {
                if (isEnergyWaveShuffleEnabled()) {
                    setProgress("Audio...");
                    const getAudioTrackId = (track: FilterTrack) => URI.isLocal(track.uri)
                        ? undefined
                        : firstNonempty(track.trackId, track.uri.split(':')[2]);
                    const trackIds = filteredTracks.map(getAudioTrackId).filter(id => id !== undefined);
                    const allStats = await metadata.getBatchTrackStats(trackIds, (p) => { setProgress(`Audio ${Math.floor(p)}%`); });
                    const tracksWithFeatures = filteredTracks.map(track => {
                        const id = getAudioTrackId(track);
                        return { ...track, features: id ? allStats[id] : undefined };
                    });
                    const withData = tracksWithFeatures.filter(t => t.features?.energy != null);
                    const withoutData = tracksWithFeatures.filter(t => t.features?.energy == null);
                    if (withData.length >= 3) {
                        setProgress("Vibe...");
                        const waveSorted = await playback.randomizedEnergyWaveSort(withData);
                        sortedTracksForPlaylist = [...waveSorted, ...playback.shuffleArray(withoutData)];
                    } else {
                        sortedTracksForPlaylist = playback.shuffleArray(filteredTracks);
                    }
                } else {
                    sortedTracksForPlaylist = playback.shuffleArray(filteredTracks);
                }
            } else if (selectedSortType === "trueReleaseDate") {
                setProgress("0%");
                const tracksWithTrueReleaseDates = await metadata.processTrueReleaseDatesConcurrently(
                    filteredTracks,
                    (progress) => { setProgress(`${progress}%`); }
                );
                sortedTracksForPlaylist = sortTracks(tracksWithTrueReleaseDates, selectedSortType, isAscending ? "ascending" : "descending");
            } else {
                sortedTracksForPlaylist = sortTracks(filteredTracks, selectedSortType, isAscending ? "ascending" : "descending");
            }
            setProgress("100%");

            await applyFilterAction(actionType, sortedTracksForPlaylist, currentUri, selectedSortType, dependencies);
        } catch (error) {
            console.error("Error executing custom filter action:", error);
            showNotification("An error occurred. Please try again.", true);
        } finally {
            isSubmitting = false;
            if (processing) ui.resetButtons();
        }
    };

    control<HTMLButtonElement>("#btnQueue").addEventListener("click", () => { void executeAction('queue'); }, { signal });
    shadowRoot.querySelector<HTMLButtonElement>("#btnModify")?.addEventListener("click", () => { void executeAction('modify'); }, { signal });
    control<HTMLButtonElement>("#btnCreate").addEventListener("click", () => { void executeAction('create'); }, { signal });

    ui.closeMenus();
}
