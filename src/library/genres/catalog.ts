import { isArray } from 'effect/Array'
import {
	COUNTRY_MAPPINGS,
	GENRE_ALIASES_RAW,
	GENRE_MAPPINGS,
} from '../data/genre-data.ts'
import { GENRE_UMBRELLAS } from '../data/genre-umbrellas.ts'
import genrePlaylistIds from '../data/genre_playlist_ids.json' with { type: 'json' }
import type {
	GenreTag,
	RawTrackGenres,
	TrackGenreMap,
} from '../dynamic-playlists/types.ts'
import type { GenreCatalog } from '../genre-tags/types.ts'
import type { GenreSources } from '../models.ts'
import type { LibraryPreferences } from '../settings-backup/preferences.ts'
import { firstNonempty } from '../track-format.ts'

type Catalog = GenreCatalog & { _normalizedSet?: Set<string> }
type GenreName = string | { name?: string | null } | null | undefined
type GenreScore = { name?: string | null; score?: unknown }

function readGenreName(value: GenreName) {
	return typeof value === 'string' ? value : (value?.name ?? '')
}

export function createGenreCatalog(
	preferences: Pick<LibraryPreferences, 'matchAllGenres'>
) {
	let genrePlaylistsCache: Catalog | null = null

	const GENRE_ALIAS_MAP = new Map<string, string>()
	for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
		GENRE_ALIAS_MAP.set(canonical, canonical)
		aliases.forEach((alias) => GENRE_ALIAS_MAP.set(alias, canonical))
	}

	function normalizeGenre(genre: string | null | undefined) {
		if (!genre) return ''
		const lower = genre.toLowerCase().trim()
		const alias = GENRE_ALIAS_MAP.get(lower)
		if (alias !== undefined) return alias

		const cleaned = lower
			.replace(/-/g, ' ')
			.replace(/&/g, 'and')
			.replace(/\s+/g, ' ')

		return GENRE_ALIAS_MAP.get(cleaned) ?? cleaned
	}

	const UPPER_ACRONYMS = new Set([
		'idm',
		'edm',
		'ost',
		'r&b',
		'rnb',
		'uk',
		'us',
		'bpm',
		'hi-nrg',
		'dj',
		'ep',
		'lp',
		'ai',
		'dnb',
		'ebm',
		'mpb',
		'opm',
		'vgm',
		'nyc',
		'nz',
		'dc',
		'uae',
		'czsk',
	])
	const genreTitleCache = new Map<string, string>()
	const formatGenreTitle = (rawName: string | null | undefined) => {
		if (!rawName) return ''
		let cached = genreTitleCache.get(rawName)
		if (cached) return cached
		cached = rawName
			.split(' ')
			.map((word) => {
				return word
					.split('-')
					.map((part) => {
						const lower = part.toLowerCase()
						if (UPPER_ACRONYMS.has(lower)) return lower.toUpperCase()
						return part.charAt(0).toUpperCase() + part.slice(1)
					})
					.join('-')
			})
			.join(' ')
		genreTitleCache.set(rawName, cached)
		return cached
	}
	const MOOD_DESCRIPTORS_SET = new Set([
		'chill',
		'relaxing',
		'calm',
		'love',
		'fast',
		'slow',
		'soothing',
		'peaceful',
		'tranquil',
		'mellow',
		'soft',
		'smooth',
		'quiet',
		'energetic',
		'sad',
		'upbeat',
		'pump up',
		'romantic',
		'moody',
		'melancholy',
		'nostalgia',
		'emotional',
		'cozy',
		'gentle',
		'happy',
		'rain',
		"children's music",
		'motivation',
		'angst',
		'aggressive',
		'atmospheric',
		'nature',
		'angry',
		'dark',
		'classy',
		'funny',
		'spooky',
		'epic',
		'sensual',
		'ethereal',
		'beats',
		'ibiza',
		'club',
		'gaming',
		'spiritual',
		'soulful',
	])

	const VARIANT_TO_MAIN_GENRE_MAP: Partial<Record<string, Array<string>>> = {}
	const VARIANT_TO_MAIN_COUNTRY_MAP: Partial<Record<string, string>> = {}
	function getNormalizedGenreKey(genre: string) {
		return genre
			.toLowerCase()
			.replace(/&/g, 'and')
			.replace(/[\s-]+/g, '')
	}

	Object.entries(GENRE_MAPPINGS).forEach(([mainGenre, variants]) => {
		variants.forEach((variant) => {
			const normalizedKey = getNormalizedGenreKey(variant)
			const parents = (VARIANT_TO_MAIN_GENRE_MAP[normalizedKey] ??= [])
			if (!parents.includes(mainGenre)) parents.push(mainGenre)
		})
		const normalizedMainKey = getNormalizedGenreKey(mainGenre)
		VARIANT_TO_MAIN_GENRE_MAP[normalizedMainKey] ??= [mainGenre]
	})

	for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
		const canonicalKey = getNormalizedGenreKey(canonical)
		const targetMains =
			VARIANT_TO_MAIN_GENRE_MAP[canonicalKey] ??
			(Object.hasOwn(GENRE_MAPPINGS, canonical) ? [canonical] : null)
		if (targetMains?.length) {
			aliases.forEach((alias) => {
				const aliasKey = getNormalizedGenreKey(alias)
				const parents = (VARIANT_TO_MAIN_GENRE_MAP[aliasKey] ??= [])
				targetMains.forEach((mainGenre) => {
					if (!parents.includes(mainGenre)) parents.push(mainGenre)
				})
			})
		}
	}

	Object.entries(COUNTRY_MAPPINGS).forEach(([mainCountry, variants]) => {
		variants.forEach((variant) => {
			const normalizedKey = getNormalizedGenreKey(variant)
			VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey] ??= mainCountry
		})
		const normalizedMainKey = getNormalizedGenreKey(mainCountry)
		VARIANT_TO_MAIN_COUNTRY_MAP[normalizedMainKey] ??= mainCountry
	})

	let countryNames: Set<string> | null = null
	function isCountryOnly(tag: string | null | undefined) {
		if (!tag) return false
		const lowerTag = tag.toLowerCase().trim()

		countryNames ??= new Set(
			[
				...Object.keys(COUNTRY_MAPPINGS),
				...Object.values(COUNTRY_MAPPINGS).flat(),
			].map((name) => name.toLowerCase().trim())
		)
		return countryNames.has(lowerTag)
	}

	let mappedGenreNames: Set<string> | null = null
	function isWhitelistedGenre(
		tag: string | null | undefined,
		genreMap?: Catalog | null
	) {
		if (!tag) return false
		const normalizedTag = normalizeGenre(tag)

		mappedGenreNames ??= new Set(
			[
				...Object.keys(GENRE_MAPPINGS),
				...Object.values(GENRE_MAPPINGS).flat(),
				...Object.keys(GENRE_ALIASES_RAW),
				...Object.values(GENRE_ALIASES_RAW).flat(),
				...Object.keys(GENRE_UMBRELLAS),
				...Object.values(GENRE_UMBRELLAS).flat(),
			].map(normalizeGenre)
		)
		const isMapped = mappedGenreNames.has(normalizedTag)

		let isInJson = false
		if (genreMap) {
			genreMap._normalizedSet ??= new Set(
				genreMap.map((p) => normalizeGenre(p.genre))
			)
			isInJson = genreMap._normalizedSet.has(normalizedTag)
		}

		return isMapped || isInJson
	}

	function getGenreMapping() {
		genrePlaylistsCache ??= [...genrePlaylistIds]
		return Promise.resolve(genrePlaylistsCache)
	}

	const GENRE_FILTER_CLEANUP_KEYWORDS = [
		'spotify',
		'deezer',
		'my top',
		'favorite',
		'fave',
		'playlist',
		'library',
		'seen live',
		'radio',
		'stream',
	]

	const GENRE_FILTER_ALLOWED_MOOD_GENRES = new Set([
		'club',
		'epic',
		'rain',
		'ethereal',
	])

	const CURATED_GENRE_MULTIWORD_MODIFIERS = [
		'female fronted',
		'male fronted',
		'old school',
		'old skool',
		'new school',
		'new wave of',
		'lo fi',
		'hi fi',
		'avant garde',
		'early 50s',
		'early 60s',
		'early 70s',
		'early 80s',
		'early 90s',
		'early 00s',
		'late 50s',
		'late 60s',
		'late 70s',
		'late 80s',
		'late 90s',
		'late 00s',
		'mid 60s',
		'mid 70s',
		'mid 80s',
		'mid 90s',
		'mid 00s',
	]

	const CURATED_GENRE_MODIFIER_WORDS = new Set([
		'50s',
		'60s',
		'70s',
		'80s',
		'90s',
		'00s',
		'10s',
		'20s',
		'1950s',
		'1960s',
		'1970s',
		'1980s',
		'1990s',
		'2000s',
		'2010s',
		'2020s',
		'early',
		'late',
		'mid',
		'vintage',
		'retro',
		'classic',
		'modern',
		'contemporary',
		'traditional',
		'trad',
		'oldschool',
		'oldskool',
		'newschool',
		'underground',
		'mainstream',
		'experimental',
		'avant',
		'avantgarde',
		'progressive',
		'prog',
		'psychedelic',
		'psych',
		'melodic',
		'atmospheric',
		'symphonic',
		'orchestral',
		'cinematic',
		'acoustic',
		'instrumental',
		'vocal',
		'electric',
		'electronic',
		'electro',
		'synth',
		'cyber',
		'digital',
		'analog',
		'dark',
		'heavy',
		'soft',
		'light',
		'deep',
		'raw',
		'pure',
		'true',
		'brutal',
		'technical',
		'tech',
		'blackened',
		'cosmic',
		'ethereal',
		'dreamy',
		'ambient',
		'chill',
		'sad',
		'happy',
		'emotional',
		'aggressive',
		'fast',
		'slow',
		'uplifting',
		'euphoric',
		'hypnotic',
		'minimal',
		'minimalist',
		'industrial',
		'gothic',
		'goth',
		'pagan',
		'celtic',
		'medieval',
		'folk',
		'jazzy',
		'funky',
		'soulful',
		'bluesy',
		'groovy',
		'lofi',
		'indie',
		'alternative',
		'alt',
		'post',
		'neo',
		'nu',
		'proto',
		'hyper',
		'micro',
		'diy',
		'queer',
		'christian',
		'gospel',
		'islamic',
		'jewish',
		'sacred',
		'spiritual',
		'political',
		'conscious',
		'anarcho',
		'chaotic',
		'dissonant',
		'sludge',
		'stoner',
		'doom',
		'fuzz',
		'noise',
		'acid',
		'dub',
		'liquid',
		'neuro',
		'hard',
		'hardcore',
		'extreme',
		'crossover',
		'fusion',
		'revival',
	])

	let canonicalSubgenreMap:
		| (Map<string, string> & { _hasEveryNoise: boolean })
		| null = null
	let cachedFilterCatalogSubgenres:
		| (Array<string> & { _hasEveryNoise: boolean })
		| null = null

	function ensureCanonicalSubgenreMap(
		genreMap: Catalog | null = genrePlaylistsCache
	) {
		const hasEveryNoise = isArray(genreMap) && genreMap.length > 0
		if (
			canonicalSubgenreMap &&
			(!hasEveryNoise || canonicalSubgenreMap._hasEveryNoise)
		) {
			return canonicalSubgenreMap
		}

		const wasUpgraded = Boolean(
			canonicalSubgenreMap &&
			!canonicalSubgenreMap._hasEveryNoise &&
			hasEveryNoise
		)
		const map = Object.assign(new Map<string, string>(), {
			_hasEveryNoise: hasEveryNoise,
		})
		const register = (rawStr: string) => {
			if (!rawStr) return
			const clean = rawStr.toLowerCase().trim()
			if (!clean) return
			const norm = normalizeGenre(clean)
			const key = getNormalizedGenreKey(clean)
			const canonical =
				GENRE_ALIAS_MAP.get(clean) ??
				GENRE_ALIAS_MAP.get(norm) ??
				map.get(norm) ??
				map.get(key) ??
				clean
			if (!map.has(clean)) map.set(clean, canonical)
			if (norm && !map.has(norm)) map.set(norm, canonical)
			if (key && !map.has(key)) map.set(key, canonical)
		}

		Object.keys(GENRE_ALIASES_RAW).forEach(register)
		Object.keys(GENRE_MAPPINGS).forEach(register)
		if (hasEveryNoise) {
			genreMap.forEach((p) => {
				if (p.genre) register(p.genre)
			})
		}
		Object.values(GENRE_MAPPINGS).forEach((arr) => arr.forEach(register))
		Object.keys(GENRE_UMBRELLAS).forEach(register)
		Object.values(GENRE_UMBRELLAS).forEach((arr) => arr.forEach(register))

		canonicalSubgenreMap = map
		if (wasUpgraded) {
			normalizedGenreTagsCache.clear()
			resolvedFilterGenreCache.clear()
		}
		return map
	}

	function buildGenreSearchMatchSet(searchTerm: string, _groupGenres = true) {
		const matched = new Set<string>()
		if (!searchTerm) return matched

		for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
			if (aliases.some((a) => a.includes(searchTerm))) {
				const norm = normalizeGenre(canonical)
				const canonSub = toCanonicalSubgenreName(canonical, genrePlaylistsCache)
				matched.add(canonical.toLowerCase())
				if (norm) matched.add(norm)
				if (canonSub) matched.add(canonSub)
			}
		}

		for (const [mainCountry, variants] of Object.entries(COUNTRY_MAPPINGS)) {
			if (
				mainCountry.includes(searchTerm) ||
				variants.some((v) => v.includes(searchTerm))
			) {
				matched.add(mainCountry.toLowerCase())
			}
		}

		return matched
	}

	function getSubgenreParentLabel(genreName: string | null | undefined) {
		if (!genreName) return ''
		const normKey = getNormalizedGenreKey(normalizeGenre(genreName))
		const mains = VARIANT_TO_MAIN_GENRE_MAP[normKey]
		if (!mains || mains.length === 0) return ''
		const lower = genreName.toLowerCase()
		const filtered = mains.filter((m) => m.toLowerCase() !== lower)
		return filtered.length > 0 ? filtered[0] : ''
	}

	function toCanonicalSubgenreName(
		tag: GenreName,
		genreMap: Catalog | null = genrePlaylistsCache
	) {
		const lower = readGenreName(tag).toLowerCase().trim()
		if (!lower) return ''
		const alias = GENRE_ALIAS_MAP.get(lower)
		if (alias !== undefined) return alias
		const map = ensureCanonicalSubgenreMap(genreMap)
		const norm = normalizeGenre(lower)
		return (
			map.get(lower) ??
			map.get(norm) ??
			map.get(getNormalizedGenreKey(norm)) ??
			firstNonempty(norm) ??
			lower
		)
	}

	function getFilterCatalogSubgenresPool(
		genreMap: Catalog | null = genrePlaylistsCache
	) {
		const hasEveryNoise = isArray(genreMap) && genreMap.length > 0
		if (
			cachedFilterCatalogSubgenres &&
			(!hasEveryNoise || cachedFilterCatalogSubgenres._hasEveryNoise)
		) {
			return cachedFilterCatalogSubgenres
		}

		const rawSet = new Set([
			...Object.keys(GENRE_MAPPINGS),
			...Object.values(GENRE_MAPPINGS).flat(),
			...Object.keys(GENRE_ALIASES_RAW),
		])
		if (hasEveryNoise) {
			genreMap.forEach((p) => {
				if (p.genre) rawSet.add(p.genre)
			})
		}

		const canonicalSet = new Set<string>()
		for (const g of rawSet) {
			const canon = toCanonicalSubgenreName(g, genreMap)
			if (
				!canon ||
				isPureMoodDescriptorForFilter(canon) ||
				isCountryOnly(canon)
			) {
				continue
			}
			canonicalSet.add(canon)
		}

		const names = [...canonicalSet]
		names.sort()
		cachedFilterCatalogSubgenres = Object.assign(names, {
			_hasEveryNoise: hasEveryNoise,
		})
		return cachedFilterCatalogSubgenres
	}

	function isPureMoodDescriptorForFilter(tag: GenreName) {
		if (!tag) return false
		const lower = readGenreName(tag).toLowerCase().trim()
		if (
			lower === "children's music" ||
			GENRE_FILTER_ALLOWED_MOOD_GENRES.has(lower)
		) {
			return false
		}
		return MOOD_DESCRIPTORS_SET.has(lower)
	}

	function isSpotifyTrackExcludedConcept(tag: GenreName) {
		if (!tag) return false
		const lower = readGenreName(tag).toLowerCase().trim()
		if (GENRE_FILTER_ALLOWED_MOOD_GENRES.has(lower)) return false
		if (lower === "children's music" || MOOD_DESCRIPTORS_SET.has(lower)) {
			return true
		}
		const norm = normalizeGenre(lower)
		if (GENRE_FILTER_ALLOWED_MOOD_GENRES.has(norm)) return false
		return norm === "children's music" || MOOD_DESCRIPTORS_SET.has(norm)
	}

	function isCuratedModifierOrCountryWord(word: string) {
		if (!word) return false
		return CURATED_GENRE_MODIFIER_WORDS.has(word) || isCountryOnly(word)
	}

	const CURATED_GENRE_MULTIWORD_MODIFIER_SET = new Set(
		CURATED_GENRE_MULTIWORD_MODIFIERS
	)

	function getGenreModifierStepAt(
		words: ReadonlyArray<string>,
		idx: number,
		limitIdx: number
	) {
		if (idx + 2 <= limitIdx) {
			const tri = `${words[idx]} ${words[idx + 1]} ${words[idx + 2]}`
			if (CURATED_GENRE_MULTIWORD_MODIFIER_SET.has(tri)) return 3
		}
		if (idx + 1 <= limitIdx) {
			const bi = `${words[idx]} ${words[idx + 1]}`
			if (CURATED_GENRE_MULTIWORD_MODIFIER_SET.has(bi)) return 2
		}
		if (isCuratedModifierOrCountryWord(words[idx])) return 1
		return 0
	}

	function areAllWordsGenreModifiers(
		words: ReadonlyArray<string>,
		fromIdx: number,
		toIdx: number
	) {
		let k = fromIdx
		while (k <= toIdx) {
			const step = getGenreModifierStepAt(words, k, toIdx)
			if (step === 0) return false
			k += step
		}
		return true
	}

	const normalizedGenreTagsCache = new Map<string, Array<string>>()

	function normalizeGenreTags(
		rawTag: GenreName,
		genreMap: Catalog | null = genrePlaylistsCache
	): Array<string> {
		const tagStr = readGenreName(rawTag)
		const lower = tagStr.toLowerCase().trim()
		if (!lower || lower.length < 2 || /^\d+$/.test(lower)) return []
		if (GENRE_FILTER_CLEANUP_KEYWORDS.some((kw) => lower.includes(kw))) {
			return []
		}

		const hasEveryNoise = Boolean(genreMap && genreMap.length > 0)
		const cacheKey = `${lower}\0${hasEveryNoise ? 1 : 0}`
		const cached = normalizedGenreTagsCache.get(cacheKey)
		if (cached) return cached

		const norm = normalizeGenre(lower)
		if (
			isPureMoodDescriptorForFilter(lower) ||
			isPureMoodDescriptorForFilter(norm)
		) {
			normalizedGenreTagsCache.set(cacheKey, [])
			return []
		}

		const normKey = getNormalizedGenreKey(norm)
		if (VARIANT_TO_MAIN_COUNTRY_MAP[normKey]) {
			const res = [lower]
			normalizedGenreTagsCache.set(cacheKey, res)
			return res
		}

		if (
			VARIANT_TO_MAIN_GENRE_MAP[normKey] ||
			isWhitelistedGenre(lower, genreMap) ||
			isWhitelistedGenre(norm, genreMap)
		) {
			const res = [toCanonicalSubgenreName(lower, genreMap)]
			normalizedGenreTagsCache.set(cacheKey, res)
			return res
		}

		if (/[/,;]/.test(lower)) {
			const parts = lower
				.split(/[/,;]+/)
				.map((p) => p.trim())
				.filter(Boolean)
			if (parts.length > 1 && parts.length <= 4) {
				const collected = []
				let allPartsValid = true
				for (const part of parts) {
					const partRes = normalizeGenreTags(part, genreMap)
					if (partRes.length === 0) {
						allPartsValid = false
						break
					}
					collected.push(...partRes)
				}
				if (allPartsValid && collected.length > 0) {
					const uniqueRes = [...new Set(collected)]
					normalizedGenreTagsCache.set(cacheKey, uniqueRes)
					return uniqueRes
				}
			}
		}

		const words = norm.split(/\s+/).filter(Boolean)
		if (words.length >= 2 && words.length <= 7) {
			for (let span = words.length - 1; span >= 1; span--) {
				for (let start = 0; start <= words.length - span; start++) {
					const end = start + span - 1
					if (start > 0 && !areAllWordsGenreModifiers(words, 0, start - 1)) {
						continue
					}
					if (
						end < words.length - 1 &&
						!areAllWordsGenreModifiers(words, end + 1, words.length - 1)
					) {
						continue
					}

					const rawSlice = words.slice(start, end + 1).join(' ')
					const candidate = normalizeGenre(rawSlice)
					const candidateKey = getNormalizedGenreKey(candidate)
					if (
						candidate &&
						!isPureMoodDescriptorForFilter(candidate) &&
						(VARIANT_TO_MAIN_GENRE_MAP[candidateKey] ||
							isWhitelistedGenre(candidate, genreMap))
					) {
						const res = [toCanonicalSubgenreName(rawSlice, genreMap)]
						normalizedGenreTagsCache.set(cacheKey, res)
						return res
					}
				}
			}

			const matchedGenres = []
			let idx = 0
			let allTokensAccounted = true

			while (idx < words.length) {
				let matchedSpan = 0
				const maxSpan = Math.min(4, words.length - idx)
				for (let span = maxSpan; span >= 1; span--) {
					if (span === words.length) continue
					const rawPhrase = words.slice(idx, idx + span).join(' ')
					const phrase = normalizeGenre(rawPhrase)
					const phraseKey = getNormalizedGenreKey(phrase)
					if (
						!isPureMoodDescriptorForFilter(phrase) &&
						(VARIANT_TO_MAIN_GENRE_MAP[phraseKey] ||
							isWhitelistedGenre(phrase, genreMap))
					) {
						matchedGenres.push(toCanonicalSubgenreName(rawPhrase, genreMap))
						matchedSpan = span
						break
					}
				}
				if (matchedSpan > 0) {
					idx += matchedSpan
				} else {
					const modStep = getGenreModifierStepAt(words, idx, words.length - 1)
					if (modStep > 0) {
						idx += modStep
					} else {
						allTokensAccounted = false
						break
					}
				}
			}

			if (allTokensAccounted && matchedGenres.length > 0) {
				const uniqueRes = [...new Set(matchedGenres)]
				normalizedGenreTagsCache.set(cacheKey, uniqueRes)
				return uniqueRes
			}
		}

		normalizedGenreTagsCache.set(cacheKey, [])
		return []
	}

	const resolvedFilterGenreCache = new Map<string, Array<string>>()

	function resolveGenreForFilter(
		rawGenreName: GenreName,
		source: string,
		groupGenres = true,
		filterNoise = true,
		genreMap: Catalog | null = genrePlaylistsCache
	) {
		const rawStr = readGenreName(rawGenreName)
		if (!rawStr) return []
		const lowerName = rawStr.toLowerCase().trim()
		if (!lowerName || /^\d+$/.test(lowerName)) return []

		const isSpotifyTrack = source === 'spotify_track'

		const hasEveryNoise = Boolean(genreMap && genreMap.length > 0)
		const cacheKey = `${lowerName}\0${isSpotifyTrack ? 'sp' : 'o'}\0${groupGenres ? 1 : 0}\0${filterNoise ? 1 : 0}\0${hasEveryNoise ? 1 : 0}`

		const cached = resolvedFilterGenreCache.get(cacheKey)
		if (cached) return cached

		if (GENRE_FILTER_CLEANUP_KEYWORDS.some((kw) => lowerName.includes(kw))) {
			resolvedFilterGenreCache.set(cacheKey, [])
			return []
		}

		if (isSpotifyTrack && isSpotifyTrackExcludedConcept(lowerName)) {
			resolvedFilterGenreCache.set(cacheKey, [])
			return []
		}

		const norm = normalizeGenre(lowerName)
		if (
			filterNoise &&
			(isPureMoodDescriptorForFilter(lowerName) ||
				isPureMoodDescriptorForFilter(norm))
		) {
			resolvedFilterGenreCache.set(cacheKey, [])
			return []
		}

		const normKey = getNormalizedGenreKey(norm)
		const country = VARIANT_TO_MAIN_COUNTRY_MAP[normKey]
		const parents = groupGenres ? VARIANT_TO_MAIN_GENRE_MAP[normKey] : undefined
		const mappedList = country
			? [country.charAt(0).toUpperCase() + country.slice(1)]
			: (parents ?? [toCanonicalSubgenreName(lowerName, genreMap)])
		const names = new Set<string>()
		for (const name of mappedList) {
			if (!name) continue
			if (isSpotifyTrack && isSpotifyTrackExcludedConcept(name)) continue
			if (filterNoise && isPureMoodDescriptorForFilter(name)) continue
			names.add(name)
		}

		const out = [...names]
		resolvedFilterGenreCache.set(cacheKey, out)
		return out
	}

	function buildTrackGenresForFilter(
		rawData: RawTrackGenres | null | undefined,
		gfSources: GenreSources,
		groupGenres = true,
		filterNoise = true,
		genreMap: Catalog | null = genrePlaylistsCache
	) {
		if (!rawData) return []

		const combined: Array<GenreTag> = []
		if (gfSources.spotify_track && rawData.spotify_track_genres) {
			for (const name of rawData.spotify_track_genres) {
				combined.push({ name, source: 'spotify_track' })
			}
		}
		if (gfSources.everynoise_artist && rawData.everynoise_artist_genres) {
			for (const name of rawData.everynoise_artist_genres) {
				combined.push({ name, source: 'everynoise' })
			}
		}
		if (gfSources.deezer) {
			if (rawData.deezer_genres) {
				for (const name of rawData.deezer_genres) {
					combined.push({ name, source: 'deezer' })
				}
			}
			if (rawData.apple_music_genres) {
				for (const name of rawData.apple_music_genres) {
					combined.push({ name, source: 'apple_music' })
				}
			}
		}
		if (gfSources.spotify_artist && rawData.spotify_artist_genres) {
			for (const name of rawData.spotify_artist_genres) {
				combined.push({ name, source: 'spotify' })
			}
		}

		if (combined.length === 0) return []

		const byName = new Map<string, GenreTag>()
		for (const { name: rawName, source } of combined) {
			const resolvedNames = resolveGenreForFilter(
				rawName,
				source,
				groupGenres,
				filterNoise,
				genreMap
			)
			for (const finalName of resolvedNames) {
				if (!byName.has(finalName)) {
					byName.set(finalName, { name: finalName, source })
				}
			}
		}

		return Array.from(byName.values())
	}

	function buildGenreFilterTrackMap(
		tracks: ReadonlyArray<{ uri: string }> | null | undefined,
		rawGenresMap: ReadonlyMap<string, RawTrackGenres> | null | undefined,
		gfSources: GenreSources,
		groupGenres = true,
		filterNoise = true,
		genreMap: Catalog | null = genrePlaylistsCache
	) {
		const nameSetsMap = new Map<string, Set<string>>()
		const ungroupedNameSetsMap = new Map<string, Set<string>>()
		const map = Object.assign(new Map<string, Array<GenreTag>>(), {
			_nameSetsMap: nameSetsMap,
			_ungroupedNameSetsMap: ungroupedNameSetsMap,
		})
		if (!tracks || !rawGenresMap) return map

		for (const { uri } of tracks) {
			const rawData = rawGenresMap.get(uri)
			const genres = rawData
				? buildTrackGenresForFilter(
						rawData,
						gfSources,
						groupGenres,
						filterNoise,
						genreMap
					)
				: []
			map.set(uri, genres)
			const nameSet = new Set(genres.map((genre) => genre.name))
			nameSetsMap.set(uri, nameSet)

			if (groupGenres && rawData) {
				const ungrouped = buildTrackGenresForFilter(
					rawData,
					gfSources,
					false,
					filterNoise,
					genreMap
				)
				ungroupedNameSetsMap.set(
					uri,
					new Set(ungrouped.map((genre) => genre.name))
				)
			} else {
				ungroupedNameSetsMap.set(uri, nameSet)
			}
		}

		return map
	}

	function translateGenreSelectionForGrouping(
		selectedList: ReadonlyArray<string> | null | undefined,
		rawItemsWithSources: ReadonlyArray<GenreTag> | null | undefined,
		targetGroupGenres: boolean,
		filterNoise = true,
		genreMap: Catalog | null = genrePlaylistsCache
	) {
		if (!selectedList || selectedList.length === 0) return []
		const targetSet = new Set(selectedList)
		const newSet = new Set<string>()

		if (targetGroupGenres) {
			const sVotes = new Set<string>()
			const wVotes = new Set<string>()

			for (const sel of selectedList) {
				const grouped = resolveGenreForFilter(
					sel,
					'everynoise',
					true,
					filterNoise,
					genreMap
				)
				if (grouped.length === 1) sVotes.add(grouped[0])
				else grouped.forEach((g) => wVotes.add(g))
			}

			if (rawItemsWithSources && rawItemsWithSources.length > 0) {
				for (const { name, source } of rawItemsWithSources) {
					const ungrouped = resolveGenreForFilter(
						name,
						source,
						false,
						filterNoise,
						genreMap
					)
					if (!ungrouped.some((u) => targetSet.has(u))) continue
					const grouped = resolveGenreForFilter(
						name,
						source,
						true,
						filterNoise,
						genreMap
					)
					if (grouped.length === 1) sVotes.add(grouped[0])
					else grouped.forEach((g) => wVotes.add(g))
				}
			}

			const finalVotes = sVotes.size > 0 ? sVotes : wVotes
			finalVotes.forEach((g) => newSet.add(g))
		} else if (rawItemsWithSources && rawItemsWithSources.length > 0) {
			const matchedParents = new Set<string>()
			for (const { name, source } of rawItemsWithSources) {
				const grouped = resolveGenreForFilter(
					name,
					source,
					true,
					filterNoise,
					genreMap
				)
				let hit = false
				for (const parent of grouped) {
					if (targetSet.has(parent)) {
						matchedParents.add(parent)
						hit = true
					}
				}
				if (hit) {
					const ungrouped = resolveGenreForFilter(
						name,
						source,
						false,
						filterNoise,
						genreMap
					)
					ungrouped.forEach((u) => newSet.add(u))
				}
			}
			for (const sel of selectedList) {
				if (!matchedParents.has(sel)) {
					const ungrouped = resolveGenreForFilter(
						sel,
						'everynoise',
						false,
						filterNoise,
						genreMap
					)
					ungrouped.forEach((u) => newSet.add(u))
				}
			}
		} else {
			for (const selected of selectedList) {
				const ungrouped = resolveGenreForFilter(
					selected,
					'everynoise',
					false,
					filterNoise,
					genreMap
				)
				ungrouped.forEach((u) => newSet.add(u))
			}
		}

		return Array.from(newSet)
	}

	const mappedSingleGenreCache = new Map<string, Array<string>>()

	function mapSingleRawGenre(rawGenreName: string) {
		const lowerName = rawGenreName.toLowerCase().trim()
		const cached = mappedSingleGenreCache.get(lowerName)
		if (cached) return cached

		if (
			GENRE_FILTER_CLEANUP_KEYWORDS.some((keyword) =>
				lowerName.includes(keyword)
			)
		) {
			mappedSingleGenreCache.set(lowerName, [])
			return []
		}

		const normalizedGenre = normalizeGenre(lowerName)
		const normalizedKey = getNormalizedGenreKey(normalizedGenre)
		const country = VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey]
		const result = country
			? [country.charAt(0).toUpperCase() + country.slice(1)]
			: (VARIANT_TO_MAIN_GENRE_MAP[normalizedKey] ?? [
					firstNonempty(normalizedGenre) ?? lowerName,
				])

		mappedSingleGenreCache.set(lowerName, result)
		return result
	}

	function mapAndNormalizeGenres(
		rawGenres: ReadonlyArray<string | GenreTag> | null | undefined
	) {
		if (!rawGenres || rawGenres.length === 0) return []
		const seen = new Set<string>()
		const result: Array<GenreTag> = []

		for (const genreObj of rawGenres) {
			const rawGenreName =
				typeof genreObj === 'string' ? genreObj : genreObj.name
			if (!rawGenreName) continue
			const source = typeof genreObj === 'string' ? 'unknown' : genreObj.source

			if (source === 'spotify_track') {
				const mappedList = mapSingleRawGenre(rawGenreName)
				if (mappedList.length === 0) continue
				const normName = normalizeGenre(rawGenreName)
				const key = `${normName}\0${source}`
				if (!seen.has(key)) {
					seen.add(key)
					result.push({ name: normName, source })
				}
				continue
			}

			const mappedNames = mapSingleRawGenre(rawGenreName)
			for (const name of mappedNames) {
				const key = `${name}\0${source}`
				if (!seen.has(key)) {
					seen.add(key)
					result.push({ name, source })
				}
			}
		}

		return result
	}

	function filterTracksByGenres<Track extends { uri: string }>(
		tracks: Array<Track>,
		selectedGenres: ReadonlyArray<string>,
		excludedGenres: ReadonlyArray<string>,
		trackGenreMap: TrackGenreMap,
		matchAll: boolean | null = null
	) {
		const effectiveMatchAll = matchAll ?? preferences.matchAllGenres
		const hasSelected = selectedGenres.length > 0
		const hasExcluded = excludedGenres.length > 0

		if (!hasSelected && !hasExcluded) {
			return tracks
		}

		const excludedSet = new Set(excludedGenres)
		const nameSetsMap = trackGenreMap._nameSetsMap
		const ungroupedNameSetsMap = trackGenreMap._ungroupedNameSetsMap

		return tracks.filter((track) => {
			let trackGenreNames = nameSetsMap?.get(track.uri)
			const ungroupedNames = ungroupedNameSetsMap?.get(track.uri)
			if (!trackGenreNames) {
				const trackGenres = trackGenreMap.get(track.uri)
				if (!trackGenres || trackGenres.length === 0) return !hasSelected
				trackGenreNames = new Set(trackGenres.map((genre) => genre.name))
			} else if (
				trackGenreNames.size === 0 &&
				(!ungroupedNames || ungroupedNames.size === 0)
			) {
				return !hasSelected
			}

			const names = trackGenreNames
			const hasGenre = (g: string) =>
				names.has(g) || (ungroupedNames?.has(g) ?? false)
			for (const g of excludedSet) {
				if (hasGenre(g)) return false
			}

			if (!hasSelected) return true

			return effectiveMatchAll
				? selectedGenres.every(hasGenre)
				: selectedGenres.some(hasGenre)
		})
	}

	function resolveMappedGenreScore(
		genreName: string | null | undefined,
		rawGenres: ReadonlyArray<GenreScore | null | undefined> | null | undefined,
		fallbackScore = 0.5
	) {
		if (!genreName || !rawGenres || rawGenres.length === 0) return fallbackScore
		const targetKey = getNormalizedGenreKey(genreName)
		const targetNorm = normalizeGenre(genreName)
		let directMax = 0
		let parentMax = 0

		for (const g of rawGenres) {
			if (!g?.name) continue
			const gScore = typeof g.score === 'number' ? g.score : fallbackScore
			const rawKey = getNormalizedGenreKey(g.name)
			if (rawKey === targetKey || normalizeGenre(g.name) === targetNorm) {
				if (gScore > directMax) directMax = gScore
			} else {
				const mappedMains = VARIANT_TO_MAIN_GENRE_MAP[rawKey]
				if (mappedMains) {
					for (const main of mappedMains) {
						if (
							getNormalizedGenreKey(main) === targetKey ||
							normalizeGenre(main) === targetNorm
						) {
							const inherited = gScore * 0.9
							if (inherited > parentMax) parentMax = inherited
						}
					}
				}
			}
		}
		if (directMax > 0) return directMax
		if (parentMax > 0) return parentMax
		return fallbackScore
	}

	return {
		getCachedGenreMapping: () => genrePlaylistsCache,
		getGenreMapping,
		MOOD_DESCRIPTORS_SET,
		VARIANT_TO_MAIN_COUNTRY_MAP,
		VARIANT_TO_MAIN_GENRE_MAP,
		buildGenreFilterTrackMap,
		buildGenreSearchMatchSet,
		buildTrackGenresForFilter,
		filterTracksByGenres,
		formatGenreTitle,
		getFilterCatalogSubgenresPool,
		getNormalizedGenreKey,
		getSubgenreParentLabel,
		isCountryOnly,
		isPureMoodDescriptorForFilter,
		isSpotifyTrackExcludedConcept,
		isWhitelistedGenre,
		mapAndNormalizeGenres,
		normalizeGenre,
		normalizeGenreTags,
		resolveGenreForFilter,
		resolveMappedGenreScore,
		translateGenreSelectionForGrouping,
	}
}
