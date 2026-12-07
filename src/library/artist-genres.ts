import { isArray } from 'effect/Array'
import { isRecord } from '../spotify/storage.ts'

type ArtistGenreRow = { genres?: Array<string>; spotifyGenres?: Array<string> }
export type StoredSpotifyArtistGenres = { spotifyGenres: Array<string> }

export type ArtistGenreRead = {
	rows: Map<string, ArtistGenreRow>
	queriedIds: Set<string>
	includeEveryNoise: boolean
	includeSpotify: boolean
}

export function createArtistGenreRead(
	includeEveryNoise: boolean,
	includeSpotify: boolean
): ArtistGenreRead {
	return {
		rows: new Map(),
		queriedIds: new Set(),
		includeEveryNoise,
		includeSpotify,
	}
}

function genreNames(value: unknown) {
	if (
		isArray(value) &&
		value.every(
			(tag): tag is string => typeof tag === 'string' && tag.trim().length > 0
		)
	) {
		return value
	}
}

export function readTrackSpotifyArtistGenres(value: unknown) {
	if (
		isArray(value) &&
		value.every((tag): tag is string => typeof tag === 'string')
	) {
		return value.filter((tag) => tag.trim().length > 0)
	}
}

export function readArtistGenreRows(
	result: ArtistGenreRead,
	ids: ReadonlyArray<string>,
	payload: unknown
) {
	if (!isRecord(payload)) return
	for (const id of ids) {
		result.queriedIds.add(id)
		const row = payload[id]
		if (isRecord(row)) {
			result.rows.set(id, {
				genres: result.includeEveryNoise ? genreNames(row.genres) : undefined,
				spotifyGenres: result.includeSpotify
					? genreNames(row.spotify_genres)
					: undefined,
			})
		}
	}
}

export function cacheSpotifyArtistGenres(
	cache: Map<string, Array<string>>,
	ids: Iterable<string>,
	result: ArtistGenreRead | null | undefined
) {
	const entries = []
	for (const key of ids) {
		const val = result?.rows.get(key)?.spotifyGenres
		if (val === undefined) continue
		cache.set(key, val)
		entries.push({ key, val: { spotifyGenres: val } })
	}
	return entries
}

export function restoreSpotifyArtistGenres(
	cache: Map<string, Array<string>>,
	stored: ReadonlyMap<string, unknown>
) {
	for (const [id, value] of stored) {
		if (cache.has(id)) continue
		if (isRecord(value)) {
			const genres = genreNames(value.spotifyGenres)
			if (genres) cache.set(id, genres)
		} else {
			const genres = genreNames(value)
			if (genres?.length) cache.set(id, genres)
		}
	}
}

export function trackSpotifyArtistGenres(
	ids: ReadonlyArray<string>,
	cache: ReadonlyMap<string, Array<string>>,
	trackGenres: unknown
) {
	const hits = ids.map((id) => cache.get(id))
	const fallback =
		ids.length === 0 || hits.includes(undefined)
			? readTrackSpotifyArtistGenres(trackGenres)
			: undefined
	return [
		...new Set([
			...hits.flatMap((genres) => genres ?? []),
			...(fallback ?? []),
		]),
	]
}
