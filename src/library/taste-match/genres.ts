import type { createGenreCatalog } from '../genres/catalog.ts'
import { statistics } from '../statistics.ts'
import { firstNonempty } from '../track-format.ts'
import type { TasteFeatures, TasteGenre, TrackMusicProfile } from './types.ts'
import { genreName, genreScore } from './types.ts'

const dimensions = ['M', 'U', 'S', 'I', 'C'] as const
type MusicWeights = Partial<Record<(typeof dimensions)[number], number>>
type MusicCatalog = Pick<
	ReturnType<typeof createGenreCatalog>,
	'normalizeGenre' | 'getNormalizedGenreKey' | 'MOOD_DESCRIPTORS_SET'
>

const MUSIC_MODEL_MAP: Record<string, MusicWeights> = {
	chill: { M: 1.0 },
	nostalgia: { M: 1.0 },
	'easy listening': { M: 1.0 },
	relaxing: { M: 1.0 },
	slow: { M: 1.0 },
	mellow: { M: 1.0 },
	love: { M: 1.0 },
	soft: { M: 1.0 },
	melancholy: { M: 1.0 },
	moody: { M: 1.0 },
	calm: { M: 1.0 },
	sad: { M: 1.0 },
	romantic: { M: 1.0 },
	tranquil: { M: 1.0 },
	smooth: { M: 1.0 },
	quiet: { M: 1.0 },
	dark: { M: 1.0 },
	acoustic: { M: 0.8, U: 0.2 },
	lounge: { M: 1.0 },
	'chill beats': { M: 0.8, C: 0.2 },
	emotional: { M: 1.0 },
	'new age': { M: 0.8, S: 0.2 },
	downtempo: { M: 0.7, C: 0.3 },
	soothing: { M: 1.0 },
	peaceful: { M: 1.0 },
	gentle: { M: 1.0 },
	atmospheric: { M: 0.8, S: 0.2 },
	cozy: { M: 1.0 },
	sensual: { M: 1.0 },
	ambient: { M: 0.9, S: 0.1 },
	"children's music": { M: 0.8, U: 0.2 },
	ethereal: { M: 0.8, S: 0.2 },
	nature: { M: 1.0 },
	rain: { M: 1.0 },
	lullaby: { M: 1.0 },
	chanson: { M: 0.7, S: 0.3 },
	spiritual: { M: 0.6, U: 0.4 },
	soulful: { M: 0.6, S: 0.4 },
	country: { U: 1.0 },
	'singer-songwriter': { U: 0.7, M: 0.3 },
	folk: { U: 0.9, M: 0.1 },
	americana: { U: 1.0 },
	gospel: { U: 0.8, S: 0.2 },
	bluegrass: { S: 0.6, U: 0.4 },
	worship: { U: 0.8, M: 0.2 },
	devotional: { U: 0.8, M: 0.2 },
	ccm: { U: 0.6, C: 0.4 },
	sertanejo: { U: 1.0 },
	tejano: { U: 1.0 },
	norteno: { U: 1.0 },
	sierreno: { U: 1.0 },
	banda: { U: 1.0 },
	'country blues': { U: 0.7, S: 0.3 },
	classical: { S: 1.0 },
	jazz: { S: 1.0 },
	blues: { S: 0.8, U: 0.2 },
	classy: { S: 1.0 },
	soundtrack: { S: 0.8, M: 0.2 },
	'soul funk': { S: 0.6, C: 0.4 },
	latin: { S: 0.5, C: 0.5 },
	orchestral: { S: 1.0 },
	symphony: { S: 1.0 },
	'acid jazz': { S: 0.7, C: 0.3 },
	epic: { S: 0.6, I: 0.4 },
	'swing music': { S: 0.8, C: 0.2 },
	'classical piano': { S: 0.9, M: 0.1 },
	'gregorian chant': { S: 0.8, M: 0.2 },
	tango: { S: 0.9, I: 0.1 },
	bolero: { S: 0.8, M: 0.2 },
	cumbia: { S: 0.6, C: 0.4 },
	mariachi: { S: 0.8, U: 0.2 },
	'bossa nova': { S: 0.7, M: 0.3 },
	flamenco: { S: 0.8, I: 0.2 },
	samba: { S: 0.7, C: 0.3 },
	salsa: { S: 0.6, C: 0.4 },
	pagode: { C: 0.6, S: 0.4 },
	'big band': { S: 1.0 },
	cabaret: { S: 1.0 },
	minimalism: { S: 0.8, M: 0.2 },
	opera: { S: 1.0 },
	musicals: { S: 0.8, M: 0.2 },
	'a cappella': { S: 0.7, M: 0.3 },
	'progressive rock': { S: 0.7, I: 0.3 },
	rock: { I: 1.0 },
	'rock and roll': { U: 0.6, I: 0.4 },
	metal: { I: 1.0 },
	'hard rock': { I: 1.0 },
	aggressive: { I: 1.0 },
	punk: { I: 1.0 },
	angst: { I: 1.0 },
	emo: { I: 0.7, M: 0.3 },
	'heavy metal': { I: 1.0 },
	angry: { I: 1.0 },
	'nu metal': { I: 0.9, C: 0.1 },
	'alternative metal': { I: 0.9, C: 0.1 },
	'rock en espanol': { I: 0.9, C: 0.1 },
	grunge: { I: 1.0 },
	'death metal': { I: 1.0 },
	metalcore: { I: 1.0 },
	screamo: { I: 1.0 },
	'post-hardcore': { I: 0.9, C: 0.1 },
	rockabilly: { I: 0.8, U: 0.2 },
	industrial: { I: 0.8, C: 0.2 },
	'hardcore punk': { I: 1.0 },
	'black metal': { I: 1.0 },
	'doom metal': { I: 1.0 },
	'southern rock': { I: 0.7, U: 0.3 },
	pop: { U: 0.4, C: 0.4, M: 0.2 },
	electronic: { M: 0.6, C: 0.4 },
	electronica: { M: 0.6, C: 0.4 },
	'dance pop': { C: 0.6, U: 0.4 },
	dance: { C: 0.6, M: 0.4 },
	electropop: { C: 0.8, M: 0.2 },
	upbeat: { C: 1.0 },
	energetic: { C: 0.7, I: 0.3 },
	electro: { C: 0.8, M: 0.2 },
	edm: { C: 1.0 },
	fast: { C: 1.0 },
	happy: { C: 0.7, M: 0.3 },
	'pump up': { C: 0.8, I: 0.2 },
	anime: { C: 0.7, I: 0.3 },
	beats: { C: 0.8, M: 0.2 },
	'hip hop': { C: 1.0 },
	club: { C: 1.0 },
	rap: { C: 1.0 },
	disco: { C: 1.0 },
	house: { C: 1.0 },
	garage: { C: 1.0 },
	gaming: { C: 0.7, I: 0.3 },
	'bubblegum pop': { C: 1.0 },
	ibiza: { C: 1.0 },
	funk: { C: 0.8, S: 0.2 },
	techno: { C: 1.0 },
	'minimal techno': { C: 0.7, M: 0.3 },
	motivation: { C: 0.8, I: 0.2 },
	trap: { C: 1.0 },
	trance: { C: 1.0 },
	'goa trance': { C: 0.8, I: 0.2 },
	funny: { C: 0.8, U: 0.2 },
	motown: { C: 0.6, S: 0.4 },
	reggaeton: { C: 1.0 },
	reggae: { S: 0.5, C: 0.5 },
	'k-pop': { C: 1.0 },
	dub: { C: 0.8, M: 0.2 },
	ska: { C: 0.7, I: 0.3 },
	'drum and bass': { C: 0.8, I: 0.2 },
	'j-pop': { C: 1.0 },
	dubstep: { C: 0.8, I: 0.2 },
	'trap latino': { C: 1.0 },
	'gangster rap': { C: 1.0 },
	crunk: { C: 1.0 },
	hardstyle: { C: 0.8, I: 0.2 },
	'hardcore techno': { C: 0.8, I: 0.2 },
	afrobeats: { C: 1.0 },
	dancehall: { C: 1.0 },
	'funk carioca': { C: 1.0 },
	merengue: { C: 1.0 },
	bachata: { C: 1.0 },
	'roots reggae': { S: 0.5, C: 0.3, U: 0.2 },
	grime: { C: 0.8, I: 0.2 },
	'happy hardcore': { C: 0.8, I: 0.2 },
	chillwave: { M: 0.6, C: 0.4 },
	'pop rock': { C: 0.6, I: 0.4 },
	'alternative rock': { I: 0.7, C: 0.3 },
	'modern rock': { I: 0.7, C: 0.3 },
	indie: { C: 0.5, M: 0.3, U: 0.2 },
	'classic rock': { I: 0.8, S: 0.2 },
	'soft rock': { M: 0.7, I: 0.3 },
	'indie rock': { I: 0.6, C: 0.3, M: 0.1 },
	'pop rap': { C: 1.0 },
	'indie pop': { C: 0.6, M: 0.4 },
	synthpop: { C: 0.8, M: 0.2 },
	'synth pop': { C: 0.8, M: 0.2 },
	'alternative pop': { C: 0.7, M: 0.3 },
	'garage rock': { I: 0.8, U: 0.2 },
	'r&b': { M: 0.6, C: 0.4 },
	'electro house': { C: 0.8, I: 0.2 },
	'roots rock': { I: 0.6, U: 0.4 },
	'folk rock': { U: 0.6, I: 0.4 },
	'psychedelic rock': { I: 0.6, S: 0.4 },
	'pop punk': { I: 0.6, C: 0.4 },
	'new wave': { C: 0.6, I: 0.4 },
	'jazz blues': { S: 0.8, U: 0.2 },
	britpop: { C: 0.6, I: 0.4 },
	'folk pop': { U: 0.5, C: 0.3, M: 0.2 },
	soul: { M: 0.6, S: 0.4 },
	'jazz funk': { S: 0.7, C: 0.3 },
	'trip hop': { C: 0.5, M: 0.3, S: 0.2 },
	'deep house': { C: 0.8, M: 0.2 },
	aor: { I: 0.5, M: 0.3, S: 0.2 },
	spooky: { M: 0.5, I: 0.5 },
	'indie folk': { U: 0.6, M: 0.4 },
	chillstep: { C: 0.6, M: 0.4 },
	'blues rock': { I: 0.7, S: 0.3 },
	'dream pop': { M: 0.7, C: 0.3 },
	'funk rock': { I: 0.6, C: 0.4 },
	synthwave: { C: 0.6, M: 0.4 },
	'smooth jazz': { S: 0.7, M: 0.3 },
	'alternative hip hop': { C: 0.7, S: 0.3 },
	'country rock': { U: 0.6, I: 0.4 },
	'post-punk': { I: 0.7, S: 0.3 },
	'southern hip hop': { C: 1.0 },
	vaporwave: { M: 0.6, C: 0.4 },
	'post-rock': { S: 0.5, I: 0.5 },
	shoegaze: { I: 0.6, M: 0.4 },
}

export const musicModelGenres = Object.keys(MUSIC_MODEL_MAP)

const VALID_HIERARCHICAL_GENRE_TOKENS = new Set([
	'pop',
	'rock',
	'rap',
	'hip hop',
	'metal',
	'jazz',
	'blues',
	'folk',
	'country',
	'soul',
	'funk',
	'house',
	'techno',
	'trance',
	'electro',
	'electronic',
	'electronica',
	'dance',
	'indie',
	'punk',
	'reggae',
	'reggaeton',
	'latin',
	'trap',
	'dub',
	'dubstep',
	'classical',
	'ambient',
	'gospel',
	'disco',
	'ska',
	'grunge',
	'emo',
	'opera',
	'industrial',
	'americana',
	'bluegrass',
	'cumbia',
	'salsa',
	'samba',
	'flamenco',
	'tango',
	'bolero',
	'bachata',
	'merengue',
	'afrobeats',
	'dancehall',
	'grime',
	'synthwave',
	'vaporwave',
	'shoegaze',
	'acoustic',
	'lounge',
	'downtempo',
	'soundtrack',
	'synthpop',
	'synth pop',
	'electropop',
	'britpop',
	'garage',
	'metalcore',
	'hardstyle',
])

export function getHierarchicalTokens(genreStr: string | null | undefined) {
	const tokens: Array<{ name: string; weight: number }> = []
	if (!genreStr) return tokens
	const full = genreStr.trim().toLowerCase()
	tokens.push({ name: full, weight: 1.0 })

	const words = full.split(/\s+/)
	if (words.length > 1) {
		words.forEach((w) => {
			if (w.length > 2 && VALID_HIERARCHICAL_GENRE_TOKENS.has(w)) {
				tokens.push({ name: w, weight: 0.2 })
			}
		})
		if (words.length > 2) {
			const tail = words.slice(1).join(' ')
			const head = words.slice(0, -1).join(' ')
			if (VALID_HIERARCHICAL_GENRE_TOKENS.has(tail)) {
				tokens.push({ name: tail, weight: 0.4 })
			}
			if (VALID_HIERARCHICAL_GENRE_TOKENS.has(head)) {
				tokens.push({ name: head, weight: 0.4 })
			}
		}
	}
	return tokens
}

function profileFromAudio(features: TasteFeatures) {
	const energy = Number(features.energy) / 100
	const acousticness = Number(firstNonempty(features.acousticness) ?? 0) / 100
	const instrumentalness =
		Number(firstNonempty(features.instrumentalness) ?? 0) / 100
	const danceability = Number(firstNonempty(features.danceability) ?? 0) / 100
	return statistics.normalize([
		(1 - energy) * acousticness,
		acousticness * 0.5 + 0.2,
		instrumentalness * acousticness + 0.1,
		energy * (1 - acousticness),
		danceability * energy,
	])
}

export function createTrackMusicProfile({
	normalizeGenre,
	getNormalizedGenreKey,
	MOOD_DESCRIPTORS_SET: moodDescriptors,
}: MusicCatalog): TrackMusicProfile {
	const modelByGenre: Record<string, MusicWeights | undefined> = {}
	for (const [name, model] of Object.entries(MUSIC_MODEL_MAP)) {
		modelByGenre[name] = model
		modelByGenre[normalizeGenre(name)] = model
		modelByGenre[getNormalizedGenreKey(name)] = model
	}

	function resolveModel(name: string, allowMood: boolean) {
		if (!name) return null
		const lower = name.toLowerCase().trim()
		const normalized = normalizeGenre(lower)
		const compact = getNormalizedGenreKey(lower)
		const isMood = moodDescriptors.has(lower) || moodDescriptors.has(normalized)
		if (
			isMood &&
			(!allowMood ||
				lower === "children's music" ||
				normalized === "children's music")
		) {
			return null
		}
		const direct =
			modelByGenre[lower] ?? modelByGenre[normalized] ?? modelByGenre[compact]
		if (direct) return direct

		for (const key of musicModelGenres) {
			if (
				!moodDescriptors.has(key) &&
				(lower.includes(key) || key.includes(lower) || normalized.includes(key))
			) {
				return MUSIC_MODEL_MAP[key]
			}
		}
		for (const token of normalized.split(/\s+/)) {
			const model = modelByGenre[token]
			if (token.length > 2 && !moodDescriptors.has(token) && model) return model
		}
		return null
	}

	return (genres, features) => {
		const vector = [0, 0, 0, 0, 0]
		let totalWeight = 0
		const addGenre = (
			genre: TasteGenre,
			allowMood: boolean,
			fallback: number
		) => {
			const model = resolveModel(genreName(genre), allowMood)
			if (!model) return 0

			const weight = genreScore(genre, fallback)
			for (const [index, dimension] of dimensions.entries()) {
				const fraction = model[dimension]
				if (fraction) vector[index] += fraction * weight
			}
			return weight
		}

		if (genres?.length) {
			for (const genre of genres) {
				const lower = (firstNonempty(genreName(genre)) ?? '')
					.toLowerCase()
					.trim()
				if (
					!moodDescriptors.has(lower) &&
					!moodDescriptors.has(normalizeGenre(lower))
				) {
					totalWeight += addGenre(genre, false, 1)
				}
			}

			if (totalWeight === 0) {
				for (const genre of genres) totalWeight += addGenre(genre, true, 0.5)
				if (totalWeight > 0 && features?.energy != null) {
					const moods = statistics.normalize(vector)
					const audio = profileFromAudio(features)
					return statistics.normalize(
						moods.map((value, index) => 0.5 * value + 0.5 * audio[index])
					)
				}
			}
		}
		if (totalWeight > 0) return statistics.normalize(vector)
		if (features?.energy != null) return profileFromAudio(features)
		return [0.2, 0.2, 0.2, 0.2, 0.2]
	}
}
