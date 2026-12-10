import { afterEach, expect, test, vi } from 'vite-plus/test'
import { createArtistGenreRead } from '../../src/library/artist-genres.ts'
import { requestBackend } from '../../src/library/backend.ts'
import { createBoxsmixCache } from '../../src/library/cache.ts'
import { createExtraColumnMetadataCache } from '../../src/library/extra-columns/metadata-cache.ts'
import { createGenreCatalog } from '../../src/library/genres/catalog.ts'
import { createNativeTrackGenres } from '../../src/library/genres/native-track.ts'
import { createGenreProviders } from '../../src/library/genres/providers.ts'
import { createQueueGenrePrefetch } from '../../src/library/genres/queue-prefetch.ts'
import { createTrackGenres } from '../../src/library/genres/track-genres.ts'
import { createAlbumMetadata } from '../../src/library/metadata/album.ts'
import { createPlayCounts } from '../../src/library/metadata/play-counts.ts'
import { createReleaseDates } from '../../src/library/metadata/release-dates.ts'
import type {
	BoxsmixStoreValues,
	GenreSources,
} from '../../src/library/models.ts'
import type { BoxsmixHost } from '../../src/spotify/host.ts'
import { createSpotifyMetadataClient } from '../../src/spotify/metadata/client.ts'
import {
	extractAlbumMetadataFromExtKind9,
	extractCoreMetadataFromExtKind10,
} from '../../src/spotify/metadata/entities.ts'
import type {
	MetadataClient,
	MetadataEntityExtension,
} from '../../src/spotify/metadata/types.ts'
import { writeVarint } from '../../src/spotify/protobuf.ts'

vi.mock('../../src/library/backend.ts', () => ({
	boxsmixApi: 'https://metadata.example',
	requestBackend: vi.fn(),
}))

afterEach(() => {
	vi.mocked(requestBackend).mockReset()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

const trackId = '0000000000000000000001'
const secondId = '0000000000000000000002'
const thirdId = '0000000000000000000003'
const trackUri = 'spotify:track:' + trackId
const secondUri = 'spotify:track:' + secondId
const thirdUri = 'spotify:track:' + thirdId
const isrc = 'TEST00000001'
const albumId = 'fixture-album'
const track = { uri: trackUri, albumId, artists: [{ name: 'Artist' }] }

function setup() {
	const idb = createBoxsmixCache<BoxsmixStoreValues>()
	const columns = createExtraColumnMetadataCache()
	const isLocal = (uri: string) => uri.startsWith('spotify:local:')
	const Spicetify: BoxsmixHost = {
		React: {},
		ReactDOM: {},
		Player: {},
		URI: {
			fromString: () => null,
			isLocal,
			isLocalTrack: isLocal,
			isPlaylistV1OrV2: () => false,
			isArtist: () => false,
			isAlbum: () => false,
			Type: {},
		},
		GraphQL: { Definitions: { getAlbum: 'album-query' }, Request: vi.fn() },
		Locale: { getLocale: () => 'en' },
		Platform: {
			PlaylistAPI: {},
			AuthorizationAPI: { _state: { token: { accessToken: 'fixture-token' } } },
		},
		LocalStorage: { get: () => null, set: vi.fn(), remove: vi.fn() },
		PopupModal: { display: vi.fn(), hide: vi.fn() },
		showNotification: vi.fn(),
	}
	return { idb, columns, Spicetify, setExtraColMem: columns.set }
}

function entityResponse(
	kind: number,
	...entityExtension: Array<MetadataEntityExtension>
) {
	return { extension: [{ extensionKind: kind, entityExtension }] }
}

function lengthDelimited(field: number, payload: ReadonlyArray<number>) {
	return [
		...writeVarint(field * 8 + 2),
		...writeVarint(payload.length),
		...payload,
	]
}

const techno = new Uint8Array(
	lengthDelimited(
		1,
		lengthDelimited(1, [...new TextEncoder().encode('techno')])
	)
)
const genre = (entityUri: string) => ({
	entityUri,
	extensionData: { value: techno },
})

test('recovers the single-track genre read after the client loads and shares the request', async () => {
	const fetch = vi.fn<MetadataClient['fetch']>()
	fetch.mockResolvedValue(entityResponse(6, genre(trackUri)))
	let client: MetadataClient | null = null
	const { fetchNativeSpotifyTrackGenres } = createNativeTrackGenres(
		() => client
	)

	expect(await fetchNativeSpotifyTrackGenres(trackUri)).toEqual([])
	client = { fetch }
	const result = await Promise.all([
		fetchNativeSpotifyTrackGenres(trackUri),
		fetchNativeSpotifyTrackGenres(trackUri),
	])
	expect(result).toEqual([
		[{ name: 'techno', score: 0.5, categories: [] }],
		[{ name: 'techno', score: 0.5, categories: [] }],
	])
	expect(fetch).toHaveBeenCalledTimes(1)
})

function genreFetcher(
	fixture: ReturnType<typeof setup>,
	fetch: MetadataClient['fetch'],
	sources: GenreSources
) {
	return createTrackGenres({
		Spicetify: fixture.Spicetify,
		idb: fixture.idb,
		providers: createGenreProviders(fixture.idb),
		catalog: createGenreCatalog({ matchAllGenres: false }),
		fetchNativeSpotifyTrackGenresBatch: createNativeTrackGenres(() => ({
			fetch,
		})).fetchNativeSpotifyTrackGenresBatch,
		fetchCoreMetadataBatch: (uris) =>
			Promise.resolve(new Map(uris.map((uri) => [uri, { isrc }]))),
		fetchInternalTrackMetadata: () => Promise.resolve(null),
		getGenreFilterSources: () => ({ ...sources }),
		setProgress: vi.fn(),
	})
}

test('retries failed and omitted genre reads while caching confirmed empty results', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {})
	const fetch = vi
		.fn<MetadataClient['fetch']>()
		.mockRejectedValueOnce(new Error('Temporary outage'))
		.mockResolvedValueOnce(
			entityResponse(
				6,
				{ entityUri: trackUri, header: { statusCode: 503 } },
				{ entityUri: secondUri, header: { statusCode: 404 } }
			)
		)
		.mockResolvedValue(entityResponse(6, genre(trackUri), genre(thirdUri)))
	const fetchGenres = genreFetcher(setup(), fetch, { spotify_track: true })
	const tracks = [track, { uri: secondUri }, { uri: thirdUri }]

	expect((await fetchGenres(tracks)).trackGenreMap.get(trackUri)).toEqual([])
	expect((await fetchGenres(tracks)).trackGenreMap.get(trackUri)).toEqual([])
	expect((await fetchGenres(tracks)).trackGenreMap.get(trackUri)).toEqual([
		expect.objectContaining({ name: 'techno', source: 'spotify_track' }),
	])
	await fetchGenres(tracks)
	expect(fetch).toHaveBeenCalledTimes(3)
	expect(fetch).toHaveBeenLastCalledWith({
		extensionQuery: [{ extensionKind: 6, entityUri: [trackUri, thirdUri] }],
	})
})

test('keeps native genre reads isolated between tracks that share an ISRC', async () => {
	vi.mocked(requestBackend).mockImplementation((url) =>
		Promise.resolve(
			Response.json(
				String(url).includes('/providers/deezer') ? { isNotFound: true } : {}
			)
		)
	)
	const fetch = vi
		.fn<MetadataClient['fetch']>()
		.mockResolvedValueOnce(entityResponse(6, genre(trackUri)))
		.mockResolvedValueOnce(
			entityResponse(6, {
				entityUri: secondUri,
				header: { statusCode: 503 },
			})
		)
		.mockResolvedValueOnce(entityResponse(6, genre(secondUri)))
	const fetchGenres = genreFetcher(setup(), fetch, {
		spotify_track: true,
		deezer: true,
	})
	const secondTrack = { ...track, uri: secondUri }
	const first = await fetchGenres([track])
	expect(first.rawTrackGenres.get(trackUri)?.spotify_track_genres).toEqual([
		'techno',
	])

	const failed = await fetchGenres([secondTrack])
	expect(failed.trackGenreMap.get(secondUri)).toEqual([])
	expect(
		failed.rawTrackGenres.get(secondUri)?._spotify_track_genre_scores
	).toBeNull()

	const recovered = await fetchGenres([secondTrack])
	expect(recovered.rawTrackGenres.get(secondUri)?.spotify_track_genres).toEqual(
		['techno']
	)
	expect(fetch).toHaveBeenCalledTimes(3)
})

test.each([false, true])(
	'finishes the Deezer scan after HTTP 503s, with recovery enabled = %s',
	async (recovers) => {
		vi.useFakeTimers()
		let requests = 0
		let gatewayRecovered = false
		vi.mocked(requestBackend).mockImplementation((url) => {
			if (!String(url).includes('/providers/deezer')) {
				return Promise.resolve(Response.json({}))
			}
			requests++
			return Promise.resolve(
				gatewayRecovered
					? Response.json({ isNotFound: true })
					: recovers && requests > 1
						? Response.json({ data: { genres: { data: [{ name: 'house' }] } } })
						: new Response(null, { status: 503 })
			)
		})
		const fetch = vi
			.fn<MetadataClient['fetch']>()
			.mockResolvedValue(entityResponse(6, genre(trackUri)))
		const fetchGenres = genreFetcher(setup(), fetch, {
			spotify_track: true,
			deezer: true,
		})
		const complete = vi.fn()
		const scan = fetchGenres([track]).then((result) => {
			complete()
			return result
		})

		await vi.advanceTimersByTimeAsync(4999)
		expect(requests).toBe(1)
		expect(complete).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(100_000)
		expect(complete).toHaveBeenCalledTimes(1)
		expect(requests).toBe(recovers ? 2 : 10)
		const result = await scan
		expect(result.rawTrackGenres.get(trackUri)?._deezer_checked).toBe(recovers)
		expect(result.rawTrackGenres.get(trackUri)?.deezer_genres).toEqual(
			recovers ? ['house'] : []
		)
		expect(result.trackGenreMap.get(trackUri)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: 'techno', source: 'spotify_track' }),
			])
		)
		if (!recovers) {
			gatewayRecovered = true
			const reopened = fetchGenres([track])
			await vi.advanceTimersByTimeAsync(1000)
			const retry = await reopened
			expect(requests).toBe(11)
			expect(retry.rawTrackGenres.get(trackUri)?._deezer_checked).toBe(true)
			expect(retry.rawTrackGenres.get(trackUri)?.deezer_genres).toEqual([])

			await fetchGenres([track])
			expect(requests).toBe(11)
		}
	}
)

const displayPrefetch = { shouldPrefetchDisplayGenres: true }

test('prefetches new tracks behind a warm head by track ID when ISRCs are absent', async () => {
	const { idb, Spicetify } = setup()
	const providers = createGenreProviders(idb)
	const sync = vi
		.spyOn(providers, 'syncReadFromTurso')
		.mockImplementation(async ({ trackIds }) => {
			const rows = trackIds.map(
				(id) => ['spotify:track:' + id, { deezer_genres: ['techno'] }] as const
			)
			return {
				artists: createArtistGenreRead(false, false),
				tracksByIsrc: new Map(),
				tracksById: Object.assign(new Map(rows), {
					_queriedKeys: new Set(rows.map(([uri]) => uri)),
				}),
			}
		})
	const queue = createQueueGenrePrefetch({
		Spicetify,
		idb,
		providers,
		fetchCoreMetadataBatch: () => Promise.resolve(new Map()),
		getBlacklistSources: () => ({}),
		getDisplaySources: () => ({ deezer: true }),
	})

	await queue.prefetchQueueTursoCache(
		[{ uri: trackUri }, { uri: secondUri }],
		displayPrefetch
	)
	expect(sync).toHaveBeenCalledWith(
		expect.objectContaining({ trackIds: [trackId, secondId] })
	)
	await queue.prefetchQueueTursoCache(
		[{ uri: trackUri }, { uri: thirdUri }],
		displayPrefetch
	)
	expect(sync).toHaveBeenLastCalledWith(
		expect.objectContaining({ trackIds: [thirdId] })
	)
	expect(
		providers.tursoPrefetchedTrackCache.get(thirdUri)?.deezer_genres
	).toEqual(['techno'])
})

test('an in-flight prefetch cannot warm the queue for a later source selection', async () => {
	const { idb, Spicetify } = setup()
	const providers = createGenreProviders(idb)
	const makeSyncResult = (everyNoise: boolean) => {
		const artists = createArtistGenreRead(everyNoise, !everyNoise)
		artists.queriedIds.add('artist')
		return { artists, tracksById: new Map(), tracksByIsrc: new Map() }
	}
	let finishFirst: () => void
	const firstResult = new Promise<ReturnType<typeof makeSyncResult>>(
		(resolve) => {
			finishFirst = () => resolve(makeSyncResult(false))
		}
	)
	const sync = vi
		.spyOn(providers, 'syncReadFromTurso')
		.mockReturnValueOnce(firstResult)
		.mockResolvedValue(makeSyncResult(true))
	let sources: GenreSources = { spotify_artist: true }
	const queue = createQueueGenrePrefetch({
		Spicetify,
		idb,
		providers,
		fetchCoreMetadataBatch: () => Promise.resolve(new Map()),
		getBlacklistSources: () => ({}),
		getDisplaySources: () => sources,
	})
	const queued = [{ uri: trackUri, artists: [{ id: 'artist' }] }]

	const beforeReset = queue.prefetchQueueTursoCache(queued, displayPrefetch)
	expect(sync).toHaveBeenCalledWith(
		expect.objectContaining({ includeSpotify: true })
	)
	sources = { everynoise_artist: true }
	queue.clearQueueGenrePrefetch()
	finishFirst()
	await beforeReset

	await queue.prefetchQueueTursoCache(queued, displayPrefetch)
	expect(sync).toHaveBeenCalledTimes(2)
	expect(sync).toHaveBeenLastCalledWith(
		expect.objectContaining({ includeEveryNoise: true })
	)
})

test.each<HeadersInit>([
	{ Accept: 'application/json', authorization: 'caller' },
	new Headers({ Accept: 'application/json', authorization: 'caller' }),
	[
		['Accept', 'application/json'],
		['authorization', 'caller'],
	],
])(
	'merges authorization into the caller’s headers',
	async (originalHeaders) => {
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockResolvedValue(Response.json({}))
		vi.stubGlobal('fetch', fetch)
		const { fetchWithSpotifyAuth } = createSpotifyMetadataClient(
			setup().Spicetify
		)

		await fetchWithSpotifyAuth('https://spotify.example/metadata', {
			headers: originalHeaders,
		})

		const headers = new Headers(fetch.mock.calls[0][1]?.headers)
		expect(headers.get('Accept')).toBe('application/json')
		expect(headers.get('Authorization')).toBe('Bearer fixture-token')
		expect(new Headers(originalHeaders).get('Authorization')).toBe('caller')
	}
)

test.each([false, true])(
	'caches cold play counts, with native zero = %s',
	async (nativeZero) => {
		const fixture = setup()
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		const fetch = vi.fn<MetadataClient['fetch']>().mockResolvedValue(
			entityResponse(185, {
				entityUri: trackUri,
				extensionData: { value: Uint8Array.of(24, 0) },
			})
		)
		const getPlayCountsForAlbum = vi
			.fn()
			.mockResolvedValue([{ uri: trackUri, playcount: 42 }])
		const playCounts = createPlayCounts({
			...fixture,
			getMetadataClient: () => (nativeZero ? { fetch } : null),
			getPlayCountsForAlbum,
		})
		const count = nativeZero ? 0 : 42

		expect(await playCounts.enrichTracksWithPlayCounts([track])).toEqual([
			expect.objectContaining({ playCount: count }),
		])
		expect(fixture.columns.get('playCounts', trackId)).toBe(count)
		expect(getPlayCountsForAlbum).toHaveBeenCalledTimes(nativeZero ? 0 : 1)
	}
)

test.each([false, true])(
	'uses the album date and disc number, with a warm album = %s',
	async (warmAlbum) => {
		vi.useFakeTimers()
		const fixture = setup()
		const releaseDate = Date.UTC(2017, 3, 2)
		const request = vi
			.mocked(fixture.Spicetify.GraphQL.Request)
			.mockResolvedValue({
				data: {
					albumUnion: {
						date: { isoString: '2017-04-02' },
						tracksV2: {
							items: [
								{ track: { uri: trackUri, trackNumber: 5, discNumber: 2 } },
							],
						},
					},
				},
			})
		const albums = createAlbumMetadata(fixture)
		if (warmAlbum) await albums.getReleaseDatesForAlbum(albumId)
		const getReleaseDatesForAlbum = vi.fn(albums.getReleaseDatesForAlbum)
		const releaseDates = createReleaseDates({
			...fixture,
			getReleaseDatesForAlbum,
			getCachedAlbumTrack: albums.getCachedAlbumTrack,
			getCleanTitle: (title) => title,
			fetchCoreMetadataBatch: () => Promise.resolve(new Map()),
			fetchInternalTrackMetadata: () => Promise.resolve(null),
			fetchInternalTrackMetadataHttp: () => Promise.resolve(null),
			searchTracks: () => Promise.resolve({ tracks: { items: [] } }),
			fetchPlayCountsBatchNew: () => Promise.resolve(new Map()),
		})

		expect(
			await releaseDates.getTrackDetailsWithReleaseDate(track)
		).toMatchObject({
			releaseDate,
			discNumber: 2,
			trackNumber: 5,
		})
		expect(getReleaseDatesForAlbum).toHaveBeenCalledTimes(warmAlbum ? 0 : 1)
		expect(request).toHaveBeenCalledTimes(1)
	}
)

test('cleans up the album request after a cancellation callback throws', async () => {
	vi.useFakeTimers()
	vi.spyOn(console, 'error').mockImplementation(() => {})
	const fixture = setup()
	const request = vi
		.mocked(fixture.Spicetify.GraphQL.Request)
		.mockResolvedValue({ data: {} })
	const albums = createAlbumMetadata(fixture)

	expect(
		await albums.getPlayCountsForAlbum(albumId, () => {
			throw new Error('cancel callback failed')
		})
	).toEqual([])
	await vi.advanceTimersByTimeAsync(501)
	expect(await albums.getReleaseDatesForAlbum(albumId)).toBeNull()
	expect(request).toHaveBeenCalledTimes(1)
})

test('preserves track and album image-group aggregation and sort order', () => {
	const image = (hexByte: number, width: number) =>
		lengthDelimited(1, [
			...lengthDelimited(1, [hexByte]),
			24,
			...writeVarint(width * 2),
			32,
			...writeVarint(200),
		])
	const groups = [
		...lengthDelimited(17, image(0x01, 500)),
		...lengthDelimited(17, [...image(0x02, 120), ...image(0x03, 300)]),
	]
	const sources = [
		{ url: 'https://i.scdn.co/image/01', width: 500, height: 100 },
		{ url: 'https://i.scdn.co/image/03', width: 300, height: 100 },
		{ url: 'https://i.scdn.co/image/02', width: 120, height: 100 },
	]
	expect(
		extractCoreMetadataFromExtKind10(lengthDelimited(3, groups)).album.images
	).toEqual(sources.slice(1))
	expect(extractAlbumMetadataFromExtKind9(groups).images).toEqual(sources)
})
