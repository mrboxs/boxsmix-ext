import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createDedicatedCoverBackup } from '../../src/library/dedicated-playlists/cover-backup.ts'
import type {
	DedicatedCache,
	DedicatedPlaylistOperations,
	DedicatedUi,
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
		writeTracks: (id: string, uris: Array<string>, replace: boolean) =>
			writePlaylistTracks(uris, {
				clear: replace ? () => clear(id) : undefined,
				append: (batch) => append(id, batch),
				readUris: () => readUris(id),
			}),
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
		targets,
		contents,
		readUris,
		append,
		clear,
		stats,
		enableReplace,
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
		const notify = vi.fn(() => ({ update: noop, remove: noop }))
		const ui: DedicatedUi = {
			showNotification: notify,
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
		}
		const run = generateTopTracks(
			fixtureType,
			{ isHeadless: true, progressCallback: progress },
			{ tracks: { getTopTracks }, ui, playlists: fixture.playlists },
			fixture.preferences,
			fixture.targets
		)
		await vi.runAllTimersAsync()
		await run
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
		expect(notify).toHaveBeenCalledWith(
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
		return Promise.resolve(true)
	})
	const notice = { update: vi.fn(), remove: vi.fn() }
	const check = createDedicatedJobRunner(store, () => notice, run)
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
