import { isArray } from 'effect/Array'
import type { BoxsmixHost } from '../../spotify/host.ts'
import type { ArtistGenreRead } from '../artist-genres.ts'
import type { GenreTrack, SharedTrackGenreRow } from '../genre-tags/types.ts'
import type { LibraryMetadataCache } from '../metadata/cache.ts'
import type { GenreSources } from '../models.ts'
import { firstNonempty } from '../track-format.ts'
import type { createGenreProviders } from './providers.ts'

type QueueTrack = Pick<GenreTrack, 'artists' | 'metadata' | 'external_ids'> & {
	uri?: string | null
}
type QueueTracks =
	| ReadonlyArray<QueueTrack | null | undefined>
	| null
	| undefined
type GenreCacheEntry = { key: string; val: Array<string> }

type QueuePrefetchDependencies = {
	Spicetify: Pick<BoxsmixHost, 'URI'>
	idb: LibraryMetadataCache
	providers: ReturnType<typeof createGenreProviders>
	fetchCoreMetadataBatch: (
		uris: Array<string>
	) => Promise<ReadonlyMap<string, { isrc?: string | null }>>
	getBlacklistSources: () => GenreSources
	getDisplaySources: () => GenreSources
}

type QueuePrefetchOptions = {
	shouldPrefetchDisplayGenres?: boolean
	shouldPrefetchBlacklist?: boolean
}

type TrackPrefetch = {
	order: number
	warmedUris: Set<string>
	keys: Set<string>
}

type TrackLookup = {
	pending: Set<number>
	answer?: { order: number; row: SharedTrackGenreRow | null; isrc?: string }
}

function extractArtistIds(track: QueueTrack) {
	if (
		isArray<typeof track.artists>(track.artists) &&
		track.artists.length > 0
	) {
		return track.artists.flatMap((artist) => {
			const id = firstNonempty(artist.id) ?? artist.uri?.split(':')[2]
			return id ? [id] : []
		})
	}
	const id = track.metadata?.artist_uri?.split(':')[2]
	return id ? [id] : []
}

export function createQueueGenrePrefetch({
	Spicetify,
	idb,
	providers,
	fetchCoreMetadataBatch,
	getBlacklistSources,
	getDisplaySources,
}: QueuePrefetchDependencies) {
	const {
		artistGenreCache,
		everyNoiseCache,
		pendingEveryNoiseFetches,
		pendingSpotifyArtistFetches,
		rememberPrefetchedTrack,
		rememberSpotifyArtistGenres,
		syncReadFromTurso,
		tursoPrefetchedTrackCache,
	} = providers
	let tursoQueueWarmedUris = new Set<string>()
	let prefetchOrder = 0
	const trackLookups = new Map<string, TrackLookup>()
	const pendingTrackMetadata = new Set<number>()

	function reserveTrackLookup(prefetch: TrackPrefetch, key: string) {
		if (prefetch.keys.has(key)) return
		const lookup = trackLookups.get(key) ?? { pending: new Set<number>() }
		lookup.pending.add(prefetch.order)
		trackLookups.set(key, lookup)
		prefetch.keys.add(key)
	}

	async function finishTrackLookups(prefetch: TrackPrefetch) {
		if (prefetch.warmedUris !== tursoQueueWarmedUris) return
		pendingTrackMetadata.delete(prefetch.order)
		for (const key of prefetch.keys) {
			trackLookups.get(key)?.pending.delete(prefetch.order)
		}
		prefetch.keys.clear()

		const newestMetadataRead = Math.max(0, ...pendingTrackMetadata)
		const deezerRows: Array<GenreCacheEntry> = []
		for (const [key, { answer, pending }] of trackLookups) {
			const cached = tursoPrefetchedTrackCache.has(key)
			// A newer prefetch can still discover this key while reading core metadata.
			if (
				!cached &&
				answer?.row === null &&
				newestMetadataRead > answer.order
			) {
				continue
			}
			if (pending.size === 0) trackLookups.delete(key)
			if (
				!answer ||
				cached ||
				Array.from(pending).some((order) => order > answer.order)
			) {
				continue
			}
			rememberPrefetchedTrack(key, answer.row)
			const genres = answer.row?.deezer_genres
			if (answer.isrc && Array.isArray(genres) && genres.length > 0) {
				deezerRows.push({ key: answer.isrc, val: genres })
			}
		}
		if (deezerRows.length > 0) {
			await idb.setMany('deezerGenres', deezerRows)
		}
	}

	async function prefetchQueueTursoCache(
		upcomingTracks: QueueTracks,
		options: QueuePrefetchOptions = {}
	) {
		const prefetch: TrackPrefetch = {
			order: ++prefetchOrder,
			warmedUris: tursoQueueWarmedUris,
			keys: new Set(),
		}
		try {
			await prefetchGenres(upcomingTracks, options, prefetch)
		} finally {
			if (prefetch.keys.size > 0 || pendingTrackMetadata.has(prefetch.order)) {
				await finishTrackLookups(prefetch)
			}
		}
	}

	async function prefetchGenres(
		upcomingTracks: QueueTracks,
		{
			shouldPrefetchDisplayGenres = false,
			shouldPrefetchBlacklist = false,
		}: QueuePrefetchOptions,
		prefetch: TrackPrefetch
	) {
		if (!upcomingTracks?.length) return
		const headTrack = upcomingTracks[0]
		if (
			!headTrack?.uri ||
			!headTrack.uri.startsWith('spotify:track:') ||
			Spicetify.URI.isLocal(headTrack.uri)
		) {
			return
		}
		const { warmedUris } = prefetch

		const confSources: GenreSources = shouldPrefetchBlacklist
			? getBlacklistSources()
			: {}
		const displaySources = shouldPrefetchDisplayGenres
			? getDisplaySources()
			: {}
		const wantSp =
			Boolean(displaySources.spotify_artist) ||
			Boolean(confSources.spotify_artist)
		const wantEn =
			Boolean(displaySources.everynoise_artist) ||
			Boolean(confSources.everynoise_artist)
		const wantDz = Boolean(displaySources.deezer) || Boolean(confSources.deezer)
		if (!wantSp && !wantEn && !wantDz) return

		const batchTracks = upcomingTracks
			.slice(0, 20)
			.filter((t): t is QueueTrack & { uri: string } =>
				Boolean(
					t?.uri &&
					t.uri.startsWith('spotify:track:') &&
					!Spicetify.URI.isLocal(t.uri) &&
					!warmedUris.has(t.uri)
				)
			)
		if (batchTracks.length === 0) return

		const artistIdSet = new Set<string>()
		const parsedTracks = batchTracks.map((track) => {
			const artistIds = extractArtistIds(track)
			artistIds.forEach((id) => artistIdSet.add(id))
			return {
				uri: track.uri,
				trackId: track.uri.split(':')[2],
				artistIds,
				isrc:
					firstNonempty(track.metadata?.isrc, track.external_ids?.isrc) ?? null,
			}
		})

		if (wantDz) {
			for (const track of parsedTracks) {
				if (track.isrc) reserveTrackLookup(prefetch, track.isrc)
			}
		}

		const allArtistIds = Array.from(artistIdSet)

		const urisMissingIsrc = wantDz
			? parsedTracks.filter((t) => !t.isrc).map((t) => t.uri)
			: []

		if (urisMissingIsrc.length > 0) pendingTrackMetadata.add(prefetch.order)
		const metaMap =
			urisMissingIsrc.length > 0
				? await fetchCoreMetadataBatch(urisMissingIsrc).catch(() => null)
				: null
		if (warmedUris !== tursoQueueWarmedUris) return

		const isrcsForDz = new Set<string>()
		if (wantDz) {
			for (const track of parsedTracks) {
				track.isrc ??= firstNonempty(metaMap?.get(track.uri)?.isrc) ?? null
				if (track.isrc) isrcsForDz.add(track.isrc)
				if (track.isrc || track.trackId) {
					reserveTrackLookup(prefetch, track.isrc ?? track.uri)
				}
			}
		}
		pendingTrackMetadata.delete(prefetch.order)
		const cachedDzMap =
			isrcsForDz.size > 0
				? await idb.getMany('deezerGenres', [...isrcsForDz]).catch(() => null)
				: null

		const missingSpIds = wantSp
			? allArtistIds.filter(
					(id) =>
						!artistGenreCache.has(id) && !pendingSpotifyArtistFetches.has(id)
				)
			: []
		const missingEnIds = wantEn
			? allArtistIds.filter(
					(id) => !everyNoiseCache.has(id) && !pendingEveryNoiseFetches.has(id)
				)
			: []

		const unionIds = [...new Set([...missingSpIds, ...missingEnIds])]

		const isrcsToQuery = new Set<string>()
		const trackIdsByUri = new Map<string, string>()
		if (warmedUris !== tursoQueueWarmedUris) return
		if (wantDz) {
			parsedTracks.forEach((t) => {
				const key = t.isrc ?? t.uri
				if (
					(!t.isrc && !t.trackId) ||
					(t.isrc !== null && Array.isArray(cachedDzMap?.get(t.isrc))) ||
					tursoPrefetchedTrackCache.has(key)
				) {
					return
				}
				if (t.isrc) {
					isrcsToQuery.add(t.isrc)
				} else {
					trackIdsByUri.set(t.uri, t.trackId)
				}
			})
		}

		let queriedArtists: ArtistGenreRead | null = null

		if (
			unionIds.length > 0 ||
			isrcsToQuery.size > 0 ||
			trackIdsByUri.size > 0
		) {
			const syncRes = await syncReadFromTurso({
				artistIds: unionIds,
				includeEveryNoise: missingEnIds.length > 0,

				includeSpotify: missingSpIds.length > 0,
				trackIsrcs: [...isrcsToQuery],
				trackIds: [...trackIdsByUri.values()],
			}).catch(() => null)
			if (warmedUris !== tursoQueueWarmedUris) return
			queriedArtists = syncRes?.artists ?? null

			const idbEn: Array<GenreCacheEntry> = []

			missingEnIds.forEach((id) => {
				const val = queriedArtists?.rows.get(id)
				if (Array.isArray(val?.genres)) {
					everyNoiseCache.set(id, val.genres)
					idbEn.push({ key: id, val: val.genres })
				}
			})

			const recordRow = (
				key: string,
				row?: SharedTrackGenreRow,
				isrc?: string
			) => {
				const lookup = trackLookups.get(key)
				if (
					lookup &&
					(!lookup.answer || prefetch.order > lookup.answer.order)
				) {
					lookup.answer = { order: prefetch.order, row: row ?? null, isrc }
				}
			}

			const byIsrcRes = syncRes?.tracksByIsrc
			for (const isrc of isrcsToQuery) {
				if (byIsrcRes?._queriedKeys?.has(isrc)) {
					recordRow(isrc, byIsrcRes.get(isrc), isrc)
				}
			}
			const byIdRes = syncRes?.tracksById
			for (const uri of trackIdsByUri.keys()) {
				if (byIdRes?._queriedKeys?.has(uri)) recordRow(uri, byIdRes.get(uri))
			}
			await Promise.all([
				finishTrackLookups(prefetch),
				rememberSpotifyArtistGenres(missingSpIds, queriedArtists),
				idbEn.length > 0
					? idb.setMany('everyNoiseArtistTags', idbEn)
					: Promise.resolve(),
			])
		} else {
			await finishTrackLookups(prefetch)
		}

		if (warmedUris !== tursoQueueWarmedUris) return
		for (const track of parsedTracks) {
			const trackReady =
				!wantDz ||
				(track.isrc !== null && Array.isArray(cachedDzMap?.get(track.isrc))) ||
				tursoPrefetchedTrackCache.has(track.isrc ?? track.uri)
			const artistsReady = track.artistIds.every((id) => {
				const acknowledged = queriedArtists?.queriedIds.has(id)
				return (
					(!wantSp ||
						artistGenreCache.has(id) ||
						(acknowledged && queriedArtists?.includeSpotify)) &&
					(!wantEn ||
						everyNoiseCache.has(id) ||
						(acknowledged && queriedArtists?.includeEveryNoise))
				)
			})
			if (!trackReady || !artistsReady) continue
			warmedUris.add(track.uri)
			if (warmedUris.size > 300) {
				const oldest = warmedUris.values().next()
				if (!oldest.done) warmedUris.delete(oldest.value)
			}
		}
	}

	return {
		prefetchQueueTursoCache,
		clearQueueGenrePrefetch: () => {
			tursoQueueWarmedUris = new Set()
			trackLookups.clear()
			pendingTrackMetadata.clear()
		},
	}
}
