import { removeIconSVG } from '../icons.ts'
import {
	loadKeywords,
	saveKeywords,
	STORAGE_KEY_FILTER_ALBUM,
	STORAGE_KEY_FILTER_ARTIST,
	STORAGE_KEY_FILTER_TITLE,
	STORAGE_KEY_MATCH_WHOLE_WORD,
} from '../custom-filter/settings.ts'
import { firstNonempty } from '../track-format.ts'
import type { DynamicUi } from './dependencies.ts'
import { createOverlay, requiredElement } from './dialog-dom.ts'
import { readFilterPresets, STORAGE_KEY_FILTER_PRESETS } from './settings.ts'
import type { DynamicStorage } from './settings.ts'
import type { DynamicFilters, FilterRange, FilterValue } from './types.ts'
import { filterMarkup } from './filter-markup.ts'

export function showDynamicFilterModal(
	currentFilters: DynamicFilters,
	storage: DynamicStorage,
	ui: DynamicUi
) {
	const {
		createKeywordTag,
		escapeHtml,
		normalizeDateInputString,
		parseDateFilterString,
		setupDatePicker,
		setupKeywordInput,
		showConfirmationModal,
		showNotification,
		showSimpleInputModal,
	} = ui
	return new Promise<DynamicFilters | null>((resolve) => {
		const abortController = new AbortController()
		const rangeConfigs: Array<{
			base: FilterRange
			id: string
			label: string
			suffix?: string
		}> = [
			{ base: 'PlayCount', id: 'playcount', label: 'Plays' },

			{ base: 'Duration', id: 'duration', label: 'Duration', suffix: 's' },
			{ base: 'Year', id: 'year', label: 'Date' },
			{ base: 'AddedDate', id: 'addedAt', label: 'Added Date' },
			{ base: 'Popularity', id: 'popularity', label: 'Pop' },
			{ base: 'Tempo', id: 'tempo', label: 'Tempo', suffix: ' BPM' },
			{ base: 'Energy', id: 'energy', label: 'Energy', suffix: '%' },
			{ base: 'Danceability', id: 'danceability', label: 'Dance', suffix: '%' },
			{ base: 'Valence', id: 'valence', label: 'Valence', suffix: '%' },
		]

		let titleAlbumKeywords = new Set<string>()
		let artistKeywords = new Set<string>()
		let keepMatchingMode = currentFilters.keepMatchingMode ?? false
		let filterTitle =
			currentFilters.filterTitle ??
			storage.getItem(STORAGE_KEY_FILTER_TITLE) !== 'false'
		let filterAlbum =
			currentFilters.filterAlbum ??
			storage.getItem(STORAGE_KEY_FILTER_ALBUM) !== 'false'
		let filterArtist =
			currentFilters.filterArtist ??
			storage.getItem(STORAGE_KEY_FILTER_ARTIST) !== 'false'
		let matchWholeWord =
			currentFilters.matchWholeWord ??
			storage.getItem(STORAGE_KEY_MATCH_WHOLE_WORD) === 'true'

		let likedFilterMode =
			firstNonempty(currentFilters.likedFilter) ??
			(currentFilters.excludeLiked ? 'exclude' : 'all')

		let followedFilterMode =
			firstNonempty(currentFilters.followedFilter) ?? 'all'

		let isClosing = false
		const overlay = createOverlay('filter-overlay')
		overlay.className = 'boxsmix-font-scope'
		overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background-color: rgba(0, 0, 0, 0.7); z-index: 2006;
            display: flex; justify-content: center; align-items: center;
            backdrop-filter: blur(5px);
            -webkit-backdrop-filter: blur(5px);
            opacity: 0;
            transition: opacity 0.2s ease;
        `

		const modalContainer = document.createElement('div')
		modalContainer.className =
			'boxsmix-dynamic-filter-modal boxsmix-modal-container boxsmix-font-scope'
		modalContainer.style.cssText = `
            box-sizing: border-box !important;
            position: relative !important;
            z-index: 2007;
            width: min(1085px, 95vw) !important;
            max-width: 1085px !important;
            min-width: min(340px, 92vw) !important;
            min-height: 0 !important;
            max-height: 92vh !important;
            flex-shrink: 0 !important;
            display: flex;
            flex-direction: column;
            background-color: #181818 !important;
            color: var(--spice-text, #ffffff);
            border-radius: 25px;
            border: 2px solid #282828;
            box-shadow: 0 20px 50px rgba(0,0,0,0.6);
            overflow: hidden;
        `

		const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

		shadowRoot.innerHTML = filterMarkup(likedFilterMode, followedFilterMode)

		document.body.appendChild(overlay)
		overlay.appendChild(modalContainer)

		requestAnimationFrame(() => {
			overlay.style.opacity = '1'
		})

		const onDynamicFilterKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				if (
					document.getElementById('boxsmix-confirmation-overlay') ||
					document.getElementById('boxsmix-simple-input-overlay') ||
					document.querySelector('.boxsmix-simple-input-modal')
				) {
					return
				}
				const openPresetDropdown = document.querySelector<HTMLElement>(
					'.load-preset-dropdown'
				)
				if (openPresetDropdown) {
					e.preventDefault()
					e.stopPropagation()
					openPresetDropdown.remove()
					return
				}
				e.preventDefault()
				e.stopPropagation()
				closeModal(null)
			}
		}
		document.addEventListener('keydown', onDynamicFilterKeyDown, true)

		const cleanup = () => {
			abortController.abort()
			document.removeEventListener('keydown', onDynamicFilterKeyDown, true)
			document.querySelector<HTMLElement>('.load-preset-dropdown')?.remove()
		}
		overlay._cleanup = () => {
			cleanup()
			if (!isClosing) {
				isClosing = true
				resolve(null)
			}
		}

		const closeModal = (data: DynamicFilters | null) => {
			if (isClosing) return
			isClosing = true
			cleanup()
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			setTimeout(() => {
				overlay.remove()
				resolve(data)
			}, 200)
		}

		shadowRoot
			.querySelectorAll<HTMLElement>('.tooltip-container')
			.forEach((container) => {
				const tooltip = container.querySelector<HTMLElement>('.custom-tooltip')
				if (!tooltip) return

				container.addEventListener('mouseenter', () => {
					const wrapper =
						container.closest<HTMLElement>('.numeric-filters-wrapper') ??
						container.closest<HTMLElement>('.settings-wrapper') ??
						modalContainer

					const containerRect = container.getBoundingClientRect()
					const wrapperRect = wrapper.getBoundingClientRect()

					tooltip.style.visibility = 'hidden'
					tooltip.style.display = 'block'

					const minLeft = wrapperRect.left + 10
					const maxRight =
						wrapperRect.left + wrapper.clientLeft + wrapper.clientWidth - 10
					const availableWidth = Math.max(160, maxRight - minLeft)

					tooltip.style.maxWidth = `${Math.min(270, availableWidth)}px`

					const tooltipWidth = tooltip.offsetWidth || 260
					const tooltipHeight = tooltip.offsetHeight || 40

					const iconCenterX = containerRect.left + containerRect.width / 2
					let targetLeft = iconCenterX - tooltipWidth / 2

					if (targetLeft + tooltipWidth > maxRight) {
						targetLeft = maxRight - tooltipWidth
					}
					if (targetLeft < minLeft) {
						targetLeft = minLeft
					}

					const relativeLeft = targetLeft - containerRect.left
					tooltip.style.left = `${Math.round(relativeLeft)}px`

					const arrowX = iconCenterX - targetLeft
					const clampedArrow = Math.max(12, Math.min(tooltipWidth - 12, arrowX))
					tooltip.style.setProperty(
						'--arrow-left',
						`${Math.round(clampedArrow)}px`
					)

					const spaceAbove = containerRect.top - wrapperRect.top
					if (spaceAbove < tooltipHeight + 8) {
						tooltip.style.bottom = 'auto'
						tooltip.style.top = 'calc(100% + 6px)'
						tooltip.classList.add('tooltip-bottom')
					} else {
						tooltip.style.bottom = '100%'
						tooltip.style.top = 'auto'
						tooltip.classList.remove('tooltip-bottom')
					}

					tooltip.style.visibility = ''
					tooltip.style.display = ''
				})
			})

		const keywordFilterWrapper =
			shadowRoot.querySelectorAll<HTMLElement>('.settings-wrapper')[1]
		const keywordFilterToggle = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#keywordFilterToggle'
		)
		const filterModeRadios = shadowRoot.querySelectorAll<HTMLInputElement>(
			'input[name="filterMode"]'
		)
		const titleToggle = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#titleToggle'
		)
		const albumToggle = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#albumToggle'
		)
		const artistToggle = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#artistToggle'
		)
		const matchWholeWordToggle = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#matchWholeWordToggle'
		)
		const titleAlbumContainer = requiredElement<HTMLElement>(
			shadowRoot,
			'#titleAlbumKeywords'
		)
		const artistContainer = requiredElement<HTMLElement>(
			shadowRoot,
			'#artistKeywords'
		)

		const setSegmentedControl = (controlId: string, val: string) => {
			const control = shadowRoot.querySelector<HTMLElement>(`#${controlId}`)
			if (!control) return
			control
				.querySelectorAll<HTMLElement>('.segment-btn')
				.forEach((b) => b.classList.remove('active'))
			const activeBtn = control.querySelector<HTMLElement>(
				`.segment-btn[data-value="${val}"]`
			)
			if (activeBtn) activeBtn.classList.add('active')
		}

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#save-preset-btn'
		).addEventListener('click', (e) => {
			e.preventDefault()
			e.stopPropagation()

			showSimpleInputModal({
				title: 'Save Preset',
				inputLabel: 'Enter Preset Name',
				inputPlaceholder: 'Preset Name',
				onSave: async (presetName, _button, closeSaveModal) => {
					if (presetName) {
						const savedPresets = readFilterPresets(storage)

						if (Object.hasOwn(savedPresets, presetName)) {
							const confirmReplace = await showConfirmationModal({
								title: 'Replace Preset?',
								description: `A preset named "${escapeHtml(presetName)}" already exists. Do you want to replace it?`,
								confirmText: 'Replace',
								cancelText: 'Cancel',
							})

							if (confirmReplace !== 'confirm') return
						}

						const getVal = (id: string) =>
							shadowRoot.querySelector<HTMLInputElement>(`#${id}`)?.value ?? ''
						const state: DynamicFilters = {
							likedFilter: likedFilterMode,

							followedFilter: followedFilterMode,
							keywordFilterEnabled: requiredElement<HTMLInputElement>(
								shadowRoot,
								'#keywordFilterToggle'
							).checked,
							keepMatchingMode,
							filterTitle,
							filterAlbum,
							filterArtist,
							matchWholeWord,
							titleAlbumKeywords: Array.from(titleAlbumKeywords),
							artistKeywords: Array.from(artistKeywords),
							releasedWithinDays: getVal('filter-released-within'),
							addedWithinDays: getVal('filter-added-within'),
						}
						rangeConfigs.forEach((cfg) => {
							state[`min${cfg.base}`] = getVal(`filter-min-${cfg.id}`)
							state[`max${cfg.base}`] = getVal(`filter-max-${cfg.id}`)
						})

						savedPresets[presetName] = state
						storage.setItem(
							STORAGE_KEY_FILTER_PRESETS,
							JSON.stringify(savedPresets)
						)
						showNotification(`Preset saved as "${presetName}"`)
						closeSaveModal()
					} else {
						showNotification('Please enter a preset name.')
					}
				},
			})
		})

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#load-preset-btn'
		).addEventListener('click', (e) => {
			e.preventDefault()
			e.stopPropagation()

			const loadBtn = e.currentTarget as HTMLElement
			const savedPresets = readFilterPresets(storage)
			const presetNames = Object.keys(savedPresets).toReversed()

			if (presetNames.length === 0) {
				showNotification('No saved presets found.')
				return
			}

			const existingDropdown = document.querySelector<HTMLElement>(
				'.load-preset-dropdown'
			)
			if (existingDropdown) existingDropdown.remove()

			const dropdown = document.createElement('div')
			dropdown.className = 'load-preset-dropdown'
			dropdown.innerHTML = `
                <style>
                  .load-preset-dropdown { background-color: #282828; border-radius: 4px; box-shadow: 0 4px 8px rgba(0, 0, 0, 0.5); position: absolute; z-index: 3002; min-width: 180px; max-width: 250px; max-height: 200px; overflow-y: auto; }
                  .load-preset-dropdown::-webkit-scrollbar { width: 8px; }
                  .load-preset-dropdown::-webkit-scrollbar-track { background: transparent; }
                  .load-preset-dropdown::-webkit-scrollbar-thumb { background-color: #4d4d4d; border-radius: 4px; }
                  .load-preset-option { color: #fff; padding: 8px 5px 8px 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; justify-content: space-between; align-items: center; }
                  .load-preset-option:hover { background-color: #383838; }
                  .load-preset-option .remove-button { opacity: 0; transition: opacity 0.2s; cursor: pointer; padding: 4px; display: flex; align-items: center; max-width: 30px; }
                  .load-preset-option:hover .remove-button { opacity: 1; }
                  .load-preset-option-text { flex-grow: 1; overflow: hidden; text-overflow: ellipsis; font-size: 13px; }
                  .remove-icon { width: 12px; height: 12px; fill: currentColor; }
                </style>
            `

			presetNames.forEach((presetName) => {
				const option = document.createElement('div')
				option.className = 'load-preset-option'

				const optionContent = document.createElement('span')
				optionContent.className = 'load-preset-option-text'
				optionContent.textContent =
					presetName.length > 30
						? presetName.substring(0, 30) + '...'
						: presetName

				const removeButton = document.createElement('div')
				removeButton.className = 'remove-button'
				removeButton.innerHTML = removeIconSVG

				option.appendChild(optionContent)
				option.appendChild(removeButton)

				option.addEventListener('click', () => {
					const state = savedPresets[presetName]

					likedFilterMode = firstNonempty(state.likedFilter) ?? 'all'

					followedFilterMode = firstNonempty(state.followedFilter) ?? 'all'

					setSegmentedControl('liked-filter-control', likedFilterMode)
					setSegmentedControl('followed-filter-control', followedFilterMode)

					const setVal = (id: string, val: FilterValue | undefined) => {
						const el = shadowRoot.querySelector<HTMLInputElement>(`#${id}`)
						if (el) el.value = String(firstNonempty(val) ?? '')
					}
					rangeConfigs.forEach((cfg) => {
						setVal(`filter-min-${cfg.id}`, state[`min${cfg.base}`])
						setVal(`filter-max-${cfg.id}`, state[`max${cfg.base}`])
					})
					setVal('filter-released-within', state.releasedWithinDays)
					setVal('filter-added-within', state.addedWithinDays)

					keywordFilterToggle.checked = Boolean(state.keywordFilterEnabled)
					keywordFilterWrapper.classList.toggle(
						'disabled',
						!keywordFilterToggle.checked
					)

					keepMatchingMode = state.keepMatchingMode ?? false
					filterTitle = state.filterTitle ?? true
					filterAlbum = state.filterAlbum ?? true
					filterArtist = state.filterArtist ?? true
					matchWholeWord = state.matchWholeWord ?? false

					const filterModeRadiosLocal =
						shadowRoot.querySelectorAll<HTMLInputElement>(
							'input[name="filterMode"]'
						)
					filterModeRadiosLocal.forEach(
						(radio) =>
							(radio.checked =
								(keepMatchingMode && radio.value === 'keep') ||
								(!keepMatchingMode && radio.value === 'exclude'))
					)
					titleToggle.checked = filterTitle
					albumToggle.checked = filterAlbum
					artistToggle.checked = filterArtist
					matchWholeWordToggle.checked = matchWholeWord

					titleAlbumKeywords.clear()
					requiredElement(
						titleAlbumContainer,
						'.keyword-tags-container'
					).innerHTML = ''
					if (state.titleAlbumKeywords) {
						state.titleAlbumKeywords.forEach((kw) => {
							titleAlbumKeywords.add(kw)
							createKeywordTag(
								kw,
								titleAlbumContainer,
								titleAlbumKeywords,
								updateSummary
							)
						})
					}

					artistKeywords.clear()
					requiredElement(
						artistContainer,
						'.keyword-tags-container'
					).innerHTML = ''
					if (state.artistKeywords) {
						state.artistKeywords.forEach((kw) => {
							artistKeywords.add(kw)
							createKeywordTag(
								kw,
								artistContainer,
								artistKeywords,
								updateSummary
							)
						})
					}

					updateSummary()
					showNotification(`Loaded preset "${presetName}"`)
					dropdown.remove()
				})

				removeButton.addEventListener('click', (evt) => {
					evt.stopPropagation()
					delete savedPresets[presetName]
					storage.setItem(
						STORAGE_KEY_FILTER_PRESETS,
						JSON.stringify(savedPresets)
					)
					option.remove()
					showNotification(`Removed preset "${presetName}"`)
					if (Object.keys(savedPresets).length === 0) {
						dropdown.remove()
					}
				})

				dropdown.appendChild(option)
			})

			document.body.appendChild(dropdown)
			const buttonRect = loadBtn.getBoundingClientRect()
			const dropWidth = Math.min(
				250,
				Math.max(180, dropdown.offsetWidth || 200)
			)
			const clampedLeft = Math.max(
				8,
				Math.min(buttonRect.left, window.innerWidth - dropWidth - 8)
			)
			const clampedTop = Math.max(
				8,
				Math.min(buttonRect.bottom + 4, window.innerHeight - 210)
			)
			dropdown.style.top = `${clampedTop}px`
			dropdown.style.left = `${clampedLeft}px`

			const removeDropdown = (evt: MouseEvent) => {
				const path = evt.composedPath()
				if (!path.includes(dropdown) && !path.includes(loadBtn)) {
					dropdown.remove()
					document.removeEventListener('click', removeDropdown)
				}
			}
			setTimeout(
				() =>
					document.addEventListener('click', removeDropdown, {
						signal: abortController.signal,
					}),
				0
			)
		})

		const setupSegmentedControl = (
			controlId: string,
			updateVar: (value: string) => void
		) => {
			const control = shadowRoot.querySelector<HTMLElement>(`#${controlId}`)
			if (!control) return
			control.querySelectorAll<HTMLElement>('.segment-btn').forEach((btn) => {
				btn.addEventListener('click', () => {
					control
						.querySelectorAll<HTMLElement>('.segment-btn')
						.forEach((b) => b.classList.remove('active'))
					btn.classList.add('active')
					if (btn.dataset.value) updateVar(btn.dataset.value)
					updateSummary()
				})
			})
		}

		const updateSummary = () => {
			const summaryWrapper = shadowRoot.querySelector<HTMLElement>(
				'#filter-summary-content'
			)
			if (!summaryWrapper) return
			const badges = []

			if (likedFilterMode === 'require') {
				badges.push({
					text: 'Only Liked',
					clear: () => {
						likedFilterMode = 'all'
						setSegmentedControl('liked-filter-control', 'all')
					},
				})
			} else if (likedFilterMode === 'exclude') {
				badges.push({
					text: 'Exclude Liked',
					clear: () => {
						likedFilterMode = 'all'
						setSegmentedControl('liked-filter-control', 'all')
					},
				})
			}

			if (followedFilterMode === 'require') {
				badges.push({
					text: 'Only Followed',
					clear: () => {
						followedFilterMode = 'all'
						setSegmentedControl('followed-filter-control', 'all')
					},
				})
			} else if (followedFilterMode === 'exclude') {
				badges.push({
					text: 'Exclude Followed',
					clear: () => {
						followedFilterMode = 'all'
						setSegmentedControl('followed-filter-control', 'all')
					},
				})
			}

			const getVal = (id: string) =>
				requiredElement<HTMLInputElement>(shadowRoot, `#${id}`).value
			const setVal = (id: string, val: string) => {
				const el = shadowRoot.querySelector<HTMLInputElement>(`#${id}`)
				if (el) el.value = val
			}

			const checkRange = (
				idMin: string,
				idMax: string,
				label: string,
				suffix = ''
			) => {
				const min = getVal(idMin)
				const max = getVal(idMax)
				const clearFn = () => {
					setVal(idMin, '')
					setVal(idMax, '')
				}
				const safeMin = escapeHtml(min)
				const safeMax = escapeHtml(max)
				if (min && max) {
					badges.push({
						text: `${label}: ${safeMin} to ${safeMax}${suffix}`,
						clear: clearFn,
					})
				} else if (min) {
					badges.push({
						text: `${label}: &gt; ${safeMin}${suffix}`,
						clear: clearFn,
					})
				} else if (max) {
					badges.push({
						text: `${label}: &lt; ${safeMax}${suffix}`,
						clear: clearFn,
					})
				}
			}

			rangeConfigs.forEach((cfg) =>
				checkRange(
					`filter-min-${cfg.id}`,
					`filter-max-${cfg.id}`,
					cfg.label,
					cfg.suffix
				)
			)

			const daysWithin = getVal('filter-released-within')
			if (daysWithin) {
				const text =
					daysWithin === '0'
						? 'Released Today'
						: `Released in last ${daysWithin} day(s)`
				badges.push({ text, clear: () => setVal('filter-released-within', '') })
			}

			const addedDaysWithin = getVal('filter-added-within')
			if (addedDaysWithin) {
				const text =
					addedDaysWithin === '0'
						? 'Added Today'
						: `Added in last ${addedDaysWithin} day(s)`
				badges.push({ text, clear: () => setVal('filter-added-within', '') })
			}

			const keywordFilterEnabled = requiredElement<HTMLInputElement>(
				shadowRoot,
				'#keywordFilterToggle'
			).checked
			if (keywordFilterEnabled) {
				const mode = keepMatchingMode ? 'Keep' : 'Exclude'

				const taKeywordsCount = titleAlbumKeywords.size
				if (taKeywordsCount > 0) {
					const titleOn = titleToggle.checked
					const albumOn = albumToggle.checked

					let target = ''
					if (titleOn && albumOn) target = 'Title/Album'
					else if (titleOn) target = 'Title'
					else if (albumOn) target = 'Album'

					if (target) {
						badges.push({
							text: `${mode} ${taKeywordsCount} ${target} keyword(s)`,
							clear: () => {
								requiredElement<HTMLInputElement>(
									shadowRoot,
									'#keywordFilterToggle'
								).checked = false
								keywordFilterWrapper.classList.add('disabled')
							},
						})
					}
				}

				const artistKeywordsCount = artistKeywords.size
				if (artistKeywordsCount > 0 && artistToggle.checked) {
					badges.push({
						text: `${mode} ${artistKeywordsCount} Artist keyword(s)`,
						clear: () => {
							keywordFilterToggle.checked = false
							keywordFilterWrapper.classList.add('disabled')
						},
					})
				}
			}

			summaryWrapper.innerHTML = ''
			if (badges.length === 0) {
				summaryWrapper.innerHTML = `<span style="color: #888; font-style: italic; font-size: 13px; margin-top: 2px;">No active filters.</span>`
			} else {
				badges.forEach((b) => {
					const badge = document.createElement('span')
					badge.className = 'summary-badge'
					badge.innerHTML = `${b.text} <span class="badge-remove" style="margin-left: 6px; cursor: pointer; opacity: 0.7;" title="Remove Filter">&times;</span>`
					const removeBtn = requiredElement(badge, '.badge-remove')
					removeBtn.addEventListener('click', () => {
						b.clear()
						updateSummary()
					})
					removeBtn.addEventListener('mouseenter', () => {
						removeBtn.style.opacity = '1'
					})
					removeBtn.addEventListener('mouseleave', () => {
						removeBtn.style.opacity = '0.7'
					})
					summaryWrapper.appendChild(badge)
				})
			}
		}

		setupSegmentedControl('liked-filter-control', (val) => {
			likedFilterMode = val
		})
		setupSegmentedControl('followed-filter-control', (val) => {
			followedFilterMode = val
		})

		rangeConfigs.forEach((cfg) => {
			const minEl = shadowRoot.querySelector<HTMLInputElement>(
				`#filter-min-${cfg.id}`
			)
			const maxEl = shadowRoot.querySelector<HTMLInputElement>(
				`#filter-max-${cfg.id}`
			)
			if (minEl) {
				minEl.value = String(
					firstNonempty(currentFilters[`min${cfg.base}`]) ?? ''
				)
			}
			if (maxEl) {
				maxEl.value = String(
					firstNonempty(currentFilters[`max${cfg.base}`]) ?? ''
				)
			}
		})
		const relWithinEl = shadowRoot.querySelector<HTMLInputElement>(
			'#filter-released-within'
		)
		if (relWithinEl) {
			relWithinEl.value = String(currentFilters.releasedWithinDays ?? '')
		}
		const addWithinEl = shadowRoot.querySelector<HTMLInputElement>(
			'#filter-added-within'
		)
		if (addWithinEl) {
			addWithinEl.value = String(currentFilters.addedWithinDays ?? '')
		}

		keywordFilterToggle.checked = Boolean(currentFilters.keywordFilterEnabled)
		keywordFilterWrapper.classList.toggle(
			'disabled',
			!keywordFilterToggle.checked
		)

		filterModeRadios.forEach(
			(radio) =>
				(radio.checked =
					(keepMatchingMode && radio.value === 'keep') ||
					(!keepMatchingMode && radio.value === 'exclude'))
		)
		titleToggle.checked = filterTitle
		albumToggle.checked = filterAlbum
		artistToggle.checked = filterArtist
		matchWholeWordToggle.checked = matchWholeWord

		const loadedKeywords = loadKeywords(storage)
		titleAlbumKeywords = currentFilters.titleAlbumKeywords
			? new Set<string>(currentFilters.titleAlbumKeywords)
			: loadedKeywords.titleAlbumKeywords
		artistKeywords = currentFilters.artistKeywords
			? new Set<string>(currentFilters.artistKeywords)
			: loadedKeywords.artistKeywords

		requiredElement(titleAlbumContainer, '.keyword-tags-container').innerHTML =
			''
		requiredElement(artistContainer, '.keyword-tags-container').innerHTML = ''

		titleAlbumKeywords.forEach((keyword) =>
			createKeywordTag(
				keyword,
				titleAlbumContainer,
				titleAlbumKeywords,
				updateSummary
			)
		)
		artistKeywords.forEach((keyword) =>
			createKeywordTag(keyword, artistContainer, artistKeywords, updateSummary)
		)

		setupKeywordInput(
			titleAlbumContainer,
			titleAlbumKeywords,
			() => {
				updateSummary()
			},
			abortController.signal
		)
		setupKeywordInput(
			artistContainer,
			artistKeywords,
			() => {
				updateSummary()
			},
			abortController.signal
		)

		keywordFilterToggle.addEventListener('change', (e) => {
			keywordFilterWrapper.classList.toggle(
				'disabled',
				!(e.target as HTMLInputElement).checked
			)
			updateSummary()
		})
		filterModeRadios.forEach((radio) =>
			radio.addEventListener('change', (e) => {
				keepMatchingMode = (e.target as HTMLInputElement).value === 'keep'
				updateSummary()
			})
		)
		titleToggle.addEventListener('change', (e) => {
			filterTitle = (e.target as HTMLInputElement).checked
			updateSummary()
		})
		albumToggle.addEventListener('change', (e) => {
			filterAlbum = (e.target as HTMLInputElement).checked
			updateSummary()
		})
		artistToggle.addEventListener('change', (e) => {
			filterArtist = (e.target as HTMLInputElement).checked
			updateSummary()
		})
		matchWholeWordToggle.addEventListener('change', (e) => {
			matchWholeWord = (e.target as HTMLInputElement).checked
			updateSummary()
		})

		shadowRoot
			.querySelectorAll<HTMLElement>('.range-input')
			.forEach((input) => {
				input.addEventListener('input', (e) => {
					const el = e.target as HTMLInputElement
					const isDateInput =
						el.id === 'filter-min-year' ||
						el.id === 'filter-max-year' ||
						el.id === 'filter-min-addedAt' ||
						el.id === 'filter-max-addedAt'

					if (!isDateInput) {
						if (el.value !== '') {
							const val = parseFloat(el.value)
							if (val < 0) {
								el.value = ''
							}
						}
					}
					updateSummary()
				})

				input.addEventListener('change', (e) => {
					const el = e.target as HTMLInputElement
					const isDateInput =
						el.id === 'filter-min-year' ||
						el.id === 'filter-max-year' ||
						el.id === 'filter-min-addedAt' ||
						el.id === 'filter-max-addedAt'

					if (isDateInput) {
						el.value = normalizeDateInputString(el.value)
					} else {
						if (el.value !== '') {
							let val = parseFloat(el.value)
							if (isNaN(val) || val < 0) {
								el.value = ''
							} else {
								const maxAttr = el.getAttribute('max')
								if (maxAttr !== null && val > parseFloat(maxAttr)) {
									val = parseFloat(maxAttr)
								}
								el.value = String(val)
							}
						}
					}
					updateSummary()
				})
			})

		const enforceRangeLogic = (minId: string, maxId: string) => {
			const minEl = shadowRoot.querySelector<HTMLInputElement>(`#${minId}`)
			const maxEl = shadowRoot.querySelector<HTMLInputElement>(`#${maxId}`)
			if (!minEl || !maxEl) return

			const validate = (e: Event) => {
				if (minId === 'filter-min-year' || minId === 'filter-min-addedAt') {
					const isLocal = minId === 'filter-min-addedAt'
					const minVal = parseDateFilterString(minEl.value, false, isLocal)
					const maxVal = parseDateFilterString(maxEl.value, true, isLocal)

					if (!isNaN(minVal) && !isNaN(maxVal)) {
						if (e.target === minEl && minVal > maxVal) {
							maxEl.value = minEl.value
						} else if (e.target === maxEl && maxVal < minVal) {
							minEl.value = maxEl.value
						}
					}
				} else {
					const minVal = parseFloat(minEl.value)
					const maxVal = parseFloat(maxEl.value)

					if (!isNaN(minVal) && !isNaN(maxVal)) {
						if (e.target === minEl && minVal > maxVal) {
							maxEl.value = minEl.value
						} else if (e.target === maxEl && maxVal < minVal) {
							minEl.value = maxEl.value
						}
					}
				}
				updateSummary()
			}

			minEl.addEventListener('change', validate)
			maxEl.addEventListener('change', validate)
		}

		const rangeKeys = [
			'playcount',
			'duration',
			'year',
			'popularity',
			'tempo',
			'energy',
			'danceability',
			'valence',
			'addedAt',
		]
		rangeKeys.forEach((key) =>
			enforceRangeLogic(`filter-min-${key}`, `filter-max-${key}`)
		)

		setupDatePicker(
			shadowRoot,
			'filter-min-year',
			'min-date-picker',
			'min-date-btn'
		)
		setupDatePicker(
			shadowRoot,
			'filter-max-year',
			'max-date-picker',
			'max-date-btn'
		)
		setupDatePicker(
			shadowRoot,
			'filter-min-addedAt',
			'min-added-date-picker',
			'min-added-date-btn'
		)
		setupDatePicker(
			shadowRoot,
			'filter-max-addedAt',
			'max-added-date-picker',
			'max-added-date-btn'
		)

		updateSummary()

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#save-filters'
		).addEventListener('click', () => {
			saveKeywords(storage, titleAlbumKeywords, artistKeywords)
			storage.setItem(STORAGE_KEY_FILTER_TITLE, String(filterTitle))
			storage.setItem(STORAGE_KEY_FILTER_ALBUM, String(filterAlbum))
			storage.setItem(STORAGE_KEY_FILTER_ARTIST, String(filterArtist))
			storage.setItem(STORAGE_KEY_MATCH_WHOLE_WORD, String(matchWholeWord))

			const getVal = (id: string) =>
				shadowRoot.querySelector<HTMLInputElement>(`#${id}`)?.value ?? ''

			const newFilters: DynamicFilters = {
				likedFilter: likedFilterMode,

				followedFilter: followedFilterMode,
				keywordFilterEnabled: requiredElement<HTMLInputElement>(
					shadowRoot,
					'#keywordFilterToggle'
				).checked,
				keepMatchingMode,
				filterTitle,
				filterAlbum,
				filterArtist,
				matchWholeWord,
				titleAlbumKeywords: Array.from(titleAlbumKeywords),
				artistKeywords: Array.from(artistKeywords),
				releasedWithinDays: getVal('filter-released-within'),
				addedWithinDays: getVal('filter-added-within'),
			}
			rangeConfigs.forEach((cfg) => {
				newFilters[`min${cfg.base}`] = getVal(`filter-min-${cfg.id}`)
				newFilters[`max${cfg.base}`] = getVal(`filter-max-${cfg.id}`)
			})
			closeModal(newFilters)
		})

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#cancel-filters'
		).addEventListener('click', () => closeModal(null))
		overlay.addEventListener('click', (e) => {
			if (e.target === overlay) {
				e.preventDefault()
				e.stopPropagation()
			}
		})
	})
}
