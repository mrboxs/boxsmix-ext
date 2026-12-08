import { wait } from '../effects.ts'
import { firstNonempty } from '../track-format.ts'
import {
	createNowPlayingBar,
	getNowPlayingBarElements,
	getRenderedData,
} from './bar.ts'
import type { MetadataTrack, NowPlayingDependencies } from './dependencies.ts'
import {
	getNowPlayingMetadataTrack,
	prefetchNowPlayingMetadata,
	readNowPlayingMetadata,
} from './metadata.ts'
import {
	bindNowPlayingSettings,
	createNowPlayingSettingsModal,
	syncNowPlayingSettingsControls,
} from './settings-modal.ts'
import { nowPlayingSettingsRow } from './settings-markup.ts'
import {
	createNowPlayingItem,
	defaultNowPlayingSettings,
	loadNowPlayingSettings,
	saveNowPlayingSettings,
} from './settings.ts'
import type { NowPlayingConfig, NowPlayingPosition } from './settings.ts'

const maxRetries = 10
const positions = ['title', 'artist'] as const

function activeItems(config: NowPlayingConfig, position: NowPlayingPosition) {
	return config[position].enabled ? config[position].items : []
}

function matchesTrackText(container: HTMLElement, text: string) {
	const visible = container.textContent
	return visible.includes(text) || visible.includes(text.split('(')[0].trim())
}

export function createNowPlayingData(deps: NowPlayingDependencies) {
	let settings = defaultNowPlayingSettings()
	let revision = 0
	let inFlight: { uri: string; widget: HTMLElement } | undefined
	let reconcileTimer: ReturnType<typeof setTimeout> | undefined
	let refreshTimer: ReturnType<typeof setTimeout> | undefined
	const showSettings = createNowPlayingSettingsModal(
		deps.escapeHtml,
		applySettings
	)
	const bar = createNowPlayingBar(deps, () =>
		showSettings(settings.config, false)
	)

	function cancelRender() {
		revision++
		inFlight = undefined
	}

	function isSpotifyTrack(uri: string) {
		return uri.startsWith('spotify:track:') && !deps.spotify.isLocalTrack(uri)
	}

	function activeSections() {
		return positions
			.map((position) => ({
				position,
				items: activeItems(settings.config, position),
			}))
			.filter(({ items }) => items.length > 0)
	}

	function hasPrefetchData() {
		return settings.enabled && activeSections().length > 0
	}

	function prefetch(track: MetadataTrack & { uri: string }) {
		if (!settings.enabled) return
		const types = new Set(
			activeSections().flatMap(({ items }) => items.map(({ type }) => type))
		)
		prefetchNowPlayingMetadata(deps.metadata, types, track)
	}

	function saveSettings() {
		saveNowPlayingSettings(deps.storage, settings)
	}

	function loadSettings() {
		clearTimeout(refreshTimer)
		cancelRender()
		settings = loadNowPlayingSettings(deps.storage)
	}

	function setEnabled(enabled: boolean) {
		const { title, artist } = settings.config
		settings.enabled = enabled
		if (!enabled) {
			title.enabled = false
			artist.enabled = false
		} else if (title.items.length === 0 && artist.items.length === 0) {
			title.enabled = true
			title.items.push(createNowPlayingItem('releaseDate', 'YYYY-MM-DD'))
		} else if (!title.enabled && !artist.enabled) {
			if (title.items.length > 0) title.enabled = true
			else artist.enabled = true
		}

		clearTimeout(refreshTimer)
		deps.onSettingsChange()
		void display(true)
	}

	function applySettings(config: NowPlayingConfig, refresh: boolean) {
		settings.config = structuredClone(config)
		settings.enabled = config.title.enabled || config.artist.enabled
		clearTimeout(refreshTimer)
		cancelRender()
		if (!settings.enabled) bar.cleanup()
		syncNowPlayingSettingsControls(settings.enabled)
		deps.onSettingsChange()

		if (refresh && settings.enabled) {
			refreshTimer = setTimeout(() => {
				bar.cleanup()
				void display(true)
			}, 50)
		}
	}

	function scheduleUiCheck(
		reconcileTags: (uri: string, trackInfo: HTMLElement | null) => void,
		delayMs = 150
	) {
		clearTimeout(reconcileTimer)
		reconcileTimer = setTimeout(() => {
			const uri = deps.spotify.getPlayingTrack()?.uri
			if (!uri || !isSpotifyTrack(uri)) return
			const elements = getNowPlayingBarElements()
			if (
				activeSections().some(
					({ position }) =>
						getRenderedData(elements[position])?.dataset.renderedForUri !== uri
				)
			) {
				void display()
			}
			reconcileTags(uri, elements.trackInfo)
		}, delayMs)
	}

	async function display(force = false) {
		const sections = activeSections()
		if (sections.length === 0) {
			cancelRender()
			bar.cleanup()
			return
		}

		const initialUri = deps.spotify.getPlayingTrack()?.uri
		if (!force && initialUri && isSpotifyTrack(initialUri)) {
			const elements = getNowPlayingBarElements()
			const ready = positions.every((position) => {
				const data = getRenderedData(elements[position])
				return activeItems(settings.config, position).length > 0
					? data?.dataset.renderedForUri === initialUri
					: !data
			})
			if (
				ready ||
				(inFlight?.uri === initialUri && inFlight.widget === elements.widget)
			) {
				return
			}
		}

		cancelRender()
		const run = revision
		const types = new Set(
			sections.flatMap(({ items }) => items.map(({ type }) => type))
		)
		let retryDelay = 250
		async function delayRetry() {
			await wait(retryDelay)
			retryDelay = Math.min(retryDelay * 1.5, 2000)
		}

		for (let retry = 0; retry < maxRetries && run === revision; retry++) {
			const playing = deps.spotify.getPlayingTrack()
			const uri = playing?.uri
			if (!uri) {
				await delayRetry()
				continue
			}
			if (!isSpotifyTrack(uri)) {
				inFlight = undefined
				bar.cleanup()
				return
			}

			const elements = getNowPlayingBarElements()
			const canRetry = retry < maxRetries - 1
			if (
				!elements.widget ||
				(!elements.title && !elements.artist) ||
				(canRetry && sections.some(({ position }) => !elements[position]))
			) {
				await delayRetry()
				continue
			}

			bar.cleanupOutside(elements.widget)
			for (const position of positions) {
				const container = elements[position]
				if (!container) continue
				if (activeItems(settings.config, position).length === 0) {
					bar.cleanup(container)
				} else {
					const data = getRenderedData(container)
					if (data && (force || data.dataset.renderedForUri !== uri)) {
						data.remove()
					}
				}
			}

			if (
				!force &&
				sections.every(
					({ position }) =>
						getRenderedData(elements[position])?.dataset.renderedForUri === uri
				)
			) {
				return
			}
			inFlight = { uri, widget: elements.widget }

			const track = getNowPlayingMetadataTrack({ ...playing, uri })
			const artistName =
				firstNonempty(
					playing.artists?.[0]?.name,
					playing.metadata?.artist_name
				) ?? ''
			const current = () =>
				run === revision && deps.spotify.getPlayingTrack()?.uri === uri
			try {
				const values = await readNowPlayingMetadata(deps.metadata, types, track)
				if (!current()) return

				const live = getNowPlayingBarElements()
				if (canRetry && sections.some(({ position }) => !live[position])) {
					await delayRetry()
					continue
				}
				if (live.widget) bar.cleanupOutside(live.widget)

				await Promise.all(
					sections.map(async ({ position, items }) => {
						let container = live[position]
						if (!container) return
						// The artist byline can update before Spotify replaces the previous title.
						if (position === 'artist' && sections.length === 1 && live.title) {
							for (let attempt = 0; attempt < 20 && current(); attempt++) {
								const title = live.title.isConnected
									? live.title
									: getNowPlayingBarElements().title
								if (!title || matchesTrackText(title, track.name)) break
								await wait(50)
							}
							if (!current()) return
							await wait(50)
						}
						const target = position === 'title' ? track.name : artistName
						for (let attempt = 0; attempt < 6 && current(); attempt++) {
							if (!container.isConnected) {
								container = getNowPlayingBarElements()[position]
							}
							if (!container || matchesTrackText(container, target)) break
							await wait(50)
						}
						if (!current()) return
						if (!container?.isConnected) {
							container = getNowPlayingBarElements()[position]
						}
						if (container) bar.render(container, position, items, track, values)
					})
				)
				return
			} catch (error) {
				if (!current()) return
				console.error('[BoxsMix] Error displaying Now Playing data:', error)
				await delayRetry()
			} finally {
				if (run === revision) inFlight = undefined
			}
		}
	}

	return {
		loadSettings,
		saveSettings,
		settingsRow: () => nowPlayingSettingsRow(settings.enabled),
		bindSettings: (root: ParentNode) => {
			bindNowPlayingSettings(root, setEnabled, () =>
				showSettings(settings.config, true)
			)
		},
		hasPrefetchData,
		prefetch,
		scheduleUiCheck,
		display,
	}
}
