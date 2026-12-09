import {
	STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS,
	STORAGE_KEY_HISTORY_MIGRATION,
} from './settings.ts'
import type { DynamicStorage } from './settings.ts'
import type { DynamicJob, PendingPlaylistReplacement } from './types.ts'

export type DynamicJobStorage = DynamicStorage & {
	setItemCommitted: (key: string, value: string) => Promise<void>
}

export type JobHistory = {
	read: (key: string) => Promise<Array<string> | null | undefined>
	write: (key: string, uris: Array<string>) => Promise<void>
	insertIfAbsent: (key: string, uris: Array<string>) => Promise<void>
	remove: (keys: Array<string>) => Promise<void>
	readAll: () => Promise<Record<string, Array<string>>>
	restore: (entries: Record<string, Array<string>>) => Promise<void>
}

export function jobHistoryKey(jobId: string, sourceUri: string) {
	return `${jobId}_${sourceUri}`
}

function parseJobs(raw: string | null) {
	const parsed: unknown = JSON.parse(raw ?? '[]')
	return Array.isArray(parsed) ? (parsed as Array<DynamicJob>) : []
}

export function createDynamicJobStore(
	storage: DynamicJobStorage,
	history: JobHistory
) {
	function getJobs() {
		try {
			return parseJobs(storage.getItem(STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS))
		} catch {
			return []
		}
	}

	function saveJobs(jobs: Array<DynamicJob>) {
		storage.setItem(STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS, JSON.stringify(jobs))
	}

	function commitJobs(jobs: Array<DynamicJob>) {
		return storage.setItemCommitted(
			STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS,
			JSON.stringify(jobs)
		)
	}

	function addJob(job: DynamicJob) {
		saveJobs([...getJobs(), job])
	}

	function updateJob(job: DynamicJob) {
		const jobs = getJobs()
		const index = jobs.findIndex((item) => item.id === job.id)
		if (index === -1) return
		jobs[index] = job
		saveJobs(jobs)
		return job
	}

	function saveCreatedJob(
		previous: DynamicJob | undefined,
		created: DynamicJob
	) {
		const jobs = getJobs()
		const index = jobs.findIndex((item) => item.id === created.id)
		if (previous) {
			if (
				index === -1 ||
				jobs[index].targetPlaylistUri !== previous.targetPlaylistUri
			) {
				throw new Error('The Dynamic Playlist job changed during creation.')
			}
			jobs[index] = created
		} else if (index === -1) {
			jobs.push(created)
		} else {
			throw new Error('The Dynamic Playlist job already exists.')
		}
		return commitJobs(jobs)
	}

	async function savePendingReplacement(
		job: DynamicJob,
		pending: PendingPlaylistReplacement
	) {
		const jobs = getJobs()
		const index = jobs.findIndex(
			(item) =>
				item.id === job.id &&
				item.targetPlaylistUri === pending.targetPlaylistUri
		)
		if (index === -1) {
			throw new Error('The Dynamic Playlist target changed before updating.')
		}
		jobs[index] = { ...jobs[index], pendingReplacement: pending }
		await commitJobs(jobs)
		if (
			!getJobs().some(
				(item) =>
					item.id === job.id &&
					item.targetPlaylistUri === pending.targetPlaylistUri &&
					item.pendingReplacement?.targetPlaylistUri ===
						pending.targetPlaylistUri
			)
		) {
			throw new Error('The Dynamic Playlist target changed before updating.')
		}
	}

	function updateLibraryStatus(
		job: DynamicJob,
		patch: Pick<DynamicJob, 'isDeleted' | 'coverUrl' | 'targetPlaylistName'>
	) {
		const current = getJobs().find((item) => item.id === job.id)
		if (current && current.targetPlaylistUri === job.targetPlaylistUri) {
			return updateJob({ ...current, ...patch })
		}
	}

	function recordRun(started: DynamicJob, completed: DynamicJob) {
		const current = getJobs().find((item) => item.id === started.id)
		if (!current || current.targetPlaylistUri !== started.targetPlaylistUri) {
			return
		}
		const { lastRun } = completed
		return updateJob({
			...current,
			lastRun: lastRun === started.lastRun ? current.lastRun : lastRun,
			initialFillPending: undefined,
			pendingReplacement: undefined,
			retryScheduledRun: undefined,
		})
	}

	function scheduleRetry(job: DynamicJob) {
		const current = getJobs().find((item) => item.id === job.id)
		if (current && current.targetPlaylistUri === job.targetPlaylistUri) {
			updateJob({ ...current, retryScheduledRun: true })
		}
	}

	async function deleteJob(id: string) {
		const jobs = getJobs()
		const job = jobs.find((item) => item.id === id)
		if (!job) return
		saveJobs(jobs.filter((item) => item.id !== id))
		await history.remove(
			(job.sources ?? []).map((source) => jobHistoryKey(id, source.uri))
		)
	}

	async function migrateJobHistory() {
		if (storage.getItem(STORAGE_KEY_HISTORY_MIGRATION)) return

		console.debug('[BoxsMix] Migrating track history to IDB...')
		try {
			const jobs = parseJobs(storage.getItem(STORAGE_KEY_DYNAMIC_PLAYLIST_JOBS))
			let changed = false
			for (const job of jobs) {
				for (const source of job.sources ?? []) {
					if (
						Array.isArray(source.usedTrackURIs) &&
						source.usedTrackURIs.length > 0
					) {
						const key = jobHistoryKey(job.id, source.uri)
						await history.insertIfAbsent(key, source.usedTrackURIs)
						delete source.usedTrackURIs
						changed = true
					}
				}
			}
			if (changed) {
				saveJobs(jobs)
				console.debug('[BoxsMix] Migration successful. LocalStorage freed.')
			}
			storage.setItem(STORAGE_KEY_HISTORY_MIGRATION, 'true')
		} catch (error) {
			console.error('[BoxsMix] Migration failed:', error)
		}
	}

	return {
		getJobs,
		addJob,
		updateJob,
		saveCreatedJob,
		savePendingReplacement,
		updateLibraryStatus,
		recordRun,
		scheduleRetry,
		deleteJob,
		migrateJobHistory,
	}
}

export type DynamicJobStore = ReturnType<typeof createDynamicJobStore>
