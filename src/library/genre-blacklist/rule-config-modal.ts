import { GENRE_ALIASES_RAW } from '../data/genre-data.ts'
import { closeModalIcon20Svg } from '../icons.ts'
import { firstNonempty } from '../track-format.ts'
import { showMatchedGenresModal } from './matched-genres-modal.ts'
import {
	removeExistingOverlay,
	overlayCleanup,
	requireControl,
} from './modal-support.ts'
import type { RuleDialogDependencies } from './modal-support.ts'
import type { GenreBlacklistRule } from './settings.ts'

export function showGenreRuleConfigModal(
	existingRule: GenreBlacklistRule,
	deps: RuleDialogDependencies,
	onSave: (rule: GenreBlacklistRule) => void,
	onDelete?: () => void,
	clickedGenreContext?: string
) {
	const {
		normalizeGenre,
		formatGenreTitle,
		escapeHtml,
		isGenreExcludedFromRule,
		getRuleMatchedGenresSet,
		getAllUniqueGenresPool,
		notify,
		confirm,
	} = deps
	removeExistingOverlay('boxsmix-genre-rule-config-overlay')
	const isEditing = Boolean(existingRule.id)
	const overlay = document.createElement('div')
	overlay.id = 'boxsmix-genre-rule-config-overlay'
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0, 0, 0, 0.7); z-index: 999999; display: flex; justify-content: center; align-items: center; backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);`

	const modal = document.createElement('div')
	modal.className = 'boxsmix-modal-container boxsmix-font-scope'
	modal.style.cssText = `box-sizing: border-box !important; position: relative !important; width: min(460px, 92vw) !important; max-width: 460px !important; min-width: min(320px, 92vw) !important; min-height: 0 !important; max-height: 90vh !important; border-radius: 24px; overflow: hidden; background-color: #181818 !important; color: #fff; border: 2px solid #282828; display: flex; flex-direction: column; box-shadow: 0 16px 48px rgba(0,0,0,0.6);`

	const shadowRoot = modal.attachShadow({ mode: 'open' })
	const currentRule: Required<GenreBlacklistRule> = {
		id:
			firstNonempty(existingRule.id) ??
			(crypto as { randomUUID?: () => string }).randomUUID?.() ??
			String(Date.now()),
		name: existingRule.name,
		mode: existingRule.mode ?? 'exact',
		expandSubgenres: existingRule.expandSubgenres ?? false,
		enabled: existingRule.enabled ?? true,
		excludedGenres: [...(existingRule.excludedGenres ?? [])],
	}

	const cleanContext = (clickedGenreContext ?? '').toLowerCase().trim()
	const showQuickExcludeBanner = Boolean(
		isEditing &&
		cleanContext &&
		normalizeGenre(cleanContext) !== normalizeGenre(currentRule.name) &&
		!isGenreExcludedFromRule(cleanContext, currentRule)
	)

	const initialMatchedCount = currentRule.name
		? getRuleMatchedGenresSet(currentRule).size
		: 0

	shadowRoot.innerHTML = `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; max-height: 90vh; }
        *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        .cfg-header { padding: 22px 24px 14px 28px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #262626; flex-shrink: 0; }
        .cfg-title { margin: 0; font-size: 20px; font-weight: 700; color: #fff; }
        .cfg-close-btn { background: transparent; border: none; color: #888; cursor: pointer; padding: 4px; display: flex; align-items: center; justify-content: center; border-radius: 50%; transition: all 0.15s ease; flex-shrink: 0; }
        .cfg-close-btn:hover { color: #fff; background: rgba(255, 255, 255, 0.08); }
        .cfg-body { padding: 16px 28px 20px; display: flex; flex-direction: column; gap: 14px; flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #555 transparent; }
        .cfg-target-group { display: flex; flex-direction: column; }
        .cfg-label { font-size: 13px; color: #b3b3b3; margin-bottom: 6px; font-weight: 600; }
        .cfg-input { width: 100%; background: #242424; border: 1px solid #333; color: #fff; padding: 10px 14px; border-radius: 8px; font-size: 14px; outline: none; transition: border-color 0.15s ease, background-color 0.15s ease; }
        .cfg-input:focus { border-color: #1ed760; background: #282828; }
        .cfg-alias-notice { margin-top: 8px; padding: 8px 12px; background: rgba(140, 180, 255, 0.07); border: 1px solid rgba(140, 180, 255, 0.22); border-radius: 8px; font-size: 12px; color: #9fc0ff; line-height: 1.45; }
        .cfg-alias-prefix { font-weight: 600; color: #bad2ff; }
        .cfg-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 2px 0; }
        .cfg-row-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .cfg-row-title { font-size: 14px; color: #fff; font-weight: 500; }
        .cfg-row-sub { font-size: 12px; color: #888; line-height: 1.3; }
        .cfg-segmented { display: inline-flex; background: #222; border: 1px solid #333; border-radius: 8px; padding: 2px; gap: 2px; flex-shrink: 0; }
        .cfg-seg-btn { background: transparent; border: none; color: #999; padding: 5px 11px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.15s ease; white-space: nowrap; }
        .cfg-seg-btn:hover:not(.is-active) { color: #ddd; background: rgba(255, 255, 255, 0.04); }
        .cfg-seg-btn.is-active { background: #333; color: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35); }
        .cfg-switch { position: relative; display: inline-block; width: 38px; height: 22px; flex-shrink: 0; }
        .cfg-switch input { opacity: 0; width: 0; height: 0; }
        .cfg-slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 22px; transition: .2s; }
        .cfg-slider:before { position: absolute; content: ""; height: 16px; width: 16px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
        .cfg-switch input:checked + .cfg-slider { background-color: #1DB954; }
        .cfg-switch input:checked + .cfg-slider:before { transform: translateX(16px); }
        .cfg-excl-box { display: flex; flex-direction: column; gap: 8px; padding-top: 14px; margin-top: 2px; border-top: 1px solid #282828; }
        .cfg-excl-header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
        .cfg-excl-meta { font-size: 11px; color: #777; }
        .cfg-excl-input-row { position: relative; display: flex; }
        .cfg-excl-input-wrap { position: relative; flex: 1; min-width: 0; display: flex; align-items: center; }
        .cfg-excl-input { width: 100%; height: 36px; background: #222; border: 1px solid #333; color: #fff; padding: 0 84px 0 12px; border-radius: 8px; font-size: 13px; outline: none; transition: border-color 0.15s ease, background-color 0.15s ease; }
        .cfg-excl-input:focus { border-color: #555; background: #262626; }
        .cfg-excl-add-btn { position: absolute; right: 4px; top: 4px; bottom: 4px; background: #2f2f2f; color: #e5e5e5; border: 1px solid #404040; padding: 0 10px; border-radius: 6px; font-size: 11.5px; font-weight: 600; cursor: pointer; transition: all 0.15s ease; }
        .cfg-excl-add-btn:hover { background: #3b3b3b; border-color: #5a5a5a; color: #fff; }
        .cfg-excl-typeahead { position: absolute; bottom: calc(100% + 4px); left: 0; right: 0; background: #242424; border: 1px solid #383838; border-radius: 8px; max-height: 180px; overflow-y: auto; z-index: 120; box-shadow: 0 -6px 20px rgba(0,0,0,0.6); display: none; scrollbar-width: thin; scrollbar-color: #555 transparent; }
        .cfg-excl-typeahead-item { padding: 7px 12px; font-size: 12px; color: #eee; cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
        .cfg-excl-typeahead-item:hover { background: #333; color: #fff; }
        .cfg-excl-item-meta { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: #ff9b9b; flex-shrink: 0; }
        .cfg-excl-item-matched { background: rgba(30, 215, 96, 0.14); color: #1ed760; border: 1px solid rgba(30, 215, 96, 0.3); padding: 1px 6px; border-radius: 6px; font-size: 10px; font-weight: 600; }
        .cfg-excl-pills { display: flex; flex-wrap: wrap; gap: 6px; max-height: 90px; overflow-y: auto; scrollbar-width: thin; }
        .cfg-excl-pill { display: inline-flex; align-items: center; gap: 5px; background: rgba(233, 20, 41, 0.14); border: 1px solid rgba(233, 20, 41, 0.35); color: #ff9b9b; border-radius: 12px; padding: 2px 8px 2px 10px; font-size: 12px; font-weight: 500; }
        .cfg-excl-pill-rm { background: none; border: none; color: #ff9b9b; cursor: pointer; font-size: 14px; line-height: 1; padding: 0 2px; display: flex; align-items: center; opacity: 0.75; }
        .cfg-excl-pill-rm:hover { opacity: 1; color: #fff; }
        .cfg-quick-excl-banner { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; background: rgba(255, 193, 7, 0.1); border: 1px solid rgba(255, 193, 7, 0.35); border-radius: 10px; font-size: 12px; color: #ffe082; }
        .cfg-quick-excl-btn { background: #1ed760; color: #000; border: none; border-radius: 14px; padding: 5px 12px; font-size: 11px; font-weight: 700; cursor: pointer; white-space: nowrap; transition: background 0.15s ease; }
        .cfg-quick-excl-btn:hover { background: #3be377; }
        .cfg-bottom-dock { background: #141414; display: flex; flex-direction: column; flex-shrink: 0; }
        .cfg-summary-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; padding: 11px 28px; background: rgba(30, 215, 96, 0.06); border-top: 1px solid rgba(30, 215, 96, 0.25); border-bottom: 1px solid rgba(30, 215, 96, 0.25); cursor: pointer; transition: background-color 0.15s ease, border-color 0.15s ease; user-select: none; }
        .cfg-summary-bar:hover:not(.is-empty) { background: rgba(30, 215, 96, 0.12); border-color: rgba(30, 215, 96, 0.4); }
        .cfg-summary-bar.is-empty { background: transparent; border-top-color: #282828; border-bottom-color: #222; cursor: default; pointer-events: none; }
        .cfg-summary-left { display: flex; align-items: center; min-width: 0; font-size: 12.5px; font-weight: 600; color: #1ed760; }
        .cfg-summary-bar.is-empty .cfg-summary-left { color: #777; font-weight: 500; }
        .cfg-summary-num { font-weight: 800; color: #3be377; }
        .cfg-summary-excl { color: #ff9b9b; font-weight: 500; margin-left: 2px; }
        .cfg-summary-action { font-size: 12px; font-weight: 700; color: #1ed760; white-space: nowrap; flex-shrink: 0; }
        .cfg-summary-bar.is-empty .cfg-summary-action { display: none; }
        .cfg-footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px; padding: 14px 28px; flex-shrink: 0; }
        .cfg-btn { padding: 8px 18px; border-radius: 20px; border: none; cursor: pointer; font-size: 13px; font-weight: 600; text-transform: uppercase; transition: all 0.15s ease; }
        .cfg-btn-sec { background: #2c2c2c; color: #fff; }
        .cfg-btn-sec:hover { background: #3d3d3d; }
        .cfg-btn-pri { background: #1ed760; color: #000; }
        .cfg-btn-pri:hover { background: #3be377; }
        .cfg-btn-del { background: transparent; border: 1px solid #e91429; color: #ff6b6b; margin-right: auto; }
        .cfg-btn-del:hover { background: rgba(233, 20, 41, 0.15); color: #fff; }
        @media (max-width: 440px) {
          .cfg-row { flex-wrap: wrap; }
          .cfg-quick-excl-banner { flex-wrap: wrap; }
        }
      </style>
      <div class="cfg-header">
        <h2 class="cfg-title">${isEditing ? 'Edit Blacklisted Genre' : 'Blacklist Genre'}</h2>
        <button id="ruleCloseBtn" class="cfg-close-btn" type="button" title="Close">${closeModalIcon20Svg}</button>
      </div>
      <div class="cfg-body">
        ${
					showQuickExcludeBanner
						? `
        <div class="cfg-quick-excl-banner">
          <span><b>"${escapeHtml(formatGenreTitle(cleanContext))}"</b> is matched by this rule.</span>
          <button id="quickExcludeContextBtn" class="cfg-quick-excl-btn" type="button">Allow "${escapeHtml(formatGenreTitle(cleanContext))}"</button>
        </div>
        `
						: ''
				}
        <div class="cfg-target-group">
          <div class="cfg-label">Genre Name / Pattern</div>
          <input type="text" id="ruleNameInput" class="cfg-input" value="${escapeHtml(currentRule.name, '')}" placeholder="e.g. k-pop, metal, nightcore">
          <div id="ruleAliasNotice" class="cfg-alias-notice" style="display: none;"></div>
        </div>
        <div class="cfg-row">
          <div class="cfg-row-text">
            <div class="cfg-row-title">Match Mode</div>
            <div id="ruleModeSubtext" class="cfg-row-sub">${currentRule.mode === 'exact' ? 'Match the exact genre tag only' : 'Match any genre tag containing this text'}</div>
          </div>
          <div class="cfg-segmented" id="ruleModeSegmented" role="group" aria-label="Match Mode">
            <button type="button" class="cfg-seg-btn ${currentRule.mode === 'exact' ? 'is-active' : ''}" data-mode="exact">Exact Tag</button>
            <button type="button" class="cfg-seg-btn ${currentRule.mode === 'contains' ? 'is-active' : ''}" data-mode="contains">Contains</button>
          </div>
        </div>
        <div class="cfg-row">
          <div class="cfg-row-text">
            <div class="cfg-row-title">Include Related Styles</div>
            <div class="cfg-row-sub">Also blocks subgenres and regional variations</div>
          </div>
          <label class="cfg-switch">
            <input type="checkbox" id="ruleExpandToggle" ${currentRule.expandSubgenres ? 'checked' : ''}>
            <span class="cfg-slider"></span>
          </label>
        </div>
        <div class="cfg-excl-box">
          <div class="cfg-excl-header">
            <div class="cfg-label" style="margin-bottom: 0;">Excluded Genres (Exceptions)</div>
            <span class="cfg-excl-meta">Tracks with these tags are never skipped</span>
          </div>
          <div class="cfg-excl-input-row">
            <div class="cfg-excl-input-wrap">
              <input type="text" id="ruleExclInput" class="cfg-excl-input" placeholder="e.g. funk rock, dream pop...">
              <button id="ruleExclAddBtn" class="cfg-excl-add-btn" type="button">+ Exclude</button>
              <div id="ruleExclTypeahead" class="cfg-excl-typeahead"></div>
            </div>
          </div>
          <div id="ruleExclPills" class="cfg-excl-pills" style="display: none;"></div>
        </div>
      </div>
      <div class="cfg-bottom-dock">
        <div id="ruleMatchBadge" class="cfg-summary-bar ${currentRule.name ? '' : 'is-empty'}" title="Click to preview and toggle matched genres">
          <div class="cfg-summary-left">
            <span id="ruleMatchText"><span class="cfg-summary-num">${initialMatchedCount}</span> library ${initialMatchedCount === 1 ? 'genre' : 'genres'} matched</span>
          </div>
          <span id="ruleMatchAction" class="cfg-summary-action">Preview & Edit ↗</span>
        </div>
        <div class="cfg-footer">
          ${isEditing && onDelete ? `<button id="ruleDeleteBtn" class="cfg-btn cfg-btn-del" type="button">Delete</button>` : ''}
          <button id="ruleCancelBtn" class="cfg-btn cfg-btn-sec" type="button">Cancel</button>
          <button id="ruleSaveBtn" class="cfg-btn cfg-btn-pri" type="button">${isEditing ? 'Save' : 'Blacklist'}</button>
        </div>
      </div>
    `

	document.body.appendChild(overlay)
	overlay.appendChild(modal)

	const nameInput = requireControl<HTMLInputElement>(
		shadowRoot,
		'#ruleNameInput'
	)
	const modeSegmented = requireControl<HTMLElement>(
		shadowRoot,
		'#ruleModeSegmented'
	)
	const modeSubtext = requireControl<HTMLElement>(
		shadowRoot,
		'#ruleModeSubtext'
	)
	const expandToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#ruleExpandToggle'
	)
	const matchBadge = requireControl<HTMLElement>(shadowRoot, '#ruleMatchBadge')
	const matchText = requireControl<HTMLElement>(shadowRoot, '#ruleMatchText')
	const matchAction = requireControl<HTMLElement>(
		shadowRoot,
		'#ruleMatchAction'
	)
	const exclInput = requireControl<HTMLInputElement>(
		shadowRoot,
		'#ruleExclInput'
	)
	const exclAddBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#ruleExclAddBtn'
	)
	const exclTypeahead = requireControl<HTMLElement>(
		shadowRoot,
		'#ruleExclTypeahead'
	)
	const exclPills = requireControl<HTMLElement>(shadowRoot, '#ruleExclPills')
	const quickExcludeBtn = shadowRoot.querySelector<HTMLButtonElement>(
		'#quickExcludeContextBtn'
	)
	const closeBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#ruleCloseBtn'
	)
	const saveBtn = requireControl<HTMLButtonElement>(shadowRoot, '#ruleSaveBtn')
	const cancelBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#ruleCancelBtn'
	)
	const deleteBtn =
		shadowRoot.querySelector<HTMLButtonElement>('#ruleDeleteBtn')
	const aliasNotice = requireControl<HTMLElement>(
		shadowRoot,
		'#ruleAliasNotice'
	)

	const getAliasesText = (rawName: string) => {
		const lower = rawName.toLowerCase().trim()
		if (!lower) return null
		const norm = normalizeGenre(lower)
		for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
			if (
				canonical === lower ||
				canonical === norm ||
				aliases.includes(lower)
			) {
				const variants = [canonical, ...aliases].filter(
					(a, i, arr) => a !== lower && arr.indexOf(a) === i
				)
				if (variants.length > 0) return variants.join(', ')
			}
		}
		return null
	}

	const renderExcludedPills = () => {
		if (currentRule.excludedGenres.length === 0) {
			exclPills.style.display = 'none'
			exclPills.innerHTML = ''
			return
		}
		exclPills.style.display = 'flex'
		exclPills.innerHTML = currentRule.excludedGenres
			.map(
				(g, idx) => `
        <span class="cfg-excl-pill" data-idx="${idx}">
          <span>${escapeHtml(formatGenreTitle(g))}</span>
          <button type="button" class="cfg-excl-pill-rm" data-idx="${idx}" title="Remove exception">&times;</button>
        </span>
      `
			)
			.join('')
	}

	const updatePreview = () => {
		currentRule.name = nameInput.value.trim()
		currentRule.expandSubgenres = expandToggle.checked
		modeSubtext.textContent =
			currentRule.mode === 'exact'
				? 'Match the exact genre tag only'
				: 'Match any genre tag containing this text'

		if (!currentRule.name) {
			matchBadge.classList.add('is-empty')
			matchText.textContent = 'Enter a genre name to preview matches'
			aliasNotice.style.display = 'none'
			return
		}

		matchBadge.classList.remove('is-empty')
		const count = getRuleMatchedGenresSet(currentRule).size
		const exCount = currentRule.excludedGenres.length
		const genreWord = count === 1 ? 'genre' : 'genres'
		matchText.innerHTML =
			exCount > 0
				? `<span class="cfg-summary-num">${count}</span> library ${genreWord} matched <span class="cfg-summary-excl">(${exCount} excluded)</span>`
				: `<span class="cfg-summary-num">${count}</span> library ${genreWord} matched`
		matchAction.textContent =
			count > 1 || exCount > 0
				? 'Preview & Edit ↗'
				: count === 1
					? 'View Match ↗'
					: 'Preview ↗'

		const aliases = getAliasesText(currentRule.name)
		if (aliases) {
			aliasNotice.innerHTML = `<span class="cfg-alias-prefix">Spelling variants auto-matched:</span> ${escapeHtml(aliases)}`
			aliasNotice.style.display = 'block'
		} else {
			aliasNotice.style.display = 'none'
		}
	}

	modeSegmented.addEventListener('click', (e) => {
		const btn = (e.target as HTMLElement).closest<HTMLElement>('.cfg-seg-btn')
		const mode = btn?.dataset.mode
		if (
			(mode !== 'exact' && mode !== 'contains') ||
			mode === currentRule.mode
		) {
			return
		}
		currentRule.mode = mode
		modeSegmented
			.querySelectorAll<HTMLElement>('.cfg-seg-btn')
			.forEach((b) => b.classList.toggle('is-active', b === btn))
		updatePreview()
	})

	const addExcludedGenre = (rawVal: string) => {
		const parts = rawVal
			.split(',')
			.map((s) => s.trim().toLowerCase())
			.filter(Boolean)
		if (parts.length === 0) return
		let changed = false
		for (const p of parts) {
			if (!isGenreExcludedFromRule(p, currentRule)) {
				currentRule.excludedGenres.push(p)
				changed = true
			}
		}
		exclInput.value = ''
		exclTypeahead.style.display = 'none'
		if (changed) {
			renderExcludedPills()
			updatePreview()
		}
	}

	exclAddBtn.addEventListener('click', () => addExcludedGenre(exclInput.value))
	exclInput.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') {
			e.preventDefault()
			addExcludedGenre(exclInput.value)
		} else if (e.key === 'Escape') {
			e.stopPropagation()
			exclTypeahead.style.display = 'none'
		}
	})

	exclInput.addEventListener('input', () => {
		const q = exclInput.value.trim().toLowerCase()
		if (!q || q.includes(',')) {
			exclTypeahead.style.display = 'none'
			return
		}
		const matchedSet = currentRule.name
			? getRuleMatchedGenresSet(currentRule, false)
			: new Set<string>()
		const sourcePool = getAllUniqueGenresPool()
		const normRuleName = normalizeGenre(currentRule.name)
		const aliasMatchMap = new Map<string, string>()
		for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
			const matchingAliases = aliases.filter((a) => a.includes(q))
			if (matchingAliases.length > 0) {
				const sortedAliases = matchingAliases.toSorted((a, b) =>
					a === q
						? -1
						: b === q
							? 1
							: a.startsWith(q)
								? -1
								: b.startsWith(q)
									? 1
									: a.length - b.length
				)
				aliasMatchMap.set(normalizeGenre(canonical), sortedAliases[0])
			}
		}

		const candidates = sourcePool
			.filter(
				(g) =>
					(g.includes(q) || aliasMatchMap.has(g)) &&
					!isGenreExcludedFromRule(g, currentRule) &&
					normalizeGenre(g) !== normRuleName
			)
			.toSorted((a, b) => {
				const aInMatched = matchedSet.has(a) ? 0 : 1
				const bInMatched = matchedSet.has(b) ? 0 : 1
				if (aInMatched !== bInMatched) return aInMatched - bInMatched
				const aEff = a.includes(q) ? a : (aliasMatchMap.get(a) ?? a)
				const bEff = b.includes(q) ? b : (aliasMatchMap.get(b) ?? b)
				const aStarts = aEff.startsWith(q) ? 0 : 1
				const bStarts = bEff.startsWith(q) ? 0 : 1
				if (aStarts !== bStarts) return aStarts - bStarts
				return aEff.length - bEff.length || a.localeCompare(b)
			})
			.slice(0, 15)

		if (candidates.length === 0) {
			exclTypeahead.style.display = 'none'
			return
		}
		exclTypeahead.innerHTML = candidates
			.map((c) => {
				const matchedAlias = !c.includes(q) ? aliasMatchMap.get(c) : null
				const isMatchedByRule = matchedSet.has(c)
				const labelHtml = matchedAlias
					? `${escapeHtml(formatGenreTitle(c))} <span style="color: #888; font-weight: 400;">(${escapeHtml(formatGenreTitle(matchedAlias))})</span>`
					: escapeHtml(formatGenreTitle(c))
				return `
        <div class="cfg-excl-typeahead-item" data-val="${escapeHtml(c)}">
          <span>${labelHtml}</span>
          <span class="cfg-excl-item-meta">${isMatchedByRule ? '<span class="cfg-excl-item-matched">Matched</span>' : ''}<span>+ Exclude</span></span>
        </div>`
			})
			.join('')
		exclTypeahead.style.display = 'block'
	})

	exclTypeahead.addEventListener('click', (e) => {
		const item = (e.target as HTMLElement).closest<HTMLElement>(
			'.cfg-excl-typeahead-item'
		)
		if (!item) return
		addExcludedGenre(item.dataset.val ?? '')
	})

	shadowRoot.addEventListener('click', (e) => {
		if (
			!(e.target as HTMLElement).closest<HTMLInputElement>(
				'.cfg-excl-input-wrap'
			)
		) {
			exclTypeahead.style.display = 'none'
		}
	})

	exclPills.addEventListener('click', (e) => {
		const rmBtn = (e.target as HTMLElement).closest<HTMLElement>(
			'.cfg-excl-pill-rm'
		)
		if (!rmBtn) return
		const idx = Number(rmBtn.dataset.idx)
		if (
			!Number.isNaN(idx) &&
			idx >= 0 &&
			idx < currentRule.excludedGenres.length
		) {
			currentRule.excludedGenres.splice(idx, 1)
			renderExcludedPills()
			updatePreview()
		}
	})

	matchBadge.addEventListener('click', () => {
		if (!currentRule.name) return
		showMatchedGenresModal(currentRule, deps, () => {
			renderExcludedPills()
			updatePreview()
		})
	})

	nameInput.addEventListener('input', updatePreview)
	nameInput.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') {
			e.preventDefault()
			saveBtn.click()
		}
	})
	expandToggle.addEventListener('change', updatePreview)
	renderExcludedPills()
	updatePreview()

	let isClosing = false
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key !== 'Escape') return
		if (exclTypeahead.style.display === 'block') {
			e.preventDefault()
			e.stopPropagation()
			exclTypeahead.style.display = 'none'
			return
		}
		if (
			document.getElementById('boxsmix-confirmation-overlay') ||
			document.getElementById('boxsmix-matched-genres-overlay') ||
			document.querySelector(".boxsmix-font-scope[style*='1000005']")
		) {
			return
		}
		e.preventDefault()
		e.stopPropagation()
		closeSelf()
	}
	document.addEventListener('keydown', onKeyDown, true)

	overlayCleanup.set(overlay, () => {
		document.removeEventListener('keydown', onKeyDown, true)
	})

	const closeSelf = () => {
		if (isClosing) return
		isClosing = true
		overlayCleanup.get(overlay)?.()
		overlay.remove()
	}

	if (quickExcludeBtn) {
		quickExcludeBtn.addEventListener('click', () => {
			if (!isGenreExcludedFromRule(cleanContext, currentRule)) {
				currentRule.excludedGenres.push(cleanContext)
			}
			onSave(currentRule)
			closeSelf()
		})
	}

	closeBtn.addEventListener('click', closeSelf)
	cancelBtn.addEventListener('click', closeSelf)

	saveBtn.addEventListener('click', () => {
		const trimmed = nameInput.value.trim().toLowerCase()
		if (!trimmed) {
			notify('Please enter a genre name.', true)
			return
		}
		if (exclInput.value.trim()) {
			addExcludedGenre(exclInput.value)
		}
		currentRule.name = trimmed
		currentRule.expandSubgenres = expandToggle.checked
		onSave(currentRule)
		closeSelf()
	})

	if (deleteBtn && onDelete) {
		deleteBtn.addEventListener('click', () => {
			void confirm({
				title: 'Delete Blacklist Rule',
				description: `Are you sure you want to remove "${escapeHtml(formatGenreTitle(currentRule.name))}" from your genre blacklist?`,
				confirmText: 'Delete',
				cancelText: 'Cancel',
			}).then((choice) => {
				if (choice !== 'confirm') return
				closeSelf()
				onDelete()
			})
		})
	}

	setTimeout(() => {
		nameInput.focus()
	}, 50)
}
