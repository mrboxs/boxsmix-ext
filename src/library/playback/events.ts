import type { createGenreBlacklist } from '../genre-blacklist/controller.ts'
import type { createGenreTags } from '../genre-tags/controller.ts'
import type { createNowPlayingData } from '../now-playing-data/controller.ts'

type PlaybackEventDependencies = {
	nowPlayingData: Pick<ReturnType<typeof createNowPlayingData>, 'display'>
	genreTags: Pick<
		ReturnType<typeof createGenreTags>,
		'displayGenreTags' | 'refreshOnSongChange'
	>
	genreBlacklist: Pick<ReturnType<typeof createGenreBlacklist>, 'onSongChange'>
	prefetchNextTrackData: () => Promise<void>
}

export function createLibraryPlaybackEvents({
	nowPlayingData,
	genreTags,
	genreBlacklist,
	prefetchNextTrackData,
}: PlaybackEventDependencies) {
	return {
		initialize() {
			void nowPlayingData.display()
			void genreTags.displayGenreTags()
			void prefetchNextTrackData()
		},
		onSongChange: async () => {
			if (await genreBlacklist.onSongChange()) return
			await Promise.allSettled([
				nowPlayingData.display(),
				genreTags.displayGenreTags(),
			])
			void prefetchNextTrackData()
			genreTags.refreshOnSongChange()
		},
	}
}
