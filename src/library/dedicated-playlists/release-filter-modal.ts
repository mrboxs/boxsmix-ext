import { clearIconSVG, infoIconSvg, resetIconSvg } from '../icons.ts'
import { createOverlay, requiredElement } from './dialog-dom.ts'
import type { DedicatedUi } from './dependencies.ts'
import type { DedicatedSettings, ReleaseVersionValue } from './settings.ts'

export function showFollowedReleasesFilterModal(
	{ preferences, save: saveSettings }: DedicatedSettings,
	{ createKeywordTag, setupKeywordInput }: DedicatedUi
) {
	const abortController = new AbortController()
	const tempConfig = structuredClone(preferences.followedReleasesConfig)
	const tempKeywords = new Set<string>(tempConfig.keywords)

	const overlay = createOverlay('followed-releases-filter-overlay')
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7); z-index: 2010;
        display: flex; justify-content: center; align-items: center;
        backdrop-filter: blur(5px);
        -webkit-backdrop-filter: blur(5px);
        opacity: 0;
        transition: opacity 0.2s ease;
    `

	const modalContainer = document.createElement('div')
	modalContainer.className = 'boxsmix-fr-filter-modal boxsmix-font-scope'
	modalContainer.style.cssText = `
        box-sizing: border-box !important;
        width: min(435px, 92vw) !important;
        max-width: 435px !important;
        min-width: min(320px, 92vw) !important;
        min-height: 0 !important;
        max-height: 85vh !important;
        flex-shrink: 0 !important;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border-radius: 20px;
        border: 2px solid #282828;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        box-shadow: 0 16px 48px rgba(0,0,0,0.5);
    `

	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

	shadowRoot.innerHTML = `
        <style>
            :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
            *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
            .sp-fr-header { padding: 24px 24px 10px; border-bottom: 1px solid #282828; flex-shrink: 0; }
            .sp-fr-title { margin: 0; font-size: 22px; font-weight: 700; color: white; }
            .modal-body { padding: 20px 24px; overflow-y: auto; overflow-x: hidden; flex: 1; min-height: 0; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
            .modal-body::-webkit-scrollbar { width: 8px; }
            .modal-body::-webkit-scrollbar-track { background: transparent; }
            .modal-body::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .filter-mode-radio-group { display: flex; align-items: center; gap: 16px; margin: 0; }
            .radio-button-container { display: flex; align-items: center; gap: 8px; cursor: pointer; }
            .radio-button { width: 16px; height: 16px; border: 2px solid #b3b3b3; border-radius: 50%; display: flex; padding: 2px; }
            .radio-button input { display: none; }
            .radio-button-inner { width: 8px; height: 8px; background-color: #1DB954; border-radius: 50%; display: none; }
            .radio-button input:checked + .radio-button-inner { display: block; }
            .radio-label { color: #b3b3b3; font-size: 13px; }
            .keyword-input-container { position: relative; display: flex; flex-direction: column; background: #282828; border-radius: 6px; min-height: 96px; max-height: 150px; width: 100%; margin-top: 10px; }
            .keyword-tags-container { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px; overflow-y: auto; flex-grow: 1; scrollbar-width: thin; scrollbar-color: #ffffff40 transparent; }
            .keyword-input-wrapper { position: relative; padding: 3px; border-top: 1px solid #444; background: #313131; border-bottom-left-radius: 6px; border-bottom-right-radius: 6px; display: flex; align-items: center; }
            .keyword-input { background: none; border: none; color: white; padding: 4px; width: 100%; height: 24px; margin: 0; flex: 1; min-width: 0; outline: none; }
            .keyword-actions-container { display: flex; margin-left: auto; flex-shrink: 0; }
            .keyword-action-button { background-color: transparent; border: none; color: white; padding: 2px 7px; border-radius: 12px; font-size: 12px; cursor: pointer; transition: background-color 0.2s ease; height: 24px; }
            .keyword-action-button:hover { background-color: #484848; }
            .keyword-action-button svg { width: 14px; height: 14px; fill: #fff; display: block; margin: 0 auto; }
            .keyword-tag { display: inline-flex; align-items: center; background: #383838; border-radius: 12px; padding: 2px 8px; color: white; font-size: 12px; white-space: nowrap; flex-shrink: 0; height: 24px; }
            .keyword-tag-remove { margin-left: 4px; cursor: pointer; color: #ccc; font-size: 14px; }
            .switch { position: relative; display: inline-block; width: 36px; height: 20px; flex-shrink: 0; }
            .switch input { opacity: 0; width: 0; height: 0; }
            .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
            .sliderx:before { position: absolute; content: ""; height: 14px; width: 14px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
            input:checked + .sliderx { background-color: #1DB954; }
            input:checked + .sliderx:before { transform: translateX(16px); }
            .sp-segmented-control { display: grid; grid-template-columns: 55px 1.2fr 1fr; border: 1px solid #454545; border-radius: 4px; padding: 0; width: 100%; box-sizing: border-box; overflow: hidden; }
            .sp-segment-btn { background: #282828; border: none; border-left: 1px solid #454545; color: #b3b3b3; padding: 4px 2px; font-size: 11px; font-weight: 500; cursor: pointer; border-radius: 0; transition: background-color 0.2s, color 0.2s; display: flex; align-items: center; justify-content: center; height: 24px; text-transform: uppercase; }
            .sp-segment-btn:first-child { border-left: none; }
            .sp-segment-btn:hover { color: white; background-color: #333; }
            .sp-segment-btn.active { background-color: #555; color: white; font-weight: 700; }
            .sp-segment-btn.active[data-value="require"], .sp-segment-btn.active[data-value="exclude"] { background-color: #1ED760; color: black; }
            .setting-row { display: flex; align-items: center; justify-content: space-between; padding: 5px 0; }
            .tooltip-container { position: relative; display: inline-flex; vertical-align: middle; margin-left: 6px; cursor: help; }
            .custom-tooltip { visibility: hidden; position: absolute; z-index: 2008; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 13px; max-width: min(260px, 75vw); width: max-content; bottom: 100%; left: 50%; transform: translateX(-50%); margin-bottom: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.4); line-height: 1.4; font-weight: normal; opacity: 0; transition: opacity 0.2s, visibility 0.2s; text-align: left; }
            .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: 50%; transform: translateX(-50%); border-width: 6px; border-style: solid; border-color: #373737 transparent transparent transparent; }
            .tooltip-container:hover .custom-tooltip { visibility: visible; opacity: 1; }
            #frCancelBtn { padding: 8px 16px; border-radius: 20px; font-weight: bold; font-size: 13px; cursor: pointer; border: none; background-color: #333; color: white; transition: background-color 0.2s; }
            #frCancelBtn:hover { background-color: #444; }
            #frSaveBtn { padding: 8px 16px; border-radius: 20px; font-weight: bold; font-size: 13px; cursor: pointer; border: none; background-color: #1ED760; color: black; transition: background-color 0.2s, transform 0.1s; }
            #frSaveBtn:hover { background-color: #3BE377; }
            #frSaveBtn:active { transform: scale(0.96); }
        </style>
        <div class="sp-fr-header">
            <h1 class="sp-fr-title">Release Filters</h1>
        </div>
        <div class="modal-body">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px; flex-wrap: wrap; gap: 8px;">
                <div class="filter-mode-radio-group">
                    <div style="color: #fff; font-size: 13px; font-weight: 500;">Mode:</div>
                    <label class="radio-button-container"><span class="radio-button"><input type="radio" name="frFilterMode" value="exclude" ${tempConfig.filterMode === 'exclude' ? 'checked' : ''}><span class="radio-button-inner"></span></span><span class="radio-label">Exclude</span></label>
                    <label class="radio-button-container"><span class="radio-button"><input type="radio" name="frFilterMode" value="keep" ${tempConfig.filterMode === 'keep' ? 'checked' : ''}><span class="radio-button-inner"></span></span><span class="radio-label">Keep</span></label>
                </div>
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span style="color: #fff; font-size: 13px; font-weight: 500;">Match Whole Word:</span>
                    <label class="switch"><input type="checkbox" id="frMatchWholeWordToggle" ${tempConfig.matchWholeWord ? 'checked' : ''}><span class="sliderx"></span></label>
                </div>
            </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="color: #b3b3b3; font-size: 13px;">Applies to:</span>
                <div style="display: flex; align-items: center; gap: 10px;">
                    <span style="color: #b3b3b3; font-size: 13px;">Title</span>
                    <label class="switch"><input type="checkbox" id="frTitleToggle" ${tempConfig.filterTitle ? 'checked' : ''}><span class="sliderx"></span></label>
                    <span style="color: #b3b3b3; font-size: 13px; margin-left: 4px;">Album</span>
                    <label class="switch"><input type="checkbox" id="frAlbumToggle" ${tempConfig.filterAlbum ? 'checked' : ''}><span class="sliderx"></span></label>
                </div>
            </div>

            <div class="keyword-input-container" id="frKeywordContainer">
                <div class="keyword-tags-container"></div>
                <div class="keyword-input-wrapper">
                    <input type="text" class="keyword-input" placeholder="Type keyword and press Enter...">
                    <div class="keyword-actions-container">
                        <button class="keyword-action-button keyword-remove-all-button" title="Clear Keywords">${clearIconSVG}</button>
                    </div>
                </div>
            </div>

            <div style="height: 1px; background: #282828; width: 100%; margin: 20px 0;"></div>

            <div class="track-versions-wrapper">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
                    <div style="color: white; font-weight: bold; font-size: 15px; display: flex; align-items: center;">
                        Track Versions
                        <span class="tooltip-container">
                            ${infoIconSvg.replace('margin-bottom: 4px;', 'margin-bottom: 0px;')}
                            <span class="custom-tooltip">Identifies versions based on track and album titles.<br><br>Selecting multiple ONLYs keeps tracks that match ANY of them (e.g., Live OR Remix).</span>
                        </span>
                    </div>
                    <button id="frResetVersionsBtn" title="Reset Versions" style="background: transparent; border: none; color: #b3b3b3; cursor: pointer; display: flex; padding: 4px; border-radius: 50%;">
                        ${resetIconSvg}
                    </button>
                </div>

                <div class="setting-row">
                    <span style="color: #c1c1c1; font-size: 13px;">Live</span>
                    <div class="sp-segmented-control" id="fr-live-control" style="width: 180px;">
                        <button class="sp-segment-btn ${tempConfig.versions.live === 'all' ? 'active' : ''}" data-value="all">Any</button>
                        <button class="sp-segment-btn ${tempConfig.versions.live === 'exclude' ? 'active' : ''}" data-value="exclude">Exclude</button>
                        <button class="sp-segment-btn ${tempConfig.versions.live === 'require' ? 'active' : ''}" data-value="require">Only</button>
                    </div>
                </div>
                <div class="setting-row">
                    <span style="color: #c1c1c1; font-size: 13px;">Remix</span>
                    <div class="sp-segmented-control" id="fr-remix-control" style="width: 180px;">
                        <button class="sp-segment-btn ${tempConfig.versions.remix === 'all' ? 'active' : ''}" data-value="all">Any</button>
                        <button class="sp-segment-btn ${tempConfig.versions.remix === 'exclude' ? 'active' : ''}" data-value="exclude">Exclude</button>
                        <button class="sp-segment-btn ${tempConfig.versions.remix === 'require' ? 'active' : ''}" data-value="require">Only</button>
                    </div>
                </div>
                <div class="setting-row">
                    <span style="color: #c1c1c1; font-size: 13px;">Acoustic</span>
                    <div class="sp-segmented-control" id="fr-acoustic-control" style="width: 180px;">
                        <button class="sp-segment-btn ${tempConfig.versions.acoustic === 'all' ? 'active' : ''}" data-value="all">Any</button>
                        <button class="sp-segment-btn ${tempConfig.versions.acoustic === 'exclude' ? 'active' : ''}" data-value="exclude">Exclude</button>
                        <button class="sp-segment-btn ${tempConfig.versions.acoustic === 'require' ? 'active' : ''}" data-value="require">Only</button>
                    </div>
                </div>
                <div class="setting-row">
                    <span style="color: #c1c1c1; font-size: 13px;">Instrumental</span>
                    <div class="sp-segmented-control" id="fr-instrumental-control" style="width: 180px;">
                        <button class="sp-segment-btn ${tempConfig.versions.instrumental === 'all' ? 'active' : ''}" data-value="all">Any</button>
                        <button class="sp-segment-btn ${tempConfig.versions.instrumental === 'exclude' ? 'active' : ''}" data-value="exclude">Exclude</button>
                        <button class="sp-segment-btn ${tempConfig.versions.instrumental === 'require' ? 'active' : ''}" data-value="require">Only</button>
                    </div>
                </div>
            </div>
        </div>
        <div style="padding: 16px 24px; border-top: 1px solid #282828; display: flex; justify-content: flex-end; gap: 10px; flex-shrink: 0; flex-wrap: wrap;">
            <button id="frCancelBtn">Cancel</button>
            <button id="frSaveBtn">Save</button>
        </div>
    `

	document.body.appendChild(overlay)
	overlay.appendChild(modalContainer)

	requestAnimationFrame(() => {
		overlay.style.opacity = '1'
	})

	overlay.addEventListener('click', (e) => {
		if (e.target === overlay) closeModal()
	})

	const container = requiredElement<HTMLElement>(
		shadowRoot,
		'#frKeywordContainer'
	)
	tempKeywords.forEach((keyword) =>
		createKeywordTag(keyword, container, tempKeywords)
	)
	setupKeywordInput(
		container,
		tempKeywords,
		() => undefined,
		abortController.signal
	)

	shadowRoot
		.querySelectorAll<HTMLInputElement>('input[name="frFilterMode"]')
		.forEach((radio) => {
			radio.addEventListener('change', () => {
				tempConfig.filterMode = radio.value === 'keep' ? 'keep' : 'exclude'
			})
		})

	requiredElement<HTMLInputElement>(
		shadowRoot,
		'#frMatchWholeWordToggle'
	).addEventListener('change', (e) => {
		tempConfig.matchWholeWord = (e.target as HTMLInputElement).checked
	})
	requiredElement<HTMLInputElement>(
		shadowRoot,
		'#frTitleToggle'
	).addEventListener('change', (e) => {
		tempConfig.filterTitle = (e.target as HTMLInputElement).checked
	})
	requiredElement<HTMLInputElement>(
		shadowRoot,
		'#frAlbumToggle'
	).addEventListener('change', (e) => {
		tempConfig.filterAlbum = (e.target as HTMLInputElement).checked
	})

	const setSegmented = (
		id: string,
		callback: (value: ReleaseVersionValue) => void
	) => {
		const control = shadowRoot.querySelector<HTMLElement>(`#${id}`)
		if (!control) return
		control.querySelectorAll<HTMLElement>('.sp-segment-btn').forEach((btn) => {
			btn.addEventListener('click', () => {
				control
					.querySelectorAll<HTMLElement>('.sp-segment-btn')
					.forEach((b) => b.classList.remove('active'))
				btn.classList.add('active')
				const value = btn.dataset.value
				if (value === 'all' || value === 'exclude' || value === 'require') {
					callback(value)
				}
			})
		})
	}

	setSegmented('fr-live-control', (val) => (tempConfig.versions.live = val))
	setSegmented('fr-remix-control', (val) => (tempConfig.versions.remix = val))
	setSegmented(
		'fr-acoustic-control',
		(val) => (tempConfig.versions.acoustic = val)
	)
	setSegmented(
		'fr-instrumental-control',
		(val) => (tempConfig.versions.instrumental = val)
	)

	const resetVersionsBtn = shadowRoot.querySelector<HTMLButtonElement>(
		'#frResetVersionsBtn'
	)
	if (resetVersionsBtn) {
		resetVersionsBtn.addEventListener('click', (e) => {
			e.preventDefault()
			;(['live', 'remix', 'acoustic', 'instrumental'] as const).forEach(
				(key) => {
					tempConfig.versions[key] = 'all'
					const control = shadowRoot.querySelector<HTMLElement>(
						`#fr-${key}-control`
					)
					if (control) {
						control
							.querySelectorAll<HTMLElement>('.sp-segment-btn')
							.forEach((b) => b.classList.remove('active'))
						control.querySelector('[data-value="all"]')?.classList.add('active')
					}
				}
			)
		})
	}

	let isClosing = false
	overlay._cleanup = () => {
		abortController.abort()
	}

	const closeModal = () => {
		if (isClosing) return
		isClosing = true
		abortController.abort()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}

	document.addEventListener(
		'keydown',
		(e) => {
			if (e.key === 'Escape') {
				e.preventDefault()
				e.stopPropagation()
				closeModal()
			}
		},
		{ capture: true, signal: abortController.signal }
	)

	requiredElement<HTMLButtonElement>(shadowRoot, '#frSaveBtn').addEventListener(
		'click',
		() => {
			preferences.followedReleasesConfig = {
				...tempConfig,
				keywords: Array.from(tempKeywords),
			}
			saveSettings()
			closeModal()
		}
	)

	requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#frCancelBtn'
	).addEventListener('click', closeModal)
}
