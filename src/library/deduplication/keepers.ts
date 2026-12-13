import { getNormalizedTitle } from '../metadata/track-title.ts'
import { firstNonempty } from '../track-format.ts'
import type { DeduplicationTrack } from './types.ts'

type SortType = string | null
type Track = DeduplicationTrack

const alternateVersion =
	/(?:[([\-—–\u2010-\u2015\u2212]\s*.*?\b(instrumental|acoustic|live(\s+(at|in|from|on))?|karaoke|demo|a\s*cappella|acapella|sped\s*up|slowed|remix|mashup|commentary|orchestral|stripped)\b|\b(live\s+(at|in|from|on)|acoustic\s+(version|mix)|instrumental\s+(version|mix)|sped\s*up\s+version)\b)/i
const soundtrack =
	/\b(soundtrack|ost|motion picture|music from|original score)\b/i
const anniversarySuffix =
	/\s+\d{1,2}(?:th|nd|rd|st)?\s+(?:anniversary|deluxe|super deluxe)(?:\s+edition)?$/i
const anniversaryNumberSuffix = /\s+(10|15|20|25|30|35|40|45|50)$/
const editionSuffix =
	/\s*(?:[([\-:\u2010-\u2015\u2212]\s*.*?(deluxe|expanded|anniversary|special|bonus|tour|definitive|complete|remaster|international|gold|platinum|diamond|scary hours|edition|version|commentary)\b.*|(?:\s+(deluxe|deluxe edition|scary hours edition|bonus tracks|extended version)\b.*))$/i

function baseAlbumName(name: string) {
	return getNormalizedTitle(
		name
			.trim()
			.replace(anniversarySuffix, '')
			.replace(anniversaryNumberSuffix, '')
			.replace(editionSuffix, '')
			.replace(anniversarySuffix, '')
			.replace(anniversaryNumberSuffix, '')
			.replace(/\s*\+$/, '')
	)
}

export function isChronologicalSort(sortType: SortType) {
	return (
		sortType === 'releaseDate' ||
		sortType === 'trueReleaseDate' ||
		sortType === 'artistReleaseDate' ||
		sortType === 'analyzeCurrentView'
	)
}

function canPlay(track: Track) {
	return (
		track.isPlayable !== false &&
		track.is_playable !== false &&
		track.track?.isPlayable !== false &&
		track.track?.is_playable !== false
	)
}

function isCompilation(track: Track, type: string) {
	return (
		type === 'compilation' ||
		type === 'appears_on' ||
		Boolean(track._isAppearsOn) ||
		(firstNonempty(track.allArtists) ?? '')
			.toLowerCase()
			.includes('various artists')
	)
}

function isExplicit(track: Track) {
	return Number(Boolean(track.explicit) || Boolean(track.track?.explicit))
}

function getAlbumName(track: Track) {
	return (
		firstNonempty(
			track._originalAlbumName,
			track.trueAlbumName,
			track.albumName,
			track.track?.album?.name
		) ?? ''
	)
}

function getReleaseTime(date: Track['releaseDate']) {
	return date ? new Date(date).getTime() : Infinity
}

function releaseTime(track: Track) {
	return getReleaseTime(firstNonempty(track.trueReleaseDate, track.releaseDate))
}

function getAlbumRank(
	type: string,
	compilation: boolean,
	genericCompilation: boolean
) {
	if (genericCompilation) return 5
	if (compilation) return 4
	if (type === 'ep') return 2
	if (type === 'album') return 1
	return 3
}

function prefersType(sortType: SortType, type: string, compilation: boolean) {
	switch (sortType) {
		case 'filterSingles':
			return type === 'single'
		case 'filterSinglesEPs':
			return type === 'single' || type === 'ep'
		case 'filterEPs':
			return type === 'ep'
		case 'filterCompilations':
			return compilation
		case null:
		default:
			return false
	}
}

function getArtistAlbumType(track: Track) {
	return (
		firstNonempty(track.album_type, track.albumType) ?? 'album'
	).toLowerCase()
}

function getEffectivePopularity(tracks: ReadonlyArray<Track>) {
	const popularity: Array<number> = []
	for (const track of tracks) {
		if (track.popularity && track.popularity > 0) {
			popularity.push(track.popularity)
		}
	}
	popularity.sort((a, b) => a - b)
	const mid = Math.floor(popularity.length / 2)
	const median =
		popularity.length === 0
			? 0
			: popularity.length % 2
				? popularity[mid]
				: (popularity[mid - 1] + popularity[mid]) / 2
	const relevanceThreshold = Math.max(10, median * 0.75)
	const albumCounts = new Map<string, number>()

	for (const track of tracks) {
		if (isCompilation(track, getArtistAlbumType(track))) continue
		const albumId = firstNonempty(
			track.albumId,
			track.track?.album?.id,
			track.albumName
		)
		if (albumId && track.popularity && track.popularity >= relevanceThreshold) {
			albumCounts.set(albumId, (albumCounts.get(albumId) ?? 0) + 1)
		}
	}

	const effectivePopularity = new Map<string, number>()
	for (const track of tracks) {
		const albumId = firstNonempty(
			track.albumId,
			track.track?.album?.id,
			track.albumName
		)
		const strength = albumId ? Math.min(15, albumCounts.get(albumId) ?? 0) : 0
		const type = getArtistAlbumType(track)
		const compilation = isCompilation(track, type)
		const albumBonus = compilation
			? 0
			: type === 'album'
				? strength
				: Math.min(strength, 3)
		const compilationPenalty = compilation ? -15 : 0
		effectivePopularity.set(
			track.uri,
			(firstNonempty(track.popularity) ?? 0) + albumBonus + compilationPenalty
		)
	}
	return effectivePopularity
}

function compareArtistAlbumEditions(
	a: Track,
	b: Track,
	albumA: string,
	albumB: string,
	popA: number,
	popB: number
) {
	const originalTimeA = getReleaseTime(
		firstNonempty(a._originalReleaseDate, a.releaseDate)
	)
	const originalTimeB = getReleaseTime(
		firstNonempty(b._originalReleaseDate, b.releaseDate)
	)
	if (originalTimeA !== originalTimeB) return originalTimeA - originalTimeB

	const explicit = isExplicit(b) - isExplicit(a)
	if (explicit) return explicit

	const originalAlbumA = firstNonempty(a._originalAlbumName, a.albumName) ?? ''
	const originalAlbumB = firstNonempty(b._originalAlbumName, b.albumName) ?? ''
	const supplementalEdition =
		/(commentary|instrumental|a cappella|acapella|karaoke)/i
	const edition =
		Number(supplementalEdition.test(originalAlbumA)) -
		Number(supplementalEdition.test(originalAlbumB))
	if (edition) return edition
	if (originalAlbumA.length !== originalAlbumB.length) {
		return originalAlbumB.length - originalAlbumA.length
	}
	if (albumA.length !== albumB.length) return albumB.length - albumA.length
	if (popB !== popA) return popB - popA
}

export function createDuplicateRanking(getLikedRank: (track: Track) => number) {
	function compareDuplicateKeepers(
		a: Track | null | undefined,
		b: Track | null | undefined,
		sortType: SortType = null
	) {
		if (a === b || (!a && !b)) return 0
		if (!a) return 1
		if (!b) return -1

		if (sortType === 'excludeByPlaylist') {
			const exclusion =
				Number(Boolean(b._isExclusion)) - Number(Boolean(a._isExclusion))
			if (exclusion) return exclusion
		}
		const uriA = firstNonempty(a.uri) ?? ''
		const uriB = firstNonempty(b.uri) ?? ''
		if (
			uriA &&
			uriA === uriB &&
			a._instanceId &&
			a._instanceId === b._instanceId
		) {
			return 0
		}

		const playable = Number(canPlay(b)) - Number(canPlay(a))
		if (playable) return playable

		const local =
			Number(uriA.startsWith('spotify:local:')) -
			Number(uriB.startsWith('spotify:local:'))
		if (local) return local

		const alternate =
			Number(
				alternateVersion.test(
					firstNonempty(a.songTitle, a.name, a.track?.name) ?? ''
				)
			) -
			Number(
				alternateVersion.test(
					firstNonempty(b.songTitle, b.name, b.track?.name) ?? ''
				)
			)
		if (alternate) return alternate

		const likedA = getLikedRank(a)
		const likedB = getLikedRank(b)
		if (likedA !== likedB) return likedB - likedA

		const explicit = isExplicit(b) - isExplicit(a)
		if (explicit) return explicit

		const typeA = (
			firstNonempty(a.albumType, a.album_type, a.track?.album?.album_type) ??
			'album'
		).toLowerCase()
		const typeB = (
			firstNonempty(b.albumType, b.album_type, b.track?.album?.album_type) ??
			'album'
		).toLowerCase()
		const albumA = getAlbumName(a)
		const albumB = getAlbumName(b)
		const compilationA = isCompilation(a, typeA)
		const compilationB = isCompilation(b, typeB)
		const preferred =
			Number(prefersType(sortType, typeB, compilationB)) -
			Number(prefersType(sortType, typeA, compilationA))
		if (preferred) return preferred

		const genericA = compilationA && !soundtrack.test(albumA)
		const genericB = compilationB && !soundtrack.test(albumB)
		const popA = a.popularity ?? 0
		const popB = b.popularity ?? 0
		const rankA = getAlbumRank(typeA, compilationA, genericA)
		const rankB = getAlbumRank(typeB, compilationB, genericB)

		if (rankA !== rankB) {
			if (rankA < rankB) return popB - popA >= 20 ? 1 : -1
			return popA - popB >= 20 ? -1 : 1
		}

		const baseA = baseAlbumName(albumA)
		const baseB = baseAlbumName(albumB)
		const timeA = releaseTime(a)
		const timeB = releaseTime(b)
		const orderedDates =
			!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB
		if (baseA && baseA === baseB) {
			if (orderedDates) return timeA - timeB
			if (albumA.length !== albumB.length) return albumA.length - albumB.length
		}

		const playsA =
			a.playCount === 'N/A' || a.playCount == null ? -1 : Number(a.playCount)
		const playsB =
			b.playCount === 'N/A' || b.playCount == null ? -1 : Number(b.playCount)
		if (playsA !== playsB && playsA !== -1 && playsB !== -1) {
			return playsB - playsA
		}
		if (popB !== popA) return popB - popA
		if (orderedDates) return timeA - timeB
		if (albumA.length !== albumB.length) return albumA.length - albumB.length
		return uriA.localeCompare(uriB)
	}

	function sortCandidates<T extends Track>(
		tracks: ReadonlyArray<T>,
		artistContext: boolean,
		sortType: SortType
	) {
		const chronological = isChronologicalSort(sortType)
		const effectivePopularity =
			artistContext && !chronological && sortType !== 'popularity'
				? getEffectivePopularity(tracks)
				: null

		const sorted = [...tracks]
		sorted.sort((a, b) => {
			const playable = Number(canPlay(b)) - Number(canPlay(a))
			if (playable) return playable
			if (!artistContext) return compareDuplicateKeepers(a, b, sortType)

			const likedA = getLikedRank(a)
			const likedB = getLikedRank(b)
			if (likedA !== likedB) return likedB - likedA

			const timeA = releaseTime(a)
			const timeB = releaseTime(b)
			const albumA = getAlbumName(a)
			const albumB = getAlbumName(b)
			if (effectivePopularity) {
				const popA = effectivePopularity.get(a.uri) ?? 0
				const popB = effectivePopularity.get(b.uri) ?? 0
				if (popA !== popB) return popB - popA
				const explicit = isExplicit(b) - isExplicit(a)
				if (explicit) return explicit
				if (timeA !== timeB) return timeA - timeB
				if (albumA.length !== albumB.length) {
					return albumA.length - albumB.length
				}
				return a.uri.localeCompare(b.uri)
			}

			const typeA = getArtistAlbumType(a)
			const typeB = getArtistAlbumType(b)
			const compA = isCompilation(a, typeA)
			const compB = isCompilation(b, typeB)
			const popA = firstNonempty(a.popularity) ?? 0
			const popB = firstNonempty(b.popularity) ?? 0
			if (compA !== compB) {
				if (compA) return !chronological && popA - popB >= 15 ? -1 : 1
				return !chronological && popA - popB <= -15 ? 1 : -1
			}
			if (chronological) {
				const album = Number(typeB === 'album') - Number(typeA === 'album')
				if (album) return album
				if (timeA !== timeB) return timeA - timeB

				const baseA = baseAlbumName(albumA)
				if (baseA && baseA === baseAlbumName(albumB)) {
					const edition = compareArtistAlbumEditions(
						a,
						b,
						albumA,
						albumB,
						popA,
						popB
					)
					if (edition !== undefined) return edition
				}
			}
			return compareDuplicateKeepers(a, b, sortType)
		})
		return sorted
	}

	return { compareDuplicateKeepers, sortCandidates }
}
