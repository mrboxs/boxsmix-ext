import type { BoxsmixHost } from '../../spotify/host.ts'
import type { ProgressCallback } from '../batch.ts'
import type { ConfirmationOptions } from '../models.ts'
import type { FilterActionDependencies } from './actions.ts'
import type { ColumnFormats } from './columns.ts'
import type { FilterStorage } from './settings.ts'
import type { FilterAudioFeatures, FilterTrack } from './tracks.ts'

type CoverArt = { width: number; height: number; url: string }
type KeywordUpdate = () => void | Promise<void>

export type CustomFilterDependencies = FilterActionDependencies & {
	uri: Pick<BoxsmixHost['URI'], 'isLocal' | 'isPlaylistV1OrV2'>
	storage: FilterStorage
	readSpotifyStorage: (key: string) => string | null | undefined
	columnFormats: ColumnFormats
	saveSettings: () => void
	metadata: {
		getLikedSongs: () => Promise<Array<FilterTrack>>
		getLikedIsrcsSet: (tracks: Array<FilterTrack>) => Promise<Set<string>>
		getAllFollowedArtists: () => Promise<Array<{ id: string }>>
		getCachedSpotifyImage: (uri: string) => string | null
		cacheSpotifyImage: (uri: string, url: string) => void
		fetchCoverArt: (
			uri: string
		) => Promise<{ status?: number; sources?: Array<CoverArt> }>
		fetchPopularity: (tracks: Array<FilterTrack>) => Promise<Array<FilterTrack>>
		getBatchTrackStats: (
			ids: Array<string>,
			onProgress: ProgressCallback
		) => Promise<Partial<Record<string, FilterAudioFeatures>>>
		processTrueReleaseDatesConcurrently: (
			tracks: Array<FilterTrack>,
			onProgress: ProgressCallback
		) => Promise<Array<FilterTrack>>
		// Return the original input objects so repeated playlist rows can be marked individually.
		deduplicate: (
			tracks: Array<FilterTrack>,
			onePerArtist: boolean
		) => Promise<{ unique: Array<FilterTrack> }>
		getPlayCountSortValue: (track: FilterTrack) => number | null
		getCamelotKey: (
			features: FilterAudioFeatures | null | undefined
		) => string | null
		versionPatterns: {
			live: RegExp
			remix: RegExp
			acoustic: RegExp
			instrumental: RegExp
		}
	}
	playback: {
		getCurrentTrackUri: () => string | null
		createMiniPlayerController: (options: {
			root: ShadowRoot
			rightSlotContent: HTMLElement | null
			onTrackChange: (uri: string) => void
			signal: AbortSignal
		}) => {
			element: HTMLElement
			playTrack: (uri: string, track: FilterTrack) => void
			destroy: () => void
		}
		randomizedEnergyWaveSort: (
			tracks: Array<FilterTrack>
		) => Promise<Array<FilterTrack>>
		shuffleArray: (tracks: Array<FilterTrack>) => Array<FilterTrack>
	}
	ui: {
		confirmModify: (
			options: ConfirmationOptions & { checkboxLabel?: undefined }
		) => Promise<string>
		createKeywordTag: (
			keyword: string,
			container: HTMLElement,
			keywords: Set<string>,
			onUpdate: KeywordUpdate
		) => void
		setupKeywordInput: (
			container: HTMLElement,
			keywords: Set<string>,
			onUpdate: KeywordUpdate,
			signal: AbortSignal,
			type: 'general' | 'artist',
			autocompleteOptions?: Array<string>
		) => void
		setupDatePicker: (
			root: ParentNode,
			inputId: string,
			pickerId: string,
			buttonId: string
		) => void
		getSortArrowSvg: (ascending: boolean) => SVGElement
		setButtonProcessing: (processing: boolean) => void
		resetButtons: () => void
		closeMenus: () => void
	}
	format: {
		escapeHtml: (text: string | null | undefined) => string
		escapeRegExp: (text: string) => string
		duration: (ms: number | undefined) => string
		key: (
			key: number | null,
			mode: number | null | undefined,
			format: string,
			rawCamelot?: string | null
		) => string
		dateAdded: (timestamp: string | null | undefined) => string
		parseDateFilterString: (
			value: string,
			isMax?: boolean,
			isLocal?: boolean
		) => number
		compareNullableNumeric: (
			a: number | null,
			b: number | null,
			ascending: boolean
		) => number
	}
}
