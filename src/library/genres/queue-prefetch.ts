import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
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
	const tursoQueueWarmedUris = new Set<ClientData>()

	async function prefetchQueueTursoCache(
		upcomingTracks,
		{
			shouldPrefetchDisplayGenres = false,
			shouldPrefetchBlacklist = false,
		} = {}
	) {
		const headTrack = upcomingTracks?.[0]
		if (
			!headTrack?.uri ||
			!headTrack.uri.startsWith('spotify:track:') ||
			Spicetify.URI.isLocal(headTrack.uri)
		)
			return
		if (tursoQueueWarmedUris.has(headTrack.uri)) return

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
					!tursoQueueWarmedUris.has(t.uri)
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
				isrc: t.metadata?.isrc || t.external_ids?.isrc || null,
			}
		})

		const allArtistIds = Array.from(artistIdSet)

		const urisMissingIsrc = wantDz
			? parsedTracks.filter((t) => !t.isrc).map((t) => t.uri)
			: []

		const metaMap = urisMissingIsrc.length
			? await fetchCoreMetadataBatch(urisMissingIsrc).catch(() => new Map())
			: new Map()
		parsedTracks.forEach((t) => {
			if (!t.isrc) t.isrc = metaMap.get(t.uri)?.isrc || null
		})

		const isrcsForDz = wantDz
			? [
					...new Set<ClientData>(
						parsedTracks.map((t) => t.isrc).filter(Boolean)
					),
				]
			: []
		const cachedDzMap =
			isrcsForDz.length > 0
				? await idb.getMany('deezerGenres', isrcsForDz).catch(() => new Map())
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

		const isrcsToQuery = []
		const trackIdsToQuery = []
		const trackByIsrc = new Map()
		const trackByUri = new Map()
		if (wantDz) {
			parsedTracks.forEach((t) => {
				const needDz = Boolean(
					wantDz && t.isrc && !Array.isArray(cachedDzMap.get(t.isrc))
				)
				if (!needDz) return
				if (t.isrc) {
					if (!tursoPrefetchedTrackCache.has(t.isrc)) {
						isrcsToQuery.push(t.isrc)
						trackByIsrc.set(t.isrc, t)
					}
				} else if (!tursoPrefetchedTrackCache.has(t.uri)) {
					trackIdsToQuery.push(t.trackId)
					trackByUri.set(t.uri, t)
				}
			})
		}

		let artistQueryOk = true
		let trackQueryOk = true

		if (
			unionIds.length > 0 ||
			isrcsToQuery.length > 0 ||
			trackIdsToQuery.length > 0
		) {
			const syncRes = await syncReadFromTurso({
				artistIds: unionIds,
				includeEveryNoise: missingEnIds.length > 0,

				includeSpotify: missingSpIds.length > 0,
				trackIsrcs: isrcsToQuery,
				trackIds: trackIdsToQuery,
			}).catch(() => null)

			const idbEn = []

			const idbDz = []

			if (unionIds.length > 0) {
				const tursoMap = syncRes?.artists
				if (!tursoMap?.queriedIds.size) {
					artistQueryOk = false
				} else {
					missingEnIds.forEach((id) => {
						const val = tursoMap.rows.get(id)
						if (val && Array.isArray(val.genres)) {
							everyNoiseCache.set(id, val.genres)
							idbEn.push({ key: id, val: val.genres })
						}
					})
				}
			}

			const recordRow = (key, row, trackMeta) => {
				rememberPrefetchedTrack(key, row || null)
				if (!row) return
				if (
					wantDz &&
					trackMeta?.isrc &&
					Array.isArray(row.deezer_genres) &&
					row.deezer_genres.length > 0 &&
					!Array.isArray(cachedDzMap.get(trackMeta.isrc))
				) {
					idbDz.push({ key: trackMeta.isrc, val: row.deezer_genres })
				}
			}

			if (isrcsToQuery.length > 0) {
				const byIsrcRes = syncRes?.tracksByIsrc
				if (!byIsrcRes?._queriedKeys?.size) trackQueryOk = false
				else
					isrcsToQuery.forEach((isrc) => {
						if (byIsrcRes._queriedKeys.has(isrc))
							recordRow(
								isrc,
								byIsrcRes.get(isrc) || null,
								trackByIsrc.get(isrc)
							)
					})
			}
			if (trackIdsToQuery.length > 0) {
				const byIdRes = syncRes?.tracksById
				if (!byIdRes?._queriedKeys?.size) trackQueryOk = false
				else
					trackByUri.forEach((t, uri) => {
						if (byIdRes._queriedKeys.has(uri))
							recordRow(uri, byIdRes.get(uri) || null, t)
					})
			}

			await Promise.all([
				rememberSpotifyArtistGenres(missingSpIds, syncRes?.artists),
				idbEn.length > 0 && idb.setMany
					? idb.setMany('everyNoiseArtistTags', idbEn)
					: Promise.resolve(),
				idbDz.length > 0 && idb.setMany
					? idb.setMany('deezerGenres', idbDz)
					: Promise.resolve(),
			])
		}

		if (artistQueryOk && trackQueryOk) {
			batchTracks.forEach((t) => {
				tursoQueueWarmedUris.add(t.uri)
				if (tursoQueueWarmedUris.size > 300) {
					tursoQueueWarmedUris.delete(
						tursoQueueWarmedUris.values().next().value
					)
				}
			})
		}
	}

	return {
		prefetchQueueTursoCache,
		clearQueueGenrePrefetch: () => tursoQueueWarmedUris.clear(),
	}
}
