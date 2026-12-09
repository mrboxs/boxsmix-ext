import type {
	DedicatedTrackSources,
	DedicatedUi,
	DedicatedPlaylistOperations,
	GeneratorOptions,
	GeneratorResult,
} from './dependencies.ts'
import type { DedicatedPreferences } from './settings.ts'
import type { DedicatedTargets } from './targets.ts'

const topTrackOptions = {
	topThisMonth: {
		range: 'short_term',
		name: 'This Month',
		description: 'from this month',
	},
	topLast6Months: {
		range: 'medium_term',
		name: 'Last 6 Months',
		description: 'from the last 6 months',
	},
	topAllTime: {
		range: 'long_term',
		name: 'All-Time',
		description: 'of all time',
	},
} as const

type TopTracksType = keyof typeof topTrackOptions

export function isTopTracksType(type: string): type is TopTracksType {
	return Object.hasOwn(topTrackOptions, type)
}

export async function generateTopTracks(
	type: TopTracksType,
	options: GeneratorOptions,
	{
		tracks,
		ui,
		playlists,
	}: {
		tracks: Pick<DedicatedTrackSources, 'getTopTracks'>
		ui: DedicatedUi
		playlists: Pick<DedicatedPlaylistOperations, 'navigateToPlaylist'>
	},
	preferences: DedicatedPreferences,
	targets: Pick<DedicatedTargets, 'savePlaylist'>
): Promise<GeneratorResult> {
	const { isHeadless = false, progressCallback } = options
	const showProcessing = !isHeadless && !progressCallback
	const updateProgress =
		progressCallback ??
		((message: string) => {
			if (!isHeadless) ui.setProgress(message)
		})
	if (showProcessing) ui.startProcessing()
	try {
		const { range, name, description } = topTrackOptions[type]
		updateProgress('Fetching...')
		const topTracks = await tracks.getTopTracks(
			range,
			preferences.topTracksLimit
		)
		if (topTracks.length === 0) {
			ui.showNotification(`No top tracks found for "${name}".`, true)
			return 'no-tracks'
		}
		const trackUris = topTracks.map((track) => track.uri)
		updateProgress('Creating...')
		const { playlist, wasUpdated } = await targets.savePlaylist(
			type,
			`Your top tracks ${description}, created by BoxsMix.`,
			trackUris,
			() => updateProgress('Saving...')
		)
		ui.showNotification(
			`Playlist "My Top Tracks: ${name}" ${wasUpdated ? 'updated' : 'created'} successfully!`
		)
		if (!isHeadless) await playlists.navigateToPlaylist(playlist)
		return 'saved'
	} catch (error) {
		console.error('Error creating top tracks playlist:', error)
		ui.showNotification('Failed to create top tracks playlist.', true)
		return 'failed'
	} finally {
		if (showProcessing) ui.resetButtons()
	}
}
