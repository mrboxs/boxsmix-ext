import { readTracklistFiber } from '../../spotify/tracklist-host.ts'
import { resetExtraColumnCell } from './columns.ts'
import type { createColumnSettings } from './columns.ts'
import type { ExtraColumnsDependencies } from './dependencies.ts'
import { syncExtraColHeaderHoverLock } from './header.ts'
import { viewSortDotsSvg } from './icons.ts'
import {
	EXTRA_COLUMN_TYPES,
	isColumnContext,
	isColumnType,
} from './settings.ts'
import type {
	ActiveColumn,
	ColumnContext,
	createExtraColumnsSettings,
} from './settings.ts'

type TracklistLayout = {
	context: ColumnContext
	layoutSig: string
	colKeys: Array<string>
	gap: number
	hasIndex: boolean
	resizableCols: Array<{ el: HTMLElement; minW: number }>
	minWidths: Array<number>
	defaultFrs: Array<number>
	hiddenColIds: Set<string>
}

type GridResizeObservation = {
	headerRow: HTMLElement
	context: ColumnContext
	lastWidth: number
	timer?: ReturnType<typeof setTimeout>
	ro?: ResizeObserver
}

type TracklistDependencies = Pick<
	ExtraColumnsDependencies,
	| 'getCurrentUri'
	| 'getCurrentPlaylistName'
	| 'getPathname'
	| 'isPlaylist'
	| 'isAlbum'
	| 'isArtist'
	| 'isLikedSongs'
	| 'isLocalFiles'
	| 'hasLikeButtonOnRows'
	| 'escapeHtml'
> &
	Pick<
		ReturnType<typeof createColumnSettings>,
		'getActiveExtraColumns' | 'getExtraColumnSizing'
	> & {
		settings: ReturnType<typeof createExtraColumnsSettings>['settings']
		saveWidths: () => void
		loadAdditionalColumnData: (
			tracklist: HTMLElement,
			isCurrent: () => boolean
		) => Promise<void>
		showColumnSelector: (
			event: MouseEvent,
			context: ColumnContext,
			id: string
		) => void
		handleExtraColumnHeaderSortClick: (slot: string) => Promise<void>
		cancelPlaylistViewSort: (uri: string) => boolean
		getPlaylistViewSortJob: (
			uri: string
		) => { slot: string; spinnerVisible: boolean } | undefined
		syncPlaylistViewSortHeaders: (root?: ParentNode) => void
		syncOpenExtraColumnsUi: () => void
	}

const excludedPlaylistNames = new Set([
	'New Music Friday',
	'Discover Weekly',
	'Release Radar',
])

export { isTracklistGrid }

function isTracklistGrid(el: Element | null): el is HTMLElement {
	if (!el || el.nodeType !== Node.ELEMENT_NODE) return false
	if (
		el.classList.contains('main-trackList-trackList') ||
		el.classList.contains('main-trackList-indexable')
	) {
		return true
	}
	return Boolean(
		el.querySelector(
			'.main-trackList-trackListHeaderRow, .main-trackList-trackListRow, [role="columnheader"]'
		)
	)
}

export function createExtraColumnTracklists({
	getCurrentUri,
	getCurrentPlaylistName,
	getPathname,
	isPlaylist,
	isAlbum,
	isArtist,
	isLikedSongs,
	isLocalFiles,
	hasLikeButtonOnRows,
	settings,
	saveWidths,
	getActiveExtraColumns,
	getExtraColumnSizing,
	loadAdditionalColumnData,
	showColumnSelector,
	handleExtraColumnHeaderSortClick,
	cancelPlaylistViewSort,
	getPlaylistViewSortJob,
	syncPlaylistViewSortHeaders,
	syncOpenExtraColumnsUi,
}: TracklistDependencies) {
	let version = 0
	let widthSaveTimer: ReturnType<typeof setTimeout> | undefined
	let isUpdatingTracklist = false
	let isUpdatingAlbumTracklist = false
	let isUpdatingArtistTracklist = false
	const grids = new Set<HTMLElement>()
	const layouts = new WeakMap<
		HTMLElement,
		{
			key: string
			headerRow: HTMLElement
			headers: Array<HTMLElement>
			layout: TracklistLayout
		}
	>()
	const resizeObservers = new Map<HTMLElement, GridResizeObservation>()
	const resizeBindings = new Map<
		HTMLElement,
		{ tracklist: HTMLElement; events: AbortController }
	>()

	function loadMetadata(tracklist: HTMLElement) {
		const started = version
		const uri = getCurrentUri()
		const path = getPathname()
		void loadAdditionalColumnData(
			tracklist,
			() =>
				started === version &&
				tracklist.isConnected &&
				getCurrentUri() === uri &&
				getPathname() === path
		).catch((error: unknown) =>
			console.warn('[BoxsMix] Could not load Extra Columns:', error)
		)
	}

	function pruneDisconnectedGrids() {
		for (const grid of grids) {
			if (!grid.isConnected) clearTracklistExtraColumns(grid)
		}
		for (const [header, binding] of resizeBindings) {
			if (header.isConnected) continue
			binding.events.abort()
			resizeBindings.delete(header)
		}
	}

	function clear() {
		version++
		for (const grid of grids) clearTracklistExtraColumns(grid)
	}

	function cancelWidthSave() {
		clearTimeout(widthSaveTimer)
		widthSaveTimer = undefined
	}

	function flushWidths() {
		if (!widthSaveTimer) return
		cancelWidthSave()
		saveWidths()
	}
	function updateTracklist() {
		const currentUri = getCurrentUri()
		const isSearch = getPathname()?.startsWith('/search')
		const isValidPlaylistPage =
			currentUri &&
			(isPlaylist(currentUri) ||
				isLikedSongs(currentUri) ||
				isLocalFiles(currentUri))

		if (!isValidPlaylistPage && !isSearch) return
		if (isUpdatingTracklist) return
		isUpdatingTracklist = true

		try {
			const activeCols = getActiveExtraColumns('playlist')
			const tracklists = Array.from(
				document.querySelectorAll<HTMLElement>(
					'.main-trackList-indexable, main [role="grid"]:not([aria-colcount="1"])'
				)
			).filter(
				(t) =>
					isTracklistGrid(t) &&
					!t.closest<HTMLElement>('[data-testid="recommended-track"]')
			)
			let primaryTracklist: HTMLElement | null = null

			for (const tracklist_ of tracklists) {
				if (activeCols.length === 0) {
					clearTracklistExtraColumns(tracklist_)
					continue
				}
				if (
					tracklist_.querySelectorAll<HTMLElement>('[role="row"]').length <= 1
				) {
					continue
				}
				if (updateTracklistStructure(tracklist_)) {
					primaryTracklist ??= tracklist_
					loadMetadata(tracklist_)
				}
			}

			const recommendationContainer = document.querySelector<HTMLElement>(
				'[data-testid="recommended-track"]'
			)
			if (recommendationContainer) {
				const recTracklist = recommendationContainer.querySelector<HTMLElement>(
					'.main-trackList-trackList, [role="grid"]'
				)
				if (recTracklist && isTracklistGrid(recTracklist)) {
					if (activeCols.length === 0) {
						clearTracklistExtraColumns(recTracklist)
					} else if (
						updateRecommendationTracklistStructure(
							recTracklist,
							primaryTracklist
						)
					) {
						loadMetadata(recTracklist)
					}
				}
			}
		} finally {
			isUpdatingTracklist = false
		}
	}

	function getNativeColumnType(el: HTMLElement) {
		if (el.dataset.spArtistPlays === 'true') return 'PLAYS'
		let curr = readTracklistFiber(el)
		if (curr) {
			for (let d = 0; curr && d < 6; d++, curr = curr.return) {
				const ct =
					curr.memoizedProps?.columnType ?? curr.pendingProps?.columnType
				if (typeof ct === 'string' && ct) return ct
			}
		}
		if (el.classList.contains('main-trackList-rowSectionIndex')) return 'INDEX'
		if (el.classList.contains('main-trackList-rowSectionStart')) {
			return 'TITLE_AND_ARTIST'
		}
		if (el.classList.contains('main-trackList-rowSectionEnd')) return 'DURATION'
		const txt = (el.textContent || '').trim().toUpperCase().replace(/\s+/g, '_')
		if (/DATE_ADDED|^ADDED$/.test(txt)) return 'ADDED_AT'
		return txt || 'VAR'
	}

	function getNativeColumnSizing(
		nativeType: string | null,
		context: ColumnContext,
		endMinW: number
	) {
		if (nativeType === 'INDEX') return { minW: 16, weight: 0 }
		if (nativeType === 'TITLE_AND_ARTIST') {
			return {
				minW: 150,
				weight: context === 'album' || context === 'artist' ? 5.5 : 4.2,
			}
		}
		if (nativeType === 'DURATION' || nativeType === 'ADD') {
			return { minW: endMinW, weight: 1.2 }
		}
		if (nativeType === 'ALBUM') return { minW: 100, weight: 2.3 }
		if (nativeType === 'ADDED_AT') return { minW: 96, weight: 1.7 }
		if (nativeType === 'PLAYS') return { minW: 120, weight: 1.8 }
		if (nativeType === 'WAVEFORM') return { minW: 140, weight: 2.8 }
		if (nativeType === 'BPM' || nativeType === 'KEY') {
			return { minW: 64, weight: 0.95 }
		}
		if (nativeType === 'RELEASE_DATE') return { minW: 92, weight: 1.4 }
		return {
			minW: 84,
			weight: context === 'album' || context === 'artist' ? 1.8 : 1.6,
		}
	}

	function findDateAddedHeader(nativeHeaders: Array<HTMLElement>) {
		for (const el of nativeHeaders) {
			if (getNativeColumnType(el) === 'ADDED_AT') return el
		}
		const tagged = nativeHeaders.find((el) => el.dataset.spDateAdded === 'true')
		if (tagged) return tagged
		const byText = nativeHeaders.find((el) =>
			/date\s*added|\badded\b/i.test((el.textContent || '').trim())
		)
		if (byText) return byText
		const varHeaders = nativeHeaders.filter((el) =>
			el.classList.contains('main-trackList-rowSectionVariable')
		)
		return varHeaders.length >= 2 ? varHeaders[varHeaders.length - 1] : null
	}

	function isColElVisible(el: HTMLElement) {
		return !!(
			el.style.display !== 'none' &&
			el.getAttribute('data-hidden') !== 'true' &&
			el.getAttribute('data-sp-overflow-hidden') !== 'true'
		)
	}

	function getHeaderColumnElements(headerRow: HTMLElement) {
		return Array.from(
			headerRow.children as HTMLCollectionOf<HTMLElement>
		).filter(
			(el) =>
				el.getAttribute('role') === 'columnheader' ||
				el.classList.contains('main-trackList-rowSectionVariable') ||
				el.classList.contains('sp-extra-col-header') ||
				el.classList.contains('djInfoList') ||
				el.classList.contains('starRatings')
		)
	}

	function createExtraColumnResizer() {
		const sep = document.createElement('div')
		sep.setAttribute('role', 'separator')
		sep.setAttribute('aria-orientation', 'horizontal')
		sep.setAttribute('aria-label', 'Resize columns')
		sep.setAttribute('tabindex', '0')
		sep.setAttribute('draggable', 'false')
		sep.setAttribute('data-skip-in-keyboard-nav', 'true')
		sep.className = 'main-trackList-rowSeperator sp-col-resizer'
		return sep
	}

	function getSavedOrSeededFrs(
		layoutSig: string,
		colKeys: Array<string>,
		defaultFrs: Array<number>
	) {
		const saved = settings.widths.layouts[layoutSig]
		if (
			Array.isArray(saved) &&
			saved.length === defaultFrs.length &&
			saved.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
		) {
			const total = saved.reduce((a, b) => a + b, 0) || 100
			return saved.map((v) => Number(((v / total) * 100).toFixed(4)))
		}
		const colPrefs = settings.widths.cols
		if (
			colKeys.some(
				(k) =>
					typeof colPrefs[k] === 'number' &&
					Number.isFinite(colPrefs[k]) &&
					colPrefs[k] > 0
			)
		) {
			const seeded = colKeys.map((k, i) => {
				const savedCol = colPrefs[k]
				return typeof savedCol === 'number' &&
					Number.isFinite(savedCol) &&
					savedCol > 0
					? savedCol
					: defaultFrs[i]
			})
			const total = seeded.reduce((a, b) => a + b, 0) || 100
			return seeded.map((v) => Number(((v / total) * 100).toFixed(4)))
		}
		return defaultFrs
	}

	function syncTracklistRowOverflowAndAria(
		tracklist_: HTMLElement,
		headerRow: HTMLElement,
		layout: TracklistLayout
	) {
		const hiddenColIds = layout.hiddenColIds
		const totalVisibleCols =
			(layout.resizableCols.length || 0) + (layout.hasIndex ? 1 : 0)
		tracklist_
			.querySelectorAll<HTMLElement>('[data-sp-col-cell], [data-sp-skel-col]')
			.forEach((el) => {
				const id = el.dataset.spColCell ?? el.dataset.spSkelCol ?? ''
				if (hiddenColIds.has(id)) {
					el.setAttribute('data-sp-overflow-hidden', 'true')
				} else el.removeAttribute('data-sp-overflow-hidden')
			})
		if (totalVisibleCols <= 0) return
		const rows = Array.from(
			tracklist_.querySelectorAll<HTMLElement>(
				'.main-trackList-trackListRow, [role="row"]:not([aria-rowindex="1"])'
			) as ArrayLike<HTMLElement>
		).filter(
			(r) =>
				r !== headerRow &&
				!r.querySelector<HTMLElement>('[role="columnheader"]')
		)
		for (const row of rows) {
			const cellContainer =
				row.children.length === 1 &&
				row.firstElementChild?.querySelector<HTMLElement>('[role="gridcell"]')
					? row.firstElementChild
					: row
			const endCell = cellContainer.querySelector<HTMLElement>(
				'.main-trackList-rowSectionEnd'
			)
			if (!endCell) continue
			const visibleExtra = Array.from(
				cellContainer.querySelectorAll(
					':scope > .sp-extra-col-cell'
				) as ArrayLike<HTMLElement>
			).filter((el) => el.getAttribute('data-sp-overflow-hidden') !== 'true')
			const startExtraIdx = Math.max(1, totalVisibleCols - visibleExtra.length)
			visibleExtra.forEach((el, i) => {
				const ci = (startExtraIdx + i).toString()
				if (el.getAttribute('aria-colindex') !== ci) {
					el.setAttribute('aria-colindex', ci)
				}
			})
			if (
				endCell.getAttribute('aria-colindex') !== totalVisibleCols.toString()
			) {
				endCell.setAttribute('aria-colindex', totalVisibleCols.toString())
			}
		}
	}

	function mirrorGridLayoutToRec(sourceTracklist: HTMLElement) {
		const layout = layouts.get(sourceTracklist)?.layout
		if (!layout) return
		const recTracklist = document.querySelector<HTMLElement>(
			'[data-testid="recommended-track"] .main-trackList-trackList, [data-testid="recommended-track"] [role="grid"]'
		)
		if (!recTracklist || !isTracklistGrid(recTracklist)) return

		const firstRecRow = recTracklist.querySelector<HTMLElement>(
			'.main-trackList-trackListRow, [role="row"]'
		)
		const recCellContainer = firstRecRow
			? firstRecRow.children.length === 1 &&
				firstRecRow.firstElementChild?.querySelector<HTMLElement>(
					'[role="gridcell"]'
				)
				? firstRecRow.firstElementChild
				: firstRecRow
			: null

		recTracklist
			.querySelectorAll<HTMLElement>('[data-sp-col-cell], [data-sp-skel-col]')
			.forEach((el) => {
				const id = el.dataset.spColCell ?? el.dataset.spSkelCol ?? ''
				if (layout.hiddenColIds.has(id)) {
					el.setAttribute('data-sp-overflow-hidden', 'true')
				} else el.removeAttribute('data-sp-overflow-hidden')
			})

		const primaryTracks =
			layout.resizableCols.length + (layout.hasIndex ? 1 : 0)
		const recVisibleCells = recCellContainer
			? Array.from(
					recCellContainer.children as HTMLCollectionOf<HTMLElement>
				).filter(isColElVisible).length
			: 0
		const recTracks = recVisibleCells > 0 ? recVisibleCells + 1 : 0

		if (recTracks > 0 && recTracks === primaryTracks) {
			const tpl = sourceTracklist.style.getPropertyValue('--sp-grid-template')
			const gap = sourceTracklist.style.getPropertyValue('--sp-grid-gap')
			if (!tpl) return
			recTracklist.style.setProperty('--sp-grid-template', tpl)
			if (gap) recTracklist.style.setProperty('--sp-grid-gap', gap)
			for (let i = 0; i < layout.resizableCols.length; i++) {
				const v = sourceTracklist.style.getPropertyValue(`--sp-col-${i}`)
				if (v) recTracklist.style.setProperty(`--sp-col-${i}`, v)
			}
			for (let i = layout.resizableCols.length; i < 24; i++) {
				recTracklist.style.removeProperty(`--sp-col-${i}`)
			}
			recTracklist.setAttribute('data-sp-grid', 'rec')
			grids.add(recTracklist)
			recTracklist.setAttribute('aria-colcount', primaryTracks.toString())
		} else if (recTracks > 0) {
			applyStandaloneRecGridLayout(
				recTracklist,
				recVisibleCells,
				layout.hiddenColIds
			)
		}
	}

	function applyStandaloneRecGridLayout(
		recTracklist: HTMLElement,
		visibleCellCount: number,
		hiddenColIds: Set<string> | null = null
	) {
		const activeCols = getActiveExtraColumns('playlist').filter(
			(c) => !hiddenColIds?.has(c.id)
		)
		const totalTracks = visibleCellCount + 1
		const nativeMiddleCount = Math.max(
			0,
			visibleCellCount - 2 - activeCols.length
		)
		const endMinW = 120
		const cols = [
			{ minW: 150, weight: 4.2, key: 'playlist:native:TITLE_AND_ARTIST' },
			...Array.from({ length: nativeMiddleCount }, (_, i) => ({
				minW: 96,
				weight: i === 0 ? 2.3 : 1.7,
				key: i === 0 ? 'playlist:native:ALBUM' : 'playlist:native:ADDED_AT',
			})),
			...activeCols.map((c) => ({
				minW: c.minW,
				weight: c.weight,
				key: `playlist:extra:${c.type}${c.fmtBucket ? `:${c.fmtBucket}` : ''}`,
			})),
			{ minW: endMinW, weight: 1.2, key: 'playlist:native:DURATION' },
		]
		const totalWeight = cols.reduce((s, c) => s + c.weight, 0) || 1
		const defaultFrs = cols.map((c) =>
			Number(((c.weight / totalWeight) * 100).toFixed(4))
		)
		const activeFrs = getSavedOrSeededFrs(
			`rec|n:${nativeMiddleCount}|e:${activeCols.map((c) => `${c.type}${c.fmtBucket ? `:${c.fmtBucket}` : ''}`).join(',')}`,
			cols.map((c) => c.key),
			defaultFrs
		)
		const containerW = recTracklist.clientWidth || 0
		let gap = 16
		if (containerW > 200) {
			const sumMin = 16 + cols.reduce((s, c) => s + c.minW, 0) + 32
			if (sumMin + cols.length * 16 > containerW) {
				gap = sumMin + cols.length * 12 <= containerW ? 12 : 8
			}
		}
		let template = '[index] var(--index-column-width, 16px) '
		for (let i = 0; i < cols.length; i++) {
			const name =
				i === 0 ? '[first]' : i === cols.length - 1 ? '[last]' : `[var${i}]`
			template += `${name} minmax(${cols[i].minW}px, var(--sp-col-${i}, ${defaultFrs[i]}fr)) `
			recTracklist.style.setProperty(`--sp-col-${i}`, `${activeFrs[i]}fr`)
		}
		for (let i = cols.length; i < 24; i++) {
			recTracklist.style.removeProperty(`--sp-col-${i}`)
		}
		recTracklist.style.setProperty('--sp-grid-template', template.trim())
		recTracklist.style.setProperty('--sp-grid-gap', `${gap}px`)
		recTracklist.setAttribute('data-sp-grid', 'rec')
		grids.add(recTracklist)
		recTracklist.setAttribute('aria-colcount', totalTracks.toString())
	}

	function bindTracklistColumnResize(
		tracklist_: HTMLElement,
		headerRow: HTMLElement
	) {
		if (resizeBindings.has(headerRow)) return
		const events = new AbortController()
		resizeBindings.set(headerRow, { tracklist: tracklist_, events })
		let suppressNextClick = false

		const applyCascadeDelta = (
			initialWidths: Array<number>,
			minWidths: Array<number>,
			idx: number,
			delta: number
		) => {
			const next = initialWidths.slice()
			if (delta > 0) {
				let remaining = delta
				let taken = 0
				for (let j = idx + 1; j < next.length && remaining > 0; j++) {
					const avail = Math.max(0, next[j] - minWidths[j])
					const take = Math.min(avail, remaining)
					next[j] -= take
					taken += take
					remaining -= take
				}
				next[idx] += taken
			} else if (delta < 0) {
				let need = -delta
				let taken = 0
				for (let j = idx; j >= 0 && need > 0; j--) {
					const avail = Math.max(0, next[j] - minWidths[j])
					const take = Math.min(avail, need)
					next[j] -= take
					taken += take
					need -= take
				}
				next[idx + 1] += taken
			}
			return next
		}

		const syncSiblingGrids = (layout: TracklistLayout, frs: Array<number>) => {
			if (layout.context === 'playlist') {
				mirrorGridLayoutToRec(tracklist_)
			} else if (layout.context === 'artist') {
				document
					.querySelectorAll<HTMLElement>('div[data-sp-grid="artist"]')
					.forEach((g) => {
						if (
							g === tracklist_ ||
							layouts.get(g)?.layout.layoutSig !== layout.layoutSig
						) {
							return
						}
						for (let k = 0; k < frs.length; k++) {
							g.style.setProperty(`--sp-col-${k}`, `${frs[k]}fr`)
						}
					})
			}
		}

		const writeFrWidths = (
			layout: TracklistLayout,
			widthsPx: Array<number>
		) => {
			const total = widthsPx.reduce((a, b) => a + b, 0) || 1
			const frs = widthsPx.map((w) => Number(((w / total) * 100).toFixed(4)))
			for (let k = 0; k < frs.length; k++) {
				tracklist_.style.setProperty(`--sp-col-${k}`, `${frs[k]}fr`)
			}
			syncSiblingGrids(layout, frs)
			return frs
		}

		const commitFrWidths = (
			layout: TracklistLayout,
			widthsPx: Array<number>
		) => {
			const frs = writeFrWidths(layout, widthsPx)
			settings.widths.layouts[layout.layoutSig] = frs
			for (let k = 0; k < layout.colKeys.length; k++) {
				settings.widths.cols[layout.colKeys[k]] = frs[k]
			}
			saveExtraColumnWidthsDebounced()
			syncOpenExtraColumnsUi()
		}

		headerRow.addEventListener(
			'click',
			(e) => {
				if (!suppressNextClick) return
				suppressNextClick = false
				e.preventDefault()
				e.stopPropagation()
			},
			{ capture: true, signal: events.signal }
		)

		headerRow.addEventListener(
			'mousedown',
			(e) => {
				if (e.button !== 0 || !tracklist_.hasAttribute('data-sp-grid')) return
				const sep =
					e.target instanceof Element
						? e.target.closest('[role="separator"]')
						: null
				if (!sep || !headerRow.contains(sep)) return
				const layout = layouts.get(tracklist_)?.layout
				if (!layout) return
				const ownerCol = sep.closest('[role="columnheader"]')
				const idx = layout.resizableCols.findIndex((c) => c.el === ownerCol)
				if (idx === -1 || idx >= layout.resizableCols.length - 1) return

				e.preventDefault()
				e.stopPropagation()

				const isRtl = getComputedStyle(headerRow).direction === 'rtl'
				const initialWidths = layout.resizableCols.map((c, i) => {
					const w = c.el.getBoundingClientRect().width
					return w > 0 ? w : layout.minWidths[i]
				})
				const effMins = layout.minWidths.map((m, i) =>
					Math.min(m, initialWidths[i])
				)
				const startX = e.clientX
				let currentWidths = initialWidths.slice()
				let moved = false

				tracklist_.classList.add('sp-col-resizing')
				headerRow
					.querySelectorAll<HTMLElement>('.sp-hdr-tight-hover')
					.forEach((el) => syncExtraColHeaderHoverLock(el, false, true))
				sep.classList.add('sp-resizer-active')
				document.body.style.cursor = 'col-resize'

				const onMove = (ev: MouseEvent) => {
					const rawDelta = ev.clientX - startX
					const delta = isRtl ? -rawDelta : rawDelta
					if (Math.abs(delta) > 2) moved = true
					currentWidths = applyCascadeDelta(initialWidths, effMins, idx, delta)
					writeFrWidths(layout, currentWidths)
				}

				const finishResize = (commit: boolean) => {
					window.removeEventListener('mousemove', onMove, true)
					window.removeEventListener('mouseup', onUp, true)
					events.signal.removeEventListener('abort', cancel)
					tracklist_.classList.remove('sp-col-resizing')
					sep.classList.remove('sp-resizer-active')
					document.body.style.cursor = ''
					if (commit && moved) {
						suppressNextClick = true
						setTimeout(() => {
							suppressNextClick = false
						}, 120)
						commitFrWidths(layout, currentWidths)
					}
					headerRow
						.querySelectorAll<HTMLElement>('.sp-extra-col-header')
						.forEach((el) => {
							if (
								el.classList.contains('sp-col-menu-open') ||
								el.classList.contains('sp-col-loading') ||
								el.matches(':hover')
							) {
								syncExtraColHeaderHoverLock(el, true)
							}
						})
				}

				const onUp = () => finishResize(true)
				const cancel = () => finishResize(false)
				events.signal.addEventListener('abort', cancel, { once: true })
				window.addEventListener('mousemove', onMove, true)
				window.addEventListener('mouseup', onUp, true)
			},
			{ capture: true, signal: events.signal }
		)

		headerRow.addEventListener(
			'dblclick',
			(e) => {
				if (!tracklist_.hasAttribute('data-sp-grid')) return
				const sep =
					e.target instanceof Element
						? e.target.closest('[role="separator"]')
						: null
				if (!sep || !headerRow.contains(sep)) return
				const layout = layouts.get(tracklist_)?.layout
				if (!layout) return
				e.preventDefault()
				e.stopPropagation()
				delete settings.widths.layouts[layout.layoutSig]
				for (const k of layout.colKeys) delete settings.widths.cols[k]
				saveExtraColumnWidthsDebounced()
				for (let k = 0; k < layout.defaultFrs.length; k++) {
					tracklist_.style.setProperty(
						`--sp-col-${k}`,
						`${layout.defaultFrs[k]}fr`
					)
				}
				syncSiblingGrids(layout, layout.defaultFrs)
				syncOpenExtraColumnsUi()
			},
			{ capture: true, signal: events.signal }
		)

		headerRow.addEventListener(
			'keydown',
			(e) => {
				if (!tracklist_.hasAttribute('data-sp-grid')) return
				if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
				const sep =
					e.target instanceof Element
						? e.target.closest('[role="separator"]')
						: null
				if (!sep || !headerRow.contains(sep)) return
				const layout = layouts.get(tracklist_)?.layout
				if (!layout) return
				const ownerCol = sep.closest('[role="columnheader"]')
				const idx = layout.resizableCols.findIndex((c) => c.el === ownerCol)
				if (idx === -1 || idx >= layout.resizableCols.length - 1) return
				e.preventDefault()
				e.stopPropagation()
				const isRtl = getComputedStyle(headerRow).direction === 'rtl'
				const initialWidths = layout.resizableCols.map((c, i) => {
					const w = c.el.getBoundingClientRect().width
					return w > 0 ? w : layout.minWidths[i]
				})
				const effMins = layout.minWidths.map((m, i) =>
					Math.min(m, initialWidths[i])
				)
				const step = (e.key === 'ArrowLeft' ? -12 : 12) * (isRtl ? -1 : 1)
				const nextWidths = applyCascadeDelta(initialWidths, effMins, idx, step)
				commitFrWidths(layout, nextWidths)
			},
			{ capture: true, signal: events.signal }
		)
	}

	function ensureTracklistResizeObserver(
		tracklist_: HTMLElement,
		headerRow: HTMLElement,
		context: ColumnContext
	) {
		if (typeof ResizeObserver === 'undefined') return
		const existing = resizeObservers.get(tracklist_)
		if (existing) {
			existing.headerRow = headerRow
			existing.context = context
			return
		}
		const entry: GridResizeObservation = {
			headerRow,
			context,
			lastWidth: tracklist_.clientWidth || 0,
		}
		entry.ro = new ResizeObserver((entries) => {
			const w = entries[0]?.contentRect?.width ?? tracklist_.clientWidth
			if (
				!tracklist_.hasAttribute('data-sp-grid') ||
				tracklist_.classList.contains('sp-col-resizing')
			) {
				return
			}
			if (Math.abs(w - entry.lastWidth) < 4) return
			entry.lastWidth = w
			clearTimeout(entry.timer)
			entry.timer = setTimeout(() => {
				if (
					tracklist_.isConnected &&
					entry.headerRow.isConnected &&
					tracklist_.hasAttribute('data-sp-grid')
				) {
					applyTracklistGridLayout(
						tracklist_,
						entry.headerRow,
						entry.context,
						true
					)
				}
			}, 32)
		})
		entry.ro.observe(tracklist_)
		resizeObservers.set(tracklist_, entry)
	}

	function applyTracklistGridLayout(
		tracklist_: HTMLElement,
		headerRow: HTMLElement,
		context: ColumnContext,
		force = false
	): TracklistLayout | null {
		const allHeaders = getHeaderColumnElements(headerRow).filter(
			(el) =>
				el.style.display !== 'none' && el.getAttribute('data-hidden') !== 'true'
		)
		if (allHeaders.length === 0) return null

		const endMinW = hasLikeButtonOnRows() ? 142 : 120
		const containerW = tracklist_.clientWidth || headerRow.clientWidth || 0
		const hasIndex =
			allHeaders[0].classList.contains('main-trackList-rowSectionIndex') ||
			allHeaders[0].textContent.trim() === '#'
		const endHeader =
			headerRow.querySelector('.main-trackList-rowSectionEnd') ??
			allHeaders[allHeaders.length - 1]

		const descriptors = allHeaders.map((el, i) => {
			const isIndex = hasIndex && i === 0
			const isFirst = hasIndex ? i === 1 : i === 0
			const isEnd = el === endHeader
			const isExtra = el.classList.contains('sp-extra-col-header')
			const colId = el.dataset.spColId ?? null
			const colType = el.dataset.spColType ?? null
			const colFmt = el.dataset.spColFormat ?? null

			const nativeType = isExtra ? null : getNativeColumnType(el)
			let minW
			let weight
			let fmtBucket = ''
			if (isExtra) {
				const sizing = getExtraColumnSizing(
					isColumnType(colType) ? colType : undefined,
					colFmt
				)
				minW = sizing.minW
				weight = sizing.weight
				fmtBucket = sizing.fmtBucket
			} else {
				const sizing = getNativeColumnSizing(
					isIndex
						? 'INDEX'
						: isFirst
							? 'TITLE_AND_ARTIST'
							: isEnd
								? 'DURATION'
								: nativeType,
					context,
					endMinW
				)
				minW = sizing.minW
				weight = sizing.weight
			}
			const colKey = isExtra
				? `${context}:extra:${colType}${fmtBucket ? `:${fmtBucket}` : ''}`
				: `${context}:native:${nativeType}`
			return {
				el,
				isIndex,
				isFirst,
				isEnd,
				isExtra,
				colId,
				colType,
				fmtBucket,
				nativeType,
				colKey,
				minW,
				weight,
			}
		})

		const headerSig = descriptors
			.map(({ isExtra, colId, colType, nativeType, minW, weight, fmtBucket }) =>
				isExtra
					? `e:${colId}:${colType}:${minW}:${weight}:${fmtBucket}`
					: `n:${nativeType}:${minW}:${weight}`
			)
			.join(',')
		const layoutKey = `${context}|${Math.round(containerW / 4)}|${headerSig}`
		const previous = layouts.get(tracklist_)
		if (
			!force &&
			previous?.key === layoutKey &&
			previous.headerRow === headerRow &&
			previous.headers.length === allHeaders.length &&
			allHeaders.every((header, index) => header === previous.headers[index]) &&
			tracklist_.getAttribute('data-sp-grid') === context
		) {
			return previous.layout
		}
		if (previous && previous.headerRow !== headerRow) {
			const binding = resizeBindings.get(previous.headerRow)
			if (binding?.tracklist === tracklist_) {
				binding.events.abort()
				resizeBindings.delete(previous.headerRow)
			}
		}

		const hiddenColIds = new Set<string>()
		const active = descriptors.slice()
		const pickGapForList = (list: Array<{ minW: number }>) => {
			if (containerW <= 200) return 16
			const sumMin = list.reduce((s, d) => s + d.minW, 0) + 32
			const gaps = Math.max(0, list.length - 1)
			if (sumMin + gaps * 16 <= containerW) return 16
			if (sumMin + gaps * 12 <= containerW) return 12
			return 8
		}

		if (containerW > 200) {
			while (active.length > 2) {
				const minGap = 8
				const minTotal =
					active.reduce((s, d) => s + d.minW, 0) +
					(active.length - 1) * minGap +
					32
				if (minTotal <= containerW) break
				let hideIdx = -1
				for (let i = active.length - 1; i >= 0; i--) {
					if (active[i].isExtra) {
						hideIdx = i
						break
					}
				}
				if (hideIdx === -1) break
				const [removed] = active.splice(hideIdx, 1)
				if (removed.colId) hiddenColIds.add(removed.colId)
			}
		}

		const prevHidden = previous?.layout.hiddenColIds
		const hiddenChanged =
			!prevHidden ||
			prevHidden.size !== hiddenColIds.size ||
			Array.from(hiddenColIds).some((id) => !prevHidden.has(id))

		const firstVisibleExtraIdx = active.findIndex((d) => d.isExtra)
		const beforeExtraEl =
			firstVisibleExtraIdx > 0 && !active[firstVisibleExtraIdx - 1].isIndex
				? active[firstVisibleExtraIdx - 1].el
				: null
		for (const d of descriptors) {
			if (d.el === beforeExtraEl) {
				d.el.setAttribute('data-sp-before-extra', 'true')
			} else d.el.removeAttribute('data-sp-before-extra')
			if (!d.isExtra) continue
			if (d.el.classList.contains('sp-hdr-tight-hover')) {
				syncExtraColHeaderHoverLock(d.el, false, true)
			}
			if (d.colId && hiddenColIds.has(d.colId)) {
				d.el.setAttribute('data-sp-overflow-hidden', 'true')
			} else d.el.removeAttribute('data-sp-overflow-hidden')
		}

		active.forEach((d, idx) => {
			const colIdx = (idx + 1).toString()
			if (d.el.getAttribute('aria-colindex') !== colIdx) {
				d.el.setAttribute('aria-colindex', colIdx)
			}
		})
		const colCountStr = active.length.toString()
		if (tracklist_.getAttribute('aria-colcount') !== colCountStr) {
			tracklist_.setAttribute('aria-colcount', colCountStr)
		}

		const resizableCols = active.filter((d) => !d.isIndex)
		const gap = pickGapForList(active)
		const nativeSig = resizableCols
			.filter((d) => !d.isFirst && !d.isEnd && !d.isExtra)
			.map((d) => d.nativeType)
			.join(',')
		const extraSig = resizableCols
			.filter((d) => d.isExtra)
			.map((d) => `${d.colType}${d.fmtBucket ? `:${d.fmtBucket}` : ''}`)
			.join(',')
		const layoutSig = `${context}|n:${nativeSig}|e:${extraSig}`
		const colKeys = resizableCols.map((d) => d.colKey)

		const totalWeight = resizableCols.reduce((s, d) => s + d.weight, 0) || 1
		const defaultFrs = resizableCols.map((d) =>
			Number(((d.weight / totalWeight) * 100).toFixed(4))
		)
		const activeFrs = getSavedOrSeededFrs(layoutSig, colKeys, defaultFrs)

		let template = hasIndex ? '[index] var(--index-column-width, 16px) ' : ''
		for (let i = 0; i < resizableCols.length; i++) {
			const name =
				i === 0
					? '[first]'
					: i === resizableCols.length - 1
						? '[last]'
						: `[var${i}]`
			template += `${name} minmax(${resizableCols[i].minW}px, var(--sp-col-${i}, ${defaultFrs[i]}fr)) `
			tracklist_.style.setProperty(`--sp-col-${i}`, `${activeFrs[i]}fr`)
		}
		for (let i = resizableCols.length; i < 24; i++) {
			tracklist_.style.removeProperty(`--sp-col-${i}`)
		}
		tracklist_.style.setProperty('--sp-grid-template', template.trim())
		tracklist_.style.setProperty('--sp-grid-gap', `${gap}px`)
		tracklist_.setAttribute('data-sp-grid', context)
		for (const d of active) {
			if (
				d.isExtra &&
				(d.el.classList.contains('sp-col-menu-open') ||
					d.el.classList.contains('sp-col-loading') ||
					d.el.matches(':hover'))
			) {
				syncExtraColHeaderHoverLock(d.el, true)
			}
		}

		const layout = {
			context,
			layoutSig,
			colKeys,
			gap,
			hasIndex,
			resizableCols,
			minWidths: resizableCols.map((d) => d.minW),
			defaultFrs,
			hiddenColIds,
		}
		layouts.set(tracklist_, {
			key: layoutKey,
			headerRow,
			headers: allHeaders,
			layout,
		})
		grids.add(tracklist_)

		if (hiddenChanged || force) {
			syncTracklistRowOverflowAndAria(tracklist_, headerRow, layout)
		}

		bindTracklistColumnResize(tracklist_, headerRow)
		ensureTracklistResizeObserver(tracklist_, headerRow, context)
		if (context === 'playlist') mirrorGridLayoutToRec(tracklist_)
		return layout
	}

	function clearTracklistExtraColumns(tracklist_: HTMLElement) {
		for (const [header, binding] of resizeBindings) {
			if (binding.tracklist !== tracklist_) continue
			binding.events.abort()
			resizeBindings.delete(header)
		}
		for (const header of tracklist_.querySelectorAll<HTMLElement>(
			'.sp-extra-col-header'
		)) {
			syncExtraColHeaderHoverLock(header, false, true)
		}
		const roEntry = resizeObservers.get(tracklist_)
		if (roEntry) {
			clearTimeout(roEntry.timer)
			roEntry.ro?.disconnect()
			resizeObservers.delete(tracklist_)
		}
		tracklist_.removeAttribute('data-sp-grid')
		tracklist_.removeAttribute('data-sp-grid-rec')
		tracklist_.removeAttribute('data-sp-max-cols')
		tracklist_.removeAttribute('data-sp-max-cols-rec')
		tracklist_.classList.remove('sp-col-resizing')
		tracklist_.style.removeProperty('--sp-grid-template')
		tracklist_.style.removeProperty('--sp-grid-gap')
		for (let i = 0; i < 24; i++) {
			tracklist_.style.removeProperty(`--sp-col-${i}`)
		}
		layouts.delete(tracklist_)
		grids.delete(tracklist_)

		tracklist_
			.querySelectorAll<HTMLElement>(
				'.sp-extra-col-header, .sp-extra-col-cell, .sp-extra-col-skel, .sp-artist-header-wrapper, .boxsmix-column, .boxsmix-second-column, .boxsmix-album-col-header, .boxsmix-album-col, .boxsmix-artist-header-wrapper, .boxsmix-artist-col, .boxsmix-skeleton-col, .boxsmix-second-skeleton-col, .boxsmix-album-skeleton-col, .boxsmix-artist-skeleton-col, .boxsmix-rec-index-spacer'
			)
			.forEach((el) => el.remove())

		tracklist_
			.querySelectorAll('[data-sp-before-extra="true"]')
			.forEach((el) => el.removeAttribute('data-sp-before-extra'))
		tracklist_
			.querySelectorAll<HTMLElement>('[data-sp-date-added="true"]')
			.forEach((el) => {
				el.style.display = ''
				delete el.dataset.spDateAdded
			})

		tracklist_
			.querySelectorAll<HTMLElement>(
				'.main-trackList-trackListRow, [role="row"]'
			)
			.forEach((row) => {
				if (row.style.gridTemplateColumns) row.style.gridTemplateColumns = ''
				delete row.dataset.spColTypes
				delete row.dataset.spRowSig
				row.classList.remove('boxsmix-processing')
				row.removeAttribute('data-sp-fetch-failed')
			})

		const headerRow = tracklist_.querySelector<HTMLElement>(
			'.main-trackList-trackListHeaderRow, [role="row"][aria-rowindex="1"], [role="row"]:has([role="columnheader"])'
		)
		if (headerRow) {
			if (headerRow.style.gridTemplateColumns) {
				headerRow.style.gridTemplateColumns = ''
			}
			const remaining = Array.from(
				headerRow.querySelectorAll(
					'[role="columnheader"]'
				) as ArrayLike<HTMLElement>
			).filter(isColElVisible)
			remaining.forEach((el, idx) =>
				el.setAttribute('aria-colindex', (idx + 1).toString())
			)
			if (remaining.length > 0) {
				tracklist_.setAttribute('aria-colcount', remaining.length.toString())
			}
		} else if (tracklist_.querySelector('.main-trackList-trackListRow')) {
			const firstRow = tracklist_.querySelector('.main-trackList-trackListRow')
			const cells = firstRow
				? Array.from(
						firstRow.querySelectorAll(
							'[role="gridcell"]'
						) as ArrayLike<HTMLElement>
					).filter(isColElVisible).length
				: 0
			if (cells > 0) tracklist_.setAttribute('aria-colcount', cells.toString())
		}
		if (!tracklist_.closest('[data-testid="recommended-track"]')) {
			tracklist_
				.querySelectorAll('.main-trackList-trackListRow')
				.forEach((row) => {
					const cc =
						row.children.length === 1 &&
						row.firstElementChild?.querySelector('[role="gridcell"]')
							? row.firstElementChild
							: row
					Array.from(
						cc.querySelectorAll(
							':scope > [role="gridcell"]'
						) as ArrayLike<HTMLElement>
					)
						.filter(isColElVisible)
						.forEach((c, idx) => {
							c.setAttribute('aria-colindex', (idx + 1).toString())
						})
				})
		}

		;[
			'boxsmix-grid-style',
			'boxsmix-rec-grid-style',
			'boxsmix-album-grid-style',
			'boxsmix-artist-grid-style',
		].forEach((id) => {
			const el = document.getElementById(id)
			if (el) el.remove()
		})
	}

	function createExtraColumnHeaderEl(
		col: ActiveColumn,
		context: ColumnContext
	) {
		const headerColumn = document.createElement('div')
		headerColumn.className =
			'main-trackList-rowSectionVariable sp-extra-col-header'
		headerColumn.dataset.spColId = col.id
		headerColumn.dataset.spColType = col.type
		headerColumn.dataset.spColFormat = col.format ?? ''

		headerColumn.dataset.spSlot = col.id
		if (col.align === 'left' || col.align === 'right') {
			headerColumn.dataset.spAlign = col.align
		}
		headerColumn.setAttribute('role', 'columnheader')
		headerColumn.addEventListener('contextmenu', (e) => {
			e.preventDefault()
			e.stopPropagation()
			showColumnSelector(e, context, col.id)
		})

		const wrap = document.createElement('div')
		wrap.className = 'boxsmix-col-header-wrap'

		const btn = document.createElement('button')
		btn.type = 'button'
		btn.className = 'boxsmix-column-header'
		btn.onclick = (e) => {
			const pageUri = getCurrentUri()
			if (context === 'playlist' && pageUri && isPlaylist(pageUri)) {
				e.stopPropagation()
				void handleExtraColumnHeaderSortClick(col.id)
			} else {
				showColumnSelector(e, context, col.id)
			}
		}

		const title = document.createElement('span')
		title.className =
			'boxsmix-col-title encore-text-body-small standalone-ellipsis-one-line'
		title.textContent = col.label
		const arrow = document.createElement('span')
		arrow.className = 'boxsmix-sort-arrow'
		btn.appendChild(title)
		btn.appendChild(arrow)
		wrap.appendChild(btn)

		if (context === 'playlist') {
			const menuBtn = document.createElement('button')
			menuBtn.type = 'button'
			menuBtn.className = 'boxsmix-col-menu-btn'
			menuBtn.setAttribute('aria-label', 'Change column')
			menuBtn.innerHTML = viewSortDotsSvg
			menuBtn.onclick = (e) => {
				e.stopPropagation()
				const pageUri = getCurrentUri()
				const activeJob = pageUri ? getPlaylistViewSortJob(pageUri) : undefined
				if (pageUri && activeJob?.slot === col.id) {
					if (activeJob.spinnerVisible) {
						menuBtn.classList.add('sp-col-aborting')
						cancelPlaylistViewSort(pageUri)
						return
					}
					cancelPlaylistViewSort(pageUri)
				}
				showColumnSelector(e, 'playlist', col.id)
			}
			wrap.appendChild(menuBtn)
			headerColumn.addEventListener('mouseenter', () =>
				syncExtraColHeaderHoverLock(headerColumn, true)
			)
			headerColumn.addEventListener('focusin', () =>
				syncExtraColHeaderHoverLock(headerColumn, true)
			)
			headerColumn.addEventListener('mouseleave', () => {
				if (
					!headerColumn.classList.contains('sp-col-menu-open') &&
					!headerColumn.classList.contains('sp-col-loading')
				) {
					syncExtraColHeaderHoverLock(headerColumn, false, true, true)
				}
			})
			headerColumn.addEventListener('focusout', () =>
				syncExtraColHeaderHoverLock(headerColumn, false)
			)
		}

		headerColumn.appendChild(wrap)
		headerColumn.appendChild(createExtraColumnResizer())
		return headerColumn
	}

	function syncHeaderExtraColumns(
		tracklist_: HTMLElement,
		headerRow: HTMLElement,
		activeCols: Array<ActiveColumn>,
		endHeaderCell: Element | null,
		context: ColumnContext
	) {
		const activeIds = new Set<string>(activeCols.map((c) => c.id))
		headerRow
			.querySelectorAll<HTMLElement>(
				'.sp-extra-col-header, .boxsmix-column, .boxsmix-second-column, .boxsmix-album-col-header, .boxsmix-artist-col-header'
			)
			.forEach((el) => {
				if (
					!el.classList.contains('sp-extra-col-header') ||
					!activeIds.has(el.dataset.spColId ?? '')
				) {
					el.remove()
				}
			})

		const headerEls = []
		for (const col of activeCols) {
			let el = headerRow.querySelector<HTMLElement>(
				`.sp-extra-col-header[data-sp-col-id="${col.id}"]`
			)
			if (!el) {
				el = createExtraColumnHeaderEl(col, context)
			} else {
				if (
					el.dataset.spColType !== col.type ||
					(el.dataset.spColFormat ?? '') !== (col.format ?? '')
				) {
					el.dataset.spColType = col.type
					el.dataset.spColFormat = col.format ?? ''

					tracklist_
						.querySelectorAll<HTMLElement>(`[data-sp-col-val="${col.id}"]`)
						.forEach(resetExtraColumnCell)
				}
				const nextAlign =
					col.align === 'left' || col.align === 'right' ? col.align : ''
				if ((el.dataset.spAlign ?? '') !== nextAlign) {
					if (nextAlign) el.dataset.spAlign = nextAlign
					else delete el.dataset.spAlign
					syncExtraColHeaderHoverLock(el, false, true)
					if (
						el.classList.contains('sp-col-menu-open') ||
						el.classList.contains('sp-col-loading') ||
						el.matches(':hover')
					) {
						syncExtraColHeaderHoverLock(el, true)
					}
				}
				const titleEl = el.querySelector('.boxsmix-col-title')
				if (titleEl && titleEl.textContent !== col.label) {
					titleEl.textContent = col.label
				}
				if (!el.querySelector('.sp-col-resizer')) {
					el.appendChild(createExtraColumnResizer())
				}
			}
			headerEls.push(el)
		}

		let anchor = endHeaderCell ?? null
		for (let i = headerEls.length - 1; i >= 0; i--) {
			const el = headerEls[i]
			if (anchor) {
				if (el.nextElementSibling !== anchor) headerRow.insertBefore(el, anchor)
			} else if (el.parentElement !== headerRow) {
				headerRow.appendChild(el)
			}
			anchor = el
		}
	}

	function createExtraColumnCellEl(col: ActiveColumn) {
		const cell = document.createElement('div')
		cell.className = 'main-trackList-rowSectionVariable sp-extra-col-cell'
		cell.setAttribute('role', 'gridcell')
		cell.dataset.spColCell = col.id
		cell.dataset.spColType = col.type
		if (col.align === 'left' || col.align === 'right') {
			cell.dataset.spAlign = col.align
		}
		if (EXTRA_COLUMN_TYPES[col.type]?.numeric) cell.dataset.spNumeric = 'true'
		const span = document.createElement('span')
		span.className = 'sp-extra-col-val'
		span.dataset.spColVal = col.id
		cell.appendChild(span)
		return cell
	}

	function syncRowExtraColumnCells(
		cellContainer: Element,
		activeCols: Array<ActiveColumn>,
		endCell: Element,
		hiddenColIds: Set<string> | null | undefined
	) {
		const activeIds = new Set<string>(activeCols.map((c) => c.id))
		cellContainer
			.querySelectorAll<HTMLElement>(
				'.sp-extra-col-cell, .boxsmix-data-column, .boxsmix-second-data-column, .boxsmix-album-col, .boxsmix-artist-col'
			)
			.forEach((el) => {
				if (
					!el.classList.contains('sp-extra-col-cell') ||
					!activeIds.has(el.dataset.spColCell ?? '')
				) {
					el.remove()
				}
			})

		const cellEls = []
		for (const col of activeCols) {
			let cell = cellContainer.querySelector<HTMLElement>(
				`.sp-extra-col-cell[data-sp-col-cell="${col.id}"]`
			)
			if (!cell) {
				cell = createExtraColumnCellEl(col)
			} else {
				if (cell.dataset.spColType !== col.type) {
					cell.dataset.spColType = col.type
					resetExtraColumnCell(
						cell.querySelector<HTMLElement>('.sp-extra-col-val')
					)
				}
				if (col.align === 'left' || col.align === 'right') {
					if (cell.dataset.spAlign !== col.align) {
						cell.dataset.spAlign = col.align
					}
				} else if (cell.dataset.spAlign) {
					delete cell.dataset.spAlign
				}
				if (EXTRA_COLUMN_TYPES[col.type]?.numeric) {
					if (cell.dataset.spNumeric !== 'true') cell.dataset.spNumeric = 'true'
				} else if (cell.dataset.spNumeric) {
					delete cell.dataset.spNumeric
				}
			}
			if (hiddenColIds?.has(col.id)) {
				cell.setAttribute('data-sp-overflow-hidden', 'true')
			} else cell.removeAttribute('data-sp-overflow-hidden')
			cellEls.push(cell)
		}

		let anchor = endCell
		for (let i = cellEls.length - 1; i >= 0; i--) {
			const el = cellEls[i]
			if (el.nextElementSibling !== anchor) {
				cellContainer.insertBefore(el, anchor)
			}
			anchor = el
		}
		return cellEls
	}

	function syncSkeletonExtraColumnCells(
		skeleton: HTMLElement,
		activeCols: Array<ActiveColumn>,
		endCell: Element,
		hiddenColIds: Set<string> | null | undefined
	) {
		const activeIds = new Set<string>(activeCols.map((c) => c.id))
		skeleton
			.querySelectorAll<HTMLElement>(
				'.sp-extra-col-skel, .boxsmix-skeleton-col, .boxsmix-second-skeleton-col, .boxsmix-album-skeleton-col, .boxsmix-artist-skeleton-col'
			)
			.forEach((el) => {
				if (
					!el.classList.contains('sp-extra-col-skel') ||
					!activeIds.has(el.dataset.spSkelCol ?? '')
				) {
					el.remove()
				}
			})

		const varCell = skeleton.querySelector(
			'.main-trackList-rowSectionVariable:not(.sp-extra-col-skel)'
		)
		const baseClass = varCell
			? varCell.className
					.split(' ')
					.filter((c) => !c.includes('boxsmix') && !c.includes('sp-extra'))
					.join(' ')
			: 'main-trackList-rowSectionVariable'

		const skelEls = []
		for (const col of activeCols) {
			let skel = skeleton.querySelector<HTMLElement>(
				`.sp-extra-col-skel[data-sp-skel-col="${col.id}"]`
			)
			if (!skel) {
				skel = document.createElement('div')
				skel.className = `${baseClass} sp-extra-col-skel`
				skel.dataset.spSkelCol = col.id
			}
			if (hiddenColIds?.has(col.id)) {
				skel.setAttribute('data-sp-overflow-hidden', 'true')
			} else skel.removeAttribute('data-sp-overflow-hidden')
			skelEls.push(skel)
		}

		let anchor = endCell
		for (let i = skelEls.length - 1; i >= 0; i--) {
			const el = skelEls[i]
			if (el.nextElementSibling !== anchor) skeleton.insertBefore(el, anchor)
			anchor = el
		}
	}

	function syncTracklistBodyRows(
		tracklist_: HTMLElement,
		headerRow: HTMLElement,
		activeCols: Array<ActiveColumn>,
		layout: TracklistLayout | null,
		dateAddedNativeIdx = -1,
		shouldRemoveDateAdded = false
	) {
		const hiddenColIds = layout?.hiddenColIds
		const totalVisibleCols =
			(layout?.resizableCols.length ?? 0) + (layout?.hasIndex ? 1 : 0)
		const rowSig = `${activeCols.map((c) => `${c.id}:${c.type}:${c.align}`).join(',')}|${hiddenColIds ? Array.from(hiddenColIds).join(',') : ''}|${totalVisibleCols}|${dateAddedNativeIdx}|${shouldRemoveDateAdded ? 1 : 0}`

		const skeletonRows = tracklist_.querySelectorAll<HTMLElement>(
			'.main-trackList-trackListRowGrid:not(.main-trackList-trackListRow):not(.main-trackList-trackListHeaderRow)'
		)
		for (const skeleton of skeletonRows) {
			if (dateAddedNativeIdx !== -1) {
				const nativeSkelCells = Array.from(
					skeleton.children as HTMLCollectionOf<HTMLElement>
				).filter((el) => !el.classList.contains('sp-extra-col-skel'))
				const skelDateCell =
					skeleton.querySelector<HTMLElement>('[data-sp-date-added="true"]') ??
					nativeSkelCells.at(dateAddedNativeIdx)
				if (
					skelDateCell?.classList.contains('main-trackList-rowSectionVariable')
				) {
					if (shouldRemoveDateAdded) {
						skelDateCell.dataset.spDateAdded = 'true'
						skelDateCell.style.display = 'none'
					} else if (skelDateCell.dataset.spDateAdded === 'true') {
						skelDateCell.style.display = ''
						delete skelDateCell.dataset.spDateAdded
					}
				}
			}
			const endCell = skeleton.querySelector('.main-trackList-rowSectionEnd')
			if (endCell) {
				syncSkeletonExtraColumnCells(
					skeleton,
					activeCols,
					endCell,
					hiddenColIds
				)
			}
		}

		const allRows = Array.from(
			tracklist_.querySelectorAll<HTMLElement>(
				'.main-trackList-trackListRow, [role="row"]:not([aria-rowindex="1"])'
			) as ArrayLike<HTMLElement>
		).filter(
			(r) =>
				r !== headerRow &&
				!r.querySelector<HTMLElement>('[role="columnheader"]')
		)

		for (const track of allRows) {
			if (track.style.gridTemplateColumns) track.style.gridTemplateColumns = ''
			const cellContainer =
				track.children.length === 1 &&
				track.firstElementChild?.querySelector<HTMLElement>('[role="gridcell"]')
					? track.firstElementChild
					: track
			const endCell = cellContainer.querySelector<HTMLElement>(
				'.main-trackList-rowSectionEnd'
			)
			if (!endCell) continue

			if (
				track.dataset.spRowSig === rowSig &&
				cellContainer.querySelectorAll<HTMLElement>(
					':scope > .sp-extra-col-cell'
				).length === activeCols.length
			) {
				const lastExtra = cellContainer.querySelectorAll<HTMLElement>(
					':scope > .sp-extra-col-cell'
				)[activeCols.length - 1]
				if (lastExtra.nextElementSibling === endCell) continue
			}

			if (dateAddedNativeIdx !== -1) {
				const nativeRowCells = Array.from(
					cellContainer.children as HTMLCollectionOf<HTMLElement>
				).filter(
					(el) =>
						!el.classList.contains('sp-extra-col-cell') &&
						!el.classList.contains('boxsmix-data-column') &&
						!el.classList.contains('boxsmix-second-data-column')
				)
				const dateAddedCell =
					cellContainer.querySelector<HTMLElement>(
						'[data-sp-date-added="true"]'
					) ?? nativeRowCells.at(dateAddedNativeIdx)
				if (
					dateAddedCell &&
					!dateAddedCell.classList.contains('main-trackList-rowSectionEnd')
				) {
					if (shouldRemoveDateAdded) {
						dateAddedCell.dataset.spDateAdded = 'true'
						dateAddedCell.style.display = 'none'
					} else if (dateAddedCell.dataset.spDateAdded === 'true') {
						dateAddedCell.style.display = ''
						delete dateAddedCell.dataset.spDateAdded
					}
				}
			}

			const cellEls = syncRowExtraColumnCells(
				cellContainer,
				activeCols,
				endCell,
				hiddenColIds
			)
			if (totalVisibleCols > 0) {
				const visibleExtra = cellEls.filter(
					(el) => el.getAttribute('data-sp-overflow-hidden') !== 'true'
				)
				const startExtraIdx = Math.max(
					1,
					totalVisibleCols - visibleExtra.length
				)
				visibleExtra.forEach((el, i) => {
					const ci = (startExtraIdx + i).toString()
					if (el.getAttribute('aria-colindex') !== ci) {
						el.setAttribute('aria-colindex', ci)
					}
				})
				if (
					endCell.getAttribute('aria-colindex') !== totalVisibleCols.toString()
				) {
					endCell.setAttribute('aria-colindex', totalVisibleCols.toString())
				}
			}
			track.dataset.spRowSig = rowSig
		}
	}

	function updateTracklistStructure(tracklist_: HTMLElement) {
		const currentUri = getCurrentUri()
		const isSearch = getPathname()?.startsWith('/search')
		const isPlaylistOrLiked = !!(
			currentUri &&
			(isPlaylist(currentUri) || isLikedSongs(currentUri))
		)
		const isValidPlaylistPage =
			isPlaylistOrLiked || (currentUri && isLocalFiles(currentUri))

		if (!isValidPlaylistPage && !isSearch) return false

		const activeCols = getActiveExtraColumns('playlist')
		if (activeCols.length === 0) {
			clearTracklistExtraColumns(tracklist_)
			return false
		}

		const tracklistHeader = tracklist_.querySelector<HTMLElement>(
			'.main-trackList-trackListHeaderRow, [role="row"][aria-rowindex="1"], [role="row"]:has([role="columnheader"])'
		)
		if (!tracklistHeader) return false

		tracklist_
			.querySelectorAll(
				'.sp-artist-header-wrapper, .boxsmix-artist-header-wrapper'
			)
			.forEach((el) => el.remove())

		const nativeHeaders = getHeaderColumnElements(tracklistHeader).filter(
			(el) =>
				!el.classList.contains('sp-extra-col-header') &&
				!el.classList.contains('boxsmix-column') &&
				!el.classList.contains('boxsmix-second-column')
		)
		if (nativeHeaders.length === 0) return false

		const currentPlaylistName = getCurrentPlaylistName()
		const isExcludedPlaylist = excludedPlaylistNames.has(
			currentPlaylistName ?? ''
		)
		const shouldRemoveDateAdded =
			isPlaylistOrLiked && settings.removeDateAdded && !isExcludedPlaylist

		const endHeaderCell =
			tracklistHeader.querySelector('.main-trackList-rowSectionEnd') ??
			nativeHeaders[nativeHeaders.length - 1]
		const dateAddedHeaderCell = isPlaylistOrLiked
			? findDateAddedHeader(nativeHeaders)
			: null
		const dateAddedNativeIdx = dateAddedHeaderCell
			? nativeHeaders.indexOf(dateAddedHeaderCell)
			: -1

		if (dateAddedHeaderCell) {
			if (shouldRemoveDateAdded) {
				dateAddedHeaderCell.dataset.spDateAdded = 'true'
				dateAddedHeaderCell.style.display = 'none'
			} else if (dateAddedHeaderCell.dataset.spDateAdded === 'true') {
				dateAddedHeaderCell.style.display = ''
				delete dateAddedHeaderCell.dataset.spDateAdded
			}
		}

		syncHeaderExtraColumns(
			tracklist_,
			tracklistHeader,
			activeCols,
			endHeaderCell,
			'playlist'
		)
		syncPlaylistViewSortHeaders(tracklistHeader)
		const layout = applyTracklistGridLayout(
			tracklist_,
			tracklistHeader,
			'playlist'
		)
		syncTracklistBodyRows(
			tracklist_,
			tracklistHeader,
			activeCols,
			layout,
			dateAddedNativeIdx,
			shouldRemoveDateAdded
		)
		return true
	}

	function updateRecommendationTracklistStructure(
		tracklist_: HTMLElement,
		primaryTracklist: HTMLElement | null = null
	) {
		const currentUri = getCurrentUri()
		if (!currentUri || !isPlaylist(currentUri)) return false

		const activeCols = getActiveExtraColumns('playlist')
		if (activeCols.length === 0) {
			clearTracklistExtraColumns(tracklist_)
			return false
		}

		const currentPlaylistName = getCurrentPlaylistName()
		const isExcludedPlaylist = excludedPlaylistNames.has(
			currentPlaylistName ?? ''
		)
		const shouldRemoveDateAdded =
			settings.removeDateAdded && !isExcludedPlaylist
		const hiddenColIds = primaryTracklist
			? (layouts.get(primaryTracklist)?.layout.hiddenColIds ?? null)
			: null

		const allRows = Array.from(
			tracklist_.querySelectorAll<HTMLElement>(
				'.main-trackList-trackListRow, [role="row"]'
			) as ArrayLike<HTMLElement>
		).filter((r) => !r.querySelector<HTMLElement>('[role="columnheader"]'))
		let maxVisibleCells = 0

		for (const track of allRows) {
			if (track.style.gridTemplateColumns) track.style.gridTemplateColumns = ''
			track
				.querySelectorAll<HTMLElement>('.boxsmix-rec-index-spacer')
				.forEach((el) => el.remove())

			const cellContainer =
				track.children.length === 1 &&
				track.firstElementChild?.querySelector<HTMLElement>('[role="gridcell"]')
					? track.firstElementChild
					: track
			const endCell =
				cellContainer.querySelector<HTMLElement>(
					'.main-trackList-rowSectionEnd'
				) ??
				cellContainer.querySelector<HTMLElement>(
					':has([data-testid="add-to-playlist-button"])'
				) ??
				cellContainer.lastElementChild
			if (!endCell) continue

			const spacerCell =
				cellContainer.querySelector<HTMLElement>(
					'[data-sp-date-added="true"]'
				) ??
				Array.from(
					cellContainer.children as HTMLCollectionOf<HTMLElement>
				).find(
					(c) =>
						c !== endCell &&
						!c.classList.contains('sp-extra-col-cell') &&
						c.textContent.trim() === '' &&
						!c.querySelector<HTMLInputElement>('button, input, a, img, svg')
				)
			if (spacerCell) {
				if (shouldRemoveDateAdded) {
					spacerCell.dataset.spDateAdded = 'true'
					spacerCell.style.display = 'none'
				} else if (spacerCell.dataset.spDateAdded === 'true') {
					spacerCell.style.display = ''
					delete spacerCell.dataset.spDateAdded
				}
			}

			syncRowExtraColumnCells(cellContainer, activeCols, endCell, hiddenColIds)

			const visibleCells = Array.from(
				cellContainer.children as HTMLCollectionOf<HTMLElement>
			).filter(isColElVisible)
			if (visibleCells.length > maxVisibleCells) {
				maxVisibleCells = visibleCells.length
			}

			let colIdx = 1
			visibleCells.forEach((c, idx) => {
				c.setAttribute('aria-colindex', colIdx.toString())
				colIdx += idx === 0 ? 2 : 1
			})
		}

		const skeletonRows = Array.from(
			tracklist_.querySelectorAll(
				'.main-trackList-trackListRowGrid:not(.main-trackList-trackListRow):not([role="row"])'
			) as ArrayLike<HTMLElement>
		)
		for (const skeleton of skeletonRows) {
			if (skeleton.style.gridTemplateColumns) {
				skeleton.style.gridTemplateColumns = ''
			}
			const endCell =
				skeleton.querySelector<HTMLElement>('.main-trackList-rowSectionEnd') ??
				skeleton.lastElementChild
			if (endCell) {
				syncSkeletonExtraColumnCells(
					skeleton,
					activeCols,
					endCell,
					hiddenColIds
				)
			}
		}

		if (primaryTracklist && layouts.get(primaryTracklist)?.layout) {
			mirrorGridLayoutToRec(primaryTracklist)
		} else if (maxVisibleCells > 0) {
			applyStandaloneRecGridLayout(tracklist_, maxVisibleCells, hiddenColIds)
		}
		return true
	}

	function updateAlbumTracklist() {
		const currentUri = getCurrentUri()
		if (!currentUri || !isAlbum(currentUri)) return
		if (isUpdatingAlbumTracklist) return
		isUpdatingAlbumTracklist = true

		try {
			const tracklists = Array.from(
				document.querySelectorAll<HTMLElement>(
					'.main-trackList-trackList.main-trackList-indexable, main [role="grid"]:not([aria-colcount="1"])'
				)
			).filter(isTracklistGrid)
			if (tracklists.length === 0) return

			const activeCols = getActiveExtraColumns('album')

			for (const tracklistContainer of tracklists) {
				if (activeCols.length === 0) {
					clearTracklistExtraColumns(tracklistContainer)
					continue
				}

				const headerRow = tracklistContainer.querySelector<HTMLElement>(
					'.main-trackList-trackListHeaderRow, [role="row"][aria-rowindex="1"], [role="row"]:has([role="columnheader"])'
				)
				if (!headerRow) continue

				const nativeHeaders = getHeaderColumnElements(headerRow).filter(
					(el) =>
						!el.classList.contains('sp-extra-col-header') &&
						!el.classList.contains('boxsmix-album-col-header')
				)
				const endHeaderCell =
					headerRow.querySelector<HTMLElement>(
						'.main-trackList-rowSectionEnd'
					) ?? nativeHeaders[nativeHeaders.length - 1]

				syncHeaderExtraColumns(
					tracklistContainer,
					headerRow,
					activeCols,
					endHeaderCell,
					'album'
				)
				const layout = applyTracklistGridLayout(
					tracklistContainer,
					headerRow,
					'album'
				)
				syncTracklistBodyRows(tracklistContainer, headerRow, activeCols, layout)
				loadMetadata(tracklistContainer)
			}
		} finally {
			isUpdatingAlbumTracklist = false
		}
	}

	function ensureArtistSyntheticHeader(tracklistContainer: HTMLElement) {
		tracklistContainer
			.querySelectorAll(
				'.boxsmix-artist-header-wrapper:not(.sp-artist-header-wrapper)'
			)
			.forEach((el) => el.remove())
		const sampleRow = tracklistContainer.querySelector(
			'.main-trackList-trackListRow'
		)
		const sampleContainer = sampleRow
			? sampleRow.children.length === 1 &&
				sampleRow.firstElementChild?.querySelector('[role="gridcell"]')
				? sampleRow.firstElementChild
				: sampleRow
			: null
		const hasNativePlays = sampleContainer
			? Array.from(
					sampleContainer.querySelectorAll(
						':scope > .main-trackList-rowSectionVariable:not(.sp-extra-col-cell):not(.boxsmix-data-column):not(.boxsmix-second-data-column):not(.boxsmix-artist-col)'
					) as ArrayLike<HTMLElement>
				).some(isColElVisible)
			: true

		const createPlaysCol = () => {
			const playsCol = document.createElement('div')
			playsCol.className = 'main-trackList-rowSectionVariable'
			playsCol.dataset.spArtistPlays = 'true'
			playsCol.setAttribute('role', 'columnheader')
			playsCol.innerHTML =
				'<span class="encore-text-body-small sp-artist-plays-hdr">Plays</span>'
			playsCol.appendChild(createExtraColumnResizer())
			return playsCol
		}

		let headerWrapper = tracklistContainer.querySelector(
			'.sp-artist-header-wrapper'
		)
		if (!headerWrapper) {
			headerWrapper = document.createElement('div')
			headerWrapper.className =
				'main-trackList-trackListHeader sp-artist-header-wrapper boxsmix-artist-header-wrapper'

			const headerRowEl = document.createElement('div')
			headerRowEl.className =
				'main-trackList-trackListHeaderRow main-trackList-trackListRowGrid sp-artist-header-row'
			headerRowEl.setAttribute('role', 'row')
			headerRowEl.setAttribute('aria-rowindex', '1')

			const idxCol = document.createElement('div')
			idxCol.className = 'main-trackList-rowSectionIndex'
			idxCol.setAttribute('role', 'columnheader')
			idxCol.innerHTML = '<div>#</div>'

			const titleCol = document.createElement('div')
			titleCol.className = 'main-trackList-rowSectionStart'
			titleCol.setAttribute('role', 'columnheader')
			titleCol.innerHTML =
				'<span class="encore-text-body-small standalone-ellipsis-one-line" style="color:inherit;padding-inline-end:12px;">Title</span>'
			titleCol.appendChild(createExtraColumnResizer())

			const durCol = document.createElement('div')
			durCol.className = 'main-trackList-rowSectionEnd'
			durCol.setAttribute('role', 'columnheader')
			durCol.innerHTML =
				'<div aria-label="Duration" class="main-trackList-column main-trackList-durationHeader"><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true" style="display:block;"><path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8z"></path><path d="M8 3.25a.75.75 0 0 1 .75.75v3.25H11a.75.75 0 0 1 0 1.5H7.25V4A.75.75 0 0 1 8 3.25z"></path></svg></div>'

			headerRowEl.appendChild(idxCol)
			headerRowEl.appendChild(titleCol)
			if (hasNativePlays) headerRowEl.appendChild(createPlaysCol())
			headerRowEl.appendChild(durCol)
			headerWrapper.appendChild(headerRowEl)

			const rootlistWrapper = tracklistContainer.querySelector(
				'.main-rootlist-wrapper'
			)
			if (rootlistWrapper) {
				tracklistContainer.insertBefore(headerWrapper, rootlistWrapper)
			} else tracklistContainer.prepend(headerWrapper)
			return headerRowEl
		}

		const headerRowEl = headerWrapper.querySelector<HTMLElement>(
			'.sp-artist-header-row'
		)
		if (headerRowEl) {
			const existingPlays = headerRowEl.querySelector(
				'[data-sp-artist-plays="true"]'
			)
			if (hasNativePlays && !existingPlays) {
				const titleCol = headerRowEl.querySelector(
					'.main-trackList-rowSectionStart'
				)
				if (titleCol?.nextSibling) {
					headerRowEl.insertBefore(createPlaysCol(), titleCol.nextSibling)
				} else headerRowEl.appendChild(createPlaysCol())
			} else if (!hasNativePlays && existingPlays) {
				existingPlays.remove()
			}
		}
		return headerRowEl
	}

	function updateArtistTracklist() {
		const currentUri = getCurrentUri()
		if (!currentUri || !isArtist(currentUri)) return
		if (isUpdatingArtistTracklist) return
		isUpdatingArtistTracklist = true

		try {
			const pathname = getPathname() ?? ''
			const isDiscographyPage = pathname.includes('/discography')
			const activeCols = getActiveExtraColumns('artist')

			let containers: Array<HTMLElement> = []
			if (isDiscographyPage) {
				containers = Array.from(
					document.querySelectorAll<HTMLElement>(
						'main .main-trackList-trackList, main [role="grid"]:not([aria-colcount="1"])'
					)
				).filter(isTracklistGrid)
			} else {
				let popularGrid: HTMLElement | null = null
				const popularHeading = Array.from(
					document.querySelectorAll<HTMLElement>('main h2, section h2')
				).find((h2) => h2.textContent.trim().toLowerCase() === 'popular')
				if (popularHeading) {
					const section =
						popularHeading.closest('section') ??
						popularHeading.parentElement?.parentElement ??
						popularHeading.parentElement
					popularGrid =
						section?.querySelector<HTMLElement>(
							'.main-trackList-trackList, [role="grid"]:not([aria-colcount="1"])'
						) ?? null
				}
				popularGrid ??= document.querySelector<HTMLElement>(
					'div.main-trackList-trackList[aria-label="popular tracks" i], .main-trackList-trackList.main-trackList-indexable, main [role="grid"]:not([aria-colcount="1"])'
				)
				if (popularGrid && isTracklistGrid(popularGrid)) {
					containers.push(popularGrid)
				}
			}

			if (containers.length === 0) return

			for (const tracklistContainer of containers) {
				if (activeCols.length === 0) {
					clearTracklistExtraColumns(tracklistContainer)
					continue
				}

				const nativeHeaderRow = tracklistContainer.querySelector<HTMLElement>(
					'.main-trackList-trackListHeaderRow:not(.sp-artist-header-row), [role="row"]:not(.sp-artist-header-row):has([role="columnheader"])'
				)
				let headerRow
				if (nativeHeaderRow) {
					tracklistContainer
						.querySelectorAll(
							'.sp-artist-header-wrapper, .boxsmix-artist-header-wrapper'
						)
						.forEach((el) => el.remove())
					headerRow = nativeHeaderRow
				} else {
					headerRow = ensureArtistSyntheticHeader(tracklistContainer)
				}
				if (!headerRow) continue

				const nativeHeaders = getHeaderColumnElements(headerRow).filter(
					(el) =>
						!el.classList.contains('sp-extra-col-header') &&
						!el.classList.contains('boxsmix-artist-col-header')
				)
				const endHeaderCell =
					headerRow.querySelector('.main-trackList-rowSectionEnd') ??
					nativeHeaders[nativeHeaders.length - 1]

				syncHeaderExtraColumns(
					tracklistContainer,
					headerRow,
					activeCols,
					endHeaderCell,
					'artist'
				)
				const layout = applyTracklistGridLayout(
					tracklistContainer,
					headerRow,
					'artist'
				)
				syncTracklistBodyRows(tracklistContainer, headerRow, activeCols, layout)
				loadMetadata(tracklistContainer)
			}
		} finally {
			isUpdatingArtistTracklist = false
		}
	}

	function resetExtraColumnWidths(context?: ColumnContext) {
		if (!context) {
			settings.widths = { layouts: {}, cols: {} }
		} else {
			for (const k of Object.keys(settings.widths.layouts)) {
				if (k.startsWith(`${context}|`)) delete settings.widths.layouts[k]
			}
			for (const k of Object.keys(settings.widths.cols)) {
				if (k.startsWith(`${context}:`)) delete settings.widths.cols[k]
			}
		}
		saveExtraColumnWidthsDebounced()
		document.querySelectorAll<HTMLElement>('div[data-sp-grid]').forEach((g) => {
			layouts.delete(g)
			const hr = g.querySelector<HTMLElement>(
				'.main-trackList-trackListHeaderRow, [role="row"]:has([role="columnheader"])'
			)
			const ctx = g.getAttribute('data-sp-grid')
			if (hr && isColumnContext(ctx) && (!context || ctx === context)) {
				applyTracklistGridLayout(g, hr, ctx, true)
			}
		})
	}

	function hasCustomExtraColumnWidths(context: ColumnContext) {
		const layoutPrefix = `${context}|`
		const colPrefix = `${context}:`
		return (
			Object.keys(settings.widths.layouts).some((k) =>
				k.startsWith(layoutPrefix)
			) ||
			Object.keys(settings.widths.cols).some((k) => k.startsWith(colPrefix))
		)
	}

	function saveExtraColumnWidthsDebounced() {
		clearTimeout(widthSaveTimer)
		widthSaveTimer = setTimeout(() => {
			widthSaveTimer = undefined
			saveWidths()
		}, 250)
	}

	return {
		updateTracklist,
		updateAlbumTracklist,
		updateArtistTracklist,
		clear,
		pruneDisconnectedGrids,
		resetExtraColumnWidths,
		hasCustomExtraColumnWidths,
		flushWidths,
		cancelWidthSave,
	}
}
