import { isRecord } from '../../spotify/storage.ts'

export type NowPlayingItem = {
	id?: string
	type: string
	format?: string | null
	separator?: string | null
}

export type NowPlayingPosition = 'title' | 'artist'
type NowPlayingSection = { enabled: boolean; items: Array<NowPlayingItem> }
export type NowPlayingConfig = Record<NowPlayingPosition, NowPlayingSection>
export type NowPlayingStorage = Pick<Storage, 'getItem' | 'setItem'>

const enabledKey = 'boxsmix-show-now-playing-data'
const typeKey = 'boxsmix-now-playing-data-type'
const positionKey = 'boxsmix-now-playing-data-position'
const separatorKey = 'boxsmix-now-playing-separator'
const dateFormatKey = 'boxsmix-now-playing-data-format'
const legacyFormatKeys = {
	releaseDate: dateFormatKey,
	trueReleaseDate: dateFormatKey,
	playCount: 'boxsmix-now-playing-play-count-format',
	tempo: 'boxsmix-now-playing-tempo-format',
	energy: 'boxsmix-now-playing-energy-format',
	danceability: 'boxsmix-now-playing-danceability-format',
	valence: 'boxsmix-now-playing-valence-format',
	key: 'boxsmix-now-playing-key-format',
	popularity: 'boxsmix-now-playing-popularity-format',
} as const

export const NOW_PLAYING_CONFIG_KEY = 'boxsmix-np-config-v2'
export const DEFAULT_NOW_PLAYING_STORAGE_VALUES = {
	[enabledKey]: 'false',
	[typeKey]: 'releaseDate',
	[positionKey]: '.main-trackInfo-name',
	[dateFormatKey]: 'YYYY',
	[legacyFormatKeys.playCount]: 'raw',
	[legacyFormatKeys.tempo]: 'with_unit',
	[legacyFormatKeys.energy]: 'percentage',
	[legacyFormatKeys.danceability]: 'percentage',
	[legacyFormatKeys.valence]: 'percentage',
	[legacyFormatKeys.key]: 'standard',
	[legacyFormatKeys.popularity]: 'raw',
	[separatorKey]: '•',
}

type LegacyKey = keyof typeof DEFAULT_NOW_PLAYING_STORAGE_VALUES
const legacyKeys = Object.keys(
	DEFAULT_NOW_PLAYING_STORAGE_VALUES
) as Array<LegacyKey>
const legacyFormats = new Map<string, LegacyKey>(
	Object.entries(legacyFormatKeys)
)
export const NOW_PLAYING_SETTINGS_KEYS = [...legacyKeys, NOW_PLAYING_CONFIG_KEY]

export function defaultNowPlayingSettings() {
	const config: NowPlayingConfig = {
		title: { enabled: false, items: [] },
		artist: { enabled: false, items: [] },
	}
	return {
		enabled: false,
		config,
		legacy: { ...DEFAULT_NOW_PLAYING_STORAGE_VALUES },
	}
}

export function createNowPlayingItem(
	type: string,
	format: string,
	separator = DEFAULT_NOW_PLAYING_STORAGE_VALUES[separatorKey]
) {
	return {
		id:
			typeof crypto.randomUUID === 'function'
				? crypto.randomUUID()
				: Date.now().toString(),
		type,
		format,
		separator,
	}
}

function isItem(value: unknown): value is NowPlayingItem {
	return (
		isRecord(value) &&
		typeof value.type === 'string' &&
		(value.id === undefined || typeof value.id === 'string') &&
		(value.format == null || typeof value.format === 'string') &&
		(value.separator == null || typeof value.separator === 'string')
	)
}

function readSection(value: unknown): NowPlayingSection {
	if (!isRecord(value)) return { enabled: false, items: [] }
	return {
		enabled: value.enabled === true,
		items: Array.isArray(value.items) ? value.items.filter(isItem) : [],
	}
}

function readConfig(raw: string | null): NowPlayingConfig | undefined {
	if (!raw) return undefined
	try {
		const value: unknown = JSON.parse(raw)
		if (
			!isRecord(value) ||
			(!isRecord(value.title) && !isRecord(value.artist))
		) {
			return undefined
		}
		return {
			title: readSection(value.title),
			artist: readSection(value.artist),
		}
	} catch {
		return undefined
	}
}

export function isDefaultNowPlayingConfig(value: string) {
	const config = readConfig(value)
	return (
		config !== undefined &&
		!config.title.enabled &&
		!config.artist.enabled &&
		config.artist.items.length === 0 &&
		config.title.items.length === 1 &&
		config.title.items[0].type === 'releaseDate' &&
		config.title.items[0].format === 'YYYY-MM-DD' &&
		config.title.items[0].separator ===
			DEFAULT_NOW_PLAYING_STORAGE_VALUES[separatorKey]
	)
}

export function loadNowPlayingSettings(storage: NowPlayingStorage) {
	const settings = defaultNowPlayingSettings()
	for (const key of legacyKeys) {
		const value = storage.getItem(key)
		if (value) settings.legacy[key] = value
	}
	settings.enabled = settings.legacy[enabledKey] === 'true'

	const stored = storage.getItem(NOW_PLAYING_CONFIG_KEY)
	const config = readConfig(stored)
	if (config) {
		settings.config = config
		return settings
	}

	const { legacy } = settings
	if (storage.getItem(enabledKey) === null && !stored) {
		settings.config.title.items.push(
			createNowPlayingItem('releaseDate', 'YYYY-MM-DD')
		)
	} else {
		const position =
			legacy[positionKey] === '.main-trackInfo-artists' ? 'artist' : 'title'
		const type = legacy[typeKey]
		const formatKey = legacyFormats.get(type)
		settings.config[position] = {
			enabled: settings.enabled,
			items: [
				createNowPlayingItem(
					type,
					formatKey ? legacy[formatKey] : 'raw',
					legacy[separatorKey]
				),
			],
		}
	}
	storage.setItem(NOW_PLAYING_CONFIG_KEY, JSON.stringify(settings.config))
	return settings
}

export function saveNowPlayingSettings(
	storage: NowPlayingStorage,
	settings: ReturnType<typeof defaultNowPlayingSettings>
) {
	for (const key of legacyKeys) {
		storage.setItem(
			key,
			key === enabledKey ? String(settings.enabled) : settings.legacy[key]
		)
	}
	storage.setItem(NOW_PLAYING_CONFIG_KEY, JSON.stringify(settings.config))
}
