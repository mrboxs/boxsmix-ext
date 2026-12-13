import { wait } from '../effects.ts'
import { firstNonempty } from '../track-format.ts'
import {
	chooseDateAddedBehavior,
	getHardwareTierLimit,
	massivePlaylistThreshold,
} from './date-added.ts'
import type { SortDependencies, SortOptions } from './dependencies.ts'
import { saveSortedPlaylist } from './sort-target.ts'
import type { SortSource } from './sort-target.ts'
import { sortTracks } from './sort-tracks.ts'
import {
	DIRECT_SORT_TYPES,
	FILTER_ONLY_TYPES,
	LOCAL_CONVERSION_SORT_TYPES,
	METRIC_SORT_TYPES,
	isFilterOnly,
} from './sort-types.ts'
import { errorMessage } from './types.ts'
import type { ActionTrack } from './types.ts'

function belongsToArtist(track: ActionTrack, artistId: string) {
	const matches = (id?: string | null) => id?.includes(artistId) === true
	const hasArtist = (artist: { id?: string | null; uri?: string | null }) =>
		matches(artist.uri) || matches(artist.id)
	return (
		track.artistUris?.some(matches) === true ||
		track.track?.artists?.some(hasArtist) === true ||
		track.artists?.some(hasArtist) === true
	)
}

const MISSING_DATA_LABELS: Record<string, string | undefined> = {
	artistMonthlyListeners: 'artist monthly listeners',
	tempo: 'tempo (BPM)',
	energy: 'energy',
	danceability: 'danceability',
	valence: 'valence',
	acousticness: 'acousticness',
	instrumentalness: 'instrumentalness',
	key: 'key (Camelot)',
	energyWave: 'audio features',
}

export function createSortAction(deps: SortDependencies) {
	const { sources, settings, ui, artistDiscography, playlists } = deps
	return async function handleSortAndCreatePlaylist(
		sortType: string,
		options: SortOptions = {}
	) {
		const { isHeadless = false, progressCallback } = options
		const ascending = options.sortDirection
			? options.sortDirection === 'reversed'
			: settings.isReversed(sortType)
		const progress =
			progressCallback ?? (isHeadless ? () => undefined : ui.setProgress)
		if (sortType === 'sortByParent' || sortType === 'createNewPlaylist') return
		const dedicatedSort = deps.runDedicatedSort(sortType, options)
		if (dedicatedSort) {
			await dedicatedSort
			return
		}
		const ownsProgress = !isHeadless && !progressCallback
		if (ownsProgress) ui.startProcessing()
		const initialPath = ui.getPath()
		let cancelled = false
		try {
			const uri = firstNonempty(options.sourceUri) ?? sources.getCurrentUri()
			if (!uri) {
				ui.notify('Please select a playlist or artist first')
				return
			}
			const direct = DIRECT_SORT_TYPES.has(sortType)
			const isArtistPage = sources.uri.isArtist(uri)
			let artistTarget: string | undefined
			if (
				direct &&
				!FILTER_ONLY_TYPES.has(sortType) &&
				isArtistPage &&
				settings.getTargets().createPlaylist &&
				!isHeadless
			) {
				const choice = await artistDiscography.chooseTarget(uri, progress)
				if (choice?.action === 'cancel') return
				if (choice?.action === 'replace') artistTarget = choice.uri
				if (choice) {
					if (progressCallback) progressCallback('Processing...')
					else ui.showLoader()
				}
			}

			let source: SortSource
			let pending: Promise<Array<ActionTrack>>
			let modifyCurrent = false
			if (sources.uri.isPlaylistV1OrV2(uri)) {
				const [metadata, user] = await Promise.all([
					playlists.getFastPlaylistMetadata(uri).catch((error: unknown) => {
						console.warn(
							'Could not fetch current playlist details for ownership check/dialog',
							error
						)
						return null
					}),
					playlists.getUser(),
				])
				if (metadata?.totalLength === 0) {
					ui.notify('No tracks found to sort')
					return
				}
				source = {
					uri,
					kind: 'playlist',
					name: metadata?.name,
					cover: metadata?.images?.[0]?.url,
				}
				const owner = metadata?.owner
				const ownerId = owner?.uri ? owner.uri.split(':')[2] : owner?.username
				const target = settings.getTargets()
				modifyCurrent =
					target.sortCurrentPlaylist &&
					target.createPlaylist &&
					direct &&
					Boolean(ownerId) &&
					ownerId === user?.username
				pending = sources.getPlaylistTracks(uri.split(':').at(-1) ?? '', {
					isCancelled: () => cancelled,
				})
				void pending.catch(() => undefined)
			} else if (isArtistPage) {
				source = { uri, kind: 'artist' }
				pending = artistDiscography.getTracks(uri, { isHeadless, progress })
			} else if (sources.isLikedSongsPage(uri)) {
				source = { uri, kind: 'likedSongs' }
				pending = sources.getLikedSongs()
			} else if (sources.isLocalFilesPage(uri)) {
				source = { uri, kind: 'localFiles' }
				pending = sources.getLocalFilesTracks()
			} else if (sources.uri.isAlbum(uri)) {
				pending = Promise.resolve(
					await sources.getAlbumTracks(uri.split(':')[2])
				)
				source = {
					uri,
					kind: 'album',
					cover: await playlists.getAlbumCover(uri).catch((error: unknown) => {
						console.warn('Could not fetch current album details', error)
						return undefined
					}),
				}
			} else throw new Error('Invalid page for sorting')

			let confirmed = false
			if (modifyCurrent && !isHeadless) {
				const choice = await ui.confirmModify({
					title: 'Sort Current Playlist?',
					description:
						'This replaces all tracks in the playlist with the sorted version, overwriting the original order.',
					confirmText: 'Modify Current',
					cancelText: 'Cancel',
					neutralText: 'Create New',
				})
				if (choice === 'cancel') {
					ui.notify('Sorting cancelled.')
					return
				}
				confirmed = choice === 'confirm'
				if (choice === 'neutral') modifyCurrent = false
			}
			let tracks = await pending
			if (tracks.length === 0) {
				ui.notify('No tracks found to sort')
				return
			}
			let useMoveOperation = false
			let massiveThreshold = 2500
			if (confirmed) {
				await wait(100)
				const hardwareLimit = getHardwareTierLimit(settings.storage)
				massiveThreshold = massivePlaylistThreshold(hardwareLimit)
				if (isFilterOnly(sortType, ascending)) useMoveOperation = true
				else {
					const choice = await chooseDateAddedBehavior(
						tracks,
						hardwareLimit,
						massiveThreshold,
						{
							storage: settings.storage,
							confirm: ui.confirmDateAdded,
							getPreference: settings.getPreserveDateBehavior,
							setPreference: settings.setPreserveDateBehavior,
							warningIcon: ui.warningIcon,
						}
					)
					if (choice === 'cancel') {
						ui.notify('Sorting cancelled.')
						return
					}
					useMoveOperation = choice === 'preserve'
				}
			}
			const originalTracks = tracks.map((track) => ({
				uri: track.uri,
				uid: track.uid,
			}))
			if (LOCAL_CONVERSION_SORT_TYPES.has(sortType)) {
				const { convertedTracks, unconvertedCount } =
					await deps.convertLocalTracks(
						tracks,
						progress,
						settings.getLocalFilesHandling()
					)
				tracks = convertedTracks
				if (unconvertedCount > 0 && !isHeadless) {
					const word = unconvertedCount === 1 ? 'track' : 'tracks'
					ui.notify(
						`${unconvertedCount} local ${word} not found on Spotify and were skipped.`,
						'warning'
					)
				}
			}
			const result = await sortTracks(
				{
					sortType,
					tracks,
					ascending,
					isArtistPage,
					isHeadless,
					progress,
					progressCallback,
				},
				deps
			)
			if (!result) return
			if (METRIC_SORT_TYPES.has(sortType)) {
				const unmatched = result.tracks.filter(
					(track) => track._isUnmatchedLocal
				)
				if (unmatched.length > 0) {
					result.tracks = [
						...result.tracks.filter((track) => !track._isUnmatchedLocal),
						...unmatched,
					]
				}
			}
			result.tracks = result.tracks.map((track) =>
				track._originalLocalUri
					? { ...track, uri: track._originalLocalUri }
					: track
			)
			if (isArtistPage) {
				result.tracks = result.tracks.filter((track) =>
					belongsToArtist(track, uri.split(':')[2])
				)
			}

			const create = direct && settings.getTargets().createPlaylist
			if (create && result.tracks.length === 0) {
				if (!settings.getTargets().addToQueue) {
					ui.notify('No tracks to process for playlist.', 'warning')
				}
				return
			}
			const target =
				artistTarget || modifyCurrent
					? {
							uri: artistTarget ?? uri,
							refreshPath: artistTarget ? undefined : initialPath,
							useMoveOperation,
							massiveThreshold,
						}
					: undefined
			const saved = create
				? await saveSortedPlaylist(
						{
							source,
							result,
							sortType,
							ascending,
							originalTracks,
							target,
							progress,
							isHeadless,
						},
						deps
					)
				: null

			const missingLabel = MISSING_DATA_LABELS[sortType]
			const missing = result.missingDataCount ?? 0
			if (missing > 0 && missingLabel) {
				const plural = missing === 1 ? 'track was' : 'tracks were'
				setTimeout(
					() =>
						ui.notify(
							`${missing} ${plural} missing ${missingLabel} data.`,
							'warning'
						),
					1500
				)
			}
			if (direct && settings.getTargets().addToQueue) {
				if (result.tracks.length > 0) {
					try {
						await deps.setQueueFromTracks(result.tracks, saved?.uri ?? uri)
					} catch (error) {
						console.error('Failed to add sorted tracks to queue:', error)
						ui.notify('Failed to add to queue.', true)
					}
				} else {
					ui.notify('No tracks to add to queue after sorting/filtering.', true)
				}
			} else if (direct && !create && result.tracks.length > 0) {
				ui.notify(
					`Sorting complete for ${sortType}. No playlist created or queue modified as per settings.`
				)
			}
			if (
				saved?.refreshPath &&
				(settings.getTargets().openAfterSort ||
					ui.getPath() === saved.refreshPath)
			) {
				ui.pushPath('/library')
				await wait(1000)
				ui.pushPath(saved.refreshPath)
			} else if (saved?.navigate && !isHeadless) {
				await playlists.navigateToPlaylist(saved)
			}
		} catch (error) {
			console.error('Error during sorting process:', error)
			ui.notify(
				`An error occurred during the sorting process: ${errorMessage(error)}`
			)
		} finally {
			cancelled = true
			if (ownsProgress) ui.resetButtons()
		}
	}
}
