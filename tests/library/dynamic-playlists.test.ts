import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { DynamicRunDependencies } from '../../src/library/dynamic-playlists/dependencies.ts'
import {
	createDynamicJobStore,
	jobHistoryKey,
} from '../../src/library/dynamic-playlists/jobs.ts'
import type { JobHistory } from '../../src/library/dynamic-playlists/jobs.ts'
import { replaceDynamicPlaylistTracks } from '../../src/library/dynamic-playlists/playlist-replacement.ts'
import { createDynamicJobRunner } from '../../src/library/dynamic-playlists/runner.ts'
import {
	readFilterPresets,
	STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS,
	STORAGE_KEY_FILTER_PRESETS,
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
	readPlaylistSchedule,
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
		setItemCommitted: vi.fn((key: string, value: string) => {
			values.set(key, value)
			return Promise.resolve()
		}),
	}
	const histories = new Map<string, Array<string>>()
	const history: JobHistory = {
		read: (key) => Promise.resolve(histories.get(key)),
		write: (key, uris) => {
			histories.set(key, uris)
			return Promise.resolve()
		},
		insertIfAbsent: (key, uris) => {
			if (!histories.has(key)) histories.set(key, uris)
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
		deps,
		runner: createDynamicJobRunner(deps, store),
		ui,
		notice,
		getPlaylistTracks,
	}
}

afterEach(() => {
	vi.restoreAllMocks()
	vi.useRealTimers()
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
		expect(
			store.updateLibraryStatus(migrated, { targetPlaylistName: 'Stale name' })
		).toBeUndefined()
		store.recordRun(migrated, { ...migrated, lastRun: 4000 })
		expect(store.getJobs()).toEqual([relinked])
		await store.deleteJob(migrated.id)
		store.updateLibraryStatus(migrated, { isDeleted: false })
		expect(store.getJobs()).toEqual([])
		expect(await history.readAll()).toEqual({})
	})

	it('keeps inline history after an aborted migration and retries on startup', async () => {
		const { store, storage, history } = fixture()
		const persisted = {
			...job,
			sources: [{ ...source, usedTrackURIs: [rock.uri] }],
		}
		const key = jobHistoryKey(job.id, sourceUri)
		storage.setItem(
			STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS,
			JSON.stringify([persisted])
		)
		vi.spyOn(history, 'insertIfAbsent').mockRejectedValueOnce(
			new Error('transaction aborted')
		)
		const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

		await store.migrateJobHistory()
		expect(log).toHaveBeenCalledOnce()
		expect(store.getJobs()).toEqual([persisted])
		expect(storage.getItem(STORAGE_KEY_HISTORY_MIGRATION)).toBeNull()

		await store.migrateJobHistory()
		expect(store.getJobs()).toEqual([{ ...job, sources: [source] }])
		expect(await history.read(key)).toEqual([rock.uri])
		expect(storage.getItem(STORAGE_KEY_HISTORY_MIGRATION)).toBe('true')
	})

	it('preserves newer committed history after a partially migrated job resumes', async () => {
		const { store, storage, history } = fixture()
		const second = { ...source, uri: 'spotify:playlist:second' }
		const key = jobHistoryKey(job.id, sourceUri)
		store.addJob({
			...job,
			sources: [
				{ ...source, usedTrackURIs: [rock.uri] },
				{ ...second, usedTrackURIs: [jazz.uri] },
			],
		})
		const insert = history.insertIfAbsent
		vi.spyOn(history, 'insertIfAbsent')
			.mockImplementationOnce(insert)
			.mockRejectedValueOnce(new Error('second insert aborted'))
		const read = vi.spyOn(history, 'read').mockResolvedValue(null)
		vi.spyOn(console, 'error').mockImplementation(() => undefined)
		await store.migrateJobHistory()
		expect(storage.getItem(STORAGE_KEY_HISTORY_MIGRATION)).toBeNull()
		await history.write(key, [rock.uri, short.uri])
		await store.migrateJobHistory()
		expect(read).not.toHaveBeenCalled()
		expect(await history.readAll()).toEqual({
			[key]: [rock.uri, short.uri],
			[jobHistoryKey(job.id, second.uri)]: [jazz.uri],
		})
		expect(store.getJobs()[0].sources).toEqual([source, second])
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

	it.each(['Spotify replacement', 'history commit'])(
		'keeps a created target linked when %s fails and retries its initial fill',
		async (failureStage) => {
			const { runner, spotify, history, store, getPlaylistTracks } = fixture()
			const failure = new Error('initial fill failed')
			if (failureStage === 'history commit') {
				vi.spyOn(history, 'write').mockRejectedValueOnce(failure)
			}
			spotify.replacePlaylistTracks.mockImplementationOnce(() => {
				expect(store.getJobs()[0]).toMatchObject({
					targetPlaylistUri: 'spotify:playlist:created',
					initialFillPending: true,
					lastRun: null,
				})
				return failureStage === 'Spotify replacement'
					? Promise.reject(failure)
					: Promise.resolve()
			})
			await expect(
				runner.runJob(
					{
						...job,
						updateMode: 'append',
						limitEnabled: true,
						sources: [{ ...source, limit: 1 }],
					},
					true
				)
			).rejects.toBe(failure)
			const [linked] = store.getJobs()
			expect(linked.pendingReplacement?.trackUris).toEqual([rock.uri])
			expect(await history.readAll()).toEqual({})
			getPlaylistTracks.mockClear()

			const completed = await runner.runJob(linked, false, false)
			expect(completed.lastRun).toBeGreaterThan(0)
			expect(completed.initialFillPending).toBeUndefined()
			expect(completed.pendingReplacement).toBeUndefined()
			expect(getPlaylistTracks).not.toHaveBeenCalled()
			expect(spotify.createPlaylist).toHaveBeenCalledOnce()
			expect(spotify.prependTracks).not.toHaveBeenCalled()
			expect(spotify.replacePlaylistTracks.mock.calls).toEqual([
				['created', [rock.uri]],
				['created', [rock.uri]],
			])
			expect(await history.read(jobHistoryKey(job.id, sourceUri))).toEqual([
				rock.uri,
			])
		}
	)

	it('combines legacy liked and numeric criteria with genre rules in a manual run', async () => {
		const { runner, spotify, store } = fixture()
		store.addJob(job)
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
		const { runner, spotify, contents, history, getPlaylistTracks, store } =
			fixture()
		store.addJob(job)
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
		const { runner, spotify, ui, store } = fixture()
		store.addJob(job)
		await runner.runJob({ ...job, filters: { minDuration: '999' } })
		expect(spotify.replacePlaylistTracks).not.toHaveBeenCalled()
		expect(ui.showNotification).toHaveBeenCalledWith(
			expect.stringContaining('resulted in 0 tracks'),
			'warning'
		)
	})

	it('reuses the committed replacement after a target-only run fails with an empty target', async () => {
		const {
			runner,
			spotify,
			store,
			contents,
			storage,
			history,
			deps,
			getPlaylistTracks,
		} = fixture()
		const resortingTarget = { ...job, updateFromSource: false }
		store.addJob(resortingTarget)
		contents.set('target', [jazz, rock])
		const failure = new Error('Could not verify playlist')
		spotify.replacePlaylistTracks.mockImplementationOnce(() => {
			expect(storage.setItemCommitted).toHaveBeenCalledOnce()
			expect(store.getJobs()[0].pendingReplacement?.trackUris).toEqual([
				rock.uri,
				jazz.uri,
			])
			contents.set('target', [])
			return Promise.reject(failure)
		})
		await expect(runner.runJob(resortingTarget)).rejects.toBe(failure)
		expect(store.getJobs()[0].lastRun).toBe(job.lastRun)

		const reloaded = createDynamicJobStore(storage, history)
		getPlaylistTracks.mockClear()
		await createDynamicJobRunner(deps, reloaded).runJob(reloaded.getJobs()[0])
		expect(getPlaylistTracks).not.toHaveBeenCalled()
		expect(spotify.replacePlaylistTracks).toHaveBeenLastCalledWith('target', [
			rock.uri,
			jazz.uri,
		])
		expect(reloaded.getJobs()[0].pendingReplacement).toBeUndefined()
	})

	it('does not begin replacement when its recovery snapshot cannot commit', async () => {
		const { runner, spotify, store, storage } = fixture()
		store.addJob(job)
		const failure = new Error('recovery transaction aborted')
		storage.setItemCommitted.mockRejectedValueOnce(failure)
		await expect(runner.runJob(job)).rejects.toBe(failure)
		expect(spotify.replacePlaylistTracks).not.toHaveBeenCalled()
		expect(store.getJobs()[0].lastRun).toBe(job.lastRun)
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
		const onRunState = vi.fn()
		const unsubscribe = runner.onRunStateChange(onRunState)
		spotify.replacePlaylistTracks.mockRejectedValueOnce(failure)
		const running = runner.checkAndRunJobs()
		expect(runner.isRunning(due.id)).toBe(true)
		expect(runner.tryRunJob(due, true)).toBeNull()
		await runner.checkAndRunJobs()
		await running
		expect(spotify.replacePlaylistTracks).toHaveBeenCalledTimes(1)
		expect(spotify.createPlaylist).not.toHaveBeenCalled()
		expect(ui.showDetailedError).toHaveBeenCalledWith(
			failure,
			'Failed to run dynamic playlist job for "Target"'
		)
		expect(notice.remove).toHaveBeenCalledOnce()
		expect(ui.showNotification).toHaveBeenLastCalledWith(
			expect.stringContaining('1 failed'),
			'warning'
		)
		expect(runner.isRunning(due.id)).toBe(false)
		expect(onRunState.mock.calls).toEqual([
			[due.id, true],
			[due.id, false],
		])
		expect(store.getJobs().map((item) => item.lastRun)).toEqual([
			1000, 1000, 1000,
		])
		expect(await history.read(jobHistoryKey(due.id, sourceUri))).toBeUndefined()
		unsubscribe()
		await runner.checkAndRunJobs()
		expect(onRunState).toHaveBeenCalledTimes(2)
		expect(store.getJobs()[0]).toMatchObject({ lastRun: 900000 })
	})

	it('propagates an append failure before updating the sampling history', async () => {
		const { runner, spotify, history } = fixture()
		const error = new Error('Spotify could not add tracks')
		spotify.prependTracks.mockRejectedValueOnce(error)
		await expect(
			runner.runJob({
				...job,
				updateMode: 'append',
				limitEnabled: true,
				sources: [{ ...source, limit: 1 }],
			})
		).rejects.toBe(error)
		expect(await history.readAll()).toEqual({})
		expect(runner.isRunning(job.id)).toBe(false)
	})

	it('counts sort errors as failures and retries at the next scheduler check across Friday midnight', async () => {
		const friday = new Date(2026, 11, 4, 23, 59).getTime()
		const saturday = new Date(2026, 11, 5, 0, 10).getTime()
		const clock = vi.spyOn(Date, 'now').mockReturnValue(friday)
		const { runner, store, spotify, deps, ui } = fixture()
		const firstRun = {
			...job,
			schedule: 'release-weekly',
			lastRun: null,
			createdAt: friday,
		}
		store.addJob(firstRun)
		const failure = new Error('sorting failed')
		vi.spyOn(deps.metadata, 'enrichTracksWithPlayCounts').mockRejectedValueOnce(
			failure
		)
		await runner.checkAndRunJobs()
		expect(spotify.replacePlaylistTracks).not.toHaveBeenCalled()
		expect(ui.showDetailedError).toHaveBeenCalledWith(
			failure,
			expect.stringContaining('Failed to run')
		)
		expect(ui.showNotification).toHaveBeenLastCalledWith(
			expect.stringContaining('1 failed'),
			'warning'
		)
		const [retry] = store.getJobs()
		expect(retry).toMatchObject({ lastRun: null, retryScheduledRun: true })
		expect(isJobDue(retry, saturday)).toBe(false)

		clock.mockReturnValue(saturday)
		await runner.checkAndRunJobs()
		expect(spotify.replacePlaylistTracks).toHaveBeenCalledOnce()
		expect(store.getJobs()[0].lastRun).toBe(saturday)
		expect(store.getJobs()[0].retryScheduledRun).toBeUndefined()
	})
})

describe('Dynamic Playlist replacement', () => {
	it('does not append anything if clearing the target fails', async () => {
		const append = vi.fn(asyncNoop)
		const failure = new Error('Spotify refused to clear the playlist')
		await expect(
			replaceDynamicPlaylistTracks([rock.uri], {
				clear: () => Promise.reject(failure),
				append,
				readUris: emptyTracks,
			})
		).rejects.toMatchObject({
			message: 'Could not clear the target playlist.',
			cause: failure,
		})
		expect(append).not.toHaveBeenCalled()
	})

	it('accepts a rejected request only when its complete batch landed in order', async () => {
		vi.useFakeTimers()
		const batch = [rock.uri, jazz.uri]
		const append = vi.fn(() => Promise.reject(new Error('response lost')))
		const readUris = vi
			.fn(() => Promise.resolve(batch))
			.mockRejectedValueOnce(new Error('read failed'))
		const writing = replaceDynamicPlaylistTracks(batch, {
			clear: asyncNoop,
			append,
			readUris,
		})
		await vi.runAllTimersAsync()
		await writing
		expect(append).toHaveBeenCalledOnce()
		expect(readUris).toHaveBeenCalledTimes(2)
	})

	it('retries append only after a successful read confirms the batch did not land', async () => {
		vi.useFakeTimers()
		const append = vi
			.fn(asyncNoop)
			.mockRejectedValueOnce(new Error('append failed'))
		const readUris = vi
			.fn(emptyTracks)
			.mockRejectedValueOnce(new Error('read failed'))
		const writing = replaceDynamicPlaylistTracks([rock.uri], {
			clear: asyncNoop,
			append,
			readUris,
		})
		await vi.runAllTimersAsync()
		await writing
		expect(readUris).toHaveBeenCalledTimes(2)
		expect(append).toHaveBeenCalledTimes(2)
		expect(append.mock.invocationCallOrder[1]).toBeGreaterThan(
			readUris.mock.invocationCallOrder[1]
		)
	})

	it('abandons verification after bounded reads without retrying an ambiguous append', async () => {
		vi.useFakeTimers()
		const append = vi
			.fn(asyncNoop)
			.mockRejectedValueOnce(new Error('connection lost'))
		const readUris = vi.fn(
			() => new Promise<ReadonlyArray<string>>(() => undefined)
		)
		const result = expect(
			replaceDynamicPlaylistTracks([rock.uri], {
				clear: asyncNoop,
				append,
				readUris,
			})
		).rejects.toThrow('Could not verify the track batch')
		await vi.runAllTimersAsync()
		await result
		expect(readUris).toHaveBeenCalledTimes(3)
		expect(append).toHaveBeenCalledOnce()
	})

	it.each([true, false])(
		'reports an incomplete later batch after earlier writes succeeded (partial write: %s)',
		async (partialWrite) => {
			vi.useFakeTimers()
			const tracks = Array.from(
				{ length: 1506 },
				(_, index) => `spotify:track:track${index}`
			)
			const actual: Array<string> = []
			const append = vi
				.fn((batch: Array<string>) => {
					if (partialWrite && actual.length === 1500) {
						actual.push(...batch.slice(0, 5))
					}
					return Promise.reject<void>(new Error('batch failed'))
				})
				.mockImplementationOnce((batch) => {
					actual.push(...batch)
					return Promise.resolve()
				})
			const result = expect(
				replaceDynamicPlaylistTracks(tracks, {
					clear: asyncNoop,
					append,
					readUris: () => Promise.resolve(actual),
				})
			).rejects.toThrow('Could not finish adding tracks')
			await vi.runAllTimersAsync()
			await result
			expect(actual).toEqual(tracks.slice(0, partialWrite ? 1505 : 1500))
			expect(append).toHaveBeenCalledTimes(partialWrite ? 2 : 12)
		}
	)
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

	it('keeps the active interval after clearing presets and rejects the unfinished custom choice', () => {
		const { storage } = fixture()
		const picker = createCustomSchedulePicker(
			storage,
			() => Promise.resolve('confirm'),
			vi.fn()
		)
		const options = picker.getCustomScheduleDropdownHtml(1020000)
		expect(options).toContain(
			'<option value="1020000" selected>Every 17m</option>'
		)
		expect(options).not.toContain('Clear Custom Schedules...')
		expect(picker.getCustomScheduleDropdownHtml(86400000)).not.toContain(
			'86400000'
		)
		expect(readPlaylistSchedule('custom')).toBeNull()
		expect(readPlaylistSchedule('manual')).toBe('manual')
		expect(readPlaylistSchedule('1020000')).toBe(1020000)
	})
})

it('round-trips a filter preset named like a JavaScript object property', () => {
	const { storage } = fixture()
	const presets = readFilterPresets(storage)
	const name = '__proto__'
	presets[name] = { maxPlayCount: 0, releasedWithinDays: 0, addedWithinDays: 0 }
	storage.setItem(STORAGE_KEY_FILTER_PRESETS, JSON.stringify(presets))
	const saved = readFilterPresets(storage)
	expect(Object.keys(saved)).toEqual([name])
	expect(saved[name]).toEqual(presets[name])
})
