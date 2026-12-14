import type { BoxsmixHost } from '../../spotify/host.ts'
import type { Spicetify as SpicetifyAPI } from '../../types/spicetify.d.ts'
import type { PlaylistSources } from '../playlist-actions/dependencies.ts'
import type { PlaylistSource } from '../playlist-sources.ts'
import { firstNonempty } from '../track-format.ts'

type Image = { url?: string | null }
type Artwork = { sources?: ReadonlyArray<Image | null> | null }
type NamedEntry = { uri?: string | null; name?: string | null }
type ArtistEntry = NamedEntry & {
	profile?: { name?: string | null } | null
	visuals?: { avatarImage?: Artwork | null } | null
	images?: ReadonlyArray<Image | null> | null
}
type WrappedEntry<Entry> = Entry & { data?: Entry | null }
type Entries<Entry> = {
	items?: ReadonlyArray<WrappedEntry<Entry> | null> | null
}
type Tracks = { totalCount?: number | null }
type AlbumEntry = NamedEntry & {
	artists?: Entries<ArtistEntry> | null
	coverArt?: Artwork | null
	images?: ReadonlyArray<Image | null> | null
	tracks?: Tracks | null
	tracksV2?: Tracks | null
}
type SearchAlbum = AlbumEntry & {
	__typename?: string
	preReleaseContent?: AlbumEntry | null
}
type SearchPlaylist = NamedEntry & {
	owner?: NamedEntry | null
	ownerV2?: { data?: NamedEntry | null } | null
	images?: {
		items?: ReadonlyArray<Artwork | null> | null
		[index: number]: Image | null | undefined
	} | null
	coverArt?: Artwork | null
	tracks?: Tracks | null
}
type SearchData = {
	searchV2?: {
		playlists?: Entries<SearchPlaylist> | null
		albumsV2?: Entries<SearchAlbum> | null
		albums?: Entries<SearchAlbum> | null
		artists?: Entries<ArtistEntry> | null
	} | null
}
type PlaylistMetadata = {
	name?: string
	owner?: { displayName?: string; name?: string; username?: string } | null
	images?: ReadonlyArray<Image | null> | null
	totalLength?: number | null
}

export type PlaylistPickerSourceDependencies = Pick<
	PlaylistSources,
	| 'getLikedSongs'
	| 'getLocalFilesTracks'
	| 'isLikedSongsPage'
	| 'isLocalFilesPage'
> & {
	uri: Pick<
		BoxsmixHost['URI'],
		'fromString' | 'isPlaylistV1OrV2' | 'isArtist' | 'isAlbum'
	>
	graphQL: {
		Definitions: Record<string, unknown>
		Request<Data>(
			definition: unknown,
			variables: Record<string, unknown>
		): Promise<SpicetifyAPI.GraphQL.Response<Data> | null | undefined>
	}
	getPlaylistMetadata: (
		uri: string
	) => Promise<PlaylistMetadata | null | undefined>
	LOCAL_FILES_COVER_URI: string
}

export type PlaylistPickerSourceGroups = {
	playlists: Array<PlaylistSource>
	albums: Array<PlaylistSource>
	artists: Array<PlaylistSource>
}

function artistNames(artists: Entries<ArtistEntry> | null | undefined) {
	const names = artists?.items
		?.map((entry) => {
			const artist = entry?.data ?? entry
			return firstNonempty(artist?.profile?.name, artist?.name)
		})
		.filter((name) => name !== undefined)
		.join(', ')
	return firstNonempty(names)
}

async function readTrackCount(
	loadTracks: () => Promise<ReadonlyArray<unknown>>
) {
	try {
		return (await loadTracks()).length
	} catch {
		return 'N/A'
	}
}

export function createPlaylistPickerSources({
	uri: URI,
	graphQL,
	getPlaylistMetadata,
	getLikedSongs,
	getLocalFilesTracks,
	isLikedSongsPage,
	isLocalFilesPage,
	LOCAL_FILES_COVER_URI,
}: PlaylistPickerSourceDependencies) {
	async function readSource(uri: string): Promise<PlaylistSource> {
		if (URI.isPlaylistV1OrV2(uri)) {
			const playlist = await getPlaylistMetadata(uri)
			if (!playlist) throw new Error('Could not fetch valid source details.')
			const owner = firstNonempty(
				playlist.owner?.displayName,
				playlist.owner?.name,
				playlist.owner?.username
			)
			const images = playlist.images ?? []
			return {
				uri,
				name: playlist.name,
				info: `Playlist by ${owner ?? 'Unknown Owner'}`,
				coverUrl:
					firstNonempty(images[images.length - 1]?.url, images[0]?.url) ?? null,
				isStatic: false,
				totalTracks: playlist.totalLength,
			}
		}

		if (URI.isArtist(uri)) {
			const response = await graphQL.Request<{
				artistUnion?: ArtistEntry | null
			}>(graphQL.Definitions.queryArtistOverview, {
				uri,
				locale: 'en',
				includePrerelease: false,
			})
			const artist = response?.data?.artistUnion
			const name = firstNonempty(artist?.profile?.name, artist?.name)
			if (!name) throw new Error('Could not fetch valid source details.')
			return {
				uri,
				name,
				info: 'Artist Page',
				coverUrl:
					firstNonempty(artist?.visuals?.avatarImage?.sources?.[0]?.url) ??
					null,
				isStatic: true,
				totalTracks: 'N/A',
			}
		}

		if (URI.isAlbum(uri)) {
			const response = await graphQL.Request<{
				albumUnion?: AlbumEntry | null
			}>(graphQL.Definitions.getAlbum, {
				uri,
				locale: 'en',
				offset: 0,
				limit: 1,
			})
			const album = response?.data?.albumUnion
			if (!album?.name) throw new Error('Could not fetch valid source details.')
			return {
				uri,
				name: album.name,
				info: `Album by ${artistNames(album.artists) ?? 'Unknown'}`,
				coverUrl: firstNonempty(album.coverArt?.sources?.[0]?.url) ?? null,
				isStatic: true,
				totalTracks: album.tracksV2?.totalCount ?? album.tracks?.totalCount,
			}
		}

		if (isLikedSongsPage(uri)) {
			return {
				uri,
				name: 'Liked Songs',
				info: 'Your collection',
				coverUrl: 'https://misc.scdn.co/liked-songs/liked-songs-64.png',
				isStatic: true,
				totalTracks: await readTrackCount(getLikedSongs),
			}
		}

		if (isLocalFilesPage(uri)) {
			return {
				uri,
				name: 'Local Files',
				info: 'Your local files',
				coverUrl: LOCAL_FILES_COVER_URI,
				isStatic: true,
				totalTracks: await readTrackCount(getLocalFilesTracks),
			}
		}

		return { uri }
	}

	async function searchSources(
		text: string
	): Promise<PlaylistPickerSourceGroups> {
		const response = await graphQL.Request<SearchData>(
			graphQL.Definitions.searchDesktop,
			{
				searchTerm: text,
				offset: 0,
				limit: 15,
				numberOfTopResults: 5,
				includeAudiobooks: false,
				includePreReleases: false,
				includeEpisodes: false,
			}
		)
		const search = response?.data?.searchV2
		const results: PlaylistPickerSourceGroups = {
			playlists: [],
			albums: [],
			artists: [],
		}

		for (const entry of search?.playlists?.items ?? []) {
			const playlist = entry?.data ?? entry
			if (!playlist?.uri || !playlist.name) continue
			const owner = firstNonempty(
				playlist.ownerV2?.data?.name,
				playlist.owner?.name
			)
			results.playlists.push({
				uri: playlist.uri,
				name: playlist.name,
				info: `By ${owner ?? 'Spotify'}`,
				coverUrl: firstNonempty(
					playlist.images?.items?.[0]?.sources?.[0]?.url,
					playlist.images?.[0]?.url,
					playlist.coverArt?.sources?.[0]?.url
				),
				type: 'playlist',
				totalTracks: playlist.tracks?.totalCount ?? '?',
			})
		}

		for (const entry of search?.albumsV2?.items ??
			search?.albums?.items ??
			[]) {
			const album = entry?.data ?? entry
			const content =
				album?.__typename === 'PreRelease' || album?.preReleaseContent
					? album.preReleaseContent
					: album
			if (!content?.name || !content.uri) continue
			results.albums.push({
				uri: content.uri,
				name: content.name,
				info: `Album by ${artistNames(content.artists) ?? 'Unknown'}`,
				coverUrl: firstNonempty(
					content.coverArt?.sources?.[0]?.url,
					content.images?.[0]?.url
				),
				type: 'album',
				totalTracks: '?',
			})
		}

		for (const entry of search?.artists?.items ?? []) {
			const artist = entry?.data ?? entry
			const name = firstNonempty(artist?.profile?.name, artist?.name)
			if (!artist?.uri || !name) continue
			results.artists.push({
				uri: artist.uri,
				name,
				info: 'Artist',
				coverUrl: firstNonempty(
					artist.visuals?.avatarImage?.sources?.[0]?.url,
					artist.images?.[0]?.url
				),
				type: 'artist',
			})
		}

		return results
	}

	return { readSource, searchSources }
}
