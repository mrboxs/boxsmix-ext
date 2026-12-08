export const EXTRA_COLUMNS_CONFIG_KEY = 'boxsmix-extra-columns-config-v1'
export const EXTRA_COLUMN_WIDTHS_KEY = 'boxsmix-extra-column-widths-v1'
export const EXTRA_COLUMNS_WINDOW_POSITION_KEY = 'boxsmix-extra-cols-window-pos'
const removeDateAddedKey = 'boxsmix-remove-date-added'

export const columnContexts = ['playlist', 'album', 'artist'] as const
export type ColumnContext = (typeof columnContexts)[number]

const legacySlots = [
	{
		context: 'playlist',
		id: 'playlist2',
		visibility: 'boxsmix-show-second-additional-column',
		typeKey: 'boxsmix-selected-second-column-type',
		type: 'releaseDate',
	},
	{
		context: 'playlist',
		id: 'playlist1',
		visibility: 'boxsmix-show-additional-column',
		typeKey: 'boxsmix-selected-column-type',
		type: 'playCount',
	},
	{
		context: 'album',
		id: 'album1',
		visibility: 'boxsmix-show-album-column',
		typeKey: 'boxsmix-selected-album-column-type',
		type: 'releaseDate',
	},
	{
		context: 'artist',
		id: 'artist1',
		visibility: 'boxsmix-show-artist-column',
		typeKey: 'boxsmix-selected-artist-column-type',
		type: 'releaseDate',
	},
] as const

export const EXTRA_COLUMNS_SETTINGS_KEYS = [
	...legacySlots.flatMap(({ visibility, typeKey }) => [visibility, typeKey]),
	removeDateAddedKey,
	EXTRA_COLUMNS_CONFIG_KEY,
	EXTRA_COLUMN_WIDTHS_KEY,
]

export const EXTRA_COLUMN_TYPES = {
	playCount: {
		label: 'Plays',
		fullLabel: 'Play Count',
		weight: 1.8,
		minW: 112,
		numeric: true,
	},
	popularity: {
		label: 'Popularity',
		fullLabel: 'Popularity',
		weight: 1.1,
		minW: 80,
		numeric: true,
	},
	releaseDate: {
		label: 'Rel. Date',
		fullLabel: 'Release Date',
		weight: 1.5,
		minW: 98,
		numeric: true,
	},
	trueReleaseDate: {
		label: 'True Date',
		fullLabel: 'True Release Date',
		weight: 1.5,
		minW: 98,
		numeric: true,
	},
	djInfo: {
		label: 'DJ Info',
		fullLabel: 'DJ Info',
		weight: 2.05,
		minW: 132,
		numeric: false,
	},
	key: {
		label: 'Key',
		fullLabel: 'Key',
		weight: 1.05,
		minW: 70,
		numeric: false,
	},
	tempo: {
		label: 'BPM',
		fullLabel: 'Tempo (BPM)',
		weight: 0.9,
		minW: 58,
		numeric: true,
	},
	energy: {
		label: 'Energy',
		fullLabel: 'Energy',
		weight: 0.95,
		minW: 62,
		numeric: true,
	},
	danceability: {
		label: 'Dance',
		fullLabel: 'Danceability',
		weight: 0.95,
		minW: 62,
		numeric: true,
	},
	valence: {
		label: 'Valence',
		fullLabel: 'Valence',
		weight: 0.95,
		minW: 62,
		numeric: true,
	},
}

export type ExtraColumnType = keyof typeof EXTRA_COLUMN_TYPES
export type ColumnAlignment = 'left' | 'center' | 'right'
export type ExtraColumn = {
	id: string
	type: ExtraColumnType
	enabled: boolean
	format?: string
	align?: Exclude<ColumnAlignment, 'center'>
}
export type ContextConfig = { enabled: boolean; columns: Array<ExtraColumn> }
export type ExtraColumnsConfig = Record<ColumnContext, ContextConfig>
export type ExtraColumnWidths = {
	layouts: Record<string, Array<number>>
	cols: Record<string, number>
}
export type ActiveColumn = {
	id: string
	type: ExtraColumnType
	format: string | null
	align: ColumnAlignment
	label: string
	minW: number
	weight: number
	fmtBucket: string
}
export type ExtraColumnsStorage = Pick<Storage, 'getItem' | 'setItem'>

export function isColumnContext(value: unknown): value is ColumnContext {
	return value === 'playlist' || value === 'album' || value === 'artist'
}

export function isColumnType(value: unknown): value is ExtraColumnType {
	return typeof value === 'string' && Object.hasOwn(EXTRA_COLUMN_TYPES, value)
}

export function isContextColumnType(
	context: ColumnContext,
	value: unknown
): value is ExtraColumnType {
	return (
		isColumnType(value) && (context === 'playlist' || value !== 'playCount')
	)
}

const dateFormats = [
	{ value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
	{ value: 'MM-DD-YYYY', label: 'MM-DD-YYYY' },
	{ value: 'DD-MM-YYYY', label: 'DD-MM-YYYY' },
	{ value: 'MMM D, YYYY', label: 'Month D, YYYY' },
	{ value: 'D MMM, YYYY', label: 'D Month, YYYY' },
	{ value: 'YYYY, MMM D', label: 'YYYY, Month D' },
	{ value: 'YYYY-MM', label: 'YYYY-MM' },
	{ value: 'MM-YYYY', label: 'MM-YYYY' },
	{ value: 'YYYY', label: 'YYYY' },
]
const keyFormats = [
	{ value: 'standard', label: 'Standard (Cm)' },
	{ value: 'camelot', label: 'Camelot (5A)' },
	{ value: 'openkey', label: 'Open Key (4d)' },
	{ value: 'full_name', label: 'Full (C Minor)' },
	{ value: 'standard_camelot', label: 'Std + Camelot' },
]
export const EXTRA_COLUMN_FORMAT_OPTIONS: Partial<
	Record<ExtraColumnType, typeof dateFormats>
> = {
	playCount: [
		{ value: 'raw', label: 'Full (1,234,567)' },
		{ value: 'abbreviated', label: 'Short (1.2M)' },
		{ value: 'rounded_abbreviated', label: 'Simple (1M)' },
	],
	releaseDate: dateFormats,
	trueReleaseDate: dateFormats,
	djInfo: keyFormats,
	key: keyFormats,
}

export const columnTypeGroups: ReadonlyArray<{
	label: string
	types: ReadonlyArray<ExtraColumnType>
}> = [
	{ label: 'Spotify Stats', types: ['playCount', 'popularity'] },
	{ label: 'Release Info', types: ['releaseDate', 'trueReleaseDate'] },
	{
		label: 'Audio / DJ',
		types: ['djInfo', 'key', 'tempo', 'energy', 'danceability', 'valence'],
	},
]

function defaultConfig(): ExtraColumnsConfig {
	const config: ExtraColumnsConfig = {
		playlist: { enabled: true, columns: [] },
		album: { enabled: true, columns: [] },
		artist: { enabled: true, columns: [] },
	}
	for (const { context, id, type } of legacySlots) {
		config[context].columns.push({ id, type, enabled: false })
	}
	return config
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function readJson(text: string): unknown {
	return JSON.parse(text)
}

function loadConfig(parsed: unknown, fallback: ExtraColumnsConfig) {
	if (!isRecord(parsed)) return fallback
	for (const context of columnContexts) {
		const source = parsed[context]
		if (!isRecord(source) || !Array.isArray(source.columns)) continue
		const columns: Array<ExtraColumn> = []
		const seen = new Set<string>()
		for (const value of source.columns as Array<unknown>) {
			if (!isRecord(value)) continue
			const id =
				(typeof value.id === 'string' && value.id.trim()) ||
				`${context}_${columns.length + 1}`
			if (seen.has(id)) continue
			seen.add(id)
			const type = isContextColumnType(context, value.type)
				? value.type
				: context === 'playlist'
					? 'playCount'
					: 'releaseDate'
			const column: ExtraColumn = { id, type, enabled: Boolean(value.enabled) }
			if (typeof value.format === 'string' && value.format.trim()) {
				column.format = value.format.trim()
			}
			if (value.align === 'left' || value.align === 'right') {
				column.align = value.align
			}
			columns.push(column)
		}
		fallback[context] = {
			enabled:
				source.enabled !== false && columns.some(({ enabled }) => enabled),
			columns,
		}
	}
	return fallback
}

function loadWidths(raw: string | null): ExtraColumnWidths {
	const result: ExtraColumnWidths = { layouts: {}, cols: {} }
	if (!raw) return result

	try {
		const value = readJson(raw)
		if (!isRecord(value)) return result
		// v1 also accepted a flat map of layout signatures to fractional widths.
		for (const [key, widths] of Object.entries(
			isRecord(value.layouts) ? value.layouts : value
		)) {
			if (
				Array.isArray(widths) &&
				widths.every((width: unknown) => typeof width === 'number')
			) {
				result.layouts[key] = widths
			}
		}
		if (isRecord(value.layouts) && isRecord(value.cols)) {
			for (const [key, width] of Object.entries(value.cols)) {
				if (typeof width === 'number') result.cols[key] = width
			}
		}
	} catch {
		return result
	}
	return result
}

function legacyColumn(
	config: ExtraColumnsConfig,
	slot: (typeof legacySlots)[number]
) {
	const { columns } = config[slot.context]
	if (slot.id === 'playlist2') {
		const primary =
			columns.find(({ id }) => id === 'playlist1') ?? columns.at(-1)
		const second =
			columns.find(({ id }) => id === 'playlist2') ??
			(columns.length > 1 ? columns[0] : undefined)
		return second === primary ? undefined : second
	}
	return (
		columns.find(({ id }) => id === slot.id) ??
		(slot.id === 'playlist1' ? columns.at(-1) : columns[0])
	)
}

export function createExtraColumnsSettings(storage: ExtraColumnsStorage) {
	const settings = {
		config: defaultConfig(),
		widths: loadWidths(null),
		removeDateAdded: false,
	}
	const legacyTypes = new Map<string, string>()

	function load() {
		const raw = storage.getItem(EXTRA_COLUMNS_CONFIG_KEY)
		const migrated = defaultConfig()
		for (const slot of legacySlots) {
			const type = storage.getItem(slot.typeKey) ?? slot.type
			legacyTypes.set(slot.id, type)
			const column = migrated[slot.context].columns.find(
				({ id }) => id === slot.id
			)
			if (!column) continue
			column.type = isContextColumnType(slot.context, type)
				? type
				: slot.context === 'playlist'
					? 'playCount'
					: 'releaseDate'
			column.enabled = storage.getItem(slot.visibility) === 'true'
		}
		settings.config = migrated
		if (raw) {
			try {
				settings.config = loadConfig(readJson(raw), defaultConfig())
				syncLegacyTypes()
			} catch {
				settings.config = migrated
			}
		} else {
			storage.setItem(EXTRA_COLUMNS_CONFIG_KEY, JSON.stringify(migrated))
		}
		settings.widths = loadWidths(storage.getItem(EXTRA_COLUMN_WIDTHS_KEY))
		settings.removeDateAdded = storage.getItem(removeDateAddedKey) === 'true'
	}

	function syncLegacyTypes() {
		for (const slot of legacySlots) {
			const column = legacyColumn(settings.config, slot)
			if (column) legacyTypes.set(slot.id, column.type)
		}
	}

	function saveWidths() {
		storage.setItem(EXTRA_COLUMN_WIDTHS_KEY, JSON.stringify(settings.widths))
	}

	function save() {
		for (const slot of legacySlots) {
			const column = legacyColumn(settings.config, slot)
			storage.setItem(
				slot.visibility,
				String(
					settings.config[slot.context].enabled && Boolean(column?.enabled)
				)
			)
			storage.setItem(slot.typeKey, legacyTypes.get(slot.id) ?? slot.type)
		}
		storage.setItem(removeDateAddedKey, String(settings.removeDateAdded))
		storage.setItem(EXTRA_COLUMNS_CONFIG_KEY, JSON.stringify(settings.config))
		saveWidths()
	}

	return {
		settings,
		load,
		save,
		saveWidths,
		syncLegacyTypes,
	}
}

export function isDefaultExtraColumnsSetting(key: string, value: string) {
	const slot = legacySlots.find(
		({ visibility, typeKey }) => key === visibility || key === typeKey
	)
	if (slot) return value === (key === slot.visibility ? 'false' : slot.type)
	if (key === removeDateAddedKey) return value === 'false'
	if (key !== EXTRA_COLUMNS_CONFIG_KEY && key !== EXTRA_COLUMN_WIDTHS_KEY) {
		return undefined
	}
	try {
		const parsed = readJson(value)
		if (!isRecord(parsed)) return false
		if (key === EXTRA_COLUMN_WIDTHS_KEY) {
			return Object.keys(parsed).every(
				(field) =>
					(field === 'layouts' || field === 'cols') &&
					Object.keys(parsed[field] ?? {}).length === 0
			)
		}
		const defaults = defaultConfig()
		return columnContexts.every((context) => {
			const source = parsed[context]
			const cols = defaults[context].columns
			return (
				isRecord(source) &&
				source.enabled !== false &&
				Array.isArray(source.columns) &&
				source.columns.length === cols.length &&
				source.columns.every(
					(col: unknown, index) =>
						isRecord(col) &&
						!col.enabled &&
						col.id === cols[index].id &&
						col.type === cols[index].type &&
						!col.format &&
						!col.align
				)
			)
		})
	} catch {
		return false
	}
}
