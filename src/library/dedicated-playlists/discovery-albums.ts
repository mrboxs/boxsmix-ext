import { firstNonempty } from '../track-format.ts'
import type { DiscoverySources } from './dependencies.ts'

type Candidate = {
	album?: {
		id?: string | null
		uri?: string | null
		name?: string | null
	} | null
	artists?: ReadonlyArray<{ uri?: string | null; name?: string | null }> | null
}

type LikedAlbumFilter = Pick<
	DiscoverySources,
	'getCleanTitle' | 'fetchAlbumTrackUrisBatch'
> & {
	strict: boolean
	likedTrackUris: ReadonlySet<string>
	likedByAlbumFingerprint: ReadonlyMap<string, ReadonlyMap<string, string>>
	likedMetadata: ReadonlyMap<string, { popularity?: number | null }>
}

function getAlbumId(track: Candidate) {
	return firstNonempty(track.album?.id, track.album?.uri?.split(':')[2])
}

export function shouldExcludeAlbum(
	likedUris: Iterable<string>,
	{ strict, likedMetadata }: Pick<LikedAlbumFilter, 'strict' | 'likedMetadata'>
) {
	let firstLikedUri: string | undefined
	for (const uri of likedUris) {
		if (strict || firstLikedUri !== undefined) return true
		firstLikedUri = uri
	}
	const likedTrackId = firstLikedUri?.split(':')[2]
	const popularity = likedTrackId
		? likedMetadata.get(likedTrackId)?.popularity
		: undefined
	return popularity != null && popularity < 75
}

export async function filterLikedAlbums<Track extends Candidate>(
	tracks: ReadonlyArray<Track>,
	options: LikedAlbumFilter
) {
	const {
		getCleanTitle,
		fetchAlbumTrackUrisBatch,
		likedByAlbumFingerprint,
		likedTrackUris,
	} = options
	const excludedAlbumIds = new Set<string>()
	const albumsToCheck = new Set<string>()

	for (const track of tracks) {
		const albumId = getAlbumId(track)
		if (!albumId || excludedAlbumIds.has(albumId)) continue
		const primaryArtist = track.artists?.[0]
		const albumName = track.album?.name
		if (albumName) {
			const fingerprint = `${getCleanTitle(albumName)}|${firstNonempty(primaryArtist?.uri, primaryArtist?.name) ?? 'Unknown'}`
			const liked = likedByAlbumFingerprint.get(fingerprint)
			if (liked && shouldExcludeAlbum(liked.values(), options)) {
				excludedAlbumIds.add(albumId)
				continue
			}
		}
		albumsToCheck.add(albumId)
	}

	const albumTrackUris = await fetchAlbumTrackUrisBatch(
		[...albumsToCheck].filter((id) => !excludedAlbumIds.has(id))
	)
	for (const [albumId, uris] of albumTrackUris) {
		if (
			shouldExcludeAlbum(
				uris.filter((uri) => likedTrackUris.has(uri)),
				options
			)
		) {
			excludedAlbumIds.add(albumId)
		}
	}

	return tracks.filter((track) => {
		const albumId = getAlbumId(track)
		return !albumId || !excludedAlbumIds.has(albumId)
	})
}
