export const RELEASE_FILTER_TYPES = new Set([
	'filterSingles',
	'filterEPs',
	'filterSinglesEPs',
	'filterCompilations',
	'filterAlbums',
	'filterAlbumsCompilations',
	'filterAlbumsEPsCompilations',
	'filterAlbumsEPsSingles',
	'filterAlbumsEPs',
])

export const GROUPING_SORT_TYPES = new Set([
	'filterAlbums',
	'filterAlbumsEPs',
	'filterAlbumsCompilations',
	'filterAlbumsEPsCompilations',
	'filterAlbumsEPsSingles',
])

export const FILTER_ONLY_TYPES = new Set([
	...RELEASE_FILTER_TYPES,
	'deduplicateOnly',
	'filterOnePerArtist',
	'filterLiked',
	'keepLiked',
	'removeTrashed',
	'excludeByPlaylist',
	'filterFollowedMain',
	'filterFollowedAny',
	'removeFollowed',
])

export const STANDARD_SORT_TYPES = new Set([
	'playCount',
	'popularity',
	'artistMonthlyListeners',
	'releaseDate',
	'trueReleaseDate',
	'artistReleaseDate',
])

export const AUDIO_SORT_TYPES = [
	'tempo',
	'energy',
	'danceability',
	'valence',
	'acousticness',
	'instrumentalness',
] as const
export type AudioSortType = (typeof AUDIO_SORT_TYPES)[number]

export const BASIC_SORT_TYPES = new Set([
	...STANDARD_SORT_TYPES,
	...FILTER_ONLY_TYPES,
	'tasteMatch',
	'shuffle',
	'averageColor',
	'sortByLiked',
])

export const DIRECT_SORT_TYPES = new Set([
	...BASIC_SORT_TYPES,
	...AUDIO_SORT_TYPES,
	'energyWave',
	'key',
])

export const METRIC_SORT_TYPES = new Set([
	...STANDARD_SORT_TYPES,
	...AUDIO_SORT_TYPES,
	'averageColor',
	'energyWave',
	'key',
	'tasteMatch',
])

export const LOCAL_CONVERSION_SORT_TYPES = new Set([
	...STANDARD_SORT_TYPES,
	...AUDIO_SORT_TYPES,
	'tasteMatch',
	'averageColor',
	'energyWave',
	'deduplicateOnly',
	'filterOnePerArtist',
	'excludeByPlaylist',
])

export function isFilterOnly(sortType: string, ascending: boolean) {
	return (
		FILTER_ONLY_TYPES.has(sortType) &&
		!(ascending && GROUPING_SORT_TYPES.has(sortType))
	)
}

export function getSortTypeInfo(
	sortType: string,
	useEnergyWaveShuffle: boolean
) {
	const infoMap: Partial<
		Record<string, { fullName: string; shortName: string }>
	> = {
		playCount: { fullName: 'play count', shortName: 'PlayCount' },
		popularity: { fullName: 'popularity', shortName: 'Popularity' },
		artistMonthlyListeners: {
			fullName: 'artist monthly listeners',
			shortName: 'Monthly Listeners',
		},
		releaseDate: { fullName: 'release date', shortName: 'ReleaseDate' },
		trueReleaseDate: { fullName: 'true release date', shortName: 'True Date' },
		artistReleaseDate: {
			fullName: 'artist & release date',
			shortName: 'Artist & Date',
		},

		shuffle: {
			fullName: useEnergyWaveShuffle
				? 'random order with Vibe & Flow'
				: 'random order',
			shortName: 'Shuffle',
		},
		averageColor: { fullName: 'album color', shortName: 'Color' },
		deduplicateOnly: {
			fullName: 'removing duplicates',
			shortName: 'Deduplicated',
		},
		filterLiked: { fullName: 'excluding Liked Songs', shortName: 'Unliked' },
		keepLiked: {
			fullName: 'keeping only Liked Songs',
			shortName: 'Liked Only',
		},
		sortByLiked: { fullName: 'liked status', shortName: 'Liked' },
		filterSingles: { fullName: 'keeping only singles', shortName: 'Singles' },
		filterEPs: { fullName: 'keeping only EPs', shortName: 'EPs' },
		filterSinglesEPs: {
			fullName: 'keeping only singles & EPs',
			shortName: 'Singles & EPs',
		},
		filterAlbumsEPs: {
			fullName: 'keeping only albums & EPs',
			shortName: 'Albums & EPs',
		},
		filterAlbumsCompilations: {
			fullName: 'keeping only albums & compilations',
			shortName: 'Albums & Compilations',
		},
		filterAlbumsEPsCompilations: {
			fullName: 'keeping only albums, EPs & compilations',
			shortName: 'Albums, EPs & Compilations',
		},
		filterAlbumsEPsSingles: {
			fullName: 'keeping only albums, EPs & singles',
			shortName: 'Albums, EPs & Singles',
		},
		filterCompilations: {
			fullName: 'keeping only compilations',
			shortName: 'Compilations',
		},
		filterAlbums: { fullName: 'keeping only albums', shortName: 'Albums' },
		removeTrashed: { fullName: 'removing trashed songs', shortName: 'Clean' },
		excludeByPlaylist: {
			fullName: 'excluding playlist tracks',
			shortName: 'Filtered',
		},
		filterFollowedMain: {
			fullName: 'keeping only main followed artists',
			shortName: 'Followed Main',
		},
		filterFollowedAny: {
			fullName: 'keeping only followed artists',
			shortName: 'Followed Any',
		},
		removeFollowed: {
			fullName: 'excluding unfollowed artists',
			shortName: 'Unfollowed',
		},
		filterOnePerArtist: {
			fullName: 'keeping one track per artist',
			shortName: 'One per Artist',
		},
		energyWave: { fullName: 'energy wave', shortName: 'Energy Wave' },
		tempo: { fullName: 'tempo (BPM)', shortName: 'Tempo' },
		energy: { fullName: 'energy', shortName: 'Energy' },
		danceability: { fullName: 'danceability', shortName: 'Danceability' },
		valence: { fullName: 'valence', shortName: 'Valence' },
		acousticness: { fullName: 'acousticness', shortName: 'Acousticness' },
		instrumentalness: {
			fullName: 'instrumentalness',
			shortName: 'Instrumentalness',
		},
		key: { fullName: 'key (Camelot)', shortName: 'Key' },
		tasteMatch: { fullName: 'taste profile match', shortName: 'Taste Match' },
		default: { fullName: 'default order', shortName: 'Default' },
		current: { fullName: 'current order', shortName: 'Current' },
	}

	return infoMap[sortType] ?? { fullName: sortType, shortName: sortType }
}
