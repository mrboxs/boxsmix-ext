import { isRecord } from '../../spotify/storage.ts'
import type { GenreSource } from '../models.ts'

export type GenreBlacklistRule = {
	id?: string
	name: string
	mode?: 'exact' | 'contains'
	expandSubgenres?: boolean
	enabled?: boolean
	excludedGenres?: Array<string>
}

export type GenreBlacklistConfig = {
	sources: Record<GenreSource, boolean>
	minSpotifyConfidence: number
}

export type GenreBlacklistSettings = {
	rules: Array<GenreBlacklistRule>
	enabled: boolean
	notify: boolean
	protectLiked: boolean
	config: GenreBlacklistConfig
}

export type GenreBlacklistStorage = Pick<Storage, 'getItem' | 'setItem'>

const keys = {
	rules: 'boxsmix-genre-blacklist',
	enabled: 'boxsmix-genre-blacklist-enabled',
	notify: 'boxsmix-genre-blacklist-notify',
	protectLiked: 'boxsmix-genre-blacklist-protect-liked',
	config: 'boxsmix-genre-blacklist-config',
}

export const GENRE_BLACKLIST_SETTINGS_KEYS = Object.values(keys)

export function defaultGenreBlacklistSettings(): GenreBlacklistSettings {
	return {
		rules: [],
		enabled: true,
		notify: true,
		protectLiked: true,
		config: {
			sources: {
				spotify_track: true,
				spotify_artist: true,
				everynoise_artist: true,
				deezer: false,
			},
			minSpotifyConfidence: 25,
		},
	}
}

function serializeSettings(settings: GenreBlacklistSettings) {
	return {
		[keys.enabled]: String(settings.enabled),
		[keys.notify]: String(settings.notify),
		[keys.protectLiked]: String(settings.protectLiked),
		[keys.rules]: JSON.stringify(settings.rules),
		[keys.config]: JSON.stringify(settings.config),
	}
}

export const DEFAULT_GENRE_BLACKLIST_STORAGE_VALUES = serializeSettings(
	defaultGenreBlacklistSettings()
)

function readJson(value: string | null): unknown {
	if (!value) return undefined
	try {
		return JSON.parse(value)
	} catch {
		return undefined
	}
}

function isRule(value: unknown): value is GenreBlacklistRule {
	return (
		isRecord(value) &&
		typeof value.name === 'string' &&
		(value.id === undefined || typeof value.id === 'string') &&
		(value.mode === undefined ||
			value.mode === 'exact' ||
			value.mode === 'contains') &&
		(value.expandSubgenres === undefined ||
			typeof value.expandSubgenres === 'boolean') &&
		(value.enabled === undefined || typeof value.enabled === 'boolean') &&
		(value.excludedGenres === undefined ||
			(Array.isArray(value.excludedGenres) &&
				value.excludedGenres.every(
					(genre: unknown) => typeof genre === 'string'
				)))
	)
}

export function loadGenreBlacklistSettings(storage: GenreBlacklistStorage) {
	const settings = defaultGenreBlacklistSettings()
	for (const key of ['enabled', 'notify', 'protectLiked'] as const) {
		const value = storage.getItem(keys[key])
		settings[key] = value === null || value === 'true'
	}
	const rules = readJson(storage.getItem(keys.rules))
	if (Array.isArray(rules)) settings.rules = rules.filter(isRule)

	const config = readJson(storage.getItem(keys.config))
	if (isRecord(config)) {
		const defaults = settings.config
		const savedSources = isRecord(config.sources) ? config.sources : {}
		const sources = { ...defaults.sources, ...savedSources }
		for (const source of Object.keys(defaults.sources) as Array<GenreSource>) {
			const value = savedSources[source]
			sources[source] =
				typeof value === 'boolean' ? value : defaults.sources[source]
		}
		settings.config = {
			...defaults,
			...config,
			sources,
			minSpotifyConfidence:
				typeof config.minSpotifyConfidence === 'number'
					? config.minSpotifyConfidence
					: defaults.minSpotifyConfidence,
		}
	}
	return settings
}

export function saveGenreBlacklistSettings(
	storage: GenreBlacklistStorage,
	settings: GenreBlacklistSettings
) {
	for (const [key, value] of Object.entries(serializeSettings(settings))) {
		storage.setItem(key, value)
	}
}
