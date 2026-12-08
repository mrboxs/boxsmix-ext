import type { GenreCatalog, GenreMap, GenreTrack } from '../genre-tags/types.ts'
import type { ConfirmationOptions, GenreSource } from '../models.ts'
import type { GenreBlacklistStorage } from './settings.ts'

export type BlacklistTrack = GenreTrack & {
	artistId?: string | null
	artistUris?: ReadonlyArray<string | null>
	isrc?: string | null
}

export type TrackGenre = string | { name?: string; score?: number } | null

export type CachedTrackGenres = {
	spotify_track_genres?: ReadonlyArray<TrackGenre> | null
	_spotify_track_genre_scores?: Readonly<Record<string, number>> | null
	spotify_artist_genres?: ReadonlyArray<TrackGenre> | null
	everynoise_artist_genres?: ReadonlyArray<TrackGenre> | null
	deezer_genres?: ReadonlyArray<TrackGenre> | null
	_sp_artist_checked?: boolean
	_everynoise_checked?: boolean
	_deezer_checked?: boolean
}

type GenreCacheStore = 'everyNoiseArtistTags' | 'deezerGenres'

export type GenreBlacklistDependencies = {
	storage: GenreBlacklistStorage
	spotify: {
		getPlayback: () =>
			| { item?: BlacklistTrack | null; is_paused?: boolean }
			| null
			| undefined
		isLocal: (uri: string) => boolean
		contains: (
			uri: string
		) => Promise<boolean | ReadonlyArray<boolean> | undefined>
		isCachedLiked: (uri: string) => boolean
		next: () => void
		pause: () => void
	}
	data: {
		normalizeGenre: (name: string) => string
		formatGenreTitle: (name: string) => string
		isCountryOnly: (name: string) => boolean
		isMood: (name: string) => boolean
		isWhitelistedGenre: (name: string, catalog: GenreCatalog) => boolean
		musicModelGenres: ReadonlyArray<string>
		getCatalog: () => GenreCatalog | null
		loadCatalog: () => Promise<GenreCatalog>
		readDisplayGenres: (uri: string) => Promise<GenreMap | undefined>
		getDisplaySources: () => Record<GenreSource, boolean>
		readSessionGenres: (key: string) => CachedTrackGenres | undefined
		getNativeTrackGenres: (uri: string) => Promise<ReadonlyArray<TrackGenre>>
		loadSpotifyArtistGenres: (ids: Array<string>) => Promise<unknown>
		spotifyArtists: ReadonlyMap<string, Array<string>>
		everyNoiseArtists: Map<string, Array<string>>
		pendingEveryNoiseArtists: Map<string, Promise<unknown>>
		everyNoiseExpiry: number | null
		getEveryNoiseGenres: (
			ids: Array<string>
		) => Promise<ReadonlyMap<string, Array<string>>>
		getCoreIsrc: (uri: string) => Promise<string | null | undefined>
		getDeezerGenres: (isrc: string) => Promise<Array<string>>
		idb: {
			get: (
				store: GenreCacheStore,
				key: string,
				expiryMs?: number | null
			) => Promise<Array<string> | null>
			set: (
				store: GenreCacheStore,
				key: string,
				tags: Array<string>
			) => Promise<unknown>
		}
	}
	ui: {
		escapeHtml: (text: string, fallback?: string) => string
		escapeRegExp: (text: string) => string
		addHoverEffect: (
			element: HTMLElement,
			color: string,
			hoverColor: string
		) => void
		confirm: (
			options: ConfirmationOptions & { checkboxLabel?: undefined }
		) => Promise<string>
		notify: (
			message: string,
			type?: boolean | string,
			duration?: number
		) => void
		recordSilentSkip: (message: string) => void
		refreshWindowDisplay: () => void
		isBlocking: () => boolean
		onSettingsChange: () => void
	}
}
