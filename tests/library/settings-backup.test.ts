import { afterEach, expect, test, vi } from 'vite-plus/test'
import boxsmixPackage from '../../package.json' with { type: 'json' }
import legacyBackup from '../fixtures/legacy-library-backup.json' with { type: 'json' }
import { createDiscographyTargets } from '../../src/library/artist-discography/targets.ts'
import { createDedicatedCoverBackup } from '../../src/library/dedicated-playlists/cover-backup.ts'
import { createDedicatedSettings } from '../../src/library/dedicated-playlists/settings.ts'
import {
	createExtraColumnsSettings,
	EXTRA_COLUMNS_CONFIG_KEY,
} from '../../src/library/extra-columns/settings.ts'
import {
	loadNowPlayingSettings,
	NOW_PLAYING_CONFIG_KEY,
	saveNowPlayingSettings,
} from '../../src/library/now-playing-data/settings.ts'
import { createSettingsBackup } from '../../src/library/settings-backup/backup.ts'
import { getValidRuntimeSettingsKeysSet } from '../../src/library/settings-backup/backup-schema.ts'
import { createLibraryPreferences } from '../../src/library/settings-backup/preferences.ts'
import { createSettingsStorage } from '../../src/library/settings-backup/storage.ts'

function memoryStorage(initial: Record<string, string> = {}) {
	const values = new Map(Object.entries(initial))
	return {
		values,
		get length() {
			return values.size
		},
		key: (index: number) => [...values.keys()][index] ?? null,
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string | boolean | number) =>
			void values.set(key, String(value)),
		removeItem: (key: string) => void values.delete(key),
	}
}

function backupHarness(initial?: Record<string, string>) {
	const storage = memoryStorage(initial)
	const preferences = createLibraryPreferences()
	const covers: Record<string, string> = {
		custom_image_top: 'previous cover',
		custom_image_followed: 'unlisted cover',
		automatic_image: 'automatic cover',
	}
	const coverBackup = createDedicatedCoverBackup(storage, {
		getAllCovers: () => Promise.resolve({ ...covers }),
		removeCoverKeys: (keys) => {
			for (const key of keys) delete covers[key]
			return Promise.resolve()
		},
		saveCoverEntries: (entries) => {
			for (const { key, val } of entries) covers[key] = val
			return Promise.resolve()
		},
	})
	const dedicatedPlaylists = {
		exportCovers: vi.fn(() => coverBackup.exportCovers()),
		restoreCovers: vi.fn((backup: Record<string, string> | undefined) =>
			coverBackup.restoreCovers(backup)
		),
	}
	const dynamicPlaylists = {
		exportHistory: vi.fn(() =>
			Promise.resolve({ recent: ['spotify:track:other'] })
		),
		restoreHistory: vi.fn(() => Promise.resolve()),
	}
	const onRestore = vi.fn(() => Promise.resolve())
	const backup = createSettingsBackup({
		storage,
		sortOrder: preferences.sortOrder,
		dedicatedPlaylists,
		dynamicPlaylists,
		onRestore,
	})
	return {
		backup,
		storage,
		preferences,
		covers,
		dedicatedPlaylists,
		dynamicPlaylists,
		onRestore,
	}
}

afterEach(() => vi.restoreAllMocks())

test.each([
	{ label: 'localStorage envelope', input: legacyBackup },
	{
		label: 'settings envelope',
		input: { settings: legacyBackup.localStorage },
	},
	{ label: 'flat map', input: legacyBackup.localStorage },
])(
	'restores a legacy $label with the original key and value formats',
	async ({ input }) => {
		const { storage, backup, preferences, onRestore, dynamicPlaylists } =
			backupHarness({
				'boxsmix-color-sort-mode': 'hue_gradient',
				'boxsmix-create-playlist-private': 'false',
				'boxsmix-keyword-groups': '{"kept":[]}',
				'boxsmix-history-migrated-v1': 'true',
				'boxsmix-global-playlist-counts': '{"top":4}',
				'boxsmix-chat-identity:https://boxsmix.example': 'local-identity',
				'spotify-native-setting': 'local-data',
			})
		await backup.importAllSettings(input)
		preferences.load(storage)
		const dedicated = createDedicatedSettings(storage)
		dedicated.load()
		expect(preferences.values).toMatchObject({
			addToQueueEnabled: true,
			openPlaylistAfterSortEnabled: true,
			colorSortMode: 'perceptual',
			createPlaylistPrivate: true,
		})
		expect(preferences.sortOrder.playCount).toBe(true)
		expect(dedicated.preferences.newReleasesDaysLimit).toBe('release-3')
		expect(Object.fromEntries(storage.values)).toMatchObject({
			'boxsmix-page-size': '75',
			'boxsmix-filter-presets':
				legacyBackup.localStorage['boxsmix-filter-presets'],
			'boxsmix-keyword-groups': '{"kept":[]}',
			'boxsmix-history-migrated-v1': 'true',
			'boxsmix-global-playlist-counts': '{"top":4}',
			'boxsmix-chat-identity:https://boxsmix.example': 'local-identity',
			'spotify-native-setting': 'local-data',
		})
		expect(storage.getItem('boxsmix-open-playlist-after-sort')).toBeNull()
		expect(dynamicPlaylists.restoreHistory).not.toHaveBeenCalled()
		expect(storage.getItem('sp-chat-custom-name')).toBeNull()
		expect(onRestore).toHaveBeenCalledExactlyOnceWith(7)
	}
)

test('restored discography targets still resolve against the active Spotify owner', async () => {
	const { storage, backup } = backupHarness()
	await backup.importAllSettings(legacyBackup)
	let username = 'alice'
	const targets = createDiscographyTargets(storage, {
		getUser: () => Promise.resolve({ username }),
		getRootlistItems: () =>
			Promise.resolve([
				{ uri: 'spotify:playlist:alice', type: 'playlist' },
				{ uri: 'spotify:playlist:bob', type: 'playlist' },
			]),
		getFastMetadata: (uri) =>
			Promise.resolve({
				name: 'Sample discography',
				owner: { username: uri.endsWith(':alice') ? 'alice' : 'bob' },
			}),
	})
	for (const owner of ['alice', 'bob']) {
		username = owner
		const { mapped } = await targets.findRelatedPlaylists(
			'spotify:artist:sample',
			'Sample'
		)
		expect(mapped.map(({ uri }) => uri)).toEqual([`spotify:playlist:${owner}`])
	}
})

test('v2 category choices gate resets, covers and rolling history', async () => {
	const {
		backup,
		storage,
		covers,
		dedicatedPlaylists,
		dynamicPlaylists,
		onRestore,
	} = backupHarness({
		'boxsmix-add-to-queue': 'true',
		'boxsmix-keyword-groups': '{"old":[]}',
		'boxsmix-dynamic-playlist-jobs': '[{"id":"existing"}]',
		'boxsmix-random-genre-history': '["previous"]',
		'sp-chat-custom-name': 'Local name',
	})
	const input = {
		version: 2,
		includedCategories: {
			core: false,
			presets: true,
			jobs: true,
			history: true,
		},
		settings: {
			'boxsmix-add-to-queue': 'false',
			'sp-chat-custom-name': 'Foreign name',
			'boxsmix-filter-presets': '{"imported":{}}',
		},
		generatedCovers: legacyBackup.generatedCovers,
		jobHistory: legacyBackup.jobHistory,
	}
	await backup.importAllSettings(input, {
		includeJobs: false,
		includeHistory: true,
	})
	expect(storage.getItem('boxsmix-keyword-groups')).toBeNull()
	expect(storage.getItem('boxsmix-filter-presets')).toBe('{"imported":{}}')
	expect(storage.getItem('boxsmix-random-genre-history')).toBeNull()
	expect(storage.getItem('boxsmix-add-to-queue')).toBe('true')
	expect(storage.getItem('boxsmix-dynamic-playlist-jobs')).toBe(
		'[{"id":"existing"}]'
	)
	expect(storage.getItem('sp-chat-custom-name')).toBe('Local name')
	expect(covers).toEqual({
		custom_image_top: legacyBackup.generatedCovers.custom_image_top,
		automatic_image: 'automatic cover',
	})
	expect(dynamicPlaylists.restoreHistory).toHaveBeenCalledExactlyOnceWith(
		legacyBackup.jobHistory
	)
	expect(onRestore).toHaveBeenCalledExactlyOnceWith(1)

	await backup.importAllSettings(
		{
			...input,
			includedCategories: { ...input.includedCategories, presets: false },
		},
		{ includeJobs: false, includeHistory: false }
	)
	expect(dedicatedPlaylists.restoreCovers).toHaveBeenCalledTimes(1)
	expect(dynamicPlaylists.restoreHistory).toHaveBeenCalledTimes(1)
	expect(storage.getItem('boxsmix-filter-presets')).toBe('{"imported":{}}')
})

test('exports v2 with the legacy defaults and option boundaries', async () => {
	const timestamp = 1_800_000_000_000
	vi.spyOn(Date, 'now').mockReturnValue(timestamp)
	const { backup, storage, dedicatedPlaylists, dynamicPlaylists } =
		backupHarness({
			'boxsmix-add-to-queue': 'true',
			'boxsmix-create-playlist-private': 'true',
			'boxsmix-playCount-reverse': 'false',
			'boxsmix-popularity-reverse': 'true',
			'boxsmix-color-sort-mode': 'undefined',
			'boxsmix-history-migrated-v1': 'true',
		})
	createExtraColumnsSettings(storage).load()
	saveNowPlayingSettings(storage, loadNowPlayingSettings(storage))
	const exported = await backup.exportAllSettings()
	expect(exported).toEqual({
		version: 2,
		appVersion: boxsmixPackage.version,
		timestamp,
		includedCategories: {
			core: true,
			presets: true,
			jobs: true,
			history: false,
		},
		settings: {
			'boxsmix-add-to-queue': 'true',
			'boxsmix-popularity-reverse': 'true',
		},
		generatedCovers: {
			custom_image_top: 'previous cover',
			custom_image_followed: 'unlisted cover',
		},
	})
	const full = await backup.exportAllSettings({
		includePresets: false,
		includeJobs: false,
		includeHistory: true,
		excludeDefaults: false,
	})
	expect(full.settings).toMatchObject({
		'boxsmix-create-playlist-private': 'true',
		'boxsmix-playCount-reverse': 'false',
		[EXTRA_COLUMNS_CONFIG_KEY]: storage.getItem(EXTRA_COLUMNS_CONFIG_KEY),
		[NOW_PLAYING_CONFIG_KEY]: storage.getItem(NOW_PLAYING_CONFIG_KEY),
	})
	expect(full.settings).not.toHaveProperty('boxsmix-color-sort-mode')
	expect(full.generatedCovers).toBeUndefined()
	expect(full.jobHistory).toEqual({ recent: ['spotify:track:other'] })
	expect(dedicatedPlaylists.exportCovers).toHaveBeenCalledTimes(1)
	expect(dynamicPlaylists.exportHistory).toHaveBeenCalledTimes(1)
})

test('rejects invalid files and propagates restore failures before refreshing', async () => {
	const { backup, storage, dedicatedPlaylists, onRestore } = backupHarness({
		'boxsmix-add-to-queue': 'true',
	})
	await expect(backup.importAllSettings(null)).rejects.toThrow(
		'Invalid backup file format.'
	)
	await expect(
		backup.importAllSettings({ includedCategories: { core: true } })
	).rejects.toThrow('No valid settings found in backup file.')
	expect(storage.getItem('boxsmix-add-to-queue')).toBe('true')
	expect(dedicatedPlaylists.restoreCovers).not.toHaveBeenCalled()
	dedicatedPlaylists.restoreCovers.mockRejectedValueOnce(
		new Error('Could not restore cover')
	)
	await expect(backup.importAllSettings(legacyBackup)).rejects.toThrow(
		'Could not restore cover'
	)
	expect(onRestore).not.toHaveBeenCalled()
	await backup.importAllSettings(legacyBackup)
	expect(onRestore).toHaveBeenCalledTimes(1)
})

test('hydrates allowed keys, retains failed saves for the session and does not revive removed values', async () => {
	const disk = memoryStorage({
		'boxsmix-popularity-reverse': 'true',
		'boxsmix-obsolete': 'discard',
		'boxsmix-chat-admin-token:https://boxsmix.example': 'discard',
		'boxsmix-chat-panel-visible': 'true',
		'sp-chat-custom-name': 'discard',
	})
	const browser = memoryStorage({
		'sp-chat-custom-name': 'Old display name',
		'boxsmix-playCount-reverse': 'true',
		'boxsmix-history-migrated-v1': 'true',
		'boxsmix-chat-identity:https://boxsmix.example': 'local-identity',
	})
	const hostStorage = { get: vi.fn(() => 'stale host value'), remove: vi.fn() }
	const diskError = new Error('Save transaction aborted')
	const save = vi.fn((_store: 'settings', key: string, value: string) => {
		disk.setItem(key, value)
		return Promise.resolve()
	})
	const storage = createSettingsStorage({
		storage: browser,
		spicetifyStorage: hostStorage,
		cache: {
			db: null,
			getAll: () => Promise.resolve(Object.fromEntries(disk.values)),
			set: save,
			setCommitted: save,
			setMany: (_store, items) => {
				for (const { key, val } of items) disk.setItem(key, val)
				return Promise.resolve()
			},
			del: (_store, key) => {
				disk.removeItem(key)
				return Promise.resolve()
			},
			delMany: (_store, keys) => {
				for (const key of keys) disk.removeItem(key)
				return Promise.resolve()
			},
		},
	})
	const preferences = createLibraryPreferences()
	await storage.hydrate(getValidRuntimeSettingsKeysSet(preferences.sortOrder))
	preferences.load(storage)
	expect(preferences.sortOrder).toMatchObject({
		playCount: true,
		popularity: true,
	})
	expect(storage.getItem('boxsmix-history-migrated-v1')).toBe('true')
	expect(browser.getItem('boxsmix-playCount-reverse')).toBeNull()
	expect(browser.getItem('sp-chat-custom-name')).toBeNull()
	expect(
		browser.getItem('boxsmix-chat-identity:https://boxsmix.example')
	).toBeNull()
	expect(disk.getItem('boxsmix-obsolete')).toBeNull()
	expect(
		disk.getItem('boxsmix-chat-admin-token:https://boxsmix.example')
	).toBeNull()
	expect(disk.getItem('boxsmix-chat-panel-visible')).toBeNull()
	expect(disk.getItem('sp-chat-custom-name')).toBeNull()
	const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
	save.mockRejectedValueOnce(diskError)
	storage.setItem('boxsmix-add-to-queue', true)
	await Promise.resolve()
	expect(errors).toHaveBeenCalledExactlyOnceWith('IDB Save Error:', diskError)
	expect(storage.getItem('boxsmix-add-to-queue')).toBe('true')
	expect(browser.getItem('boxsmix-add-to-queue')).toBe('true')
	expect(disk.getItem('boxsmix-add-to-queue')).toBeNull()
	storage.removeItem('boxsmix-add-to-queue')
	expect(storage.getItem('boxsmix-add-to-queue')).toBeNull()
	expect(hostStorage.get).not.toHaveBeenCalled()
	expect(hostStorage.remove).toHaveBeenCalledWith('boxsmix-add-to-queue')
})
