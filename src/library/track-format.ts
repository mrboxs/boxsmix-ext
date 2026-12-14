export function firstNonempty<Value extends number | string | Date>(
	...values: Array<Value | null | undefined>
) {
	return values.find((value): value is Value => Boolean(value))
}

export function formatPlayCount(
	count: number | string | null | undefined,
	format?: string | null,
	showUnderThousand = false
) {
	if (count === null || count === undefined) return 'N/A'

	const num = Number(count)
	if (!Number.isFinite(num) || num < 0) return 'N/A'
	if (num === 0) {
		if (!showUnderThousand) return 'N/A'
		return format === 'abbreviated' || format === 'rounded_abbreviated'
			? '<1K'
			: '<1,000'
	}

	if (format === 'abbreviated') {
		if (num >= 1_000_000_000) {
			return (num / 1_000_000_000).toFixed(1).replace(/\.0$/, '') + 'B'
		}
		if (num >= 1_000_000) {
			return (num / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
		}
		if (num >= 1_000) {
			return (num / 1_000).toFixed(1).replace(/\.0$/, '') + 'K'
		}
		return num.toString()
	}
	if (format === 'rounded_abbreviated') {
		if (num >= 1_000_000_000) {
			return Math.round(num / 1_000_000_000) + 'B'
		}
		if (num >= 1_000_000) {
			return Math.round(num / 1_000_000) + 'M'
		}
		if (num >= 1_000) {
			return Math.round(num / 1_000) + 'K'
		}
		return num.toString()
	}

	return new Intl.NumberFormat('en-US').format(num)
}

export function formatReleaseDate(rawDate: unknown, format = 'YYYY-MM-DD') {
	if (
		rawDate &&
		typeof rawDate === 'object' &&
		'date' in rawDate &&
		rawDate.date !== undefined
	) {
		rawDate = rawDate.date
	}

	if (!rawDate || rawDate === '_' || rawDate === '―') return '―'

	let date: Date
	let yearOnly = false
	let monthYearOnly = false

	if (rawDate instanceof Date) {
		date = rawDate
	} else if (typeof rawDate === 'number') {
		date = new Date(rawDate)
	} else if (typeof rawDate === 'string') {
		let dateText = rawDate
		if (rawDate.length === 4) {
			yearOnly = true
			dateText = `${rawDate}-01-01`
		} else if (rawDate.length === 7) {
			monthYearOnly = true
			dateText = `${rawDate}-01`
		}
		date = new Date(dateText)
	} else {
		return '―'
	}

	if (Number.isNaN(date.getTime())) return '―'

	const year = date.getUTCFullYear()
	const monthNumeric = (date.getUTCMonth() + 1).toString().padStart(2, '0')
	const dayNumeric = date.getUTCDate().toString().padStart(2, '0')
	let monthShort: string
	try {
		monthShort = date.toLocaleString('default', {
			month: 'short',
			timeZone: 'UTC',
		})
	} catch {
		const monthNames = [
			'Jan',
			'Feb',
			'Mar',
			'Apr',
			'May',
			'Jun',
			'Jul',
			'Aug',
			'Sep',
			'Oct',
			'Nov',
			'Dec',
		]
		monthShort = monthNames[date.getUTCMonth()]
	}

	if (yearOnly) {
		switch (format) {
			case 'MM-YYYY':
				return `??-${year}`
			case 'YYYY-MM':
				return `${year}-??`
			case 'MMM D, YYYY':
			case 'D MMM, YYYY':
				return `???, ${year}`
			case 'YYYY, MMM D':
				return `${year}, ???`
			default:
				return year.toString()
		}
	}

	if (monthYearOnly) {
		switch (format) {
			case 'YYYY':
				return year.toString()
			case 'MM-YYYY':
				return `${monthNumeric}-${year}`
			case 'MMM D, YYYY':
			case 'D MMM, YYYY':
				return `${monthShort}, ${year}`
			case 'YYYY, MMM D':
				return `${year}, ${monthShort}`
			default:
				return `${year}-${monthNumeric}`
		}
	}

	switch (format) {
		case 'DD-MM-YYYY':
			return `${dayNumeric}-${monthNumeric}-${year}`
		case 'MM-DD-YYYY':
			return `${monthNumeric}-${dayNumeric}-${year}`
		case 'YYYY':
			return year.toString()
		case 'YYYY-MM':
			return `${year}-${monthNumeric}`
		case 'MM-YYYY':
			return `${monthNumeric}-${year}`
		case 'MMM D, YYYY':
			return `${monthShort} ${dayNumeric}, ${year}`
		case 'D MMM, YYYY':
			return `${dayNumeric} ${monthShort}, ${year}`
		case 'YYYY, MMM D':
			return `${year}, ${monthShort} ${dayNumeric}`
		default:
			return `${year}-${monthNumeric}-${dayNumeric}`
	}
}

export function formatDuration(ms: number | string | null | undefined) {
	if (ms == null) return 'N/A'
	const duration = Number(ms)
	if (Number.isNaN(duration)) return 'N/A'
	const totalSeconds = Math.floor(duration / 1000)
	const minutes = Math.floor(totalSeconds / 60)
	const seconds = totalSeconds % 60
	return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function formatSpotifyDateAdded(
	timestamp: string | number | Date | null | undefined
) {
	if (!timestamp) return 'N/A'
	const date = new Date(timestamp)
	if (Number.isNaN(date.getTime())) return 'N/A'
	const now = new Date()
	const diffMs = Math.max(0, now.getTime() - date.getTime())

	const diffSec = Math.floor(diffMs / 1000)
	const diffMin = Math.floor(diffSec / 60)
	const diffHour = Math.floor(diffMin / 60)
	const diffDay = Math.floor(diffHour / 24)
	const diffWeek = Math.floor(diffDay / 7)

	if (diffSec < 60) {
		return diffSec === 0
			? 'Just now'
			: `${diffSec} second${diffSec === 1 ? '' : 's'} ago`
	}
	if (diffMin < 60) return `${diffMin} minute${diffMin === 1 ? '' : 's'} ago`
	if (diffHour < 24) return `${diffHour} hour${diffHour === 1 ? '' : 's'} ago`
	if (diffDay < 7) return `${diffDay} day${diffDay === 1 ? '' : 's'} ago`
	if (diffWeek <= 4) return `${diffWeek} week${diffWeek === 1 ? '' : 's'} ago`

	const monthShort = date.toLocaleString('en-US', { month: 'short' })
	return `${monthShort} ${date.getDate()}, ${date.getFullYear()}`
}
