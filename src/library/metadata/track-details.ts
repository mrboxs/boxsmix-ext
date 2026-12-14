import type { BoxsmixHost } from '../../spotify/host.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import type { ProgressCallback } from '../batch.ts'
import { wait } from '../effects.ts'
import type { ColumnDate } from '../extra-columns/dependencies.ts'
import { firstNonempty } from '../track-format.ts'
import { CACHE_EXPIRE_METADATA } from './cache.ts'
import type { SetColumnMetadata } from './cache.ts'
import type { createCoreMetadata } from './core.ts'
import { mergeTrackCacheData } from './track-utils.ts'
import type { TrackCacheData } from './track-utils.ts'

type TrackForDetails = Pick<
	TrackCacheData,
	'id' | 'albumType' | 'releaseDate' | 'popularity' | 'explicit'
> & {
	uri: string
	trackId?: string | null
	album_type?: string | null
	albumName?: string | null
	track?: unknown
	_hasAccurateType?: boolean
}
type AlbumInfoFields = Pick<
	TrackForDetails,
	'releaseDate' | '_hasAccurateType'
> & { albumType: string; album_type: string }
type PopularityFields = Pick<
	TrackForDetails,
	'popularity' | 'releaseDate' | 'albumName' | 'explicit'
>
type CoreBatch = Awaited<
	ReturnType<ReturnType<typeof createCoreMetadata>['fetchCoreMetadataBatch']>
>
type HttpTrackMetadata = Awaited<
	ReturnType<
		ReturnType<
			typeof createSpotifyMetadataClient
		>['fetchInternalTrackMetadataHttp']
	>
>

type TrackDetailsDependencies = {
	Spicetify: Pick<BoxsmixHost, 'URI'>
	idb: Parameters<typeof createCoreMetadata>[0]['idb']
	setExtraColMem: SetColumnMetadata
} & Pick<ReturnType<typeof createCoreMetadata>, 'fetchCoreMetadataBatch'> &
	Pick<
		ReturnType<typeof createSpotifyMetadataClient>,
		'fetchInternalTrackMetadataHttp'
	>

export function createTrackDetails({
	Spicetify,
	idb,
	setExtraColMem,
	fetchCoreMetadataBatch,
	fetchInternalTrackMetadataHttp,
}: TrackDetailsDependencies) {
	async function getLikedIsrcsSet(
		likedSongs: ReadonlyArray<{ uri: string }>,
		updateProgress?: (progress: string) => void
	) {
		const likedTrackIds = likedSongs
			.map((s) => (Spicetify.URI.isLocal(s.uri) ? null : s.uri.split(':')[2]))
			.filter((id): id is string => Boolean(id))
		const cachedLikedMetadata = await idb.getMany(
			'trackMetadata',
			likedTrackIds,
			CACHE_EXPIRE_METADATA
		)
		const likedIsrcSet = new Set<string>()
		const missingLikedIds: Array<string> = []

		likedTrackIds.forEach((id) => {
			const meta = cachedLikedMetadata.get(id)
			if (meta?.external_ids?.isrc) {
				likedIsrcSet.add(meta.external_ids.isrc)
			} else {
				missingLikedIds.push(id)
			}
		})

		if (missingLikedIds.length > 0) {
			let processed = 0
			for (let i = 0; i < missingLikedIds.length; i += 1000) {
				const batchIds = missingLikedIds.slice(i, i + 1000)
				const batchUris = batchIds.map((id) => `spotify:track:${id}`)
				try {
					const res = await fetchCoreMetadataBatch(batchUris)
					res.forEach((val) => {
						if (val.isrc) {
							likedIsrcSet.add(val.isrc)
						}
					})
				} catch {}
				processed += batchIds.length
				updateProgress?.(
					`Liked ISRCs ${Math.floor((processed / missingLikedIds.length) * 100)}%`
				)
			}
		}
		return likedIsrcSet
	}

	async function refreshTrackAlbumInfo<Track extends TrackForDetails>(
		tracks: Array<Track>,
		updateProgress?: ProgressCallback
	): Promise<Array<Omit<Track, keyof AlbumInfoFields> & AlbumInfoFields>> {
		const validUris: Array<string> = []
		const uniqueIds = new Set<string>()

		tracks.forEach((t) => {
			if (!Spicetify.URI.isLocal(t.uri) && t.uri.startsWith('spotify:track:')) {
				const nested = t.track as TrackCacheData | null | undefined
				const id = firstNonempty(t.id, nested?.id) ?? t.uri.split(':')[2]
				if (!uniqueIds.has(id)) {
					uniqueIds.add(id)
					validUris.push(t.uri)
				}
			}
		})

		let fetchedData: CoreBatch = new Map()
		if (validUris.length > 0) {
			try {
				fetchedData = await fetchCoreMetadataBatch(validUris)
			} catch (e) {
				console.warn(
					'[BoxsMix] Fast batch metadata fetch failed in refreshTrackAlbumInfo',
					e
				)
			}
		}

		updateProgress?.(100)

		return tracks.map((track) => {
			const nested = track.track as TrackCacheData | null | undefined
			if (
				Spicetify.URI.isLocal(track.uri) ||
				!track.uri.startsWith('spotify:track:')
			) {
				const result = Object.assign(track, {
					albumType: 'album',
					album_type: 'album',
				})
				if (nested?.album) nested.album.album_type = 'album'
				return result
			}

			const fallbackType =
				firstNonempty(
					track.albumType,
					track.album_type,
					nested?.album?.album_type
				) ?? 'album'
			const meta = fetchedData.get(track.uri)
			if (meta) {
				const albumType = meta.hasExplicitAlbumType
					? meta.albumType
					: fallbackType
				const result = {
					...track,
					albumType,
					album_type: albumType,
					...(meta.hasExplicitAlbumType && { _hasAccurateType: true }),
				}

				if (nested?.album) {
					nested.album.album_type = albumType
				}

				if (meta.releaseDate) {
					if (
						!result.releaseDate ||
						(typeof meta.releaseDate === 'string' &&
							typeof result.releaseDate === 'string' &&
							meta.releaseDate.length >= result.releaseDate.length)
					) {
						result.releaseDate = meta.releaseDate
						if (nested?.album) {
							nested.album.release_date = meta.releaseDate
						}
					}
				}

				if (meta.isrc) {
					const innerTrack = nested ?? {}
					if (!nested) result.track = innerTrack
					innerTrack.external_ids ??= {}
					innerTrack.external_ids.isrc = meta.isrc
				}

				return result
			}

			const result = Object.assign(track, {
				albumType: fallbackType,
				album_type: fallbackType,
			})
			if (nested?.album) nested.album.album_type = fallbackType
			return result
		})
	}

	async function fetchPopularityForMultipleTracks<
		Track extends TrackForDetails,
	>(
		tracks: Array<Track>,
		updateProgress?: ProgressCallback | null,
		totalProgressSteps = 1,
		skipNetworkForIds: ReadonlySet<string> = new Set(),
		isCancelled = () => false
	): Promise<Array<Omit<Track, keyof PopularityFields> & PopularityFields>> {
		const trackIds = tracks
			.map((track) => {
				if (Spicetify.URI.isLocal(track.uri)) return null
				return (
					firstNonempty(track.trackId) ??
					(track.uri ? track.uri.split(':')[2] : null)
				)
			})
			.filter((id): id is string => Boolean(id))
		const uniqueTrackIds = [...new Set(trackIds)]

		const cachedMetadata = await idb.getMany(
			'trackMetadata',
			uniqueTrackIds,
			CACHE_EXPIRE_METADATA
		)
		if (isCancelled()) return tracks

		const missingIds = uniqueTrackIds.filter((id) => {
			const meta = cachedMetadata.get(id)
			if (meta?.popularity != null) {
				setExtraColMem('popularity', id, meta.popularity)
				return false
			}
			return true
		})

		let tracksProcessed = 0
		let failedCount = 0
		const fallbackIds: Array<string> = []

		if (missingIds.length > 0 && !isCancelled()) {
			try {
				const coreMap = await fetchCoreMetadataBatch(
					missingIds.map((id) => `spotify:track:${id}`),
					{
						isCancelled,
						onProgress: (pct) => {
							updateProgress?.(Math.round((pct * 0.9) / totalProgressSteps))
						},
					}
				)
				for (const id of missingIds) {
					const uri = `spotify:track:${id}`
					const meta = coreMap.get(uri)
					if (meta?.popularity != null) {
						const existing = cachedMetadata.get(id)
						const merged = mergeTrackCacheData(
							existing,
							meta,
							Boolean(meta.hasExplicitAlbumType)
						)
						cachedMetadata.set(id, merged)
						tracksProcessed++
					} else if (!skipNetworkForIds.has(id)) {
						fallbackIds.push(id)
					}
				}
			} catch (e) {
				console.warn(
					'[BoxsMix] Batch extKind 10 popularity fetch failed, falling back to HTTP',
					e
				)
				for (const id of missingIds) {
					if (!skipNetworkForIds.has(id)) fallbackIds.push(id)
				}
			}
		}

		const processInternalItem = async (id: string) => {
			let data: HttpTrackMetadata = null
			const maxRetries = 3
			let delay = 800

			for (let attempt = 0; attempt <= maxRetries; attempt++) {
				if (isCancelled()) return null
				const statusOut = { status: 0 }
				data = await fetchInternalTrackMetadataHttp(id, statusOut)
				if (isCancelled()) return null
				if (statusOut.status === 404) break

				if (data && data.popularity == null && attempt < maxRetries) {
					data = null
				}

				if (data) break

				if (attempt < maxRetries) {
					const jitter = Math.floor(Math.random() * 300)
					await wait(delay + jitter)
					if (isCancelled()) return null
					delay *= 1.5
				}
			}

			if (data) {
				const existing = cachedMetadata.get(id)
				const merged = mergeTrackCacheData(
					existing,
					data,
					!existing?.album?.album_type
				)
				cachedMetadata.set(data.id, merged)
				if (merged.popularity != null) {
					setExtraColMem('popularity', data.id, merged.popularity)
				}
				return { key: data.id, val: merged }
			}
			failedCount++
			return null
		}

		if (fallbackIds.length > 0 && !isCancelled()) {
			const CONCURRENCY_LIMIT = 30
			const totalToProcess = tracksProcessed + fallbackIds.length
			let currentIndex = 0
			const entriesToSave: Array<{ key: string; val: TrackCacheData }> = []

			const worker = async () => {
				while (currentIndex < fallbackIds.length && !isCancelled()) {
					const id = fallbackIds[currentIndex++]
					const result = await processInternalItem(id)

					if (result) {
						entriesToSave.push(result)
					}

					tracksProcessed++

					if (tracksProcessed % 10 === 0 || tracksProcessed >= totalToProcess) {
						const intermediateProgress = Math.min(
							100,
							Math.round(
								((tracksProcessed / totalToProcess) * 100) / totalProgressSteps
							)
						)
						updateProgress?.(intermediateProgress)
					}

					if (entriesToSave.length >= 50) {
						const toSave = entriesToSave.splice(0, entriesToSave.length)
						if (idb.setMany) {
							await idb.setMany('trackMetadata', toSave)
						}
					}
				}
			}

			const workers = Array.from(
				{ length: Math.min(CONCURRENCY_LIMIT, fallbackIds.length) },
				worker
			)

			await Promise.all(workers)

			if (entriesToSave.length > 0 && idb.setMany) {
				await idb.setMany('trackMetadata', entriesToSave)
			}
		} else if (updateProgress && !isCancelled()) {
			updateProgress(Math.round(100 / totalProgressSteps))
		}

		if (failedCount > 0) {
			console.warn(
				`[BoxsMix] failed to fetch popularity for ${failedCount} tracks (Network error/Dropped connection).`
			)
		}

		return tracks.map((track) => {
			const id =
				firstNonempty(track.trackId) ??
				(track.uri ? track.uri.split(':')[2] : null)
			const meta = id ? cachedMetadata.get(id) : undefined

			let releaseDate: ColumnDate | undefined = track.releaseDate
			let albumName = track.albumName
			const nested = track.track as TrackCacheData | null | undefined
			let explicit = (track.explicit ?? false) || nested?.explicit

			if (meta) {
				if (meta.album?.release_date) {
					releaseDate = meta.album.release_date
				}
				if (!albumName || albumName === 'Unknown Album') {
					if (meta.album?.name) albumName = meta.album.name
				}
				if (meta.explicit !== undefined) explicit = meta.explicit
			}

			return {
				...track,
				popularity: meta?.popularity ?? track.popularity ?? null,
				releaseDate: releaseDate,
				albumName: albumName,
				explicit: explicit,
			}
		})
	}

	return {
		getLikedIsrcsSet,
		refreshTrackAlbumInfo,
		fetchPopularityForMultipleTracks,
	}
}
