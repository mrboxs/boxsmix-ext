import { wait } from '../effects.ts'
import type { ClientData } from '../../spotify/host.ts'
import type {
	DiscoveryGenerator,
	DiscoverySources,
	DedicatedTrackSources,
} from './dependencies.ts'
import { isTrackAvailable } from './track-availability.ts'

async function getComprehensiveKnownArtistsSet(
	{ getTopItems }: DiscoverySources,
	getAllFollowedArtists: DedicatedTrackSources['getAllFollowedArtists']
) {
	const [longTerm, mediumTerm, shortTerm, followedArtists] = await Promise.all([
		getTopItems('artists', 'long_term', 300),
		getTopItems('artists', 'medium_term', 150),
		getTopItems('artists', 'short_term', 150),
		getAllFollowedArtists(),
	])

	const knownArtistIds = new Set([
		...longTerm.map((a) => a.id),
		...mediumTerm.map((a) => a.id),
		...shortTerm.map((a) => a.id),
		...followedArtists.map((a) => a.id),
	])

	return knownArtistIds
}

export const generateSpotifyRecommendations: DiscoveryGenerator = async (
	vibeType,
	options,
	{ discovery, cache, storage, tracks, ui, playlists, genres },
	preferences,
	targets
) => {
	const { discoveryPlaylistSize, discoveryStrictAlbumExclusion } = preferences
	const { startProcessing, resetButtons, showNotification, setProgress } = ui
	const { navigateToPlaylist } = playlists
	const { shuffleArray } = genres
	const {
		getTopItems,
		getRecentlyPlayedTracks,
		getLikedSongs,
		getLikedIsrcsSet,
		getCleanTitle,
		fetchAlbumTrackUrisBatch,
		fetchCoreMetadataBatch,
		fetchNativeSpotifyTrackGenresBatch,
		fetchPopularityForMultipleTracks,
		getBatchTrackStats,
		mapAndNormalizeGenres,
		normalizeGenre,
		isCountryOnly,
		resolveMappedGenreScore,
		energyWaveSort,
	} = discovery
	const { isHeadless = false } = options
	let playlistName = ''
	let playlistDescription = ''

	if (!isHeadless) {
		startProcessing()
	}

	try {
		if (!isHeadless) setProgress('Get library...')
		const allLikedSongs = await getLikedSongs()
		const completeLikedSongUrisSet = new Set<ClientData>(
			allLikedSongs.map((song) => song.uri)
		)

		if (!isHeadless) setProgress('ISRCs...')
		const likedIsrcs = await getLikedIsrcsSet(allLikedSongs)
		const likedTrackIds = allLikedSongs
			.map((s) => s.uri.split(':')[2])
			.filter(Boolean)
		const cachedLikedMetadata = await cache.readTrackMetadata(
			likedTrackIds,
			discovery.metadataMaxAge
		)

		const albumFingerprintMap = new Map()
		const likedSongsFingerprintMap = new Map()

		allLikedSongs.forEach((song) => {
			const title = song.name.toLowerCase().trim()
			if (!likedSongsFingerprintMap.has(title)) {
				likedSongsFingerprintMap.set(title, new Set<ClientData>())
			}
			const artistUrisForTitle = likedSongsFingerprintMap.get(title)
			song.artistUris.forEach((uri) => artistUrisForTitle.add(uri))

			const id = song.uri.split(':')[2]
			const meta = cachedLikedMetadata.get(id)
			if (meta?.external_ids?.isrc) {
				song.isrc = meta.external_ids.isrc
			}

			if (song.albumName) {
				const cleanAlbum = getCleanTitle(song.albumName)
				const primaryArtistUri =
					song.artistUris?.[0] || song.artistName || 'Unknown'
				const fingerprint = `${cleanAlbum}|${primaryArtistUri}`

				if (!albumFingerprintMap.has(fingerprint)) {
					albumFingerprintMap.set(fingerprint, new Map())
				}
				const trackIdentifier = song.isrc || song.uri
				albumFingerprintMap.get(fingerprint).set(trackIdentifier, song.uri)
			}
		})

		const fetchRadioTracks = async (
			seedUris,
			earlyStopThreshold = Infinity
		) => {
			if (!seedUris || seedUris.length === 0) return []
			const results = []
			const CONCURRENCY_LIMIT = 10
			const queue = [...seedUris]
			let shouldStop = false

			const worker = async () => {
				while (queue.length > 0 && !shouldStop) {
					const uri = queue.shift()
					try {
						const res = await discovery.fetchRadioSeed(uri)
						if (!res || !res.ok) continue
						const data = await res.json()
						const radioUri = data?.mediaItems?.[0]?.uri
						if (!radioUri) continue

						const playlistContents = await discovery.getRadioContents(radioUri)
						if (playlistContents && playlistContents.items) {
							playlistContents.items.forEach((t) => {
								if (t.uri.startsWith('spotify:track:')) {
									results.push({
										uri: t.uri,
										id: t.uri.split(':')[2],
										trackId: t.uri.split(':')[2],
										name: t.name,
										album: t.album
											? { name: t.album.name, uri: t.album.uri }
											: null,
										artists: t.artists.map((a) => ({
											id: a.uri.split(':')[2],
											uri: a.uri,
											name: a.name,
										})),
										duration_ms: t.duration.milliseconds,
										explicit: t.isExplicit || t.explicit,
										is_playable: t.isPlayable !== false,
										_seedUri: uri,
									})
								}
							})
							if (results.length >= earlyStopThreshold) {
								shouldStop = true
							}
						}
					} catch (e) {}
					await wait(10)
				}
			}

			const workers = Array(Math.min(CONCURRENCY_LIMIT, queue.length))
				.fill(null)
				.map(() => worker())
			await Promise.all(workers)
			return results
		}

		const fetchRelatedBatch = async (artists, sampleSize) => {
			const shuffled = shuffleArray<ClientData>(artists).slice(0, sampleSize)
			const results = new Map()
			const promises = shuffled.map(async (artist) => {
				try {
					const items = await discovery.getRelatedArtists(
						`spotify:artist:${artist.id}`
					)
					if (items) {
						items.forEach((item) => {
							if (item.uri) {
								results.set(item.uri.split(':')[2], {
									id: item.uri.split(':')[2],
									uri: item.uri,
									name: item.profile?.name || item.name || 'Unknown',
								})
							}
						})
					}
				} catch (e) {}
			})
			await Promise.all(promises)
			return Array.from(results.values())
		}

		if (!isHeadless) setProgress('Filtering...')
		const knownArtistIds = await getComprehensiveKnownArtistsSet(
			discovery,
			tracks.getAllFollowedArtists
		)
		allLikedSongs.forEach((song) => {
			if (song.artistUris) {
				song.artistUris.forEach((uri) => {
					if (uri) knownArtistIds.add(uri.split(':')[2])
				})
			}
		})

		let trashSongs = {}
		let trashArtists = {}
		try {
			const sList = discovery.getExternalSetting('TrashSongList')
			const aList = discovery.getExternalSetting('TrashArtistList')
			if (sList) trashSongs = JSON.parse(sList)
			if (aList) trashArtists = JSON.parse(aList)
		} catch (e) {
			try {
				trashSongs = JSON.parse(storage.getItem('TrashSongList') || '{}')
				trashArtists = JSON.parse(storage.getItem('TrashArtistList') || '{}')
			} catch (ex) {}
		}

		const bannedArtistIds = new Set<ClientData>()
		const trashedUris = Object.keys(trashSongs)

		Object.keys(trashArtists).forEach((uri) => {
			const id = uri.split(':')[2]
			if (id) bannedArtistIds.add(id)
		})

		if (trashedUris.length > 0) {
			if (!isHeadless) setProgress('Purging...')
			const trashedIds = trashedUris
				.map((uri) => uri.split(':')[2])
				.filter(Boolean)

			const mockTracks = trashedIds.map((id) => ({
				uri: `spotify:track:${id}`,
			}))
			await fetchPopularityForMultipleTracks(mockTracks, null)

			const cachedMetaMap = await cache.readTrackMetadata(trashedIds)
			trashedIds.forEach((id) => {
				const meta = cachedMetaMap.get(id)
				if (meta && meta.artists && meta.artists.length > 0) {
					meta.artists.forEach((a) => {
						if (a.id) bannedArtistIds.add(a.id)
					})
				}
			})
		}

		knownArtistIds.forEach((id) => bannedArtistIds.delete(id))

		const isTrashFiltered = (track) => {
			if (trashSongs[track.uri]) return true
			const artists = track.artists || track.track?.artists || []
			for (const a of artists) {
				const id = a.id || (a.uri ? a.uri.split(':')[2] : null)
				if (id && bannedArtistIds.has(id)) return true
			}
			return false
		}

		if (vibeType === 'pureDiscovery') {
			playlistName = 'Pure Discovery'
			playlistDescription =
				'Discover tracks from new artists that match your musical taste. Created by BoxsMix.'

			if (!isHeadless) setProgress('Profiling...')

			const [
				shortTermArtists,
				shortTermTracks,
				medTermArtists,
				medTermTracks,
				longTermArtists,
				longTermTracks,
			] = await Promise.all([
				getTopItems('artists', 'short_term', 50),
				getTopItems('tracks', 'short_term', 50),
				getTopItems('artists', 'medium_term', 50),
				getTopItems('tracks', 'medium_term', 50),
				getTopItems('artists', 'long_term', 50),
				getTopItems('tracks', 'long_term', 50),
			])

			const thirtyDaysAgo = new Date()
			thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

			const recentLikes = allLikedSongs.filter(
				(t) => t.addedAt && new Date(t.addedAt) >= thirtyDaysAgo
			)
			const historicalLikes = allLikedSongs.filter(
				(t) => !t.addedAt || new Date(t.addedAt) < thirtyDaysAgo
			)

			const recentLikedSample = shuffleArray(recentLikes).slice(0, 25)
			const shortTracksCombined = [...shortTermTracks, ...recentLikedSample]

			const shortTrackUris = new Set(shortTracksCombined.map((t) => t.uri))
			const medTracksFiltered = medTermTracks
				.filter((t) => !shortTrackUris.has(t.uri))
				.slice(0, 15)
			const longTracksFiltered = longTermTracks
				.filter((t) => !shortTrackUris.has(t.uri))
				.slice(0, 10)
			const historicalLikedSample = shuffleArray(historicalLikes)
				.filter((t) => !shortTrackUris.has(t.uri))
				.slice(0, 10)

			const tracksToProfile = [
				...shortTracksCombined.map((t) => ({ ...t, isRecent: true })),
				...medTracksFiltered.map((t) => ({ ...t, isRecent: false })),
				...longTracksFiltered.map((t) => ({ ...t, isRecent: false })),
				...historicalLikedSample.map((t) => ({ ...t, isRecent: false })),
			]

			if (tracksToProfile.length === 0) {
				throw new Error(
					'Need more listening history or liked songs to build a discovery profile.'
				)
			}

			const activeArtistMap = new Map()
			shortTermArtists.forEach((a) => activeArtistMap.set(a.id, a))
			recentLikedSample.forEach((t) => {
				const aId = t.artistUris?.[0]?.split(':')[2] || t.artists?.[0]?.id
				if (aId && !activeArtistMap.has(aId))
					activeArtistMap.set(aId, { id: aId })
			})

			const foundationalArtistMap = new Map()
			medTermArtists.forEach((a) => {
				if (!activeArtistMap.has(a.id)) foundationalArtistMap.set(a.id, a)
			})
			longTermArtists.forEach((a) => {
				if (!activeArtistMap.has(a.id)) foundationalArtistMap.set(a.id, a)
			})
			historicalLikedSample.forEach((t) => {
				const aId = t.artistUris?.[0]?.split(':')[2] || t.artists?.[0]?.id
				if (aId && !activeArtistMap.has(aId))
					foundationalArtistMap.set(aId, { id: aId })
			})

			const activeVibeSeeds = shuffleArray(
				Array.from(activeArtistMap.values())
			).slice(0, 25)
			const foundationalSeeds = shuffleArray(
				Array.from(foundationalArtistMap.values())
			).slice(0, 10)
			let topArtistsForSeeding = [...activeVibeSeeds, ...foundationalSeeds]
			if (topArtistsForSeeding.length === 0) {
				topArtistsForSeeding = Array.from(activeArtistMap.values())
			}

			if (!isHeadless) setProgress('Exploring...')
			const l1Raw = await fetchRelatedBatch(topArtistsForSeeding, 25)
			let level1 = l1Raw.filter((a) => !knownArtistIds.has(a.id))
			if (level1.length < 12 && topArtistsForSeeding.length > 10) {
				const extraL1 = await fetchRelatedBatch(topArtistsForSeeding, 40)
				const seenL1 = new Set(level1.map((a) => a.id))
				extraL1
					.filter((a) => !knownArtistIds.has(a.id))
					.forEach((a) => {
						if (!seenL1.has(a.id)) {
							level1.push(a)
							seenL1.add(a.id)
						}
					})
			}

			const l2Raw = await fetchRelatedBatch(level1, 20)
			let level2 = l2Raw.filter((a) => !knownArtistIds.has(a.id))
			if (level2.length < 10 && level1.length > 0) {
				const extraL2 = await fetchRelatedBatch(level1, 30)
				const seenL2 = new Set(level2.map((a) => a.id))
				extraL2
					.filter((a) => !knownArtistIds.has(a.id))
					.forEach((a) => {
						if (!seenL2.has(a.id)) {
							level2.push(a)
							seenL2.add(a.id)
						}
					})
			}

			const l3Raw = await fetchRelatedBatch(level2, 20)
			let level3 = l3Raw.filter((a) => !knownArtistIds.has(a.id))
			if (level3.length < 10 && level2.length > 0) {
				const extraL3 = await fetchRelatedBatch(level2, 30)
				const seenL3 = new Set(level3.map((a) => a.id))
				extraL3
					.filter((a) => !knownArtistIds.has(a.id))
					.forEach((a) => {
						if (!seenL3.has(a.id)) {
							level3.push(a)
							seenL3.add(a.id)
						}
					})
			}

			const l4Raw = await fetchRelatedBatch(level3, 15)
			let level4 = l4Raw.filter((a) => !knownArtistIds.has(a.id))
			if (level4.length < 5 && level3.length > 0) {
				const extraL4 = await fetchRelatedBatch(level3, 25)
				const seenL4 = new Set(level4.map((a) => a.id))
				extraL4
					.filter((a) => !knownArtistIds.has(a.id))
					.forEach((a) => {
						if (!seenL4.has(a.id)) {
							level4.push(a)
							seenL4.add(a.id)
						}
					})
			}

			const directTracks = []
			const processedArtistIds = new Set<ClientData>()

			async function fillQuotaFromPool(pool, quota) {
				if (quota <= 0 || pool.length === 0) return 0
				const queue = shuffleArray([...pool])
				let filled = 0

				const CONCURRENCY_LIMIT = 15
				const worker = async () => {
					while (queue.length > 0) {
						if (filled >= quota) break

						const artist = queue.shift()
						if (
							knownArtistIds.has(artist.id) ||
							processedArtistIds.has(artist.id)
						)
							continue
						processedArtistIds.add(artist.id)

						try {
							const res = await discovery.getArtistOverview(
								`spotify:artist:${artist.id}`
							)

							const topTracks =
								res?.data?.artistUnion?.discography?.topTracks?.items

							if (topTracks && topTracks.length > 0) {
								const mappedCandidates = topTracks.map((item) => {
									const t = item.track
									return {
										uri: t.uri,
										id: t.uri.split(':')[2],
										name: t.name,
										album: t.albumOfTrack
											? { name: t.albumOfTrack.name, uri: t.albumOfTrack.uri }
											: null,
										artists:
											t.artists?.items?.map((a) => ({
												id: a.uri.split(':')[2],
												uri: a.uri,
												name: a.profile?.name || 'Unknown',
											})) || [],
										duration_ms: t.duration?.totalMilliseconds || 0,
										playcount: parseInt(t.playcount, 10) || 0,
										is_playable: t.playability?.playable !== false,
									}
								})

								const availabilityChecks = await Promise.all(
									mappedCandidates.map((t) =>
										isTrackAvailable(t, tracks.getTrackPlayability)
									)
								)
								const validTracks = []

								for (let i = 0; i < mappedCandidates.length; i++) {
									const t = mappedCandidates[i]
									if (
										!completeLikedSongUrisSet.has(t.uri) &&
										availabilityChecks[i] &&
										!isTrashFiltered(t)
									) {
										const hasKnownArtist = (t.artists || []).some((a) =>
											knownArtistIds.has(a.id)
										)
										if (!hasKnownArtist) {
											validTracks.push(t)
										}
									}
								}

								if (validTracks.length > 0 && filled < quota) {
									let poolSize = 1
									const maxPool = Math.min(5, validTracks.length)

									for (let i = 0; i < maxPool - 1; i++) {
										if (
											validTracks[i + 1].playcount <
											validTracks[i].playcount * 0.4
										) {
											break
										}
										poolSize++
									}

									const pickIndex = Math.floor(Math.random() * poolSize)
									const trackToPick = validTracks[pickIndex]

									directTracks.push(trackToPick)
									trackToPick.artists.forEach((a) => knownArtistIds.add(a.id))
									filled++
								}
							}
						} catch (e) {}
					}
				}

				const workers = Array(Math.min(CONCURRENCY_LIMIT, queue.length))
					.fill(null)
					.map(() => worker())
				await Promise.all(workers)
				return filled
			}

			if (!isHeadless) setProgress('Picking...')
			const directCandidateTarget = 40
			let l4Pct = Math.random() * (0.1 - 0.05) + 0.05
			let l3Pct = Math.random() * (0.5 - 0.35) + 0.35
			let l2Pct = Math.random() * (0.3 - 0.2) + 0.2
			let targetL4 = Math.round(directCandidateTarget * l4Pct)
			let targetL3 = Math.round(directCandidateTarget * l3Pct)
			let targetL2 = Math.round(directCandidateTarget * l2Pct)
			let targetL1 = Math.max(
				0,
				directCandidateTarget - targetL4 - targetL3 - targetL2
			)

			let filledL4 = await fillQuotaFromPool(level4, targetL4)
			let deficitL4 = targetL4 - filledL4

			let filledL3 = await fillQuotaFromPool(level3, targetL3 + deficitL4)
			let deficitL3 = targetL3 + deficitL4 - filledL3

			let filledL2 = await fillQuotaFromPool(level2, targetL2 + deficitL3)
			let deficitL2 = targetL2 + deficitL3 - filledL2

			let filledL1 = await fillQuotaFromPool(level1, targetL1 + deficitL2)
			let deficitL1 = targetL1 + deficitL2 - filledL1

			if (deficitL1 > 0) {
				await fillQuotaFromPool(level2, deficitL1)
			}

			if (!isHeadless) setProgress('Expanding...')
			const seedCount = discoveryPlaylistSize > 50 ? 6 : 4
			const getValidSeeds = (
				primaryList: Array<{ id: string }>,
				fallbackListA: Array<{ id: string }>,
				fallbackListB: Array<{ id: string }>
			) => {
				if (primaryList && primaryList.length > 0)
					return shuffleArray(primaryList).slice(0, seedCount)
				if (fallbackListA && fallbackListA.length > 0)
					return shuffleArray(fallbackListA).slice(0, seedCount)
				if (fallbackListB && fallbackListB.length > 0)
					return shuffleArray(fallbackListB).slice(0, seedCount)
				return []
			}

			const seedsL4 = getValidSeeds(level4, level3, level2)
			const seedsL3 = getValidSeeds(level3, level2, level1)
			const seedsL2 = getValidSeeds(level2, level1, level3)
			const seedsL1 = getValidSeeds(level1, level2, level3)

			const allRadioSeeds = [
				...new Set(
					[...seedsL1, ...seedsL2, ...seedsL3, ...seedsL4].map(
						(a: { id: string }) => `spotify:artist:${a.id}`
					)
				),
			]
			const rawApiTracks = await fetchRadioTracks(allRadioSeeds, 300)

			let apiRecommendedTracks = []
			if (rawApiTracks.length > 0) {
				const availabilityChecks = await Promise.all(
					rawApiTracks.map((track) =>
						isTrackAvailable(track, tracks.getTrackPlayability)
					)
				)

				const seenApiUris = new Set<ClientData>()
				apiRecommendedTracks = rawApiTracks.filter((track, index) => {
					if (!availabilityChecks[index]) return false
					if (seenApiUris.has(track.uri)) return false
					seenApiUris.add(track.uri)

					if (completeLikedSongUrisSet.has(track.uri)) return false
					if (isTrashFiltered(track)) return false

					const hasKnownArtist = track.artists.some((a) =>
						knownArtistIds.has(a.id)
					)
					if (hasKnownArtist) return false

					return true
				})
			}

			if (!isHeadless) setProgress('Combining...')

			let allCandidates = []
			const uniqueUriSet = new Set<ClientData>()

			for (const t of directTracks) {
				if (!uniqueUriSet.has(t.uri)) {
					uniqueUriSet.add(t.uri)
					allCandidates.push(t)
				}
			}

			for (const t of apiRecommendedTracks) {
				if (!uniqueUriSet.has(t.uri)) {
					uniqueUriSet.add(t.uri)
					allCandidates.push(t)
				}
			}

			allCandidates = allCandidates.filter((track) => {
				if (track.album?.name) {
					const cleanAlbum = getCleanTitle(track.album.name)
					const primaryArtistUri =
						track.artists?.[0]?.uri || track.artists?.[0]?.name || 'Unknown'
					const fingerprint = `${cleanAlbum}|${primaryArtistUri}`

					const likedOnAlbum = albumFingerprintMap.get(fingerprint)
					if (likedOnAlbum) {
						if (discoveryStrictAlbumExclusion && likedOnAlbum.size >= 1) {
							return false
						} else if (
							!discoveryStrictAlbumExclusion &&
							likedOnAlbum.size >= 2
						) {
							return false
						} else if (
							!discoveryStrictAlbumExclusion &&
							likedOnAlbum.size === 1
						) {
							const likedUri = likedOnAlbum.values().next().value
							const likedId = likedUri ? likedUri.split(':')[2] : null
							const meta = likedId ? cachedLikedMetadata.get(likedId) : null
							if (
								meta &&
								meta.popularity !== undefined &&
								meta.popularity !== null &&
								meta.popularity < 75
							) {
								return false
							}
						}
					}
				}
				return true
			})

			if (allCandidates.length === 0)
				throw new Error(
					'Could not find enough tracks matching discovery criteria.'
				)

			if (!isHeadless) setProgress('Evaluating...')

			const profileTrackIds = [
				...new Set(tracksToProfile.map((t) => t.id || t.uri.split(':')[2])),
			].filter(Boolean)
			const candidateTrackIds = allCandidates
				.map((t) => t.id || t.uri.split(':')[2])
				.filter(Boolean)
			const allUrisForGenres = [
				...new Set([
					...tracksToProfile.map((t) => t.uri),
					...allCandidates.map((t) => t.uri),
				]),
			].filter(Boolean)

			const [allAudioStats, nativeGenresMap] = await Promise.all([
				getBatchTrackStats([...profileTrackIds, ...candidateTrackIds]),
				fetchNativeSpotifyTrackGenresBatch(allUrisForGenres),
			])

			const assignGenres = (t) => {
				const raw = (nativeGenresMap.get(t.uri) || []).filter(
					(g) =>
						g.score >= discovery.minimumGenreScore && !isCountryOnly(g.name)
				)
				const mapped = mapAndNormalizeGenres(
					raw.map((g) => ({ name: g.name, source: 'spotify_track' }))
				)
				t.genres = mapped.map((m) => ({
					name: normalizeGenre(m.name),
					score: resolveMappedGenreScore(m.name, raw, 0.5),
				}))
			}

			tracksToProfile.forEach((t) => {
				t.features = allAudioStats[t.id || t.uri.split(':')[2]]
				assignGenres(t)
			})

			const validProfiling = tracksToProfile.filter(
				(t) => t.features && t.features.energy != null
			)

			const genreDocFreq = new Map()
			validProfiling.forEach((t) => {
				const trackGenreMap = new Map()
				;(t.genres || []).forEach((g) => {
					if (!discovery.moodDescriptors.has(g.name)) {
						trackGenreMap.set(
							g.name,
							Math.max(trackGenreMap.get(g.name) || 0, g.score || 0.85)
						)
					}
				})
				trackGenreMap.forEach((score, name) => {
					genreDocFreq.set(name, (genreDocFreq.get(name) || 0) + score)
				})
			})

			if (genreDocFreq.size === 0) {
				validProfiling.forEach((t) => {
					;(t.genres || []).forEach((g) => {
						genreDocFreq.set(
							g.name,
							(genreDocFreq.get(g.name) || 0) + (g.score || 0.85)
						)
					})
				})
			}

			const topGenreTokens = Array.from(genreDocFreq.entries())
				.sort((a, b) => b[1] - a[1])
				.slice(0, 8)
				.map((e) => e[0])

			const dataVectors = validProfiling.map((t) => {
				const f = t.features
				const trackGenreSet = new Set<ClientData>(
					(t.genres || []).map((g) => g.name)
				)
				const genreDims = topGenreTokens.map((token) =>
					trackGenreSet.has(token) ? 0.35 : 0.0
				)
				return [
					...genreDims,
					(f.energy ?? 50) / 100,
					(f.valence ?? 50) / 100,
					(f.danceability ?? 50) / 100,
					(f.acousticness ?? 50) / 100,
					discovery.clamp(((f.tempo || 120) - 50) / 150, 0, 1),
				]
			})

			const pcaResult = discovery.pca(
				dataVectors,
				0.85,
				Math.min(6, dataVectors[0]?.length || 4)
			)
			let projected = pcaResult.projected
			if (
				!projected ||
				projected.length === 0 ||
				!projected[0] ||
				projected[0].length === 0
			) {
				projected = dataVectors
			}

			let maxK =
				validProfiling.length < 25
					? 1
					: Math.min(3, Math.max(1, Math.floor(validProfiling.length / 15)))
			let bestGMM = null
			let bestBIC = Infinity

			for (let k = 1; k <= maxK; k++) {
				const gmm = discovery.createClusterModel(k)
				if (gmm.fit(projected)) {
					if (gmm.bic < bestBIC) {
						bestBIC = gmm.bic
						bestGMM = gmm
					}
				}
			}

			if (!bestGMM) bestGMM = { k: 1, predict: () => [1.0] }

			let exemplars = []
			for (let c = 0; c < bestGMM.k; c++) {
				let clusterWeight = 0
				const members = []
				validProfiling.forEach((item, i) => {
					const resps = bestGMM.predict(projected[i])
					const w = resps[c]
					clusterWeight += w
					members.push({ item, weight: w, resp: resps[c] })
				})

				if (clusterWeight <= 0.01) continue
				members.forEach((m) => (m.normWeight = m.weight / clusterWeight))

				const featureMeans = { e: 0, v: 0, d: 0, a: 0, t: 0 }
				const genreWeights = new Map()
				let momentumScore = 0

				members.forEach((m) => {
					const f = m.item.features
					featureMeans.e += ((f.energy ?? 50) / 100) * m.normWeight
					featureMeans.v += ((f.valence ?? 50) / 100) * m.normWeight
					featureMeans.d += ((f.danceability ?? 50) / 100) * m.normWeight
					featureMeans.a += ((f.acousticness ?? 50) / 100) * m.normWeight
					featureMeans.t += ((f.tempo || 120) / 220) * m.normWeight

					;(m.item.genres || []).forEach((g) => {
						if (!discovery.moodDescriptors.has(g.name)) {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) || 0) +
									(g.score || 0.85) * m.normWeight
							)
						}
					})

					if (m.item.isRecent) {
						momentumScore += m.resp
					}
				})

				if (genreWeights.size === 0) {
					members.forEach((m) => {
						;(m.item.genres || []).forEach((g) => {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) || 0) +
									(g.score || 0.85) * m.normWeight
							)
						})
					})
				}

				const maxGWeight = Math.max(...genreWeights.values(), 1e-6)
				const genreProfile = Object.fromEntries(
					Array.from(genreWeights.entries())
						.sort((a, b) => b[1] - a[1])
						.slice(0, 35)
						.map(([name, weight]) => [name, weight / maxGWeight])
				)

				const clusterMass = clusterWeight / (validProfiling.length || 1)
				exemplars.push({
					id: c,
					mass: clusterMass,
					featureMeans,
					genreProfile,
					momentumScore,
				})
			}

			if (exemplars.length === 0) {
				exemplars.push({
					id: 0,
					mass: 1.0,
					featureMeans: { e: 0.5, v: 0.5, d: 0.5, a: 0.5, t: 0.54 },
					genreProfile: {},
					momentumScore: 1.0,
				})
			}

			const minMassThreshold = 0.18
			if (exemplars.length > 1) {
				const viableExemplars = exemplars.filter(
					(e) => e.mass >= minMassThreshold
				)
				if (
					viableExemplars.length > 0 &&
					viableExemplars.length < exemplars.length
				) {
					exemplars = viableExemplars
					let totalViableMass = exemplars.reduce((sum, e) => sum + e.mass, 0)
					exemplars.forEach((e) => (e.mass /= totalViableMass))
				} else if (viableExemplars.length === 0) {
					exemplars.sort((a, b) => b.mass - a.mass)
					exemplars = [exemplars[0]]
					exemplars[0].mass = 1.0
				}
			}

			let primaryAnchorCluster = exemplars[0]
			let highestMomentum = -1
			exemplars.forEach((e) => {
				if (e.momentumScore > highestMomentum) {
					highestMomentum = e.momentumScore
					primaryAnchorCluster = e
				} else if (
					e.momentumScore === highestMomentum &&
					e.mass > primaryAnchorCluster.mass
				) {
					primaryAnchorCluster = e
				}
			})

			const targetPlaylistCount = discoveryPlaylistSize
			let totalEffectiveMass = 0
			const totalMomentum = exemplars.reduce(
				(sum, e) => sum + e.momentumScore,
				0
			)
			exemplars.forEach((e) => {
				const momentumFactor =
					totalMomentum > 0
						? 0.4 + 0.6 * (e.momentumScore / totalMomentum)
						: 1.0
				e.effectiveMass = e.mass * momentumFactor
				totalEffectiveMass += e.effectiveMass
			})
			exemplars.forEach((e) => (e.effectiveMass /= totalEffectiveMass))

			let assignedTotal = 0
			exemplars.forEach((e) => {
				e.quota = Math.round(targetPlaylistCount * e.effectiveMass)
				assignedTotal += e.quota
			})

			while (assignedTotal > targetPlaylistCount) {
				const largest = exemplars.reduce(
					(max, e) => (e.quota > max.quota ? e : max),
					exemplars[0]
				)
				largest.quota--
				assignedTotal--
			}
			while (assignedTotal < targetPlaylistCount) {
				primaryAnchorCluster.quota++
				assignedTotal++
			}

			const candidatesWithFeatures = allCandidates.map((t) => {
				const withFeat = {
					...t,
					features: allAudioStats[t.id || t.uri.split(':')[2]],
				}
				assignGenres(withFeat)
				return withFeat
			})
			const candidatesWithPop = await fetchPopularityForMultipleTracks(
				candidatesWithFeatures,
				null
			)

			const scoreAgainstExemplar = (track, exemplar) => {
				const f = track.features
				let vibeScore = 50
				if (f && f.energy != null) {
					const e = f.energy / 100
					const v = (f.valence ?? 50) / 100
					const d = (f.danceability ?? 50) / 100
					const a = (f.acousticness ?? 50) / 100
					const t = (f.tempo || 120) / 220

					const diffE = Math.pow(e - exemplar.featureMeans.e, 2) * 1.8
					const diffV = Math.pow(v - exemplar.featureMeans.v, 2) * 1.8
					const diffT = Math.pow(t - exemplar.featureMeans.t, 2) * 1.4
					const diffA = Math.pow(a - exemplar.featureMeans.a, 2) * 1.2
					const diffD = Math.pow(d - exemplar.featureMeans.d, 2) * 0.6

					vibeScore = Math.max(
						0,
						100 * Math.exp(-(diffE + diffV + diffT + diffA + diffD) * 1.4)
					)
				}

				let genreScore = 50
				const candidateMusicalGenres = (track.genres || []).filter(
					(g) => !discovery.moodDescriptors.has(g.name)
				)
				const genresToScore =
					candidateMusicalGenres.length > 0
						? candidateMusicalGenres
						: track.genres

				if (genresToScore && genresToScore.length > 0) {
					const matches = genresToScore.map(
						(g) =>
							(exemplar.genreProfile[g.name] || 0) * Math.sqrt(g.score || 0.85)
					)
					if (matches.length > 0) {
						const peak = Math.max(...matches)
						const avg =
							matches.reduce((sum, val) => sum + val, 0) / matches.length
						genreScore = (peak * 0.7 + avg * 0.3) * 100
					}
					return candidateMusicalGenres.length > 0
						? vibeScore * 0.5 + genreScore * 0.5
						: vibeScore
				} else {
					return vibeScore
				}
			}

			candidatesWithPop.forEach((t) => {
				let bestScore = -1
				let bestClusterId = exemplars[0].id

				exemplars.forEach((e) => {
					const sc = scoreAgainstExemplar(t, e)
					if (sc > bestScore) {
						bestScore = sc
						bestClusterId = e.id
					}
				})

				if (
					t.popularity !== null &&
					t.popularity !== undefined &&
					t.popularity < 45
				) {
					bestScore += Math.max(0, (45 - t.popularity) * 0.22)
				}

				t.assignedClusterId = bestClusterId
				t.finalScore = Math.min(100, Math.max(0, bestScore))
				const fuzz = 0.85 + Math.random() * 0.3
				t.lotteryWeight = Math.pow(Math.max(0.1, t.finalScore * fuzz), 2)
			})

			if (!isHeadless) setProgress('Selecting...')
			const finalSelected = []
			const seenArtists = new Set<ClientData>()
			const seenAlbums = new Set<ClientData>()
			const anchorClusterSelectedUris = new Set<ClientData>()

			for (const cluster of exemplars) {
				const clusterCandidates = candidatesWithPop.filter(
					(t) => t.assignedClusterId === cluster.id && t.finalScore >= 30
				)
				let needed = cluster.quota

				while (needed > 0 && clusterCandidates.length > 0) {
					const totalWeight = clusterCandidates.reduce(
						(sum, t) => sum + t.lotteryWeight,
						0
					)
					if (totalWeight <= 0) break

					let r = Math.random() * totalWeight
					let selectedIdx = clusterCandidates.length - 1
					for (let i = 0; i < clusterCandidates.length; i++) {
						r -= clusterCandidates[i].lotteryWeight
						if (r <= 0) {
							selectedIdx = i
							break
						}
					}

					const track = clusterCandidates[selectedIdx]
					clusterCandidates.splice(selectedIdx, 1)

					const albumIdentifier =
						track.album?.id ||
						track.album?.uri ||
						track.album?.name?.toLowerCase().trim() ||
						track.albumName?.toLowerCase().trim()
					const allArtistIds =
						track.artists?.map((a) => a.id || a.uri).filter(Boolean) || []
					if (allArtistIds.length === 0 && track.artistName) {
						allArtistIds.push(track.artistName.toLowerCase().trim())
					}

					const hasArtistCollision = allArtistIds.some((id) =>
						seenArtists.has(id)
					)
					const hasAlbumCollision =
						albumIdentifier && seenAlbums.has(albumIdentifier)

					if (hasArtistCollision || hasAlbumCollision) {
						continue
					}

					allArtistIds.forEach((id) => seenArtists.add(id))
					if (albumIdentifier) seenAlbums.add(albumIdentifier)
					finalSelected.push(track)
					if (cluster.id === primaryAnchorCluster.id) {
						anchorClusterSelectedUris.add(track.uri)
					}
					needed--
				}
			}

			if (finalSelected.length < targetPlaylistCount) {
				const remainingPool = candidatesWithPop.filter(
					(t) =>
						!finalSelected.some((s) => s.uri === t.uri) && t.finalScore >= 30
				)
				remainingPool.sort((a, b) => {
					const aIsAnchor =
						a.assignedClusterId === primaryAnchorCluster.id ? 1 : 0
					const bIsAnchor =
						b.assignedClusterId === primaryAnchorCluster.id ? 1 : 0
					if (aIsAnchor !== bIsAnchor) return bIsAnchor - aIsAnchor
					return b.finalScore - a.finalScore
				})

				for (const candidate of remainingPool) {
					if (finalSelected.length >= targetPlaylistCount) break
					const allArtistIds =
						candidate.artists?.map((a) => a.id || a.uri).filter(Boolean) || []
					if (allArtistIds.length === 0 && candidate.artistName) {
						allArtistIds.push(candidate.artistName.toLowerCase().trim())
					}
					const albumIdentifier =
						candidate.album?.id ||
						candidate.album?.uri ||
						candidate.album?.name?.toLowerCase().trim() ||
						candidate.albumName?.toLowerCase().trim()

					if (
						allArtistIds.some((id) => seenArtists.has(id)) ||
						(albumIdentifier && seenAlbums.has(albumIdentifier))
					)
						continue

					allArtistIds.forEach((id) => seenArtists.add(id))
					if (albumIdentifier) seenAlbums.add(albumIdentifier)
					finalSelected.push(candidate)
					if (candidate.assignedClusterId === primaryAnchorCluster.id) {
						anchorClusterSelectedUris.add(candidate.uri)
					}
				}

				if (finalSelected.length < targetPlaylistCount) {
					const anyRemaining = candidatesWithPop.filter(
						(t) => !finalSelected.some((s) => s.uri === t.uri)
					)
					anyRemaining.sort((a, b) => {
						const aIsAnchor =
							a.assignedClusterId === primaryAnchorCluster.id ? 1 : 0
						const bIsAnchor =
							b.assignedClusterId === primaryAnchorCluster.id ? 1 : 0
						if (aIsAnchor !== bIsAnchor) return bIsAnchor - aIsAnchor
						return b.finalScore - a.finalScore
					})
					for (const candidate of anyRemaining) {
						if (finalSelected.length >= targetPlaylistCount) break
						const allArtistIds =
							candidate.artists?.map((a) => a.id || a.uri).filter(Boolean) || []
						if (allArtistIds.some((id) => seenArtists.has(id))) continue
						allArtistIds.forEach((id) => seenArtists.add(id))
						finalSelected.push(candidate)
						if (candidate.assignedClusterId === primaryAnchorCluster.id) {
							anchorClusterSelectedUris.add(candidate.uri)
						}
					}
				}

				if (finalSelected.length < targetPlaylistCount) {
					for (const candidate of candidatesWithPop) {
						if (finalSelected.length >= targetPlaylistCount) break
						if (finalSelected.some((s) => s.uri === candidate.uri)) continue
						finalSelected.push(candidate)
					}
				}
			}

			const tracksToSort = finalSelected.slice(0, targetPlaylistCount)

			if (!isHeadless) setProgress('Sorting...')
			const validForWave = tracksToSort.filter(
				(t) => t.features && t.features.energy != null
			)
			const others = tracksToSort.filter(
				(t) => !t.features || t.features.energy == null
			)

			const sortedTracks = await energyWaveSort(validForWave, 'wave', {
				anchorUris: anchorClusterSelectedUris,
			})
			const finalTracks = [...sortedTracks, ...others].slice(
				0,
				discoveryPlaylistSize
			)

			const trackUris = finalTracks.map((track) => track.uri)

			if (!isHeadless) setProgress('Creating...')
			const { playlist: newPlaylist, wasUpdated } = await targets.savePlaylist(
				vibeType,
				playlistDescription,
				trackUris
			)

			showNotification(
				`Playlist "${playlistName}" ${wasUpdated ? 'updated' : 'created'} successfully!`
			)
			if (!isHeadless) await navigateToPlaylist(newPlaylist)
			return
		}

		if (vibeType === 'recommendRecentVibe') {
			playlistName = 'Discovery: Recent Taste'
			playlistDescription =
				'Discover tracks matching your multi-genre recent vibe. Created by BoxsMix.'

			if (!isHeadless) setProgress('Profiling...')

			const [playedTracksRaw, shortTermTracks] = await Promise.all([
				getRecentlyPlayedTracks(),
				getTopItems('tracks', 'short_term', 50),
			])

			const now = Date.now()
			const cutoffDate = new Date()
			cutoffDate.setDate(cutoffDate.getDate() - 30)

			const recentLikes = allLikedSongs.filter(
				(t) => t.addedAt && new Date(t.addedAt) >= cutoffDate
			)
			const poolLikes =
				recentLikes.length >= 15 ? recentLikes : allLikedSongs.slice(0, 50)

			const corpusMap = new Map()
			const playOccurrenceMap = new Map()
			playedTracksRaw.forEach((t) => {
				if (t?.uri)
					playOccurrenceMap.set(t.uri, (playOccurrenceMap.get(t.uri) || 0) + 1)
			})

			const playedTrackUris = new Set<ClientData>()

			playedTracksRaw.forEach((t, idx) => {
				if (discovery.isLocal(t.uri)) return

				const isLiked =
					completeLikedSongUrisSet.has(t.uri) ||
					(t.isrc && likedIsrcs.has(t.isrc))
				const playCount = playOccurrenceMap.get(t.uri) || 1

				if (!isLiked && playCount < 2) return

				playedTrackUris.add(t.uri)

				const recencyRank = Math.exp(-idx / 25)
				const repeatMultiplier = playCount >= 2 ? 1.25 : 1.0
				const addedWeight = 1.4 * recencyRank * repeatMultiplier

				if (corpusMap.has(t.uri)) {
					const entry = corpusMap.get(t.uri)
					entry.weight += addedWeight
					entry.isPlayed = true
				} else {
					corpusMap.set(t.uri, {
						track: t,
						weight: addedWeight,
						isPlayed: true,
					})
				}
			})

			poolLikes.forEach((t) => {
				if (discovery.isLocal(t.uri)) return
				const daysAgo =
					(now - new Date(t.addedAt || now).getTime()) / (1000 * 60 * 60 * 24)
				const decayWeight = Math.exp(-0.05 * Math.max(0, daysAgo))
				if (corpusMap.has(t.uri)) {
					const entry = corpusMap.get(t.uri)
					entry.weight += decayWeight
				} else {
					corpusMap.set(t.uri, {
						track: t,
						weight: decayWeight,
						isPlayed: false,
					})
				}
			})

			shortTermTracks.forEach((t, idx) => {
				if (discovery.isLocal(t.uri)) return
				const rankWeight = Math.exp(-idx / 30)
				if (corpusMap.has(t.uri)) {
					const entry = corpusMap.get(t.uri)
					entry.weight += rankWeight
				} else {
					corpusMap.set(t.uri, {
						track: t,
						weight: rankWeight * 0.9,
						isPlayed: false,
					})
				}
			})

			const corpus = Array.from(corpusMap.values())
			if (corpus.length === 0)
				throw new Error(
					'Not enough listening history to build a recent taste profile.'
				)

			const corpusTracks = corpus.map((c) => c.track)
			const corpusTrackIds = corpusTracks
				.map((t) => t.id || t.uri.split(':')[2])
				.filter(Boolean)
			const corpusTrackUris = corpusTracks.map((t) => t.uri)

			const [corpusAudioStats, corpusNativeGenres, corpusTracksWithPop] =
				await Promise.all([
					getBatchTrackStats(corpusTrackIds),
					fetchNativeSpotifyTrackGenresBatch(corpusTrackUris),
					fetchPopularityForMultipleTracks(corpusTracks, null),
				])

			const corpusPopMap = new Map(
				corpusTracksWithPop.map((t) => [t.uri, t.popularity])
			)

			const validCorpus = []
			let totalCorpusWeight = 0

			corpus.forEach((item) => {
				const id = item.track.id || item.track.uri.split(':')[2]
				const stats = corpusAudioStats[id]
				if (!stats || stats.energy == null) return

				item.features = stats
				item.track.popularity =
					corpusPopMap.get(item.track.uri) ?? item.track.popularity ?? 50

				const rawGenres = (corpusNativeGenres.get(item.track.uri) || []).filter(
					(g) =>
						g.score >= discovery.minimumGenreScore && !isCountryOnly(g.name)
				)
				const mappedGenres = mapAndNormalizeGenres(
					rawGenres.map((g) => ({ name: g.name, source: 'spotify_track' }))
				)
				item.genres = mappedGenres.map((m) => ({
					name: normalizeGenre(m.name),
					score: resolveMappedGenreScore(m.name, rawGenres, 0.5),
				}))

				validCorpus.push(item)
				totalCorpusWeight += item.weight
			})

			if (validCorpus.length === 0)
				throw new Error('Could not extract audio features for recent tracks.')
			validCorpus.forEach((item) => (item.weight /= totalCorpusWeight))

			const genreDocFreq = new Map()
			validCorpus.forEach((item) => {
				const trackGenreMap = new Map()
				;(item.genres || []).forEach((g) => {
					if (!discovery.moodDescriptors.has(g.name)) {
						trackGenreMap.set(
							g.name,
							Math.max(trackGenreMap.get(g.name) || 0, g.score || 0.85)
						)
					}
				})
				trackGenreMap.forEach((score, name) => {
					genreDocFreq.set(name, (genreDocFreq.get(name) || 0) + score)
				})
			})

			if (genreDocFreq.size === 0) {
				validCorpus.forEach((item) => {
					;(item.genres || []).forEach((g) => {
						genreDocFreq.set(
							g.name,
							(genreDocFreq.get(g.name) || 0) + (g.score || 0.85)
						)
					})
				})
			}

			const topGenreTokens = Array.from(genreDocFreq.entries())
				.sort((a, b) => b[1] - a[1])
				.slice(0, 8)
				.map((e) => e[0])

			const dataVectors = validCorpus.map((item) => {
				const f = item.features
				const trackGenreSet = new Set<ClientData>(
					(item.genres || []).map((g) => g.name)
				)
				const genreDims = topGenreTokens.map((token) =>
					trackGenreSet.has(token) ? 0.35 : 0.0
				)
				return [
					...genreDims,
					(f.energy ?? 50) / 100,
					(f.valence ?? 50) / 100,
					(f.danceability ?? 50) / 100,
					(f.acousticness ?? 50) / 100,
					discovery.clamp(((f.tempo || 120) - 50) / 150, 0, 1),
				]
			})

			const pcaResult = discovery.pca(
				dataVectors,
				0.85,
				Math.min(6, dataVectors[0]?.length || 4)
			)
			let projected = pcaResult.projected
			if (
				!projected ||
				projected.length === 0 ||
				!projected[0] ||
				projected[0].length === 0
			) {
				projected = dataVectors
			}

			let maxK =
				validCorpus.length < 25
					? 1
					: Math.min(3, Math.max(1, Math.floor(validCorpus.length / 15)))
			let bestGMM = null
			let bestBIC = Infinity

			for (let k = 1; k <= maxK; k++) {
				const gmm = discovery.createClusterModel(k)
				if (gmm.fit(projected)) {
					if (gmm.bic < bestBIC) {
						bestBIC = gmm.bic
						bestGMM = gmm
					}
				}
			}

			if (!bestGMM) bestGMM = { k: 1, predict: () => [1.0] }

			let clusters = []
			for (let c = 0; c < bestGMM.k; c++) {
				let clusterWeight = 0
				const members = []
				validCorpus.forEach((item, i) => {
					const resps = bestGMM.predict(projected[i])
					const w = item.weight * resps[c]
					clusterWeight += w
					members.push({ item, resp: resps[c], weight: w })
				})

				if (clusterWeight <= 0.01) continue
				members.forEach((m) => (m.normWeight = m.weight / clusterWeight))

				const featureMeans = { e: 0, v: 0, d: 0, a: 0, t: 0 }
				const genreWeights = new Map()
				const moodWeights = new Map()
				let momentumScore = 0

				members.forEach((m) => {
					const f = m.item.features
					featureMeans.e += ((f.energy ?? 50) / 100) * m.normWeight
					featureMeans.v += ((f.valence ?? 50) / 100) * m.normWeight
					featureMeans.d += ((f.danceability ?? 50) / 100) * m.normWeight
					featureMeans.a += ((f.acousticness ?? 50) / 100) * m.normWeight
					featureMeans.t += ((f.tempo || 120) / 220) * m.normWeight

					m.item.genres.forEach((g) => {
						if (discovery.moodDescriptors.has(g.name)) {
							moodWeights.set(
								g.name,
								(moodWeights.get(g.name) || 0) + g.score * m.normWeight
							)
						} else {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) || 0) + g.score * m.normWeight
							)
						}
					})

					if (m.item.isPlayed) {
						momentumScore += m.resp
					}
				})

				if (genreWeights.size === 0) {
					members.forEach((m) => {
						;(m.item.genres || []).forEach((g) => {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) || 0) + g.score * m.normWeight
							)
						})
					})
				}

				const maxGWeight = Math.max(...genreWeights.values(), 1e-6)
				const normalizedGenreEntries = Array.from(genreWeights.entries())
					.sort((a, b) => b[1] - a[1])
					.slice(0, 35)
					.map(([name, weight]) => [name, weight / maxGWeight])

				const maxMWeight = Math.max(...moodWeights.values(), 1e-6)
				const normalizedMoodEntries = Array.from(moodWeights.entries())
					.sort((a, b) => b[1] - a[1])
					.slice(0, 20)
					.map(([name, weight]) => [name, weight / maxMWeight])

				const popProfile = new Array(10).fill(0)
				members.forEach((m) => {
					const pop = m.item.track.popularity ?? 50
					const bucket = Math.min(9, Math.floor(pop / 10))
					popProfile[bucket] += m.normWeight
				})

				clusters.push({
					id: c,
					mass: clusterWeight,
					members,
					featureMeans,
					genreProfile: Object.fromEntries(normalizedGenreEntries),
					moodProfile: Object.fromEntries(normalizedMoodEntries),
					popProfile,
					momentumScore,
				})
			}

			if (clusters.length === 0) {
				const members = validCorpus.map((item) => ({
					item,
					resp: 1.0,
					weight: item.weight,
					normWeight: item.weight,
				}))
				const featureMeans = { e: 0.5, v: 0.5, d: 0.5, a: 0.5, t: 0.54 }
				clusters.push({
					id: 0,
					mass: 1.0,
					members,
					featureMeans,
					genreProfile: {},
					moodProfile: {},
					popProfile: new Array(10).fill(0.1),
					momentumScore: 1.0,
				})
			}

			const minMassThreshold = 0.2
			if (clusters.length > 1) {
				const viableClusters = clusters.filter(
					(c) => c.mass >= minMassThreshold
				)
				if (
					viableClusters.length > 0 &&
					viableClusters.length < clusters.length
				) {
					clusters = viableClusters
					let totalViableMass = clusters.reduce((sum, c) => sum + c.mass, 0)
					clusters.forEach((c) => (c.mass /= totalViableMass))
				} else if (viableClusters.length === 0) {
					clusters.sort((a, b) => b.mass - a.mass)
					clusters = [clusters[0]]
					clusters[0].mass = 1.0
				}
			}

			let primaryAnchorCluster = clusters[0]
			let highestMomentum = -1
			clusters.forEach((c) => {
				if (c.momentumScore > highestMomentum) {
					highestMomentum = c.momentumScore
					primaryAnchorCluster = c
				} else if (
					c.momentumScore === highestMomentum &&
					c.mass > primaryAnchorCluster.mass
				) {
					primaryAnchorCluster = c
				}
			})

			const targetPlaylistCount = discoveryPlaylistSize
			const dynamicFloor = Math.max(6, Math.floor(targetPlaylistCount * 0.2))
			let assignedTotal = 0
			clusters.forEach((c) => {
				c.quota = Math.max(
					dynamicFloor,
					Math.round(targetPlaylistCount * c.mass)
				)
				assignedTotal += c.quota
			})

			while (assignedTotal > targetPlaylistCount) {
				const largest = clusters.reduce(
					(max, c) => (c.quota > max.quota ? c : max),
					clusters[0]
				)
				largest.quota--
				assignedTotal--
			}
			while (assignedTotal < targetPlaylistCount) {
				primaryAnchorCluster.quota++
				assignedTotal++
			}

			if (!isHeadless) setProgress('Expanding...')

			const clusterSeedMap = new Map()
			const totalTargetSeeds = 32

			await Promise.all(
				clusters.map(async (cluster) => {
					const clusterSeedUris = []
					const sortedMembers = [...cluster.members].sort(
						(a, b) => b.normWeight - a.normWeight
					)

					const clusterTracks = sortedMembers.map((m) => m.item.track)
					const deepCuts = clusterTracks.filter(
						(t) => (t.popularity ?? 50) < 50
					)
					const playedInCluster = clusterTracks.filter((t) =>
						playedTrackUris.has(t.uri)
					)
					const likedInCluster = clusterTracks.filter(
						(t) => !playedTrackUris.has(t.uri)
					)

					const addTrackSeed = (t) => {
						if (t && t.uri && !clusterSeedUris.includes(t.uri))
							clusterSeedUris.push(t.uri)
					}

					shuffleArray(playedInCluster).slice(0, 3).forEach(addTrackSeed)
					shuffleArray(likedInCluster).slice(0, 4).forEach(addTrackSeed)
					shuffleArray(deepCuts).slice(0, 3).forEach(addTrackSeed)

					const clusterArtists = []
					clusterTracks.forEach((t) => {
						const aId = t.artistUris?.[0]?.split(':')[2] || t.artists?.[0]?.id
						if (aId && !clusterArtists.some((a) => a.id === aId))
							clusterArtists.push({ id: aId })
					})

					if (clusterArtists.length > 0) {
						const l1Raw = await fetchRelatedBatch(clusterArtists, 12)
						const l1 = l1Raw.filter((a) => !knownArtistIds.has(a.id))
						let l2 = []
						if (l1.length > 0) {
							const l2Raw = await fetchRelatedBatch(l1, 12)
							l2 = l2Raw.filter((a) => !knownArtistIds.has(a.id))
						}

						const uniqueUnknownsMap = new Map()
						;[...l1, ...l2].forEach((a) => {
							if (!uniqueUnknownsMap.has(a.id)) {
								uniqueUnknownsMap.set(a.id, a)
							}
						})

						const unknownL1L2 = Array.from(uniqueUnknownsMap.values())
						const chosenUnknownArtists = shuffleArray(unknownL1L2).slice(0, 6)
						chosenUnknownArtists.forEach((a) => {
							clusterSeedUris.push(`spotify:artist:${a.id}`)
						})
					}

					let fillIdx = 0
					const perClusterTarget = Math.max(
						14,
						Math.floor(totalTargetSeeds / clusters.length)
					)
					while (
						clusterSeedUris.length < perClusterTarget &&
						fillIdx < clusterTracks.length
					) {
						addTrackSeed(clusterTracks[fillIdx])
						fillIdx++
					}

					clusterSeedMap.set(cluster.id, clusterSeedUris)
				})
			)

			const allSeededUrisWithCluster = []
			const clusterEntries = Array.from(clusterSeedMap.entries())
			const maxClusterSeeds = Math.max(
				0,
				...clusterEntries.map(([, list]) => list.length)
			)
			for (let sIdx = 0; sIdx < maxClusterSeeds; sIdx++) {
				for (const [clusterId, seedUris] of clusterEntries) {
					if (sIdx < seedUris.length) {
						allSeededUrisWithCluster.push({ uri: seedUris[sIdx], clusterId })
					}
				}
			}

			const uniqueSeedsToFetch = [
				...new Set(allSeededUrisWithCluster.map((s) => s.uri)),
			]
			const rawApiTracks = await fetchRadioTracks(uniqueSeedsToFetch, 400)

			if (rawApiTracks.length === 0)
				throw new Error(
					"Spotify Radio API didn't return recommendations. Try again!"
				)

			if (!isHeadless) setProgress('Excluding...')

			const recommendedUris = rawApiTracks.map((t) => t.uri)
			const fetchedRecommendedMetaMap = new Map()
			for (let i = 0; i < recommendedUris.length; i += 500) {
				const batch = recommendedUris.slice(i, i + 500)
				try {
					const res = await fetchCoreMetadataBatch(batch)
					res.forEach((val, key) => fetchedRecommendedMetaMap.set(key, val))
				} catch (e) {}
			}

			rawApiTracks.forEach((t) => {
				const meta = fetchedRecommendedMetaMap.get(t.uri)
				if (meta?.isrc) t.isrc = meta.isrc
			})

			const availabilityChecks = await Promise.all(
				rawApiTracks.map((track) =>
					isTrackAvailable(track, tracks.getTrackPlayability)
				)
			)

			const seedToClusterMap = new Map()
			allSeededUrisWithCluster.forEach((s) => {
				if (!seedToClusterMap.has(s.uri))
					seedToClusterMap.set(s.uri, s.clusterId)
			})

			const seenCandidateUris = new Set<ClientData>()
			const preFilteredTracks = rawApiTracks.filter((track, index) => {
				if (!availabilityChecks[index]) return false
				if (seenCandidateUris.has(track.uri)) return false
				seenCandidateUris.add(track.uri)

				if (completeLikedSongUrisSet.has(track.uri)) return false
				if (track.isrc && likedIsrcs.has(track.isrc)) return false
				if (isTrashFiltered(track)) return false

				const title = track.name.toLowerCase().trim()
				const likedArtistUrisForTitle = likedSongsFingerprintMap.get(title)
				if (likedArtistUrisForTitle) {
					const recommendedArtistUris = track.artists.map((a) => a.uri)
					if (
						recommendedArtistUris.some((uri) =>
							likedArtistUrisForTitle.has(uri)
						)
					)
						return false
				}
				return true
			})

			const excludedAlbumIds = new Set<ClientData>()
			const albumsToCheck = new Set<ClientData>()

			preFilteredTracks.forEach((track) => {
				const albumId = track.album?.id || track.album?.uri?.split(':')[2]
				if (!albumId) return

				if (track.album?.name) {
					const cleanAlbum = getCleanTitle(track.album.name)
					const primaryArtistUri =
						track.artists?.[0]?.uri || track.artists?.[0]?.name || 'Unknown'
					const fingerprint = `${cleanAlbum}|${primaryArtistUri}`

					const likedOnAlbum = albumFingerprintMap.get(fingerprint)
					if (likedOnAlbum) {
						if (discoveryStrictAlbumExclusion && likedOnAlbum.size >= 1) {
							excludedAlbumIds.add(albumId)
							return
						} else if (
							!discoveryStrictAlbumExclusion &&
							likedOnAlbum.size >= 2
						) {
							excludedAlbumIds.add(albumId)
							return
						} else if (
							!discoveryStrictAlbumExclusion &&
							likedOnAlbum.size === 1
						) {
							const likedUri = likedOnAlbum.values().next().value
							const likedId = likedUri ? likedUri.split(':')[2] : null
							const meta = likedId ? cachedLikedMetadata.get(likedId) : null
							if (
								meta &&
								meta.popularity !== undefined &&
								meta.popularity !== null &&
								meta.popularity < 75
							) {
								excludedAlbumIds.add(albumId)
								return
							}
						}
					}
				}
				albumsToCheck.add(albumId)
			})

			const albumIdsArray = Array.from(albumsToCheck).filter(
				(id) => !excludedAlbumIds.has(id)
			)
			const albumTrackUrisMap = await fetchAlbumTrackUrisBatch(albumIdsArray)

			for (const [albumId, uris] of albumTrackUrisMap.entries()) {
				let likedCount = 0
				let singleLikedUri = null
				for (const uri of uris) {
					if (completeLikedSongUrisSet.has(uri)) {
						likedCount++
						singleLikedUri = uri
						if (discoveryStrictAlbumExclusion || likedCount >= 2) {
							excludedAlbumIds.add(albumId)
							break
						}
					}
				}
				if (
					!discoveryStrictAlbumExclusion &&
					likedCount === 1 &&
					singleLikedUri
				) {
					const likedId = singleLikedUri.split(':')[2]
					const meta = cachedLikedMetadata.get(likedId)
					if (
						meta &&
						meta.popularity !== undefined &&
						meta.popularity !== null &&
						meta.popularity < 75
					) {
						excludedAlbumIds.add(albumId)
					}
				}
			}

			const cleanCandidatePool = preFilteredTracks.filter((track) => {
				const albumId = track.album?.id || track.album?.uri?.split(':')[2]
				return !albumId || !excludedAlbumIds.has(albumId)
			})

			if (cleanCandidatePool.length === 0)
				throw new Error(
					'All recommended tracks were filtered out by existing library rules.'
				)

			if (!isHeadless) setProgress('Evaluating...')

			const candidateTrackIds = cleanCandidatePool.map((t) => t.id)
			const candidateUrisForGenres = cleanCandidatePool.map((t) => t.uri)

			const [candidateStats, candidateGenresMap] = await Promise.all([
				getBatchTrackStats(candidateTrackIds),
				fetchNativeSpotifyTrackGenresBatch(candidateUrisForGenres),
			])

			const evaluatedCandidates = cleanCandidatePool.map((t) => {
				const stats = candidateStats[t.id]
				const rawGenres = (candidateGenresMap.get(t.uri) || []).filter(
					(g) =>
						g.score >= discovery.minimumGenreScore && !isCountryOnly(g.name)
				)
				const mappedGenres = mapAndNormalizeGenres(
					rawGenres.map((g) => ({ name: g.name, source: 'spotify_track' }))
				)
				const genres = mappedGenres.map((m) => ({
					name: normalizeGenre(m.name),
					score: resolveMappedGenreScore(m.name, rawGenres, 0.5),
				}))

				const nativeClusterId =
					seedToClusterMap.get(t._seedUri) ?? primaryAnchorCluster.id
				return {
					...t,
					features: stats,
					genres,
					assignedClusterId: nativeClusterId,
				}
			})

			const candidatesWithPop = await fetchPopularityForMultipleTracks(
				evaluatedCandidates,
				null
			)

			const scoreTrackAgainstClusterProfile = (track, cluster) => {
				const f = track.features
				let vibeScore = 50
				if (f && f.energy != null) {
					const e = f.energy / 100
					const v = (f.valence ?? 50) / 100
					const d = (f.danceability ?? 50) / 100
					const a = (f.acousticness ?? 50) / 100
					const t = (f.tempo || 120) / 220

					const diffE = Math.pow(e - cluster.featureMeans.e, 2) * 1.8
					const diffV = Math.pow(v - cluster.featureMeans.v, 2) * 1.8
					const diffT = Math.pow(t - cluster.featureMeans.t, 2) * 1.4
					const diffA = Math.pow(a - cluster.featureMeans.a, 2) * 1.2
					const diffD = Math.pow(d - cluster.featureMeans.d, 2) * 0.6

					vibeScore = Math.max(
						0,
						100 * Math.exp(-(diffE + diffV + diffT + diffA + diffD) * 1.4)
					)
				}

				const musicalGenres = (track.genres || []).filter(
					(g) => !discovery.moodDescriptors.has(g.name)
				)
				const moodGenres = (track.genres || []).filter((g) =>
					discovery.moodDescriptors.has(g.name)
				)

				let musicalScore = null
				if (musicalGenres.length > 0) {
					const matches = musicalGenres.map(
						(g) =>
							(cluster.genreProfile[g.name] || 0) * Math.sqrt(g.score || 0.85)
					)
					const peak = Math.max(...matches)
					const avg =
						matches.reduce((sum, val) => sum + val, 0) / matches.length
					musicalScore = (peak * 0.7 + avg * 0.3) * 100
				}

				let moodScore = null
				if (moodGenres.length > 0 && cluster.moodProfile) {
					const matches = moodGenres.map(
						(g) =>
							(cluster.moodProfile[g.name] || 0) * Math.sqrt(g.score || 0.85)
					)
					const peak = Math.max(...matches)
					const avg =
						matches.reduce((sum, val) => sum + val, 0) / matches.length
					moodScore = (peak * 0.7 + avg * 0.3) * 100
				}

				let genreComponent
				if (musicalScore !== null && moodScore !== null) {
					genreComponent = musicalScore * 0.75 + moodScore * 0.25
				} else if (musicalScore !== null) {
					genreComponent = musicalScore
				} else if (moodScore !== null) {
					genreComponent = vibeScore * 0.7 + moodScore * 0.3
				} else {
					genreComponent = vibeScore
				}

				let combinedScore = vibeScore * 0.5 + genreComponent * 0.5

				if (
					track.popularity !== null &&
					track.popularity !== undefined &&
					cluster.popProfile
				) {
					const bucket = Math.min(9, Math.floor(track.popularity / 10))
					const popWeight = cluster.popProfile[bucket] || 0
					combinedScore = combinedScore * 0.85 + popWeight * 15
				}

				return Math.min(100, Math.max(0, combinedScore))
			}

			candidatesWithPop.forEach((t) => {
				let nativeCluster =
					clusters.find((c) => c.id === t.assignedClusterId) ||
					primaryAnchorCluster
				let nativeScore = scoreTrackAgainstClusterProfile(t, nativeCluster)
				let assignedId = nativeCluster.id
				let finalScore = nativeScore

				if (clusters.length > 1) {
					let bestSiblingId = null
					let bestSiblingScore = -1
					for (const sibling of clusters) {
						if (sibling.id === nativeCluster.id) continue
						const siblingScore = scoreTrackAgainstClusterProfile(t, sibling)
						if (siblingScore > bestSiblingScore) {
							bestSiblingScore = siblingScore
							bestSiblingId = sibling.id
						}
					}
					if (
						bestSiblingId !== null &&
						(bestSiblingScore > nativeScore + 15 ||
							(nativeScore < 55 && bestSiblingScore > 72))
					) {
						assignedId = bestSiblingId
						finalScore = bestSiblingScore
					}
				}

				const fuzz = 0.85 + Math.random() * 0.3
				t.assignedClusterId = assignedId
				t.finalScore = finalScore
				t.lotteryWeight = Math.pow(Math.max(0.1, finalScore * fuzz), 2)
			})

			if (!isHeadless) setProgress('Selecting...')

			const finalSelected = []
			const globalSeenArtists = new Set<ClientData>()
			const globalSeenAlbums = new Set<ClientData>()
			const anchorClusterSelectedUris = new Set<ClientData>()

			for (const cluster of clusters) {
				const clusterCandidates = candidatesWithPop.filter(
					(t) => t.assignedClusterId === cluster.id && t.finalScore >= 30
				)
				let needed = cluster.quota

				while (needed > 0 && clusterCandidates.length > 0) {
					const totalWeight = clusterCandidates.reduce(
						(sum, t) => sum + t.lotteryWeight,
						0
					)
					if (totalWeight <= 0) break

					let r = Math.random() * totalWeight
					let pickIdx = clusterCandidates.length - 1
					for (let i = 0; i < clusterCandidates.length; i++) {
						r -= clusterCandidates[i].lotteryWeight
						if (r <= 0) {
							pickIdx = i
							break
						}
					}

					const candidate = clusterCandidates[pickIdx]
					clusterCandidates.splice(pickIdx, 1)

					const albumId =
						candidate.album?.id ||
						candidate.album?.uri ||
						candidate.album?.name?.toLowerCase().trim()
					const allArtistIds =
						candidate.artists?.map((a) => a.id || a.uri).filter(Boolean) || []
					if (allArtistIds.length === 0 && candidate.artistName) {
						allArtistIds.push(candidate.artistName.toLowerCase().trim())
					}

					const hasArtistCollision = allArtistIds.some((id) =>
						globalSeenArtists.has(id)
					)
					const hasAlbumCollision = albumId && globalSeenAlbums.has(albumId)

					if (hasArtistCollision || hasAlbumCollision) continue

					allArtistIds.forEach((id) => globalSeenArtists.add(id))
					if (albumId) globalSeenAlbums.add(albumId)

					finalSelected.push(candidate)
					if (cluster.id === primaryAnchorCluster.id) {
						anchorClusterSelectedUris.add(candidate.uri)
					}
					needed--
				}
			}

			if (finalSelected.length < targetPlaylistCount) {
				const remainingPool = candidatesWithPop.filter(
					(t) => !finalSelected.some((s) => s.uri === t.uri)
				)
				remainingPool.sort((a, b) => b.finalScore - a.finalScore)

				for (const candidate of remainingPool) {
					if (finalSelected.length >= targetPlaylistCount) break
					const allArtistIds =
						candidate.artists?.map((a) => a.id || a.uri).filter(Boolean) || []
					if (allArtistIds.length === 0 && candidate.artistName) {
						allArtistIds.push(candidate.artistName.toLowerCase().trim())
					}
					const hasArtistCollision = allArtistIds.some((id) =>
						globalSeenArtists.has(id)
					)
					if (hasArtistCollision) continue

					allArtistIds.forEach((id) => globalSeenArtists.add(id))
					finalSelected.push(candidate)
					if (candidate.assignedClusterId === primaryAnchorCluster.id) {
						anchorClusterSelectedUris.add(candidate.uri)
					}
				}

				if (finalSelected.length < targetPlaylistCount) {
					const secondarySeenArtists = new Set(
						finalSelected
							.map(
								(t) =>
									t.artists?.[0]?.id ||
									t.artists?.[0]?.uri ||
									t.artistName?.toLowerCase().trim()
							)
							.filter(Boolean)
					)
					for (const candidate of remainingPool) {
						if (finalSelected.length >= targetPlaylistCount) break
						if (finalSelected.some((s) => s.uri === candidate.uri)) continue
						const leadArtistId =
							candidate.artists?.[0]?.id ||
							candidate.artists?.[0]?.uri ||
							candidate.artistName?.toLowerCase().trim()
						if (leadArtistId && secondarySeenArtists.has(leadArtistId)) continue

						if (leadArtistId) secondarySeenArtists.add(leadArtistId)
						finalSelected.push(candidate)
						if (candidate.assignedClusterId === primaryAnchorCluster.id) {
							anchorClusterSelectedUris.add(candidate.uri)
						}
					}
				}

				if (finalSelected.length < targetPlaylistCount) {
					for (const candidate of remainingPool) {
						if (finalSelected.length >= targetPlaylistCount) break
						if (finalSelected.some((s) => s.uri === candidate.uri)) continue
						finalSelected.push(candidate)
						if (candidate.assignedClusterId === primaryAnchorCluster.id) {
							anchorClusterSelectedUris.add(candidate.uri)
						}
					}
				}
			}

			if (!isHeadless) setProgress('Sorting...')

			const validForWave = finalSelected.filter(
				(t) => t.features && t.features.energy != null
			)
			const others = finalSelected.filter(
				(t) => !t.features || t.features.energy == null
			)

			const sortedTracks = await energyWaveSort(validForWave, 'wave', {
				anchorUris: anchorClusterSelectedUris,
			})
			const finalTracks = [...sortedTracks, ...others].slice(
				0,
				targetPlaylistCount
			)
			const trackUris = finalTracks.map((track) => track.uri)

			if (!isHeadless) setProgress('Creating...')
			const { playlist: newPlaylist, wasUpdated } = await targets.savePlaylist(
				vibeType,
				playlistDescription,
				trackUris
			)

			showNotification(
				`Playlist "${playlistName}" ${wasUpdated ? 'updated' : 'created'} successfully!`
			)
			if (!isHeadless) await navigateToPlaylist(newPlaylist)
			return
		}

		if (vibeType === 'recommendAllTime') {
			playlistName = 'Discovery: All-Time Taste'
			playlistDescription =
				'Discover tracks matching your long-term taste. Created by BoxsMix.'

			if (!isHeadless) setProgress('Profiling...')

			const thirtyDaysAgo = new Date()
			thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

			let longTermTracks = await getTopItems('tracks', 'long_term', 250)
			if (longTermTracks.length < 10) {
				const fallbackTracks = await getTopItems('tracks', 'medium_term', 150)
				longTermTracks = [...longTermTracks, ...fallbackTracks]
			}

			const historicalLikes = allLikedSongs.filter(
				(t) => !t.addedAt || new Date(t.addedAt) < thirtyDaysAgo
			)
			const likedPool =
				historicalLikes.length >= 20 ? historicalLikes : allLikedSongs

			const corpusMap = new Map()

			longTermTracks.forEach((t, idx) => {
				if (discovery.isLocal(t.uri)) return
				const rankWeight = Math.exp(-idx / 80) * 1.5
				corpusMap.set(t.uri, {
					track: t,
					weight: rankWeight,
				})
			})

			shuffleArray(likedPool)
				.slice(0, 200)
				.forEach((t) => {
					if (discovery.isLocal(t.uri)) return
					if (corpusMap.has(t.uri)) {
						corpusMap.get(t.uri).weight += 1.0
					} else {
						corpusMap.set(t.uri, {
							track: t,
							weight: 1.0,
						})
					}
				})

			const corpus = Array.from(corpusMap.values())
			if (corpus.length === 0)
				throw new Error(
					'Not enough listening history to build an all-time taste profile.'
				)

			const corpusTracks = corpus.map((c) => c.track)
			const corpusTrackIds = corpusTracks
				.map((t) => t.id || t.uri.split(':')[2])
				.filter(Boolean)
			const corpusTrackUris = corpusTracks.map((t) => t.uri)

			const [corpusAudioStats, corpusNativeGenres, corpusTracksWithPop] =
				await Promise.all([
					getBatchTrackStats(corpusTrackIds),
					fetchNativeSpotifyTrackGenresBatch(corpusTrackUris),
					fetchPopularityForMultipleTracks(corpusTracks, null),
				])

			const corpusPopMap = new Map(
				corpusTracksWithPop.map((t) => [t.uri, t.popularity])
			)
			const validCorpus = []
			let totalCorpusWeight = 0

			corpus.forEach((item) => {
				const id = item.track.id || item.track.uri.split(':')[2]
				const stats = corpusAudioStats[id]
				if (!stats || stats.energy == null) return

				item.features = stats
				item.track.popularity =
					corpusPopMap.get(item.track.uri) ?? item.track.popularity ?? 50

				const rawGenres = (corpusNativeGenres.get(item.track.uri) || []).filter(
					(g) =>
						g.score >= discovery.minimumGenreScore && !isCountryOnly(g.name)
				)
				const mappedGenres = mapAndNormalizeGenres(
					rawGenres.map((g) => ({ name: g.name, source: 'spotify_track' }))
				)
				item.genres = mappedGenres.map((m) => ({
					name: normalizeGenre(m.name),
					score: resolveMappedGenreScore(m.name, rawGenres, 0.5),
				}))

				validCorpus.push(item)
				totalCorpusWeight += item.weight
			})

			if (validCorpus.length === 0)
				throw new Error('Could not extract audio features for all-time tracks.')
			validCorpus.forEach((item) => (item.weight /= totalCorpusWeight))

			const genreDocFreq = new Map()
			validCorpus.forEach((item) => {
				const trackGenreMap = new Map()
				;(item.genres || []).forEach((g) => {
					if (!discovery.moodDescriptors.has(g.name)) {
						trackGenreMap.set(
							g.name,
							Math.max(trackGenreMap.get(g.name) || 0, g.score || 0.85)
						)
					}
				})
				trackGenreMap.forEach((score, name) => {
					genreDocFreq.set(name, (genreDocFreq.get(name) || 0) + score)
				})
			})

			if (genreDocFreq.size === 0) {
				validCorpus.forEach((item) => {
					;(item.genres || []).forEach((g) => {
						genreDocFreq.set(
							g.name,
							(genreDocFreq.get(g.name) || 0) + (g.score || 0.85)
						)
					})
				})
			}

			const topGenreTokens = Array.from(genreDocFreq.entries())
				.sort((a, b) => b[1] - a[1])
				.slice(0, 8)
				.map((e) => e[0])

			const dataVectors = validCorpus.map((item) => {
				const f = item.features
				const trackGenreSet = new Set<ClientData>(
					(item.genres || []).map((g) => g.name)
				)
				const genreDims = topGenreTokens.map((token) =>
					trackGenreSet.has(token) ? 0.35 : 0.0
				)
				return [
					...genreDims,
					(f.energy ?? 50) / 100,
					(f.valence ?? 50) / 100,
					(f.danceability ?? 50) / 100,
					(f.acousticness ?? 50) / 100,
					discovery.clamp(((f.tempo || 120) - 50) / 150, 0, 1),
				]
			})

			const pcaResult = discovery.pca(
				dataVectors,
				0.85,
				Math.min(6, dataVectors[0]?.length || 4)
			)
			let projected = pcaResult.projected
			if (
				!projected ||
				projected.length === 0 ||
				!projected[0] ||
				projected[0].length === 0
			) {
				projected = dataVectors
			}

			let maxK =
				validCorpus.length < 30
					? 1
					: Math.min(3, Math.max(1, Math.floor(validCorpus.length / 25)))
			let bestGMM = null
			let bestBIC = Infinity

			for (let k = 1; k <= maxK; k++) {
				const gmm = discovery.createClusterModel(k)
				if (gmm.fit(projected)) {
					if (gmm.bic < bestBIC) {
						bestBIC = gmm.bic
						bestGMM = gmm
					}
				}
			}

			if (!bestGMM) bestGMM = { k: 1, predict: () => [1.0] }

			let pillars = []
			for (let c = 0; c < bestGMM.k; c++) {
				let clusterWeight = 0
				const members = []
				validCorpus.forEach((item, i) => {
					const resps = bestGMM.predict(projected[i])
					const w = item.weight * resps[c]
					clusterWeight += w
					members.push({ item, resp: resps[c], weight: w })
				})

				if (clusterWeight <= 0.01) continue
				members.forEach((m) => (m.normWeight = m.weight / clusterWeight))

				const featureMeans = { e: 0, v: 0, d: 0, a: 0, t: 0 }
				const genreWeights = new Map()

				members.forEach((m) => {
					const f = m.item.features
					featureMeans.e += ((f.energy ?? 50) / 100) * m.normWeight
					featureMeans.v += ((f.valence ?? 50) / 100) * m.normWeight
					featureMeans.d += ((f.danceability ?? 50) / 100) * m.normWeight
					featureMeans.a += ((f.acousticness ?? 50) / 100) * m.normWeight
					featureMeans.t += ((f.tempo || 120) / 220) * m.normWeight

					m.item.genres.forEach((g) => {
						if (!discovery.moodDescriptors.has(g.name)) {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) || 0) + g.score * m.normWeight
							)
						}
					})
				})

				if (genreWeights.size === 0) {
					members.forEach((m) => {
						;(m.item.genres || []).forEach((g) => {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) || 0) + g.score * m.normWeight
							)
						})
					})
				}

				const maxGWeight = Math.max(...genreWeights.values(), 1e-6)
				const normalizedGenreEntries = Array.from(genreWeights.entries())
					.sort((a, b) => b[1] - a[1])
					.slice(0, 35)
					.map(([name, weight]) => [name, weight / maxGWeight])

				const popProfile = new Array(10).fill(0)
				members.forEach((m) => {
					const pop = m.item.track.popularity ?? 50
					const bucket = Math.min(9, Math.floor(pop / 10))
					popProfile[bucket] += m.normWeight
				})

				pillars.push({
					id: c,
					mass: clusterWeight,
					members,
					featureMeans,
					genreProfile: Object.fromEntries(normalizedGenreEntries),
					popProfile,
				})
			}

			if (pillars.length === 0) {
				const members = validCorpus.map((item) => ({
					item,
					resp: 1.0,
					weight: item.weight,
					normWeight: item.weight,
				}))
				pillars.push({
					id: 0,
					mass: 1.0,
					members,
					featureMeans: { e: 0.5, v: 0.5, d: 0.5, a: 0.5, t: 0.54 },
					genreProfile: {},
					popProfile: new Array(10).fill(0.1),
				})
			}

			const minMassThreshold = 0.18
			if (pillars.length > 1) {
				const viablePillars = pillars.filter((p) => p.mass >= minMassThreshold)
				if (viablePillars.length > 0 && viablePillars.length < pillars.length) {
					pillars = viablePillars
					let totalViableMass = pillars.reduce((sum, p) => sum + p.mass, 0)
					pillars.forEach((p) => (p.mass /= totalViableMass))
				} else if (viablePillars.length === 0) {
					pillars.sort((a, b) => b.mass - a.mass)
					pillars = [pillars[0]]
					pillars[0].mass = 1.0
				}
			}

			let dominantPillar = pillars.reduce(
				(max, p) => (p.mass > max.mass ? p : max),
				pillars[0]
			)

			const targetPlaylistCount = discoveryPlaylistSize
			const dynamicFloor = Math.max(8, Math.floor(targetPlaylistCount * 0.2))
			let assignedTotal = 0
			pillars.forEach((p) => {
				p.quota = Math.max(
					dynamicFloor,
					Math.round(targetPlaylistCount * p.mass)
				)
				assignedTotal += p.quota
			})

			while (assignedTotal > targetPlaylistCount) {
				const largest = pillars.reduce(
					(max, p) => (p.quota > max.quota ? p : max),
					pillars[0]
				)
				largest.quota--
				assignedTotal--
			}
			while (assignedTotal < targetPlaylistCount) {
				dominantPillar.quota++
				assignedTotal++
			}

			if (!isHeadless) setProgress('Expanding...')

			const pillarSeedMap = new Map()
			const totalTargetSeeds = 34

			await Promise.all(
				pillars.map(async (pillar) => {
					const pillarSeedUris = []
					const sortedMembers = [...pillar.members].sort(
						(a, b) => b.normWeight - a.normWeight
					)
					const pillarTracks = sortedMembers.map((m) => m.item.track)

					const deepCuts = pillarTracks.filter((t) => (t.popularity ?? 50) < 50)
					const stapleTracks = pillarTracks.slice(0, 15)

					const addTrackSeed = (t) => {
						if (t && t.uri && !pillarSeedUris.includes(t.uri))
							pillarSeedUris.push(t.uri)
					}

					shuffleArray(stapleTracks).slice(0, 3).forEach(addTrackSeed)
					shuffleArray(deepCuts).slice(0, 3).forEach(addTrackSeed)

					const pillarArtists = []
					pillarTracks.forEach((t) => {
						const aId = t.artistUris?.[0]?.split(':')[2] || t.artists?.[0]?.id
						if (aId && !pillarArtists.some((a) => a.id === aId))
							pillarArtists.push({ id: aId })
					})

					if (pillarArtists.length > 0) {
						const l1Raw = await fetchRelatedBatch(pillarArtists, 12)
						const l1 = l1Raw.filter((a) => !knownArtistIds.has(a.id))
						let l2 = []
						let l3 = []

						if (l1.length > 0) {
							const l2Raw = await fetchRelatedBatch(l1, 12)
							l2 = l2Raw.filter((a) => !knownArtistIds.has(a.id))
						}

						if (l2.length >= 2) {
							const l3Raw = await fetchRelatedBatch(l2, 12)
							l3 = l3Raw.filter((a) => !knownArtistIds.has(a.id))
						}

						const uniqueUnknownsMap = new Map()
						;[...l1, ...l2, ...l3].forEach((a) => {
							if (!uniqueUnknownsMap.has(a.id)) {
								uniqueUnknownsMap.set(a.id, a)
							}
						})

						const unknownL1L2L3 = Array.from(uniqueUnknownsMap.values())
						shuffleArray(unknownL1L2L3)
							.slice(0, 6)
							.forEach((a) => {
								pillarSeedUris.push(`spotify:artist:${a.id}`)
							})
					}

					let fillIdx = 0
					const perPillarTarget = Math.max(
						10,
						Math.floor(totalTargetSeeds / pillars.length)
					)
					while (
						pillarSeedUris.length < perPillarTarget &&
						fillIdx < pillarTracks.length
					) {
						addTrackSeed(pillarTracks[fillIdx])
						fillIdx++
					}

					pillarSeedMap.set(pillar.id, pillarSeedUris)
				})
			)

			const allSeededUrisWithPillar = []
			const pillarEntries = Array.from(pillarSeedMap.entries())
			const maxPillarSeeds = Math.max(
				0,
				...pillarEntries.map(([, list]) => list.length)
			)
			for (let sIdx = 0; sIdx < maxPillarSeeds; sIdx++) {
				for (const [pillarId, seedUris] of pillarEntries) {
					if (sIdx < seedUris.length) {
						allSeededUrisWithPillar.push({ uri: seedUris[sIdx], pillarId })
					}
				}
			}

			const uniqueSeedsToFetch = [
				...new Set(allSeededUrisWithPillar.map((s) => s.uri)),
			]
			const rawApiTracks = await fetchRadioTracks(uniqueSeedsToFetch, 350)

			if (rawApiTracks.length === 0)
				throw new Error(
					"Spotify Radio API didn't return recommendations. Try again!"
				)

			if (!isHeadless) setProgress('Excluding...')

			const recommendedUris = rawApiTracks.map((t) => t.uri)
			const fetchedRecommendedMetaMap = new Map()
			for (let i = 0; i < recommendedUris.length; i += 500) {
				const batch = recommendedUris.slice(i, i + 500)
				try {
					const res = await fetchCoreMetadataBatch(batch)
					res.forEach((val, key) => fetchedRecommendedMetaMap.set(key, val))
				} catch (e) {}
			}

			rawApiTracks.forEach((t) => {
				const meta = fetchedRecommendedMetaMap.get(t.uri)
				if (meta?.isrc) t.isrc = meta.isrc
			})

			const availabilityChecks = await Promise.all(
				rawApiTracks.map((track) =>
					isTrackAvailable(track, tracks.getTrackPlayability)
				)
			)

			const seedToPillarMap = new Map()
			allSeededUrisWithPillar.forEach((s) => {
				if (!seedToPillarMap.has(s.uri)) seedToPillarMap.set(s.uri, s.pillarId)
			})

			const seenCandidateUris = new Set<ClientData>()
			const preFilteredTracks = rawApiTracks.filter((track, index) => {
				if (!availabilityChecks[index]) return false
				if (seenCandidateUris.has(track.uri)) return false
				seenCandidateUris.add(track.uri)

				if (completeLikedSongUrisSet.has(track.uri)) return false
				if (track.isrc && likedIsrcs.has(track.isrc)) return false
				if (isTrashFiltered(track)) return false

				const title = track.name.toLowerCase().trim()
				const likedArtistUrisForTitle = likedSongsFingerprintMap.get(title)
				if (likedArtistUrisForTitle) {
					const recommendedArtistUris = track.artists.map((a) => a.uri)
					if (
						recommendedArtistUris.some((uri) =>
							likedArtistUrisForTitle.has(uri)
						)
					)
						return false
				}
				return true
			})

			const excludedAlbumIds = new Set<ClientData>()
			const albumsToCheck = new Set<ClientData>()

			preFilteredTracks.forEach((track) => {
				const albumId = track.album?.id || track.album?.uri?.split(':')[2]
				if (!albumId) return

				if (track.album?.name) {
					const cleanAlbum = getCleanTitle(track.album.name)
					const primaryArtistUri =
						track.artists?.[0]?.uri || track.artists?.[0]?.name || 'Unknown'
					const fingerprint = `${cleanAlbum}|${primaryArtistUri}`

					const likedOnAlbum = albumFingerprintMap.get(fingerprint)
					if (likedOnAlbum) {
						if (discoveryStrictAlbumExclusion && likedOnAlbum.size >= 1) {
							excludedAlbumIds.add(albumId)
							return
						} else if (
							!discoveryStrictAlbumExclusion &&
							likedOnAlbum.size >= 2
						) {
							excludedAlbumIds.add(albumId)
							return
						} else if (
							!discoveryStrictAlbumExclusion &&
							likedOnAlbum.size === 1
						) {
							const likedUri = likedOnAlbum.values().next().value
							const likedId = likedUri ? likedUri.split(':')[2] : null
							const meta = likedId ? cachedLikedMetadata.get(likedId) : null
							if (
								meta &&
								meta.popularity !== undefined &&
								meta.popularity !== null &&
								meta.popularity < 75
							) {
								excludedAlbumIds.add(albumId)
								return
							}
						}
					}
				}
				albumsToCheck.add(albumId)
			})

			const albumIdsArray = Array.from(albumsToCheck).filter(
				(id) => !excludedAlbumIds.has(id)
			)
			const albumTrackUrisMap = await fetchAlbumTrackUrisBatch(albumIdsArray)

			for (const [albumId, uris] of albumTrackUrisMap.entries()) {
				let likedCount = 0
				let singleLikedUri = null
				for (const uri of uris) {
					if (completeLikedSongUrisSet.has(uri)) {
						likedCount++
						singleLikedUri = uri
						if (discoveryStrictAlbumExclusion || likedCount >= 2) {
							excludedAlbumIds.add(albumId)
							break
						}
					}
				}
				if (
					!discoveryStrictAlbumExclusion &&
					likedCount === 1 &&
					singleLikedUri
				) {
					const likedId = singleLikedUri.split(':')[2]
					const meta = cachedLikedMetadata.get(likedId)
					if (
						meta &&
						meta.popularity !== undefined &&
						meta.popularity !== null &&
						meta.popularity < 75
					) {
						excludedAlbumIds.add(albumId)
					}
				}
			}

			const cleanCandidatePool = preFilteredTracks.filter((track) => {
				const albumId = track.album?.id || track.album?.uri?.split(':')[2]
				return !albumId || !excludedAlbumIds.has(albumId)
			})

			if (cleanCandidatePool.length === 0)
				throw new Error(
					'All recommended tracks were already known or filtered out.'
				)

			if (!isHeadless) setProgress('Evaluating...')

			const candidateTrackIds = cleanCandidatePool.map((t) => t.id)
			const candidateUrisForGenres = cleanCandidatePool.map((t) => t.uri)

			const [candidateStats, candidateGenresMap] = await Promise.all([
				getBatchTrackStats(candidateTrackIds),
				fetchNativeSpotifyTrackGenresBatch(candidateUrisForGenres),
			])

			const evaluatedCandidates = cleanCandidatePool.map((t) => {
				const stats = candidateStats[t.id]
				const rawGenres = (candidateGenresMap.get(t.uri) || []).filter(
					(g) =>
						g.score >= discovery.minimumGenreScore && !isCountryOnly(g.name)
				)
				const mappedGenres = mapAndNormalizeGenres(
					rawGenres.map((g) => ({ name: g.name, source: 'spotify_track' }))
				)
				const genres = mappedGenres.map((m) => ({
					name: normalizeGenre(m.name),
					score: resolveMappedGenreScore(m.name, rawGenres, 0.5),
				}))

				const nativePillarId =
					seedToPillarMap.get(t._seedUri) ?? dominantPillar.id
				return {
					...t,
					features: stats,
					genres,
					assignedPillarId: nativePillarId,
				}
			})

			const candidatesWithPop = await fetchPopularityForMultipleTracks(
				evaluatedCandidates,
				null
			)

			const scoreTrackAgainstPillarProfile = (track, pillar) => {
				const f = track.features
				let vibeScore = 50
				if (f && f.energy != null) {
					const e = f.energy / 100
					const v = (f.valence ?? 50) / 100
					const d = (f.danceability ?? 50) / 100
					const a = (f.acousticness ?? 50) / 100
					const t = (f.tempo || 120) / 220

					const diffE = Math.pow(e - pillar.featureMeans.e, 2) * 1.8
					const diffV = Math.pow(v - pillar.featureMeans.v, 2) * 1.8
					const diffT = Math.pow(t - pillar.featureMeans.t, 2) * 1.4
					const diffA = Math.pow(a - pillar.featureMeans.a, 2) * 1.2
					const diffD = Math.pow(d - pillar.featureMeans.d, 2) * 0.6

					vibeScore = Math.max(
						0,
						100 * Math.exp(-(diffE + diffV + diffT + diffA + diffD) * 1.4)
					)
				}

				let genreScore = 50
				const candidateMusicalGenres = (track.genres || []).filter(
					(g) => !discovery.moodDescriptors.has(g.name)
				)
				const genresToScore =
					candidateMusicalGenres.length > 0
						? candidateMusicalGenres
						: track.genres

				if (genresToScore && genresToScore.length > 0) {
					const matches = genresToScore.map(
						(g) =>
							(pillar.genreProfile[g.name] || 0) * Math.sqrt(g.score || 0.85)
					)
					if (matches.length > 0) {
						const peak = Math.max(...matches)
						const avg =
							matches.reduce((sum, val) => sum + val, 0) / matches.length
						genreScore = (peak * 0.7 + avg * 0.3) * 100
					}
				} else {
					genreScore = vibeScore
				}

				let combinedScore =
					candidateMusicalGenres.length > 0
						? vibeScore * 0.5 + genreScore * 0.5
						: vibeScore

				if (
					track.popularity !== null &&
					track.popularity !== undefined &&
					pillar.popProfile
				) {
					const bucket = Math.min(9, Math.floor(track.popularity / 10))
					const popWeight = pillar.popProfile[bucket] || 0
					combinedScore = combinedScore * 0.85 + popWeight * 15
				}

				return Math.min(100, Math.max(0, combinedScore))
			}

			candidatesWithPop.forEach((t) => {
				let nativePillar =
					pillars.find((p) => p.id === t.assignedPillarId) || dominantPillar
				let nativeScore = scoreTrackAgainstPillarProfile(t, nativePillar)
				let assignedId = nativePillar.id
				let finalScore = nativeScore

				if (pillars.length > 1) {
					let bestSiblingId = null
					let bestSiblingScore = -1
					for (const sibling of pillars) {
						if (sibling.id === nativePillar.id) continue
						const siblingScore = scoreTrackAgainstPillarProfile(t, sibling)
						if (siblingScore > bestSiblingScore) {
							bestSiblingScore = siblingScore
							bestSiblingId = sibling.id
						}
					}
					if (
						bestSiblingId !== null &&
						(bestSiblingScore > nativeScore + 15 ||
							(nativeScore < 55 && bestSiblingScore > 72))
					) {
						assignedId = bestSiblingId
						finalScore = bestSiblingScore
					}
				}

				const fuzz = 0.85 + Math.random() * 0.3
				t.assignedPillarId = assignedId
				t.finalScore = finalScore
				t.lotteryWeight = Math.pow(Math.max(0.1, finalScore * fuzz), 2)
			})

			if (!isHeadless) setProgress('Selecting...')

			const finalSelected = []
			const globalSeenArtists = new Set<ClientData>()
			const globalSeenAlbums = new Set<ClientData>()
			const dominantPillarSelectedUris = new Set<ClientData>()

			for (const pillar of pillars) {
				const pillarCandidates = candidatesWithPop.filter(
					(t) => t.assignedPillarId === pillar.id && t.finalScore >= 30
				)
				let needed = pillar.quota

				while (needed > 0 && pillarCandidates.length > 0) {
					const totalWeight = pillarCandidates.reduce(
						(sum, t) => sum + t.lotteryWeight,
						0
					)
					if (totalWeight <= 0) break

					let r = Math.random() * totalWeight
					let pickIdx = pillarCandidates.length - 1
					for (let i = 0; i < pillarCandidates.length; i++) {
						r -= pillarCandidates[i].lotteryWeight
						if (r <= 0) {
							pickIdx = i
							break
						}
					}

					const candidate = pillarCandidates[pickIdx]
					pillarCandidates.splice(pickIdx, 1)

					const albumId =
						candidate.album?.id ||
						candidate.album?.uri ||
						candidate.album?.name?.toLowerCase().trim()
					const allArtistIds =
						candidate.artists?.map((a) => a.id || a.uri).filter(Boolean) || []
					if (allArtistIds.length === 0 && candidate.artistName) {
						allArtistIds.push(candidate.artistName.toLowerCase().trim())
					}

					const hasArtistCollision = allArtistIds.some((id) =>
						globalSeenArtists.has(id)
					)
					const hasAlbumCollision = albumId && globalSeenAlbums.has(albumId)

					if (hasArtistCollision || hasAlbumCollision) continue

					allArtistIds.forEach((id) => globalSeenArtists.add(id))
					if (albumId) globalSeenAlbums.add(albumId)

					finalSelected.push(candidate)
					if (pillar.id === dominantPillar.id) {
						dominantPillarSelectedUris.add(candidate.uri)
					}
					needed--
				}
			}

			if (finalSelected.length < targetPlaylistCount) {
				const remainingPool = candidatesWithPop.filter(
					(t) => !finalSelected.some((s) => s.uri === t.uri)
				)
				remainingPool.sort((a, b) => b.finalScore - a.finalScore)

				for (const candidate of remainingPool) {
					if (finalSelected.length >= targetPlaylistCount) break
					const allArtistIds =
						candidate.artists?.map((a) => a.id || a.uri).filter(Boolean) || []
					if (allArtistIds.length === 0 && candidate.artistName) {
						allArtistIds.push(candidate.artistName.toLowerCase().trim())
					}
					const hasArtistCollision = allArtistIds.some((id) =>
						globalSeenArtists.has(id)
					)
					if (hasArtistCollision) continue

					allArtistIds.forEach((id) => globalSeenArtists.add(id))
					finalSelected.push(candidate)
					if (candidate.assignedPillarId === dominantPillar.id) {
						dominantPillarSelectedUris.add(candidate.uri)
					}
				}

				if (finalSelected.length < targetPlaylistCount) {
					const secondarySeenArtists = new Set(
						finalSelected
							.map(
								(t) =>
									t.artists?.[0]?.id ||
									t.artists?.[0]?.uri ||
									t.artistName?.toLowerCase().trim()
							)
							.filter(Boolean)
					)
					for (const candidate of remainingPool) {
						if (finalSelected.length >= targetPlaylistCount) break
						if (finalSelected.some((s) => s.uri === candidate.uri)) continue
						const leadArtistId =
							candidate.artists?.[0]?.id ||
							candidate.artists?.[0]?.uri ||
							candidate.artistName?.toLowerCase().trim()
						if (leadArtistId && secondarySeenArtists.has(leadArtistId)) continue

						if (leadArtistId) secondarySeenArtists.add(leadArtistId)
						finalSelected.push(candidate)
						if (candidate.assignedPillarId === dominantPillar.id) {
							dominantPillarSelectedUris.add(candidate.uri)
						}
					}
				}

				if (finalSelected.length < targetPlaylistCount) {
					for (const candidate of remainingPool) {
						if (finalSelected.length >= targetPlaylistCount) break
						if (finalSelected.some((s) => s.uri === candidate.uri)) continue
						finalSelected.push(candidate)
						if (candidate.assignedPillarId === dominantPillar.id) {
							dominantPillarSelectedUris.add(candidate.uri)
						}
					}
				}
			}

			if (!isHeadless) setProgress('Sorting...')

			const validForWave = finalSelected.filter(
				(t) => t.features && t.features.energy != null
			)
			const others = finalSelected.filter(
				(t) => !t.features || t.features.energy == null
			)

			const sortedTracks = await energyWaveSort(validForWave, 'wave', {
				anchorUris: dominantPillarSelectedUris,
			})
			const finalTracks = [...sortedTracks, ...others].slice(
				0,
				targetPlaylistCount
			)
			const trackUris = finalTracks.map((track) => track.uri)

			if (!isHeadless) setProgress('Creating...')
			const { playlist: newPlaylist, wasUpdated } = await targets.savePlaylist(
				vibeType,
				playlistDescription,
				trackUris
			)

			showNotification(
				`Playlist "${playlistName}" ${wasUpdated ? 'updated' : 'created'} successfully!`
			)
			if (!isHeadless) await navigateToPlaylist(newPlaylist)
			return
		}
	} catch (error) {
		console.error(
			`Error in generateSpotifyRecommendations (${vibeType}):`,
			error
		)
		showNotification(
			error instanceof Error ? error.message : String(error),
			true
		)
	} finally {
		if (!isHeadless) {
			resetButtons()
		}
	}
}
