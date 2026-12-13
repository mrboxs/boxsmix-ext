import type { SortTrack } from '../models.ts'
import { firstNonempty } from '../track-format.ts'

export { spotifyImageUrl } from '../../spotify/image-url.ts'
export { firstNonempty } from '../track-format.ts'

type Artist = { id?: string | null; uri?: string | null; name?: string }
type Album = {
	id?: string | null
	name?: string
	images?: Array<{ url?: string | null }>
}

export type AnalysisTrack = Omit<
	SortTrack,
	'track' | 'trackId' | 'uri' | 'artistUris'
> & {
	uri?: string | null
	id?: string
	trackId?: string | null
	trueAlbumName?: string
	durationMilis?: number
	artists?: Array<Artist>
	artistUris?: Array<string | null | undefined>
	album?: Album
	metadata?: { image_url?: string }
	track?: {
		id?: string
		artists?: Array<Artist>
		album?: Album
		duration_ms?: number
		explicit?: boolean
	}
}

export type AnalysisAudioFeatures = Partial<
	Record<
		| 'energy'
		| 'valence'
		| 'danceability'
		| 'acousticness'
		| 'speechiness'
		| 'instrumentalness'
		| 'tempo'
		| 'liveness'
		| 'key_raw'
		| 'mode',
		number | null
	>
> & { camelot?: string | null }

export type AnalysisAudioStats = Partial<Record<string, AnalysisAudioFeatures>>
export type AnalysisContext = 'playlist' | 'artist' | 'album'
export type AnalysisSource = {
	name: string
	ownerName: string
	coverImage: string | null
	id?: string | null
}

export type AnalysisProgress = (label: string) => void
export type EscapeHtml = (
	value: string | null | undefined,
	fallback?: string
) => string

export function analysisTrackId(track: AnalysisTrack) {
	return firstNonempty(track.trackId, track.uri?.split(':')[2]) ?? null
}
