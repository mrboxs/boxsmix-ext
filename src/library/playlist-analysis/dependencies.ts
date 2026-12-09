import type { BoxsmixHost } from '../../spotify/host.ts'
import type { ArtistGenreRead } from '../artist-genres.ts'
import type { ProgressCallback } from '../batch.ts'
import type { AnalysisGenreConfig, AnalysisStorage } from './settings.ts'
import type {
	AnalysisAudioFeatures,
	AnalysisAudioStats,
	AnalysisProgress,
	AnalysisSource,
	AnalysisTrack,
	EscapeHtml,
} from './types.ts'

type ImageSource = { url: string; width: number }
type TrackEnricher = (
	tracks: Array<AnalysisTrack>,
	progress: ProgressCallback
) => Promise<Array<AnalysisTrack>>

export type AnalysisMetadataDependencies = {
	getReleaseDates: TrackEnricher
	getPlayCounts: TrackEnricher
	getAudioStats: (
		ids: Array<string>,
		progress: ProgressCallback
	) => Promise<AnalysisAudioStats>
	getDominantColor: (
		image: string,
		uri: string | null
	) => Promise<ReadonlyArray<number>>
	getArtistImages: (id: string) => Promise<Array<ImageSource> | undefined>
	getAlbumImages: (id: string) => Promise<Array<ImageSource> | undefined>
	getCachedImage: (key: string) => string | undefined
	cacheImage: (key: string, url: string) => void
}

export type AnalysisGenreDependencies = {
	isLocal: (uri: string) => boolean
	getArtistUris: (track: AnalysisTrack) => Array<string>
	variousArtistsUri: string
	minSpotifyTrackGenreScore: number
	loadTrackGenreFilter: () => Promise<(name: string) => boolean>
	fetchTrackGenres: (
		uris: Array<string>
	) => Promise<
		ReadonlyMap<
			string,
			ReadonlyArray<{ name?: string; score?: number } | null | undefined>
		>
	>
	restoreCachedEveryNoise: (ids: Array<string>) => Promise<void>
	restoreCachedSpotifyArtists: (ids: Array<string>) => Promise<void>
	readEveryNoise: (id: string) => unknown
	readSpotifyArtist: (id: string) => ReadonlyArray<string> | undefined
	fetchSharedArtistGenres: (ids: Array<string>) => Promise<ArtistGenreRead>
	fetchSpotifyArtists: (
		ids: Array<string>,
		prefetched: ArtistGenreRead | null
	) => Promise<unknown>
	fetchEveryNoise: (
		ids: Array<string>,
		progress: ProgressCallback,
		prefetched: ArtistGenreRead | null
	) => Promise<unknown>
	normalizeGenre: (genre: string) => string
	formatGenreTitle: (genre: string) => string
	isCountryOnly: (genre: string) => boolean
	isMoodDescriptor: (genre: string) => boolean
}

type GenreSettingsModal = {
	title: string
	descriptionHtml: string
	saveButtonText: string
	toggleOptions: Array<{
		id: keyof AnalysisGenreConfig
		label: string
		checked: boolean
	}>
	numberOption: {
		id: keyof AnalysisGenreConfig
		label: string
		subtext: string
		value: number
		min: number
		step: number
		placeholder: string
		disableWhenAllFalse: Array<keyof AnalysisGenreConfig>
	}
	onSave: (
		config: AnalysisGenreConfig,
		button: HTMLButtonElement,
		close: () => void
	) => void
}

export type AnalysisVibeDefinition = {
	id: string
	label: string
	icon: string
	color: string
	desc: string
}

type VibeScores = Partial<Record<string, number>>
type TrackWithVibes = AnalysisTrack & {
	features: AnalysisAudioFeatures
	vibeScores: VibeScores
}

export type AnalysisModalDependencies = {
	getCurrentUri: () => string | null
	fallbackCover: string
	storage: AnalysisStorage
	metadata: AnalysisMetadataDependencies
	genres: AnalysisGenreDependencies
	escapeHtml: EscapeHtml
	getCamelotKey: (features: AnalysisAudioFeatures) => string | null
	getVibeScores: (features: AnalysisAudioFeatures) => VibeScores
	vibeDefinitions: ReadonlyArray<AnalysisVibeDefinition>
	showNotification: (message: string, type: true | 'warning') => void
	showSimpleInputModal: (options: GenreSettingsModal) => void
	showVibeFilter: (
		tracks: Array<TrackWithVibes>,
		uri: string | null,
		source: AnalysisSource
	) => Promise<unknown>
}

type ArtistSourceTrack = AnalysisTrack & { uri: string }

export type PlaylistAnalysisDependencies = AnalysisModalDependencies & {
	uri: Pick<BoxsmixHost['URI'], 'isAlbum' | 'isArtist' | 'isPlaylistV1OrV2'>
	source: {
		isLikedSongsPage: (uri: string) => boolean
		isLocalFilesPage: (uri: string) => boolean
		getPlaylistTracks: (id: string) => Promise<Array<AnalysisTrack>>
		getPlaylistDetails: (uri: string) => Promise<AnalysisSource>
		getLikedSongs: () => Promise<Array<AnalysisTrack>>
		getLocalFiles: () => Promise<Array<AnalysisTrack>>
		getArtistTracks: (
			uri: string,
			progress: AnalysisProgress
		) => Promise<Array<ArtistSourceTrack>>
		prepareArtistTracks: (
			tracks: Array<ArtistSourceTrack>,
			progress: AnalysisProgress
		) => Promise<Array<AnalysisTrack>>
		getArtistName: (uri: string) => Promise<string>
		getArtistCover: (id: string) => Promise<string | null>
		getAlbumTracks: (id: string) => Promise<Array<AnalysisTrack>>
		getAlbumDetails: (uri: string) => Promise<AnalysisSource>
		convertLocalTracks: (
			tracks: Array<AnalysisTrack>,
			progress: AnalysisProgress
		) => Promise<{
			convertedTracks: Array<AnalysisTrack>
			unconvertedCount: number
		}>
	}
	startProcessing: () => void
	resetButtons: () => void
}
