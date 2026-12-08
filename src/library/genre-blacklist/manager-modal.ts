import { GENRE_ALIASES_RAW } from '../data/genre-data.ts'
import {
	closeIcon16Svg,
	closeModalIcon20Svg,
	infoIconSvg,
	penIconSvg,
} from '../icons.ts'
import type { GenreBlacklistDependencies } from './dependencies.ts'
import { showMatchedGenresModal } from './matched-genres-modal.ts'
import {
	removeExistingOverlay,
	overlayCleanup,
	requireControl,
} from './modal-support.ts'
import type { RuleDialogDependencies } from './modal-support.ts'
import type { createBlacklistPlayback } from './playback.ts'
import { showGenreRuleConfigModal } from './rule-config-modal.ts'
import type { GenreBlacklistRule, GenreBlacklistSettings } from './settings.ts'

export function showGenreBlacklistManagerModal(
	settings: GenreBlacklistSettings,
	dialogs: RuleDialogDependencies,
	{ data, ui }: GenreBlacklistDependencies,
	{
		invalidatePrefetch,
		recheckLiveTrack,
	}: Pick<
		ReturnType<typeof createBlacklistPlayback>,
		'invalidatePrefetch' | 'recheckLiveTrack'
	>
) {
	const {
		normalizeGenre,
		formatGenreTitle,
		escapeHtml,
		getRuleMatchedGenresSet,
		getAllUniqueGenresPool,
	} = dialogs
	const {
		addHoverEffect,
		escapeRegExp,
		confirm,
		refreshWindowDisplay,
		onSettingsChange,
		isBlocking,
	} = ui
	removeExistingOverlay('boxsmix-blacklist-manager-overlay')
	const overlay = document.createElement('div')
	overlay.id = 'boxsmix-blacklist-manager-overlay'
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0, 0, 0, 0.7); z-index: 2008; display: flex; justify-content: center; align-items: center; backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); opacity: 0; transition: opacity 0.2s ease;`

	const modal = document.createElement('div')
	modal.className = 'boxsmix-modal-container boxsmix-font-scope'
	modal.style.cssText = `box-sizing: border-box !important; position: relative !important; width: min(815px, 92vw) !important; max-width: 815px !important; min-width: min(320px, 92vw) !important; min-height: min(520px, 85vh) !important; max-height: 85vh !important; flex-shrink: 0 !important; border-radius: 30px; overflow: hidden; background-color: #181818 !important; color: var(--spice-text, #ffffff); border: 2px solid #282828; display: flex; flex-direction: column; box-shadow: 0 16px 48px rgba(0,0,0,0.5);`

	const shadowRoot = modal.attachShadow({ mode: 'open' })

	shadowRoot.innerHTML = `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
        *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        .mgr-header { padding: 27px 32px 12px !important; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #282828; flex-shrink: 0; }
        .mgr-title-wrap { display: flex; align-items: center; gap: 12px; }
        .mgr-title { margin: 0; font-size: 25px; font-weight: 700; color: #fff; }
        .mgr-badge { background: rgba(30, 215, 96, 0.12); border: 1px solid rgba(30, 215, 96, 0.3); color: #1ed760; padding: 2px 10px; border-radius: 12px; font-size: 12px; font-weight: 600; }
        .mgr-close-btn { background: transparent; border: none; color: #888; cursor: pointer; padding: 4px; display: flex; align-items: center; justify-content: center; border-radius: 50%; transition: color 0.15s ease, background-color 0.15s ease; }
        .mgr-close-btn:hover { color: #fff; background: rgba(255, 255, 255, 0.08); }
        .mgr-body { padding: 20px 32px 20px !important; display: flex; flex-direction: column; overflow: hidden; flex: 1; min-height: 0; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
        .mgr-body::-webkit-scrollbar { width: 6px; }
        .mgr-body::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
        .mgr-layout { display: grid; grid-template-columns: 1.18fr 1fr; gap: 32px; min-height: 0; flex: 1; }
        .mgr-col { display: flex; flex-direction: column; min-width: 0; min-height: 0; flex: 1; }
        .section-header { font-weight: bold; font-size: 16px; color: white; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 10px; flex-shrink: 0; }
        .setting-row { display: flex; justify-content: space-between; align-items: center; padding: 6px 0; gap: 12px; }
        .setting-label { color: #c1c1c1; font-size: 15px; font-weight: 500; user-select: none; }
        .switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
        .switch input { opacity: 0; width: 0; height: 0; }
        .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
        .sliderx:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
        input:checked + .sliderx { background-color: #1DB954; }
        input:checked + .sliderx:before { transform: translateX(16px); }
        .mgr-conf-select { background: #242424; border: 1px solid #3e3e3e; color: #e5e5e5; border-radius: 6px; height: 24px; padding: 0 6px; font-size: 12px; font-weight: 500; cursor: pointer; outline: none; field-sizing: content; transition: border-color 0.15s ease, opacity 0.2s ease; }
        .mgr-conf-select:hover:not(:disabled) { border-color: #666; color: #fff; }
        .mgr-conf-select:focus { border-color: #888; }
        .mgr-conf-select:disabled { opacity: 0.4; cursor: not-allowed; }
        .mgr-search-box { position: relative; width: 100%; display: flex; gap: 8px; margin-bottom: 12px; flex-shrink: 0; }
        .mgr-search-input-wrap { position: relative; flex: 1; min-width: 0; }
        .mgr-search-input { width: 100%; height: 36px; background: #222; border: 1px solid #333; color: #fff; padding: 0 12px; border-radius: 8px; font-size: 13px; outline: none; transition: border-color 0.15s ease, background-color 0.15s ease; }
        .mgr-search-input:focus { border-color: #555; background: #262626; }
        .mgr-search-input::placeholder { color: #777; }
        .mgr-add-btn { height: 36px; background: #282828; color: #e5e5e5; border: 1px solid #3a3a3a; padding: 0 14px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; flex-shrink: 0; transition: all 0.15s ease; display: flex; align-items: center; gap: 4px; }
        .mgr-add-btn:hover { background: #333; border-color: #555; color: #fff; }
        .mgr-add-btn:active { transform: scale(0.97); }
        .mgr-typeahead { position: absolute; top: calc(100% + 4px); left: 0; right: 0; background: #242424; border: 1px solid #383838; border-radius: 8px; max-height: 240px; overflow-y: auto; z-index: 100; box-shadow: 0 8px 24px rgba(0,0,0,0.6); display: none; scrollbar-width: thin; scrollbar-color: #555 transparent; }
        .mgr-typeahead::-webkit-scrollbar { width: 6px; }
        .mgr-typeahead::-webkit-scrollbar-thumb { background: #555; border-radius: 3px; }
        .mgr-typeahead-item { padding: 8px 12px; font-size: 13px; color: #eee; cursor: pointer; display: flex; justify-content: space-between; align-items: center; }
        .mgr-typeahead-item:hover { background: #333; color: #fff; }
        .mgr-typeahead-added { font-size: 11px; color: #1ed760; background: rgba(30, 215, 96, 0.12); padding: 1px 6px; border-radius: 4px; }
        .mgr-rules-list { display: flex; flex-direction: column; gap: 8px; overflow-y: auto; overflow-x: hidden; max-height: min(385px, 48vh); margin-right: -10px; padding-right: 10px; flex: 1; min-height: 0; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
        .mgr-rules-list::-webkit-scrollbar { width: 4px; }
        .mgr-rules-list::-webkit-scrollbar-track { background: transparent; }
        .mgr-rules-list::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
        .mgr-rules-list::-webkit-scrollbar-thumb:hover { background-color: #777; }
        .mgr-rule-card { background: #212121; border: 1px solid #2e2e2e; border-radius: 10px; padding: 10px 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; transition: border-color 0.15s ease, background-color 0.15s ease; flex-shrink: 0; }
        .mgr-rule-card:hover { border-color: #3e3e3e; background: #242424; }
        .mgr-rule-card.is-disabled { opacity: 0.55; }
        .mgr-rule-info { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; }
        .mgr-rule-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
        .mgr-rule-name { font-size: 14px; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .mgr-rule-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .mgr-rule-tag { font-size: 11px; padding: 2px 8px; border-radius: 6px; background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.08); color: #bbb; cursor: pointer; user-select: none; transition: all 0.15s ease; }
        .mgr-rule-tag:hover { background: rgba(255,255,255,0.14); border-color: rgba(255,255,255,0.2); color: #fff; }
        .mgr-rule-badge { font-size: 11px; color: #1ed760; background: rgba(30,215,96,0.1); padding: 1px 7px; border-radius: 6px; white-space: nowrap; font-weight: 500; flex-shrink: 0; cursor: pointer; transition: all 0.15s ease; }
        .mgr-rule-badge:hover { background: rgba(30,215,96,0.22); color: #3be377; }
        .mgr-rule-actions { display: flex; align-items: center; gap: 11px; flex-shrink: 0; }
        .mgr-rule-btns { display: flex; align-items: center; gap: 2px; }
        .mgr-card-switch { position: relative; display: inline-block; width: 32px; height: 18px; flex-shrink: 0; cursor: pointer; }
        .mgr-card-switch input { opacity: 0; width: 0; height: 0; position: absolute; }
        .mgr-card-slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #3e3e3e; border-radius: 18px; transition: background-color .2s; }
        .mgr-card-slider:before { position: absolute; content: ""; height: 14px; width: 14px; left: 2px; bottom: 2px; background-color: white; border-radius: 50%; transition: transform .2s; }
        .mgr-card-switch input:checked + .mgr-card-slider { background-color: #1DB954; }
        .mgr-card-switch input:checked + .mgr-card-slider:before { transform: translateX(14px); }
        .mgr-icon-btn { background: transparent; border: none; color: #777; cursor: pointer; padding: 6px; border-radius: 6px; display: flex; align-items: center; justify-content: center; transition: all 0.15s ease; }
        .mgr-icon-btn svg { width: 14px; height: 14px; fill: currentColor; pointer-events: none; }
        .mgr-icon-btn:hover { background: rgba(255,255,255,0.1); color: #fff; }
        .mgr-del-btn:hover { background: rgba(233, 20, 41, 0.15); color: #ff6b6b; }
        .mgr-empty { text-align: center; color: #777; font-size: 13px; background: rgba(255,255,255,0.02); border: 1px dashed #2e2e2e; border-radius: 10px; flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 20px 16px; min-height: 140px; margin-top: 0; line-height: 1.5; }
        .mgr-sources-note { font-size: 12px; color: #888; line-height: 1.45; margin-bottom: 12px; }
        .custom-tooltip { display: none; visibility: hidden; position: absolute; z-index: 1000; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 14px; max-width: min(240px, 75vw); width: max-content; bottom: 100%; left: 50%; transform: translateX(-50%); margin-bottom: 5px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); line-height: 1.4; word-wrap: break-word; text-align: left; }
        .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: 50%; margin-left: -5px; border-width: 5px; border-style: solid; border-color: #373737 transparent transparent transparent; }
        .custom-tooltip.tooltip-bottom { bottom: auto; top: 100%; margin-bottom: 0; margin-top: 5px; }
        .custom-tooltip.tooltip-bottom::after { top: auto; bottom: 100%; border-color: transparent transparent #373737 transparent; }
        .tooltip-container { position: relative; display: inline-block; vertical-align: middle; margin-left: 6px; }
        .tooltip-container:hover .custom-tooltip { display: block; visibility: visible; }
        .mgr-footer { display: flex; justify-content: flex-end; margin-top: 16px; padding-top: 14px; border-top: 1px solid #282828; flex-shrink: 0; }
        .mgr-done-btn { padding: 8px 24px; border-radius: 20px; border: none; cursor: pointer; background-color: #1ED760; color: black; font-weight: 550; font-size: 13px; text-transform: uppercase; transition: all 0.04s ease; }
        @media (max-width: 720px) {
          .mgr-body { overflow-y: auto; overflow-x: hidden; }
          .mgr-layout { grid-template-columns: 1fr; gap: 20px; flex: none; }
          .mgr-rules-list { max-height: 260px; }
        }
        @media (max-height: 620px) {
          .mgr-body { overflow-y: auto; overflow-x: hidden; }
          .mgr-layout { flex: none; }
          .mgr-rules-list { max-height: 260px; }
        }
      </style>
      <div class="mgr-header">
        <div class="mgr-title-wrap">
          <h1 class="mgr-title">Genre Blacklist Manager</h1>
          <span id="mgrRulesCount" class="mgr-badge">${settings.rules.length} ${settings.rules.length === 1 ? 'rule' : 'rules'}</span>
        </div>
        <button id="mgrCloseBtn" class="mgr-close-btn" title="Close">${closeModalIcon20Svg}</button>
      </div>
      <div class="mgr-body">
        <div class="mgr-layout">
          <div class="mgr-col">
            <div class="section-header">Blacklisted Genres</div>
            <div class="mgr-search-box">
              <div class="mgr-search-input-wrap">
                <input type="text" id="mgrSearchInput" class="mgr-search-input" placeholder="Search or type genre to block...">
                <div id="mgrTypeahead" class="mgr-typeahead"></div>
              </div>
              <button id="mgrAddBtn" class="mgr-add-btn" title="Add genre to blacklist">+ Add</button>
            </div>
            <div id="mgrRulesList" class="mgr-rules-list"></div>
          </div>

          <div class="mgr-col">
            <div class="section-header" style="margin-bottom: 4px;">Track Genre Sources</div>
            <div class="mgr-sources-note">
              Select which genre databases are checked when evaluating tracks against your blacklist rules.
            </div>
            <div style="display: flex; flex-direction: column; gap: 4px;">
              <div class="setting-row">
                <div style="display: flex; align-items: center;">
                  <label class="setting-label" for="srcSpotifyTrack">Spotify (Track Tags)</label>
                  <span class="tooltip-container">
                    ${infoIconSvg}
                    <span class="custom-tooltip tooltip-bottom">Spotify assigns tags with a confidence score. This threshold filters out low-confidence tags. Set to 0% (Any) to match all detected track tags regardless of confidence.</span>
                  </span>
                </div>
                <div style="display: flex; align-items: center; gap: 8px;">
                  <select id="mgrConfidenceSelect" class="mgr-conf-select" title="Minimum Spotify Track Tag confidence threshold" ${settings.config.sources.spotify_track ? '' : 'disabled'}>
                    <option value="0" ${settings.config.minSpotifyConfidence === 0 ? 'selected' : ''}>0% (Any)</option>
                    <option value="10" ${settings.config.minSpotifyConfidence === 10 ? 'selected' : ''}>10%</option>
                    <option value="20" ${settings.config.minSpotifyConfidence === 20 ? 'selected' : ''}>20%</option>
                    <option value="25" ${settings.config.minSpotifyConfidence === 25 ? 'selected' : ''}>25%</option>
                    <option value="35" ${settings.config.minSpotifyConfidence === 35 ? 'selected' : ''}>35%</option>
                    <option value="50" ${settings.config.minSpotifyConfidence === 50 ? 'selected' : ''}>50%</option>
                  </select>
                  <label class="switch">
                    <input type="checkbox" id="srcSpotifyTrack" ${settings.config.sources.spotify_track ? 'checked' : ''}>
                    <span class="sliderx"></span>
                  </label>
                </div>
              </div>
              <div class="setting-row">
                <label class="setting-label" for="srcSpotifyArtist">Spotify (Artist Tags)</label>
                <label class="switch">
                  <input type="checkbox" id="srcSpotifyArtist" ${settings.config.sources.spotify_artist ? 'checked' : ''}>
                  <span class="sliderx"></span>
                </label>
              </div>
              <div class="setting-row">
                <label class="setting-label" for="srcEverynoise">Every Noise (Artist Tags)</label>
                <label class="switch">
                  <input type="checkbox" id="srcEverynoise" ${settings.config.sources.everynoise_artist ? 'checked' : ''}>
                  <span class="sliderx"></span>
                </label>
              </div>
              <div class="setting-row">
                <label class="setting-label" for="srcDeezer">Deezer (Album Tags)</label>
                <label class="switch">
                  <input type="checkbox" id="srcDeezer" ${settings.config.sources.deezer ? 'checked' : ''}>
                  <span class="sliderx"></span>
                </label>
              </div>
            </div>

            <div class="section-header" style="margin-top: 20px; margin-bottom: 6px;">Behavior</div>
            <div style="display: flex; flex-direction: column; gap: 4px;">
              <div class="setting-row">
                <div style="display: flex; align-items: center;">
                  <label class="setting-label" for="mgrNotifyToggle">Show Skip Notifications</label>
                  <span class="tooltip-container">
                    ${infoIconSvg}
                    <span class="custom-tooltip">Displays a toast notification whenever a track is automatically skipped by genre.</span>
                  </span>
                </div>
                <label class="switch">
                  <input type="checkbox" id="mgrNotifyToggle" ${settings.notify ? 'checked' : ''}>
                  <span class="sliderx"></span>
                </label>
              </div>
              <div class="setting-row">
                <div style="display: flex; align-items: center;">
                  <label class="setting-label" for="mgrProtectLikedToggle">Never Auto-Skip Liked Songs</label>
                  <span class="tooltip-container">
                    ${infoIconSvg}
                    <span class="custom-tooltip">Prevents your Liked Songs from ever being auto-skipped, even if their genres match the blacklist.</span>
                  </span>
                </div>
                <label class="switch">
                  <input type="checkbox" id="mgrProtectLikedToggle" ${settings.protectLiked ? 'checked' : ''}>
                  <span class="sliderx"></span>
                </label>
              </div>
            </div>
          </div>
        </div>
        <div class="mgr-footer">
          <button id="mgrDoneBtn" class="mgr-done-btn">Done</button>
        </div>
      </div>
    `

	document.body.appendChild(overlay)
	overlay.appendChild(modal)

	requestAnimationFrame(() => {
		overlay.style.opacity = '1'
	})

	const searchInput = requireControl<HTMLInputElement>(
		shadowRoot,
		'#mgrSearchInput'
	)
	const addBtn = requireControl<HTMLButtonElement>(shadowRoot, '#mgrAddBtn')
	const typeahead = requireControl<HTMLElement>(shadowRoot, '#mgrTypeahead')
	const rulesList = requireControl<HTMLElement>(shadowRoot, '#mgrRulesList')
	const rulesCount = requireControl<HTMLElement>(shadowRoot, '#mgrRulesCount')
	const closeBtn = requireControl<HTMLButtonElement>(shadowRoot, '#mgrCloseBtn')
	const doneBtn = requireControl<HTMLButtonElement>(shadowRoot, '#mgrDoneBtn')
	const confSelect = requireControl<HTMLSelectElement>(
		shadowRoot,
		'#mgrConfidenceSelect'
	)

	addHoverEffect(doneBtn, '#1ED760', '#3BE377')

	const srcSpotifyTrack = requireControl<HTMLInputElement>(
		shadowRoot,
		'#srcSpotifyTrack'
	)
	const srcSpotifyArtist = requireControl<HTMLInputElement>(
		shadowRoot,
		'#srcSpotifyArtist'
	)
	const srcEverynoise = requireControl<HTMLInputElement>(
		shadowRoot,
		'#srcEverynoise'
	)

	const srcDeezer = requireControl<HTMLInputElement>(shadowRoot, '#srcDeezer')

	const refreshAndRecheck = () => {
		refreshWindowDisplay()
		if (!isBlocking()) recheckLiveTrack()
	}
	const saveRuleChanges = () => {
		invalidatePrefetch()
		onSettingsChange()
		renderRules()
		refreshAndRecheck()
	}

	const saveSourcesConfig = () => {
		settings.config.sources.spotify_track = srcSpotifyTrack.checked
		settings.config.sources.spotify_artist = srcSpotifyArtist.checked
		settings.config.sources.everynoise_artist = srcEverynoise.checked

		settings.config.sources.deezer = srcDeezer.checked
		const parsedConf = parseInt(confSelect.value, 10)
		settings.config.minSpotifyConfidence = Number.isNaN(parsedConf)
			? 25
			: parsedConf
		confSelect.disabled = !srcSpotifyTrack.checked
		invalidatePrefetch()
		onSettingsChange()
		refreshAndRecheck()
	}
	for (const control of [
		srcSpotifyTrack,
		srcSpotifyArtist,
		srcEverynoise,
		srcDeezer,
		confSelect,
	]) {
		control.addEventListener('change', saveSourcesConfig)
	}

	const mgrNotifyToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#mgrNotifyToggle'
	)
	const mgrProtectLikedToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#mgrProtectLikedToggle'
	)

	mgrNotifyToggle.addEventListener('change', () => {
		settings.notify = mgrNotifyToggle.checked
		onSettingsChange()
	})

	mgrProtectLikedToggle.addEventListener('change', () => {
		settings.protectLiked = mgrProtectLikedToggle.checked
		onSettingsChange()
		invalidatePrefetch()
		if (settings.protectLiked) refreshWindowDisplay()
		else refreshAndRecheck()
	})

	const renderRules = () => {
		rulesCount.textContent = `${settings.rules.length} ${settings.rules.length === 1 ? 'rule' : 'rules'}`
		if (settings.rules.length === 0) {
			rulesList.innerHTML = `<div class="mgr-empty">No blacklisted genres yet.<br>Search or type a genre above to block it.</div>`
			return
		}

		rulesList.innerHTML = settings.rules
			.map((rule, idx) => {
				const count = getRuleMatchedGenresSet(rule).size
				const isEnabled = rule.enabled !== false
				const excluded = rule.excludedGenres ?? []
				const exCount = excluded.length
				const exTitle =
					exCount > 0
						? `Excluded: ${excluded.map(formatGenreTitle).join(', ')}`
						: ''
				return `
          <div class="mgr-rule-card ${isEnabled ? '' : 'is-disabled'}" data-idx="${idx}">
            <div class="mgr-rule-info">
              <div class="mgr-rule-top">
                <span class="mgr-rule-name" title="${escapeHtml(rule.name)}">${escapeHtml(formatGenreTitle(rule.name))}</span>
                <span class="mgr-rule-badge" data-action="inspect-matches" title="Click to view and toggle matched genres">${count} ${count === 1 ? 'match' : 'matches'} ↗</span>
              </div>
              <div class="mgr-rule-meta">
                <span class="mgr-rule-tag" data-action="toggle-mode" title="Click to toggle match mode">${rule.mode === 'exact' ? 'Exact' : 'Contains'}</span>
                <span class="mgr-rule-tag" data-action="toggle-expand" title="Click to toggle subgenre expansion">${rule.expandSubgenres ? '+ Related Styles' : 'No Related'}</span>
                ${exCount > 0 ? `<span class="mgr-rule-tag" data-action="inspect-matches" style="color: #ff9b9b; border-color: rgba(233, 20, 41, 0.3); background: rgba(233, 20, 41, 0.1);" title="${escapeHtml(exTitle)}">Except ${exCount}</span>` : ''}
              </div>
            </div>
            <div class="mgr-rule-actions">
              <label class="mgr-card-switch" title="${isEnabled ? 'Pause rule' : 'Enable rule'}">
                <input type="checkbox" data-action="toggle-enabled" ${isEnabled ? 'checked' : ''}>
                <span class="mgr-card-slider"></span>
              </label>
              <div class="mgr-rule-btns">
                <button class="mgr-icon-btn" data-action="edit" title="Edit rule">${penIconSvg}</button>
                <button class="mgr-icon-btn mgr-del-btn" data-action="delete" title="Remove rule">${closeIcon16Svg}</button>
              </div>
            </div>
          </div>
        `
			})
			.join('')
	}

	renderRules()

	const getRuleForControl = (control: HTMLElement) => {
		const index = Number(
			control.closest<HTMLElement>('.mgr-rule-card')?.dataset.idx
		)
		if (Number.isInteger(index) && index >= 0) return settings.rules.at(index)
	}

	const removeRule = (rule: GenreBlacklistRule) => {
		const index = settings.rules.indexOf(rule)
		if (index < 0) return
		settings.rules.splice(index, 1)
		saveRuleChanges()
	}

	const openRuleEditor = (rule: GenreBlacklistRule) => {
		showGenreRuleConfigModal(
			rule,
			dialogs,
			(updated) => {
				const index = settings.rules.indexOf(rule)
				if (index < 0) return
				settings.rules[index] = updated
				saveRuleChanges()
			},
			() => removeRule(rule)
		)
	}

	rulesList.addEventListener('change', (e) => {
		const input = (e.target as HTMLElement).closest<HTMLInputElement>(
			'input[data-action="toggle-enabled"]'
		)
		if (!input) return
		const rule = getRuleForControl(input)
		if (!rule) return
		rule.enabled = input.checked
		saveRuleChanges()
	})

	rulesList.addEventListener('click', (e) => {
		const actionEl = (e.target as HTMLElement).closest<HTMLElement>(
			'[data-action]'
		)
		if (!actionEl) return
		const rule = getRuleForControl(actionEl)
		if (!rule) return

		const action = actionEl.dataset.action
		if (action === 'inspect-matches') {
			showMatchedGenresModal(rule, dialogs, saveRuleChanges)
			return
		}
		if (action === 'delete') {
			void confirm({
				title: 'Delete Blacklist Rule',
				description: `Are you sure you want to remove "${escapeHtml(formatGenreTitle(rule.name))}" from your genre blacklist?`,
				confirmText: 'Delete',
				cancelText: 'Cancel',
			}).then((choice) => {
				if (choice === 'confirm') removeRule(rule)
			})
		} else if (action === 'toggle-mode') {
			rule.mode = rule.mode === 'exact' ? 'contains' : 'exact'
			saveRuleChanges()
		} else if (action === 'toggle-expand') {
			rule.expandSubgenres = !rule.expandSubgenres
			saveRuleChanges()
		} else if (action === 'edit') {
			openRuleEditor(rule)
		}
	})

	if (!data.getCatalog()) {
		void data
			.loadCatalog()
			.then(() => {
				if (!overlay.isConnected) return
				renderRules()
			})
			.catch(() => undefined)
	}

	const openRuleModalForName = (name: string) => {
		const cleanName = name.trim().toLowerCase()
		if (!cleanName) return
		typeahead.style.display = 'none'
		searchInput.value = ''
		const normClean = normalizeGenre(cleanName)
		const existingRule = settings.rules.find(
			(r) =>
				r.name.toLowerCase() === cleanName ||
				normalizeGenre(r.name) === normClean
		)
		if (existingRule) {
			openRuleEditor(existingRule)
		} else {
			showGenreRuleConfigModal(
				{
					name: cleanName,
					mode: 'exact',
					expandSubgenres: false,
					enabled: true,
				},
				dialogs,
				(newRule) => {
					settings.rules.push(newRule)
					saveRuleChanges()
				}
			)
		}
	}

	searchInput.addEventListener('input', () => {
		const q = searchInput.value.trim().toLowerCase()
		if (!q) {
			typeahead.style.display = 'none'
			return
		}
		const pool = getAllUniqueGenresPool()
		const existingSet = new Set(
			settings.rules.map((r) => normalizeGenre(r.name))
		)
		const wordBoundaryRegex = new RegExp(
			`(^|[\\s\\-_/])${escapeRegExp(q)}([\\s\\-_/]|$)`,
			'i'
		)

		const getStringTier = (str: string) => {
			if (str === q) return 0
			if (str.startsWith(q) || wordBoundaryRegex.test(str)) return 1
			return 2
		}

		const aliasMatchMap = new Map<string, string>()
		for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
			const matchingAliases = aliases.filter((a) => a.includes(q))
			if (matchingAliases.length > 0) {
				const sortedAliases = matchingAliases.toSorted(
					(a, b) => getStringTier(a) - getStringTier(b) || a.length - b.length
				)
				aliasMatchMap.set(normalizeGenre(canonical), sortedAliases[0])
			}
		}

		const getEffectiveStr = (g: string) => {
			const alias = aliasMatchMap.get(g)
			if (!g.includes(q) && alias) return alias
			if (g.includes(q) && alias && getStringTier(alias) < getStringTier(g)) {
				return alias
			}
			return g
		}

		const rawFiltered = pool
			.filter((g) => g.includes(q) || aliasMatchMap.has(g))
			.toSorted((a, b) => {
				const effA = getEffectiveStr(a)
				const effB = getEffectiveStr(b)
				const tierA = getStringTier(effA)
				const tierB = getStringTier(effB)
				if (tierA !== tierB) return tierA - tierB
				if (effA.length !== effB.length) return effA.length - effB.length
				return a.localeCompare(b)
			})

		const seenNormalized = new Set<string>()
		const matches = []

		for (const item of rawFiltered) {
			const norm = normalizeGenre(item)
			if (!seenNormalized.has(norm)) {
				seenNormalized.add(norm)
				matches.push(item)
				if (matches.length >= 30) break
			}
		}

		if (matches.length === 0) {
			typeahead.style.display = 'none'
			return
		}
		typeahead.innerHTML = matches
			.map((m) => {
				const isAdded = existingSet.has(normalizeGenre(m))
				const matchedAlias = !m.includes(q) ? aliasMatchMap.get(m) : null
				const labelHtml = matchedAlias
					? `${escapeHtml(formatGenreTitle(m))} <span style="color: #888; font-weight: 400; font-size: 12px;">(${escapeHtml(formatGenreTitle(matchedAlias))})</span>`
					: escapeHtml(formatGenreTitle(m))
				return `<div class="mgr-typeahead-item" data-val="${escapeHtml(m)}"><span>${labelHtml}</span>${isAdded ? '<span class="mgr-typeahead-added">Added</span>' : ''}</div>`
			})
			.join('')
		const footerEl = shadowRoot.querySelector<HTMLElement>('.mgr-footer')
		const footerTop = footerEl
			? footerEl.getBoundingClientRect().top
			: modal.getBoundingClientRect().bottom
		const spaceBelow =
			footerTop - searchInput.getBoundingClientRect().bottom - 10
		typeahead.style.maxHeight = `${Math.max(120, Math.min(320, Math.floor(spaceBelow)))}px`
		typeahead.style.display = 'block'
	})

	typeahead.addEventListener('click', (e) => {
		const item = (e.target as HTMLElement).closest<HTMLElement>(
			'.mgr-typeahead-item'
		)
		if (!item) return
		openRuleModalForName(item.dataset.val ?? '')
	})

	shadowRoot.addEventListener('click', (e) => {
		if (
			!(e.target as HTMLElement).closest<HTMLInputElement>(
				'.mgr-search-input-wrap'
			)
		) {
			typeahead.style.display = 'none'
		}
	})

	addBtn.addEventListener('click', () =>
		openRuleModalForName(searchInput.value)
	)
	searchInput.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') {
			e.preventDefault()
			openRuleModalForName(searchInput.value)
		} else if (e.key === 'Escape') {
			typeahead.style.display = 'none'
		}
	})

	let isClosing = false
	const onMgrKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			if (
				document.getElementById('boxsmix-genre-rule-config-overlay') ||
				document.getElementById('boxsmix-matched-genres-overlay') ||
				document.getElementById('boxsmix-confirmation-overlay')
			) {
				return
			}
			if (typeahead.style.display === 'block') {
				e.preventDefault()
				e.stopPropagation()
				typeahead.style.display = 'none'
				return
			}
			e.preventDefault()
			e.stopPropagation()
			closeModal()
		}
	}
	document.addEventListener('keydown', onMgrKeyDown, true)
	overlayCleanup.set(overlay, () => {
		document.removeEventListener('keydown', onMgrKeyDown, true)
	})

	const closeModal = () => {
		if (isClosing) return
		isClosing = true
		overlayCleanup.get(overlay)?.()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => {
			overlay.remove()
			refreshWindowDisplay()
		}, 200)
	}

	closeBtn.addEventListener('click', closeModal)
	doneBtn.addEventListener('click', closeModal)
}
