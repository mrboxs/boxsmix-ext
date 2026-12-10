import { protoTextDecoder, toUint8Array } from './binary.ts'

function formatAudioAttributesV2(
	bpm: number | null,
	keyStr: string | null,
	majorMinor: number | undefined,
	camelotVal: string | null,
	danceability: number | null,
	energy: number | null
) {
	const keyStringToInt: Partial<Record<string, number>> = {
		C: 0,
		'C#': 1,
		Db: 1,
		DB: 1,
		D: 2,
		'D#': 3,
		Eb: 3,
		EB: 3,
		E: 4,
		F: 5,
		'F#': 6,
		Gb: 6,
		GB: 6,
		G: 7,
		'G#': 8,
		Ab: 8,
		AB: 8,
		A: 9,
		'A#': 10,
		Bb: 10,
		BB: 10,
		B: 11,
	}
	const pitchClasses = [
		'C',
		'C♯/D♭',
		'D',
		'D♯/E♭',
		'E',
		'F',
		'F♯/G♭',
		'G',
		'G♯/A♭',
		'A',
		'A♯/B♭',
		'B',
	]

	let keyRaw = -1
	let mode = -1
	if (typeof keyStr === 'string' && keyStr.length > 0) {
		const kIdx = parseInt(keyStr, 10)
		if (!isNaN(kIdx) && String(kIdx) === keyStr && kIdx >= 0 && kIdx <= 11) {
			keyRaw = kIdx
		} else {
			const upperKey = keyStr.toUpperCase()
			if (keyStringToInt[keyStr] !== undefined) keyRaw = keyStringToInt[keyStr]
			else if (keyStringToInt[upperKey] !== undefined) {
				keyRaw = keyStringToInt[upperKey]
			}
		}
	}
	if (majorMinor !== undefined) {
		mode = majorMinor === 2 ? 1 : 0
	}

	let keyString = 'Undefined'
	if (keyRaw !== -1) {
		keyString = pitchClasses[keyRaw]
		if (mode === 0) keyString += 'm'
	}

	return {
		tempo: bpm ? Math.round(bpm) : null,
		key_raw: keyRaw,
		mode,
		key: keyString,
		camelot: camelotVal === '' ? null : camelotVal,
		energy: energy !== null ? Math.round(100 * energy) : null,
		danceability: danceability !== null ? Math.round(100 * danceability) : null,
		valence: null,
		acousticness: null,
		instrumentalness: null,
		speechiness: null,
		liveness: null,
		loudness: null,
	}
}

export function parseAudioAttributesV2Buffer(
	rawBytes: unknown,
	allowPartial = false
) {
	const bytes = toUint8Array(rawBytes)
	const len = bytes.byteLength
	const view = new DataView(bytes.buffer, bytes.byteOffset, len)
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
	const skipWire = (wire: number, limit = len) => {
		if (wire === 0) return readVarint(limit) !== null
		if (wire === 1) {
			if (pos + 8 > limit) return false
			pos += 8
			return true
		}
		if (wire === 2) {
			const lBig = readVarint(limit)
			if (lBig === null) return false
			const l = Number(lBig)
			if (!Number.isFinite(l) || l < 0 || pos + l > limit) return false
			pos += l
			return true
		}
		if (wire === 5) {
			if (pos + 4 > limit) return false
			pos += 4
			return true
		}
		return false
	}

	let bpm: number | null = null
	let keyStr: string | null = null
	let majorMinor: number | undefined
	let camelotVal: string | null = null
	let danceability: number | null = null
	let energy: number | null = null
	try {
		while (pos < len) {
			const tagBig = readVarint(len)
			if (!tagBig) break
			const tag = Number(tagBig)
			const field = tag >>> 3
			const wire = tag & 7

			if (field === 1 && wire === 1 && pos + 8 <= len) {
				bpm = view.getFloat64(pos, true)
				pos += 8
			} else if (field === 2 && wire === 2) {
				const kLen = Number(readVarint(len))
				if (!Number.isFinite(kLen) || kLen < 0 || pos + kLen > len) break
				const keyEnd = pos + kLen
				while (pos < keyEnd) {
					const kTagBig = readVarint(keyEnd)
					if (!kTagBig) break
					const kTag = Number(kTagBig)
					const kField = kTag >>> 3
					const kWire = kTag & 7
					if (kField === 1 && kWire === 2) {
						const sLen = Number(readVarint(keyEnd))
						if (!Number.isFinite(sLen) || sLen < 0 || pos + sLen > keyEnd) break
						keyStr = protoTextDecoder.decode(bytes.subarray(pos, pos + sLen))
						pos += sLen
					} else if (kField === 2 && kWire === 0) {
						const mmBig = readVarint(keyEnd)
						if (mmBig === null) break
						majorMinor = Number(mmBig)
					} else if (kField === 3 && kWire === 2) {
						const cLen = Number(readVarint(keyEnd))
						if (!Number.isFinite(cLen) || cLen < 0 || pos + cLen > keyEnd) break
						const camEnd = pos + cLen
						while (pos < camEnd) {
							const cTagBig = readVarint(camEnd)
							if (!cTagBig) break
							const cTag = Number(cTagBig)
							const cField = cTag >>> 3
							const cWire = cTag & 7
							if (cField === 1 && cWire === 2) {
								const csLen = Number(readVarint(camEnd))
								if (
									!Number.isFinite(csLen) ||
									csLen < 0 ||
									pos + csLen > camEnd
								) {
									break
								}
								camelotVal = protoTextDecoder.decode(
									bytes.subarray(pos, pos + csLen)
								)
								pos += csLen
							} else if (!skipWire(cWire, camEnd)) {
								break
							}
						}
						pos = camEnd
					} else if (!skipWire(kWire, keyEnd)) {
						break
					}
				}
				pos = keyEnd
			} else if (field === 3 && wire === 1 && pos + 8 <= len) {
				danceability = view.getFloat64(pos, true)
				pos += 8
			} else if (field === 4 && wire === 1 && pos + 8 <= len) {
				energy = view.getFloat64(pos, true)
				pos += 8
			} else if (!skipWire(wire, len)) {
				break
			}
		}
	} catch {}

	if (!allowPartial && bpm === null && keyStr === null && camelotVal === null) {
		return null
	}
	return formatAudioAttributesV2(
		bpm,
		keyStr,
		majorMinor,
		camelotVal,
		danceability,
		energy
	)
}
