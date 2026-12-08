import { firstNonempty } from '../track-format.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import { renderGenreDetails } from './details-content.ts'
import { updateGenreModalBackground } from './modal-colors.ts'
import { genreWindowMarkup } from './modal-markup.ts'
import {
	copyGenre,
	keepGenreWindowOnScreen,
	transitionGenreWindowContent,
} from './modal-ui.ts'
import type { GenreWindowContent } from './modal-ui.ts'
import { genreSearchPath } from './navigation.ts'
import type { FindGenrePlaylist } from './navigation.ts'
import { STORAGE_KEY_GENRE_WINDOW_POS } from './settings.ts'
import type { GenreTagsSettings } from './settings.ts'
import { getGenreSkipStatus } from './skip-status.ts'
import type { GenreDetails, GenreMap } from './types.ts'

type GenreWindow = GenreWindowContent & {
	controller: AbortController
	details: GenreDetails
	collection: boolean
	genres?: GenreMap
	refreshCollection?: () => void
}

function loadWindowPosition(storage: GenreTagsDependencies['storage']) {
	try {
		const raw = storage.getItem(STORAGE_KEY_GENRE_WINDOW_POS)
		const position: unknown = raw ? JSON.parse(raw) : null
		if (
			typeof position === 'object' &&
			position &&
			'x' in position &&
			'y' in position &&
			typeof position.x === 'number' &&
			typeof position.y === 'number'
		) {
			return { x: position.x, y: position.y }
		}
	} catch {
		// Fall back to the default position for invalid saved coordinates.
	}
	return undefined
}

export function createGenreDetailsWindow(
	deps: GenreTagsDependencies,
	settings: GenreTagsSettings,
	findPlaylist: FindGenrePlaylist,
	openSettings: () => void
) {
	let current: GenreWindow | undefined
	let statusRevision = 0
	let catalog: Awaited<ReturnType<typeof deps.data.getGenreMapping>> | undefined

	function refreshWindowDisplay() {
		if (current?.collection) current.refreshCollection?.()
		else if (current?.genres) renderTrack(current, current.genres, false, false)
	}

	function isBlocking() {
		return (
			current?.modal.isConnected &&
			current.modal.classList.contains('in-block-mode')
		)
	}

	function editBlockedGenre(genre: string) {
		deps.blacklist.editRule(
			genre,
			refreshWindowDisplay,
			() => current?.details.uri === deps.getPlayingTrack()?.uri
		)
	}

	function renderTrack(
		view: GenreWindow,
		genres: GenreMap,
		animate: boolean,
		resize: boolean
	) {
		if (view.signal.aborted) return
		const { modal, content, signal } = view
		view.genres = genres
		const html = renderGenreDetails(genres, animate, deps)
		const onContent = () => {
			const tags = content.querySelectorAll<HTMLElement>('.genre-detail-tag')
			for (const tag of tags) {
				tag.addEventListener('mouseenter', () => {
					const raw = tag.dataset.rawGenre
					if (!raw) return
					for (const other of tags) {
						if (other !== tag && other.dataset.rawGenre === raw) {
							other.classList.add('is-consensus-match')
						}
					}
				})
				tag.addEventListener('mouseleave', () =>
					tags.forEach((other) => other.classList.remove('is-consensus-match'))
				)
				tag.addEventListener('click', (event) => {
					const copyButton =
						event.target instanceof Element
							? event.target.closest<HTMLElement>('.genre-copy-btn')
							: null
					const name = tag.dataset.genre
					if (!name) return
					if (copyButton) {
						if (!isBlocking()) {
							event.stopPropagation()
							copyGenre(copyButton, name)
						}
						return
					}
					if (isBlocking()) {
						event.preventDefault()
						event.stopPropagation()
						editBlockedGenre(tag.dataset.rawGenre ?? name)
						return
					}
					const playlist = findPlaylist(
						name,
						settings.useGenrePlaylistDatabase ? catalog : undefined
					)
					deps.navigate(
						playlist?.path ?? playlist?.fallbackPath ?? genreSearchPath(name)
					)
				})
			}

			const statusElement = modal.querySelector<HTMLElement>(
				'#sp-genre-skip-status'
			)
			const revision = ++statusRevision
			void getGenreSkipStatus(genres, view.details.uri, deps)
				.then((status) => {
					if (!statusElement || signal.aborted || revision !== statusRevision) {
						return
					}
					statusElement.style.display = status ? 'inline-flex' : 'none'
					if (status) {
						statusElement.textContent = status.text
						statusElement.title = status.title
					}
				})
				.catch((error) =>
					console.error('[BoxsMix] Failed to check genre skip status:', error)
				)
		}
		const onEnd = () => {
			if (signal.aborted) return
			content.style.overflowY =
				content.scrollHeight - content.clientHeight > 14 ? 'auto' : 'hidden'
			keepGenreWindowOnScreen(modal)
		}
		if (resize) {
			transitionGenreWindowContent(view, html, onContent, onEnd, false)
		} else {
			content.innerHTML = html
			onContent()
			requestAnimationFrame(onEnd)
		}
	}

	function bindWindowControls(modal: HTMLElement) {
		let drag: AbortController | undefined
		modal
			.querySelector<HTMLElement>('.close-btn')
			?.addEventListener('click', () => {
				drag?.abort()
				current?.controller.abort()
				current = undefined
				modal.remove()
				deps.blacklist.recheckLiveTrack()
			})
		modal
			.querySelector<HTMLElement>('.settings-btn')
			?.addEventListener('click', openSettings)
		modal
			.querySelector<HTMLElement>('#sp-genre-block-mgr-btn')
			?.addEventListener('click', deps.blacklist.openManager)
		const blockMode = modal.querySelector<HTMLElement>('.block-mode-btn')
		const banner = modal.querySelector<HTMLElement>('#sp-genre-block-banner')
		blockMode?.addEventListener('click', () => {
			const active = modal.classList.toggle('in-block-mode')
			blockMode.classList.toggle('is-active', active)
			if (banner) banner.style.display = active ? 'flex' : 'none'
			requestAnimationFrame(() => {
				if (modal.isConnected) keepGenreWindowOnScreen(modal)
			})
			if (!active) deps.blacklist.recheckLiveTrack()
		})

		modal
			.querySelector<HTMLElement>('.sp-genre-header')
			?.addEventListener('mousedown', (event) => {
				if (
					event.target instanceof Element &&
					event.target.closest('.sp-control-btn')
				) {
					return
				}
				event.preventDefault()
				event.stopPropagation()
				drag?.abort()
				drag = new AbortController()
				const { signal } = drag
				const startX = event.clientX
				const startY = event.clientY
				const start = modal.getBoundingClientRect()
				const startBottom = window.innerHeight - start.bottom
				modal.style.animation = 'none'
				modal.style.opacity = '1'
				document.addEventListener(
					'mousemove',
					(move) => {
						move.preventDefault()
						const { innerWidth, innerHeight } = window
						const dx = move.clientX - startX
						const dy = move.clientY - startY
						const rect = modal.getBoundingClientRect()
						modal.style.left = `${Math.max(10, Math.min(start.left + dx, innerWidth - rect.width - 10))}px`
						if (modal.classList.contains('docked-bottom')) {
							modal.style.top = 'auto'
							modal.style.bottom = `${Math.max(10, Math.min(startBottom - dy, innerHeight - rect.height - 70))}px`
						} else {
							modal.style.bottom = 'auto'
							modal.style.top = `${Math.max(70, Math.min(start.top + dy, innerHeight - rect.height - 10))}px`
						}
					},
					{ signal }
				)
				document.addEventListener(
					'mouseup',
					() => {
						drag?.abort()
						const rect = modal.getBoundingClientRect()
						deps.storage.setItem(
							STORAGE_KEY_GENRE_WINDOW_POS,
							JSON.stringify({ x: rect.left, y: rect.top })
						)
					},
					{ signal, once: true }
				)
			})
	}

	function updateCover(view: GenreWindow, replacing: boolean) {
		const { modal, details, signal } = view
		const { coverUrl, track } = details
		const entityUri =
			firstNonempty(
				track?.albumUri,
				track?.album?.uri,
				track?.track?.album?.uri
			) ?? details.uri
		const cachedColor = deps.getCachedColor(coverUrl, entityUri)
		if (cachedColor) {
			const [r, g, b] = cachedColor
			updateGenreModalBackground(modal, coverUrl, r, g, b)
		} else if (coverUrl) {
			void deps
				.getDominantColor(coverUrl, entityUri)
				.then(([r, g, b]) => {
					if (!signal.aborted && modal.isConnected) {
						updateGenreModalBackground(modal, coverUrl, r, g, b)
					}
				})
				.catch((error) =>
					console.warn('[BoxsMix] Genre details cover color failed:', error)
				)
		} else if (replacing) updateGenreModalBackground(modal, '', 18, 18, 22)

		if (!replacing) return
		const cover = modal.querySelector<HTMLElement>('.sp-genre-cover-wrapper')
		if (!cover) return
		const oldImages = cover.querySelectorAll('.sp-genre-cover')
		cover.style.display = coverUrl ? '' : 'none'
		if (!coverUrl) {
			oldImages.forEach((image) => image.remove())
			return
		}
		const image = document.createElement('img')
		image.className = 'sp-genre-cover'
		image.style.opacity = '0'
		const reveal = () => {
			requestAnimationFrame(() =>
				requestAnimationFrame(() => {
					if (!signal.aborted) image.style.opacity = '1'
				})
			)
			setTimeout(() => {
				if (!signal.aborted) oldImages.forEach((oldImage) => oldImage.remove())
			}, 200)
		}
		image.addEventListener('load', reveal, { once: true, signal })
		image.addEventListener('error', reveal, { once: true, signal })
		image.src = coverUrl
		cover.appendChild(image)
	}

	function openWindow(details: GenreDetails, collection: boolean) {
		const previous = current
		previous?.controller.abort()
		const controller = new AbortController()
		const modal = previous?.modal.isConnected
			? previous.modal
			: document.createElement('div')
		const replacing = modal.isConnected
		modal.dataset.trackId =
			details.uri || `${details.name}|${details.artistName}`
		modal.dataset.mode = collection ? 'playlist' : 'track'
		if (replacing) {
			const trackName = modal.querySelector<HTMLElement>('.sp-genre-track')
			if (trackName) trackName.textContent = trackName.title = details.name
			const artistName = modal.querySelector<HTMLElement>('.sp-genre-artist')
			if (artistName) {
				artistName.textContent = artistName.title = details.artistName
			}
			if (!collection) {
				const title = modal.querySelector<HTMLElement>('.sp-genre-all-title')
				if (title) title.textContent = 'All Genres'
				modal.querySelector('#sp-playlist-genre-toolbar')?.remove()
				modal.querySelector('#sp-pg-optimized-styles')?.remove()
			}
		} else {
			const width = 550
			const effectiveWidth = Math.min(
				width,
				Math.max(280, window.innerWidth - 20)
			)
			const position = loadWindowPosition(deps.storage)
			const left = position
				? Math.max(
						10,
						Math.min(position.x, window.innerWidth - effectiveWidth - 10)
					)
				: Math.max(10, window.innerWidth - effectiveWidth - 40)
			const top = position
				? Math.max(70, Math.min(position.y, window.innerHeight - 100))
				: 100
			modal.id = 'boxsmix-genre-details-window'
			modal.className = 'boxsmix-floating-window boxsmix-font-scope'
			modal.style.cssText = `
          position: fixed;
          top: ${top}px;
          left: ${left}px;
          z-index: 2003;
          width: min(${width}px, calc(100vw - 20px));
          max-width: calc(100vw - 20px);
          max-height: min(80vh, calc(100vh - 80px));
          display: flex;
          flex-direction: column;
          background-color: #181818;
          border: 1px solid rgba(255,255,255,0.1);
          border-radius: 30px;
          box-shadow: 0 10px 60px rgba(0,0,0,0.8);
          overflow: hidden;
          pointer-events: auto;
          opacity: 0;
          animation: sp-window-drop 0.4s cubic-bezier(0.18, 0.89, 0.32, 1.28) forwards;
          transition: height 0.3s ease, background-color 0.4s ease, border-color 0.4s ease;
      `
			modal.innerHTML = genreWindowMarkup(details, deps.escapeHtml)
			bindWindowControls(modal)
			document.body.appendChild(modal)
			requestAnimationFrame(() => {
				if (!controller.signal.aborted) keepGenreWindowOnScreen(modal, true)
			})
		}
		const content = modal.querySelector<HTMLElement>('#sp-genre-content-area')
		if (!content) throw new Error('Genre window content is missing.')
		const status = modal.querySelector<HTMLElement>('#sp-genre-skip-status')
		if (status) status.style.display = 'none'
		const view = {
			modal,
			content,
			details,
			collection,
			controller,
			signal: controller.signal,
		}
		current = view
		updateCover(view, replacing)
		return { view, replacing }
	}

	function showTrack(
		details: GenreDetails,
		genres: GenreMap | (() => Promise<GenreMap>),
		force = false
	) {
		if (
			!force &&
			current?.modal.isConnected &&
			!current.collection &&
			current.modal.dataset.trackId ===
				(details.uri || `${details.name}|${details.artistName}`)
		) {
			return
		}
		const { view, replacing } = openWindow(details, false)
		void deps.data
			.getGenreMapping()
			.then((value) => {
				catalog = value
			})
			.catch(() => undefined)
		if (typeof genres !== 'function') {
			renderTrack(view, genres, replacing, replacing)
			return
		}
		if (replacing) {
			view.modal.style.transition = 'none'
			view.modal.style.height = `${view.modal.offsetHeight}px`
			view.content.style.overflow = 'hidden'
		}
		view.content.innerHTML = `
          <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: ${replacing ? '100%; min-height: 100px; gap: 15px;' : '100px; gap: 15px; margin-top: 20px;'}">
              <div class="loader"></div>
              <span style="color: rgba(255,255,255,0.7); font-size: 14px; font-weight: 500;">Fetching Genres...</span>
          </div>
      `
		void genres()
			.then((result) => {
				renderTrack(view, result, true, replacing)
			})
			.catch((error) => {
				if (view.signal.aborted) return
				console.error('[BoxsMix] Failed to fetch genres for modal', error)
				view.modal.style.height = 'auto'
				view.content.innerHTML =
					'<div style="color: rgba(241,94,108,0.9); text-align: center; padding: 40px 20px;">Failed to load genres.</div>'
				keepGenreWindowOnScreen(view.modal)
			})
	}

	return {
		showTrack,
		openCollection(details: GenreDetails, refreshCollection: () => void) {
			const { view } = openWindow(details, true)
			current = { ...view, refreshCollection }
			return view
		},
		getOpenTrackDetails: () =>
			current?.modal.isConnected && !current.collection
				? current.details
				: undefined,
		refreshWindowDisplay,
		editBlockedGenre,
		isBlocking,
	}
}
