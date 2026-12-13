export type DisplayGenre = { name: string; sources: Set<string> }
export type GenreMap = Map<string, DisplayGenre>

type Artist = { id?: string | null; uri?: string | null; name?: string | null }
type Cover = { url?: string | null }
type Album = {
	id?: string | null
	name?: string | null
	uri?: string | null
	images?: ReadonlyArray<Cover> | null
}

export type GenreTrack = {
	uri: string
	name?: string | null
	songTitle?: string
	artistName?: string
	artists?: ReadonlyArray<Artist>
	album?: Album
	albumName?: string
	albumUri?: string | null
	track?: { album?: Album }
	metadata?: {
		artist_uri?: string
		artist_name?: string
		title?: string
		image_url?: string
		isrc?: string
	}
	external_ids?: { isrc?: string | null }
}

export type GenreDetails = {
	uri: string
	name: string
	artistName: string
	coverUrl: string
	track?: GenreTrack
}

export type GenreCatalog = ReadonlyArray<{ genre: string; uri: string }>

export type CollectionGenreRow = {
	spotify_track_genres?: ReadonlyArray<string> | null
	spotify_artist_genres?: ReadonlyArray<string> | null
	everynoise_artist_genres?: ReadonlyArray<string> | null
}

export type CollectionGenre = {
	name: string
	count: number
	pctDisplay: string
	barWidth: string
	sources: Array<string>
	rank: number
}

export type SharedTrackGenreRow = {
	spotify_artist_genres?: unknown
	deezer_genres?: Array<string> | null
}

export type SharedTrackGenreRead = ReadonlyMap<string, SharedTrackGenreRow> & {
	_queriedKeys?: ReadonlySet<string>
}
