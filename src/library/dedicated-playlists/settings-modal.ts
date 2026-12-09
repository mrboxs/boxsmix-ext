import { createOverlay, requiredElement } from './dialog-dom.ts'
import type { DedicatedPlaylistDependencies } from './dependencies.ts'
import { closeModalIcon20Svg, infoIconSvg } from '../icons.ts'
import { showArtistFilterModal } from './artist-filter-modal.ts'
import { showFollowedReleasesFilterModal } from './release-filter-modal.ts'
import type { DedicatedSettings } from './settings.ts'

export function showDedicatedSettingsModal(
	settings: DedicatedSettings,
	deps: Pick<DedicatedPlaylistDependencies, 'ui' | 'tracks'>
) {
	const { preferences, save: saveSettings } = settings
	const overlay = createOverlay('boxsmix-dedicated-settings-overlay')
	overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7);
        backdrop-filter: blur(5px);
        -webkit-backdrop-filter: blur(5px);
        z-index: 2004;
        display: flex; justify-content: center; align-items: center;
        opacity: 0;
        transition: opacity 0.2s ease;
    `

	const modalContainer = document.createElement('div')
	modalContainer.className =
		'boxsmix-dedicated-settings-modal boxsmix-settings boxsmix-font-scope'
	modalContainer.style.cssText = `
        box-sizing: border-box !important;
        width: min(550px, 92vw) !important;
        max-width: 550px !important;
        min-width: min(340px, 92vw) !important;
        max-height: 90vh !important;
        min-height: 0 !important;
        flex-shrink: 0 !important;
        border-radius: 30px;
        overflow: hidden;
        border: 2px solid #282828;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        display: flex;\x20
        flex-direction: column;
        z-index: 2005;
        box-shadow: 0 10px 50px rgba(0,0,0,0.7);
    `

	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

	shadowRoot.innerHTML = `
    <style>
      :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
      *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
      .sp-ds-header { padding: 29px 32px 19px 32px !important; flex-shrink: 0; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #282828; }
      .sp-ds-title { margin: 0; }
      .sp-ds-close-btn { background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; transition: color 0.2s ease; display: flex; align-items: center; }
      .sp-ds-close-btn:hover { color: #ffffff; }
      .sp-ds-body { overflow-y: auto !important; overflow-x: hidden !important; padding: 16px 45px 40px 45px; flex-grow: 1; min-height: 0; scrollbar-width: thin; scrollbar-color: #333333 #181818; }
      .sp-ds-body::-webkit-scrollbar { width: 8px; }
      .sp-ds-body::-webkit-scrollbar-track { background: #282828; border-radius: 4px; }
      .sp-ds-body::-webkit-scrollbar-thumb { background-color: #5a5a5a; border-radius: 4px; }
      .sp-ds-body::-webkit-scrollbar-thumb:hover { background-color: #7a7a7a; }
      .col { padding: 0; }
      .setting-row::after { content: ""; display: table; clear: both; }
      .setting-row { padding: 5px 0; align-items: center; }
      .setting-row .col.description { float: left; padding-right: 10px; width: auto; color: #c1c1c1; margin: 0; }
      .setting-row .col.action { display: flex; float: right; align-items: center; justify-content: flex-end; text-align: right; gap: 8px; position: relative; }
      select { padding: 2px 8px; border-radius: 15px; border: 1px solid #434343; background: #282828; color: white; cursor: pointer; font-size: 13px; max-width: 130px; height: auto; outline: none; field-sizing: content; }
      .switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
      .switch input { opacity: 0; width: 0; height: 0; }
      .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
      .sliderx:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
      input:checked + .sliderx { background-color: #1DB954; }
      input:checked + .sliderx:before { transform: translateX(16px); }
      .tooltip-container { position: relative; display: inline-block; vertical-align: middle; margin-left: 4px; }
      .custom-tooltip { visibility: hidden; pointer-events: none; position: absolute; z-index: 50; background-color: #373737; color: white; padding: 8px 12px; border-radius: 6px; font-size: 13px; max-width: min(260px, 75vw); width: max-content; bottom: 100%; left: 50%; transform: translateX(calc(-50% + var(--tt-shift, 0px))); margin-bottom: 6px; box-shadow: 0 4px 14px rgba(0,0,0,0.45); line-height: 1.4; word-wrap: break-word; text-align: left; }
      .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: calc(50% - var(--tt-shift, 0px)); margin-left: -5px; border-width: 5px; border-style: solid; border-color: #373737 transparent transparent transparent; }
      .custom-tooltip.wide { max-width: min(340px, 80vw); }
      .custom-tooltip strong { color: #1ED760; font-weight: 700; }
      .custom-tooltip.flip-bottom { bottom: auto; top: 100%; margin-bottom: 0; margin-top: 6px; }
      .custom-tooltip.flip-bottom::after { top: auto; bottom: 100%; border-color: transparent transparent #373737 transparent; }
      .tooltip-container:hover .custom-tooltip { visibility: visible; }
      .category-header { font-size: 13px; font-weight: 700; color: rgb(255 255 255 / 50%); text-transform: uppercase; letter-spacing: 1px; padding-bottom: 8px; border-bottom: 1px solid rgb(255 255 255 / 8%); margin-top: 10px; margin-bottom: 5px; }
      .category-header:first-child { margin-top: 8px; }
    </style>
    <div class="sp-ds-header">
        <h1 class="sp-ds-title"><span style='font-size: 26px; font-weight: 700; color: white;'>Dedicated Settings</span></h1>
        <button class="sp-ds-close-btn" id="closeDedicatedSettingsModal" aria-label="Close">
          ${closeModalIcon20Svg}
        </button>
    </div>
    <div class="sp-ds-body">
        <div style="display: flex; flex-direction: column; gap: 8px;">

            <div class="category-header">General</div>
            <div class="setting-row" id="setDedicatedCoversSettingRow">
                <label class="col description">Set Custom Playlist Covers</label>
                <div class="col action">
                    <label class="switch">
                        <input type="checkbox" id="setDedicatedCoversToggle" ${preferences.setDedicatedPlaylistCovers ? 'checked' : ''}>
                        <span class="sliderx"></span>
                    </label>
                </div>
            </div>

            <div class="category-header">New Releases</div>
            <div class="setting-row" id="newReleasesLimitSetting">
                <label class="col description">
                    New Releases Time Window
                    <span class="tooltip-container">
                        ${infoIconSvg}
                        <span class="custom-tooltip">Set the lookback period for New Releases playlists. 'Release Week' options are anchored to the music industry's Friday release schedule, while 'Days' are a rolling window.</span>
                    </span>
                </label>
                <div class="col action">
                    <select id="newReleasesLimitSelect" style="max-width: 180px;">
                        <option value="release-1">This Release Week</option>
                        <option value="release-2">Last 2 Release Weeks</option>
                        <option value="release-3">Last 3 Release Weeks</option>
                        <option value="release-5">Last 5 Release Weeks</option>
                        <option value="release-9">Last 9 Release Weeks</option>
                        <option disabled>──────────</option>
                        <option value="1">Last 24 Hours</option>
                        <option value="2">Last 2 Days</option>
                        <option value="3">Last 3 Days</option>
                        <option value="4">Last 4 Days</option>
                        <option value="7">Last 7 Days</option>
                        <option value="10">Last 10 Days</option>
                        <option value="15">Last 15 Days</option>
                        <option value="30">Last 30 Days</option>
                        <option value="60">Last 60 Days</option>
                        <option value="90">Last 90 Days</option>
                        <option value="150">Last 150 Days</option>
                    </select>
                </div>
            </div>

            <div class="setting-row" id="followedReleasesDateModeSetting">
                <label class="col description">
                    Release Date Mode
                    <span class="tooltip-container">
                        ${infoIconSvg}
                        <span class="custom-tooltip wide">Choose how track release dates are checked:<br><br>• <strong>Standard (Fast)</strong>: Uses Spotify's album release date.<br>• <strong>True Date (Filter &amp; Sort)</strong>: Checks original debut dates and excludes older reissues or singles outside your window.<br>• <strong>True Date (Sort Only)</strong>: Keeps all tracks and moves older debuts lower.</span>
                    </span>
                </label>
                <div class="col action">
                    <select id="followedReleasesDateModeSelect" style="max-width: 190px;">
                        <option value="standard">Standard (Fast)</option>
                        <option value="trueFilterSort">True Date (Filter &amp; Sort)</option>
                        <option value="trueSortOnly">True Date (Sort Only)</option>
                    </select>
                </div>
            </div>

            <div class="setting-row" id="followedReleasesLimitSetting">
                <label class="col description">
                    Followed Artist Tracks Per Album
                    <span class="tooltip-container">
                        ${infoIconSvg}
                        <span class="custom-tooltip">Limit the number of tracks added from each album in the "Followed Artist (Full)" playlist.</span>
                    </span>
                </label>
                <div class="col action">
                    <select id="followedReleasesLimitSelect" style="max-width: 120px;">
                        <option value="1">1 Track</option>
                        <option value="2">2 Tracks</option>
                        <option value="3">3 Tracks</option>
                        <option value="5">5 Tracks</option>
                        <option value="all">All Tracks</option>
                    </select>
                </div>
            </div>
            <div class="setting-row" id="followedReleasesFilterSetting">
                <label class="col description">
                    Keywords & Track Versions
                    <span class="tooltip-container">
                        ${infoIconSvg}
                        <span class="custom-tooltip">Filter out specific terms, remixes, live performances, and acoustic versions from your followed releases.</span>
                    </span>
                </label>
                <div class="col action">
                    <button id="configFollowedReleasesFilterBtn" class="main-buttons-button main-button-secondary" style="padding: 4px 12px; border-radius: 20px; border: 1px solid #666; cursor: pointer; color: white; font-weight: 500; font-size: 12px; background-color: transparent; transition: background-color 0.2s;">Configure</button>
                </div>
            </div>
            <div class="setting-row" id="followedReleasesArtistFilterSetting">
                <label class="col description">
                    Exclude / Include Artists
                    <span class="tooltip-container">
                        ${infoIconSvg}
                        <span class="custom-tooltip">Selectively exclude or include specific artists from the 'Followed Artist (Full)' playlist.</span>
                    </span>
                </label>
                <div class="col action">
                    <button id="configArtistFilterBtn" class="main-buttons-button main-button-secondary" style="padding: 4px 12px; border-radius: 20px; border: 1px solid #666; cursor: pointer; color: white; font-weight: 500; font-size: 12px; background-color: transparent; transition: background-color 0.2s;">Configure</button>
                </div>
            </div>
            <div class="category-header">Discovery</div>
            <div class="setting-row" id="discoveryPlaylistSizeSetting">
                <label class="col description">Discovery Playlist Size</label>
                <div class="col action">
                    <select id="discoveryPlaylistSizeSelect" style="width: 70px;">
                        <option value="30">30</option>
                        <option value="50">50</option>
                        <option value="75">75</option>
                        <option value="100">100</option>
                    </select>
                </div>
            </div>

            <div class="setting-row" id="discoveryStrictAlbumExclusionSetting">
                <label class="col description">
                    Strict Album Exclusion (Discovery)
                    <span class="tooltip-container">
                        ${infoIconSvg}
                        <span class="custom-tooltip">If enabled, Discovery playlists completely exclude an album if you have liked even a single track from it.</span>
                    </span>
                </label>
                <div class="col action">
                    <label class="switch">
                        <input type="checkbox" id="discoveryStrictAlbumExclusionToggle" ${preferences.discoveryStrictAlbumExclusion ? 'checked' : ''}>
                        <span class="sliderx"></span>
                    </label>
                </div>
            </div>

            <div class="category-header">My Top Tracks</div>
            <div class="setting-row" id="topTracksLimitSetting">
                <label class="col description">Top Tracks Playlist Max Size</label>
                <div class="col action">
                    <select id="topTracksLimitSelect" style="width: 70px;">
                        <option value="50">50</option>
                        <option value="100">100</option>
                        <option value="150">150</option>
                        <option value="200">200</option>
                        <option value="250">250</option>
                        <option value="500">500</option>
                        <option value="1000">1000</option>
                        <option value="2000">2000</option>
                        <option value="10000">Max</option>
                    </select>
                </div>
            </div>

        </div>
    </div>
    `

	document.body.appendChild(overlay)
	overlay.appendChild(modalContainer)

	requestAnimationFrame(() => {
		overlay.style.opacity = '1'
	})

	let isClosing = false
	const onDsKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			if (
				document.getElementById('followed-releases-filter-overlay') ||
				document.getElementById('artist-filter-overlay') ||
				document.getElementById('boxsmix-confirmation-overlay')
			) {
				return
			}
			e.preventDefault()
			e.stopPropagation()
			closeModal()
		}
	}
	document.addEventListener('keydown', onDsKeyDown, true)
	overlay._cleanup = () => {
		document.removeEventListener('keydown', onDsKeyDown, true)
	}

	const closeModal = () => {
		if (isClosing) return
		isClosing = true
		overlay._cleanup?.()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}

	overlay.addEventListener('click', (e) => {
		if (e.target === overlay) closeModal()
	})
	requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#closeDedicatedSettingsModal'
	).addEventListener('click', closeModal)

	const dsScrollBody = shadowRoot.querySelector<HTMLElement>('.sp-ds-body')
	shadowRoot
		.querySelectorAll<HTMLElement>('.tooltip-container')
		.forEach((container) => {
			container.addEventListener('mouseenter', () => {
				const tooltip = container.querySelector<HTMLElement>('.custom-tooltip')
				if (!tooltip || !dsScrollBody) return
				tooltip.classList.remove('flip-bottom')
				tooltip.style.setProperty('--tt-shift', '0px')
				const tRect = tooltip.getBoundingClientRect()
				const cRect = dsScrollBody.getBoundingClientRect()
				if (tRect.top < cRect.top + 6) {
					tooltip.classList.add('flip-bottom')
				}
				let shift = 0
				if (tRect.left < cRect.left + 8) {
					shift = Math.ceil(cRect.left + 8 - tRect.left)
				} else if (tRect.right > cRect.right - 8) {
					shift = -Math.ceil(tRect.right - (cRect.right - 8))
				}
				const maxShift = Math.max(0, Math.floor(tRect.width / 2 - 14))
				shift = Math.max(-maxShift, Math.min(maxShift, shift))
				if (shift !== 0) tooltip.style.setProperty('--tt-shift', `${shift}px`)
			})
			container.addEventListener('mouseleave', () => {
				const tooltip = container.querySelector<HTMLElement>('.custom-tooltip')
				if (!tooltip) return
				tooltip.classList.remove('flip-bottom')
				tooltip.style.setProperty('--tt-shift', '0px')
			})
		})

	const configFollowedReleasesFilterBtn =
		shadowRoot.querySelector<HTMLButtonElement>(
			'#configFollowedReleasesFilterBtn'
		)
	if (configFollowedReleasesFilterBtn) {
		configFollowedReleasesFilterBtn.addEventListener(
			'mouseenter',
			() =>
				(configFollowedReleasesFilterBtn.style.backgroundColor =
					'rgba(255, 255, 255, 0.1)')
		)
		configFollowedReleasesFilterBtn.addEventListener(
			'mouseleave',
			() =>
				(configFollowedReleasesFilterBtn.style.backgroundColor = 'transparent')
		)
		configFollowedReleasesFilterBtn.addEventListener('click', () => {
			showFollowedReleasesFilterModal(settings, deps.ui)
		})
	}

	const configArtistFilterBtn = shadowRoot.querySelector<HTMLButtonElement>(
		'#configArtistFilterBtn'
	)
	if (configArtistFilterBtn) {
		configArtistFilterBtn.addEventListener(
			'mouseenter',
			() =>
				(configArtistFilterBtn.style.backgroundColor =
					'rgba(255, 255, 255, 0.1)')
		)
		configArtistFilterBtn.addEventListener(
			'mouseleave',
			() => (configArtistFilterBtn.style.backgroundColor = 'transparent')
		)
		configArtistFilterBtn.addEventListener('click', () => {
			showArtistFilterModal(settings, deps)
		})
	}

	const setDedicatedCoversToggle = requiredElement<HTMLInputElement>(
		shadowRoot,
		'#setDedicatedCoversToggle'
	)
	const topTracksLimitSelect = requiredElement<HTMLSelectElement>(
		shadowRoot,
		'#topTracksLimitSelect'
	)
	const discoveryPlaylistSizeSelect = requiredElement<HTMLSelectElement>(
		shadowRoot,
		'#discoveryPlaylistSizeSelect'
	)
	const discoveryStrictAlbumExclusionToggle = requiredElement<HTMLInputElement>(
		shadowRoot,
		'#discoveryStrictAlbumExclusionToggle'
	)
	const newReleasesLimitSelect = requiredElement<HTMLSelectElement>(
		shadowRoot,
		'#newReleasesLimitSelect'
	)
	const followedReleasesDateModeSelect = requiredElement<HTMLSelectElement>(
		shadowRoot,
		'#followedReleasesDateModeSelect'
	)
	const followedReleasesLimitSelect = requiredElement<HTMLSelectElement>(
		shadowRoot,
		'#followedReleasesLimitSelect'
	)

	setDedicatedCoversToggle.addEventListener('change', () => {
		preferences.setDedicatedPlaylistCovers = setDedicatedCoversToggle.checked
		saveSettings()
	})

	topTracksLimitSelect.value = String(preferences.topTracksLimit)
	topTracksLimitSelect.addEventListener('change', () => {
		preferences.topTracksLimit = parseInt(topTracksLimitSelect.value, 10)
		saveSettings()
	})

	discoveryPlaylistSizeSelect.value = String(preferences.discoveryPlaylistSize)
	discoveryPlaylistSizeSelect.addEventListener('change', () => {
		preferences.discoveryPlaylistSize = parseInt(
			discoveryPlaylistSizeSelect.value,
			10
		)
		saveSettings()
	})

	discoveryStrictAlbumExclusionToggle.addEventListener('change', () => {
		preferences.discoveryStrictAlbumExclusion =
			discoveryStrictAlbumExclusionToggle.checked
		saveSettings()
	})

	newReleasesLimitSelect.value = String(preferences.newReleasesDaysLimit)
	newReleasesLimitSelect.addEventListener('change', () => {
		const val = newReleasesLimitSelect.value
		preferences.newReleasesDaysLimit = val.startsWith('release-')
			? val
			: parseInt(val, 10)
		saveSettings()
	})

	followedReleasesDateModeSelect.value =
		preferences.followedReleasesConfig.releaseDateMode
	followedReleasesDateModeSelect.addEventListener('change', () => {
		preferences.followedReleasesConfig.releaseDateMode =
			followedReleasesDateModeSelect.value === 'trueFilterSort' ||
			followedReleasesDateModeSelect.value === 'trueSortOnly'
				? followedReleasesDateModeSelect.value
				: 'standard'
		saveSettings()
	})

	followedReleasesLimitSelect.value = preferences.followedReleasesAlbumLimit
	followedReleasesLimitSelect.addEventListener('change', () => {
		preferences.followedReleasesAlbumLimit = followedReleasesLimitSelect.value
		saveSettings()
	})
}
