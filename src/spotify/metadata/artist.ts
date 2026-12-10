export function parseArtistMonthlyListenersFromExt185(bytes: Uint8Array) {
	let i = 0
	const len = bytes.length
	const readVarint = () => {
		let val = 0n,
			shift = 0n
		while (i < len) {
			const b = bytes[i++]
			val |= BigInt(b & 0x7f) << shift
			if (!(b & 0x80)) break
			shift += 7n
			if (shift > 63n) break
		}
		return val
	}
	let monthlyListeners: number | null = null
	let followers: number | null = null
	while (i < len) {
		const tag = Number(readVarint())
		if (!tag || !Number.isFinite(tag)) break
		const field = tag >>> 3
		const wire = tag & 7
		if (wire === 0) {
			const v = Number(readVarint())
			if (Number.isFinite(v) && v >= 0) {
				if (field === 1) followers = v
				else if (field === 4) monthlyListeners = v
			}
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
	return { monthlyListeners, followers }
}
