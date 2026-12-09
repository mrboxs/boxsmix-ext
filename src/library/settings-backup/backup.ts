import boxsmixPackage from '../../../package.json' with { type: 'json' }
import {
	BACKUP_CATEGORIES,
	getBackupCategoryKeys,
	isDefaultBackupValue,
} from './backup-schema.ts'
import type { BackupCategory } from './backup-schema.ts'
import type { SettingsStorage } from './storage.ts'

export type BackupOptions = {
	includePresets?: boolean
	includeCredentials?: boolean
	includeJobs?: boolean
	includeHistory?: boolean
	excludeDefaults?: boolean
}

type IncludedCategories = Record<BackupCategory, boolean>
type GeneratedCovers = Record<string, string>
type JobHistory = Record<string, Array<string>>

export type BoxsmixBackup = {
	version: 2
	appVersion: string
	timestamp: number
	includedCategories: IncludedCategories
	settings: Record<string, string>
	generatedCovers?: GeneratedCovers
	jobHistory?: JobHistory
}

type BackupDependencies = {
	storage: SettingsStorage
	sortOrder: Readonly<Record<string, boolean>>
	dedicatedPlaylists: {
		exportCovers(): Promise<GeneratedCovers>
		restoreCovers(backup: GeneratedCovers | undefined): Promise<void>
	}
	dynamicPlaylists: {
		exportHistory(): Promise<JobHistory>
		restoreHistory(entries: JobHistory): Promise<void>
	}
	onRestore: (importedKeyCount: number) => Promise<void>
}

type ImportedBackup = {
	settings?: unknown
	localStorage?: unknown
	includedCategories?: Partial<IncludedCategories>
	generatedCovers?: GeneratedCovers
	jobHistory?: unknown
}

function selectedCategories({
	includePresets = true,
	includeCredentials = true,
	includeJobs = true,
	includeHistory = false,
}: BackupOptions): IncludedCategories {
	return {
		core: true,
		presets: Boolean(includePresets),
		credentials: Boolean(includeCredentials),
		jobs: Boolean(includeJobs),
		history: Boolean(includeHistory),
	}
}

export function createSettingsBackup({
	storage,
	sortOrder,
	dedicatedPlaylists,
	dynamicPlaylists,
	onRestore,
}: BackupDependencies) {
	async function exportAllSettings(options: BackupOptions = {}) {
		const { excludeDefaults = true } = options
		const includedCategories = selectedCategories(options)
		const backup: BoxsmixBackup = {
			version: 2,
			appVersion: boxsmixPackage.version,
			timestamp: Date.now(),
			includedCategories,
			settings: {},
		}

		for (const category of BACKUP_CATEGORIES) {
			if (!includedCategories[category]) continue
			for (const key of getBackupCategoryKeys(category, sortOrder)) {
				const value = storage.getItem(key)
				if (
					value !== null &&
					value !== 'undefined' &&
					(!excludeDefaults || !isDefaultBackupValue(key, value))
				) {
					backup.settings[key] = value
				}
			}
		}

		if (includedCategories.presets) {
			const covers = await dedicatedPlaylists.exportCovers()
			if (Object.keys(covers).length > 0) backup.generatedCovers = covers
		}
		if (includedCategories.history) {
			const history = await dynamicPlaylists.exportHistory()
			if (Object.keys(history).length > 0) backup.jobHistory = history
		}
		return backup
	}

	async function importAllSettings(
		input: unknown,
		options: BackupOptions = {}
	) {
		if (!input || typeof input !== 'object') {
			throw new Error('Invalid backup file format.')
		}
		const backup = input as ImportedBackup
		const fileCategories = backup.includedCategories
		const data =
			[backup.settings, backup.localStorage].find(Boolean) ??
			(fileCategories ? null : input)
		if (!data || typeof data !== 'object') {
			throw new Error('No valid settings found in backup file.')
		}
		const settings = data as Record<string, unknown>

		const selected = selectedCategories(options)
		const shouldImport = (category: BackupCategory) =>
			selected[category] && fileCategories?.[category] !== false
		let importedKeyCount = 0

		for (const category of BACKUP_CATEGORIES) {
			if (!shouldImport(category)) continue
			// Unlisted core values reset to defaults. Older backups only patch other categories.
			const resetMissing =
				category === 'core' || fileCategories?.[category] === true
			for (const key of getBackupCategoryKeys(category, sortOrder)) {
				const value = Object.hasOwn(settings, key) ? settings[key] : undefined
				if (value != null) {
					// Keep localStorage's string coercion for legacy values.
					// oxlint-disable-next-line typescript/no-base-to-string
					storage.setItem(key, String(value))
					importedKeyCount++
				} else if (resetMissing) {
					storage.removeItem(key)
				}
			}
		}

		if (shouldImport('presets')) {
			await dedicatedPlaylists.restoreCovers(backup.generatedCovers)
		}
		if (
			shouldImport('history') &&
			backup.jobHistory &&
			typeof backup.jobHistory === 'object'
		) {
			await dynamicPlaylists.restoreHistory(backup.jobHistory as JobHistory)
		}
		await onRestore(importedKeyCount)
	}

	return { exportAllSettings, importAllSettings }
}

export type SettingsBackup = ReturnType<typeof createSettingsBackup>

declare global {
	interface Window {
		BoxsmixSyncUtils?: SettingsBackup
	}
}
