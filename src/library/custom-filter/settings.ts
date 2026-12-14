export const STORAGE_KEY_CUSTOM_FILTER_PAGE_SIZE = 'boxsmix-page-size'
export const STORAGE_KEY_CUSTOM_FILTER_COMPACT_MODE = 'boxsmix-compact-mode'
export const STORAGE_KEY_FILTER_TITLE = 'boxsmix-filter-title'
export const STORAGE_KEY_FILTER_ALBUM = 'boxsmix-filter-album'
export const STORAGE_KEY_FILTER_ARTIST = 'boxsmix-filter-artist'
export const STORAGE_KEY_MATCH_WHOLE_WORD = 'boxsmix-match-whole-word'
export const STORAGE_KEY_TITLE_ALBUM_KEYWORDS = 'boxsmix-title-album-keywords'
export const STORAGE_KEY_ARTIST_KEYWORDS = 'boxsmix-artist-keywords'

export type FilterStorage = Pick<Storage, 'getItem' | 'setItem'>

function readKeywords(raw: string | null): Set<string> {
	if (!raw) return new Set()
	try {
		const saved: unknown = JSON.parse(raw)
		if (Array.isArray(saved)) {
			return new Set(
				saved.filter(
					(value: unknown): value is string => typeof value === 'string'
				)
			)
		}
	} catch {
		return new Set()
	}
	return new Set()
}

export function loadKeywords(storage: FilterStorage) {
	return {
		titleAlbumKeywords: readKeywords(
			storage.getItem(STORAGE_KEY_TITLE_ALBUM_KEYWORDS)
		),
		artistKeywords: readKeywords(storage.getItem(STORAGE_KEY_ARTIST_KEYWORDS)),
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
