import { flameSvg, genreFilterIconSvg } from '../icons.ts'
import type { AnalysisVibeDefinition } from './dependencies.ts'
import type { GenreCounts } from './genres.ts'
import {
	dropSvg,
	moonSvg,
	sunSvg,
	timeIconSvg,
	weatherIconSvg,
} from './icons.ts'
import type { AlbumStat, AnalysisStatistics, ArtistStat } from './statistics.ts'
import type { AnalysisContext, EscapeHtml } from './types.ts'

function generateTreemap<Item extends { count: number }>(
	items: ReadonlyArray<Item>,
	x: number,
	y: number,
	w: number,
	h: number
) {
	if (items.length === 0) return []

	const total = items.reduce((sum, item) => sum + item.count, 0)
	if (total === 0) return []

	const nodes: Array<
		Item & { area: number; x: number; y: number; w: number; h: number }
	> = []
	const itemsWithArea = items.map((item) => ({
		...item,
		area: (item.count / total) * (w * h),
	}))

	const rect = { x, y, w, h }

	function worst(row: ReadonlyArray<{ area: number }>, width: number) {
		if (row.length === 0) return Infinity
		const s = row.reduce((sum, item) => sum + item.area, 0)
		if (s === 0) return Infinity
		const minArea = Math.min(...row.map((i) => i.area))
		const maxArea = Math.max(...row.map((i) => i.area))
		const val1 = (width ** 2 * maxArea) / s ** 2
		const val2 = s ** 2 / (width ** 2 * minArea)
		return Math.max(val1, val2)
	}

	let currentRow: typeof itemsWithArea = []
	const currentItems = [...itemsWithArea]

	while (currentItems.length > 0) {
		const width = Math.max(0.0001, Math.min(rect.w, rect.h))
		const item = currentItems[0]

		if (worst(currentRow, width) >= worst([...currentRow, item], width)) {
			currentRow.push(item)
			currentItems.shift()
		} else {
			layoutRow(currentRow)
			currentRow = []
		}
	}
	if (currentRow.length > 0) {
		layoutRow(currentRow)
	}

	function layoutRow(row: typeof itemsWithArea) {
		const rowArea = row.reduce((sum, item) => sum + item.area, 0)
		if (rowArea === 0) return

		const isWide = rect.w >= rect.h

		if (isWide) {
			const rowWidth = rowArea / Math.max(0.0001, rect.h)
			let currentY = rect.y
			for (const item of row) {
				const itemH = item.area / Math.max(0.0001, rowWidth)
				nodes.push({ ...item, x: rect.x, y: currentY, w: rowWidth, h: itemH })
				currentY += itemH
			}
			rect.x += rowWidth
			rect.w -= rowWidth
		} else {
			const rowHeight = rowArea / Math.max(0.0001, rect.w)
			let currentX = rect.x
			for (const item of row) {
				const itemW = item.area / Math.max(0.0001, rowHeight)
				nodes.push({ ...item, x: currentX, y: rect.y, w: itemW, h: rowHeight })
				currentX += itemW
			}
			rect.y += rowHeight
			rect.h -= rowHeight
		}
	}

	return nodes
}

function renderArtistTreemap(
	sortedArtists: Array<ArtistStat>,
	dominantColorHex: string,
	escapeHtml: EscapeHtml
) {
	const treemapNodes = generateTreemap(sortedArtists, 0, 0, 100, 100)

	const treemapHtml = treemapNodes
		.map((node) => {
			const a = node
			const safeName = escapeHtml(a.name)
			const tooltipData = `${a.count} ${a.count === 1 ? 'track' : 'tracks'}`

			let bgStyle = `background-color: ${dominantColorHex};`
			if (a.avatar) {
				bgStyle = `background-image: linear-gradient(rgba(0,0,0,0.55), rgba(0,0,0,0.95)), url('${a.avatar}');`
			} else {
				bgStyle = `background-image: linear-gradient(rgba(0,0,0,0.6), rgba(0,0,0,0.85)); background-color: ${dominantColorHex};`
			}

			const showName = node.w >= 11 && node.h >= 11
			const showCount = node.w >= 6 && node.h >= 6

			const nameFontSize =
				node.w > 30 && node.h > 30
					? '18px'
					: node.w > 18 && node.h > 18
						? '13px'
						: '10px'
			const countFontSize =
				node.w > 30 && node.h > 30
					? '13px'
					: node.w > 18 && node.h > 18
						? '11px'
						: '9px'

			let textContent = ''
			if (showName) {
				const displayArtistName =
					a.name.length > 30 ? a.name.substring(0, 30).trim() + '..' : a.name
				textContent += `<div style="font-weight: 800; color: #fff; font-size: ${nameFontSize}; text-align: center; text-shadow: 0 2px 5px rgba(0,0,0,0.9); line-height: 1.1; padding: 0 4px; width: 100%; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word;">${escapeHtml(displayArtistName)}</div>`
			}
			if (showCount) {
				textContent += `<div style="font-weight: 600; color: rgba(255,255,255,0.9); font-size: ${countFontSize}; text-align: center; text-shadow: 0 1px 4px rgba(0,0,0,0.9); margin-top: ${showName ? '4px' : '0'};">${a.count}</div>`
			}

			return `
              <div class="sp-chart-dot sp-treemap-node"\x20
                   style="position: absolute; left: ${node.x}%; top: ${node.y}%; width: ${node.w}%; height: ${node.h}%; padding: 2px; box-sizing: border-box;"
                   data-title="${safeName}" data-val="${tooltipData}">
                  <div class="sp-treemap-inner" style="width: 100%; height: 100%; border-radius: 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; position: relative; pointer-events: none; background-color: rgba(0,0,0,0.45);">
                      <div class="sp-treemap-bg" style="position: absolute; top: -2px; left: -2px; right: -2px; bottom: -2px; ${bgStyle} transform: scale(1.05); background-size: cover; background-position: center; z-index: 1; opacity: 0.75;"></div>
                      <div style="position: relative; z-index: 2; display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; height: 100%;">
                          ${textContent}
                      </div>
                  </div>
              </div>
          `
		})
		.join('')

	const artistMapSvg = `
          <div style="position: relative; width: 100%; height: 100%; border-radius: 8px; overflow: hidden;">
              ${treemapHtml}
          </div>
      `

	return artistMapSvg
}

function renderAlbumTreemap(
	sortedAlbums: Array<AlbumStat>,
	dominantColorHex: string,
	escapeHtml: EscapeHtml
) {
	const albumTreemapNodes = generateTreemap(sortedAlbums, 0, 0, 100, 100)

	const albumTreemapHtml = albumTreemapNodes
		.map((node) => {
			const a = node
			const safeName = escapeHtml(a.name)
			const safeArtist = escapeHtml(a.artist)
			const tooltipData = `${a.count} ${a.count === 1 ? 'track' : 'tracks'}`

			let bgStyle = `background-color: ${dominantColorHex};`
			if (a.cover) {
				bgStyle = `background-image: linear-gradient(rgba(0,0,0,0.55), rgba(0,0,0,0.95)), url('${a.cover}');`
			} else {
				bgStyle = `background-image: linear-gradient(rgba(0,0,0,0.6), rgba(0,0,0,0.85)); background-color: ${dominantColorHex};`
			}

			const showName = node.w >= 11 && node.h >= 11
			const showCount = node.w >= 6 && node.h >= 6

			const nameFontSize =
				node.w > 30 && node.h > 30
					? '16px'
					: node.w > 18 && node.h > 18
						? '12px'
						: '9px'
			const countFontSize =
				node.w > 30 && node.h > 30
					? '12px'
					: node.w > 18 && node.h > 18
						? '10px'
						: '8px'

			let textContent = ''
			if (showName) {
				const displayAlbumName =
					a.name.length > 30 ? a.name.substring(0, 30).trim() + '..' : a.name
				textContent += `<div style="font-weight: 800; color: #fff; font-size: ${nameFontSize}; text-align: center; text-shadow: 0 2px 5px rgba(0,0,0,0.9); line-height: 1.1; padding: 0 4px; width: 100%; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word;">${escapeHtml(displayAlbumName)}</div>`
			}
			if (showCount) {
				textContent += `<div style="font-weight: 600; color: rgba(255,255,255,0.9); font-size: ${countFontSize}; text-align: center; text-shadow: 0 1px 4px rgba(0,0,0,0.9); margin-top: ${showName ? '4px' : '0'};">${a.count}</div>`
			}

			return `
              <div class="sp-chart-dot sp-treemap-node"\x20
                   style="position: absolute; left: ${node.x}%; top: ${node.y}%; width: ${node.w}%; height: ${node.h}%; padding: 2px; box-sizing: border-box;"
                   data-title="${safeName}" data-val="${tooltipData}" data-artist="${safeArtist}">
                  <div class="sp-treemap-inner" style="width: 100%; height: 100%; border-radius: 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; position: relative; pointer-events: none; background-color: rgba(0,0,0,0.45);">
                      <div class="sp-treemap-bg" style="position: absolute; top: -2px; left: -2px; right: -2px; bottom: -2px; ${bgStyle} transform: scale(1.05); background-size: cover; background-position: center; z-index: 1; opacity: 0.75;"></div>
                      <div style="position: relative; z-index: 2; display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; height: 100%;">
                          ${textContent}
                      </div>
                  </div>
              </div>
          `
		})
		.join('')

	const albumMapSvg = `
          <div style="position: relative; width: 100%; height: 100%; border-radius: 8px; overflow: hidden;">
              ${albumTreemapHtml}
          </div>
      `

	return albumMapSvg
}

function renderQuickStats(
	{
		artistStats,
		albumStats,
		avgYear,
		explicitPct,
		avgTempoQuickStat,
	}: AnalysisStatistics,
	contextType: AnalysisContext
) {
	let statsData = [
		{ val: artistStats.size, label: 'Unique Artists' },
		{ val: albumStats.size, label: 'Unique Albums' },
		{
			val: avgYear,
			label: contextType === 'album' ? 'Release Year' : 'Avg Release Year',
		},
		{ val: `${explicitPct}%`, label: 'Explicit Tracks' },
		{ val: avgTempoQuickStat, label: 'Avg Tempo' },
	]

	if (contextType === 'album') {
		statsData = statsData.filter((s) => s.label !== 'Unique Albums')
		if (artistStats.size === 1) {
			statsData = statsData.filter((s) => s.label !== 'Unique Artists')
		}
	} else if (contextType === 'artist') {
		if (artistStats.size === 1) {
			statsData = statsData.filter((s) => s.label !== 'Unique Artists')
		}
	}

	const quickStatsHtml = `
          <style>
              .scrollable-content:has(> .quick-stats-container){overflow:hidden !important;}
              .qs-card{background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.06);border-radius:12px;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:1;min-height:0;}
              .qs-val{font-size:clamp(16px, 11cqh, 28px);font-weight:800;color:#fff;line-height:1.1;}
              .qs-lbl{font-size:clamp(9px, 4.5cqh, 11px);color:rgba(255,255,255,0.5);font-weight:700;text-transform:uppercase;letter-spacing:1px;line-height:1.2;text-align:center;padding:0 4px;margin-top:2px;}
          </style>
          <div class="quick-stats-container" style="display: flex; flex-direction: column; height: 100%; gap: clamp(4px, 2cqh, 12px); box-sizing: border-box; container-type: size; padding-bottom: 2px;">
              ${statsData
								.map(
									(s) => `
                  <div class="qs-card">
                      <span class="qs-val">${s.val}</span>
                      <span class="qs-lbl">${s.label}</span>
                  </div>
              `
								)
								.join('')}
          </div>
      `
	return quickStatsHtml
}

function renderAudioFeatures(
	{ featureCount, featureSums }: AnalysisStatistics,
	dominantColorHex: string,
	escapeHtml: EscapeHtml
) {
	let audioFeaturesHtml =
		'<div style="color:#888; text-align:center; padding-top:20px;">No audio features data</div>'
	if (featureCount > 0) {
		const featuresList = [
			{
				label: 'Energy',
				fullName: 'Energy',
				val: Math.round(featureSums.energy / featureCount),
				desc: 'Measure of intensity and activity. High energy tracks feel fast, loud, and noisy.',
			},
			{
				label: 'Dance',
				fullName: 'Danceability',
				val: Math.round(featureSums.danceability / featureCount),
				desc: 'How suitable the tracks are for dancing based on tempo, rhythm stability, and beat strength.',
			},
			{
				label: 'Valence',
				fullName: 'Valence',
				val: Math.round(featureSums.valence / featureCount),
				desc: 'Musical positiveness. High valence sounds more happy, cheerful, or euphoric.',
			},
			{
				label: 'Acoustic',
				fullName: 'Acousticness',
				val: Math.round(featureSums.acousticness / featureCount),
				desc: 'Confidence measure of whether the tracks are acoustic vs electronic.',
			},
			{
				label: 'Speech',
				fullName: 'Speechiness',
				val: Math.round(featureSums.speechiness / featureCount),
				desc: 'Presence of spoken words. Higher values indicate more talk-like tracks (e.g., rap, podcasts).',
			},
			{
				label: 'Instrum.',
				fullName: 'Instrumentalness',
				val: Math.round(featureSums.instrumentalness / featureCount),
				desc: 'Predicts whether tracks contain no vocals. Higher values mean less vocal content.',
			},
		]

		const radarPoints: Array<string> = []
		const radarLabels: Array<string> = []
		let radarWeb = ''
		let radarAxes = ''

		const cx = 50,
			cy = 50,
			r = 32
		const numPoints = 6

		for (let level = 1; level <= 5; level++) {
			const webPoints = []
			for (let i = 0; i < numPoints; i++) {
				const angle = (Math.PI * 2 * i) / numPoints - Math.PI / 2
				const levelR = r * (level / 5)
				webPoints.push(
					`${cx + levelR * Math.cos(angle)},${cy + levelR * Math.sin(angle)}`
				)
			}
			radarWeb += `<polygon points="${webPoints.join(' ')}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="0.4"/>`
		}

		featuresList.forEach((f, i) => {
			const angle = (Math.PI * 2 * i) / numPoints - Math.PI / 2

			const endX = cx + r * Math.cos(angle)
			const endY = cy + r * Math.sin(angle)
			radarAxes += `<line x1="${cx}" y1="${cy}" x2="${endX}" y2="${endY}" stroke="rgba(255,255,255,0.15)" stroke-width="0.6"/>`

			const valR = r * (f.val / 100)
			const pX = cx + valR * Math.cos(angle)
			const pY = cy + valR * Math.sin(angle)
			radarPoints.push(`${pX},${pY}`)

			const labelR = r + 12
			const lX = cx + labelR * Math.cos(angle)
			const lY = cy + labelR * Math.sin(angle)

			radarLabels.push(`
                <g class="sp-radar-label" style="cursor: help;" data-feature-name="${f.fullName}" data-feature-val="${f.val}%" data-feature-desc="${escapeHtml(f.desc)}">
                    <circle cx="${lX}" cy="${lY}" r="8" fill="transparent" />
                    <text x="${lX}" y="${lY - 2.5}" fill="rgba(255,255,255,0.6)" font-size="2.8" font-weight="600" text-anchor="middle" dominant-baseline="middle" font-family="'SpotifyMixUI', sans-serif" style="text-transform: uppercase; letter-spacing: 0.5px; pointer-events: none;">${f.label}</text>
                    <text x="${lX}" y="${lY + 2.5}" fill="#fff" font-size="3.8" font-weight="800" text-anchor="middle" dominant-baseline="middle" font-family="'SpotifyMixUI', sans-serif" style="pointer-events: none;">${f.val}%</text>
                </g>
            `)
		})

		const dataPolygon = `<polygon points="${radarPoints.join(' ')}" fill="${dominantColorHex}" fill-opacity="0.4" stroke="${dominantColorHex}" stroke-width="1" stroke-linejoin="round"/>`
		const dataCircles = radarPoints
			.map(
				(p) =>
					`<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="1.5" fill="#fff"/>`
			)
			.join('')

		const avgTempo = Math.round(featureSums.tempo / featureCount)
		const avgLivenessRaw = featureSums.liveness / featureCount
		const avgLiveness = Math.round(
			avgLivenessRaw <= 1 && avgLivenessRaw > 0
				? avgLivenessRaw * 100
				: avgLivenessRaw
		)

		const tempoDesc = escapeHtml(
			'The overall estimated tempo of a track in beats per minute (BPM). Indicates the speed or pace of the music.'
		)
		const livenessDesc = escapeHtml(
			'Detects the presence of an audience in the recording. Higher values represent a higher probability that the tracks were performed live.'
		)

		audioFeaturesHtml = `
          <div style="position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; padding: 5px; padding-bottom: 25px; box-sizing: border-box;">
            <svg viewBox="0 0 100 100" width="100%" height="100%" style="overflow: visible;">
                ${radarWeb}
                ${radarAxes}
                ${dataPolygon}
                ${dataCircles}
                ${radarLabels.join('')}
            </svg>
            <div style="position: absolute; bottom: 10px; left: 2px; right: 2px; display: flex; justify-content: space-between; pointer-events: none;">
              <div class="sp-radar-label" style="display: flex; flex-direction: column; align-items: flex-start; gap: 2px; pointer-events: auto; cursor: help;" data-feature-name="Tempo" data-feature-val="${avgTempo} BPM" data-feature-desc="${tempoDesc}">
                <span style="font-size: 10px; color: rgba(255,255,255,0.5); font-weight: 700; text-transform: uppercase; letter-spacing: 1px; pointer-events: none;">Tempo</span>
                <span style="font-size: 15px; font-weight: 800; color: #fff; font-family: 'SpotifyMixUI', sans-serif; pointer-events: none;">${avgTempo} BPM</span>
              </div>
              <div class="sp-radar-label" style="display: flex; flex-direction: column; align-items: flex-end; gap: 2px; pointer-events: auto; cursor: help;" data-feature-name="Liveness" data-feature-val="${avgLiveness}%" data-feature-desc="${livenessDesc}">
                <span style="font-size: 10px; color: rgba(255,255,255,0.5); font-weight: 700; text-transform: uppercase; letter-spacing: 1px; pointer-events: none;">Liveness</span>
                <span style="font-size: 15px; font-weight: 800; color: #fff; font-family: 'SpotifyMixUI', sans-serif; pointer-events: none;">${avgLiveness}%</span>
              </div>
            </div>
          </div>
        `
	}
	return audioFeaturesHtml
}

function renderVibeChart(
	vibePoints: AnalysisStatistics['vibePoints'],
	dominantColorHex: string,
	escapeHtml: EscapeHtml
) {
	const W_span = 78
	const H_span = 78
	const cols = 13
	const rows = 12

	const R_x = 3.9
	const H_hex = 6.5

	const cells: Array<{
		c: number
		r: number
		cx: number
		cy: number
		tracks: typeof vibePoints
	}> = []
	for (let c = 0; c < cols; c++) {
		const isOdd = c % 2 === 1
		const rowsInCol = isOdd ? rows - 1 : rows
		for (let r = 0; r < rowsInCol; r++) {
			const cx = 11 + R_x + c * 1.5 * R_x
			const cy = 11 + H_hex / 2 + (isOdd ? H_hex / 2 : 0) + r * H_hex
			cells.push({ c, r, cx, cy, tracks: [] })
		}
	}

	vibePoints.forEach((p) => {
		const screenX = 11 + (p.x / 100) * W_span
		const screenY = 89 - (p.y / 100) * H_span

		let minDist = Infinity
		let bestCell: (typeof cells)[number] | null = null

		for (const cell of cells) {
			const dx = cell.cx - screenX
			const dy = cell.cy - screenY
			const distSq = dx * dx + dy * dy
			if (distSq < minDist) {
				minDist = distSq
				bestCell = cell
			}
		}

		if (bestCell) bestCell.tracks.push(p)
	})

	let maxHexCount = 0
	cells.forEach((cell) => {
		if (cell.tracks.length > maxHexCount) maxHexCount = cell.tracks.length
	})

	const hexPath = (cx: number, cy: number) => {
		const sRx = R_x * 0.9
		const sHx = H_hex * 0.9
		return `M ${cx - sRx},${cy}\x20
                  L ${cx - sRx / 2},${cy - sHx / 2}\x20
                  L ${cx + sRx / 2},${cy - sHx / 2}\x20
                  L ${cx + sRx},${cy}\x20
                  L ${cx + sRx / 2},${cy + sHx / 2}\x20
                  L ${cx - sRx / 2},${cy + sHx / 2} Z`
	}

	let emptyHexesHtml = ''
	let filledHexesHtml = ''

	cells.forEach((cell) => {
		const pathD = hexPath(cell.cx, cell.cy)
		const count = cell.tracks.length

		if (count === 0) {
			emptyHexesHtml += `<path d="${pathD}" fill="rgba(255,255,255,0.03)" stroke="none" pointer-events="none" class="sp-chart-axis-anim" />`
		} else {
			const fillOpacity =
				maxHexCount > 1 ? 0.2 + 0.8 * (count / maxHexCount) : 0.8

			const top5 = cell.tracks
				.toSorted((a, b) => b.plays - a.plays || a.title.localeCompare(b.title))
				.slice(0, 5)

			const topTracksStr = top5
				.map(
					(t) =>
						`${escapeHtml(t.title)};;${escapeHtml(t.artist)};;${Math.round(t.x)};;${Math.round(t.y)}`
				)
				.join('||')
			const avgVal = Math.round(
				cell.tracks.reduce((sum, t) => sum + t.x, 0) / count
			)
			const avgEng = Math.round(
				cell.tracks.reduce((sum, t) => sum + t.y, 0) / count
			)

			filledHexesHtml += `<path d="${pathD}" fill="${dominantColorHex}" fill-opacity="${fillOpacity}" stroke="none" class="sp-hex-bin" style="cursor:crosshair; transform-origin: ${cell.cx}px ${cell.cy}px;" data-hex-count="${count}" data-hex-tracks="${topTracksStr}" data-hex-val="H: ${avgVal}% | E: ${avgEng}%" />`
		}
	})

	const vibeSvg = `
        <style>
          .sp-hex-bin { transition: stroke-width 0.2s, stroke 0.2s, filter 0.2s, transform 0.2s; }
          .sp-hex-bin:hover { stroke: #fff; stroke-width: 0.8px; filter: brightness(1.3); transform: scale(1.05); }
        </style>
        <svg viewBox="0 0 100 100" width="100%" height="100%" style="overflow: visible;">
          <rect x="10" y="10" width="80" height="80" fill="rgba(255,255,255,0.01)" stroke="rgba(255,255,255,0.15)" stroke-width="0.5" class="sp-chart-axis-anim"/>
          ${emptyHexesHtml}
          ${filledHexesHtml}
          <text x="50" y="3" fill="rgba(255,255,255,0.5)" font-size="4.2" font-weight="600" text-anchor="middle" class="sp-chart-axis-anim">High Energy</text>
          <text x="50" y="97" fill="rgba(255,255,255,0.5)" font-size="4.2" font-weight="600" text-anchor="middle" dominant-baseline="hanging" class="sp-chart-axis-anim">Low Energy</text>
          <text x="1.5" y="50" fill="rgba(255,255,255,0.5)" font-size="4.2" font-weight="600" text-anchor="middle" transform="rotate(-90 1.5,50)" class="sp-chart-axis-anim">Moody / Somber</text>
          <text x="98.5" y="50" fill="rgba(255,255,255,0.5)" font-size="4.2" font-weight="600" text-anchor="middle" transform="rotate(90 98.5,50)" class="sp-chart-axis-anim">Upbeat / Joyful</text>
        </svg>
      `
	return vibeSvg
}

function renderMoodRing(
	vibePoints: AnalysisStatistics['vibePoints'],
	escapeHtml: EscapeHtml
) {
	const moodCounts: Record<string, number> = {
		intense: 0,
		upbeat: 0,
		melancholic: 0,
		chill: 0,
	}
	const moodTracks: Record<
		string,
		Array<(typeof vibePoints)[number] & { match: number }>
	> = { intense: [], upbeat: [], melancholic: [], chill: [] }
	let totalMoods = 0

	vibePoints.forEach((p) => {
		const x = p.x / 100
		const y = p.y / 100

		const scores = {
			upbeat: x * y,
			intense: (1 - x) * y,
			chill: x * (1 - y),
			melancholic: (1 - x) * (1 - y),
		}

		totalMoods++

		Object.entries(scores).forEach(([mood, score]) => {
			moodCounts[mood] += score
			if (score >= 0.4) {
				moodTracks[mood].push({
					...p,
					match: Math.round(score * 100),
				})
			}
		})
	})

	const getPct = (val: number) =>
		totalMoods > 0 ? Math.round((val / totalMoods) * 100) : 0

	const moods = [
		{
			id: 'upbeat',
			label: 'Upbeat / Joyful',
			emoji: sunSvg,
			color: '#D4B856',
			pct: getPct(moodCounts.upbeat),
			tracks: moodTracks.upbeat,
			desc: 'High energy and positive. Happy, cheerful, and euphoric music that naturally lifts your spirits.',
		},
		{
			id: 'intense',
			label: 'Intense / Edgy',
			emoji: flameSvg,
			color: '#D16666',
			pct: getPct(moodCounts.intense),
			tracks: moodTracks.intense,
			desc: 'High energy and intense. Aggressive, driving, or highly active beats to fuel your adrenaline.',
		},
		{
			id: 'chill',
			label: 'Chill / Peaceful',
			emoji: moonSvg,
			color: '#60B080',
			pct: getPct(moodCounts.chill),
			tracks: moodTracks.chill,
			desc: 'Low energy and positive. Relaxing, soothing, and pleasant tunes perfect for unwinding completely.',
		},
		{
			id: 'melancholic',
			label: 'Sad / Moody',
			emoji: dropSvg,
			color: '#6090C0',
			pct: getPct(moodCounts.melancholic),
			tracks: moodTracks.melancholic,
			desc: 'Low energy and sad. Somber, emotional, or reflective songs for deep, quiet moments.',
		},
	]

	const dominantMood = moods.toSorted((a, b) => b.pct - a.pct)[0]

	let moodRingHtml = `<div style="display:flex; height:100%; align-items:center; justify-content:center; color:#888;">Not enough vibe data</div>`

	if (totalMoods > 0) {
		const radius = 38
		const circ = 2 * Math.PI * radius
		const strokeWidth = 8

		const activeMoods = moods.filter((m) => m.pct > 0)
		const numSegments = activeMoods.length

		const gapSize = numSegments > 1 ? 4 : 0
		const totalGapSpace = numSegments * gapSize
		const totalDrawSpace = Math.max(0, circ - totalGapSpace)

		let currentOffset = 0
		let svgPaths = ''

		activeMoods.forEach((mood) => {
			const drawLength = (mood.pct / 100) * totalDrawSpace

			svgPaths += `
                  <circle cx="50" cy="50" r="${radius}"\x20
                      fill="none" stroke="${mood.color}" stroke-width="${strokeWidth}"\x20
                      stroke-linecap="butt"
                      stroke-dasharray="${drawLength} ${circ}"\x20
                      stroke-dashoffset="${-currentOffset}"\x20
                      style="transform-origin: center; transform: rotate(-90deg); filter: drop-shadow(0px 0px 4px ${mood.color}80);"
                  />
              `
			currentOffset += drawLength + gapSize
		})

		const legendHtml = moods
			.map((mood) => {
				const parts = mood.label.split('/')
				const mainMood = parts[0].trim()
				const subMood = parts[1] ? parts[1].trim() : ''

				const topTracksStr = mood.tracks
					.toSorted((a, b) => b.match - a.match)
					.slice(0, 5)
					.map(
						(t) => `${escapeHtml(t.title)};;${escapeHtml(t.artist)};;${t.match}`
					)
					.join('||')

				return `
              <div class="sp-vibe-breakdown-item sp-mood-item" data-vibe-name="${escapeHtml(mainMood)}" data-vibe-pct="${mood.pct}%" data-vibe-desc="${escapeHtml(mood.desc)}" data-vibe-tracks="${topTracksStr}" style="flex: 1 1 160px; display: flex; align-items: center; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.05); padding: 12px 16px; border-radius: 12px; opacity: ${mood.pct > 0 ? 1 : 0.4}; transition: opacity 0.2s; box-sizing: border-box; cursor: help;">
                  <div style="color: ${mood.color}; display: flex; align-items: center; justify-content: center; filter: drop-shadow(0 0 6px ${mood.color}60); flex-shrink: 0; margin-right: 14px; width: 24px; height: 24px;">
                      ${mood.emoji}
                  </div>
                  <div style="display: flex; flex-direction: column; flex: 1; min-width: 0;">
                      <span style="color: #fff; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${mainMood}</span>
                      <span style="color: rgba(255,255,255,0.5); font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${subMood}</span>
                  </div>
                  <div style="color: ${mood.color}; font-size: 18px; font-weight: 800; line-height: 1; flex-shrink: 0; margin-left: 10px; text-shadow: 0 2px 4px rgba(0,0,0,0.3);">
                      ${mood.pct}%
                  </div>
              </div>
              `
			})
			.join('')

		moodRingHtml = `
              <div style="display: flex; flex-direction: column; width: 100%; height: 100%; align-items: center; justify-content: center; padding: 10px; box-sizing: border-box; overflow: hidden;">
                  <div style="position: relative; width: min(100%, 230px); aspect-ratio: 1; flex-shrink: 0; margin-bottom: 24px; margin-top: 4px;">
                      <svg viewBox="0 0 100 100" width="100%" height="100%" style="overflow: visible;">
                          <circle cx="50" cy="50" r="38" fill="none" stroke="rgba(255,255,255,0.05)" stroke-width="8" />
                          ${svgPaths}
                      </svg>
                      <div style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;">
                          <div style="color: ${dominantMood.color}; filter: drop-shadow(0 2px 8px rgba(0,0,0,0.5)); margin-bottom: 2px; transform: translateY(-2px); display: flex; justify-content: center; align-items: center; width: 48px; height: 48px;">
                              ${dominantMood.emoji}
                          </div>
                          <div style="font-size: 32px; font-weight: 800; color: #fff; text-shadow: 0 2px 4px rgba(0,0,0,0.5); line-height: 1.1;">${dominantMood.pct}%</div>
                          <div style="font-size: 11px; font-weight: 800; color: ${dominantMood.color}; text-transform: uppercase; letter-spacing: 1px; text-align: center; margin-top: 2px;">${dominantMood.label.split('/')[0].trim()}</div>
                      </div>
                  </div>
                  <div style="display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; width: 100%; max-width: 440px;">
                      ${legendHtml}
                  </div>
              </div>
          `
	}
	return moodRingHtml
}

function renderTimeline(
	{ timelinePoints, decadeStats }: AnalysisStatistics,
	genresByDecade: Partial<Record<number, GenreCounts>>,
	dominantColorHex: string,
	lighterDominantColorHex: string,
	escapeHtml: EscapeHtml
) {
	let erasHtml =
		'<div style="display:flex; height:100%; align-items:center; justify-content:center; color:#888;">Not enough era data</div>'
	let timelineBarSvg = erasHtml

	if (timelinePoints.length > 0) {
		const minTs = Math.min(...timelinePoints.map((p) => p.ts))
		const maxTs = Math.max(...timelinePoints.map((p) => p.ts))
		const minYear = new Date(minTs).getFullYear()
		const maxYear = new Date(maxTs).getFullYear()

		const yearCounts: Record<number, number> = {}
		timelinePoints.forEach((p) => {
			yearCounts[p.year] = (yearCounts[p.year] || 0) + 1
		})

		const maxCount = Math.max(...Object.values(yearCounts), 1)
		const rangeY = maxYear - minYear

		const startX = 14
		const chartW = 160
		const endX = startX + chartW

		const numBars = rangeY + 1
		const step = chartW / numBars
		const barWidth = rangeY === 0 ? 20 : Math.max(0.1, step * 0.85)

		let barsHtml = ''
		let hoverPillarsHtml = ''

		for (let y = minYear; y <= maxYear; y++) {
			const count = yearCounts[y] || 0
			const xCenter = startX + (y - minYear) * step + step / 2
			const pct = Math.round((count / timelinePoints.length) * 100)

			hoverPillarsHtml += `<rect x="${xCenter - step / 2}" y="10" width="${step}" height="80" fill="transparent" class="sp-chart-segment" style="cursor: crosshair;" data-title="${y}" data-artist="${count} ${count === 1 ? 'track' : 'tracks'} (${pct}%)" data-val=""/>`

			if (count > 0) {
				const h = (count / maxCount) * 80
				const yPos = 90 - h
				barsHtml += `<rect x="${xCenter - barWidth / 2}" y="${yPos}" width="${barWidth}" height="${h}" fill="${dominantColorHex}" rx="0.5" pointer-events="none"/>`
			}
		}

		const halfCount = Math.ceil(maxCount / 2)
		let gridLinesBar = ''
		for (let i = 1; i <= 3; i++) {
			const lineVal = 10 + i * 20
			gridLinesBar += `<line x1="${startX}" y1="${lineVal}" x2="${endX}" y2="${lineVal}" stroke="rgba(255,255,255,0.05)" stroke-width="0.3" class="sp-chart-axis-anim"/>`
		}

		let xAxisHtml = ''
		if (rangeY <= 10) {
			const minYearX = startX + step / 2
			xAxisHtml += `<text x="${minYearX}" y="95" fill="rgba(255,255,255,0.4)" font-size="3" text-anchor="middle" dominant-baseline="hanging" class="sp-chart-axis-anim">${minYear}</text>`
			if (rangeY > 0) {
				const maxYearX = startX + rangeY * step + step / 2
				xAxisHtml += `<text x="${maxYearX}" y="95" fill="rgba(255,255,255,0.4)" font-size="3" text-anchor="middle" dominant-baseline="hanging" class="sp-chart-axis-anim">${maxYear}</text>`
			}
		} else {
			const firstDecade = Math.ceil(minYear / 10) * 10

			if ((firstDecade - minYear) * step >= 8.5) {
				const minYearX = startX + step / 2
				xAxisHtml += `
                  <line x1="${minYearX}" y1="90" x2="${minYearX}" y2="92" stroke="rgba(255,255,255,0.2)" stroke-width="0.3"/>
                  <text x="${minYearX}" y="94" fill="rgba(255,255,255,0.4)" font-size="3" text-anchor="middle" dominant-baseline="hanging">${minYear}</text>
                `
			}

			let lastDecadePlotted = null
			for (let d = firstDecade; d <= maxYear; d += 10) {
				lastDecadePlotted = d
				const dCenter = startX + (d - minYear) * step + step / 2
				xAxisHtml += `
                  <line x1="${dCenter}" y1="90" x2="${dCenter}" y2="92" stroke="rgba(255,255,255,0.2)" stroke-width="0.3"/>
                  <text x="${dCenter}" y="94" fill="rgba(255,255,255,0.4)" font-size="3" text-anchor="middle" dominant-baseline="hanging">${d}</text>
                `
			}

			if (
				lastDecadePlotted !== null &&
				(maxYear - lastDecadePlotted) * step >= 8.5
			) {
				const maxYearX = startX + rangeY * step + step / 2
				xAxisHtml += `
                  <line x1="${maxYearX}" y1="90" x2="${maxYearX}" y2="92" stroke="rgba(255,255,255,0.2)" stroke-width="0.3"/>
                  <text x="${maxYearX}" y="94" fill="rgba(255,255,255,0.4)" font-size="3" text-anchor="middle" dominant-baseline="hanging">${maxYear}</text>
                `
			}
		}

		timelineBarSvg = `
          <svg viewBox="0 0 180 100" width="100%" height="100%" style="overflow: visible; preserveAspectRatio: none;">
            <rect x="${startX}" y="10" width="${chartW}" height="80" fill="rgba(255,255,255,0.02)" stroke="rgba(255,255,255,0.15)" stroke-width="0.5" class="sp-chart-axis-anim"/>
            ${gridLinesBar}
            ${xAxisHtml}
            <text x="${startX - 2}" y="10" fill="rgba(255,255,255,0.4)" font-size="3" text-anchor="end" dominant-baseline="middle" class="sp-chart-axis-anim">${maxCount}</text>
            <text x="${startX - 2}" y="50" fill="rgba(255,255,255,0.4)" font-size="3" text-anchor="end" dominant-baseline="middle" class="sp-chart-axis-anim">${halfCount}</text>
            <text x="${startX - 2}" y="90" fill="rgba(255,255,255,0.4)" font-size="3" text-anchor="end" dominant-baseline="middle" class="sp-chart-axis-anim">0</text>
            ${barsHtml}
            ${hoverPillarsHtml}
          </svg>
        `

		const decades = Object.keys(decadeStats)
			.map(Number)
			.toSorted((a, b) => a - b)
		if (decades.length > 0) {
			const totalEraTracks = decades.reduce(
				(sum, d) => sum + decadeStats[d].count,
				0
			)
			const maxEraTracks = Math.max(...decades.map((d) => decadeStats[d].count))

			let segmentsHtml = ''
			let cardsHtml = ''

			decades.forEach((d) => {
				const stat = decadeStats[d]
				const rawPct = (stat.count / totalEraTracks) * 100
				const pct = Math.round(rawPct)
				const displayPct = pct === 0 && stat.count > 0 ? '<1%' : `${pct}%`
				const trackWord = stat.count === 1 ? 'track' : 'tracks'

				const sortedArtists = Object.entries(stat.artists).toSorted(
					(a, b) => b[1] - a[1]
				)
				const topArtistsList =
					sortedArtists
						.slice(0, 3)
						.map((a) => a[0])
						.join(', ') || 'Unknown'
				const topGenres =
					Object.entries(genresByDecade[d] ?? {})
						.toSorted((a, b) => b[1] - a[1])
						.slice(0, 3)
						.map((g) => g[0])
						.join(', ') || 'Mixed'

				const baseOpacity = Math.max(0.25, stat.count / maxEraTracks).toFixed(2)

				segmentsHtml += `
                    <div class="sp-era-element"\x20
                        style="width: ${Math.max(rawPct, 0.5)}%; height: 100%; background-color: ${dominantColorHex}; opacity: ${baseOpacity}; transition: filter 0.2s, opacity 0.2s; cursor: crosshair; border-radius: 4px;"
                        data-era-decade="${d}"
                        data-era-pct="${escapeHtml(displayPct)}"
                        data-base-opacity="${baseOpacity}"
                        data-era-artists="${escapeHtml(topArtistsList)}"
                        data-era-genres="${escapeHtml(topGenres)}"
                        data-era-tracks="${stat.count}">
                    </div>
                `

				cardsHtml += `
                    <div class="sp-era-element"\x20
                        style="background: rgba(255,255,255,0.04); border-top: 4px solid ${dominantColorHex}; border-radius: 8px; padding: clamp(4px, 1.5vh, 18px) clamp(4px, 1vw, 14px); display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: crosshair; transition: background 0.2s, opacity 0.2s, filter 0.2s, box-shadow 0.2s; box-shadow: 0 4px 10px rgba(0,0,0,0.2); position: relative; container-type: size; overflow: hidden;"
                        data-era-decade="${d}"
                        data-era-pct="${escapeHtml(displayPct)}"
                        data-base-opacity="1"
                        data-era-artists="${escapeHtml(topArtistsList)}"
                        data-era-genres="${escapeHtml(topGenres)}"
                        data-era-tracks="${stat.count}">
                        <div style="position: absolute; top: clamp(4px, 8cqh, 10px); right: clamp(6px, 5cqw, 12px); font-weight: 800; color: ${lighterDominantColorHex}; font-size: clamp(9px, 18cqmin, 13px); opacity: 0.9; line-height: 1;">${escapeHtml(displayPct)}</div>
                        <div style="font-weight: 800; color: #fff; font-size: clamp(14px, 35cqmin, 22px); text-shadow: 0 2px 4px rgba(0,0,0,0.5); margin-bottom: 2px; line-height: 1.1;">${d}s</div>
                        <div style="font-weight: 600; color: rgba(255,255,255,0.5); font-size: clamp(9px, 18cqmin, 13px); margin-top: clamp(2px, 3cqh, 4px); text-align: center; line-height: 1.1;">${stat.count} ${trackWord}</div>
                    </div>
                `
			})

			let highlightsHtml = ''
			if (timelinePoints.length > 0) {
				const sortedByTime = timelinePoints.toSorted((a, b) => a.ts - b.ts)
				const oldestTrack = sortedByTime[0]
				const newestTrack = sortedByTime[sortedByTime.length - 1]
				const yearSpan = newestTrack.year - oldestTrack.year

				const spanText =
					yearSpan > 0
						? `Spans ${yearSpan} Years`
						: `Released ${oldestTrack.year}`

				highlightsHtml = `
                    <div class="sp-chart-axis-anim" style="padding-top: clamp(10px, 1.5vh, 16px); border-top: 1px solid rgba(255,255,255,0.06); display: flex; gap: 12px; width: 100%; min-width: 0; flex-shrink: 0; align-items: center;">
                        <div style="flex: 1 1 0; min-width: 0; overflow: hidden; background: rgba(255,255,255,0.02); border-radius: 8px; padding: clamp(6px, 1.5vh, 10px) 14px; display: flex; align-items: center; gap: 12px; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.04);">
                            <div style="width: 3px; height: 32px; background: ${dominantColorHex}; border-radius: 2px; opacity: 0.4; flex-shrink: 0;"></div>
                            <div style="flex: 1; min-width: 0; overflow: hidden;">
                                <div style="font-size: 10px; color: rgba(255,255,255,0.4); font-weight: 800; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">Earliest (${oldestTrack.year})</div>
                                <div style="font-size: 13px; font-weight: 700; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(oldestTrack.title)}">${escapeHtml(oldestTrack.title)}</div>
                                <div style="font-size: 11px; color: rgba(255,255,255,0.5); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(oldestTrack.artist)}">${escapeHtml(oldestTrack.artist)}</div>
                            </div>
                        </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                        <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; flex-shrink: 0;">
                            <div style="font-size: 10px; font-weight: 800; color: ${lighterDominantColorHex}; text-transform: uppercase; letter-spacing: 0.5px; text-align: center; background: rgba(255,255,255,0.05); padding: 4px 10px; border-radius: 12px; white-space: nowrap;">${spanText}</div>
                        </div>

                        <div style="flex: 1 1 0; min-width: 0; overflow: hidden; background: rgba(255,255,255,0.02); border-radius: 8px; padding: clamp(6px, 1.5vh, 10px) 14px; display: flex; align-items: center; gap: 12px; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.04);">
                            <div style="flex: 1; min-width: 0; overflow: hidden; text-align: right;">
                                <div style="font-size: 10px; color: rgba(255,255,255,0.4); font-weight: 800; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">Latest (${newestTrack.year})</div>
                                <div style="font-size: 13px; font-weight: 700; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(newestTrack.title)}">${escapeHtml(newestTrack.title)}</div>
                                <div style="font-size: 11px; color: rgba(255,255,255,0.5); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(newestTrack.artist)}">${escapeHtml(newestTrack.artist)}</div>
                            </div>
                            <div style="width: 3px; height: 32px; background: ${dominantColorHex}; border-radius: 2px; opacity: 1; flex-shrink: 0;"></div>
                        </div>
                    </div>
                `
			}

			erasHtml = `
                <div style="display: flex; flex-direction: column; width: 100%; height: 100%; min-width: 0; overflow: hidden; box-sizing: border-box; padding: 10px; gap: clamp(10px, 1.5vh, 20px);">
                    <div class="sp-chart-axis-anim" style="display: flex; gap: 4px; height: 28px; width: 100%; flex-shrink: 0;">
                        ${segmentsHtml}
                    </div>
                    <div class="sp-chart-axis-anim" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 110px), 1fr)); grid-auto-rows: minmax(0, 1fr); gap: clamp(8px, 1.5vh, 16px); flex: 1; min-height: 0;">
                        ${cardsHtml}
                    </div>
                    ${highlightsHtml}
                </div>
            `
		}
	}
	return { timelineBarSvg, erasHtml }
}

function renderKeys(
	{ camelotCounts, featureCount }: AnalysisStatistics,
	dominantColorHex: string
) {
	const CAMELOT_TO_KEY: Record<string, string> = {
		'1B': 'B',
		'2B': 'F♯/G♭',
		'3B': 'C♯/D♭',
		'4B': 'G♯/A♭',
		'5B': 'D♯/E♭',
		'6B': 'A♯/B♭',
		'7B': 'F',
		'8B': 'C',
		'9B': 'G',
		'10B': 'D',
		'11B': 'A',
		'12B': 'E',
		'1A': 'G♯/A♭m',
		'2A': 'D♯/E♭m',
		'3A': 'A♯/B♭m',
		'4A': 'Fm',
		'5A': 'Cm',
		'6A': 'Gm',
		'7A': 'Dm',
		'8A': 'Am',
		'9A': 'Em',
		'10A': 'Bm',
		'11A': 'F♯/G♭m',
		'12A': 'C♯/D♭m',
	}

	const maxKeyCount = Math.max(...Object.values(camelotCounts), 0)
	let keysHtml =
		'<div style="color:#888; text-align:center; padding-top:20px;">No key data</div>'
	if (maxKeyCount > 0) {
		let wheelHtml = ''
		const cx = 50,
			cy = 50,
			rOut = 45,
			rMid = 28,
			rIn = 11

		for (let i = 1; i <= 12; i++) {
			const startAngle = ((i * 30 - 105) * Math.PI) / 180
			const endAngle = ((i * 30 - 75) * Math.PI) / 180
			const textAngle = ((i * 30 - 90) * Math.PI) / 180

			const makeArc = (r1: number, r2: number) => {
				const x1 = cx + r1 * Math.cos(startAngle)
				const y1 = cy + r1 * Math.sin(startAngle)
				const x2 = cx + r1 * Math.cos(endAngle)
				const y2 = cy + r1 * Math.sin(endAngle)
				const x3 = cx + r2 * Math.cos(endAngle)
				const y3 = cy + r2 * Math.sin(endAngle)
				const x4 = cx + r2 * Math.cos(startAngle)
				const y4 = cy + r2 * Math.sin(startAngle)
				return `M ${x1} ${y1} A ${r1} ${r1} 0 0 1 ${x2} ${y2} L ${x3} ${y3} A ${r2} ${r2} 0 0 0 ${x4} ${y4} Z`
			}

			const countB = camelotCounts[`${i}B`] || 0
			const countA = camelotCounts[`${i}A`] || 0

			const opB = countB === 0 ? 0.03 : 0.2 + 0.8 * (countB / maxKeyCount)
			const opA = countA === 0 ? 0.03 : 0.2 + 0.8 * (countA / maxKeyCount)

			const pctB =
				featureCount > 0 ? Math.round((countB / featureCount) * 100) : 0
			const pctA =
				featureCount > 0 ? Math.round((countA / featureCount) * 100) : 0

			const standardB = CAMELOT_TO_KEY[`${i}B`]
			const standardA = CAMELOT_TO_KEY[`${i}A`]

			wheelHtml += `<path d="${makeArc(rOut, rMid)}" fill="${dominantColorHex}" fill-opacity="${opB}" stroke="rgba(255,255,255,0.1)" stroke-width="0.5" class="sp-chart-segment" data-title="${i}B - ${standardB}" data-artist="Major Scale" data-val="${countB} tracks (${pctB}%)"></path>`
			wheelHtml += `<path d="${makeArc(rMid, rIn)}" fill="${dominantColorHex}" fill-opacity="${opA}" stroke="rgba(255,255,255,0.1)" stroke-width="0.5" class="sp-chart-segment" data-title="${i}A - ${standardA}" data-artist="Minor Scale" data-val="${countA} tracks (${pctA}%)"></path>`

			const txB = cx + ((rOut + rMid) / 2) * Math.cos(textAngle)
			const tyB = cy + ((rOut + rMid) / 2) * Math.sin(textAngle)
			const txA = cx + ((rMid + rIn) / 2) * Math.cos(textAngle)
			const tyA = cy + ((rMid + rIn) / 2) * Math.sin(textAngle)

			const weightB = countB > 0 ? '800' : '500'
			const colB = countB > 0 ? '#fff' : 'rgba(255,255,255,0.3)'
			const weightA = countA > 0 ? '800' : '500'
			const colA = countA > 0 ? '#fff' : 'rgba(255,255,255,0.3)'

			wheelHtml += `<text x="${txB}" y="${tyB}" fill="${colB}" font-size="4" font-weight="${weightB}" text-anchor="middle" dominant-baseline="central" font-family="'SpotifyMixUI', sans-serif" pointer-events="none">${i}B</text>`
			wheelHtml += `<text x="${txA}" y="${tyA}" fill="${colA}" font-size="3.5" font-weight="${weightA}" text-anchor="middle" dominant-baseline="central" font-family="'SpotifyMixUI', sans-serif" pointer-events="none">${i}A</text>`
		}

		keysHtml = `
            <style>
              .sp-chart-segment { transition: fill-opacity 0.2s, stroke-width 0.2s; cursor: crosshair; stroke: transparent; stroke-width: 0; }
              .sp-chart-segment:hover { stroke-width: 0.4; stroke: #fff; }
            </style>
            <div style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; padding: 10px;">
              <svg viewBox="0 0 100 100" width="100%" height="100%" style="overflow: visible;">
                  ${wheelHtml}
              </svg>
            </div>
          `
	}
	return keysHtml
}

function renderTempo(
	tempoList: AnalysisStatistics['tempoList'],
	dominantColorHex: string
) {
	let tempoHtml =
		'<div style="color:#888; text-align:center; padding-top:20px;">No tempo data</div>'
	if (tempoList.length > 0) {
		const buckets = [
			{ label: '<80', min: 0, max: 80, count: 0 },
			{ label: '80-100', min: 80, max: 100, count: 0 },
			{ label: '100-120', min: 100, max: 120, count: 0 },
			{ label: '120-140', min: 120, max: 140, count: 0 },
			{ label: '140-160', min: 140, max: 160, count: 0 },
			{ label: '160+', min: 160, max: 999, count: 0 },
		]

		tempoList.forEach((t) => {
			for (const b of buckets) {
				if (t >= b.min && t < b.max) {
					b.count++
					break
				}
			}
		})

		const maxTempoCount = Math.max(...buckets.map((b) => b.count), 1)
		const totalTempo = tempoList.length

		const numBars = buckets.length
		const chartW = 100
		const chartH = 70
		const startY = 85
		const step = chartW / numBars
		const barWidth = step * 0.65

		let barsHtml = ''
		let labelsHtml = ''

		buckets.forEach((b, i) => {
			const h = (b.count / maxTempoCount) * chartH
			const x = i * step + (step - barWidth) / 2
			const y = startY - h
			const pct = Math.round((b.count / totalTempo) * 100)

			const op = b.count === 0 ? 0.05 : 0.3 + 0.7 * (b.count / maxTempoCount)

			barsHtml += `
                  <rect x="${i * step}" y="5" width="${step}" height="90" fill="transparent" class="sp-chart-segment" style="cursor: crosshair;" data-title="${b.label} BPM" data-artist="${b.count} tracks (${pct}%)" data-val=""/>
              `

			if (b.count > 0) {
				barsHtml += `
                      <rect x="${x}" y="${y}" width="${barWidth}" height="${h}" fill="${dominantColorHex}" fill-opacity="${op}" rx="1.5" pointer-events="none" class="sp-tempo-bar" style="transition: filter 0.2s;"/>
                      <text x="${x + barWidth / 2}" y="${y - 2}" fill="#fff" font-size="3.5" font-weight="800" text-anchor="middle" pointer-events="none">${b.count}</text>
                  `
			}

			labelsHtml += `
                  <text x="${x + barWidth / 2}" y="${startY + 6}" fill="rgba(255,255,255,0.5)" font-size="3.5" font-weight="700" text-anchor="middle" pointer-events="none">${b.label}</text>
              `
		})

		tempoHtml = `
            <style>
              .sp-chart-segment:hover ~ .sp-tempo-bar { filter: brightness(1.3); }
            </style>
            <div style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; padding: 10px;">
              <svg viewBox="0 0 100 100" width="100%" height="100%" style="overflow: visible;">
                  <line x1="0" y1="${startY}" x2="100" y2="${startY}" stroke="rgba(255,255,255,0.1)" stroke-width="0.5"/>
                  ${barsHtml}
                  ${labelsHtml}
              </svg>
            </div>
          `
	}
	return tempoHtml
}

function renderVibeSettings(
	{
		featureCount,
		featureSums,
		contextCounts,
		contextTracks,
		totalContextTracks,
	}: AnalysisStatistics,
	vibeDefinitions: ReadonlyArray<AnalysisVibeDefinition>,
	escapeHtml: EscapeHtml
) {
	let settingsHtml =
		'<div style="display:flex; height:100%; align-items:center; justify-content:center; color:#888;">No setting data</div>'

	let predictedTimeOfDay = 'Anytime'
	let predictedWeather = 'Any Weather'

	if (featureCount > 0) {
		const avgE = featureSums.energy / featureCount / 100
		const avgV = featureSums.valence / featureCount / 100
		const avgA = featureSums.acousticness / featureCount / 100
		const avgI = featureSums.instrumentalness / featureCount / 100
		const avgD = featureSums.danceability / featureCount / 100

		if (avgA > 0.4 && avgV > 0.4 && avgE < 0.6) {
			predictedTimeOfDay = 'Early Morning'
		} else if (avgE > 0.6 && avgD > 0.5) predictedTimeOfDay = 'Friday Night'
		else if (avgV > 0.5 && avgA > 0.3) predictedTimeOfDay = 'Golden Hour'
		else if (avgV < 0.4 && (avgA > 0.5 || avgI > 0.4)) {
			predictedTimeOfDay = 'Late Night'
		} else predictedTimeOfDay = 'Afternoon'

		if (avgV > 0.6 && avgE > 0.5) predictedWeather = 'Sunny & Clear'
		else if (avgV < 0.4 && avgA > 0.5 && avgE < 0.4) {
			predictedWeather = 'Heavy Rain'
		} else if (avgV < 0.5 && avgE < 0.5 && avgI > 0.4) {
			predictedWeather = 'Snow / Freezing'
		} else if (avgA > 0.4 && avgE < 0.6) predictedWeather = 'Overcast / Foggy'
		else predictedWeather = 'Breezy / Mild'
	}

	if (totalContextTracks > 0) {
		const contexts = vibeDefinitions
			.map((def) => ({
				...def,
				pct: Math.round(
					((contextCounts[def.id] ?? 0) / totalContextTracks) * 100
				),
			}))
			.toSorted((a, b) => b.pct - a.pct)

		const dominant = contexts[0]

		const breakdownHtml = contexts
			.filter((c) => c.pct > 0)
			.map((c) => {
				const topTracksStr = (contextTracks[c.id] ?? [])
					.toSorted((a, b) => b.score - a.score)
					.slice(0, 5)
					.map((t) => {
						const matchPct = Math.round(Math.min(1, t.score) * 100)
						return `${escapeHtml(t.title)};;${escapeHtml(t.artist)};;${matchPct}`
					})
					.join('||')

				return `
              <div class="sp-vibe-breakdown-item sp-setting-item" style="display: flex; align-items: center; gap: 12px; cursor: help;" data-vibe-name="${escapeHtml(c.label)}" data-vibe-pct="${c.pct}%" data-vibe-desc="${escapeHtml(c.desc)}" data-vibe-tracks="${topTracksStr}">
                  <div style="width: 24px; height: 24px; color: ${c.color}; flex-shrink: 0; filter: drop-shadow(0 0 4px ${c.color}40); display: flex; justify-content: center; align-items: center;">
                      ${c.icon}
                  </div>
                  <div style="flex: 1; display: flex; flex-direction: column; gap: 4px; min-width: 0;">
                      <div style="display: flex; justify-content: space-between; align-items: flex-end;">
                          <span style="color: #fff; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${c.label}</span>
                          <span style="color: ${c.color}; font-size: 12px; font-weight: 800;">${c.pct}%</span>
                      </div>
                      <div style="width: 100%; height: 6px; background: rgba(255,255,255,0.06); border-radius: 3px; overflow: hidden;">
                          <div style="width: ${c.pct}%; height: 100%; background: ${c.color}; border-radius: 3px;"></div>
                      </div>
                  </div>
              </div>
          `
			})
			.join('')

		settingsHtml = `
              <style>.sp-dominant-vibe-icon svg { width: 100% !important; height: 100% !important; }</style>
              <div style="display: flex; flex-wrap: wrap; width: 100%; height: 100%; box-sizing: border-box; gap: 16px; align-items: stretch; align-content: flex-start;">
                  <div style="flex: 1 1 140px; max-width: 220px; display: flex; flex-direction: column; gap: 12px;">
                      <div style="flex: 1; background: rgba(255,255,255,0.02); border-radius: 16px; border: 1px solid rgba(255,255,255,0.04); padding: 16px; display: flex; flex-direction: column; align-items: center; justify-content: center; position: relative; min-height: 140px;">
                          <div style="width: min(100%, 110px); aspect-ratio: 1; border-radius: 50%; background: radial-gradient(circle at center, ${dominant.color}40 0%, transparent 70%); display: flex; align-items: center; justify-content: center; position: relative; margin-bottom: 12px;">
                              <div class="sp-dominant-vibe-icon" style="width: 48px; height: 48px; color: ${dominant.color}; filter: drop-shadow(0 4px 12px ${dominant.color}80); display: flex; justify-content: center; align-items: center;">
                                  ${dominant.icon}
                              </div>
                              <svg style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; transform: rotate(-90deg); overflow: visible;" viewBox="0 0 100 100">
                                  <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,255,255,0.05)" stroke-width="4" />
                                  <circle cx="50" cy="50" r="46" fill="none" stroke="${dominant.color}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${(dominant.pct / 100) * 289} 289" style="filter: drop-shadow(0 0 6px ${dominant.color});" />
                              </svg>
                          </div>
                          <div style="font-size: 26px; font-weight: 800; color: #fff; text-shadow: 0 2px 4px rgba(0,0,0,0.5); line-height: 1;">${dominant.pct}%</div>
                          <div style="font-size: 11px; font-weight: 800; color: ${dominant.color}; text-transform: uppercase; letter-spacing: 1px; text-align: center; margin-top: 6px;">${dominant.label.split('/')[0].trim()}</div>
                          <div style="font-size: 9px; font-weight: 600; color: rgba(255,255,255,0.5); text-transform: uppercase; letter-spacing: 0.5px; text-align: center; margin-top: 4px;">Dominant Vibe</div>
                      </div>

                      <div style="display: flex; flex-direction: column; gap: 8px;">
                          <div style="display: flex; align-items: center; gap: 12px; background: rgba(255,255,255,0.02); padding: 12px 14px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.04);">
                              <div style="color: ${dominant.color}; width: 22px; height: 22px; display: flex; justify-content: center; align-items: center;">${timeIconSvg}</div>
                              <div style="display: flex; flex-direction: column; min-width: 0;">
                                  <span style="color: rgba(255,255,255,0.5); font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px;">Time</span>
                                  <span style="color: #fff; font-size: 12px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${predictedTimeOfDay}</span>
                              </div>
                          </div>
                          <div style="display: flex; align-items: center; gap: 12px; background: rgba(255,255,255,0.02); padding: 12px 14px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.04);">
                              <div style="color: ${dominant.color}; width: 22px; height: 22px; display: flex; justify-content: center; align-items: center;">${weatherIconSvg}</div>
                              <div style="display: flex; flex-direction: column; min-width: 0;">
                                  <span style="color: rgba(255,255,255,0.5); font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px;">Weather</span>
                                  <span style="color: #fff; font-size: 12px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${predictedWeather}</span>
                              </div>
                          </div>
                      </div>
                  </div>

                  <div style="flex: 2 1 200px; display: flex; flex-direction: column; background: rgba(255,255,255,0.02); border-radius: 16px; border: 1px solid rgba(255,255,255,0.04); height: 100%; min-height: 200px; overflow: hidden; box-sizing: border-box;">
                      <div style="padding: 14px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); flex-shrink: 0; background: rgba(0,0,0,0.1); display: flex; justify-content: space-between; align-items: center;">
                          <span style="font-size: 10px; font-weight: 800; color: rgba(255,255,255,0.5); text-transform: uppercase; letter-spacing: 1px;">Vibe Breakdown</span>
                          <button id="sp-analysis-open-vibe-filter" title="Open in Vibe Filter" class="sp-analysis-vibe-btn" style="background: rgba(255,255,255,0.01); border: 1px solid rgba(255,255,255,0.08); border-radius: 6px; color: rgba(255,255,255,0.7); cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 4px 6px;">
                              <div style="width: 16px; height: 16px; pointer-events: none;">${genreFilterIconSvg.replace('width="22px"', 'width="100%"').replace('height="21px"', 'height="100%"')}</div>
                          </button>
                      </div>
                      <div class="scrollable-content" style="flex: 1; padding: 16px; overflow-y: auto; display: flex; flex-direction: column; justify-content: flex-start; gap: 0;">
                          ${breakdownHtml}
                      </div>
                  </div>
              </div>
          `
	}
	return settingsHtml
}

export function renderAnalysisCharts(
	stats: AnalysisStatistics,
	artists: Array<ArtistStat>,
	albums: Array<AlbumStat>,
	context: AnalysisContext,
	genresByDecade: Partial<Record<number, GenreCounts>>,
	colors: { dominantColorHex: string; lighterDominantColorHex: string },
	vibeDefinitions: ReadonlyArray<AnalysisVibeDefinition>,
	escapeHtml: EscapeHtml
) {
	const { dominantColorHex, lighterDominantColorHex } = colors
	return {
		artistMapSvg: renderArtistTreemap(artists, dominantColorHex, escapeHtml),
		albumMapSvg: renderAlbumTreemap(albums, dominantColorHex, escapeHtml),
		quickStatsHtml: renderQuickStats(stats, context),
		audioFeaturesHtml: renderAudioFeatures(stats, dominantColorHex, escapeHtml),
		vibeSvg: renderVibeChart(stats.vibePoints, dominantColorHex, escapeHtml),
		moodRingHtml: renderMoodRing(stats.vibePoints, escapeHtml),
		...renderTimeline(
			stats,
			genresByDecade,
			dominantColorHex,
			lighterDominantColorHex,
			escapeHtml
		),
		keysHtml: renderKeys(stats, dominantColorHex),
		tempoHtml: renderTempo(stats.tempoList, dominantColorHex),
		settingsHtml: renderVibeSettings(stats, vibeDefinitions, escapeHtml),
	}
}
