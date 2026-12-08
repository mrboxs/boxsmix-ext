import { GENRE_ALIASES_RAW, GENRE_MAPPINGS } from '../data/genre-data.ts'
import { GENRE_UMBRELLAS } from '../data/genre-umbrellas.ts'
import type { GenreSource } from '../models.ts'
import type { GenreBlacklistDependencies, TrackGenre } from './dependencies.ts'
import type { GenreBlacklistRule, GenreBlacklistSettings } from './settings.ts'

const macroUmbrellas = new Set([
	'electronic',
	'edm',
	'dance',
	'indie',
	'alternative',
	'metal',
	'rock',
	'hip hop',
	'rap',
	'pop',
	'latin',
	'punk',
	'jazz',
	'blues',
	'country',
	'folk',
	'classical',
	'reggae',
	'r&b',
	'soul',
	'afrobeats',
	'soundtrack',
	'experimental',
])

const nonUpwardExpandingClusters = new Set([
	'afrobeats',
	'alternative',
	'alternative rock',
	'ambient',
	'arabic pop',
	'balkan',
	'blues',
	'bollywood pop',
	'c-pop',
	"children's music",
	'choral',
	'classic rock',
	'classical',
	'contemporary jazz',
	'country',
	'dance',
	'edm',
	'electronic',
	'experimental',
	'folk',
	'global christian',
	'hard rock',
	'hardcore punk',
	'heavy metal',
	'hip hop',
	'house',
	'indie',
	'indie pop',
	'indie rock',
	'indonesian pop',
	'instrumental',
	'italian pop',
	'j-pop',
	'jazz',
	'k-pop',
	'karaoke',
	'latin',
	'latin hip hop',
	'latin pop',
	'metal',
	'mpb',
	'opera',
	'piano',
	'pop',
	'pop nacional',
	'pop rap',
	'punk',
	'r&b',
	'rap',
	'reggae',
	'regional mexican',
	'rock',
	'rock en espanol',
	'russian pop',
	'scandinavian pop',
	'singer-songwriter',
	'soul',
	'soundtrack',
	'spoken word',
	'thai pop',
	'turkish pop',
	'vietnamese pop',
])

export type BlacklistMatch = { matchedGenre: string; rule: GenreBlacklistRule }

export function hasActiveBlacklistRules({
	enabled,
	rules,
	config,
}: GenreBlacklistSettings) {
	const { spotify_track, spotify_artist, everynoise_artist, deezer } =
		config.sources
	return (
		enabled &&
		(spotify_track || spotify_artist || everynoise_artist || deezer) &&
		rules.some((rule) => rule.enabled !== false && rule.name.trim().length > 0)
	)
}

export function genreName(item: TrackGenre) {
	return typeof item === 'string' ? item : item?.name
}

export function genreConfidence(item: TrackGenre) {
	const score = typeof item === 'string' ? undefined : item?.score
	return score === undefined
		? 100
		: Math.round(score <= 1 ? score * 100 : score)
}

type MatchingData = Pick<
	GenreBlacklistDependencies['data'],
	| 'normalizeGenre'
	| 'isMood'
	| 'isCountryOnly'
	| 'musicModelGenres'
	| 'getCatalog'
>

export function createRuleMatcher({
	normalizeGenre,
	isMood,
	isCountryOnly,
	musicModelGenres,
	getCatalog,
}: MatchingData) {
	let catalogPool: { genres: Array<string>; hasEveryNoise: boolean } | undefined

	function getAllUniqueGenresPool() {
		const catalog = getCatalog()
		if (catalogPool && (!catalog || catalogPool.hasEveryNoise)) {
			return catalogPool.genres
		}

		const entries = [
			...musicModelGenres,
			...Object.keys(GENRE_MAPPINGS),
			...Object.values(GENRE_MAPPINGS).flat(),
			...Object.keys(GENRE_ALIASES_RAW),
			...Object.keys(GENRE_UMBRELLAS),
			...Object.values(GENRE_UMBRELLAS).flat(),
			...(catalog?.map(({ genre }) => genre) ?? []),
		]
		const genres = new Set<string>()
		for (const entry of entries) {
			const name = entry.toLowerCase().trim()
			if (!name) continue
			const normalized = normalizeGenre(name)
			if (!isMood(normalized) && !isMood(name)) genres.add(normalized || name)
		}
		catalogPool = {
			genres: [...genres].toSorted(),
			hasEveryNoise: Boolean(catalog?.length),
		}
		return catalogPool.genres
	}

	function getRuleExpandedTargets(rule: GenreBlacklistRule) {
		const rawTarget = rule.name.toLowerCase().trim()
		const target = normalizeGenre(rawTarget)
		const exact = rule.mode === 'exact'
		const expanded = new Set([target, rawTarget])

		if (!exact) {
			for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
				if (
					canonical.includes(rawTarget) ||
					aliases.some((alias) => alias.includes(rawTarget))
				) {
					expanded.add(canonical.toLowerCase().trim())
					expanded.add(normalizeGenre(canonical))
				}
			}
		}
		if (!rule.expandSubgenres) return expanded

		const umbrellaEntries = Object.entries(GENRE_UMBRELLAS)
		const umbrellaMap = new Map(
			umbrellaEntries.map(([name, subgenres]) => [
				name.toLowerCase().trim(),
				subgenres,
			])
		)
		for (const [name, subgenres] of umbrellaEntries) {
			const normalized = normalizeGenre(name.toLowerCase().trim())
			if (!umbrellaMap.has(normalized)) umbrellaMap.set(normalized, subgenres)
		}

		const queue: Array<{ name: string; canHop: boolean }> = []
		const visited = new Set<string>()
		for (const [umbrella] of umbrellaEntries) {
			const raw = umbrella.toLowerCase().trim()
			const normalized = normalizeGenre(raw)
			const matches = exact
				? normalized === target || raw === rawTarget
				: normalized.includes(target) ||
					expanded.has(normalized) ||
					expanded.has(raw)
			if (matches && !visited.has(raw)) {
				visited.add(normalized)
				visited.add(raw)
				queue.push({
					name: raw,
					canHop: macroUmbrellas.has(raw) || macroUmbrellas.has(normalized),
				})
			}
		}

		// A top-level umbrella can follow one additional umbrella, such as electronic → house → acid house.
		for (const { name, canHop } of queue) {
			const normalized = normalizeGenre(name)
			expanded.add(name)
			expanded.add(normalized)
			const subgenres =
				umbrellaMap.get(normalized) ?? umbrellaMap.get(name) ?? []
			for (const subgenre of subgenres) {
				const raw = subgenre.toLowerCase().trim()
				const normalizedSubgenre = normalizeGenre(raw)
				expanded.add(raw)
				expanded.add(normalizedSubgenre)
				if (
					canHop &&
					!visited.has(raw) &&
					(umbrellaMap.has(normalizedSubgenre) || umbrellaMap.has(raw))
				) {
					visited.add(normalizedSubgenre)
					visited.add(raw)
					queue.push({ name: raw, canHop: false })
				}
			}
		}

		const isDirectMainKey = Object.keys(GENRE_MAPPINGS).some((main) => {
			const raw = main.toLowerCase().trim()
			return normalizeGenre(raw) === target || raw === rawTarget
		})
		for (const [main, variants] of Object.entries(GENRE_MAPPINGS)) {
			const raw = main.toLowerCase().trim()
			const normalized = normalizeGenre(raw)
			const rawVariants = variants.map((variant) =>
				variant.toLowerCase().trim()
			)
			const normalizedVariants = rawVariants.map(normalizeGenre)
			const mainMatch =
				expanded.has(normalized) ||
				expanded.has(raw) ||
				(!exact && normalized.includes(target))
			const variantMatch =
				!isDirectMainKey &&
				!nonUpwardExpandingClusters.has(raw) &&
				(normalizedVariants.includes(target) || rawVariants.includes(rawTarget))
			if (mainMatch || variantMatch) {
				expanded.add(normalized)
				expanded.add(raw)
				for (const variant of rawVariants) expanded.add(variant)
				for (const variant of normalizedVariants) expanded.add(variant)
			}
		}
		return expanded
	}

	function getRuleExcludedSet(rule: GenreBlacklistRule) {
		const excluded = new Set<string>()
		for (const genre of rule.excludedGenres ?? []) {
			const name = genre.toLowerCase().trim()
			if (!name) continue
			excluded.add(name)
			excluded.add(normalizeGenre(name))
		}
		return excluded
	}

	function isGenreExcludedFromRule(
		genre: string,
		rule: GenreBlacklistRule,
		excluded = getRuleExcludedSet(rule)
	) {
		if (!genre || excluded.size === 0) return false
		const raw = genre.toLowerCase().trim()
		return excluded.has(raw) || excluded.has(normalizeGenre(raw))
	}

	function isTrackExemptFromRule(
		genres: ReadonlyArray<string>,
		rule: GenreBlacklistRule
	) {
		const excluded = getRuleExcludedSet(rule)
		return (
			excluded.size > 0 &&
			genres.some((genre) => isGenreExcludedFromRule(genre, rule, excluded))
		)
	}

	function matchesTargets(
		raw: string,
		normalized: string,
		rule: GenreBlacklistRule,
		targets: Set<string>
	) {
		if (rule.mode === 'exact') {
			return targets.has(normalized) || targets.has(raw)
		}
		for (const target of targets) {
			if (normalized.includes(target) || raw.includes(target)) return true
		}
		return false
	}

	function getRuleMatchedGenresSet(
		rule: GenreBlacklistRule,
		includeExcluded = false
	) {
		if (!rule.name) return new Set<string>()
		const targets = getRuleExpandedTargets(rule)
		const excluded = getRuleExcludedSet(rule)
		return new Set(
			getAllUniqueGenresPool().filter((genre) => {
				if (
					!includeExcluded &&
					isGenreExcludedFromRule(genre, rule, excluded)
				) {
					return false
				}
				return matchesTargets(genre, normalizeGenre(genre), rule, targets)
			})
		)
	}

	function isGenreMatchedByRule(genre: string, rule: GenreBlacklistRule) {
		if (!genre || !rule.name || rule.enabled === false) return false
		const raw = genre.toLowerCase().trim()
		const normalized = normalizeGenre(raw)
		if (
			isMood(normalized) ||
			isMood(raw) ||
			isGenreExcludedFromRule(raw, rule)
		) {
			return false
		}
		return matchesTargets(raw, normalized, rule, getRuleExpandedTargets(rule))
	}

	function findMatchingBlacklistRule(
		list: ReadonlyArray<TrackGenre>,
		source: GenreSource,
		settings: GenreBlacklistSettings,
		allTrackGenres: ReadonlyArray<string>
	): BlacklistMatch | null {
		if (
			!hasActiveBlacklistRules(settings) ||
			!settings.config.sources[source]
		) {
			return null
		}
		for (const item of list) {
			const name = genreName(item)
			if (!name || isCountryOnly(name)) continue
			if (
				source === 'spotify_track' &&
				genreConfidence(item) < settings.config.minSpotifyConfidence
			) {
				continue
			}
			for (const rule of settings.rules) {
				if (
					isGenreMatchedByRule(name, rule) &&
					!isTrackExemptFromRule(allTrackGenres, rule)
				) {
					return { matchedGenre: name, rule }
				}
			}
		}
		return null
	}

	return {
		getAllUniqueGenresPool,
		getRuleExcludedSet,
		getRuleMatchedGenresSet,
		isGenreExcludedFromRule,
		isTrackExemptFromRule,
		isGenreMatchedByRule,
		findMatchingBlacklistRule,
	}
}

export type RuleMatcher = ReturnType<typeof createRuleMatcher>
