import type { PlaylistAnalysisDependencies } from './dependencies.ts'
import { showPlaylistAnalysisModal } from './modal.ts'
import { firstNonempty } from './types.ts'
import type {
	AnalysisContext,
	AnalysisProgress,
	AnalysisSource,
	AnalysisTrack,
} from './types.ts'

export async function analyzeCurrentView(
	services: PlaylistAnalysisDependencies,
	progress: AnalysisProgress
) {
	const { uri, source, showNotification } = services
	const currentUri = services.getCurrentUri()
	const isPlaylist =
		currentUri &&
		(uri.isPlaylistV1OrV2(currentUri) ||
			source.isLikedSongsPage(currentUri) ||
			source.isLocalFilesPage(currentUri))
	const isArtist = currentUri && uri.isArtist(currentUri)
	const isAlbum = currentUri && uri.isAlbum(currentUri)
	if (!currentUri || (!isPlaylist && !isArtist && !isAlbum)) {
		showNotification(
			'Analysis is currently only available for Playlists, Artists, and Albums.',
			true
		)
		return
	}

	services.startProcessing()
	try {
		let tracks: Array<AnalysisTrack>
		let details: AnalysisSource = {
			name: 'Current View',
			ownerName: '',
			coverImage: null,
			id: null,
		}
		let context: AnalysisContext = 'playlist'
		const id = currentUri.split(':')[2]

		if (isPlaylist) {
			if (uri.isPlaylistV1OrV2(currentUri)) {
				tracks = await source.getPlaylistTracks(id)
				details = await source
					.getPlaylistDetails(currentUri)
					.catch(() => details)
			} else if (source.isLikedSongsPage(currentUri)) {
				tracks = await source.getLikedSongs()
				details.name = 'Liked Songs'
				details.coverImage =
					'https://misc.scdn.co/liked-songs/liked-songs-64.png'
			} else {
				tracks = await source.getLocalFiles()
				details.name = 'Local Files'
			}
		} else if (isArtist) {
			context = 'artist'
			details.id = id
			const rawTracks = await source.getArtistTracks(currentUri, progress)
			tracks = await source.prepareArtistTracks(rawTracks, progress)
			try {
				details.name = await source.getArtistName(currentUri)
				if (
					(details.name === 'Source' || details.name.startsWith('Unknown ')) &&
					tracks.length > 0
				) {
					let foundName: string | undefined
					for (const track of tracks) {
						const artists = track.artists ?? track.track?.artists ?? []
						const match = artists.find(
							(artist) =>
								firstNonempty(artist.id, artist.uri?.split(':')[2]) === id
						)
						if (match?.name) {
							foundName = match.name
							break
						}
					}
					details.name =
						firstNonempty(
							foundName,
							tracks[0].artistName,
							tracks[0].artists?.[0]?.name
						) ?? 'Unknown Artist'
				}
				details.coverImage = await source.getArtistCover(id)
			} catch {
				// Use the available title and fallback artwork when metadata is missing.
			}
		} else {
			context = 'album'
			tracks = await source.getAlbumTracks(id)
			try {
				details = await source.getAlbumDetails(currentUri)
			} catch {
				if (tracks.length > 0) {
					details.name =
						firstNonempty(
							tracks[0].trueAlbumName,
							tracks[0].albumName,
							tracks[0].album?.name
						) ?? 'Unknown Album'
				}
			}
		}

		if (tracks.length > 0) {
			const { convertedTracks, unconvertedCount } =
				await source.convertLocalTracks(tracks, progress)
			if (unconvertedCount > 0) {
				const plural = unconvertedCount === 1 ? 'track' : 'tracks'
				showNotification(
					`${unconvertedCount} local ${plural} not found on Spotify and were excluded from analysis.`,
					'warning'
				)
			}
			tracks = convertedTracks
		}
		await showPlaylistAnalysisModal(
			tracks,
			details,
			context,
			progress,
			services
		)
	} catch (error) {
		const message = error instanceof Error ? error.message : undefined
		showNotification(
			firstNonempty(message) ?? 'Failed to analyze current view.',
			true
		)
	} finally {
		services.resetButtons()
	}
}
