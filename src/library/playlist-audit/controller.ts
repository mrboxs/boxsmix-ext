import { firstNonempty } from '../track-format.ts'
import { findUnavailableRows } from './availability.ts'
import type { PlaylistAuditDependencies } from './dependencies.ts'
import { showDuplicateAuditModal } from './duplicate-modal.ts'
import { findDuplicates } from './duplicates.ts'
import type { AuditMode, AuditSourceKind, AuditTrack } from './types.ts'
import { showUnavailableTracksModal } from './unavailable-modal.ts'

async function canEditPlaylist(
	currentUri: string,
	source: PlaylistAuditDependencies['source']
) {
	try {
		const playlist = await source.getPlaylistMetadata(currentUri)
		if (playlist?.canEdit === true || playlist?.canModify === true) return true
		const owner = playlist?.owner
		const user = await source.getUser()
		const userId = firstNonempty(user?.username, user?.id)
		return Boolean(
			userId &&
			(owner?.username === userId ||
				owner?.id === userId ||
				owner?.uri === `spotify:user:${userId}`)
		)
	} catch {
		return false
	}
}

export async function auditCurrentView(
	mode: AuditMode,
	services: PlaylistAuditDependencies
) {
	const { source, uri, ui } = services
	const currentUri = source.getCurrentUri()
	if (!currentUri) {
		ui.showNotification(
			'Please select a playlist, album, or artist first.',
			true
		)
		return
	}

	if (mode === 'unavailable' && source.isLocalFilesPage(currentUri)) {
		ui.showNotification(
			'Regional availability only applies to Spotify catalogue tracks.',
			'warning'
		)
		return
	}

	ui.startProcessing()
	try {
		let tracks: Array<AuditTrack>
		let kind: AuditSourceKind
		let editable = false
		if (uri.isPlaylistV1OrV2(currentUri)) {
			kind = 'playlist'
			tracks = await source.getPlaylistTracks(currentUri.split(':')[2])
			editable = await canEditPlaylist(currentUri, source)
		} else if (uri.isArtist(currentUri)) {
			kind = 'artist'
			tracks = await source.getArtistTracks(currentUri, ui.setProgress)
		} else if (source.isLikedSongsPage(currentUri)) {
			kind = 'liked-songs'
			tracks = await source.getLikedSongs()
		} else if (source.isLocalFilesPage(currentUri)) {
			kind = 'local-files'
			tracks = await source.getLocalFiles()
		} else if (uri.isAlbum(currentUri)) {
			kind = 'album'
			tracks = await source.getAlbumTracks(currentUri.split(':')[2])
		} else {
			throw new Error(
				mode === 'unavailable'
					? 'Unsupported view type for availability audit.'
					: 'Unsupported view type for duplicate audit.'
			)
		}

		if (tracks.length === 0) {
			ui.showNotification('No tracks found to audit.', 'warning')
			return
		}

		const context = { currentUri, kind, canEditPlaylist: editable }
		if (mode === 'unavailable') {
			const unavailableRows = findUnavailableRows(tracks, (trackUri) =>
				uri.isLocal(trackUri)
			)
			if (unavailableRows.length === 0) {
				ui.showNotification('All tracks are available in your region!')
				return
			}
			const sourceName = await source.getSourceName(currentUri)
			ui.resetButtons()
			await showUnavailableTracksModal(
				{
					unavailableRows,
					allTracks: tracks,
					context: { ...context, sourceName },
				},
				services
			)
			return
		}

		const { families, allTracks } = await findDuplicates(
			tracks,
			kind,
			services.duplicates,
			ui.setProgress
		)
		if (families.length === 0) {
			ui.showNotification(
				kind === 'local-files'
					? 'No duplicate tracks found in Local Files!'
					: 'No duplicate tracks found in this playlist!'
			)
			return
		}
		const sourceName = await source.getSourceName(currentUri)
		ui.resetButtons()
		await showDuplicateAuditModal(
			{ families, allTracks, context: { ...context, sourceName } },
			services
		)
	} catch (error) {
		const unavailable = mode === 'unavailable'
		console.error(
			unavailable
				? '[BoxsMix] Unavailable tracks audit failed:'
				: '[BoxsMix] Duplicate audit failed:',
			error
		)
		ui.showNotification(
			(error instanceof Error && error.message) ||
				(unavailable
					? 'Failed to audit track availability.'
					: 'Failed to audit duplicates.'),
			true
		)
	} finally {
		ui.resetButtons()
	}
}
