import type { GenreTagsDependencies } from './dependencies.ts'
import type { GenreCatalog } from './types.ts'

export function genreSearchPath(name: string) {
	return `/search/${encodeURIComponent(name)}/playlists`
}

export function createGenrePlaylistLookup({
	data,
	getPlaylistPath,
}: Pick<GenreTagsDependencies, 'data' | 'getPlaylistPath'>) {
	const catalogs = new WeakMap<GenreCatalog, Map<string, string>>()
	return (name: string, catalog: GenreCatalog | undefined) => {
		if (!catalog) return undefined
		let paths = catalogs.get(catalog)
		if (!paths) {
			paths = new Map()
			for (const entry of catalog) {
				const normalized = data.normalizeGenre(entry.genre)
				if (!paths.has(normalized)) paths.set(normalized, entry.uri)
			}
			catalogs.set(catalog, paths)
		}
		const uri = paths.get(data.normalizeGenre(name))
		if (!uri) return undefined
		let path: string | undefined
		try {
			path = getPlaylistPath(uri)
		} catch {
			// Older Spotify URI parsers can reject catalogue entries.
		}
		return { uri, path, fallbackPath: `/playlist/${uri.split(':').pop()}` }
	}
}

export type FindGenrePlaylist = ReturnType<typeof createGenrePlaylistLookup>
