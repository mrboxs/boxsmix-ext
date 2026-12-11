import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import { parsePlayCount } from '../../spotify/metadata/binary.ts'
import { fetchMetadataWithTimeout, wait } from '../effects.ts'
import type { MetadataClient } from '../../spotify/metadata/types.ts'
import { CACHE_EXPIRE_PLAYCOUNTS } from './cache.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'

type PlayCountDependencies = {
	Spicetify: Pick<BoxsmixHost, 'URI' | 'GraphQL'>
	idb: LibraryMetadataCache
	setExtraColMem: SetColumnMetadata
	getMetadataClient: () => MetadataClient | null
	getPlayCountsForAlbum: (
		albumId: string,
		isCancelled?: () => boolean
	) => Promise<
		ReadonlyArray<{
			uri: string
			playcount: number | 'N/A'
			trackNumber?: number
			discNumber?: number
		}>
	>
}

export function createPlayCounts({
	Spicetify,
	idb,
	setExtraColMem,
	getMetadataClient,
	getPlayCountsForAlbum,
}: PlayCountDependencies) {
	async function setCachedPlayCount(trackId, playCount) {
		await idb.set('playCounts', trackId, playCount)
		setExtraColMem('playCounts', trackId, playCount)
	}

	async function fetchPlayCountsBatchNew(uris: ReadonlyArray<string>) {
		const client = getMetadataClient()
		if (!client) throw new Error('Metadata client not available')

		const validUris = uris.filter(
			(uri) => uri && uri.startsWith('spotify:track:')
		)
		if (validUris.length === 0) return new Map()

		const response = await fetchMetadataWithTimeout(client, {
			extensionQuery: [{ extensionKind: 185, entityUri: validUris }],
		})

		const results = new Map()
		const ext =
			response?.extension?.find((e) => e.extensionKind === 185) ||
			response?.extension?.[0]
		if (ext?.entityExtension) {
			ext.entityExtension.forEach((item) => {
				const status = item?.header?.statusCode
				if (status !== undefined && status !== 200) return
				if (item?.header?.isEmpty) return
				const rawVal = item?.extensionData?.value
				if (!rawVal) return
				const parsed = parsePlayCount(rawVal)
				if (parsed !== null && Number.isFinite(parsed) && parsed >= 0) {
					results.set(item.entityUri, parsed)
				}
			})
		}
		return results
	}

	async function getTrackDetailsWithPlayCount(
		track,
		retries = 3,
		retryDelay = 1000,
		skipBatchNew = false
	) {
		const trackId = track.trackId || track.id || track.track?.id
		const albumId = track.albumId || track.album?.id || track.track?.album?.id

		if (!trackId) return track

		const cachedCount = await idb.get(
			'playCounts',
			trackId,
			CACHE_EXPIRE_PLAYCOUNTS
		)

		if (
			cachedCount !== null &&
			cachedCount !== undefined &&
			cachedCount !== 'N/A'
		) {
			setExtraColMem('playCounts', trackId, cachedCount)
			return {
				...track,
				playCount: cachedCount,
				songTitle: track.songTitle || track.name,
				albumName:
					track.albumName ||
					track.album?.name ||
					track.track?.album?.name ||
					'Unknown Album',
				trackId: trackId,
				albumId: albumId,
				uri: track.uri || `spotify:track:${trackId}`,
				artistName: track.artistName,
				allArtists: track.allArtists,
			}
		}

		try {
			let playCount: number | string = 'N/A'
			let trackNumber =
				track.trackNumber ||
				track.track?.track_number ||
				track.track?.trackNumber ||
				0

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
					track.discNumber = foundTrack.discNumber || track.discNumber || 1
					if (playCount !== 'N/A') {
						await setCachedPlayCount(trackId, playCount)
					}
				}
			}

			if (
				(playCount === 'N/A' || playCount === undefined) &&
				Spicetify.GraphQL.Definitions.getTrack
			) {
				try {
					const res = await Spicetify.GraphQL.Request(
						Spicetify.GraphQL.Definitions.getTrack,
						{ uri: `spotify:track:${trackId}` }
					)
					if (res?.data?.trackUnion?.playcount) {
						const pc = parseInt(res.data.trackUnion.playcount, 10)
						if (!isNaN(pc)) {
							playCount = pc
							await setCachedPlayCount(trackId, playCount)
						}
					}
				} catch (e) {
					console.warn('[BoxsMix] GraphQL single playcount fallback failed', e)
				}
			}

			return {
				...track,
				trackNumber: trackNumber,
				discNumber: track.discNumber || 1,
				songTitle: track.songTitle || track.name,
				albumName:
					track.albumName ||
					track.album?.name ||
					track.track?.album?.name ||
					'Unknown Album',
				trackId: trackId,
				albumId: albumId,
				durationMs: track.durationMs || track.track?.duration_ms,
				playCount: playCount,
				uri: track.uri || `spotify:track:${trackId}`,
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

	async function enrichTracksWithPlayCounts(
		tracks,
		updateProgress: (progress: number) => void = () => {},
		isCancelled = () => false
	) {
		const tracksWithIds = tracks.map((t) => {
			const isLocal = Spicetify.URI.isLocal(t.uri)
			const id = isLocal
				? null
				: t.trackId ||
					t.id ||
					t.track?.id ||
					(t.uri ? t.uri.split(':')[2] : null)
			const albumId = isLocal
				? null
				: t.albumId || t.album?.id || t.track?.album?.id
			return { ...t, _tempId: id, _tempAlbumId: albumId, _isLocal: isLocal }
		})

		const trackIdsToCheck = [
			...new Set<ClientData>(
				tracksWithIds.map((t) => t._tempId).filter(Boolean)
			),
		]
		const cachedPlayCounts = await idb.getMany(
			'playCounts',
			trackIdsToCheck,
			CACHE_EXPIRE_PLAYCOUNTS
		)
		if (isCancelled()) return tracks

		const playCountMap = new Map()
		const missingUris = []
		const missingTracks = []

		tracksWithIds.forEach((track) => {
			if (!track._tempId) return
			const cachedVal = cachedPlayCounts.get(track._tempId)
			if (
				cachedVal !== undefined &&
				cachedVal !== null &&
				cachedVal !== 'N/A'
			) {
				playCountMap.set(track._tempId, cachedVal)
				setExtraColMem('playCounts', track._tempId, cachedVal)
			} else {
				missingUris.push(`spotify:track:${track._tempId}`)
				missingTracks.push(track)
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
				(track) => !playCountMap.has(track._tempId)
			)

			if (stillMissingTracks.length > 0) {
				const albumGroups = new Map()
				stillMissingTracks.forEach((track) => {
					if (track._tempAlbumId) {
						if (!albumGroups.has(track._tempAlbumId)) {
							albumGroups.set(track._tempAlbumId, [])
						}
						albumGroups.get(track._tempAlbumId).push(track)
					}
				})

				const uniqueAlbumIds = Array.from(albumGroups.keys())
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

					async function worker(queue) {
						while (queue.length > 0 && !isCancelled()) {
							const albumId = queue.shift()
							try {
								const albumTracks = await getPlayCountsForAlbum(
									albumId,
									isCancelled
								)

								albumTracks.forEach((t) => {
									const tId = t.uri.split(':')[2]
									if (t.playcount !== undefined && t.playcount !== 'N/A') {
										playCountMap.set(tId, t.playcount)
										setExtraColMem('playCounts', tId, t.playcount)
										idb.set('playCounts', tId, t.playcount)
									}
								})
							} catch (error) {
								console.error(`Failed to process album ${albumId}`, error)
							} finally {
								processedAlbums++
								if (totalAlbums > 0 && updateProgress) {
									updateProgress(
										Math.floor((processedAlbums / totalAlbums) * 100)
									)
								}
							}
						}
					}

					const queue = [...uniqueAlbumIds]
					const workers = Array(
						Math.min(CONCURRENCY_LIMIT, uniqueAlbumIds.length)
					)
						.fill(null)
						.map(() => worker(queue))
					await Promise.all(workers)
				}
			}

			if (isCancelled()) return tracks
			const finalMissingTracks = stillMissingTracks.filter(
				(track) => !playCountMap.has(track._tempId)
			)
			if (
				finalMissingTracks.length > 0 &&
				Spicetify.GraphQL.Definitions.getTrack
			) {
				const GQL_CONCURRENCY = 10
				const gqlQueue = [...finalMissingTracks]

				let currentIndex = 0
				async function gqlWorker() {
					const entriesToSave = []
					while (currentIndex < gqlQueue.length && !isCancelled()) {
						const track = gqlQueue[currentIndex++]
						const uri = `spotify:track:${track._tempId}`
						try {
							const res = await Spicetify.GraphQL.Request(
								Spicetify.GraphQL.Definitions.getTrack,
								{ uri }
							)
							if (res?.data?.trackUnion?.playcount) {
								const pc = parseInt(res.data.trackUnion.playcount, 10)
								if (!isNaN(pc)) {
									playCountMap.set(track._tempId, pc)
									setExtraColMem('playCounts', track._tempId, pc)
									entriesToSave.push({ key: track._tempId, val: pc })
								}
							}
						} catch (e) {}
					}
					if (idb.setMany && entriesToSave.length > 0) {
						await idb.setMany('playCounts', entriesToSave)
					}
				}

				const gqlWorkers = Array(
					Math.min(GQL_CONCURRENCY, finalMissingTracks.length)
				)
					.fill(null)
					.map(() => gqlWorker())
				await Promise.all(gqlWorkers)
			}
		} else {
			if (updateProgress) updateProgress(100)
		}

		const enrichedTracks = tracks.map((track) => {
			const isLocal = Spicetify.URI.isLocal(track.uri)
			const albumId = isLocal
				? null
				: track.albumId || track.album?.id || track.track?.album?.id
			const trackId = isLocal
				? null
				: track.trackId ||
					track.id ||
					track.track?.id ||
					(track.uri ? track.uri.split(':')[2] : null)
			const duration =
				track.durationMs ||
				track.durationMilis ||
				track.duration_ms ||
				track.track?.duration_ms ||
				0

			if (!trackId || isLocal) {
				return {
					...track,
					playCount: 'N/A',
					trackNumber: track.trackNumber || track.track_number || 0,
					discNumber: track.discNumber || track.disc_number || 1,
					songTitle: track.name || track.songTitle || 'Unknown Title',
					trackId: trackId,
					albumId: albumId,
					durationMs: duration,
					uri: track.uri || (trackId ? `spotify:track:${trackId}` : undefined),
				}
			}

			const playCount = playCountMap.has(trackId)
				? playCountMap.get(trackId)
				: 'N/A'

			const enrichedData = {
				trackNumber: track.trackNumber || track.track_number || 0,
				discNumber: track.discNumber || track.disc_number || 1,
				songTitle: track.songTitle || track.name,
				albumName:
					track.albumName ||
					track.album?.name ||
					track.track?.album?.name ||
					'Unknown Album',
				trackId: trackId,
				albumId: albumId,
				durationMs: duration,
				playcount: playCount,
				playCount: playCount,
				uri: track.uri || `spotify:track:${trackId}`,
				artistName: track.artistName || track.artists?.[0]?.name,
				allArtists:
					track.allArtists || track.artists?.map((a) => a.name).join(', '),
			}

			return { ...track, ...enrichedData }
		})

		return enrichedTracks
	}

	return {
		setCachedPlayCount,
		fetchPlayCountsBatchNew,
		getTrackDetailsWithPlayCount,
		enrichTracksWithPlayCounts,
	}
}
