import { getNormalizedTitle } from '../metadata/track-title.ts'
import { firstNonempty } from '../track-format.ts'
import type { DeduplicationTrack } from './types.ts'

const SAME_ALBUM_DURATION_TOLERANCE_MS = 2500
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000
const alternateAlbum = /(instrumental|a cappella|acapella)/i

type AlbumEdition<Track> = {
	name: string
	id: string | null | undefined
	type: string
	time: number
	date: DeduplicationTrack['releaseDate']
	tracks: Array<Track>
}

type AlbumCluster<Track> = {
	editions: Array<AlbumEdition<Track>>
	trackNames: ReadonlySet<string>
}

function trackNameWithPerformance(name: string | undefined) {
	const lower = (name ?? '').toLowerCase().trim()
	const base = lower.split(/[([\-/:\u2010-\u2015\u2212]/)[0].trim()
	let suffix = ''
	if (lower.includes('remix')) suffix += ' remix'
	if (lower.includes('live')) suffix += ' live'
	if (lower.includes('acoustic')) suffix += ' acoustic'
	if (lower.includes('demo')) suffix += ' demo'
	if (lower.includes('instrumental')) suffix += ' instrumental'
	return base + suffix
}

function groupAlbums<Track extends DeduplicationTrack>(
	tracks: ReadonlyArray<Track>
) {
	const groups = new Map<string, AlbumEdition<Track>>()
	for (const track of tracks) {
		const name = firstNonempty(track.albumName, track.track?.album?.name)
		const id = firstNonempty(track.albumId) ?? track.track?.album?.id
		if (!id && !name) continue

		const key = firstNonempty(id) ?? getNormalizedTitle(name)
		let group = groups.get(key)
		if (!group) {
			group = {
				name: name ?? 'Unknown Album',
				id,
				type: firstNonempty(track.albumType, track.album_type) ?? 'album',
				time: Infinity,
				date: null,
				tracks: [],
			}
			groups.set(key, group)
		}
		group.tracks.push(track)
		const date = firstNonempty(track.trueReleaseDate, track.releaseDate)
		const time = date ? new Date(date).getTime() : Infinity
		if (time < group.time) {
			group.time = time
			group.date = date
		}
	}
	const albums = [...groups.values()]
	albums.sort((a, b) => b.tracks.length - a.tracks.length)
	return albums
}

function clusterEditions<Track extends DeduplicationTrack>(
	editions: ReadonlyArray<AlbumEdition<Track>>
) {
	const clusters: Array<AlbumCluster<Track>> = []
	for (const edition of editions) {
		const trackNames = new Set(
			edition.tracks.map((track) =>
				trackNameWithPerformance(firstNonempty(track.songTitle, track.name))
			)
		)
		const cluster = clusters.find(
			({ editions: [first], trackNames: originalTrackNames }) => {
				if (
					edition.name.toLowerCase().trim() !== first.name.toLowerCase().trim()
				) {
					return false
				}
				if (
					edition.time === Infinity ||
					first.time === Infinity ||
					Math.abs(edition.time - first.time) > ONE_YEAR_MS
				) {
					return false
				}

				let shared = 0
				for (const name of trackNames) {
					if (originalTrackNames.has(name)) shared++
				}
				const trackCount = Math.max(
					originalTrackNames.size,
					edition.tracks.length
				)
				const required =
					trackCount <= 2
						? trackCount
						: Math.max(2, Math.floor(trackCount * 0.6))
				return required > 0 && shared >= required
			}
		)
		if (cluster) cluster.editions.push(edition)
		else clusters.push({ editions: [edition], trackNames })
	}
	return clusters
}

function chooseAlbum<Track>(
	editions: ReadonlyArray<AlbumEdition<Track>>,
	preferEarlier: boolean
) {
	return editions.reduce((a, b) => {
		const alternateA = alternateAlbum.test(a.name)
		const alternateB = alternateAlbum.test(b.name)
		if (alternateA !== alternateB) return alternateA ? b : a
		if (a.name.length !== b.name.length) {
			return a.name.length < b.name.length ? a : b
		}
		if (preferEarlier && a.time !== b.time) return a.time < b.time ? a : b
		return b.tracks.length > a.tracks.length ? b : a
	})
}

function applyAlbum<Track extends DeduplicationTrack>(
	track: Track,
	album: AlbumEdition<Track>,
	date: DeduplicationTrack['releaseDate']
) {
	track._originalAlbumName =
		firstNonempty(
			track._originalAlbumName,
			track.albumName,
			track.track?.album?.name,
			track.trueAlbumName
		) ?? ''
	track._originalReleaseDate =
		firstNonempty(track._originalReleaseDate, track.releaseDate) ??
		track.trueReleaseDate
	track._unifiedAlbumName = album.name
	track.albumName = album.name
	track.trueAlbumName = album.name
	track.albumId = album.id
	track.trueAlbumId = album.id
	track.albumType = album.type
	track.album_type = album.type
	if (date) {
		track._unifiedReleaseDate = date
		track.releaseDate = date
		track.trueReleaseDate = date
	}
	if (track.album) {
		track.album.name = album.name
		track.album.id = album.id
	}
	if (track.track?.album) {
		track.track.album.name = album.name
		track.track.album.id = album.id
		track.track.album.album_type = album.type
	}
}

function unifiedAlbumName(track: DeduplicationTrack) {
	return (
		firstNonempty(
			track._unifiedAlbumName,
			track.trueAlbumName,
			track.albumName,
			track.track?.album?.name
		) ?? ''
	).toLowerCase()
}

export function reconcileArtistAlbums<Track extends DeduplicationTrack>(
	unique: ReadonlyArray<Track>,
	removed: Array<Track>,
	preferEarlier: boolean
) {
	const clusters = clusterEditions(groupAlbums([...unique, ...removed]))
	for (const { editions } of clusters) {
		const album = chooseAlbum(editions, preferEarlier)
		const earliest = editions.reduce((a, b) => (a.time <= b.time ? a : b))
		for (const edition of editions) {
			for (const track of edition.tracks) {
				applyAlbum(track, album, earliest.date)
			}
		}
	}

	const unified: Array<Track> = []
	for (const track of unique) {
		const albumName = unifiedAlbumName(track)
		const title = getNormalizedTitle(firstNonempty(track.songTitle, track.name))
		const keeper = unified.find(
			(existing) =>
				albumName === unifiedAlbumName(existing) &&
				title ===
					getNormalizedTitle(
						firstNonempty(existing.songTitle, existing.name)
					) &&
				Math.abs(Number(track.durationMs) - Number(existing.durationMs)) <=
					SAME_ALBUM_DURATION_TOLERANCE_MS
		)
		if (keeper) {
			track._keptTrack = keeper
			if (!removed.includes(track)) removed.push(track)
		} else {
			unified.push(track)
		}
	}
	return unified
}
