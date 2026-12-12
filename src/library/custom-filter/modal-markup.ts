import {
	caretIconSvg,
	clearIconSVG,
	closeIconSmall2Svg,
	infoIconSvg,
	loadIconSVG,
	resetIconSvg,
	saveIconSVG,
} from '../icons.ts'

export const CUSTOM_FILTER_OVERLAY_ID = 'custom-filter-overlay'

type FilterMarkup = {
	sourceLabel: string
	rangeFiltersHtml: string
	keyFilterHtml: string
	tableHeaders: string
	tableRows: string
	isCompactMode: boolean
	canModifyCurrentPlaylist: boolean
}

export function renderCustomFilter({
	sourceLabel,
	rangeFiltersHtml,
	keyFilterHtml,
	tableHeaders,
	tableRows,
	isCompactMode,
	canModifyCurrentPlaylist,
}: FilterMarkup) {
	return `
    <style>
      :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
      *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
      input, textarea { user-select: text !important; }
      .tracklist-table .actions-col { box-shadow: 2px 0 2px #121212; }
      .text-overflow { position: relative; }
      .playlist-player-wrapper { background-color: #1c1c1c; border-radius: 12px; position: relative; display: flex; flex-direction: column; border: 4px solid #1c1c1c; flex: 1; min-height: 0; }
      .playlist-wrapper { background-color: #121212; overflow: auto; padding: 0 0px; scrollbar-width: thin; scrollbar-color: #2f2f2f transparent; position: relative; flex: 1; min-height: 0; }
      .playlist-wrapper::-webkit-scrollbar { width: 8px; height: 8px; }
      .playlist-wrapper::-webkit-scrollbar-thumb { background-color: #ffffff40; border-radius: 4px; }
      .playlist-wrapper::-webkit-scrollbar-track { background: transparent; }
      .tracklist-table { width: 100%; border-collapse: separate; border-spacing: 0; color: #b3b3b3; font-size: 14px; table-layout: fixed; }
      .tracklist-table th { text-align: left; padding: 8px; border-bottom: 1px solid #282828; font-weight: 400; font-family: 'SpotifyMixUI' !important; color: #b3b3b3; position: sticky; top: 0; background: #121212; z-index: 2; height: 45px; vertical-align: middle; white-space: nowrap; }
      .tracklist-table th:hover { color: #ffffff; }
      .tracklist-table th.sorted { color: #1ED760; }
      .tracklist-table .index-col { width: 52px; }
      .tracklist-table th.index-col { text-align: center; }
      .tracklist-table .title-col { width: 320px; padding-right: 16px; }
      .tracklist-table .artist-col { display: none; }
      .tracklist-table.compact-mode .artist-col { display: table-cell; width: 200px; }
      .tracklist-table th[data-sort-key="albumName"], .tracklist-table td[data-col="albumName"] { width: 200px; }
      .tracklist-table th[data-sort-key="releaseDate"], .tracklist-table td[data-col="releaseDate"] { width: 100px; text-align: center; white-space: normal; }
      .tracklist-table th[data-sort-key="durationMs"], .tracklist-table td[data-col="durationMs"] { width: 85px; text-align: center; }
      .tracklist-table th[data-sort-key="playCount"], .tracklist-table td[data-col="playCount"] { width: 120px; text-align: center; }
      .tracklist-table th[data-sort-key="popularity"], .tracklist-table td[data-col="popularity"] { width: 90px; text-align: center; }
      .tracklist-table th[data-sort-key="albumTypeFormatted"], .tracklist-table td[data-col="albumTypeFormatted"] { width: 90px; text-align: center; }
      .tracklist-table th[data-sort-key="likedStr"], .tracklist-table td[data-col="likedStr"] { width: 60px; text-align: center; }
      .tracklist-table th[data-sort-key="trashedStr"], .tracklist-table td[data-col="trashedStr"] { width: 80px; text-align: center; }
      .tracklist-table th[data-sort-key="addedAt"], .tracklist-table td[data-col="addedAt"] { width: 110px; text-align: center; }
      .tracklist-table th[data-sort-key="explicitStr"], .tracklist-table td[data-col="explicitStr"] { width: 80px; text-align: center; }
      .tracklist-table th[data-sort-key^="features."], .tracklist-table td.center-text { text-align: center; }
      .tracklist-table th[data-sort-key="features.energy"] { width: 70px; }
      .tracklist-table th[data-sort-key="features.danceability"] { width: 110px; }
      .tracklist-table th[data-sort-key="features.valence"] { width: 80px; }
      .tracklist-table th[data-sort-key="features.tempo"] { width: 80px; }
      .tracklist-table th[data-sort-key="features.key"] { width: 80px; }
      .tracklist-table th[data-sort-key="features.loudness"] { width: 100px; }
      .tracklist-table th[data-sort-key="features.acousticness"] { width: 110px; }
      .tracklist-table th[data-sort-key="features.instrumentalness"] { width: 140px; }
      .tracklist-table th[data-sort-key="features.speechiness"] { width: 110px; }
      .tracklist-table th[data-sort-key="features.liveness"] { width: 90px; }
      .sticky-col { position: sticky; background: #121212; z-index: 1; }
      .index-col { left: 0; text-align: center; }
      .title-col { left: 52px; }
      .artist-col { left: 372px; width: 200px; }
      .tracklist-table.compact-mode .title-col { width: 230px; }
      .tracklist-table.compact-mode .artist-col { left: 282px; }
      .tracklist-table .actions-col { width: 60px; right: 0; text-align: center; vertical-align: middle; box-shadow: 2px 0 2px #121212; }
      .top-right-controls { position: absolute; top: 20px; right: 24px; display: flex; gap: 8px; z-index: 10; transition: transform 0.2s ease; }
      .custom-tooltip-bottom { top: 100% !important; bottom: auto !important; margin-top: 8px !important; margin-bottom: 0 !important; }
      .custom-tooltip-bottom::after { top: auto !important; bottom: 100% !important; border-color: transparent transparent #373737 transparent !important; }
      .custom-tooltip-bottom::before { content: ""; position: absolute; bottom: 100%; left: 0; width: 100%; height: 8px; background: transparent; }
      .custom-tooltip-right { left: -10px !important; right: auto !important; transform: none !important; }
      .custom-tooltip-right::after { left: 14px !important; right: auto !important; transform: none !important; }
      .custom-tooltip-left { right: -10px !important; left: auto !important; transform: none !important; }
      .custom-tooltip-left::after { right: 14px !important; left: auto !important; transform: none !important; }
      .actions-col { right: 0; padding: 0 !important; }
      .actions-col::after { content: ''; position: absolute; top: 0; left: 0; height: 100%; width: 1px; background: #282828; pointer-events: none; }
      .tracklist-table td:nth-child(n+6):not(:last-child) { text-align: center; }
      .tracklist-table tr.removed { background-color: #4a1515 !important; }
      .tracklist-table tr.removed:hover { background-color: #5a1919 !important; }
      .tracklist-table tr.removed .sticky-col { background-color: #4a1515 !important; }
      .tracklist-table tr.removed:hover .sticky-col { background-color: #5a1919 !important; }
      .tracklist-table tr.removed.active { background-color: #6a1d1d !important; }
      .tracklist-table tr.removed.active .sticky-col { background-color: #6a1d1d !important; }
      .sort-controls-wrapper { display: flex; align-items: center; background: #282828; border: 1px solid #434343; border-radius: 6px; height: 34px; transition: border-color 0.2s; }
      .sort-type-select-container { position: relative; height: 100%; display: flex; align-items: center; border-right: 1px solid #434343; }
      .sort-type-select { border: none !important; background: transparent !important; color: white !important; padding: 0 30px 0 12px !important; width: 160px; height: 100%; cursor: pointer; outline: none !important; font-size: 13px; font-weight: 500; font-family: inherit; -webkit-appearance: none !important; -moz-appearance: none !important; appearance: none !important; box-shadow: none !important; }
      .sort-type-select option { background: #282828; color: white; }
      .sort-type-select-container::after { content: ''; position: absolute; right: 12px; width: 0; height: 0; border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 5px solid #b3b3b3; pointer-events: none; transition: border-top-color 0.1s; }
      .sort-type-select-container:hover::after { border-top-color: #fff; }
      .sort-direction-btn { background: transparent; border: none; color: white; width: 36px; height: 100%; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.2s; padding: 0; border-radius: 0 5px 5px 0; }
      .sort-direction-btn:hover { background: rgba(255, 255, 255, 0.1); }
      .remove-button { background: none; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; margin: 0 auto; width: 100%; height: 100%; padding: 0; }
      .remove-icon { width: 14px; height: 14px; fill: #b3b3b3; transition: fill 0.2s ease; }
      .remove-button:hover .remove-icon { fill: #ffffff; }
      .text-overflow { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; width: 100%; }
      th.sticky-col { z-index: 3; }
      .artist-col::after { content: ''; position: absolute; top: 0; right: 0; height: 100%; width: 1px; background: #282828; pointer-events: none; }
      .tracklist-table:not(.compact-mode) .title-col::after { content: ''; position: absolute; top: 0; right: 0; height: 100%; width: 1px; background: #282828; pointer-events: none; }
      .tracklist-table tr { height: 56px; }
      .tracklist-table tr:hover { background-color: #282828; }
      .tracklist-table tr.active { background-color: #5A5A5A !important; }
      .tracklist-table tbody tr { height: 56px; }
      .tracklist-table tbody tr:hover { background-color: #282828; }
      .tracklist-table tr.active .sticky-col { background-color: #5A5A5A !important; }
      .tracklist-table tbody tr:hover .sticky-col { background-color: #282828; }
      .tracklist-table thead tr .sticky-col { background-color: #121212; }
      .tracklist-table td { padding: 8px; border: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; height: 56px; }
      .tracklist-table.compact-mode tr { height: 35px; }
      .tracklist-table.compact-mode tbody tr { height: 35px; }
      .tracklist-table.compact-mode td { height: 35px; padding: 4px 8px; }
      .main-image-container { width: 40px; height: 40px; min-width: 40px; min-height: 40px; border-radius: 4px; background-color: #282828; position: relative; aspect-ratio: 1 / 1; flex-shrink: 0; }
      .tracklist-table.compact-mode .main-image-container { display: none; }
      .main-image-image2 { position: absolute; top: 0; left: 0; width: 100%; height: 100%; transition: opacity 0.3s ease; object-fit: cover; }
      .song-info { display: flex; align-items: center; gap: 12px; height: 100%; min-width: 0; padding-right: 16px; }
      .song-info img { width: 40px; height: 40px; border-radius: 4px; object-fit: cover; }
      .song-title-artist-wrapper { display: flex; flex-direction: column; overflow: hidden; justify-content: center; min-width: 0; flex: 1; }
      .song-title { color: #fff; font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
      .tracklist-table tr.is-playing .song-title { color: #1ed760 !important; }
      .track-item-artist-sub { display: block; color: #b3b3b3; font-size: 13px; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tracklist-table.compact-mode .track-item-artist-sub { display: none; }
      .sp-cf-main-section { padding: 0 !important; overflow: hidden; flex: 1; min-height: 0; display: flex; flex-direction: column; }
      .sp-cf-header { padding: 24px 32px 0 !important; display: flex; flex-direction: column; align-items: stretch; border-bottom: none; flex-shrink: 0; }
      .sp-cf-title { font-size: 22px; font-weight: 700; color: white; margin: 0; }
      .playlist-stats-container { display: flex; gap: 12px; color: #b3b3b3; font-size: 14px; font-weight: bold; margin-left: 20px; }
      .view-controls-container { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
      .view-control-btn { background: transparent; border: 1px solid #434343; color: #b3b3b3; border-radius: 4px; height: 26px; padding: 0 10px; display: flex; align-items: center; gap: 6px; cursor: pointer; font-family: inherit; font-size: 12px; font-weight: 600; transition: color 0.2s, border-color 0.2s, background-color 0.2s; }
      .view-control-btn:hover { color: #fff; border-color: #666; background: rgba(255,255,255,0.05); }
      .view-control-btn.icon-only { padding: 0; width: 28px; justify-content: center; }
      .view-control-btn.active, .view-control-btn.icon-only.active { color: #1ed760; border-color: #1ed760; background: rgba(30, 215, 96, 0.1); }
      .view-controls-divider { width: 1px; height: 16px; background-color: #434343; margin: 0 2px; }
      .max-rows-label { color: #b3b3b3; font-size: 12px; font-weight: 600; }
      .max-rows-select { padding: 0px 4px; border-radius: 4px; border: 1px solid #434343; background: #282828; color: white; cursor: pointer; height: 26px; font-size: 12px; font-family: inherit; outline: none; }
      .filter-settings-container { display: grid; grid-template-columns: 0.95fr 1.05fr 1.25fr; grid-template-rows: minmax(0, 1fr); gap: 15px; height: 100%; }
      @media (max-width: 860px) { .filter-settings-container { grid-template-columns: 1fr !important; grid-template-rows: auto !important; overflow-y: auto !important; } .settings-right-wrapper { grid-column: 1 !important; grid-row: auto !important; } .settings-column-wrapper { grid-column: 1 !important; grid-row: auto !important; } }
      .summary-content { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; align-content: flex-start; flex: 1; overflow-y: auto; padding-right: 4px; scrollbar-gutter: stable; }
      .summary-badge { background-color: rgba(30, 215, 96, 0.15); color: #1ED760; border: 1px solid rgba(30, 215, 96, 0.3); padding: 0 10px; border-radius: 12px; font-size: 12px; font-weight: 600; white-space: nowrap; display: inline-flex; align-items: center; height: 26px; box-sizing: border-box; }
      .settings-column-wrapper { display: flex; flex-direction: column; gap: 15px; position: relative; min-height: 0; }
      .settings-wrapper { background-color: #1c1c1c; border-radius: 12px; padding: 18px 20px; position: relative; flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; }
      .keyword-wrapper.disabled > *:not(.settings-title-wrapper) { opacity: 0.5; pointer-events: none; }
      .keyword-wrapper.disabled .settings-title-wrapper { opacity: 1; pointer-events: all; }
      .keyword-wrapper.disabled #keywordFilterToggle { pointer-events: all; }
      .keyword-wrapper.disabled .settings-title { opacity: 1; }
      .settings-right-wrapper { background-color: #1c1c1c; border-radius: 12px; padding: 18px 0 18px 20px; grid-column: 3; display: flex; flex-direction: column; gap: 0px; position: relative; overflow-y: hidden; min-height: 0; }
      .settings-right-wrapper .settings-title-wrapper { padding-right: 20px; box-sizing: border-box; }
\x20\x20\x20\x20\x20\x20
      .summary-content, .settings-wrapper, .range-filters-items, .keyword-autocomplete-dropdown { scrollbar-width: auto !important; scrollbar-color: auto !important; }
      .summary-content::-webkit-scrollbar, .settings-wrapper::-webkit-scrollbar, .range-filters-items::-webkit-scrollbar, .keyword-autocomplete-dropdown::-webkit-scrollbar { width: 3px !important; height: 3px !important; background-color: transparent !important; display: block !important; }
      .summary-content::-webkit-scrollbar-button, .settings-wrapper::-webkit-scrollbar-button, .range-filters-items::-webkit-scrollbar-button, .keyword-autocomplete-dropdown::-webkit-scrollbar-button { display: none !important; height: 0 !important; width: 0 !important; background-color: transparent !important; }
      .summary-content::-webkit-scrollbar-thumb, .settings-wrapper::-webkit-scrollbar-thumb, .range-filters-items::-webkit-scrollbar-thumb, .keyword-autocomplete-dropdown::-webkit-scrollbar-thumb { background-color: #535353 !important; border-radius: 20px !important; border: none !important; }
      .summary-content::-webkit-scrollbar-track, .settings-wrapper::-webkit-scrollbar-track, .range-filters-items::-webkit-scrollbar-track, .keyword-autocomplete-dropdown::-webkit-scrollbar-track { background: transparent !important; border: none !important; box-shadow: none !important; margin: 20px 0 !important; }
      .summary-content::-webkit-scrollbar-corner, .settings-wrapper::-webkit-scrollbar-corner, .range-filters-items::-webkit-scrollbar-corner, .keyword-autocomplete-dropdown::-webkit-scrollbar-corner { background: transparent !important; }

      .tooltip-container { position: relative; display: inline-block; vertical-align: middle; cursor: help; }
      .custom-tooltip { visibility: hidden; position: absolute; z-index: 2008; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 13px; max-width: 200px; width: max-content; bottom: 100%; left: 50%; transform: translateX(-50%); margin-bottom: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.4); line-height: 1.4; word-wrap: break-word; text-align: left; opacity: 0; transition: opacity 0.2s, visibility 0.2s; font-weight: normal; }
      .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: 50%; transform: translateX(-50%); border-width: 6px; border-style: solid; border-color: #373737 transparent transparent transparent; }
      .tooltip-container:hover .custom-tooltip { visibility: visible; opacity: 1; }
      .settings-title { color: white; font-weight: bold; font-size: 15px; margin-bottom: 5px; }
      .settings-title-wrapper { display: flex; justify-content: space-between; width: 100%; margin-bottom: 8px; }
      .pill-group { display: flex; flex-wrap: wrap; gap: 8px; }
      .pill-btn { background: #282828; border: 1px solid #434343; color: #b3b3b3; padding: 6px 12px; border-radius: 16px; font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.2s; }
      .pill-btn.active { background: #1db954; color: black; border-color: #1db954; }
      .pill-btn:hover:not(.active) { color: #fff; border-color: #fff; }
      .segmented-control { display: grid; grid-template-columns: 55px 1fr 1fr; border: 1px solid #454545; border-radius: 4px; padding: 0; width: 100%; gap: 0; box-sizing: border-box; overflow: hidden; }
      .segment-btn { background: #282828; border: none; border-left: 1px solid #454545; color: #b3b3b3; padding: 4px 2px; font-size: 11px; font-weight: 500; cursor: pointer; border-radius: 0; transition: background-color 0.2s, color 0.2s; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; text-transform: uppercase; }
      .segment-btn:first-child { border-left: none; }
      .segment-btn:hover { color: white; background-color: #333; }
      .segment-btn.active { background-color: #555; color: white; font-weight: 700; }
      .segment-btn.active[data-value="require"], .segment-btn.active[data-value="exclude"] { background-color: #1ED760; color: black; }
      #rangeFilterType { padding: 6px; border-radius: 4px; border: 1px solid #434343; background: #282828; color: white; width: 150px; cursor: pointer; }
      .range-filter-container { display: flex; flex-direction: column; gap: 8px; }
      .range-filter-title-wrapper { display: flex; justify-content: flex-start; align-items: center; gap: 6px; margin-bottom: 0; }
      .range-filter-label { color: #fff; font-size: 13px; font-weight: 500; white-space: nowrap; }
      .range-filter-title { color: #fff; font-size: 13px; font-weight: 500; }
      .range-input-container { display: flex; align-items: center; gap: 15px; }
      .range-input { width: 85px; padding: 4px; border-radius: 4px; border: 1px solid #434343; background: #282828; color: white; text-align: center; }
      .dual-range-sliderx-container { position: relative; width: 100%; height: 20px; flex: 1; }
      .dual-range-sliderx-container input[type="range"] { -webkit-appearance: none; -moz-appearance: none; appearance: none; width: 100%; outline: none; position: absolute; margin: auto; top: 0; bottom: 0; background-color: transparent; pointer-events: none; }
      .sliderx-track { width: 100%; height: 5px; position: absolute; margin: auto; top: 0; bottom: 0; border-radius: 5px; background-color: #4d4d4d; }
      .dual-range-sliderx-container input[type="range"]::-webkit-sliderx-runnable-track { -webkit-appearance: none; height: 5px; }
      .dual-range-sliderx-container input[type="range"]::-moz-range-track { -moz-appearance: none; height: 5px; }
      .dual-range-sliderx-container input[type="range"]::-ms-track { appearance: none; height: 5px; }
      .dual-range-sliderx-container input[type="range"]::-webkit-sliderx-thumb { -webkit-appearance: none; height: 16px; width: 16px; background-color: #fff; cursor: pointer; margin-top: -6px; pointer-events: auto; border-radius: 50%; border: 1px solid #434343; }
      .dual-range-sliderx-container input[type="range"]::-webkit-sliderx-thumb:hover { border: 1px solid #b3b3b3; }
      .dual-range-sliderx-container input[type="range"]::-moz-range-thumb { -webkit-appearance: none; height: 16px; width: 16px; cursor: pointer; border-radius: 50%; background-color: #fff; pointer-events: auto; border: 1px solid #434343; }
      .dual-range-sliderx-container input[type="range"]::-ms-thumb { appearance: none; height: 16px; width: 16px; cursor: pointer; border-radius: 50%; background-color: #fff; pointer-events: auto; border: 1px solid #434343; }
      .range-filter-block { display: flex; flex-direction: column; gap: 6px; margin-bottom: 22px; padding-right: 5px; }
      .range-filter-header { display: flex; justify-content: space-between; align-items: center; }
      .range-filter-title { font-size: 13px; font-weight: 500; color: #fff; }
      .range-filter-inputs { display: flex; align-items: center; gap: 6px; }
      .range-filter-input { width: 105px; padding: 4px 6px; background: #282828; border: 1px solid #434343; border-radius: 4px; color: #fff; text-align: center; font-size: 12px; }
      .range-filter-input:focus { outline: none; border-color: #1ED760; }
      .range-filter-input::-webkit-outer-spin-button, .range-filter-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
      .range-filter-input[type="number"] { -moz-appearance: textfield; }
      .date-input-wrapper { position: relative; display: flex; align-items: center; width: 105px; }
      .date-input-wrapper .range-filter-input { width: 100%; box-sizing: border-box; padding-right: 24px; padding-left: 4px; text-align: center; font-size: 12px; }
      .date-picker-hidden { position: absolute; right: 15px; top: 50%; width: 1px; height: 1px; opacity: 0; pointer-events: none; border: none; padding: 0; z-index: -1; }
      .date-icon-btn { position: absolute; right: 2px; color: #b3b3b3; display: flex; align-items: center; justify-content: center; z-index: 2; background: none; border: none; cursor: pointer; padding: 4px; transition: color 0.2s; }
      .date-icon-btn:hover { color: white; }
      .range-filter-block .custom-tooltip { left: -10px; right: auto; transform: none; max-width: 240px; }
      .range-filter-block .custom-tooltip::after { left: 14px; right: auto; transform: none; }
      .dual-range-slider-wrapper { position: relative; width: 100%; height: 20px; }
      .dual-range-slider-wrapper input[type="range"] { -webkit-appearance: none; -moz-appearance: none; appearance: none; width: 100%; outline: none; position: absolute; margin: auto; top: 0; bottom: 0; background-color: transparent; pointer-events: none; }
      .slider-track { width: 100%; height: 4px; position: absolute; margin: auto; top: 0; bottom: 0; border-radius: 4px; background-color: #4d4d4d; cursor: pointer; }
      .dual-range-slider-wrapper input[type="range"]::-webkit-slider-runnable-track { -webkit-appearance: none; height: 4px; }
      .dual-range-slider-wrapper input[type="range"]::-moz-range-track { -moz-appearance: none; height: 4px; border: none; }
      .dual-range-slider-wrapper input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; height: 14px; width: 14px; background-color: #fff; cursor: pointer; margin-top: -5px; pointer-events: auto; border-radius: 50%; border: 1px solid #434343; box-shadow: 0 2px 4px rgba(0,0,0,0.2); }
      .dual-range-slider-wrapper input[type="range"]::-moz-range-thumb { -moz-appearance: none; height: 14px; width: 14px; background-color: #fff; cursor: pointer; border-radius: 50%; border: 1px solid #434343; box-shadow: 0 2px 4px rgba(0,0,0,0.2); pointer-events: auto; }
      .range-filters-items { padding-right: 20px; flex: 1; margin-top: 10px; display: flex; flex-direction: column; overflow-y: auto; min-height: 0; scrollbar-gutter: stable; }
      .range-filter-group-title { color: #c1c1c1; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; margin-top: 6px; margin-bottom: 14px; border-bottom: 1px solid #3e3e3e; padding-bottom: 6px; }
      .range-filter-group-title:first-child { margin-top: 0; }
      .switch { position: relative; display: inline-block; width: 36px; height: 20px; }
      .switch input { opacity: 0; width: 0; height: 0; margin: 0; position: absolute; }
      .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
      .sliderx:before { position: absolute; content: ""; height: 14px; width: 14px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
      input:checked + .sliderx { background-color: #1DB954; }
      input:checked + .sliderx:before { transform: translateX(16px); }
      .keyword-filter-container { display: flex; flex-direction: column; gap: 15px; width: 100%; }
      .filter-group { flex: 1; display: flex; flex-direction: column; gap: 12px; }
      .filter-group-header { display: flex; align-items: center; gap: 8px; height: 20px; justify-content: space-between; }
      .filter-group-title { color: #fff; font-size: 13px; font-weight: 500; }
      .toggle-group { display: flex; gap: 5px; align-items: center; }
      .filter-mode-toggle-label { color: #b3b3b3; font-size: 13px; }
      .keyword-input-container { position: relative; display: flex; flex-direction: column; background: #282828; border-radius: 6px; min-height: 0px; max-height: 96px; width: 100%; }
      .keyword-tags-container { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px; overflow-y: auto; min-height: 0px; max-height: 68px; scrollbar-gutter: stable; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
      .keyword-tags-container:empty { display: none; }
      .keyword-tags-container:empty + .keyword-input-wrapper { border-top-color: transparent; border-top-left-radius: 6px; border-top-right-radius: 6px; }
      .keyword-input-wrapper { position: relative; padding: 3px; border-top: 1px solid #444; background: #313131; border-bottom-left-radius: 6px; border-bottom-right-radius: 6px; display: flex; align-items: center; transition: border-radius 0.2s ease; }
      .keyword-input { background: none; border: none; color: white; padding: 4px; width: 100%; height: 24px; margin: 0; flex: 1; min-width: 0; }
      .keyword-actions-container { display: flex; margin-left: auto; flex-shrink: 0; }
      .keyword-action-button { background-color: transparent; border: none; color: white; padding: 2px 7px; border-radius: 12px; font-size: 12px; cursor: pointer; transition: background-color 0.2s ease; height: 24px; white-space: nowrap; }
      .keyword-action-button:hover { background-color: #484848; }
      .keyword-action-button svg { width: 14px; height: 14px; fill: #fff; display: block; margin: 0 auto; }
      .keyword-tag { display: inline-flex; align-items: center; background: #383838; border-radius: 12px; padding: 2px 8px; color: white; font-size: 12px; white-space: nowrap; flex-shrink: 0; height: 24px; }
      .keyword-tag-remove { margin-left: 4px; cursor: pointer; color: #ccc; font-size: 14px; }
      .keyword-input:focus { outline: none; }
      .filter-mode-radio-group { display: flex; align-items: center; gap: 16px; margin: 10px 0; }
      .radio-button-container { display: flex; align-items: center; gap: 8px; cursor: pointer; }
      .radio-button { width: 16px; height: 16px; border: 2px solid #b3b3b3; border-radius: 50%; display: flex; padding: 2px; }
      .radio-button input { display: none; }
      .radio-button-inner { width: 8px; height: 8px; background-color: #1DB954; border-radius: 50%; display: none; }
      .radio-button input:checked + .radio-button-inner { display: block; }
      .radio-label { color: #b3b3b3; font-size: 13px; }
      .radio-button-container:hover .radio-button { border-color: #ffffff; }
      .radio-button-container:hover .radio-label { color: #ffffff; }
      .load-more-row { cursor: pointer; background-color: #3e3e3e; text-align: center; position: sticky; left: 0; z-index: 1; }
      .load-more-cell { padding: 10px; font-size: 12px; text-align: center; transition: background-color 0.2s; }
      .load-more-row:hover .load-more-cell { background-color: #4c4c4c; }
      .sp-tabs-row { display: flex; gap: 24px; padding: 0; border-bottom: 1px solid #282828; margin-top: 15px; }
      .sp-tab-btn { background: transparent; border: none; color: #b3b3b3; padding: 12px 0; cursor: pointer; font-size: 14px; font-weight: 700; text-transform: uppercase; border-bottom: 2px solid transparent; transition: color 0.2s, border-color 0.2s; margin-bottom: -1px; }
      .sp-tab-btn:hover { color: #fff; }
      .sp-tab-btn.active { color: #1ed760; border-bottom-color: #1ed760; }
      .sp-tab-content { display: none; flex-direction: column; flex: 1; min-height: 0; padding: 24px 28px 15px 28px; }
      .sp-tab-content.active { display: flex; }
      .keyword-autocomplete-dropdown { background-color: #313131; border: 1px solid #444; border-radius: 4px; position: absolute; top: 100%; left: 0; width: 100%; max-height: 140px; overflow-y: auto; z-index: 3005; display: none; box-shadow: 0 4px 8px rgba(0,0,0,0.5); margin-top: 4px; scrollbar-gutter: stable; }
      .keyword-autocomplete-option { padding: 8px 10px; color: #e0e0e0; font-size: 13px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .keyword-autocomplete-option:hover { background-color: #4d4d4d; color: #fff; }
      .custom-filter-footer { padding: 16px 32px; border-top: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; row-gap: 10px; column-gap: 12px; flex-shrink: 0; background-color: #181818; }
      .footer-left { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
      .footer-right { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
      .action-btn { padding: 7px 24px; border-radius: 12px; border: none; font-size: 14px; font-weight: 700; cursor: pointer; transition: background-color 0.2s ease, filter 0.2s ease; }
      .action-btn:hover { filter: brightness(1.1); }
      .action-btn-primary { background: #1db954; color: black; }
      .action-btn-primary:hover { background: #1ed760; filter: brightness(1.1); }
      .action-btn-secondary { background: #333; color: white; }
      .action-btn-secondary:hover { background: #444; filter: brightness(1.1); }
      .top-icon-btn { background: rgba(0,0,0,0.3) !important; border: 1px solid rgba(255,255,255,0.1) !important; border-radius: 50% !important; width: 32px !important; height: 32px !important; color: white !important; cursor: pointer !important; display: flex !important; align-items: center !important; justify-content: center !important; transition: background 0.2s, border-color 0.2s; backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); padding: 0 !important; margin: 0 !important; line-height: 0 !important; font-size: 0 !important; box-sizing: border-box !important; }
      .top-icon-btn:hover { background: rgba(255,255,255,0.15) !important; border-color: rgba(255,255,255,0.3) !important; }
      .top-icon-btn svg { display: block !important; margin: 0 !important; padding: 0 !important; transform: none !important; }
      #closeCustomFilterModalBtn svg { width: 17px !important; height: 17px !important; }
      #cfSettingsBtn svg { width: 19px !important; height: 19px !important; }
      .reset-filter-btn { background: transparent; border: none; color: #b3b3b3; cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 4px; border-radius: 50%; transition: color 0.2s, background-color 0.2s; }
      .reset-filter-btn:hover { color: #fff; background-color: rgba(255, 255, 255, 0.1); }
      .reset-filter-btn svg { width: 16px; height: 16px; }
      .key-filter-block { border-top: 1px solid #282828; padding-top: 14px; margin-top: 4px; padding-bottom: 6px; flex-shrink: 0; padding-right: 20px; }
      .key-filter-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0; }
      .key-filter-content-wrapper { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 0.25s ease, margin-top 0.25s ease; margin-top: 0; }
      .key-filter-block.expanded .key-filter-content-wrapper { grid-template-rows: 1fr; margin-top: 14px; }
      .key-filter-content { overflow: hidden; }
      .key-pill-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; width: 100%; }
      .key-pill-btn { background: #282828; border: 1px solid #434343; color: #b3b3b3; padding: 4px 0; border-radius: 8px; cursor: pointer; transition: all 0.2s; width: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.15; box-sizing: border-box; min-width: 0; }
      .key-pill-btn.unavailable { opacity: 0.25; pointer-events: none; cursor: default; }
      .key-pill-camelot { font-size: 12px; font-weight: 700; }
      .key-pill-standard { font-size: 10px; font-weight: 500; opacity: 0.65; margin-top: 1px; }
      .key-pill-btn.active { background: #1db954; color: black; border-color: #1db954; opacity: 1; }
      .key-pill-btn.active .key-pill-standard { opacity: 0.85; }
      .key-pill-btn.harmonic-active { background: rgba(30, 215, 96, 0.15); color: #1ed760; border-color: rgba(30, 215, 96, 0.4); opacity: 1; }
      .key-pill-btn.harmonic-active .key-pill-standard { opacity: 0.85; }
      .key-pill-btn:hover:not(.active):not(.harmonic-active) { color: #fff; border-color: #fff; }
      .harmonic-toggle-btn { background: #282828; border: 1px solid #434343; color: #b3b3b3; border-radius: 12px; height: 24px; padding: 0 10px; display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; cursor: pointer; transition: all 0.2s ease; }
      .harmonic-toggle-btn:hover { color: #fff; border-color: #666; background: #333; }
      .harmonic-toggle-btn.active { background: rgba(30, 215, 96, 0.15); color: #1ed760; border-color: #1ed760; }
      .key-filter-header .caret-btn { background: none; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 0; }
      .key-filter-header .caret-icon { transition: transform 0.2s ease; }
      .key-filter-header .caret-icon.rotated { transform: rotate(90deg); }
    </style>
\x20\x20\x20\x20
    <div class="top-right-controls">
        <button id="closeCustomFilterModalBtn" class="top-icon-btn" title="Close">${closeIconSmall2Svg}</button>
    </div>

    <div class="sp-cf-header" style="padding: 24px 100px 0 32px !important; display: flex; flex-direction: column; align-items: stretch; border-bottom: none; flex-shrink: 0;">
        <h1 class="sp-cf-title" style="margin: 0; display: flex; align-items: baseline; gap: 10px; overflow: hidden;">
            <span style='font-size: 22px; color: white; font-weight: 800; flex-shrink: 0;'>Custom Filter</span>
            <span style='color: #b3b3b3; font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;'>${sourceLabel}</span>
        </h1>
        <div class="sp-tabs-row">
            <button class="sp-tab-btn active" data-tab="filters">Filters</button>
            <button class="sp-tab-btn" data-tab="tracklist">Tracklist</button>
        </div>
    </div>
\x20\x20\x20\x20
    <div class="sp-cf-main-section">
        <div id="tab-filters" class="sp-tab-content active">
            <div class="filter-settings-container">
              <div class="settings-column-wrapper" style="grid-column: 1; grid-row: 1;">
                <div class="settings-wrapper" style="display: flex; flex-direction: column; flex: 1;">
                  <div class="keyword-wrapper" style="display: flex; flex-direction: column;">
                    <div class="settings-title-wrapper">
                        <div class="settings-title" style="display: flex; align-items: center; user-select: none;">
                            Keyword Filters
                        </div>
                        <label class="switch">
                            <input type="checkbox" id="keywordFilterToggle">
                            <span class="sliderx"></span>
                        </label>
                    </div>
                    <div id="keywordFilterContent" style="display: flex; flex-direction: column;">
                  <div class="filter-mode-container" style="display: flex; flex-direction: column; align-items: flex-start; width: 100%; margin-bottom: 10px; gap: 10px;">
                    <div class="filter-mode-radio-group" style="display: flex; align-items: center; gap: 16px; margin: 0;">
                      <div class="filter-mode-title" style="color: #fff; font-size: 13px; font-weight: 500; margin-right: 8px;">Mode:</div>
                      <label class="radio-button-container">
                        <span class="radio-button">
                          <input type="radio" name="filterMode" value="exclude">
                          <span class="radio-button-inner"></span>
                        </span>
                        <span class="radio-label">Exclude</span>
                      </label>
                      <label class="radio-button-container">
                        <span class="radio-button">
                          <input type="radio" name="filterMode" value="keep">
                          <span class="radio-button-inner"></span>
                        </span>
                        <span class="radio-label">Keep</span>
                      </label>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px; justify-content: space-between; width: 100%;">
                      <span class="filter-mode-title" style="color: #fff; font-size: 13px; font-weight: 500;">Match Whole Word:</span>
                      <label class="switch">
                        <input type="checkbox" id="matchWholeWordToggle">
                        <span class="sliderx"></span>
                      </label>
                    </div>
                  </div>
                  <div class="keyword-filter-container">
                      <div class="filter-group">
                          <div class="filter-group-header">
                              <span class="filter-group-title">Titles/Albums</span>
                              <div class="toggle-group">
                                  <span class="filter-mode-toggle-label">Title</span>
                                  <label class="switch">
                                      <input type="checkbox" id="titleToggle" checked>
                                      <span class="sliderx"></span>
                                  </label>
                                  <span class="filter-mode-toggle-label" style="margin-left: 4px;">Album</span>
                                  <label class="switch">
                                  <input type="checkbox" id="albumToggle" checked>
                                  <span class="sliderx"></span>
                              </label>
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
                              <label class="switch">
                                <input type="checkbox" id="artistToggle" checked>
                                <span class="sliderx"></span>
                              </label>
                            </div>
                          </div>
                          <div class="keyword-input-container" id="artistKeywords">
                              <div class="keyword-tags-container"></div>
                              <div class="keyword-input-wrapper">
                                  <input type="text" class="keyword-input" placeholder="Add artist name...">
                                  <div class="keyword-actions-container">
                                      <button class="keyword-action-button keyword-remove-all-button" title="Clear Keywords">${clearIconSVG}</button>
                                  </div>
                              </div>
                          </div>
                      </div>
                    </div>
                  </div>
                  </div>
                  <div style="height: 1px; background: #333; width: 100%; margin: 15px 0 15px 0;"></div>
                  <div class="track-versions-wrapper" style="display: flex; flex-direction: column;">
                      <div class="settings-title-wrapper" style="margin-bottom: 0;">
                          <div class="settings-title" style="margin-bottom: 0; display: flex; align-items: center;">
                              Track Versions
                              <span class="tooltip-container" style="display: inline-flex; align-items: center; margin-left: 6px;">
                                  ${infoIconSvg.replace('margin-bottom: 4px;', 'margin-bottom: 0px;')}
                                  <span class="custom-tooltip custom-tooltip-bottom" style="font-weight: normal; max-width: 260px; font-size: 12px; line-height: 1.5;">Identifies versions based on track titles.<br><br>Selecting multiple ONLYs keeps tracks that match ANY of them (e.g., Live OR Remix).</span>
                              </span>
                          </div>
                          <button id="resetTrackVersionsBtn" class="reset-filter-btn" title="Reset Track Versions Filters">
                              ${resetIconSvg}
                          </button>
                      </div>
                      <div class="setting-row" style="display: flex; flex-direction: column; gap: 10px; width: 100%; margin-top: 15px;">
                          <div style="display: flex; align-items: center; justify-content: space-between;">
                              <span style="color: #c1c1c1; font-size: 13px;">Live</span>
                              <div class="segmented-control" id="cf-live-control" style="width: 170px; grid-template-columns: 45px 1.2fr 1fr;">
                                  <button class="segment-btn active" data-value="all">Any</button>
                                  <button class="segment-btn" data-value="exclude">Exclude</button>
                                  <button class="segment-btn" data-value="require">Only</button>
                              </div>
                          </div>
                          <div style="display: flex; align-items: center; justify-content: space-between;">
                              <span style="color: #c1c1c1; font-size: 13px;">Remix</span>
                              <div class="segmented-control" id="cf-remix-control" style="width: 170px; grid-template-columns: 45px 1.2fr 1fr;">
                                  <button class="segment-btn active" data-value="all">Any</button>
                                  <button class="segment-btn" data-value="exclude">Exclude</button>
                                  <button class="segment-btn" data-value="require">Only</button>
                              </div>
                          </div>
                          <div style="display: flex; align-items: center; justify-content: space-between;">
                              <span style="color: #c1c1c1; font-size: 13px;">Acoustic</span>
                              <div class="segmented-control" id="cf-acoustic-control" style="width: 170px; grid-template-columns: 45px 1.2fr 1fr;">
                                  <button class="segment-btn active" data-value="all">Any</button>
                                  <button class="segment-btn" data-value="exclude">Exclude</button>
                                  <button class="segment-btn" data-value="require">Only</button>
                              </div>
                          </div>
                          <div style="display: flex; align-items: center; justify-content: space-between;">
                              <span style="color: #c1c1c1; font-size: 13px;">Instrumental</span>
                              <div class="segmented-control" id="cf-instrumental-control" style="width: 170px; grid-template-columns: 45px 1.2fr 1fr;">
                                  <button class="segment-btn active" data-value="all">Any</button>
                                  <button class="segment-btn" data-value="exclude">Exclude</button>
                                  <button class="segment-btn" data-value="require">Only</button>
                              </div>
                          </div>
                      </div>
                  </div>
                </div>
                </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                <div class="settings-column-wrapper" style="grid-column: 2; grid-row: 1;">
                    <div class="settings-wrapper track-status-wrapper" style="display: flex; flex-direction: column; gap: 15px; flex: 1;">
                        <div class="status-col" style="display: flex; flex-direction: column; gap: 15px;">
                            <div class="settings-title-wrapper" style="margin-bottom: 0;">
                                <div class="settings-title" style="margin-bottom: 0;">Track Status</div>
                                <button id="resetTrackStatusBtn" class="reset-filter-btn" title="Reset Track Status Filters">
                                    ${resetIconSvg}
                                </button>
                            </div>
                            <div class="setting-row" style="display: flex; flex-direction: column; gap: 6px; align-items: flex-start; padding: 0;">
                                <span style="color: #c1c1c1; font-size: 13px;">General</span>
                                <div style="display: flex; flex-direction: column; gap: 10px; width: 100%;">
                                    <div class="segmented-control" id="cf-liked-control">
                                        <button class="segment-btn active" data-value="all">Any</button>
                                        <button class="segment-btn" data-value="exclude">Exclude Liked</button>
                                        <button class="segment-btn" data-value="require">Only Liked</button>
                                    </div>
                                    <div class="segmented-control" id="cf-followed-control">
                                        <button class="segment-btn active" data-value="all">Any</button>
                                        <button class="segment-btn" data-value="exclude">Exclude Followed</button>
                                        <button class="segment-btn" data-value="require">Only Followed</button>
                                    </div>
                                    <div class="segmented-control" id="cf-explicit-control">
                                        <button class="segment-btn active" data-value="all">Any</button>
                                        <button class="segment-btn" data-value="exclude">Exclude Explicit</button>
                                        <button class="segment-btn" data-value="require">Only Explicit</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div style="height: 1px; background: #333; width: 100%;"></div>
                        <div class="quick-col" style="display: flex; flex-direction: column; gap: 15px;">
                            <div style="display: flex; flex-direction: column; gap: 10px;">
                                <div class="settings-title">Release Types</div>
                                <div class="pill-group" id="cf-release-types">
                                    <button class="pill-btn active" data-type="album">Albums</button>
                                    <button class="pill-btn active" data-type="ep">EPs</button>
                                    <button class="pill-btn active" data-type="single">Singles</button>
                                    <button class="pill-btn active" data-type="compilation">Compilations</button>
                                </div>
                            </div>
                            <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 5px;">
                                <div class="settings-title">Quick Filters</div>
                                <div style="display: flex; justify-content: space-between; align-items: center;">
                                    <span style="color: #c1c1c1; font-size: 13px;">Remove Duplicates</span>
                                    <label class="switch"><input type="checkbox" id="cf-remove-duplicates"><span class="sliderx"></span></label>
                                </div>
                                <div style="display: flex; justify-content: space-between; align-items: center;">
                                    <span style="color: #c1c1c1; font-size: 13px;">One Track per Artist</span>
                                    <label class="switch"><input type="checkbox" id="cf-one-per-artist"><span class="sliderx"></span></label>
                                </div>
                                <div style="display: flex; justify-content: space-between; align-items: center;">
                                    <span style="color: #c1c1c1; font-size: 13px;">Remove Trashed Songs</span>
                                    <label class="switch"><input type="checkbox" id="cf-remove-trashed"><span class="sliderx"></span></label>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                <div class="settings-right-wrapper" style="grid-column: 3; grid-row: 1;">
                    <div class="settings-title-wrapper" style="flex-shrink: 0;">
                        <div class="settings-title" style="display: flex; align-items: center;">
                            Range Filters
                            <span class="tooltip-container" style="display: inline-flex; align-items: center; margin-left: 6px;">
                                ${infoIconSvg.replace('margin-bottom: 4px;', 'margin-bottom: 0px;')}
                                <span class="custom-tooltip custom-tooltip-bottom" style="font-weight: normal; max-width: 240px;">Red sections indicate empty ranges where no songs exist based on your other active filters.</span>
                            </span>
                        </div>
                        <div style="display: flex; align-items: center; gap: 12px;">
                            <button id="resetRangeFiltersBtn" class="reset-filter-btn" title="Reset Range Filters">
                                ${resetIconSvg}
                            </button>
                            <label class="switch">
                                <input type="checkbox" id="rangeFilterToggle" checked>
                                <span class="sliderx"></span>
                            </label>
                        </div>
                    </div>
                    <div class="range-filters-items">
                        ${rangeFiltersHtml}
                    </div>
                    <div class="key-filter-block" id="keyFilterBlock">
                        <div class="key-filter-header" id="keyFilterHeaderBtn" style="cursor: pointer;">
                            <div class="settings-title" style="display: flex; align-items: center; margin: 0; pointer-events: none;">
                                <button class="caret-btn" style="pointer-events: none; margin-left: -5px; margin-right: 5px;">${caretIconSvg}</button>
                                Key (Camelot)
                            </div>
                            <div style="display: flex; align-items: center; gap: 10px;">
                                <button id="cfHarmonicToggleBtn" class="harmonic-toggle-btn">
                                    <span>Harmonic</span>
                                    <span class="tooltip-container" style="display: inline-flex; align-items: center;">
                                        ${infoIconSvg.replace('margin-bottom: 4px;', 'margin-bottom: 0px;')}
                                        <span class="custom-tooltip custom-tooltip-left" style="font-weight: normal; max-width: 240px; text-transform: none; white-space: normal;">When on, clicking a key selects it plus its harmonically compatible neighbors (±1 on the wheel and the relative major/minor), e.g. 8A also selects 7A, 9A and 8B.</span>
                                    </span>
                                </button>
                                <button id="resetKeyFilterBtn" class="reset-filter-btn" title="Reset Key Filter">
                                    ${resetIconSvg}
                                </button>
                            </div>
                        </div>
                        <div class="key-filter-content-wrapper">
                            <div class="key-filter-content">
                                <div class="key-pill-grid">
                                    ${keyFilterHtml}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
\x20\x20\x20\x20\x20\x20\x20\x20
        <div id="tab-tracklist" class="sp-tab-content">
            <div class="playlist-player-wrapper">
              <div class="playlist-wrapper">
                  <table class="tracklist-table ${isCompactMode ? 'compact-mode' : ''}">
                      <thead>
                          <tr>
                              ${tableHeaders}
                          </tr>
                      </thead>
                      <tbody>
                          ${tableRows}
                      </tbody>
                  </table>
              </div>
              <div class="view-controls-container" style="display: none;">
                  <button id="manageColumnsBtn" class="view-control-btn" title="Manage Columns">
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="3" x2="9" y2="21"></line></svg>
                      <span>Columns</span>
                  </button>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                  <button id="compactModeToggleBtn" class="view-control-btn icon-only ${isCompactMode ? 'active' : ''}" title="${isCompactMode ? 'Switch to Normal View' : 'Switch to Compact View'}">
                      ${
												isCompactMode
													? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 5h16M4 9.6h16M4 14.3h16M4 19h16" /></svg>`
													: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>`
											}
                  </button>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                  <div class="view-controls-divider"></div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                  <span class="max-rows-label">Rows:</span>
                  <select class="max-rows-select">
                      <option value="50">50</option>
                      <option value="100">100</option>
                      <option value="200">200</option>
                      <option value="300">300</option>
                      <option value="500">500</option>
                      <option value="700">800</option>
                      <option value="1000">1000</option>
                      <option value="all">All</option>
                  </select>
              </div>
            </div>
        </div>
\x20\x20\x20\x20\x20\x20\x20\x20
        <div class="shared-active-filters-container" style="padding: 0 28px 24px 28px; flex-shrink: 0;">
            <div class="settings-wrapper active-filters-wrapper" style="display: flex; flex-direction: column; min-height: 0; max-height: 180px;">
                <div class="settings-title-wrapper" style="margin-bottom: 12px; flex-shrink: 0; align-items: center;">
                    <div class="settings-title" style="margin-bottom: 0;">Active Filters</div>
                    <button id="resetAllFiltersBtn" style="background: transparent; border: none; color: #b3b3b3; cursor: pointer; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; transition: color 0.2s; padding: 0; display: none;" onmouseover="this.style.color='#fff'" onmouseout="this.style.color='#b3b3b3'">Clear All</button>
                </div>
                <div id="filter-summary-content" class="summary-content"></div>
            </div>
        </div>
    </div>
\x20\x20\x20\x20
    <div class="custom-filter-footer">
        <div class="footer-left">
            <label for="sort-type-select" style="color: #fff; font-size: 13px; font-weight: bold;">Sort By:</label>
            <div class="sort-controls-wrapper">
                <div class="sort-type-select-container">
                    <select class="sort-type-select" id="sort-type-select">
                        <option value="default">Original Order</option>
                        <option value="current">Current Order</option>
                        <option value="playCount">Play Count</option>
                        <option value="popularity">Popularity</option>
                        <option value="releaseDate">Release Date</option>
                        <option value="trueReleaseDate">True Release Date</option>
                        <option value="shuffle">Shuffle</option>
                    </select>
                </div>
                <button id="sortDirectionBtn" class="sort-direction-btn" title="Toggle Ascending/Descending"></button>
            </div>
        </div>

        <div class="playlist-stats-container" style="display: flex; align-items: center; justify-content: center; flex: 1; min-height: 24px;"></div>

        <div class="footer-right">
            <button id="btnQueue" class="action-btn action-btn-secondary">Add to Queue</button>
            ${canModifyCurrentPlaylist ? `<button id="btnModify" class="action-btn action-btn-secondary">Modify Current</button>` : ''}
            <button id="btnCreate" class="action-btn action-btn-primary">Create New Playlist</button>
        </div>
    </div>
    `
}
