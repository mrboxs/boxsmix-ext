import type { SortTrack } from '../models.ts'
import type { AudioStats, GenreTag } from '../dynamic-playlists/types.ts'

type Artist = { id?: string | null; name?: string; uri?: string | null }

export type AlbumColor = {
	isMonochrome: boolean
	dominantHsl: { h: number; s: number; l: number }
}

export type ActionTrack = Omit<
	SortTrack,
	'track' | 'releaseDate' | 'artistUris'
> &
	AudioStats & {
		artistUris?: Array<string | null | undefined>
		albumUri?: string
		album?: { uri?: string; name?: string }
		artists?: Array<Artist>
		durationMilis?: number
		releaseDate?: string | number | null
		trueAlbumName?: string
		track?: {
			id?: string
			name?: string
			duration_ms?: number
			external_ids?: { isrc?: string | null }
			album?: { id?: string | null; name?: string; album_type?: string }
			artists?: Array<Artist & { name: string }>
			explicit?: boolean
			trackNumber?: number
			discNumber?: number
		}
		features?: AudioStats | null
		genres?: ReadonlyArray<GenreTag>
		averageColor?: AlbumColor | null
		_isAppearsOn?: boolean
		_isUnmatchedLocal?: boolean
		_artistListenerProfile?: ReadonlyArray<unknown>
		_keptTrack?: ActionTrack
		_isExclusion?: boolean
	}

export type PlaylistTarget = { uri: string; id: string }
export type PlaylistRow = Pick<ActionTrack, 'uri' | 'uid'>
export type SetProgress = (message: string) => void
export type Notify = (
	message: string,
	type?: boolean | 'warning' | 'sticky',
	duration?: number
) => { remove: () => void }

export function errorMessage(error: unknown) {
	return error instanceof Error ? error.message : String(error)
}
