import { getPaletteSync } from 'colorthief'
import { spotifyHex } from '../../spotify/metadata/binary.ts'
import type { createSpotifyMetadataClient } from '../../spotify/metadata/client.ts'
import type { MetadataGraphQL } from '../../spotify/metadata/types.ts'
import type { ProgressCallback } from '../batch.ts'
import type { AlbumColor } from '../playlist-actions/types.ts'
import { firstNonempty } from '../track-format.ts'
import { CACHE_EXPIRE_PALETTE } from './cache.ts'
import type { LibraryMetadataCache } from './cache.ts'
import type { createCoreMetadata } from './core.ts'

type ColorMetadataDependencies = {
	Spicetify: { GraphQL: MetadataGraphQL }
	idb: Pick<LibraryMetadataCache, 'get' | 'getMany' | 'set'> &
		Partial<Pick<LibraryMetadataCache, 'setMany'>>
	maxAssetAge: number
} & Pick<ReturnType<typeof createCoreMetadata>, 'fetchAlbumMetadataBatch'> &
	Pick<ReturnType<typeof createSpotifyMetadataClient>, 'fetchWithSpotifyAuth'>

type RGBColor = [number, number, number]
type AlbumImage = { url: string }
type AlbumImageData = {
	albumUnion?: {
		coverArt?: { sources?: ReadonlyArray<AlbumImage> | null } | null
	} | null
}
type AlbumCoverResponse = {
	cover_group?: {
		image?: Array<{
			file_id?: string | null
			width?: number | null
		} | null> | null
	} | null
}

export function createColorMetadata({
	Spicetify,
	idb,
	maxAssetAge,
	fetchAlbumMetadataBatch,
	fetchWithSpotifyAuth,
}: ColorMetadataDependencies) {
	const { GraphQL } = Spicetify
	const dominantColorCache = new Map<string, { ts: number; data: RGBColor }>()

	function getCachedDominantColor(
		src: string,
		entityUri: string | null | undefined
	) {
		for (const key of [firstNonempty(entityUri) ?? src, src]) {
			const cached = key && dominantColorCache.get(key)
			if (cached && Date.now() - cached.ts < maxAssetAge) return cached.data
		}
	}

	const getDominantColor = async (
		src: string,
		entityUri: string | null = null
	): Promise<RGBColor> => {
		const processFinalColor = (r: number, g: number, b: number): RGBColor => {
			const { h, s, l } = rgbToHsl(r, g, b)
			if (s > 0.75) {
				const cappedS = 0.75
				const hNorm = h / 360
				const q = l < 0.5 ? l * (1 + cappedS) : l + cappedS - l * cappedS
				const p = 2 * l - q
				const hue2rgb = (t: number) => {
					if (t < 0) t += 1
					if (t > 1) t -= 1
					if (t < 1 / 6) return p + (q - p) * 6 * t
					if (t < 1 / 2) return q
					if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
					return p
				}
				return [
					Math.round(hue2rgb(hNorm + 1 / 3) * 255),
					Math.round(hue2rgb(hNorm) * 255),
					Math.round(hue2rgb(hNorm - 1 / 3) * 255),
				]
			}
			return [r, g, b]
		}

		const cacheKey = firstNonempty(entityUri) ?? src
		const cached = getCachedDominantColor(src, entityUri)
		if (cached) return cached

		if (entityUri) {
			try {
				let queryName: string | undefined
				let dataPath: Array<string | number> = []
				if (entityUri.includes(':playlist:')) {
					queryName = 'fetchExtractedColorForPlaylistEntity'
					dataPath = [
						'playlistV2',
						'images',
						'items',
						0,
						'extractedColors',
						'colorDark',
						'hex',
					]
				} else if (entityUri.includes(':album:')) {
					queryName = 'fetchExtractedColorForAlbumEntity'
					dataPath = [
						'albumUnion',
						'coverArt',
						'extractedColors',
						'colorDark',
						'hex',
					]
				} else if (entityUri.includes(':artist:')) {
					queryName = 'fetchExtractedColorForArtistEntity'
					dataPath = [
						'artistUnion',
						'visuals',
						'avatarImage',
						'extractedColors',
						'colorDark',
						'hex',
					]
				}

				if (queryName) {
					const res = await Spicetify.GraphQL.Request<unknown>(
						GraphQL.Definitions[queryName],
						{ uri: entityUri }
					)

					let current = res?.data
					for (const key of dataPath) {
						if (current === undefined || current === null) break
						current = (current as Record<string | number, unknown>)[key]
					}

					if (typeof current === 'string' && current.startsWith('#')) {
						const hex = current.replace('#', '')
						const r = parseInt(hex.substring(0, 2), 16)
						const g = parseInt(hex.substring(2, 4), 16)
						const b = parseInt(hex.substring(4, 6), 16)
						const finalColor = processFinalColor(r, g, b)
						if (cacheKey) {
							dominantColorCache.set(cacheKey, {
								ts: Date.now(),
								data: finalColor,
							})
							void idb.set('palettes', cacheKey, finalColor)
						}
						if (src) {
							dominantColorCache.set(src, { ts: Date.now(), data: finalColor })
							void idb.set('palettes', src, finalColor)
						}
						return finalColor
					}
				}
			} catch (e) {
				console.warn(
					'[BoxsMix] Native color extraction failed, falling back to ColorThief',
					e
				)
			}
		}

		if (!src || src.startsWith('spotify:')) return [40, 40, 40]

		return new Promise<RGBColor>((resolve) => {
			const img = new Image()
			img.crossOrigin = 'anonymous'
			img.onload = () => {
				try {
					const canvas = document.createElement('canvas')
					canvas.width = 50
					canvas.height = 50
					const ctx = canvas.getContext('2d')
					if (!ctx) return resolve([40, 40, 40])
					ctx.drawImage(img, 0, 0, 50, 50)
					const data = ctx.getImageData(0, 0, 50, 50).data
					let r = 0,
						g = 0,
						b = 0,
						count = 0
					for (let i = 0; i < data.length; i += 4) {
						if (data[i + 3] < 128) continue
						r += data[i]
						g += data[i + 1]
						b += data[i + 2]
						count++
					}
					if (count === 0) return resolve([40, 40, 40])
					const finalColor = processFinalColor(
						Math.round(r / count),
						Math.round(g / count),
						Math.round(b / count)
					)
					dominantColorCache.set(src, { ts: Date.now(), data: finalColor })
					if (cacheKey) void idb.set('palettes', cacheKey, finalColor)
					void idb.set('palettes', src, finalColor)
					resolve(finalColor)
				} catch {
					resolve([40, 40, 40])
				}
			}
			img.onerror = () => resolve([40, 40, 40])
			img.src = src
		})
	}

	function rgbToHsl(r: number, g: number, b: number) {
		r /= 255
		g /= 255
		b /= 255
		const max = Math.max(r, g, b),
			min = Math.min(r, g, b)
		let h = NaN
		let s: number
		const l = (max + min) / 2

		if (max === min) {
			h = s = 0
		} else {
			const d = max - min
			s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
			switch (max) {
				case r:
					h = (g - b) / d + (g < b ? 6 : 0)
					break
				case g:
					h = (b - r) / d + 2
					break
				case b:
					h = (r - g) / d + 4
					break
			}
			h /= 6
		}
		return { h: h * 360, s, l }
	}

	function loadImageDirectly(imageUrl: string) {
		if (imageUrl.startsWith('spotify:')) {
			return Promise.reject(
				new Error('Cannot load spotify: URIs directly with crossOrigin')
			)
		}
		return new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image()
			img.crossOrigin = 'anonymous'
			img.onload = () => resolve(img)
			img.onerror = () => {
				const error = new Error(
					`Failed to load image directly from ${imageUrl}`
				)
				reject(error)
			}
			img.src = imageUrl
		})
	}

	async function getPaletteAnalysis(imageUrl: string): Promise<AlbumColor> {
		try {
			const img = await loadImageDirectly(imageUrl)
			const palette = getPaletteSync(img, { colorCount: 5, colorSpace: 'rgb' })

			if (!palette?.length) {
				throw new Error('ColorThief could not extract a palette.')
			}

			const paletteHsl = palette.map((color) => {
				const { r, g, b } = color.rgb()
				return rgbToHsl(r, g, b)
			})
			const dominantHsl = paletteHsl[0]

			const MONOCHROME_SATURATION_THRESHOLD = 0.1
			const isMonochrome = paletteHsl.every(
				(color) => color.s < MONOCHROME_SATURATION_THRESHOLD
			)

			return {
				isMonochrome: isMonochrome,
				dominantHsl: dominantHsl,
			}
		} catch (error) {
			console.error('Failed to get palette analysis:', error)
			throw error
		}
	}

	async function fetchAlbumColorsBatch(
		albumIds: ReadonlyArray<string | null | undefined> | null | undefined,
		options: {
			onProgress?: ProgressCallback | null
			isCancelled?: () => boolean
		} | null = {}
	) {
		const { onProgress, isCancelled = () => false } = options ?? {}
		const uniqueIds = [
			...new Set(
				(albumIds ?? [])
					.filter((id): id is string => Boolean(id))
					.map((id) =>
						id.startsWith('spotify:album:') ? id.split(':')[2] : id
					)
			),
		]
		const results = new Map<string, AlbumColor>()
		if (uniqueIds.length === 0) return results

		const cachedMap = await idb.getMany(
			'palettes',
			uniqueIds,
			CACHE_EXPIRE_PALETTE
		)
		if (isCancelled()) return results

		const missingIds: Array<string> = []
		for (const id of uniqueIds) {
			const cached = cachedMap.get(id) as Partial<AlbumColor> | null | undefined
			if (cached?.dominantHsl) {
				results.set(id, cached as AlbumColor)
			} else {
				missingIds.push(id)
			}
		}

		if (missingIds.length === 0) {
			onProgress?.(100)
			return results
		}

		const workItems: Array<{ id: string; url: string }> = []
		const META_BATCH_SIZE = 500
		for (let i = 0; i < missingIds.length; i += META_BATCH_SIZE) {
			if (isCancelled()) break
			const chunk = missingIds.slice(i, i + META_BATCH_SIZE)
			try {
				const metaMap = await fetchAlbumMetadataBatch(
					chunk.map((id) => `spotify:album:${id}`)
				)
				for (const id of chunk) {
					const imgs = metaMap.get(id)?.images
					const url = imgs?.at(-1)?.url
					if (url) workItems.push({ id, url })
				}
			} catch (e) {
				console.warn('[BoxsMix] fetchAlbumColorsBatch metadata batch failed', e)
			}
			onProgress?.(
				Math.min(
					10,
					Math.round(
						(Math.min(i + META_BATCH_SIZE, missingIds.length) /
							missingIds.length) *
							10
					)
				)
			)
		}

		if (workItems.length === 0 || isCancelled()) {
			if (onProgress && !isCancelled()) onProgress(100)
			return results
		}

		const CONCURRENCY = 30
		const FLUSH_SIZE = 60
		let idx = 0
		let completed = 0
		let pendingSaves: Array<{ key: string; val: AlbumColor }> = []
		const flushSaves = async () => {
			if (!idb.setMany || pendingSaves.length === 0) return
			const batch = pendingSaves
			pendingSaves = []
			try {
				await idb.setMany('palettes', batch)
			} catch {}
		}

		const worker = async () => {
			while (idx < workItems.length && !isCancelled()) {
				const item = workItems[idx++]
				try {
					const analysis = await getPaletteAnalysis(item.url)
					results.set(item.id, analysis)
					pendingSaves.push({ key: item.id, val: analysis })
					if (pendingSaves.length >= FLUSH_SIZE) await flushSaves()
				} catch {}
				completed++
				onProgress?.(10 + Math.round((completed / workItems.length) * 90))
			}
		}

		await Promise.all(
			Array.from({ length: Math.min(CONCURRENCY, workItems.length) }, worker)
		)
		await flushSaves()
		if (onProgress && !isCancelled()) onProgress(100)
		return results
	}

	async function getAlbumColorAnalysis(albumId: string) {
		const cachedAnalysis = (await idb.get(
			'palettes',
			albumId,
			CACHE_EXPIRE_PALETTE
		)) as AlbumColor | null
		if (cachedAnalysis) {
			return cachedAnalysis
		}

		try {
			let images: ReadonlyArray<AlbumImage> | undefined
			try {
				const albMap = await fetchAlbumMetadataBatch([
					`spotify:album:${albumId}`,
				])
				const albMeta = albMap.get(albumId)
				if (albMeta?.images.length) images = albMeta.images
			} catch {}

			if (!images) {
				try {
					const hexId = spotifyHex(albumId)
					const res = await fetchWithSpotifyAuth(
						`https://spclient.wg.spotify.com/metadata/4/album/${hexId}?market=from_token&alt=json`,
						{ headers: { Accept: 'application/json' } },
						10000
					)
					if (res?.ok) {
						const body = (await res.json()) as AlbumCoverResponse | null
						if (Array.isArray(body?.cover_group?.image)) {
							const coverImages = body.cover_group.image.flatMap((img) => {
								const fileId = img?.file_id
								if (typeof fileId !== 'string' || !fileId.trim()) return []
								return [
									{
										url: `https://i.scdn.co/image/${fileId}`,
										width: firstNonempty(img?.width) ?? 0,
									},
								]
							})
							if (coverImages.length > 0) {
								coverImages.sort((a, b) => b.width - a.width)
								images = coverImages
							}
						}
					}
				} catch {}
			}

			if (!images) {
				const res = await Spicetify.GraphQL.Request<AlbumImageData>(
					Spicetify.GraphQL.Definitions.getAlbum,
					{
						uri: `spotify:album:${albumId}`,
						locale: 'en',
						offset: 0,
						limit: 1,
					}
				)
				const sources = res?.data?.albumUnion?.coverArt?.sources
				if (sources?.length) {
					images = sources
				} else {
					throw new Error(
						`No images found for album ${albumId} via Internal APIs`
					)
				}
			}

			const imageUrl = images[images.length - 1].url
			const analysisData = await getPaletteAnalysis(imageUrl)

			await idb.set('palettes', albumId, analysisData)
			return analysisData
		} catch (error) {
			console.warn(
				`Could not get palette analysis for album ${albumId}:`,
				error
			)
			await idb.set('palettes', albumId, null)
			return null
		}
	}

	return {
		getCachedDominantColor,
		getDominantColor,
		fetchAlbumColorsBatch,
		getAlbumColorAnalysis,
	}
}
