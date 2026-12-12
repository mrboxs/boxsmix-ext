import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import type { createAlbumMetadata } from './album.ts'
import { CACHE_EXPIRE_RELEASE_DATE } from './cache.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'
import type { CoreTrackMetadata, createCoreMetadata } from './core.ts'
import type { createPlayCounts } from './play-counts.ts'
import {
	getPrimaryArtistName,
	inferDatePrecision,
	isStrictlyEarlierDate,
} from './track-utils.ts'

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
	Spicetify: Pick<BoxsmixHost, 'URI' | 'GraphQL'>
	idb: LibraryMetadataCache
	setExtraColMem: SetColumnMetadata
	getCleanTitle: (title: string) => string
	fetchCoreMetadataBatch: (
		uris: ReadonlyArray<string>
	) => Promise<ReadonlyMap<string, ReleaseDateMetadata>>
} & Pick<
	ReturnType<typeof createAlbumMetadata>,
	'getReleaseDatesForAlbum' | 'getCachedAlbumTrack'
> &
	Pick<ReturnType<typeof createCoreMetadata>, 'fetchInternalTrackMetadata'> &
	Pick<
		ReturnType<typeof createSpotifyMetadataClient>,
		'fetchInternalTrackMetadataHttp' | 'searchTracks'
	> &
	Pick<ReturnType<typeof createPlayCounts>, 'fetchPlayCountsBatchNew'>

function getTrueTrackNumber(track, releaseTrackNumber?: number) {
	return (
		[
			releaseTrackNumber,
			track.trackNumber,
			track.track_number,
			track.track?.track_number,
		].find((number) => number > 0) ?? 0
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
		trackId,
		rawReleaseDate,
		trackNumber = 0,
		discNumber = 1
	) {
		await idb.set('releaseDates', trackId, {
			date: rawReleaseDate,
			trackNumber: trackNumber,
			discNumber: discNumber,
		})
		setExtraColMem('releaseDates', trackId, rawReleaseDate)
	}

	async function getTrackDetailsWithReleaseDate(track) {
		if (Spicetify.URI.isLocal(track.uri)) {
			return {
				...track,
				releaseDate: null,
				trackNumber: track.trackNumber || 0,
			}
		}
		const trackId = track.uri.split(':')[2]

		const cached = await idb.get(
			'releaseDates',
			trackId,
			CACHE_EXPIRE_RELEASE_DATE
		)

		if (
			cached &&
			typeof cached === 'object' &&
			cached.trackNumber !== undefined
		) {
			const finalTrackNum =
				track.trackNumber > 0 ? track.trackNumber : cached.trackNumber
			const finalDiscNum = track.discNumber || cached.discNumber || 1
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
			if (meta && meta.releaseDate) {
				const finalTrackNum =
					track.trackNumber > 0 ? track.trackNumber : meta.trackNumber || 0
				const finalDiscNum = track.discNumber || meta.discNumber || 1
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
			const finalTrackNum =
				track.trackNumber > 0 ? track.trackNumber : cached?.trackNumber || 0
			return {
				...track,
				releaseDate: cached?.date || cached || null,
				trackNumber: finalTrackNum,
			}
		}

		try {
			const cachedTrackData = getCachedAlbumTrack(albumId, track.uri)
			if (cachedTrackData?.releaseDate) {
				const finalTrackNum =
					track.trackNumber > 0
						? track.trackNumber
						: cachedTrackData.trackNumber
				const finalDiscNum = cachedTrackData.discNumber || track.discNumber || 1
				setCachedReleaseDate(
					trackId,
					cachedTrackData.releaseDate,
					finalTrackNum,
					finalDiscNum
				).catch(() => {})
				return {
					...track,
					releaseDate: cachedTrackData.releaseDate,
					trackNumber: finalTrackNum,
					discNumber: finalDiscNum,
				}
			}

			const releaseDate = await getReleaseDatesForAlbum(albumId)

			let trackNumber = track.trackNumber > 0 ? track.trackNumber : 0
			let discNumber = track.discNumber || 1
			const loadedTrackData = getCachedAlbumTrack(albumId, track.uri)
			if (loadedTrackData) {
				if (trackNumber === 0) trackNumber = loadedTrackData.trackNumber
				discNumber = loadedTrackData.discNumber || discNumber
			}

			const finalReleaseDate =
				releaseDate || track.releaseDate || cached?.date || cached || null
			return {
				...track,
				releaseDate: finalReleaseDate,
				trackNumber: trackNumber,
				discNumber: discNumber,
			}
		} catch (error) {
			try {
				const meta = await fetchInternalTrackMetadata(trackId)
				if (meta && meta.album && meta.album.release_date) {
					const finalTrackNum = track.trackNumber > 0 ? track.trackNumber : 0
					const finalDiscNum = meta.discNumber || track.discNumber || 1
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
			} catch (e) {}
			console.error(
				`Error getting release date for track ${track.name} (album ${albumId}):`,
				error
			)
			const finalTrackNum =
				track.trackNumber > 0 ? track.trackNumber : cached?.trackNumber || 0
			return {
				...track,
				releaseDate: cached?.date || cached || track.releaseDate || null,
				trackNumber: finalTrackNum,
			}
		}
	}

	async function getTrackDetailsWithTrueReleaseDate(
		track,
		forceRefetch = false
	) {
		if (Spicetify.URI.isLocal(track.uri)) {
			return { ...track, trueReleaseDate: null }
		}
		const trackId = track.uri.split(':')[2]

		if (!forceRefetch) {
			const cached = await idb.get(
				'trueReleaseDates',
				trackId,
				CACHE_EXPIRE_RELEASE_DATE
			)
			if (cached && typeof cached === 'object' && cached.date !== undefined) {
				setExtraColMem('trueReleaseDates', trackId, cached)
				return {
					...track,
					trueReleaseDate: cached.date,
					trueReleaseDatePrecision:
						cached.precision || inferDatePrecision(cached.date),
					trueTrackNumber: getTrueTrackNumber(track, cached.trackNumber),
					trueDiscNumber:
						cached.discNumber !== undefined
							? cached.discNumber
							: track.discNumber || 1,
					trueAlbumId:
						cached.albumId ||
						track.albumId ||
						track.album?.id ||
						track.track?.album?.id ||
						'',
					trueAlbumName: cached.albumName || track.albumName || '',
					_exactAlbumIdFound: !!cached.albumId,
				}
			}
		}

		let targetIsrc = track.track?.external_ids?.isrc || track.external_ids?.isrc
		let targetDate =
			track.releaseDate ||
			track.album?.release_date ||
			track.track?.album?.release_date
		let targetPrecision =
			track.releaseDatePrecision ||
			track.album?.release_date_precision ||
			track.track?.album?.release_date_precision ||
			inferDatePrecision(targetDate)
		let targetPlaycount =
			track.playCount && track.playCount !== 'N/A' ? Number(track.playCount) : 0
		let targetDuration =
			track.durationMs ||
			track.durationMilis ||
			track.duration_ms ||
			track.track?.duration_ms ||
			0

		let albumType =
			track.albumType ||
			track.album_type ||
			track.album?.album_type ||
			track.track?.album?.album_type ||
			'album'
		let albumName =
			track.albumName || track.album?.name || track.track?.album?.name || ''
		const trackNumber = getTrueTrackNumber(track)
		let albumId =
			track.albumId || track.album?.id || track.track?.album?.id || ''

		if (!targetIsrc || !targetDate) {
			try {
				const metaMap = await fetchCoreMetadataBatch([track.uri])
				const coreMeta = metaMap.get(track.uri)
				if (coreMeta) {
					if (!targetIsrc) targetIsrc = coreMeta.isrc
					if (!targetDate) {
						targetDate = coreMeta.releaseDate
						targetPrecision =
							coreMeta.datePrecision || inferDatePrecision(coreMeta.releaseDate)
					} else if (!targetPrecision && coreMeta.datePrecision) {
						targetPrecision = coreMeta.datePrecision
					}
					if (!track.albumType && !track.album?.album_type)
						albumType = coreMeta.albumType
				}
			} catch (e) {}

			if (!targetIsrc || !targetDate) {
				try {
					const meta = await fetchInternalTrackMetadata(trackId)
					if (meta) {
						if (!targetIsrc) targetIsrc = meta.external_ids?.isrc
						if (!targetDate) {
							targetDate = meta.album?.release_date
							targetPrecision =
								meta.album?.release_date_precision ||
								inferDatePrecision(meta.album?.release_date)
						} else if (!targetPrecision && meta.album?.release_date_precision) {
							targetPrecision = meta.album.release_date_precision
						}
						if (!track.albumType && !track.album?.album_type)
							albumType = meta.albumType || meta.album?.album_type || 'album'
					}
				} catch (e) {}
			}
		}

		if (!targetPlaycount && !track._playCountChecked) {
			try {
				const pcRes = await fetchPlayCountsBatchNew([track.uri])
				targetPlaycount = pcRes.get(track.uri) || 0
			} catch (e) {}

			if (!targetPlaycount && Spicetify.GraphQL.Definitions.getTrack) {
				try {
					const res = await Spicetify.GraphQL.Request(
						Spicetify.GraphQL.Definitions.getTrack,
						{ uri: track.uri }
					)
					if (res?.data?.trackUnion?.playcount) {
						targetPlaycount = parseInt(res.data.trackUnion.playcount, 10) || 0
					}
				} catch (e) {}
			}
		}

		albumType = (albumType || 'album').toLowerCase()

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
			(track.allArtists || '').toLowerCase().includes('various artists')

		let isTargetTrustable = true
		if (isTargetComp) {
			const albumNameLower = albumName.toLowerCase()
			const hasSafeKeyword = SAFE_COMPILATION_KEYWORDS.some((kw) =>
				new RegExp(kw).test(albumNameLower)
			)
			if (!hasSafeKeyword) isTargetTrustable = false
		}

		const rawTrackName = track.songTitle || track.name || ''
		const cleanName = getCleanTitle(rawTrackName)
		const searchBaseName = rawTrackName
			.split(/[-(\[\/\u2010-\u2015\u2212]/)[0]
			.trim()
			.replace(/"/g, '')

		let artistName = getPrimaryArtistName(track)
		if (!artistName && track.artists && track.artists.length > 0) {
			artistName = track.artists[0]?.name
		}
		artistName = artistName || ''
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
			return searchTracks(query, 50).catch(() => ({ tracks: { items: [] } }))
		})

		const searchResultsArray = await Promise.all(searchPromises)

		let allItems = []
		searchResultsArray.forEach((res) => {
			if (res && res.tracks && res.tracks.items) {
				allItems.push(...res.tracks.items)
			}
		})

		let bestDate = isTargetTrustable ? targetDate : null
		let bestPrecision = isTargetTrustable ? targetPrecision : null
		let bestTrackNumber = trackNumber
		let bestDiscNumber = track.discNumber || track.disc_number || 1
		let bestAlbumName = albumName
		let bestAlbumId = albumId

		if (allItems.length > 0) {
			const itemUris = [...new Set(allItems.map((i) => i.uri))]
			const itemIds = itemUris.map((u) => u.split(':')[2])

			const metaMap = new Map()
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
							name: item.album?.name,
							release_date: coreData.releaseDate,
							release_date_precision:
								coreData?.datePrecision ||
								inferDatePrecision(coreData?.releaseDate),
							uri: item.album?.uri,
							id: item.album?.id,
							albumType: coreData?.albumType || 'album',
						},
						external_ids: { isrc: coreData?.isrc || null },
						trackNumber: item.trackNumber,
						discNumber: item.discNumber || 1,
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
						if (!m.album) m.album = {}
						m.album.albumType = m.albumType || m.album.album_type || 'album'
						if (!m.album.release_date_precision)
							m.album.release_date_precision = inferDatePrecision(
								m.album.release_date
							)
						metaMap.set(m.id, m)
					}
				})
			}

			const playsMap = await fetchPlayCountsBatchNew(itemUris).catch(
				() => new Map()
			)

			const targetArtistIds = (track.artists || [])
				.map((a) => a.id || (a.uri ? a.uri.split(':')[2] : null))
				.filter(Boolean)
			const targetArtistNames = (track.artists || []).map((a) =>
				a.name.toLowerCase().trim()
			)
			if (targetArtistNames.length === 0 && artistName)
				targetArtistNames.push(artistName.toLowerCase().trim())

			itemUris.forEach((uri) => {
				const id = uri.split(':')[2]
				const meta = metaMap.get(id)
				const playcount = playsMap.get(uri) || 0

				if (!meta || !meta.album || !meta.album.release_date) return

				const mAlbumType = (
					meta.album.albumType ||
					meta.albumType ||
					meta.album.album_type ||
					'album'
				).toLowerCase()
				const metaAllArtists = (meta.artists || [])
					.map((a) => a.name)
					.join(', ')
					.toLowerCase()
				const mIsComp =
					mAlbumType === 'compilation' ||
					mAlbumType === 'appears_on' ||
					metaAllArtists.includes('various artists')

				if (mIsComp) {
					const mAlbumNameLower = (meta.album.name || '').toLowerCase()
					const mHasSafeKeyword = SAFE_COMPILATION_KEYWORDS.some((kw) =>
						new RegExp(kw).test(mAlbumNameLower)
					)
					if (!mHasSafeKeyword) return
				}

				const metaName = meta.name || ''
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

				let isrcMatch = targetIsrc && meta.external_ids?.isrc === targetIsrc
				let playMatch = targetPlaycount > 0 && playcount === targetPlaycount

				let softMatch = false
				const metaBaseName = metaName
					.split(/[-(\[\/\u2010-\u2015\u2212]/)[0]
					.trim()
					.toLowerCase()
				const candBaseName = rawTrackName
					.split(/[-(\[\/\u2010-\u2015\u2212]/)[0]
					.trim()
					.toLowerCase()

				if (
					metaCleanName === cleanName ||
					(candBaseName === metaBaseName && candBaseName.length > 2)
				) {
					const metaArtistIds = (meta.artists || [])
						.map((a) => a.id || (a.uri ? a.uri.split(':')[2] : null))
						.filter(Boolean)

					let artistMatch = false
					if (targetArtistIds.length > 0 && metaArtistIds.length > 0) {
						artistMatch = targetArtistIds.some((id) =>
							metaArtistIds.includes(id)
						)
					} else {
						const metaArtistNames = (meta.artists || []).map((a) =>
							a.name.toLowerCase().trim()
						)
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
						meta.album.release_date_precision ||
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
						bestTrackNumber = meta.trackNumber > 0 ? meta.trackNumber : 0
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
		if (bestDate) setExtraColMem('trueReleaseDates', trackId, trdCacheVal)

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

	async function getTrackDetailsWithReleaseDateForFilter(track) {
		const trackWithStandardReleaseDate =
			await getTrackDetailsWithReleaseDate(track)

		if (trackWithStandardReleaseDate.releaseDate) {
			return trackWithStandardReleaseDate
		}

		let albumId
		if (track.albumId) {
			albumId = track.albumId
		} else if (track.albumUri) {
			albumId = track.albumUri.split(':')[2]
		} else {
			return trackWithStandardReleaseDate
		}

		if (Spicetify.URI.isLocal(track.uri)) return trackWithStandardReleaseDate
		const trackId = track.uri.split(':')[2]

		try {
			let releaseDate = null

			const meta = await fetchInternalTrackMetadata(trackId)
			if (meta && meta.album && meta.album.release_date) {
				releaseDate = meta.album.release_date
			}

			if (releaseDate) {
				return {
					...trackWithStandardReleaseDate,
					releaseDate: releaseDate,
				}
			}

			return trackWithStandardReleaseDate
		} catch (error) {
			return trackWithStandardReleaseDate
		}
	}

	async function processReleaseDatesConcurrently(
		tracks,
		updateProgress: (progress: number) => void = () => {},
		fetchFunction = getTrackDetailsWithReleaseDate,
		isCancelled = () => false
	) {
		const trackIds = [
			...new Set<ClientData>(
				tracks
					.map((t) => t.trackId || (t.uri ? t.uri.split(':')[2] : null))
					.filter(Boolean)
			),
		]
		const cachedMap = await idb.getMany(
			'releaseDates',
			trackIds,
			CACHE_EXPIRE_RELEASE_DATE
		)
		if (isCancelled()) return tracks

		const missingUris = []
		const results = new Array(tracks.length)

		tracks.forEach((track, index) => {
			if (Spicetify.URI.isLocal(track.uri)) {
				results[index] = {
					...track,
					releaseDate: null,
					trackNumber: track.trackNumber || 0,
					discNumber: track.discNumber || 1,
				}
				return
			}
			const trackId =
				track.trackId || (track.uri ? track.uri.split(':')[2] : null)
			let cached = trackId ? cachedMap.get(trackId) : null

			if (
				cached &&
				typeof cached === 'object' &&
				cached.trackNumber !== undefined
			) {
				const finalTrackNum =
					track.trackNumber > 0 ? track.trackNumber : cached.trackNumber
				const finalDiscNum = track.discNumber || cached.discNumber || 1
				if (trackId && cached.date !== undefined && cached.date !== null)
					setExtraColMem('releaseDates', trackId, cached.date)
				results[index] = {
					...track,
					releaseDate: cached.date,
					trackNumber: finalTrackNum,
					discNumber: finalDiscNum,
				}
			} else {
				missingUris.push({ track, index, trackId })
			}
		})

		if (missingUris.length > 0) {
			const BATCH_SIZE = 1000
			let processedCount = 0

			for (let i = 0; i < missingUris.length; i += BATCH_SIZE) {
				if (isCancelled()) return results
				const batch = missingUris.slice(i, i + BATCH_SIZE)
				const urisToFetch = batch.map((b) => b.track.uri)

				try {
					const fetchedMetaMap = await fetchCoreMetadataBatch(urisToFetch)
					if (isCancelled()) return results
					const entriesToSave = []

					for (const item of batch) {
						if (isCancelled()) break
						const { track, index, trackId } = item
						const meta = fetchedMetaMap.get(track.uri)

						if (meta && meta.releaseDate) {
							const finalTrackNum =
								track.trackNumber > 0
									? track.trackNumber
									: meta.trackNumber || 0
							const finalDiscNum = track.discNumber || meta.discNumber || 1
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
				updateProgress(Math.floor((processedCount / missingUris.length) * 100))
			}
		} else {
			updateProgress(100)
		}

		return results
	}

	async function processTrueReleaseDatesConcurrently(
		tracks,
		updateProgress: (progress: number) => void = () => {},
		isCancelled = () => false
	) {
		const trackIds = tracks
			.map((t) => t.trackId || (t.uri ? t.uri.split(':')[2] : null))
			.filter(Boolean)
		const cachedMap = await idb.getMany(
			'trueReleaseDates',
			trackIds,
			CACHE_EXPIRE_RELEASE_DATE
		)
		if (isCancelled()) return tracks

		const missingTracks = []
		const results = new Array(tracks.length)

		tracks.forEach((track, index) => {
			if (Spicetify.URI.isLocal(track.uri)) {
				results[index] = {
					...track,
					trueReleaseDate: null,
					trueTrackNumber: track.trackNumber || 0,
					trueAlbumName: track.albumName || '',
				}
				return
			}
			const trackId =
				track.trackId || (track.uri ? track.uri.split(':')[2] : null)
			let cached = trackId ? cachedMap.get(trackId) : null
			if (cached && typeof cached === 'object' && cached.date !== undefined) {
				const finalDiscNum =
					cached.discNumber !== undefined
						? cached.discNumber
						: track.discNumber || 1
				results[index] = {
					...track,
					trueReleaseDate: cached.date,
					trueReleaseDatePrecision:
						cached.precision || inferDatePrecision(cached.date),
					trueTrackNumber: getTrueTrackNumber(track, cached.trackNumber),
					trueDiscNumber: finalDiscNum,
					trueAlbumName:
						cached.albumName !== undefined
							? cached.albumName
							: track.albumName || '',
					trueAlbumId:
						cached.albumId !== undefined
							? cached.albumId
							: track.albumId ||
								track.album?.id ||
								track.track?.album?.id ||
								'',
				}
			} else {
				missingTracks.push({ track, index })
			}
		})

		if (missingTracks.length > 0) {
			const BATCH_SIZE = 1000
			let processedCount = 0

			for (let i = 0; i < missingTracks.length; i += BATCH_SIZE) {
				if (isCancelled()) return results
				const batch = missingTracks.slice(i, i + BATCH_SIZE)
				const urisToFetch = batch.map((b) => b.track.uri)
				const playCountUrisToFetch = batch
					.filter(
						(b) =>
							!(
								b.track.playCount &&
								b.track.playCount !== 'N/A' &&
								Number(b.track.playCount) > 0
							) && !b.track._playCountChecked
					)
					.map((b) => b.track.uri)

				const [fetchedMetaMap, fetchedPlaysMap] = await Promise.all([
					fetchCoreMetadataBatch(urisToFetch).catch((e) => {
						console.warn(
							'[BoxsMix] Batch core meta fetch failed in true dates',
							e
						)
						return new Map()
					}),
					playCountUrisToFetch.length > 0
						? fetchPlayCountsBatchNew(playCountUrisToFetch).catch(
								() => new Map()
							)
						: Promise.resolve(new Map()),
				])
				if (isCancelled()) return results

				const CONCURRENCY_LIMIT = 10
				const queue = [...batch]
				let currentIndex = 0

				const workers = Array(Math.min(CONCURRENCY_LIMIT, queue.length))
					.fill(null)
					.map(async () => {
						while (currentIndex < queue.length && !isCancelled()) {
							const { track, index } = queue[currentIndex++]

							const meta = fetchedMetaMap.get(track.uri)
							if (meta) {
								if (!track.track) track.track = {}
								if (!track.track.external_ids) track.track.external_ids = {}
								if (meta.isrc && !track.track.external_ids.isrc)
									track.track.external_ids.isrc = meta.isrc
								if (meta.releaseDate && !track.releaseDate)
									track.releaseDate = meta.releaseDate
								if (meta.datePrecision && !track.releaseDatePrecision)
									track.releaseDatePrecision = meta.datePrecision
								if (
									meta.albumType &&
									!track.albumType &&
									!track.album?.album_type
								)
									track.albumType = meta.albumType
							}
							if (
								fetchedPlaysMap.has(track.uri) &&
								!track._playCountChecked &&
								!(
									track.playCount &&
									track.playCount !== 'N/A' &&
									Number(track.playCount) > 0
								)
							) {
								const pc = fetchedPlaysMap.get(track.uri) || 0
								if (pc > 0) track.playCount = pc
								track._playCountChecked = true
							}

							results[index] = await getTrackDetailsWithTrueReleaseDate(track)

							processedCount++
							if (
								processedCount % 10 === 0 ||
								processedCount === missingTracks.length
							) {
								updateProgress(
									Math.floor((processedCount / missingTracks.length) * 100)
								)
							}
						}
					})
				await Promise.all(workers)
			}
		} else {
			updateProgress(100)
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
