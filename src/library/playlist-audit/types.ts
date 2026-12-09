import type { DisplayTrack } from '../track-details.ts'

export type AuditMode = 'unavailable' | 'duplicates'

export type AuditSourceKind =
	| 'playlist'
	| 'artist'
	| 'liked-songs'
	| 'local-files'
	| 'album'

export type AuditSource = {
	currentUri: string
	sourceName: string
	kind: AuditSourceKind
	canEditPlaylist: boolean
}

export type AuditTrack = DisplayTrack & {
	id?: string
	trueReleaseDate?: string | number | null
	_isAppearsOn?: boolean
}

export type DuplicateTrack = AuditTrack & {
	_instanceId: string
	_keptTrack?: DuplicateTrack | null
	_possibleScore?: number
	_possibleReason?: string
	_suspicionScore?: number
}

export type DuplicateFamily = {
	familyId: string
	keeper: DuplicateTrack
	confidentDuplicates: Array<DuplicateTrack>
	possibleDuplicates: Array<DuplicateTrack>
	_maxPossibleScore?: number
	_maxSuspicionScore?: number
}

export type AuditLikeTrack = { uri: string; name: string; isrc?: string }

export type AuditSelection = {
	chosen: Array<AuditTrack>
	remaining: Array<AuditTrack>
}

export type AuditExportRow = {
	title: string
	artist: string
	album: string
	uri: string
	isrc?: string
	durationMs: number
}
