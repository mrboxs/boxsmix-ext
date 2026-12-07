import { readField, writeVarint } from '../spotify/protobuf.ts'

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
		const field = readField(bytes, index)
		if (!field) return null
		if (field.wire === 0 && (field.number === 5 || field.number === 6)) {
			const replacement = field.number === 5 ? writeVarint(position) : [0]
			output.push(...bytes.subarray(index, field.start), ...replacement)
			patchedPosition ||= field.number === 5
			patchedRelative ||= field.number === 6
			index = field.end
			continue
		}
		for (; index < field.end; index++) output.push(bytes[index])
	}
	if (!patchedPosition || !patchedRelative) return null
	return btoa(output.map((byte) => String.fromCharCode(byte)).join(''))
}
