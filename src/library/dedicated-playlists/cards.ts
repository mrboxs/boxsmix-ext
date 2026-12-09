/// <reference types="vite/client" />
import discoveryCoverUrl from '../../../assets/base-covers/discovery.jpg'
import newReleasesCoverUrl from '../../../assets/base-covers/newrel.jpg'
import topTracksCoverUrl from '../../../assets/base-covers/top.jpg'

type PlaylistCover = {
	imageUrl: string
	backgroundColor: string
	textColor: string
}

const COVER_TOP: PlaylistCover = {
	imageUrl: topTracksCoverUrl,
	backgroundColor: '#101913',
	textColor: '#75DF98',
}
const COVER_NEW: PlaylistCover = {
	imageUrl: newReleasesCoverUrl,
	backgroundColor: '#10191C',
	textColor: '#72D4DD',
}
const COVER_DISCOVERY: PlaylistCover = {
	imageUrl: discoveryCoverUrl,
	backgroundColor: '#161221',
	textColor: '#BBA0F2',
}

export const DEDICATED_PLAYLIST_COVERS = {
	topThisMonth: COVER_TOP,
	topLast6Months: COVER_TOP,
	topAllTime: COVER_TOP,
	followedReleasesChronological: COVER_NEW,
	recommendRecentVibe: COVER_DISCOVERY,
	recommendAllTime: COVER_DISCOVERY,
	pureDiscovery: COVER_DISCOVERY,
	randomGenreExplorer: COVER_DISCOVERY,

	default: COVER_TOP,
}

export const DEDICATED_PLAYLIST_DEFAULTS = {
	topThisMonth: {
		name: 'My Top Tracks: This Month',
		uiName: 'Top Tracks: This Month',
		title: 'Top Tracks',
		sub: 'This Month',
	},
	topLast6Months: {
		name: 'My Top Tracks: Last 6 Months',
		uiName: 'Top Tracks: Last 6 Months',
		title: 'Top Tracks',
		sub: 'Last 6 Months',
	},
	topAllTime: {
		name: 'My Top Tracks: All-Time',
		uiName: 'Top Tracks: All-Time',
		title: 'Top Tracks',
		sub: 'All-Time',
	},
	followedReleasesChronological: {
		name: 'New Releases: Followed',
		uiName: 'Followed Artist (Full)',
		title: 'New Releases',
		sub: 'Followed',
	},
	recommendRecentVibe: {
		name: 'Discovery: Recent Taste',
		uiName: 'Recent Vibe Discovery',
		title: 'Discovery',
		sub: 'Recent Vibe',
	},
	recommendAllTime: {
		name: 'Discovery: All-Time Taste',
		uiName: 'All-Time Discovery',
		title: 'Discovery',
		sub: 'All-Time',
	},
	pureDiscovery: {
		name: 'Pure Discovery',
		uiName: 'Pure Discovery',
		title: 'Discovery',
		sub: 'Pure',
	},
	randomGenreExplorer: {
		name: 'Random Genre Explorer',
		uiName: 'Random Genre Explorer',
		title: 'Genre Explorer',
		sub: 'Random',
	},
}

export type DedicatedType = keyof typeof DEDICATED_PLAYLIST_DEFAULTS

export function isDedicatedType(type: string): type is DedicatedType {
	return Object.hasOwn(DEDICATED_PLAYLIST_DEFAULTS, type)
}

export type DedicatedCard = {
	id: DedicatedType
	name: string
	description: string
	thumbnailUrl: string
	version?: string
	broken: boolean
}

export const playlistCardsData: Array<{
	title: string
	cards: Array<DedicatedCard>
}> = [
	{
		title: 'New Releases',
		cards: [
			{
				id: 'followedReleasesChronological',
				name: DEDICATED_PLAYLIST_DEFAULTS.followedReleasesChronological.uiName,
				description: 'Every new track from the artists you follow.',
				thumbnailUrl:
					DEDICATED_PLAYLIST_COVERS.followedReleasesChronological.imageUrl,
				broken: false,
			},
		],
	},
	{
		title: 'Discovery',
		cards: [
			{
				id: 'recommendRecentVibe',
				name: DEDICATED_PLAYLIST_DEFAULTS.recommendRecentVibe.uiName,
				description: 'Discover tracks matching your recent vibe.',
				thumbnailUrl: DEDICATED_PLAYLIST_COVERS.recommendRecentVibe.imageUrl,
				version: 'v4',
				broken: false,
			},
			{
				id: 'recommendAllTime',
				name: DEDICATED_PLAYLIST_DEFAULTS.recommendAllTime.uiName,
				description: 'Discover tracks matching your long-term taste.',
				thumbnailUrl: DEDICATED_PLAYLIST_COVERS.recommendAllTime.imageUrl,
				version: 'v4',
				broken: false,
			},
			{
				id: 'pureDiscovery',
				name: DEDICATED_PLAYLIST_DEFAULTS.pureDiscovery.uiName,
				description:
					'Discover tracks from new artists that match your musical taste.',
				thumbnailUrl: DEDICATED_PLAYLIST_COVERS.pureDiscovery.imageUrl,
				version: 'v4',
				broken: false,
			},
			{
				id: 'randomGenreExplorer',
				name: DEDICATED_PLAYLIST_DEFAULTS.randomGenreExplorer.uiName,
				description: 'Explore a random mix of 20 genres from across Spotify.',
				thumbnailUrl: DEDICATED_PLAYLIST_COVERS.randomGenreExplorer.imageUrl,
				broken: false,
			},
		],
	},

	{
		title: 'My Top Tracks',
		cards: [
			{
				id: 'topThisMonth',
				name: DEDICATED_PLAYLIST_DEFAULTS.topThisMonth.uiName,
				description: 'Your most played tracks from the last 4 weeks.',
				thumbnailUrl: DEDICATED_PLAYLIST_COVERS.topThisMonth.imageUrl,
				broken: false,
			},
			{
				id: 'topLast6Months',
				name: DEDICATED_PLAYLIST_DEFAULTS.topLast6Months.uiName,
				description: 'Your most played tracks from the last 6 months.',
				thumbnailUrl: DEDICATED_PLAYLIST_COVERS.topLast6Months.imageUrl,
				broken: false,
			},
			{
				id: 'topAllTime',
				name: DEDICATED_PLAYLIST_DEFAULTS.topAllTime.uiName,
				description: 'Your most played tracks of all time.',
				thumbnailUrl: DEDICATED_PLAYLIST_COVERS.topAllTime.imageUrl,
				broken: false,
			},
		],
	},
]

export async function generatePlaylistCover(
	titleText: string,
	subtitleText: string,
	userName: string,
	cover: PlaylistCover
) {
	const canvas = document.createElement('canvas')
	const ctx = canvas.getContext('2d')
	if (!ctx) throw new Error('Could not render the playlist cover.')
	const size = 640
	canvas.width = size
	canvas.height = size

	try {
		const baseImage = new Image()
		baseImage.src = cover.imageUrl
		await baseImage.decode()
		ctx.drawImage(baseImage, 0, 0, size, size)
	} catch {
		ctx.fillStyle = cover.backgroundColor
		ctx.fillRect(0, 0, size, size)
	}

	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'
	ctx.fillStyle = cover.textColor

	const safeUserName = userName || ''
	const safeTitleText = titleText || ''
	const safeSubtitleText = subtitleText || ''

	const displayName =
		safeUserName.length > 30
			? safeUserName.substring(0, 30) + '...'
			: safeUserName
	let userNameFontSize = 48
	ctx.font = `bold ${userNameFontSize}px 'SpotifyMixUI', sans-serif`
	const maxUserNameWidth = size * 0.8
	while (
		ctx.measureText(displayName).width > maxUserNameWidth &&
		userNameFontSize > 20
	) {
		userNameFontSize -= 2
		ctx.font = `bold ${userNameFontSize}px 'SpotifyMixUI', sans-serif`
	}
	const userNameY = size * 0.76
	if (displayName) {
		ctx.fillText(displayName, size / 2, userNameY, maxUserNameWidth)
	}

	const contentCenterY = size * 0.42
	const maxTitleWidth = size * 0.9
	const titleUpper = safeTitleText.toUpperCase()
	const subUpper = safeSubtitleText ? safeSubtitleText.toUpperCase() : ''

	let titleFontSize = 90
	ctx.font = `800 ${titleFontSize}px 'SpotifyMixUI', sans-serif`
	while (
		ctx.measureText(titleUpper).width > maxTitleWidth &&
		titleFontSize > 40
	) {
		titleFontSize -= 5
		ctx.font = `800 ${titleFontSize}px 'SpotifyMixUI', sans-serif`
	}

	let titleY = contentCenterY
	if (subUpper) {
		titleY = contentCenterY - titleFontSize * 0.2
	}

	ctx.fillText(titleUpper, size / 2, titleY, maxTitleWidth)

	if (subUpper) {
		const subFontSize = titleFontSize * 0.7
		ctx.font = `bold ${subFontSize}px 'SpotifyMixUI', sans-serif`
		const subY = titleY + titleFontSize * 0.95
		ctx.fillText(subUpper, size / 2, subY, maxTitleWidth)
	}

	return canvas.toDataURL('image/jpeg')
}
