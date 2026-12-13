import type {
	PlaylistContentsAPI,
	HostEvents,
} from '../../spotify/playlist-contents.ts'
import type { PlayerAPI } from '../../spotify/spicetify.ts'
import type {
	MetadataQuery,
	MetadataResponse,
} from '../../spotify/metadata/types.ts'
import type { BoxsmixStore, createBoxsmixCache } from '../cache.ts'
import type { TrackPosition } from '../models.ts'
import type { ExtraColumnsStorage } from './settings.ts'

export type ColumnDate = string | number | Date | null
export type StoredColumnDate = {
	date: ColumnDate
	albumId?: string | null
	discNumber?: TrackPosition
	trackNumber?: TrackPosition
}

export type ColumnAudioStats = {
	tempo?: number | null
	energy?: number | null
	danceability?: number | null
	valence?: number | null
	key_raw?: number | null
	mode?: number | null
	key?: string | null
	camelot?: string | null
	_missing?: boolean
	_partialFallback?: boolean
	_partialTs?: number
}

export type ColumnTrack = {
	uri: string
	id?: string | null
	trackId?: string | null
	uid?: string
	name?: string | null
	songTitle?: string
	albumUri?: string | null
	durationMs?: number
	durationMilis?: number
	artists?: Array<{
		name?: string | null
		id?: string | null
		uri?: string | null
	}>
	album?: {
		id?: string | null
		uri?: string | null
		name?: string | null
		album_type?: string | null
		release_date?: ColumnDate
	} | null
	albumId?: string | null
	albumName?: string | null
	artistName?: string | null
	allArtists?: string
	isPlayable?: boolean
	is_playable?: boolean
	playable?: boolean
	playability?: { playable?: boolean }
	releaseDate?: ColumnDate
	trueReleaseDate?: ColumnDate
	trueAlbumId?: string | null
	trueAlbumName?: string
	_exactAlbumIdFound?: boolean
	discNumber?: TrackPosition | null
	trackNumber?: TrackPosition | null
	trueDiscNumber?: TrackPosition
	trueTrackNumber?: TrackPosition
	popularity?: number | null
	playCount?: number | string | null
	track?: unknown
}

type CacheValues = Record<BoxsmixStore, unknown> & {
	playCounts: number | 'N/A'
	releaseDates: StoredColumnDate | ColumnDate
	trueReleaseDates: StoredColumnDate | ColumnDate
	trackMetadata: ColumnTrack
	aiData: ColumnAudioStats & { stats?: ColumnAudioStats }
}
export type ExtraColumnCache = Pick<
	ReturnType<typeof createBoxsmixCache<CacheValues>>,
	'get' | 'getMany' | 'set' | 'setMany'
>

type TrackBatch = (
	tracks: Array<ColumnTrack>,
	isCancelled: () => boolean
) => Promise<ReadonlyArray<ColumnTrack | null | undefined>>

export type ExtraColumnMetadataServices = {
	idb: ExtraColumnCache
	CACHE_EXPIRE_PLAYCOUNTS: number
	CACHE_EXPIRE_METADATA: number
	CACHE_EXPIRE_RELEASE_DATE: number | null
	CACHE_EXPIRE_AUDIO_FEATURES: number | null
	BPM_KEY_CACHE_PREFIX: string
	getAudioStatsCacheKey: (id: string) => string
	getMetadataClient: () =>
		| {
				fetch: (
					query: MetadataQuery
				) => PromiseLike<MetadataResponse | null | undefined>
		  }
		| null
		| undefined
	parsePlayCount: (data: unknown) => number | null
	parseCoreMetadata: (
		data: unknown,
		id: string
	) => (ColumnTrack & { albumType?: string | null }) | null
	parseTempoKey: (data: unknown) => ColumnAudioStats | null
	fetchInternalTrackMetadata: (
		id: string
	) => Promise<ColumnTrack | null | undefined>
	fetchInternalAudioFeaturesBatch: (
		ids: Array<string>
	) => Promise<Record<string, ColumnAudioStats | null | undefined>>
	getAudioStats: (
		ids: Array<string>,
		isCancelled?: () => boolean
	) => Promise<AudioStatsById>
	enrichPlayCounts: TrackBatch
	enrichPopularity: TrackBatch
	enrichReleaseDates: TrackBatch
	enrichTrueReleaseDates: TrackBatch
	getTrackDetailsWithPlayCount: (
		track: ColumnTrack,
		retries: number,
		delay: number,
		skipFast: boolean
	) => Promise<{ playCount?: ColumnTrack['playCount'] } | null | undefined>
	getTrackDetailsWithTrueReleaseDate: (
		track: ColumnTrack,
		force?: boolean
	) => Promise<ColumnTrack | null | undefined>
	mergeTrackCacheData: (
		existing: ColumnTrack | undefined,
		incoming: ColumnTrack,
		preferIncomingAlbumType: boolean
	) => ColumnTrack
	setCachedPlayCount: (id: string, count: number) => Promise<void>
	setCachedReleaseDate: (
		id: string,
		date: NonNullable<ColumnDate>
	) => Promise<void>
	isTrackItemPlayable: (track: object) => boolean
	normalizeArtistNames: (artists: NonNullable<ColumnTrack['artists']>) => string
}
type AudioStatsById = Record<string, ColumnAudioStats | undefined>

export type ColumnFormatters = {
	getReleaseDateFormat: () => string
	getKeyDisplayMode: () => string
	formatKey: (
		key: ColumnAudioStats['key_raw'],
		mode: ColumnAudioStats['mode'],
		format: string,
		camelot?: string | null
	) => string
	getCamelotSortValue: (stats: ColumnAudioStats) => number | null
	escapeHtml: (text: string) => string
}

export type NativePlaylistSettings = {
	getItem?: (key: string) => unknown
	setItem?: (key: string, value: unknown) => void
	getEvents?: () => HostEvents<{ key?: string; value?: unknown }> | undefined
}

export type ExtraColumnsDependencies = ColumnFormatters & {
	storage: ExtraColumnsStorage
	playlistAPI: PlaylistContentsAPI
	player?: PlayerAPI
	nativePlaylistSettings?: NativePlaylistSettings
	getCurrentUri: () => string | null
	getCurrentPlaylistName: () => string | null
	getPathname: () => string | undefined
	isPlaylist: (uri: string) => boolean
	isAlbum: (uri: string) => boolean
	isArtist: (uri: string) => boolean
	isLikedSongs: (uri: string) => boolean
	isLocalFiles: (uri: string) => boolean
	isLocalTrack: (uri: string) => boolean
	navigate: (path: string) => void
	notify: (message: string, error?: boolean) => void
	hasLikeButtonOnRows: () => boolean
	saveSettings: () => void
	closeAllMenus: () => void
	preventDragCloseModal: (signal: AbortSignal) => void
	metadata: ExtraColumnMetadataServices
}
