import type { LocalStorageAPI } from './spicetify.ts'

export const MIX_BAR_OPTIONS = [0, 2, 4, 8, 16] as const
export const FADE_LENGTH_OPTIONS = [3, 6, 9, 12] as const

export const DEFAULT_SETTINGS = {
	enabled: true,
	notify: true,
	island: false,
	marker: true,
	vinyl: false,
	beatOnly: false,
	maxTempo: 0,
	mixBars: 0,
	engine: 'auto' as 'auto' | 'native' | 'fade',
	fadeSec: 6,
	smartEntry: true,
	manualQueue: true,
	autoplay: true,
	replanQueue: true,
	fallbackFade: true,
}

export type Settings = typeof DEFAULT_SETTINGS
export function notificationMode(settings: Settings) {
	return !settings.notify ? 'off' : settings.island ? 'island' : 'toast'
}

export type Engine = Settings['engine']
export type ToggleKey = Exclude<
	keyof Settings,
	'engine' | 'fadeSec' | 'maxTempo' | 'mixBars'
>

export function isMixBarOption(value: number) {
	return MIX_BAR_OPTIONS.some((bars) => bars === value)
}

export type HistoryEntry = {
	at: number
	from: string
	to: string
} & (
	| { kind: 'fade'; fadeSec: number }
	| {
			kind?: 'native'
			beat: boolean
			bpmA: number | null
			bpmB: number | null
			tempo: number
			overlapMs: number
	  }
)

const DEFAULT_STATS = {
	mixes: 0,
	beatmatched: 0,
	overlapMs: 0,
	tempoSum: 0,
	fades: 0,
}
const DEFAULT_NATIVE = { broken: false, account: '' }
const HISTORY_MAX = 12

type StorageKey = 'v2' | 'history' | 'stats' | 'native' | 'restoreVol'
type VolumeRecovery = { v: number; at: number }

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function defaultsFrom<T extends Record<string, string | number | boolean>>(
	value: unknown,
	defaults: T
): T | undefined {
	if (!isRecord(value)) return
	const result = { ...defaults }
	for (const key in defaults) {
		const entry = value[key]
		if (
			typeof entry === typeof defaults[key] &&
			(typeof entry !== 'number' || Number.isFinite(entry))
		) {
			result[key] = entry as T[typeof key]
		}
	}
	return result
}

function readSettings(value: unknown) {
	const settings = defaultsFrom(value, DEFAULT_SETTINGS)
	if (settings && !isEngine(settings.engine)) {
		settings.engine = DEFAULT_SETTINGS.engine
	}
	if (settings && !isMixBarOption(settings.mixBars)) {
		settings.mixBars = DEFAULT_SETTINGS.mixBars
	}
	if (settings && !isFadeLengthOption(settings.fadeSec)) {
		settings.fadeSec = DEFAULT_SETTINGS.fadeSec
	}
	return settings
}

export function isFadeLengthOption(value: number) {
	return FADE_LENGTH_OPTIONS.some((seconds) => seconds === value)
}

export function isEngine(value: string): value is Engine {
	return value === 'auto' || value === 'native' || value === 'fade'
}

function isHistoryEntry(value: unknown): value is HistoryEntry {
	if (
		!isRecord(value) ||
		typeof value.at !== 'number' ||
		typeof value.from !== 'string' ||
		typeof value.to !== 'string'
	) {
		return false
	}
	if (value.kind === 'fade') return typeof value.fadeSec === 'number'
	// v0.4 history has the native mix fields but no kind.
	return (
		(value.kind === 'native' || value.kind === undefined) &&
		typeof value.beat === 'boolean' &&
		(typeof value.bpmA === 'number' || value.bpmA === null) &&
		(typeof value.bpmB === 'number' || value.bpmB === null) &&
		typeof value.tempo === 'number' &&
		typeof value.overlapMs === 'number'
	)
}

function readHistory(value: unknown): Array<HistoryEntry> | undefined {
	return Array.isArray(value)
		? value.filter(isHistoryEntry).slice(0, HISTORY_MAX)
		: undefined
}

function readVolume(value: unknown): VolumeRecovery | undefined {
	if (
		isRecord(value) &&
		typeof value.v === 'number' &&
		value.v >= 0 &&
		value.v <= 1 &&
		typeof value.at === 'number'
	) {
		const age = Date.now() - value.at
		if (age >= 0 && age < 12 * 3600e3) return { v: value.v, at: value.at }
	}
}

export function readJSON(storage: LocalStorageAPI, key: string): unknown {
	try {
		return JSON.parse(storage.get(key) ?? 'null')
	} catch {
		return null
	}
}

export function saveJSON(
	storage: LocalStorageAPI,
	key: string,
	value: unknown
): boolean {
	try {
		storage.set(key, JSON.stringify(value))
		return true
	} catch {
		return false
	}
}

export function createStorage(storage: LocalStorageAPI) {
	const save = (key: StorageKey, value: unknown) =>
		saveJSON(storage, `boxsmix:${key}`, value)

	function remove(key: string) {
		try {
			storage.remove(key)
		} catch {
			// Storage may be unavailable during shutdown.
		}
	}

	function load<T>(
		key: StorageKey,
		parse: (value: unknown) => T | undefined,
		fallback: T
	): T {
		const current = parse(readJSON(storage, `boxsmix:${key}`))
		if (current !== undefined) return current
		const previous = parse(readJSON(storage, `djmix:${key}`))
		if (previous === undefined) return fallback
		if (save(key, previous) && key === 'restoreVol') remove('djmix:restoreVol')
		return previous
	}

	return {
		settings: load('v2', readSettings, { ...DEFAULT_SETTINGS }),
		history: load('history', readHistory, []),
		stats: load('stats', (value) => defaultsFrom(value, DEFAULT_STATS), {
			...DEFAULT_STATS,
		}),
		nativeState: load(
			'native',
			(value) => defaultsFrom(value, DEFAULT_NATIVE),
			{ ...DEFAULT_NATIVE }
		),
		pendingRestore: load('restoreVol', readVolume, undefined),
		save,
		appendHistory(history: Array<HistoryEntry>, entry: HistoryEntry) {
			history.unshift(entry)
			history.length = Math.min(history.length, HISTORY_MAX)
			save('history', history)
		},
		clearVolumeRecovery() {
			remove('boxsmix:restoreVol')
			remove('djmix:restoreVol')
		},
	}
}
