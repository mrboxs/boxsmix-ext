export interface Track {
	uri: string
	uid?: string
	name?: string
	duration?: number | { milliseconds: number }
	artists?: Array<{ name?: string }>
	provider?: string
}

export interface PlaybackState {
	item?: Track
	nextItems?: Array<Track>
	context?: { uri: string }
	duration: number
	positionAsOfTimestamp: number
	timestamp: number
	isPaused?: boolean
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
		context: { uri?: string },
		origin: { featureIdentifier: string; referrerIdentifier: string },
		options: { skipTo: { uri: string; uid?: string }; seekTo: number }
	): unknown
	pause: (this: PlayerAPI) => unknown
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
}

export interface Transition {
	overlap?: Overlap
}

interface MixingAPI {
	getAutoTransitionForTrackPair?(
		from: string,
		to: string
	): Promise<Transition | null | undefined>
	playTransitionPreview?(
		recipe: Transition,
		context: string | undefined,
		from: string,
		to: string
	): unknown
	isTransitionPreviewActive?(): boolean
	cleanupTransitionPreview?(): unknown
	_transitionAPI?: {
		_previewPlayer?: { isTransitionPreviewActive: () => boolean }
	}
}

interface ProductState {
	type?: string
	get?(key: string): string | undefined
}

interface ProductStateAPI {
	getValues?(): ProductState | undefined | Promise<ProductState | undefined>
	productStateApi?: Pick<ProductStateAPI, 'getValues'>
}

interface Platform {
	PlayerAPI?: PlayerAPI
	PlaylistAPI?: {
		_metadataExtensionsAPI?: {
			fetch?(...requests: Array<[string, ...Array<number>]>): Promise<unknown>
		}
	}
	PlaylistMixingAPI?: MixingAPI
	ProductStateAPI?: ProductStateAPI
	PlaybackAPI?: { _volume?: number; setVolume?(volume: number): unknown }
}

export interface LocalStorageAPI {
	get(key: string): string | null | undefined
	set(key: string, value: string): void
	remove(key: string): void
}

export interface Spicetify {
	Platform?: Platform
	LocalStorage?: LocalStorageAPI
	Player?: { getVolume?(): number; setVolume?(volume: number): unknown }
	getAudioData?(uri: string): Promise<unknown>
	PopupModal?: {
		display(options: {
			title: string
			content: HTMLElement
			isLarge: boolean
		}): void
	}
	Mousetrap?: {
		bind?(keys: string, listener: (event?: KeyboardEvent) => void): void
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
