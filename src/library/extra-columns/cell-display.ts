import { formatPlayCount, formatReleaseDate } from '../track-format.ts'
import type { ColumnAudioStats, ColumnFormatters } from './dependencies.ts'
import type { ExtraColumnType } from './settings.ts'

export const missingValue = '―'

export function audioValue(stats: ColumnAudioStats, type: ExtraColumnType) {
	switch (type) {
		case 'tempo':
		case 'energy':
		case 'danceability':
		case 'valence':
			return stats[type]
		case 'djInfo':
			throw new Error('Not implemented yet: "djInfo" case')

		case 'key':
			throw new Error('Not implemented yet: "key" case')

		case 'playCount':
			throw new Error('Not implemented yet: "playCount" case')

		case 'popularity':
			throw new Error('Not implemented yet: "popularity" case')

		case 'releaseDate':
			throw new Error('Not implemented yet: "releaseDate" case')

		case 'trueReleaseDate':
			throw new Error('Not implemented yet: "trueReleaseDate" case')

		default:
			return undefined
	}
}

function isAudioStats(value: unknown): value is ColumnAudioStats {
	return Boolean(value && typeof value === 'object' && !(value instanceof Date))
}

export function createColumnDisplay({
	formatKey,
	getKeyDisplayMode,
	getReleaseDateFormat,
	escapeHtml,
}: Pick<
	ColumnFormatters,
	'formatKey' | 'getKeyDisplayMode' | 'getReleaseDateFormat' | 'escapeHtml'
>) {
	return function updateDisplay(
		element: HTMLElement,
		value: unknown,
		type: ExtraColumnType,
		format: string | null = null,
		options?: { isPlayable: boolean }
	) {
		element.dataset.spProcessed = 'true'
		if (
			value &&
			typeof value === 'object' &&
			'error' in value &&
			typeof value.error === 'string' &&
			value.error
		) {
			const label = escapeHtml(
				'errorLabel' in value && typeof value.errorLabel === 'string'
					? value.errorLabel || 'Error'
					: 'Error'
			)
			element.innerHTML = `<span class="boxsmix-failed-cell">${label}<span class="boxsmix-tooltip">${escapeHtml(value.error)}</span></span>`
			return
		}

		let text = missingValue
		if (type === 'playCount') {
			if (typeof value === 'number' || typeof value === 'string') {
				const count = Number(value)
				const shortFormat =
					format === 'abbreviated' || format === 'rounded_abbreviated'
				if (
					Number.isFinite(count) &&
					(count > 0 || (count === 0 && options?.isPlayable !== false))
				) {
					const displayCount =
						count > 0 && count < 1000 && shortFormat ? Math.round(count) : count
					text =
						count > 0 && displayCount === 0
							? '0'
							: formatPlayCount(displayCount, format, true)
				}
			}
		} else if (type === 'releaseDate' || type === 'trueReleaseDate') {
			text = formatReleaseDate(value, format ?? getReleaseDateFormat())
		} else if (type === 'key' || type === 'djInfo') {
			if (isAudioStats(value)) {
				const key = formatKey(
					value.key_raw,
					value.mode,
					format ?? getKeyDisplayMode(),
					value.camelot
				)
				if (type === 'key') {
					text = key
				} else {
					const parts = []
					if (key && key !== missingValue) parts.push(key)
					if (
						typeof value.tempo === 'number' &&
						Number.isFinite(value.tempo) &&
						value.tempo > 0
					) {
						parts.push(`${value.tempo}♫`)
					}
					if (
						typeof value.energy === 'number' &&
						Number.isFinite(value.energy)
					) {
						parts.push(`E${value.energy}`)
					}
					text = parts.join(' | ') || missingValue
				}
			} else if (
				type === 'key' &&
				(typeof value === 'string' || typeof value === 'number')
			) {
				text = String(value)
			}
		} else if (type === 'tempo') {
			if (
				(typeof value === 'number' || typeof value === 'string') &&
				Number.isFinite(Number(value)) &&
				Number(value) > 0
			) {
				text = String(value)
			}
		} else if (typeof value === 'string' || typeof value === 'number') {
			text = String(value)
		}
		element.textContent = text
	}
}
