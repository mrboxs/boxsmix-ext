import { createOverlay, requiredElement } from './dialog-dom.ts'
import type { DedicatedPlaylistDependencies } from './dependencies.ts'
import { selectDropdownIconSvgDataUri } from '../icons.ts'
import {
	CUSTOM_SCHEDULE_PICKER_HTML,
	readPlaylistSchedule,
	SCHEDULE_INPUT_REQUIRED,
} from '../playlist-schedule.ts'
import type { DedicatedType } from './cards.ts'
import type { DedicatedJobStore } from './jobs.ts'

export function showDedicatedScheduleModal(
	cardId: DedicatedType,
	cardName: string,
	deps: Pick<DedicatedPlaylistDependencies, 'ui' | 'schedules'>,
	store: DedicatedJobStore
): Promise<string | null> {
	const { getCustomScheduleDropdownHtml, setupCustomSchedulePicker } =
		deps.schedules
	const { escapeHtml, showNotification } = deps.ui
	return new Promise<string | null>((resolve, reject) => {
		const overlay = createOverlay('boxsmix-dedicated-schedule-overlay')
		overlay.className = 'boxsmix-font-scope'
		overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background-color: rgba(0, 0, 0, 0.7); z-index: 2004;
            display: flex; justify-content: center; align-items: center;
            opacity: 0;
            transition: opacity 0.2s ease;
        `

		const modalContainer = document.createElement('div')
		modalContainer.className =
			'boxsmix-dedicated-schedule-modal boxsmix-font-scope'
		modalContainer.style.cssText = `
            box-sizing: border-box !important;
            width: min(500px, 92vw) !important;
            max-width: 500px !important;
            min-width: min(320px, 92vw) !important;
            min-height: 0 !important;
            max-height: 90vh !important;
            flex-shrink: 0 !important;
            border-radius: 30px;
            overflow: hidden;\x20
            background-color: #181818 !important;
            color: var(--spice-text, #ffffff);
            border: 2px solid #282828;
            display: flex;
            flex-direction: column;
            z-index: 2005;
            box-shadow: 0 16px 48px rgba(0,0,0,0.5);
        `

		const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

		const scheduleToShortTextMap: Partial<Record<string, string>> = {
			'release-every-two-weeks': 'Every 2 Weeks (Fri)',
			'release-monthly': 'Monthly (Fri)',
		}

		const jobs = store.getJobs()
		const job = jobs.find((j) => j.dedicatedType === cardId)
		const currentSchedule = job ? job.schedule : '86400000'

		shadowRoot.innerHTML = `
          <style>
            :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
            *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
            .sp-sched-header { padding: 27px 32px 12px !important; flex-shrink: 0; }
            .sp-sched-title { margin: 0; }
            .sp-sched-body { padding: 20px 32px !important; flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
            .sp-sched-body::-webkit-scrollbar { width: 8px; }
            .sp-sched-body::-webkit-scrollbar-track { background: transparent; }
            .sp-sched-body::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .sp-sched-footer { padding: 16px 32px 24px; border-top: 1px solid #282828; display: flex; gap: 10px; justify-content: flex-end; flex-shrink: 0; flex-wrap: wrap; background-color: #181818; }
            .form-select { width: 100%; background: #282828; color: white; border: 1px solid #666; border-radius: 15px; padding: 8px 12px; padding-right: 32px; font-size: 13px; cursor: pointer; -webkit-appearance: none; -moz-appearance: none; appearance: none; background-image: url("${selectDropdownIconSvgDataUri}"); background-repeat: no-repeat; background-position: right 12px center; background-size: 16px; }
            .custom-schedule-container { display: none; align-items: center; gap: 8px; margin-top: 16px; padding: 10px; background-color: #3e3e3e; border-radius: 8px; flex-wrap: wrap; }
            .custom-schedule-container.visible { display: flex; }
            .custom-schedule-container input[type="number"] { width: 60px; padding: 6px; border-radius: 4px; border: 1px solid #666; background-color: #282828; color: white; text-align: center; }
            .custom-schedule-container label { font-size: 12px; color: #b3b3b3; }
            .custom-schedule-ok-btn { padding: 6px 12px; border-radius: 15px; border: none; background-color: #1ed760; color: black; font-weight: bold; cursor: pointer; }
            .sp-sched-btn { padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; cursor: pointer; border: none; transition: background-color 0.1s ease; }
            .sp-sched-btn-primary { background-color: #1ED760; color: black; }
            .sp-sched-btn-primary:hover { background-color: #3BE377; }
            .sp-sched-btn-secondary { background-color: #333333; color: white; }
            .sp-sched-btn-secondary:hover { background-color: #444444; }
          </style>
          <div class="sp-sched-header">
              <h1 class="sp-sched-title"><span style='font-size: 25px; color: white;'>Auto-Update Schedule</span></h1>
          </div>
          <div class="sp-sched-body">
              <p style="color: #c1c1c1; font-size: 16px; margin-bottom: 20px; margin-top: 0; line-height: 1.5;">Set the update frequency for "${escapeHtml(cardName, '')}":</p>
              <select id="dedicated-schedule-select" class="form-select" style="width: 100%; margin-bottom: 10px;">
                  <option value="10800000" ${String(currentSchedule) === '10800000' ? 'selected' : ''}>Every 3 Hours</option>
                  <option value="21600000" ${String(currentSchedule) === '21600000' ? 'selected' : ''}>Every 6 Hours</option>
                  <option value="43200000" ${String(currentSchedule) === '43200000' ? 'selected' : ''}>Every 12 Hours</option>
                  <option value="86400000" ${String(currentSchedule) === '86400000' ? 'selected' : ''}>Daily</option>
                  <option value="172800000" ${String(currentSchedule) === '172800000' ? 'selected' : ''}>Every 2 Days</option>
                  <option value="604800000" ${String(currentSchedule) === '604800000' ? 'selected' : ''}>Weekly</option>
                  <option value="2592000000" ${String(currentSchedule) === '2592000000' ? 'selected' : ''}>Monthly</option>
                  <option disabled>- Release Day Schedules -</option>
                  <option value="release-weekly" ${currentSchedule === 'release-weekly' ? 'selected' : ''}>Weekly (on Friday)</option>
                  <option value="release-every-two-weeks" ${currentSchedule === 'release-every-two-weeks' ? 'selected' : ''}>Every Two Weeks (on Friday)</option>
                  <option value="release-monthly" ${currentSchedule === 'release-monthly' ? 'selected' : ''}>Monthly (on a Friday)</option>
                  <option disabled>- Custom Schedules -</option>
                  ${getCustomScheduleDropdownHtml(currentSchedule)}
              </select>
              ${CUSTOM_SCHEDULE_PICKER_HTML}
          </div>
          <div class="sp-sched-footer">
              <button id="cancel-schedule" class="sp-sched-btn sp-sched-btn-secondary">Cancel</button>
              <button id="save-schedule" class="sp-sched-btn sp-sched-btn-primary">Save</button>
          </div>
        `

		document.body.appendChild(overlay)
		overlay.appendChild(modalContainer)

		requestAnimationFrame(() => {
			overlay.style.opacity = '1'
		})

		let isClosing = false
		const onSchedKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault()
				e.stopPropagation()
				closeModal()
				resolve(null)
			}
		}
		document.addEventListener('keydown', onSchedKeyDown, true)
		overlay._cleanup = () => {
			document.removeEventListener('keydown', onSchedKeyDown, true)
		}

		const closeModal = () => {
			if (isClosing) return
			isClosing = true
			overlay._cleanup?.()
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			setTimeout(() => overlay.remove(), 200)
		}

		const scheduleSelect = requiredElement<HTMLSelectElement>(
			shadowRoot,
			'#dedicated-schedule-select'
		)
		setupCustomSchedulePicker({
			root: shadowRoot,
			selectId: 'dedicated-schedule-select',
			onClearSchedules: () => {
				closeModal()
				void showDedicatedScheduleModal(cardId, cardName, deps, store).then(
					resolve,
					reject
				)
			},
		})

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#save-schedule'
		).addEventListener('click', () => {
			const newScheduleValue = readPlaylistSchedule(scheduleSelect.value)
			if (newScheduleValue === null) {
				showNotification(SCHEDULE_INPUT_REQUIRED, true)
				return
			}

			const savedJob = store.getJobs().find((j) => j.dedicatedType === cardId)

			if (savedJob) {
				store.updateJob(savedJob.id, { schedule: newScheduleValue })
			} else {
				const newJob = {
					id: crypto.randomUUID(),
					dedicatedType: cardId,
					targetPlaylistName: cardName,
					schedule: newScheduleValue,
					createdAt: Date.now(),
					lastRun: null,
				}
				store.addJob(newJob)
			}

			showNotification('Auto-update schedule saved!')

			const fullScheduleText =
				scheduleSelect.options[scheduleSelect.selectedIndex]?.text || ''
			const shortScheduleText = scheduleToShortTextMap[newScheduleValue]
			const finalScheduleText = shortScheduleText ?? fullScheduleText

			closeModal()
			resolve(`Update ${finalScheduleText}`)
		})

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#cancel-schedule'
		).addEventListener('click', () => {
			closeModal()
			resolve(null)
		})

		overlay.addEventListener('click', (e) => {
			if (e.target === overlay) {
				closeModal()
				resolve(null)
			}
		})
	})
}
