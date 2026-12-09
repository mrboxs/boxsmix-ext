import type { DynamicFilters } from './types.ts'

export const STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS = 'boxsmix-dynamic-playlist-jobs'
export const STORAGE_KEY_DYNAMIC_SORT_TYPE = 'boxsmix-dynamic-sort-type'
export const STORAGE_KEY_DYNAMIC_SORT_DIRECTION =
	'boxsmix-dynamic-sort-direction'
export const STORAGE_KEY_DYNAMIC_SCHEDULE = 'boxsmix-dynamic-schedule'
export const STORAGE_KEY_DYNAMIC_UPDATE_SOURCE = 'boxsmix-dynamic-update-source'
export const STORAGE_KEY_FILTER_PRESETS = 'boxsmix-filter-presets'
export const STORAGE_KEY_HISTORY_MIGRATION = 'boxsmix-history-migrated-v1'

export const DYNAMIC_PLAYLIST_PREFERENCE_KEYS = [
	STORAGE_KEY_DYNAMIC_SORT_TYPE,
	STORAGE_KEY_DYNAMIC_SCHEDULE,
	STORAGE_KEY_DYNAMIC_UPDATE_SOURCE,
] as const

export type DynamicStorage = Pick<Storage, 'getItem' | 'setItem'>

export function readFilterPresets(storage: DynamicStorage) {
	const presets = Object.create(null) as Record<string, DynamicFilters>
	try {
		const stored: unknown = JSON.parse(
			storage.getItem(STORAGE_KEY_FILTER_PRESETS) ?? '{}'
		)
		if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
			Object.assign(presets, stored)
		}
	} catch {
		// An unreadable preset list is treated as empty.
	}
	return presets
}
