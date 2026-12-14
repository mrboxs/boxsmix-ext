import type { createArtistListeners } from '../metadata/artist-listeners.ts'
import {
	getPrimaryArtistName,
	isTrackItemPlayable,
} from '../metadata/track-utils.ts'
import type { SortTrack, TrackPosition } from '../models.ts'
import { firstNonempty } from '../track-format.ts'
import type { ActionTrack } from './types.ts'

type ArtistListenerSorter = ReturnType<
	typeof createArtistListeners
>['sortTracksByArtistMonthlyListeners']
type ArtistListenerTrack = NonNullable<
	Parameters<ArtistListenerSorter>[0]
>[number]
type PlaybackFields = NonNullable<Parameters<typeof isTrackItemPlayable>[0]>
type NestedTrack = NonNullable<PlaybackFields['track']> &
	Pick<
		NonNullable<ActionTrack['track']>,
		'duration_ms' | 'external_ids' | 'name'
	> & {
		album?: { id?: string | null } | null
		discNumber?: TrackPosition | null
		disc_number?: TrackPosition | null
		trackNumber?: TrackPosition | null
		track_number?: TrackPosition | null
	}
type PlayCountSortTrack = Omit<PlaybackFields, 'track'> & {
	uri?: string | null
	playCount?: number | string | null
	playcount?: number | string | null
	track?: NestedTrack | null
}
type StandardSortTrack = PlayCountSortTrack &
	ArtistListenerTrack &
	Pick<
		SortTrack,
		| 'allArtists'
		| 'albumId'
		| 'albumName'
		| 'albumType'
		| 'album_type'
		| 'discNumber'
		| 'popularity'
		| 'releaseDate'
		| 'trackNumber'
	> & {
		trueAlbumId?: string | null
		trueAlbumName?: string | null
		trueDiscNumber?: TrackPosition | null
		trueReleaseDate?: SortTrack['releaseDate']
		trueTrackNumber?: TrackPosition | null
		_originalAlbumName?: string | null
		_originalReleaseDate?: SortTrack['releaseDate']
		_unifiedAlbumName?: string | null
		_unifiedReleaseDate?: SortTrack['releaseDate']
	}

type StandardSortDependencies = {
	isLocal: (uri: string) => boolean
	sortOrder: Readonly<Partial<Record<string, boolean>>>
	sortTracksByArtistMonthlyListeners: ArtistListenerSorter
	shuffleArray: <Track>(tracks: Array<Track>) => Array<Track>
}

type ReleaseSort = 'releaseDate' | 'trueReleaseDate' | 'artistReleaseDate'

const albumTypeRanks = new Map([
	['album', 1],
	['compilation', 2],
	['ep', 3],
	['single', 4],
	['appears_on', 5],
])

export function compareNullableNumeric(
	a: number | null | undefined,
	b: number | null | undefined,
	ascending: boolean
) {
	const hasA = typeof a === 'number' && Number.isFinite(a)
	const hasB = typeof b === 'number' && Number.isFinite(b)
	if (!hasA && !hasB) return 0
	if (!hasA) return 1
	if (!hasB) return -1
	return ascending ? a - b : b - a
}

function readArtistSortKey(track: StandardSortTrack) {
	const artist = track.artists?.[0]
	let name = firstNonempty(artist?.name) ?? getPrimaryArtistName(track) ?? ''
	if (name.includes(',') || name.includes(';')) {
		name = name.split(/[,;]/)[0].trim()
	}
	const normalized = name
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036F]/g, '')
		.replace(/^(the|a|an)\s+/i, '')
		.replace(/[^a-z0-9\s]/g, '')
		.trim()
	const artistUri = track.artistUris?.[0]
	const id = firstNonempty(
		artist?.id,
		artist?.uri?.split(':')[2],
		typeof artistUri === 'string' ? artistUri.split(':')[2] : undefined
	)
	return { name, normalized, id }
}

type ArtistSortKey = ReturnType<typeof readArtistSortKey>

function compareArtists(a: ArtistSortKey, b: ArtistSortKey) {
	if (!a.normalized && b.normalized) return 1
	if (a.normalized && !b.normalized) return -1
	if (a.normalized && b.normalized) {
		const order =
			a.normalized.localeCompare(b.normalized) || a.name.localeCompare(b.name)
		if (order !== 0) return order
	}
	return a.id && b.id && a.id !== b.id ? a.id.localeCompare(b.id) : undefined
}

function readReleaseSortKey(track: StandardSortTrack, sortType: ReleaseSort) {
	const useTrueDate = sortType === 'trueReleaseDate'
	const byArtist = sortType === 'artistReleaseDate'
	const nested = track.track
	const fallbackDate = useTrueDate
		? firstNonempty(track.trueReleaseDate, track.releaseDate)
		: firstNonempty(track.releaseDate, track.trueReleaseDate)
	const fallbackAlbum = byArtist
		? firstNonempty(track.albumName)
		: useTrueDate
			? firstNonempty(track.trueAlbumName, track.albumName)
			: firstNonempty(track.albumName, track.trueAlbumName)
	const date = firstNonempty(track._unifiedReleaseDate, fallbackDate)
	const originalDate = firstNonempty(track._originalReleaseDate, fallbackDate)
	const albumType = (
		firstNonempty(track.albumType, track.album_type) ?? 'album'
	).toLowerCase()
	const discNumber =
		firstNonempty(
			useTrueDate ? track.trueDiscNumber : undefined,
			track.discNumber,
			byArtist ? undefined : nested?.discNumber,
			byArtist ? undefined : nested?.disc_number
		) ?? 1
	const trackNumber = Number(
		firstNonempty(
			useTrueDate ? track.trueTrackNumber : undefined,
			track.trackNumber,
			byArtist ? undefined : nested?.trackNumber,
			byArtist ? undefined : nested?.track_number
		) ?? 0
	)
	return {
		date: date === undefined ? NaN : new Date(date).getTime(),
		originalDate:
			originalDate === undefined ? NaN : new Date(originalDate).getTime(),
		album: (
			firstNonempty(track._unifiedAlbumName, fallbackAlbum) ?? ''
		).toLowerCase(),
		originalAlbum: (
			firstNonempty(track._originalAlbumName, fallbackAlbum) ?? ''
		).toLowerCase(),
		albumRank: albumTypeRanks.get(albumType) ?? 6,
		albumId: firstNonempty(
			useTrueDate ? track.trueAlbumId : undefined,
			track.albumId,
			nested?.album?.id
		),
		discNumber: Number.isNaN(Number(discNumber)) ? 1 : discNumber,
		trackNumber: Number.isNaN(trackNumber) ? 0 : trackNumber,
	}
}

type ReleaseSortKey = ReturnType<typeof readReleaseSortKey>

function compareReleases(
	a: ReleaseSortKey,
	b: ReleaseSortKey,
	ascending: boolean
) {
	const order =
		compareNullableNumeric(a.date, b.date, ascending) ||
		a.album.localeCompare(b.album) ||
		compareNullableNumeric(a.originalDate, b.originalDate, true) ||
		a.originalAlbum.localeCompare(b.originalAlbum)
	if (order !== 0) return order
	if (
		(a.albumId ?? 'A') !== (b.albumId ?? 'B') &&
		a.albumRank !== b.albumRank
	) {
		return a.albumRank - b.albumRank
	}
	if (a.discNumber !== b.discNumber) {
		return Number(a.discNumber) - Number(b.discNumber)
	}
	return a.trackNumber - b.trackNumber
}

function sortByRelease<Track extends StandardSortTrack>(
	tracks: Array<Track>,
	sortType: ReleaseSort,
	ascending: boolean
) {
	const byArtist = sortType === 'artistReleaseDate'
	const entries = tracks.map((track) => ({
		track,
		artist: byArtist ? readArtistSortKey(track) : null,
		release: readReleaseSortKey(track, sortType),
	}))
	const dateAscending = byArtist ? !ascending : ascending
	entries.sort(
		(a, b) =>
			(a.artist && b.artist ? compareArtists(a.artist, b.artist) : undefined) ??
			compareReleases(a.release, b.release, dateAscending)
	)
	return entries.map(({ track }) => track)
}

export function createStandardSort({
	isLocal,
	sortOrder,
	sortTracksByArtistMonthlyListeners,
	shuffleArray,
}: StandardSortDependencies) {
	function getPlayCountSortValue(track: PlayCountSortTrack | null | undefined) {
		if (!track || (track.uri && isLocal(track.uri))) return null
		const raw =
			track.playCount === undefined ? track.playcount : track.playCount
		if (raw == null || raw === 'N/A' || raw === '_' || raw === '―') return null
		const value = Number(raw)
		if (!Number.isFinite(value) || value < 0) return null
		if (value === 0) return isTrackItemPlayable(track) ? 0 : null
		return value
	}

	function applyStandardSort<Track extends StandardSortTrack>(
		tracks: Array<Track>,
		sortType: string,
		ascending = Boolean(sortOrder[sortType])
	) {
		switch (sortType) {
			case 'playCount':
			case 'popularity': {
				const value =
					sortType === 'playCount'
						? getPlayCountSortValue
						: (track: Track) => track.popularity
				const sorted = [...tracks]
				sorted.sort((a, b) =>
					compareNullableNumeric(value(a), value(b), ascending)
				)
				return sorted
			}
			case 'artistMonthlyListeners':
				return sortTracksByArtistMonthlyListeners(tracks, ascending)
			case 'releaseDate':
			case 'trueReleaseDate':
			case 'artistReleaseDate':
				return sortByRelease(tracks, sortType, ascending)
			case 'shuffle':
				return shuffleArray(tracks)
			default:
				return tracks
		}
	}

	return { applyStandardSort, getPlayCountSortValue }
}
