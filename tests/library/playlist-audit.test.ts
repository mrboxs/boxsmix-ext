import { beforeEach, expect, test, vi } from 'vite-plus/test'
import {
	executeAuditCleanCopy,
	executeAuditTrackRemoval,
} from '../../src/library/playlist-audit/actions.ts'
import {
	findUnavailableRows,
	selectUnavailableRows,
} from '../../src/library/playlist-audit/availability.ts'
import { auditCurrentView } from '../../src/library/playlist-audit/controller.ts'
import type {
	AuditActionDependencies,
	AuditDuplicateDependencies,
	PlaylistAuditDependencies,
} from '../../src/library/playlist-audit/dependencies.ts'
import { showDuplicateAuditModal } from '../../src/library/playlist-audit/duplicate-modal.ts'
import { findDuplicates } from '../../src/library/playlist-audit/duplicates.ts'
import type {
	AuditSource,
	AuditTrack,
} from '../../src/library/playlist-audit/types.ts'
import { showUnavailableTracksModal } from '../../src/library/playlist-audit/unavailable-modal.ts'

vi.mock('../../src/library/playlist-audit/duplicate-modal.ts', () => ({
	showDuplicateAuditModal: vi.fn(),
}))
vi.mock('../../src/library/playlist-audit/unavailable-modal.ts', () => ({
	showUnavailableTracksModal: vi.fn(),
}))

beforeEach(() => vi.clearAllMocks())

const playlistUri = 'spotify:playlist:source'
const localUri = 'spotify:local:Artist:Album:Song:180'
const sharedUri = 'spotify:track:shared'
const editable: AuditSource = {
	currentUri: playlistUri,
	sourceName: 'Source',
	kind: 'playlist',
	canEditPlaylist: true,
}
const isLocal = (uri: string) => uri.startsWith('spotify:local:')

function mockSpotify(initial: Array<AuditTrack> = []) {
	let sourceRows = [...initial]
	const created = { id: 'new', uri: 'spotify:playlist:new' }
	const spotify = {
		PlaylistAPI: {
			remove: vi.fn((_: string, rows: Array<{ uri: string; uid: string }>) => {
				sourceRows = sourceRows.filter(
					(track) =>
						!rows.some(({ uid, uri }) => track.uid === uid && track.uri === uri)
				)
				return Promise.resolve()
			}),
			add: vi
				.fn<(id: string, uris: Array<string>) => Promise<void>>()
				.mockResolvedValue(undefined),
			resync: vi
				.fn<(uri: string) => Promise<void>>()
				.mockResolvedValue(undefined),
		},
		RootlistAPI: {
			createPlaylist: vi
				.fn<AuditActionDependencies['playlists']['createPlaylist']>()
				.mockResolvedValue(created),
			add: vi.fn<(uri: string) => Promise<void>>().mockResolvedValue(undefined),
		},
		LibraryAPI: {
			remove: vi
				.fn<AuditActionDependencies['playlists']['unlikeTracksFromLibrary']>()
				.mockResolvedValue(undefined),
		},
	}
	const preferences = new Map([
		['boxsmix-backup-unavailable-on-remove', 'true'],
		['boxsmix-backup-duplicates-on-remove', 'false'],
	])
	const confirm = vi.fn<AuditActionDependencies['ui']['confirm']>()
	const services = {
		storage: {
			getItem: (key: string) => preferences.get(key) ?? null,
			setItem: (key: string, value: string) => {
				preferences.set(key, value)
			},
		},
		ui: {
			confirm,
			showNotification: vi.fn(),
			startProcessing: vi.fn(),
			resetButtons: vi.fn(),
			setProgress: vi.fn(),
		},
		playlists: {
			createPlaylist: spotify.RootlistAPI.createPlaylist,
			addPlaylistToLibrary: spotify.RootlistAPI.add,
			addTracksToPlaylist: spotify.PlaylistAPI.add,
			removeTracksFromPlaylist: spotify.PlaylistAPI.remove,
			resyncPlaylist: spotify.PlaylistAPI.resync,
			unlikeTracksFromLibrary: spotify.LibraryAPI.remove,
			navigateToPlaylist: vi.fn().mockResolvedValue(undefined),
		},
	} satisfies AuditActionDependencies
	return { services, spotify, preferences, getRows: () => sourceRows }
}

test('availability detects nested flags and a clean copy excludes only selected occurrences', async () => {
	const first = { uri: sharedUri, uid: 'first', isPlayable: false }
	const second = { uri: sharedUri, track: { playability: { playable: false } } }
	const third = { uri: sharedUri, track: { is_playable: false } }
	const playable = { uri: sharedUri, isPlayable: true }
	const local = { uri: localUri, is_playable: false }
	const other = { uri: 'spotify:track:other' }
	const allTracks = [first, other, second, playable, third, local]
	const rows = findUnavailableRows(allTracks, isLocal)
	expect(rows.map(({ sourceIndex }) => sourceIndex)).toEqual([0, 2, 4])
	const { chosen, remaining } = selectUnavailableRows(
		allTracks,
		rows,
		new Set([1, 0])
	)
	expect(chosen).toEqual([second, first])
	expect(remaining).toEqual([other, playable, third, local])

	const { services, spotify, getRows } = mockSpotify(allTracks)
	await executeAuditCleanCopy(
		remaining,
		{ ...editable, canEditPlaylist: false },
		'unavailable',
		() => true,
		services
	)
	expect(spotify.RootlistAPI.createPlaylist).toHaveBeenCalledWith(
		'Source (Clean)',
		'Clean copy of Source without regionally unavailable tracks. Created by BoxsMix.'
	)
	expect(spotify.PlaylistAPI.add).toHaveBeenCalledWith('new', [
		other.uri,
		sharedUri,
		sharedUri,
		localUri,
	])
	expect(spotify.RootlistAPI.add).toHaveBeenCalledWith('spotify:playlist:new')
	expect(spotify.PlaylistAPI.remove).not.toHaveBeenCalled()
	expect(getRows()).toEqual(allTracks)
})

test('cancels without writes and backs up before removing the selected playlist UID', async () => {
	const kept = { uri: sharedUri, uid: 'keep' }
	const removed = { uri: sharedUri, uid: 'remove' }
	const { services, spotify, preferences, getRows } = mockSpotify([
		kept,
		removed,
	])
	services.ui.confirm.mockResolvedValueOnce({
		action: 'cancel',
		checked: false,
	})
	const close = vi.fn(() => true)
	await executeAuditTrackRemoval(
		[removed],
		editable,
		'unavailable',
		close,
		services
	)
	expect(services.ui.confirm).toHaveBeenLastCalledWith(
		expect.objectContaining({ checkboxChecked: true })
	)
	expect(close).not.toHaveBeenCalled()
	expect(preferences.get('boxsmix-backup-unavailable-on-remove')).toBe('true')
	expect(getRows()).toEqual([kept, removed])

	services.ui.confirm.mockResolvedValueOnce({
		action: 'confirm',
		checked: true,
	})
	await executeAuditTrackRemoval(
		[removed],
		editable,
		'duplicates',
		close,
		services
	)
	expect(services.ui.confirm).toHaveBeenLastCalledWith(
		expect.objectContaining({ checkboxChecked: false })
	)
	expect(spotify.RootlistAPI.createPlaylist).toHaveBeenCalledWith(
		'Source (Duplicates Backup)',
		expect.any(String)
	)
	expect(spotify.PlaylistAPI.add).toHaveBeenCalledWith('new', [sharedUri])
	expect(spotify.PlaylistAPI.remove).toHaveBeenCalledExactlyOnceWith(
		playlistUri,
		[{ uri: sharedUri, uid: 'remove' }]
	)
	expect(spotify.RootlistAPI.add.mock.invocationCallOrder[0]).toBeLessThan(
		spotify.PlaylistAPI.remove.mock.invocationCallOrder[0]
	)
	expect(spotify.PlaylistAPI.resync).toHaveBeenCalledWith(playlistUri)
	expect(preferences.get('boxsmix-backup-duplicates-on-remove')).toBe('true')
	expect(getRows()).toEqual([kept])
})

test('routes Liked Songs to the library and keeps read-only or closed sources from deleting', async () => {
	const { services, spotify, preferences } = mockSpotify()
	const tracks = [{ uri: sharedUri }, { uri: localUri }]
	const likedSongs: AuditSource = {
		currentUri: 'spotify:collection:tracks',
		sourceName: 'Liked Songs',
		kind: 'liked-songs',
		canEditPlaylist: false,
	}
	services.ui.confirm.mockResolvedValue({ action: 'confirm', checked: false })
	await executeAuditTrackRemoval(
		tracks,
		{ ...editable, canEditPlaylist: false },
		'unavailable',
		() => true,
		services
	)
	expect(services.ui.confirm).not.toHaveBeenCalled()
	await executeAuditTrackRemoval(
		tracks,
		likedSongs,
		'unavailable',
		() => false,
		services
	)
	expect(spotify.LibraryAPI.remove).not.toHaveBeenCalled()
	await executeAuditTrackRemoval(
		tracks,
		likedSongs,
		'unavailable',
		() => true,
		services
	)
	expect(services.ui.confirm).toHaveBeenLastCalledWith(
		expect.objectContaining({
			title: 'Unlike Unavailable Tracks?',
			checkboxChecked: true,
		})
	)
	expect(spotify.LibraryAPI.remove).toHaveBeenCalledExactlyOnceWith(
		[sharedUri],
		services.ui.setProgress
	)
	expect(spotify.PlaylistAPI.remove).not.toHaveBeenCalled()
	expect(preferences.get('boxsmix-backup-unavailable-on-remove')).toBe('false')
})

function mockDuplicateMetadata() {
	return {
		enrichTracksWithPlayCounts: vi.fn<
			AuditDuplicateDependencies['enrichTracksWithPlayCounts']
		>((tracks, progress) => {
			progress(100)
			return Promise.resolve(tracks.map((track) => ({ ...track })))
		}),
		refreshTrackAlbumInfo: vi.fn<
			AuditDuplicateDependencies['refreshTrackAlbumInfo']
		>((tracks) => Promise.resolve(tracks)),
		fetchPopularity: vi.fn<AuditDuplicateDependencies['fetchPopularity']>(
			(tracks) => Promise.resolve(tracks)
		),
		deduplicate: vi.fn<AuditDuplicateDependencies['deduplicate']>(
			([keeper, duplicate, ...others]) =>
				Promise.resolve({
					unique: [keeper, ...others],
					removed: [{ ...duplicate, _keptTrack: keeper }],
				})
		),
		getCachedTrackMetadata: vi
			.fn<AuditDuplicateDependencies['getCachedTrackMetadata']>()
			.mockResolvedValue(new Map()),
		getCleanTitle: (title: string) => title.toLowerCase(),
		compareKeepers: () => 0,
	} satisfies AuditDuplicateDependencies
}

test('retains exact and possible duplicate families and row identities across metadata enrichment', async () => {
	const track: AuditTrack = {
		uri: sharedUri,
		name: 'Anchor',
		artistName: 'Artist',
		uid: 'first',
		durationMs: 180000,
	}
	const exact = { ...track, uid: 'second' }
	const possible = {
		...track,
		uri: 'spotify:track:live',
		name: 'Anchor - Live',
		uid: null,
		durationMs: 184000,
	}
	const unrelated = {
		uri: 'spotify:track:other',
		name: 'Something Else',
		artistName: 'Other',
	}
	const metadata = mockDuplicateMetadata()
	metadata.getCachedTrackMetadata.mockResolvedValue(
		new Map([['shared', { external_ids: { isrc: 'EXAMPLE' } }]])
	)
	const { allTracks, families } = await findDuplicates(
		[track, exact, possible, unrelated],
		'artist',
		metadata,
		vi.fn()
	)
	expect(metadata.fetchPopularity.mock.calls[0][2]).toEqual(new Set(['other']))
	expect(metadata.deduplicate.mock.calls[0][1]).toBe(true)
	expect(allTracks.map(({ _instanceId }) => _instanceId)).toEqual([
		'first',
		'second',
		'inst_2_spotify:track:live',
		'inst_3_spotify:track:other',
	])
	expect(allTracks[0].isrc).toBe('EXAMPLE')
	expect(families).toMatchObject([
		{
			familyId: 'first',
			keeper: { _instanceId: 'first' },
			confidentDuplicates: [{ _instanceId: 'second' }],
			possibleDuplicates: [
				{
					_instanceId: 'inst_2_spotify:track:live',
					_possibleScore: 45,
					_possibleReason: 'Live',
				},
			],
		},
	])
	expect(track).not.toHaveProperty('_instanceId')
})

test('skips catalog enrichment for Local Files while distinguishing repeated rows without UIDs', async () => {
	const local = { uri: localUri, name: 'Song' }
	const metadata = mockDuplicateMetadata()
	const { allTracks, families } = await findDuplicates(
		[local, local],
		'local-files',
		metadata,
		vi.fn()
	)
	expect(metadata.enrichTracksWithPlayCounts).not.toHaveBeenCalled()
	expect(metadata.refreshTrackAlbumInfo).not.toHaveBeenCalled()
	expect(metadata.fetchPopularity).not.toHaveBeenCalled()
	expect(metadata.getCachedTrackMetadata).toHaveBeenCalledWith([])
	expect(allTracks[0]._instanceId).not.toBe(allTracks[1]._instanceId)
	expect(families[0].confidentDuplicates[0]._instanceId).toBe(
		allTracks[1]._instanceId
	)
})

function mockController(currentUri: string) {
	const { services } = mockSpotify()
	const unavailable = [
		{ uri: sharedUri, name: 'Track', uid: 'original', isPlayable: false },
	]
	return {
		...services,
		uri: {
			isLocal,
			isPlaylistV1OrV2: (uri: string) => uri.startsWith('spotify:playlist:'),
			isArtist: (uri: string) => uri.startsWith('spotify:artist:'),
			isAlbum: (uri: string) => uri.startsWith('spotify:album:'),
		},
		source: {
			getCurrentUri: () => currentUri,
			isLikedSongsPage: (uri: string) => uri === 'spotify:collection:tracks',
			isLocalFilesPage: (uri: string) =>
				uri === 'spotify:collection:local-files',
			getPlaylistTracks: vi.fn().mockResolvedValue(unavailable),
			getArtistTracks: vi.fn().mockResolvedValue(unavailable),
			getAlbumTracks: vi.fn().mockResolvedValue(unavailable),
			getLikedSongs: vi.fn().mockResolvedValue(unavailable),
			getLocalFiles: vi
				.fn()
				.mockResolvedValue([
					unavailable[0],
					{ ...unavailable[0], uid: 'duplicate' },
				]),
			getUser: vi.fn().mockResolvedValue({ id: 'listener' }),
			getPlaylistMetadata:
				vi.fn<PlaylistAuditDependencies['source']['getPlaylistMetadata']>(),
			getSourceName: vi.fn().mockResolvedValue('Source'),
		},
		duplicates: mockDuplicateMetadata(),
		trackDisplay: {
			formatDuration: String,
			fallbackCover: '',
			getCachedSpotifyImage: () => null,
		},
		ui: {
			...services.ui,
			escapeHtml: String,
			createTrackRowMenu: vi.fn(),
			createTrackImageObserver: vi.fn(),
			exportJsonFile: vi.fn(),
		},
		isTrackItemPlayable: () => true,
		likes: {
			isDirectlyLiked: () => false,
			isIsrcLiked: () => false,
			setTrackLiked: vi.fn(),
		},
		playback: {
			getCurrentTrackUri: () => null,
			isPlaying: () => false,
			play: vi.fn(),
			pause: vi.fn(),
			subscribe: vi.fn(),
			createMiniPlayer: vi.fn(),
		},
	} satisfies PlaylistAuditDependencies
}

test.each([
	[{ owner: { uri: 'spotify:user:listener' } }, true],
	[{ owner: { username: 'someone-else' }, canEdit: true }, true],
	[{ canEdit: false, canModify: true }, true],
	[{ owner: { username: 'someone-else' } }, false],
] as const)(
	'opens availability with the source edit permission %j',
	async (metadata, canEditPlaylist) => {
		const services = mockController(playlistUri)
		services.source.getPlaylistMetadata.mockResolvedValue(metadata)
		await auditCurrentView('unavailable', services)
		expect(services.source.getPlaylistTracks).toHaveBeenCalledWith('source')
		expect(showUnavailableTracksModal).toHaveBeenCalledWith(
			expect.objectContaining({ context: { ...editable, canEditPlaylist } }),
			services
		)
	}
)

test.each([
	['spotify:collection:tracks', 'liked-songs', 'getLikedSongs'],
	['spotify:artist:artist', 'artist', 'getArtistTracks'],
	['spotify:album:album', 'album', 'getAlbumTracks'],
] as const)(
	'loads %s through the corresponding source service',
	async (uri, kind, loader) => {
		const services = mockController(uri)
		await auditCurrentView('unavailable', services)
		expect(services.source[loader]).toHaveBeenCalledOnce()
		expect(services.source.getPlaylistMetadata).not.toHaveBeenCalled()
		expect(showUnavailableTracksModal).toHaveBeenCalledWith(
			expect.objectContaining({
				context: {
					currentUri: uri,
					kind,
					sourceName: 'Source',
					canEditPlaylist: false,
				},
			}),
			services
		)
	}
)

test('rejects availability for Local Files and still opens duplicate audit', async () => {
	const services = mockController('spotify:collection:local-files')
	await auditCurrentView('unavailable', services)
	expect(services.ui.showNotification).toHaveBeenCalledWith(
		'Regional availability only applies to Spotify catalogue tracks.',
		'warning'
	)
	expect(services.source.getLocalFiles).not.toHaveBeenCalled()
	await auditCurrentView('duplicates', services)
	expect(services.source.getLocalFiles).toHaveBeenCalledOnce()
	expect(showDuplicateAuditModal).toHaveBeenCalledWith(
		expect.objectContaining({
			context: {
				currentUri: 'spotify:collection:local-files',
				sourceName: 'Source',
				kind: 'local-files',
				canEditPlaylist: false,
			},
		}),
		services
	)
})
