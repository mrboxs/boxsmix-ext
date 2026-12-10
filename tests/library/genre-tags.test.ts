import { describe, expect, it, vi } from 'vite-plus/test'
import {
	createArtistGenreRead,
	cacheSpotifyArtistGenres,
} from '../../src/library/artist-genres.ts'
import { createBoxsmixCache } from '../../src/library/cache.ts'
import type { BoxsmixStoreValues } from '../../src/library/models.ts'
import {
	collectionGenreSources,
	summarizeCollectionGenres,
} from '../../src/library/genre-tags/collection-genres.ts'
import type { GenreTagsDependencies } from '../../src/library/genre-tags/dependencies.ts'
import { createDisplayGenres } from '../../src/library/genre-tags/display-genres.ts'
import {
	orderArtistPageGenres,
	orderNowPlayingGenres,
} from '../../src/library/genre-tags/order.ts'
import {
	defaultGenreTagsSettings,
	GENRE_TAG_SETTINGS_KEYS,
	loadGenreTagsSettings,
	saveGenreTagsSettings,
} from '../../src/library/genre-tags/settings.ts'
import { getGenreSkipStatus } from '../../src/library/genre-tags/skip-status.ts'
import type {
	GenreMap,
	GenreTrack,
	SharedTrackGenreRow,
} from '../../src/library/genre-tags/types.ts'

const track: GenreTrack = {
	uri: 'spotify:track:one',
	artists: [
		{ id: 'a', name: 'Artist' },
		{ uri: 'spotify:artist:b', name: 'Guest' },
	],
	metadata: { isrc: 'USABC2600001' },
}
const isrc = 'USABC2600001'
const isMood = (name: string) => name === 'chill'
const validation = {
	normalizeGenre: (name: string) =>
		name === 'hip-hop' ? 'hip hop' : name.toLowerCase(),
	isWhitelistedGenre: (name: string) => name !== 'unknown',
	isCountryOnly: (name: string) => name === 'indonesia',
	isPureMoodDescriptor: isMood,
}

function genreMap(entries: Record<string, Array<string>>): GenreMap {
	return new Map(
		Object.entries(entries).map(([name, sources]) => [
			name,
			{ name, sources: new Set(sources) },
		])
	)
}

function services() {
	const uri = {
		isLocal: (value: string) => value.startsWith('spotify:local:'),
		isLocalTrack: (value: string) => value.startsWith('spotify:local:'),
		isAlbum: (value: string) => value.startsWith('spotify:album:'),
		isArtist: (value: string) => value.startsWith('spotify:artist:'),
		isPlaylistV1OrV2: (value: string) => value.startsWith('spotify:playlist:'),
	}
	const idb = createBoxsmixCache<BoxsmixStoreValues>()
	const spotifyArtists = new Map<string, Array<string>>()
	const prefetchedTracks = new Map<string, SharedTrackGenreRow | null>()
	const data = {
		...validation,
		getGenreMapping: vi
			.fn<GenreTagsDependencies['data']['getGenreMapping']>()
			.mockResolvedValue([]),
		formatGenreTitle: (name: string) => name.toUpperCase(),
		isMood,
		isSpotifyTrackExcludedConcept: isMood,
		minSpotifyTrackScore: 0.05,
		getNativeTrackGenres: vi
			.fn<GenreTagsDependencies['data']['getNativeTrackGenres']>()
			.mockResolvedValue([]),
		getTrack: vi
			.fn<GenreTagsDependencies['data']['getTrack']>()
			.mockResolvedValue(null),
		getCoreIsrc: vi
			.fn<GenreTagsDependencies['data']['getCoreIsrc']>()
			.mockResolvedValue(null),
		getDeezerGenres: vi
			.fn<GenreTagsDependencies['data']['getDeezerGenres']>()
			.mockResolvedValue([]),
		getSharedArtistGenres: vi
			.fn<GenreTagsDependencies['data']['getSharedArtistGenres']>()
			.mockResolvedValue(createArtistGenreRead(true, true)),
		getEveryNoiseGenres: vi
			.fn<GenreTagsDependencies['data']['getEveryNoiseGenres']>()
			.mockResolvedValue(new Map()),
		getSharedTrackGenres: vi
			.fn<GenreTagsDependencies['data']['getSharedTrackGenres']>()
			.mockResolvedValue(new Map()),
		getSharedGenres: vi
			.fn<GenreTagsDependencies['data']['getSharedGenres']>()
			.mockResolvedValue({
				artists: createArtistGenreRead(true, true),
				tracksByIsrc: new Map(),
				tracksById: new Map(),
			}),
		rememberSpotifyArtistGenres: (
			ids: Array<string>,
			result: ReturnType<typeof createArtistGenreRead> | null
		) =>
			idb.setMany(
				'artistGenres',
				cacheSpotifyArtistGenres(spotifyArtists, ids, result)
			),
		idb,
		spotifyArtistExpiry: 7 * 24 * 60 * 60 * 1000,
		everyNoiseExpiry: null,
		spotifyArtists,
		everyNoiseArtists: new Map<string, Array<string>>(),
		pendingSpotifyArtists: new Map<string, Promise<unknown>>(),
		pendingEveryNoiseArtists: new Map<string, Promise<unknown>>(),
		prefetchedTracks,
		rememberPrefetchedTrack: (key: string, row: SharedTrackGenreRow | null) => {
			prefetchedTracks.set(key, row)
		},
		sharedMetadataEnabled: true,
	} satisfies GenreTagsDependencies['data']
	return { uri, data }
}

describe('Genre Tags settings and presentation', () => {
	it('reads and writes the existing keys and string values used in backups', () => {
		const values = new Map([
			['boxsmix-show-genre-tags', 'true'],
			['boxsmix-show-genres-context-menu', '1'],
			['boxsmix-genre-sources-np-spotify-track', 'false'],
			['boxsmix-genre-sources-ap-spotify', '1'],
			['boxsmix-genre-separator', ' '],
			['boxsmix-genre-window-pos', '{"x":100,"y":150}'],
			['boxsmix-analysis-genre-sources', '{"spotify_track":false}'],
		])
		const storage = {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: vi.fn((key: string, value: string) => {
				values.set(key, value)
			}),
		}
		const settings = loadGenreTagsSettings(storage)
		expect(settings).toEqual({
			...defaultGenreTagsSettings,
			showGenreTags: true,
			genreSourcesNpSpotifyTrack: false,
			genreSeparator: ' ',
		})
		saveGenreTagsSettings(storage, settings)
		expect(storage.setItem.mock.calls.map(([key]) => key)).toEqual(
			GENRE_TAG_SETTINGS_KEYS
		)
		expect(values.get('boxsmix-show-genres-context-menu')).toBe('false')
		expect(values.get('boxsmix-genre-sources-ap-spotify')).toBe('true')
		expect(values.get('boxsmix-genre-separator')).toBe(' ')
		expect(values.get('boxsmix-genre-window-pos')).toBe('{"x":100,"y":150}')
		values.set('boxsmix-genre-separator', '')
		expect(loadGenreTagsSettings(storage).genreSeparator).toBe(',')
	})

	it('keeps Now Playing weights, corroboration, and the all-mood fallback', () => {
		const genres = genreMap({
			chill: ['Spotify Track (99%)'],
			folk: ['Spotify Artist (Artist)'],
			jazz: ['Spotify Track (4%)'],
			techno: ['EveryNoise Artist (Artist)'],
			rock: ['Spotify Track (80%)'],
			pop: [
				'Spotify Track (5%)',
				'Deezer Album',
				'Spotify Artist (Artist)',
				'Spotify Artist (Guest)',
			],
		})
		expect(
			orderNowPlayingGenres(genres, isMood).map(({ name }) => name)
		).toEqual(['pop', 'rock', 'techno', 'folk'])
		expect(
			orderNowPlayingGenres(
				genreMap({ chill: ['Spotify Track (0%)'] }),
				isMood
			).map(({ name }) => name)
		).toEqual(['chill'])
		expect(
			orderArtistPageGenres(
				genreMap({
					rock: ['EveryNoise Artist (Artist)'],
					folk: ['Spotify Artist (Artist)'],
					pop: ['Spotify Artist (Artist)', 'EveryNoise Artist (Artist)'],
				})
			).map(({ name }) => name)
		).toEqual(['pop', 'folk', 'rock'])
	})

	it('counts a genre once per catalog track across aliases and enabled collection sources', () => {
		const tracks = Array.from({ length: 200 }, (_, index) => ({
			uri: `spotify:track:${index}`,
		}))
		const sources = collectionGenreSources({
			...defaultGenreTagsSettings,
			genreSourcesNpSpotify: false,
		})
		expect(sources.deezer).toBe(false)
		const rows = new Map([
			[
				tracks[0].uri,
				{
					spotify_track_genres: [
						'HIP-HOP',
						'hip hop',
						'123',
						'indonesia',
						'unknown',
						'chill',
					],
					spotify_artist_genres: ['folk'],
					everynoise_artist_genres: ['hip hop', 'jazz'],
				},
			],
			[
				tracks[1].uri,
				{ spotify_track_genres: ['hip hop'], everynoise_artist_genres: null },
			],
		])
		expect(
			summarizeCollectionGenres(tracks, rows, sources, [], validation)
		).toEqual([
			{
				name: 'hip hop',
				count: 2,
				pctDisplay: '1%',
				barWidth: '2.5%',
				sources: ['Spotify Track', 'EveryNoise'],
				rank: 1,
			},
			{
				name: 'jazz',
				count: 1,
				pctDisplay: '<1%',
				barWidth: '2%',
				sources: ['EveryNoise'],
				rank: 2,
			},
		])
		expect(
			summarizeCollectionGenres([], rows, sources, [], validation)
		).toEqual([])
	})
})

describe('Genre Tags provider and Blacklist integration', () => {
	it.each([null, ['hip hop']])(
		'looks up a discovered ISRC after an incomplete URI prefetch (%j)',
		async (spotifyTags) => {
			const deps = services()
			deps.data.prefetchedTracks.set(
				track.uri,
				spotifyTags ? { spotify_artist_genres: spotifyTags } : null
			)
			deps.data.getCoreIsrc.mockResolvedValue(isrc)
			const row = {
				...(spotifyTags ? {} : { spotify_artist_genres: ['hip hop'] }),
				deezer_genres: ['pop'],
			}
			deps.data.getSharedTrackGenres.mockResolvedValue(
				Object.assign(new Map([[isrc, row]]), { _queriedKeys: new Set([isrc]) })
			)
			const display = createDisplayGenres(
				{
					...defaultGenreTagsSettings,
					genreSourcesNpSpotify: true,
					genreSourcesNpDeezer: true,
				},
				deps
			)

			expect(await display.fetchDisplayGenres({ uri: track.uri })).toEqual(
				genreMap({ 'hip hop': ['Spotify Artist'], pop: ['Deezer Album'] })
			)
			expect(deps.data.getSharedTrackGenres).toHaveBeenCalledExactlyOnceWith(
				[isrc],
				'isrcs'
			)
			expect(deps.data.getDeezerGenres).not.toHaveBeenCalled()
			expect(deps.data.prefetchedTracks.get(isrc)).toBe(row)
		}
	)

	it('keeps a prefetched track ID miss when playback still has no ISRC', async () => {
		const deps = services()
		deps.data.prefetchedTracks.set(track.uri, null)
		const display = createDisplayGenres(
			{
				...defaultGenreTagsSettings,
				genreSourcesNpSpotify: true,
				genreSourcesNpDeezer: true,
			},
			deps
		)

		expect(await display.fetchDisplayGenres({ uri: track.uri })).toEqual(
			new Map()
		)
		expect(deps.data.getSharedTrackGenres).not.toHaveBeenCalled()
	})

	it('uses shared prefetch and supplies the same source labels to Blacklist readers', async () => {
		const deps = services()
		deps.data.spotifyArtists.set('a', ['pop'])
		deps.data.everyNoiseArtists.set('a', ['indie rock', 'indonesia'])
		deps.data.prefetchedTracks.set(isrc, {
			spotify_artist_genres: ['hip hop'],
			deezer_genres: ['pop'],
		})
		deps.data.getNativeTrackGenres.mockResolvedValue([
			{ name: 'rock', score: 0.91 },
			{ name: 'jazz', score: 0.04 },
			{ name: '123', score: 0.9 },
		])
		deps.data.getEveryNoiseGenres.mockRejectedValue(
			new Error('EveryNoise unavailable')
		)
		const display = createDisplayGenres({ ...defaultGenreTagsSettings }, deps)
		const first = display.fetchDisplayGenres(track)
		const blacklist = display.readTrackGenresForBlacklist(track.uri)
		expect(display.fetchDisplayGenres(track)).toBe(first)
		const genres = await first
		expect(await blacklist).toBe(genres)
		expect(genres).toEqual(
			genreMap({
				rock: ['Spotify Track (91%)'],
				pop: ['Spotify Artist (Artist)', 'Deezer Album'],
				'indie rock': ['EveryNoise Artist (Artist)'],
				'hip hop': ['Spotify Artist'],
			})
		)
		expect(deps.data.getSharedArtistGenres).toHaveBeenCalledWith(['b'], {
			includeSpotify: true,
			includeEveryNoise: true,
		})
		expect(deps.data.getSharedGenres).not.toHaveBeenCalled()
		expect(deps.data.getSharedTrackGenres).not.toHaveBeenCalled()
		expect(deps.data.getDeezerGenres).not.toHaveBeenCalled()
		expect(await display.fetchDisplayGenres(track)).toBe(genres)
		expect(
			await display.fetchDisplayGenres({
				uri: 'spotify:local:Artist:Album:Track:123',
			})
		).toEqual(new Map())
		expect(deps.data.getNativeTrackGenres).toHaveBeenCalledTimes(1)
	})

	it('uses Artist Page sources independently of track toggles', async () => {
		const deps = services()
		deps.data.spotifyArtists.set('a', ['pop'])
		deps.data.everyNoiseArtists.set('a', ['rock', 'chill', 'indonesia'])
		const display = createDisplayGenres(
			{
				...defaultGenreTagsSettings,
				genreSourcesNpSpotify: false,
				genreSourcesNpEveryNoise: false,
			},
			deps
		)
		const partial = vi.fn()
		const { genres, fetchFailed } = await display.fetchArtistGenres(
			'a',
			'Artist',
			partial
		)
		expect(genres).toEqual(
			genreMap({
				pop: ['Spotify Artist (Artist)'],
				rock: ['EveryNoise Artist (Artist)'],
			})
		)
		expect(fetchFailed).toBe(false)
		expect(partial).toHaveBeenCalledTimes(2)
		expect(deps.data.getSharedArtistGenres).not.toHaveBeenCalled()
	})

	it('keeps an older in-flight result out of the cache after a source change', async () => {
		const deps = services()
		let resolveNative: (
			value: Array<{ name: string; score: number }>
		) => void = () => undefined
		deps.data.getNativeTrackGenres.mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveNative = resolve
				})
		)
		const settings = {
			...defaultGenreTagsSettings,
			genreSourcesNpSpotify: false,
			genreSourcesNpEveryNoise: false,
			genreSourcesNpDeezer: false,
		}
		const display = createDisplayGenres(settings, deps)
		const old = display.fetchDisplayGenres(track)
		await vi.waitFor(() =>
			expect(deps.data.getNativeTrackGenres).toHaveBeenCalled()
		)
		settings.genreSourcesNpSpotifyTrack = false
		display.invalidate()
		const fresh = await display.fetchDisplayGenres(track)
		resolveNative([{ name: 'rock', score: 1 }])
		expect((await old).has('rock')).toBe(true)
		expect(fresh.size).toBe(0)
		expect(await display.readTrackGenresForBlacklist(track.uri)).toBe(fresh)
	})

	it('shows the confidence, allowed genre, and liked-song reasons from Blacklist rules', async () => {
		const { data, uri } = services()
		const config = {
			sources: { spotify_track: true, deezer: false },
			minSpotifyConfidence: 25,
			enabled: true,
			protectLiked: true,
		}
		const blacklist: GenreTagsDependencies['blacklist'] = {
			getSettings: () => config,
			getRules: () => [{ name: 'rock' }],
			matchesRule: (name, rule) => name === rule.name,
			isTrackExempt: (names) => names.includes('pop'),
			isGenreExcluded: (name) => name === 'pop',
			isTrackLiked: vi.fn().mockResolvedValue(true),
			openManager: vi.fn(),
			editRule: vi.fn(),
			recheckLiveTrack: vi.fn(),
		}
		const status = (entries: Record<string, Array<string>>) =>
			getGenreSkipStatus(genreMap(entries), track.uri, { data, uri, blacklist })
		expect((await status({ rock: ['Spotify Track (24%)'] }))?.text).toBe(
			'Not Auto-Skipped (<25% Confidence)'
		)
		expect((await status({ rock: ['Deezer Album'] }))?.text).toBe(
			'Not Auto-Skipped (Source Disabled)'
		)
		expect(
			(
				await status({
					rock: ['Spotify Track (25%)'],
					pop: ['Spotify Track (32%)'],
				})
			)?.title
		).toContain('POP')
		expect((await status({ rock: ['Spotify Track (25%)'] }))?.text).toBe(
			'Not Auto-Skipped (Liked Song)'
		)
		expect(blacklist.isTrackLiked).toHaveBeenCalledExactlyOnceWith(track.uri)
	})
})
