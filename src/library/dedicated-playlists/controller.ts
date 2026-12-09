import { isDedicatedType } from './cards.ts'
import type { DedicatedType } from './cards.ts'
import { createDedicatedCoverBackup } from './cover-backup.ts'
import type {
	DedicatedPlaylistDependencies,
	DedicatedRunResult,
	DiscoveryGenerator,
	GeneratorOptions,
	GeneratorResult,
} from './dependencies.ts'
import { generateFollowedReleasesChronological } from './followed-releases.ts'
import { createDedicatedJobRunner, createDedicatedJobStore } from './jobs.ts'
import { generateRandomGenrePlaylist } from './random-genre.ts'
import { createDedicatedSettings } from './settings.ts'
import { createDedicatedTargets } from './targets.ts'
import { generateTopTracks, isTopTracksType } from './top-tracks.ts'
import { showCreatePlaylistModal } from './window.ts'

export function createDedicatedPlaylists(
	deps: DedicatedPlaylistDependencies,
	generateDiscovery: DiscoveryGenerator
) {
	const settings = createDedicatedSettings(deps.storage)
	const store = createDedicatedJobStore(deps.storage)
	const targets = createDedicatedTargets(deps, settings.preferences)
	const coverBackup = createDedicatedCoverBackup(deps.storage, deps.cache)
	const running = new Set<string>()

	async function run(
		type: DedicatedType,
		options: GeneratorOptions,
		fromCard = false
	): Promise<DedicatedRunResult> {
		if (running.has(type)) {
			if (!options.isHeadless) {
				deps.ui.showNotification(
					'This playlist is already updating.',
					'warning'
				)
			}
			return 'busy'
		}
		running.add(type)
		try {
			const job = fromCard
				? store.getJobs().find((saved) => saved.dedicatedType === type)
				: undefined
			const args = [options, deps, settings.preferences, targets] as const
			let result: GeneratorResult
			if (isTopTracksType(type)) result = await generateTopTracks(type, ...args)
			else if (type === 'followedReleasesChronological') {
				result = await generateFollowedReleasesChronological(...args)
			} else if (type === 'randomGenreExplorer') {
				result = await generateRandomGenrePlaylist(...args)
			} else result = await generateDiscovery(type, ...args)
			if (result === 'saved' && job) {
				store.updateJob(job.id, { lastRun: Date.now() })
			}
			return result
		} finally {
			running.delete(type)
		}
	}

	const checkAndRunJobs = createDedicatedJobRunner(
		store,
		deps.ui.showNotification,
		async (type) => {
			if (!isDedicatedType(type)) {
				throw new Error(`No runner found for dedicated job type: ${type}`)
			}
			return run(type, { isHeadless: true })
		},
		(type) => running.has(type)
	)

	return {
		loadSettings: settings.load,
		saveSettings: settings.save,
		...coverBackup,
		showWindow: () =>
			showCreatePlaylistModal(deps, settings, store, targets, (type) =>
				run(type, {}, true)
			),
		checkAndRunJobs,
		runSort(type: string, options: GeneratorOptions) {
			if (isDedicatedType(type)) return run(type, options)
			if (type === 'genreTreeExplorer') {
				return generateDiscovery(
					type,
					options,
					deps,
					settings.preferences,
					targets
				)
			}
		},
	}
}
