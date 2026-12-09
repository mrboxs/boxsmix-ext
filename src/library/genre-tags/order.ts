import type { DisplayGenre, GenreMap } from './types.ts'

export function preferNonMoodGenres(
	items: Array<DisplayGenre>,
	isMood: (name: string) => boolean
) {
	const nonMood = items.filter((item) => !isMood(item.name))
	return nonMood.length > 0 ? nonMood : items
}

function spotifyTrackScore(sources: Set<string>) {
	let max = -1
	for (const source of sources) {
		const score = /Spotify Track \((\d+(\.\d+)?)%\)/.exec(source)
		if (score) max = Math.max(max, parseFloat(score[1]))
	}
	return max
}

export function orderNowPlayingGenres(
	genres: GenreMap,
	isMood: (name: string) => boolean
) {
	const items = [...genres.values()].map((genre) => ({
		genre,
		spotifyScore: spotifyTrackScore(genre.sources),
	}))
	const maxScore = items.reduce(
		(max, item) => Math.max(max, item.spotifyScore),
		-1
	)
	const ranked = items.flatMap(({ genre, spotifyScore }) => {
		const providers = new Set<string>()
		for (const source of genre.sources) {
			const provider = [
				'Spotify Track',
				'Deezer',
				'Spotify Artist',
				'EveryNoise Artist',
			].find((label) => source.startsWith(label))
			providers.add(provider ?? source)
		}
		if (
			providers.size === 1 &&
			providers.has('Spotify Track') &&
			maxScore > 0 &&
			spotifyScore !== -1 &&
			spotifyScore < 5
		) {
			return []
		}
		let priority = spotifyScore === -1 ? 0 : maxScore === 0 ? 25 : spotifyScore
		if (providers.has('Deezer')) priority += 45
		if (providers.has('EveryNoise Artist')) priority += 30
		if (providers.has('Spotify Artist')) priority += 20
		if (providers.size > 1) priority += (providers.size - 1) * 35
		return [{ genre, priority }]
	})
	ranked.sort((a, b) => b.priority - a.priority)
	return preferNonMoodGenres(
		ranked.map(({ genre }) => genre),
		isMood
	)
}

export function orderArtistPageGenres(genres: GenreMap) {
	const items = [...genres.values()]
	const has = (item: DisplayGenre, prefix: string) =>
		Number([...item.sources].some((source) => source.startsWith(prefix)))
	return items.toSorted(
		(a, b) =>
			b.sources.size - a.sources.size ||
			has(b, 'Spotify Artist') - has(a, 'Spotify Artist') ||
			has(b, 'EveryNoise Artist') - has(a, 'EveryNoise Artist')
	)
}
