import type { BoxsmixHost } from '../../spotify/host.ts'
import { wait } from '../effects.ts'
import type { FilterTrack } from './tracks.ts'

export type FilterAction = 'queue' | 'modify' | 'create'

type PlaylistAttributes = { name?: string; description?: string }
type PlaylistMetadata = {
	description?: string | null
	owner?: { username?: string; uri?: string }
}
type SourceDetails = { sourceName: string; artistName: string }
type NewPlaylist = { id: string; uri: string }

export type FilterPlaylists = {
	fetchSourceNameAndArtist: (uri: string) => Promise<SourceDetails>
	fetchCleanSourceNameAndArtist: (uri: string) => Promise<SourceDetails>
	getMetadata: (uri: string) => Promise<PlaylistMetadata>
	getCurrentUsername: () => Promise<string>
	getModifySettings: () => {
		changeTitleOnModify: boolean
		changeDescriptionOnModify: boolean
		overwriteCustomDescription: boolean
	}
	getSortName: (sortType: string) => string
	setQueueFromTracks: (
		tracks: Array<FilterTrack>,
		uri: string,
		source: 'default' | 'shuffle'
	) => Promise<unknown>
	setAttributes: (
		uri: string,
		attributes: PlaylistAttributes
	) => Promise<unknown>
	replacePlaylistTracks: (id: string, tracks: Array<string>) => Promise<unknown>
	refreshCurrentPlaylist: () => Promise<void>
	createPlaylist: (name: string, description: string) => Promise<NewPlaylist>
	addTracksToPlaylist: (id: string, tracks: Array<string>) => Promise<unknown>
	addPlaylistToLibrary: (uri: string) => Promise<unknown>
	navigateToPlaylist: (playlist: NewPlaylist) => Promise<void>
}

export type FilterActionDependencies = {
	playlists: FilterPlaylists
	uri: Pick<BoxsmixHost['URI'], 'isArtist' | 'isAlbum'>
	isEnergyWaveShuffleEnabled: () => boolean
	setProgress: (label: string) => void
	showNotification: (text: string, typeOrIsError?: boolean | string) => void
}

export async function canModifyFilterSource(
	currentUri: string,
	playlists: Pick<FilterPlaylists, 'getMetadata' | 'getCurrentUsername'>
) {
	try {
		const { owner } = await playlists.getMetadata(currentUri)
		const username = await playlists.getCurrentUsername()
		return Boolean(
			owner && (owner.username === username || owner.uri?.includes(username))
		)
	} catch {
		return false
	}
}

export async function applyFilterAction(
	action: FilterAction,
	tracks: Array<FilterTrack>,
	currentUri: string,
	sortType: string,
	{
		playlists,
		uri,
		isEnergyWaveShuffleEnabled,
		setProgress,
		showNotification,
	}: FilterActionDependencies
) {
	if (action === 'queue') {
		setProgress('Queue...')
		await playlists.setQueueFromTracks(
			tracks,
			currentUri,
			sortType === 'shuffle' ? 'shuffle' : 'default'
		)
		return
	}

	const trackUris = tracks.map((track) => track.uri)
	if (action === 'modify') {
		const playlistId = currentUri.split(':')[2]
		const attributes: PlaylistAttributes = {}
		const {
			changeTitleOnModify,
			changeDescriptionOnModify,
			overwriteCustomDescription,
		} = playlists.getModifySettings()
		if (changeDescriptionOnModify) {
			let shouldUpdateDescription = true
			if (!overwriteCustomDescription) {
				try {
					const { description } = await playlists.getMetadata(currentUri)
					if (description) {
						const textarea = document.createElement('textarea')
						textarea.innerHTML = description
						const currentDescription = textarea.value
						shouldUpdateDescription =
							currentDescription.trim() === '' ||
							currentDescription.includes('BoxsMix')
					}
				} catch {
					// Description lookup is best effort.
				}
			}
			if (shouldUpdateDescription) {
				attributes.description =
					sortType === 'shuffle'
						? `Shuffled ${isEnergyWaveShuffleEnabled() ? 'with Vibe & Flow' : 'randomly'} using BoxsMix`
						: `Custom Filtered & Sorted by ${playlists.getSortName(sortType)} using BoxsMix`
			}
		}
		if (changeTitleOnModify) {
			const { sourceName } =
				await playlists.fetchCleanSourceNameAndArtist(currentUri)
			attributes.name = `${sourceName} (Custom Filter)`
		}
		if (Object.keys(attributes).length > 0) {
			try {
				await playlists.setAttributes(
					`spotify:playlist:${playlistId}`,
					attributes
				)
			} catch {
				// Continue applying the track changes when attribute updates fail.
			}
		}
		await playlists.replacePlaylistTracks(playlistId, trackUris)
		showNotification('Current playlist modified successfully!')
		await playlists.refreshCurrentPlaylist()
		return
	}

	const { sourceName, artistName } =
		await playlists.fetchCleanSourceNameAndArtist(currentUri)
	let description = 'Filtered using BoxsMix'
	if (uri.isArtist(currentUri)) {
		description = `Tracks by ${sourceName} Filtered using BoxsMix`
	} else if (uri.isAlbum(currentUri)) {
		description = `Tracks from ${sourceName} by ${artistName} Filtered using BoxsMix`
	}

	const playlist = await playlists.createPlaylist(
		`${sourceName} (Custom Filter)`,
		description
	)
	await wait(1250)
	setProgress('Saving...')
	await playlists.addTracksToPlaylist(playlist.id, trackUris)
	await playlists.addPlaylistToLibrary(playlist.uri)

	showNotification('Playlist filtered & sorted!')
	await playlists.navigateToPlaylist(playlist)
}
