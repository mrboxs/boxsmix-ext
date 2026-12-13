import type { ColumnAudioStats } from '../extra-columns/dependencies.ts'
import type { GenreCatalog } from '../genre-tags/types.ts'
import type { CoreTrackMetadata } from '../metadata/core.ts'
import type { createTrackDetails } from '../metadata/track-details.ts'
import type { TrackCacheData } from '../metadata/track-utils.ts'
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
export type ReleaseSourceTrack = Omit<
	SortTrack,
	'track' | 'releaseDate' | 'trackNumber' | 'discNumber' | 'artistUris'
> & {
	releaseDate?: string | null
	durationMilis?: number
	trackNumber?: number
	discNumber?: number
	_playCountFromGql?: boolean
	artistUris?: Array<string | null | undefined>
	track?: {
		artists?: Array<{ id?: string | null; name?: string }>
		track_number?: number
		disc_number?: number
	}
}

type Playability = {
	is_playable?: boolean
	isPlayable?: boolean
	playability?: { playable?: boolean }
}
export type GenreCandidate = { uri: string; id?: string | null } & Playability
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

export type DiscoveryTrack = Pick<
	TrackCacheData,
	| 'id'
	| 'name'
	| 'album'
	| 'artists'
	| 'duration_ms'
	| 'popularity'
	| 'explicit'
	| 'releaseDate'
> &
	Playability & {
		uri: string
		trackId?: string | null
		artistName?: string | null
		artistUris?: Array<string> | null
		albumName?: string | null
		addedAt?: string | number | null
		isrc?: string | null
		track?: Pick<TrackCacheData, 'album' | 'artists'> | null
	}

export type DiscoveryFeatures = ColumnAudioStats & {
	acousticness?: number | null
}
export type DiscoveryGenre = { name: string; score: number }

export type DiscoverySources = {
	getTopItems: {
		(
			type: 'tracks',
			range: TopTimeRange,
			limit: number
		): Promise<Array<DiscoveryTrack>>
		(
			type: 'artists',
			range: TopTimeRange,
			limit: number
		): Promise<Array<{ id: string }>>
	}
	getLikedSongs: () => Promise<Array<DiscoveryTrack>>
	getLikedIsrcsSet: (
		tracks: ReadonlyArray<{ uri: string }>
	) => Promise<ReadonlySet<string>>
	getRecentlyPlayedTracks: () => Promise<Array<DiscoveryTrack>>
	fetchRadioSeed: (uri: string) => Promise<Response | null | undefined>
	getRadioContents: (uri: string) => Promise<unknown>
	getRelatedArtists: (uri: string) => Promise<unknown>
	getArtistOverview: (uri: string) => Promise<unknown>
	getExternalSetting: (key: string) => string | null | undefined
	isLocal: (uri: string) => boolean
	fetchAlbumTrackUrisBatch: (
		ids: Array<string>
	) => Promise<ReadonlyMap<string, ReadonlyArray<string>>>
	fetchCoreMetadataBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, Pick<CoreTrackMetadata, 'isrc'>>>
	fetchNativeSpotifyTrackGenresBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, ReadonlyArray<DiscoveryGenre>>>
	fetchPopularityForMultipleTracks: ReturnType<
		typeof createTrackDetails
	>['fetchPopularityForMultipleTracks']
	getBatchTrackStats: (
		ids: Array<string>
	) => Promise<Partial<Record<string, DiscoveryFeatures>>>
	getCleanTitle: (title: string) => string
	isCountryOnly: (genre: string) => boolean
	mapAndNormalizeGenres: (
		genres: ReadonlyArray<{ name: string; source: string }>
	) => ReadonlyArray<{ name: string }>
	normalizeGenre: (genre: string) => string
	resolveMappedGenreScore: (
		genre: string,
		raw: ReadonlyArray<DiscoveryGenre>,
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
		tracks: Array<DiscoveryTrack & { features?: DiscoveryFeatures }>,
		persona: string,
		options?: { anchorUris?: ReadonlySet<string> }
	) => Promise<Array<{ uri: string }>>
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
	inferDatePrecision: (date: string | null | undefined) => string | null
	isStrictlyEarlierDate: (
		candidate: string | null,
		precision: string | null,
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
