import {
	firstNonempty,
	formatPlayCount,
	formatReleaseDate,
} from '../track-format.ts'
import type {
	AudioStats,
	MetadataTrack,
	NowPlayingDependencies,
	NowPlayingMetadata,
	NowPlayingTrack,
	ReleaseDateDetails,
	TrueReleaseDateDetails,
} from './dependencies.ts'
import type { NowPlayingItem } from './settings.ts'

const audioTypes = ['tempo', 'energy', 'danceability', 'valence', 'key']

export function prefetchNowPlayingMetadata(
	metadata: NowPlayingMetadata,
	types: ReadonlySet<string>,
	track: MetadataTrack & { uri: string }
) {
	const trackId = track.uri.split(':')[2]
	const ignoreFailure = () => undefined
	if (types.has('releaseDate')) {
		void metadata.getReleaseDate(track).catch(ignoreFailure)
	}
	if (types.has('trueReleaseDate')) {
		void metadata.getTrueReleaseDate(track).catch(ignoreFailure)
	}
	if (types.has('playCount') && track.albumId) {
		void metadata.getPlayCount(track).catch(ignoreFailure)
	}
	if (types.has('popularity')) {
		void metadata.prefetchPopularity(trackId).catch(ignoreFailure)
	}
	if (audioTypes.some((type) => types.has(type))) {
		void metadata.getAudioStats([trackId]).catch(ignoreFailure)
	}
}

export function getNowPlayingMetadataTrack(
	track: NowPlayingTrack & { uri: string }
) {
	return {
		uri: track.uri,
		name: firstNonempty(track.name, track.metadata?.title) ?? '',
		albumUri: firstNonempty(track.album?.uri, track.metadata?.album_uri) ?? '',
		artists: track.artists ?? [],
		track: { external_ids: {} },
	}
}

type TrackValues = {
	releaseDate?: ReleaseDateDetails | null
	trueReleaseDate?: TrueReleaseDateDetails | null
	playCount?: number | string | null
	popularity?: number | string | null
	audio?: AudioStats
}

export async function readNowPlayingMetadata(
	metadata: NowPlayingMetadata,
	types: ReadonlySet<string>,
	track: ReturnType<typeof getNowPlayingMetadataTrack>
) {
	const { uri, name, albumUri } = track
	const trackId = uri.split(':')[2]
	const albumId = albumUri ? albumUri.split(':')[2] : ''
	const values: TrackValues = {}
	const requests: Array<Promise<unknown>> = []
	if (types.has('releaseDate')) {
		requests.push(
			metadata.getReleaseDate({ uri, name, albumUri }).then((value) => {
				values.releaseDate = value
			})
		)
	}
	if (types.has('trueReleaseDate')) {
		requests.push(
			metadata.getTrueReleaseDate(track).then((value) => {
				values.trueReleaseDate = value
			})
		)
	}
	if (types.has('playCount')) {
		requests.push(
			metadata
				.getPlayCount({ name, track: { id: trackId, album: { id: albumId } } })
				.then((value) => {
					values.playCount = value?.playCount
				})
		)
	}
	if (types.has('popularity')) {
		requests.push(
			metadata.getPopularity(trackId).then((value) => {
				values.popularity = value
			})
		)
	}
	if (audioTypes.some((type) => types.has(type))) {
		requests.push(
			metadata.getAudioStats([trackId]).then((stats) => {
				values.audio = stats[trackId]
			})
		)
	}
	await Promise.all(requests)
	return values
}

function hasValue<T>(
	value: T
): value is Exclude<T, null | undefined | 'N/A' | -1> {
	return value != null && value !== 'N/A' && value !== -1
}

function formatTempo(value: number, format: NowPlayingItem['format']) {
	if (Number.isNaN(value) || value <= 0) return '―'
	const rounded = Math.round(value)
	return format === 'raw' ? String(rounded) : `${rounded} BPM`
}

function formatAudioFeature(
	value: number,
	format: NowPlayingItem['format'],
	label: string
) {
	if (Number.isNaN(value)) return '―'
	const rounded = Math.round(value)
	switch (format ?? '') {
		case 'raw':
			return String(rounded)
		case 'decimal':
			return (value / 100).toFixed(2)
		case 'tier':
			if (value <= 20) return 'Very Low'
			if (value <= 40) return 'Low'
			if (value <= 60) return 'Medium'
			if (value <= 80) return 'High'
			return 'Very High'
		case 'with_unit':
			return `${rounded} ${label}`
		default:
			return `${rounded}%`
	}
}

function formatPopularity(value: number, format: NowPlayingItem['format']) {
	if (Number.isNaN(value)) return '―'
	const rounded = Math.round(value)
	switch (format ?? '') {
		case 'with_label':
			return `Pop: ${rounded}`
		case 'percentage':
			return `${rounded}%`
		case 'tier':
			if (rounded >= 90) return 'Global Hit'
			if (rounded >= 75) return 'Major Hit'
			if (rounded >= 55) return 'Popular'
			if (rounded >= 30) return 'Niche'
			return 'Underground'
		default:
			return String(rounded)
	}
}

const audioLabels = {
	energy: 'Energy',
	danceability: 'Dance',
	valence: 'Valence',
}

export function formatItemValue(
	values: TrackValues,
	{ type, format }: NowPlayingItem,
	formatKey: NowPlayingDependencies['formatKey']
) {
	switch (type) {
		case 'releaseDate':
		case 'trueReleaseDate': {
			const value =
				type === 'releaseDate'
					? values.releaseDate?.releaseDate
					: values.trueReleaseDate?.trueReleaseDate
			return hasValue(value)
				? formatReleaseDate(value, format ?? undefined)
				: null
		}
		case 'playCount':
			return hasValue(values.playCount)
				? formatPlayCount(values.playCount, format, true)
				: null
		case 'popularity':
			return hasValue(values.popularity)
				? formatPopularity(Number(values.popularity), format)
				: null
		case 'tempo':
			return hasValue(values.audio?.tempo)
				? formatTempo(Number(values.audio.tempo), format)
				: null
		case 'energy':
		case 'danceability':
		case 'valence': {
			const value = values.audio?.[type]
			return hasValue(value)
				? formatAudioFeature(Number(value), format, audioLabels[type])
				: null
		}
		case 'key':
			return values.audio
				? formatKey(
						values.audio.key_raw,
						values.audio.mode,
						format,
						values.audio.camelot
					)
				: null
		default:
			return null
	}
}
