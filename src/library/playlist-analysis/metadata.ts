import type { ProgressCallback } from '../batch.ts'
import type { AnalysisMetadataDependencies } from './dependencies.ts'
import type { AnalysisProgress, AnalysisTrack } from './types.ts'
import { analysisTrackId } from './types.ts'

export async function fetchAnalysisMetadata(
	tracks: Array<AnalysisTrack>,
	isLocal: (uri: string) => boolean,
	fetchGenres: (onProgress: ProgressCallback) => Promise<void>,
	updateProgress: AnalysisProgress,
	metadata: AnalysisMetadataDependencies
) {
	const ids = tracks.flatMap((track) => {
		const id = analysisTrackId(track)
		return id && !(track.uri && isLocal(track.uri)) ? [id] : []
	})
	const progress = { dates: 0, stats: 0, genres: 0, plays: 0 }
	const report = () => {
		updateProgress(
			`${Math.floor((progress.dates + progress.stats + progress.genres + progress.plays) / 4)}%`
		)
	}
	const update = (source: keyof typeof progress) => (percent: number) => {
		progress[source] = percent
		report()
	}
	report()
	const [withDates, statsMap, , withPlays] = await Promise.all([
		metadata.getReleaseDates(tracks, update('dates')),
		metadata.getAudioStats(ids, update('stats')),
		fetchGenres(update('genres')),
		metadata.getPlayCounts(tracks, update('plays')),
	])
	return { withDates, statsMap, withPlays }
}

export async function loadAnalysisImage(
	id: string,
	kind: 'artist' | 'album',
	metadata: AnalysisMetadataDependencies
) {
	const cleanId = id.split(':').at(-1)
	if (!cleanId || !/^[a-zA-Z0-9]{22}$/.test(cleanId)) return null
	try {
		const key = `${kind}_img_${cleanId}`
		let url = metadata.getCachedImage(key)
		if (url === undefined) {
			const sources = await (kind === 'artist'
				? metadata.getArtistImages(cleanId)
				: metadata.getAlbumImages(cleanId))
			if (sources?.length) {
				const sorted = sources.toSorted((a, b) => a.width - b.width)
				url = sorted[sorted.length > 1 ? 1 : 0].url
				metadata.cacheImage(key, url)
			}
		}
		if (url) {
			await new Promise<void>((resolve) => {
				const image = new Image()
				image.onload = () => resolve()
				image.onerror = () => resolve()
				image.src = url
			})
			return url
		}
	} catch {
		return null
	}
	return null
}
