import { getTrackTitle } from '../track-details.ts'
import { firstNonempty } from '../track-format.ts'
import { pauseIconSvg, playIconSvg } from '../icons.ts'
import { createAuditBackupExportController } from './backup-popover.ts'
import type { DuplicateModalDependencies } from './dependencies.ts'
import {
	renderDuplicateModalMarkup,
	renderDuplicateTrackRow,
} from './duplicate-markup.ts'
import type { DuplicateTab } from './duplicate-markup.ts'
import {
	calculateConfidentSuspicionScore,
	calculatePossibleDuplicateScore,
} from './duplicate-scores.ts'
import {
	bindAuditActions,
	bindAuditDismissal,
	createAuditModal,
	requireElement,
} from './modal-shell.ts'
import type {
	AuditLikeTrack,
	AuditSource,
	DuplicateFamily,
	DuplicateTrack,
} from './types.ts'

export function showDuplicateAuditModal(
	{
		families,
		allTracks,
		context,
	}: {
		families: Array<DuplicateFamily>
		allTracks: Array<DuplicateTrack>
		context: AuditSource
	},
	services: DuplicateModalDependencies
) {
	return new Promise<void>((resolve) => {
		const dialog = createAuditModal(
			{
				id: 'boxsmix-duplicate-audit-overlay',
				modalClass: 'boxsmix-duplicate-audit-modal',
				width: 1150,
			},
			resolve
		)
		const { shadowRoot, modalContainer, signal } = dialog
		const {
			playback,
			ui,
			likes,
			duplicates: { getCleanTitle },
		} = services
		const { canEditPlaylist, sourceName } = context

		const familiesState: Array<DuplicateFamily> = families.map((f) => {
			const confidentDuplicates = f.confidentDuplicates.map((t) => {
				const cd = { ...t }
				cd._suspicionScore = calculateConfidentSuspicionScore(
					f.keeper,
					cd,
					getCleanTitle
				)
				return cd
			})
			confidentDuplicates.sort(
				(a, b) => (b._suspicionScore ?? 0) - (a._suspicionScore ?? 0)
			)
			const maxSusp =
				confidentDuplicates.length > 0
					? Math.max(
							...confidentDuplicates.map((cd) => cd._suspicionScore ?? -1000)
						)
					: -1000
			return {
				familyId: f.familyId,
				keeper: { ...f.keeper },
				confidentDuplicates,
				possibleDuplicates: f.possibleDuplicates.map((t) => ({ ...t })),
				_maxPossibleScore: f._maxPossibleScore ?? 0,
				_maxSuspicionScore: maxSusp,
			}
		})
		familiesState.sort(
			(a, b) =>
				(b._maxSuspicionScore ?? -1000) - (a._maxSuspicionScore ?? -1000)
		)

		const totalConfidentCount = familiesState.reduce(
			(sum, f) => sum + f.confidentDuplicates.length,
			0
		)
		const totalPossibleCount = familiesState.reduce(
			(sum, f) => sum + f.possibleDuplicates.length,
			0
		)

		let activeTab: DuplicateTab =
			totalConfidentCount > 0 ? 'confident' : 'possible'
		let searchQuery = ''
		let currentlyPlayingUri = playback.getCurrentTrackUri()
		const tabScrollPositions = { confident: 0, possible: 0 }

		const isLikedSongs = context.kind === 'liked-songs'
		const canModifyDirectly = canEditPlaylist || isLikedSongs
		const selectedSet = new Set<string>()
		familiesState.forEach((f) => {
			f.confidentDuplicates.forEach((t) => selectedSet.add(t._instanceId))
		})
		let isDraggingCheckboxes = false
		let dragTargetState = false
		let lastDraggedInstanceId: string | null = null

		shadowRoot.innerHTML = renderDuplicateModalMarkup({
			activeTab,
			totalConfidentCount,
			totalPossibleCount,
			totalCount: allTracks.length,
			selectedCount: selectedSet.size,
			canModifyDirectly,
			isLikedSongs,
			canEditPlaylist,
		})
		dialog.mount()

		function updatePlaybackIcons() {
			const isPlaying = playback.isPlaying()
			shadowRoot.querySelectorAll<HTMLElement>('.track-row').forEach((row) => {
				const uri = row.dataset.trackUri
				const isCurrent = Boolean(uri && uri === currentlyPlayingUri)
				const showPause = isCurrent && isPlaying
				row.classList.toggle('is-active', isCurrent)
				row.classList.toggle('is-playing', showPause)
				const overlay = row.querySelector<HTMLElement>('.track-play-overlay')
				if (overlay) overlay.innerHTML = showPause ? pauseIconSvg : playIconSvg
			})
		}

		function onPlayerStateChange() {
			const uri = playback.getCurrentTrackUri()
			if (uri) currentlyPlayingUri = uri
			updatePlaybackIcons()
		}

		const unsubscribe = playback.subscribe(onPlayerStateChange)

		const summaryPillGroup = document.createElement('div')
		summaryPillGroup.className = 'sp-da-audit-pill-group'
		summaryPillGroup.innerHTML = `
            <div class="sp-da-audit-chip" title="Total tracks in playlist"><span class="sp-da-audit-chip-label">Total</span><span id="summaryTotal" style="color: #ffffff;">${allTracks.length}</span></div>
            <div class="sp-da-audit-divider"></div>
            <div class="sp-da-audit-chip" title="${isLikedSongs ? 'Selected duplicates to unlike' : 'Selected duplicates to remove'}"><span class="sp-da-audit-chip-label">${isLikedSongs ? 'Unlike' : 'Remove'}</span><span id="summarySelected" style="color: #f15e6c;">${selectedSet.size}</span></div>
            <div class="sp-da-audit-divider"></div>
            <div class="sp-da-audit-chip" title="Remaining tracks after cleanup"><span class="sp-da-audit-chip-label">Kept</span><span id="summaryRemaining" style="color: #1ED760;">${allTracks.length - selectedSet.size}</span></div>
        `
		const summarySelectedEl =
			summaryPillGroup.querySelector<HTMLElement>('#summarySelected')
		const summaryRemainingEl =
			summaryPillGroup.querySelector<HTMLElement>('#summaryRemaining')

		const miniPlayer = playback.createMiniPlayer({
			root: shadowRoot,
			rightSlotContent: summaryPillGroup,
			signal,
			onTrackChange: (uri) => {
				currentlyPlayingUri = uri
				updatePlaybackIcons()
			},
		})

		if (signal.aborted) {
			unsubscribe()
			return
		}

		const miniPlayerSlot = requireElement(shadowRoot, '#miniPlayerSlot')
		miniPlayerSlot.appendChild(miniPlayer.element)

		const listContainer = requireElement<HTMLElement>(
			shadowRoot,
			'#listContainer'
		)
		const tableHeaderRow = requireElement<HTMLElement>(
			shadowRoot,
			'#tableHeaderRow'
		)
		const selectAllCheckbox = requireElement<HTMLInputElement>(
			shadowRoot,
			'#selectAllCheckbox'
		)
		const selectAllLabel = requireElement<HTMLElement>(
			shadowRoot,
			'#selectAllLabel'
		)
		const searchBox = requireElement<HTMLInputElement>(shadowRoot, '#searchBox')
		const tabConfidentBtn = requireElement<HTMLButtonElement>(
			shadowRoot,
			'#tabConfidentBtn'
		)
		const tabPossibleBtn = requireElement<HTMLButtonElement>(
			shadowRoot,
			'#tabPossibleBtn'
		)
		const exactSubtitle = requireElement<HTMLElement>(
			shadowRoot,
			'#exactSubtitle'
		)
		const possibleSubtitle = requireElement<HTMLElement>(
			shadowRoot,
			'#possibleSubtitle'
		)
		const lockTooltip = document.createElement('div')
		lockTooltip.className = 'sp-lock-tooltip'
		shadowRoot.appendChild(lockTooltip)

		const positionAndShowTooltip = (targetEl: HTMLElement, text: string) => {
			lockTooltip.textContent = text
			const rect = targetEl.getBoundingClientRect()
			const xCenter = rect.left + rect.width / 2
			const halfTip = (lockTooltip.offsetWidth || 340) / 2
			lockTooltip.style.left = `${Math.max(halfTip + 12, Math.min(window.innerWidth - halfTip - 12, xCenter))}px`
			if (rect.top < 65) {
				lockTooltip.style.top = `${rect.bottom + 6}px`
				lockTooltip.style.transform = 'translate(-50%, 0)'
			} else {
				lockTooltip.style.top = `${rect.top - 6}px`
				lockTooltip.style.transform = 'translate(-50%, -100%)'
			}
			lockTooltip.classList.add('visible')
		}

		let badgeTooltipTimer: ReturnType<typeof setTimeout> | undefined
		const tabsWrapper = shadowRoot.querySelector<HTMLElement>('.tabs-wrapper')
		if (tabsWrapper) {
			tabsWrapper.addEventListener(
				'mouseover',
				(e) => {
					const badge = (e.target as HTMLElement).closest<HTMLElement>(
						'.tab-badge'
					)
					const text = badge?.dataset.tooltip
					if (!badge || !text) return
					if (badgeTooltipTimer) clearTimeout(badgeTooltipTimer)
					badgeTooltipTimer = setTimeout(() => {
						if (badge.isConnected) {
							positionAndShowTooltip(badge, text)
						}
					}, 400)
				},
				{ signal }
			)

			tabsWrapper.addEventListener(
				'mouseout',
				(e) => {
					const badge = (e.target as HTMLElement).closest<HTMLElement>(
						'.tab-badge'
					)
					if (
						badge &&
						(!e.relatedTarget || !badge.contains(e.relatedTarget as Node))
					) {
						if (badgeTooltipTimer) {
							clearTimeout(badgeTooltipTimer)
							badgeTooltipTimer = undefined
						}
						lockTooltip.classList.remove('visible')
					}
				},
				{ signal }
			)

			tabsWrapper.addEventListener(
				'click',
				() => {
					if (badgeTooltipTimer) {
						clearTimeout(badgeTooltipTimer)
						badgeTooltipTimer = undefined
					}
					lockTooltip.classList.remove('visible')
				},
				{ signal }
			)
		}

		listContainer.addEventListener(
			'mouseover',
			(e) => {
				if (badgeTooltipTimer) {
					clearTimeout(badgeTooltipTimer)
					badgeTooltipTimer = undefined
				}
				const icon = (e.target as HTMLElement).closest<HTMLElement>(
					'.ghost-lock-icon'
				)
				if (!icon) return
				positionAndShowTooltip(
					icon,
					'Exact duplicate queued for removal in Exact Duplicates tab'
				)
			},
			{ signal }
		)

		listContainer.addEventListener(
			'mouseout',
			(e) => {
				const icon = (e.target as HTMLElement).closest<HTMLElement>(
					'.ghost-lock-icon'
				)
				if (
					icon &&
					(!e.relatedTarget || !icon.contains(e.relatedTarget as Node))
				) {
					lockTooltip.classList.remove('visible')
				}
			},
			{ signal }
		)

		listContainer.addEventListener(
			'scroll',
			() => {
				lockTooltip.classList.remove('visible')
			},
			{ passive: true, signal }
		)

		const rowMenu = ui.createTrackRowMenu(
			shadowRoot,
			modalContainer,
			() => miniPlayerSlot.offsetHeight
		)
		const { close: closeRowMenu } = rowMenu
		const getSelectedTracks = () =>
			allTracks.filter((track) => selectedSet.has(track._instanceId))
		const auditBackupController = createAuditBackupExportController(
			{
				shadowRoot,
				sourceName,
				mode: 'duplicates',
				signal,
				getSelectedTracks,
				closeRowMenu,
			},
			services
		)
		bindAuditDismissal(dialog, rowMenu, auditBackupController)
		const { actionBtn, createCopyBtn } = bindAuditActions(
			dialog,
			context,
			'duplicates',
			() => ({
				chosen: getSelectedTracks(),
				remaining: allTracks.filter(
					(track) => !selectedSet.has(track._instanceId)
				),
			}),
			resolve,
			services
		)

		const updateSummary = () => {
			const count = selectedSet.size
			const remainingCount = allTracks.length - count
			if (summarySelectedEl) summarySelectedEl.textContent = String(count)
			if (summaryRemainingEl) {
				summaryRemainingEl.textContent = String(remainingCount)
			}
			actionBtn.disabled = count === 0
			if (createCopyBtn) {
				createCopyBtn.disabled = count === 0 || remainingCount === 0
			}
			auditBackupController.updateSelectedCount(count)
			if (isLikedSongs) {
				actionBtn.textContent = `Unlike Selected (${count})`
				if (createCopyBtn) {
					createCopyBtn.textContent = `Create Clean Copy (${remainingCount})`
				}
			} else if (canEditPlaylist) {
				actionBtn.textContent = `Remove Selected (${count})`
				if (createCopyBtn) {
					createCopyBtn.textContent = `Create Clean Copy (${remainingCount})`
				}
			} else {
				actionBtn.textContent = `Create Clean Copy (${remainingCount})`
			}
		}

		const renderRow = (
			track: DuplicateTrack,
			isKept: boolean,
			targetFamily: DuplicateFamily,
			candidateType: DuplicateTab | 'ghost'
		) =>
			renderDuplicateTrackRow(
				{
					track,
					isKept,
					targetFamily,
					candidateType,
					currentlyPlayingUri,
					selected: selectedSet.has(track._instanceId),
				},
				services
			)

		let currentFilteredFamilies: Array<DuplicateFamily> = []
		let familyOffsets: Array<number> = []
		let familyHeights: Array<number> = []
		let totalListHeight = 0
		const renderedCardsMap = new Map<string, HTMLElement>()

		const imgObserver = ui.createTrackImageObserver(listContainer, 34)

		const renderVisibleWindow = () => {
			const virtualWrap =
				listContainer.querySelector<HTMLElement>('#virtualWrap')
			if (
				signal.aborted ||
				!virtualWrap ||
				currentFilteredFamilies.length === 0
			) {
				return
			}

			const scrollTop = listContainer.scrollTop
			const clientHeight = listContainer.clientHeight || 500
			const bufferPx = 1000

			let startIndex = 0
			while (
				startIndex < currentFilteredFamilies.length &&
				familyOffsets[startIndex] + familyHeights[startIndex] <
					scrollTop - bufferPx
			) {
				startIndex++
			}

			let endIndex = startIndex
			while (
				endIndex < currentFilteredFamilies.length &&
				familyOffsets[endIndex] <= scrollTop + clientHeight + bufferPx
			) {
				endIndex++
			}
			endIndex = Math.min(currentFilteredFamilies.length - 1, endIndex)

			const visibleFamilyIds = new Set<string>()
			for (let i = startIndex; i <= endIndex; i++) {
				visibleFamilyIds.add(currentFilteredFamilies[i].familyId)
			}

			for (const [fId, cardEl] of renderedCardsMap.entries()) {
				if (!visibleFamilyIds.has(fId)) {
					cardEl
						.querySelectorAll('img.track-cover[data-track-uri]')
						.forEach((img) => imgObserver.unobserve(img))
					cardEl.remove()
					renderedCardsMap.delete(fId)
				}
			}

			for (let i = startIndex; i <= endIndex; i++) {
				const f = currentFilteredFamilies[i]
				if (!renderedCardsMap.has(f.familyId)) {
					let cardInnerHtml = ''
					if (activeTab === 'confident') {
						cardInnerHtml = `
                            ${renderRow(f.keeper, true, f, 'confident')}
                            ${f.confidentDuplicates.map((t) => renderRow(t, false, f, 'confident')).join('')}
                        `
					} else {
						cardInnerHtml = `
                            ${renderRow(f.keeper, true, f, 'possible')}
                            ${f.confidentDuplicates.map((t) => renderRow(t, false, f, 'ghost')).join('')}
                            ${f.possibleDuplicates.map((t) => renderRow(t, false, f, 'possible')).join('')}
                        `
					}
					const cardHtml = `
                        <div class="family-card" data-family-id="${f.familyId}" style="position: absolute; top: ${familyOffsets[i]}px; left: 0; width: 100%; height: ${familyHeights[i]}px; box-sizing: border-box;">
                            ${cardInnerHtml}
                        </div>
                    `
					virtualWrap.insertAdjacentHTML('beforeend', cardHtml)
					const cardEl = virtualWrap.lastElementChild as HTMLElement
					renderedCardsMap.set(f.familyId, cardEl)
					cardEl
						.querySelectorAll<HTMLImageElement>(
							'img.track-cover[data-track-uri]'
						)
						.forEach((img) => {
							if (img.style.opacity === '0') imgObserver.observe(img)
						})
				}
			}
		}

		const renderList = (resetScroll = false) => {
			const q = searchQuery.toLowerCase().trim()
			currentFilteredFamilies = familiesState.filter((f) => {
				const candidates =
					activeTab === 'confident'
						? f.confidentDuplicates
						: f.possibleDuplicates
				if (candidates.length === 0) return false
				if (!q) return true
				const matchTrack = (t: DuplicateTrack) => {
					const title = getTrackTitle(t).toLowerCase()
					const artist = (
						firstNonempty(t.allArtists, t.artistName) ?? ''
					).toLowerCase()
					const album = (t.albumName ?? '').toLowerCase()
					return title.includes(q) || artist.includes(q) || album.includes(q)
				}
				return (
					matchTrack(f.keeper) ||
					candidates.some(matchTrack) ||
					(activeTab === 'possible' && f.confidentDuplicates.some(matchTrack))
				)
			})

			if (activeTab === 'possible') {
				currentFilteredFamilies.sort(
					(a, b) => (b._maxPossibleScore ?? 0) - (a._maxPossibleScore ?? 0)
				)
				currentFilteredFamilies.forEach((f) => {
					f.possibleDuplicates.sort(
						(a, b) => (b._possibleScore ?? 0) - (a._possibleScore ?? 0)
					)
				})
			}

			if (currentFilteredFamilies.length === 0) {
				for (const cardEl of renderedCardsMap.values()) {
					cardEl
						.querySelectorAll('img.track-cover[data-track-uri]')
						.forEach((img) => imgObserver.unobserve(img))
				}
				renderedCardsMap.clear()
				listContainer.innerHTML = `<div style="text-align: center; padding: 40px 10px; color: #888888; font-size: 14px;">No ${activeTab === 'confident' ? 'exact duplicates' : 'possible duplicates'} found${q ? ' matching your filter' : ''}.</div>`
				updateSelectAllState()
				return
			}

			familyHeights = []
			familyOffsets = []
			let runningTop = 0
			for (let i = 0; i < currentFilteredFamilies.length; i++) {
				const f = currentFilteredFamilies[i]
				const candCount = (
					activeTab === 'confident'
						? f.confidentDuplicates
						: f.possibleDuplicates
				).length
				const ghostCount =
					activeTab === 'possible' ? f.confidentDuplicates.length : 0
				const h = (candCount + ghostCount + 1) * 48 + 2
				familyHeights[i] = h
				familyOffsets[i] = runningTop
				runningTop += h + 8
			}
			totalListHeight = runningTop

			for (const cardEl of renderedCardsMap.values()) {
				cardEl
					.querySelectorAll('img.track-cover[data-track-uri]')
					.forEach((img) => imgObserver.unobserve(img))
			}
			renderedCardsMap.clear()

			let virtualWrap = listContainer.querySelector<HTMLElement>('#virtualWrap')
			if (!virtualWrap) {
				listContainer.innerHTML =
					'<div class="sp-da-virtual-wrap" id="virtualWrap"></div>'
				virtualWrap = requireElement(listContainer, '#virtualWrap')
			} else {
				virtualWrap.innerHTML = ''
			}
			virtualWrap.style.height = `${totalListHeight}px`

			if (resetScroll) {
				tabScrollPositions[activeTab] = 0
				listContainer.scrollTop = 0
			} else {
				const maxScroll = Math.max(
					0,
					totalListHeight - (listContainer.clientHeight || 500)
				)
				const targetScroll = Math.min(
					tabScrollPositions[activeTab] || 0,
					maxScroll
				)
				listContainer.scrollTop = targetScroll
			}

			renderVisibleWindow()

			requestAnimationFrame(() => {
				if (!signal.aborted) {
					const scrollbarWidth =
						listContainer.offsetWidth - listContainer.clientWidth
					tableHeaderRow.style.paddingRight = `${17 + scrollbarWidth}px`
				}
			})

			updateSelectAllState()
			updatePlaybackIcons()
		}

		const updateSelectAllState = () => {
			let totalCandidates = 0
			let selectedCandidates = 0
			for (const family of currentFilteredFamilies) {
				const candidates =
					activeTab === 'confident'
						? family.confidentDuplicates
						: family.possibleDuplicates
				for (const candidate of candidates) {
					totalCandidates++
					if (selectedSet.has(candidate._instanceId)) {
						selectedCandidates++
					}
				}
			}

			if (totalCandidates === 0) {
				selectAllCheckbox.checked = false
				selectAllCheckbox.indeterminate = false
				selectAllCheckbox.disabled = true
				selectAllLabel.textContent = 'Select All (0)'
				return
			}
			selectAllCheckbox.disabled = false
			selectAllCheckbox.checked = selectedCandidates === totalCandidates
			selectAllCheckbox.indeterminate =
				selectedCandidates > 0 && selectedCandidates < totalCandidates
			selectAllLabel.textContent = `Select All (${totalCandidates})`
		}

		tabConfidentBtn.addEventListener(
			'click',
			() => {
				if (totalConfidentCount === 0 || activeTab === 'confident') return
				closeRowMenu()
				auditBackupController.close()
				auditBackupController.resetButton(selectedSet.size)
				tabScrollPositions[activeTab] = listContainer.scrollTop
				activeTab = 'confident'
				tabConfidentBtn.classList.add('active')
				tabPossibleBtn.classList.remove('active')
				exactSubtitle.style.display = 'block'
				possibleSubtitle.style.display = 'none'
				renderList(false)
			},
			{ signal }
		)

		tabPossibleBtn.addEventListener(
			'click',
			() => {
				if (totalPossibleCount === 0 || activeTab === 'possible') return
				closeRowMenu()
				auditBackupController.close()
				auditBackupController.resetButton(selectedSet.size)
				tabScrollPositions[activeTab] = listContainer.scrollTop
				activeTab = 'possible'
				tabPossibleBtn.classList.add('active')
				tabConfidentBtn.classList.remove('active')
				exactSubtitle.style.display = 'none'
				possibleSubtitle.style.display = 'block'
				renderList(false)
			},
			{ signal }
		)

		let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined
		searchBox.addEventListener(
			'input',
			(e) => {
				closeRowMenu()
				auditBackupController.close()
				searchQuery = (e.target as HTMLInputElement).value
				clearTimeout(searchDebounceTimer)
				searchDebounceTimer = setTimeout(() => {
					renderList(true)
				}, 120)
			},
			{ signal }
		)

		selectAllCheckbox.addEventListener(
			'change',
			(e) => {
				closeRowMenu()
				auditBackupController.close()
				const checked = (e.target as HTMLInputElement).checked
				for (const family of currentFilteredFamilies) {
					const candidates =
						activeTab === 'confident'
							? family.confidentDuplicates
							: family.possibleDuplicates
					for (const candidate of candidates) {
						const id = candidate._instanceId
						if (checked) selectedSet.add(id)
						else selectedSet.delete(id)
					}
				}
				listContainer
					.querySelectorAll<HTMLInputElement>('.row-checkbox')
					.forEach((cb) => {
						cb.checked = checked
					})
				updateSummary()
				updateSelectAllState()
			},
			{ signal }
		)

		let scrollTicking = false
		listContainer.addEventListener(
			'scroll',
			() => {
				closeRowMenu()
				auditBackupController.close()
				if (!scrollTicking) {
					requestAnimationFrame(() => {
						renderVisibleWindow()
						scrollTicking = false
					})
					scrollTicking = true
				}
			},
			{ passive: true, signal }
		)

		const onResize = () => {
			renderVisibleWindow()
			if (!signal.aborted) {
				const scrollbarWidth =
					listContainer.offsetWidth - listContainer.clientWidth
				tableHeaderRow.style.paddingRight = `${17 + scrollbarWidth}px`
			}
		}
		window.addEventListener('resize', onResize, { passive: true, signal })
		window.addEventListener(
			'mouseup',
			() => {
				isDraggingCheckboxes = false
				lastDraggedInstanceId = null
			},
			{ signal }
		)
		window.addEventListener(
			'blur',
			() => {
				isDraggingCheckboxes = false
				lastDraggedInstanceId = null
			},
			{ signal }
		)

		listContainer.addEventListener(
			'mousedown',
			(e) => {
				if (e.button !== 0) return
				if ((e.target as HTMLElement).closest<HTMLElement>('.sp-da-like-btn')) {
					return
				}
				const hitbox = (e.target as HTMLElement).closest<HTMLInputElement>(
					'.sp-checkbox-hitbox'
				)
				if (!hitbox) return
				const cb = hitbox.querySelector<HTMLInputElement>('.row-checkbox')
				if (!cb) return
				const id = cb.dataset.instanceId
				if (!id) return
				e.preventDefault()
				dragTargetState = !selectedSet.has(id)
				isDraggingCheckboxes = true
				lastDraggedInstanceId = id
				if (dragTargetState) selectedSet.add(id)
				else selectedSet.delete(id)
				cb.checked = dragTargetState
				updateSummary()
				updateSelectAllState()
			},
			{ signal }
		)

		listContainer.addEventListener(
			'mouseover',
			(e) => {
				if (!isDraggingCheckboxes) return
				const hitbox = (e.target as HTMLElement).closest<HTMLInputElement>(
					'.sp-checkbox-hitbox'
				)
				if (!hitbox) return
				const cb = hitbox.querySelector<HTMLInputElement>('.row-checkbox')
				if (!cb) return
				const id = cb.dataset.instanceId
				if (!id || id === lastDraggedInstanceId) return
				lastDraggedInstanceId = id
				if (selectedSet.has(id) !== dragTargetState) {
					if (dragTargetState) selectedSet.add(id)
					else selectedSet.delete(id)
					cb.checked = dragTargetState
					updateSummary()
					updateSelectAllState()
				}
			},
			{ signal }
		)

		listContainer.addEventListener(
			'change',
			(e) => {
				if ((e.target as HTMLElement).classList.contains('row-checkbox')) {
					const id = (e.target as HTMLElement).dataset.instanceId
					if (!id) return
					if ((e.target as HTMLInputElement).checked) selectedSet.add(id)
					else selectedSet.delete(id)
					updateSummary()
					updateSelectAllState()
				}
			},
			{ signal }
		)

		const playPreview = (row: HTMLElement) => {
			const uri = row.dataset.trackUri
			if (!uri) return
			if (currentlyPlayingUri === uri) {
				if (playback.isPlaying()) playback.pause()
				else playback.play()
				return
			}
			const coverBtn = row.querySelector<HTMLElement>('.track-cover-btn')
			const title =
				firstNonempty(
					coverBtn?.dataset.trackTitle,
					row.querySelector('.track-title')?.textContent.trim()
				) ?? ''
			const artist =
				firstNonempty(
					coverBtn?.dataset.trackArtist,
					row.querySelector('.track-artist-names')?.textContent.trim()
				) ?? ''
			const imageUrl = row.querySelector<HTMLImageElement>('.track-cover')?.src
			miniPlayer.playTrack(uri, {
				uri,
				name: title,
				songTitle: title,
				artistName: artist,
				allArtists: artist,
				images: imageUrl ? [{ url: imageUrl }] : [],
			})
		}

		const toggleLike = async (
			track: AuditLikeTrack,
			familyId: string | undefined
		) => {
			const wasLiked = likes.isDirectlyLiked(track)
			try {
				await likes.setTrackLiked(track, !wasLiked)
				const oldCard = familyId ? renderedCardsMap.get(familyId) : undefined
				if (!signal.aborted && familyId && oldCard) {
					oldCard
						.querySelectorAll('img.track-cover[data-track-uri]')
						.forEach((img) => imgObserver.unobserve(img))
					oldCard.remove()
					renderedCardsMap.delete(familyId)
					renderVisibleWindow()
				}
				ui.showNotification(
					wasLiked ? 'Removed from Liked Songs.' : 'Added to Liked Songs.'
				)
			} catch {
				ui.showNotification(
					wasLiked ? 'Failed to unlike track.' : 'Failed to like track.',
					true
				)
			}
		}

		const feedbackTimers = new Set<ReturnType<typeof setTimeout>>()
		const scheduleFeedback = (callback: () => void, delay: number) => {
			const timer = setTimeout(() => {
				feedbackTimers.delete(timer)
				callback()
			}, delay)
			feedbackTimers.add(timer)
		}

		listContainer.addEventListener(
			'click',
			(e) => {
				const hitbox = (e.target as HTMLElement).closest<HTMLInputElement>(
					'.sp-checkbox-hitbox'
				)
				if (hitbox && e.detail > 0) {
					e.preventDefault()
					return
				}
				if (!(e.target as HTMLElement).closest<HTMLElement>('.row-menu-btn')) {
					closeRowMenu()
				}
				auditBackupController.close()

				const target = e.target as Element
				const likeBtn = target.closest<HTMLElement>('.sp-da-like-btn')
				if (likeBtn) {
					e.stopPropagation()
					closeRowMenu()
					const uri = likeBtn.dataset.trackUri
					if (!uri) return
					const row = likeBtn.closest<HTMLElement>('.track-row')
					const name =
						firstNonempty(
							row?.querySelector('.track-title')?.textContent.trim()
						) ?? 'Track'
					void toggleLike(
						{ uri, name, isrc: likeBtn.dataset.isrc },
						row?.dataset.familyId
					)
					return
				}
				const coverBtn = target.closest('.track-cover-btn')
				if (coverBtn) {
					const row = coverBtn.closest<HTMLElement>('.track-row')
					if (row) playPreview(row)
					return
				}

				const jumpBtn = (e.target as HTMLElement).closest<HTMLElement>(
					'.jump-exact-btn'
				)
				if (jumpBtn) {
					const targetFamilyId = jumpBtn.dataset.familyId
					if (!targetFamilyId) return

					tabScrollPositions[activeTab] = listContainer.scrollTop
					searchQuery = ''
					searchBox.value = ''

					activeTab = 'confident'
					tabConfidentBtn.classList.add('active')
					tabPossibleBtn.classList.remove('active')
					exactSubtitle.style.display = 'block'
					possibleSubtitle.style.display = 'none'

					renderList(false)

					const targetIndex = currentFilteredFamilies.findIndex(
						(f) => f.familyId === targetFamilyId
					)
					if (targetIndex !== -1) {
						const targetTop = familyOffsets[targetIndex] || 0
						const containerHeight = listContainer.clientHeight || 500
						const cardHeight = familyHeights[targetIndex] || 100
						const centeredTop = Math.max(
							0,
							targetTop - Math.floor((containerHeight - cardHeight) / 2)
						)

						listContainer.scrollTop = centeredTop
						tabScrollPositions.confident = centeredTop
						renderVisibleWindow()

						const targetCardEl = renderedCardsMap.get(targetFamilyId)
						if (targetCardEl) {
							targetCardEl.classList.remove('jump-highlight')
							void targetCardEl.offsetWidth
							targetCardEl.classList.add('jump-highlight')
							scheduleFeedback(
								() => targetCardEl.classList.remove('jump-highlight'),
								1500
							)
						}
					}
					return
				}

				const swapBtn = (e.target as HTMLElement).closest<HTMLElement>(
					'.swap-btn'
				)
				if (swapBtn) {
					closeRowMenu()
					const familyId = swapBtn.dataset.familyId
					const targetInstanceId = swapBtn.dataset.instanceId
					const family = familiesState.find((f) => f.familyId === familyId)
					if (!family) return

					const isConfident = activeTab === 'confident'
					const candidatePool = isConfident
						? family.confidentDuplicates
						: family.possibleDuplicates
					const candidateIndex = candidatePool.findIndex(
						(t) => t._instanceId === targetInstanceId
					)
					if (candidateIndex === -1) return

					const oldKeeper = family.keeper
					const newKeeper = candidatePool[candidateIndex]

					selectedSet.delete(newKeeper._instanceId)
					selectedSet.add(oldKeeper._instanceId)

					family.keeper = newKeeper
					candidatePool[candidateIndex] = oldKeeper

					if (isConfident) {
						family.confidentDuplicates.forEach((cand) => {
							cand._suspicionScore = calculateConfidentSuspicionScore(
								family.keeper,
								cand,
								getCleanTitle
							)
						})
						family.confidentDuplicates.sort(
							(a, b) => (b._suspicionScore ?? 0) - (a._suspicionScore ?? 0)
						)
						family._maxSuspicionScore =
							family.confidentDuplicates.length > 0
								? Math.max(
										...family.confidentDuplicates.map(
											(cd) => cd._suspicionScore ?? -1000
										)
									)
								: -1000
					} else {
						family.possibleDuplicates.forEach((cand) => {
							const scoreObj = calculatePossibleDuplicateScore(
								family.keeper,
								cand,
								getCleanTitle
							)
							cand._possibleScore = scoreObj.score
							cand._possibleReason = scoreObj.reason
						})
						family._maxPossibleScore =
							family.possibleDuplicates.length > 0
								? Math.max(
										0,
										...family.possibleDuplicates.map(
											(pd) => pd._possibleScore ?? 0
										)
									)
								: 0
						family.possibleDuplicates.sort(
							(a, b) => (b._possibleScore ?? 0) - (a._possibleScore ?? 0)
						)
					}
					const oldCardEl = renderedCardsMap.get(family.familyId)
					if (oldCardEl) {
						oldCardEl
							.querySelectorAll('img.track-cover[data-track-uri]')
							.forEach((img) => imgObserver.unobserve(img))
						oldCardEl.remove()
						renderedCardsMap.delete(family.familyId)
					}
					updateSummary()
					updateSelectAllState()
					renderVisibleWindow()
					return
				}

				const isrcTag = (e.target as HTMLElement).closest<HTMLElement>(
					'.isrc-tag'
				)
				if (isrcTag) {
					const textToCopy =
						firstNonempty(isrcTag.dataset.copyText, isrcTag.dataset.isrc) ?? ''
					const showCopied = () => {
						if (signal.aborted) return
						const original = isrcTag.textContent
						isrcTag.textContent = 'Copied!'
						scheduleFeedback(() => {
							isrcTag.textContent = original
						}, 1000)
					}
					const fallbackCopy = () => {
						if (signal.aborted) return
						const ta = document.createElement('textarea')
						try {
							ta.value = textToCopy
							ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;'
							document.body.appendChild(ta)
							ta.select()
							// oxlint-disable-next-line typescript/no-deprecated -- Fallback for hosts without Clipboard API access.
							document.execCommand('copy')
							showCopied()
						} catch {
							return
						} finally {
							ta.remove()
						}
					}
					const { clipboard } = navigator as Partial<Navigator>
					if (clipboard) {
						void clipboard.writeText(textToCopy).then(showCopied, fallbackCopy)
					} else {
						fallbackCopy()
					}
					return
				}

				const rowMenuBtn = (e.target as HTMLElement).closest<HTMLElement>(
					'.row-menu-btn'
				)
				if (rowMenuBtn) {
					rowMenu.open(rowMenuBtn)
					return
				}
			},
			{ signal }
		)

		listContainer.addEventListener(
			'dblclick',
			(event) => {
				const target = event.target as Element
				if (
					target.closest(
						'.sp-checkbox-hitbox, .row-checkbox, .swap-btn, .jump-exact-btn, .row-menu-btn, .isrc-tag, .sp-da-like-btn'
					)
				) {
					return
				}
				const row = target.closest<HTMLElement>('.track-row')
				if (!row) return
				event.preventDefault()
				window.getSelection()?.removeAllRanges()
				playPreview(row)
			},
			{ signal }
		)

		signal.addEventListener(
			'abort',
			() => {
				closeRowMenu()
				clearTimeout(searchDebounceTimer)
				clearTimeout(badgeTooltipTimer)
				feedbackTimers.forEach((timer) => clearTimeout(timer))
				feedbackTimers.clear()
				imgObserver.disconnect()
				miniPlayer.destroy()
				unsubscribe()
			},
			{ once: true }
		)

		renderList()
		updateSummary()
	})
}
