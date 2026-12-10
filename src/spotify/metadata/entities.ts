import {
	bytesToHex,
	hexToBase62,
	protoTextDecoder,
	toUint8Array,
} from './binary.ts'

function parseDateProtobuf(rawBytes) {
	const bytes = toUint8Array(rawBytes)
	let year = null,
		month = null,
		day = null
	let i = 0
	const len = bytes.length
	const readVarint = () => {
		let val = 0n,
			shift = 0n
		while (i < len) {
			const b = bytes[i++]
			val |= BigInt(b & 0x7f) << shift
			if (!(b & 0x80)) return val
			shift += 7n
			if (shift > 63n) return null
		}
		return null
	}
	while (i < len) {
		const tagBig = readVarint()
		if (tagBig === null) break
		const tag = Number(tagBig)
		const field = tag >>> 3
		const wire = tag & 7
		if (wire !== 0) break
		const vBig = readVarint()
		if (vBig === null) break
		const decoded = Number((vBig >> 1n) ^ -(vBig & 1n))
		if (field === 1) year = decoded
		else if (field === 2) month = decoded
		else if (field === 3) day = decoded
	}
	if (year) {
		return {
			date: `${year}-${String(month || 1).padStart(2, '0')}-${String(day || 1).padStart(2, '0')}`,
			precision: day ? 'day' : month ? 'month' : 'year',
		}
	}
	return null
}

export function extractCoreMetadataFromExtKind10(
	rawBytes,
	fallbackTrackId = null
) {
	const bytes = toUint8Array(rawBytes)
	const len = bytes.length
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
	const decodeSint = (vBig) => Number((vBig >> 1n) ^ -(vBig & 1n))
	const skipWire = (wire, limit = len) => {
		if (wire === 0) {
			if (readVarint(limit) === null) return false
		} else if (wire === 1) {
			if (pos + 8 > limit) return false
			pos += 8
		} else if (wire === 2) {
			const lBig = readVarint(limit)
			if (lBig === null) return false
			const l = Number(lBig)
			if (!Number.isFinite(l) || l < 0 || pos + l > limit) return false
			pos += l
		} else if (wire === 5) {
			if (pos + 4 > limit) return false
			pos += 4
		} else {
			return false
		}
		return true
	}
	const parseImageGroup = (groupEnd) => {
		const images = []
		while (pos < groupEnd) {
			const gTagBig = readVarint(groupEnd)
			if (!gTagBig) break
			const gTag = Number(gTagBig)
			const gField = gTag >>> 3
			const gWire = gTag & 7
			if (gField === 1 && gWire === 2) {
				const iLenBig = readVarint(groupEnd)
				if (iLenBig === null) break
				const iLen = Number(iLenBig)
				if (iLen < 0 || pos + iLen > groupEnd) break
				const imgEnd = pos + iLen
				let fileHex = null,
					width = 0,
					height = 0
				while (pos < imgEnd) {
					const imTagBig = readVarint(imgEnd)
					if (!imTagBig) break
					const imTag = Number(imTagBig)
					const imField = imTag >>> 3
					const imWire = imTag & 7
					if (imField === 1 && imWire === 2) {
						const fLenBig = readVarint(imgEnd)
						if (fLenBig === null) break
						const fLen = Number(fLenBig)
						if (fLen < 0 || pos + fLen > imgEnd) break
						fileHex = bytesToHex(bytes.subarray(pos, pos + fLen))
						pos += fLen
					} else if ((imField === 3 || imField === 4) && imWire === 0) {
						const vBig = readVarint(imgEnd)
						if (vBig === null) break
						const dim = decodeSint(vBig)
						if (imField === 3) width = dim
						else height = dim
					} else if (!skipWire(imWire, imgEnd)) {
						break
					}
				}
				pos = imgEnd
				if (fileHex)
					images.push({
						url: `https://i.scdn.co/image/${fileHex}`,
						width,
						height,
					})
			} else if (!skipWire(gWire, groupEnd)) {
				break
			}
		}
		pos = groupEnd
		images.sort((a, b) => (b.width || 0) - (a.width || 0))
		return images
	}

	let id = null
	let name = null
	let isrc = null
	let releaseDate = null
	let datePrecision = null
	let albumTypeEnum = 1
	let albumId = null
	let albumName = null
	let albumLabel = null
	let albumImages = []
	let trackNumber = 0
	let discNumber = 1
	let durationMs = null
	let popularity = null
	let explicit = false
	let hasLyrics = false
	const artists = []
	const currentYear = new Date().getFullYear()

	try {
		while (pos < len) {
			const tagBig = readVarint(len)
			if (!tagBig) break
			const tag = Number(tagBig)
			const field = tag >>> 3
			const wire = tag & 7

			if (field === 1 && wire === 2) {
				const fLen = Number(readVarint(len))
				if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > len) break
				if (fLen === 16)
					id = hexToBase62(bytesToHex(bytes.subarray(pos, pos + fLen)))
				pos += fLen
			} else if (field === 2 && wire === 2) {
				const fLen = Number(readVarint(len))
				if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > len) break
				name = protoTextDecoder.decode(bytes.subarray(pos, pos + fLen))
				pos += fLen
			} else if (field === 3 && wire === 2) {
				const aLen = Number(readVarint(len))
				if (!Number.isFinite(aLen) || aLen < 0 || pos + aLen > len) break
				const albumEnd = pos + aLen
				while (pos < albumEnd) {
					const aTagBig = readVarint(albumEnd)
					if (!aTagBig) break
					const aTag = Number(aTagBig)
					const aField = aTag >>> 3
					const aWire = aTag & 7

					if (aField === 1 && aWire === 2) {
						const gLen = Number(readVarint(albumEnd))
						if (!Number.isFinite(gLen) || gLen < 0 || pos + gLen > albumEnd)
							break
						if (gLen === 16)
							albumId = hexToBase62(bytesToHex(bytes.subarray(pos, pos + gLen)))
						pos += gLen
					} else if (aField === 2 && aWire === 2) {
						const nLen = Number(readVarint(albumEnd))
						if (!Number.isFinite(nLen) || nLen < 0 || pos + nLen > albumEnd)
							break
						albumName = protoTextDecoder.decode(bytes.subarray(pos, pos + nLen))
						pos += nLen
					} else if (aField === 4 && aWire === 0) {
						const vBig = readVarint(albumEnd)
						if (vBig === null) break
						albumTypeEnum = Number(vBig)
					} else if (aField === 5 && aWire === 2) {
						const lLen = Number(readVarint(albumEnd))
						if (!Number.isFinite(lLen) || lLen < 0 || pos + lLen > albumEnd)
							break
						albumLabel = protoTextDecoder.decode(
							bytes.subarray(pos, pos + lLen)
						)
						pos += lLen
					} else if (aField === 6 && aWire === 2) {
						const dLen = Number(readVarint(albumEnd))
						if (!Number.isFinite(dLen) || dLen < 0 || pos + dLen > albumEnd)
							break
						const dBytes = bytes.subarray(pos, pos + dLen)
						pos += dLen
						if (!releaseDate) {
							const parsed = parseDateProtobuf(dBytes)
							if (parsed?.date) {
								const y = parseInt(parsed.date.split('-')[0], 10)
								if (y >= 1800 && y <= currentYear + 2) {
									releaseDate = parsed.date
									datePrecision = parsed.precision
								}
							}
						}
					} else if (aField === 17 && aWire === 2) {
						const cLen = Number(readVarint(albumEnd))
						if (!Number.isFinite(cLen) || cLen < 0 || pos + cLen > albumEnd)
							break
						albumImages = parseImageGroup(pos + cLen)
					} else if (!skipWire(aWire, albumEnd)) {
						break
					}
				}
				pos = albumEnd
			} else if (field === 4 && wire === 2) {
				const arLen = Number(readVarint(len))
				if (!Number.isFinite(arLen) || arLen < 0 || pos + arLen > len) break
				const arEnd = pos + arLen
				let arId = null,
					arName = null
				while (pos < arEnd) {
					const arTagBig = readVarint(arEnd)
					if (!arTagBig) break
					const arTag = Number(arTagBig)
					const arField = arTag >>> 3
					const arWire = arTag & 7
					if (arField === 1 && arWire === 2) {
						const gLen = Number(readVarint(arEnd))
						if (!Number.isFinite(gLen) || gLen < 0 || pos + gLen > arEnd) break
						if (gLen === 16)
							arId = hexToBase62(bytesToHex(bytes.subarray(pos, pos + gLen)))
						pos += gLen
					} else if (arField === 2 && arWire === 2) {
						const nLen = Number(readVarint(arEnd))
						if (!Number.isFinite(nLen) || nLen < 0 || pos + nLen > arEnd) break
						arName = protoTextDecoder.decode(bytes.subarray(pos, pos + nLen))
						pos += nLen
					} else if (!skipWire(arWire, arEnd)) {
						break
					}
				}
				pos = arEnd
				if (arId || arName) {
					artists.push({
						id: arId,
						name: arName,
						uri: arId ? `spotify:artist:${arId}` : null,
					})
				}
			} else if (field === 5 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				trackNumber = decodeSint(vBig)
			} else if (field === 6 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				discNumber = decodeSint(vBig) || 1
			} else if (field === 7 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				durationMs = decodeSint(vBig)
			} else if (field === 8 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				const p = decodeSint(vBig)
				if (Number.isFinite(p) && p >= 0 && p <= 100) popularity = p
			} else if (field === 9 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				explicit = vBig !== 0n
			} else if (field === 10 && wire === 2) {
				const eLen = Number(readVarint(len))
				if (!Number.isFinite(eLen) || eLen < 0 || pos + eLen > len) break
				const extEnd = pos + eLen
				let extType = null,
					extVal = null
				while (pos < extEnd) {
					const eTagBig = readVarint(extEnd)
					if (!eTagBig) break
					const eTag = Number(eTagBig)
					const eField = eTag >>> 3
					const eWire = eTag & 7
					if ((eField === 1 || eField === 2) && eWire === 2) {
						const sLen = Number(readVarint(extEnd))
						if (!Number.isFinite(sLen) || sLen < 0 || pos + sLen > extEnd) break
						const s = protoTextDecoder.decode(bytes.subarray(pos, pos + sLen))
						pos += sLen
						if (eField === 1) extType = s
						else extVal = s
					} else if (!skipWire(eWire, extEnd)) {
						break
					}
				}
				pos = extEnd
				if (!isrc && extType === 'isrc' && extVal) isrc = extVal
			} else if (field === 18 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				hasLyrics = vBig !== 0n
			} else if (!skipWire(wire, len)) {
				break
			}
		}
	} catch {}

	const ALBUM_TYPE_MAP = { 1: 'album', 2: 'single', 3: 'compilation', 4: 'ep' }
	const albumType = ALBUM_TYPE_MAP[albumTypeEnum] || 'album'
	const finalId = id || fallbackTrackId
	const finalPopularity =
		popularity !== null ? popularity : pos >= len && (id || name) ? 0 : null

	return {
		id: finalId,
		uri: finalId ? `spotify:track:${finalId}` : null,
		name,
		isrc,
		releaseDate,
		datePrecision,
		albumType,
		popularity: finalPopularity,
		explicit,
		trackNumber,
		discNumber,
		duration_ms: durationMs,
		has_lyrics: hasLyrics,
		album: {
			id: albumId,
			uri: albumId ? `spotify:album:${albumId}` : null,
			name: albumName,
			label: albumLabel,
			album_type: albumType,
			release_date: releaseDate,
			release_date_precision: datePrecision,
			images: albumImages,
		},
		artists,
		external_ids: isrc ? { isrc } : {},
	}
}

export function extractAlbumMetadataFromExtKind9(
	rawBytes,
	fallbackAlbumId = null
) {
	const bytes = toUint8Array(rawBytes)
	const len = bytes.length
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
	const decodeSint = (vBig) => Number((vBig >> 1n) ^ -(vBig & 1n))
	const skipWire = (wire, limit = len) => {
		if (wire === 0) {
			if (readVarint(limit) === null) return false
		} else if (wire === 1) {
			if (pos + 8 > limit) return false
			pos += 8
		} else if (wire === 2) {
			const lBig = readVarint(limit)
			if (lBig === null) return false
			const l = Number(lBig)
			if (!Number.isFinite(l) || l < 0 || pos + l > limit) return false
			pos += l
		} else if (wire === 5) {
			if (pos + 4 > limit) return false
			pos += 4
		} else {
			return false
		}
		return true
	}

	let id = null
	let name = null
	let albumTypeEnum = 1
	let releaseDate = null
	let datePrecision = null
	let popularity = null
	const trackUris = []
	const images = []

	try {
		while (pos < len) {
			const tagBig = readVarint(len)
			if (!tagBig) break
			const tag = Number(tagBig)
			const field = tag >>> 3
			const wire = tag & 7

			if (field === 1 && wire === 2) {
				const fLen = Number(readVarint(len))
				if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > len) break
				if (fLen === 16)
					id = hexToBase62(bytesToHex(bytes.subarray(pos, pos + fLen)))
				pos += fLen
			} else if (field === 2 && wire === 2) {
				const fLen = Number(readVarint(len))
				if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > len) break
				name = protoTextDecoder.decode(bytes.subarray(pos, pos + fLen))
				pos += fLen
			} else if (field === 4 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				albumTypeEnum = Number(vBig)
			} else if (field === 6 && wire === 2) {
				const dLen = Number(readVarint(len))
				if (!Number.isFinite(dLen) || dLen < 0 || pos + dLen > len) break
				const parsed = parseDateProtobuf(bytes.subarray(pos, pos + dLen))
				pos += dLen
				if (parsed?.date) {
					releaseDate = parsed.date
					datePrecision = parsed.precision
				}
			} else if (field === 7 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				const p = decodeSint(vBig)
				if (Number.isFinite(p) && p >= 0 && p <= 100) popularity = p
			} else if (field === 11 && wire === 2) {
				const dLen = Number(readVarint(len))
				if (!Number.isFinite(dLen) || dLen < 0 || pos + dLen > len) break
				const discEnd = pos + dLen
				while (pos < discEnd) {
					const dTagBig = readVarint(discEnd)
					if (!dTagBig) break
					const dTag = Number(dTagBig)
					const dField = dTag >>> 3
					const dWire = dTag & 7
					if (dField === 3 && dWire === 2) {
						const tLen = Number(readVarint(discEnd))
						if (!Number.isFinite(tLen) || tLen < 0 || pos + tLen > discEnd)
							break
						const trkEnd = pos + tLen
						while (pos < trkEnd) {
							const tTagBig = readVarint(trkEnd)
							if (!tTagBig) break
							const tTag = Number(tTagBig)
							const tField = tTag >>> 3
							const tWire = tTag & 7
							if (tField === 1 && tWire === 2) {
								const gLen = Number(readVarint(trkEnd))
								if (!Number.isFinite(gLen) || gLen < 0 || pos + gLen > trkEnd)
									break
								if (gLen === 16)
									trackUris.push(
										`spotify:track:${hexToBase62(bytesToHex(bytes.subarray(pos, pos + gLen)))}`
									)
								pos += gLen
							} else if (!skipWire(tWire, trkEnd)) {
								break
							}
						}
						pos = trkEnd
					} else if (!skipWire(dWire, discEnd)) {
						break
					}
				}
				pos = discEnd
			} else if (field === 17 && wire === 2) {
				const cLen = Number(readVarint(len))
				if (!Number.isFinite(cLen) || cLen < 0 || pos + cLen > len) break
				const groupEnd = pos + cLen
				while (pos < groupEnd) {
					const gTagBig = readVarint(groupEnd)
					if (!gTagBig) break
					const gTag = Number(gTagBig)
					const gField = gTag >>> 3
					const gWire = gTag & 7
					if (gField === 1 && gWire === 2) {
						const iLen = Number(readVarint(groupEnd))
						if (!Number.isFinite(iLen) || iLen < 0 || pos + iLen > groupEnd)
							break
						const imgEnd = pos + iLen
						let fileHex = null,
							width = 0,
							height = 0
						while (pos < imgEnd) {
							const imTagBig = readVarint(imgEnd)
							if (!imTagBig) break
							const imTag = Number(imTagBig)
							const imField = imTag >>> 3
							const imWire = imTag & 7
							if (imField === 1 && imWire === 2) {
								const fLen = Number(readVarint(imgEnd))
								if (!Number.isFinite(fLen) || fLen < 0 || pos + fLen > imgEnd)
									break
								fileHex = bytesToHex(bytes.subarray(pos, pos + fLen))
								pos += fLen
							} else if ((imField === 3 || imField === 4) && imWire === 0) {
								const vBig = readVarint(imgEnd)
								if (vBig === null) break
								const dim = decodeSint(vBig)
								if (imField === 3) width = dim
								else height = dim
							} else if (!skipWire(imWire, imgEnd)) {
								break
							}
						}
						pos = imgEnd
						if (fileHex)
							images.push({
								url: `https://i.scdn.co/image/${fileHex}`,
								width,
								height,
							})
					} else if (!skipWire(gWire, groupEnd)) {
						break
					}
				}
				pos = groupEnd
			} else if (!skipWire(wire, len)) {
				break
			}
		}
	} catch {}

	images.sort((a, b) => (b.width || 0) - (a.width || 0))
	const ALBUM_TYPE_MAP = { 1: 'album', 2: 'single', 3: 'compilation', 4: 'ep' }
	return {
		id: id || fallbackAlbumId,
		name,
		albumType: ALBUM_TYPE_MAP[albumTypeEnum] || 'album',
		releaseDate,
		datePrecision,
		popularity,
		trackUris,
		images,
	}
}
