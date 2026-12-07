export function writeVarint(value: number): Array<number> {
	const bytes: Array<number> = []
	value = Math.max(0, Math.floor(value))
	while (value >= 0x80) {
		bytes.push((value % 128) | 0x80)
		value = Math.floor(value / 128)
	}
	bytes.push(value)
	return bytes
}

export function readVarint(
	bytes: Uint8Array,
	start: number
): [number, number] | null {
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

export function readField(bytes: Uint8Array, offset: number) {
	const key = readVarint(bytes, offset)
	if (!key || key[0] < 8 || key[0] > 0xffffffff) return null
	const [tag, afterKey] = key
	const number = Math.floor(tag / 8)
	const wire = tag & 7
	let start = afterKey
	let end: number
	if (wire === 0) {
		const value = readVarint(bytes, start)
		if (!value) return null
		end = value[1]
	} else if (wire === 2) {
		const length = readVarint(bytes, start)
		if (!length) return null
		start = length[1]
		end = start + length[0]
	} else if (wire === 1 || wire === 5) {
		end = start + (wire === 1 ? 8 : 4)
	} else {
		return null
	}
	return end <= bytes.length ? { number, wire, start, end } : null
}
