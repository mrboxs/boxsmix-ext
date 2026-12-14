import { notificationMode } from '../../spotify/storage.ts'
import { CHAT_IMAGE_VIEWER_ID, syncChatSettingsFooter } from '../chat/layout.ts'
import { DATE_ADDED_WARNING_KEYS } from '../playlist-actions/date-added.ts'
import type { SettingsModalDependencies } from './dependencies.ts'
import { removeSettingsOverlay, requireControl } from './dialog-dom.ts'
import type { SettingsOverlay } from './dialog-dom.ts'
import { bindNotificationHistory } from './notification-history.ts'
import { renderSettingsMarkup } from './settings-markup.ts'
import type { createUpdateHistory } from './update-history.ts'

export const SETTINGS_OVERLAY_ID = 'boxsmix-settings-overlay'

type SettingsModalActions = {
	saveSettings: () => void
	showBackup: () => void
	updateHistory: ReturnType<typeof createUpdateHistory>
}

export function openSettingsModal(
	deps: SettingsModalDependencies,
	{ saveSettings, updateHistory, showBackup }: SettingsModalActions
) {
	const {
		preferences,
		storage,
		notificationHistory,
		artistDiscography,
		chatController,
		extraColumns,
		genreBlacklist,
		genreTags,
		likeButton,
		nowPlayingData,
		ui,
	} = deps
	removeSettingsOverlay(SETTINGS_OVERLAY_ID)
	const events = new AbortController()
	const { signal } = events
	const overlay: SettingsOverlay = document.createElement('div')
	overlay.id = SETTINGS_OVERLAY_ID
	overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7);
        backdrop-filter: blur(5px);
        -webkit-backdrop-filter: blur(5px);
        z-index: 2002;
        display: flex; justify-content: center; align-items: center;
        opacity: 0;
        transition: opacity 0.2s ease;
    `

	const modalContainer = document.createElement('div')
	modalContainer.className =
		'boxsmix-settings boxsmix-modal-container boxsmix-font-scope'
	modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        width: min(550px, 92vw) !important;
        max-width: 550px !important;
        min-width: min(340px, 92vw) !important;
        max-height: 90vh !important;
        min-height: 0 !important;
        flex-shrink: 0 !important;
        border-radius: 30px;
        overflow: hidden;
        border: 2px solid #282828;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        display: flex;\x20
        flex-direction: column;
        z-index: 2003;
        box-shadow: 0 16px 48px rgba(0,0,0,0.5);
    `

	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })
	shadowRoot.innerHTML = renderSettingsMarkup(deps, updateHistory.hasNewUpdate)

	const closeModal = () => {
		if (signal.aborted) return
		events.abort()
		overlay.style.opacity = '0'
		overlay.style.pointerEvents = 'none'
		chatController.closeWithSettings(() => overlay.remove())
	}

	overlay._cleanup = () => {
		events.abort()
		chatController.removeImmediately()
	}

	overlay.addEventListener(
		'click',
		(event) => {
			if (event.target === overlay && !chatController.hasDraft()) closeModal()
		},
		{ signal }
	)

	document.body.appendChild(overlay)
	overlay.appendChild(modalContainer)

	syncChatSettingsFooter(
		shadowRoot.querySelector<HTMLElement>('.boxsmix-settings-footer')
	)

	const scrollContainerForTooltips = shadowRoot.querySelector<HTMLElement>(
		'.sp-settings-main-section'
	)
	shadowRoot
		.querySelectorAll<HTMLElement>('.tooltip-container')
		.forEach((container) => {
			container.addEventListener('mouseenter', () => {
				window.requestAnimationFrame(() => {
					if (signal.aborted) return
					const tooltip =
						container.querySelector<HTMLElement>('.custom-tooltip')
					if (!tooltip || !scrollContainerForTooltips) return

					tooltip.classList.remove('flip-bottom')

					const tooltipRect = tooltip.getBoundingClientRect()
					const containerRect =
						scrollContainerForTooltips.getBoundingClientRect()

					if (tooltipRect.top < containerRect.top + 5) {
						tooltip.classList.add('flip-bottom')
					}
				})
			})
		})

	const liveChatBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#liveChatBtn'
	)
	chatController.restore(liveChatBtn)

	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			if (signal.aborted) return
			overlay.style.opacity = '1'
			chatController.reveal()
		})
	})

	liveChatBtn.addEventListener('click', () => {
		chatController.toggle()
	})

	ui.closeMenu()

	const modalContainerElement = document.querySelector<HTMLElement>(
		'.main-popupModal-container'
	)
	if (modalContainerElement) {
		modalContainerElement.style.zIndex = '2000'
	}

	ui.preventDragCloseModal(signal)

	requireControl<HTMLButtonElement>(
		shadowRoot,
		'#closeSettingsModal'
	).addEventListener('click', closeModal)
	shadowRoot
		.querySelector<HTMLButtonElement>('#backupRestoreSettingsBtn')
		?.addEventListener('click', () => {
			showBackup()
		})
	const versionTagBtn =
		shadowRoot.querySelector<HTMLElement>('#boxsmixVersionTag')
	if (versionTagBtn) {
		versionTagBtn.addEventListener('click', () => {
			updateHistory.markSeen()
			const dot = shadowRoot.querySelector<HTMLElement>('#boxsmixVersionDot')
			if (dot) dot.remove()
			void updateHistory.show()
		})
	}

	const showShuffleContextMenuToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#showShuffleContextMenuToggle'
	)
	const addToQueueToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#addToQueueToggle'
	)
	const createPlaylistToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#createPlaylistToggle'
	)
	const createPlaylistSwitchLabel = requireControl<HTMLElement>(
		shadowRoot,
		'#createPlaylistSwitchLabel'
	)
	const createPlaylistSettingRow = requireControl<HTMLElement>(
		shadowRoot,
		'#createPlaylistSettingRow'
	)
	const sortCurrentPlaylistToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#sortCurrentPlaylistToggle'
	)
	const sortCurrentPlaylistSwitchLabel = requireControl<HTMLElement>(
		shadowRoot,
		'#sortCurrentPlaylistSwitchLabel'
	)
	const sortCurrentPlaylistSettingRow = requireControl<HTMLElement>(
		shadowRoot,
		'#sortCurrentPlaylistSettingRow'
	)
	const openPlaylistAfterSortToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#openPlaylistAfterSortToggle'
	)
	const createPlaylistPrivateToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#createPlaylistPrivateToggle'
	)
	const openPlaylistAfterSortSwitchLabel = requireControl<HTMLElement>(
		shadowRoot,
		'#openPlaylistAfterSortSwitchLabel'
	)
	const openPlaylistAfterSortSettingRow = requireControl<HTMLElement>(
		shadowRoot,
		'#openPlaylistAfterSortSettingRow'
	)
	const colorSortModeSelect = requireControl<HTMLSelectElement>(
		shadowRoot,
		'#colorSortModeSelect'
	)
	const placePlaylistsInFolderToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#placePlaylistsInFolderToggle'
	)
	const folderNameSettingsBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#folderNameSettingsBtn'
	)
	const changeTitleOnCreateToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#changeTitleOnCreateToggle'
	)
	const changeDescriptionOnCreateToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#changeDescriptionOnCreateToggle'
	)
	const changeTitleOnModifyToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#changeTitleOnModifyToggle'
	)
	const changeDescriptionOnModifyToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#changeDescriptionOnModifyToggle'
	)
	const overwriteCustomDescriptionToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#overwriteCustomDescriptionToggle'
	)
	const showGenreTagsToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#showGenreTagsToggle'
	)
	const showGenresContextMenuToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#showGenresContextMenuToggle'
	)
	const genreSourcesSettingsBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#genreSourcesSettingsBtn'
	)
	genreBlacklist.bindSettings(shadowRoot)
	nowPlayingData.bindSettings(shadowRoot)
	const vinyl = requireControl<HTMLInputElement>(shadowRoot, '#vinylModeToggle')
	const notification = requireControl<HTMLSelectElement>(
		shadowRoot,
		'#mixNotification'
	)
	notification.addEventListener('change', () =>
		window.__boxsmix?.setNotification(notification.value)
	)
	function syncMixSettings() {
		notification.disabled = !window.__boxsmix
		if (window.__boxsmix) {
			notification.value = notificationMode(window.__boxsmix.settings)
		}
		vinyl.disabled = !window.__boxsmix
		vinyl.checked = window.__boxsmix?.settings.vinyl ?? false
	}
	syncMixSettings()
	if (vinyl.disabled) {
		window.addEventListener('boxsmix-mixer-ready', syncMixSettings, {
			once: true,
			signal,
		})
	}
	vinyl.addEventListener('change', () => {
		window.__boxsmix?.setToggle('vinyl', vinyl.checked)
	})
	likeButton.bindSettings(shadowRoot)
	const useEnergyWaveShuffleToggle = requireControl<HTMLInputElement>(
		shadowRoot,
		'#useEnergyWaveShuffleToggle'
	)
	const energyWaveSettingsBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#energyWaveSettingsBtn'
	)

	showGenreTagsToggle.addEventListener('change', () => {
		genreTags.settings.showGenreTags = showGenreTagsToggle.checked
		saveSettings()
		void genreTags.displayGenreTags()
		void genreTags.updateArtistPageGenres()
	})

	genreSourcesSettingsBtn.disabled = !showGenreTagsToggle.checked

	showGenreTagsToggle.addEventListener('change', () => {
		genreSourcesSettingsBtn.disabled = !showGenreTagsToggle.checked
	})

	showGenresContextMenuToggle.addEventListener('change', () => {
		genreTags.settings.showGenresContextMenu =
			showGenresContextMenuToggle.checked
		saveSettings()
	})

	genreSourcesSettingsBtn.addEventListener('click', () => {
		if (!genreSourcesSettingsBtn.disabled) {
			genreTags.showGenreTagsSettingsModal()
		}
	})

	function updateOpenPlaylistAfterSortToggleState() {
		const isCreatePlaylistOn = createPlaylistToggle.checked
		const isModifyCurrentPlaylistActive =
			sortCurrentPlaylistToggle.checked && !sortCurrentPlaylistToggle.disabled
		const shouldBeEnabled =
			(isCreatePlaylistOn && !isModifyCurrentPlaylistActive) ||
			isModifyCurrentPlaylistActive
		openPlaylistAfterSortToggle.disabled = !shouldBeEnabled
		openPlaylistAfterSortSwitchLabel.classList.toggle(
			'disabled',
			!shouldBeEnabled
		)
		openPlaylistAfterSortSettingRow.classList.toggle(
			'dependent-disabled',
			!shouldBeEnabled
		)
		openPlaylistAfterSortToggle.checked =
			preferences.openPlaylistAfterSortEnabled
	}

	function updateChangeTitleToggleState() {
		changeTitleOnModifyToggle.disabled = false
		shadowRoot
			.querySelector<HTMLElement>('#changeTitleOnModifySwitchLabel')
			?.classList.remove('disabled')
		shadowRoot
			.querySelector<HTMLElement>('#changeTitleOnModifySettingRow')
			?.classList.remove('dependent-disabled')
		changeTitleOnModifyToggle.checked = preferences.changeTitleOnModify

		changeDescriptionOnModifyToggle.disabled = false
		shadowRoot
			.querySelector<HTMLElement>('#changeDescriptionOnModifySwitchLabel')
			?.classList.remove('disabled')
		shadowRoot
			.querySelector<HTMLElement>('#changeDescriptionOnModifySettingRow')
			?.classList.remove('dependent-disabled')
		changeDescriptionOnModifyToggle.checked =
			preferences.changeDescriptionOnModify

		const overwriteToggle = shadowRoot.querySelector<HTMLInputElement>(
			'#overwriteCustomDescriptionToggle'
		)
		if (overwriteToggle) {
			const isDescOn =
				preferences.changeDescriptionOnModify ||
				preferences.changeDescriptionOnCreate
			overwriteToggle.disabled = !isDescOn
			shadowRoot
				.querySelector<HTMLElement>('#overwriteCustomDescriptionSwitchLabel')
				?.classList.toggle('disabled', !isDescOn)
			shadowRoot
				.querySelector<HTMLElement>('#overwriteCustomDescriptionSettingRow')
				?.classList.toggle('dependent-disabled', !isDescOn)
			overwriteToggle.checked = preferences.overwriteCustomDescription
		}
	}

	function updateSortCurrentPlaylistToggleState() {
		const isCreatePlaylistOn = createPlaylistToggle.checked
		sortCurrentPlaylistToggle.disabled = !isCreatePlaylistOn
		sortCurrentPlaylistSwitchLabel.classList.toggle(
			'disabled',
			!isCreatePlaylistOn
		)
		sortCurrentPlaylistSettingRow.classList.toggle(
			'dependent-disabled',
			!isCreatePlaylistOn
		)

		placePlaylistsInFolderToggle.disabled = false
		shadowRoot
			.querySelector<HTMLElement>('#placePlaylistsInFolderSwitchLabel')
			?.classList.remove('disabled')
		shadowRoot
			.querySelector<HTMLElement>('#placePlaylistsInFolderSettingRow')
			?.classList.remove('dependent-disabled')

		folderNameSettingsBtn.disabled = !placePlaylistsInFolderToggle.checked

		if (!isCreatePlaylistOn) {
			sortCurrentPlaylistToggle.checked = false
		} else {
			sortCurrentPlaylistToggle.checked = preferences.sortCurrentPlaylistEnabled
		}
		updateOpenPlaylistAfterSortToggleState()
		updateChangeTitleToggleState()

		const isModifyCurrentOn =
			sortCurrentPlaylistToggle.checked && !sortCurrentPlaylistToggle.disabled
		const largeBehaviorSelect = shadowRoot.querySelector<HTMLSelectElement>(
			'#preserveDateBehaviorSelect'
		)
		if (largeBehaviorSelect) {
			largeBehaviorSelect.disabled = !isModifyCurrentOn
			const settingRow = shadowRoot.querySelector<HTMLElement>(
				'#preserveDateBehaviorSetting'
			)
			if (settingRow) {
				settingRow.classList.toggle('dependent-disabled', !isModifyCurrentOn)
			}
		}
	}

	function updateCreatePlaylistToggleState() {
		const isAddToQueueOn = addToQueueToggle.checked
		if (!isAddToQueueOn) {
			createPlaylistToggle.checked = true
			createPlaylistToggle.disabled = true
			createPlaylistSwitchLabel.classList.add('disabled')
			createPlaylistSettingRow.classList.add('forced')
			if (!preferences.createPlaylistAfterSort) {
				preferences.createPlaylistAfterSort = true
				saveSettings()
			}
		} else {
			createPlaylistToggle.disabled = false
			createPlaylistSwitchLabel.classList.remove('disabled')
			createPlaylistSettingRow.classList.remove('forced')
			createPlaylistToggle.checked = preferences.createPlaylistAfterSort
		}
		updateSortCurrentPlaylistToggleState()
	}

	colorSortModeSelect.addEventListener('change', () => {
		preferences.colorSortMode = colorSortModeSelect.value
		saveSettings()
	})

	const localFilesHandlingSelect = shadowRoot.querySelector<HTMLSelectElement>(
		'#localFilesHandlingSelect'
	)
	if (localFilesHandlingSelect) {
		localFilesHandlingSelect.addEventListener('change', () => {
			preferences.localFilesHandling = localFilesHandlingSelect.value
			saveSettings()
		})
	}

	artistDiscography.bindSettings(shadowRoot)

	showShuffleContextMenuToggle.addEventListener('change', () => {
		preferences.showShuffleContextMenu = showShuffleContextMenuToggle.checked
		saveSettings()
	})

	addToQueueToggle.addEventListener('change', () => {
		preferences.addToQueueEnabled = addToQueueToggle.checked
		updateCreatePlaylistToggleState()
		saveSettings()
	})

	createPlaylistToggle.addEventListener('change', () => {
		if (!createPlaylistToggle.disabled) {
			preferences.createPlaylistAfterSort = createPlaylistToggle.checked
			updateSortCurrentPlaylistToggleState()
			saveSettings()
		}
	})

	energyWaveSettingsBtn.disabled = !useEnergyWaveShuffleToggle.checked

	useEnergyWaveShuffleToggle.addEventListener('change', () => {
		preferences.useEnergyWaveShuffle = useEnergyWaveShuffleToggle.checked
		energyWaveSettingsBtn.disabled = !preferences.useEnergyWaveShuffle
		saveSettings()
	})

	energyWaveSettingsBtn.addEventListener('click', () => {
		if (!energyWaveSettingsBtn.disabled) {
			showEnergyWaveSettingsModal()
		}
	})

	sortCurrentPlaylistToggle.addEventListener('change', () => {
		if (!sortCurrentPlaylistToggle.disabled) {
			preferences.sortCurrentPlaylistEnabled = sortCurrentPlaylistToggle.checked
			updateOpenPlaylistAfterSortToggleState()
			updateChangeTitleToggleState()

			const largeBehaviorSelect = shadowRoot.querySelector<HTMLSelectElement>(
				'#preserveDateBehaviorSelect'
			)
			if (largeBehaviorSelect) {
				largeBehaviorSelect.disabled = !preferences.sortCurrentPlaylistEnabled
				const settingRow = shadowRoot.querySelector<HTMLElement>(
					'#preserveDateBehaviorSetting'
				)
				if (settingRow) {
					settingRow.classList.toggle(
						'dependent-disabled',
						!preferences.sortCurrentPlaylistEnabled
					)
				}
			}

			saveSettings()
		}
	})

	changeTitleOnCreateToggle.addEventListener('change', () => {
		if (!changeTitleOnCreateToggle.disabled) {
			preferences.changeTitleOnCreate = changeTitleOnCreateToggle.checked
			saveSettings()
		}
	})

	changeDescriptionOnCreateToggle.addEventListener('change', () => {
		if (!changeDescriptionOnCreateToggle.disabled) {
			preferences.changeDescriptionOnCreate =
				changeDescriptionOnCreateToggle.checked
			updateChangeTitleToggleState()
			saveSettings()
		}
	})

	changeTitleOnModifyToggle.addEventListener('change', () => {
		if (!changeTitleOnModifyToggle.disabled) {
			preferences.changeTitleOnModify = changeTitleOnModifyToggle.checked
			saveSettings()
		}
	})

	changeDescriptionOnModifyToggle.addEventListener('change', () => {
		if (!changeDescriptionOnModifyToggle.disabled) {
			preferences.changeDescriptionOnModify =
				changeDescriptionOnModifyToggle.checked
			updateChangeTitleToggleState()
			saveSettings()
		}
	})

	overwriteCustomDescriptionToggle.addEventListener('change', () => {
		if (!overwriteCustomDescriptionToggle.disabled) {
			preferences.overwriteCustomDescription =
				overwriteCustomDescriptionToggle.checked
			saveSettings()
		}
	})

	const preserveDateBehaviorSelect = requireControl<HTMLSelectElement>(
		shadowRoot,
		'#preserveDateBehaviorSelect'
	)
	preserveDateBehaviorSelect.addEventListener('change', () => {
		preferences.preserveDateBehavior = preserveDateBehaviorSelect.value
		for (const key of DATE_ADDED_WARNING_KEYS) storage.removeItem(key)
		saveSettings()
	})

	openPlaylistAfterSortToggle.addEventListener('change', () => {
		if (!openPlaylistAfterSortToggle.disabled) {
			preferences.openPlaylistAfterSortEnabled =
				openPlaylistAfterSortToggle.checked
			saveSettings()
		}
	})

	createPlaylistPrivateToggle.addEventListener('change', () => {
		preferences.createPlaylistPrivate = createPlaylistPrivateToggle.checked
		saveSettings()
	})

	updateCreatePlaylistToggleState()

	folderNameSettingsBtn.disabled =
		!placePlaylistsInFolderToggle.checked ||
		placePlaylistsInFolderToggle.disabled

	placePlaylistsInFolderToggle.addEventListener('change', () => {
		if (!placePlaylistsInFolderToggle.disabled) {
			preferences.placePlaylistsInFolder = placePlaylistsInFolderToggle.checked
			folderNameSettingsBtn.disabled = !preferences.placePlaylistsInFolder
			saveSettings()
			const tooltip = shadowRoot.querySelector<HTMLElement>(
				'#placePlaylistsInFolderSettingRow .custom-tooltip'
			)
			if (tooltip) {
				tooltip.textContent = `Automatically place all created playlists inside a dedicated folder named "${preferences.boxsmixFolderName}".`
			}
		}
	})

	folderNameSettingsBtn.addEventListener('click', () => {
		if (!folderNameSettingsBtn.disabled) {
			showFolderNameModal()
		}
	})

	extraColumns.bindSettings(shadowRoot)

	setTimeout(() => {
		if (signal.aborted) return
		shadowRoot.querySelectorAll<HTMLElement>('.sliderx').forEach((sliderx) => {
			sliderx.style.transition = '.3s'
		})
	}, 50)

	const dismissNotificationHistory = bindNotificationHistory(
		shadowRoot,
		notificationHistory,
		signal
	)
	document.addEventListener(
		'keydown',
		(event) => {
			if (event.key !== 'Escape') return
			const otherModals = Array.from(
				document.querySelectorAll('.boxsmix-modal-container')
			).some((el) => el !== modalContainer)
			if (
				otherModals ||
				document.getElementById(CHAT_IMAGE_VIEWER_ID) ||
				document.getElementById('boxsmix-extra-cols-overlay')
			) {
				return
			}
			event.preventDefault()
			event.stopPropagation()
			if (!dismissNotificationHistory()) closeModal()
		},
		{ capture: true, signal }
	)

	function showEnergyWaveSettingsModal() {
		ui.showSimpleInputModal({
			title: 'Vibe & Flow Config',
			inputLabel: 'Queue size for large playlists:',
			inputValue: preferences.energyWaveShuffleLimit,
			dropdownOptions: [
				{ value: 'all', label: 'All Tracks (Uncapped)' },
				{ value: '1000', label: '1,000 Tracks (Fastest)' },
				{ value: '3000', label: '3,000 Tracks (Faster)' },
			],
			subtextHtml: `<span style="font-size: 12px; color: #888; line-height: 1.4;">Select how many tracks to queue for large playlists. Smaller sizes start faster.</span>`,
			onSave: (val, _saveBtn, closeInput) => {
				preferences.energyWaveShuffleLimit = val
				saveSettings()
				closeInput()
			},
		})
	}

	function showFolderNameModal() {
		ui.showSimpleInputModal({
			title: 'Customize Folder Name',
			inputLabel: 'Folder Name:',
			inputValue: preferences.boxsmixFolderName,
			onSave: (newName, _saveBtn, closeInput) => {
				if (newName) {
					preferences.boxsmixFolderName = newName
					saveSettings()
					const tooltip =
						document
							.querySelector<HTMLElement>('.boxsmix-settings')
							?.shadowRoot?.querySelector<HTMLElement>(
								'#placePlaylistsInFolderSettingRow .custom-tooltip'
							) ??
						document.querySelector<HTMLElement>(
							'#placePlaylistsInFolderSettingRow .custom-tooltip'
						)
					if (tooltip) {
						tooltip.textContent = `Automatically place all created playlists inside a dedicated folder named "${preferences.boxsmixFolderName}".`
					}
					closeInput()
				}
			},
		})
	}
}
