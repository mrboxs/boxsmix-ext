import { firstNonempty } from '../track-format.ts'
import type { NowPlayingDependencies } from './dependencies.ts'
import { formatItemValue } from './metadata.ts'
import type {
	getNowPlayingMetadataTrack,
	readNowPlayingMetadata,
} from './metadata.ts'
import type { NowPlayingItem, NowPlayingPosition } from './settings.ts'

export const NOW_PLAYING_DATA_CLASS = 'boxsmix-np-container'
const dataSelector = `.${NOW_PLAYING_DATA_CLASS}`
const modifiedParentClass = 'boxsmix-modified-parent'
const modifiedMarqueeClass = 'boxsmix-modified-marquee'

export const nowPlayingDataStyles = `
    #boxsmix-now-playing-data{cursor:pointer}
    #boxsmix-now-playing-data:hover .boxsmix-np-value{text-decoration:underline}
`

export function getNowPlayingBarElements() {
	const npBar =
		document.querySelector<HTMLElement>('.main-nowPlayingBar-left') ??
		document.querySelector<HTMLElement>('[data-testid="now-playing-bar"]')
	const searchRoot = npBar ?? document
	let widget =
		searchRoot.querySelector<HTMLElement>(
			'.main-nowPlayingWidget-nowPlaying'
		) ??
		searchRoot.querySelector<HTMLElement>(
			'[data-testid="now-playing-widget"], [data-testid="now-playing-widget-v2"]'
		) ??
		searchRoot.querySelector<HTMLElement>(
			'[data-testid^="now-playing-widget"]:not([data-testid*="byline"])'
		) ??
		npBar?.querySelector<HTMLElement>('[role="region"][aria-label]')
	if (widget?.closest('.main-nowPlayingView-panel')) widget = null

	const scope = widget ?? npBar
	if (!scope || scope.closest('.main-nowPlayingView-panel')) {
		return { widget: null, trackInfo: null, title: null, artist: null }
	}

	let trackInfo = scope.querySelector<HTMLElement>(
		'.main-nowPlayingWidget-trackInfo, .main-trackInfo-container'
	)
	let title = scope.querySelector<HTMLElement>('.main-trackInfo-name')
	let artist = scope.querySelector<HTMLElement>('.main-trackInfo-artists')
	if (title && artist && title.contains(artist)) title = null

	if (!trackInfo || !title || !artist) {
		const links = Array.from(scope.querySelectorAll('a')).filter(
			(link) =>
				!link.closest(
					'[data-testid="cover-art-container"], .main-coverSlotCollapsed-container, .main-nowPlayingWidget-coverArt'
				)
		)
		const titleLink =
			scope.querySelector<HTMLElement>('[data-testid="context-item-link"]') ??
			scope.querySelector<HTMLElement>(
				'[data-testid="context-item-info-title"] a, [data-testid="context-item-info-title"]'
			) ??
			links.find((link) => {
				if (artist?.contains(link)) return false
				const href = link.getAttribute('href') ?? ''
				return href.startsWith('/album/') || href.startsWith('/track/')
			})
		const artistNode =
			scope.querySelector<HTMLElement>(
				'[data-testid$="-byline"], [data-testid="context-item-info-subtitles"]'
			) ??
			links.find((link) => link.getAttribute('href')?.startsWith('/artist/'))

		if (!trackInfo && titleLink && artistNode) {
			let parent = titleLink.parentElement
			while (parent && parent !== scope) {
				if (parent.contains(artistNode)) {
					trackInfo = parent
					break
				}
				parent = parent.parentElement
			}
		}

		if (!trackInfo && titleLink) {
			let parent = titleLink.parentElement
			while (parent?.parentElement && parent.parentElement !== scope) {
				parent = parent.parentElement
			}
			trackInfo = parent
		}

		if (!title && titleLink) {
			title = findInfoRow(scope, trackInfo, titleLink, artist, artistNode)
		} else if (!title && trackInfo) {
			title =
				Array.from(trackInfo.children as HTMLCollectionOf<HTMLElement>).find(
					(child) =>
						child !== artist &&
						child.classList.contains('main-trackInfo-overlay')
				) ?? null
		}
		if (!artist && artistNode) {
			artist = findInfoRow(scope, trackInfo, artistNode, title, titleLink)
		}
	}

	return { widget: scope, trackInfo, title, artist }
}

function findInfoRow(
	scope: HTMLElement,
	trackInfo: HTMLElement | null,
	node: HTMLElement,
	otherRow: HTMLElement | null,
	otherNode: HTMLElement | undefined
) {
	const infoRoot =
		trackInfo ??
		Array.from(scope.children).find((child) => child.contains(node))
	const row =
		infoRoot &&
		Array.from(infoRoot.children as HTMLCollectionOf<HTMLElement>).find(
			(child) =>
				child.contains(node) &&
				child !== otherRow &&
				(!otherNode || !child.contains(otherNode))
		)
	return (
		row ??
		node.closest<HTMLElement>('.main-trackInfo-overlay') ??
		node.closest<HTMLElement>('[data-encore-id="text"]') ??
		node.parentElement
	)
}

export function getRenderedData(container: HTMLElement | null) {
	return container?.querySelector<HTMLElement>(dataSelector)
}

function getTextWrapper(
	container: HTMLElement,
	position: NowPlayingPosition
): Element | undefined {
	const children = Array.from(container.children)
	const wrapperSelector =
		'.main-trackInfo-overlay, .main-watchFeed-contentWrapperWrapper'
	const nativeSelector =
		position === 'title'
			? '[data-testid="context-item-link"], a[href^="/album/"], a[href^="/track/"]'
			: 'a[href^="/artist/"], [data-testid$="-byline"]'
	return (
		children.find((child) =>
			child.matches(`.main-trackInfo-overlayWrapper, ${wrapperSelector}`)
		) ??
		children.find((child) => child.querySelector(wrapperSelector)) ??
		children.find(
			(child) =>
				child.matches(nativeSelector) || child.querySelector(nativeSelector)
		) ??
		children[0]
	)
}

type TrackValues = Awaited<ReturnType<typeof readNowPlayingMetadata>>
type DisplayTrack = ReturnType<typeof getNowPlayingMetadataTrack>

export function createNowPlayingBar(
	deps: Pick<
		NowPlayingDependencies,
		'metadata' | 'spotify' | 'formatKey' | 'notify'
	>,
	openSettings: () => void
) {
	const originalStyles = new Map<
		HTMLElement,
		Map<string, { value: string; priority: string }>
	>()

	function applyStyles(
		element: HTMLElement,
		className: string,
		declarations: Record<string, string>
	) {
		const original =
			originalStyles.get(element) ??
			new Map<string, { value: string; priority: string }>()
		originalStyles.set(element, original)
		for (const [name, value] of Object.entries(declarations)) {
			if (!original.has(name)) {
				original.set(name, {
					value: element.style.getPropertyValue(name),
					priority: element.style.getPropertyPriority(name),
				})
			}
			element.style.setProperty(name, value)
		}
		element.classList.add(className)
	}

	function restoreStyles(
		element: HTMLElement,
		original: Map<string, { value: string; priority: string }>
	) {
		for (const [name, { value, priority }] of original) {
			element.style.setProperty(name, value, priority)
		}
		element.classList.remove(modifiedParentClass, modifiedMarqueeClass)
		originalStyles.delete(element)
	}

	function cleanup(scope?: HTMLElement) {
		const root = scope ?? document
		root.querySelectorAll(dataSelector).forEach((element) => element.remove())
		for (const [element, original] of originalStyles) {
			if (!scope || scope.contains(element)) {
				if (!scope && !element.isConnected) {
					element
						.querySelectorAll(dataSelector)
						.forEach((data) => data.remove())
				}
				restoreStyles(element, original)
			}
		}
	}

	function cleanupOutside(widget: HTMLElement) {
		for (const [element, original] of originalStyles) {
			if (!widget.contains(element)) {
				element.querySelectorAll(dataSelector).forEach((data) => data.remove())
				restoreStyles(element, original)
			}
		}
	}

	function openAlbum(id: string | null | undefined) {
		if (id) deps.spotify.navigate(`/album/${id.split(':').pop()}`)
		else deps.notify('Album not found.', true)
	}

	async function openOriginalAlbum(track: DisplayTrack, values: TrackValues) {
		const details = values.trueReleaseDate
		let id = details?.trueAlbumId
		if (details && !details._exactAlbumIdFound) {
			try {
				id = (await deps.metadata.getTrueReleaseDate(track, true))?.trueAlbumId
			} catch {
				// Fall back to the known album if resolving the original release fails.
			}
		}
		openAlbum(
			firstNonempty(
				id,
				details?.albumId,
				details?.album?.id,
				track.albumUri.split(':')[2]
			)
		)
	}

	function render(
		container: HTMLElement,
		position: NowPlayingPosition,
		items: ReadonlyArray<NowPlayingItem>,
		track: DisplayTrack,
		values: TrackValues
	) {
		container
			.querySelectorAll(dataSelector)
			.forEach((element) => element.remove())
		const textWrapper = getTextWrapper(container, position)
		const containerStyle = window.getComputedStyle(container)
		const hasNegativeMargin = parseFloat(containerStyle.marginLeft) < 0
		const columnGap = parseFloat(containerStyle.columnGap) || 0
		const nativeText =
			textWrapper?.querySelector('[data-encore-id="text"]') ??
			container.querySelector('[data-encore-id="text"]')
		const nativeStyle = nativeText ? window.getComputedStyle(nativeText) : null
		const wrapper = document.createElement('div')
		wrapper.className = NOW_PLAYING_DATA_CLASS
		wrapper.dataset.renderedForUri = track.uri
		wrapper.style.cssText =
			'display: flex; align-items: center; flex-shrink: 0; white-space: nowrap; cursor: pointer; order: 10; opacity: 0; transition: opacity 0.1s ease-in'
		wrapper.title = 'Click to configure BoxsMix data'

		wrapper.addEventListener('mouseenter', () => {
			wrapper
				.querySelectorAll<HTMLElement>('.boxsmix-np-value')
				.forEach((value) => {
					value.style.textDecoration = 'underline'
				})
		})
		wrapper.addEventListener('mouseleave', () => {
			wrapper
				.querySelectorAll<HTMLElement>('.boxsmix-np-value')
				.forEach((value) => {
					value.style.textDecoration = 'none'
				})
		})
		wrapper.addEventListener('click', (event) => {
			event.stopPropagation()
			event.preventDefault()
			openSettings()
		})

		for (const item of items) {
			const formatted = formatItemValue(values, item, deps.formatKey)
			if (!formatted) continue
			const itemContainer = document.createElement('span')
			itemContainer.style.display = 'flex'
			itemContainer.style.alignItems = 'center'
			itemContainer.style.marginLeft =
				wrapper.childElementCount === 0
					? `${Math.max(0, 4 - columnGap)}px`
					: '9px'
			itemContainer.style.color = 'var(--text-subdued)'
			itemContainer.style.fontSize = '14px'

			const separator = item.separator === undefined ? '•' : item.separator
			if (separator) {
				const span = document.createElement('span')
				if (separator !== ' ') span.textContent = separator
				span.style.marginRight = separator === ' ' ? '3px' : '4px'
				itemContainer.appendChild(span)
			}

			const value = document.createElement('span')
			value.className = 'boxsmix-np-value'
			value.textContent = formatted
			value.style.marginLeft = '5px'
			if (nativeStyle) {
				itemContainer.style.fontSize = nativeStyle.fontSize
				itemContainer.style.fontWeight = nativeStyle.fontWeight
				itemContainer.style.lineHeight = nativeStyle.lineHeight
				itemContainer.style.letterSpacing = nativeStyle.letterSpacing
				itemContainer.style.textTransform = nativeStyle.textTransform
			}

			if (item.type === 'releaseDate' || item.type === 'trueReleaseDate') {
				itemContainer.title = 'Right-click to view album'
				itemContainer.addEventListener('contextmenu', (event) => {
					event.preventDefault()
					event.stopPropagation()
					if (item.type === 'trueReleaseDate') {
						void openOriginalAlbum(track, values)
					} else {
						const details = values.releaseDate
						openAlbum(
							firstNonempty(
								details?.albumUri?.split(':')[2],
								details?.albumId,
								details?.album?.id,
								track.albumUri.split(':')[2]
							)
						)
					}
				})
			}
			itemContainer.appendChild(value)
			wrapper.appendChild(itemContainer)
		}

		if (wrapper.childElementCount === 0) {
			cleanup(container)
			return
		}
		if (textWrapper instanceof HTMLElement) {
			applyStyles(textWrapper, modifiedMarqueeClass, {
				'min-width': '0',
				'max-width': '100%',
				'flex-grow': '0',
				'flex-shrink': '1',
				'flex-basis': 'auto',
				width: 'auto',
				...(typeof CSS !== 'undefined' && CSS.supports('overflow-x', 'clip')
					? { 'overflow-x': 'clip' }
					: { 'overflow-x': 'hidden', 'overflow-y': 'hidden' }),
			})
		}
		applyStyles(container, modifiedParentClass, {
			display: 'flex',
			'align-items': 'center',
			'min-width': '0',
			...(hasNegativeMargin ? {} : { width: '100%' }),
		})

		if (textWrapper) textWrapper.insertAdjacentElement('afterend', wrapper)
		else container.appendChild(wrapper)
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				wrapper.style.opacity = '1'
			})
		})
	}

	return { cleanup, cleanupOutside, render }
}
