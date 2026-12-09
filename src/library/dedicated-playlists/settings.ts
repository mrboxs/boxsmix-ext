import { firstNonempty } from '../track-format.ts'

export const DEDICATED_KEYS = {
	behavior: 'boxsmix-dedicated-playlist-behavior',
	links: 'boxsmix-dedicated-playlist-map',
	metadata: 'boxsmix-dedicated-playlist-meta',
	jobs: 'boxsmix-dedicated-playlist-jobs',
	overrides: 'boxsmix-dedicated-overrides',
	lastActive: 'boxsmix-last-active-dedicated',
	counts: 'boxsmix-global-playlist-counts',
	genreHistory: 'boxsmix-random-genre-history',
	topTracksLimit: 'boxsmix-top-tracks-limit',
	newReleasesLimit: 'boxsmix-new-releases-limit',
	followedReleasesLimit: 'boxsmix-followed-releases-limit',
	followedReleasesConfig: 'boxsmix-followed-releases-config',
	discoverySize: 'boxsmix-discovery-playlist-size',
	strictAlbumExclusion: 'boxsmix-discovery-strict-album-exclusion',
	setCovers: 'boxsmix-set-dedicated-playlist-covers',
} as const

const preferenceKeys = [
	DEDICATED_KEYS.topTracksLimit,
	DEDICATED_KEYS.newReleasesLimit,
	DEDICATED_KEYS.followedReleasesLimit,
	DEDICATED_KEYS.followedReleasesConfig,
	DEDICATED_KEYS.discoverySize,
	DEDICATED_KEYS.strictAlbumExclusion,
	DEDICATED_KEYS.setCovers,
]

export const DEDICATED_BACKUP_KEYS = {
	core: [...preferenceKeys, DEDICATED_KEYS.lastActive],
	presets: [DEDICATED_KEYS.overrides],
	jobs: [
		DEDICATED_KEYS.jobs,
		DEDICATED_KEYS.behavior,
		DEDICATED_KEYS.links,
		DEDICATED_KEYS.metadata,
	],
	history: [DEDICATED_KEYS.genreHistory],
}

export const DEDICATED_SYNC_KEYS = [
	...preferenceKeys,
	DEDICATED_KEYS.overrides,
	DEDICATED_KEYS.jobs,
	DEDICATED_KEYS.behavior,
	DEDICATED_KEYS.links,
]

export type ArtistFilterMode = 'include' | 'exclude'
export type ReleaseVersion = 'live' | 'remix' | 'acoustic' | 'instrumental'
export type ReleaseVersionValue = 'all' | 'require' | 'exclude'
type ReleaseDateMode = 'standard' | 'trueFilterSort' | 'trueSortOnly'

export type FollowedReleasesConfig = {
	keywords: Array<string>
	filterMode: 'keep' | 'exclude'
	matchWholeWord: boolean
	filterTitle: boolean
	filterAlbum: boolean
	versions: Record<ReleaseVersion, ReleaseVersionValue>
	artistFilterMode: ArtistFilterMode
	selectedArtists: Array<string>
	releaseDateMode: ReleaseDateMode
}

const defaultReleaseConfig: FollowedReleasesConfig = {
	keywords: [],
	filterMode: 'exclude',
	matchWholeWord: false,
	filterTitle: true,
	filterAlbum: true,
	versions: { live: 'all', remix: 'all', acoustic: 'all', instrumental: 'all' },
	artistFilterMode: 'exclude',
	selectedArtists: [],
	releaseDateMode: 'standard',
}

const defaultPreferences = {
	topTracksLimit: 100,
	newReleasesDaysLimit: 'release-2' as string | number,
	followedReleasesAlbumLimit: 'all',
	discoveryPlaylistSize: 50,
	discoveryStrictAlbumExclusion: false,
	setDedicatedPlaylistCovers: true,
}

export const DEFAULT_DEDICATED_STORAGE_VALUES: Readonly<
	Record<string, string>
> = {
	[DEDICATED_KEYS.behavior]: '{}',
	[DEDICATED_KEYS.links]: '{}',
	[DEDICATED_KEYS.metadata]: '{}',
	[DEDICATED_KEYS.overrides]: '{}',
	[DEDICATED_KEYS.jobs]: '[]',
	[DEDICATED_KEYS.genreHistory]: '[]',
	[DEDICATED_KEYS.topTracksLimit]: String(defaultPreferences.topTracksLimit),
	[DEDICATED_KEYS.newReleasesLimit]: String(
		defaultPreferences.newReleasesDaysLimit
	),
	[DEDICATED_KEYS.followedReleasesLimit]:
		defaultPreferences.followedReleasesAlbumLimit,
	[DEDICATED_KEYS.followedReleasesConfig]: JSON.stringify(defaultReleaseConfig),
	[DEDICATED_KEYS.discoverySize]: String(
		defaultPreferences.discoveryPlaylistSize
	),
	[DEDICATED_KEYS.strictAlbumExclusion]: String(
		defaultPreferences.discoveryStrictAlbumExclusion
	),
	[DEDICATED_KEYS.setCovers]: String(
		defaultPreferences.setDedicatedPlaylistCovers
	),
}

export type DedicatedStorage = Pick<Storage, 'getItem' | 'setItem'>
export type DedicatedBehavior = 'createOnce' | 'replace' | 'autoUpdate'
export type CardOverride = { name?: string; hasCustomImage?: boolean }

export function readSaved<T extends object>(
	storage: DedicatedStorage,
	key: string,
	fallback: T
): T {
	const raw = storage.getItem(key)
	if (!raw) return fallback
	try {
		const value: unknown = JSON.parse(raw)
		if (
			Array.isArray(fallback)
				? Array.isArray(value)
				: value !== null && typeof value === 'object' && !Array.isArray(value)
		) {
			return value as T
		}
	} catch {
		return fallback
	}
	return fallback
}

export function createDedicatedSettings(storage: DedicatedStorage) {
	const preferences = {
		...defaultPreferences,
		followedReleasesConfig: structuredClone(defaultReleaseConfig),
	}

	function load() {
		preferences.topTracksLimit =
			parseInt(storage.getItem(DEDICATED_KEYS.topTracksLimit) ?? '', 10) ||
			defaultPreferences.topTracksLimit
		const releaseLimit = storage.getItem(DEDICATED_KEYS.newReleasesLimit) ?? ''
		const days = parseInt(releaseLimit, 10)
		if (releaseLimit.startsWith('release-')) {
			preferences.newReleasesDaysLimit = releaseLimit
		} else if (days === 21) preferences.newReleasesDaysLimit = 'release-3'
		else if (days === 14 || Number.isNaN(days)) {
			preferences.newReleasesDaysLimit = defaultPreferences.newReleasesDaysLimit
		} else preferences.newReleasesDaysLimit = days
		preferences.followedReleasesAlbumLimit =
			firstNonempty(storage.getItem(DEDICATED_KEYS.followedReleasesLimit)) ??
			defaultPreferences.followedReleasesAlbumLimit
		preferences.discoveryPlaylistSize =
			parseInt(storage.getItem(DEDICATED_KEYS.discoverySize) ?? '', 10) ||
			defaultPreferences.discoveryPlaylistSize
		if (preferences.discoveryPlaylistSize === 25) {
			preferences.discoveryPlaylistSize = 30
			storage.setItem(DEDICATED_KEYS.discoverySize, '30')
		}
		preferences.discoveryStrictAlbumExclusion =
			storage.getItem(DEDICATED_KEYS.strictAlbumExclusion) === 'true'
		preferences.setDedicatedPlaylistCovers =
			(storage.getItem(DEDICATED_KEYS.setCovers) ?? 'true') === 'true'
		const config = readSaved<Partial<FollowedReleasesConfig>>(
			storage,
			DEDICATED_KEYS.followedReleasesConfig,
			{}
		)
		const dateMode = config.releaseDateMode
		preferences.followedReleasesConfig = {
			...defaultReleaseConfig,
			...config,
			artistFilterMode:
				config.artistFilterMode === 'include' ? 'include' : 'exclude',
			keywords: Array.isArray(config.keywords) ? config.keywords : [],
			versions: { ...defaultReleaseConfig.versions, ...config.versions },
			selectedArtists: Array.isArray(config.selectedArtists)
				? config.selectedArtists
				: [],
			releaseDateMode:
				dateMode === 'trueFilterSort' || dateMode === 'trueSortOnly'
					? dateMode
					: 'standard',
		}
	}

	function save() {
		storage.setItem(
			DEDICATED_KEYS.topTracksLimit,
			String(preferences.topTracksLimit)
		)
		storage.setItem(
			DEDICATED_KEYS.newReleasesLimit,
			String(preferences.newReleasesDaysLimit)
		)
		storage.setItem(
			DEDICATED_KEYS.followedReleasesLimit,
			preferences.followedReleasesAlbumLimit
		)
		storage.setItem(
			DEDICATED_KEYS.followedReleasesConfig,
			JSON.stringify(preferences.followedReleasesConfig)
		)
		storage.setItem(
			DEDICATED_KEYS.discoverySize,
			String(preferences.discoveryPlaylistSize)
		)
		storage.setItem(
			DEDICATED_KEYS.strictAlbumExclusion,
			String(preferences.discoveryStrictAlbumExclusion)
		)
		storage.setItem(
			DEDICATED_KEYS.setCovers,
			String(preferences.setDedicatedPlaylistCovers)
		)
	}

	return { preferences, load, save }
}

export type DedicatedPreferences = ReturnType<
	typeof createDedicatedSettings
>['preferences']
export type DedicatedSettings = ReturnType<typeof createDedicatedSettings>
