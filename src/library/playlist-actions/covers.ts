import { spotifyImageUrl } from '../../spotify/image-url.ts'
import { bytesToHex } from '../../spotify/metadata/binary.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import { request, wait } from '../effects.ts'

type CoverMetadata = {
	images?: ReadonlyArray<{ url?: unknown } | null> | null
}

type PlaylistCoverApi = {
	uploadImage(file: File): Promise<unknown>
	setAttributes(uri: string, attributes: { picture: string }): Promise<unknown>
	resync?(uri: string): Promise<unknown> | void
	getMetadata(uri: string): Promise<CoverMetadata | null | undefined>
}

type FetchWithSpotifyAuth = ReturnType<
	typeof createSpotifyMetadataClient
>['fetchWithSpotifyAuth']

export function isDefaultMosaicCover(url: string | null | undefined) {
	return Boolean(
		url &&
		(url.startsWith('spotify:mosaic:') ||
			url.includes('mosaic.scdn.co') ||
			url.includes('ab67616d'))
	)
}

async function readCoverBlob(url: string) {
	const response = await request(url)
	if (!response.ok) {
		throw new Error(`Failed to read playlist cover: HTTP ${response.status}`)
	}
	return response.blob()
}

export async function imageUrlToBase64(url: string) {
	const imageUrl = spotifyImageUrl(url)
	if (imageUrl.startsWith('spotify:')) {
		throw new Error('Unsupported URI scheme for image fetch')
	}
	const blob = await readCoverBlob(imageUrl)
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader()
		reader.onload = () => {
			if (typeof reader.result === 'string') resolve(reader.result)
			else reject(new Error('Failed to encode playlist cover'))
		}
		reader.onerror = () =>
			reject(reader.error ?? new Error('Failed to encode playlist cover'))
		reader.onabort = () =>
			reject(new DOMException('Playlist cover read aborted', 'AbortError'))
		reader.readAsDataURL(blob)
	})
}

export async function cropCoverToBase64(imageUrl: string) {
	if (imageUrl.startsWith('spotify:')) {
		throw new Error('Cannot convert spotify: URIs to base64 using canvas')
	}
	const image = await new Promise<HTMLImageElement>((resolve, reject) => {
		const element = new Image()
		element.crossOrigin = 'anonymous'
		element.onload = () => resolve(element)
		element.onerror = reject
		element.src = imageUrl
	})

	const canvas = document.createElement('canvas')
	const size = 640
	canvas.width = size
	canvas.height = size
	const context = canvas.getContext('2d')
	if (!context) {
		throw new Error('Could not create a canvas for the playlist cover')
	}
	const cropSize = Math.min(image.naturalWidth, image.naturalHeight)
	const x = (image.naturalWidth - cropSize) / 2
	const y = (image.naturalHeight - cropSize) / 2
	context.drawImage(image, x, y, cropSize, cropSize, 0, 0, size, size)
	return canvas.toDataURL('image/jpeg')
}

export function createPlaylistCoverWriter(
	getPlaylistApi: () => PlaylistCoverApi,
	fetchWithSpotifyAuth: FetchWithSpotifyAuth
) {
	async function uploadCover(
		playlistId: string,
		playlistUri: string,
		image: string | ArrayBuffer
	) {
		const data = typeof image === 'string' ? await readCoverBlob(image) : image
		const file = new File([data], 'cover.jpg', { type: 'image/jpeg' })
		const uploadToken = await getPlaylistApi().uploadImage(file)
		if (!uploadToken) throw new Error('Upload failed: No token returned')

		const response = await fetchWithSpotifyAuth(
			`https://spclient.wg.spotify.com/playlist/v2/playlist/${playlistId}/register-image`,
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ uploadToken }),
			},
			15000
		)
		if (!response?.ok) {
			throw new Error(`Registration failed: ${response?.status}`)
		}

		const hex = bytesToHex(new Uint8Array(await response.arrayBuffer()))
		const picture = hex.startsWith('0a14') ? hex.slice(4) : hex
		if (!picture) throw new Error('Registration failed: No image ID returned')
		await getPlaylistApi().setAttributes(playlistUri, { picture })
		const api = getPlaylistApi()
		if (typeof api.resync === 'function') await api.resync(playlistUri)
	}

	async function writeCover(
		playlistId: string,
		image: string | ArrayBuffer,
		maxRetries: number,
		retryInterval: number
	) {
		const playlistUri = `spotify:playlist:${playlistId}`
		for (let attempt = 1; attempt <= maxRetries; attempt++) {
			try {
				await uploadCover(playlistId, playlistUri, image)
				await wait(1500)
				const metadata = await getPlaylistApi().getMetadata(playlistUri)
				const coverUrl = metadata?.images?.[0]?.url
				if (
					typeof coverUrl === 'string' &&
					coverUrl &&
					!isDefaultMosaicCover(coverUrl)
				) {
					return
				}
				throw new Error(
					'Verification failed: Image not updated on Spotify side yet.'
				)
			} catch (error) {
				if (attempt < maxRetries) {
					await wait(retryInterval)
				} else {
					console.error(
						`[BoxsMix] Failed to set and verify playlist image for ${playlistId} after ${maxRetries} attempts.`,
						error
					)
				}
			}
		}
	}

	// Playlist creation continues while the cover upload retries.
	return function setPlaylistImage(
		playlistId: string,
		image: string | ArrayBuffer,
		maxRetries = 10,
		retryInterval = 4000
	) {
		void writeCover(playlistId, image, maxRetries, retryInterval)
	}
}
