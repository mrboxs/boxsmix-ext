import type { createPlaylistContents } from '../../spotify/playlist-contents.ts'
import { physicalPlaylistMethods } from '../../spotify/playlist-host.ts'
import type { PlaylistAPI } from '../../spotify/spicetify.ts'
import { wait } from '../effects.ts'
import { writePlaylistTracks } from '../playlist-writes.ts'
import type { Notify, PlaylistRow, PlaylistTarget } from './types.ts'

type Placement = { before: 'start' } | { after: { uri: string } }
type Attributes = { name?: string; description?: string }
type Rootlist = {
	getContents(): Promise<{
		items: Array<{ type: string; name?: string; uri: string }>
	}>
	createFolder(
		name: string,
		position: Placement
	): Promise<{ uri?: string } | null>
	createPlaylist(name: string, position: Placement): Promise<string>
}
type RootlistRequests = {
	post(
		url: string,
		body: Placement & { operation: 'move'; uris: Array<string> }
	): Promise<unknown>
}

type PlaylistActionAPI = Pick<PlaylistAPI, 'getContents' | 'move'> & {
	add(
		uri: string,
		tracks: Array<string>,
		position: { after: 'end' } | { before: 'start' }
	): Promise<void>
	remove(uri: string, tracks: Array<PlaylistRow>): Promise<void>
	clear?(uri: string): Promise<void>
	resync?(uri: string): Promise<unknown>
	getMetadata(uri: string): Promise<{ description?: string } | null | undefined>
	setAttributes(uri: string, attributes: Attributes): Promise<void>
}

type PlaylistSettings = {
	privatePlaylist: boolean
	changeDescriptionOnCreate: boolean
	placeInFolder: boolean
	folderName: string
	openAfterSort: boolean
}

type PlaylistDependencies = {
	api: PlaylistActionAPI
	contents: Pick<
		ReturnType<typeof createPlaylistContents>,
		'fetchAll' | 'invalidate'
	>
	clearViewSort: (uri: string, refresh: boolean) => void
	getRootlist: () => Rootlist | undefined
	getRootlistRequests: () => RootlistRequests | undefined
	getPlatformRootlistRequests: () => RootlistRequests | undefined
	setPermission: (
		uri: string,
		permission: 'VIEWER' | 'BLOCKED'
	) => Promise<void>
	getSettings: () => PlaylistSettings
	isLocal: (uri: string) => boolean
	toPlaylistPath: (uri: string) => string | undefined
	pushPath: (path: string) => void
	decodeDescription: (description: string) => string
	notify: Notify
}

export const PLAYLIST_LIMIT = 10000

export function createPlaylistWrites(deps: PlaylistDependencies) {
	const { api, contents, getSettings, notify } = deps
	const pendingFolders = new Map<string, Promise<string | null>>()

	async function findOrCreatePlaylistFolder(
		folderName: string,
		root: Rootlist | undefined
	) {
		if (!root) {
			console.error('Spicetify.Platform.RootlistAPI is not available.')
			notify('Error: Cannot manage folders.', true)
			return null
		}
		try {
			const { items } = await root.getContents()
			const existing = items.find(
				({ type, name }) => type === 'folder' && name === folderName
			)
			if (existing) return existing.uri
			const folder = await root.createFolder(folderName, { before: 'start' })
			if (folder?.uri) return folder.uri
			throw new Error('Folder creation did not return a valid URI.')
		} catch (error) {
			console.error(
				`Error in findOrCreatePlaylistFolder for "${folderName}":`,
				error
			)
			notify(`Error managing folder: ${folderName}`, true)
			return null
		}
	}

	async function placement(warnOnFallback = false): Promise<Placement> {
		const { placeInFolder, folderName } = getSettings()
		if (placeInFolder) {
			let pending = pendingFolders.get(folderName)
			if (!pending) {
				pending = findOrCreatePlaylistFolder(
					folderName,
					deps.getRootlist()
				).finally(() => {
					pendingFolders.delete(folderName)
				})
				pendingFolders.set(folderName, pending)
			}
			const uri = await pending
			if (uri) return { after: { uri } }
			if (warnOnFallback) {
				notify(
					'Failed to find/create folder. Creating playlist at the top.',
					true
				)
			}
		}
		return { before: 'start' }
	}

	async function updatePlaylistDescription(
		playlistUri: string,
		description: string
	) {
		const maxRetries = 12
		for (let attempt = 1; attempt <= maxRetries; attempt++) {
			try {
				await api.setAttributes(playlistUri, { description })
				await wait(1000)
				if ((await api.getMetadata(playlistUri))?.description === description) {
					return
				}
				throw new Error(
					"Verification failed: Description not updated on Spotify's side yet."
				)
			} catch (error) {
				if (attempt < maxRetries) await wait(5000)
				else {
					console.error(
						`[BoxsMix] Failed to set and verify playlist description for ${playlistUri.split(':')[2]} after ${maxRetries} attempts.`,
						error
					)
				}
			}
		}
	}

	async function createPlaylist(
		name = 'Sorted by Play Count',
		description = 'Created with Spotify Playlist Sorter'
	): Promise<PlaylistTarget> {
		if (!deps.getRootlistRequests()) {
			console.error('Spicetify APIs not available.')
			throw new Error('Spicetify APIs not available.')
		}
		const finalDescription = getSettings().changeDescriptionOnCreate
			? description
			: ''
		let uri: string
		try {
			const root = deps.getRootlist()
			if (!root) {
				throw new Error('RootlistAPI not available for folder creation.')
			}
			uri = await root.createPlaylist(name, await placement(true))
		} catch (error) {
			console.error('Internal playlist creation failed:', error)
			throw new Error('Failed to create playlist.', { cause: error })
		}
		if (!uri) throw new Error('Failed to create playlist after all attempts.')

		await wait(500)
		const visibility = deps.setPermission(
			uri,
			getSettings().privatePlaylist ? 'BLOCKED' : 'VIEWER'
		)
		if (finalDescription) void updatePlaylistDescription(uri, finalDescription)
		await visibility
		return { uri, id: uri.split(':')[2] }
	}

	async function moveInRootlist(
		uri: string,
		requests: RootlistRequests | undefined
	) {
		await requests?.post('sp://core-playlist/v1/rootlist', {
			operation: 'move',
			uris: [uri],
			...(await placement()),
		})
	}

	async function movePlaylistToTop(uri: string) {
		try {
			await moveInRootlist(uri, deps.getPlatformRootlistRequests())
		} catch (error) {
			console.warn(`Could not move playlist ${uri}.`, error)
		}
	}

	async function addPlaylistToLibrary(uri: string) {
		if (!uri) return
		try {
			await wait(250)
			await moveInRootlist(uri, deps.getRootlistRequests())
		} catch {
			// The Rootlist already contains playlists created through its API.
		}
	}

	async function navigateToPlaylist(playlist: { uri: string }, force = false) {
		if (!(getSettings().openAfterSort || force) || !playlist.uri) return
		deps.pushPath('/library')
		await wait(500)
		const path = deps.toPlaylistPath(playlist.uri)
		if (path) deps.pushPath(path)
		else {
			console.warn(
				'Could not determine path for new playlist URI:',
				playlist.uri
			)
		}
	}

	function preparePlaylistReplacement(uri: string) {
		contents.invalidate(uri)
		deps.clearViewSort(uri, false)
	}

	async function readPhysicalRows(uri: string) {
		const rows = await contents.fetchAll(uri, {}, undefined, {
			forceRefresh: true,
			requireComplete: true,
		})
		if (!rows) throw new Error('Could not read the full playlist contents.')
		return rows
	}

	async function readCompletePlaylistRows(uri: string) {
		return (await readPhysicalRows(uri)).map((row) => {
			if (!row?.uri) {
				throw new Error('Could not read the full playlist contents.')
			}
			return row
		})
	}

	async function removeTracksFromPlaylist(
		uri: string,
		items: Array<PlaylistRow>,
		{ maxRetries = 5, initialDelay = 1000, notifyOnFailure = true } = {}
	) {
		contents.invalidate(uri)
		const batchSize = 1500
		let removedCount = 0
		let failedCount = 0
		for (let start = 0; start < items.length; start += batchSize) {
			const batch = items.slice(start, start + batchSize)
			for (let attempt = 0; ; attempt++) {
				try {
					await api.remove(uri, batch)
					removedCount += batch.length
					break
				} catch (error) {
					console.error(
						`[BoxsMix] Platform API Error removing batch (Attempt ${attempt + 1}):`,
						error
					)
					if (attempt === maxRetries) {
						failedCount += batch.length
						if (notifyOnFailure) {
							notify('Failed to remove some tracks.', 'warning')
						}
						break
					}
					await wait(initialDelay * 2 ** attempt)
				}
			}
		}
		return { removedCount, failedCount }
	}

	async function clearPlaylistTracks(uri: string) {
		if (api.clear) {
			await api.clear(uri)
			return
		}
		const rows = await readCompletePlaylistRows(uri)
		if (rows.some((row) => !row.uid)) {
			throw new Error(
				'Could not identify all tracks to remove from the target playlist.'
			)
		}
		const { failedCount } = await removeTracksFromPlaylist(
			uri,
			rows.map(({ uri: trackUri, uid }) => ({ uri: trackUri, uid })),
			{
				maxRetries: 10,
				initialDelay: 2000,
				notifyOnFailure: false,
			}
		)
		if (failedCount > 0) {
			throw new Error(
				'Some existing tracks could not be removed from the target playlist.'
			)
		}
	}

	function validTrackUris(uris: ReadonlyArray<unknown>) {
		return uris.filter(
			(uri): uri is string =>
				typeof uri === 'string' &&
				(uri.startsWith('spotify:track:') || deps.isLocal(uri))
		)
	}

	function getReplacementTrackUris(uris: Array<string>) {
		const valid = validTrackUris(uris)
		if (valid.length > PLAYLIST_LIMIT) {
			console.warn('[BoxsMix] Truncated to 10,000 tracks (Spotify API limit).')
		}
		return valid.slice(0, PLAYLIST_LIMIT)
	}

	async function writeManagedPlaylistTracks(
		id: string,
		uris: Array<string>,
		replace: boolean
	) {
		const uri = `spotify:playlist:${id}`
		if (replace) preparePlaylistReplacement(uri)
		else contents.invalidate(uri)
		await writePlaylistTracks(uris, {
			clear: replace ? () => clearPlaylistTracks(uri) : undefined,
			append: (batch) => api.add(uri, batch, { after: 'end' }),
			readUris: async () =>
				(await readCompletePlaylistRows(uri)).map((row) => row.uri),
		})
		return uris.length
	}

	async function addTracksToPlaylist(id: string, uris: Array<string>) {
		const valid = validTrackUris(uris)
		if (valid.length === 0) return
		const uri = `spotify:playlist:${id}`
		contents.invalidate(uri)
		const readUris = async () =>
			(await readCompletePlaylistRows(uri)).map((row) => row.uri)
		await writePlaylistTracks(valid, {
			existingUris: await readUris(),
			append: (batch) => api.add(uri, batch, { after: 'end' }),
			readUris,
		})
	}

	async function replacePlaylistTracks(id: string, tracks: Array<string>) {
		await writeManagedPlaylistTracks(id, getReplacementTrackUris(tracks), true)
	}

	async function replaceManagedPlaylistTracks(
		id: string,
		tracks: Array<string>
	) {
		const valid = getReplacementTrackUris(tracks)
		if (valid.length === 0) {
			throw new Error('No valid tracks to add to the target playlist.')
		}
		await writeManagedPlaylistTracks(id, valid, true)
	}

	async function readCustomDescription(uri: string) {
		try {
			const description = (await api.getMetadata(uri))?.description
			if (description) {
				const decoded = deps.decodeDescription(description)
				if (decoded.trim() !== '' && !decoded.includes('BoxsMix')) {
					return decoded
				}
			}
		} catch (error) {
			console.warn('Could not fetch metadata to check description:', error)
		}
	}

	async function moveRowsToStart(
		uri: string,
		rows: Array<{ uri: string; uid: string }>
	) {
		const physical = physicalPlaylistMethods(api)
		if (physical?.move) await physical.move(uri, rows, { before: 'start' })
		else if (api.move) await api.move(uri, rows, { before: 'start' })
		else throw new Error('PlaylistAPI.move is not available.')
	}

	async function resync(uri: string) {
		contents.invalidate(uri)
		try {
			await api.resync?.(uri)
		} catch {
			// Reopening the view also refreshes the playlist.
		}
	}

	return {
		createPlaylist,
		addTracksToPlaylist,
		replacePlaylistTracks,
		replaceManagedPlaylistTracks,
		removeTracksFromPlaylist,
		getReplacementTrackUris,
		writeManagedPlaylistTracks,
		addPlaylistToLibrary,
		movePlaylistToTop,
		navigateToPlaylist,
		preparePlaylistReplacement,
		readPhysicalRows,
		readCustomDescription,
		moveRowsToStart,
		resync,
		setAttributes: (uri: string, attrs: Attributes) =>
			api.setAttributes(uri, attrs),
		prependTracks: (uri: string, tracks: Array<string>) =>
			api.add(uri, tracks, { before: 'start' }),
	}
}
