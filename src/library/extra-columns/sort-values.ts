import type { createExtraColumnBatchReads } from './batch-metadata.ts'
import type { TrackPosition } from '../models.ts'
import { firstNonempty } from '../track-format.ts'
import type {
	PlaylistContents,
	PlaylistItem,
} from '../../spotify/playlist-contents.ts'
import { audioValue } from './cell-display.ts'
import type {
	ColumnAudioStats,
	ColumnFormatters,
	ColumnTrack,
	ExtraColumnMetadataServices,
} from './dependencies.ts'
import type { createExtraColumnMetadataCache } from './metadata-cache.ts'
import type { ExtraColumnType } from './settings.ts'

type DateValue = {
	ts: number
	albumName: string
	discNumber: TrackPosition
	trackNumber: TrackPosition
}
type SortValue = number | ColumnAudioStats | DateValue | null
export type SortValues = Map<string, SortValue>
export type SortDirection = 'ASC' | 'DESC'

function dateMs(value: unknown): number {
	if (value && typeof value === 'object' && 'date' in value) value = value.date
	if (!value || value === '_' || value === '―') return NaN
	if (value instanceof Date) return value.getTime()
	if (typeof value === 'number' && Number.isFinite(value)) return value
	return typeof value === 'string' ? new Date(value.trim()).getTime() : NaN
}

function releaseDate(release: PlaylistItem['release']) {
	const iso = release?.isoString
	if (!iso) return null
	const precision = release.precision?.toUpperCase()
	return iso.slice(0, precision === 'YEAR' ? 4 : precision === 'MONTH' ? 7 : 10)
}

function compareNumber(
	a: number | null,
	b: number | null,
	direction: SortDirection
) {
	if (a === b) return 0
	if (a == null) return 1
	if (b == null) return -1
	return direction === 'ASC' ? a - b : b - a
}

function finiteNumber(value: unknown) {
	return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function audio(value: SortValue | undefined): ColumnAudioStats | undefined {
	return value && typeof value === 'object' && !('ts' in value)
		? value
		: undefined
}

export function createColumnSortValues(
	metadata: ExtraColumnMetadataServices,
	getTempoKey: ReturnType<typeof createExtraColumnBatchReads>['getTempoKey'],
	cache: ReturnType<typeof createExtraColumnMetadataCache>,
	{
		formatKey,
		getCamelotSortValue,
	}: Pick<ColumnFormatters, 'formatKey' | 'getCamelotSortValue'>
) {
	const unresolvedPlayCounts = new Map<string, number>()

	function buildTrack(item: PlaylistItem): ColumnTrack {
		const id = item.uri.split(':')[2]
		const albumId = item.album?.uri?.startsWith('spotify:album:')
			? item.album.uri.split(':')[2]
			: null
		const isPlayable = metadata.isTrackItemPlayable(item)
		const duration =
			typeof item.duration === 'object' ? item.duration.milliseconds : 0
		const name = item.name ?? ''
		const albumName = item.album?.name ?? ''
		const artists = item.artists ?? []
		const discNumber =
			firstNonempty(item.discNumber, item.album?.discNumber) ?? 1
		const trackNumber =
			firstNonempty(item.trackNumber, item.album?.trackNumber) ?? 0
		return {
			...item,
			id,
			trackId: id,
			name,
			songTitle: name,
			isPlayable,
			is_playable: isPlayable,
			albumId,
			albumUri: item.album?.uri ?? null,
			albumName,
			album: item.album ? { ...item.album, id: albumId } : null,
			artists,
			artistName: artists[0]?.name ?? '',
			allArtists: metadata.normalizeArtistNames(artists),
			durationMs: duration,
			durationMilis: duration,
			discNumber,
			trackNumber,
			track: {
				id,
				name,
				isPlayable,
				is_playable: isPlayable,
				album: { id: albumId, name: albumName },
				duration_ms: duration,
				discNumber: firstNonempty(item.discNumber) ?? 1,
				trackNumber: item.trackNumber ?? 0,
			},
		}
	}

	async function enrich(
		items: PlaylistContents['items'],
		type: ExtraColumnType,
		isCancelled: () => boolean,
		seed?: SortValues
	): Promise<SortValues | null> {
		const values: SortValues = new Map(seed)
		const seen = new Set(values.keys())
		const eligible = items.filter((item): item is PlaylistItem => {
			if (!item?.uri.startsWith('spotify:track:') || seen.has(item.uri)) {
				return false
			}
			seen.add(item.uri)
			return true
		})
		if (eligible.length === 0) return values

		if (type === 'playCount') {
			const now = Date.now()
			const tracks = eligible
				.filter(({ uri }) => {
					const id = uri.split(':')[2]
					const timestamp = unresolvedPlayCounts.get(id)
					if (timestamp && now - timestamp < 15 * 60 * 1000) return false
					unresolvedPlayCounts.delete(id)
					return true
				})
				.map(buildTrack)
			if (tracks.length === 0) return values
			const rows = await metadata.enrichPlayCounts(tracks, isCancelled)
			if (isCancelled()) return null
			const missing = []
			let resolved = 0
			for (const row of rows) {
				if (!row) continue
				const count = Number(row.playCount)
				if (row.playCount != null && Number.isFinite(count) && count >= 0) {
					values.set(
						row.uri,
						count > 0 || metadata.isTrackItemPlayable(row) ? count : null
					)
					resolved++
					if (row.trackId) unresolvedPlayCounts.delete(row.trackId)
				} else if (row.trackId) {
					missing.push(row.trackId)
				}
			}
			if (missing.length > 0 && (resolved > 0 || tracks.length <= 5)) {
				if (unresolvedPlayCounts.size > 5000) unresolvedPlayCounts.clear()
				for (const id of missing) unresolvedPlayCounts.set(id, now)
			}
		} else if (type === 'popularity') {
			const rows = await metadata.enrichPopularity(
				eligible.map(buildTrack),
				isCancelled
			)
			for (const row of rows) {
				if (
					row &&
					typeof row.popularity === 'number' &&
					!Number.isNaN(row.popularity)
				) {
					values.set(row.uri, row.popularity)
				}
			}
		} else if (type === 'releaseDate' || type === 'trueReleaseDate') {
			let rows
			if (type === 'releaseDate') {
				const ids = eligible.map(({ uri }) => uri.split(':')[2]).filter(Boolean)
				const stored = await metadata.idb.getMany(
					'releaseDates',
					ids,
					metadata.CACHE_EXPIRE_RELEASE_DATE
				)
				if (isCancelled()) return null
				const missing = []
				const writes = []
				for (const item of eligible) {
					const id = item.uri.split(':')[2]
					const cached = stored.get(id)
					const details =
						cached && typeof cached === 'object' && 'date' in cached
							? cached
							: undefined
					let date = details?.date ?? cached
					let ts = dateMs(date)
					const discNumber =
						firstNonempty(
							item.discNumber,
							item.album?.discNumber,
							details?.discNumber
						) ?? 1
					const trackNumber =
						firstNonempty(
							item.trackNumber,
							item.album?.trackNumber,
							details?.trackNumber
						) ?? 0
					if (Number.isNaN(ts)) {
						date = releaseDate(item.release)
						ts = dateMs(date)
						if (date && id) {
							writes.push({ key: id, val: { date, trackNumber, discNumber } })
						}
					}
					if (
						date != null &&
						(typeof date !== 'object' || date instanceof Date) &&
						!Number.isNaN(ts)
					) {
						if (id) cache.set('releaseDates', id, date)
						values.set(item.uri, {
							ts,
							albumName: item.album?.name ?? '',
							discNumber,
							trackNumber,
						})
					} else {
						missing.push(buildTrack(item))
					}
				}
				if (writes.length > 0) {
					void metadata.idb.setMany('releaseDates', writes).catch(() => {
						/* empty */
					})
				}
				rows =
					missing.length > 0
						? await metadata.enrichReleaseDates(missing, isCancelled)
						: []
			} else {
				rows = await metadata.enrichTrueReleaseDates(
					eligible.map(buildTrack),
					isCancelled
				)
			}
			for (const row of rows) {
				if (!row) continue
				const original = type === 'trueReleaseDate'
				let date = row.releaseDate
				if (original && row.trueReleaseDate) date = row.trueReleaseDate
				const ts = dateMs(date)
				if (Number.isNaN(ts)) continue
				values.set(row.uri, {
					ts,
					albumName:
						firstNonempty(
							original ? row.trueAlbumName : undefined,
							row.albumName
						) ?? '',
					discNumber:
						firstNonempty(
							original ? row.trueDiscNumber : undefined,
							row.discNumber
						) ?? 1,
					trackNumber:
						firstNonempty(
							original ? row.trueTrackNumber : undefined,
							row.trackNumber
						) ?? 0,
				})
			}
		} else {
			const ids = eligible.map(({ uri }) => uri.split(':')[2]).filter(Boolean)
			const stats =
				type === 'tempo' || type === 'key'
					? await getTempoKey(ids, isCancelled)
					: await metadata.getAudioStats(ids, isCancelled)
			for (const { uri } of eligible) {
				const row = stats[uri.split(':')[2]]
				if (row) values.set(uri, row)
			}
		}

		return isCancelled() ? null : values
	}

	function keyValue(stats: ColumnAudioStats | undefined, mode: string | null) {
		if (!stats) return null
		if (mode === 'openkey') {
			const value = formatKey(stats.key_raw, stats.mode, mode, stats.camelot)
			const number = Number.parseInt(value, 10)
			return Number.isNaN(number)
				? null
				: number * 2 + (value.endsWith('m') ? 1 : 0)
		}
		if (mode === 'standard' || mode === 'full_name') {
			const { key_raw, mode: keyMode } = stats
			if (
				key_raw == null ||
				key_raw === -1 ||
				Number.isNaN(key_raw) ||
				keyMode == null ||
				Number.isNaN(keyMode)
			) {
				return null
			}
			return key_raw * 2 + (keyMode === 0 ? 1 : 0)
		}
		return getCamelotSortValue(stats)
	}

	function sorted(
		items: PlaylistContents['items'],
		type: ExtraColumnType,
		values: SortValues,
		direction: SortDirection,
		keyMode: string | null
	) {
		return items.toSorted((a, b) => {
			const left = a ? values.get(a.uri) : undefined
			const right = b ? values.get(b.uri) : undefined
			if (type === 'releaseDate' || type === 'trueReleaseDate') {
				const l =
					left && typeof left === 'object' && 'ts' in left ? left : undefined
				const r =
					right && typeof right === 'object' && 'ts' in right
						? right
						: undefined
				return (
					compareNumber(l?.ts ?? null, r?.ts ?? null, direction) ||
					(l && r
						? l.albumName
								.toLowerCase()
								.localeCompare(r.albumName.toLowerCase()) ||
							Number(l.discNumber) - Number(r.discNumber) ||
							Number(l.trackNumber) - Number(r.trackNumber)
						: 0)
				)
			}
			if (type === 'playCount' || type === 'popularity') {
				return compareNumber(finiteNumber(left), finiteNumber(right), direction)
			}
			const l = audio(left)
			const r = audio(right)
			if (type === 'key' || type === 'djInfo') {
				const compareKey = compareNumber(
					keyValue(l, keyMode),
					keyValue(r, keyMode),
					direction
				)
				if (type === 'key' || compareKey) return compareKey
				return (
					compareNumber(positiveTempo(l), positiveTempo(r), direction) ||
					compareNumber(
						finiteNumber(l?.energy),
						finiteNumber(r?.energy),
						direction
					)
				)
			}
			if (type === 'tempo') {
				return compareNumber(positiveTempo(l), positiveTempo(r), direction)
			}
			return compareNumber(
				finiteNumber(l && audioValue(l, type)),
				finiteNumber(r && audioValue(r, type)),
				direction
			)
		})
	}
	return { enrich, sorted }
}

function positiveTempo(stats: ColumnAudioStats | undefined) {
	const tempo = finiteNumber(stats?.tempo)
	return tempo !== null && tempo > 0 ? tempo : null
}
