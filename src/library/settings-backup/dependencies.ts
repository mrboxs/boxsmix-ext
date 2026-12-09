import type { createArtistDiscography } from '../artist-discography/controller.ts'
import type { createChatController } from '../chat/controller.ts'
import type { createDedicatedPlaylists } from '../dedicated-playlists/controller.ts'
import type { createDynamicPlaylists } from '../dynamic-playlists/controller.ts'
import type { createExtraColumns } from '../extra-columns/controller.ts'
import type { createGenreBlacklist } from '../genre-blacklist/controller.ts'
import type { createGenreTags } from '../genre-tags/controller.ts'
import type { createLikeButtonFeature } from '../like-button/controller.ts'
import type { ConfirmationOptions } from '../models.ts'
import type { createNowPlayingData } from '../now-playing-data/controller.ts'
import type { BoxsmixBackup } from './backup.ts'
import type { NotificationHistory } from './notification-history.ts'
import type { createLibraryPreferences } from './preferences.ts'
import type { createSettingsStorage, SettingsStorage } from './storage.ts'

type SettingsInput = {
	title: string
	inputLabel: string
	inputValue: string
	dropdownOptions?: Array<{ value: string; label: string }>
	subtextHtml?: string
	onSave: (value: string, button: HTMLButtonElement, close: () => void) => void
}

export type SettingsModalDependencies = {
	storage: SettingsStorage
	preferences: ReturnType<typeof createLibraryPreferences>['values']
	notificationHistory: NotificationHistory
	artistDiscography: Pick<
		ReturnType<typeof createArtistDiscography>,
		| 'bindSettings'
		| 'menuSetting'
		| 'discographySettings'
		| 'notificationSetting'
	>
	chatController: Pick<
		ReturnType<typeof createChatController>,
		| 'closeWithSettings'
		| 'removeImmediately'
		| 'hasDraft'
		| 'restore'
		| 'reveal'
		| 'toggle'
	>
	extraColumns: Pick<
		ReturnType<typeof createExtraColumns>,
		'bindSettings' | 'settingsRows'
	>
	genreBlacklist: Pick<
		ReturnType<typeof createGenreBlacklist>,
		'bindSettings' | 'settingsRow'
	>
	genreTags: Pick<
		ReturnType<typeof createGenreTags>,
		| 'settings'
		| 'showGenreTagsSettingsModal'
		| 'displayGenreTags'
		| 'updateArtistPageGenres'
	>
	likeButton: Pick<
		ReturnType<typeof createLikeButtonFeature>,
		'bindSettings' | 'settingsRow'
	>
	nowPlayingData: Pick<
		ReturnType<typeof createNowPlayingData>,
		'bindSettings' | 'settingsRow'
	>
	ui: {
		escapeHtml: (text: string, fallback?: string) => string
		preventDragCloseModal(signal: AbortSignal): void
		closeMenu(): void
		showSimpleInputModal(options: SettingsInput): void
	}
}

type LoadAndSave = {
	loadSettings(): void
	saveSettings(): void
}

export type SettingsBackupDependencies = Omit<
	SettingsModalDependencies,
	'storage' | 'preferences'
> & {
	storage: SettingsStorage &
		Pick<ReturnType<typeof createSettingsStorage>, 'hydrate'>
	preferences: ReturnType<typeof createLibraryPreferences>
	artistDiscography: LoadAndSave &
		Pick<ReturnType<typeof createArtistDiscography>, 'updateContextMenu'>
	chatController: Pick<
		ReturnType<typeof createChatController>,
		'loadVisibility' | 'saveVisibility'
	>
	dedicatedPlaylists: LoadAndSave &
		Pick<
			ReturnType<typeof createDedicatedPlaylists>,
			'exportCovers' | 'restoreCovers'
		>
	dynamicPlaylists: Pick<
		ReturnType<typeof createDynamicPlaylists>,
		'exportHistory' | 'restoreHistory'
	>
	extraColumns: LoadAndSave
	genreBlacklist: LoadAndSave
	genreTags: LoadAndSave &
		Pick<ReturnType<typeof createGenreTags>, 'updateGenresContextMenu'>
	likeButton: LoadAndSave &
		Pick<ReturnType<typeof createLikeButtonFeature>, 'applySettings'>
	nowPlayingData: LoadAndSave &
		Pick<ReturnType<typeof createNowPlayingData>, 'display'>
	ui: {
		updateShuffleContextMenu: () => void
		resetSubmenus(): void
		onPageChange: () => void
		confirm(
			options: ConfirmationOptions & { checkboxLabel?: undefined }
		): Promise<string>
		reload(): void
		exportJsonFile: (
			data: BoxsmixBackup,
			fileName: string,
			successNotification: string
		) => Promise<void>
		notify: (text: string, isError: boolean) => void
	}
}
