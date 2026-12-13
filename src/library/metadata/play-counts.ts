import type { BoxsmixHost } from '../../spotify/host.ts'
import { parsePlayCount } from '../../spotify/metadata/binary.ts'
import type {
	MetadataClient,
	MetadataGraphQL,
} from '../../spotify/metadata/types.ts'
import type { ProgressCallback } from '../batch.ts'
import { fetchMetadataWithTimeout, wait } from '../effects.ts'
import type { ColumnTrack } from '../extra-columns/dependencies.ts'
import { firstNonempty } from '../track-format.ts'
import { CACHE_EXPIRE_PLAYCOUNTS } from './cache.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'
import { getMetadataItems, hasMetadataEntity } from './core.ts'
import type { TrackCacheData } from './track-utils.ts'

type PlayCount = number | 'N/A'
type PlayCountTrack = Pick<
	ColumnTrack,
	| 'trackId'
	| 'id'
	| 'albumId'
	| 'albumName'
	| 'name'
	| 'songTitle'
	| 'artistName'
	| 'allArtists'
	| 'trackNumber'
	| 'discNumber'
	| 'durationMs'
	| 'durationMilis'
	| 'artists'
	| 'playCount'
	| 'track'
> & {
	uri?: string | null
	album?: TrackCacheData['album']
	track_number?: number
	disc_number?: number
	duration_ms?: number
}
type PlayCountQueryData = {
	trackUnion?: { playcount?: string | number | null } | null
}
type PlayCountEntry = { key: string; val: PlayCount }

type PlayCountDependencies = {
	Spicetify: Pick<BoxsmixHost, 'URI'> & { GraphQL: MetadataGraphQL }
	idb: Pick<LibraryMetadataCache, 'get' | 'getMany' | 'set'> &
		Partial<Pick<LibraryMetadataCache, 'setMany'>>
	setExtraColMem: SetColumnMetadata
	getMetadataClient: () => MetadataClient | null
	getPlayCountsForAlbum: (
		albumId: string,
		isCancelled?: () => boolean
	) => Promise<
		ReadonlyArray<{
			uri: string
			playcount: PlayCount
			trackNumber?: number
			discNumber?: number
		}>
	>
}

export async function requestTrackPlayCount(
	graphQL: MetadataGraphQL,
	uri: string
) {
	const res = await graphQL.Request<PlayCountQueryData>(
		graphQL.Definitions.getTrack,
		{ uri }
	)
	const raw = res?.data?.trackUnion?.playcount
	const count = parseInt(String(raw), 10)
	return Number.isNaN(count) ? undefined : count
}

export function createPlayCounts({
	Spicetify,
	idb,
	setExtraColMem,
	getMetadataClient,
	getPlayCountsForAlbum,
}: PlayCountDependencies) {
	async function setCachedPlayCount(trackId: string, playCount: PlayCount) {
		await idb.set('playCounts', trackId, playCount)
		setExtraColMem('playCounts', trackId, playCount)
	}

	async function fetchPlayCountsBatchNew(uris: ReadonlyArray<string>) {
		const client = getMetadataClient()
		if (!client) throw new Error('Metadata client not available')

		const validUris = uris.filter((uri) =>
			uri ? uri.startsWith('spotify:track:') : false
		)
		const results = new Map<string, number>()
		if (validUris.length === 0) return results

		const response = await fetchMetadataWithTimeout(client, {
			extensionQuery: [{ extensionKind: 185, entityUri: validUris }],
		})

		for (const item of getMetadataItems(response, 185)) {
			if (!hasMetadataEntity(item)) continue
			const parsed = parsePlayCount(item.extensionData.value)
			if (parsed !== null && Number.isFinite(parsed) && parsed >= 0) {
				results.set(item.entityUri, parsed)
			}
		}
		return results
	}

	async function getTrackDetailsWithPlayCount<Track extends PlayCountTrack>(
		track: Track,
		retries = 3,
		retryDelay = 1000,
		skipBatchNew = false
	): Promise<
		Omit<Track, 'playCount'> & { playCount?: PlayCountTrack['playCount'] }
	> {
		const nested = track.track as TrackCacheData | null | undefined
		const trackId = firstNonempty(track.trackId, track.id, nested?.id)
		const albumId =
			firstNonempty(track.albumId, track.album?.id) ?? nested?.album?.id

		if (!trackId) return track

		const cachedCount = await idb.get(
			'playCounts',
			trackId,
			CACHE_EXPIRE_PLAYCOUNTS
		)

		if (cachedCount != null && cachedCount !== 'N/A') {
			setExtraColMem('playCounts', trackId, cachedCount)
			return {
				...track,
				playCount: cachedCount,
				songTitle: firstNonempty(track.songTitle) ?? track.name,
				albumName:
					firstNonempty(
						track.albumName,
						track.album?.name,
						nested?.album?.name
					) ?? 'Unknown Album',
				trackId: trackId,
				albumId: albumId,
				uri: firstNonempty(track.uri) ?? `spotify:track:${trackId}`,
				artistName: track.artistName,
				allArtists: track.allArtists,
			}
		}

		try {
			let playCount: PlayCount = 'N/A'
			let trackNumber: ColumnTrack['trackNumber'] =
				firstNonempty(
					track.trackNumber,
					nested?.track_number,
					nested?.trackNumber
				) ?? 0

			if (!skipBatchNew) {
				try {
					const resMap = await fetchPlayCountsBatchNew([
						`spotify:track:${trackId}`,
					])
					const pc = resMap.get(`spotify:track:${trackId}`)
					if (pc !== undefined) {
						playCount = pc
						await setCachedPlayCount(trackId, playCount)
					}
				} catch (e) {
					console.warn(
						'[BoxsMix] New playcount fetch failed for single track',
						e
					)
				}
			}

			if (playCount === 'N/A' && albumId) {
				const albumTracksWithPlayCounts = await getPlayCountsForAlbum(albumId)
				const foundTrack = albumTracksWithPlayCounts.find(
					(albumTrack) => albumTrack.uri === `spotify:track:${trackId}`
				)

				if (foundTrack) {
					playCount = foundTrack.playcount
					trackNumber = foundTrack.trackNumber
					track.discNumber =
						firstNonempty(foundTrack.discNumber, track.discNumber) ?? 1
					if (playCount !== 'N/A') {
						await setCachedPlayCount(trackId, playCount)
					}
				}
			}

			if (playCount === 'N/A' && Spicetify.GraphQL.Definitions.getTrack) {
				try {
					const pc = await requestTrackPlayCount(
						Spicetify.GraphQL,
						`spotify:track:${trackId}`
					)
					if (pc !== undefined) {
						playCount = pc
						await setCachedPlayCount(trackId, playCount)
					}
				} catch (e) {
					console.warn('[BoxsMix] GraphQL single playcount fallback failed', e)
				}
			}

			return {
				...track,
				trackNumber: trackNumber,
				discNumber: firstNonempty(track.discNumber) ?? 1,
				songTitle: firstNonempty(track.songTitle) ?? track.name,
				albumName:
					firstNonempty(
						track.albumName,
						track.album?.name,
						nested?.album?.name
					) ?? 'Unknown Album',
				trackId: trackId,
				albumId: albumId,
				durationMs: firstNonempty(track.durationMs) ?? nested?.duration_ms,
				playCount: playCount,
				uri: firstNonempty(track.uri) ?? `spotify:track:${trackId}`,
				artistName: track.artistName,
				allArtists: track.allArtists,
			}
		} catch (error) {
			console.error(`Error getting details for track ${track.name}:`, error)
			if (retries > 0) {
				await wait(retryDelay)
				return getTrackDetailsWithPlayCount(track, retries - 1, retryDelay * 2)
			}
			return { ...track, playCount: 'N/A' }
		}
	}

	function getTrackIds(track: PlayCountTrack) {
		const nested = track.track as TrackCacheData | null | undefined
		if (track.uri && Spicetify.URI.isLocal(track.uri)) {
			return { id: null, albumId: null, nested }
		}
		const id =
			firstNonempty(track.trackId, track.id, nested?.id) ??
			(track.uri ? track.uri.split(':')[2] : null)
		const albumId =
			firstNonempty(track.albumId, track.album?.id) ?? nested?.album?.id
		return { id, albumId, nested }
	}

	async function enrichTracksWithPlayCounts<Track extends PlayCountTrack>(
		tracks: Array<Track>,
		updateProgress?: ProgressCallback | null,
		isCancelled = () => false
	) {
		const tracksWithIds = tracks.map(getTrackIds)

		const trackIdsToCheck = [
			...new Set(
				tracksWithIds.map((t) => t.id).filter((id): id is string => Boolean(id))
			),
		]
		const cachedPlayCounts = await idb.getMany(
			'playCounts',
			trackIdsToCheck,
			CACHE_EXPIRE_PLAYCOUNTS
		)
		if (isCancelled()) return tracks

		const playCountMap = new Map<string, number>()
		const missingUris: Array<string> = []
		const missingTracks: Array<{
			id: string
			albumId: string | null | undefined
		}> = []

		tracksWithIds.forEach(({ id, albumId }) => {
			if (!id) return
			const cachedVal = cachedPlayCounts.get(id)
			if (cachedVal != null && cachedVal !== 'N/A') {
				playCountMap.set(id, cachedVal)
				setExtraColMem('playCounts', id, cachedVal)
			} else {
				missingUris.push(`spotify:track:${id}`)
				missingTracks.push({ id, albumId })
			}
		})

		const uniqueMissingUris = [...new Set(missingUris)]

		if (uniqueMissingUris.length > 0) {
			try {
				const BATCH_SIZE = 3000
				const DELAY = 100
				let processedTracks = 0

				for (let i = 0; i < uniqueMissingUris.length; i += BATCH_SIZE) {
					if (isCancelled()) return tracks
					const batch = uniqueMissingUris.slice(i, i + BATCH_SIZE)
					const batchResults = await fetchPlayCountsBatchNew(batch)
					const entriesToSave = []

					for (const [uri, count] of batchResults.entries()) {
						const tId = uri.split(':')[2]
						playCountMap.set(tId, count)
						setExtraColMem('playCounts', tId, count)
						entriesToSave.push({ key: tId, val: count })
					}

					if (idb.setMany && entriesToSave.length > 0) {
						await idb.setMany('playCounts', entriesToSave)
					}
					if (isCancelled()) return tracks

					processedTracks += batch.length
					if (updateProgress) {
						updateProgress(
							Math.floor((processedTracks / uniqueMissingUris.length) * 100)
						)
					}

					if (i + BATCH_SIZE < uniqueMissingUris.length) {
						await wait(DELAY)
					}
				}
			} catch (e) {
				console.warn(
					'[BoxsMix] New playcount fetch method failed, falling back to album parsing',
					e
				)
			}

			if (isCancelled()) return tracks
			const stillMissingTracks = missingTracks.filter(
				({ id }) => !playCountMap.has(id)
			)

			if (stillMissingTracks.length > 0) {
				const uniqueAlbumIds = [
					...new Set(
						stillMissingTracks
							.map(({ albumId }) => albumId)
							.filter((id): id is string => Boolean(id))
					),
				]
				if (uniqueAlbumIds.length > 0) {
					let processedAlbums = 0
					const totalAlbums = uniqueAlbumIds.length

					let CONCURRENCY_LIMIT = 6
					if (totalAlbums <= 50) {
						CONCURRENCY_LIMIT = 15
					} else if (totalAlbums <= 400) {
						CONCURRENCY_LIMIT = 10
					} else if (totalAlbums <= 1000) {
						CONCURRENCY_LIMIT = 8
					}

					let currentIndex = 0
					async function worker() {
						while (currentIndex < uniqueAlbumIds.length && !isCancelled()) {
							const albumId = uniqueAlbumIds[currentIndex++]
							try {
								const albumTracks = await getPlayCountsForAlbum(
									albumId,
									isCancelled
								)

								albumTracks.forEach((t) => {
									const tId = t.uri.split(':')[2]
									if (typeof t.playcount === 'number') {
										playCountMap.set(tId, t.playcount)
										setExtraColMem('playCounts', tId, t.playcount)
										void idb.set('playCounts', tId, t.playcount)
									}
								})
							} catch (error) {
								console.error(`Failed to process album ${albumId}`, error)
							} finally {
								processedAlbums++
								updateProgress?.(
									Math.floor((processedAlbums / totalAlbums) * 100)
								)
							}
						}
					}

					const workers = Array.from(
						{ length: Math.min(CONCURRENCY_LIMIT, uniqueAlbumIds.length) },
						worker
					)
					await Promise.all(workers)
				}
			}

			if (isCancelled()) return tracks
			const finalMissingTracks = stillMissingTracks.filter(
				({ id }) => !playCountMap.has(id)
			)
			if (
				finalMissingTracks.length > 0 &&
				Spicetify.GraphQL.Definitions.getTrack
			) {
				const GQL_CONCURRENCY = 10
				const gqlQueue = [...finalMissingTracks]

				let currentIndex = 0
				async function gqlWorker() {
					const entriesToSave: Array<PlayCountEntry> = []
					while (currentIndex < gqlQueue.length && !isCancelled()) {
						const { id } = gqlQueue[currentIndex++]
						const uri = `spotify:track:${id}`
						try {
							const pc = await requestTrackPlayCount(Spicetify.GraphQL, uri)
							if (pc !== undefined) {
								playCountMap.set(id, pc)
								setExtraColMem('playCounts', id, pc)
								entriesToSave.push({ key: id, val: pc })
							}
						} catch {}
					}
					if (idb.setMany && entriesToSave.length > 0) {
						await idb.setMany('playCounts', entriesToSave)
					}
				}

				const gqlWorkers = Array.from(
					{ length: Math.min(GQL_CONCURRENCY, finalMissingTracks.length) },
					gqlWorker
				)
				await Promise.all(gqlWorkers)
			}
		} else {
			updateProgress?.(100)
		}

		return tracks.map((track) => {
			const { id: trackId, albumId, nested } = getTrackIds(track)
			const duration =
				firstNonempty(
					track.durationMs,
					track.durationMilis,
					track.duration_ms,
					nested?.duration_ms
				) ?? 0

			if (!trackId) {
				return {
					...track,
					playCount: 'N/A' as const,
					trackNumber:
						firstNonempty(track.trackNumber, track.track_number) ?? 0,
					discNumber: firstNonempty(track.discNumber, track.disc_number) ?? 1,
					songTitle:
						firstNonempty(track.name, track.songTitle) ?? 'Unknown Title',
					trackId: trackId,
					albumId: albumId,
					durationMs: duration,
					uri: firstNonempty(track.uri),
				}
			}

			const playCount = playCountMap.get(trackId) ?? 'N/A'

			const enrichedData = {
				trackNumber: firstNonempty(track.trackNumber, track.track_number) ?? 0,
				discNumber: firstNonempty(track.discNumber, track.disc_number) ?? 1,
				songTitle: firstNonempty(track.songTitle) ?? track.name,
				albumName:
					firstNonempty(
						track.albumName,
						track.album?.name,
						nested?.album?.name
					) ?? 'Unknown Album',
				trackId: trackId,
				albumId: albumId,
				durationMs: duration,
				playcount: playCount,
				playCount: playCount,
				uri: firstNonempty(track.uri) ?? `spotify:track:${trackId}`,
				artistName: firstNonempty(track.artistName) ?? track.artists?.[0]?.name,
				allArtists:
					firstNonempty(track.allArtists) ??
					track.artists?.map((a) => a.name).join(', '),
			}

			return { ...track, ...enrichedData }
		})
	}

	return {
		setCachedPlayCount,
		fetchPlayCountsBatchNew,
		getTrackDetailsWithPlayCount,
		enrichTracksWithPlayCounts,
	}
}
