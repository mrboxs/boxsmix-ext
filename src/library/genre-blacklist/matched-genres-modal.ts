import { GENRE_ALIASES_RAW } from '../data/genre-data.ts'
import {
	closeModalIcon20Svg,
	searchIconSvg,
	tagAddIconSvg,
	tagRemoveIconSvg,
} from '../icons.ts'
import { copyGenre, smallCopyIcon } from '../genre-tags/modal-ui.ts'
import {
	removeExistingOverlay,
	overlayCleanup,
	requireControl,
} from './modal-support.ts'
import type { RuleDialogDependencies } from './modal-support.ts'
import type { GenreBlacklistRule } from './settings.ts'

export function showMatchedGenresModal(
	rule: GenreBlacklistRule,
	{
		getRuleMatchedGenresSet,
		getRuleExcludedSet,
		isGenreExcludedFromRule,
		normalizeGenre,
		formatGenreTitle,
		escapeHtml,
	}: RuleDialogDependencies,
	onRuleChange?: () => void
) {
	if (!rule.name) return
	const excludedGenres = (rule.excludedGenres ??= [])
	const rawMatchesSet = getRuleMatchedGenresSet(rule, true)
	for (const excluded of excludedGenres) {
		const ex = excluded.toLowerCase().trim()
		if (ex) rawMatchesSet.add(ex)
	}
	const rawMatches = Array.from(rawMatchesSet)
	const rawTarget = rule.name.toLowerCase().trim()
	const normTarget = normalizeGenre(rawTarget)
	const ruleDisplayName = formatGenreTitle(rule.name)
	const isContainsMode = (rule.mode ?? 'contains') === 'contains'

	const getMatchDetails = (name: string) => {
		const rawLower = name.toLowerCase().trim()
		const normG = normalizeGenre(rawLower)
		if (normG === normTarget || rawLower === rawTarget) {
			return {
				priority: 0,
				badgeClass: 'mg-badge-exact',
				badgeLabel: 'Exact Match',
				badgeTooltip: `Exact match for your target genre "${ruleDisplayName}"`,
			}
		}
		if (
			isContainsMode &&
			(rawLower.includes(rawTarget) ||
				normG.includes(normTarget) ||
				!rule.expandSubgenres)
		) {
			return {
				priority: 1,
				badgeClass: 'mg-badge-contains',
				badgeLabel: 'Contains',
				badgeTooltip: rawLower.includes(rawTarget)
					? `Included because Match Mode is set to "Contains" (tag contains "${ruleDisplayName}")`
					: `Included because Match Mode is set to "Contains" (matches variant of "${ruleDisplayName}")`,
			}
		}
		return {
			priority: 2,
			badgeClass: 'mg-badge-related',
			badgeLabel: 'Related Style',
			badgeTooltip: `Included because "Include Related Styles" is enabled (subgenre or related style of "${ruleDisplayName}")`,
		}
	}

	const sortedData = rawMatches
		.map((name) => {
			const details = getMatchDetails(name)
			return {
				name,
				title: formatGenreTitle(name),
				...details,
			}
		})
		.toSorted((a, b) => {
			if (a.priority !== b.priority) return a.priority - b.priority
			return a.title.localeCompare(b.title)
		})

	removeExistingOverlay('boxsmix-matched-genres-overlay')

	const overlay = document.createElement('div')
	overlay.id = 'boxsmix-matched-genres-overlay'
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0, 0, 0, 0.75); z-index: 1000005; display: flex; justify-content: center; align-items: center; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); opacity: 0; transition: opacity 0.2s ease;`

	const modal = document.createElement('div')
	modal.className = 'boxsmix-modal-container boxsmix-font-scope'
	modal.style.cssText = `box-sizing: border-box !important; position: relative !important; width: min(560px, 94vw) !important; max-width: 560px !important; min-width: min(320px, 94vw) !important; min-height: 0 !important; max-height: min(620px, 86vh) !important; border-radius: 24px; overflow: hidden; background-color: #181818 !important; color: #fff; border: 2px solid #282828; display: flex; flex-direction: column; box-shadow: 0 16px 48px rgba(0,0,0,0.65);`

	const shadowRoot = modal.attachShadow({ mode: 'open' })
	const ITEM_HEIGHT = 38
	let currentVisible = [...sortedData]
	const renderedElements = new Map<number, Element>()
	let lastStartIndex = -1
	let lastEndIndex = -1

	shadowRoot.innerHTML = `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
        *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        .mg-header { padding: 22px 24px 12px; display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #282828; flex-shrink: 0; }
        .mg-title-wrap { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
        .mg-title { margin: 0; font-size: 20px; font-weight: 700; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .mg-subtitle { font-size: 12px; color: #888; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .mg-close-btn { background: transparent; border: none; color: #888; cursor: pointer; padding: 4px; display: flex; align-items: center; justify-content: center; border-radius: 50%; transition: all 0.15s ease; flex-shrink: 0; }
        .mg-close-btn:hover { color: #fff; background: rgba(255, 255, 255, 0.08); }
        .mg-toolbar { display: flex; align-items: center; gap: 8px; padding: 10px 24px; border-bottom: 1px solid #282828; background: rgba(0,0,0,0.15); flex-shrink: 0; }
        .mg-search-wrap { position: relative; flex: 1; display: flex; align-items: center; }
        .mg-search-wrap svg { position: absolute; left: 10px; width: 14px; height: 14px; fill: rgba(255,255,255,0.4); pointer-events: none; }
        .mg-search-input { width: 100%; background: #222; border: 1px solid #333; border-radius: 8px; padding: 7px 28px 7px 32px; color: #fff; font-size: 13px; outline: none; transition: border-color 0.15s ease; }
        .mg-search-input:focus { border-color: #555; background: #262626; }
        .mg-search-clear { position: absolute; right: 8px; background: none; border: none; color: rgba(255,255,255,0.5); cursor: pointer; font-size: 18px; padding: 0; }
        .mg-search-clear:hover { color: #fff; }
        .mg-content { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; position: relative; padding: 10px 16px 20px 16px; scrollbar-width: auto !important; scrollbar-color: auto !important; will-change: scroll-position; }
        .mg-content::-webkit-scrollbar { width: 4px !important; }
        .mg-content::-webkit-scrollbar-track { background: transparent !important; margin-bottom: 12px !important; }
        .mg-content::-webkit-scrollbar-button:vertical:start:decrement { display: none !important; }
        .mg-content::-webkit-scrollbar-button:vertical:end:increment { display: block !important; height: 12px !important; background: transparent !important; border: none !important; }
        .mg-content::-webkit-scrollbar-thumb { background-color: rgba(255, 255, 255, 0.15) !important; border-radius: 4px !important; }
        .mg-content::-webkit-scrollbar-thumb:hover { background-color: rgba(255, 255, 255, 0.28) !important; }
        .mg-list-wrap { position: relative; width: 100%; min-height: 100%; contain: layout; }
        .is-scrolling .mg-row { pointer-events: none !important; }
        .mg-row { position: absolute; left: 0; width: 100%; height: 34px; box-sizing: border-box; display: flex; align-items: center; gap: 10px; padding: 0 74px 0 8px; border-radius: 6px; background: transparent; border: 1px solid transparent; transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease; user-select: none; }
        .mg-row:hover { background: rgba(255, 255, 255, 0.08); border-color: rgba(255, 255, 255, 0.12); }
        .mg-row.is-excluded { opacity: 0.6; background: rgba(233, 20, 41, 0.05); }
        .mg-row.is-excluded .mg-title-cell { text-decoration: line-through; color: #aaa; }
        .mg-rank { width: 32px; text-align: right; font-size: 12px; font-weight: 600; color: rgba(255, 255, 255, 0.35); flex-shrink: 0; font-variant-numeric: tabular-nums; }
        .mg-title-cell { font-size: 13px; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 0; }
        .mg-badge { font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 10px; flex-shrink: 0; text-transform: uppercase; letter-spacing: 0.3px; cursor: help; }
        .mg-badge-exact { background: rgba(30, 215, 96, 0.14); color: #1ed760; border: 1px solid rgba(30, 215, 96, 0.3); }
        .mg-badge-contains { background: rgba(50, 190, 240, 0.14); color: #45c8f5; border: 1px solid rgba(50, 190, 240, 0.3); }
        .mg-badge-related { background: rgba(180, 140, 255, 0.14); color: #c49bff; border: 1px solid rgba(180, 140, 255, 0.3); }
        .mg-badge-excluded { background: rgba(233, 20, 41, 0.16); color: #ff6b6b; border: 1px solid rgba(233, 20, 41, 0.35); }
        .mg-excl-btn { position: absolute; right: 36px; top: 0; bottom: 0; width: 34px; height: 100%; background: transparent; border: none; color: rgba(255,255,255,0.45); cursor: pointer; padding: 0; display: flex; align-items: center; justify-content: center; transition: all 0.15s ease; flex-shrink: 0; }
        .mg-row:hover .mg-excl-btn { color: rgba(255,255,255,0.85); }
        .mg-excl-btn:hover { background: rgba(233, 20, 41, 0.18) !important; color: #ff6b6b !important; }
        .mg-row.is-excluded .mg-excl-btn { color: #1ed760; }
        .mg-row.is-excluded .mg-excl-btn:hover { background: rgba(30, 215, 96, 0.18) !important; color: #3be377 !important; }
        .mg-copy-btn { position: absolute; right: 0; top: 0; bottom: 0; width: 36px; height: 100%; background: transparent; border: none; color: rgba(255,255,255,0.4); cursor: pointer; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 0 6px 6px 0; transition: all 0.15s ease; flex-shrink: 0; }
        .mg-row:hover .mg-copy-btn { color: rgba(255,255,255,0.8); }
        .mg-copy-btn:hover { background: rgba(255,255,255,0.15) !important; color: #fff !important; }
        .mg-empty { text-align: center; color: #777; font-size: 13px; padding: 32px 20px; }
      </style>
      <div class="mg-header">
        <div class="mg-title-wrap">
          <h2 class="mg-title">Matched Genres: ${escapeHtml(formatGenreTitle(rule.name))}</h2>
          <div class="mg-subtitle">
            <span>${rule.mode === 'exact' ? 'Exact Tag' : 'Contains'}</span>
            <span>•</span>
            <span>${rule.expandSubgenres ? 'Related Styles Included' : 'No Related Styles'}</span>
            <span>•</span>
            <span id="mgTotalCountBadge"></span>
          </div>
        </div>
        <button id="mgCloseBtn" class="mg-close-btn" title="Close">${closeModalIcon20Svg}</button>
      </div>
      <div class="mg-toolbar">
        <div class="mg-search-wrap">
          ${searchIconSvg}
          <input type="text" id="mgSearchInput" class="mg-search-input" placeholder="Search within matched genres...">
          <button id="mgSearchClear" class="mg-search-clear" style="display: none;">&times;</button>
        </div>
      </div>
      <div style="padding: 7px 24px; font-size: 11px; font-weight: 500; color: rgba(255, 255, 255, 0.45); text-align: center; background: rgba(255, 255, 255, 0.02); border-bottom: 1px solid #282828; flex-shrink: 0; letter-spacing: 0.1px;">
        Click the <span style="color: rgba(255, 255, 255, 0.85); font-weight: 700;">&minus;</span> / <span style="color: rgba(255, 255, 255, 0.85); font-weight: 700;">+</span> button on any genre row to exclude (whitelist) or re-include it for this rule.
      </div>
      <div class="mg-content" id="mgContent">
        <div class="mg-list-wrap" id="mgListWrap"></div>
      </div>
    `

	document.body.appendChild(overlay)
	overlay.appendChild(modal)
	requestAnimationFrame(() => {
		overlay.style.opacity = '1'
	})

	const contentArea = requireControl<HTMLElement>(shadowRoot, '#mgContent')
	const listWrap = requireControl<HTMLElement>(shadowRoot, '#mgListWrap')
	const searchInput = requireControl<HTMLInputElement>(
		shadowRoot,
		'#mgSearchInput'
	)
	const searchClear = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#mgSearchClear'
	)
	const closeBtn = requireControl<HTMLButtonElement>(shadowRoot, '#mgCloseBtn')
	const countBadge = requireControl<HTMLElement>(
		shadowRoot,
		'#mgTotalCountBadge'
	)
	const canToggleExclusion = sortedData.length > 1

	const updateHeaderCount = () => {
		const exSet = getRuleExcludedSet(rule)
		let activeCount = 0
		let exCount = 0
		for (const { name } of currentVisible) {
			if (isGenreExcludedFromRule(name, rule, exSet)) exCount++
			else activeCount++
		}
		countBadge.textContent =
			exCount > 0
				? `${activeCount} active (${exCount} excluded)`
				: `${activeCount} matched`
	}

	const getRowHtml = (item: (typeof sortedData)[number], idx: number) => {
		const topPx = idx * ITEM_HEIGHT
		const isExcluded = isGenreExcludedFromRule(item.name, rule)
		const badgeClass = isExcluded ? 'mg-badge-excluded' : item.badgeClass
		const badgeLabel = isExcluded ? 'Excluded' : item.badgeLabel
		const badgeTooltip = isExcluded
			? 'Excluded exception — tracks with this tag will never be skipped by this rule'
			: item.badgeTooltip
		const isPrimaryTarget = item.priority === 0
		const exclBtnHtml =
			(!isPrimaryTarget && canToggleExclusion) || isExcluded
				? `<button class="mg-excl-btn" title="${isExcluded ? 'Re-include in rule' : 'Exclude from rule (allow this genre)'}">${isExcluded ? tagAddIconSvg : tagRemoveIconSvg}</button>`
				: ''
		return `
        <div class="mg-row ${isExcluded ? 'is-excluded' : ''}" data-idx="${idx}" data-genre="${escapeHtml(item.title)}" data-raw-genre="${escapeHtml(item.name)}" style="top: ${topPx}px;">
          <span class="mg-rank">${idx + 1}.</span>
          <span class="mg-title-cell" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</span>
          <span class="mg-badge ${badgeClass}" title="${escapeHtml(badgeTooltip)}">${badgeLabel}</span>
          ${exclBtnHtml}
          <button class="mg-copy-btn" title="Copy genre">${smallCopyIcon}</button>
        </div>
      `
	}

	const renderVisibleGenres = (forceRebind = false) => {
		if (!modal.isConnected || currentVisible.length === 0) return
		const scrollTop = contentArea.scrollTop
		const clientHeight = contentArea.clientHeight || 450
		const buffer = 25
		const startIndex = Math.max(0, Math.floor(scrollTop / ITEM_HEIGHT) - buffer)
		const endIndex = Math.min(
			currentVisible.length - 1,
			Math.ceil((scrollTop + clientHeight) / ITEM_HEIGHT) + buffer
		)

		if (
			!forceRebind &&
			startIndex === lastStartIndex &&
			endIndex === lastEndIndex
		) {
			return
		}
		lastStartIndex = startIndex
		lastEndIndex = endIndex

		if (forceRebind) {
			renderedElements.clear()
			listWrap.innerHTML = ''
		}

		const newIndices = new Set<number>()
		for (let i = startIndex; i <= endIndex; i++) newIndices.add(i)

		for (const [idx, el] of renderedElements.entries()) {
			if (!newIndices.has(idx)) {
				el.remove()
				renderedElements.delete(idx)
			}
		}

		let htmlToAppend = ''
		const addedIndices: Array<number> = []
		for (let i = startIndex; i <= endIndex; i++) {
			if (!renderedElements.has(i)) {
				htmlToAppend += getRowHtml(currentVisible[i], i)
				addedIndices.push(i)
			}
		}

		if (htmlToAppend) {
			listWrap.insertAdjacentHTML('beforeend', htmlToAppend)
			const children = listWrap.children
			for (
				let i = children.length - addedIndices.length;
				i < children.length;
				i++
			) {
				const child = children[i] as HTMLElement
				if (child.dataset.idx !== undefined) {
					renderedElements.set(Number(child.dataset.idx), child)
				}
			}
		}
	}

	const updateFilter = () => {
		renderedElements.clear()
		lastStartIndex = -1
		lastEndIndex = -1
		listWrap.innerHTML = ''
		const q = searchInput.value.trim().toLowerCase()
		searchClear.style.display = q ? 'block' : 'none'
		const aliasMatchedCanonicals = new Set<string>()
		if (q) {
			for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
				if (aliases.some((a) => a.includes(q))) {
					aliasMatchedCanonicals.add(normalizeGenre(canonical))
				}
			}
		}
		currentVisible = q
			? sortedData.filter(
					(g) =>
						g.name.includes(q) ||
						g.title.toLowerCase().includes(q) ||
						aliasMatchedCanonicals.has(normalizeGenre(g.name))
				)
			: sortedData
		updateHeaderCount()

		if (currentVisible.length === 0) {
			listWrap.innerHTML = `<div class="mg-empty">No matched genres found for "${escapeHtml(q)}"</div>`
			listWrap.style.height = 'auto'
			return
		}

		listWrap.style.height = `${currentVisible.length * ITEM_HEIGHT}px`
		contentArea.scrollTop = 0
		renderVisibleGenres()
	}

	let scrollTicking = false
	let scrollEndTimer: ReturnType<typeof setTimeout> | undefined
	contentArea.addEventListener(
		'scroll',
		() => {
			if (!contentArea.classList.contains('is-scrolling')) {
				contentArea.classList.add('is-scrolling')
			}
			clearTimeout(scrollEndTimer)
			scrollEndTimer = setTimeout(() => {
				contentArea.classList.remove('is-scrolling')
			}, 120)

			if (!scrollTicking) {
				window.requestAnimationFrame(() => {
					try {
						renderVisibleGenres()
					} finally {
						scrollTicking = false
					}
				})
				scrollTicking = true
			}
		},
		{ passive: true }
	)

	const onResize = () => {
		if (!modal.isConnected) {
			window.removeEventListener('resize', onResize)
			return
		}
		renderVisibleGenres()
	}
	window.addEventListener('resize', onResize, { passive: true })

	let searchRaf: number | undefined
	searchInput.addEventListener('input', () => {
		if (searchRaf) cancelAnimationFrame(searchRaf)
		searchRaf = requestAnimationFrame(updateFilter)
	})
	searchClear.addEventListener('click', () => {
		if (searchRaf) cancelAnimationFrame(searchRaf)
		searchInput.value = ''
		updateFilter()
		searchInput.focus()
	})

	contentArea.addEventListener('click', (e) => {
		const exclBtn = (e.target as HTMLElement).closest<HTMLElement>(
			'.mg-excl-btn'
		)
		if (exclBtn) {
			const row = exclBtn.closest<HTMLElement>('.mg-row')
			const rawGenre = (row?.dataset.rawGenre ?? '').toLowerCase().trim()
			if (!rawGenre) return
			const normRaw = normalizeGenre(rawGenre)
			const existingIdx = excludedGenres.findIndex((ex) => {
				const cleanEx = ex.toLowerCase().trim()
				return cleanEx === rawGenre || normalizeGenre(cleanEx) === normRaw
			})
			if (existingIdx !== -1) {
				excludedGenres.splice(existingIdx, 1)
			} else if (normRaw !== normTarget) {
				excludedGenres.push(rawGenre)
			}
			updateHeaderCount()
			renderVisibleGenres(true)
			onRuleChange?.()
			return
		}

		const copyBtn = (e.target as HTMLElement).closest<HTMLElement>(
			'.mg-copy-btn'
		)
		if (!copyBtn) return
		e.stopPropagation()
		const row = copyBtn.closest<HTMLElement>('.mg-row')
		const genre = row?.dataset.genre
		if (!genre) return
		copyGenre(copyBtn, genre, '#1ed760')
	})

	let isClosing = false
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			e.preventDefault()
			e.stopPropagation()
			closeModal()
		}
	}
	document.addEventListener('keydown', onKeyDown, true)

	overlayCleanup.set(overlay, () => {
		document.removeEventListener('keydown', onKeyDown, true)
		window.removeEventListener('resize', onResize)
		clearTimeout(scrollEndTimer)
		if (searchRaf) cancelAnimationFrame(searchRaf)
	})

	const closeModal = () => {
		if (isClosing) return
		isClosing = true
		overlayCleanup.get(overlay)?.()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}

	closeBtn.addEventListener('click', closeModal)

	updateHeaderCount()
	if (sortedData.length === 0) {
		listWrap.innerHTML =
			'<div class="mg-empty">No genres in the catalog matched this rule.</div>'
		listWrap.style.height = 'auto'
	} else {
		listWrap.style.height = `${sortedData.length * ITEM_HEIGHT}px`
		renderVisibleGenres()
	}
}
