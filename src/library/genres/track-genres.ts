import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import {
	readTrackSpotifyArtistGenres,
	restoreSpotifyArtistGenres,
	trackSpotifyArtistGenres,
} from '../artist-genres.ts'
import { boxsmixApi } from '../backend.ts'
import { wait } from '../effects.ts'
import type { LibraryMetadataCache } from '../metadata/cache.ts'
import type { GenreSources } from '../models.ts'
import type { createGenreCatalog } from './catalog.ts'
import { SPOTIFY_TRACK_GENRE_MIN_SCORE } from './native-track.ts'
import type { createNativeTrackGenres } from './native-track.ts'
import {
	CACHE_EXPIRE_EVERYNOISE,
	CACHE_EXPIRE_GENRES,
	DEEZER_GATEWAY_URL,
} from './providers.ts'
import type { createGenreProviders } from './providers.ts'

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
		uris: Array<string>,
		options?: { requireFull?: boolean }
	) => Promise<ReadonlyMap<string, ClientData>>
	fetchInternalTrackMetadata: (trackId: string) => Promise<ClientData>
	getGenreFilterSources: () => GenreSources
	setProgress: (message: string) => void
}

const SPOTIFY_TRACK_GENRES_WORKING = true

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
		tracks,
		updateProgressCallback = null,
		onGenresReadyCallback = null,
		requestedSources = null
	) {
		if (!tracks || tracks.length === 0) {
			return {
				trackGenreMap: new Map(),
				rawTrackGenres: new Map(),
				deezerIncomplete: false,
			}
		}

		let deezerIncomplete = false
		let reqSources
		if (requestedSources) {
			reqSources = { ...requestedSources }
		} else {
			reqSources = getGenreFilterSources()
			if (!SPOTIFY_TRACK_GENRES_WORKING) {
				reqSources.spotify_artist = true

				reqSources.deezer = true
				reqSources.everynoise_artist = true
			}
		}
		reqSources.apple_music = reqSources.deezer

		const needsExternal = reqSources.deezer || reqSources.apple_music
		const needsTurso =
			needsExternal || Boolean(boxsmixApi && reqSources.spotify_artist)

		const updateProgress = (msg) => {
			if (updateProgressCallback) updateProgressCallback(msg)
			else setProgress(msg)
		}

		if (sessionGenreCache.size > 30000) {
			sessionGenreCache.clear()
		}

		const cleanArtistId = (val) => {
			if (!val || typeof val !== 'string') return null
			if (
				Spicetify?.URI?.isLocal
					? Spicetify.URI.isLocal(val)
					: val.startsWith('spotify:local:')
			)
				return null
			return val.includes(':') ? val.split(':').pop() : val
		}

		const getTrackArtistIds = (t) => {
			const ids = []
			if (t.artistUris && Array.isArray(t.artistUris)) {
				t.artistUris.forEach((uri) => {
					const id = cleanArtistId(uri)
					if (id) ids.push(id)
				})
			}
			if (ids.length === 0 && t.artists && Array.isArray(t.artists)) {
				t.artists.forEach((a) => {
					const id = cleanArtistId(a.id || a.uri)
					if (id) ids.push(id)
				})
			}
			if (
				ids.length === 0 &&
				t.track?.artists &&
				Array.isArray(t.track.artists)
			) {
				t.track.artists.forEach((a) => {
					const id = cleanArtistId(a.id || a.uri)
					if (id) ids.push(id)
				})
			}
			return ids
		}

		const trackInfoList = tracks.map((t) => {
			const isLocal = Spicetify.URI.isLocal(t.uri)
			const artistIds = isLocal ? [] : getTrackArtistIds(t)
			const primaryArtistName = (
				t.artistName ||
				t.artists?.[0]?.name ||
				t.track?.artists?.[0]?.name ||
				''
			).trim()
			const namesLower = new Set<ClientData>()
			if (primaryArtistName && primaryArtistName !== 'Unknown Artist')
				namesLower.add(primaryArtistName.toLowerCase())
			const rawArtists = t.artists?.length
				? t.artists
				: t.track?.artists?.length
					? t.track.artists
					: []
			rawArtists.forEach((a) => {
				const n = a?.name?.trim()?.toLowerCase()
				if (n && n !== 'unknown artist') namesLower.add(n)
			})
			if (t.allArtists) {
				t.allArtists.split(', ').forEach((n) => {
					const trimmed = n.trim().toLowerCase()
					if (trimmed && trimmed !== 'unknown artist') namesLower.add(trimmed)
				})
			}
			const trackId = isLocal
				? null
				: t.trackId ||
					(t.uri?.startsWith('spotify:track:') ? t.uri.split(':')[2] : null)
			return {
				isLocal,
				artistIds,
				primaryArtistId: artistIds[0] || null,
				primaryArtistName,
				artistNamesLower: Array.from(namesLower),
				trackId,
			}
		})

		const flattenAudioFeatures = (data) => {
			if (data && data.audio_features) {
				Object.assign(data, data.audio_features)
			}
			return data
		}

		const genreMap = await getGenreMapping()

		const branchWeights = {
			en: reqSources.everynoise_artist ? 25 : 0,
			spArtist: reqSources.spotify_artist ? 15 : 0,

			native: reqSources.spotify_track ? 35 : 0,
			ext: needsTurso || needsExternal ? 40 : 0,
		}
		const totalBranchWeight =
			branchWeights.en +
				branchWeights.spArtist +
				branchWeights.native +
				branchWeights.ext || 1
		const branchProgress = { en: 0, spArtist: 0, native: 0, ext: 0 }
		const activeBranches = Object.keys(branchWeights).filter(
			(k) => branchWeights[k] > 0
		)
		let lastReportedText = ''
		let soloStartTime = null
		let soloTimer = null
		let isCheckingTurso = needsTurso
		const tursoSafetyTimer = needsTurso
			? setTimeout(() => {
					isCheckingTurso = false
				}, 10000)
			: null

		const getSlowSourceLabel = (branchKey) => {
			if (branchKey === 'en') return 'EveryNoise'
			if (branchKey === 'spArtist') return 'Spotify Artist'

			if (branchKey === 'native') return 'Spotify Track'
			if (branchKey === 'ext') {
				if (reqSources.deezer || reqSources.apple_music) return 'Deezer'

				return 'External'
			}
			return ''
		}

		const calcOverall = () =>
			(branchProgress.en * branchWeights.en +
				branchProgress.spArtist * branchWeights.spArtist +
				branchProgress.native * branchWeights.native +
				branchProgress.ext * branchWeights.ext) /
			totalBranchWeight

		const notifyProgress = (branch, pct) => {
			branchProgress[branch] = Math.max(0, Math.min(100, pct))
			if (isCheckingTurso) return

			const rounded = Math.floor(calcOverall())
			if (rounded > 0 && rounded < 100) {
				const unfinished = activeBranches.filter((k) => branchProgress[k] < 100)
				let prefix = ''

				if (unfinished.length === 1 && activeBranches.length > 1) {
					if (!soloStartTime) {
						soloStartTime = Date.now()
						soloTimer = setTimeout(() => {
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
					} else if (Date.now() - soloStartTime >= 15000) {
						prefix = `${getSlowSourceLabel(unfinished[0])} `
					}
				} else if (unfinished.length > 1) {
					soloStartTime = null
					if (soloTimer) {
						clearTimeout(soloTimer)
						soloTimer = null
					}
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
				const allPlaylistArtistIdsSet = new Set<ClientData>()
				const primaryArtistEntryMap = new Map()
				for (let i = 0; i < trackInfoList.length; i++) {
					const info = trackInfoList[i]
					if (info.isLocal) continue
					if (reqSources.everynoise_artist || reqSources.spotify_artist) {
						info.artistIds.forEach((id) => allPlaylistArtistIdsSet.add(id))
					}
				}
				const allPlaylistArtistIds = Array.from(allPlaylistArtistIdsSet)
				const primaryArtistEntries = Array.from(primaryArtistEntryMap.values())

				let preFetchedArtistTurso = null
				const enabledArtistCount =
					(reqSources.everynoise_artist ? 1 : 0) +
					(reqSources.spotify_artist ? 1 : 0) +
					0
				if (
					enabledArtistCount >= 2 &&
					(allPlaylistArtistIds.length > 0 || primaryArtistEntries.length > 0)
				) {
					await Promise.all([
						reqSources.everynoise_artist && allPlaylistArtistIds.length > 0
							? (async () => {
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
											if (val !== null && val !== undefined)
												everyNoiseCache.set(key, val)
										})
									}
								})()
							: Promise.resolve(),
						reqSources.spotify_artist && allPlaylistArtistIds.length > 0
							? (async () => {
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
								})()
							: Promise.resolve(),
						Promise.resolve(),
					])
					const missingEnIds = reqSources.everynoise_artist
						? allPlaylistArtistIds.filter(
								(id) =>
									!everyNoiseCache.has(id) && !pendingEveryNoiseFetches.has(id)
							)
						: []
					const missingSpIds = reqSources.spotify_artist
						? allPlaylistArtistIds.filter(
								(id) =>
									!artistGenreCache.has(id) &&
									!pendingSpotifyArtistFetches.has(id)
							)
						: []

					const nonEmptyCount =
						(missingEnIds.length > 0 ? 1 : 0) +
						(missingSpIds.length > 0 ? 1 : 0)
					if (nonEmptyCount >= 2) {
						preFetchedArtistTurso = await getArtistGenresFromTurso(
							[...new Set([...missingEnIds, ...missingSpIds])],
							{
								includeEveryNoise: missingEnIds.length > 0,
								includeSpotify: missingSpIds.length > 0,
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
								.catch(() => {})
								.finally(() => notifyProgress('en', 100))
						: (notifyProgress('en', 100), Promise.resolve()),
					reqSources.spotify_artist
						? fetchSpotifyArtistGenresFromCache(
								allPlaylistArtistIds,
								preFetchedArtistTurso
							)
								.catch(() => {})
								.finally(() => notifyProgress('spArtist', 100))
						: (notifyProgress('spArtist', 100), Promise.resolve()),
				])
			} catch (err) {
				notifyProgress('en', 100)
				notifyProgress('spArtist', 100)
			}
		}

		const runNativeTrackBranch = async () => {
			if (!reqSources.spotify_track) {
				notifyProgress('native', 100)
				return new Map()
			}

			try {
				const resultMap = new Map() as Map<string, ClientData> & {
					_scoresMap?: Map<string, ClientData>
				}
				const scoresMap = new Map()
				resultMap._scoresMap = scoresMap
				const urisToFetch = []

				tracks.forEach((t) => {
					if (
						Spicetify.URI.isLocal(t.uri) ||
						!t.uri.startsWith('spotify:track:')
					)
						return
					const cachedSession = sessionGenreCache.get(t.uri)
					if (
						cachedSession &&
						Array.isArray(cachedSession.spotify_track_genres) &&
						cachedSession._spotify_track_genre_scores
					) {
						resultMap.set(t.uri, cachedSession.spotify_track_genres)
						scoresMap.set(t.uri, cachedSession._spotify_track_genre_scores)
					} else {
						urisToFetch.push(t.uri)
					}
				})

				const uniqueUris = [...new Set(urisToFetch)]
				if (uniqueUris.length === 0) {
					notifyProgress('native', 100)
					return resultMap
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

						const finalNative = []
						const trackScores = {}
						validNative.forEach((g) => {
							if (g.score >= SPOTIFY_TRACK_GENRE_MIN_SCORE) {
								finalNative.push(g.name)
								trackScores[g.name] = g.score
							}
						})

						resultMap.set(uri, finalNative)
						scoresMap.set(uri, trackScores)
					})

					processed += batch.length
					notifyProgress(
						'native',
						Math.round((processed / uniqueUris.length) * 100)
					)
					await wait(0)
				}

				notifyProgress('native', 100)
				return resultMap
			} catch (err) {
				notifyProgress('native', 100)
				return new Map()
			}
		}

		const runExternalPipelineBranch = async () => {
			if (!needsTurso && !needsExternal) {
				notifyProgress('ext', 100)
				return new Map()
			}

			try {
				const trackUris = tracks.map((t) => t.uri)
				const finalGenresMap = new Map()
				const urisNotInSession = []
				const missingUris = []
				const todayInDays = Math.floor(Date.now() / 86400000)

				const isStaleByAge = (cached) => {
					const daysSinceLastUpdate = cached.updated_at
						? todayInDays - cached.updated_at
						: 9999
					if (!cached.release_date) return false
					const daysSinceRelease = todayInDays - cached.release_date
					let refetchCooldown = daysSinceRelease <= 5 ? 2 : 5
					if (daysSinceLastUpdate < refetchCooldown) return false
					if (daysSinceRelease < 30) return true
					const allGenresEmpty =
						!cached.spotify_artist_genres?.length &&
						!cached.deezer_genres?.length &&
						!cached.apple_music_genres?.length
					if (
						allGenresEmpty &&
						(daysSinceLastUpdate > 180 || daysSinceRelease < 70)
					)
						return true
					let sourceCount = 0
					if (cached.spotify_artist_genres?.length > 0) sourceCount++
					if (cached.deezer_genres?.length > 0) sourceCount++
					if (cached.apple_music_genres?.length > 0) sourceCount++
					return sourceCount === 1 && daysSinceRelease < 40
				}

				const isDataStale = (cached) => {
					if (!cached) return true

					if (
						reqSources.deezer &&
						!cached.deezer_genres?.length &&
						!cached._deezer_checked
					)
						return true
					return needsExternal ? isStaleByAge(cached) : false
				}

				trackUris.forEach((uri) => {
					const cached = sessionGenreCache.get(uri)
					if (cached && cached._turso_checked) {
						if (!isDataStale(cached)) finalGenresMap.set(uri, cached)
						else missingUris.push(uri)
					} else {
						urisNotInSession.push(uri)
					}
				})

				let cachedGenresByUri = new Map()
				try {
					if (urisNotInSession.length > 0 && needsTurso) {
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
					let cached = cachedGenresByUri.get(uri)
					if (cached) cached = flattenAudioFeatures(cached)
					if (!cached || isDataStale(cached)) {
						missingUris.push(uri)
					} else {
						finalGenresMap.set(uri, cached)
					}
				})

				const tracksToFetch = tracks.filter((t) => missingUris.includes(t.uri))
				const tracksWithIsrcs = []

				if (tracksToFetch.length > 0) {
					if (needsTurso) {
						const CHUNK_SIZE = 500
						let processedCount = 0
						for (let i = 0; i < tracksToFetch.length; i += CHUNK_SIZE) {
							const chunk = tracksToFetch.slice(i, i + CHUNK_SIZE)
							const chunkUris = chunk.map((t) => t.uri)
							try {
								const fetchedMetaMap = await fetchCoreMetadataBatch(chunkUris)
								chunk.forEach((t) => {
									const meta = fetchedMetaMap.get(t.uri)
									tracksWithIsrcs.push({
										uri: t.uri,
										isrc: meta?.isrc || null,
										details: null,
										originalTrack: t,
									})
								})
							} catch (error) {
								chunk.forEach((t) =>
									tracksWithIsrcs.push({
										uri: t.uri,
										isrc: null,
										details: null,
										originalTrack: t,
									})
								)
							}
							processedCount += chunk.length
							notifyProgress(
								'ext',
								Math.round((processedCount / tracksToFetch.length) * 20)
							)
						}
					} else {
						tracksToFetch.forEach((t) =>
							tracksWithIsrcs.push({
								uri: t.uri,
								isrc: null,
								details: null,
								originalTrack: t,
							})
						)
					}
				}

				const isrcsToCheck = [
					...new Set(tracksWithIsrcs.map((t) => t.isrc).filter(Boolean)),
				]
				const cachedGenresByIsrc = new Map()
				const isrcsNotInSession = []

				isrcsToCheck.forEach((isrc) => {
					const cachedByIsrc = sessionGenreCache.get(isrc)
					if (cachedByIsrc && cachedByIsrc._turso_checked) {
						cachedGenresByIsrc.set(isrc, cachedByIsrc)
					} else {
						isrcsNotInSession.push(isrc)
					}
				})

				if (isrcsNotInSession.length > 0 && needsTurso) {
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

				const tracksNeedingExternalFetch = []

				tracksWithIsrcs.forEach((item) => {
					const { uri, isrc } = item
					if (isrc && cachedGenresByIsrc.has(isrc)) {
						const cached = cachedGenresByIsrc.get(isrc)
						if (!isDataStale(cached)) {
							finalGenresMap.set(uri, cached)
							return
						}
					}
					tracksNeedingExternalFetch.push(item)
				})

				const fetchSingleTrackGenresExternal = async (
					trackUri,
					preFetchedTrackDetails = null,
					deezerGatewayUrl = null,
					existingData = null
				) => {
					const spotifyGenres = readTrackSpotifyArtistGenres(
						existingData?.spotify_artist_genres
					)
					let deezerChecked = existingData?._deezer_checked === true
					let deezer_genres = existingData?.deezer_genres || []
					const trackDetails = Spicetify.URI.isLocal(trackUri)
						? null
						: preFetchedTrackDetails ||
							(await fetchInternalTrackMetadata(trackUri.split(':')[2]))
					if (
						!trackDetails ||
						trackDetails.error ||
						!trackDetails?.artists?.length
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

					const isrc = trackDetails.external_ids?.isrc || null
					if (reqSources.deezer && !deezerChecked && isrc && deezerGatewayUrl) {
						deezer_genres = await getDeezerGenres(isrc, deezerGatewayUrl)
						deezerChecked = true
					}

					const apple_music_genres = existingData?.apple_music_genres || []
					const releaseDateStr = trackDetails.album?.release_date
					let releaseDateInDays = existingData?.release_date || null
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

					const processItemResult = async (item, gatewayUrl = null) => {
						const existingData =
							cachedGenresByUri.get(item.uri) ||
							cachedGenresByIsrc.get(item.isrc) ||
							(sessionGenreCache.get(item.uri)?._turso_checked
								? sessionGenreCache.get(item.uri)
								: null)
						if (existingData && isStaleByAge(existingData)) {
							existingData._deezer_checked = false
						}

						let synthDetails = item.details
						if (!synthDetails && item.originalTrack) {
							const trk = item.originalTrack
							let artistsArr = trk.artists || trk.track?.artists || []
							if (artistsArr.length === 0 && trk.artistUris) {
								const fallbacks = trk.allArtists
									? trk.allArtists.split(', ')
									: [trk.artistName]
								artistsArr = trk.artistUris.map((u, idx) => ({
									uri: u,
									id: u ? u.split(':')[2] : null,
									name: fallbacks[idx] || trk.artistName || 'Unknown Artist',
								}))
							}
							if (artistsArr.length > 0) {
								synthDetails = {
									name: trk.songTitle || trk.name || '',
									artists: artistsArr,
									album: {
										release_date:
											trk.releaseDate || trk.track?.album?.release_date || null,
									},
									external_ids: { isrc: item.isrc },
								}
							}
						}

						const result = await fetchSingleTrackGenresExternal(
							item.uri,
							synthDetails,
							gatewayUrl,
							existingData
						)
						if (!result.isrc) result.isrc = item.isrc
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

					if (reqSources.deezer || reqSources.apple_music) {
						const gateways = [
							{
								url: DEEZER_GATEWAY_URL,
								active: true,
								failures: 0,
								rateLimitedUntil: 0,
							},
						]

						for (let i = gateways.length - 1; i > 0; i--) {
							const j = Math.floor(Math.random() * (i + 1))
							;[gateways[i], gateways[j]] = [gateways[j], gateways[i]]
						}

						const WORKERS_PER_GATEWAY = 3
						const startGatewayWorkers = (gateway) => {
							const workers = []
							for (let i = 0; i < WORKERS_PER_GATEWAY; i++) {
								workers.push(async () => {
									while (sharedQueue.length > 0 && gateway.active) {
										if (gateway.rateLimitedUntil > Date.now()) {
											const waitTime = gateway.rateLimitedUntil - Date.now()
											if (waitTime > 0)
												await wait(waitTime + Math.random() * 500)
										}

										if (sharedQueue.length === 0 || !gateway.active) break
										const item = sharedQueue.shift()
										if (!item) break

										try {
											if (await processItemResult(item, gateway.url))
												gateway.failures = 0
											fetchedCount++
											notifyProgress(
												'ext',
												20 + Math.round((fetchedCount / totalToFetch) * 80)
											)
											await wait(250)
										} catch (error) {
											const msg = error.message || ''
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

											gateway.failures++
											sharedQueue.push(item)
											if (gateway.failures >= 10) {
												gateway.active = false
												break
											}
											if (shouldBackOff) {
												const newLimit =
													Date.now() + 5000 + Math.random() * 3000
												if (newLimit > gateway.rateLimitedUntil)
													gateway.rateLimitedUntil = newLimit
											} else {
												await wait(1000)
											}
										}
									}
								})
							}
							return Promise.all(workers.map((w) => w()))
						}

						await Promise.all(gateways.map((gw) => startGatewayWorkers(gw)))

						if (sharedQueue.length > 0) {
							for (const item of sharedQueue) {
								try {
									await processItemResult(item, null)
								} catch (e) {
								} finally {
									fetchedCount++
									notifyProgress(
										'ext',
										20 + Math.round((fetchedCount / totalToFetch) * 80)
									)
								}
							}
						}
					} else {
						const totalConcurrency = 3
						let currentIndex = 0

						const worker = async () => {
							while (currentIndex < sharedQueue.length) {
								const item = sharedQueue[currentIndex++]
								if (!item) continue
								try {
									await processItemResult(item, null)
								} catch (e) {
								} finally {
									fetchedCount++
									notifyProgress(
										'ext',
										20 + Math.round((fetchedCount / totalToFetch) * 80)
									)
								}
							}
						}

						const workers = Array(
							Math.min(totalConcurrency, sharedQueue.length)
						)
							.fill(null)
							.map(() => worker())
						await Promise.all(workers)
					}
				}

				notifyProgress('ext', 100)
				return finalGenresMap
			} catch (err) {
				if (tursoSafetyTimer) clearTimeout(tursoSafetyTimer)
				isCheckingTurso = false
				notifyProgress('ext', 100)
				return new Map()
			}
		}

		const [, nativeTrackMap, externalMap] = await Promise.all([
			runArtistBranches(),
			runNativeTrackBranch(),
			runExternalPipelineBranch(),
		])

		const finalGenresMap = new Map()
		const trackGenreMap = new Map()
		const nativeScoresByUri = (
			nativeTrackMap as Map<string, Array<string>> & {
				_scoresMap?: Map<string, ClientData>
			}
		)._scoresMap

		tracks.forEach((track, idx) => {
			const uri = track.uri
			const info = trackInfoList[idx]
			const isLocal = info.isLocal

			const sessionPrev = sessionGenreCache.get(uri) || null
			const extData = externalMap.get(uri) || sessionPrev || {}

			const nativeGenres = isLocal
				? []
				: (nativeTrackMap.get(uri) ??
					sessionPrev?.spotify_track_genres ??
					(reqSources.spotify_track ? [] : undefined))
			const nativeScores = isLocal
				? null
				: (nativeScoresByUri?.get(uri) ??
					sessionPrev?._spotify_track_genre_scores ??
					null)

			const trackArtistIds =
				!isLocal && (reqSources.everynoise_artist || reqSources.spotify_artist)
					? info.artistIds
					: []

			let enGenres = isLocal
				? []
				: extData.everynoise_artist_genres ||
					sessionPrev?.everynoise_artist_genres ||
					[]
			if (reqSources.everynoise_artist && !isLocal) {
				const enSet = new Set<ClientData>()
				trackArtistIds.forEach((id) => {
					const fromCache = everyNoiseCache.get(id)
					if (Array.isArray(fromCache)) fromCache.forEach((g) => enSet.add(g))
				})
				enGenres = Array.from(enSet)
			}

			let spArtistGenres = isLocal
				? []
				: extData.spotify_artist_genres ||
					sessionPrev?.spotify_artist_genres ||
					[]
			if (reqSources.spotify_artist && !isLocal) {
				spArtistGenres = trackSpotifyArtistGenres(
					trackArtistIds,
					artistGenreCache,
					spArtistGenres
				)
			}

			let parsedReleaseDate =
				extData.release_date || sessionPrev?.release_date || null
			if (!parsedReleaseDate && track.releaseDate) {
				const ms = new Date(track.releaseDate).getTime()
				if (!isNaN(ms)) parsedReleaseDate = Math.floor(ms / 86400000)
			}

			const sharedRecord = {
				isrc:
					extData.isrc ||
					sessionPrev?.isrc ||
					track.track?.external_ids?.isrc ||
					track.external_ids?.isrc ||
					null,
				spotify_artist_genres: spArtistGenres,

				deezer_genres:
					extData.deezer_genres || sessionPrev?.deezer_genres || [],
				apple_music_genres:
					extData.apple_music_genres || sessionPrev?.apple_music_genres || [],
				everynoise_artist_genres: enGenres,
				release_date: parsedReleaseDate,
				_turso_checked: Boolean(
					extData._turso_checked || sessionPrev?._turso_checked
				),

				_deezer_checked:
					extData._deezer_checked ?? sessionPrev?._deezer_checked ?? false,
				_sp_artist_checked: Boolean(
					extData._sp_artist_checked ||
					sessionPrev?._sp_artist_checked ||
					(reqSources.spotify_artist &&
						trackArtistIds.length > 0 &&
						trackArtistIds.every((id) => artistGenreCache.has(id)))
				),
				_everynoise_checked:
					reqSources.everynoise_artist ||
					extData._everynoise_checked ||
					sessionPrev?._everynoise_checked,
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

			const combined = []
			if (reqSources.spotify_track && nativeGenres?.length)
				combined.push(
					...nativeGenres.map((g) => ({ name: g, source: 'spotify_track' }))
				)

			if (reqSources.spotify_artist)
				combined.push(
					...trackRecord.spotify_artist_genres.map((g) => ({
						name: g,
						source: 'spotify',
					}))
				)

			if (reqSources.deezer)
				combined.push(
					...trackRecord.deezer_genres.map((g) => ({
						name: g,
						source: 'deezer',
					}))
				)
			if (reqSources.apple_music)
				combined.push(
					...trackRecord.apple_music_genres.map((g) => ({
						name: g,
						source: 'apple_music',
					}))
				)
			if (reqSources.everynoise_artist)
				combined.push(
					...enGenres.map((g) => ({ name: g, source: 'everynoise' }))
				)

			const mappedAndNormalized = mapAndNormalizeGenres(combined)
			const finalUnique = Array.from(
				new Set(mappedAndNormalized.map((g) => JSON.stringify(g)))
			).map((s) => JSON.parse(s))
			if (nativeScores) {
				const rawEntries = Object.entries<ClientData>(nativeScores).map(
					([name, score]) => ({ name, score })
				)
				finalUnique.forEach((g) => {
					if (g.source === 'spotify_track') {
						g.score = resolveMappedGenreScore(g.name, rawEntries)
					}
				})
			}
			trackGenreMap.set(uri, finalUnique)
		})

		if (soloTimer) {
			clearTimeout(soloTimer)
			soloTimer = null
		}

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
