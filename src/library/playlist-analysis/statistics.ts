import type { AnalysisModalDependencies } from './dependencies.ts'
import { analysisTrackId, firstNonempty, spotifyImageUrl } from './types.ts'
import type {
	AnalysisAudioStats,
	AnalysisContext,
	AnalysisSource,
	AnalysisTrack,
} from './types.ts'

type TrackLabel = { title: string; artist: string }
type VibePoint = TrackLabel & { x: number; y: number; plays: number }
type TimelinePoint = TrackLabel & { ts: number; year: number }
type VibeMatch = TrackLabel & { score: number }
export type ArtistStat = {
	id: string
	name: string
	count: number
	totalPlays: number
	avatar?: string
}
export type AlbumStat = {
	id: string
	name: string
	artist: string
	count: number
	cover: string | null
}
type DecadeStat = { count: number; artists: Record<string, number> }

const featureKeys = [
	'energy',
	'danceability',
	'valence',
	'acousticness',
	'speechiness',
	'instrumentalness',
	'tempo',
	'liveness',
] as const

function nonblank(value: string | null | undefined) {
	return value?.trim() ? value : undefined
}

function getArtistCredits(track: AnalysisTrack, primaryName: string) {
	let credits = track.artists?.length ? track.artists : track.track?.artists
	if (!credits?.length) {
		const names = track.allArtists?.split(', ')
		credits = track.artistUris?.map((uri, index) => ({
			uri,
			name: names?.[index],
		}))
	}
	const artists = credits?.flatMap(({ id, uri, name }) => {
		const displayName = nonblank(name)
		const artistId = firstNonempty(
			nonblank(id),
			nonblank(uri?.split(':')[2]),
			displayName
		)
		return artistId ? [{ id: artistId, name: displayName ?? primaryName }] : []
	})
	return artists?.length ? artists : [{ id: primaryName, name: primaryName }]
}

export function calculateAnalysisStatistics(
	trackCount: number,
	tracksWithDates: ReadonlyArray<AnalysisTrack>,
	tracksWithPlays: ReadonlyArray<AnalysisTrack>,
	audioStats: AnalysisAudioStats,
	services: Pick<AnalysisModalDependencies, 'getVibeScores' | 'getCamelotKey'>
) {
	const playsById = new Map<string, number>()
	for (const track of tracksWithPlays) {
		const id = firstNonempty(
			track.trackId,
			track.id,
			track.track?.id,
			track.uri?.split(':')[2]
		)
		if (id && track.playCount !== undefined && track.playCount !== 'N/A') {
			const count = Number.parseInt(String(track.playCount), 10)
			if (count > 0) playsById.set(id, count)
		}
	}

	let totalDuration = 0
	let explicitCount = 0
	let totalYear = 0
	let yearCount = 0
	let totalPlayCount = 0
	const validPlays: Array<number> = []
	const vibePoints: Array<VibePoint> = []
	const tempoList: Array<number> = []
	const timelinePoints: Array<TimelinePoint> = []
	const decadeStats: Record<number, DecadeStat> = {}
	const camelotCounts: Record<string, number> = {}
	const artistStats = new Map<string, ArtistStat>()
	const albumStats = new Map<string, AlbumStat>()
	const datedTracks: Array<{ track: AnalysisTrack; decade: number | null }> = []
	const featureSums = {
		energy: 0,
		danceability: 0,
		valence: 0,
		acousticness: 0,
		speechiness: 0,
		instrumentalness: 0,
		tempo: 0,
		liveness: 0,
	}
	let featureCount = 0
	const contextCounts: Partial<Record<string, number>> = {}
	const contextTracks: Partial<Record<string, Array<VibeMatch>>> = {}
	let totalContextTracks = 0

	for (const track of tracksWithDates) {
		const id = analysisTrackId(track)
		const audio = id ? audioStats[id] : undefined
		const title = firstNonempty(track.songTitle, track.name) ?? 'Unknown Track'
		const artist =
			nonblank(track.artistName) ??
			nonblank(track.artists?.[0]?.name) ??
			'Unknown Artist'

		const plays = (id ? playsById.get(id) : undefined) ?? 0
		if (plays > 0) {
			totalPlayCount += plays
			validPlays.push(plays)
		}
		for (const { id: artistId, name } of getArtistCredits(track, artist)) {
			const entry = artistStats.get(artistId) ?? {
				name,
				count: 0,
				totalPlays: 0,
				id: artistId,
			}
			entry.count++
			entry.totalPlays += plays
			artistStats.set(artistId, entry)
		}
		const albumId =
			firstNonempty(
				track.albumId,
				track.album?.id,
				track.track?.album?.id,
				track.albumName
			) ?? 'Unknown Album'
		const album = albumStats.get(albumId)
		if (album) {
			album.count++
		} else {
			const name =
				firstNonempty(
					track.albumName,
					track.album?.name,
					track.track?.album?.name
				) ?? 'Unknown Album'
			const images = track.track?.album?.images?.length
				? track.track.album.images
				: track.album?.images
			const cover = images?.length
				? images[images.length > 1 ? 1 : 0].url
				: track.metadata?.image_url
			albumStats.set(albumId, {
				id: albumId,
				name,
				artist,
				count: 1,
				cover: cover ? spotifyImageUrl(cover) : null,
			})
		}

		totalDuration +=
			[track.durationMs, track.durationMilis, track.track?.duration_ms].find(
				Boolean
			) ?? 0
		if (track.explicit || track.track?.explicit) explicitCount++

		if (
			audio?.energy != null &&
			!Number.isNaN(Number(audio.energy)) &&
			audio.valence != null &&
			!Number.isNaN(Number(audio.valence))
		) {
			vibePoints.push({
				x: Number(audio.valence),
				y: Number(audio.energy),
				title,
				artist,
				plays,
			})
			for (const key of featureKeys) {
				const value = audio[key]
				featureSums[key] += value ? Number(value) : 0
			}
			featureCount++

			const tempo = audio.tempo ? Number(audio.tempo) : 120
			if (tempo > 0) tempoList.push(tempo)

			const scores = Object.entries<number | undefined>(
				services.getVibeScores(audio)
			)
			const sum = scores.reduce((total, [, score]) => total + (score ?? 0), 0)
			if (sum > 0) {
				totalContextTracks++
				for (const [context, score] of scores) {
					if (score === undefined) continue
					contextCounts[context] = (contextCounts[context] ?? 0) + score / sum
					const matches = (contextTracks[context] ??= [])
					matches.push({ title, artist, score })
				}
			}
		}

		let decade = null
		if (track.releaseDate) {
			const date = new Date(track.releaseDate)
			const year = date.getFullYear()
			if (year > 1900) {
				timelinePoints.push({ ts: date.getTime(), year, title, artist })
				totalYear += year
				yearCount++
				decade = Math.floor(year / 10) * 10
				const era = (decadeStats[decade] ??= { count: 0, artists: {} })
				era.count++
				era.artists[artist] = (era.artists[artist] || 0) + 1
			}
		}
		datedTracks.push({ track, decade })

		if (audio && audio.key_raw !== -1 && audio.mode !== -1) {
			const key =
				firstNonempty(audio.camelot) ??
				services.getCamelotKey(
					audio.mode === undefined ? { ...audio, mode: 1 } : audio
				)
			if (key) camelotCounts[key] = (camelotCounts[key] || 0) + 1
		}
	}

	const sortedPlays = validPlays.toSorted((a, b) => a - b)
	const midpoint = Math.floor(sortedPlays.length / 2)
	let medianPlays = 0
	if (sortedPlays.length > 0) {
		medianPlays =
			sortedPlays.length % 2 === 1
				? sortedPlays[midpoint]
				: Math.round((sortedPlays[midpoint - 1] + sortedPlays[midpoint]) / 2)
	}

	return {
		trackCount,
		totalHours: Math.floor(totalDuration / 3600000),
		totalMins: Math.floor((totalDuration % 3600000) / 60000),
		explicitPct:
			trackCount > 0 ? Math.round((explicitCount / trackCount) * 100) : 0,
		avgYear: yearCount > 0 ? Math.round(totalYear / yearCount) : 'N/A',
		avgTempoQuickStat:
			featureCount > 0 ? Math.round(featureSums.tempo / featureCount) : 'N/A',
		totalPlayCount,
		medianPlays,
		vibePoints,
		tempoList,
		timelinePoints,
		decadeStats,
		camelotCounts,
		artistStats,
		albumStats,
		datedTracks,
		featureCount,
		featureSums,
		contextCounts,
		contextTracks,
		totalContextTracks,
	}
}

export type AnalysisStatistics = ReturnType<typeof calculateAnalysisStatistics>

export function rankAnalysisArtists(
	artistStats: ReadonlyMap<string, ArtistStat>,
	context: AnalysisContext,
	source: AnalysisSource
) {
	let artists = [...artistStats.values()]
	if (context === 'artist' && source.id) {
		artists = artists.filter(
			(artist) => artist.id !== source.id && artist.name !== source.name
		)
	} else if (context === 'artist' && source.name) {
		const targetName = source.name.toLowerCase()
		artists = artists.filter(
			(artist) => artist.name.toLowerCase() !== targetName
		)
	}
	return artists.toSorted(
		(a, b) =>
			b.count - a.count ||
			b.totalPlays - a.totalPlays ||
			(a.name || '').localeCompare(b.name || '')
	)
}
