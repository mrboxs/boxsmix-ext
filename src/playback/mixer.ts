import { TimeoutError } from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import {
	playSavedPlaylistRow,
	resumePlaylistRow,
	snapshotPlaylistView,
} from '../spotify/playlist-host.ts'
import { blockedBy, itemSpeed, sessionRecipes } from '../spotify/transitions.ts'
import type { SessionTransitions } from '../spotify/transitions.ts'
import { createRecipeLookup } from './recipes.ts'
import { installPlayHistory } from './play-history.ts'
import { patchStartPosition } from './preview-signal.ts'
import type {
	Overlap,
	PlaybackState,
	PlayerEvent,
	PlayerQueue,
	ReadySpicetify,
	Track,
	Transition,
} from '../spotify/spicetify.ts'
import {
	createStorage,
	DEFAULT_SETTINGS,
	isFadeLengthOption,
	isMixBarOption,
} from '../spotify/storage.ts'
import type { Engine, HistoryEntry, ToggleKey } from '../spotify/storage.ts'

type PlanBase = { key: string; from: Track; to: Track; toIdx: number }
type NativePlan = PlanBase & {
	mode: 'native'
	recipe: Transition
	overlap: Overlap
	triggerAt: number
	recovered?: true
}
type FadePlan = PlanBase & {
	mode: 'fade'
	overlap: Overlap | null
	fadeStart: number
	cutAt: number
	entryB: number
	fadeInMs: number
}
type Plan = NativePlan | FadePlan

interface LocalMix {
	context: string
	queue: Array<Track>
	recipes: Array<Transition | null>
	ranked?: SessionTransitions
	index: number
}

interface Session {
	context?: string
	suspendedRow: Pick<Track, 'uri' | 'uid'>
	suspendedPosition: number
	playlistView?: ReturnType<typeof snapshotPlaylistView>
	queue: Array<Track>
	index: number
	chainFrom?: PlaybackState
	playingPreview?: { sessionId?: string; bufferedReturn?: boolean }
	pendingIndex: number | null
	firedAt: number
	signalSentAt: number | null
	plan: NativePlan
	confirmed: boolean
	started: boolean
	replays: Set<{ deadline: number; done: Deferred.Deferred<void> }>
}

interface Handoff {
	done: Deferred.Deferred<void>
	selection?: Track
	pausedByUser?: boolean
}

interface Fade {
	plan: FadePlan
	phase: 'out' | 'skip' | 'in'
	volume: number
	lastSet: number
	reportedVolume: number
	volumeWrites: Array<{ value: number; at: number }>
	drift: number
	elapsedMs: number
	lastTick: number
}

const CLOCK_MS = 50
const MIX_NOW_LEAD_MS = 4000
const PREVIEW_LEAD_MS = 1500
const MIN_PREVIEW_LEAD_MS = 250
// Desktop output measurements put the brief dropout ~126–181 ms after send.
const PREVIEW_MUTE_CENTER_MS = 150
const MIN_HANDOFF_GAIN = 0.03
const HANDOFF_TIMEOUT_MS = 1000
const HANDOFF_OPERATION_TIMEOUT_MS = 4500
const PREVIEW_START_TIMEOUT_MS = 1500
const PREVIEW_CONFIRM_TIMEOUT_MS = 2000
const NATIVE_FAILURE_LIMIT = 3
const NATIVE_COOLDOWN_MS = 60_000
const FREE_TYPES = ['free', 'open', 'shuffle', 'free-tier']

const log = (...args: Array<unknown>) => console.debug('[Boxsmix]', ...args)
const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value))
const isTrack = (track?: Track): track is Track =>
	typeof track?.uri === 'string' && track.uri.startsWith('spotify:track:')
const contextTrack = (track: Track) =>
	!track.provider || track.provider === 'context'
const dynamicTrack = (track: Track) =>
	track.provider === 'queue' || track.provider === 'autoplay'
const spotifyPlaylistMix = (current: PlaybackState | null | undefined) => {
	const metadata = current?.context?.metadata
	return metadata?.mix === 'true' || metadata?.['mix-type'] === 'only-auto'
}
const sameTrack = (actual: Track | undefined, expected: Track) =>
	actual?.uri === expected.uri && actual.uid === expected.uid

// Queue clicks use skipToNext({ uri, uid }), including null UIDs.
function queueSelection(value: unknown) {
	if (
		!value ||
		typeof value !== 'object' ||
		!('uri' in value) ||
		typeof value.uri !== 'string'
	) {
		return
	}
	return {
		uri: value.uri,
		uid:
			'uid' in value && typeof value.uid === 'string' ? value.uid : undefined,
	}
}

const matchesSelection = (row: Track | undefined, selection: Track) =>
	row?.uri === selection.uri && (!selection.uid || row.uid === selection.uid)

const matchesPreviewTrack = (
	item: Track | undefined,
	row: Track | undefined,
	playableUri?: string
) => {
	if (!item || !row) return false
	if (
		item.provider === 'automix/preview' ||
		item.metadata?.is_transition_preview === 'true'
	) {
		return item.uri === row.uri || item.uri === playableUri
	}
	return sameTrack(item, row)
}
const spotifyCall = <A>(call: () => A | PromiseLike<A>) =>
	Effect.tryPromise(() => Promise.resolve(call()))

function quietly<A>(
	call: () => A | PromiseLike<A>,
	message = 'player call failed'
) {
	return spotifyCall(call).pipe(
		Effect.catch((error) => Effect.sync(() => log(message, error)))
	)
}

export function formatTime(ms: number) {
	const seconds = Math.max(0, Math.round(ms / 1000))
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export const tempoChange = (overlap: Overlap) =>
	overlap.isBeatmatched && overlap.speedB ? (overlap.speedB - 1) * 100 : 0

export const signedPercent = (percent: number) =>
	`${percent > 0 ? '+' : ''}${percent.toFixed(1)}%`

export function position(
	state: PlaybackState | null | undefined,
	resumedAt = 0
): number {
	if (!state) return 0
	return (
		state.positionAsOfTimestamp +
		(state.isPaused || state.isBuffering
			? 0
			: (Date.now() - Math.max(state.timestamp, resumedAt)) *
				(state.speed ?? 1))
	)
}

export const mixAt = (plan: Plan) =>
	plan.mode === 'fade' ? plan.fadeStart : plan.overlap.startAMs

function previewDelay(
	{ bpmA, startAMs, isBeatmatched }: Overlap,
	progress: number,
	speed = 1
) {
	if (!isBeatmatched || !bpmA || bpmA < 40 || bpmA > 240 || speed <= 0) return 0
	// If the expected dropout covers a beat or offbeat, move it halfway
	// to the following hit. Keep Spotify's overlap entry point unchanged.
	// The output gap and worker ticks use wall time, not track time.
	const halfBeat = 30000 / bpmA / speed
	const remaining = (startAMs - progress) / speed
	const phase = (remaining - PREVIEW_MUTE_CENTER_MS) % halfBeat
	const hit = phase > halfBeat / 2 ? phase - halfBeat : phase
	const delay = Math.round(hit + halfBeat / 2)
	return Math.abs(hit) < 50 &&
		delay + CLOCK_MS / 2 < remaining - MIN_PREVIEW_LEAD_MS / speed
		? delay
		: 0
}

export const mixLength = (plan: Plan) =>
	plan.mode === 'fade'
		? plan.cutAt - plan.fadeStart
		: (plan.overlap.durationMs ?? 0)

// Join one bar later on both beat grids, keeping the original overlap end.
// Never ask the preview player to seek back to a missed cue.
function nextBarPreview(
	next: NativePlan,
	progress: number,
	duration: number
): NativePlan | null {
	const { overlap } = next
	const { durationBars, durationMs, bpmA, speedA = 1, speedB = 1 } = overlap
	if (
		!overlap.isBeatmatched ||
		durationMs === undefined ||
		![durationMs, speedA, speedB].every((n) => Number.isFinite(n) && n > 0)
	) {
		return null
	}

	let bar: number
	if (durationBars !== undefined) {
		if (!Number.isInteger(durationBars) || durationBars < 2) return null
		bar = durationMs / durationBars
	} else {
		if (!bpmA || bpmA < 40 || bpmA > 240) return null
		bar = 240000 / bpmA / speedA
		if (bar * 2 > durationMs) return null
	}
	const startAMs = Math.round(overlap.startAMs + bar * speedA)
	const startBMs = Math.round((overlap.startBMs ?? 0) + bar * speedB)
	if (
		!Number.isFinite(startBMs) ||
		!(
			progress < startAMs - MIN_PREVIEW_LEAD_MS &&
			startAMs + Math.floor(bar * speedA) <= duration
		)
	) {
		return null
	}
	const adjusted = {
		...overlap,
		startAMs,
		startBMs,
		durationMs: Math.round(durationMs - bar),
		...(durationBars === undefined ? {} : { durationBars: durationBars - 1 }),
	}
	return {
		...next,
		recovered: true,
		overlap: adjusted,
		recipe: { ...next.recipe, overlap: adjusted },
		triggerAt: startAMs - PREVIEW_LEAD_MS,
	}
}

function startClock(tick: () => void) {
	let url: string | undefined
	try {
		// Spotify throttles main-thread timers when the window is minimized.
		url = URL.createObjectURL(
			new Blob([`setInterval(() => postMessage(0), ${CLOCK_MS})`], {
				type: 'text/javascript',
			})
		)
		new Worker(url).onmessage = tick
		return
	} catch (error) {
		log('worker clock unavailable, using setInterval', error)
	} finally {
		if (url) URL.revokeObjectURL(url)
	}
	setInterval(tick, CLOCK_MS)
}

export function createMixer(spicetify: ReadySpicetify) {
	const {
		PlayerAPI: player,
		PlaylistMixingAPI: mixingAPI,
		ProductStateAPI: product,
		PlaybackAPI: playback,
	} = spicetify.Platform
	const { LocalStorage, Player } = spicetify
	const recordResume = installPlayHistory(spicetify.Platform.PlayHistoryAPI)
	let showIsland: ((plan: Plan) => boolean) | undefined
	function notifyMix(plan: Plan, message: string) {
		if (!settings.notify) return
		if (settings.island && showIsland?.(plan)) return
		showNotification(message)
	}
	function showNotification(message: string, isError = false) {
		try {
			if (spicetify.showNotification) {
				spicetify.showNotification(message, isError)
			} else {
				spicetify.Snackbar?.enqueueSnackbar?.(message, {
					variant: isError ? 'error' : 'default',
				})
			}
		} catch (error) {
			log('could not show notification', error)
		}
	}
	const volumeControl = playback?.setVolume ? playback : Player
	const writeVolume = volumeControl?.setVolume?.bind(volumeControl)
	const storage = createStorage(LocalStorage)
	const { settings, history, stats } = storage
	const previewPlayer = mixingAPI?._transitionAPI?._previewPlayer
	const hasNative = !!(
		(typeof mixingAPI?.getAutoTransitionForTrackPair === 'function' ||
			typeof mixingAPI?._automixClient?.getComputedTransitions ===
				'function') &&
		typeof mixingAPI.playTransitionPreview === 'function' &&
		typeof mixingAPI.isTransitionPreviewActive === 'function' &&
		previewPlayer &&
		typeof player.sendSignal === 'function'
	)

	let account = 'unknown'
	// A transient Spotify outage must not outlive this player instance.
	const nativeState = {
		failures: 0,
		retryAt: 0,
		get broken() {
			return Date.now() < this.retryAt
		},
	}
	let failedPair: Pick<PlanBase, 'from' | 'to'> | undefined
	let warnedForced = false
	let session: Session | null = null
	let latePreview: Session | undefined
	let plan: Plan | null = null
	let planKey = ''
	let planRevision = 0
	let recoveryKey = ''
	let seekPastCue: NativePlan | undefined
	let planning: symbol | undefined
	let localMix: LocalMix | undefined
	const localMixListeners = new Set<() => void>()
	const lookupRecipe = createRecipeLookup(mixingAPI)
	let preparedQueue:
		| { context?: string; tracks: Array<Track>; visible: Array<Track> }
		| undefined
	let queueRevision = 0
	let staleQueueKey = ''
	let previewStartPending = false
	let previewWake: { at: number; resolve: () => void } | undefined
	let busy = false
	let handingBack: Handoff | undefined
	let lastReason = ''
	let skippedKey = ''
	let fade: Fade | null = null
	let resumedAt: number | undefined = 0
	let restoringVolume = false
	let volumeRecoveryPending = !!storage.pendingRestore
	let volumeOverride = 0

	const original = {
		seek: player.seekTo,
		next: player.skipToNext,
		previous: player.skipToPrevious,
		queue: player.getQueue?.bind(player),
	}
	const previewStates = new WeakMap<PlaybackState, PlaybackState>()
	const nativeStateOf = (current: PlaybackState) =>
		previewStates.get(current) ?? current
	const state = () => {
		const current = player.getState()
		return current ? nativeStateOf(current) : current
	}
	const isFree = () => FREE_TYPES.includes(account)
	const mixing = () => session?.pendingIndex != null || fade !== null

	function previewActive(current = state()) {
		if (current?.item?.metadata?.is_transition_preview === 'true') return true
		try {
			return mixingAPI?.isTransitionPreviewActive?.() === true
		} catch {
			return false
		}
	}

	function resetNativeFailures() {
		nativeState.failures = 0
		nativeState.retryAt = 0
		failedPair = undefined
	}

	function useNative() {
		if (!hasNative || settings.engine === 'fade') {
			return false
		}
		return settings.engine === 'native' || (!isFree() && !nativeState.broken)
	}

	function canRestoreQueue() {
		return Boolean(player.skipTo && player.canSendSignal?.(STOP_PREVIEW))
	}

	function mixable(track?: Track): track is Track {
		return (
			isTrack(track) &&
			(contextTrack(track) ||
				(canRestoreQueue() &&
					((track.provider === 'queue' && settings.manualQueue) ||
						(track.provider === 'autoplay' && settings.autoplay))))
		)
	}

	function allowsFade() {
		return (
			settings.engine !== 'native' && (!useNative() || settings.fallbackFade)
		)
	}

	function engineLabel() {
		if (settings.engine === 'fade') return 'Smooth fade'
		if (settings.engine === 'native') {
			return hasNative
				? 'Beat-match only'
				: 'Beat-match unavailable in this Spotify build'
		}
		if (!hasNative) {
			return 'Smooth fade · Beat-match unavailable in this Spotify build'
		}
		if (isFree()) return 'Smooth fade · Spotify Free'
		if (nativeState.broken) {
			return 'Smooth fade · Beat-match will retry automatically'
		}
		return settings.fallbackFade
			? 'Beat-match, smooth fade as backup'
			: 'Beat-match'
	}

	const detectAccount = Effect.gen(function* () {
		const direct = yield* spotifyCall(() => product?.getValues?.())
		const values =
			direct ??
			(yield* spotifyCall(() => product?.productStateApi?.getValues?.()))
		const type = (values?.type ?? values?.get?.('type'))?.toLowerCase()
		if (!type) return
		account = type
	}).pipe(
		Effect.catchCause((cause) =>
			Effect.sync(() => log('could not read account type', cause))
		),
		Effect.ensuring(Effect.sync(replan))
	)

	function makeFadePlan(
		base: PlanBase,
		overlap: Overlap | null,
		duration: number
	): FadePlan | null {
		if (!(duration > 20000)) return null
		const fadeMs = clamp(
			(settings.fadeSec || DEFAULT_SETTINGS.fadeSec) * 1000,
			1000,
			20000
		)
		const recipe =
			overlap && overlap.startAMs > 30000 && overlap.startAMs < duration - 1000
				? overlap
				: null
		let cutAt = duration - 250
		let entryB = 0
		if (recipe) {
			cutAt = Math.min(
				cutAt,
				recipe.startAMs +
					Math.min((recipe.durationMs ?? 0) / 2 || fadeMs, fadeMs)
			)
			const startB = recipe.startBMs ?? 0
			if (settings.smartEntry && startB > 1500) {
				entryB = Math.min(45000, Math.round(startB))
			}
		}
		return {
			...base,
			mode: 'fade',
			overlap: recipe,
			fadeStart: Math.max(0, cutAt - fadeMs),
			cutAt,
			entryB,
			fadeInMs: Math.min(fadeMs, 900),
		}
	}

	function pairKey(
		from: Track | undefined,
		to: Track | undefined,
		toIdx: number,
		current: PlaybackState
	) {
		return JSON.stringify([
			current.context?.uri,
			from?.uri,
			from?.uid,
			from && itemSpeed(from),
			from?.provider,
			to?.uri,
			to?.uid,
			to && itemSpeed(to),
			to?.provider,
			toIdx,
			current.repeat === 2,
		])
	}

	function prepareQueue(next: NativePlan, current: PlaybackState) {
		preparedQueue = undefined
		const revision = queueRevision
		const visible = [...(current.nextItems ?? [])]
		return quietly(
			() => original.queue?.(),
			'could not snapshot the queue'
		).pipe(
			Effect.tap((result) =>
				Effect.sync(() => {
					if (
						plan !== next ||
						queueRevision !== revision ||
						state()?.context?.uri !== current.context?.uri
					) {
						return
					}
					const tracks = [
						...(result?.queued ?? []),
						...(result?.nextUp ?? []),
					].slice(0, 150)
					if (
						visible.every((track, index) => sameTrack(tracks[index], track))
					) {
						preparedQueue = { context: current.context?.uri, tracks, visible }
					}
				})
			)
		)
	}

	function ensurePlan(
		from: Track | undefined,
		to: Track | undefined,
		toIdx: number,
		current: PlaybackState,
		inSession: boolean
	) {
		const key = pairKey(from, to, toIdx, current)
		if (key === planKey || key === staleQueueKey) return
		staleQueueKey = ''
		planning = undefined
		planKey = key
		if (key !== recoveryKey) recoveryKey = ''
		preparedQueue = undefined
		if (key !== skippedKey) skippedKey = ''
		if (
			failedPair &&
			(!sameTrack(from, failedPair.from) || !sameTrack(to, failedPair.to))
		) {
			failedPair = undefined
		}
		plan = null
		lastReason = ''
		if (!isTrack(from)) {
			return void (lastReason = 'The current item is not a song')
		}
		if (!to) return void (lastReason = 'Nothing up next')
		if (!isTrack(to)) return void (lastReason = 'The next item is not a song')
		// During track changes Spotify can briefly report the playing song as its own next item.
		if (to.uri === from.uri) {
			return void (lastReason = 'Next song is the same song')
		}
		if (current.repeat === 2) return void (lastReason = 'Repeat-one is on')
		if (key === skippedKey) {
			return void (lastReason = `Skipping this mix. ${to.name ?? 'The next song'} plays normally.`)
		}

		const fallback = settings.engine === 'auto' && !!failedPair
		const native =
			!fallback && useNative() && (Boolean(localMix) || mixable(to))
		const canFade = !inSession && (fallback || allowsFade())
		if (!native && !canFade) {
			lastReason = hasNative
				? 'Beat-match is off for this queue source'
				: 'Beat-match unavailable in this Spotify build'
			return
		}

		const request = Symbol()
		planning = request
		Effect.runFork(
			Effect.gen(function* () {
				const base: PlanBase = { key, from, to, toIdx }
				const recipe = localMix
					? localMix.recipes[toIdx - 1]
					: yield* lookupRecipe(base, native, settings, current.duration)
				if (key !== planKey || planning !== request) return
				// Keep a rejected pair distinct from a missing recipe. Only the latter
				// should trigger a fallback fade when native playback is available.
				const overlap =
					recipe?.overlap ?? localMix?.ranked?.pairs[toIdx - 1]?.[0]?.overlap
				if (native && overlap && overlap.startAMs > 0) {
					const blocked = blockedBy(overlap, settings)
					if (blocked === 'beat') {
						lastReason = 'Spotify could not beat-match this pair'
						return
					}
					if (blocked === 'tempo') {
						lastReason = `Tempo change ${signedPercent(tempoChange(overlap))} exceeds your ${settings.maxTempo}% limit`
						return
					}
					if (!recipe) return
					plan = {
						...base,
						mode: 'native',
						recipe,
						overlap,
						triggerAt: overlap.startAMs - PREVIEW_LEAD_MS,
					}
					if (!inSession) {
						yield* Effect.forkDetach(prepareQueue(plan, current), {
							startImmediately: true,
						})
					}
				} else if (canFade) {
					plan = makeFadePlan(
						base,
						overlap && overlap.startAMs > 0 ? overlap : null,
						current.duration
					)
					if (!plan) lastReason = 'Song is too short to fade'
				} else {
					lastReason = 'Spotify has no transition for this pair'
				}
				if (plan) {
					log(`planned ${plan.mode} at ${formatTime(mixAt(plan))}`, plan)
				}
			}).pipe(
				Effect.ensuring(
					Effect.sync(() => {
						if (planning === request) planning = undefined
					})
				)
			)
		)
	}

	function pendingReplay(active: Session) {
		if (session !== active) return
		const now = Date.now()
		for (const replay of active.replays) {
			if (now < replay.deadline) return replay
		}
	}

	function waitForReplay(active: Session) {
		return Effect.gen(function* () {
			for (
				let replay = pendingReplay(active);
				replay;
				replay = pendingReplay(active)
			) {
				yield* Deferred.await(replay.done).pipe(
					Effect.timeout(Math.max(0, replay.deadline - Date.now())),
					Effect.ignore
				)
			}
		})
	}

	function playPreview(
		next: NativePlan,
		activeSession: Session,
		previous: Session | null,
		stillWanted: (current: PlaybackState | null | undefined) => boolean
	) {
		if (!previewPlayer || !mixingAPI.playTransitionPreview) return Effect.void
		const send = player.sendSignal
		const pause = player.pause
		const active = previewPlayer.isTransitionPreviewActive
		const signalResult = Deferred.makeUnsafe<unknown>()
		let settled = false
		let delayed = false
		function discardLatePreview(
			this: typeof player,
			signal: string,
			payload: unknown,
			...args: Array<unknown>
		) {
			if (signal === 'automix-preview') return Promise.resolve()
			return send.call(this, signal, payload, ...args)
		}

		return Effect.gen(function* () {
			const runPromise = Effect.runPromiseWith(yield* Effect.context())
			// The editor would pause playback and stop the running preview before starting a new one.
			player.pause = () => Promise.resolve()
			previewPlayer.isTransitionPreviewActive = () => false
			player.sendSignal = function sendSignal(signal, payload, ...args) {
				if (signal !== 'automix-preview') {
					return send.call(this, signal, payload, ...args)
				}
				const forward = (): unknown => {
					if (
						handingBack ||
						session !== activeSession ||
						activeSession.signalSentAt !== null ||
						player.sendSignal !== sendSignal
					) {
						return Promise.resolve()
					}
					if (pendingReplay(activeSession)) {
						return runPromise(waitForReplay(activeSession)).then(forward)
					}
					// Sample at send time. A fixed seek ahead can cut the next beat.
					const current = state()
					const { overlap } = next
					const startMs = position(current)
					if (
						!stillWanted(current) ||
						startMs < next.triggerAt ||
						startMs >= overlap.startAMs - MIN_PREVIEW_LEAD_MS
					) {
						session = previous
						return Promise.resolve()
					}
					if (!delayed) {
						const delay = previewDelay(overlap, startMs, current?.speed)
						const at = Date.now() + delay - CLOCK_MS / 2
						if (
							delay &&
							at + CLOCK_MS < activeSession.firedAt + PREVIEW_START_TIMEOUT_MS
						) {
							player.pause = pause
							delayed = true
							return new Promise<void>((resolve) => {
								previewWake = { at, resolve }
							}).then(forward)
						}
					}
					const patched = patchStartPosition(
						payload,
						Math.round(startMs + (overlap.isBeatmatched ? 0 : 120))
					)
					if (patched) payload = patched
					else if (next.recovered) {
						session = previous
						return Promise.resolve()
					} else {
						log('could not patch preview position, using the Spotify lead-in')
					}
					player.pause = pause
					previewPlayer.isTransitionPreviewActive = active
					recoveryKey = ''
					activeSession.signalSentAt = Date.now()
					return send.call(this, signal, payload, ...args)
				}
				const result = forward()
				Deferred.doneUnsafe(signalResult, Effect.succeed(result))
				return result
			}
			const startupDeadline = Effect.gen(function* () {
				yield* Effect.sleep(PREVIEW_START_TIMEOUT_MS)
				while (pendingReplay(activeSession)) {
					yield* waitForReplay(activeSession)
					if (session !== activeSession) return
					yield* Effect.sleep(PREVIEW_START_TIMEOUT_MS)
				}
				if (activeSession.signalSentAt === null) {
					return yield* new TimeoutError()
				}
			})
			yield* spotifyCall(async () => {
				try {
					await mixingAPI.playTransitionPreview?.(
						next.recipe,
						activeSession.context,
						next.from.uri,
						next.to.uri
					)
				} finally {
					settled = true
					if (previewStartPending) {
						previewStartPending = false
						if (player.sendSignal === discardLatePreview) {
							player.sendSignal = send
						}
						planKey = ''
					}
				}
			}).pipe(
				// Spotify can return before dispatching the signal, or dispatch
				// without awaiting it. Keep the guard until both have finished.
				Effect.andThen(Deferred.await(signalResult)),
				Effect.flatMap((result) => spotifyCall(() => result)),
				Effect.raceFirst(startupDeadline)
			)
		}).pipe(
			Effect.ensuring(
				Effect.sync(() => {
					// Spotify does not expose cancellation for the underlying preview call.
					previewStartPending = !settled
					player.sendSignal = settled ? send : discardLatePreview
					previewWake?.resolve()
					previewWake = undefined
					player.pause = pause
					previewPlayer.isTransitionPreviewActive = active
				})
			)
		)
	}

	function scheduledPreview(
		next: NativePlan,
		progress: number,
		duration: number
	) {
		if (progress < next.overlap.startAMs - MIN_PREVIEW_LEAD_MS) return next
		return recoveryKey === next.key
			? nextBarPreview(next, progress, duration)
			: null
	}

	function tryPreview(
		next: NativePlan,
		current: PlaybackState,
		progress: number
	) {
		// Require playback in the lead-in. A jump from far away could be a
		// remote seek, and Spotify can report the old position after a local seek.
		const remaining = next.overlap.startAMs - progress
		if (
			remaining > MIN_PREVIEW_LEAD_MS &&
			remaining <= MIX_NOW_LEAD_MS &&
			next !== seekPastCue
		) {
			recoveryKey = next.key
		}
		if (current.isBuffering) return false
		const cue = scheduledPreview(next, progress, current.duration)
		if (!cue) {
			recoveryKey = ''
			lastReason = 'Mix point passed. Seek back to try again.'
			return false
		}
		lastReason = ''
		if (remaining > MIX_NOW_LEAD_MS) recoveryKey = ''
		if (progress < cue.triggerAt) return false
		if (previewStartPending) {
			// A timed-out Spotify call still owns the shared signal hook. Use
			// only this new, eligible pair's cue until that call settles.
			if (!session && !cue.recovered && settings.engine === 'auto') {
				fadeInstead(cue, current)
			}
			return false
		}
		if (cue.recovered) recoveryKey = ''
		fire(cue)
		return true
	}

	function fire(next: NativePlan) {
		busy = true
		plan = null
		planKey = ''
		const previous = session ? { ...session } : null
		const revision = planRevision
		let firedSession: Session | undefined
		// While Spotify prepares the signal, session already points to the
		// proposed transition. Validate against the source that actually owns
		// the play order, never the provisional session's snapshot.
		function stillWanted(current: PlaybackState | null | undefined) {
			if (
				revision !== planRevision ||
				!settings.enabled ||
				!useNative() ||
				!current?.item ||
				spotifyPlaylistMix(current) ||
				current.isPaused ||
				current.isBuffering ||
				current.repeat === 2
			) {
				return false
			}
			if (previous) {
				if (currentSessionIndex(previous, current.item) !== previous.index) {
					return false
				}
			} else if (previewActive(current) && !ownsPreview(firedSession)) {
				return false
			}

			const order = previous ?? matchingLocalMix(current)
			const index = order ? order.index + 1 : 1
			const from = previous ? previous.queue[previous.index] : current.item
			const to = order ? order.queue[index] : current.nextItems?.[0]
			return (
				(!!localMix || mixable(to)) &&
				pairKey(from, to, index, current) === next.key
			)
		}

		Effect.runFork(
			Effect.gen(function* () {
				const latest = state()
				if (!latest?.item || !stillWanted(latest)) return
				const chainFrom = session ? latest : undefined
				if (!session) {
					const visibleQueue = latest.nextItems ?? []
					const snapshot = preparedQueue
					const queue =
						snapshot &&
						snapshot.context === latest.context?.uri &&
						visibleQueue.length === snapshot.visible.length &&
						visibleQueue.every((track, index) =>
							sameTrack(snapshot.visible[index], track)
						)
							? snapshot.tracks
							: visibleQueue
					preparedQueue = undefined
					session = {
						context: latest.context?.uri,
						suspendedRow: { uri: latest.item.uri, uid: latest.item.uid },
						suspendedPosition: latest.positionAsOfTimestamp,
						playlistView: localMix
							? undefined
							: snapshotPlaylistView(
									player,
									latest.context?.uri,
									latest.item,
									next.to
								),
						queue:
							localMix?.queue ??
							[latest.item, ...queue.slice(0, 150)].map((track) => ({
								uri: track.uri,
								uid: track.uid,
								name: track.name,
								duration: track.duration,
								artists: track.artists,
								provider: track.provider,
								album: track.album,
								metadata: track.metadata,
								formatListAttributes: track.formatListAttributes,
							})),
						index: localMix?.index ?? 0,
						pendingIndex: null,
						firedAt: 0,
						signalSentAt: null,
						plan: next,
						confirmed: false,
						started: false,
						replays: new Set(),
					}
				}
				const previewOverlap = { ...next.overlap }
				latePreview = undefined
				session.chainFrom = chainFrom ?? undefined
				session.playingPreview = undefined
				session.pendingIndex = next.toIdx
				session.firedAt = Date.now()
				session.signalSentAt = null
				session.plan = {
					...next,
					recipe: { ...next.recipe, overlap: previewOverlap },
					overlap: previewOverlap,
				}
				session.confirmed = false
				session.started = false
				firedSession = session

				yield* playPreview(session.plan, session, previous, stillWanted)
			}).pipe(
				Effect.catchCause((error) =>
					Effect.gen(function* () {
						if (firedSession) {
							yield* waitForReplay(firedSession)
							if (handingBack || session !== firedSession) return
						}
						if (session?.signalSentAt != null) return
						if (next.recovered || !stillWanted(state())) {
							session = previous
							return
						}
						log('native transition failed', error)
						session = previous
						nativeFailed(next, state())
					})
				),
				Effect.ensuring(
					Effect.sync(() => {
						busy = false
					})
				)
			)
		)
	}

	function nativeFailed(
		next: NativePlan,
		current: PlaybackState | null | undefined
	) {
		recoveryKey = ''
		// Failure to join late says nothing about normal preview support.
		if (
			next.recovered ||
			!settings.enabled ||
			!useNative() ||
			!current ||
			current.isPaused ||
			current.isBuffering ||
			spotifyPlaylistMix(current) ||
			!matchesPreviewTrack(
				current.item,
				next.from,
				next.overlap.trackAPlayableUri
			) ||
			!sameTrack(upNext(current), next.to)
		) {
			return
		}
		if (settings.engine === 'native') {
			planKey = next.key
			if (!warnedForced) {
				warnedForced = true
				showNotification(
					'Boxsmix could not play the beat-match preview. Try Auto in the mix engine menu.',
					true
				)
			}
			return
		}
		failedPair = { from: next.from, to: next.to }
		nativeState.failures++
		if (nativeState.failures >= NATIVE_FAILURE_LIMIT) {
			nativeState.retryAt = Date.now() + NATIVE_COOLDOWN_MS
			showNotification(
				'Boxsmix switched to Smooth fade. Beat-match will retry in a minute.'
			)
		}
		if (session) {
			// Resume the playing row before fading through the real queue.
			void handBack(next.from, position(current))
			return
		}

		fadeInstead(next, current)
	}

	function fadeInstead(next: NativePlan, current: PlaybackState) {
		const fallback = makeFadePlan(
			{ key: next.key, from: next.from, to: next.to, toIdx: next.toIdx },
			next.overlap,
			current.duration
		)
		if (!fallback) return
		fallback.fadeStart = Math.max(
			fallback.fadeStart,
			position(current, resumedAt)
		)
		if (fallback.cutAt - fallback.fadeStart < 2500) {
			fallback.cutAt = Math.min(
				current.duration - 250,
				fallback.fadeStart + 3000
			)
		}
		if (fallback.cutAt - fallback.fadeStart > 500) startFade(fallback)
	}

	function recordMix(mix: Plan) {
		const base = {
			at: Date.now(),
			from: mix.from.name ?? '',
			to: mix.to.name ?? '',
		}
		let entry: HistoryEntry
		if (mix.mode === 'fade') {
			entry = {
				...base,
				kind: 'fade',
				fadeSec: Math.round(mixLength(mix) / 1000),
			}
			stats.fades++
		} else {
			const overlap = mix.overlap
			const change = tempoChange(overlap)
			entry = {
				...base,
				kind: 'native',
				beat: !!overlap.isBeatmatched,
				bpmA: overlap.bpmA ? Math.round(overlap.bpmA) : null,
				bpmB: overlap.bpmB ? Math.round(overlap.bpmB) : null,
				tempo: Math.round(change * 10) / 10,
				overlapMs: Math.round(overlap.durationMs ?? 0),
			}
			if (overlap.isBeatmatched) stats.beatmatched++
			stats.overlapMs += overlap.durationMs ?? 0
			stats.tempoSum += Math.abs(change)
		}
		stats.mixes++
		storage.appendHistory(history, entry)
		storage.save('stats', stats)
	}

	function getVolume() {
		try {
			const volume = Player?.getVolume?.() ?? playback?._volume
			return typeof volume === 'number' && volume >= 0 && volume <= 1
				? volume
				: null
		} catch {
			return null
		}
	}

	function setVolume(value: number) {
		const volume = clamp(value, 0, 1)
		if (!writeVolume) return Effect.succeed(false)
		return spotifyCall(() => writeVolume(volume)).pipe(
			Effect.as(true),
			Effect.catch((error) =>
				Effect.sync(() => {
					log('could not set volume', error)
					return false
				})
			)
		)
	}

	function startFade(next: FadePlan) {
		const volume = getVolume()
		plan = null
		if (volume === null || !writeVolume) {
			lastReason = 'Spotify volume controls are unavailable'
			return
		}
		fade = {
			plan: next,
			phase: 'out',
			volume,
			lastSet: volume,
			reportedVolume: volume,
			volumeWrites: [],
			drift: 0,
			elapsedMs: 0,
			lastTick: Date.now(),
		}
		storage.save('restoreVol', { v: volume, at: Date.now() })
		volumeRecoveryPending = true
		notifyMix(next, `🎚️ Fading into ${next.to.name ?? 'the next song'}`)
	}

	function applyGain(active: Fade, gain: number) {
		const volume = active.volume * gain
		if (
			Math.abs(volume - active.lastSet) < 0.004 &&
			gain > MIN_HANDOFF_GAIN &&
			gain < 1
		) {
			return
		}
		active.lastSet = volume
		if (active.phase === 'out') {
			active.volumeWrites.push({ value: volume, at: Date.now() })
		}
		Effect.runFork(setVolume(volume))
	}

	function clearVolumeRecovery() {
		volumeRecoveryPending = false
		storage.clearVolumeRecovery()
	}

	function restoreVolume(volume: number, startup = false) {
		const override = volumeOverride
		const initialVolume = getVolume()
		restoringVolume = true
		Effect.runFork(
			Effect.gen(function* () {
				if (startup) {
					yield* Effect.sleep(1500)
					if (override !== volumeOverride) return
					// A change made while Spotify loads takes precedence over the saved volume.
					const currentVolume = getVolume()
					if (
						initialVolume !== null &&
						currentVolume !== null &&
						currentVolume !== initialVolume
					) {
						clearVolumeRecovery()
						return
					}
				}
				for (
					let attempt = 0;
					attempt < 3 && override === volumeOverride;
					attempt++
				) {
					yield* setVolume(volume).pipe(Effect.timeout(300), Effect.ignore)
					if (
						!startup ||
						Math.abs((getVolume() ?? Infinity) - volume) > 0.005
					) {
						yield* Effect.sleep(300)
					}
					if (override !== volumeOverride) return
					const reported = getVolume()
					if (reported !== null && Math.abs(reported - volume) <= 0.005) {
						clearVolumeRecovery()
						return
					}
				}
			}).pipe(
				Effect.ensuring(
					Effect.sync(() => {
						restoringVolume = false
					})
				)
			)
		)
	}

	function endFade(result: 'done' | 'cancel' | 'user') {
		if (!fade) return
		const active = fade
		fade = null
		if (result === 'user') {
			clearVolumeRecovery()
		} else {
			restoreVolume(active.volume)
		}
		if (result === 'done') recordMix(active.plan)
	}

	function beginFadeIn(active: Fade, seek: boolean) {
		active.phase = 'in'
		active.elapsedMs = 0
		const entry = active.plan.entryB
		if (seek && entry > 0) {
			Effect.runFork(
				quietly(() => {
					if (fade === active) return original.seek.call(player, entry)
				})
			)
		}
	}

	function stepFade(active: Fade, current: PlaybackState | null | undefined) {
		const now = Date.now()
		const next = active.plan

		// Count only unbuffered time for the handoff deadline and fade-in.
		if (resumedAt !== undefined && active.phase !== 'out') {
			active.elapsedMs += now - Math.max(active.lastTick, resumedAt)
		}
		active.lastTick = now

		if (active.phase === 'skip') {
			if (!current?.item || current.item.uri === next.from.uri) {
				if (active.elapsedMs >= HANDOFF_TIMEOUT_MS) endFade('cancel')
				return
			}
			if (current.item.uri !== next.to.uri) return endFade('cancel')
			if (current.isBuffering) return
			beginFadeIn(active, true)
			return
		}
		if (active.phase === 'out') {
			if (current?.repeat === 2) return endFade('cancel')
			if (current?.item?.uri === next.to.uri) {
				if (!current.isBuffering) beginFadeIn(active, false)
				return
			}
			// Only infer volume overrides before the handoff, when Spotify reports are more reliable.
			active.volumeWrites = active.volumeWrites.filter(
				(write) => now - write.at <= 1500
			)
			const volume = getVolume()
			if (volume !== null) {
				const expected =
					Math.abs(volume - active.lastSet) <= 0.02 ||
					Math.abs(volume - active.reportedVolume) <= 0.02 ||
					active.volumeWrites.some(
						(write) => Math.abs(volume - write.value) <= 0.02
					)
				if (!expected && Math.abs(volume - active.lastSet) > 0.08) {
					if (++active.drift >= 4) endFade('user')
					return
				}
				active.reportedVolume = volume
			}
			active.drift = 0

			if (
				!current ||
				!sameTrack(current.item, next.from) ||
				staleQueueKey === next.key
			) {
				return endFade('cancel')
			}
			// An omitted queue during buffering is not a confirmed queue change.
			if (current.isBuffering && !current.nextItems) return
			if (!sameTrack(upNext(current), next.to)) return endFade('cancel')
			if (current.isPaused || current.isBuffering) return
			const progress = position(current, resumedAt)
			if (progress < next.fadeStart - 1500) return endFade('cancel')
			active.elapsedMs = progress - next.fadeStart
			const fraction = clamp(
				active.elapsedMs / Math.max(1, mixLength(next)),
				0,
				1
			)
			if (fraction >= 1 || progress >= current.duration - 200) {
				const mix = matchingLocalMix(current)
				if (localMix && !mix) return endFade('cancel')
				applyGain(active, MIN_HANDOFF_GAIN)
				active.phase = 'skip'
				active.elapsedMs = 0
				Effect.runFork(
					spotifyCall(async () => {
						if (fade !== active) return
						if (!mix) return original.next.call(player)
						await playLocalRow(mix, next.toIdx)
					}).pipe(
						Effect.catch((error) =>
							Effect.sync(() => {
								log('skip failed', error)
								if (fade === active) endFade('cancel')
							})
						)
					)
				)
			} else {
				// Keep a quiet signal across the handoff instead of muting Spotify.
				applyGain(
					active,
					Math.max(MIN_HANDOFF_GAIN, Math.cos((fraction * Math.PI) / 2))
				)
			}
			return
		}

		if (current?.item?.uri !== next.to.uri) return endFade('cancel')
		if (current.isBuffering) return
		if (current.isPaused) return endFade('done')
		const fraction = clamp(active.elapsedMs / Math.max(1, next.fadeInMs), 0, 1)
		if (fraction >= 1) return endFade('done')
		applyGain(
			active,
			Math.max(MIN_HANDOFF_GAIN, Math.sin((fraction * Math.PI) / 2))
		)
	}

	function currentSessionIndex(active: Session, item: Track | undefined) {
		const pending = active.pendingIndex
		const { plan: transition } = active
		if (
			pending !== null &&
			matchesPreviewTrack(
				item,
				active.queue[pending],
				transition.overlap.trackBPlayableUri
			)
		) {
			return pending
		}
		const row = active.queue[active.index]
		const playable = sameTrack(row, transition.to)
			? transition.overlap.trackBPlayableUri
			: transition.overlap.trackAPlayableUri
		if (matchesPreviewTrack(item, row, playable)) return active.index
	}

	function currentTrack(active: Session, item: Track | undefined) {
		const index = currentSessionIndex(active, item)
		return index === undefined ? undefined : active.queue[index]
	}

	function ownsPreview(active: Session | undefined) {
		return (
			active !== undefined &&
			previewPlayer?._currentOverlap === active.plan.overlap
		)
	}

	function recoverLatePreview(current: PlaybackState | null | undefined) {
		const missed = latePreview
		const item = current?.item
		if (!missed || session || !current || !item) return
		const { plan: attempted, context } = missed
		if (item.metadata?.is_transition_preview === 'true') {
			latePreview = undefined
			const previewContext = current.context?.uri
			if (
				!ownsPreview(missed) ||
				(previewContext &&
					previewContext !== context &&
					previewContext !== 'spotify:mixing:preview') ||
				(!matchesPreviewTrack(
					item,
					attempted.from,
					attempted.overlap.trackAPlayableUri
				) &&
					!matchesPreviewTrack(
						item,
						attempted.to,
						attempted.overlap.trackBPlayableUri
					))
			) {
				return
			}
			session = missed
			endFade('cancel')
			resetNativeFailures()
			replan()
		} else if (
			current.context?.uri !== context ||
			!sameTrack(item, attempted.from)
		) {
			latePreview = undefined
		}
	}

	function queueUpdated(queue: PlayerQueue) {
		queueRevision++
		preparedQueue = undefined
		if (
			localMix ||
			(session && (session.signalSentAt !== null || session.chainFrom))
		) {
			return
		}

		const current = state()
		if (!current?.item || (!queue.nextUp && !queue.queued?.length)) return
		const next = queue.queued?.[0] ?? queue.nextUp?.[0]
		const announced = pairKey(queue.current ?? current.item, next, 1, current)
		const visible = pairKey(current.item, current.nextItems?.[0], 1, current)
		// A queue event can precede getState(). Discard the old lookup or
		// startup and avoid planning that same stale pair again in the gap.
		staleQueueKey = visible === announced ? '' : visible
		if (staleQueueKey || (session && session.plan.key !== announced)) {
			replan()
		} else if (session && queue.nextUp) {
			const tail = [...(queue.queued ?? []), ...queue.nextUp]
			session.queue.splice(1, Infinity, ...tail.slice(0, 150))
		}
	}

	function queueFromPreview(queue: PlayerQueue | null, sync = false) {
		const item = queue?.current
		const missed = latePreview
		const active = session ?? (ownsPreview(missed) ? missed : undefined)
		if (!active || !item || !queue.nextUp) {
			return queue
		}
		const rolledBack = isChainRollback(active, item)
		const pendingChain =
			active.chainFrom !== undefined && active.signalSentAt === null
		const playing = rolledBack
			? active.queue[active.index]
			: item.provider === 'automix/preview' || pendingChain
				? currentTrack(active, item)
				: undefined
		if (!playing) return queue
		// A preview suspends the original queue. Exclude rows already heard,
		// keeping distinct occurrences of the same song by their Spotify UID.
		const index = active.queue.indexOf(playing)
		const played = active.queue.slice(0, index + 1)
		// Spotify Desktop flattens queued and Autoplay rows into context rows
		// during preview. Newly added manual rows retain their q-prefixed UID.
		const sources = new Map(
			active.queue.filter(dynamicTrack).map((row) => [row.uid, row])
		)
		const queued = [...(queue.queued ?? [])]
		const context: Array<Track> = []
		for (const row of queue.nextUp) {
			const known = row.uid ? sources.get(row.uid) : undefined
			const provider =
				known && sameTrack(known, row)
					? known.provider
					: row.uid && /^q[0-9a-f]{16}$/.test(row.uid)
						? 'queue'
						: row.provider
			const restored = provider === row.provider ? row : { ...row, provider }
			if (provider === 'queue') queued.push(restored)
			else context.push(restored)
		}
		const anchor = played.findLast((track) => track.provider !== 'queue')
		const offset = anchor
			? context.findIndex((track) => sameTrack(track, anchor))
			: -1
		const nextUp = context.slice(offset + 1)
		const remaining = queued.filter(
			(track) => !played.some((row) => sameTrack(row, track))
		)
		if (
			sync &&
			active === session &&
			!localMix &&
			!handingBack &&
			!rolledBack &&
			(offset >= 0 || playing.provider === 'queue' || pendingChain)
		) {
			// Only a dispatched signal commits the incoming row.
			const locked =
				active.signalSentAt === null ? index : (active.pendingIndex ?? index)
			const pending = active.queue[locked]
			const tail = [...remaining, ...nextUp].filter(
				(track) => !sameTrack(track, pending)
			)
			const previous = active.queue.at(locked + 1)
			const next = tail.at(0)
			if (
				next
					? !sameTrack(previous, next) || previous?.provider !== next.provider
					: previous
			) {
				replan()
			}
			active.queue.splice(locked + 1, Infinity, ...tail.slice(0, 150))
		}
		return {
			...queue,
			current: rolledBack ? playing : item,
			...(queue.queued || remaining.length > 0 ? { queued: remaining } : {}),
			nextUp,
		}
	}

	function isSuspendedRow(active: Session, item: Track | undefined) {
		return (
			item?.provider !== 'automix/preview' &&
			item?.metadata?.is_transition_preview !== 'true' &&
			sameTrack(item, active.suspendedRow)
		)
	}

	function isChainRollback(active: Session, item: Track | undefined) {
		return (
			!handingBack &&
			active.chainFrom !== undefined &&
			active.index > 0 &&
			active.pendingIndex !== null &&
			active.signalSentAt !== null &&
			isSuspendedRow(active, item)
		)
	}

	function playbackDuringChain(current: PlaybackState | null | undefined) {
		if (
			session &&
			current?.context?.uri === session.context &&
			isChainRollback(session, current?.item)
		) {
			return session.chainFrom ?? current
		}
		return current
	}

	function playlistStateFromPreview(rawState: PlaybackState) {
		const current = playbackDuringChain(rawState) ?? rawState
		const item = current.item
		const context = session?.context
		if (
			session &&
			!handingBack &&
			context?.startsWith('spotify:playlist:') &&
			item?.metadata?.is_transition_preview === 'true'
		) {
			const row = currentTrack(session, item)
			if (isTrack(row) && contextTrack(row)) {
				return {
					...current,
					context: { ...current.context, uri: context },
					hasContext: true,
					item: {
						...item,
						uri: row.uri,
						uid: row.uid,
						provider: row.provider ?? 'context',
						metadata: { ...item.metadata, is_transition_preview: 'false' },
					},
				}
			}
		}
		return current === rawState ? current : { ...current }
	}

	function keepNativePreviewState() {
		const handleUpdate = previewPlayer?._handlePlayerStateUpdate
		if (
			!previewPlayer ||
			previewPlayer._playerAPI !== player ||
			!handleUpdate
		) {
			return false
		}
		previewPlayer._playerAPI = new Proxy(player, {
			get(target, key: keyof typeof player) {
				if (key === 'getState') return state
				const value = target[key]
				return typeof value === 'function' ? value.bind(target) : value
			},
		})
		previewPlayer._handlePlayerStateUpdate = function (current) {
			handleUpdate.call(this, nativeStateOf(current))
		}
		return true
	}

	function upNext(current = playbackDuringChain(state())) {
		if (!current?.item) return
		if (current.repeat === 2) return current.item
		if (session) {
			const index = currentSessionIndex(session, current.item)
			if (index !== undefined) {
				return session.queue[index + 1]
			}
		}
		const mix = matchingLocalMix(current)
		if (mix) return mix.queue[mix.index + 1]
		return current.nextItems?.[0]
	}

	const STOP_PREVIEW = 'stop-automix-preview'

	function waitForPlayback(
		matches: (current: PlaybackState) => boolean,
		waitMs = HANDOFF_TIMEOUT_MS,
		stalled?: (current: PlaybackState) => boolean
	) {
		return Effect.gen(function* () {
			let stalledSince: number | undefined
			for (let waited = 0; waited <= waitMs; waited += CLOCK_MS) {
				const current = state()
				if (current && !previewActive(current) && matches(current)) {
					return current
				}
				if (current && stalled?.(current)) {
					stalledSince ??= waited
					// A paused row can keep reporting buffering indefinitely. Give a
					// slow skip more time without spending the entire handoff deadline.
					const grace = current.isBuffering
						? 2 * HANDOFF_TIMEOUT_MS
						: HANDOFF_TIMEOUT_MS
					if (waited - stalledSince >= grace) return
				} else stalledSince = undefined
				// A buffering player is still processing the command. The outer
				// operation timeout bounds this wait even if playback never resumes.
				if (waited === waitMs && current?.isBuffering) {
					waitMs = HANDOFF_OPERATION_TIMEOUT_MS
				}
				if (waited < waitMs) yield* Effect.sleep(CLOCK_MS)
			}
		})
	}

	function setLocalMix(mix: LocalMix | undefined) {
		if (localMix === mix) return
		localMix = mix
		for (const listener of localMixListeners) listener()
	}

	function matchingLocalMix(current: PlaybackState | null | undefined) {
		const mix = localMix
		return mix &&
			current?.context?.uri === mix.context &&
			sameTrack(current.item, mix.queue[mix.index])
			? mix
			: undefined
	}

	function checkLocalMix(current = state()) {
		const mix = matchingLocalMix(current)
		if (localMix && !mix) {
			setLocalMix(undefined)
			replan()
		}
		return mix
	}

	async function playLocalRow(mix: LocalMix, index: number) {
		const track = mix.queue.at(index)
		if (busy || !track) {
			throw new Error('The Boxsmix mix cannot advance right now')
		}
		busy = true
		try {
			const arrived = await Effect.runPromise(
				Effect.gen(function* () {
					yield* spotifyCall(() =>
						playSavedPlaylistRow(player, mix.context, track)
					)
					return yield* waitForPlayback(
						(current) =>
							current.context?.uri === mix.context &&
							sameTrack(current.item, track),
						HANDOFF_OPERATION_TIMEOUT_MS
					)
				}).pipe(Effect.timeout(HANDOFF_OPERATION_TIMEOUT_MS))
			)
			if (!arrived || spotifyPlaylistMix(arrived)) {
				throw new Error('Boxsmix could not start the requested playlist row')
			}
			mix.index = index
			setLocalMix(mix)
			replan()
		} catch (error) {
			setLocalMix(undefined)
			replan()
			throw error
		} finally {
			busy = false
		}
	}

	async function playLocalMix(mix: Omit<LocalMix, 'index'>) {
		if (busy || session || previewActive() || fade) {
			throw new Error('Wait for the current transition to finish')
		}
		if (!settings.enabled) throw new Error('Turn on Mix songs in Boxsmix first')
		if (spotifyPlaylistMix(state()) && state()?.context?.uri === mix.context) {
			throw new Error(
				'Turn off Spotify Mix on this playlist to play it with Boxsmix'
			)
		}
		await playLocalRow({ ...mix, index: 0 }, 0)
	}

	function advanceLocal(mix: LocalMix, index: number) {
		return playLocalRow(mix, index).catch((error: unknown) => {
			log('could not continue Boxsmix playback', error)
			showNotification('Boxsmix could not continue the local mix', true)
		})
	}

	function handBack(
		target: Track,
		seekMs: number,
		{ direct = false, requireSeek = false, queuePlay = false } = {}
	) {
		// The preview can already be audible while its startup promise is pending.
		if (handingBack || !session) return Promise.resolve('busy' as const)
		const { context, playlistView, suspendedRow } = session
		const played = session.queue.slice(
			0,
			session.queue.findIndex((row) => sameTrack(row, target))
		)
		const restoreDynamic = played.some(dynamicTrack) || dynamicTrack(target)
		// Spotify tracks the playlist cursor independently of the manual queue.
		const cursor = played.findLast(
			(row) => (row.provider === 'queue') !== (target.provider === 'queue')
		)
		const beforeHandoff = state()
		const playing = currentTrack(session, beforeHandoff?.item)
		if (playing && sameTrack(playing, target) && seekMs > 0) {
			recordResume(beforeHandoff?.item, target, suspendedRow.uid)
		}
		const wasPaused = isChainRollback(session, beforeHandoff?.item)
			? session.chainFrom?.isPaused
			: beforeHandoff?.isPaused
		const keepPaused = wasPaused === true && !queuePlay
		const handoff: Handoff = {
			done: Deferred.makeUnsafe<void>(),
		}
		handingBack = handoff
		const seekTo = Math.max(0, Math.round(seekMs))
		const startNewRow =
			!requireSeek && seekTo === 0 && !sameTrack(target, suspendedRow)
		const shouldPlay = () =>
			startNewRow && !keepPaused && !handoff.pausedByUser && !handoff.selection
		const onSource = (current: PlaybackState) => {
			const uri = current.context?.uri
			if (uri !== context && uri !== beforeHandoff?.context?.uri) return false
			return (
				sameTrack(current.item, suspendedRow) ||
				matchesPreviewTrack(current.item, playing, beforeHandoff?.item?.uri)
			)
		}
		// A skip can just pause the preview or restore the suspended song paused.
		// Give transient rollbacks time to settle, leaving time to select the real row.
		const stalledSkip = (current: PlaybackState) =>
			shouldPlay() && current.isPaused === true && onSource(current)
		// Spotify can report buffering indefinitely for an initially paused row.
		const reachedTarget = (current: PlaybackState, allowPaused = startNewRow) =>
			sameTrack(current.item, target) &&
			(!current.isBuffering || (allowPaused && current.isPaused === true))
		// Stopping first resumes the old position before a second command can seek.
		// A playlist can take the target and position together. Keep dynamic queues intact.
		const restartPlaylistRow =
			(keepPaused ||
				((requireSeek || seekTo === 0) && sameTrack(target, suspendedRow))) &&
			context?.startsWith('spotify:playlist:') &&
			!session.queue.some(dynamicTrack)
		const seek = () => original.seek.call(player, seekTo)
		let keepPreview = false
		const cleanup = spotifyCall(() => {
			// Spotify cleanup can resume playback even after the preview has closed.
			const current = state()
			if (current?.isPaused) {
				if (!onSource(current)) return
				if (handoff.pausedByUser || keepPaused) {
					keepPreview = previewActive(current)
					return
				}
			}
			return mixingAPI?.cleanupTransitionPreview?.()
		}).pipe(
			Effect.timeout(HANDOFF_TIMEOUT_MS),
			Effect.catchCause((error) =>
				Effect.sync(() => log('could not stop the preview', error))
			)
		)
		return Effect.runPromise(
			Effect.gen(function* () {
				const restoreQueue = Effect.gen(function* () {
					if (!canRestoreQueue()) {
						return false
					}
					// Select the real row without briefly playing the suspended song.
					// Manual queues can require a separate playlist cursor advance.
					if (startNewRow && !cursor && !localMix && previewActive()) {
						const accepted = yield* spotifyCall(() =>
							player.skipTo?.(target)
						).pipe(
							Effect.as(true),
							Effect.orElseSucceed(() => false)
						)
						// The suspended row can briefly surface while an accepted skip settles.
						const selected = yield* waitForPlayback(
							(current) =>
								reachedTarget(current) ||
								(!accepted && sameTrack(current.item, suspendedRow)),
							accepted ? HANDOFF_OPERATION_TIMEOUT_MS : HANDOFF_TIMEOUT_MS,
							stalledSkip
						)
						if (sameTrack(selected?.item, target)) return true
					}
					if (previewActive()) {
						yield* spotifyCall(() => player.sendSignal(STOP_PREVIEW, 'true'))
					}
					const restored = yield* waitForPlayback(
						(current) => current.context?.uri === context
					)
					if (!restored) return false
					if (!sameTrack(restored.item, target)) {
						const advance =
							cursor && !sameTrack(restored.item, cursor) ? cursor : undefined
						const upcoming = [...(restored.nextItems ?? [])]
						const contains = (row: Track) =>
							upcoming.some((track) => sameTrack(track, row))
						if (!contains(target) || (advance && !contains(advance))) {
							const queue = yield* spotifyCall(() => original.queue?.())
							if (
								restored.item &&
								sameTrack(queue?.current ?? undefined, restored.item)
							) {
								upcoming.push(
									...(queue?.queued ?? []),
									...(queue?.nextUp ?? [])
								)
							}
						}
						if (!contains(target)) return false
						if (advance && contains(advance)) {
							yield* spotifyCall(() => player.skipTo?.(advance))
							const moved = yield* waitForPlayback(
								(current) => sameTrack(current.item, advance),
								HANDOFF_OPERATION_TIMEOUT_MS
							)
							if (!moved) return false
						}
						yield* spotifyCall(() => player.skipTo?.(target))
					}
					const arrived = yield* waitForPlayback(
						reachedTarget,
						HANDOFF_OPERATION_TIMEOUT_MS,
						stalledSkip
					)
					if (!arrived) return false
					if (requireSeek && !handoff.selection) yield* spotifyCall(seek)
					return true
				})
				// A new row starts at zero. Only restart the suspended row on
				// Previous or an explicit seek, or we'd replay the opening audio.
				let needsSeek = !requireSeek && !startNewRow
				if (
					restartPlaylistRow ||
					(direct && !restoreDynamic) ||
					!(yield* restoreQueue.pipe(Effect.orElseSucceed(() => false)))
				) {
					// Manual and Autoplay rows cannot be reopened as playlist rows.
					if (dynamicTrack(target)) return 'failed' as const
					const requestedAt = Date.now()
					yield* spotifyCall(() =>
						resumePlaylistRow(
							player,
							context,
							target,
							seekTo,
							playlistView,
							keepPaused
						)
					)
					const arrived = yield* waitForPlayback(
						(current) =>
							(!context || current.context?.uri === context) &&
							reachedTarget(current, keepPaused || startNewRow)
					)
					if (!arrived) return 'failed' as const
					// Playback may already have progressed while Spotify was buffering.
					const elapsed = arrived.isPaused ? 0 : Date.now() - requestedAt
					const offset = position(arrived) - seekTo
					needsSeek = !startNewRow && (offset < -500 || offset > elapsed + 500)
				}
				if (needsSeek && !handoff.selection) {
					yield* requireSeek
						? spotifyCall(seek)
						: quietly(seek, 'could not restore playback position')
				}
				if (handoff.selection) return 'superseded' as const
				const current = state()
				if (keepPaused && !current?.isPaused) {
					yield* Effect.forkDetach(
						quietly(() => player.pause()),
						{ startImmediately: true }
					)
				} else if (
					shouldPlay() &&
					current?.isPaused &&
					(!context || current.context?.uri === context) &&
					sameTrack(current.item, target) &&
					!previewActive(current)
				) {
					yield* quietly(
						() => player.resume?.(),
						'could not resume the selected song'
					)
				}
				if (localMix) {
					const index = localMix.queue.findIndex((track) =>
						sameTrack(track, target)
					)
					if (index >= 0) localMix.index = index
					else setLocalMix(undefined)
				}
				return 'completed' as const
			}).pipe(
				Effect.timeout(HANDOFF_OPERATION_TIMEOUT_MS),
				Effect.catchCause((error) =>
					Effect.sync(() => {
						log('could not return to the original context', error)
						return 'failed' as const
					})
				),
				Effect.tap((result) => (result === 'failed' ? cleanup : Effect.void)),
				Effect.ensuring(
					Effect.sync(() => {
						if (!keepPreview) session = null
						plan = null
						planKey = ''
						handingBack = undefined
						Deferred.doneUnsafe(handoff.done, Effect.void)
					})
				)
			)
		)
	}

	function cancelTransition() {
		recoveryKey = ''
		latePreview = undefined
		if (session) {
			session = null
			replan()
		}
		endFade('cancel')
	}

	function controlState() {
		const raw = state()
		recoverLatePreview(raw)
		const current = playbackDuringChain(raw)
		// During a rollback Spotify reports the suspended row, but the controls
		// still display the outgoing preview. Route commands to that same row.
		const index =
			session && (current !== raw || previewActive(current))
				? currentSessionIndex(session, current?.item)
				: undefined
		return { current, index }
	}

	function installControls() {
		const play = player.play.bind(player)
		player.play = (...args) => {
			const [context, , options] = args
			const uri = typeof context === 'string' ? context : context?.uri
			const active = session
			if (
				handingBack ||
				!active?.context ||
				uri !== active.context ||
				!options?.skipTo ||
				!sameTrack(options.skipTo, active.suspendedRow)
			) {
				return play(...args)
			}
			const raw = state()
			const current = playbackDuringChain(raw)
			const playing = currentTrack(active, current?.item)
			if (
				!playing ||
				sameTrack(playing, active.suspendedRow) ||
				(current === raw && !previewActive(current))
			) {
				return play(...args)
			}
			if (options.seekTo === undefined) args[2] = { ...options, seekTo: 0 }
			return replaySuspendedRow(active, () => play(...args))
		}
		if (original.queue) {
			const getQueue = original.queue
			player.getQueue = () => {
				const queue = getQueue()
				return queue instanceof Promise
					? queue.then(queueFromPreview)
					: queueFromPreview(queue)
			}
		}
		if (volumeControl && writeVolume) {
			volumeControl.setVolume = (volume) => {
				volumeOverride++
				if (fade) endFade('user')
				else if (volumeRecoveryPending) clearVolumeRecovery()
				return writeVolume(volume)
			}
		}
		player.seekTo = function (ms, ...args) {
			if (handingBack) return Promise.resolve()
			const { index } = controlState()
			seekPastCue =
				plan?.mode === 'native' &&
				ms >= plan.overlap.startAMs - MIN_PREVIEW_LEAD_MS
					? plan
					: undefined
			recoveryKey = ''
			if (session && index != null) {
				// Stopping the preview first would briefly restore the outgoing song and queue.
				const target = session.queue[index]
				const direct = !sameTrack(session.queue[0], target)
				return handBack(target, ms, { direct, requireSeek: true }).then(
					() => undefined
				)
			}
			cancelTransition()
			return original.seek.call(this, ms, ...args)
		}
		player.skipToNext = function (...args) {
			const selection = queueSelection(args[0])
			if (handingBack) {
				// A queue click names an exact row, so it can safely follow a slow
				// handoff. Repeating a relative Next would skip an extra song.
				if (!selection) return Promise.resolve()
				const pending = handingBack
				pending.selection = selection
				return Effect.runPromise(Deferred.await(pending.done)).then(() => {
					if (pending.selection !== selection) return
					setLocalMix(undefined)
					if (matchesSelection(state()?.item, selection)) return
					return original.next.call(this, ...args)
				})
			}
			const { current, index } = controlState()
			if (selection) {
				const target =
					session && index != null
						? session.queue.find(
								(row, i) => i > index && matchesSelection(row, selection)
							)
						: undefined
				if (target) {
					return handBack(target, 0, { queuePlay: true }).then(() => undefined)
				}
				// Spotify can show rows beyond the snapshot or outside a local mix.
				cancelTransition()
				setLocalMix(undefined)
				return original.next.call(this, ...args)
			}
			if (session && index != null) {
				const from = session.queue[index]
				const next = session.queue[index + 1]
				if (mixable(next)) return handBack(next, 0).then(() => undefined)
				return handBack(from, position(current)).then((result) =>
					result === 'completed' ? original.next.call(this, ...args) : undefined
				)
			}
			cancelTransition()
			const mix = checkLocalMix()
			if (mix?.queue[mix.index + 1]) {
				return advanceLocal(mix, mix.index + 1)
			}
			setLocalMix(undefined)
			return original.next.call(this, ...args)
		}
		player.skipToPrevious = function (...args) {
			if (handingBack) return Promise.resolve()
			const { current, index } = controlState()
			if (session && index != null) {
				const from = session.queue[index]
				const target =
					position(current) < 3000 && index > 0
						? session.queue[index - 1]
						: from
				return handBack(target, 0).then(() => undefined)
			}
			cancelTransition()
			const mix = checkLocalMix(current)
			if (mix && position(current) < 3000 && mix.index > 0) {
				return advanceLocal(mix, mix.index - 1)
			}
			return original.previous.call(this, ...args)
		}

		// A preview normally disables seek and back, which Boxsmix routes to the original context.
		try {
			const events = player.getEvents?.()
			const emit = events?.emit
			if (events && emit) {
				const showPlaylistState = keepNativePreviewState()
				events.emit = function (type, event, ...args) {
					if (type === 'queue_update' && event && typeof event === 'object') {
						const queue = event as PlayerQueue
						queueUpdated(queue)
						return emit.call(
							this,
							type,
							queueFromPreview(queue, settings.replanQueue),
							...args
						)
					}
					const current =
						type === 'update' && event && typeof event === 'object'
							? (event as PlaybackState)
							: undefined
					if (current) {
						recoverLatePreview(current)
						if (session && !handingBack) observePreviewUpdate(session, current)
					}
					const update = event as PlayerEvent | undefined
					const restrictions =
						update?.data?.restrictions ?? update?.restrictions
					if (session && restrictions) {
						restrictions.canSeek = true
						restrictions.canSkipPrevious = true
						restrictions.disallowSeekingReasons = []
						restrictions.disallowSkippingPreviousReasons = []
					}
					if (showPlaylistState && current) {
						const displayed = playlistStateFromPreview(current)
						if (displayed !== current) previewStates.set(displayed, current)
						return emit.call(this, type, displayed, ...args)
					}
					return emit.call(this, type, event, ...args)
				}
			}
			events?.addListener?.('action', ({ data }) => {
				if (handingBack && data.action === 'pause') {
					handingBack.pausedByUser = true
				}
			})
		} catch (error) {
			log('could not patch player events', error)
		}
	}

	async function replaySuspendedRow(active: Session, play: () => unknown) {
		const replay = {
			deadline: Date.now() + HANDOFF_OPERATION_TIMEOUT_MS,
			done: Deferred.makeUnsafe<void>(),
		}
		active.replays.add(replay)
		try {
			const result = await play()
			if (session === active) {
				session = null
				for (const pending of active.replays) {
					Deferred.doneUnsafe(pending.done, Effect.void)
				}
				active.replays.clear()
				replan()
				setLocalMix(undefined)
			}
			return result
		} finally {
			if (active.replays.delete(replay)) {
				Deferred.doneUnsafe(replay.done, Effect.void)
			}
		}
	}

	function restoredSource(active: Session, current: PlaybackState) {
		return (
			current.sessionId === active.playingPreview?.sessionId &&
			current.context?.uri === active.context &&
			isSuspendedRow(active, current.item)
		)
	}

	function observePreviewUpdate(active: Session, current: PlaybackState) {
		const preview = active.playingPreview
		if (!preview) return
		// Spotify can report a pause or finish buffering between mixer ticks.
		// Only note the event here. The clock rechecks the live row and queue.
		if (
			current.isPaused &&
			current.item?.metadata?.is_transition_preview === 'true'
		) {
			active.playingPreview = undefined
		} else if (current.isBuffering && restoredSource(active, current)) {
			preview.bufferedReturn = true
		}
	}

	function mediaSkipTarget(active: Session, current: PlaybackState) {
		// Linux media keys bypass skipToNext. Exiting the preview of B puts
		// Spotify back on the suspended A with B still in its queue. A fast
		// restore can already be playing at the exact pre-preview seek offset.
		const preview = active.playingPreview
		if (
			!preview ||
			active.pendingIndex !== null ||
			!restoredSource(active, current)
		) {
			return
		}
		const atSavedPosition =
			current.sessionId &&
			current.positionAsOfTimestamp === active.suspendedPosition
		if (!current.isBuffering && !preview.bufferedReturn && !atSavedPosition) {
			return
		}
		const next = active.queue.at(active.index + 1)
		if (
			mixable(next) &&
			current.nextItems?.some((row) => sameTrack(row, next))
		) {
			return next
		}
	}

	function checkSession(active: Session, current: PlaybackState, item: Track) {
		if (pendingReplay(active)) return
		// The native row can return before the preview flag clears.
		const skip = mediaSkipTarget(active, current)
		if (skip) {
			void handBack(skip, 0, { queuePlay: true })
			return
		}
		const sinceFire = Date.now() - active.firedAt
		if (!previewActive(current)) {
			const confirmationDeadline =
				active.signalSentAt === null
					? active.firedAt + PREVIEW_START_TIMEOUT_MS
					: active.signalSentAt + PREVIEW_CONFIRM_TIMEOUT_MS
			if (
				current.context?.uri === active.context &&
				isChainRollback(active, item)
			) {
				if (Date.now() >= confirmationDeadline) {
					void handBack(active.plan.to, active.plan.overlap.startBMs ?? 0, {
						direct: true,
					})
				}
				return
			}
			if (!active.confirmed && Date.now() < confirmationDeadline) return
			session = null
			plan = null
			planKey = ''
			if (
				active.pendingIndex !== null &&
				!active.confirmed &&
				current.context?.uri === active.context &&
				sameTrack(item, active.plan.from)
			) {
				if (sinceFire < 8000) nativeFailed(active.plan, current)
				if (active.signalSentAt !== null) latePreview = active
			}
			return
		}
		const incoming = matchesPreviewTrack(
			item,
			active.plan.to,
			active.plan.overlap.trackBPlayableUri
		)
		if (
			!active.started &&
			!current.isPaused &&
			(incoming ||
				(matchesPreviewTrack(
					item,
					active.plan.from,
					active.plan.overlap.trackAPlayableUri
				) &&
					position(current) >= mixAt(active.plan)))
		) {
			active.started = true
			const name = active.plan.to.name ?? 'the next song'
			const change = tempoChange(active.plan.overlap)
			const beat = active.plan.overlap.isBeatmatched
				? ` · beat-matched${Math.abs(change) > 0.1 ? ` (${signedPercent(change)} tempo)` : ''}`
				: ''
			notifyMix(active.plan, `🎧 Mixing into ${name}${beat}`)
		}
		if (sinceFire < 1500) return
		if (
			nativeState.failures &&
			active.started &&
			active.signalSentAt !== null
		) {
			resetNativeFailures()
		}
		if (!active.confirmed) {
			active.confirmed = true
			recordMix(active.plan)
		}
		active.playingPreview =
			incoming && !current.isPaused && !current.isBuffering
				? { sessionId: current.sessionId }
				: undefined
		if (active.pendingIndex !== null && incoming) {
			active.index = active.pendingIndex
			active.chainFrom = undefined
			if (localMix) localMix.index = active.index
			active.pendingIndex = null
		}

		const from = active.queue[active.index]
		if (currentSessionIndex(active, item) !== active.index) {
			if (
				active.pendingIndex !== null &&
				sinceFire > (active.plan.overlap.durationMs ?? 0) + 20000
			) {
				active.pendingIndex = null
			}
			return
		}
		if (active.pendingIndex !== null) return

		const next = active.queue.at(active.index + 1)
		const native = useNative()
		const progress = position(current)
		if (settings.enabled && !native) {
			// Smooth fade needs normal playback so it can advance the real queue.
			void handBack(from, progress)
			return
		}
		if (native) ensurePlan(from, next, active.index + 1, current, true)
		// Smooth fade and Spotify Autoplay need the real queue after the overlap.
		if (
			!localMix &&
			!planning &&
			!plan &&
			!current.isPaused &&
			!current.isBuffering &&
			((isTrack(next) &&
				(dynamicTrack(next) || dynamicTrack(from)) &&
				allowsFade() &&
				!skippedKey) ||
				(!next && dynamicTrack(from))) &&
			progress >=
				(active.plan.overlap.startBMs ?? 0) +
					(active.plan.overlap.durationMs ?? 0) *
						(active.plan.overlap.speedB ?? 1)
		) {
			void handBack(from, progress)
			return
		}
		if (
			settings.enabled &&
			native &&
			plan?.mode === 'native' &&
			plan.from.uri === from.uri &&
			!current.isPaused &&
			current.repeat !== 2 &&
			tryPreview(plan, current, progress)
		) {
			return
		}
		if (
			!current.isPaused &&
			!current.isBuffering &&
			progress >= current.duration - 350
		) {
			if (settings.enabled && current.repeat !== 2 && mixable(next)) {
				void handBack(next, 0, { direct: true })
			} else {
				void handBack(from, progress)
			}
		}
	}

	function tick() {
		if (previewWake && Date.now() >= previewWake.at) {
			previewWake.resolve()
			previewWake = undefined
		}
		if (busy || handingBack || restoringVolume) return
		const current = state()
		// Spotify can clear buffering before updating the position timestamp.
		// Never include the stall when interpolating from that old timestamp.
		if (current?.isBuffering) resumedAt = undefined
		else resumedAt ??= Date.now()
		recoverLatePreview(current)
		if (fade) return stepFade(fade, current)
		if (nativeState.retryAt && !nativeState.broken) {
			// The next pair may already have a fade plan from the cooldown.
			nativeState.retryAt = 0
			replan()
		}
		if (!current?.item) {
			if (!session) setLocalMix(undefined)
			return
		}
		if (session) return checkSession(session, current, current.item)
		if (previewActive()) return
		if (spotifyPlaylistMix(current)) {
			setLocalMix(undefined)
			replan()
			lastReason = 'Spotify Mix is handling this playlist'
			return
		}

		const mix = checkLocalMix(current)
		const toIdx = mix ? mix.index + 1 : 1
		const next = mix ? mix.queue[toIdx] : current.nextItems?.[0]
		const progress = position(current, resumedAt)
		if (
			settings.enabled &&
			mix &&
			next &&
			!current.isPaused &&
			!current.isBuffering &&
			current.repeat !== 2 &&
			progress >= current.duration - 250
		) {
			void advanceLocal(mix, toIdx)
			return
		}
		ensurePlan(current.item, next, toIdx, current, false)
		if (
			!settings.enabled ||
			!plan ||
			current.isPaused ||
			current.repeat === 2
		) {
			return
		}
		if (!sameTrack(current.item, plan.from) || !sameTrack(next, plan.to)) return

		if (plan.mode === 'fade') {
			if (current.isBuffering) return
			if (progress >= plan.fadeStart && progress < plan.cutAt - 300) {
				startFade(plan)
			}
		} else {
			tryPreview(plan, current, progress)
		}
	}

	function start(island?: (plan: Plan) => boolean) {
		showIsland = island
		installControls()
		const recovery = storage.pendingRestore
		if (recovery) restoreVolume(recovery.v, true)
		window.addEventListener('beforeunload', () => {
			if (fade) Effect.runFork(setVolume(fade.volume))
		})
		Effect.runFork(detectAccount)
		startClock(tick)
	}

	function livePlan(current = state()) {
		if (
			!plan ||
			!current ||
			current.repeat === 2 ||
			spotifyPlaylistMix(current)
		) {
			return null
		}
		if (
			session
				? plan.from.uri !== current.item?.uri
				: !sameTrack(current.item, plan.from) ||
					!sameTrack(upNext(current), plan.to)
		) {
			return null
		}
		return plan.mode === 'native'
			? scheduledPreview(plan, position(current), current.duration)
			: plan
	}

	function replan() {
		planRevision++
		planning = undefined
		plan = null
		planKey = ''
		recoveryKey = ''
	}

	function refreshLocalRecipes() {
		if (!localMix?.ranked) return
		localMix.recipes = sessionRecipes(localMix.queue, localMix.ranked, settings)
		for (const listener of localMixListeners) listener()
	}

	function resetSettings() {
		Object.assign(settings, DEFAULT_SETTINGS)
		refreshLocalRecipes()
		storage.save('v2', settings)
		replan()
	}

	function setToggle(key: ToggleKey, value: boolean) {
		settings[key] = value
		storage.save('v2', settings)
		if (key === 'beatOnly') refreshLocalRecipes()
		if (key === 'enabled' && !value) {
			recoveryKey = ''
			endFade('cancel')
		}
		if (
			key === 'enabled' ||
			key === 'replanQueue' ||
			key === 'beatOnly' ||
			key === 'smartEntry' ||
			key === 'fallbackFade' ||
			key === 'manualQueue' ||
			key === 'autoplay'
		) {
			replan()
		}
	}

	function setNotification(mode: string) {
		settings.notify = mode !== 'off'
		settings.island = mode === 'island'
		storage.save('v2', settings)
	}

	function setEngine(engine: Engine) {
		settings.engine = engine
		if (engine === 'auto') resetNativeFailures()
		storage.save('v2', settings)
		replan()
	}

	function setNumber(key: 'fadeSec' | 'maxTempo' | 'mixBars', value: number) {
		if (key === 'mixBars' && !isMixBarOption(value)) return
		if (key === 'fadeSec' && !isFadeLengthOption(value)) return
		settings[key] = value
		if (key === 'maxTempo') refreshLocalRecipes()
		storage.save('v2', settings)
		replan()
	}

	function canMixNow(current = state(), next = livePlan(current)) {
		return (
			settings.enabled &&
			next !== null &&
			!mixing() &&
			!busy &&
			!handingBack &&
			position(current) < mixAt(next) - MIX_NOW_LEAD_MS
		)
	}

	function mixNow() {
		const current = state()
		const next = livePlan(current)
		if (!next || !canMixNow(current, next)) return false
		Effect.runFork(quietly(() => player.seekTo(mixAt(next) - MIX_NOW_LEAD_MS)))
		return true
	}

	function skipMix() {
		const next = livePlan()
		if (!next || mixing()) return false
		skippedKey = next.key
		plan = null
		lastReason = `Skipping this mix. ${next.to.name ?? 'The next song'} plays normally.`
		return true
	}

	function unskipMix() {
		skippedKey = ''
		replan()
	}

	return {
		get plan() {
			return plan
		},
		get session() {
			return session
		},
		get localMix(): Readonly<LocalMix> | undefined {
			return localMix
		},
		get fade() {
			return fade
		},
		get account() {
			return account
		},
		get engine() {
			return engineLabel()
		},
		get usesNativeEngine() {
			return useNative()
		},
		get reason() {
			return lastReason
		},
		get canUndoSkip() {
			return skippedKey !== '' && skippedKey === planKey && !livePlan()
		},
		get hasCustomSettings() {
			return (
				Object.keys(DEFAULT_SETTINGS) as Array<keyof typeof DEFAULT_SETTINGS>
			).some((key) => settings[key] !== DEFAULT_SETTINGS[key])
		},
		settings,
		history,
		stats,
		nativeState,
		state: () => playbackDuringChain(state()),
		upNext,
		playLocalMix,
		onLocalMixChanged(listener: () => void) {
			localMixListeners.add(listener)
			return () => localMixListeners.delete(listener)
		},
		start,
		livePlan,
		mixing,
		resetSettings,
		setToggle,
		setNotification,
		setEngine,
		setNumber,
		canMixNow,
		mixNow,
		skipMix,
		unskipMix,
	}
}

export type Mixer = ReturnType<typeof createMixer>
