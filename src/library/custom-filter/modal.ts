import type { ClientData } from '../../spotify/host.ts';
import { calendarIconSvg, infoIconSvg, removeIconSVG } from '../icons.ts';
import { formatReleaseDate } from '../track-format.ts';
import { applyFilterAction, canModifyFilterSource } from './actions.ts';
import type { FilterAction } from './actions.ts';
import { showColumnManagementModal } from './column-modal.ts';
import { loadColumnLayout, STORAGE_KEY_COLUMN_LAYOUT } from './columns.ts';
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
import type { FilterTrackRow } from './tracks.ts';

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
    const existing = document.getElementById(CUSTOM_FILTER_OVERLAY_ID);
    if (existing) {
        existing._cleanup?.();
        existing.remove();
    }

    const abortController = new AbortController();

    const { sourceName } = await playlists.fetchSourceNameAndArtist(currentUri);

    const overlay = document.createElement("div");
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
    modalContainer.querySelector = (sel) => shadowRoot.querySelector(sel);
    modalContainer.querySelectorAll = (sel) => shadowRoot.querySelectorAll(sel);

    tracks.forEach((t, i) => t.originalIndex = i);
    const originalTracks = [...tracks];
    let displayedTracks = [];
    let startIndex = 0;
    let pageSize;
    const paginationThreshold = 20;
    let isFirstLoad = true;
    let isLastLoad = false;
    let matchWholeWord = false;
    let isCompactMode = localStorage.getItem(STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE) === "true";

    let activeRanges = {};
    let activeNeedsDeferredPop = false;


    let followedDataLoaded = false;
    let followedArtistIds = new Set<ClientData>();

    const likedInit = await metadata.getLikedSongs();
    let likedSongUris = new Set<ClientData>(likedInit.map(t => t.uri));
    let likedIsrcSet = await metadata.getLikedIsrcsSet(likedInit);

    let trashSongsMap = {};
    let trashArtistsMap = {};
    try {
        trashSongsMap = JSON.parse(readSpotifyStorage("TrashSongList") || localStorage.getItem("TrashSongList") || "{}");
        trashArtistsMap = JSON.parse(readSpotifyStorage("TrashArtistList") || localStorage.getItem("TrashArtistList") || "{}");
    } catch(e) {}

    tracks.forEach(track => {
        track.isRemovedByRange = false;
        track.isRemovedByKeyword = false;
        track.isRemoved = false;

        const typeRaw = (track.albumType || track.album_type || track.track?.album?.album_type || 'album').toLowerCase();
        track.albumTypeFormatted = typeRaw === 'ep' ? 'EP' : typeRaw.charAt(0).toUpperCase() + typeRaw.slice(1);

        let isLiked = likedSongUris.has(track.uri);
        if (!isLiked && track.track?.external_ids?.isrc) {
            if (likedIsrcSet.has(track.track.external_ids.isrc)) isLiked = true;
        }
        track.isLiked = isLiked;
        track.likedStr = isLiked ? 'Yes' : 'No';

        let isTrashed = false;
        if (trashSongsMap[track.uri]) isTrashed = true;
        if (!isTrashed && track.artistUris && track.artistUris.some(uri => trashArtistsMap[uri])) isTrashed = true;
        track.isTrashed = isTrashed;
        track.trashedStr = isTrashed ? 'Yes' : 'No';

        track.explicitStr = track.explicit ? 'Explicit' : 'Clean';
    });

    let currentColumnLayout = loadColumnLayout(localStorage);

    function getHeadersHtml(layout) {
        return layout.filter(col => col.visible).map(col => {
            if (col.id === "popularity" && !fetchPop) return '';


            if (col.id === "index") return `<th class="sticky-col index-col" data-sort-key="index">#</th>`;
            if (col.id === "titleArtist") return `
                <th class="sticky-col title-col" data-sort-key="songTitle">Title</th>
                <th class="sticky-col artist-col" data-sort-key="allArtists">Artist</th>
            `;
            if (col.id === "actions") return `<th class="sticky-col actions-col">Filter</th>`;
            if (col.id === "albumTypeFormatted") return `<th data-sort-key="${col.id}">Type</th>`;


            return `<th data-sort-key="${col.id}">${col.label}</th>`;
        }).join('');
    }

    let tableHeaders = getHeadersHtml(currentColumnLayout);

    let miniPlayer = null;
    let currentPlayingUri = playback.getCurrentTrackUri();
    let observer = null;
    let titleAlbumKeywords = new Set<ClientData>();
    let artistKeywords = new Set<ClientData>();
    let keepMatchingMode = false;
    let cfLikedMode = 'all';
    let cfExplicitMode = 'all';
    let cfFollowedMode = 'all';

    let cfLiveMode = 'all';
    let cfRemixMode = 'all';
    let cfAcousticMode = 'all';
    let cfInstrumentalMode = 'all';
    let cfReleaseTypes = new Set(['album', 'ep', 'single', 'compilation']);
    let cfSelectedKeys = new Set<ClientData>();
    let cfPrimaryKeys = new Set<ClientData>();
    let cfHarmonicMode = false;
    let cfRemoveDuplicates = false;
    let cfOnePerArtist = false;
    let cfRemoveTrashed = false;
    let calculationTimeout: ReturnType<typeof setTimeout> | undefined;
    let observerRefreshTimeout: ReturnType<typeof setTimeout>;
    const albumArtRetryTimers = new Set<ReturnType<typeof setTimeout>>();
    // Row edits made after a filter change take precedence over its pending calculation.
    const manuallyEditedRows = new Set<FilterTrackRow>();
    let filterModeRadios;
    let titleToggle;
    let albumToggle;
    let artistToggle;
    let matchWholeWordToggle;
    let maxRowsSelect;
    let rangeFilterToggle;
    let keywordFilterToggle;
    let settingsLeftWrapper;

    const filterUpdates = createFilterUpdates(async () => {
        try {
            await recomputeTrackFilters();
        } finally {
            clearTimeout(calculationTimeout);
        }
    }, abortController.signal);

    function calculateTotalDuration(trackList) {
        let totalDurationMs = 0;
        trackList.forEach(track => {
            totalDurationMs += (track.durationMs || 0);
        });
        return totalDurationMs;
    }

    function formatTotalDuration(totalMs) {
        const totalSeconds = Math.floor(totalMs / 1000);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        if(hours > 0)
            return `${hours}h ${minutes}m`;
        else
            return `${minutes}m ${seconds}s`;

    }

    function updatePlaylistStats(isCalculating = false) {
        if (!modalContainer) return;

        const totalTracks = tracks.length;
        const displayedTracksCount = tracks.filter(track => !track.isRemoved).length;
        const totalDuration = calculateTotalDuration(tracks);
        const displayedDuration = calculateTotalDuration(tracks.filter(track => !track.isRemoved));
        const hasDeferred = ((activeNeedsDeferredPop));

        const statsContainer = modalContainer.querySelector<HTMLElement>(".playlist-stats-container");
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

    function loadAlbumArt(track, imgElement, maxRetries = 3, baseDelay = 200) {
        if (abortController.signal.aborted || imgElement.style.opacity === '1') {
            return;
        }

        const cached = metadata.getCachedSpotifyImage(track.uri);
        if (cached) {
            imgElement.src = cached;
            imgElement.style.opacity = '1';
            return;
        }

        let attempt = 0;
        const scheduleRetry = (delay: number) => {
            if (abortController.signal.aborted) return;
            const timer = setTimeout(() => {
                albumArtRetryTimers.delete(timer);
                void attemptLoad();
            }, delay);
            albumArtRetryTimers.add(timer);
        };

        const attemptLoad = async () => {
            if (abortController.signal.aborted) return;
            try {
                const { status, sources } = await metadata.fetchCoverArt(track.uri);
                if (abortController.signal.aborted) return;
                if (status === 429) {
                    attempt++;
                    const waitTime = baseDelay * Math.pow(2, attempt - 1);
                    console.warn(`Rate limit hit for track ${track.uri}, retrying in ${waitTime}ms (attempt ${attempt}/${maxRetries})`);
                    scheduleRetry(waitTime);
                    return;
                }

                if (sources?.length > 0) {
                    let bestSource = null;
                    for (const source of sources) {
                        if (source.width >= 40 && source.height >= 40) {
                            if (!bestSource || source.width < bestSource.width) {
                                bestSource = source;
                            }
                        }
                    }
                    const albumArtSrc = bestSource ? bestSource.url : sources[sources.length - 1].url;
                    if (albumArtSrc) {
                        metadata.cacheSpotifyImage(track.uri, albumArtSrc);
                    }

                    const tempImage = new Image();
                    tempImage.onload = () => {
                        if (abortController.signal.aborted) return;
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
            } catch (error) {
                attempt++;
                if (attempt <= maxRetries) {
                    const waitTime = baseDelay * Math.pow(2, attempt - 1);
                    scheduleRetry(waitTime);
                }
            }
        };

        attemptLoad();
    }

    function generateTableRows(tracksToDisplay) {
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
                    row += `
                    <td class="sticky-col title-col">
                        <div class="song-info">
                            <div class="main-image-container">
                                <img aria-hidden="false" draggable="false" loading="eager" src="/api/placeholder/40/40" alt="" class="main-image-image2 main-trackList-rowImage" width="40" height="40" style="border-radius: 4px; opacity: 0;" data-track-uri="${track.uri}" />
                            </div>
                            <div class="song-title-artist-wrapper">
                                <span class="song-title text-overflow" title="${format.escapeHtml(track.songTitle || track.name)}">${format.escapeHtml(track.songTitle || track.name)}</span>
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
                    row += `<td class="center-text" data-col="popularity">${track.popularity !== null ? track.popularity : "N/A"}</td>`;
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
                    if (track.features && track.features.key_raw !== undefined && track.features.key_raw !== -1) {
                        keyStr = format.key(track.features.key_raw, track.features.mode, columnFormats.key, track.features.camelot);
                    }
                    row += `<td class="center-text" data-col="${col.id}">${format.escapeHtml(keyStr)}</td>`;
                } else if (col.id === "features.loudness") {
                    let loud = track.features?.loudness;
                    row += `<td class="center-text" data-col="${col.id}">${loud !== null && loud !== undefined ? loud.toFixed(1) + " dB" : "N/A"}</td>`;
                } else if (col.id.startsWith("features.")) {
                    const feat = col.id.split(".")[1];
                    const val = track.features?.[feat];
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

    function loadMore(direction) {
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

        const playlistWrapper = modalContainer.querySelector<HTMLElement>(".playlist-wrapper");
        if (playlistWrapper) {
            if (direction === 'down') {
                playlistWrapper.scrollTop = 0;
            } else if (direction === 'up') {
                playlistWrapper.scrollTop = playlistWrapper.scrollHeight;
            }
        }
    }

    function generateLoadMoreRow(direction) {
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

    function sortTracks(tracksToSort, sortKey, direction) {
        let sortedTracks = [...tracksToSort];
        if (!sortKey || direction === 'none') return sortedTracks;

        if (sortKey === 'index') {
            return sortedTracks.sort((a, b) => direction === 'ascending' ? a.originalIndex - b.originalIndex : b.originalIndex - a.originalIndex);
        }

        const isStringField = ['songTitle', 'allArtists', 'albumName', 'albumTypeFormatted', 'likedStr', 'trashedStr', 'explicitStr', 'features.key'].includes(sortKey);

        sortedTracks.sort((a, b) => {
            let valueA = sortKey.includes('.') ? sortKey.split('.').reduce((o, k) => (o || {})[k], a) : a[sortKey];
            let valueB = sortKey.includes('.') ? sortKey.split('.').reduce((o, k) => (o || {})[k], b) : b[sortKey];

            if (sortKey === 'releaseDate' || sortKey === 'trueReleaseDate' || sortKey === 'addedAt') {
                const dateA = valueA ? new Date(valueA).getTime() : (direction === 'ascending' ? Infinity : -Infinity);
                const dateB = valueB ? new Date(valueB).getTime() : (direction === 'ascending' ? Infinity : -Infinity);

                if (dateA !== dateB) {
                    return direction === 'ascending' ? dateA - dateB : dateB - dateA;
                }

                if (sortKey === 'addedAt') return 0;

                const albumA = (sortKey === 'trueReleaseDate' ? (a.trueAlbumName || a.albumName || "") : (a.albumName || "")).toLowerCase();
                const albumB = (sortKey === 'trueReleaseDate' ? (b.trueAlbumName || b.albumName || "") : (b.albumName || "")).toLowerCase();
                const albumCompare = albumA.localeCompare(albumB);
                if (albumCompare !== 0) return direction === 'ascending' ? albumCompare : -albumCompare;

                const discNumA = sortKey === 'trueReleaseDate' ? (a.trueDiscNumber || a.discNumber || 1) : (a.discNumber || 1);
                const discNumB = sortKey === 'trueReleaseDate' ? (b.trueDiscNumber || b.discNumber || 1) : (b.discNumber || 1);
                if (discNumA !== discNumB) return direction === 'ascending' ? discNumA - discNumB : discNumB - discNumA;

                const trackNumA = sortKey === 'trueReleaseDate' ? (a.trueTrackNumber !== undefined ? a.trueTrackNumber : (a.trackNumber || 0)) : (a.trackNumber || 0);
                const trackNumB = sortKey === 'trueReleaseDate' ? (b.trueTrackNumber !== undefined ? b.trueTrackNumber : (b.trackNumber || 0)) : (b.trackNumber || 0);
                return direction === 'ascending' ? trackNumA - trackNumB : trackNumB - trackNumA;
            }

            if (isStringField) {
                valueA = (valueA === null || valueA === undefined) ? "" : String(valueA);
                valueB = (valueB === null || valueB === undefined) ? "" : String(valueB);
                return direction === 'ascending' ? valueA.localeCompare(valueB) : valueB.localeCompare(valueA);
            }

            if (sortKey === 'playCount') {
                return format.compareNullableNumeric(metadata.getPlayCountSortValue(a), metadata.getPlayCountSortValue(b), direction === 'ascending');
            }

            const parseSortNum = (val) => {
                if (val === "N/A" || val === null || val === undefined) return null;
                const n = Number(val);
                if (!Number.isFinite(n)) return null;

                if (sortKey === 'features.tempo' && n <= 0) return null;
                return n;
            };
            return format.compareNullableNumeric(parseSortNum(valueA), parseSortNum(valueB), direction === 'ascending');
        });
        return sortedTracks;
    }

    let tableBody;

    function setupIntersectionObserver() {
        if (abortController.signal.aborted) return;
        if (observer) {
            observer.disconnect();
        }

        const observerCallback = (entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    const row = entry.target;
                    const img = row.querySelector('img[data-track-uri]');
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
            root: modalContainer.querySelector<HTMLElement>('.playlist-wrapper'),
            rootMargin: '1200px 0px',
            threshold: 0.1
        });

        if(tableBody) {
            const allRows = tableBody.querySelectorAll('tr[data-track-uri]');
            allRows.forEach(row => {
                observer.observe(row);
            });

            const visibleImages = tableBody.querySelectorAll('img[data-track-uri][style="opacity: 0;"]');
            visibleImages.forEach(img => {
                const trackUri = img.dataset.trackUri;
                const track = originalTracks.find(t => t.uri === trackUri);
                if (track) {
                    loadAlbumArt(track, img);
                }
            });
        }
    }

    function updateTable(updatedTracks) {
        if(!tableBody) return;
        tableBody.innerHTML = generateTableRows(updatedTracks);
        setupIntersectionObserver();

        const existingTopRow = modalContainer.querySelector<HTMLElement>(".load-more-row-up");
        const existingBottomRow = modalContainer.querySelector<HTMLElement>(".load-more-row-down");
        if (existingTopRow) existingTopRow.remove();
        if (existingBottomRow) existingBottomRow.remove();

        const styleElement = modalContainer.querySelector<HTMLElement>(".custom-filter-load-more-style") || document.createElement("style");
        styleElement.className = "custom-filter-load-more-style";

        if (!isFirstLoad) {
            const topLoadMoreRow = generateLoadMoreRow("up");
            const firstRow = tableBody.firstChild;
            if (firstRow) {
                tableBody.insertBefore(topLoadMoreRow, firstRow);
            } else {
                tableBody.appendChild(topLoadMoreRow);
            }
        }

        if (!isLastLoad) {
            const bottomLoadMoreRow = generateLoadMoreRow("down");
            tableBody.appendChild(bottomLoadMoreRow);
        }
      updatePlaylistStats();
    }

    function calculateMinMax(tracks, filterType) {
        if (filterType === 'popularity' && !fetchPop) return { min: 0, max: 100, visualMin: 0, visualMax: 100, isLog: false };

        if (tracks.length === 0) return { min: 0, max: 0, visualMin: 0, visualMax: 0, isLog: false };

        let values = [];

        if (filterType === 'releaseDate' || filterType === 'addedAt') {
            for (const track of tracks) {
                if (track[filterType]) {
                    const d = new Date(track[filterType]);
                    let ts;
                    if (filterType === 'releaseDate') {
                        ts = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
                    } else {
                        ts = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
                    }
                    if (!isNaN(ts)) values.push(ts);
                }
            }
            if (values.length === 0) {
                const now = new Date();
                const min = Date.UTC(now.getFullYear() - 5, 0, 1);
                const max = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
                return { min, max, visualMin: min, visualMax: max, isLog: false };
            }
        } else if (filterType === 'durationMs') {
            for (const track of tracks) {
                values.push(track.durationMs || 0);
            }
        } else {
            for (const track of tracks) {
                let val = 0;
                if (filterType === 'playCount') val = (parseInt(track.playCount) || 0);
                else if (filterType === 'popularity') val = (track.popularity || 0);
                else if (filterType.startsWith('features.')) {
                    const feat = filterType.split('.')[1];
                    val = track.features?.[feat] ?? 0;
                }
                values.push(val);
            }
        }

        if (values.length === 0) return { min: 0, max: 0, visualMin: 0, visualMax: 0, isLog: false };

        let min = Math.min(...values);
        let max = Math.max(...values);
        let visualMin = min;
        let visualMax = max;

        const isLog = ['playCount',  ].includes(filterType);

        if (!isLog && ['durationMs', 'releaseDate', 'addedAt'].includes(filterType) && values.length > 10) {
            values.sort((a, b) => a - b);
            let p02 = values[Math.floor(values.length * 0.02)];
            let p98 = values[Math.floor(values.length * 0.98)];
            let range = max - min;
            if (range > 0) {
                if (p02 - min > range * 0.15) visualMin = p02;
                if (max - p98 > range * 0.15) visualMax = p98;
            }
        }

        return { min, max, visualMin, visualMax, isLog };
    }

    function formatNumber(number, isMin, filterType) {
        if (isNaN(number)) return "";
        if (filterType === 'releaseDate' || filterType === 'addedAt') {
            const date = new Date(number);
            const month = (date.getUTCMonth() + 1).toString().padStart(2, '0');
            const day = date.getUTCDate().toString().padStart(2, '0');
            const year = date.getUTCFullYear();
            return `${year}-${month}-${day}`;
        } else if (filterType === 'durationMs') {
            return format.duration(number);
        } else if (((filterType === 'playCount'))) {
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

    function parseFormattedNumber(formattedNumber) {
        if (!formattedNumber) return 0;
        formattedNumber = formattedNumber.trim();

        if (formattedNumber.includes('-') || formattedNumber.includes('/')) {
            const ts = format.parseDateFilterString(formattedNumber, false);
            if (!isNaN(ts)) return ts;
        }

        const durationMatch = formattedNumber.match(/^(\d+):(\d+)$/);
        if (durationMatch) {
            const minutes = parseInt(durationMatch[1]);
            const seconds = parseInt(durationMatch[2]);
            return minutes * 60000 + seconds * 1000;
        }

        const match = formattedNumber.match(/^([0-9.]+)([BMK])?$/i);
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

    const setSegmentedValue = (id, val) => {
        const control = modalContainer.querySelector<HTMLElement>(`#${id}`);
        if (!control) return;
        control.querySelectorAll<HTMLElement>('.segment-btn').forEach(b => b.classList.remove('active'));
        const target = control.querySelector<HTMLElement>(`.segment-btn[data-value="${val}"]`);
        if (target) target.classList.add('active');
    };

    function updateSummary() {
        const summaryWrapper = modalContainer.querySelector<HTMLElement>('#filter-summary-content');
        if (!summaryWrapper) return;
        const badges = [];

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
                    modalContainer.querySelectorAll<HTMLElement>('#cf-release-types .pill-btn').forEach(b => b.classList.add('active'));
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
                    modalContainer.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(b => b.classList.remove('active', 'harmonic-active'));
                    debouncedUpdateTrackFilters();
                }
            });
        }

        if (cfRemoveDuplicates) badges.push({ text: 'Remove Duplicates', clear: () => { cfRemoveDuplicates = false; modalContainer.querySelector<HTMLInputElement>('#cf-remove-duplicates').checked = false; debouncedUpdateTrackFilters(); } });
        if (cfOnePerArtist) badges.push({ text: 'One per Artist', clear: () => { cfOnePerArtist = false; modalContainer.querySelector<HTMLInputElement>('#cf-one-per-artist').checked = false; debouncedUpdateTrackFilters(); } });
        if (cfRemoveTrashed) badges.push({ text: 'Remove Trashed', clear: () => { cfRemoveTrashed = false; modalContainer.querySelector<HTMLInputElement>('#cf-remove-trashed').checked = false; debouncedUpdateTrackFilters(); } });

        if (rangeFilterToggle && rangeFilterToggle.checked) {
            modalContainer.querySelectorAll<HTMLElement>('.range-filter-block').forEach(block => {
                if (block.dataset.disabled === "true") return;

                const type = block.dataset.filterType;
                const isDeferred = block.dataset.deferred === 'true';

                if (isDeferred) {
                    const minStr = block.querySelector<HTMLSelectElement>('.min-val').value.trim();
                    const maxStr = block.querySelector<HTMLSelectElement>('.max-val').value.trim();

                    if (minStr || maxStr) {
                        const label = block.querySelector<HTMLElement>('.range-filter-title').textContent;
                        badges.push({
                            text: `${label}: ${minStr || '0'} - ${maxStr || 'Max'}`,
                            clear: () => {
                                block.querySelector<HTMLSelectElement>('.min-val').value = '';
                                block.querySelector<HTMLSelectElement>('.max-val').value = '';
                                debouncedUpdateTrackFilters();
                            }
                        });
                    }
                } else {
                    const sMin = block.querySelector<HTMLInputElement>('.slider-min');
                    const sMax = block.querySelector<HTMLInputElement>('.slider-max');

                    const rawMin = parseFloat(block.dataset.rawMin);
                    const rawMax = parseFloat(block.dataset.rawMax);
                    const currentMin = parseFloat(sMin.dataset.realValue);
                    const currentMax = parseFloat(sMax.dataset.realValue);

                    if (currentMin > rawMin || currentMax < rawMax) {
                        const label = block.querySelector<HTMLElement>('.range-filter-title').textContent;
                        const minStr = block.querySelector<HTMLSelectElement>('.min-val').value;
                        const maxStr = block.querySelector<HTMLSelectElement>('.max-val').value;

                        badges.push({
                            text: `${label}: ${minStr} - ${maxStr}`,
                            clear: () => {
                                sMin.value = String(0);
                                sMax.value = String(1000);
                                sMin.dataset.realValue = String(rawMin);
                                sMax.dataset.realValue = String(rawMax);
                                block.querySelector<HTMLSelectElement>('.min-val').value = formatNumber(rawMin, true, type);
                                block.querySelector<HTMLSelectElement>('.max-val').value = formatNumber(rawMax, false, type);

                                if (block.updateGradient) block.updateGradient(null, null);

                                debouncedUpdateTrackFilters();
                            }
                        });
                    }
                }
            });
        }

        if (keywordFilterToggle && keywordFilterToggle.checked) {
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
                            modalContainer.querySelector<HTMLElement>("#titleAlbumKeywords .keyword-tags-container").innerHTML = "";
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
                        modalContainer.querySelector<HTMLElement>("#artistKeywords .keyword-tags-container").innerHTML = "";
                        persistKeywords();
                        debouncedUpdateTrackFilters();
                    }
                });
            }
        }

        summaryWrapper.innerHTML = '';
        const resetAllBtn = modalContainer.querySelector<HTMLButtonElement>('#resetAllFiltersBtn');
        if (badges.length === 0) {
            summaryWrapper.innerHTML = `<div style="color: #888; font-style: italic; font-size: 13px; height: 26px; display: flex; align-items: center; margin: 0;">No active filters.</div>`;
            if (resetAllBtn) resetAllBtn.style.display = 'none';
        } else {
            if (resetAllBtn) resetAllBtn.style.display = 'block';
            badges.forEach(b => {
                const badge = document.createElement("span");
                badge.className = "summary-badge";
                badge.innerHTML = `${b.text} <span class="badge-remove" style="margin-left: 6px; cursor: pointer; opacity: 0.7;" title="Remove Filter">&times;</span>`;
                const removeBtn = badge.querySelector<HTMLElement>('.badge-remove');
                removeBtn.addEventListener('click', () => { b.clear(); });
                removeBtn.addEventListener('mouseenter', function() { this.style.opacity = '1'; });
                removeBtn.addEventListener('mouseleave', function() { this.style.opacity = '0.7'; });
                summaryWrapper.appendChild(badge);
            });
        }
    }

    function persistKeywords() {
        if (abortController.signal.aborted) return;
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
        if (abortController.signal.aborted) return;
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
            if (abortController.signal.aborted) return;
            followedArtistIds = new Set<ClientData>(followed.map(a => a.id));
            followedDataLoaded = true;
        }

        activeRanges = {};
        if (rangeFilterEnabled) {
            modalContainer.querySelectorAll<HTMLElement>('.range-filter-block').forEach(block => {
                const type = block.dataset.filterType;
                const isDeferred = block.dataset.deferred === 'true';

                if (isDeferred) {
                    const inputMin = block.querySelector<HTMLInputElement>('.min-val');
                    const inputMax = block.querySelector<HTMLInputElement>('.max-val');
                    const minStr = inputMin.value.trim();
                    const maxStr = inputMax.value.trim();

                    if (minStr !== "" || maxStr !== "") {
                        activeRanges[type] = {
                            min: minStr !== "" ? parseFormattedNumber(minStr) : 0,
                            max: maxStr !== "" ? parseFormattedNumber(maxStr) : Infinity
                        };
                    }
                } else {
                    if (block.style.opacity === '0.5') return;
                    const sMin = block.querySelector<HTMLElement>('.slider-min');
                    const sMax = block.querySelector<HTMLElement>('.slider-max');

                    const rawMin = parseFloat(block.dataset.rawMin);
                    const rawMax = parseFloat(block.dataset.rawMax);
                    const currentMin = parseFloat(sMin.dataset.realValue);
                    const currentMax = parseFloat(sMax.dataset.realValue);

                    if (currentMin > rawMin || currentMax < rawMax) {
                        activeRanges[type] = {
                            min: currentMin,
                            max: currentMax
                        };
                    }
                }
            });
        }

        const nowMs = Date.now();
        let needsDeferredPop = false;


        tracks.forEach((track) => {
            track.isRemovedByRange = false;
            track.isRemovedByKeyword = false;
            track.isRemovedByStatus = false;

            if (rangeFilterEnabled) {
                for (const [type, limits] of Object.entries<ClientData>(activeRanges)) {
                    if (type === 'popularity' && !fetchPop) {
                        needsDeferredPop = true;
                        continue;
                    }


                    let trackValue = 0;
                    let hasValue = true;

                    if (type === 'releaseDate' || type === 'addedAt') {
                        if (!track[type]) {
                            hasValue = false;
                        } else {
                            const trackDate = new Date(track[type]);
                            if (type === 'releaseDate') {
                                trackValue = Date.UTC(trackDate.getUTCFullYear(), trackDate.getUTCMonth(), trackDate.getUTCDate());
                            } else {
                                trackValue = Date.UTC(trackDate.getFullYear(), trackDate.getMonth(), trackDate.getDate());
                            }
                            if (isNaN(trackValue)) hasValue = false;
                        }
                    } else if (type === 'durationMs') {
                        trackValue = track.durationMs || 0;
                    } else if (type === 'playCount') {
                        trackValue = parseInt(String(track.playCount), 10) || 0;
                    } else if (type === 'popularity') {
                        trackValue = track.popularity || 0;
                    } else if (type.startsWith("features.")) {
                        const feat = type.split('.')[1];
                        trackValue = track.features?.[feat] ?? 0;
                    }

                    if (!hasValue || isNaN(trackValue) || trackValue < limits.min || trackValue > limits.max) {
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
                                    (filterTitle && regex.test(track.songTitle || track.name || "")) ||
                                    (filterAlbum && regex.test(track.albumName || track.track?.album?.name || ""))
                                );
                            });

                    const artistMatch =
                        artistKeywords.size === 0
                            ? null
                            : [...artistKeywords].some((keyword) => {
                                const regex = matchWholeWord
                                    ? new RegExp(`\\b${format.escapeRegExp(keyword)}\\b`, "i")
                                    : new RegExp(format.escapeRegExp(keyword), "i");
                                return filterArtist && regex.test(track.allArtists || track.artistName || track.artists?.map(a => a.name).join(", ") || "");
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
                const rawTrackName = track.songTitle || track.name || "";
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
                    const type = (track.albumType || track.album_type || track.track?.album?.album_type || 'album').toLowerCase();
                    const albumName = (track.albumName || track.track?.album?.name || '').toLowerCase();
                    const artist = (track.artistName || track.artists?.[0]?.name || '').toLowerCase();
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
                    let trackArtistIds = [];
                    if (track.artistUris) trackArtistIds = track.artistUris.map(u => u.split(':')[2]);
                    else if (track.artists) trackArtistIds = track.artists.map(a => a.id || (a.uri ? a.uri.split(':')[2] : null)).filter(Boolean);

                    const isAnyFollowed = trackArtistIds.some(id => followedArtistIds.has(id));
                    if (cfFollowedMode === 'require' && !isAnyFollowed) track.isRemovedByStatus = true;
                    if (cfFollowedMode === 'exclude' && isAnyFollowed) track.isRemovedByStatus = true;
                }

                if (!track.isRemovedByStatus && cfRemoveTrashed) {
                    if (trashSongsMap[track.uri]) track.isRemovedByStatus = true;
                    if (!track.isRemovedByStatus && track.artistUris && track.artistUris.some(uri => trashArtistsMap[uri])) track.isRemovedByStatus = true;
                }
            }
        });

        let survivingTracks = tracks.filter(t => !t.isRemovedByRange && !t.isRemovedByKeyword && !t.isRemovedByStatus);

        if ((cfRemoveDuplicates || cfOnePerArtist) && survivingTracks.length > 0) {
            if (!fetchPop) {
                needsDeferredPop = true;
            } else {
                const { unique } = await metadata.deduplicate(survivingTracks, cfOnePerArtist);
                if (abortController.signal.aborted) return;
                markExcludedFilterRows(tracks, new Set(unique));
                survivingTracks = unique;
            }
        }

        if (cfOnePerArtist && survivingTracks.length > 0) {
            const artistBestTrack = new Map();
            survivingTracks.forEach(track => {
                const rawArtist = track.artists?.[0]?.name || track.artistName || "Unknown Artist";
                const artistKey = rawArtist.toLowerCase().trim();
                const currentBest = artistBestTrack.get(artistKey);
                const getScore = (t) => {
                    if (t.playCount !== "N/A" && t.playCount != null) return Number(t.playCount);
                    return t.popularity || 0;
                };
                if (!currentBest || getScore(track) > getScore(currentBest)) {
                    artistBestTrack.set(artistKey, track);
                }
            });
            const bestSet = new Set(artistBestTrack.values());
            markExcludedFilterRows(tracks, bestSet);
        }

        activeNeedsDeferredPop = needsDeferredPop;


        applyFilterRowSelection(tracks, manuallyEditedRows);

        const finalSurvivingTracks = tracks.filter(t => !t.isRemoved);

        modalContainer.querySelectorAll<HTMLElement>('.range-filter-block').forEach(block => {
            const type = block.dataset.filterType;
            if (!block.updateGradient || block.dataset.deferred === 'true' || block.dataset.disabled === 'true') return;

            if (finalSurvivingTracks.length === 0) {
                let p1 = (parseInt(block.querySelector<HTMLSelectElement>('.slider-min').value) / 1000) * 100;
                block.updateGradient(p1, p1);
                return;
            }

            let minVal = Infinity;
            let maxVal = -Infinity;

            for (const t of finalSurvivingTracks) {
                let trackValue = NaN;
                if (type === 'releaseDate' || type === 'addedAt') {
                    if (t[type]) {
                        const d = new Date(t[type]);
                        if (type === 'releaseDate') {
                            trackValue = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
                        } else {
                            trackValue = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
                        }
                    }
                } else if (type === 'durationMs') {
                    trackValue = t.durationMs || 0;
                } else if (type === 'playCount') {
                    trackValue = parseInt(String(t.playCount), 10) || 0;
                } else if (type === 'popularity') {
                    trackValue = t.popularity || 0;
                } else if (type.startsWith("features.")) {
                    const feat = type.split('.')[1];
                    trackValue = t.features?.[feat] ?? 0;
                }

                if (!isNaN(trackValue)) {
                    if (trackValue < minVal) minVal = trackValue;
                    if (trackValue > maxVal) maxVal = trackValue;
                }
            }

            if (minVal === Infinity || maxVal === -Infinity) {
                let p1 = (parseInt(block.querySelector<HTMLSelectElement>('.slider-min').value) / 1000) * 100;
                block.updateGradient(p1, p1);
            } else {
                let sPosMin = block.valToPos(minVal);
                let sPosMax = block.valToPos(maxVal);
                block.updateGradient(sPosMin, sPosMax);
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

    function initializeRangeFilters(signal) {
        const blocks = modalContainer.querySelectorAll<HTMLElement>('.range-filter-block');
        blocks.forEach(block => {
            const type = block.dataset.filterType;
            const isDeferred = block.dataset.deferred === 'true';

            const scaleParams = calculateMinMax(tracks, type);

            block.dataset.rawMin = String(scaleParams.min);
            block.dataset.rawMax = String(scaleParams.max);

            const isZeroRange = (scaleParams.min === scaleParams.max && type !== 'durationMs');

            const shouldDisable = (isZeroRange);

            if (shouldDisable) {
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

            const inputMin = block.querySelector<HTMLInputElement>('.min-val');
            const inputMax = block.querySelector<HTMLInputElement>('.max-val');

            const attachWheelPrevent = (input, handler, minB, maxB) => {
                if (input.type === 'number') {
                    input.min = minB;
                    input.max = maxB;
                    input.addEventListener('wheel', (e) => {
                        if (document.activeElement === input) {
                            e.preventDefault();
                            const stepAttr = input.getAttribute('step');
                            const step = (stepAttr && stepAttr !== 'any') ? parseFloat(stepAttr) : 1;
                            let val = parseFloat(input.value) || 0;
                            val = e.deltaY < 0 ? val + step : val - step;

                            if (val < minB) val = minB;
                            if (val > maxB) val = maxB;

                            input.value = val;
                            handler();
                        }
                    }, { passive: false });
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

            let minGap = type === 'durationMs' ? 1000 : (type.startsWith('features.') ? 1 : 0);

            const sliderMin = block.querySelector<HTMLInputElement>('.slider-min');
            const sliderMax = block.querySelector<HTMLInputElement>('.slider-max');
            const trackEl = block.querySelector<HTMLElement>('.slider-track');

            const posToVal = (pos) => {
                if (pos <= 0) return scaleParams.min;
                if (pos >= 1000) return scaleParams.max;
                let mappedPos = pos / 1000;
                let val;
                if (scaleParams.isLog) {
                    let minL = Math.log(scaleParams.min + 1);
                    let maxL = Math.log(scaleParams.max + 1);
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

            const valToPos = (val) => {
                if (val <= scaleParams.min) return 0;
                if (val >= scaleParams.max) return 1000;
                if (scaleParams.isLog) {
                    let minL = Math.log(scaleParams.min + 1);
                    let maxL = Math.log(scaleParams.max + 1);
                    if (maxL === minL) return 0;
                    let valL = Math.log(val + 1);
                    return Math.round(((valL - minL) / (maxL - minL)) * 1000);
                } else {
                    if (val <= scaleParams.visualMin) return 1;
                    if (val >= scaleParams.visualMax) return 999;
                    if (scaleParams.visualMax === scaleParams.visualMin) return 0;
                    return Math.round(((val - scaleParams.visualMin) / (scaleParams.visualMax - scaleParams.visualMin)) * 1000);
                }
            };

            sliderMin.min = String(0); sliderMin.max = String(1000); sliderMin.value = String(0);
            sliderMax.min = String(0); sliderMax.max = String(1000); sliderMax.value = String(1000);

            sliderMin.dataset.realValue = String(scaleParams.min);
            sliderMax.dataset.realValue = String(scaleParams.max);

            inputMin.value = formatNumber(scaleParams.min, true, type);
            inputMax.value = formatNumber(scaleParams.max, false, type);

            let isTrackDragging = false;
            let trueSurvivingMinPos = null;
            let trueSurvivingMaxPos = null;
            let syncedP1 = 0;
            let syncedP2 = 1000;

            const fillColor = (newTrueMin = trueSurvivingMinPos, newTrueMax = trueSurvivingMaxPos, isFromFilterUpdate = false) => {
                let currentP1 = parseInt(sliderMin.value);
                let currentP2 = parseInt(sliderMax.value);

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

                let p1 = (currentP1 / 1000) * 100;
                let p2 = (currentP2 / 1000) * 100;

                if (visualMin === null || visualMax === null) {
                    trackEl.style.background = `linear-gradient(to right, #4d4d4d 0%, #4d4d4d ${p1}%, #1ed760 ${p1}%, #1ed760 ${p2}%, #4d4d4d ${p2}%, #4d4d4d 100%)`;
                    return;
                }

                let s1 = (visualMin / 1000) * 100;
                let s2 = (visualMax / 1000) * 100;

                let dzLeftEnd = Math.max(p1, Math.min(s1, p2));
                let dzRightStart = Math.min(p2, Math.max(s2, p1));

                trackEl.style.background = `linear-gradient(to right, #4d4d4d 0%, #4d4d4d ${p1}%, #5a1919 ${p1}%, #5a1919 ${dzLeftEnd}%, #1ed760 ${dzLeftEnd}%, #1ed760 ${dzRightStart}%, #5a1919 ${dzRightStart}%, #5a1919 ${p2}%, #4d4d4d ${p2}%, #4d4d4d 100%)`;
            };

            block.updateGradient = (min, max) => fillColor(min, max, true);
            block.valToPos = valToPos;

            const slideOne = () => {
                sliderMin.style.zIndex = '10';
                sliderMax.style.zIndex = '9';

                let pos = parseInt(sliderMin.value);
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

                let maxV = parseFloat(sliderMax.dataset.realValue);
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

                let pos = parseInt(sliderMax.value);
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

                let minV = parseFloat(sliderMin.dataset.realValue);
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

                    if (isNaN(v1)) v1 = parseFloat(sliderMin.dataset.realValue);
                    if (isNaN(v2)) v2 = parseFloat(sliderMax.dataset.realValue);
                } else {
                    v1 = parseFormattedNumber(inputMin.value);
                    v2 = parseFormattedNumber(inputMax.value);

                    if (v1 === 0 && inputMin.value !== "0" && !inputMin.value.includes("0")) v1 = parseFloat(sliderMin.dataset.realValue);
                    if (v2 === 0 && inputMax.value !== "0" && !inputMax.value.includes("0")) v2 = parseFloat(sliderMax.dataset.realValue);
                }

                v1 = Math.max(scaleParams.min, Math.min(v1, scaleParams.max));
                v2 = Math.max(scaleParams.min, Math.min(scaleParams.max, v2));

                if (v2 < v1 + minGap) v2 = Math.min(scaleParams.max, v1 + minGap);

                v1 = Math.round(v1);
                v2 = Math.round(v2);

                inputMin.value = formatNumber(v1, true, type);
                inputMax.value = formatNumber(v2, false, type);

                sliderMin.dataset.realValue = v1;
                sliderMax.dataset.realValue = v2;

                sliderMin.value = String(valToPos(v1));
                sliderMax.value = String(valToPos(v2));

                if (parseInt(sliderMax.value) <= parseInt(sliderMin.value)) {
                    if (Number(sliderMin.value) > 0) sliderMin.value = String(parseInt(sliderMax.value) - 1);
                    else sliderMax.value = String(parseInt(sliderMin.value) + 1);
                }

                fillColor();
                debouncedUpdateTrackFilters();
            };

            const handleTrackClick = (e) => {
                const rect = trackEl.getBoundingClientRect();
                let p = (e.clientX - rect.left) / rect.width;
                p = Math.max(0, Math.min(1, p));
                let pos = Math.round(p * 1000);

                const d1 = Math.abs(pos - parseInt(sliderMin.value));
                const d2 = Math.abs(pos - parseInt(sliderMax.value));
                if (d1 <= d2) { sliderMin.value = String(pos); slideOne(); }
                else { sliderMax.value = String(pos); slideTwo(); }
            };

            const snapHandles = () => {
                sliderMin.value = String(valToPos(parseFloat(sliderMin.dataset.realValue)));
                sliderMax.value = String(valToPos(parseFloat(sliderMax.dataset.realValue)));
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
            if (abortController.signal.aborted) return;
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

    const availableCamelotKeys = new Set<ClientData>();
    tracks.forEach(t => {
        const camelot = metadata.getCamelotKey(t.features);
        if (camelot) availableCamelotKeys.add(camelot);
    });

    const camelotFilterEntries = [];
    for (let k = 0; k < 12; k++) {
        for (let m = 0; m <= 1; m++) {
            const camelot = format.key(k, m, 'camelot');
            const standard = format.key(k, m, 'standard');
            const order = parseInt(camelot, 10) * 2 + (camelot.slice(-1) === 'B' ? 1 : 0);
            camelotFilterEntries.push({ camelot, standard, order });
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
        const isMajorA = a.camelot.slice(-1) === 'B';
        const isMajorB = b.camelot.slice(-1) === 'B';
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
        overlay.style.opacity = "1";
    });

    updatePlaylistStats();

    const controlsEl = modalContainer.querySelector<HTMLElement>('.top-right-controls');
    const headerEl = modalContainer.querySelector<HTMLElement>('.sp-cf-header');

    const updatePosition = () => {
        if (!controlsEl || !overlay.isConnected) return;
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

    const onKeyDown = (e) => {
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

    let isCleanedUp = false;
    const cleanup = () => {
        if (isCleanedUp) return;
        isCleanedUp = true;
        clearTimeout(calculationTimeout);
        clearTimeout(observerRefreshTimeout);
        albumArtRetryTimers.forEach(timer => clearTimeout(timer));
        albumArtRetryTimers.clear();
        if (observer) {
            observer.disconnect();
        }
        miniPlayer?.destroy();
        window.removeEventListener('resize', updatePosition);
        document.removeEventListener('keydown', onKeyDown);

        abortController.abort();

        overlay.style.pointerEvents = "none";
        overlay.style.opacity = "0";
        setTimeout(() => overlay.remove(), 200);
    };
    overlay._cleanup = cleanup;

    window.addEventListener('resize', updatePosition);
    document.addEventListener('keydown', onKeyDown);

    requestAnimationFrame(updatePosition);

    const closeBtn = modalContainer.querySelector<HTMLButtonElement>("#closeCustomFilterModalBtn");
    if (closeBtn) {
        closeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            cleanup();
        });
    }

    tableBody = modalContainer.querySelector(".tracklist-table tbody");
    setupTableEventListeners(tableBody, originalTracks, abortController.signal);

    settingsLeftWrapper = modalContainer.querySelector('.keyword-wrapper');
    keywordFilterToggle = modalContainer.querySelector("#keywordFilterToggle");

    modalContainer.querySelectorAll<HTMLElement>('.pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const type = btn.dataset.type;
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

    const harmonicGroup = (camelot) => {
        const num = parseInt(camelot, 10);
        const letter = camelot.slice(-1);
        if (isNaN(num) || (letter !== 'A' && letter !== 'B')) return [camelot];
        const wrap = (n) => ((n - 1 + 12) % 12) + 1;
        const relative = letter === 'A' ? 'B' : 'A';
        return [`${num}${letter}`, `${wrap(num + 1)}${letter}`, `${wrap(num - 1)}${letter}`, `${num}${relative}`];
    };

    const updateKeyPillUI = () => {
        modalContainer.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(b => {
            const cam = b.dataset.camelot;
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

    modalContainer.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const cam = btn.dataset.camelot;
            if (cfPrimaryKeys.has(cam)) {
                cfPrimaryKeys.delete(cam);
            } else {
                cfPrimaryKeys.add(cam);
            }
            refreshKeySelection();
            debouncedUpdateTrackFilters();
        });
    });

    const keyFilterHeaderBtn = modalContainer.querySelector<HTMLElement>('#keyFilterHeaderBtn');
    const keyFilterBlock = modalContainer.querySelector<HTMLElement>('#keyFilterBlock');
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

    const cfHarmonicToggleBtn = modalContainer.querySelector<HTMLButtonElement>('#cfHarmonicToggleBtn');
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

    const resetKeyFilterBtn = modalContainer.querySelector<HTMLButtonElement>('#resetKeyFilterBtn');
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

    const setSegmented = (id, callback) => {
        const control = modalContainer.querySelector<HTMLElement>(`#${id}`);
        if (!control) return;
        control.querySelectorAll<HTMLElement>('.segment-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                control.querySelectorAll<HTMLElement>('.segment-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                callback(btn.dataset.value);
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

    modalContainer.querySelector<HTMLInputElement>('#cf-remove-duplicates').addEventListener('change', e => { cfRemoveDuplicates = (e.target as HTMLInputElement).checked; debouncedUpdateTrackFilters(); });
    modalContainer.querySelector<HTMLInputElement>('#cf-one-per-artist').addEventListener('change', e => { cfOnePerArtist = (e.target as HTMLInputElement).checked; debouncedUpdateTrackFilters(); });
    modalContainer.querySelector<HTMLInputElement>('#cf-remove-trashed').addEventListener('change', e => { cfRemoveTrashed = (e.target as HTMLInputElement).checked; debouncedUpdateTrackFilters(); });
    rangeFilterToggle = modalContainer.querySelector("#rangeFilterToggle");
    filterModeRadios = modalContainer.querySelectorAll<HTMLInputElement>('input[name="filterMode"]');
    titleToggle = modalContainer.querySelector("#titleToggle");
    albumToggle = modalContainer.querySelector("#albumToggle");
    const titleAlbumContainer = modalContainer.querySelector<HTMLElement>("#titleAlbumKeywords");
    const artistContainer = modalContainer.querySelector<HTMLElement>("#artistKeywords");
    matchWholeWordToggle = modalContainer.querySelector("#matchWholeWordToggle");
    artistToggle = modalContainer.querySelector("#artistToggle");
    maxRowsSelect = modalContainer.querySelector(".max-rows-select");

    const compactBtn = modalContainer.querySelector<HTMLButtonElement>('#compactModeToggleBtn');
    const tracklistTable = modalContainer.querySelector<HTMLElement>('.tracklist-table');

    compactBtn.addEventListener('click', () => {
        isCompactMode = !isCompactMode;
        localStorage.setItem(STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE, String(isCompactMode));
        tracklistTable.classList.toggle('compact-mode', isCompactMode);

        compactBtn.classList.toggle('active', isCompactMode);
        compactBtn.innerHTML = isCompactMode ? compactIconSvg : normalIconSvg;
        compactBtn.title = isCompactMode ? 'Switch to Normal View' : 'Switch to Compact View';
    });

    keepMatchingMode = false;
    titleToggle.checked = localStorage.getItem(STORAGE_KEY_FILTER_TITLE) !== "false";
    albumToggle.checked = localStorage.getItem(STORAGE_KEY_FILTER_ALBUM) !== "false";
    artistToggle.checked = localStorage.getItem(STORAGE_KEY_FILTER_ARTIST) !== "false";
    matchWholeWord = localStorage.getItem(STORAGE_KEY_MATCH_WHOLE_WORD) === "true";
    const savedPageSize = localStorage.getItem(STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE);
    maxRowsSelect.value = savedPageSize || "100";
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

        const playlistWrapper = modalContainer.querySelector<HTMLElement>(".playlist-wrapper");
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

    const uniqueArtistNames = new Set<ClientData>();
    tracks.forEach(t => {
        if (t.artists) t.artists.forEach(a => uniqueArtistNames.add(a.name));
        else if (t.artistName) uniqueArtistNames.add(t.artistName);
        else if (t.allArtists) t.allArtists.split(",").forEach(a => uniqueArtistNames.add(a.trim()));
    });
    const autocompleteArtists = Array.from(uniqueArtistNames).filter(Boolean);

    ui.setupKeywordInput(titleAlbumContainer, titleAlbumKeywords, onKeywordsChanged, abortController.signal, 'general');
    ui.setupKeywordInput(artistContainer, artistKeywords, onKeywordsChanged, abortController.signal, 'artist', autocompleteArtists);

    updateSummary();

    let currentSort = { key: null, direction: 'none' };
    function updateHeaderText(header, direction) {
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
        modalContainer.querySelectorAll<HTMLElement>(".tracklist-table th[data-sort-key]").forEach(header => {
            header.addEventListener('click', () => {
                const sortKey = header.dataset.sortKey;

                modalContainer.querySelectorAll<HTMLElement>(".tracklist-table th[data-sort-key]").forEach(h => {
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

                let sortedTracks;
                if (currentSort.direction === 'none') {
                    sortedTracks = [...originalTracks];
                } else {
                    sortedTracks = sortTracks(tracks, currentSort.key, currentSort.direction);
                }
                tracks = sortedTracks;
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

    const viewControls = modalContainer.querySelector<HTMLElement>(".view-controls-container");
    if (viewControls) viewControls.style.display = "flex";

    miniPlayer = playback.createMiniPlayerController({
      root: shadowRoot,
      rightSlotContent: viewControls,
      signal: abortController.signal,
      onTrackChange: (uri) => {
        currentPlayingUri = uri;
        if (!tableBody) return;
        const rows = tableBody.querySelectorAll("tr[data-track-uri]");
        rows.forEach(r => r.classList.toggle("is-playing", r.dataset.trackUri === uri));
      }
    });

    if (abortController.signal.aborted) return;

    const playerWrapper = modalContainer.querySelector<HTMLElement>(".playlist-player-wrapper");
    if (playerWrapper) playerWrapper.appendChild(miniPlayer.element);

    const refreshColumns = () => {
        const thead = modalContainer.querySelector<HTMLElement>(".tracklist-table thead tr");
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

    modalContainer.querySelector<HTMLButtonElement>("#manageColumnsBtn").addEventListener("click", () => {
        showColumnManagementModal(currentColumnLayout, {
            formats: columnFormats,
            saveSettings,
            signal: abortController.signal,
            onSave: (newLayout) => {
                currentColumnLayout = newLayout;
                localStorage.setItem(STORAGE_KEY_COLUMN_LAYOUT, JSON.stringify(currentColumnLayout));
                refreshColumns();
            },
            onFormatChange: refreshColumns,
        });
    });

    initializeRangeFilters(abortController.signal);

    rangeFiltersConfig.forEach(cfg => {
        if (cfg.type === 'date') {
            ui.setupDatePicker(modalContainer, `cf-min-val-${cfg.id.replace('.','-')}`, `cf-min-picker-${cfg.id.replace('.','-')}`, `cf-min-btn-${cfg.id.replace('.','-')}`);
            ui.setupDatePicker(modalContainer, `cf-max-val-${cfg.id.replace('.','-')}`, `cf-max-picker-${cfg.id.replace('.','-')}`, `cf-max-btn-${cfg.id.replace('.','-')}`);
        }
    });

    modalContainer.querySelector<HTMLButtonElement>('#resetTrackVersionsBtn').addEventListener('click', (e) => {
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

    modalContainer.querySelector<HTMLButtonElement>('#resetTrackStatusBtn').addEventListener('click', (e) => {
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
        modalContainer.querySelectorAll<HTMLElement>('#cf-release-types .pill-btn').forEach(b => b.classList.add('active'));

        cfSelectedKeys.clear();
        cfPrimaryKeys.clear();
        modalContainer.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(b => b.classList.remove('active', 'harmonic-active'));

        cfRemoveDuplicates = false;
        const dupToggle = modalContainer.querySelector<HTMLInputElement>('#cf-remove-duplicates');
        if (dupToggle) dupToggle.checked = false;

        cfOnePerArtist = false;
        const artistToggleInput = modalContainer.querySelector<HTMLInputElement>('#cf-one-per-artist');
        if (artistToggleInput) artistToggleInput.checked = false;

        cfRemoveTrashed = false;
        const trashToggle = modalContainer.querySelector<HTMLInputElement>('#cf-remove-trashed');
        if (trashToggle) trashToggle.checked = false;

        debouncedUpdateTrackFilters();
    });

    modalContainer.querySelector<HTMLButtonElement>('#resetAllFiltersBtn').addEventListener('click', (e) => {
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
        modalContainer.querySelectorAll<HTMLElement>('#cf-release-types .pill-btn').forEach(b => b.classList.add('active'));

        cfSelectedKeys.clear();
        cfPrimaryKeys.clear();
        modalContainer.querySelectorAll<HTMLElement>('.key-pill-btn').forEach(b => b.classList.remove('active', 'harmonic-active'));

        cfRemoveDuplicates = false;
        const dupToggle = modalContainer.querySelector<HTMLInputElement>('#cf-remove-duplicates');
        if (dupToggle) dupToggle.checked = false;

        cfOnePerArtist = false;
        const artistToggleInput = modalContainer.querySelector<HTMLInputElement>('#cf-one-per-artist');
        if (artistToggleInput) artistToggleInput.checked = false;

        cfRemoveTrashed = false;
        const trashToggle = modalContainer.querySelector<HTMLInputElement>('#cf-remove-trashed');
        if (trashToggle) trashToggle.checked = false;

        modalContainer.querySelectorAll<HTMLElement>('.range-filter-block').forEach(block => {
            if (block.dataset.disabled === "true") return;

            const type = block.dataset.filterType;
            const isDeferred = block.dataset.deferred === 'true';

            if (isDeferred) {
                block.querySelector<HTMLSelectElement>('.min-val').value = '';
                block.querySelector<HTMLSelectElement>('.max-val').value = '';
            } else {
                const rawMin = parseFloat(block.dataset.rawMin);
                const rawMax = parseFloat(block.dataset.rawMax);
                const sMin = block.querySelector<HTMLInputElement>('.slider-min');
                const sMax = block.querySelector<HTMLInputElement>('.slider-max');

                sMin.value = String(0);
                sMax.value = String(1000);
                sMin.dataset.realValue = String(rawMin);
                sMax.dataset.realValue = String(rawMax);

                sMin.style.zIndex = '9';
                sMax.style.zIndex = '10';

                block.querySelector<HTMLSelectElement>('.min-val').value = formatNumber(rawMin, true, type);
                block.querySelector<HTMLSelectElement>('.max-val').value = formatNumber(rawMax, false, type);

                if (type === 'releaseDate' || type === 'addedAt') {
                    const minPicker = block.querySelector<HTMLInputElement>('.date-picker-hidden[id^="cf-min-picker"]');
                    const maxPicker = block.querySelector<HTMLInputElement>('.date-picker-hidden[id^="cf-max-picker"]');
                    if (minPicker) minPicker.value = '';
                    if (maxPicker) maxPicker.value = '';
                }

                if (block.updateGradient) block.updateGradient(null, null);
            }
        });

        const kwToggle = modalContainer.querySelector<HTMLInputElement>('#keywordFilterToggle');
        if (kwToggle && kwToggle.checked) {
            kwToggle.checked = false;
            kwToggle.dispatchEvent(new Event('change'));
        }

        debouncedUpdateTrackFilters();
    });

    rangeFilterToggle.addEventListener("change", () => {
        updateTrackFilters();
    });

    matchWholeWordToggle.addEventListener("change", (e) => {
        matchWholeWord = e.target.checked;
        localStorage.setItem(STORAGE_KEY_MATCH_WHOLE_WORD, String(matchWholeWord));
        updateTrackFilters();
    });

    settingsLeftWrapper.classList.toggle('disabled', !keywordFilterToggle.checked);

    keywordFilterToggle.addEventListener("change", (e) => {
        settingsLeftWrapper.classList.toggle('disabled', !e.target.checked);

        if (!e.target.checked) {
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
        radio.addEventListener("change", (e) => {
            keepMatchingMode = e.target.value === "keep";
            updateTrackFilters();
        });
    });

    const titleAlbumInput = modalContainer.querySelector<HTMLInputElement>("#titleAlbumKeywords .keyword-input");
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

    const sortTypeSelect = modalContainer.querySelector<HTMLSelectElement>(".sort-type-select");
    let selectedSortType = "default";
    let isAscending = false;

    sortTypeSelect.addEventListener("change", () => {
        selectedSortType = sortTypeSelect.value;
    });

    const sortDirectionBtn = modalContainer.querySelector<HTMLButtonElement>('#sortDirectionBtn');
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

    modalContainer.querySelectorAll<HTMLElement>('.sp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            modalContainer.querySelectorAll<HTMLElement>('.sp-tab-btn').forEach(b => b.classList.remove('active'));
            modalContainer.querySelectorAll<HTMLElement>('.sp-tab-content').forEach(c => c.classList.remove('active'));
            btn.classList.add('active');
            modalContainer.querySelector<HTMLElement>(`#tab-${btn.dataset.tab}`).classList.add('active');
        });
    });

    function setupTableEventListeners(tableBody, originalTracks, signal) {
      if (!tableBody) return;

      let isRemoveDragging = false;
      let dragTargetState = false;
      let lastProcessedRowIndex = null;
      let activeRow = null;
      let statsScheduled = false;

      const scheduleStatsUpdate = () => {
        if (statsScheduled) return;
        statsScheduled = true;
        requestAnimationFrame(() => {
          updatePlaylistStats();
          statsScheduled = false;
        });
      };

      const getTrackFromRow = (row) => {
        if (!row || row.classList.contains("load-more-row")) return null;
        const idx = parseInt(row.dataset.rowIndex, 10);
        return (!isNaN(idx) && originalTracks[idx]) ? originalTracks[idx] : originalTracks.find(t => t.uri === row.dataset.trackUri);
      };

      const applyRowRemovalState = (row, track, targetState) => {
        if (track.isRemoved === targetState) return false;
        track.isRemoved = targetState;
        manuallyEditedRows.add(track);
        row.classList.toggle("removed", targetState);
        const btn = row.querySelector(".remove-button");
        if (btn) btn.innerHTML = targetState ? restoreIconSVG : removeIconSVG;
        return true;
      };

      tableBody.addEventListener("mousedown", (event) => {
        if (event.button !== 0) return;
        const actionsCell = event.target.closest(".actions-col");
        if (!actionsCell) return;
        const row = actionsCell.closest("tr");
        const track = getTrackFromRow(row);
        if (!track) return;
        event.preventDefault();
        dragTargetState = !track.isRemoved;
        isRemoveDragging = true;
        lastProcessedRowIndex = row.dataset.rowIndex ?? row.dataset.trackUri;
        if (applyRowRemovalState(row, track, dragTargetState)) {
          scheduleStatsUpdate();
        }
      });

      tableBody.addEventListener("mouseover", (event) => {
        if (!isRemoveDragging) return;
        const actionsCell = event.target.closest(".actions-col");
        if (!actionsCell) return;
        const row = actionsCell.closest("tr");
        const rowId = row?.dataset.rowIndex ?? row?.dataset.trackUri;
        if (!rowId || rowId === lastProcessedRowIndex) return;
        lastProcessedRowIndex = rowId;
        const track = getTrackFromRow(row);
        if (!track) return;
        if (applyRowRemovalState(row, track, dragTargetState)) {
          scheduleStatsUpdate();
        }
      });

      const stopDragging = () => {
        if (isRemoveDragging) {
          isRemoveDragging = false;
          lastProcessedRowIndex = null;
          updatePlaylistStats();
        }
      };

      window.addEventListener("mouseup", stopDragging, { signal });
      window.addEventListener("blur", stopDragging, { signal });

      tableBody.addEventListener("click", (event) => {
        const actionsCell = event.target.closest(".actions-col");
        if (actionsCell) {
          if (event.detail > 0) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const row = actionsCell.closest("tr");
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
      });

      tableBody.addEventListener("dblclick", (event) => {
        if (event.target.closest(".actions-col")) return;
        const row = event.target.closest("tr");
        if (!row || row.classList.contains("load-more-row")) return;
        const trackUri = row.dataset.trackUri;
        if (trackUri) {
          if (activeRow && activeRow !== row) activeRow.classList.remove("active");
          row.classList.add("active");
          activeRow = row;
          const track = getTrackFromRow(row);
          miniPlayer?.playTrack(trackUri, track);
        }
      });
    }

    let isSubmitting = false;
    const executeAction = async (actionType: FilterAction) => {
        if (isSubmitting || abortController.signal.aborted) return;
        isSubmitting = true;
        let processing = false;
        try {
            await filterUpdates.flush();
            if (abortController.signal.aborted) return;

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
                if (abortController.signal.aborted) return;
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

            selectedSortType = sortTypeSelect.value;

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
                if (rangeFilterToggle.checked) {
                    filteredTracks = filteredTracks.filter(t => {
                        for (const [type, limits] of Object.entries<ClientData>(activeRanges)) {
                            let trackValue = 0;
                            if (type === 'popularity') trackValue = t.popularity || 0;
                            else continue;

                            if (trackValue < limits.min || trackValue > limits.max) return false;
                        }
                        return true;
                    });
                }


                if (cfRemoveDuplicates || cfOnePerArtist) {
                    const { unique } = await metadata.deduplicate(filteredTracks, cfOnePerArtist);
                    filteredTracks = unique;
                }

                if (cfOnePerArtist) {
                    const artistBestTrack = new Map();
                    filteredTracks.forEach(track => {
                        const rawArtist = track.artists?.[0]?.name || track.artistName || "Unknown Artist";
                        const artistKey = rawArtist.toLowerCase().trim();
                        const currentBest = artistBestTrack.get(artistKey);
                        const getScore = (t) => {
                            if (t.playCount !== "N/A" && t.playCount != null) return Number(t.playCount);
                            return t.popularity || 0;
                        };
                        if (!currentBest || getScore(track) > getScore(currentBest)) {
                            artistBestTrack.set(artistKey, track);
                        }
                    });
                    filteredTracks = Array.from(artistBestTrack.values());
                }
            }

            let sortedTracksForPlaylist;

            if (selectedSortType === "default") {
                sortedTracksForPlaylist = [...filteredTracks].sort((a, b) => a.originalIndex - b.originalIndex);
            } else if (selectedSortType === "current") {
                sortedTracksForPlaylist = [...filteredTracks];
            } else if (selectedSortType === "shuffle") {
                if (isEnergyWaveShuffleEnabled()) {
                    setProgress("Audio...");
                    const trackIds = filteredTracks.map(t => URI.isLocal(t.uri) ? null : (t.trackId || (t.uri ? t.uri.split(':')[2] : null))).filter(Boolean);
                    const allStats = await metadata.getBatchTrackStats(trackIds, (p) => { setProgress(`Audio ${Math.floor(p)}%`); });
                    const tracksWithFeatures = filteredTracks.map(t => {
                        const id = URI.isLocal(t.uri) ? null : (t.trackId || (t.uri ? t.uri.split(':')[2] : null));
                        return { ...t, features: id ? allStats[id] : null };
                    });
                    const withData = tracksWithFeatures.filter(t => t.features && t.features.energy != null);
                    const withoutData = tracksWithFeatures.filter(t => !t.features || t.features.energy == null);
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

    modalContainer.querySelector<HTMLButtonElement>("#btnQueue")?.addEventListener("click", () => executeAction('queue'));
    modalContainer.querySelector<HTMLButtonElement>("#btnModify")?.addEventListener("click", () => executeAction('modify'));
    modalContainer.querySelector<HTMLButtonElement>("#btnCreate")?.addEventListener("click", () => executeAction('create'));

    ui.closeMenus();
}
