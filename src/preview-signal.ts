function readVarint(bytes: Uint8Array, start: number): [number, number] | null {
	let value = 0
	let factor = 1
	for (let i = start; i < Math.min(bytes.length, start + 10); i++) {
		const byte = bytes[i]
		value += (byte & 0x7f) * factor
		if (!(byte & 0x80)) return [value, i + 1]
		factor *= 128
	}
	return null
}

function writeVarint(value: number): Array<number> {
	const bytes: Array<number> = []
	value = Math.max(0, Math.floor(value))
	while (value >= 0x80) {
		bytes.push((value % 128) | 0x80)
		value = Math.floor(value / 128)
	}
	bytes.push(value)
	return bytes
}

// Field 5 is the preview start position. Field 6 switches it from relative to absolute.
export function patchStartPosition(
	payload: unknown,
	position: number
): string | null {
	if (typeof payload !== 'string' || !Number.isFinite(position)) return null
	let bytes: Uint8Array
	try {
		bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
	} catch {
		return null
	}

	const output: Array<number> = []
	let index = 0
	let patchedPosition = false
	let patchedRelative = false
	while (index < bytes.length) {
		const key = readVarint(bytes, index)
		if (!key || !Number.isSafeInteger(key[0])) return null
		const [tag, afterKey] = key
		const field = Math.floor(tag / 8)
		const wire = tag & 7
		if (field === 0) return null

		let end: number
		if (wire === 0) {
			const value = readVarint(bytes, afterKey)
			if (!value) return null
			end = value[1]
			if (field === 5 || field === 6) {
				const replacement = field === 5 ? writeVarint(position) : [0]
				output.push(...bytes.subarray(index, afterKey), ...replacement)
				patchedPosition ||= field === 5
				patchedRelative ||= field === 6
				index = end
				continue
			}
		} else if (wire === 2) {
			const length = readVarint(bytes, afterKey)
			if (!length) return null
			end = length[1] + length[0]
		} else if (wire === 1 || wire === 5) {
			end = afterKey + (wire === 1 ? 8 : 4)
		} else {
			return null
		}

		if (end > bytes.length) return null
		for (; index < end; index++) output.push(bytes[index])
	}
	if (!patchedPosition || !patchedRelative) return null
	return btoa(output.map((byte) => String.fromCharCode(byte)).join(''))
}
