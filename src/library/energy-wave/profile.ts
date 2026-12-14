import type { AudioStats } from '../dynamic-playlists/types.ts'
import { getCleanTitle } from '../metadata/track-title.ts'
import type { TrackCacheData } from '../metadata/track-utils.ts'
import { firstNonempty } from '../track-format.ts'

type AudioValue = number | string | boolean | null
export type WaveFeatures = Partial<
	Record<
		keyof Omit<AudioStats, 'camelot'> | 'speechiness' | 'loudness',
		AudioValue
	>
> &
	Pick<AudioStats, 'camelot'>

type Artist = NonNullable<TrackCacheData['artists']>[number]
type Artists = Array<Artist | null | undefined>
type TrackDetails = Pick<TrackCacheData, 'name' | 'album' | 'duration_ms'> & {
	artists?: Artists | null
}

export type WaveTrack = WaveFeatures &
	TrackDetails &
	Pick<TrackCacheData, 'id' | 'uri' | 'popularity'> & {
		trackId?: string | null
		songTitle?: string | null
		artistName?: string | null
		artistUris?: Array<string | null | undefined> | null
		albumId?: string | null
		albumUri?: string | null
		albumName?: string | null
		track?: TrackDetails | null
		features?: WaveFeatures | null
	}

export type ReadCamelotKey = (
	features: WaveFeatures
) => string | null | undefined

function normalizeAudioValue(value: AudioValue | undefined) {
	if (value == null || value === '' || typeof value === 'boolean') return null
	const numeric = Number(value)
	if (!Number.isFinite(numeric)) return null
	if (numeric > 0 && numeric < 1) return numeric
	return Math.max(0, Math.min(1, numeric / 100))
}

function stripUriPrefix(value: string | null | undefined, prefix: string) {
	if (!value) return ''
	const id = String(value).trim()
	return id.startsWith(prefix) ? id.slice(prefix.length) : id
}

function readArtistKeys(track: WaveTrack) {
	const keys = new Set<string>()
	const add = (value: string | null | undefined) => {
		const key = stripUriPrefix(value, 'spotify:artist:')
		if (key) keys.add(key)
	}
	const artists = Array.isArray(track.artists) ? track.artists : []
	const nestedArtists = Array.isArray(track.track?.artists)
		? track.track.artists
		: []

	for (const artist of artists) add(firstNonempty(artist?.id, artist?.uri))
	if (Array.isArray(track.artistUris)) track.artistUris.forEach(add)
	for (const artist of nestedArtists) {
		add(firstNonempty(artist?.id, artist?.uri))
	}
	if (keys.size === 0) {
		for (const artist of [...artists, ...nestedArtists]) {
			if (artist?.name) add(artist.name.toLowerCase().trim())
		}
	}
	if (keys.size === 0 && track.artistName) {
		add(track.artistName.toLowerCase().trim())
	}
	return [...keys]
}

function readAlbumKey(track: WaveTrack) {
	const id = stripUriPrefix(
		firstNonempty(
			track.albumId,
			track.album?.id,
			track.track?.album?.id,
			track.albumUri,
			track.album?.uri,
			track.track?.album?.uri
		),
		'spotify:album:'
	)
	if (id) return id
	const name = firstNonempty(
		track.albumName,
		track.album?.name,
		track.track?.album?.name
	)
	return name ? name.toLowerCase().trim() : 'unknown'
}

export function describeWaveTrack(
	track: WaveTrack,
	getCamelotKey: ReadCamelotKey
) {
	const features = track.features?.energy != null ? track.features : track
	const energy = normalizeAudioValue(features.energy) ?? 0.5
	const danceability = normalizeAudioValue(features.danceability) ?? 0.5
	const acousticness = normalizeAudioValue(features.acousticness) ?? 0.5
	const instrumentalness = normalizeAudioValue(features.instrumentalness) ?? 0
	const speechiness = normalizeAudioValue(features.speechiness) ?? 0.1
	const rawLoudness =
		features.loudness == null ? NaN : Number(features.loudness)
	const loudness = Number.isNaN(rawLoudness) ? -10 : rawLoudness
	const rawTempo = Number(features.tempo)
	const tempo = rawTempo > 0 ? rawTempo : null
	const effectiveTempo = tempo ?? 120
	const camelotKey = getCamelotKey(features)

	let valence =
		normalizeAudioValue(features.valence) ??
		Math.max(
			0.15,
			Math.min(
				0.85,
				0.35 * energy +
					0.35 * danceability +
					(features.mode === 1 ? 0.12 : 0.04) +
					0.1 * (1 - acousticness)
			)
		)
	if (
		loudness > -6 &&
		acousticness < 0.05 &&
		energy > 0.75 &&
		(speechiness > 0.12 || effectiveTempo > 130)
	) {
		valence = Math.min(valence, 0.35 + 0.3 * (1 - energy))
	}

	const danceDrive =
		danceability *
		(1 - 0.7 * acousticness) *
		(energy >= 0.5 ? 1 : Math.max(0.2, energy / 0.5))
	const tonalityWeight = Math.max(
		0.15,
		Math.min(
			1,
			(1 - speechiness * 1.5) * (1 - Math.max(0, instrumentalness - 0.7))
		)
	)
	const artistKeys = readArtistKeys(track)
	const popularity = Number(track.popularity)
	return {
		energy,
		valence,
		danceDrive,
		acousticness,
		loudness,
		tempo,
		camelotKey,
		tonalityWeight,
		isChill:
			(acousticness > 0.55 && energy < 0.45) ||
			(instrumentalness > 0.45 && energy < 0.6),
		cleanTitle: getCleanTitle(
			firstNonempty(track.songTitle, track.name, track.track?.name)
		),
		artistKey: artistKeys[0] ?? 'unknown',
		artistKeys,
		albumKey: readAlbumKey(track),
		popularity: popularity > 0 ? popularity : 50,
	}
}

export type WaveProfile = ReturnType<typeof describeWaveTrack>
export type TimedWaveProfile = Omit<WaveProfile, 'tempo'> & { tempo: number }
