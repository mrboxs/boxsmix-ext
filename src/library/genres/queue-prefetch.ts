import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import type { ArtistGenreRead } from '../artist-genres.ts'
import type { SharedTrackGenreRow } from '../genre-tags/types.ts'
import type { LibraryMetadataCache } from '../metadata/cache.ts'
import type { GenreSources } from '../models.ts'
import type { createGenreProviders } from './providers.ts'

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
		const deezerRows = []
		for (const [key, { answer, pending }] of trackLookups) {
			const cached = tursoPrefetchedTrackCache.has(key)
			// A newer prefetch can still discover this key while reading core metadata.
			if (!cached && answer?.row === null && newestMetadataRead > answer.order)
				continue
			if (pending.size === 0) trackLookups.delete(key)
			if (
				!answer ||
				cached ||
				Array.from(pending).some((order) => order > answer.order)
			)
				continue
			rememberPrefetchedTrack(key, answer.row)
			const genres = answer.row?.deezer_genres
			if (answer.isrc && Array.isArray(genres) && genres.length > 0) {
				deezerRows.push({ key: answer.isrc, val: genres })
			}
		}
		if (deezerRows.length > 0 && idb.setMany) {
			await idb.setMany('deezerGenres', deezerRows)
		}
	}

	async function prefetchQueueTursoCache(
		upcomingTracks,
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
		upcomingTracks,
		{
			shouldPrefetchDisplayGenres = false,
			shouldPrefetchBlacklist = false,
		}: QueuePrefetchOptions,
		prefetch: TrackPrefetch
	) {
		const headTrack = upcomingTracks?.[0]
		if (
			!headTrack?.uri ||
			!headTrack.uri.startsWith('spotify:track:') ||
			Spicetify.URI.isLocal(headTrack.uri)
		)
			return
		const { warmedUris } = prefetch

		const confSources: GenreSources = shouldPrefetchBlacklist
			? getBlacklistSources()
			: {}
		const displaySources = shouldPrefetchDisplayGenres
			? getDisplaySources()
			: {}
		const wantSp = Boolean(
			(shouldPrefetchDisplayGenres && displaySources.spotify_artist) ||
			(shouldPrefetchBlacklist && confSources.spotify_artist)
		)
		const wantEn = Boolean(
			(shouldPrefetchDisplayGenres && displaySources.everynoise_artist) ||
			(shouldPrefetchBlacklist && confSources.everynoise_artist)
		)

		const wantDz = Boolean(
			(shouldPrefetchDisplayGenres && displaySources.deezer) ||
			(shouldPrefetchBlacklist && confSources.deezer)
		)
		if (!wantSp && !wantEn && !wantDz) return

		const batchTracks = upcomingTracks
			.slice(0, 20)
			.filter(
				(t) =>
					t?.uri &&
					t.uri.startsWith('spotify:track:') &&
					!Spicetify.URI.isLocal(t.uri) &&
					!warmedUris.has(t.uri)
			)
		if (batchTracks.length === 0) return

		const extractArtists = (t) => {
			const list =
				Array.isArray(t.artists) && t.artists.length > 0
					? t.artists
					: t.metadata?.artist_uri || t.metadata?.artist_name
						? [
								{
									id: t.metadata.artist_uri
										? t.metadata.artist_uri.split(':')[2]
										: null,
									uri: t.metadata.artist_uri || null,
									name: t.metadata.artist_name || '',
								},
							]
						: []
			return list
				.map((a) => ({
					id: a.id || (a.uri ? a.uri.split(':')[2] : null),
					name: a.name || '',
				}))
				.filter((a) => a.id || a.name)
		}

		const artistIdSet = new Set<ClientData>()
		const primaryArtistByName = new Map()
		const parsedTracks = batchTracks.map((t) => {
			const artists = extractArtists(t)
			artists.forEach((a) => {
				if (a.id) artistIdSet.add(a.id)
			})
			const primaryName = artists[0]?.name || t.metadata?.artist_name || ''
			const primaryId = artists[0]?.id || null
			if (primaryName && primaryId && !primaryArtistByName.has(primaryName)) {
				primaryArtistByName.set(primaryName, primaryId)
			}
			return {
				uri: t.uri,
				trackId: t.uri.split(':')[2],
				name: t.name || t.metadata?.title || '',
				artistName: primaryName,
				primaryArtistId: primaryId,
				artistIds: artists.flatMap((artist) => (artist.id ? [artist.id] : [])),
				isrc: t.metadata?.isrc || t.external_ids?.isrc || null,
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
		const metaMap = urisMissingIsrc.length
			? await fetchCoreMetadataBatch(urisMissingIsrc).catch(() => new Map())
			: new Map()
		if (warmedUris !== tursoQueueWarmedUris) return

		const isrcsForDz = new Set<string>()
		if (wantDz) {
			for (const track of parsedTracks) {
				if (!track.isrc) track.isrc = metaMap.get(track.uri)?.isrc || null
				if (track.isrc) isrcsForDz.add(track.isrc)
				if (track.isrc || track.trackId) {
					reserveTrackLookup(prefetch, track.isrc || track.uri)
				}
			}
		}
		pendingTrackMetadata.delete(prefetch.order)
		const cachedDzMap =
			isrcsForDz.size > 0
				? await idb
						.getMany('deezerGenres', [...isrcsForDz])
						.catch(() => new Map())
				: new Map()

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
				const key = t.isrc || t.uri
				if (
					(!t.isrc && !t.trackId) ||
					Array.isArray(cachedDzMap.get(t.isrc)) ||
					tursoPrefetchedTrackCache.has(key)
				)
					return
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

			const idbEn = []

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
				if (byIsrcRes?._queriedKeys?.has(isrc))
					recordRow(isrc, byIsrcRes.get(isrc), isrc)
			}
			const byIdRes = syncRes?.tracksById
			for (const uri of trackIdsByUri.keys()) {
				if (byIdRes?._queriedKeys?.has(uri)) recordRow(uri, byIdRes.get(uri))
			}
			await Promise.all([
				finishTrackLookups(prefetch),
				rememberSpotifyArtistGenres(missingSpIds, queriedArtists),
				idbEn.length > 0 && idb.setMany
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
				Array.isArray(cachedDzMap.get(track.isrc)) ||
				tursoPrefetchedTrackCache.has(track.isrc || track.uri)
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
				warmedUris.delete(warmedUris.values().next().value)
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
