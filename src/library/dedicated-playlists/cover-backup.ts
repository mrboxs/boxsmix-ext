import type { DedicatedCache } from './dependencies.ts'
import { DEDICATED_KEYS } from './settings.ts'
import type { DedicatedStorage } from './settings.ts'
import { readOverrides } from './targets.ts'

const customCoverPrefix = 'custom_image_'
export const customCoverKey = (type: string) => `${customCoverPrefix}${type}`

export function createDedicatedCoverBackup(
	storage: DedicatedStorage,
	cache: Pick<
		DedicatedCache,
		'getAllCovers' | 'removeCoverKeys' | 'saveCoverEntries'
	>
) {
	return {
		async exportCovers() {
			const covers = await cache.getAllCovers()
			return Object.fromEntries(
				Object.entries(covers).filter(
					([key, image]) => key.startsWith(customCoverPrefix) && image
				)
			)
		},
		async restoreCovers(backup: Record<string, string> | undefined) {
			let covers = await cache.getAllCovers()
			if (backup && typeof backup === 'object') {
				const removed = Object.keys(covers).filter(
					(key) =>
						key.startsWith(customCoverPrefix) && !Object.hasOwn(backup, key)
				)
				if (removed.length > 0) await cache.removeCoverKeys(removed)
				const entries = Object.entries(backup)
					.filter(
						([key, image]) =>
							key.startsWith(customCoverPrefix) &&
							typeof image === 'string' &&
							image.length > 0
					)
					.map(([key, val]) => ({ key, val }))
				if (entries.length > 0) await cache.saveCoverEntries(entries)
				covers = await cache.getAllCovers()
			}
			const overrides = readOverrides(storage)
			let modified = false
			for (const [type, config] of Object.entries(overrides)) {
				if (config?.hasCustomImage && !covers[customCoverKey(type)]) {
					delete config.hasCustomImage
					if (!config.name) delete overrides[type]
					modified = true
				}
			}
			if (modified) {
				storage.setItem(DEDICATED_KEYS.overrides, JSON.stringify(overrides))
			}
		},
	}
}
