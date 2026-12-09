import {
	closeModalIcon18Svg,
	infoIconSvg,
	selectDropdownIconSvgDataUri,
} from '../icons.ts'
import { CUSTOM_SCHEDULE_PICKER_HTML } from '../playlist-schedule.ts'

export function jobListMarkup(jobsHtml: string, placeholderSvg: string) {
	return `
            <style>
              :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; font-size: 16px; font-weight: 400; }
              *, button, input, select, textarea { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
              h1 { margin: 0; line-height: normal; }
              .dynamic-playlist-modal .sp-dp-header { border-bottom: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; padding: 29px 32px 19px 32px; flex-shrink: 0; gap: 12px; }
              .dynamic-playlist-modal .sp-dp-main-section { padding: 24px 32px 38px; flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
              .dynamic-playlist-modal .job-list-header { display: flex; justify-content: flex-end; align-items: center; margin-bottom: 20px; flex-shrink: 0; }
              .dynamic-playlist-modal .job-list-container { flex: 1 1 auto; min-height: 0; overflow-y: auto; margin-right: -16px; padding-right: 16px; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
              .dynamic-playlist-modal .job-list-container::-webkit-scrollbar { width: 8px; }
              .dynamic-playlist-modal .job-list-container::-webkit-scrollbar-track { background: transparent; }
              .dynamic-playlist-modal .job-list-container::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
              .dynamic-playlist-modal .job-list { display: flex; flex-direction: column; gap: 10px; }
              .dynamic-playlist-modal .job-item { display: flex; align-items: center; gap: 16px; background-color: #282828; padding: 15px; border-radius: 8px; transition: background-color 0.2s; }
              .dynamic-playlist-modal .job-item.deleted { background-color: #431919; }
              .dynamic-playlist-modal .job-item.deleted:hover { background-color: #5a2e2e; }
              .dynamic-playlist-modal .job-cover-art-container { width: 70px; height: 70px; border-radius: 4px; flex-shrink: 0; background-color: #353535; color: #b3b3b3; background-image: ${placeholderSvg}; background-size: 45%; background-position: center; background-repeat: no-repeat; }
              .dynamic-playlist-modal .job-cover-art-container img { width: 100%; height: 100%; border-radius: 4px; object-fit: cover; }
              .dynamic-playlist-modal .job-item:hover { background-color: #383838; }
              .dynamic-playlist-modal .job-details { flex-grow: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; overflow: hidden; }
              .dynamic-playlist-modal .job-source-name { color: white; font-weight: 500; font-size: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
              .dynamic-playlist-modal .job-info, .job-last-run { color: #b3b3b3; font-size: 14px; }
              .dynamic-playlist-modal .job-status-line { display: flex; align-items: center; }
              .dynamic-playlist-modal .job-deleted-status { color: #ff8a8a; font-weight: 500; font-size: 14px; margin-left: 3px; }
              .sp-dp-close-btn { background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; transition: color 0.2s ease; display: flex; align-items: center; justify-content: center; }
              .sp-dp-close-btn:hover { color: #ffffff; }
              .dynamic-playlist-modal .job-actions { display: flex; flex-direction: column; gap: 4px; align-items: center; justify-content: center; flex-shrink: 0; }
              .dynamic-playlist-modal .job-action-btn { background: none; border: none; color: #b3b3b3; cursor: pointer; padding: 4px; line-height: 1; border-radius: 50%; transition: background-color 0.2s, color 0.2s; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; }
              .dynamic-playlist-modal .job-action-btn:hover { background-color: rgba(255,255,255,0.1); color: white; }
              .dynamic-playlist-modal .job-action-btn:disabled { opacity: 0.5; color: #666; }
              .dynamic-playlist-modal .job-action-btn:disabled:hover { background-color: transparent; color: #666; }
              .dynamic-playlist-modal .job-run-btn { font-size: 12px; }
              .dynamic-playlist-modal .no-jobs-message { color: #b3b3b3; text-align: center; padding: 20px; }
              .dynamic-playlist-modal .main-button-primary { background-color: #1ED760; color: black; padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; border: none; cursor: pointer; transition: background-color 0.1s ease; }
              .dynamic-playlist-modal .main-button-primary:hover { background-color: #3BE377; }
              @keyframes fadeIn { from { opacity: 0; transform: scale(0.99); } to { opacity: 1; transform: scale(1); } }
              .dynamic-playlist-modal { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; width: 100%; overflow: hidden; animation: fadeIn 0.2s ease; }
              @media (max-width: 560px) {
                .dynamic-playlist-modal .sp-dp-header { padding-left: 20px; padding-right: 20px; }
                .dynamic-playlist-modal .sp-dp-main-section { padding-left: 20px; padding-right: 20px; }
                .dynamic-playlist-modal .job-item { padding: 12px; gap: 12px; }
                .dynamic-playlist-modal .job-cover-art-container { width: 54px; height: 54px; }
              }
              @media (max-height: 560px) {
                .dynamic-playlist-modal .sp-dp-header { padding-top: 16px; padding-bottom: 12px; }
                .dynamic-playlist-modal .sp-dp-header h1 { font-size: 21px !important; }
                .dynamic-playlist-modal .sp-dp-main-section { padding-top: 16px; padding-bottom: 20px; }
                .dynamic-playlist-modal .job-list-header { margin-bottom: 12px; }
              }
            </style>
            <div class="dynamic-playlist-modal">
                <div class="sp-dp-header">
                    <h1 style="font-size: 26px; font-weight: 700; color: white;">Dynamic Playlists (beta)</h1>
                    <button id="closeDynamicPlaylistModal" aria-label="Close" class="sp-dp-close-btn">
                        ${closeModalIcon18Svg}
                    </button>
                </div>
                <div class="sp-dp-main-section">
                    <div class="job-list-header">
                        <button id="create-new-job-btn" class="main-buttons-button main-button-primary">Create New</button>
                    </div>
                    <div class="job-list-container">
                        <div class="job-list">${jobsHtml}</div>
                    </div>
                </div>
            </div>
        `
}

export function jobFormMarkup({
	isEditing,
	limitEnabled,
	targetMode,
	sortOptions,
	sortDirection,
	schedule,
	customOptions,
	currentDeduplicate,
	currentUpdateFromSource,
}: {
	isEditing: boolean
	limitEnabled: boolean
	targetMode: 'new' | 'existing'
	sortOptions: string
	sortDirection?: string
	schedule: string
	customOptions: string
	currentDeduplicate: boolean
	currentUpdateFromSource: boolean
}) {
	return `
          <style>
            :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; font-size: 16px; font-weight: 400; }
            *, button, input, select, textarea { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
            h1 { margin: 0; line-height: normal; }
            .job-form-modal .sp-dp-header { border-bottom: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; padding: 29px 32px 19px 32px; flex-shrink: 0; gap: 12px; }
            .job-form-modal .sp-dp-main-section { padding: 24px 32px 38px; flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
            .job-form-modal .sp-dp-main-section::-webkit-scrollbar { width: 8px; }
            .job-form-modal .sp-dp-main-section::-webkit-scrollbar-track { background: transparent; }
            .job-form-modal .sp-dp-main-section::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .job-form-modal .sp-dp-footer { padding: 24px 32px; border-top: 1px solid #282828; flex-shrink: 0; background-color: #181818; }
            .job-form-layout-container { display: flex; gap: 16px; }
            .job-form-left-column { flex: 1; min-width: 0; }
            .job-form-right-column { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
            .job-form-modal .card { background-color: #282828; border-radius: 8px; padding: 16px; }
            .job-form-modal .card-title { font-weight: 700; color: white; margin-bottom: 12px; font-size: 16px; }
            .job-form-modal #source-list-container { display: flex; flex-direction: column; gap: 8px; max-height: 335px; overflow-y: auto; padding-right: 5px; margin-right: -4px; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
            .job-form-modal #source-list-container::-webkit-scrollbar { width: 6px; }
            .job-form-modal #source-list-container::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .job-form-modal #source-list-container::-webkit-scrollbar-track { background: transparent; }
            .job-form-modal .source-item { display: flex; align-items: center; gap: 10px; background-color: #3e3e3e; padding: 8px; border-radius: 6px; }
            .job-form-modal .source-cover-art-small { width: 40px; height: 40px; border-radius: 4px; object-fit: cover; flex-shrink: 0; }
            .job-form-modal .source-text-info { flex-grow: 1; display: flex; flex-direction: column; overflow: hidden; }
            .job-form-modal .source-name { color: white; font-weight: 500; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .job-form-modal .source-info { color: #b3b3b3; font-size: 12px; margin-top: 2px; }
            .job-form-modal .source-item-actions { display: flex; align-items: center; gap: 4px; }
            .job-form-modal .remove-source-btn, .job-form-modal .edit-source-btn { background: none; border: none; color: #b3b3b3; cursor: pointer; padding: 4px; line-height: 1; border-radius: 50%; height: 26px; width: 26px; display: flex; align-items: center; justify-content: center; }
            .job-form-modal .remove-source-btn { font-size: 20px; }
            .job-form-modal .remove-source-btn:hover, .job-form-modal .edit-source-btn:hover { color: white; background-color: rgba(255,255,255,0.1); }
            .job-form-modal .source-actions-container { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
            .job-form-modal .source-actions-container button { width: auto; margin-top: 0; background-color: rgba(255,255,255,0.1); border: none; color: white; border-radius: 34px; height: 25px; border: 1px solid #666; }
            .job-form-modal .source-actions-container button:hover { background-color: rgba(255,255,255,0.2); cursor: pointer; transition: background-color 0.05s ease; }
            .job-form-modal #add-source-btn { flex-grow: 1; }
            .job-form-modal #clear-sources-btn { flex-grow: 0; padding: 0 20px; }
            .job-form-modal .form-select { width: 220px; max-width: 100%; flex-shrink: 0; background: #282828; color: white; border: 1px solid #666; border-radius: 15px; padding: 8px 12px; padding-right: 32px; font-size: 14px; cursor: pointer; font-family: 'SpotifyMixUI', sans-serif !important; -webkit-appearance: none; -moz-appearance: none; appearance: none; background-image: url("${selectDropdownIconSvgDataUri}"); background-repeat: no-repeat; background-position: right 12px center; background-size: 16px; }
            .job-form-modal .form-select:focus { outline: none; border: 1px solid #666; }
            .job-form-modal .form-select option { background-color: #282828; color: white; font-family: 'SpotifyMixUI', sans-serif !important; font-size: 14px; padding: 4px; }
            .job-form-modal .setting-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
            .job-form-modal .card .setting-row + .setting-row { margin-top: 12px; }
            .job-form-modal .setting-row .description { color: #c1c1c1; font-size: 16px; min-width: 0; }
            .sp-dp-close-btn { background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; transition: color 0.2s ease; display: flex; align-items: center; justify-content: center; }
            .sp-dp-close-btn:hover { color: #ffffff; }
            .job-form-modal .setting-row.disabled { opacity: 0.5; pointer-events: none; }
            .job-form-modal .switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
            .job-form-modal .switch input { opacity: 0; width: 0; height: 0; }
            .job-form-modal .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
            .job-form-modal .sliderx:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
            .job-form-modal input:checked + .sliderx { background-color: #1DB954; }
            .job-form-modal input:checked + .sliderx:before { transform: translateX(16px); }
            .job-form-modal .form-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px; }
            .job-form-modal .main-button-secondary { background-color: #333333; color: white; transition: background-color 0.1s ease; }
            .job-form-modal .main-button-secondary:hover { background-color: #444444; }
            .job-form-modal .main-button-primary { background-color: #1ED760; color: black; transition: background-color 0.1s ease; }
            .job-form-modal .main-button-primary:hover { background-color: #3BE377; }
            .job-form-modal #playlist-name-input:focus { border: 1px solid #666 !important; }
            .custom-schedule-container { display: none; align-items: center; gap: 8px; margin-top: 16px; padding: 10px; background-color: #3e3e3e; border-radius: 8px; flex-wrap: wrap; max-width: 100%; }
            .custom-schedule-container.visible { display: flex; }
            .custom-schedule-container input[type="number"] { width: 60px; padding: 6px; border-radius: 4px; border: 1px solid #666; background-color: #282828; color: white; text-align: center; }
            .custom-schedule-container label { font-size: 12px; color: #b3b3b3; }
            .custom-schedule-ok-btn { padding: 6px 12px; border-radius: 15px; border: none; background-color: #1ed760; color: black; font-weight: bold; cursor: pointer; }
            .tooltip-container { position: relative; display: inline-block; vertical-align: middle; }
            .custom-tooltip { display: none; visibility: hidden; position: absolute; z-index: 2005; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 14px; max-width: 280px; width: max-content; bottom: 100%; left: -10px; margin-bottom: 6px; box-shadow: 0 4px 12px rgba(0,0,0,0.4); line-height: 1.4; word-wrap: break-word; text-align: left; pointer-events: none; }
            .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: var(--arrow-left, 17px); transform: translateX(-50%); border-width: 5px; border-style: solid; border-color: #373737 transparent transparent transparent; }
            .custom-tooltip.tooltip-bottom { margin-bottom: 0; margin-top: 6px; }
            .custom-tooltip.tooltip-bottom::after { top: auto; bottom: 100%; border-color: transparent transparent #373737 transparent; }
            .tooltip-container:hover .custom-tooltip { display: block; visibility: visible; }
            .job-form-modal #source-error-message { color: #f15e6c; font-size: 13px; text-align: center; margin-top: 8px; margin-bottom: 4px; }
            #configure-filters-btn { background-color: #282828; flex-shrink: 0; }
            #configure-filters-btn:hover { background-color: #3e3e3e; border-color: #878787; }
            #configure-genres-btn { background-color: #282828; flex-shrink: 0; }
            #configure-genres-btn:hover { background-color: #3e3e3e; border-color: #878787; }
            .job-form-modal .limit-input-group { display: flex; align-items: stretch; background-color: #2a2a2a; border: 1px solid #555; border-radius: 4px; overflow: hidden; transition: border-color 0.2s; height: 26px; }
            .job-form-modal .source-limit-input { width: 40px !important; border: none !important; background: transparent !important; padding: 0 4px !important; text-align: center; color: white !important; font-weight: 500; height: 100%; outline: none !important; -moz-appearance: textfield; }
            .job-form-modal .source-limit-input::-webkit-outer-spin-button, .job-form-modal .source-limit-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
            .job-form-modal .limit-spinners { display: flex; flex-direction: column; width: 20px; border-left: 1px solid #555; border-right: 1px solid #555; }
            .job-form-modal .limit-spinner-btn { flex: 1; background-color: #444; border: none; color: #b3b3b3; cursor: pointer; padding: 0; display: flex; align-items: center; justify-content: center; transition: background 0.2s; line-height: 0; }
            .job-form-modal .limit-spinner-btn:hover { background-color: #666; color: white; }
            .job-form-modal .limit-spinner-btn.up { border-bottom: 1px solid #555; }
            .job-form-modal .limit-spinner-btn svg { width: 8px; height: 8px; fill: currentColor; }
            .job-form-modal .limit-mode-btn { background-color: #444; border: none; color: #b3b3b3; width: 28px; padding: 0; font-size: 11px; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s; }
            .job-form-modal .limit-mode-btn:hover { background-color: #555; color: white; }
            .job-form-modal .limit-mode-btn.active { background-color: #1ed760; color: black; }
            .job-form-modal .limit-preview { font-size: 11px; color: #888; margin-left: 8px; white-space: nowrap; font-style: italic; }
            .job-form-modal .source-limit-toggle-btn { background-color: #444; border: 1px solid #555; color: #b3b3b3; padding: 0 10px; height: 24px; border-radius: 4px; font-size: 11px; font-weight: 700; cursor: pointer; margin-right: 5px; transition: all 0.2s; }
            .job-form-modal .source-limit-toggle-btn:hover { background-color: #555; color: white; }
            .job-form-modal .source-limit-toggle-btn.active { background-color: #fff; color: black; }
            .job-form-modal .target-mode-segmented { display: grid; grid-template-columns: 1fr 1fr; background-color: #181818; border: 1px solid #444; border-radius: 16px; padding: 2px; gap: 2px; flex-shrink: 0; }
            .job-form-modal .target-mode-btn { background: transparent; border: none; color: #b3b3b3; padding: 4px 10px; font-size: 12px; font-weight: 600; border-radius: 14px; cursor: pointer; transition: background-color 0.15s ease, color 0.15s ease; white-space: nowrap; }
            .job-form-modal .target-mode-btn:hover { color: #ffffff; }
            .job-form-modal .target-mode-btn.active { background-color: #1ED760; color: #000000; }
            .job-form-modal .target-linked-card { display: flex; align-items: center; gap: 10px; background-color: #353535; border: 1px solid #4a4a4a; padding: 8px 10px; border-radius: 6px; margin-bottom: 12px; }
            .job-form-modal .target-linked-card.deleted { background-color: #431919; border-color: #7a2e2e; }
            .job-form-modal .target-change-btn { background-color: rgba(255,255,255,0.12); border: 1px solid #666; color: #ffffff; border-radius: 14px; padding: 4px 10px; font-size: 12px; font-weight: 500; cursor: pointer; flex-shrink: 0; transition: background-color 0.15s ease; }
            .job-form-modal .target-change-btn:hover { background-color: rgba(255,255,255,0.22); }
            .job-form-modal .target-select-empty-btn { width: 100%; background-color: rgba(255,255,255,0.06); border: 1px dashed #666; color: #e0e0e0; border-radius: 6px; padding: 10px; font-size: 13px; font-weight: 500; cursor: pointer; margin-bottom: 12px; transition: background-color 0.15s ease, border-color 0.15s ease; }
            .job-form-modal .target-select-empty-btn:hover { background-color: rgba(255,255,255,0.12); border-color: #1ED760; color: #ffffff; }
            @keyframes fadeIn { from { opacity: 0; transform: scale(0.99); } to { opacity: 1; transform: scale(1); } }
            .job-form-modal { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; width: 100%; overflow: hidden; animation: fadeIn 0.2s ease; }
            @media (max-width: 950px) {
              .job-form-layout-container { flex-direction: column; }
            }
            @media (max-width: 560px) {
              .job-form-modal .sp-dp-header { padding-left: 20px; padding-right: 20px; }
              .job-form-modal .sp-dp-main-section { padding-left: 20px; padding-right: 20px; }
              .job-form-modal .sp-dp-footer { padding-left: 20px; padding-right: 20px; }
              .job-form-modal .setting-row { flex-wrap: wrap; }
              .job-form-modal .form-select { width: 100%; flex-shrink: 1; }
              .job-form-modal .target-mode-segmented { max-width: 100%; }
              .job-form-modal .schedule-select-col { width: 100%; align-items: stretch !important; }
            }
            @media (max-height: 560px) {
              .job-form-modal .sp-dp-header { padding-top: 16px; padding-bottom: 12px; }
              .job-form-modal .sp-dp-header h1 { font-size: 21px !important; }
              .job-form-modal .sp-dp-main-section { padding-top: 16px; padding-bottom: 20px; }
              .job-form-modal .sp-dp-footer { padding-top: 14px; padding-bottom: 14px; }
            }
          </style>
            <div class="job-form-modal">
                <div class="sp-dp-header">
                    <h1 style="font-size: 26px; font-weight: 700; color: white;">${isEditing ? 'Edit' : 'New'} Dynamic Playlist</h1>
                    <button id="closeDynamicPlaylistModal" aria-label="Close" class="sp-dp-close-btn">
                        ${closeModalIcon18Svg}
                    </button>
                </div>
                <div class="sp-dp-main-section">
                    <div class="job-form-layout-container">
                        <div class="job-form-left-column">
                            <div class="card">
                                <div class="card-title">Sources</div>
                                <div id="source-list-container"></div>
                                <div id="source-error-message" style="display: none;"></div>
                                <div class="source-actions-container">
                                    <button id="add-source-btn" class="main-buttons-button main-button-secondary">+ Add Source</button>
                                    <button id="clear-sources-btn" class="main-buttons-button main-button-secondary">Clear</button>
                                </div>
                                <div style="border-top: 1px solid #3e3e3e; margin: 20px 0 4px;"></div>
                                <div class="setting-row" style="margin-top: 15px;">
                                    <span class="description">
                                        Limit tracks per source
                                        <span class="tooltip-container">
                                            ${infoIconSvg}
                                            <span class="custom-tooltip">Set a limit of random tracks to pull from each source, ensuring fresh content on every update.</span>
                                        </span>
                                    </span>
                                    <label class="switch"><input type="checkbox" id="limit-tracks-toggle" ${limitEnabled ? 'checked' : ''}><span class="sliderx"></span></label>
                                </div>
                                <div style="border-top: 1px solid #3e3e3e; margin: 16px 0 12px;"></div>
                                <div class="setting-row" style="margin-top: 0; margin-bottom: 12px;">
                                    <span class="description">
                                        Target Playlist
                                        <span class="tooltip-container">
                                            ${infoIconSvg}
                                            <span class="custom-tooltip">Create a brand-new playlist, or link to an existing playlist you own to update it in-place without changing its Spotify URL.</span>
                                        </span>
                                    </span>
                                    <div class="target-mode-segmented" id="target-mode-control">
                                        <button type="button" class="target-mode-btn ${targetMode === 'new' ? 'active' : ''}" data-mode="new">Create New</button>
                                        <button type="button" class="target-mode-btn ${targetMode === 'existing' ? 'active' : ''}" data-mode="existing">Modify Existing</button>
                                    </div>
                                </div>
                                <div id="target-existing-container" style="display: ${targetMode === 'existing' ? 'block' : 'none'};"></div>
                                <div>
                                    <label id="playlist-name-label" for="playlist-name-input" style="display: block; color: #b3b3b3; font-size: 14px; margin-bottom: 8px;">${targetMode === 'existing' ? 'Target Playlist Name' : 'New Playlist Name'}</label>
                                    <input type="text" id="playlist-name-input" value="" style="width: 100%; background-color: #3e3e3e; border: 1px solid #3e3e3e; border-radius: 4px; padding: 8px 12px; color: white; box-sizing: border-box;">
                                </div>
                            </div>
                        </div>
                        <div class="job-form-right-column">
                        <div class="card">
                            <div class="card-title">Configuration</div>
                            <div class="setting-row">
                                <span class="description">Update Behavior</span>
                                <select id="update-mode-select" class="form-select">
                                    <option value="replace">Replace All Tracks</option>
                                    <option value="merge">Add New Tracks & Re-sort All</option>
                                    <option value="append">Add New Tracks to Top</option>
                                </select>
                            </div>
                            <div class="setting-row" id="sort-type-row">
                                <span class="description">Sort Method</span>
                                <select id="sort-type-select" class="form-select">${sortOptions}</select>
                            </div>
                            <div class="setting-row" id="sort-direction-row">
                                <span class="description">Sort Direction</span>
                                <select id="sort-direction-select" class="form-select">
                                    <option value="standard" ${sortDirection !== 'reversed' ? 'selected' : ''}>Standard</option>
                                    <option value="reversed" ${sortDirection === 'reversed' ? 'selected' : ''}>Reversed</option>
                                </select>
                            </div>
                            <div class="setting-row" style="align-items: start;">
                                <span class="description" style="padding-top: 8px;">Update Schedule</span>
                                <div class="schedule-select-col" style="display: flex; flex-direction: column; align-items: flex-end; min-width: 0; max-width: 100%;">
                                    <select id="schedule-select" class="form-select">
                                        <option value="manual" ${schedule === 'manual' ? 'selected' : ''}>Manual Only</option>
                                        <option value="10800000" ${schedule === '10800000' ? 'selected' : ''}>Every 3 Hours</option>
                                        <option value="21600000" ${schedule === '21600000' ? 'selected' : ''}>Every 6 Hours</option>
                                        <option value="43200000" ${schedule === '43200000' ? 'selected' : ''}>Every 12 Hours</option>
                                        <option value="86400000" ${schedule === '86400000' ? 'selected' : ''}>Daily</option>
                                        <option value="172800000" ${schedule === '172800000' ? 'selected' : ''}>Every 2d</option>
                                        <option value="604800000" ${schedule === '604800000' ? 'selected' : ''}>Weekly</option>
                                        <option value="2592000000" ${schedule === '2592000000' ? 'selected' : ''}>Monthly</option>
                                        <option disabled>- Release Day Schedules -</option>
                                        <option value="release-weekly" ${schedule === 'release-weekly' ? 'selected' : ''}>Weekly (on Friday)</option>
                                        <option value="release-every-two-weeks" ${schedule === 'release-every-two-weeks' ? 'selected' : ''}>Every Two Weeks (on Friday)</option>
                                        <option value="release-monthly" ${schedule === 'release-monthly' ? 'selected' : ''}>Monthly (on a Friday)</option>
                                        <option disabled>- Custom Schedules -</option>
                                        ${customOptions}
                                    </select>
                                    ${CUSTOM_SCHEDULE_PICKER_HTML}
                                </div>
                            </div>
                        </div>
                        <div class="card">
                            <div class="card-title">Track Filtering</div>
                            <div class="setting-row">
                                <span class="description">
                                    Apply filters to source tracks
                                    <span class="tooltip-container">
                                        ${infoIconSvg}
                                        <span class="custom-tooltip">Configure advanced filters for tracks from your sources.</span>
                                    </span>
                                </span>
                                <button id="configure-filters-btn" class="main-buttons-button main-button-secondary" style="padding: 6px 25px; border-radius: 20px; border: 1px solid #666; cursor: pointer; color: white; font-weight: 500; font-size: 12px; transition: background-color 0.1s ease, border-color 0.1s ease;">Configure</button>
                            </div>
                            <div class="setting-row" style="margin-top: 12px;">
                                <span class="description">
                                    Apply genre filter to tracks
                                    <span class="tooltip-container">
                                        ${infoIconSvg}
                                        <span class="custom-tooltip">Filter tracks based on genres. Can exclude or require specific genres.</span>
                                    </span>
                                </span>
                                <button id="configure-genres-btn" class="main-buttons-button main-button-secondary" style="padding: 6px 32px; border-radius: 20px; border: 1px solid #666; cursor: pointer; color: white; font-weight: 500; font-size: 12px; transition: background-color 0.1s ease, border-color 0.1s ease;">Genres</button>
                            </div>
                        </div>
                            <div class="card">
                                <div class="card-title">Settings</div>
                                    <div class="setting-row">
                                    <span class="description">Deduplicate tracks</span>
                                    <label class="switch"><input type="checkbox" id="deduplicate-toggle" ${currentDeduplicate ? 'checked' : ''}><span class="sliderx"></span></label>
                                </div>
                                <div class="setting-row" id="update-source-row">
                                    <span class="description">
                                        Always update from original source
                                        <span class="tooltip-container">
                                            ${infoIconSvg}
                                            <span class="custom-tooltip">Enabled: Fetches fresh tracks from the source(s) for each update.<br><br>Disabled: Only re-sorts the tracks already inside this dynamic playlist.</span>
                                        </span>
                                    </span>
                                    <label class="switch"><input type="checkbox" id="update-source-toggle" ${currentUpdateFromSource ? 'checked' : ''}><span class="sliderx"></span></label>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="sp-dp-footer">
                    <div class="form-actions">
                        <button id="cancel-job-btn" class="main-button-secondary" style="padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; cursor: pointer; border: none;">Cancel</button>
                        <button id="save-job-btn" class="main-button-primary" style="padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; cursor: pointer; border: none;">${isEditing ? 'Save Changes' : 'Save & Create'}</button>
                    </div>
                </div>
            </div>
        `
}
