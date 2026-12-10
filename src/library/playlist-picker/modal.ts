import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import { caretIconSvg } from '../icons.ts'
import type { PlaylistSources } from '../playlist-actions/dependencies.ts'
import type { Notify } from '../playlist-actions/types.ts'
import type { PlaylistSource } from '../playlist-sources.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'

type PlaylistPickerDependencies = Pick<
  PlaylistSources, 'getLikedSongs' | 'getLocalFilesTracks' | 'isLikedSongsPage' | 'isLocalFilesPage'
> & {
  Spicetify: BoxsmixHost
  FALLBACK_COVER_URI: string
  LOCAL_FILES_COVER_URI: string
  addLinkIconSvg: string
  escapeHtml: (value: unknown, fallback?: string) => string
  folderIconSvg: string
  getAllFollowedArtists: () => Promise<Array<ClientData>>
  localStorage: Pick<SettingsStorage, 'getItem' | 'setItem'>
  removeManualIconSvg: string
  showNotification: Notify
}

export function createPlaylistSourcePicker({
  Spicetify, FALLBACK_COVER_URI, LOCAL_FILES_COVER_URI, addLinkIconSvg, escapeHtml,
  folderIconSvg, getAllFollowedArtists, getLikedSongs, getLocalFilesTracks,
  isLikedSongsPage, isLocalFilesPage, localStorage, removeManualIconSvg, showNotification,
}: PlaylistPickerDependencies) {
  const { GraphQL, URI } = Spicetify;

  async function showChangeSourceModal(
    title: string,
    libraryItemsPromise: Promise<Array<PlaylistSource>>,
    onSourceChanged: (sources: Array<PlaylistSource>) => void,
    isMultiSelect = true,
    descriptionText = "Search for source, paste a link, or select from your library.",
    onCancel: (() => void) | null = null,
    isDynamic = false,
    validateSelection: ((sources: Array<PlaylistSource>) => Promise<void>) | null = null
  ) {
    const existingChangeSource = document.getElementById("boxsmix-change-source-modal");
    if (existingChangeSource) {
        existingChangeSource._cleanup?.();
        existingChangeSource.remove();
    }
    const abortController = new AbortController();
    let isClosing = false;
    const overlay = document.createElement("div");
    overlay.id = "boxsmix-change-source-modal";
    overlay.className = "boxsmix-font-scope";
    overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        z-index: 2003; display: flex; justify-content: center; align-items: center;
        opacity: 0; transition: opacity 0.2s ease;
    `;

    const modalContainer = document.createElement("div");
    modalContainer.className = "boxsmix-change-source-modal boxsmix-modal-container boxsmix-font-scope";
    modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        width: ${isDynamic ? 'min(max(68vw, 860px), 94vw)' : 'min(490px, 92vw)'} !important;
        max-width: ${isDynamic ? '95vw' : '490px'} !important;
        min-width: min(320px, 92vw) !important;
        min-height: 0 !important;
        max-height: 92vh !important;
        flex-shrink: 0 !important;
        display: flex;
        flex-direction: column;
        border-radius: 20px;
        overflow: hidden;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 1px solid #282828;
        box-shadow: 0 16px 48px rgba(0,0,0,0.5);
    `;

    const shadowRoot = modalContainer.attachShadow({ mode: 'open' });
    modalContainer.querySelector = (sel) => shadowRoot.querySelector(sel);
    modalContainer.querySelectorAll = (sel) => shadowRoot.querySelectorAll(sel);

    let selectedSources = new Set<ClientData>();
    let libraryData: Array<PlaylistSource> = [];
    let playlistsData = [];
    let albumsData = [];
    let artistsData = [];
    let globalSearchResults = { playlists: [], albums: [], artists: [] };
    const sourceDataCache = new Map<string, PlaylistSource>();
    const manuallyAddedUris = new Set<ClientData>();
    const expandedFolders = new Set<ClientData>();

    shadowRoot.innerHTML = `
        <style>
          :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
          *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
          .sp-cs-header { padding: 20px 24px 10px; flex-shrink: 0; }
          .sp-cs-title { font-size: 20px; font-weight: 700; color: white; margin: 0; }
          .sp-cs-body { padding: 16px 24px; flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
          .sp-cs-body::-webkit-scrollbar { width: 8px; }
          .sp-cs-body::-webkit-scrollbar-track { background: transparent; }
          .sp-cs-body::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
          .sp-cs-footer { padding: 16px 24px; border-top: 1px solid #282828; display: flex; justify-content: flex-end; gap: 10px; flex-shrink: 0; flex-wrap: wrap; }
          .sp-custom-select-wrapper { position: relative; display: inline-block; }
          .sp-custom-select-btn { background: transparent; color: rgba(255,255,255,0.6); border: none; outline: none; font-size: 11px; cursor: pointer; text-transform: uppercase; font-weight: 700; display: flex; align-items: center; gap: 4px; padding: 0; transition: color 0.2s; }
          .sp-custom-select-btn:hover { color: #fff; }
          .sp-custom-select-btn svg { width: 14px; height: 14px; fill: currentColor; }
          .sp-custom-select-menu { display: none; position: absolute; right: 0; top: 100%; margin-top: 4px; background-color: #282828; min-width: 140px; box-shadow: 0px 8px 16px 0px rgba(0,0,0,0.4); z-index: 10001; border-radius: 4px; padding: 4px 0; border: 1px solid #3e3e3e; }
          .sp-custom-select-menu.visible { display: block; }
          .sp-custom-select-option { color: #b3b3b3; padding: 8px 12px; text-decoration: none; display: block; width: 100%; text-align: left; background: none; border: none; cursor: pointer; font-size: 13px; font-weight: 500; text-transform: none; margin: 0; height: auto; border-radius: 0; }
          .sp-custom-select-option:hover { background-color: rgba(255, 255, 255, 0.1); color: #ffffff; }
          .sp-custom-select-option.selected { color: #1ed760; background-color: rgba(30, 215, 96, 0.1); }
          #user-library-container { scrollbar-width: thin; scrollbar-color: #535353 #282828; }
          #user-library-container::-webkit-scrollbar { width: 8px; }
          #user-library-container::-webkit-scrollbar-track { background: transparent; }
          #user-library-container::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
          .dynamic-cols-wrapper { display: flex; gap: 12px; margin-top: 8px; height: 50vh; min-height: 220px; }
          @media (max-width: 720px) {
            .dynamic-cols-wrapper { flex-direction: column; height: auto; min-height: 0; }
            .dynamic-col { flex: none; height: 220px; }
          }
          .dynamic-col { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background-color: #282828; border-radius: 6px; overflow: hidden; }
          .dynamic-col-header { padding: 10px; font-weight: bold; text-align: center; border-bottom: 1px solid #3e3e3e; color: #fff; background-color: #2a2a2a; flex-shrink: 0; font-size: 14px; letter-spacing: 0.5px; }
          .dynamic-col-content { flex: 1; min-height: 0; overflow-y: auto; padding: 8px; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
          .dynamic-col-content::-webkit-scrollbar { width: 8px; }
          .dynamic-col-content::-webkit-scrollbar-track { background: transparent; }
          .dynamic-col-content::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
          .global-search-divider { color: #1ed760; font-size: 11px; text-transform: uppercase; font-weight: bold; margin: 16px 0 8px; text-align: center; border-bottom: 1px solid #3e3e3e; line-height: 0.1em; }
          .global-search-divider span { background: #282828; padding: 0 10px; }
          .library-item { display: flex; align-items: center; gap: 12px; padding: 6px 8px; border-radius: 4px; cursor: pointer; transition: background-color 0.2s ease, border 0.2s ease; border: 1px solid transparent; }
          .library-item:hover { background-color: #3e3e3e; }
          .library-item.selected { background-color: #3a4f3a; border: 1px solid #1ed760; }
          .library-item-cover { width: 40px; height: 40px; border-radius: 4px; object-fit: cover; flex-shrink: 0; background-color: #3e3e3e; }
          .library-item-text { display: flex; flex-direction: column; overflow: hidden; flex: 1; }
          .library-item-title { color: white; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .library-item-info { color: #b3b3b3; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .folder-container { margin-bottom: 2px; }
          .folder-header { display: flex; align-items: center; gap: 12px; padding: 6px 8px; border-radius: 4px; cursor: pointer; transition: background-color 0.2s; border: 1px solid transparent; }
          .folder-header:hover { background-color: #3e3e3e; }
          .folder-header.selected { background-color: #3a4f3a; border: 1px solid #1ed760; }
          .folder-children { margin-left: 24px; display: none; border-left: 1px solid #444; }
          .folder-children.expanded { display: block; }
          .caret-btn { background: none; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; margin-right: -5px; position: relative; }
          .caret-btn::after { content: ''; position: absolute; top: -4px; bottom: -4px; left: -4px; right: -8px; z-index: 2; }
          .caret-icon { transition: transform 0.2s; }
          .caret-icon.rotated { transform: rotate(90deg); }
          .input-wrapper { position: relative; }
          #source-url-input { width: 100%; background-color: #3e3e3e; border: 1px solid #3e3e3e; border-radius: 4px; padding: 8px 35px 8px 12px; color: white; box-sizing: border-box; font-size: 14px; transition: padding-right 0.2s ease; }
          #source-url-input:focus { border-color: #555; outline: none; }
          #source-clear-btn { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); background: none; border: none; color: #b3b3b3; cursor: pointer; font-size: 20px; padding: 4px; line-height: 1; display: none; transition: right 0.2s ease, color 0.2s; }
          #source-clear-btn:hover { color: white; }
          #source-add-btn { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); background-color: #1ED760; border: 1px solid #1abc54; color: #000; cursor: pointer; font-size: 20px; padding: 0; line-height: 1; display: none; font-weight: 500; width: 28px; height: 28px; border-radius: 4px; align-items: center; justify-content: center; transition: background-color 0.2s; z-index: 2; }
          #source-add-btn:hover { background-color: #3BE377; border-color: #3BE377; }
          #source-add-btn svg { fill: currentColor; width: 20px; height: 20px; }
          #added-sources-list { display: flex; flex-direction: column; gap: 4px; margin-top: 12px; max-height: 140px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
          .library-item.manual-item { background-color: #2a2a2a; border-color: #333; cursor: default; }
          .library-item.manual-item:hover { background-color: #333; }
          .remove-manual-btn { background: none; border: none; cursor: pointer; color: #b3b3b3; padding: 4px; display: flex; align-items: center; justify-content: center; transition: color 0.2s; }
          .remove-manual-btn:hover { color: #fff; }
          #cancel-change-source { padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; cursor: pointer; border: none; background-color: #333333; color: white; transition: background-color 0.1s ease; }
          #cancel-change-source:hover { background-color: #444444; }
          #confirm-change-source { padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; cursor: pointer; border: none; background-color: #1ED760; color: black; transition: background-color 0.1s ease; }
          #confirm-change-source:hover { background-color: #3BE377; }
          #confirm-change-source:disabled { opacity: 0.6; cursor: not-allowed; }
          .loader { border: 2px solid rgba(0,0,0,0.2); border-radius: 50%; border-top: 2px solid #000; width: 14px; height: 14px; animation: spin 1s linear infinite; display: inline-block; box-sizing: border-box; }
          @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
        </style>
        <div class="sp-cs-header">
            <h1 class="sp-cs-title">${title}</h1>
        </div>
        <div class="sp-cs-body">
            <p style="color: #b3b3b3; font-size: 14px; margin: 0 0 12px;">${descriptionText}</p>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
            <div class="input-wrapper" style="${isDynamic ? 'z-index: 10; margin-bottom: 8px;' : ''}">
                <input type="text" id="source-url-input" placeholder="Search or paste link(s) separated by comma..." autocomplete="off">
                <button id="source-clear-btn" title="Clear">&times;</button>
                <button id="source-add-btn" title="Add Link">
                    ${addLinkIconSvg}
                </button>
            </div>

            <div id="added-sources-list" style="display: none;"></div>

            ${isDynamic ? `
            <div class="dynamic-cols-wrapper">
                <div class="dynamic-col">
                    <div class="dynamic-col-header" style="display: flex; justify-content: space-between; align-items: center;">
                        <span>Playlists</span>
                        <div class="sp-custom-select-wrapper" id="dyn-playlists-sort">
                            <button class="sp-custom-select-btn"><span>Custom Order</span><svg viewBox="0 0 16 16"><path d="M3 6l5 5.5L13 6z"></path></svg></button>
                            <div class="sp-custom-select-menu"></div>
                        </div>
                    </div>
                    <div class="dynamic-col-content" id="col-playlists">
                        <div style="text-align: center; color: #b3b3b3; font-size: 14px; padding: 20px 0;">Loading...</div>
                    </div>
                </div>
                <div class="dynamic-col">
                    <div class="dynamic-col-header" style="display: flex; justify-content: space-between; align-items: center;">
                        <span>Albums</span>
                        <div class="sp-custom-select-wrapper" id="dyn-albums-sort">
                            <button class="sp-custom-select-btn"><span>Recent</span><svg viewBox="0 0 16 16"><path d="M3 6l5 5.5L13 6z"></path></svg></button>
                            <div class="sp-custom-select-menu"></div>
                        </div>
                    </div>
                    <div class="dynamic-col-content" id="col-albums">
                        <div style="text-align: center; color: #b3b3b3; font-size: 14px; padding: 20px 0;">Loading...</div>
                    </div>
                </div>
                <div class="dynamic-col">
                    <div class="dynamic-col-header" style="display: flex; justify-content: space-between; align-items: center;">
                        <span>Artists</span>
                        <div class="sp-custom-select-wrapper" id="dyn-artists-sort">
                            <button class="sp-custom-select-btn"><span>Custom Order</span><svg viewBox="0 0 16 16"><path d="M3 6l5 5.5L13 6z"></path></svg></button>
                            <div class="sp-custom-select-menu"></div>
                        </div>
                    </div>
                    <div class="dynamic-col-content" id="col-artists">
                        <div style="text-align: center; color: #b3b3b3; font-size: 14px; padding: 20px 0;">Loading...</div>
                    </div>
                </div>
            </div>
            ` : `
            <div id="user-library-wrapper" style="margin-top: 8px; background-color: #282828; border-radius: 6px; display: flex; flex-direction: column; height: 45vh; overflow: hidden;">
                <div class="list-sort-header" style="display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; background: #2a2a2a; border-bottom: 1px solid #3e3e3e;">
                    <span style="font-size: 13px; color: #fff; font-weight: bold;">Playlists</span>
                    <div class="sp-custom-select-wrapper" id="global-sort-select">
                        <button class="sp-custom-select-btn"><span>Custom Order</span><svg viewBox="0 0 16 16"><path d="M3 6l5 5.5L13 6z"></path></svg></button>
                        <div class="sp-custom-select-menu"></div>
                    </div>
                </div>
                <div id="user-library-container" style="flex: 1; overflow-y: auto; padding: 8px;">
                    <div style="text-align: center; color: #b3b3b3; font-size: 14px; padding: 20px 0;">Loading Library...</div>
                </div>
            </div>
            `}
        </div>
        <div class="sp-cs-footer">
            <button id="cancel-change-source">Cancel</button>
            <button id="confirm-change-source">Confirm</button>
        </div>
    `;

    document.body.appendChild(overlay);
    overlay.appendChild(modalContainer);

    requestAnimationFrame(() => {
        overlay.style.opacity = "1";
    });

    const searchInput = modalContainer.querySelector<HTMLInputElement>('#source-url-input');
    const clearButton = modalContainer.querySelector<HTMLButtonElement>('#source-clear-btn');
    const addButton = modalContainer.querySelector<HTMLButtonElement>('#source-add-btn');
    const addedSourcesList = modalContainer.querySelector<HTMLElement>('#added-sources-list');

    const sortDropdownOptions = {
        playlists: [
            { val: 'recently-added', text: 'Recently Added' },
            { val: 'custom', text: 'Custom Order' },
            { val: 'alphabetical', text: 'A-Z' },
            { val: 'folders-first', text: 'Folders First' },
            { val: 'playlists-first', text: 'Playlists First' }
        ],
        albums: [
            { val: 'recent', text: 'Recent' },
            { val: 'alphabetical', text: 'A-Z' }
        ],
        artists: [
            { val: 'custom', text: 'Custom Order' },
            { val: 'alphabetical', text: 'A-Z' },
            { val: 'reverse-alphabetical', text: 'Z-A' }
        ]
    };

    const setupCustomDropdown = (wrapper, options, storageKey, defaultVal, onChangeCallback) => {
        if (!wrapper) return;
        const btn = wrapper.querySelector('.sp-custom-select-btn');
        const menu = wrapper.querySelector('.sp-custom-select-menu');
        const btnText = btn.querySelector('span');

        let currentVal = localStorage.getItem(storageKey) || defaultVal;

        const updateUI = (val) => {
            const opt = options.find(o => o.val === val) || options[0];
            btnText.textContent = opt.text;
            menu.innerHTML = options.map(o =>
                `<button class="sp-custom-select-option ${o.val === val ? 'selected' : ''}" data-val="${o.val}">${o.text}</button>`
            ).join('');

            menu.querySelectorAll('.sp-custom-select-option').forEach(optBtn => {
                optBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const newVal = optBtn.dataset.val;
                    localStorage.setItem(storageKey, newVal);
                    updateUI(newVal);
                    menu.classList.remove('visible');
                    onChangeCallback(newVal);
                });
            });
        };

        updateUI(currentVal);

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            modalContainer.querySelectorAll<HTMLElement>('.sp-custom-select-menu.visible').forEach(m => {
                if (m !== menu) m.classList.remove('visible');
            });
            menu.classList.toggle('visible');
        });
    };

    document.addEventListener('click', (e) => {
        const path = e.composedPath();
        modalContainer.querySelectorAll<HTMLElement>('.sp-custom-select-menu.visible').forEach(m => {
            if (!path.includes(m) && !path.includes(m.previousElementSibling)) {
                m.classList.remove('visible');
            }
        });
    }, { signal: abortController.signal });

    setupCustomDropdown(modalContainer.querySelector('#global-sort-select'), sortDropdownOptions.playlists, 'boxsmix-library-sort-global', 'custom', () => {
        const libraryContainer = modalContainer.querySelector<HTMLElement>('#user-library-container');
        if (libraryContainer) renderTree(libraryData, libraryContainer, searchInput.value.trim(), 0, false, 'root-playlists');
    });

    setupCustomDropdown(modalContainer.querySelector('#dyn-playlists-sort'), sortDropdownOptions.playlists, 'boxsmix-library-sort-global', 'custom', () => {
        renderDynamicColumns(searchInput.value.trim());
    });

    setupCustomDropdown(modalContainer.querySelector('#dyn-albums-sort'), sortDropdownOptions.albums, 'boxsmix-library-sort-albums', 'recent', () => {
        renderDynamicColumns(searchInput.value.trim());
    });

    setupCustomDropdown(modalContainer.querySelector('#dyn-artists-sort'), sortDropdownOptions.artists, 'boxsmix-library-sort-artists', 'custom', () => {
        renderDynamicColumns(searchInput.value.trim());
    });

    const processUri = async (uri: string): Promise<PlaylistSource> => {
        const cached = sourceDataCache.get(uri);
        if (cached) return cached;

        if (uri.includes('start-group') || uri.includes(':folder:')) {
            const findFolder = (items) => {
                for (const item of items) {
                    if (item.uri === uri) return item;
                    if (item.children) {
                        const found = findFolder(item.children);
                        if (found) return found;
                    }
                }
                return null;
            };

            const folderObj = findFolder(libraryData);
            const data = {
                uri: uri,
                name: folderObj ? folderObj.name : "Folder",
                info: "Folder",
                coverUrl: null,
                isStatic: true,
                type: 'folder',
                totalTracks: 'N/A'
            };
            sourceDataCache.set(uri, data);
            return data;
        }

        const uriObj = Spicetify.URI.fromString(uri);
        const newUri = uriObj.toURI();
        const newSourceData: PlaylistSource = { uri: newUri };

        if (URI.isPlaylistV1OrV2(newUri)) {
            const meta = await Spicetify.Platform.PlaylistAPI.getMetadata(newUri);
            const owner = meta.owner?.displayName || meta.owner?.name || meta.owner?.username || "Unknown Owner";
            Object.assign(newSourceData, {
                name: meta.name,
                info: `Playlist by ${owner}`,
                coverUrl: meta.images?.length ? (meta.images[meta.images.length - 1] || meta.images[0]).url : null,
                isStatic: false,
                totalTracks: meta.totalLength
            });
        } else if (URI.isArtist(newUri)) {
            const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.queryArtistOverview, {
                uri: newUri, locale: "en", includePrerelease: false
            });
            const u = res.data.artistUnion;
            Object.assign(newSourceData, {
                name: u.profile.name,
                info: `Artist Page`,
                coverUrl: u.visuals.avatarImage?.sources?.[0]?.url || null,
                isStatic: true,
                totalTracks: 'N/A'
            });
        } else if (URI.isAlbum(newUri)) {
            const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.getAlbum, {
                uri: newUri, locale: "en", offset: 0, limit: 1
            });
            const u = res.data.albumUnion;
            Object.assign(newSourceData, {
                name: u.name,
                info: `Album by ${u.artists.items.map(a => a.profile.name).join(', ')}`,
                coverUrl: u.coverArt.sources?.[0]?.url || null,
                isStatic: true,
                totalTracks: u.tracksV2 ? u.tracksV2.totalCount : u.tracks.totalCount
            });
        } else if (isLikedSongsPage(newUri)) {
            let totalTracks: number | string = 'N/A';
            try {
                const likedSongs = await getLikedSongs();
                totalTracks = likedSongs.length;
            } catch(e) {}
            Object.assign(newSourceData, {
                name: "Liked Songs",
                info: "Your collection",
                coverUrl: "https://misc.scdn.co/liked-songs/liked-songs-64.png",
                isStatic: true,
                totalTracks: totalTracks
            });
        } else if (isLocalFilesPage(newUri)) {
            let totalTracks: number | string = 'N/A';
            try {
                const localTracks = await getLocalFilesTracks();
                totalTracks = localTracks.length;
            } catch(e) {}
            Object.assign(newSourceData, {
                name: "Local Files",
                info: "Your local files",
                coverUrl: LOCAL_FILES_COVER_URI,
                isStatic: true,
                totalTracks: totalTracks
            });
        }

        sourceDataCache.set(newUri, newSourceData);
        return newSourceData;
    };

    const renderAddedSourcesList = () => {
        addedSourcesList.innerHTML = '';

        const manualItems = Array.from(manuallyAddedUris);

        if (manualItems.length === 0) {
            addedSourcesList.style.display = 'none';
            return;
        }

        addedSourcesList.style.display = 'flex';
        manualItems.forEach(uri => {
            const data = sourceDataCache.get(uri);
            if (!data || !data.name) return;

            const itemDiv = document.createElement('div');
            itemDiv.className = 'library-item manual-item';

            const trackCountStr = data.totalTracks !== undefined && data.totalTracks !== '?' && data.totalTracks !== 'N/A' ? ` • ${data.totalTracks} tracks` : '';

            itemDiv.innerHTML = `
                <img src="${data.coverUrl || ''}" class="library-item-cover" onerror="this.style.display='none'">
                <div class="library-item-text">
                    <span class="library-item-title">${escapeHtml(data.name)}</span>
                    <span class="library-item-info">${escapeHtml(data.info || 'Added via link')}${trackCountStr}</span>
                </div>
                <button class="remove-manual-btn" title="Remove">
                    ${removeManualIconSvg}
                </button>
            `;

            itemDiv.querySelector<HTMLElement>('.remove-manual-btn').onclick = (e) => {
                e.stopPropagation();
                manuallyAddedUris.delete(uri);
                selectedSources.delete(uri);

                const libEl = modalContainer.querySelector<HTMLElement>(`[data-uri="${uri}"]`);
                if (libEl) libEl.classList.remove('selected');

                renderAddedSourcesList();
            };

            addedSourcesList.appendChild(itemDiv);
        });
    };

    const getNestedUris = (item) => {
        let uris = (item.type === 'folder') ? [] : [item.uri];
        if (item.children) {
            item.children.forEach(child => {
                uris = uris.concat(getNestedUris(child));
            });
        }
        return uris;
    };

    const toggleSelection = (item, element) => {
        if (!isMultiSelect) {
            if (item.type === 'folder') return;
            selectedSources.clear();
            manuallyAddedUris.clear();
            renderAddedSourcesList();
            modalContainer.querySelectorAll<HTMLElement>('.selected').forEach(el => el.classList.remove('selected'));
            selectedSources.add(item.uri);
            element.classList.add('selected');
            return;
        }

        const urisToToggle = getNestedUris(item);
        if (urisToToggle.length === 0) return;

        const shouldSelect = !element.classList.contains('selected');

        urisToToggle.forEach(u => {
            if (shouldSelect) {
                selectedSources.add(u);
            } else {
                selectedSources.delete(u);
                if (manuallyAddedUris.has(u)) {
                    manuallyAddedUris.delete(u);
                    renderAddedSourcesList();
                }
            }

            const elements = modalContainer.querySelectorAll<HTMLElement>(`[data-uri="${u}"]`);
            elements.forEach(el => el.classList.toggle('selected', shouldSelect));
        });

        if (item.type === 'folder') {
            element.classList.toggle('selected', shouldSelect);
        }
    };

    const renderTree = (items, container, filterText = '', limit = 0, append = false, contextType = 'root-playlists') => {
        if (!append) container.innerHTML = '';

        if (items.length === 0 && !append) {
             container.innerHTML = '<div style="text-align: center; color: #b3b3b3; font-size: 13px; padding: 10px;">No items found</div>';
             return;
        }

        let renderedCount = 0;

        const processList = (list, parentEl, currentContext) => {
            let displayItems = [...list];
            let currentSort = 'custom';

            if (currentContext === 'root-playlists') currentSort = localStorage.getItem('boxsmix-library-sort-global') || 'custom';
            else if (currentContext === 'folder') currentSort = localStorage.getItem('boxsmix-library-sort-folder') || 'custom';
            else if (currentContext === 'albums') currentSort = localStorage.getItem('boxsmix-library-sort-albums') || 'recent';
            else if (currentContext === 'artists') currentSort = localStorage.getItem('boxsmix-library-sort-artists') || 'custom';
            else if (currentContext === 'global-search') currentSort = 'custom';

            if (currentSort === 'alphabetical') displayItems.sort((a,b) => a.name.localeCompare(b.name));
            else if (currentSort === 'reverse-alphabetical') displayItems.sort((a,b) => b.name.localeCompare(a.name));
            else if (currentSort === 'folders-first') displayItems.sort((a,b) => (a.type === 'folder' && b.type !== 'folder' ? -1 : (a.type !== 'folder' && b.type === 'folder' ? 1 : 0)));
            else if (currentSort === 'playlists-first') displayItems.sort((a,b) => (a.type === 'folder' && b.type !== 'folder' ? 1 : (a.type !== 'folder' && b.type === 'folder' ? -1 : 0)));
            else if (currentSort === 'recently-added') displayItems.sort((a,b) => (b.addedAt || 0) - (a.addedAt || 0));

            if (currentSort === 'custom') {
                const pinned = displayItems.filter(i => i.isPinned);
                const unpinned = displayItems.filter(i => !i.isPinned);
                displayItems = [...pinned, ...unpinned];
            }

            for (const item of displayItems) {
                if (limit > 0 && renderedCount >= limit) break;

                const matchesFilter = !filterText || item.name.toLowerCase().includes(filterText.toLowerCase());

                if (item.type === 'folder') {
                    const hasMatchingChild = (node) => {
                        if (node.name.toLowerCase().includes(filterText.toLowerCase())) return true;
                        if (node.children) return node.children.some(hasMatchingChild);
                        return false;
                    };

                    if (filterText && !hasMatchingChild(item)) continue;

                    const folderDiv = document.createElement('div');
                    folderDiv.className = 'folder-container';

                    const header = document.createElement('div');
                    header.className = 'folder-header';
                    header.dataset.uri = item.uri;
                    if (selectedSources.has(item.uri)) header.classList.add('selected');

                    header.innerHTML = `
                        <button class="caret-btn">${caretIconSvg}</button>
                        ${folderIconSvg}
                        <div class="library-item-text">
                            <span class="library-item-title">${escapeHtml(item.name)}</span>
                            <span class="library-item-info">Folder</span>
                        </div>
                    `;

                    const childrenContainer = document.createElement('div');
                    childrenContainer.className = 'folder-children';

                    if (item.children && item.children.length > 0) {
                        const folderSortWrapper = document.createElement('div');
                        folderSortWrapper.className = 'list-sort-header folder-sort-header';
                        folderSortWrapper.style.cssText = 'display: flex; justify-content: space-between; align-items: center; padding: 6px 12px; margin-bottom: 4px; border-bottom: 1px solid #3e3e3e; background: rgba(0,0,0,0.15); border-radius: 4px;';
                        folderSortWrapper.innerHTML = `
                            <span style="font-size: 10px; color: #888; font-weight: bold; text-transform: uppercase;">Folder Content</span>
                            <div class="sp-custom-select-wrapper folder-sort-select-wrapper">
                                <button class="sp-custom-select-btn"><span>Custom Order</span><svg viewBox="0 0 16 16"><path d="M3 6l5 5.5L13 6z"></path></svg></button>
                                <div class="sp-custom-select-menu"></div>
                            </div>
                        `;
                        setupCustomDropdown(folderSortWrapper.querySelector('.folder-sort-select-wrapper'), [
                            { val: 'custom', text: 'Custom Order' },
                            { val: 'alphabetical', text: 'A-Z' },
                            { val: 'recently-added', text: 'Recently Added' }
                        ], 'boxsmix-library-sort-folder', 'custom', () => {
                            if (isDynamic) renderDynamicColumns(searchInput.value.trim());
                            else {
                                const libraryContainer = modalContainer.querySelector<HTMLElement>('#user-library-container');
                                renderTree(libraryData, libraryContainer, searchInput.value.trim(), 0, false, 'root-playlists');
                            }
                        });
                        childrenContainer.appendChild(folderSortWrapper);
                    }

                    const innerItemsContainer = document.createElement('div');
                    childrenContainer.appendChild(innerItemsContainer);

                    const caretBtn = header.querySelector<HTMLElement>('.caret-btn');
                    const caretIcon = caretBtn.querySelector<HTMLElement>('.caret-icon');

                    const toggleExpand = (e) => {
                        e.stopPropagation();
                        const isExpanded = childrenContainer.classList.contains('expanded');
                        if (isExpanded) {
                            childrenContainer.classList.remove('expanded');
                            caretIcon.classList.remove('rotated');
                            expandedFolders.delete(item.uri);
                        } else {
                            childrenContainer.classList.add('expanded');
                            caretIcon.classList.add('rotated');
                            expandedFolders.add(item.uri);
                            if (!innerItemsContainer.hasChildNodes()) {
                                processList(item.children, innerItemsContainer, 'folder');
                            }
                        }
                    };

                    caretBtn.addEventListener('click', toggleExpand);

                    header.addEventListener('click', (e) => {
                        if ((e.target as HTMLElement).closest<HTMLElement>('.caret-btn') || (e.target as HTMLElement).closest('select')) return;
                        toggleSelection(item, header);
                    });

                    if (filterText || expandedFolders.has(item.uri)) {
                        childrenContainer.classList.add('expanded');
                        caretIcon.classList.add('rotated');
                        expandedFolders.add(item.uri);
                        processList(item.children, innerItemsContainer, 'folder');
                    }

                    folderDiv.appendChild(header);
                    folderDiv.appendChild(childrenContainer);
                    parentEl.appendChild(folderDiv);
                } else {
                    if (!matchesFilter) continue;
                    renderedCount++;

                    const itemDiv = document.createElement('div');
                    itemDiv.className = 'library-item';
                    itemDiv.dataset.uri = item.uri;
                    if (selectedSources.has(item.uri)) itemDiv.classList.add('selected');

                    const trackCountStr = item.totalTracks !== undefined && item.totalTracks !== '?' && item.totalTracks !== 'N/A' ? ` • ${item.totalTracks} tracks` : '';

                    itemDiv.innerHTML = `
                        <img src="${item.coverUrl || FALLBACK_COVER_URI}" class="library-item-cover" onerror="this.src='${FALLBACK_COVER_URI}'">
                        <div class="library-item-text">
                            <span class="library-item-title">${escapeHtml(item.name)}</span>
                            <span class="library-item-info">${escapeHtml(item.info)}${trackCountStr}</span>
                        </div>
                    `;

                    itemDiv.addEventListener('click', () => {
                        toggleSelection(item, itemDiv);
                    });

                    parentEl.appendChild(itemDiv);
                }
            }
        };

        processList(items, container, contextType);
    };

    const renderDynamicColumns = (filterText) => {
        const colPlaylists = modalContainer.querySelector<HTMLElement>('#col-playlists');
        const colAlbums = modalContainer.querySelector<HTMLElement>('#col-albums');
        const colArtists = modalContainer.querySelector<HTMLElement>('#col-artists');

        if (colPlaylists) renderTree(playlistsData, colPlaylists, filterText, 0, false, 'root-playlists');
        if (colAlbums) renderTree(albumsData, colAlbums, filterText, 0, false, 'albums');
        if (colArtists) renderTree(artistsData, colArtists, filterText, 0, false, 'artists');

        if (filterText && (globalSearchResults.playlists.length > 0 || globalSearchResults.albums.length > 0 || globalSearchResults.artists.length > 0)) {
            const appendGlobal = (globalItems, container) => {
                if (globalItems.length === 0 || !container) return;
                const divider = document.createElement('div');
                divider.className = 'global-search-divider';
                divider.innerHTML = `<span>Global Search</span>`;
                container.appendChild(divider);
                renderTree(globalItems, container, '', 15, true, 'global-search');
            };

            appendGlobal(globalSearchResults.playlists, colPlaylists);
            appendGlobal(globalSearchResults.albums, colAlbums);
            appendGlobal(globalSearchResults.artists, colArtists);
        }
    };

    let searchDebounce;
    searchInput.addEventListener('input', () => {
        const text = searchInput.value.trim();
        clearButton.style.display = text.length > 0 ? 'block' : 'none';

        const looksLikeLink = text.includes('spotify.com') || text.includes('spotify:') || text.includes('http');

        if (looksLikeLink) {
            addButton.style.display = 'flex';
            clearButton.style.right = '45px';
            searchInput.style.paddingRight = '75px';
        } else {
            addButton.style.display = 'none';
            clearButton.style.right = '10px';
            searchInput.style.paddingRight = '35px';
        }

        if (isDynamic) {
            renderDynamicColumns(text);

            clearTimeout(searchDebounce);
            if (text.length > 1 && !looksLikeLink) {
                searchDebounce = setTimeout(async () => {
                    try {
                        const res = await Spicetify.GraphQL.Request(GraphQL.Definitions.searchDesktop, {
                            searchTerm: text,
                            offset: 0,
                            limit: 15,
                            numberOfTopResults: 5,
                            includeAudiobooks: false,
                            includePreReleases: false,
                            includeEpisodes: false
                        });

                        const searchData = res?.data?.searchV2;
                        if (isClosing || !overlay.isConnected || searchInput.value.trim() !== text) return;

                        if (searchData) {
                            globalSearchResults.playlists = (searchData.playlists?.items || [])
                                .map(i => i.data || i)
                                .filter(p => p && p.uri && p.name)
                                .map(p => {
                                    const ownerName = p.ownerV2?.data?.name || p.owner?.name || 'Spotify';
                                    const coverUrl = p.images?.items?.[0]?.sources?.[0]?.url || p.images?.[0]?.url || p.coverArt?.sources?.[0]?.url;
                                    return {
                                        uri: p.uri, name: p.name, info: `By ${ownerName}`,
                                        coverUrl: coverUrl, type: 'playlist', totalTracks: p.tracks?.totalCount ?? '?', isGlobal: true
                                    };
                                });

                            globalSearchResults.albums = (searchData.albumsV2?.items || searchData.albums?.items || [])
                                .map(i => {
                                    const rawAlbum = i.data || i;
                                    if (!rawAlbum) return null;

                                    let name = '';
                                    let uri = '';
                                    let artistNames = 'Unknown';
                                    let coverUrl = null;

                                    if (rawAlbum.__typename === "PreRelease" || rawAlbum.preReleaseContent) {
                                        const content = rawAlbum.preReleaseContent;
                                        name = content?.name;
                                        uri = content?.uri;
                                        artistNames = content?.artists?.items?.map(ar => {
                                            const artistData = ar.data || ar;
                                            return artistData.profile?.name || artistData.name;
                                        }).filter(Boolean).join(', ') || 'Unknown';
                                        coverUrl = content?.coverArt?.sources?.[0]?.url;
                                    } else {
                                        name = rawAlbum.name;
                                        uri = rawAlbum.uri;
                                        artistNames = rawAlbum.artists?.items?.map(ar => ar.profile?.name || ar.name).filter(Boolean).join(', ') || 'Unknown';
                                        coverUrl = rawAlbum.coverArt?.sources?.[0]?.url || rawAlbum.images?.[0]?.url;
                                    }

                                    if (!name || !uri) return null;

                                    return {
                                        uri: uri,
                                        name: name,
                                        info: `Album by ${artistNames}`,
                                        coverUrl: coverUrl,
                                        type: 'album',
                                        totalTracks: '?',
                                        isGlobal: true
                                    };
                                })
                                .filter(Boolean);

                            globalSearchResults.artists = (searchData.artists?.items || [])
                                .map(i => i.data || i)
                                .filter(a => a && a.uri && (a.profile?.name || a.name))
                                .map(a => {
                                    const name = a.profile?.name || a.name;
                                    const coverUrl = a.visuals?.avatarImage?.sources?.[0]?.url || a.images?.[0]?.url;
                                    return {
                                        uri: a.uri, name: name, info: 'Artist', coverUrl: coverUrl, type: 'artist', isGlobal: true
                                    };
                                });

                            renderDynamicColumns(text);
                        }
                    } catch (e) { console.error("Global search failed", e); }
                }, 600);
            } else {
                globalSearchResults = { playlists: [], albums: [], artists: [] };
                renderDynamicColumns(text);
            }
        } else {
            const libraryContainer = modalContainer.querySelector<HTMLElement>('#user-library-container');
            if (libraryContainer) renderTree(libraryData, libraryContainer, text, 0, false, 'root-playlists');
        }
    });

    clearButton.addEventListener('click', () => {
        searchInput.value = '';
        clearButton.style.display = 'none';
        addButton.style.display = 'none';
        clearButton.style.right = '10px';
        searchInput.style.paddingRight = '35px';
        if (isDynamic) {
            globalSearchResults = { playlists: [], albums: [], artists: [] };
            renderDynamicColumns('');
        } else {
            const libraryContainer = modalContainer.querySelector<HTMLElement>('#user-library-container');
            if (libraryContainer) renderTree(libraryData, libraryContainer, '', 0, false, 'root-playlists');
        }
        searchInput.focus();
    });

    addButton.addEventListener('click', async () => {
        let rawInput = searchInput.value.trim();
        if (!rawInput) return;

        const rawUrls = rawInput.split(',').map(u => u.trim()).filter(Boolean);
        const urls = isMultiSelect ? rawUrls : rawUrls.slice(0, 1);

        addButton.disabled = true;
        const originalText = addButton.innerHTML;
        addButton.innerHTML = '<div class="loader" style="width:14px;height:14px;border-width:2px;"></div>';

        let hasError = false;
        let addedCount = 0;
        let alreadySelectedCount = 0;

        for (let url of urls) {
            if (!url.startsWith('http') && !url.startsWith('spotify:') && url.includes('spotify.com')) {
                url = 'https://' + url;
            }

            try {
                const uriObj = Spicetify.URI.fromString(url);
                const uri = uriObj.toURI();

                if (uri.includes('start-group') || uri.includes(':folder:')) {
                    showNotification("Cannot add folders via link. Please select it from the library list below.", 'warning');
                    continue;
                }

                if (selectedSources.has(uri)) {
                    alreadySelectedCount++;
                    continue;
                }

                const data = await processUri(uri);

                if (!data || !data.name) {
                    throw new Error("Could not fetch valid source details.");
                }

                if (!isMultiSelect) {
                    selectedSources.clear();
                    manuallyAddedUris.clear();
                    modalContainer.querySelectorAll<HTMLElement>('.selected').forEach(el => el.classList.remove('selected'));
                }

                selectedSources.add(uri);
                manuallyAddedUris.add(uri);
                addedCount++;

                const libEl = modalContainer.querySelector<HTMLElement>(`[data-uri="${uri}"]`);
                if (libEl) libEl.classList.add('selected');

            } catch (e) {
                 hasError = true;
            }
        }

        if (alreadySelectedCount > 0 && addedCount === 0 && !hasError) {
             showNotification("Source(s) already selected.", 'warning');
        }

        if (addedCount > 0 || alreadySelectedCount > 0) {
            if (addedCount > 0) renderAddedSourcesList();
            searchInput.value = '';
            addButton.style.display = 'none';
            clearButton.style.display = 'none';
            clearButton.style.right = '10px';
            searchInput.style.paddingRight = '35px';
            if (isDynamic) renderDynamicColumns('');
            else {
                const libraryContainer = modalContainer.querySelector<HTMLElement>('#user-library-container');
                if (libraryContainer) renderTree(libraryData, libraryContainer, '', 0, false, 'root-playlists');
            }
        }

        if (hasError) {
            showNotification("One or more invalid links or fetch failed.", true);
        }

        addButton.disabled = false;
        addButton.innerHTML = originalText;
    });

    const onChangeSourceKeyDown = (e) => {
        if (e.key === "Escape") {
            const openMenus = modalContainer.querySelectorAll<HTMLElement>('.sp-custom-select-menu.visible');
            if (openMenus.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                openMenus.forEach(m => m.classList.remove('visible'));
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            closeModal(false);
        }
    };
    document.addEventListener("keydown", onChangeSourceKeyDown, true);

    overlay._cleanup = () => {
        abortController.abort();
        clearTimeout(searchDebounce);
        document.removeEventListener("keydown", onChangeSourceKeyDown, true);
    };

    const closeModal = (isConfirmed = false) => {
        if (isClosing) return;
        isClosing = true;
        overlay._cleanup?.();
        overlay.style.pointerEvents = "none";
        overlay.style.opacity = "0";
        setTimeout(() => {
            overlay.remove();
            if (!isConfirmed && onCancel) onCancel();
        }, 200);
    };

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            e.preventDefault();
            e.stopPropagation();
        }
    });

    modalContainer.querySelector<HTMLButtonElement>('#cancel-change-source').addEventListener('click', () => closeModal(false));

    modalContainer.querySelector<HTMLButtonElement>('#confirm-change-source').addEventListener('click', async (e) => {
        const confirmButton = (e.currentTarget as HTMLButtonElement);
        let url = searchInput.value.trim();

        if (url && (url.includes('spotify.com') || url.startsWith('spotify:'))) {
            if (!url.startsWith('http') && !url.startsWith('spotify:') && url.includes('spotify.com')) {
                url = 'https://' + url;
            }
            try {
                const uriObj = Spicetify.URI.fromString(url);
                const parsedUri = uriObj.toURI();
                if (!isMultiSelect) {
                    selectedSources.clear();
                }
                selectedSources.add(parsedUri);
            } catch (err) {}
        }

        if (selectedSources.size === 0) {
            showNotification("Please select an item or paste a link.", true);
            return;
        }

        confirmButton.disabled = true;
        confirmButton.textContent = 'Verifying...';

        try {
            const sourcesData = await Promise.all(Array.from(selectedSources).map(uri => processUri(uri)));
            if (typeof validateSelection === 'function') {
                await validateSelection(sourcesData);
            }
            onSourceChanged(sourcesData);
            closeModal(true);
        } catch (error) {
            showNotification(error.message || "Error processing selections.", true);
            console.error("Error parsing source URL(s):", error);
        } finally {
            confirmButton.disabled = false;
            confirmButton.textContent = 'Confirm';
        }
    });

    try {
        libraryData = await libraryItemsPromise;
        if (isClosing || !overlay.isConnected) return;
        if (libraryData) {
            if (isDynamic) {
                playlistsData = libraryData.filter(item => item.type === 'playlist' || item.type === 'folder');
                albumsData = libraryData.filter(item => item.type === 'album');

                getAllFollowedArtists().then(artists => {
                    if (isClosing || !overlay.isConnected) return;
                    artistsData = (artists || []).map(a => ({
                        uri: a.uri,
                        name: a.name,
                        info: 'Artist',
                        type: 'artist',
                        coverUrl: a.coverUrl
                    }));
                    renderDynamicColumns(searchInput.value.trim());
                }).catch(() => {});

                renderDynamicColumns(searchInput.value.trim());
            } else {
                const libraryContainer = modalContainer.querySelector<HTMLElement>('#user-library-container');
                if (libraryContainer) renderTree(libraryData, libraryContainer, searchInput.value.trim(), 0, false, 'root-playlists');
            }
        } else {
            if (isDynamic) {
                modalContainer.querySelectorAll<HTMLElement>('.dynamic-col-content').forEach(c => c.innerHTML = '<div style="text-align: center; color: #f15e6c; font-size: 14px; padding: 20px 0;">Error loading library.</div>');
            } else {
                const libraryContainer = modalContainer.querySelector<HTMLElement>('#user-library-container');
                if (libraryContainer) libraryContainer.innerHTML = '<div style="text-align: center; color: #f15e6c; font-size: 14px; padding: 20px 0;">Error loading library.</div>';
            }
        }
    } catch (error) {
        if (isClosing || !overlay.isConnected) return;
        console.error("Failed to load library for modal:", error);
        if (isDynamic) {
            modalContainer.querySelectorAll<HTMLElement>('.dynamic-col-content').forEach(c => c.innerHTML = '<div style="text-align: center; color: #f15e6c; font-size: 14px; padding: 20px 0;">Error loading library.</div>');
        } else {
            const libraryContainer = modalContainer.querySelector<HTMLElement>('#user-library-container');
            if (libraryContainer) libraryContainer.innerHTML = '<div style="text-align: center; color: #f15e6c; font-size: 14px; padding: 20px 0;">Error loading library.</div>';
        }
    }
  }

  return showChangeSourceModal;
}
