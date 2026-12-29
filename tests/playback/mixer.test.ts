import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test'
import {
	recordPlaylistView,
	registerPlaylistPlayback,
} from '../../src/spotify/playlist-host.ts'
import {
	createMixer,
	position as playbackPosition,
} from '../../src/playback/mixer.ts'
import { patchStartPosition } from '../../src/playback/preview-signal.ts'
import { sessionRecipes } from '../../src/spotify/transitions.ts'
import { createStorage } from '../../src/spotify/storage.ts'
import type {
	MixingAPI,
	Overlap,
	PlaybackState,
	PlayerAPI,
	ReadySpicetify,
	Track,
	TransitionCandidate,
} from '../../src/spotify/spicetify.ts'

const tracks: Array<Track> = ['a', 'b', 'c'].map((id) => ({
	uri: `spotify:track:${id}`,
	uid: id,
	name: id.toUpperCase(),
	provider: 'context',
}))
const context = 'spotify:playlist:mix'
const playlistOrigin = {
	featureIdentifier: 'playlist',
	referrerIdentifier: 'other',
}
const recipe = {
	overlap: {
		startAMs: 90000,
		startBMs: 3000,
		durationMs: 8000,
		isBeatmatched: true,
		speedB: 1.04,
		bpmA: 125,
		bpmB: 120,
	},
}
const previewSignal = btoa(String.fromCharCode(0x08, 1, 0x28, 3, 0x30, 1))

function setup({
	island,
	account = 'premium',
	overlap = recipe.overlap,
	previewWorks = true,
	nativeAvailable = true,
	volumeDelay = 0,
	legacy = new Map<string, string>(),
}: {
	island?: Parameters<ReturnType<typeof createMixer>['start']>[0]
	account?: string
	overlap?: Overlap
	previewWorks?: boolean
	nativeAvailable?: boolean
	volumeDelay?: number
	legacy?: Map<string, string>
} = {}) {
	let volume = 0.8
	let inPreview = false
	let index = 0
	let state: PlaybackState

	function at(
		track: number,
		position: number,
		options: Partial<PlaybackState> = {}
	) {
		index = track
		state = {
			item: tracks[track],
			nextItems: tracks.slice(track + 1),
			context: { uri: context },
			duration: 120000,
			positionAsOfTimestamp: position,
			timestamp: Date.now(),
			...options,
		}
	}
	at(0, 1000)

	let onPause: (() => void) | undefined
	const pause = vi.fn(() => onPause?.())
	const resume = vi.fn(() => {
		state = { ...state, isPaused: false }
	})
	const sendSignal = vi.fn<PlayerAPI['sendSignal']>()
	const seekTo = vi.fn((ms: number) => at(index, ms))
	const skipToNext = vi.fn(() => at(index + 1, 0))
	const getQueue = vi.fn<NonNullable<PlayerAPI['getQueue']>>(() =>
		Promise.resolve({ nextUp: tracks.slice(index + 1) })
	)
	const emit = vi.fn<(type: string, event?: unknown) => void>()
	const events = {
		emit,
		addListener(_, listener) {
			onPause = () => listener({ data: { action: 'pause' } })
			return () => {
				onPause = undefined
			}
		},
	} satisfies ReturnType<NonNullable<PlayerAPI['getEvents']>>
	const play = vi.fn<PlayerAPI['play']>((_, __, options) => {
		inPreview = false
		at(
			tracks.findIndex((track) => track.uri === options?.skipTo?.uri),
			options?.seekTo ?? 0,
			{ repeat: state.repeat }
		)
	})
	const player: PlayerAPI = {
		getState: () => state,
		getQueue,
		getEvents: () => events,
		play,
		pause,
		resume,
		sendSignal,
		seekTo,
		skipToNext,
		skipToPrevious: vi.fn(() => at(Math.max(0, index - 1), 0)),
	}
	const previewActive = vi.fn(() => inPreview)
	const nativeUpdate = vi.fn<(current: PlaybackState) => void>()
	const previewPlayer = {
		_currentOverlap: null as Overlap | null,
		isTransitionPreviewActive: previewActive,
		_playerAPI: player,
		_handlePlayerStateUpdate: nativeUpdate,
	}
	emit.mockImplementation((type, event) => {
		if (type === 'update' && event) {
			state = event as PlaybackState
			previewPlayer._handlePlayerStateUpdate(state)
		}
	})
	const playTransitionPreview = vi.fn<
		NonNullable<MixingAPI['playTransitionPreview']>
	>((transition) => {
		previewPlayer._currentOverlap = transition.overlap ?? null
		player.pause()
		expect(previewPlayer.isTransitionPreviewActive()).toBe(false)
		player.sendSignal('automix-preview', previewSignal)
		inPreview = previewWorks
	})
	const getAutoTransitionForTrackPair = vi.fn(() =>
		Promise.resolve({ overlap })
	)
	const storage = new Map(legacy)
	const spicetify: ReadySpicetify = {
		Platform: {
			PlayerAPI: player,
			PlaylistMixingAPI: {
				getAutoTransitionForTrackPair,
				playTransitionPreview: nativeAvailable
					? playTransitionPreview
					: undefined,
				isTransitionPreviewActive: () => inPreview,
				_transitionAPI: { _previewPlayer: previewPlayer },
			},
			ProductStateAPI: { getValues: () => ({ type: account }) },
		},
		Player: {
			getVolume: () => volume,
			setVolume: (value) => {
				if (volumeDelay > 0) {
					setTimeout(() => {
						volume = value
					}, volumeDelay)
				} else volume = value
			},
		},
		LocalStorage: {
			get: (key) => storage.get(key),
			set: (key, value) => {
				storage.set(key, value)
			},
			remove: (key) => {
				storage.delete(key)
			},
		},
		PopupModal: { display: vi.fn() },
	}
	const mixer = createMixer(spicetify)
	mixer.start(island)
	return {
		at,
		mixer,
		spicetify,
		player,
		storage,
		pause,
		resume,
		seekTo,
		skipToNext,
		getQueue,
		events,
		emit,
		play,
		sendSignal,
		playTransitionPreview,
		previewPlayer,
		previewActive,
		nativeUpdate,
		stopPreview: () => {
			inPreview = false
		},
		getAutoTransitionForTrackPair,
		changeVolume: (value: number) => spicetify.Player?.setVolume?.(value),
		get volume() {
			return volume
		},
		set volume(value) {
			volume = value
		},
	}
}

const advance = (ms = 100) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
	vi.useFakeTimers()
	vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
	vi.stubGlobal('window', new EventTarget())
	vi.stubGlobal('Worker', undefined)
	vi.spyOn(console, 'debug').mockImplementation(() => undefined)
})

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

test('gives Spotify control of playback when playlist Mix is active', async () => {
	const app = setup()
	app.at(0, 88000, { context: { uri: context, metadata: { mix: 'true' } } })
	await advance(500)
	expect(app.mixer.plan).toBeNull()
	expect(app.mixer.reason).toBe('Spotify Mix is handling this playlist')
	expect(app.playTransitionPreview).not.toHaveBeenCalled()
	expect(app.getAutoTransitionForTrackPair).not.toHaveBeenCalled()

	app.at(0, 88000)
	await advance(1000)
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
})

test('Free uses the Spotify recipe for a fade, then restores volume and records the mix', async () => {
	const app = setup({ account: 'free' })
	await advance()
	expect(app.mixer.engine).toMatch(/Spotify Free/)
	expect(app.mixer.plan).toMatchObject({
		mode: 'fade',
		fadeStart: 88000,
		cutAt: 94000,
		entryB: 3000,
	})

	app.at(0, 88000)
	await advance()
	expect(app.mixer.fade?.phase).toBe('out')
	expect(app.storage.has('boxsmix:restoreVol')).toBe(true)
	app.at(0, 91000)
	await advance()
	expect(app.volume).toBeGreaterThan(0)
	expect(app.volume).toBeLessThan(0.8)

	app.at(0, 94000)
	await advance()
	expect(app.skipToNext).toHaveBeenCalledOnce()
	expect(app.seekTo).toHaveBeenCalledWith(3000)
	expect(app.volume).toBeGreaterThan(0)
	await advance(3000)

	expect(app.mixer.fade).toBeNull()
	expect(app.volume).toBe(0.8)
	expect(app.mixer.history[0]).toMatchObject({
		kind: 'fade',
		from: 'A',
		to: 'B',
	})
	expect(app.mixer.stats).toMatchObject({ mixes: 1, fades: 1 })
	expect(app.storage.has('boxsmix:restoreVol')).toBe(false)
	expect(app.playTransitionPreview).not.toHaveBeenCalled()
})

test('Premium chains previews and hands seek back to the original playback context', async () => {
	const app = setup()
	await advance()
	expect(app.mixer.plan?.mode).toBe('native')
	app.at(0, 88500)
	await advance()
	expect(app.playTransitionPreview).toHaveBeenCalledWith(
		recipe,
		context,
		tracks[0].uri,
		tracks[1].uri
	)
	expect(app.sendSignal).toHaveBeenCalledWith(
		'automix-preview',
		patchStartPosition(previewSignal, 88550)
	)
	expect(app.pause).not.toHaveBeenCalled()
	expect(app.player.pause).toBe(app.pause)
	expect(app.player.sendSignal).toBe(app.sendSignal)
	expect(app.previewPlayer.isTransitionPreviewActive).toBe(app.previewActive)

	app.at(1, 3000)
	await advance(1600)
	expect(app.mixer.stats.mixes).toBe(1)
	expect(app.mixer.plan).toMatchObject({ mode: 'native', to: tracks[2] })
	app.at(1, 88500)
	await advance()
	expect(app.playTransitionPreview).toHaveBeenCalledTimes(2)
	expect(app.play).not.toHaveBeenCalled()
	expect(app.getQueue).toHaveBeenCalledOnce()

	await app.player.seekTo(4000)
	expect(app.play).toHaveBeenCalledWith({ uri: context }, expect.anything(), {
		skipTo: { uri: tracks[1].uri, uid: tracks[1].uid },
		seekTo: 4000,
	})
	expect(app.seekTo).not.toHaveBeenCalled()
	expect(app.mixer.session).toBeNull()
})

test.each([
	{ outcome: 'continues', hasMetadata: true },
	{ outcome: 'times out', hasMetadata: true },
	{ outcome: 'times out', hasMetadata: false },
	{ outcome: 'replays the original row', hasMetadata: false },
	{ outcome: 'seeks on the displayed song', hasMetadata: false },
])(
	'keeps the outgoing row during a rollback until the preview $outcome (metadata: $hasMetadata)',
	async ({ outcome, hasMetadata }) => {
		const app = setup()
		const previewItem = (track: Track) => ({
			...track,
			uid: 'automix_preview_b_0',
			provider: 'automix/preview',
			metadata: hasMetadata ? { is_transition_preview: 'true' } : undefined,
		})
		await advance()
		app.at(0, 88500)
		await advance()
		app.at(1, 3000, { item: previewItem(tracks[1]) })
		await advance(1600)
		app.at(1, 88500, { item: previewItem(tracks[1]) })
		await advance()
		expect(app.mixer.session?.pendingIndex).toBe(2)

		app.stopPreview()
		app.at(0, 1000, { isPaused: true })
		const rollback = app.player.getState()
		app.events.emit('update', rollback)
		app.events.emit('queue_update', {
			current: tracks[0],
			nextUp: tracks.slice(1),
		})
		expect(app.player.getState()?.item?.uri).toBe(tracks[1].uri)
		expect(app.previewPlayer._playerAPI.getState()).toBe(rollback)
		expect(app.mixer.state()?.item?.uri).toBe(tracks[1].uri)
		expect(app.mixer.upNext()).toEqual(tracks[2])
		expect(app.nativeUpdate).toHaveBeenLastCalledWith(rollback)
		expect(app.emit).toHaveBeenLastCalledWith('queue_update', {
			current: tracks[1],
			nextUp: [tracks[2]],
		})

		if (outcome === 'seeks on the displayed song') {
			await app.player.seekTo(18000)
			expect(app.player.getState()).toMatchObject({
				item: tracks[1],
				positionAsOfTimestamp: 18000,
			})
			expect(app.pause).not.toHaveBeenCalled()
			expect(app.mixer.session).toBeNull()
			return
		}
		if (outcome === 'replays the original row') {
			const skipTo = { uri: tracks[0].uri, uid: tracks[0].uid }
			app.play.mockImplementationOnce(
				(_, __, options) =>
					new Promise<void>((resolve) => {
						setTimeout(() => {
							app.at(0, options?.seekTo ?? 88500)
							resolve()
						}, 400)
					})
			)
			await advance(1850)
			const replay = app.player.play({ uri: context }, playlistOrigin, {
				skipTo,
			})
			await advance(2200)
			await replay
			expect(app.play).toHaveBeenCalledExactlyOnceWith(
				{ uri: context },
				playlistOrigin,
				{ skipTo, seekTo: 0 }
			)
			expect(app.player.getState()).toMatchObject({
				item: tracks[0],
				positionAsOfTimestamp: 0,
			})
			expect(app.mixer.session).toBeNull()
			return
		}
		if (outcome === 'times out') {
			await advance(2200)
			expect(app.play).toHaveBeenCalledExactlyOnceWith(
				{ uri: context },
				expect.anything(),
				{
					skipTo: { uri: tracks[2].uri, uid: tracks[2].uid },
					seekTo: 3000,
				}
			)
			expect(app.pause).not.toHaveBeenCalled()
		} else {
			app.at(2, 3000, { item: previewItem(tracks[2]) })
			app.events.emit('update', app.player.getState())
			await advance(1600)
			expect(app.mixer.session?.index).toBe(2)
			expect(app.play).not.toHaveBeenCalled()
		}
		expect(app.player.getState()?.item).toMatchObject(tracks[2])
	}
)

test.each([true, false])(
	'uses the mix island when available (%s), falling back to a single toast',
	async (available) => {
		const island = vi.fn(() => available)
		const app = setup({ island })
		const toast = vi.fn()
		app.spicetify.showNotification = toast
		app.mixer.setNotification('island')
		await advance()
		app.at(0, 88500)
		await advance()
		app.at(0, 90000)
		await advance()
		expect(island).toHaveBeenCalledExactlyOnceWith(app.mixer.session?.plan)
		expect(toast).toHaveBeenCalledTimes(available ? 0 : 1)
	}
)

test('notifies once at the beat-match overlap using a late-registered notifier', async () => {
	const app = setup()
	await advance()
	const notify = vi.fn()
	app.spicetify.showNotification = notify
	app.at(0, 88500)
	await advance()
	expect(notify).not.toHaveBeenCalled()
	app.at(0, 90000)
	await advance()
	expect(notify).toHaveBeenCalledExactlyOnceWith(
		expect.stringContaining('Mixing into B'),
		false
	)
	app.at(1, 3000)
	await advance(1800)
	expect(notify).toHaveBeenCalledTimes(1)
})

test.each([
	{ startup: 'signal', replaySucceeds: true },
	{ startup: 'failure', replaySucceeds: true },
	{ startup: 'signal', replaySucceeds: false },
	{ startup: 'signal', replaySucceeds: true, rejectSecondReplay: true },
])(
	'a chained preview waits for a pending replay ($startup, replay succeeds: $replaySucceeds, second rejects: $rejectSecondReplay)',
	async ({ startup, replaySucceeds, rejectSecondReplay }) => {
		const app = setup()
		await advance()
		app.at(0, 88500)
		await advance()
		app.at(1, 3000)
		await advance(1600)

		app.sendSignal.mockImplementationOnce(async () => {
			if (rejectSecondReplay) {
				await new Promise((resolve) => setTimeout(resolve, 2250))
			}
			app.at(2, 3000)
		})
		app.playTransitionPreview.mockImplementationOnce(async () => {
			await new Promise((resolve) => setTimeout(resolve, 250))
			if (startup === 'failure') throw new Error('preview startup failed')
			await app.player.sendSignal('automix-preview', previewSignal)
		})
		app.at(1, 88500)
		await advance()
		expect(app.mixer.session?.pendingIndex).toBe(2)
		app.play.mockImplementationOnce(async (_, __, options) => {
			if (startup === 'failure') app.stopPreview()
			await new Promise((resolve) => setTimeout(resolve, 2200))
			if (!replaySucceeds) throw new Error('replay failed')
			app.stopPreview()
			app.at(0, options?.seekTo ?? 88500)
		})
		const skipTo = { uri: tracks[0].uri, uid: tracks[0].uid }
		const result = Promise.resolve(
			app.player.play({ uri: context }, playlistOrigin, { skipTo })
		).catch((error: unknown) => error)
		if (rejectSecondReplay) {
			app.play.mockRejectedValueOnce(new Error('second replay failed'))
			await expect(
				app.player.play({ uri: context }, playlistOrigin, { skipTo })
			).rejects.toThrow('second replay failed')
		}

		await advance(1800)
		const signalsBeforeReplay = app.sendSignal.mock.calls.length
		const nativeBrokenBeforeReplay = app.mixer.nativeState.broken
		await advance(1000)
		expect(await result).toEqual(
			replaySucceeds ? undefined : new Error('replay failed')
		)
		expect(app.player.getState()?.item).toEqual(tracks[replaySucceeds ? 0 : 2])
		expect(signalsBeforeReplay).toBe(1)
		expect(nativeBrokenBeforeReplay).toBe(false)
		expect(app.sendSignal).toHaveBeenCalledTimes(replaySucceeds ? 1 : 2)
		expect(app.mixer.nativeState.broken).toBe(false)
	}
)

test.each([true, false])(
	'respects notify=%s at Smooth fade start',
	async (enabled) => {
		const app = setup({ account: 'free' })
		const notify = vi.fn()
		app.spicetify.showNotification = notify
		app.mixer.setToggle('notify', enabled)
		await advance()
		app.at(0, 88000)
		await advance()
		expect(app.mixer.fade?.phase).toBe('out')
		expect(notify).toHaveBeenCalledTimes(enabled ? 1 : 0)
		if (enabled) {
			expect(notify).toHaveBeenCalledWith(
				expect.stringContaining('Fading into B'),
				false
			)
		}
	}
)

test('uses the Spotify snackbar when the Spicetify notification helper is unavailable', async () => {
	const app = setup({ account: 'free' })
	const enqueueSnackbar = vi.fn()
	app.spicetify.Snackbar = { enqueueSnackbar }
	await advance()
	app.at(0, 88000)
	await advance()
	expect(enqueueSnackbar).toHaveBeenCalledExactlyOnceWith(
		expect.stringContaining('Fading into B'),
		{ variant: 'default' }
	)
})

test.each([
	['queue', 'manualQueue'],
	['autoplay', 'autoplay'],
] as const)(
	'plans native %s mixes, respecting the source switch and Auto fallback',
	async (provider, setting) => {
		const app = setup()
		const next = { ...tracks[1], provider }
		app.at(0, 1000, { nextItems: [next] })
		await advance()
		expect(app.mixer.plan?.mode).toBe('fade')
		app.player.skipTo = vi.fn()
		app.player.canSendSignal = () => true
		app.mixer.setEngine('auto')
		await advance()
		expect(app.mixer.plan?.mode).toBe('native')
		app.mixer.setToggle(setting, false)
		await advance()
		expect(app.mixer.plan?.mode).toBe('fade')
		app.mixer.setEngine('native')
		await advance()
		expect(app.mixer.plan).toBeNull()
		app.at(0, 1000)
		await advance()
		expect(app.mixer.plan?.mode).toBe('native')
	}
)

test('replans a live manual queue by occurrence and resumes the playlist after the queued songs', async () => {
	const app = setup()
	app.player.skipTo = vi.fn()
	app.player.canSendSignal = () => true
	const first = { ...tracks[1], provider: 'queue', uid: 'q1' }
	const second = { ...tracks[2], provider: 'queue', uid: 'q2' }
	const duplicate = { ...first, uid: 'q3' }
	const nextItems = [first, second, ...tracks.slice(1)]
	app.at(0, 88000, { nextItems })
	await advance()
	app.at(0, 88500, { nextItems })
	await advance()
	const item = { ...first, provider: 'automix/preview', uid: 'preview' }
	app.at(1, 3000, { item })
	await advance(1600)
	const update = (queued: Array<Track>) =>
		app.events.emit('queue_update', { current: item, queued, nextUp: tracks })
	update([first, second, duplicate])
	await advance()
	expect(app.mixer.plan?.to.uid).toBe(second.uid)
	expect(app.emit).toHaveBeenLastCalledWith('queue_update', {
		current: item,
		queued: [second, duplicate],
		nextUp: tracks.slice(1),
	})
	const added = { ...duplicate, uid: 'q0123456789abcdef', provider: 'context' }
	app.events.emit('queue_update', {
		current: item,
		queued: [],
		nextUp: [
			tracks[0],
			added,
			{ ...first, provider: 'context' },
			{ ...second, provider: 'context' },
			...tracks.slice(1),
		],
	})
	await advance()
	expect(app.mixer.upNext()).toMatchObject({
		uid: added.uid,
		provider: 'queue',
	})
	expect(app.mixer.session?.queue[3]).toMatchObject(second)
	app.events.emit('queue_update', {
		current: item,
		queued: [],
		nextUp: [tracks[0]],
	})
	await advance()
	expect(app.mixer.upNext()).toBeUndefined()
	expect(app.mixer.plan).toBeNull()
	update([first, duplicate, second])
	await advance()
	expect(app.mixer.upNext()?.uid).toBe(duplicate.uid)
	expect(app.mixer.plan).toBeNull()
	update([first, second])
	await advance()
	expect(app.mixer.plan?.mode).toBe('native')
	app.at(1, 88500, { item })
	await advance()
	app.at(2, 3000, {
		item: { ...second, provider: 'automix/preview', uid: 'preview2' },
	})
	await advance(1600)
	expect(app.mixer.plan?.to).toMatchObject(tracks[1])
	expect(app.mixer.plan?.mode).toBe('native')

	// The player state shows B, but the full queue still contains the heard rows.
	const skipTo = vi.fn((row: Track) => app.at(1, 0, { item: row }))
	app.player.skipTo = skipTo
	app.sendSignal.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(0, 0)
	})
	app.getQueue.mockReturnValue({
		current: tracks[0],
		queued: [first, second],
		nextUp: tracks.slice(1),
	})
	const handoff = app.player.skipToNext()
	await advance(300)
	await handoff
	expect(skipTo.mock.calls.map(([row]) => row.uid)).toEqual([
		second.uid,
		tracks[1].uid,
	])
	expect(app.mixer.upNext()).toEqual(tracks[2])
})

test('advances the suspended playlist before handing off to a newly queued song', async () => {
	const app = setup()
	const target = { uri: 'spotify:track:q', uid: 'q', provider: 'queue' }
	app.player.canSendSignal = () => true
	app.seekTo.mockReturnValue(undefined)
	let cursor = 0
	const skipTo = vi.fn((row: Track) => {
		if (row.uid === tracks[1].uid) cursor = 1
		app.at(cursor, 0, { item: row, nextItems: tracks.slice(cursor + 1) })
	})
	app.player.skipTo = skipTo
	await advance()
	app.at(0, 88500)
	await advance()
	const item = { ...tracks[1], provider: 'automix/preview' }
	app.at(1, 3000, { item })
	await advance(1600)
	app.events.emit('queue_update', {
		current: item,
		queued: [target],
		nextUp: tracks,
	})
	app.sendSignal.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(0, 0, { nextItems: [target, ...tracks.slice(1)] })
	})
	const next = app.player.skipToNext()
	await advance(300)
	await next
	expect(app.player.getState()?.item).toMatchObject(target)
	expect(app.mixer.upNext()).toEqual(tracks[2])
})

test('seeking on a queued preview consumes the real queue row without reopening the playlist', async () => {
	const app = setup()
	const target = { ...tracks[1], provider: 'queue', uid: 'queued-b' }
	app.player.canSendSignal = () => true
	const skipTo = vi.fn(() => {
		app.at(1, 0, { item: target, isBuffering: true })
		setTimeout(() => app.at(1, 0, { item: target }), 200)
	})
	app.player.skipTo = skipTo
	app.at(0, 88000, { nextItems: [target] })
	await advance()
	app.at(0, 88500, { nextItems: [target] })
	await advance()
	app.at(1, 3000, { item: { ...target, provider: 'automix/preview' } })
	await advance(1600)
	app.sendSignal.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(0, 0, { nextItems: [] })
	})
	app.getQueue.mockReturnValue({
		current: tracks[0],
		queued: [target],
		nextUp: [tracks[2]],
	})
	const seeking = app.player.seekTo(25000)
	await advance(100)
	expect(app.seekTo).not.toHaveBeenCalled()
	await advance(200)
	await seeking
	expect(skipTo).toHaveBeenCalledWith(
		expect.objectContaining({ uid: target.uid })
	)
	expect(app.seekTo).toHaveBeenCalledWith(25000)
	expect(app.play).not.toHaveBeenCalled()
})

test('Next from shows the remaining playlist after the incoming preview track', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	const item = {
		...tracks[1],
		uid: 'automix_preview_b_0',
		provider: 'automix/preview',
	}
	const queue = { current: item, queued: [], nextUp: tracks }
	app.at(1, 3000, { item, nextItems: tracks })
	app.getQueue.mockReturnValue(queue)
	expect(await app.player.getQueue?.()).toEqual({
		...queue,
		nextUp: [tracks[2]],
	})
	app.events.emit('queue_update', queue)
	expect(app.emit).toHaveBeenCalledWith('queue_update', {
		...queue,
		nextUp: [tracks[2]],
	})
	expect(app.mixer.upNext()).toEqual(tracks[2])
	expect(queue.nextUp).toEqual(tracks)
})

test('Up next uses the selected occurrence of a duplicated playlist song', async () => {
	const app = setup()
	const duplicate = { ...tracks[1], uid: 'second-b' }
	const following = { uri: 'spotify:track:d', uid: 'd' }
	const nextItems = [tracks[1], tracks[2], duplicate, following]
	app.at(0, 1000, { nextItems })
	await advance()
	app.at(0, 88500, { nextItems })
	await advance()
	expect(app.mixer.session?.pendingIndex).toBe(1)

	app.stopPreview()
	app.at(1, 0, { item: duplicate, nextItems: [following] })
	expect(app.mixer.upNext()).toEqual(following)
})

test('playlist controls retain the active row during a Boxsmix preview', async () => {
	const app = setup()
	const previewState: PlaybackState = {
		duration: 120000,
		timestamp: Date.now(),
		item: {
			...tracks[1],
			uid: 'automix_preview_b_0',
			provider: 'automix/preview',
			metadata: { is_transition_preview: 'true' },
		},
		context: { uri: 'spotify:mixing:preview' },
		positionAsOfTimestamp: 3000,
	}
	app.events.emit('update', previewState)
	expect(app.player.getState()).toBe(previewState)

	app.at(0, 1000)
	await advance()
	app.at(0, 88500)
	await advance()
	app.events.emit('update', previewState)

	expect(app.player.getState()).toMatchObject({
		context: { uri: context },
		hasContext: true,
		item: { ...tracks[1], metadata: { is_transition_preview: 'false' } },
	})
	expect(app.previewPlayer._playerAPI.getState()).toBe(previewState)
	expect(app.nativeUpdate).toHaveBeenLastCalledWith(previewState)
	expect(app.mixer.upNext()).toEqual(tracks[2])
	expect(previewState.item?.metadata?.is_transition_preview).toBe('true')

	await app.player.seekTo(4000)
	const normal = app.player.getState()
	app.events.emit('update', normal)
	expect(app.player.getState()).toBe(normal)
	expect(app.mixer.session).toBeNull()
})

test('ends a beat-match preview directly on the next row when that pair cannot beat-match', async () => {
	const app = setup()
	app.mixer.setEngine('native')
	app.mixer.setToggle('beatOnly', true)
	app.mixer.setToggle('fallbackFade', false)
	app.player.canSendSignal = () => true
	const skipTo = vi.fn(() => app.at(2, 0))
	app.player.skipTo = skipTo
	app.getAutoTransitionForTrackPair
		.mockResolvedValueOnce(recipe)
		.mockResolvedValue({ overlap: { ...recipe.overlap, isBeatmatched: false } })

	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3000)
	await advance(1600)
	expect(app.mixer.reason).toBe('Spotify could not beat-match this pair')
	app.sendSignal.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(0, 0)
	})

	app.at(1, 119700)
	await advance()

	expect(app.sendSignal).not.toHaveBeenCalledWith(
		'stop-automix-preview',
		'true'
	)
	expect(skipTo).not.toHaveBeenCalled()
	expect(app.play).toHaveBeenCalledExactlyOnceWith(
		{ uri: context },
		expect.anything(),
		{ skipTo: { uri: tracks[2].uri, uid: tracks[2].uid }, seekTo: 0 }
	)
	expect(app.player.getState()?.item).toEqual(tracks[2])
	expect(app.mixer.fade).toBeNull()
})

test.each(['accepted', 'delayed', 'slow', 'rejected'] as const)(
	'ends an Autoplay preview without rewinding the next song when direct skip is %s',
	async (outcome) => {
		const app = setup()
		const rows = tracks.map((track) => ({ ...track, provider: 'autoplay' }))
		app.getQueue.mockReturnValue({ current: rows[0], nextUp: rows.slice(1) })
		app.mixer.setEngine('native')
		app.mixer.setToggle('beatOnly', true)
		app.mixer.setToggle('fallbackFade', false)
		app.player.canSendSignal = () => true
		app.getAutoTransitionForTrackPair
			.mockResolvedValueOnce(recipe)
			.mockResolvedValue({
				overlap: { ...recipe.overlap, isBeatmatched: false },
			})
		const original = { item: rows[0], nextItems: rows.slice(1) }
		const skipTo = vi.fn(() => {
			if (
				outcome !== 'accepted' &&
				app.mixer.state()?.item?.provider === 'automix/preview'
			) {
				setTimeout(() => {
					app.stopPreview()
					app.at(0, 88500, original)
				}, 200)
				if (outcome === 'rejected') {
					return Promise.reject(new Error('preview still active'))
				}
				setTimeout(
					() => app.at(2, 120, { item: rows[2] }),
					outcome === 'slow' ? 1550 : 450
				)
				return
			}
			app.stopPreview()
			app.at(2, 0, { item: rows[2], isBuffering: true })
			setTimeout(() => app.at(2, 120, { item: rows[2] }), 250)
		})
		app.player.skipTo = skipTo
		app.at(0, 88000, original)
		await advance()
		app.at(0, 88500, original)
		await advance()
		const item = { ...rows[1], provider: 'automix/preview', uid: 'preview' }
		app.at(1, 3000, { item })
		await advance(1600)
		expect(app.mixer.reason).toBe('Spotify could not beat-match this pair')
		app.at(1, 119700, { item })
		await advance(1800)
		expect(app.sendSignal).not.toHaveBeenCalledWith(
			'stop-automix-preview',
			'true'
		)
		expect(skipTo).toHaveBeenCalledTimes(outcome === 'rejected' ? 2 : 1)
		expect(skipTo).toHaveBeenCalledWith(
			expect.objectContaining({ uid: rows[2].uid })
		)
		expect(app.seekTo).not.toHaveBeenCalled()
		expect(app.play).not.toHaveBeenCalled()
		expect(app.mixer.session).toBeNull()
		expect(app.mixer.state()?.item).toEqual(rows[2])
	}
)

test('Next resumes the original queue without replaying the playlist', async () => {
	const app = setup()
	app.player.canSendSignal = () => true
	const skipTo = vi.fn(() => {
		setTimeout(() => {
			app.stopPreview()
			app.at(1, 0)
		}, 200)
	})
	app.player.skipTo = skipTo
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(0, 90000, {
		item: {
			...tracks[0],
			uid: 'automix_preview_a_0',
			provider: 'automix/preview',
		},
	})
	const handback = app.player.skipToNext()
	await advance(100)
	await app.player.seekTo(6000)
	await app.player.skipToPrevious()
	expect(app.seekTo).not.toHaveBeenCalled()
	expect(app.player.getState()?.item).toMatchObject({
		uri: tracks[0].uri,
		provider: 'automix/preview',
	})
	await advance(200)
	await handback
	expect(app.sendSignal).not.toHaveBeenCalledWith(
		'stop-automix-preview',
		'true'
	)
	expect(skipTo).toHaveBeenCalledWith(tracks[1])
	expect(app.seekTo).not.toHaveBeenCalled()
	expect(app.play).not.toHaveBeenCalled()
	expect(app.mixer.upNext()).toEqual(tracks[2])
})

async function autoplayPreview() {
	const app = setup()
	const rows = tracks.map((row) => ({ ...row, provider: 'autoplay' }))
	const source = {
		context: { uri: 'spotify:track:seed' },
		sessionId: 'session',
	}
	const original = { ...source, item: rows[0], nextItems: rows.slice(1) }
	app.mixer.setEngine('native')
	app.mixer.setToggle('beatOnly', true)
	app.mixer.setToggle('fallbackFade', false)
	app.getAutoTransitionForTrackPair
		.mockResolvedValueOnce(recipe)
		.mockResolvedValue({
			overlap: { ...recipe.overlap, isBeatmatched: false },
		})
	app.getQueue.mockReturnValue({ current: rows[0], nextUp: rows.slice(1) })
	app.player.canSendSignal = () => true
	const skipTo = vi.fn((item: Track) => {
		app.stopPreview()
		app.at(2, 0, { ...source, item, isPaused: true, isBuffering: true })
	})
	app.player.skipTo = skipTo
	app.at(0, 88000, original)
	await advance()
	// Spotify keeps the original seek offset while the elapsed time grows.
	app.at(0, 187, { ...original, timestamp: Date.now() - (88500 - 187) })
	await advance()
	const preview = {
		...source,
		item: {
			...rows[1],
			uid: 'automix_preview_b_0',
			provider: 'automix/preview',
			metadata: { is_transition_preview: 'true' },
		},
		nextItems: rows,
		isPaused: false,
	}
	app.at(1, 60000, preview)
	await advance(1600)
	expect(app.mixer.upNext()).toEqual(rows[2])
	return { app, original, rows, skipTo, preview }
}

test.each([
	'paused',
	'buffering',
	'already playing',
	'back at the saved offset',
	'still flagged as a preview',
])(
	'media Next selects the next Autoplay row when the suspended song is %s',
	async (status) => {
		const { app, original, rows, skipTo } = await autoplayPreview()

		// MPRIS bypasses PlayerAPI.skipToNext. Spotify restores A with B and C
		// still in the queue, even though the listener has already heard B.
		if (status !== 'still flagged as a preview') app.stopPreview()
		app.at(0, 187, {
			...original,
			isPaused: status === 'paused',
			isBuffering: status !== 'back at the saved offset',
		})
		if (status === 'still flagged as a preview') {
			await advance()
			app.stopPreview()
		}
		if (status === 'already playing') {
			// Buffering can end between two mixer ticks.
			app.events.emit('update', app.player.getState())
			app.at(0, 327, { ...original, isPaused: false, isBuffering: false })
			app.events.emit('update', app.player.getState())
		}
		await advance(800)

		expect(skipTo).toHaveBeenCalledExactlyOnceWith(rows[2])
		expect(app.player.getState()).toMatchObject({
			item: rows[2],
			isPaused: false,
		})
		expect(app.resume).toHaveBeenCalledOnce()
		expect(app.skipToNext).not.toHaveBeenCalled()
		expect(app.play).not.toHaveBeenCalled()
		expect(app.mixer.session).toBeNull()
	}
)

test.each([
	'paused preview',
	'pause event between ticks',
	'new session',
	'different context',
	'different row',
	'missing target',
	'ordinary playback',
])('does not infer media Next after %s', async (change) => {
	const { app, original, rows, skipTo, preview } = await autoplayPreview()
	if (change === 'paused preview' || change === 'pause event between ticks') {
		app.at(1, 62000, { ...preview, isPaused: true })
		if (change === 'paused preview') await advance()
		else app.events.emit('update', app.player.getState())
	}
	app.stopPreview()
	app.at(0, change === 'ordinary playback' ? 12000 : 187, {
		...original,
		isPaused: change !== 'ordinary playback',
		isBuffering: change !== 'ordinary playback',
		...(change === 'new session' && { sessionId: 'other' }),
		...(change === 'different context' && {
			context: { uri: 'spotify:track:other' },
		}),
		...(change === 'different row' && {
			item: { ...rows[0], uid: 'another-a' },
		}),
		...(change === 'missing target' && {
			nextItems: [rows[1], { ...rows[2], uid: 'another-c' }],
		}),
	})
	await advance(2000)
	expect(skipTo).not.toHaveBeenCalled()
	expect(app.resume).not.toHaveBeenCalled()
	expect(app.play).not.toHaveBeenCalled()
})

test('Next leaves the suspended Autoplay song even when it stays paused and buffering at the start', async () => {
	const { app, original, rows, skipTo } = await autoplayPreview()
	skipTo.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(0, 187, { ...original, isPaused: true, isBuffering: true })
	})

	const next = app.player.skipToNext()
	await advance(4700)
	await next

	expect(skipTo.mock.calls).toEqual([[rows[2]], [rows[2]]])
	expect(app.player.getState()).toMatchObject({
		item: rows[2],
		isPaused: false,
	})
	expect(app.resume).toHaveBeenCalledOnce()
	expect(app.skipToNext).not.toHaveBeenCalled()
	expect(app.play).not.toHaveBeenCalled()
	expect(app.mixer.session).toBeNull()
})

async function incomingPreview() {
	const app = setup()
	app.player.canSendSignal = () => true
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 12000, {
		context: { uri: 'spotify:mixing:preview' },
		item: {
			...tracks[1],
			uid: 'automix_preview_b_0',
			provider: 'automix/preview',
			metadata: { is_transition_preview: 'true' },
		},
		isPaused: false,
	})
	app.events.emit('update', app.player.getState())
	await advance(1600)
	expect(app.mixer.session?.index).toBe(1)
	expect(app.mixer.upNext()).toEqual(tracks[2])
	return app
}

test.each(['preview', 'suspended row'])(
	'Next recovers when Spotify accepts the skip but pauses the %s',
	async (stalled) => {
		const app = await incomingPreview()
		const restore = () => {
			app.stopPreview()
			app.at(0, 88500, { isPaused: true })
		}
		app.sendSignal.mockImplementationOnce(restore)
		const skipTo = vi.fn(() => app.at(2, 0, { isPaused: false }))
		skipTo.mockImplementationOnce(() => {
			if (stalled === 'suspended row') return restore()
			app.at(1, 13600, { ...app.mixer.state(), isPaused: true })
		})
		app.player.skipTo = skipTo

		const next = app.player.skipToNext()
		await advance(4600)
		await next

		expect(app.player.getState()).toMatchObject({
			item: tracks[2],
			isPaused: false,
		})
		expect(skipTo.mock.calls).toEqual([[tracks[2]], [tracks[2]]])
		expect(app.skipToNext).not.toHaveBeenCalled()
		expect(app.resume).not.toHaveBeenCalled()
		expect(app.play).not.toHaveBeenCalled()
		expect(app.mixer.session).toBeNull()
	}
)

test.each([false, true])(
	'Next resumes only an unintended pause on the selected song (user paused: %s)',
	async (userPaused) => {
		const app = await incomingPreview()
		const skipTo = vi.fn(() => {
			app.stopPreview()
			app.at(2, 0, { isBuffering: true })
			setTimeout(() => app.at(2, 0, { isPaused: true }), 300)
		})
		app.player.skipTo = skipTo

		const next = app.player.skipToNext()
		await advance(100)
		if (userPaused) app.player.pause()
		await advance(300)
		await next

		expect(app.player.getState()).toMatchObject({
			item: tracks[2],
			isPaused: userPaused,
		})
		expect(app.resume).toHaveBeenCalledTimes(userPaused ? 0 : 1)
		expect(skipTo).toHaveBeenCalledExactlyOnceWith(tracks[2])
		expect(app.skipToNext).not.toHaveBeenCalled()
		expect(app.play).not.toHaveBeenCalled()
	}
)

test.each([false, true])(
	'Next waits through a transient paused rollback (buffering: %s)',
	async (isBuffering) => {
		const app = await incomingPreview()
		const skipTo = vi.fn(() => {
			app.stopPreview()
			app.at(0, 88500, { isPaused: true, isBuffering })
			setTimeout(() => app.at(2, 200), isBuffering ? 1800 : 500)
		})
		app.player.skipTo = skipTo

		const next = app.player.skipToNext()
		await advance(2000)
		await next

		expect(app.player.getState()?.item).toEqual(tracks[2])
		expect(skipTo).toHaveBeenCalledExactlyOnceWith(tracks[2])
		expect(app.resume).not.toHaveBeenCalled()
		expect(app.seekTo).not.toHaveBeenCalled()
		expect(app.play).not.toHaveBeenCalled()
	}
)

test.each(['paused preview', 'paused original song', 'different playlist'])(
	'Next respects a later playback change on timeout (%s)',
	async (interruption) => {
		const app = await incomingPreview()
		const mixingAPI = app.spicetify.Platform.PlaylistMixingAPI
		if (!mixingAPI) throw new Error('Missing test mixing API')
		// Spotify's preview cleanup can resume the player after the preview closes.
		mixingAPI.cleanupTransitionPreview = app.resume
		const skipTo = vi.fn(() => {
			if (interruption === 'paused preview') {
				return app.at(1, 13600, { ...app.mixer.state(), isPaused: true })
			}
			app.stopPreview()
			app.at(0, 88500, {
				context: {
					uri:
						interruption === 'different playlist'
							? 'spotify:playlist:other'
							: context,
				},
				isPaused: true,
			})
		})
		app.player.skipTo = skipTo
		const next = app.player.skipToNext()
		await advance(100)
		if (interruption !== 'different playlist') app.player.pause()
		await advance(4600)
		await next

		expect(app.player.getState()?.isPaused).toBe(true)
		expect(app.mixer.session?.index).toBe(
			interruption === 'paused preview' ? 1 : undefined
		)
		expect(skipTo).toHaveBeenCalledExactlyOnceWith(tracks[2])
		expect(app.resume).not.toHaveBeenCalled()
		expect(app.play).not.toHaveBeenCalled()
	}
)

test.each([false, true])(
	'queue play selects the requested duplicate past the next song (paused: %s)',
	async (isPaused) => {
		const app = setup()
		const duplicate = { ...tracks[1], uid: 'later-b' }
		const nextItems = [...tracks.slice(1), duplicate]
		app.player.canSendSignal = () => true
		const skipTo = vi.fn((item: Track) => {
			app.stopPreview()
			app.at(1, 120, { item })
		})
		app.player.skipTo = skipTo
		app.at(0, 88000, { nextItems })
		await advance()
		app.at(0, 88500, { nextItems })
		await advance()
		app.at(1, 3200, {
			isPaused,
			item: { ...tracks[1], provider: 'automix/preview' },
		})
		await advance(1600)

		await app.player.skipToNext({ uri: duplicate.uri, uid: duplicate.uid })

		expect(skipTo).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining(duplicate)
		)
		expect(app.player.getState()?.item).toMatchObject(duplicate)
		expect(app.sendSignal).not.toHaveBeenCalledWith(
			'stop-automix-preview',
			'true'
		)
		expect(app.pause).not.toHaveBeenCalled()
		expect(app.seekTo).not.toHaveBeenCalled()
		expect(app.play).not.toHaveBeenCalled()
	}
)

test('forwards a queue selection outside the preview snapshot to Spotify', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	const selection = { uri: tracks[1].uri, uid: 'outside' }
	await app.player.skipToNext(selection)
	expect(app.skipToNext).toHaveBeenCalledExactlyOnceWith(selection)
	expect(app.play).not.toHaveBeenCalled()
	expect(app.mixer.session).toBeNull()
})

test('a delayed queue skip does not reopen the playlist or rewind the target', async () => {
	const app = setup()
	app.player.canSendSignal = () => true
	const skipTo = vi.fn(() => {
		app.stopPreview()
		app.at(1, 0, { isBuffering: true })
		setTimeout(() => app.at(1, 650), 1600)
	})
	app.player.skipTo = skipTo
	await advance()
	app.at(0, 88500)
	await advance()
	const next = app.player.skipToNext()
	await advance(1800)
	await next
	expect(skipTo).toHaveBeenCalledOnce()
	expect(app.play).not.toHaveBeenCalled()
	expect(app.seekTo).not.toHaveBeenCalled()
})

test('the latest queue click during a slow handoff wins without a stale pause', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(0, 89000, { isPaused: true })
	app.play.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(1, 0, { isBuffering: true })
		setTimeout(() => app.at(1, 180), 1400)
	})
	const next = app.player.skipToNext()
	await advance(200)
	const first = app.player.skipToNext({ uri: tracks[1].uri, uid: 'other' })
	const selection = { uri: tracks[2].uri, uid: tracks[2].uid }
	const last = app.player.skipToNext(selection)
	await advance(1400)
	await Promise.all([next, first, last])
	expect(app.skipToNext).toHaveBeenCalledExactlyOnceWith(selection)
	expect(app.player.getState()?.item).toMatchObject(tracks[2])
	expect(app.pause).not.toHaveBeenCalled()
	expect(app.seekTo).not.toHaveBeenCalled()
})

test('a late playlist update does not rewind the first second of a new song', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	app.play.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(1, 750)
	})
	await app.player.skipToNext()
	expect(app.seekTo).not.toHaveBeenCalled()
})

test('queue play accepts a null UID and bypasses local mix order', async () => {
	const app = setup()
	await app.mixer.playLocalMix({
		context,
		queue: [tracks[0], tracks[2], tracks[1]],
		recipes: [null, null],
	})
	const selection = { uri: tracks[1].uri, uid: null }
	await app.player.skipToNext(selection)
	expect(app.skipToNext).toHaveBeenCalledExactlyOnceWith(selection)
	expect(app.mixer.localMix).toBeUndefined()
})

test('a paused scrub opens the preview row paused even if Spotify keeps reporting buffering', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3200, { isPaused: true })
	app.play.mockImplementationOnce((_, __, options) => {
		app.stopPreview()
		app.at(1, options?.seekTo ?? 0, {
			isPaused: options?.paused,
			isBuffering: true,
		})
	})
	await app.player.seekTo(42000)
	expect(app.player.getState()).toMatchObject({
		item: tracks[1],
		positionAsOfTimestamp: 42000,
		isPaused: true,
	})
	expect(app.pause).not.toHaveBeenCalled()
	expect(app.seekTo).not.toHaveBeenCalled()
	expect(app.mixer.session).toBeNull()
})

test('a paused scrub waits for slow buffering and restores pause on the requested song', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3200, { isPaused: true })
	app.play.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(1, 0, { isBuffering: true })
		setTimeout(() => app.at(1, 0), 1550)
	})
	const seek = app.player.seekTo(17000)
	await advance(1200)
	expect(app.pause).not.toHaveBeenCalled()
	expect(app.seekTo).not.toHaveBeenCalled()
	await advance(500)
	await seek
	expect(app.seekTo).toHaveBeenCalledExactlyOnceWith(17000)
	expect(app.pause).toHaveBeenCalledOnce()
})

test('does not advance a buffering preview based on elapsed wall time', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3200)
	await advance(1600)
	app.at(1, 119700, { isBuffering: true })
	await advance(1500)
	expect(app.play).not.toHaveBeenCalled()
	expect(app.mixer.session?.index).toBe(1)
})

test.each([0, 42000])(
	'restores the outgoing playlist row directly at %i ms without replaying old audio',
	async (ms) => {
		const app = setup()
		app.player.canSendSignal = () => true
		app.player.skipTo = vi.fn()
		await advance()
		app.at(0, 88500)
		await advance()
		app.play.mockImplementationOnce((_, __, options) => {
			app.stopPreview()
			app.at(0, 0, { isBuffering: true })
			setTimeout(() => app.at(0, (options?.seekTo ?? 0) + 800), 900)
		})
		const command = ms ? app.player.seekTo(ms) : app.player.skipToPrevious()
		await advance(1000)
		await command
		expect(app.play).toHaveBeenCalledExactlyOnceWith(
			{ uri: context },
			expect.anything(),
			{ skipTo: { uri: tracks[0].uri, uid: tracks[0].uid }, seekTo: ms }
		)
		expect(app.sendSignal).not.toHaveBeenCalledWith(
			'stop-automix-preview',
			'true'
		)
		expect(app.seekTo).not.toHaveBeenCalled()
	}
)

test('seeking the incoming track restores it directly without exposing the outgoing queue', async () => {
	const app = setup()
	app.player.canSendSignal = () => true
	const skipTo = vi.fn(() => app.at(1, 0))
	app.player.skipTo = skipTo
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3000, {
		item: {
			...tracks[1],
			uid: 'automix_preview_b_0',
			provider: 'automix/preview',
		},
	})
	app.sendSignal.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(0, 90000)
	})

	await app.player.seekTo(40000)
	expect(app.sendSignal).not.toHaveBeenCalledWith(
		'stop-automix-preview',
		'true'
	)
	expect(skipTo).not.toHaveBeenCalled()
	expect(app.seekTo).not.toHaveBeenCalled()
	expect(app.play).toHaveBeenCalledWith({ uri: context }, expect.anything(), {
		skipTo: { uri: tracks[1].uri, uid: tracks[1].uid },
		seekTo: 40000,
	})
	expect(app.player.getState()).toMatchObject({
		item: tracks[1],
		nextItems: [tracks[2]],
		positionAsOfTimestamp: 40000,
	})
})

test('scrubbing seeks again after the incoming track buffers if Spotify ignores the start position', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3000)
	app.play.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(1, 0, { isBuffering: true })
		setTimeout(() => app.at(1, 0), 200)
	})

	const seek = app.player.seekTo(40000)
	await advance(100)
	expect(app.seekTo).not.toHaveBeenCalled()
	await advance(200)
	await seek
	expect(app.seekTo).toHaveBeenCalledExactlyOnceWith(40000)
	expect(app.player.getState()).toMatchObject({
		item: tracks[1],
		positionAsOfTimestamp: 40000,
	})
})

test('scrubbing the outgoing track retries with play if seeking after preview stop fails', async () => {
	const app = setup()
	app.player.canSendSignal = () => true
	app.player.skipTo = vi.fn()
	app.getQueue.mockReturnValue({
		nextUp: [tracks[1], { ...tracks[2], provider: 'queue' }],
	})
	await advance()
	app.at(0, 88500, {
		nextItems: [tracks[1], { ...tracks[2], provider: 'queue' }],
	})
	await advance()
	app.sendSignal.mockImplementationOnce(() => {
		app.stopPreview()
		app.at(0, 90000)
	})
	app.seekTo.mockRejectedValueOnce(new Error('seek unavailable'))

	await app.player.seekTo(40000)

	expect(app.sendSignal).toHaveBeenCalledWith('stop-automix-preview', 'true')
	expect(app.seekTo).toHaveBeenCalledExactlyOnceWith(40000)
	expect(app.play).toHaveBeenCalledExactlyOnceWith(
		{ uri: context },
		expect.anything(),
		{ skipTo: { uri: tracks[0].uri, uid: tracks[0].uid }, seekTo: 40000 }
	)
	expect(app.player.getState()?.positionAsOfTimestamp).toBe(40000)
})

test.each(['native', 'auto'] as const)(
	'%s restores the playlist and notifies when Spotify activates a preview late',
	async (engine) => {
		const playableUri = 'spotify:track:regional-b'
		const app = setup({
			previewWorks: false,
			overlap: { ...recipe.overlap, trackBPlayableUri: playableUri },
		})
		const notify = vi.fn()
		app.spicetify.showNotification = notify
		app.mixer.setEngine(engine)
		await advance()
		app.at(0, 88500)
		await advance(2400)
		expect(app.mixer.session).toBeNull()

		const item = {
			...tracks[1],
			uri: playableUri,
			provider: 'automix/preview',
			uid: 'automix_preview_b_0',
			metadata: { is_transition_preview: 'true' },
		}
		const queue = { current: item, nextUp: tracks }
		app.events.emit('queue_update', queue)
		expect(app.emit).toHaveBeenLastCalledWith('queue_update', {
			...queue,
			nextUp: [tracks[2]],
		})
		app.events.emit('update', {
			item,
			context: { uri: 'spotify:mixing:preview' },
			nextItems: tracks,
			duration: 120000,
			positionAsOfTimestamp: 3000,
			timestamp: Date.now(),
		} satisfies PlaybackState)
		await advance(1000)
		expect(app.player.getState()).toMatchObject({
			context: { uri: context },
			item: tracks[1],
		})
		expect(app.mixer.upNext()).toEqual(tracks[2])
		expect(app.mixer.stats.mixes).toBe(1)
		expect(app.mixer.nativeState.failures).toBe(0)
		expect(notify).toHaveBeenCalledWith(
			expect.stringContaining('Mixing into B'),
			false
		)
		expect(app.play).not.toHaveBeenCalled()
		await app.player.seekTo(120000)
		expect(app.play).toHaveBeenCalledWith({ uri: context }, expect.anything(), {
			skipTo: { uri: tracks[1].uri, uid: tracks[1].uid },
			seekTo: 120000,
		})
	}
)

test.each([
	{ previewContext: 'spotify:mixing:preview', differentRequest: true },
	{ previewContext: 'spotify:playlist:another', differentRequest: false },
])(
	'leaves an unrelated late preview in $previewContext under Spotify control',
	async ({ previewContext, differentRequest }) => {
		const app = setup({ previewWorks: false })
		app.mixer.setEngine('native')
		await advance()
		app.at(0, 88500)
		await advance(2400)
		expect(app.mixer.session).toBeNull()

		const item = {
			...tracks[1],
			provider: 'automix/preview',
			uid: 'automix_preview_b_0',
			metadata: { is_transition_preview: 'true' },
		}
		if (differentRequest) {
			await app.playTransitionPreview(
				recipe,
				'spotify:playlist:another',
				tracks[0].uri,
				tracks[1].uri
			)
			const queue = { current: item, nextUp: tracks }
			app.events.emit('queue_update', queue)
			expect(app.emit).toHaveBeenLastCalledWith('queue_update', queue)
		}
		app.at(1, 3000, { item, context: { uri: previewContext } })
		const preview = app.player.getState()
		app.events.emit('update', preview)
		expect(app.player.getState()).toBe(preview)
		expect(app.mixer.session).toBeNull()
		await app.player.skipToNext()
		expect(app.play).not.toHaveBeenCalled()
		expect(app.skipToNext).toHaveBeenCalledOnce()
	}
)

test('Auto falls back when Spotify ignores the preview and cancels a fade on seek', async () => {
	const app = setup({ previewWorks: false })
	await advance()
	app.at(0, 88500)
	await advance(1900)
	expect(app.mixer.nativeState.broken).toBe(false)
	expect(app.mixer.fade).toBeNull()
	await advance(500)
	expect(app.mixer.nativeState).toMatchObject({ broken: false, failures: 1 })
	expect(app.mixer.fade?.phase).toBe('out')
	expect(app.volume).toBeLessThan(0.8)

	app.player.seekTo(110000)
	await advance()
	expect(app.volume).toBe(0.8)
	expect(app.mixer.fade).toBeNull()
	expect(app.mixer.stats.mixes).toBe(0)
})

async function rejectPreview(app: ReturnType<typeof setup>, index: number) {
	app.at(index, 1000)
	await advance()
	expect(app.mixer.plan?.mode).toBe('native')
	app.playTransitionPreview.mockRejectedValueOnce(new Error('preview failed'))
	app.at(index, 88500)
	await advance()
	expect(app.mixer.fade?.phase).toBe('out')
	await app.player.seekTo(1000)
	await advance(450)
	expect(app.mixer.plan?.mode).toBe('fade')
}

test('a failed pair keeps its fallback while the next pair can beat-match and reset the count', async () => {
	const app = setup()
	app.mixer.setToggle('fallbackFade', false)
	await rejectPreview(app, 0)
	expect(app.mixer.usesNativeEngine).toBe(true)
	expect(app.mixer.nativeState.failures).toBe(1)
	expect(app.storage.has('boxsmix:native')).toBe(false)
	app.at(0, 88500)
	await advance()
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
	expect(app.mixer.fade?.phase).toBe('out')
	await app.player.seekTo(1000)
	app.at(1, 1000)
	await advance(500)
	expect(app.mixer.plan?.mode).toBe('native')
	app.at(1, 88500)
	await advance()
	expect(app.mixer.nativeState.failures).toBe(1)
	app.at(2, 3000)
	await advance(1600)
	expect(app.mixer.nativeState.failures).toBe(0)
	expect(app.mixer.stats.beatmatched).toBe(1)
})

test.each(['success', 'failure'])(
	'Auto pauses after three failures and retries an already planned pair after one minute (%s)',
	async (outcome) => {
		const app = setup()
		await rejectPreview(app, 0)
		await rejectPreview(app, 1)
		expect(app.mixer.usesNativeEngine).toBe(true)
		await rejectPreview(app, 0)
		expect(app.mixer.nativeState).toMatchObject({ broken: true, failures: 3 })
		expect(app.mixer.engine).toContain('retry automatically')
		const deadline = app.mixer.nativeState.retryAt
		expect(deadline - Date.now()).toBe(59_500)
		app.at(1, 1000)
		await advance(59_450)
		expect(app.mixer.plan?.mode).toBe('fade')
		expect(app.mixer.usesNativeEngine).toBe(false)
		expect(app.playTransitionPreview).toHaveBeenCalledTimes(3)
		await advance(100)
		expect(app.mixer.usesNativeEngine).toBe(true)
		expect(app.mixer.plan?.mode).toBe('native')
		if (outcome === 'failure') {
			app.playTransitionPreview.mockRejectedValueOnce(
				new Error('still unavailable')
			)
		}
		app.at(1, 88500)
		await advance()
		expect(app.playTransitionPreview).toHaveBeenCalledTimes(4)
		if (outcome === 'failure') {
			expect(app.mixer.fade?.phase).toBe('out')
			expect(app.mixer.usesNativeEngine).toBe(false)
			expect(app.mixer.nativeState.retryAt).toBeGreaterThan(deadline + 59_000)
			return
		}
		app.at(2, 3000)
		await advance(1600)
		expect(app.mixer.nativeState).toMatchObject({ failures: 0, retryAt: 0 })
		expect(app.mixer.stats.beatmatched).toBe(1)
	}
)

test('a legacy permanent failure never disables native playback on restart', async () => {
	const legacy = new Map([
		['boxsmix:native', JSON.stringify({ broken: true, account: 'premium' })],
	])
	const app = setup({ legacy })
	await advance()
	expect(app.mixer.plan?.mode).toBe('native')
	expect(app.mixer.nativeState.failures).toBe(0)
})

test('missing preview support stays on Smooth fade without scheduling retries', async () => {
	const app = setup({ nativeAvailable: false })
	await advance(61_000)
	expect(app.mixer.engine).toContain('unavailable in this Spotify build')
	expect(app.mixer.usesNativeEngine).toBe(false)
	expect(app.mixer.nativeState).toMatchObject({ failures: 0, retryAt: 0 })
	expect(app.mixer.plan?.mode).toBe('fade')
	app.mixer.setEngine('native')
	await advance()
	expect(app.mixer.plan).toBeNull()
	expect(app.playTransitionPreview).not.toHaveBeenCalled()
})

test('a failed chained preview returns to the playing row for its fallback fade', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3000)
	await advance(1600)
	app.playTransitionPreview.mockRejectedValueOnce(new Error('rejected chain'))
	app.at(1, 88500)
	await advance(400)
	expect(app.mixer.session).toBeNull()
	expect(app.mixer.fade?.plan).toMatchObject({ from: tracks[1], to: tracks[2] })
	expect(app.mixer.nativeState.failures).toBe(1)
	expect(app.playTransitionPreview).toHaveBeenCalledTimes(2)
})

test('a failed native preview does not fade in Beat-match only mode', async () => {
	const app = setup({ previewWorks: false })
	app.mixer.setEngine('native')
	await advance()
	app.at(0, 88500)
	await advance(2600)
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
	expect(app.mixer.nativeState.failures).toBe(0)
	expect(app.mixer.fade).toBeNull()
	expect(app.volume).toBe(0.8)
})

test('manual volume changes take over an active fade', async () => {
	const app = setup({ account: 'free' })
	await advance()
	app.at(0, 90500)
	await advance()
	app.volume = 0.3
	await advance(250)
	expect(app.mixer.fade).toBeNull()
	expect(app.volume).toBe(0.3)
	expect(app.storage.has('boxsmix:restoreVol')).toBe(false)
})

test('repeat-one and tempo filters block a plan and skipping can be undone', async () => {
	const app = setup()
	await advance()
	app.mixer.setNumber('maxTempo', 2)
	await advance()
	expect(app.mixer.plan).toBeNull()
	expect(app.mixer.reason).toContain('exceeds your 2% limit')

	app.mixer.setNumber('maxTempo', 0)
	app.at(0, 1000, { repeat: 2 })
	await advance()
	expect(app.mixer.plan).toBeNull()
	expect(app.mixer.reason).toBe('Repeat-one is on')

	app.at(0, 1000)
	await advance()
	expect(app.mixer.skipMix()).toBe(true)
	await advance()
	expect(app.mixer.plan).toBeNull()
	expect(app.mixer.canUndoSkip).toBe(true)
	app.mixer.unskipMix()
	await advance()
	expect(app.mixer.plan?.mode).toBe('native')
	expect(app.mixer.mixNow()).toBe(true)
	expect(app.seekTo).toHaveBeenCalledWith(86000)
})

test('imports DJ Mix settings and pre-v0.5 history, and restores interrupted fade volume', async () => {
	const oldHistory = [
		{
			at: Date.now(),
			from: 'Old A',
			to: 'Old B',
			beat: true,
			bpmA: 125,
			bpmB: 120,
			tempo: 2,
			overlapMs: 8000,
		},
	]
	const app = setup({
		legacy: new Map([
			['djmix:v2', '{"enabled":false,"maxTempo":4}'],
			['djmix:history', JSON.stringify(oldHistory)],
			[
				'djmix:stats',
				'{"mixes":1,"beatmatched":1,"tempoSum":2,"overlapMs":8000}',
			],
			['djmix:restoreVol', JSON.stringify({ v: 0.65, at: Date.now() })],
		]),
	})
	expect(app.mixer.settings).toMatchObject({
		enabled: false,
		maxTempo: 4,
		engine: 'auto',
		fadeSec: 6,
	})
	expect(app.mixer.history).toEqual(oldHistory)
	expect(app.mixer.stats).toMatchObject({ mixes: 1, fades: 0 })
	expect(app.storage.has('boxsmix:v2')).toBe(true)
	expect(app.storage.has('djmix:v2')).toBe(true)
	await advance(1600)
	expect(app.volume).toBe(0.65)
	expect(app.storage.has('djmix:restoreVol')).toBe(false)
	expect(app.storage.has('boxsmix:restoreVol')).toBe(false)
})

test('patches just the two preview position fields and rejects a truncated payload', () => {
	const other = [0x12, 2, 7, 8, 0x3d, 0, 1, 2, 3]
	const original = [0x28, 3, 0x30, 1, ...other]
	const binary = (bytes: Array<number>) => btoa(String.fromCharCode(...bytes))
	expect(patchStartPosition(binary(original), 300)).toBe(
		binary([0x28, 0xac, 2, 0x30, 0, ...other])
	)
	expect(patchStartPosition(binary(original.slice(0, -1)), 300)).toBeNull()
	expect(patchStartPosition('invalid payload', 300)).toBeNull()
})

test('reports when the beat-match controls apply', async () => {
	const { mixer } = setup()
	await advance()
	expect(mixer.usesNativeEngine).toBe(true)

	mixer.setToggle('fallbackFade', false)
	expect(mixer.usesNativeEngine).toBe(true)

	mixer.setEngine('native')
	expect(mixer.usesNativeEngine).toBe(true)

	mixer.setEngine('fade')
	expect(mixer.usesNativeEngine).toBe(false)
	expect(mixer.settings.fallbackFade).toBe(false)
})

test('restores upstream defaults and persists them without clearing history', async () => {
	const app = setup()
	await advance()
	expect(app.mixer.hasCustomSettings).toBe(false)
	app.mixer.setToggle('vinyl', true)
	expect(app.mixer.hasCustomSettings).toBe(true)
	app.mixer.setToggle('vinyl', false)
	app.mixer.setToggle('marker', false)
	expect(app.mixer.hasCustomSettings).toBe(true)
	app.mixer.setToggle('marker', true)
	expect(app.mixer.hasCustomSettings).toBe(false)
	app.mixer.setToggle('enabled', false)
	app.mixer.setEngine('fade')
	app.mixer.setNumber('fadeSec', 12)
	app.mixer.setNumber('maxTempo', 4)
	app.mixer.stats.mixes = 5

	app.mixer.resetSettings()

	const defaults = {
		enabled: true,
		notify: true,
		island: false,
		marker: true,
		vinyl: false,
		beatOnly: false,
		maxTempo: 0,
		mixBars: 0,
		engine: 'auto',
		fadeSec: 6,
		smartEntry: true,
		manualQueue: true,
		autoplay: true,
		replanQueue: true,
		fallbackFade: true,
	}
	expect(app.mixer.hasCustomSettings).toBe(false)
	expect(app.mixer.settings).toEqual(defaults)
	expect(app.storage.get('boxsmix:v2')).toBe(JSON.stringify(defaults))
	expect(app.mixer.stats.mixes).toBe(5)
	await advance()
	expect(app.mixer.plan?.mode).toBe('native')
})

test.each([0.5, 1])(
	'Smooth fade restores %s volume with delayed Spotify updates',
	async (initial) => {
		const app = setup({ volumeDelay: 450 })
		app.volume = initial
		app.mixer.setEngine('fade')
		await advance()
		app.at(0, 88000)
		await advance()
		app.at(0, 93000)
		await advance(1450)
		expect(app.skipToNext).toHaveBeenCalledOnce()
		expect(app.volume).toBeGreaterThan(0)
		await advance(4000)
		expect(app.volume).toBe(initial)
		expect(app.mixer.fade).toBeNull()
		expect(app.mixer.stats.fades).toBe(1)
		expect(app.storage.has('boxsmix:restoreVol')).toBe(false)
	}
)

test('Smooth fade restores volume if the incoming track is paused', async () => {
	const app = setup()
	app.volume = 0.5
	app.mixer.setEngine('fade')
	await advance()
	app.at(0, 88000)
	await advance()
	app.at(0, 94000)
	await advance()
	expect(app.volume).toBeGreaterThan(0)
	app.at(1, 0, { isPaused: true })
	await advance(450)
	expect(app.volume).toBe(0.5)
	expect(app.mixer.fade).toBeNull()
})

test('replans the current track after changing engine, fade length, and tempo limit', async () => {
	const app = setup()
	await advance()
	expect(app.mixer.livePlan()).toMatchObject({ mode: 'native' })

	app.mixer.setEngine('fade')
	await advance()
	expect(app.mixer.livePlan()).toMatchObject({ mode: 'fade', fadeStart: 88000 })

	app.mixer.setNumber('fadeSec', 3)
	await advance()
	expect(app.mixer.livePlan()).toMatchObject({
		mode: 'fade',
		fadeStart: 90000,
		cutAt: 93000,
	})

	app.mixer.setEngine('native')
	app.mixer.setNumber('maxTempo', 2)
	await advance()
	expect(app.mixer.livePlan()).toBeNull()
	expect(app.getAutoTransitionForTrackPair).toHaveBeenCalledOnce()
})

function ranked(bars: number, computedScore: number, speedB: number) {
	return {
		overlap: {
			...recipe.overlap,
			startAMs: 101000 - bars * 2000,
			startBMs: bars * 500,
			durationMs: bars * 2000,
			durationBars: bars,
			speedB,
		},
		computedScore,
		rankedPresets: [{ preset: { id: bars } }],
	}
}

function addRankedClient(
	app: ReturnType<typeof setup>,
	...rankedTransitions: Array<TransitionCandidate>
) {
	const api = app.spicetify.Platform.PlaylistMixingAPI
	if (!api) throw new Error('Missing test mixing API')
	const getComputedTransitions = vi.fn<
		NonNullable<MixingAPI['_automixClient']>['getComputedTransitions']
	>(() => Promise.resolve({ computedTransitions: [{ rankedTransitions }] }))
	api._automixClient = { getComputedTransitions }
	return getComputedTransitions
}

test('native playback prefers a matching Spotify recipe and reselects from cache when filters change', async () => {
	const app = setup()
	const longest = ranked(16, 4, 1.04)
	const middle = ranked(8, 3.8, 1.01)
	const short = ranked(4, 3.5, 1.02)
	const lookup = addRankedClient(app, longest, middle, short)
	app.mixer.setNumber('mixBars', 16)
	await advance()
	expect(app.mixer.livePlan()?.overlap).toMatchObject(longest.overlap)
	app.mixer.setNumber('maxTempo', 2)
	await advance()
	expect(app.mixer.livePlan()?.overlap).toMatchObject(middle.overlap)
	expect(lookup).toHaveBeenCalledExactlyOnceWith({
		trackPairs: [
			{
				trackAUri: tracks[0].uri,
				trackBUri: tracks[1].uri,
				itemSpeedA: 1,
				itemSpeedB: 1,
			},
		],
	})
	expect(app.getAutoTransitionForTrackPair).not.toHaveBeenCalled()

	app.at(0, 83500)
	await advance()
	expect(app.playTransitionPreview).toHaveBeenCalledExactlyOnceWith(
		{
			overlap: {
				...middle.overlap,
				trackAUri: tracks[0].uri,
				trackBUri: tracks[1].uri,
				trackARowId: 'a',
				trackBRowId: 'b',
				itemSpeedA: 1,
				itemSpeedB: 1,
			},
			preset: { id: 8 },
			isOverlapOverride: true,
			isPresetIdOverride: true,
		},
		context,
		tracks[0].uri,
		tracks[1].uri
	)
	expect(middle).toEqual(ranked(8, 3.8, 1.01))
})

test('Auto excludes crossfades and rejects the pair without a fade when all recipes exceed the limit', async () => {
	const app = setup()
	const crossfade = ranked(4, 4, 1)
	crossfade.overlap.isBeatmatched = false
	addRankedClient(app, crossfade, ranked(8, 3.8, 0.96))
	app.mixer.setToggle('beatOnly', true)
	await advance()
	expect(app.mixer.plan?.overlap?.speedB).toBe(0.96)
	app.mixer.setNumber('maxTempo', 2)
	await advance()
	expect(app.mixer.plan).toBeNull()
	expect(app.mixer.reason).toContain('exceeds your 2% limit')
	app.mixer.setToggle('beatOnly', false)
	await advance()
	expect(app.mixer.plan?.overlap?.isBeatmatched).toBe(false)
})

test('uses the automatic recipe unchanged before resizing when no good native length matches', async () => {
	const overlap = { ...recipe.overlap, durationBars: 4 }
	const app = setup({ overlap })
	addRankedClient(app, ranked(2, 4, 1), ranked(8, 2.4, 1.01))
	app.mixer.setNumber('mixBars', 8)
	app.at(0, 1000, { nextItems: [{ ...tracks[1], duration: 120000 }] })
	await advance()
	expect(app.getAutoTransitionForTrackPair).toHaveBeenCalledOnce()
	expect(app.mixer.livePlan()?.overlap).toBe(overlap)
})

test.each(['empty', 'failure', 'timeout'] as const)(
	'keeps legacy safe resizing when the ranked lookup returns %s',
	async (outcome) => {
		const app = setup({ overlap: { ...recipe.overlap, durationBars: 4 } })
		const lookup = addRankedClient(app)
		if (outcome === 'failure') {
			lookup.mockRejectedValueOnce(new Error('unavailable'))
		}
		if (outcome === 'timeout') {
			lookup.mockImplementationOnce(async () => {
				await new Promise((resolve) => setTimeout(resolve, 900))
				return {
					computedTransitions: [{ rankedTransitions: [ranked(2, 4, 1)] }],
				}
			})
		}
		app.mixer.setNumber('mixBars', 2)
		await advance(1000)
		expect(app.mixer.livePlan()?.overlap).toMatchObject({
			startAMs: recipe.overlap.startAMs,
			durationBars: 2,
			durationMs: 4000,
		})
		expect(app.getAutoTransitionForTrackPair).toHaveBeenCalledOnce()
		expect(app.mixer.nativeState.broken).toBe(false)
	}
)

test('a stale ranking cannot delay or replace a new queue pair', async () => {
	const app = setup()
	const lookup = addRankedClient(app, ranked(4, 4, 1.02))
	lookup.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				setTimeout(
					() =>
						resolve({
							computedTransitions: [
								{ rankedTransitions: [ranked(8, 4, 1.01)] },
							],
						}),
					450
				)
			})
	)
	await advance()
	app.at(0, 1000, { nextItems: [tracks[2]] })
	await advance()
	expect(app.mixer.plan?.to).toEqual(tracks[2])
	await advance(500)
	expect(app.mixer.plan?.overlap).toMatchObject({
		durationBars: 4,
		trackBRowId: 'c',
	})
	expect(lookup).toHaveBeenCalledTimes(2)
})

test('Smooth fade only asks for automatic timing and leaves ranking for native playback', async () => {
	const app = setup()
	const lookup = addRankedClient(app, ranked(8, 4, 1.01))
	app.mixer.setEngine('fade')
	await advance()
	expect(lookup).not.toHaveBeenCalled()
	expect(app.mixer.plan?.overlap).toBe(recipe.overlap)
	app.mixer.setEngine('native')
	await advance()
	expect(app.mixer.plan?.overlap?.durationBars).toBe(8)
})

test('shares a pending lookup across filter changes and skips unusable candidates', async () => {
	const app = setup()
	const lookup = addRankedClient(app)
	lookup.mockImplementationOnce(async () => {
		await new Promise((resolve) => setTimeout(resolve, 350))
		const rankedTransitions = [
			{ overlap: { startAMs: Number.NaN }, computedScore: 6 },
			ranked(16, 5, 1.04),
			ranked(8, 4, 0.98),
		]
		return { computedTransitions: [{ rankedTransitions }] }
	})
	await advance()
	app.mixer.setNumber('maxTempo', 2)
	await advance(450)
	expect(lookup).toHaveBeenCalledOnce()
	expect(app.mixer.plan?.overlap?.durationBars).toBe(8)
})

test('passes item speeds to ranking and automatic fallback and invalidates the pair when they change', async () => {
	const app = setup()
	const lookup = addRankedClient(app)
	const from = { ...tracks[0], metadata: { 'item.speed': '1.03' } }
	const to = { ...tracks[1], formatListAttributes: { 'item.speed': '0.98' } }
	app.at(0, 1000, { item: from, nextItems: [to] })
	await advance()
	const speeds = { itemSpeedA: 1.03, itemSpeedB: 0.98 }
	expect(lookup).toHaveBeenCalledWith({
		trackPairs: [{ trackAUri: from.uri, trackBUri: to.uri, ...speeds }],
	})
	expect(app.getAutoTransitionForTrackPair).toHaveBeenCalledWith(
		from.uri,
		to.uri,
		speeds
	)
	app.at(0, 1000)
	await advance()
	expect(lookup).toHaveBeenCalledTimes(2)
})

test('a local session keeps its bar choice and reselects on a filter change without another lookup', async () => {
	const app = setup()
	const lookup = addRankedClient(app)
	const pairs = [[ranked(8, 3.6, 1.04), ranked(4, 4, 1.01)]]
	const queue = tracks.slice(0, 2)
	const options = { bars: 8, pairs }
	const changed = vi.fn()
	app.mixer.setNumber('mixBars', 2)
	await app.mixer.playLocalMix({
		context,
		queue,
		ranked: options,
		recipes: sessionRecipes(queue, options),
	})
	app.mixer.onLocalMixChanged(changed)
	await advance()
	expect(app.mixer.plan?.overlap?.durationBars).toBe(8)
	app.mixer.setNumber('maxTempo', 2)
	await advance()
	expect(app.mixer.plan?.overlap?.durationBars).toBe(4)
	expect(app.mixer.localMix?.recipes[0]?.overlap?.durationBars).toBe(4)
	expect(changed).toHaveBeenCalledOnce()
	app.mixer.resetSettings()
	await advance()
	expect(app.mixer.plan?.overlap?.durationBars).toBe(8)
	expect(lookup).not.toHaveBeenCalled()
	expect(app.getAutoTransitionForTrackPair).not.toHaveBeenCalled()
})

test('uses the chosen beat-match length in the native preview and restores Auto', async () => {
	const overlap = { ...recipe.overlap, durationBars: 4 }
	const app = setup({ overlap })
	await advance()
	expect(app.mixer.settings.mixBars).toBe(0)
	expect(app.mixer.livePlan()?.overlap).toBe(overlap)

	app.mixer.setNumber('mixBars', 2)
	await advance()
	expect(app.mixer.livePlan()?.overlap).toMatchObject({
		startAMs: 90000,
		startBMs: 3000,
		durationBars: 2,
		durationMs: 4000,
	})
	app.mixer.setNumber('mixBars', 0)
	await advance()
	expect(app.mixer.livePlan()?.overlap).toBe(overlap)

	app.mixer.setNumber('mixBars', 2)
	await advance()
	app.at(0, 88500)
	await advance()
	expect(app.playTransitionPreview).toHaveBeenCalledWith(
		{ overlap: { ...overlap, durationBars: 2, durationMs: 4000 } },
		context,
		tracks[0].uri,
		tracks[1].uri
	)
})

test('extends a beat-matched overlap only when both tracks have room', async () => {
	const overlap = { ...recipe.overlap, durationBars: 4 }
	const app = setup({ overlap })
	app.at(0, 1000, {
		nextItems: [{ ...tracks[1], duration: { milliseconds: 120000 } }],
	})
	app.mixer.setNumber('mixBars', 8)
	await advance()
	expect(app.mixer.livePlan()?.overlap?.durationBars).toBe(8)

	app.mixer.setNumber('mixBars', 16)
	await advance()
	expect(app.mixer.livePlan()?.overlap).toBe(overlap)
})

test('leaves a native crossfade at its original length', async () => {
	const overlap = { ...recipe.overlap, durationBars: 4, isBeatmatched: false }
	const app = setup({ overlap })
	app.mixer.setNumber('mixBars', 2)
	await advance()
	expect(app.mixer.livePlan()?.overlap).toBe(overlap)
})

test('switching to Smooth fade during a native session replans the song already playing', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500)
	await advance()
	expect(app.mixer.upNext()).toEqual(tracks[1])
	app.at(1, 3000, { nextItems: [] })
	expect(app.mixer.upNext()).toEqual(tracks[2])
	await advance(1600)
	expect(app.mixer.livePlan()).toMatchObject({ mode: 'native', to: tracks[2] })

	app.mixer.setEngine('fade')
	await advance(250)
	expect(app.play).toHaveBeenCalledWith({ uri: context }, expect.anything(), {
		skipTo: { uri: tracks[1].uri, uid: tracks[1].uid },
		seekTo: 4650,
	})
	expect(app.mixer.livePlan()).toMatchObject({
		mode: 'fade',
		from: tracks[1],
		to: tracks[2],
	})
})

test.each([
	{ delay: 100, input: { uri: context }, confirmed: false },
	{ delay: 1600, input: context, confirmed: true },
])(
	'replaying the outgoing playlist row starts at zero (confirmed: $confirmed)',
	async ({ delay, input, confirmed }) => {
		const app = setup()
		await advance()
		app.at(0, 88500)
		await advance()
		app.at(1, 12000)
		await advance(delay)
		expect(app.mixer.session?.confirmed).toBe(confirmed)

		const skipTo = { uri: tracks[0].uri, uid: tracks[0].uid, index: 0 }
		const unhandled = Symbol('passed through')
		app.play.mockReturnValueOnce(unhandled)
		expect(app.player.play(null, playlistOrigin, { skipTo })).toBe(unhandled)
		expect(app.play).toHaveBeenLastCalledWith(null, playlistOrigin, { skipTo })

		await app.player.play(input, playlistOrigin, { skipTo })
		expect(app.play).toHaveBeenLastCalledWith(input, playlistOrigin, {
			skipTo,
			seekTo: 0,
		})
		expect(app.mixer.session).toBeNull()
		expect(app.mixer.nativeState.broken).toBe(false)
	}
)

test('releases native preview hooks and falls back if the Spotify call rejects', async () => {
	const app = setup()
	app.playTransitionPreview.mockRejectedValueOnce(
		new Error('preview unavailable')
	)
	await advance()
	app.at(0, 88500)
	await advance()

	expect(app.player.pause).toBe(app.pause)
	expect(app.player.sendSignal).toBe(app.sendSignal)
	expect(app.previewPlayer.isTransitionPreviewActive).toBe(app.previewActive)
	expect(app.mixer.nativeState).toMatchObject({ broken: false, failures: 1 })
	expect(app.mixer.session).toBeNull()
	expect(app.mixer.fade?.phase).toBe('out')
})

test('a stall before the fade cue cannot start a fade with an old timestamp', async () => {
	const app = setup()
	app.mixer.setEngine('fade')
	await advance()
	app.at(0, 87000, { isBuffering: true })
	await advance(3400)
	app.at(0, 87000, { timestamp: Date.now() - 3400 })
	await advance(500)
	expect(app.mixer.fade).toBeNull()
	expect(app.volume).toBe(0.8)
	await advance(1200)
	expect(app.mixer.fade?.phase).toBe('out')
	expect(app.volume).toBeLessThan(0.8)
	expect(app.volume).toBeGreaterThan(0.75)
})

test('Smooth fade holds at 91 seconds through a 3.4 second stall and resumes from Spotify time', async () => {
	const app = setup()
	app.mixer.setEngine('fade')
	await advance()
	app.at(0, 90900)
	await advance()
	const volume = app.volume
	expect(volume).toBeLessThan(0.8)
	app.at(0, 91000, { isBuffering: true, nextItems: undefined })
	await advance(3400)
	expect(app.skipToNext).not.toHaveBeenCalled()
	expect(playbackPosition(app.mixer.state())).toBe(91000)
	expect(app.volume).toBe(volume)
	expect(app.mixer.fade?.phase).toBe('out')
	expect(app.storage.has('boxsmix:restoreVol')).toBe(true)

	// Spotify can clear buffering before refreshing the timestamp.
	app.at(0, 91000, { timestamp: Date.now() - 3400 })
	await advance(2000)
	expect(app.volume).toBeLessThan(volume)
	expect(app.skipToNext).not.toHaveBeenCalled()
	app.at(0, 94000)
	await advance(1500)
	expect(app.skipToNext).toHaveBeenCalledOnce()
	expect(app.mixer.stats.fades).toBe(1)
	expect(app.volume).toBe(0.8)
	expect(app.storage.has('boxsmix:restoreVol')).toBe(false)
})

test.each(['disable', 'seek', 'queue', 'volume'])(
	'cancelling a stalled fade respects the latest volume (%s)',
	async (action) => {
		const app = setup()
		app.mixer.setEngine('fade')
		await advance()
		app.at(0, 91000)
		await advance()
		app.at(0, 91100, { isBuffering: true })
		await advance(500)
		if (action === 'disable') app.mixer.setToggle('enabled', false)
		if (action === 'seek') await app.player.seekTo(5000)
		if (action === 'volume') app.changeVolume(0.4)
		if (action === 'queue') {
			app.at(0, 91100, { isBuffering: true, nextItems: [tracks[2]] })
		}
		await advance(1500)
		expect(app.skipToNext).not.toHaveBeenCalled()
		expect(app.volume).toBe(action === 'volume' ? 0.4 : 0.8)
		expect(app.mixer.fade).toBeNull()
		expect(app.storage.has('boxsmix:restoreVol')).toBe(false)
		expect(app.mixer.stats.mixes).toBe(0)
	}
)

test('Smooth fade waits for the incoming song to buffer before seeking and pauses the fade-in clock on a second stall', async () => {
	const app = setup()
	app.mixer.setEngine('fade')
	app.skipToNext.mockImplementationOnce(() =>
		app.at(1, 0, { isBuffering: true })
	)
	await advance()
	app.at(0, 91000)
	await advance()
	app.at(0, 94000)
	await advance(2000)
	expect(app.skipToNext).toHaveBeenCalledOnce()
	expect(app.seekTo).not.toHaveBeenCalled()
	expect(app.volume).toBeCloseTo(0.024)
	app.at(1, 0)
	await advance(300)
	expect(app.seekTo).toHaveBeenCalledExactlyOnceWith(3000)
	const volume = app.volume
	expect(volume).toBeGreaterThan(0.024)
	expect(volume).toBeLessThan(0.8)
	app.at(1, 3250, { isPaused: true, isBuffering: true })
	await advance(3400)
	expect(app.volume).toBe(volume)
	expect(app.mixer.stats.fades).toBe(0)
	app.at(1, 3250)
	await advance(250)
	expect(app.volume).toBeGreaterThan(volume)
	expect(app.volume).toBeLessThan(0.8)
	await advance(1000)
	expect(app.volume).toBe(0.8)
	expect(app.mixer.stats.fades).toBe(1)
})

test('Smooth fade starts raising volume promptly after the smart-entry seek', async () => {
	const app = setup()
	app.volume = 0.5
	app.mixer.setEngine('fade')
	await advance()
	app.at(0, 88000)
	await advance()
	app.at(0, 94000)
	await advance()
	expect(app.volume).toBeCloseTo(0.015)
	expect(app.seekTo).toHaveBeenCalledWith(3000)
	await advance(150)
	expect(app.volume).toBeGreaterThan(0.1)
	await advance(800)
	expect(app.volume).toBe(0.5)
})

test('Smooth fade restores volume if Spotify does not report a track switch', async () => {
	const app = setup()
	app.skipToNext.mockImplementationOnce(() => undefined)
	app.volume = 0.5
	app.mixer.setEngine('fade')
	await advance()
	app.at(0, 88000)
	await advance()
	app.at(0, 94000)
	await advance()
	expect(app.volume).toBeCloseTo(0.015)
	await advance(1050)
	expect(app.volume).toBe(0.5)
	expect(app.mixer.fade).toBeNull()
})

test('Smooth fade recovers from stale incoming volume without mistaking it for a manual mute', async () => {
	const app = setup({ volumeDelay: 450 })
	app.mixer.setEngine('fade')
	await advance()
	app.at(0, 88000)
	await advance()
	app.at(0, 94000)
	await advance()
	app.volume = 0
	await advance(1800)
	expect(app.volume).toBe(0.8)
	expect(app.mixer.stats.fades).toBe(1)
})

test('Smooth fade respects an explicit volume change during fade-in', async () => {
	const app = setup()
	app.mixer.setEngine('fade')
	await advance()
	app.at(0, 88000)
	await advance()
	app.at(0, 94000)
	await advance()
	expect(app.mixer.fade?.phase).toBe('in')
	app.changeVolume(0)
	await advance(1300)
	expect(app.volume).toBe(0)
	expect(app.mixer.fade).toBeNull()
})

test('Beat-match fires on schedule even if the queue snapshot is still pending', async () => {
	const app = setup()
	app.getQueue.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				setTimeout(() => resolve({ nextUp: [tracks[1], tracks[2]] }), 1000)
			})
	)
	await advance()
	expect(app.getQueue).toHaveBeenCalledOnce()
	app.at(0, 88500)
	await advance()
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
	expect(app.mixer.session?.queue[1]).toMatchObject(tracks[1])
	await advance(1000)
})

test.each([false, true])(
	'recovers a missed beat-match on the next bar without replaying audio (chained: %s)',
	async (chained) => {
		const overlap = { ...recipe.overlap, durationBars: 4 }
		const app = setup({ overlap })
		app.mixer.setEngine('native')
		await advance()
		if (chained) {
			app.at(0, 88500)
			await advance()
			app.at(1, 3000)
			await advance(1600)
		}
		const index = chained ? 1 : 0
		app.playTransitionPreview.mockClear()
		app.sendSignal.mockClear()
		app.at(index, 88300)
		await advance()
		// The worker could not run between 88.4s and 90.2s.
		vi.setSystemTime(Date.now() + 1800)
		await advance()
		expect(app.mixer.livePlan()?.overlap).toMatchObject({
			startAMs: 92000,
			startBMs: 5080,
			durationBars: 3,
			durationMs: 6000,
		})
		expect(app.playTransitionPreview).not.toHaveBeenCalled()
		await advance(400)
		expect(app.playTransitionPreview).toHaveBeenCalledExactlyOnceWith(
			{
				overlap: {
					...overlap,
					startAMs: 92000,
					startBMs: 5080,
					durationBars: 3,
					durationMs: 6000,
				},
			},
			context,
			tracks[index].uri,
			tracks[index + 1].uri
		)
		expect(app.sendSignal).toHaveBeenCalledExactlyOnceWith(
			'automix-preview',
			patchStartPosition(previewSignal, 90500)
		)
		expect(overlap).toEqual({ ...recipe.overlap, durationBars: 4 })
		expect(app.seekTo).not.toHaveBeenCalled()
		expect(app.play).not.toHaveBeenCalled()
		app.at(index + 1, 5080)
		await advance(2000)
		expect(app.mixer.stats.mixes).toBe(index + 1)
		expect(app.mixer.history[0]).toMatchObject({ beat: true, overlapMs: 6000 })
		expect(app.sendSignal).toHaveBeenCalledOnce()
	}
)

test.each(['before trigger', 'before send', 'at the first lead-in tick'])(
	'recovers when buffering %s covers the beat-match window',
	async (when) => {
		const app = setup()
		await advance()
		if (when !== 'at the first lead-in tick') {
			app.at(0, 88300)
			await advance()
		}
		if (when === 'before send') {
			app.playTransitionPreview.mockImplementationOnce(async () => {
				await new Promise((resolve) => setTimeout(resolve, 200))
				await app.player.sendSignal('automix-preview', previewSignal)
			})
			await advance(150)
		}
		app.at(0, 88550, { isBuffering: true })
		await advance(1750)
		expect(app.sendSignal).not.toHaveBeenCalled()
		app.at(0, 90300)
		await advance(2000)
		expect(app.mixer.session?.plan.overlap).toMatchObject({
			startAMs: 91920,
			startBMs: 4997,
			durationMs: 6080,
		})
		expect(app.sendSignal).toHaveBeenCalledOnce()
		expect(app.mixer.nativeState.broken).toBe(false)
		expect(app.mixer.fade).toBeNull()
	}
)

test.each([0, 200])(
	'seeking over a cue skips recovery and seeking back keeps the original beat-match (delay: %i ms)',
	async (delay) => {
		const app = setup()
		app.at(0, 88000)
		await advance()
		if (delay) {
			app.seekTo.mockImplementationOnce((ms) => {
				setTimeout(() => app.at(0, ms), delay)
			})
		}
		await app.player.seekTo(90100)
		await advance(1000)
		expect(app.mixer.livePlan()).toBeNull()
		expect(app.mixer.reason).toContain('Mix point passed')
		expect(app.playTransitionPreview).not.toHaveBeenCalled()
		await app.player.seekTo(88000)
		await advance(1000)
		expect(app.playTransitionPreview).toHaveBeenCalledExactlyOnceWith(
			recipe,
			context,
			tracks[0].uri,
			tracks[1].uri
		)
	}
)

test.each(['late', 'queue changed', 'unpatchable', 'rejected', 'ignored'])(
	'an unsuccessful recovery (%s) leaves the next normal beat-match available',
	async (reason) => {
		const app = setup()
		app.at(0, 88000)
		await advance()
		app.playTransitionPreview.mockImplementationOnce(async () => {
			await new Promise((resolve) => setTimeout(resolve, 300))
			if (reason === 'rejected') throw new Error('preview rejected')
			if (reason === 'queue changed') {
				app.at(0, 91100, { nextItems: [tracks[2]] })
			}
			await app.player.sendSignal(
				'automix-preview',
				reason === 'unpatchable' ? 'bad' : previewSignal
			)
		})
		app.at(0, reason === 'late' ? 91500 : 90750)
		await advance(3000)
		expect(app.playTransitionPreview).toHaveBeenCalledOnce()
		expect(app.sendSignal).toHaveBeenCalledTimes(reason === 'ignored' ? 1 : 0)
		expect(app.mixer.nativeState.failures).toBe(0)
		expect(app.mixer.session).toBeNull()
		expect(app.mixer.fade).toBeNull()
		expect(app.mixer.stats.mixes).toBe(0)
		app.at(1, 88000)
		await advance(1000)
		expect(app.playTransitionPreview).toHaveBeenLastCalledWith(
			recipe,
			context,
			tracks[1].uri,
			tracks[2].uri
		)
	}
)

test('does not retry a sent preview while Spotify is slow to confirm playback', async () => {
	const app = setup({ previewWorks: false })
	app.mixer.setEngine('native')
	app.at(0, 88000)
	await advance(4000)
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
	expect(app.sendSignal).toHaveBeenCalledOnce()
	expect(app.mixer.livePlan()).toBeNull()
})

test('keeps the original cue if buffering ends inside the normal window', async () => {
	const app = setup()
	app.at(0, 88000)
	await advance()
	app.at(0, 88300, { isBuffering: true })
	await advance(1000)
	app.at(0, 89300)
	await advance(3000)
	expect(app.playTransitionPreview).toHaveBeenCalledExactlyOnceWith(
		recipe,
		context,
		tracks[0].uri,
		tracks[1].uri
	)
	expect(app.sendSignal).toHaveBeenCalledOnce()
})

test.each([
	'too late',
	'large jump',
	'crossfade',
	'short overlap',
	'new pair',
	'disabled',
	'skipped',
])('does not recover a missed cue when %s', async (reason) => {
	const app = setup({
		overlap: {
			...recipe.overlap,
			isBeatmatched: reason !== 'crossfade',
			durationMs: reason === 'short overlap' ? 1900 : 8000,
		},
	})
	app.at(0, reason === 'large jump' ? 1000 : 88000)
	await advance()
	if (reason === 'disabled') app.mixer.setToggle('enabled', false)
	if (reason === 'skipped') expect(app.mixer.skipMix()).toBe(true)
	app.at(
		0,
		reason === 'too late' ? 92000 : 90100,
		reason === 'new pair' ? { nextItems: [tracks[2]] } : {}
	)
	await advance(200)
	if (reason === 'disabled') app.mixer.setToggle('enabled', true)
	await advance(2000)
	expect(app.playTransitionPreview).not.toHaveBeenCalled()
	expect(app.mixer.livePlan()).toBeNull()
})

test('Beat-match patches the outgoing position when the preview signal is sent', async () => {
	const app = setup()
	app.playTransitionPreview.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				setTimeout(() => {
					app.player.sendSignal('automix-preview', previewSignal)
					resolve()
				}, 400)
			})
	)
	await advance()
	app.at(0, 88500)
	await advance(450)
	expect(app.sendSignal).toHaveBeenCalledWith(
		'automix-preview',
		patchStartPosition(previewSignal, 88950)
	)
})

function delayPreview(app: ReturnType<typeof setup>) {
	app.playTransitionPreview.mockImplementationOnce(async () => {
		await new Promise((resolve) => setTimeout(resolve, 450))
		await app.player.sendSignal('automix-preview', previewSignal)
	})
}

test.each([
	'disabled',
	'queue changed',
	'repeat one',
	'engine changed',
	'new occurrence',
	'new context',
	'Spotify Mix',
	'tempo limit',
	'restored settings',
	'remote seek',
])(
	'a delayed native signal expires when playback changes (%s)',
	async (action) => {
		const app = setup()
		delayPreview(app)
		// A fresh request for the very same row can start on the next tick.
		if (action === 'new context' || action === 'restored settings') {
			delayPreview(app)
		}
		await advance()
		app.at(0, 88500)
		await advance()
		expect(app.playTransitionPreview).toHaveBeenCalledOnce()
		expect(app.sendSignal).not.toHaveBeenCalled()
		if (action === 'disabled') app.mixer.setToggle('enabled', false)
		if (action === 'engine changed') app.mixer.setEngine('fade')
		if (action === 'repeat one') app.at(0, 88600, { repeat: 2 })
		if (action === 'new occurrence') {
			app.at(0, 88600, { nextItems: [{ ...tracks[1], uid: 'another-b' }] })
		}
		if (action === 'new context') {
			app.at(0, 88600, { context: { uri: 'spotify:playlist:another' } })
		}
		if (action === 'Spotify Mix') {
			app.at(0, 88600, { context: { uri: context, metadata: { mix: 'true' } } })
		}
		if (action === 'tempo limit') app.mixer.setNumber('maxTempo', 2)
		if (action === 'restored settings') {
			app.mixer.setToggle('enabled', false)
			app.mixer.setToggle('enabled', true)
		}
		if (action === 'remote seek') app.at(0, 20000)
		if (action === 'queue changed') {
			app.at(0, 88600, { nextItems: [tracks[2]] })
			app.events.emit('queue_update', {
				current: tracks[0],
				nextUp: [tracks[2]],
			})
		}
		await advance(400)
		expect(app.sendSignal).not.toHaveBeenCalled()
		if (action === 'new context' || action === 'restored settings') {
			await advance(500)
			expect(app.playTransitionPreview).toHaveBeenCalledTimes(2)
			expect(app.sendSignal).toHaveBeenCalledOnce()
			return
		}
		expect(app.mixer.session).toBeNull()
		if (action === 'engine changed') expect(app.mixer.fade?.phase).toBe('out')
		else expect(app.mixer.fade).toBeNull()
		if (action === 'queue changed') {
			await advance(250)
			expect(app.mixer.session?.plan.to).toEqual(tracks[2])
			expect(app.sendSignal).toHaveBeenCalledOnce()
		}
	}
)

test.each([true, false])(
	'a detached signal after the preview function returns is still guarded (disabled: %s)',
	async (disabled) => {
		const app = setup()
		app.playTransitionPreview.mockImplementationOnce(() => {
			setTimeout(
				() => app.player.sendSignal('automix-preview', previewSignal),
				450
			)
		})
		await advance()
		app.at(0, 88500)
		await advance()
		if (disabled) app.mixer.setToggle('enabled', false)
		await advance(600)
		if (disabled) {
			expect(app.sendSignal).not.toHaveBeenCalled()
			expect(app.mixer.session).toBeNull()
		} else {
			expect(app.sendSignal).toHaveBeenCalledExactlyOnceWith(
				'automix-preview',
				patchStartPosition(previewSignal, 89000)
			)
		}
		expect(app.player.sendSignal).toBe(app.sendSignal)
		expect(app.mixer.fade).toBeNull()
		expect(app.mixer.nativeState.failures).toBe(0)
	}
)

test.each(['next', 'previous', 'seek'] as const)(
	'%s before a delayed preview signal cancels the old transition',
	async (action) => {
		const app = setup()
		delayPreview(app)
		await advance()
		app.at(0, 88500)
		await advance()
		if (action === 'next') await app.player.skipToNext()
		else if (action === 'previous') await app.player.skipToPrevious()
		else await app.player.seekTo(15000)

		await advance(2600)
		expect(app.sendSignal).not.toHaveBeenCalled()
		expect(app.mixer.nativeState.broken).toBe(false)
		expect(app.mixer.session).toBeNull()
		expect(app.mixer.fade).toBeNull()
	}
)

test('a queue update during recipe lookup holds the old row until the player catches up', async () => {
	const app = setup()
	app.getAutoTransitionForTrackPair.mockImplementationOnce(async () => {
		await new Promise((resolve) => setTimeout(resolve, 300))
		return recipe
	})
	app.at(0, 88500)
	await advance()
	app.events.emit('queue_update', { current: tracks[0], nextUp: [tracks[2]] })
	await advance(400)
	expect(app.playTransitionPreview).not.toHaveBeenCalled()
	app.at(0, 89000, { nextItems: [tracks[2]] })
	await advance(250)
	expect(app.mixer.session?.plan.to).toEqual(tracks[2])
	expect(app.sendSignal).toHaveBeenCalledOnce()
})

test('changing only the tail keeps the pending signal and refreshes the session queue', async () => {
	const app = setup()
	delayPreview(app)
	await advance()
	app.at(0, 88500)
	await advance()
	app.events.emit('queue_update', { current: tracks[0], nextUp: [tracks[1]] })
	await advance(500)
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
	expect(app.sendSignal).toHaveBeenCalledOnce()
	expect(app.mixer.session?.queue).toEqual(tracks.slice(0, 2))
})

test('a queue event cancels the unsent pair even before the player state catches up', async () => {
	const app = setup()
	delayPreview(app)
	await advance()
	app.at(0, 88500)
	await advance()
	app.events.emit('queue_update', { current: tracks[0], nextUp: [tracks[2]] })
	await advance(600)
	expect(app.sendSignal).not.toHaveBeenCalled()
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
	app.at(0, 89200, { nextItems: [tracks[2]] })
	await advance(300)
	expect(app.mixer.session?.plan.to).toEqual(tracks[2])
	expect(app.sendSignal).toHaveBeenCalledOnce()
})

test.each(['suspended', 'upcoming'])(
	'an unsent chained preview follows the revised %s queue without losing the playing row',
	async (source) => {
		const app = setup()
		await advance()
		app.at(0, 88500)
		await advance()
		const item = { ...tracks[1], provider: 'automix/preview', uid: 'preview-b' }
		app.at(1, 3000, { item })
		await advance(1600)
		delayPreview(app)
		app.at(1, 88500, { item })
		await advance()
		expect(app.mixer.session?.pendingIndex).toBe(2)
		const replacement = { ...tracks[0], uid: 'second-a' }
		app.events.emit('queue_update', {
			current: item,
			nextUp:
				source === 'suspended'
					? [tracks[0], tracks[1], replacement]
					: [replacement],
		})
		await advance(400)
		expect(app.sendSignal).toHaveBeenCalledOnce()
		expect(app.mixer.session).toMatchObject({
			index: 1,
			pendingIndex: null,
			confirmed: true,
		})
		expect(app.mixer.upNext()).toEqual(replacement)
		await advance(250)
		expect(app.mixer.session?.plan.to).toEqual(replacement)
		expect(app.sendSignal).toHaveBeenCalledTimes(2)
	}
)

test.each([450, 1900])(
	'a cancelled startup that rejects after %i ms cannot start a fallback',
	async (delay) => {
		const app = setup()
		app.playTransitionPreview.mockImplementationOnce(async () => {
			await new Promise((resolve) => setTimeout(resolve, delay))
			throw new Error('stale preview')
		})
		await advance()
		app.at(0, 88500)
		await advance()
		app.mixer.setNumber('maxTempo', 2)
		await advance(2100)
		expect(app.mixer.session).toBeNull()
		expect(app.mixer.fade).toBeNull()
		expect(app.mixer.usesNativeEngine).toBe(true)
		expect(app.mixer.nativeState.failures).toBe(0)
		expect(app.mixer.reason).toContain('exceeds your 2% limit')
	}
)

test('seek works while Spotify is still resolving an audible preview', async () => {
	const app = setup()
	const start = app.playTransitionPreview.getMockImplementation()
	app.playTransitionPreview.mockImplementationOnce(async (...args) => {
		start?.(...args)
		await new Promise((resolve) => setTimeout(resolve, 1300))
	})
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3200)
	const seek = app.player.seekTo(23000)
	await advance(1500)
	await seek
	expect(app.player.getState()?.positionAsOfTimestamp).toBe(23000)
	expect(app.mixer.session).toBeNull()
	expect(app.mixer.nativeState.broken).toBe(false)
})

test('preview timing follows the outgoing playback speed at 180 BPM', async () => {
	const app = setup({ overlap: { ...recipe.overlap, bpmA: 180 } })
	app.playTransitionPreview.mockImplementationOnce(async () => {
		await app.player.sendSignal('automix-preview', previewSignal)
	})
	await advance()
	app.at(0, 88585, { speed: 1.1 })
	await advance(200)
	// At 88,750 ms the next kick is 227 ms away. One tick later it is only 177 ms away.
	expect(app.sendSignal).toHaveBeenCalledExactlyOnceWith(
		'automix-preview',
		patchStartPosition(previewSignal, 88750)
	)
})

test.each(['awaited', 'detached', 'paused'])(
	'late preview avoids the kick when %s',
	async (mode) => {
		const app = setup({ overlap: { ...recipe.overlap, bpmA: 120 } })
		app.playTransitionPreview.mockImplementationOnce(async () => {
			await new Promise((resolve) => setTimeout(resolve, 300))
			const sent = app.player.sendSignal('automix-preview', previewSignal)
			if (mode === 'awaited') await sent
		})
		await advance()
		app.at(0, 88500)
		// The signal is ready at 88,850 ms, 150 ms before the kick.
		await advance(350)
		expect(app.sendSignal).not.toHaveBeenCalled()
		if (mode === 'paused') {
			app.at(0, 88850, { isPaused: true })
			await advance(2000)
			expect(app.sendSignal).not.toHaveBeenCalled()
			expect(app.mixer.nativeState.broken).toBe(false)
			expect(app.mixer.session).toBeNull()
			return
		}
		await advance(125)
		expect(app.sendSignal).toHaveBeenCalledExactlyOnceWith(
			'automix-preview',
			patchStartPosition(previewSignal, 88950)
		)
	}
)

test('Smooth fade can plan when Spotify never resolves the optional recipe', async () => {
	const app = setup({ account: 'free' })
	app.getAutoTransitionForTrackPair.mockImplementationOnce(
		() => new Promise((resolve) => setTimeout(() => resolve(recipe), 3000))
	)
	await advance(2500)
	expect(app.mixer.livePlan()).toMatchObject({ mode: 'fade', overlap: null })
	await advance(1000)
	expect(app.mixer.livePlan()).toMatchObject({ mode: 'fade', overlap: null })
})

test.each([0.96, 1.04])(
	'Beat-match accepts speed %f at a 4%% limit',
	async (speedB) => {
		const app = setup({ overlap: { ...recipe.overlap, speedB } })
		app.mixer.setNumber('maxTempo', 4)
		await advance()
		expect(app.mixer.livePlan()?.mode).toBe('native')
		app.mixer.setNumber('maxTempo', 2)
		await advance()
		expect(app.mixer.livePlan()).toBeNull()
	}
)

test('a timed-out preview releases controls and discards its late signal', async () => {
	const app = setup()
	app.playTransitionPreview.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				setTimeout(() => {
					app.player.sendSignal('automix-preview', previewSignal)
					resolve()
				}, 2200)
			})
	)
	await advance()
	app.at(0, 88500)
	await advance(1700)
	expect(app.player.pause).toBe(app.pause)
	expect(app.previewPlayer.isTransitionPreviewActive).toBe(app.previewActive)
	expect(app.mixer.session).toBeNull()
	expect(app.mixer.fade?.phase).toBe('out')
	app.player.sendSignal('unrelated', 'payload')
	await advance(700)
	expect(app.sendSignal.mock.calls).toEqual([['unrelated', 'payload']])
	expect(app.player.sendSignal).toBe(app.sendSignal)
})

test('a pending timeout can only fade an eligible new pair, and its late signal is dropped', async () => {
	const app = setup()
	app.playTransitionPreview.mockImplementationOnce(async () => {
		await new Promise((resolve) => setTimeout(resolve, 3500))
		await app.player.sendSignal('automix-preview', previewSignal)
	})
	await advance()
	app.at(0, 88500)
	await advance(1700)
	expect(app.mixer.nativeState.failures).toBe(1)
	await app.player.seekTo(1000)
	app.at(1, 1000)
	await advance(500)
	app.at(1, 88500)
	await advance(200)
	expect(app.mixer.fade?.plan).toMatchObject({ from: tracks[1], to: tracks[2] })
	await advance(1400)
	expect(app.mixer.nativeState.failures).toBe(1)
	expect(app.sendSignal).not.toHaveBeenCalled()
	expect(app.player.sendSignal).toBe(app.sendSignal)
})

test('Beat-match keeps playing a preview whose startup promise times out', async () => {
	const app = setup()
	const startPreview = app.playTransitionPreview.getMockImplementation()
	app.playTransitionPreview.mockImplementationOnce((...args) => {
		startPreview?.(...args)
		return new Promise<void>((resolve) => setTimeout(resolve, 3000))
	})
	app.mixer.setEngine('native')
	await advance()
	app.at(0, 88500)
	await advance(100)
	app.at(1, 3000)
	await advance(1600)
	expect(app.previewActive()).toBe(true)
	expect(app.mixer.usesNativeEngine).toBe(true)
	expect(app.mixer.session?.pendingIndex).toBeNull()
	expect(app.play).not.toHaveBeenCalled()

	app.at(1, 88500)
	await advance(100)
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
	await advance(1100)
	app.at(1, 88500)
	await advance(300)
	expect(app.playTransitionPreview).toHaveBeenCalledTimes(2)
})

test('Beat-match waits for playback confirmation after a late preview signal', async () => {
	const app = setup()
	const mixingAPI = app.spicetify.Platform.PlaylistMixingAPI
	if (!mixingAPI) throw new Error('Missing test mixing API')
	let active = false
	mixingAPI.isTransitionPreviewActive = () => active
	app.playTransitionPreview.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				setTimeout(
					() => app.player.sendSignal('automix-preview', previewSignal),
					1100
				)
				setTimeout(() => {
					active = true
					app.at(1, 3000)
					resolve()
				}, 2400)
			})
	)

	await advance()
	app.at(0, 88500)
	await advance(2100)
	expect(app.sendSignal).toHaveBeenCalledOnce()
	expect(app.mixer.session?.confirmed).toBe(false)
	expect(app.mixer.nativeState.broken).toBe(false)
	expect(app.mixer.fade).toBeNull()
	await advance(400)
	expect(app.mixer.session?.confirmed).toBe(true)
	expect(app.mixer.stats.beatmatched).toBe(1)
	expect(app.mixer.fade).toBeNull()
})

test('Beat-match drops a prepared queue after a queue update removes a hidden track', async () => {
	const app = setup()
	app.at(0, 1000, { nextItems: [tracks[1]] })
	await advance()
	app.events.emit('queue_update', { nextUp: [tracks[1]] })
	app.at(0, 88500, { nextItems: [tracks[1]] })
	await advance()
	expect(app.mixer.session?.queue.map((track) => track.uri)).toEqual([
		tracks[0].uri,
		tracks[1].uri,
	])
})

test.each<Partial<PlaybackState>>([{ repeat: 2 }, { nextItems: [tracks[2]] }])(
	'Smooth fade cancels before advancing if playback changes: %j',
	async (change) => {
		const app = setup()
		app.mixer.setEngine('fade')
		await advance()
		app.at(0, 90000)
		await advance()
		expect(app.volume).toBeLessThan(0.8)
		app.at(0, 94000, change)
		await advance(500)
		expect(app.skipToNext).not.toHaveBeenCalled()
		expect(app.volume).toBe(0.8)
		expect(app.mixer.fade).toBeNull()
	}
)

test('Next does not advance while a handback is pending or after it fails', async () => {
	const app = setup()
	await advance()
	app.at(0, 88500, { nextItems: [tracks[1]] })
	await advance()
	app.at(1, 3000)
	app.play.mockImplementationOnce(
		() =>
			new Promise<void>((_, reject) => {
				setTimeout(() => reject(new Error('context unavailable')), 200)
			})
	)
	const next = app.player.skipToNext()
	await app.player.skipToNext()
	expect(app.skipToNext).not.toHaveBeenCalled()
	await advance(250)
	await next
	expect(app.skipToNext).not.toHaveBeenCalled()
})

test.each([true, false])(
	'Next advances when the restored row rejects the seek (reuse queue: %s)',
	async (reuseQueue) => {
		const app = setup()
		await advance()
		app.at(0, 88500, { nextItems: [tracks[1]] })
		await advance()
		app.at(1, 3000)
		if (reuseQueue) {
			app.player.canSendSignal = () => true
			app.player.skipTo = () => app.at(1, 0)
			app.sendSignal.mockImplementationOnce(() => {
				app.stopPreview()
				app.at(0, 90000)
			})
		} else {
			app.play.mockImplementationOnce(() => {
				app.stopPreview()
				app.at(1, 0)
			})
		}
		app.seekTo.mockRejectedValueOnce(new Error('seek unavailable'))

		await app.player.skipToNext()
		expect(app.seekTo).toHaveBeenCalledExactlyOnceWith(3000)
		expect(app.play).toHaveBeenCalledTimes(reuseQueue ? 0 : 1)
		expect(app.skipToNext).toHaveBeenCalledOnce()
		expect(app.player.getState()?.item).toEqual(tracks[2])
	}
)

test('handback cleans up the preview when playback never reaches the target', async () => {
	const app = setup()
	const cleanup = vi.fn(app.stopPreview)
	const mixingAPI = app.spicetify.Platform.PlaylistMixingAPI
	if (!mixingAPI) throw new Error('Missing test mixing API')
	mixingAPI.cleanupTransitionPreview = cleanup
	app.play.mockImplementationOnce(() => undefined)
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3000)
	const handback = app.player.seekTo(4000)
	await advance(1100)
	await handback
	expect(cleanup).toHaveBeenCalledOnce()
	expect(app.previewActive()).toBe(false)
	expect(app.mixer.session).toBeNull()
})

test('handback times out pending playback and ignores its late completion', async () => {
	const app = setup()
	const mixingAPI = app.spicetify.Platform.PlaylistMixingAPI
	if (!mixingAPI) throw new Error('Missing test mixing API')
	const cleanup = vi.fn(app.stopPreview)
	mixingAPI.cleanupTransitionPreview = cleanup
	await advance()
	app.at(0, 88500, { nextItems: [tracks[1]] })
	await advance()
	app.at(1, 3000)
	app.play.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				setTimeout(resolve, 4800)
			})
	)

	const handback = app.player.skipToNext()
	await app.player.seekTo(4000)
	expect(app.seekTo).not.toHaveBeenCalled()
	await advance(4600)
	await handback
	expect(cleanup).toHaveBeenCalledOnce()
	expect(app.mixer.session).toBeNull()

	await advance(300)
	expect(app.seekTo).not.toHaveBeenCalled()
	expect(app.skipToNext).not.toHaveBeenCalled()
	await app.player.skipToNext()
	expect(app.skipToNext).toHaveBeenCalledOnce()
	expect(app.player.getState()?.item).toEqual(tracks[2])
})

test('handback releases the seek control when preview cleanup stalls', async () => {
	const app = setup()
	const mixingAPI = app.spicetify.Platform.PlaylistMixingAPI
	if (!mixingAPI) throw new Error('Missing test mixing API')
	const cleanup = vi.fn(() => new Promise<void>(() => undefined))
	mixingAPI.cleanupTransitionPreview = cleanup
	app.play.mockImplementationOnce(() => undefined)
	await advance()
	app.at(0, 88500)
	await advance()
	app.at(1, 3000)

	const handback = app.player.seekTo(4000)
	await advance(2100)
	await handback
	expect(cleanup).toHaveBeenCalledOnce()
	expect(app.mixer.session).toBeNull()
	await app.player.seekTo(5000)
	expect(app.seekTo).toHaveBeenCalledExactlyOnceWith(5000)
})

test('startup keeps the volume recovery record until delayed gain is confirmed', async () => {
	const app = setup({
		volumeDelay: 450,
		legacy: new Map([
			['boxsmix:restoreVol', JSON.stringify({ v: 0.6, at: Date.now() })],
		]),
	})
	const player = app.spicetify.Player
	if (!player) throw new Error('Missing test player')
	const availableAt = Date.now() + 1700
	player.getVolume = () => {
		if (Date.now() < availableAt) {
			throw new Error('Volume temporarily unavailable')
		}
		return app.volume
	}
	await advance(1600)
	expect(app.storage.has('boxsmix:restoreVol')).toBe(true)
	await advance(600)
	expect(app.volume).toBe(0.6)
	expect(app.storage.has('boxsmix:restoreVol')).toBe(false)
})

test('rejects an oversized protobuf tag after valid preview fields', () => {
	const oversized = String.fromCharCode(0x80, 0x80, 0x80, 0x80, 0x10, 0)
	expect(
		patchStartPosition(btoa(atob(previewSignal) + oversized), 300)
	).toBeNull()
})

test('storage validates fade lengths and removes legacy recovery after failed migration', () => {
	const records = new Map([
		['boxsmix:v2', JSON.stringify({ fadeSec: -1 })],
		['boxsmix:restoreVol', JSON.stringify({ v: 0.3, at: Date.now() + 1 })],
		['djmix:restoreVol', JSON.stringify({ v: 0.6, at: Date.now() })],
	])
	const storage = createStorage({
		get: (key) => records.get(key),
		set: () => {
			throw new Error('storage write failed')
		},
		remove: (key) => {
			records.delete(key)
		},
	})
	expect(storage.settings.fadeSec).toBe(6)
	expect(storage.pendingRestore?.v).toBe(0.6)
	expect(records.has('djmix:restoreVol')).toBe(true)
	storage.clearVolumeRecovery()
	expect(records.has('djmix:restoreVol')).toBe(false)
	expect(records.has('boxsmix:restoreVol')).toBe(false)
})

test('a Boxsmix session uses its own next row and transition length', async () => {
	const app = setup()
	app.mixer.setNumber('mixBars', 16)
	const overlap = { ...recipe.overlap, durationBars: 4 }
	await app.mixer.playLocalMix({
		context,
		queue: [tracks[0], tracks[2], tracks[1]],
		recipes: [{ overlap }, null],
	})
	await advance()
	expect(app.mixer.upNext()).toEqual(tracks[2])
	expect(app.mixer.plan?.to).toEqual(tracks[2])
	expect(app.mixer.plan?.overlap?.durationBars).toBe(4)
	expect(app.getAutoTransitionForTrackPair).not.toHaveBeenCalled()
	app.at(0, 88000)
	await advance(1000)
	expect(app.playTransitionPreview).toHaveBeenCalledOnce()
	expect(app.mixer.session?.queue).toEqual([tracks[0], tracks[2], tracks[1]])
})

test('a Boxsmix session selects the saved row hidden by a view with a duplicate URI', async () => {
	const app = setup()
	const duplicate = { ...tracks[1], uid: 'hidden-b' }
	registerPlaylistPlayback(app.player, app.play)
	const playFromView = vi.fn<PlayerAPI['play']>(() => app.at(1, 0))
	app.player.play = playFromView
	const rows = [tracks[0], tracks[1]]
	recordPlaylistView(app.player, { uri: context, rows })
	app.play.mockImplementationOnce((_, __, options) =>
		app.at(1, options?.seekTo ?? 0, { item: duplicate })
	)

	await app.mixer.playLocalMix({
		context,
		queue: [duplicate, tracks[2]],
		recipes: [null],
	})

	expect(playFromView).not.toHaveBeenCalled()
	expect(app.play).toHaveBeenCalledWith({ uri: context }, expect.anything(), {
		skipTo: { uri: duplicate.uri, uid: duplicate.uid },
		seekTo: 0,
	})
	expect(app.player.getState()?.item).toEqual(duplicate)
	expect(app.mixer.upNext()).toEqual(tracks[2])
})

test('preview handback uses the original view order and selects the exact duplicate row', async () => {
	const app = setup()
	const duplicate = { ...tracks[1], uid: 'second-b' }
	const rows = [tracks[1], tracks[0], duplicate, tracks[2]]
	registerPlaylistPlayback(app.player, app.play)
	const playFromView = vi.fn<PlayerAPI['play']>(() => app.at(1, 0))
	app.player.play = playFromView
	recordPlaylistView(app.player, { uri: context, rows })
	const nextItems = [duplicate, tracks[2]]
	app.at(0, 1000, { nextItems })
	await advance()
	app.at(0, 88500, { nextItems })
	await advance()
	app.at(1, 3000, { item: duplicate })
	recordPlaylistView(app.player, { uri: context, rows: [tracks[1], tracks[2]] })
	app.play.mockImplementationOnce((_, __, options) => {
		app.stopPreview()
		app.at(1, options?.seekTo ?? 0, { item: duplicate })
	})

	await app.player.seekTo(4000)

	expect(playFromView).not.toHaveBeenCalled()
	expect(app.play).toHaveBeenCalledWith(
		{ uri: context, url: `context://${context}`, pages: [{ items: rows }] },
		expect.anything(),
		{
			skipTo: { uri: duplicate.uri, uid: duplicate.uid, index: 2 },
			seekTo: 4000,
		}
	)
	expect(app.player.getState()?.item).toEqual(duplicate)
	expect(app.mixer.session).toBeNull()
})

test('a Boxsmix session restarts the row that began its first preview after advancing normally', async () => {
	const app = setup()
	await app.mixer.playLocalMix({
		context,
		queue: [tracks[0], tracks[2], tracks[1]],
		recipes: [null, recipe],
	})
	app.at(0, 119800)
	await advance(400)
	expect(app.player.getState()?.item).toEqual(tracks[2])
	expect(app.mixer.upNext()).toEqual(tracks[1])
	expect(app.playTransitionPreview).not.toHaveBeenCalled()

	app.at(2, 88500)
	await advance()
	app.at(1, 12000)
	await advance(1600)
	expect(app.mixer.session?.index).toBe(2)
	const skipTo = { uri: tracks[2].uri, uid: tracks[2].uid, index: 1 }
	await app.player.play({ uri: context }, playlistOrigin, { skipTo })
	expect(app.play).toHaveBeenLastCalledWith({ uri: context }, playlistOrigin, {
		skipTo,
		seekTo: 0,
	})
	expect(app.mixer.localMix).toBeUndefined()
})

test.each([1500, null])(
	'a local fade waits for a row handoff delayed by %s ms',
	async (delay) => {
		const app = setup()
		app.mixer.setEngine('fade')
		await app.mixer.playLocalMix({
			context,
			queue: [tracks[0], tracks[2]],
			recipes: [recipe],
		})
		app.play.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					if (delay === null) return
					setTimeout(() => {
						app.at(2, 0)
						resolve()
					}, delay)
				})
		)
		await advance()
		app.at(0, 88000)
		await advance()
		app.at(0, 94000)
		await advance(1100)
		expect(app.mixer.fade?.phase).toBe('skip')
		expect(app.volume).toBeCloseTo(0.024)
		if (delay === null) {
			await advance(3500)
			expect(app.mixer.localMix).toBeUndefined()
			expect(app.mixer.stats.fades).toBe(0)
		} else {
			await advance(500)
			expect(app.mixer.fade?.phase).toBe('in')
			expect(app.seekTo).toHaveBeenCalledWith(3000)
			await advance(1000)
			expect(app.mixer.stats.fades).toBe(1)
		}
		expect(app.mixer.fade).toBeNull()
		expect(app.volume).toBe(0.8)
	}
)

test('Next uses Spotify controls when the local row is playing in another playlist', async () => {
	const app = setup()
	await app.mixer.playLocalMix({
		context,
		queue: [tracks[0], tracks[2]],
		recipes: [null],
	})
	app.at(0, 0, { context: { uri: 'spotify:playlist:other' } })
	await app.player.skipToNext()
	expect(app.mixer.localMix).toBeUndefined()
	expect(app.play).toHaveBeenCalledOnce()
	expect(app.player.getState()?.item).toEqual(tracks[1])
})

test('Previous uses Spotify controls after playback leaves the local row', async () => {
	const app = setup()
	await app.mixer.playLocalMix({
		context,
		queue: [tracks[0], tracks[2]],
		recipes: [null],
	})
	await app.player.skipToNext()
	app.at(1, 0)
	await app.player.skipToPrevious()
	expect(app.mixer.localMix).toBeUndefined()
	expect(app.play).toHaveBeenCalledTimes(2)
	expect(app.player.getState()?.item).toEqual(tracks[0])
})

test.each(['disabled', 'repeat-one', 'enabled'])(
	'native local preview returns to the appropriate row when mixing is %s',
	async (mode) => {
		const app = setup()
		await app.mixer.playLocalMix({
			context,
			queue: [tracks[0], tracks[2], tracks[1]],
			recipes: [recipe, null],
		})
		await advance()
		app.at(0, 88500)
		await advance()
		app.at(2, 3000)
		await advance(1600)
		expect(app.mixer.session?.index).toBe(1)
		if (mode === 'disabled') app.mixer.setToggle('enabled', false)
		app.at(2, 119800, { repeat: mode === 'repeat-one' ? 2 : 0 })
		await advance()
		expect(app.mixer.session).toBeNull()
		expect(app.player.getState()?.item).toEqual(
			mode === 'enabled' ? tracks[1] : tracks[2]
		)
		const seekTo = app.play.mock.lastCall?.[2]?.seekTo ?? -1
		if (mode === 'enabled') expect(seekTo).toBe(0)
		else expect(seekTo).toBeGreaterThanOrEqual(119800)
	}
)

test('disabling mixing stops automatic advancement in a Boxsmix session', async () => {
	const app = setup()
	await app.mixer.playLocalMix({
		context,
		queue: [tracks[0], tracks[2], tracks[1]],
		recipes: [null, null],
	})
	app.mixer.setToggle('enabled', false)
	app.at(0, 119800)
	await advance(400)
	expect(app.player.getState()?.item).toEqual(tracks[0])
})

test('a Boxsmix session notifies listeners when playback leaves its queue', async () => {
	const app = setup()
	const changed = vi.fn()
	app.mixer.onLocalMixChanged(changed)
	await app.mixer.playLocalMix({
		context,
		queue: [tracks[0], tracks[2], tracks[1]],
		recipes: [null, null],
	})
	expect(app.mixer.localMix?.context).toBe(context)
	app.at(1, 0)
	await advance(400)
	expect(app.mixer.localMix).toBeUndefined()
	expect(changed).toHaveBeenCalledTimes(2)
})
