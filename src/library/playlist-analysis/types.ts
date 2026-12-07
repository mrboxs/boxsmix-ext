import type { SortTrack } from '../models.ts'

type Artist = { id?: string; uri?: string; name: string }
type Album = { id?: string; name?: string; images?: Array<{ url: string }> }

export type AnalysisTrack = Omit<
	SortTrack,
	'releaseDate' | 'track' | 'trackId' | 'uri'
> & {
	uri?: string | null
	id?: string
	trackId?: string | null
	releaseDate?: string | number | null
	trueAlbumName?: string
	durationMilis?: number
	artists?: Array<Artist>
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

export function firstNonempty(...values: Array<string | null | undefined>) {
	return values.find((value) => Boolean(value))
}

export function spotifyImageUrl(url: string) {
	return url.startsWith('spotify:image:')
		? 'https://i.scdn.co/image/' + url.split(':')[2]
		: url
}
