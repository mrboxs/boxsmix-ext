import {
	ARTIST_DISCOGRAPHY_MAP_KEY,
	ARTIST_DISCOGRAPHY_SETTINGS_KEYS,
	DEFAULT_ARTIST_DISCOGRAPHY_STORAGE_VALUES,
} from '../artist-discography/settings.ts'
import { STORAGE_KEY_CHAT_PANEL_VISIBLE } from '../chat/controller.ts'
import { STORAGE_KEY_CHAT_CUSTOM_NAME } from '../chat/identity.ts'
import {
	STORAGE_KEY_CF_KEY_MODE,
	STORAGE_KEY_CF_RELEASE_DATE_FORMAT,
	STORAGE_KEY_COLUMN_LAYOUT,
} from '../custom-filter/columns.ts'
import {
	STORAGE_KEY_ARTIST_KEYWORDS,
	STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE,
	STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE,
	STORAGE_KEY_FILTER_ALBUM,
	STORAGE_KEY_FILTER_ARTIST,
	STORAGE_KEY_FILTER_TITLE,
	STORAGE_KEY_MATCH_WHOLE_WORD,
	STORAGE_KEY_TITLE_ALBUM_KEYWORDS,
} from '../custom-filter/settings.ts'
import {
	DEDICATED_BACKUP_KEYS,
	DEDICATED_KEYS,
	DEFAULT_DEDICATED_STORAGE_VALUES,
} from '../dedicated-playlists/settings.ts'
import {
	DYNAMIC_PLAYLIST_PREFERENCE_KEYS,
	STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS,
	STORAGE_KEY_DYNAMIC_SCHEDULE,
	STORAGE_KEY_DYNAMIC_SORT_DIRECTION,
	STORAGE_KEY_DYNAMIC_SORT_TYPE,
	STORAGE_KEY_DYNAMIC_UPDATE_SOURCE,
	STORAGE_KEY_FILTER_PRESETS,
	STORAGE_KEY_HISTORY_MIGRATION,
} from '../dynamic-playlists/settings.ts'
import {
	EXTRA_COLUMNS_SETTINGS_KEYS,
	EXTRA_COLUMNS_WINDOW_POSITION_KEY,
	isDefaultExtraColumnsSetting,
} from '../extra-columns/settings.ts'
import {
	DEFAULT_GENRE_BLACKLIST_STORAGE_VALUES,
	GENRE_BLACKLIST_SETTINGS_KEYS,
} from '../genre-blacklist/settings.ts'
import {
	DEFAULT_GENRE_TAG_STORAGE_VALUES,
	GENRE_TAG_SETTINGS_KEYS,
	STORAGE_KEY_GENRE_WINDOW_POS,
} from '../genre-tags/settings.ts'
import {
	DEFAULT_LIKE_BUTTON_STORAGE_VALUES,
	LIKE_BUTTON_SETTINGS_KEYS,
} from '../like-button/settings.ts'
import {
	DEFAULT_NOW_PLAYING_STORAGE_VALUES,
	isDefaultNowPlayingConfig,
	NOW_PLAYING_CONFIG_KEY,
	NOW_PLAYING_SETTINGS_KEYS,
} from '../now-playing-data/settings.ts'
import { STORAGE_KEY_ANALYSIS_GENRE_SOURCES } from '../playlist-analysis/settings.ts'
import { DATE_ADDED_WARNING_KEYS } from '../playlist-actions/date-added.ts'
import {
	STORAGE_KEY_BACKUP_DUPLICATES_ON_REMOVE,
	STORAGE_KEY_BACKUP_UNAVAILABLE_ON_REMOVE,
} from '../playlist-audit/settings.ts'
import { STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES } from '../playlist-schedule.ts'
import {
	DEFAULT_GENRE_FILTER_SOURCES,
	DEFAULT_LIBRARY_STORAGE_VALUES,
	LIBRARY_PREFERENCES as preferences,
	STORAGE_KEY_ACTIVE_RANGE_FILTER,
	STORAGE_KEY_GENRE_FILTER_SORT,
	STORAGE_KEY_GENRE_FILTER_SOURCES,
	STORAGE_KEY_KEYWORD_GROUPS,
	STORAGE_KEY_LAST_VERSION,
	sortReverseKey,
} from './preferences.ts'

const BACKUP_CATEGORY_KEYS = {
	core: [
		...GENRE_TAG_SETTINGS_KEYS,
		STORAGE_KEY_CHAT_PANEL_VISIBLE,
		...ARTIST_DISCOGRAPHY_SETTINGS_KEYS,
		preferences.showShuffleContextMenu.key,
		STORAGE_KEY_GENRE_FILTER_SORT,
		STORAGE_KEY_GENRE_FILTER_SOURCES,
		preferences.matchAllGenres.key,
		preferences.groupSimilarGenres.key,
		preferences.filterNoiseGenres.key,
		preferences.addToQueueEnabled.key,
		preferences.createPlaylistAfterSort.key,
		preferences.sortCurrentPlaylistEnabled.key,
		preferences.createPlaylistPrivate.key,
		preferences.openPlaylistAfterSortEnabled.key,
		preferences.placePlaylistsInFolder.key,
		preferences.boxsmixFolderName.key,
		preferences.changeTitleOnCreate.key,
		preferences.changeDescriptionOnCreate.key,
		preferences.changeTitleOnModify.key,
		preferences.changeDescriptionOnModify.key,
		preferences.overwriteCustomDescription.key,
		preferences.colorSortMode.key,
		...DEDICATED_BACKUP_KEYS.core,
		...DYNAMIC_PLAYLIST_PREFERENCE_KEYS,
		STORAGE_KEY_DYNAMIC_SORT_DIRECTION,
		preferences.useEnergyWaveShuffle.key,
		preferences.energyWaveShuffleLimit.key,
		...NOW_PLAYING_SETTINGS_KEYS,
		...EXTRA_COLUMNS_SETTINGS_KEYS,
		preferences.releaseDateFormat.key,
		preferences.keyDisplayMode.key,
		...LIKE_BUTTON_SETTINGS_KEYS,
		STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE,
		STORAGE_KEY_ACTIVE_RANGE_FILTER,
		STORAGE_KEY_FILTER_TITLE,
		STORAGE_KEY_FILTER_ALBUM,
		STORAGE_KEY_FILTER_ARTIST,
		STORAGE_KEY_MATCH_WHOLE_WORD,
		STORAGE_KEY_COLUMN_LAYOUT,
		STORAGE_KEY_CF_RELEASE_DATE_FORMAT,
		STORAGE_KEY_CF_KEY_MODE,
		preferences.rangeExcludeUnlistened.key,
		preferences.localFilesHandling.key,
		preferences.preserveDateBehavior.key,
		STORAGE_KEY_BACKUP_UNAVAILABLE_ON_REMOVE,
		STORAGE_KEY_BACKUP_DUPLICATES_ON_REMOVE,
		...GENRE_BLACKLIST_SETTINGS_KEYS,
		STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE,
		...DATE_ADDED_WARNING_KEYS,
		'boxsmix-library-sort-albums',
		'boxsmix-library-sort-artists',
		'boxsmix-library-sort-folder',
		'boxsmix-library-sort-global',
		'boxsmix-vibe-append-name',
		'boxsmix-vibe-limit-count',
		'boxsmix-vibe-limit-enabled',
		'boxsmix-vibe-strictness',
		'boxsmix-timeline-chart-type',
		'boxsmix-artist-chart-type',
		'boxsmix-album-chart-type',
		'boxsmix-vibe-chart-type',
	],
	presets: [
		STORAGE_KEY_FILTER_PRESETS,
		STORAGE_KEY_KEYWORD_GROUPS,
		STORAGE_KEY_TITLE_ALBUM_KEYWORDS,
		STORAGE_KEY_ARTIST_KEYWORDS,
		...DEDICATED_BACKUP_KEYS.presets,
	],
	credentials: [STORAGE_KEY_CHAT_CUSTOM_NAME],
	jobs: [
		STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS,
		STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES,
		...DEDICATED_BACKUP_KEYS.jobs,
		ARTIST_DISCOGRAPHY_MAP_KEY,
	],
	history: [...DEDICATED_BACKUP_KEYS.history],
}

export const BACKUP_CATEGORIES = [
	'core',
	'presets',
	'credentials',
	'jobs',
	'history',
] as const
export type BackupCategory = (typeof BACKUP_CATEGORIES)[number]

const INTERNAL_RUNTIME_SETTINGS_KEYS = [
	STORAGE_KEY_GENRE_WINDOW_POS,
	EXTRA_COLUMNS_WINDOW_POSITION_KEY,
	DEDICATED_KEYS.counts,
	STORAGE_KEY_ANALYSIS_GENRE_SOURCES,
	STORAGE_KEY_LAST_VERSION,
	'boxsmix-hardware-limit',
	STORAGE_KEY_HISTORY_MIGRATION,
]

export function getBackupCategoryKeys(
	category: BackupCategory,
	sortOrder: Readonly<Record<string, boolean>>
) {
	return category === 'core'
		? [
				...BACKUP_CATEGORY_KEYS.core,
				...Object.keys(sortOrder).map(sortReverseKey),
			]
		: BACKUP_CATEGORY_KEYS[category]
}

export function getValidRuntimeSettingsKeysSet(
	sortOrder: Readonly<Record<string, boolean>>
) {
	return new Set([
		...BACKUP_CATEGORIES.flatMap((category) =>
			getBackupCategoryKeys(category, sortOrder)
		),
		...INTERNAL_RUNTIME_SETTINGS_KEYS,
	])
}

const defaults: Readonly<Record<string, string>> = {
	...DEFAULT_LIBRARY_STORAGE_VALUES,
	...DEFAULT_GENRE_TAG_STORAGE_VALUES,
	...DEFAULT_ARTIST_DISCOGRAPHY_STORAGE_VALUES,
	[STORAGE_KEY_CHAT_PANEL_VISIBLE]: 'false',
	[STORAGE_KEY_GENRE_FILTER_SORT]: 'default',
	...DEFAULT_DEDICATED_STORAGE_VALUES,
	[STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS]: '[]',
	[STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES]: '[]',
	[STORAGE_KEY_DYNAMIC_SORT_TYPE]: 'playCount',
	[STORAGE_KEY_DYNAMIC_SCHEDULE]: '86400000',
	[STORAGE_KEY_DYNAMIC_UPDATE_SOURCE]: 'true',
	...DEFAULT_NOW_PLAYING_STORAGE_VALUES,
	...DEFAULT_LIKE_BUTTON_STORAGE_VALUES,
	[STORAGE_KEY_FILTER_PRESETS]: '{}',
	[STORAGE_KEY_KEYWORD_GROUPS]: '{}',
	[STORAGE_KEY_TITLE_ALBUM_KEYWORDS]: '[]',
	[STORAGE_KEY_ARTIST_KEYWORDS]: '[]',
	[STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE]: '100',
	[STORAGE_KEY_ACTIVE_RANGE_FILTER]: 'releaseDate',
	[STORAGE_KEY_FILTER_TITLE]: 'true',
	[STORAGE_KEY_FILTER_ALBUM]: 'true',
	[STORAGE_KEY_FILTER_ARTIST]: 'true',
	[STORAGE_KEY_MATCH_WHOLE_WORD]: 'false',
	[STORAGE_KEY_GENRE_FILTER_SOURCES]: JSON.stringify(
		DEFAULT_GENRE_FILTER_SOURCES
	),
	[STORAGE_KEY_BACKUP_UNAVAILABLE_ON_REMOVE]: 'false',
	[STORAGE_KEY_BACKUP_DUPLICATES_ON_REMOVE]: 'false',
	...DEFAULT_GENRE_BLACKLIST_STORAGE_VALUES,
}

export function isDefaultBackupValue(key: string, value: string) {
	if (key === NOW_PLAYING_CONFIG_KEY) return isDefaultNowPlayingConfig(value)
	const isDefaultColumnSetting = isDefaultExtraColumnsSetting(key, value)
	if (isDefaultColumnSetting !== undefined) return isDefaultColumnSetting
	if (key.startsWith('boxsmix-') && key.endsWith('-reverse')) {
		return value === 'false'
	}
	return value === defaults[key]
}
