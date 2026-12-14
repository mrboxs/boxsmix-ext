import type { BoxsmixHost } from '../spotify/host.ts'
import type { createLibraryReads } from '../spotify/library-reads.ts'
import type { MetadataGraphQL } from '../spotify/metadata/types.ts'
import type { PlaylistContentsAPI } from '../spotify/playlist-contents.ts'
import type { PlayerAPI } from '../spotify/spicetify.ts'
import type { Spicetify } from '../types/spicetify.d.ts'
import type { PlaylistMetadata } from './dynamic-playlists/types.ts'
import type { ExtraColumnsDependencies } from './extra-columns/dependencies.ts'
import type { BlacklistTrack } from './genre-blacklist/dependencies.ts'
import type { createContextMenuToggle } from './menu/context-menu.ts'
import type { QueueReader } from './playback/prefetch.ts'
import type { createPlaylistCoverWriter } from './playlist-actions/covers.ts'
import type { createPlaylistServices } from './playlist-actions/services.ts'
import type { readPlaylistSources } from './playlist-picker/library.ts'
import type { SourceContents, TrackSourceRows } from './track-sources/rows.ts'
import type { createTrackPreview } from './ui/track-preview.ts'

type ContextMenuHost = ReturnType<Parameters<typeof createContextMenuToggle>[0]>
type ReadsPlatform = Parameters<typeof createLibraryReads>[0]['Platform']
type SourcePickerReads = Parameters<typeof readPlaylistSources>[0]
type WriterPlatform = Parameters<
	typeof createPlaylistServices
>[0]['Spicetify']['Platform']
type CoverApi = ReturnType<Parameters<typeof createPlaylistCoverWriter>[0]>
type PreviewPlayer = Parameters<typeof createTrackPreview>[0]['Player']
type PlayingItem = NonNullable<NonNullable<PreviewPlayer['data']>['item']> &
	BlacklistTrack
type RootlistItem = {
	uri: string
	type: string
	name?: string
	images?: Array<{ url: string } | null>
	imageUrl?: string | null
	items?: Array<RootlistItem>
}
type NativePlaylistMetadata = PlaylistMetadata & {
	name: string
	owner?: NonNullable<PlaylistMetadata['owner']> & { display_name?: string }
}

export type LibrarySpotify = Pick<
	BoxsmixHost,
	'URI' | 'PopupModal' | 'showNotification' | 'ReactDOM'
> &
	ContextMenuHost & {
		LocalStorage?: BoxsmixHost['LocalStorage']
		GraphQL: MetadataGraphQL
		Locale: { getLocale(): string }
		Player: Omit<PreviewPlayer, 'data'> &
			Pick<typeof Spicetify.Player, 'play' | 'pause' | 'next'> & {
				data?: { item?: PlayingItem | null; is_paused?: boolean } | null
			}
		Platform: {
			History?: {
				location?: { pathname: string }
				push(path: string): void
				listen(listener: () => void): unknown
			}
			PlayerAPI?: PlayerAPI & QueueReader
			PlaylistAPI: Omit<PlaylistContentsAPI, 'getMetadata'> &
				Pick<CoverApi, 'uploadImage' | 'resync'> & {
					getMetadata(uri: string): Promise<NativePlaylistMetadata | null>
					add(
						uri: string,
						tracks: Array<string>,
						position: { before: 0 }
					): Promise<void>
					setAttributes(
						uri: string,
						attrs: { name?: string; description?: string; picture?: string }
					): Promise<void>
				}
			RootlistAPI: {
				getContents(): Promise<
					{ items: Array<RootlistItem> } | null | undefined
				>
			}
			LibraryAPI: {
				getContents: SourcePickerReads['getLibraryContents'] &
					NonNullable<NonNullable<ReadsPlatform['LibraryAPI']>['getContents']>
				getTracks(options: {
					limit: number
				}): Promise<SourceContents | TrackSourceRows>
				contains?(
					uri: string
				): Promise<boolean | ReadonlyArray<boolean> | undefined>
				remove?(options: { uris: Array<string> }): Promise<unknown>
			}
			PlayHistoryAPI?: ReadsPlatform['PlayHistoryAPI']
			LocalFilesAPI: {
				getTracks(): Promise<TrackSourceRows | null | undefined>
			}
			LocalStorageAPI?: ExtraColumnsDependencies['nativePlaylistSettings']
			UserAPI: {
				getUser(): Promise<
					{ username: string; displayName: string } | null | undefined
				>
			}
			PlaylistPermissionsAPI: {
				setBasePermission(
					uri: string,
					permission: 'VIEWER' | 'BLOCKED'
				): Promise<void>
			}
		} & Pick<WriterPlatform, 'ProductStateAPI' | 'Transport'>
	}

export function readLibrarySpotify(host: BoxsmixHost) {
	// Keep the native objects so Spotify methods retain their receivers and live API replacements.
	return host as LibrarySpotify
}

export function getLibraryHistory(platform: LibrarySpotify['Platform']) {
	const history = platform.History
	if (!history) throw new Error('Spotify history unavailable.')
	return history
}
