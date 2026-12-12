import { isRecord } from '../../spotify/storage.ts'
import { caretIconSvg } from '../icons.ts'
import type { Notify } from '../playlist-actions/types.ts'
import type {
	PlaylistSource,
	PlaylistSourcePickerOptions,
	ShowChangeSourceModal,
} from '../playlist-sources.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'
import { firstNonempty } from '../track-format.ts'
import { createPlaylistPickerSources } from './spotify-sources.ts'
import type {
	PlaylistPickerSourceGroups,
	PlaylistPickerSourceDependencies,
} from './spotify-sources.ts'

type PlaylistPickerDependencies = PlaylistPickerSourceDependencies & {
	FALLBACK_COVER_URI: string
	addLinkIconSvg: string
	escapeHtml: (value: unknown, fallback?: string) => string
	folderIconSvg: string
	getAllFollowedArtists: () => Promise<
		ReadonlyArray<Pick<PlaylistSource, 'uri' | 'name' | 'coverUrl'>>
	>
	localStorage: Pick<SettingsStorage, 'getItem' | 'setItem'>
	removeManualIconSvg: string
	showNotification: Notify
}

type SortSettings = {
	key: string
	defaultValue: string
	options: ReadonlyArray<{ val: string; text: string }>
}

const sortSettings = {
	'root-playlists': {
		key: 'boxsmix-library-sort-global',
		defaultValue: 'custom',
		options: [
			{ val: 'recently-added', text: 'Recently Added' },
			{ val: 'custom', text: 'Custom Order' },
			{ val: 'alphabetical', text: 'A-Z' },
			{ val: 'folders-first', text: 'Folders First' },
			{ val: 'playlists-first', text: 'Playlists First' },
		],
	},
	folder: {
		key: 'boxsmix-library-sort-folder',
		defaultValue: 'custom',
		options: [
			{ val: 'custom', text: 'Custom Order' },
			{ val: 'alphabetical', text: 'A-Z' },
			{ val: 'recently-added', text: 'Recently Added' },
		],
	},
	albums: {
		key: 'boxsmix-library-sort-albums',
		defaultValue: 'recent',
		options: [
			{ val: 'recent', text: 'Recent' },
			{ val: 'alphabetical', text: 'A-Z' },
		],
	},
	artists: {
		key: 'boxsmix-library-sort-artists',
		defaultValue: 'custom',
		options: [
			{ val: 'custom', text: 'Custom Order' },
			{ val: 'alphabetical', text: 'A-Z' },
			{ val: 'reverse-alphabetical', text: 'Z-A' },
		],
	},
} satisfies Record<string, SortSettings>
type SortContext = keyof typeof sortSettings | 'global-search'

const pickerId = 'boxsmix-change-source-modal'
const activePickers = new WeakMap<HTMLElement, () => void>()

function requireControl<Control extends Element>(
	root: ParentNode,
	selector: string
) {
	const control = root.querySelector<Control>(selector)
	if (!control) throw new Error(`Missing source picker control ${selector}`)
	return control
}

export function createPlaylistSourcePicker(
	dependencies: PlaylistPickerDependencies
): ShowChangeSourceModal {
	const {
		uri: URI,
		FALLBACK_COVER_URI,
		addLinkIconSvg,
		escapeHtml,
		folderIconSvg,
		getAllFollowedArtists,
		localStorage,
		removeManualIconSvg,
		showNotification,
	} = dependencies
	const { readSource, searchSources } =
		createPlaylistPickerSources(dependencies)

	const parseUri = (input: string) => {
		const link =
			!input.startsWith('http') &&
			!input.startsWith('spotify:') &&
			input.includes('spotify.com')
				? `https://${input}`
				: input
		return URI.fromString(link)?.toURI()
	}

	const readSort = (settings: SortSettings) => {
		const saved = localStorage.getItem(settings.key)
		return (
			settings.options.find(({ val }) => val === saved)?.val ??
			settings.defaultValue
		)
	}

	async function showChangeSourceModal(
		title: string,
		libraryItemsPromise: Promise<Array<PlaylistSource>>,
		onSourceChanged: (sources: Array<PlaylistSource>) => void,
		{
			isMultiSelect = true,
			descriptionText = 'Search for source, paste a link, or select from your library.',
			onCancel = null,
			isDynamic = false,
			validateSelection = null,
		}: PlaylistSourcePickerOptions = {}
	) {
		const abortController = new AbortController()
		const { signal } = abortController
		const overlay = document.createElement('div')
		overlay.id = pickerId
		overlay.className = 'boxsmix-font-scope'
		overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        z-index: 2003; display: flex; justify-content: center; align-items: center;
        opacity: 0; transition: opacity 0.2s ease;
    `

		const modalContainer = document.createElement('div')
		modalContainer.className =
			'boxsmix-change-source-modal boxsmix-modal-container boxsmix-font-scope'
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
    `

		const shadowRoot = modalContainer.attachShadow({ mode: 'open' })
		const isModalActive = () => !signal.aborted && overlay.isConnected

		const selectedSources = new Set<string>()
		let libraryData: Array<PlaylistSource> = []
		const libraryGroups: PlaylistPickerSourceGroups = {
			playlists: [],
			albums: [],
			artists: [],
		}
		let globalSearchResults: PlaylistPickerSourceGroups | null = null
		const sourceDataCache = new Map<string, PlaylistSource>()
		const manuallyAddedUris = new Set<string>()
		const expandedFolders = new Set<string>()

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

            ${
							isDynamic
								? `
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
            `
								: `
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
            `
						}
        </div>
        <div class="sp-cs-footer">
            <button id="cancel-change-source">Cancel</button>
            <button id="confirm-change-source">Confirm</button>
        </div>
    `

		const searchInput = requireControl<HTMLInputElement>(
			shadowRoot,
			'#source-url-input'
		)
		const pickerBody = requireControl<HTMLElement>(shadowRoot, '.sp-cs-body')
		const clearButton = requireControl<HTMLButtonElement>(
			shadowRoot,
			'#source-clear-btn'
		)
		const addButton = requireControl<HTMLButtonElement>(
			shadowRoot,
			'#source-add-btn'
		)
		const cancelButton = requireControl<HTMLButtonElement>(
			shadowRoot,
			'#cancel-change-source'
		)
		const confirmButton = requireControl<HTMLButtonElement>(
			shadowRoot,
			'#confirm-change-source'
		)
		const addedSourcesList = requireControl<HTMLElement>(
			shadowRoot,
			'#added-sources-list'
		)
		const libraryContainer = shadowRoot.querySelector<HTMLElement>(
			'#user-library-container'
		)
		const dynamicColumns = [
			{
				group: 'playlists',
				context: 'root-playlists',
				container: shadowRoot.querySelector<HTMLElement>('#col-playlists'),
			},
			{
				group: 'albums',
				context: 'albums',
				container: shadowRoot.querySelector<HTMLElement>('#col-albums'),
			},
			{
				group: 'artists',
				context: 'artists',
				container: shadowRoot.querySelector<HTMLElement>('#col-artists'),
			},
		] as const

		const setupCustomDropdown = (
			wrapper: Element | null,
			settings: SortSettings,
			onChange: () => void
		) => {
			if (!wrapper) return
			const btn = requireControl<HTMLButtonElement>(
				wrapper,
				'.sp-custom-select-btn'
			)
			const menu = requireControl<HTMLElement>(
				wrapper,
				'.sp-custom-select-menu'
			)
			const btnText = requireControl<HTMLElement>(btn, 'span')

			const updateUI = (value: string) => {
				btnText.textContent =
					settings.options.find(({ val }) => val === value)?.text ?? ''
				menu.innerHTML = settings.options
					.map(
						({ val, text }) =>
							`<button class="sp-custom-select-option ${val === value ? 'selected' : ''}" data-val="${val}">${text}</button>`
					)
					.join('')

				for (const option of menu.querySelectorAll<HTMLButtonElement>(
					'.sp-custom-select-option'
				)) {
					option.addEventListener('click', (event) => {
						event.stopPropagation()
						const selectedValue = option.dataset.val
						if (!selectedValue) return
						localStorage.setItem(settings.key, selectedValue)
						updateUI(selectedValue)
						menu.classList.remove('visible')
						onChange()
					})
				}
			}
			updateUI(readSort(settings))

			btn.addEventListener('click', (event) => {
				event.stopPropagation()
				for (const other of shadowRoot.querySelectorAll(
					'.sp-custom-select-menu.visible'
				)) {
					if (other !== menu) other.classList.remove('visible')
				}
				menu.classList.toggle('visible')
			})
		}

		const processUri = async (uri: string): Promise<PlaylistSource> => {
			const cached = sourceDataCache.get(uri)
			if (cached) return cached

			if (uri.includes('start-group') || uri.includes(':folder:')) {
				const findFolder = (
					items: ReadonlyArray<PlaylistSource>
				): PlaylistSource | undefined => {
					for (const item of items) {
						if (item.uri === uri) return item
						if (item.children) {
							const found = findFolder(item.children)
							if (found) return found
						}
					}
				}

				const folder = findFolder(libraryData)
				const data: PlaylistSource = {
					uri,
					name: folder ? folder.name : 'Folder',
					info: 'Folder',
					coverUrl: null,
					isStatic: true,
					type: 'folder',
					totalTracks: 'N/A',
				}
				sourceDataCache.set(uri, data)
				return data
			}

			const normalizedUri = parseUri(uri)
			if (!normalizedUri) throw new Error('Invalid Spotify link.')
			const data = await readSource(normalizedUri)
			sourceDataCache.set(normalizedUri, data)
			return data
		}

		const trackCountLabel = (totalTracks: PlaylistSource['totalTracks']) => {
			if (
				totalTracks === undefined ||
				totalTracks === null ||
				totalTracks === '?' ||
				totalTracks === 'N/A'
			) {
				return ''
			}
			return ` • ${escapeHtml(totalTracks)} tracks`
		}

		const renderAddedSourcesList = () => {
			addedSourcesList.innerHTML = ''

			const manualItems = Array.from(manuallyAddedUris)

			if (manualItems.length === 0) {
				addedSourcesList.style.display = 'none'
				return
			}

			addedSourcesList.style.display = 'flex'
			manualItems.forEach((uri) => {
				const data = sourceDataCache.get(uri)
				if (!data?.name) return

				const itemDiv = document.createElement('div')
				itemDiv.className = 'library-item manual-item'

				itemDiv.innerHTML = `
                <img src="${escapeHtml(data.coverUrl, '')}" class="library-item-cover" onerror="this.style.display='none'">
                <div class="library-item-text">
                    <span class="library-item-title">${escapeHtml(data.name)}</span>
                    <span class="library-item-info">${escapeHtml(data.info, 'Added via link')}${trackCountLabel(data.totalTracks)}</span>
                </div>
                <button class="remove-manual-btn" title="Remove">
                    ${removeManualIconSvg}
                </button>
            `

				const removeButton = requireControl<HTMLButtonElement>(
					itemDiv,
					'.remove-manual-btn'
				)
				removeButton.addEventListener('click', (event) => {
					event.stopPropagation()
					if (pickerBody.inert) return
					manuallyAddedUris.delete(uri)
					selectedSources.delete(uri)

					const rows = shadowRoot.querySelectorAll(
						`[data-uri="${CSS.escape(uri)}"]`
					)
					rows.forEach((row) => row.classList.remove('selected'))

					renderAddedSourcesList()
				})

				addedSourcesList.appendChild(itemDiv)
			})
		}

		const clearSelection = () => {
			selectedSources.clear()
			manuallyAddedUris.clear()
			renderAddedSourcesList()
			shadowRoot
				.querySelectorAll('.library-item.selected, .folder-header.selected')
				.forEach((element) => element.classList.remove('selected'))
		}

		const getNestedUris = (item: PlaylistSource): Array<string> => {
			const childUris = item.children?.flatMap(getNestedUris) ?? []
			return item.type === 'folder' ? childUris : [item.uri, ...childUris]
		}

		const toggleSelection = (item: PlaylistSource, element: HTMLElement) => {
			if (pickerBody.inert) return
			if (!isMultiSelect) {
				if (item.type === 'folder') return
				clearSelection()
				selectedSources.add(item.uri)
				element.classList.add('selected')
				return
			}

			const urisToToggle = getNestedUris(item)
			if (urisToToggle.length === 0) return

			const shouldSelect = !element.classList.contains('selected')

			urisToToggle.forEach((u) => {
				if (shouldSelect) {
					selectedSources.add(u)
				} else {
					selectedSources.delete(u)
					if (manuallyAddedUris.delete(u)) {
						renderAddedSourcesList()
					}
				}

				const elements = shadowRoot.querySelectorAll(
					`[data-uri="${CSS.escape(u)}"]`
				)
				elements.forEach((el) => el.classList.toggle('selected', shouldSelect))
			})

			if (item.type === 'folder') {
				element.classList.toggle('selected', shouldSelect)
			}
		}

		const renderTree = (
			items: ReadonlyArray<PlaylistSource>,
			container: HTMLElement,
			filterText: string,
			context: SortContext
		) => {
			const append = context === 'global-search'
			if (!append) container.innerHTML = ''

			if (items.length === 0 && !append) {
				container.innerHTML =
					'<div style="text-align: center; color: #b3b3b3; font-size: 13px; padding: 10px;">No items found</div>'
				return
			}

			let renderedCount = 0
			const filter = filterText.toLowerCase()
			const matchesFilter = (item: PlaylistSource) =>
				(item.name ?? '').toLowerCase().includes(filter)
			const hasMatchingChild = (item: PlaylistSource): boolean =>
				matchesFilter(item) || (item.children?.some(hasMatchingChild) ?? false)

			const processList = (
				list: ReadonlyArray<PlaylistSource>,
				parentEl: HTMLElement,
				currentContext: SortContext
			) => {
				let displayItems = [...list]
				const currentSort =
					currentContext === 'global-search'
						? 'custom'
						: readSort(sortSettings[currentContext])

				if (currentSort === 'alphabetical') {
					displayItems.sort((a, b) =>
						(a.name ?? '').localeCompare(b.name ?? '')
					)
				} else if (currentSort === 'reverse-alphabetical') {
					displayItems.sort((a, b) =>
						(b.name ?? '').localeCompare(a.name ?? '')
					)
				} else if (currentSort === 'folders-first') {
					displayItems.sort(
						(a, b) => Number(b.type === 'folder') - Number(a.type === 'folder')
					)
				} else if (currentSort === 'playlists-first') {
					displayItems.sort(
						(a, b) => Number(a.type === 'folder') - Number(b.type === 'folder')
					)
				} else if (currentSort === 'recently-added') {
					displayItems.sort(
						(a, b) =>
							(firstNonempty(b.addedAt) ?? 0) - (firstNonempty(a.addedAt) ?? 0)
					)
				} else if (currentSort === 'custom') {
					const pinned = displayItems.filter((i) => i.isPinned)
					const unpinned = displayItems.filter((i) => !i.isPinned)
					displayItems = [...pinned, ...unpinned]
				}

				for (const item of displayItems) {
					if (append && renderedCount >= 15) break

					if (item.type === 'folder') {
						if (filter && !hasMatchingChild(item)) continue
						const children = item.children ?? []

						const folderDiv = document.createElement('div')
						folderDiv.className = 'folder-container'

						const header = document.createElement('div')
						header.className = 'folder-header'
						header.dataset.uri = item.uri
						if (selectedSources.has(item.uri)) header.classList.add('selected')

						header.innerHTML = `
                        <button class="caret-btn">${caretIconSvg}</button>
                        ${folderIconSvg}
                        <div class="library-item-text">
                            <span class="library-item-title">${escapeHtml(item.name)}</span>
                            <span class="library-item-info">Folder</span>
                        </div>
                    `

						const childrenContainer = document.createElement('div')
						childrenContainer.className = 'folder-children'

						if (children.length > 0) {
							const folderSortWrapper = document.createElement('div')
							folderSortWrapper.className =
								'list-sort-header folder-sort-header'
							folderSortWrapper.style.cssText =
								'display: flex; justify-content: space-between; align-items: center; padding: 6px 12px; margin-bottom: 4px; border-bottom: 1px solid #3e3e3e; background: rgba(0,0,0,0.15); border-radius: 4px;'
							folderSortWrapper.innerHTML = `
                            <span style="font-size: 10px; color: #888; font-weight: bold; text-transform: uppercase;">Folder Content</span>
                            <div class="sp-custom-select-wrapper folder-sort-select-wrapper">
                                <button class="sp-custom-select-btn"><span>Custom Order</span><svg viewBox="0 0 16 16"><path d="M3 6l5 5.5L13 6z"></path></svg></button>
                                <div class="sp-custom-select-menu"></div>
                            </div>
                        `
							setupCustomDropdown(
								folderSortWrapper.querySelector('.folder-sort-select-wrapper'),
								sortSettings.folder,
								renderLibrary
							)
							childrenContainer.appendChild(folderSortWrapper)
						}

						const innerItemsContainer = document.createElement('div')
						childrenContainer.appendChild(innerItemsContainer)

						const caretBtn = requireControl<HTMLButtonElement>(
							header,
							'.caret-btn'
						)
						const caretIcon = requireControl<Element>(caretBtn, '.caret-icon')

						caretBtn.addEventListener('click', (event) => {
							event.stopPropagation()
							const isExpanded =
								childrenContainer.classList.contains('expanded')
							if (isExpanded) {
								childrenContainer.classList.remove('expanded')
								caretIcon.classList.remove('rotated')
								expandedFolders.delete(item.uri)
							} else {
								childrenContainer.classList.add('expanded')
								caretIcon.classList.add('rotated')
								expandedFolders.add(item.uri)
								if (!innerItemsContainer.hasChildNodes()) {
									processList(children, innerItemsContainer, 'folder')
								}
							}
						})

						header.addEventListener('click', () =>
							toggleSelection(item, header)
						)

						if (filterText || expandedFolders.has(item.uri)) {
							childrenContainer.classList.add('expanded')
							caretIcon.classList.add('rotated')
							expandedFolders.add(item.uri)
							processList(children, innerItemsContainer, 'folder')
						}

						folderDiv.appendChild(header)
						folderDiv.appendChild(childrenContainer)
						parentEl.appendChild(folderDiv)
					} else {
						if (!matchesFilter(item)) continue
						renderedCount++

						const itemDiv = document.createElement('div')
						itemDiv.className = 'library-item'
						itemDiv.dataset.uri = item.uri
						if (selectedSources.has(item.uri)) itemDiv.classList.add('selected')

						itemDiv.innerHTML = `
                        <img src="${escapeHtml(item.coverUrl, FALLBACK_COVER_URI)}" class="library-item-cover" onerror="this.src='${FALLBACK_COVER_URI}'">
                        <div class="library-item-text">
                            <span class="library-item-title">${escapeHtml(item.name)}</span>
                            <span class="library-item-info">${escapeHtml(item.info)}${trackCountLabel(item.totalTracks)}</span>
                        </div>
                    `

						itemDiv.addEventListener('click', () => {
							toggleSelection(item, itemDiv)
						})

						parentEl.appendChild(itemDiv)
					}
				}
			}

			processList(items, container, context)
		}

		const renderLibrary = (filterText = searchInput.value.trim()) => {
			if (!isModalActive()) return

			if (!isDynamic) {
				if (libraryContainer) {
					renderTree(
						libraryData,
						libraryContainer,
						filterText,
						'root-playlists'
					)
				}
				return
			}

			for (const { group, context, container } of dynamicColumns) {
				if (!container) continue
				renderTree(libraryGroups[group], container, filterText, context)
				const globalItems = globalSearchResults?.[group]
				if (!filterText || !globalItems?.length) continue
				const divider = document.createElement('div')
				divider.className = 'global-search-divider'
				divider.innerHTML = '<span>Global Search</span>'
				container.appendChild(divider)
				renderTree(globalItems, container, '', 'global-search')
			}
		}

		setupCustomDropdown(
			shadowRoot.querySelector('#global-sort-select'),
			sortSettings['root-playlists'],
			renderLibrary
		)
		setupCustomDropdown(
			shadowRoot.querySelector('#dyn-playlists-sort'),
			sortSettings['root-playlists'],
			renderLibrary
		)
		setupCustomDropdown(
			shadowRoot.querySelector('#dyn-albums-sort'),
			sortSettings.albums,
			renderLibrary
		)
		setupCustomDropdown(
			shadowRoot.querySelector('#dyn-artists-sort'),
			sortSettings.artists,
			renderLibrary
		)

		let searchDebounce: number | undefined
		let searchRevision = 0

		const searchGlobally = async (text: string, revision: number) => {
			try {
				const results = await searchSources(text)
				if (
					!isModalActive() ||
					searchRevision !== revision ||
					searchInput.value.trim() !== text
				) {
					return
				}
				globalSearchResults = results
				renderLibrary(text)
			} catch (error) {
				if (isModalActive() && searchRevision === revision) {
					console.error('Global search failed', error)
				}
			}
		}

		const updateSearch = () => {
			const text = searchInput.value.trim()
			const looksLikeLink =
				text.includes('spotify.com') ||
				text.includes('spotify:') ||
				text.includes('http')
			clearButton.style.display = text.length > 0 ? 'block' : 'none'
			addButton.style.display = looksLikeLink ? 'flex' : 'none'
			clearButton.style.right = looksLikeLink ? '45px' : '10px'
			searchInput.style.paddingRight = looksLikeLink ? '75px' : '35px'

			window.clearTimeout(searchDebounce)
			const revision = ++searchRevision
			globalSearchResults = null
			renderLibrary(text)

			if (isDynamic && text.length > 1 && !looksLikeLink) {
				searchDebounce = window.setTimeout(() => {
					void searchGlobally(text, revision)
				}, 600)
			}
		}

		const clearSearch = () => {
			searchInput.value = ''
			updateSearch()
		}

		const reportSelectionError = (error: unknown) => {
			if (!isModalActive()) return
			const message =
				isRecord(error) && typeof error.message === 'string'
					? error.message
					: undefined
			showNotification(
				firstNonempty(message) ?? 'Error processing selections.',
				true
			)
			console.error('Error parsing source URL(s):', error)
		}

		const addManualSources = async () => {
			const rawInput = searchInput.value.trim()
			if (!rawInput || addButton.disabled) return
			const revision = searchRevision
			const rawUrls = rawInput
				.split(',')
				.map((url) => url.trim())
				.filter(Boolean)
			const urls = isMultiSelect ? rawUrls : rawUrls.slice(0, 1)
			const originalText = addButton.innerHTML
			addButton.disabled = true
			confirmButton.disabled = true
			addButton.innerHTML =
				'<div class="loader" style="width:14px;height:14px;border-width:2px;"></div>'

			let hasError = false
			let addedCount = 0
			let alreadySelectedCount = 0

			try {
				for (const url of urls) {
					try {
						const uri = parseUri(url)
						if (!uri) throw new Error('Invalid Spotify link.')

						if (uri.includes('start-group') || uri.includes(':folder:')) {
							showNotification(
								'Cannot add folders via link. Please select it from the library list below.',
								'warning'
							)
							continue
						}

						if (selectedSources.has(uri)) {
							alreadySelectedCount++
							continue
						}

						const data = await processUri(uri)
						if (!isModalActive()) return
						if (!data.name) {
							throw new Error('Could not fetch valid source details.')
						}

						if (!isMultiSelect) clearSelection()
						selectedSources.add(uri)
						manuallyAddedUris.add(uri)
						addedCount++
					} catch {
						if (!isModalActive()) return
						hasError = true
					}
				}

				if (alreadySelectedCount > 0 && addedCount === 0 && !hasError) {
					showNotification('Source(s) already selected.', 'warning')
				}

				if (addedCount > 0) renderAddedSourcesList()
				if (
					(addedCount > 0 || alreadySelectedCount > 0) &&
					searchRevision === revision
				) {
					clearSearch()
				} else if (addedCount > 0) {
					renderLibrary()
				}

				if (hasError) {
					showNotification('One or more invalid links or fetch failed.', true)
				}
			} finally {
				addButton.disabled = false
				confirmButton.disabled = false
				addButton.innerHTML = originalText
			}
		}

		let didConfirm = false
		const closeModal = () => {
			if (signal.aborted) return
			abortController.abort()
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			window.setTimeout(() => {
				overlay.remove()
				if (!didConfirm) onCancel?.()
			}, 200)
		}

		const confirmSelection = async () => {
			if (confirmButton.disabled) return
			const pendingSelection = new Set(selectedSources)
			const url = searchInput.value.trim()
			if (url.includes('spotify.com') || url.startsWith('spotify:')) {
				try {
					const uri = parseUri(url)
					if (uri) {
						if (!isMultiSelect) pendingSelection.clear()
						pendingSelection.add(uri)
					}
				} catch {}
			}

			if (pendingSelection.size === 0) {
				showNotification('Please select an item or paste a link.', true)
				return
			}

			confirmButton.disabled = true
			addButton.disabled = true
			pickerBody.inert = true
			confirmButton.textContent = 'Verifying...'

			try {
				const sourcesData = await Promise.all(
					[...pendingSelection].map(processUri)
				)
				if (!isModalActive()) return
				await validateSelection?.(sourcesData)
				if (!isModalActive()) return
				onSourceChanged(sourcesData)
				didConfirm = true
				closeModal()
			} catch (error) {
				reportSelectionError(error)
			} finally {
				confirmButton.disabled = false
				addButton.disabled = false
				pickerBody.inert = false
				confirmButton.textContent = 'Confirm'
			}
		}

		searchInput.addEventListener('input', updateSearch, { signal })
		clearButton.addEventListener(
			'click',
			() => {
				clearSearch()
				searchInput.focus()
			},
			{ signal }
		)
		addButton.addEventListener(
			'click',
			() => {
				void addManualSources().catch(reportSelectionError)
			},
			{ signal }
		)
		cancelButton.addEventListener('click', () => closeModal(), { signal })
		confirmButton.addEventListener(
			'click',
			() => {
				void confirmSelection().catch(reportSelectionError)
			},
			{ signal }
		)

		document.addEventListener(
			'keydown',
			(event) => {
				if (event.key !== 'Escape') return
				const openMenus = shadowRoot.querySelectorAll(
					'.sp-custom-select-menu.visible'
				)
				event.preventDefault()
				event.stopPropagation()
				if (openMenus.length > 0) {
					openMenus.forEach((menu) => menu.classList.remove('visible'))
					return
				}
				closeModal()
			},
			{ capture: true, signal }
		)

		document.addEventListener(
			'click',
			(event) => {
				const path = event.composedPath()
				for (const menu of shadowRoot.querySelectorAll(
					'.sp-custom-select-menu.visible'
				)) {
					const button = menu.previousElementSibling
					if (!path.includes(menu) && (!button || !path.includes(button))) {
						menu.classList.remove('visible')
					}
				}
			},
			{ signal }
		)

		overlay.addEventListener(
			'click',
			(event) => {
				if (event.target === overlay) {
					event.preventDefault()
					event.stopPropagation()
				}
			},
			{ signal }
		)

		const existing = document.getElementById(pickerId)
		if (existing) {
			activePickers.get(existing)?.()
			existing.remove()
		}
		activePickers.set(overlay, closeModal)
		overlay.appendChild(modalContainer)
		document.body.appendChild(overlay)
		const frame = requestAnimationFrame(() => {
			overlay.style.opacity = '1'
		})
		signal.addEventListener(
			'abort',
			() => {
				window.clearTimeout(searchDebounce)
				cancelAnimationFrame(frame)
			},
			{ once: true }
		)

		try {
			const items = await libraryItemsPromise
			if (!isModalActive()) return
			libraryData = items
			if (isDynamic) {
				libraryGroups.playlists = items.filter(
					(item) => item.type === 'playlist' || item.type === 'folder'
				)
				libraryGroups.albums = items.filter((item) => item.type === 'album')
				void getAllFollowedArtists()
					.then((artists) => {
						if (!isModalActive()) return
						libraryGroups.artists = artists.map((artist) => ({
							uri: artist.uri,
							name: artist.name,
							info: 'Artist',
							type: 'artist',
							coverUrl: artist.coverUrl,
						}))
						renderLibrary()
					})
					.catch(() => undefined)
			}
			renderLibrary()
		} catch (error) {
			if (!isModalActive()) return
			console.error('Failed to load library for modal:', error)
			const containers = isDynamic
				? dynamicColumns.map(({ container }) => container)
				: [libraryContainer]
			for (const container of containers) {
				if (container) {
					container.innerHTML =
						'<div style="text-align: center; color: #f15e6c; font-size: 14px; padding: 20px 0;">Error loading library.</div>'
				}
			}
		}
	}

	return showChangeSourceModal
}
