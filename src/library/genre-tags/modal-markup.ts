import { closeIcon16Svg, settingsSvg } from '../icons.ts'
import { banIconSvg } from './icons.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import type { GenreDetails } from './types.ts'

export function genreWindowMarkup(
	{ name: trackName, artistName, coverUrl }: GenreDetails,
	escapeHtml: GenreTagsDependencies['escapeHtml']
) {
	return `
          <style>
            #boxsmix-genre-details-window { --sp-pg-accent: 255, 255, 255; --sp-pg-accent-light: 255, 255, 255; }
            @keyframes sp-window-drop { 0% { opacity: 0; transform: translateY(-40px); } 100% { opacity: 1; transform: translateY(0); } }
            @keyframes sp-tag-pop { 0% { opacity: 0; transform: scale(0.8) translateY(10px); } 100% { opacity: 1; transform: scale(1) translateY(0); } }
            .genre-detail-tag { height: 28px; box-sizing: border-box; padding: 0 0 0 12px; border-radius: 14px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.05); color: #fff; font-size: 13px; font-weight: 500; cursor: pointer; transition: background-color 0.15s ease, border-color 0.15s ease; user-select: none; display: inline-flex; align-items: center; gap: 4px; overflow: hidden; position: relative; }
            .genre-detail-tag:hover { background-color: rgba(255,255,255,0.14) !important; border-color: rgba(255,255,255,0.18) !important; }
            .genre-detail-tag.is-consensus-match { background-color: rgba(var(--sp-pg-accent, 255, 255, 255), 0.22) !important; border-color: rgba(var(--sp-pg-accent-light, 255, 255, 255), 0.5) !important; box-shadow: 0 0 10px rgba(var(--sp-pg-accent, 255, 255, 255), 0.2); }
            .genre-detail-tag.is-blacklisted { background: rgba(233, 20, 41, 0.14) !important; border-color: rgba(233, 20, 41, 0.45) !important; color: #ff9b9b !important; }
            .genre-detail-tag.is-blacklisted:hover, .genre-detail-tag.is-blacklisted.is-consensus-match { background: rgba(233, 20, 41, 0.25) !important; border-color: rgba(233, 20, 41, 0.7) !important; color: #fff !important; }
            .genre-banned-badge { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; color: #ff6b6b; margin-right: 2px; flex-shrink: 0; }
            .genre-banned-badge svg { width: 12px; height: 12px; }
            .sp-control-btn.block-mode-btn.is-active { color: #ff6b6b !important; background-color: rgba(233, 20, 41, 0.2) !important; }
            .sp-genre-block-banner { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 20px; background: rgba(233, 20, 41, 0.14); border-bottom: 1px solid rgba(233, 20, 41, 0.3); font-size: 12px; color: #eee; position: relative; z-index: 2; flex-shrink: 0; }
            .sp-genre-block-banner-text { flex: 1; line-height: 1.35; }
            .sp-genre-block-mgr-link { background: transparent; border: 1px solid rgba(255, 255, 255, 0.25); color: #fff; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: all 0.15s ease; }
            .sp-genre-block-mgr-link:hover { background: rgba(255, 255, 255, 0.15); border-color: #fff; }
            .in-block-mode .genre-detail-tag:not(.is-blacklisted):hover { background-color: rgba(233, 20, 41, 0.16) !important; border-color: rgba(255, 107, 107, 0.6) !important; color: #fff !important; box-shadow: 0 0 8px rgba(233, 20, 41, 0.3); }
            .in-block-mode .genre-detail-tag .genre-copy-btn { display: none !important; }
            .genre-toggle-icon { display: none; width: 22px; height: 100%; align-items: center; justify-content: center; padding: 0 5px 0 2px; flex-shrink: 0; pointer-events: none; color: inherit; }
            .in-block-mode .genre-toggle-icon { display: flex !important; }
            .sp-pg-genre-row.is-blacklisted { background: rgba(233, 20, 41, 0.1) !important; border-color: rgba(233, 20, 41, 0.35) !important; }
            .sp-pg-genre-row.is-blacklisted .sp-pg-genre-title { color: #ff9b9b !important; }
            .in-block-mode .sp-pg-genre-row { cursor: pointer !important; }
            .in-block-mode .sp-pg-genre-row:not(.is-blacklisted):hover { background: rgba(233, 20, 41, 0.16) !important; border-color: rgba(255, 107, 107, 0.5) !important; }
            .in-block-mode .sp-pg-genre-row .genre-copy-btn { display: none !important; }
            .genre-detail-tag.animated { animation: sp-tag-pop 0.35s cubic-bezier(0.18, 0.89, 0.32, 1.28) forwards; opacity: 0; }
            .genre-detail-score { background: rgba(var(--sp-pg-accent, 255, 255, 255), 0.14); border: 1px solid rgba(255, 255, 255, 0.07); color: rgb(var(--sp-pg-accent-light, 255, 255, 255)); padding: 2px 6px; border-radius: 10px; font-size: 11px; font-weight: 500; line-height: 1; display: inline-flex; align-items: center; letter-spacing: 0.2px; font-family: var(--font-family, 'SpotifyMixUI', 'CircularSp', sans-serif); flex-shrink: 0; -webkit-font-smoothing: antialiased; transition: background 0.3s ease, color 0.3s ease; }
            .genre-detail-tag:hover .genre-detail-score { background: rgba(var(--sp-pg-accent, 255, 255, 255), 0.28); color: #fff; }
            .genre-detail-tag .genre-copy-btn { position: relative !important; right: auto !important; top: auto !important; bottom: auto !important; height: 100% !important; width: 22px !important; background: transparent !important; border: none !important; color: rgba(255,255,255,0.22); cursor: pointer; padding: 0 5px 0 2px !important; display: flex; align-items: center; justify-content: center; border-radius: 0 13px 13px 0; transition: background-color 0.15s ease, color 0.15s ease; flex-shrink: 0; margin: 0; }
            .genre-detail-tag:hover .genre-copy-btn { color: rgba(255,255,255,0.85); }
            .genre-detail-tag .genre-copy-btn:hover { background-color: rgba(255,255,255,0.2) !important; color: #fff !important; }
            .sp-pg-consensus-card.animated { animation: sp-tag-pop 0.35s cubic-bezier(0.18, 0.89, 0.32, 1.28) forwards; opacity: 0; }
            .sp-pg-pill.animated { animation: sp-tag-pop 0.3s cubic-bezier(0.18, 0.89, 0.32, 1.28) forwards; opacity: 0; }
            .sp-genre-bg-layer { position: absolute; top: 0; left: 0; right: 0; bottom: 0; z-index: 0; pointer-events: none; opacity: 0; transition: opacity 0.25s ease; overflow: hidden; border-radius: 30px; isolation: isolate; }
            .sp-genre-bg-canvas { position: absolute; left: -24px; right: -24px; height: 100vh; min-height: 800px; background-size: cover; background-repeat: no-repeat; filter: blur(12px); transform: scale(1.01); will-change: transform, opacity; }
            .boxsmix-floating-window:not(.docked-bottom) .sp-genre-bg-canvas { top: -24px; bottom: auto; background-image: linear-gradient(to bottom, rgba(var(--sp-modal-cr, 40), var(--sp-modal-cg, 40), var(--sp-modal-cb, 40), 0.70) -35%, rgba(var(--sp-modal-bgr, 18), var(--sp-modal-bgg, 18), var(--sp-modal-bgb, 18), 0.84) 45%, rgba(var(--sp-modal-bgr, 18), var(--sp-modal-bgg, 18), var(--sp-modal-bgb, 18), 0.92) 100%), var(--sp-modal-bg-url, none); background-position: top center; }
            .boxsmix-floating-window.docked-bottom .sp-genre-bg-canvas { bottom: -24px; top: auto; background-image: linear-gradient(to top, rgba(var(--sp-modal-cr, 40), var(--sp-modal-cg, 40), var(--sp-modal-cb, 40), 0.70) -35%, rgba(var(--sp-modal-bgr, 18), var(--sp-modal-bgg, 18), var(--sp-modal-bgb, 18), 0.84) 45%, rgba(var(--sp-modal-bgr, 18), var(--sp-modal-bgg, 18), var(--sp-modal-bgb, 18), 0.92) 100%), var(--sp-modal-bg-url, none); background-position: bottom center; }
            .docked-bottom { flex-direction: column-reverse !important; }
            .docked-bottom .sp-genre-header { border-bottom: none !important; border-top: 1px solid rgba(255,255,255,0.08) !important; background-color: transparent !important; }
            .sp-genre-header { display: flex; align-items: center; padding: 16px 20px; background-color: transparent; border-bottom: 1px solid rgba(255,255,255,0.08); cursor: move; user-select: none; position: relative; z-index: 2; flex-shrink: 0; }
            .sp-genre-cover-wrapper { position: relative; width: 56px; height: 56px; margin-right: 16px; flex-shrink: 0; z-index: 2; border-radius: 4px; box-shadow: 0 4px 12px rgba(0,0,0,0.4); }
            .sp-genre-cover { width: 100%; height: 100%; border-radius: 4px; object-fit: cover; background-color: rgba(255,255,255,0.1); position: absolute; top: 0; left: 0; transition: opacity 0.2s ease; }
            .sp-genre-info { flex-grow: 1; overflow: hidden; display: flex; flex-direction: column; justify-content: center; position: relative; z-index: 2; }
            .sp-genre-title-row { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; min-width: 0; overflow: hidden; white-space: nowrap; }
            .sp-genre-all-title { font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.6); text-transform: uppercase; letter-spacing: 1px; margin-right: -1px; flex-shrink: 0; }
            .sp-genre-skip-status { font-size: 11px; font-weight: 500; color: rgba(255,255,255,0.42); display: none; align-items: center; gap: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: help; }
            .sp-genre-skip-status::before { content: "•"; color: rgba(255,255,255,0.38); flex-shrink: 0; }
            #boxsmix-genre-details-window[data-mode="playlist"] .sp-genre-skip-status { display: none !important; }
            .sp-genre-track { font-size: 18px; font-weight: 800; color: white; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2; text-shadow: 0 2px 10px rgba(0,0,0,0.2); }
            .sp-genre-artist { font-size: 14px; font-weight: 500; color: rgba(255,255,255,0.85); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 5px rgba(0,0,0,0.2); }
            .sp-window-controls { display: flex; gap: 8px; align-items: center; padding-left: 12px; position: relative; z-index: 2; }
            .sp-control-btn { background: none; border: none; color: rgba(255,255,255,0.6); cursor: pointer; width: 28px; height: 28px; padding: 0; border-radius: 6px; display: flex; align-items: center; justify-content: center; transition: color 0.2s, background-color 0.2s; box-sizing: border-box; }
            .sp-control-btn:hover { color: white; background-color: rgba(255,255,255,0.1); }
            .sp-window-content { padding: 18px 20px 20px 24px; overflow-y: auto; scrollbar-gutter: stable; background-color: transparent; flex-grow: 1; min-height: 0; position: relative; z-index: 2; scrollbar-width: auto !important; scrollbar-color: auto !important; will-change: scroll-position; }
            .sp-window-content > div:last-child { margin-bottom: 0 !important; }
            .sp-window-content::-webkit-scrollbar { width: 4px !important; }
            .sp-window-content::-webkit-scrollbar-track { background: transparent !important; margin-bottom: 12px !important; }
            .sp-window-content::-webkit-scrollbar-button:vertical:start:decrement { display: none !important; }
            .sp-window-content::-webkit-scrollbar-button:vertical:end:increment { display: block !important; height: 12px !important; background: transparent !important; border: none !important; }
            .sp-window-content::-webkit-scrollbar-thumb { background-color: rgba(255,255,255,0.15) !important; border-radius: 4px !important; }
            .sp-playlist-genre-toolbar { display: flex; align-items: center; gap: 8px; padding: 8px 20px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(0,0,0,0.1); backdrop-filter: blur(6px); position: relative; z-index: 2; flex-shrink: 0; }
            .sp-pg-search-wrap { position: relative; flex: 1; display: flex; align-items: center; }
            .sp-pg-search-wrap svg { position: absolute; left: 8px; width: 14px; height: 14px; fill: rgba(255,255,255,0.5); pointer-events: none; }
            .sp-pg-search-input { width: 100%; background: transparent; border: none; border-radius: 14px; padding: 5px 24px 5px 28px; color: #fff; font-size: 12px; outline: none; }
            .sp-pg-search-input:focus { background: transparent; border: none; outline: none; }
            .sp-pg-search-clear { position: absolute; right: 8px; background: none; border: none; color: rgba(255,255,255,0.5); cursor: pointer; font-size: 20px; padding: 0; }
            .sp-pg-search-clear:hover { color: #fff; }
            .sp-pg-copy-consensus-btn { display: flex; align-items: center; gap: 6px; background: rgba(var(--sp-pg-accent, 155, 81, 224), 0.16); border: 1px solid rgba(var(--sp-pg-accent, 155, 81, 224), 0.35); color: rgb(var(--sp-pg-accent-light, 198, 145, 245)); padding: 5px 12px; border-radius: 14px; font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.2s; white-space: nowrap; }
            .sp-pg-copy-consensus-btn:hover { background: rgba(var(--sp-pg-accent, 155, 81, 224), 0.26); border-color: rgb(var(--sp-pg-accent-light, 198, 145, 245)); color: #fff; }
            .sp-pg-consensus-card { display: flex; flex-direction: column; gap: 4px; padding: 6px 12px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.07); border-radius: 8px; margin-bottom: 4px; cursor: pointer; transition: background 0.15s, border-color 0.15s; }
            .sp-pg-consensus-card:hover { background: rgba(255,255,255,0.09); border-color: rgba(255,255,255,0.15); }
            .sp-pg-consensus-card.expanded { background: rgba(255,255,255,0.1); border-color: rgba(var(--sp-pg-accent, 155, 81, 224), 0.35); }
            .sp-pg-card-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
            .sp-pg-genre-title { font-size: 13px; font-weight: 700; color: #fff; display: flex; align-items: center; gap: 6px; user-select: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
            .sp-pg-stats-badge { font-size: 11px; font-weight: 700; color: rgb(var(--sp-pg-accent-light, 198, 145, 245)); background: rgba(var(--sp-pg-accent, 155, 81, 224), 0.16); padding: 2px 7px; border-radius: 8px; }
            .sp-pg-bar-track { width: 100%; height: 3px; background: rgba(255,255,255,0.1); border-radius: 1.5px; overflow: hidden; }
            .sp-pg-bar-fill { height: 100%; background: linear-gradient(90deg, rgba(var(--sp-pg-accent, 155, 81, 224), 0.6) 0%, rgb(var(--sp-pg-accent-light, 198, 145, 245)) 100%); border-radius: 1.5px; transition: width 0.3s ease; }
            .sp-pg-chevron { width: 12px; height: 12px; fill: rgba(255,255,255,0.5); transition: transform 0.2s ease; margin-left: 2px; }
            .sp-pg-consensus-card.expanded .sp-pg-chevron { transform: rotate(180deg); fill: rgb(var(--sp-pg-accent-light, 198, 145, 245)); }
            .sp-pg-card-details { display: none; flex-direction: column; gap: 8px; padding-top: 8px; margin-top: 4px; border-top: 1px solid rgba(255,255,255,0.08); font-size: 12px; }
            .sp-pg-consensus-card.expanded .sp-pg-card-details { display: flex; }
            .sp-pg-sources-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
            .sp-pg-source-tag { background: rgba(255,255,255,0.08); color: rgba(255,255,255,0.85); padding: 2px 7px; border-radius: 6px; font-size: 10px; font-weight: 600; }
            .sp-pg-source-tag.sp-src-spotify { background: rgba(30,215,96,0.12); color: #1ed760; }
            .sp-pg-source-tag.sp-src-everynoise { background: rgba(100,149,237,0.15); color: #8cb4ff; }
            .sp-pg-samples-row { color: rgba(255,255,255,0.6); font-size: 11px; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
            .sp-pg-explore-btn { align-self: flex-start; background: rgba(var(--sp-pg-accent, 155, 81, 224), 0.16); border: 1px solid rgba(var(--sp-pg-accent, 155, 81, 224), 0.35); color: rgb(var(--sp-pg-accent-light, 198, 145, 245)); padding: 3px 10px; border-radius: 12px; font-size: 11px; font-weight: 600; cursor: pointer; display: flex; align-items: center; gap: 4px; transition: all 0.2s; margin-top: 2px; }
            .sp-pg-explore-btn:hover { background: rgba(var(--sp-pg-accent, 155, 81, 224), 0.26); border-color: rgb(var(--sp-pg-accent-light, 198, 145, 245)); color: #fff; }
            .sp-pg-pills-wrap { display: flex; flex-wrap: wrap; gap: 6px; }
            .sp-pg-pill { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.05); color: #fff; padding: 4px 6px 4px 12px; border-radius: 16px; font-size: 12px; font-weight: 500; cursor: pointer; transition: all 0.2s ease; display: flex; align-items: center; gap: 6px; user-select: none; }
            .sp-pg-pill:hover { background: rgba(var(--sp-pg-accent, 155, 81, 224), 0.18); border-color: rgba(var(--sp-pg-accent, 155, 81, 224), 0.35); }
            .sp-pg-pill-count { background: rgba(var(--sp-pg-accent, 155, 81, 224), 0.22); color: rgb(var(--sp-pg-accent-light, 198, 145, 245)); padding: 1px 6px; border-radius: 8px; font-size: 10px; font-weight: 600; }
          </style>
          <div class="sp-genre-header">
              <div class="sp-genre-cover-wrapper" style="${coverUrl ? '' : 'display: none;'}">
                  ${coverUrl ? `<img src="${escapeHtml(coverUrl, '')}" class="sp-genre-cover" />` : ''}
              </div>
              <div class="sp-genre-info">
                  <div class="sp-genre-title-row">
                      <div class="sp-genre-all-title">All Genres</div>
                      <span class="sp-genre-skip-status" id="sp-genre-skip-status"></span>
                  </div>
                  <div class="sp-genre-track" title="${escapeHtml(trackName)}">${escapeHtml(trackName)}</div>
                  <div class="sp-genre-artist" title="${escapeHtml(artistName)}">${escapeHtml(artistName)}</div>
              </div>
              <div class="sp-window-controls">
                  <button class="sp-control-btn block-mode-btn" title="Genre Blocker">
                      ${banIconSvg}
                  </button>
                  <button class="sp-control-btn settings-btn" title="Genre Settings">
                      ${settingsSvg.replace('<svg', '<svg width="19" height="19" fill="currentColor"')}
                  </button>
                  <button class="sp-control-btn close-btn" title="Close">
                      ${closeIcon16Svg}
                  </button>
              </div>
          </div>
          <div class="sp-genre-block-banner" id="sp-genre-block-banner" style="display: none;">
              <div class="sp-genre-block-banner-text">
                  <span style="font-weight: 700; color: #ff6b6b;">Genre Blocker:</span> Select genres to auto-skip when playing music. Click blocked tags to remove them.
              </div>
              <button class="sp-genre-block-mgr-link" id="sp-genre-block-mgr-btn">Manage ↗</button>
          </div>
          <div class="sp-window-content" id="sp-genre-content-area">
          </div>
`
}

export const collectionGenreStyles = `
          #boxsmix-genre-details-window { --sp-pg-accent: 160, 160, 160; --sp-pg-accent-light: 220, 220, 220; }
          .sp-window-content { overflow-y: auto !important; scrollbar-gutter: stable; padding: 16px 20px 24px 20px !important; scrollbar-width: auto !important; scrollbar-color: auto !important; will-change: scroll-position; }
          .sp-window-content::-webkit-scrollbar { width: 4px !important; }
          .sp-window-content::-webkit-scrollbar-track { background: transparent !important; margin-bottom: 12px !important; }
          .sp-window-content::-webkit-scrollbar-button:vertical:start:decrement { display: none !important; }
          .sp-window-content::-webkit-scrollbar-button:vertical:end:increment { display: block !important; height: 12px !important; background: transparent !important; border: none !important; }
          .sp-window-content::-webkit-scrollbar-thumb { background-color: rgba(255,255,255,0.15) !important; border-radius: 4px !important; }
          .sp-pg-search-input { width: 100%; background: transparent !important; border: none !important; border-radius: 14px; padding: 5px 24px 5px 28px; color: #fff; font-size: 12px; outline: none !important; box-shadow: none !important; }
          .sp-pg-search-input:focus { background: transparent !important; border: none !important; outline: none !important; box-shadow: none !important; }
          .sp-pg-list-wrap { position: relative; width: 100%; min-height: 100%; contain: layout; }
          .is-scrolling .sp-pg-genre-row { pointer-events: none !important; }
          .sp-pg-genre-row { position: absolute; left: 0; width: 100%; height: 34px; box-sizing: border-box; display: flex; align-items: center; gap: 10px; padding: 0 40px 0 8px; border-radius: 6px; background: transparent; border: 1px solid transparent; cursor: default; transition: background 0.15s ease, border-color 0.15s ease; user-select: none; }
          .sp-pg-genre-row:hover { background: rgba(255, 255, 255, 0.08) !important; border-color: rgba(255, 255, 255, 0.12) !important; }
          .sp-pg-genre-row.animated { animation: sp-tag-pop 0.25s cubic-bezier(0.18, 0.89, 0.32, 1.28) forwards; opacity: 0; }
          .sp-pg-rank { width: 32px; text-align: right; font-size: 12px; font-weight: 600; color: rgba(255, 255, 255, 0.4); flex-shrink: 0; font-variant-numeric: tabular-nums; transition: color 0.15s ease; cursor: default; }
          .sp-pg-genre-row:hover .sp-pg-rank { color: rgba(255, 255, 255, 0.8); }
          .sp-pg-genre-info { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; cursor: pointer; }
          .sp-pg-genre-title { font-size: 13px; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; user-select: none; cursor: pointer; }
          .sp-pg-genre-title:hover { text-decoration: underline; color: #fff; }
          .sp-pg-source-dot { width: 6px; height: 6px; border-radius: 50%; background: rgba(255, 255, 255, 0.4); flex-shrink: 0; }
          .sp-pg-source-dot.sp-src-spotify { background: #1ed760; }
          .sp-pg-source-dot.sp-src-everynoise { background: #8cb4ff; }
          .sp-pg-tooltip { position: fixed; background: #222222; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 8px; padding: 8px 10px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.75); pointer-events: none; z-index: 10005; opacity: 0; visibility: hidden; transform: translateY(4px); transition: opacity 0.15s ease, transform 0.15s ease; display: flex; flex-direction: column; gap: 6px; }
          .sp-pg-tooltip.sp-visible { opacity: 1; visibility: visible; transform: translateY(0); }
          .sp-pg-tooltip-title { font-size: 10px; font-weight: 700; text-transform: uppercase; color: rgba(255, 255, 255, 0.4); letter-spacing: 0.5px; }
          .sp-pg-tooltip-list { display: flex; flex-direction: column; gap: 4px; }
          .sp-pg-tooltip-source { display: flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 5px; font-size: 11px; font-weight: 600; white-space: nowrap; }
          .sp-pg-tooltip-source.sp-src-spotify { background: rgba(30, 215, 96, 0.15); color: #1ed760; }
          .sp-pg-tooltip-source.sp-src-everynoise { background: rgba(140, 180, 255, 0.15); color: #8cb4ff; }
          .sp-pg-metric-group { position: relative; width: 40%; height: 20px; background: rgba(255, 255, 255, 0.02); border-radius: 6px; overflow: hidden; flex-shrink: 0; display: flex; align-items: center; justify-content: center; cursor: help; margin-left: auto; margin-right: 4px; transition: background 0.15s ease, filter 0.15s ease; }
          .sp-pg-metric-group:hover { background: rgba(255, 255, 255, 0.05); filter: brightness(1.15); }
          .sp-pg-bar-track { position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: transparent; border-radius: 6px; overflow: hidden; pointer-events: none; }
          .sp-pg-bar-fill { height: 100%; background: linear-gradient(90deg, rgba(var(--sp-pg-accent, 155, 81, 224), 0.1) 0%, rgba(var(--sp-pg-accent, 155, 81, 224), 0.55) 100%); border-radius: 6px; transition: width 0.3s cubic-bezier(0.25, 0.8, 0.25, 1); }
          .sp-pg-stats-badge { position: relative; z-index: 1; width: 100%; height: 100%; font-size: 11px; font-weight: 500; color: rgba(255, 255, 255, 0.95) !important; background: transparent !important; border: none !important; padding: 0 8px; text-align: center; justify-content: center; display: inline-flex; align-items: center; font-family: var(--font-family, 'SpotifyMixUI', 'CircularSp', sans-serif); box-sizing: border-box; letter-spacing: 0.2px; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.7); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.04); border-radius: 6px; pointer-events: auto; cursor: help; user-select: none; white-space: nowrap; -webkit-font-smoothing: antialiased; }
          .sp-pg-genre-row .genre-copy-btn { position: absolute; right: 0; top: 0; bottom: 0; width: 36px; height: 100%; background: transparent; border: none; color: rgba(255,255,255,0.4); cursor: pointer; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 0 6px 6px 0; transition: all 0.15s ease; flex-shrink: 0; z-index: 2; margin: 0; }
          .sp-pg-genre-row:hover .genre-copy-btn { color: rgba(255,255,255,0.8); }
          .sp-pg-genre-row .genre-copy-btn:hover { background: rgba(255,255,255,0.15) !important; color: #fff !important; }
`
