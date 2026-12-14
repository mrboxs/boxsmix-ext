import { expect, it, vi } from 'vite-plus/test'
import { createLikedSongs } from '../../src/library/track-sources/liked-songs.ts'
import { createSourceNames } from '../../src/library/track-sources/names.ts'
import { createPlaylistTrackSources } from '../../src/library/track-sources/playlists.ts'
import type { SourceContents } from '../../src/library/track-sources/rows.ts'

it('retries a playlist name lookup after a null rejection', async () => {
	vi.useFakeTimers()
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
	try {
		const getPlaylistMetadata = vi
			.fn<(uri: string) => Promise<{ name: string }>>()
			.mockRejectedValueOnce(null)
			.mockResolvedValueOnce({ name: 'Road Trip (AI Pick) (Shuffle)' })
		const { fetchCleanSourceNameAndArtist } = createSourceNames({
			Spicetify: {
				URI: {
					isArtist: () => false,
					isAlbum: () => false,
					isPlaylistV1OrV2: (uri) => uri.startsWith('spotify:playlist:'),
				},
				GraphQL: {
					Definitions: {},
					Request: () =>
						Promise.reject(new Error('Unexpected GraphQL request')),
				},
			},
			isLikedSongsPage: () => false,
			isLocalFilesPage: () => false,
			getPlaylistMetadata,
		})
		const uri = 'spotify:playlist:roadTrip'
		const lookup = fetchCleanSourceNameAndArtist(uri)
		await vi.advanceTimersByTimeAsync(999)
		expect(getPlaylistMetadata).toHaveBeenCalledExactlyOnceWith(uri)
		await vi.runAllTimersAsync()
		expect(getPlaylistMetadata.mock.calls).toEqual([[uri], [uri]])
		await expect(lookup).resolves.toEqual({
			sourceName: 'Road Trip',
			artistName: 'Unknown Artist',
		})
	} finally {
		warn.mockRestore()
		vi.useRealTimers()
	}
})

it('reads both playlist IDs and the full URIs used by Random Genre', async () => {
	const playlistUri = 'spotify:playlist:genreMix'
	const trackUri = 'spotify:track:trackA'
	const readPlaylistContents = vi
		.fn<(uri: string) => Promise<SourceContents>>()
		.mockResolvedValue({
			items: [
				{
					uri: 'spotify:track:',
					album: {},
					artists: [],
					duration: { milliseconds: 0 },
				},
				{
					uri: trackUri,
					album: { trackNumber: '0', discNumber: '0' },
					artists: [],
					duration: { milliseconds: 180000 },
					trackNumber: 4,
				},
			],
		})
	const notify = vi.fn()
	const { getPlaylistTracks } = createPlaylistTrackSources({
		uriApi: {
			isPlaylistV1OrV2: (uri) => uri.startsWith('spotify:playlist:'),
			isLocal: () => false,
		},
		readPlaylistContents,
		readRootlistItems: () => Promise.resolve([]),
		notify,
	})

	for (const source of ['genreMix', playlistUri]) {
		const tracks = await getPlaylistTracks(source)
		expect(
			tracks.map(({ uri, trackNumber, discNumber }) => ({
				uri,
				trackNumber,
				discNumber,
			}))
		).toEqual([{ uri: trackUri, trackNumber: '0', discNumber: '0' }])
	}
	expect(readPlaylistContents.mock.calls).toEqual([
		[playlistUri],
		[playlistUri],
	])
	expect(notify).not.toHaveBeenCalled()
})

it.each([
	'while reading',
	'before publishing',
	'and then returning to the same username',
	'before falling back to the Library API',
])(
	'rebuilds the Liked Songs index after an account switch %s',
	async (phase) => {
		let account = 'alice'
		let finishOldRead!: (contents: SourceContents) => void
		const oldRead = new Promise<SourceContents>((resolve) => {
			finishOldRead = resolve
		})
		const currentUri = 'spotify:track:current'
		const readCollection = vi
			.fn<() => Promise<SourceContents>>()
			.mockReturnValueOnce(oldRead)
			.mockResolvedValue({ items: [{ uri: currentUri }] })
		const readLibraryTracks = vi
			.fn<() => Promise<SourceContents>>()
			.mockResolvedValue({ items: [{ uri: 'spotify:track:otherAccount' }] })
		const notify = vi.fn()
		const liked = createLikedSongs({
			readCollection,
			readLibraryTracks,
			isLocal: () => false,
			getAccount: () => account,
			getLikedIsrcsSet: () => Promise.resolve(new Set<string>()),
			hasLikedTrack: () => false,
			hasLikedIsrc: () => false,
			notify,
		})

		const oldSnapshot = liked.readLikedSongs()
		const joinedSnapshot = liked.readLikedSongs()
		const buildingIndex = liked.ensureIndex()
		expect(readCollection).toHaveBeenCalledTimes(1)

		const oldContents = { items: [{ uri: 'spotify:track:old' }] }
		switch (phase) {
			case 'while reading':
				account = 'bob'
				finishOldRead(oldContents)
				break
			case 'before publishing':
				finishOldRead(oldContents)
				await Promise.resolve()
				account = 'bob'
				break
			case 'and then returning to the same username':
				account = 'bob'
				expect(liked.isCachedLiked(currentUri)).toBe(false)
				account = 'alice'
				finishOldRead(oldContents)
				break
			case 'before falling back to the Library API':
				account = 'bob'
				finishOldRead(null)
				await Promise.resolve()
				account = 'alice'
				break
		}
		expect(await Promise.all([oldSnapshot, joinedSnapshot])).toEqual([
			null,
			null,
		])
		await buildingIndex
		expect(liked.getTrackLikedRank({ uri: currentUri })).toBe(2)
		expect(liked.getTrackLikedRank({ uri: 'spotify:track:old' })).toBe(0)
		expect(readCollection).toHaveBeenCalledTimes(2)
		expect(readLibraryTracks).not.toHaveBeenCalled()
		expect(notify).not.toHaveBeenCalled()
	}
)
