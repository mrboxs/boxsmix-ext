import type { ClientData } from '../../spotify/host.ts'
import { toUint8Array } from '../../spotify/metadata/binary.ts'
import { fetchMetadataWithTimeout } from '../effects.ts'
import type { MetadataClient } from '../../spotify/metadata/types.ts'

export const SPOTIFY_TRACK_GENRE_MIN_SCORE = 0.05

const nativeConceptTextDecoder = new TextDecoder()

export function parseNativeTrackConceptsBuffer(rawBytes) {
	if (!rawBytes) return []
	const bytes = toUint8Array(rawBytes)
	const len = bytes.byteLength
	if (len === 0) return []
	const view = new DataView(bytes.buffer, bytes.byteOffset, len)
	const results = []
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
			const categories = []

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
	const uniqueMap = new Map()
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
			if (r.categories?.length) {
				for (const cid of r.categories) {
					if (!prev.categories.includes(cid)) prev.categories.push(cid)
				}
			}
		}
	})

	return Array.from(uniqueMap.values()).sort((a, b) => b.score - a.score)
}

export function createNativeTrackGenres(
	getMetadataClient: () => MetadataClient | null
) {
	const nativeSpotifyTrackGenreCache = new Map()
	const pendingNativeTrackGenreFetches = new Map()

	const setNativeTrackGenreCache = (uri, val) => {
		nativeSpotifyTrackGenreCache.set(uri, val)
		if (nativeSpotifyTrackGenreCache.size > 5000) {
			nativeSpotifyTrackGenreCache.delete(
				nativeSpotifyTrackGenreCache.keys().next().value
			)
		}
	}

	async function fetchNativeSpotifyTrackGenres(trackUri) {
		if (!trackUri || !trackUri.startsWith('spotify:track:')) return []
		if (nativeSpotifyTrackGenreCache.has(trackUri)) {
			return nativeSpotifyTrackGenreCache.get(trackUri)
		}
		if (pendingNativeTrackGenreFetches.has(trackUri)) {
			return await pendingNativeTrackGenreFetches.get(trackUri)
		}

		const promise = (async () => {
			try {
				const client = getMetadataClient()
				if (!client) return []

				const response = await fetchMetadataWithTimeout(
					client,
					{ extensionQuery: [{ extensionKind: 6, entityUri: [trackUri] }] },
					15000
				)

				const ext =
					response?.extension?.find((e) => e.extensionKind === 6) ||
					response?.extension?.[0]
				const item =
					ext?.entityExtension?.find((e) => e.entityUri === trackUri) ||
					ext?.entityExtension?.[0]
				const status = item?.header?.statusCode
				if (status !== undefined && status !== 200 && status !== 404) return []
				const parsed =
					status === 404 || item?.header?.isEmpty || !item?.extensionData?.value
						? []
						: parseNativeTrackConceptsBuffer(item.extensionData.value)
				setNativeTrackGenreCache(trackUri, parsed)
				return parsed
			} catch (e) {
				console.warn(
					'[BoxsMix] Failed to fetch Native Spotify Track Genres:',
					e
				)
				return []
			} finally {
				pendingNativeTrackGenreFetches.delete(trackUri)
			}
		})()

		pendingNativeTrackGenreFetches.set(trackUri, promise)
		return await promise
	}

	async function fetchNativeSpotifyTrackGenresBatch(trackUris) {
		const finalMap = new Map()
		if (!trackUris || trackUris.length === 0) return finalMap
		trackUris.forEach((uri) => finalMap.set(uri, []))

		try {
			const validUris = [
				...new Set<ClientData>(
					trackUris.filter((uri) => uri && uri.startsWith('spotify:track:'))
				),
			]
			if (validUris.length === 0) return finalMap

			const missingUris = []
			for (const uri of validUris) {
				if (nativeSpotifyTrackGenreCache.has(uri)) {
					finalMap.set(uri, nativeSpotifyTrackGenreCache.get(uri))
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
						extensionQuery: [{ extensionKind: 6, entityUri: batch }],
					})

					const ext =
						response?.extension?.find((e) => e.extensionKind === 6) ||
						response?.extension?.[0]
					if (ext?.entityExtension) {
						ext.entityExtension.forEach((item) => {
							if (!item?.entityUri) return
							const status = item?.header?.statusCode
							if (status !== undefined && status !== 200 && status !== 404)
								return
							const parsed =
								status === 404 ||
								item?.header?.isEmpty ||
								!item?.extensionData?.value
									? []
									: parseNativeTrackConceptsBuffer(item.extensionData.value)
							finalMap.set(item.entityUri, parsed)
							setNativeTrackGenreCache(item.entityUri, parsed)
						})
					}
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
