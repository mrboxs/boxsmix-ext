import type { ArtistCatalogMetadata } from './artist-discography/catalog.ts'
import type {
	GenreSearchItem,
	ReleaseAlbum,
} from './dedicated-playlists/dependencies.ts'
import type { LibrarySpotify } from './spotify.ts'

type ReleasePage = Awaited<ReturnType<ArtistCatalogMetadata['getReleases']>>
type CatalogSearchItems = Awaited<
	ReturnType<ArtistCatalogMetadata['searchTracks']>
>
type ArtistOverviewData = {
	artistUnion?: {
		profile?: { name?: string }
		visuals?: { avatarImage?: { sources?: Array<{ url: string }> } }
	}
}
type ArtistAlbum = { profile?: { name: string }; name: string }
type AlbumView = {
	name?: string
	artists?: { items: Array<ArtistAlbum> }
	coverArt?: { sources?: Array<{ url: string }> }
	tracksV2?: { totalCount: number }
	tracks?: { totalCount: number }
}
type SearchData<Items> = { searchV2?: { tracksV2?: { items?: Items } } }

export function createLibraryQueries(
	spotify: Pick<LibrarySpotify, 'GraphQL' | 'Locale'>
) {
	const { GraphQL } = spotify
	const readArtist = (uri: string, locale: string) =>
		GraphQL.Request<ArtistOverviewData>(
			GraphQL.Definitions.queryArtistOverview,
			{ uri, locale, includePrerelease: false }
		)
	async function readAlbum(uri: string) {
		const response = await GraphQL.Request<{ albumUnion?: AlbumView }>(
			GraphQL.Definitions.getAlbum,
			{ uri, locale: 'en', offset: 0, limit: 1 }
		)
		return response?.data?.albumUnion
	}

	return {
		readArtist,
		getCatalogArtistName: async (uri: string) => {
			const result = await readArtist(uri, spotify.Locale.getLocale())
			if (result?.errors?.length) throw new Error(result.errors[0].message)
			const name = result?.data?.artistUnion?.profile?.name
			if (name === undefined) {
				throw new Error(`Missing Spotify artist name for ${uri}`)
			}
			return name
		},
		getReleases: async (
			query: Parameters<ArtistCatalogMetadata['getReleases']>[0]
		) => {
			const result = await GraphQL.Request<{
				artistUnion?: { discography?: { all?: ReleasePage } }
			}>(GraphQL.Definitions.queryArtistDiscographyAll, query)
			return result?.data?.artistUnion?.discography?.all
		},
		getAppearances: async (
			query: Parameters<ArtistCatalogMetadata['getAppearances']>[0]
		) => {
			const result = await GraphQL.Request<{
				artistUnion?: { relatedContent?: { appearsOn?: ReleasePage } }
			}>(GraphQL.Definitions.queryArtistAppearsOn, query)
			return result?.data?.artistUnion?.relatedContent?.appearsOn
		},
		searchCatalogTracks: async (
			query: Parameters<ArtistCatalogMetadata['searchTracks']>[0]
		) => {
			const result = await GraphQL.Request<SearchData<CatalogSearchItems>>(
				GraphQL.Definitions.searchTracks,
				query
			)
			const items = result?.data?.searchV2?.tracksV2?.items
			if (!items) return []
			return items
		},
		getArtistDetails: async (uri: string) => {
			const artist = (await readArtist(uri, 'en'))?.data?.artistUnion
			if (artist?.profile?.name === undefined) {
				throw new Error(`Missing Spotify artist details for ${uri}`)
			}
			return {
				name: artist.profile.name,
				coverUrl: artist.visuals?.avatarImage?.sources?.[0]?.url,
			}
		},
		getAlbumDetails: async (uri: string) => {
			const album = await readAlbum(uri)
			const cover = album?.coverArt?.sources?.[0]
			const tracks = album?.tracksV2 ?? album?.tracks
			if (album?.name === undefined || !album.artists || !cover || !tracks) {
				throw new Error(`Missing Spotify album details for ${uri}`)
			}
			return {
				name: album.name,
				artistNames: album.artists.items.map((artist) =>
					artist.profile ? artist.profile.name : artist.name
				),
				coverUrl: cover.url,
				totalTracks: tracks.totalCount,
			}
		},
		getAlbumInfo: async (uri: string) => {
			const album = await readAlbum(uri)
			return {
				title: album?.name,
				coverUrl: album?.coverArt?.sources?.[0]?.url,
			}
		},
		getArtistReleases: async (uri: string) => {
			const result = await GraphQL.Request<{
				artistUnion?: {
					discography?: {
						all?: {
							items?: Array<{ releases?: { items?: Array<ReleaseAlbum> } }>
						}
					}
				}
			}>(GraphQL.Definitions.queryArtistDiscographyAll, {
				uri,
				order: 'DATE_DESC',
				offset: 0,
				limit: 20,
			})
			if (result?.errors) return []
			return (result?.data?.artistUnion?.discography?.all?.items ?? []).flatMap(
				({ releases }) => {
					const album = releases?.items?.[0]
					return album ? [album] : []
				}
			)
		},
		getTrackPlayability: async (uri: string) => {
			const result = await GraphQL.Request<{
				trackUnion?: { playability?: { playable?: boolean } }
			}>(GraphQL.Definitions.getTrack, { uri })
			return result?.data?.trackUnion?.playability
		},
		searchGenreTracks: async (genre: string, offset: number) => {
			const result = await GraphQL.Request<SearchData<Array<GenreSearchItem>>>(
				GraphQL.Definitions.searchTracks,
				{
					searchTerm: `genre:"${genre}"`,
					offset,
					limit: 50,
					numberOfTopResults: 50,
					includePreReleases: false,
				}
			)
			return result?.data?.searchV2?.tracksV2?.items ?? []
		},
		getRelatedArtists: async (uri: string) => {
			const result = await GraphQL.Request<{
				artistUnion?: {
					relatedContent?: { relatedArtists?: { items?: unknown } }
				}
			}>(GraphQL.Definitions.queryArtistRelated, { uri })
			return result?.data?.artistUnion?.relatedContent?.relatedArtists?.items
		},
		getArtistName: async (uri: string) =>
			(await readArtist(uri, spotify.Locale.getLocale()))?.data?.artistUnion
				?.profile?.name,
	}
}
