import {
	bytesToHex,
	hexToBase62,
	protoTextDecoder,
	toUint8Array,
} from './binary.ts'

const ALBUM_TYPES: Partial<
	Record<number, 'album' | 'single' | 'compilation' | 'ep'>
> = {
	1: 'album',
	2: 'single',
	3: 'compilation',
	4: 'ep',
}

function parseDateProtobuf(bytes: Uint8Array) {
	const reader = createEntityReader(bytes)
	let year = null,
		month = null,
		day = null
	while (reader.position < bytes.length) {
		const tagBig = reader.readVarint()
		if (tagBig === null) break
		const tag = Number(tagBig)
		const field = tag >>> 3
		const wire = tag & 7
		if (wire !== 0) break
		const vBig = reader.readVarint()
		if (vBig === null) break
		const decoded = decodeSint(vBig)
		if (field === 1) year = decoded
		else if (field === 2) month = decoded
		else if (field === 3) day = decoded
	}
	if (year) {
		const monthPart = month ? String(month).padStart(2, '0') : '01'
		const dayPart = day ? String(day).padStart(2, '0') : '01'
		return {
			date: `${year}-${monthPart}-${dayPart}`,
			precision: day ? 'day' : month ? 'month' : 'year',
		}
	}
	return null
}

function createEntityReader(bytes: Uint8Array) {
	const len = bytes.length
	const reader = {
		position: 0,
		readVarint(this: void, limit = len) {
			let val = 0n,
				shift = 0n
			while (reader.position < limit) {
				const b = bytes[reader.position++]
				val |= BigInt(b & 0x7f) << shift
				if (!(b & 0x80)) return val
				shift += 7n
				if (shift > 63n) return null
			}
			return null
		},
		skipWire(this: void, wire: number, limit = len) {
			if (wire === 0) {
				if (reader.readVarint(limit) === null) return false
			} else if (wire === 1) {
				if (reader.position + 8 > limit) return false
				reader.position += 8
			} else if (wire === 2) {
				const lBig = reader.readVarint(limit)
				if (lBig === null) return false
				const l = Number(lBig)
				if (!Number.isFinite(l) || l < 0 || reader.position + l > limit) {
					return false
				}
				reader.position += l
			} else if (wire === 5) {
				if (reader.position + 4 > limit) return false
				reader.position += 4
			} else {
				return false
			}
			return true
		},
	}
	return reader
}

const decodeSint = (value: bigint) => Number((value >> 1n) ^ -(value & 1n))

function parseImageGroup(
	bytes: Uint8Array,
	reader: ReturnType<typeof createEntityReader>,
	groupEnd: number
) {
	const { readVarint, skipWire } = reader
	const images = []
	while (reader.position < groupEnd) {
		const gTagBig = readVarint(groupEnd)
		if (!gTagBig) break
		const gTag = Number(gTagBig)
		const gField = gTag >>> 3
		const gWire = gTag & 7
		if (gField === 1 && gWire === 2) {
			const iLenBig = readVarint(groupEnd)
			if (iLenBig === null) break
			const iLen = Number(iLenBig)
			if (iLen < 0 || reader.position + iLen > groupEnd) break
			const imgEnd = reader.position + iLen
			let fileHex = null,
				width = 0,
				height = 0
			while (reader.position < imgEnd) {
				const imTagBig = readVarint(imgEnd)
				if (!imTagBig) break
				const imTag = Number(imTagBig)
				const imField = imTag >>> 3
				const imWire = imTag & 7
				if (imField === 1 && imWire === 2) {
					const fLenBig = readVarint(imgEnd)
					if (fLenBig === null) break
					const fLen = Number(fLenBig)
					if (fLen < 0 || reader.position + fLen > imgEnd) break
					fileHex = bytesToHex(
						bytes.subarray(reader.position, reader.position + fLen)
					)
					reader.position += fLen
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
			reader.position = imgEnd
			if (fileHex) {
				images.push({
					url: `https://i.scdn.co/image/${fileHex}`,
					width,
					height,
				})
			}
		} else if (!skipWire(gWire, groupEnd)) {
			break
		}
	}
	reader.position = groupEnd
	return images
}

export function extractCoreMetadataFromExtKind10(
	rawBytes: unknown,
	fallbackTrackId: string | null = null
) {
	const bytes = toUint8Array(rawBytes)
	const len = bytes.length
	const reader = createEntityReader(bytes)
	const { readVarint, skipWire } = reader

	let id = null
	let name = null
	let isrc = null
	let releaseDate = null
	let datePrecision = null
	let albumTypeEnum: number | null = null
	let albumId = null
	let albumName = null
	let albumLabel = null
	let albumImages: ReturnType<typeof parseImageGroup> = []
	let trackNumber = 0
	let discNumber = 1
	let durationMs = null
	let popularity = null
	let explicit = false
	let hasLyrics = false
	const artists = []
	const currentYear = new Date().getFullYear()

	try {
		while (reader.position < len) {
			const tagBig = readVarint(len)
			if (!tagBig) break
			const tag = Number(tagBig)
			const field = tag >>> 3
			const wire = tag & 7

			if (field === 1 && wire === 2) {
				const fLen = Number(readVarint(len))
				if (
					!Number.isFinite(fLen) ||
					fLen < 0 ||
					reader.position + fLen > len
				) {
					break
				}
				if (fLen === 16) {
					id = hexToBase62(
						bytesToHex(bytes.subarray(reader.position, reader.position + fLen))
					)
				}
				reader.position += fLen
			} else if (field === 2 && wire === 2) {
				const fLen = Number(readVarint(len))
				if (
					!Number.isFinite(fLen) ||
					fLen < 0 ||
					reader.position + fLen > len
				) {
					break
				}
				name = protoTextDecoder.decode(
					bytes.subarray(reader.position, reader.position + fLen)
				)
				reader.position += fLen
			} else if (field === 3 && wire === 2) {
				const aLen = Number(readVarint(len))
				if (
					!Number.isFinite(aLen) ||
					aLen < 0 ||
					reader.position + aLen > len
				) {
					break
				}
				const albumEnd = reader.position + aLen
				while (reader.position < albumEnd) {
					const aTagBig = readVarint(albumEnd)
					if (!aTagBig) break
					const aTag = Number(aTagBig)
					const aField = aTag >>> 3
					const aWire = aTag & 7

					if (aField === 1 && aWire === 2) {
						const gLen = Number(readVarint(albumEnd))
						if (
							!Number.isFinite(gLen) ||
							gLen < 0 ||
							reader.position + gLen > albumEnd
						) {
							break
						}
						if (gLen === 16) {
							albumId = hexToBase62(
								bytesToHex(
									bytes.subarray(reader.position, reader.position + gLen)
								)
							)
						}
						reader.position += gLen
					} else if (aField === 2 && aWire === 2) {
						const nLen = Number(readVarint(albumEnd))
						if (
							!Number.isFinite(nLen) ||
							nLen < 0 ||
							reader.position + nLen > albumEnd
						) {
							break
						}
						albumName = protoTextDecoder.decode(
							bytes.subarray(reader.position, reader.position + nLen)
						)
						reader.position += nLen
					} else if (aField === 4 && aWire === 0) {
						const vBig = readVarint(albumEnd)
						if (vBig === null) break
						albumTypeEnum = Number(vBig)
					} else if (aField === 5 && aWire === 2) {
						const lLen = Number(readVarint(albumEnd))
						if (
							!Number.isFinite(lLen) ||
							lLen < 0 ||
							reader.position + lLen > albumEnd
						) {
							break
						}
						albumLabel = protoTextDecoder.decode(
							bytes.subarray(reader.position, reader.position + lLen)
						)
						reader.position += lLen
					} else if (aField === 6 && aWire === 2) {
						const dLen = Number(readVarint(albumEnd))
						if (
							!Number.isFinite(dLen) ||
							dLen < 0 ||
							reader.position + dLen > albumEnd
						) {
							break
						}
						const dBytes = bytes.subarray(
							reader.position,
							reader.position + dLen
						)
						reader.position += dLen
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
						if (
							!Number.isFinite(cLen) ||
							cLen < 0 ||
							reader.position + cLen > albumEnd
						) {
							break
						}
						albumImages = parseImageGroup(bytes, reader, reader.position + cLen)
						albumImages.sort((a, b) => b.width - a.width)
					} else if (!skipWire(aWire, albumEnd)) {
						break
					}
				}
				reader.position = albumEnd
			} else if (field === 4 && wire === 2) {
				const arLen = Number(readVarint(len))
				if (
					!Number.isFinite(arLen) ||
					arLen < 0 ||
					reader.position + arLen > len
				) {
					break
				}
				const arEnd = reader.position + arLen
				let arId = null,
					arName = null
				while (reader.position < arEnd) {
					const arTagBig = readVarint(arEnd)
					if (!arTagBig) break
					const arTag = Number(arTagBig)
					const arField = arTag >>> 3
					const arWire = arTag & 7
					if (arField === 1 && arWire === 2) {
						const gLen = Number(readVarint(arEnd))
						if (
							!Number.isFinite(gLen) ||
							gLen < 0 ||
							reader.position + gLen > arEnd
						) {
							break
						}
						if (gLen === 16) {
							arId = hexToBase62(
								bytesToHex(
									bytes.subarray(reader.position, reader.position + gLen)
								)
							)
						}
						reader.position += gLen
					} else if (arField === 2 && arWire === 2) {
						const nLen = Number(readVarint(arEnd))
						if (
							!Number.isFinite(nLen) ||
							nLen < 0 ||
							reader.position + nLen > arEnd
						) {
							break
						}
						arName = protoTextDecoder.decode(
							bytes.subarray(reader.position, reader.position + nLen)
						)
						reader.position += nLen
					} else if (!skipWire(arWire, arEnd)) {
						break
					}
				}
				reader.position = arEnd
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
				if (
					!Number.isFinite(eLen) ||
					eLen < 0 ||
					reader.position + eLen > len
				) {
					break
				}
				const extEnd = reader.position + eLen
				let extType = null,
					extVal = null
				while (reader.position < extEnd) {
					const eTagBig = readVarint(extEnd)
					if (!eTagBig) break
					const eTag = Number(eTagBig)
					const eField = eTag >>> 3
					const eWire = eTag & 7
					if ((eField === 1 || eField === 2) && eWire === 2) {
						const sLen = Number(readVarint(extEnd))
						if (
							!Number.isFinite(sLen) ||
							sLen < 0 ||
							reader.position + sLen > extEnd
						) {
							break
						}
						const s = protoTextDecoder.decode(
							bytes.subarray(reader.position, reader.position + sLen)
						)
						reader.position += sLen
						if (eField === 1) extType = s
						else extVal = s
					} else if (!skipWire(eWire, extEnd)) {
						break
					}
				}
				reader.position = extEnd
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

	const explicitAlbumType =
		albumTypeEnum === null ? undefined : ALBUM_TYPES[albumTypeEnum]
	const albumType = explicitAlbumType ?? 'album'
	const finalId = id ?? fallbackTrackId
	const finalPopularity =
		popularity ?? (reader.position >= len && (id || name) ? 0 : null)

	return {
		id: finalId,
		uri: finalId ? `spotify:track:${finalId}` : null,
		name,
		isrc,
		releaseDate,
		datePrecision,
		albumType,
		hasExplicitAlbumType: Boolean(explicitAlbumType),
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
	rawBytes: unknown,
	fallbackAlbumId: string | null = null
) {
	const bytes = toUint8Array(rawBytes)
	const len = bytes.length
	const reader = createEntityReader(bytes)
	const { readVarint, skipWire } = reader

	let id = null
	let name = null
	let albumTypeEnum = 1
	let releaseDate = null
	let datePrecision = null
	let popularity = null
	const trackUris = []
	const images = []

	try {
		while (reader.position < len) {
			const tagBig = readVarint(len)
			if (!tagBig) break
			const tag = Number(tagBig)
			const field = tag >>> 3
			const wire = tag & 7

			if (field === 1 && wire === 2) {
				const fLen = Number(readVarint(len))
				if (
					!Number.isFinite(fLen) ||
					fLen < 0 ||
					reader.position + fLen > len
				) {
					break
				}
				if (fLen === 16) {
					id = hexToBase62(
						bytesToHex(bytes.subarray(reader.position, reader.position + fLen))
					)
				}
				reader.position += fLen
			} else if (field === 2 && wire === 2) {
				const fLen = Number(readVarint(len))
				if (
					!Number.isFinite(fLen) ||
					fLen < 0 ||
					reader.position + fLen > len
				) {
					break
				}
				name = protoTextDecoder.decode(
					bytes.subarray(reader.position, reader.position + fLen)
				)
				reader.position += fLen
			} else if (field === 4 && wire === 0) {
				const vBig = readVarint(len)
				if (vBig === null) break
				albumTypeEnum = Number(vBig)
			} else if (field === 6 && wire === 2) {
				const dLen = Number(readVarint(len))
				if (
					!Number.isFinite(dLen) ||
					dLen < 0 ||
					reader.position + dLen > len
				) {
					break
				}
				const parsed = parseDateProtobuf(
					bytes.subarray(reader.position, reader.position + dLen)
				)
				reader.position += dLen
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
				if (
					!Number.isFinite(dLen) ||
					dLen < 0 ||
					reader.position + dLen > len
				) {
					break
				}
				const discEnd = reader.position + dLen
				while (reader.position < discEnd) {
					const dTagBig = readVarint(discEnd)
					if (!dTagBig) break
					const dTag = Number(dTagBig)
					const dField = dTag >>> 3
					const dWire = dTag & 7
					if (dField === 3 && dWire === 2) {
						const tLen = Number(readVarint(discEnd))
						if (
							!Number.isFinite(tLen) ||
							tLen < 0 ||
							reader.position + tLen > discEnd
						) {
							break
						}
						const trkEnd = reader.position + tLen
						while (reader.position < trkEnd) {
							const tTagBig = readVarint(trkEnd)
							if (!tTagBig) break
							const tTag = Number(tTagBig)
							const tField = tTag >>> 3
							const tWire = tTag & 7
							if (tField === 1 && tWire === 2) {
								const gLen = Number(readVarint(trkEnd))
								if (
									!Number.isFinite(gLen) ||
									gLen < 0 ||
									reader.position + gLen > trkEnd
								) {
									break
								}
								if (gLen === 16) {
									trackUris.push(
										`spotify:track:${hexToBase62(bytesToHex(bytes.subarray(reader.position, reader.position + gLen)))}`
									)
								}
								reader.position += gLen
							} else if (!skipWire(tWire, trkEnd)) {
								break
							}
						}
						reader.position = trkEnd
					} else if (!skipWire(dWire, discEnd)) {
						break
					}
				}
				reader.position = discEnd
			} else if (field === 17 && wire === 2) {
				const cLen = Number(readVarint(len))
				if (
					!Number.isFinite(cLen) ||
					cLen < 0 ||
					reader.position + cLen > len
				) {
					break
				}
				for (const image of parseImageGroup(
					bytes,
					reader,
					reader.position + cLen
				)) {
					images.push(image)
				}
			} else if (!skipWire(wire, len)) {
				break
			}
		}
	} catch {}

	images.sort((a, b) => b.width - a.width)
	return {
		id: id ?? fallbackAlbumId,
		name,
		albumType: ALBUM_TYPES[albumTypeEnum] ?? 'album',
		releaseDate,
		datePrecision,
		popularity,
		trackUris,
		images,
	}
}
