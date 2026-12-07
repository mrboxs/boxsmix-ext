import { expect, test, vi } from 'vite-plus/test'
import {
	formatPlayCount,
	formatReleaseDate,
} from '../../src/library/track-format.ts'

test('play counts display the unavailable marker for missing and invalid values', () => {
	for (const count of [null, undefined, NaN, Infinity, -1, 'N/A', '_', '―']) {
		expect(formatPlayCount(count, 'abbreviated', true)).toBe('N/A')
	}
})

test('play counts keep the zero label and display positive counts below a thousand', () => {
	expect(formatPlayCount(0, 'abbreviated')).toBe('N/A')
	expect(formatPlayCount('0', 'abbreviated', true)).toBe('<1K')
	expect(formatPlayCount(0, 'rounded_abbreviated', true)).toBe('<1K')
	expect(formatPlayCount('', 'raw', true)).toBe('<1,000')
	expect(formatPlayCount(42, 'abbreviated')).toBe('42')
})

test('play counts preserve decimal, rounded and grouped formats', () => {
	expect(formatPlayCount('12345', 'abbreviated')).toBe('12.3K')
	expect(formatPlayCount(12_345, 'rounded_abbreviated')).toBe('12K')
	expect(formatPlayCount(1_250_000, 'abbreviated')).toBe('1.3M')
	expect(formatPlayCount(2_000_000_000, 'abbreviated')).toBe('2B')
	expect(formatPlayCount(2_500_000_000, 'rounded_abbreviated')).toBe('3B')
	expect(formatPlayCount(12_345, 'raw')).toBe('12,345')
})

test('release dates use UTC for strings, timestamps and wrapped dates', () => {
	const value = '2024-02-29T23:30:00-02:00'
	expect(formatReleaseDate(value)).toBe('2024-03-01')
	expect(formatReleaseDate(Date.parse(value), 'MM-DD-YYYY')).toBe('03-01-2024')
	expect(formatReleaseDate({ date: new Date(value) }, 'DD-MM-YYYY')).toBe(
		'01-03-2024'
	)
})

test('release dates preserve year and month precision', () => {
	expect(formatReleaseDate('2024')).toBe('2024')
	expect(formatReleaseDate('2024', 'MM-YYYY')).toBe('??-2024')
	expect(formatReleaseDate('2024', 'YYYY-MM')).toBe('2024-??')
	expect(formatReleaseDate('2024', 'D MMM, YYYY')).toBe('???, 2024')
	expect(formatReleaseDate({ date: '2024-02' })).toBe('2024-02')
	expect(formatReleaseDate('2024-02', 'MM-YYYY')).toBe('02-2024')
	const month = new Date('2024-02-01').toLocaleString('default', {
		month: 'short',
		timeZone: 'UTC',
	})
	expect(formatReleaseDate('2024-02', 'MMM D, YYYY')).toBe(`${month}, 2024`)
})

test('release dates display the unavailable marker for empty and invalid values', () => {
	for (const value of [
		null,
		undefined,
		'',
		'_',
		'―',
		0,
		'not a date',
		new Date(NaN),
		{ date: null },
	]) {
		expect(formatReleaseDate(value)).toBe('―')
	}
})

test('release dates fall back to English month names when locale formatting fails', () => {
	const date = new Date('2024-08-15')
	vi.spyOn(date, 'toLocaleString').mockImplementation(() => {
		throw new RangeError('Locale formatting failed')
	})
	expect(formatReleaseDate(date, 'D MMM, YYYY')).toBe('15 Aug, 2024')
})
