export const STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE = 'boxsmix-page-size'
export const STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE = 'boxsmix-compact-mode'
export const STORAGE_KEY_FILTER_TITLE = 'boxsmix-filter-title'
export const STORAGE_KEY_FILTER_ALBUM = 'boxsmix-filter-album'
export const STORAGE_KEY_FILTER_ARTIST = 'boxsmix-filter-artist'
export const STORAGE_KEY_MATCH_WHOLE_WORD = 'boxsmix-match-whole-word'
export const STORAGE_KEY_TITLE_ALBUM_KEYWORDS = 'boxsmix-title-album-keywords'
export const STORAGE_KEY_ARTIST_KEYWORDS = 'boxsmix-artist-keywords'

export type FilterStorage = Pick<Storage, 'getItem' | 'setItem'>

export function loadKeywords(storage: FilterStorage) {
	const titleAlbum = storage.getItem(STORAGE_KEY_TITLE_ALBUM_KEYWORDS)
	const artist = storage.getItem(STORAGE_KEY_ARTIST_KEYWORDS)
	return {
		titleAlbumKeywords: new Set<string>(
			titleAlbum ? (JSON.parse(titleAlbum) as Array<string>) : []
		),
		artistKeywords: new Set<string>(
			artist ? (JSON.parse(artist) as Array<string>) : []
		),
	}
}

export function saveKeywords(
	storage: FilterStorage,
	titleAlbumKeywords: ReadonlySet<string>,
	artistKeywords: ReadonlySet<string>
) {
	storage.setItem(
		STORAGE_KEY_TITLE_ALBUM_KEYWORDS,
		JSON.stringify([...titleAlbumKeywords])
	)
	storage.setItem(
		STORAGE_KEY_ARTIST_KEYWORDS,
		JSON.stringify([...artistKeywords])
	)
}
