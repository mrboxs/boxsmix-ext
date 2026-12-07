import { closeIconSmall2Svg, settingsSvg } from '../icons.ts'
import { formatPlayCount } from '../track-format.ts'
import type { GenreCounts } from './genres.ts'
import {
	barChartIconSvg,
	donutChartIconSvg,
	eraChartIconSvg,
	gridChartIconSvg,
	hexbinChartIconSvg,
	listChartIconSvg,
} from './icons.ts'
import type { renderAnalysisCharts } from './modal-charts.ts'
import type { AnalysisStatistics } from './statistics.ts'
import { firstNonempty } from './types.ts'
import type { AnalysisContext, AnalysisSource, EscapeHtml } from './types.ts'

export const ARTIST_RANKING_ROW_PITCH = 44
export const ALBUM_RANKING_ROW_PITCH = 50

export function analysisColors([r, g, b]: ReadonlyArray<number>) {
	const brightness = (r * 299 + g * 587 + b * 114) / 1000

	let cR = r,
		cG = g,
		cB = b
	let bgR = Math.round(r * 0.1)
	let bgG = Math.round(g * 0.1)
	let bgB = Math.round(b * 0.1)

	if (brightness < 80) {
		cR = Math.min(255, r + 60)
		cG = Math.min(255, g + 60)
		cB = Math.min(255, b + 60)
		bgR = Math.round(cR * 0.15)
		bgG = Math.round(cG * 0.15)
		bgB = Math.round(cB * 0.15)
	}
	if (bgR < 18 && bgG < 18 && bgB < 18) {
		bgR = 18
		bgG = 18
		bgB = 18
	}
	const dominantColorHex = `rgb(${cR}, ${cG}, ${cB})`
	const lighterR = Math.round(cR + (255 - cR) * 0.45)
	const lighterG = Math.round(cG + (255 - cG) * 0.45)
	const lighterB = Math.round(cB + (255 - cB) * 0.45)
	const lighterDominantColorHex = `rgb(${lighterR}, ${lighterG}, ${lighterB})`

	return {
		cR,
		cG,
		cB,
		bgR,
		bgG,
		bgB,
		dominantColorHex,
		lighterDominantColorHex,
	}
}

export type AnalysisColors = ReturnType<typeof analysisColors>

type ModalMarkup = {
	sourceDetails: AnalysisSource
	contextType: AnalysisContext
	coverImage: string
	colors: AnalysisColors
	stats: AnalysisStatistics
	artistCount: number
	albumCount: number
	charts: ReturnType<typeof renderAnalysisCharts>
	genresHtml: string
	escapeHtml: EscapeHtml
}

export function renderAnalysisModal({
	sourceDetails,
	contextType,
	coverImage,
	colors,
	stats,
	artistCount,
	albumCount,
	charts,
	genresHtml,
	escapeHtml,
}: ModalMarkup) {
	const {
		cR,
		cG,
		cB,
		bgR,
		bgG,
		bgB,
		dominantColorHex,
		lighterDominantColorHex,
	} = colors
	const { trackCount, totalHours, totalMins, totalPlayCount, medianPlays } =
		stats
	const {
		artistMapSvg,
		albumMapSvg,
		quickStatsHtml,
		audioFeaturesHtml,
		vibeSvg,
		moodRingHtml,
		timelineBarSvg,
		erasHtml,
		keysHtml,
		tempoHtml,
		settingsHtml,
	} = charts
	const formattedTotalPlays = formatPlayCount(totalPlayCount, 'abbreviated')
	const formattedMedianPlays = formatPlayCount(medianPlays, 'abbreviated')
	const plName = firstNonempty(sourceDetails.name) ?? 'Current View'
	const ownerName = sourceDetails.ownerName

	let subtitleText = 'Playlist Analysis'
	if (contextType === 'artist') subtitleText = 'Artist Analysis'
	else if (contextType === 'album') subtitleText = 'Album Analysis'
	if (ownerName) subtitleText += ` • by ${ownerName}`

	const topArtistsSectionTitle =
		contextType === 'artist' ? 'Top Collaborators' : 'Top Artists'

	const titleLength = plName.length
	let idealFontSize = 34
	if (titleLength > 15) {
		idealFontSize = Math.max(20, 34 - (titleLength - 15) * 0.9)
	}

	const boxArtists = `
        <div class="sp-bento-box">
          <div class="sp-bento-box-title">
            <div style="display: flex; align-items: center; gap: 8px;">
                ${topArtistsSectionTitle}
                <span id="artist-title-suffix" style="font-size: 12px; opacity: 0.7; font-weight: 600; text-transform: none; letter-spacing: normal;"></span>
            </div>
            <div class="sp-chart-toggle" id="artist-toggle-container">
                <button data-view="map" title="Map View (Treemap)">
                    ${gridChartIconSvg}
                </button>
                <button data-view="list" title="List View (Ranking)">
                    ${listChartIconSvg}
                </button>
            </div>
          </div>
          <div style="flex: 1; min-height: 0; position: relative; margin: -5px;">
            <div id="artist-chart-map" style="width: 100%; height: 100%; position: absolute; top: 0; left: 0; padding: 5px; transition: opacity 0.3s;">
                ${artistMapSvg}
            </div>
            <div id="artist-chart-list" class="scrollable-content" style="width: 100%; height: 100%; position: absolute; top: 0; left: 0; padding: 5px; opacity: 0; pointer-events: none; transition: opacity 0.3s; padding-right: 14px;">
                <div id="artist-list-content" style="position: relative; width: 100%; height: ${artistCount * ARTIST_RANKING_ROW_PITCH}px;"></div>
            </div>
          </div>
        </div>
      `

	const boxGenres = `
        <div class="sp-bento-box">
          <div class="sp-bento-box-title">
            <span>Top Genres</span>
            <div class="sp-chart-toggle">
              <button id="sp-analysis-genre-settings-btn" title="Genre Sources">${settingsSvg.replace('<svg', '<svg fill="currentColor"')}</button>
            </div>
          </div>
          <div id="sp-analysis-genres-content" class="scrollable-content">
            ${genresHtml}
          </div>
        </div>
      `

	const boxStats = `
        <div class="sp-bento-box">
          <div class="sp-bento-box-title"><span>Quick Stats</span></div>
          <div class="scrollable-content" style="padding-right: 0;">
            ${quickStatsHtml}
          </div>
        </div>
      `

	const boxAlbums = `
        <div class="sp-bento-box">
          <div class="sp-bento-box-title">
            <div style="display: flex; align-items: center; gap: 8px;">
                Top Albums
                <span id="album-title-suffix" style="font-size: 12px; opacity: 0.7; font-weight: 600; text-transform: none; letter-spacing: normal;"></span>
            </div>
            <div class="sp-chart-toggle" id="album-toggle-container">
                <button data-view="map" title="Map View (Treemap)">
                    ${gridChartIconSvg}
                </button>
                <button data-view="list" title="List View (Ranking)">
                    ${listChartIconSvg}
                </button>
            </div>
          </div>
          <div style="flex: 1; min-height: 0; position: relative; margin: -5px;">
            <div id="album-chart-map" style="width: 100%; height: 100%; position: absolute; top: 0; left: 0; padding: 5px; transition: opacity 0.3s;">
                ${albumMapSvg}
            </div>
            <div id="album-chart-list" class="scrollable-content" style="width: 100%; height: 100%; position: absolute; top: 0; left: 0; padding: 5px; opacity: 0; pointer-events: none; transition: opacity 0.3s; padding-right: 14px;">
                <div id="album-list-content" style="position: relative; width: 100%; height: ${albumCount * ALBUM_RANKING_ROW_PITCH}px;"></div>
            </div>
          </div>
        </div>
      `

	const boxTimeline = `
        <div class="sp-bento-box">
          <div class="sp-bento-box-title">
            <div style="display: flex; align-items: center; gap: 8px;">
                Timeline
                <span id="timeline-title-suffix" style="font-size: 12px; opacity: 0.7; font-weight: 600; text-transform: none; letter-spacing: normal;"></span>
            </div>
            <div class="sp-chart-toggle" id="timeline-toggle-container">
                <button data-view="bar" title="Bar Chart (Distribution)">
                    ${barChartIconSvg}
                </button>
                <button data-view="eras" title="Eras (Decades Analysis)">
                    ${eraChartIconSvg}
                </button>
            </div>
          </div>
          <div style="flex: 1; padding: 5px; min-height: 0; position: relative;">
            <div id="timeline-chart-bar" style="width: 100%; height: 100%; position: absolute; top: 0; left: 0; transition: opacity 0.3s;">
                ${timelineBarSvg}
            </div>
            <div id="timeline-chart-eras" style="width: 100%; height: 100%; position: absolute; top: 0; left: 0; transition: opacity 0.3s;">
                ${erasHtml}
            </div>
          </div>
        </div>
      `

	const boxVibe = `
        <div class="sp-bento-box">
          <div style="display: flex; flex-direction: column; margin-bottom: 16px; flex-shrink: 0; align-items: center;">
            <div class="sp-bento-box-title" style="margin-bottom: 4px; width: 100%;">
              <div style="display: flex; align-items: center; gap: 8px;">
                  Vibe Map
                  <span id="vibe-title-suffix" style="font-size: 12px; opacity: 0.7; font-weight: 600; text-transform: none; letter-spacing: normal;"></span>
              </div>
              <div class="sp-chart-toggle" id="vibe-toggle-container">
                  <button data-view="ring" title="Mood Ring (Categories)">
                      ${donutChartIconSvg}
                  </button>
                  <button data-view="heatmap" title="Vibe Heatmap (Happiness vs Energy)">
                      ${hexbinChartIconSvg}
                  </button>
              </div>
            </div>
            <div style="font-size: 9px; font-weight: 700; color: rgba(255,255,255,0.35); text-transform: uppercase; letter-spacing: 1px; text-align: center;">Analyzes raw emotional tone (Positivity vs. Energy)</div>
          </div>
          <div style="flex: 1; padding: 5px; min-height: 0; position: relative;">
            <div id="vibe-chart-ring" style="width: 100%; height: 100%; position: absolute; top: 0; left: 0; transition: opacity 0.3s;">
                ${moodRingHtml}
            </div>
            <div id="vibe-chart-heatmap" style="width: 100%; height: 100%; position: absolute; top: 0; left: 0; transition: opacity 0.3s; padding: 10px;">
                ${vibeSvg}
            </div>
          </div>
        </div>
      `

	const boxSetting = `
        <div class="sp-bento-box">
          <div style="display: flex; flex-direction: column; margin-bottom: 16px; flex-shrink: 0; align-items: center;">
            <div class="sp-bento-box-title" style="margin-bottom: 4px; width: 100%;"><span>Setting Predictor</span></div>
            <div style="font-size: 9px; font-weight: 700; color: rgba(255,255,255,0.35); text-transform: uppercase; letter-spacing: 1px; text-align: center;">Matches context using all audio features (Tempo, Acousticness, etc.)</div>
          </div>
          <div class="scrollable-content" style="padding-right: 0;">
            ${settingsHtml}
          </div>
        </div>
      `

	const boxKeys = `
        <div class="sp-bento-box" style="flex: 1;">
          <div class="sp-bento-box-title"><span>Top Musical Keys</span></div>
          <div class="scrollable-content" style="padding-top: 10px;">
            ${keysHtml}
          </div>
        </div>
      `

	const boxTempo = `
        <div class="sp-bento-box" style="flex: 1;">
          <div class="sp-bento-box-title"><span>Tempo Distribution</span></div>
          <div class="scrollable-content" style="padding-top: 10px;">
            ${tempoHtml}
          </div>
        </div>
      `

	const boxAudio = `
        <div class="sp-bento-box">
          <div class="sp-bento-box-title"><span>Audio Profile</span></div>
          <div class="scrollable-content">
            ${audioFeaturesHtml}
          </div>
        </div>
      `

	let carouselPagesHtml = ''
	let paginationHtml = ''

	if (contextType === 'album') {
		carouselPagesHtml = `
              <div class="carousel-page album-page-1">
                  ${boxVibe}
                  ${boxGenres}
                  ${boxStats}
              </div>
              <div class="carousel-page album-page-2">
                  ${boxSetting}
                  ${boxAudio}
              </div>
          `
		paginationHtml = `
              <button class="sp-page-dot active" title="Page 1"></button>
              <button class="sp-page-dot" title="Page 2"></button>
          `
	} else {
		carouselPagesHtml = `
              <div class="carousel-page page-1">
                  ${boxArtists}
                  ${boxGenres}
                  ${boxStats}
              </div>
              <div class="carousel-page page-2">
                  ${boxAlbums}
                  ${boxTimeline}
              </div>
              <div class="carousel-page page-3">
                  ${boxVibe}
                  ${boxSetting}
              </div>
              <div class="carousel-page page-4">
                  ${boxKeys}
                  ${boxTempo}
                  ${boxAudio}
              </div>
          `
		paginationHtml = `
              <button class="sp-page-dot active" title="Page 1"></button>
              <button class="sp-page-dot" title="Page 2"></button>
              <button class="sp-page-dot" title="Page 3"></button>
              <button class="sp-page-dot" title="Page 4"></button>
          `
	}

	return `
        <style>
          :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
          *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
          @keyframes modalFadeIn { from { opacity: 0; } to { opacity: 1; } }
          .sp-bento-panel { animation: modalFadeIn 0.2s ease forwards; flex: 1; overflow: hidden; display: flex; flex-direction: column; position: relative; }
          .sp-artist-list-item { width: 100%; height: 36px; background: rgba(255,255,255,0.02); border-radius: 8px; position: relative; overflow: hidden; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.04); cursor: default; }
          .sp-album-list-item { height: 42px; }
          .sp-artist-list-bar { position: absolute; top: 0; left: 0; bottom: 0; border-radius: 8px; }
          .sp-treemap-node { transition: filter 0.2s ease, z-index 0s; will-change: transform, opacity; }
          .sp-treemap-inner { border: 1px solid rgba(${cR}, ${cG}, ${cB}, 0.4); border-radius: 6px; box-sizing: border-box; transition: border-color 0.2s ease, box-shadow 0.2s ease; }
          .sp-treemap-node:hover { filter: brightness(1.25); z-index: 10; }
          .sp-treemap-node:hover .sp-treemap-inner { border-color: rgb(${cR}, ${cG}, ${cB}); box-shadow: 0 0 0 1px rgb(${cR}, ${cG}, ${cB}); }
          .sp-analysis-vibe-btn { transition: color 0.2s, background-color 0.2s, border-color 0.2s; }
          .sp-analysis-vibe-btn:hover { color: #fff !important; background-color: rgba(255,255,255,0.1) !important; border-color: rgba(255,255,255,0.3) !important; }
          .sp-bento-panel::before, .sp-bento-panel::after { content: ''; position: absolute; top: -24px; left: -24px; right: -24px; bottom: -24px; background-image: linear-gradient(to bottom, rgba(${cR}, ${cG}, ${cB}, 0.65) -35%, rgba(${bgR}, ${bgG}, ${bgB}, 0.8) 45%, rgba(${bgR}, ${bgG}, ${bgB}, 0.9) 100%), url('${coverImage}'); background-size: cover; background-position: center; background-repeat: no-repeat; pointer-events: none; }
          .sp-bento-panel::before { z-index: -2; }
          .sp-bento-panel::after { filter: blur(12px); z-index: -1; transform: scale(1.01); }
          .sp-bento-header { padding: 30px 100px 30px 40px; display: flex; align-items: center; z-index: 1; border-bottom: 1px solid rgba(255,255,255,0.08); flex-shrink: 0; transition: padding-right 0.2s ease; }
          .sp-bento-cover { width: 80px; height: 80px; border-radius: 8px; margin-right: 24px; box-shadow: 0 6px 20px rgba(0,0,0,0.5); object-fit: cover; flex-shrink: 0; }
          .sp-bento-title-wrapper { display: flex; flex-direction: column; justify-content: center; overflow: visible; flex: 1; min-width: 120px; margin-right: 32px; }
          .sp-bento-title { font-weight: 800; color: white; margin: -10px -12px -8px -10px; padding: 10px 12px 10px 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 2px 10px rgba(0,0,0,0.4); }
          .sp-bento-subtitle { font-size: 14px; color: rgba(255,255,255,0.7); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 4px 12px 6px 10px; margin: -4px -12px -6px -10px; text-shadow: 0 1px 5px rgba(0,0,0,0.3); }
          .sp-bento-header-divider { width: 1px; height: 60px; background-color: rgba(255,255,255,0.1); margin-right: 32px; flex-shrink: 0; }
          .sp-bento-header-stats { display: flex; justify-content: space-between; gap: 15px; align-items: center; flex: 0 0 48%; max-width: 48%; width: 48%; overflow-x: auto; scrollbar-width: none; padding-top: 10px; margin-top: -10px; padding-bottom: 10px; margin-bottom: -10px; }
          .sp-header-stat { display: flex; flex-direction: column; gap: 4px; align-items: center; }
          .sp-stat-val { font-size: 24px; font-weight: 800; color: white; letter-spacing: -0.5px; white-space: nowrap; text-shadow: 0 2px 10px rgba(0,0,0,0.4); }
          .sp-stat-lbl { font-size: 11px; color: rgba(255,255,255,0.5); font-weight: 700; text-transform: uppercase; letter-spacing: 1px; white-space: nowrap; text-shadow: 0 1px 5px rgba(0,0,0,0.3); }
          .top-right-controls { position: absolute; top: 20px; right: 24px; display: flex; gap: 8px; z-index: 10; transition: transform 0.2s ease; }
          .top-icon-btn { background: rgba(0,0,0,0.3) !important; border: 1px solid rgba(255,255,255,0.1) !important; border-radius: 50% !important; width: 32px !important; height: 32px !important; color: white !important; cursor: pointer !important; display: flex; align-items: center; justify-content: center; transition: background 0.2s; backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); }
          .top-icon-btn:hover { background: rgba(${cR}, ${cG}, ${cB}, 0.6) !important; border-color: rgba(255,255,255,0.3) !important; }
          .carousel-viewport { flex: 1; overflow-y: auto; overflow-x: hidden; position: relative; z-index: 1; scroll-snap-type: y mandatory; overscroll-behavior-y: contain; scrollbar-width: none; container-type: size; }
          .carousel-viewport::-webkit-scrollbar { display: none; }
          .carousel-track { display: flex; flex-direction: column; gap: 40px; padding: 40px; }
          .carousel-page { flex: 0 0 auto; height: max(400px, 85cqh); scroll-snap-align: center; scroll-snap-stop: always; box-sizing: border-box; display: grid; gap: 20px; }
          .page-1 { grid-template-columns: 2.05fr 2.05fr 0.9fr; }
          .page-2 { grid-template-columns: 2.05fr 2.05fr 0.9fr; }
          .page-2 > :nth-child(2) { grid-column: span 2; }
          .page-3 { grid-template-columns: 1fr 1fr; }
          .page-4 { grid-template-columns: 1fr 1fr 1fr; }
          .album-page-1 { grid-template-columns: 2.05fr 2.05fr 0.9fr; }
          .album-page-2 { grid-template-columns: 1fr 1fr; }
          @media (max-width: 1100px) { .page-1, .page-2, .page-3, .page-4, .album-page-1, .album-page-2 { grid-template-columns: 1fr; } .page-2 > :nth-child(2) { grid-column: auto; } }
          @media (max-width: 768px) { .carousel-page { height: auto; scroll-snap-align: none; } }
          .sp-bento-box { background: rgba(0, 0, 0, 0.25); border: 1px solid rgba(255, 255, 255, 0.06); border-radius: 20px; padding: 24px; display: flex; flex-direction: column; position: relative; backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); box-shadow: 0 8px 32px rgba(0,0,0,0.2); overflow: hidden; }
          .sp-bento-box-title { font-size: 12px; text-transform: uppercase; font-weight: 800; letter-spacing: 1.5px; color: rgba(255,255,255,0.5); margin-bottom: 20px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; gap: 12px; position: relative; }
          .sp-bento-box-title::before, .sp-bento-box-title::after { content: ''; display: block; width: 6px; height: 6px; border-radius: 50%; background-color: ${dominantColorHex}; box-shadow: 0 0 8px ${dominantColorHex}; }
          .sp-chart-toggle { position: absolute; right: 0; display: flex; background: rgba(0,0,0,0.15); border: 1px solid rgba(${cR}, ${cG}, ${cB}, 0.2); border-radius: 14px; padding: 2px; gap: 2px; box-shadow: inset 0 2px 4px rgba(0,0,0,0.2); }
          .sp-chart-toggle button { background: transparent; border: 1px solid transparent; color: rgba(255,255,255,0.4); cursor: pointer; border-radius: 11px; width: 30px; height: 24px; padding: 0; display: flex; align-items: center; justify-content: center; transition: all 0.2s ease; margin: 0; box-sizing: border-box; }
          .sp-chart-toggle button.active { background: rgba(${cR}, ${cG}, ${cB}, 0.75); color: #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.4); border-color: rgba(255,255,255,0.1); }
          .sp-chart-toggle button:hover:not(.active) { color: rgba(255,255,255,0.8); background: rgba(${cR}, ${cG}, ${cB}, 0.2); }
          .sp-chart-toggle svg { width: 14px; height: 14px; }
          @keyframes spGenreSpin { to { transform: rotate(360deg); } }
          .sp-genre-loading { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; height: 100%; min-height: 160px; color: rgba(255,255,255,0.65); font-size: 13px; font-weight: 600; }
          .sp-genre-spinner { width: 24px; height: 24px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.12); border-top-color: ${dominantColorHex}; animation: spGenreSpin 0.8s linear infinite; }
          .sp-genre-skip-banner { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; margin-bottom: 12px; border-radius: 10px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); font-size: 11px; color: rgba(255,255,255,0.65); line-height: 1.3; }
          .sp-genre-skip-banner button { flex-shrink: 0; background: rgba(${cR}, ${cG}, ${cB}, 0.25); border: 1px solid rgba(${cR}, ${cG}, ${cB}, 0.45); color: #fff; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 8px; cursor: pointer; transition: background 0.2s, border-color 0.2s; }
          .sp-genre-skip-banner button:hover { background: rgba(${cR}, ${cG}, ${cB}, 0.5); border-color: rgba(255,255,255,0.35); }
          #sp-analysis-genres-content { overflow-x: hidden; }
          .sp-genre-list { display: flex; flex-direction: column; gap: 16px; padding: 10px 4px 10px 8px; }
          .sp-genre-row { position: relative; display: flex; align-items: center; gap: 12px; }
          .sp-genre-name-slot { width: 120px; flex-shrink: 0; min-width: 0; cursor: default; }
          .sp-genre-name-base { display: block; width: 100%; font-size: 13px; line-height: 18px; color: #e0e0e0; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .sp-genre-name-full { position: absolute; left: -6px; top: 50%; transform: translateY(-50%); width: max-content; max-width: calc(100% - 44px); padding: 3px 10px 3px 5px; font-size: 13px; line-height: 18px; color: #fff; text-align: left; white-space: normal; overflow-wrap: break-word; background: rgba(${bgR}, ${bgG}, ${bgB}, 0.96); border: 1px solid rgba(${cR}, ${cG}, ${cB}, 0.4); border-radius: 6px; box-shadow: 0 4px 14px rgba(0,0,0,0.45); opacity: 0; visibility: hidden; pointer-events: none; clip-path: inset(-12px max(0px, calc(100% - 126px)) -12px -12px); transition: opacity 0.14s ease, clip-path 0.18s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0.18s; }
          .sp-genre-row.sp-genre-expanded .sp-genre-name-full { opacity: 1; visibility: visible; pointer-events: auto; z-index: 20; backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); clip-path: inset(-12px -16px -16px -12px); transition: opacity 0.14s ease, clip-path 0.2s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s; }
          .sp-genre-bar-track { flex: 1; height: 6px; background: rgba(255,255,255,0.06); border-radius: 3px; overflow: hidden; }
          .sp-genre-pct { width: 40px; flex-shrink: 0; font-size: 14px; font-weight: 700; text-align: right; }
          .scrollable-content { flex: 1; min-height: 0; overflow-y: auto; padding-right: 8px; scrollbar-width: thin; scrollbar-color: rgba(${cR}, ${cG}, ${cB}, 0.4) transparent; }
          .scrollable-content::-webkit-scrollbar { width: 6px; }
          .scrollable-content::-webkit-scrollbar-thumb { background-color: rgba(${cR}, ${cG}, ${cB}, 0.4); border-radius: 3px; transition: background-color 0.2s ease; }
          .scrollable-content::-webkit-scrollbar-thumb:hover { background-color: rgba(${cR}, ${cG}, ${cB}, 0.8); }
          .sp-chart-dot { transition: r 0.2s, fill 0.2s; cursor: crosshair; }
          .sp-chart-dot:hover { r: 3.5; fill: #fff; }
          .sp-setting-item { padding: 4px 12px; margin: 0 -12px; border: 1px solid transparent; border-radius: 8px; transition: all 0.2s ease; flex: 1; min-height: 38px; }
          .sp-setting-item:hover { background: rgba(255,255,255,0.04); border-color: rgba(255,255,255,0.15); box-shadow: 0 4px 10px rgba(0,0,0,0.2); }
          .sp-mood-item { transition: all 0.2s ease !important; }
          .sp-mood-item:hover { background: rgba(255,255,255,0.06) !important; border-color: rgba(255,255,255,0.3) !important; box-shadow: 0 4px 12px rgba(0,0,0,0.3) !important; }
          #sp-analysis-tooltip { position: fixed; top: 0; left: 0; background: rgba(20,20,20,0.95); color: #fff; padding: 10px 14px; border-radius: 8px; font-size: 13px; font-weight: 500; box-shadow: 0 8px 24px rgba(0,0,0,0.5); pointer-events: none; z-index: 10000; display: none; flex-direction: column; gap: 4px; white-space: nowrap; border: 1px solid rgba(255,255,255,0.1); backdrop-filter: blur(8px); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; transform: translateZ(0); }
          g.sp-radar-label text { transition: filter 0.2s ease, fill 0.2s ease; }
          g.sp-radar-label:hover text { filter: drop-shadow(0 0 4px rgba(255,255,255,0.8)); }
          g.sp-radar-label:hover text:nth-of-type(1) { fill: rgba(255,255,255,0.95) !important; }
          g.sp-radar-label circle { stroke: none !important; fill: transparent !important; }
          div.sp-radar-label { transition: background 0.2s, box-shadow 0.2s; border-radius: 8px; padding: 8px 12px; margin: 0; }
          div.sp-radar-label:hover { background: rgba(255,255,255,0.06); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.15); }
          .sp-pagination { position: absolute; right: 16px; top: 55%; transform: translateY(-50%); display: flex; flex-direction: column; gap: 8px; z-index: 100; pointer-events: auto; }
          .sp-page-dot { width: 6px; height: 16px; border-radius: 4px; background: rgba(255,255,255,0.15); border: none; cursor: pointer; transition: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1); padding: 0; margin: 0; box-sizing: border-box; display: block; backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); }
          .sp-page-dot:hover:not(.active) { background: rgba(255,255,255,0.4); height: 24px; }
          .sp-page-dot.active { height: 40px; background: ${lighterDominantColorHex}; box-shadow: 0 0 10px ${dominantColorHex}; }
          @media (max-width: 768px) { .sp-pagination { display: none; } }
          @media (max-width: 900px) {
            .sp-bento-header { flex-wrap: wrap; padding: 24px 68px 20px 24px; row-gap: 16px; }
            .sp-bento-header-divider { display: none; }
            .sp-bento-title-wrapper { margin-right: 0; min-width: 0; }
            .sp-bento-header-stats { flex: 1 1 100%; max-width: 100%; width: 100%; }
          }
        </style>
\x20\x20\x20\x20\x20\x20\x20\x20
        <div class="sp-bento-panel">
          <div class="top-right-controls">
            <button class="top-icon-btn" id="closeAnalysisX" title="Close">
              ${closeIconSmall2Svg}
            </button>
          </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div class="sp-bento-header">
            <img src="${coverImage}" class="sp-bento-cover">
            <div class="sp-bento-title-wrapper">
              <h2 class="sp-bento-title" title="${escapeHtml(plName)}" style="font-size: clamp(16px, 2.5vw, ${idealFontSize}px);">${escapeHtml(plName)}</h2>
              <div class="sp-bento-subtitle">${escapeHtml(subtitleText)}</div>
            </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
            <div class="sp-bento-header-divider"></div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
            <div class="sp-bento-header-stats">
              ${[
								{ val: trackCount.toLocaleString(), lbl: 'Total Tracks' },
								{ val: `${totalHours}h ${totalMins}m`, lbl: 'Duration' },
								{
									val: formattedTotalPlays,
									lbl: 'Total Streams',
									title:
										totalPlayCount > 0
											? totalPlayCount.toLocaleString() + ' streams'
											: 'N/A',
								},
								{
									val: formattedMedianPlays,
									lbl: 'Median Streams',
									title:
										medianPlays > 0
											? medianPlays.toLocaleString() + ' streams'
											: 'N/A',
								},
							]
								.map(
									(s) => `
                <div class="sp-header-stat">
                  <div class="sp-stat-val" title="${s.title ?? s.val}">${s.val}</div>
                  <div class="sp-stat-lbl">${s.lbl}</div>
                </div>
              `
								)
								.join('')}
            </div>
          </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div class="carousel-viewport" id="carousel-viewport">
            <div class="carousel-track" id="carousel-track">
                ${carouselPagesHtml}
            </div>
          </div>
        </div>
        <div class="sp-pagination">
            ${paginationHtml}
        </div>
        <div id="sp-analysis-tooltip"></div>
      `
}

export function renderAnalysisGenres(
	{
		genreCounts,
		tracksWithGenres,
	}: { genreCounts: GenreCounts; tracksWithGenres: number },
	isFetchingAnalysisGenres: boolean,
	showSkippedEveryNoise: boolean,
	uniqueArtistCount: number,
	artistLimit: number,
	dominantColorHex: string,
	escapeHtml: EscapeHtml
) {
	if (isFetchingAnalysisGenres) {
		return `<div class="sp-genre-loading"><div class="sp-genre-spinner"></div><span id="sp-analysis-genre-loading-text">${escapeHtml('Loading genre sources...', '')}</span></div>`
	}

	const skipBannerHtml = showSkippedEveryNoise
		? `<div class="sp-genre-skip-banner"><span>Every Noise skipped (${uniqueArtistCount} artists &gt; ${artistLimit} limit)</span><button id="sp-analysis-load-skipped-btn" type="button">Load anyway</button></div>`
		: ''

	const sortedGenres = Object.entries(genreCounts)
		.toSorted((a, b) => b[1] - a[1])
		.slice(0, 300)
	if (sortedGenres.length === 0) {
		if (skipBannerHtml) {
			return `${skipBannerHtml}<div style="color:rgba(255,255,255,0.45); font-size:12px; text-align:center; padding-top:16px;">Click Load anyway or enable Spotify (Track Genres) in settings.</div>`
		}
		return '<div style="color:#888; text-align:center; padding-top:20px;">No genre data</div>'
	}

	const trackRatio = Math.max(1, tracksWithGenres)
	return (
		skipBannerHtml +
		`<div class="sp-genre-list">` +
		sortedGenres
			.map(([name, count]) => {
				const pct = Math.round((count / trackRatio) * 100)
				let displayString = `${pct}%`
				let barWidth = pct
				let textColor = '#fff'

				if (pct === 0 && count > 0) {
					displayString = '<1%'
					barWidth = 1
					textColor = 'rgba(255,255,255,0.5)'
				} else if (pct > 100) {
					displayString = '100%'
					barWidth = 100
				}

				const safeName = escapeHtml(name, '')
				return `
              <div class="sp-genre-row">
                <div class="sp-genre-name-slot">
                  <span class="sp-genre-name-base">${safeName}</span>
                  <span class="sp-genre-name-full" aria-hidden="true">${safeName}</span>
                </div>
                <div class="sp-genre-bar-track">
                  <div class="sp-bar-fill" style="width: ${barWidth}%; height: 100%; background: ${dominantColorHex}; border-radius: 3px;"></div>
                </div>
                <div class="sp-genre-pct" style="color: ${textColor};">${displayString}</div>
              </div>
            `
			})
			.join('') +
		`</div>`
	)
}
