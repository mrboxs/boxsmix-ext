import { afterEach, expect, test, vi } from 'vite-plus/test'
import {
	applyFilterAction,
	canModifyFilterSource,
} from '../../src/library/custom-filter/actions.ts'
import type { FilterPlaylists } from '../../src/library/custom-filter/actions.ts'
import {
	createDefaultColumnLayout,
	loadColumnLayout,
} from '../../src/library/custom-filter/columns.ts'
import {
	loadKeywords,
	saveKeywords,
} from '../../src/library/custom-filter/settings.ts'
import {
	markExcludedFilterRows,
	prepareFilterTracks,
} from '../../src/library/custom-filter/tracks.ts'

type TrackPreparation = Parameters<typeof prepareFilterTracks>[1]

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

function memoryStorage(saved: Record<string, string>) {
	const values = new Map(Object.entries(saved))
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => values.set(key, value),
	}
}

test('Custom Filter reads existing keyword arrays and writes them under the saved keys', () => {
	const storage = memoryStorage({
		'boxsmix-title-album-keywords': '["Live","Remix","Live"]',
		'boxsmix-artist-keywords': '["Artist"]',
	})
	const { titleAlbumKeywords, artistKeywords } = loadKeywords(storage)
	expect([...titleAlbumKeywords]).toEqual(['Live', 'Remix'])
	expect([...artistKeywords]).toEqual(['Artist'])

	titleAlbumKeywords.delete('Live')
	artistKeywords.add('Second Artist')
	saveKeywords(storage, titleAlbumKeywords, artistKeywords)
	expect(storage.getItem('boxsmix-title-album-keywords')).toBe('["Remix"]')
	expect(storage.getItem('boxsmix-artist-keywords')).toBe(
		'["Artist","Second Artist"]'
	)
})

test('malformed saved keywords leave the other field intact', () => {
	const { titleAlbumKeywords, artistKeywords } = loadKeywords(
		memoryStorage({
			'boxsmix-title-album-keywords': '{',
			'boxsmix-artist-keywords': '["Artist",17,null,"Artist"]',
		})
	)
	expect([...titleAlbumKeywords]).toEqual([])
	expect([...artistKeywords]).toEqual(['Artist'])
})

test('deduplication hides only the discarded row when both rows share a track URI', () => {
	const uri = 'spotify:track:same'
	const discarded = { uri, uid: 'row-1', isRemovedByStatus: false }
	const retained = { uri, uid: 'row-2', isRemovedByStatus: false }

	markExcludedFilterRows([discarded, retained], new Set([retained]))

	expect(discarded.isRemovedByStatus).toBe(true)
	expect(retained.isRemovedByStatus).toBe(false)
})

test('an older column layout keeps its order and visibility and gains new columns before Filter', () => {
	const defaultLayout = createDefaultColumnLayout()
	const index = { ...defaultLayout[0] }
	const artistAndTitle = { ...defaultLayout[1] }
	const plays = {
		id: 'playCount',
		label: 'Plays',
		locked: false,
		visible: false,
	}
	const actions = {
		id: 'actions',
		label: 'Filter',
		locked: true,
		visible: true,
	}
	const storage = memoryStorage({
		'boxsmix-column-layout': JSON.stringify([
			index,
			artistAndTitle,
			plays,
			{ id: 'retiredColumn', label: 'Retired', locked: false, visible: true },
			null,
			actions,
		]),
	})
	const layout = loadColumnLayout(storage)
	expect(layout).toHaveLength(defaultLayout.length)
	expect(layout.slice(0, 3)).toEqual([index, artistAndTitle, plays])
	expect(layout.at(-1)).toEqual(actions)
	expect(layout.map(({ id }) => id)).toContain('features.key')
	expect(layout.map(({ id }) => id)).not.toContain('retiredColumn')
	expect(
		createDefaultColumnLayout().find(({ id }) => id === 'playCount')?.visible
	).toBe(true)
})

test('malformed saved column layout restores the defaults', () => {
	const storage = memoryStorage({ 'boxsmix-column-layout': '{' })
	expect(loadColumnLayout(storage)).toEqual(createDefaultColumnLayout())
})

test('metadata preparation merges by URI, preserves playlist row IDs, and skips local audio lookups', async () => {
	const trackUri = 'spotify:track:first'
	const tracks = [
		{
			uri: trackUri,
			uid: 'row-1',
			name: 'Original',
			albumName: 'Original Album',
			explicit: true,
		},
		{
			uri: 'spotify:local:artist:album:title:100',
			uid: 'row-2',
			name: 'Local',
			durationMilis: 100000,
		},
		{ uri: trackUri, uid: 'row-3', name: 'Duplicate row' },
	]
	let finishCore: () => void = () => {
		throw new Error('Core metadata request did not start')
	}
	const core = new Promise<void>((resolve) => {
		finishCore = resolve
	})
	const fetchCoreMetadata = vi.fn(() => core)
	const refreshTrackAlbumInfo = vi
		.fn<TrackPreparation['refreshTrackAlbumInfo']>()
		.mockResolvedValue([
			{
				uri: trackUri,
				_hasAccurateType: true,
				albumType: 'ep',
				album_type: 'ep',
				track: { external_ids: { isrc: 'TESTISRC' } },
			},
		])
	const enrichTracksWithPlayCounts = vi
		.fn<TrackPreparation['enrichTracksWithPlayCounts']>()
		.mockResolvedValue([
			{ uri: trackUri, songTitle: 'Track Title', playCount: 0, playcount: 0 },
		])
	const fetchPopularity = vi
		.fn<TrackPreparation['fetchPopularity']>()
		.mockResolvedValue([
			{
				uri: trackUri,
				popularity: 0,
				albumName: 'Refreshed Album',
				explicit: false,
			},
		])
	const fetchReleaseDates = vi
		.fn<TrackPreparation['fetchReleaseDates']>()
		.mockResolvedValue([
			{ uri: trackUri, releaseDate: '2024-08', discNumber: 2, trackNumber: 3 },
		])
	const getBatchTrackStats = vi
		.fn<TrackPreparation['getBatchTrackStats']>()
		.mockResolvedValue({
			first: { energy: 72, tempo: 106 },
		})
	const pending = prepareFilterTracks(tracks, {
		isArtistPage: false,
		isLocalTrack: (uri) => uri.startsWith('spotify:local:'),
		setProgress: vi.fn(),
		fetchCoreMetadata,
		refreshTrackAlbumInfo,
		enrichTracksWithPlayCounts,
		fetchPopularity,
		fetchReleaseDates,
		getBatchTrackStats,
	})

	expect(fetchCoreMetadata).toHaveBeenCalledWith(
		[trackUri, trackUri],
		expect.any(Function)
	)
	expect(getBatchTrackStats).toHaveBeenCalledWith(
		['first', 'first'],
		expect.any(Function)
	)
	expect(enrichTracksWithPlayCounts).toHaveBeenCalledOnce()
	expect(refreshTrackAlbumInfo).not.toHaveBeenCalled()
	expect(fetchPopularity).not.toHaveBeenCalled()
	expect(fetchReleaseDates).not.toHaveBeenCalled()
	finishCore()

	const enriched = await pending
	expect(enriched.map(({ uid }) => uid)).toEqual(['row-1', 'row-2', 'row-3'])
	expect(enriched[0]).toMatchObject({
		songTitle: 'Track Title',
		albumName: 'Refreshed Album',
		albumType: 'ep',
		releaseDate: '2024-08',
		playCount: 0,
		popularity: 0,
		explicit: false,
		discNumber: 2,
		trackNumber: 3,
		track: { external_ids: { isrc: 'TESTISRC' } },
		features: { energy: 72, tempo: 106 },
	})
	expect(enriched[1]).toMatchObject({
		songTitle: 'Local',
		durationMs: 100000,
		trackId: null,
		playCount: 'N/A',
		popularity: null,
		releaseDate: null,
		features: {},
	})
	expect(enriched[2]).toMatchObject({ songTitle: 'Track Title', uid: 'row-3' })
})

test('artist tracks retain their album type when the core metadata request fails', async () => {
	const tracks = [
		{
			uri: 'spotify:track:first',
			albumType: 'single',
			artists: [{ name: 'Artist' }],
		},
	]
	const refreshTrackAlbumInfo = vi
		.fn<TrackPreparation['refreshTrackAlbumInfo']>()
		.mockResolvedValue([])
	const fetchPopularity = vi
		.fn<TrackPreparation['fetchPopularity']>()
		.mockResolvedValue([{ uri: tracks[0].uri, popularity: 18 }])
	const prepared = await prepareFilterTracks(tracks, {
		isArtistPage: true,
		isLocalTrack: () => false,
		setProgress: vi.fn(),
		fetchCoreMetadata: vi.fn().mockRejectedValue(new Error('Unavailable')),
		refreshTrackAlbumInfo,
		enrichTracksWithPlayCounts: () => Promise.resolve([]),
		fetchPopularity,
		fetchReleaseDates: () => Promise.resolve([]),
		getBatchTrackStats: () => Promise.resolve({}),
	})
	expect(refreshTrackAlbumInfo).not.toHaveBeenCalled()
	expect(fetchPopularity).toHaveBeenCalledOnce()
	expect(prepared[0]).toMatchObject({
		albumType: 'single',
		artistName: 'Artist',
		allArtists: 'Artist',
		popularity: 18,
	})
})

const sourceUri = 'spotify:playlist:source'
const orderedTracks = [
	{ uri: 'spotify:track:two', uid: 'uid-two' },
	{ uri: 'spotify:track:one', uid: 'uid-one' },
]

function actionDependencies() {
	const source = { sourceName: 'Source', artistName: 'Artist' }
	const playlist = { id: 'new', uri: 'spotify:playlist:new' }
	const playlists = {
		fetchSourceNameAndArtist: vi
			.fn<FilterPlaylists['fetchSourceNameAndArtist']>()
			.mockResolvedValue(source),
		fetchCleanSourceNameAndArtist: vi
			.fn<FilterPlaylists['fetchCleanSourceNameAndArtist']>()
			.mockResolvedValue(source),
		getMetadata: vi.fn<FilterPlaylists['getMetadata']>().mockResolvedValue({
			owner: { username: 'listener' },
		}),
		getCurrentUsername: vi
			.fn<FilterPlaylists['getCurrentUsername']>()
			.mockResolvedValue('listener'),
		getModifySettings: vi.fn(() => ({
			changeTitleOnModify: false,
			changeDescriptionOnModify: false,
			overwriteCustomDescription: false,
		})),
		getSortName: vi.fn(() => 'Play Count'),
		setQueueFromTracks: vi
			.fn<FilterPlaylists['setQueueFromTracks']>()
			.mockResolvedValue(undefined),
		setAttributes: vi
			.fn<FilterPlaylists['setAttributes']>()
			.mockResolvedValue(undefined),
		replacePlaylistTracks: vi
			.fn<FilterPlaylists['replacePlaylistTracks']>()
			.mockResolvedValue(undefined),
		refreshCurrentPlaylist: vi
			.fn<FilterPlaylists['refreshCurrentPlaylist']>()
			.mockResolvedValue(undefined),
		createPlaylist: vi
			.fn<FilterPlaylists['createPlaylist']>()
			.mockResolvedValue(playlist),
		addTracksToPlaylist: vi
			.fn<FilterPlaylists['addTracksToPlaylist']>()
			.mockResolvedValue(undefined),
		addPlaylistToLibrary: vi
			.fn<FilterPlaylists['addPlaylistToLibrary']>()
			.mockResolvedValue(undefined),
		navigateToPlaylist: vi
			.fn<FilterPlaylists['navigateToPlaylist']>()
			.mockResolvedValue(undefined),
	}
	return {
		playlists,
		uri: {
			isArtist: (uri: string) => uri.startsWith('spotify:artist:'),
			isAlbum: (uri: string) => uri.startsWith('spotify:album:'),
		},
		isEnergyWaveShuffleEnabled: () => true,
		setProgress: vi.fn(),
		showNotification: vi.fn(),
	}
}

test('queue receives sorted track objects along with the shuffle context', async () => {
	const dependencies = actionDependencies()
	await applyFilterAction(
		'queue',
		orderedTracks,
		sourceUri,
		'shuffle',
		dependencies
	)
	expect(dependencies.playlists.setQueueFromTracks).toHaveBeenCalledWith(
		orderedTracks,
		sourceUri,
		'shuffle'
	)
	expect(dependencies.playlists.createPlaylist).not.toHaveBeenCalled()
	expect(dependencies.playlists.replacePlaylistTracks).not.toHaveBeenCalled()
})

test('Modify Current is offered only when ownership can be established', async () => {
	const { playlists } = actionDependencies()
	await expect(canModifyFilterSource(sourceUri, playlists)).resolves.toBe(true)
	playlists.getMetadata.mockResolvedValueOnce({
		owner: { uri: 'spotify:user:listener' },
	})
	await expect(canModifyFilterSource(sourceUri, playlists)).resolves.toBe(true)
	playlists.getMetadata.mockResolvedValueOnce({ owner: { username: 'other' } })
	await expect(canModifyFilterSource(sourceUri, playlists)).resolves.toBe(false)
	playlists.getMetadata.mockRejectedValueOnce(new Error('Metadata unavailable'))
	await expect(canModifyFilterSource(sourceUri, playlists)).resolves.toBe(false)
})

test('modify preserves a custom description and still updates tracks if renaming fails', async () => {
	const dependencies = actionDependencies()
	const { playlists } = dependencies
	playlists.getModifySettings.mockReturnValue({
		changeTitleOnModify: true,
		changeDescriptionOnModify: true,
		overwriteCustomDescription: false,
	})
	playlists.getMetadata.mockResolvedValue({ description: 'A &amp; B' })
	playlists.setAttributes.mockRejectedValueOnce(new Error('Rename failed'))
	vi.stubGlobal('document', {
		createElement: () => ({ innerHTML: '', value: 'A & B' }),
	})

	await applyFilterAction(
		'modify',
		orderedTracks,
		sourceUri,
		'playCount',
		dependencies
	)
	expect(playlists.setAttributes).toHaveBeenCalledWith(sourceUri, {
		name: 'Source (Custom Filter)',
	})
	expect(playlists.replacePlaylistTracks).toHaveBeenCalledWith(
		'source',
		orderedTracks.map(({ uri }) => uri)
	)
	expect(playlists.refreshCurrentPlaylist).toHaveBeenCalledOnce()
})

test('create describes an album source and saves the sorted tracks before opening the playlist', async () => {
	vi.useFakeTimers()
	const dependencies = actionDependencies()
	const { playlists } = dependencies
	const pending = applyFilterAction(
		'create',
		orderedTracks,
		'spotify:album:source',
		'default',
		dependencies
	)
	await vi.advanceTimersByTimeAsync(1249)
	expect(playlists.createPlaylist).toHaveBeenCalledWith(
		'Source (Custom Filter)',
		'Tracks from Source by Artist Filtered using BoxsMix'
	)
	expect(playlists.addTracksToPlaylist).not.toHaveBeenCalled()
	await vi.advanceTimersByTimeAsync(1)
	await pending

	expect(playlists.addTracksToPlaylist).toHaveBeenCalledWith(
		'new',
		orderedTracks.map(({ uri }) => uri)
	)
	expect(playlists.addPlaylistToLibrary).toHaveBeenCalledWith(
		'spotify:playlist:new'
	)
	expect(playlists.addTracksToPlaylist).toHaveBeenCalledBefore(
		playlists.addPlaylistToLibrary
	)
	expect(playlists.addPlaylistToLibrary).toHaveBeenCalledBefore(
		playlists.navigateToPlaylist
	)
})
