import { isArray } from 'effect/Array'
import type { DisplayGenre } from '../genre-tags/types.ts'
import type { GenreSource } from '../models.ts'
import { firstNonempty } from '../track-format.ts'
import type {
	BlacklistTrack,
	GenreBlacklistDependencies,
	TrackGenre,
} from './dependencies.ts'
import { genreConfidence, genreName } from './matching.ts'
import type { BlacklistMatch, RuleMatcher } from './matching.ts'
import type {
	GenreBlacklistConfig,
	GenreBlacklistSettings,
} from './settings.ts'

type GenreData = GenreBlacklistDependencies['data']

function hasActiveDisplaySource(
	item: DisplayGenre,
	{ sources, minSpotifyConfidence }: GenreBlacklistConfig
) {
	for (const source of item.sources) {
		if (source.startsWith('Spotify Track') && sources.spotify_track) {
			const match = /\((\d+)%\)/.exec(source)
			const confidence = match ? Number(match[1]) : 100
			if (confidence >= minSpotifyConfidence) return true
		}
		if (source.startsWith('Spotify Artist') && sources.spotify_artist) {
			return true
		}
		if (source.startsWith('EveryNoise') && sources.everynoise_artist) {
			return true
		}
		if (source.startsWith('Deezer') && sources.deezer) return true
	}
	return false
}

function getArtistIds(track: BlacklistTrack) {
	return [
		...new Set(
			[
				track.artistId,
				...(track.artists ?? []).map((artist) =>
					firstNonempty(artist.id, artist.uri?.split(':')[2])
				),
				...(track.artistUris ?? []).map((uri) => uri?.split(':')[2]),
				track.metadata?.artist_uri?.split(':')[2],
			].filter((id): id is string => Boolean(id))
		),
	]
}

async function readEveryNoiseGenres(
	data: GenreData,
	artistIds: Array<string>,
	check: (genres: ReadonlyArray<string>) => boolean,
	hasMatch: () => boolean
) {
	const { everyNoiseArtists, pendingEveryNoiseArtists, idb } = data
	const missing: Array<string> = []
	for (const id of artistIds) {
		const pending = pendingEveryNoiseArtists.get(id)
		if (pending) await pending.catch(() => undefined)
		let tags = everyNoiseArtists.get(id)
		if (!tags) {
			tags =
				(await idb.get('everyNoiseArtistTags', id, data.everyNoiseExpiry)) ??
				undefined
			if (tags) everyNoiseArtists.set(id, tags)
		}
		if (Array.isArray(tags)) {
			if (check(tags)) return
		} else missing.push(id)
	}
	if (hasMatch() || missing.length === 0) return
	const catalog = await data.loadCatalog()
	const ids = missing.toSorted()
	const load = data.getEveryNoiseGenres(ids).then((result) => {
		for (const id of ids) {
			const genres = (result.get(id) ?? []).filter(
				(genre) =>
					!data.isCountryOnly(genre) && data.isWhitelistedGenre(genre, catalog)
			)
			everyNoiseArtists.set(id, genres)
			void idb.set('everyNoiseArtistTags', id, genres)
			if (genres.length > 0 && !hasMatch()) check(genres)
		}
	})
	for (const id of ids) pendingEveryNoiseArtists.set(id, load)
	try {
		await load
	} finally {
		for (const id of ids) {
			if (pendingEveryNoiseArtists.get(id) === load) {
				pendingEveryNoiseArtists.delete(id)
			}
		}
	}
}

async function readDeezerGenres(track: BlacklistTrack, data: GenreData) {
	const isrc =
		firstNonempty(track.isrc, track.external_ids?.isrc, track.metadata?.isrc) ??
		(await data.getCoreIsrc(track.uri))
	if (!isrc) return []
	const cached = await data.idb.get('deezerGenres', isrc)
	if (Array.isArray(cached)) return cached
	const genres = await data.getDeezerGenres(isrc)
	void data.idb.set('deezerGenres', isrc, genres)
	return genres
}

export async function evaluateTrackGenres(
	track: BlacklistTrack,
	settings: GenreBlacklistSettings,
	data: GenreData,
	matcher: RuleMatcher,
	onMatch?: (match: BlacklistMatch) => void
): Promise<BlacklistMatch | null> {
	const displayedGenres = await data.readDisplayGenres(track.uri)
	const { sources, minSpotifyConfidence } = settings.config
	const covered = displayedGenres
		? { ...data.getDisplaySources() }
		: {
				spotify_track: false,
				spotify_artist: false,
				everynoise_artist: false,
				deezer: false,
			}
	// Display genres omit Spotify Track tags below 5%, while session coverage is used above 5%.
	covered.spotify_track &&= minSpotifyConfidence >= 5
	const resolved: Array<string> = []
	for (const item of displayedGenres?.values() ?? []) {
		if (
			item.name &&
			hasActiveDisplaySource(item, settings.config) &&
			!data.isCountryOnly(item.name)
		) {
			resolved.push(item.name)
		}
	}

	const session =
		data.readSessionGenres(track.uri) ??
		(track.isrc ? data.readSessionGenres(track.isrc) : undefined)
	const collect = (genres: ReadonlyArray<TrackGenre>, source: GenreSource) => {
		for (const item of genres) {
			const name = genreName(item)
			if (
				name &&
				(source !== 'spotify_track' ||
					genreConfidence(item) >= minSpotifyConfidence) &&
				!data.isCountryOnly(name)
			) {
				resolved.push(name)
			}
		}
	}
	if (session) {
		const cachedTrackTags = session.spotify_track_genres
		const trackTags = isArray(cachedTrackTags)
			? cachedTrackTags.map((genre) => {
					const score =
						typeof genre === 'string'
							? session._spotify_track_genre_scores?.[genre]
							: undefined
					return typeof genre === 'string' && score !== undefined
						? { name: genre, score }
						: genre
				})
			: undefined
		covered.spotify_track ||= Boolean(trackTags && minSpotifyConfidence > 5)
		covered.spotify_artist ||= Boolean(session._sp_artist_checked)
		covered.everynoise_artist ||= Boolean(session._everynoise_checked)
		covered.deezer ||= Boolean(session._deezer_checked)
		if (sources.spotify_track && trackTags) collect(trackTags, 'spotify_track')
		if (sources.spotify_artist && isArray(session.spotify_artist_genres)) {
			collect(session.spotify_artist_genres, 'spotify_artist')
		}
		if (
			sources.everynoise_artist &&
			isArray(session.everynoise_artist_genres)
		) {
			collect(session.everynoise_artist_genres, 'everynoise_artist')
		}
		if (sources.deezer && isArray(session.deezer_genres)) {
			collect(session.deezer_genres, 'deezer')
		}
	}

	const needSpotifyTrack = sources.spotify_track && !covered.spotify_track
	const needSpotifyArtist = sources.spotify_artist && !covered.spotify_artist
	const needEveryNoise = sources.everynoise_artist && !covered.everynoise_artist
	const needDeezer = sources.deezer && !covered.deezer
	const needsMoreGenres =
		needSpotifyTrack || needSpotifyArtist || needEveryNoise || needDeezer
	const deferredMatches: Array<BlacklistMatch> = []
	for (const name of resolved) {
		for (const rule of settings.rules) {
			if (
				!matcher.isGenreMatchedByRule(name, rule) ||
				matcher.isTrackExemptFromRule(resolved, rule)
			) {
				continue
			}
			const match = { matchedGenre: name, rule }
			if (needsMoreGenres && rule.excludedGenres?.length) {
				deferredMatches.push(match)
			} else {
				onMatch?.(match)
				return match
			}
		}
	}
	if (!needsMoreGenres) return null

	const result: { match: BlacklistMatch | null } = { match: null }
	const accept = (match: BlacklistMatch) => {
		result.match = match
		onMatch?.(match)
	}
	const check = (genres: ReadonlyArray<TrackGenre>, source: GenreSource) => {
		collect(genres, source)
		if (result.match) return true
		const match = matcher.findMatchingBlacklistRule(
			genres,
			source,
			settings,
			resolved
		)
		if (match?.rule.excludedGenres?.length) deferredMatches.push(match)
		else if (match) {
			accept(match)
			return true
		}
		return false
	}

	const tasks: Array<Promise<unknown>> = []
	if (needSpotifyTrack) {
		tasks.push(
			data
				.getNativeTrackGenres(track.uri)
				.then((genres) => check(genres, 'spotify_track'))
		)
	}
	const artistIds = getArtistIds(track)
	if (needSpotifyArtist && artistIds.length > 0) {
		tasks.push(
			data.loadSpotifyArtistGenres(artistIds).then(() => {
				for (const id of artistIds) {
					const tags = data.spotifyArtists.get(id)
					if (tags?.length && check(tags, 'spotify_artist')) return
				}
			})
		)
	}
	if (needEveryNoise && artistIds.length > 0) {
		tasks.push(
			readEveryNoiseGenres(
				data,
				artistIds,
				(genres) => check(genres, 'everynoise_artist'),
				() => result.match !== null
			)
		)
	}
	if (needDeezer) {
		tasks.push(
			readDeezerGenres(track, data).then((genres) => check(genres, 'deezer'))
		)
	}
	await Promise.allSettled(tasks)

	// A later source can supply an exception for a match in an earlier source.
	if (!result.match) {
		const match = deferredMatches.find(
			({ rule }) => !matcher.isTrackExemptFromRule(resolved, rule)
		)
		if (match) accept(match)
	}
	return result.match
}
