import { wait } from '../effects.ts'
import type { createPlaylistWrites } from './playlists.ts'
import type { Notify, PlaylistRow, SetProgress } from './types.ts'

type IdentifiedRow = { uri: string; uid: string }
type ReorderDependencies = {
	playlists: Pick<
		ReturnType<typeof createPlaylistWrites>,
		| 'preparePlaylistReplacement'
		| 'readPhysicalRows'
		| 'removeTracksFromPlaylist'
		| 'moveRowsToStart'
		| 'prependTracks'
		| 'resync'
	>
	isLocal: (uri: string) => boolean
	getFastMove: () =>
		| ((uri: string, uids: Array<string>) => Promise<unknown>)
		| undefined
	getPath: () => string
	pushPath: (path: string) => void
	notify: Notify
}

const MOVE_TIMEOUT =
	'Spotify took too long to move tracks. Process aborted to prevent client freezing.'
export { MOVE_TIMEOUT }

export class PlaylistOrderChangedError extends Error {
	constructor(
		message = 'The playlist changed while sorting. Check its order before sorting again.'
	) {
		super(message)
	}
}

function identifiedRows(tracks: ReadonlyArray<PlaylistRow>) {
	const ids = new Set<string>()
	return tracks.map(({ uri, uid }) => {
		if (!uid || ids.has(uid)) {
			throw new Error('Could not identify all tracks in the playlist.')
		}
		ids.add(uid)
		return { uri, uid }
	})
}

async function moveWithTimeout(move: () => Promise<unknown>) {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		await Promise.race([
			move(),
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error(MOVE_TIMEOUT)), 15000)
			}),
		])
	} finally {
		clearTimeout(timer)
	}
}

export function createPlaylistReorder({
	playlists,
	isLocal,
	getFastMove,
	getPath,
	pushPath,
	notify,
}: ReorderDependencies) {
	async function removeRows(uri: string, rows: Array<IdentifiedRow>) {
		if (rows.length === 0) return
		const { failedCount } = await playlists.removeTracksFromPlaylist(uri, rows)
		if (failedCount > 0) {
			throw new Error(
				'Some existing tracks could not be removed from the target playlist.'
			)
		}
	}

	async function retainFilteredRows(
		uri: string,
		original: ReadonlyArray<PlaylistRow>,
		sorted: ReadonlyArray<PlaylistRow>
	) {
		const kept = new Set(identifiedRows(sorted).map(({ uid }) => uid))
		await removeRows(
			uri,
			identifiedRows(original).filter(({ uid }) => !kept.has(uid))
		)
	}

	async function reorderPlaylistTracks(
		uri: string,
		original: ReadonlyArray<PlaylistRow>,
		sorted: ReadonlyArray<PlaylistRow>,
		{
			progress,
			massiveThreshold,
			isHeadless,
		}: { progress: SetProgress; massiveThreshold: number; isHeadless: boolean }
	) {
		const originals = new Map(
			identifiedRows(original).map((row) => [row.uid, row])
		)
		const physical = await playlists.readPhysicalRows(uri)
		const indices = new Map(
			physical.flatMap((row, index) =>
				row?.uid ? [[row.uid, index] as const] : []
			)
		)
		for (const { uid, uri: trackUri } of originals.values()) {
			const index = indices.get(uid)
			if (index === undefined || physical[index]?.uri !== trackUri) {
				throw new PlaylistOrderChangedError(
					'The playlist changed before sorting could be saved.'
				)
			}
		}
		const desired = identifiedRows(sorted).map((row) => {
			const prior = originals.get(row.uid)
			if (!prior) {
				throw new Error('Could not identify a sorted track in the playlist.')
			}
			if (isLocal(prior.uri) && !isLocal(row.uri)) {
				return { row: prior, replacementUri: row.uri }
			}
			return { row: prior }
		})
		const expected = desired.map(({ row, replacementUri }): PlaylistRow =>
			replacementUri ? { uri: replacementUri } : row
		)
		const retained = new Set(expected.map(({ uid }) => uid))
		const replaced = desired.flatMap(({ row, replacementUri }) =>
			replacementUri ? [row] : []
		)
		const selected = new Set(desired.map(({ row }) => row.uid))
		const toRemove = [...originals.values()].filter(
			({ uid }) => !selected.has(uid)
		)
		playlists.preparePlaylistReplacement(uri)
		if (toRemove.length > 0) {
			progress('Removing...')
			await removeRows(uri, toRemove)
		}

		const remaining = physical.filter(
			(row) => row?.uid && retained.has(row.uid)
		)
		let pending = desired.length
		for (let i = remaining.length - 1; i >= 0; i--) {
			if (expected[pending - 1]?.uid !== remaining[i]?.uid) break
			pending--
		}
		const total = pending
		let originalPath: string | undefined
		let notice: ReturnType<Notify> | undefined
		try {
			if (total >= massiveThreshold && !isHeadless) {
				notice = notify(
					'Massive playlist detected. Switching views temporarily to prevent UI freezes. Please do not switch back until the process is done!',
					'sticky'
				)
				originalPath = getPath()
				try {
					pushPath('/collection/tracks')
					await wait(250)
					if (!getPath().startsWith('/collection/tracks')) pushPath('/')
				} catch {
					pushPath('/')
				}
				await wait(1250)
			}

			if (total > 0) progress('Saving 0%')
			const fastMove = total > 0 ? getFastMove() : undefined
			let lastReported = 0
			// Each prepend must finish before the next one, even when Spotify resolves requests out of order.
			while (pending > 0) {
				const next = desired[--pending]
				if (next.replacementUri) {
					const replacement = next.replacementUri
					await moveWithTimeout(() =>
						playlists.prependTracks(uri, [replacement])
					)
				} else {
					const group = [next.row]
					let index = indices.get(next.row.uid) ?? -1
					while (pending > 0) {
						const previous = desired[pending - 1]
						if (
							previous.replacementUri ||
							indices.get(previous.row.uid) !== index - 1 ||
							group.length === 1500
						) {
							break
						}
						group.unshift(previous.row)
						index--
						pending--
					}
					await moveGroup(uri, group, fastMove)
				}
				const processed = total - pending
				if (pending === 0 || processed - lastReported >= (fastMove ? 50 : 10)) {
					progress(`Saving ${Math.floor((processed / total) * 100)}%`)
					lastReported = processed
					if (!fastMove) await wait(15)
				}
			}
		} finally {
			notice?.remove()
			if (originalPath) {
				pushPath(originalPath)
				await wait(500)
			}
		}
		const verified = await verifyOrder(
			uri,
			expected,
			indices,
			toRemove,
			progress
		)
		if (replaced.length > 0) {
			progress('Removing...')
			await removeRows(uri, replaced)
			await verifyOrder(
				uri,
				verified,
				indices,
				[...toRemove, ...replaced],
				progress
			)
		}
	}

	async function verifyOrder(
		uri: string,
		expected: ReadonlyArray<PlaylistRow>,
		originalIndices: ReadonlyMap<string, number>,
		removed: ReadonlyArray<IdentifiedRow>,
		progress: SetProgress
	) {
		progress('Syncing...')
		await playlists.resync(uri)
		await wait(1000)
		const selected = new Set(expected.map(({ uid }) => uid))
		const removedUids = new Set(removed.map(({ uid }) => uid))
		const rows: Array<IdentifiedRow> = []
		for (const row of await playlists.readPhysicalRows(uri)) {
			if (!row?.uid) continue
			if (removedUids.has(row.uid)) throw new PlaylistOrderChangedError()
			if (selected.has(row.uid) || !originalIndices.has(row.uid)) rows.push(row)
		}
		const matches =
			rows.length === expected.length &&
			expected.every(({ uid, uri: trackUri }, index) => {
				const actual = rows[index]
				return (
					actual.uri === trackUri &&
					(uid ? actual.uid === uid : !originalIndices.has(actual.uid))
				)
			})
		if (!matches || new Set(rows.map(({ uid }) => uid)).size !== rows.length) {
			throw new PlaylistOrderChangedError()
		}
		return rows
	}

	async function moveGroup(
		uri: string,
		rows: Array<IdentifiedRow>,
		fastMove: ReturnType<ReorderDependencies['getFastMove']>
	) {
		if (fastMove) {
			const uids = rows.map(({ uid }) => uid)
			for (let attempt = 1; attempt <= 3; attempt++) {
				try {
					await moveWithTimeout(() => fastMove(uri, uids))
					return
				} catch (error) {
					if (error instanceof Error && error.message === MOVE_TIMEOUT) {
						throw error
					}
					if (attempt === 3) console.warn('[BoxsMix] Track move failed:', error)
					await wait(attempt * 300)
				}
			}
		}
		await moveWithTimeout(() => playlists.moveRowsToStart(uri, rows))
	}

	return { retainFilteredRows, reorderPlaylistTracks }
}
