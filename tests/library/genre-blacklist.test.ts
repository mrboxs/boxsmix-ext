import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { GENRE_ALIASES_RAW } from '../../src/library/data/genre-data.ts'
import { createGenreBlacklist } from '../../src/library/genre-blacklist/controller.ts'
import type {
	BlacklistTrack,
	CachedTrackGenres,
	GenreBlacklistDependencies,
	TrackGenre,
} from '../../src/library/genre-blacklist/dependencies.ts'
import {
	DEFAULT_GENRE_BLACKLIST_STORAGE_VALUES,
	GENRE_BLACKLIST_SETTINGS_KEYS,
	loadGenreBlacklistSettings,
	saveGenreBlacklistSettings,
} from '../../src/library/genre-blacklist/settings.ts'
import type { GenreBlacklistRule } from '../../src/library/genre-blacklist/settings.ts'
import type { GenreMap } from '../../src/library/genre-tags/types.ts'
import type { GenreSources } from '../../src/library/models.ts'

const rulesKey = 'boxsmix-genre-blacklist'
const configKey = 'boxsmix-genre-blacklist-config'
const notifyKey = 'boxsmix-genre-blacklist-notify'
const protectKey = 'boxsmix-genre-blacklist-protect-liked'
const enabledKey = 'boxsmix-genre-blacklist-enabled'
const rockRule = {
	id: 'rock-rule',
	name: 'rock',
	mode: 'contains',
} satisfies GenreBlacklistRule
const aliases = new Map(
	Object.entries(GENRE_ALIASES_RAW).flatMap(([canonical, names]) =>
		names.map((name) => [name, canonical] as const)
	)
)

function normalizeGenre(genre: string) {
	const cleaned = genre.toLowerCase().trim()
	const words = cleaned
		.replaceAll('-', ' ')
		.replaceAll('&', 'and')
		.replace(/\s+/g, ' ')
	return aliases.get(cleaned) ?? aliases.get(words) ?? words
}

function memoryStorage(entries: Record<string, string> = {}) {
	const values = new Map(Object.entries(entries))
	return {
		values,
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value)
		},
	}
}

function deferred<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((complete) => {
		resolve = complete
	})
	return { promise, resolve }
}

function track(id: string): BlacklistTrack {
	return {
		uri: `spotify:track:${id}`,
		name: id,
		artists: [{ uri: 'spotify:artist:artist', name: 'Artist' }],
	}
}

function displayMap(genres: Record<string, Array<string>>): GenreMap {
	return new Map(
		Object.entries(genres).map(([name, sources]) => [
			name,
			{ name, sources: new Set(sources) },
		])
	)
}

function setup({
	rules = [rockRule],
	sources = {},
	minConfidence = 25,
	notify = true,
	protectLiked = true,
}: {
	rules?: Array<GenreBlacklistRule>
	sources?: GenreSources
	minConfidence?: number
	notify?: boolean
	protectLiked?: boolean
} = {}) {
	const storage = memoryStorage({
		[rulesKey]: JSON.stringify(rules),
		[configKey]: JSON.stringify({
			sources: {
				spotify_track: true,
				spotify_artist: false,
				everynoise_artist: false,
				deezer: false,
				...sources,
			},
			minSpotifyConfidence: minConfidence,
		}),
		[notifyKey]: String(notify),
		[protectKey]: String(protectLiked),
	})
	const player = { item: null as BlacklistTrack | null, is_paused: false }
	const spotify = {
		getPlayback: () => player,
		isLocal: (uri: string) => uri.startsWith('spotify:local:'),
		contains: vi
			.fn<GenreBlacklistDependencies['spotify']['contains']>()
			.mockResolvedValue(false),
		isCachedLiked: vi.fn<(uri: string) => boolean>().mockReturnValue(false),
		next: vi.fn(),
		pause: vi.fn(),
	}
	const session = new Map<string, CachedTrackGenres>()
	const spotifyArtists = new Map<string, Array<string>>()
	const data = {
		normalizeGenre,
		formatGenreTitle: (name: string) => name.toUpperCase(),
		isCountryOnly: (name: string) => name === 'indonesia',
		isMood: (name: string) => name === 'chill',
		isWhitelistedGenre: (name: string) => name !== 'unknown genre',
		musicModelGenres: ['chill', 'hip hop'],
		getCatalog: () => [
			{ genre: 'fixture rock', uri: 'spotify:playlist:example' },
		],
		loadCatalog: vi
			.fn<GenreBlacklistDependencies['data']['loadCatalog']>()
			.mockResolvedValue([]),
		readDisplayGenres: vi
			.fn<GenreBlacklistDependencies['data']['readDisplayGenres']>()
			.mockResolvedValue(undefined),
		getDisplaySources: () => ({
			spotify_track: true,
			spotify_artist: false,
			everynoise_artist: false,
			deezer: false,
		}),
		readSessionGenres: (key: string) => session.get(key),
		getNativeTrackGenres: vi
			.fn<GenreBlacklistDependencies['data']['getNativeTrackGenres']>()
			.mockResolvedValue(['indie rock']),
		loadSpotifyArtistGenres: vi
			.fn<GenreBlacklistDependencies['data']['loadSpotifyArtistGenres']>()
			.mockResolvedValue(undefined),
		spotifyArtists,
		everyNoiseArtists: new Map<string, Array<string>>(),
		pendingEveryNoiseArtists: new Map<string, Promise<unknown>>(),
		everyNoiseExpiry: 123,
		getEveryNoiseGenres: vi
			.fn<GenreBlacklistDependencies['data']['getEveryNoiseGenres']>()
			.mockResolvedValue(new Map()),
		getCoreIsrc: vi
			.fn<GenreBlacklistDependencies['data']['getCoreIsrc']>()
			.mockResolvedValue(undefined),
		getDeezerGenres: vi
			.fn<GenreBlacklistDependencies['data']['getDeezerGenres']>()
			.mockResolvedValue([]),
		idb: {
			get: vi
				.fn<GenreBlacklistDependencies['data']['idb']['get']>()
				.mockResolvedValue(null),
			set: vi
				.fn<GenreBlacklistDependencies['data']['idb']['set']>()
				.mockResolvedValue(undefined),
		},
	} satisfies GenreBlacklistDependencies['data']
	const ui = {
		escapeHtml: (name: string) => name,
		escapeRegExp: (name: string) => name,
		addHoverEffect: vi.fn(),
		confirm: vi
			.fn<GenreBlacklistDependencies['ui']['confirm']>()
			.mockResolvedValue('confirm'),
		notify: vi.fn(),
		recordSilentSkip: vi.fn(),
		refreshWindowDisplay: vi.fn(),
		isBlocking: () => false,
		onSettingsChange: vi.fn(),
	}
	const blacklist = createGenreBlacklist({ storage, spotify, data, ui })
	blacklist.loadSettings()
	const songChange = (item: BlacklistTrack) => {
		player.item = item
		return blacklist.onSongChange()
	}
	return { blacklist, data, player, spotify, ui, storage, session, songChange }
}

describe('Genre Blacklist settings and rules', () => {
	it('round-trips the original backup keys, rule fields, and source defaults', () => {
		const rules = [
			{ name: 'rock' },
			{
				id: 'older',
				name: 'metal',
				mode: 'exact',
				enabled: false,
				expandSubgenres: true,
				excludedGenres: ['doom metal'],
			},
		]
		const storage = memoryStorage({
			[rulesKey]: JSON.stringify(rules),
			[enabledKey]: 'false',
			[notifyKey]: 'false',
			[configKey]:
				'{"sources":{"spotify_track":false,"deezer":true},"minSpotifyConfidence":0}',
		})
		const settings = loadGenreBlacklistSettings(storage)
		expect(settings).toEqual({
			rules,
			enabled: false,
			notify: false,
			protectLiked: true,
			config: {
				sources: {
					spotify_track: false,
					spotify_artist: true,
					everynoise_artist: true,
					deezer: true,
				},
				minSpotifyConfidence: 0,
			},
		})
		saveGenreBlacklistSettings(storage, settings)
		const keys = [rulesKey, enabledKey, notifyKey, protectKey, configKey]
		expect(GENRE_BLACKLIST_SETTINGS_KEYS).toEqual(keys)
		expect(Array.from(storage.values.keys()).toSorted()).toEqual(
			keys.toSorted()
		)
		expect(storage.getItem(rulesKey)).toBe(JSON.stringify(rules))
		expect(storage.getItem(protectKey)).toBe('true')
		expect(storage.getItem(configKey)).toBe(JSON.stringify(settings.config))
		expect(DEFAULT_GENRE_BLACKLIST_STORAGE_VALUES).toEqual({
			[rulesKey]: '[]',
			[enabledKey]: 'true',
			[notifyKey]: 'true',
			[protectKey]: 'true',
			[configKey]:
				'{"sources":{"spotify_track":true,"spotify_artist":true,"everynoise_artist":true,"deezer":false},"minSpotifyConfidence":25}',
		})
	})

	it('restores defaults for corrupt storage without dropping valid legacy rules', () => {
		const storage = memoryStorage({
			[rulesKey]: '[null,{"name":"rock"}]',
			[configKey]: '{bad JSON',
		})
		expect(loadGenreBlacklistSettings(storage).rules).toEqual([
			{ name: 'rock' },
		])
		expect(
			loadGenreBlacklistSettings(storage).config.minSpotifyConfidence
		).toBe(25)
	})

	it('matches spelling variants, exact and contains rules, related styles, and exceptions', () => {
		const { blacklist } = setup()
		expect(
			blacklist.matchesRule('HIP-HOP', { name: 'hip hop', mode: 'exact' })
		).toBe(true)
		expect(
			blacklist.matchesRule('indie rock', { ...rockRule, mode: 'exact' })
		).toBe(false)
		expect(blacklist.matchesRule('indie rock', { name: 'rock' })).toBe(true)
		expect(
			blacklist.matchesRule('indie rock', { ...rockRule, enabled: false })
		).toBe(false)
		expect(
			blacklist.matchesRule('chill', { name: 'chill', mode: 'exact' })
		).toBe(false)
		const electronic: GenreBlacklistRule = {
			name: 'electronic',
			mode: 'exact',
			expandSubgenres: true,
			excludedGenres: ['acid-house'],
		}
		expect(
			blacklist.matchesRule('acid house', { ...electronic, excludedGenres: [] })
		).toBe(true)
		expect(blacklist.matchesRule('acid house', electronic)).toBe(false)
		expect(blacklist.isGenreExcluded('Acid House', electronic)).toBe(true)
		expect(
			blacklist.isTrackExempt(['electronic', 'Acid House'], electronic)
		).toBe(true)
	})
})

describe('Genre Blacklist playback', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it('debounces songchange by 300 ms and only evaluates the new current track', async () => {
		const { songChange, spotify, ui, data } = setup()
		await songChange(track('first'))
		await vi.advanceTimersByTimeAsync(200)
		await songChange(track('second'))
		await vi.advanceTimersByTimeAsync(299)
		expect(data.getNativeTrackGenres).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(data.getNativeTrackGenres).toHaveBeenCalledExactlyOnceWith(
			'spotify:track:second'
		)
		expect(spotify.next).toHaveBeenCalledTimes(1)
		expect(ui.notify).toHaveBeenCalledExactlyOnceWith(
			"Auto-skipped: second — Artist (Matched: 'INDIE ROCK')"
		)
	})

	it('waits for the Genre Tags cache, consumes prefetch once, and checks Liked Songs again', async () => {
		const { blacklist, songChange, data, spotify } = setup()
		const queued = track('queued')
		const display = deferred<void>()
		data.readDisplayGenres.mockResolvedValue(
			displayMap({ 'indie rock': ['Spotify Track (90%)'] })
		)
		const warming = blacklist.prefetch(queued, display.promise)
		await vi.advanceTimersByTimeAsync(0)
		expect(data.readDisplayGenres).not.toHaveBeenCalled()
		display.resolve()
		await warming
		expect(spotify.next).not.toHaveBeenCalled()
		expect(data.getNativeTrackGenres).not.toHaveBeenCalled()
		spotify.contains.mockResolvedValueOnce([true])
		expect(await songChange(queued)).toBe(false)
		expect(spotify.next).not.toHaveBeenCalled()
		expect(spotify.contains).toHaveBeenCalledTimes(2)
		expect(await songChange(queued)).toBe(false)
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).toHaveBeenCalledTimes(1)
	})

	it('uses prefetched matches immediately and preserves cached misses until invalidated', async () => {
		const { blacklist, songChange, data, spotify } = setup()
		const match = track('immediate')
		await blacklist.prefetch(match, Promise.resolve())
		expect(await songChange(match)).toBe(true)
		expect(spotify.next).toHaveBeenCalledTimes(1)
		const miss = track('miss')
		data.getNativeTrackGenres.mockResolvedValueOnce([])
		await blacklist.prefetch(miss, Promise.resolve())
		expect(await songChange(miss)).toBe(false)
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).toHaveBeenCalledTimes(1)
		await blacklist.prefetch(miss, Promise.resolve())
		blacklist.invalidatePrefetch()
		expect(await songChange(miss)).toBe(false)
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).toHaveBeenCalledTimes(2)
	})

	it('continues songchange handling when a prefetched match cannot skip a paused track', async () => {
		const { blacklist, player, songChange, spotify } = setup()
		const queued = track('paused')
		await blacklist.prefetch(queued, Promise.resolve())
		player.is_paused = true

		expect(await songChange(queued)).toBe(false)
		expect(spotify.next).not.toHaveBeenCalled()
		expect(spotify.pause).not.toHaveBeenCalled()
	})

	it('rejects a late prefetched check from an earlier play of the same URI', async () => {
		const { blacklist, songChange, spotify } = setup()
		const queued = track('replayed')
		await blacklist.prefetch(queued, Promise.resolve())
		const membership = deferred<boolean>()
		spotify.contains.mockReturnValueOnce(membership.promise)
		const firstPlay = songChange(queued)
		await songChange(queued)

		membership.resolve(false)
		expect(await firstPlay).toBe(false)
		expect(spotify.next).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).toHaveBeenCalledTimes(1)
	})

	it('discards an in-flight prefetch when rules reload', async () => {
		const { blacklist, songChange, data, spotify, storage } = setup({
			sources: { deezer: true },
		})
		const queued = { ...track('queued'), isrc: 'USABC2600123' }
		const extraSource = deferred<Array<string>>()
		data.getDeezerGenres.mockReturnValueOnce(extraSource.promise)
		const pending = blacklist.prefetch(queued, Promise.resolve())
		await vi.advanceTimersByTimeAsync(0)
		expect(data.getNativeTrackGenres).toHaveBeenCalledTimes(1)
		expect(data.getDeezerGenres).toHaveBeenCalledTimes(1)
		storage.setItem(rulesKey, '[{"name":"jazz","mode":"exact"}]')
		blacklist.loadSettings()
		extraSource.resolve([])
		await pending
		expect(await songChange(queued)).toBe(false)
		await vi.advanceTimersByTimeAsync(300)
		expect(data.getNativeTrackGenres).toHaveBeenCalledTimes(2)
		expect(spotify.next).not.toHaveBeenCalled()
	})

	it.each([true, false])(
		'retries a live evaluation after library invalidation with Liked Songs protection set to %s',
		async (protectLiked) => {
			const { blacklist, songChange, data, spotify } = setup({ protectLiked })
			const oldGenres = deferred<ReadonlyArray<TrackGenre>>()
			data.getNativeTrackGenres.mockReturnValueOnce(oldGenres.promise)
			await songChange(track('current'))
			await vi.advanceTimersByTimeAsync(300)
			expect(data.getNativeTrackGenres).toHaveBeenCalledTimes(1)

			blacklist.invalidatePrefetch({ retryLive: true })
			await vi.advanceTimersByTimeAsync(0)
			expect(data.getNativeTrackGenres).toHaveBeenCalledTimes(2)
			expect(spotify.contains).toHaveBeenCalledTimes(protectLiked ? 2 : 0)
			expect(spotify.next).toHaveBeenCalledTimes(1)

			oldGenres.resolve(['indie rock'])
			await vi.advanceTimersByTimeAsync(0)
			expect(spotify.next).toHaveBeenCalledTimes(1)
		}
	)

	it('rechecks a newly liked track when library invalidation interrupts a prefetched check', async () => {
		const { blacklist, songChange, data, spotify } = setup()
		const queued = track('newly-liked')
		await blacklist.prefetch(queued, Promise.resolve())
		const staleMembership = deferred<boolean>()
		spotify.contains
			.mockReturnValueOnce(staleMembership.promise)
			.mockResolvedValueOnce([true])
		const pending = songChange(queued)

		blacklist.invalidatePrefetch({ retryLive: true })
		staleMembership.resolve(false)
		expect(await pending).toBe(false)
		await vi.advanceTimersByTimeAsync(0)
		expect(spotify.contains).toHaveBeenCalledTimes(3)
		expect(data.getNativeTrackGenres).toHaveBeenCalledTimes(1)
		expect(spotify.next).not.toHaveBeenCalled()
	})

	it('shares a pending evaluation across live rechecks and skips once', async () => {
		const { blacklist, data, player, spotify } = setup()
		player.item = track('current')
		const genres = deferred<ReadonlyArray<TrackGenre>>()
		data.getNativeTrackGenres.mockReturnValue(genres.promise)
		blacklist.recheckLiveTrack()
		blacklist.recheckLiveTrack()
		await vi.advanceTimersByTimeAsync(0)
		expect(data.getNativeTrackGenres).toHaveBeenCalledTimes(1)
		genres.resolve(['indie rock'])
		await vi.advanceTimersByTimeAsync(0)
		expect(spotify.next).toHaveBeenCalledTimes(1)
	})

	it('skips a new play of the same URI even when it shares the first genre lookup', async () => {
		const { blacklist, songChange, data, spotify } = setup({
			sources: { deezer: true },
		})
		const song = { ...track('repeat'), isrc: 'USABC2600123' }
		const deezer = deferred<Array<string>>()
		data.getDeezerGenres.mockReturnValue(deezer.promise)
		await songChange(song)
		await vi.advanceTimersByTimeAsync(300)
		expect(data.getDeezerGenres).toHaveBeenCalledTimes(1)
		expect(spotify.next).toHaveBeenCalledTimes(1)

		await songChange(song)
		await vi.advanceTimersByTimeAsync(300)
		expect(data.getNativeTrackGenres).toHaveBeenCalledTimes(1)
		deezer.resolve([])
		await vi.advanceTimersByTimeAsync(0)
		blacklist.recheckLiveTrack()
		await vi.advanceTimersByTimeAsync(0)
		expect(spotify.next).toHaveBeenCalledTimes(2)
		expect(data.getNativeTrackGenres).toHaveBeenCalledTimes(1)
	})

	it('honors source selection and the rounded Spotify confidence threshold', async () => {
		const { songChange, data, spotify } = setup({ minConfidence: 25 })
		data.readDisplayGenres.mockResolvedValueOnce(
			displayMap({
				'indie rock': [
					'Spotify Track (24%)',
					'Spotify Artist (Artist)',
					'Deezer Album',
				],
			})
		)
		await songChange(track('cached'))
		await vi.advanceTimersByTimeAsync(300)
		expect(data.getNativeTrackGenres).not.toHaveBeenCalled()
		expect(data.loadSpotifyArtistGenres).not.toHaveBeenCalled()
		expect(data.getDeezerGenres).not.toHaveBeenCalled()
		expect(spotify.next).not.toHaveBeenCalled()
		data.getNativeTrackGenres.mockResolvedValueOnce([
			{ name: 'indie rock', score: 0.245 },
		])
		await songChange(track('native'))
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).toHaveBeenCalledTimes(1)
	})

	it('checks native Spotify tags below the display cache cutoff', async () => {
		const { songChange, data, spotify } = setup({ minConfidence: 0 })
		data.readDisplayGenres.mockResolvedValue(new Map())
		data.getNativeTrackGenres.mockResolvedValue([
			{ name: 'indie rock', score: 0.04 },
		])
		await songChange(track('low-confidence'))
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).toHaveBeenCalledTimes(1)
	})

	it('uses session genres by ISRC and waits for a cross-source exception', async () => {
		const { songChange, data, session, spotify } = setup({
			rules: [{ ...rockRule, excludedGenres: ['dream pop'] }],
			sources: { spotify_artist: true },
		})
		const song = { ...track('exempt'), isrc: 'USABC2600123' }
		session.set(song.isrc, {
			spotify_track_genres: ['indie rock'],
			_spotify_track_genre_scores: { 'indie rock': 0.9 },
		})
		const waitForArtist = deferred<void>()
		data.loadSpotifyArtistGenres.mockReturnValue(waitForArtist.promise)
		await songChange(song)
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).not.toHaveBeenCalled()
		expect(data.getNativeTrackGenres).not.toHaveBeenCalled()
		expect(data.loadSpotifyArtistGenres).toHaveBeenCalledExactlyOnceWith([
			'artist',
		])
		data.spotifyArtists.set('artist', ['dream-pop'])
		waitForArtist.resolve()
		await vi.advanceTimersByTimeAsync(0)
		expect(spotify.next).not.toHaveBeenCalled()
	})

	it('reads EveryNoise and Deezer with the existing cache keys and source precedence', async () => {
		const { songChange, data, spotify, ui } = setup({
			sources: { spotify_track: false, everynoise_artist: true, deezer: true },
		})
		data.getCoreIsrc.mockResolvedValue('USABC2600123')
		const deezer = deferred<Array<string>>()
		data.getDeezerGenres.mockReturnValue(deezer.promise)
		data.getEveryNoiseGenres.mockResolvedValue(
			new Map([['artist', ['indonesia', 'unknown genre', 'garage rock']]])
		)
		await songChange(track('sources'))
		await vi.advanceTimersByTimeAsync(300)
		expect(data.idb.get).toHaveBeenCalledWith(
			'everyNoiseArtistTags',
			'artist',
			123
		)
		expect(data.idb.get).toHaveBeenCalledWith('deezerGenres', 'USABC2600123')
		expect(data.idb.set).toHaveBeenCalledWith(
			'everyNoiseArtistTags',
			'artist',
			['garage rock']
		)
		expect(spotify.next).toHaveBeenCalledTimes(1)
		deezer.resolve(['blues rock'])
		await vi.advanceTimersByTimeAsync(0)
		expect(data.idb.set).toHaveBeenCalledWith('deezerGenres', 'USABC2600123', [
			'blues rock',
		])
		expect(ui.notify).toHaveBeenCalledExactlyOnceWith(
			"Auto-skipped: sources — Artist (Matched: 'GARAGE ROCK')"
		)
	})

	it('uses the liked cache when membership is unavailable and ignores local, paused, or replaced tracks', async () => {
		const { songChange, spotify, data, player } = setup()
		spotify.contains.mockRejectedValueOnce(new Error('LibraryAPI unavailable'))
		spotify.isCachedLiked.mockReturnValueOnce(true)
		await songChange(track('liked'))
		await vi.advanceTimersByTimeAsync(300)
		expect(data.getNativeTrackGenres).not.toHaveBeenCalled()
		await songChange({ uri: 'spotify:local:artist:album:track:123' })
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.contains).toHaveBeenCalledTimes(1)
		player.is_paused = true
		await songChange(track('paused'))
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).not.toHaveBeenCalled()
		player.is_paused = false
		await songChange(track('old'))
		player.item = track('current')
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).not.toHaveBeenCalled()
	})

	it('records silent skips and pauses on the fourth close match', async () => {
		const { songChange, spotify, ui } = setup({
			notify: false,
			protectLiked: false,
		})
		for (const id of ['one', 'two', 'three', 'four']) {
			await songChange(track(id))
			await vi.advanceTimersByTimeAsync(300)
		}
		expect(spotify.contains).not.toHaveBeenCalled()
		expect(spotify.next).toHaveBeenCalledTimes(3)
		expect(ui.recordSilentSkip).toHaveBeenCalledTimes(3)
		expect(spotify.pause).toHaveBeenCalledTimes(1)
		expect(ui.notify).toHaveBeenCalledExactlyOnceWith(
			expect.stringContaining('4 consecutive tracks'),
			'warning',
			8000
		)
		await vi.advanceTimersByTimeAsync(4000)
		await songChange(track('later'))
		await vi.advanceTimersByTimeAsync(300)
		expect(spotify.next).toHaveBeenCalledTimes(4)
	})
})
