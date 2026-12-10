import type { createBoxsmixCache } from '../cache.ts'
import type { createExtraColumnMetadataCache } from '../extra-columns/metadata-cache.ts'
import type { BoxsmixStoreValues } from '../models.ts'

export type LibraryMetadataCache = ReturnType<
	typeof createBoxsmixCache<BoxsmixStoreValues>
>
export type SetColumnMetadata = ReturnType<
	typeof createExtraColumnMetadataCache
>['set']

export const CACHE_EXPIRE_METADATA = 24 * 60 * 60 * 1000
export const CACHE_EXPIRE_PLAYCOUNTS = 1 * 60 * 60 * 1000
export const CACHE_EXPIRE_RELEASE_DATE = null
export const CACHE_EXPIRE_ARTIST_LISTENERS = 1 * 60 * 60 * 1000
export const CACHE_EXPIRE_AUDIO_FEATURES = null
export const CACHE_EXPIRE_PALETTE = null
export const BPM_KEY_CACHE_PREFIX = 'sp-bpmkey-v1-'

export function getAudioStatsCacheKey(trackId: string) {
	// Keep the persisted key format for existing audio stats.
	return `boxsmix-playlist-cache-v1-${trackId}-statstrue-lyricsfalse-modelstats-column`
}
