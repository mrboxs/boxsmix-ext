import { firstNonempty } from '../track-format.ts'

const keys = {
	contextMenu: 'boxsmix-show-artist-discography-context-menu',
	sortType: 'boxsmix-artist-discography-sort-type',
	sortDirection: 'boxsmix-artist-discography-sort-direction',
	deduplicationMode: 'boxsmix-artist-discography-dedup-mode',
	warnAboutDuplicates: 'boxsmix-artist-discography-show-dup-modal',
	autoHideNotification: 'boxsmix-auto-hide-discography-notification',
} as const

export const ARTIST_DISCOGRAPHY_MAP_KEY = 'boxsmix-artist-discography-map'
export const ARTIST_DISCOGRAPHY_SETTINGS_KEYS = Object.values(keys)

const defaults = {
	contextMenu: false,
	sortType: 'releaseDate',
	sortDirection: 'standard',
	deduplicationMode: 'default',
	warnAboutDuplicates: true,
	autoHideNotification: true,
}

export const DEFAULT_ARTIST_DISCOGRAPHY_STORAGE_VALUES = {
	[keys.contextMenu]: String(defaults.contextMenu),
	[keys.sortType]: defaults.sortType,
	[keys.sortDirection]: defaults.sortDirection,
	[keys.deduplicationMode]: defaults.deduplicationMode,
	[keys.warnAboutDuplicates]: String(defaults.warnAboutDuplicates),
	[keys.autoHideNotification]: String(defaults.autoHideNotification),
	[ARTIST_DISCOGRAPHY_MAP_KEY]: '{}',
}

export type DiscographyStorage = Pick<Storage, 'getItem' | 'setItem'>
export type DiscographyPreferences = typeof defaults

export function createDiscographySettings(storage: DiscographyStorage) {
	const preferences = { ...defaults }

	function load() {
		preferences.contextMenu = storage.getItem(keys.contextMenu) === 'true'
		preferences.sortType =
			firstNonempty(storage.getItem(keys.sortType)) ?? defaults.sortType
		preferences.sortDirection =
			firstNonempty(storage.getItem(keys.sortDirection)) ??
			defaults.sortDirection
		preferences.deduplicationMode =
			firstNonempty(storage.getItem(keys.deduplicationMode)) ??
			defaults.deduplicationMode
		const warning = storage.getItem(keys.warnAboutDuplicates)
		preferences.warnAboutDuplicates = warning === null || warning === 'true'
		preferences.autoHideNotification =
			storage.getItem(keys.autoHideNotification) !== 'false'
	}

	function save() {
		storage.setItem(keys.contextMenu, String(preferences.contextMenu))
		storage.setItem(keys.sortType, preferences.sortType)
		storage.setItem(keys.sortDirection, preferences.sortDirection)
		storage.setItem(keys.deduplicationMode, preferences.deduplicationMode)
		storage.setItem(
			keys.warnAboutDuplicates,
			String(preferences.warnAboutDuplicates)
		)
		storage.setItem(
			keys.autoHideNotification,
			String(preferences.autoHideNotification)
		)
	}

	return { preferences, load, save }
}
