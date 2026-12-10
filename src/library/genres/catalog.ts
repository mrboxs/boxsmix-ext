import type { ClientData } from '../../spotify/host.ts'
import {
	COUNTRY_MAPPINGS,
	GENRE_ALIASES_RAW,
	GENRE_MAPPINGS,
} from '../data/genre-data.ts'
import { GENRE_UMBRELLAS } from '../data/genre-umbrellas.ts'
import genrePlaylistIds from '../data/genre_playlist_ids.json' with { type: 'json' }
import type { GenreCatalog } from '../genre-tags/types.ts'
import type { LibraryPreferences } from '../settings-backup/preferences.ts'

export function createGenreCatalog(
	preferences: Pick<LibraryPreferences, 'matchAllGenres'>
) {
	let genrePlaylistsCache: GenreCatalog & {
		_normalizedSet?: Set<string>
	} = null

	const GENRE_ALIAS_MAP = new Map()
	for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
		GENRE_ALIAS_MAP.set(canonical, canonical)
		aliases.forEach((alias) => GENRE_ALIAS_MAP.set(alias, canonical))
	}

	function normalizeGenre(genre: string) {
		if (!genre) return ''
		let lower = genre.toLowerCase().trim()

		if (GENRE_ALIAS_MAP.has(lower)) {
			return GENRE_ALIAS_MAP.get(lower)
		}

		const cleaned = lower
			.replace(/-/g, ' ')
			.replace(/&/g, 'and')
			.replace(/\s+/g, ' ')

		return GENRE_ALIAS_MAP.get(cleaned) || cleaned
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
	const genreTitleCache = new Map()
	const formatGenreTitle = (rawName) => {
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

	const mainGenres = Object.keys(GENRE_MAPPINGS)

	const VARIANT_TO_MAIN_GENRE_MAP = {}
	const VARIANT_TO_MAIN_COUNTRY_MAP = {}
	function getNormalizedGenreKey(genre) {
		return genre
			.toLowerCase()
			.replace(/&/g, 'and')
			.replace(/[\s-]+/g, '')
	}

	Object.entries(GENRE_MAPPINGS).forEach(([mainGenre, variants]) => {
		const canonicalMainGenre = mainGenre
		variants.forEach((variant) => {
			const normalizedKey = getNormalizedGenreKey(variant)
			if (!VARIANT_TO_MAIN_GENRE_MAP[normalizedKey]) {
				VARIANT_TO_MAIN_GENRE_MAP[normalizedKey] = []
			}
			if (
				!VARIANT_TO_MAIN_GENRE_MAP[normalizedKey].includes(canonicalMainGenre)
			) {
				VARIANT_TO_MAIN_GENRE_MAP[normalizedKey].push(canonicalMainGenre)
			}
		})
		const normalizedMainKey = getNormalizedGenreKey(mainGenre)
		if (!VARIANT_TO_MAIN_GENRE_MAP[normalizedMainKey]) {
			VARIANT_TO_MAIN_GENRE_MAP[normalizedMainKey] = [canonicalMainGenre]
		}
	})

	if (typeof GENRE_ALIASES_RAW !== 'undefined') {
		for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
			const canonicalKey = getNormalizedGenreKey(canonical)
			const targetMains =
				VARIANT_TO_MAIN_GENRE_MAP[canonicalKey] ||
				(GENRE_MAPPINGS[canonical] ? [canonical] : null)
			if (targetMains && targetMains.length > 0) {
				aliases.forEach((alias) => {
					const aliasKey = getNormalizedGenreKey(alias)
					if (!VARIANT_TO_MAIN_GENRE_MAP[aliasKey]) {
						VARIANT_TO_MAIN_GENRE_MAP[aliasKey] = []
					}
					targetMains.forEach((mainGenre) => {
						if (!VARIANT_TO_MAIN_GENRE_MAP[aliasKey].includes(mainGenre)) {
							VARIANT_TO_MAIN_GENRE_MAP[aliasKey].push(mainGenre)
						}
					})
				})
			}
		}
	}

	Object.entries(COUNTRY_MAPPINGS).forEach(([mainCountry, variants]) => {
		variants.forEach((variant) => {
			const normalizedKey = getNormalizedGenreKey(variant)
			if (!VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey]) {
				VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey] = mainCountry
			}
		})
		const normalizedMainKey = getNormalizedGenreKey(mainCountry)
		if (!VARIANT_TO_MAIN_COUNTRY_MAP[normalizedMainKey]) {
			VARIANT_TO_MAIN_COUNTRY_MAP[normalizedMainKey] = mainCountry
		}
	})

	let isCountryOnly_Set = null
	function isCountryOnly(tag) {
		if (!tag) return false
		const lowerTag = tag.toLowerCase().trim()

		if (!isCountryOnly_Set) {
			isCountryOnly_Set = new Set<ClientData>()
			Object.keys(COUNTRY_MAPPINGS).forEach((c) =>
				isCountryOnly_Set.add(c.toLowerCase().trim())
			)
			Object.values(COUNTRY_MAPPINGS).forEach((variants) => {
				variants.forEach((v) => isCountryOnly_Set.add(v.toLowerCase().trim()))
			})
		}

		return isCountryOnly_Set.has(lowerTag)
	}

	let isWhitelistedGenre_MappedSet = null
	function isWhitelistedGenre(tag, genreMap) {
		if (!tag) return false
		const normalizedTag = normalizeGenre(tag)

		if (!isWhitelistedGenre_MappedSet) {
			isWhitelistedGenre_MappedSet = new Set<ClientData>()
			Object.keys(GENRE_MAPPINGS).forEach((g) =>
				isWhitelistedGenre_MappedSet.add(normalizeGenre(g))
			)
			Object.values(GENRE_MAPPINGS).forEach((variants) => {
				variants.forEach((v) =>
					isWhitelistedGenre_MappedSet.add(normalizeGenre(v))
				)
			})
			if (typeof GENRE_ALIASES_RAW !== 'undefined') {
				Object.keys(GENRE_ALIASES_RAW).forEach((g) =>
					isWhitelistedGenre_MappedSet.add(normalizeGenre(g))
				)
				Object.values(GENRE_ALIASES_RAW).forEach((aliases) => {
					aliases.forEach((a) =>
						isWhitelistedGenre_MappedSet.add(normalizeGenre(a))
					)
				})
			}
			Object.keys(GENRE_UMBRELLAS).forEach((g) =>
				isWhitelistedGenre_MappedSet.add(normalizeGenre(g))
			)
			Object.values(GENRE_UMBRELLAS).forEach((subgenres) => {
				subgenres.forEach((s) =>
					isWhitelistedGenre_MappedSet.add(normalizeGenre(s))
				)
			})
		}

		const isMapped = isWhitelistedGenre_MappedSet.has(normalizedTag)

		let isInJson = false
		if (genreMap) {
			if (!genreMap._normalizedSet) {
				genreMap._normalizedSet = new Set<ClientData>(
					genreMap.map((p) => normalizeGenre(p.genre))
				)
			}
			isInJson = genreMap._normalizedSet.has(normalizedTag)
		}

		return isMapped || isInJson
	}

	async function getGenreMapping() {
		return (genrePlaylistsCache ??= [...genrePlaylistIds])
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

	let canonicalSubgenreMap = null
	let cachedFilterCatalogSubgenres = null

	function ensureCanonicalSubgenreMap(genreMap = genrePlaylistsCache) {
		const hasEveryNoise = Boolean(
			genreMap && Array.isArray(genreMap) && genreMap.length > 0
		)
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
		const map = new Map() as Map<string, ClientData> & {
			_hasEveryNoise?: boolean
		}
		const register = (rawStr) => {
			if (!rawStr) return
			const clean = rawStr.toLowerCase().trim()
			if (!clean) return
			const norm = normalizeGenre(clean)
			const key = getNormalizedGenreKey(clean)
			const canonical =
				GENRE_ALIAS_MAP.get(clean) ||
				GENRE_ALIAS_MAP.get(norm) ||
				map.get(norm) ||
				map.get(key) ||
				clean
			if (!map.has(clean)) map.set(clean, canonical)
			if (norm && !map.has(norm)) map.set(norm, canonical)
			if (key && !map.has(key)) map.set(key, canonical)
		}

		if (typeof GENRE_ALIASES_RAW !== 'undefined' && GENRE_ALIASES_RAW) {
			Object.keys(GENRE_ALIASES_RAW).forEach(register)
		}
		if (typeof GENRE_MAPPINGS !== 'undefined' && GENRE_MAPPINGS) {
			Object.keys(GENRE_MAPPINGS).forEach(register)
		}
		if (hasEveryNoise) {
			genreMap.forEach((p) => {
				if (p?.genre) register(p.genre)
			})
		}
		if (typeof GENRE_MAPPINGS !== 'undefined' && GENRE_MAPPINGS) {
			Object.values(GENRE_MAPPINGS).forEach((arr) => arr.forEach(register))
		}
		Object.keys(GENRE_UMBRELLAS).forEach(register)
		Object.values(GENRE_UMBRELLAS).forEach((arr) => arr.forEach(register))

		map._hasEveryNoise = hasEveryNoise
		canonicalSubgenreMap = map
		if (wasUpgraded) {
			normalizedGenreTagsCache.clear()
			resolvedFilterGenreCache.clear()
		}
		return map
	}

	function buildGenreSearchMatchSet(searchTerm, groupGenres = true) {
		const matched = new Set<ClientData>()
		if (!searchTerm) return matched

		if (typeof GENRE_ALIASES_RAW !== 'undefined' && GENRE_ALIASES_RAW) {
			for (const [canonical, aliases] of Object.entries(GENRE_ALIASES_RAW)) {
				if (aliases.some((a) => a.includes(searchTerm))) {
					const norm = normalizeGenre(canonical)
					const canonSub = toCanonicalSubgenreName(
						canonical,
						genrePlaylistsCache
					)
					matched.add(canonical.toLowerCase())
					if (norm) matched.add(norm)
					if (canonSub) matched.add(canonSub)
				}
			}
		}

		if (typeof COUNTRY_MAPPINGS !== 'undefined' && COUNTRY_MAPPINGS) {
			for (const [mainCountry, variants] of Object.entries(COUNTRY_MAPPINGS)) {
				if (
					mainCountry.includes(searchTerm) ||
					variants.some((v) => v.includes(searchTerm))
				) {
					matched.add(mainCountry.toLowerCase())
				}
			}
		}

		return matched
	}

	function getSubgenreParentLabel(genreName) {
		if (!genreName) return ''
		const normKey = getNormalizedGenreKey(normalizeGenre(genreName))
		const mains = VARIANT_TO_MAIN_GENRE_MAP[normKey]
		if (!mains || mains.length === 0) return ''
		const lower = genreName.toLowerCase()
		const filtered = mains.filter((m) => m.toLowerCase() !== lower)
		return filtered.length > 0 ? filtered[0] : ''
	}

	function toCanonicalSubgenreName(tag, genreMap = genrePlaylistsCache) {
		if (!tag) return ''
		const lower = (typeof tag === 'string' ? tag : tag?.name || '')
			.toLowerCase()
			.trim()
		if (!lower) return ''
		if (GENRE_ALIAS_MAP.has(lower)) return GENRE_ALIAS_MAP.get(lower)
		const map = ensureCanonicalSubgenreMap(genreMap)
		const norm = normalizeGenre(lower)
		return (
			map.get(lower) ||
			map.get(norm) ||
			map.get(getNormalizedGenreKey(norm)) ||
			norm ||
			lower
		)
	}

	function getFilterCatalogSubgenresPool(genreMap = genrePlaylistsCache) {
		const hasEveryNoise = Boolean(
			genreMap && Array.isArray(genreMap) && genreMap.length > 0
		)
		if (
			cachedFilterCatalogSubgenres &&
			(!hasEveryNoise || cachedFilterCatalogSubgenres._hasEveryNoise)
		) {
			return cachedFilterCatalogSubgenres
		}

		const rawSet = new Set<ClientData>()
		if (typeof GENRE_MAPPINGS !== 'undefined' && GENRE_MAPPINGS) {
			Object.keys(GENRE_MAPPINGS).forEach((g) => rawSet.add(g))
			Object.values(GENRE_MAPPINGS).forEach((arr) =>
				arr.forEach((g) => rawSet.add(g))
			)
		}
		if (typeof GENRE_ALIASES_RAW !== 'undefined' && GENRE_ALIASES_RAW) {
			Object.keys(GENRE_ALIASES_RAW).forEach((g) => rawSet.add(g))
		}
		if (hasEveryNoise) {
			genreMap.forEach((p) => {
				if (p?.genre) rawSet.add(p.genre)
			})
		}

		const canonicalSet = new Set<ClientData>()
		for (const g of rawSet) {
			const canon = toCanonicalSubgenreName(g, genreMap)
			if (
				!canon ||
				isPureMoodDescriptorForFilter(canon) ||
				isCountryOnly(canon)
			)
				continue
			canonicalSet.add(canon)
		}

		cachedFilterCatalogSubgenres = Array.from(canonicalSet).sort()
		cachedFilterCatalogSubgenres._hasEveryNoise = hasEveryNoise
		return cachedFilterCatalogSubgenres
	}

	function isPureMoodDescriptorForFilter(tag) {
		if (!tag) return false
		const lower = (typeof tag === 'string' ? tag : tag?.name || '')
			.toLowerCase()
			.trim()
		if (
			lower === "children's music" ||
			GENRE_FILTER_ALLOWED_MOOD_GENRES.has(lower)
		)
			return false
		return MOOD_DESCRIPTORS_SET.has(lower)
	}

	function isSpotifyTrackExcludedConcept(tag) {
		if (!tag) return false
		const lower = (typeof tag === 'string' ? tag : tag?.name || '')
			.toLowerCase()
			.trim()
		if (GENRE_FILTER_ALLOWED_MOOD_GENRES.has(lower)) return false
		if (lower === "children's music" || MOOD_DESCRIPTORS_SET.has(lower))
			return true
		const norm = normalizeGenre(lower)
		if (GENRE_FILTER_ALLOWED_MOOD_GENRES.has(norm)) return false
		return norm === "children's music" || MOOD_DESCRIPTORS_SET.has(norm)
	}

	function isCuratedModifierOrCountryWord(word) {
		if (!word) return false
		return CURATED_GENRE_MODIFIER_WORDS.has(word) || isCountryOnly(word)
	}

	const CURATED_GENRE_MULTIWORD_MODIFIER_SET = new Set(
		CURATED_GENRE_MULTIWORD_MODIFIERS
	)

	function getGenreModifierStepAt(words, idx, limitIdx) {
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

	function areAllWordsGenreModifiers(words, fromIdx, toIdx) {
		let k = fromIdx
		while (k <= toIdx) {
			const step = getGenreModifierStepAt(words, k, toIdx)
			if (step === 0) return false
			k += step
		}
		return true
	}

	const normalizedGenreTagsCache = new Map()

	function normalizeGenreTags(rawTag, genreMap = genrePlaylistsCache) {
		const tagStr = typeof rawTag === 'string' ? rawTag : rawTag?.name || ''
		const lower = tagStr.toLowerCase().trim()
		if (!lower || lower.length < 2 || /^\d+$/.test(lower)) return []
		if (GENRE_FILTER_CLEANUP_KEYWORDS.some((kw) => lower.includes(kw)))
			return []

		const hasEveryNoise = Boolean(genreMap && genreMap.length > 0)
		const cacheKey = `${lower}\0${hasEveryNoise ? 1 : 0}`
		if (normalizedGenreTagsCache.has(cacheKey)) {
			return normalizedGenreTagsCache.get(cacheKey)
		}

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

		if (/[\/,;]/.test(lower)) {
			const parts = lower
				.split(/[\/,;]+/)
				.map((p) => p.trim())
				.filter(Boolean)
			if (parts.length > 1 && parts.length <= 4) {
				const collected = []
				let allPartsValid = true
				for (let i = 0; i < parts.length; i++) {
					const partRes = normalizeGenreTags(parts[i], genreMap)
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
					if (start > 0 && !areAllWordsGenreModifiers(words, 0, start - 1))
						continue
					if (
						end < words.length - 1 &&
						!areAllWordsGenreModifiers(words, end + 1, words.length - 1)
					)
						continue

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

	const resolvedFilterGenreCache = new Map()

	function resolveGenreForFilter(
		rawGenreName,
		source,
		groupGenres = true,
		filterNoise = true,
		genreMap = genrePlaylistsCache
	) {
		const rawStr =
			typeof rawGenreName === 'string' ? rawGenreName : rawGenreName?.name || ''
		if (!rawStr) return []
		const lowerName = rawStr.toLowerCase().trim()
		if (!lowerName || /^\d+$/.test(lowerName)) return []

		const isSpotifyTrack = source === 'spotify_track'

		const hasEveryNoise = Boolean(genreMap && genreMap.length > 0)
		const cacheKey = `${lowerName}\0${isSpotifyTrack ? 'sp' : 'o'}\0${groupGenres ? 1 : 0}\0${filterNoise ? 1 : 0}\0${hasEveryNoise ? 1 : 0}`

		if (resolvedFilterGenreCache.has(cacheKey)) {
			return resolvedFilterGenreCache.get(cacheKey)
		}

		if (GENRE_FILTER_CLEANUP_KEYWORDS.some((kw) => lowerName.includes(kw))) {
			resolvedFilterGenreCache.set(cacheKey, [])
			return []
		}

		if (isSpotifyTrack && isSpotifyTrackExcludedConcept(lowerName)) {
			resolvedFilterGenreCache.set(cacheKey, [])
			return []
		}

		let candidateTags
		{
			const norm = normalizeGenre(lowerName)
			if (
				filterNoise &&
				(isPureMoodDescriptorForFilter(lowerName) ||
					isPureMoodDescriptorForFilter(norm))
			) {
				resolvedFilterGenreCache.set(cacheKey, [])
				return []
			}
			candidateTags = [lowerName]
		}

		const out = []
		const seen = new Set<ClientData>()

		for (let i = 0; i < candidateTags.length; i++) {
			const tag = candidateTags[i]
			const normGenre = normalizeGenre(tag)
			const normKey = getNormalizedGenreKey(normGenre)

			let mappedList
			if (VARIANT_TO_MAIN_COUNTRY_MAP[normKey]) {
				const mainCountry = VARIANT_TO_MAIN_COUNTRY_MAP[normKey]
				mappedList = [
					mainCountry.charAt(0).toUpperCase() + mainCountry.slice(1),
				]
			} else if (groupGenres && VARIANT_TO_MAIN_GENRE_MAP[normKey]) {
				mappedList = VARIANT_TO_MAIN_GENRE_MAP[normKey]
			} else {
				mappedList = [toCanonicalSubgenreName(tag, genreMap)]
			}

			for (let j = 0; j < mappedList.length; j++) {
				const item = mappedList[j]
				if (!item) continue
				if (isSpotifyTrack && isSpotifyTrackExcludedConcept(item)) continue
				if (filterNoise && isPureMoodDescriptorForFilter(item)) continue
				if (!seen.has(item)) {
					seen.add(item)
					out.push(item)
				}
			}
		}

		resolvedFilterGenreCache.set(cacheKey, out)
		return out
	}

	function buildTrackGenresForFilter(
		rawData,
		gfSources,
		groupGenres = true,
		filterNoise = true,
		genreMap = genrePlaylistsCache
	) {
		if (!rawData) return []

		const combined = []
		if (gfSources.spotify_track && rawData.spotify_track_genres) {
			for (let i = 0; i < rawData.spotify_track_genres.length; i++) {
				combined.push({
					name: rawData.spotify_track_genres[i],
					source: 'spotify_track',
				})
			}
		}
		if (gfSources.everynoise_artist && rawData.everynoise_artist_genres) {
			for (let i = 0; i < rawData.everynoise_artist_genres.length; i++) {
				combined.push({
					name: rawData.everynoise_artist_genres[i],
					source: 'everynoise',
				})
			}
		}
		if (gfSources.deezer) {
			if (rawData.deezer_genres) {
				for (let i = 0; i < rawData.deezer_genres.length; i++) {
					combined.push({ name: rawData.deezer_genres[i], source: 'deezer' })
				}
			}
			if (rawData.apple_music_genres) {
				for (let i = 0; i < rawData.apple_music_genres.length; i++) {
					combined.push({
						name: rawData.apple_music_genres[i],
						source: 'apple_music',
					})
				}
			}
		}
		if (gfSources.spotify_artist && rawData.spotify_artist_genres) {
			for (let i = 0; i < rawData.spotify_artist_genres.length; i++) {
				combined.push({
					name: rawData.spotify_artist_genres[i],
					source: 'spotify',
				})
			}
		}

		if (combined.length === 0) return []

		const byName = new Map()
		for (let i = 0; i < combined.length; i++) {
			const { name: rawName, source } = combined[i]
			const resolvedNames = resolveGenreForFilter(
				rawName,
				source,
				groupGenres,
				filterNoise,
				genreMap
			)
			for (let j = 0; j < resolvedNames.length; j++) {
				const finalName = resolvedNames[j]
				const existing = byName.get(finalName)
				if (!existing) {
					byName.set(finalName, { name: finalName, source })
				}
			}
		}

		return Array.from(byName.values())
	}

	function buildGenreFilterTrackMap(
		tracks,
		rawGenresMap,
		gfSources,
		groupGenres = true,
		filterNoise = true,
		genreMap = genrePlaylistsCache
	) {
		const map = new Map() as Map<string, ClientData> & {
			_nameSetsMap?: Map<string, Set<string>>
			_ungroupedNameSetsMap?: Map<string, Set<string>>
		}
		const nameSetsMap = new Map()
		const ungroupedNameSetsMap = new Map()
		if (!tracks || !rawGenresMap) {
			map._nameSetsMap = nameSetsMap
			map._ungroupedNameSetsMap = ungroupedNameSetsMap
			return map
		}

		for (let i = 0; i < tracks.length; i++) {
			const uri = tracks[i].uri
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
			const nameSet = new Set<ClientData>()
			for (let j = 0; j < genres.length; j++) {
				nameSet.add(genres[j].name)
			}
			nameSetsMap.set(uri, nameSet)

			if (groupGenres && rawData) {
				const ungrouped = buildTrackGenresForFilter(
					rawData,
					gfSources,
					false,
					filterNoise,
					genreMap
				)
				const uSet = new Set<ClientData>()
				for (let j = 0; j < ungrouped.length; j++) {
					uSet.add(ungrouped[j].name)
				}
				ungroupedNameSetsMap.set(uri, uSet)
			} else {
				ungroupedNameSetsMap.set(uri, nameSet)
			}
		}

		map._nameSetsMap = nameSetsMap
		map._ungroupedNameSetsMap = ungroupedNameSetsMap
		return map
	}

	function translateGenreSelectionForGrouping(
		selectedList,
		rawItemsWithSources,
		targetGroupGenres,
		filterNoise = true,
		genreMap = genrePlaylistsCache
	) {
		if (!selectedList || selectedList.length === 0) return []
		const targetSet = new Set<ClientData>(selectedList)
		const newSet = new Set<ClientData>()

		if (targetGroupGenres) {
			const sVotes = new Set<ClientData>()
			const wVotes = new Set<ClientData>()

			for (let i = 0; i < selectedList.length; i++) {
				const sel = selectedList[i]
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
				for (let i = 0; i < rawItemsWithSources.length; i++) {
					const { name, source } = rawItemsWithSources[i]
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
			const matchedParents = new Set<ClientData>()
			for (let i = 0; i < rawItemsWithSources.length; i++) {
				const { name, source } = rawItemsWithSources[i]
				const grouped = resolveGenreForFilter(
					name,
					source,
					true,
					filterNoise,
					genreMap
				)
				let hit = false
				for (let j = 0; j < grouped.length; j++) {
					if (targetSet.has(grouped[j])) {
						matchedParents.add(grouped[j])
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
			for (let i = 0; i < selectedList.length; i++) {
				const sel = selectedList[i]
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
			for (let i = 0; i < selectedList.length; i++) {
				const ungrouped = resolveGenreForFilter(
					selectedList[i],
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

	const mappedSingleGenreCache = new Map()

	function mapSingleRawGenre(rawGenreName) {
		const lowerName = rawGenreName.toLowerCase().trim()
		if (mappedSingleGenreCache.has(lowerName)) {
			return mappedSingleGenreCache.get(lowerName)
		}

		const GENRE_CLEANUP_KEYWORDS = [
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

		if (GENRE_CLEANUP_KEYWORDS.some((keyword) => lowerName.includes(keyword))) {
			mappedSingleGenreCache.set(lowerName, [])
			return []
		}

		const normalizedGenre = normalizeGenre(lowerName)
		const normalizedKey = getNormalizedGenreKey(normalizedGenre)
		let result

		if (VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey]) {
			const mainCountry = VARIANT_TO_MAIN_COUNTRY_MAP[normalizedKey]
			result = [mainCountry.charAt(0).toUpperCase() + mainCountry.slice(1)]
		} else if (VARIANT_TO_MAIN_GENRE_MAP[normalizedKey]) {
			result = VARIANT_TO_MAIN_GENRE_MAP[normalizedKey]
		} else {
			result = [normalizedGenre || lowerName]
		}

		mappedSingleGenreCache.set(lowerName, result)
		return result
	}

	function mapAndNormalizeGenres(rawGenres) {
		if (!rawGenres || rawGenres.length === 0) return []
		const seen = new Set<ClientData>()
		const result = []

		for (let i = 0; i < rawGenres.length; i++) {
			const genreObj = rawGenres[i]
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
			for (let j = 0; j < mappedNames.length; j++) {
				const name = mappedNames[j]
				const key = `${name}\0${source}`
				if (!seen.has(key)) {
					seen.add(key)
					result.push({ name, source })
				}
			}
		}

		return result
	}

	function filterTracksByGenres(
		tracks,
		selectedGenres,
		excludedGenres,
		trackGenreMap,
		matchAll = null
	) {
		const effectiveMatchAll =
			matchAll !== null ? matchAll : preferences.matchAllGenres
		const hasSelected = selectedGenres.length > 0
		const hasExcluded = excludedGenres.length > 0

		if (!hasSelected && !hasExcluded) {
			return tracks
		}

		const excludedSet = hasExcluded ? new Set<ClientData>(excludedGenres) : null
		const nameSetsMap = trackGenreMap._nameSetsMap
		const ungroupedNameSetsMap = trackGenreMap._ungroupedNameSetsMap

		return tracks.filter((track) => {
			let trackGenreNames = nameSetsMap ? nameSetsMap.get(track.uri) : null
			const ungroupedNames = ungroupedNameSetsMap
				? ungroupedNameSetsMap.get(track.uri)
				: null
			if (!trackGenreNames) {
				const trackGenres = trackGenreMap.get(track.uri)
				if (!trackGenres || trackGenres.length === 0) return !hasSelected
				trackGenreNames = new Set<ClientData>()
				for (let i = 0; i < trackGenres.length; i++) {
					trackGenreNames.add(trackGenres[i].name)
				}
			} else if (
				trackGenreNames.size === 0 &&
				(!ungroupedNames || ungroupedNames.size === 0)
			) {
				return !hasSelected
			}

			const hasGenre = (g) =>
				trackGenreNames.has(g) ||
				(ungroupedNames ? ungroupedNames.has(g) : false)

			if (hasExcluded) {
				for (const g of excludedSet) {
					if (hasGenre(g)) return false
				}
			}

			if (!hasSelected) return true

			if (effectiveMatchAll) {
				for (let i = 0; i < selectedGenres.length; i++) {
					if (!hasGenre(selectedGenres[i])) return false
				}
				return true
			} else {
				for (let i = 0; i < selectedGenres.length; i++) {
					if (hasGenre(selectedGenres[i])) return true
				}
				return false
			}
		})
	}

	function resolveMappedGenreScore(genreName, rawGenres, fallbackScore = 0.5) {
		if (!genreName || !rawGenres || rawGenres.length === 0) return fallbackScore
		const targetKey = getNormalizedGenreKey(genreName)
		const targetNorm = normalizeGenre(genreName)
		let directMax = 0
		let parentMax = 0

		for (let i = 0; i < rawGenres.length; i++) {
			const g = rawGenres[i]
			if (!g || !g.name) continue
			const gScore = typeof g.score === 'number' ? g.score : fallbackScore
			const rawKey = getNormalizedGenreKey(g.name)
			if (rawKey === targetKey || normalizeGenre(g.name) === targetNorm) {
				if (gScore > directMax) directMax = gScore
			} else {
				const mappedMains = VARIANT_TO_MAIN_GENRE_MAP[rawKey]
				if (mappedMains) {
					for (let j = 0; j < mappedMains.length; j++) {
						const main = mappedMains[j]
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
