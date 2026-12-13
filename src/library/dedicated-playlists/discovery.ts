import { isObject } from 'effect/Predicate'
import { wait } from '../effects.ts'
import { firstNonempty } from '../track-format.ts'
import type {
	DiscoveryFeatures,
	DiscoveryGenerator,
	DiscoveryGenre,
	DiscoverySources,
	DiscoveryTrack,
	DedicatedTrackSources,
} from './dependencies.ts'
import { filterLikedAlbums, shouldExcludeAlbum } from './discovery-albums.ts'
import {
	readArtistTopTracks,
	readRadioPlaylistUri,
	readRadioTracks,
	readRelatedArtists,
} from './discovery-spotify.ts'
import type { DiscoveryCandidate, RadioTrack } from './discovery-spotify.ts'
import { isTrackAvailable } from './track-availability.ts'

type ArtistSeed = { id: string }
type DiscoveryType = Exclude<
	Parameters<DiscoveryGenerator>[0],
	'genreTreeExplorer'
>
type TrackFeatures = {
	features: DiscoveryFeatures | undefined
	genres: Array<DiscoveryGenre>
}
type CorpusEntry = { track: DiscoveryTrack; weight: number; isPlayed?: boolean }
type ProfiledCorpusEntry = CorpusEntry &
	TrackFeatures & { features: DiscoveryFeatures }
type ClusterMember<Item> = {
	item: Item
	resp: number
	weight: number
	normWeight: number
}
type FeatureMeans = { e: number; v: number; d: number; a: number; t: number }
type GenreProfile = Partial<Record<string, number>>
type TasteProfile = {
	id: number
	mass: number
	featureMeans: FeatureMeans
	genreProfile: GenreProfile
	quota: number
}
type Exemplar = TasteProfile & { momentumScore: number; effectiveMass: number }
type TastePillar = TasteProfile & {
	members: Array<ClusterMember<ProfiledCorpusEntry>>
	popProfile: Array<number>
}
type TasteCluster = TastePillar & {
	moodProfile: GenreProfile
	momentumScore: number
}

function getTrackId(track: DiscoveryTrack) {
	return firstNonempty(track.id, track.uri.split(':')[2]) ?? ''
}

function getPrimaryArtistId(track: DiscoveryTrack) {
	return firstNonempty(
		track.artistUris?.[0]?.split(':')[2],
		track.artists?.[0]?.id
	)
}

function getArtistKeys(track: DiscoveryTrack) {
	return (track.artists ?? []).flatMap((artist) => {
		const id = firstNonempty(artist.id, artist.uri)
		return id ? [id] : []
	})
}

function getLeadArtistKey(track: DiscoveryTrack) {
	const artist = track.artists?.[0]
	return firstNonempty(
		artist?.id,
		artist?.uri,
		track.artistName?.toLowerCase().trim()
	)
}

function getAlbumKey(track: DiscoveryTrack) {
	return firstNonempty(
		track.album?.id,
		track.album?.uri,
		track.album?.name?.toLowerCase().trim()
	)
}

function readTrashList(
	serialized: string | null | undefined
): Record<string, unknown> {
	if (!serialized) return {}
	const value: unknown = JSON.parse(serialized)
	if (!isObject(value)) throw new Error('Invalid Spotify trash list')
	return value
}

function hasAudioEnergy<
	Track extends { features: DiscoveryFeatures | undefined },
>(track: Track): track is Track & { features: DiscoveryFeatures } {
	return track.features?.energy != null
}

function buildProfileVectors(
	profiles: ReadonlyArray<TrackFeatures & { features: DiscoveryFeatures }>,
	{
		moodDescriptors,
		clamp,
	}: Pick<DiscoverySources, 'moodDescriptors' | 'clamp'>
) {
	const genreDocFreq = new Map<string, number>()
	for (const { genres } of profiles) {
		const trackGenres = new Map<string, number>()
		for (const { name, score } of genres) {
			if (!moodDescriptors.has(name)) {
				trackGenres.set(
					name,
					Math.max(trackGenres.get(name) ?? 0, score || 0.85)
				)
			}
		}
		for (const [name, score] of trackGenres) {
			genreDocFreq.set(name, (genreDocFreq.get(name) ?? 0) + score)
		}
	}
	if (genreDocFreq.size === 0) {
		for (const { genres } of profiles) {
			for (const { name, score } of genres) {
				genreDocFreq.set(name, (genreDocFreq.get(name) ?? 0) + (score || 0.85))
			}
		}
	}

	const rankedGenres = [...genreDocFreq.entries()]
	rankedGenres.sort((a, b) => b[1] - a[1])
	const topGenreTokens = rankedGenres.slice(0, 8).map(([name]) => name)
	return profiles.map(({ features, genres }) => {
		const trackGenres = new Set(genres.map((genre) => genre.name))
		return [
			...topGenreTokens.map((token) => (trackGenres.has(token) ? 0.35 : 0)),
			(features.energy ?? 50) / 100,
			(features.valence ?? 50) / 100,
			(features.danceability ?? 50) / 100,
			(features.acousticness ?? 50) / 100,
			clamp(((firstNonempty(features.tempo) ?? 120) - 50) / 150, 0, 1),
		]
	})
}

function fitProfileClusters(
	vectors: Array<Array<number>>,
	maxClusters: number,
	{
		pca,
		createClusterModel,
	}: Pick<DiscoverySources, 'pca' | 'createClusterModel'>
) {
	const projection = pca(
		vectors,
		0.85,
		Math.min(6, firstNonempty(vectors[0]?.length) ?? 4)
	).projected
	const projected = projection?.[0]?.length ? projection : vectors
	let bestModel: ReturnType<DiscoverySources['createClusterModel']> | undefined
	for (let k = 1; k <= maxClusters; k++) {
		const model = createClusterModel(k)
		if (model.fit(projected) && model.bic < (bestModel?.bic ?? Infinity)) {
			bestModel = model
		}
	}
	return { projected, model: bestModel ?? { k: 1, predict: () => [1] } }
}

function normalizeGenreProfile(
	weightByGenre: Map<string, number>,
	limit: number
): GenreProfile {
	const maxWeight = Math.max(...weightByGenre.values(), 1e-6)
	const weights = [...weightByGenre.entries()]
	weights.sort((a, b) => b[1] - a[1])
	return Object.fromEntries(
		weights
			.slice(0, limit)
			.map(([name, weight]) => [name, weight / maxWeight] as const)
	)
}

function scoreAudioFeatures(
	features: DiscoveryFeatures | undefined,
	means: FeatureMeans
) {
	if (features?.energy == null) return 50
	const diffE = Math.pow(features.energy / 100 - means.e, 2) * 1.8
	const diffV = Math.pow((features.valence ?? 50) / 100 - means.v, 2) * 1.8
	const diffT =
		Math.pow((firstNonempty(features.tempo) ?? 120) / 220 - means.t, 2) * 1.4
	const diffA = Math.pow((features.acousticness ?? 50) / 100 - means.a, 2) * 1.2
	const diffD = Math.pow((features.danceability ?? 50) / 100 - means.d, 2) * 0.6
	return Math.max(
		0,
		100 * Math.exp(-(diffE + diffV + diffT + diffA + diffD) * 1.4)
	)
}

function scoreGenreProfile(
	genres: ReadonlyArray<DiscoveryGenre>,
	profile: GenreProfile
) {
	const matches = genres.map(
		({ name, score }) => (profile[name] ?? 0) * Math.sqrt(score || 0.85)
	)
	const peak = Math.max(...matches)
	const average =
		matches.reduce((sum, value) => sum + value, 0) / matches.length
	return (peak * 0.7 + average * 0.3) * 100
}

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
	{ discovery, cache, storage, tracks, ui, playlists, genres: genreSources },
	preferences,
	targets
) => {
	const { discoveryPlaylistSize, discoveryStrictAlbumExclusion } = preferences
	const { startProcessing, resetButtons, showNotification, setProgress } = ui
	const { navigateToPlaylist } = playlists
	const { shuffleArray } = genreSources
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

	if (!isHeadless) {
		startProcessing()
	}

	try {
		if (!isHeadless) setProgress('Get library...')
		const allLikedSongs = await getLikedSongs()
		const completeLikedSongUrisSet = new Set(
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

		const albumFingerprintMap = new Map<string, Map<string, string>>()
		const likedSongsFingerprintMap = new Map<string, Set<string>>()

		allLikedSongs.forEach((song) => {
			const title = song.name?.toLowerCase().trim()
			if (title !== undefined) {
				const artistUrisForTitle =
					likedSongsFingerprintMap.get(title) ?? new Set<string>()
				song.artistUris?.forEach((uri) => artistUrisForTitle.add(uri))
				likedSongsFingerprintMap.set(title, artistUrisForTitle)
			}

			const id = song.uri.split(':')[2]
			const meta = cachedLikedMetadata.get(id)

			if (song.albumName) {
				const cleanAlbum = getCleanTitle(song.albumName)
				const primaryArtistUri =
					firstNonempty(song.artistUris?.[0], song.artistName) ?? 'Unknown'
				const fingerprint = `${cleanAlbum}|${primaryArtistUri}`

				const likedOnAlbum =
					albumFingerprintMap.get(fingerprint) ?? new Map<string, string>()
				const isrc = firstNonempty(meta?.external_ids?.isrc, song.isrc)
				likedOnAlbum.set(isrc ?? song.uri, song.uri)
				albumFingerprintMap.set(fingerprint, likedOnAlbum)
			}
		})

		const likedAlbumFilter = {
			strict: discoveryStrictAlbumExclusion,
			likedTrackUris: completeLikedSongUrisSet,
			likedByAlbumFingerprint: albumFingerprintMap,
			likedMetadata: cachedLikedMetadata,
			getCleanTitle,
			fetchAlbumTrackUrisBatch,
		}

		const fetchRadioTracks = async (
			seedUris: ReadonlyArray<string>,
			earlyStopThreshold = Infinity
		) => {
			const results: Array<RadioTrack> = []
			const CONCURRENCY_LIMIT = 10
			const queue = [...seedUris]
			let shouldStop = false
			let cursor = 0

			const worker = async () => {
				while (cursor < queue.length && !shouldStop) {
					const uri = queue[cursor++]
					try {
						const res = await discovery.fetchRadioSeed(uri)
						if (!res?.ok) continue
						const data: unknown = await res.json()
						const radioUri = readRadioPlaylistUri(data)
						if (!radioUri) continue

						const playlistContents = await discovery.getRadioContents(radioUri)
						for (const track of readRadioTracks(playlistContents, uri)) {
							results.push(track)
						}
						if (results.length >= earlyStopThreshold) shouldStop = true
					} catch {
						// Continue with the other seeds when Spotify rejects this one.
					}
					await wait(10)
				}
			}

			const workers = Array.from(
				{ length: Math.min(CONCURRENCY_LIMIT, queue.length) },
				worker
			)
			await Promise.all(workers)
			return results
		}

		const fetchRelatedBatch = async (
			artists: Array<ArtistSeed>,
			sampleSize: number
		) => {
			const shuffled = shuffleArray(artists).slice(0, sampleSize)
			const results = new Map<string, ArtistSeed>()
			const promises = shuffled.map(async (artist) => {
				try {
					const items = await discovery.getRelatedArtists(
						`spotify:artist:${artist.id}`
					)
					for (const item of readRelatedArtists(items)) {
						results.set(item.id, item)
					}
				} catch {
					// A missing related-artist list leaves the other seeds available.
				}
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

		const getTrashList = (key: 'TrashSongList' | 'TrashArtistList') => {
			try {
				const external = discovery.getExternalSetting(key)
				if (external) return readTrashList(external)
			} catch {
				// Fall back to the browser-stored list when the external list is invalid.
			}
			try {
				return readTrashList(storage.getItem(key))
			} catch {
				return {}
			}
		}

		const trashSongs = getTrashList('TrashSongList')
		const trashArtists = getTrashList('TrashArtistList')
		const bannedArtistIds = new Set<string>()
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
				meta?.artists?.forEach((a) => {
					if (a.id) bannedArtistIds.add(a.id)
				})
			})
		}

		knownArtistIds.forEach((id) => bannedArtistIds.delete(id))

		const isTrashFiltered = (track: DiscoveryTrack) => {
			if (trashSongs[track.uri]) return true
			const artists = track.artists ?? track.track?.artists ?? []
			for (const a of artists) {
				const id = firstNonempty(a.id, a.uri?.split(':')[2])
				if (id && bannedArtistIds.has(id)) return true
			}
			return false
		}

		const mapTrackGenres = (
			uri: string,
			genresByUri: ReadonlyMap<string, ReadonlyArray<DiscoveryGenre>>
		) => {
			const raw = (genresByUri.get(uri) ?? []).filter(
				(genre) =>
					genre.score >= discovery.minimumGenreScore &&
					!isCountryOnly(genre.name)
			)
			return mapAndNormalizeGenres(
				raw.map(({ name }) => ({ name, source: 'spotify_track' }))
			).map(({ name }) => ({
				name: normalizeGenre(name),
				score: resolveMappedGenreScore(name, raw, 0.5),
			}))
		}

		const profileCorpus = async (corpus: Array<CorpusEntry>) => {
			const corpusTracks = corpus.map((entry) => entry.track)
			const [audioStats, nativeGenres, tracksWithPopularity] =
				await Promise.all([
					getBatchTrackStats(corpusTracks.map(getTrackId).filter(Boolean)),
					fetchNativeSpotifyTrackGenresBatch(
						corpusTracks.map((track) => track.uri)
					),
					fetchPopularityForMultipleTracks(corpusTracks, null),
				])
			const popularityByUri = new Map(
				tracksWithPopularity.map((track) => [track.uri, track.popularity])
			)
			let totalWeight = 0
			const profiled: Array<ProfiledCorpusEntry> = []
			for (const item of corpus) {
				const features = audioStats[getTrackId(item.track)]
				if (features?.energy == null) continue
				profiled.push({
					...item,
					track: {
						...item.track,
						popularity:
							popularityByUri.get(item.track.uri) ??
							item.track.popularity ??
							50,
					},
					features,
					genres: mapTrackGenres(item.track.uri, nativeGenres),
				})
				totalWeight += item.weight
			}
			for (const item of profiled) item.weight /= totalWeight
			return profiled
		}

		const filterRadioCandidates = async (radioTracks: Array<RadioTrack>) => {
			const recommendedUris = radioTracks.map((track) => track.uri)
			const isrcByUri = new Map<string, string>()
			for (let i = 0; i < recommendedUris.length; i += 500) {
				try {
					const batch = await fetchCoreMetadataBatch(
						recommendedUris.slice(i, i + 500)
					)
					for (const [uri, meta] of batch) {
						if (meta.isrc) isrcByUri.set(uri, meta.isrc)
					}
				} catch {
					// A failed metadata batch still permits URI and title exclusions.
				}
			}
			const availability = await Promise.all(
				radioTracks.map((track) =>
					isTrackAvailable(track, tracks.getTrackPlayability)
				)
			)
			const seenUris = new Set<string>()
			const candidates = radioTracks.filter((track, index) => {
				if (!availability[index] || seenUris.has(track.uri)) return false
				seenUris.add(track.uri)
				const isrc = isrcByUri.get(track.uri)
				if (isrc) track.isrc = isrc
				if (
					completeLikedSongUrisSet.has(track.uri) ||
					(track.isrc && likedIsrcs.has(track.isrc)) ||
					isTrashFiltered(track)
				) {
					return false
				}
				const likedArtistUris = likedSongsFingerprintMap.get(
					track.name.toLowerCase().trim()
				)
				return (
					!likedArtistUris ||
					!track.artists.some((artist) => likedArtistUris.has(artist.uri))
				)
			})
			return filterLikedAlbums(candidates, likedAlbumFilter)
		}

		const saveDiscovery = async (
			type: DiscoveryType,
			name: string,
			description: string,
			selected: Array<DiscoveryTrack & TrackFeatures>,
			anchorUris: ReadonlySet<string>
		) => {
			if (!isHeadless) setProgress('Sorting...')
			const validForWave = selected.filter(hasAudioEnergy)
			const others = selected.filter((track) => !hasAudioEnergy(track))
			const sorted = await energyWaveSort(validForWave, 'wave', { anchorUris })
			const uris = [...sorted, ...others]
				.slice(0, discoveryPlaylistSize)
				.map((track) => track.uri)
			if (!isHeadless) setProgress('Creating...')
			const { playlist, wasUpdated } = await targets.savePlaylist(
				type,
				description,
				uris
			)
			showNotification(
				`Playlist "${name}" ${wasUpdated ? 'updated' : 'created'} successfully!`
			)
			if (!isHeadless) await navigateToPlaylist(playlist)
			return 'saved' as const
		}

		if (vibeType === 'pureDiscovery') {
			const playlistName = 'Pure Discovery'
			const playlistDescription =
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

			const activeArtistMap = new Map<string, ArtistSeed>()
			shortTermArtists.forEach((a) => activeArtistMap.set(a.id, a))
			recentLikedSample.forEach((t) => {
				const aId = getPrimaryArtistId(t)
				if (aId && !activeArtistMap.has(aId)) {
					activeArtistMap.set(aId, { id: aId })
				}
			})

			const foundationalArtistMap = new Map<string, ArtistSeed>()
			medTermArtists.forEach((a) => {
				if (!activeArtistMap.has(a.id)) foundationalArtistMap.set(a.id, a)
			})
			longTermArtists.forEach((a) => {
				if (!activeArtistMap.has(a.id)) foundationalArtistMap.set(a.id, a)
			})
			historicalLikedSample.forEach((t) => {
				const aId = getPrimaryArtistId(t)
				if (aId && !activeArtistMap.has(aId)) {
					foundationalArtistMap.set(aId, { id: aId })
				}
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
			const level1 = l1Raw.filter((a) => !knownArtistIds.has(a.id))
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
			const level2 = l2Raw.filter((a) => !knownArtistIds.has(a.id))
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
			const level3 = l3Raw.filter((a) => !knownArtistIds.has(a.id))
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
			const level4 = l4Raw.filter((a) => !knownArtistIds.has(a.id))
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

			const directTracks: Array<DiscoveryCandidate> = []
			const processedArtistIds = new Set<string>()

			async function fillQuotaFromPool(pool: Array<ArtistSeed>, quota: number) {
				if (quota <= 0 || pool.length === 0) return 0
				const queue = shuffleArray([...pool])
				let filled = 0
				let cursor = 0

				const CONCURRENCY_LIMIT = 15
				const worker = async () => {
					while (cursor < queue.length && filled < quota) {
						const artist = queue[cursor++]
						if (
							knownArtistIds.has(artist.id) ||
							processedArtistIds.has(artist.id)
						) {
							continue
						}
						processedArtistIds.add(artist.id)

						try {
							const res = await discovery.getArtistOverview(
								`spotify:artist:${artist.id}`
							)

							const mappedCandidates = readArtistTopTracks(res)
							if (mappedCandidates.length > 0) {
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
										const hasKnownArtist = t.artists.some((a) =>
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
						} catch {
							// Try another artist when Spotify cannot return this one.
						}
					}
				}

				const workers = Array.from(
					{ length: Math.min(CONCURRENCY_LIMIT, queue.length) },
					worker
				)
				await Promise.all(workers)
				return filled
			}

			if (!isHeadless) setProgress('Picking...')
			const directCandidateTarget = 40
			const l4Pct = Math.random() * (0.1 - 0.05) + 0.05
			const l3Pct = Math.random() * (0.5 - 0.35) + 0.35
			const l2Pct = Math.random() * (0.3 - 0.2) + 0.2
			const targetL4 = Math.round(directCandidateTarget * l4Pct)
			const targetL3 = Math.round(directCandidateTarget * l3Pct)
			const targetL2 = Math.round(directCandidateTarget * l2Pct)
			const targetL1 = Math.max(
				0,
				directCandidateTarget - targetL4 - targetL3 - targetL2
			)

			const filledL4 = await fillQuotaFromPool(level4, targetL4)
			const deficitL4 = targetL4 - filledL4

			const filledL3 = await fillQuotaFromPool(level3, targetL3 + deficitL4)
			const deficitL3 = targetL3 + deficitL4 - filledL3

			const filledL2 = await fillQuotaFromPool(level2, targetL2 + deficitL3)
			const deficitL2 = targetL2 + deficitL3 - filledL2

			const filledL1 = await fillQuotaFromPool(level1, targetL1 + deficitL2)
			const deficitL1 = targetL1 + deficitL2 - filledL1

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
				if (primaryList.length > 0) {
					return shuffleArray(primaryList).slice(0, seedCount)
				}
				if (fallbackListA.length > 0) {
					return shuffleArray(fallbackListA).slice(0, seedCount)
				}
				if (fallbackListB.length > 0) {
					return shuffleArray(fallbackListB).slice(0, seedCount)
				}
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

			let apiRecommendedTracks: Array<RadioTrack> = []
			if (rawApiTracks.length > 0) {
				const availabilityChecks = await Promise.all(
					rawApiTracks.map((track) =>
						isTrackAvailable(track, tracks.getTrackPlayability)
					)
				)

				const seenApiUris = new Set<string>()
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

			let allCandidates: Array<DiscoveryCandidate> = []
			const uniqueUriSet = new Set<string>()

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
						firstNonempty(track.artists[0]?.uri, track.artists[0]?.name) ??
						'Unknown'
					const fingerprint = `${cleanAlbum}|${primaryArtistUri}`

					const likedOnAlbum = albumFingerprintMap.get(fingerprint)
					if (
						likedOnAlbum &&
						shouldExcludeAlbum(likedOnAlbum.values(), likedAlbumFilter)
					) {
						return false
					}
				}
				return true
			})

			if (allCandidates.length === 0) {
				throw new Error(
					'Could not find enough tracks matching discovery criteria.'
				)
			}

			if (!isHeadless) setProgress('Evaluating...')

			const profileTrackIds = [
				...new Set(tracksToProfile.map(getTrackId)),
			].filter(Boolean)
			const candidateTrackIds = allCandidates.map(getTrackId).filter(Boolean)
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

			const validProfiling = tracksToProfile
				.map((track) => ({
					...track,
					features: allAudioStats[getTrackId(track)],
					genres: mapTrackGenres(track.uri, nativeGenresMap),
				}))
				.filter(hasAudioEnergy)
			const maxClusters =
				validProfiling.length < 25
					? 1
					: Math.min(3, Math.max(1, Math.floor(validProfiling.length / 15)))
			const { projected, model } = fitProfileClusters(
				buildProfileVectors(validProfiling, discovery),
				maxClusters,
				discovery
			)

			let exemplars: Array<Exemplar> = []
			for (let c = 0; c < model.k; c++) {
				let clusterWeight = 0
				const members: Array<ClusterMember<(typeof validProfiling)[number]>> =
					[]
				validProfiling.forEach((item, i) => {
					const resps = model.predict(projected[i])
					const w = resps[c]
					clusterWeight += w
					members.push({ item, weight: w, resp: resps[c], normWeight: 0 })
				})

				if (clusterWeight <= 0.01) continue
				members.forEach((m) => (m.normWeight = m.weight / clusterWeight))

				const featureMeans = { e: 0, v: 0, d: 0, a: 0, t: 0 }
				const genreWeights = new Map<string, number>()
				let momentumScore = 0

				members.forEach((m) => {
					const f = m.item.features
					featureMeans.e += ((f.energy ?? 50) / 100) * m.normWeight
					featureMeans.v += ((f.valence ?? 50) / 100) * m.normWeight
					featureMeans.d += ((f.danceability ?? 50) / 100) * m.normWeight
					featureMeans.a += ((f.acousticness ?? 50) / 100) * m.normWeight
					featureMeans.t +=
						((firstNonempty(f.tempo) ?? 120) / 220) * m.normWeight

					m.item.genres.forEach((g) => {
						if (!discovery.moodDescriptors.has(g.name)) {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) ?? 0) +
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
						m.item.genres.forEach((g) => {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) ?? 0) +
									(g.score || 0.85) * m.normWeight
							)
						})
					})
				}

				const genreProfile = normalizeGenreProfile(genreWeights, 35)

				const clusterMass = clusterWeight / (validProfiling.length || 1)
				exemplars.push({
					id: c,
					mass: clusterMass,
					featureMeans,
					genreProfile,
					momentumScore,
					effectiveMass: 0,
					quota: 0,
				})
			}

			if (exemplars.length === 0) {
				exemplars.push({
					id: 0,
					mass: 1.0,
					featureMeans: { e: 0.5, v: 0.5, d: 0.5, a: 0.5, t: 0.54 },
					genreProfile: {},
					momentumScore: 1.0,
					effectiveMass: 0,
					quota: 0,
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
					const totalViableMass = exemplars.reduce((sum, e) => sum + e.mass, 0)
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

			const candidatesWithFeatures = allCandidates.map((track) => ({
				...track,
				features: allAudioStats[getTrackId(track)],
				genres: mapTrackGenres(track.uri, nativeGenresMap),
			}))
			const populatedCandidates = await fetchPopularityForMultipleTracks(
				candidatesWithFeatures,
				null
			)

			const scoreAgainstExemplar = (
				track: TrackFeatures,
				exemplar: Exemplar
			) => {
				const vibeScore = scoreAudioFeatures(
					track.features,
					exemplar.featureMeans
				)

				const musicalGenres = track.genres.filter(
					(genre) => !discovery.moodDescriptors.has(genre.name)
				)
				if (musicalGenres.length === 0) return vibeScore
				return (
					vibeScore * 0.5 +
					scoreGenreProfile(musicalGenres, exemplar.genreProfile) * 0.5
				)
			}

			const candidatesWithPop = populatedCandidates.map((t) => {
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

				const finalScore = Math.min(100, Math.max(0, bestScore))
				const fuzz = 0.85 + Math.random() * 0.3
				return {
					...t,
					assignedClusterId: bestClusterId,
					finalScore,
					lotteryWeight: Math.pow(Math.max(0.1, finalScore * fuzz), 2),
				}
			})

			if (!isHeadless) setProgress('Selecting...')
			const finalSelected: Array<(typeof candidatesWithPop)[number]> = []
			const seenArtists = new Set<string>()
			const seenAlbums = new Set<string>()
			const anchorClusterSelectedUris = new Set<string>()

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

					const albumIdentifier = firstNonempty(
						getAlbumKey(track),
						track.albumName?.toLowerCase().trim()
					)
					const allArtistIds = getArtistKeys(track)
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
					const allArtistIds = getArtistKeys(candidate)
					if (allArtistIds.length === 0 && candidate.artistName) {
						allArtistIds.push(candidate.artistName.toLowerCase().trim())
					}
					const albumIdentifier = firstNonempty(
						getAlbumKey(candidate),
						candidate.albumName?.toLowerCase().trim()
					)

					if (
						allArtistIds.some((id) => seenArtists.has(id)) ||
						(albumIdentifier && seenAlbums.has(albumIdentifier))
					) {
						continue
					}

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
						const allArtistIds = getArtistKeys(candidate)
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

			return await saveDiscovery(
				vibeType,
				playlistName,
				playlistDescription,
				finalSelected.slice(0, targetPlaylistCount),
				anchorClusterSelectedUris
			)
		}

		if (vibeType === 'recommendRecentVibe') {
			const playlistName = 'Discovery: Recent Taste'
			const playlistDescription =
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

			const corpusMap = new Map<string, CorpusEntry>()
			const playOccurrenceMap = new Map<string, number>()
			for (const { uri } of playedTracksRaw) {
				if (uri) {
					playOccurrenceMap.set(uri, (playOccurrenceMap.get(uri) ?? 0) + 1)
				}
			}

			const playedTrackUris = new Set<string>()

			playedTracksRaw.forEach((t, idx) => {
				if (discovery.isLocal(t.uri)) return

				const isLiked =
					completeLikedSongUrisSet.has(t.uri) ||
					(t.isrc && likedIsrcs.has(t.isrc))
				const playCount = playOccurrenceMap.get(t.uri) ?? 1

				if (!isLiked && playCount < 2) return

				playedTrackUris.add(t.uri)

				const recencyRank = Math.exp(-idx / 25)
				const repeatMultiplier = playCount >= 2 ? 1.25 : 1.0
				const addedWeight = 1.4 * recencyRank * repeatMultiplier

				const entry = corpusMap.get(t.uri)
				if (entry) {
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
					(now - new Date(firstNonempty(t.addedAt) ?? now).getTime()) /
					(1000 * 60 * 60 * 24)
				const decayWeight = Math.exp(-0.05 * Math.max(0, daysAgo))
				const entry = corpusMap.get(t.uri)
				if (entry) {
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
				const entry = corpusMap.get(t.uri)
				if (entry) {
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
			if (corpus.length === 0) {
				throw new Error(
					'Not enough listening history to build a recent taste profile.'
				)
			}

			const validCorpus = await profileCorpus(corpus)
			if (validCorpus.length === 0) {
				throw new Error('Could not extract audio features for recent tracks.')
			}
			const maxClusters =
				validCorpus.length < 25
					? 1
					: Math.min(3, Math.max(1, Math.floor(validCorpus.length / 15)))
			const { projected, model } = fitProfileClusters(
				buildProfileVectors(validCorpus, discovery),
				maxClusters,
				discovery
			)

			let clusters: Array<TasteCluster> = []
			for (let c = 0; c < model.k; c++) {
				let clusterWeight = 0
				const members: Array<ClusterMember<ProfiledCorpusEntry>> = []
				validCorpus.forEach((item, i) => {
					const resps = model.predict(projected[i])
					const w = item.weight * resps[c]
					clusterWeight += w
					members.push({ item, resp: resps[c], weight: w, normWeight: 0 })
				})

				if (clusterWeight <= 0.01) continue
				members.forEach((m) => (m.normWeight = m.weight / clusterWeight))

				const featureMeans = { e: 0, v: 0, d: 0, a: 0, t: 0 }
				const genreWeights = new Map<string, number>()
				const moodWeights = new Map<string, number>()
				let momentumScore = 0

				members.forEach((m) => {
					const f = m.item.features
					featureMeans.e += ((f.energy ?? 50) / 100) * m.normWeight
					featureMeans.v += ((f.valence ?? 50) / 100) * m.normWeight
					featureMeans.d += ((f.danceability ?? 50) / 100) * m.normWeight
					featureMeans.a += ((f.acousticness ?? 50) / 100) * m.normWeight
					featureMeans.t +=
						((firstNonempty(f.tempo) ?? 120) / 220) * m.normWeight

					m.item.genres.forEach((g) => {
						if (discovery.moodDescriptors.has(g.name)) {
							moodWeights.set(
								g.name,
								(moodWeights.get(g.name) ?? 0) + g.score * m.normWeight
							)
						} else {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) ?? 0) + g.score * m.normWeight
							)
						}
					})

					if (m.item.isPlayed) {
						momentumScore += m.resp
					}
				})

				if (genreWeights.size === 0) {
					members.forEach((m) => {
						m.item.genres.forEach((g) => {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) ?? 0) + g.score * m.normWeight
							)
						})
					})
				}

				const genreProfile = normalizeGenreProfile(genreWeights, 35)
				const moodProfile = normalizeGenreProfile(moodWeights, 20)

				const popProfile = Array.from({ length: 10 }, () => 0)
				members.forEach((m) => {
					const pop = m.item.track.popularity ?? 50
					const bucket = Math.min(9, Math.floor(pop / 10))
					popProfile[bucket] += m.normWeight
				})

				clusters.push({
					id: c,
					mass: clusterWeight,
					quota: 0,
					members,
					featureMeans,
					genreProfile,
					moodProfile,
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
					quota: 0,
					members,
					featureMeans,
					genreProfile: {},
					moodProfile: {},
					popProfile: Array.from({ length: 10 }, () => 0.1),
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
					const totalViableMass = clusters.reduce((sum, c) => sum + c.mass, 0)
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

			const clusterSeedMap = new Map<number, Array<string>>()
			const totalTargetSeeds = 32

			await Promise.all(
				clusters.map(async (cluster) => {
					const clusterSeedUris: Array<string> = []
					const sortedMembers = [...cluster.members]
					sortedMembers.sort((a, b) => b.normWeight - a.normWeight)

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

					const addTrackSeed = (t: DiscoveryTrack) => {
						if (t.uri && !clusterSeedUris.includes(t.uri)) {
							clusterSeedUris.push(t.uri)
						}
					}

					shuffleArray(playedInCluster).slice(0, 3).forEach(addTrackSeed)
					shuffleArray(likedInCluster).slice(0, 4).forEach(addTrackSeed)
					shuffleArray(deepCuts).slice(0, 3).forEach(addTrackSeed)

					const clusterArtists: Array<ArtistSeed> = []
					clusterTracks.forEach((t) => {
						const aId = getPrimaryArtistId(t)
						if (aId && !clusterArtists.some((a) => a.id === aId)) {
							clusterArtists.push({ id: aId })
						}
					})

					if (clusterArtists.length > 0) {
						const l1Raw = await fetchRelatedBatch(clusterArtists, 12)
						const l1 = l1Raw.filter((a) => !knownArtistIds.has(a.id))
						let l2: Array<ArtistSeed> = []
						if (l1.length > 0) {
							const l2Raw = await fetchRelatedBatch(l1, 12)
							l2 = l2Raw.filter((a) => !knownArtistIds.has(a.id))
						}

						const uniqueUnknownsMap = new Map<string, ArtistSeed>()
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

			if (rawApiTracks.length === 0) {
				throw new Error(
					"Spotify Radio API didn't return recommendations. Try again!"
				)
			}

			if (!isHeadless) setProgress('Excluding...')

			const seedToClusterMap = new Map<string, number>()
			for (const { uri, clusterId } of allSeededUrisWithCluster) {
				if (!seedToClusterMap.has(uri)) seedToClusterMap.set(uri, clusterId)
			}
			const cleanCandidatePool = await filterRadioCandidates(rawApiTracks)

			if (cleanCandidatePool.length === 0) {
				throw new Error(
					'All recommended tracks were filtered out by existing library rules.'
				)
			}

			if (!isHeadless) setProgress('Evaluating...')

			const candidateTrackIds = cleanCandidatePool.map((t) => t.id)
			const candidateUrisForGenres = cleanCandidatePool.map((t) => t.uri)

			const [candidateStats, candidateGenresMap] = await Promise.all([
				getBatchTrackStats(candidateTrackIds),
				fetchNativeSpotifyTrackGenresBatch(candidateUrisForGenres),
			])

			const evaluatedCandidates = cleanCandidatePool.map((t) => {
				const stats = candidateStats[t.id]
				const genres = mapTrackGenres(t.uri, candidateGenresMap)

				const nativeClusterId =
					seedToClusterMap.get(t._seedUri) ?? primaryAnchorCluster.id
				return {
					...t,
					features: stats,
					genres,
					assignedClusterId: nativeClusterId,
				}
			})

			const populatedCandidates = await fetchPopularityForMultipleTracks(
				evaluatedCandidates,
				null
			)

			const scoreTrackAgainstClusterProfile = (
				track: DiscoveryTrack & TrackFeatures,
				cluster: TasteCluster
			) => {
				const vibeScore = scoreAudioFeatures(
					track.features,
					cluster.featureMeans
				)

				const musicalGenres = track.genres.filter(
					(genre) => !discovery.moodDescriptors.has(genre.name)
				)
				const moodGenres = track.genres.filter((genre) =>
					discovery.moodDescriptors.has(genre.name)
				)
				const musicalScore =
					musicalGenres.length > 0
						? scoreGenreProfile(musicalGenres, cluster.genreProfile)
						: null
				const moodScore =
					moodGenres.length > 0
						? scoreGenreProfile(moodGenres, cluster.moodProfile)
						: null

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

				if (track.popularity != null) {
					const bucket = Math.min(9, Math.floor(track.popularity / 10))
					const popWeight = cluster.popProfile[bucket] || 0
					combinedScore = combinedScore * 0.85 + popWeight * 15
				}

				return Math.min(100, Math.max(0, combinedScore))
			}

			const candidatesWithPop = populatedCandidates.map((t) => {
				const nativeCluster =
					clusters.find((c) => c.id === t.assignedClusterId) ??
					primaryAnchorCluster
				const nativeScore = scoreTrackAgainstClusterProfile(t, nativeCluster)
				let assignedId = nativeCluster.id
				let finalScore = nativeScore

				if (clusters.length > 1) {
					let bestSiblingId: number | null = null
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
				return {
					...t,
					assignedClusterId: assignedId,
					finalScore,
					lotteryWeight: Math.pow(Math.max(0.1, finalScore * fuzz), 2),
				}
			})

			if (!isHeadless) setProgress('Selecting...')

			const finalSelected: Array<(typeof candidatesWithPop)[number]> = []
			const globalSeenArtists = new Set<string>()
			const globalSeenAlbums = new Set<string>()
			const anchorClusterSelectedUris = new Set<string>()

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

					const albumId = getAlbumKey(candidate)
					const allArtistIds = getArtistKeys(candidate)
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
					const allArtistIds = getArtistKeys(candidate)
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
						finalSelected.map(getLeadArtistKey).filter(Boolean)
					)
					for (const candidate of remainingPool) {
						if (finalSelected.length >= targetPlaylistCount) break
						if (finalSelected.some((s) => s.uri === candidate.uri)) continue
						const leadArtistId = getLeadArtistKey(candidate)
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

			return await saveDiscovery(
				vibeType,
				playlistName,
				playlistDescription,
				finalSelected,
				anchorClusterSelectedUris
			)
		}

		if (vibeType === 'recommendAllTime') {
			const playlistName = 'Discovery: All-Time Taste'
			const playlistDescription =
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

			const corpusMap = new Map<string, CorpusEntry>()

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
					const entry = corpusMap.get(t.uri)
					if (entry) {
						entry.weight += 1.0
					} else {
						corpusMap.set(t.uri, {
							track: t,
							weight: 1.0,
						})
					}
				})

			const corpus = Array.from(corpusMap.values())
			if (corpus.length === 0) {
				throw new Error(
					'Not enough listening history to build an all-time taste profile.'
				)
			}

			const validCorpus = await profileCorpus(corpus)
			if (validCorpus.length === 0) {
				throw new Error('Could not extract audio features for all-time tracks.')
			}
			const maxClusters =
				validCorpus.length < 30
					? 1
					: Math.min(3, Math.max(1, Math.floor(validCorpus.length / 25)))
			const { projected, model } = fitProfileClusters(
				buildProfileVectors(validCorpus, discovery),
				maxClusters,
				discovery
			)

			let pillars: Array<TastePillar> = []
			for (let c = 0; c < model.k; c++) {
				let clusterWeight = 0
				const members: Array<ClusterMember<ProfiledCorpusEntry>> = []
				validCorpus.forEach((item, i) => {
					const resps = model.predict(projected[i])
					const w = item.weight * resps[c]
					clusterWeight += w
					members.push({ item, resp: resps[c], weight: w, normWeight: 0 })
				})

				if (clusterWeight <= 0.01) continue
				members.forEach((m) => (m.normWeight = m.weight / clusterWeight))

				const featureMeans = { e: 0, v: 0, d: 0, a: 0, t: 0 }
				const genreWeights = new Map<string, number>()

				members.forEach((m) => {
					const f = m.item.features
					featureMeans.e += ((f.energy ?? 50) / 100) * m.normWeight
					featureMeans.v += ((f.valence ?? 50) / 100) * m.normWeight
					featureMeans.d += ((f.danceability ?? 50) / 100) * m.normWeight
					featureMeans.a += ((f.acousticness ?? 50) / 100) * m.normWeight
					featureMeans.t +=
						((firstNonempty(f.tempo) ?? 120) / 220) * m.normWeight

					m.item.genres.forEach((g) => {
						if (!discovery.moodDescriptors.has(g.name)) {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) ?? 0) + g.score * m.normWeight
							)
						}
					})
				})

				if (genreWeights.size === 0) {
					members.forEach((m) => {
						m.item.genres.forEach((g) => {
							genreWeights.set(
								g.name,
								(genreWeights.get(g.name) ?? 0) + g.score * m.normWeight
							)
						})
					})
				}

				const genreProfile = normalizeGenreProfile(genreWeights, 35)

				const popProfile = Array.from({ length: 10 }, () => 0)
				members.forEach((m) => {
					const pop = m.item.track.popularity ?? 50
					const bucket = Math.min(9, Math.floor(pop / 10))
					popProfile[bucket] += m.normWeight
				})

				pillars.push({
					id: c,
					mass: clusterWeight,
					quota: 0,
					members,
					featureMeans,
					genreProfile,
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
					quota: 0,
					members,
					featureMeans: { e: 0.5, v: 0.5, d: 0.5, a: 0.5, t: 0.54 },
					genreProfile: {},
					popProfile: Array.from({ length: 10 }, () => 0.1),
				})
			}

			const minMassThreshold = 0.18
			if (pillars.length > 1) {
				const viablePillars = pillars.filter((p) => p.mass >= minMassThreshold)
				if (viablePillars.length > 0 && viablePillars.length < pillars.length) {
					pillars = viablePillars
					const totalViableMass = pillars.reduce((sum, p) => sum + p.mass, 0)
					pillars.forEach((p) => (p.mass /= totalViableMass))
				} else if (viablePillars.length === 0) {
					pillars.sort((a, b) => b.mass - a.mass)
					pillars = [pillars[0]]
					pillars[0].mass = 1.0
				}
			}

			const dominantPillar = pillars.reduce(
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

			const pillarSeedMap = new Map<number, Array<string>>()
			const totalTargetSeeds = 34

			await Promise.all(
				pillars.map(async (pillar) => {
					const pillarSeedUris: Array<string> = []
					const sortedMembers = [...pillar.members]
					sortedMembers.sort((a, b) => b.normWeight - a.normWeight)
					const pillarTracks = sortedMembers.map((m) => m.item.track)

					const deepCuts = pillarTracks.filter((t) => (t.popularity ?? 50) < 50)
					const stapleTracks = pillarTracks.slice(0, 15)

					const addTrackSeed = (t: DiscoveryTrack) => {
						if (t.uri && !pillarSeedUris.includes(t.uri)) {
							pillarSeedUris.push(t.uri)
						}
					}

					shuffleArray(stapleTracks).slice(0, 3).forEach(addTrackSeed)
					shuffleArray(deepCuts).slice(0, 3).forEach(addTrackSeed)

					const pillarArtists: Array<ArtistSeed> = []
					pillarTracks.forEach((t) => {
						const aId = getPrimaryArtistId(t)
						if (aId && !pillarArtists.some((a) => a.id === aId)) {
							pillarArtists.push({ id: aId })
						}
					})

					if (pillarArtists.length > 0) {
						const l1Raw = await fetchRelatedBatch(pillarArtists, 12)
						const l1 = l1Raw.filter((a) => !knownArtistIds.has(a.id))
						let l2: Array<ArtistSeed> = []
						let l3: Array<ArtistSeed> = []

						if (l1.length > 0) {
							const l2Raw = await fetchRelatedBatch(l1, 12)
							l2 = l2Raw.filter((a) => !knownArtistIds.has(a.id))
						}

						if (l2.length >= 2) {
							const l3Raw = await fetchRelatedBatch(l2, 12)
							l3 = l3Raw.filter((a) => !knownArtistIds.has(a.id))
						}

						const uniqueUnknownsMap = new Map<string, ArtistSeed>()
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

			if (rawApiTracks.length === 0) {
				throw new Error(
					"Spotify Radio API didn't return recommendations. Try again!"
				)
			}

			if (!isHeadless) setProgress('Excluding...')

			const seedToPillarMap = new Map<string, number>()
			for (const { uri, pillarId } of allSeededUrisWithPillar) {
				if (!seedToPillarMap.has(uri)) seedToPillarMap.set(uri, pillarId)
			}
			const cleanCandidatePool = await filterRadioCandidates(rawApiTracks)

			if (cleanCandidatePool.length === 0) {
				throw new Error(
					'All recommended tracks were already known or filtered out.'
				)
			}

			if (!isHeadless) setProgress('Evaluating...')

			const candidateTrackIds = cleanCandidatePool.map((t) => t.id)
			const candidateUrisForGenres = cleanCandidatePool.map((t) => t.uri)

			const [candidateStats, candidateGenresMap] = await Promise.all([
				getBatchTrackStats(candidateTrackIds),
				fetchNativeSpotifyTrackGenresBatch(candidateUrisForGenres),
			])

			const evaluatedCandidates = cleanCandidatePool.map((t) => {
				const stats = candidateStats[t.id]
				const genres = mapTrackGenres(t.uri, candidateGenresMap)

				const nativePillarId =
					seedToPillarMap.get(t._seedUri) ?? dominantPillar.id
				return {
					...t,
					features: stats,
					genres,
					assignedPillarId: nativePillarId,
				}
			})

			const populatedCandidates = await fetchPopularityForMultipleTracks(
				evaluatedCandidates,
				null
			)

			const scoreTrackAgainstPillarProfile = (
				track: DiscoveryTrack & TrackFeatures,
				pillar: TastePillar
			) => {
				const vibeScore = scoreAudioFeatures(
					track.features,
					pillar.featureMeans
				)

				const musicalGenres = track.genres.filter(
					(genre) => !discovery.moodDescriptors.has(genre.name)
				)
				let combinedScore =
					musicalGenres.length > 0
						? vibeScore * 0.5 +
							scoreGenreProfile(musicalGenres, pillar.genreProfile) * 0.5
						: vibeScore

				if (track.popularity != null) {
					const bucket = Math.min(9, Math.floor(track.popularity / 10))
					const popWeight = pillar.popProfile[bucket] || 0
					combinedScore = combinedScore * 0.85 + popWeight * 15
				}

				return Math.min(100, Math.max(0, combinedScore))
			}

			const candidatesWithPop = populatedCandidates.map((t) => {
				const nativePillar =
					pillars.find((p) => p.id === t.assignedPillarId) ?? dominantPillar
				const nativeScore = scoreTrackAgainstPillarProfile(t, nativePillar)
				let assignedId = nativePillar.id
				let finalScore = nativeScore

				if (pillars.length > 1) {
					let bestSiblingId: number | null = null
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
				return {
					...t,
					assignedPillarId: assignedId,
					finalScore,
					lotteryWeight: Math.pow(Math.max(0.1, finalScore * fuzz), 2),
				}
			})

			if (!isHeadless) setProgress('Selecting...')

			const finalSelected: Array<(typeof candidatesWithPop)[number]> = []
			const globalSeenArtists = new Set<string>()
			const globalSeenAlbums = new Set<string>()
			const dominantPillarSelectedUris = new Set<string>()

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

					const albumId = getAlbumKey(candidate)
					const allArtistIds = getArtistKeys(candidate)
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
					const allArtistIds = getArtistKeys(candidate)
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
						finalSelected.map(getLeadArtistKey).filter(Boolean)
					)
					for (const candidate of remainingPool) {
						if (finalSelected.length >= targetPlaylistCount) break
						if (finalSelected.some((s) => s.uri === candidate.uri)) continue
						const leadArtistId = getLeadArtistKey(candidate)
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

			return await saveDiscovery(
				vibeType,
				playlistName,
				playlistDescription,
				finalSelected,
				dominantPillarSelectedUris
			)
		}
		return 'failed'
	} catch (error) {
		console.error(
			`Error in generateSpotifyRecommendations (${vibeType}):`,
			error
		)
		showNotification(
			error instanceof Error ? error.message : String(error),
			true
		)
		return 'failed'
	} finally {
		if (!isHeadless) {
			resetButtons()
		}
	}
}
