import { closeIcon24Svg, infoIconSvg, settingsSvg } from '../icons.ts'
import { firstNonempty } from '../track-format.ts'
import type { NowPlayingDependencies } from './dependencies.ts'
import type { NowPlayingConfig, NowPlayingPosition } from './settings.ts'

export const settingsToggleSelector = '#showNowPlayingDataToggle'
export const settingsButtonSelector = '#nowPlayingSettingsBtn'

export function nowPlayingSettingsRow(enabled: boolean) {
	return `
    <div class="setting-row" id="showNowPlayingDataSetting">
        <label class="col description">
            Now Playing Extra Data
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Shows extra data like Release Date or Play Count next to the title or artist in the Now Playing bar.</span>
            </span>
        </label>
        <div class="col action">
            <button id="nowPlayingSettingsBtn" class="column-settings-button" title="Now Playing Data Settings">
                ${settingsSvg}
            </button>
            <label class="switch">
                <input type="checkbox" id="showNowPlayingDataToggle" ${enabled ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>`
}

const addPillIconSvg = `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0a1 1 0 0 1 1 1v6h6a1 1 0 1 1 0 2H9v6a1 1 0 1 1-2 0V9H1a1 1 0 0 1 0-2h6V1a1 1 0 0 1 1-1z"/></svg>`
const dataTypes = new Map([
	['releaseDate', 'Release Date'],
	['trueReleaseDate', 'True Release Date'],
	['playCount', 'Play Count'],
	['popularity', 'Popularity'],
	['tempo', 'Tempo (BPM)'],
	['energy', 'Energy'],
	['danceability', 'Danceability'],
	['valence', 'Valence'],
	['key', 'Key'],
])

const dateFormats: Array<[string, string]> = [
	['YYYY', 'YYYY'],
	['YYYY-MM-DD', 'YYYY-MM-DD'],
	['MM-DD-YYYY', 'MM-DD-YYYY'],
	['MMM D, YYYY', 'Month D, YYYY'],
]
const formats = new Map<string, Array<[string, string]>>([
	['releaseDate', dateFormats],
	['trueReleaseDate', dateFormats],
	[
		'playCount',
		[
			['raw', 'Full (1,234,567)'],
			['abbreviated', 'Short (1.2M)'],
			['rounded_abbreviated', 'Simple (1M)'],
		],
	],
	[
		'popularity',
		[
			['raw', 'Raw Number (75)'],
			['percentage', 'Percentage (75%)'],
			['with_label', 'Label (Pop: 75)'],
		],
	],
	[
		'tempo',
		[
			['with_unit', '120 BPM'],
			['raw', '120'],
		],
	],
	[
		'key',
		[
			['standard', 'Standard (Cm)'],
			['camelot', 'Camelot (5A)'],
			['openkey', 'Open Key (4d)'],
			['full_name', 'Full Name (C Minor)'],
			['standard_camelot', 'Standard + Camelot (Cm (5A))'],
		],
	],
])
const defaultFormats: Array<[string, string]> = [
	['raw', 'Raw Value'],
	['percentage', 'Percentage'],
]
const separators = [
	'•',
	'●',
	'▪',
	'■',
	'▢',
	'|',
	'❚',
	'-',
	'–',
	'—',
	'/',
	'//',
	'〢',
	'::',
	'≡',
	'►',
	'▸',
	'➔',
	'◆',
	'✦',
	'★',
	'✶',
	'✵',
	'✳',
	'♪',
	'✕',
	'╳',
	' ',
]

export function formatsFor(type: string) {
	return formats.get(type) ?? defaultFormats
}

export type NowPlayingEditor = {
	section: NowPlayingPosition | null
	index: number
}

export function nowPlayingSettingsMarkup(
	config: NowPlayingConfig,
	editor: NowPlayingEditor,
	animate: boolean,
	escapeHtml: NowPlayingDependencies['escapeHtml']
) {
	function sectionMarkup(section: NowPlayingPosition, title: string) {
		const { enabled, items } = config[section]
		const isEditing = editor.section === section
		const pills = items
			.map((item, index) => {
				const active = isEditing && editor.index === index
				const label = dataTypes.get(item.type) ?? escapeHtml(item.type, '')
				const separator = item.separator
					? `<span style="opacity:0.6; font-size:10px; margin-left:4px;">${escapeHtml(item.separator, '')}</span>`
					: ''
				return `<div class="np-pill ${active ? 'active' : ''}" data-section="${section}" data-index="${index}">${label}${separator}</div>`
			})
			.join('')
		const item = isEditing ? items[editor.index] : undefined
		const itemPanel = item
			? `
            <div class="item-settings-panel ${animate ? 'animate' : ''}">
                <div class="setting-group">
                    <span class="setting-label">Data Type</span>
                    <select class="np-select item-type-select" data-section="${section}" data-index="${editor.index}">
                        ${Array.from(dataTypes, ([value, label]) => option(value, label, item.type)).join('')}
                    </select>
                </div>
                <div class="setting-group">
                    <span class="setting-label">Format Style</span>
                    <select class="np-select item-format-select" data-section="${section}" data-index="${editor.index}">
                        ${formatsFor(item.type)
													.map(([value, label]) =>
														option(
															value,
															label,
															firstNonempty(item.format) ?? 'raw'
														)
													)
													.join('')}
                    </select>
                </div>
                <div class="setting-group">
                    <span class="setting-label">Separator</span>
                    <div class="sp-separator-container">
                        <input type="text" class="np-input item-separator-input" value="${escapeHtml(item.separator ?? '', '')}" placeholder="None" data-section="${section}" data-index="${editor.index}">
                        <button class="toggle-sep-menu-btn" title="Presets">▼</button>
                        <div class="separator-dropdown">
                            ${separators.map((sep) => `<div class="separator-option" data-val="${sep}">${sep === ' ' ? 'ㅤ' : sep}</div>`).join('')}
                        </div>
                    </div>
                </div>
                <div class="panel-actions">
                    <div style="display:flex; gap:8px;">
                        <button class="move-btn move-left" data-section="${section}" data-index="${editor.index}" ${editor.index === 0 ? 'disabled' : ''}>&larr; Move Left</button>
                        <button class="move-btn move-right" data-section="${section}" data-index="${editor.index}" ${editor.index === items.length - 1 ? 'disabled' : ''}>Move Right &rarr;</button>
                    </div>
                    <button class="delete-btn" data-section="${section}" data-index="${editor.index}">Remove Item</button>
                </div>
            </div>`
			: ''

		return `
            <div class="config-section ${enabled ? '' : 'disabled'}">
                <div class="section-header">
                    <span class="section-title">${title}</span>
                    <label class="switch">
                        <input type="checkbox" class="section-toggle" data-section="${section}" ${enabled ? 'checked' : ''}>
                        <span class="sliderx"></span>
                    </label>
                </div>
                <div class="pills-container">
                    ${pills}
                    <button class="add-pill-btn" data-section="${section}" title="Add Data Point">
                        ${addPillIconSvg}
                    </button>
                </div>
                ${itemPanel}
            </div>`
	}

	return `
            <style>
              :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
              *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
              .np-modal-header { padding: 24px 32px 16px; border-bottom: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; flex-shrink: 0; }
              .np-modal-title { font-size: 24px; font-weight: 700; color: white; margin: 0; }
              .np-close-btn { background: none; border: none; color: #b3b3b3; cursor: pointer; padding: 4px; display: flex; transition: color 0.2s; }
              .np-close-btn:hover { color: white; }
              .np-modal-body { padding: 24px 32px; overflow-y: auto; flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 32px; scrollbar-width: thin; scrollbar-color: #555 transparent; }
              .np-modal-body::-webkit-scrollbar { width: 8px; }
              .np-modal-body::-webkit-scrollbar-thumb { background-color: #555; border-radius: 4px; border: 2px solid #181818; }
              .config-section { display: flex; flex-direction: column; gap: 16px; }
              .section-header { display: flex; align-items: center; justify-content: space-between; }
              .section-title { font-size: 16px; font-weight: 700; color: white; }
              .pills-container { display: flex; flex-wrap: wrap; gap: 8px; background: #242424; padding: 12px; border-radius: 8px; border: 1px solid #333; min-height: 56px; align-items: center; }
              .config-section.disabled .pills-container { opacity: 0.5; pointer-events: none; }
              .np-pill { background: #3e3e3e; color: #eee; border-radius: 16px; padding: 6px 12px; font-size: 13px; font-weight: 500; cursor: pointer; user-select: none; display: flex; align-items: center; gap: 6px; border: 1px solid transparent; transition: all 0.2s ease; }
              .np-pill:hover { background: #4e4e4e; border-color: #666; }
              .np-pill.active { background: #1ED760; color: black; border-color: #1ED760; }
              .add-pill-btn { width: 32px; height: 32px; border-radius: 50%; border: 1px solid #555; background: transparent; color: #aaa; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s; }
              .add-pill-btn:hover { border-color: #fff; color: #fff; background: rgba(255,255,255,0.1); }
              .item-settings-panel { background: #2a2a2a; border: 1px solid #3e3e3e; border-radius: 8px; padding: 16px; margin-top: 4px; display: grid; grid-template-columns: 1.2fr 1.2fr 0.6fr; gap: 12px; }
              .item-settings-panel.animate { animation: slideDown 0.2s ease; }
              .item-settings-panel.exiting { animation: slideUp 0.2s ease forwards; pointer-events: none; }
              @keyframes slideDown { from { opacity: 0; transform: translateY(-5px); } to { opacity: 1; transform: translateY(0); } }
              @keyframes slideUp { from { opacity: 1; transform: translateY(0); } to { opacity: 0; transform: translateY(-5px); } }
              .setting-group { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
              .setting-label { font-size: 11px; color: #b3b3b3; text-transform: uppercase; font-weight: 700; letter-spacing: 0.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
              .np-select, .np-input { background: #181818; border: 1px solid #444; color: white; padding: 8px; border-radius: 4px; font-size: 13px; width: 100%; }
              .np-select:focus, .np-input:focus { border-color: #888; outline: none; }
              .sp-separator-container { position: relative; display: flex; gap: 6px; margin: 0; }
              .toggle-sep-menu-btn { background: #333; border: 1px solid #444; color: #ccc; border-radius: 4px; width: 32px; cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
              .toggle-sep-menu-btn:hover { background: #444; color: white; }
              .separator-dropdown { display: none; position: absolute; background-color: #282828; border: 1px solid #444; border-radius: 4px; padding: 8px; width: 250px; z-index: 100; top: 100%; right: 0; box-shadow: 0 4px 12px rgba(0,0,0,0.5); grid-template-columns: repeat(7, 1fr); gap: 4px; margin-top: 4px; }
              .separator-dropdown.visible { display: grid; }
              .separator-option { background: #3e3e3e; border: none; color: #eee; border-radius: 4px; padding: 6px 0; cursor: pointer; font-size: 14px; text-align: center; display: flex; align-items: center; justify-content: center; }
              .separator-option:hover { background: #555; color: white; }
              .panel-actions { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; margin-top: 8px; padding-top: 16px; border-top: 1px solid #3e3e3e; }
              .move-btn { background: transparent; border: 1px solid #555; color: #ccc; padding: 4px 12px; border-radius: 4px; cursor: pointer; font-size: 12px; }
              .move-btn:hover { border-color: #fff; color: #fff; }
              .move-btn:disabled { opacity: 0.3; cursor: default; border-color: #555; color: #ccc; }
              .delete-btn { background: rgba(220, 53, 69, 0.2); border: 1px solid rgba(220, 53, 69, 0.5); color: #ff6b6b; padding: 6px 16px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: 600; }
              .delete-btn:hover { background: rgba(220, 53, 69, 0.4); color: white; }
              .switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
              .switch input { opacity: 0; width: 0; height: 0; }
              .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
              .sliderx:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
              input:checked + .sliderx { background-color: #1DB954; }
              input:checked + .sliderx:before { transform: translateX(16px); }
              .switch.disabled .sliderx { opacity: 0.5; cursor: not-allowed; }
              .np-modal-footer { padding: 20px 32px; border-top: 1px solid #282828; display: flex; justify-content: flex-end; flex-shrink: 0; flex-wrap: wrap; }
              .save-btn { background: #1ED760; color: black; border: none; padding: 10px 24px; border-radius: 24px; font-weight: 700; cursor: pointer; font-size: 14px; }
              .save-btn:hover { background: #3BE377; }
              @media (max-width: 560px) {
                .item-settings-panel { grid-template-columns: 1fr; }
                .panel-actions { flex-wrap: wrap; gap: 8px; }
              }
            </style>
            <div class="np-modal-header">
                <h2 class="np-modal-title">Now Playing Data</h2>
                <button class="np-close-btn" id="np-close-x">${closeIcon24Svg}</button>
            </div>
            <div class="np-modal-body">
                ${sectionMarkup('title', 'Next to Track Title')}
                ${sectionMarkup('artist', 'Next to Artist Name')}
            </div>
            <div class="np-modal-footer">
                <button class="save-btn" id="np-save-btn">Done</button>
            </div>
        `
}

function option(value: string, label: string, selected: string) {
	return `<option value="${value}" ${selected === value ? 'selected' : ''}>${label}</option>`
}
