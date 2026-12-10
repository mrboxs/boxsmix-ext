import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import type { createArtistDiscography } from '../artist-discography/controller.ts'
import { closeIconSmall2Svg } from '../icons.ts'
import type { PlaylistSources } from '../playlist-actions/dependencies.ts'
import type { createLocalTrackActions } from '../playlist-actions/local-tracks.ts'
import type { createPlaylistWrites } from '../playlist-actions/playlists.ts'
import type { createPlaylistQueue } from '../playlist-actions/queue.ts'
import type { Notify, SetProgress } from '../playlist-actions/types.ts'
import type { LibraryPreferences } from '../settings-backup/preferences.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'
import { VIBE_DEFS } from './definitions.ts'
import { calculateTrackVibeScores, evaluateTrackVibeMatch } from './scores.ts'

type VibeFilterDependencies = {
  Spicetify: BoxsmixHost
  sources: Omit<PlaylistSources, 'uri' | 'getTracksFromFolder'>
  artistDiscography: Pick<ReturnType<typeof createArtistDiscography>, 'getTracks' | 'prepareTracks'>
  storage: Pick<SettingsStorage, 'getItem' | 'setItem'>
  preferences: Pick<LibraryPreferences, 'useEnergyWaveShuffle' | 'energyWaveShuffleLimit'>
  convertLocalTracksToSpotify: ReturnType<typeof createLocalTrackActions>['convertLocalTracksToSpotify']
  getBatchTrackStats: (ids: Array<string>) => Promise<Record<string, ClientData>>
  getArtistImageUrl: (artistId: string) => Promise<string | null>
  fetchSourceNameAndArtist: (uri: string) => Promise<{ sourceName: string; artistName: string }>
  playlists: Pick<
    ReturnType<typeof createPlaylistWrites>,
    'createPlaylist' | 'addTracksToPlaylist' | 'addPlaylistToLibrary' | 'navigateToPlaylist'
  > & {
    setPlaylistImage: (id: string, image: string | ArrayBuffer) => void | Promise<unknown>
    setQueueFromTracks: ReturnType<typeof createPlaylistQueue>
    imageUrlToBase64: (url: string) => Promise<string | ArrayBuffer>
    toBase64: (url: string) => Promise<string | ArrayBuffer>
    isDefaultMosaicCover: (url: string) => boolean
  }
  sorting: {
    energyWaveSort: (tracks: Array<ClientData>, persona?: string) => Promise<Array<ClientData>>
    randomizedEnergyWaveSort: (tracks: Array<ClientData>, options: { persona: string }) => Promise<Array<ClientData>>
    shuffleArray: (tracks: Array<ClientData>) => Array<ClientData>
    possibleSuffixes: ReadonlyArray<string>
  }
  ui: {
    escapeHtml: (value: unknown, fallback?: string) => string
    resetButtons: () => void
    settingsIconSvg: string
    showNotification: Notify
    setProgress: SetProgress
    startProcessing: (label?: string) => void
  }
}

export function createVibeFilter({
  Spicetify, sources, artistDiscography, storage: localStorage, preferences, convertLocalTracksToSpotify,
  getBatchTrackStats, getArtistImageUrl, fetchSourceNameAndArtist, playlists, sorting, ui,
}: VibeFilterDependencies) {
  const { URI } = Spicetify;
  const {
    getCurrentUri, getPlaylistTracks, getLikedSongs, getLocalFilesTracks, getAlbumTracks, isLikedSongsPage, isLocalFilesPage,
  } = sources;
  const {
    createPlaylist, addTracksToPlaylist, addPlaylistToLibrary, navigateToPlaylist, setPlaylistImage,
    setQueueFromTracks, imageUrlToBase64, toBase64, isDefaultMosaicCover,
  } = playlists;
  const { energyWaveSort, randomizedEnergyWaveSort, shuffleArray, possibleSuffixes } = sorting;
  const { escapeHtml, resetButtons, settingsIconSvg, showNotification, setProgress, startProcessing } = ui;

  async function showVibeFilterModal(tracksWithVibes, currentUri, sourceDetailsOverride = null) {
      let viewMode = 'grid';
      let strictness = parseFloat(localStorage.getItem('boxsmix-vibe-strictness')) || 0.4;
      const appendNameChecked = localStorage.getItem('boxsmix-vibe-append-name') !== 'false';
      let limitEnabled = localStorage.getItem('boxsmix-vibe-limit-enabled') === 'true';
      let limitCount = parseInt(localStorage.getItem('boxsmix-vibe-limit-count'), 10) || 100;
      let activeVibesMap = {};
      let sourceName = "Current View";
      let sourceCoverUrl = null;

      if (sourceDetailsOverride) {
          if (sourceDetailsOverride.name && sourceDetailsOverride.name !== "Source") {
              sourceName = sourceDetailsOverride.name;
          }
          if (sourceDetailsOverride.coverImage) {
              sourceCoverUrl = sourceDetailsOverride.coverImage;
          }
          let suffixPattern = new RegExp(`\\s*(${possibleSuffixes.join("|")})\\s*`);
          while (suffixPattern.test(sourceName)) sourceName = sourceName.replace(suffixPattern, "");
      } else {
          try {
              const { sourceName: fetchedName } = await fetchSourceNameAndArtist(currentUri);
              if (fetchedName && fetchedName !== "Source") sourceName = fetchedName;
              let suffixPattern = new RegExp(`\\s*(${possibleSuffixes.join("|")})\\s*`);
              while (suffixPattern.test(sourceName)) sourceName = sourceName.replace(suffixPattern, "");

              if (URI.isPlaylistV1OrV2(currentUri)) {
                  const meta = await Spicetify.Platform.PlaylistAPI.getMetadata(currentUri);
                  if (meta.images?.[0]?.url) sourceCoverUrl = meta.images[0].url;
              } else if (URI.isAlbum(currentUri)) {
                  const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.getAlbum, { uri: currentUri, locale: "en", offset: 0, limit: 1 });
                  if (res.data.albumUnion?.coverArt?.sources?.[0]?.url) sourceCoverUrl = res.data.albumUnion.coverArt.sources[0].url;
              } else if (URI.isArtist(currentUri)) {
                  sourceCoverUrl = await getArtistImageUrl(currentUri.split(":")[2]);
              }
          } catch(e) { console.warn("[BoxsMix] Failed fetching source details for vibe filter", e); }
      }

      const existingOverlay = document.getElementById("boxsmix-vibe-filter-overlay");
      if (existingOverlay) {
          existingOverlay._cleanup?.();
          existingOverlay.remove();
      }

      const overlay = document.createElement("div");
      overlay.id = "boxsmix-vibe-filter-overlay";
      overlay.className = "boxsmix-font-scope";
      overlay.style.cssText = `
          position: fixed; top: 0; left: 0; width: 100%; height: 100%;
          background-color: rgba(0, 0, 0, 0.7); z-index: 3000;
          display: flex; justify-content: center; align-items: center;
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          opacity: 0;
          transition: opacity 0.2s ease;
      `;

      const modalContainer = document.createElement("div");
      modalContainer.className = "boxsmix-vibe-filter-modal boxsmix-modal-container boxsmix-font-scope";
      modalContainer.style.cssText = `
          box-sizing: border-box !important;
          width: min(850px, 95vw) !important;
          max-width: 850px !important;
          min-width: min(340px, 95vw) !important;
          min-height: 0 !important;
          max-height: 85vh !important;
          flex-shrink: 0 !important;
          background-color: #181818 !important;
          color: var(--spice-text, #ffffff);
          border: 1px solid #282828;
          border-radius: 30px;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          box-shadow: 0 16px 48px rgba(0,0,0,0.5);
          position: relative;
      `;

      const shadowRoot = modalContainer.attachShadow({ mode: 'open' });
      modalContainer.querySelector = (sel) => shadowRoot.querySelector(sel);
      modalContainer.querySelectorAll = (sel) => shadowRoot.querySelectorAll(sel);

      shadowRoot.innerHTML = `
        <style>
            :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
            *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
            .sp-vibe-tab-container { display: flex; background: rgba(255,255,255,0.05); padding: 4px; border-radius: 8px; }
            .sp-vibe-tab { background: transparent; border: none; color: #b3b3b3; padding: 6px 12px; border-radius: 6px; font-weight: 600; font-size: 12px; cursor: pointer; transition: all 0.2s; }
            .sp-vibe-tab.active { background: #333; color: #fff; box-shadow: 0 2px 4px rgba(0,0,0,0.2); }
            .sp-strictness-section { padding: 16px 24px; border-bottom: 1px solid #282828; flex-shrink: 0; background: rgba(0,0,0,0.1); }
            .sp-strictness-header { color: #b3b3b3; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 10px; text-align: left; }
            .sp-strictness-container { display: flex; gap: 10px; justify-content: center; }
            .sp-strictness-btn { flex: 1; padding: 10px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; color: #b3b3b3; font-weight: 700; font-size: 13px; cursor: pointer; transition: all 0.2s; }
            .sp-strictness-btn:hover:not(.active) { background: rgba(255,255,255,0.06); color: #fff; }
            .sp-strictness-btn.active { background: rgba(30,215,96,0.1); border-color: #1ed760; color: #1ed760; box-shadow: 0 4px 12px rgba(30,215,96,0.1); }
            .sp-vibe-body-area { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 24px; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
            .sp-vibe-body-area::-webkit-scrollbar { width: 8px; }
            .sp-vibe-body-area::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .sp-vibe-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
            .sp-vibe-card { background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 16px 8px; display: flex; flex-direction: column; align-items: center; text-align: center; cursor: pointer; transition: background-color 0.1s ease, border-color 0.1s ease, box-shadow 0.1s ease; }
            .sp-vibe-card:hover:not(.disabled):not(.selected) { background: rgba(255,255,255,0.06); border-color: rgba(255,255,255,0.18); }
            .sp-vibe-card.selected { background: rgba(30,215,96,0.1); border-color: #1ed760; }
            .sp-vibe-card.disabled { opacity: 0.3; filter: grayscale(1); cursor: not-allowed; }
            .sp-vibe-card-icon { width: 32px; height: 32px; margin-bottom: 12px; display: flex; justify-content: center; align-items: center; filter: drop-shadow(0 2px 6px rgba(0,0,0,0.5)); }
            .sp-vibe-card-icon svg { width: 100% !important; height: 100% !important; }
            .sp-vibe-card-title { font-size: 13px; font-weight: 800; color: #fff; margin-bottom: 4px; line-height: 1.2; padding: 0 4px; }
            .sp-vibe-card-count { font-size: 11px; font-weight: 600; color: #b3b3b3; }
            .sp-vibe-mixer-row { display: flex; align-items: center; gap: 16px; background: rgba(255,255,255,0.02); padding: 12px 16px; border-radius: 8px; margin-bottom: 8px; border: 1px solid rgba(255,255,255,0.04); transition: border-color 0.2s, background 0.2s; }
            .sp-vibe-mixer-row:hover:not(.disabled-row) { background: rgba(255,255,255,0.04); }
            .sp-vibe-mixer-row:focus-within { border-color: rgba(255,255,255,0.15); }
            .sp-vibe-mixer-icon { width: 24px; height: 24px; flex-shrink: 0; display: flex; justify-content: center; align-items: center; }
            .sp-vibe-mixer-icon svg { width: 100% !important; height: 100% !important; }
            .sp-vibe-mixer-label { width: 130px; font-size: 13px; font-weight: 700; color: #fff; flex-shrink: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .sp-slider-wrapper { flex: 1; display: flex; align-items: center; gap: 12px; }
            .sp-mixer-slider { -webkit-appearance: none; width: 100%; height: 4px; background: rgba(255,255,255,0.1); border-radius: 2px; outline: none; }
            .sp-mixer-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%; background: #1ed760; cursor: pointer; transition: transform 0.1s; }
            .sp-mixer-slider::-webkit-slider-thumb:hover { transform: scale(1.1); }
            .sp-mixer-pct { width: 36px; font-size: 12px; font-weight: 700; color: #b3b3b3; text-align: right; font-variant-numeric: tabular-nums; }
            .sp-vibe-info-panel { width: 270px; background: rgba(0,0,0,0.15); border-left: 1px solid #282828; padding: 24px; display: flex; flex-direction: column; overflow-y: auto; flex-shrink: 0; }
            .sp-info-title { font-size: 18px; font-weight: 800; color: #fff; margin-bottom: 8px; display: flex; align-items: center; gap: 8px; line-height: 1.2; }
            .sp-info-desc { font-size: 13px; color: #b3b3b3; line-height: 1.5; margin-bottom: 16px; }
            .sp-info-icon { width: 40px; height: 40px; margin-bottom: 16px; display: flex; align-items: center; filter: drop-shadow(0 2px 6px rgba(0,0,0,0.5)); }
            .sp-info-icon svg { width: 100% !important; height: 100% !important; }
            #sp-vibe-info-content { display: grid; grid-template-areas: "stack"; flex: 1; align-items: start; margin-top: 24px; }
            #sp-vibe-info-default, #sp-vibe-info-dynamic { grid-area: stack; transition: opacity 0.15s ease-in-out; opacity: 1; pointer-events: auto; }
            #sp-vibe-info-dynamic.hidden, #sp-vibe-info-default.hidden { opacity: 0; pointer-events: none; }
            .sp-vibe-footer { padding: 16px 24px; border-top: 1px solid #282828; background: rgba(0,0,0,0.2); display: flex; justify-content: space-between; align-items: center; flex-shrink: 0; flex-wrap: wrap; gap: 10px; }
            .sp-btn { padding: 10px 24px; border-radius: 32px; font-weight: 700; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px; cursor: pointer; border: none; transition: transform 0.1s, filter 0.2s, background-color 0.2s, color 0.2s, border-color 0.2s; }
            .sp-btn-secondary { background: transparent; color: #fff; border: 1px solid #727272; }
            .sp-btn-secondary:not(:disabled):hover { border-color: #fff; }
            .sp-btn-primary { background: #1ed760; color: #000; }
            .sp-btn-primary:not(:disabled):hover { background: #3be477; }
            .sp-btn:disabled { cursor: not-allowed; transform: none !important; }
            .sp-btn-secondary:disabled { border-color: rgba(255,255,255,0.1); color: rgba(255,255,255,0.3); }
            .sp-btn-primary:disabled { background: rgba(255,255,255,0.1); color: rgba(255,255,255,0.3); }
            .sp-close-icon-btn { background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.1); border-radius: 50%; width: 32px; height: 32px; color: white; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.2s; }
            .sp-close-icon-btn:hover { background: rgba(255,255,255,0.15); border-color: rgba(255,255,255,0.3); }
            .sp-vibe-settings-container { display: flex; align-items: center; background: rgba(255,255,255,0.05); border-radius: 20px; transition: max-width 0.3s cubic-bezier(0.25, 0.8, 0.25, 1); max-width: 36px; height: 36px; overflow: hidden; border: 1px solid rgba(255,255,255,0.1); box-sizing: border-box; }
            .sp-vibe-settings-container.expanded { max-width: 450px; }
            .sp-vibe-settings-expander { background: transparent; border: none; color: #b3b3b3; cursor: pointer; width: 34px; height: 34px; display: flex; justify-content: center; align-items: center; flex-shrink: 0; padding: 0; transition: color 0.2s, background-color 0.2s; border-radius: 17px; }
            .sp-vibe-settings-expander:hover, .sp-vibe-settings-container.expanded .sp-vibe-settings-expander { color: #fff; background: rgba(255,255,255,0.1); }
            .sp-vibe-settings-controls { display: flex; align-items: center; opacity: 0; transition: opacity 0.2s; white-space: nowrap; padding-left: 10px; padding-right: 16px; gap: 16px; pointer-events: none; }
            .sp-vibe-settings-container.expanded .sp-vibe-settings-controls { opacity: 1; pointer-events: auto; transition-delay: 0.1s; }
            .sp-vibe-setting-item { display: flex; align-items: center; gap: 6px; }
            .sp-vibe-setting-item input[type="checkbox"] { accent-color: #1ed760; width: 16px; height: 16px; margin: 0; cursor: pointer; }
            .sp-vibe-setting-item label { font-size: 13px; color: #b3b3b3; font-weight: 500; cursor: pointer; user-select: none; margin-top: 1px; }
            .sp-vibe-setting-item input[type="number"] { width: 70px; background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.1); color: #fff; border-radius: 6px; padding: 4px 4px 4px 8px; font-size: 13px; font-family: inherit; margin-left: 2px; }
            .sp-vibe-setting-divider { width: 1px; height: 14px; background-color: rgba(255,255,255,0.15); flex-shrink: 0; }
            @media (max-width: 720px) {
                .sp-vibe-main-split { flex-direction: column; overflow-y: auto; }
                .sp-vibe-left-pane { border-right: none !important; flex: 0 0 auto !important; }
                .sp-vibe-header { padding-right: 68px !important; flex-wrap: wrap; gap: 10px; }
                .sp-vibe-grid { grid-template-columns: repeat(2, 1fr); }
                .sp-vibe-info-panel { width: 100%; border-left: none; border-top: 1px solid #282828; padding: 16px 24px; flex-shrink: 0; }
                #sp-vibe-info-content { margin-top: 0; }
                .sp-vibe-settings-container.expanded { max-width: 100%; height: auto; }
                .sp-vibe-settings-controls { flex-wrap: wrap; white-space: normal; padding: 6px 12px; gap: 8px 14px; }
            }
        </style>

        <div style="position: absolute; top: 20px; right: 24px; z-index: 10;">
            <button class="sp-close-icon-btn" id="sp-vibe-close-x" title="Close">
                ${closeIconSmall2Svg}
            </button>
        </div>

        <div class="sp-vibe-main-split" style="display: flex; flex: 1; min-height: 0;">
            <div class="sp-vibe-left-pane" style="flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid #282828;">
                <div class="sp-vibe-header" style="padding: 20px 24px 16px; border-bottom: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; flex-shrink: 0;">
                    <div style="display: flex; flex-direction: column; padding-right: 16px; min-width: 0;">
                        <h2 style="margin: 0; color: white; font-size: 22px; font-weight: 800; line-height: 1;">Vibe Filter</h2>
                        <div style="display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: #b3b3b3; margin-top: 6px;">
                            <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 250px;" title="${escapeHtml(sourceName)}">${escapeHtml(sourceName)}</span>
                            <span style="font-size: 9px; color: rgba(255,255,255,0.3);">●</span>
                            <span style="white-space: nowrap; color: rgba(255,255,255,0.6); font-variant-numeric: tabular-nums;">${tracksWithVibes.length} Tracks</span>
                        </div>
                    </div>
                    <div class="sp-vibe-tab-container" style="flex-shrink: 0;">
                        <button class="sp-vibe-tab active" data-view="grid">Grid</button>
                        <button class="sp-vibe-tab" data-view="mixer">Mixer</button>
                    </div>
                </div>

                <div class="sp-strictness-section">
                    <div class="sp-strictness-header">Vibe Match Strictness Level</div>
                    <div class="sp-strictness-container">
                        <button class="sp-strictness-btn ${strictness === 0.4 ? 'active' : ''}" data-strict="0.4">Broad Match</button>
                        <button class="sp-strictness-btn ${strictness === 0.6 ? 'active' : ''}" data-strict="0.6">Balanced Match</button>
                        <button class="sp-strictness-btn ${strictness === 0.8 ? 'active' : ''}" data-strict="0.8">Strict Match</button>
                    </div>
                </div>

                <div class="sp-vibe-body-area" id="sp-vibe-body-area"></div>
            </div>

            <div class="sp-vibe-info-panel" id="sp-vibe-info-panel">
                <div id="sp-vibe-info-content">
                    <div id="sp-vibe-info-default">
                        <div class="sp-info-title">Vibe Guide</div>
                        <div class="sp-info-desc" style="font-size: 12px; line-height: 1.4;">Select vibes to filter tracks based on their audio features.<br><br><b style="color: #fff;">Grid Mode:</b> Acts as a standard filter. Select multiple vibes to include all tracks that match <i>any</i> of them.<br><br><b style="color: #fff;">Mixer Mode:</b> Acts as a volume knob. Set percentages to pull the top scoring tracks from that vibe's available pool (e.g., 50% pulls the top half of matching tracks).</div>
                    </div>
                    <div id="sp-vibe-info-dynamic" class="hidden">
                        <div class="sp-info-icon" id="sp-info-dynamic-icon"></div>
                        <div class="sp-info-title" id="sp-info-dynamic-title"></div>
                        <div class="sp-info-desc" id="sp-info-dynamic-desc"></div>
                    </div>
                </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                <div style="margin-top: auto; padding-top: 20px; border-top: 1px solid rgba(255,255,255,0.1); display: flex; flex-direction: column; align-items: center; text-align: center;">
                    <div style="font-size: 11px; color: rgba(255,255,255,0.5); font-weight: 700; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px;">Total Selected</div>
                    <div id="vibe-total-count" style="font-size: 48px; font-weight: 800; color: #f15e6c; line-height: 1; text-shadow: 0 2px 10px rgba(0,0,0,0.3);">0</div>
                    <div id="vibe-total-label" style="font-size: 14px; font-weight: 700; color: #b3b3b3; margin-top: 6px;">Tracks</div>
                </div>
            </div>
        </div>

        <div class="sp-vibe-footer">
            <div id="sp-vibe-settings-container" class="sp-vibe-settings-container">
                <button id="sp-vibe-settings-expander" class="sp-vibe-settings-expander" title="Settings">
                    ${settingsIconSvg.replace('width="22"', 'width="18"').replace('height="22"', 'height="18"')}
                </button>
                <div id="sp-vibe-settings-controls" class="sp-vibe-settings-controls">
                    <div class="sp-vibe-setting-item">
                        <input type="checkbox" id="sp-vibe-limit-checkbox" ${limitEnabled ? 'checked' : ''}>
                        <label for="sp-vibe-limit-checkbox">Limit Tracks:</label>
                        <input type="number" id="sp-vibe-limit-input" value="${limitCount}" min="1">
                    </div>
                    <div class="sp-vibe-setting-divider"></div>
                    <div class="sp-vibe-setting-item">
                        <input type="checkbox" id="sp-vibe-append-name" ${appendNameChecked ? 'checked' : ''}>
                        <label for="sp-vibe-append-name">Append vibe name to title</label>
                    </div>
                </div>
            </div>
            <div style="display: flex; gap: 12px; align-items: center;">
                <button id="sp-vibe-play-btn" class="sp-btn sp-btn-secondary" disabled>Play Now</button>
                <button id="sp-vibe-create-btn" class="sp-btn sp-btn-primary" disabled>Create Playlist</button>
            </div>
      </div>
      `;

      document.body.appendChild(overlay);
      overlay.appendChild(modalContainer);

      requestAnimationFrame(() => {
          overlay.style.opacity = "1";
      });

      const bodyArea = modalContainer.querySelector<HTMLElement>('#sp-vibe-body-area');
      const countHeader = modalContainer.querySelector<HTMLElement>('#vibe-total-count');
      const countLabel = modalContainer.querySelector<HTMLElement>('#vibe-total-label');
      const playBtn = modalContainer.querySelector<HTMLButtonElement>('#sp-vibe-play-btn');
      const createBtn = modalContainer.querySelector<HTMLButtonElement>('#sp-vibe-create-btn');
      const appendNameCheckbox = modalContainer.querySelector<HTMLInputElement>('#sp-vibe-append-name');
      const settingsContainer = modalContainer.querySelector<HTMLElement>('#sp-vibe-settings-container');
      const settingsExpander = modalContainer.querySelector<HTMLButtonElement>('#sp-vibe-settings-expander');
      const limitCheckbox = modalContainer.querySelector<HTMLInputElement>('#sp-vibe-limit-checkbox');
      const limitInput = modalContainer.querySelector<HTMLInputElement>('#sp-vibe-limit-input');

      settingsExpander.addEventListener('click', () => {
          settingsContainer.classList.toggle('expanded');
      });

      appendNameCheckbox.addEventListener('change', (e) => {
          localStorage.setItem('boxsmix-vibe-append-name', (e.target as HTMLInputElement).checked);
      });

      limitCheckbox.addEventListener('change', (e) => {
          limitEnabled = (e.target as HTMLInputElement).checked;
          localStorage.setItem('boxsmix-vibe-limit-enabled', limitEnabled);
      });

      limitInput.addEventListener('input', (e) => {
          const val = parseInt((e.target as HTMLInputElement).value, 10);
          if (!isNaN(val) && val > 0) {
              limitCount = val;
              localStorage.setItem('boxsmix-vibe-limit-count', limitCount);
          }
      });

      const infoDefault = modalContainer.querySelector<HTMLElement>('#sp-vibe-info-default');
      const infoDynamic = modalContainer.querySelector<HTMLElement>('#sp-vibe-info-dynamic');
      const infoDynIcon = modalContainer.querySelector<HTMLElement>('#sp-info-dynamic-icon');
      const infoDynTitle = modalContainer.querySelector<HTMLElement>('#sp-info-dynamic-title');
      const infoDynDesc = modalContainer.querySelector<HTMLElement>('#sp-info-dynamic-desc');

      let infoResetTimeout = null;

      const setInfo = (title, desc, iconHtml, color) => {
          if (infoResetTimeout) {
              clearTimeout(infoResetTimeout);
              infoResetTimeout = null;
          }

          infoDynTitle.textContent = title;
          infoDynTitle.style.color = color || '#fff';
          infoDynDesc.textContent = desc;
          infoDynIcon.innerHTML = iconHtml || '';
          infoDynIcon.style.color = color || '#fff';
          if (!iconHtml) infoDynIcon.style.display = 'none';
          else infoDynIcon.style.display = 'flex';

          infoDefault.classList.add('hidden');
          infoDynamic.classList.remove('hidden');
      };

      const resetInfo = () => {
          if (infoResetTimeout) clearTimeout(infoResetTimeout);
          infoResetTimeout = setTimeout(() => {
              infoDynamic.classList.add('hidden');
              infoDefault.classList.remove('hidden');
              infoResetTimeout = null;
          }, 300);
      };

      const getIndividualVibeCount = (vibeId) => {
          return tracksWithVibes.filter(t => (t.vibeScores[vibeId] || 0) >= strictness).length;
      };

      const getFilteredTracks = () => {
          if (viewMode === 'grid') {
              return tracksWithVibes.filter(t => evaluateTrackVibeMatch(t, activeVibesMap, strictness));
          } else {
              const activeKeys = Object.keys(activeVibesMap).filter(k => activeVibesMap[k] > 0);
              if (activeKeys.length === 0) return [];

              const combinedTracksMap = new Map();

              activeKeys.forEach(vibe => {
                  const passingTracks = tracksWithVibes.filter(t => (t.vibeScores[vibe] || 0) >= strictness);

                  passingTracks.sort((a, b) => (b.vibeScores[vibe] || 0) - (a.vibeScores[vibe] || 0));

                  const sliderWeight = activeVibesMap[vibe];
                  const targetCount = Math.round(passingTracks.length * sliderWeight);

                  const selectedTracks = passingTracks.slice(0, targetCount);

                  selectedTracks.forEach(t => {
                      if (!combinedTracksMap.has(t.uri)) {
                          combinedTracksMap.set(t.uri, t);
                      }
                  });
              });

              return Array.from(combinedTracksMap.values());
          }
      };

      const updateGlobalState = () => {
          const filtered = getFilteredTracks();
          const count = filtered.length;
          countHeader.innerText = count;
          countHeader.style.color = count > 0 ? '#1ed760' : '#f15e6c';
          countLabel.innerText = count === 1 ? 'Track' : 'Tracks';
          playBtn.disabled = count === 0;
          createBtn.disabled = count === 0;
      };

      const renderGrid = () => {
          const cards = VIBE_DEFS.map(def => ({
              ...def,
              count: getIndividualVibeCount(def.id)
          }));

          cards.sort((a, b) => {
              if (a.count === 0 && b.count > 0) return 1;
              if (a.count > 0 && b.count === 0) return -1;
              return 0;
          });

          let html = `<div class="sp-vibe-grid">`;
          cards.forEach(c => {
              const isSelected = !!activeVibesMap[c.id];
              const disabledClass = c.count === 0 ? 'disabled' : '';
              const selectedClass = isSelected ? 'selected' : '';

              html += `
                  <div class="sp-vibe-card ${disabledClass} ${selectedClass}" data-id="${c.id}">
                      <div class="sp-vibe-card-icon" style="color: ${c.color};">${c.icon}</div>
                      <div class="sp-vibe-card-title">${c.label}</div>
                      <div class="sp-vibe-card-count">${c.count} tracks</div>
                  </div>
              `;
          });
          html += `</div>`;
          bodyArea.innerHTML = html;

          bodyArea.querySelectorAll<HTMLElement>('.sp-vibe-card').forEach(card => {
              card.addEventListener('mouseenter', () => {
                  const def = VIBE_DEFS.find(d => d.id === card.dataset.id);
                  if (def) setInfo(def.label, def.long_desc || def.desc, def.icon, def.color);
              });
              card.addEventListener('mouseleave', resetInfo);

              if (!card.classList.contains('disabled')) {
                  card.addEventListener('click', () => {
                      const vId = card.dataset.id;
                      if (activeVibesMap[vId]) {
                          delete activeVibesMap[vId];
                          card.classList.remove('selected');
                      } else {
                          activeVibesMap[vId] = 1.0;
                          card.classList.add('selected');
                      }
                      updateGlobalState();
                  });
              }
          });
      };

      const renderMixer = () => {
          let html = ``;
          VIBE_DEFS.forEach(c => {
              const count = getIndividualVibeCount(c.id);
              const weight = count === 0 ? 0 : (activeVibesMap[c.id] || 0);

              if (count === 0 && activeVibesMap[c.id]) {
                  delete activeVibesMap[c.id];
              }

              const pct = Math.round(weight * 100);
              const isDisabled = count === 0;
              const disabledClass = isDisabled ? 'disabled-row' : '';
              const disabledInline = isDisabled ? 'opacity: 0.35; cursor: not-allowed;' : '';

              html += `
                  <div class="sp-vibe-mixer-row ${disabledClass}" style="${disabledInline}" data-id="${c.id}">
                      <div class="sp-vibe-mixer-icon" style="color: ${c.color}; filter: drop-shadow(0 0 4px ${c.color}80);">${c.icon}</div>
                      <div class="sp-vibe-mixer-label">${c.label}</div>
                      <div class="sp-slider-wrapper">
                          <input type="range" class="sp-mixer-slider" data-id="${c.id}" min="0" max="100" value="${pct}" style="background: linear-gradient(to right, #1ed760 ${pct}%, rgba(255,255,255,0.1) ${pct}%);" ${isDisabled ? 'disabled' : ''}>
                          <span class="sp-mixer-pct" id="pct-${c.id}">${pct}%</span>
                      </div>
                  </div>
              `;
          });
          bodyArea.innerHTML = html;

          bodyArea.querySelectorAll<HTMLElement>('.sp-vibe-mixer-row').forEach(row => {
              row.addEventListener('mouseenter', () => {
                  const def = VIBE_DEFS.find(d => d.id === row.dataset.id);
                  if (def) setInfo(def.label, def.long_desc || def.desc, def.icon, def.color);
              });
              row.addEventListener('mouseleave', resetInfo);
          });

          bodyArea.querySelectorAll<HTMLElement>('.sp-mixer-slider:not([disabled])').forEach(slider => {
              slider.addEventListener('input', (e) => {
                  const val = parseInt((e.target as HTMLInputElement).value, 10);
                  const vId = (e.target as HTMLElement).dataset.id;
                  (e.target as HTMLElement).style.background = `linear-gradient(to right, #1ed760 ${val}%, rgba(255,255,255,0.1) ${val}%)`;
                  bodyArea.querySelector<HTMLElement>(`#pct-${vId}`).innerText = `${val}%`;

                  if (val === 0) {
                      delete activeVibesMap[vId];
                  } else {
                      activeVibesMap[vId] = val / 100;
                  }
                  updateGlobalState();
              });
          });
      };

      const refreshView = () => {
          if (viewMode === 'grid') renderGrid();
          else renderMixer();
          updateGlobalState();
      };

      modalContainer.querySelectorAll<HTMLElement>('.sp-vibe-tab').forEach(btn => {
          btn.addEventListener('click', () => {
              if (btn.classList.contains('active')) return;
              modalContainer.querySelectorAll<HTMLElement>('.sp-vibe-tab').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              viewMode = btn.dataset.view;

              if (viewMode === 'grid') {
                  Object.keys(activeVibesMap).forEach(k => activeVibesMap[k] = 1.0);
              }
              refreshView();
          });
      });

      modalContainer.querySelectorAll<HTMLElement>('.sp-strictness-btn').forEach(btn => {
          btn.addEventListener('mouseenter', () => {
              const level = btn.dataset.strict;
              let title = "Broad Match";
              let desc = "A relaxed filter that catches tracks loosely fitting the selected vibe. Yields a larger playlist with more variety.";
              if (level === "0.6") {
                  title = "Balanced Match";
                  desc = "A balanced filter that requires tracks to confidently match the vibe while allowing some stylistic flexibility.";
              } else if (level === "0.8") {
                  title = "Strict Match";
                  desc = "A highly rigorous filter. Only tracks that perfectly embody the selected vibe are included. Yields a smaller, focused playlist.";
              }
              setInfo(title, desc, null, '#1ed760');
          });
          btn.addEventListener('mouseleave', resetInfo);

          btn.addEventListener('click', () => {
              if (btn.classList.contains('active')) return;
              modalContainer.querySelectorAll<HTMLElement>('.sp-strictness-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              strictness = parseFloat(btn.dataset.strict);
              localStorage.setItem('boxsmix-vibe-strictness', strictness);
              refreshView();
          });
      });

      refreshView();

      const getVibeLabels = () => {
          const activeKeys = Object.keys(activeVibesMap);
          if (activeKeys.length === 0) return { shortName: "Vibe Blend", longDesc: "Vibe Blend" };

          const vibeDetails = activeKeys.map(k => {
              const def = VIBE_DEFS.find(d => d.id === k);
              const name = def ? def.label.split('/')[0].trim() : k;
              const weight = activeVibesMap[k];
              return { name, weight };
          });

          let shortName = "Vibe Blend";
          if (activeKeys.length === 1) {
              shortName = vibeDetails[0].name;
          } else if (activeKeys.length === 2) {
              shortName = `${vibeDetails[0].name} & ${vibeDetails[1].name}`;
          }

          let longDescParts = vibeDetails.map(v => {
              if (viewMode === 'mixer') {
                  return `${v.name} (${Math.round(v.weight * 100)}%)`;
              }
              return v.name;
          });

          let longDesc = "";
          if (longDescParts.length === 1) {
              longDesc = longDescParts[0];
          } else if (longDescParts.length === 2) {
              longDesc = `${longDescParts[0]} and ${longDescParts[1]}`;
          } else {
              const last = longDescParts.pop();
              longDesc = `${longDescParts.join(', ')}, and ${last}`;
          }

          return { shortName, longDesc };
      };

      let isClosing = false;
      const onKeyDown = (e) => {
          if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              close();
          }
      };
      document.addEventListener("keydown", onKeyDown, true);
      const cleanup = () => {
          document.removeEventListener("keydown", onKeyDown, true);
          if (infoResetTimeout) {
              clearTimeout(infoResetTimeout);
              infoResetTimeout = null;
          }
      };
      overlay._cleanup = cleanup;

      const close = () => {
          if (isClosing) return;
          isClosing = true;
          cleanup();
          overlay.style.pointerEvents = "none";
          overlay.style.opacity = "0";
          setTimeout(() => overlay.remove(), 200);
      };

      modalContainer.querySelector<HTMLButtonElement>('#sp-vibe-close-x').addEventListener('click', close);
      overlay.addEventListener('click', (e) => {
          if (e.target === overlay) {
              e.preventDefault();
              e.stopPropagation();
          }
      });

      playBtn.addEventListener('click', async () => {
          const finalTracks = getFilteredTracks();
          if (finalTracks.length === 0) return;

          close();

          try {
              let tracksToPlay = finalTracks;
              const queueLimit = preferences.energyWaveShuffleLimit === 'all' ? Infinity : (parseInt(preferences.energyWaveShuffleLimit, 10) || Infinity);

              if (preferences.useEnergyWaveShuffle) {
                  if (queueLimit < tracksToPlay.length) {
                      tracksToPlay = shuffleArray(tracksToPlay).slice(0, queueLimit);
                  }
                  const activeKeys = Object.keys(activeVibesMap);
                  const isSingleVibe = activeKeys.length === 1;

                  showNotification(isSingleVibe ? `Applying Vibe Flow...` : "Performing Randomized Energy Wave Shuffle...");

                  const tracksWithData = tracksToPlay.filter(track => track.features && track.features.energy != null);
                  const tracksWithoutData = tracksToPlay.filter(track => !track.features || track.features.energy == null);

                  if (tracksWithData.length < 3) {
                      tracksToPlay = shuffleArray(tracksToPlay);
                  } else {
                      const dominantVibe = activeKeys.reduce((best, k) => (activeVibesMap[k] || 0) > (activeVibesMap[best] || 0) ? k : best, activeKeys[0] || 'wave');
                      const waveSorted = isSingleVibe
                          ? await energyWaveSort(tracksWithData, activeKeys[0])
                          : await randomizedEnergyWaveSort(tracksWithData, { persona: dominantVibe });
                      tracksToPlay = [...waveSorted, ...shuffleArray(tracksWithoutData)];
                  }
              } else {
                  tracksToPlay = shuffleArray(finalTracks);
              }

              if (limitEnabled && limitCount > 0 && tracksToPlay.length > limitCount) {
                  tracksToPlay = tracksToPlay.slice(0, limitCount);
              }

              let contextUri = currentUri;
              if (isLikedSongsPage(currentUri) || isLocalFilesPage(currentUri)) {
                  contextUri = null;
              }

              await setQueueFromTracks(tracksToPlay, contextUri, 'shuffle');
          } catch(err) {
              console.error("[BoxsMix] Error setting queue for Vibe Filter:", err);
              showNotification("Failed to set queue.", true);
          }
      });

      createBtn.addEventListener('click', async () => {
          const finalTracks = getFilteredTracks();
          if (finalTracks.length === 0) return;

          close();
          startProcessing("Creating...");

          try {
              const vibeLabels = getVibeLabels();
              const playlistName = appendNameCheckbox.checked ? `${sourceName} (${vibeLabels.shortName})` : sourceName;

              let strictnessLabel = "Broad";
              if (strictness === 0.6) strictnessLabel = "Balanced";
              if (strictness === 0.8) strictnessLabel = "Strict";

              const playlistDesc = `Filtered for ${vibeLabels.longDesc} (${strictnessLabel} Match). Created by BoxsMix.`;

              let tracksToSave = finalTracks;
              const activeKeys = Object.keys(activeVibesMap);

              const tracksWithData = finalTracks.filter(track => track.features && track.features.energy != null);
              const tracksWithoutData = finalTracks.filter(track => !track.features || track.features.energy == null);

              if (tracksWithData.length >= 3) {
                  setProgress("Sorting...");
                  const dominantVibe = activeKeys.reduce((best, k) => (activeVibesMap[k] || 0) > (activeVibesMap[best] || 0) ? k : best, activeKeys[0] || 'wave');
                  if (activeKeys.length === 1) {
                      const sorted = await energyWaveSort(tracksWithData, activeKeys[0]);
                      tracksToSave = [...sorted, ...tracksWithoutData];
                  } else {
                      const sorted = await randomizedEnergyWaveSort(tracksWithData, { persona: dominantVibe });
                      tracksToSave = [...sorted, ...shuffleArray(tracksWithoutData)];
                  }
                  setProgress("Creating...");
              }

              if (limitEnabled && limitCount > 0 && tracksToSave.length > limitCount) {
                  tracksToSave = tracksToSave.slice(0, limitCount);
              }

              const trackUris = tracksToSave.map(t => t.uri);

              const newPlaylist = await createPlaylist(playlistName, playlistDesc);

              const PLAYLIST_LIMIT = 10000;
              const totalParts = Math.ceil(trackUris.length / PLAYLIST_LIMIT);

              for (let i = 0; i < totalParts; i++) {
                  const start = i * PLAYLIST_LIMIT;
                  const end = start + PLAYLIST_LIMIT;
                  const batchUris = trackUris.slice(start, end);
                  await addTracksToPlaylist(newPlaylist.id, batchUris, { knownEmpty: i === 0 });
              }

              await addPlaylistToLibrary(newPlaylist.uri);

              if (sourceCoverUrl && !isDefaultMosaicCover(sourceCoverUrl)) {
                  try {
                      let b64Image;
                      if (URI.isArtist(currentUri)) {
                          b64Image = await toBase64(sourceCoverUrl);
                      } else {
                          b64Image = await imageUrlToBase64(sourceCoverUrl);
                      }
                      await setPlaylistImage(newPlaylist.id, b64Image);
                  } catch (e) {
                      console.warn("[BoxsMix] Failed to copy cover art for vibe filter", e);
                  }
              }

              await navigateToPlaylist(newPlaylist);
              showNotification(`Playlist "${playlistName}" created successfully!`);
          } catch(err) {
              console.error("[BoxsMix] Error creating playlist for Vibe Filter:", err);
              showNotification("Failed to create playlist.", true);
          } finally {
              resetButtons();
          }
      });
  }

  async function handleVibeFilter() {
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
              tracks = await getPlaylistTracks(currentUri.split(":")[2]);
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
              (progress) => { setProgress(progress); },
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

          setProgress("Analyzing...");
          const trackIds = tracks.map(t => Spicetify.URI.isLocal(t.uri) ? null : t.uri.split(":")[2]).filter(Boolean);
          const allStats = await getBatchTrackStats(trackIds);

          const tracksWithVibes = tracks.map(track => {
              const trackId = Spicetify.URI.isLocal(track.uri) ? null : track.uri.split(":")[2];
              const features = trackId ? (allStats[trackId] || {}) : {};
              const vibeScores = calculateTrackVibeScores(features);
              return { ...track, features, vibeScores };
          });

          await showVibeFilterModal(tracksWithVibes, currentUri);

      } catch (error) {
          console.error("Error in vibe filter:", error);
          showNotification(
              "An error occurred while preparing the vibe filter.",
              true
          );
      } finally {
          resetButtons();
      }
  }

  return { handleVibeFilter, showVibeFilterModal };
}
