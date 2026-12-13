import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test'
import { createPlaylistContents } from '../../src/spotify/playlist-contents.ts'
import type {
	PlaylistItem,
	PlaylistQuery,
} from '../../src/spotify/playlist-contents.ts'
import { registerPhysicalPlaylistMethods } from '../../src/spotify/playlist-host.ts'
import type { PlaylistAPI } from '../../src/spotify/spicetify.ts'
import { createSortAction } from '../../src/library/playlist-actions/controller.ts'
import { createPlaylistCoverWriter } from '../../src/library/playlist-actions/covers.ts'
import {
	chooseDateAddedBehavior,
	getHardwareTierLimit,
	massivePlaylistThreshold,
} from '../../src/library/playlist-actions/date-added.ts'
import type { SortDependencies } from '../../src/library/playlist-actions/dependencies.ts'
import { createLocalTrackActions } from '../../src/library/playlist-actions/local-tracks.ts'
import { createPlaylistWrites } from '../../src/library/playlist-actions/playlists.ts'
import { createPlaylistQueue } from '../../src/library/playlist-actions/queue.ts'
import type { QueuePlayerAPI } from '../../src/library/playlist-actions/queue.ts'
import {
	createPlaylistReorder,
	MOVE_TIMEOUT,
} from '../../src/library/playlist-actions/reorder.ts'
import {
	createShuffleAndPlay,
	getShuffleArtistTracks,
} from '../../src/library/playlist-actions/shuffle.ts'
import type {
	ActionTrack,
	Notify,
	PlaylistRow,
} from '../../src/library/playlist-actions/types.ts'

const sourceUri = 'spotify:playlist:source'
const sourcePath = '/playlist/source'
const trackUri = (id: string) => `spotify:track:${id}`
const isLocal = (uri: string) => uri.startsWith('spotify:local:')
type Row = ActionTrack &
	Pick<PlaylistItem, 'uid' | 'trackNumber' | 'discNumber'>
type Playlist = { name: string; description: string; rows: Array<Row> }

const originalRows: Array<Row> = [
	{
		uri: trackUri('repeat'),
		uid: 'old',
		playCount: 5,
		artistName: 'Same Artist',
		addedAt: '2021-01-01',
	},
	{
		uri: trackUri('unavailable'),
		uid: 'middle',
		is_playable: false,
		addedAt: '2022-01-01',
	},
	{
		uri: trackUri('repeat'),
		uid: 'new',
		playCount: 20,
		artistName: 'Same Artist',
		addedAt: '2023-01-01',
	},
]

function storage(initial: Record<string, string> = {}) {
	const saved = new Map(Object.entries(initial))
	return {
		getItem: (key: string) => saved.get(key) ?? null,
		setItem: (key: string, value: string) => {
			saved.set(key, value)
		},
	}
}

function setup(rows = originalRows) {
	const playlists = new Map<string, Playlist>([
		[
			sourceUri,
			{
				name: 'Source List',
				description: 'Curated &amp; saved',
				rows: rows.map((row) => ({ ...row })),
			},
		],
	])
	const current = (uri: string) => {
		const playlist = playlists.get(uri)
		if (!playlist) throw new Error(`Missing playlist ${uri}`)
		return playlist
	}
	let inserted = 0
	const api = {
		getMetadata: vi.fn((uri: string) => {
			const { name, description, rows: entries } = current(uri)
			return Promise.resolve({
				name,
				description,
				totalLength: entries.length,
				owner: { uri: 'spotify:user:user' },
			})
		}),
		getContents: vi.fn((uri: string, options?: PlaylistQuery) => {
			const { rows: items } = current(uri)
			const offset = options?.offset ?? 0
			return Promise.resolve({
				items: items.slice(offset, offset + (options?.limit ?? items.length)),
				totalLength: items.length,
			})
		}),
		move: vi.fn<NonNullable<PlaylistAPI['move']>>((uri, requested) => {
			const list = current(uri)
			const ids = new Set(requested.map(({ uid }) => uid))
			list.rows = [
				...list.rows.filter(({ uid }) => ids.has(uid)),
				...list.rows.filter(({ uid }) => !ids.has(uid)),
			]
			return Promise.resolve()
		}),
		add: vi.fn(
			(
				uri: string,
				trackUris: Array<string>,
				position: { after: 'end' } | { before: 'start' }
			) => {
				const list = current(uri)
				const added = trackUris.map((track) => ({
					uri: track,
					uid: `inserted-${++inserted}`,
				}))
				list.rows =
					'before' in position
						? [...added, ...list.rows]
						: [...list.rows, ...added]
				return Promise.resolve()
			}
		),
		remove: vi.fn((uri: string, removed: Array<PlaylistRow>) => {
			const list = current(uri)
			const ids = new Set(removed.map(({ uid }) => uid))
			list.rows = list.rows.filter(({ uid }) => !ids.has(uid))
			return Promise.resolve()
		}),
		clear: vi.fn((uri: string) => {
			current(uri).rows = []
			return Promise.resolve()
		}),
		resync: vi.fn(() => Promise.resolve()),
		setAttributes: vi.fn(
			(uri: string, attrs: { name?: string; description?: string }) => {
				Object.assign(current(uri), attrs)
				return Promise.resolve()
			}
		),
	}
	const contents = createPlaylistContents(api)
	const notice = { remove: vi.fn() }
	const notify = vi.fn<Notify>(() => notice)
	let location = sourcePath
	const pushPath = vi.fn((next: string) => {
		location = next
	})
	const getPath = () => location
	const privatePlaylist = {
		privatePlaylist: true,
		changeDescriptionOnCreate: true,
		placeInFolder: true,
		folderName: 'Boxsmix',
		openAfterSort: true,
	}
	const targets = {
		addToQueue: false,
		createPlaylist: true,
		sortCurrentPlaylist: true,
		openAfterSort: true,
		changeTitleOnCreate: true,
		changeTitleOnModify: true,
		changeDescriptionOnModify: true,
		overwriteCustomDescription: false,
	}
	const rootlist = {
		getContents: vi.fn(() =>
			Promise.resolve({
				items: [
					{
						name: 'Boxsmix',
						type: 'folder',
						uri: 'spotify:folder:boxsmix',
						items: [...playlists].map(([uri, { name }]) => ({
							type: 'playlist',
							uri,
							name,
						})),
					},
				],
			})
		),
		createFolder: vi.fn(() => Promise.resolve({ uri: 'spotify:folder:new' })),
		createPlaylist: vi.fn((name: string, _position: object) => {
			const uri = `spotify:playlist:new-${playlists.size}`
			playlists.set(uri, { name, description: '', rows: [] })
			return Promise.resolve(uri)
		}),
	}
	const post = vi.fn(() => Promise.resolve())
	const postPlatform = vi.fn(() => Promise.resolve())
	const setPermission = vi.fn(() => Promise.resolve())
	const clearViewSort = vi.fn()
	const writes = createPlaylistWrites({
		api,
		contents,
		clearViewSort,
		getRootlist: () => rootlist,
		getRootlistRequests: () => ({ post }),
		getPlatformRootlistRequests: () => ({ post: postPlatform }),
		setPermission,
		getSettings: () => privatePlaylist,
		isLocal,
		toPlaylistPath: (uri) => `/playlist/${uri.split(':')[2]}`,
		pushPath,
		decodeDescription: (description) => description.replace('&amp;', '&'),
		notify,
	})
	const getFastMove = vi.fn<
		() => ((uri: string, rows: Array<string>) => Promise<void>) | undefined
	>(() => undefined)
	const reorder = createPlaylistReorder({
		playlists: writes,
		isLocal,
		getFastMove,
		getPath,
		pushPath,
		notify,
	})
	const fromPlaylist = vi.fn(
		(_id: string, _options?: { isCancelled: () => boolean }) =>
			Promise.resolve(current(sourceUri).rows.map((row) => ({ ...row })))
	)
	const empty = () => Promise.resolve([])
	const unchanged = (tracks: Array<ActionTrack>) => Promise.resolve(tracks)
	const confirmModify = vi.fn(() => Promise.resolve('confirm'))
	const confirmDateAdded = vi.fn(() =>
		Promise.resolve({ action: 'confirm', checked: false })
	)
	const preferDates = vi.fn(() => 'preserve')
	const stored = storage({ 'boxsmix-hardware-limit': '800' })
	const progress = vi.fn()
	const resetButtons = vi.fn()
	const startProcessing = vi.fn()
	const queue = vi.fn(() => Promise.resolve())
	const discography = {
		chooseTarget: vi.fn<SortDependencies['artistDiscography']['chooseTarget']>(
			() => Promise.resolve(null)
		),
		getTracks: vi.fn<SortDependencies['artistDiscography']['getTracks']>(empty),
		prepareTracks: vi.fn(unchanged),
		recordPlaylist: vi.fn(),
		playlistDescription: vi.fn(() => 'A BoxsMix discography'),
		notifyComplete: vi.fn(),
		copyCover: vi.fn(() => Promise.resolve()),
	}
	const dedicated = vi.fn<SortDependencies['runDedicatedSort']>(() => null)
	const locals = createLocalTrackActions({ isLocal, search: empty })
	const deps: SortDependencies = {
		sources: {
			uri: {
				isLocal,
				isPlaylistV1OrV2: (uri) => uri.startsWith('spotify:playlist:'),
				isArtist: (uri) => uri.startsWith('spotify:artist:'),
				isAlbum: (uri) => uri.startsWith('spotify:album:'),
			},
			getCurrentUri: () => sourceUri,
			isLikedSongsPage: (uri) => uri === 'spotify:collection:tracks',
			isLocalFilesPage: (uri) => uri === 'spotify:collection:local-files',
			getPlaylistTracks: fromPlaylist,
			getLikedSongs: empty,
			getLocalFilesTracks: empty,
			getAlbumTracks: empty,
			getTracksFromFolder: empty,
		},
		metadata: {
			enrichPlayCounts: unchanged,
			fetchPopularity: unchanged,
			refreshTrackAlbumInfo: unchanged,
			getReleaseDates: unchanged,
			getTrueReleaseDates: unchanged,
			enrichArtistListeners: unchanged,
			getBatchTrackStats: () => Promise.resolve({}),
			getAlbumColors: () => Promise.resolve(new Map()),
			getAlbumColor: () => Promise.resolve(null),
			getTasteGenres: () => Promise.resolve(new Map()),
			fetchCoreMetadataBatch: () => Promise.resolve(new Map()),
			getLikedIsrcsSet: () => Promise.resolve(new Set()),
			getAllFollowedArtists: empty,
		},
		sorting: {
			deduplicateTracks: (tracks) =>
				Promise.resolve({ unique: tracks, removed: [] }),
			applyStandardSort: (tracks, _type, ascending) =>
				tracks.toSorted((a, b) => {
					if (a.playCount === undefined) {
						return b.playCount === undefined ? 0 : 1
					}
					if (b.playCount === undefined) return -1
					return (
						(Number(a.playCount) - Number(b.playCount)) * (ascending ? 1 : -1)
					)
				}),
			getCamelotSortValue: () => null,
			randomizedEnergyWaveSort: unchanged,
			energyWaveSort: unchanged,
			shuffleArray: (tracks) => tracks,
			evaluateTasteMatch: () => Promise.resolve([]),
		},
		artistDiscography: discography,
		playlists: {
			...writes,
			getFastPlaylistMetadata: api.getMetadata,
			getAlbumCover: () => Promise.resolve(undefined),
			getUser: () => Promise.resolve({ username: 'user' }),
			fetchSourceNameAndArtist: () =>
				Promise.resolve({
					sourceName: 'Test Artist',
					artistName: 'Test Artist',
				}),
			stripSortSuffixes: (name) => name,
			isDefaultMosaicCover: () => false,
			copyCover: () => Promise.resolve(),
		},
		reorder,
		runDedicatedSort: dedicated,
		setQueueFromTracks: queue,
		convertLocalTracks: locals.convertLocalTracksToSpotify,
		settings: {
			getTargets: () => targets,
			isReversed: () => false,
			getPreserveDateBehavior: preferDates,
			setPreserveDateBehavior: vi.fn(),
			getLocalFilesHandling: () => 'convert_keep',
			getEnergyWaveShuffle: () => false,
			getColorSortMode: () => 'perceptual',
			storage: stored,
			readTrash: () => ({ songs: {}, artists: {} }),
		},
		ui: {
			getPath,
			pushPath,
			startProcessing,
			resetButtons,
			setProgress: progress,
			showLoader: vi.fn(),
			notify,
			confirmModify,
			confirmDateAdded,
			warningIcon: '',
			selectExclusionSources: empty,
			showFilterReport: vi.fn(),
		},
	}
	return {
		runSort: createSortAction(deps),
		deps,
		writes,
		reorder,
		contents,
		api,
		current,
		rootlist,
		post,
		postPlatform,
		setPermission,
		notify,
		notice,
		clearViewSort,
		getFastMove,
		pushPath,
		targets,
		privatePlaylist,
		confirmModify,
		confirmDateAdded,
		preferDates,
		progress,
		resetButtons,
		startProcessing,
		queue,
		discography,
		dedicated,
		fromPlaylist,
		stored,
	}
}

async function finish<T>(outcome: Promise<T>) {
	await vi.runAllTimersAsync()
	return outcome
}

beforeEach(() => {
	vi.useFakeTimers()
	vi.spyOn(console, 'error').mockImplementation(() => undefined)
	vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

test('playlist cover verification retries until Spotify returns an image URL', async () => {
	const getMetadata = vi
		.fn<() => Promise<{ images: Array<{ url?: string }> }>>()
		.mockResolvedValueOnce({ images: [{}] })
		.mockResolvedValueOnce({
			images: [{ url: 'https://i.scdn.co/image/cover' }],
		})
	const api = {
		uploadImage: vi.fn(() => Promise.resolve('token')),
		setAttributes: vi.fn(() => Promise.resolve()),
		getMetadata,
	}
	const setCover = createPlaylistCoverWriter(
		() => api,
		() => Promise.resolve(new Response(Uint8Array.of(0x0a, 0x14, 0xab)))
	)

	setCover('source', Uint8Array.of(0xff).buffer, 2, 0)
	await vi.runAllTimersAsync()

	expect(api.uploadImage).toHaveBeenCalledTimes(2)
	expect(getMetadata).toHaveBeenCalledTimes(2)
	expect(api.setAttributes).toHaveBeenLastCalledWith(sourceUri, {
		picture: 'ab',
	})
})

test('playlist cover registration with no image ID preserves the current cover', async () => {
	const api = {
		uploadImage: vi.fn(() => Promise.resolve('token')),
		setAttributes: vi.fn(() => Promise.resolve()),
		getMetadata: vi.fn(() =>
			Promise.resolve({ images: [{ url: 'https://i.scdn.co/image/current' }] })
		),
	}
	const setCover = createPlaylistCoverWriter(
		() => api,
		() => Promise.resolve(new Response(Uint8Array.of(0x0a, 0x14)))
	)

	setCover('source', Uint8Array.of(0xff).buffer, 1)
	await vi.runAllTimersAsync()

	expect(api.uploadImage).toHaveBeenCalledOnce()
	expect(console.error).toHaveBeenCalledOnce()
	expect(api.setAttributes).not.toHaveBeenCalled()
})

test('playlist cover resync and verification use the PlaylistAPI installed after the write', async () => {
	const initial = {
		uploadImage: vi.fn(() => Promise.resolve('token')),
		setAttributes: vi.fn(() => Promise.resolve()),
		getMetadata: vi.fn(() => Promise.resolve({ images: [] })),
	}
	const replacement = {
		...initial,
		resync: vi.fn(() => Promise.resolve()),
		getMetadata: vi.fn(() =>
			Promise.resolve({ images: [{ url: 'https://i.scdn.co/image/uploaded' }] })
		),
	}
	let api: typeof initial | typeof replacement = initial
	initial.setAttributes.mockImplementation(() => {
		api = replacement
		return Promise.resolve()
	})
	const setCover = createPlaylistCoverWriter(
		() => api,
		() => Promise.resolve(new Response(Uint8Array.of(0xab)))
	)

	setCover('source', Uint8Array.of(0xff).buffer, 2, 0)
	await vi.runAllTimersAsync()

	expect(initial.uploadImage).toHaveBeenCalledOnce()
	expect(initial.getMetadata).not.toHaveBeenCalled()
	expect(replacement.resync).toHaveBeenCalledExactlyOnceWith(sourceUri)
	expect(replacement.resync.mock.contexts[0]).toBe(replacement)
	expect(replacement.getMetadata).toHaveBeenCalledExactlyOnceWith(sourceUri)
})

test('preserve Date Added moves physical rows by UID with an Extra Columns view active', async () => {
	const fixture = setup()
	const physicalMove = fixture.api.move
	const readLive = fixture.contents.getRaw
	fixture.api.move = vi.fn(() => Promise.resolve())
	fixture.api.getContents = vi.fn(() =>
		Promise.resolve({
			items: originalRows.toReversed(),
			totalLength: originalRows.length,
		})
	)
	const unregister = registerPhysicalPlaylistMethods(fixture.api, {
		getContents: readLive,
		move: physicalMove,
	})
	await finish(fixture.runSort('playCount'))
	unregister()
	expect(fixture.api.getContents).not.toHaveBeenCalled()
	expect(fixture.api.move).not.toHaveBeenCalled()
	expect(fixture.api.clear).not.toHaveBeenCalled()
	expect(fixture.api.add).not.toHaveBeenCalled()
	expect(fixture.clearViewSort).toHaveBeenCalledWith(sourceUri, false)
	expect(
		fixture.current(sourceUri).rows.map(({ uid, addedAt }) => [uid, addedAt])
	).toEqual([
		['new', '2023-01-01'],
		['old', '2021-01-01'],
		['middle', '2022-01-01'],
	])
	expect(physicalMove).toHaveBeenCalledWith(
		sourceUri,
		[{ uri: trackUri('repeat'), uid: 'new' }],
		{ before: 'start' }
	)
	expect(fixture.progress.mock.calls.flat()).toEqual([
		'0%',
		'0%',
		'100%',
		'Saving...',
		'Saving 0%',
		'Saving 100%',
		'Syncing...',
	])
	expect(fixture.notify).toHaveBeenCalledWith('Playlist sorted by play count!')
	expect(fixture.pushPath.mock.calls.flat()).toEqual(['/library', sourcePath])
	// A custom description survives a title change.
	expect(fixture.api.setAttributes).toHaveBeenCalledExactlyOnceWith(sourceUri, {
		name: 'Source List (PlayCount)',
	})
})

test('quick filtering removes the losing UID when two rows have the same URI', async () => {
	const fixture = setup([originalRows[0], originalRows[2]])
	fixture.preferDates.mockReturnValue('fast')
	await finish(fixture.runSort('filterOnePerArtist'))
	expect(fixture.confirmDateAdded).not.toHaveBeenCalled()
	expect(fixture.api.remove).toHaveBeenCalledExactlyOnceWith(sourceUri, [
		{ uid: 'old', uri: trackUri('repeat') },
	])
	expect(fixture.current(sourceUri).rows.map(({ uid }) => uid)).toEqual(['new'])
	expect(fixture.api.clear).not.toHaveBeenCalled()
	expect(fixture.deps.ui.showFilterReport).toHaveBeenCalledWith(
		[
			expect.objectContaining({
				uid: 'old',
				_keptTrack: originalRows[2],
			}),
		],
		2,
		'filterOnePerArtist'
	)
})

test('fast sort clears the original playlist after a remembered prompt and keeps unavailable tracks at the end', async () => {
	const otherTracks = Array.from({ length: 198 }, (_, index) => ({
		uri: trackUri(`track-${index}`),
		uid: `track-${index}`,
		playCount: 30,
	}))
	const fixture = setup([...originalRows, ...otherTracks])
	fixture.stored.setItem('boxsmix-hardware-limit', '200')
	fixture.preferDates.mockReturnValue('ask')
	fixture.confirmDateAdded.mockResolvedValueOnce({
		action: 'neutral',
		checked: true,
	})
	await finish(fixture.runSort('playCount', { sortDirection: 'reversed' }))
	expect(fixture.confirmDateAdded).toHaveBeenCalledWith(
		expect.objectContaining({
			title: "Keep 'Date Added'?",
			neutralText: 'Fast Sort',
		})
	)
	expect(fixture.stored.getItem('boxsmix-preserve-date-added')).toBe('fast')
	expect(fixture.deps.settings.setPreserveDateBehavior).toHaveBeenCalledWith(
		'fast'
	)
	expect(fixture.api.clear).toHaveBeenCalledExactlyOnceWith(sourceUri)
	expect(fixture.api.move).not.toHaveBeenCalled()
	expect(fixture.api.add).toHaveBeenCalledExactlyOnceWith(
		sourceUri,
		[
			trackUri('repeat'),
			trackUri('repeat'),
			...otherTracks.map(({ uri }) => uri),
			trackUri('unavailable'),
		],
		{ after: 'end' }
	)
})

test('recomputes a corrupt hardware tier before deciding whether to prompt for Date Added', async () => {
	vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(51)
	const preferences = storage({ 'boxsmix-hardware-limit': 'corrupt' })
	const hardwareLimit = getHardwareTierLimit(preferences)
	expect(preferences.getItem('boxsmix-hardware-limit')).toBe('200')
	const confirm = vi.fn(() =>
		Promise.resolve({ action: 'cancel', checked: false })
	)
	const oldTracks = Array.from({ length: 1000 }, () => ({
		...originalRows[0],
		addedAt: '2021-01-01T00:00:00Z',
	}))
	await expect(
		chooseDateAddedBehavior(
			oldTracks,
			hardwareLimit,
			massivePlaylistThreshold(hardwareLimit),
			{
				storage: preferences,
				confirm,
				getPreference: () => 'ask',
				setPreference: vi.fn(),
				warningIcon: '',
			}
		)
	).resolves.toBe('cancel')
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({ title: 'Massive Playlist' })
	)
})

test('recently imported batches use fast sort and large saved preserve choices skip the dialog', async () => {
	const confirm = vi.fn(() =>
		Promise.resolve({ action: 'confirm', checked: false })
	)
	const preferences = storage({ 'boxsmix-large-playlist-action': 'fast' })
	const fresh = originalRows.map((row) => ({
		...row,
		addedAt: new Date().toISOString(),
	}))
	const deps = {
		storage: preferences,
		confirm,
		getPreference: () => 'ask',
		setPreference: vi.fn(),
		warningIcon: '',
	}
	await expect(chooseDateAddedBehavior(fresh, 1, 100, deps)).resolves.toBe(
		'fast'
	)
	await expect(
		chooseDateAddedBehavior(originalRows, 1, 100, {
			...deps,
			getPreference: () => 'preserve',
		})
	).resolves.toBe('fast')
	expect(confirm).not.toHaveBeenCalled()
})

test('cancel stops the pending source read and resets the menu without writes or queue changes', async () => {
	const fixture = setup()
	fixture.targets.addToQueue = true
	fixture.confirmModify.mockResolvedValueOnce('cancel')
	await finish(fixture.runSort('playCount'))
	expect(fixture.fromPlaylist.mock.calls[0]?.[1]?.isCancelled()).toBe(true)
	expect(fixture.notify).toHaveBeenCalledWith('Sorting cancelled.')
	expect(fixture.resetButtons).toHaveBeenCalledOnce()
	expect(fixture.api.setAttributes).not.toHaveBeenCalled()
	expect(fixture.rootlist.createPlaylist).not.toHaveBeenCalled()
	expect(fixture.queue).not.toHaveBeenCalled()
})

test.each([false, true])(
	'queues sorted tracks without a Spotify profile when playlist creation is %s',
	async (createPlaylist) => {
		const fixture = setup()
		fixture.targets.addToQueue = true
		fixture.targets.createPlaylist = createPlaylist
		fixture.deps.playlists.getUser = () => Promise.resolve(null)

		await finish(fixture.runSort('playCount'))

		expect(fixture.confirmModify).not.toHaveBeenCalled()
		expect(fixture.api.clear).not.toHaveBeenCalled()
		expect(fixture.queue).toHaveBeenCalledExactlyOnceWith(
			expect.any(Array),
			createPlaylist ? 'spotify:playlist:new-1' : sourceUri
		)
	}
)

test('Create New honors folder, privacy, title, description, queue context and navigation settings', async () => {
	const fixture = setup()
	fixture.confirmModify.mockResolvedValueOnce('neutral')
	fixture.targets.addToQueue = true
	await finish(fixture.runSort('playCount'))
	const uri = 'spotify:playlist:new-1'
	expect(fixture.rootlist.createPlaylist).toHaveBeenCalledExactlyOnceWith(
		'Source List (PlayCount)',
		{ after: { uri: 'spotify:folder:boxsmix' } }
	)
	expect(fixture.setPermission).toHaveBeenCalledExactlyOnceWith(uri, 'BLOCKED')
	expect(fixture.current(uri).description).toBe('Curated & saved')
	expect(fixture.current(uri).rows.map((row) => row.uri)).toEqual([
		trackUri('repeat'),
		trackUri('repeat'),
		trackUri('unavailable'),
	])
	expect(fixture.post).toHaveBeenCalledExactlyOnceWith(
		'sp://core-playlist/v1/rootlist',
		{ operation: 'move', uris: [uri], after: { uri: 'spotify:folder:boxsmix' } }
	)
	expect(fixture.queue).toHaveBeenCalledWith(expect.any(Array), uri)
	expect(fixture.pushPath.mock.calls.flat()).toEqual([
		'/library',
		'/playlist/new-1',
	])
	expect(fixture.current(sourceUri).rows.map(({ uid }) => uid)).toEqual([
		'old',
		'middle',
		'new',
	])
})

test('failed clear does not append, notify success, or navigate, and queue keeps its source context', async () => {
	const fixture = setup()
	fixture.preferDates.mockReturnValue('fast')
	fixture.targets.addToQueue = true
	fixture.api.clear.mockRejectedValueOnce(new Error('write denied'))
	await finish(fixture.runSort('playCount'))
	expect(fixture.api.add).not.toHaveBeenCalled()
	expect(fixture.api.setAttributes).not.toHaveBeenCalled()
	expect(fixture.current(sourceUri).name).toBe('Source List')
	expect(fixture.notify).toHaveBeenCalledExactlyOnceWith(
		'An error occurred while modifying the current playlist.',
		true,
		8000
	)
	expect(fixture.queue).toHaveBeenCalledWith(expect.any(Array), sourceUri)
	expect(fixture.pushPath).not.toHaveBeenCalled()
	expect(fixture.resetButtons).toHaveBeenCalledOnce()
})

test('failed attribute updates leave the successful track write in place', async () => {
	const fixture = setup()
	fixture.preferDates.mockReturnValue('fast')
	fixture.api.setAttributes.mockRejectedValueOnce(
		new Error('attribute write denied')
	)
	await finish(fixture.runSort('playCount'))
	expect(fixture.api.clear).toHaveBeenCalledOnce()
	expect(fixture.api.add).toHaveBeenCalledOnce()
	expect(fixture.api.setAttributes.mock.invocationCallOrder[0]).toBeGreaterThan(
		fixture.api.add.mock.invocationCallOrder[0]
	)
	expect(fixture.notify).toHaveBeenCalledExactlyOnceWith(
		'Playlist sorted by play count!'
	)
})

test('append verifies the full physical prefix after a committed request reports an error', async () => {
	const fixture = setup()
	fixture.api.add.mockImplementationOnce((uri, tracks) => {
		fixture
			.current(uri)
			.rows.push(
				...tracks.map((track, index) => ({ uri: track, uid: `added-${index}` }))
			)
		return Promise.reject(new Error('response lost'))
	})
	await finish(
		fixture.writes.addTracksToPlaylist('source', [
			trackUri('repeat'),
			trackUri('repeat'),
		])
	)
	expect(fixture.api.add).toHaveBeenCalledOnce()
	expect(fixture.current(sourceUri).rows).toHaveLength(5)
})

test('partial append fails without duplicating tracks or treating the playlist as saved', async () => {
	const fixture = setup()
	fixture.confirmModify.mockResolvedValueOnce('neutral')
	fixture.api.add.mockImplementationOnce((uri, tracks) => {
		fixture.current(uri).rows.push({ uid: 'partial', uri: tracks[0] })
		return Promise.reject(new Error('partial write'))
	})
	await finish(fixture.runSort('playCount'))
	expect(fixture.api.add).toHaveBeenCalledOnce()
	expect(fixture.notify).toHaveBeenCalledExactlyOnceWith(
		'An error occurred while creating the playlist.'
	)
	expect(fixture.pushPath).not.toHaveBeenCalled()
})

test('Artist Discography uses the requested target and progress callback', async () => {
	const fixture = setup()
	const artist = 'spotify:artist:artist'
	fixture.discography.chooseTarget.mockResolvedValueOnce({
		action: 'replace',
		uri: sourceUri,
	})
	fixture.discography.getTracks.mockResolvedValueOnce([
		{ ...originalRows[0], artistUris: [artist] },
		originalRows[1],
	])
	const progress = vi.fn()
	await finish(
		fixture.runSort('playCount', {
			sourceUri: artist,
			progressCallback: progress,
		})
	)
	expect(fixture.discography.getTracks).toHaveBeenCalledWith(artist, {
		isHeadless: false,
		progress,
	})
	expect(fixture.discography.recordPlaylist).toHaveBeenCalledWith(
		artist,
		sourceUri
	)
	expect(fixture.discography.notifyComplete).toHaveBeenCalledWith({
		artistName: 'Test Artist',
		sortType: 'playCount',
		sortName: 'play count',
		action: 'sorted',
	})
	expect(fixture.api.add).toHaveBeenCalledExactlyOnceWith(
		sourceUri,
		[trackUri('repeat')],
		{ after: 'end' }
	)
	expect(fixture.rootlist.createPlaylist).not.toHaveBeenCalled()
	expect(fixture.startProcessing).not.toHaveBeenCalled()
	expect(fixture.resetButtons).not.toHaveBeenCalled()
	expect(progress.mock.calls.flat()).toEqual([
		'Processing...',
		'0%',
		'100%',
		'Saving...',
	])
})

test('Dedicated Playlists receives headless sort options without running a direct sort', async () => {
	const fixture = setup()
	fixture.dedicated.mockResolvedValueOnce(undefined)
	const options = {
		sourceUri: 'spotify:artist:artist',
		isHeadless: true,
		progressCallback: vi.fn(),
		rangeConfig: { type: 'all' },
	}
	await fixture.runSort('topTracks', options)
	expect(fixture.dedicated).toHaveBeenCalledExactlyOnceWith(
		'topTracks',
		options
	)
	expect(fixture.fromPlaylist).not.toHaveBeenCalled()
	expect(fixture.rootlist.createPlaylist).not.toHaveBeenCalled()
	expect(fixture.startProcessing).not.toHaveBeenCalled()
})

test('Dedicated Playlists moves its target through the platform Rootlist client', async () => {
	const fixture = setup()
	await fixture.writes.movePlaylistToTop(sourceUri)
	expect(fixture.postPlatform).toHaveBeenCalledExactlyOnceWith(
		'sp://core-playlist/v1/rootlist',
		{
			operation: 'move',
			uris: [sourceUri],
			after: { uri: 'spotify:folder:boxsmix' },
		}
	)
	expect(fixture.post).not.toHaveBeenCalled()
})

test('quick filter playlist creation keeps the positions of separated rows sharing a URI', async () => {
	const fixture = setup()
	fixture.targets.sortCurrentPlaylist = false
	await finish(fixture.runSort('filterLiked'))
	expect(
		fixture.current('spotify:playlist:new-1').rows.map(({ uri }) => uri)
	).toEqual([trackUri('repeat'), trackUri('unavailable'), trackUri('repeat')])
})

test('preserve sort serializes moves and replaces a converted local row once', async () => {
	const local = { uid: 'local', uri: 'spotify:local:Artist:Album:Song:200' }
	const rows = [originalRows[0], local, originalRows[1], originalRows[2]]
	const fixture = setup(rows)
	let active = 0
	let maxActive = 0
	fixture.getFastMove.mockReturnValue((uri, uids) => {
		maxActive = Math.max(maxActive, ++active)
		return new Promise<void>((resolve) => {
			setTimeout(
				() => {
					const playlist = fixture.current(uri)
					playlist.rows = [
						...playlist.rows.filter(({ uid }) => uids.includes(uid)),
						...playlist.rows.filter(({ uid }) => !uids.includes(uid)),
					]
					active--
					resolve()
				},
				uids[0] === 'old' ? 30 : 10
			)
		})
	})
	const converted = { ...local, uri: trackUri('local-match') }
	await finish(
		fixture.reorder.reorderPlaylistTracks(
			sourceUri,
			rows,
			[originalRows[2], converted, originalRows[0], originalRows[1]],
			{ progress: fixture.progress, isHeadless: true, massiveThreshold: 2 }
		)
	)
	expect(maxActive).toBe(1)
	expect(fixture.api.remove).toHaveBeenCalledExactlyOnceWith(sourceUri, [local])
	expect(fixture.api.add).toHaveBeenCalledExactlyOnceWith(
		sourceUri,
		[converted.uri],
		{ before: 'start' }
	)
	expect(fixture.api.remove.mock.invocationCallOrder[0]).toBeGreaterThan(
		fixture.api.add.mock.invocationCallOrder[0]
	)
	expect(fixture.current(sourceUri).rows.map(({ uid }) => uid)).toEqual([
		'new',
		'inserted-1',
		'old',
		'middle',
	])
	expect(fixture.api.resync).toHaveBeenCalledTimes(2)
	expect(fixture.pushPath).not.toHaveBeenCalled()
})

test.each(['rejected', 'unverified'])(
	'preserve sort retains the original local row when its replacement is %s',
	async (outcome) => {
		const local = { uid: 'local', uri: 'spotify:local:Artist:Album:Song:200' }
		const existing = originalRows[0]
		const original = [local, existing]
		const fixture = setup(original)
		if (outcome === 'rejected') {
			fixture.api.add.mockRejectedValueOnce(new Error('prepend rejected'))
		} else fixture.api.add.mockResolvedValueOnce(undefined)
		const pending = fixture.reorder.reorderPlaylistTracks(
			sourceUri,
			original,
			[{ ...local, uri: existing.uri }, existing],
			{ progress: fixture.progress, massiveThreshold: 3, isHeadless: true }
		)
		const assertion = expect(pending).rejects.toThrow(
			outcome === 'rejected'
				? 'prepend rejected'
				: 'The playlist changed while sorting.'
		)
		await vi.runAllTimersAsync()
		await assertion
		expect(fixture.api.remove).not.toHaveBeenCalled()
		expect(fixture.api.add).toHaveBeenCalledOnce()
		expect(fixture.current(sourceUri).rows).toEqual(original)
	}
)

test('a concurrently reordered suffix fails verification even when its rows share a URI', async () => {
	const rows = [
		{ ...originalRows[1], playCount: 10 },
		{ ...originalRows[0], playCount: 30 },
		{ ...originalRows[2], playCount: 2 },
		{ ...originalRows[2], uid: 'last', playCount: 1 },
	]
	const fixture = setup(rows)
	fixture.api.resync.mockImplementationOnce(() => {
		const playlist = fixture.current(sourceUri)
		playlist.rows = [
			...playlist.rows.slice(0, 2),
			...playlist.rows.slice(2).toReversed(),
		]
		return Promise.resolve()
	})
	await finish(fixture.runSort('playCount'))
	expect(fixture.current(sourceUri).rows.map(({ uid }) => uid)).toEqual([
		'old',
		'middle',
		'last',
		'new',
	])
	expect(fixture.api.setAttributes).not.toHaveBeenCalled()
	expect(fixture.pushPath).not.toHaveBeenCalled()
	expect(fixture.notify).toHaveBeenCalledExactlyOnceWith(
		'The playlist changed while sorting. Check its order before sorting again.',
		true,
		8000
	)
})

test('a timed-out move restores the previous view and leaves subsequent moves unissued', async () => {
	const fixture = setup()
	const blocked = vi.fn(() => new Promise<void>(() => undefined))
	fixture.getFastMove.mockReturnValue(blocked)
	const promise = fixture.reorder.reorderPlaylistTracks(
		sourceUri,
		originalRows,
		originalRows.toReversed(),
		{ progress: fixture.progress, massiveThreshold: 1, isHeadless: false }
	)
	const assertion = expect(promise).rejects.toThrow(MOVE_TIMEOUT)
	await vi.runAllTimersAsync()
	await assertion
	expect(blocked).toHaveBeenCalledOnce()
	expect(fixture.api.move).not.toHaveBeenCalled()
	expect(fixture.api.resync).not.toHaveBeenCalled()
	expect(fixture.notice.remove).toHaveBeenCalledOnce()
	expect(fixture.pushPath.mock.calls.flat()).toEqual([
		'/collection/tracks',
		sourcePath,
	])
})

const localRow = {
	uri: 'spotify:local:Sample:Local:Song:180',
	uid: 'local',
	name: 'Song "One"',
	artistName: 'Sample Artist',
}
const missingLocal = {
	uri: 'spotify:local:Sample:Local:Missing:180',
	uid: 'missing',
	name: 'Missing',
	artistName: 'Sample Artist',
}
const catalogTrack = {
	uri: trackUri('matched'),
	id: 'matched',
	name: 'Song One',
	duration_ms: 180000,
	artists: [{ name: 'Sample Artist', uri: 'spotify:artist:sample' }],
	album: { id: 'album', name: 'Record', uri: 'spotify:album:album' },
	is_playable: false,
}

test.each(['convert_keep', 'preserve_local', 'strict_remove'])(
	'local mode %s keeps row identity and applies the unmatched policy',
	async (mode) => {
		const search = vi.fn((query: string) =>
			Promise.resolve(
				query.startsWith('track:"Song')
					? [catalogTrack]
					: [{ ...catalogTrack, name: 'Wrong title' }]
			)
		)
		const { convertLocalTracksToSpotify } = createLocalTrackActions({
			isLocal,
			search,
		})
		const progress = vi.fn()
		const { convertedTracks, unconvertedCount } =
			await convertLocalTracksToSpotify(
				[localRow, originalRows[1], missingLocal],
				progress,
				mode
			)
		expect(unconvertedCount).toBe(1)
		expect(progress.mock.calls.flat()).toEqual(['Converting...', '2/2'])
		expect(convertedTracks[0]).toBe(originalRows[1])
		expect(convertedTracks[1]).toMatchObject({
			uri: catalogTrack.uri,
			uid: 'local',
			is_playable: false,
		})
		if (mode === 'preserve_local') {
			expect(convertedTracks[1]).toHaveProperty(
				'_originalLocalUri',
				localRow.uri
			)
		} else expect(convertedTracks[1]).not.toHaveProperty('_originalLocalUri')
		if (mode === 'strict_remove') expect(convertedTracks).toHaveLength(2)
		else {
			expect(convertedTracks[2]).toMatchObject({
				uri: missingLocal.uri,
				uid: 'missing',
				_isUnmatchedLocal: true,
			})
		}
	}
)

test.each([false, true])(
	'local conversion produces a report with the correct navigation target when saving fails=%s',
	async (failed) => {
		const fixture = setup()
		let limited = false
		const search = vi.fn((query: string) => {
			if (query.startsWith('Song') && !limited) {
				limited = true
				return Promise.reject(
					Object.assign(new Error('429'), {
						status: 429,
						headers: { 'retry-after': '1' },
					})
				)
			}
			return Promise.resolve(
				query.startsWith('track:"Song') ? [catalogTrack] : []
			)
		})
		const { convertLocalPlaylistToSpotify } = createLocalTrackActions({
			isLocal,
			search,
		})
		const showReport = vi.fn()
		if (failed) {
			fixture.api.add.mockImplementationOnce((uri, tracks) => {
				fixture.current(uri).rows.push({ uri: tracks[0], uid: 'partial' })
				return Promise.reject(new Error('partial write'))
			})
		} else {
			fixture.api.getContents.mockRejectedValue(
				new Error('contents unavailable')
			)
		}
		await finish(
			convertLocalPlaylistToSpotify({
				...fixture.writes,
				getLocalFilesTracks: () =>
					Promise.resolve([
						localRow,
						{ ...localRow, uid: 'duplicate' },
						missingLocal,
						{ ...missingLocal, uid: 'empty', name: '' },
					]),
				progress: fixture.progress,
				notify: fixture.notify,
				startProcessing: fixture.startProcessing,
				resetButtons: fixture.resetButtons,
				showReport,
			})
		)
		expect(search).toHaveBeenCalledWith(
			'track:"Song \\"One\\"" artist:"Sample Artist"',
			5
		)
		expect(fixture.rootlist.createPlaylist).toHaveBeenCalledOnce()
		expect(fixture.api.add).toHaveBeenCalledExactlyOnceWith(
			'spotify:playlist:new-1',
			[catalogTrack.uri, catalogTrack.uri],
			{ after: 'end' }
		)
		expect(fixture.progress.mock.calls.flat()).toEqual([
			'Reading...',
			'0/3',
			'Creating...',
			'Saving...',
		])
		expect(fixture.resetButtons).toHaveBeenCalledOnce()
		expect(showReport).toHaveBeenCalledWith(
			expect.objectContaining({
				summary: {
					totalLocalTracks: 4,
					tracksSearched: 3,
					tracksFound: 2,
					tracksNotFound: 1,
					tracksWithMissingData: 1,
					totalRetries: 1,
					rateLimitHits: 1,
					networkErrors: 0,
				},
			}),
			{ id: 'new-1', uri: 'spotify:playlist:new-1' }
		)
		if (failed) expect(fixture.notify).toHaveBeenCalledOnce()
		else {
			expect(fixture.api.getContents).not.toHaveBeenCalled()
			expect(fixture.notify).not.toHaveBeenCalled()
		}
	}
)

test('local conversion retries a rate-limited creation and writes to the resulting playlist once', async () => {
	const fixture = setup()
	const failedAt = Date.now()
	fixture.rootlist.createPlaylist.mockRejectedValueOnce(
		Object.assign(new Error('rate limited'), {
			status: 429,
			headers: { 'retry-after': '3' },
		})
	)
	const showReport = vi.fn()
	const { convertLocalPlaylistToSpotify } = createLocalTrackActions({
		isLocal,
		search: () => Promise.resolve([catalogTrack]),
	})
	const result = convertLocalPlaylistToSpotify({
		...fixture.writes,
		getLocalFilesTracks: () => Promise.resolve([localRow]),
		progress: fixture.progress,
		notify: fixture.notify,
		startProcessing: fixture.startProcessing,
		resetButtons: fixture.resetButtons,
		showReport,
	})
	await vi.advanceTimersByTimeAsync(2999)
	expect(fixture.rootlist.createPlaylist).toHaveBeenCalledOnce()
	await finish(result)
	expect(Date.now() - failedAt).toBeGreaterThanOrEqual(3000)
	expect(fixture.rootlist.createPlaylist).toHaveBeenCalledTimes(2)
	expect(fixture.api.add).toHaveBeenCalledExactlyOnceWith(
		'spotify:playlist:new-1',
		[catalogTrack.uri],
		{ after: 'end' }
	)
	expect(showReport).toHaveBeenCalledWith(
		expect.objectContaining({
			foundTracks: [expect.objectContaining({ spotifyTrack: catalogTrack })],
		}),
		{ id: 'new-1', uri: 'spotify:playlist:new-1' }
	)
})

test.each([false, true])(
	'checks the rootlist before stopping after an ambiguous creation (committed=%s)',
	async (committed) => {
		const fixture = setup()
		const name = 'Local Files (Spotify Version)'
		fixture.current(sourceUri).name = name
		const create = fixture.rootlist.createPlaylist.getMockImplementation()
		if (!create) throw new Error('Expected playlist creation mock.')
		fixture.rootlist.createPlaylist.mockImplementationOnce(async (...args) => {
			if (committed) await create(...args)
			throw new Error('creation response lost')
		})
		const showReport = vi.fn()
		const { convertLocalPlaylistToSpotify } = createLocalTrackActions({
			isLocal,
			search: () => Promise.resolve([catalogTrack]),
		})
		await finish(
			convertLocalPlaylistToSpotify({
				...fixture.writes,
				getLocalFilesTracks: () => Promise.resolve([localRow]),
				progress: fixture.progress,
				notify: fixture.notify,
				startProcessing: fixture.startProcessing,
				resetButtons: fixture.resetButtons,
				showReport,
			})
		)
		expect(fixture.rootlist.getContents).toHaveBeenCalledTimes(3)
		expect(fixture.rootlist.createPlaylist).toHaveBeenCalledOnce()
		expect(fixture.api.add).not.toHaveBeenCalled()
		expect(fixture.notify).toHaveBeenCalledExactlyOnceWith(
			committed
				? `A new playlist named “${name}” appeared in Your Library. Check it before trying again.`
				: 'Could not confirm playlist creation. Check Your Library before trying again.',
			true
		)
		expect(showReport).toHaveBeenCalledWith(expect.any(Object), null)
	}
)

type Queue = NonNullable<QueuePlayerAPI['_queue']>
type SetQueue = NonNullable<Queue['_client']>['setQueue']

function setupQueue(currentUri: string) {
	const next = vi.fn()
	const notify = vi.fn<Notify>(() => ({ remove: vi.fn() }))
	const state: Queue['_queue'] = { queueRevision: 'revision' }
	const setQueue = vi.fn<SetQueue>((request) => {
		state.nextTracks = request.nextTracks
		return Promise.resolve()
	})
	const updateContext = vi.fn(() => Promise.resolve())
	const api = {
		_state: { item: { uri: currentUri }, sessionId: 'session' },
		_queue: { _client: { setQueue }, _queue: state },
		updateContext,
	}
	const queue = createPlaylistQueue({
		getPlayerAPI: () => api,
		player: { next },
		getEnergyWaveShuffle: () => false,
		notify,
	})
	return { queue, setQueue, updateContext, next, notify }
}

test('Shuffle & Play caps the audio queue, rotates the current URI, and preserves unplayable rows', async () => {
	const fixture = setup([...originalRows, { ...localRow }])
	const player = setupQueue(trackUri('repeat'))
	const readStats = vi.fn(() => Promise.resolve({ repeat: { energy: 0.5 } }))
	const run = createShuffleAndPlay({
		sources: fixture.deps.sources,
		getArtistTracks: () => Promise.resolve([]),
		metadata: { ...fixture.deps.metadata, getBatchTrackStats: readStats },
		sorting: fixture.deps.sorting,
		getSettings: () => ({
			useEnergyWaveShuffle: true,
			energyWaveShuffleLimit: '3',
		}),
		setQueueFromTracks: player.queue,
		progress: fixture.progress,
	})
	await finish(run(sourceUri))
	expect(readStats).toHaveBeenCalledWith(
		['repeat', 'unavailable', 'repeat'],
		expect.any(Function)
	)
	expect(fixture.progress.mock.calls.flat()).toEqual([
		'Audio...',
		'Vibe...',
		'Queue...',
	])
	expect(player.updateContext).toHaveBeenCalledExactlyOnceWith('session', {
		uri: sourceUri,
		url: `context://${sourceUri}`,
	})
	const request = player.setQueue.mock.calls[0][0]
	expect(
		request.nextTracks.map(({ contextTrack }) => contextTrack.uri)
	).toEqual([
		trackUri('unavailable'),
		trackUri('repeat'),
		trackUri('repeat'),
		'spotify:delimiter',
	])
	expect(request.queueRevision).toBe('revision')
	expect(player.next).toHaveBeenCalledOnce()
})

test('artist shuffle prefers a core release when an appearance has the same recording', async () => {
	const uri = 'spotify:artist:artist'
	const progress = vi.fn()
	const album = (id: string, type: string) => ({
		uri: `spotify:album:${id}`,
		name: id,
		type,
	})
	const getAlbumTracks = vi.fn((id: string) =>
		Promise.resolve([
			{
				uri: trackUri(id),
				name: 'Song',
				albumName: id,
				artistUris: [uri],
				durationMilis: 180000,
			},
		])
	)
	const result = await finish(
		getShuffleArtistTracks(
			uri,
			{
				getCatalogArtistName: () => Promise.resolve('Sample Artist'),
				getReleases: () =>
					Promise.resolve({
						totalCount: 1,
						items: [{ releases: { items: [album('studio', 'album')] } }],
					}),
				getAppearances: () =>
					Promise.resolve({
						totalCount: 1,
						items: [{ releases: { items: [album('guest', 'compilation')] } }],
					}),
				searchTracks: () => Promise.resolve([]),
				getAlbumTracks,
			},
			progress
		)
	)
	expect(result.map((track) => track.uri)).toEqual([trackUri('studio')])
	expect(getAlbumTracks).toHaveBeenCalledTimes(2)
	expect(progress.mock.calls.flat()).toEqual(['Rel. 1', 'Rel. 2'])
})

test('queue failures never advance playback and sorted queues exclude the active URI', async () => {
	const fixture = setupQueue(trackUri('repeat'))
	fixture.setQueue.mockRejectedValueOnce(new Error('queue rejected'))
	await expect(fixture.queue(originalRows)).rejects.toThrow('queue rejected')
	expect(
		fixture.setQueue.mock.calls[0][0].nextTracks.map(
			({ contextTrack }) => contextTrack.uri
		)
	).toEqual([trackUri('unavailable'), 'spotify:delimiter'])
	expect(fixture.updateContext).not.toHaveBeenCalled()
	expect(fixture.next).not.toHaveBeenCalled()
	expect(fixture.notify).toHaveBeenCalledExactlyOnceWith(
		'Failed to set the playback queue.',
		true
	)
})
