import { closeModalIcon18Svg, copyIconSVG, threeDotsSvg } from '../icons.ts'
import { getTrackDisplayInfo } from '../track-details.ts'
import type { TrackDisplayOptions } from '../track-details.ts'
import type { createTrackPreview } from '../ui/track-preview.ts'
import type { ConversionReport } from './local-tracks.ts'
import type { createPlaylistWrites } from './playlists.ts'
import type { Notify, PlaylistTarget } from './types.ts'

const arrowRightIconSVG = `<svg width="24px" height="24px" viewBox="0 0 24 24" fill="none"><path d="M13.2328 16.4569C12.9328 16.7426 12.9212 17.2173 13.2069 17.5172C13.4926 17.8172 13.9673 17.8288 14.2672 17.5431L13.2328 16.4569ZM19.5172 12.5431C19.8172 12.2574 19.8288 11.7827 19.5431 11.4828C19.2574 11.1828 18.7827 11.1712 18.4828 11.4569L19.5172 12.5431ZM18.4828 12.5431C18.7827 12.8288 19.2574 12.8172 19.5431 12.5172C19.8288 12.2173 19.8172 11.7426 19.5172 11.4569L18.4828 12.5431ZM14.2672 6.4569C13.9673 6.17123 13.4926 6.18281 13.2069 6.48276C12.9212 6.78271 12.9328 7.25744 13.2328 7.5431L14.2672 6.4569ZM19 12.75C19.4142 12.75 19.75 12.4142 19.75 12C19.75 11.5858 19.4142 11.25 19 11.25V12.75ZM5 11.25C4.58579 11.25 4.25 11.5858 4.25 12C4.25 12.4142 4.58579 12.75 5 12.75V11.25ZM14.2672 17.5431L19.5172 12.5431L18.4828 11.4569L13.2328 16.4569L14.2672 17.5431ZM19.5172 11.4569L14.2672 6.4569L13.2328 7.5431L18.4828 12.5431L19.5172 11.4569ZM19 11.25L5 11.25V12.75L19 12.75V11.25Z" fill="currentColor"/></svg>`;

type PlaylistReportsDependencies = Pick<
  ReturnType<typeof createTrackPreview>, 'createTrackRowMenu' | 'createTrackImageObserver'
> & {
  escapeHtml: (value: unknown, fallback?: string) => string
  exportJsonFile: (data: unknown, fileName: string) => Promise<unknown>
  navigateToPlaylist: ReturnType<typeof createPlaylistWrites>['navigateToPlaylist']
  showNotification: Notify
  trackDisplay: TrackDisplayOptions
}

export function createPlaylistReports({
  escapeHtml, exportJsonFile, navigateToPlaylist, showNotification, trackDisplay,
  createTrackImageObserver, createTrackRowMenu,
}: PlaylistReportsDependencies) {
  function showConversionReportModal(logData: ConversionReport, playlistToNavigate: PlaylistTarget | null) {
    const existingOverlay = document.getElementById("boxsmix-conversion-report-overlay");
    if (existingOverlay) {
        existingOverlay._cleanup?.();
        existingOverlay.remove();
    }

    const overlay = document.createElement("div");
    overlay.id = "boxsmix-conversion-report-overlay";
    overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7);
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        z-index: 2002;
        display: flex; justify-content: center; align-items: center;
        opacity: 0; transition: opacity 0.2s ease;
    `;

    const modalContainer = document.createElement("div");
    modalContainer.className = "boxsmix-conversion-report-modal boxsmix-modal-container boxsmix-font-scope";
    modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        z-index: 2003;
        width: min(1100px, 95vw) !important;
        max-width: 1100px !important;
        min-width: min(340px, 95vw) !important;
        min-height: 0 !important;
        max-height: 90vh !important;
        flex-shrink: 0 !important;
        display: flex;
        flex-direction: column;
        border-radius: 30px;
        overflow: hidden;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 1px solid #282828;
        box-shadow: 0 20px 50px rgba(0,0,0,0.6);
    `;

    const shadowRoot = modalContainer.attachShadow({ mode: 'open' });
    modalContainer.querySelector = (sel) => shadowRoot.querySelector(sel);
    modalContainer.querySelectorAll = (sel) => shadowRoot.querySelectorAll(sel);

    const allProcessedTracks = [];
    logData.notFoundTracks.forEach(item => {
        allProcessedTracks.push({
            status: 'not-found',
            localTrack: item.track,
            reason: item.reason
        });
    });
    logData.tracksWithMissingData.forEach(item => {
        allProcessedTracks.push({
            status: 'missing-data',
            localTrack: item.track,
            reason: item.reason
        });
    });
    logData.foundTracks.forEach(item => {
        allProcessedTracks.push({
            status: 'found',
            localTrack: item.localTrack,
            spotifyTrack: item.spotifyTrack
        });
    });

    const conversionListHTML = allProcessedTracks.map(item => {
        const localTitle = item.localTrack.name || 'N/A';
        const localArtist = item.localTrack.artistName || 'N/A';

        let spotifySideHTML = '';
        let statusClass = `status-${item.status}`;

        switch (item.status) {
            case 'found':
                const spotifyTitle = item.spotifyTrack.name || 'N/A';
                const spotifyArtist = item.spotifyTrack.artists.map(a => a.name).join(', ') || 'N/A';
                spotifySideHTML = `
                    <div class="track-text-wrapper">
                        <span class="track-item-title" title="${escapeHtml(spotifyTitle)}">${escapeHtml(spotifyTitle)}</span>
                        <span class="track-item-artist" title="${escapeHtml(spotifyArtist)}">${escapeHtml(spotifyArtist)}</span>
                    </div>
                    <button class="copy-track-button" data-title="${escapeHtml(spotifyTitle)}" data-artist="${escapeHtml(spotifyArtist)}" title="Copy 'Track - Artist'">
                        ${copyIconSVG}
                    </button>
                `;
                break;
            case 'not-found':
                spotifySideHTML = `<span class="status-text">Not Found</span>`;
                break;
            case 'missing-data':
                spotifySideHTML = `<span class="status-text">Missing Data</span>`;
                break;
        }

        return `
            <div class="conversion-row">
                <div class="track-item local-track">
                    <div class="track-text-wrapper">
                        <span class="track-item-title" title="${escapeHtml(localTitle)}">${escapeHtml(localTitle)}</span>
                        <span class="track-item-artist" title="${escapeHtml(localArtist)}">${escapeHtml(localArtist)}</span>
                    </div>
                    <button class="copy-track-button" data-title="${escapeHtml(localTitle)}" data-artist="${escapeHtml(localArtist)}" title="Copy 'Track - Artist'">
                        ${copyIconSVG}
                    </button>
                </div>
                <div class="arrow-separator">
                    ${arrowRightIconSVG}
                </div>
                <div class="track-item spotify-track ${statusClass}">
                    ${spotifySideHTML}
                </div>
            </div>
        `;
    }).join('');

    shadowRoot.innerHTML = `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
        *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        .sp-cr-header { display: flex; justify-content: space-between; align-items: center; padding: 27px 32px 12px !important; border-bottom: 1px solid #282828; flex-shrink: 0; }
        .sp-cr-title { margin: 0; }
        .sp-cr-close-btn { background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; transition: color 0.2s ease; display: flex; align-items: center; justify-content: center; }
        .sp-cr-close-btn:hover { color: #ffffff; }
        .sp-cr-body { padding: 22px 32px !important; overflow: auto; flex: 1; min-height: 0; }
        .sp-cr-footer { padding: 15px 24px !important; border-top: 1px solid #282828; flex-shrink: 0; }
        .report-layout { display: flex; gap: 24px; }
        .report-left-column { flex: 2; display: flex; flex-direction: column; min-width: 0; }
        .report-right-column { flex: 1; }
        .summary-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; background-color: #282828; border-radius: 8px; padding: 16px; }
        .summary-item { text-align: center; }
        .summary-value { font-size: 24px; font-weight: bold; color: white; }
        .summary-label { font-size: 12px; color: #b3b3b3; text-transform: uppercase; margin-top: 4px; }
        .conversion-list-header { display: flex; justify-content: space-between; padding: 0 10px 8px; border-bottom: 1px solid #3e3e3e; margin-bottom: 8px; }
        .column-title { color: white; font-size: 14px; font-weight: 500; flex-basis: 45%; text-align: center; }
        .conversion-list-container { max-height: 400px; overflow-y: auto; background-color: #282828; border-radius: 6px; padding: 8px; scrollbar-width: thin; scrollbar-color: #535353 #282828; }
        .conversion-list-container::-webkit-scrollbar { width: 8px; }
        .conversion-list-container::-webkit-scrollbar-track { background: #282828; }
        .conversion-list-container::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
        .conversion-row { display: flex; align-items: center; gap: 8px; }
        .conversion-row:not(:last-child) { margin-bottom: 4px; }
        .track-item { display: flex; justify-content: space-between; align-items: center; padding: 6px 8px; border-radius: 4px; flex: 1; min-width: 0; }
        .track-item.local-track { border: 1px solid #ffffff24; }
        .track-text-wrapper { flex-grow: 1; overflow: hidden; display: flex; flex-direction: column; }
        .track-item-title { color: #e0e0e0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .track-item-artist { color: #b3b3b3; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .arrow-separator { flex-shrink: 0; color: #b3b3b3; }
        .arrow-separator svg { width: 16px; height: 16px; }
        .spotify-track { justify-content: space-between; }
        .status-found { background-color: rgba(30, 215, 96, 0.15); }
        .status-not-found { background-color: rgba(241, 94, 108, 0.15); }
        .status-missing-data { background-color: rgba(232, 160, 57, 0.15); }
        .status-text { color: #e0e0e0; font-size: 14px; font-style: italic; }
        .copy-track-button { background: none; border: none; cursor: pointer; color: #b3b3b3; padding: 4px; display: flex; align-items: center; flex-shrink: 0; }
        .copy-track-button:hover { color: white; }
        .copy-track-button svg { width: 14px; height: 14px; }
        .copy-track-button.copied { color: #1ED760; }
        .sp-cr-btn { padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; border: none; cursor: pointer; transition: background-color 0.2s; }
        .sp-cr-btn-primary { background-color: #1ED760; color: black; }
        .sp-cr-btn-primary:hover { background-color: #3BE377; }
        .sp-cr-btn-secondary { background-color: #333333; color: white; padding: 8px 24px; }
        .sp-cr-btn-secondary:hover { background-color: #444444; }
        @media (max-width: 760px) {
          .report-layout { flex-direction: column; }
          .conversion-list-container { max-height: 280px; }
        }
      </style>
      <div class="sp-cr-header">
          <h1 class="sp-cr-title"><span style='font-size: 25px;'>Conversion Report</span></h1>
          <button id="closeReportModalX" aria-label="Close" class="sp-cr-close-btn">
            ${closeModalIcon18Svg}
          </button>
      </div>
      <div class="sp-cr-body">
        <div class="report-layout">
            <div class="report-left-column">
                <div class="conversion-list-header">
                    <div class="column-title">Original Local Track</div>
                    <div class="column-title">Found Spotify Track</div>
                </div>
                <div class="conversion-list-container">
                    ${conversionListHTML}
                </div>
            </div>
            <div class="report-right-column">
                <div class="summary-grid">
                    <div class="summary-item">
                        <div class="summary-value">${logData.summary.totalLocalTracks || 0}</div>
                        <div class="summary-label">Total Tracks</div>
                    </div>
                    <div class="summary-item">
                        <div class="summary-value" style="color: #1ED760;">${logData.summary.tracksFound || 0}</div>
                        <div class="summary-label">Found</div>
                    </div>
                    <div class="summary-item">
                        <div class="summary-value" style="color: #f15e6c;">${logData.summary.tracksNotFound || 0}</div>
                        <div class="summary-label">Not Found</div>
                    </div>
                    <div class="summary-item">
                        <div class="summary-value" style="color: #e8a039;">${logData.summary.tracksWithMissingData || 0}</div>
                        <div class="summary-label">Missing Data</div>
                    </div>
                </div>
            </div>
        </div>
      </div>
      <div class="sp-cr-footer">
        <div style="display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px;">
            <button id="exportReportData" class="sp-cr-btn sp-cr-btn-secondary">
                Export Data
            </button>
            <button id="closeReportModal" class="sp-cr-btn sp-cr-btn-primary">
                ${playlistToNavigate ? 'Go to Playlist' : 'Done'}
            </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    overlay.appendChild(modalContainer);

    requestAnimationFrame(() => {
        overlay.style.opacity = "1";
    });

    modalContainer.querySelectorAll<HTMLElement>('.copy-track-button').forEach(button => {
        button.addEventListener('click', () => {
            const title = button.dataset.title || '';
            const artist = button.dataset.artist || '';
            let textToCopy;

            if (title && artist) {
                textToCopy = `${title} - ${artist}`;
            } else if (title) {
                textToCopy = title;
            } else if (artist) {
                textToCopy = artist;
            } else {
                return;
            }

            const markCopied = () => {
                button.classList.add('copied');
                setTimeout(() => button.classList.remove('copied'), 1000);
            };
            const fallbackCopy = () => {
                try {
                    const ta = document.createElement("textarea");
                    ta.value = textToCopy;
                    ta.style.cssText = "position:fixed;opacity:0;pointer-events:none;";
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand("copy");
                    ta.remove();
                    markCopied();
                } catch (e) {}
            };
            if (navigator.clipboard?.writeText) {
                navigator.clipboard.writeText(textToCopy).then(markCopied, fallbackCopy);
            } else {
                fallbackCopy();
            }
        });
    });

    modalContainer.querySelector<HTMLButtonElement>("#exportReportData").addEventListener("click", async () => {
        const exportData = {
            summary: logData.summary,
            results: []
        };

        logData.notFoundTracks.forEach(item => {
            exportData.results.push({
                status: 'not-found',
                local: {
                    title: item.track.name || 'N/A',
                    artist: item.track.artistName || 'N/A'
                },
                reason: item.reason
            });
        });

        logData.tracksWithMissingData.forEach(item => {
            exportData.results.push({
                status: 'missing-data',
                local: {
                    title: item.track.name || 'N/A',
                    artist: item.track.artistName || 'N/A'
                },
                reason: item.reason
            });
        });

        logData.foundTracks.forEach(item => {
            exportData.results.push({
                status: 'found',
                local: {
                    title: item.localTrack.name || 'N/A',
                    artist: item.localTrack.artistName || 'N/A'
                },
                spotify: {
                    title: item.spotifyTrack.name || 'N/A',
                    artist: item.spotifyTrack.artists.map(a => a.name).join(', ') || 'N/A',
                    link: item.spotifyTrack.uri.replace('spotify:track:', 'https://open.spotify.com/track/')
                }
            });
        });

        await exportJsonFile(exportData, 'boxsmix_conversion_report.json');
    });

    let isClosing = false;
    const onKeyDown = (e) => {
        if (e.key === "Escape") {
            e.preventDefault();
            closeModal(false);
        }
    };
    document.addEventListener("keydown", onKeyDown);
    overlay._cleanup = () => document.removeEventListener("keydown", onKeyDown);

    const closeModal = (navigate = true) => {
        if (isClosing) return;
        isClosing = true;
        overlay._cleanup?.();
        overlay.style.pointerEvents = "none";
        overlay.style.opacity = "0";
        setTimeout(() => {
            overlay.remove();
            if (navigate && playlistToNavigate) {
                navigateToPlaylist(playlistToNavigate, true);
            }
        }, 200);
    };

    modalContainer.querySelector<HTMLButtonElement>("#closeReportModal").addEventListener("click", () => closeModal(true));
    modalContainer.querySelector<HTMLButtonElement>("#closeReportModalX").addEventListener("click", () => closeModal(false));

    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) {
            e.preventDefault();
            e.stopPropagation();
        }
    });
  }

  function showFilterReportModal(removedTracks, totalOriginalCount, sortType) {
    const existingOverlay = document.getElementById("boxsmix-removed-tracks-overlay");
    if (existingOverlay) {
        existingOverlay._cleanup?.();
        existingOverlay.remove();
    }

    const isExclusion = sortType === 'excludeByPlaylist';
    const modalTitle = isExclusion ? "Excluded Tracks Report" : "Artist Duplicates Removed";
    const summaryLabel = isExclusion ? "Tracks Excluded" : "Other Artist Tracks";
    const fileName = isExclusion ? "boxsmix_excluded_tracks.json" : "boxsmix_artist_duplicates.json";

    const overlay = document.createElement("div");
    overlay.id = "boxsmix-removed-tracks-overlay";
    overlay.className = "boxsmix-font-scope";
    overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7);
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        z-index: 2002;
        display: flex; justify-content: center; align-items: center;
        opacity: 0; transition: opacity 0.2s ease;
    `;

    const modalContainer = document.createElement("div");
    modalContainer.className = "boxsmix-removed-tracks-modal boxsmix-modal-container boxsmix-font-scope";
    modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        z-index: 2003;
        width: min(1000px, 95vw) !important;
        max-width: 1000px !important;
        min-width: min(340px, 95vw) !important;
        min-height: 0 !important;
        max-height: 90vh !important;
        flex-shrink: 0 !important;
        display: flex;
        flex-direction: column;
        border-radius: 30px;
        overflow: hidden;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 1px solid #282828;
        box-shadow: 0 20px 50px rgba(0,0,0,0.6);
    `;

    const shadowRoot = modalContainer.attachShadow({ mode: 'open' });
    modalContainer.querySelector = (sel) => shadowRoot.querySelector(sel);
    modalContainer.querySelectorAll = (sel) => shadowRoot.querySelectorAll(sel);

    const groups = new Map();
    let unknownGroup = [];

    removedTracks.forEach(track => {
        if (track._keptTrack) {
            const key = track._keptTrack.uri || track._keptTrack.id || Math.random().toString();
            if (!groups.has(key)) {
                groups.set(key, { keptTrack: track._keptTrack, removed: [] });
            }
            groups.get(key).removed.push(track);
        } else {
            unknownGroup.push(track);
        }
    });

    const renderTrackRow = (track, type, indexText = "", isLast = false, isStandalone = false) => {
        const { title, artist, album, uri, duration, trackLink, albumLink, coverUrl, needsCoverLoad, rawPlays } = getTrackDisplayInfo(track, trackDisplay);
        const playCount = (rawPlays === undefined || rawPlays === null || rawPlays === "N/A" || rawPlays === "")
            ? "N/A"
            : Number(rawPlays).toLocaleString();

        let typeClass = '';
        let badgeHtml = '';

        if (type === 'kept') {
            typeClass = 'kept-track';
            const label = isExclusion ? 'Source' : 'Kept';
            badgeHtml = `<span class="track-badge kept-badge">${label}</span>`;
        } else {
            typeClass = `removed-track ${isLast ? 'last-removed' : ''} ${isStandalone ? 'standalone' : ''}`;
            const label = isExclusion ? 'Excluded' : 'Removed';
            badgeHtml = `<span class="track-badge removed-badge">${label}</span>`;
        }

        return `
            <div class="track-item ${typeClass}">
                <div class="track-text-wrapper" style="flex-direction: row; align-items: center; gap: 10px; min-width: 0;">
                    ${indexText ? `<span style="color: #b3b3b3; font-variant-numeric: tabular-nums; width: 20px; text-align: right; font-size: 13px; flex-shrink: 0;">${indexText}</span>` : ''}
                    ${type === 'kept' ? `<div class="tree-root-slot"><div class="tree-root-dot"></div></div>` : ''}
                    <div class="main-image-container">
                        <img aria-hidden="false" draggable="false" loading="eager" src="${coverUrl}" alt="" class="main-image-image2 main-trackList-rowImage track-item-cover" width="36" height="36" style="border-radius: 4px; opacity: ${needsCoverLoad ? '0' : '1'};" data-track-uri="${uri}">
                    </div>
                    <div style="display: flex; flex-direction: column; flex-grow: 1; overflow: hidden; min-width: 0;">
                        <span class="track-item-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
                        <div class="track-item-artist-wrapper" title="${escapeHtml(artist)} • ${escapeHtml(album)}">
                            <span class="track-item-artist-names">${escapeHtml(artist)}</span>
                            <span class="track-item-album-name"><span style="margin: 0 4px;">•</span>${escapeHtml(album)}</span>
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; justify-content: flex-end; flex-shrink: 0; width: 115px; margin-left: 12px;">
                        ${badgeHtml}
                    </div>
                </div>
                <div style="display: flex; align-items: center; gap: 16px; flex-shrink: 0; padding-left: 16px;">
                    <div title="Plays" style="width: 100px; text-align: center; color: #b3b3b3; font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${playCount}</div>
                    <div title="Duration" style="width: 50px; text-align: center; color: #b3b3b3; font-size: 13px; font-variant-numeric: tabular-nums;">${duration}</div>
                    <div style="display: flex; gap: 6px; justify-content: flex-end; width: 32px;">
                        <button class="row-menu-btn" data-title="${escapeHtml(title)}" data-artist="${escapeHtml(artist)}" data-track-link="${trackLink}" data-album-link="${albumLink}" title="More options">${threeDotsSvg}</button>
                    </div>
                </div>
            </div>
        `;
    };

    let removedListHTML = '';
    let groupIndex = 1;

    for (const group of groups.values()) {
        const keptHtml = renderTrackRow(group.keptTrack, 'kept', `${groupIndex}.`);
        const removedHtml = group.removed.map((t, idx) => {
            const isLast = idx === group.removed.length - 1;
            return renderTrackRow(t, 'removed', "", isLast);
        }).join('');

        removedListHTML += `
            <div class="duplicate-group">
                ${keptHtml}
                <div class="removed-items-container">
                    ${removedHtml}
                </div>
            </div>
        `;
        groupIndex++;
    }

    if (unknownGroup.length > 0) {
        removedListHTML += unknownGroup.map((t, idx) => `
            <div class="duplicate-group">
                ${renderTrackRow(t, 'removed', `${groupIndex + idx}.`, false, true)}
            </div>
        `).join('');
    }

    shadowRoot.innerHTML = `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
        *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        .sp-rt-header { display: flex; justify-content: space-between; align-items: center; padding: 27px 32px 12px !important; border-bottom: 1px solid #282828; flex-shrink: 0; }
        .sp-rt-title { margin: 0; }
        .sp-rt-close-btn { background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; transition: color 0.2s ease; display: flex; align-items: center; justify-content: center; }
        .sp-rt-close-btn:hover { color: #ffffff; }
        .sp-rt-body { padding: 16px 32px !important; overflow: auto; flex: 1; min-height: 0; }
        .sp-rt-footer { padding: 15px 24px !important; border-top: 1px solid #282828; flex-shrink: 0; }
        .summary-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; background-color: #282828; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
        .summary-item { text-align: center; }
        .summary-value { font-size: 24px; font-weight: bold; color: #f15e6c; }
        .summary-label { font-size: 12px; color: #b3b3b3; text-transform: uppercase; margin-top: 4px; font-weight: 700; letter-spacing: 0.5px; }
        .column-title { color: white; font-size: 14px; font-weight: 500; }
        .conversion-list-container { max-height: 416px; overflow-y: auto; background-color: #282828; border-radius: 6px; padding: 8px; scrollbar-width: thin; scrollbar-color: #535353 #282828; }
        .conversion-list-container::-webkit-scrollbar { width: 8px; }
        .conversion-list-container::-webkit-scrollbar-track { background: #282828; }
        .conversion-list-container::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
        .duplicate-group { background-color: rgba(255,255,255,0.02); border: 1px solid #333; border-radius: 8px; margin-bottom: 8px; overflow: hidden; display: flex; flex-direction: column; }
        .removed-items-container { background-color: rgba(0,0,0,0.15); display: flex; flex-direction: column; }
        .track-item { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; flex: 1; min-width: 0; transition: background-color 0.2s; }
        .track-item.kept-track { position: relative; background-color: rgba(30, 215, 96, 0.05); }
        .track-item.kept-track:hover { background-color: rgba(30, 215, 96, 0.1); }
        .track-item.kept-track::after { content: ''; position: absolute; left: 50px; top: 50%; bottom: 0; border-left: 2px solid #555; }
        .tree-root-slot { width: 16px; height: 16px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; z-index: 1; }
        .tree-root-dot { width: 7px; height: 7px; background-color: #1ed760; border-radius: 50%; box-shadow: 0 0 5px rgba(30, 215, 96, 0.5); }
        .track-item.removed-track { background-color: transparent; border-bottom: 1px solid rgba(255,255,255,0.03); padding-left: 68px; position: relative; }
        .track-item.removed-track:hover { background-color: rgba(241, 94, 108, 0.08); }
        .track-item.removed-track:last-child { border-bottom: none; }
        .track-item.removed-track.standalone { padding-left: 12px; }
        .track-item.removed-track.standalone::before, .track-item.removed-track.standalone::after { display: none !important; }
        .track-item.removed-track::before { content: ''; position: absolute; left: 50px; top: 0; bottom: 0; border-left: 2px solid #555; }
        .track-item.removed-track:first-child::before { top: 0; }
        .track-item.removed-track::after { content: ''; position: absolute; left: 50px; top: 50%; width: 12px; border-top: 2px solid #555; }
        .track-item.removed-track.last-removed::before { bottom: 50%; border-bottom-left-radius: 6px; border-left: 2px solid #555; border-bottom: 2px solid #555; width: 12px; }
        .track-item.removed-track.last-removed::after { display: none; }
        .track-text-wrapper { flex-grow: 1; overflow: hidden; display: flex; flex-direction: column; padding-right: 12px; }
        .main-image-container { width: 36px; height: 36px; min-width: 36px; min-height: 36px; border-radius: 4px; background-color: #282828; position: relative; aspect-ratio: 1 / 1; flex-shrink: 0; }
        .main-image-image2 { position: absolute; top: 0; left: 0; width: 100%; height: 100%; transition: opacity 0.3s ease; object-fit: cover; border-radius: 4px; }
        .track-item-title { color: #e0e0e0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
        .track-item-artist-wrapper { display: flex; font-size: 12px; color: #b3b3b3; min-width: 0; margin-top: 2px; }
        .track-item-artist-names { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 1; }
        .track-item-album-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; max-width: 60%; }
        .track-badge { font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 3px 0; border-radius: 4px; letter-spacing: 0.5px; margin-top: 1px; width: 80px; text-align: center; display: inline-block; }
        .kept-badge { background-color: rgba(30, 215, 96, 0.15); color: #1ED760; border: 1px solid rgba(30, 215, 96, 0.3); }
        .removed-badge { background-color: rgba(241, 94, 108, 0.15); color: #f15e6c; border: 1px solid rgba(241, 94, 108, 0.3); }
        .row-menu-btn { background: rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.08); cursor: pointer; color: #b3b3b3; padding: 6px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border-radius: 5px; width: 28px; height: 28px; transition: all 0.15s ease; }
        .row-menu-btn:hover, .row-menu-btn.is-active { color: white; background-color: rgba(255,255,255,0.15); border-color: rgba(255,255,255,0.25); }
        .row-menu-btn svg { width: 14px; height: 14px; flex-shrink: 0; fill: currentColor; }
        .row-menu-btn svg * { fill: currentColor; }
        .sp-row-menu { position: absolute; z-index: 9999; background: #282828; border: 1px solid #383838; border-radius: 6px; padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,0.6); display: flex; flex-direction: column; min-width: 165px; backdrop-filter: blur(8px); }
        .sp-row-menu-item { background: transparent; border: none; color: #e0e0e0; font-size: 12.5px; font-weight: 500; padding: 7px 10px; border-radius: 4px; cursor: pointer; display: flex; align-items: center; gap: 8px; text-align: left; width: 100%; transition: background-color 0.15s, color 0.15s; }
        .sp-row-menu-item:hover { background-color: rgba(255,255,255,0.1); color: #ffffff; }
        .sp-row-menu-item svg { width: 14px; height: 14px; flex-shrink: 0; }
        .sp-rt-btn { padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; border: none; cursor: pointer; transition: background-color 0.2s; }
        .sp-rt-btn-primary { background-color: #1ED760; color: black; }
        .sp-rt-btn-primary:hover { background-color: #3BE377; }
        .sp-rt-btn-secondary { background-color: #333333; color: white; padding: 8px 24px; }
        .sp-rt-btn-secondary:hover { background-color: #444444; }
      </style>
      <div class="sp-rt-header">
          <h1 class="sp-rt-title"><span style='font-size: 25px;'>${modalTitle}</span></h1>
          <button id="closeRemovedModalX" aria-label="Close" class="sp-rt-close-btn">
            ${closeModalIcon18Svg}
          </button>
      </div>
      <div class="sp-rt-body">
        <div class="summary-grid">
            <div class="summary-item">
                <div class="summary-value" style="color: white;">${totalOriginalCount}</div>
                <div class="summary-label">Total Tracks</div>
            </div>
            <div class="summary-item">
                <div class="summary-value" style="color: #f15e6c;">${removedTracks.length}</div>
                <div class="summary-label">${summaryLabel}</div>
            </div>
            <div class="summary-item">
                <div class="summary-value" style="color: #1ED760;">${totalOriginalCount - removedTracks.length}</div>
                <div class="summary-label">Remaining Tracks</div>
            </div>
        </div>
        <div class="conversion-list-header" style="display: flex; justify-content: space-between; padding: 0 40px 8px 21px; border-bottom: 1px solid #3e3e3e; margin-bottom: 8px;">
            <div class="column-title" style="flex-grow: 1;">Track Details</div>
            <div style="display: flex; align-items: center; gap: 11px; flex-shrink: 0; padding-left: 16px;">
                <div class="column-title" style="width: 100px; text-align: center; font-size: 12px; color: #888; text-transform: uppercase; letter-spacing: 0.5px;">Plays</div>
                <div class="column-title" style="width: 50px; text-align: center; font-size: 12px; color: #888; text-transform: uppercase; letter-spacing: 0.5px;">Duration</div>
                <div style="width: 32px;"></div>
            </div>
        </div>
        <div class="conversion-list-container">
            ${removedListHTML}
        </div>
      </div>
      <div class="sp-rt-footer">
        <div style="display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px;">
            <button id="exportRemovedData" class="sp-rt-btn sp-rt-btn-secondary">
                Export JSON
            </button>
            <button id="copyAllRemoved" class="sp-rt-btn sp-rt-btn-secondary">
                Copy Text List
            </button>
            <button id="closeRemovedModal" class="sp-rt-btn sp-rt-btn-primary">
                Done
            </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    overlay.appendChild(modalContainer);

    requestAnimationFrame(() => {
        overlay.style.opacity = "1";
    });

    const observer = createTrackImageObserver(modalContainer.querySelector('.conversion-list-container'), 32, '200px');

    modalContainer.querySelectorAll<HTMLImageElement>('img[data-track-uri]').forEach(img => {
        if (img.style.opacity === '0') {
            observer.observe(img);
        }
    });

    const { close: closeRowMenu, open: openRowMenu, isOpen: isRowMenuOpen } = createTrackRowMenu(shadowRoot, modalContainer);

    const conversionContainer = modalContainer.querySelector<HTMLElement>('.conversion-list-container');
    if (conversionContainer) {
        conversionContainer.addEventListener('scroll', closeRowMenu, { passive: true });
        conversionContainer.addEventListener('click', (e) => {
            const rowMenuBtn = (e.target as HTMLElement).closest<HTMLElement>('.row-menu-btn');
            if (rowMenuBtn) {
                openRowMenu(rowMenuBtn);
                return;
            }
            closeRowMenu();
        });
    }

    shadowRoot.addEventListener('click', (e) => {
        if (!(e.target as HTMLElement).closest<HTMLElement>('.row-menu-btn, .sp-row-menu')) {
            closeRowMenu();
        }
    });

    modalContainer.querySelector<HTMLButtonElement>("#copyAllRemoved").addEventListener("click", () => {
        let trackListText = "";
        let groupNum = 1;
        for (const group of groups.values()) {
            const kInfo = getTrackDisplayInfo(group.keptTrack, trackDisplay);
            const kLink = kInfo?.trackLink || kInfo?.uri || '';
            const label = isExclusion ? 'MATCHED SOURCE' : 'KEPT';
            trackListText += `${groupNum}. [${label}] ${kInfo.title} - ${kInfo.artist} - ${kInfo.album} - (${kLink})\n`;

            group.removed.forEach((r, idx) => {
                const isLast = idx === group.removed.length - 1;
                const branch = isLast ? '└──' : '├──';
                const rInfo = getTrackDisplayInfo(r, trackDisplay);
                const rLink = rInfo?.trackLink || rInfo?.uri || '';
                const rLabel = isExclusion ? 'EXCLUDED' : 'REMOVED';
                trackListText += `    ${branch} [${rLabel}] ${rInfo.title} - ${rInfo.artist} - ${rInfo.album} - (${rLink})\n`;
            });
            trackListText += '\n';
            groupNum++;
        }

        if (unknownGroup.length > 0) {
            unknownGroup.forEach((r, idx) => {
                const rInfo = getTrackDisplayInfo(r, trackDisplay);
                const rLink = rInfo?.trackLink || rInfo?.uri || '';
                const rLabel = isExclusion ? 'EXCLUDED' : 'REMOVED';
                trackListText += `${groupNum + idx}. [${rLabel}] ${rInfo.title} - ${rInfo.artist} - ${rInfo.album} - (${rLink})\n\n`;
            });
        }

        const textToCopy = trackListText.trim();
        const fallbackCopy = () => {
            try {
                const ta = document.createElement("textarea");
                ta.value = textToCopy;
                ta.style.cssText = "position:fixed;opacity:0;pointer-events:none;";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                ta.remove();
                showNotification("Tracks copied to clipboard!");
            } catch (err) {
                console.error("Failed to copy:", err);
                showNotification("Failed to copy tracks to clipboard.", true);
            }
        };
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(textToCopy).then(
                () => showNotification("Tracks copied to clipboard!"),
                fallbackCopy
            );
        } else {
            fallbackCopy();
        }
    });

    modalContainer.querySelector<HTMLButtonElement>("#exportRemovedData").addEventListener("click", async () => {
        const formatTrackData = (track) => {
            const info = getTrackDisplayInfo(track, trackDisplay);
            if (!info) return null;
            return {
                title: info.title,
                artist: info.artist,
                album: info.album,
                link: info.isLocal ? 'Local File' : (info.trackLink || info.uri),
                durationMs: info.durationMs,
                playCount: info.rawPlays
            };
        };

        const exportData = [];

        for (const [key, group] of groups.entries()) {
            exportData.push({
                [isExclusion ? "matchedSourceTrack" : "keptTrack"]: formatTrackData(group.keptTrack),
                [isExclusion ? "excludedTracks" : "removedTracks"]: group.removed.map(formatTrackData)
            });
        }

        if (unknownGroup.length > 0) {
            exportData.push({
                [isExclusion ? "matchedSourceTrack" : "keptTrack"]: null,
                [isExclusion ? "excludedTracks" : "removedTracks"]: unknownGroup.map(formatTrackData)
            });
        }

        await exportJsonFile(exportData, fileName);
    });

    let isClosing = false;
    const cleanup = () => {
        closeRowMenu();
        observer.disconnect();
        window.removeEventListener("keydown", handleKeyDown);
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

    const handleKeyDown = (e) => {
        if (e.key === "Escape") {
            if (isRowMenuOpen()) {
                e.preventDefault();
                e.stopImmediatePropagation();
                closeRowMenu();
                return;
            }
            e.preventDefault();
            closeModal();
        }
    };
    window.addEventListener("keydown", handleKeyDown);

    modalContainer.querySelector<HTMLButtonElement>("#closeRemovedModal").addEventListener("click", closeModal);
    modalContainer.querySelector<HTMLButtonElement>("#closeRemovedModalX").addEventListener("click", closeModal);

    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) {
            closeRowMenu();
            e.preventDefault();
            e.stopPropagation();
        }
    });
  }

  return { showConversionReportModal, showFilterReportModal };
}
