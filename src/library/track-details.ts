import type { SortTrack } from './models.ts'
import { firstNonempty } from './track-format.ts'

type Artist = { id?: string | null; uri?: string | null; name?: string }
type Album = {
	id?: string | null
	uri?: string | null
	name?: string
	album_type?: string
	release_date?: string | number | null
	images?: Array<{ url?: string | null }>
}
type Playability = {
	isPlayable?: boolean
	is_playable?: boolean
	playability?: { playable?: boolean } | null
}
export type TrackIsrcMetadata = { external_ids?: { isrc?: string | null } }

export type DisplayTrack = Omit<
	SortTrack,
	'track' | 'playcount' | 'artistUris'
> &
	Playability &
	TrackIsrcMetadata & {
		albumUri?: string | null
		album?: Album
		artists?: Array<Artist>
		artistUris?: Array<string | null | undefined>
		durationMilis?: number
		isrc?: string | null
		playcount?: number | string | null
		track?: Playability &
			TrackIsrcMetadata & {
				album?: Album
				artists?: Array<Artist>
				name?: string
				duration_ms?: number
				explicit?: boolean
			}
	}

export function hasUnavailablePlayback(
	track: Playability & { track?: Playability | null }
) {
	return (
		track.isPlayable === false ||
		track.is_playable === false ||
		track.playability?.playable === false ||
		track.track?.isPlayable === false ||
		track.track?.is_playable === false ||
		track.track?.playability?.playable === false
	)
}

export type TrackDisplayOptions = {
	fallbackCover: string
	getCachedSpotifyImage: (uri: string) => string | null | undefined
	formatDuration: (ms: number) => string
}

export function getTrackTitle(track: DisplayTrack) {
	return firstNonempty(track.songTitle, track.name) ?? ''
}

export function getTrackDurationMs(track: DisplayTrack) {
	return (
		firstNonempty(
			track.durationMs,
			track.durationMilis,
			track.track?.duration_ms
		) ?? 0
	)
}

export function getTrackDisplayInfo(
	track: DisplayTrack,
	{ fallbackCover, getCachedSpotifyImage, formatDuration }: TrackDisplayOptions
) {
	const title = getTrackTitle(track) || 'Unknown Title'
	const artist =
		firstNonempty(track.allArtists, track.artistName) ??
		firstNonempty(track.artists?.map((a) => a.name).join(', ')) ??
		'Unknown Artist'
	const album =
		firstNonempty(
			track.albumName,
			track.album?.name,
			track.track?.album?.name
		) ?? 'Unknown Album'
	const uri = track.uri || ''
	const isLocal = uri.startsWith('spotify:local:')
	const trackLink = uri.startsWith('spotify:track:')
		? uri.replace('spotify:track:', 'https://open.spotify.com/track/')
		: ''
	const albumUri = track.track?.album?.uri
	const rawAlbumId = firstNonempty(
		track.albumId,
		track.album?.id,
		track.track?.album?.id,
		track.albumUri?.startsWith('spotify:album:')
			? track.albumUri.split(':')[2]
			: albumUri?.startsWith('spotify:album:')
				? albumUri.split(':')[2]
				: undefined
	)
	const cleanAlbumId = rawAlbumId
		? String(rawAlbumId).replace(/^spotify:album:/, '')
		: ''
	const albumLink =
		!isLocal && cleanAlbumId && !cleanAlbumId.startsWith('spotify:')
			? `https://open.spotify.com/album/${cleanAlbumId}`
			: ''
	const durationMs = getTrackDurationMs(track)
	const images = track.track?.album?.images ?? track.album?.images ?? []
	const coverUrl = isLocal
		? fallbackCover
		: images.length > 0
			? (firstNonempty(images.at(-1)?.url) ?? images[0]?.url)
			: (firstNonempty(getCachedSpotifyImage(uri)) ?? fallbackCover)

	return {
		title,
		artist,
		album,
		uri,
		isLocal,
		trackLink,
		albumLink,
		durationMs,
		duration: formatDuration(durationMs),
		coverUrl,
		needsCoverLoad: !isLocal && coverUrl === fallbackCover,
		isrc:
			firstNonempty(
				track.isrc,
				track.track?.external_ids?.isrc,
				track.external_ids?.isrc
			) ?? null,
		isExplicit: Boolean(track.explicit) || Boolean(track.track?.explicit),
		rawPlays: track.playCount ?? track.playcount ?? null,
		isUnavailable: !isLocal && hasUnavailablePlayback(track),
	}
}
