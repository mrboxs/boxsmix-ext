import type { BoxsmixHost } from '../../spotify/host.ts'
import { parseAudioAttributesV2Buffer } from '../../spotify/metadata/audio.ts'
import { parsePlayCount } from '../../spotify/metadata/binary.ts'
import { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import { extractCoreMetadataFromExtKind10 } from '../../spotify/metadata/entities.ts'
import type { createBoxsmixCache } from '../cache.ts'
import type { ExtraColumnMetadataServices } from '../extra-columns/dependencies.ts'
import type { LikeMetadata } from '../like-button/dependencies.ts'
import type { BoxsmixStoreValues } from '../models.ts'
import type { NowPlayingMetadata } from '../now-playing-data/dependencies.ts'
import { firstNonempty } from '../track-format.ts'
import { createAlbumMetadata } from './album.ts'
import { createArtistListeners } from './artist-listeners.ts'
import { createAudioStats } from './audio-stats.ts'
import {
	BPM_KEY_CACHE_PREFIX,
	CACHE_EXPIRE_AUDIO_FEATURES,
	CACHE_EXPIRE_METADATA,
	CACHE_EXPIRE_PLAYCOUNTS,
	CACHE_EXPIRE_RELEASE_DATE,
	getAudioStatsCacheKey,
} from './cache.ts'
import type { SetColumnMetadata } from './cache.ts'
import { createColorMetadata } from './colors.ts'
import { createCoreMetadata } from './core.ts'
import { createPlayCounts } from './play-counts.ts'
import { createReleaseDates } from './release-dates.ts'
import { createTrackDetails } from './track-details.ts'
import { getCleanTitle } from './track-title.ts'
import {
	isTrackItemPlayable,
	mergeTrackCacheData,
	normalizeArtistNames,
} from './track-utils.ts'
import type { TrackCacheData } from './track-utils.ts'

type MetadataCache = ReturnType<
	typeof createBoxsmixCache<
		Omit<BoxsmixStoreValues, 'trackMetadata'> & {
			trackMetadata: TrackCacheData | null
		}
	>
>

type LibraryMetadataDependencies = {
	Spicetify: BoxsmixHost
	idb: MetadataCache
	setExtraColMem: SetColumnMetadata
}

export function createLibraryMetadata({
	Spicetify,
	idb,
	setExtraColMem,
}: LibraryMetadataDependencies) {
	const client = createSpotifyMetadataClient(Spicetify)
	const {
		getMetadataClient,
		fetchWithSpotifyAuth,
		fetchInternalTrackMetadataHttp,
		searchTracks,
	} = client
	const albums = createAlbumMetadata({ Spicetify, idb, setExtraColMem })
	const core = createCoreMetadata({
		idb,
		setExtraColMem,
		getMetadataClient,
		fetchWithSpotifyAuth,
		fetchInternalTrackMetadataHttp,
		getAlbumTracks: albums.getAlbumTracks,
	})
	const {
		fetchCoreMetadataBatch,
		fetchInternalTrackMetadata,
		fetchAlbumMetadataBatch,
	} = core
	const artistListeners = createArtistListeners({
		Spicetify,
		idb,
		getMetadataClient,
	})
	const playCounts = createPlayCounts({
		Spicetify,
		idb,
		setExtraColMem,
		getMetadataClient,
		getPlayCountsForAlbum: albums.getPlayCountsForAlbum,
	})
	const releaseDates = createReleaseDates({
		Spicetify,
		idb,
		setExtraColMem,
		getCleanTitle,
		fetchCoreMetadataBatch,
		fetchInternalTrackMetadata,
		fetchInternalTrackMetadataHttp,
		searchTracks,
		fetchPlayCountsBatchNew: playCounts.fetchPlayCountsBatchNew,
		getReleaseDatesForAlbum: albums.getReleaseDatesForAlbum,
		getCachedAlbumTrack: albums.getCachedAlbumTrack,
	})
	const trackDetails = createTrackDetails({
		Spicetify,
		idb,
		setExtraColMem,
		fetchCoreMetadataBatch,
		fetchInternalTrackMetadataHttp,
	})
	const audioStats = createAudioStats({
		Spicetify,
		idb,
		setExtraColMem,
		getMetadataClient,
		fetchWithSpotifyAuth,
	})
	const colors = createColorMetadata({
		Spicetify,
		idb,
		maxAssetAge: 60 * 60 * 1000,
		fetchAlbumMetadataBatch,
		fetchWithSpotifyAuth,
	})

	const columns: Omit<ExtraColumnMetadataServices, 'idb'> = {
		CACHE_EXPIRE_PLAYCOUNTS,
		CACHE_EXPIRE_RELEASE_DATE,
		CACHE_EXPIRE_AUDIO_FEATURES,
		CACHE_EXPIRE_METADATA,
		BPM_KEY_CACHE_PREFIX,
		getAudioStatsCacheKey,
		getMetadataClient,
		parsePlayCount,
		parseCoreMetadata(data, id) {
			const track = extractCoreMetadataFromExtKind10(data, id)
			return track.uri ? { ...track, uri: track.uri } : null
		},
		parseTempoKey: parseAudioAttributesV2Buffer,
		fetchInternalTrackMetadata,
		fetchInternalAudioFeaturesBatch: audioStats.fetchInternalAudioFeaturesBatch,
		getAudioStats: (ids, isCancelled) =>
			audioStats.getBatchTrackStats(ids, undefined, isCancelled),
		enrichPlayCounts: (tracks, isCancelled) =>
			playCounts.enrichTracksWithPlayCounts(tracks, undefined, isCancelled),
		enrichPopularity: (tracks, isCancelled) =>
			trackDetails.fetchPopularityForMultipleTracks(
				tracks,
				undefined,
				1,
				new Set<string>(),
				isCancelled
			),
		enrichReleaseDates: (tracks, isCancelled) =>
			releaseDates.processReleaseDatesConcurrently(
				tracks,
				undefined,
				releaseDates.getTrackDetailsWithReleaseDate,
				isCancelled
			),
		enrichTrueReleaseDates: (tracks, isCancelled) =>
			releaseDates.processTrueReleaseDatesConcurrently(
				tracks,
				undefined,
				isCancelled
			),
		getTrackDetailsWithPlayCount: playCounts.getTrackDetailsWithPlayCount,
		getTrackDetailsWithTrueReleaseDate:
			releaseDates.getTrackDetailsWithTrueReleaseDate,
		mergeTrackCacheData,
		setCachedPlayCount: playCounts.setCachedPlayCount,
		setCachedReleaseDate: releaseDates.setCachedReleaseDate,
		isTrackItemPlayable,
		normalizeArtistNames,
	}

	async function saveFetchedTrack(
		id: string,
		track: TrackCacheData,
		cached: TrackCacheData | null
	) {
		const merged = mergeTrackCacheData(
			cached,
			track,
			Boolean(firstNonempty(track.albumType, track.album?.album_type))
		)
		await idb.set('trackMetadata', id, merged)
		return merged
	}

	const likes: LikeMetadata = {
		readTrack: (id) => idb.get('trackMetadata', id),
		async fetchTrack(id) {
			const track = await fetchInternalTrackMetadata(id)
			if (!track) return null
			const cached = await idb.get('trackMetadata', id)
			return saveFetchedTrack(id, track, cached)
		},
		async readCachedIsrcs(ids) {
			const tracks = await idb.getMany(
				'trackMetadata',
				ids,
				CACHE_EXPIRE_METADATA
			)
			const isrcs = new Map<string, string>()
			for (const [id, track] of tracks) {
				const isrc = track?.external_ids?.isrc
				if (typeof isrc === 'string') isrcs.set(id, isrc)
			}
			return isrcs
		},
		async fetchIsrcs(uris) {
			const tracks = await fetchCoreMetadataBatch(uris)
			const isrcs = new Map<string, string>()
			for (const uri of uris) {
				const isrc = tracks.get(uri)?.isrc
				if (typeof isrc === 'string') isrcs.set(uri, isrc)
			}
			return isrcs
		},
		searchIsrc: async (isrc) =>
			(await searchTracks(`isrc:${isrc}`, 20)).tracks.items,
	}

	const nowPlaying: NowPlayingMetadata = {
		getReleaseDate: releaseDates.getTrackDetailsWithReleaseDate,
		getTrueReleaseDate: releaseDates.getTrackDetailsWithTrueReleaseDate,
		getPlayCount: playCounts.getTrackDetailsWithPlayCount,
		async getPopularity(trackId) {
			const cached = await idb.get(
				'trackMetadata',
				trackId,
				CACHE_EXPIRE_METADATA
			)
			if (cached?.popularity != null) return cached.popularity
			const track = await fetchInternalTrackMetadata(trackId)
			if (!track) return null
			await saveFetchedTrack(trackId, track, cached)
			return track.popularity
		},
		prefetchPopularity: fetchInternalTrackMetadata,
		getAudioStats: audioStats.getBatchTrackStats,
	}

	return {
		client,
		albums,
		core,
		artistListeners,
		playCounts,
		releaseDates,
		trackDetails,
		audioStats,
		colors,
		columns,
		likes,
		nowPlaying,
	}
}
