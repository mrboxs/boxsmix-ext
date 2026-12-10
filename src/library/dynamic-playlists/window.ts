import { penIconSvg, spinnerDownIconSvg } from '../icons.ts'
import {
	PLAYLIST_SCHEDULE_LABELS,
	readPlaylistSchedule,
	SCHEDULE_INPUT_REQUIRED,
} from '../playlist-schedule.ts'
import { firstNonempty } from '../track-format.ts'
import type { PlaylistSource } from '../playlist-sources.ts'
import type { DynamicPlaylistDependencies } from './dependencies.ts'
import { createOverlay, listenAsync, requiredElement } from './dialog-dom.ts'
import { showDynamicFilterModal } from './filter-modal.ts'
import { showDynamicGenreFilterModal } from './genre-modal.ts'
import type { DynamicJobStore } from './jobs.ts'
import { isDynamicJobDue } from './runner.ts'
import type { DynamicJobRunner } from './runner.ts'
import {
	STORAGE_KEY_DYNAMIC_SCHEDULE,
	STORAGE_KEY_DYNAMIC_SORT_DIRECTION,
	STORAGE_KEY_DYNAMIC_SORT_TYPE,
	STORAGE_KEY_DYNAMIC_UPDATE_SOURCE,
} from './settings.ts'
import { filterTargetPlaylists, validateTargetPlaylist } from './sources.ts'
import type {
	DynamicFilters,
	DynamicJob,
	DynamicSource,
	RootlistItem,
} from './types.ts'
import { jobFormMarkup, jobListMarkup } from './window-markup.ts'

const deleteJobIconSvg = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M.293.293a1 1 0 0 1 1.414 0L8 6.586 14.293.293a1 1 0 1 1 1.414 1.414L9.414 8l6.293 6.293a1 1 0 0 1-1.414 1.414L8 9.414l-6.293 6.293a1 1 0 0 1-1.414-1.414L6.586 8 .293 1.707a1 1 0 0 1 0-1.414z"></path></svg>`
const spinnerUpIconSvg = `<svg viewBox="0 0 24 24"><path d="M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z"></path></svg>`

function getAllPlaylistUris(
	items: Array<RootlistItem> | undefined
): Array<string> {
	return (items ?? []).flatMap((item) => {
		if (item.type === 'playlist') return [item.uri]
		return item.type === 'folder' ? getAllPlaylistUris(item.items) : []
	})
}

function jobStatusText(job: DynamicJob) {
	if (job.isDeleted) return '• Playlist not in library'
	if (job.initialFillPending) return '• First update pending'
	if (job.pendingReplacement) return '• Update pending'
	return ''
}

export function showDynamicPlaylistsWindow(
	deps: DynamicPlaylistDependencies,
	store: DynamicJobStore,
	runner: DynamicJobRunner
) {
	const {
		sources: trackSources,
		storage,
		sorting,
		schedules,
		playlists,
		ui,
	} = deps
	const {
		uri: URI,
		isLikedSongsPage,
		isLocalFilesPage,
		getLikedSongs,
	} = trackSources
	const {
		escapeHtml,
		showChangeSourceModal,
		showDetailedError,
		showConfirmationModal,
		showNotification,
		fallbackCover: FALLBACK_COVER_URI,
	} = ui
	const {
		getCustomScheduleDropdownHtml,
		getCustomSchedules,
		setupCustomSchedulePicker,
	} = schedules
	const { addJob, deleteJob, getJobs, updateJob, updateLibraryStatus } = store
	const { isRunning, onRunStateChange, runJob, tryRunJob } = runner
	const overlay = createOverlay('boxsmix-dynamic-playlist-modal')

	let userLibraryPromise: Promise<Array<PlaylistSource>> | undefined
	const readLibrary = () => (userLibraryPromise ??= deps.fetchUserLibrary())
	const isPlaylist = (uri: string) => URI.isPlaylistV1OrV2(uri)
	const getTargetPlaylistsLibraryPromise = async () =>
		filterTargetPlaylists(await readLibrary(), isPlaylist)
	const validateTarget = (items: Array<PlaylistSource>, jobId: string | null) =>
		validateTargetPlaylist(items, jobId, getJobs(), isPlaylist, playlists)
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7);
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        z-index: 2002; display: flex; justify-content: center; align-items: center;
        opacity: 0; transition: opacity 0.2s ease;
    `

	const modalContainer = document.createElement('div')
	modalContainer.className =
		'boxsmix-dynamic-playlist-window boxsmix-modal-container boxsmix-font-scope'
	modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        width: min(900px, 92vw) !important;
        max-width: 900px !important;
        min-width: min(340px, 92vw) !important;
        min-height: 0 !important;
        max-height: 90vh !important;
        flex-shrink: 0 !important;
        display: flex;
        flex-direction: column;
        border-radius: 30px;
        overflow: hidden;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 2px solid #282828;
        box-shadow: 0 20px 50px rgba(0,0,0,0.6);
    `
	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

	let isClosing = false
	const isOpen = () => overlay.isConnected && !isClosing
	const onDynamicWindowKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			if (
				document.getElementById('boxsmix-change-source-modal') ||
				document.getElementById('filter-overlay') ||
				document.getElementById('dynamic-genre-filter-overlay') ||
				document.getElementById('boxsmix-confirmation-overlay') ||
				document.getElementById('boxsmix-simple-input-overlay') ||
				document.querySelector('.boxsmix-simple-input-modal')
			) {
				return
			}
			e.preventDefault()
			e.stopPropagation()
			const cancelJobBtn =
				shadowRoot.querySelector<HTMLButtonElement>('#cancel-job-btn')
			if (cancelJobBtn) {
				cancelJobBtn.click()
			} else {
				closeModal()
			}
		}
	}
	document.addEventListener('keydown', onDynamicWindowKeyDown, true)
	overlay._cleanup = () => {
		isClosing = true
		document.removeEventListener('keydown', onDynamicWindowKeyDown, true)
		stopWatchingRuns()
	}

	const closeModal = () => {
		if (isClosing) return
		isClosing = true
		overlay._cleanup?.()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}
	overlay.addEventListener('click', (e) => {
		if (e.target === overlay) {
			e.preventDefault()
			e.stopPropagation()
		}
	})

	const formatTimeAgo = (timestamp: number | null | undefined) => {
		if (!timestamp) return 'Never'
		const seconds = Math.floor(
			(new Date().getTime() - new Date(timestamp).getTime()) / 1000
		)
		let interval = seconds / 31536000
		if (interval > 1) return Math.floor(interval) + ' years ago'
		interval = seconds / 2592000
		if (interval > 1) return Math.floor(interval) + ' months ago'
		interval = seconds / 86400
		if (interval > 1) return Math.floor(interval) + ' days ago'
		interval = seconds / 3600
		if (interval > 1) return Math.floor(interval) + ' hours ago'
		interval = seconds / 60
		if (interval > 1) return Math.floor(interval) + ' minutes ago'
		return 'Just now'
	}

	const stopWatchingRuns = onRunStateChange((id, running) => {
		for (const button of shadowRoot.querySelectorAll<HTMLButtonElement>(
			'.job-run-btn'
		)) {
			if (button.dataset.jobId !== id) continue
			button.disabled = running
			if (running) continue
			const row = button.closest<HTMLElement>('.job-item')
			const job = getJobs().find((item) => item.id === id)
			if (row && job) {
				requiredElement(row, '.job-last-run').textContent =
					`Last run: ${formatTimeAgo(job.lastRun)}`
				requiredElement(row, '.job-deleted-status').textContent =
					jobStatusText(job)
			}
		}
	})

	const renderJobList = () => {
		if (isClosing) return
		const jobs = getJobs()
		const scheduleMap = new Map(PLAYLIST_SCHEDULE_LABELS)
		getCustomSchedules().forEach((schedule) => {
			scheduleMap.set(String(schedule.value), schedule.text)
		})

		const sortByParent = sorting
			.getMenuItems()
			.find((i) => i.sortType === 'sortByParent')
		const shuffleItem = sorting
			.getMenuItems()
			.find((i) => i.sortType === 'shuffle')
		const allSortOptions = [
			...(sortByParent?.children ?? []).flatMap((opt) =>
				opt.type === 'parent' && opt.children ? opt.children : opt
			),
			shuffleItem,
		]
		const sortTypeMap = allSortOptions.reduce<Record<string, string>>(
			(acc, item) => {
				if (item?.sortType && item.text) {
					acc[item.sortType] = item.text
				}
				return acc
			},
			{}
		)

		let jobsHtml = jobs
			.map((job) => {
				const isReversedText =
					job.sortDirection === 'reversed' && job.sortType !== 'shuffle'
						? ' (Reversed)'
						: ''
				return `
            <div class="job-item ${job.isDeleted ? 'deleted' : ''}">
            <div class="job-cover-art-container">
                <img
                    alt="${escapeHtml(firstNonempty(job.targetPlaylistName, job.sourceName))}"
                    style="visibility: hidden;"
                >
            </div>
                <div class="job-details">
                    <span class="job-source-name" title="${escapeHtml(firstNonempty(job.targetPlaylistName, job.sourceName))}">${escapeHtml(firstNonempty(job.targetPlaylistName, job.sourceName))}</span>
                    <span class="job-info">${escapeHtml(sortTypeMap[job.sortType] || 'Unknown Sort')}${isReversedText} &bull; ${escapeHtml(scheduleMap.get(String(job.schedule)) ?? 'Custom')}</span>
                    <div class="job-status-line">
                        <span class="job-last-run">Last run: ${formatTimeAgo(job.lastRun)}</span>
                        <span class="job-deleted-status">${jobStatusText(job)}</span>
                    </div>
                </div>
                <div class="job-actions">
                    <button class="job-action-btn job-run-btn" title="Run Now" ${isRunning(job.id) ? 'disabled' : ''}>&#x25B6;</button>
                    <button class="job-action-btn job-edit-btn" title="Edit Job">${penIconSvg}</button>
                    <button class="job-action-btn job-delete-btn" title="Delete Job">
                        ${deleteJobIconSvg}
                    </button>
                </div>
            </div>
        `
			})
			.join('')

		if (jobs.length === 0) {
			jobsHtml = `<div class="no-jobs-message">No dynamic playlists scheduled.</div>`
		}

		shadowRoot.innerHTML = jobListMarkup(jobsHtml, ui.placeholderSvg)

		const rows = Array.from(
			shadowRoot.querySelectorAll<HTMLElement>('.job-item')
		)
		for (const [index, job] of jobs.entries()) {
			const row = rows[index]
			row.dataset.jobId = job.id
			for (const button of row.querySelectorAll<HTMLButtonElement>(
				'.job-action-btn'
			)) {
				button.dataset.jobId = job.id
			}
			const img = requiredElement<HTMLImageElement>(
				row,
				'.job-cover-art-container img'
			)
			img.addEventListener('load', () => {
				img.style.visibility = 'visible'
			})
			img.addEventListener('error', () => {
				img.style.visibility = 'hidden'
			})
			if (job.coverUrl) img.src = job.coverUrl
		}

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#closeDynamicPlaylistModal'
		).addEventListener('click', closeModal)
		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#create-new-job-btn'
		).addEventListener('click', () => {
			const content = shadowRoot.querySelector<HTMLElement>(
				'.dynamic-playlist-modal'
			)
			if (content) {
				content.style.transition = 'opacity 0.2s ease'
				content.style.opacity = '0'
				setTimeout(() => renderJobForm(), 200)
			} else {
				renderJobForm()
			}
		})

		shadowRoot.querySelectorAll<HTMLElement>('.job-run-btn').forEach((btn) => {
			listenAsync(btn, 'click', async (e) => {
				const jobId = (e.currentTarget as HTMLElement).dataset.jobId
				const job = getJobs().find((j) => j.id === jobId)
				if (!job || isRunning(job.id)) return

				const executeJobRun = async (
					targetJob: DynamicJob,
					isInitial = false
				) => {
					const run = tryRunJob(
						targetJob,
						isInitial,
						isInitial || isDynamicJobDue(targetJob, Date.now())
					)
					if (!run) {
						showNotification(
							'This Dynamic Playlist job is already running.',
							true
						)
						return
					}
					closeModal()
					const stickyNotification = showNotification(
						`${isInitial ? 'Creating' : 'Updating'} Dynamic Playlist: ${targetJob.targetPlaylistName}...`,
						'sticky'
					)
					try {
						const updatedJob = await run
						stickyNotification.remove()
						showNotification(
							`Dynamic playlist "${updatedJob.targetPlaylistName}" was ${isInitial ? 'created and ' : ''}updated.`
						)
					} catch (error) {
						stickyNotification.remove()
						showDetailedError(
							error,
							`Failed to manually run dynamic playlist job for "${targetJob.targetPlaylistName}"`
						)
					}
				}

				if (job.isDeleted || !job.targetPlaylistUri) {
					const recoveryChoice = await showConfirmationModal({
						title: 'Target Playlist Not Found',
						description: `"${escapeHtml(firstNonempty(job.targetPlaylistName, job.sourceName) ?? 'This playlist')}" is not in your library. Would you like to link this job to an existing playlist or create a new playlist using these rules?`,
						confirmText: 'Link Existing',
						neutralText: 'Create New',
						cancelText: 'Cancel',
					})

					if (recoveryChoice === 'confirm') {
						void showChangeSourceModal(
							'Select Target Playlist',
							getTargetPlaylistsLibraryPromise(),
							(selectedData) => {
								const picked = selectedData.at(0)
								const current = getJobs().find((item) => item.id === job.id)
								if (!picked || !current) return
								if (isRunning(current.id)) {
									showNotification(
										'This Dynamic Playlist job is already running.',
										true
									)
									return
								}
								const linked = updateJob({
									...current,
									targetPlaylistUri: picked.uri,
									targetPlaylistName: firstNonempty(
										picked.name,
										current.targetPlaylistName
									),
									coverUrl: firstNonempty(picked.coverUrl, current.coverUrl),
									isDeleted: false,
									initialFillPending: undefined,
									pendingReplacement: undefined,
									retryScheduledRun: undefined,
								})
								if (linked) void executeJobRun(linked, false)
							},
							{
								isMultiSelect: false,
								descriptionText:
									'Select an existing playlist you own or paste its link.',
								validateSelection: (selectedData) =>
									validateTarget(selectedData, job.id),
							}
						)
					} else if (recoveryChoice === 'neutral') {
						await executeJobRun(job, true)
					}
					return
				}

				await executeJobRun(job, false)
			})
		})

		shadowRoot.querySelectorAll<HTMLElement>('.job-edit-btn').forEach((btn) => {
			btn.addEventListener('click', (e) => {
				const jobId = (e.currentTarget as HTMLElement).dataset.jobId
				const jobToEdit = getJobs().find((j) => j.id === jobId)
				if (jobToEdit) {
					const content = shadowRoot.querySelector<HTMLElement>(
						'.dynamic-playlist-modal'
					)
					if (content) {
						content.style.transition = 'opacity 0.2s ease'
						content.style.opacity = '0'
						setTimeout(() => renderJobForm(jobToEdit), 200)
					} else {
						renderJobForm(jobToEdit)
					}
				}
			})
		})

		shadowRoot
			.querySelectorAll<HTMLElement>('.job-delete-btn')
			.forEach((btn) => {
				listenAsync(btn, 'click', async (e) => {
					const jobId = (e.currentTarget as HTMLElement).dataset.jobId
					const job = getJobs().find((j) => j.id === jobId)
					if (!job) return

					const confirmed = await showConfirmationModal({
						title: 'Remove Dynamic Playlist Job?',
						description: `This will stop BoxsMix from managing "${escapeHtml(firstNonempty(job.targetPlaylistName, job.sourceName))}", but will NOT delete the playlist from Spotify. Are you sure?`,
						confirmText: 'Remove',
						cancelText: 'Cancel',
					})

					if (confirmed === 'confirm') {
						await deleteJob(job.id)
						renderJobList()
					}
				})
			})

		void (async () => {
			try {
				const items = await playlists.getRootlistItems()
				if (!isOpen()) return
				const userPlaylistUris = new Set(getAllPlaylistUris(items))
				const updatePromises = jobs.map(async (job, index) => {
					if (!job.targetPlaylistUri) return
					const row = rows[index]
					const patch: Pick<
						DynamicJob,
						'isDeleted' | 'coverUrl' | 'targetPlaylistName'
					> = {}

					if (!userPlaylistUris.has(job.targetPlaylistUri)) {
						if (!job.isDeleted) patch.isDeleted = true
					} else {
						try {
							const meta = await playlists.getMetadata(job.targetPlaylistUri)
							if (job.isDeleted) patch.isDeleted = false
							const coverUrl = meta.images?.at(-1)?.url
							if (coverUrl && coverUrl !== job.coverUrl) {
								patch.coverUrl = coverUrl
							}
							if (meta.name && meta.name !== job.targetPlaylistName) {
								patch.targetPlaylistName = meta.name
							}
						} catch (error) {
							console.warn(
								`[BoxsMix Dynamic] Could not verify details for "${job.sourceName}".`,
								error
							)
							return
						}
					}

					if (
						!isOpen() ||
						!row.isConnected ||
						Object.keys(patch).length === 0
					) {
						return
					}
					const current = updateLibraryStatus(job, patch)
					if (!current) return

					if (patch.isDeleted !== undefined) {
						row.classList.toggle('deleted', patch.isDeleted)
						requiredElement(row, '.job-deleted-status').textContent =
							jobStatusText(current)
						requiredElement(row, '.job-last-run').textContent =
							`Last run: ${formatTimeAgo(current.lastRun)}`
					}
					if (patch.coverUrl) {
						const img = requiredElement<HTMLImageElement>(
							row,
							'.job-cover-art-container img'
						)
						img.style.visibility = 'hidden'
						img.src = patch.coverUrl
					}
					if (patch.targetPlaylistName) {
						const name = requiredElement(row, '.job-source-name')
						name.textContent = patch.targetPlaylistName
						name.title = patch.targetPlaylistName
					}
				})

				await Promise.all(updatePromises)
			} catch (error) {
				console.warn(
					'[BoxsMix Dynamic] Could not verify playlist library status.',
					error
				)
			}
		})()
	}

	const renderJobForm = (jobToEdit: DynamicJob | null = null) => {
		if (isClosing) return
		void readLibrary()
		const isEditing = jobToEdit !== null
		let jobFilters: DynamicFilters = { ...jobToEdit?.filters }
		const sources: Array<DynamicSource> =
			jobToEdit?.sources?.map((source) => ({ ...source })) ?? []
		let targetMode: 'existing' | 'new' = isEditing ? 'existing' : 'new'
		let linkedTargetPlaylist: (PlaylistSource & { isDeleted: boolean }) | null =
			isEditing && jobToEdit.targetPlaylistUri
				? {
						uri: jobToEdit.targetPlaylistUri,
						name:
							firstNonempty(
								jobToEdit.targetPlaylistName,
								jobToEdit.sourceName
							) ?? 'Linked Playlist',
						coverUrl: firstNonempty(jobToEdit.coverUrl) ?? null,
						isDeleted: Boolean(jobToEdit.isDeleted),
					}
				: null
		let hasUserEditedName = isEditing

		let currentDeduplicate = Boolean(jobToEdit?.deduplicate)
		let currentUpdateFromSource = isEditing
			? Boolean(jobToEdit.updateFromSource)
			: storage.getItem(STORAGE_KEY_DYNAMIC_UPDATE_SOURCE) === null
				? true
				: storage.getItem(STORAGE_KEY_DYNAMIC_UPDATE_SOURCE) === 'true'

		const savedSortType =
			firstNonempty(storage.getItem(STORAGE_KEY_DYNAMIC_SORT_TYPE)) ??
			'playCount'
		const savedSortDirection =
			firstNonempty(storage.getItem(STORAGE_KEY_DYNAMIC_SORT_DIRECTION)) ??
			'standard'
		const savedSchedule =
			firstNonempty(storage.getItem(STORAGE_KEY_DYNAMIC_SCHEDULE)) ?? '86400000'

		const sortByParent = sorting
			.getMenuItems()
			.find((i) => i.sortType === 'sortByParent')
		const shuffleItem = sorting
			.getMenuItems()
			.find((i) => i.sortType === 'shuffle')

		const sortChildren = [...(sortByParent?.children ?? [])]
		const releaseDateIndex = sortChildren.findIndex(
			(item) => item.sortType === 'releaseDate'
		)

		if (shuffleItem) {
			if (releaseDateIndex !== -1) {
				sortChildren.splice(releaseDateIndex + 1, 0, shuffleItem)
			} else sortChildren.push(shuffleItem)
		}

		const sortOptions = sortChildren
			.flatMap((opt) => {
				if (opt.type === 'parent' && opt.children) {
					return opt.children.map(
						(childOpt) =>
							`<option value="${childOpt.sortType}" ${(isEditing ? jobToEdit.sortType : savedSortType) === childOpt.sortType ? 'selected' : ''}>${childOpt.text}</option>`
					)
				} else if (opt.sortType) {
					return [
						`<option value="${opt.sortType}" ${(isEditing ? jobToEdit.sortType : savedSortType) === opt.sortType ? 'selected' : ''}>${opt.text}</option>`,
					]
				}
				return []
			})
			.join('')

		shadowRoot.innerHTML = jobFormMarkup({
			isEditing,
			limitEnabled: Boolean(jobToEdit?.limitEnabled),
			targetMode,
			sortOptions,
			sortDirection: isEditing ? jobToEdit.sortDirection : savedSortDirection,
			schedule: String(isEditing ? jobToEdit.schedule : savedSchedule),
			customOptions: getCustomScheduleDropdownHtml(
				isEditing ? jobToEdit.schedule : savedSchedule
			),
			currentDeduplicate,
			currentUpdateFromSource,
		})
		const mainSectionEl = shadowRoot.querySelector<HTMLElement>(
			'.sp-dp-main-section'
		)
		shadowRoot
			.querySelectorAll<HTMLElement>('.tooltip-container')
			.forEach((container) => {
				const tooltip = container.querySelector<HTMLElement>('.custom-tooltip')
				if (!tooltip) return

				container.addEventListener('mouseenter', () => {
					const boundsEl = mainSectionEl ?? modalContainer
					const containerRect = container.getBoundingClientRect()
					const boundsRect = boundsEl.getBoundingClientRect()

					tooltip.style.visibility = 'hidden'
					tooltip.style.display = 'block'

					const minLeft = boundsRect.left + 12
					const maxRight =
						boundsRect.left + boundsEl.clientLeft + boundsEl.clientWidth - 12
					tooltip.style.maxWidth = `${Math.min(280, Math.max(160, maxRight - minLeft))}px`

					const tooltipWidth = tooltip.offsetWidth || 260
					const tooltipHeight = tooltip.offsetHeight || 40
					const iconCenterX = containerRect.left + containerRect.width / 2
					const targetLeft = Math.max(
						minLeft,
						Math.min(iconCenterX - tooltipWidth / 2, maxRight - tooltipWidth)
					)

					tooltip.style.left = `${Math.round(targetLeft - containerRect.left)}px`
					tooltip.style.setProperty(
						'--arrow-left',
						`${Math.round(Math.max(12, Math.min(tooltipWidth - 12, iconCenterX - targetLeft)))}px`
					)

					const spaceAbove = containerRect.top - boundsRect.top
					const spaceBelow = boundsRect.bottom - containerRect.bottom
					const flipBottom =
						spaceAbove < tooltipHeight + 8 && spaceBelow > spaceAbove
					tooltip.style.bottom = flipBottom ? 'auto' : '100%'
					tooltip.style.top = flipBottom ? 'calc(100% + 6px)' : 'auto'
					tooltip.classList.toggle('tooltip-bottom', flipBottom)

					tooltip.style.visibility = ''
					tooltip.style.display = ''
				})
			})
		const playlistNameInput = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#playlist-name-input'
		)
		const updateModeSelect = requiredElement<HTMLSelectElement>(
			shadowRoot,
			'#update-mode-select'
		)
		const sortTypeRow = requiredElement<HTMLElement>(
			shadowRoot,
			'#sort-type-row'
		)
		const sortTypeSelectUI = requiredElement<HTMLSelectElement>(
			shadowRoot,
			'#sort-type-select'
		)
		const sortDirectionRow = requiredElement<HTMLElement>(
			shadowRoot,
			'#sort-direction-row'
		)
		const sortDirectionSelectUI = requiredElement<HTMLSelectElement>(
			shadowRoot,
			'#sort-direction-select'
		)
		const updateSourceRow = requiredElement<HTMLElement>(
			shadowRoot,
			'#update-source-row'
		)
		const updateSourceToggle = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#update-source-toggle'
		)
		const deduplicateToggle = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#deduplicate-toggle'
		)
		const limitTracksToggle = requiredElement<HTMLInputElement>(
			shadowRoot,
			'#limit-tracks-toggle'
		)
		const sourceListContainer = requiredElement<HTMLElement>(
			shadowRoot,
			'#source-list-container'
		)
		const configureFiltersBtn = shadowRoot.querySelector<HTMLButtonElement>(
			'#configure-filters-btn'
		)
		const configureGenresBtn = shadowRoot.querySelector<HTMLButtonElement>(
			'#configure-genres-btn'
		)

		if (configureFiltersBtn) {
			listenAsync(configureFiltersBtn, 'click', async () => {
				const newFilters = await showDynamicFilterModal(jobFilters, storage, ui)
				if (newFilters) {
					jobFilters = { ...jobFilters, ...newFilters }
				}
			})
		}

		if (configureGenresBtn) {
			listenAsync(configureGenresBtn, 'click', async () => {
				if (sources.length === 0) {
					showNotification(
						'Please add at least one source before configuring genres.',
						true
					)
					return
				}

				const currentGenreSettings = {
					selectedGenres: [],
					excludedGenres: [],
					matchAllGenres: false,
					groupGenres: true,
					filterNoise: true,
					detectedGenres: [],
					...jobFilters.genreFilterSettings,
				}

				const newGenreSettings = await showDynamicGenreFilterModal(
					sources,
					currentGenreSettings,
					(detectedGenres) => {
						if (!jobFilters.genreFilterSettings) {
							jobFilters.genreFilterSettings = {
								selectedGenres: [],
								excludedGenres: [],
								matchAllGenres: false,
								groupGenres: true,
								filterNoise: true,
							}
						} else {
							jobFilters.genreFilterSettings.groupGenres ??= true
							jobFilters.genreFilterSettings.filterNoise ??= true
						}
						jobFilters.genreFilterSettings.detectedGenres = detectedGenres
					},
					deps
				)

				if (newGenreSettings) {
					jobFilters.genreFilterSettings = newGenreSettings
					showNotification('Genre filters saved.')
				}
			})
		}

		deduplicateToggle.addEventListener('change', (e) => {
			currentDeduplicate = (e.target as HTMLInputElement).checked
		})
		updateSourceToggle.addEventListener('change', (e) => {
			currentUpdateFromSource = (e.target as HTMLInputElement).checked
		})

		const playlistNameLabel = shadowRoot.querySelector<HTMLElement>(
			'#playlist-name-label'
		)
		const targetExistingContainer = shadowRoot.querySelector<HTMLElement>(
			'#target-existing-container'
		)
		const targetModeControl = shadowRoot.querySelector<HTMLElement>(
			'#target-mode-control'
		)
		const saveJobBtnEl = requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#save-job-btn'
		)

		playlistNameInput.addEventListener('input', () => {
			hasUserEditedName = true
		})

		const getDefaultNewPlaylistName = () => {
			if (sources.length === 0) return 'Dynamic Playlist'
			if (sources.length === 1) return `${sources[0].name} (Dynamic)`
			return 'Combined Dynamic Playlist'
		}

		const openTargetPlaylistPicker = () => {
			void showChangeSourceModal(
				'Select Target Playlist',
				getTargetPlaylistsLibraryPromise(),
				(selectedData) => {
					const picked = selectedData.at(0)
					if (!picked) return
					linkedTargetPlaylist = {
						uri: picked.uri,
						name: picked.name,
						coverUrl: firstNonempty(picked.coverUrl) ?? null,
						isDeleted: false,
					}
					playlistNameInput.value = picked.name ?? ''
					hasUserEditedName = true
					renderTargetPlaylistSection()
				},
				{
					isMultiSelect: false,
					descriptionText:
						'Select an existing playlist you own to update in-place, or paste its link.',
					validateSelection: (selectedData) =>
						validateTarget(selectedData, isEditing ? jobToEdit.id : null),
				}
			)
		}

		const renderTargetPlaylistSection = () => {
			if (!targetExistingContainer) return
			targetModeControl
				?.querySelectorAll<HTMLElement>('.target-mode-btn')
				.forEach((btn) => {
					btn.classList.toggle('active', btn.dataset.mode === targetMode)
				})

			if (playlistNameLabel) {
				playlistNameLabel.textContent =
					targetMode === 'existing'
						? 'Target Playlist Name'
						: 'New Playlist Name'
			}

			if (targetMode === 'new') {
				saveJobBtnEl.textContent = 'Save & Create'
			} else {
				saveJobBtnEl.textContent = isEditing ? 'Save Changes' : 'Save & Run'
			}

			if (targetMode !== 'existing') {
				targetExistingContainer.style.display = 'none'
				targetExistingContainer.innerHTML = ''
				return
			}

			targetExistingContainer.style.display = 'block'
			if (linkedTargetPlaylist?.uri) {
				const statusText = linkedTargetPlaylist.isDeleted
					? '<span style="color: #ff8a8a; font-weight: 500;">Not in library • Click Change to relink</span>'
					: 'Updates this playlist in-place'
				targetExistingContainer.innerHTML = `
                    <div class="target-linked-card ${linkedTargetPlaylist.isDeleted ? 'deleted' : ''}">
                        <img class="source-cover-art-small" onerror="this.src='${FALLBACK_COVER_URI}'">
                        <div class="source-text-info">
                            <div class="source-name" title="${escapeHtml(linkedTargetPlaylist.name, '')}">${escapeHtml(linkedTargetPlaylist.name, '')}</div>
                            <div class="source-info">${statusText}</div>
                        </div>
                        <button type="button" class="target-change-btn" id="change-target-playlist-btn">Change</button>
                    </div>
                `
				requiredElement<HTMLImageElement>(
					targetExistingContainer,
					'.source-cover-art-small'
				).src =
					firstNonempty(linkedTargetPlaylist.coverUrl) ?? FALLBACK_COVER_URI
				targetExistingContainer
					.querySelector<HTMLButtonElement>('#change-target-playlist-btn')
					?.addEventListener('click', openTargetPlaylistPicker)
			} else {
				targetExistingContainer.innerHTML = `
                    <button type="button" class="target-select-empty-btn" id="select-target-playlist-btn">+ Select Existing Playlist...</button>
                `
				targetExistingContainer
					.querySelector<HTMLButtonElement>('#select-target-playlist-btn')
					?.addEventListener('click', openTargetPlaylistPicker)
			}
		}

		targetModeControl
			?.querySelectorAll<HTMLElement>('.target-mode-btn')
			.forEach((btn) => {
				listenAsync(btn, 'click', async () => {
					const newMode = btn.dataset.mode
					if (
						(newMode !== 'existing' && newMode !== 'new') ||
						newMode === targetMode
					) {
						return
					}
					targetMode = newMode

					if (targetMode === 'existing') {
						if (
							!linkedTargetPlaylist &&
							sources.length === 1 &&
							sources[0]?.uri &&
							URI.isPlaylistV1OrV2(sources[0].uri)
						) {
							try {
								const candidate = { ...sources[0] }
								await validateTarget(
									[candidate],
									isEditing ? jobToEdit.id : null
								)
								linkedTargetPlaylist = {
									uri: candidate.uri,
									name: candidate.name,
									coverUrl: firstNonempty(candidate.coverUrl) ?? null,
									isDeleted: false,
								}
								playlistNameInput.value = candidate.name ?? ''
								hasUserEditedName = true
							} catch {
								openTargetPlaylistPicker()
							}
						} else if (linkedTargetPlaylist?.name) {
							playlistNameInput.value = linkedTargetPlaylist.name ?? ''
						} else {
							openTargetPlaylistPicker()
						}
					} else {
						if (isEditing && jobToEdit.targetPlaylistName) {
							playlistNameInput.value = jobToEdit.targetPlaylistName
							hasUserEditedName = true
						} else {
							hasUserEditedName = false
							playlistNameInput.value = getDefaultNewPlaylistName()
						}
					}

					renderTargetPlaylistSection()
				})
			})

		const updateFormState = () => {
			if (targetMode === 'existing') {
				if (linkedTargetPlaylist && !hasUserEditedName) {
					playlistNameInput.value = linkedTargetPlaylist.name ?? ''
				} else if (isEditing && !playlistNameInput.value) {
					playlistNameInput.value = jobToEdit.targetPlaylistName ?? ''
				}
			} else if (!hasUserEditedName) {
				playlistNameInput.value = getDefaultNewPlaylistName()
			}

			renderTargetPlaylistSection()
			updateSourceRow.classList.toggle('disabled', false)
			updateSourceToggle.checked = currentUpdateFromSource
		}

		if (isEditing) {
			updateModeSelect.value = firstNonempty(jobToEdit.updateMode) ?? 'replace'
		}

		const handleUpdateModeChange = () => {
			if (updateModeSelect.value === 'append') {
				sortTypeRow.classList.add('disabled')
				sortTypeSelectUI.disabled = true
				sortDirectionRow.classList.add('disabled')
				sortDirectionSelectUI.disabled = true
			} else {
				sortTypeRow.classList.remove('disabled')
				sortTypeSelectUI.disabled = false
				sortDirectionRow.classList.remove('disabled')
				sortDirectionSelectUI.disabled = false
			}

			if (updateModeSelect.value === 'replace') {
				updateSourceRow.classList.remove('disabled')
				updateSourceToggle.disabled = false
				updateSourceToggle.checked = currentUpdateFromSource
			} else {
				updateSourceRow.classList.add('disabled')
				updateSourceToggle.disabled = true
				updateSourceToggle.checked = true
			}
		}

		updateModeSelect.addEventListener('change', handleUpdateModeChange)
		handleUpdateModeChange()

		const renderSources = () => {
			const container = shadowRoot.querySelector<HTMLElement>(
				'#source-list-container'
			)
			const sourceErrorEl = shadowRoot.querySelector<HTMLElement>(
				'#source-error-message'
			)

			if (sourceErrorEl && sources.length > 0) {
				sourceErrorEl.style.display = 'none'
			}

			if (!container) return

			container.innerHTML = sources
				.map((source, index) => {
					const limitMode = source.limitMode ?? 'count'
					const isPercent = limitMode === 'percent'
					const total = parseInt(String(source.totalTracks ?? '')) || 0
					let previewText = ''
					if (isPercent && total > 0 && source.limit) {
						const calc = Math.ceil(total * (source.limit / 100))
						previewText = `(~${calc} tracks)`
					}

					const isSourceLimitEnabled = source.limitEnabled !== false
					const limitBtnClass = isSourceLimitEnabled ? 'active' : ''
					const limitControlsStyle = isSourceLimitEnabled
						? 'opacity: 1; pointer-events: auto;'
						: 'opacity: 0.4; pointer-events: none;'

					const trackCountDisplay =
						source.totalTracks !== undefined &&
						source.totalTracks !== null &&
						source.totalTracks !== '?' &&
						source.totalTracks !== 'N/A'
							? ` • ${escapeHtml(String(source.totalTracks))} tracks`
							: ''

					return `
                <div class="source-item" data-uri="${escapeHtml(source.uri, '')}">
                    <img src="${escapeHtml(firstNonempty(source.coverUrl) ?? FALLBACK_COVER_URI)}" class="source-cover-art-small" onerror="this.src='${FALLBACK_COVER_URI}'">
                    <div class="source-text-info">
                        <div class="source-name" title="${escapeHtml(source.name, '')}">${escapeHtml(source.name, '')}</div>
                        <div class="source-info">${escapeHtml(source.info, '')}${trackCountDisplay}</div>
                        <div class="source-limit-wrapper" style="display: ${limitTracksToggle.checked ? 'flex' : 'none'}; margin-top: 6px; align-items: center;">
                            <button class="source-limit-toggle-btn ${limitBtnClass}" data-index="${index}" title="Toggle limit for this source">Limit</button>
                            <div class="limit-controls-container" style="display: flex; align-items: center; transition: opacity 0.2s; ${limitControlsStyle}">
                                <div class="limit-input-group">
                                    <input type="number"
                                        class="source-limit-input"
                                        data-index="${index}"
                                        value="${escapeHtml(String(firstNonempty(source.limit) ?? 10))}"
                                        min="1"
                                        max="${isPercent ? 100 : escapeHtml(String(firstNonempty(source.totalTracks) ?? ''), '')}">
                                    <div class="limit-spinners">
                                        <button class="limit-spinner-btn up" data-index="${index}" title="Increase">
                                            ${spinnerUpIconSvg}
                                        </button>
                                        <button class="limit-spinner-btn down" data-index="${index}" title="Decrease">
                                            ${spinnerDownIconSvg}
                                        </button>
                                    </div>
                                    <button class="limit-mode-btn ${isPercent ? 'active' : ''}"
                                            data-index="${index}"
                                            title="Click to toggle between Count (#) and Percentage (%)">
                                        ${isPercent ? '%' : '#'}
                                    </button>
                                </div>
                                <span class="limit-preview" id="limit-preview-${index}">${previewText}</span>
                            </div>
                        </div>
                    </div>
                    <div class="source-item-actions">
                        <button class="edit-source-btn" data-index="${index}" title="Change source">${penIconSvg}</button>
                        <button class="remove-source-btn" data-index="${index}" title="Remove source">&times;</button>
                    </div>
                </div>
            `
				})
				.join('')

			container
				.querySelectorAll<HTMLElement>('.edit-source-btn')
				.forEach((btn) => {
					btn.addEventListener('click', (e) => {
						const indexToChange = parseInt(
							(e.currentTarget as HTMLElement).dataset.index ?? '',
							10
						)
						void showChangeSourceModal(
							'Change Source',
							readLibrary(),
							(newSourcesData) => {
								const existingUris = sources
									.filter((_, i) => i !== indexToChange)
									.map((s) => s.uri)
								const uniqueNewSources = newSourcesData.filter(
									(newSource) => !existingUris.includes(newSource.uri)
								)
								if (uniqueNewSources.length < newSourcesData.length) {
									showNotification(
										'Some selected sources were already in the list and have been ignored.'
									)
								}
								if (uniqueNewSources.length > 0) {
									sources.splice(indexToChange, 1, ...uniqueNewSources)
								} else sources.splice(indexToChange, 1)
								renderSources()
							},
							{ isMultiSelect: true, isDynamic: true }
						)
					})
				})

			container
				.querySelectorAll<HTMLElement>('.remove-source-btn')
				.forEach((btn) => {
					btn.addEventListener('click', (e) => {
						const indexToRemove = parseInt(
							(e.currentTarget as HTMLElement).dataset.index ?? '',
							10
						)
						sources.splice(indexToRemove, 1)
						renderSources()
						updateFormState()
					})
				})

			container
				.querySelectorAll<HTMLElement>('.limit-spinner-btn')
				.forEach((btn) => {
					let interval: ReturnType<typeof setInterval> | undefined
					let timeout: ReturnType<typeof setTimeout> | undefined
					const isUp = btn.classList.contains('up')
					const index = parseInt(btn.dataset.index ?? '', 10)

					const performUpdate = () => {
						const source = sources.at(index)
						const input = container.querySelector<HTMLInputElement>(
							`.source-limit-input[data-index="${index}"]`
						)
						const preview = container.querySelector<HTMLElement>(
							`#limit-preview-${index}`
						)

						if (!input?.isConnected || !preview || !source) {
							stop()
							return
						}

						const currentVal = parseInt(input.value) || 0
						const max = parseInt(input.max)
						const min = parseInt(input.min) || 1

						let newVal = isUp ? currentVal + 1 : currentVal - 1

						if (!isNaN(max) && newVal > max) newVal = max
						if (newVal < min) newVal = min

						if (newVal !== currentVal) {
							input.value = String(newVal)
							source.limit = newVal

							if (
								source.limitMode === 'percent' &&
								source.totalTracks &&
								!isNaN(parseInt(String(source.totalTracks ?? '')))
							) {
								const calc = Math.ceil(
									parseInt(String(source.totalTracks ?? '')) * (newVal / 100)
								)
								preview.textContent = `(~${calc} tracks)`
							} else {
								preview.textContent = ''
							}
						}
					}

					const stop = () => {
						clearTimeout(timeout)
						clearInterval(interval)
					}

					btn.addEventListener('mousedown', (e) => {
						e.preventDefault()
						performUpdate()
						timeout = setTimeout(() => {
							interval = setInterval(performUpdate, 50)
						}, 400)
					})

					btn.addEventListener('mouseup', stop)
					btn.addEventListener('mouseleave', stop)
				})

			updateFormState()
		}

		renderSources()

		const toggleLimitInputs = (show: boolean) => {
			const wrappers = shadowRoot.querySelectorAll<HTMLElement>(
				'.source-limit-wrapper'
			)
			wrappers.forEach((wrapper) => {
				wrapper.style.display = show ? 'flex' : 'none'
			})
		}

		limitTracksToggle.addEventListener('change', (e) => {
			toggleLimitInputs((e.target as HTMLInputElement).checked)
		})

		sourceListContainer.addEventListener('click', (e) => {
			if (
				(e.target as HTMLElement).classList.contains('source-limit-toggle-btn')
			) {
				const btn = e.target as HTMLElement
				const index = parseInt(btn.dataset.index ?? '', 10)
				const source = sources[index]

				const newState = source.limitEnabled === false ? true : false
				source.limitEnabled = newState

				if (newState) {
					btn.classList.add('active')
				} else {
					btn.classList.remove('active')
				}

				const controlsContainer = btn.nextElementSibling as HTMLElement | null
				if (controlsContainer) {
					controlsContainer.style.opacity = newState ? '1' : '0.4'
					controlsContainer.style.pointerEvents = newState ? 'auto' : 'none'
				}
			}

			if ((e.target as HTMLElement).classList.contains('limit-mode-btn')) {
				const btn = e.target as HTMLElement
				const index = parseInt(btn.dataset.index ?? '', 10)
				const source = sources[index]
				const input = sourceListContainer.querySelector<HTMLInputElement>(
					`.source-limit-input[data-index="${index}"]`
				)
				const preview = sourceListContainer.querySelector<HTMLElement>(
					`#limit-preview-${index}`
				)

				if (!input || !preview) return
				if (!source.limitMode || source.limitMode === 'count') {
					source.limitMode = 'percent'
					btn.textContent = '%'
					btn.classList.add('active')
					input.max = String(100)
					if (parseInt(input.value) > 100) {
						input.value = String(100)
						source.limit = 100
					}
				} else {
					source.limitMode = 'count'
					btn.textContent = '#'
					btn.classList.remove('active')
					input.max = String(firstNonempty(source.totalTracks) ?? '')
				}

				if (
					source.limitMode === 'percent' &&
					source.totalTracks &&
					!isNaN(parseInt(String(source.totalTracks ?? '')))
				) {
					const calc = Math.ceil(
						parseInt(String(source.totalTracks ?? '')) *
							(parseInt(input.value) / 100)
					)
					preview.textContent = `(~${calc} tracks)`
				} else {
					preview.textContent = ''
				}
			}
		})

		sourceListContainer.addEventListener('input', (e) => {
			if ((e.target as HTMLElement).classList.contains('source-limit-input')) {
				const index = parseInt(
					(e.target as HTMLElement).dataset.index ?? '',
					10
				)
				let value = parseInt((e.target as HTMLInputElement).value, 10)
				const max = parseInt((e.target as HTMLInputElement).max, 10)
				const source = sources.at(index)

				if (!isNaN(max) && value > max) {
					value = max
					;(e.target as HTMLInputElement).value = String(max)
				}

				if (source && value > 0) {
					source.limit = value

					const preview = sourceListContainer.querySelector<HTMLElement>(
						`#limit-preview-${index}`
					)
					if (!preview) return
					if (
						source.limitMode === 'percent' &&
						source.totalTracks &&
						!isNaN(parseInt(String(source.totalTracks ?? '')))
					) {
						const calc = Math.ceil(
							parseInt(String(source.totalTracks ?? '')) * (value / 100)
						)
						preview.textContent = `(~${calc} tracks)`
					} else {
						preview.textContent = ''
					}
				}
			}
		})

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#clear-sources-btn'
		).addEventListener('click', () => {
			sources.length = 0
			renderSources()
		})

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#add-source-btn'
		).addEventListener('click', () => {
			void showChangeSourceModal(
				'Add Source',
				readLibrary(),
				(newSourcesData) => {
					newSourcesData.forEach((newSource) => {
						if (!sources.some((s) => s.uri === newSource.uri)) {
							sources.push(newSource)
						} else {
							showNotification(
								`Source "${newSource.name}" is already in the list.`,
								'warning'
							)
						}
					})
					renderSources()
				},
				{ isMultiSelect: true, isDynamic: true }
			)
		})

		requiredElement<HTMLSelectElement>(
			shadowRoot,
			'#sort-type-select'
		).addEventListener('change', (e) =>
			storage.setItem(
				STORAGE_KEY_DYNAMIC_SORT_TYPE,
				(e.target as HTMLInputElement).value
			)
		)
		sortDirectionSelectUI.addEventListener('change', (e) =>
			storage.setItem(
				STORAGE_KEY_DYNAMIC_SORT_DIRECTION,
				(e.target as HTMLInputElement).value
			)
		)

		const updateSortDirectionVisibility = () => {
			const currentSortType = sortTypeSelectUI.value
			if (currentSortType === 'shuffle') {
				sortDirectionRow.style.display = 'none'
			} else {
				sortDirectionRow.style.display = 'flex'
				const standardOpt = sortDirectionSelectUI.options[0]
				const reversedOpt = sortDirectionSelectUI.options[1]
				if (currentSortType === 'artistReleaseDate') {
					standardOpt.text = 'Oldest to Newest'
					reversedOpt.text = 'Newest to Oldest'
				} else if (currentSortType.includes('Date')) {
					standardOpt.text = 'Newest to Oldest'
					reversedOpt.text = 'Oldest to Newest'
				} else if (currentSortType === 'averageColor') {
					standardOpt.text = 'Standard'
					reversedOpt.text = 'Reversed'
				} else if (currentSortType === 'sortByLiked') {
					standardOpt.text = 'Liked First'
					reversedOpt.text = 'Unliked First'
				} else if (currentSortType === 'energyWave') {
					standardOpt.text = 'Standard Flow'
					reversedOpt.text = 'Reversed Flow'
				} else if (currentSortType === 'key') {
					standardOpt.text = '12B to 1A'
					reversedOpt.text = '1A to 12B'
				} else if (currentSortType === 'tasteMatch') {
					standardOpt.text = 'Best Match First'
					reversedOpt.text = 'Lowest Match First'
				} else {
					standardOpt.text = 'Highest to Lowest'
					reversedOpt.text = 'Lowest to Highest'
				}
			}
		}
		sortTypeSelectUI.addEventListener('change', updateSortDirectionVisibility)
		updateSortDirectionVisibility()

		setupCustomSchedulePicker({
			root: shadowRoot,
			selectId: 'schedule-select',
			onScheduleChange: (val) => {
				storage.setItem(STORAGE_KEY_DYNAMIC_SCHEDULE, String(val))
			},
		})

		const transitionToList = () => {
			const content = shadowRoot.querySelector<HTMLElement>('.job-form-modal')
			if (content) {
				content.style.transition = 'opacity 0.2s ease'
				content.style.opacity = '0'
				setTimeout(() => renderJobList(), 200)
			} else {
				renderJobList()
			}
		}

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#closeDynamicPlaylistModal'
		).addEventListener('click', transitionToList)
		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#cancel-job-btn'
		).addEventListener('click', transitionToList)

		listenAsync(
			requiredElement<HTMLButtonElement>(shadowRoot, '#save-job-btn'),
			'click',
			async () => {
				if (sources.length === 0) {
					showNotification('Please add at least one source.', true)
					return
				}
				const schedule = readPlaylistSchedule(
					requiredElement<HTMLSelectElement>(shadowRoot, '#schedule-select')
						.value
				)
				if (schedule === null) {
					showNotification(SCHEDULE_INPUT_REQUIRED, true)
					return
				}

				if (targetMode === 'existing' && !linkedTargetPlaylist?.uri) {
					showNotification(
						'Please select an existing target playlist to modify.',
						true
					)
					return
				}

				const limitEnabled = requiredElement<HTMLInputElement>(
					shadowRoot,
					'#limit-tracks-toggle'
				).checked
				const selectedUpdateMode = requiredElement<HTMLSelectElement>(
					shadowRoot,
					'#update-mode-select'
				).value

				if (targetMode === 'existing' && linkedTargetPlaylist?.uri) {
					const isSelfOnlySource =
						sources.length === 1 && sources[0].uri === linkedTargetPlaylist.uri
					if (isSelfOnlySource && selectedUpdateMode === 'append') {
						showNotification(
							"Cannot use 'Add New Tracks to Top' when a playlist is its own only source. Choose 'Replace All Tracks' instead.",
							true
						)
						return
					}
					if (isSelfOnlySource && limitEnabled) {
						const confirmTruncate = await showConfirmationModal({
							title: 'Warning: Limit Tracks on Self-Source',
							description: `"${escapeHtml(linkedTargetPlaylist.name)}" is set as both the only source and the target playlist. Enabling "Limit tracks per source" will permanently remove all other tracks from this playlist when it updates. Continue anyway?`,
							confirmText: 'Continue',
							cancelText: 'Cancel',
						})
						if (confirmTruncate !== 'confirm') return
					}
				}

				if (limitEnabled) {
					shadowRoot
						.querySelectorAll<HTMLElement>('.source-limit-input')
						.forEach((input) => {
							const index = parseInt(input.dataset.index ?? '', 10)
							const value = parseInt((input as HTMLInputElement).value, 10)
							if (sources[index] && value > 0) {
								sources[index].limit = value
								sources[index].limitMode ??= 'count'
							}
						})
				}

				const currentJob =
					jobToEdit && getJobs().find((job) => job.id === jobToEdit.id)
				if (isEditing && !currentJob) {
					showNotification('This Dynamic Playlist job was removed.', true)
					return
				}

				const originalSources = currentJob?.sources
				if (originalSources) {
					sources.forEach((source) => {
						const originalSource = originalSources.find(
							(s) => s.uri === source.uri
						)
						if (originalSource?.usedTrackURIs) {
							source.usedTrackURIs = originalSource.usedTrackURIs
						}
					})
				}

				const enteredName = requiredElement<HTMLInputElement>(
					shadowRoot,
					'#playlist-name-input'
				).value.trim()
				const finalTargetName =
					enteredName ||
					(targetMode === 'existing' && linkedTargetPlaylist?.name
						? linkedTargetPlaylist.name
						: getDefaultNewPlaylistName())

				const jobData = {
					sources: sources,
					limitEnabled: limitEnabled,
					targetPlaylistName: finalTargetName,
					updateMode: selectedUpdateMode,
					sortType: requiredElement<HTMLSelectElement>(
						shadowRoot,
						'#sort-type-select'
					).value,
					sortDirection: sortDirectionSelectUI.value,
					deduplicate: currentDeduplicate,
					updateFromSource: currentUpdateFromSource,
					schedule,
					filters: jobFilters,
				}

				if (
					targetMode === 'existing' &&
					linkedTargetPlaylist?.uri &&
					!linkedTargetPlaylist.isDeleted &&
					finalTargetName !== linkedTargetPlaylist.name
				) {
					void playlists
						.setAttributes(linkedTargetPlaylist.uri, { name: finalTargetName })
						.catch(() => undefined)
				}

				if (currentJob && targetMode === 'existing' && linkedTargetPlaylist) {
					const targetChanged =
						linkedTargetPlaylist.uri !== currentJob.targetPlaylistUri
					const updatedJob = {
						...currentJob,
						...jobData,
						targetPlaylistUri: linkedTargetPlaylist.uri,
						coverUrl: targetChanged
							? (firstNonempty(linkedTargetPlaylist.coverUrl) ?? null)
							: firstNonempty(
									currentJob.coverUrl,
									linkedTargetPlaylist.coverUrl
								),
						isDeleted: targetChanged ? false : Boolean(currentJob.isDeleted),
						initialFillPending: targetChanged
							? undefined
							: currentJob.initialFillPending,
						pendingReplacement: targetChanged
							? undefined
							: currentJob.pendingReplacement,
						retryScheduledRun: targetChanged
							? undefined
							: currentJob.retryScheduledRun,
					}
					updateJob(updatedJob)
					transitionToList()
				} else if (
					!isEditing &&
					targetMode === 'existing' &&
					linkedTargetPlaylist
				) {
					const newJob = {
						...jobData,
						id: crypto.randomUUID(),
						targetPlaylistUri: linkedTargetPlaylist.uri,
						coverUrl: firstNonempty(linkedTargetPlaylist.coverUrl) ?? null,
						isDeleted: false,
						createdAt: Date.now(),
						lastRun: null,
					}
					addJob(newJob)

					closeModal()

					const stickyNotification = showNotification(
						`Updating Dynamic Playlist: ${newJob.targetPlaylistName}...`,
						'sticky'
					)
					void runJob(newJob, false, true)
						.then((completedJob) => {
							stickyNotification.remove()
							showNotification(
								`Dynamic playlist "${completedJob.targetPlaylistName}" linked and updated successfully!`
							)
						})
						.catch((error) => {
							stickyNotification.remove()
							showDetailedError(
								error,
								`Error updating dynamic playlist "${newJob.targetPlaylistName}"`
							)
						})
				} else if (currentJob && targetMode === 'new') {
					const jobToRecreate = {
						...currentJob,
						...jobData,
						isDeleted: false,
					}

					const run = tryRunJob(jobToRecreate, true)
					if (!run) {
						showNotification(
							'This Dynamic Playlist job is already running.',
							true
						)
						return
					}
					closeModal()

					const stickyNotification = showNotification(
						`Creating Dynamic Playlist: ${jobToRecreate.targetPlaylistName}...`,
						'sticky'
					)
					void run
						.then((completedJob) => {
							stickyNotification.remove()
							showNotification(
								`Dynamic playlist "${completedJob.targetPlaylistName}" created and linked!`
							)
						})
						.catch((error) => {
							stickyNotification.remove()
							showDetailedError(
								error,
								`Error creating dynamic playlist "${jobToRecreate.targetPlaylistName}"`
							)
						})
				} else {
					const newJob = {
						...jobData,
						id: crypto.randomUUID(),
						createdAt: Date.now(),
						lastRun: null,
					}
					closeModal()

					const stickyNotification = showNotification(
						`Creating Dynamic Playlist: ${newJob.targetPlaylistName}...`,
						'sticky'
					)
					void runJob(newJob, true)
						.then((completedJob) => {
							stickyNotification.remove()
							showNotification(
								`Dynamic playlist "${completedJob.targetPlaylistName}" created successfully!`
							)
						})
						.catch((error) => {
							stickyNotification.remove()
							showDetailedError(
								error,
								`Error creating dynamic playlist "${newJob.targetPlaylistName}"`
							)
						})
				}
			}
		)

		if (!isEditing && sources.length === 0) {
			void (async () => {
				const sourceUri = deps.getCurrentUri()
				if (sourceUri && !isLocalFilesPage(sourceUri)) {
					try {
						let sourceName: string | undefined,
							sourceInfo: string | undefined,
							sourceCoverUrl: string | null | undefined,
							isStaticSource = false,
							totalTracks: string | number | undefined = 'N/A'
						if (URI.isPlaylistV1OrV2(sourceUri)) {
							const data = await playlists.getMetadata(sourceUri)
							sourceName = data.name
							const ownerName =
								firstNonempty(data.owner?.displayName, data.owner?.name) ??
								'Unknown Owner'
							sourceInfo = `Playlist by ${ownerName}`
							sourceCoverUrl = data.images?.length
								? (data.images[data.images.length - 1] || data.images[0]).url
								: null
							totalTracks = data.totalLength
						} else if (URI.isArtist(sourceUri)) {
							const data = await deps.getArtistDetails(sourceUri)
							sourceName = data.name
							sourceInfo = 'Artist Page'
							sourceCoverUrl = data.coverUrl
							isStaticSource = true
						} else if (isLikedSongsPage(sourceUri)) {
							sourceName = 'Liked Songs'
							sourceInfo = 'Your collection'
							sourceCoverUrl =
								'https://misc.scdn.co/liked-songs/liked-songs-640.png'
							const likedSongs = await getLikedSongs()
							totalTracks = likedSongs.length
						} else if (URI.isAlbum(sourceUri)) {
							const data = await deps.getAlbumDetails(sourceUri)
							sourceName = data.name
							sourceInfo = `Album by ${data.artistNames.join(', ')}`
							sourceCoverUrl = data.coverUrl
							isStaticSource = true
							totalTracks = data.totalTracks
						}

						if (sourceName) {
							if (
								!isOpen() ||
								!shadowRoot.contains(sourceListContainer) ||
								sources.some((source) => source.uri === sourceUri)
							) {
								return
							}
							sources.push({
								uri: sourceUri,
								name: sourceName,
								info: sourceInfo,
								coverUrl: sourceCoverUrl,
								isStatic: isStaticSource,
								totalTracks: totalTracks,
							})
							renderSources()
						}
					} catch (e) {
						console.error('Could not fetch source details', e)
					}
				}
			})()
		}
	}

	renderJobList()
	document.body.appendChild(overlay)
	overlay.appendChild(modalContainer)

	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			overlay.style.opacity = '1'
		})
	})
}
