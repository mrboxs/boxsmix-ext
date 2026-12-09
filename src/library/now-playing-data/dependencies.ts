import type { NowPlayingStorage } from './settings.ts'

type NowPlayingArtist = { name?: string | null; uri?: string | null }
type PlaybackMetadata = {
	title?: string | null
	artist_name?: string | null
	artist_uri?: string | null
	album_uri?: string | null
}

export type NowPlayingTrack = {
	uri?: string | null
	name?: string | null
	artists?: Array<NowPlayingArtist> | null
	album?: { uri?: string | null } | null
	metadata?: PlaybackMetadata | null
}

export type MetadataTrack = {
	uri?: string
	name: string
	albumUri?: string | null
	albumId?: string | null
	artistName?: string
	artists?: Array<NowPlayingArtist>
	metadata?: PlaybackMetadata
	track?: {
		id?: string
		album?: { id?: string | null }
		external_ids?: { isrc?: string }
	}
}

export type AlbumLinkDetails = {
	albumUri?: string | null
	albumId?: string | null
	album?: { id?: string | null } | null
}

export type ReleaseDateDetails = AlbumLinkDetails & { releaseDate?: unknown }
export type TrueReleaseDateDetails = AlbumLinkDetails & {
	trueReleaseDate?: unknown
	trueAlbumId?: string | null
	_exactAlbumIdFound?: boolean
}

type NumericMetadata = number | string | null
export type AudioStats = {
	tempo?: NumericMetadata
	energy?: NumericMetadata
	danceability?: NumericMetadata
	valence?: NumericMetadata
	key_raw?: number | null
	mode?: number | null
	camelot?: string | null
}

export type NowPlayingMetadata = {
	getReleaseDate: (
		track: MetadataTrack
	) => Promise<ReleaseDateDetails | null | undefined>
	getTrueReleaseDate: (
		track: MetadataTrack,
		force?: boolean
	) => Promise<TrueReleaseDateDetails | null | undefined>
	getPlayCount: (
		track: MetadataTrack
	) => Promise<{ playCount?: NumericMetadata } | null | undefined>
	getPopularity: (id: string) => Promise<NumericMetadata | undefined>
	prefetchPopularity: (id: string) => Promise<unknown>
	getAudioStats: (
		ids: Array<string>
	) => Promise<Record<string, AudioStats | undefined>>
}

export type NowPlayingDependencies = {
	storage: NowPlayingStorage
	metadata: NowPlayingMetadata
	spotify: {
		getPlayingTrack: () => NowPlayingTrack | null | undefined
		isLocalTrack: (uri: string) => boolean
		navigate: (path: string) => void
	}
	formatKey: (
		key: AudioStats['key_raw'],
		mode: AudioStats['mode'],
		format?: string | null,
		camelot?: string | null
	) => string
	escapeHtml: (text: string, fallback?: string) => string
	notify: (message: string, error?: boolean) => void
	onSettingsChange: () => void
}
