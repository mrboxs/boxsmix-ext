import { describe, expect, it, vi } from 'vite-plus/test'
import { getArtistCatalogTracks } from '../../src/library/artist-discography/catalog.ts'
import type { ArtistCatalogMetadata } from '../../src/library/artist-discography/catalog.ts'
import { createDiscographyQueue } from '../../src/library/artist-discography/queue.ts'
import type { RunDiscographySort } from '../../src/library/artist-discography/queue.ts'
import {
	ARTIST_DISCOGRAPHY_MAP_KEY,
	ARTIST_DISCOGRAPHY_SETTINGS_KEYS,
	createDiscographySettings,
	DEFAULT_ARTIST_DISCOGRAPHY_STORAGE_VALUES,
} from '../../src/library/artist-discography/settings.ts'
import { createDiscographyTargets } from '../../src/library/artist-discography/targets.ts'
import type { DiscographyPlaylistLookup } from '../../src/library/artist-discography/targets.ts'
import {
	keepsArtistVersions,
	prepareArtistTracks,
} from '../../src/library/artist-discography/tracks.ts'
import type {
	ArtistTrack,
	DiscographyTrackMetadata,
} from '../../src/library/artist-discography/tracks.ts'

const artist = 'spotify:artist:featured'
const track = (id: string, fields: Partial<ArtistTrack> = {}): ArtistTrack => ({
	uri: `spotify:track:${id}`,
	artistUris: [artist],
	...fields,
})

function memoryStorage(initial: Record<string, string> = {}) {
	const values = new Map(Object.entries(initial))
	return {
		values,
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value)
		},
	}
}

describe('artist catalog', () => {
	it('combines paginated releases and appearances and keeps the shortest album name for a repeated URI', async () => {
		const getReleases = vi.fn<ArtistCatalogMetadata['getReleases']>(
			({ offset }) =>
				Promise.resolve({
					totalCount: 101,
					items: [
						{
							releases: {
								items:
									offset === 0
										? [
												{
													uri: 'spotify:album:record',
													type: 'album',
													date: { isoString: '2004-02-03' },
													name: 'Studio Record',
												},
												{
													uri: 'spotify:album:single',
													type: 'single',
													date: { year: 2005 },
													name: 'Single',
												},
											]
										: [{ uri: 'spotify:album:ep', type: 'ep', name: 'EP' }],
							},
						},
					],
				})
		)
		const getAppearances = vi.fn<ArtistCatalogMetadata['getAppearances']>(
			({ offset }) =>
				Promise.resolve({
					totalCount: 101,
					items: [
						{
							releases: {
								items: [
									{
										uri:
											offset === 0
												? 'spotify:album:record'
												: 'spotify:album:guest',
										name: 'Appears On',
									},
								],
							},
						},
					],
				})
		)
		const searchTracks = vi.fn<ArtistCatalogMetadata['searchTracks']>(
			({ searchTerm }) =>
				Promise.resolve(
					searchTerm.endsWith('year:2004')
						? [
								{
									item: {
										data: {
											albumOfTrack: {
												uri: 'spotify:album:search',
												name: 'Search release',
											},
											artists: { items: [{ uri: artist }] },
										},
									},
								},
								{
									item: {
										data: {
											albumOfTrack: { uri: 'spotify:album:unrelated' },
											artists: { items: [{ uri: 'spotify:artist:other' }] },
										},
									},
								},
							]
						: []
				)
		)
		const getAlbumTracks = vi.fn<ArtistCatalogMetadata['getAlbumTracks']>(
			(id, _date, _usePlaylistApi, name) =>
				Promise.resolve([
					track(id === 'guest' ? 'shared' : id, {
						albumName: name,
						track: { album: { name } },
					}),
					...(id === 'record'
						? [
								track('shared', {
									albumName: 'Studio Record (Extended Edition)',
								}),
								track('unrelated', { artistUris: ['spotify:artist:other'] }),
							]
						: []),
				])
		)
		const refreshTrackAlbumInfo = vi.fn<
			ArtistCatalogMetadata['refreshTrackAlbumInfo']
		>((tracks) => Promise.resolve(tracks))
		const progress = vi.fn()

		const result = await getArtistCatalogTracks(
			artist,
			{
				getCatalogArtistName: () => Promise.resolve('The "Featured" Artist'),
				getReleases,
				getAppearances,
				searchTracks,
				getAlbumTracks,
				refreshTrackAlbumInfo,
			},
			progress
		)

		expect(getReleases.mock.calls.map(([page]) => page.offset)).toEqual([
			0, 100,
		])
		expect(getAppearances.mock.calls.map(([page]) => page.offset)).toEqual([
			0, 100,
		])
		expect(searchTracks).toHaveBeenCalledWith({
			searchTerm: 'artist:"The \\"Featured\\" Artist" year:2004',
			offset: 0,
			limit: 50,
			numberOfTopResults: 50,
			includePreReleases: false,
		})
		expect(getAlbumTracks).toHaveBeenCalledWith(
			'record',
			'2004-02-03',
			false,
			'Studio Record'
		)
		expect(getAlbumTracks).toHaveBeenCalledWith('single', 2005, false, 'Single')
		expect(getAlbumTracks).toHaveBeenCalledWith(
			'search',
			null,
			false,
			'Search release'
		)
		expect(getAlbumTracks).toHaveBeenCalledTimes(5)
		expect(result.map(({ uri }) => uri)).toEqual(
			['record', 'shared', 'single', 'ep', 'search'].map(
				(id) => `spotify:track:${id}`
			)
		)
		expect(result[1]).toMatchObject({
			albumName: 'Appears On',
			album_type: 'appears_on',
			albumType: 'appears_on',
			_isAppearsOn: true,
			track: { album: { album_type: 'appears_on' } },
		})
		expect(progress.mock.calls.flat()).toEqual([
			'Rel. 1',
			'Rel. 2',
			'Rel. 3',
			'Rel. 4',
			'Rel. 5',
			'Checking...',
		])
	})

	it('switches the remaining catalog to PlaylistAPI when the release sample is large', async () => {
		const searchTracks = vi.fn<ArtistCatalogMetadata['searchTracks']>()
		const unrelated = Array.from({ length: 240 }, () =>
			track('other', { artistUris: ['spotify:artist:other'] })
		)
		const getAlbumTracks = vi.fn<ArtistCatalogMetadata['getAlbumTracks']>(
			(id) => Promise.resolve(id === '50' ? [track('last')] : unrelated)
		)
		const tracks = await getArtistCatalogTracks(artist, {
			getCatalogArtistName: () => Promise.resolve('Various Artists'),
			getReleases: () =>
				Promise.resolve({
					totalCount: 51,
					items: [
						{
							releases: {
								items: Array.from({ length: 51 }, (_, index) => ({
									uri: `spotify:album:${index}`,
								})),
							},
						},
					],
				}),
			getAppearances: () => Promise.resolve(undefined),
			searchTracks,
			getAlbumTracks,
			refreshTrackAlbumInfo: (items) => Promise.resolve(items),
		})
		expect(searchTracks).not.toHaveBeenCalled()
		expect(
			getAlbumTracks.mock.calls
				.slice(0, 50)
				.every(([, , usePlaylistApi]) => !usePlaylistApi)
		).toBe(true)
		expect(getAlbumTracks).toHaveBeenLastCalledWith(
			'50',
			undefined,
			true,
			undefined
		)
		expect(tracks.map(({ uri }) => uri)).toEqual(['spotify:track:last'])
	})
})

describe('artist track selection', () => {
	it.each([
		['releaseDate', 'default', false, ['solo']],
		[
			'analyzeCurrentView',
			'default',
			false,
			['first', 'second', 'third', 'fourth', 'solo'],
		],
		['filterOnePerArtist', 'default', false, []],
		['shuffle', 'default', true, []],
		['releaseDate', 'none', false, []],
	] as const)(
		'prepares %s (%s, Vibe & Flow %s) through the shared metadata and deduplication services',
		async (sortType, mode, energyWave, skipped) => {
			const tracks = [
				track('first', { name: 'Same Title' }),
				track('second', { name: 'same title' }),
				track('third', { name: 'One', playCount: 150 }),
				track('fourth', { name: 'Two', playCount: 150 }),
				track('solo', { name: 'Solo', playCount: 'N/A' }),
			]
			const update: DiscographyTrackMetadata['refreshTrackAlbumInfo'] = (
				items,
				progress
			) => {
				progress(100)
				return Promise.resolve(items)
			}
			const fetchPopularity =
				vi.fn<DiscographyTrackMetadata['fetchPopularity']>(update)
			const deduplicateArtistTracks = vi.fn<
				DiscographyTrackMetadata['deduplicateArtistTracks']
			>((items, progress) => {
				progress(100)
				return Promise.resolve(items.slice(1))
			})
			const progress = vi.fn()
			const result = await prepareArtistTracks(
				tracks,
				{
					refreshTrackAlbumInfo: update,
					enrichTracksWithPlayCounts: update,
					fetchPopularity,
					deduplicateArtistTracks,
					getCleanTitle: (title) => title.toLowerCase(),
				},
				progress,
				sortType,
				() => mode,
				() => energyWave
			)
			expect(fetchPopularity.mock.calls[0][2]).toEqual(new Set(skipped))
			expect(deduplicateArtistTracks.mock.calls[0][2]).toBe(sortType)
			expect(progress.mock.calls.flat()).toEqual([
				'Correcting...',
				'20%',
				'Enriching...',
				'60%',
				'Popularity...',
				'80%',
				'Dedup 100%',
				'Ready',
			])
			expect(result).toEqual(tracks.slice(1))
		}
	)

	it('applies the configured release policy to duplicate candidates, including compilations', () => {
		const album = track('a', { albumName: 'Record', albumType: 'ALBUM' })
		const otherAlbum = track('b', {
			albumType: 'album',
			albumName: 'Other record',
		})
		const single = track('s', { album_type: 'single', albumName: 'Single' })
		const compilation = track('c', { albumType: 'compilation' })
		const appearance = track('g', { albumType: 'album', _isAppearsOn: true })
		expect(keepsArtistVersions(album, single, 'default')).toBe(false)
		expect(keepsArtistVersions(album, single, 'single_and_album')).toBe(true)
		expect(keepsArtistVersions(album, otherAlbum, 'single_and_album')).toBe(
			false
		)
		expect(keepsArtistVersions(album, otherAlbum, 'one_per_album')).toBe(true)
		expect(
			keepsArtistVersions(
				album,
				{ ...otherAlbum, albumName: ' record ' },
				'one_per_album'
			)
		).toBe(false)
		expect(keepsArtistVersions(album, otherAlbum, 'none')).toBe(true)
		for (const mode of [
			'default',
			'single_and_album',
			'one_per_album',
			'none',
		]) {
			expect(keepsArtistVersions(album, compilation, mode)).toBe(false)
			expect(keepsArtistVersions(album, appearance, mode)).toBe(false)
		}
	})
})

describe('existing discography settings and playlists', () => {
	it('loads and saves the legacy preference keys without rewriting playlist mappings', () => {
		const mappings = JSON.stringify({ [artist]: ['spotify:playlist:original'] })
		const old = {
			'boxsmix-show-artist-discography-context-menu': 'true',
			'boxsmix-artist-discography-sort-type': 'releaseDate',
			'boxsmix-artist-discography-sort-direction': 'reversed',
			'boxsmix-artist-discography-dedup-mode': 'single_and_album',
			'boxsmix-artist-discography-show-dup-modal': 'false',
			'boxsmix-auto-hide-discography-notification': 'false',
		}
		const storage = memoryStorage({
			...old,
			'boxsmix-artist-discography-map': mappings,
		})
		const settings = createDiscographySettings(storage)
		settings.load()
		expect(settings.preferences).toEqual({
			contextMenu: true,
			sortType: 'releaseDate',
			sortDirection: 'reversed',
			deduplicationMode: 'single_and_album',
			warnAboutDuplicates: false,
			autoHideNotification: false,
		})
		settings.save()
		expect(Object.fromEntries(storage.values)).toEqual({
			...old,
			[ARTIST_DISCOGRAPHY_MAP_KEY]: mappings,
		})
		expect(new Set(ARTIST_DISCOGRAPHY_SETTINGS_KEYS)).toEqual(
			new Set(Object.keys(old))
		)
		const empty = memoryStorage()
		const defaults = createDiscographySettings(empty)
		defaults.load()
		defaults.save()
		expect(Object.fromEntries(empty.values)).toEqual(
			Object.fromEntries(
				ARTIST_DISCOGRAPHY_SETTINGS_KEYS.map((key) => [
					key,
					DEFAULT_ARTIST_DISCOGRAPHY_STORAGE_VALUES[key],
				])
			)
		)
		expect(empty.getItem(ARTIST_DISCOGRAPHY_MAP_KEY)).toBeNull()
	})

	it('puts owned mapped playlists first by recency while keeping suggestions and other artists’ mappings', async () => {
		const first = 'spotify:playlist:first'
		const latest = 'spotify:playlist:latest'
		const related = 'spotify:playlist:suggestion'
		const foreign = 'spotify:playlist:foreign'
		const deleted = 'spotify:playlist:deleted'
		const other = 'spotify:artist:other'
		const storage = memoryStorage({
			[ARTIST_DISCOGRAPHY_MAP_KEY]: JSON.stringify({
				[artist]: [latest, deleted, first],
				[other]: [foreign],
			}),
		})
		const item = (uri: string) => ({ type: 'playlist', uri })
		const getFastMetadata = vi.fn<DiscographyPlaylistLookup['getFastMetadata']>(
			(uri) => {
				if (uri === deleted) {
					return Promise.reject(new Error('Playlist no longer exists'))
				}
				return Promise.resolve({
					name:
						uri === first || uri === latest
							? 'Renamed playlist'
							: 'Featured tracks',
					owner:
						uri === latest
							? { uri: 'spotify:user:listener' }
							: { username: uri === foreign ? 'other' : 'listener' },
					totalLength: 18,
				})
			}
		)
		const targets = createDiscographyTargets(storage, {
			getUser: () => Promise.resolve({ username: 'listener' }),
			getRootlistItems: () =>
				Promise.resolve([
					item(first),
					item(foreign),
					{
						type: 'folder',
						uri: 'spotify:folder:saved',
						items: [item(latest), item(related), item(deleted)],
					},
				]),
			getFastMetadata,
		})

		const matches = await targets.findRelatedPlaylists(artist, 'FEATURED')
		expect(matches.mapped.map(({ uri }) => uri)).toEqual([latest, first])
		expect(matches.possible).toMatchObject([{ uri: related, trackCount: 18 }])
		targets.recordPlaylist(artist, first)
		targets.recordPlaylist(artist, related)
		expect(storage.getItem(ARTIST_DISCOGRAPHY_MAP_KEY)).toBe(
			JSON.stringify({
				[artist]: [related, first, latest, deleted],
				[other]: [foreign],
			})
		)
	})
})

describe('discography queue', () => {
	it('uses three slots, rejects duplicates, drains after failure and cleans up progress', async () => {
		let processing = false
		const setButtonProcessing = vi.fn(() => {
			processing = true
		})
		const resetButtons = vi.fn(() => {
			processing = false
		})
		const setProgress = vi.fn()
		const sticky = { update: vi.fn(), remove: vi.fn() }
		const showNotification = vi.fn(() => sticky)
		const jobs = new Map<
			string,
			{ resolve: () => void; reject: (error: Error) => void }
		>()
		const runSort = vi.fn<RunDiscographySort>(
			(_sort, options) =>
				new Promise<void>((resolve, reject) => {
					jobs.set(options.sourceUri, { resolve, reject })
					options.progressCallback('Saving...')
				})
		)
		const logError = vi
			.spyOn(console, 'error')
			.mockImplementation(() => undefined)
		const enqueue = createDiscographyQueue(
			{
				isProcessing: () => processing,
				setButtonProcessing,
				setProgress,
				resetButtons,
				showNotification,
			},
			(uri) => Promise.resolve(uri.at(-1) ?? ''),
			runSort
		)
		try {
			const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(
				(id) => `spotify:artist:${id}`
			)
			for (const uri of [a, b, c, d, a, d]) {
				enqueue(uri, 'releaseDate', 'reversed')
			}
			expect([...jobs.keys()]).toEqual([a, b, c])
			expect(showNotification.mock.calls).toEqual([
				['Starting discography creation...', 'sticky'],
				['Already processing this artist.', 'warning'],
				['Already processing this artist.', 'warning'],
			])
			expect(setProgress).toHaveBeenLastCalledWith('Processing (4)...')
			expect(sticky.update).toHaveBeenLastCalledWith(
				expect.stringContaining('...and 1 more in queue')
			)
			jobs.get(b)?.reject(new Error('Mock playlist write failed'))
			await vi.waitFor(() => expect(jobs.has(d)).toBe(true))
			expect(runSort.mock.calls[3][1]).toMatchObject({
				sourceUri: d,
				isHeadless: true,
				sortDirection: 'reversed',
			})
			for (const uri of [a, c, d]) jobs.get(uri)?.resolve()
			await vi.waitFor(() => expect(resetButtons).toHaveBeenCalledOnce())
			expect(logError).toHaveBeenCalledOnce()
			expect(setButtonProcessing).toHaveBeenCalledOnce()
			expect(sticky.remove).toHaveBeenCalledOnce()
			enqueue(b, 'playCount')
			expect(runSort.mock.calls[4][1].sortDirection).toBe('standard')
			runSort.mock.calls[1][1].progressCallback('Stale progress')
			expect(setProgress).toHaveBeenLastCalledWith('Saving...')
			jobs.get(b)?.resolve()
			await vi.waitFor(() => expect(resetButtons).toHaveBeenCalledTimes(2))
		} finally {
			logError.mockRestore()
		}
	})
})
