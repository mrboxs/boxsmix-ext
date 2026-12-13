import type { AudioStats } from '../dynamic-playlists/types.ts'
import type { TrackCacheData } from '../metadata/track-utils.ts'
import type { TrackIsrcMetadata } from '../track-details.ts'

export type TasteFeatures = AudioStats & { speechiness?: number | null }
export type ScoredGenre = { name: string; score?: number | null }
export type TasteGenre = string | ScoredGenre
type TrackIsrc = { external_ids?: TrackIsrcMetadata['external_ids'] | null }

export type TasteTrack = Pick<TrackCacheData, 'artists' | 'id' | 'popularity'> &
	TrackIsrc & {
		uri: string
		trackId?: string | null
		artistId?: string | null
		artistName?: string | null
		artistUris?: ReadonlyArray<string | null | undefined> | null
		addedAt?: string | number | Date | null
		track?: (TrackIsrc & Pick<TrackCacheData, 'duration_ms'>) | null
		isrc?: string | null
		playCount?: number | string | null
		genres?: ReadonlyArray<TasteGenre> | null
		features?: TasteFeatures | null
		musicVector?: ReadonlyArray<number> | null
	}

export type CorpusMetadata = {
	features: TasteFeatures
	playCount: TasteTrack['playCount']
	genres: Array<ScoredGenre>
}

export type CorpusTrack = CorpusMetadata & { weight: number }

export type ScoreTable = Record<string, number>
export type PmiMatrix = Record<string, ScoreTable>
export type Affinity = { uris: ScoreTable; isrcs: ScoreTable }
export type FeatureVector = Record<'e' | 'v' | 'd' | 'a' | 's' | 'i', number>

export type ScoreWeights = Record<
	| 'genre'
	| 'musicModel'
	| 'vibe'
	| 'archetype'
	| 'streamCount'
	| 'tempo'
	| 'key',
	number
>

export type ClusterDistributions = {
	genreProfile: ScoreTable
	moodProfile?: ScoreTable
	archetypes: ScoreTable
	musicProfile: Array<number>
	vibe1D: Record<
		| 'energy'
		| 'valence'
		| 'danceability'
		| 'acousticness'
		| 'speechiness'
		| 'instrumentalness',
		Array<number>
	>
	vibe2D: Record<string, Array<Array<number>>>
	tempoHist: Array<number>
	modeDist: Array<number>
	keyDist: Array<number>
	globalPlaysHist: Array<number>
	relativePlaysHist: Array<number>
	genreMedians: Partial<ScoreTable>
	featureMeans: FeatureVector
	featureVars: FeatureVector
}

export type TasteCluster = ClusterDistributions & {
	label: string
	adaptiveWeights: ScoreWeights
	mass?: number
	trackCount?: number
}

export type TasteProfile = {
	clusters?: Array<TasteCluster> | null
	pmiMatrix?: PmiMatrix | null
	personalAffinityMap?: Partial<Affinity> | null
}

export type StoredTasteProfile = {
	version: string
	ts: number
	lastFullRebuildTs?: number
	data?: TasteProfile | null
	enrichedLikedSongs?: Array<{ uri: string; data: CorpusMetadata }>
}

export type MatchProgress = (message: string) => void
export type TrackMusicProfile = (
	genres: TasteTrack['genres'],
	features: TasteTrack['features']
) => ReadonlyArray<number>

export function genreName(genre: TasteGenre) {
	return typeof genre === 'string' ? genre : genre.name
}

export function genreScore(genre: TasteGenre, fallback: number) {
	return typeof genre === 'string' ? fallback : (genre.score ?? fallback)
}
