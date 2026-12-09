import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createDedicatedPlaylists } from '../../src/library/dedicated-playlists/controller.ts'
import { createDedicatedCoverBackup } from '../../src/library/dedicated-playlists/cover-backup.ts'
import { filterLikedAlbums } from '../../src/library/dedicated-playlists/discovery-albums.ts'
import type {
	DedicatedCache,
	DedicatedPlaylistOperations,
	DedicatedTrackSources,
	DedicatedUi,
	DiscoverySources,
} from '../../src/library/dedicated-playlists/dependencies.ts'
import {
	createDedicatedJobRunner,
	createDedicatedJobStore,
} from '../../src/library/dedicated-playlists/jobs.ts'
import {
	createDedicatedSettings,
	DEDICATED_BACKUP_KEYS,
	DEDICATED_KEYS,
} from '../../src/library/dedicated-playlists/settings.ts'
import { createDedicatedTargets } from '../../src/library/dedicated-playlists/targets.ts'
import { generateTopTracks } from '../../src/library/dedicated-playlists/top-tracks.ts'
import { createCustomSchedulePicker } from '../../src/library/playlist-schedule.ts'
import { writePlaylistTracks } from '../../src/library/playlist-writes.ts'

function memoryStorage() {
	const data = new Map<string, string>()
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value)
		},
	}
}

const fixtureType = 'topThisMonth'
const linkedUri = 'spotify:playlist:linked'
const orderedTracks = ['spotify:track:second', 'spotify:track:first']
const asyncNoop = () => Promise.resolve()
const noop = () => undefined

function uiFixture() {
	const notification = { update: vi.fn(), remove: vi.fn() }
	return {
		showNotification: vi.fn<DedicatedUi['showNotification']>(
			() => notification
		),
		showConfirmationModal: () => Promise.resolve('cancel'),
		startProcessing: vi.fn(),
		setProgress: vi.fn(),
		resetButtons: vi.fn(),
		escapeHtml: (text) => text,
		createKeywordTag: noop,
		setupKeywordInput: noop,
		settingsIcon: '',
		fallbackCover: '',
		plusIcon: '',
		removeIcon: '',
	} satisfies DedicatedUi
}

function targetFixture() {
	const storage = memoryStorage()
	const { preferences } = createDedicatedSettings(storage)
	preferences.setDedicatedPlaylistCovers = false
	const contents = new Map([['linked', ['spotify:track:previous']]])
	const readUris = vi.fn((id: string) =>
		Promise.resolve([...(contents.get(id) ?? [])])
	)
	const append = vi.fn((id: string, batch: Array<string>) => {
		contents.get(id)?.push(...batch)
		return Promise.resolve()
	})
	const clear = vi.fn((id: string) => {
		contents.set(id, [])
		return Promise.resolve()
	})
	const playlists = {
		createPlaylist: vi.fn((_name: string, _description: string) => {
			contents.set('new', [])
			return Promise.resolve({ id: 'new', uri: 'spotify:playlist:new' })
		}),
		getRootlistItems: vi.fn<DedicatedPlaylistOperations['getRootlistItems']>(
			() =>
				Promise.resolve([
					{
						uri: 'spotify:folder:boxsmix',
						type: 'folder',
						items: [{ uri: linkedUri, type: 'playlist' }],
					},
				])
		),
		getMetadata: () =>
			Promise.resolve({
				name: 'Current name',
				description: 'Created by BoxsMix.',
			}),
		setAttributes: vi.fn(asyncNoop),
		getUserDisplayName: () => Promise.resolve('Fixture'),
		getOverwriteCustomDescription: () => true,
		movePlaylistToTop: vi.fn(asyncNoop),
		addPlaylistToLibrary: vi.fn(asyncNoop),
		isDefaultMosaicCover: () => true,
		setPlaylistImage: vi.fn(asyncNoop),
		writeTracks: vi.fn<DedicatedPlaylistOperations['writeTracks']>(
			async (id, uris, replace) => {
				await writePlaylistTracks(uris, {
					clear: replace ? () => clear(id) : undefined,
					append: (batch) => append(id, batch),
					readUris: () => readUris(id),
				})
				return uris.length
			}
		),
		navigateToPlaylist: vi.fn(asyncNoop),
	} satisfies DedicatedPlaylistOperations
	const cache: DedicatedCache = {
		getAllCovers: () => Promise.resolve({}),
		removeCoverKeys: asyncNoop,
		saveCoverEntries: asyncNoop,
		getCover: () => Promise.resolve('data:image/jpeg;base64,fixture'),
		setCover: asyncNoop,
		removeCover: asyncNoop,
		readTrackMetadata: () => Promise.resolve(new Map()),
	}
	const stats = {
		getCounts: () => Promise.resolve({}),
		increment: vi.fn(asyncNoop),
	}
	const targets = createDedicatedTargets(
		{ storage, playlists, cache, stats },
		preferences
	)
	const enableReplace = () => {
		storage.setItem(
			DEDICATED_KEYS.behavior,
			JSON.stringify({ [fixtureType]: 'replace' })
		)
		storage.setItem(
			DEDICATED_KEYS.links,
			JSON.stringify({ [fixtureType]: linkedUri })
		)
	}
	return {
		storage,
		preferences,
		playlists,
		cache,
		targets,
		contents,
		readUris,
		append,
		clear,
		stats,
		enableReplace,
	}
}

function dedicatedFixture() {
	const fixture = targetFixture()
	const ui = uiFixture()
	const unusedDiscoverySource = () => {
		throw new Error('Unexpected Discovery request')
	}
	const discovery: DiscoverySources = {
		getTopItems: unusedDiscoverySource,
		getLikedSongs: unusedDiscoverySource,
		getLikedIsrcsSet: unusedDiscoverySource,
		getRecentlyPlayedTracks: unusedDiscoverySource,
		fetchRadioSeed: unusedDiscoverySource,
		getRadioContents: unusedDiscoverySource,
		getRelatedArtists: unusedDiscoverySource,
		getArtistOverview: unusedDiscoverySource,
		getExternalSetting: unusedDiscoverySource,
		isLocal: unusedDiscoverySource,
		fetchAlbumTrackUrisBatch: unusedDiscoverySource,
		fetchCoreMetadataBatch: unusedDiscoverySource,
		fetchNativeSpotifyTrackGenresBatch: unusedDiscoverySource,
		fetchPopularityForMultipleTracks: unusedDiscoverySource,
		getBatchTrackStats: unusedDiscoverySource,
		getCleanTitle: unusedDiscoverySource,
		isCountryOnly: unusedDiscoverySource,
		mapAndNormalizeGenres: unusedDiscoverySource,
		normalizeGenre: unusedDiscoverySource,
		resolveMappedGenreScore: unusedDiscoverySource,
		pca: unusedDiscoverySource,
		createClusterModel: unusedDiscoverySource,
		clamp: unusedDiscoverySource,
		moodDescriptors: new Set(),
		minimumGenreScore: 0,
		metadataMaxAge: 0,
		energyWaveSort: unusedDiscoverySource,
	}
	const tracks = {
		getTopTracks: vi.fn(() =>
			Promise.resolve(orderedTracks.map((uri) => ({ uri })))
		),
		getAllFollowedArtists: vi.fn<
			DedicatedTrackSources['getAllFollowedArtists']
		>(() => Promise.resolve([])),
		getArtistReleases: vi.fn<DedicatedTrackSources['getArtistReleases']>(() =>
			Promise.resolve([])
		),
		getAlbumTracks: vi.fn<DedicatedTrackSources['getAlbumTracks']>(() =>
			Promise.resolve([])
		),
		processTrueReleaseDates: <T extends { uri: string }>(values: Array<T>) =>
			Promise.resolve(values),
		getPlaylistTracks: () => Promise.resolve([]),
		getCandidateTracks: () => Promise.resolve([]),
		getTrackPlayability: () => Promise.resolve(undefined),
		searchGenreTracks: () => Promise.resolve([]),
	} satisfies DedicatedTrackSources
	fixture.storage.setItem(DEDICATED_KEYS.setCovers, 'false')
	const dedicated = createDedicatedPlaylists(
		{
			storage: fixture.storage,
			schedules: createCustomSchedulePicker(
				fixture.storage,
				ui.showConfirmationModal,
				ui.showNotification
			),
			playlists: fixture.playlists,
			tracks,
			genres: {
				getCatalog: () => Promise.resolve([]),
				fetchAllTrackGenres: () =>
					Promise.resolve({ trackGenreMap: new Map() }),
				shuffleArray: (values) => values,
			},
			discovery,
			cache: fixture.cache,
			ui,
			stats: fixture.stats,
			escapeRegExp: (text) => text,
			inferDatePrecision: () => 'day',
			isStrictlyEarlierDate: (candidate, _precision, best) =>
				candidate !== null && (best === null || candidate < best),
			versionPatterns: {
				live: /live/i,
				remix: /remix/i,
				acoustic: /acoustic/i,
				instrumental: /instrumental/i,
			},
		},
		unusedDiscoverySource
	)
	dedicated.loadSettings()
	return {
		...fixture,
		ui,
		dedicated,
		tracks,
		store: createDedicatedJobStore(fixture.storage),
	}
}

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

describe('Dedicated playlist writes', () => {
	it('creates Top Tracks in source order and uses the legacy name, progress and cover', async () => {
		vi.useFakeTimers()
		const fixture = targetFixture()
		fixture.preferences.setDedicatedPlaylistCovers = true
		fixture.storage.setItem(
			DEDICATED_KEYS.overrides,
			JSON.stringify({
				[fixtureType]: { name: 'Custom top tracks', hasCustomImage: true },
			})
		)
		const getTopTracks = vi.fn((_range: string, _limit: number) =>
			Promise.resolve(orderedTracks.map((uri) => ({ uri })))
		)
		const progress = vi.fn()
		const ui = uiFixture()
		const run = generateTopTracks(
			fixtureType,
			{ isHeadless: true, progressCallback: progress },
			{ tracks: { getTopTracks }, ui, playlists: fixture.playlists },
			fixture.preferences,
			fixture.targets
		)
		await vi.runAllTimersAsync()
		await expect(run).resolves.toBe('saved')
		expect(getTopTracks).toHaveBeenCalledWith('short_term', 100)
		expect(fixture.playlists.createPlaylist).toHaveBeenCalledWith(
			'Custom top tracks',
			'Your top tracks from this month, created by BoxsMix.'
		)
		expect(fixture.playlists.setPlaylistImage).toHaveBeenCalledWith(
			'new',
			'data:image/jpeg;base64,fixture'
		)
		expect(fixture.playlists.addPlaylistToLibrary).toHaveBeenCalledWith(
			'spotify:playlist:new'
		)
		expect(fixture.contents.get('new')).toEqual(orderedTracks)
		expect(fixture.clear).not.toHaveBeenCalled()
		expect(progress.mock.calls.flat()).toEqual([
			'Fetching...',
			'Creating...',
			'Saving...',
		])
		expect(ui.showNotification).toHaveBeenCalledWith(
			'Playlist "My Top Tracks: This Month" created successfully!'
		)
		expect(fixture.playlists.navigateToPlaylist).not.toHaveBeenCalled()
		expect(fixture.storage.getItem(DEDICATED_KEYS.links)).toBeNull()
	})

	it('guards the linked target when Spotify fails to clear, then replaces it on retry', async () => {
		const fixture = targetFixture()
		fixture.enableReplace()
		fixture.clear.mockRejectedValueOnce(new Error('Spotify could not clear'))
		await expect(
			fixture.targets.savePlaylist(
				fixtureType,
				'New description',
				orderedTracks
			)
		).rejects.toThrow('Could not clear the target playlist')
		expect(fixture.append).not.toHaveBeenCalled()
		expect(fixture.contents.get('linked')).toEqual(['spotify:track:previous'])
		await expect(
			fixture.targets.savePlaylist(
				fixtureType,
				'New description',
				orderedTracks
			)
		).resolves.toMatchObject({ wasUpdated: true, playlist: { uri: linkedUri } })
		expect(fixture.contents.get('linked')).toEqual(orderedTracks)
		expect(fixture.playlists.setAttributes).toHaveBeenCalledWith(linkedUri, {
			description: 'New description',
		})
		expect(fixture.playlists.createPlaylist).not.toHaveBeenCalled()
	})

	it.each([false, true])(
		'verifies a failed Spotify append before retrying (applied %s)',
		async (applied) => {
			vi.useFakeTimers()
			const fixture = targetFixture()
			fixture.enableReplace()
			fixture.append.mockImplementationOnce((id, batch) => {
				if (applied) fixture.contents.get(id)?.push(...batch)
				return Promise.reject(new Error('Spotify did not acknowledge append'))
			})
			const run = fixture.targets.savePlaylist(
				fixtureType,
				'New description',
				orderedTracks
			)
			await vi.runAllTimersAsync()
			await run
			expect(fixture.readUris).toHaveBeenCalledOnce()
			expect(fixture.append).toHaveBeenCalledTimes(applied ? 1 : 2)
			expect(fixture.contents.get('linked')).toEqual(orderedTracks)
		}
	)

	it('keeps a link during a failed library lookup and recreates a confirmed missing target', async () => {
		vi.useFakeTimers()
		const fixture = targetFixture()
		fixture.enableReplace()
		fixture.playlists.getRootlistItems
			.mockRejectedValueOnce(new Error('Temporary rootlist error'))
			.mockResolvedValueOnce([])
		await expect(
			fixture.targets.savePlaylist(
				fixtureType,
				'New description',
				orderedTracks
			)
		).rejects.toThrow('Temporary rootlist error')
		expect(fixture.storage.getItem(DEDICATED_KEYS.links)).toBe(
			JSON.stringify({ [fixtureType]: linkedUri })
		)
		expect(fixture.playlists.createPlaylist).not.toHaveBeenCalled()
		const retry = fixture.targets.savePlaylist(
			fixtureType,
			'New description',
			orderedTracks
		)
		await vi.runAllTimersAsync()
		await retry
		expect(fixture.storage.getItem(DEDICATED_KEYS.links)).toBe(
			JSON.stringify({ [fixtureType]: 'spotify:playlist:new' })
		)
		expect(fixture.contents.get('new')).toEqual(orderedTracks)
	})
})

describe('Dedicated scheduled and foreground runs', () => {
	it.each([604800000, 'release-weekly'])(
		'keeps the weekly schedule after fetching no Top Tracks (%s)',
		async (schedule) => {
			vi.useFakeTimers()
			const now = new Date(2026, 11, 4, 12).getTime()
			vi.setSystemTime(now)
			const fixture = dedicatedFixture()
			const job = {
				id: 'weekly',
				dedicatedType: fixtureType,
				targetPlaylistName: 'Fixture',
				schedule,
				lastRun: null,
			}
			fixture.store.addJob(job)
			fixture.tracks.getTopTracks.mockResolvedValue([])

			await fixture.dedicated.checkAndRunJobs()
			await vi.advanceTimersByTimeAsync(600000)
			await fixture.dedicated.checkAndRunJobs()

			expect(fixture.store.getJobs()).toEqual([{ ...job, lastRun: now }])
			expect(fixture.tracks.getTopTracks).toHaveBeenCalledOnce()
			expect(fixture.playlists.writeTracks).not.toHaveBeenCalled()
			expect(
				fixture.ui.showNotification.mock.calls.filter(
					([message]) => message === 'No top tracks found for "This Month".'
				)
			).toHaveLength(1)
			expect(fixture.ui.showNotification).not.toHaveBeenCalledWith(
				expect.stringContaining('Finished updating')
			)

			vi.setSystemTime(now + 604800001)
			await fixture.dedicated.checkAndRunJobs()
			expect(fixture.tracks.getTopTracks).toHaveBeenCalledTimes(2)
			expect(fixture.store.getJobs()).toEqual([{ ...job, lastRun: Date.now() }])
		}
	)

	it('keeps a job due after an unverified append and records its successful retry', async () => {
		vi.useFakeTimers()
		vi.spyOn(console, 'error').mockImplementation(noop)
		const fixture = dedicatedFixture()
		fixture.enableReplace()
		const job = {
			id: 'due',
			dedicatedType: fixtureType,
			targetPlaylistName: 'Fixture',
			schedule: 600000,
			lastRun: Date.now() - 1200000,
		}
		fixture.store.addJob(job)
		fixture.append.mockRejectedValueOnce(new Error('Spotify response lost'))
		fixture.readUris.mockRejectedValue(new Error('Playlist read unavailable'))

		const failed = fixture.dedicated.checkAndRunJobs()
		await vi.runAllTimersAsync()
		await failed
		expect(fixture.contents.get('linked')).toEqual([])
		expect(fixture.store.getJobs()).toEqual([job])
		expect(fixture.ui.showNotification).toHaveBeenCalledWith(
			'Failed to create top tracks playlist.',
			true
		)
		expect(fixture.ui.showNotification).not.toHaveBeenCalledWith(
			expect.stringContaining('Finished updating')
		)

		await vi.advanceTimersByTimeAsync(600000)
		await fixture.dedicated.checkAndRunJobs()
		expect(fixture.contents.get('linked')).toEqual(orderedTracks)
		expect(fixture.append).toHaveBeenCalledTimes(2)
		expect(fixture.store.getJobs()).toEqual([{ ...job, lastRun: Date.now() }])
		expect(fixture.ui.showNotification).toHaveBeenCalledWith(
			'Finished updating 1 dedicated playlist.'
		)
	})

	it('shows a busy notice only to the foreground caller and keeps one write in flight', async () => {
		vi.useFakeTimers()
		const fixture = dedicatedFixture()
		fixture.enableReplace()
		fixture.store.addJob({
			id: 'due',
			dedicatedType: fixtureType,
			targetPlaylistName: 'Fixture',
			schedule: 600000,
			lastRun: null,
		})
		let resume: () => void = noop
		const waiting = new Promise<void>((resolve) => {
			resume = resolve
		})
		fixture.append.mockImplementationOnce((id, batch) =>
			waiting.then(() => {
				fixture.contents.get(id)?.push(...batch)
			})
		)

		const scheduledRun = fixture.dedicated.checkAndRunJobs()
		await vi.advanceTimersByTimeAsync(0)
		expect(fixture.append).toHaveBeenCalledOnce()
		await expect(fixture.dedicated.runSort(fixtureType, {})).resolves.toBe(
			'busy'
		)
		await expect(
			fixture.dedicated.runSort(fixtureType, { isHeadless: true })
		).resolves.toBe('busy')
		await fixture.dedicated.checkAndRunJobs()
		const busyNotices = fixture.ui.showNotification.mock.calls.filter(
			([message]) => message === 'This playlist is already updating.'
		)
		expect(busyNotices).toEqual([
			['This playlist is already updating.', 'warning'],
		])
		expect(
			fixture.ui.showNotification.mock.calls.filter(
				([, type]) => type === 'sticky'
			)
		).toHaveLength(1)

		resume()
		await scheduledRun
		expect(fixture.append).toHaveBeenCalledOnce()
		expect(fixture.contents.get('linked')).toEqual(orderedTracks)
	})

	it('counts only successful jobs and leaves a rejected job due', async () => {
		vi.useFakeTimers()
		vi.spyOn(console, 'error').mockImplementation(noop)
		const store = createDedicatedJobStore(memoryStorage())
		const jobs = [
			{
				id: 'failed',
				dedicatedType: 'topLast6Months',
				targetPlaylistName: 'First target',
				schedule: 600000,
				lastRun: null,
			},
			{
				id: 'saved',
				dedicatedType: 'topAllTime',
				targetPlaylistName: 'Second target',
				schedule: 600000,
				lastRun: null,
			},
		]
		jobs.forEach(store.addJob)
		const run = vi
			.fn(() => Promise.resolve('saved' as const))
			.mockRejectedValueOnce(new Error('Playlist write failed'))
		const ui = uiFixture()
		const check = createDedicatedJobRunner(
			store,
			ui.showNotification,
			run,
			() => false
		)
		const running = check()
		await vi.runAllTimersAsync()
		await running
		expect(store.getJobs()).toEqual([
			jobs[0],
			{ ...jobs[1], lastRun: Date.now() },
		])
		expect(ui.showNotification).toHaveBeenCalledWith(
			'Failed to update dedicated playlist: First target',
			true
		)
		expect(ui.showNotification).toHaveBeenLastCalledWith(
			'Finished updating 1 dedicated playlist.'
		)
	})
})

it('keeps distinct releases, deduplicates repeat tracks, and reports the accepted track count', async () => {
	vi.useFakeTimers()
	vi.setSystemTime(new Date(2026, 11, 4, 12))
	const { dedicated, tracks, playlists, ui } = dedicatedFixture()
	const artistUri = 'spotify:artist:known'
	const track = (
		id: string,
		name: string,
		durationMilis: number,
		trackNumber: number
	) => ({
		uri: `spotify:track:${id}`,
		name,
		durationMilis,
		trackNumber,
		artistUris: [artistUri],
	})
	tracks.getAllFollowedArtists.mockResolvedValue([
		{ id: 'known', uri: artistUri, name: 'Artist' },
	])
	tracks.getArtistReleases.mockResolvedValue([
		{
			uri: 'spotify:album:album',
			name: 'Album',
			type: 'album',
			date: '2026-12-04',
		},
		{
			uri: 'spotify:album:single',
			name: 'Single',
			type: 'single',
			date: '2026-12-03',
		},
	])
	tracks.getAlbumTracks
		.mockResolvedValueOnce([
			track('run', 'I Run', 180100, 1),
			track('stay', 'I Stay', 180400, 2),
			track('shared', 'Only One', 182000, 3),
		])
		.mockResolvedValueOnce([
			track('shared', 'Only One (Alternate)', 200000, 1),
			track('runSingle', '  I RUN  ', 180250, 2),
		])
	playlists.writeTracks.mockResolvedValueOnce(2)

	const run = dedicated.runSort('followedReleasesChronological', {
		isHeadless: true,
	})
	await vi.runAllTimersAsync()
	await expect(run).resolves.toBe('saved')
	expect(playlists.writeTracks).toHaveBeenCalledExactlyOnceWith(
		'new',
		['spotify:track:run', 'spotify:track:stay', 'spotify:track:shared'],
		false
	)
	expect(ui.showNotification).toHaveBeenLastCalledWith(
		'Playlist "New Releases: Followed" created with 2 tracks!'
	)
})

it.each([false, true])(
	'uses both album checks with strict exclusion %s and preserves the popularity cutoff',
	async (strict) => {
		const fixtureArtist = 'spotify:artist:fixture'
		const album = (id: string) => ({
			uri: `spotify:track:${id}`,
			album: { uri: `spotify:album:${id}`, name: id },
			artists: [{ uri: fixtureArtist }],
		})
		const likedTrackUris = new Set([
			'spotify:track:low',
			'spotify:track:high',
			'spotify:track:unrated',
		])
		const likedMetadata = new Map([
			['low', { popularity: 74 }],
			['high', { popularity: 75 }],
			['unrated', { popularity: null }],
		])
		const likedByAlbumFingerprint = new Map([
			[
				`fingerprintLow|${fixtureArtist}`,
				new Map([['one', 'spotify:track:low']]),
			],
			[
				`fingerprintHigh|${fixtureArtist}`,
				new Map([['one', 'spotify:track:high']]),
			],
			[
				`fingerprintMultiple|${fixtureArtist}`,
				new Map([
					['one', 'spotify:track:high'],
					['two', 'spotify:track:unrated'],
				]),
			],
		])
		const fetchAlbumTrackUrisBatch = vi.fn((ids: Array<string>) => {
			const memberships = new Map([
				['membershipLow', ['spotify:track:low']],
				['membershipHigh', ['spotify:track:high']],
				['membershipUnrated', ['spotify:track:unrated']],
				['membershipMultiple', ['spotify:track:high', 'spotify:track:unrated']],
				['unknown', ['spotify:track:other']],
			])
			return Promise.resolve(
				new Map(ids.map((id) => [id, memberships.get(id) ?? []]))
			)
		})
		const result = await filterLikedAlbums(
			[
				'fingerprintLow',
				'fingerprintHigh',
				'fingerprintMultiple',
				'membershipLow',
				'membershipHigh',
				'membershipUnrated',
				'membershipMultiple',
				'unknown',
			].map(album),
			{
				strict,
				likedTrackUris,
				likedMetadata,
				likedByAlbumFingerprint,
				fetchAlbumTrackUrisBatch,
				getCleanTitle: (name) => name,
			}
		)
		const expected = strict
			? ['unknown']
			: ['fingerprintHigh', 'membershipHigh', 'membershipUnrated', 'unknown']
		expect(result.map((track) => track.album.name)).toEqual(expected)
		const searched = fetchAlbumTrackUrisBatch.mock.calls[0][0]
		expect(searched).not.toContain('fingerprintLow')
		expect(searched).not.toContain('fingerprintMultiple')
		expect(searched.includes('fingerprintHigh')).toBe(!strict)
	}
)

it('updates scheduled lastRun on legacy jobs without overwriting schedule edits', async () => {
	const storage = memoryStorage()
	const store = createDedicatedJobStore(storage)
	const now = new Date(2026, 11, 4, 12).getTime()
	vi.useFakeTimers()
	vi.setSystemTime(now)
	const due = {
		id: 'due',
		dedicatedType: fixtureType,
		targetPlaylistName: 'Fixture',
		createdAt: now,
		lastRun: null,
	}
	store.addJob({ ...due, schedule: 'release-weekly' })
	store.addJob({ ...due, id: 'manual', schedule: 'manual' })
	const run = vi.fn(() => {
		store.updateJob(due.id, { schedule: 1800000 })
		return Promise.resolve('saved' as const)
	})
	const notice = { update: vi.fn(), remove: vi.fn() }
	const check = createDedicatedJobRunner(
		store,
		() => notice,
		run,
		() => false
	)
	await check()
	expect(run).toHaveBeenCalledExactlyOnceWith(fixtureType)
	expect(store.getJobs()).toEqual([
		{ ...due, schedule: 1800000, lastRun: now },
		{ ...due, id: 'manual', schedule: 'manual' },
	])
	expect(notice.remove).toHaveBeenCalledOnce()
	await check()
	expect(run).toHaveBeenCalledOnce()
})

it('loads the legacy preference format and preserves cover backup keys', async () => {
	const storage = memoryStorage()
	storage.setItem('boxsmix-new-releases-limit', '21')
	storage.setItem('boxsmix-discovery-playlist-size', '25')
	storage.setItem(
		'boxsmix-followed-releases-config',
		JSON.stringify({
			versions: { live: 'require' },
			selectedArtists: ['artist'],
			releaseDateMode: 'trueSortOnly',
		})
	)
	const settings = createDedicatedSettings(storage)
	settings.load()
	expect(settings.preferences).toMatchObject({
		newReleasesDaysLimit: 'release-3',
		discoveryPlaylistSize: 30,
		followedReleasesConfig: {
			versions: { live: 'require', remix: 'all' },
			selectedArtists: ['artist'],
			releaseDateMode: 'trueSortOnly',
		},
	})
	settings.save()
	expect(storage.getItem('boxsmix-discovery-playlist-size')).toBe('30')
	expect(storage.getItem('boxsmix-new-releases-limit')).toBe('release-3')
	expect(DEDICATED_BACKUP_KEYS.presets).toContain('boxsmix-dedicated-overrides')
	storage.setItem(
		DEDICATED_KEYS.overrides,
		JSON.stringify({
			topThisMonth: { name: 'Saved', hasCustomImage: true },
			topAllTime: { hasCustomImage: true },
		})
	)
	const covers = new Map([
		['custom_image_topAllTime', 'old'],
		['other', 'keep'],
	])
	const backup = createDedicatedCoverBackup(storage, {
		getAllCovers: () => Promise.resolve(Object.fromEntries(covers)),
		removeCoverKeys: (keys) => {
			keys.forEach((key) => covers.delete(key))
			return Promise.resolve()
		},
		saveCoverEntries: (entries) => {
			entries.forEach(({ key, val }) => covers.set(key, val))
			return Promise.resolve()
		},
	})
	await backup.restoreCovers({ custom_image_topThisMonth: 'restored' })
	await expect(backup.exportCovers()).resolves.toEqual({
		custom_image_topThisMonth: 'restored',
	})
	expect(covers.get('other')).toBe('keep')
	expect(storage.getItem(DEDICATED_KEYS.overrides)).toBe(
		JSON.stringify({ topThisMonth: { name: 'Saved', hasCustomImage: true } })
	)
})
