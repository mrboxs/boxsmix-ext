import { wait } from '../effects.ts'
import { isJobDue } from '../playlist-schedule.ts'
import { playlistCardsData } from './cards.ts'
import type { DedicatedRunResult, DedicatedUi } from './dependencies.ts'
import { DEDICATED_KEYS, readSaved } from './settings.ts'
import type { DedicatedStorage } from './settings.ts'

export type DedicatedJob = {
	id: string
	dedicatedType: string
	targetPlaylistName: string
	schedule: number | string
	createdAt?: number
	lastRun?: number | null
	isDeleted?: boolean
}

export function createDedicatedJobStore(storage: DedicatedStorage) {
	const getJobs = () =>
		readSaved<Array<DedicatedJob>>(storage, DEDICATED_KEYS.jobs, [])
	const saveJobs = (jobs: Array<DedicatedJob>) =>
		storage.setItem(DEDICATED_KEYS.jobs, JSON.stringify(jobs))
	return {
		getJobs,
		addJob: (job: DedicatedJob) => saveJobs([...getJobs(), job]),
		deleteJob: (id: string) =>
			saveJobs(getJobs().filter((job) => job.id !== id)),
		updateJob(
			id: string,
			patch: Partial<Pick<DedicatedJob, 'schedule' | 'lastRun'>>
		) {
			const jobs = getJobs()
			const index = jobs.findIndex((job) => job.id === id)
			if (index === -1) return
			jobs[index] = { ...jobs[index], ...patch }
			saveJobs(jobs)
		},
	}
}

export type DedicatedJobStore = ReturnType<typeof createDedicatedJobStore>

const brokenTypes = new Set<string>(
	playlistCardsData.flatMap((section) =>
		section.cards.filter((card) => card.broken).map((card) => card.id)
	)
)

export function createDedicatedJobRunner(
	store: DedicatedJobStore,
	showNotification: DedicatedUi['showNotification'],
	runDedicatedJob: (type: string) => Promise<DedicatedRunResult>,
	isRunning: (type: string) => boolean
) {
	return async function checkAndRunJobs() {
		const now = Date.now()
		const due = store
			.getJobs()
			.filter(
				(job) =>
					!isRunning(job.dedicatedType) && isJobDue(job, now, brokenTypes)
			)
		if (due.length === 0) return
		let updated = 0
		const notice = showNotification(
			`Starting Dedicated Updates (0/${due.length})...`,
			'sticky'
		)
		try {
			for (const [index, queued] of due.entries()) {
				const job = store.getJobs().find((current) => current.id === queued.id)
				if (
					job &&
					!isRunning(job.dedicatedType) &&
					isJobDue(job, Date.now(), brokenTypes)
				) {
					notice.update(
						`Updating Dedicated Playlists (${index + 1}/${due.length}): ${job.targetPlaylistName}`
					)
					try {
						const result = await runDedicatedJob(job.dedicatedType)
						if (result === 'saved' || result === 'no-tracks') {
							store.updateJob(job.id, { lastRun: Date.now() })
						}
						if (result === 'saved') updated++
					} catch (error) {
						console.error(
							`Failed to run dedicated playlist job for "${job.targetPlaylistName}":`,
							error
						)
						showNotification(
							`Failed to update dedicated playlist: ${job.targetPlaylistName}`,
							true
						)
					}
				}
				if (index < due.length - 1) await wait(1500)
			}
		} finally {
			notice.remove()
			if (updated > 0) {
				showNotification(
					`Finished updating ${updated} dedicated playlist${updated === 1 ? '' : 's'}.`
				)
			}
		}
	}
}
