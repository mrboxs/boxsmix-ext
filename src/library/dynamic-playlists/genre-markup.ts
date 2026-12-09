import { closeIconSmall2Svg, infoIconSvg } from '../icons.ts'

export function genreFilterMarkup({
	settingsIcon,
	hasDetectedGenres,
	matchAllGenres,
	groupGenres,
	filterNoise,
}: {
	settingsIcon: string
	hasDetectedGenres: boolean
	matchAllGenres?: boolean
	groupGenres: boolean
	filterNoise: boolean
}) {
	return `
            <style>
              :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; height: 100%; }
              *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
              .modal-header { padding: 32px 32px 16px; border: none; display: flex; justify-content: space-between; align-items: center; flex-shrink: 0; }
              .modal-title { font-size: 24px; font-weight: 700; color: white; }
              .scan-banner { background-color: #2a2a2a; padding: 12px 24px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; border-bottom: 1px solid #333; transition: opacity 0.3s ease; flex-shrink: 0; }
              .scan-text { color: #b3b3b3; font-size: 14px; }
              .scan-btn { background-color: #1ED760; color: black; border: none; padding: 6px 16px; border-radius: 20px; font-weight: 600; font-size: 13px; cursor: pointer; transition: background-color 0.1s; flex-shrink: 0; }
              .scan-btn:hover { background-color: #3BE377; }
              .scan-btn:disabled { background-color: #555; color: #888; cursor: default; }
              .modal-content { padding: 20px 32px; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; overflow-x: hidden; scrollbar-width: thin; scrollbar-color: #555 transparent; }
              .modal-content::-webkit-scrollbar { width: 8px; }
              .modal-content::-webkit-scrollbar-thumb { background-color: #555; border-radius: 4px; }
              .search-container { position: relative; margin-bottom: 16px; }
              .search-bar { width: 100%; padding: 10px 16px; background-color: #333; border: 1px solid #333; border-radius: 8px; color: white; font-size: 14px; box-sizing: border-box; }
              .search-bar:focus { border-color: #555; outline: none; }
              .settings-row { display: flex; gap: 20px; margin-bottom: 16px; align-items: center; }
              .switch-label { color: #ccc; font-size: 14px; display: flex; align-items: center; gap: 8px; cursor: pointer; }
              .switch { position: relative; display: inline-block; width: 36px; height: 20px; }
              .switch input { opacity: 0; width: 0; height: 0; }
              .slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; transition: .2s; border-radius: 20px; }
              .slider:before { position: absolute; content: ""; height: 16px; width: 16px; left: 2px; bottom: 2px; background-color: white; transition: .2s; border-radius: 50%; }
              input:checked + .slider { background-color: #1ED760; }
              input:checked + .slider:before { transform: translateX(16px); }
              .genre-list-container { position: relative; flex: 1 1 auto; min-height: 140px; overflow-y: auto; overflow-x: hidden; overflow-anchor: none; padding-right: 8px; scrollbar-width: thin; scrollbar-color: #555 transparent; transform: translateZ(0); backface-visibility: hidden; }
              .genre-list-container::-webkit-scrollbar { width: 8px; }
              .genre-list-container::-webkit-scrollbar-thumb { background-color: #555; border-radius: 4px; }
              .dgf-virtual-spacer { position: relative; width: 100%; }
              .dgf-virtual-item { position: absolute; left: 0; width: 100%; box-sizing: border-box; }
              .dgf-virtual-row { display: flex; align-items: center; gap: 8px; }
              .genre-section-title { color: #888; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; display: flex; align-items: center; height: 26px; margin: 0; }
              .genre-button { background-color: #333; color: #ddd; padding: 6px 12px; border-radius: 16px; border: none; font-size: 13px; cursor: pointer; display: flex; align-items: center; gap: 6px; flex-shrink: 0; white-space: nowrap; transition: all 0.1s; }
              .genre-button > * { pointer-events: none; }
              .genre-button.selected { background-color: #1ED760; color: black; }
              .genre-button.excluded { background-color: #a92121; color: white; }
              .genre-button.has-count { padding: 4px 6px 4px 10px; }
              .genre-parent-tag { font-size: 11px; font-weight: 400; color: #9e9e9e; background: rgba(255, 255, 255, 0.08); padding: 1px 6px; border-radius: 8px; white-space: nowrap; flex-shrink: 0; }
              .genre-button.selected .genre-parent-tag { color: rgba(0, 0, 0, 0.75); background: rgba(0, 0, 0, 0.15); }
              .genre-button.excluded .genre-parent-tag { color: rgba(255, 255, 255, 0.85); background: rgba(0, 0, 0, 0.25); }
              .genre-count-badge { background-color: rgba(255, 255, 255, 0.1); color: #e0e0e0; padding: 3px 9px; border-radius: 12px; font-size: 12px; font-weight: 400; min-width: 16px; text-align: center; }
              .genre-button.selected .genre-count-badge { background-color: rgba(0, 0, 0, 0.2); color: #000; }
              .genre-button.excluded .genre-count-badge { background-color: rgba(255, 255, 255, 0.2); color: #fff; }
              .modal-footer { padding: 16px 32px; border-top: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; flex-shrink: 0; }
              @media (max-height: 560px) {
                .modal-header { padding-top: 16px; padding-bottom: 10px; }
                .top-right-controls { top: 12px; right: 18px; }
                .scan-banner { padding-top: 8px; padding-bottom: 8px; }
                .modal-content { padding-top: 12px; padding-bottom: 12px; }
                .modal-footer { padding-top: 10px; padding-bottom: 10px; }
              }
              .genre-stats-footer { display: flex; gap: 20px; }
              .footer-buttons { display: flex; gap: 12px; }
              .stat-item { color: #b3b3b3; font-size: 14px; }
              .btn-secondary { background: transparent; border: 1px solid #666; color: white; padding: 8px 20px; border-radius: 20px; font-weight: 600; cursor: pointer; }
              .btn-secondary:hover { border-color: white; }
              .btn-primary { background-color: #1ED760; border: none; color: black; padding: 8px 24px; border-radius: 20px; font-weight: 600; cursor: pointer; }
              .btn-primary:hover { background-color: #3BE377; }
              .no-results { color: #666; font-style: italic; font-size: 13px; width: 100%; text-align: center; padding: 8px; }
              .tooltip-container { position: relative; display: inline-block; vertical-align: middle; }
              .custom-tooltip { display: none; visibility: hidden; position: absolute; z-index: 10000; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 14px; max-width: min(240px, 75vw); width: max-content; bottom: 100%; left: 50%; transform: translateX(-50%); margin-bottom: 5px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); line-height: 1.4; word-wrap: break-word; text-align: left; pointer-events: none; }
              .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: 50%; margin-left: -5px; border-width: 5px; border-style: solid; border-color: #373737 transparent transparent transparent; }
              .tooltip-container:hover .custom-tooltip { display: block; visibility: visible; }
              .top-right-controls { position: absolute; top: 20px; right: 25px; display: flex; gap: 8px; z-index: 10; }
              .top-icon-btn { background: rgba(0,0,0,0.3) !important; border: 1px solid rgba(255,255,255,0.1) !important; border-radius: 50% !important; width: 32px !important; height: 32px !important; color: white !important; cursor: pointer !important; display: flex !important; align-items: center !important; justify-content: center !important; transition: background 0.2s, border-color 0.2s; backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); padding: 0 !important; margin: 0 !important; line-height: 0 !important; font-size: 0 !important; box-sizing: border-box !important; }
              .top-icon-btn:hover { background: rgba(255,255,255,0.15) !important; border-color: rgba(255,255,255,0.3) !important; }
              .top-icon-btn svg { display: block !important; margin: 0 !important; padding: 0 !important; transform: none !important; }
              #close-modal-btn svg { width: 17px !important; height: 17px !important; }
              #gfSettingsBtnDynamic svg { width: 19px !important; height: 19px !important; }
            </style>
            <div style="position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; width: 100%;">
            <div class="top-right-controls">
                <button id="gfSettingsBtnDynamic" class="top-icon-btn" title="Filter Settings">${settingsIcon}</button>
                <button id="close-modal-btn" class="top-icon-btn" title="Close">${closeIconSmall2Svg}</button>
            </div>
            <div class="modal-header">
                <span class="modal-title">Genre Filter</span>
            </div>
            <div class="scan-banner" style="">
                <span class="scan-text" id="scan-status-text">${hasDetectedGenres ? 'Showing saved genres. Scan sources to update counts.' : "Showing common genres. Click 'Scan Sources' to see actual genres from your sources."}</span>
                <button class="scan-btn" id="scan-sources-btn">Scan Sources</button>
            </div>
            <div class="modal-content">
                <div style="margin-bottom: 8px; font-size: 13px; color: #b3b3b3;">💡 Left-click to include • Right-click to exclude</div>
                <div class="search-container">
                    <input type="text" class="search-bar" placeholder="Search genres...">
                </div>
                <div class="settings-row" style="flex-wrap: wrap;">
                    <label class="switch-label">
                        <div class="switch"><input type="checkbox" id="match-all-toggle" ${matchAllGenres ? 'checked' : ''}><span class="slider"></span></div>
                        Match All Selected
                        <span class="tooltip-container">
                            ${infoIconSvg}
                            <span class="custom-tooltip">Only includes tracks that match every selected genre.</span>
                        </span>
                    </label>
                    <label class="switch-label">
                        <div class="switch"><input type="checkbox" id="group-genres-toggle" ${groupGenres ? 'checked' : ''}><span class="slider"></span></div>
                        Group Similar Genres
                        <span class="tooltip-container">
                            ${infoIconSvg}
                            <span class="custom-tooltip">Groups micro-genres and regional variations into main genres (e.g. 'bedroom pop' → 'indie pop'). Specific subgenres can still be found and selected by searching.</span>
                        </span>
                    </label>
                    <label class="switch-label">
                        <div class="switch"><input type="checkbox" id="filter-noise-toggle" ${filterNoise ? 'checked' : ''}><span class="slider"></span></div>
                        Filter Noise Tags
                        <span class="tooltip-container">
                            ${infoIconSvg}
                            <span class="custom-tooltip">Filters out noise and mood descriptors, keeping only valid genres.</span>
                        </span>
                    </label>
                </div>
                <div class="genre-list-container">
                    <div class="dgf-virtual-spacer" id="dgf-virtual-spacer"></div>
                </div>
            </div>
            <div class="modal-footer">
                <div class="genre-stats-footer"></div>
                <div class="footer-buttons">
                    <button class="btn-secondary" id="cancel-btn">Cancel</button>
                    <button class="btn-primary" id="save-btn">Save Filter</button>
                </div>
            </div>
            </div>
        `
}
