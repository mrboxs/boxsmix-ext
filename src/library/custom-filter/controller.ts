import { formatKey, getCamelotKey } from '../../spotify/camelot.ts'
import type { BoxsmixHost } from '../../spotify/host.ts'
import type { MetadataGraphQL } from '../../spotify/metadata/types.ts'
import type { createArtistDiscography } from '../artist-discography/controller.ts'
import type { createTrackDeduplication } from '../deduplication/deduplicate.ts'
import { getSortArrowSvg } from '../menu/icons.ts'
import type { createLibraryMetadata } from '../metadata/services.ts'
import { trackVersionPatterns } from '../metadata/track-title.ts'
import type { PlaylistSources } from '../playlist-actions/dependencies.ts'
import type { createPlaylistServices } from '../playlist-actions/services.ts'
import { getSortTypeInfo } from '../playlist-actions/sort-types.ts'
import { compareNullableNumeric } from '../playlist-actions/standard-sort.ts'
import type { createLibraryPreferences } from '../settings-backup/preferences.ts'
import { shuffleArray } from '../shuffle.ts'
import { formatDuration, formatSpotifyDateAdded } from '../track-format.ts'
import { FALLBACK_COVER_URI } from '../ui/artwork.ts'
import { parseDateFilterString, setupDatePicker } from '../ui/date-input.ts'
import { escapeHtml, escapeRegExp } from '../ui/text.ts'
import type { createTrackPreview } from '../ui/track-preview.ts'
import type { CustomFilterDependencies } from './modal-dependencies.ts'
import { showCustomFilterModal } from './modal.ts'
import { prepareFilterTracks } from './tracks.ts'
import type { FilterTrack } from './tracks.ts'

type FilterUI = Omit<
	CustomFilterDependencies['ui'],
	'getSortArrowSvg' | 'setupDatePicker'
> &
	Pick<CustomFilterDependencies, 'showNotification' | 'setProgress'> & {
		startProcessing: () => void
	}

type CustomFilterControllerDependencies = Pick<
	CustomFilterDependencies,
	'storage' | 'saveSettings'
> & {
	Spicetify: Pick<BoxsmixHost, 'URI' | 'LocalStorage'> & {
		GraphQL: MetadataGraphQL
		Platform: {
			PlaylistAPI: {
				getMetadata: CustomFilterDependencies['playlists']['getMetadata']
			}
		}
	}
	sources: Omit<PlaylistSources, 'getTracksFromFolder'>
	getUser: () => Promise<{ username: string }>
	artistDiscography: Pick<
		ReturnType<typeof createArtistDiscography>,
		'getTracks' | 'prepareTracks'
	>
	libraryMetadata: Pick<
		ReturnType<typeof createLibraryMetadata>,
		'core' | 'playCounts' | 'trackDetails' | 'releaseDates' | 'audioStats'
	>
	getAllFollowedArtists: CustomFilterDependencies['metadata']['getAllFollowedArtists']
	deduplicateTracks: ReturnType<
		typeof createTrackDeduplication
	>['deduplicateTracks']
	getPlayCountSortValue: CustomFilterDependencies['metadata']['getPlayCountSortValue']
	randomizedEnergyWaveSort: CustomFilterDependencies['playback']['randomizedEnergyWaveSort']
	preview: Pick<
		ReturnType<typeof createTrackPreview>,
		| 'getCachedSpotifyImage'
		| 'createMiniPlayerController'
		| 'getCurrentTrackUri'
		| 'cacheSpotifyImage'
	>
	playlistServices: ReturnType<typeof createPlaylistServices>
	sourceNames: Pick<
		CustomFilterDependencies['playlists'],
		'fetchSourceNameAndArtist' | 'fetchCleanSourceNameAndArtist'
	>
	preferences: Pick<
		ReturnType<typeof createLibraryPreferences>,
		'values' | 'columnFormats'
	>
	ui: FilterUI
}

type TrackCoverData = {
	tracks?: ReadonlyArray<{
		response?: { status?: number } | null
		albumOfTrack?: {
			coverArt?: {
				sources?: Array<{ url: string; width: number; height: number }>
			} | null
		} | null
	} | null>
}

export function createCustomFilter({
	Spicetify,
	sources,
	getUser,
	artistDiscography,
	libraryMetadata,
	getAllFollowedArtists,
	deduplicateTracks,
	getPlayCountSortValue,
	randomizedEnergyWaveSort,
	preview,
	playlistServices,
	sourceNames,
	preferences: { values: preferences, columnFormats },
	storage,
	saveSettings,
	ui,
}: CustomFilterControllerDependencies) {
	const { URI, Platform } = Spicetify
	const { PlaylistAPI } = Platform
	const graphQL = Spicetify.GraphQL
	const { core, playCounts, trackDetails, releaseDates, audioStats } =
		libraryMetadata
	const { playlists, localTracks, setQueueFromTracks, refreshCurrentPlaylist } =
		playlistServices
	const { startProcessing, showNotification, setProgress, ...modalUi } = ui
	const { resetButtons } = modalUi

	const modalDependencies: CustomFilterDependencies = {
		uri: URI,
		storage,
		readSpotifyStorage: (key) => Spicetify.LocalStorage.get(key),
		columnFormats,
		saveSettings,
		setProgress,
		showNotification,
		isEnergyWaveShuffleEnabled: () => preferences.useEnergyWaveShuffle,
		metadata: {
			getLikedSongs: sources.getLikedSongs,
			getLikedIsrcsSet: trackDetails.getLikedIsrcsSet,
			getAllFollowedArtists,
			getCachedSpotifyImage: (uri) => {
				const cached = preview.getCachedSpotifyImage(uri)
				return cached === FALLBACK_COVER_URI ? null : cached
			},
			cacheSpotifyImage: preview.cacheSpotifyImage,
			fetchCoverArt: async (uri) => {
				const details = await graphQL.Request<TrackCoverData>(
					graphQL.Definitions.decorateContextTracks,
					{ uris: [uri] }
				)
				const track = details?.data?.tracks?.[0]
				return {
					status: track?.response?.status,
					sources: track?.albumOfTrack?.coverArt?.sources,
				}
			},
			fetchPopularity: (tracks) =>
				trackDetails.fetchPopularityForMultipleTracks(tracks, null),
			getBatchTrackStats: audioStats.getBatchTrackStats,
			processTrueReleaseDatesConcurrently:
				releaseDates.processTrueReleaseDatesConcurrently,
			deduplicate: (tracks, onePerArtist) =>
				deduplicateTracks(
					tracks,
					true,
					false,
					undefined,
					onePerArtist ? 'filterOnePerArtist' : 'deduplicateOnly'
				),
			getPlayCountSortValue,
			getCamelotKey,
			versionPatterns: trackVersionPatterns,
		},
		playback: {
			getCurrentTrackUri: preview.getCurrentTrackUri,
			createMiniPlayerController: preview.createMiniPlayerController,
			randomizedEnergyWaveSort,
			shuffleArray,
		},
		playlists: {
			...sourceNames,
			getMetadata: (uri) => PlaylistAPI.getMetadata(uri),
			getCurrentUsername: async () => (await getUser()).username,
			getModifySettings: () => ({
				changeTitleOnModify: preferences.changeTitleOnModify,
				changeDescriptionOnModify: preferences.changeDescriptionOnModify,
				overwriteCustomDescription: preferences.overwriteCustomDescription,
			}),
			getSortName: (sortType) =>
				getSortTypeInfo(sortType, preferences.useEnergyWaveShuffle).fullName,
			setQueueFromTracks,
			setAttributes: playlists.setAttributes,
			replacePlaylistTracks: playlists.replacePlaylistTracks,
			refreshCurrentPlaylist,
			createPlaylist: playlists.createPlaylist,
			addTracksToPlaylist: (id, uris) =>
				playlists.addTracksToPlaylist(id, uris, { knownEmpty: true }),
			addPlaylistToLibrary: playlists.addPlaylistToLibrary,
			navigateToPlaylist: playlists.navigateToPlaylist,
		},
		ui: { ...modalUi, setupDatePicker, getSortArrowSvg },
		format: {
			escapeHtml,
			escapeRegExp,
			duration: formatDuration,
			key: formatKey,
			dateAdded: formatSpotifyDateAdded,
			parseDateFilterString,
			compareNullableNumeric,
		},
	}

	return async function handleCustomFilter() {
		startProcessing()
		try {
			const currentUri = sources.getCurrentUri()
			if (!currentUri) {
				resetButtons()
				showNotification('Please select a playlist or artist first')
				return
			}

			let tracks: Array<FilterTrack>
			let isArtistPage = false
			if (URI.isPlaylistV1OrV2(currentUri)) {
				tracks = await sources.getPlaylistTracks(currentUri.split(':')[2])
			} else if (URI.isArtist(currentUri)) {
				const catalog = await artistDiscography.getTracks(currentUri)
				if (catalog.length === 0) throw new Error('No tracks found')
				tracks = await artistDiscography.prepareTracks(catalog)
				isArtistPage = true
			} else if (sources.isLikedSongsPage(currentUri)) {
				tracks = await sources.getLikedSongs()
			} else if (sources.isLocalFilesPage(currentUri)) {
				tracks = await sources.getLocalFilesTracks()
			} else if (URI.isAlbum(currentUri)) {
				tracks = await sources.getAlbumTracks(currentUri.split(':')[2])
			} else {
				throw new Error('Invalid playlist or artist page')
			}
			if (tracks.length === 0) throw new Error('No tracks found')

			const { convertedTracks, unconvertedCount } =
				await localTracks.convertLocalTracksToSpotify(
					tracks,
					setProgress,
					'strict_remove'
				)
			if (unconvertedCount > 0) {
				const plural = unconvertedCount === 1 ? 'track' : 'tracks'
				showNotification(
					`${unconvertedCount} local ${plural} not found on Spotify and were skipped.`,
					'warning'
				)
			}
			if (convertedTracks.length === 0) throw new Error('No tracks found')
			setProgress('Loading...')

			const tracksWithFeatures = await prepareFilterTracks(convertedTracks, {
				isArtistPage,
				isLocalTrack: (uri) => URI.isLocal(uri),
				setProgress,
				fetchCoreMetadata: (uris, onProgress) =>
					core.fetchCoreMetadataBatch(uris, { onProgress }),
				refreshTrackAlbumInfo: trackDetails.refreshTrackAlbumInfo,
				enrichTracksWithPlayCounts: playCounts.enrichTracksWithPlayCounts,
				fetchPopularity: trackDetails.fetchPopularityForMultipleTracks,
				fetchReleaseDates: (input, onProgress) =>
					releaseDates.processReleaseDatesConcurrently(
						input,
						onProgress,
						releaseDates.getTrackDetailsWithReleaseDateForFilter
					),
				getBatchTrackStats: audioStats.getBatchTrackStats,
			})

			setProgress('Opening...')
			await new Promise((resolve) =>
				requestAnimationFrame(() => setTimeout(resolve, 15))
			)
			await showCustomFilterModal(
				tracksWithFeatures,
				currentUri,
				modalDependencies
			)
		} catch (error) {
			console.error('Error in custom filter:', error)
			showNotification(
				'An error occurred while preparing the custom filter.',
				true
			)
		} finally {
			resetButtons()
		}
	}
}
