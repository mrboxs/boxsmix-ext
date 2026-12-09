import { hasUnavailablePlayback } from '../track-details.ts'
import type { AuditSelection, AuditTrack } from './types.ts'

type UnavailableRow = { track: AuditTrack; sourceIndex: number }

export function findUnavailableRows(
	tracks: Array<AuditTrack>,
	isLocal: (uri: string) => boolean
): Array<UnavailableRow> {
	return tracks.flatMap((track, sourceIndex) =>
		!isLocal(track.uri) && hasUnavailablePlayback(track)
			? [{ track, sourceIndex }]
			: []
	)
}

export function selectUnavailableRows(
	tracks: Array<AuditTrack>,
	unavailableRows: ReadonlyArray<UnavailableRow>,
	selectedIndices: ReadonlySet<number>
): AuditSelection {
	const chosenRows = Array.from(
		selectedIndices,
		(index) => unavailableRows[index]
	)
	const sourceIndices = new Set(
		chosenRows.map(({ sourceIndex }) => sourceIndex)
	)
	return {
		chosen: chosenRows.map(({ track }) => track),
		remaining: tracks.filter((_, index) => !sourceIndices.has(index)),
	}
}

export type { UnavailableRow }
