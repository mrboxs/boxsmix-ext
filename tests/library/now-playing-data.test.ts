import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
	createNowPlayingBar,
	getNowPlayingBarElements,
	getRenderedData,
} from '../../src/library/now-playing-data/bar.ts'
import { createNowPlayingData } from '../../src/library/now-playing-data/controller.ts'
import type {
	NowPlayingDependencies,
	NowPlayingMetadata,
	NowPlayingTrack,
	ReleaseDateDetails,
} from '../../src/library/now-playing-data/dependencies.ts'
import {
	formatItemValue,
	getNowPlayingMetadataTrack,
	readNowPlayingMetadata,
} from '../../src/library/now-playing-data/metadata.ts'
import {
	isDefaultNowPlayingConfig,
	loadNowPlayingSettings,
	NOW_PLAYING_CONFIG_KEY,
	saveNowPlayingSettings,
} from '../../src/library/now-playing-data/settings.ts'
import type { NowPlayingConfig } from '../../src/library/now-playing-data/settings.ts'

vi.mock(import('../../src/library/now-playing-data/bar.ts'), () => ({
	createNowPlayingBar: vi.fn(),
	getNowPlayingBarElements: vi.fn(),
	getRenderedData: vi.fn(),
}))

const enabledKey = 'boxsmix-show-now-playing-data'
const typeKey = 'boxsmix-now-playing-data-type'
const positionKey = 'boxsmix-now-playing-data-position'

function memoryStorage(entries: Record<string, string> = {}) {
	const values = new Map(Object.entries(entries))
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value)
		},
	}
}

function fixtureConfig(): NowPlayingConfig {
	return {
		title: {
			enabled: true,
			items: [
				{ id: 'original', type: 'releaseDate', format: 'YYYY', separator: '' },
			],
		},
		artist: {
			enabled: false,
			items: [
				{ id: 'plays', type: 'playCount', format: 'raw', separator: '|' },
			],
		},
	}
}

function mockMetadata() {
	return {
		getReleaseDate: vi
			.fn<NowPlayingMetadata['getReleaseDate']>()
			.mockResolvedValue({ releaseDate: '2021-01-19' }),
		getTrueReleaseDate: vi
			.fn<NowPlayingMetadata['getTrueReleaseDate']>()
			.mockResolvedValue({
				trueReleaseDate: '2018-04',
				trueAlbumId: 'original',
			}),
		getPlayCount: vi
			.fn<NowPlayingMetadata['getPlayCount']>()
			.mockResolvedValue({ playCount: 0 }),
		getPopularity: vi
			.fn<NowPlayingMetadata['getPopularity']>()
			.mockResolvedValue(0),
		prefetchPopularity: vi
			.fn<NowPlayingMetadata['prefetchPopularity']>()
			.mockResolvedValue(undefined),
		getAudioStats: vi
			.fn<NowPlayingMetadata['getAudioStats']>()
			.mockResolvedValue({
				first: { tempo: 120.4, energy: 42, key_raw: 0, mode: 0, camelot: '5A' },
			}),
	}
}

function makeTrack(id: string): NowPlayingTrack {
	return {
		uri: `spotify:track:${id}`,
		name: 'Track',
		artists: [{ name: 'Artist' }],
	}
}

function deferredReleaseDate() {
	let resolve!: (details: ReleaseDateDetails) => void
	const promise = new Promise<ReleaseDateDetails>((complete) => {
		resolve = complete
	})
	return { promise, resolve }
}

function makeElements() {
	const element = (textContent = '') =>
		({ textContent, isConnected: true }) as HTMLElement
	return {
		title: element('Track'),
		artist: element('Artist'),
		trackInfo: element(),
		widget: element(),
	}
}

function setup(config = fixtureConfig(), enabled = true) {
	const storage = memoryStorage({
		[enabledKey]: String(enabled),
		[NOW_PLAYING_CONFIG_KEY]: JSON.stringify(config),
	})
	const playback = { track: makeTrack('first') }
	const metadata = mockMetadata()
	const deps: NowPlayingDependencies = {
		storage,
		metadata,
		spotify: {
			getPlayingTrack: () => playback.track,
			isLocalTrack: () => false,
			navigate: vi.fn(),
		},
		formatKey: vi.fn(),
		escapeHtml: (text) => text,
		notify: vi.fn(),
		onSettingsChange: vi.fn(),
	}
	const bar = { cleanup: vi.fn(), cleanupOutside: vi.fn(), render: vi.fn() }
	vi.mocked(createNowPlayingBar).mockReturnValue(bar)
	const elements = makeElements()
	vi.mocked(getNowPlayingBarElements).mockReturnValue(elements)
	const feature = createNowPlayingData(deps)
	feature.loadSettings()
	return { feature, storage, playback, bar, elements, metadata }
}

afterEach(() => {
	vi.resetAllMocks()
	vi.useRealTimers()
})

describe('Now Playing settings', () => {
	it('starts disabled with the default release date and persists the v2 format', () => {
		const storage = memoryStorage()
		const { config, enabled } = loadNowPlayingSettings(storage)
		expect(enabled).toBe(false)
		expect(config.title).toMatchObject({
			enabled: false,
			items: [{ type: 'releaseDate', format: 'YYYY-MM-DD', separator: '•' }],
		})
		expect(config.artist).toEqual({ enabled: false, items: [] })
		expect(storage.getItem(NOW_PLAYING_CONFIG_KEY)).toBe(JSON.stringify(config))
		expect(isDefaultNowPlayingConfig(JSON.stringify(config))).toBe(true)
	})

	it.each(['|', '', null])(
		'preserves a customized separator %j in backups while disabled',
		(separator) => {
			const { config } = loadNowPlayingSettings(memoryStorage())
			config.title.items[0].separator = separator
			expect(isDefaultNowPlayingConfig(JSON.stringify(config))).toBe(false)
		}
	)

	it('preserves saved artist items in backups while both sections are disabled', () => {
		const { config } = loadNowPlayingSettings(memoryStorage())
		config.artist.items.push({ type: 'tempo', format: 'raw' })
		expect(isDefaultNowPlayingConfig(JSON.stringify(config))).toBe(false)
	})

	it.each([
		['trueReleaseDate', 'boxsmix-now-playing-data-format', 'MMM D, YYYY'],
		['playCount', 'boxsmix-now-playing-play-count-format', 'abbreviated'],
		['tempo', 'boxsmix-now-playing-tempo-format', 'raw'],
		['energy', 'boxsmix-now-playing-energy-format', 'decimal'],
		['danceability', 'boxsmix-now-playing-danceability-format', 'with_unit'],
		['valence', 'boxsmix-now-playing-valence-format', 'tier'],
		['key', 'boxsmix-now-playing-key-format', 'openkey'],
		['popularity', 'boxsmix-now-playing-popularity-format', 'with_label'],
	])(
		'migrates legacy %s to the artist byline with its saved format',
		(type, formatKey, format) => {
			const storage = memoryStorage({
				[enabledKey]: 'true',
				[typeKey]: type,
				[positionKey]: '.main-trackInfo-artists',
				[formatKey]: format,
				'boxsmix-now-playing-separator': ' / ',
			})
			const settings = loadNowPlayingSettings(storage)
			expect(settings.enabled).toBe(true)
			expect(settings.config.title).toEqual({ enabled: false, items: [] })
			expect(settings.config.artist).toMatchObject({
				enabled: true,
				items: [{ type, format, separator: ' / ' }],
			})
			expect(loadNowPlayingSettings(storage).config).toEqual(settings.config)
		}
	)

	it('prefers v2 items and keeps legacy keys during backup round trips', () => {
		const original = fixtureConfig()
		const storage = memoryStorage({
			[NOW_PLAYING_CONFIG_KEY]: JSON.stringify(original),
			[enabledKey]: 'true',
			[typeKey]: 'tempo',
			[positionKey]: '.main-trackInfo-artists',
		})
		const settings = loadNowPlayingSettings(storage)
		expect(settings.config).toEqual(original)
		settings.enabled = false
		settings.config.title.enabled = false
		saveNowPlayingSettings(storage, settings)
		expect(storage.getItem(enabledKey)).toBe('false')
		expect(storage.getItem(typeKey)).toBe('tempo')
		expect(storage.getItem(positionKey)).toBe('.main-trackInfo-artists')
		expect(loadNowPlayingSettings(storage).config).toEqual(settings.config)
	})

	it('fills missing sections and falls back to legacy settings for an invalid v2 config', () => {
		const config = fixtureConfig()
		const storage = memoryStorage({
			[NOW_PLAYING_CONFIG_KEY]: JSON.stringify({ title: config.title }),
			[enabledKey]: 'true',
			[typeKey]: 'tempo',
		})
		expect(loadNowPlayingSettings(storage).config).toEqual({
			title: config.title,
			artist: { enabled: false, items: [] },
		})
		storage.setItem(NOW_PLAYING_CONFIG_KEY, '{')
		expect(loadNowPlayingSettings(storage).config.title).toMatchObject({
			enabled: true,
			items: [{ type: 'tempo', format: 'with_unit' }],
		})
	})
})

describe('Now Playing metadata', () => {
	it('reads each required source and reuses one audio lookup for all audio values', async () => {
		const metadata = mockMetadata()
		const track = getNowPlayingMetadataTrack({
			uri: 'spotify:track:first',
			name: '',
			metadata: { title: 'Fixture', album_uri: 'spotify:album:album' },
		})
		const values = await readNowPlayingMetadata(
			metadata,
			new Set([
				'releaseDate',
				'trueReleaseDate',
				'playCount',
				'tempo',
				'energy',
				'key',
				'popularity',
			]),
			track
		)
		expect(metadata.getReleaseDate).toHaveBeenCalledWith({
			uri: 'spotify:track:first',
			name: 'Fixture',
			albumUri: 'spotify:album:album',
		})
		expect(metadata.getTrueReleaseDate).toHaveBeenCalledWith(track)
		expect(metadata.getPlayCount).toHaveBeenCalledWith({
			name: 'Fixture',
			track: { id: 'first', album: { id: 'album' } },
		})
		expect(metadata.getPopularity).toHaveBeenCalledExactlyOnceWith('first')
		expect(metadata.getAudioStats).toHaveBeenCalledExactlyOnceWith(['first'])
		const formatKey = vi.fn().mockReturnValue('5A')
		const format = (type: string, style: string) =>
			formatItemValue(values, { type, format: style }, formatKey)
		expect(format('releaseDate', 'MM-DD-YYYY')).toBe('01-19-2021')
		expect(format('trueReleaseDate', 'YYYY-MM-DD')).toBe('2018-04')
		expect(format('playCount', 'abbreviated')).toBe('<1K')
		expect(format('popularity', 'percentage')).toBe('0%')
		expect(format('tempo', 'with_unit')).toBe('120 BPM')
		expect(format('energy', 'decimal')).toBe('0.42')
		expect(format('key', 'camelot')).toBe('5A')
		expect(formatKey).toHaveBeenCalledExactlyOnceWith(0, 0, 'camelot', '5A')
	})

	it('omits missing values and retains the formatter placeholder for invalid tempo', () => {
		const formatKey = vi.fn()
		expect(formatItemValue({}, { type: 'key' }, formatKey)).toBeNull()
		expect(
			formatItemValue({ playCount: 'N/A' }, { type: 'playCount' }, formatKey)
		).toBeNull()
		expect(
			formatItemValue({ popularity: -1 }, { type: 'popularity' }, formatKey)
		).toBeNull()
		expect(
			formatItemValue(
				{ releaseDate: { releaseDate: null } },
				{ type: 'releaseDate' },
				formatKey
			)
		).toBeNull()
		expect(
			formatItemValue({ audio: { tempo: 0 } }, { type: 'tempo' }, formatKey)
		).toBe('―')
		expect(formatKey).not.toHaveBeenCalled()
	})

	it('prefetches enabled positions, sharing one audio request and skipping play count without an album', () => {
		const config: NowPlayingConfig = {
			title: {
				enabled: true,
				items: [{ type: 'playCount' }, { type: 'tempo' }],
			},
			artist: {
				enabled: true,
				items: [{ type: 'energy' }, { type: 'popularity' }],
			},
		}
		const { feature, metadata, storage } = setup(config)
		const track = { uri: 'spotify:track:queued', name: 'Queued' }
		expect(feature.hasPrefetchData()).toBe(true)
		feature.prefetch(track)
		expect(metadata.getAudioStats).toHaveBeenCalledExactlyOnceWith(['queued'])
		expect(metadata.prefetchPopularity).toHaveBeenCalledExactlyOnceWith(
			'queued'
		)
		expect(metadata.getPlayCount).not.toHaveBeenCalled()
		expect(metadata.getPopularity).not.toHaveBeenCalled()
		feature.prefetch({ ...track, albumId: 'album' })
		expect(metadata.getPlayCount).toHaveBeenCalledExactlyOnceWith({
			...track,
			albumId: 'album',
		})

		storage.setItem(enabledKey, 'false')
		feature.loadSettings()
		expect(feature.hasPrefetchData()).toBe(false)
		feature.prefetch(track)
		expect(metadata.getAudioStats).toHaveBeenCalledTimes(2)
	})
})

describe('Now Playing lifecycle', () => {
	it('deduplicates the same widget and discards metadata from an older song', async () => {
		const { feature, playback, bar, metadata } = setup()
		const pending = deferredReleaseDate()
		metadata.getReleaseDate.mockReturnValueOnce(pending.promise)
		const first = feature.display()
		await feature.display()
		expect(metadata.getReleaseDate).toHaveBeenCalledTimes(1)

		playback.track = makeTrack('second')
		await feature.display()
		pending.resolve({ releaseDate: '2000' })
		await first
		expect(bar.render).toHaveBeenCalledTimes(1)
		expect(bar.render.mock.calls[0][3]).toMatchObject({
			uri: 'spotify:track:second',
		})
	})

	it('reconciles the new widget and keeps the Genre Tags callback independent', async () => {
		vi.useFakeTimers()
		const { feature, bar, storage } = setup()
		await feature.display()
		const replacement = makeElements()
		vi.mocked(getNowPlayingBarElements).mockReturnValue(replacement)
		const reconcileTags = vi.fn()
		feature.scheduleUiCheck(reconcileTags)
		feature.scheduleUiCheck(reconcileTags)
		await vi.advanceTimersByTimeAsync(150)
		expect(bar.render).toHaveBeenCalledTimes(2)
		expect(bar.render.mock.calls[1][0]).toBe(replacement.title)
		expect(reconcileTags).toHaveBeenCalledExactlyOnceWith(
			'spotify:track:first',
			replacement.trackInfo
		)

		storage.setItem(
			NOW_PLAYING_CONFIG_KEY,
			JSON.stringify({ title: { enabled: false, items: [] } })
		)
		feature.loadSettings()
		await feature.display(true)
		feature.scheduleUiCheck(reconcileTags)
		await vi.advanceTimersByTimeAsync(150)
		expect(reconcileTags).toHaveBeenCalledTimes(2)
		expect(bar.render).toHaveBeenCalledTimes(2)
	})

	it('cleans up when disabled while metadata is still pending', async () => {
		const { feature, bar, storage, metadata } = setup()
		const pending = deferredReleaseDate()
		metadata.getReleaseDate.mockReturnValueOnce(pending.promise)
		const render = feature.display()
		storage.setItem(enabledKey, 'false')
		const config = fixtureConfig()
		config.title.enabled = false
		storage.setItem(NOW_PLAYING_CONFIG_KEY, JSON.stringify(config))
		feature.loadSettings()
		await feature.display(true)
		pending.resolve({ releaseDate: '2000' })
		await render
		expect(bar.cleanup).toHaveBeenLastCalledWith()
		expect(bar.render).not.toHaveBeenCalled()
	})

	it('forces a refresh on the same track after settings are restored', async () => {
		const { feature, bar, storage, elements } = setup()
		await feature.display()
		const remove = vi.fn()
		const displayed = {
			dataset: { renderedForUri: 'spotify:track:first' },
			remove,
		} as unknown as HTMLElement
		vi.mocked(getRenderedData).mockImplementation((element) =>
			element === elements.title ? displayed : undefined
		)
		await feature.display()
		expect(bar.render).toHaveBeenCalledTimes(1)

		const config = fixtureConfig()
		config.title.items[0].format = 'MMM D, YYYY'
		storage.setItem(NOW_PLAYING_CONFIG_KEY, JSON.stringify(config))
		feature.loadSettings()
		await feature.display(true)
		expect(bar.render).toHaveBeenCalledTimes(2)
		expect(bar.render.mock.calls[1][2]).toEqual(config.title.items)
		expect(remove).toHaveBeenCalledTimes(1)
	})
})
