import { firstNonempty } from '../track-format.ts'
import type { SortDependencies } from './dependencies.ts'
import { GROUPING_SORT_TYPES, RELEASE_FILTER_TYPES } from './sort-types.ts'
import type { ActionTrack, SetProgress } from './types.ts'

type Tracks = Array<ActionTrack>
export type SortResult = {
	tracks: Tracks
	removed: Tracks
	missingDataCount?: number
}

function inOriginalOrder(sorted: Tracks, original: Tracks) {
	const indexByUid = new Map<string, number>()
	const indexByUri = new Map<string, number>()
	original.forEach(({ uri, uid }, index) => {
		if (uid) indexByUid.set(uid, index)
		if (!indexByUri.has(uri)) indexByUri.set(uri, index)
	})
	const indexOf = ({ uid, uri }: ActionTrack) =>
		(uid ? indexByUid.get(uid) : undefined) ?? indexByUri.get(uri) ?? 0
	return sorted.toSorted((a, b) => indexOf(a) - indexOf(b))
}

function onePerArtist(tracks: Tracks) {
	const best = new Map<string, ActionTrack>()
	const artistKey = (track: ActionTrack) =>
		(
			firstNonempty(track.artists?.[0]?.name, track.artistName) ??
			'Unknown Artist'
		)
			.toLowerCase()
			.trim()
	const score = (track: ActionTrack) =>
		track.playCount !== 'N/A' && track.playCount != null
			? Number(track.playCount)
			: (firstNonempty(track.popularity) ?? 0)
	for (const track of tracks) {
		const key = artistKey(track)
		const prior = best.get(key)
		if (!prior || score(track) > score(prior)) best.set(key, track)
	}
	const removed = tracks.flatMap((track) => {
		const kept = best.get(artistKey(track))
		return kept === track ? [] : [{ ...track, _keptTrack: kept }]
	})
	return { tracks: [...best.values()], removed }
}

function filterReleases(sortType: string, tracks: Tracks) {
	return tracks.filter((track) => {
		const type = (
			firstNonempty(track.albumType, track.track?.album?.album_type) ?? ''
		).toLowerCase()
		const albumName = (
			firstNonempty(track.albumName, track.track?.album?.name) ?? ''
		).toLowerCase()
		const artist = (
			firstNonempty(track.artistName, track.artists?.[0]?.name) ?? ''
		).toLowerCase()
		const compilation =
			type === 'compilation' || artist.includes('various artists')
		const namedEp = /\bep\b/i.test(albumName)
		const ep =
			type === 'ep' || ((type === 'album' || type === 'single') && namedEp)
		switch (sortType) {
			case 'filterSingles':
				return type === 'single'
			case 'filterEPs':
				return type === 'ep' || (type !== 'compilation' && namedEp)
			case 'filterSinglesEPs':
				return (
					type === 'single' ||
					type === 'ep' ||
					(type !== 'compilation' && namedEp)
				)
			case 'filterCompilations':
				return compilation
			case 'filterAlbums':
				return type === 'album' && !namedEp && !compilation
			case 'filterAlbumsCompilations':
				return (type === 'album' || compilation) && !namedEp
			case 'filterAlbumsEPsCompilations':
				return type === 'album' || ep || compilation
			case 'filterAlbumsEPsSingles':
				return (type === 'album' || type === 'single' || ep) && !compilation
			case 'filterAlbumsEPs':
				return (type === 'album' || ep) && !compilation
			default:
				return true
		}
	})
}

async function filterLikedTracks(
	sortType: string,
	tracks: Tracks,
	ascending: boolean,
	original: Tracks,
	deps: SortDependencies,
	progress: SetProgress
) {
	progress('Checking...')
	const liked = await deps.sources.getLikedSongs()
	const likedUris = new Set(liked.map(({ uri }) => uri))
	progress('ISRCs...')
	const isrcs = new Map<string, string>()
	const uris = tracks.map(({ uri }) => uri)
	for (let offset = 0; offset < uris.length; offset += 500) {
		try {
			const metadata = await deps.metadata.fetchCoreMetadataBatch(
				uris.slice(offset, offset + 500)
			)
			for (const [uri, { isrc }] of metadata) if (isrc) isrcs.set(uri, isrc)
		} catch {
			// Liked URI and previously fetched ISRC lookups still work.
		}
		progress(`ISRCs ${Math.floor((offset / uris.length) * 100)}%`)
	}
	const likedIsrcs = await deps.metadata.getLikedIsrcsSet(liked, progress)
	const isLiked = (track: ActionTrack) => {
		const isrc = firstNonempty(
			isrcs.get(track.uri),
			track.track?.external_ids?.isrc
		)
		return likedUris.has(track.uri) || Boolean(isrc && likedIsrcs.has(isrc))
	}
	const ordered = inOriginalOrder([...tracks], original)
	if (sortType === 'sortByLiked') {
		return ordered.toSorted(
			(a, b) => (Number(isLiked(a)) - Number(isLiked(b))) * (ascending ? 1 : -1)
		)
	}
	return ordered.filter(
		(track) => isLiked(track) === (sortType === 'keepLiked')
	)
}

async function excludePlaylistTracks(
	tracks: Tracks,
	original: Tracks,
	deps: SortDependencies,
	progress: SetProgress,
	showWarnings: boolean
) {
	const { sources, ui, metadata } = deps
	progress('Select...')
	const exclusionSources = await ui.selectExclusionSources()
	if (exclusionSources.length === 0) return null
	const hasLocalSource = exclusionSources.some(({ uri }) =>
		sources.isLocalFilesPage(uri)
	)
	progress('Fetching...')
	let excluded: Tracks
	try {
		const rows = await Promise.all(
			exclusionSources.map(async ({ uri, type }) => {
				if (sources.uri.isPlaylistV1OrV2(uri)) {
					return sources.getPlaylistTracks(uri.split(':').at(-1) ?? '')
				}
				if (sources.uri.isAlbum(uri)) {
					return sources.getAlbumTracks(uri.split(':')[2])
				}
				if (sources.isLikedSongsPage(uri)) return sources.getLikedSongs()
				if (sources.isLocalFilesPage(uri)) return sources.getLocalFilesTracks()
				if (
					type === 'folder' ||
					uri.includes('start-group') ||
					uri.includes(':folder:')
				) {
					return sources.getTracksFromFolder(uri)
				}
				return []
			})
		)
		excluded = rows.flat()
	} catch {
		ui.notify('Failed to fetch exclusion playlists.', true)
		return null
	}
	progress('Processing...')
	if (excluded.some(({ uri }) => sources.uri.isLocal(uri))) {
		const converted = await deps.convertLocalTracks(excluded, progress)
		if (converted.unconvertedCount > 0 && showWarnings) {
			ui.notify(
				`${converted.unconvertedCount} local tracks in exclusion source not found on Spotify.`,
				'warning'
			)
		}
		excluded = converted.convertedTracks
	}
	const enriched = await metadata.enrichPlayCounts(excluded, (percent) =>
		progress(`Enriching ${Math.floor(percent)}%`)
	)
	const marked = enriched.map((track) => ({
		...track,
		_isExclusion: true,
		popularity: 1000,
		durationMs:
			firstNonempty(
				track.durationMs,
				track.durationMilis,
				track.track?.duration_ms
			) ?? 0,
	}))
	const sourceTracks = hasLocalSource
		? tracks.filter(({ uri }) => !sources.uri.isLocal(uri))
		: tracks
	const result = await deps.sorting.deduplicateTracks(
		[...marked, ...sourceTracks],
		true,
		false,
		() => progress('Comparing...'),
		'excludeByPlaylist'
	)
	const sorted = inOriginalOrder(
		result.unique.filter((track) => !track._isExclusion),
		original
	)
	if (sorted.length === tracks.length) {
		ui.notify('No matches found in the excluded playlists.')
		return null
	}
	return {
		tracks: sorted,
		removed: result.removed.filter((track) => !track._isExclusion),
	}
}

export async function runTrackFilter(
	sortType: string,
	result: SortResult,
	original: Tracks,
	ascending: boolean,
	deps: SortDependencies,
	progress: SetProgress,
	showWarnings: boolean
): Promise<SortResult | null> {
	const { tracks, removed } = result
	if (sortType === 'filterOnePerArtist') {
		const filtered = onePerArtist(tracks)
		const allRemoved = [...removed, ...filtered.removed]
		if (allRemoved.length === 0) {
			deps.ui.notify(
				'No multiple tracks by the same artist or duplicates found.'
			)
			return null
		}
		return {
			tracks: inOriginalOrder(filtered.tracks, original),
			removed: allRemoved,
		}
	}
	if (
		sortType === 'filterLiked' ||
		sortType === 'keepLiked' ||
		sortType === 'sortByLiked'
	) {
		return {
			tracks: await filterLikedTracks(
				sortType,
				tracks,
				ascending,
				original,
				deps,
				progress
			),
			removed,
		}
	}
	if (RELEASE_FILTER_TYPES.has(sortType)) {
		const filtered = filterReleases(sortType, tracks)
		if (ascending && GROUPING_SORT_TYPES.has(sortType)) {
			return {
				tracks: filtered.toSorted(
					(a, b) =>
						(a.albumName ?? '')
							.toLowerCase()
							.localeCompare((b.albumName ?? '').toLowerCase()) ||
						Number(firstNonempty(a.discNumber) ?? 1) -
							Number(firstNonempty(b.discNumber) ?? 1) ||
						Number(firstNonempty(a.trackNumber) ?? 0) -
							Number(firstNonempty(b.trackNumber) ?? 0)
				),
				removed,
			}
		}
		return { tracks: inOriginalOrder(filtered, original), removed }
	}
	if (sortType === 'removeTrashed') {
		const { songs, artists } = deps.settings.readTrash()
		const filtered = tracks.filter(
			(track) =>
				!songs[track.uri] &&
				!track.artistUris?.some((uri) => uri && artists[uri])
		)
		if (filtered.length === tracks.length) {
			deps.ui.notify('No trashed songs found in this list.')
			return null
		}
		return { tracks: filtered, removed }
	}
	if (sortType === 'excludeByPlaylist') {
		return excludePlaylistTracks(tracks, original, deps, progress, showWarnings)
	}
	if (
		sortType === 'filterFollowedMain' ||
		sortType === 'filterFollowedAny' ||
		sortType === 'removeFollowed'
	) {
		progress('Fetching...')
		let followed: Set<string>
		try {
			followed = new Set(
				(await deps.metadata.getAllFollowedArtists()).map(({ id }) => id)
			)
		} catch (error) {
			console.error('Failed to fetch followed artists', error)
			deps.ui.notify('Could not fetch followed artists list.', true)
			return null
		}
		progress('Filtering...')
		const filtered = tracks.filter((track) => {
			const ids =
				track.artistUris?.map((uri) => uri?.split(':')[2]) ??
				track.artists
					?.map(({ id, uri }) => firstNonempty(id, uri?.split(':')[2]))
					.filter(Boolean) ??
				[]
			const has = (id: string | null | undefined) =>
				Boolean(id && followed.has(id))
			if (sortType === 'filterFollowedMain') return has(ids[0])
			if (sortType === 'filterFollowedAny') return ids.some(has)
			return !ids.some(has)
		})
		return { tracks: inOriginalOrder(filtered, original), removed }
	}
	return { tracks: [], removed }
}
