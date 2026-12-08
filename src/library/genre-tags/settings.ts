import { firstNonempty } from '../track-format.ts'

type GenreTagsStorage = Pick<Storage, 'getItem' | 'setItem'>

export const defaultGenreTagsSettings = {
	showGenreTags: false,
	showGenreTagsNowPlaying: true,
	showGenreTagsArtistPage: true,
	showGenresContextMenu: false,
	genreSourcesNpSpotify: true,
	genreSourcesNpSpotifyTrack: true,
	genreSourcesNpDeezer: true,
	genreSourcesNpEveryNoise: true,
	genreSourcesApSpotify: true,
	genreSourcesApEveryNoise: true,
	useGenrePlaylistDatabase: true,
	autoUpdateGenreModal: false,
	genreSeparator: ',',
}

export type GenreTagsSettings = typeof defaultGenreTagsSettings

const settingKeys = {
	showGenreTags: 'boxsmix-show-genre-tags',
	showGenreTagsNowPlaying: 'boxsmix-show-genre-tags-np',
	showGenreTagsArtistPage: 'boxsmix-show-genre-tags-ap',
	showGenresContextMenu: 'boxsmix-show-genres-context-menu',
	genreSourcesNpSpotify: 'boxsmix-genre-sources-np-spotify',
	genreSourcesNpSpotifyTrack: 'boxsmix-genre-sources-np-spotify-track',
	genreSourcesNpDeezer: 'boxsmix-genre-sources-np-deezer',
	genreSourcesNpEveryNoise: 'boxsmix-genre-sources-np-everynoise',
	genreSourcesApSpotify: 'boxsmix-genre-sources-ap-spotify',
	genreSourcesApEveryNoise: 'boxsmix-genre-sources-ap-everynoise',
	useGenrePlaylistDatabase: 'boxsmix-use-genre-playlist-database',
	autoUpdateGenreModal: 'boxsmix-auto-update-genre-modal',
	genreSeparator: 'boxsmix-genre-separator',
} satisfies Record<keyof GenreTagsSettings, string>

const settingNames = Object.keys(settingKeys) as Array<keyof GenreTagsSettings>
export const GENRE_TAG_SETTINGS_KEYS = Object.values(settingKeys)
export const DEFAULT_GENRE_TAG_STORAGE_VALUES = Object.fromEntries(
	settingNames.map((name) => [
		settingKeys[name],
		String(defaultGenreTagsSettings[name]),
	])
)
export const STORAGE_KEY_GENRE_WINDOW_POS = 'boxsmix-genre-window-pos'

export function loadGenreTagsSettings(storage: GenreTagsStorage) {
	const settings = { ...defaultGenreTagsSettings }
	for (const name of settingNames) {
		const value = storage.getItem(settingKeys[name])
		if (name === 'genreSeparator') settings[name] = firstNonempty(value) ?? ','
		else settings[name] = settings[name] ? value !== 'false' : value === 'true'
	}
	return settings
}

export function saveGenreTagsSettings(
	storage: GenreTagsStorage,
	settings: GenreTagsSettings
) {
	for (const name of settingNames) {
		storage.setItem(settingKeys[name], String(settings[name]))
	}
}
