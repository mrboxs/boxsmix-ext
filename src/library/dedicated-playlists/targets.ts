import { firstNonempty } from '../track-format.ts'
import { wait } from '../effects.ts'
import {
	DEDICATED_PLAYLIST_COVERS,
	DEDICATED_PLAYLIST_DEFAULTS,
	generatePlaylistCover,
} from './cards.ts'
import type { DedicatedType } from './cards.ts'
import type { DedicatedPlaylistDependencies } from './dependencies.ts'
import { DEDICATED_KEYS, readSaved } from './settings.ts'
import type {
	CardOverride,
	DedicatedBehavior,
	DedicatedPreferences,
	DedicatedStorage,
} from './settings.ts'

export function readLinks(storage: DedicatedStorage) {
	return readSaved<Partial<Record<string, string>>>(
		storage,
		DEDICATED_KEYS.links,
		{}
	)
}

export function readCardMetadata(storage: DedicatedStorage) {
	return readSaved<Partial<Record<string, { name: string }>>>(
		storage,
		DEDICATED_KEYS.metadata,
		{}
	)
}

export function saveCardName(
	storage: DedicatedStorage,
	type: string,
	name?: string
) {
	const metadata = readCardMetadata(storage)
	if (name) metadata[type] = { name }
	else delete metadata[type]
	storage.setItem(DEDICATED_KEYS.metadata, JSON.stringify(metadata))
}

export function readOverrides(storage: DedicatedStorage) {
	return readSaved<Partial<Record<string, CardOverride>>>(
		storage,
		DEDICATED_KEYS.overrides,
		{}
	)
}

export function readBehaviors(storage: DedicatedStorage) {
	return readSaved<Partial<Record<string, DedicatedBehavior>>>(
		storage,
		DEDICATED_KEYS.behavior,
		{}
	)
}

export function createDedicatedTargets(
	{
		storage,
		playlists,
		cache,
		stats,
	}: Pick<
		DedicatedPlaylistDependencies,
		'storage' | 'playlists' | 'cache' | 'stats'
	>,
	preferences: DedicatedPreferences
) {
	async function getActiveUserPlaylistUris() {
		const pending = [...(await playlists.getRootlistItems())]
		const uris = new Set<string>()
		while (pending.length > 0) {
			const item = pending.pop()
			if (item?.type === 'playlist') uris.add(item.uri)
			if (item?.type === 'folder' && item.items) pending.push(...item.items)
		}
		return uris
	}

	function setLink(type: DedicatedType, uri?: string) {
		const links = readLinks(storage)
		if (uri) links[type] = uri
		else delete links[type]
		storage.setItem(DEDICATED_KEYS.links, JSON.stringify(links))
		saveCardName(storage, type)
	}

	async function setCover(
		type: DedicatedType,
		id: string,
		custom: CardOverride = {}
	) {
		const { title, sub } = DEDICATED_PLAYLIST_DEFAULTS[type]
		const customCover = custom.hasCustomImage
			? await cache.getCover(type)
			: null
		const image =
			firstNonempty(customCover) ??
			(await generatePlaylistCover(
				title,
				sub,
				await playlists.getUserDisplayName(),
				DEDICATED_PLAYLIST_COVERS[type]
			))
		await playlists.setPlaylistImage(id, image)
	}

	function trackCreation(type: DedicatedType) {
		void stats.increment(type).catch(() => undefined)
	}

	async function getOrCreateDedicatedPlaylist(
		type: DedicatedType,
		description: string
	) {
		const behavior = readBehaviors(storage)[type]
		const isUpdateEnabled = behavior === 'replace' || behavior === 'autoUpdate'
		const custom = readOverrides(storage)[type] ?? {}
		const name =
			firstNonempty(custom.name) ?? DEDICATED_PLAYLIST_DEFAULTS[type].name
		const playlistUri = isUpdateEnabled ? readLinks(storage)[type] : undefined

		if (playlistUri) {
			const active = await getActiveUserPlaylistUris()
			if (active.has(playlistUri)) {
				const id = playlistUri.split(':')[2]
				try {
					const meta = await playlists.getMetadata(playlistUri)
					if (meta) {
						const attributes: { name?: string; description?: string } = {}
						let updateDescription = true
						if (
							!playlists.getOverwriteCustomDescription() &&
							meta.description
						) {
							const text = document.createElement('textarea')
							text.innerHTML = meta.description
							updateDescription =
								text.value.trim() === '' || text.value.includes('BoxsMix')
						}
						if (updateDescription && meta.description !== description) {
							attributes.description = description
						}
						if (custom.name && meta.name !== custom.name) {
							attributes.name = custom.name
						}
						if (Object.keys(attributes).length > 0) {
							await playlists.setAttributes(playlistUri, attributes)
						}

						const coverUrl = meta.images?.[0]?.url
						if (
							preferences.setDedicatedPlaylistCovers &&
							(!coverUrl || playlists.isDefaultMosaicCover(coverUrl))
						) {
							void setCover(type, id, custom).catch((error) =>
								console.error('Failed to update custom playlist cover:', error)
							)
						}
					}
				} catch (error) {
					console.warn(
						'BoxsMix: Failed to check/update dedicated playlist metadata:',
						error
					)
				}
				await playlists.movePlaylistToTop(playlistUri)
				trackCreation(type)
				return { playlist: { id, uri: playlistUri, name }, wasUpdated: true }
			}
			console.debug(
				`[BoxsMix] Linked playlist ${playlistUri} is no longer in the user's library. A new one will be created.`
			)
			setLink(type)
		}

		const playlist = await playlists.createPlaylist(name, description)
		await wait(250)
		if (preferences.setDedicatedPlaylistCovers) {
			void setCover(type, playlist.id, custom).catch((error) =>
				console.error('Failed to generate or set custom playlist cover:', error)
			)
		}
		await playlists.addPlaylistToLibrary(playlist.uri)
		if (isUpdateEnabled) setLink(type, playlist.uri)
		trackCreation(type)
		return { playlist, wasUpdated: false }
	}

	async function savePlaylist(
		type: DedicatedType,
		description: string,
		uris: Array<string>,
		onSaving?: () => void
	) {
		const result = await getOrCreateDedicatedPlaylist(type, description)
		onSaving?.()
		const trackCount = await playlists.writeTracks(
			result.playlist.id,
			uris,
			result.wasUpdated
		)
		return { ...result, trackCount }
	}

	return { getActiveUserPlaylistUris, setCover, savePlaylist }
}

export type DedicatedTargets = ReturnType<typeof createDedicatedTargets>
