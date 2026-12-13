export const PITCH_CLASS_NAMES = [
	'C',
	'C♯/D♭',
	'D',
	'D♯/E♭',
	'E',
	'F',
	'F♯/G♭',
	'G',
	'G♯/A♭',
	'A',
	'A♯/B♭',
	'B',
] as const

const MAJOR_WHEEL_NUMBERS: ReadonlyArray<number> = [
	8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1,
]
const PITCH_COUNT = PITCH_CLASS_NAMES.length
const MISSING_KEY = '―'

type KeyField = number | string | boolean | null | undefined
type KeyMetadata = {
	key_raw?: KeyField
	mode?: KeyField
	camelot?: string | null
}

function pitchClassIndex(key: KeyField) {
	const pitch = typeof key === 'string' ? Number(key) : key
	if (
		typeof pitch !== 'number' ||
		!Number.isInteger(pitch) ||
		pitch < 0 ||
		pitch >= PITCH_COUNT ||
		(typeof key === 'string' && String(pitch) !== key)
	) {
		return null
	}
	return pitch
}

function wheelNumber(pitch: number, minor: boolean) {
	// Relative major and minor share a wheel number.
	const relativeMajor = (pitch + (minor ? 3 : 0)) % PITCH_COUNT
	return MAJOR_WHEEL_NUMBERS[relativeMajor]
}

function formatCamelot(pitch: number, minor: boolean) {
	return `${wheelNumber(pitch, minor)}${minor ? 'A' : 'B'}`
}

function standardName(pitch: number, minor: boolean) {
	return `${PITCH_CLASS_NAMES[pitch]}${minor ? 'm' : ''}`
}

export function getCamelotNoteName(position: number, minor: boolean) {
	const relativeMajor = MAJOR_WHEEL_NUMBERS.indexOf(position)
	if (relativeMajor === -1) return MISSING_KEY
	const pitch = (relativeMajor + (minor ? 9 : 0)) % PITCH_COUNT
	return standardName(pitch, minor)
}

export function getCamelotKey(
	features: KeyMetadata | null | undefined
): string | null {
	if (!features) return null
	const { camelot, key_raw: key, mode } = features
	if (typeof camelot === 'string' && camelot) return camelot
	const pitch = pitchClassIndex(key)
	return pitch === null || mode === undefined
		? null
		: formatCamelot(pitch, mode === 0)
}

export function getCamelotSortValue(features: KeyMetadata | null | undefined) {
	const key = getCamelotKey(features)
	if (!key) return null
	const position = Number.parseInt(key, 10)
	if (Number.isNaN(position)) return null
	return position * 2 + Number(key.slice(-1).toUpperCase() === 'B')
}

export function formatKey(
	key: KeyField,
	mode: KeyField,
	format?: string | null,
	rawCamelot?: string | null
) {
	const suppliedCamelot =
		typeof rawCamelot === 'string' && rawCamelot ? rawCamelot : null
	if (format === 'camelot' && suppliedCamelot) return suppliedCamelot
	const pitch = pitchClassIndex(key)
	if (pitch === null || mode == null || Number.isNaN(Number(mode))) {
		return MISSING_KEY
	}

	const major = mode === 1
	const standard = standardName(pitch, mode === 0)
	switch (format ?? 'standard') {
		case 'camelot':
			return formatCamelot(pitch, !major)
		case 'openkey': {
			// Camelot 8B maps to Open Key 1d.
			const number = ((wheelNumber(pitch, !major) + 4) % PITCH_COUNT) + 1
			return `${number}${major ? 'd' : 'm'}`
		}
		case 'full_name':
			return `${PITCH_CLASS_NAMES[pitch]} ${major ? 'Major' : 'Minor'}`
		case 'standard_camelot':
			return `${standard} (${suppliedCamelot ?? formatCamelot(pitch, !major)})`
		default:
			return standard
	}
}
