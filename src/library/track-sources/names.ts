import type { BoxsmixHost } from '../../spotify/host.ts'
import { isRecord } from '../../spotify/storage.ts'
import type { Spicetify as SpicetifyAPI } from '../../types/spicetify.d.ts'
import { wait } from '../effects.ts'

const sortSuffixes = [
	'Unavailable',
	'PlayCount',
	'Popularity',
	'Monthly Listeners',
	'ReleaseDate',
	'True Date',
	'Artist & Date',
	'Artist & Release Date',
	'Shuffle',
	'Deduplicated',
	'AI Pick',
	'Energy Wave',
	'Color',
	'Genre Filter',
	'Custom Filter',
	'Dynamic',
	'Tempo',
	'Energy',
	'Danceability',
	'Valence',
	'Acousticness',
	'Instrumentalness',
	'Unliked',
	'Liked Only',
	'Liked',
	'Singles & EPs',
	'Singles',
	'Albums & EPs',
	'Albums, EPs & Singles',
	'Albums & Compilations',
	'Albums, EPs & Compilations',
	'Albums',
	'EPs',
	'Compilations',
	'Clean',
	'Cleaned',
	'Vibe Blend',
	'Workout',
	'Party',
	'Focus',
	'Chill',
	'Late Night Drive',
	'Morning Coffee',
	'Gaming',
	'Rainy',
	'Pre-Game',
]

const escapedSortSuffixes = sortSuffixes.map((suffix) =>
	suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
)
const sortSuffixPattern = new RegExp(
	`\\s*\\((?:${escapedSortSuffixes.join('|')})\\)\\s*`
)

export function stripSortSuffixes(name: string) {
	let cleaned = name
	while (sortSuffixPattern.test(cleaned)) {
		cleaned = cleaned.replace(sortSuffixPattern, '')
	}
	return cleaned
}

type ArtistProfile = { profile?: { name?: unknown } | null }
type ArtistOverview = { artistUnion?: ArtistProfile | null }
type AlbumDetails = {
	albumUnion?: {
		name?: unknown
		artists?: { items?: ReadonlyArray<ArtistProfile | null> | null } | null
	} | null
}

type SourceNamesDependencies = {
	Spicetify: {
		URI: Pick<BoxsmixHost['URI'], 'isArtist' | 'isAlbum' | 'isPlaylistV1OrV2'>
		GraphQL: {
			Definitions: Record<string, unknown>
			Request<Data>(
				definition: unknown,
				variables: Record<string, unknown>
			): Promise<SpicetifyAPI.GraphQL.Response<Data> | null | undefined>
		}
	}
	isLikedSongsPage: (uri: string) => boolean
	isLocalFilesPage: (uri: string) => boolean
	getPlaylistMetadata: (
		uri: string
	) => Promise<{ name?: unknown } | null | undefined>
}

const unknownArtist = 'Unknown Artist'

function nameOr(value: unknown, fallback: string) {
	return typeof value === 'string' && value ? value : fallback
}

export function createSourceNames({
	Spicetify,
	isLikedSongsPage,
	isLocalFilesPage,
	getPlaylistMetadata,
}: SourceNamesDependencies) {
	async function requestSource<Data>(
		definition: 'queryArtistOverview' | 'getAlbum',
		uri: string,
		variables: Record<string, unknown>
	) {
		const graphQL = Spicetify.GraphQL
		const response = await graphQL.Request<Data>(
			graphQL.Definitions[definition],
			{
				uri,
				locale: 'en',
				...variables,
			}
		)
		if (response == null) throw new Error(`Missing Spotify response for ${uri}`)
		return response.data
	}

	async function readSourceName(uri: string) {
		const { URI } = Spicetify
		let sourceName = 'Source'
		let artistName = unknownArtist
		if (URI.isArtist(uri)) {
			const data = await requestSource<ArtistOverview>(
				'queryArtistOverview',
				uri,
				{
					includePrerelease: false,
				}
			)
			sourceName = nameOr(data?.artistUnion?.profile?.name, unknownArtist)
		} else if (isLikedSongsPage(uri)) {
			sourceName = 'Liked Songs'
		} else if (isLocalFilesPage(uri)) {
			sourceName = 'Local Files'
		} else if (URI.isAlbum(uri)) {
			const data = await requestSource<AlbumDetails>('getAlbum', uri, {
				offset: 0,
				limit: 1,
			})
			const album = data?.albumUnion
			sourceName = nameOr(album?.name, 'Unknown Album')
			artistName = nameOr(
				album?.artists?.items?.[0]?.profile?.name,
				unknownArtist
			)
		} else if (URI.isPlaylistV1OrV2(uri)) {
			const metadata = await getPlaylistMetadata(uri)
			sourceName = nameOr(metadata?.name, 'Unknown Playlist')
		}
		return { sourceName, artistName }
	}

	async function fetchSourceNameAndArtist(uri?: string | null) {
		const fallback = { sourceName: 'Source', artistName: unknownArtist }
		if (!uri) return fallback

		const maxRetries = 3
		let delay = 1000
		for (let attempt = 0; attempt <= maxRetries; attempt++) {
			try {
				return await readSourceName(uri)
			} catch (error) {
				if (attempt === maxRetries) {
					console.warn(
						'Failed to fetch source name and artist for:',
						uri,
						error
					)
					break
				}
				const message = isRecord(error) && error.message ? error.message : error
				console.warn(
					`[BoxsMix] Fetch source name failed (Attempt ${attempt + 1}/${maxRetries}), retrying in ${delay}ms...`,
					message
				)
				await wait(delay)
				delay *= 2
			}
		}
		return fallback
	}

	async function fetchCleanSourceNameAndArtist(uri?: string | null) {
		const { sourceName, artistName } = await fetchSourceNameAndArtist(uri)
		return { sourceName: stripSortSuffixes(sourceName), artistName }
	}

	return { fetchSourceNameAndArtist, fetchCleanSourceNameAndArtist }
}
