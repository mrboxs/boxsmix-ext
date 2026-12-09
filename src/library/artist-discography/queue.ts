import type { DiscographyProgress } from './tracks.ts'

const MAX_CONCURRENT_JOBS = 3

type Job = { artistUri: string; sortType: string; sortDirection: string }
type JobProgress = { name: string; message: string }

export type DiscographyNotice = {
	update: (message: string) => void
	remove: () => void
}

export type DiscographyQueueUi = {
	isProcessing: () => boolean
	setButtonProcessing: () => void
	setProgress: DiscographyProgress
	resetButtons: () => void
	showNotification: (
		message: string,
		type?: boolean | 'warning' | 'sticky',
		duration?: number
	) => DiscographyNotice
}

export type RunDiscographySort = (
	sortType: string,
	options: {
		sourceUri: string
		isHeadless: true
		sortDirection: string
		progressCallback: DiscographyProgress
	}
) => Promise<void>

export function createDiscographyQueue(
	ui: DiscographyQueueUi,
	getArtistName: (uri: string) => Promise<string>,
	runSort: RunDiscographySort
) {
	const pending: Array<Job> = []
	const active = new Map<string, JobProgress>()
	let ownsButton = false
	let showMultiple = false
	let sticky: DiscographyNotice | undefined

	function updateProgress() {
		const total = active.size + pending.length
		if (total === 0) {
			sticky?.remove()
			sticky = undefined
			showMultiple = false
			if (ownsButton && ui.isProcessing()) ui.resetButtons()
			ownsButton = false
			return
		}
		if (!ui.isProcessing()) {
			ui.setButtonProcessing()
			ownsButton = true
		}
		if (total > 1) showMultiple = true
		if (showMultiple) {
			ui.setProgress(`Processing (${total})...`)
			sticky ??= ui.showNotification(
				'Starting discography creation...',
				'sticky'
			)
			const lines = [...active.values()].map(
				({ name, message }) => `• ${name}: ${message}`
			)
			if (pending.length > 0) {
				lines.push(`...and ${pending.length} more in queue`)
			}
			sticky.update(`Creating Discographies:\n${lines.join('\n')}`)
		} else {
			const job = active.values().next().value
			if (job) ui.setProgress(job.message)
		}
	}

	async function run(
		{ artistUri, sortType, sortDirection }: Job,
		state: JobProgress
	) {
		try {
			await runSort(sortType, {
				sourceUri: artistUri,
				isHeadless: true,
				sortDirection,
				progressCallback(message) {
					if (active.get(artistUri) !== state) return
					state.message = message
					updateProgress()
				},
			})
		} catch (error) {
			console.error('Discography job failed', error)
		} finally {
			active.delete(artistUri)
			drain()
		}
	}

	function drain() {
		while (active.size < MAX_CONCURRENT_JOBS) {
			const job = pending.shift()
			if (!job) break
			const state = { name: 'Artist', message: 'Starting...' }
			active.set(job.artistUri, state)
			void getArtistName(job.artistUri)
				.then((name) => {
					if (active.get(job.artistUri) !== state) return
					state.name = name
					updateProgress()
				})
				.catch(() => undefined)
			updateProgress()
			void run(job, state)
		}
		updateProgress()
	}

	return (artistUri: string, sortType: string, sortDirection = 'standard') => {
		if (
			active.has(artistUri) ||
			pending.some((job) => job.artistUri === artistUri)
		) {
			ui.showNotification('Already processing this artist.', 'warning')
			return
		}
		pending.push({ artistUri, sortType, sortDirection })
		drain()
	}
}
