import type { ConfirmationOptions } from './models.ts'
import { firstNonempty } from './track-format.ts'

export const SCHEDULER_INTERVAL_MINUTES = 10
export const STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES =
	'boxsmix-dynamic-playlist-custom-schedules'
export const SCHEDULE_INPUT_REQUIRED =
	"Please 'Set' your custom schedule or choose another option before saving."

export const PLAYLIST_SCHEDULE_LABELS: ReadonlyMap<string, string> = new Map([
	['10800000', 'Every 3 Hours'],
	['21600000', 'Every 6 Hours'],
	['43200000', 'Every 12 Hours'],
	['86400000', 'Daily'],
	['172800000', 'Every 2 Days'],
	['604800000', 'Weekly'],
	['2592000000', 'Monthly'],
	['release-weekly', 'Weekly (on Friday)'],
	['release-every-two-weeks', 'Every Two Weeks (on Friday)'],
	['release-monthly', 'Monthly (on a Friday)'],
	['manual', 'Manual Only'],
])

function readInterval(value: unknown) {
	if (
		typeof value !== 'number' &&
		(typeof value !== 'string' || !/^\d+$/.test(value))
	) {
		return null
	}
	const interval = Number(value)
	return Number.isSafeInteger(interval) && interval > 0 ? interval : null
}

export function readPlaylistSchedule(value: string) {
	return (
		readInterval(value) ?? (PLAYLIST_SCHEDULE_LABELS.has(value) ? value : null)
	)
}

function formatIntervalLabel(value: number) {
	const days = Math.floor(value / 86400000)
	const hours = Math.floor((value % 86400000) / 3600000)
	const minutes = Math.floor((value % 3600000) / 60000)
	const seconds = (value % 60000) / 1000
	const parts = [
		days ? `${days}d` : '',
		hours ? `${hours}h` : '',
		minutes ? `${minutes}m` : '',
		seconds ? `${seconds}s` : '',
	]
	return `Every ${parts.filter(Boolean).join(' ')}`
}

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
	onClearSchedules?: () => void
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
			if (!Array.isArray(list)) return []
			return list.flatMap((entry: unknown): Array<CustomSchedule> => {
				if (!entry || typeof entry !== 'object' || !('value' in entry)) {
					return []
				}
				const value = readInterval(entry.value)
				if (value === null) return []
				const text =
					'text' in entry && typeof entry.text === 'string'
						? entry.text
						: formatIntervalLabel(value)
				return [{ value, text }]
			})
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
		const currentInterval = readInterval(currentSchedule)
		const options = [...schedules]
		if (
			currentInterval !== null &&
			!PLAYLIST_SCHEDULE_LABELS.has(String(currentInterval)) &&
			!schedules.some((schedule) => schedule.value === currentInterval)
		) {
			options.push({
				value: currentInterval,
				text: formatIntervalLabel(currentInterval),
			})
		}
		const customOptions = options
			.map(({ value, text }) => {
				const label = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
				return `<option value="${value}" ${value === currentInterval ? 'selected' : ''}>${label}</option>`
			})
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
				showCustomFields(false)
				void confirm({
					title: 'Clear Custom Schedules?',
					description:
						'This will permanently remove all of your saved custom schedules. This action cannot be undone.',
					confirmText: 'Clear All',
					cancelText: 'Cancel',
				}).then((choice) => {
					if (choice !== 'confirm') return
					saveCustomSchedules([])
					for (const option of Array.from(select.options)) {
						const optionValue = option.value
						if (
							optionValue === 'clear-custom' ||
							(optionValue !== previousValue &&
								readInterval(optionValue) !== null &&
								!PLAYLIST_SCHEDULE_LABELS.has(optionValue))
						) {
							option.remove()
						}
					}
					notify('All custom schedules have been cleared.')
					onClearSchedules?.()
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

			const text = formatIntervalLabel(totalMs)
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
