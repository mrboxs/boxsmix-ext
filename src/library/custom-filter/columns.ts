import { isRecord } from '../../spotify/storage.ts'
import type { FilterStorage } from './settings.ts'

export const STORAGE_KEY_COLUMN_LAYOUT = 'boxsmix-column-layout'
export const STORAGE_KEY_CF_RELEASE_DATE_FORMAT =
	'boxsmix-cf-release-date-format'
export const STORAGE_KEY_CF_KEY_MODE = 'boxsmix-cf-key-mode'

export type FilterColumn = {
	id: string
	label: string
	locked: boolean
	visible: boolean
}

export type ColumnFormats = { releaseDate: string; key: string }

const defaultColumns: ReadonlyArray<FilterColumn> = [
	{ id: 'index', label: '#', locked: true, visible: true },
	{ id: 'titleArtist', label: 'Title / Artist', locked: true, visible: true },
	{ id: 'albumName', label: 'Album', locked: false, visible: true },
	{
		id: 'albumTypeFormatted',
		label: 'Album Type',
		locked: false,
		visible: false,
	},
	{ id: 'releaseDate', label: 'Rel-Date', locked: false, visible: true },
	{ id: 'addedAt', label: 'Date Added', locked: false, visible: false },
	{ id: 'durationMs', label: 'Duration', locked: false, visible: true },
	{ id: 'playCount', label: 'Plays', locked: false, visible: true },
	{ id: 'popularity', label: 'Popularity', locked: false, visible: true },
	{ id: 'likedStr', label: 'Liked', locked: false, visible: false },
	{ id: 'trashedStr', label: 'Trashed', locked: false, visible: false },
	{ id: 'explicitStr', label: 'Explicit', locked: false, visible: false },
	{ id: 'features.tempo', label: 'Tempo', locked: false, visible: false },
	{ id: 'features.key', label: 'Key', locked: false, visible: false },
	{ id: 'features.energy', label: 'Energy', locked: false, visible: false },
	{
		id: 'features.danceability',
		label: 'Danceability',
		locked: false,
		visible: false,
	},
	{ id: 'features.valence', label: 'Valence', locked: false, visible: false },
	{
		id: 'features.acousticness',
		label: 'Acousticness',
		locked: false,
		visible: false,
	},
	{
		id: 'features.instrumentalness',
		label: 'Instrumentalness',
		locked: false,
		visible: false,
	},
	{
		id: 'features.speechiness',
		label: 'Speechiness',
		locked: false,
		visible: false,
	},
	{ id: 'features.liveness', label: 'Liveness', locked: false, visible: false },
	{ id: 'features.loudness', label: 'Loudness', locked: false, visible: false },
	{ id: 'actions', label: 'Filter', locked: true, visible: true },
]

const defaultColumnsById = new Map(
	defaultColumns.map((column) => [column.id, column])
)

export function createDefaultColumnLayout() {
	return defaultColumns.map((column) => ({ ...column }))
}

export function loadColumnLayout(storage: FilterStorage) {
	const rawLayout = storage.getItem(STORAGE_KEY_COLUMN_LAYOUT)
	if (!rawLayout) return createDefaultColumnLayout()
	let saved: unknown
	try {
		saved = JSON.parse(rawLayout)
	} catch {
		return createDefaultColumnLayout()
	}
	if (!Array.isArray(saved)) return createDefaultColumnLayout()

	const layout = saved.flatMap((column: unknown) => {
		if (!isRecord(column) || typeof column.id !== 'string') return []
		const defaults = defaultColumnsById.get(column.id)
		if (!defaults) return []
		const { label, locked, visible } = column
		return [
			{
				...defaults,
				label: typeof label === 'string' ? label : defaults.label,
				locked: typeof locked === 'boolean' ? locked : defaults.locked,
				visible: typeof visible === 'boolean' ? visible : defaults.visible,
			},
		]
	})
	const existingIds = new Set(layout.map((column) => column.id))
	for (const column of defaultColumns) {
		if (existingIds.has(column.id)) continue
		const actionsIndex = layout.findIndex(({ id }) => id === 'actions')
		layout.splice(actionsIndex === -1 ? layout.length : actionsIndex, 0, {
			...column,
		})
	}
	return layout
}
