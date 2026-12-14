import { wait } from '../library/effects.ts'
import { normalizeArtistNames } from '../library/metadata/track-utils.ts'
import { firstNonempty } from '../library/track-format.ts'
import type { MetadataGraphQL } from './metadata/types.ts'

const TOP_TIME_RANGES = {
	short_term: 'SHORT_TERM',
	medium_term: 'MID_TERM',
	long_term: 'LONG_TERM',
}
const TOP_PAGE_SIZE = 50
const TOP_MAX_ATTEMPTS = 3

type TopTimeRange = keyof typeof TOP_TIME_RANGES
type Image = { url?: string | null; width?: number; height?: number }
type Artwork = { sources?: Array<Image> | null }
type TopArtistEntry = {
	uri: string
	profile?: { name?: string | null } | null
	visuals?: { avatarImage?: Artwork | null } | null
}
type TrackPosition = number | string | null
type TopTrackEntry = {
	uri: string
	name?: string | null
	explicit?: boolean | null
	artists?: { items?: Array<TopArtistEntry> | null } | null
	albumOfTrack?: {
		name?: string | null
		uri?: string | null
		coverArt?: Artwork | null
	} | null
	duration?: { totalMilliseconds?: number | null } | null
	trackNumber?: TrackPosition
	track_number?: TrackPosition
	discNumber?: TrackPosition
	disc_number?: TrackPosition
}
type TopRow<Entry> = { data: Entry }
type TopEntries<Entry> = { items?: Array<TopRow<Entry>> | null }
type TopContent = {
	me?: {
		profile?: {
			topArtists?: TopEntries<TopArtistEntry> | null
			topTracks?: TopEntries<TopTrackEntry> | null
		} | null
	} | null
}

type LibraryEntry = {
	type?: string
	uri?: string | null
	name?: string | null
	images?: Array<Image | null> | null
	image?: Image | null
}

type HistoryArtist = {
	id?: string | null
	uri?: string | null
	name?: string | null
}
type HistoryTrack = {
	uri?: string | null
	uid?: string | null
	name?: string | null
	artists?: Array<HistoryArtist> | null
	album?:
		| (HistoryArtist & {
				album_type?: string | null
				type?: string | null
				images?: Array<Image> | null
				trackNumber?: TrackPosition
				discNumber?: TrackPosition
		  })
		| null
	duration?: { milliseconds?: number | null } | null
	duration_ms?: number | null
	durationMs?: number | null
	durationMilis?: number | null
	trackNumber?: TrackPosition
	track_number?: TrackPosition
	discNumber?: TrackPosition
	disc_number?: TrackPosition
	explicit?: boolean | null
	isExplicit?: boolean | null
	is_playable?: boolean | null
	isPlayable?: boolean | null
	external_ids?: Record<string, unknown> | null
}
type HistoryEntry = HistoryTrack & {
	track?: HistoryTrack | null
	playedAt?: string | number | null
	timestamp?: string | number | null
	addedAt?: string | number | null
}
type HistoryItems = Array<HistoryEntry | null>
type LibraryReadHost = {
	GraphQL: MetadataGraphQL
	Platform: {
		[api: string]: unknown
		LibraryAPI?: {
			getContents?(options: {
				limit: number
				sort: { field: 'NAME'; order: 'ASC' }
			}): Promise<
				{ items?: Array<LibraryEntry | null> | null } | null | undefined
			>
		} | null
		PlayHistoryAPI?: {
			getContents?(): Promise<
				{ items?: HistoryItems | null } | HistoryItems | null | undefined
			>
		} | null
	}
}

function formatTopArtist({ data }: TopRow<TopArtistEntry>) {
	const { uri, profile, visuals } = data
	const genres: Array<string> = []
	return {
		id: uri.split(':')[2],
		uri,
		name: profile?.name,
		genres,
		images: visuals?.avatarImage?.sources ?? [],
	}
}

function formatTopTrack({ data: track }: TopRow<TopTrackEntry>) {
	return {
		id: track.uri.split(':')[2],
		uri: track.uri,
		name: track.name,
		explicit: track.explicit,
		artists:
			track.artists?.items?.map(({ uri, profile }) => ({
				name: profile?.name,
				uri,
				id: uri.split(':')[2],
			})) ?? [],
		album: {
			name: track.albumOfTrack?.name,
			uri: track.albumOfTrack?.uri,
			images: track.albumOfTrack?.coverArt?.sources ?? [],
		},
		duration_ms: track.duration?.totalMilliseconds,
		trackNumber:
			parseInt(
				String(firstNonempty(track.trackNumber, track.track_number)),
				10
			) || 0,
		discNumber:
			parseInt(
				String(firstNonempty(track.discNumber, track.disc_number)),
				10
			) || 1,
	}
}

function formatHistoryTrack(entry: HistoryEntry | null) {
	if (!entry) return null
	const track = entry.track?.uri ? entry.track : entry
	const uri = track.uri
	if (typeof uri !== 'string' || !uri.startsWith('spotify:track:')) return null

	const artists = (track.artists ?? []).map((artist) => ({
		id:
			firstNonempty(artist.id) ??
			(artist.uri ? artist.uri.split(':')[2] : null),
		uri:
			firstNonempty(artist.uri) ??
			(artist.id ? `spotify:artist:${artist.id}` : null),
		name: firstNonempty(artist.name) ?? 'Unknown Artist',
	}))
	const artistName = artists[0]?.name ?? 'Unknown Artist'
	const album = track.album
	const albumUri =
		firstNonempty(album?.uri) ??
		(album?.id ? `spotify:album:${album.id}` : null)
	const albumId = albumUri ? albumUri.split(':')[2] : null
	const albumName = firstNonempty(album?.name) ?? 'Unknown Album'
	const albumType = firstNonempty(album?.album_type, album?.type) ?? 'album'
	const durationMs =
		firstNonempty(
			track.duration?.milliseconds,
			track.duration_ms,
			track.durationMs,
			track.durationMilis
		) ?? 0
	const trackId = uri.split(':')[2]
	const name = firstNonempty(track.name) ?? 'Unknown Title'
	const trackNumber =
		firstNonempty(track.trackNumber, track.track_number, album?.trackNumber) ??
		0
	const discNumber =
		firstNonempty(track.discNumber, track.disc_number, album?.discNumber) ?? 1
	const explicit = track.isExplicit === true ? true : track.explicit
	const isPlayable = track.is_playable !== false && track.isPlayable !== false

	return {
		uri,
		id: trackId,
		trackId,
		uid: firstNonempty(entry.uid, track.uid) ?? null,
		name,
		songTitle: name,
		artistName,
		allArtists: normalizeArtistNames(artists),
		artistUris: artists.flatMap((artist) => (artist.uri ? [artist.uri] : [])),
		artists,
		albumName,
		albumUri,
		albumId,
		albumType,
		album_type: albumType,
		durationMs,
		durationMilis: durationMs,
		playCount: 'N/A',
		playcount: 0,
		popularity: null,
		releaseDate: null,
		addedAt:
			firstNonempty(entry.playedAt, entry.timestamp, entry.addedAt) ?? null,
		trackNumber,
		discNumber,
		explicit,
		is_playable: isPlayable,
		isPlayable,
		track: {
			id: trackId,
			name,
			duration_ms: durationMs,
			explicit,
			trackNumber,
			discNumber,
			artists,
			external_ids: track.external_ids ?? {},
			album: {
				id: albumId,
				name: albumName,
				uri: albumUri,
				album_type: albumType,
				images: album?.images ?? [],
			},
		},
	}
}

type TopArtist = ReturnType<typeof formatTopArtist>
type TopTrack = ReturnType<typeof formatTopTrack>

export function createLibraryReads({ GraphQL, Platform }: LibraryReadHost) {
	async function getTopItems(
		type: 'tracks',
		timeRange: TopTimeRange,
		limit: number
	): Promise<Array<TopTrack>>
	async function getTopItems(
		type: 'artists',
		timeRange: TopTimeRange,
		limit: number
	): Promise<Array<TopArtist>>
	async function getTopItems(
		type: 'artists' | 'tracks',
		timeRange: TopTimeRange,
		limit: number
	) {
		const gqlTimeRange = TOP_TIME_RANGES[timeRange]
		if (!gqlTimeRange) return []

		const items: Array<TopArtist | TopTrack> = []
		for (let offset = 0; items.length < limit; offset += TOP_PAGE_SIZE) {
			const input = {
				offset,
				limit: TOP_PAGE_SIZE,
				sortBy: 'AFFINITY',
				timeRange: gqlTimeRange,
			}
			let page: Array<TopArtist | TopTrack> | undefined
			for (let attempt = 1; attempt <= TOP_MAX_ATTEMPTS; attempt++) {
				try {
					const response = await GraphQL.Request<TopContent>(
						GraphQL.Definitions.userTopContent,
						{
							includeTopArtists: type === 'artists',
							topArtistsInput: { ...input },
							includeTopTracks: type === 'tracks',
							topTracksInput: { ...input },
						}
					)
					const profile = response?.data?.me?.profile
					page =
						type === 'artists'
							? (profile?.topArtists?.items?.map(formatTopArtist) ?? [])
							: (profile?.topTracks?.items?.map(formatTopTrack) ?? [])
					break
				} catch (error) {
					console.error(
						`[BoxsMix] GQL Top Items fetch failed for offset ${offset} (Attempt ${attempt}/${TOP_MAX_ATTEMPTS})`,
						error
					)
					if (attempt < TOP_MAX_ATTEMPTS) await wait(1000 * 2 ** (attempt - 1))
				}
			}
			if (!page) {
				console.warn(
					`[BoxsMix] Fetching top items failed at offset ${offset} after ${TOP_MAX_ATTEMPTS} attempts. Returning accumulated items.`
				)
				break
			}
			items.push(...page)
			if (page.length < TOP_PAGE_SIZE) break
		}
		return items.slice(0, limit)
	}

	async function getAllFollowedArtists() {
		try {
			const api = Platform.LibraryAPI
			if (typeof api?.getContents !== 'function') return []
			const response = await api.getContents({
				limit: 50000,
				sort: { field: 'NAME', order: 'ASC' },
			})
			return (response?.items ?? []).flatMap((artist) => {
				const uri = artist?.uri
				if (
					typeof uri !== 'string' ||
					!uri ||
					(artist.type !== 'artist' && !uri.includes(':artist:'))
				) {
					return []
				}
				const id = uri.split(':')[2]
				if (!id) return []
				const coverUrl = artist.images?.length
					? artist.images[0]?.url
					: (firstNonempty(artist.image?.url) ?? null)
				return [{ id, uri, name: artist.name ?? '', coverUrl }]
			})
		} catch (error) {
			console.warn('[BoxsMix] LibraryAPI fetch failed', error)
			return []
		}
	}

	async function getRecentlyPlayedTracks() {
		const api = Platform.PlayHistoryAPI
		if (typeof api?.getContents !== 'function') return []
		try {
			const history = await api.getContents()
			const items = Array.isArray(history) ? history : (history?.items ?? [])
			return items.map(formatHistoryTrack).filter((track) => track !== null)
		} catch {
			return []
		}
	}

	return { getTopItems, getAllFollowedArtists, getRecentlyPlayedTracks }
}
