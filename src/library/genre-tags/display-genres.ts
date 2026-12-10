import { firstNonempty } from '../track-format.ts'
import {
	readTrackSpotifyArtistGenres,
	restoreSpotifyArtistGenres,
} from '../artist-genres.ts'
import type { ArtistGenreRead } from '../artist-genres.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import type { GenreTagsSettings } from './settings.ts'
import type { GenreMap, GenreTrack, SharedTrackGenreRow } from './types.ts'

export function createDisplayGenres(
	settings: GenreTagsSettings,
	{ data, uri }: Pick<GenreTagsDependencies, 'data' | 'uri'>
) {
	const {
		idb,
		spotifyArtists,
		everyNoiseArtists,
		pendingSpotifyArtists,
		pendingEveryNoiseArtists,
		prefetchedTracks,
	} = data
	const trackCache = new Map<string, GenreMap>()
	const pendingTracks = new Map<string, Promise<GenreMap>>()

	function addGenres(
		genres: GenreMap,
		names: ReadonlyArray<string>,
		source: string
	) {
		let added = false
		for (const name of names) {
			const normalized = data.normalizeGenre(name)
			const entry = genres.get(normalized)
			if (entry) {
				entry.sources.add(source)
			} else {
				genres.set(normalized, { name: normalized, sources: new Set([source]) })
				added = true
			}
		}
		return added
	}

	async function collectTrackGenres(
		track: GenreTrack,
		options: GenreTagsSettings
	) {
		const {
			genreSourcesNpSpotify: spotify,
			genreSourcesNpSpotifyTrack: native,
			genreSourcesNpEveryNoise: everyNoise,
			genreSourcesNpDeezer: deezer,
		} = options
		const trackId = track.uri.split(':')[2]
		const genres: GenreMap = new Map()
		const catalog = await data.getGenreMapping()
		const tasks: Array<Promise<unknown>> = []

		if (native) {
			tasks.push(
				data
					.getNativeTrackGenres(track.uri)
					.then((tags) => {
						for (const tag of tags) {
							const name = tag.name.toLowerCase()
							if (
								/^\d+$/.test(name) ||
								data.isCountryOnly(name) ||
								data.isSpotifyTrackExcludedConcept(name) ||
								!data.isWhitelistedGenre(name, catalog) ||
								!(tag.score >= data.minSpotifyTrackScore)
							) {
								continue
							}
							addGenres(
								genres,
								[tag.name],
								`Spotify Track (${Math.round(tag.score * 100)}%)`
							)
						}
					})
					.catch((error) =>
						console.warn('Native track genre fetch failed', error)
					)
			)
		}

		const metadata = track.metadata
		const artists = (
			track.artists?.length
				? track.artists
				: metadata?.artist_uri
					? [{ uri: metadata.artist_uri, name: metadata.artist_name }]
					: []
		).flatMap((artist) => {
			const id = firstNonempty(artist.id, artist.uri?.split(':')[2])
			return id ? [{ id, name: firstNonempty(artist.name) ?? 'Artist' }] : []
		})
		const artistIds = [...new Set(artists.map((artist) => artist.id))]
		const addSpotifyArtist = ({ id, name }: (typeof artists)[number]) => {
			addGenres(
				genres,
				spotifyArtists.get(id) ?? [],
				`Spotify Artist (${name})`
			)
		}
		const addEveryNoiseArtist = ({ id, name }: (typeof artists)[number]) => {
			const tags = everyNoiseArtists.get(id)
			if (!Array.isArray(tags)) return
			addGenres(
				genres,
				tags.filter(
					(tag) =>
						!data.isCountryOnly(tag) && data.isWhitelistedGenre(tag, catalog)
				),
				`EveryNoise Artist (${name})`
			)
		}

		const [trackMetadata] = await Promise.all([
			(async () => {
				let isrc = firstNonempty(metadata?.isrc, track.external_ids?.isrc)
				if (deezer && !isrc) {
					try {
						isrc =
							firstNonempty(await data.getCoreIsrc(track.uri)) ??
							firstNonempty((await data.getTrack(trackId))?.external_ids?.isrc)
					} catch {
						// A track without an ISRC can still use its Spotify and artist tags.
					}
				}
				const cachedDeezer =
					deezer && isrc ? await idb.get('deezerGenres', isrc) : null
				return {
					isrc,
					cachedDeezer: Array.isArray(cachedDeezer) ? cachedDeezer : null,
				}
			})(),
			spotify && artistIds.length > 0
				? (async () => {
						const missing = artistIds.filter((id) => !spotifyArtists.has(id))
						if (missing.length > 0) {
							restoreSpotifyArtistGenres(
								spotifyArtists,
								await idb.getMany(
									'artistGenres',
									missing,
									data.spotifyArtistExpiry
								)
							)
						}
						await Promise.allSettled(
							artistIds
								.filter((id) => !spotifyArtists.has(id))
								.map((id) => pendingSpotifyArtists.get(id))
								.filter((task) => task !== undefined)
						)
					})()
				: undefined,
			everyNoise && artistIds.length > 0
				? (async () => {
						const missing = artistIds.filter((id) => !everyNoiseArtists.has(id))
						if (missing.length > 0) {
							const cached = await idb.getMany(
								'everyNoiseArtistTags',
								missing,
								data.everyNoiseExpiry
							)
							for (const [id, tags] of cached) {
								if (Array.isArray(tags)) everyNoiseArtists.set(id, tags)
							}
						}
						await Promise.allSettled(
							artistIds
								.filter((id) => !everyNoiseArtists.has(id))
								.map((id) => pendingEveryNoiseArtists.get(id))
								.filter((task) => task !== undefined)
						)
					})()
				: undefined,
		])

		if (spotify) artists.forEach(addSpotifyArtist)
		if (everyNoise) artists.forEach(addEveryNoiseArtist)

		const { isrc, cachedDeezer } = trackMetadata
		const missingSpotify = spotify
			? artistIds.filter((id) => !spotifyArtists.has(id))
			: []
		const missingEveryNoise = everyNoise
			? artistIds.filter((id) => !everyNoiseArtists.has(id))
			: []
		const sharedArtistIds = [
			...new Set([...missingSpotify, ...missingEveryNoise]),
		]
		const needSpotifyTrackFallback =
			data.sharedMetadataEnabled &&
			spotify &&
			(missingSpotify.length > 0 || artists.length === 0)
		const trackKey = isrc ?? track.uri
		const uriRow = prefetchedTracks.get(track.uri)
		const withUriFields = (
			preferred?: SharedTrackGenreRow | null
		): SharedTrackGenreRow | null => {
			if (!preferred && !uriRow) return null
			const spotifyTags = readTrackSpotifyArtistGenres(
				preferred?.spotify_artist_genres
			)
			return {
				spotify_artist_genres: spotifyTags?.length
					? spotifyTags
					: uriRow?.spotify_artist_genres,
				deezer_genres:
					Array.isArray(preferred?.deezer_genres) &&
					preferred.deezer_genres.length > 0
						? preferred.deezer_genres
						: uriRow?.deezer_genres,
			}
		}
		const cachedTrack = withUriFields(prefetchedTracks.get(trackKey))
		const needFreshTrack =
			!prefetchedTracks.has(trackKey) &&
			((needSpotifyTrackFallback &&
				!readTrackSpotifyArtistGenres(cachedTrack?.spotify_artist_genres)
					?.length) ||
				(deezer &&
					isrc &&
					!cachedDeezer &&
					!cachedTrack?.deezer_genres?.length))
		const artistOptions = {
			includeEveryNoise: missingEveryNoise.length > 0,
			includeSpotify: missingSpotify.length > 0,
		}
		const readTrackRow = (
			rows: Awaited<ReturnType<typeof data.getSharedTrackGenres>> | undefined
		) => {
			const row = rows?.get(trackKey) ?? null
			if (rows?._queriedKeys?.has(trackKey)) {
				data.rememberPrefetchedTrack(trackKey, row)
			}
			return withUriFields(row)
		}

		let sharedArtists: Promise<ArtistGenreRead | null> = Promise.resolve(null)
		let sharedTrack = Promise.resolve(cachedTrack)
		if (sharedArtistIds.length > 0 && needFreshTrack) {
			const sync = data
				.getSharedGenres({
					artistIds: sharedArtistIds,
					...artistOptions,
					trackIsrcs: isrc ? [isrc] : [],
					trackIds: isrc ? [] : [trackId],
				})
				.catch(() => null)
			sharedArtists = sync.then((result) => result?.artists ?? null)
			sharedTrack = sync.then((result) =>
				readTrackRow(isrc ? result?.tracksByIsrc : result?.tracksById)
			)
		} else {
			if (sharedArtistIds.length > 0) {
				sharedArtists = data
					.getSharedArtistGenres(sharedArtistIds, artistOptions)
					.catch(() => null)
			}
			if (needFreshTrack) {
				sharedTrack = data
					.getSharedTrackGenres(
						isrc ? [isrc] : [trackId],
						isrc ? 'isrcs' : 'ids'
					)
					.then(readTrackRow)
					.catch(() => cachedTrack)
			}
		}

		let spotifyReady = Promise.resolve()
		if (missingSpotify.length > 0) {
			const task = sharedArtists.then(async (result) => {
				await data.rememberSpotifyArtistGenres(missingSpotify, result)
				artists
					.filter((artist) => missingSpotify.includes(artist.id))
					.forEach(addSpotifyArtist)
			})
			missingSpotify.forEach((id) => pendingSpotifyArtists.set(id, task))
			spotifyReady = task.finally(() => {
				for (const id of missingSpotify) {
					if (pendingSpotifyArtists.get(id) === task) {
						pendingSpotifyArtists.delete(id)
					}
				}
			})
			tasks.push(spotifyReady)
		}
		if (needSpotifyTrackFallback) {
			tasks.push(
				Promise.all([spotifyReady, sharedTrack]).then(([, row]) => {
					if (
						artists.length === 0 ||
						missingSpotify.some((id) => !spotifyArtists.has(id))
					) {
						addGenres(
							genres,
							readTrackSpotifyArtistGenres(row?.spotify_artist_genres) ?? [],
							'Spotify Artist'
						)
					}
				})
			)
		}
		if (missingEveryNoise.length > 0) {
			const task = sharedArtists.then(async (result) => {
				const missing = artists.filter((artist) =>
					missingEveryNoise.includes(artist.id)
				)
				const rows = []
				const gatewayArtists = []
				for (const artist of missing) {
					const tags = result?.rows.get(artist.id)?.genres
					if (Array.isArray(tags)) {
						everyNoiseArtists.set(artist.id, tags)
						rows.push({ key: artist.id, val: tags })
						addEveryNoiseArtist(artist)
					} else if (!everyNoiseArtists.has(artist.id)) {
						gatewayArtists.push(artist)
					}
				}
				if (rows.length > 0) await idb.setMany('everyNoiseArtistTags', rows)
				if (gatewayArtists.length === 0) return
				try {
					const ids = [
						...new Set(gatewayArtists.map((artist) => artist.id)),
					].toSorted()
					const gatewayRows = await data.getEveryNoiseGenres(ids)
					await idb.setMany(
						'everyNoiseArtistTags',
						gatewayArtists.map((artist) => {
							const tags = gatewayRows.get(artist.id) ?? []
							everyNoiseArtists.set(artist.id, tags)
							addEveryNoiseArtist(artist)
							return { key: artist.id, val: tags }
						})
					)
				} catch {
					// Preserve results from other providers if the gateway fails.
				}
			})
			missingEveryNoise.forEach((id) => pendingEveryNoiseArtists.set(id, task))
			tasks.push(
				task.finally(() => {
					for (const id of missingEveryNoise) {
						if (pendingEveryNoiseArtists.get(id) === task) {
							pendingEveryNoiseArtists.delete(id)
						}
					}
				})
			)
		}

		if (deezer && isrc) {
			tasks.push(
				(async () => {
					if (cachedDeezer) {
						addGenres(genres, cachedDeezer, 'Deezer Album')
						return
					}
					const cachedTags = (await sharedTrack)?.deezer_genres
					if (Array.isArray(cachedTags) && cachedTags.length > 0) {
						void idb.set('deezerGenres', isrc, cachedTags)
						addGenres(genres, cachedTags, 'Deezer Album')
						return
					}
					try {
						const tags = await data.getDeezerGenres(isrc)
						const names = Array.isArray(tags) ? tags : []
						void idb.set('deezerGenres', isrc, names)
						if (names.length > 0) {
							prefetchedTracks.delete(isrc)
							prefetchedTracks.delete(track.uri)
							addGenres(genres, names, 'Deezer Album')
						}
					} catch {
						// Other genres are still usable when Deezer is unavailable.
					}
				})()
			)
		}

		await Promise.all(tasks)
		return genres
	}

	function fetchDisplayGenres(
		track: GenreTrack | null | undefined
	): Promise<GenreMap> {
		if (!track?.uri || uri.isLocal(track.uri)) return Promise.resolve(new Map())
		const trackUri = track.uri
		const cached = trackCache.get(trackUri)
		if (cached) return Promise.resolve(cached)
		const pending = pendingTracks.get(trackUri)
		if (pending) return pending
		const load = collectTrackGenres(track, { ...settings })
			.then((genres) => {
				if (pendingTracks.get(trackUri) === load) {
					trackCache.set(trackUri, genres)
				}
				return genres
			})
			.finally(() => {
				if (pendingTracks.get(trackUri) === load) pendingTracks.delete(trackUri)
			})
		pendingTracks.set(trackUri, load)
		return load
	}

	async function readTrackGenresForBlacklist(trackUri: string) {
		await pendingTracks.get(trackUri)?.catch(() => undefined)
		return trackCache.get(trackUri)
	}

	async function fetchArtistGenres(
		artistId: string,
		artistName: string,
		onPartial: (genres: GenreMap) => void
	) {
		const {
			genreSourcesApSpotify: spotify,
			genreSourcesApEveryNoise: everyNoise,
		} = settings
		const catalog = await data.getGenreMapping()
		const genres: GenreMap = new Map()
		let fetchFailed = false
		const addSpotify = (tags: Array<string>) => {
			if (addGenres(genres, tags, `Spotify Artist (${artistName})`)) {
				onPartial(genres)
			}
		}
		const addEveryNoise = (tags: Array<string>) => {
			const valid = tags.filter(
				(tag) =>
					!data.isCountryOnly(tag) &&
					data.isWhitelistedGenre(tag, catalog) &&
					!data.isMood(data.normalizeGenre(tag))
			)
			if (addGenres(genres, valid, `EveryNoise Artist (${artistName})`)) {
				onPartial(genres)
			}
		}

		await Promise.all([
			spotify
				? (async () => {
						if (!spotifyArtists.has(artistId)) {
							await pendingSpotifyArtists.get(artistId)?.catch(() => undefined)
							if (!spotifyArtists.has(artistId)) {
								const cached = await idb.get(
									'artistGenres',
									artistId,
									data.spotifyArtistExpiry
								)
								restoreSpotifyArtistGenres(
									spotifyArtists,
									new Map([[artistId, cached]])
								)
							}
						}
						addSpotify(spotifyArtists.get(artistId) ?? [])
					})()
				: undefined,
			everyNoise
				? (async () => {
						if (!everyNoiseArtists.has(artistId)) {
							await pendingEveryNoiseArtists
								.get(artistId)
								?.catch(() => undefined)
							if (!everyNoiseArtists.has(artistId)) {
								const cached = await idb.get(
									'everyNoiseArtistTags',
									artistId,
									data.everyNoiseExpiry
								)
								if (Array.isArray(cached)) {
									everyNoiseArtists.set(artistId, cached)
								}
							}
						}
						const tags = everyNoiseArtists.get(artistId)
						if (Array.isArray(tags)) addEveryNoise(tags)
					})()
				: undefined,
		])

		const needSpotify = spotify && !spotifyArtists.has(artistId)
		const needEveryNoise = everyNoise && !everyNoiseArtists.has(artistId)
		if (!needSpotify && !needEveryNoise) return { genres, fetchFailed }

		const shared = await data
			.getSharedArtistGenres([artistId], {
				includeEveryNoise: needEveryNoise,
				includeSpotify: needSpotify,
			})
			.catch(() => null)
		const row = shared?.rows.get(artistId)
		if (needSpotify) {
			await data.rememberSpotifyArtistGenres([artistId], shared)
			addSpotify(row?.spotifyGenres ?? [])
		}
		if (needEveryNoise) {
			if (Array.isArray(row?.genres)) {
				everyNoiseArtists.set(artistId, row.genres)
				void idb.set('everyNoiseArtistTags', artistId, row.genres)
				addEveryNoise(row.genres)
			} else {
				const task = data
					.getEveryNoiseGenres([artistId])
					.then((rows) => {
						const tags = rows.get(artistId) ?? []
						everyNoiseArtists.set(artistId, tags)
						void idb.set('everyNoiseArtistTags', artistId, tags)
						addEveryNoise(tags)
					})
					.catch(() => {
						fetchFailed = true
					})
				pendingEveryNoiseArtists.set(artistId, task)
				try {
					await task
				} finally {
					if (pendingEveryNoiseArtists.get(artistId) === task) {
						pendingEveryNoiseArtists.delete(artistId)
					}
				}
			}
		}
		return { genres, fetchFailed }
	}

	return {
		fetchDisplayGenres,
		fetchArtistGenres,
		readTrackGenresForBlacklist,
		isTrackCached: (trackUri: string) => trackCache.has(trackUri),
		invalidate() {
			trackCache.clear()
			pendingTracks.clear()
		},
	}
}
