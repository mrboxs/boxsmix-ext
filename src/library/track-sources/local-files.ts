import { isArray } from 'effect/Array'
import { normalizeArtistNames } from '../metadata/track-utils.ts'
import type { SourceLoadOptions } from '../playlist-actions/dependencies.ts'
import type { ActionTrack } from '../playlist-actions/types.ts'
import { firstNonempty } from '../track-format.ts'
import { hasSourceUri, sourceArtists, sourceDurationMs } from './rows.ts'
import type { SourceNotify, TrackSourceRow, TrackSourceRows } from './rows.ts'

function formatLocalTrack(row: TrackSourceRow & { uri: string }) {
	const { uri, uid, album } = row
	const name = row.name ?? undefined
	const artists = sourceArtists(row)
	const durationMs = sourceDurationMs(row.duration)
	const explicit = row.isExplicit === true ? true : (row.explicit ?? undefined)
	const trackNumber = firstNonempty(row.trackNumber, album?.trackNumber) ?? 0
	const discNumber = firstNonempty(row.discNumber, album?.discNumber) ?? 1

	return {
		uri,
		uid,
		name,
		albumUri: album?.uri,
		albumName: album?.name ?? undefined,
		artistUris: artists.map((artist) => artist.uri),
		artistName: artists[0]?.name ?? undefined,
		allArtists: normalizeArtistNames(artists),
		durationMilis: durationMs,
		durationMs,
		playCount: 'N/A',
		popularity: null,
		releaseDate: null,
		addedAt: firstNonempty(row.addedAt) ?? null,
		explicit,
		trackNumber,
		discNumber,
		track: {
			album: {
				id: album?.uri ? album.uri.split(':')[2] : null,
				name: album?.name ?? undefined,
			},
			name,
			duration_ms: durationMs,
			id: uri,
			explicit,
			trackNumber,
			discNumber,
		},
	} satisfies ActionTrack
}

export function createLocalFilesSource(
	readTracks: () => Promise<TrackSourceRows | null | undefined>,
	notify: SourceNotify
) {
	return async function getLocalFilesTracks(options?: SourceLoadOptions) {
		if (options?.isCancelled()) return []
		try {
			const items = await readTracks()
			if (options?.isCancelled()) return []
			if (!isArray(items)) throw new Error('Failed to fetch local files data.')
			return items.filter(hasSourceUri).map(formatLocalTrack)
		} catch (error) {
			if (options?.isCancelled()) return []
			console.error('Error fetching local files:', error)
			notify('Failed to fetch local files.', true)
			return []
		}
	}
}
