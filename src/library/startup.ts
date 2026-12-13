import type { createArtistDiscography } from './artist-discography/controller.ts'
import type { createBoxsmixCache } from './cache.ts'
import type { createDedicatedPlaylists } from './dedicated-playlists/controller.ts'
import type { createDynamicPlaylists } from './dynamic-playlists/controller.ts'
import { startBoxsmixScheduler } from './effects.ts'
import type { createExtraColumns } from './extra-columns/controller.ts'
import type { createGenreTags } from './genre-tags/controller.ts'
import type { createLikeButtonFeature } from './like-button/controller.ts'
import type { createLibraryMenu } from './menu/controller.ts'
import type { BoxsmixStoreValues } from './models.ts'
import type { createNowPlayingData } from './now-playing-data/controller.ts'
import { observeLibraryPage } from './page-observer.ts'
import type { createLibraryPlaybackEvents } from './playback/events.ts'
import { SCHEDULER_INTERVAL_MINUTES } from './playlist-schedule.ts'
import type { createSettingsBackupFeature } from './settings-backup/controller.ts'
import type { createNotificationHistory } from './settings-backup/notification-history.ts'

type LibraryStartupDependencies = {
	idb: Pick<
		ReturnType<typeof createBoxsmixCache<BoxsmixStoreValues>>,
		'init' | 'del'
	>
	settings: Pick<
		ReturnType<typeof createSettingsBackupFeature>,
		'hydrateSettings' | 'loadSettings'
	>
	dynamicPlaylists: Pick<
		ReturnType<typeof createDynamicPlaylists>,
		'migrateJobHistory' | 'checkAndRunJobs'
	>
	dedicatedPlaylists: Pick<
		ReturnType<typeof createDedicatedPlaylists>,
		'checkAndRunJobs'
	>
	notificationHistory: Pick<
		ReturnType<typeof createNotificationHistory>,
		'load'
	>
	loadCachedTasteProfile: () => Promise<unknown>
	loadGenreMapping: () => Promise<unknown>
	likeButton: Pick<ReturnType<typeof createLikeButtonFeature>, 'applySettings'>
	extraColumns: Pick<ReturnType<typeof createExtraColumns>, 'install'>
	menu: Pick<ReturnType<typeof createLibraryMenu>, 'refreshTheme'>
	playback: {
		nowPlayingData: Pick<
			ReturnType<typeof createNowPlayingData>,
			'scheduleUiCheck'
		>
		genreTags: Pick<
			ReturnType<typeof createGenreTags>,
			'reconcileNowPlayingTags' | 'updateGenresContextMenu'
		>
		events: ReturnType<typeof createLibraryPlaybackEvents>
		hasPlayerData: () => boolean
		listenToSongChanges: (listener: () => void) => void
	}
	artistDiscography: Pick<
		ReturnType<typeof createArtistDiscography>,
		'updateContextMenu'
	>
	listenToHistory: (listener: () => void) => void
	onPageChange: () => void
	updateShuffleContextMenu: () => void
}

export async function startLibrary({
	idb,
	settings,
	dynamicPlaylists,
	dedicatedPlaylists,
	notificationHistory,
	loadCachedTasteProfile,
	loadGenreMapping,
	likeButton,
	extraColumns,
	menu,
	playback: {
		nowPlayingData,
		genreTags,
		events,
		hasPlayerData,
		listenToSongChanges,
	},
	artistDiscography,
	listenToHistory,
	onPageChange,
	updateShuffleContextMenu,
}: LibraryStartupDependencies) {
	observeLibraryPage(document.body, {
		onPageChange,
		onNowPlayingChange: () =>
			nowPlayingData.scheduleUiCheck(genreTags.reconcileNowPlayingTags),
	})
	listenToHistory(onPageChange)
	const startupInterval = setInterval(() => {
		if (hasPlayerData()) {
			clearInterval(startupInterval)
			menu.refreshTheme()
		}
	}, 100)

	await idb.init()
	// The bundled catalog replaces the old CDN snapshot on every build.
	await idb.del('staticData', 'genre_playlist_map')
	await settings.hydrateSettings()
	await dynamicPlaylists.migrateJobHistory()
	await loadCachedTasteProfile()
	await notificationHistory.load()
	settings.loadSettings()
	void loadGenreMapping().catch(() => undefined)
	likeButton.applySettings()

	startBoxsmixScheduler(
		dedicatedPlaylists.checkAndRunJobs,
		dynamicPlaylists.checkAndRunJobs,
		SCHEDULER_INTERVAL_MINUTES * 60 * 1000
	)
	extraColumns.install()
	listenToSongChanges(() => void events.onSongChange())
	events.initialize()
	genreTags.updateGenresContextMenu()
	artistDiscography.updateContextMenu()
	updateShuffleContextMenu()
	// oxlint-disable-next-line eslint/no-console -- Keep the extension startup message.
	console.log('BoxsMix loaded')
	onPageChange()
}
