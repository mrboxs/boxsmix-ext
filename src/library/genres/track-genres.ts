import { isArray } from 'effect/Array'
import type { BoxsmixHost } from '../../spotify/host.ts'
import { isRecord } from '../../spotify/storage.ts'
import {
	readTrackSpotifyArtistGenres,
	restoreSpotifyArtistGenres,
	trackSpotifyArtistGenres,
} from '../artist-genres.ts'
import type { ArtistGenreRead } from '../artist-genres.ts'
import { boxsmixApi } from '../backend.ts'
import type { GenreTag } from '../dynamic-playlists/types.ts'
import { wait } from '../effects.ts'
import type { ColumnDate } from '../extra-columns/dependencies.ts'
import type { GenreTrack } from '../genre-tags/types.ts'
import type { LibraryMetadataCache } from '../metadata/cache.ts'
import type { TrackCacheData } from '../metadata/track-utils.ts'
import type { GenreSources } from '../models.ts'
import { firstNonempty } from '../track-format.ts'
import type { createGenreCatalog } from './catalog.ts'
import { SPOTIFY_TRACK_GENRE_MIN_SCORE } from './native-track.ts'
import type { createNativeTrackGenres } from './native-track.ts'
import {
	CACHE_EXPIRE_EVERYNOISE,
	CACHE_EXPIRE_GENRES,
	DEEZER_GATEWAY_URL,
} from './providers.ts'
import type { createGenreProviders, TrackGenreCacheRow } from './providers.ts'

type GenreTrackInput = Pick<GenreTrack, 'uri' | 'artists' | 'external_ids'> & {
	artistUris?: ReadonlyArray<string | null | undefined> | null
	releaseDate?: ColumnDate
	track?: unknown
}
type GenreMetadata = {
	artists?: ReadonlyArray<unknown> | null
	album?: Pick<NonNullable<TrackCacheData['album']>, 'release_date'> | null
	external_ids?: TrackCacheData['external_ids']
	error?: unknown
}
type ExternalGenreTrack = {
	uri: string
	isrc: string | null
	originalTrack: GenreTrackInput
}
type ScoredGenre = GenreTag & { score?: number }
type GenreFetchResult = {
	trackGenreMap: Map<string, Array<ScoredGenre>>
	rawTrackGenres: Map<string, TrackGenreCacheRow>
	deezerIncomplete: boolean
}

type TrackGenreDependencies = {
	Spicetify: Pick<BoxsmixHost, 'URI'>
	idb: LibraryMetadataCache
	providers: ReturnType<typeof createGenreProviders>
	catalog: Pick<
		ReturnType<typeof createGenreCatalog>,
		| 'getGenreMapping'
		| 'isCountryOnly'
		| 'isWhitelistedGenre'
		| 'mapAndNormalizeGenres'
		| 'resolveMappedGenreScore'
	>
	fetchNativeSpotifyTrackGenresBatch: ReturnType<
		typeof createNativeTrackGenres
	>['fetchNativeSpotifyTrackGenresBatch']
	fetchCoreMetadataBatch: (
		uris: ReadonlyArray<string>
	) => Promise<ReadonlyMap<string, { isrc?: string | null }>>
	fetchInternalTrackMetadata: (
		trackId: string
	) => Promise<GenreMetadata | null | undefined>
	getGenreFilterSources: () => GenreSources
	setProgress: (message: string) => void
}

export function createTrackGenres({
	Spicetify,
	idb,
	providers,
	catalog,
	fetchNativeSpotifyTrackGenresBatch,
	fetchCoreMetadataBatch,
	fetchInternalTrackMetadata,
	getGenreFilterSources,
	setProgress,
}: TrackGenreDependencies) {
	const {
		artistGenreCache,
		everyNoiseCache,
		pendingEveryNoiseFetches,
		pendingSpotifyArtistFetches,
		sessionGenreCache,
		fetchEveryNoiseArtistGenres,
		fetchSpotifyArtistGenresFromCache,
		getArtistGenresFromTurso,
		getDeezerGenres,
		getGenresFromTurso,
	} = providers
	const {
		getGenreMapping,
		isCountryOnly,
		isWhitelistedGenre,
		mapAndNormalizeGenres,
		resolveMappedGenreScore,
	} = catalog

	async function fetchAllTrackGenres(
		tracks: ReadonlyArray<GenreTrackInput> | null | undefined,
		updateProgressCallback: ((message: string) => void) | null = null,
		onGenresReadyCallback: ((result: GenreFetchResult) => void) | null = null,
		requestedSources: GenreSources | null = null
	): Promise<GenreFetchResult> {
		if (!tracks || tracks.length === 0) {
			return {
				trackGenreMap: new Map(),
				rawTrackGenres: new Map(),
				deezerIncomplete: false,
			}
		}

		let deezerIncomplete = false
		const reqSources = { ...(requestedSources ?? getGenreFilterSources()) }
		const needsExternal = Boolean(reqSources.deezer)
		const needsTurso =
			needsExternal || Boolean(boxsmixApi && reqSources.spotify_artist)

		const updateProgress = updateProgressCallback ?? setProgress

		if (sessionGenreCache.size > 30000) {
			sessionGenreCache.clear()
		}

		const cleanArtistId = (val: unknown) => {
			if (typeof val !== 'string' || !val || Spicetify.URI.isLocal(val)) {
				return null
			}
			return val.includes(':') ? val.split(':').pop() : val
		}

		const getTrackArtistIds = (t: GenreTrackInput) => {
			const ids: Array<string> = []
			if (isArray(t.artistUris)) {
				t.artistUris.forEach((uri) => {
					const id = cleanArtistId(uri)
					if (id) ids.push(id)
				})
			}
			if (ids.length === 0 && isArray<typeof t.artists>(t.artists)) {
				t.artists.forEach((a) => {
					const id = cleanArtistId(firstNonempty(a.id) ?? a.uri)
					if (id) ids.push(id)
				})
			}
			const nested = t.track as TrackCacheData | null | undefined
			if (ids.length === 0 && isArray(nested?.artists)) {
				nested.artists.forEach((a) => {
					const id = cleanArtistId(firstNonempty(a.id) ?? a.uri)
					if (id) ids.push(id)
				})
			}
			return ids
		}

		const trackInfoList = tracks.map((t) => {
			const isLocal = Spicetify.URI.isLocal(t.uri)
			const artistIds = isLocal ? [] : getTrackArtistIds(t)
			return { isLocal, artistIds }
		})

		const flattenAudioFeatures = (data: TrackGenreCacheRow) => {
			if (data.audio_features) {
				Object.assign(data, data.audio_features)
			}
			return data
		}

		const genreMap = await getGenreMapping()

		const branchWeights = {
			en: reqSources.everynoise_artist ? 25 : 0,
			spArtist: reqSources.spotify_artist ? 15 : 0,

			native: reqSources.spotify_track ? 35 : 0,
			ext: needsTurso ? 40 : 0,
		}
		const totalBranchWeight =
			branchWeights.en +
				branchWeights.spArtist +
				branchWeights.native +
				branchWeights.ext || 1
		const branchProgress = { en: 0, spArtist: 0, native: 0, ext: 0 }
		type Branch = keyof typeof branchWeights
		const activeBranches = (
			['en', 'spArtist', 'native', 'ext'] as const
		).filter((k) => branchWeights[k] > 0)
		let lastReportedText = ''
		const soloProgress: {
			startedAt: number | null
			timer?: ReturnType<typeof setTimeout>
		} = { startedAt: null }
		let isCheckingTurso = needsTurso
		const tursoSafetyTimer = needsTurso
			? setTimeout(() => {
					isCheckingTurso = false
				}, 10000)
			: null

		const getSlowSourceLabel = (branchKey: Branch) => {
			if (branchKey === 'en') return 'EveryNoise'
			if (branchKey === 'spArtist') return 'Spotify Artist'

			if (branchKey === 'native') return 'Spotify Track'
			return needsExternal ? 'Deezer' : 'External'
		}

		const calcOverall = () =>
			(branchProgress.en * branchWeights.en +
				branchProgress.spArtist * branchWeights.spArtist +
				branchProgress.native * branchWeights.native +
				branchProgress.ext * branchWeights.ext) /
			totalBranchWeight

		const notifyProgress = (branch: Branch, pct: number) => {
			branchProgress[branch] = Math.max(0, Math.min(100, pct))
			if (isCheckingTurso) return

			const rounded = Math.floor(calcOverall())
			if (rounded > 0 && rounded < 100) {
				const unfinished = activeBranches.filter((k) => branchProgress[k] < 100)
				let prefix = ''

				if (unfinished.length === 1 && activeBranches.length > 1) {
					if (!soloProgress.startedAt) {
						soloProgress.startedAt = Date.now()
						soloProgress.timer = setTimeout(() => {
							const currentUnfinished = activeBranches.filter(
								(k) => branchProgress[k] < 100
							)
							if (currentUnfinished.length === 1) {
								const updatedOverall = Math.floor(calcOverall())
								if (updatedOverall > 0 && updatedOverall < 100) {
									const delayedText = `${getSlowSourceLabel(currentUnfinished[0])} ${updatedOverall}%`
									lastReportedText = delayedText
									updateProgress(delayedText)
								}
							}
						}, 15000)
					} else if (Date.now() - soloProgress.startedAt >= 15000) {
						prefix = `${getSlowSourceLabel(unfinished[0])} `
					}
				} else if (unfinished.length > 1) {
					soloProgress.startedAt = null
					clearTimeout(soloProgress.timer)
					soloProgress.timer = undefined
				}

				const textToReport = `${prefix}${rounded}%`
				if (textToReport !== lastReportedText) {
					lastReportedText = textToReport
					updateProgress(textToReport)
				}
			}
		}

		updateProgress('Checking...')

		const runArtistBranches = async () => {
			if (!reqSources.everynoise_artist && !reqSources.spotify_artist) {
				notifyProgress('en', 100)
				notifyProgress('spArtist', 100)
				return
			}

			try {
				const allPlaylistArtistIds = [
					...new Set(trackInfoList.flatMap((info) => info.artistIds)),
				]

				let preFetchedArtistTurso: ArtistGenreRead | null = null
				if (
					reqSources.everynoise_artist &&
					reqSources.spotify_artist &&
					allPlaylistArtistIds.length > 0
				) {
					await Promise.all([
						(async () => {
							const missingMem = allPlaylistArtistIds.filter(
								(id) => !everyNoiseCache.has(id)
							)
							if (missingMem.length > 0) {
								const cached = await idb.getMany(
									'everyNoiseArtistTags',
									missingMem,
									CACHE_EXPIRE_EVERYNOISE
								)
								cached.forEach((val, key) => {
									if (Array.isArray(val)) everyNoiseCache.set(key, val)
								})
							}
						})(),
						(async () => {
							const missingMem = allPlaylistArtistIds.filter(
								(id) => !artistGenreCache.has(id)
							)
							if (missingMem.length > 0) {
								const cached = await idb.getMany(
									'artistGenres',
									missingMem,
									CACHE_EXPIRE_GENRES
								)
								restoreSpotifyArtistGenres(artistGenreCache, cached)
							}
						})(),
					])
					const missingEnIds = allPlaylistArtistIds.filter(
						(id) =>
							!everyNoiseCache.has(id) && !pendingEveryNoiseFetches.has(id)
					)
					const missingSpIds = allPlaylistArtistIds.filter(
						(id) =>
							!artistGenreCache.has(id) && !pendingSpotifyArtistFetches.has(id)
					)

					if (missingEnIds.length > 0 && missingSpIds.length > 0) {
						preFetchedArtistTurso = await getArtistGenresFromTurso(
							[...new Set([...missingEnIds, ...missingSpIds])],
							{
								includeEveryNoise: true,
								includeSpotify: true,
							}
						)
					}
				}

				await Promise.all([
					reqSources.everynoise_artist
						? fetchEveryNoiseArtistGenres(
								allPlaylistArtistIds,
								(p) => notifyProgress('en', p),
								preFetchedArtistTurso
							)
								.catch(() => undefined)
								.finally(() => notifyProgress('en', 100))
						: (notifyProgress('en', 100), Promise.resolve()),
					reqSources.spotify_artist
						? fetchSpotifyArtistGenresFromCache(
								allPlaylistArtistIds,
								preFetchedArtistTurso
							)
								.catch(() => undefined)
								.finally(() => notifyProgress('spArtist', 100))
						: (notifyProgress('spArtist', 100), Promise.resolve()),
				])
			} catch {
				notifyProgress('en', 100)
				notifyProgress('spArtist', 100)
			}
		}

		const runNativeTrackBranch = async () => {
			if (!reqSources.spotify_track) {
				notifyProgress('native', 100)
				return null
			}

			try {
				const genres = new Map<string, ReadonlyArray<string>>()
				const scores = new Map<string, Record<string, number>>()
				const urisToFetch: Array<string> = []

				tracks.forEach((t) => {
					if (
						Spicetify.URI.isLocal(t.uri) ||
						!t.uri.startsWith('spotify:track:')
					) {
						return
					}
					const cachedSession = sessionGenreCache.get(t.uri)
					if (
						cachedSession &&
						Array.isArray(cachedSession.spotify_track_genres) &&
						cachedSession._spotify_track_genre_scores
					) {
						genres.set(t.uri, cachedSession.spotify_track_genres)
						scores.set(t.uri, cachedSession._spotify_track_genre_scores)
					} else {
						urisToFetch.push(t.uri)
					}
				})

				const uniqueUris = [...new Set(urisToFetch)]
				if (uniqueUris.length === 0) {
					notifyProgress('native', 100)
					return { genres, scores }
				}

				const BATCH_SIZE = 1000
				let processed = 0

				for (let i = 0; i < uniqueUris.length; i += BATCH_SIZE) {
					const batch = uniqueUris.slice(i, i + BATCH_SIZE)
					const nativeGenresMap =
						await fetchNativeSpotifyTrackGenresBatch(batch)

					batch.forEach((uri) => {
						const nativeGenres = nativeGenresMap.get(uri)
						if (!nativeGenres) return
						const validNative = nativeGenres.filter((g) => {
							const name = g.name.toLowerCase()
							return (
								!/^\d+$/.test(name) &&
								!isCountryOnly(name) &&
								isWhitelistedGenre(name, genreMap)
							)
						})

						const finalNative: Array<string> = []
						const trackScores: Record<string, number> = {}
						validNative.forEach((g) => {
							if (g.score >= SPOTIFY_TRACK_GENRE_MIN_SCORE) {
								finalNative.push(g.name)
								trackScores[g.name] = g.score
							}
						})

						genres.set(uri, finalNative)
						scores.set(uri, trackScores)
					})

					processed += batch.length
					notifyProgress(
						'native',
						Math.round((processed / uniqueUris.length) * 100)
					)
					await wait(0)
				}

				notifyProgress('native', 100)
				return { genres, scores }
			} catch {
				notifyProgress('native', 100)
				return null
			}
		}

		const runExternalPipelineBranch = async () => {
			if (!needsTurso) {
				notifyProgress('ext', 100)
				return null
			}

			try {
				const trackUris = tracks.map((t) => t.uri)
				const finalGenresMap = new Map<string, TrackGenreCacheRow>()
				const urisNotInSession: Array<string> = []
				const missingUris = new Set<string>()
				const todayInDays = Math.floor(Date.now() / 86400000)

				const isStaleByAge = (cached: TrackGenreCacheRow) => {
					const daysSinceLastUpdate = cached.updated_at
						? todayInDays - Number(cached.updated_at)
						: 9999
					if (!cached.release_date) return false
					const daysSinceRelease = todayInDays - Number(cached.release_date)
					const refetchCooldown = daysSinceRelease <= 5 ? 2 : 5
					if (daysSinceLastUpdate < refetchCooldown) return false
					if (daysSinceRelease < 30) return true
					const allGenresEmpty =
						!cached.spotify_artist_genres?.length &&
						!cached.deezer_genres?.length &&
						!cached.apple_music_genres?.length
					if (
						allGenresEmpty &&
						(daysSinceLastUpdate > 180 || daysSinceRelease < 70)
					) {
						return true
					}
					let sourceCount = 0
					if (cached.spotify_artist_genres?.length) sourceCount++
					if (cached.deezer_genres?.length) sourceCount++
					if (cached.apple_music_genres?.length) sourceCount++
					return sourceCount === 1 && daysSinceRelease < 40
				}

				const isDataStale = (cached: TrackGenreCacheRow) => {
					if (
						reqSources.deezer &&
						!cached.deezer_genres?.length &&
						!cached._deezer_checked
					) {
						return true
					}
					return needsExternal ? isStaleByAge(cached) : false
				}

				trackUris.forEach((uri) => {
					const cached = sessionGenreCache.get(uri)
					if (cached?._turso_checked) {
						if (!isDataStale(cached)) finalGenresMap.set(uri, cached)
						else missingUris.add(uri)
					} else {
						urisNotInSession.push(uri)
					}
				})

				let cachedGenresByUri: ReadonlyMap<string, TrackGenreCacheRow> =
					new Map()
				try {
					if (urisNotInSession.length > 0) {
						cachedGenresByUri = await getGenresFromTurso(
							urisNotInSession,
							'ids'
						)
						cachedGenresByUri.forEach((val) => {
							val._turso_checked = true

							val._deezer_checked = Array.isArray(val.deezer_genres)
							val._sp_artist_checked =
								readTrackSpotifyArtistGenres(val.spotify_artist_genres) !==
								undefined
						})
					}
				} finally {
					if (tursoSafetyTimer) clearTimeout(tursoSafetyTimer)
					isCheckingTurso = false
				}

				urisNotInSession.forEach((uri) => {
					const cached = cachedGenresByUri.get(uri)
					if (!cached || isDataStale(flattenAudioFeatures(cached))) {
						missingUris.add(uri)
					} else {
						finalGenresMap.set(uri, cached)
					}
				})

				const tracksToFetch = tracks.filter((t) => missingUris.has(t.uri))
				const tracksWithIsrcs: Array<ExternalGenreTrack> = []

				const CHUNK_SIZE = 500
				for (let i = 0; i < tracksToFetch.length; i += CHUNK_SIZE) {
					const chunk = tracksToFetch.slice(i, i + CHUNK_SIZE)
					let metadata:
						| Awaited<ReturnType<typeof fetchCoreMetadataBatch>>
						| undefined
					try {
						metadata = await fetchCoreMetadataBatch(
							chunk.map((track) => track.uri)
						)
					} catch {}
					for (const track of chunk) {
						tracksWithIsrcs.push({
							uri: track.uri,
							isrc: firstNonempty(metadata?.get(track.uri)?.isrc) ?? null,
							originalTrack: track,
						})
					}
					notifyProgress(
						'ext',
						Math.round(((i + chunk.length) / tracksToFetch.length) * 20)
					)
				}

				const isrcsToCheck = [
					...new Set(tracksWithIsrcs.flatMap((t) => (t.isrc ? [t.isrc] : []))),
				]
				const cachedGenresByIsrc = new Map<string, TrackGenreCacheRow>()
				const isrcsNotInSession: Array<string> = []

				isrcsToCheck.forEach((isrc) => {
					const cachedByIsrc = sessionGenreCache.get(isrc)
					if (cachedByIsrc?._turso_checked) {
						cachedGenresByIsrc.set(isrc, cachedByIsrc)
					} else {
						isrcsNotInSession.push(isrc)
					}
				})

				if (isrcsNotInSession.length > 0) {
					const tursoResults = await getGenresFromTurso(
						isrcsNotInSession,
						'isrcs'
					)
					tursoResults.forEach((val, key) => {
						const flattenedVal = flattenAudioFeatures(val)
						flattenedVal._turso_checked = true

						flattenedVal._deezer_checked = Array.isArray(
							flattenedVal.deezer_genres
						)
						flattenedVal._sp_artist_checked =
							readTrackSpotifyArtistGenres(
								flattenedVal.spotify_artist_genres
							) !== undefined
						cachedGenresByIsrc.set(key, flattenedVal)
						sessionGenreCache.set(key, flattenedVal)
					})
				}

				const tracksNeedingExternalFetch: Array<ExternalGenreTrack> = []

				tracksWithIsrcs.forEach((item) => {
					const { uri, isrc } = item
					const cached = isrc ? cachedGenresByIsrc.get(isrc) : undefined
					if (cached && !isDataStale(cached)) {
						finalGenresMap.set(uri, cached)
						return
					}
					tracksNeedingExternalFetch.push(item)
				})

				const fetchSingleTrackGenresExternal = async (
					trackUri: string,
					preFetchedTrackDetails: GenreMetadata | null,
					deezerGatewayUrl: string | null,
					existingData: TrackGenreCacheRow | undefined
				): Promise<TrackGenreCacheRow> => {
					const spotifyGenres = readTrackSpotifyArtistGenres(
						existingData?.spotify_artist_genres
					)
					let deezerChecked = existingData?._deezer_checked === true
					let deezer_genres = existingData?.deezer_genres ?? []
					const trackDetails = Spicetify.URI.isLocal(trackUri)
						? null
						: (preFetchedTrackDetails ??
							(await fetchInternalTrackMetadata(trackUri.split(':')[2])))
					if (
						!trackDetails ||
						trackDetails.error ||
						!trackDetails.artists?.length
					) {
						return {
							isrc: null,
							spotify_artist_genres: spotifyGenres,
							deezer_genres,
							apple_music_genres: [],
							release_date: null,
							_turso_checked: true,
							_deezer_checked: deezerChecked,
							_sp_artist_checked: existingData?._sp_artist_checked === true,
						}
					}

					const isrc = firstNonempty(trackDetails.external_ids?.isrc) ?? null
					if (reqSources.deezer && !deezerChecked && isrc && deezerGatewayUrl) {
						deezer_genres = await getDeezerGenres(isrc, deezerGatewayUrl)
						deezerChecked = true
					}

					const apple_music_genres = existingData?.apple_music_genres ?? []
					const releaseDateStr = trackDetails.album?.release_date
					let releaseDateInDays =
						firstNonempty(existingData?.release_date) ?? null
					if (releaseDateStr) {
						const dateObj = new Date(releaseDateStr)
						if (!isNaN(dateObj.getTime())) {
							releaseDateInDays = Math.floor(dateObj.getTime() / 86400000)
						}
					}

					return {
						isrc,
						spotify_artist_genres: spotifyGenres,
						deezer_genres,
						apple_music_genres,
						release_date: releaseDateInDays,
						_turso_checked: true,
						_deezer_checked: deezerChecked,
						_sp_artist_checked: existingData?._sp_artist_checked === true,
					}
				}

				if (tracksNeedingExternalFetch.length > 0 && needsExternal) {
					const totalToFetch = tracksNeedingExternalFetch.length
					let fetchedCount = 0
					const sharedQueue = [...tracksNeedingExternalFetch]

					const processItemResult = async (
						item: ExternalGenreTrack,
						gatewayUrl: string | null
					) => {
						const session = sessionGenreCache.get(item.uri)
						const existingData =
							cachedGenresByUri.get(item.uri) ??
							(item.isrc ? cachedGenresByIsrc.get(item.isrc) : undefined) ??
							(session?._turso_checked ? session : undefined)
						if (existingData && isStaleByAge(existingData)) {
							existingData._deezer_checked = false
						}

						const track = item.originalTrack
						const nested = track.track as TrackCacheData | null | undefined
						const artists = track.artists ?? nested?.artists ?? []
						const artistDetails =
							artists.length > 0 ? artists : track.artistUris
						const synthDetails = artistDetails?.length
							? {
									artists: artistDetails,
									album: {
										release_date:
											firstNonempty(
												track.releaseDate,
												nested?.album?.release_date
											) ?? null,
									},
									external_ids: { isrc: item.isrc },
								}
							: null

						const result = await fetchSingleTrackGenresExternal(
							item.uri,
							synthDetails,
							gatewayUrl,
							existingData
						)
						result.isrc ??= item.isrc
						if (
							reqSources.deezer &&
							!gatewayUrl &&
							result.isrc &&
							!result._deezer_checked
						) {
							deezerIncomplete = true
						}
						finalGenresMap.set(item.uri, result)
						return (
							result._deezer_checked && existingData?._deezer_checked !== true
						)
					}

					let gatewayActive = true
					let failures = 0
					let rateLimitedUntil = 0
					const canFetch = () => gatewayActive && sharedQueue.length > 0
					const worker = async () => {
						while (canFetch()) {
							if (rateLimitedUntil > Date.now()) {
								const waitTime = rateLimitedUntil - Date.now()
								if (waitTime > 0) await wait(waitTime + Math.random() * 500)
							}

							if (!canFetch()) break
							const item = sharedQueue.shift()
							if (!item) break

							try {
								if (await processItemResult(item, DEEZER_GATEWAY_URL)) {
									failures = 0
								}
								fetchedCount++
								notifyProgress(
									'ext',
									20 + Math.round((fetchedCount / totalToFetch) * 80)
								)
								await wait(250)
							} catch (error) {
								const msg =
									isRecord(error) && typeof error.message === 'string'
										? error.message
										: ''
								const shouldBackOff =
									msg.includes('Rate Limit') ||
									msg.includes('Quota') ||
									msg.includes('429') ||
									msg.includes('HTTP 5')
								if (
									!shouldBackOff &&
									!msg.includes('Gateway') &&
									!msg.includes('Network')
								) {
									fetchedCount++
									continue
								}

								failures++
								sharedQueue.push(item)
								if (failures >= 10) {
									gatewayActive = false
									break
								}
								if (shouldBackOff) {
									rateLimitedUntil = Math.max(
										rateLimitedUntil,
										Date.now() + 5000 + Math.random() * 3000
									)
								} else {
									await wait(1000)
								}
							}
						}
					}

					await Promise.all(Array.from({ length: 3 }, worker))
					for (const item of sharedQueue) {
						try {
							await processItemResult(item, null)
						} catch {
						} finally {
							fetchedCount++
							notifyProgress(
								'ext',
								20 + Math.round((fetchedCount / totalToFetch) * 80)
							)
						}
					}
				}

				notifyProgress('ext', 100)
				return finalGenresMap
			} catch {
				if (tursoSafetyTimer) clearTimeout(tursoSafetyTimer)
				isCheckingTurso = false
				notifyProgress('ext', 100)
				return null
			}
		}

		const [, nativeTracks, externalMap] = await Promise.all([
			runArtistBranches(),
			runNativeTrackBranch(),
			runExternalPipelineBranch(),
		])

		const finalGenresMap = new Map<string, TrackGenreCacheRow>()
		const trackGenreMap = new Map<string, Array<ScoredGenre>>()

		tracks.forEach((track, idx) => {
			const uri = track.uri
			const info = trackInfoList[idx]
			const isLocal = info.isLocal
			const nested = track.track as TrackCacheData | null | undefined

			const sessionPrev = sessionGenreCache.get(uri)
			const extData: TrackGenreCacheRow =
				externalMap?.get(uri) ?? sessionPrev ?? {}

			const nativeGenres = isLocal
				? []
				: (nativeTracks?.genres.get(uri) ??
					sessionPrev?.spotify_track_genres ??
					(reqSources.spotify_track ? [] : undefined))
			const nativeScores = isLocal
				? null
				: (nativeTracks?.scores.get(uri) ??
					sessionPrev?._spotify_track_genre_scores ??
					null)

			const trackArtistIds =
				!isLocal && (reqSources.everynoise_artist || reqSources.spotify_artist)
					? info.artistIds
					: []

			let enGenres = isLocal
				? []
				: (extData.everynoise_artist_genres ??
					sessionPrev?.everynoise_artist_genres ??
					[])
			if (reqSources.everynoise_artist && !isLocal) {
				const enSet = new Set<string>()
				trackArtistIds.forEach((id) => {
					const fromCache = everyNoiseCache.get(id)
					if (Array.isArray(fromCache)) fromCache.forEach((g) => enSet.add(g))
				})
				enGenres = Array.from(enSet)
			}

			let spArtistGenres = isLocal
				? []
				: (extData.spotify_artist_genres ??
					sessionPrev?.spotify_artist_genres ??
					[])
			if (reqSources.spotify_artist && !isLocal) {
				spArtistGenres = trackSpotifyArtistGenres(
					trackArtistIds,
					artistGenreCache,
					spArtistGenres
				)
			}

			let parsedReleaseDate =
				firstNonempty(extData.release_date, sessionPrev?.release_date) ?? null
			if (!parsedReleaseDate && track.releaseDate) {
				const ms = new Date(track.releaseDate).getTime()
				if (!isNaN(ms)) parsedReleaseDate = Math.floor(ms / 86400000)
			}

			const sharedRecord = {
				isrc:
					firstNonempty(
						extData.isrc,
						sessionPrev?.isrc,
						nested?.external_ids?.isrc,
						track.external_ids?.isrc
					) ?? null,
				spotify_artist_genres: spArtistGenres,

				deezer_genres:
					extData.deezer_genres ?? sessionPrev?.deezer_genres ?? [],
				apple_music_genres:
					extData.apple_music_genres ?? sessionPrev?.apple_music_genres ?? [],
				everynoise_artist_genres: enGenres,
				release_date: parsedReleaseDate,
				_turso_checked:
					Boolean(extData._turso_checked) ||
					Boolean(sessionPrev?._turso_checked),

				_deezer_checked:
					extData._deezer_checked ?? sessionPrev?._deezer_checked ?? false,
				_sp_artist_checked:
					Boolean(extData._sp_artist_checked) ||
					Boolean(sessionPrev?._sp_artist_checked) ||
					Boolean(
						reqSources.spotify_artist &&
						trackArtistIds.length > 0 &&
						trackArtistIds.every((id) => artistGenreCache.has(id))
					),
				_everynoise_checked:
					Boolean(reqSources.everynoise_artist) ||
					Boolean(extData._everynoise_checked)
						? true
						: sessionPrev?._everynoise_checked,
			}

			const trackRecord = {
				...sharedRecord,
				spotify_track_genres: nativeGenres,
				_spotify_track_genre_scores: nativeScores,
			}
			finalGenresMap.set(uri, trackRecord)
			sessionGenreCache.set(uri, trackRecord)
			if (sharedRecord.isrc) {
				sessionGenreCache.set(sharedRecord.isrc, sharedRecord)
			}

			const combined: Array<GenreTag> = []
			if (reqSources.spotify_track && nativeGenres?.length) {
				combined.push(
					...nativeGenres.map((g) => ({ name: g, source: 'spotify_track' }))
				)
			}

			if (reqSources.spotify_artist) {
				combined.push(
					...trackRecord.spotify_artist_genres.map((g) => ({
						name: g,
						source: 'spotify',
					}))
				)
			}

			if (reqSources.deezer) {
				combined.push(
					...trackRecord.deezer_genres.map((g) => ({
						name: g,
						source: 'deezer',
					}))
				)
				combined.push(
					...trackRecord.apple_music_genres.map((g) => ({
						name: g,
						source: 'apple_music',
					}))
				)
			}
			if (reqSources.everynoise_artist) {
				combined.push(
					...enGenres.map((g) => ({ name: g, source: 'everynoise' }))
				)
			}

			const finalGenres: Array<ScoredGenre> = mapAndNormalizeGenres(combined)
			if (nativeScores) {
				const rawEntries = Object.entries(nativeScores).map(
					([name, score]) => ({ name, score })
				)
				finalGenres.forEach((g) => {
					if (g.source === 'spotify_track') {
						g.score = resolveMappedGenreScore(g.name, rawEntries)
					}
				})
			}
			trackGenreMap.set(uri, finalGenres)
		})

		clearTimeout(soloProgress.timer)

		updateProgress('Ready')

		const result = {
			trackGenreMap,
			rawTrackGenres: finalGenresMap,
			deezerIncomplete,
		}
		onGenresReadyCallback?.(result)
		return result
	}

	return fetchAllTrackGenres
}
