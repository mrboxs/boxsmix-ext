import { wait } from '../effects.ts'
import { firstNonempty } from '../track-format.ts'
import type {
	ArtistTrack,
	DiscographyProgress,
	DiscographyTrackMetadata,
} from './tracks.ts'

type Release = {
	uri: string
	name?: string
	type?: string
	date?: { isoString?: string; year?: number }
}
type ReleaseGroup = { releases?: { items?: Array<Release> } }
type ReleasePage = { totalCount: number; items?: Array<ReleaseGroup> }
type PageQuery = { uri: string; offset: number; limit: number }
type SearchQuery = {
	searchTerm: string
	offset: number
	limit: number
	numberOfTopResults: number
	includePreReleases: boolean
}
type SearchTrack = {
	item?: {
		data?: {
			albumOfTrack?: { uri?: string; name?: string }
			artists?: { items?: Array<{ uri?: string }> }
		}
	}
}

export type ArtistCatalogMetadata = Pick<
	DiscographyTrackMetadata,
	'refreshTrackAlbumInfo'
> & {
	getCatalogArtistName: (uri: string) => Promise<string>
	getReleases: (query: PageQuery) => Promise<ReleasePage | undefined>
	getAppearances: (query: PageQuery) => Promise<ReleasePage | undefined>
	searchTracks: (query: SearchQuery) => Promise<Array<SearchTrack>>
	getAlbumTracks: (
		id: string,
		date: string | number | null | undefined,
		usePlaylistApi: boolean,
		name: string | undefined
	) => Promise<Array<ArtistTrack>>
}

type ReleaseMetadata = {
	type: string
	date?: string | number | null
	name?: string
}
type Releases = Map<string, ReleaseMetadata>

async function readReleasePages(
	uri: string,
	readPage: ArtistCatalogMetadata['getReleases'],
	visit: (group: ReleaseGroup) => void,
	onError?: (error: unknown) => void
) {
	const limit = 100
	let total = Infinity
	for (let offset = 0; offset < total; offset += limit) {
		try {
			const page = await readPage({ uri, offset, limit })
			if (!page) break
			total = page.totalCount
			page.items?.forEach(visit)
		} catch (error) {
			onError?.(error)
			break
		}
	}
}

function addAppearance(
	releases: Releases,
	uri: string,
	name: string | undefined
) {
	const id = uri.split(':')[2]
	if (!releases.has(id)) {
		releases.set(id, { type: 'appears_on', date: null, name })
	}
}

async function searchForAppearances(
	artistName: string,
	artistId: string,
	releases: Releases,
	searchTracks: ArtistCatalogMetadata['searchTracks']
) {
	if (artistName.toLowerCase() === 'various artists') return
	const timeSlices = ['0-1989', '1990-1999']
	const currentYear = new Date().getFullYear()
	for (let year = 2000; year <= currentYear + 1; year++) {
		timeSlices.push(String(year))
	}
	const safeName = artistName.replace(/"/g, '\\"')
	const batchSize = 30
	for (let start = 0; start < timeSlices.length; start += batchSize) {
		await Promise.all(
			timeSlices.slice(start, start + batchSize).map(async (slice) => {
				const limit = 50
				for (let offset = 0; offset < 1000; offset += limit) {
					try {
						const tracks = await searchTracks({
							searchTerm: `artist:"${safeName}" year:${slice}`,
							offset,
							limit,
							numberOfTopResults: limit,
							includePreReleases: false,
						})
						for (const node of tracks) {
							const track = node.item?.data
							const album = track?.albumOfTrack
							if (
								album?.uri &&
								track?.artists?.items?.some((artist) =>
									artist.uri?.includes(artistId)
								)
							) {
								addAppearance(releases, album.uri, album.name)
							}
						}
						if (tracks.length < limit) break
					} catch {
						break
					}
				}
			})
		)
		await wait(50)
	}
}

export async function readArtistCatalog(
	artistUri: string,
	metadata: Omit<ArtistCatalogMetadata, 'refreshTrackAlbumInfo'>,
	progress?: DiscographyProgress
) {
	const artistName = await metadata.getCatalogArtistName(artistUri)
	const artistId = artistUri.split(':')[2]
	const releases: Releases = new Map()
	await Promise.all([
		readReleasePages(
			artistUri,
			metadata.getReleases,
			(group) => {
				for (const release of group.releases?.items ?? []) {
					releases.set(release.uri.split(':')[2], {
						type: firstNonempty(release.type) ?? 'album',
						date: firstNonempty<string | number>(
							release.date?.isoString,
							release.date?.year
						),
						name: release.name,
					})
				}
			},
			(error) => console.warn('fetchAlbumIdsGQL failed', error)
		),
		readReleasePages(artistUri, metadata.getAppearances, (group) => {
			const release = group.releases?.items?.[0]
			if (release) addAppearance(releases, release.uri, release.name)
		}),
	])
	const search = searchForAppearances(
		artistName,
		artistId,
		releases,
		metadata.searchTracks
	)

	const tracks: Array<ArtistTrack> = []
	let usePlaylistApi = false
	let fetchedAlbums = 0
	async function readRelease(
		[id, release]: [string, ReleaseMetadata],
		usePlaylistApiForRelease: boolean
	) {
		try {
			const album = await metadata.getAlbumTracks(
				id,
				release.date,
				usePlaylistApiForRelease,
				release.name
			)
			const artistTracks = album
				.filter((track) =>
					track.artistUris?.some((uri) => uri?.includes(artistId))
				)
				.map((track) => ({
					...track,
					album_type: release.type,
					_isAppearsOn: release.type === 'appears_on',
				}))
			return { artistTracks, trackCount: album.length }
		} finally {
			fetchedAlbums++
			progress?.(`Rel. ${fetchedAlbums}`)
		}
	}

	async function readReleases(entries: Array<[string, ReleaseMetadata]>) {
		if (entries.length === 0) return
		if (entries.length > 1000) usePlaylistApi = true
		const batchSize = 50
		let start = 0
		if (!usePlaylistApi) {
			const sample = entries.slice(0, batchSize)
			const results = await Promise.all(
				sample.map((entry) => readRelease(entry, false))
			)
			let sampledTrackCount = 0
			for (const { artistTracks, trackCount } of results) {
				tracks.push(...artistTracks)
				sampledTrackCount += trackCount
			}
			start = sample.length
			usePlaylistApi =
				(sampledTrackCount / sample.length) * entries.length > 12000
		}
		if (usePlaylistApi) {
			let index = start
			const worker = async () => {
				while (index < entries.length) {
					const entry = entries[index++]
					try {
						const { artistTracks } = await readRelease(entry, true)
						tracks.push(...artistTracks)
					} catch (error) {
						console.warn(
							`[BoxsMix] Failed to process album ${entry[0]} in queue`,
							error
						)
					}
				}
			}
			await Promise.all(
				Array.from({ length: Math.min(30, entries.length - start) }, worker)
			)
		} else {
			for (let index = start; index < entries.length; index += batchSize) {
				const results = await Promise.all(
					entries
						.slice(index, index + batchSize)
						.map((entry) => readRelease(entry, false))
				)
				for (const { artistTracks } of results) tracks.push(...artistTracks)
			}
		}
	}

	const initial = new Set(releases.keys())
	await readReleases([...releases])
	await search
	await readReleases([...releases].filter(([id]) => !initial.has(id)))
	return tracks
}

export async function getArtistCatalogTracks(
	artistUri: string,
	metadata: ArtistCatalogMetadata,
	progress?: DiscographyProgress
) {
	try {
		const tracks = (await readArtistCatalog(artistUri, metadata, progress)).map(
			(track) => {
				if (track.track?.album) track.track.album.album_type = track.album_type
				return { ...track, albumType: track.album_type }
			}
		)
		progress?.('Checking...')
		const refreshed = await metadata.refreshTrackAlbumInfo(
			tracks,
			() => undefined
		)
		const unique = new Map<string, ArtistTrack>()
		const albumName = (track: ArtistTrack) =>
			firstNonempty(
				track.trueAlbumName,
				track.albumName,
				track.track?.album?.name
			) ?? ''
		for (const track of refreshed) {
			const existing = unique.get(track.uri)
			if (!existing || albumName(track).length < albumName(existing).length) {
				unique.set(track.uri, track)
			}
		}
		return [...unique.values()]
	} catch (error) {
		console.error('Error fetching artist tracks:', error)
		throw error
	}
}
