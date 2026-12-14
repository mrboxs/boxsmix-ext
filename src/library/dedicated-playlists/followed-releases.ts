import { wait } from '../effects.ts'
import { firstNonempty } from '../track-format.ts'
import type {
	DedicatedPlaylistDependencies,
	DedicatedTrackSources,
	GeneratorOptions,
	GeneratorResult,
	ReleaseAlbum,
} from './dependencies.ts'
import type { DedicatedPreferences } from './settings.ts'
import type { DedicatedTargets } from './targets.ts'
type ReleaseTrack = {
	uri: string
	name?: string
	duration_ms?: number
	artists: Array<{ id?: string | null; name?: string }>
	albumId: string
	disc_number: number
	track_number: number
	releaseDate: string
	releaseDatePrecision: string | null
	album: {
		id: string
		name: string
		release_date: string
		release_date_precision: string | null
		album_type: string
		total_tracks: number
	}
	trueReleaseDate?: string | null
	trueReleaseDatePrecision?: string
	_earliestGroupDate?: string
	_earliestGroupPrecision?: string
	_effectiveReleaseDate?: string | null
	_effectiveReleasePrecision?: string | null
}

function getRecordingKey(track: ReleaseTrack) {
	const title = track.name
		?.normalize('NFKC')
		.trim()
		.replace(/\s+/g, ' ')
		.toLowerCase()
	const duration = Math.round((track.duration_ms ?? 0) / 1000)
	const artistIds = track.artists.map((artist) => artist.id)
	if (
		!title ||
		!Number.isFinite(duration) ||
		duration <= 0 ||
		artistIds.length === 0 ||
		artistIds.some((id) => !id)
	) {
		return undefined
	}
	return JSON.stringify([
		title,
		duration,
		artistIds.toSorted((a, b) =>
			a === b ? 0 : String(a) < String(b) ? -1 : 1
		),
	])
}

export async function generateFollowedReleasesChronological(
	options: GeneratorOptions,
	deps: Pick<
		DedicatedPlaylistDependencies,
		| 'ui'
		| 'playlists'
		| 'escapeRegExp'
		| 'inferDatePrecision'
		| 'isStrictlyEarlierDate'
		| 'versionPatterns'
	> & {
		tracks: Pick<
			DedicatedTrackSources,
			| 'getAllFollowedArtists'
			| 'getArtistReleases'
			| 'getAlbumTracks'
			| 'processTrueReleaseDates'
		>
	},
	preferences: DedicatedPreferences,
	targets: Pick<DedicatedTargets, 'savePlaylist'>
): Promise<GeneratorResult> {
	const {
		tracks: {
			getAllFollowedArtists,
			getArtistReleases,
			getAlbumTracks,
			processTrueReleaseDates,
		},
		ui: { startProcessing, resetButtons, showNotification, setProgress },
		playlists: { navigateToPlaylist },
		escapeRegExp,
		inferDatePrecision,
		isStrictlyEarlierDate,
		versionPatterns,
	} = deps
	const {
		followedReleasesConfig,
		newReleasesDaysLimit,
		followedReleasesAlbumLimit,
	} = preferences
	const { isHeadless = false } = options
	if (!isHeadless) {
		startProcessing()
	}

	try {
		const updateProgress = (message: string) => {
			if (!isHeadless) setProgress(message)
		}

		updateProgress('Get artists...')

		const followedArtists = await getAllFollowedArtists()
		if (followedArtists.length === 0) {
			throw new Error('You are not following any artists.')
		}

		const filterMode = followedReleasesConfig.artistFilterMode
		const selectedSet = new Set(followedReleasesConfig.selectedArtists)

		const activeArtists = followedArtists.filter((artist) => {
			const isSelected = selectedSet.has(artist.id)
			if (filterMode === 'include') return isSelected
			return !isSelected
		})

		if (activeArtists.length === 0) {
			throw new Error(
				'No artists left after applying your Artist Filter. Please check your settings.'
			)
		}

		const followedArtistIds = new Set<string>(activeArtists.map((a) => a.id))

		const now = new Date()
		const localYear = now.getFullYear()
		const localMonth = now.getMonth()
		const localDate = now.getDate()
		const localDayOfWeek = now.getDay()

		let dateLimit
		let daysDesc = ''

		if (String(newReleasesDaysLimit).startsWith('release-')) {
			const weeks =
				parseInt(String(newReleasesDaysLimit).split('-')[1], 10) || 1
			const daysSinceLastFriday = (localDayOfWeek + 2) % 7
			const totalDaysToSubtract = daysSinceLastFriday + (weeks - 1) * 7
			const targetLocalDate = new Date(
				localYear,
				localMonth,
				localDate - totalDaysToSubtract
			)
			dateLimit = new Date(
				Date.UTC(
					targetLocalDate.getFullYear(),
					targetLocalDate.getMonth(),
					targetLocalDate.getDate(),
					0,
					0,
					0,
					0
				)
			)
			daysDesc =
				weeks === 1 ? 'this release week' : `the last ${weeks} release weeks`
		} else {
			const days = parseInt(String(newReleasesDaysLimit), 10) || 14
			const targetLocalDate = new Date(localYear, localMonth, localDate - days)
			dateLimit = new Date(
				Date.UTC(
					targetLocalDate.getFullYear(),
					targetLocalDate.getMonth(),
					targetLocalDate.getDate(),
					0,
					0,
					0,
					0
				)
			)
			daysDesc = `the last ${days} days`
		}

		const releaseDateMode = followedReleasesConfig.releaseDateMode
		const useTrueReleaseDate =
			releaseDateMode === 'trueFilterSort' || releaseDateMode === 'trueSortOnly'
		const filterByTrueDate = releaseDateMode === 'trueFilterSort'

		const getAlbumReleaseDate = (dateObj: ReleaseAlbum['date']) => {
			if (!dateObj) return null
			if (typeof dateObj === 'string') return dateObj
			if (dateObj.isoString) return dateObj.isoString
			if (dateObj.year) {
				return `${dateObj.year}-${String(firstNonempty(dateObj.month) ?? 1).padStart(2, '0')}-${String(firstNonempty(dateObj.day) ?? 1).padStart(2, '0')}`
			}
			return null
		}

		const getAlbumDatePrecision = (
			dateObj: ReleaseAlbum['date'],
			formattedDate: string | null | undefined
		) => {
			if (dateObj && typeof dateObj === 'object') {
				if (dateObj.precision) return String(dateObj.precision).toLowerCase()
				if (dateObj.isoString) return inferDatePrecision(dateObj.isoString)
				if (dateObj.year) {
					return dateObj.day ? 'day' : dateObj.month ? 'month' : 'year'
				}
			}
			return inferDatePrecision(formattedDate)
		}

		const newReleasesMap = new Map<string, ReleaseAlbum>()

		const BATCH_SIZE = 300
		let compiledFrRegexes: Array<RegExp> = []
		const hasFrKeywords = followedReleasesConfig.keywords.length > 0
		if (hasFrKeywords) {
			compiledFrRegexes = followedReleasesConfig.keywords.map((kw) => {
				return followedReleasesConfig.matchWholeWord
					? new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i')
					: new RegExp(escapeRegExp(kw), 'i')
			})
		}

		for (let i = 0; i < activeArtists.length; i += BATCH_SIZE) {
			const artistBatch = activeArtists.slice(i, i + BATCH_SIZE)
			updateProgress(`Scanning...`)

			const batchPromises = artistBatch.map((artist) => {
				return getArtistReleases(artist.uri).catch((err) => {
					console.warn(`Failed to fetch discography for ${artist.name}`, err)
					return []
				})
			})

			const batchResponses = await Promise.all(batchPromises)

			for (const releases of batchResponses) {
				for (const album of releases) {
					const albumName = album.name
					if (
						hasFrKeywords &&
						followedReleasesConfig.filterMode === 'exclude' &&
						followedReleasesConfig.filterAlbum &&
						albumName
					) {
						const albumMatches = compiledFrRegexes.some((regex) =>
							regex.test(albumName)
						)
						if (albumMatches) continue
					}

					const albumDate = getAlbumReleaseDate(album.date)
					if (albumDate) {
						const releaseDate = new Date(albumDate)
						if (!isNaN(releaseDate.getTime()) && releaseDate >= dateLimit) {
							newReleasesMap.set(album.uri, album)
						}
					}
				}
			}
			await wait(200)
		}

		const allNewReleases = Array.from(newReleasesMap.values())
		if (allNewReleases.length === 0) {
			let errorMsg = `No new releases found in ${daysDesc}.`
			if (hasFrKeywords) {
				errorMsg += ` (Your keyword filters might have excluded them).`
			}
			throw new Error(errorMsg)
		}

		updateProgress(`Get tracks...`)
		const verifiedNewTracks: Array<ReleaseTrack> = []

		const CONCURRENCY = 5
		let processedCount = 0

		for (let i = 0; i < allNewReleases.length; i += CONCURRENCY) {
			const batch = allNewReleases.slice(i, i + CONCURRENCY)
			const results = await Promise.all(
				batch.map(async (albumMeta) => {
					try {
						const albumId = albumMeta.uri.split(':')[2]
						let tracks = await getAlbumTracks(
							albumId,
							getAlbumReleaseDate(albumMeta.date),
							albumMeta.name
						)

						if (!Array.isArray(tracks)) tracks = []
						const albumTotalTracks = tracks.length

						tracks = tracks.filter((t) => {
							const trackArtistIds = (t.artistUris ?? [])
								.map((uri) => uri?.split(':')[2])
								.filter((id): id is string => Boolean(id))
							return trackArtistIds.some((id) => followedArtistIds.has(id))
						})

						tracks = tracks.filter((t) => {
							const trackTitle = firstNonempty(t.name, t.songTitle) ?? ''
							const trackAlbum =
								firstNonempty(t.albumName, albumMeta.name) ?? ''

							if (hasFrKeywords) {
								let matchesKeyword = false
								if (
									followedReleasesConfig.filterTitle &&
									compiledFrRegexes.some((r) => r.test(trackTitle))
								) {
									matchesKeyword = true
								}
								if (
									followedReleasesConfig.filterAlbum &&
									compiledFrRegexes.some((r) => r.test(trackAlbum))
								) {
									matchesKeyword = true
								}

								if (
									followedReleasesConfig.filterMode === 'keep' &&
									!matchesKeyword
								) {
									return false
								}
								if (
									followedReleasesConfig.filterMode === 'exclude' &&
									matchesKeyword
								) {
									return false
								}
							}

							const isLive =
								versionPatterns.live.test(trackTitle) ||
								versionPatterns.live.test(trackAlbum)
							const isRemix =
								versionPatterns.remix.test(trackTitle) ||
								versionPatterns.remix.test(trackAlbum)
							const isAcoustic =
								versionPatterns.acoustic.test(trackTitle) ||
								versionPatterns.acoustic.test(trackAlbum)
							const isInstrumental =
								versionPatterns.instrumental.test(trackTitle) ||
								versionPatterns.instrumental.test(trackAlbum)

							const { live, remix, acoustic, instrumental } =
								followedReleasesConfig.versions

							if (live === 'exclude' && isLive) return false
							if (remix === 'exclude' && isRemix) return false
							if (acoustic === 'exclude' && isAcoustic) return false
							if (instrumental === 'exclude' && isInstrumental) return false

							const onlyReqs = []
							if (live === 'require') onlyReqs.push(isLive)
							if (remix === 'require') onlyReqs.push(isRemix)
							if (acoustic === 'require') onlyReqs.push(isAcoustic)
							if (instrumental === 'require') onlyReqs.push(isInstrumental)

							if (onlyReqs.length > 0 && !onlyReqs.some(Boolean)) {
								return false
							}

							return true
						})

						if (!useTrueReleaseDate && followedReleasesAlbumLimit !== 'all') {
							const limit = parseInt(followedReleasesAlbumLimit, 10)
							if (!isNaN(limit)) tracks = tracks.slice(0, limit)
						}

						return tracks.map((t) => ({
							track: t,
							albumMeta: albumMeta,
							albumTotalTracks,
						}))
					} catch {
						return []
					}
				})
			)

			results.flat().forEach((item) => {
				const t = item.track
				const meta = item.albumMeta
				const albumId = meta.uri.split(':')[2]
				const trackId = t.uri.split(':')[2]
				const albumReleaseDate =
					firstNonempty(getAlbumReleaseDate(meta.date), t.releaseDate) ?? ''
				const albumReleasePrecision = getAlbumDatePrecision(
					meta.date,
					albumReleaseDate
				)
				const artists =
					t.track?.artists ??
					(t.artistUris ?? []).map((u, idx) => ({
						id: u?.split(':')[2],
						name:
							firstNonempty((t.allArtists ?? '').split(', ')[idx]) ?? 'Unknown',
					}))
				const albumName = firstNonempty(t.albumName, meta.name) ?? ''
				const albumType = firstNonempty(meta.type) ?? 'album'
				const trackNumber =
					firstNonempty(t.trackNumber, t.track?.track_number) ?? 0
				const discNumber =
					firstNonempty(t.discNumber, t.track?.disc_number) ?? 1

				const adapted = {
					uri: t.uri,
					id: trackId,
					trackId,
					name: t.name,
					songTitle: t.name,
					duration_ms: t.durationMilis,
					durationMs: t.durationMilis,
					durationMilis: t.durationMilis,
					track_number: trackNumber,
					trackNumber,
					disc_number: discNumber,
					discNumber,
					artists,
					allArtists:
						firstNonempty(t.allArtists) ??
						artists.map((a) => a.name).join(', '),
					playCount: t.playCount,
					_playCountChecked: !!t._playCountFromGql,
					albumId,
					albumName,
					albumType,
					releaseDate: albumReleaseDate,
					releaseDatePrecision: albumReleasePrecision,
					album: {
						id: albumId,
						name: albumName,
						release_date: albumReleaseDate,
						release_date_precision: albumReleasePrecision,
						album_type: albumType,
						total_tracks: item.albumTotalTracks || 0,
					},
				}
				verifiedNewTracks.push(adapted)
			})

			processedCount += batch.length
			updateProgress(
				`Tracks ${Math.round((processedCount / allNewReleases.length) * 100)}%`
			)
		}

		updateProgress('Deduplicating...')
		const trackGroups: Array<Array<ReleaseTrack>> = []
		const groupsByUri = new Map<string, Array<ReleaseTrack>>()
		const groupsByRecording = new Map<string, Array<ReleaseTrack>>()

		for (const track of verifiedNewTracks) {
			let group = groupsByUri.get(track.uri)
			if (!group) {
				const recordingKey = getRecordingKey(track)
				group = recordingKey ? groupsByRecording.get(recordingKey) : undefined
				if (!group) {
					group = []
					trackGroups.push(group)
					if (recordingKey) groupsByRecording.set(recordingKey, group)
				}
				groupsByUri.set(track.uri, group)
			}
			group.push(track)
		}

		const finalDeduplicatedTracks: Array<ReleaseTrack> = []

		const getTypeScore = (type: string) => {
			const t = (type || '').toLowerCase()
			if (t === 'album') return 3
			if (t === 'compilation') return 2
			if (t === 'single') return 1
			return 0
		}

		for (const group of trackGroups) {
			if (group.length === 1) {
				finalDeduplicatedTracks.push(group[0])
				continue
			}

			let earliestDate: string | null = null
			let earliestPrec: string | null = null
			for (const gTrack of group) {
				const gDate = firstNonempty(
					gTrack.album.release_date,
					gTrack.releaseDate
				)
				const gPrec =
					firstNonempty(
						gTrack.album.release_date_precision,
						gTrack.releaseDatePrecision
					) ?? inferDatePrecision(gDate)
				if (
					gDate &&
					isStrictlyEarlierDate(gDate, gPrec, earliestDate, earliestPrec)
				) {
					earliestDate = gDate
					earliestPrec = gPrec
				}
			}

			group.sort((a, b) => {
				const scoreA = getTypeScore(a.album.album_type)
				const scoreB = getTypeScore(b.album.album_type)
				if (scoreA !== scoreB) {
					return scoreB - scoreA
				}

				const dateA = new Date(a.album.release_date).getTime()
				const dateB = new Date(b.album.release_date).getTime()
				if (dateA !== dateB) {
					return dateB - dateA
				}

				const tracksA = a.album.total_tracks || 0
				const tracksB = b.album.total_tracks || 0
				return tracksB - tracksA
			})

			if (earliestDate) {
				group[0]._earliestGroupDate = earliestDate
				group[0]._earliestGroupPrecision = earliestPrec ?? undefined
			}
			finalDeduplicatedTracks.push(group[0])
		}

		let genuinelyNewTracks = finalDeduplicatedTracks
		console.debug(
			`Followed Releases: Verified ${verifiedNewTracks.length} tracks, deduplicated to ${genuinelyNewTracks.length} tracks.`
		)

		if (useTrueReleaseDate && genuinelyNewTracks.length > 0) {
			updateProgress('True Date 0%')
			genuinelyNewTracks = await processTrueReleaseDates(
				genuinelyNewTracks,
				(progress) => {
					updateProgress(`True Date ${progress}%`)
				}
			)

			genuinelyNewTracks = genuinelyNewTracks.map((track) => {
				let effDate =
					firstNonempty(
						track.trueReleaseDate,
						track.album.release_date,
						track.releaseDate
					) ?? null
				let effPrec =
					firstNonempty(
						track.trueReleaseDatePrecision,
						track.releaseDatePrecision
					) ?? inferDatePrecision(effDate)
				if (
					track._earliestGroupDate &&
					isStrictlyEarlierDate(
						track._earliestGroupDate,
						track._earliestGroupPrecision ??
							inferDatePrecision(track._earliestGroupDate),
						effDate,
						effPrec
					)
				) {
					effDate = track._earliestGroupDate
					effPrec = track._earliestGroupPrecision ?? inferDatePrecision(effDate)
				}
				return {
					...track,
					_effectiveReleaseDate: effDate,
					_effectiveReleasePrecision: effPrec,
				}
			})

			if (filterByTrueDate) {
				const dateLimitMs = dateLimit.getTime()
				genuinelyNewTracks = genuinelyNewTracks.filter((track) => {
					const dTime = track._effectiveReleaseDate
						? new Date(track._effectiveReleaseDate).getTime()
						: NaN
					if (isNaN(dTime)) return true
					return dTime >= dateLimitMs
				})
			}

			if (followedReleasesAlbumLimit !== 'all') {
				const limit = parseInt(followedReleasesAlbumLimit, 10)
				if (!isNaN(limit) && limit > 0) {
					const byAlbum = new Map<string, Array<ReleaseTrack>>()
					for (const track of genuinelyNewTracks) {
						const albumKey =
							firstNonempty(track.albumId, track.album.id) ??
							`${track.artists[0]?.id ?? ''}|${track.album.name}`
						const album = byAlbum.get(albumKey)
						if (album) album.push(track)
						else byAlbum.set(albumKey, [track])
					}
					const capped = []
					for (const albumTracks of byAlbum.values()) {
						albumTracks.sort((a, b) => {
							const rawA = a._effectiveReleaseDate
								? new Date(a._effectiveReleaseDate).getTime()
								: NaN
							const rawB = b._effectiveReleaseDate
								? new Date(b._effectiveReleaseDate).getTime()
								: NaN
							const timeA = isNaN(rawA) ? -Infinity : rawA
							const timeB = isNaN(rawB) ? -Infinity : rawB
							if (timeB !== timeA) return timeB - timeA
							const discA = a.disc_number || 1
							const discB = b.disc_number || 1
							if (discA !== discB) return discA - discB
							return (a.track_number || 0) - (b.track_number || 0)
						})
						capped.push(...albumTracks.slice(0, limit))
					}
					genuinelyNewTracks = capped
				}
			}
		} else {
			genuinelyNewTracks.forEach((track) => {
				track._effectiveReleaseDate =
					firstNonempty(track.album.release_date, track.releaseDate) ?? null
			})
		}

		if (genuinelyNewTracks.length === 0) {
			let errorMsg =
				'No genuinely new tracks found after verification and deduplication.'
			const hasVersionFilters = Object.values(
				followedReleasesConfig.versions
			).some((val) => val !== 'all')
			const filterReasons = []
			if (hasFrKeywords || hasVersionFilters) {
				filterReasons.push('keyword/version filters')
			}
			if (filterByTrueDate) filterReasons.push('True Release Date filter')
			if (filterReasons.length > 0) {
				errorMsg += ` (Your ${filterReasons.join(' and ')} might have excluded them).`
			}
			throw new Error(errorMsg)
		}

		updateProgress('Sorting...')
		genuinelyNewTracks.sort((a, b) => {
			const rawA = firstNonempty(a._effectiveReleaseDate, a.album.release_date)
			const rawB = firstNonempty(b._effectiveReleaseDate, b.album.release_date)
			const dateA = rawA ? new Date(rawA).getTime() : NaN
			const dateB = rawB ? new Date(rawB).getTime() : NaN
			const validA = !isNaN(dateA)
			const validB = !isNaN(dateB)
			if (!validA && validB) return 1
			if (validA && !validB) return -1
			if (validA && validB && dateB !== dateA) {
				return dateB - dateA
			}

			const artistA = a.artists[0]?.name ?? ''
			const artistB = b.artists[0]?.name ?? ''
			const artistCompare = artistA.localeCompare(artistB)
			if (artistCompare !== 0) {
				return artistCompare
			}

			const albumNameA = a.album.name || ''
			const albumNameB = b.album.name || ''
			const albumCompare = albumNameA.localeCompare(albumNameB)
			if (albumCompare !== 0) {
				return albumCompare
			}

			const discA = a.disc_number || 1
			const discB = b.disc_number || 1
			if (discA !== discB) {
				return discA - discB
			}

			return (a.track_number || 0) - (b.track_number || 0)
		})

		const trackUris = genuinelyNewTracks.map((track) => track.uri)
		const playlistName = 'New Releases: Followed'
		const dateModeDesc =
			releaseDateMode === 'trueFilterSort'
				? 'filtered & sorted by true release date'
				: releaseDateMode === 'trueSortOnly'
					? 'sorted by true release date'
					: 'sorted by release date'
		let playlistDescription = `All new releases from artists you follow from ${daysDesc} (since ${dateLimit.toLocaleDateString(undefined, { timeZone: 'UTC' })}), ${dateModeDesc}.`
		const hasVersionFilters = Object.values(
			followedReleasesConfig.versions
		).some((val) => val !== 'all')
		if (hasFrKeywords && hasVersionFilters) {
			playlistDescription += ` (Filtered by keywords & versions).`
		} else if (hasFrKeywords) {
			playlistDescription += ` (Filtered by keywords).`
		} else if (hasVersionFilters) {
			playlistDescription += ` (Filtered by versions).`
		}
		playlistDescription += ` Created by BoxsMix.`

		updateProgress('Creating...')
		const {
			playlist: newPlaylist,
			wasUpdated,
			trackCount,
		} = await targets.savePlaylist(
			'followedReleasesChronological',
			playlistDescription,
			trackUris,
			() => updateProgress('Saving...')
		)

		showNotification(
			`Playlist "${playlistName}" ${wasUpdated ? 'updated' : 'created'} with ${trackCount} tracks!`
		)

		if (!isHeadless) await navigateToPlaylist(newPlaylist)
		return 'saved'
	} catch (error) {
		console.error('Error generating Chronological Followed Releases:', error)
		const message = error instanceof Error ? error.message : String(error)
		const isNotFound =
			message.includes('No new releases found') ||
			message.includes('No genuinely new tracks found') ||
			message.includes('not following any artists')
		showNotification(message, isNotFound ? 'warning' : true)
		return 'failed'
	} finally {
		if (!isHeadless) {
			resetButtons()
		}
	}
}
