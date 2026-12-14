import boxsmixPackage from '../../../package.json' with { type: 'json' }
import { extraColumnSettingsStyles } from '../extra-columns/styles.ts'
import { closeModalIcon20Svg, infoIconSvg, settingsSvg } from '../icons.ts'
import type { SettingsModalDependencies } from './dependencies.ts'

const historyIconSvg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M4 12C4 16.4183 7.58172 20 12 20C16.4183 20 20 16.4183 20 12C20 7.58172 16.4183 4 12 4C9.61061 4 7.46589 5.04751 6 6.70835C5.91595 6.80358 5.83413 6.90082 5.75463 7M12 8V12L14.5 14.5M5.75391 4.00391V7.00391H8.75391" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const backupRestoreIconSvg = `<svg width="23" height="23" viewBox="0 0 24 24" fill="none"><path d="M12 3V14M12 14L8.5 10.5M12 14L15.5 10.5M4 15V17C4 18.6569 5.34315 20 7 20H17C18.6569 20 20 18.6569 20 17V15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const coffeeIconSVG = `<svg width="24px" height="24px" viewBox="0 0 24 24" fill="none"><path d="M18.5 7H19C19.4647 7 19.697 7 19.8902 7.03843C20.6836 7.19624 21.3038 7.81644 21.4616 8.60982C21.5 8.80302 21.5 9.03535 21.5 9.5C21.5 9.96465 21.5 10.197 21.4616 10.3902C21.3038 11.1836 20.6836 11.8038 19.8902 11.9616C19.697 12 19.4647 12 19 12H18.5M3 20H21M12 17C10.6055 17 9.90821 17 9.33277 16.8619C7.50453 16.4229 6.07707 14.9955 5.63815 13.1672C5.5 12.5918 5.5 11.8945 5.5 10.5L5.5 7.2C5.5 6.0799 5.5 5.51984 5.71799 5.09202C5.90973 4.7157 6.21569 4.40974 6.59202 4.21799C7.01984 4 7.57989 4 8.7 4L15.3 4C16.4201 4 16.9802 4 17.408 4.21799C17.7843 4.40973 18.0903 4.71569 18.282 5.09202C18.5 5.51984 18.5 6.07989 18.5 7.2V10.5C18.5 11.8945 18.5 12.5918 18.3619 13.1672C17.9229 14.9955 16.4955 16.4229 14.6672 16.8619C14.0918 17 13.3945 17 12 17Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const liveChatIconSVG = `<svg width="24px" height="24px" viewBox="0 0 24 24" fill="none"><path d="M19.4003 18C19.7837 17.2499 20 16.4002 20 15.5C20 12.4624 17.5376 10 14.5 10C11.4624 10 9 12.4624 9 15.5C9 18.5376 11.4624 21 14.5 21L21 21C21 21 20 20 19.4143 18.0292M18.85 12C18.9484 11.5153 19 11.0137 19 10.5C19 6.35786 15.6421 3 11.5 3C7.35786 3 4 6.35786 4 10.5C4 11.3766 4.15039 12.2181 4.42676 13C5.50098 16.0117 3 18 3 18H9.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`

export function renderSettingsMarkup(
	deps: SettingsModalDependencies,
	hasNewUpdate: boolean
) {
	const {
		preferences,
		extraColumns,
		artistDiscography,
		likeButton,
		nowPlayingData,
		genreTags,
		genreBlacklist,
		ui: { escapeHtml },
	} = deps
	const {
		addToQueueEnabled,
		createPlaylistAfterSort,
		sortCurrentPlaylistEnabled,
		openPlaylistAfterSortEnabled,
		boxsmixFolderName,
		placePlaylistsInFolder,
		useEnergyWaveShuffle,
		localFilesHandling,
		colorSortMode,
		showShuffleContextMenu,
		createPlaylistPrivate,
		changeTitleOnCreate,
		changeDescriptionOnCreate,
		changeTitleOnModify,
		changeDescriptionOnModify,
		overwriteCustomDescription,
		preserveDateBehavior,
	} = preferences
	const headerHtml = `
      <div class="sp-settings-header" style="padding: 29px 32px 19px 32px !important; flex-shrink: 0; display: flex; justify-content: space-between; align-items: center;">
          <h1 class="sp-settings-title" style="display: flex; align-items: center; margin: 0;">
              <span style='font-size: 29px; color: white;'>BoxsMix Settings</span>
              <span class='version-tag' id="boxsmixVersionTag" title="View Update History & Changelog">
                  v${boxsmixPackage.version}
                  ${hasNewUpdate ? `<div class="version-dot" id="boxsmixVersionDot"></div>` : ''}
              </span>
          </h1>
          <div style="display: flex; align-items: center; position: relative; gap: 14px;">
              <button id="backupRestoreSettingsBtn" title="Backup & Restore Settings" style="background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; display: flex; align-items: center; transition: color 0.2s ease;">
                  ${backupRestoreIconSvg}
              </button>
              <button id="notificationHistoryBtn" title="Notification History" style="background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; display: flex; align-items: center; transition: color 0.2s ease;">
                  ${historyIconSvg}
              </button>
              <button class="sp-settings-close-btn" id="closeSettingsModal" aria-label="Close" style="background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; display: flex; align-items: center;">
                ${closeModalIcon20Svg}
              </button>
              <div id="notificationHistoryDropdown" class="sp-notification-history-dropdown">
                  <div class="sp-notif-history-header-wrapper">
                      <div class="sp-notif-history-header">Notification History</div>
                      <button id="clearNotifHistoryBtn" class="sp-notif-clear-btn" title="Clear History">Clear</button>
                  </div>
                  <div class="sp-notif-history-list"></div>
              </div>
          </div>
      </div>
    `

	return `
    <style>
      :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
      *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
      .sp-settings-main-section { overflow-y: auto !important; overflow-x: hidden !important; padding: 16px 45px 16px 45px !important; flex-grow: 1; min-height: 0; scrollbar-width: thin; scrollbar-color: #333333 #181818; transform: translateZ(0); will-change: transform; }
      .sp-settings-main-section::-webkit-scrollbar { width: 8px; }
      .sp-settings-main-section::-webkit-scrollbar-track { background: #282828; border-radius: 4px; }
      .sp-settings-main-section::-webkit-scrollbar-thumb { background-color: #5a5a5a; border-radius: 4px; }
      .sp-settings-main-section::-webkit-scrollbar-thumb:hover { background-color: #7a7a7a; }
      .boxsmix-settings-footer { flex-shrink: 0; padding: 10px 25px; background-color: #181818; border-top: 1px solid #282828; display: flex; justify-content: center; align-items: center; position: relative; height: 61px; box-sizing: border-box; }
      .boxsmix-settings-footer .live-chat-button { position: absolute; right: 25px; }
      .boxsmix-settings-footer .support-me-button { position: absolute; left: 25px; }
      .boxsmix-settings-footer .github-link-container a { color: #1ED760 !important; font-size: 14px; text-decoration: none; }
      .boxsmix-settings-footer .github-link-container a:hover { text-decoration: underline; }
      .footer-icon-button { background: none; border: none; cursor: pointer; padding: 0; color: white; display: flex; align-items: center; transition: color 0.1s ease-in-out; }
      .footer-icon-button.active, .footer-icon-button:hover { color: #1ED760; }
      .col { padding: 0; }
      .setting-row::after { content: ""; display: table; clear: both; }
      .setting-row { padding: 5px 0; align-items: center; }
      .setting-row .col.description { float: left; padding-right: 10px; width: auto; color: #c1c1c1; }
      .setting-row .col.action { display: flex; float: right; align-items: center; justify-content: flex-end; text-align: right; gap: 8px; position: relative; }
      select { padding: 2px 8px; border-radius: 15px; border: 1px solid #434343; background: #282828; color: white; cursor: pointer; font-size: 13px; max-width: 130px; height: auto; }
      #preserveDateBehaviorSelect, #localFilesHandlingSelect, #colorSortModeSelect, #artistDiscographyDedupModeSelect { field-sizing: content; }
      select.column-type-select { flex-grow: 1; margin-right: 5px; width: 125px; }
      select:disabled, select:disabled:hover { opacity: 0.5; cursor: not-allowed; background-color: #282828 !important; border-color: #434343 !important; color: white !important; }
      .setting-row.dependent-disabled { opacity: 0.5; pointer-events: none; }
      .column-settings-button { background: none; border: none; margin: 0; cursor: pointer; display: flex; align-items: center; justify-content: center; width: 28px; height: 24px; opacity: 0.7; transition: opacity 0.2s; }
      .column-settings-button:hover { opacity: 1; }
      .column-settings-button svg { width: 20px; height: 20px; fill: #b3b3b3; }
      .column-settings-button:hover svg { fill: #ffffff; }
      .column-settings-button:disabled { opacity: 0.3; cursor: not-allowed; }
      ${extraColumnSettingsStyles}
      .column-settings-dropdown { display: none; position: absolute; background-color: #282828; min-width: 140px; box-shadow: 0px 8px 16px 0px rgba(0,0,0,0.2); z-index: 1001; border-radius: 4px; padding: 4px 0; left: -55px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #555 #282828; }
      .column-settings-dropdown::-webkit-scrollbar { width: 8px; }
      .column-settings-dropdown::-webkit-scrollbar-track { background: rgba(0, 0, 0, 0.1); border-radius: 4px; }
      .column-settings-dropdown::-webkit-scrollbar-thumb { background-color: #555; border-radius: 4px; border: 2px solid #282828; }
      .column-settings-dropdown::-webkit-scrollbar-thumb:hover { background-color: #777; }
      .column-settings-dropdown button { color: #b3b3b3; padding: 6px 12px; text-decoration: none; display: block; width: 100%; text-align: left; background: none; border: none; cursor: pointer; font-size: 13px; }
      .column-settings-dropdown button:hover { background-color: rgba(255, 255, 255, 0.1); color: #ffffff; }
      .column-settings-dropdown button.selected { color: #1ed760; background-color: rgba(30, 215, 96, 0.1); }
      .setting-row#githubLink { display: flex; justify-content: center; margin-top: 5px; }
      .setting-row#githubLink .col.description { float: none; text-align: center; width: auto; padding: 0; }
      .switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
      .switch input { opacity: 0; width: 0; height: 0; }
      .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
      .sliderx:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
      #vinylModeToggle:focus-visible + .sliderx { outline: 2px solid white; outline-offset: 3px; }
      input:checked + .sliderx { background-color: #1DB954; }
      input:checked + .sliderx:before { transform: translateX(16px); }
      .switch.disabled .sliderx { opacity: 0.5; cursor: not-allowed; }
      .tooltip-container { position: relative; display: inline-block; vertical-align: middle; }
      .custom-tooltip { visibility: hidden; position: absolute; z-index: 1; background-color: #373737; color: white; padding: 8px 12px; border-radius: 4px; font-size: 14px; max-width: min(240px, 75vw); width: max-content; bottom: 100%; left: 50%; transform: translateX(-50%); margin-bottom: 5px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); line-height: 1.4; word-wrap: break-word; }
      .custom-tooltip::after { content: ""; position: absolute; top: 100%; left: 50%; margin-left: -5px; border-width: 5px; border-style: solid; border-color: #373737 transparent transparent transparent; }
      .custom-tooltip.wide { max-width: min(380px, 80vw); }
      .custom-tooltip strong { color: #1ED760; font-weight: 700; }
      .custom-tooltip.flip-bottom { bottom: auto; top: 100%; margin-bottom: 0; margin-top: 5px; }
      .custom-tooltip.flip-bottom::after { top: auto; bottom: 100%; border-color: transparent transparent #373737 transparent; }
      .tooltip-container:hover .custom-tooltip { visibility: visible; }
      .version-tag { font-size: 13px; color: #b3b3b3; margin-left: 12px; vertical-align: middle; background: rgba(255,255,255,0.05); padding: 3px 10px; border-radius: 8px; cursor: pointer; transition: all 0.2s ease; position: relative; border: 1px solid transparent; user-select: none; }
      .version-tag:hover { background: rgba(255,255,255,0.1); color: white; border-color: rgba(255,255,255,0.2); }
      .version-dot { position: absolute; top: -2px; right: -2px; width: 10px; height: 10px; background-color: #1ed760; border-radius: 50%; box-shadow: 0 0 8px rgba(30,215,96,0.6); border: 2px solid #181818; pointer-events: none; }
      .github-link-container { display: flex; justify-content: center; margin-top: 10px; padding-bottom: 10px; }
      .sp-settings-close-btn { background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; transition: color 0.2s ease; }
      .sp-settings-close-btn:hover { color: #ffffff; }
      .sp-notification-history-dropdown { position: absolute; top: 100%; right: 0; width: min(320px, 85vw); background-color: #282828; border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,0.5); border: 1px solid #3e3e3e; display: flex; flex-direction: column; z-index: 2005; opacity: 0; visibility: hidden; transform: translateY(-10px); transition: opacity 0.2s ease, transform 0.2s ease, visibility 0.2s; pointer-events: none; }
      .sp-notification-history-dropdown.visible { opacity: 1; visibility: visible; transform: translateY(10px); pointer-events: auto; }
      .sp-notif-history-header-wrapper { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; border-bottom: 1px solid #3e3e3e; }
      .sp-notif-history-header { font-weight: 700; font-size: 14px; color: white; }
      .sp-notif-clear-btn { background: transparent; border: none; color: #888; cursor: pointer; font-size: 12px; font-weight: 500; transition: color 0.2s; padding: 0; }
      .sp-notif-clear-btn:hover { color: #f15e6c; }
      .sp-notif-history-list { max-height: 350px; overflow-y: auto; padding: 8px 0; scrollbar-width: thin; scrollbar-color: #555 transparent; }
      .sp-notif-history-list::-webkit-scrollbar { width: 6px; }
      .sp-notif-history-list::-webkit-scrollbar-thumb { background-color: #555; border-radius: 3px; }
      .sp-notif-item { padding: 10px 16px; display: flex; flex-direction: column; gap: 4px; border-left: 3px solid transparent; }
      .sp-notif-item:hover { background-color: rgba(255,255,255,0.05); }
      .sp-notif-item.info { border-left-color: #2e77d0; }
      .sp-notif-item.error { border-left-color: #e91429; }
      .sp-notif-item.warning { border-left-color: #FFC107; }
      .sp-notif-item.sticky { border-left-color: #1db954; }
      .sp-notif-time { font-size: 11px; color: #888; }
      .sp-notif-text { font-size: 13px; color: #e0e0e0; line-height: 1.4; word-wrap: break-word; }
      .sp-notif-empty { padding: 20px; text-align: center; color: #888; font-size: 13px; font-style: italic; }
      #notificationHistoryBtn:hover, #notificationHistoryBtn.active, #backupRestoreSettingsBtn:hover { color: #ffffff !important; }
      @media (max-width: 480px) {
        .sp-settings-header { padding: 20px 20px 14px 20px !important; }
        .sp-settings-main-section { padding: 16px 20px !important; }
        .boxsmix-settings-footer { padding: 10px 44px; height: auto !important; min-height: 54px; text-align: center; }
        .boxsmix-settings-footer .support-me-button { left: 14px; }
        .boxsmix-settings-footer .live-chat-button { right: 14px; }
      }
    </style>
    ${headerHtml}
    <div class="sp-settings-main-section">
    <div style="display: flex; flex-direction: column; gap: 8px;">

    <div style="color: white; font-weight: bold; font-size: 18px; margin-top: 10px;">
        Sorting Behavior
    </div>
    <div style="border-bottom: 1px solid #555; margin-top: -3px;"></div>

    <div class="setting-row" id="addToQueueSetting">
        <label class="col description">
            Add Sorted Tracks to Queue
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Adds tracks to queue after direct sorts and Quick Filters (Play Count, Shuffle, Remove Duplicates, etc.).<br>Advanced Filters are excluded.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch">
                <input type="checkbox" id="addToQueueToggle" ${addToQueueEnabled ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="createPlaylistSettingRow">
        <label class="col description">
            Create Playlist After Sorting
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Creates a new playlist with the sorted or filtered tracks. Applies to direct sorts and Quick Filters (Advanced Filters have their own creation flows).</span>
            </span>
        </label>
        <div class="col action"><label class="switch" id="createPlaylistSwitchLabel">
                <input type="checkbox" id="createPlaylistToggle" ${createPlaylistAfterSort ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="sortCurrentPlaylistSettingRow">
        <label class="col description">
            Modify Current Playlist
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Modifies your owned playlist directly instead of creating a new one when using direct sorts or Quick Filters.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch" id="sortCurrentPlaylistSwitchLabel">
                <input type="checkbox" id="sortCurrentPlaylistToggle" ${sortCurrentPlaylistEnabled ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="preserveDateBehaviorSetting">
        <label class="col description">
            Preserve "Date Added" on Modify
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip wide">Controls how 'Date Added' is handled.<br><br>• <strong>Smart (Ask)</strong>: Automatically preserves multi-day curation, fast-sorts bulk dumps, and prompts on large lists.<br>• <strong>Preserve</strong>: Keeps original dates; prompts on large playlists.<br>• <strong>Fast (Reset)</strong>: Instant sort, but resets 'Date Added' to now.</span>
            </span>
        </label>
        <div class="col action">
            <select id="preserveDateBehaviorSelect" style="max-width: 140px;">
                <option value="ask" ${preserveDateBehavior === 'ask' ? 'selected' : ''}>Smart (Ask)</option>
                <option value="preserve" ${preserveDateBehavior === 'preserve' ? 'selected' : ''}>Preserve</option>
                <option value="fast" ${preserveDateBehavior === 'fast' ? 'selected' : ''}>Fast (Reset)</option>
            </select>
        </div>
    </div>
\x20\x20\x20\x20
    <div class="setting-row" id="openPlaylistAfterSortSettingRow">
        <label class="col description">
            Open Playlist After Creation
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Automatically navigates to the newly created or modified playlist.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch" id="openPlaylistAfterSortSwitchLabel">
                <input type="checkbox" id="openPlaylistAfterSortToggle" ${openPlaylistAfterSortEnabled ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="placePlaylistsInFolderSettingRow">
        <label class="col description">
            Place Playlists in Folder
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Automatically place all created playlists inside a dedicated folder named "${escapeHtml(boxsmixFolderName, '')}".</span>
            </span>
        </label>
        <div class="col action">
            <button id="folderNameSettingsBtn" class="column-settings-button" title="Customize Folder Name">
                ${settingsSvg}
            </button>
            <label class="switch" id="placePlaylistsInFolderSwitchLabel">
                <input type="checkbox" id="placePlaylistsInFolderToggle" ${placePlaylistsInFolder ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="useEnergyWaveShuffleSettingRow">
        <label class="col description">
            Shuffle with Vibe & Flow
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Creates a dynamic listening journey by arranging shuffled tracks based on their energy and mood.</span>
            </span>
        </label>
        <div class="col action">
            <button id="energyWaveSettingsBtn" class="column-settings-button" title="Configure Vibe & Flow">
                ${settingsSvg}
            </button>
            <label class="switch" id="useEnergyWaveShuffleSwitchLabel">
                <input type="checkbox" id="useEnergyWaveShuffleToggle" ${useEnergyWaveShuffle ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="localFilesHandlingSetting">
        <label class="col description">
            Local Files Handling
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip wide">
                    Controls how local files are processed during sorting.<br><br>
                    <strong>Convert & Keep:</strong> Matches to Spotify for data, keeps unmatched local files.<br><br>
                    <strong>Ghost Match:</strong> Matches to Spotify for accurate sorting, but uses the original local file in the playlist.<br><br>
                    <strong>Strict Remove:</strong> Removes any local file that isn't found on Spotify.
                </span>
            </span>
        </label>
        <div class="col action">
            <select id="localFilesHandlingSelect">
                <option value="convert_keep" ${localFilesHandling === 'convert_keep' ? 'selected' : ''}>Convert & Keep</option>
                <option value="preserve_local" ${localFilesHandling === 'preserve_local' ? 'selected' : ''}>Ghost Match</option>
                <option value="strict_remove" ${localFilesHandling === 'strict_remove' ? 'selected' : ''}>Strict Remove</option>
            </select>
        </div>
    </div>

    <div class="setting-row" id="colorSortModeSetting">
        <label class="col description">
            Album Color Sort Mode
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">"Perceptual" groups black & white albums first.<br>"Hue Gradient" creates a pure rainbow effect.</span>
            </span>
        </label>
        <div class="col action">
            <select id="colorSortModeSelect" style="max-width: 180px;">
                <option value="perceptual" ${colorSortMode === 'perceptual' ? 'selected' : ''}>Perceptual</option>
                <option value="hue_gradient" ${colorSortMode === 'hue_gradient' ? 'selected' : ''}>Hue Gradient</option>
            </select>
        </div>
    </div>

    <div style="color: white; font-weight: bold; font-size: 18px; margin-top: 10px;">
        Extra Column Settings
    </div>
    <div style="border-bottom: 1px solid #555; margin-top: -3px;"></div>

    ${extraColumns.settingsRows()}

    <div style="color: white; font-weight: bold; font-size: 18px; margin-top: 10px;">
        UI Enhancements
    </div>
    <div style="border-bottom: 1px solid #555; margin-top: -3px;"></div>

    ${likeButton.settingsRow()}

    <div class="setting-row" id="showGenreTagsSetting">
        <label class="col description">
            Show Genre Tags
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Displays clickable genre tags in the Now Playing bar and Artist pages.</span>
            </span>
        </label>
        <div class="col action">
            <button id="genreSourcesSettingsBtn" class="column-settings-button" title="Configure Genre Sources">
                ${settingsSvg}
            </button>
            <label class="switch">
                <input type="checkbox" id="showGenreTagsToggle" ${genreTags.settings.showGenreTags ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>
\x20\x20\x20\x20
    ${nowPlayingData.settingsRow()}
    <div class="setting-row">
        <label class="col description" for="mixNotification">Mix notification</label>
        <div class="col action">
            <select id="mixNotification">
                <option value="toast">Toast</option>
                <option value="island">Dynamic Island</option>
                <option value="off">Off</option>
            </select>
        </div>
    </div>
    <div class="setting-row" id="vinylModeSetting">
        <label class="col description" for="vinylModeToggle">Vinyl Mode</label>
        <div class="col action">
            <label class="switch">
                <input type="checkbox" id="vinylModeToggle">
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div style="color: white; font-weight: bold; font-size: 18px; margin-top: 10px;">
        Context Menus
    </div>
    <div style="border-bottom: 1px solid #555; margin-top: -3px;"></div>

    ${artistDiscography.menuSetting()}

    <div class="setting-row" id="showGenresContextMenuSetting">
        <label class="col description">
            Show Genres (Track/Playlist/Album Menus)
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Adds a "Show Genres" option to track, playlist, and album right-click menus to view detailed genre tags in a popup window.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch">
                <input type="checkbox" id="showGenresContextMenuToggle" ${genreTags.settings.showGenresContextMenu ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>


    <div class="setting-row" id="shuffleContextMenuSetting">
        <label class="col description">
            Shuffle & Play (All Menus)
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Adds a right-click option to artists, albums, and playlists that instantly shuffles and plays their tracks.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch">
                <input type="checkbox" id="showShuffleContextMenuToggle" ${showShuffleContextMenu ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div style="color: white; font-weight: bold; font-size: 18px; margin-top: 10px;">
        Playlist Attributes
    </div>
    <div style="border-bottom: 1px solid #555; margin-top: -3px;"></div>

\x20\x20\x20\x20
    <div class="setting-row" id="createPlaylistPrivateSettingRow">
        <label class="col description">
            Make Created Playlists Private
        </label>
        <div class="col action">
            <label class="switch">
                <input type="checkbox" id="createPlaylistPrivateToggle" ${createPlaylistPrivate ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>
\x20\x20\x20\x20
    <div class="setting-row" id="changeTitleOnCreateSettingRow">
        <label class="col description">
            Update Title When Creating
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Appends a tag like (PlayCount) to new playlists created via direct sorting or Quick Filters.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch" id="changeTitleOnCreateSwitchLabel">
                <input type="checkbox" id="changeTitleOnCreateToggle" ${changeTitleOnCreate ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="changeDescriptionOnCreateSettingRow">
        <label class="col description">
            Add Description When Creating
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Automatically adds a description detailing how the playlist was sorted/filtered when creating a new playlist.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch" id="changeDescriptionOnCreateSwitchLabel">
                <input type="checkbox" id="changeDescriptionOnCreateToggle" ${changeDescriptionOnCreate ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="changeTitleOnModifySettingRow">
        <label class="col description">
            Update Title When Modifying
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Appends a tag like (PlayCount) to the playlist title after modifying it via direct sorting or Quick Filters.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch" id="changeTitleOnModifySwitchLabel">
                <input type="checkbox" id="changeTitleOnModifyToggle" ${changeTitleOnModify ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="changeDescriptionOnModifySettingRow">
        <label class="col description">
            Update Description When Modifying
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Updates the playlist description to indicate how it was sorted/filtered.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch" id="changeDescriptionOnModifySwitchLabel">
                <input type="checkbox" id="changeDescriptionOnModifyToggle" ${changeDescriptionOnModify ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    <div class="setting-row" id="overwriteCustomDescriptionSettingRow">
        <label class="col description">
            Overwrite Custom Descriptions
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">If disabled, existing playlist descriptions won't be replaced unless they already have "BoxsMix" in them.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch" id="overwriteCustomDescriptionSwitchLabel">
                <input type="checkbox" id="overwriteCustomDescriptionToggle" ${overwriteCustomDescription ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>

    ${artistDiscography.discographySettings()}

    ${genreBlacklist.settingsRow()}

    <div style="color: white; font-weight: bold; font-size: 18px; margin-top: 10px;">
        Notifications
    </div>
    <div style="border-bottom: 1px solid #555; margin-top: -3px;"></div>

    ${artistDiscography.notificationSetting()}

    </div>
    </div>
    <div class="boxsmix-settings-footer">
        <a class="footer-icon-button support-me-button" href="https://ko-fi.com/mrboxs"
           target="_blank" rel="noopener noreferrer" title="Support BoxsMix on Ko-fi" aria-label="Support BoxsMix on Ko-fi">
            ${coffeeIconSVG}
        </a>
        <div class="github-link-container">
            <a href="https://github.com/mrboxs/boxsmix-ext" target="_blank">Star on GitHub, report bugs, and suggest features!</a>
        </div>
        <button id="liveChatBtn" class="footer-icon-button live-chat-button" title="Live Chat">
            ${liveChatIconSVG}
        </button>
    </div>
    `
}
