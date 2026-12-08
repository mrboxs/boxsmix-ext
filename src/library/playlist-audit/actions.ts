import type { AuditActionDependencies, AuditPlaylist } from './dependencies.ts'
import {
	STORAGE_KEY_BACKUP_DUPLICATES_ON_REMOVE,
	STORAGE_KEY_BACKUP_UNAVAILABLE_ON_REMOVE,
} from './settings.ts'
import type { AuditMode, AuditSource, AuditTrack } from './types.ts'

export const auditLabels = {
	unavailable: {
		itemTypeName: 'Unavailable Tracks',
		backupSuffix: '(Unavailable)',
		backupKey: STORAGE_KEY_BACKUP_UNAVAILABLE_ON_REMOVE,
		cleanSuffix: '(Clean)',
		cleanDescription: (name: string) =>
			`Clean copy of ${name} without regionally unavailable tracks. Created by BoxsMix.`,
	},
	duplicates: {
		itemTypeName: 'Duplicate Tracks',
		backupSuffix: '(Duplicates Backup)',
		backupKey: STORAGE_KEY_BACKUP_DUPLICATES_ON_REMOVE,
		cleanSuffix: '(Deduplicated)',
		cleanDescription: (name: string) =>
			`Deduplicated copy of ${name}. Created by BoxsMix.`,
	},
}

export function auditTrackLabel(mode: AuditMode, count: number) {
	const plural = auditLabels[mode].itemTypeName.toLowerCase()
	return count === 1 ? plural.slice(0, -1) : plural
}

async function saveAuditPlaylistTracks(
	playlist: AuditPlaylist,
	uris: Array<string>,
	playlists: AuditActionDependencies['playlists']
) {
	await playlists.addTracksToPlaylist(playlist.id, uris)
	const savedUris = await playlists.getPlaylistTrackUris(playlist.uri)
	if (
		savedUris.length !== uris.length ||
		uris.some((uri, index) => uri !== savedUris[index])
	) {
		throw new Error(
			'The playlist does not contain the requested track sequence.'
		)
	}
	await playlists.addPlaylistToLibrary(playlist.uri)
}

export async function createAuditBackup(
	uris: Array<string>,
	sourceName: string,
	mode: AuditMode,
	playlists: AuditActionDependencies['playlists']
) {
	const { backupSuffix, itemTypeName } = auditLabels[mode]
	const backupName = `${sourceName} ${backupSuffix}`
	const playlist = await playlists.createPlaylist(
		backupName,
		`Archived ${itemTypeName.toLowerCase()} from ${sourceName}. Created by BoxsMix.`
	)
	await saveAuditPlaylistTracks(playlist, uris, playlists)
	return backupName
}

export async function executeAuditCleanCopy(
	tracks: Array<AuditTrack>,
	{ sourceName }: AuditSource,
	mode: AuditMode,
	closeForAction: () => boolean,
	{ ui, playlists }: AuditActionDependencies
) {
	if (tracks.length === 0) {
		ui.showNotification(
			'No available tracks to create a clean playlist.',
			'warning'
		)
		return false
	}
	if (!closeForAction()) return false

	const { cleanSuffix, cleanDescription } = auditLabels[mode]
	const cleanName = `${sourceName} ${cleanSuffix}`
	ui.startProcessing('Creating...')
	try {
		const playlist = await playlists.createPlaylist(
			cleanName,
			cleanDescription(sourceName)
		)
		ui.startProcessing('Saving...')
		await saveAuditPlaylistTracks(
			playlist,
			tracks.map(({ uri }) => uri),
			playlists
		)
		ui.showNotification(
			`Created clean playlist "${cleanName}" with ${tracks.length} tracks.`
		)
		await playlists.navigateToPlaylist(playlist)
	} catch (error) {
		console.error('[BoxsMix] Clean copy creation failed:', error)
		ui.showNotification('Failed to create clean playlist.', true)
	} finally {
		ui.resetButtons()
	}
	return true
}

export async function executeAuditTrackRemoval(
	tracks: Array<AuditTrack>,
	{ kind, sourceName, currentUri, canEditPlaylist }: AuditSource,
	mode: AuditMode,
	closeForAction: () => boolean,
	{ ui, playlists, storage }: AuditActionDependencies
) {
	const isLikedSongs = kind === 'liked-songs'
	if (tracks.length === 0 || (!canEditPlaylist && !isLikedSongs)) return false
	const { itemTypeName, backupKey } = auditLabels[mode]
	const action = isLikedSongs ? 'Unlike' : 'Remove'
	const pastAction = isLikedSongs ? 'Unliked' : 'Removed'
	const target = isLikedSongs ? 'Liked Songs' : `"${sourceName}"`
	const playlistRows = isLikedSongs
		? []
		: tracks.flatMap(({ uri, uid }) => (uid ? [{ uri, uid }] : []))
	const uris = isLikedSongs
		? [
				...new Set(
					tracks
						.map(({ uri }) => uri)
						.filter((uri) => uri.startsWith('spotify:track:'))
				),
			]
		: playlistRows.map(({ uri }) => uri)
	const skippedCount = tracks.length - uris.length
	const skippedNotice =
		skippedCount > 0
			? ` Skipped ${skippedCount} ${skippedCount === 1 ? 'row' : 'rows'}${isLikedSongs ? ' with an unsupported or repeated URI' : ' without a playlist row ID'}.`
			: ''
	if (uris.length === 0) {
		ui.showNotification(
			`No tracks can be ${pastAction.toLowerCase()}.${skippedNotice}`,
			'warning'
		)
		return false
	}

	let started = false
	try {
		const result = await ui.confirm({
			title: `${action} ${itemTypeName}?`,
			description: `Are you sure you want to ${action.toLowerCase()} ${uris.length} ${auditTrackLabel(mode, uris.length)} from ${isLikedSongs ? 'your ' : ''}${target}?${skippedNotice}`,
			confirmText: action,
			cancelText: 'Cancel',
			checkboxLabel: 'Create a backup playlist of these tracks first',
			checkboxChecked: storage.getItem(backupKey) === 'true',
		})
		if (result.action !== 'confirm' || !closeForAction()) return false
		started = true

		const actionLabel = isLikedSongs ? 'Unliking...' : 'Removing...'
		ui.startProcessing(result.checked ? 'Backing up...' : actionLabel)
		storage.setItem(backupKey, result.checked ? 'true' : 'false')
		let backupName: string | undefined
		if (result.checked) {
			try {
				backupName = await createAuditBackup(uris, sourceName, mode, playlists)
			} catch (error) {
				console.warn('[BoxsMix] Auto-backup failed before removal:', error)
				ui.showNotification(
					'Action canceled because the backup could not be completed.',
					true
				)
				return true
			}
			ui.startProcessing(actionLabel)
		}

		let removedCount: number
		let failedCount: number
		if (isLikedSongs) {
			const outcome = await playlists.unlikeTracksFromLibrary(
				uris,
				ui.setProgress
			)
			removedCount = outcome.unlikedCount
			failedCount = outcome.failedCount
		} else {
			const outcome = await playlists.removeTracksFromPlaylist(
				currentUri,
				playlistRows
			)
			removedCount = outcome.removedCount
			failedCount = outcome.failedCount
			try {
				await playlists.resyncPlaylist(currentUri)
			} catch (error) {
				console.warn(
					'[BoxsMix] Could not refresh the playlist after removal:',
					error
				)
			}
		}

		const backupNotice = backupName ? ` (Backed up to "${backupName}")` : ''
		const failureNotice =
			failedCount > 0
				? ` Could not ${action.toLowerCase()} ${failedCount} ${auditTrackLabel(mode, failedCount)}.`
				: ''
		ui.showNotification(
			`${pastAction} ${removedCount} ${auditTrackLabel(mode, removedCount)} from ${target}${backupNotice}.${failureNotice}${skippedNotice}`,
			failedCount > 0 && removedCount === 0
				? true
				: failedCount > 0 || skippedCount > 0
					? 'warning'
					: undefined
		)
	} catch (error) {
		console.error('[BoxsMix] Removal failed:', error)
		ui.showNotification(
			`Failed to ${action.toLowerCase()} ${auditTrackLabel(mode, uris.length)}.`,
			true
		)
	} finally {
		if (started) ui.resetButtons()
	}
	return started
}
