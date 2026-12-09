import { firstNonempty } from '../track-format.ts'
import type {
	LikeArtist,
	LibraryTrack,
	LikedTrack,
	PlayingTrack,
} from './dependencies.ts'

export function isLikeTrackUri(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		(value.startsWith('spotify:track:') || value.startsWith('spotify:local:'))
	)
}

export function getLikeTrackId(uri: string) {
	return uri.startsWith('spotify:track:') ? uri.split(':')[2] : uri
}

export function readArtistIds(artists?: ReadonlyArray<LikeArtist> | null) {
	return (artists ?? [])
		.map(({ id, uri }) => firstNonempty(uri?.split(':')[2], id))
		.filter((id): id is string => Boolean(id))
}

export function toLikedTrack(item: LibraryTrack): LikedTrack | undefined {
	const uri = item.uri
	if (!isLikeTrackUri(uri)) return
	const trackId = getLikeTrackId(uri)
	if (!trackId) return
	const album = item.album ?? item.track?.album
	return {
		trackId,
		uri,
		name: firstNonempty(item.name) ?? 'Track',
		albumId:
			firstNonempty(
				firstNonempty(item.albumUri, album?.uri)?.split(':')[2],
				album?.id
			) ?? null,
		albumName: firstNonempty(item.albumName, album?.name) ?? 'Album',
		isrc: uri.startsWith('spotify:local:')
			? null
			: (firstNonempty(item.external_ids?.isrc) ?? null),
		artistIds: readArtistIds(item.artists),
	}
}

export type TrackContext = {
	id?: string | null
	name?: string | null
	trackName?: string | null
	artistName?: string | null
}

export const rowSelector =
	'.main-trackList-trackListRow, div[role="row"]:not([aria-rowindex="1"])'
export const watchFeedSelector = '[data-testid="watch-feed-view"]'
export const trackTitleSelector =
	'.main-trackList-rowTitle, [data-testid="tracklist-row-title"], a[href*="/track/"], [data-flip-id^="wf-title-"]'

export function trackSurface(element: HTMLElement) {
	return element.closest(`${rowSelector}, ${watchFeedSelector}`)
}

export function getDomArtistIds(
	root: ParentNode,
	selector = 'a[href*="/artist/"], a[href*=":artist:"]'
) {
	const ids = new Set<string>()
	for (const link of root.querySelectorAll(selector)) {
		const id = /artist[/:]([a-zA-Z0-9]+)/.exec(
			link.getAttribute('href') ?? ''
		)?.[1]
		if (id) ids.add(id)
	}
	return [...ids]
}

export function getPlayingContext(
	track: PlayingTrack | null | undefined
): TrackContext {
	return {
		id: firstNonempty(
			firstNonempty(track?.album?.uri, track?.metadata?.album_uri)?.split(
				':'
			)[2],
			track?.album?.id
		),
		name: firstNonempty(track?.album?.name, track?.metadata?.album_title),
		trackName: firstNonempty(track?.name, track?.metadata?.title),
		artistName: firstNonempty(
			track?.artists?.[0]?.name,
			track?.metadata?.artist_name
		),
	}
}

export function readLocalPart(uri: string, index: 3 | 4) {
	const part = uri.split(':')[index]?.replace(/\+/g, ' ')
	if (!part) return null
	try {
		return decodeURIComponent(part)
	} catch {
		return part
	}
}
