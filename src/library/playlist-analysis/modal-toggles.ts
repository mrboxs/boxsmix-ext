import {
	ALBUM_RANKING_ROW_PITCH,
	ARTIST_RANKING_ROW_PITCH,
} from './modal-markup.ts'
import type { AnalysisColors } from './modal-markup.ts'
import type { AnalysisStorage } from './settings.ts'
import type { AlbumStat, ArtistStat, AnalysisStatistics } from './statistics.ts'
import { firstNonempty } from './types.ts'
import type { EscapeHtml } from './types.ts'

export function bindAnalysisChartToggles(
	shadowRoot: ShadowRoot,
	storage: AnalysisStorage,
	allSortedArtists: Array<ArtistStat>,
	allSortedAlbums: Array<AlbumStat>,
	{ timelinePoints, vibePoints }: AnalysisStatistics,
	{ cR, cG, cB }: AnalysisColors,
	escapeHtml: EscapeHtml,
	signal: AbortSignal
) {
	const setupToggle = (
		toggleId: string,
		storageKey: string,
		viewA: string,
		viewB: string,
		updateCb: (mode: string) => void
	) => {
		const container = shadowRoot.querySelector(toggleId)
		if (!container) return
		const btnA = container.querySelector(`[data-view="${viewA}"]`)
		const btnB = container.querySelector(`[data-view="${viewB}"]`)
		if (!btnA || !btnB) return

		let currentMode = firstNonempty(storage.getItem(storageKey)) ?? viewA

		const applyView = () => {
			btnA.classList.toggle('active', currentMode === viewA)
			btnB.classList.toggle('active', currentMode === viewB)
			updateCb(currentMode)
		}

		applyView()

		btnA.addEventListener(
			'click',
			(e) => {
				e.stopPropagation()
				currentMode = viewA
				storage.setItem(storageKey, currentMode)
				applyView()
			},
			{ signal }
		)
		btnB.addEventListener(
			'click',
			(e) => {
				e.stopPropagation()
				currentMode = viewB
				storage.setItem(storageKey, currentMode)
				applyView()
			},
			{ signal }
		)
	}

	const chartBar = shadowRoot.querySelector<HTMLElement>('#timeline-chart-bar')
	const chartEras = shadowRoot.querySelector<HTMLElement>(
		'#timeline-chart-eras'
	)
	const titleSuffix = shadowRoot.querySelector<HTMLElement>(
		'#timeline-title-suffix'
	)

	if (timelinePoints.length > 0 && chartBar && chartEras && titleSuffix) {
		setupToggle(
			'#timeline-toggle-container',
			'boxsmix-timeline-chart-type',
			'bar',
			'eras',
			(mode) => {
				const isBar = mode === 'bar'
				chartBar.style.opacity = isBar ? '1' : '0'
				chartBar.style.pointerEvents = isBar ? 'auto' : 'none'
				chartBar.style.zIndex = isBar ? '2' : '1'
				chartEras.style.opacity = isBar ? '0' : '1'
				chartEras.style.pointerEvents = isBar ? 'none' : 'auto'
				chartEras.style.zIndex = isBar ? '1' : '2'
				titleSuffix.innerText = isBar
					? '(Release Year Distribution)'
					: '(Decades & Eras)'
			}
		)
	} else {
		const tc = shadowRoot.querySelector<HTMLElement>(
			'#timeline-toggle-container'
		)
		if (tc) tc.style.display = 'none'
		if (chartEras) chartEras.style.display = 'none'
	}

	const artistChartMap =
		shadowRoot.querySelector<HTMLElement>('#artist-chart-map')
	const artistChartList =
		shadowRoot.querySelector<HTMLElement>('#artist-chart-list')
	const artistListContent = shadowRoot.querySelector<HTMLElement>(
		'#artist-list-content'
	)
	const artistTitleSuffix = shadowRoot.querySelector<HTMLElement>(
		'#artist-title-suffix'
	)

	if (
		artistChartMap &&
		artistChartList &&
		artistListContent &&
		artistTitleSuffix
	) {
		const maxArtistCount = allSortedArtists[0]?.count || 1
		const renderedArtistIndices = new Set<number>()

		const renderVisibleArtists = () => {
			const scrollTop = artistChartList.scrollTop
			const clientHeight = artistChartList.clientHeight || 800
			const buffer = 15
			const rowPitch = ARTIST_RANKING_ROW_PITCH
			const startIndex = Math.max(0, Math.floor(scrollTop / rowPitch) - buffer)
			const endIndex = Math.min(
				allSortedArtists.length - 1,
				Math.ceil((scrollTop + clientHeight) / rowPitch) + buffer
			)

			const newIndices = new Set<number>()
			for (let i = startIndex; i <= endIndex; i++) newIndices.add(i)

			for (const idx of renderedArtistIndices) {
				if (!newIndices.has(idx)) {
					const el = artistListContent.querySelector<HTMLElement>(
						`[data-idx="${idx}"]`
					)
					if (el) el.remove()
					renderedArtistIndices.delete(idx)
				}
			}

			let htmlToAppend = ''
			for (let i = startIndex; i <= endIndex; i++) {
				if (!renderedArtistIndices.has(i)) {
					const a = allSortedArtists[i]
					const globalRank = i + 1
					const widthPct = Math.max((a.count / maxArtistCount) * 100, 1)

					htmlToAppend += `
                          <div class="sp-artist-list-item" data-idx="${i}" style="position: absolute; top: ${i * rowPitch}px; left: 0; width: 100%;">
                              <div class="sp-artist-list-bar" style="width: ${widthPct}%; background: linear-gradient(90deg, rgba(${cR}, ${cG}, ${cB}, 0.45) 0%, rgba(${cR}, ${cG}, ${cB}, 0.15) 100%); border-left: 3px solid rgb(${cR}, ${cG}, ${cB});"></div>
                              <div style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 14px 0 8px; z-index: 2; pointer-events: none;">
                                  <div style="display: flex; align-items: center; gap: ${globalRank > 99 ? '12px' : '14px'}; min-width: 0;">
                                      <span style="font-weight: 800; color: rgba(255,255,255,0.3); font-size: 11px; width: ${globalRank > 99 ? '30px' : '28px'}; text-align: right; letter-spacing: 0.5px; flex-shrink: 0;">#${globalRank}</span>
                                      <span style="font-weight: 700; color: rgba(255,255,255,0.95); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 2px 4px rgba(0,0,0,0.3);" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span>
                                  </div>
                                  <div style="font-weight: 500; color: rgba(255,255,255,0.5); font-size: 12px; white-space: nowrap; flex-shrink: 0; text-shadow: 0 2px 4px rgba(0,0,0,0.3);">
                                      <span style="color: #fff; font-weight: 700;">${a.count}</span><span style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.7; margin-left: 4px;">${a.count === 1 ? 'track' : 'tracks'}</span>
                                  </div>
                              </div>
                          </div>
                      `
					renderedArtistIndices.add(i)
				}
			}

			if (htmlToAppend) {
				artistListContent.insertAdjacentHTML('beforeend', htmlToAppend)
			}
		}

		setupToggle(
			'#artist-toggle-container',
			'boxsmix-artist-chart-type',
			'map',
			'list',
			(mode) => {
				const isMap = mode === 'map'
				artistChartMap.style.opacity = isMap ? '1' : '0'
				artistChartMap.style.pointerEvents = isMap ? 'auto' : 'none'
				artistChartMap.style.zIndex = isMap ? '2' : '1'
				artistChartList.style.opacity = isMap ? '0' : '1'
				artistChartList.style.pointerEvents = isMap ? 'none' : 'auto'
				artistChartList.style.zIndex = isMap ? '1' : '2'
				artistTitleSuffix.innerText = isMap ? '(Treemap)' : '(Full Ranking)'
				if (!isMap && renderedArtistIndices.size === 0) renderVisibleArtists()
			}
		)

		let artistScrollTicking = false
		artistChartList.addEventListener(
			'scroll',
			() => {
				if (!artistScrollTicking) {
					window.requestAnimationFrame(() => {
						if (!signal.aborted) renderVisibleArtists()
						artistScrollTicking = false
					})
					artistScrollTicking = true
				}
			},
			{ signal }
		)
	}

	const albumChartMap =
		shadowRoot.querySelector<HTMLElement>('#album-chart-map')
	const albumChartList =
		shadowRoot.querySelector<HTMLElement>('#album-chart-list')
	const albumListContent = shadowRoot.querySelector<HTMLElement>(
		'#album-list-content'
	)
	const albumTitleSuffix = shadowRoot.querySelector<HTMLElement>(
		'#album-title-suffix'
	)

	if (albumChartMap && albumChartList && albumListContent && albumTitleSuffix) {
		const maxAlbumCount = allSortedAlbums[0]?.count || 1
		const renderedAlbumIndices = new Set<number>()

		const renderVisibleAlbums = () => {
			const scrollTop = albumChartList.scrollTop
			const clientHeight = albumChartList.clientHeight || 800
			const buffer = 15
			const rowPitch = ALBUM_RANKING_ROW_PITCH
			const startIndex = Math.max(0, Math.floor(scrollTop / rowPitch) - buffer)
			const endIndex = Math.min(
				allSortedAlbums.length - 1,
				Math.ceil((scrollTop + clientHeight) / rowPitch) + buffer
			)

			const newIndices = new Set<number>()
			for (let i = startIndex; i <= endIndex; i++) newIndices.add(i)

			for (const idx of renderedAlbumIndices) {
				if (!newIndices.has(idx)) {
					const el = albumListContent.querySelector<HTMLElement>(
						`[data-idx="${idx}"]`
					)
					if (el) el.remove()
					renderedAlbumIndices.delete(idx)
				}
			}

			let htmlToAppend = ''
			for (let i = startIndex; i <= endIndex; i++) {
				if (!renderedAlbumIndices.has(i)) {
					const a = allSortedAlbums[i]
					const globalRank = i + 1
					const widthPct = Math.max((a.count / maxAlbumCount) * 100, 1)

					htmlToAppend += `
                          <div class="sp-artist-list-item sp-album-list-item" data-idx="${i}" style="position: absolute; top: ${i * rowPitch}px; left: 0; width: 100%;">
                              <div class="sp-artist-list-bar" style="width: ${widthPct}%; background: linear-gradient(90deg, rgba(${cR}, ${cG}, ${cB}, 0.45) 0%, rgba(${cR}, ${cG}, ${cB}, 0.15) 100%); border-left: 3px solid rgb(${cR}, ${cG}, ${cB});"></div>
                              <div style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 14px 0 8px; z-index: 2; pointer-events: none;">
                                  <div style="display: flex; align-items: center; gap: ${globalRank > 99 ? '12px' : '14px'}; min-width: 0; flex: 1;">
                                      <span style="font-weight: 800; color: rgba(255,255,255,0.3); font-size: 11px; width: ${globalRank > 99 ? '30px' : '28px'}; text-align: right; letter-spacing: 0.5px; flex-shrink: 0;">#${globalRank}</span>
                                      <div style="display: flex; flex-direction: column; overflow: hidden; min-width: 0;">
                                          <span style="font-weight: 700; color: rgba(255,255,255,0.95); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 2px 4px rgba(0,0,0,0.3); line-height: 1.2;" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span>
                                          <span style="font-weight: 500; color: rgba(255,255,255,0.5); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2;" title="${escapeHtml(a.artist)}">${escapeHtml(a.artist)}</span>
                                      </div>
                                  </div>
                                  <div style="font-weight: 500; color: rgba(255,255,255,0.5); font-size: 12px; white-space: nowrap; flex-shrink: 0; text-shadow: 0 2px 4px rgba(0,0,0,0.3); margin-left: 10px;">
                                      <span style="color: #fff; font-weight: 700;">${a.count}</span><span style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.7; margin-left: 4px;">${a.count === 1 ? 'track' : 'tracks'}</span>
                                  </div>
                              </div>
                          </div>
                      `
					renderedAlbumIndices.add(i)
				}
			}

			if (htmlToAppend) {
				albumListContent.insertAdjacentHTML('beforeend', htmlToAppend)
			}
		}

		setupToggle(
			'#album-toggle-container',
			'boxsmix-album-chart-type',
			'map',
			'list',
			(mode) => {
				const isMap = mode === 'map'
				albumChartMap.style.opacity = isMap ? '1' : '0'
				albumChartMap.style.pointerEvents = isMap ? 'auto' : 'none'
				albumChartMap.style.zIndex = isMap ? '2' : '1'
				albumChartList.style.opacity = isMap ? '0' : '1'
				albumChartList.style.pointerEvents = isMap ? 'none' : 'auto'
				albumChartList.style.zIndex = isMap ? '1' : '2'
				albumTitleSuffix.innerText = isMap ? '(Treemap)' : '(Full Ranking)'
				if (!isMap && renderedAlbumIndices.size === 0) renderVisibleAlbums()
			}
		)

		let albumScrollTicking = false
		albumChartList.addEventListener(
			'scroll',
			() => {
				if (!albumScrollTicking) {
					window.requestAnimationFrame(() => {
						if (!signal.aborted) renderVisibleAlbums()
						albumScrollTicking = false
					})
					albumScrollTicking = true
				}
			},
			{ signal }
		)
	}

	const vibeChartRing =
		shadowRoot.querySelector<HTMLElement>('#vibe-chart-ring')
	const vibeChartHeatmap = shadowRoot.querySelector<HTMLElement>(
		'#vibe-chart-heatmap'
	)
	const vibeTitleSuffix =
		shadowRoot.querySelector<HTMLElement>('#vibe-title-suffix')

	if (
		vibePoints.length > 0 &&
		vibeChartRing &&
		vibeChartHeatmap &&
		vibeTitleSuffix
	) {
		setupToggle(
			'#vibe-toggle-container',
			'boxsmix-vibe-chart-type',
			'ring',
			'heatmap',
			(mode) => {
				const isRing = mode === 'ring'
				vibeChartRing.style.opacity = isRing ? '1' : '0'
				vibeChartRing.style.pointerEvents = isRing ? 'auto' : 'none'
				vibeChartRing.style.zIndex = isRing ? '2' : '1'
				vibeChartHeatmap.style.opacity = isRing ? '0' : '1'
				vibeChartHeatmap.style.pointerEvents = isRing ? 'none' : 'auto'
				vibeChartHeatmap.style.zIndex = isRing ? '1' : '2'
				vibeTitleSuffix.innerText = isRing
					? '(The Mood Ring)'
					: '(Vibe Heatmap)'
			}
		)
	} else {
		const tc = shadowRoot.querySelector<HTMLElement>('#vibe-toggle-container')
		if (tc) tc.style.display = 'none'
		if (vibeChartHeatmap) vibeChartHeatmap.style.display = 'none'
	}
}
