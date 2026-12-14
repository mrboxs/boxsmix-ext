import { firstNonempty } from '../track-format.ts'
import type { DynamicRunDependencies } from './dependencies.ts'
import type { DynamicFilters, DynamicTrack, FilterValue } from './types.ts'

function parseNumber(value: FilterValue | undefined) {
	return Number.parseInt(String(value ?? ''), 10)
}
function parseFilterDate(
	val: FilterValue | undefined,
	isMax: boolean,
	isLocal: boolean
) {
	if (!val) return null
	const cleanVal = val.toString().trim().replace(/\//g, '-')

	let y, m, d
	if (/^\d{4}$/.test(cleanVal)) {
		y = parseInt(cleanVal)
		m = isMax ? 11 : 0
		d = isMax ? 31 : 1
	} else if (/^\d{4}-\d{1,2}$/.test(cleanVal)) {
		const parts = cleanVal.split('-')
		y = parseInt(parts[0])
		m = parseInt(parts[1]) - 1
		if (isMax) {
			m += 1
			d = 0
		} else {
			d = 1
		}
	} else if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(cleanVal)) {
		const parts = cleanVal.split('-')
		y = parseInt(parts[0])
		m = parseInt(parts[1]) - 1
		d = parseInt(parts[2])
	} else {
		const parsed = new Date(val)
		if (isNaN(parsed.getTime())) return null
		const isISO = /^\d{4}-\d{2}-\d{2}/.test(String(val))
		if (isISO) {
			y = parsed.getUTCFullYear()
			m = parsed.getUTCMonth()
			d = parsed.getUTCDate()
		} else {
			y = parsed.getFullYear()
			m = parsed.getMonth()
			d = parsed.getDate()
		}
	}

	if (isLocal) {
		return isMax
			? new Date(y, m, d, 23, 59, 59, 999).getTime()
			: new Date(y, m, d, 0, 0, 0, 0).getTime()
	}
	return isMax
		? Date.UTC(y, m, d, 23, 59, 59, 999)
		: Date.UTC(y, m, d, 0, 0, 0, 0)
}

export async function applyJobFilters(
	filteredTracks: Array<DynamicTrack>,
	filters: DynamicFilters,
	{ metadata, genres, sources, escapeRegExp }: DynamicRunDependencies
) {
	const { getLikedSongs } = sources
	const {
		fetchCoreMetadataBatch,
		getLikedIsrcsSet,
		enrichTracksWithPlayCounts,
		getAllFollowedArtists,
		fetchPopularity,
		getReleaseDates,
		getBatchTrackStats,
	} = metadata
	const {
		getGenreFilterSources,
		getCachedGenreMapping,
		fetchAllTrackGenres,
		buildGenreFilterTrackMap,
		filterTracksByGenres,
	} = genres
	const likedFilterMode =
		firstNonempty(filters.likedFilter) ??
		(filters.excludeLiked ? 'exclude' : 'all')

	if (likedFilterMode !== 'all') {
		const likedSongs = await getLikedSongs()
		const likedSongUris = new Set<string>(likedSongs.map((s) => s.uri))

		const trackUris = filteredTracks.map((t) => t.uri)
		const fetchedMetaMap = new Map<string, { isrc?: string | null }>()
		for (let i = 0; i < trackUris.length; i += 1000) {
			const batch = trackUris.slice(i, i + 1000)
			try {
				const res = await fetchCoreMetadataBatch(batch)
				res.forEach((val, key) => fetchedMetaMap.set(key, val))
			} catch {
				/* URI membership is still known when the ISRC fetch fails. */
			}
		}

		const likedIsrcSet = await getLikedIsrcsSet(likedSongs)

		filteredTracks = filteredTracks.filter((track) => {
			let isLiked = likedSongUris.has(track.uri)
			if (!isLiked) {
				const isrc = firstNonempty(
					fetchedMetaMap.get(track.uri)?.isrc,
					track.track?.external_ids?.isrc
				)
				if (isrc && likedIsrcSet.has(isrc)) isLiked = true
			}
			if (likedFilterMode === 'exclude') return !isLiked
			if (likedFilterMode === 'require') return isLiked
			return true
		})
	}

	if (
		filters.minPlayCount ||
		(filters.maxPlayCount !== undefined &&
			filters.maxPlayCount !== null &&
			filters.maxPlayCount !== '')
	) {
		const tracksWithPlaycounts =
			await enrichTracksWithPlayCounts(filteredTracks)
		filteredTracks = tracksWithPlaycounts.filter((t) => {
			const playCount = parseNumber(t.playCount)
			if (isNaN(playCount)) return true
			if (
				filters.minPlayCount &&
				playCount < parseNumber(filters.minPlayCount)
			) {
				return false
			}
			if (
				filters.maxPlayCount &&
				playCount > parseNumber(filters.maxPlayCount)
			) {
				return false
			}
			return true
		})
	}

	const followedFilterMode = firstNonempty(filters.followedFilter) ?? 'all'
	if (followedFilterMode !== 'all') {
		const followedArtists = await getAllFollowedArtists()
		const followedArtistIds = new Set<string>(followedArtists.map((a) => a.id))

		filteredTracks = filteredTracks.filter((track) => {
			let trackArtistIds: Array<string> = []
			if (track.artistUris && Array.isArray(track.artistUris)) {
				trackArtistIds = track.artistUris.flatMap(
					(uri) => uri?.split(':')[2] ?? []
				)
			} else if (track.artists && Array.isArray(track.artists)) {
				trackArtistIds = track.artists.flatMap(
					(artist) => firstNonempty(artist.id, artist.uri?.split(':')[2]) ?? []
				)
			}

			if (trackArtistIds.length === 0) return followedFilterMode === 'exclude'

			const isAnyFollowed = trackArtistIds.some((id) =>
				followedArtistIds.has(id)
			)
			if (followedFilterMode === 'require') return isAnyFollowed
			if (followedFilterMode === 'exclude') return !isAnyFollowed
			return true
		})
	}

	if (filters.minDuration || filters.maxDuration) {
		filteredTracks = filteredTracks.filter((t) => {
			const durSec =
				(firstNonempty(t.durationMs, t.durationMilis, t.track?.duration_ms) ??
					0) / 1000
			if (filters.minDuration && durSec < parseNumber(filters.minDuration)) {
				return false
			}
			if (filters.maxDuration && durSec > parseNumber(filters.maxDuration)) {
				return false
			}
			return true
		})
	}

	if (filters.minAddedDate || filters.maxAddedDate || filters.addedWithinDays) {
		const minMs = parseFilterDate(filters.minAddedDate, false, true)
		const maxMs = parseFilterDate(filters.maxAddedDate, true, true)

		filteredTracks = filteredTracks.filter((t) => {
			if (!t.addedAt) return false
			const addedMs = new Date(t.addedAt).getTime()
			if (isNaN(addedMs)) return false

			if (minMs !== null && addedMs < minMs) return false
			if (maxMs !== null && addedMs > maxMs) return false

			if (filters.addedWithinDays) {
				const daysSinceAdded = (Date.now() - addedMs) / (1000 * 60 * 60 * 24)
				if (Math.floor(daysSinceAdded) > parseNumber(filters.addedWithinDays)) {
					return false
				}
			}
			return true
		})
	}

	if (
		filters.minPopularity ||
		filters.maxPopularity ||
		filters.minYear ||
		filters.maxYear ||
		filters.releasedWithinDays
	) {
		const skipNetworkForIds = new Set<string>()
		if (!filters.minPopularity && !filters.maxPopularity) {
			filteredTracks.forEach((t) => {
				const id = firstNonempty(t.trackId, t.uri.split(':')[2])
				if (id) skipNetworkForIds.add(id)
			})
		}

		let metaTracks = await fetchPopularity(filteredTracks, skipNetworkForIds)

		if (filters.minYear || filters.maxYear || filters.releasedWithinDays) {
			metaTracks = await getReleaseDates(metaTracks)
		}

		filteredTracks = metaTracks.filter((t) => {
			if (filters.minPopularity || filters.maxPopularity) {
				const pop = t.popularity ?? 0
				if (filters.minPopularity && pop < parseNumber(filters.minPopularity)) {
					return false
				}
				if (filters.maxPopularity && pop > parseNumber(filters.maxPopularity)) {
					return false
				}
			}
			if (filters.minYear || filters.maxYear || filters.releasedWithinDays) {
				if (!t.releaseDate) return false
				const dateObj = new Date(t.releaseDate)
				const releaseMs = dateObj.getTime()
				if (isNaN(releaseMs)) return false

				if (filters.minYear || filters.maxYear) {
					const minMs = parseFilterDate(filters.minYear, false, false)
					const maxMs = parseFilterDate(filters.maxYear, true, false)

					if (minMs !== null && releaseMs < minMs) return false
					if (maxMs !== null && releaseMs > maxMs) return false
				}

				if (filters.releasedWithinDays) {
					const daysSinceRelease =
						(Date.now() - releaseMs) / (1000 * 60 * 60 * 24)
					if (
						Math.floor(daysSinceRelease) >
						parseNumber(filters.releasedWithinDays)
					) {
						return false
					}
				}
			}
			return true
		})
	}

	const hasAudioFilters = [
		filters.minTempo,
		filters.maxTempo,
		filters.minEnergy,
		filters.maxEnergy,
		filters.minDanceability,
		filters.maxDanceability,
		filters.minValence,
		filters.maxValence,
	].some(Boolean)
	if (hasAudioFilters) {
		const trackIds = filteredTracks.flatMap(
			(t) => firstNonempty(t.trackId, t.uri.split(':')[2]) ?? []
		)
		const allStats = await getBatchTrackStats(trackIds)

		filteredTracks = filteredTracks.filter((t) => {
			const tid = firstNonempty(t.trackId, t.uri.split(':')[2])
			const stats = tid ? allStats[tid] : undefined
			if (!stats) return false

			if (
				filters.minTempo &&
				Number(stats.tempo) < parseNumber(filters.minTempo)
			) {
				return false
			}
			if (
				filters.maxTempo &&
				Number(stats.tempo) > parseNumber(filters.maxTempo)
			) {
				return false
			}

			if (
				filters.minEnergy &&
				Number(stats.energy) < parseNumber(filters.minEnergy)
			) {
				return false
			}
			if (
				filters.maxEnergy &&
				Number(stats.energy) > parseNumber(filters.maxEnergy)
			) {
				return false
			}

			if (
				filters.minDanceability &&
				Number(stats.danceability) < parseNumber(filters.minDanceability)
			) {
				return false
			}
			if (
				filters.maxDanceability &&
				Number(stats.danceability) > parseNumber(filters.maxDanceability)
			) {
				return false
			}

			if (
				filters.minValence &&
				Number(stats.valence) < parseNumber(filters.minValence)
			) {
				return false
			}
			if (
				filters.maxValence &&
				Number(stats.valence) > parseNumber(filters.maxValence)
			) {
				return false
			}

			return true
		})
	}

	if (
		filters.maxPlayCount !== undefined &&
		filters.maxPlayCount !== null &&
		filters.maxPlayCount !== ''
	) {
		const maxPlays = parseNumber(filters.maxPlayCount)
		if (!isNaN(maxPlays)) {
			const tracksWithPlaycounts =
				await enrichTracksWithPlayCounts(filteredTracks)
			filteredTracks = tracksWithPlaycounts.filter((t) => {
				const playCount = parseNumber(t.playCount)
				return isNaN(playCount) || playCount <= maxPlays
			})
		}
	}

	if (
		filters.keywordFilterEnabled &&
		(filters.titleAlbumKeywords?.length || filters.artistKeywords?.length)
	) {
		const {
			keepMatchingMode,
			filterTitle,
			filterAlbum,
			filterArtist,
			matchWholeWord,
			titleAlbumKeywords = [],
			artistKeywords = [],
		} = filters

		const effectiveTitleAlbumKeywords =
			filterTitle || filterAlbum ? titleAlbumKeywords : []
		const effectiveArtistKeywords = filterArtist ? artistKeywords : []

		filteredTracks = filteredTracks.filter((track) => {
			const trackTitle = firstNonempty(track.songTitle, track.name) ?? ''
			const trackAlbum = track.albumName ?? ''
			const trackArtists = track.allArtists ?? ''

			const hasTitleAlbumKeywords = effectiveTitleAlbumKeywords.length > 0
			const hasArtistKeywords = effectiveArtistKeywords.length > 0

			if (!hasTitleAlbumKeywords && !hasArtistKeywords) return true

			const titleAlbumMatch =
				hasTitleAlbumKeywords &&
				effectiveTitleAlbumKeywords.some((keyword) => {
					const regex = matchWholeWord
						? new RegExp(`\\b${escapeRegExp(keyword)}\\b`, 'i')
						: new RegExp(escapeRegExp(keyword), 'i')
					return (
						(filterTitle === true && regex.test(trackTitle)) ||
						(filterAlbum === true && regex.test(trackAlbum))
					)
				})

			const artistMatch =
				hasArtistKeywords &&
				effectiveArtistKeywords.some((keyword) => {
					const regex = matchWholeWord
						? new RegExp(`\\b${escapeRegExp(keyword)}\\b`, 'i')
						: new RegExp(escapeRegExp(keyword), 'i')
					return regex.test(trackArtists)
				})

			if (keepMatchingMode) {
				const titleAlbumCondition = hasTitleAlbumKeywords
					? titleAlbumMatch
					: true
				const artistCondition = hasArtistKeywords ? artistMatch : true
				return titleAlbumCondition && artistCondition
			}
			const isExcluded =
				(hasTitleAlbumKeywords && titleAlbumMatch) ||
				(hasArtistKeywords && artistMatch)
			return !isExcluded
		})
	}

	if (
		filters.genreFilterSettings &&
		(filters.genreFilterSettings.selectedGenres?.length ||
			filters.genreFilterSettings.excludedGenres?.length)
	) {
		const {
			selectedGenres,
			excludedGenres,
			matchAllGenres: jobMatchAll,
			groupGenres: jobGroupGenres = true,
			filterNoise: jobFilterNoise = true,
		} = filters.genreFilterSettings
		const gfSources = getGenreFilterSources()

		const { rawTrackGenres } = await fetchAllTrackGenres(
			filteredTracks,
			() => undefined,
			null,
			gfSources
		)

		const jobTrackGenreMap = buildGenreFilterTrackMap(
			filteredTracks,
			rawTrackGenres,
			gfSources,
			jobGroupGenres,
			jobFilterNoise,
			getCachedGenreMapping()
		)

		filteredTracks = filterTracksByGenres(
			filteredTracks,
			selectedGenres ?? [],
			excludedGenres ?? [],
			jobTrackGenreMap,
			jobMatchAll
		)
	}

	return filteredTracks
}
