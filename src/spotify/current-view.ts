import type { BoxsmixHost } from './host.ts'

const likedSongsUri = 'spotify:collection:tracks'
const localFilesUri = 'spotify:collection:local-files'
const entityTypes = ['album', 'artist', 'playlist'] as const

export function getCurrentPlaylistName() {
	return (
		document
			.querySelector('.encore-text.encore-text-headline-large')
			?.textContent.trim() ?? null
	)
}

export function createCurrentView(
	uriApi: Pick<BoxsmixHost['URI'], 'fromString' | 'Type'>,
	getPathname: () => string | undefined
) {
	function getCurrentUri() {
		const path = getPathname()
		if (!path) return null
		const segments = path.split('/').filter(Boolean)
		for (const type of entityTypes) {
			const index = segments.indexOf(type)
			const id = index >= 0 ? segments[index + 1] : undefined
			if (id) return `spotify:${type}:${id}`
		}
		if (segments.includes('collection')) {
			if (segments.includes('tracks')) return likedSongsUri
			if (segments.includes('local-files')) return localFilesUri
		}
		return null
	}

	function isLikedSongsPage(uri: string | null | undefined) {
		if (typeof uri !== 'string' || !uri) return false
		try {
			const source = uriApi.fromString(uri)
			if (!source) return false
			return (
				source.type === uriApi.Type.COLLECTION && source.category === 'tracks'
			)
		} catch {
			return false
		}
	}

	function isLocalFilesPage(uri: string | null | undefined) {
		return uri === localFilesUri
	}

	return { getCurrentUri, isLikedSongsPage, isLocalFilesPage }
}
