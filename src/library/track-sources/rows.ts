import type { PlaylistItem } from '../../spotify/playlist-contents.ts'
import { isTrackUri } from '../../spotify/track-metadata.ts'
import type { TrackCacheData } from '../metadata/track-utils.ts'
import type { TrackPosition } from '../models.ts'

type SourceArtist = NonNullable<TrackCacheData['artists']>[number]

export type TrackSourceRow = {
	uri?: string | null
	uid?: string | null
	name?: string | null
	artists?: Array<SourceArtist | null> | null
	album?: {
		uri?: string | null
		id?: string | null
		name?: string | null
		trackNumber?: TrackPosition | null
		discNumber?: TrackPosition | null
		release_date?: TrackCacheData['releaseDate']
	} | null
	duration?: PlaylistItem['duration'] | null
	duration_ms?: number | null
	durationMs?: number | null
	addedAt?: string | null
	release?: { isoString?: string | null } | null
	releaseDate?: TrackCacheData['releaseDate']
	trackNumber?: TrackPosition | null
	discNumber?: TrackPosition | null
	isExplicit?: boolean | null
	explicit?: boolean | null
	isPlayable?: boolean | null
	playable?: boolean | null
	playability?: { playable?: boolean | null } | null
}

export type TrackSourceRows = ReadonlyArray<TrackSourceRow | null>
export type SourceContents =
	| { items?: TrackSourceRows | null }
	| null
	| undefined
export type SourceNotify = (message: string, isError: boolean) => void

export function hasSourceUri(
	row: TrackSourceRow | null
): row is TrackSourceRow & { uri: string } {
	const uri = row?.uri
	if (typeof uri !== 'string' || uri.trim() !== uri) return false
	if (uri.startsWith('spotify:local:')) {
		return uri.length > 'spotify:local:'.length
	}
	return uri.startsWith('spotify:track:') && isTrackUri(uri)
}

export function sourceDurationMs(duration: TrackSourceRow['duration']) {
	return typeof duration === 'number' ? undefined : duration?.milliseconds
}

export function sourceArtists(row: TrackSourceRow) {
	return row.artists?.filter((artist) => artist !== null) ?? []
}
