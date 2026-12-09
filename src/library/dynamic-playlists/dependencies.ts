import type { BoxsmixHost } from '../../spotify/host.ts'
import type { GenreCatalog } from '../genre-tags/types.ts'
import type {
	ConfirmationOptions,
	GenreSources,
	SortMenuItem,
} from '../models.ts'
import type { CustomSchedulePicker } from '../playlist-schedule.ts'
import type {
	PlaylistSource,
	ShowChangeSourceModal,
} from '../playlist-sources.ts'
import type { JobHistory } from './jobs.ts'
import type { DynamicStorage } from './settings.ts'
import type {
	AudioStats,
	DynamicTrack,
	GenreTag,
	PlaylistMetadata,
	RawTrackGenres,
	RootlistItem,
	TrackGenreMap,
} from './types.ts'

type Notice = { update: (text: string) => void; remove: () => void }
type AlbumDetails = {
	name: string
	artistNames: Array<string>
	coverUrl?: string | null
	totalTracks: number
}

type ImageSource = { name: string; coverUrl?: string | null }
type NewPlaylist = {
	uri: string
	id: string
	images?: PlaylistMetadata['images']
}
type Tracks = Array<DynamicTrack>
type GenreResults = {
	rawTrackGenres: ReadonlyMap<string, RawTrackGenres>
	trackGenreMap: ReadonlyMap<string, Array<GenreTag>>
}

export type DynamicTrackSources = {
	uri: Pick<
		BoxsmixHost['URI'],
		'isPlaylistV1OrV2' | 'isArtist' | 'isAlbum' | 'isLocal'
	>
	isLikedSongsPage: (uri: string) => boolean
	isLocalFilesPage: (uri: string) => boolean
	getPlaylistTracks: (id: string) => Promise<Tracks>
	getArtistTracks: (uri: string) => Promise<Tracks>
	prepareArtistTracks: (tracks: Tracks, sortType: string) => Promise<Tracks>
	getAlbumTracks: (id: string) => Promise<Tracks>
	getTracksFromFolder: (uri: string) => Promise<Tracks>
	getLikedSongs: () => Promise<Tracks>
	getLocalFilesTracks: () => Promise<Tracks>
	convertLocalTracks: (tracks: Tracks, mode: string) => Promise<Tracks>
}

export type DynamicGenres = {
	getGenreFilterSources: () => GenreSources
	saveGenreFilterSources: (sources: GenreSources) => void
	showGenreFilterSettingsModal: (
		sources: GenreSources,
		onSave: (sources: GenreSources) => void
	) => void
	getGenreMapping: () => Promise<
		GenreCatalog & { _normalizedSet?: Set<string> }
	>
	getCachedGenreMapping: () => GenreCatalog | null
	hasCachedGenres: (uri: string) => boolean
	fetchAllTrackGenres: (
		tracks: Tracks,
		progress: (message: string) => void,
		onReady: ((result: GenreResults) => void) | null,
		sources: GenreSources
	) => Promise<GenreResults>
	buildGenreFilterTrackMap: (
		tracks: Tracks,
		rawGenres: GenreResults['rawTrackGenres'],
		sources: GenreSources,
		groupGenres: boolean,
		filterNoise: boolean,
		catalog: GenreCatalog | null
	) => TrackGenreMap
	filterTracksByGenres: (
		tracks: Tracks,
		included: Array<string>,
		excluded: Array<string>,
		genres: TrackGenreMap,
		matchAll?: boolean
	) => Tracks
	normalizeGenre: (genre: string) => string
	resolveGenreForFilter: (
		genre: string,
		provider: string,
		group: boolean,
		filterNoise: boolean,
		catalog: GenreCatalog
	) => Array<string>
	isSpotifyTrackExcludedConcept: (genre: string) => boolean
	getFilterCatalogSubgenresPool: (catalog: GenreCatalog) => Array<string>
	buildGenreSearchMatchSet: (
		search: string,
		group: boolean
	) => ReadonlySet<string>
	getSubgenreParentLabel: (genre: string) => string
	isMappedGenre: (genre: string, catalog: GenreCatalog) => boolean
	buildTrackGenresForFilter: (
		raw: RawTrackGenres,
		sources: GenreSources,
		group: boolean,
		filterNoise: boolean,
		catalog: GenreCatalog
	) => Array<GenreTag>
	translateGenreSelectionForGrouping: (
		selected: Array<string>,
		raw: Array<GenreTag>,
		group: boolean,
		filterNoise: boolean,
		catalog: GenreCatalog
	) => Array<string>
}

export type DynamicMetadata = {
	fetchCoreMetadataBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, { isrc?: string | null }>>
	getLikedIsrcsSet: (tracks: Tracks) => Promise<ReadonlySet<string>>
	getAllFollowedArtists: () => Promise<Array<{ id: string }>>
	enrichTracksWithPlayCounts: (tracks: Tracks) => Promise<Tracks>
	fetchPopularity: (
		tracks: Tracks,
		skipNetworkForIds: Set<string>
	) => Promise<Tracks>
	getReleaseDates: (tracks: Tracks) => Promise<Tracks>
	getTrueReleaseDates: (tracks: Tracks) => Promise<Tracks>
	enrichTracksWithArtistMonthlyListeners: (tracks: Tracks) => Promise<Tracks>
	getBatchTrackStats: (
		ids: Array<string>
	) => Promise<Partial<Record<string, AudioStats>>>
}

export type DynamicSorting = {
	getMenuItems: () => ReadonlyArray<SortMenuItem>
	isSortReversed: (sortType: string) => boolean
	getEnergyWaveShuffleEnabled: () => boolean
	getCleanTitle: (title: string) => string
	deduplicateTracks: (
		tracks: Tracks,
		artistContext: boolean,
		sortType: string
	) => Promise<Tracks>
	applyStandardSort: (
		tracks: Tracks,
		sortType: string,
		ascending: boolean
	) => Tracks
	getCamelotSortValue: (stats: AudioStats) => number | null
	energyWaveSort: (tracks: Tracks, ascending: boolean) => Promise<Tracks>
	randomizedEnergyWaveSort: (tracks: Tracks) => Promise<Tracks>
	shuffleArray: (tracks: Tracks) => Tracks
	evaluateTasteMatch: (
		tracks: Tracks
	) => Promise<Array<DynamicTrack & { calibratedTasteMatch: number }>>
}

export type DynamicPlaylists = {
	getMetadata: (uri: string) => Promise<PlaylistMetadata>
	getRootlistItems: () => Promise<Array<RootlistItem>>
	getUser: () => Promise<{ username?: string; id?: string }>
	createPlaylist: (name: string, description: string) => Promise<NewPlaylist>
	addPlaylistToLibrary: (uri: string) => Promise<void>
	replacePlaylistTracks: (id: string, trackUris: Array<string>) => Promise<void>
	prependTracks: (uri: string, trackUris: Array<string>) => Promise<void>
	setAttributes: (
		uri: string,
		attrs: { name?: string; description?: string }
	) => Promise<void>
	setPlaylistImage: (
		id: string,
		image: string | ArrayBuffer
	) => void | Promise<void>
	isDefaultMosaicCover: (url: string) => boolean
	imageUrlToBase64: (url: string) => Promise<string | ArrayBuffer>
	toBase64: (url: string) => Promise<string>
}

type SimpleInputOptions = {
	title: string
	inputLabel: string
	inputPlaceholder: string
	onSave: (
		value: string,
		button: HTMLButtonElement,
		close: () => void
	) => void | Promise<void>
}

export type DynamicUi = {
	showNotification: (
		text: string,
		type?: boolean | 'warning' | 'sticky'
	) => Notice
	showDetailedError: (error: unknown, context: string) => void
	showConfirmationModal: (
		options: ConfirmationOptions & { checkboxLabel?: undefined }
	) => Promise<string>
	showSimpleInputModal: (options: SimpleInputOptions) => void
	showChangeSourceModal: ShowChangeSourceModal
	escapeHtml: (value: string | null | undefined, fallback?: string) => string
	placeholderSvg: string
	fallbackCover: string
	settingsIcon: string
	parseDateFilterString: (
		value: string,
		isMax: boolean,
		isLocal: boolean
	) => number
	normalizeDateInputString: (value: string) => string
	setupDatePicker: (
		root: ParentNode,
		inputId: string,
		pickerId: string,
		btnId: string
	) => void
	createKeywordTag: (
		keyword: string,
		container: HTMLElement,
		keywords: Set<string>,
		update: () => void
	) => void
	setupKeywordInput: (
		container: HTMLElement,
		keywords: Set<string>,
		update: () => void,
		signal: AbortSignal
	) => void
}

export type DynamicPlaylistDependencies = {
	storage: DynamicStorage
	history: JobHistory
	schedules: CustomSchedulePicker
	sources: DynamicTrackSources
	playlists: DynamicPlaylists
	metadata: DynamicMetadata
	genres: DynamicGenres
	sorting: DynamicSorting
	ui: DynamicUi
	getLocalFilesHandling: () => string
	getCurrentUri: () => string | null
	fetchUserLibrary: () => Promise<Array<PlaylistSource>>
	getArtistDetails: (uri: string) => Promise<ImageSource>
	getAlbumDetails: (uri: string) => Promise<AlbumDetails>
	escapeRegExp: (value: string) => string
}

export type DynamicRunDependencies = Pick<
	DynamicPlaylistDependencies,
	'getLocalFilesHandling' | 'escapeRegExp' | 'sources' | 'metadata' | 'sorting'
> & {
	history: Pick<JobHistory, 'read' | 'write'>
	genres: Pick<
		DynamicGenres,
		| 'getGenreFilterSources'
		| 'getCachedGenreMapping'
		| 'fetchAllTrackGenres'
		| 'buildGenreFilterTrackMap'
		| 'filterTracksByGenres'
	>
	playlists: Omit<DynamicPlaylists, 'getRootlistItems' | 'getUser'>
	ui: Pick<DynamicUi, 'showNotification' | 'showDetailedError'>
}
