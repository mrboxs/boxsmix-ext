import type { LocalStorageAPI } from '../spotify/spicetify.ts'
import { CHAT_IDENTITY_PREFIX } from './chat-identity.ts'

type SettingsCache = {
	getAll(store: 'settings'): Promise<Record<string, string>>
	setMany(
		store: 'settings',
		entries: ReadonlyArray<{ key: string; val: string }>
	): Promise<void>
	delMany(store: 'settings', keys: ReadonlyArray<string>): Promise<void>
}

export function isLibrarySettingsKey(key: unknown) {
	return (
		typeof key === 'string' &&
		((key.startsWith('boxsmix-') && !key.startsWith(CHAT_IDENTITY_PREFIX)) ||
			key.startsWith('sp-chat-'))
	)
}

export async function hydrateLibrarySettings({
	cache,
	memory,
	storage,
	validKeys,
	spicetifyStorage,
}: {
	cache: SettingsCache
	memory: Partial<Record<string, string>>
	storage: Pick<Storage, 'key' | 'length' | 'getItem' | 'removeItem'>
	validKeys: ReadonlySet<string>
	spicetifyStorage?: Pick<LocalStorageAPI, 'get'>
}) {
	const saved = await cache.getAll('settings')
	const obsolete = []
	for (const [key, value] of Object.entries(saved)) {
		if (validKeys.has(key)) memory[key] = value
		else obsolete.push(key)
	}

	const migration = []
	const legacyValues = new Map<string, string | null>()
	for (let index = 0; index < storage.length; index++) {
		const key = storage.key(index)
		if (key === null || !isLibrarySettingsKey(key)) continue
		const legacyValue = storage.getItem(key)
		legacyValues.set(key, legacyValue)
		if (!validKeys.has(key) || memory[key] !== undefined) continue
		let value = legacyValue
		if (value === null) {
			try {
				value = spicetifyStorage?.get(key) ?? null
			} catch {
				continue
			}
		}
		if (value !== null) {
			memory[key] = value
			migration.push({ key, val: value })
		}
	}

	await cache.setMany('settings', migration)
	await cache.delMany('settings', obsolete)
	for (const [key, value] of legacyValues) {
		try {
			if (storage.getItem(key) === value) storage.removeItem(key)
		} catch {
			continue
		}
	}
}
