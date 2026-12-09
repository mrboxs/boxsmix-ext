import type { ConfirmationOptions, ModalChoice } from '../models.ts'
import type { ActionTrack } from './types.ts'

export const STORAGE_KEY_PRESERVE_DATE_ADDED = 'boxsmix-preserve-date-added'
const LARGE_ACTION = 'boxsmix-large-playlist-action'
const MASSIVE_ACTION = 'boxsmix-massive-playlist-action'
const IGNORE_EXTREME_WARNING = 'boxsmix-ignore-extreme-warning'
export const DATE_ADDED_WARNING_KEYS = [
	IGNORE_EXTREME_WARNING,
	LARGE_ACTION,
	MASSIVE_ACTION,
] as const
type DateAddedChoice = 'fast' | 'preserve'
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>

export function getHardwareTierLimit(storage: StorageAccess) {
	const saved = storage.getItem('boxsmix-hardware-limit')
	if (saved === '200' || saved === '400' || saved === '800') {
		return Number(saved)
	}

	let rows = Array.from({ length: 2000 }, (_, index) => ({
		uid: `uid_${index}`,
		props: {
			track: { name: `Track ${index}` },
			renderState: { isSelected: false },
		},
	}))
	const start = performance.now()
	let operations = 0
	while (performance.now() - start < 50) {
		const index = Math.floor(Math.random() * rows.length)
		const row = rows[index]
		const next = [...rows]
		next.splice(index, 1)
		next.unshift({
			...row,
			props: { ...row.props, renderState: { isSelected: true } },
		})
		rows = next
		operations++
	}
	const limit = operations >= 300 ? 800 : operations >= 120 ? 400 : 200
	storage.setItem('boxsmix-hardware-limit', String(limit))
	return limit
}

export function massivePlaylistThreshold(hardwareLimit: number) {
	return hardwareLimit <= 200 ? 800 : hardwareLimit <= 400 ? 1500 : 2500
}

function maxDatesInWindow(dates: Array<number>, width: number) {
	let max = 0
	let left = 0
	for (let right = 0; right < dates.length; right++) {
		while (dates[right] - dates[left] > width) left++
		max = Math.max(max, right - left + 1)
	}
	return max
}

type DateAddedDependencies = {
	storage: StorageAccess
	confirm: (
		options: ConfirmationOptions & { checkboxLabel: string }
	) => Promise<ModalChoice>
	getPreference: () => string
	setPreference: (choice: DateAddedChoice) => void
	warningIcon: string
}

export async function chooseDateAddedBehavior(
	tracks: ReadonlyArray<ActionTrack>,
	hardwareLimit: number,
	massiveThreshold: number,
	{
		storage,
		confirm,
		getPreference,
		setPreference,
		warningIcon,
	}: DateAddedDependencies
): Promise<DateAddedChoice | 'cancel'> {
	const preference = getPreference()
	if (preference === 'fast') return 'fast'
	const count = tracks.length
	const massive = count >= massiveThreshold
	const large = count > hardwareLimit
	const description = massive
		? `Preserving 'Date Added' for ${count} tracks requires heavy background processing to prevent freezing. Fast Sort is instant but resets dates to now.`
		: `Preserving 'Date Added' for ${count} tracks takes longer due to in-place moves. Fast Sort is instant but resets timestamps to now.`

	async function prompt(title: string, checkboxLabel: string) {
		return confirm({
			title: `${warningIcon}${title}`,
			description,
			confirmText: "Keep 'Date Added'",
			neutralText: 'Fast Sort',
			cancelText: 'Cancel',
			checkboxLabel,
		})
	}

	if (preference === 'preserve') {
		if (!large) return 'preserve'
		const key = massive ? MASSIVE_ACTION : LARGE_ACTION
		const saved = storage.getItem(key)
		if (saved === 'preserve' || saved === 'fast') return saved
		if (massive && storage.getItem(IGNORE_EXTREME_WARNING) === 'true') {
			return 'preserve'
		}
		const answer = await prompt(
			massive ? 'Massive Playlist' : "Preserve 'Date Added'?",
			massive
				? "Don't warn me again for massive playlists"
				: 'Remember my choice for large playlists'
		)
		if (answer.action === 'cancel') return 'cancel'
		const choice = answer.action === 'confirm' ? 'preserve' : 'fast'
		if (answer.checked) {
			storage.setItem(key, choice)
			if (massive && choice === 'preserve') {
				storage.setItem(IGNORE_EXTREME_WARNING, 'true')
			}
		}
		return choice
	}

	const dates = tracks
		.flatMap(({ addedAt }) => {
			const time = addedAt ? Date.parse(addedAt) : NaN
			return Number.isNaN(time) ? [] : [time]
		})
		.toSorted((a, b) => a - b)
	const hour = 3600000
	const fresh =
		dates.length >= 2 &&
		dates.length / count >= 0.8 &&
		Date.now() - dates[dates.length - 1] <= 48 * hour &&
		maxDatesInWindow(dates, 2 * hour) / dates.length >= 0.98
	if (fresh) return 'fast'
	if (!large) {
		if (dates.length < 2) return 'preserve'
		const span = dates[dates.length - 1] - dates[0]
		const clustered =
			span < hour ||
			(span < 24 * hour && maxDatesInWindow(dates, hour) / dates.length >= 0.95)
		return clustered ? 'fast' : 'preserve'
	}
	const answer = await prompt(
		massive ? 'Massive Playlist' : "Keep 'Date Added'?",
		'Remember my choice'
	)
	if (answer.action === 'cancel') return 'cancel'
	const choice = answer.action === 'confirm' ? 'preserve' : 'fast'
	if (answer.checked) {
		setPreference(choice)
		storage.setItem(STORAGE_KEY_PRESERVE_DATE_ADDED, choice)
		storage.setItem(LARGE_ACTION, choice)
		if (massive) {
			storage.setItem(MASSIVE_ACTION, choice)
			if (choice === 'preserve') storage.setItem(IGNORE_EXTREME_WARNING, 'true')
		}
	}
	return choice
}
