import {
	STORAGE_KEY_CF_KEY_MODE,
	STORAGE_KEY_CF_RELEASE_DATE_FORMAT,
} from '../custom-filter/columns.ts'
import { STORAGE_KEY_PRESERVE_DATE_ADDED } from '../playlist-actions/date-added.ts'
import type { SettingsStorage } from './storage.ts'

type Preference = {
	key: string
	fallback: boolean | string
	enabledUnlessFalse?: true
}

export const LIBRARY_PREFERENCES = {
	releaseDateFormat: {
		key: 'boxsmix-release-date-format',
		fallback: 'YYYY-MM-DD',
	},
	matchAllGenres: { key: 'boxsmix-match-all-genres', fallback: false },
	groupSimilarGenres: {
		key: 'boxsmix-group-similar-genres',
		fallback: true,
		enabledUnlessFalse: true,
	},
	filterNoiseGenres: {
		key: 'boxsmix-filter-noise-genres',
		fallback: true,
		enabledUnlessFalse: true,
	},
	addToQueueEnabled: { key: 'boxsmix-add-to-queue', fallback: false },
	createPlaylistAfterSort: {
		key: 'boxsmix-create-playlist',
		fallback: true,
		enabledUnlessFalse: true,
	},
	sortCurrentPlaylistEnabled: {
		key: 'boxsmix-sort-current-playlist',
		fallback: false,
	},
	createPlaylistPrivate: {
		key: 'boxsmix-create-playlist-private',
		fallback: true,
	},
	openPlaylistAfterSortEnabled: {
		key: 'boxsmix-open-playlist-after-sort-v2',
		fallback: false,
	},
	keyDisplayMode: { key: 'boxsmix-key-display-mode', fallback: 'standard' },
	colorSortMode: { key: 'boxsmix-color-sort-mode', fallback: 'perceptual' },
	placePlaylistsInFolder: {
		key: 'boxsmix-place-playlists-in-folder',
		fallback: false,
	},
	boxsmixFolderName: {
		key: 'boxsmix-folder-name',
		fallback: 'BoxsMix Library',
	},
	changeTitleOnCreate: {
		key: 'boxsmix-change-title-on-create',
		fallback: false,
	},
	changeDescriptionOnCreate: {
		key: 'boxsmix-change-description-on-create',
		fallback: true,
	},
	changeTitleOnModify: {
		key: 'boxsmix-change-title-on-modify',
		fallback: false,
	},
	changeDescriptionOnModify: {
		key: 'boxsmix-change-description-on-modify',
		fallback: true,
	},
	overwriteCustomDescription: {
		key: 'boxsmix-overwrite-custom-description',
		fallback: true,
	},
	useEnergyWaveShuffle: {
		key: 'boxsmix-use-energy-wave-shuffle',
		fallback: false,
	},
	energyWaveShuffleLimit: {
		key: 'boxsmix-energy-wave-shuffle-size',
		fallback: 'all',
	},
	showShuffleContextMenu: {
		key: 'boxsmix-show-shuffle-context-menu',
		fallback: true,
	},
	rangeExcludeUnlistened: {
		key: 'boxsmix-range-exclude-unlistened',
		fallback: false,
	},
	localFilesHandling: {
		key: 'boxsmix-local-files-handling',
		fallback: 'convert_keep',
	},
	preserveDateBehavior: {
		key: STORAGE_KEY_PRESERVE_DATE_ADDED,
		fallback: 'ask',
	},
} as const satisfies Record<string, Preference>

type PreferenceDefinitions = typeof LIBRARY_PREFERENCES
type PreferenceName = keyof PreferenceDefinitions
export type LibraryPreferences = {
	[K in PreferenceName]: PreferenceDefinitions[K]['fallback'] extends boolean
		? boolean
		: string
}

const preferenceEntries = Object.entries(LIBRARY_PREFERENCES) as Array<
	[PreferenceName, Preference]
>

const defaultColumnFormats = { releaseDate: 'YYYY-MM-DD', key: 'standard' }

export const DEFAULT_LIBRARY_STORAGE_VALUES = Object.fromEntries<string>([
	...preferenceEntries.map(
		([, { key, fallback }]) => [key, String(fallback)] as const
	),
	[STORAGE_KEY_CF_RELEASE_DATE_FORMAT, defaultColumnFormats.releaseDate],
	[STORAGE_KEY_CF_KEY_MODE, defaultColumnFormats.key],
])

export const STORAGE_KEY_GENRE_FILTER_SORT = 'boxsmix-genre-filter-sort'
export const STORAGE_KEY_GENRE_FILTER_SOURCES = 'boxsmix-genre-filter-sources'
export const STORAGE_KEY_KEYWORD_GROUPS = 'boxsmix-keyword-groups'
export const STORAGE_KEY_ACTIVE_RANGE_FILTER = 'boxsmix-active-range-filter'
export const STORAGE_KEY_LAST_VERSION = 'boxsmix-last-version'

export const DEFAULT_GENRE_FILTER_SOURCES = {
	spotify_track: true,
	spotify_artist: true,
	deezer: false,
	everynoise_artist: true,
}

export const sortReverseKey = (sortType: string) =>
	`boxsmix-${sortType}-reverse`

const defaultSortOrder = {
	tasteMatch: false,
	playCount: false,
	popularity: false,
	artistMonthlyListeners: false,
	releaseDate: false,
	trueReleaseDate: false,
	artistReleaseDate: false,
	averageColor: false,
	energyWave: false,
	tempo: false,
	energy: false,
	danceability: false,
	valence: false,
	acousticness: false,
	instrumentalness: false,
	key: false,
	filterLiked: false,
	sortByLiked: false,
	filterSingles: false,
	filterAlbums: false,
	filterAlbumsCompilations: false,
	filterAlbumsEPsCompilations: false,
	filterAlbumsEPsSingles: false,
	filterAlbumsEPs: false,
}

function readText(value: string | null, fallback: string) {
	return value === '' || value === null ? fallback : value
}

function readPreferences(storage?: Pick<SettingsStorage, 'getItem'>) {
	return Object.fromEntries(
		preferenceEntries.map(([name, { key, fallback, enabledUnlessFalse }]) => {
			const value = storage?.getItem(key) ?? null
			if (typeof fallback === 'string') return [name, readText(value, fallback)]
			return [
				name,
				enabledUnlessFalse
					? value !== 'false'
					: value === null
						? fallback
						: value === 'true',
			]
		})
	) as LibraryPreferences
}

export function createLibraryPreferences() {
	const values = readPreferences()
	const columnFormats = { ...defaultColumnFormats }
	const sortOrder: Record<string, boolean> = { ...defaultSortOrder }

	function load(storage: Pick<SettingsStorage, 'getItem'>) {
		Object.assign(values, readPreferences(storage))
		columnFormats.releaseDate = readText(
			storage.getItem(STORAGE_KEY_CF_RELEASE_DATE_FORMAT),
			defaultColumnFormats.releaseDate
		)
		columnFormats.key = readText(
			storage.getItem(STORAGE_KEY_CF_KEY_MODE),
			defaultColumnFormats.key
		)
		for (const sortType of Object.keys(sortOrder)) {
			sortOrder[sortType] = storage.getItem(sortReverseKey(sortType)) === 'true'
		}
	}

	function save(storage: Pick<SettingsStorage, 'setItem'>) {
		for (const [name, { key }] of preferenceEntries) {
			storage.setItem(key, values[name])
		}
		storage.setItem(
			STORAGE_KEY_CF_RELEASE_DATE_FORMAT,
			columnFormats.releaseDate
		)
		storage.setItem(STORAGE_KEY_CF_KEY_MODE, columnFormats.key)
		for (const [sortType, reversed] of Object.entries(sortOrder)) {
			storage.setItem(sortReverseKey(sortType), reversed)
		}
	}

	return { values, columnFormats, sortOrder, load, save }
}
