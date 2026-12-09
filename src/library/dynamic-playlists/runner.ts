import { wait } from '../effects.ts'
import type { SortMenuItem } from '../models.ts'
import { firstNonempty } from '../track-format.ts'
import { isJobDue } from '../playlist-schedule.ts'
import type { DynamicRunDependencies } from './dependencies.ts'
import { jobHistoryKey } from './jobs.ts'
import type { DynamicJobStore } from './jobs.ts'
import { executeSortOperation } from './sort.ts'
import type { DynamicJob } from './types.ts'

function getSortLabels(items: ReadonlyArray<SortMenuItem>) {
	const options = items.flatMap((item) =>
		item.type === 'parent' && item.children
			? item.children.flatMap((child) =>
					child.type === 'parent' && child.children ? child.children : child
				)
			: item
	)
	const labels = new Map<string, string>()
	for (const { sortType, text } of options) {
		if (sortType && text && !labels.has(sortType)) labels.set(sortType, text)
	}
	return labels
}

export function createDynamicJobRunner(
	deps: DynamicRunDependencies,
	store: DynamicJobStore
) {
	const { playlists, sources, sorting, history, ui } = deps
	const runningJobIds = new Set<string>()

	async function createTarget(job: DynamicJob) {
		const sortLabel =
			getSortLabels(sorting.getMenuItems()).get(job.sortType) ??
			job.sortType
				.replace(/([A-Z])/g, ' $1')
				.replace(/^./, (character) => character.toUpperCase())
		const source = job.sources?.at(0)
		if (!source) throw new Error('No sources provided for dynamic playlist')
		const combined = (job.sources?.length ?? 0) > 1
		const name =
			firstNonempty(job.targetPlaylistName) ??
			(combined ? 'Combined Dynamic Playlist' : `${source.name} (Dynamic)`)
		const description = `Dynamically sorted by ${sortLabel}. Source${combined ? 's' : ''}: ${combined ? 'multiple sources' : (firstNonempty(source.name) ?? 'Unknown Source')}. Managed by BoxsMix.`
		const playlist = await playlists.createPlaylist(name, description)
		let coverUrl = playlist.images?.at(-1)?.url ?? null
		if (
			!combined &&
			source.coverUrl &&
			!playlists.isDefaultMosaicCover(source.coverUrl)
		) {
			try {
				const image = sources.uri.isArtist(source.uri)
					? await playlists.toBase64(source.coverUrl)
					: await playlists.imageUrlToBase64(source.coverUrl)
				await playlists.setPlaylistImage(playlist.id, image)
				coverUrl = source.coverUrl
			} catch (error) {
				console.warn(
					`[BoxsMix Dynamic] Could not apply original source cover for "${source.name}":`,
					error
				)
			}
		}
		await playlists.addPlaylistToLibrary(playlist.uri)
		return {
			...job,
			targetPlaylistUri: playlist.uri,
			targetPlaylistName: name,
			coverUrl,
		}
	}

	async function getUpdatedDescription(job: DynamicJob, playlistUri: string) {
		try {
			const { description } = await playlists.getMetadata(playlistUri)
			if (!description?.includes('Managed by BoxsMix.')) return

			const labels = getSortLabels(sorting.getMenuItems())
			const currentLabel = Array.from(labels.values()).find((label) =>
				new RegExp(`by ${label}\\.`, 'i').test(description)
			)
			const newLabel = labels.get(job.sortType)
			if (currentLabel && newLabel && currentLabel !== newLabel) {
				return description.replace(`by ${currentLabel}`, `by ${newLabel}`)
			}
		} catch (error) {
			console.warn(
				'BoxsMix: Could not fetch current playlist details to update description.',
				error
			)
		}
	}

	async function saveHistory(
		id: string,
		updates: Record<string, Array<string>>
	) {
		for (const [uri, tracks] of Object.entries(updates)) {
			await history.write(jobHistoryKey(id, uri), tracks)
		}
	}

	async function executeJob(
		jobConfig: DynamicJob,
		initial: boolean,
		updateSchedule: boolean
	) {
		const job: DynamicJob = initial
			? await createTarget(jobConfig)
			: { ...jobConfig }
		const playlistUri = job.targetPlaylistUri
		if (!playlistUri) throw new Error('Target playlist not found.')
		const playlistId = playlistUri.split(':').at(-1) ?? ''
		const description = initial
			? undefined
			: await getUpdatedDescription(job, playlistUri)
		const mode = initial
			? 'replace'
			: (firstNonempty(job.updateMode) ?? 'replace')

		let result: Awaited<ReturnType<typeof executeSortOperation>> | undefined
		let newUris: Array<string> = []
		let failed = false
		try {
			if (mode === 'append') {
				result = await executeSortOperation(job, deps)
				if (result.trackUris.length > 0) {
					const target = await sources.getPlaylistTracks(playlistId)
					const present = new Set(target.map((track) => track.uri))
					newUris = result.trackUris.filter((uri) => !present.has(uri))
				}
			} else if (mode === 'merge') {
				result = await executeSortOperation(
					job,
					deps,
					await sources.getPlaylistTracks(playlistId)
				)
			} else {
				const selected =
					initial || job.updateFromSource || !job.lastRun
						? job.sources
						: [{ uri: playlistUri, totalTracks: 0 }]
				result = await executeSortOperation({ ...job, sources: selected }, deps)
			}
		} catch (error) {
			const context = initial
				? '[BoxsMix Dynamic] Initial run execution failed:'
				: `[BoxsMix Dynamic] Run execution failed for ${job.targetPlaylistName}:`
			console.error(context, error)
			failed = true
		}
		if (!failed && result?.trackUris.length) {
			if (mode === 'append') {
				if (newUris.length > 0) {
					await playlists.prependTracks(playlistUri, newUris)
				}
			} else {
				await playlists.replacePlaylistTracks(playlistId, result.trackUris)
			}
			await saveHistory(job.id, result.newUsedUrisBySource)
		} else if (failed) {
			const message = `Sort failed for "${job.targetPlaylistName}". Job saved/kept and will retry later.`
			console.warn(`[BoxsMix Dynamic] ${message}`)
			if (!initial) ui.showNotification(message, 'warning')
		} else if (mode !== 'append') {
			const message = `[BoxsMix Dynamic] Job for "${job.targetPlaylistName}" resulted in 0 tracks. Check filters or audio data.`
			console.warn(message)
			ui.showNotification(message, 'warning')
		}

		if (description) {
			try {
				await playlists.setAttributes(playlistUri, { description })
			} catch (error) {
				console.warn('BoxsMix: Failed to update playlist description.', error)
			}
		}

		if (updateSchedule) job.lastRun = Date.now()
		return job
	}

	const isRunning = (id: string) => runningJobIds.has(id)

	function tryRunJob(job: DynamicJob, initial = false, updateSchedule = true) {
		if (isRunning(job.id)) return null
		runningJobIds.add(job.id)
		return executeJob(job, initial, updateSchedule).finally(() => {
			runningJobIds.delete(job.id)
		})
	}

	function runJob(job: DynamicJob, initial = false, updateSchedule = true) {
		return (
			tryRunJob(job, initial, updateSchedule) ??
			Promise.reject(new Error('This Dynamic Playlist job is already running.'))
		)
	}

	async function checkAndRunJobs() {
		const now = Date.now()
		const due = store
			.getJobs()
			.filter((job) => !isRunning(job.id) && isJobDue(job, now))
		if (due.length === 0) return

		const notice = ui.showNotification(
			`Starting Dynamic Updates (0/${due.length})...`,
			'sticky'
		)
		let failedJobs = 0
		try {
			for (const [index, scheduled] of due.entries()) {
				const job = store.getJobs().find((item) => item.id === scheduled.id)
				if (!job || isRunning(job.id) || !isJobDue(job, now)) continue
				notice.update(
					`Updating Dynamic Playlists (${index + 1}/${due.length}): ${job.targetPlaylistName}`
				)
				try {
					const updated = await runJob(job)
					store.recordRun(job, updated)
				} catch (error) {
					failedJobs++
					ui.showDetailedError(
						error,
						`Failed to run dynamic playlist job for "${job.targetPlaylistName}"`
					)
					store.recordRun(job, { ...job, lastRun: now })
				}
				if (index < due.length - 1) await wait(1500)
			}
		} finally {
			notice.remove()
			if (failedJobs > 0) {
				ui.showNotification(
					`Dynamic playlist updates finished with ${failedJobs} failed.`,
					'warning'
				)
			} else {
				ui.showNotification(
					`Finished updating ${due.length} dynamic playlists.`
				)
			}
		}
	}

	return { isRunning, runJob, tryRunJob, checkAndRunJobs }
}

export type DynamicJobRunner = ReturnType<typeof createDynamicJobRunner>
