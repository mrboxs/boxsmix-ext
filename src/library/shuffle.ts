const LONG_SHUFFLE_MIN_LENGTH = 10
const ARTIST_MOVE_DISTANCE = 5

type ArtistRow = { artists?: { 0?: { uri?: unknown } | null } | null }

function primaryArtistUri(value: unknown) {
	// The shared shuffle also takes genre names and artist seeds.
	return (value as ArtistRow | null | undefined)?.artists?.[0]?.uri
}

function spreadArtistRuns<Value>(values: Array<Value>) {
	for (let index = 0; index < values.length - 2; index++) {
		const artist = primaryArtistUri(values[index])
		if (
			primaryArtistUri(values[index + 1]) !== artist ||
			primaryArtistUri(values[index + 2]) !== artist
		) {
			continue
		}

		const from = index + 1
		const value = values[from]
		let to: number
		do {
			to = Math.floor(Math.random() * values.length)
		} while (Math.abs(to - from) < ARTIST_MOVE_DISTANCE)

		values.splice(from, 1)
		values.splice(to, 0, value)
		index++
	}
}

function interleaveHalves<Value>(values: ReadonlyArray<Value>) {
	const middle = Math.floor(values.length / 2)
	const first = values.slice(0, middle)
	const second = values.slice(middle)
	const result: Array<Value> = []
	while (first.length > 0 || second.length > 0) {
		const preferFirst = Math.random() < 0.5
		const half =
			first.length > 0 && (preferFirst || second.length === 0) ? first : second
		result.push(half[half.length - 1])
		half.pop()
	}
	return result
}

export function shuffleArray<Value>(
	values: ReadonlyArray<Value>
): Array<Value> {
	const shuffled = [...values]
	for (let index = shuffled.length - 1; index > 0; index--) {
		const other = Math.floor(Math.random() * (index + 1))
		const value = shuffled[index]
		shuffled[index] = shuffled[other]
		shuffled[other] = value
	}
	if (shuffled.length < LONG_SHUFFLE_MIN_LENGTH) return shuffled

	const result = interleaveHalves(shuffled)
	const chunkSize = Math.floor(Math.random() * 5) + 3
	for (let index = 0; index < result.length; index += chunkSize) {
		const chunk = result.slice(index, index + chunkSize)
		const rotateBy = Math.floor(Math.random() * chunk.length)
		result.splice(
			index,
			chunk.length,
			...chunk.slice(rotateBy),
			...chunk.slice(0, rotateBy)
		)
	}
	spreadArtistRuns(result)
	return result
}
