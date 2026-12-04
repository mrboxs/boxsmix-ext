import type { BoxsmixStore } from './cache.ts'
import type { ClientData } from './host.ts'

type ReleaseDate = {
	date: string | null
	precision?: string
	albumName?: string
	trackNumber?: number
	discNumber?: number
	albumId?: string
}

type KnownStoreValues = {
	playCounts: number | 'N/A'
	releaseDates: ReleaseDate
	trueReleaseDates: ReleaseDate
	scrobbles: number
	personalScrobbles: { count: number; pendingUpdate: boolean }
	lastScrobbledDates: number
	artistMonthlyListeners: number
	generatedCovers: string
	jobHistory: Array<string>
	artistGenres: Array<string>
	deezerGenres: Array<string>
	everyNoiseArtistTags: Array<string>
	settings: string
}

export type BoxsmixStoreValues = KnownStoreValues &
	Record<Exclude<BoxsmixStore, keyof KnownStoreValues>, ClientData>

export type GenreSource =
	| 'spotify_track'
	| 'spotify_artist'
	| 'everynoise_artist'
	| 'lastfm_track'
	| 'lastfm_artist'
	| 'deezer'

export type GenreSources = Partial<Record<GenreSource, boolean>>
export type GenreEntry = { name: string; sources: Array<string> }

export type SortTrack = {
	uri: string
	uid?: string | null
	trackId?: string
	name?: string
	songTitle?: string
	artistName?: string
	allArtists?: string
	artistUris?: Array<string>
	albumId?: string
	albumName?: string
	albumType?: string
	album_type?: string
	popularity?: number | null
	playCount?: number | string
	playcount?: number
	releaseDate?: string | null
	trackNumber?: number
	discNumber?: number
	addedAt?: string | null
	explicit?: boolean
	is_playable?: boolean
	durationMs?: number
	_hasAccurateType?: boolean
	_originalLocalUri?: string
	track?: ClientData
}

export type MetadataQuery = {
	extensionQuery: ReadonlyArray<{
		extensionKind: number
		entityUri: ReadonlyArray<string>
	}>
}

export type MetadataResponse = {
	extension?: Array<{
		extensionKind: number
		entityExtension?: Array<{
			header?: { statusCode?: number; isEmpty?: boolean }
			entityUri?: string
			extensionData?: { value?: unknown }
		}>
	}>
}

export type MetadataClient = {
	fetch(query: MetadataQuery): PromiseLike<MetadataResponse>
}

export type ModalChoice = { action: string; checked: boolean }
export type ConfirmationOptions = {
	title: string
	description: string
	confirmText: string
	cancelText: string
	neutralText?: string
	checkboxLabel?: string
	checkboxChecked?: boolean
}

export type BoxsmixBackup = {
	version?: number
	appVersion?: string
	timestamp?: number
	settings?: Record<string, ClientData>
	localStorage?: Record<string, ClientData>
	includedCategories?: Record<string, boolean>
	generatedCovers?: Record<string, string>
	jobHistory?: Record<string, Array<string>>
}

export type RangeConfig = {
	type: string
	from?: number
	to?: number
	isOpenEnded?: boolean
	label?: string
	excludeUnlistened?: boolean
}

export type SortMenuItem = {
	type?: string
	text?: string
	sortType?: string
	children?: Array<SortMenuItem>
	backgroundColor?: string
	color?: string
	hasInnerButton?: boolean
	hasInnerPlayButton?: boolean
	hasSettingsButton?: boolean
	isSetting?: boolean
	onClick?(event: MouseEvent): void | Promise<void>
	onSettingsClick?(event: MouseEvent): void | Promise<void>
}

export type ExtraColumn = {
	id: string
	type: string
	enabled: boolean
	format?: string
	align?: 'left' | 'right'
}

export type LastFmFallbackTrack = {
	name: string
	url: string
	listeners: string
	playcount: string
	artist: { name: string; url: string }
	toptags: { tag: Array<ClientData> }
	_fromBackslashFallback: boolean
	userplaycount?: string
	album?: { title: string; image: Array<ClientData> }
}
