import type { ClientData } from '../../spotify/host.ts'

function formatTrackCacheData(trackData, albumType: string) {
	return {
		name: trackData.name,
		album: {
			name: trackData.album?.name,
			id: trackData.album?.id,
			uri:
				trackData.album?.uri ||
				(trackData.album?.id ? `spotify:album:${trackData.album.id}` : null),
			release_date:
				trackData.album?.release_date ?? trackData.releaseDate ?? null,
			release_date_precision:
				trackData.album?.release_date_precision ||
				trackData.datePrecision ||
				null,
			album_type: albumType,
			...(trackData.album?.label ? { label: trackData.album.label } : {}),
			...(Array.isArray(trackData.album?.images)
				? { images: trackData.album.images }
				: {}),
		},
		artists: (trackData.artists || []).map((a) => ({
			id: a.id,
			name: a.name,
			uri: a.uri || (a.id ? `spotify:artist:${a.id}` : null),
		})),
		duration_ms: trackData.duration_ms,
		popularity: trackData.popularity,
		trackNumber: trackData.trackNumber || trackData.track_number || 0,
		discNumber: trackData.discNumber || trackData.disc_number || 1,
		explicit: trackData.explicit,
		external_ids: trackData.external_ids || {},
		id: trackData.id,
		uri: trackData.uri || `spotify:track:${trackData.id}`,
		albumType,
	}
}

export function mergeTrackCacheData(
	existing,
	incomingRaw,
	preferIncomingAlbumType = true
) {
	const albumType = incomingRaw.album?.album_type || incomingRaw.albumType
	const incoming = formatTrackCacheData(incomingRaw, albumType || 'album')
	const existingType = existing?.albumType || existing?.album?.album_type
	const existingHasExplicitType =
		existing?.hasExplicitAlbumType ??
		Boolean(existingType && existingType !== 'album')
	const incomingHasExplicitType =
		Boolean(albumType) &&
		incomingRaw.hasExplicitAlbumType !== false &&
		(preferIncomingAlbumType || !existingHasExplicitType)
	if (!existing)
		return { ...incoming, hasExplicitAlbumType: incomingHasExplicitType }

	const exAlb = existing.album || {}
	const inAlb: Partial<ReturnType<typeof formatTrackCacheData>['album']> =
		incoming.album || {}
	const mergedAlbum = { ...exAlb }
	const finalAlbumType = incomingHasExplicitType
		? incoming.albumType
		: existingType || incoming.albumType
	if (inAlb.id) mergedAlbum.id = inAlb.id
	if (inAlb.uri) mergedAlbum.uri = inAlb.uri
	if (inAlb.name) mergedAlbum.name = inAlb.name
	if (inAlb.label) mergedAlbum.label = inAlb.label
	if (inAlb.release_date) mergedAlbum.release_date = inAlb.release_date
	if (inAlb.release_date_precision)
		mergedAlbum.release_date_precision = inAlb.release_date_precision
	mergedAlbum.album_type = finalAlbumType
	if (Array.isArray(inAlb.images) && inAlb.images.length > 0)
		mergedAlbum.images = inAlb.images
	else if (Array.isArray(exAlb.images)) mergedAlbum.images = exAlb.images
	else if (Array.isArray(inAlb.images)) mergedAlbum.images = inAlb.images

	const mergedExtIds = { ...(existing.external_ids || {}) }
	if (incoming.external_ids) {
		for (const [k, v] of Object.entries<ClientData>(incoming.external_ids)) {
			if (v !== undefined && v !== null && v !== '') mergedExtIds[k] = v
		}
	}

	return {
		...existing,
		id: incoming.id || existing.id,
		uri: incoming.uri || existing.uri,
		name: incoming.name || existing.name,
		artists: incoming.artists?.length
			? incoming.artists
			: existing.artists || [],
		duration_ms: incoming.duration_ms ?? existing.duration_ms,
		popularity:
			incoming.popularity !== undefined && incoming.popularity !== null
				? incoming.popularity
				: existing.popularity,
		trackNumber:
			incoming.trackNumber > 0
				? incoming.trackNumber
				: existing.trackNumber || 0,
		discNumber: incoming.discNumber || existing.discNumber || 1,
		explicit: incoming.explicit || Boolean(existing.explicit),
		album: mergedAlbum,
		albumType: finalAlbumType,
		hasExplicitAlbumType: incomingHasExplicitType || existingHasExplicitType,
		external_ids: mergedExtIds,
	}
}

export function getPrimaryArtistName(track) {
	let artistName = track.artistName
	if (!artistName && track.artists && track.artists.length > 0) {
		artistName = track.artists[0]?.name
	}
	if (!artistName && track.allArtists) {
		artistName = track.allArtists.split(',')[0].trim()
	}
	if (artistName && artistName.includes(';')) {
		artistName = artistName.split(';')[0].trim()
	}
	return artistName ? artistName.trim() : null
}

export function normalizeArtistNames(artists) {
	if (!artists || artists.length === 0) return 'Unknown Artist'

	const firstArtistName = artists[0].name || ''

	if (firstArtistName.includes(';')) {
		const uniqueArtists = [
			...new Set<ClientData>(firstArtistName.split(';').map((a) => a.trim())),
		]
		return uniqueArtists.join(', ')
	}

	return artists.map((artist) => artist.name).join(', ')
}

export function isTrackItemPlayable(track) {
	if (!track) return true
	if (
		track.isPlayable === false ||
		track.is_playable === false ||
		track.playable === false ||
		track.playability?.playable === false
	)
		return false
	const inner = track.track
	if (
		inner &&
		(inner.isPlayable === false ||
			inner.is_playable === false ||
			inner.playable === false ||
			inner.playability?.playable === false)
	)
		return false
	return true
}

export const VARIOUS_ARTISTS_URI = 'spotify:artist:0LyfQWJT6nXafLPZqxe9Of'

export function extractTrackArtistUris(track) {
	const rawUris = []
	if (Array.isArray(track?.artistUris)) rawUris.push(...track.artistUris)
	if (Array.isArray(track?.artists)) {
		for (const a of track.artists) {
			if (a?.uri) rawUris.push(a.uri)
			else if (a?.id) rawUris.push(`spotify:artist:${a.id}`)
		}
	}
	if (Array.isArray(track?.track?.artists)) {
		for (const a of track.track.artists) {
			if (a?.uri) rawUris.push(a.uri)
			else if (a?.id) rawUris.push(`spotify:artist:${a.id}`)
		}
	}
	const seen = new Set<ClientData>()
	const valid = []
	for (const u of rawUris) {
		if (
			typeof u === 'string' &&
			u.startsWith('spotify:artist:') &&
			u.split(':')[2] &&
			!seen.has(u)
		) {
			seen.add(u)
			valid.push(u)
		}
	}
	return valid
}

export function inferDatePrecision(dateStr) {
	if (!dateStr || typeof dateStr !== 'string') return null
	const trimmed = dateStr.trim()
	if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return 'day'
	if (/^\d{4}-\d{2}$/.test(trimmed)) return 'month'
	if (/^\d{4}$/.test(trimmed)) return 'year'
	return null
}

export function isStrictlyEarlierDate(
	candDate,
	candPrecision,
	bestDate,
	bestPrecision
) {
	if (!candDate) return false
	const candTime = new Date(candDate).getTime()
	if (isNaN(candTime)) return false
	if (!bestDate) return true
	const bestTime = new Date(bestDate).getTime()
	if (isNaN(bestTime)) return true
	if (candTime >= bestTime) return false
	const rank = { year: 1, month: 2, day: 3 }
	const cPrec = candPrecision || inferDatePrecision(candDate) || 'day'
	const bPrec = bestPrecision || inferDatePrecision(bestDate) || 'day'
	if (rank[cPrec] < rank[bPrec]) {
		const cMatch = String(candDate).match(/^(\d{4})(?:-(\d{2}))?/)
		const bMatch = String(bestDate).match(/^(\d{4})(?:-(\d{2}))?/)
		if (cMatch && bMatch) {
			if (cPrec === 'year' && cMatch[1] === bMatch[1]) return false
			if (
				cPrec === 'month' &&
				cMatch[1] === bMatch[1] &&
				cMatch[2] &&
				cMatch[2] === bMatch[2]
			)
				return false
		}
	}
	return true
}
