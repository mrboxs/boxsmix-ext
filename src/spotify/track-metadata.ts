import * as Effect from 'effect/Effect'
import { readField, readVarint } from './protobuf.ts'
import type { LocalStorageAPI, Spicetify } from './spicetify.ts'
import { isRecord, readJSON, saveJSON } from './storage.ts'

type AudioMetadata = { bpm?: number; key?: string; camelot?: string }
type TrackMetadata = AudioMetadata & { genres: Array<string> }
type CacheEntry = { expiresAt: number; metadata: TrackMetadata | null }
type MetadataClient = Pick<Spicetify, 'Platform'> & {
	getAudioData?(uri: string): Promise<unknown>
	LocalStorage: LocalStorageAPI
}

const CACHE_KEY = 'boxsmix:track-metadata:v1'
const CACHE_LIMIT = 200
const CACHE_TTL = 7 * 24 * 60 * 60 * 1000
const PARTIAL_TTL = 5 * 60 * 1000
const EMPTY_TTL = 60 * 1000
export const AUDIO_ATTRIBUTES_V2 = 222
const TRACK_DESCRIPTOR = 6
const DESCRIPTOR_GENRE = 1
const MAX_GENRES = 3
const CAMELOT = /^(?:[1-9]|1[0-2])[AB]$/
const NOTES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]
const decoder = new TextDecoder()

export const isTrackUri = (uri: string) => /^spotify:track:[\da-z]+$/i.test(uri)

const bpmValue = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value) && value > 0
		? value
		: undefined

const camelotValue = (value: unknown) =>
	typeof value === 'string' && CAMELOT.test(value) ? value : undefined

function nativeAudio(value: unknown): AudioMetadata {
	if (!isRecord(value)) return {}
	const bpm = bpmValue(value.bpm)
	if (!isRecord(value.key)) return { bpm }
	const { key: note, mode, camelotKey } = value.key
	const pitch =
		typeof note === 'string' && /^[A-G][b#♭♯]?$/.test(note)
			? note.replace('#', '♯').replace('b', '♭')
			: undefined
	const scale = mode === 1 ? 'minor' : mode === 2 ? 'major' : ''
	return {
		bpm,
		key: pitch && scale ? `${pitch} ${scale}` : undefined,
		camelot: isRecord(camelotKey) ? camelotValue(camelotKey.value) : undefined,
	}
}

function analyzedAudio(value: unknown): AudioMetadata {
	if (!isRecord(value) || !isRecord(value.track)) return {}
	const { tempo, key, mode } = value.track
	const bpm = bpmValue(tempo)
	if (
		typeof key !== 'number' ||
		!Number.isInteger(key) ||
		key < 0 ||
		key >= NOTES.length ||
		(mode !== 0 && mode !== 1)
	) {
		return { bpm }
	}
	const minor = mode === 0
	// The A and B rings use the same number for relative minor and major.
	const relativeMajor = (key + (minor ? 3 : 0)) % NOTES.length
	return {
		bpm,
		key: `${NOTES[key]} ${minor ? 'minor' : 'major'}`,
		camelot: `${CAMELOT_MAJOR[relativeMajor]}${minor ? 'A' : 'B'}`,
	}
}

function describesGenre(bytes: Uint8Array) {
	for (let offset = 0; offset < bytes.length;) {
		const entry = readVarint(bytes, offset)
		if (!entry) return false
		if (entry[0] === DESCRIPTOR_GENRE) return true
		offset = entry[1]
	}
	return false
}

function readGenre(bytes: Uint8Array) {
	let text = ''
	let localized = ''
	let weight = 0
	let genre = false
	for (let offset = 0; offset < bytes.length;) {
		const field = readField(bytes, offset)
		if (!field) return
		offset = field.end
		if (field.number === 1 && field.wire === 2) {
			text = decoder.decode(bytes.subarray(field.start, field.end))
		} else if (field.number === 2 && field.wire === 5) {
			weight = new DataView(
				bytes.buffer,
				bytes.byteOffset + field.start,
				4
			).getFloat32(0, true)
		} else if (field.number === 3 && (field.wire === 0 || field.wire === 2)) {
			genre ||= describesGenre(bytes.subarray(field.start, field.end))
		} else if (field.number === 5 && field.wire === 2) {
			localized = decoder.decode(bytes.subarray(field.start, field.end))
		}
	}
	const name = (localized.trim() || text.trim())
		.replace(/^spotify:concept:/, '')
		.replaceAll('_', ' ')
		.trim()
	if (genre && name) {
		return { name, weight: Number.isFinite(weight) ? weight : 0 }
	}
}

function nativeGenres(value: unknown) {
	if (!isRecord(value) || !(value.value instanceof Uint8Array)) return []
	const bytes = value.value
	const genres = new Map<string, { name: string; weight: number }>()
	// TrackDescriptor has repeated descriptors at field 1. Only type GENRE is displayed.
	for (let offset = 0; offset < bytes.length;) {
		const field = readField(bytes, offset)
		if (!field) return []
		offset = field.end
		if (field.number === 1 && field.wire === 2) {
			const genre = readGenre(bytes.subarray(field.start, field.end))
			if (!genre) continue
			const key = genre.name.toLowerCase()
			const existing = genres.get(key)
			if (!existing || genre.weight > existing.weight) genres.set(key, genre)
		}
	}
	return [...genres.values()]
		.toSorted((a, b) => b.weight - a.weight)
		.slice(0, MAX_GENRES)
		.map(({ name }) => name)
}

const request = (load: () => Promise<unknown> | undefined) =>
	Effect.runPromise(
		Effect.tryPromise(() => Promise.resolve(load())).pipe(
			Effect.timeout(5000),
			Effect.orElseSucceed(() => undefined)
		)
	)

async function fetchTrackMetadata(spicetify: MetadataClient, uri: string) {
	const response = await request(() =>
		spicetify.Platform?.PlaylistAPI?._metadataExtensionsAPI?.fetch?.([
			uri,
			AUDIO_ATTRIBUTES_V2,
			TRACK_DESCRIPTOR,
		])
	)
	const item = isRecord(response) ? response[uri] : undefined
	const extensions = isRecord(item) ? item : {}
	const audio = nativeAudio(extensions[AUDIO_ATTRIBUTES_V2])
	const genres = nativeGenres(extensions[TRACK_DESCRIPTOR])
	if (audio.bpm === undefined || (!audio.key && !audio.camelot)) {
		const fallback = analyzedAudio(
			await request(() => spicetify.getAudioData?.(uri))
		)
		audio.bpm ??= fallback.bpm
		if (!audio.key && !audio.camelot) {
			audio.key = fallback.key
			audio.camelot = fallback.camelot
		}
	}
	if (
		audio.bpm !== undefined ||
		audio.key ||
		audio.camelot ||
		genres.length > 0
	) {
		return { ...audio, genres }
	}
	return null
}

export function createTrackMetadata(spicetify: MetadataClient) {
	const { LocalStorage: storage } = spicetify
	const cache = new Map<string, CacheEntry>()
	const pending = new Set<string>()
	const saved = readJSON(storage, CACHE_KEY)
	if (isRecord(saved)) {
		const now = Date.now()
		for (const [uri, entry] of Object.entries(saved).slice(-CACHE_LIMIT)) {
			if (
				!isTrackUri(uri) ||
				!isRecord(entry) ||
				typeof entry.expiresAt !== 'number' ||
				!(entry.expiresAt > now && entry.expiresAt <= now + CACHE_TTL) ||
				!isRecord(entry.metadata)
			) {
				continue
			}
			const { bpm, key, camelot, genres } = entry.metadata
			cache.set(uri, {
				expiresAt: entry.expiresAt,
				metadata: {
					bpm: bpmValue(bpm),
					key: typeof key === 'string' ? key : undefined,
					camelot: camelotValue(camelot),
					genres: Array.isArray(genres)
						? genres
								.filter(
									(name): name is string =>
										typeof name === 'string' && Boolean(name.trim())
								)
								.slice(0, MAX_GENRES)
						: [],
				},
			})
		}
		if (cache.size !== Object.keys(saved).length) persist()
	}

	function persist() {
		saveJSON(
			storage,
			CACHE_KEY,
			Object.fromEntries(
				[...cache].filter(([, entry]) => entry.metadata !== null)
			)
		)
	}

	return function lookup(uri: string): TrackMetadata | null | undefined {
		if (!isTrackUri(uri)) return null
		const entry = cache.get(uri)
		if (entry && entry.expiresAt > Date.now()) return entry.metadata
		if (pending.has(uri)) return
		pending.add(uri)
		void fetchTrackMetadata(spicetify, uri)
			.then((metadata) => {
				const now = Date.now()
				const complete =
					metadata?.bpm !== undefined &&
					(metadata.key ?? metadata.camelot) !== undefined &&
					metadata.genres.length > 0
				for (const [key, value] of cache) {
					if (value.expiresAt <= now) cache.delete(key)
				}
				const ttl = metadata ? (complete ? CACHE_TTL : PARTIAL_TTL) : EMPTY_TTL
				cache.set(uri, { expiresAt: now + ttl, metadata })
				if (cache.size > CACHE_LIMIT) {
					const oldest = cache.keys().next()
					if (!oldest.done) cache.delete(oldest.value)
				}
				persist()
			})
			.finally(() => pending.delete(uri))
	}
}
