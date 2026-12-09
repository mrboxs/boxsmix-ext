import type {
	DedicatedPlaylistDependencies,
	GeneratorOptions,
	GeneratorResult,
	DedicatedGenreSources,
	DedicatedTrackSources,
	GenreCandidate,
} from './dependencies.ts'
import type { DedicatedPreferences } from './settings.ts'
import type { DedicatedTargets } from './targets.ts'
import { DEDICATED_KEYS, readSaved } from './settings.ts'
import { isTrackAvailable } from './track-availability.ts'

const RANDOM_GENRE_HISTORY_SIZE = 200
const RANDOM_GENRE_SELECTION_SIZE = 20

async function getDirectTracksFromGenrePlaylists(
	playlistsToFetch: ReadonlyMap<string, { uri: string; genre: string }>,
	numTracksNeeded: number,
	{
		getPlaylistTracks,
		getCandidateTracks,
		getTrackPlayability,
	}: DedicatedTrackSources,
	shuffleArray: DedicatedGenreSources['shuffleArray']
) {
	const directTracks: Array<GenreCandidate> = []
	const allSimplifiedTracks: Array<{ uri: string }> = []

	for (const playlist of playlistsToFetch.values()) {
		try {
			const playlistTracks = await getPlaylistTracks(playlist.uri)
			if (playlistTracks.length > 0) {
				allSimplifiedTracks.push(...playlistTracks)
			}
		} catch (error) {
			console.warn(
				`Could not fetch tracks for genre playlist ${playlist.genre}:`,
				error
			)
		}
	}

	if (allSimplifiedTracks.length === 0) {
		return []
	}

	const uniqueTracksMap = new Map(allSimplifiedTracks.map((t) => [t.uri, t]))
	const shuffledPool = shuffleArray(Array.from(uniqueTracksMap.values()))

	let poolIndex = 0

	while (
		directTracks.length < numTracksNeeded &&
		poolIndex < shuffledPool.length
	) {
		const needed = numTracksNeeded - directTracks.length
		const batchSize = Math.min(needed + 10, 50)
		const batchToTest = shuffledPool.slice(poolIndex, poolIndex + batchSize)
		poolIndex += batchSize

		if (batchToTest.length === 0) break

		const trackIds = batchToTest.map((t) => t.uri.split(':')[2])

		try {
			const responseTracks = await getCandidateTracks(trackIds)

			if (responseTracks) {
				const availabilityChecks = await Promise.all(
					responseTracks.map((t) => isTrackAvailable(t, getTrackPlayability))
				)
				for (let i = 0; i < responseTracks.length; i++) {
					const fullTrack = responseTracks[i]
					if (fullTrack && availabilityChecks[i]) {
						directTracks.push(fullTrack)
						if (directTracks.length >= numTracksNeeded) {
							break
						}
					}
				}
			}
		} catch (error) {
			console.warn(
				`Failed to fetch a batch of full track details for availability check:`,
				error
			)
		}
	}

	const flaggedTracks = directTracks.map((track) => ({
		...track,
		sourceInfo: {
			method: 'Direct Pick',
			sourcePlaylist: 'Various Genre Playlists',
		},
	}))

	return flaggedTracks
}

async function discoverTracksViaGenreSearch(
	selectedGenres: Array<string>,
	numTracksNeeded: number,
	existingTracks: Array<GenreCandidate>,
	{ searchGenreTracks, getTrackPlayability }: DedicatedTrackSources,
	shuffleArray: DedicatedGenreSources['shuffleArray']
) {
	const allSearchedTracks = new Map<string, GenreCandidate>()
	const existingTrackUris = new Set(existingTracks.map((t) => t.uri))

	for (const genre of selectedGenres) {
		const searchPromises = []
		for (let offset = 0; offset < 150; offset += 50) {
			searchPromises.push(
				searchGenreTracks(genre, offset).catch((e) => {
					console.warn('Internal search failed', e)
					return []
				})
			)
		}

		const searchResults = await Promise.all(searchPromises)

		for (const rawItems of searchResults) {
			if (rawItems.length > 0) {
				const mappedTracks = rawItems.map((i) => {
					const t = i.item.data
					return {
						uri: t.uri,
						id: t.uri.split(':')[2],
						name: t.name,
						artists: t.artists.items.map((a) => ({
							name: a.profile.name,
							uri: a.uri,
							id: a.uri ? a.uri.split(':')[2] : null,
						})),
						album: {
							name: t.albumOfTrack.name,
							uri: t.albumOfTrack.uri,
							id: t.albumOfTrack.uri.split(':')[2],
							images:
								t.albumOfTrack.coverArt?.sources?.map((s) => ({
									url: s.url,
								})) ?? [],
						},
						duration_ms: t.duration.totalMilliseconds,
						explicit: t.explicit,
						is_playable: t.playability?.playable,
					}
				})

				const availabilityChecks = await Promise.all(
					mappedTracks.map(async (track) => {
						if (track.is_playable === true) return true
						return isTrackAvailable(track, getTrackPlayability)
					})
				)

				mappedTracks.forEach((track, index) => {
					if (availabilityChecks[index] && !allSearchedTracks.has(track.uri)) {
						allSearchedTracks.set(track.uri, track)
					}
				})
			}
		}
	}

	if (allSearchedTracks.size === 0) {
		console.warn('Genre search returned no available tracks.')
		return []
	}

	const trackPool = Array.from(allSearchedTracks.values()).filter(
		(track) => !existingTrackUris.has(track.uri)
	)

	return shuffleArray(trackPool)
		.slice(0, numTracksNeeded)
		.map((track) => ({
			...track,
			sourceInfo: {
				method: 'Genre Search',
				searchTerm: selectedGenres.join(', '),
			},
		}))
}

export async function generateRandomGenrePlaylist(
	options: GeneratorOptions,
	{
		storage,
		tracks,
		genres,
		ui,
		playlists,
	}: Pick<
		DedicatedPlaylistDependencies,
		'storage' | 'tracks' | 'genres' | 'ui' | 'playlists'
	>,
	preferences: DedicatedPreferences,
	targets: DedicatedTargets
): Promise<GeneratorResult> {
	const { discoveryPlaylistSize } = preferences
	const { startProcessing, resetButtons, showNotification, setProgress } = ui
	const { getCatalog, shuffleArray, fetchAllTrackGenres } = genres
	const { isHeadless = false } = options
	if (!isHeadless) {
		startProcessing()
	}

	try {
		if (!isHeadless) setProgress('Finding...')
		const genrePlaylists = await getCatalog()

		const allAvailableGenres = [...new Set(genrePlaylists.map((p) => p.genre))]
		if (allAvailableGenres.length < RANDOM_GENRE_SELECTION_SIZE) {
			throw new Error(
				'Not enough genres in the database to create a random playlist.'
			)
		}

		let genreHistory = readSaved<Array<string>>(
			storage,
			DEDICATED_KEYS.genreHistory,
			[]
		)
		let availablePool = allAvailableGenres.filter(
			(genre) => !genreHistory.includes(genre)
		)

		if (availablePool.length < RANDOM_GENRE_SELECTION_SIZE) {
			genreHistory = []
			availablePool = allAvailableGenres
		}

		const selectedGenres = shuffleArray(availablePool).slice(
			0,
			RANDOM_GENRE_SELECTION_SIZE
		)

		genreHistory.push(...selectedGenres)
		if (genreHistory.length > RANDOM_GENRE_HISTORY_SIZE) {
			genreHistory = genreHistory.slice(
				genreHistory.length - RANDOM_GENRE_HISTORY_SIZE
			)
		}
		storage.setItem(DEDICATED_KEYS.genreHistory, JSON.stringify(genreHistory))

		const playlistsToFetch = new Map<string, { genre: string; uri: string }>()
		for (const selectedGenre of selectedGenres) {
			const matchingPlaylists = genrePlaylists.filter(
				(p) => p.genre === selectedGenre
			)
			if (matchingPlaylists.length > 0) {
				const chosenPlaylist =
					matchingPlaylists[
						Math.floor(Math.random() * matchingPlaylists.length)
					]
				playlistsToFetch.set(chosenPlaylist.uri, chosenPlaylist)
			}
		}

		if (playlistsToFetch.size === 0) {
			throw new Error(
				'Could not find any genre playlists for the random selection.'
			)
		}

		const tracksPerPart = Math.ceil(discoveryPlaylistSize / 2)

		if (!isHeadless) setProgress('Fetching...')
		const directTracks = await getDirectTracksFromGenrePlaylists(
			playlistsToFetch,
			tracksPerPart,
			tracks,
			shuffleArray
		)

		if (!isHeadless) setProgress('Discover...')
		const searchedTracks = await discoverTracksViaGenreSearch(
			selectedGenres,
			tracksPerPart,
			directTracks,
			tracks,
			shuffleArray
		)

		if (!isHeadless) setProgress('Combining...')
		const allTracks = [...directTracks, ...searchedTracks]

		const uniqueFinalTracks = Array.from(
			new Map(allTracks.map((t) => [t.uri, t])).values()
		)
		const finalSizedTracks = shuffleArray(uniqueFinalTracks).slice(
			0,
			discoveryPlaylistSize
		)

		if (!isHeadless) setProgress('Sorting...')
		const { trackGenreMap } = await fetchAllTrackGenres(finalSizedTracks)
		const sortedTracks = interleaveSortByGenre(finalSizedTracks, trackGenreMap)

		const trackUris = sortedTracks.map((t) => t.uri)
		const playlistName = `Random Genre Explorer`

		let genreListString = selectedGenres.slice(0, 10).join(', ')
		const maxGenreListLength = 240
		if (genreListString.length > maxGenreListLength) {
			genreListString = genreListString.substring(0, maxGenreListLength) + '...'
		}
		const playlistDescription = `A playlist exploring a random mix of genres including: ${genreListString}. Created by BoxsMix.`

		if (!isHeadless) setProgress('Creating...')
		const { playlist: newPlaylist, wasUpdated } = await targets.savePlaylist(
			'randomGenreExplorer',
			playlistDescription,
			trackUris,
			() => {
				if (!isHeadless) setProgress('Saving...')
			}
		)

		showNotification(
			`Playlist "${playlistName}" ${wasUpdated ? 'updated' : 'created'}!`
		)
		if (!isHeadless) await playlists.navigateToPlaylist(newPlaylist)
		return 'saved'
	} catch (error) {
		console.error('Error in Random Genre Explorer:', error)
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

function interleaveSortByGenre(
	tracks: Array<GenreCandidate>,
	trackGenreMap: ReadonlyMap<string, Array<{ name: string }>>
) {
	if (tracks.length === 0) return []

	const genreToTracksMap = new Map<string, Array<GenreCandidate>>()
	const trackToGenresMap = new Map<string, Array<string>>()

	tracks.forEach((track) => {
		const genres = trackGenreMap.get(track.uri)
		if (genres && genres.length > 0) {
			const genreNames = genres.map((g) => g.name)
			trackToGenresMap.set(track.uri, genreNames)

			genreNames.forEach((genreName) => {
				if (!genreToTracksMap.has(genreName)) {
					genreToTracksMap.set(genreName, [])
				}
				genreToTracksMap.get(genreName)?.push(track)
			})
		} else {
			const NO_GENRE_KEY = '__no_genre__'
			if (!genreToTracksMap.has(NO_GENRE_KEY)) {
				genreToTracksMap.set(NO_GENRE_KEY, [])
			}
			genreToTracksMap.get(NO_GENRE_KEY)?.push(track)
			trackToGenresMap.set(track.uri, [NO_GENRE_KEY])
		}
	})

	const sortedTracks = []
	const remainingTracksUris = new Set<string>(tracks.map((t) => t.uri))
	let lastGenre: string | null = null

	while (remainingTracksUris.size > 0) {
		let availableGenres = [...genreToTracksMap]
			.filter(([, list]) => list.length > 0)
			.map(([genre]) => genre)

		if (
			availableGenres.length > 1 &&
			lastGenre &&
			availableGenres.includes(lastGenre)
		) {
			availableGenres = availableGenres.filter((g) => g !== lastGenre)
		}

		if (availableGenres.length === 0) {
			availableGenres = [...genreToTracksMap]
				.filter(([, list]) => list.length > 0)
				.map(([genre]) => genre)
			if (availableGenres.length === 0) break
		}

		const chosenGenre =
			availableGenres[Math.floor(Math.random() * availableGenres.length)]
		const tracksInGenre = genreToTracksMap.get(chosenGenre)
		if (!tracksInGenre) break
		const chosenTrack = tracksInGenre.splice(
			Math.floor(Math.random() * tracksInGenre.length),
			1
		)[0]

		sortedTracks.push(chosenTrack)
		remainingTracksUris.delete(chosenTrack.uri)
		lastGenre = chosenGenre

		const allGenresOfChosenTrack = trackToGenresMap.get(chosenTrack.uri)
		allGenresOfChosenTrack?.forEach((genreName) => {
			const list = genreToTracksMap.get(genreName)
			if (list) {
				const index = list.findIndex((t) => t.uri === chosenTrack.uri)
				if (index > -1) {
					list.splice(index, 1)
				}
			}
		})
	}

	return sortedTracks
}
