import type { AuditActionDependencies } from './dependencies.ts'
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

export async function createAuditBackup(
	tracks: Array<AuditTrack>,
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
	await playlists.addTracksToPlaylist(
		playlist.id,
		tracks.map(({ uri }) => uri)
	)
	await playlists.addPlaylistToLibrary(playlist.uri)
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
		await playlists.addTracksToPlaylist(
			playlist.id,
			tracks.map(({ uri }) => uri)
		)
		await playlists.addPlaylistToLibrary(playlist.uri)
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
	const { itemTypeName, backupSuffix, backupKey } = auditLabels[mode]
	const itemType = itemTypeName.toLowerCase()
	const action = isLikedSongs ? 'Unlike' : 'Remove'
	const target = isLikedSongs ? 'Liked Songs' : `"${sourceName}"`
	let started = false
	try {
		const result = await ui.confirm({
			title: `${action} ${itemTypeName}?`,
			description: `Are you sure you want to ${action.toLowerCase()} ${tracks.length} ${itemType} from ${isLikedSongs ? 'your ' : ''}${target}?`,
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
		if (result.checked) {
			try {
				await createAuditBackup(tracks, sourceName, mode, playlists)
			} catch (error) {
				console.warn('[BoxsMix] Auto-backup failed before removal:', error)
			}
			ui.startProcessing(actionLabel)
		}

		if (isLikedSongs) {
			const toUnlike = tracks
				.map(({ uri }) => uri)
				.filter((uri) => uri.startsWith('spotify:track:'))
			if (toUnlike.length > 0) {
				await playlists.unlikeTracksFromLibrary(toUnlike, ui.setProgress)
			}
		} else {
			const toRemove = tracks.flatMap(({ uri, uid }) =>
				uid ? [{ uri, uid }] : []
			)
			if (toRemove.length > 0) {
				await playlists.removeTracksFromPlaylist(currentUri, toRemove)
				await playlists.resyncPlaylist(currentUri)
			}
		}

		const backupNotice = result.checked
			? ` (Backed up to "${sourceName} ${backupSuffix}")`
			: ''
		ui.showNotification(
			`${isLikedSongs ? 'Unliked' : 'Removed'} ${tracks.length} ${itemType} from ${target}${backupNotice}.`
		)
	} catch (error) {
		console.error('[BoxsMix] Removal failed:', error)
		ui.showNotification(`Failed to ${action.toLowerCase()} ${itemType}.`, true)
	} finally {
		if (started) ui.resetButtons()
	}
	return started
}
