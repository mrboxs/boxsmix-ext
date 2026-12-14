import type { BoxsmixHost } from '../../spotify/host.ts'
import type { Track } from '../../spotify/spicetify.ts'
import type { Spicetify as SpicetifyAPI } from '../../types/spicetify.d.ts'
import { copyIconSVG, pauseIconSvg, playIconSvg } from '../icons.ts'
import type { DisplayTrack } from '../track-details.ts'
import { firstNonempty } from '../track-format.ts'
import { copyText } from './clipboard.ts'

const linkIconSVG = `<svg width="14px" height="14px" viewBox="0 0 24 24" fill="none"><path d="M14 7H16C18.7614 7 21 9.23858 21 12C21 14.7614 18.7614 17 16 17H14M10 7H8C5.23858 7 3 9.23858 3 12C3 14.7614 5.23858 17 8 17H10M8 12H16" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`

const placeholderCover = '/api/placeholder/40/40'

type ImageCacheEntry =
	| string
	| { ts: number; data: string; width?: number | null }
type CoverSource = {
	url?: string | null
	width?: number | null
	height?: number | null
}
type CoverData = {
	tracks?: ReadonlyArray<{
		albumOfTrack?: {
			coverArt?: { sources?: ReadonlyArray<CoverSource | null> | null } | null
		} | null
	} | null> | null
}
type PlayerItem = Track & {
	isLocal?: boolean
	album?: DisplayTrack['album'] | null
}
type TrackPreviewHost = Pick<BoxsmixHost, 'showNotification'> & {
	URI: Partial<Pick<BoxsmixHost['URI'], 'isLocal'>>
	GraphQL: {
		Definitions: Record<string, unknown>
		Request(
			definition: unknown,
			variables: { uris: Array<string> }
		): Promise<SpicetifyAPI.GraphQL.Response<CoverData> | null | undefined>
	}
	Player: Pick<
		typeof SpicetifyAPI.Player,
		| 'addEventListener'
		| 'getDuration'
		| 'getProgress'
		| 'isPlaying'
		| 'playUri'
		| 'removeEventListener'
		| 'seek'
		| 'togglePlay'
	> & { data?: { item?: PlayerItem | null } | null }
}
type PreviewTrack = Pick<
	DisplayTrack,
	| 'uri'
	| 'name'
	| 'songTitle'
	| 'artistName'
	| 'allArtists'
	| 'artists'
	| 'durationMs'
	| 'durationMilis'
	| 'album'
	| 'track'
> & { images?: ReadonlyArray<Pick<CoverSource, 'url'> | null> | null }
type MiniPlayerOptions = {
	root?: HTMLElement | ShadowRoot
	rightSlotContent?: HTMLElement | null
	onTrackChange?: (uri: string, track: PreviewTrack) => void
	signal?: AbortSignal
}

function requireControl<T extends HTMLElement>(
	root: HTMLElement,
	selector: string
) {
	const control = root.querySelector<T>(selector)
	if (!control) throw new Error(`Missing mini player control ${selector}`)
	return control
}

function getClientX(event: MouseEvent | TouchEvent) {
	return 'touches' in event ? event.touches.item(0)?.clientX : event.clientX
}

export function createTrackPreview(
	Spicetify: TrackPreviewHost,
	FALLBACK_COVER_URI: string,
	spotifyImageCache: Map<string, ImageCacheEntry>
) {
	function createTrackRowMenu(
		shadowRoot: ShadowRoot,
		modalContainer: HTMLElement,
		getBottomOffset: number | (() => number) = 0
	) {
		let activeMenu: { element: HTMLDivElement; trigger: HTMLElement } | null =
			null
		const close = () => {
			if (activeMenu) {
				activeMenu.trigger.classList.remove('is-active')
				activeMenu.element.remove()
				activeMenu = null
			}
		}
		const open = (btn: HTMLElement | null | undefined) => {
			if (!btn) return
			if (activeMenu?.trigger === btn) {
				close()
				return
			}
			close()

			const {
				title = '',
				artist = '',
				trackLink = '',
				albumLink = '',
			} = btn.dataset

			const menuEl = document.createElement('div')
			menuEl.className = 'sp-row-menu'
			btn.classList.add('is-active')

			let itemsHtml = `<button class="sp-row-menu-item" data-action="copy-info">${copyIconSVG}<span>Copy Track Info</span></button>`
			if (trackLink) {
				itemsHtml += `<button class="sp-row-menu-item" data-action="copy-track-link">${linkIconSVG}<span>Copy Song Link</span></button>`
			}
			if (albumLink) {
				itemsHtml += `<button class="sp-row-menu-item" data-action="copy-album-link">${linkIconSVG}<span>Copy Album Link</span></button>`
			}
			menuEl.innerHTML = itemsHtml

			menuEl.addEventListener('click', (evt) => {
				evt.stopPropagation()
				const item =
					evt.target instanceof Element
						? evt.target.closest<HTMLButtonElement>('.sp-row-menu-item')
						: null
				if (!item) return
				const action = item.dataset.action
				let textToCopy = ''
				if (action === 'copy-info') textToCopy = `${title} - ${artist}`
				else if (action === 'copy-track-link') textToCopy = trackLink
				else if (action === 'copy-album-link') textToCopy = albumLink
				if (!textToCopy) return
				void copyText(textToCopy).then((copied) => {
					if (activeMenu?.element !== menuEl) return
					if (copied) close()
					else Spicetify.showNotification('Failed to copy to clipboard.', true)
				})
			})

			shadowRoot.appendChild(menuEl)
			activeMenu = { element: menuEl, trigger: btn }

			const btnRect = btn.getBoundingClientRect()
			const modalRect = modalContainer.getBoundingClientRect()
			const menuHeight = menuEl.offsetHeight || 110
			const extraOffset =
				typeof getBottomOffset === 'function'
					? getBottomOffset()
					: getBottomOffset || 0
			const availableBelow = modalRect.bottom - extraOffset - btnRect.bottom

			menuEl.style.top =
				availableBelow < menuHeight + 10
					? `${btnRect.top - modalRect.top - menuHeight - 4}px`
					: `${btnRect.bottom - modalRect.top + 4}px`
			menuEl.style.right = `${modalRect.right - btnRect.right}px`
		}
		return {
			close,
			open,
			isOpen: () => activeMenu !== null,
		}
	}

	function getCachedSpotifyImage(key: string | null | undefined, minSize = 0) {
		if (!key) return null
		const entry = spotifyImageCache.get(key)
		if (typeof entry === 'string') return entry
		if (!entry?.data) return null
		if (minSize > 0 && entry.width && entry.width < minSize) return null
		return entry.data
	}

	const inFlightCoverRequests = new Map<string, Promise<string>>()

	async function loadTrackCoverUrl(uri: string, minSize: number) {
		try {
			const res = await Spicetify.GraphQL.Request(
				Spicetify.GraphQL.Definitions.decorateContextTracks,
				{ uris: [uri] }
			)
			const sources = res?.data?.tracks?.[0]?.albumOfTrack?.coverArt?.sources
			if (!sources?.length) return FALLBACK_COVER_URI

			let largest = sources[0]
			let smallestSuitable: CoverSource | undefined
			for (const source of sources) {
				if (!source) continue
				const width = source.width ?? 0
				if (width > (largest?.width ?? 0)) largest = source
				if (
					width >= minSize &&
					(source.height ?? 0) >= minSize &&
					(!smallestSuitable || width < (smallestSuitable.width ?? 0))
				) {
					smallestSuitable = source
				}
			}
			const best = smallestSuitable ?? largest
			if (!best?.url) return FALLBACK_COVER_URI
			spotifyImageCache.set(uri, {
				ts: Date.now(),
				data: best.url,
				width: best.width,
			})
			return best.url
		} catch {
			return FALLBACK_COVER_URI
		}
	}

	function fetchTrackCoverUrl(uri: string, minSize: number) {
		const cached = getCachedSpotifyImage(uri, minSize)
		if (cached && cached !== FALLBACK_COVER_URI) return Promise.resolve(cached)

		const pending = inFlightCoverRequests.get(uri)
		if (pending) return pending

		const request = loadTrackCoverUrl(uri, minSize).finally(() => {
			inFlightCoverRequests.delete(uri)
		})
		inFlightCoverRequests.set(uri, request)
		return request
	}

	function createTrackImageObserver(
		rootElement: Element | Document | null,
		minSize = 32,
		rootMargin = '1000px'
	) {
		return new IntersectionObserver(
			(entries, obs) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue
					const img = entry.target
					obs.unobserve(img)
					if (!(img instanceof HTMLImageElement) || img.style.opacity === '1') {
						continue
					}

					const uri = img.dataset.trackUri
					if (!uri || !uri.startsWith('spotify:track:')) {
						img.style.opacity = '1'
						continue
					}

					const cached = getCachedSpotifyImage(uri)
					if (cached) {
						img.src = cached
						img.style.opacity = '1'
						continue
					}

					void fetchTrackCoverUrl(uri, minSize).then((url) => {
						img.src = url
						img.style.opacity = '1'
					})
				}
			},
			{ root: rootElement, rootMargin }
		)
	}

	function createMiniPlayerController({
		root = document.body,
		rightSlotContent,
		onTrackChange,
		signal,
	}: MiniPlayerOptions = {}) {
		const { Player } = Spicetify
		const lifecycle = new AbortController()
		const events = lifecycle.signal
		const styleId = 'sp-mini-player-style'
		const targetRoot =
			root instanceof ShadowRoot ? root : (root.shadowRoot ?? root)

		if (!targetRoot.querySelector(`#${styleId}`)) {
			const style = document.createElement('style')
			style.id = styleId
			style.textContent = `
        .sp-mini-player { display: flex; flex-direction: row; align-items: center; justify-content: space-between; padding: 12px 24px; flex-shrink: 0; border-top: 1px solid #333; background-color: #1c1c1c; box-sizing: border-box; width: 100%; position: relative; }
        .sp-mini-player-track-info { display: flex; align-items: center; gap: 12px; max-width: 300px; min-width: 200px; overflow: hidden; }
        .sp-mini-player-album-art { width: 40px; height: 40px; border-radius: 4px; background-color: #282828; flex-shrink: 0; object-fit: cover; }
        .sp-mini-player-text { display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
        .sp-mini-player-title { color: #fff; font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sp-mini-player-artist { color: #b3b3b3; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sp-mini-player-progress-container { position: absolute; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; color: #b3b3b3; font-size: 12px; width: min(400px, 35vw); }
        .sp-mini-player-btn { background-color: transparent; border: 0; color: #ffffff; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: color 0.2s ease; padding: 0; }
        .sp-mini-player-btn:hover { color: #1db954; }
        .sp-mini-player-time { min-width: 45px; font-variant-numeric: tabular-nums; }
        .sp-mini-player-time.current { text-align: right; }
        .sp-mini-player-time.duration { text-align: left; }
        .sp-mini-player-progress-bar { flex: 1; height: 4px; background-color: #4d4d4d; border-radius: 2px; cursor: pointer; position: relative; min-width: 0; }
        .sp-mini-player-progress-bar::before { content: ""; position: absolute; top: -8px; bottom: -8px; left: 0; right: 0; cursor: pointer; }
        .sp-mini-player-progress-hover { position: absolute; height: 100%; background-color: rgba(255, 255, 255, 0.4); border-radius: 2px; width: 0%; pointer-events: none; opacity: 0; transition: opacity 0.1s ease; }
        .sp-mini-player-progress-bar:hover .sp-mini-player-progress-hover { opacity: 1; }
        .sp-mini-player-progress-inner { position: absolute; height: 100%; background-color: #ffffff; border-radius: 2px; width: 0%; pointer-events: none; z-index: 1; will-change: width; }
        .sp-mini-player-progress-bar:hover .sp-mini-player-progress-inner { background-color: #1db954; }
        .sp-mini-player-progress-inner::after { content: ""; position: absolute; left: 100%; top: 50%; transform: translate(-50%, -50%); width: 12px; height: 12px; border-radius: 50%; background-color: #ffffff; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.5); opacity: 0; transition: opacity 0.1s ease; pointer-events: none; will-change: transform; }
        .sp-mini-player-progress-bar:hover .sp-mini-player-progress-inner::after, .sp-mini-player-progress-bar.is-dragging .sp-mini-player-progress-inner::after { opacity: 1; }
        .sp-mini-player-progress-tooltip { position: absolute; bottom: 100%; margin-bottom: 8px; transform: translateX(-50%); background-color: #242424; color: #ffffff; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 500; font-variant-numeric: tabular-nums; pointer-events: none; opacity: 0; transition: opacity 0.15s ease; box-shadow: 0 4px 8px rgba(0, 0, 0, 0.5); z-index: 10; white-space: nowrap; left: 0%; }
        .sp-mini-player-progress-bar:hover .sp-mini-player-progress-tooltip, .sp-mini-player-progress-bar.is-dragging .sp-mini-player-progress-tooltip { opacity: 1; }
        .sp-mini-player-right-slot { display: flex; align-items: center; justify-content: flex-end; margin-left: auto; }
      `
			targetRoot.appendChild(style)
		}

		const element = document.createElement('div')
		element.className = 'sp-mini-player'
		element.innerHTML = `
      <div class="sp-mini-player-track-info">
        <img class="sp-mini-player-album-art" src="${placeholderCover}" alt="" />
        <div class="sp-mini-player-text">
          <span class="sp-mini-player-title">Nothing Playing</span>
          <span class="sp-mini-player-artist">Unknown Artist</span>
        </div>
      </div>
      <div class="sp-mini-player-progress-container">
        <button class="sp-mini-player-btn" aria-label="Play/Pause">${playIconSvg}</button>
        <span class="sp-mini-player-time current">0:00</span>
        <div class="sp-mini-player-progress-bar">
          <div class="sp-mini-player-progress-hover"></div>
          <div class="sp-mini-player-progress-inner"></div>
          <div class="sp-mini-player-progress-tooltip">0:00</div>
        </div>
        <span class="sp-mini-player-time duration">0:00</span>
      </div>
      <div class="sp-mini-player-right-slot"></div>
    `

		const artEl = requireControl<HTMLImageElement>(
			element,
			'.sp-mini-player-album-art'
		)
		const titleEl = requireControl(element, '.sp-mini-player-title')
		const artistEl = requireControl(element, '.sp-mini-player-artist')
		const playBtn = requireControl<HTMLButtonElement>(
			element,
			'.sp-mini-player-btn'
		)
		const currTimeEl = requireControl(element, '.sp-mini-player-time.current')
		const durationEl = requireControl(element, '.sp-mini-player-time.duration')
		const progressBar = requireControl(element, '.sp-mini-player-progress-bar')
		const progressHover = requireControl(
			element,
			'.sp-mini-player-progress-hover'
		)
		const progressInner = requireControl(
			element,
			'.sp-mini-player-progress-inner'
		)
		const tooltipEl = requireControl(
			element,
			'.sp-mini-player-progress-tooltip'
		)

		artEl.addEventListener(
			'error',
			() => {
				if (artEl.getAttribute('src') !== placeholderCover) {
					artEl.src = placeholderCover
				}
			},
			{ signal: events }
		)

		let currentTrack: PreviewTrack | null = null
		let dragTrackKey: string | null = null
		let dragProgressRatio = 0
		let activeDurationMs = 0
		let pollTimer: number | null = null
		let imgRequestId = 0
		let lastSeekTime = 0
		let lastSeekTargetMs = 0

		const normalizeImgUrl = (url: string) => {
			if (url.startsWith('spotify:image:')) {
				return `https://i.scdn.co/image/${url.split(':')[2]}`
			}
			return url
		}

		const fmtTime = (ms: number) => {
			if (Number.isNaN(ms) || ms <= 0 || ms > 86400000) return '0:00'
			const totalSec = Math.floor(ms / 1000)
			const h = Math.floor(totalSec / 3600)
			const m = Math.floor((totalSec % 3600) / 60)
			const s = totalSec % 60
			return h > 0
				? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
				: `${m}:${s.toString().padStart(2, '0')}`
		}

		const updateVisualProgress = (ratio: number, currMs?: number) => {
			const clamped = Math.max(0, Math.min(1, ratio))
			progressInner.style.width = `${clamped * 100}%`
			const dur = activeDurationMs || Player.getDuration() || 0
			const safeMs =
				currMs != null &&
				currMs >= 0 &&
				currMs <= (dur || Infinity) &&
				currMs < 86400000
					? currMs
					: clamped * dur
			currTimeEl.textContent = fmtTime(safeMs)
		}

		const resolveArtwork = async (track: PreviewTrack) => {
			const currentToken = ++imgRequestId
			if (!track.uri) {
				artEl.src = placeholderCover
				return
			}
			if (track.uri.startsWith('spotify:local:')) {
				artEl.src = FALLBACK_COVER_URI
				return
			}
			const rawDirect = firstNonempty(
				track.images?.[0]?.url,
				track.album?.images?.[0]?.url,
				track.track?.album?.images?.[0]?.url
			)
			if (rawDirect) {
				artEl.src = normalizeImgUrl(rawDirect)
				return
			}
			if (track.uri.startsWith('spotify:track:')) {
				const resolvedUrl = await fetchTrackCoverUrl(track.uri, 40)
				if (currentToken !== imgRequestId) return
				if (resolvedUrl && resolvedUrl !== FALLBACK_COVER_URI) {
					artEl.src = normalizeImgUrl(resolvedUrl)
					return
				}
			}
			if (currentToken === imgRequestId) artEl.src = placeholderCover
		}

		const getPlayerActiveTrack = (): PreviewTrack | null => {
			const item = Player.data?.item
			if (!item) return null
			const isLocal =
				item.isLocal === true ||
				(item.uri &&
					(item.uri.startsWith('spotify:local:') ||
						Spicetify.URI.isLocal?.(item.uri)))
			const name =
				firstNonempty(item.name, item.metadata?.title) ?? 'Unknown Title'
			const artists = isLocal
				? undefined
				: item.artists?.map((a) => a.name).join(', ')
			const artist =
				firstNonempty(artists, item.metadata?.artist_name) ?? 'Unknown Artist'
			const durationMs =
				(typeof item.duration === 'number'
					? item.duration
					: item.duration?.milliseconds) ??
				(Player.getDuration() || 0)
			const rawImg = firstNonempty(
				item.album?.images?.[0]?.url,
				item.metadata?.image_url
			)
			const images = rawImg ? [{ url: normalizeImgUrl(rawImg) }] : []
			return {
				uri: item.uri,
				name,
				songTitle: name,
				allArtists: artist,
				artistName: artist,
				durationMs,
				images,
			}
		}

		const setTrack = (track: PreviewTrack | null | undefined, play = false) => {
			if (events.aborted || !track) return
			currentTrack = track
			const title =
				firstNonempty(track.songTitle, track.name) ?? 'Unknown Title'
			const artist =
				firstNonempty(track.allArtists, track.artistName) ??
				firstNonempty(track.artists?.map((a) => a.name).join(', ')) ??
				'Unknown Artist'
			activeDurationMs =
				firstNonempty(
					track.durationMs,
					track.durationMilis,
					track.track?.duration_ms
				) ??
				(Player.getDuration() || 0)

			titleEl.textContent = title
			titleEl.title = title
			artistEl.textContent = artist
			artistEl.title = artist
			durationEl.textContent = fmtTime(activeDurationMs)

			lastSeekTime = 0
			lastSeekTargetMs = 0
			updateVisualProgress(0, 0)

			void resolveArtwork(track)

			if (play) {
				updatePlayButton(true)
				if (track.uri) void Player.playUri(track.uri)
			}

			onTrackChange?.(track.uri, track)
		}

		const syncWithPlayer = () => {
			const active = getPlayerActiveTrack()
			if (active) setTrack(active)
		}

		const tick = () => {
			if (dragTrackKey !== null) return
			const rawProg = Player.getProgress() || 0
			const dur = Player.getDuration() || activeDurationMs || 0

			const prog = rawProg > 86400000 || rawProg < 0 ? 0 : rawProg

			if (Date.now() - lastSeekTime < 500) {
				if (Math.abs(prog - lastSeekTargetMs) < 1500) {
					lastSeekTime = 0
				} else {
					return
				}
			}

			const safeProg = dur > 0 && prog > dur ? 0 : prog
			const ratio = dur > 0 ? safeProg / dur : 0
			updateVisualProgress(ratio, safeProg)
			durationEl.textContent = fmtTime(dur)
		}

		const startPolling = () => {
			pollTimer ??= window.setInterval(tick, 50)
		}

		const stopPolling = () => {
			if (pollTimer !== null) {
				window.clearInterval(pollTimer)
				pollTimer = null
			}
		}

		const updatePlayButton = (isPlaying: boolean) => {
			playBtn.innerHTML = isPlaying ? pauseIconSvg : playIconSvg
			if (isPlaying) {
				startPolling()
			} else {
				stopPolling()
				tick()
			}
		}

		const onPlayPause: SpicetifyAPI.PlayerEventCallback<'onplaypause'> = (
			e
		) => {
			const isPaused = e?.data ? e.data.isPaused : !Player.isPlaying()
			updatePlayButton(!isPaused)
		}

		const onSongChange = () => {
			if (dragTrackKey !== null && dragTrackKey !== getPlayingTrackKey()) {
				onDragCancel()
			}
			syncWithPlayer()
		}

		const progressRatioAt = (clientX: number) => {
			const rect = progressBar.getBoundingClientRect()
			return Math.max(0, Math.min(1, (clientX - rect.left) / (rect.width || 1)))
		}

		const updateHover = (ratio: number, dur: number) => {
			progressHover.style.width = `${ratio * 100}%`
			tooltipEl.textContent = fmtTime(ratio * dur)
			tooltipEl.style.left = `${ratio * 100}%`
		}

		const onBarHoverMove = (e: MouseEvent) => {
			if (dragTrackKey !== null) return
			updateHover(
				progressRatioAt(e.clientX),
				Player.getDuration() || activeDurationMs || 0
			)
		}

		const onBarHoverLeave = () => {
			if (dragTrackKey !== null) return
			progressHover.style.width = '0%'
		}

		const onDragMove = (e: MouseEvent | TouchEvent) => {
			if (dragTrackKey === null) return
			if (e.cancelable && e.type === 'touchmove') e.preventDefault()
			const clientX = getClientX(e)
			if (clientX == null) return
			dragProgressRatio = progressRatioAt(clientX)
			updateVisualProgress(dragProgressRatio)
			updateHover(
				dragProgressRatio,
				Player.getDuration() || activeDurationMs || 0
			)
		}

		const getPlayingTrackKey = () => {
			const item = Player.data?.item
			return `${item?.uri ?? ''}\n${item?.uid ?? ''}`
		}

		const clearDrag = () => {
			if (dragTrackKey === null) return
			dragTrackKey = null
			progressBar.classList.remove('is-dragging')
			progressHover.style.width = '0%'
			window.removeEventListener('mousemove', onDragMove)
			window.removeEventListener('mouseup', onDragEnd)
			window.removeEventListener('touchmove', onDragMove)
			window.removeEventListener('touchend', onDragEnd)
			window.removeEventListener('touchcancel', onDragCancel)
			window.removeEventListener('blur', onDragEnd)
			document.removeEventListener('mouseleave', onDragEnd)
		}

		const onDragCancel = () => {
			if (dragTrackKey === null) return
			clearDrag()
			lastSeekTime = 0
			tick()
		}

		const onDragEnd = () => {
			if (dragTrackKey === null) return
			if (dragTrackKey !== getPlayingTrackKey()) {
				onDragCancel()
				return
			}
			clearDrag()
			const dur = Player.getDuration() || activeDurationMs || 0
			const seekMs = dragProgressRatio * dur
			lastSeekTime = Date.now()
			lastSeekTargetMs = seekMs
			Player.seek(seekMs)
			updateVisualProgress(dragProgressRatio, seekMs)
		}

		const onDragStart = (e: MouseEvent | TouchEvent) => {
			e.stopPropagation()
			const clientX = getClientX(e)
			if (clientX == null) return
			dragTrackKey = getPlayingTrackKey()
			progressBar.classList.add('is-dragging')
			activeDurationMs =
				firstNonempty(currentTrack?.durationMs) ?? (Player.getDuration() || 0)
			dragProgressRatio = progressRatioAt(clientX)
			lastSeekTime = Date.now()
			lastSeekTargetMs = dragProgressRatio * activeDurationMs
			updateVisualProgress(dragProgressRatio)
			updateHover(dragProgressRatio, activeDurationMs)

			window.addEventListener('mousemove', onDragMove)
			window.addEventListener('mouseup', onDragEnd)
			window.addEventListener('touchmove', onDragMove, { passive: false })
			window.addEventListener('touchend', onDragEnd)
			window.addEventListener('touchcancel', onDragCancel)
			window.addEventListener('blur', onDragEnd)
			document.addEventListener('mouseleave', onDragEnd)
		}

		progressBar.addEventListener('mousemove', onBarHoverMove, {
			signal: events,
		})
		progressBar.addEventListener('mouseleave', onBarHoverLeave, {
			signal: events,
		})
		progressBar.addEventListener('mousedown', onDragStart, { signal: events })
		progressBar.addEventListener('touchstart', onDragStart, {
			passive: false,
			signal: events,
		})

		playBtn.addEventListener(
			'click',
			(e) => {
				e.stopPropagation()
				const active = Player.data?.item
				const uri = currentTrack?.uri
				if (uri && active?.uri !== uri) void Player.playUri(uri)
				else if (active) Player.togglePlay()
			},
			{ signal: events }
		)

		const destroy = () => {
			if (events.aborted) return
			lifecycle.abort()
			imgRequestId++
			stopPolling()
			clearDrag()
			Player.removeEventListener('onplaypause', onPlayPause)
			Player.removeEventListener('songchange', onSongChange)
			element.remove()
		}

		if (signal?.aborted) {
			lifecycle.abort()
		} else {
			Player.addEventListener('onplaypause', onPlayPause)
			Player.addEventListener('songchange', onSongChange)
			signal?.addEventListener('abort', destroy, { once: true, signal: events })
			syncWithPlayer()
			if (!events.aborted) updatePlayButton(Player.isPlaying())
		}

		if (!events.aborted && rightSlotContent) {
			requireControl(element, '.sp-mini-player-right-slot').appendChild(
				rightSlotContent
			)
		}

		return {
			element,
			setTrack,
			playTrack: (uri: string, track?: Partial<PreviewTrack> | null) =>
				setTrack({ ...track, uri }, true),
			syncWithPlayer,
			destroy,
		}
	}

	return {
		createTrackRowMenu,
		createTrackImageObserver,
		getCachedSpotifyImage,
		getCurrentTrackUri: () =>
			firstNonempty(Spicetify.Player.data?.item?.uri) ?? null,
		cacheSpotifyImage: (key: string, url: string) => {
			spotifyImageCache.set(key, { ts: Date.now(), data: url })
		},
		createMiniPlayerController,
	}
}
