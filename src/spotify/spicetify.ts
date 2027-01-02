import type { Spicetify as SpicetifyAPI } from '../types/spicetify.d.ts'

export interface Track {
	uri: string
	uid?: string
	name?: string
	duration?: number | { milliseconds: number }
	artists?: Array<{ name?: string; uri?: string | null; id?: string | null }>
	album?: { uri?: string; images?: Array<{ url?: string }> }
	provider?: string
	metadata?: Record<string, string>
	formatListAttributes?: Record<string, string>
}

export interface PlaybackState {
	sessionId?: string
	item?: Track
	nextItems?: Array<Track>
	context?: { uri: string; metadata?: Record<string, string> }
	hasContext?: boolean
	duration: number
	positionAsOfTimestamp: number
	timestamp: number
	isPaused?: boolean
	isBuffering?: boolean
	speed?: number
	repeat?: number
}

interface PlaybackRestrictions {
	canSkipPrevious?: boolean
	canSeek?: boolean
	disallowSkippingPreviousReasons?: Array<string>
	disallowSeekingReasons?: Array<string>
}

export interface PlayerEvent {
	data?: { restrictions?: PlaybackRestrictions }
	restrictions?: PlaybackRestrictions
}

export interface PlayerQueue {
	current?: Track | null
	queued?: Array<Track>
	nextUp?: Array<Track>
}

export interface PlayerAPI {
	getState(): PlaybackState | null | undefined
	getQueue?(): PlayerQueue | null | Promise<PlayerQueue | null>
	canSendSignal?(signal: string): boolean
	skipTo?(track: Track): unknown
	play(
		context:
			| {
					uri?: string
					url?: string
					pages?: Array<{ items: ReadonlyArray<Pick<Track, 'uri' | 'uid'>> }>
			  }
			| string
			| null
			| undefined,
		origin: { featureIdentifier: string; referrerIdentifier: string },
		options?: {
			skipTo?: { uri: string; uid?: string; index?: number }
			seekTo?: number
			paused?: boolean
		},
		...args: Array<unknown>
	): unknown
	pause: (this: PlayerAPI) => unknown
	resume?: (this: PlayerAPI) => unknown
	seekTo: (this: PlayerAPI, ms: number, ...args: Array<unknown>) => unknown
	skipToNext: (this: PlayerAPI, ...args: Array<unknown>) => unknown
	skipToPrevious: (this: PlayerAPI, ...args: Array<unknown>) => unknown
	sendSignal: (
		this: PlayerAPI,
		signal: string,
		payload: unknown,
		...args: Array<unknown>
	) => unknown
	getEvents?(): {
		addListener?(
			event: 'action',
			listener: (event: { data: { action: string } }) => void
		): () => void
		emit?: (type: string, event?: unknown, ...args: Array<unknown>) => unknown
	}
}

export interface Overlap {
	startAMs: number
	startBMs?: number
	durationMs?: number
	durationBars?: number
	bpmA?: number
	bpmB?: number
	speedA?: number
	speedB?: number
	isBeatmatched?: boolean
	trackAUri?: string
	trackBUri?: string
	trackAPlayableUri?: string
	trackBPlayableUri?: string
	trackARowId?: string
	trackBRowId?: string
	itemSpeedA?: number
	itemSpeedB?: number
}

export interface Transition {
	overlap?: Overlap
	preset?: object
	isOverlapOverride?: boolean
	isPresetIdOverride?: boolean
}

export interface TransitionCandidate {
	overlap?: Overlap
	computedScore?: number
	rankedPresets?: Array<{ preset?: object }>
}

export interface PairSpeeds {
	itemSpeedA: number
	itemSpeedB: number
}

type PairRows = PairSpeeds & { trackAUid: string; trackBUid: string }
type PreviousTransition = {
	type: 'userDefined' | 'auto'
	transition: Transition
}

export interface MixingAPI {
	setMixState?(playlist: string, enabled: boolean): Promise<void>
	getAutoTransitionForTrackPair?(
		from: string,
		to: string,
		speeds?: PairSpeeds
	): Promise<Transition | null | undefined>
	getCustomTransitionForTrackPair?(
		playlist: string,
		from: string,
		to: string,
		rows: PairRows
	): Promise<Transition | null | undefined>
	getComposedTransitionForTrackPair?: MixingAPI['getCustomTransitionForTrackPair']
	invalidateTransitionCache?(playlist: string): void
	setTransitionForTrack?(
		playlist: string,
		uid: string,
		transition: Transition | undefined,
		options?: { previousTransition?: PreviousTransition }
	): Promise<void>
	_automixClient?: {
		getComputedTransitions(request: {
			trackPairs: Array<PairSpeeds & { trackAUri: string; trackBUri: string }>
		}): Promise<{
			computedTransitions: Array<{
				rankedTransitions?: Array<TransitionCandidate>
			}>
		}>
	}
	playTransitionPreview?(
		recipe: Transition,
		context: string | undefined,
		from: string,
		to: string
	): unknown
	isTransitionPreviewActive?(): boolean
	cleanupTransitionPreview?(): unknown
	_transitionAPI?: {
		_previewPlayer?: {
			isTransitionPreviewActive: () => boolean
			_currentOverlap?: Overlap | null
			_playerAPI?: PlayerAPI
			_handlePlayerStateUpdate?: (state: PlaybackState) => void
		}
	}
}

export interface PlaylistRow extends Track {
	uid: string
	isLocal?: boolean
	isPlayable?: boolean
	energy?: number | null
	bpm?: number
	key?: { camelotKey?: string }
}

export interface PlaylistMetadata {
	name: string
	isOwnedBySelf?: boolean
	canEditItems?: boolean
	canMixPlaylist?: boolean
	formatListData?: { attributes?: Record<string, string> } | null
}

export interface PlaylistAPI {
	_metadataExtensionsAPI?: {
		fetch?(...requests: Array<[string, ...Array<number>]>): Promise<unknown>
	}
	getMetadata?(playlist: string): Promise<PlaylistMetadata>
	getContents?(
		playlist: string,
		options?: { trackExtensions: Array<number> }
	): Promise<{
		items: Array<PlaylistRow | null>
		totalLength?: number
	}>
	move?(
		playlist: string,
		rows: Array<Track>,
		position: { before: Track | 'start' }
	): Promise<void>
	add?(
		playlist: string,
		uris: Array<string>,
		position: { after: 'end' }
	): Promise<void>
	getEvents?(): {
		addListener(
			event: 'update',
			listener: (event: { data: { uri: string } }) => void,
			options: { uri: string }
		): () => void
	}
}

interface ProductState {
	type?: string
	'mixing-tools'?: string
	get?(key: string): string | undefined
}

interface ProductStateAPI {
	getValues?(): ProductState | undefined | Promise<ProductState | undefined>
	productStateApi?: Pick<ProductStateAPI, 'getValues'>
}

export interface HistoryRow {
	uri: string
	uid?: string
}

interface HistoryClient {
	getPlayHistory(
		request: unknown,
		update: (data: { tracks: Array<HistoryRow> }) => void
	): unknown
}

export interface PlayHistory {
	_player?: HistoryClient
	_events?: {
		_player?: HistoryClient
		_subscriptions?: { update?: unknown }
		stopListening?(): void
		startListening?(): void
	}
}

export interface Platform {
	PlayHistoryAPI?: PlayHistory
	PlayerAPI?: PlayerAPI
	PlaylistAPI?: PlaylistAPI
	PlaylistMixingAPI?: MixingAPI
	RootlistAPI?: {
		createPlaylist(
			name: string,
			position: { before: 'start' }
		): Promise<string | { uri: string } | null>
	}
	History?: {
		location?: { pathname?: string; key?: string }
		listen?(listener: () => void): () => void
	}
	ProductStateAPI?: ProductStateAPI
	PlaybackAPI?: { _volume?: number; setVolume?(volume: number): unknown }
}

export interface LocalStorageAPI {
	get(key: string): string | null | undefined
	set(key: string, value: string): void
	remove(key: string): void
}

export interface Spicetify extends Partial<
	Pick<
		typeof SpicetifyAPI,
		| 'CosmosAsync'
		| 'getAudioData'
		| 'GraphQL'
		| 'Mousetrap'
		| 'Playbar'
		| 'Queue'
		| 'React'
		| 'ReactComponent'
		| 'ReactDOM'
		| 'ReactDOMServer'
		| 'ReactJSX'
		| 'ReactQuery'
		| 'Tippy'
		| 'TippyProps'
		| 'Topbar'
	>
> {
	Platform?: Platform
	LocalStorage?: LocalStorageAPI
	Locale?: { get(key: string, count: number): string | undefined }
	Player?: {
		addEventListener?: typeof SpicetifyAPI.Player.addEventListener
		origin?: PlayerAPI
		getVolume?(): number
		setVolume?(volume: number): unknown
	}
	PopupModal?: {
		display(options: {
			title: string
			content: HTMLElement
			isLarge: boolean
		}): void
	}
	Keyboard?: {
		registerShortcut?(
			keys: { key: string; ctrl: boolean; alt: boolean },
			listener: (event?: KeyboardEvent) => void
		): void
	}
	showNotification?(this: void, text: string, isError?: boolean): void
	Snackbar?: {
		enqueueSnackbar?(
			text: string,
			options: { variant: 'default' | 'error' }
		): unknown
	}
}

export interface ReadySpicetify extends Spicetify {
	Platform: Platform & { PlayerAPI: PlayerAPI }
	LocalStorage: LocalStorageAPI
	PopupModal: NonNullable<Spicetify['PopupModal']>
}

declare global {
	interface Window {
		Spicetify?: Spicetify
	}
}
