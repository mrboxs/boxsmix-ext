import { isRecord } from '../../spotify/storage.ts'

export const STORAGE_KEY_ANALYSIS_GENRE_SOURCES =
	'boxsmix-analysis-genre-sources'

export type AnalysisStorage = Pick<Storage, 'getItem' | 'setItem'>
export type AnalysisGenreConfig = {
	spotify_track: boolean
	spotify_artist: boolean
	everynoise_artist: boolean
	artist_limit: number
}

export function hasAnalysisGenreSource(config: AnalysisGenreConfig) {
	return (
		config.spotify_track || config.spotify_artist || config.everynoise_artist
	)
}

const DEFAULT_GENRE_CONFIG: AnalysisGenreConfig = {
	spotify_track: true,
	spotify_artist: true,
	everynoise_artist: true,
	artist_limit: 0,
}

export function loadAnalysisGenreConfig(
	storage: AnalysisStorage
): AnalysisGenreConfig {
	try {
		const stored = storage.getItem(STORAGE_KEY_ANALYSIS_GENRE_SOURCES)
		if (stored) {
			const parsed: unknown = JSON.parse(stored)
			if (isRecord(parsed)) {
				const artistLimit = Number(parsed.artist_limit)
				const config = {
					spotify_track:
						parsed.spotify_track === undefined || Boolean(parsed.spotify_track),
					spotify_artist:
						parsed.spotify_artist === undefined ||
						Boolean(parsed.spotify_artist),
					everynoise_artist:
						parsed.everynoise_artist === undefined ||
						Boolean(parsed.everynoise_artist),
					artist_limit:
						Number.isFinite(artistLimit) && artistLimit > 0
							? Math.floor(artistLimit)
							: 0,
				}
				if (!hasAnalysisGenreSource(config)) config.spotify_track = true
				return config
			}
		}
	} catch {
		return { ...DEFAULT_GENRE_CONFIG }
	}
	return { ...DEFAULT_GENRE_CONFIG }
}

export function saveAnalysisGenreConfig(
	storage: AnalysisStorage,
	config: AnalysisGenreConfig
) {
	try {
		storage.setItem(STORAGE_KEY_ANALYSIS_GENRE_SOURCES, JSON.stringify(config))
	} catch {
		// A storage failure still allows the settings to apply to the open modal.
	}
}
