import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import { wait } from '../effects.ts'
import type { LibraryMetadataCache, SetColumnMetadata } from './cache.ts'

type AlbumMetadataDependencies = {
	Spicetify: BoxsmixHost
	idb: LibraryMetadataCache
	setExtraColMem: SetColumnMetadata
}

export function createAlbumMetadata({
	Spicetify,
	idb,
	setExtraColMem,
}: AlbumMetadataDependencies) {
	const albumDataCache = {}
	const albumReleaseDateCache = {}
	const albumTracksDataCache = {}
	const inFlightAlbumRequests = {}

	async function getAlbumTracks(
		albumId,
		knownReleaseDate = null,
		usePlaylistApi = false,
		knownAlbumName = null
	) {
		const { CosmosAsync, GraphQL } = Spicetify
		const albumUri = `spotify:album:${albumId}`

		const formatImageUrl = (url) => {
			if (!url) return null
			if (url.startsWith('spotify:image:'))
				return `https://i.scdn.co/image/${url.split(':')[2]}`
			return url
		}

		const fetchAlbumTracksPlaylistAPI = async () => {
			const promise = Spicetify.Platform.PlaylistAPI.getContents(albumUri)
			const contents = await Promise.race([
				promise,
				new Promise((_, reject) =>
					setTimeout(() => reject(new Error('Timeout')), 10000)
				),
			])
			if (!contents || !contents.items)
				throw new Error('PlaylistAPI getContents failed or returned no items')

			const items = contents.items.filter((item) => item.type === 'track')
			if (items.length === 0) throw new Error('PlaylistAPI returned 0 tracks')

			const releaseDate = knownReleaseDate || null

			return items.map((item) => {
				const artists = item.artists.map((a) => ({
					name: a.name,
					uri: a.uri,
					id: a.uri ? a.uri.split(':')[2] : null,
				}))

				const isExplicit = item.isExplicit || item.explicit
				const durationMs = item.duration?.milliseconds || 0

				const finalAlbumName =
					item.album?.name || knownAlbumName || 'Unknown Album'

				return {
					uri: item.uri,
					uid: item.uid || null,
					name: item.name,
					songTitle: item.name,
					albumUri: albumUri,
					albumName: finalAlbumName,
					artistUris: artists.map((a) => a.uri),
					allArtists: artists.map((a) => a.name).join(', '),
					artistName: artists[0]?.name,
					durationMilis: durationMs,
					durationMs: durationMs,
					playcount: 0,
					playCount: 'N/A',
					popularity: null,
					releaseDate: releaseDate,
					addedAt: null,
					trackNumber:
						item.trackNumber || parseInt(item.album?.trackNumber, 10) || 0,
					discNumber:
						item.discNumber || parseInt(item.album?.discNumber, 10) || 1,
					explicit: isExplicit,
					isPlayable:
						item.isPlayable ??
						item.playable ??
						item.playability?.playable ??
						true,
					is_playable:
						item.isPlayable ??
						item.playable ??
						item.playability?.playable ??
						true,
					track: {
						album: {
							id: albumId,
							name: finalAlbumName,
							release_date: releaseDate,
							images: item.album?.images
								? item.album.images.map((img) => ({
										url: formatImageUrl(img.url),
									}))
								: [],
						},
						name: item.name,
						duration_ms: durationMs,
						id: Spicetify.URI.isLocal(item.uri)
							? item.uri
							: item.uri.split(':')[2],
						artists: artists,
						external_ids: {},
						trackNumber:
							item.trackNumber || parseInt(item.album?.trackNumber, 10) || 0,
						discNumber:
							item.discNumber || parseInt(item.album?.discNumber, 10) || 1,
						explicit: isExplicit,
						isPlayable:
							item.isPlayable ??
							item.playable ??
							item.playability?.playable ??
							true,
						is_playable:
							item.isPlayable ??
							item.playable ??
							item.playability?.playable ??
							true,
					},
				}
			})
		}

		const fetchAlbumTracksGQL = async () => {
			const promise = GraphQL.Request(GraphQL.Definitions.queryAlbumTracks, {
				uri: albumUri,
				offset: 0,
				limit: 500,
				locale: 'en',
			})
			const res = await Promise.race([
				promise,
				new Promise((_, reject) =>
					setTimeout(() => reject(new Error('Timeout')), 10000)
				),
			])

			const album = res.data?.albumUnion
			const tracks = album?.tracksV2?.items || album?.tracks?.items
			if (!tracks) throw new Error('GraphQL Album fetch failed')

			const releaseDate =
				knownReleaseDate ||
				album.date?.isoString ||
				album.date?.year?.toString()
			const finalAlbumName = album.name || knownAlbumName || 'Unknown Album'

			return tracks.map((item) => {
				const t = item.track
				const artists = t.artists.items.map((a) => ({
					name: a.profile.name,
					uri: a.uri,
					id: a.uri ? a.uri.split(':')[2] : null,
				}))
				const rawPlaycount = t.playcount ? parseInt(t.playcount, 10) : 0
				const isExplicit = t.isExplicit || t.explicit

				return {
					uri: t.uri,
					uid: null,
					name: t.name,
					songTitle: t.name,
					albumUri: albumUri,
					albumName: finalAlbumName,
					artistUris: artists.map((a) => a.uri),
					allArtists: artists.map((a) => a.name).join(', '),
					artistName: artists[0]?.name,
					durationMilis: t.duration.totalMilliseconds,
					durationMs: t.duration.totalMilliseconds,
					playcount: rawPlaycount,
					playCount: rawPlaycount > 0 ? rawPlaycount : 'N/A',
					_playCountFromGql: true,
					popularity: null,
					releaseDate: releaseDate,
					addedAt: null,
					trackNumber: parseInt(t.trackNumber, 10) || 0,
					discNumber: parseInt(t.discNumber, 10) || 1,
					explicit: isExplicit,
					isPlayable:
						t.playability?.playable ?? t.is_playable ?? t.isPlayable ?? true,
					is_playable:
						t.playability?.playable ?? t.is_playable ?? t.isPlayable ?? true,
					track: {
						album: {
							id: albumId,
							name: finalAlbumName,
							release_date: releaseDate,
							images:
								album.coverArt?.sources?.map((s) => ({ url: s.url })) || [],
						},
						name: t.name,
						duration_ms: t.duration.totalMilliseconds,
						id: Spicetify.URI.isLocal(t.uri) ? t.uri : t.uri.split(':')[2],
						artists: artists,
						external_ids: {},
						trackNumber: parseInt(t.trackNumber, 10) || 0,
						discNumber: parseInt(t.discNumber, 10) || 1,
						explicit: isExplicit,
						isPlayable:
							t.playability?.playable ?? t.is_playable ?? t.isPlayable ?? true,
						is_playable:
							t.playability?.playable ?? t.is_playable ?? t.isPlayable ?? true,
					},
				}
			})
		}

		if (usePlaylistApi) {
			try {
				return await fetchAlbumTracksPlaylistAPI()
			} catch (err) {
				console.warn(
					`[BoxsMix] PlaylistAPI fetch failed for ${albumId}, falling back to GraphQL:`,
					err
				)
				try {
					return await fetchAlbumTracksGQL()
				} catch (e) {
					return []
				}
			}
		} else {
			try {
				return await fetchAlbumTracksGQL()
			} catch (err) {
				console.warn(
					`[BoxsMix] GraphQL fetch failed for ${albumId}, falling back to PlaylistAPI:`,
					err
				)
				try {
					return await fetchAlbumTracksPlaylistAPI()
				} catch (e) {
					return []
				}
			}
		}
	}

	async function getUnifiedAlbumData(
		albumId,
		retries = 3,
		retryDelay = 1000,
		isCancelled = () => false
	) {
		if (
			albumDataCache[albumId] &&
			albumReleaseDateCache[albumId] !== undefined
		) {
			return {
				playCounts: albumDataCache[albumId],
				releaseDate: albumReleaseDateCache[albumId],
			}
		}

		if (!inFlightAlbumRequests[albumId]) {
			inFlightAlbumRequests[albumId] = new Promise<ClientData>(
				async (resolve, reject) => {
					const { Locale, GraphQL } = Spicetify

					for (let attempt = 1; attempt <= retries; attempt++) {
						if (isCancelled()) {
							resolve({ playCounts: [], releaseDate: null })
							return
						}
						try {
							const promise = GraphQL.Request(GraphQL.Definitions.getAlbum, {
								uri: `spotify:album:${albumId}`,
								locale: Locale.getLocale(),
								offset: 0,
								limit: 500,
							})
							const res = await Promise.race([
								promise,
								new Promise((_, reject) =>
									setTimeout(() => reject(new Error('Timeout')), 10000)
								),
							])

							if (isCancelled()) {
								resolve({ playCounts: [], releaseDate: null })
								return
							}

							if (!res?.data?.albumUnion) {
								if (
									res?.data &&
									(!Array.isArray(res.errors) || res.errors.length === 0)
								) {
									albumDataCache[albumId] = []
									albumReleaseDateCache[albumId] = null
									resolve({ playCounts: [], releaseDate: null })
									return
								}
								throw new Error(
									`No albumUnion in response for album ID: ${albumId}`
								)
							}

							const u = res.data.albumUnion

							let releaseDate = null
							if (u.date) {
								if (u.date.isoString) {
									const ts = new Date(u.date.isoString).getTime()
									if (Number.isFinite(ts)) releaseDate = ts
								} else if (u.date.year) {
									const ts = new Date(u.date.year.toString()).getTime()
									if (Number.isFinite(ts)) releaseDate = ts
								}
							}
							albumReleaseDateCache[albumId] = releaseDate

							const tracks = u.tracksV2?.items || u.tracks?.items || []
							const albumTracks = []
							const entriesToSave = []

							tracks.forEach((item) => {
								const track = item.track
								if (!track) return
								const tNum =
									parseInt(track.trackNumber || track.track_number, 10) || 0
								const dNum =
									parseInt(track.discNumber || track.disc_number, 10) || 1
								const pCount = parseInt(track.playcount, 10) || 0
								const tId = track.uri.split(':')[2]

								if (releaseDate !== null) {
									entriesToSave.push({
										key: tId,
										val: {
											date: releaseDate,
											trackNumber: tNum,
											discNumber: dNum,
										},
									})
									setExtraColMem('releaseDates', tId, releaseDate)
								}

								albumTracks.push({
									uri: track.uri,
									name: track.name,
									trackNumber: tNum,
									discNumber: dNum,
									playcount: pCount,
									releaseDate: releaseDate,
								})
							})

							if (idb.setMany && entriesToSave.length > 0) {
								idb.setMany('releaseDates', entriesToSave).catch(() => {})
							}

							albumDataCache[albumId] = albumTracks
							albumTracksDataCache[albumId] = albumTracks

							resolve({ playCounts: albumTracks, releaseDate })
							return
						} catch (error) {
							if (attempt < retries && !isCancelled()) {
								await wait(retryDelay)
								retryDelay *= 2
							} else {
								reject(error)
								return
							}
						}
					}
				}
			)
		}

		try {
			return await inFlightAlbumRequests[albumId]
		} catch (error) {
			console.error(`Final failure for unified album ID ${albumId}:`, error)
			return { playCounts: [], releaseDate: null }
		} finally {
			setTimeout(() => delete inFlightAlbumRequests[albumId], 500)
		}
	}

	async function getPlayCountsForAlbum(albumId, isCancelled = () => false) {
		const data = await getUnifiedAlbumData(albumId, 3, 1000, isCancelled)
		return data.playCounts || []
	}

	async function getReleaseDatesForAlbum(albumId) {
		const data = await getUnifiedAlbumData(albumId)
		return data.releaseDate
	}

	return {
		getAlbumTracks,
		getPlayCountsForAlbum,
		getReleaseDatesForAlbum,
		getCachedAlbumTrack: (albumId: string, uri: string) =>
			albumTracksDataCache[albumId]?.find((track) => track.uri === uri),
	}
}
