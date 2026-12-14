import type { HistoryRow, PlayHistory } from '../spotify/spicetify.ts'

const preview = (row?: HistoryRow) =>
	/^automix_preview_([ab])_(\d+)$/.exec(row?.uid ?? '')

// UID-less entries may appear on either side of a preview. Keep them in
// history, but compare the native cursor across the identified pair.
function suspendedRows(tracks: Array<HistoryRow>) {
	const identified = tracks
		.map((row, index) => ({ row, index }))
		.filter(({ row }) => row.uid)
	const hidden = new Set<number>()
	for (let i = 1; i + 3 < identified.length; i++) {
		const { row, index } = identified[i]
		const older = identified[i + 3].row
		if (row.uid !== older.uid || row.uri !== older.uri) continue
		// A replay can reuse the exact same UID. Require the next preview
		// to pick up where the previous one ended.
		const next = identified[i - 1].row
		if (preview(next)?.[1] !== 'a' || next.uri !== identified[i + 1].row.uri) {
			continue
		}
		const incoming = preview(identified[i + 1].row)
		const outgoing = preview(identified[i + 2].row)
		if (
			incoming?.[1] === 'b' &&
			outgoing?.[1] === 'a' &&
			incoming[2] === outgoing[2]
		) {
			hidden.add(index)
		}
	}
	return hidden
}

interface Resume {
	target: string
	cursor?: string
}

// Spotify supplies newest first and removes the current row before decoration.
// Keep that first row even while it is a preview of the outgoing song.
export function historyTracks<T extends HistoryRow>(
	tracks: Array<T>,
	resumed?: ReadonlyMap<string, Resume>
): Array<T> {
	const rows: Array<T> = []
	const valid = tracks.filter((row) => row.uri)
	const hidden = suspendedRows(valid)
	let newer: T | undefined
	for (const [index, row] of valid.entries()) {
		if (hidden.has(index)) continue
		const adjacent = newer
		newer = row
		if (row.uid && adjacent) {
			if (adjacent.uri === row.uri && preview(adjacent)?.[1] === 'a') continue
			// A restored cursor may separate preview B from its native row.
			// Keep the cursor itself and skip only the confirmed preview copy.
			const resume = resumed?.get(row.uid)
			if (resume) {
				const cursor = resume.cursor && valid[index - 1].uid === resume.cursor
				const native = cursor && index > 1 ? valid[index - 2] : valid[index - 1]
				if (native.uid === resume.target && native.uri === row.uri) continue
			}
		}
		rows.push(row)
	}
	return rows.length === tracks.length ? tracks : rows
}

export function installPlayHistory(history?: PlayHistory) {
	const resumed = new Map<string, Resume>()
	const events = history?._events
	// Both readers discard UIDs when they resolve track metadata. Intercept
	// their private clients only, leaving the playback queue and server intact.
	for (const client of [history?._player, events?._player]) {
		if (
			typeof client?.getPlayHistory !== 'function' ||
			!Object.isExtensible(client)
		) {
			continue
		}
		const read = client.getPlayHistory.bind(client)
		client.getPlayHistory = (request, update) =>
			read(request, (data) => {
				if (!Array.isArray(data.tracks)) return update(data)
				const tracks = historyTracks(data.tracks, resumed)
				update(tracks === data.tracks ? data : { ...data, tracks })
			})
	}
	if (
		events?._player &&
		events._subscriptions?.update &&
		events.stopListening &&
		events.startListening
	) {
		events.stopListening()
		events.startListening()
	}
	return (
		item: HistoryRow | undefined,
		target: HistoryRow,
		cursor?: string
	) => {
		if (
			item?.uid &&
			target.uid &&
			preview(item)?.[1] === 'b' &&
			item.uri === target.uri
		) {
			resumed.set(item.uid, { target: target.uid, cursor })
			if (resumed.size > 500) resumed.delete(resumed.keys().next().value ?? '')
		}
	}
}
