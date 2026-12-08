import { createExtraColumnBatchReads } from './batch-metadata.ts'
import { createPlaylistContents } from '../../spotify/playlist-contents.ts'
import { readTracklistFiber } from '../../spotify/tracklist-host.ts'
import { createColumnSettings } from './columns.ts'
import type { ExtraColumnsDependencies } from './dependencies.ts'
import { syncPlaylistViewSortHeaders } from './header.ts'
import {
	closeColumnManager,
	createColumnManager,
	syncColumnManager,
} from './manager-modal.ts'
import { createExtraColumnMetadataCache } from './metadata-cache.ts'
import { createColumnMetadata } from './metadata.ts'
import { observeColumnTracklist } from './observer.ts'
import { createPlaylistColumnSort } from './playlist-sort.ts'
import { createColumnSelector } from './selector.ts'
import { createExtraColumnsSettings } from './settings.ts'
import type { ColumnContext } from './settings.ts'
import { createExtraColumnSettingsControls } from './settings-controls.ts'
import { createExtraColumnTracklists, isTracklistGrid } from './tracklist.ts'

type ExtraColumnsWindow = Window & { __spViewSortCleanup?: () => void }

export function createExtraColumns(deps: ExtraColumnsDependencies) {
	const hostWindow: ExtraColumnsWindow = window
	hostWindow.__spViewSortCleanup?.()
	const settings = createExtraColumnsSettings(deps.storage)
	const cache = createExtraColumnMetadataCache()
	const playlist = createPlaylistContents(deps.playlistAPI)
	const batchReads = createExtraColumnBatchReads(deps.metadata, cache)
	const refreshTimers = new Set<ReturnType<typeof setTimeout>>()
	let stopObserving: (() => void) | undefined
	let retry: ReturnType<typeof setTimeout> | undefined
	let previousUri: string | null | undefined
	let previousPath: string | undefined
	let previousMain: HTMLElement | null | undefined

	const columns = createColumnSettings({
		...deps,
		settings,
		handleExtraColumnConfigChanged: (id, visible, type) =>
			sort.columnChanged(id, visible, type),
		handleExtraColumnFormatChanged: (type, id) => sort.formatChanged(type, id),
		refreshExtraColumnsForContext: refresh,
		syncOpenExtraColumnsUi: syncUi,
		syncPlaylistViewSortHeaders: syncHeaders,
	})

	const sort = createPlaylistColumnSort({
		...deps,
		getTempoKey: batchReads.getTempoKey,
		cache,
		playlist,
		getColumn: (id) => columns.getExtraColumnById('playlist', id),
		syncHeaders,
		refreshView(uri, emitUpdate) {
			if (deps.getCurrentUri() !== uri) return
			if (!invalidateSpotifyItems()) {
				try {
					emitUpdate()
				} catch {}
			}
			for (const delay of [16, 120]) {
				const timer = setTimeout(() => {
					refreshTimers.delete(timer)
					if (deps.getCurrentUri() === uri) tracklists.updateTracklist()
				}, delay)
				refreshTimers.add(timer)
			}
		},
	})

	const metadata = createColumnMetadata({
		...deps,
		readFastMetadata: batchReads.fetchFast,
		...columns,
		cache,
		playlist,
		getExtraColumnContextForPage: contextForPage,
		updateTracklist: () => tracklists.updateTracklist(),
	})

	const selector = createColumnSelector({
		...deps,
		...columns,
		getConfig: () => settings.settings.config,
		showExtraColumnsManagerModal: (context, fromSettings) =>
			manager(context, fromSettings),
	})

	const tracklists = createExtraColumnTracklists({
		...deps,
		...columns,
		settings: settings.settings,
		saveWidths: settings.saveWidths,
		loadAdditionalColumnData: metadata.loadAdditionalColumnData,
		showColumnSelector: selector.show,
		handleExtraColumnHeaderSortClick: sort.cycle,
		cancelPlaylistViewSort: sort.cancel,
		getPlaylistViewSortJob: (uri) => sort.headerState(uri).loading,
		syncPlaylistViewSortHeaders: syncHeaders,
		syncOpenExtraColumnsUi: syncUi,
	})

	const manager = createColumnManager({
		...deps,
		...columns,
		...tracklists,
		getConfig: () => settings.settings.config,
		getExtraColumnContextForPage: contextForPage,
		handleExtraColumnConfigChanged: sort.columnChanged,
		refreshExtraColumnsForContext: refresh,
		syncOpenExtraColumnsUi: syncUi,
		syncLegacyTypes: settings.syncLegacyTypes,
	})

	const controls = createExtraColumnSettingsControls({
		...columns,
		escapeHtml: deps.escapeHtml,
		getRemoveDateAdded: () => settings.settings.removeDateAdded,
		setRemoveDateAdded: (value) => {
			settings.settings.removeDateAdded = value
		},
		setContextEnabled: columns.setExtraColumnsContextEnabled,
		showManager: (context) => manager(context, true),
		saveAndRefreshPlaylist: () => {
			deps.saveSettings()
			tracklists.updateTracklist()
		},
	})

	function contextForPage(): ColumnContext | null {
		const uri = deps.getCurrentUri()
		if (deps.getPathname()?.startsWith('/search')) return 'playlist'
		if (!uri) return null
		if (
			deps.isPlaylist(uri) ||
			deps.isLikedSongs(uri) ||
			deps.isLocalFiles(uri)
		) {
			return 'playlist'
		}
		if (deps.isAlbum(uri)) return 'album'
		if (deps.isArtist(uri)) return 'artist'
		return null
	}

	function syncUi() {
		controls.sync()
		syncColumnManager()
	}

	function syncHeaders(root?: ParentNode) {
		syncPlaylistViewSortHeaders(sort.headerState(deps.getCurrentUri()), root)
	}

	function update(context: ColumnContext) {
		tracklists.pruneDisconnectedGrids()
		if (context === 'playlist') tracklists.updateTracklist()
		else if (context === 'album') tracklists.updateAlbumTracklist()
		else tracklists.updateArtistTracklist()
	}

	function refresh(context: ColumnContext) {
		update(context)
		if (context === 'playlist') {
			metadata.schedulePlaylistExtraColPrefetch(deps.getCurrentUri())
		}
	}

	function stopPageWork() {
		stopObserving?.()
		stopObserving = undefined
		clearTimeout(retry)
		retry = undefined
		for (const timer of refreshTimers) clearTimeout(timer)
		refreshTimers.clear()
		selector.close()
		tracklists.clear()
	}

	function onPageChange() {
		const uri = deps.getCurrentUri()
		const path = deps.getPathname()
		const main = document.querySelector('main')
		const context = contextForPage()
		metadata.schedulePlaylistExtraColPrefetch(uri)

		if (previousUri !== uri || previousPath !== path || previousMain !== main) {
			stopPageWork()
			sort.cancelOtherPages(uri)
			previousUri = uri
			previousPath = path
			previousMain = main
			if (context && main) {
				stopObserving = observeColumnTracklist(main, () => update(context))
			}
		}
		if (!context) return
		if (main) update(context)
		else {
			retry ??= setTimeout(() => {
				retry = undefined
				onPageChange()
			}, 250)
		}
	}

	function loadSettings() {
		tracklists.cancelWidthSave()
		tracklists.clear()
		const previous = settings.settings.config.playlist.columns
		settings.load()
		const { enabled, columns: current } = settings.settings.config.playlist
		for (const old of previous) {
			if (!current.some(({ id }) => id === old.id)) {
				sort.columnChanged(old.id, false, old.type)
			}
		}
		for (const column of current) {
			sort.columnChanged(column.id, enabled && column.enabled, column.type)
		}
	}

	function dispose() {
		stopPageWork()
		tracklists.flushWidths()
		metadata.cancelPlaylistExtraColPrefetch()
		sort.dispose()
		closeColumnManager()
		if (hostWindow.__spViewSortCleanup === dispose) {
			delete hostWindow.__spViewSortCleanup
		}
	}

	return {
		metadataCache: cache,
		playlist,
		loadSettings,
		saveSettings: settings.save,
		settingsRows: controls.render,
		bindSettings: controls.bind,
		onPageChange,
		closeSelector: selector.close,
		clearPlaylistViewSort: sort.clear,
		isSyntheticPlaylistUpdate: sort.isSyntheticUpdate,
		install() {
			sort.install()
			hostWindow.__spViewSortCleanup = dispose
		},
		dispose,
	}
}

function invalidateSpotifyItems() {
	const tracklist = Array.from(
		document.querySelectorAll<HTMLElement>(
			'.main-trackList-indexable, main [role="grid"]:not([aria-colcount="1"])'
		)
	).find(
		(grid) =>
			isTracklistGrid(grid) &&
			!grid.closest('[data-testid="recommended-track"]')
	)
	const probe =
		tracklist?.querySelector(
			'.main-trackList-trackListRow, [role="row"]:not([aria-rowindex="1"])'
		) ?? tracklist
	if (!probe) return false
	try {
		let fiber = readTracklistFiber(probe)
		for (let depth = 0; fiber && depth < 45; depth++, fiber = fiber.return) {
			const cache = fiber.memoizedProps?.itemsCache
			if (typeof cache?.invalidateCache === 'function') {
				cache.invalidateCache()
				return true
			}
		}
	} catch {}
	return false
}
