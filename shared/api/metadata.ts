export type ArtistGenreRows = Record<
	string,
	{ genres?: unknown; spotify_genres?: unknown }
>

export type MetadataRows = Record<string, unknown>

export type MetadataSyncResponse = {
	artists: ArtistGenreRows
	tracks_by_isrc: MetadataRows
	tracks_by_id: MetadataRows
}
