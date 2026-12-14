import type { PlaylistSource } from '../playlist-sources.ts'
import { firstNonempty } from '../track-format.ts'

type CoverImage = { url: string }
type CollectionDetails = {
	name?: string
	images?: ReadonlyArray<CoverImage | null> | null
}
type TrackCount = {
	trackCount?: number | null
	tracks?: { totalCount?: number | null } | null
}
type PlaylistMetadata = CollectionDetails & { totalLength?: number | null }
type RootlistItem = PlaylistMetadata &
	TrackCount & {
		uri: string
		type: string
		imageUrl?: string | null
		addedAt?: string | number | Date | null
		items?: ReadonlyArray<RootlistItem> | null
	}
type LibraryItem = CollectionDetails &
	TrackCount & {
		uri?: string
		type?: string
		image?: CoverImage | null
		pinned?: boolean
		artists?: ReadonlyArray<{ name: string }> | null
	}

type PlaylistLibraryReads = {
	getRootlistItems: () => Promise<ReadonlyArray<RootlistItem>>
	getPlaylistMetadata: (
		uri: string
	) => Promise<PlaylistMetadata | null | undefined>
	getLibraryContents: (options: {
		limit: number
		sort?: { field: 'ADDED'; order: 'DESC' }
	}) => Promise<{ items?: ReadonlyArray<LibraryItem> | null }>
}

const likedSongsUri = 'spotify:collection:tracks'
const localFilesUri = 'spotify:collection:local-files'

export async function readPlaylistSources(
	{
		getRootlistItems,
		getPlaylistMetadata,
		getLibraryContents,
	}: PlaylistLibraryReads,
	getLocalFilesTracks: () => Promise<ReadonlyArray<unknown>>,
	localFilesCoverUri: string
): Promise<Array<PlaylistSource>> {
	try {
		const rootItems = await getRootlistItems()

		async function processItem(
			item: RootlistItem
		): Promise<PlaylistSource | null> {
			if (item.type !== 'playlist' && item.type !== 'folder') return null
			const source = {
				uri: item.uri,
				name: item.name,
				type: item.type,
				addedAt: item.addedAt ? new Date(item.addedAt).getTime() : 0,
			}

			if (item.type === 'folder') {
				const children = await Promise.all((item.items ?? []).map(processItem))
				return {
					...source,
					info: 'Folder',
					children: children.filter((child) => child !== null),
				}
			}

			const playlist = { ...source, info: 'Playlist' }
			const images = item.images ?? []
			const coverUrl = firstNonempty(
				images[images.length - 1]?.url,
				images[0]?.url,
				item.imageUrl
			)
			if (coverUrl) {
				return {
					...playlist,
					coverUrl,
					totalTracks:
						item.totalLength ?? item.trackCount ?? item.tracks?.totalCount,
				}
			}

			try {
				const metadata = await getPlaylistMetadata(item.uri)
				if (!metadata) throw new Error('Playlist metadata unavailable')
				const fetchedImages = metadata.images ?? []
				return {
					...playlist,
					name: firstNonempty(item.name) ?? metadata.name,
					coverUrl:
						(fetchedImages[fetchedImages.length - 1] ?? fetchedImages[0])
							?.url ?? null,
					totalTracks: metadata.totalLength,
				}
			} catch (error) {
				console.warn(
					`BoxsMix: Could not fetch metadata for playlist ${item.name}`,
					error
				)
				return { ...playlist, coverUrl: null }
			}
		}

		const rootSources = await Promise.all(rootItems.map(processItem))
		const hierarchy = rootSources.filter((source) => source !== null)

		const pinnedUris = new Set<string>()
		let likedItem: LibraryItem | undefined
		try {
			const { items } = await getLibraryContents({ limit: 100 })
			for (const item of items ?? []) {
				if (item.pinned && item.uri) pinnedUris.add(item.uri)
			}
			likedItem = items?.find((item) => item.uri === likedSongsUri)
		} catch {}

		const specialCollections: Array<PlaylistSource> = [
			{
				uri: likedSongsUri,
				name: firstNonempty(likedItem?.name) ?? 'Liked Songs',
				info: 'Playlist',
				coverUrl:
					firstNonempty(likedItem?.images?.[0]?.url) ??
					'https://misc.scdn.co/liked-songs/liked-songs-64.png',
				type: 'playlist',
				totalTracks: firstNonempty(likedItem?.trackCount) ?? 'N/A',
				addedAt: Date.now() + 2000,
				isPinned: likedItem ? likedItem.pinned : true,
			},
		]

		try {
			const localTracks = await getLocalFilesTracks()
			if (localTracks.length > 0) {
				specialCollections.push({
					uri: localFilesUri,
					name: 'Local Files',
					info: 'Your local files',
					coverUrl: localFilesCoverUri,
					type: 'playlist',
					totalTracks: localTracks.length,
					addedAt: Date.now() + 1500,
					isPinned: pinnedUris.has(localFilesUri),
				})
			}
		} catch (error) {
			console.warn(
				'[BoxsMix] Failed to check Local Files for library list',
				error
			)
		}

		const applyPinned = (items: Array<PlaylistSource>) => {
			for (const item of items) {
				if (pinnedUris.has(item.uri)) item.isPinned = true
				if (item.children) applyPinned(item.children)
			}
		}
		applyPinned(hierarchy)

		const albums: Array<PlaylistSource> = []
		try {
			const { items } = await getLibraryContents({
				limit: 100,
				sort: { field: 'ADDED', order: 'DESC' },
			})
			for (const item of items ?? []) {
				if (
					!item.uri ||
					(item.type !== 'album' && !item.uri.includes(':album:'))
				) {
					continue
				}

				albums.push({
					uri: item.uri,
					name: item.name,
					info: `Album by ${item.artists?.map((artist) => artist.name).join(', ') ?? 'Unknown'}`,
					coverUrl:
						firstNonempty(item.images?.[0]?.url, item.image?.url) ?? null,
					type: 'album',
					totalTracks: item.trackCount ?? item.tracks?.totalCount,
					isPinned: item.pinned,
				})
			}
		} catch (error) {
			console.warn('[BoxsMix] Internal Album fetch failed:', error)
		}
		return [...specialCollections, ...hierarchy, ...albums]
	} catch (error) {
		console.error('Failed to fetch user library:', error)
		return []
	}
}
