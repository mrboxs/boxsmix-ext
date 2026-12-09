import { NOW_PLAYING_DATA_CLASS } from '../now-playing-data/bar.ts'
import { createLikeButton } from './button.ts'
import type { LikeButtonDependencies } from './dependencies.ts'
import { createLikedLibrary } from './library.ts'
import { createLikeMenu } from './menu.ts'
import { createLikeMetadata } from './metadata.ts'
import { createLikeMounts } from './mounts.ts'
import { mountBarLike, mountSidebarLike } from './now-playing.ts'
import {
	bindLikeButtonSettings,
	getLocationOptions,
	likeButtonSettingsRow,
	loadLikeButtonSettings,
	readLocations,
	saveLikeButtonSettings,
} from './settings.ts'
import { installLikeButtonStyles, likeWrapperSelector } from './styles.ts'
import { createLikeTooltip } from './tooltip.ts'
import { createTrackRowLikes } from './track-rows.ts'
import { isLikeTrackUri, rowSelector } from './tracks.ts'
import { mountWatchFeedLikes } from './watch-feed.ts'

const internalSelector = `${likeWrapperSelector}, .like-button-tooltip, .boxsmix-custom-tooltip, .boxsmix-like-menu-root, .sp-extra-col-header, .sp-extra-col-cell, .sp-extra-col-skel, .sp-col-resizer, .sp-artist-header-wrapper, .${NOW_PLAYING_DATA_CLASS}, .boxsmix-genre-container`

export function createLikeButtonFeature(deps: LikeButtonDependencies) {
	let settings = { enabled: false, locations: readLocations(null) }
	let installed = false
	let locations = settings.locations
	let observer: MutationObserver | undefined
	let stopPlayer: (() => void) | undefined
	let removeStyles: (() => void) | undefined
	let playerTimer: ReturnType<typeof setTimeout> | undefined
	let retryTimer: ReturnType<typeof setTimeout> | undefined
	let songOverride:
		| { uri: string; previous: string | null | undefined }
		| undefined
	let pagePath: string | undefined

	const library = createLikedLibrary(deps)
	const metadata = createLikeMetadata(deps.metadata)
	const tooltip = createLikeTooltip()
	const menu = createLikeMenu({ ...deps, library, metadata })
	const mounts = createLikeMounts((props) =>
		createLikeButton(props, {
			...deps,
			library,
			metadata,
			tooltip,
			openMenu: menu.open,
			closeMenuFor: (element) => menu.closeFor(element),
		})
	)
	const rows = createTrackRowLikes(mounts, deps)

	function closeOverlays() {
		tooltip.hide()
		menu.close()
	}

	function refreshPlayer(attempt = 0) {
		if (!observer) return
		const playing = deps.spotify.getPlayingTrack()
		if (songOverride && playing?.uri !== songOverride.previous) {
			songOverride = undefined
		}
		const uri = songOverride?.uri ?? playing?.uri
		const supported = isLikeTrackUri(uri)
		let retry = false

		if (locations.nowPlayingBar && supported) {
			retry = !mountBarLike(mounts, uri, playing)
		} else mounts.clear('nowPlayingBar')
		if (locations.nowPlayingView && supported) {
			mountSidebarLike(mounts, uri, playing)
		} else mounts.clear('nowPlayingView')
		if (locations.watchFeed) {
			retry = mountWatchFeedLikes(mounts, playing) || retry
		} else mounts.clear('watchFeed')

		clearTimeout(retryTimer)
		if (retry && attempt < 15) {
			retryTimer = setTimeout(
				() => refreshPlayer(attempt + 1),
				Math.min(200 * 1.4 ** attempt, 2000)
			)
		}
	}

	function queuePlayerRefresh() {
		if (playerTimer !== undefined) return
		playerTimer = setTimeout(() => {
			playerTimer = undefined
			refreshPlayer()
		}, 0)
	}

	function onMutations(records: Array<MutationRecord>) {
		mounts.prune()
		let changed = false
		const affectedRows = new Set<HTMLElement>()
		for (const { target, type, addedNodes, removedNodes } of records) {
			if (!(target instanceof Element) || target.closest(internalSelector)) {
				continue
			}
			const native = (node: Node): node is Element =>
				node instanceof Element && !node.matches(internalSelector)
			const added = Array.from(addedNodes).filter(native)
			if (
				type !== 'attributes' &&
				added.length === 0 &&
				!Array.from(removedNodes).some(native)
			) {
				continue
			}
			changed = true
			if (!locations.trackRows) continue
			const row = target.closest<HTMLElement>(rowSelector)
			if (row) affectedRows.add(row)
			for (const element of added) {
				if (element instanceof HTMLElement && element.matches(rowSelector)) {
					affectedRows.add(element)
				} else {
					element
						.querySelectorAll<HTMLElement>(rowSelector)
						.forEach((child) => affectedRows.add(child))
				}
			}
		}
		for (const row of affectedRows) if (row.isConnected) rows.add(row)
		if (changed) queuePlayerRefresh()
	}

	function observe() {
		if (observer) return
		removeStyles = installLikeButtonStyles()
		const currentObserver = new MutationObserver(onMutations)
		observer = currentObserver
		currentObserver.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: [
				'aria-rowindex',
				'data-sp-track-uri',
				'href',
				'data-flip-id',
			],
		})
		stopPlayer = deps.spotify.onSongChange((uri) => {
			if (observer !== currentObserver) return
			const previous = deps.spotify.getPlayingTrack()?.uri
			songOverride = uri && uri !== previous ? { uri, previous } : undefined
			library.start()
			closeOverlays()
			refreshPlayer()
		})
	}

	function stopObserving() {
		observer?.disconnect()
		observer = undefined
		stopPlayer?.()
		stopPlayer = undefined
		songOverride = undefined
		clearTimeout(playerTimer)
		clearTimeout(retryTimer)
		playerTimer = undefined
		closeOverlays()
		removeStyles?.()
		removeStyles = undefined
		mounts.clear('trackRows')
		mounts.clear('nowPlayingBar')
		mounts.clear('nowPlayingView')
		mounts.clear('watchFeed')
	}

	function applyLocations() {
		locations = settings.locations
		if (!installed || !Object.values(locations).some(Boolean)) {
			stopObserving()
			return
		}
		observe()
		if (locations.trackRows) rows.scan()
		else mounts.clear('trackRows')
		refreshPlayer()
	}

	function dispose() {
		installed = false
		stopObserving()
		library.stop()
	}

	return {
		library,
		loadSettings() {
			settings = loadLikeButtonSettings(deps.storage)
		},
		saveSettings: () => saveLikeButtonSettings(deps.storage, settings),
		applySettings() {
			if (!settings.enabled) {
				dispose()
				return
			}
			installed = true
			library.start()
			applyLocations()
		},
		settingsRow: () => likeButtonSettingsRow(settings.enabled),
		bindSettings(root: ParentNode) {
			bindLikeButtonSettings(
				root,
				(enabled) => {
					settings.enabled = enabled
					deps.onSettingsChange()
				},
				() => {
					deps.openLocationSettings(
						getLocationOptions(settings.locations),
						(result) => {
							settings.locations = readLocations(result)
							deps.onSettingsChange()
							applyLocations()
							deps.onLocationsChange()
						}
					)
				}
			)
		},
		hasTrackRows: () => installed && locations.trackRows,
		onPageChange() {
			if (!installed) return
			library.start()
			const path = deps.getPathname()
			tooltip.hide()
			if (pagePath !== path) {
				menu.close()
				pagePath = path
			}
			mounts.prune()
			if (
				locations.trackRows &&
				(deps.getCurrentUri() || path?.startsWith('/search'))
			) {
				rows.scan()
			}
		},
		closeOverlays,
		dispose,
	}
}
