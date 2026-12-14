import { getCamelotSortValue } from '../../spotify/camelot.ts'
import type { BoxsmixHost } from '../../spotify/host.ts'
import type { MetadataGraphQL } from '../../spotify/metadata/types.ts'
import { isRecord } from '../../spotify/storage.ts'
import type { ArtistCatalogMetadata } from '../artist-discography/catalog.ts'
import type { createArtistDiscography } from '../artist-discography/controller.ts'
import type { createLibraryGenres } from '../genres/services.ts'
import { warningIcon } from '../icons.ts'
import type { createLibraryMetadata } from '../metadata/services.ts'
import type { readPlaylistSources } from '../playlist-picker/library.ts'
import type { createPlaylistSourcePicker } from '../playlist-picker/modal.ts'
import type { createLibraryPreferences } from '../settings-backup/preferences.ts'
import { shuffleArray } from '../shuffle.ts'
import { stripSortSuffixes } from '../track-sources/names.ts'
import type { createLibraryDialogs } from '../ui/dialogs.ts'
import { createSortAction } from './controller.ts'
import { imageUrlToBase64, isDefaultMosaicCover } from './covers.ts'
import type { createPlaylistCoverWriter } from './covers.ts'
import type {
	PlaylistSources,
	SortDependencies,
	SortMetadata,
	TrackSorting,
} from './dependencies.ts'
import type { createPlaylistReports } from './reports.ts'
import type { createPlaylistServices } from './services.ts'
import { createShuffleAndPlay, getShuffleArtistTracks } from './shuffle.ts'
import { errorMessage } from './types.ts'

type SortUI = Pick<
	SortDependencies['ui'],
	'startProcessing' | 'resetButtons' | 'setProgress' | 'showLoader' | 'notify'
>

type PlaylistActionDependencies = {
	Spicetify: Pick<BoxsmixHost, 'LocalStorage'> & { GraphQL: MetadataGraphQL }
	services: ReturnType<typeof createPlaylistServices>
	sources: PlaylistSources
	libraryMetadata: ReturnType<typeof createLibraryMetadata>
	getAllFollowedArtists: SortMetadata['getAllFollowedArtists']
	fetchAllTrackGenres: ReturnType<
		typeof createLibraryGenres
	>['fetchAllTrackGenres']
	sorting: Omit<TrackSorting, 'getCamelotSortValue' | 'shuffleArray'>
	artistDiscography: ReturnType<typeof createArtistDiscography>
	artistCatalogReads: Omit<ArtistCatalogMetadata, 'refreshTrackAlbumInfo'>
	getFastPlaylistMetadata: SortDependencies['playlists']['getFastPlaylistMetadata']
	getUser: SortDependencies['playlists']['getUser']
	fetchSourceNameAndArtist: SortDependencies['playlists']['fetchSourceNameAndArtist']
	setPlaylistImage: ReturnType<typeof createPlaylistCoverWriter>
	runDedicatedSort: SortDependencies['runDedicatedSort']
	preferences: Pick<
		ReturnType<typeof createLibraryPreferences>,
		'values' | 'sortOrder'
	>
	storage: SortDependencies['settings']['storage']
	ui: SortUI
	confirm: ReturnType<typeof createLibraryDialogs>['showConfirmationModal']
	fetchUserLibrary: () => ReturnType<typeof readPlaylistSources>
	showChangeSourceModal: ReturnType<typeof createPlaylistSourcePicker>
	reports: ReturnType<typeof createPlaylistReports>
}

type AlbumCoverData = {
	albumUnion?: {
		coverArt?: {
			sources?: ReadonlyArray<{ url?: string } | null> | null
		} | null
	} | null
}

function parseTrashEntries(value: string | null | undefined) {
	if (!value) return {}
	const entries: unknown = JSON.parse(value)
	return isRecord(entries) ? entries : {}
}

export function createPlaylistActionHandlers({
	Spicetify,
	services,
	sources,
	libraryMetadata,
	getAllFollowedArtists,
	fetchAllTrackGenres,
	sorting: trackSorting,
	artistDiscography,
	artistCatalogReads,
	getFastPlaylistMetadata,
	getUser,
	fetchSourceNameAndArtist,
	setPlaylistImage,
	runDedicatedSort,
	preferences: { values: preferences, sortOrder },
	storage,
	ui,
	confirm,
	fetchUserLibrary,
	showChangeSourceModal,
	reports,
}: PlaylistActionDependencies) {
	const { GraphQL } = Spicetify
	const {
		playlists,
		reorder,
		localTracks,
		setQueueFromTracks,
		getPath,
		pushPath,
	} = services
	const {
		playCounts,
		trackDetails,
		releaseDates,
		artistListeners,
		audioStats,
		colors,
		core,
	} = libraryMetadata
	const metadata: SortMetadata = {
		enrichPlayCounts: playCounts.enrichTracksWithPlayCounts,
		fetchPopularity: trackDetails.fetchPopularityForMultipleTracks,
		getReleaseDates: (tracks, progress) =>
			releaseDates.processReleaseDatesConcurrently(
				tracks,
				progress,
				releaseDates.getTrackDetailsWithReleaseDate
			),
		getTrueReleaseDates: releaseDates.processTrueReleaseDatesConcurrently,
		enrichArtistListeners:
			artistListeners.enrichTracksWithArtistMonthlyListeners,
		refreshTrackAlbumInfo: trackDetails.refreshTrackAlbumInfo,
		getBatchTrackStats: audioStats.getBatchTrackStats,
		getAlbumColors: (ids, onProgress) =>
			colors.fetchAlbumColorsBatch(ids, { onProgress }),
		getAlbumColor: colors.getAlbumColorAnalysis,
		getTasteGenres: async (tracks, progress) =>
			(
				await fetchAllTrackGenres(tracks, progress, null, {
					spotify_track: true,
				})
			).trackGenreMap,
		getLikedIsrcsSet: trackDetails.getLikedIsrcsSet,
		fetchCoreMetadataBatch: core.fetchCoreMetadataBatch,
		getAllFollowedArtists,
	}
	const sorting = { ...trackSorting, getCamelotSortValue, shuffleArray }
	const executeShuffleAndPlay = createShuffleAndPlay({
		sources,
		getArtistTracks: (uri, progress) =>
			getShuffleArtistTracks(uri, artistCatalogReads, progress),
		metadata,
		sorting,
		getSettings: () => ({
			useEnergyWaveShuffle: preferences.useEnergyWaveShuffle,
			energyWaveShuffleLimit: preferences.energyWaveShuffleLimit,
		}),
		setQueueFromTracks,
		progress: ui.setProgress,
	})

	async function shuffleAndPlay(uri: string | null, logMessage: string) {
		ui.startProcessing()
		try {
			await executeShuffleAndPlay(uri)
		} catch (error) {
			console.error(logMessage, error)
			const message =
				isRecord(error) && typeof error.message === 'string'
					? error.message
					: errorMessage(error)
			ui.notify(message, true)
		} finally {
			ui.resetButtons()
		}
	}

	const handleSortAndCreatePlaylist = createSortAction({
		sources,
		metadata,
		sorting,
		artistDiscography,
		playlists: {
			...playlists,
			getFastPlaylistMetadata,
			getAlbumCover: async (uri) => {
				const result = await GraphQL.Request<AlbumCoverData>(
					GraphQL.Definitions.getAlbum,
					{
						uri,
						locale: 'en',
						offset: 0,
						limit: 1,
					}
				)
				const cover = result?.data?.albumUnion?.coverArt?.sources?.[0]
				if (!cover) throw new Error(`Missing album cover for ${uri}`)
				return cover.url
			},
			getUser,
			fetchSourceNameAndArtist,
			stripSortSuffixes,
			isDefaultMosaicCover,
			copyCover: async (id, url) =>
				setPlaylistImage(id, await imageUrlToBase64(url)),
		},
		reorder,
		convertLocalTracks: localTracks.convertLocalTracksToSpotify,
		setQueueFromTracks,
		runDedicatedSort,
		settings: {
			storage,
			getTargets: () => ({
				addToQueue: preferences.addToQueueEnabled,
				createPlaylist: preferences.createPlaylistAfterSort,
				sortCurrentPlaylist: preferences.sortCurrentPlaylistEnabled,
				openAfterSort: preferences.openPlaylistAfterSortEnabled,
				changeTitleOnCreate: preferences.changeTitleOnCreate,
				changeTitleOnModify: preferences.changeTitleOnModify,
				changeDescriptionOnModify: preferences.changeDescriptionOnModify,
				overwriteCustomDescription: preferences.overwriteCustomDescription,
			}),
			isReversed: (sortType) => Boolean(sortOrder[sortType]),
			getPreserveDateBehavior: () => preferences.preserveDateBehavior,
			setPreserveDateBehavior: (choice) => {
				preferences.preserveDateBehavior = choice
			},
			getLocalFilesHandling: () => preferences.localFilesHandling,
			getEnergyWaveShuffle: () => preferences.useEnergyWaveShuffle,
			getColorSortMode: () => preferences.colorSortMode,
			readTrash: () => {
				let songs = {}
				let artists = {}
				try {
					const savedSongs = Spicetify.LocalStorage.get('TrashSongList')
					const savedArtists = Spicetify.LocalStorage.get('TrashArtistList')
					if (savedSongs) songs = parseTrashEntries(savedSongs)
					if (savedArtists) artists = parseTrashEntries(savedArtists)
				} catch {
					try {
						songs = parseTrashEntries(storage.getItem('TrashSongList'))
						artists = parseTrashEntries(storage.getItem('TrashArtistList'))
					} catch {}
				}
				return { songs, artists }
			},
		},
		ui: {
			...ui,
			getPath,
			pushPath,
			confirmModify: confirm,
			confirmDateAdded: confirm,
			warningIcon,
			selectExclusionSources: () =>
				new Promise((resolve, reject) => {
					showChangeSourceModal(
						'Select Playlists to Exclude',
						fetchUserLibrary(),
						(selected) => resolve(selected),
						{
							isMultiSelect: true,
							descriptionText:
								'Tracks in the selected playlists will be removed from your current list.',
							onCancel: () => resolve([]),
						}
					).catch(reject)
				}),
			showFilterReport: reports.showFilterReportModal,
		},
	})

	return {
		handleSortAndCreatePlaylist,
		shuffleAndPlay,
		convertLocalPlaylistToSpotify: () =>
			localTracks.convertLocalPlaylistToSpotify({
				...playlists,
				getLocalFilesTracks: sources.getLocalFilesTracks,
				startProcessing: ui.startProcessing,
				resetButtons: ui.resetButtons,
				progress: ui.setProgress,
				notify: ui.notify,
				showReport: reports.showConversionReportModal,
			}),
	}
}
