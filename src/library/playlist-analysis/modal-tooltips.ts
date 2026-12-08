import type { AnalysisColors } from './modal-markup.ts'
import { firstNonempty } from './types.ts'
import type { EscapeHtml } from './types.ts'

export function bindAnalysisTooltips(
	shadowRoot: ShadowRoot,
	colors: AnalysisColors,
	escapeHtml: EscapeHtml,
	signal: AbortSignal
) {
	const { dominantColorHex, lighterDominantColorHex } = colors
	const tooltip = shadowRoot.querySelector<HTMLElement>('#sp-analysis-tooltip')

	if (!tooltip) return
	let lastHoveredTarget: HTMLElement | SVGElement | null = null
	let isTooltipVisible = false
	let cachedEraElements: NodeListOf<HTMLElement> | null = null
	const cachedTooltipDims = { w: 0, h: 0 }
	let cachedTargetRect: {
		top: number
		left: number
		width: number
		height: number
		bottom: number
	} = { top: 0, left: 0, width: 0, height: 0, bottom: 0 }
	let tooltipHideTimeout: ReturnType<typeof setTimeout> | null = null
	signal.addEventListener(
		'abort',
		() => {
			if (tooltipHideTimeout) {
				clearTimeout(tooltipHideTimeout)
				tooltipHideTimeout = null
			}
		},
		{ once: true }
	)

	const resetEraStyles = () => {
		cachedEraElements ??=
			shadowRoot.querySelectorAll<HTMLElement>('.sp-era-element')
		cachedEraElements.forEach((el) => {
			const isCard = !!el.style.borderTop
			if (!isCard) {
				const baseOpacity =
					firstNonempty(el.getAttribute('data-base-opacity')) ?? '1'
				el.style.opacity = baseOpacity
				el.style.filter = 'none'
			} else {
				el.style.background = 'rgba(255,255,255,0.04)'
				el.style.boxShadow = '0 4px 10px rgba(0,0,0,0.2)'
			}
		})
	}

	const forceHideTooltip = () => {
		if (tooltipHideTimeout) {
			clearTimeout(tooltipHideTimeout)
			tooltipHideTimeout = null
		}
		if (isTooltipVisible) {
			tooltip.style.display = 'none'
			isTooltipVisible = false
			if (lastHoveredTarget?.classList.contains('sp-era-element')) {
				resetEraStyles()
			}
			lastHoveredTarget = null
		}
	}

	shadowRoot.addEventListener(
		'mousemove',
		(e) => {
			if (!(e instanceof MouseEvent)) return
			const target = e.target
			if (!(target instanceof HTMLElement) && !(target instanceof SVGElement)) {
				return
			}
			let targetEl = target

			const isDot = targetEl.classList.contains('sp-chart-dot')
			const isSeg = targetEl.classList.contains('sp-chart-segment')
			let isEra = targetEl.classList.contains('sp-era-element')
			const isHex = targetEl.classList.contains('sp-hex-bin')
			let isVibeItem = targetEl.classList.contains('sp-vibe-breakdown-item')
			let isRadarLabel = targetEl.classList.contains('sp-radar-label')

			if (
				!isEra &&
				!isDot &&
				!isSeg &&
				!isHex &&
				!isVibeItem &&
				!isRadarLabel
			) {
				const eraEl = targetEl.closest<HTMLElement>('.sp-era-element')
				if (eraEl) {
					targetEl = eraEl
					isEra = true
				}
				const vibeEl = targetEl.closest<HTMLElement>('.sp-vibe-breakdown-item')
				if (vibeEl) {
					targetEl = vibeEl
					isVibeItem = true
				}
				const radarEl = targetEl.closest<HTMLElement>('.sp-radar-label')
				if (radarEl) {
					targetEl = radarEl
					isRadarLabel = true
				}
			}

			if (
				!isDot &&
				!isSeg &&
				!isEra &&
				!isHex &&
				!isVibeItem &&
				!isRadarLabel
			) {
				if (isTooltipVisible && !tooltipHideTimeout) {
					tooltipHideTimeout = setTimeout(forceHideTooltip, 150)
				}
				return
			}

			if (tooltipHideTimeout) {
				clearTimeout(tooltipHideTimeout)
				tooltipHideTimeout = null
			}

			if (targetEl !== lastHoveredTarget) {
				if (
					lastHoveredTarget &&
					lastHoveredTarget.classList.contains('sp-era-element') &&
					(!isEra ||
						targetEl.getAttribute('data-era-decade') !==
							lastHoveredTarget.getAttribute('data-era-decade'))
				) {
					resetEraStyles()
				}

				lastHoveredTarget = targetEl

				if (isEra) {
					const decade = targetEl.getAttribute('data-era-decade')
					const pct = targetEl.getAttribute('data-era-pct')
					const artists = targetEl.getAttribute('data-era-artists')
					const genres = targetEl.getAttribute('data-era-genres')
					const trackCount = targetEl.getAttribute('data-era-tracks')

					cachedEraElements ??=
						shadowRoot.querySelectorAll<HTMLElement>('.sp-era-element')
					cachedEraElements.forEach((el) => {
						const isCard = !!el.style.borderTop
						if (el.getAttribute('data-era-decade') !== decade) {
							if (!isCard) {
								el.style.opacity = '0.3'
								el.style.filter = 'grayscale(0.6)'
							} else {
								el.style.background = 'rgba(255,255,255,0.04)'
								el.style.boxShadow = '0 4px 10px rgba(0,0,0,0.2)'
							}
						} else {
							if (!isCard) {
								el.style.opacity = '1'
								el.style.filter = 'none'
							} else {
								el.style.background = 'rgba(255,255,255,0.04)'
								el.style.boxShadow = `0 4px 10px rgba(0,0,0,0.2), inset 0 0 0 1px ${dominantColorHex}`
							}
						}
					})

					tooltip.innerHTML = `
                    <div style="display: flex; flex-direction: column; gap: 12px; min-width: 240px; max-width: 320px; padding: 6px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 10px;">
                            <span style="font-weight: 800; font-size: 20px; color: #fff; letter-spacing: 0.5px;">${decade}s</span>
                            <span style="font-size: 12px; font-weight: 800; color: ${lighterDominantColorHex}; background: rgba(255,255,255,0.15); padding: 3px 10px; border-radius: 12px;">${escapeHtml(pct, '')}</span>
                        </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                        <div style="display: flex; flex-direction: column; gap: 6px;">
                            <span style="font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 1px;">Top Artists</span>
                            <span style="font-size: 14px; font-weight: 600; color: #fff; white-space: normal; line-height: 1.5; text-shadow: 0 1px 2px rgba(0,0,0,0.5);">${escapeHtml(artists, '')}</span>
                        </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                        <div style="display: flex; flex-direction: column; gap: 6px;">
                            <span style="font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 1px;">Top Genres</span>
                            <span style="font-size: 14px; font-weight: 600; color: #fff; white-space: normal; line-height: 1.5; text-shadow: 0 1px 2px rgba(0,0,0,0.5);">${escapeHtml(genres, '')}</span>
                        </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.05);">
                            <span style="font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 1px;">Total Tracks</span>
                            <span style="font-size: 15px; font-weight: 800; color: #fff;">${escapeHtml(trackCount, '')}</span>
                        </div>
                    </div>
                `
				} else if (isHex) {
					const count = targetEl.getAttribute('data-hex-count')
					const tracksStr = targetEl.getAttribute('data-hex-tracks') ?? ''
					const valEnergy = targetEl.getAttribute('data-hex-val')

					const trackHtml = tracksStr
						.split('||')
						.filter(Boolean)
						.map((t, idx) => {
							const [title, artist, val, eng] = t.split(';;')
							return `<div style="display:flex; justify-content: space-between; align-items: center; margin-bottom: 4px; background: rgba(255,255,255,0.05); padding: 6px 8px; border-radius: 6px; gap: 16px;">
                              <div style="display:flex; flex-direction:column; min-width: 0;">
                                <span style="font-size:12px; font-weight:700; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width: 170px;">${idx + 1}. ${escapeHtml(title, '')}</span>
                                <span style="font-size:10px; color:rgba(255,255,255,0.5); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width: 170px;">${escapeHtml(artist, '')}</span>
                              </div>
                              <span style="font-size:9px; font-weight:800; color:${lighterDominantColorHex}; background:rgba(255,255,255,0.1); padding: 3px 6px; border-radius: 4px; flex-shrink: 0; text-align: center; line-height: 1.2;">H: ${escapeHtml(val, '')}%<br>E: ${escapeHtml(eng, '')}%</span>
                            </div>`
						})
						.join('')

					tooltip.innerHTML = `
                    <div style="display: flex; flex-direction: column; gap: 10px; min-width: 220px; padding: 6px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 8px;">
                            <span style="font-weight: 800; font-size: 14px; color: #fff; text-transform: uppercase; letter-spacing: 0.5px;">${escapeHtml(count, '')} Track${count === '1' ? '' : 's'} Here</span>
                            <span style="font-size: 11px; font-weight: 800; color: ${lighterDominantColorHex}; background: rgba(255,255,255,0.1); padding: 3px 8px; border-radius: 8px; white-space: nowrap;">Avg ${escapeHtml(valEnergy, '')}</span>
                        </div>
                        <div style="display: flex; flex-direction: column;">
                            <span style="font-size: 10px; font-weight: 800; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px;">Top Tracks in Area</span>
                            ${trackHtml}
                        </div>
                    </div>
                `
				} else if (isVibeItem) {
					const vibeName = targetEl.getAttribute('data-vibe-name')
					const vibePct = targetEl.getAttribute('data-vibe-pct')
					const vibeDesc = targetEl.getAttribute('data-vibe-desc')
					const tracksStr = targetEl.getAttribute('data-vibe-tracks')

					let trackHtml =
						'<div style="color:rgba(255,255,255,0.5); font-size:11px; margin-top: 4px;">No strongly defining tracks for this vibe</div>'
					if (tracksStr) {
						trackHtml = tracksStr
							.split('||')
							.filter(Boolean)
							.map((t, idx) => {
								const [title, artist, match] = t.split(';;')
								return `<div style="display:flex; justify-content: space-between; align-items: center; margin-bottom: 4px; background: rgba(255,255,255,0.05); padding: 6px 8px; border-radius: 6px; gap: 16px;">
                                  <div style="display:flex; flex-direction:column; min-width: 0;">
                                    <span style="font-size:12px; font-weight:700; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width: 180px;">${idx + 1}. ${escapeHtml(title, '')}</span>
                                    <span style="font-size:10px; color:rgba(255,255,255,0.5); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width: 180px;">${escapeHtml(artist, '')}</span>
                                  </div>
                                  <span style="font-size:10px; font-weight:800; color:${lighterDominantColorHex}; background:rgba(255,255,255,0.1); padding: 3px 6px; border-radius: 4px; flex-shrink: 0;">${escapeHtml(match, '')}% Match</span>
                                </div>`
							})
							.join('')
					}

					tooltip.innerHTML = `
                    <div style="display: flex; flex-direction: column; gap: 10px; width: 300px; box-sizing: border-box; padding: 6px;">
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span style="font-weight: 800; font-size: 14px; color: #fff; text-transform: uppercase; letter-spacing: 0.5px;">${escapeHtml(vibeName, '')}</span>
                            <span style="font-size: 11px; font-weight: 800; color: ${lighterDominantColorHex}; background: rgba(255,255,255,0.1); padding: 3px 8px; border-radius: 8px;">${escapeHtml(vibePct, '')} of Playlist</span>
                        </div>
                        <div style="border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 10px;">
                            <div style="font-size: 11px; font-weight: 500; color: rgba(255,255,255,0.7); line-height: 16px; height: 32px; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">
                                ${escapeHtml(vibeDesc, '')}
                            </div>
                        </div>
                        <div style="display: flex; flex-direction: column;">
                            <span style="font-size: 10px; font-weight: 800; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px;">Strongest Matches</span>
                            ${trackHtml}
                        </div>
                    </div>
                `
				} else if (isRadarLabel) {
					const fName = targetEl.getAttribute('data-feature-name')
					const fVal = targetEl.getAttribute('data-feature-val')
					const fDesc = targetEl.getAttribute('data-feature-desc')
					tooltip.innerHTML = `
                    <div style="display: flex; flex-direction: column; gap: 8px; min-width: 180px; max-width: 240px; padding: 4px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 6px;">
                            <span style="font-weight: 800; font-size: 13px; color: #fff;">${escapeHtml(fName, '')}</span>
                            <span style="font-size: 12px; font-weight: 800; color: ${lighterDominantColorHex};">${escapeHtml(fVal, '')}</span>
                        </div>
                        <div style="font-size: 11px; font-weight: 600; color: rgba(255,255,255,0.6); white-space: normal; line-height: 1.4;">
                            ${escapeHtml(fDesc, '')}
                        </div>
                    </div>
                `
				} else {
					const valText = targetEl.getAttribute('data-val')
					const artistText = targetEl.getAttribute('data-artist')
					const titleText = targetEl.getAttribute('data-title')
					tooltip.innerHTML = `
                  <span style="color: #fff; font-weight: 700; font-size: 14px;">${escapeHtml(titleText, '')}</span>
                  ${artistText && artistText !== 'null' ? `<span style="color: rgba(255,255,255,0.7); font-size: 12px;">${escapeHtml(artistText, '')}</span>` : ''}
                  ${valText ? `<span style="color: ${lighterDominantColorHex}; margin-top: 4px; font-weight: 600;">${escapeHtml(valText, '')}</span>` : ''}
                `
				}

				tooltip.style.display = 'flex'
				isTooltipVisible = true

				cachedTooltipDims.w = tooltip.offsetWidth
				cachedTooltipDims.h = tooltip.offsetHeight

				const rect = targetEl.getBoundingClientRect()
				cachedTargetRect = {
					top: rect.top,
					left: rect.left,
					bottom: rect.bottom,
					width: rect.width,
					height: rect.height,
				}
			}

			let tX, tY
			const isTimelineSeg =
				isSeg && targetEl.closest<HTMLElement>('#timeline-chart-bar')

			if (isEra) {
				const isCard = !!targetEl.style.borderTop
				tX =
					cachedTargetRect.left +
					cachedTargetRect.width / 2 -
					cachedTooltipDims.w / 2

				if (isCard) {
					tY = cachedTargetRect.bottom + 10
					if (tY + cachedTooltipDims.h > window.innerHeight - 10) {
						tY = cachedTargetRect.top - cachedTooltipDims.h - 10
					}
				} else {
					const parentAxis = targetEl.closest<HTMLElement>(
						'.sp-chart-axis-anim'
					)
					const topRef = parentAxis
						? parentAxis.getBoundingClientRect().top
						: cachedTargetRect.top
					tY = topRef - cachedTooltipDims.h - 10

					if (tY < 10) {
						tY = cachedTargetRect.bottom + 10
					}
				}

				if (tX < 10) tX = 10
				if (tX + cachedTooltipDims.w > window.innerWidth - 10) {
					tX = window.innerWidth - cachedTooltipDims.w - 10
				}
			} else if (isTimelineSeg) {
				const svgContainer = targetEl.closest('svg')
				const svgRect = svgContainer
					? svgContainer.getBoundingClientRect()
					: cachedTargetRect

				tX =
					cachedTargetRect.left +
					cachedTargetRect.width / 2 -
					cachedTooltipDims.w / 2
				tY = svgRect.top - cachedTooltipDims.h - 10

				if (tY < 10) {
					tY = svgRect.bottom + 10
				}
				if (tX < 10) tX = 10
				if (tX + cachedTooltipDims.w > window.innerWidth - 10) {
					tX = window.innerWidth - cachedTooltipDims.w - 10
				}
			} else if (isRadarLabel) {
				tX =
					cachedTargetRect.left +
					cachedTargetRect.width / 2 -
					cachedTooltipDims.w / 2
				tY = cachedTargetRect.top - cachedTooltipDims.h - 15

				if (tY < 10) {
					tY = cachedTargetRect.bottom + 15
				}
				if (tX < 10) tX = 10
				if (tX + cachedTooltipDims.w > window.innerWidth - 10) {
					tX = window.innerWidth - cachedTooltipDims.w - 10
				}
			} else if (isSeg) {
				tX = e.clientX - cachedTooltipDims.w / 2
				tY = e.clientY - cachedTooltipDims.h - 15
			} else if (isVibeItem) {
				tX = e.clientX + 15
				tY = e.clientY - cachedTooltipDims.h / 2

				if (tX + cachedTooltipDims.w > window.innerWidth - 10) {
					tX = e.clientX - cachedTooltipDims.w - 15
				}
				if (tY + cachedTooltipDims.h > window.innerHeight - 10) {
					tY = window.innerHeight - cachedTooltipDims.h - 10
				}
				if (tY < 10) tY = 10
			} else {
				tX =
					cachedTargetRect.left +
					cachedTargetRect.width / 2 -
					cachedTooltipDims.w / 2
				tY = cachedTargetRect.top - cachedTooltipDims.h - 15
			}

			if (!isEra && !isTimelineSeg && !isRadarLabel) {
				if (tX < 10) tX = 10
				if (tX + cachedTooltipDims.w > window.innerWidth - 10) {
					tX = window.innerWidth - cachedTooltipDims.w - 10
				}
				if (tY < 10) {
					tY = isSeg ? e.clientY + 20 : cachedTargetRect.bottom + 15
				}
			}

			tooltip.style.transform = `translate3d(${Math.round(tX)}px, ${Math.round(tY)}px, 0)`
		},
		{ signal }
	)

	shadowRoot.addEventListener('mouseleave', forceHideTooltip, { signal })
	shadowRoot.addEventListener('scroll', forceHideTooltip, {
		signal,
		capture: true,
	})
}
