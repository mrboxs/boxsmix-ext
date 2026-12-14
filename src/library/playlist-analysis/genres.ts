import { isArray } from 'effect/Array'
import { isRecord } from '../../spotify/storage.ts'
import type { ProgressCallback } from '../batch.ts'
import type { AnalysisGenreDependencies } from './dependencies.ts'
import type { AnalysisGenreConfig } from './settings.ts'
import { firstNonempty } from './types.ts'
import type { AnalysisTrack } from './types.ts'

export type GenreCounts = Record<string, number>
type DatedTrack = { track: AnalysisTrack; decade: number | null }
type TrackGenres = {
	uri: AnalysisTrack['uri']
	ids: Array<string>
	decade: number | null
}
type FetchOptions = {
	forceIgnoreLimit?: boolean
	onProgress?: ProgressCallback
}

export async function createAnalysisGenres(
	tracks: ReadonlyArray<AnalysisTrack>,
	services: AnalysisGenreDependencies
) {
	function artistIds(track: AnalysisTrack) {
		if (track.uri && services.isLocal(track.uri)) return []
		return services
			.getArtistUris(track)
			.filter((uri): uri is string =>
				Boolean(uri && uri !== services.variousArtistsUri)
			)
			.map((uri) => uri.split(':')[2])
			.filter(Boolean)
	}

	const spotifyTrackUris = tracks
		.map((track) => track.uri)
		.filter((uri): uri is string => Boolean(uri?.startsWith('spotify:track:')))
	const allArtistIds = [...new Set(tracks.flatMap(artistIds))]
	const primaryNames = new Set(
		tracks
			.map((track) =>
				(
					firstNonempty(
						track.artistName,
						track.artists?.[0]?.name,
						track.track?.artists?.[0]?.name
					) ?? ''
				).trim()
			)
			.filter(
				(name) =>
					name && name !== 'Unknown Artist' && name !== 'Various Artists'
			)
	)
	const uniqueArtistCount =
		primaryNames.size > 0 ? primaryNames.size : allArtistIds.length
	const isAllowedSpotifyTrackGenre = await services.loadTrackGenreFilter()

	let nativeGenres: Awaited<
		ReturnType<AnalysisGenreDependencies['fetchTrackGenres']>
	> | null = null
	let spotifyArtistsFetched = false
	let everyNoiseFetched = false
	let skippedEveryNoise = false

	function pendingSources(config: AnalysisGenreConfig) {
		return {
			spotifyTrack:
				config.spotify_track && !nativeGenres && spotifyTrackUris.length > 0,
			spotifyArtist:
				config.spotify_artist &&
				!spotifyArtistsFetched &&
				allArtistIds.length > 0,
			everyNoise:
				config.everynoise_artist &&
				!everyNoiseFetched &&
				allArtistIds.length > 0,
		}
	}

	function needsFetch(config: AnalysisGenreConfig) {
		const pending = pendingSources(config)
		return pending.spotifyTrack || pending.spotifyArtist || pending.everyNoise
	}

	async function fetchGenres(
		config: AnalysisGenreConfig,
		{ forceIgnoreLimit = false, onProgress }: FetchOptions = {}
	) {
		skippedEveryNoise = false
		const pending = pendingSources(config)
		if (
			pending.everyNoise &&
			!forceIgnoreLimit &&
			config.artist_limit > 0 &&
			uniqueArtistCount > config.artist_limit
		) {
			await services.restoreCachedEveryNoise(allArtistIds)
			everyNoiseFetched = allArtistIds.every(
				(id) => services.readEveryNoise(id) !== undefined
			)
			skippedEveryNoise = !everyNoiseFetched
			pending.everyNoise = false
		}

		const activeCount =
			Number(pending.spotifyTrack) +
			Number(pending.spotifyArtist) +
			Number(pending.everyNoise)
		if (activeCount === 0) {
			onProgress?.(100)
			return
		}

		let trackProgress = 0
		let artistProgress = 0
		let everyNoiseProgress = 0
		const report = () => {
			onProgress?.(
				Math.min(
					100,
					Math.round(
						(trackProgress + artistProgress + everyNoiseProgress) / activeCount
					)
				)
			)
		}

		let prefetched = null
		if (pending.spotifyArtist && pending.everyNoise) {
			await Promise.all([
				services.restoreCachedEveryNoise(allArtistIds),
				services.restoreCachedSpotifyArtists(allArtistIds),
			])
			const missingEveryNoise = allArtistIds.filter(
				(id) => services.readEveryNoise(id) === undefined
			)
			const missingSpotify = allArtistIds.filter(
				(id) => services.readSpotifyArtist(id) === undefined
			)
			if (missingEveryNoise.length > 0 && missingSpotify.length > 0) {
				prefetched = await services.fetchSharedArtistGenres([
					...new Set([...missingEveryNoise, ...missingSpotify]),
				])
			}
		}

		const tasks: Array<Promise<unknown>> = []
		if (pending.spotifyTrack) {
			tasks.push(
				services.fetchTrackGenres(spotifyTrackUris).then((genres) => {
					nativeGenres = genres
					trackProgress = 100
					report()
				})
			)
		}
		if (pending.spotifyArtist) {
			tasks.push(
				services.fetchSpotifyArtists(allArtistIds, prefetched).then(() => {
					spotifyArtistsFetched = true
					artistProgress = 100
					report()
				})
			)
		}
		if (pending.everyNoise) {
			tasks.push(
				services
					.fetchEveryNoise(
						allArtistIds,
						(percent) => {
							everyNoiseProgress = percent
							report()
						},
						prefetched
					)
					.then(() => {
						everyNoiseFetched = true
						everyNoiseProgress = 100
						report()
					})
			)
		}

		await Promise.all(tasks)
		onProgress?.(100)
	}

	function prepareTracks(
		datedTracks: ReadonlyArray<DatedTrack>
	): Array<TrackGenres> {
		return datedTracks.map(({ track, decade }) => ({
			uri: track.uri,
			ids: artistIds(track),
			decade,
		}))
	}

	function countGenres(
		config: AnalysisGenreConfig,
		genreTracks: ReadonlyArray<TrackGenres>
	) {
		const genreCounts: GenreCounts = {}
		const genresByDecade: Partial<Record<number, GenreCounts>> = {}
		let tracksWithGenres = 0
		const useSpotifyArtist = config.spotify_artist && spotifyArtistsFetched
		const useEveryNoise =
			config.everynoise_artist && everyNoiseFetched && !skippedEveryNoise

		function addGenre(
			genres: Set<string>,
			name: string,
			isSpotifyTrack = false
		) {
			const raw = name.toLowerCase().trim()
			if (!raw || /^\d+$/.test(raw) || services.isCountryOnly(raw)) return
			if (isSpotifyTrack && !isAllowedSpotifyTrackGenre(raw)) return
			const norm = services.normalizeGenre(raw)
			if (
				norm &&
				!services.isCountryOnly(norm) &&
				!services.isMoodDescriptor(norm)
			) {
				genres.add(norm)
			}
		}

		for (const { uri, ids, decade } of genreTracks) {
			const genres = new Set<string>()
			if (config.spotify_track && uri) {
				for (const genre of nativeGenres?.get(uri) ?? []) {
					if (
						typeof genre?.score === 'number' &&
						genre.score < services.minSpotifyTrackGenreScore
					) {
						continue
					}
					addGenre(genres, genre?.name ?? '', true)
				}
			}
			if (useSpotifyArtist) {
				for (const id of ids) {
					for (const tag of services.readSpotifyArtist(id) ?? []) {
						addGenre(genres, tag)
					}
				}
			}
			if (useEveryNoise) {
				for (const id of ids) {
					const tags = services.readEveryNoise(id)
					if (!isArray(tags)) continue
					for (const tag of tags) {
						if (typeof tag === 'string') addGenre(genres, tag)
						else if (isRecord(tag) && typeof tag.name === 'string') {
							addGenre(genres, tag.name)
						}
					}
				}
			}

			if (genres.size === 0) continue
			tracksWithGenres++
			const era = decade === null ? undefined : (genresByDecade[decade] ??= {})
			for (const genre of genres) {
				const label = services.formatGenreTitle(genre)
				genreCounts[label] = (genreCounts[label] || 0) + 1
				if (era) era[label] = (era[label] || 0) + 1
			}
		}
		return { genreCounts, tracksWithGenres, genresByDecade }
	}

	return {
		uniqueArtistCount,
		get skippedEveryNoise() {
			return skippedEveryNoise
		},
		needsFetch,
		fetchGenres,
		prepareTracks,
		countGenres,
	}
}
