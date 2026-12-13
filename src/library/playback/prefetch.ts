import { isArray } from 'effect/Array'
import { wait } from '../effects.ts'
import type { createGenreBlacklist } from '../genre-blacklist/controller.ts'
import type { createGenreTags } from '../genre-tags/controller.ts'
import type { GenreTrack } from '../genre-tags/types.ts'
import type { createQueueGenrePrefetch } from '../genres/queue-prefetch.ts'
import type { createNowPlayingData } from '../now-playing-data/controller.ts'
import type {
	MetadataTrack,
	NowPlayingTrack,
} from '../now-playing-data/dependencies.ts'
import { firstNonempty } from '../track-format.ts'

type QueueTrack = Pick<NowPlayingTrack, 'uri' | 'name' | 'album'> & {
	artists?: Array<NonNullable<GenreTrack['artists']>[number]>
	metadata?: GenreTrack['metadata'] & { album_uri?: string | null }
	external_ids?: GenreTrack['external_ids']
}
type UpcomingTracks = ReadonlyArray<QueueTrack | null | undefined>
type QueueSnapshot = {
	queued?: UpcomingTracks | null
	nextUp?: UpcomingTracks | null
}
export type QueueReader = {
	getQueue?():
		| QueueSnapshot
		| null
		| undefined
		| PromiseLike<QueueSnapshot | null | undefined>
}

type PrefetchDependencies = {
	getPlayerAPI: () => QueueReader | undefined
	isLocal: (uri: string) => boolean
	genreTags: Pick<
		ReturnType<typeof createGenreTags>,
		'settings' | 'fetchDisplayGenres'
	>
	genreBlacklist: Pick<
		ReturnType<typeof createGenreBlacklist>,
		'hasActiveRules' | 'prefetch'
	>
	nowPlayingData: Pick<
		ReturnType<typeof createNowPlayingData>,
		'hasPrefetchData' | 'prefetch'
	>
	prefetchQueueTursoCache: ReturnType<
		typeof createQueueGenrePrefetch
	>['prefetchQueueTursoCache']
}

function nextTrackMetadata(track: QueueTrack, uri: string) {
	const { metadata } = track
	let albumId = track.album?.uri?.split(':')[2]
	if (!albumId && metadata?.album_uri) {
		albumId = metadata.album_uri.split(':')[2]
	}
	const artists =
		isArray(track.artists) && track.artists.length > 0
			? track.artists
			: metadata?.artist_name || metadata?.artist_uri
				? [
						{
							name: firstNonempty(metadata.artist_name) ?? '',
							uri: firstNonempty(metadata.artist_uri) ?? null,
							id: metadata.artist_uri
								? metadata.artist_uri.split(':')[2]
								: null,
						},
					]
				: []
	return {
		uri,
		name: firstNonempty(track.name, metadata?.title) ?? '',
		artists,
		metadata: metadata ?? {},
		albumUri: albumId ? `spotify:album:${albumId}` : null,
		albumId,
		artistName: firstNonempty(artists[0]?.name, metadata?.artist_name) ?? '',
		track: { id: uri.split(':')[2], album: { id: albumId } },
	} satisfies MetadataTrack & GenreTrack
}

export function createPlaybackPrefetch({
	getPlayerAPI,
	isLocal,
	genreTags,
	genreBlacklist,
	nowPlayingData,
	prefetchQueueTursoCache,
}: PrefetchDependencies) {
	return async function prefetchNextTrackData() {
		if (!getPlayerAPI()?.getQueue) return
		const { showGenreTags, showGenreTagsNowPlaying } = genreTags.settings
		const shouldPrefetchDisplayGenres = Boolean(
			showGenreTags && showGenreTagsNowPlaying
		)
		const shouldPrefetchBlacklist = genreBlacklist.hasActiveRules()
		if (
			!shouldPrefetchDisplayGenres &&
			!shouldPrefetchBlacklist &&
			!nowPlayingData.hasPrefetchData()
		) {
			return
		}

		try {
			await wait(500)
			const queue = await getPlayerAPI()?.getQueue?.()
			const upcoming = [
				...(isArray(queue?.queued) ? queue.queued : []),
				...(isArray(queue?.nextUp) ? queue.nextUp : []),
			]
			const nextTrack = upcoming[0]
			if (!nextTrack?.uri || isLocal(nextTrack.uri)) return

			if (shouldPrefetchDisplayGenres || shouldPrefetchBlacklist) {
				await prefetchQueueTursoCache(upcoming, {
					shouldPrefetchDisplayGenres,
					shouldPrefetchBlacklist,
				}).catch(() => undefined)
			}

			const track = nextTrackMetadata(nextTrack, nextTrack.uri)
			const displayGenres = shouldPrefetchDisplayGenres
				? genreTags.fetchDisplayGenres(track).catch(() => undefined)
				: Promise.resolve()
			if (shouldPrefetchBlacklist) {
				void genreBlacklist
					.prefetch(track, displayGenres)
					.catch(() => undefined)
			}
			nowPlayingData.prefetch(track)
		} catch {
			// Playback continues when optional prefetch providers are unavailable.
		}
	}
}
