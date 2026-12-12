import type { ClientData } from '../../spotify/host.ts'
import type { GenreCatalog } from '../genre-tags/types.ts'
import type { ConfirmationOptions, SortTrack } from '../models.ts'
import type { CustomSchedulePicker } from '../playlist-schedule.ts'
import type { DedicatedPreferences, DedicatedStorage } from './settings.ts'
import type { DedicatedTargets } from './targets.ts'

export type GeneratorOptions = {
	isHeadless?: boolean
	progressCallback?: (message: string) => void
}

export type GeneratorResult = 'saved' | 'no-tracks' | 'failed'
export type DedicatedRunResult = GeneratorResult | 'busy'

export type PlaylistTarget = { uri: string; id: string; name?: string }
type PlaylistAttributes = { name?: string; description?: string }
type RootlistItem = { type: string; uri: string; items?: Array<RootlistItem> }
export type PlaylistMetadata = PlaylistAttributes & {
	images?: Array<{ url: string }>
}

export type DedicatedPlaylistOperations = {
	createPlaylist: (name: string, description: string) => Promise<PlaylistTarget>
	getRootlistItems: () => Promise<Array<RootlistItem>>
	getMetadata: (uri: string) => Promise<PlaylistMetadata | null>
	setAttributes: (uri: string, attributes: PlaylistAttributes) => Promise<void>
	getUserDisplayName: () => Promise<string>
	getOverwriteCustomDescription: () => boolean
	movePlaylistToTop: (uri: string) => Promise<void>
	addPlaylistToLibrary: (uri: string) => Promise<void>
	isDefaultMosaicCover: (url: string) => boolean
	setPlaylistImage: (id: string, image: string) => void | Promise<void>
	writeTracks: (
		id: string,
		trackUris: Array<string>,
		replace: boolean
	) => Promise<number>
	navigateToPlaylist: (playlist: PlaylistTarget) => Promise<void>
}

export type FollowedArtist = {
	id: string
	uri: string
	name: string
	coverUrl?: string | null
}
export type TopTimeRange = 'short_term' | 'medium_term' | 'long_term'
type AlbumDate =
	| string
	| {
			isoString?: string
			year?: number
			month?: number
			day?: number
			precision?: string
	  }
export type ReleaseAlbum = {
	uri: string
	name?: string
	type?: string
	date?: AlbumDate | null
}
export type ReleaseSourceTrack = Omit<SortTrack, 'track' | 'releaseDate'> & {
	releaseDate?: string | null
	durationMilis?: number
	_playCountFromGql?: boolean
	track?: {
		artists?: Array<{ id?: string; name?: string }>
		track_number?: number
		disc_number?: number
	}
}

type Playability = {
	is_playable?: boolean
	isPlayable?: boolean
	playability?: { playable?: boolean }
}
export type GenreCandidate = { uri: string; id?: string } & Playability
export type GenreSearchItem = {
	item: {
		data: {
			uri: string
			name: string
			artists: { items: Array<{ profile: { name: string }; uri: string }> }
			albumOfTrack: {
				name: string
				uri: string
				coverArt?: { sources?: Array<{ url: string }> }
			}
			duration: { totalMilliseconds: number }
			explicit?: boolean
			playability?: { playable?: boolean }
		}
	}
}

export type DedicatedTrackSources = {
	getTopTracks: (
		range: TopTimeRange,
		limit: number
	) => Promise<Array<{ uri: string }>>
	getAllFollowedArtists: () => Promise<Array<FollowedArtist>>
	getArtistReleases: (uri: string) => Promise<Array<ReleaseAlbum>>
	getAlbumTracks: (
		id: string,
		date: string | null,
		albumName?: string
	) => Promise<Array<ReleaseSourceTrack>>
	processTrueReleaseDates: <Track extends { uri: string }>(
		tracks: Array<Track>,
		progress: (percent: number) => void
	) => Promise<
		Array<
			Track & {
				trueReleaseDate?: string | null
				trueReleaseDatePrecision?: string
			}
		>
	>
	getPlaylistTracks: (uri: string) => Promise<Array<{ uri: string }>>
	getCandidateTracks: (
		ids: Array<string>
	) => Promise<Array<GenreCandidate | null> | null>
	getTrackPlayability: (
		uri: string
	) => Promise<{ playable?: boolean } | undefined>
	searchGenreTracks: (
		genre: string,
		offset: number
	) => Promise<Array<GenreSearchItem>>
}

export type DedicatedGenreSources = {
	getCatalog: () => Promise<GenreCatalog>
	fetchAllTrackGenres: (
		tracks: Array<GenreCandidate>
	) => Promise<{ trackGenreMap: ReadonlyMap<string, Array<{ name: string }>> }>
	shuffleArray: <T>(values: Array<T>) => Array<T>
}

export type DedicatedCache = {
	getAllCovers: () => Promise<Record<string, string>>
	removeCoverKeys: (keys: Array<string>) => Promise<void>
	saveCoverEntries: (
		entries: Array<{ key: string; val: string }>
	) => Promise<void>
	getCover: (cardId: string) => Promise<string | null | undefined>
	setCover: (cardId: string, image: string) => Promise<void>
	removeCover: (cardId: string) => Promise<void>
	readTrackMetadata: (
		ids: Array<string>,
		maxAge?: number
	) => Promise<
		ReadonlyMap<
			string,
			{
				external_ids?: { isrc?: string }
				artists?: Array<{ id?: string; uri?: string }>
				popularity?: number | null
			}
		>
	>
}

type Notification = { update: (message: string) => void; remove: () => void }
export type DedicatedUi = {
	showNotification: (message: string, type?: boolean | string) => Notification
	showConfirmationModal: (
		options: Omit<ConfirmationOptions, 'checkboxLabel' | 'checkboxChecked'>
	) => Promise<string>
	startProcessing: () => void
	setProgress: (message: string) => void
	resetButtons: () => void
	escapeHtml: (text: string, fallback?: string) => string
	createKeywordTag: (
		keyword: string,
		container: HTMLElement,
		keywords: Set<string>,
		onUpdate?: () => void
	) => void
	setupKeywordInput: (
		container: HTMLElement,
		keywords: Set<string>,
		onUpdate: () => void,
		signal: AbortSignal
	) => void
	settingsIcon: string
	fallbackCover: string
	plusIcon: string
	removeIcon: string
}

export type DiscoverySources = {
	getTopItems: (
		type: 'tracks' | 'artists',
		range: TopTimeRange,
		limit: number
	) => Promise<Array<ClientData>>
	getLikedSongs: () => Promise<
		Array<
			SortTrack & {
				name: string
				artistUris: Array<string>
				isrc?: string
				artists?: Array<{ id?: string }>
			}
		>
	>
	getLikedIsrcsSet: (tracks: Array<SortTrack>) => Promise<ReadonlySet<string>>
	getRecentlyPlayedTracks: () => Promise<Array<ClientData>>
	fetchRadioSeed: (uri: string) => Promise<Response | undefined>
	getRadioContents: (
		uri: string
	) => Promise<{ items?: Array<ClientData> } | undefined>
	getRelatedArtists: (uri: string) => Promise<Array<ClientData> | undefined>
	getArtistOverview: (uri: string) => Promise<ClientData>
	getExternalSetting: (key: string) => string | null | undefined
	isLocal: (uri: string) => boolean
	fetchAlbumTrackUrisBatch: (
		ids: Array<string>
	) => Promise<ReadonlyMap<string, ReadonlyArray<string>>>
	fetchCoreMetadataBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, ClientData>>
	fetchNativeSpotifyTrackGenresBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, ClientData>>
	fetchPopularityForMultipleTracks: (
		tracks: Array<ClientData>,
		progress: ((percent: number) => void) | null,
		steps?: number,
		skip?: Set<string>
	) => Promise<Array<ClientData>>
	getBatchTrackStats: (
		ids: Array<string>
	) => Promise<Partial<Record<string, ClientData>>>
	getCleanTitle: (title: string) => string
	isCountryOnly: (genre: string) => boolean
	mapAndNormalizeGenres: (genres: Array<ClientData>) => Array<ClientData>
	normalizeGenre: (genre: string) => string
	resolveMappedGenreScore: (
		genre: string,
		raw: Array<ClientData>,
		fallback: number
	) => number
	pca: (
		data: Array<Array<number>>,
		threshold: number,
		max: number
	) => { projected?: Array<Array<number>> }
	createClusterModel: (count: number) => {
		k: number
		bic: number
		fit: (vectors: ReadonlyArray<ReadonlyArray<number>>) => boolean
		predict: (vector: ReadonlyArray<number>) => Array<number>
	}
	clamp: (value: number, min: number, max: number) => number
	moodDescriptors: ReadonlySet<string>
	minimumGenreScore: number
	metadataMaxAge: number
	energyWaveSort: (
		tracks: Array<ClientData>,
		persona: string,
		options?: { anchorUris?: ReadonlySet<string> }
	) => Promise<Array<ClientData>>
}

export type DedicatedPlaylistDependencies = {
	storage: DedicatedStorage
	schedules: CustomSchedulePicker
	playlists: DedicatedPlaylistOperations
	tracks: DedicatedTrackSources
	genres: DedicatedGenreSources
	discovery: DiscoverySources
	cache: DedicatedCache
	ui: DedicatedUi
	stats: {
		getCounts: () => Promise<Record<string, number>>
		increment: (type: string) => Promise<void>
	}
	escapeRegExp: (text: string) => string
	inferDatePrecision: (date: string | null | undefined) => string
	isStrictlyEarlierDate: (
		candidate: string | null,
		precision: string,
		best: string | null,
		bestPrecision: string | null
	) => boolean
	versionPatterns: Record<
		'live' | 'remix' | 'acoustic' | 'instrumental',
		RegExp
	>
}

export type DiscoveryGenerator = (
	type:
		| 'recommendRecentVibe'
		| 'recommendAllTime'
		| 'pureDiscovery'
		| 'genreTreeExplorer',
	options: GeneratorOptions,
	deps: Pick<
		DedicatedPlaylistDependencies,
		'discovery' | 'cache' | 'storage' | 'tracks' | 'ui' | 'playlists' | 'genres'
	>,
	preferences: DedicatedPreferences,
	targets: DedicatedTargets
) => Promise<GeneratorResult>
