import type { ClientData } from '../../spotify/host.ts'
import type { BoxsmixBackup } from '../models.ts'

type SaveFileType = {
	description: string
	accept: Record<string, Array<string>>
}

declare global {
	interface HTMLElement {
		_cleanup?: () => void
		_closeImmediate?: () => void
		_closeModal?: () => void
		_bindEvents?: () => void
		_resetHoverState?: () => void
		_syncFromState?: () => void
		_syncFromExternal?: () => void
		_syncExtraColumnsSummary?: () => void
		_refreshPlaylistGenres?: () => void
		_refreshWindowDisplay?: () => void
		_updateTag?(name: string, disabled?: boolean): void
		_renderContentHtml?(genres: ClientData, animate: boolean): string
		_updateSkipStatus?(
			genres: ClientData,
			trackUri?: string,
			trackId?: string
		): void
		_handleGenreClickForBlocking?(genre: string): void
		_playlistGenreScrollHandler?: EventListener
		_playlistGenreResizeHandler?: EventListener
		_playlistEventsBound?: boolean
		_spLayoutKey?: string
		_spLayout?: ClientData
		_genreMap?: ClientData
		_trackObj?: ClientData
		_currentPlaylistGenreData?: ClientData
		_trackUri?: string
		_trackName?: string
		_artistName?: string
		_coverUrl?: string
		_anchor?: HTMLElement
		_anchorCol?: HTMLElement
		_activeSubMenuParent?: HTMLElement
		_submenu?: HTMLElement
		_dropdown?: HTMLElement
		_sourceActions?: HTMLElement
		_tooltip?: HTMLElement
		_tip?: HTMLElement
		_triggerBtn?: HTMLElement
		cleanup?: () => void
		updateGradient?(min: number | null, max: number | null): void
		valToPos?(value: number): number
	}

	interface Window {
		__spViewSortOriginals?: {
			getContents: ClientData
			getPlaylist: ClientData
			move: ClientData
			playerPlay: ClientData
		}
		__spViewSortCleanup?: () => void
		columnSelectorAbortController?: AbortController
		mainMenuAbortController?: AbortController
		BoxsmixSyncUtils?: {
			exportAllSettings(
				options: Record<string, boolean>
			): Promise<BoxsmixBackup>
			importAllSettings(
				payload: BoxsmixBackup,
				options: Record<string, boolean>
			): Promise<void>
		}
		rspackChunk?: ClientData
		rspackChunkclient_web?: ClientData
		webpackChunkclient_web?: ClientData
		protobuf?: ClientData
		showSaveFilePicker?(options: {
			suggestedName: string
			types?: Array<SaveFileType>
		}): Promise<FileSystemFileHandle>
	}
}
