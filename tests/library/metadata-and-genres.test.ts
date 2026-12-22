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
import { createAudioStats } from '../../src/library/metadata/audio-stats.ts'
import { getAudioStatsCacheKey } from '../../src/library/metadata/cache.ts'
import { createColorMetadata } from '../../src/library/metadata/colors.ts'
import { createCoreMetadata } from '../../src/library/metadata/core.ts'
import { createPlayCounts } from '../../src/library/metadata/play-counts.ts'
import { createReleaseDates } from '../../src/library/metadata/release-dates.ts'
import { createTrackDetails } from '../../src/library/metadata/track-details.ts'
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
vi.mock('colorthief', () => ({
	getPaletteSync: () => [{ rgb: () => ({ r: 200, g: 100, b: 50 }) }],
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
	const request = vi.fn<() => Promise<unknown>>()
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
		GraphQL: { Definitions: { getAlbum: 'album-query' }, Request: request },
		Locale: { getLocale: () => 'en' },
		Platform: {
			PlaylistAPI: {},
			AuthorizationAPI: { _state: { token: { accessToken: 'fixture-token' } } },
		},
		LocalStorage: { get: () => null, set: vi.fn(), remove: vi.fn() },
		PopupModal: { display: vi.fn(), hide: vi.fn() },
		showNotification: vi.fn(),
	}
	return { idb, columns, Spicetify, request, setExtraColMem: columns.set }
}

function entityResponse(
	kind: number,
	...entityExtension: Array<MetadataEntityExtension>
) {
	return { extension: [{ extensionKind: kind, entityExtension }] }
}

test('Automix keeps zero energy from cache and batches only the missing audio attributes', async () => {
	const fixture = setup()
	vi.spyOn(fixture.idb, 'getMany').mockResolvedValue(
		new Map([[getAudioStatsCacheKey(trackId), { stats: { energy: 0 } }]])
	)
	const fetch = vi.fn<MetadataClient['fetch']>().mockResolvedValue(
		entityResponse(
			222,
			...[secondUri, thirdUri].map((entityUri) => ({
				entityUri,
				extensionData: {
					value: Buffer.from('090000000000005e4021000000000000e83f', 'hex'),
				},
			}))
		)
	)
	const fetchWithSpotifyAuth = vi.fn()
	const { getMixEnergy } = createAudioStats({
		...fixture,
		getMetadataClient: () => ({ fetch }),
		fetchWithSpotifyAuth,
	})
	expect(await getMixEnergy([trackId, secondId, thirdId])).toEqual(
		new Map([
			[trackId, 0],
			[secondId, 0.75],
			[thirdId, 0.75],
		])
	)
	expect(fetch).toHaveBeenCalledExactlyOnceWith({
		extensionQuery: [{ extensionKind: 222, entityUri: [secondUri, thirdUri] }],
	})
	expect(fetchWithSpotifyAuth).not.toHaveBeenCalled()
})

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
	vi.spyOn(console, 'warn').mockImplementation(() => undefined)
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
		expect(result.deezerIncomplete).toBe(!recovers)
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
			expect(retry.deezerIncomplete).toBe(false)
			expect(requests).toBe(11)
			expect(retry.rawTrackGenres.get(trackUri)?._deezer_checked).toBe(true)
			expect(retry.rawTrackGenres.get(trackUri)?.deezer_genres).toEqual([])

			await fetchGenres([track])
			expect(requests).toBe(11)
		}
	}
)

test('keeps the Deezer gateway active across intermittent HTTP failures', async () => {
	vi.useFakeTimers()
	let requests = 0
	vi.mocked(requestBackend).mockImplementation((url) => {
		if (!String(url).includes('/providers/deezer')) {
			return Promise.resolve(Response.json({}))
		}
		requests++
		return Promise.resolve(
			requests % 2 === 1
				? new Response(null, { status: 503 })
				: Response.json({ isNotFound: true })
		)
	})
	const fetch = vi
		.fn<MetadataClient['fetch']>()
		.mockResolvedValue(entityResponse(6))
	const fetchGenres = genreFetcher(setup(), fetch, { deezer: true })
	const tracks = Array.from({ length: 12 }, (_, index) => ({
		...track,
		uri: `spotify:track:${String(index + 1).padStart(22, '0')}`,
	}))
	const scan = fetchGenres(tracks)
	await vi.advanceTimersByTimeAsync(180_000)
	const result = await scan
	expect(requests).toBe(24)
	expect(result.deezerIncomplete).toBe(false)
	expect(
		tracks.every((item) => result.rawTrackGenres.get(item.uri)?._deezer_checked)
	).toBe(true)
})

const displayPrefetch = { shouldPrefetchDisplayGenres: true }

function deferred<Value>() {
	let resolve!: (value: Value) => void
	const promise = new Promise<Value>((complete) => {
		resolve = complete
	})
	return { promise, resolve }
}

test('prefetches new tracks behind a warm head by track ID when ISRCs are absent', async () => {
	const { idb, Spicetify } = setup()
	const providers = createGenreProviders(idb)
	const sync = vi
		.spyOn(providers, 'syncReadFromTurso')
		.mockImplementation((options) => {
			const rows = new Map<string, { deezer_genres: Array<string> }>()
			for (const id of options?.trackIds ?? []) {
				if (id) rows.set('spotify:track:' + id, { deezer_genres: ['techno'] })
			}
			return Promise.resolve({
				artists: createArtistGenreRead(false, false),
				tracksByIsrc: new Map(),
				tracksById: Object.assign(rows, {
					_queriedKeys: new Set(rows.keys()),
				}),
			})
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
	const firstResult = deferred<ReturnType<typeof makeSyncResult>>()
	const sync = vi
		.spyOn(providers, 'syncReadFromTurso')
		.mockReturnValueOnce(firstResult.promise)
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
	firstResult.resolve(makeSyncResult(false))
	await beforeReset

	await queue.prefetchQueueTursoCache(queued, displayPrefetch)
	expect(sync).toHaveBeenCalledTimes(2)
	expect(sync).toHaveBeenLastCalledWith(
		expect.objectContaining({ includeEveryNoise: true })
	)
})

test.each([false, true])(
	'retains the newer prefetched row when an older miss arrives (source reset: %s)',
	async (reset) => {
		const { idb, Spicetify } = setup()
		const providers = createGenreProviders(idb)
		const row = { deezer_genres: ['techno'] }
		const makeResult = (rows: Map<string, typeof row>) => ({
			artists: createArtistGenreRead(false, false),
			tracksByIsrc: new Map(),
			tracksById: Object.assign(rows, { _queriedKeys: new Set([trackUri]) }),
		})
		const oldMiss = deferred<ReturnType<typeof makeResult>>()
		const sync = vi
			.spyOn(providers, 'syncReadFromTurso')
			.mockReturnValueOnce(oldMiss.promise)
			.mockResolvedValue(makeResult(new Map([[trackUri, row]])))
		const queue = createQueueGenrePrefetch({
			Spicetify,
			idb,
			providers,
			fetchCoreMetadataBatch: () => Promise.resolve(new Map()),
			getBlacklistSources: () => ({}),
			getDisplaySources: () => ({ deezer: true }),
		})
		const old = queue.prefetchQueueTursoCache([track], displayPrefetch)
		await vi.waitFor(() => expect(sync).toHaveBeenCalledOnce())
		if (reset) queue.clearQueueGenrePrefetch()
		await queue.prefetchQueueTursoCache([track], displayPrefetch)
		oldMiss.resolve(makeResult(new Map()))
		await old
		expect(providers.tursoPrefetchedTrackCache.get(trackUri)).toBe(row)
	}
)

test.each([trackUri, secondUri])(
	'keeps a newer ISRC lookup ahead of delayed core metadata for %s',
	async (newerUri) => {
		const { idb, Spicetify } = setup()
		const providers = createGenreProviders(idb)
		const tags = { deezer_genres: ['techno'] }
		const makeResult = (rows: Map<string, typeof tags>) => ({
			artists: createArtistGenreRead(false, false),
			tracksByIsrc: Object.assign(rows, { _queriedKeys: new Set([isrc]) }),
			tracksById: new Map(),
		})
		const metadata = deferred<Map<string, { isrc: string }>>()
		const newerResult = deferred<ReturnType<typeof makeResult>>()
		const sync = vi
			.spyOn(providers, 'syncReadFromTurso')
			.mockReturnValueOnce(newerResult.promise)
			.mockResolvedValue(makeResult(new Map()))
		const queue = createQueueGenrePrefetch({
			Spicetify,
			idb,
			providers,
			fetchCoreMetadataBatch: () => metadata.promise,
			getBlacklistSources: () => ({}),
			getDisplaySources: () => ({ deezer: true }),
		})

		const older = queue.prefetchQueueTursoCache([track], displayPrefetch)
		const newer = queue.prefetchQueueTursoCache(
			[{ uri: newerUri, metadata: { isrc } }],
			displayPrefetch
		)
		await vi.waitFor(() => expect(sync).toHaveBeenCalledOnce())
		metadata.resolve(new Map([[trackUri, { isrc }]]))
		await older
		newerResult.resolve(makeResult(new Map([[isrc, tags]])))
		await newer

		expect(providers.tursoPrefetchedTrackCache.get(isrc)).toBe(tags)
	}
)

test('reserves newly discovered ISRCs before reading the Deezer cache', async () => {
	const { idb, Spicetify } = setup()
	const providers = createGenreProviders(idb)
	const row = { deezer_genres: ['techno'] }
	const makeResult = (rows: Map<string, typeof row>) => ({
		artists: createArtistGenreRead(false, false),
		tracksByIsrc: Object.assign(rows, { _queriedKeys: new Set([isrc]) }),
		tracksById: new Map(),
	})
	const olderResult = deferred<ReturnType<typeof makeResult>>()
	const cacheRead = deferred<Map<string, Array<string>>>()
	const getMany = vi
		.spyOn(idb, 'getMany')
		.mockResolvedValueOnce(new Map())
		.mockReturnValueOnce(cacheRead.promise)
	const sync = vi
		.spyOn(providers, 'syncReadFromTurso')
		.mockReturnValueOnce(olderResult.promise)
		.mockResolvedValue(makeResult(new Map([[isrc, row]])))
	const queue = createQueueGenrePrefetch({
		Spicetify,
		idb,
		providers,
		fetchCoreMetadataBatch: () =>
			Promise.resolve(new Map([[secondUri, { isrc }]])),
		getBlacklistSources: () => ({}),
		getDisplaySources: () => ({ deezer: true }),
	})
	const older = queue.prefetchQueueTursoCache(
		[{ uri: trackUri, metadata: { isrc } }],
		displayPrefetch
	)
	await vi.waitFor(() => expect(sync).toHaveBeenCalledOnce())
	const newer = queue.prefetchQueueTursoCache(
		[{ uri: secondUri }],
		displayPrefetch
	)
	await vi.waitFor(() =>
		expect(getMany).toHaveBeenNthCalledWith(2, 'deezerGenres', [isrc])
	)
	olderResult.resolve(makeResult(new Map()))
	await older
	cacheRead.resolve(new Map())
	await newer

	expect(providers.tursoPrefetchedTrackCache.get(isrc)).toBe(row)
})

test.each(['ISRC', 'track URI'])(
	'keeps a confirmed miss provisional while a newer prefetch resolves its %s',
	async (lookupKey) => {
		const { idb, Spicetify } = setup()
		const providers = createGenreProviders(idb)
		const usesIsrc = lookupKey === 'ISRC'
		const key = usesIsrc ? isrc : trackUri
		const row = { deezer_genres: ['techno'] }
		const makeResult = (found: boolean) => {
			const tracks = Object.assign(new Map(found ? [[key, row]] : []), {
				_queriedKeys: new Set([key]),
			})
			return {
				artists: createArtistGenreRead(false, false),
				tracksByIsrc: usesIsrc ? tracks : new Map(),
				tracksById: usesIsrc ? new Map() : tracks,
			}
		}
		const olderResult = deferred<ReturnType<typeof makeResult>>()
		const newerMetadata = deferred<Map<string, { isrc: string }>>()
		const fetchCoreMetadataBatch = vi
			.fn<() => typeof newerMetadata.promise>()
			.mockReturnValue(newerMetadata.promise)
		if (!usesIsrc) fetchCoreMetadataBatch.mockResolvedValueOnce(new Map())
		const sync = vi
			.spyOn(providers, 'syncReadFromTurso')
			.mockReturnValueOnce(olderResult.promise)
			.mockResolvedValue(makeResult(true))
		const queue = createQueueGenrePrefetch({
			Spicetify,
			idb,
			providers,
			fetchCoreMetadataBatch,
			getBlacklistSources: () => ({}),
			getDisplaySources: () => ({ deezer: true }),
		})
		const older = queue.prefetchQueueTursoCache(
			[{ uri: trackUri, metadata: usesIsrc ? { isrc } : undefined }],
			displayPrefetch
		)
		await vi.waitFor(() => expect(sync).toHaveBeenCalledOnce())
		const newer = queue.prefetchQueueTursoCache(
			[{ uri: trackUri }],
			displayPrefetch
		)
		olderResult.resolve(makeResult(false))
		await older
		newerMetadata.resolve(new Map(usesIsrc ? [[trackUri, { isrc }]] : []))
		await newer

		expect(providers.tursoPrefetchedTrackCache.get(key)).toBe(row)
	}
)

test.each([
	'older response first',
	'newer response first',
	'newer acknowledged miss',
	'sources changed',
])('handles overlapping prefetch acknowledgments (%s)', async (scenario) => {
	const { idb, Spicetify } = setup()
	const providers = createGenreProviders(idb)
	const cacheWrite = vi.spyOn(idb, 'setMany').mockResolvedValue(undefined)
	const tags = { deezer_genres: ['techno'] }
	const result = (found: boolean, acknowledged = found) => ({
		artists: createArtistGenreRead(false, false),
		tracksByIsrc: Object.assign(new Map(found ? [[isrc, tags]] : []), {
			_queriedKeys: new Set(acknowledged ? [isrc] : []),
		}),
		tracksById: new Map(),
	})
	const olderResponse = deferred<ReturnType<typeof result>>()
	const newerResponse = deferred<ReturnType<typeof result>>()
	const sync = vi
		.spyOn(providers, 'syncReadFromTurso')
		.mockReturnValueOnce(olderResponse.promise)
		.mockReturnValueOnce(newerResponse.promise)
	const queue = createQueueGenrePrefetch({
		Spicetify,
		idb,
		providers,
		fetchCoreMetadataBatch: () => Promise.resolve(new Map()),
		getBlacklistSources: () => ({}),
		getDisplaySources: () => ({ deezer: true }),
	})
	const queued = [{ uri: trackUri, metadata: { isrc } }]
	const older = queue.prefetchQueueTursoCache(queued, displayPrefetch)
	await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1))
	const newer = queue.prefetchQueueTursoCache(queued, displayPrefetch)
	await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(2))

	if (scenario === 'newer response first') {
		newerResponse.resolve(result(false))
		await newer
		olderResponse.resolve(result(true))
		await older
	} else {
		olderResponse.resolve(result(true))
		await older
		expect(providers.tursoPrefetchedTrackCache.has(isrc)).toBe(false)
		if (scenario === 'sources changed') queue.clearQueueGenrePrefetch()
		newerResponse.resolve(result(false, scenario === 'newer acknowledged miss'))
		await newer
	}

	const deezerWrites = cacheWrite.mock.calls.filter(
		([store]) => store === 'deezerGenres'
	)
	if (scenario === 'sources changed') {
		expect(providers.tursoPrefetchedTrackCache.has(isrc)).toBe(false)
		expect(deezerWrites).toEqual([])
	} else if (scenario === 'newer acknowledged miss') {
		expect(providers.tursoPrefetchedTrackCache.get(isrc)).toBeNull()
		expect(deezerWrites).toEqual([])
	} else {
		expect(providers.tursoPrefetchedTrackCache.get(isrc)).toBe(tags)
		expect(deezerWrites).toEqual([
			['deezerGenres', [{ key: isrc, val: tags.deezer_genres }]],
		])
	}
})

test('prefetch retries an unacknowledged track after its ISRC is corrected', async () => {
	const { idb, Spicetify } = setup()
	const providers = createGenreProviders(idb)
	const sync = vi
		.spyOn(providers, 'syncReadFromTurso')
		.mockImplementation((options) =>
			Promise.resolve({
				artists: createArtistGenreRead(false, false),
				tracksById: new Map(),
				tracksByIsrc: Object.assign(new Map(), {
					_queriedKeys: new Set(
						(options?.trackIsrcs ?? []).filter(
							(key): key is string =>
								typeof key === 'string' && /^[a-zA-Z0-9]{12}$/.test(key)
						)
					),
				}),
			})
		)
	const queue = createQueueGenrePrefetch({
		Spicetify,
		idb,
		providers,
		fetchCoreMetadataBatch: () => Promise.resolve(new Map()),
		getBlacklistSources: () => ({}),
		getDisplaySources: () => ({ deezer: true }),
	})
	const head = { uri: trackUri, metadata: { isrc } }
	await queue.prefetchQueueTursoCache(
		[head, { uri: secondUri, metadata: { isrc: 'invalid' } }],
		displayPrefetch
	)
	const corrected = 'TEST00000002'
	await queue.prefetchQueueTursoCache(
		[head, { uri: secondUri, metadata: { isrc: corrected } }],
		displayPrefetch
	)
	expect(sync).toHaveBeenCalledTimes(2)
	expect(sync).toHaveBeenLastCalledWith(
		expect.objectContaining({ trackIsrcs: [corrected] })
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
		vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		const fetch = vi.fn<MetadataClient['fetch']>().mockResolvedValue(
			entityResponse(185, {
				entityUri: trackUri,
				extensionData: { value: Uint8Array.of(24, 0) },
			})
		)
		const getPlayCountsForAlbum = vi
			.fn<Parameters<typeof createPlayCounts>[0]['getPlayCountsForAlbum']>()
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

test.each(['single', 'batch'] as const)(
	'caches a numeric zero from the GraphQL play count fallback (%s)',
	async (mode) => {
		const fixture = setup()
		fixture.Spicetify.GraphQL.Definitions.getTrack = 'track-query'
		fixture.request.mockResolvedValue({
			data: { trackUnion: { playcount: 0 } },
		})
		const cacheWrite = vi.spyOn(
			fixture.idb,
			mode === 'single' ? 'set' : 'setMany'
		)
		const playCounts = createPlayCounts({
			...fixture,
			getMetadataClient: () => ({
				fetch: () => Promise.resolve(entityResponse(185)),
			}),
			getPlayCountsForAlbum: () => Promise.resolve([]),
		})
		const input = { ...track, id: trackId }
		const result =
			mode === 'single'
				? await playCounts.getTrackDetailsWithPlayCount(input)
				: (await playCounts.enrichTracksWithPlayCounts([input]))[0]
		const cacheArgs =
			mode === 'single' ? [trackId, 0] : [[{ key: trackId, val: 0 }]]

		expect(result).toMatchObject({ playCount: 0 })
		expect(fixture.columns.get('playCounts', trackId)).toBe(0)
		expect(cacheWrite).toHaveBeenCalledExactlyOnceWith(
			'playCounts',
			...cacheArgs
		)
	}
)

test.each([false, true])(
	'uses the album date and disc number, with a warm album = %s',
	async (warmAlbum) => {
		vi.useFakeTimers()
		const fixture = setup()
		const releaseDate = Date.UTC(2017, 3, 2)
		fixture.request.mockResolvedValue({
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
		expect(fixture.request).toHaveBeenCalledTimes(1)
	}
)

test('cleans up the album request after a cancellation callback throws', async () => {
	vi.useFakeTimers()
	vi.spyOn(console, 'error').mockImplementation(() => undefined)
	const fixture = setup()
	fixture.request.mockResolvedValue({ data: {} })
	const albums = createAlbumMetadata(fixture)

	expect(
		await albums.getPlayCountsForAlbum(albumId, () => {
			throw new Error('cancel callback failed')
		})
	).toEqual([])
	expect(await albums.getReleaseDatesForAlbum(albumId)).toBeNull()
	expect(fixture.request).toHaveBeenCalledTimes(1)
})

test('resolves the dominant color when a canvas context is unavailable', async () => {
	const fixture = setup()
	vi.stubGlobal(
		'Image',
		class {
			onload?: () => void
			set src(_url: string) {
				this.onload?.()
			}
		}
	)
	vi.stubGlobal('document', {
		createElement: () => ({ getContext: () => null }),
	})
	const colors = createColorMetadata({
		...fixture,
		maxAssetAge: 1000,
		fetchAlbumMetadataBatch: () => Promise.resolve(new Map()),
		fetchWithSpotifyAuth: () => Promise.resolve(Response.json({})),
	})
	expect(await colors.getDominantColor('https://images.example/cover')).toEqual(
		[40, 40, 40]
	)
})

test('uses GraphQL for album art when the HTTP response has no usable images', async () => {
	const fixture = setup()
	const coverUrl = 'https://images.example/cover'
	const loaded = vi.fn()
	vi.stubGlobal(
		'Image',
		class {
			onload?: () => void
			set src(url: string) {
				loaded(url)
				this.onload?.()
			}
		}
	)
	fixture.request.mockResolvedValue({
		data: { albumUnion: { coverArt: { sources: [{ url: coverUrl }] } } },
	})
	const fetchWithSpotifyAuth = vi.fn(() =>
		Promise.resolve(Response.json({ cover_group: { image: [] } }))
	)
	const colors = createColorMetadata({
		...fixture,
		maxAssetAge: 1000,
		fetchAlbumMetadataBatch: () => Promise.resolve(new Map()),
		fetchWithSpotifyAuth,
	})
	expect(await colors.getAlbumColorAnalysis(trackId)).toMatchObject({
		isMonochrome: false,
	})
	expect(fetchWithSpotifyAuth).toHaveBeenCalledOnce()
	expect(loaded).toHaveBeenCalledExactlyOnceWith(coverUrl)
})

test.each([2, 0])(
	'uses the same true date and position before and after caching (%s)',
	async (originalPosition) => {
		const fixture = setup()
		const cacheWrite = vi.spyOn(fixture.idb, 'set').mockResolvedValue(undefined)
		const input = {
			...track,
			name: 'Song',
			trackNumber: 8,
			releaseDate: '2010-01-01',
			external_ids: { isrc },
		}
		const oldItem = {
			id: secondId,
			uri: secondUri,
			name: 'Song',
			artists: track.artists.map((artist) => ({
				...artist,
				id: null,
				uri: null,
			})),
			album: { id: null, uri: null, name: '', images: [] },
			duration_ms: 0,
			explicit: false,
			trackNumber: 0,
			discNumber: 1,
			is_playable: true,
		}
		const foundItem = {
			...oldItem,
			id: thirdId,
			uri: thirdUri,
		}
		const fetchInternalTrackMetadataHttp = vi.fn(() =>
			Promise.resolve({
				...oldItem,
				trackNumber: originalPosition,
				popularity: 0,
				external_ids: { isrc },
				album: {
					id: 'original',
					uri: 'spotify:album:original',
					name: 'Original',
					album_type: 'album',
					release_date: '1998-04-02',
					release_date_precision: 'day',
					images: [],
				},
			})
		)
		const fetchPlayCountsBatchNew = vi
			.fn((uris: ReadonlyArray<string>) =>
				Promise.resolve(new Map(uris.map((uri) => [uri, 42])))
			)
			.mockResolvedValueOnce(new Map())
		const releaseDates = createReleaseDates({
			...fixture,
			getReleaseDatesForAlbum: () => Promise.resolve(null),
			getCachedAlbumTrack: () => undefined,
			getCleanTitle: (title) => title,
			fetchCoreMetadataBatch: () =>
				Promise.resolve(
					new Map([[thirdUri, { releaseDate: '2005-01-01', isrc }]])
				),
			fetchInternalTrackMetadata: () => Promise.resolve(null),
			fetchInternalTrackMetadataHttp,
			searchTracks: () =>
				Promise.resolve({ tracks: { items: [oldItem, foundItem] } }),
			fetchPlayCountsBatchNew,
		})
		const expected = {
			trueReleaseDate: '1998-04-02',
			trueTrackNumber: originalPosition || input.trackNumber,
		}
		expect(
			await releaseDates.processTrueReleaseDatesConcurrently([input])
		).toMatchObject([expected])
		expect(fetchInternalTrackMetadataHttp).toHaveBeenCalledExactlyOnceWith(
			secondId
		)
		expect(fetchPlayCountsBatchNew).toHaveBeenNthCalledWith(2, [trackUri])
		const cached: unknown = cacheWrite.mock.calls.find(
			([store]) => store === 'trueReleaseDates'
		)?.[2]
		expect(cached).toMatchObject({ trackNumber: originalPosition })
		vi.spyOn(fixture.idb, 'get').mockResolvedValue(cached)
		vi.spyOn(fixture.idb, 'getMany').mockResolvedValue(
			new Map([[trackId, cached]])
		)
		expect(
			await releaseDates.processTrueReleaseDatesConcurrently([input])
		).toMatchObject([expected])
		expect(
			await releaseDates.getTrackDetailsWithTrueReleaseDate(input)
		).toMatchObject(expected)
		expect(fetchInternalTrackMetadataHttp).toHaveBeenCalledTimes(1)
	}
)

test.each([false, true])(
	'keeps the known album type unless the native record includes a type (%s)',
	async (explicitType) => {
		const fixture = setup()
		const payload = Uint8Array.from(
			lengthDelimited(3, explicitType ? [32, 1] : [])
		)
		const parsed = extractCoreMetadataFromExtKind10(payload, trackId)
		const expected = explicitType ? 'album' : 'single'
		const fetchInternalTrackMetadataHttp = () => Promise.resolve(null)

		const details = createTrackDetails({
			...fixture,
			fetchCoreMetadataBatch: () =>
				Promise.resolve(new Map([[trackUri, { ...parsed, uri: trackUri }]])),
			fetchInternalTrackMetadataHttp,
		})
		const [refreshed] = await details.refreshTrackAlbumInfo([
			{ ...track, albumType: 'single' },
		])
		expect(refreshed.albumType).toBe(expected)
		expect(Boolean(refreshed._hasAccurateType)).toBe(explicitType)

		vi.spyOn(fixture.idb, 'getMany').mockResolvedValue(
			new Map([
				[trackId, { albumType: 'single', album: { album_type: 'single' } }],
			])
		)
		const cacheWrite = vi
			.spyOn(fixture.idb, 'setMany')
			.mockResolvedValue(undefined)
		const fetch = vi.fn<MetadataClient['fetch']>().mockResolvedValue(
			entityResponse(10, {
				entityUri: trackUri,
				extensionData: { value: payload },
			})
		)
		const core = createCoreMetadata({
			...fixture,
			getMetadataClient: () => ({ fetch }),
			fetchInternalTrackMetadataHttp,
			fetchWithSpotifyAuth: () => Promise.resolve(Response.json({})),
			getAlbumTracks: () => Promise.resolve([]),
		})
		const result = await core.fetchCoreMetadataBatch([trackUri])
		expect(result.get(trackUri)?.albumType).toBe(expected)
		const cachedMetadata: unknown = expect.objectContaining({
			albumType: expected,
		})
		expect(cacheWrite).toHaveBeenCalledWith('trackMetadata', [
			{ key: trackId, val: cachedMetadata },
		])
	}
)

test.each([
	{ type: undefined, cachedType: undefined, expected: 'ep', accurate: false },
	{ type: 'album', cachedType: undefined, expected: 'album', accurate: true },
	{ type: 'album', cachedType: 'album', expected: 'album', accurate: true },
	{ type: 'album', cachedType: 'ep', expected: 'ep', accurate: true },
])(
	'uses a reported album type when the cache lacks a confirmed type ($type, $cachedType)',
	async ({ type, cachedType, expected, accurate }) => {
		const fixture = setup()
		vi.stubGlobal(
			'fetch',
			vi.fn(() =>
				Promise.resolve(Response.json({ popularity: 42, album: { type } }))
			)
		)
		const cacheWrite = vi
			.spyOn(fixture.idb, 'setMany')
			.mockResolvedValue(undefined)
		const cacheRead = vi
			.spyOn(fixture.idb, 'getMany')
			.mockResolvedValue(
				new Map(
					cachedType ? [[trackId, { album: { album_type: cachedType } }]] : []
				)
			)
		const nativeFetch = vi
			.fn<MetadataClient['fetch']>()
			.mockResolvedValue(entityResponse(10))
		const spotify = createSpotifyMetadataClient(fixture.Spicetify)
		const core = createCoreMetadata({
			...fixture,
			...spotify,
			getMetadataClient: () => ({ fetch: nativeFetch }),
			getAlbumTracks: () => Promise.resolve([]),
		})
		const details = createTrackDetails({ ...fixture, ...spotify, ...core })
		const input = { ...track, albumType: 'ep' }
		const [withPopularity] = await details.fetchPopularityForMultipleTracks(
			[input],
			vi.fn()
		)
		expect(withPopularity.popularity).toBe(42)
		const [[, [{ val }]]] = cacheWrite.mock.calls
		cacheRead.mockResolvedValue(new Map([[trackId, val]]))

		const [refreshed] = await details.refreshTrackAlbumInfo([withPopularity])
		expect(refreshed.albumType).toBe(expected)
		expect(Boolean(refreshed._hasAccurateType)).toBe(accurate)
	}
)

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
