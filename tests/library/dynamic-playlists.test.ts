import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { DynamicRunDependencies } from '../../src/library/dynamic-playlists/dependencies.ts'
import {
	createDynamicJobStore,
	jobHistoryKey,
} from '../../src/library/dynamic-playlists/jobs.ts'
import type { JobHistory } from '../../src/library/dynamic-playlists/jobs.ts'
import { createDynamicJobRunner } from '../../src/library/dynamic-playlists/runner.ts'
import {
	STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS,
	STORAGE_KEY_HISTORY_MIGRATION,
} from '../../src/library/dynamic-playlists/settings.ts'
import {
	filterTargetPlaylists,
	validateTargetPlaylist,
} from '../../src/library/dynamic-playlists/sources.ts'
import type {
	DynamicJob,
	DynamicTrack,
	TrackGenreMap,
} from '../../src/library/dynamic-playlists/types.ts'
import {
	createCustomSchedulePicker,
	isJobDue,
	STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES,
} from '../../src/library/playlist-schedule.ts'

const sourceUri = 'spotify:playlist:source'
const targetUri = 'spotify:playlist:target'
const source = { uri: sourceUri, name: 'Source', type: 'playlist' }
const job: DynamicJob = {
	id: 'dynamic',
	sources: [source],
	targetPlaylistUri: targetUri,
	targetPlaylistName: 'Target',
	sortType: 'playCount',
	schedule: 'manual',
	lastRun: 1000,
	updateFromSource: true,
}
const track = (
	id: string,
	playCount: number,
	durationMs = 180000
): DynamicTrack => ({
	uri: `spotify:track:${id}`,
	playCount,
	durationMs,
	name: id,
})
const rock = track('rock', 100)
const jazz = track('jazz', 20)
const liked = track('liked', 900)
const short = track('short', 200, 60000)
const isPlaylist = (uri: string) => uri.startsWith('spotify:playlist:')
const asyncNoop = () => Promise.resolve()
const emptyTracks = () => Promise.resolve([])
const keepTracks = (tracks: Array<DynamicTrack>) => Promise.resolve(tracks)

function fixture() {
	const values = new Map<string, string>()
	const storage = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value)
		},
	}
	const histories = new Map<string, Array<string>>()
	const history: JobHistory = {
		read: (key) => Promise.resolve(histories.get(key)),
		write: (key, uris) => {
			histories.set(key, uris)
			return Promise.resolve()
		},
		remove: (keys) => {
			keys.forEach((key) => histories.delete(key))
			return Promise.resolve()
		},
		readAll: () => Promise.resolve(Object.fromEntries(histories)),
		restore: (entries) => {
			histories.clear()
			for (const [key, tracks] of Object.entries(entries)) {
				histories.set(key, tracks)
			}
			return Promise.resolve()
		},
	}
	const store = createDynamicJobStore(storage, history)
	const sortLabels = [
		{
			type: 'parent',
			children: [
				{ sortType: 'playCount', text: 'Play Count' },
				{ sortType: 'popularity', text: 'Popularity' },
			],
		},
	]
	const contents = new Map([
		['source', [rock, jazz, liked, short]],
		['target', [jazz]],
	])
	const spotify = {
		getMetadata: vi.fn(() =>
			Promise.resolve({
				description:
					'Dynamically sorted by Popularity. Source: Source. Managed by BoxsMix.',
				owner: { username: 'owner' },
				name: 'Live target',
				images: [{ url: 'cover-small' }, { url: 'cover-large' }],
			})
		),
		createPlaylist: vi.fn(() =>
			Promise.resolve({ id: 'created', uri: 'spotify:playlist:created' })
		),
		addPlaylistToLibrary: vi.fn(asyncNoop),
		replacePlaylistTracks: vi.fn(asyncNoop),
		prependTracks: vi.fn(asyncNoop),
		setAttributes: vi.fn(asyncNoop),
		setPlaylistImage: vi.fn(() => undefined),
		isDefaultMosaicCover: () => false,
		imageUrlToBase64: () => Promise.resolve('image'),
		toBase64: () => Promise.resolve('image'),
	}
	const notice = { update: vi.fn(), remove: vi.fn() }
	const ui = {
		showNotification: vi.fn(() => notice),
		showDetailedError: vi.fn(),
	}
	const getPlaylistTracks = vi.fn((id: string) =>
		Promise.resolve(contents.get(id) ?? [])
	)
	const genreRows: TrackGenreMap = new Map([
		[rock.uri, [{ name: 'rock', source: 'spotify' }]],
		[liked.uri, [{ name: 'rock', source: 'spotify' }]],
		[jazz.uri, [{ name: 'jazz', source: 'spotify' }]],
		[short.uri, [{ name: 'rock', source: 'spotify' }]],
	])
	const deps: DynamicRunDependencies = {
		history,
		sources: {
			uri: {
				isPlaylistV1OrV2: isPlaylist,
				isArtist: () => false,
				isAlbum: () => false,
				isLocal: () => false,
			},
			isLikedSongsPage: () => false,
			isLocalFilesPage: () => false,
			getPlaylistTracks,
			getArtistTracks: emptyTracks,
			getAlbumTracks: emptyTracks,
			getLocalFilesTracks: emptyTracks,
			getTracksFromFolder: emptyTracks,
			getLikedSongs: () => Promise.resolve([liked]),
			prepareArtistTracks: keepTracks,
			convertLocalTracks: keepTracks,
		},
		playlists: spotify,
		metadata: {
			fetchCoreMetadataBatch: () => Promise.resolve(new Map()),
			getLikedIsrcsSet: () => Promise.resolve(new Set()),
			getAllFollowedArtists: emptyTracks,
			enrichTracksWithPlayCounts: keepTracks,
			fetchPopularity: keepTracks,
			getReleaseDates: keepTracks,
			getTrueReleaseDates: keepTracks,
			enrichTracksWithArtistMonthlyListeners: keepTracks,
			getBatchTrackStats: () => Promise.resolve({}),
		},
		genres: {
			getGenreFilterSources: () => ({ spotify_artist: true }),
			getCachedGenreMapping: () => null,
			fetchAllTrackGenres: () =>
				Promise.resolve({
					rawTrackGenres: new Map(),
					trackGenreMap: genreRows,
				}),
			buildGenreFilterTrackMap: () => genreRows,
			filterTracksByGenres: (tracks, included, excluded, map, matchAll) =>
				tracks.filter((row) => {
					const tags = map.get(row.uri)?.map((tag) => tag.name) ?? []
					const matches = (tag: string) => tags.includes(tag)
					return (
						!excluded.some(matches) &&
						(matchAll ? included.every(matches) : included.some(matches))
					)
				}),
		},
		sorting: {
			getMenuItems: () => sortLabels,
			isSortReversed: () => false,
			getEnergyWaveShuffleEnabled: () => false,
			getCleanTitle: (title) => title,
			deduplicateTracks: keepTracks,
			applyStandardSort: (tracks, _sortType, ascending) =>
				tracks.toSorted(
					(a, b) =>
						(Number(a.playCount) - Number(b.playCount)) * (ascending ? 1 : -1)
				),
			getCamelotSortValue: () => null,
			energyWaveSort: keepTracks,
			randomizedEnergyWaveSort: keepTracks,
			shuffleArray: (tracks) => tracks,
			evaluateTasteMatch: (tracks) =>
				Promise.resolve(
					tracks.map((row) => ({ ...row, calibratedTasteMatch: 50 }))
				),
		},
		ui,
		getLocalFilesHandling: () => 'convert_keep',
		escapeRegExp: (value) => value,
	}
	return {
		contents,
		storage,
		history,
		store,
		spotify,
		runner: createDynamicJobRunner(deps, store),
		ui,
		notice,
		getPlaylistTracks,
	}
}

afterEach(() => {
	vi.restoreAllMocks()
})

describe('Dynamic Playlist jobs', () => {
	it('migrates inline history and leaves concurrent run fields intact when the library status changes', async () => {
		const { store, storage, history } = fixture()
		const old = {
			...job,
			sources: [{ ...source, usedTrackURIs: [rock.uri] }],
			extraField: true,
		}
		storage.setItem(STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS, JSON.stringify([old]))
		await store.migrateJobHistory()
		const [migrated] = store.getJobs()
		expect(migrated).toEqual({ ...old, sources: [source] })
		expect(storage.getItem(STORAGE_KEY_HISTORY_MIGRATION)).toBe('true')
		expect(await history.readAll()).toEqual({
			[jobHistoryKey(job.id, sourceUri)]: [rock.uri],
		})

		store.updateJob({ ...migrated, lastRun: 2000 })
		store.updateLibraryStatus(migrated, { isDeleted: true })
		expect(store.getJobs()).toEqual([
			{ ...migrated, lastRun: 2000, isDeleted: true },
		])
		store.recordRun(migrated, { ...migrated, lastRun: 3000 })
		expect(store.getJobs()).toEqual([
			{ ...migrated, lastRun: 3000, isDeleted: true },
		])
		const relinked = {
			...migrated,
			targetPlaylistUri: 'spotify:playlist:relinked',
		}
		store.updateJob(relinked)
		store.recordRun(migrated, { ...migrated, lastRun: 4000 })
		expect(store.getJobs()).toEqual([relinked])
		await store.deleteJob(migrated.id)
		store.updateLibraryStatus(migrated, { isDeleted: false })
		expect(store.getJobs()).toEqual([])
		expect(await history.readAll()).toEqual({})
	})

	it('keeps nested editable target candidates and validates ownership, conflicts, and refreshed metadata', async () => {
		const { spotify } = fixture()
		const target = { uri: targetUri, type: 'playlist', name: 'Stored name' }
		const album = { uri: 'spotify:album:album', type: 'album' }
		const folder = {
			uri: 'spotify:folder:folder',
			type: 'folder',
			children: [target, album],
		}
		expect(filterTargetPlaylists([album, folder], isPlaylist)).toEqual([
			{ ...folder, children: [target] },
		])
		const access = {
			getUser: () => Promise.resolve({ username: 'owner' }),
			getMetadata: spotify.getMetadata,
		}
		await expect(
			validateTargetPlaylist([target], null, [job], isPlaylist, access)
		).rejects.toThrow('already managed')
		await expect(
			validateTargetPlaylist([album], null, [job], isPlaylist, access)
		).rejects.toThrow('Only Spotify playlists')
		await expect(
			validateTargetPlaylist([target], job.id, [job], isPlaylist, {
				...access,
				getUser: () => Promise.resolve({ username: 'other' }),
			})
		).rejects.toThrow('permission to edit')
		await validateTargetPlaylist([target], job.id, [job], isPlaylist, access)
		expect(target).toMatchObject({
			name: 'Live target',
			coverUrl: 'cover-large',
		})
	})

	it('creates and populates a managed target, applying the source cover and preserving the schedule', async () => {
		const { runner, spotify } = fixture()
		const created = await runner.runJob(
			{ ...job, sources: [{ ...source, coverUrl: 'source-cover' }] },
			true
		)
		expect(spotify.createPlaylist).toHaveBeenCalledWith(
			'Target',
			'Dynamically sorted by Play Count. Source: Source. Managed by BoxsMix.'
		)
		expect(spotify.setPlaylistImage).toHaveBeenCalledWith('created', 'image')
		expect(spotify.addPlaylistToLibrary).toHaveBeenCalledWith(
			'spotify:playlist:created'
		)
		expect(spotify.replacePlaylistTracks).toHaveBeenCalledWith('created', [
			liked.uri,
			short.uri,
			rock.uri,
			jazz.uri,
		])
		expect(created).toMatchObject({
			targetPlaylistUri: 'spotify:playlist:created',
			coverUrl: 'source-cover',
			schedule: 'manual',
		})
		expect(created.lastRun).toBeGreaterThan(job.lastRun ?? 0)
	})

	it('combines legacy liked and numeric criteria with genre rules in a manual run', async () => {
		const { runner, spotify } = fixture()
		const updated = await runner.runJob(
			{
				...job,
				filters: {
					excludeLiked: true,
					minDuration: '100',
					genreFilterSettings: {
						selectedGenres: ['rock'],
						excludedGenres: ['jazz'],
						matchAllGenres: true,
					},
				},
			},
			false,
			isJobDue(job, Date.now())
		)
		expect(spotify.replacePlaylistTracks).toHaveBeenCalledWith('target', [
			rock.uri,
		])
		expect(spotify.setAttributes).toHaveBeenCalledWith(targetUri, {
			description:
				'Dynamically sorted by Play Count. Source: Source. Managed by BoxsMix.',
		})
		expect(updated.lastRun).toBe(job.lastRun)
	})

	it('prepends only new tracks, rotates source history, and supports merging and target-only resorting', async () => {
		const { runner, spotify, contents, history, getPlaylistTracks } = fixture()
		contents.set('source', [rock, jazz])
		const key = jobHistoryKey(job.id, sourceUri)
		await history.write(key, [rock.uri])
		await runner.runJob({
			...job,
			updateMode: 'append',
			limitEnabled: true,
			sources: [{ ...source, limit: 1 }],
		})
		expect(spotify.prependTracks).not.toHaveBeenCalled()
		expect(await history.read(key)).toEqual([rock.uri, jazz.uri])
		await runner.runJob({
			...job,
			updateMode: 'append',
			limitEnabled: true,
			sources: [{ ...source, limit: 1 }],
		})
		expect(spotify.prependTracks).toHaveBeenCalledWith(targetUri, [rock.uri])
		expect(await history.read(key)).toEqual([rock.uri])
		expect(spotify.replacePlaylistTracks).not.toHaveBeenCalled()

		contents.set('target', [liked, jazz])
		await runner.runJob({
			...job,
			updateMode: 'merge',
			sortDirection: 'reversed',
		})
		expect(spotify.replacePlaylistTracks).toHaveBeenLastCalledWith('target', [
			jazz.uri,
			rock.uri,
			liked.uri,
		])
		getPlaylistTracks.mockClear()
		await runner.runJob({
			...job,
			updateFromSource: false,
			sortDirection: 'reversed',
		})
		expect(getPlaylistTracks.mock.calls).toEqual([['target']])
		expect(spotify.replacePlaylistTracks).toHaveBeenLastCalledWith('target', [
			jazz.uri,
			liked.uri,
		])
	})

	it('does not clear a target when filtering produces no tracks', async () => {
		const { runner, spotify, ui } = fixture()
		await runner.runJob({ ...job, filters: { minDuration: '999' } })
		expect(spotify.replacePlaylistTracks).not.toHaveBeenCalled()
		expect(ui.showNotification).toHaveBeenCalledWith(
			expect.stringContaining('resulted in 0 tracks'),
			'warning'
		)
	})

	it('runs due jobs once and releases the run and sticky notification after a failed API write', async () => {
		vi.spyOn(Date, 'now').mockReturnValue(900000)
		const { runner, spotify, store, ui, notice, history } = fixture()
		const due = {
			...job,
			schedule: 600000,
			sources: [{ ...source, limit: 1 }],
			limitEnabled: true,
		}
		store.addJob(due)
		store.addJob({ ...job, id: 'deleted', isDeleted: true, schedule: 600000 })
		store.addJob({ ...job, id: 'manual' })
		const failure = new Error('mock Spotify write failed')
		spotify.replacePlaylistTracks.mockRejectedValueOnce(failure)
		const running = runner.checkAndRunJobs()
		expect(runner.isRunning(due.id)).toBe(true)
		await runner.checkAndRunJobs()
		await running
		expect(spotify.replacePlaylistTracks).toHaveBeenCalledTimes(1)
		expect(ui.showDetailedError).toHaveBeenCalledWith(
			failure,
			'Failed to run dynamic playlist job for "Target"'
		)
		expect(notice.remove).toHaveBeenCalledOnce()
		expect(runner.isRunning(due.id)).toBe(false)
		expect(store.getJobs().map((item) => item.lastRun)).toEqual([
			900000, 1000, 1000,
		])
		expect(await history.read(jobHistoryKey(due.id, sourceUri))).toBeUndefined()
	})
})

describe('shared playlist schedules', () => {
	it('keeps interval and Friday boundaries, and skips deleted or disabled Dedicated jobs', () => {
		const friday = new Date(2026, 11, 4).getTime()
		const nextFriday = new Date(2026, 11, 11).getTime()
		const interval = { schedule: 600000, lastRun: friday }
		expect(isJobDue(interval, friday + 600000)).toBe(false)
		expect(isJobDue(interval, friday + 600001)).toBe(true)
		expect(isJobDue({ schedule: 'manual' }, nextFriday)).toBe(false)
		expect(isJobDue({ ...interval, isDeleted: true }, nextFriday)).toBe(false)
		expect(
			isJobDue(
				{ ...interval, dedicatedType: 'daily' },
				nextFriday,
				new Set(['daily'])
			)
		).toBe(false)
		expect(
			isJobDue({ schedule: 'release-weekly', lastRun: friday }, nextFriday - 1)
		).toBe(false)
		expect(
			isJobDue({ schedule: 'release-weekly', lastRun: friday }, nextFriday)
		).toBe(true)
		expect(
			isJobDue(
				{ schedule: 'release-every-two-weeks', lastRun: friday },
				nextFriday
			)
		).toBe(false)
		expect(
			isJobDue(
				{ schedule: 'release-monthly', createdAt: nextFriday },
				nextFriday
			)
		).toBe(true)
	})

	it('reads saved custom schedules under the shared legacy key', () => {
		const { storage } = fixture()
		storage.setItem(
			STORAGE_KEY_DYNAMIC_PLAYLIST_CUSTOM_SCHEDULES,
			'[{"value":900000,"text":"Every 15m"}]'
		)
		const picker = createCustomSchedulePicker(
			storage,
			() => Promise.resolve('cancel'),
			vi.fn()
		)
		expect(picker.getCustomScheduleDropdownHtml('900000')).toContain(
			'<option value="900000" selected>Every 15m</option>'
		)
		expect(picker.getCustomScheduleDropdownHtml(900000)).toContain(
			'Clear Custom Schedules...'
		)
	})
})
