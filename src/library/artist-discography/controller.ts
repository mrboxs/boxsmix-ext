import { getArtistCatalogTracks } from './catalog.ts'
import type { ArtistCatalogMetadata } from './catalog.ts'
import { showArtistDuplicateModal } from './duplicate-modal.ts'
import type { DuplicateModalUi } from './duplicate-modal.ts'
import { createDiscographyQueue } from './queue.ts'
import type { DiscographyQueueUi, RunDiscographySort } from './queue.ts'
import { createDiscographySettings } from './settings.ts'
import type { DiscographyStorage } from './settings.ts'
import {
	bindDiscographySettings,
	renderDiscographyMenuSetting,
	renderDiscographyNotificationSetting,
	renderDiscographySettings,
} from './settings-ui.ts'
import type { ShowDiscographySortOptions } from './settings-ui.ts'
import { createDiscographyTargets } from './targets.ts'
import type { DiscographyPlaylistLookup } from './targets.ts'
import { keepsArtistVersions, prepareArtistTracks } from './tracks.ts'
import type {
	ArtistTrack,
	DiscographyProgress,
	DiscographyTrackMetadata,
	TrackVersionDetails,
} from './tracks.ts'

type ContextMenuItem = { deregister: () => void }

type DiscographyDependencies = {
	storage: DiscographyStorage
	metadata: ArtistCatalogMetadata &
		DiscographyTrackMetadata & {
			getArtistName: (uri: string) => Promise<string>
			getArtistImageUrl: (id: string) => Promise<string | null>
		}
	playlists: DiscographyPlaylistLookup & {
		toBase64: (imageUrl: string) => Promise<string>
		setPlaylistImage: (id: string, image: string) => void | Promise<void>
	}
	getEnergyWaveShuffle: () => boolean
	runSort: RunDiscographySort
	ui: DiscographyQueueUi &
		DuplicateModalUi & {
			startCatalogLoading: () => void
			clearSortMenus: () => void
			saveSettings: () => void
			showSortOptions: ShowDiscographySortOptions
			toggleContextMenuItem: (
				enabled: boolean,
				item: ContextMenuItem | null,
				title: string,
				onSelect: (uris: ReadonlyArray<string>) => void,
				shouldShow: (uris?: ReadonlyArray<string>) => boolean,
				icon: string
			) => ContextMenuItem | null
		}
}

type SourceOptions = { isHeadless?: boolean; progress?: DiscographyProgress }
type PlaylistLabel = {
	artistName: string
	sortType: string
	sortName: string
	action: string
}

export function createArtistDiscography(deps: DiscographyDependencies) {
	const { storage, metadata, playlists, ui } = deps
	const { preferences, load, save } = createDiscographySettings(storage)
	const targets = createDiscographyTargets(storage, playlists)
	const enqueue = createDiscographyQueue(
		ui,
		metadata.getArtistName,
		deps.runSort
	)
	let menuItem: ContextMenuItem | null = null

	function updateContextMenu() {
		menuItem = ui.toggleContextMenuItem(
			preferences.contextMenu,
			menuItem,
			'Create Discography',
			(uris) => {
				ui.clearSortMenus()
				enqueue(uris[0], preferences.sortType, preferences.sortDirection)
			},
			(uris) =>
				uris?.length === 1 &&
				typeof uris[0] === 'string' &&
				uris[0].startsWith('spotify:artist:'),
			'album'
		)
	}

	return {
		loadSettings: load,
		saveSettings: save,
		updateContextMenu,
		menuSetting: () => renderDiscographyMenuSetting(preferences),
		discographySettings: () => renderDiscographySettings(preferences),
		notificationSetting: () =>
			renderDiscographyNotificationSetting(preferences),
		bindSettings: (root: ParentNode) =>
			bindDiscographySettings(
				root,
				preferences,
				ui.saveSettings,
				ui.showSortOptions
			),
		getTracks(
			artistUri: string,
			{ isHeadless = false, progress }: SourceOptions = {}
		) {
			if (!isHeadless) ui.startCatalogLoading()
			return getArtistCatalogTracks(
				artistUri,
				metadata,
				progress ?? (isHeadless ? undefined : ui.setProgress)
			)
		},
		prepareTracks(
			tracks: Array<ArtistTrack>,
			{
				isHeadless = false,
				progress,
				sortType = null,
			}: SourceOptions & { sortType?: string | null } = {}
		) {
			return prepareArtistTracks(
				tracks,
				metadata,
				progress ?? (isHeadless ? undefined : ui.setProgress),
				sortType,
				() => preferences.deduplicationMode,
				deps.getEnergyWaveShuffle
			)
		},
		keepsTrackVersions: (
			candidate: TrackVersionDetails,
			existing: TrackVersionDetails
		) =>
			keepsArtistVersions(candidate, existing, preferences.deduplicationMode),
		async chooseTarget(artistUri: string, progress: DiscographyProgress) {
			if (!preferences.warnAboutDuplicates) return null
			progress('Checking...')
			const artistName = await metadata.getArtistName(artistUri)
			const { mapped, possible } = await targets.findRelatedPlaylists(
				artistUri,
				artistName
			)
			if (mapped.length === 0 && possible.length === 0) return null
			return showArtistDuplicateModal(mapped, possible, artistName, ui, () => {
				preferences.warnAboutDuplicates = false
				ui.saveSettings()
			})
		},
		recordPlaylist: (artistUri: string, playlistUri: string) =>
			targets.recordPlaylist(artistUri, playlistUri),
		async copyCover(
			artistUri: string,
			playlistId: string,
			warnOnFailure: boolean
		) {
			try {
				const image = await metadata.getArtistImageUrl(artistUri.split(':')[2])
				if (image) {
					await playlists.setPlaylistImage(
						playlistId,
						await playlists.toBase64(image)
					)
				}
			} catch (error) {
				console.error('Error setting playlist image:', error)
				if (warnOnFailure) {
					ui.showNotification(
						'Failed to copy artist image to playlist cover.',
						'warning'
					)
				}
			}
		},
		playlistDescription({
			artistName,
			sortType,
			sortName,
			action,
		}: PlaylistLabel) {
			return sortType === 'shuffle'
				? `Discography of ${artistName} - created and shuffled ${deps.getEnergyWaveShuffle() ? 'with Vibe & Flow' : 'randomly'} using BoxsMix`
				: `Discography of ${artistName} - created and ${action} by ${sortName} using BoxsMix`
		},
		notifyComplete({ artistName, sortType, sortName, action }: PlaylistLabel) {
			const message =
				sortType === 'shuffle'
					? `Discography of ${artistName} shuffled${deps.getEnergyWaveShuffle() ? ' with Vibe & Flow' : ''}!`
					: `Discography of ${artistName} ${action} by ${sortName}!`
			if (preferences.autoHideNotification) ui.showNotification(message)
			else ui.showNotification(message, false, 0)
		},
	}
}
