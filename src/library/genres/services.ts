import type { BoxsmixHost } from '../../spotify/host.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import { restoreSpotifyArtistGenres } from '../artist-genres.ts'
import { boxsmixApi } from '../backend.ts'
import type { GenreBlacklistDependencies } from '../genre-blacklist/dependencies.ts'
import type { GenreTagsDependencies } from '../genre-tags/dependencies.ts'
import type { LibraryMetadataCache } from '../metadata/cache.ts'
import type { createCoreMetadata } from '../metadata/core.ts'
import {
	VARIOUS_ARTISTS_URI,
	extractTrackArtistUris,
} from '../metadata/track-utils.ts'
import type { GenreSources } from '../models.ts'
import type { AnalysisGenreDependencies } from '../playlist-analysis/dependencies.ts'
import type { createGenreCatalog } from './catalog.ts'
import {
	createNativeTrackGenres,
	SPOTIFY_TRACK_GENRE_MIN_SCORE,
} from './native-track.ts'
import {
	CACHE_EXPIRE_EVERYNOISE,
	CACHE_EXPIRE_GENRES,
	createGenreProviders,
} from './providers.ts'
import { createQueueGenrePrefetch } from './queue-prefetch.ts'
import { createTrackGenres } from './track-genres.ts'

type LibraryGenreDependencies = {
	Spicetify: Pick<BoxsmixHost, 'URI'>
	idb: LibraryMetadataCache
	catalog: ReturnType<typeof createGenreCatalog>
	getGenreFilterSources: () => GenreSources
	getBlacklistSources: () => GenreSources
	getDisplaySources: () => GenreSources
	setProgress: (message: string) => void
} & Pick<ReturnType<typeof createSpotifyMetadataClient>, 'getMetadataClient'> &
	Pick<
		ReturnType<typeof createCoreMetadata>,
		'fetchCoreMetadataBatch' | 'fetchInternalTrackMetadata'
	>

export function createLibraryGenres({
	Spicetify,
	idb,
	catalog,
	getMetadataClient,
	fetchCoreMetadataBatch,
	fetchInternalTrackMetadata,
	getGenreFilterSources,
	getBlacklistSources,
	getDisplaySources,
	setProgress,
}: LibraryGenreDependencies) {
	const providers = createGenreProviders(idb)
	const native = createNativeTrackGenres(getMetadataClient)
	const fetchAllTrackGenres = createTrackGenres({
		Spicetify,
		idb,
		providers,
		catalog,
		fetchNativeSpotifyTrackGenresBatch:
			native.fetchNativeSpotifyTrackGenresBatch,
		fetchCoreMetadataBatch,
		fetchInternalTrackMetadata,
		getGenreFilterSources,
		setProgress,
	})
	const queue = createQueueGenrePrefetch({
		Spicetify,
		idb,
		providers,
		fetchCoreMetadataBatch,
		getBlacklistSources,
		getDisplaySources,
	})

	const {
		getGenreMapping,
		normalizeGenre,
		formatGenreTitle,
		isCountryOnly,
		isPureMoodDescriptorForFilter,
		isSpotifyTrackExcludedConcept,
		isWhitelistedGenre,
	} = catalog
	const { artistGenreCache, everyNoiseCache, sessionGenreCache } = providers
	const common = {
		normalizeGenre,
		formatGenreTitle,
		isCountryOnly,
		isMood: (name: string) => catalog.MOOD_DESCRIPTORS_SET.has(name),
		isWhitelistedGenre,
		getNativeTrackGenres: native.fetchNativeSpotifyTrackGenres,
		getCoreIsrc: async (uri: string) =>
			(await fetchCoreMetadataBatch([uri])).get(uri)?.isrc,
		getDeezerGenres: providers.getDeezerGenres,
		getEveryNoiseGenres: providers.readEveryNoiseGenres,
		spotifyArtists: artistGenreCache,
		everyNoiseArtists: everyNoiseCache,
		pendingEveryNoiseArtists: providers.pendingEveryNoiseFetches,
		everyNoiseExpiry: CACHE_EXPIRE_EVERYNOISE,
		idb,
	}
	const blacklist: Omit<
		GenreBlacklistDependencies['data'],
		'musicModelGenres' | 'readDisplayGenres' | 'getDisplaySources'
	> = {
		...common,
		getCatalog: catalog.getCachedGenreMapping,
		loadCatalog: getGenreMapping,
		readSessionGenres: (key) => sessionGenreCache.get(key),
		loadSpotifyArtistGenres: providers.fetchSpotifyArtistGenresFromCache,
	}
	const tags: GenreTagsDependencies['data'] = {
		...common,
		getGenreMapping,
		isPureMoodDescriptor: isPureMoodDescriptorForFilter,
		isSpotifyTrackExcludedConcept,
		minSpotifyTrackScore: SPOTIFY_TRACK_GENRE_MIN_SCORE,
		getTrack: fetchInternalTrackMetadata,
		getSharedArtistGenres: providers.getArtistGenresFromTurso,
		getSharedTrackGenres: providers.getGenresFromTurso,
		getSharedGenres: providers.syncReadFromTurso,
		rememberSpotifyArtistGenres: providers.rememberSpotifyArtistGenres,
		spotifyArtistExpiry: CACHE_EXPIRE_GENRES,
		pendingSpotifyArtists: providers.pendingSpotifyArtistFetches,
		prefetchedTracks: providers.tursoPrefetchedTrackCache,
		rememberPrefetchedTrack: providers.rememberPrefetchedTrack,
		sharedMetadataEnabled: Boolean(boxsmixApi),
	}
	const analysis: AnalysisGenreDependencies = {
		isLocal: (uri) => Spicetify.URI.isLocal(uri),
		getArtistUris: extractTrackArtistUris,
		variousArtistsUri: VARIOUS_ARTISTS_URI,
		minSpotifyTrackGenreScore: SPOTIFY_TRACK_GENRE_MIN_SCORE,
		async loadTrackGenreFilter() {
			const genreMap = await getGenreMapping()
			return (tag) =>
				!isSpotifyTrackExcludedConcept(tag) && isWhitelistedGenre(tag, genreMap)
		},
		fetchTrackGenres: native.fetchNativeSpotifyTrackGenresBatch,
		async restoreCachedEveryNoise(ids) {
			const missing = ids.filter((id) => !everyNoiseCache.has(id))
			if (missing.length === 0) return
			const cached = await idb.getMany(
				'everyNoiseArtistTags',
				missing,
				CACHE_EXPIRE_EVERYNOISE
			)
			for (const [id, genres] of cached) {
				if (Array.isArray(genres)) everyNoiseCache.set(id, genres)
			}
		},
		async restoreCachedSpotifyArtists(ids) {
			const missing = ids.filter((id) => !artistGenreCache.has(id))
			if (missing.length === 0) return
			const cached = await idb.getMany(
				'artistGenres',
				missing,
				CACHE_EXPIRE_GENRES
			)
			restoreSpotifyArtistGenres(artistGenreCache, cached)
		},
		readEveryNoise: (id) => everyNoiseCache.get(id),
		readSpotifyArtist: (id) => artistGenreCache.get(id),
		fetchSharedArtistGenres: (ids) =>
			providers.getArtistGenresFromTurso(ids, {
				includeEveryNoise: true,
				includeSpotify: true,
			}),
		fetchSpotifyArtists: providers.fetchSpotifyArtistGenresFromCache,
		fetchEveryNoise: providers.fetchEveryNoiseArtistGenres,
		normalizeGenre,
		formatGenreTitle,
		isCountryOnly,
		isMoodDescriptor: isPureMoodDescriptorForFilter,
	}

	return {
		native,
		queue,
		fetchAllTrackGenres,
		hasCachedGenres: (uri: string) => sessionGenreCache.has(uri),
		blacklist,
		tags,
		analysis,
	}
}
