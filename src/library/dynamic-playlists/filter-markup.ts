import {
	calendarIconSvg,
	clearIconSVG,
	infoIconSvg,
	loadIconSVG,
	saveIconSVG,
} from '../icons.ts'

export function filterMarkup(
	likedFilterMode: string,
	followedFilterMode: string
) {
	return `
          <style>
            :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
            *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
            .sp-filter-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; padding: 20px 32px 12px; border-bottom: 1px solid #282828; flex-shrink: 0; }
            .sp-filter-title { margin: 0; }
            .sp-filter-main-section { padding: 16px 32px !important; overflow-y: auto; flex: 1; min-height: 0; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
            .sp-filter-main-section::-webkit-scrollbar { width: 8px; }
            .sp-filter-main-section::-webkit-scrollbar-track { background: transparent; }
            .sp-filter-main-section::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .filter-modal-layout { display: grid; grid-template-columns: 1.1fr 1fr; gap: 25px; }
            .settings-column { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
            @media (max-width: 950px) {
              .filter-modal-layout { grid-template-columns: 1fr; }
              .numeric-filters-wrapper { max-height: none; overflow-y: visible; }
          }
          @media (max-width: 580px) {
              .sp-filter-header { padding: 16px 20px 12px; }
              .sp-filter-main-section { padding: 14px 20px !important; }
              .sp-filter-footer { padding: 14px 20px !important; }
              .setting-row { flex-wrap: wrap; }
              .segmented-control { width: 100%; }
              .keyword-filter-container { flex-direction: column; }
              .filter-mode-container { flex-wrap: wrap; gap: 8px; }
          }
            .settings-wrapper { background-color: #1c1c1c; border-radius: 20px; padding: 20px; position: relative; }
            .settings-wrapper.disabled > *:not(.settings-title-wrapper) { opacity: 0.5; pointer-events: none; }
            .settings-wrapper.disabled .settings-title-wrapper { opacity: 1; pointer-events: all; }
            .settings-wrapper.disabled #keywordFilterToggle { pointer-events: all; }
            .settings-title { color: white; font-weight: bold; font-size: 15px; margin-bottom: 5px; }
            .settings-title-wrapper { display: flex; justify-content: space-between; width: 100%; margin-bottom: 8px; }
            .filter-mode-radio-group { display: flex; align-items: center; gap: 16px; margin: 10px 0; }
            .radio-button-container { display: flex; align-items: center; gap: 8px; cursor: pointer; }
            .radio-button { width: 16px; height: 16px; border: 2px solid #b3b3b3; border-radius: 50%; display: flex; padding: 2px; }
            .radio-button input { display: none; }
            .radio-button-inner { width: 8px; height: 8px; background-color: #1DB954; border-radius: 50%; display: none; }
            .radio-button input:checked + .radio-button-inner { display: block; }
            .radio-label { color: #b3b3b3; font-size: 13px; }
            .radio-button-container:hover .radio-button, .radio-button-container:hover .radio-label { color: #ffffff; border-color: #ffffff; }
            .keyword-filter-container { display: flex; gap: 15px; width: 100%; }
            .filter-group { flex: 1; display: flex; flex-direction: column; gap: 12px; }
            .filter-group-header { display: flex; align-items: center; gap: 8px; height: 20px; justify-content: space-between; }
            .filter-group-title { color: #fff; font-size: 13px; font-weight: 500; }
            .toggle-group { display: flex; gap: 5px; align-items: center; }
            .filter-mode-toggle-label { color: #b3b3b3; font-size: 13px; }
            .keyword-input-container { position: relative; display: flex; flex-direction: column; background: #282828; border-radius: 6px; min-height: 96px; max-height: 96px; width: 100%; }
            .keyword-tags-container { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px; overflow-y: auto; flex-grow: 1; scrollbar-width: thin; scrollbar-color: #ffffff40 transparent; }
            .keyword-input-wrapper { position: relative; padding: 3px; border-top: 1px solid #444; background: #313131; border-bottom-left-radius: 6px; border-bottom-right-radius: 6px; display: flex; align-items: center; }
            .keyword-input { background: none; border: none; color: white; padding: 4px; width: 100%; height: 24px; margin: 0; flex: 1; min-width: 0; }
            .keyword-input:focus { outline: none; }
            .keyword-actions-container { display: flex; margin-left: auto; flex-shrink: 0; }
            .keyword-action-button { background-color: transparent; border: none; color: white; padding: 2px 7px; border-radius: 12px; font-size: 12px; cursor: pointer; transition: background-color 0.2s ease; height: 24px; white-space: nowrap; }
            .keyword-action-button:hover { background-color: #484848; }
            .keyword-action-button svg { width: 14px; height: 14px; fill: #fff; display: block; margin: 0 auto; }
            .keyword-tag { display: inline-flex; align-items: center; background: #383838; border-radius: 12px; padding: 2px 8px; color: white; font-size: 12px; white-space: nowrap; flex-shrink: 0; height: 24px; }
            .keyword-tag-remove { margin-left: 4px; cursor: pointer; color: #ccc; font-size: 14px; }
            .setting-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 6px 0; }
            .numeric-filters-wrapper .setting-row { padding: 4px 0; }
            .setting-row .description { color: #c1c1c1; }
            .setting-row.disabled .description { color: rgba(193, 193, 193, 0.5); }
            .setting-row.disabled .description svg { opacity: 0.4 !important; }
            .range-input-group { display: flex; align-items: center; gap: 6px; }
            .range-input { width: 100px; height: 28px; padding: 4px 6px; border-radius: 4px; border: 1px solid #444; background: #282828; color: white; text-align: center; font-size: 13px; }
            .range-input:focus { outline: none; border-color: #1ED760; }
            .tooltip-container { position: relative; display: inline-block; vertical-align: middle; }
            .custom-tooltip { display: none; visibility: hidden; position: absolute; z-index: 2008; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 13px; max-width: min(270px, 75vw); width: max-content; bottom: 100%; left: -10px; margin-bottom: 6px; box-shadow: 0 4px 12px rgba(0,0,0,0.4); line-height: 1.4; word-wrap: break-word; text-align: left; pointer-events: none; }
            .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: var(--arrow-left, 17px); transform: translateX(-50%); border-width: 5px; border-style: solid; border-color: #373737 transparent transparent transparent; }
            .custom-tooltip.tooltip-bottom { margin-bottom: 0; margin-top: 6px; }
            .custom-tooltip.tooltip-bottom::after { top: auto; bottom: 100%; border-color: transparent transparent #373737 transparent; }
            .tooltip-container:hover .custom-tooltip { display: block; visibility: visible; }
            .switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
            .switch input { opacity: 0; width: 0; height: 0; }
            .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
            .sliderx:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
            input:checked + .sliderx { background-color: #1DB954; }
            input:checked + .sliderx:before { transform: translateX(16px); }
            .sp-filter-btn-primary { background-color: #1ED760; color: black; transition: background-color 0.1s ease; border: none; cursor: pointer; }
            .sp-filter-btn-primary:hover { background-color: #3BE377; }
            .sp-filter-btn-secondary { background-color: #333333; color: white; transition: background-color 0.1s ease; border: none; cursor: pointer; }
            .sp-filter-btn-secondary:hover { background-color: #444444; }
            .segmented-control { display: grid; grid-template-columns: 55px 1fr 1fr; background-color: #454545; border-radius: 4px; padding: 1px; width: 315px; max-width: 100%; flex-shrink: 0; gap: 1px; }
            .segment-btn { background: #282828; border: none; color: #b3b3b3; padding: 4px 2px; font-size: 11px; font-weight: 500; cursor: pointer; border-radius: 0; transition: background-color 0.2s, color 0.2s; display: flex; align-items: center; justify-content: center; width: 100%; text-transform: uppercase; }
            .segment-btn:first-child { border-top-left-radius: 4px; border-bottom-left-radius: 4px; }
            .segment-btn:last-child { border-top-right-radius: 4px; border-bottom-right-radius: 4px; }
            .segment-btn:hover { color: white; background-color: #333; }
            .segment-btn.active { background-color: #555; color: white; font-weight: 700; }
            .segment-btn.active[data-value="require"], .segment-btn.active[data-value="exclude"] { background-color: #1ED760; color: black; }
            .setting-row.disabled .segmented-control, .setting-row.disabled .range-input-group { opacity: 0.5; pointer-events: none; }
            .numeric-filters-wrapper { padding: 16px 20px; overflow-y: auto; overflow-x: hidden; max-height: max(240px, calc(92vh - 180px)); scrollbar-width: thin; scrollbar-color: #535353 transparent; }
            .numeric-filters-wrapper::-webkit-scrollbar { width: 6px; }
            .numeric-filters-wrapper::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .numeric-filters-wrapper::-webkit-scrollbar-track { background: transparent; margin: 10px 0; }
            .summary-content { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; align-content: flex-start; flex: 1; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #535353 transparent; padding-right: 4px; min-height: 26px; }
            .summary-content::-webkit-scrollbar { width: 6px; }
            .summary-content::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .summary-content::-webkit-scrollbar-track { background: transparent; margin: 4px 0; }
            .summary-badge { background-color: rgba(30, 215, 96, 0.15); color: #1ED760; border: 1px solid rgba(30, 215, 96, 0.3); padding: 4px 10px; border-radius: 12px; font-size: 12px; font-weight: 600; white-space: nowrap; display: inline-flex; align-items: center; }
            #load-preset-btn, #save-preset-btn { transition: all 0.2s ease !important; }
            #load-preset-btn:hover, #save-preset-btn:hover { background-color: #333 !important; border-color: #fff !important; }
            .date-input-wrapper { position: relative; display: flex; align-items: center; width: 100px; }
            .date-input-wrapper .range-input { width: 100%; padding-right: 24px; text-align: left; padding-left: 6px; font-size: 12px; }
            .date-picker-hidden { position: absolute; right: 15px; top: 50%; width: 1px; height: 1px; opacity: 0; pointer-events: none; border: none; padding: 0; z-index: -1; }
            .date-icon-btn { position: absolute; right: 2px; color: #b3b3b3; display: flex; align-items: center; justify-content: center; z-index: 2; background: none; border: none; cursor: pointer; padding: 4px; transition: color 0.2s; }
            .date-icon-btn:hover { color: white; }
          </style>
          <div class="sp-filter-header">
              <h1 class="sp-filter-title"><span style='font-size: 25px;'>Track Filtering Options</span></h1>
              <div class="preset-actions" style="display: flex; gap: 8px;">
                  <button id="load-preset-btn" style="padding: 6px 16px; border-radius: 20px; font-weight: 550; font-size: 12px; cursor: pointer; border: 1px solid #666; background: transparent; color: white;">Load Preset</button>
                  <button id="save-preset-btn" style="padding: 6px 16px; border-radius: 20px; font-weight: 550; font-size: 12px; cursor: pointer; border: 1px solid #666; background: transparent; color: white;">Save Preset</button>
              </div>
          </div>
          <div class="sp-filter-main-section">
            <div class="filter-modal-layout">
              <div class="settings-column">
                  <div class="settings-wrapper">
                      <div class="settings-title" style="margin-bottom: 12px;">Track Status</div>
                      <div class="setting-row">
                          <span class="description">Liked Status</span>
                          <div class="segmented-control" id="liked-filter-control">
                              <button class="segment-btn ${likedFilterMode === 'all' ? 'active' : ''}" data-value="all">Any</button>
                              <button class="segment-btn ${likedFilterMode === 'exclude' ? 'active' : ''}" data-value="exclude">Exclude Liked</button>
                              <button class="segment-btn ${likedFilterMode === 'require' ? 'active' : ''}" data-value="require">Only Liked</button>
                          </div>
                      </div>
                      <div class="setting-row">
                          <span class="description">Followed Artist</span>
                          <div class="segmented-control" id="followed-filter-control">
                              <button class="segment-btn ${followedFilterMode === 'all' ? 'active' : ''}" data-value="all">Any</button>
                              <button class="segment-btn ${followedFilterMode === 'exclude' ? 'active' : ''}" data-value="exclude">Exclude Followed</button>
                              <button class="segment-btn ${followedFilterMode === 'require' ? 'active' : ''}" data-value="require">Only Followed</button>
                          </div>
                      </div>
                  </div>

                  <div class="settings-wrapper">
                      <div class="settings-title-wrapper">
                          <div class="settings-title">Keyword Filters</div>
                          <label class="switch"><input type="checkbox" id="keywordFilterToggle"><span class="sliderx"></span></label>
                      </div>
                      <div class="filter-mode-container" style="display: flex; justify-content: space-between; align-items: center; width: 100%; margin-bottom: 10px;">
                          <div class="filter-mode-radio-group">
                              <div class="filter-mode-title" style="color: #fff; font-size: 13px; font-weight: 500; margin-right: 8px;">Mode:</div>
                              <label class="radio-button-container"><span class="radio-button"><input type="radio" name="filterMode" value="exclude"><span class="radio-button-inner"></span></span><span class="radio-label">Exclude</span></label>
                              <label class="radio-button-container"><span class="radio-button"><input type="radio" name="filterMode" value="keep"><span class="radio-button-inner"></span></span><span class="radio-label">Keep</span></label>
                          </div>
                          <div style="display: flex; align-items: center; gap: 8px;">
                              <span class="filter-mode-title" style="color: #fff; font-size: 13px; font-weight: 500;">Match Whole Word:</span>
                              <label class="switch"><input type="checkbox" id="matchWholeWordToggle"><span class="sliderx"></span></label>
                          </div>
                      </div>
                      <div class="keyword-filter-container">
                          <div class="filter-group">
                              <div class="filter-group-header">
                                  <span class="filter-group-title">T/A</span>
                                  <div class="toggle-group">
                                      <span class="filter-mode-toggle-label">Title</span>
                                      <label class="switch"><input type="checkbox" id="titleToggle" checked><span class="sliderx"></span></label>
                                      <span class="filter-mode-toggle-label" style="margin-left:4px;">Album</span>
                                      <label class="switch"><input type="checkbox" id="albumToggle" checked><span class="sliderx"></span></label>
                                  </div>
                              </div>
                              <div class="keyword-input-container" id="titleAlbumKeywords">
                                  <div class="keyword-tags-container"></div>
                                  <div class="keyword-input-wrapper">
                                      <input type="text" class="keyword-input" placeholder="Add keywords...">
                                      <div class="keyword-actions-container">
                                          <button class="keyword-action-button keyword-save-button" title="Save Keywords">${saveIconSVG}</button>
                                          <button class="keyword-action-button keyword-load-button" title="Load Keywords">${loadIconSVG}</button>
                                          <button class="keyword-action-button keyword-remove-all-button" title="Clear Keywords">${clearIconSVG}</button>
                                      </div>
                                  </div>
                              </div>
                          </div>
                          <div class="filter-group">
                              <div class="filter-group-header">
                                  <span class="filter-group-title">Artists</span>
                                  <div class="toggle-group">
                                      <label class="switch"><input type="checkbox" id="artistToggle" checked><span class="sliderx"></span></label>
                                  </div>
                              </div>
                              <div class="keyword-input-container" id="artistKeywords">
                                  <div class="keyword-tags-container"></div>
                                  <div class="keyword-input-wrapper"><input type="text" class="keyword-input" placeholder="Add keywords..."></div>
                              </div>
                          </div>
                      </div>
                  </div>

                  <div class="settings-wrapper" style="flex: 1; display: flex; flex-direction: column; min-height: 0;">
                      <div class="settings-title" style="margin-bottom: 12px; flex-shrink: 0;">Active Filters</div>
                      <div id="filter-summary-content" class="summary-content"></div>
                  </div>
              </div>

              <div class="settings-column">
                  <div class="settings-wrapper numeric-filters-wrapper">
                      <div class="settings-title" style="margin-bottom: 12px;">Numeric Range Filters (Leave blank to ignore)</div>

                      <div class="setting-row">
                          <span class="description">Global Play Count</span>
                          <div class="range-input-group">
                              <input type="number" id="filter-min-playcount" class="range-input" placeholder="Min" step="1000"> -
                              <input type="number" id="filter-max-playcount" class="range-input" placeholder="Max" step="1000">
                          </div>
                      </div>




                      <div class="setting-row">
                          <span class="description">Track Duration (Seconds)</span>
                          <div class="range-input-group">
                              <input type="number" id="filter-min-duration" class="range-input" placeholder="Min"> -
                              <input type="number" id="filter-max-duration" class="range-input" placeholder="Max">
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">
                              Release Date
                              <span class="tooltip-container">
                                  ${infoIconSvg}
                                  <span class="custom-tooltip">Filter by exact date (YYYY-MM-DD), month (YYYY-MM), or year (YYYY). Slashes (/) are also supported. Use the calendar icon to pick a date.</span>
                              </span>
                          </span>
                          <div class="range-input-group">
                              <div class="date-input-wrapper">
                                  <input type="text" id="filter-min-year" class="range-input" placeholder="Min" autocomplete="off">
                                  <input type="date" class="date-picker-hidden" id="min-date-picker">
                                  <button class="date-icon-btn" id="min-date-btn" title="Pick Date">${calendarIconSvg}</button>
                              </div>
                              -
                              <div class="date-input-wrapper">
                                  <input type="text" id="filter-max-year" class="range-input" placeholder="Max" autocomplete="off">
                                  <input type="date" class="date-picker-hidden" id="max-date-picker">
                                  <button class="date-icon-btn" id="max-date-btn" title="Pick Date">${calendarIconSvg}</button>
                              </div>
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">
                              Released in last X days
                              <span class="tooltip-container">
                                  ${infoIconSvg}
                                  <span class="custom-tooltip">Only keeps tracks released in the last X days. Enter 0 for tracks released today.</span>
                              </span>
                          </span>
                          <div class="range-input-group" style="justify-content: flex-end;">
                              <input type="number" id="filter-released-within" class="range-input" placeholder="Days">
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">
                              Date Added
                              <span class="tooltip-container">
                                  ${infoIconSvg}
                                  <span class="custom-tooltip">Filter by when the track was added to the playlist or Liked Songs. Format: YYYY-MM-DD.</span>
                              </span>
                          </span>
                          <div class="range-input-group">
                              <div class="date-input-wrapper">
                                  <input type="text" id="filter-min-addedAt" class="range-input" placeholder="Min" autocomplete="off">
                                  <input type="date" class="date-picker-hidden" id="min-added-date-picker">
                                  <button class="date-icon-btn" id="min-added-date-btn" title="Pick Date">${calendarIconSvg}</button>
                              </div>
                              -
                              <div class="date-input-wrapper">
                                  <input type="text" id="filter-max-addedAt" class="range-input" placeholder="Max" autocomplete="off">
                                  <input type="date" class="date-picker-hidden" id="max-added-date-picker">
                                  <button class="date-icon-btn" id="max-added-date-btn" title="Pick Date">${calendarIconSvg}</button>
                              </div>
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">
                              Added in last X days
                              <span class="tooltip-container">
                                  ${infoIconSvg}
                                  <span class="custom-tooltip">Only keeps tracks added to the source in the last X days. Enter 0 for tracks added today.</span>
                              </span>
                          </span>
                          <div class="range-input-group" style="justify-content: flex-end;">
                              <input type="number" id="filter-added-within" class="range-input" placeholder="Days">
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">Spotify Popularity (0-100)</span>
                          <div class="range-input-group">
                              <input type="number" id="filter-min-popularity" class="range-input" placeholder="Min" max="100"> -
                              <input type="number" id="filter-max-popularity" class="range-input" placeholder="Max" max="100">
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">Tempo / BPM</span>
                          <div class="range-input-group">
                              <input type="number" id="filter-min-tempo" class="range-input" placeholder="Min" max="300"> -
                              <input type="number" id="filter-max-tempo" class="range-input" placeholder="Max" max="300">
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">Energy (0-100%)</span>
                          <div class="range-input-group">
                              <input type="number" id="filter-min-energy" class="range-input" placeholder="Min" max="100"> -
                              <input type="number" id="filter-max-energy" class="range-input" placeholder="Max" max="100">
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">Danceability (0-100%)</span>
                          <div class="range-input-group">
                              <input type="number" id="filter-min-danceability" class="range-input" placeholder="Min" max="100"> -
                              <input type="number" id="filter-max-danceability" class="range-input" placeholder="Max" max="100">
                          </div>
                      </div>

                      <div class="setting-row">
                          <span class="description">Valence (0-100%)</span>
                          <div class="range-input-group">
                              <input type="number" id="filter-min-valence" class="range-input" placeholder="Min" max="100"> -
                              <input type="number" id="filter-max-valence" class="range-input" placeholder="Max" max="100">
                          </div>
                      </div>

                  </div>
              </div>
            </div>
          </div>
          <div class="sp-filter-footer" style="padding: 16px 32px; border-top: 1px solid #282828; flex-shrink: 0; display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px;">
              <button id="cancel-filters" class="sp-filter-btn-secondary" style="padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase;">Cancel</button>
              <button id="save-filters" class="sp-filter-btn-primary" style="padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase;">Save</button>
          </div>
        `
}
