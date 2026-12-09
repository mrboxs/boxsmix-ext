import { afterEach, expect, test, vi } from 'vite-plus/test'
import { createBoxsmixCache } from '../../src/library/cache.ts'
import { createExtraColumnBatchReads } from '../../src/library/extra-columns/batch-metadata.ts'
import { createColumnDisplay } from '../../src/library/extra-columns/cell-display.ts'
import { createColumnSettings } from '../../src/library/extra-columns/columns.ts'
import type {
	ColumnAudioStats,
	ExtraColumnMetadataServices,
} from '../../src/library/extra-columns/dependencies.ts'
import { createExtraColumnMetadataCache } from '../../src/library/extra-columns/metadata-cache.ts'
import { createPlaylistColumnSort } from '../../src/library/extra-columns/playlist-sort.ts'
import {
	createExtraColumnsSettings,
	EXTRA_COLUMNS_CONFIG_KEY,
	EXTRA_COLUMN_WIDTHS_KEY,
	isDefaultExtraColumnsSetting,
} from '../../src/library/extra-columns/settings.ts'
import type { ExtraColumn } from '../../src/library/extra-columns/settings.ts'
import type { BoxsmixStoreValues } from '../../src/library/models.ts'
import { createPlaylistContents } from '../../src/spotify/playlist-contents.ts'
import type {
	PlaylistContentsAPI,
	PlaylistItem,
	PlaylistQuery,
} from '../../src/spotify/playlist-contents.ts'
import {
	physicalPlaylistMethods,
	resumePlaylistRow,
	snapshotPlaylistView,
} from '../../src/spotify/playlist-host.ts'
import type { PlayerAPI } from '../../src/spotify/spicetify.ts'
import { getTracklistTrackUri } from '../../src/spotify/tracklist-host.ts'

function localSettings(initial: Record<string, string> = {}) {
	const entries = new Map(Object.entries(initial))
	const storage = {
		getItem: (key: string) => entries.get(key) ?? null,
		setItem: (key: string, value: string) => {
			entries.set(key, value)
		},
	}
	return { storage, ...createExtraColumnsSettings(storage) }
}

function columnSettings(app: ReturnType<typeof localSettings>) {
	return createColumnSettings({
		settings: app,
		getReleaseDateFormat: () => 'YYYY-MM-DD',
		getKeyDisplayMode: () => 'standard',
		saveSettings: app.save,
		refreshExtraColumnsForContext: vi.fn(),
		handleExtraColumnConfigChanged: vi.fn(),
		syncOpenExtraColumnsUi: vi.fn(),
		syncPlaylistViewSortHeaders: vi.fn(),
	})
}

test('migrates all legacy slots and round-trips v1 settings and widths', () => {
	const app = localSettings({
		'boxsmix-show-additional-column': 'true',
		'boxsmix-show-second-additional-column': 'true',
		'boxsmix-selected-column-type': 'tempo',
		'boxsmix-selected-second-column-type': 'playCount',
		'boxsmix-show-album-column': 'true',
		'boxsmix-selected-album-column-type': 'playCount',
		'boxsmix-show-artist-column': 'false',
		'boxsmix-selected-artist-column-type': 'key',
		'boxsmix-remove-date-added': 'true',
		[EXTRA_COLUMN_WIDTHS_KEY]:
			'{"playlist|n:ALBUM|e:playCount,tempo":[34,25,14,17,10]}',
	})
	app.load()
	expect(
		JSON.parse(app.storage.getItem(EXTRA_COLUMNS_CONFIG_KEY) ?? '')
	).toEqual({
		playlist: {
			enabled: true,
			columns: [
				{ id: 'playlist2', type: 'playCount', enabled: true },
				{ id: 'playlist1', type: 'tempo', enabled: true },
			],
		},
		album: {
			enabled: true,
			columns: [{ id: 'album1', type: 'releaseDate', enabled: true }],
		},
		artist: {
			enabled: true,
			columns: [{ id: 'artist1', type: 'key', enabled: false }],
		},
	})
	expect(app.settings.removeDateAdded).toBe(true)
	const layout = 'playlist|n:ALBUM|e:playCount,tempo'
	expect(app.settings.widths.layouts[layout]).toEqual([34, 25, 14, 17, 10])
	app.settings.widths.layouts[layout] = [36, 23, 14, 17, 10]
	app.settings.widths.cols['playlist:extra:playCount'] = 14
	app.save()
	expect(
		JSON.parse(app.storage.getItem(EXTRA_COLUMN_WIDTHS_KEY) ?? '')
	).toEqual({
		layouts: { [layout]: [36, 23, 14, 17, 10] },
		cols: { 'playlist:extra:playCount': 14 },
	})
	app.load()
	expect(app.settings.config.playlist.columns.map(({ id }) => id)).toEqual([
		'playlist2',
		'playlist1',
	])
	expect(app.settings.widths.cols['playlist:extra:playCount']).toBe(14)
})

test('v1 configuration takes precedence and keeps hidden columns in stored order', () => {
	const app = localSettings({
		'boxsmix-show-additional-column': 'true',
		[EXTRA_COLUMNS_CONFIG_KEY]: JSON.stringify({
			playlist: {
				enabled: true,
				columns: [
					{
						id: 'custom',
						type: 'key',
						enabled: true,
						format: ' camelot ',
						align: 'right',
					},
					{
						id: 'playlist1',
						type: 'releaseDate',
						enabled: false,
						format: 'YYYY',
					},
					{ id: 'custom', type: 'tempo', enabled: true },
				],
			},
			album: {
				enabled: true,
				columns: [{ id: 'album1', type: 'playCount', enabled: true }],
			},
		}),
	})
	app.load()
	const columns = columnSettings(app)
	expect(columns.getActiveExtraColumns('playlist')).toMatchObject([
		{ id: 'custom', format: 'camelot', align: 'right', minW: 58 },
	])
	expect(columns.getActiveExtraColumns('album')).toMatchObject([
		{ type: 'releaseDate' },
	])
	columns.setExtraColumnEnabled('playlist', 'playlist1', true)
	columns.reorderExtraColumns('playlist', ['playlist1', 'custom'])
	columns.setExtraColumnsContextEnabled('playlist', false)
	expect(columns.getActiveExtraColumns('playlist')).toEqual([])
	columns.setExtraColumnsContextEnabled('playlist', true)
	expect(columns.getActiveExtraColumns('playlist').map(({ id }) => id)).toEqual(
		['playlist1', 'custom']
	)
	expect(app.storage.getItem('boxsmix-selected-column-type')).toBe(
		'releaseDate'
	)
	expect(app.storage.getItem('boxsmix-show-additional-column')).toBe('true')
	expect(
		isDefaultExtraColumnsSetting(
			EXTRA_COLUMN_WIDTHS_KEY,
			'{"layouts":{},"cols":{}}'
		)
	).toBe(true)
	expect(
		isDefaultExtraColumnsSetting(
			EXTRA_COLUMNS_CONFIG_KEY,
			app.storage.getItem(EXTRA_COLUMNS_CONFIG_KEY) ?? ''
		)
	).toBe(false)
})

test('undo restores the removed column at its index while keeping a later context toggle', () => {
	const app = localSettings({
		'boxsmix-show-additional-column': 'true',
		'boxsmix-show-second-additional-column': 'true',
	})
	app.load()
	const columns = columnSettings(app)
	const restore = columns.removeExtraColumn('playlist', 'playlist2')
	columns.setExtraColumnsContextEnabled('playlist', false)
	expect(restore?.()).toBe(true)
	expect(app.settings.config.playlist.columns.map(({ id }) => id)).toEqual([
		'playlist2',
		'playlist1',
	])
	expect(columns.getActiveExtraColumns('playlist')).toEqual([])
	const reloaded = createExtraColumnsSettings(app.storage)
	reloaded.load()
	expect(reloaded.settings.config.playlist.enabled).toBe(false)
})

test('undo reactivates a context disabled by removing its last active column', () => {
	const app = localSettings({ 'boxsmix-show-additional-column': 'true' })
	app.load()
	const columns = columnSettings(app)
	const restore = columns.removeExtraColumn('playlist', 'playlist1')
	expect(columns.getActiveExtraColumns('playlist')).toEqual([])
	expect(restore?.()).toBe(true)
	expect(columns.getActiveExtraColumns('playlist').map(({ id }) => id)).toEqual(
		['playlist1']
	)
})

const uri = 'spotify:playlist:example'
function track(id: string, uid = id): PlaylistItem {
	return { uri: `spotify:track:${id}`, uid, name: id, isPlayable: true }
}
const a = track('a')
const b = track('b')
const duplicate = track('b', 'repeat')
const missing = track('missing')
const points = new Map([
	[a.uri, 4],
	[b.uri, 12],
])

function metadataServices(
	overrides: Partial<ExtraColumnMetadataServices> = {}
): ExtraColumnMetadataServices {
	const unchanged = (
		tracks: Parameters<ExtraColumnMetadataServices['enrichPlayCounts']>[0]
	) => Promise.resolve(tracks)
	return {
		idb: createBoxsmixCache<BoxsmixStoreValues>(),
		CACHE_EXPIRE_PLAYCOUNTS: 60_000,
		CACHE_EXPIRE_METADATA: 60_000,
		CACHE_EXPIRE_RELEASE_DATE: null,
		CACHE_EXPIRE_AUDIO_FEATURES: null,
		BPM_KEY_CACHE_PREFIX: 'sp-bpmkey-v1-',
		getAudioStatsCacheKey: (id) => `audio:${id}`,
		getMetadataClient: () => null,
		parsePlayCount: () => null,
		parseCoreMetadata: () => null,
		parseTempoKey: () => null,
		fetchInternalTrackMetadata: () => Promise.resolve(null),
		fetchInternalAudioFeaturesBatch: () => Promise.resolve({}),
		getAudioStats: () => Promise.resolve({}),
		enrichPlayCounts: (tracks) =>
			Promise.resolve(
				tracks.map((row) => ({
					...row,
					playCount: points.get(row.uri) ?? 'N/A',
				}))
			),
		enrichPopularity: unchanged,
		enrichReleaseDates: unchanged,
		enrichTrueReleaseDates: unchanged,
		getTrackDetailsWithPlayCount: () => Promise.resolve(null),
		getTrackDetailsWithTrueReleaseDate: () => Promise.resolve(null),
		mergeTrackCacheData: (_existing, row) => row,
		setCachedPlayCount: () => Promise.resolve(),
		setCachedReleaseDate: () => Promise.resolve(),
		isTrackItemPlayable: () => true,
		normalizeArtistNames: () => '',
		...overrides,
	}
}

const formats = {
	getReleaseDateFormat: () => 'YYYY-MM-DD',
	getKeyDisplayMode: () => 'standard',
	formatKey: (key?: number | null) => (key === 7 ? 'G' : '―'),
	getCamelotSortValue: ({ camelot }: ColumnAudioStats) =>
		camelot ? Number.parseInt(camelot, 10) : null,
	escapeHtml: (text: string) => text,
}

function host(
	column: ExtraColumn | Array<ExtraColumn>,
	metadata = metadataServices(),
	options: {
		waitForRead?: (
			query: PlaylistQuery | undefined
		) => Promise<void> | undefined
		getKeyDisplayMode?: () => string
	} = {}
) {
	const columns = Array.isArray(column) ? column : [column]
	const rawRows = [a, missing, b, duplicate]
	const getContents = vi.fn(async function (
		this: PlaylistContentsAPI,
		_uri: string,
		query?: PlaylistQuery
	) {
		const waiting = options.waitForRead?.(query)
		if (waiting) await waiting
		const matched =
			query?.filter === 'b'
				? rawRows.filter((row) => row.name === 'b')
				: query?.filter === 'original'
					? rawRows.filter((row) => row.uid !== 'repeat')
					: rawRows
		const offset = query?.offset ?? 0
		return {
			items: matched.slice(offset, offset + (query?.limit ?? matched.length)),
			totalLength: matched.length,
			unfilteredTotalLength: rawRows.length,
		}
	})
	const move = vi.fn(() => Promise.resolve())
	const playlistAPI: PlaylistContentsAPI = {
		getContents,
		move,
		getPlaylist: (_uri, _metadata, query) =>
			getContents
				.call(playlistAPI, uri, query)
				.then((contents) => ({ contents })),
		getMetadata: () => Promise.resolve({ name: 'Playlist' }),
	}
	const play = vi.fn<PlayerAPI['play']>()
	const player: PlayerAPI = {
		getState: () => null,
		play,
		pause: vi.fn(),
		seekTo: vi.fn(),
		sendSignal: vi.fn(),
		skipToNext: vi.fn(),
		skipToPrevious: vi.fn(),
	}
	const cache = createExtraColumnMetadataCache()
	const read = createPlaylistContents(playlistAPI)
	const batch = createExtraColumnBatchReads(metadata, cache)
	let currentUri: string | null = uri
	const refreshView = vi.fn()
	const sort = createPlaylistColumnSort({
		...formats,
		getKeyDisplayMode: options.getKeyDisplayMode ?? formats.getKeyDisplayMode,
		playlistAPI,
		player,
		playlist: read,
		cache,
		metadata,
		getTempoKey: batch.getTempoKey,
		getCurrentUri: () => currentUri,
		isPlaylist: (value) => value.startsWith('spotify:playlist:'),
		getColumn: (id) => columns.find((entry) => entry.id === id) ?? null,
		syncHeaders: vi.fn(),
		refreshView,
	})
	sort.install()
	return {
		playlistAPI,
		getContents,
		rawRows,
		move,
		player,
		play,
		sort,
		refreshView,
		navigate: (value: string | null) => {
			currentUri = value
			sort.cancelOtherPages(value)
		},
	}
}

afterEach(() => vi.useRealTimers())

test('cycles numeric sorting while playback and physical playlist methods use the correct order', async () => {
	const { playlistAPI, rawRows, move, player, play, sort, getContents } = host({
		id: 'plays',
		type: 'playCount',
		enabled: true,
	})
	const origin = { featureIdentifier: 'playlist', referrerIdentifier: 'other' }
	await sort.cycle('plays')
	expect(sort.headerState(uri).active?.dir).toBe('DESC')
	expect((await playlistAPI.getContents(uri)).items).toEqual([
		b,
		duplicate,
		a,
		missing,
	])
	expect(
		(await playlistAPI.getPlaylist?.(uri, undefined, { offset: 1, limit: 1 }))
			?.contents?.items
	).toEqual([duplicate])

	await player.play({ uri }, origin, {
		skipTo: { uri: duplicate.uri, uid: duplicate.uid },
		seekTo: 0,
	})
	expect(play).toHaveBeenCalledWith(
		expect.objectContaining({
			url: `context://${uri}`,
			pages: [
				{
					items: [b, duplicate, a, missing].map(({ uri: trackUri, uid }) => ({
						uri: trackUri,
						uid,
					})),
				},
			],
		}),
		origin,
		{ skipTo: { uri: duplicate.uri, uid: duplicate.uid, index: 1 }, seekTo: 0 }
	)
	const snapshot = snapshotPlaylistView(player, uri, duplicate, a)
	expect(snapshot?.rows[1]?.uid).toBe('repeat')
	resumePlaylistRow(player, uri, duplicate, 123, snapshot)
	expect(play).toHaveBeenLastCalledWith(
		expect.objectContaining({ url: `context://${uri}` }),
		origin,
		{
			skipTo: { uri: duplicate.uri, uid: duplicate.uid, index: 1 },
			seekTo: 123,
		}
	)

	expect((await playlistAPI.getContents(uri, { filter: 'b' })).items).toEqual([
		b,
		duplicate,
	])
	await player.play({ uri }, origin, {
		skipTo: { uri: duplicate.uri, uid: duplicate.uid },
		seekTo: 0,
	})
	expect(play).toHaveBeenLastCalledWith(
		expect.objectContaining({
			pages: [
				{
					items: [
						{ uri: b.uri, uid: 'b' },
						{ uri: duplicate.uri, uid: 'repeat' },
					],
				},
			],
		}),
		origin,
		{ skipTo: { uri: duplicate.uri, uid: duplicate.uid, index: 1 }, seekTo: 0 }
	)

	const physical = physicalPlaylistMethods(playlistAPI)
	expect((await physical?.getContents?.(uri))?.items).toEqual(rawRows)
	await playlistAPI.move?.(uri, [b], { before: a })
	expect(move).not.toHaveBeenCalled()
	await physical?.move?.(uri, [b], { before: a })
	expect(move).toHaveBeenCalledExactlyOnceWith(uri, [b], { before: a })

	await sort.cycle('plays')
	expect(sort.headerState(uri).active?.dir).toBe('ASC')
	expect((await playlistAPI.getContents(uri)).items).toEqual([
		a,
		b,
		duplicate,
		missing,
	])
	await sort.cycle('plays')
	expect(sort.headerState(uri).active).toBeUndefined()
	expect((await playlistAPI.getContents(uri)).items).toEqual(rawRows)
	sort.dispose()
	expect(playlistAPI.getContents).toBe(getContents)
	expect(player).toHaveProperty('play', play)
	expect(physicalPlaylistMethods(playlistAPI)).toBeUndefined()
})

test('key sort starts ascending and native sort clears the custom view', async () => {
	const client = {
		fetch: () =>
			Promise.resolve({
				extension: [
					{
						extensionKind: 222,
						entityExtension: [
							{
								entityUri: a.uri,
								extensionData: { value: { key_raw: 7, mode: 1 } },
							},
							{
								entityUri: b.uri,
								extensionData: { value: { key_raw: 1, mode: 1 } },
							},
						],
					},
				],
			}),
	}
	const { playlistAPI, sort, rawRows } = host(
		{ id: 'keys', type: 'key', enabled: true },
		metadataServices({
			getMetadataClient: () => client,
			parseTempoKey: (value) =>
				value === null || typeof value !== 'object' ? null : value,
		})
	)
	await sort.cycle('keys')
	expect(sort.headerState(uri).active?.dir).toBe('ASC')
	expect((await playlistAPI.getContents(uri)).items).toEqual([
		b,
		duplicate,
		a,
		missing,
	])
	await sort.cycle('keys')
	expect(sort.headerState(uri).active?.dir).toBe('DESC')
	expect(
		(await playlistAPI.getContents(uri, { sort: { field: 'title' } })).items
	).toEqual(rawRows)
	expect(sort.headerState(uri).active).toBeUndefined()
	sort.dispose()
})

const keyStats = {
	a: { key_raw: 7, mode: 1, camelot: '1B' },
	b: { key_raw: 1, mode: 1, camelot: '12B' },
}

test('reorders a completed key-sensitive sort after the effective mode changes', async () => {
	let keyMode = 'standard'
	const column: ExtraColumn = { id: 'dj', type: 'djInfo', enabled: true }
	const { sort, playlistAPI, refreshView } = host(
		column,
		metadataServices({ getAudioStats: () => Promise.resolve(keyStats) }),
		{ getKeyDisplayMode: () => keyMode }
	)
	await sort.cycle('dj')
	expect((await playlistAPI.getContents(uri)).items).toEqual([
		b,
		duplicate,
		a,
		missing,
	])
	sort.columnChanged('dj', true, 'djInfo')
	expect(refreshView).toHaveBeenCalledTimes(1)

	keyMode = 'camelot'
	sort.columnChanged('dj', true, 'djInfo')
	expect(sort.headerState(uri).active).toMatchObject({
		keyMode: 'camelot',
		dir: 'ASC',
	})
	expect((await playlistAPI.getContents(uri)).items).toEqual([
		a,
		b,
		duplicate,
		missing,
	])
	sort.dispose()
})

test('cancels a pending key-sensitive sort after a restored format changes', async () => {
	vi.useFakeTimers()
	let finish: (stats: typeof keyStats) => void = () => undefined
	const pending = new Promise<typeof keyStats>((resolve) => {
		finish = resolve
	})
	const getAudioStats = vi.fn(() => pending)
	const column: ExtraColumn = { id: 'dj', type: 'djInfo', enabled: true }
	const { sort, playlistAPI, rawRows } = host(
		column,
		metadataServices({ getAudioStats })
	)

	const request = sort.cycle('dj')
	await vi.advanceTimersByTimeAsync(300)
	expect(getAudioStats).toHaveBeenCalledTimes(1)
	column.format = 'standard'
	sort.columnChanged('dj', true, 'djInfo')
	expect(sort.headerState(uri).loading?.spinnerVisible).toBe(true)

	column.format = 'camelot'
	sort.columnChanged('dj', true, 'djInfo')
	expect(sort.headerState(uri).loading).toBeUndefined()
	finish(keyStats)
	await request
	expect(sort.headerState(uri).active).toBeUndefined()
	expect((await playlistAPI.getContents(uri)).items).toEqual(rawRows)
	sort.dispose()
})

test.each([
	{ api: 'getContents', replacement: true, expected: b },
	{ api: 'getPlaylist', replacement: true, expected: b },
	{ api: 'getPlaylist', replacement: false, expected: missing },
] as const)(
	'$api keeps the filter and page when the active sort changes',
	async ({ api, replacement, expected }) => {
		let begin: () => void = () => undefined
		let finish: () => void = () => undefined
		const started = new Promise<void>((resolve) => {
			begin = resolve
		})
		const pending = new Promise<void>((resolve) => {
			finish = resolve
		})
		const popularity = new Map([
			[a.uri, 50],
			[b.uri, 30],
			[missing.uri, 25],
		])
		const { sort, playlistAPI } = host(
			[
				{ id: 'plays', type: 'playCount', enabled: true },
				{ id: 'popularity', type: 'popularity', enabled: true },
			],
			metadataServices({
				enrichPopularity: (tracks) =>
					Promise.resolve(
						tracks.map((row) => ({
							...row,
							popularity: popularity.get(row.uri),
						}))
					),
			}),
			{
				waitForRead: (query) => {
					if (query?.filter !== 'original' || query.limit !== 10000) return
					begin()
					return pending
				},
			}
		)
		await sort.cycle('plays')
		const query = { filter: 'original', offset: 1, limit: 1 }
		const read =
			api === 'getContents'
				? playlistAPI.getContents(uri, query)
				: playlistAPI
						.getPlaylist?.(uri, undefined, query)
						.then((result) => result?.contents)
		await started
		if (replacement) await sort.cycle('popularity')
		else sort.clear(uri)
		finish()
		expect(await read).toMatchObject({ items: [expected], totalLength: 3 })
		sort.dispose()
	}
)

test('tracklist URI discovery skips invalid fiber candidates in order', () => {
	const row = {
		__reactFiber$fixture: {
			pendingProps: { uri: '' },
			memoizedProps: { uri: 'spotify:album:fixture', item: { uri: b.uri } },
		},
		firstElementChild: null,
		querySelector: () => null,
	}
	expect(getTracklistTrackUri(row as unknown as HTMLElement)).toBe(b.uri)
	row.__reactFiber$fixture.pendingProps.uri = a.uri
	expect(getTracklistTrackUri(row as unknown as HTMLElement)).toBe(a.uri)
})

test('navigation cancels a pending sort and ignores late metadata', async () => {
	vi.useFakeTimers()
	let finish: (items: Array<PlaylistItem>) => void = () => undefined
	const pending = new Promise<Array<PlaylistItem>>((resolve) => {
		finish = resolve
	})
	const enrich = vi.fn(() => pending)
	const { playlistAPI, rawRows, sort, navigate, refreshView } = host(
		{ id: 'plays', type: 'playCount', enabled: true },
		metadataServices({ enrichPlayCounts: enrich })
	)
	const request = sort.cycle('plays')
	await vi.advanceTimersByTimeAsync(300)
	expect(enrich).toHaveBeenCalledTimes(1)
	expect(sort.headerState(uri).loading?.spinnerVisible).toBe(true)
	navigate(null)
	finish([a, b])
	await request
	expect(sort.headerState(uri).loading).toBeUndefined()
	expect(refreshView).not.toHaveBeenCalled()
	expect((await playlistAPI.getContents(uri)).items).toEqual(rawRows)
	sort.dispose()
	expect(vi.getTimerCount()).toBe(0)
})

test('renders partial DJ metadata, missing columns, and zero plays', () => {
	const cell = { dataset: {}, textContent: '' } as unknown as HTMLElement
	const display = createColumnDisplay(formats)
	display(cell, { tempo: 125, key_raw: 7, mode: 1 }, 'djInfo')
	expect(cell.textContent).toBe('G | 125♫')
	display(cell, undefined, 'energy')
	expect(cell.textContent).toBe('―')
	display(cell, 0, 'energy')
	expect(cell.textContent).toBe('0')
	display(cell, 0, 'playCount', 'raw', { isPlayable: true })
	expect(cell.textContent).toBe('<1,000')
	display(cell, 0, 'playCount', 'raw', { isPlayable: false })
	expect(cell.textContent).toBe('―')
})

test('loads partial batches without replacing missing values with zero', async () => {
	const fetch = vi.fn(() =>
		Promise.resolve({
			extension: [
				{
					extensionKind: 185,
					entityExtension: [
						{ entityUri: a.uri, extensionData: { value: new Uint8Array([0]) } },
						{
							entityUri: b.uri,
							header: { statusCode: 404 },
							extensionData: { value: new Uint8Array([99]) },
						},
					],
				},
				{
					extensionKind: 10,
					entityExtension: [
						{ entityUri: b.uri, extensionData: { value: '1999-02' } },
					],
				},
				{
					extensionKind: 222,
					entityExtension: [{ entityUri: b.uri, extensionData: { value: 7 } }],
				},
			],
		})
	)
	const cache = createExtraColumnMetadataCache()
	const batch = createExtraColumnBatchReads(
		metadataServices({
			getMetadataClient: () => ({ fetch }),
			parsePlayCount: (data) =>
				data instanceof Uint8Array ? (data.at(0) ?? null) : null,
			parseCoreMetadata: (data, id) =>
				typeof data === 'string'
					? { uri: `spotify:track:${id}`, releaseDate: data }
					: null,
			parseTempoKey: (data) =>
				typeof data === 'number' ? { key_raw: data, mode: 1 } : null,
		}),
		cache
	)
	await expect(
		batch.fetchFast({
			playCountIds: ['a', 'b', 'a'],
			coreIds: ['b'],
			tempoKeyIds: ['a', 'b'],
		})
	).resolves.toMatchObject({ ok: true })
	expect(fetch).toHaveBeenCalledExactlyOnceWith({
		extensionQuery: [
			{ extensionKind: 185, entityUri: [a.uri, b.uri] },
			{ extensionKind: 10, entityUri: [b.uri] },
			{ extensionKind: 222, entityUri: [a.uri, b.uri] },
		],
	})
	expect(cache.get('playCounts', 'a')).toBe(0)
	expect(cache.get('playCounts', 'b')).toBeUndefined()
	expect(cache.get('releaseDates', 'b')).toBe('1999-02')
	expect(cache.get('popularity', 'b')).toBeUndefined()
	expect(cache.get('tempoKey', 'a')).toBeUndefined()
	expect(cache.get('tempoKey', 'b')).toMatchObject({
		key_raw: 7,
		mode: 1,
		tempo: undefined,
	})
})
