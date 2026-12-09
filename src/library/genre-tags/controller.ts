import { firstNonempty } from '../track-format.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import { createCollectionGenreModal } from './collection-modal.ts'
import { createGenreDetailsWindow } from './details-window.ts'
import { createDisplayGenres } from './display-genres.ts'
import { genreTagIconSvg } from './icons.ts'
import { createGenrePlaylistLookup } from './navigation.ts'
import { createGenreSettingsModal } from './settings-modal.ts'
import {
	defaultGenreTagsSettings,
	loadGenreTagsSettings,
	saveGenreTagsSettings,
} from './settings.ts'
import { createGenreTagsView, getPlayingGenreDetails } from './tags.ts'
import type { GenreTrack } from './types.ts'

function readLocalTrack(uri: string): GenreTrack | undefined {
	const parts = uri.split(':')
	if (parts.length < 6) return undefined
	const decode = (part: string) => decodeURIComponent(part.replace(/\+/g, ' '))
	return {
		name: decode(parts[4]),
		artists: [{ name: decode(parts[2]) }],
		album: { name: decode(parts[3]) },
		uri,
	}
}

export function createGenreTags(deps: GenreTagsDependencies) {
	const { source, uri, data } = deps
	const settings = { ...defaultGenreTagsSettings }
	const findPlaylist = createGenrePlaylistLookup(deps)
	const display = createDisplayGenres(settings, deps)
	const showGenreTagsSettingsModal = createGenreSettingsModal(
		settings,
		deps,
		applySettingsChange
	)
	const detailWindow = createGenreDetailsWindow(
		deps,
		settings,
		findPlaylist,
		showGenreTagsSettingsModal
	)
	let menuRequest = 0
	const tags = createGenreTagsView(
		deps,
		settings,
		display,
		findPlaylist,
		(details, genres) => {
			menuRequest++
			detailWindow.showTrack(details, genres)
		}
	)
	const showPlaylistGenreModal = createCollectionGenreModal(
		deps,
		settings,
		detailWindow,
		findPlaylist
	)
	let contextMenuItem: ReturnType<typeof deps.toggleContextMenuItem> = null

	function invalidateCaches() {
		display.invalidate()
		tags.invalidate()
		deps.resetQueuePrefetch()
	}

	function applySettingsChange() {
		invalidateCaches()
		deps.onSettingsChange()
		const root =
			document.querySelector('.boxsmix-settings')?.shadowRoot ?? document
		const master = root.querySelector<HTMLInputElement>('#showGenreTagsToggle')
		if (master) master.checked = settings.showGenreTags
		const settingsButton = root.querySelector<HTMLButtonElement>(
			'#genreSourcesSettingsBtn'
		)
		if (settingsButton) settingsButton.disabled = !settings.showGenreTags
		const contextMenu = root.querySelector<HTMLInputElement>(
			'#showGenresContextMenuToggle'
		)
		if (contextMenu) contextMenu.checked = settings.showGenresContextMenu

		void tags.displayGenreTags()
		void tags.updateArtistPageGenres()
		const openTrack = detailWindow.getOpenTrackDetails()
		if (openTrack?.track) {
			detailWindow.showTrack(
				openTrack,
				() => display.fetchDisplayGenres(openTrack.track),
				true
			)
		} else detailWindow.refreshWindowDisplay()
	}

	function isCollection(selected: string) {
		return (
			selected.startsWith('spotify:playlist:') ||
			selected.startsWith('spotify:album:') ||
			source.isLikedSongsPage(selected) ||
			source.isLocalFilesPage(selected)
		)
	}

	async function openCollection(collectionUri: string, request: number) {
		try {
			let tracks: Array<GenreTrack>
			let title = 'Playlist'
			let coverUrl = ''
			const isAlbum = uri.isAlbum(collectionUri)
			if (isAlbum) {
				tracks = await source.getAlbumTracks(collectionUri.split(':')[2])
				try {
					const info = await source.getAlbumInfo(collectionUri)
					title = firstNonempty(info.title, tracks[0]?.albumName) ?? 'Album'
					coverUrl =
						firstNonempty(
							info.coverUrl,
							tracks[0]?.track?.album?.images?.[0]?.url
						) ?? ''
				} catch {
					title = firstNonempty(tracks[0]?.albumName) ?? 'Album'
				}
			} else if (source.isLikedSongsPage(collectionUri)) {
				tracks = await source.getLikedSongs()
				title = 'Liked Songs'
				coverUrl = 'https://misc.scdn.co/liked-songs/liked-songs-64.png'
			} else if (source.isLocalFilesPage(collectionUri)) {
				tracks = await source.getLocalFiles()
				title = 'Local Files'
				coverUrl = source.localFilesCover
			} else if (uri.isPlaylistV1OrV2(collectionUri)) {
				tracks = await source.getPlaylistTracks(collectionUri.split(':')[2])
				const info = await source
					.getPlaylistInfo(collectionUri)
					.catch(() => null)
				title = firstNonempty(info?.title) ?? title
				coverUrl = info?.coverUrl ?? ''
			} else {
				deps.notify('Unsupported context for genre inspection', true)
				return
			}
			if (request !== menuRequest) return
			if (tracks.length === 0) {
				deps.notify('No tracks found in this collection', true)
				return
			}
			const catalogTracks = tracks.filter((track) => !uri.isLocal(track.uri))
			await showPlaylistGenreModal({
				uri: collectionUri,
				title,
				coverUrl,
				isAlbum,
				catalogTracks,
				localCount: tracks.length - catalogTracks.length,
			})
		} catch (error) {
			if (request !== menuRequest) return
			console.error('[BoxsMix] Failed to open playlist genres:', error)
			deps.notify('Could not inspect genres for this collection', true)
		}
	}

	function updateGenresContextMenu() {
		contextMenuItem = deps.toggleContextMenuItem(
			settings.showGenresContextMenu,
			contextMenuItem,
			'Show Genres',
			async ([selected]) => {
				if (!selected) return
				const request = ++menuRequest
				if (isCollection(selected)) {
					await openCollection(selected, request)
					return
				}
				try {
					const track = uri.isLocal(selected)
						? readLocalTrack(selected)
						: await data.getTrack(selected.split(':')[2])
					if (request !== menuRequest) return
					if (!track) {
						deps.notify('Could not fetch track details', true)
						return
					}
					const images = track.album?.images
					detailWindow.showTrack(
						{
							uri: track.uri || selected,
							name: firstNonempty(track.name) ?? 'Unknown Track',
							artistName:
								firstNonempty(track.artists?.[0]?.name) ?? 'Unknown Artist',
							coverUrl: firstNonempty(images?.[1]?.url, images?.[0]?.url) ?? '',
							track,
						},
						() => display.fetchDisplayGenres(track)
					)
				} catch (error) {
					if (request !== menuRequest) return
					console.error('[BoxsMix] Failed to open track genres:', error)
					deps.notify('Could not fetch track details', true)
				}
			},
			(uris) => {
				if (uris?.length !== 1) return false
				const selected = uris[0]
				try {
					return (
						selected.startsWith('spotify:track:') ||
						uri.isLocal(selected) ||
						isCollection(selected)
					)
				} catch {
					return false
				}
			},
			'genre-tag',
			genreTagIconSvg
		)
	}

	function refreshOnSongChange() {
		if (
			!settings.autoUpdateGenreModal ||
			!detailWindow.getOpenTrackDetails() ||
			detailWindow.isBlocking()
		) {
			return
		}
		const track = deps.getPlayingTrack()
		if (track?.uri && !uri.isLocal(track.uri)) {
			detailWindow.showTrack(getPlayingGenreDetails(track), () =>
				display.fetchDisplayGenres(track)
			)
		}
	}

	return {
		settings,
		loadSettings() {
			const loaded = loadGenreTagsSettings(deps.storage)
			Object.assign(settings, loaded)
			invalidateCaches()
		},
		saveSettings() {
			saveGenreTagsSettings(deps.storage, settings)
		},
		showGenreTagsSettingsModal,
		updateGenresContextMenu,
		displayGenreTags: tags.displayGenreTags,
		reconcileNowPlayingTags: tags.reconcileNowPlayingTags,
		updateArtistPageGenres: tags.updateArtistPageGenres,
		fetchDisplayGenres: display.fetchDisplayGenres,
		readTrackGenresForBlacklist: display.readTrackGenresForBlacklist,
		refreshWindowDisplay: detailWindow.refreshWindowDisplay,
		isBlocking: detailWindow.isBlocking,
		refreshOnSongChange,
	}
}
