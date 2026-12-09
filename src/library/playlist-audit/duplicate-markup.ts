import {
	closeModalIcon18Svg,
	LIKE_BUTTON_ICON_ISRC_LIKED,
	LIKE_BUTTON_ICON_LIKED,
	LIKE_BUTTON_ICON_NOT_LIKED,
	pauseIconSvg,
	playIconSvg,
	threeDotsSvg,
} from '../icons.ts'
import { getTrackDisplayInfo, getTrackDurationMs } from '../track-details.ts'
import {
	firstNonempty,
	formatPlayCount,
	formatReleaseDate,
} from '../track-format.ts'
import {
	renderAuditPopoverHtml,
	SP_AUDIT_POPOVER_CSS,
} from './backup-popover.ts'
import type { DuplicateModalDependencies } from './dependencies.ts'
import type { DuplicateFamily, DuplicateTrack } from './types.ts'

const lockIconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="11" rx="4"/><path d="M7 10V8a5 5 0 0 1 10 0v2"/></svg>`

export type DuplicateTab = 'confident' | 'possible'

export function renderDuplicateModalMarkup({
	activeTab,
	totalConfidentCount,
	totalPossibleCount,
	totalCount,
	selectedCount,
	canModifyDirectly,
	isLikedSongs,
	canEditPlaylist,
}: {
	activeTab: DuplicateTab
	totalConfidentCount: number
	totalPossibleCount: number
	totalCount: number
	selectedCount: number
	canModifyDirectly: boolean
	isLikedSongs: boolean
	canEditPlaylist: boolean
}) {
	return `
            <style>
                :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; height: 100%; }
                *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
                .sp-da-header { display: flex; justify-content: space-between; align-items: center; padding: 24px 32px 12px !important; border-bottom: 1px solid #282828; flex-shrink: 0; }
                .sp-da-title { margin: 0; }
                .sp-da-close-btn { background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; transition: color 0.2s ease; display: flex; align-items: center; justify-content: center; }
                .sp-da-close-btn:hover { color: #ffffff; }
                .sp-da-body { padding: 15px 24px 8px !important; overflow-y: auto; flex: 1; display: flex; flex-direction: column; min-height: 0; }
                .sp-da-footer { padding: 14px 24px !important; border-top: 1px solid #282828; flex-shrink: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; row-gap: 10px; background-color: #181818; }
                ${SP_AUDIT_POPOVER_CSS}
                .sp-da-audit-pill-group { display: flex; align-items: center; gap: 8px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); border-radius: 7px; padding: 4px 10px; height: 30px; box-sizing: border-box; flex-shrink: 0; user-select: none; }
                .sp-da-audit-chip { display: flex; align-items: baseline; gap: 5px; font-size: 13px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; }
                .sp-da-audit-chip-label { font-size: 10px; text-transform: uppercase; color: #888888; letter-spacing: 0.5px; font-weight: 700; }
                .sp-da-audit-divider { width: 1px; height: 12px; background: rgba(255,255,255,0.1); }
                .sp-mini-player-right-slot { max-width: calc(50% - 215px); }
                @media (max-width: 950px) { .sp-da-audit-chip-label { display: none; } }
                .toolbar-row { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px 12px; margin-bottom: 12px; flex-shrink: 0; }
                .tabs-wrapper { display: inline-flex; align-items: center; gap: 2px; background-color: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.08); border-radius: 20px; box-sizing: border-box; height: 34px; }
                .tab-btn { background: transparent; border: none; color: #b3b3b3; padding: 0 16px; border-radius: 16px; font-size: 13px; font-weight: 600; cursor: pointer; transition: background-color 0.18s ease, color 0.18s ease; display: inline-flex; align-items: center; gap: 6px; height: 100%; white-space: nowrap; user-select: none; }
                .tab-btn:not(.active):not(.is-disabled):hover { color: #ffffff; }
                .tab-btn.active { background-color: #ffffff; color: #000000; }
                .tab-btn.is-disabled { opacity: 0.38; cursor: not-allowed; }
                .tab-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 5px; font-size: 11px; font-weight: 700; border-radius: 9px; background-color: rgba(255,255,255,0.12); color: #ffffff; font-variant-numeric: tabular-nums; cursor: help; transition: background-color 0.18s ease, color 0.18s ease; }
                .tab-btn.active .tab-badge { background-color: rgba(0,0,0,0.15); color: #000000; }
                .search-input { background: #222222; border: 1px solid #383838; border-radius: 20px; color: #ffffff; padding: 0 14px; font-size: 13px; width: 220px; height: 34px; box-sizing: border-box; outline: none; transition: border-color 0.2s ease; }
                .search-input:focus { border-color: #1ed760; }
                .tab-subtitle { font-size: 12px; color: #a0a0a0; margin: 0 0 13px 4px; line-height: 1.4; display: none; }
                .sp-da-unified-frame { display: flex; flex-direction: column; flex: 1; min-height: 180px; background-color: #222222; border: 1px solid #2e2e2e; border-radius: 8px; overflow: hidden; position: relative; }
                .table-header-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 17px; border-bottom: 1px solid rgba(255,255,255,0.06); background-color: rgba(255,255,255,0.02); margin-bottom: 0; flex-shrink: 0; box-sizing: border-box; }
                .list-container { flex: 1; overflow-y: auto; background-color: transparent; border-radius: 0; padding: 6px; min-height: 140px; scrollbar-width: thin; scrollbar-color: #535353 transparent; position: relative; }
                .list-container::-webkit-scrollbar { width: 8px; }
                .list-container::-webkit-scrollbar-track { background: transparent; }
                .list-container::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
                .sp-da-virtual-wrap { position: relative; width: 100%; min-height: 100%; contain: layout; }
                .family-card { position: absolute; left: 0; width: 100%; box-sizing: border-box; background-color: rgba(255,255,255,0.02); border: 1px solid #2e2e2e; border-radius: 8px; margin: 0; overflow: hidden; display: flex; flex-direction: column; }
                .track-row { height: 48px; box-sizing: border-box; display: flex; justify-content: space-between; align-items: center; padding: 7px 10px; flex: 1; min-width: 0; user-select: none; cursor: default; }
                .track-row.kept-row { position: relative; background-color: rgba(30, 215, 96, 0.06); border-bottom: 1px solid rgba(255,255,255,0.04); }
                .track-row.kept-row::after { content: ''; position: absolute; left: 18px; top: 50%; bottom: 0; border-left: 2px solid #444444; }
                .tree-root-slot { width: 16px; height: 16px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; z-index: 1; }
                .tree-root-dot { width: 7px; height: 7px; background-color: #1ed760; border-radius: 50%; box-shadow: 0 0 5px rgba(30, 215, 96, 0.5); }
                .track-row.candidate-row { background-color: transparent; border-bottom: 1px solid rgba(255,255,255,0.02); padding-left: 36px; position: relative; }
                .track-row.candidate-row:hover { background-color: rgba(241, 94, 108, 0.08); }
                .track-row.candidate-row:last-child { border-bottom: none; }
                .track-row.candidate-row::before { content: ''; position: absolute; left: 18px; top: 0; bottom: 50%; width: 12px; border-left: 2px solid #444444; border-bottom: 2px solid #444444; border-bottom-left-radius: 6px; }
                .track-row.candidate-row:not(:last-child)::after { content: ''; position: absolute; left: 18px; top: 50%; bottom: 0; border-left: 2px solid #444444; }
                .track-row.ghost-row { background-color: rgba(255,255,255,0.015); }
                .track-row.ghost-row:hover { background-color: rgba(255,255,255,0.04); }
                .track-row.ghost-row > div:first-child > :not(.ghost-lock-icon), .track-row.ghost-row .plays-col, .track-row.ghost-row .date-col, .track-row.ghost-row .dur-col, .track-row.ghost-row .copy-btn { opacity: 0.4; transition: opacity 0.2s ease; }
                .track-row.ghost-row:hover > div:first-child > :not(.ghost-lock-icon), .track-row.ghost-row:hover .plays-col, .track-row.ghost-row:hover .date-col, .track-row.ghost-row:hover .dur-col, .track-row.ghost-row:hover .copy-btn { opacity: 0.6; }
                .ghost-lock-icon { display: flex; align-items: center; justify-content: center; width: 16px; height: 16px; color: #b3b3b3; cursor: help; flex-shrink: 0; opacity: 0.7; transition: opacity 0.2s ease; }
                .ghost-lock-icon:hover { opacity: 1; }
                .ghost-lock-icon svg { width: 16px; height: 16px; pointer-events: none; }
                .sp-lock-tooltip { position: fixed; background-color: #282828; color: #ffffff; padding: 4px 8px; border-radius: 4px; font-size: 11px; font-weight: 500; box-shadow: 0 4px 12px rgba(0,0,0,0.5); border: 1px solid #383838; pointer-events: none; white-space: nowrap; opacity: 0; visibility: hidden; transition: opacity 0.1s ease; z-index: 99999; }
                .sp-lock-tooltip.visible { opacity: 1; visibility: visible; }
                .jump-exact-btn { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; color: #b3b3b3; font-size: 11px; padding: 2px 8px; cursor: pointer; transition: all 0.15s ease; white-space: nowrap; }
                .jump-exact-btn:hover { background: rgba(30, 215, 96, 0.2); border-color: #1ed760; color: #1ed760; }
                @keyframes spCardPulse { 0% { border-color: rgba(30, 215, 96, 0.9); box-shadow: 0 0 16px rgba(30, 215, 96, 0.4); } 70% { border-color: rgba(30, 215, 96, 0.9); box-shadow: 0 0 16px rgba(30, 215, 96, 0.4); } 100% { border-color: #2e2e2e; box-shadow: none; } }
                .family-card.jump-highlight { animation: spCardPulse 1.4s ease-out forwards; }
                .track-text-wrapper { flex-grow: 1; overflow: hidden; display: flex; flex-direction: column; padding-right: 10px; min-width: 0; }
                .main-image-container { width: 34px; height: 34px; min-width: 34px; min-height: 34px; border-radius: 4px; background-color: #282828; position: relative; aspect-ratio: 1 / 1; flex-shrink: 0; }
                .main-image-image2 { position: absolute; top: 0; left: 0; width: 100%; height: 100%; transition: opacity 0.3s ease; object-fit: cover; border-radius: 4px; }
                .track-title { color: #ffffff; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; display: flex; align-items: center; gap: 6px; }
                .track-explicit-tag { background: rgba(255,255,255,0.2); color: #fff; font-size: 9px; font-weight: 700; padding: 1px 4px; border-radius: 2px; height: 13px; line-height: 12px; flex-shrink: 0; }
                .track-artist-line { display: flex; font-size: 12px; color: #b3b3b3; min-width: 0; margin-top: 2px; }
                .track-artist-names { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 1; }
                .track-album-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; max-width: 55%; }
                .track-badge { font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 2px 7px; border-radius: 4px; letter-spacing: 0.5px; text-align: center; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
                .kept-badge { background-color: rgba(30, 215, 96, 0.15); color: #1ED760; border: 1px solid rgba(30, 215, 96, 0.3); }
                .dup-badge { background-color: rgba(241, 94, 108, 0.15); color: #f15e6c; border: 1px solid rgba(241, 94, 108, 0.3); }
                .reason-badge { background-color: rgba(232, 160, 57, 0.15); color: #e8a039; border: 1px solid rgba(232, 160, 57, 0.3); }
                .unavailable-badge { background-color: rgba(255, 255, 255, 0.06); color: #888888; border: 1px solid rgba(255, 255, 255, 0.15); }
                .sp-da-like-btn { background: transparent; border: none; padding: 0; cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
                .sp-da-like-btn.is-unliked { opacity: 0; }
                .track-row:hover .sp-da-like-btn.is-unliked, .sp-da-like-btn.is-unliked:focus-visible { opacity: 1; }
                .sp-da-like-btn:hover svg { filter: brightness(1.1); }
                .sp-da-like-btn.is-unliked:hover svg { fill: #ffffff !important; }
                .isrc-tag { font-size: 10px; color: #888888; background: rgba(255,255,255,0.06); padding: 2px 6px; border-radius: 3px; cursor: pointer; transition: all 0.15s ease; }
                .isrc-tag:hover { color: #ffffff; background: rgba(255,255,255,0.12); }
                .isrc-tag.isrc-match { background-color: rgba(30, 215, 96, 0.15); color: #1ed760; border: 1px solid rgba(30, 215, 96, 0.3); font-weight: 600; }
                .isrc-tag.isrc-match:hover { background-color: rgba(30, 215, 96, 0.25); color: #3be377; }
                .isrc-tag.isrc-diff { background-color: rgba(232, 160, 57, 0.15); color: #e8a039; border: 1px solid rgba(232, 160, 57, 0.3); }
                .isrc-tag.isrc-diff:hover { background-color: rgba(232, 160, 57, 0.25); }
                .track-cover-btn { position: relative; width: 34px; height: 34px; border-radius: 4px; border: none; padding: 0; background: transparent; cursor: pointer; flex-shrink: 0; overflow: hidden; display: flex; align-items: center; justify-content: center; }
                .track-play-overlay { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.55); display: flex; align-items: center; justify-content: center; opacity: 0; border-radius: 4px; color: #ffffff; pointer-events: none; z-index: 2; }
                .track-play-overlay svg { width: 14px; height: 14px; fill: currentColor; }
                .track-row:hover .track-play-overlay { opacity: 1; }
                .track-row.is-playing .track-play-overlay { color: #1ed760; }
                .track-row.is-active .track-title { color: #1ed760; }
                .swap-btn { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; color: #b3b3b3; font-size: 11px; padding: 2px 8px; cursor: pointer; transition: all 0.15s ease; white-space: nowrap; }
                .swap-btn:hover { background: rgba(30, 215, 96, 0.2); border-color: #1ed760; color: #1ed760; }
                .row-menu-btn { background: rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.08); cursor: pointer; color: #b3b3b3; padding: 6px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border-radius: 5px; width: 28px; height: 28px; transition: all 0.15s ease; }
                .row-menu-btn:hover, .row-menu-btn.is-active { color: white; background-color: rgba(255,255,255,0.15); border-color: rgba(255,255,255,0.25); }
                .row-menu-btn svg, .row-menu-btn svg * { width: 14px; height: 14px; fill: currentColor; }
                .sp-row-menu { position: absolute; z-index: 9999; background: #282828; border: 1px solid #383838; border-radius: 6px; padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,0.6); display: flex; flex-direction: column; min-width: 165px; backdrop-filter: blur(8px); }
                .sp-row-menu-item { background: transparent; border: none; color: #e0e0e0; font-size: 12.5px; font-weight: 500; padding: 7px 10px; border-radius: 4px; cursor: pointer; display: flex; align-items: center; gap: 8px; text-align: left; width: 100%; transition: background-color 0.15s, color 0.15s; }
                .sp-row-menu-item:hover { background-color: rgba(255,255,255,0.1); color: #ffffff; }
                .sp-row-menu-item svg { width: 14px; height: 14px; flex-shrink: 0; }
                .sp-da-btn { padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; border: none; cursor: pointer; transition: background-color 0.2s, transform 0.1s; }
                .sp-da-btn:active { transform: scale(0.97); }
                .sp-da-btn-primary { background-color: #1ED760; color: black; }
                .sp-da-btn-primary:hover { background-color: #3BE377; }
                .sp-da-btn-danger { background-color: #e91429; color: white; }
                .sp-da-btn-danger:hover { background-color: #f15e6c; }
                .sp-da-btn-secondary { background-color: #333333; color: white; padding: 8px 18px; }
                .sp-da-btn-secondary:hover, .sp-da-btn-secondary.is-active { background-color: #444444; }
                .sp-da-btn:disabled { opacity: 0.4; cursor: not-allowed; }
                .sp-checkbox-hitbox { display: flex; align-items: center; justify-content: center; width: 62px; height: 48px; margin: -7px -10px -7px -36px; padding: 0 10px 0 36px; box-sizing: border-box; cursor: pointer; flex-shrink: 0; z-index: 1; }
                .sp-checkbox { accent-color: #1db954; width: 16px; height: 16px; cursor: pointer; margin: 0; flex-shrink: 0; }
                .date-col { width: 55px; text-align: center; color: #b3b3b3; font-size: 12.5px; font-variant-numeric: tabular-nums; cursor: help; }
                .plays-col { width: 55px; text-align: center; color: #b3b3b3; font-size: 12.5px; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                .plays-col.plays-match { color: #1ed760; font-weight: 600; }
                .plays-col.plays-diff { color: #e8a039; }
                .dur-col { width: 50px; text-align: center; position: relative; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
                .dur-main { color: #b3b3b3; font-size: 12.5px; font-variant-numeric: tabular-nums; line-height: 1; }
                .dur-main.dur-match { color: #1ed760; font-weight: 600; }
                .dur-diff { position: absolute; top: calc(50% + 10px); left: 50%; transform: translateX(-50%); font-size: 10px; font-variant-numeric: tabular-nums; font-weight: 500; color: #888888; white-space: nowrap; line-height: 1; pointer-events: none; }
                .dur-diff.dur-diff-amber { color: #e8a039; }
            </style>

            <div class="sp-da-header">
                <h1 class="sp-da-title"><span style="font-size: 24px;">Duplicate Tracks Manager</span></h1>
                <button id="closeModalX" aria-label="Close" class="sp-da-close-btn">${closeModalIcon18Svg}</button>
            </div>

            <div class="sp-da-body">
                <div class="toolbar-row">
                    <div class="tabs-wrapper">
                        <button class="tab-btn ${activeTab === 'confident' ? 'active' : ''} ${totalConfidentCount === 0 ? 'is-disabled' : ''}" id="tabConfidentBtn" data-tab="confident" ${totalConfidentCount === 0 ? 'aria-disabled="true" tabindex="-1"' : ''}>
                            <span>Exact Duplicates</span>
                            <span class="tab-badge" data-tooltip="Total verified exact duplicate tracks detected in this playlist">${totalConfidentCount}</span>
                        </button>
                        <button class="tab-btn ${activeTab === 'possible' ? 'active' : ''} ${totalPossibleCount === 0 ? 'is-disabled' : ''}" id="tabPossibleBtn" data-tab="possible" ${totalPossibleCount === 0 ? 'aria-disabled="true" tabindex="-1"' : ''}>
                            <span>Possible Duplicates</span>
                            <span class="tab-badge" data-tooltip="Total potential duplicate tracks detected in this playlist">${totalPossibleCount}</span>
                        </button>
                    </div>
                    <input type="text" class="search-input" id="searchBox" placeholder="Filter tracks or artists...">
                </div>

                <div class="tab-subtitle" id="exactSubtitle" style="display: ${activeTab === 'confident' ? 'block' : 'none'};">
                    Verified duplicates pre-selected for removal, ordered from highest review priority down to 100% identical matches.
                </div>
                <div class="tab-subtitle" id="possibleSubtitle" style="display: ${activeTab === 'possible' ? 'block' : 'none'};">
                    Possible matches may have similar titles, overlapping artist credits, or the same ISRC. The most likely matches appear first.
                </div>

                <div class="sp-da-unified-frame">
                    <div class="table-header-row" id="tableHeaderRow">
                        <div style="display: flex; align-items: center; gap: 12px;">
                            <input type="checkbox" id="selectAllCheckbox" class="sp-checkbox" aria-labelledby="selectAllLabel">
                            <span id="selectAllLabel" style="color: #ffffff; font-size: 13px; font-weight: 500;">Select All</span>
                        </div>
                        <div style="display: flex; align-items: center; gap: 16px; flex-shrink: 0; padding-left: 6px;">
                            <span style="font-size: 11px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; width: 55px; text-align: center;">Plays</span>
                            <span style="font-size: 11px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; width: 55px; text-align: center;">Year</span>
                            <span style="font-size: 11px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; width: 50px; text-align: center;">Duration</span>
                            <div style="width: 95px;"></div>
                        </div>
                    </div>

                    <div class="list-container" id="listContainer"></div>
                </div>
            </div>

            <div id="miniPlayerSlot" style="flex-shrink: 0;"></div>

            <div class="sp-da-footer">
                ${renderAuditPopoverHtml({ itemTypeTitle: 'Duplicates', itemTypeLower: 'duplicate tracks', btnClass: 'sp-da-btn sp-da-btn-secondary' })}
                <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
                    <button id="closeModalBtn" class="sp-da-btn sp-da-btn-secondary">Close</button>
                    ${canModifyDirectly ? `<button id="createCopyBtn" class="sp-da-btn sp-da-btn-secondary">Create Clean Copy (${totalCount - selectedCount})</button>` : ''}
                    <button id="actionBtn" class="sp-da-btn ${canModifyDirectly ? 'sp-da-btn-danger' : 'sp-da-btn-primary'}">
                        ${isLikedSongs ? `Unlike Selected (${selectedCount})` : canEditPlaylist ? `Remove Selected (${selectedCount})` : `Create Clean Copy (${totalCount - selectedCount})`}
                    </button>
                </div>
            </div>
        `
}

export function renderDuplicateTrackRow(
	{
		track,
		isKept,
		targetFamily,
		candidateType,
		selected,
		currentlyPlayingUri,
	}: {
		track: DuplicateTrack
		isKept: boolean
		targetFamily: DuplicateFamily
		candidateType: DuplicateTab | 'ghost'
		selected: boolean
		currentlyPlayingUri: string | null
	},
	{
		trackDisplay,
		playback,
		likes,
		ui: { escapeHtml },
		isTrackItemPlayable,
		uri: { isLocal: isLocalUri },
	}: DuplicateModalDependencies
) {
	const keeperTrack = targetFamily.keeper
	const {
		title,
		artist,
		album,
		uri,
		isrc,
		isExplicit,
		durationMs,
		duration,
		rawPlays,
		isLocal,
		coverUrl,
		needsCoverLoad,
		trackLink,
		albumLink,
		isUnavailable,
	} = getTrackDisplayInfo(track, trackDisplay)
	const keeperIsrc = firstNonempty(
		keeperTrack.isrc,
		keeperTrack.track?.external_ids?.isrc,
		keeperTrack.external_ids?.isrc
	)
	const plays = formatPlayCount(
		rawPlays,
		'rounded_abbreviated',
		!isUnavailable && !isLocal
	)

	const releaseDate = firstNonempty(
		track.trueReleaseDate,
		track.releaseDate,
		track.track?.album?.release_date
	)
	const year = formatReleaseDate(releaseDate, 'YYYY')
	const fullDate = formatReleaseDate(releaseDate, 'MMM D, YYYY')
	const hoverDateTitle =
		fullDate && fullDate !== '―'
			? `Released: ${fullDate}`
			: 'Release Date Unavailable'

	const isChecked = selected
	const isPlaying = playback.isPlaying()
	const isCurrent = uri && uri === currentlyPlayingUri
	const showPause = isCurrent && isPlaying

	let badgeHtml = ''
	if (isKept) {
		badgeHtml = `<span class="track-badge kept-badge">Kept</span>`
	} else if (candidateType === 'confident') {
		badgeHtml = `<span class="track-badge dup-badge">Duplicate</span>`
	} else if (candidateType === 'ghost') {
		badgeHtml = `<span class="track-badge dup-badge" style="opacity: 0.85;" title="Managed in Exact Duplicates tab">Exact Duplicate</span>`
	} else if (track._possibleReason) {
		badgeHtml = `<span class="track-badge reason-badge">${escapeHtml(track._possibleReason)}</span>`
	}
	if (isUnavailable) {
		badgeHtml += `<span class="track-badge unavailable-badge" title="This track is unavailable in your region">Unavailable</span>`
	}

	const familyId = targetFamily.familyId
	const activePool =
		candidateType === 'confident'
			? targetFamily.confidentDuplicates
			: [
					...targetFamily.confidentDuplicates,
					...targetFamily.possibleDuplicates,
				]
	const keeperUri = keeperTrack.uri
	const isSameUri = !isKept && uri && keeperUri && uri === keeperUri
	const hasSharedMatchInFamily = activePool.some(
		(d) =>
			(uri && d.uri === uri) ||
			(isrc && firstNonempty(d.isrc, d.track?.external_ids?.isrc) === isrc)
	)

	let isrcBadgeHtml = ''
	if (isSameUri) {
		const sameUriTitle = isLocal
			? `Identical Local File (URI: ${uri} • Click to copy)`
			: `Identical Spotify Track (URI: ${uri} • Click to copy)`
		isrcBadgeHtml = `<span class="isrc-tag isrc-match" data-copy-text="${uri}" title="${sameUriTitle}">Same URI</span>`
	} else if (isLocal) {
		isrcBadgeHtml = `<span class="isrc-tag isrc-diff" data-copy-text="${uri}" title="Local Audio File (URI: ${uri} • Click to copy)">Local File</span>`
	} else if (isKept && isrc) {
		const keeperClass = hasSharedMatchInFamily
			? 'isrc-tag isrc-match'
			: 'isrc-tag'
		isrcBadgeHtml = `<span class="${keeperClass}" data-copy-text="${isrc}" data-isrc="${isrc}" title="ISRC: ${isrc} (Click to copy)">ISRC</span>`
	} else if (!isKept && keeperIsrc && isrc && isrc === keeperIsrc) {
		isrcBadgeHtml = `<span class="isrc-tag isrc-match" data-copy-text="${isrc}" data-isrc="${isrc}" title="Shared Recording Master (ISRC: ${isrc} • Click to copy)">Same ISRC</span>`
	} else if (!isKept && keeperIsrc && isrc && isrc !== keeperIsrc) {
		isrcBadgeHtml = `<span class="isrc-tag isrc-diff" data-copy-text="${isrc}" data-isrc="${isrc}" title="Different Recording Master (ISRC: ${isrc} • Click to copy)">Diff ISRC</span>`
	} else if (isrc) {
		isrcBadgeHtml = `<span class="isrc-tag" data-copy-text="${isrc}" data-isrc="${isrc}" title="ISRC: ${isrc} (Click to copy)">ISRC</span>`
	}

	const rawKeeperPlays = firstNonempty(
		keeperTrack.playCount,
		keeperTrack.playcount
	)
	const hasBothPlays =
		!isKept &&
		rawPlays &&
		rawKeeperPlays &&
		rawPlays !== 'N/A' &&
		rawKeeperPlays !== 'N/A'
	const isPlaysMatch =
		hasBothPlays &&
		Number(rawPlays) === Number(rawKeeperPlays) &&
		Number(rawPlays) > 0
	const isPlaysDiff =
		hasBothPlays && Number(rawPlays) !== Number(rawKeeperPlays)

	let playsClass = ''
	let playsTitle = `Stream Count: ${firstNonempty(rawPlays) ?? 'N/A'}`
	if (isPlaysMatch) {
		playsClass = 'plays-match'
		playsTitle = `Shared Spotify stream count: ${Number(rawPlays).toLocaleString()}`
	} else if (isPlaysDiff) {
		playsClass = 'plays-diff'
		playsTitle = `Different stream count (Candidate: ${plays} vs Kept: ${formatPlayCount(rawKeeperPlays, 'rounded_abbreviated', isTrackItemPlayable(keeperTrack) && !isLocalUri(keeperTrack.uri))})`
	}

	const durK = getTrackDurationMs(keeperTrack)
	const keeperDuration = trackDisplay.formatDuration(durK)
	const isDurationMatch =
		!isKept && keeperDuration && duration === keeperDuration
	const durDiffSec =
		!isKept && durK > 0 ? Math.round((durationMs - durK) / 1000) : 0

	let durDiffHtml = ''
	if (!isKept && durK > 0 && !isDurationMatch) {
		const absSec = Math.abs(durDiffSec)
		const isLonger = durDiffSec > 0
		let formattedDiff = ''
		if (absSec >= 60) {
			const m = Math.floor(absSec / 60)
			const s = absSec % 60
			formattedDiff = `${isLonger ? '+' : '-'}${m}:${s.toString().padStart(2, '0')}`
		} else {
			formattedDiff = `${isLonger ? '+' : '-'}${absSec}s`
		}

		const diffColorClass = absSec >= 3 ? 'dur-diff-amber' : ''
		durDiffHtml = `<span class="dur-diff ${diffColorClass}">${formattedDiff}</span>`
	}

	const durTitle = isDurationMatch
		? `Duration matches keeper (${duration})`
		: !isKept && durK > 0
			? `Duration: ${duration} (${durDiffSec > 0 ? '+' : ''}${durDiffSec}s vs keeper)`
			: `Duration: ${duration}`

	const isGhost = candidateType === 'ghost'
	const showSwapBtn =
		!isKept &&
		!isGhost &&
		(candidateType === 'confident' ||
			targetFamily.confidentDuplicates.length === 0)

	const isDirectlyLiked = likes.isDirectlyLiked(track)
	const isIsrcLiked =
		!isDirectlyLiked && Boolean(isrc && likes.isIsrcLiked(isrc))
	const likeTitle = isDirectlyLiked
		? 'In your Liked Songs (Click to unlike)'
		: isIsrcLiked
			? 'Another version in Liked Songs (Same ISRC) • Click to like'
			: 'Add to Liked Songs'
	const likeSvg = isDirectlyLiked
		? LIKE_BUTTON_ICON_LIKED
		: isIsrcLiked
			? LIKE_BUTTON_ICON_ISRC_LIKED
			: LIKE_BUTTON_ICON_NOT_LIKED
	const likeColor = isDirectlyLiked || isIsrcLiked ? '#1ed760' : '#b3b3b3'
	const likeTransform = isIsrcLiked ? 'transform: translateY(1px);' : ''
	const likeBtnClass = isDirectlyLiked
		? 'is-liked'
		: isIsrcLiked
			? 'is-isrc-liked'
			: 'is-unliked'
	const likeBtnHtml = `<button class="sp-da-like-btn ${likeBtnClass}" data-track-uri="${uri}" data-isrc="${isrc ?? ''}" title="${likeTitle}"><svg role="img" height="16" width="16" viewBox="0 0 16 16" style="fill: ${likeColor}; ${likeTransform}">${likeSvg}</svg></button>`

	return `
                <div class="track-row ${isKept ? 'kept-row' : isGhost ? 'candidate-row ghost-row' : 'candidate-row'} ${isCurrent ? 'is-active' : ''} ${showPause ? 'is-playing' : ''}" data-instance-id="${track._instanceId}" data-family-id="${familyId}" data-track-uri="${uri}">
                    <div style="display: flex; align-items: center; gap: 10px; min-width: 0; flex-grow: 1;">
                        ${isKept ? `<div class="tree-root-slot"><div class="tree-root-dot"></div></div>` : isGhost ? `<div class="ghost-lock-icon">${lockIconSvg}</div>` : `<label class="sp-checkbox-hitbox"><input type="checkbox" class="sp-checkbox row-checkbox" aria-label="Select ${escapeHtml(title)}" data-instance-id="${track._instanceId}" ${isChecked ? 'checked' : ''}></label>`}
                        <button class="track-cover-btn" data-track-uri="${uri}" data-track-title="${escapeHtml(title)}" data-track-artist="${escapeHtml(artist)}" title="Play preview">
                            <div class="main-image-container">
                                <img aria-hidden="false" draggable="false" loading="eager" src="${coverUrl}" alt="" class="main-image-image2 main-trackList-rowImage track-cover" width="34" height="34" style="border-radius: 4px; opacity: ${needsCoverLoad ? '0' : '1'};" data-track-uri="${uri}">
                            </div>
                            <div class="track-play-overlay">${showPause ? pauseIconSvg : playIconSvg}</div>
                        </button>
                        <div class="track-text-wrapper">
                            <span class="track-title" title="${escapeHtml(title)}">
                                ${escapeHtml(title)}
                                ${isExplicit ? `<span class="track-explicit-tag">E</span>` : ''}
                            </span>
                            <div class="track-artist-line" title="${escapeHtml(artist)} • ${escapeHtml(album)}">
                                <span class="track-artist-names">${escapeHtml(artist)}</span>
                                <span class="track-album-name"><span style="margin: 0 4px;">•</span>${escapeHtml(album)}</span>
                            </div>
                        </div>
                        <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0; margin-left: 8px;">
                            ${badgeHtml}
                            ${isrcBadgeHtml}
                        </div>
                        <div style="display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-left: 2px; margin-right: 6px;">
                            ${likeBtnHtml}
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 16px; flex-shrink: 0; padding-left: 6px;">
                        <span class="plays-col ${playsClass}" title="${playsTitle}">${plays}</span>
                        <span class="date-col" title="${hoverDateTitle}">${year}</span>
                        <div class="dur-col" title="${durTitle}">
                            <span class="dur-main ${isDurationMatch ? 'dur-match' : ''}">${duration}</span>
                            ${durDiffHtml}
                        </div>
                        <div style="display: flex; gap: 6px; justify-content: flex-end; width: 95px; align-items: center;">
                            ${!isKept ? (isGhost ? `<button class="jump-exact-btn" data-family-id="${familyId}" title="View in Exact Duplicates tab to manage or keep this version">Manage</button>` : showSwapBtn ? `<button class="swap-btn" data-instance-id="${track._instanceId}" data-family-id="${familyId}" title="Make this track the kept version">Keep ⇄</button>` : '') : ''}
                            <button class="row-menu-btn" data-title="${escapeHtml(title)}" data-artist="${escapeHtml(artist)}" data-track-link="${trackLink}" data-album-link="${albumLink}" title="More options">${threeDotsSvg}</button>
                        </div>
                    </div>
                </div>
            `
}
