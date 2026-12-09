import type { LikeButtonStorage, LocationOption } from './settings.ts'

export type LikeArtist = {
	id?: string | null
	uri?: string | null
	name?: string | null
}

export type TrackDetails = {
	name?: string | null
	album?: {
		uri?: string | null
		id?: string | null
		name?: string | null
	} | null
	artists?: ReadonlyArray<LikeArtist> | null
	external_ids?: { isrc?: string | null } | null
}

export type LibraryTrack = TrackDetails & {
	uri?: string | null
	albumUri?: string | null
	albumName?: string | null
	track?: { album?: TrackDetails['album'] } | null
}

export type PlayingTrack = LibraryTrack & {
	metadata?: {
		album_uri?: string | null
		album_title?: string | null
		artist_uri?: string | null
		artist_name?: string | null
		title?: string | null
	} | null
}

export type LikedTrack = {
	trackId: string
	uri: string
	name: string
	albumId: string | null
	albumName: string
	isrc: string | null
	artistIds: ReadonlyArray<string>
}

export type TrackMembership = Pick<LikedTrack, 'uri'> &
	Partial<Omit<LikedTrack, 'uri' | 'trackId'>>

export type LibraryChange = {
	uris: ReadonlyArray<string>
	liked: boolean
}

export type LikeButtonSpotify = {
	getAccount: () => string
	getPlayingTrack: () => PlayingTrack | null | undefined
	readLibraryTracks: () => Promise<ReadonlyArray<LibraryTrack>>
	setMembership: (uri: string, liked: boolean) => Promise<void>
	resyncCollection: () => void
	onLibraryUpdate: (listener: (change?: LibraryChange) => void) => () => void
	onSongChange: (listener: (uri?: string) => void) => () => void
}

export type LikeMetadata = {
	readTrack: (id: string) => Promise<TrackDetails | null | undefined>
	fetchTrack: (id: string) => Promise<TrackDetails | null | undefined>
	readCachedIsrcs: (
		ids: ReadonlyArray<string>
	) => Promise<ReadonlyMap<string, string>>
	fetchIsrcs: (uris: Array<string>) => Promise<ReadonlyMap<string, string>>
	searchIsrc: (
		isrc: string
	) => Promise<ReadonlyArray<Pick<TrackDetails, 'artists'>>>
}

export type LikeLibraryDependencies = {
	spotify: LikeButtonSpotify
	cache: {
		load: (key: string) => Promise<unknown>
		save: (key: string, entries: Array<LikedTrack>) => Promise<unknown>
	}
	metadata: Pick<LikeMetadata, 'readCachedIsrcs' | 'fetchIsrcs'>
	readLikedSongs: () => Promise<ReadonlyArray<LibraryTrack> | null>
	invalidateLikedSongs: () => void
	onMembershipChanged: (track: LikedTrack, liked: boolean) => void
}

export type LikeButtonDependencies = Omit<
	LikeLibraryDependencies,
	'metadata'
> & {
	metadata: LikeMetadata
	storage: LikeButtonStorage
	getCurrentUri: () => string | null
	getPathname: () => string | undefined
	isArtist: (uri: string) => boolean
	isAlbum: (uri: string) => boolean
	navigate: (path: string) => void
	notify: (message: string, error?: boolean) => void
	closeAllMenus: () => void
	styleMenu: (menu: HTMLElement) => void
	getMenuTextColor: () => string
	parseMenuIcon: (svg: string) => Element | null
	openLocationSettings: (
		options: Array<LocationOption>,
		save: (result: unknown) => void
	) => void
	onSettingsChange: () => void
	onLocationsChange: () => void
}
