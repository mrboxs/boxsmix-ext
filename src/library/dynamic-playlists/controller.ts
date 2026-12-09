import type { DynamicPlaylistDependencies } from './dependencies.ts'
import { createDynamicJobStore } from './jobs.ts'
import { createDynamicJobRunner } from './runner.ts'
import { showDynamicPlaylistsWindow } from './window.ts'

export function createDynamicPlaylists(deps: DynamicPlaylistDependencies) {
	const store = createDynamicJobStore(deps.storage, deps.history)
	const runner = createDynamicJobRunner(deps, store)

	return {
		showWindow: () => showDynamicPlaylistsWindow(deps, store, runner),
		checkAndRunJobs: runner.checkAndRunJobs,
		migrateJobHistory: store.migrateJobHistory,
		exportHistory: deps.history.readAll,
		restoreHistory: deps.history.restore,
	}
}
