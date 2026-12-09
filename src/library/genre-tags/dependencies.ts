import type { BoxsmixHost } from '../../spotify/host.ts'
import type { ArtistGenreRead } from '../artist-genres.ts'
import type { createBoxsmixCache } from '../cache.ts'
import type { BoxsmixStoreValues, GenreSources } from '../models.ts'
import type { GenreBlacklistRule } from '../genre-blacklist/settings.ts'
import type {
	CollectionGenreRow,
	GenreCatalog,
	GenreTrack,
	SharedTrackGenreRead,
	SharedTrackGenreRow,
} from './types.ts'

type ArtistGenreOptions = {
	includeEveryNoise: boolean
	includeSpotify: boolean
}
type MetadataSyncOptions = ArtistGenreOptions & {
	artistIds: Array<string>
	trackIsrcs: Array<string>
	trackIds: Array<string>
}

type GenreDataDependencies = {
	getGenreMapping: () => Promise<GenreCatalog>
	normalizeGenre: (name: string) => string
	formatGenreTitle: (name: string) => string
	isCountryOnly: (name: string) => boolean
	isMood: (normalizedName: string) => boolean
	isPureMoodDescriptor: (name: string) => boolean
	isSpotifyTrackExcludedConcept: (name: string) => boolean
	isWhitelistedGenre: (name: string, catalog: GenreCatalog) => boolean
	minSpotifyTrackScore: number
	getNativeTrackGenres: (
		uri: string
	) => Promise<ReadonlyArray<{ name: string; score: number }>>
	getTrack: (id: string) => Promise<GenreTrack | null | undefined>
	getCoreIsrc: (uri: string) => Promise<string | null | undefined>
	getDeezerGenres: (isrc: string) => Promise<Array<string>>
	getSharedArtistGenres: (
		ids: Array<string>,
		options: ArtistGenreOptions
	) => Promise<ArtistGenreRead>
	getEveryNoiseGenres: (
		ids: Array<string>
	) => Promise<Map<string, Array<string>>>
	getSharedTrackGenres: (
		ids: Array<string>,
		type: 'ids' | 'isrcs'
	) => Promise<SharedTrackGenreRead>
	getSharedGenres: (options: MetadataSyncOptions) => Promise<{
		artists: ArtistGenreRead
		tracksByIsrc: SharedTrackGenreRead
		tracksById: SharedTrackGenreRead
	}>
	rememberSpotifyArtistGenres: (
		ids: Array<string>,
		result: ArtistGenreRead | null
	) => Promise<unknown>
	idb: Pick<
		ReturnType<typeof createBoxsmixCache<BoxsmixStoreValues>>,
		'get' | 'getMany' | 'set' | 'setMany'
	>
	spotifyArtistExpiry: number
	everyNoiseExpiry: number | null
	spotifyArtists: Map<string, Array<string>>
	everyNoiseArtists: Map<string, Array<string>>
	pendingSpotifyArtists: Map<string, Promise<unknown>>
	pendingEveryNoiseArtists: Map<string, Promise<unknown>>
	prefetchedTracks: Map<string, SharedTrackGenreRow | null>
	rememberPrefetchedTrack: (
		key: string,
		row: SharedTrackGenreRow | null
	) => void
	sharedMetadataEnabled: boolean
}

type GenreBlacklistDependencies = {
	getSettings: () => {
		sources: GenreSources
		minSpotifyConfidence: number
		enabled: boolean
		protectLiked: boolean
	}
	getRules: () => ReadonlyArray<GenreBlacklistRule>
	matchesRule: (genre: string, rule: GenreBlacklistRule) => boolean
	isTrackExempt: (genres: Array<string>, rule: GenreBlacklistRule) => boolean
	isGenreExcluded: (genre: string, rule: GenreBlacklistRule) => boolean
	isTrackLiked: (uri: string) => Promise<boolean>
	openManager: () => void
	editRule: (genre: string, refresh: () => void, isLive: () => boolean) => void
	recheckLiveTrack: () => void
}

type ContextMenuItem = { deregister: () => void }

export type GenreTagsDependencies = {
	storage: Pick<Storage, 'getItem' | 'setItem'>
	uri: Pick<
		BoxsmixHost['URI'],
		'isLocal' | 'isLocalTrack' | 'isArtist' | 'isAlbum' | 'isPlaylistV1OrV2'
	>
	data: GenreDataDependencies
	blacklist: GenreBlacklistDependencies
	source: {
		isLikedSongsPage: (uri: string) => boolean
		isLocalFilesPage: (uri: string) => boolean
		getPlaylistTracks: (id: string) => Promise<Array<GenreTrack>>
		getAlbumTracks: (id: string) => Promise<Array<GenreTrack>>
		getLikedSongs: () => Promise<Array<GenreTrack>>
		getLocalFiles: () => Promise<Array<GenreTrack>>
		getPlaylistInfo: (
			uri: string
		) => Promise<{ title?: string; coverUrl?: string }>
		getAlbumInfo: (
			uri: string
		) => Promise<{ title?: string; coverUrl?: string }>
		getArtistName: (uri: string) => Promise<string | undefined>
		localFilesCover: string
		getCollectionGenres: (
			tracks: Array<GenreTrack>,
			onProgress: (message: string) => void,
			sources: GenreSources
		) => Promise<ReadonlyMap<string, CollectionGenreRow>>
	}
	getCurrentUri: () => string | null | undefined
	getPlayingTrack: () => GenreTrack | null | undefined
	getNowPlayingTrackInfo: () => HTMLElement | null | undefined
	getPlaylistPath: (uri: string) => string | undefined
	navigate: (path: string) => void
	getCachedColor: (
		url: string,
		uri: string
	) => ReadonlyArray<number> | undefined
	getDominantColor: (url: string, uri: string) => Promise<ReadonlyArray<number>>
	escapeHtml: (text: string, fallback?: string) => string
	addHoverEffect: (element: HTMLElement, color: string, hover: string) => void
	notify: (message: string, error?: boolean) => void
	onSettingsChange: () => void
	resetQueuePrefetch: () => void
	toggleContextMenuItem: (
		enabled: boolean,
		item: ContextMenuItem | null,
		title: string,
		onClick: (uris: Array<string>) => Promise<void>,
		shouldAdd: (uris: Array<string> | null | undefined) => boolean,
		iconName: string,
		icon: string
	) => ContextMenuItem | null
}
