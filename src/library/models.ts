import type { StoredSpotifyArtistGenres } from './artist-genres.ts'
import type { BoxsmixStore } from './cache.ts'
import type { NotificationHistoryEntry } from './settings-backup/notification-history.ts'
import type { ClientData } from '../spotify/host.ts'

export type TrackPosition = number | string

type ReleaseDate = {
	date: string | number | Date | null
	precision?: string | null
	albumName?: string
	trackNumber?: TrackPosition
	discNumber?: TrackPosition
	albumId?: string
}

type KnownStoreValues = {
	playCounts: number | 'N/A'
	releaseDates: ReleaseDate | NonNullable<ReleaseDate['date']>
	trueReleaseDates: Omit<ReleaseDate, 'date'> & {
		date: ReleaseDate['date'] | undefined
	}
	artistMonthlyListeners: number
	generatedCovers: string
	jobHistory: Array<string>
	artistGenres: StoredSpotifyArtistGenres | Array<string>
	deezerGenres: Array<string>
	everyNoiseArtistTags: Array<string>
	notificationHistory: Array<NotificationHistoryEntry>
	settings: string
}

export type BoxsmixStoreValues = KnownStoreValues &
	Record<Exclude<BoxsmixStore, keyof KnownStoreValues>, ClientData>

export type GenreSource =
	| 'spotify_track'
	| 'spotify_artist'
	| 'everynoise_artist'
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
	albumName?: string | null
	albumType?: string
	album_type?: string
	popularity?: number | null
	playCount?: number | string
	playcount?: number
	releaseDate?: ReleaseDate['date']
	trackNumber?: TrackPosition
	discNumber?: TrackPosition
	addedAt?: string | null
	explicit?: boolean | null
	is_playable?: boolean
	durationMs?: number
	_hasAccurateType?: boolean
	_originalLocalUri?: string
	track?: ClientData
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
	onClick?: (event: MouseEvent) => void | Promise<void>
	onSettingsClick?: (event: MouseEvent) => void | Promise<void>
}
