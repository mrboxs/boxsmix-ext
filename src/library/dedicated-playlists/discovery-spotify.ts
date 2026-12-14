import { isArray } from 'effect/Array'
import { isObject } from 'effect/Predicate'
import type { DiscoveryTrack } from './dependencies.ts'

type ArtistCredit = {
	id: string
	uri: string
	name?: string
}

export type DiscoveryCandidate = Omit<
	DiscoveryTrack,
	'id' | 'name' | 'artists'
> & {
	id: string
	name: string
	artists: Array<ArtistCredit>
}

export type RadioTrack = DiscoveryCandidate & { _seedUri: string }

function asObject(value: unknown) {
	return isObject(value) ? value : undefined
}

function readEntity(value: unknown, kind: 'track' | 'artist') {
	if (typeof value !== 'string') return
	const match = /^spotify:(track|artist):([a-zA-Z0-9]+)$/.exec(value)
	if (match?.[1] === kind) return { id: match[2], uri: value }
}

function readName(value: unknown) {
	return typeof value === 'string' && value ? value : undefined
}

function readArtistCredits(value: unknown, fromOverview = false) {
	if (!isArray(value) || value.length === 0) return
	const credits: Array<ArtistCredit> = []
	for (const row of value) {
		if (!isObject(row)) return
		const artist = readEntity(row.uri, 'artist')
		if (!artist) return
		const name = fromOverview
			? (readName(asObject(row.profile)?.name) ?? 'Unknown')
			: readName(row.name)
		credits.push({ ...artist, name })
	}
	return credits
}

function readAlbum(value: unknown) {
	return isObject(value)
		? { name: readName(value.name), uri: readName(value.uri) }
		: null
}

export function readRadioPlaylistUri(response: unknown) {
	const items = asObject(response)?.mediaItems
	if (isArray(items)) return readName(asObject(items[0])?.uri)
}

export function readRadioTracks(
	response: unknown,
	seedUri: string
): Array<RadioTrack> {
	const items = asObject(response)?.items
	if (!isArray(items)) return []

	return items.flatMap((item): Array<RadioTrack> => {
		if (!isObject(item)) return []
		const track = readEntity(item.uri, 'track')
		if (!track) return []
		const artists = readArtistCredits(item.artists)
		if (!artists) return []
		const duration = asObject(item.duration)?.milliseconds
		return [
			{
				...track,
				trackId: track.id,
				name: readName(item.name) ?? '',
				album: readAlbum(item.album),
				artists,
				duration_ms: typeof duration === 'number' ? duration : undefined,
				explicit:
					item.isExplicit === true ||
					(typeof item.explicit === 'boolean' ? item.explicit : undefined),
				is_playable: item.isPlayable !== false,
				_seedUri: seedUri,
			},
		]
	})
}

export function readRelatedArtists(value: unknown) {
	if (!isArray(value)) return []
	return value.flatMap((row) => {
		const artist = readEntity(asObject(row)?.uri, 'artist')
		return artist ? [artist] : []
	})
}

export function readArtistTopTracks(
	response: unknown
): Array<DiscoveryCandidate & { playcount: number }> {
	const data = asObject(asObject(response)?.data)
	const artist = asObject(data?.artistUnion)
	const discography = asObject(artist?.discography)
	const items = asObject(discography?.topTracks)?.items
	if (!isArray(items)) return []

	return items.flatMap((row) => {
		const track = asObject(asObject(row)?.track)
		if (!track) return []
		const entity = readEntity(track.uri, 'track')
		if (!entity) return []
		const artists = readArtistCredits(asObject(track.artists)?.items, true)
		if (!artists) return []
		const duration = asObject(track.duration)?.totalMilliseconds
		const playcount = track.playcount
		return [
			{
				...entity,
				name: readName(track.name) ?? '',
				album: readAlbum(track.albumOfTrack),
				artists,
				duration_ms: typeof duration === 'number' ? duration : 0,
				playcount:
					typeof playcount === 'string' || typeof playcount === 'number'
						? parseInt(String(playcount), 10) || 0
						: 0,
				is_playable: asObject(track.playability)?.playable !== false,
			},
		]
	})
}
