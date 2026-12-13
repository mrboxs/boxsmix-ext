import type { DisplayTrack } from '../track-details.ts'

type Album = Pick<
	NonNullable<DisplayTrack['album']>,
	'id' | 'name' | 'album_type'
>

export type DeduplicationTrack = Pick<
	DisplayTrack,
	| 'uri'
	| 'name'
	| 'songTitle'
	| 'allArtists'
	| 'artistName'
	| 'albumName'
	| 'albumType'
	| 'album_type'
	| 'releaseDate'
	| 'popularity'
	| 'durationMilis'
	| 'explicit'
	| 'isrc'
	| 'isPlayable'
	| 'is_playable'
> & {
	album?: Album | null
	track?:
		| (Pick<
				NonNullable<DisplayTrack['track']>,
				| 'name'
				| 'duration_ms'
				| 'explicit'
				| 'external_ids'
				| 'isPlayable'
				| 'is_playable'
		  > & { album?: Album | null })
		| null
	albumId?: string | null
	trueAlbumId?: string | null
	trueAlbumName?: string
	durationMs?: number | null
	playCount?: DisplayTrack['playCount'] | null
	trueReleaseDate?: DisplayTrack['releaseDate']
	_isAppearsOn?: boolean
	_instanceId?: string
	_isExclusion?: boolean
	_keptTrack?: DeduplicationTrack | null
	_originalAlbumName?: string
	_originalReleaseDate?: DisplayTrack['releaseDate']
	_unifiedAlbumName?: string
	_unifiedReleaseDate?: DisplayTrack['releaseDate']
}
