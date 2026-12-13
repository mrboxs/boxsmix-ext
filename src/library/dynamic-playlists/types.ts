import type { CollectionGenreRow } from '../genre-tags/types.ts'
import type { SortTrack } from '../models.ts'
import type { PlaylistSource } from '../playlist-sources.ts'

export type DynamicSource = PlaylistSource & {
	limit?: number
	limitMode?: 'count' | 'percent'
	limitEnabled?: boolean
	usedTrackURIs?: Array<string>
}

export type GenreFilterSettings = {
	selectedGenres?: Array<string>
	excludedGenres?: Array<string>
	matchAllGenres?: boolean
	groupGenres?: boolean
	filterNoise?: boolean
	detectedGenres?: Array<string>
}

export type FilterRange =
	| 'PlayCount'
	| 'Duration'
	| 'Year'
	| 'AddedDate'
	| 'Popularity'
	| 'Tempo'
	| 'Energy'
	| 'Danceability'
	| 'Valence'

export type FilterValue = string | number | null
export type DynamicFilters = Partial<
	Record<`${'min' | 'max'}${FilterRange}`, FilterValue>
> & {
	likedFilter?: string
	excludeLiked?: boolean
	followedFilter?: string
	keywordFilterEnabled?: boolean
	keepMatchingMode?: boolean
	filterTitle?: boolean
	filterAlbum?: boolean
	filterArtist?: boolean
	matchWholeWord?: boolean
	titleAlbumKeywords?: Array<string>
	artistKeywords?: Array<string>
	releasedWithinDays?: FilterValue
	addedWithinDays?: FilterValue
	genreFilterSettings?: GenreFilterSettings
}

export type PendingPlaylistReplacement = {
	targetPlaylistUri: string
	trackUris: Array<string>
	newUsedUrisBySource: Record<string, Array<string>>
}

export type DynamicJob = {
	id: string
	sources?: Array<DynamicSource>
	sourceName?: string
	targetPlaylistUri?: string | null
	targetPlaylistName?: string
	coverUrl?: string | null
	sortType: string
	sortDirection?: string
	schedule: number | string
	createdAt?: number
	lastRun?: number | null
	deduplicate?: boolean
	updateFromSource?: boolean
	updateMode?: string
	limitEnabled?: boolean
	filters?: DynamicFilters
	isDeleted?: boolean
	initialFillPending?: boolean
	retryScheduledRun?: boolean
	pendingReplacement?: PendingPlaylistReplacement
}

type Artist = { id?: string | null; uri?: string | null; name?: string }

type AudioSortField =
	| 'tempo'
	| 'energy'
	| 'danceability'
	| 'valence'
	| 'acousticness'
	| 'instrumentalness'

export type AudioStats = Partial<
	Record<AudioSortField | 'key_raw' | 'mode', number | null>
> & { camelot?: string | null }

export type DynamicTrack = Omit<SortTrack, 'track' | 'artistUris'> &
	AudioStats & {
		durationMilis?: number
		artists?: Array<Artist>
		artistUris?: Array<string | null | undefined>
		track?: { duration_ms?: number; external_ids?: { isrc?: string | null } }
		_isUnmatchedLocal?: boolean
		features?: AudioStats | null
		genres?: ReadonlyArray<GenreTag>
	}

export type RawTrackGenres = CollectionGenreRow & {
	deezer_genres?: ReadonlyArray<string> | null
	apple_music_genres?: ReadonlyArray<string> | null
}
export type GenreTag = { name: string; source: string }
export type TrackGenreMap = Map<string, Array<GenreTag>> & {
	_nameSetsMap?: Map<string, Set<string>>
	_ungroupedNameSetsMap?: Map<string, Set<string>>
}

export type PlaylistMetadata = {
	name?: string
	description?: string
	totalLength?: number
	owner?: {
		uri?: string
		username?: string
		id?: string
		displayName?: string
		name?: string
	}
	images?: Array<{ url: string }>
	collaborative?: boolean
	canEdit?: boolean
	canModify?: boolean
}

export type RootlistItem = {
	type: string
	uri: string
	items?: Array<RootlistItem>
}
