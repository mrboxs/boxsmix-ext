import { isRecord } from '../../spotify/storage.ts'
import {
	readReactField,
	readTracklistFiber,
} from '../../spotify/tracklist-host.ts'
import { firstNonempty } from '../track-format.ts'
import type { PlayingTrack } from './dependencies.ts'
import { nativeButtonClasses } from './mounts.ts'
import type { LikeMounts } from './mounts.ts'
import {
	getDomArtistIds,
	getPlayingContext,
	readArtistIds,
	watchFeedSelector,
} from './tracks.ts'

const spotifyTrackPrefix = 'spotify:track:'
const propKeys = new Set([
	'children',
	'props',
	'memoizedProps',
	'pendingProps',
	'value',
	'item',
	'track',
	'data',
	'entity',
	'onAction',
	'onClick',
])

function findTrackUri(
	value: unknown,
	depth: number,
	visited = new Set<object>()
): string | undefined {
	if (typeof value !== 'object' || !value || depth <= 0 || visited.has(value)) {
		return
	}
	visited.add(value)
	if (isRecord(value)) {
		for (const uri of [value.uri, value.trackUri]) {
			if (typeof uri === 'string' && uri.startsWith(spotifyTrackPrefix)) {
				return uri
			}
		}
	}
	for (const [key, child] of Object.entries(value) as Array<
		[string, unknown]
	>) {
		if (!propKeys.has(key) && Number.isNaN(Number(key))) continue
		const match = findTrackUri(child, depth - 1, visited)
		if (match) return match
	}
}

function findViewTrack(view: HTMLElement, element: HTMLElement) {
	let target: HTMLElement | null = element
	while (target && view.contains(target)) {
		const props = findTrackUri(readReactField(target, '__reactProps$'), 6)
		if (props) return props
		let fiber = readTracklistFiber(target)
		for (let depth = 0; fiber && depth < 10; depth++, fiber = fiber.return) {
			if (
				fiber.stateNode instanceof Element &&
				!view.contains(fiber.stateNode)
			) {
				break
			}
			const uri = findTrackUri(fiber.pendingProps ?? fiber.memoizedProps, 4)
			if (uri) return uri
		}
		target = target.parentElement
	}
}

export function mountWatchFeedLikes(
	mounts: LikeMounts,
	playing: PlayingTrack | null | undefined
) {
	const mounted = new Set<HTMLElement>()
	let needsRetry = false
	for (const view of document.querySelectorAll<HTMLElement>(
		watchFeedSelector
	)) {
		const queue = view.querySelector<HTMLElement>(
			'button[data-testid="add-button"]'
		)
		const share = view.querySelector<HTMLElement>(
			'.main-watchFeed-shareButton, button[aria-label="Copy link to Song"], button[aria-label*="link" i]'
		)
		const action = queue ?? share
		const container = action?.parentElement
		const trackLink = view.querySelector('a[href*="/track/"]')
		const title = view.querySelector<HTMLElement>(
			'[data-flip-id^="wf-title-spotify:track:"]'
		)
		const trackId = /\/track\/([a-zA-Z0-9]+)/.exec(
			trackLink?.getAttribute('href') ?? ''
		)?.[1]
		const uri =
			(trackId
				? `${spotifyTrackPrefix}${trackId}`
				: title?.dataset.flipId?.replace('wf-title-', '')) ??
			(action && findViewTrack(view, action))
		if (!uri || !container) {
			needsRetry = true
			continue
		}

		const playlist =
			container.querySelector<HTMLElement>(
				'button[aria-label="Add to playlist"]:not(.boxsmix-like-button)'
			) ??
			container.querySelector<HTMLElement>(
				'button[aria-label="Add to Liked Songs"]:not(.boxsmix-like-button)'
			) ??
			container.querySelector<HTMLElement>(
				'button[aria-checked="true"]:not(.boxsmix-like-button)'
			) ??
			container.querySelector<HTMLElement>(
				'button[aria-checked="false"]:not(.boxsmix-like-button)'
			)
		const template = playlist ?? action
		const album = view.querySelector('a[href*="/album/"], a[href*=":album:"]')
		const artist = view.querySelector(
			'a[href*="/artist/"], a[href*=":artist:"]'
		)
		const playingTrack = playing?.uri === uri ? playing : null
		const playback = getPlayingContext(playingTrack)
		const artistIds = [
			...new Set([
				...getDomArtistIds(view),
				...readArtistIds(playingTrack?.artists),
			]),
		]
		const playingArtist = playingTrack?.metadata?.artist_uri?.split(':')[2]
		if (artistIds.length === 0 && playingArtist) artistIds.push(playingArtist)

		mounts.show(
			'watchFeed',
			{
				key: view,
				parent: playlist?.parentElement ?? container,
				before: playlist ?? queue?.nextSibling ?? null,
			},
			{
				uri,
				className: nativeButtonClasses(template, true),
				size: 30,
				style: {
					marginRight: '0px',
					marginTop: '1px',
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'center',
				},
				context: {
					id: firstNonempty(
						/album[/:]([a-zA-Z0-9]+)/.exec(
							album?.getAttribute('href') ?? ''
						)?.[1],
						playback.id
					),
					name: firstNonempty(album?.textContent.trim(), playback.name),
					trackName: firstNonempty(
						trackLink?.textContent.trim(),
						title?.textContent.trim(),
						playback.trackName
					),
					artistName: firstNonempty(
						artist?.textContent.trim(),
						playback.artistName
					),
				},
				artistIds,
			}
		)
		mounted.add(view)
	}
	mounts.clear('watchFeed', mounted)
	return needsRetry
}
