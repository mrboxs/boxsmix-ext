import type { BoxsmixHost } from '../../spotify/host.ts'
import type { PlaylistItem } from '../../spotify/playlist-contents.ts'
import type { Spicetify as SpicetifyAPI } from '../../types/spicetify.d.ts'
import { wait } from '../effects.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'

type AlbumDate = { isoString?: string | null; year?: number | string | null }
type ReleaseDate = string | number | null
type AlbumArtist = { name?: string; uri?: string | null }
type PlaylistAlbumItem = Omit<PlaylistItem, 'uid' | 'artists' | 'album'> & {
	type?: string
	uid?: string | null
	artists: ReadonlyArray<AlbumArtist>
	album?:
		| (NonNullable<PlaylistItem['album']> & {
				images?: ReadonlyArray<{ url?: string | null }>
		  })
		| null
	isExplicit?: boolean
	explicit?: boolean
	playable?: boolean
	playability?: { playable?: boolean } | null
}

type TrackPosition = number | string | null
type AlbumTrackFields = {
	uri: string
	name?: string
	trackNumber?: TrackPosition
	track_number?: TrackPosition
	discNumber?: TrackPosition
	disc_number?: TrackPosition
	playcount?: TrackPosition
}
type GraphQLAlbumTrack = AlbumTrackFields & {
	artists: {
		items: ReadonlyArray<{ uri?: string | null; profile: { name: string } }>
	}
	duration: { totalMilliseconds: number }
	isExplicit?: boolean
	explicit?: boolean
	is_playable?: boolean
	isPlayable?: boolean
	playability?: { playable?: boolean } | null
}
type AlbumItems<Track> = {
	items?: ReadonlyArray<{ track?: Track | null }> | null
}
type GraphQLAlbum<Track> = {
	name?: string | null
	date?: AlbumDate | null
	tracksV2?: AlbumItems<Track> | null
	tracks?: AlbumItems<Track> | null
	coverArt?: { sources?: ReadonlyArray<{ url: string }> } | null
}
type AlbumQueryData<Track> = { albumUnion?: GraphQLAlbum<Track> | null }

type AlbumTrackOptions<KnownDate extends ReleaseDate> = {
	uri: string
	uid: string | null
	name?: string
	albumName: string
	artists: Array<{
		name: string | undefined
		uri: string | null | undefined
		id: string | null
	}>
	images: Array<{ url: string | null }>
	releaseDate: KnownDate | string | null | undefined
	durationMs: number
	playcount: number
	trackNumber: number
	discNumber: number
	explicit?: boolean
	isPlayable: boolean
	fromGraphQL?: boolean
}
type CachedAlbumTrack = {
	uri: string
	name: string | undefined
	trackNumber: number
	discNumber: number
	playcount: number
	releaseDate: number | null
}
type AlbumData = {
	playCounts: Array<CachedAlbumTrack>
	releaseDate: number | null
}

type AlbumMetadataDependencies = {
	Spicetify: {
		Platform: {
			PlaylistAPI: {
				getContents(
					uri: string
				): Promise<{ items?: ReadonlyArray<PlaylistAlbumItem | null> } | null>
			}
		}
		GraphQL: {
			Definitions: Record<string, unknown>
			Request<Data>(
				definition: unknown,
				variables: Record<string, unknown>
			): Promise<SpicetifyAPI.GraphQL.Response<Data> | null | undefined>
		}
		Locale?: Pick<typeof SpicetifyAPI.Locale, 'getLocale'>
		URI: Pick<BoxsmixHost['URI'], 'isLocal'>
	}
	idb: Partial<Pick<LibraryMetadataCache, 'setMany'>>
	setExtraColMem: SetColumnMetadata
}

async function withAlbumTimeout<T>(request: PromiseLike<T>) {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		return await Promise.race([
			request,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error('Timeout')), 10000)
			}),
		])
	} finally {
		clearTimeout(timer)
	}
}

function getAlbumItems<Track>(album: GraphQLAlbum<Track>) {
	const current = album.tracksV2?.items
	if (current) return current
	const legacy = album.tracks?.items
	if (legacy) return legacy
}

function formatImageUrl(url: string | null | undefined) {
	if (!url) return null
	if (url.startsWith('spotify:image:')) {
		return `https://i.scdn.co/image/${url.split(':')[2]}`
	}
	return url
}

export function createAlbumMetadata({
	Spicetify,
	idb,
	setExtraColMem,
}: AlbumMetadataDependencies) {
	const albumCache = new Map<string, AlbumData>()
	const inFlightAlbumRequests = new Map<string, Promise<AlbumData>>()

	async function getAlbumTracks<KnownDate extends ReleaseDate = null>(
		albumId: string,
		knownReleaseDate: KnownDate | null = null,
		usePlaylistApi = false,
		knownAlbumName: string | null = null
	) {
		const { GraphQL } = Spicetify
		const albumUri = `spotify:album:${albumId}`
		const albumNameFallback = (knownAlbumName ?? '') || 'Unknown Album'

		function formatTrack({
			uri,
			uid,
			name,
			albumName,
			artists,
			images,
			releaseDate,
			durationMs,
			playcount,
			trackNumber,
			discNumber,
			explicit,
			isPlayable,
			fromGraphQL,
		}: AlbumTrackOptions<KnownDate>) {
			const playback = {
				trackNumber,
				discNumber,
				explicit,
				isPlayable,
				is_playable: isPlayable,
			}

			return {
				uri,
				uid,
				name,
				songTitle: name,
				albumUri,
				albumName,
				artistUris: artists.map((artist) => artist.uri),
				allArtists: artists.map((artist) => artist.name).join(', '),
				artistName: artists[0]?.name,
				durationMilis: durationMs,
				durationMs,
				playcount,
				playCount: playcount > 0 ? playcount : 'N/A',
				...(fromGraphQL ? { _playCountFromGql: true } : {}),
				popularity: null,
				releaseDate,
				addedAt: null,
				...playback,
				track: {
					album: {
						id: albumId,
						name: albumName,
						release_date: releaseDate,
						images,
					},
					name,
					duration_ms: durationMs,
					id: Spicetify.URI.isLocal(uri) ? uri : uri.split(':')[2],
					artists,
					external_ids: {},
					...playback,
				},
			}
		}

		async function fetchAlbumTracksPlaylistAPI() {
			const contents = await withAlbumTimeout(
				Spicetify.Platform.PlaylistAPI.getContents(albumUri)
			)
			if (!contents?.items) {
				throw new Error('PlaylistAPI getContents failed or returned no items')
			}

			const items = contents.items.filter((item): item is PlaylistAlbumItem => {
				if (item == null) throw new Error('PlaylistAPI returned an empty item')
				return item.type === 'track'
			})
			if (items.length === 0) throw new Error('PlaylistAPI returned 0 tracks')

			const releaseDate = (knownReleaseDate ?? '') || null
			return items.map((item) => {
				const artists = item.artists.map((artist) => ({
					name: artist.name,
					uri: artist.uri,
					id: artist.uri ? artist.uri.split(':')[2] : null,
				}))
				const duration = item.duration
				const durationMs =
					(typeof duration === 'number' ? 0 : (duration?.milliseconds ?? 0)) ||
					0
				const images = item.album?.images

				return formatTrack({
					uri: item.uri,
					uid: (item.uid ?? '') || null,
					name: item.name,
					albumName: (item.album?.name ?? '') || albumNameFallback,
					artists,
					images: images
						? images.map((img) => ({ url: formatImageUrl(img.url) }))
						: [],
					releaseDate,
					durationMs,
					playcount: 0,
					trackNumber:
						(item.trackNumber ?? 0) ||
						parseInt(String(item.album?.trackNumber), 10) ||
						0,
					discNumber:
						(item.discNumber ?? 0) ||
						parseInt(String(item.album?.discNumber), 10) ||
						1,
					explicit: Boolean(item.isExplicit) || item.explicit,
					isPlayable:
						item.isPlayable ??
						item.playable ??
						item.playability?.playable ??
						true,
				})
			})
		}

		async function fetchAlbumTracksGQL() {
			const response = await withAlbumTimeout(
				GraphQL.Request<AlbumQueryData<GraphQLAlbumTrack>>(
					GraphQL.Definitions.queryAlbumTracks,
					{
						uri: albumUri,
						offset: 0,
						limit: 500,
						locale: 'en',
					}
				)
			)

			const album = response?.data?.albumUnion
			if (!album) throw new Error('GraphQL Album fetch failed')
			const items = getAlbumItems(album)
			if (!items) throw new Error('GraphQL Album fetch failed')

			const releaseDate =
				(knownReleaseDate ?? '') ||
				(album.date?.isoString ?? '') ||
				album.date?.year?.toString()
			const albumName = (album.name ?? '') || albumNameFallback

			return items.map(({ track }) => {
				if (!track) {
					throw new Error('GraphQL Album fetch returned an empty track')
				}
				const artists = track.artists.items.map((artist) => ({
					name: artist.profile.name,
					uri: artist.uri,
					id: artist.uri ? artist.uri.split(':')[2] : null,
				}))

				return formatTrack({
					uri: track.uri,
					uid: null,
					name: track.name,
					albumName,
					artists,
					images:
						album.coverArt?.sources?.map((source) => ({ url: source.url })) ??
						[],
					releaseDate,
					durationMs: track.duration.totalMilliseconds,
					playcount: track.playcount
						? parseInt(String(track.playcount), 10)
						: 0,
					trackNumber: parseInt(String(track.trackNumber), 10) || 0,
					discNumber: parseInt(String(track.discNumber), 10) || 1,
					explicit: Boolean(track.isExplicit) || track.explicit,
					isPlayable:
						track.playability?.playable ??
						track.is_playable ??
						track.isPlayable ??
						true,
					fromGraphQL: true,
				})
			})
		}

		const playlist = { name: 'PlaylistAPI', fetch: fetchAlbumTracksPlaylistAPI }
		const graphQL = { name: 'GraphQL', fetch: fetchAlbumTracksGQL }
		const [primary, fallback] = usePlaylistApi
			? [playlist, graphQL]
			: [graphQL, playlist]
		try {
			return await primary.fetch()
		} catch (error) {
			console.warn(
				`[BoxsMix] ${primary.name} fetch failed for ${albumId}, falling back to ${fallback.name}:`,
				error
			)
			try {
				return await fallback.fetch()
			} catch {
				return []
			}
		}
	}

	async function fetchAlbumData(
		albumId: string,
		isCancelled: () => boolean
	): Promise<AlbumData> {
		const { Locale, GraphQL } = Spicetify
		const retries = 3
		let retryDelay = 1000

		for (let attempt = 1; ; attempt++) {
			if (isCancelled()) return { playCounts: [], releaseDate: null }
			try {
				if (!Locale) throw new Error('Spotify Locale API is unavailable')
				const response = await withAlbumTimeout(
					GraphQL.Request<AlbumQueryData<AlbumTrackFields>>(
						GraphQL.Definitions.getAlbum,
						{
							uri: `spotify:album:${albumId}`,
							locale: Locale.getLocale(),
							offset: 0,
							limit: 500,
						}
					)
				)

				if (isCancelled()) return { playCounts: [], releaseDate: null }

				const album = response?.data?.albumUnion
				if (!album) {
					if (
						response?.data &&
						(!Array.isArray(response.errors) || response.errors.length === 0)
					) {
						const empty = { playCounts: [], releaseDate: null }
						albumCache.set(albumId, empty)
						return empty
					}
					throw new Error(`No albumUnion in response for album ID: ${albumId}`)
				}

				const date = album.date
				const rawDate =
					(date?.isoString ?? '') || (date?.year ? date.year.toString() : '')
				const timestamp = new Date(rawDate).getTime()
				const releaseDate = Number.isFinite(timestamp) ? timestamp : null
				const albumTracks: Array<CachedAlbumTrack> = []
				const entriesToSave: Array<{
					key: string
					val: { date: number; trackNumber: number; discNumber: number }
				}> = []

				for (const { track } of getAlbumItems(album) ?? []) {
					if (!track) continue
					const trackPosition =
						(track.trackNumber ?? '') || (track.track_number ?? '')
					const discPosition =
						(track.discNumber ?? '') || (track.disc_number ?? '')
					const trackNumber = parseInt(String(trackPosition), 10) || 0
					const discNumber = parseInt(String(discPosition), 10) || 1
					const playcount = parseInt(String(track.playcount), 10) || 0
					const trackId = track.uri.split(':')[2]

					if (releaseDate !== null) {
						entriesToSave.push({
							key: trackId,
							val: { date: releaseDate, trackNumber, discNumber },
						})
						setExtraColMem('releaseDates', trackId, releaseDate)
					}

					albumTracks.push({
						uri: track.uri,
						name: track.name,
						trackNumber,
						discNumber,
						playcount,
						releaseDate,
					})
				}

				if (entriesToSave.length > 0) {
					void idb
						.setMany?.('releaseDates', entriesToSave)
						.catch(() => undefined)
				}

				const data = { playCounts: albumTracks, releaseDate }
				albumCache.set(albumId, data)
				return data
			} catch (error) {
				if (attempt >= retries || isCancelled()) throw error
				await wait(retryDelay)
				retryDelay *= 2
			}
		}
	}

	async function getUnifiedAlbumData(
		albumId: string,
		isCancelled = () => false
	) {
		const cached = albumCache.get(albumId)
		if (cached) return cached

		let request = inFlightAlbumRequests.get(albumId)
		if (!request) {
			request = fetchAlbumData(albumId, isCancelled)
			inFlightAlbumRequests.set(albumId, request)
		}

		const clearRequest = () => {
			if (inFlightAlbumRequests.get(albumId) === request) {
				inFlightAlbumRequests.delete(albumId)
			}
		}
		try {
			const data = await request
			setTimeout(clearRequest, 500)
			return data
		} catch (error) {
			clearRequest()
			console.error(`Final failure for unified album ID ${albumId}:`, error)
			return { playCounts: [], releaseDate: null }
		}
	}

	async function getPlayCountsForAlbum(
		albumId: string,
		isCancelled?: () => boolean
	) {
		const data = await getUnifiedAlbumData(albumId, isCancelled)
		return data.playCounts
	}

	async function getReleaseDatesForAlbum(albumId: string) {
		const data = await getUnifiedAlbumData(albumId)
		return data.releaseDate
	}

	return {
		getAlbumTracks,
		getPlayCountsForAlbum,
		getReleaseDatesForAlbum,
		getCachedAlbumTrack: (albumId: string, uri: string) =>
			albumCache.get(albumId)?.playCounts.find((track) => track.uri === uri),
	}
}
