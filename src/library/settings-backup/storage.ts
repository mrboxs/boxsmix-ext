import type { LocalStorageAPI } from '../../spotify/spicetify.ts'
import { hydrateLibrarySettings, isLibrarySettingsKey } from '../settings.ts'

export type SettingsStorage = {
	getItem(key: string): string | null
	setItem(key: string, value: string | boolean | number): void
	removeItem(key: string): void
}

type SettingsCache = {
	readonly db: IDBDatabase | null
	getAll(store: 'settings'): Promise<Record<string, string>>
	set(store: 'settings', key: string, value: string): Promise<void>
	setCommitted(store: 'settings', key: string, value: string): Promise<void>
	setMany(
		store: 'settings',
		entries: ReadonlyArray<{ key: string; val: string }>
	): Promise<void>
	del(store: 'settings', key: string): Promise<void>
	delMany(store: 'settings', keys: ReadonlyArray<string>): Promise<void>
}

export function createSettingsStorage({
	cache,
	storage,
	spicetifyStorage,
}: {
	cache: SettingsCache
	storage: Pick<
		Storage,
		'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'
	>
	spicetifyStorage?: Pick<LocalStorageAPI, 'get' | 'remove'>
}) {
	const memory = Object.create(null) as Partial<Record<string, string>>
	let hydrated = false

	return {
		async hydrate(validKeys: ReadonlySet<string>) {
			await hydrateLibrarySettings({
				cache,
				memory,
				storage,
				validKeys,
				spicetifyStorage,
			})
			hydrated = true
		},
		getItem(key: string) {
			if (memory[key] !== undefined) return memory[key]
			if (hydrated && isLibrarySettingsKey(key)) return null
			let value: string | null | undefined
			try {
				value = spicetifyStorage?.get(key)
			} catch {
				/* Use the browser storage fallback. */
			}
			return value ?? storage.getItem(key)
		},
		setItem(key: string, value: string | boolean | number) {
			const stored = String(value)
			memory[key] = stored
			if (!cache.db) {
				try {
					storage.setItem(key, stored)
				} catch {
					/* Keep the change for this session. */
				}
			}
			void cache
				.set('settings', key, stored)
				.catch((error) => console.error('IDB Save Error:', error))
		},
		setItemCommitted(key: string, value: string) {
			memory[key] = value
			return cache.setCommitted('settings', key, value)
		},
		removeItem(key: string) {
			delete memory[key]
			try {
				storage.removeItem(key)
			} catch {
				/* The IndexedDB entry still needs removing. */
			}
			try {
				spicetifyStorage?.remove(key)
			} catch {
				/* The IndexedDB entry still needs removing. */
			}
			void cache
				.del('settings', key)
				.catch((error) => console.error('IDB Delete Error:', error))
		},
	}
}
