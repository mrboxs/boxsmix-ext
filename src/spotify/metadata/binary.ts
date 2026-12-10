export function spotifyHex(base62: string | null | undefined) {
	const INVALID = '00000000000000000000000000000000'
	if (!base62 || base62.length > 22) return INVALID
	const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
	let val = BigInt(0)
	for (const char of base62) {
		const idx = chars.indexOf(char)
		if (idx === -1) return INVALID
		val = val * BigInt(62) + BigInt(idx)
	}
	return val.toString(16).padStart(32, '0')
}

export const hexToBase62 = (hex: string) => {
	const alphabet =
		'0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
	let val = BigInt('0x' + hex)
	let base62 = ''
	while (val > 0n) {
		base62 = alphabet[Number(val % 62n)] + base62
		val /= 62n
	}
	return base62.padStart(22, '0')
}

export const protoTextDecoder = new TextDecoder()

export const toUint8Array = (raw: unknown) => {
	if (!raw) return new Uint8Array(0)
	if (raw instanceof Uint8Array) return raw
	if (ArrayBuffer.isView(raw)) {
		return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
	}
	if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
	return new Uint8Array(
		Array.isArray(raw) ? raw : Object.values(raw as Record<string, number>)
	)
}

export const bytesToHex = (bytes: Uint8Array) => {
	let hex = ''
	for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
	return hex
}

export const parsePlayCount = (rawBytes: unknown) => {
	if (!rawBytes) return null
	const bytes = toUint8Array(rawBytes)
	const len = bytes.length
	if (len < 2) return null
	let i = 0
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
		if (wire === 0) {
			const vBig = readVarint()
			if (vBig === null) break
			const v = Number(vBig)
			if (field === 3 && Number.isFinite(v) && v >= 0) return v
		} else if (wire === 1) {
			if (i + 8 > len) break
			i += 8
		} else if (wire === 2) {
			const subLen = Number(readVarint())
			if (!Number.isFinite(subLen) || subLen < 0 || i + subLen > len) break
			i += subLen
		} else if (wire === 5) {
			if (i + 4 > len) break
			i += 4
		} else {
			break
		}
	}
	return null
}
