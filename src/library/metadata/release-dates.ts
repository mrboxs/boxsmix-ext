import type { BoxsmixHost } from '../../spotify/host.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import type { MetadataGraphQL } from '../../spotify/metadata/types.ts'
import type { ProgressCallback } from '../batch.ts'
import type { ColumnDate } from '../extra-columns/dependencies.ts'
import type { BoxsmixStoreValues, TrackPosition } from '../models.ts'
import { firstNonempty } from '../track-format.ts'
import type { createAlbumMetadata } from './album.ts'
import { CACHE_EXPIRE_RELEASE_DATE } from './cache.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'
import type { CoreTrackMetadata, createCoreMetadata } from './core.ts'
import { requestTrackPlayCount } from './play-counts.ts'
import type { createPlayCounts } from './play-counts.ts'
import {
	getPrimaryArtistName,
	inferDatePrecision,
	isStrictlyEarlierDate,
} from './track-utils.ts'
import type { TrackCacheData } from './track-utils.ts'

type ReleaseTrack = Pick<
	TrackCacheData,
	| 'name'
	| 'artists'
	| 'album'
	| 'albumType'
	| 'releaseDate'
	| 'external_ids'
	| 'duration_ms'
	| 'trackNumber'
	| 'track_number'
	| 'discNumber'
	| 'disc_number'
> & {
	uri?: string | null
	trackId?: string | null
	track?: unknown
	albumId?: string | null
	albumUri?: string | null
	albumName?: string | null
	album_type?: string | null
	songTitle?: string | null
	artistName?: string | null
	allArtists?: string | null
	durationMs?: number | null
	durationMilis?: number | null
	releaseDatePrecision?: string | null
	playCount?: number | string | null
	_playCountChecked?: boolean
}
type ReleaseCandidate = Pick<
	TrackCacheData,
	| 'name'
	| 'duration_ms'
	| 'artists'
	| 'external_ids'
	| 'trackNumber'
	| 'albumType'
> & {
	id: string
	album?: (NonNullable<TrackCacheData['album']> & { albumType?: string }) | null
	discNumber?: number
}
type DatedTrack<Track extends ReleaseTrack> = Omit<
	Track,
	'releaseDate' | 'trackNumber' | 'discNumber'
> & {
	releaseDate?: ColumnDate
	trackNumber?: Track['trackNumber'] | TrackPosition
	discNumber?: Track['discNumber'] | TrackPosition
}
type ReleaseDateFetcher<Track extends ReleaseTrack> = (
	track: Track
) => Promise<Track | DatedTrack<Track>>
type OriginalReleaseTrack<Track> = Track & {
	trueReleaseDate: ColumnDate | undefined
	trueReleaseDatePrecision?: string | null
	trueTrackNumber?: TrackPosition
	trueDiscNumber?: TrackPosition
	trueAlbumName?: string
	trueAlbumId?: string
	_exactAlbumIdFound?: boolean
}
type CachedReleaseDate = BoxsmixStoreValues['releaseDates']
type ReleaseDateEntry = { key: string; val: CachedReleaseDate }

type ReleaseDateMetadata = Partial<
	Pick<
		CoreTrackMetadata,
		| 'releaseDate'
		| 'datePrecision'
		| 'albumType'
		| 'isrc'
		| 'trackNumber'
		| 'discNumber'
	>
>

type ReleaseDateDependencies = {
	Spicetify: Pick<BoxsmixHost, 'URI'> & { GraphQL: MetadataGraphQL }
	idb: Pick<LibraryMetadataCache, 'get' | 'getMany' | 'set'> &
		Partial<Pick<LibraryMetadataCache, 'setMany'>>
	setExtraColMem: SetColumnMetadata
	getCleanTitle: (title: string) => string
	fetchCoreMetadataBatch: (
		uris: ReadonlyArray<string>
	) => Promise<ReadonlyMap<string, ReleaseDateMetadata>>
	fetchInternalTrackMetadataHttp: (
		id: string
	) => Promise<ReleaseCandidate | null>
} & Pick<
	ReturnType<typeof createAlbumMetadata>,
	'getReleaseDatesForAlbum' | 'getCachedAlbumTrack'
> &
	Pick<ReturnType<typeof createCoreMetadata>, 'fetchInternalTrackMetadata'> &
	Pick<ReturnType<typeof createSpotifyMetadataClient>, 'searchTracks'> &
	Pick<ReturnType<typeof createPlayCounts>, 'fetchPlayCountsBatchNew'>

function positiveTrackNumber(number: TrackPosition | null | undefined) {
	return number != null && Number(number) > 0 ? number : undefined
}

function getTrueTrackNumber(
	track: ReleaseTrack,
	releaseTrackNumber?: TrackPosition
) {
	const nested = track.track as TrackCacheData | null | undefined
	return (
		[
			releaseTrackNumber,
			track.trackNumber,
			track.track_number,
			nested?.track_number,
		].find((number) => positiveTrackNumber(number) !== undefined) ?? 0
	)
}

function isReleaseDateRecord(
	cached: CachedReleaseDate | null | undefined
): cached is Exclude<CachedReleaseDate, ColumnDate> {
	return Boolean(
		cached && typeof cached === 'object' && !(cached instanceof Date)
	)
}

function releaseTrackId(track: ReleaseTrack) {
	return (
		firstNonempty(track.trackId) ?? (track.uri ? track.uri.split(':')[2] : null)
	)
}

function getArtistNames(artists: TrackCacheData['artists']) {
	return (artists ?? []).flatMap(({ name }) =>
		typeof name === 'string' ? [name.toLowerCase().trim()] : []
	)
}

export function createReleaseDates({
	Spicetify,
	idb,
	setExtraColMem,
	getCleanTitle,
	getReleaseDatesForAlbum,
	getCachedAlbumTrack,
	fetchCoreMetadataBatch,
	fetchInternalTrackMetadata,
	fetchInternalTrackMetadataHttp,
	searchTracks,
	fetchPlayCountsBatchNew,
}: ReleaseDateDependencies) {
	async function setCachedReleaseDate(
		trackId: string,
		rawReleaseDate: ColumnDate,
		trackNumber: TrackPosition = 0,
		discNumber: TrackPosition = 1
	) {
		await idb.set('releaseDates', trackId, {
			date: rawReleaseDate,
			trackNumber: trackNumber,
			discNumber: discNumber,
		})
		setExtraColMem('releaseDates', trackId, rawReleaseDate)
	}

	async function getTrackDetailsWithReleaseDate<Track extends ReleaseTrack>(
		track: Track
	): Promise<Track | DatedTrack<Track>> {
		if (!track.uri) return track
		if (Spicetify.URI.isLocal(track.uri)) {
			return {
				...track,
				releaseDate: null,
				trackNumber: firstNonempty(track.trackNumber) ?? 0,
			}
		}
		const trackId = track.uri.split(':')[2]

		const cachedValue = await idb.get(
			'releaseDates',
			trackId,
			CACHE_EXPIRE_RELEASE_DATE
		)
		const isDateRecord = isReleaseDateRecord(cachedValue)
		const cached = isDateRecord ? cachedValue : undefined
		const cachedDate = isDateRecord ? cachedValue.date : cachedValue

		if (cached?.trackNumber !== undefined) {
			const finalTrackNum =
				positiveTrackNumber(track.trackNumber) ?? cached.trackNumber
			const finalDiscNum =
				firstNonempty(track.discNumber, cached.discNumber) ?? 1
			return {
				...track,
				releaseDate: cached.date,
				trackNumber: finalTrackNum,
				discNumber: finalDiscNum,
			}
		}

		try {
			const fetchedMetaMap = await fetchCoreMetadataBatch([track.uri])
			const meta = fetchedMetaMap.get(track.uri)
			if (meta?.releaseDate) {
				const finalTrackNum =
					positiveTrackNumber(track.trackNumber) ??
					firstNonempty(meta.trackNumber) ??
					0
				const finalDiscNum =
					firstNonempty(track.discNumber, meta.discNumber) ?? 1
				await setCachedReleaseDate(
					trackId,
					meta.releaseDate,
					finalTrackNum,
					finalDiscNum
				)
				return {
					...track,
					releaseDate: meta.releaseDate,
					trackNumber: finalTrackNum,
					discNumber: finalDiscNum,
				}
			}
		} catch (e) {
			console.warn(
				'[BoxsMix] Fast single release date fetch failed, falling back',
				e
			)
		}

		let albumId
		if (track.albumId) {
			albumId = track.albumId
		} else if (track.albumUri) {
			albumId = track.albumUri.split(':')[2]
		} else {
			console.warn(`Could not determine album ID for track ${track.name}`)
			return {
				...track,
				releaseDate: firstNonempty(cachedDate) ?? null,
				trackNumber: positiveTrackNumber(track.trackNumber) ?? 0,
			}
		}

		try {
			const cachedTrackData = getCachedAlbumTrack(albumId, track.uri)
			if (cachedTrackData?.releaseDate) {
				const finalTrackNum =
					positiveTrackNumber(track.trackNumber) ?? cachedTrackData.trackNumber
				const finalDiscNum =
					firstNonempty(cachedTrackData.discNumber, track.discNumber) ?? 1
				void setCachedReleaseDate(
					trackId,
					cachedTrackData.releaseDate,
					finalTrackNum,
					finalDiscNum
				).catch(() => undefined)
				return {
					...track,
					releaseDate: cachedTrackData.releaseDate,
					trackNumber: finalTrackNum,
					discNumber: finalDiscNum,
				}
			}

			const releaseDate = await getReleaseDatesForAlbum(albumId)

			let trackNumber = positiveTrackNumber(track.trackNumber) ?? 0
			let discNumber = firstNonempty(track.discNumber) ?? 1
			const loadedTrackData = getCachedAlbumTrack(albumId, track.uri)
			if (loadedTrackData) {
				if (trackNumber === 0) trackNumber = loadedTrackData.trackNumber
				discNumber = firstNonempty(loadedTrackData.discNumber) ?? discNumber
			}

			const finalReleaseDate =
				firstNonempty(releaseDate, track.releaseDate, cachedDate) ?? null
			return {
				...track,
				releaseDate: finalReleaseDate,
				trackNumber: trackNumber,
				discNumber: discNumber,
			}
		} catch (error) {
			try {
				const meta = await fetchInternalTrackMetadata(trackId)
				if (meta?.album.release_date) {
					const finalTrackNum = positiveTrackNumber(track.trackNumber) ?? 0
					const finalDiscNum =
						firstNonempty(meta.discNumber, track.discNumber) ?? 1
					await setCachedReleaseDate(
						trackId,
						meta.album.release_date,
						finalTrackNum,
						finalDiscNum
					)
					return {
						...track,
						releaseDate: meta.album.release_date,
						trackNumber: finalTrackNum,
						discNumber: finalDiscNum,
					}
				}
			} catch {}
			console.error(
				`Error getting release date for track ${track.name} (album ${albumId}):`,
				error
			)
			return {
				...track,
				releaseDate: firstNonempty(cachedDate, track.releaseDate) ?? null,
				trackNumber: positiveTrackNumber(track.trackNumber) ?? 0,
			}
		}
	}

	async function getTrackDetailsWithTrueReleaseDate<Track extends ReleaseTrack>(
		track: Track,
		forceRefetch = false
	): Promise<OriginalReleaseTrack<Track>> {
		if (!track.uri || Spicetify.URI.isLocal(track.uri)) {
			return { ...track, trueReleaseDate: null }
		}
		const trackId = track.uri.split(':')[2]
		const nested = track.track as TrackCacheData | null | undefined

		if (!forceRefetch) {
			const cached = await idb.get(
				'trueReleaseDates',
				trackId,
				CACHE_EXPIRE_RELEASE_DATE
			)
			if (cached?.date !== undefined) {
				setExtraColMem('trueReleaseDates', trackId, {
					...cached,
					date: cached.date,
				})
				return {
					...track,
					trueReleaseDate: cached.date,
					trueReleaseDatePrecision:
						firstNonempty(cached.precision) ?? inferDatePrecision(cached.date),
					trueTrackNumber: getTrueTrackNumber(track, cached.trackNumber),
					trueDiscNumber:
						cached.discNumber ?? firstNonempty(track.discNumber) ?? 1,
					trueAlbumId:
						firstNonempty(
							cached.albumId,
							track.albumId,
							track.album?.id,
							nested?.album?.id
						) ?? '',
					trueAlbumName: firstNonempty(cached.albumName, track.albumName) ?? '',
					_exactAlbumIdFound: !!cached.albumId,
				}
			}
		}

		let targetIsrc =
			firstNonempty(nested?.external_ids?.isrc) ?? track.external_ids?.isrc
		let targetDate =
			firstNonempty(track.releaseDate, track.album?.release_date) ??
			nested?.album?.release_date
		let targetPrecision =
			firstNonempty(
				track.releaseDatePrecision,
				track.album?.release_date_precision,
				nested?.album?.release_date_precision
			) ?? inferDatePrecision(targetDate)
		let targetPlaycount =
			track.playCount && track.playCount !== 'N/A' ? Number(track.playCount) : 0
		const targetDuration =
			firstNonempty(
				track.durationMs,
				track.durationMilis,
				track.duration_ms,
				nested?.duration_ms
			) ?? 0

		let albumType =
			firstNonempty(
				track.albumType,
				track.album_type,
				track.album?.album_type,
				nested?.album?.album_type
			) ?? 'album'
		const albumName =
			firstNonempty(track.albumName, track.album?.name, nested?.album?.name) ??
			''
		const trackNumber = getTrueTrackNumber(track)
		const albumId =
			firstNonempty(track.albumId, track.album?.id, nested?.album?.id) ?? ''

		if (!targetIsrc || !targetDate) {
			try {
				const metaMap = await fetchCoreMetadataBatch([track.uri])
				const coreMeta = metaMap.get(track.uri)
				if (coreMeta) {
					targetIsrc = firstNonempty(targetIsrc) ?? coreMeta.isrc
					if (!targetDate) {
						targetDate = coreMeta.releaseDate
						targetPrecision =
							firstNonempty(coreMeta.datePrecision) ??
							inferDatePrecision(coreMeta.releaseDate)
					} else if (!targetPrecision && coreMeta.datePrecision) {
						targetPrecision = coreMeta.datePrecision
					}
					if (!track.albumType && !track.album?.album_type) {
						albumType = coreMeta.albumType ?? 'album'
					}
				}
			} catch {}

			if (!targetIsrc || !targetDate) {
				try {
					const meta = await fetchInternalTrackMetadata(trackId)
					if (meta) {
						targetIsrc = firstNonempty(targetIsrc) ?? meta.external_ids.isrc
						if (!targetDate) {
							targetDate = meta.album.release_date
							targetPrecision =
								firstNonempty(meta.album.release_date_precision) ??
								inferDatePrecision(meta.album.release_date)
						} else if (!targetPrecision && meta.album.release_date_precision) {
							targetPrecision = meta.album.release_date_precision
						}
						if (!track.albumType && !track.album?.album_type) {
							albumType =
								firstNonempty(meta.albumType, meta.album.album_type) ?? 'album'
						}
					}
				} catch {}
			}
		}

		if (!targetPlaycount && !track._playCountChecked) {
			try {
				const pcRes = await fetchPlayCountsBatchNew([track.uri])
				targetPlaycount = firstNonempty(pcRes.get(track.uri)) ?? 0
			} catch {}

			if (!targetPlaycount && Spicetify.GraphQL.Definitions.getTrack) {
				try {
					targetPlaycount =
						(await requestTrackPlayCount(Spicetify.GraphQL, track.uri)) ?? 0
				} catch {}
			}
		}

		albumType = (firstNonempty(albumType) ?? 'album').toLowerCase()

		const SAFE_COMPILATION_KEYWORDS = [
			'soundtrack',
			'\\bost\\b',
			'motion picture',
			'music from',
			'original score',
		]
		const isTargetComp =
			albumType === 'compilation' ||
			albumType === 'appears_on' ||
			(track.allArtists ?? '').toLowerCase().includes('various artists')

		let isTargetTrustable = true
		if (isTargetComp) {
			const albumNameLower = albumName.toLowerCase()
			const hasSafeKeyword = SAFE_COMPILATION_KEYWORDS.some((kw) =>
				new RegExp(kw).test(albumNameLower)
			)
			if (!hasSafeKeyword) isTargetTrustable = false
		}

		const rawTrackName = firstNonempty(track.songTitle, track.name) ?? ''
		const cleanName = getCleanTitle(rawTrackName)
		const searchBaseName = rawTrackName
			.split(/[-([/\u2010-\u2015\u2212]/)[0]
			.trim()
			.replace(/"/g, '')

		const artistName =
			firstNonempty(getPrimaryArtistName(track), track.artists?.[0]?.name) ?? ''
		const safeArtistName = artistName.replace(/"/g, '\\"')

		const versionRegexStr = '(?:\\(|\\[|-).*?\\b'
		const isLive = new RegExp(
			versionRegexStr + 'live\\b.*?(?:\\)|\\]|$)',
			'i'
		).test(rawTrackName)
		const isRemix = new RegExp(
			versionRegexStr + 'remix\\b.*?(?:\\)|\\]|$)',
			'i'
		).test(rawTrackName)
		const isAcoustic = new RegExp(
			versionRegexStr + 'acoustic\\b.*?(?:\\)|\\]|$)',
			'i'
		).test(rawTrackName)
		const isDemo = new RegExp(
			versionRegexStr + 'demo\\b.*?(?:\\)|\\]|$)',
			'i'
		).test(rawTrackName)

		let searchName = searchBaseName || cleanName
		if (isLive) searchName += ' live'
		if (isRemix) searchName += ' remix'
		if (isAcoustic) searchName += ' acoustic'
		if (isDemo) searchName += ' demo'

		let targetYear = new Date().getFullYear()
		if (targetDate) {
			const d = new Date(targetDate)
			if (!isNaN(d.getTime())) targetYear = d.getUTCFullYear()
		}

		const queries = []
		if (targetIsrc) queries.push(`isrc:"${targetIsrc}"`)
		queries.push(`track:"${searchName}" artist:"${safeArtistName}"`)

		if (targetYear > 1980) {
			queries.push(
				`track:"${searchName}" artist:"${safeArtistName}" year:1900-${targetYear - 1}`
			)
		}

		const searchPromises = queries.map((query) => {
			return searchTracks(query, 50).then(
				(res) => res.tracks.items,
				() => []
			)
		})

		const allItems = (await Promise.all(searchPromises)).flat()

		let bestDate = isTargetTrustable ? targetDate : null
		let bestPrecision = isTargetTrustable ? targetPrecision : null
		let bestTrackNumber = trackNumber
		let bestDiscNumber = firstNonempty(track.discNumber, track.disc_number) ?? 1
		let bestAlbumName = albumName
		let bestAlbumId = albumId

		if (allItems.length > 0) {
			const itemUris = [...new Set(allItems.map((i) => i.uri))]
			const itemIds = itemUris.map((u) => u.split(':')[2])

			const metaMap = new Map<string, ReleaseCandidate>()
			try {
				const fetchedCoreMeta = await fetchCoreMetadataBatch(itemUris)

				allItems.forEach((item) => {
					const coreData = fetchedCoreMeta.get(item.uri)
					if (
						!coreData?.releaseDate ||
						Number.isNaN(Date.parse(String(coreData.releaseDate)))
					) {
						return
					}
					const id = item.uri.split(':')[2]
					metaMap.set(id, {
						id,
						name: item.name,
						duration_ms: item.duration_ms,
						artists: item.artists,
						album: {
							name: item.album.name,
							release_date: coreData.releaseDate,
							release_date_precision:
								firstNonempty(coreData.datePrecision) ??
								inferDatePrecision(coreData.releaseDate),
							uri: item.album.uri,
							id: item.album.id,
							albumType: firstNonempty(coreData.albumType) ?? 'album',
						},
						external_ids: { isrc: firstNonempty(coreData.isrc) ?? null },
						trackNumber: item.trackNumber,
						discNumber: firstNonempty(item.discNumber) ?? 1,
					})
				})
			} catch (e) {
				console.warn(
					'[BoxsMix] Fast batch meta fetch failed in True Date, falling back',
					e
				)
			}
			const missingIds = itemIds.filter((id) => !metaMap.has(id))
			const MAX_META_CONCURRENCY = 50
			for (let i = 0; i < missingIds.length; i += MAX_META_CONCURRENCY) {
				const batch = missingIds.slice(i, i + MAX_META_CONCURRENCY)
				const metaBatch = await Promise.all(
					batch.map((id) =>
						fetchInternalTrackMetadataHttp(id).catch(() => null)
					)
				)
				metaBatch.forEach((m) => {
					if (m && !metaMap.has(m.id)) {
						m.album ??= {}
						m.album.albumType =
							firstNonempty(m.albumType, m.album.album_type) ?? 'album'
						m.album.release_date_precision =
							firstNonempty(m.album.release_date_precision) ??
							inferDatePrecision(m.album.release_date)
						metaMap.set(m.id, m)
					}
				})
			}

			const playsMap = await fetchPlayCountsBatchNew(itemUris).catch(
				() => new Map<string, number>()
			)

			const targetArtistIds = (track.artists ?? [])
				.map((a) => firstNonempty(a.id) ?? (a.uri ? a.uri.split(':')[2] : null))
				.filter((id): id is string => Boolean(id))
			const targetArtistNames = getArtistNames(track.artists)
			if (targetArtistNames.length === 0 && artistName) {
				targetArtistNames.push(artistName.toLowerCase().trim())
			}

			itemUris.forEach((uri) => {
				const id = uri.split(':')[2]
				const meta = metaMap.get(id)
				const playcount = firstNonempty(playsMap.get(uri)) ?? 0

				if (!meta?.album?.release_date) return

				const mAlbumType = (
					firstNonempty(
						meta.album.albumType,
						meta.albumType,
						meta.album.album_type
					) ?? 'album'
				).toLowerCase()
				const metaAllArtists = (meta.artists ?? [])
					.map((a) => a.name)
					.join(', ')
					.toLowerCase()
				const mIsComp =
					mAlbumType === 'compilation' ||
					mAlbumType === 'appears_on' ||
					metaAllArtists.includes('various artists')

				if (mIsComp) {
					const mAlbumNameLower = (meta.album.name ?? '').toLowerCase()
					const mHasSafeKeyword = SAFE_COMPILATION_KEYWORDS.some((kw) =>
						new RegExp(kw).test(mAlbumNameLower)
					)
					if (!mHasSafeKeyword) return
				}

				const metaName = meta.name ?? ''
				const metaCleanName = getCleanTitle(metaName)

				const metaIsLive = new RegExp(
					versionRegexStr + 'live\\b.*?(?:\\)|\\]|$)',
					'i'
				).test(metaName)
				const metaIsRemix = new RegExp(
					versionRegexStr + 'remix\\b.*?(?:\\)|\\]|$)',
					'i'
				).test(metaName)
				const metaIsAcoustic = new RegExp(
					versionRegexStr + 'acoustic\\b.*?(?:\\)|\\]|$)',
					'i'
				).test(metaName)
				const metaIsDemo = new RegExp(
					versionRegexStr + 'demo\\b.*?(?:\\)|\\]|$)',
					'i'
				).test(metaName)

				if (isLive !== metaIsLive) return
				if (isRemix !== metaIsRemix) return
				if (isAcoustic !== metaIsAcoustic) return
				if (isDemo !== metaIsDemo) return

				const isrcMatch = Boolean(
					targetIsrc && meta.external_ids?.isrc === targetIsrc
				)
				const playMatch = targetPlaycount > 0 && playcount === targetPlaycount

				let softMatch = false
				const metaBaseName = metaName
					.split(/[-([/\u2010-\u2015\u2212]/)[0]
					.trim()
					.toLowerCase()
				const candBaseName = rawTrackName
					.split(/[-([/\u2010-\u2015\u2212]/)[0]
					.trim()
					.toLowerCase()

				if (
					metaCleanName === cleanName ||
					(candBaseName === metaBaseName && candBaseName.length > 2)
				) {
					const metaArtistIds = (meta.artists ?? [])
						.map(
							(a) => firstNonempty(a.id) ?? (a.uri ? a.uri.split(':')[2] : null)
						)
						.filter((artistId): artistId is string => Boolean(artistId))

					let artistMatch = false
					if (targetArtistIds.length > 0 && metaArtistIds.length > 0) {
						artistMatch = targetArtistIds.some((artistId) =>
							metaArtistIds.includes(artistId)
						)
					} else {
						const metaArtistNames = getArtistNames(meta.artists)
						artistMatch = targetArtistNames.some((ta) =>
							metaArtistNames.includes(ta)
						)
					}

					if (artistMatch) {
						if (targetDuration > 0 && meta.duration_ms) {
							const durationDiff = Math.abs(targetDuration - meta.duration_ms)
							if (durationDiff <= 3500) {
								softMatch = true
							}
						} else {
							softMatch = true
						}
					}
				}

				if (isrcMatch || playMatch || softMatch) {
					const candPrec =
						firstNonempty(meta.album.release_date_precision) ??
						inferDatePrecision(meta.album.release_date)
					if (
						isStrictlyEarlierDate(
							meta.album.release_date,
							candPrec,
							bestDate,
							bestPrecision
						)
					) {
						bestDate = meta.album.release_date
						bestPrecision = candPrec
						bestTrackNumber = positiveTrackNumber(meta.trackNumber) ?? 0
						if (meta.discNumber !== undefined) bestDiscNumber = meta.discNumber
						if (meta.album.name) bestAlbumName = meta.album.name
						if (meta.album.id) bestAlbumId = meta.album.id
						else if (meta.album.uri) bestAlbumId = meta.album.uri.split(':')[2]
					}
				}
			})
		}

		if (!bestDate) {
			bestDate = targetDate
			bestPrecision = targetPrecision
			bestTrackNumber = trackNumber
			bestAlbumName = albumName
			bestAlbumId = albumId
		}

		const trdCacheVal = {
			date: bestDate,
			precision: bestPrecision,
			trackNumber: bestTrackNumber,
			discNumber: bestDiscNumber,
			albumName: bestAlbumName,
			albumId: bestAlbumId,
		}
		await idb.set('trueReleaseDates', trackId, trdCacheVal)
		if (bestDate) {
			setExtraColMem('trueReleaseDates', trackId, {
				...trdCacheVal,
				date: bestDate,
			})
		}

		return {
			...track,
			trueReleaseDate: bestDate,
			trueReleaseDatePrecision: bestPrecision,
			trueTrackNumber: getTrueTrackNumber(track, bestTrackNumber),
			trueDiscNumber: bestDiscNumber,
			trueAlbumName: bestAlbumName,
			trueAlbumId: bestAlbumId,
			_exactAlbumIdFound: true,
		}
	}

	async function getTrackDetailsWithReleaseDateForFilter<
		Track extends ReleaseTrack,
	>(track: Track) {
		const trackWithStandardReleaseDate =
			await getTrackDetailsWithReleaseDate(track)

		if (trackWithStandardReleaseDate.releaseDate) {
			return trackWithStandardReleaseDate
		}

		if (!track.albumId && !track.albumUri) {
			return trackWithStandardReleaseDate
		}

		if (!track.uri || Spicetify.URI.isLocal(track.uri)) {
			return trackWithStandardReleaseDate
		}
		const trackId = track.uri.split(':')[2]

		try {
			const meta = await fetchInternalTrackMetadata(trackId)
			const releaseDate = meta?.album.release_date

			if (releaseDate) {
				return {
					...trackWithStandardReleaseDate,
					releaseDate: releaseDate,
				}
			}

			return trackWithStandardReleaseDate
		} catch {
			return trackWithStandardReleaseDate
		}
	}

	function processReleaseDatesConcurrently<Track extends ReleaseTrack>(
		tracks: Array<Track>,
		updateProgress?: ProgressCallback,
		fetchFunction?: ReleaseDateFetcher<Track>
	): Promise<Array<Track | DatedTrack<Track>>>
	function processReleaseDatesConcurrently<Track extends ReleaseTrack>(
		tracks: Array<Track>,
		updateProgress: ProgressCallback | undefined,
		fetchFunction: ReleaseDateFetcher<Track> | undefined,
		isCancelled: () => boolean
	): Promise<Array<Track | DatedTrack<Track> | undefined>>
	async function processReleaseDatesConcurrently<Track extends ReleaseTrack>(
		tracks: Array<Track>,
		updateProgress?: ProgressCallback,
		fetchFunction: ReleaseDateFetcher<Track> = getTrackDetailsWithReleaseDate,
		isCancelled = () => false
	) {
		const trackIds = [
			...new Set(
				tracks.map(releaseTrackId).filter((id): id is string => Boolean(id))
			),
		]
		const cachedMap = await idb.getMany(
			'releaseDates',
			trackIds,
			CACHE_EXPIRE_RELEASE_DATE
		)
		if (isCancelled()) return tracks

		const missingUris: Array<{
			track: Track
			index: number
			trackId: string | null
			uri: string
		}> = []
		const results: Array<Track | DatedTrack<Track> | undefined> = []
		results.length = tracks.length

		tracks.forEach((track, index) => {
			const { uri } = track
			if (uri && Spicetify.URI.isLocal(uri)) {
				results[index] = {
					...track,
					releaseDate: null,
					trackNumber: firstNonempty(track.trackNumber) ?? 0,
					discNumber: firstNonempty(track.discNumber) ?? 1,
				}
				return
			}
			const trackId = releaseTrackId(track)
			const cached = trackId ? cachedMap.get(trackId) : undefined

			if (isReleaseDateRecord(cached) && cached.trackNumber !== undefined) {
				const finalTrackNum =
					positiveTrackNumber(track.trackNumber) ?? cached.trackNumber
				const finalDiscNum =
					firstNonempty(track.discNumber, cached.discNumber) ?? 1
				if (trackId && cached.date != null) {
					setExtraColMem('releaseDates', trackId, cached.date)
				}
				results[index] = {
					...track,
					releaseDate: cached.date,
					trackNumber: finalTrackNum,
					discNumber: finalDiscNum,
				}
			} else if (uri) {
				missingUris.push({ track, index, trackId, uri })
			} else {
				results[index] = track
			}
		})

		if (missingUris.length > 0) {
			const BATCH_SIZE = 1000
			let processedCount = 0

			for (let i = 0; i < missingUris.length; i += BATCH_SIZE) {
				if (isCancelled()) return results
				const batch = missingUris.slice(i, i + BATCH_SIZE)
				const urisToFetch = batch.map((b) => b.uri)

				try {
					const fetchedMetaMap = await fetchCoreMetadataBatch(urisToFetch)
					if (isCancelled()) return results
					const entriesToSave: Array<ReleaseDateEntry> = []

					for (const item of batch) {
						if (isCancelled()) break
						const { track, index, trackId, uri } = item
						const meta = fetchedMetaMap.get(uri)

						if (meta?.releaseDate) {
							const finalTrackNum =
								positiveTrackNumber(track.trackNumber) ??
								firstNonempty(meta.trackNumber) ??
								0
							const finalDiscNum =
								firstNonempty(track.discNumber, meta.discNumber) ?? 1
							results[index] = {
								...track,
								releaseDate: meta.releaseDate,
								trackNumber: finalTrackNum,
								discNumber: finalDiscNum,
							}
							if (trackId) {
								entriesToSave.push({
									key: trackId,
									val: {
										date: meta.releaseDate,
										trackNumber: finalTrackNum,
										discNumber: finalDiscNum,
									},
								})
								setExtraColMem('releaseDates', trackId, meta.releaseDate)
							}
						} else {
							results[index] = await fetchFunction(track)
						}
					}

					if (idb.setMany && entriesToSave.length > 0) {
						await idb.setMany('releaseDates', entriesToSave)
					}
					if (isCancelled()) return results
				} catch (e) {
					console.warn(
						'[BoxsMix] Batch core metadata fetch failed, falling back',
						e
					)
					for (const item of batch) {
						if (isCancelled()) return results
						results[item.index] = await fetchFunction(item.track)
					}
				}

				processedCount += batch.length
				updateProgress?.(
					Math.floor((processedCount / missingUris.length) * 100)
				)
			}
		} else {
			updateProgress?.(100)
		}

		return results
	}

	function processTrueReleaseDatesConcurrently<Track extends ReleaseTrack>(
		tracks: Array<Track>,
		updateProgress?: ProgressCallback
	): Promise<Array<Track | OriginalReleaseTrack<Track>>>
	function processTrueReleaseDatesConcurrently<Track extends ReleaseTrack>(
		tracks: Array<Track>,
		updateProgress: ProgressCallback | undefined,
		isCancelled: () => boolean
	): Promise<Array<Track | OriginalReleaseTrack<Track> | undefined>>
	async function processTrueReleaseDatesConcurrently<
		Track extends ReleaseTrack,
	>(
		tracks: Array<Track>,
		updateProgress?: ProgressCallback,
		isCancelled = () => false
	) {
		const trackIds = tracks
			.map(releaseTrackId)
			.filter((id): id is string => Boolean(id))
		const cachedMap = await idb.getMany(
			'trueReleaseDates',
			trackIds,
			CACHE_EXPIRE_RELEASE_DATE
		)
		if (isCancelled()) return tracks

		const missingTracks: Array<{ track: Track; index: number; uri: string }> =
			[]
		const results: Array<OriginalReleaseTrack<Track> | undefined> = []
		results.length = tracks.length

		tracks.forEach((track, index) => {
			const { uri } = track
			if (uri && Spicetify.URI.isLocal(uri)) {
				results[index] = {
					...track,
					trueReleaseDate: null,
					trueTrackNumber: firstNonempty(track.trackNumber) ?? 0,
					trueAlbumName: track.albumName ?? '',
				}
				return
			}
			const trackId = releaseTrackId(track)
			const cached = trackId ? cachedMap.get(trackId) : undefined
			if (cached?.date !== undefined) {
				const nested = track.track as TrackCacheData | null | undefined
				const finalDiscNum =
					cached.discNumber ?? firstNonempty(track.discNumber) ?? 1
				results[index] = {
					...track,
					trueReleaseDate: cached.date,
					trueReleaseDatePrecision:
						firstNonempty(cached.precision) ?? inferDatePrecision(cached.date),
					trueTrackNumber: getTrueTrackNumber(track, cached.trackNumber),
					trueDiscNumber: finalDiscNum,
					trueAlbumName: cached.albumName ?? track.albumName ?? '',
					trueAlbumId:
						cached.albumId ??
						firstNonempty(track.albumId, track.album?.id, nested?.album?.id) ??
						'',
				}
			} else if (uri) {
				missingTracks.push({ track, index, uri })
			} else {
				results[index] = { ...track, trueReleaseDate: null }
			}
		})

		if (missingTracks.length > 0) {
			const BATCH_SIZE = 1000
			let processedCount = 0

			for (let i = 0; i < missingTracks.length; i += BATCH_SIZE) {
				if (isCancelled()) return results
				const batch = missingTracks.slice(i, i + BATCH_SIZE)
				const urisToFetch = batch.map((b) => b.uri)
				const playCountUrisToFetch = batch
					.filter(
						(b) =>
							!(
								b.track.playCount &&
								b.track.playCount !== 'N/A' &&
								Number(b.track.playCount) > 0
							) && !b.track._playCountChecked
					)
					.map((b) => b.uri)

				const [fetchedMetaMap, fetchedPlaysMap] = await Promise.all([
					fetchCoreMetadataBatch(urisToFetch).catch((e) => {
						console.warn(
							'[BoxsMix] Batch core meta fetch failed in true dates',
							e
						)
						return new Map<string, ReleaseDateMetadata>()
					}),
					playCountUrisToFetch.length > 0
						? fetchPlayCountsBatchNew(playCountUrisToFetch).catch(
								() => new Map<string, number>()
							)
						: new Map<string, number>(),
				])
				if (isCancelled()) return results

				const CONCURRENCY_LIMIT = 10
				let currentIndex = 0

				const workers = Array.from(
					{ length: Math.min(CONCURRENCY_LIMIT, batch.length) },
					async () => {
						while (currentIndex < batch.length && !isCancelled()) {
							const { track, index, uri } = batch[currentIndex++]

							const meta = fetchedMetaMap.get(uri)
							if (meta) {
								const nested = (track.track ??= {}) as TrackCacheData
								nested.external_ids ??= {}
								if (meta.isrc && !nested.external_ids.isrc) {
									nested.external_ids.isrc = meta.isrc
								}
								if (meta.releaseDate && !track.releaseDate) {
									track.releaseDate = meta.releaseDate
								}
								if (meta.datePrecision && !track.releaseDatePrecision) {
									track.releaseDatePrecision = meta.datePrecision
								}
								if (
									meta.albumType &&
									!track.albumType &&
									!track.album?.album_type
								) {
									track.albumType = meta.albumType
								}
							}
							if (
								fetchedPlaysMap.has(uri) &&
								!track._playCountChecked &&
								!(
									track.playCount &&
									track.playCount !== 'N/A' &&
									Number(track.playCount) > 0
								)
							) {
								const pc = fetchedPlaysMap.get(uri) ?? 0
								if (pc > 0) track.playCount = pc
								track._playCountChecked = true
							}

							results[index] = await getTrackDetailsWithTrueReleaseDate(track)

							processedCount++
							if (
								processedCount % 10 === 0 ||
								processedCount === missingTracks.length
							) {
								updateProgress?.(
									Math.floor((processedCount / missingTracks.length) * 100)
								)
							}
						}
					}
				)
				await Promise.all(workers)
			}
		} else {
			updateProgress?.(100)
		}

		return results
	}

	return {
		setCachedReleaseDate,
		getTrackDetailsWithReleaseDate,
		getTrackDetailsWithTrueReleaseDate,
		getTrackDetailsWithReleaseDateForFilter,
		processReleaseDatesConcurrently,
		processTrueReleaseDatesConcurrently,
	}
}
