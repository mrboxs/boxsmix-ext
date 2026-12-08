import { infoIconSvg } from '../icons.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import type { GenreTagsSettings } from './settings.ts'

const genreSeparatorOptions = [
	{ value: ',', text: ',' },
	{ value: '•', text: '•' },
	{ value: '|', text: '|' },
	{ value: '-', text: '-' },
	{ value: '–', text: '–' },
	{ value: '/', text: '/' },
	{ value: '·', text: '·' },
	{ value: '+', text: '+' },
	{ value: '~', text: '~' },
	{ value: ' ', text: 'ㅤ' },
]

export function genreSettingsMarkup(
	settings: GenreTagsSettings,
	escapeHtml: GenreTagsDependencies['escapeHtml']
) {
	const {
		showGenreTags,
		showGenreTagsNowPlaying,
		showGenreTagsArtistPage,
		genreSeparator,
		showGenresContextMenu,
		useGenrePlaylistDatabase,
		autoUpdateGenreModal,
		genreSourcesNpSpotifyTrack,
		genreSourcesNpSpotify,
		genreSourcesNpEveryNoise,
		genreSourcesNpDeezer,
		genreSourcesApSpotify,
		genreSourcesApEveryNoise,
	} = settings
	return `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
        *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        .sp-genre-header { padding: 27px 32px 12px !important; border-bottom: 1px solid #282828; flex-shrink: 0; }
        .sp-genre-title { margin: 0; }
        .sp-genre-body { padding: 20px 32px 25px !important; display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden; }
        .setting-row { display: flex; justify-content: space-between; align-items: center; padding: 5px 0; }
        .setting-label { color: #c1c1c1; font-size: 15px; font-weight: 500; }
        .section-header { font-weight: bold; font-size: 16px; color: white; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 4px; }
        .sp-separator-container { position: relative; display: flex; gap: 6px; }
        .np-input { background: #181818; border: 1px solid #444; color: white; padding: 4px 8px; border-radius: 4px; font-size: 13px; width: 50px; text-align: center; }
        .np-input:focus { border-color: #888; outline: none; }
        .toggle-sep-menu-btn { background: #333; border: 1px solid #444; color: #ccc; border-radius: 4px; width: 28px; cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .toggle-sep-menu-btn:hover { background: #444; color: white; }
        .separator-dropdown { display: none; position: absolute; background-color: #282828; border: 1px solid #444; border-radius: 4px; padding: 8px; width: 200px; z-index: 100; top: 100%; right: 0; box-shadow: 0 4px 12px rgba(0,0,0,0.5); grid-template-columns: repeat(5, 1fr); gap: 4px; margin-top: 4px; }
        .separator-dropdown.visible { display: grid; }
        .separator-option { background: #3e3e3e; border: none; color: #eee; border-radius: 4px; padding: 6px 0; cursor: pointer; font-size: 14px; text-align: center; display: flex; align-items: center; justify-content: center; }
        .separator-option:hover { background: #555; color: white; }
        .switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
        .switch input { opacity: 0; width: 0; height: 0; }
        .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
        .sliderx:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
        input:checked + .sliderx { background-color: #1DB954; }
        input:checked + .sliderx:before { transform: translateX(16px); }
        .custom-tooltip { display: none; visibility: hidden; position: absolute; z-index: 1000; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 14px; max-width: min(240px, 75vw); width: max-content; bottom: 100%; left: 50%; transform: translateX(-50%); margin-bottom: 5px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); line-height: 1.4; word-wrap: break-word; text-align: left; }
        .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: 50%; margin-left: -5px; border-width: 5px; border-style: solid; border-color: #373737 transparent transparent transparent; }
        .custom-tooltip.tooltip-bottom { bottom: auto; top: 100%; margin-bottom: 0; margin-top: 5px; }
        .custom-tooltip.tooltip-bottom::after { top: auto; bottom: 100%; border-color: transparent transparent #373737 transparent; }
        .tooltip-container { position: relative; display: inline-block; vertical-align: middle; margin-left: 6px; }
        .tooltip-container:hover .custom-tooltip { display: block; visibility: visible; }
        .genre-modal-layout { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; padding-right: 8px; scrollbar-width: thin; scrollbar-color: #555 transparent; }
        .genre-modal-layout::-webkit-scrollbar { width: 8px; }
        .genre-modal-layout::-webkit-scrollbar-track { background: transparent; }
        .genre-modal-layout::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
        .genre-col { display: flex; flex-direction: column; gap: 24px; }
        @media (max-width: 640px) {
          .genre-modal-layout { grid-template-columns: 1fr; gap: 20px; }
        }
      </style>
      <div class="sp-genre-header">
          <h1 class="sp-genre-title"><span style='font-size: 25px; color: white;'>Genre Tag Settings</span></h1>
      </div>
      <div class="sp-genre-body">
          <div class="genre-modal-layout">
              <div class="genre-col">
                  <div style="display: flex; flex-direction: column; gap: 4px;">
                      <div class="section-header">UI Integrations</div>
                      <div class="setting-row">
                          <div style="display: flex; align-items: center;">
                              <label class="setting-label" style="color: white;" for="showGenreTagsMasterToggle">Enable UI Tags</label>
                          </div>
                          <label class="switch">
                              <input type="checkbox" id="showGenreTagsMasterToggle" ${showGenreTags ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                      <div id="ui-tags-sub-settings" style="display: flex; flex-direction: column; gap: 4px; padding-left: 16px; border-left: 2px solid #282828; margin-left: 6px; transition: opacity 0.2s; ${showGenreTags ? '' : 'opacity: 0.5; pointer-events: none;'}">
                          <div class="setting-row">
                              <label class="setting-label" for="showTagsNpToggle">Now Playing View</label>
                              <label class="switch">
                                  <input type="checkbox" id="showTagsNpToggle" ${showGenreTagsNowPlaying ? 'checked' : ''}>
                                  <span class="sliderx"></span>
                              </label>
                          </div>
                          <div class="setting-row">
                              <label class="setting-label" for="showTagsApToggle">Artist Page</label>
                              <label class="switch">
                                  <input type="checkbox" id="showTagsApToggle" ${showGenreTagsArtistPage ? 'checked' : ''}>
                                  <span class="sliderx"></span>
                              </label>
                          </div>
                          <div class="setting-row">
                              <div style="display: flex; align-items: center;">
                                  <label class="setting-label">Now Playing Separator</label>
                              </div>
                              <div class="sp-separator-container">
                                  <input type="text" class="np-input" id="genreSeparatorInput" value="${escapeHtml(genreSeparator, '')}" placeholder="," maxlength="10">
                                  <button class="toggle-sep-menu-btn" id="genreSeparatorBtn" title="Presets">▼</button>
                                  <div class="separator-dropdown" id="genreSeparatorDropdown">
                                      ${genreSeparatorOptions.map((sep) => `<div class="separator-option" data-val="${sep.value}">${sep.text}</div>`).join('')}
                                  </div>
                              </div>
                          </div>
                      </div>
                      <div class="setting-row" style="margin-top: 4px;">
                          <div style="display: flex; align-items: center;">
                              <label class="setting-label" style="color: white;" for="showGenresCtxToggle2">Context Menus: Show Genres</label>
                              <span class="tooltip-container">
                                  ${infoIconSvg}
                                  <span class="custom-tooltip">Adds a "Show Genres" option to track, playlist, and album right-click menus to view a popup window of genres.</span>
                              </span>
                          </div>
                          <label class="switch">
                              <input type="checkbox" id="showGenresCtxToggle2" ${showGenresContextMenu ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                  </div>
                  <div style="display: flex; flex-direction: column; gap: 4px; margin-top: 8px;">
                      <div class="section-header">Behavior</div>
                      <div class="setting-row">
                          <div style="display: flex; align-items: center;">
                              <label class="setting-label" for="useGenreDbToggle">Link to EveryNoise Playlists</label>
                              <span class="tooltip-container">
                                  ${infoIconSvg}
                                  <span class="custom-tooltip">If enabled, clicking a genre tag opens a specific curated playlist (e.g. The Sound of Pop) if available.<br><br>If disabled, it searches for the genre on Spotify.</span>
                              </span>
                          </div>
                          <label class="switch">
                              <input type="checkbox" id="useGenreDbToggle" ${useGenrePlaylistDatabase ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                      <div class="setting-row">
                          <div style="display: flex; align-items: center;">
                              <label class="setting-label" for="autoUpdateModalToggle">Auto-Update Open Window</label>
                              <span class="tooltip-container">
                                  ${infoIconSvg}
                                  <span class="custom-tooltip">If the Genre Details window is open, automatically update it when the song changes.</span>
                              </span>
                          </div>
                          <label class="switch">
                              <input type="checkbox" id="autoUpdateModalToggle" ${autoUpdateGenreModal ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                      <div class="setting-row">
                          <div style="display: flex; align-items: center;">
                              <label class="setting-label">Genre Blacklist</label>
                          </div>
                          <button id="openBlacklistFromGenreSettingsBtn" class="main-buttons-button main-button-secondary" style="padding: 4px 12px; border-radius: 16px; border: 1px solid #666; cursor: pointer; color: white; font-weight: 500; font-size: 12px; background-color: transparent; transition: background-color 0.2s;">Manage</button>
                      </div>
                  </div>
              </div>
              <div class="genre-col">
                  <div style="display: flex; flex-direction: column; gap: 4px;">
                      <div class="section-header">Track Genre Sources</div>
                      <div class="setting-row">
                          <label class="setting-label" for="npSpotifyTrackToggle">Spotify (Track Tags)</label>
                          <label class="switch">
                              <input type="checkbox" id="npSpotifyTrackToggle" ${genreSourcesNpSpotifyTrack ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                      <div class="setting-row">
                          <label class="setting-label" for="npSpotifyToggle">Spotify (Artist Tags)</label>
                          <label class="switch">
                              <input type="checkbox" id="npSpotifyToggle" ${genreSourcesNpSpotify ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                      <div class="setting-row">
                          <label class="setting-label" for="npEveryNoiseToggle">Every Noise (Artist Tags)</label>
                          <label class="switch">
                              <input type="checkbox" id="npEveryNoiseToggle" ${genreSourcesNpEveryNoise ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                      <div class="setting-row">
                          <label class="setting-label" for="npDeezerToggle">Deezer (Album Tags)</label>
                          <label class="switch">
                              <input type="checkbox" id="npDeezerToggle" ${genreSourcesNpDeezer ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                  </div>
                  <div style="display: flex; flex-direction: column; gap: 4px;">
                      <div class="section-header">Artist Page Sources</div>
                      <div class="setting-row">
                          <label class="setting-label" for="apSpotifyToggle">Spotify (Artist Tags)</label>
                          <label class="switch">
                              <input type="checkbox" id="apSpotifyToggle" ${genreSourcesApSpotify ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                      <div class="setting-row">
                          <label class="setting-label" for="apEveryNoiseToggle">Every Noise (Artist Tags)</label>
                          <label class="switch">
                              <input type="checkbox" id="apEveryNoiseToggle" ${genreSourcesApEveryNoise ? 'checked' : ''}>
                              <span class="sliderx"></span>
                          </label>
                      </div>
                  </div>
              </div>
          </div>
          <div style="display: flex; justify-content: flex-end; margin-top: 20px; padding-top: 15px; border-top: 1px solid #282828; flex-shrink: 0;">
              <button id="doneGenreSources" class="main-buttons-button main-button-primary" style="padding: 8px 24px; border-radius: 20px; border: none; cursor: pointer; background-color: #1ED760; color: black; font-weight: 550; font-size: 13px; text-transform: uppercase; transition: all 0.04s ease;">
                Done
              </button>
          </div>
      </div>
`
}
