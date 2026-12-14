import { toUint8Array } from '../../spotify/metadata/binary.ts'
import { fetchMetadataWithTimeout } from '../effects.ts'
import type {
	MetadataClient,
	MetadataEntityExtension,
	MetadataResponse,
} from '../../spotify/metadata/types.ts'

type TrackGenreConcept = {
	name: string
	score: number
	categories: Array<number>
}

export const SPOTIFY_TRACK_GENRE_MIN_SCORE = 0.05

const TRACK_GENRE_EXTENSION_KIND = 6
const nativeConceptTextDecoder = new TextDecoder()

function parseNativeTrackConceptsBuffer(rawBytes: unknown) {
	if (!rawBytes) return []
	const bytes = toUint8Array(rawBytes)
	const len = bytes.byteLength
	if (len === 0) return []
	const view = new DataView(bytes.buffer, bytes.byteOffset, len)
	const results: Array<TrackGenreConcept> = []
	let pos = 0

	const readVarint = (limit = len) => {
		let val = 0n,
			shift = 0n
		while (pos < limit) {
			const b = bytes[pos++]
			val |= BigInt(b & 0x7f) << shift
			if (!(b & 0x80)) return val
			shift += 7n
			if (shift > 63n) return null
		}
		return null
	}

	while (pos < len) {
		const tagBig = readVarint(len)
		if (!tagBig) break
		const tag = Number(tagBig)
		const field = tag >>> 3
		const wire = tag & 7

		if (field === 1 && wire === 2) {
			const msgLenBig = readVarint(len)
			if (msgLenBig === null) break
			const msgLen = Number(msgLenBig)
			if (!Number.isFinite(msgLen) || msgLen < 0 || pos + msgLen > len) break
			const end = pos + msgLen
			let conceptName = ''
			let score = 0.5
			const categories: Array<number> = []

			while (pos < end) {
				const subTagBig = readVarint(end)
				if (!subTagBig) break
				const subTag = Number(subTagBig)
				const subField = subTag >>> 3
				const subWire = subTag & 7

				if (subField === 1 && subWire === 2) {
					const sLenBig = readVarint(end)
					if (sLenBig === null) break
					const sLen = Number(sLenBig)
					if (sLen >= 0 && pos + sLen <= end) {
						conceptName = nativeConceptTextDecoder
							.decode(bytes.subarray(pos, pos + sLen))
							.toLowerCase()
							.trim()
						pos += sLen
					} else {
						break
					}
				} else if (subField === 2 && subWire === 5) {
					if (pos + 4 <= end) {
						const fVal = view.getFloat32(pos, true)
						score = Number.isFinite(fVal) ? fVal : 0.5
						pos += 4
					} else {
						break
					}
				} else if (subField === 2 && subWire === 1) {
					if (pos + 8 <= end) {
						const fVal = view.getFloat64(pos, true)
						score = Number.isFinite(fVal) ? fVal : 0.5
						pos += 8
					} else {
						break
					}
				} else if (subField === 3 && subWire === 2) {
					const cLenBig = readVarint(end)
					if (cLenBig === null) break
					const cLen = Number(cLenBig)
					if (cLen >= 0 && pos + cLen <= end) {
						const catEnd = pos + cLen
						while (pos < catEnd) {
							const cidBig = readVarint(catEnd)
							if (cidBig === null) break
							categories.push(Number(cidBig))
						}
						pos = catEnd
					} else {
						break
					}
				} else if (subField === 3 && subWire === 0) {
					const cidBig = readVarint(end)
					if (cidBig === null) break
					categories.push(Number(cidBig))
				} else if (subWire === 0) {
					if (readVarint(end) === null) break
				} else if (subWire === 1) {
					if (pos + 8 > end) break
					pos += 8
				} else if (subWire === 2) {
					const skipLenBig = readVarint(end)
					if (skipLenBig === null) break
					const skipLen = Number(skipLenBig)
					if (skipLen >= 0 && pos + skipLen <= end) {
						pos += skipLen
					} else {
						break
					}
				} else if (subWire === 5) {
					if (pos + 4 > end) break
					pos += 4
				} else {
					break
				}
			}
			pos = end

			if (conceptName.startsWith('spotify:concept:')) {
				conceptName = conceptName.slice(16).trim()
			}
			conceptName = conceptName.replace(/_/g, ' ').trim()

			if (conceptName && conceptName !== 'track') {
				results.push({
					name: conceptName,
					score: Math.max(0.01, Math.min(1.0, score)),
					categories,
				})
			}
		} else if (wire === 0) {
			if (readVarint(len) === null) break
		} else if (wire === 1) {
			if (pos + 8 > len) break
			pos += 8
		} else if (wire === 2) {
			const skipLenBig = readVarint(len)
			if (skipLenBig === null) break
			const skipLen = Number(skipLenBig)
			if (skipLen >= 0 && pos + skipLen <= len) {
				pos += skipLen
			} else {
				break
			}
		} else if (wire === 5) {
			if (pos + 4 > len) break
			pos += 4
		} else {
			break
		}
	}

	if (results.length === 0) return []
	const uniqueMap = new Map<string, TrackGenreConcept>()
	results.forEach((r) => {
		const prev = uniqueMap.get(r.name)
		if (!prev) {
			uniqueMap.set(r.name, {
				name: r.name,
				score: r.score,
				categories: r.categories,
			})
		} else {
			if (r.score > prev.score) prev.score = r.score
			for (const cid of r.categories) {
				if (!prev.categories.includes(cid)) prev.categories.push(cid)
			}
		}
	})

	return Array.from(uniqueMap.values()).toSorted((a, b) => b.score - a.score)
}

function readTrackGenreEntities(response: MetadataResponse | null | undefined) {
	const extensions = response?.extension
	return (
		extensions?.find(
			(entry) => entry.extensionKind === TRACK_GENRE_EXTENSION_KIND
		) ?? extensions?.[0]
	)?.entityExtension
}

export function readNativeTrackGenres(
	item: MetadataEntityExtension | undefined
) {
	if (!item) return
	const status = item.header?.statusCode
	if (status !== undefined && status !== 200 && status !== 404) return
	if (status === 404 || item.header?.isEmpty) return []
	const value = item.extensionData?.value
	if (value) return parseNativeTrackConceptsBuffer(value)
}

export function createNativeTrackGenres(
	getMetadataClient: () => MetadataClient | null
) {
	const nativeSpotifyTrackGenreCache = new Map<
		string,
		Array<TrackGenreConcept>
	>()
	const pendingNativeTrackGenreFetches = new Map<
		string,
		Promise<Array<TrackGenreConcept>>
	>()

	const setNativeTrackGenreCache = (
		uri: string,
		val: Array<TrackGenreConcept>
	) => {
		nativeSpotifyTrackGenreCache.set(uri, val)
		if (nativeSpotifyTrackGenreCache.size > 5000) {
			const oldest = nativeSpotifyTrackGenreCache.keys().next()
			if (!oldest.done) nativeSpotifyTrackGenreCache.delete(oldest.value)
		}
	}

	async function fetchNativeSpotifyTrackGenres(trackUri: string) {
		if (!trackUri || !trackUri.startsWith('spotify:track:')) return []
		const cached = nativeSpotifyTrackGenreCache.get(trackUri)
		if (cached) return cached
		const pending = pendingNativeTrackGenreFetches.get(trackUri)
		if (pending) return await pending

		const promise = (async () => {
			try {
				const client = getMetadataClient()
				if (!client) return []

				const response = await fetchMetadataWithTimeout(
					client,
					{
						extensionQuery: [
							{
								extensionKind: TRACK_GENRE_EXTENSION_KIND,
								entityUri: [trackUri],
							},
						],
					},
					15000
				)

				const entities = readTrackGenreEntities(response)
				const item =
					entities?.find((entry) => entry.entityUri === trackUri) ??
					entities?.[0]
				const parsed = readNativeTrackGenres(item)
				if (!parsed) return []
				setNativeTrackGenreCache(trackUri, parsed)
				return parsed
			} catch (e) {
				console.warn(
					'[BoxsMix] Failed to fetch Native Spotify Track Genres:',
					e
				)
				return []
			}
		})()

		pendingNativeTrackGenreFetches.set(trackUri, promise)
		try {
			return await promise
		} finally {
			pendingNativeTrackGenreFetches.delete(trackUri)
		}
	}

	async function fetchNativeSpotifyTrackGenresBatch(
		trackUris: ReadonlyArray<string | null | undefined> | null | undefined
	) {
		const finalMap = new Map<string, Array<TrackGenreConcept>>()
		if (!trackUris?.length) return finalMap

		try {
			const validUris = [
				...new Set(
					trackUris.filter((uri): uri is string =>
						uri ? uri.startsWith('spotify:track:') : false
					)
				),
			]
			if (validUris.length === 0) return finalMap

			const missingUris: Array<string> = []
			for (const uri of validUris) {
				const cached = nativeSpotifyTrackGenreCache.get(uri)
				if (cached) {
					finalMap.set(uri, cached)
				} else {
					missingUris.push(uri)
				}
			}
			if (missingUris.length === 0) return finalMap

			const client = getMetadataClient()
			if (!client) return finalMap

			const BATCH_SIZE = 1000
			for (let i = 0; i < missingUris.length; i += BATCH_SIZE) {
				const batch = missingUris.slice(i, i + BATCH_SIZE)

				try {
					const response = await fetchMetadataWithTimeout(client, {
						extensionQuery: [
							{ extensionKind: TRACK_GENRE_EXTENSION_KIND, entityUri: batch },
						],
					})

					readTrackGenreEntities(response)?.forEach(
						(item: MetadataEntityExtension | null | undefined) => {
							if (!item?.entityUri) return
							const parsed = readNativeTrackGenres(item)
							if (!parsed) return
							finalMap.set(item.entityUri, parsed)
							setNativeTrackGenreCache(item.entityUri, parsed)
						}
					)
				} catch (batchError) {
					console.warn(
						`[BoxsMix] Failed to fetch Native Spotify Track Genres Batch for slice ${i}-${i + BATCH_SIZE}:`,
						batchError
					)
				}
			}

			return finalMap
		} catch (e) {
			console.warn(
				'[BoxsMix] Failed to fetch Native Spotify Track Genres Batch:',
				e
			)
			return finalMap
		}
	}

	return {
		fetchNativeSpotifyTrackGenres,
		fetchNativeSpotifyTrackGenresBatch,
		nativeSpotifyTrackGenreCache,
		setNativeTrackGenreCache,
	}
}
