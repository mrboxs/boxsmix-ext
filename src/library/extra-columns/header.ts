import { viewSortArrowAscSvg, viewSortArrowDescSvg } from './icons.ts'
import type { ExtraColumnType } from './settings.ts'

type SortHeaderState = {
	sortable: boolean
	active?: { slot: string; colType: ExtraColumnType; dir: 'ASC' | 'DESC' }
	loading?: { slot: string; spinnerVisible: boolean }
}
type ColumnHeader = HTMLElement & { _spHdrUnlockCancel?: (() => void) | null }

export function syncPlaylistViewSortHeaders(
	{
		sortable: isSortable,
		active: activeSort,
		loading: loadingJob,
	}: SortHeaderState,
	root: ParentNode = document
) {
	const headers = root.querySelectorAll<HTMLElement>(
		'.sp-extra-col-header[data-sp-col-id], .boxsmix-column[data-sp-slot], .boxsmix-second-column[data-sp-slot]'
	)
	headers.forEach((col) => {
		const slot = col.dataset.spColId ?? col.dataset.spSlot
		const colType = col.dataset.spColType
		col.classList.toggle('sp-sortable-col', isSortable)
		const isLoading = !!(
			loadingJob &&
			loadingJob.slot === slot &&
			loadingJob.spinnerVisible
		)
		col.classList.toggle('sp-col-loading', isLoading)
		const isActive = !!(
			activeSort &&
			activeSort.slot === slot &&
			activeSort.colType === colType &&
			!isLoading
		)
		const nextAriaSort = isActive
			? activeSort.dir === 'ASC'
				? 'ascending'
				: 'descending'
			: 'none'
		if (col.getAttribute('aria-sort') !== nextAriaSort) {
			col.setAttribute('aria-sort', nextAriaSort)
		}
		const arrowEl = col.querySelector<HTMLElement>('.boxsmix-sort-arrow')
		let arrowChanged = false
		if (arrowEl) {
			const expectedArrow = isActive
				? activeSort.dir === 'ASC'
					? viewSortArrowAscSvg
					: viewSortArrowDescSvg
				: ''
			if (arrowEl.innerHTML !== expectedArrow) {
				arrowEl.innerHTML = expectedArrow
				arrowChanged = true
			}
		}
		if (
			arrowChanged &&
			(isLoading ||
				col.classList.contains('sp-col-menu-open') ||
				col.matches(':hover'))
		) {
			syncExtraColHeaderHoverLock(col, false, true)
			syncExtraColHeaderHoverLock(col, true)
		} else {
			syncExtraColHeaderHoverLock(col, isLoading)
		}
		const menuBtn = col.querySelector<HTMLElement>('.boxsmix-col-menu-btn')
		if (menuBtn) {
			if (!isLoading && menuBtn.classList.contains('sp-col-aborting')) {
				menuBtn.classList.remove('sp-col-aborting')
			}
			const nextLabel = isLoading ? 'Cancel sort' : 'Change column'
			if (menuBtn.getAttribute('aria-label') !== nextLabel) {
				menuBtn.setAttribute('aria-label', nextLabel)
			}
			const nextTitle = isLoading ? 'Cancel sort' : ''
			if (menuBtn.title !== nextTitle) menuBtn.title = nextTitle
		}
	})
}

export function syncExtraColHeaderHoverLock(
	headerCol: ColumnHeader,
	shouldLock: boolean,
	forceUnlock = false,
	deferFade = !forceUnlock
) {
	if (headerCol._spHdrUnlockCancel) {
		headerCol._spHdrUnlockCancel()
		headerCol._spHdrUnlockCancel = null
	}
	if (!shouldLock) {
		const isBusy = () =>
			headerCol.classList.contains('sp-col-menu-open') ||
			headerCol.classList.contains('sp-col-loading') ||
			headerCol.matches(':hover')
		if (!forceUnlock && isBusy()) return
		const unlockNow = () => {
			headerCol.classList.remove('sp-hdr-tight-hover')
			headerCol.style.removeProperty('--sp-hdr-lock-left')
		}
		if (!deferFade || !headerCol.classList.contains('sp-hdr-tight-hover')) {
			unlockNow()
			return
		}
		const menuBtn = headerCol.querySelector<HTMLButtonElement>(
			'.boxsmix-col-menu-btn'
		)
		if (!menuBtn || parseFloat(getComputedStyle(menuBtn).opacity) <= 0.01) {
			unlockNow()
			return
		}
		const finish = () => {
			if (headerCol._spHdrUnlockCancel) {
				headerCol._spHdrUnlockCancel()
				headerCol._spHdrUnlockCancel = null
			}
			if (isBusy()) return
			unlockNow()
		}
		const onEnd = (e: TransitionEvent) => {
			if (e.target === menuBtn && e.propertyName === 'opacity') finish()
		}
		menuBtn.addEventListener('transitionend', onEnd)
		const timer = setTimeout(finish, 180)
		headerCol._spHdrUnlockCancel = () => {
			clearTimeout(timer)
			menuBtn.removeEventListener('transitionend', onEnd)
		}
		return
	}
	if (
		!headerCol.classList.contains('sp-sortable-col') ||
		headerCol.classList.contains('sp-hdr-tight-hover')
	) {
		return
	}
	const wrap = headerCol.querySelector('.boxsmix-col-header-wrap')
	const btn = headerCol.querySelector('.boxsmix-column-header')
	if (!wrap || !btn) return
	const wr = wrap.getBoundingClientRect()
	const br = btn.getBoundingClientRect()
	if (wr.width <= 0) return
	const isRtl = getComputedStyle(wrap).direction === 'rtl'
	const idleStart = Math.max(0, isRtl ? wr.right - br.right : br.left - wr.left)
	const idleEnd = isRtl ? wr.right - br.left : br.right - wr.left
	const align = headerCol.dataset.spAlign ?? 'center'
	if (align === 'right') {
		if (idleStart < 15.5) headerCol.classList.add('sp-hdr-tight-hover')
		return
	}
	if (idleEnd + 16 > wr.width + 0.5) {
		if (align === 'center') {
			headerCol.style.setProperty(
				'--sp-hdr-lock-left',
				`${idleStart.toFixed(2)}px`
			)
		}
		headerCol.classList.add('sp-hdr-tight-hover')
	}
}
