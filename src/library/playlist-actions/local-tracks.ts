import { wait } from '../effects.ts'
import { PLAYLIST_LIMIT } from './playlists.ts'
import type { createPlaylistWrites } from './playlists.ts'
import { errorMessage } from './types.ts'
import type {
	ActionTrack,
	Notify,
	PlaylistTarget,
	SetProgress,
} from './types.ts'

type SearchTrack = {
	uri: string
	id: string
	name: string
	artists: Array<{ name: string; uri?: string | null; id?: string | null }>
	album: { id: string | null; name: string; uri?: string | null }
	duration_ms: number
	explicit?: boolean
	is_playable?: boolean
	trackNumber?: number
	discNumber?: number
}

type LocalTrackDependencies = {
	isLocal: (uri: string) => boolean
	search: (query: string, limit: number) => Promise<Array<SearchTrack>>
}

type RetryStats = {
	totalRetries: number
	rateLimitHits: number
	networkErrors: number
}
type ConversionTrack = Pick<ActionTrack, 'name' | 'artistName' | 'uid'> & {
	uri?: string | null
}
type MissingTrack<T = ActionTrack> = { track: T; reason: string }
type FoundTrack<T = ActionTrack> = { localTrack: T; spotifyTrack: SearchTrack }
export type ConversionReport = {
	summary: Partial<
		RetryStats & {
			totalLocalTracks: number
			tracksWithMissingData: number
			tracksSearched: number
			tracksFound: number
			tracksNotFound: number
		}
	>
	foundTracks: Array<FoundTrack>
	notFoundTracks: Array<MissingTrack>
	tracksWithMissingData: Array<MissingTrack>
	retryStats: RetryStats
}

type SearchResult<T> = FoundTrack<T> | MissingTrack<T>
const BATCH_SIZE = 50
const MATCH_RETRY_DELAYS = [1000, 2000, 4000]
const REPORT_RETRY_DELAYS = [1000, 3000, 5000]

function firstWord(title = '') {
	return /[a-z0-9]+/.exec(title.toLowerCase())?.[0] ?? ''
}

function retryAfter(error: unknown, stats: RetryStats) {
	const response = error as {
		status?: number
		headers?: Record<string, string>
	} | null
	const message = errorMessage(error)
	if (response?.status === 429 || message.includes('429')) {
		stats.rateLimitHits++
		const seconds = Number.parseInt(
			response?.headers?.['retry-after'] ?? '',
			10
		)
		if (Number.isFinite(seconds)) return seconds * 1000
	} else if (
		!response?.status ||
		message.includes('network') ||
		message.includes('fetch')
	) {
		stats.networkErrors++
	}
}

async function searchWithRetry<T>(
	search: () => Promise<T>,
	context: string,
	stats?: RetryStats
): Promise<T> {
	const delays = stats ? REPORT_RETRY_DELAYS : MATCH_RETRY_DELAYS
	for (let attempt = 0; ; attempt++) {
		try {
			return await search()
		} catch (error) {
			const retryDelay = stats ? retryAfter(error, stats) : undefined
			if (attempt === delays.length) throw error
			const delay = retryDelay ?? delays[attempt]
			const message = `[BoxsMix] Retry ${attempt + 1}/${delays.length} for ${context} after ${delay}ms. Error:`
			if (stats) {
				stats.totalRetries++
				console.debug(message, errorMessage(error))
			} else console.warn(message, errorMessage(error))
			await wait(delay)
		}
	}
}

async function matchLocalTrack<T extends ConversionTrack>(
	track: T,
	index: number,
	search: LocalTrackDependencies['search'],
	stats?: RetryStats
): Promise<SearchResult<T>> {
	const artist = track.artistName ?? ''
	const artistTerm = [
		...new Set(
			artist
				.split(/[;,]/)
				.map((name) => name.trim())
				.filter(Boolean)
		),
	].join(' ')
	const title = firstWord(track.name)
	const artistWords = artist
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word.length > 1)
	const matches = (candidate: SearchTrack) => {
		if (!candidate.name || firstWord(candidate.name) !== title) return false
		const artists = candidate.artists
			.map(({ name }) => name)
			.join(' ')
			.toLowerCase()
		return artistWords.some((word) => artists.includes(word))
	}
	const escapeQuotes = (value: string) =>
		stats ? value.replace(/"/g, '\\"') : value
	try {
		const lenient = await searchWithRetry(
			() => search(`${track.name} ${artistTerm}`, 5),
			`track ${index} (lenient)`,
			stats
		)
		let spotifyTrack = lenient.find(matches)
		if (!spotifyTrack) {
			const strictQuery = `track:"${escapeQuotes(track.name ?? '')}" artist:"${escapeQuotes(artistTerm)}"`
			const strict = await searchWithRetry(
				() => search(strictQuery, 5),
				`track ${index} (strict)`,
				stats
			)
			spotifyTrack = strict.find(matches)
		}
		return spotifyTrack
			? { localTrack: track, spotifyTrack }
			: { track, reason: 'No items in search result' }
	} catch (error) {
		return { track, reason: `API Error: ${errorMessage(error)}` }
	}
}

async function matchLocalTracks<T extends ConversionTrack>(
	tracks: ReadonlyArray<T>,
	search: LocalTrackDependencies['search'],
	progress: SetProgress,
	stats?: RetryStats
) {
	const matches: Array<SearchResult<T>> = []
	for (let start = 0; start < tracks.length; start += BATCH_SIZE) {
		const batch = tracks.slice(start, start + BATCH_SIZE)
		progress(`${stats ? start : start + batch.length}/${tracks.length}`)
		matches.push(
			...(await Promise.all(
				batch.map((track, index) =>
					matchLocalTrack(track, start + index + 1, search, stats)
				)
			))
		)
		if (start + batch.length < tracks.length) await wait(100)
	}
	return matches
}

function convertedTrack(
	{ localTrack, spotifyTrack }: FoundTrack<ConversionTrack>,
	preserveLocal: boolean
) {
	const {
		uri,
		name,
		artists,
		album,
		is_playable,
		explicit,
		duration_ms,
		trackNumber = 0,
		discNumber = 1,
	} = spotifyTrack
	return {
		uri,
		name,
		artists,
		is_playable,
		explicit,
		uid: localTrack.uid,
		albumUri: album.uri,
		albumName: album.name,
		artistUris: artists.map((artist) => artist.uri),
		allArtists: artists.map((artist) => artist.name).join(', '),
		artistName: artists[0]?.name,
		durationMilis: duration_ms,
		durationMs: duration_ms,
		trackNumber,
		discNumber,
		playCount: 'N/A',
		popularity: null,
		releaseDate: null,
		track: {
			album: { id: album.id, name: album.name },
			id: spotifyTrack.id,
			name,
			duration_ms,
			explicit,
			artists,
			trackNumber,
			discNumber,
		},
		...(preserveLocal && localTrack.uri
			? { _originalLocalUri: localTrack.uri }
			: {}),
	} satisfies ActionTrack
}

export function createLocalTrackActions({
	isLocal,
	search,
}: LocalTrackDependencies) {
	async function convertLocalTracksToSpotify<T extends ConversionTrack>(
		tracks: ReadonlyArray<T>,
		progress: SetProgress = () => undefined,
		mode = 'convert_keep'
	) {
		const locals: Array<T> = []
		const convertedTracks: Array<T | ReturnType<typeof convertedTrack>> = []
		for (const track of tracks) {
			;(track.uri && isLocal(track.uri) ? locals : convertedTracks).push(track)
		}
		let unconvertedCount = 0
		if (locals.length > 0) {
			progress('Converting...')
			for (const item of await matchLocalTracks(locals, search, progress)) {
				if ('spotifyTrack' in item) {
					convertedTracks.push(convertedTrack(item, mode === 'preserve_local'))
				} else {
					unconvertedCount++
					if (mode === 'convert_keep' || mode === 'preserve_local') {
						convertedTracks.push({ ...item.track, _isUnmatchedLocal: true })
					}
				}
			}
		}
		return { convertedTracks, unconvertedCount }
	}

	async function convertLocalPlaylistToSpotify(
		deps: Pick<
			ReturnType<typeof createPlaylistWrites>,
			'createPlaylist' | 'addTracksToPlaylist' | 'addPlaylistToLibrary'
		> & {
			getLocalFilesTracks: () => Promise<Array<ActionTrack>>
			startProcessing: () => void
			resetButtons: () => void
			progress: SetProgress
			notify: Notify
			showReport: (
				report: ConversionReport,
				playlist: PlaylistTarget | null
			) => void
		}
	) {
		deps.startProcessing()
		const retryStats = { totalRetries: 0, rateLimitHits: 0, networkErrors: 0 }
		const report: ConversionReport = {
			summary: {},
			foundTracks: [],
			notFoundTracks: [],
			tracksWithMissingData: [],
			retryStats,
		}
		let playlist: PlaylistTarget | null = null
		try {
			deps.progress('Reading...')
			const localTracks = await deps.getLocalFilesTracks()
			if (localTracks.length === 0) {
				throw new Error('No local tracks found to convert.')
			}
			const searchable = localTracks.filter((track) => {
				if (track.name && track.artistName) return true
				report.tracksWithMissingData.push({
					track,
					reason: 'Missing track name or artist name',
				})
				return false
			})
			for (const item of await matchLocalTracks(
				searchable,
				search,
				deps.progress,
				retryStats
			)) {
				if ('spotifyTrack' in item) report.foundTracks.push(item)
				else report.notFoundTracks.push(item)
			}
			const found = report.foundTracks.length
			report.summary = {
				totalLocalTracks: localTracks.length,
				tracksWithMissingData: report.tracksWithMissingData.length,
				tracksSearched: searchable.length,
				tracksFound: found,
				tracksNotFound: report.notFoundTracks.length,
				...retryStats,
			}
			if (found === 0) {
				deps.notify('Could not find any matching tracks on Spotify.', 'warning')
				return
			}
			deps.progress('Creating...')
			playlist = await deps.createPlaylist(
				'Local Files (Spotify Version)',
				`Converted ${found} of ${localTracks.length} local tracks to Spotify tracks. Created by BoxsMix.`,
				{ retryIfRejected: true }
			)
			deps.progress('Saving...')
			if (found > PLAYLIST_LIMIT) {
				deps.notify(
					'Truncated to 10,000 tracks (Spotify API limit).',
					'warning'
				)
			}
			await deps.addTracksToPlaylist(
				playlist.id,
				report.foundTracks
					.slice(0, PLAYLIST_LIMIT)
					.map(({ spotifyTrack }) => spotifyTrack.uri),
				{ knownEmpty: true }
			)
			await deps.addPlaylistToLibrary(playlist.uri)
		} catch (error) {
			console.error('Error converting local playlist:', error)
			deps.notify(errorMessage(error), true)
		} finally {
			deps.resetButtons()
			deps.showReport(report, playlist)
		}
	}

	return { convertLocalTracksToSpotify, convertLocalPlaylistToSpotify }
}
