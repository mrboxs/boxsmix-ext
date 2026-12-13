import { expect, test, vi } from 'vite-plus/test'
import { createArtistGenreRead } from '../../src/library/artist-genres.ts'
import type {
	AnalysisGenreDependencies,
	AnalysisMetadataDependencies,
} from '../../src/library/playlist-analysis/dependencies.ts'
import { createAnalysisGenres } from '../../src/library/playlist-analysis/genres.ts'
import { fetchAnalysisMetadata } from '../../src/library/playlist-analysis/metadata.ts'
import {
	loadAnalysisGenreConfig,
	saveAnalysisGenreConfig,
} from '../../src/library/playlist-analysis/settings.ts'
import {
	calculateAnalysisStatistics,
	rankAnalysisArtists,
} from '../../src/library/playlist-analysis/statistics.ts'
import type { AnalysisTrack } from '../../src/library/playlist-analysis/types.ts'
import { createPlaylistTrackSources } from '../../src/library/track-sources/playlists.ts'

const artistA = 'spotify:artist:a'
const artistB = 'spotify:artist:b'
const various = 'spotify:artist:various'
const first = {
	uri: 'spotify:track:first',
	name: 'First track',
	artistName: 'A',
	allArtists: 'A, B',
	artistUris: [artistA, artistB, various],
	albumName: 'First album',
	durationMs: 60000,
	explicit: true,
	releaseDate: '2001-06-05',
} satisfies AnalysisTrack
const second = {
	uri: 'spotify:track:second',
	songTitle: 'Second track',
	artistName: 'B',
	artistUris: [artistB],
	track: {
		duration_ms: 120000,
		artists: [{ name: 'B', uri: artistB }],
		album: {
			id: 'second-album',
			name: 'Second album',
			images: [{ url: 'spotify:image:cover' }],
		},
	},
	releaseDate: '2020-06-05',
} satisfies AnalysisTrack
const local = {
	uri: 'spotify:local:Local:Track',
	artistName: 'A',
	artistUris: [artistA],
	releaseDate: 'unknown',
} satisfies AnalysisTrack
const genreConfig = {
	spotify_track: true,
	spotify_artist: true,
	everynoise_artist: true,
	artist_limit: 0,
}

test('analysis counts repeated rows and keeps partial audio keys separate from full audio coverage', () => {
	const tracks = [first, { ...first, uid: 'duplicate' }, second, local]
	const stats = calculateAnalysisStatistics(
		tracks.length,
		tracks,
		[
			{ id: 'first', playCount: '100' },
			{ track: { id: 'second' }, playCount: 25 },
			{ ...local, playCount: 'N/A' },
		],
		{
			first: {
				energy: 0,
				valence: 50,
				tempo: 128,
				key_raw: 0,
				mode: 1,
				camelot: '8B',
			},
			second: { tempo: 98, key_raw: 5 },
			Local: { key_raw: -1, mode: -1, camelot: '8A' },
		},
		{
			getVibeScores: vi.fn().mockReturnValue({ chill: 0.6, drive: 0.4 }),
			getCamelotKey: (features) =>
				features.key_raw === 5 && features.mode === 1 ? '7B' : null,
		}
	)
	expect(stats).toMatchObject({
		trackCount: 4,
		totalHours: 0,
		totalMins: 4,
		explicitPct: 50,
		avgYear: 2007,
		totalPlayCount: 225,
		medianPlays: 100,
		avgTempoQuickStat: 128,
		featureCount: 2,
		tempoList: [128, 128],
		camelotCounts: { '8B': 2, '7B': 1 },
		totalContextTracks: 2,
		contextCounts: { chill: 1.2, drive: 0.8 },
		decadeStats: {
			2000: { count: 2, artists: { A: 2 } },
			2020: { count: 1, artists: { B: 1 } },
		},
	})
	expect(stats.vibePoints.map(({ y }) => y)).toEqual([0, 0])
	expect(stats.albumStats.get('second-album')?.cover).toBe(
		'https://i.scdn.co/image/cover'
	)
	expect(
		rankAnalysisArtists(stats.artistStats, 'artist', {
			id: 'a',
			name: 'A',
			ownerName: '',
			coverImage: null,
		})
	).toMatchObject([{ id: 'b', name: 'B', count: 3, totalPlays: 225 }])
})

test('analysis reports absent statistics for a playlist with only partial metadata', () => {
	const stats = calculateAnalysisStatistics(
		1,
		[
			{
				...second,
				artistUris: [null, artistB],
				track: { ...second.track, artists: [] },
				releaseDate: 0,
			},
		],
		[],
		{
			second: { tempo: 98, key_raw: 5, mode: 1, camelot: '7B' },
		},
		{ getVibeScores: () => ({}), getCamelotKey: () => null }
	)
	expect(stats).toMatchObject({
		avgYear: 'N/A',
		avgTempoQuickStat: 'N/A',
		totalPlayCount: 0,
		medianPlays: 0,
		featureCount: 0,
		vibePoints: [],
		tempoList: [],
		timelinePoints: [],
		camelotCounts: { '7B': 1 },
	})
	expect(
		rankAnalysisArtists(stats.artistStats, 'playlist', {
			name: 'Playlist',
			ownerName: '',
			coverImage: null,
		})
	).toEqual([{ id: 'b', name: 'B', count: 1, totalPlays: 0 }])
})

test('analysis keeps a comma in a credited artist name across the playlist loader', async () => {
	const { getPlaylistTracksWithArtists } = createPlaylistTrackSources({
		uriApi: {
			isLocal: () => false,
			isPlaylistV1OrV2: (uri) => uri.startsWith('spotify:playlist:'),
		},
		readPlaylistContents: () =>
			Promise.resolve({
				items: [
					{
						uri: 'spotify:track:second',
						name: 'Second track',
						album: {},
						duration: { milliseconds: 120000 },
						artists: [
							{ uri: 'spotify:artist:tyler', name: 'Tyler, The Creator' },
							{ uri: null, name: '  ' },
						],
					},
				],
			}),
		readRootlistItems: () => Promise.resolve([]),
		notify: vi.fn(),
	})
	const tracks = await getPlaylistTracksWithArtists('playlist')
	const stats = calculateAnalysisStatistics(
		1,
		tracks,
		tracks.map((track) => ({ ...track, playCount: 10 })),
		{},
		{ getVibeScores: () => ({}), getCamelotKey: () => null }
	)
	expect(
		rankAnalysisArtists(stats.artistStats, 'playlist', {
			name: 'Playlist',
			ownerName: '',
			coverImage: null,
		})
	).toEqual([
		{ id: 'tyler', name: 'Tyler, The Creator', count: 1, totalPlays: 10 },
	])
})

test('metadata progress combines the four fetches and excludes local audio IDs', async () => {
	const tracks = [first, local, first]
	const report = vi.fn<(label: string) => void>()
	const metadata: AnalysisMetadataDependencies = {
		getReleaseDates: (input, progress) => {
			progress(100)
			return Promise.resolve(input)
		},
		getAudioStats: vi.fn<AnalysisMetadataDependencies['getAudioStats']>(
			(_ids, progress) => {
				progress(48)
				return Promise.resolve({})
			}
		),
		getPlayCounts: (input, progress) => {
			progress(100)
			return Promise.resolve(input)
		},
		getDominantColor: vi.fn().mockResolvedValue([0, 0, 0]),
		getArtistImages: vi.fn().mockResolvedValue(undefined),
		getAlbumImages: vi.fn().mockResolvedValue(undefined),
		getCachedImage: () => undefined,
		cacheImage: vi.fn(),
	}
	const result = await fetchAnalysisMetadata(
		tracks,
		(uri) => uri.startsWith('spotify:local:'),
		(progress) => {
			progress(100)
			return Promise.resolve()
		},
		report,
		metadata
	)
	expect(metadata.getAudioStats).toHaveBeenCalledWith(
		['first', 'first'],
		expect.any(Function)
	)
	expect(result).toEqual({ withDates: tracks, statsMap: {}, withPlays: tracks })
	expect(report.mock.calls.flat()).toEqual(['0%', '25%', '37%', '62%', '87%'])
})

test('genre settings keep the persisted key and normalize older or malformed values', () => {
	const key = 'boxsmix-analysis-genre-sources'
	const storage = {
		getItem: vi
			.fn<(key: string) => string | null>()
			.mockReturnValueOnce('{"spotify_track":false,"artist_limit":"3.9"}')
			.mockReturnValueOnce(
				'{"spotify_track":false,"spotify_artist":false,"everynoise_artist":false,"artist_limit":-2}'
			)
			.mockReturnValueOnce('invalid JSON'),
		setItem: vi.fn<(key: string, value: string) => void>(),
	}
	expect(loadAnalysisGenreConfig(storage)).toEqual({
		...genreConfig,
		spotify_track: false,
		artist_limit: 3,
	})
	expect(loadAnalysisGenreConfig(storage)).toEqual({
		...genreConfig,
		spotify_artist: false,
		everynoise_artist: false,
	})
	expect(loadAnalysisGenreConfig(storage)).toEqual(genreConfig)
	expect(storage.getItem).toHaveBeenCalledWith(key)
	saveAnalysisGenreConfig(storage, { ...genreConfig, artist_limit: 50 })
	expect(storage.setItem).toHaveBeenCalledWith(
		key,
		'{"spotify_track":true,"spotify_artist":true,"everynoise_artist":true,"artist_limit":50}'
	)
})

function mockGenres() {
	const everyNoise = new Map<string, Array<string | { name: string }>>()
	const spotifyArtist = new Map<string, Array<string>>()
	const shared = createArtistGenreRead(true, true)
	const services = {
		isLocal: (uri) => uri.startsWith('spotify:local:'),
		getArtistUris: (track) => track.artistUris ?? [],
		variousArtistsUri: various,
		minSpotifyTrackGenreScore: 0.05,
		loadTrackGenreFilter: () =>
			Promise.resolve((name: string) => name !== 'excluded concept'),
		fetchTrackGenres: vi
			.fn<AnalysisGenreDependencies['fetchTrackGenres']>()
			.mockResolvedValue(
				new Map([
					[
						first.uri,
						[
							{ name: 'House' },
							{ name: 'jazz', score: 0.01 },
							{ name: 'excluded concept' },
						],
					],
					[second.uri, [{ name: 'electronic' }]],
				])
			),
		restoreCachedEveryNoise: vi
			.fn<AnalysisGenreDependencies['restoreCachedEveryNoise']>()
			.mockResolvedValue(undefined),
		restoreCachedSpotifyArtists: vi
			.fn<AnalysisGenreDependencies['restoreCachedSpotifyArtists']>()
			.mockResolvedValue(undefined),
		readEveryNoise: (id) => everyNoise.get(id),
		readSpotifyArtist: (id) => spotifyArtist.get(id),
		fetchSharedArtistGenres: vi
			.fn<AnalysisGenreDependencies['fetchSharedArtistGenres']>()
			.mockResolvedValue(shared),
		fetchSpotifyArtists: vi.fn<
			AnalysisGenreDependencies['fetchSpotifyArtists']
		>(() => {
			spotifyArtist.set('a', ['house', 'ambient', 'France', 'calm'])
			return Promise.resolve()
		}),
		fetchEveryNoise: vi.fn<AnalysisGenreDependencies['fetchEveryNoise']>(
			(_ids, progress) => {
				progress(50)
				everyNoise.set('a', [{ name: 'deep house' }])
				everyNoise.set('b', ['ambient'])
				return Promise.resolve()
			}
		),
		normalizeGenre: (name) => (name === 'deep house' ? 'house' : name),
		formatGenreTitle: (name) => name[0].toUpperCase() + name.slice(1),
		isCountryOnly: (name) => name === 'france',
		isMoodDescriptor: (name) => name === 'calm',
	} satisfies AnalysisGenreDependencies
	return { services, everyNoise, shared }
}

test('genre limits reuse cached tags and Load anyway fetches only outstanding sources', async () => {
	const { services, everyNoise } = mockGenres()
	everyNoise.set('a', ['house'])
	const config = { ...genreConfig, artist_limit: 1 }
	const genres = await createAnalysisGenres([first, second, local], services)
	const genreTracks = genres.prepareTracks([
		{ track: first, decade: 2000 },
		{ track: second, decade: 2020 },
		{ track: local, decade: null },
	])
	await genres.fetchGenres(config)
	expect(genres.uniqueArtistCount).toBe(2)
	expect(genres.skippedEveryNoise).toBe(true)
	expect(services.fetchEveryNoise).not.toHaveBeenCalled()
	expect(services.fetchSharedArtistGenres).not.toHaveBeenCalled()
	expect(genres.countGenres(config, genreTracks)).toEqual({
		genreCounts: { House: 1, Ambient: 1, Electronic: 1 },
		tracksWithGenres: 2,
		genresByDecade: { 2000: { House: 1, Ambient: 1 }, 2020: { Electronic: 1 } },
	})

	await genres.fetchGenres(config, { forceIgnoreLimit: true })
	expect(genres.skippedEveryNoise).toBe(false)
	expect(services.fetchEveryNoise).toHaveBeenCalledExactlyOnceWith(
		['a', 'b'],
		expect.any(Function),
		null
	)
	expect(services.fetchTrackGenres).toHaveBeenCalledExactlyOnceWith([
		first.uri,
		second.uri,
	])
	expect(genres.countGenres(config, genreTracks)).toEqual({
		genreCounts: { House: 1, Ambient: 2, Electronic: 1 },
		tracksWithGenres: 2,
		genresByDecade: {
			2000: { House: 1, Ambient: 1 },
			2020: { Electronic: 1, Ambient: 1 },
		},
	})
	expect(
		genres.countGenres({ ...config, everynoise_artist: false }, genreTracks)
			.genreCounts.Ambient
	).toBe(1)
	await genres.fetchGenres(config)
	expect(services.fetchEveryNoise).toHaveBeenCalledOnce()
})

test('analysis shares one backend lookup when both artist providers need uncached data', async () => {
	const { services, shared } = mockGenres()
	const genres = await createAnalysisGenres([first, second], services)
	const progress = vi.fn<(percent: number) => void>()
	await genres.fetchGenres(genreConfig, { onProgress: progress })
	expect(services.fetchSharedArtistGenres).toHaveBeenCalledExactlyOnceWith([
		'a',
		'b',
	])
	expect(services.fetchSpotifyArtists).toHaveBeenCalledExactlyOnceWith(
		['a', 'b'],
		shared
	)
	expect(services.fetchEveryNoise).toHaveBeenCalledExactlyOnceWith(
		['a', 'b'],
		expect.any(Function),
		shared
	)
	expect(progress.mock.calls.flat()).toEqual([17, 50, 83, 100, 100])
})

test('an artist limit still allows a fully cached Every Noise source', async () => {
	const { services, everyNoise } = mockGenres()
	services.restoreCachedEveryNoise.mockImplementation((ids) => {
		for (const id of ids) everyNoise.set(id, id === 'a' ? ['ambient'] : [])
		return Promise.resolve()
	})
	const config = {
		spotify_track: false,
		spotify_artist: false,
		everynoise_artist: true,
		artist_limit: 1,
	}
	const genres = await createAnalysisGenres([first, second], services)
	await genres.fetchGenres(config)
	expect(genres.skippedEveryNoise).toBe(false)
	expect(services.fetchEveryNoise).not.toHaveBeenCalled()
	expect(
		genres.countGenres(
			config,
			genres.prepareTracks([{ track: first, decade: 2000 }])
		).genreCounts
	).toEqual({ Ambient: 1 })
})
