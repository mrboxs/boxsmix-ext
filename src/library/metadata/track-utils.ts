import type { ColumnDate } from '../extra-columns/dependencies.ts'
import type { TrackPosition } from '../models.ts'
import { hasUnavailablePlayback } from '../track-details.ts'
import type { DisplayTrack } from '../track-details.ts'
import { firstNonempty } from '../track-format.ts'

type TrackArtist = {
	id?: string | null
	name?: string | null
	uri?: string | null
}
type TrackAlbum = {
	id?: string | null
	uri?: string | null
	name?: string | null
	label?: string | null
	album_type?: string | null
	release_date?: ColumnDate
	release_date_precision?: string | null
	images?: Array<{
		url?: string | null
		width?: number
		height?: number
	}> | null
}
type ExternalIds = Record<string, unknown> & { isrc?: string | null }
export type TrackCacheData = {
	id?: string | null
	uri?: string | null
	name?: string | null
	album?: TrackAlbum | null
	artists?: Array<TrackArtist> | null
	albumType?: string | null
	hasExplicitAlbumType?: boolean | null
	releaseDate?: ColumnDate
	datePrecision?: string | null
	duration_ms?: number | null
	popularity?: number | null
	trackNumber?: TrackPosition | null
	track_number?: TrackPosition | null
	discNumber?: TrackPosition | null
	disc_number?: TrackPosition | null
	explicit?: boolean | null
	external_ids?: ExternalIds | null
}

export function getTrackArtists(track: TrackCacheData) {
	if (track.artists) return track.artists
	return []
}

export function getTrackExternalIds(track: TrackCacheData): ExternalIds {
	if (track.external_ids) return track.external_ids
	return {}
}

function formatTrackCacheData(trackData: TrackCacheData, albumType: string) {
	const { album } = trackData
	return {
		name: trackData.name,
		album: {
			name: album?.name,
			id: album?.id,
			uri:
				(album?.uri ?? '') || (album?.id ? `spotify:album:${album.id}` : null),
			release_date: album?.release_date ?? trackData.releaseDate ?? null,
			release_date_precision:
				firstNonempty(album?.release_date_precision, trackData.datePrecision) ??
				null,
			album_type: albumType,
			...(album?.label ? { label: album.label } : {}),
			...(Array.isArray(album?.images) ? { images: album.images } : {}),
		},
		artists: getTrackArtists(trackData).map((artist) => ({
			id: artist.id,
			name: artist.name,
			uri:
				(artist.uri ?? '') ||
				(artist.id ? `spotify:artist:${artist.id}` : null),
		})),
		duration_ms: trackData.duration_ms,
		popularity: trackData.popularity,
		trackNumber:
			firstNonempty(trackData.trackNumber, trackData.track_number) ?? 0,
		discNumber: firstNonempty(trackData.discNumber, trackData.disc_number) ?? 1,
		explicit: trackData.explicit,
		external_ids: getTrackExternalIds(trackData),
		id: trackData.id,
		uri: (trackData.uri ?? '') || `spotify:track:${trackData.id}`,
		albumType,
	}
}

export function mergeTrackCacheData(
	existing: TrackCacheData | null | undefined,
	incomingRaw: TrackCacheData,
	preferIncomingAlbumType = true
) {
	const albumType = firstNonempty(
		incomingRaw.album?.album_type,
		incomingRaw.albumType
	)
	const incoming = formatTrackCacheData(incomingRaw, albumType ?? 'album')
	const existingType = firstNonempty(
		existing?.albumType,
		existing?.album?.album_type
	)
	const existingHasExplicitType =
		existing?.hasExplicitAlbumType ??
		Boolean(existingType && existingType !== 'album')
	const incomingHasExplicitType =
		Boolean(albumType) &&
		incomingRaw.hasExplicitAlbumType !== false &&
		(preferIncomingAlbumType || !existingHasExplicitType)
	if (!existing) {
		return { ...incoming, hasExplicitAlbumType: incomingHasExplicitType }
	}

	const inAlb = incoming.album
	const mergedAlbum: TrackAlbum = { ...existing.album }
	const finalAlbumType = incomingHasExplicitType
		? incoming.albumType
		: (existingType ?? incoming.albumType)
	if (inAlb.id) mergedAlbum.id = inAlb.id
	if (inAlb.uri) mergedAlbum.uri = inAlb.uri
	if (inAlb.name) mergedAlbum.name = inAlb.name
	if (inAlb.label) mergedAlbum.label = inAlb.label
	if (inAlb.release_date) mergedAlbum.release_date = inAlb.release_date
	if (inAlb.release_date_precision) {
		mergedAlbum.release_date_precision = inAlb.release_date_precision
	}
	mergedAlbum.album_type = finalAlbumType
	if (
		Array.isArray(inAlb.images) &&
		(inAlb.images.length > 0 || !Array.isArray(mergedAlbum.images))
	) {
		mergedAlbum.images = inAlb.images
	}

	const mergedExtIds: ExternalIds = { ...getTrackExternalIds(existing) }
	for (const [k, v] of Object.entries(incoming.external_ids)) {
		if (v != null && v !== '') mergedExtIds[k] = v
	}

	return {
		...existing,
		id: (incoming.id ?? '') || existing.id,
		uri: incoming.uri,
		name: (incoming.name ?? '') || existing.name,
		artists:
			incoming.artists.length > 0
				? incoming.artists
				: getTrackArtists(existing),
		duration_ms: incoming.duration_ms ?? existing.duration_ms,
		popularity: incoming.popularity ?? existing.popularity,
		trackNumber:
			Number(incoming.trackNumber) > 0
				? incoming.trackNumber
				: (existing.trackNumber ?? 0) || 0,
		discNumber: incoming.discNumber,
		explicit: (incoming.explicit ?? false) || Boolean(existing.explicit),
		album: mergedAlbum,
		albumType: finalAlbumType,
		hasExplicitAlbumType: incomingHasExplicitType || existingHasExplicitType,
		external_ids: mergedExtIds,
	}
}

export function getPrimaryArtistName(track: {
	artistName?: string | null
	artists?: ReadonlyArray<TrackArtist | null> | null
	allArtists?: string | null
}) {
	let artistName = track.artistName
	if (!artistName && track.artists?.length) {
		artistName = track.artists[0]?.name
	}
	if (!artistName && track.allArtists) {
		artistName = track.allArtists.split(',')[0].trim()
	}
	if (!artistName) return null
	if (artistName.includes(';')) {
		artistName = artistName.split(';')[0].trim()
	}
	return artistName ? artistName.trim() : null
}

export function normalizeArtistNames(
	artists: ReadonlyArray<TrackArtist> | null | undefined
) {
	if (!artists?.length) return 'Unknown Artist'

	const firstArtistName = firstNonempty(artists[0].name) ?? ''

	if (firstArtistName.includes(';')) {
		const uniqueArtists = [
			...new Set(firstArtistName.split(';').map((name) => name.trim())),
		]
		return uniqueArtists.join(', ')
	}

	return artists.map((artist) => artist.name).join(', ')
}

type PlaybackMetadata = Pick<
	DisplayTrack,
	'isPlayable' | 'is_playable' | 'playability'
> & {
	playable?: boolean
}

export function isTrackItemPlayable(
	track:
		| (PlaybackMetadata & { track?: PlaybackMetadata | null })
		| null
		| undefined
) {
	return (
		!track ||
		(track.playable !== false &&
			track.track?.playable !== false &&
			!hasUnavailablePlayback(track))
	)
}

export const VARIOUS_ARTISTS_URI = 'spotify:artist:0LyfQWJT6nXafLPZqxe9Of'

type ArtistUriMetadata = {
	artistUris?: ReadonlyArray<unknown> | null
	artists?: Array<TrackArtist | null> | null
	track?: { artists?: Array<TrackArtist | null> | null } | null
}

export function extractTrackArtistUris(
	track: ArtistUriMetadata | null | undefined
) {
	const rawUris = Array.isArray(track?.artistUris)
		? Array.from<unknown>(track.artistUris)
		: []
	for (const artists of [track?.artists, track?.track?.artists]) {
		if (!Array.isArray(artists)) continue
		for (const artist of artists) {
			if (artist?.uri) rawUris.push(artist.uri)
			else if (artist?.id) rawUris.push(`spotify:artist:${artist.id}`)
		}
	}
	return [
		...new Set(
			rawUris.filter(
				(uri): uri is string =>
					typeof uri === 'string' &&
					uri.startsWith('spotify:artist:') &&
					Boolean(uri.split(':')[2])
			)
		),
	]
}

export function inferDatePrecision(dateStr: unknown) {
	if (typeof dateStr !== 'string') return null
	const trimmed = dateStr.trim()
	if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return 'day'
	if (/^\d{4}-\d{2}$/.test(trimmed)) return 'month'
	if (/^\d{4}$/.test(trimmed)) return 'year'
	return null
}

const datePrecisionRank = new Map<string, number>([
	['year', 1],
	['month', 2],
	['day', 3],
])

export function isStrictlyEarlierDate(
	candDate: ColumnDate | undefined,
	candPrecision: string | null | undefined,
	bestDate: ColumnDate | undefined,
	bestPrecision: string | null | undefined
) {
	if (!candDate) return false
	const candTime = new Date(candDate).getTime()
	if (Number.isNaN(candTime)) return false
	if (!bestDate) return true
	const bestTime = new Date(bestDate).getTime()
	if (Number.isNaN(bestTime)) return true
	if (candTime >= bestTime) return false
	const cPrec =
		firstNonempty(candPrecision) ?? inferDatePrecision(candDate) ?? 'day'
	const bPrec =
		firstNonempty(bestPrecision) ?? inferDatePrecision(bestDate) ?? 'day'
	const candidateRank = datePrecisionRank.get(cPrec)
	const bestRank = datePrecisionRank.get(bPrec)
	if (
		candidateRank !== undefined &&
		bestRank !== undefined &&
		candidateRank < bestRank
	) {
		const datePrefix = /^(\d{4})(?:-(\d{2}))?/
		const cMatch = datePrefix.exec(String(candDate))
		const bMatch = datePrefix.exec(String(bestDate))
		if (cMatch && bMatch) {
			if (cPrec === 'year' && cMatch[1] === bMatch[1]) return false
			if (
				cPrec === 'month' &&
				cMatch[1] === bMatch[1] &&
				cMatch[2] &&
				cMatch[2] === bMatch[2]
			) {
				return false
			}
		}
	}
	return true
}
