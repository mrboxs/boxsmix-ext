import type { ConfirmationOptions } from './models.ts'
import { firstNonempty } from './track-format.ts'

export const SCHEDULER_INTERVAL_MINUTES = 10
export const STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES =
	'boxsmix-dynamic-playlist-custom-schedules'

type ScheduledJob = {
	schedule?: number | string
	lastRun?: number | null
	createdAt?: number
	isDeleted?: boolean
	dedicatedType?: string
}

function getReleaseWeekFridayMs(timestamp: number) {
	const date = new Date(timestamp)
	const daysSinceFriday = (date.getDay() + 2) % 7
	return new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate() - daysSinceFriday
	).getTime()
}

export function isJobDue(
	job: ScheduledJob,
	now: number,
	brokenTypes?: ReadonlySet<string>
) {
	if (
		job.isDeleted ||
		(job.dedicatedType && brokenTypes?.has(job.dedicatedType))
	) {
		return false
	}
	const { schedule, lastRun } = job
	if (typeof schedule === 'number') {
		return now > (lastRun ?? 0) + schedule
	}
	if (typeof schedule !== 'string' || !schedule.startsWith('release-')) {
		return false
	}

	const currentFriday = getReleaseWeekFridayMs(now)
	if (!lastRun) {
		if (new Date(now).getDay() === 5) return true
		const createdFriday = getReleaseWeekFridayMs(
			firstNonempty(job.createdAt) ?? now
		)
		return Math.round((currentFriday - createdFriday) / 604800000) >= 1
	}

	const weeksElapsed = Math.round(
		(currentFriday - getReleaseWeekFridayMs(lastRun)) / 604800000
	)
	switch (schedule) {
		case 'release-weekly':
			return weeksElapsed >= 1
		case 'release-every-two-weeks':
			return weeksElapsed >= 2
		case 'release-monthly':
			return weeksElapsed >= 4
		default:
			return false
	}
}

export const CUSTOM_SCHEDULE_PICKER_HTML = `
      <div id="custom-schedule-container" class="custom-schedule-container">
          <input type="number" id="days" min="0" value="0"><label for="days">d</label>
          <input type="number" id="hours" min="0" max="23" value="0"><label for="hours">h</label>
          <input type="number" id="minutes" min="0" max="59" value="0"><label for="minutes">m</label>
          <button id="set-custom-schedule-btn" class="custom-schedule-ok-btn">Set</button>
      </div>
      <div id="custom-schedule-error" style="color: #f15e6c; font-size: 12px; text-align: right; margin-top: 4px; display: none;"></div>
      <label id="custom-schedule-min-label" style="font-size: 12px; color: #b3b3b3; text-align: right; display: none; margin-top: 4px;">Minimum: ${SCHEDULER_INTERVAL_MINUTES} minutes</label>
  `

type CustomSchedule = { value: number; text: string }
type PickerOptions = {
	root: ParentNode
	selectId: string
	onScheduleChange?: (value: number | string) => void
	onClearSchedules: () => void
}

export function createCustomSchedulePicker(
	storage: Pick<Storage, 'getItem' | 'setItem'>,
	confirm: (
		options: ConfirmationOptions & { checkboxLabel?: undefined }
	) => Promise<string>,
	notify: (message: string, error?: boolean) => void
) {
	function getCustomSchedules() {
		try {
			const list: unknown = JSON.parse(
				storage.getItem(STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES) ?? '[]'
			)
			return Array.isArray(list) ? (list as Array<CustomSchedule>) : []
		} catch {
			return []
		}
	}

	function saveCustomSchedules(schedules: Array<CustomSchedule>) {
		storage.setItem(
			STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES,
			JSON.stringify(schedules)
		)
	}

	function getCustomScheduleDropdownHtml(currentSchedule: number | string) {
		const schedules = getCustomSchedules()
		const customOptions = schedules
			.map(
				(schedule) =>
					`<option value="${schedule.value}" ${String(currentSchedule) === String(schedule.value) ? 'selected' : ''}>${schedule.text}</option>`
			)
			.join('')
		const clearOption =
			schedules.length > 0
				? '<option value="clear-custom" style="color: #f15e6c; font-style: italic;">Clear Custom Schedules...</option>'
				: ''
		return `${customOptions}<option value="custom">+ Custom</option>${clearOption}`
	}

	function setupCustomSchedulePicker({
		root,
		selectId,
		onScheduleChange,
		onClearSchedules,
	}: PickerOptions) {
		const select = root.querySelector<HTMLSelectElement>(`#${selectId}`)
		const container = root.querySelector<HTMLElement>(
			'#custom-schedule-container'
		)
		const minLabel = root.querySelector<HTMLElement>(
			'#custom-schedule-min-label'
		)
		const setButton = root.querySelector<HTMLElement>(
			'#set-custom-schedule-btn'
		)
		if (!select || !container || !setButton) return

		let previousValue = select.value
		const showCustomFields = (visible: boolean) => {
			container.classList.toggle('visible', visible)
			if (minLabel) minLabel.style.display = visible ? 'block' : 'none'
		}

		select.addEventListener('change', () => {
			const value = select.value
			if (value === 'clear-custom') {
				select.value = previousValue
				void confirm({
					title: 'Clear Custom Schedules?',
					description:
						'This will permanently remove all of your saved custom schedules. This action cannot be undone.',
					confirmText: 'Clear All',
					cancelText: 'Cancel',
				}).then((choice) => {
					if (choice !== 'confirm') return
					saveCustomSchedules([])
					notify('All custom schedules have been cleared.')
					onClearSchedules()
				})
				return
			}
			showCustomFields(value === 'custom')
			if (value !== 'custom') {
				previousValue = value
				onScheduleChange?.(value)
			}
		})

		setButton.addEventListener('click', () => {
			const readAmount = (id: string) =>
				Number.parseInt(
					root.querySelector<HTMLInputElement>(`#${id}`)?.value ?? '',
					10
				) || 0
			const days = readAmount('days')
			const hours = readAmount('hours')
			const minutes = readAmount('minutes')
			const totalMs = days * 86400000 + hours * 3600000 + minutes * 60000
			if (totalMs < SCHEDULER_INTERVAL_MINUTES * 60000) {
				notify(
					`Schedule must be at least ${SCHEDULER_INTERVAL_MINUTES} minutes.`,
					true
				)
				return
			}

			const text =
				`Every ${days > 0 ? `${days}d ` : ''}${hours > 0 ? `${hours}h ` : ''}${minutes > 0 ? `${minutes}m` : ''}`.trim()
			const schedules = getCustomSchedules()
			if (!schedules.some((schedule) => schedule.value === totalMs)) {
				saveCustomSchedules([...schedules, { value: totalMs, text }])
			}
			if (!select.querySelector(`option[value="${totalMs}"]`)) {
				select.insertBefore(
					new Option(text, String(totalMs)),
					select.querySelector('option[value="custom"]')
				)
			}
			if (!select.querySelector('option[value="clear-custom"]')) {
				const clearOption = new Option(
					'Clear Custom Schedules...',
					'clear-custom'
				)
				clearOption.style.color = '#f15e6c'
				clearOption.style.fontStyle = 'italic'
				select.appendChild(clearOption)
			}

			select.value = String(totalMs)
			previousValue = select.value
			showCustomFields(false)
			onScheduleChange?.(totalMs)
		})
	}

	return {
		getCustomSchedules,
		getCustomScheduleDropdownHtml,
		setupCustomSchedulePicker,
	}
}

export type CustomSchedulePicker = ReturnType<typeof createCustomSchedulePicker>
