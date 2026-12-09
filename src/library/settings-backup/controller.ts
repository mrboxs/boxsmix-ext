import { createSettingsBackup } from './backup.ts'
import { showBackupRestoreModal } from './backup-modal.ts'
import { getValidRuntimeSettingsKeysSet } from './backup-schema.ts'
import type { SettingsBackupDependencies } from './dependencies.ts'
import { SETTINGS_OVERLAY_ID, openSettingsModal } from './settings-modal.ts'
import { createUpdateHistory } from './update-history.ts'

export function createSettingsBackupFeature(deps: SettingsBackupDependencies) {
	const {
		storage,
		preferences,
		artistDiscography,
		chatController,
		dedicatedPlaylists,
		dynamicPlaylists,
		extraColumns,
		genreBlacklist,
		genreTags,
		likeButton,
		nowPlayingData,
		ui,
	} = deps
	const updateHistory = createUpdateHistory(storage, ui.escapeHtml)

	async function hydrateSettings() {
		try {
			await storage.hydrate(
				getValidRuntimeSettingsKeysSet(preferences.sortOrder)
			)
		} catch (error) {
			console.warn('[BoxsMix] Could not hydrate library settings:', error)
		}
	}

	function loadSettings() {
		preferences.load(storage)
		updateHistory.load()
		dedicatedPlaylists.loadSettings()
		chatController.loadVisibility()
		likeButton.loadSettings()
		artistDiscography.loadSettings()
		genreTags.loadSettings()
		genreBlacklist.loadSettings()
		nowPlayingData.loadSettings()
		extraColumns.loadSettings()
	}

	function updateContextMenus(logErrors: boolean) {
		for (const update of [
			genreTags.updateGenresContextMenu,
			artistDiscography.updateContextMenu,
			ui.updateShuffleContextMenu,
		]) {
			try {
				update()
			} catch (error) {
				if (logErrors) {
					console.error('BoxsMix: Context Menu Update Error', error)
				}
			}
		}
	}

	function saveSettings() {
		extraColumns.saveSettings()
		preferences.save(storage)
		dedicatedPlaylists.saveSettings()
		chatController.saveVisibility()
		likeButton.saveSettings()
		nowPlayingData.saveSettings()
		artistDiscography.saveSettings()
		genreTags.saveSettings()
		genreBlacklist.saveSettings()
		updateContextMenus(true)
	}

	const backup = createSettingsBackup({
		storage,
		sortOrder: preferences.sortOrder,
		dedicatedPlaylists,
		dynamicPlaylists,
		async onRestore(importedKeyCount) {
			loadSettings()
			ui.resetSubmenus()
			likeButton.applySettings()
			updateContextMenus(false)
			void nowPlayingData.display(true)
			for (const refresh of [
				genreTags.displayGenreTags,
				genreTags.updateArtistPageGenres,
				ui.onPageChange,
			]) {
				try {
					void refresh()
				} catch {
					/* Continue refreshing the remaining surfaces. */
				}
			}

			const confirmed = await ui.confirm({
				title: 'Settings Restored',
				description: `Successfully imported ${importedKeyCount} settings. Reload Spotify now to ensure all interface and background changes take full effect?`,
				confirmText: 'Reload',
				cancelText: 'Later',
			})
			if (confirmed === 'confirm') ui.reload()
			else if (document.getElementById(SETTINGS_OVERLAY_ID)) showSettingsModal()
		},
	})
	window.BoxsmixSyncUtils = backup

	function showSettingsModal() {
		openSettingsModal(
			{ ...deps, preferences: preferences.values },
			{
				saveSettings,
				updateHistory,
				showBackup: () =>
					showBackupRestoreModal({
						getBackup: () => window.BoxsmixSyncUtils ?? backup,
						exportJsonFile: ui.exportJsonFile,
						notify: ui.notify,
					}),
			}
		)
	}

	return { hydrateSettings, loadSettings, saveSettings, showSettingsModal }
}
