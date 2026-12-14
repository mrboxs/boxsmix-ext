import type { BoxsmixHost } from '../../spotify/host.ts'
import type { createPlaylistContents } from '../../spotify/playlist-contents.ts'
import type { createArtistDiscography } from '../artist-discography/controller.ts'
import type { ProgressCallback } from '../batch.ts'
import type { AudioStats, GenreTag } from '../dynamic-playlists/types.ts'
import type {
	ConfirmationOptions,
	ModalChoice,
	RangeConfig,
} from '../models.ts'
import type { PlaylistSource } from '../playlist-sources.ts'
import type { createLocalTrackActions } from './local-tracks.ts'
import type { createPlaylistWrites } from './playlists.ts'
import type { createPlaylistQueue } from './queue.ts'
import type { createPlaylistReorder } from './reorder.ts'
import type { ActionTrack, AlbumColor, Notify, SetProgress } from './types.ts'

type Tracks = Array<ActionTrack>
export type SourceLoadOptions = { isCancelled: () => boolean }
type EnrichTracks = (
	tracks: Tracks,
	progress?: ProgressCallback
) => Promise<Tracks>

export type SortOptions = {
	isHeadless?: boolean
	progressCallback?: SetProgress
	sortDirection?: string
	sourceUri?: string
	rangeConfig?: RangeConfig
}

export type PlaylistSources = {
	uri: Pick<
		BoxsmixHost['URI'],
		'isPlaylistV1OrV2' | 'isArtist' | 'isAlbum' | 'isLocal'
	>
	getCurrentUri: () => string | null
	isLikedSongsPage: (uri: string) => boolean
	isLocalFilesPage: (uri: string) => boolean
	getPlaylistTracks: (
		id: string,
		options?: SourceLoadOptions
	) => Promise<Tracks>
	getLikedSongs: (
		forceRefresh?: boolean,
		options?: SourceLoadOptions
	) => Promise<Tracks>
	getLocalFilesTracks: (options?: SourceLoadOptions) => Promise<Tracks>
	getAlbumTracks: (id: string) => Promise<Tracks>
	getTracksFromFolder: (uri: string) => Promise<Tracks>
}

export type SortMetadata = {
	enrichPlayCounts: EnrichTracks
	fetchPopularity: EnrichTracks
	getReleaseDates: EnrichTracks
	getTrueReleaseDates: EnrichTracks
	enrichArtistListeners: EnrichTracks
	refreshTrackAlbumInfo: EnrichTracks
	getBatchTrackStats: (
		ids: Array<string>,
		progress: ProgressCallback
	) => Promise<Partial<Record<string, AudioStats>>>
	getAlbumColors: (
		ids: Array<string>,
		progress: ProgressCallback
	) => Promise<Map<string, AlbumColor | null>>
	getAlbumColor: (id: string) => Promise<AlbumColor | null>
	getTasteGenres: (
		tracks: Tracks,
		progress: SetProgress
	) => Promise<ReadonlyMap<string, Array<GenreTag>>>
	getLikedIsrcsSet: (
		tracks: Tracks,
		progress: SetProgress
	) => Promise<ReadonlySet<string>>
	fetchCoreMetadataBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, { isrc?: string | null }>>
	getAllFollowedArtists: () => Promise<Array<{ id: string }>>
}

export type TrackSorting = {
	deduplicateTracks: (
		tracks: Tracks,
		force: boolean,
		isArtistPage: boolean,
		progress: ProgressCallback,
		sortType?: string
	) => Promise<{ unique: Tracks; removed: Tracks }>
	applyStandardSort: (
		tracks: Tracks,
		sortType: string,
		ascending: boolean
	) => Tracks
	getCamelotSortValue: (track: ActionTrack) => number | null
	randomizedEnergyWaveSort: (tracks: Tracks) => Promise<Tracks>
	energyWaveSort: (tracks: Tracks, reverse: boolean) => Promise<Tracks>
	shuffleArray: (tracks: Tracks) => Tracks
	evaluateTasteMatch: (
		tracks: Tracks,
		progress: SetProgress
	) => Promise<Array<ActionTrack & { calibratedTasteMatch: number }>>
}

export type SortDependencies = {
	sources: PlaylistSources
	metadata: SortMetadata
	sorting: TrackSorting
	artistDiscography: Pick<
		ReturnType<typeof createArtistDiscography>,
		| 'chooseTarget'
		| 'recordPlaylist'
		| 'playlistDescription'
		| 'notifyComplete'
		| 'copyCover'
	> & {
		getTracks: (
			uri: string,
			options: { isHeadless: boolean; progress: SetProgress }
		) => Promise<Tracks>
		prepareTracks: (
			tracks: Tracks,
			options: { isHeadless: boolean; sortType: string; progress?: SetProgress }
		) => Promise<Tracks>
	}
	playlists: Pick<
		ReturnType<typeof createPlaylistWrites>,
		| 'createPlaylist'
		| 'addTracksToPlaylist'
		| 'replacePlaylistTracks'
		| 'setAttributes'
		| 'readCustomDescription'
		| 'addPlaylistToLibrary'
		| 'navigateToPlaylist'
	> & {
		getFastPlaylistMetadata: ReturnType<
			typeof createPlaylistContents
		>['getFastMetadata']
		getAlbumCover: (uri: string) => Promise<string | undefined>
		getUser: () => Promise<{ username: string } | null | undefined>
		fetchSourceNameAndArtist: (
			uri: string
		) => Promise<{ sourceName: string; artistName: string }>
		stripSortSuffixes: (name: string) => string
		isDefaultMosaicCover: (url: string) => boolean
		copyCover: (id: string, url: string) => Promise<void>
	}
	reorder: ReturnType<typeof createPlaylistReorder>
	convertLocalTracks: ReturnType<
		typeof createLocalTrackActions
	>['convertLocalTracksToSpotify']
	setQueueFromTracks: ReturnType<typeof createPlaylistQueue>
	runDedicatedSort: (
		sortType: string,
		options: SortOptions
	) => Promise<unknown> | null | undefined
	settings: {
		getTargets: () => {
			addToQueue: boolean
			createPlaylist: boolean
			sortCurrentPlaylist: boolean
			openAfterSort: boolean
			changeTitleOnCreate: boolean
			changeTitleOnModify: boolean
			changeDescriptionOnModify: boolean
			overwriteCustomDescription: boolean
		}
		isReversed: (sortType: string) => boolean
		getPreserveDateBehavior: () => string
		setPreserveDateBehavior: (choice: 'preserve' | 'fast') => void
		getLocalFilesHandling: () => string
		getEnergyWaveShuffle: () => boolean
		getColorSortMode: () => string
		storage: Pick<Storage, 'getItem' | 'setItem'>
		readTrash: () => {
			songs: Record<string, unknown>
			artists: Record<string, unknown>
		}
	}
	ui: {
		getPath: () => string
		pushPath: (path: string) => void
		startProcessing: () => void
		resetButtons: () => void
		setProgress: SetProgress
		showLoader: () => void
		notify: Notify
		confirmModify: (
			options: ConfirmationOptions & { checkboxLabel?: undefined }
		) => Promise<string>
		confirmDateAdded: (
			options: ConfirmationOptions & { checkboxLabel: string }
		) => Promise<ModalChoice>
		warningIcon: string
		selectExclusionSources: () => Promise<Array<PlaylistSource>>
		showFilterReport: (tracks: Tracks, count: number, sortType: string) => void
	}
}
