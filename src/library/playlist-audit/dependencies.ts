import type { BoxsmixHost } from '../../spotify/host.ts'
import type { ProgressCallback } from '../batch.ts'
import type { ConfirmationOptions, ModalChoice, SortTrack } from '../models.ts'
import type {
	TrackDisplayOptions,
	TrackIsrcMetadata,
} from '../track-details.ts'
import type {
	AuditExportRow,
	AuditLikeTrack,
	AuditTrack,
	DuplicateTrack,
} from './types.ts'

type User = { username?: string; id?: string }
type PlaylistMetadata = {
	owner?: User & { uri?: string }
	canEdit?: boolean
	canModify?: boolean
}
export type AuditPlaylist = { id: string; uri: string }
type SourceTrackLoader = () => Promise<Array<AuditTrack>>
type SetProgress = (label: string) => void
type TrackEnricher = (
	tracks: Array<DuplicateTrack>,
	progress: ProgressCallback
) => Promise<Array<DuplicateTrack>>

export type AuditDuplicateDependencies = {
	enrichTracksWithPlayCounts: TrackEnricher
	refreshTrackAlbumInfo: TrackEnricher
	fetchPopularity: (
		tracks: Array<DuplicateTrack>,
		progress: ProgressCallback,
		skipNetworkForIds: Set<string>
	) => Promise<Array<DuplicateTrack>>
	deduplicate: (
		tracks: Array<DuplicateTrack>,
		isArtistPage: boolean,
		progress: ProgressCallback
	) => Promise<{
		unique: Array<DuplicateTrack>
		removed: Array<DuplicateTrack>
	}>
	getCachedTrackMetadata: (
		ids: Array<string>
	) => Promise<ReadonlyMap<string, TrackIsrcMetadata | undefined>>
	getCleanTitle: (title: string) => string
	compareKeepers: (a: DuplicateTrack, b: DuplicateTrack) => number
}

type AuditPlaylists = {
	createPlaylist: (name: string, description: string) => Promise<AuditPlaylist>
	addTracksToPlaylist: (id: string, uris: Array<string>) => Promise<unknown>
	getPlaylistTrackUris: (uri: string) => Promise<ReadonlyArray<string>>
	addPlaylistToLibrary: (uri: string) => Promise<unknown>
	navigateToPlaylist: (playlist: AuditPlaylist) => Promise<void>
	removeTracksFromPlaylist: (
		uri: string,
		items: Array<{ uri: string; uid: string }>
	) => Promise<{ removedCount: number; failedCount: number }>
	resyncPlaylist: (uri: string) => Promise<unknown>
	unlikeTracksFromLibrary: (
		uris: Array<string>,
		progress: SetProgress
	) => Promise<{ unlikedCount: number; failedCount: number }>
}

export type AuditActionDependencies = {
	playlists: AuditPlaylists
	storage: Pick<Storage, 'getItem' | 'setItem'>
	ui: {
		showNotification: (message: string, type?: true | 'warning') => void
		confirm: (
			options: ConfirmationOptions & { checkboxLabel: string }
		) => Promise<ModalChoice>
		startProcessing: (label?: string) => void
		resetButtons: () => void
		setProgress: SetProgress
	}
}

export type AuditModalDependencies = AuditActionDependencies & {
	trackDisplay: TrackDisplayOptions
	ui: AuditActionDependencies['ui'] & {
		escapeHtml: (value: string) => string
		exportJsonFile: (
			data: Array<AuditExportRow>,
			fileName: string
		) => Promise<unknown>
		createTrackRowMenu: (
			root: ShadowRoot,
			modal: HTMLElement,
			getBottomOffset?: () => number
		) => {
			close: () => void
			open: (button: HTMLElement) => void
			isOpen: () => boolean
		}
		createTrackImageObserver: (
			container: HTMLElement,
			minSize: number
		) => IntersectionObserver
	}
}

export type DuplicateModalDependencies = AuditModalDependencies & {
	duplicates: Pick<AuditDuplicateDependencies, 'getCleanTitle'>
	uri: Pick<BoxsmixHost['URI'], 'isLocal'>
	isTrackItemPlayable: (track: AuditTrack) => boolean
	likes: {
		isDirectlyLiked: (track: AuditTrack) => boolean
		isIsrcLiked: (isrc: string) => boolean
		setTrackLiked: (track: AuditLikeTrack, liked: boolean) => Promise<void>
	}
	playback: {
		getCurrentTrackUri: () => string | null
		isPlaying: () => boolean
		play: () => void
		pause: () => void
		subscribe: (listener: () => void) => () => void
		createMiniPlayer: (options: {
			root: ShadowRoot
			rightSlotContent: HTMLElement
			onTrackChange: (uri: string) => void
			signal: AbortSignal
		}) => {
			element: HTMLElement
			playTrack: (
				uri: string,
				track: SortTrack & { images: Array<{ url: string }> }
			) => void
			destroy: () => void
		}
	}
}

export type PlaylistAuditDependencies = DuplicateModalDependencies & {
	duplicates: AuditDuplicateDependencies
	uri: Pick<
		BoxsmixHost['URI'],
		'isPlaylistV1OrV2' | 'isArtist' | 'isAlbum' | 'isLocal'
	>
	source: {
		getCurrentUri: () => string | null
		isLikedSongsPage: (uri: string) => boolean
		isLocalFilesPage: (uri: string) => boolean
		getPlaylistTracks: (id: string) => Promise<Array<AuditTrack>>
		getArtistTracks: (
			uri: string,
			progress: SetProgress
		) => Promise<Array<AuditTrack>>
		getAlbumTracks: (id: string) => Promise<Array<AuditTrack>>
		getLikedSongs: SourceTrackLoader
		getLocalFiles: SourceTrackLoader
		getUser: () => Promise<User | undefined>
		getPlaylistMetadata: (uri: string) => Promise<PlaylistMetadata | undefined>
		getSourceName: (uri: string) => Promise<string>
	}
}
