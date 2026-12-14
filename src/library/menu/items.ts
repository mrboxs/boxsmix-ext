import type { SortMenuItem } from '../models.ts'
import type { AuditMode } from '../playlist-audit/types.ts'

type MenuActions = {
	openMixTools: () => void
	audit: (mode: AuditMode) => void | Promise<void>
	openVibeFilter: () => void | Promise<void>
	openGenreFilter: () => void | Promise<void>
	openGenreSettings: () => void
	openCustomFilter: () => void | Promise<void>
	convertToSpotify: () => void | Promise<void>
	createPlaylist: () => void
	openDynamicPlaylists: () => void
	analyze: () => void | Promise<void>
	openSettings: () => void
}

export function createMenuItems(
	actions: MenuActions,
	hasTrash: boolean
): Array<SortMenuItem> {
	return [
		{
			text: 'BPM & Key',
			sortType: 'playlistMixTools',
			onClick: actions.openMixTools,
		},
		{
			type: 'parent',
			text: 'Sort By',
			sortType: 'sortByParent',
			children: [
				{ text: 'Play Count', sortType: 'playCount', hasInnerButton: true },
				{ text: 'Popularity', sortType: 'popularity', hasInnerButton: true },
				{
					text: 'Monthly Listeners',
					sortType: 'artistMonthlyListeners',
					hasInnerButton: true,
				},
				{ type: 'divider' },
				{ text: 'Release Date', sortType: 'releaseDate', hasInnerButton: true },
				{
					text: 'True Release Date',
					sortType: 'trueReleaseDate',
					hasInnerButton: true,
				},
				{
					text: 'Artist & Date',
					sortType: 'artistReleaseDate',
					hasInnerButton: true,
				},
				{ type: 'divider' },
				{ text: 'Taste Match', sortType: 'tasteMatch', hasInnerButton: true },
				{ text: 'Energy Wave', sortType: 'energyWave', hasInnerButton: true },
				{ text: 'Liked Status', sortType: 'sortByLiked', hasInnerButton: true },
				{ text: 'Album Color', sortType: 'averageColor', hasInnerButton: true },
				{ type: 'divider' },

				{
					type: 'parent',
					text: 'Audio Features',
					sortType: 'audioFeaturesParent',
					children: [
						{ text: 'Tempo (BPM)', sortType: 'tempo', hasInnerButton: true },
						{ text: 'Energy', sortType: 'energy', hasInnerButton: true },
						{
							text: 'Danceability',
							sortType: 'danceability',
							hasInnerButton: true,
						},
						{ text: 'Valence', sortType: 'valence', hasInnerButton: true },
						{
							text: 'Acousticness',
							sortType: 'acousticness',
							hasInnerButton: true,
						},
						{
							text: 'Instrumentalness',
							sortType: 'instrumentalness',
							hasInnerButton: true,
						},
						{ text: 'Key (Camelot)', sortType: 'key', hasInnerButton: true },
					],
				},
			],
		},
		{
			type: 'parent',
			text: 'Quick Filters',
			sortType: 'quickFiltersParent',
			children: [
				{
					text: 'Remove Duplicates...',
					sortType: 'deduplicateOnly',
					onClick: () => actions.audit('duplicates'),
				},
				{
					text: 'Remove Unavailable...',
					sortType: 'unavailableTracks',
					onClick: () => actions.audit('unavailable'),
				},
				{ text: 'One Track per Artist', sortType: 'filterOnePerArtist' },
				...(hasTrash
					? [{ text: 'Remove Trashed', sortType: 'removeTrashed' }]
					: []),
				{ text: 'Exclude via Playlist...', sortType: 'excludeByPlaylist' },
				{
					type: 'divider',
				},
				{ text: 'Remove Liked', sortType: 'filterLiked' },
				{ text: 'Liked Only', sortType: 'keepLiked' },
				{
					type: 'divider',
				},
				{
					type: 'parent',
					text: 'Followed Artists',
					sortType: 'artistStatusParent',
					children: [
						{ text: 'Followed (Any)', sortType: 'filterFollowedAny' },
						{ text: 'Followed (Main)', sortType: 'filterFollowedMain' },
						{ text: 'Not Followed', sortType: 'removeFollowed' },
					],
				},
				{
					type: 'parent',
					text: 'Release Type',
					sortType: 'albumTypeFiltersParent',
					children: [
						{ text: 'Albums', sortType: 'filterAlbums', hasInnerButton: true },
						{
							text: 'Albums & EPs',
							sortType: 'filterAlbumsEPs',
							hasInnerButton: true,
						},
						{
							text: 'Albums, EPs & Singles',
							sortType: 'filterAlbumsEPsSingles',
							hasInnerButton: true,
						},
						{
							text: 'Albums & Compilations',
							sortType: 'filterAlbumsCompilations',
							hasInnerButton: true,
						},
						{
							text: 'Albums, EPs & Compilations',
							sortType: 'filterAlbumsEPsCompilations',
							hasInnerButton: true,
						},
						{ type: 'divider' },
						{ text: 'EPs', sortType: 'filterEPs' },
						{ text: 'Singles', sortType: 'filterSingles' },
						{ text: 'Singles & EPs', sortType: 'filterSinglesEPs' },
						{ text: 'Compilations', sortType: 'filterCompilations' },
					],
				},
			],
		},
		{
			type: 'parent',
			text: 'Advanced Filters',
			sortType: 'advancedFiltersParent',
			children: [
				{
					text: 'Vibe Filter',
					sortType: 'vibeFilter',
					onClick: actions.openVibeFilter,
				},
				{
					text: 'Genre Filter',
					sortType: 'genreFilter',
					hasSettingsButton: true,
					onSettingsClick: actions.openGenreSettings,
					onClick: actions.openGenreFilter,
				},
				{
					text: 'Custom Filter',
					sortType: 'customFilter',
					onClick: actions.openCustomFilter,
				},
			],
		},
		{
			text: 'Shuffle',
			sortType: 'shuffle',
			hasInnerPlayButton: true,
		},
		{
			text: 'Convert to Spotify',
			sortType: 'convertToSpotify',
			onClick: actions.convertToSpotify,
		},
		{
			type: 'divider',
		},
		{
			text: 'Create Playlist',
			sortType: 'createNewPlaylist',
			onClick: actions.createPlaylist,
		},
		{
			text: 'Dynamic Playlists',
			sortType: 'dynamicPlaylists',
			onClick: actions.openDynamicPlaylists,
		},
		{
			type: 'divider',
		},
		{
			text: 'Analyze Playlist',
			sortType: 'analyzeCurrentView',
			onClick: actions.analyze,
		},
		{
			type: 'divider',
		},
		{
			text: 'Settings',
			isSetting: true,
			onClick: actions.openSettings,
		},
	]
}
