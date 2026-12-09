import { firstNonempty } from '../track-format.ts'
import { wait } from '../effects.ts'
import type { SortDependencies } from './dependencies.ts'
import type { SortResult } from './filters.ts'
import { PLAYLIST_LIMIT } from './playlists.ts'
import { MOVE_TIMEOUT, PlaylistOrderChangedError } from './reorder.ts'
import {
	FILTER_ONLY_TYPES,
	getSortTypeInfo,
	isFilterOnly,
} from './sort-types.ts'
import type { ActionTrack, SetProgress } from './types.ts'

export type SortSource = {
	uri: string
	kind: 'playlist' | 'artist' | 'album' | 'likedSongs' | 'localFiles'
	name?: string
	cover?: string
}

type WriteTarget = {
	uri: string
	refreshPath?: string
	useMoveOperation: boolean
	massiveThreshold: number
}

type SaveSort = {
	source: SortSource
	sortType: string
	ascending: boolean
	result: SortResult
	originalTracks: Array<ActionTrack>
	target?: WriteTarget
	progress: SetProgress
	isHeadless: boolean
}

async function getSourceName(
	{ source, result }: SaveSort,
	deps: SortDependencies
) {
	let name =
		firstNonempty(source.name) ??
		(await deps.playlists.fetchSourceNameAndArtist(source.uri)).sourceName
	if (
		!name ||
		name.trim() === 'Source' ||
		name.trim().toLowerCase().startsWith('unknown')
	) {
		const first = result.tracks[0]
		if (source.kind === 'artist') {
			const artistId = source.uri.split(':')[2]
			const knownName = result.tracks
				.map(
					(track) =>
						(track.artists ?? track.track?.artists ?? []).find(
							(artist) =>
								firstNonempty(artist.id, artist.uri?.split(':')[2]) === artistId
						)?.name
				)
				.find(Boolean)
			name =
				firstNonempty(knownName, first.artistName, first.artists?.[0]?.name) ??
				'Unknown Artist'
		} else if (source.kind === 'album') {
			name =
				firstNonempty(
					first.trueAlbumName,
					first.albumName,
					first.album?.name
				) ?? 'Unknown Album'
		} else {
			name =
				firstNonempty(first.albumName, first.album?.name) ?? 'Unknown Playlist'
		}
	}
	return deps.playlists.stripSortSuffixes(name)
}

function showReport(
	{ source, result, sortType }: SaveSort,
	deps: SortDependencies
) {
	if (result.removed.length > 0 && source.kind !== 'artist') {
		deps.ui.showFilterReport(
			result.removed,
			result.tracks.length + result.removed.length,
			sortType
		)
	}
}

async function modifyPlaylist(
	input: SaveSort,
	target: WriteTarget,
	name: string,
	description: string,
	deps: SortDependencies
) {
	const { playlists, reorder, settings, ui } = deps
	const {
		source,
		sortType,
		ascending,
		result,
		progress,
		originalTracks,
		isHeadless,
	} = input
	const id = target.uri.split(':').at(-1) ?? ''
	const uri = `spotify:playlist:${id}`
	progress('Saving...')
	if (isFilterOnly(sortType, ascending)) {
		await reorder.retainFilteredRows(uri, originalTracks, result.tracks)
	} else {
		if (result.tracks.length > PLAYLIST_LIMIT) {
			ui.notify(
				'Playlist exceeded 10,000 tracks. Truncating to 10,000.',
				'warning'
			)
			result.tracks.length = PLAYLIST_LIMIT
		}
		if (target.useMoveOperation) {
			await reorder.reorderPlaylistTracks(uri, originalTracks, result.tracks, {
				progress,
				massiveThreshold: target.massiveThreshold,
				isHeadless,
			})
		} else {
			await playlists.replacePlaylistTracks(
				id,
				result.tracks.map((track) => track.uri)
			)
		}
	}
	const preferences = settings.getTargets()
	const attrs: { name?: string; description?: string } = {}
	if (
		preferences.changeDescriptionOnModify &&
		(preferences.overwriteCustomDescription ||
			!(await playlists.readCustomDescription(target.uri)))
	) {
		attrs.description = description
	}
	if (preferences.changeTitleOnModify) attrs.name = name
	if (Object.keys(attrs).length > 0) {
		try {
			await playlists.setAttributes(uri, attrs)
		} catch (error) {
			if (
				!(
					error instanceof SyntaxError &&
					error.message.includes('Unexpected end of JSON input')
				)
			) {
				console.warn('Could not update playlist details after sorting:', error)
			}
		}
	}
	showReport(input, deps)
	return {
		uri: target.uri,
		refreshPath: target.refreshPath,
		navigate: source.uri !== target.uri,
	}
}

async function createSortedPlaylists(
	input: SaveSort,
	name: string,
	description: string,
	deps: SortDependencies
) {
	const { playlists, artistDiscography, ui } = deps
	const { source, result, progress } = input
	const uris = result.tracks.map((track) => track.uri)
	const totalParts = Math.ceil(uris.length / PLAYLIST_LIMIT)
	let firstUri = ''
	progress('Creating...')
	for (let part = 0; part < totalParts; part++) {
		progress('Creating...')
		const playlist = await playlists.createPlaylist(
			totalParts > 1 ? `${name} (${part + 1}/${totalParts})` : name,
			description
		)
		await wait(1250)
		progress('Saving...')
		if (source.kind === 'artist') {
			await artistDiscography.copyCover(source.uri, playlist.id, part === 0)
		} else if (source.cover && !playlists.isDefaultMosaicCover(source.cover)) {
			try {
				await playlists.copyCover(playlist.id, source.cover)
			} catch (error) {
				console.warn('Could not apply original playlist/album cover:', error)
				if (part === 0) {
					ui.notify('Failed to copy original cover image.', 'warning')
				}
			}
		}
		await playlists.addTracksToPlaylist(
			playlist.id,
			uris.slice(part * PLAYLIST_LIMIT, (part + 1) * PLAYLIST_LIMIT),
			{ knownEmpty: true }
		)
		await playlists.addPlaylistToLibrary(playlist.uri)
		if (part === 0) {
			firstUri = playlist.uri
			if (source.kind === 'artist') {
				artistDiscography.recordPlaylist(source.uri, firstUri)
			}
		}
	}
	return { uri: firstUri, refreshPath: undefined, navigate: true }
}

export async function saveSortedPlaylist(
	input: SaveSort,
	deps: SortDependencies
) {
	const { artistDiscography, settings, sources, ui, playlists } = deps
	const { source, sortType, target } = input
	const sourceName = await getSourceName(input, deps)
	const vibe = settings.getEnergyWaveShuffle()
	const { fullName, shortName } = getSortTypeInfo(sortType, vibe)
	const action = FILTER_ONLY_TYPES.has(sortType) ? 'filtered' : 'sorted'
	const past = FILTER_ONLY_TYPES.has(sortType) ? 'Filtered' : 'Sorted'
	const discography =
		source.kind === 'artist'
			? { artistName: sourceName, sortType, sortName: fullName, action }
			: null
	const shuffleMethod = vibe ? 'with Vibe & Flow' : 'randomly'
	const preferences = settings.getTargets()
	let description =
		sortType === 'shuffle'
			? `Shuffled ${shuffleMethod} using BoxsMix`
			: `${past} by ${fullName} using BoxsMix`
	try {
		let saved
		if (target) {
			saved = await modifyPlaylist(
				input,
				target,
				`${sourceName} (${shortName})`,
				description,
				deps
			)
			if (discography) artistDiscography.recordPlaylist(source.uri, target.uri)
		} else {
			showReport(input, deps)
			if (discography) {
				description = artistDiscography.playlistDescription(discography)
			} else if (source.kind === 'album') {
				const { artistName } = await playlists.fetchSourceNameAndArtist(
					source.uri
				)
				description =
					sortType === 'shuffle'
						? `Tracks from ${sourceName} by ${artistName} - created and shuffled ${shuffleMethod} using BoxsMix`
						: `Tracks from ${sourceName} by ${artistName} - created and ${action} by ${fullName} using BoxsMix`
			}
			if (
				!preferences.overwriteCustomDescription &&
				sources.uri.isPlaylistV1OrV2(source.uri)
			) {
				description =
					(await playlists.readCustomDescription(source.uri)) ?? description
			}
			if (description.length > 300) {
				description = `${description.slice(0, 296)}...`
			}
			const name = preferences.changeTitleOnCreate
				? `${sourceName} (${shortName})`
				: sourceName
			saved = await createSortedPlaylists(input, name, description, deps)
		}
		if (discography) artistDiscography.notifyComplete(discography)
		else {
			const label = {
				playlist: 'Playlist',
				artist: 'Artist',
				album: 'Album',
				likedSongs: 'Liked Songs',
				localFiles: 'Local Files',
			}[source.kind]
			const vibeSuffix = settings.getEnergyWaveShuffle()
				? ' with Vibe & Flow'
				: ''
			ui.notify(
				sortType === 'shuffle'
					? `${label} shuffled${vibeSuffix}!`
					: `${label} ${action} by ${fullName}!`
			)
		}
		return saved
	} catch (error) {
		if (target) {
			console.error('Error modifying current playlist:', error)
			ui.notify(
				error instanceof PlaylistOrderChangedError ||
					(error instanceof Error && error.message === MOVE_TIMEOUT)
					? error.message
					: 'An error occurred while modifying the current playlist.',
				true,
				8000
			)
		} else {
			console.error('Error creating or updating playlist:', error)
			ui.notify('An error occurred while creating the playlist.')
		}
		return null
	}
}
