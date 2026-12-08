import type { GenreSources } from '../models.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import type { GenreTagsSettings } from './settings.ts'
import type {
	CollectionGenre,
	CollectionGenreRow,
	GenreCatalog,
	GenreTrack,
} from './types.ts'

const collectionProviders = [
	['spotify_track', 'spotify_track_genres', 'Spotify Track'],
	['everynoise_artist', 'everynoise_artist_genres', 'EveryNoise'],
	['spotify_artist', 'spotify_artist_genres', 'Spotify Artist'],
] as const
const providerOrder = ['Spotify Track', 'Spotify Artist', 'EveryNoise']

export function collectionGenreSources(
	settings: GenreTagsSettings
): GenreSources {
	return {
		spotify_track: settings.genreSourcesNpSpotifyTrack,
		spotify_artist: settings.genreSourcesNpSpotify,
		everynoise_artist: settings.genreSourcesNpEveryNoise,
		deezer: false,
	}
}

export function summarizeCollectionGenres(
	tracks: ReadonlyArray<GenreTrack>,
	rows: ReadonlyMap<string, CollectionGenreRow>,
	sources: GenreSources,
	catalog: GenreCatalog,
	data: Pick<
		GenreTagsDependencies['data'],
		| 'normalizeGenre'
		| 'isCountryOnly'
		| 'isWhitelistedGenre'
		| 'isPureMoodDescriptor'
	>
): Array<CollectionGenre> {
	const validationCache = new Map<string, string | null>()
	const totals = new Map<string, { count: number; sources: Set<string> }>()
	function validate(raw: string, spotifyTrack: boolean) {
		if (!raw) return null
		const name = raw.toLowerCase().trim()
		if (spotifyTrack && /^\d+$/.test(name)) return null
		const cached = validationCache.get(name)
		if (cached !== undefined) return cached
		let valid = null
		if (!data.isCountryOnly(name) && data.isWhitelistedGenre(name, catalog)) {
			const normalized = data.normalizeGenre(name)
			if (normalized && !data.isPureMoodDescriptor(normalized)) {
				valid = normalized
			}
		}
		validationCache.set(name, valid)
		return valid
	}

	for (const track of tracks) {
		const row = rows.get(track.uri)
		if (!row) continue
		const trackGenres = new Map<string, Set<string>>()
		for (const [source, field, label] of collectionProviders) {
			if (!sources[source]) continue
			for (const raw of row[field] ?? []) {
				const genre = validate(raw, source === 'spotify_track')
				if (!genre) continue
				const labels = trackGenres.get(genre)
				if (labels) labels.add(label)
				else trackGenres.set(genre, new Set([label]))
			}
		}
		for (const [genre, labels] of trackGenres) {
			const total = totals.get(genre)
			if (total) {
				total.count++
				for (const label of labels) total.sources.add(label)
			} else totals.set(genre, { count: 1, sources: labels })
		}
	}
	const ranked = Array.from(totals, ([name, { count, sources: labels }]) => {
		const percent = (count / tracks.length) * 100
		return {
			name,
			count,
			pctDisplay: percent < 1 ? '<1%' : `${Math.round(percent)}%`,
			barWidth: `${Math.min(100, percent + 1.5)}%`,
			sources: providerOrder.filter((label) => labels.has(label)),
		}
	})
	ranked.sort(
		(a, b) =>
			b.count - a.count ||
			b.sources.length - a.sources.length ||
			a.name.localeCompare(b.name)
	)
	return ranked.map((genre, index) => ({ ...genre, rank: index + 1 }))
}
