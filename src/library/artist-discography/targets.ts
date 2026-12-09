import type { createPlaylistContents } from '../../spotify/playlist-contents.ts'
import { firstNonempty } from '../track-format.ts'
import { ARTIST_DISCOGRAPHY_MAP_KEY } from './settings.ts'
import type { DiscographyStorage } from './settings.ts'

type RootlistItem = { uri: string; type: string; items?: Array<RootlistItem> }

export type DiscographyPlaylistLookup = {
	getUser: () => Promise<{ username: string }>
	getRootlistItems: () => Promise<Array<RootlistItem>>
	getFastMetadata: ReturnType<typeof createPlaylistContents>['getFastMetadata']
}

export type DiscographyPlaylist = {
	uri: string
	name: string
	images?: Array<{ url?: string }>
	trackCount?: number
}

export type DiscographyTargetChoice =
	| { action: 'cancel' | 'createNew' }
	| { action: 'replace'; uri: string }

function readMappings(storage: DiscographyStorage) {
	const mappings = new Map<string, Array<string>>()
	try {
		const parsed: unknown = JSON.parse(
			storage.getItem(ARTIST_DISCOGRAPHY_MAP_KEY) ?? '{}'
		)
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			for (const [artist, uris] of Object.entries(parsed)) {
				if (Array.isArray(uris)) {
					mappings.set(
						artist,
						uris.filter((uri): uri is string => typeof uri === 'string')
					)
				}
			}
		}
	} catch {
		return mappings
	}
	return mappings
}

async function getOwnedPlaylists(lookup: DiscographyPlaylistLookup) {
	const { username } = await lookup.getUser()
	const uris: Array<string> = []
	const traverse = (items: Array<RootlistItem>) => {
		for (const item of items) {
			if (item.type === 'playlist') uris.push(item.uri)
			else if (item.type === 'folder' && item.items) traverse(item.items)
		}
	}
	traverse(await lookup.getRootlistItems())

	const owned: Array<DiscographyPlaylist> = []
	const batchSize = 100
	for (let offset = 0; offset < uris.length; offset += batchSize) {
		const results = await Promise.all(
			uris.slice(offset, offset + batchSize).map(async (uri) => {
				try {
					const metadata = await lookup.getFastMetadata(uri)
					if (
						metadata?.owner &&
						(metadata.owner.username === username ||
							metadata.owner.uri?.includes(username))
					) {
						return {
							uri,
							name: metadata.name,
							images: metadata.images,
							trackCount: metadata.totalLength,
						}
					}
				} catch {
					return null
				}
				return null
			})
		)
		for (const playlist of results) {
			if (playlist) owned.push(playlist)
		}
	}
	return owned
}

export function createDiscographyTargets(
	storage: DiscographyStorage,
	lookup: DiscographyPlaylistLookup
) {
	return {
		async findRelatedPlaylists(artistUri: string, artistName: string) {
			const owned = await getOwnedPlaylists(lookup)
			const mappedUris = readMappings(storage).get(artistUri) ?? []
			const name = artistName.toLowerCase()
			const mapped = owned.filter((playlist) =>
				mappedUris.includes(playlist.uri)
			)
			mapped.sort(
				(a, b) => mappedUris.indexOf(a.uri) - mappedUris.indexOf(b.uri)
			)
			const possible = owned.filter(
				(playlist) =>
					!mappedUris.includes(playlist.uri) &&
					firstNonempty(playlist.name)?.toLowerCase().includes(name)
			)
			return { mapped, possible }
		},
		recordPlaylist(artistUri: string, playlistUri: string) {
			const mappings = readMappings(storage)
			const prior = mappings.get(artistUri) ?? []
			mappings.set(artistUri, [
				playlistUri,
				...prior.filter((uri) => uri !== playlistUri),
			])
			storage.setItem(
				ARTIST_DISCOGRAPHY_MAP_KEY,
				JSON.stringify(Object.fromEntries(mappings))
			)
		},
	}
}
