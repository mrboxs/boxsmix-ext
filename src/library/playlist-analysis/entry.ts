import topTracksCoverUrl from '../../../assets/base-covers/top.jpg'
import { getCamelotKey } from '../../spotify/camelot.ts'
import type { BoxsmixHost } from '../../spotify/host.ts'
import type { MetadataGraphQL } from '../../spotify/metadata/types.ts'
import type { createArtistDiscography } from '../artist-discography/controller.ts'
import type { createLibraryMetadata } from '../metadata/services.ts'
import type { PlaylistSources } from '../playlist-actions/dependencies.ts'
import type { createLocalTrackActions } from '../playlist-actions/local-tracks.ts'
import type { createSourceNames } from '../track-sources/names.ts'
import { firstNonempty } from '../track-format.ts'
import { escapeHtml } from '../ui/text.ts'
import type { createTrackPreview } from '../ui/track-preview.ts'
import { VIBE_DEFS } from '../vibe-filter/definitions.ts'
import { calculateTrackVibeScores } from '../vibe-filter/scores.ts'
import { analyzeCurrentView } from './controller.ts'
import type { PlaylistAnalysisDependencies } from './dependencies.ts'
import type { AnalysisProgress } from './types.ts'

type AnalysisDependencies = Pick<
	PlaylistAnalysisDependencies,
	| 'storage'
	| 'genres'
	| 'showVibeFilter'
	| 'showNotification'
	| 'showSimpleInputModal'
	| 'startProcessing'
	| 'resetButtons'
> & {
	Spicetify: Pick<BoxsmixHost, 'URI'> & {
		GraphQL: MetadataGraphQL
		Platform: {
			PlaylistAPI: {
				getMetadata(uri: string): Promise<PlaylistDetails | null | undefined>
			}
		}
	}
	sources: Omit<PlaylistSources, 'getTracksFromFolder' | 'getPlaylistTracks'>
	getPlaylistTracksWithArtists: PlaylistAnalysisDependencies['source']['getPlaylistTracks']
	artistDiscography: Pick<
		ReturnType<typeof createArtistDiscography>,
		'getTracks' | 'prepareTracks'
	>
	fetchSourceNameAndArtist: ReturnType<
		typeof createSourceNames
	>['fetchSourceNameAndArtist']
	libraryMetadata: Pick<
		ReturnType<typeof createLibraryMetadata>,
		'client' | 'colors' | 'releaseDates' | 'playCounts' | 'audioStats'
	>
	convertLocalTracksToSpotify: ReturnType<
		typeof createLocalTrackActions
	>['convertLocalTracksToSpotify']
	imageCache: Parameters<typeof createTrackPreview>[2]
	cacheImage: (key: string, url: string) => void
	closeMenus: () => void
	setProgress: AnalysisProgress
}

type ImageSource = { url: string; width: number }
type AlbumData = {
	albumUnion?: {
		name: string
		artists?: {
			items?: ReadonlyArray<{ profile?: { name?: string } | null } | null>
		} | null
		coverArt?: { sources?: Array<ImageSource> } | null
	} | null
}
type ArtistData = {
	artistUnion?: {
		visuals?: { avatarImage?: { sources?: Array<ImageSource> } | null } | null
	} | null
}
type PlaylistDetails = {
	name: string
	owner?: { name?: string; display_name?: string } | null
	images?: ReadonlyArray<{ url?: string } | null> | null
}

export function createPlaylistAnalysis({
	Spicetify,
	sources,
	getPlaylistTracksWithArtists,
	artistDiscography,
	fetchSourceNameAndArtist,
	libraryMetadata,
	convertLocalTracksToSpotify,
	imageCache,
	cacheImage,
	closeMenus,
	setProgress,
	...modalDependencies
}: AnalysisDependencies) {
	const { URI, Platform } = Spicetify
	const { PlaylistAPI } = Platform
	const graphQL = Spicetify.GraphQL
	const { client, colors, releaseDates, playCounts, audioStats } =
		libraryMetadata

	async function getAlbumMetadata(uri: string) {
		const response = await graphQL.Request<AlbumData>(
			graphQL.Definitions.getAlbum,
			{
				uri,
				locale: 'en',
				offset: 0,
				limit: 1,
			}
		)
		return response?.data?.albumUnion
	}

	const dependencies: PlaylistAnalysisDependencies = {
		...modalDependencies,
		uri: URI,
		getCurrentUri: sources.getCurrentUri,
		fallbackCover: topTracksCoverUrl,
		escapeHtml,
		getCamelotKey,
		getVibeScores: calculateTrackVibeScores,
		vibeDefinitions: VIBE_DEFS,
		source: {
			isLikedSongsPage: sources.isLikedSongsPage,
			isLocalFilesPage: sources.isLocalFilesPage,
			getPlaylistTracks: getPlaylistTracksWithArtists,
			getPlaylistDetails: async (uri) => {
				const meta = await PlaylistAPI.getMetadata(uri)
				if (!meta) throw new Error(`Missing playlist metadata for ${uri}`)
				return {
					name: meta.name,
					ownerName:
						firstNonempty(meta.owner?.name, meta.owner?.display_name) ?? '',
					coverImage: firstNonempty(meta.images?.[0]?.url) ?? null,
				}
			},
			getLikedSongs: sources.getLikedSongs,
			getLocalFiles: sources.getLocalFilesTracks,
			getArtistTracks: (uri, progress) =>
				artistDiscography.getTracks(uri, { progress }),
			prepareArtistTracks: (tracks, progress) =>
				artistDiscography.prepareTracks(tracks, {
					sortType: 'analyzeCurrentView',
					progress,
				}),
			getArtistName: async (uri) =>
				(await fetchSourceNameAndArtist(uri)).sourceName,
			getArtistCover: client.getArtistImageUrl,
			getAlbumTracks: sources.getAlbumTracks,
			getAlbumDetails: async (uri) => {
				const album = await getAlbumMetadata(uri)
				if (!album) throw new Error(`Missing album metadata for ${uri}`)
				return {
					name: album.name,
					ownerName: album.artists?.items?.[0]?.profile?.name ?? '',
					coverImage: firstNonempty(album.coverArt?.sources?.[0]?.url) ?? null,
				}
			},
			convertLocalTracks: (tracks, progress) =>
				convertLocalTracksToSpotify(tracks, progress, 'strict_remove'),
		},
		metadata: {
			getDominantColor: colors.getDominantColor,
			getReleaseDates: (tracks, progress) =>
				releaseDates.processReleaseDatesConcurrently(
					tracks,
					progress,
					releaseDates.getTrackDetailsWithReleaseDate
				),
			getPlayCounts: playCounts.enrichTracksWithPlayCounts,
			getAudioStats: audioStats.getBatchTrackStats,
			getArtistImages: async (id) => {
				const response = await graphQL.Request<ArtistData>(
					graphQL.Definitions.queryArtistOverview,
					{
						uri: `spotify:artist:${id}`,
						locale: 'en',
						includePrerelease: false,
					}
				)
				return response?.data?.artistUnion?.visuals?.avatarImage?.sources
			},
			getAlbumImages: async (id) =>
				(await getAlbumMetadata(`spotify:album:${id}`))?.coverArt?.sources,
			getCachedImage: (key) => {
				const entry = imageCache.get(key)
				return typeof entry === 'string' ? undefined : entry?.data
			},
			cacheImage,
		},
	}

	return async function handlePlaylistAnalysis() {
		closeMenus()
		await analyzeCurrentView(dependencies, setProgress)
	}
}
