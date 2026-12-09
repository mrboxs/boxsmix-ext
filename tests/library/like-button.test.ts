import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type {
	LibraryChange,
	LibraryTrack,
	LikeLibraryDependencies,
	LikedTrack,
} from '../../src/library/like-button/dependencies.ts'
import { createLikedLibrary } from '../../src/library/like-button/library.ts'
import {
	getLocationOptions,
	loadLikeButtonSettings,
	saveLikeButtonSettings,
} from '../../src/library/like-button/settings.ts'
import { createLikeButtonSpotify } from '../../src/library/like-button/spotify.ts'

const trackUri = (id: string) => `spotify:track:${id}`
const localUri = 'spotify:local:Artist:Album:Track:100'
const recording = 'USBOX0000001'

function spotifyTrack(id: string, artist: string, isrc?: string): LibraryTrack {
	return {
		uri: trackUri(id),
		name: id,
		artists: [{ uri: `spotify:artist:${artist}` }],
		album: { uri: `spotify:album:${id}Album`, name: `${id} Album` },
		external_ids: { isrc },
	}
}

function cachedTrack(id: string): LikedTrack {
	return {
		trackId: id,
		uri: trackUri(id),
		name: id,
		albumId: `${id}Album`,
		albumName: 'Album',
		artistIds: ['artist'],
		isrc: recording,
	}
}

function deferred<Value>() {
	let resolve!: (value: Value) => void
	const promise = new Promise<Value>((complete) => {
		resolve = complete
	})
	return { promise, resolve }
}

function libraryFixture() {
	let account = 'alice'
	let update: ((change?: LibraryChange) => void) | undefined
	const unsubscribe = vi.fn()
	const deps = {
		spotify: {
			getAccount: () => account,
			getPlayingTrack: () => undefined,
			readLibraryTracks: vi
				.fn<LikeLibraryDependencies['spotify']['readLibraryTracks']>()
				.mockResolvedValue([]),
			setMembership: vi
				.fn<LikeLibraryDependencies['spotify']['setMembership']>()
				.mockResolvedValue(undefined),
			resyncCollection: vi.fn(),
			onLibraryUpdate(listener: (change?: LibraryChange) => void) {
				update = listener
				return unsubscribe
			},
			onSongChange: () => unsubscribe,
		},
		cache: {
			load: vi.fn<(key: string) => Promise<unknown>>().mockResolvedValue(null),
			save: vi
				.fn<(key: string, entries: Array<LikedTrack>) => Promise<unknown>>()
				.mockResolvedValue(undefined),
		},
		metadata: {
			readCachedIsrcs: vi
				.fn<LikeLibraryDependencies['metadata']['readCachedIsrcs']>()
				.mockResolvedValue(new Map()),
			fetchIsrcs: vi
				.fn<LikeLibraryDependencies['metadata']['fetchIsrcs']>()
				.mockResolvedValue(new Map()),
		},
		readLikedSongs: vi
			.fn<LikeLibraryDependencies['readLikedSongs']>()
			.mockResolvedValue([]),
		invalidateLikedSongs: vi.fn(),
		onMembershipChanged: vi.fn(),
	} satisfies LikeLibraryDependencies
	const library = createLikedLibrary(deps)
	return {
		deps,
		library,
		unsubscribe,
		useAccount: (username: string) => {
			account = username
		},
		update: (change?: LibraryChange) => update?.(change),
	}
}

describe('Like Button library', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it('restores the account cache and matches alternate recordings by ISRC and artist', async () => {
		const { deps, library } = libraryFixture()
		const response = deferred<Array<LibraryTrack>>()
		deps.cache.load.mockResolvedValue([
			cachedTrack('saved'),
			{ trackId: 'invalid' },
		])
		deps.readLikedSongs.mockReturnValue(response.promise)
		library.start()
		await vi.advanceTimersByTimeAsync(0)

		expect(deps.cache.load).toHaveBeenCalledWith('liked_songs_cache_alice')
		expect(deps.spotify.readLibraryTracks).not.toHaveBeenCalled()
		expect(library.has('saved')).toBe(true)
		expect(library.has('alternate')).toBe(false)
		expect(
			library.matches(recording, ['artist']).map(({ trackId }) => trackId)
		).toEqual(['saved'])
		expect(library.matches(recording, ['different'])).toEqual([])

		deps.metadata.readCachedIsrcs.mockResolvedValue(
			new Map([['cached', recording]])
		)
		deps.metadata.fetchIsrcs.mockResolvedValue(
			new Map([[trackUri('fetched'), recording]])
		)
		response.resolve([
			spotifyTrack('cached', 'artist'),
			spotifyTrack('fetched', 'different'),
			{ uri: localUri, external_ids: { isrc: recording } },
		])
		await vi.advanceTimersByTimeAsync(600)

		expect(library.has('saved')).toBe(false)
		expect(library.get(localUri)?.isrc).toBeNull()
		expect(
			library.matches(recording, ['different']).map(({ trackId }) => trackId)
		).toEqual(['fetched'])
		expect(deps.metadata.readCachedIsrcs).toHaveBeenCalledWith([
			'cached',
			'fetched',
		])
		expect(deps.metadata.fetchIsrcs).toHaveBeenCalledWith([trackUri('fetched')])
		expect(deps.cache.save).toHaveBeenCalledWith('liked_songs_cache_alice', [
			expect.objectContaining({ trackId: 'cached', isrc: recording }),
			expect.objectContaining({ trackId: 'fetched', isrc: recording }),
			expect.objectContaining({ trackId: localUri, isrc: null }),
		])
		library.stop()
	})

	it('keeps a like and an unlike when an older Spotify snapshot returns in the same tick', async () => {
		const { deps, library } = libraryFixture()
		const response = deferred<Array<LibraryTrack>>()
		deps.spotify.readLibraryTracks.mockResolvedValue([
			spotifyTrack('saved', 'artist', recording),
		])
		deps.readLikedSongs
			.mockReturnValueOnce(response.promise)
			.mockResolvedValue([spotifyTrack('new', 'artist', recording)])
		const firstSurface = vi.fn(() => library.has('new'))
		const secondSurface = vi.fn(
			() => library.matches(recording, ['artist']).length
		)
		library.subscribe(firstSurface)
		library.subscribe(secondSurface)
		library.start()
		await vi.advanceTimersByTimeAsync(0)

		await library.setMembership(
			{ uri: trackUri('new'), isrc: recording, artistIds: ['artist'] },
			true
		)
		await library.setMembership({ uri: trackUri('saved') }, false)
		response.resolve([spotifyTrack('saved', 'artist', recording)])
		await vi.advanceTimersByTimeAsync(0)

		expect(deps.spotify.setMembership.mock.calls).toEqual([
			[trackUri('new'), true],
			[trackUri('saved'), false],
		])
		expect(deps.spotify.resyncCollection).toHaveBeenCalledTimes(2)
		expect(library.has('saved')).toBe(false)
		expect(firstSurface).toHaveLastReturnedWith(true)
		expect(secondSurface).toHaveLastReturnedWith(1)
		await vi.advanceTimersByTimeAsync(800)
		expect(deps.readLikedSongs).toHaveBeenCalledTimes(2)
		expect(library.has('new')).toBe(true)
		library.stop()
	})

	it('keeps native collection updates consistent without discarding known recording data', async () => {
		const { deps, library, update } = libraryFixture()
		deps.cache.load.mockResolvedValue([cachedTrack('saved')])
		deps.readLikedSongs.mockResolvedValue(null)
		library.start()
		await vi.advanceTimersByTimeAsync(0)

		update({ uris: [trackUri('saved')], liked: true })
		expect(library.get('saved')?.albumId).toBe('savedAlbum')
		expect(library.get('saved')?.isrc).toBe(recording)
		update({ uris: [trackUri('saved'), localUri], liked: false })
		expect(library.has('saved')).toBe(false)
		expect(library.hasIsrc(recording)).toBe(false)
		expect(deps.onMembershipChanged).toHaveBeenCalledWith(
			expect.objectContaining({ trackId: 'saved', isrc: recording }),
			false
		)
		expect(deps.spotify.setMembership).not.toHaveBeenCalled()
		library.stop()
	})

	it('does not publish or persist membership on a failed library action', async () => {
		const { deps, library } = libraryFixture()
		deps.spotify.setMembership.mockRejectedValueOnce(new Error('Unavailable'))
		const track = { uri: trackUri('pending') }
		await expect(library.setMembership(track, true)).rejects.toThrow(
			'Unavailable'
		)
		expect(library.isPending(track.uri)).toBe(false)
		expect(deps.onMembershipChanged).not.toHaveBeenCalled()
		expect(deps.spotify.resyncCollection).not.toHaveBeenCalled()
		expect(deps.cache.save).not.toHaveBeenCalled()
		await library.setMembership(track, true)
		expect(deps.onMembershipChanged).toHaveBeenCalledWith(
			expect.objectContaining({ trackId: 'pending' }),
			true
		)
	})

	it('does not seed another account from pending work and stops its subscriptions', async () => {
		const { deps, library, unsubscribe, useAccount } = libraryFixture()
		const response = deferred<Array<LibraryTrack>>()
		deps.cache.load
			.mockResolvedValueOnce([cachedTrack('saved')])
			.mockResolvedValueOnce([cachedTrack('private')])
		deps.readLikedSongs
			.mockReturnValueOnce(response.promise)
			.mockResolvedValue(null)
		library.start()
		await vi.advanceTimersByTimeAsync(0)
		await library.setMembership({ uri: trackUri('added') }, true)
		useAccount('bob')
		library.start()
		await vi.advanceTimersByTimeAsync(0)
		response.resolve([spotifyTrack('old', 'artist', recording)])
		await vi.advanceTimersByTimeAsync(1000)

		expect(unsubscribe).toHaveBeenCalledTimes(1)
		expect(deps.cache.load).toHaveBeenLastCalledWith('liked_songs_cache_bob')
		expect(deps.cache.save).toHaveBeenCalledExactlyOnceWith(
			'liked_songs_cache_alice',
			[
				expect.objectContaining({ trackId: 'saved' }),
				expect.objectContaining({ trackId: 'added' }),
			]
		)
		expect(library.has('private')).toBe(true)
		expect(library.has('old')).toBe(false)
		library.stop()
		expect(unsubscribe).toHaveBeenCalledTimes(2)
		expect(vi.getTimerCount()).toBe(0)
	})
})

it('loads old location settings and saves all four locations with their original keys', () => {
	const values = new Map([
		['boxsmix-show-like-button', 'true'],
		['boxsmix-like-button-config', '{"trackRows":false,"watchFeed":false}'],
	])
	const storage = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value)
		},
	}
	const settings = loadLikeButtonSettings(storage)
	expect(settings).toEqual({
		enabled: true,
		locations: {
			trackRows: false,
			nowPlayingBar: true,
			nowPlayingView: true,
			watchFeed: false,
		},
	})
	expect(
		getLocationOptions(settings.locations).map(({ checked }) => checked)
	).toEqual([false, true, true, false])
	settings.locations.nowPlayingView = false
	saveLikeButtonSettings(storage, settings)
	expect(loadLikeButtonSettings(storage)).toEqual(settings)
	values.set('boxsmix-like-button-config', '{')
	expect(loadLikeButtonSettings(storage).locations).toEqual({
		trackRows: true,
		nowPlayingBar: true,
		nowPlayingView: true,
		watchFeed: true,
	})
})

it('uses the Spotify library APIs and ignores Extra Columns synthetic updates', async () => {
	const listeners = new Map<string, (event: unknown) => void>()
	const events = {
		addListener: (name: string, handler: (event: unknown) => void) => {
			listeners.set(name, handler)
		},
		removeListener: (name: string) => {
			listeners.delete(name)
		},
	}
	const add = vi.fn().mockResolvedValue(undefined)
	const remove = vi.fn().mockResolvedValue(undefined)
	const resync = vi.fn()
	const synthetic = vi.fn().mockReturnValue(true)
	const spotify = createLikeButtonSpotify(
		{
			Platform: {
				Session: { username: 'alice' },
				LibraryAPI: {
					add,
					remove,
					getTracks: vi.fn().mockResolvedValue({ items: [] }),
				},
				PlaylistAPI: { resync, getEvents: () => events },
			},
			Player: {
				addEventListener: events.addListener,
				removeEventListener: events.removeListener,
			},
		},
		synthetic
	)
	const update = vi.fn()
	const stop = spotify.onLibraryUpdate(update)
	listeners.get('update')?.(undefined)
	expect(update).not.toHaveBeenCalled()
	synthetic.mockReturnValue(false)
	listeners.get('update')?.(undefined)
	listeners.get('operation')?.({
		data: {
			uri: 'spotify:user:@me:collection',
			operation: 'remove',
			items: [
				trackUri('saved'),
				{ uri: localUri },
				'spotify:episode:unsupported',
			],
		},
	})
	expect(update.mock.calls).toEqual([
		[],
		[{ uris: [trackUri('saved'), localUri], liked: false }],
	])
	const songChange = vi.fn()
	const stopPlayer = spotify.onSongChange(songChange)
	listeners.get('songchange')?.({ data: { item: { uri: trackUri('next') } } })
	expect(songChange).toHaveBeenCalledWith(trackUri('next'))

	await spotify.setMembership(trackUri('saved'), true)
	await spotify.setMembership(localUri, false)
	spotify.resyncCollection()
	expect(add).toHaveBeenCalledWith({ uris: [trackUri('saved')] })
	expect(remove).toHaveBeenCalledWith({ uris: [localUri] })
	expect(resync).toHaveBeenCalledWith('spotify:user:@me:collection')
	stopPlayer()
	stop()
	expect(listeners.size).toBe(0)
})
