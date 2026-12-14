import type { createCurrentView } from '../../spotify/current-view.ts'
import type { BoxsmixHost } from '../../spotify/host.ts'

export type MenuView = ReturnType<typeof createCurrentView> & {
	uri: Pick<BoxsmixHost['URI'], 'isPlaylistV1OrV2' | 'isArtist' | 'isAlbum'>
}

const actionBarSelector = '[data-testid="action-bar-row"]'
const legacyActionBarSelector = '.main-actionBar-ActionBarRow'
const sortSelector =
	'[role="combobox"], .x-sortBox-sortDropdown, [data-sortbox-label="true"]'
const searchSelector =
	'[role="search"], button[aria-label*="Search in playlist" i], [data-testid="search-input"], .x-filterBox-expandButton'

export function createMenuMount(
	button: HTMLButtonElement,
	{ getCurrentUri, isLikedSongsPage, isLocalFilesPage, uri }: MenuView
) {
	let retryTimer: number | undefined

	function prependTo(container: HTMLElement, marginRight = '') {
		if (container.contains(button)) return
		button.style.marginLeft = ''
		button.style.marginRight = marginRight
		container.prepend(button)
	}

	function appendTo(container: HTMLElement, marginRight: string) {
		if (container.contains(button)) return
		button.style.marginLeft = 'auto'
		button.style.marginRight = marginRight
		container.appendChild(button)
	}

	function insertBefore(target: HTMLElement, parent: HTMLElement) {
		if (button.nextElementSibling === target) return
		button.style.marginLeft = ''
		button.style.marginRight = ''
		button.style.alignSelf = 'center'
		parent.insertBefore(button, target)
	}

	function getSortControl(actionBar: HTMLElement) {
		const control = actionBar.querySelector<HTMLElement>(sortSelector)
		return control?.closest<HTMLElement>('button, [role="combobox"]') ?? control
	}

	function mount() {
		window.clearTimeout(retryTimer)
		const currentUri = getCurrentUri()
		const mainView =
			document.querySelector('main') ??
			document.querySelector('.main-view-container')
		if (!currentUri || !mainView) {
			button.remove()
			return
		}
		if (button.parentElement && !mainView.contains(button.parentElement)) {
			button.remove()
		}

		const isLocal = isLocalFilesPage(currentUri)
		const isPlaylist =
			uri.isPlaylistV1OrV2(currentUri) ||
			isLikedSongsPage(currentUri) ||
			isLocal
		const isArtist = uri.isArtist(currentUri)
		const isAlbum = uri.isAlbum(currentUri)
		const actionBar =
			mainView.querySelector<HTMLElement>(actionBarSelector) ??
			mainView.querySelector<HTMLElement>('[data-testid="action-bar"]')
		const legacyBar = mainView.querySelector<HTMLElement>(
			legacyActionBarSelector
		)

		if (isPlaylist) {
			const legacySearch = mainView.querySelector<HTMLElement>(
				'.playlist-playlist-searchBoxContainer, .playlist-playlist-searchBoxContainerFlexCenter'
			)
			if (legacySearch) {
				prependTo(legacySearch)
				return
			}
			if (actionBar) {
				const search = actionBar.querySelector<HTMLElement>(searchSelector)
				const target =
					search?.closest<HTMLElement>('[role="search"]') ??
					search ??
					getSortControl(actionBar)
				if (target?.parentElement) {
					insertBefore(target, target.parentElement)
					return
				}
			}
			const localControls =
				isLocal && legacyBar?.querySelector<HTMLElement>('div:last-child')
			if (localControls && (!localControls.contains(button) || !actionBar)) {
				prependTo(localControls, '8px')
				return
			}
		} else if (isArtist || isAlbum) {
			if (isAlbum) {
				const listButton = mainView.querySelector<HTMLElement>(
					'.x-sortBox-sortDropdown'
				)
				if (listButton?.parentElement) {
					if (!listButton.parentElement.contains(button)) {
						insertBefore(listButton, listButton.parentElement)
					}
					return
				}
				const sortBox = actionBar && getSortControl(actionBar)
				if (sortBox?.parentElement) {
					const parent = sortBox.parentElement
					const { display } = window.getComputedStyle(parent)
					if (display !== 'flex' && display !== 'inline-flex') {
						parent.style.display = 'flex'
						parent.style.alignItems = 'center'
						parent.style.gap = '8px'
					}
					insertBefore(sortBox, parent)
					return
				}
			}
			if (legacyBar) {
				appendTo(legacyBar, '31px')
				return
			}
		} else {
			button.remove()
			return
		}

		if (actionBar) {
			appendTo(actionBar, '16px')
			return
		}

		retryTimer = window.setTimeout(() => {
			if (getCurrentUri() === currentUri) mount()
		}, 100)
	}

	return mount
}

export function getHeaderBottom() {
	return (
		document.querySelector('[data-testid="topbar"]')?.getBoundingClientRect()
			.bottom ?? 0
	)
}

export function positionMainMenu(
	menu: HTMLDivElement,
	buttonRect: DOMRect,
	headerBottom: number
) {
	const menuHeight = menu.offsetHeight
	const menuWidth = menu.offsetWidth
	const spaceBelow = window.innerHeight - buttonRect.bottom
	const usableSpaceAbove = buttonRect.top - headerBottom

	let top: number
	let left: number
	if (spaceBelow >= menuHeight + 8) {
		top = buttonRect.bottom + 8
		left = buttonRect.right - menuWidth
	} else if (usableSpaceAbove >= menuHeight + 8) {
		top = buttonRect.top - menuHeight - 8
		left = buttonRect.right - menuWidth
	} else {
		top = Math.max(headerBottom + 8, (window.innerHeight - menuHeight) / 2)
		left = Math.max(8, buttonRect.left - menuWidth - 8)
		if (left + menuWidth < 20 || top + menuHeight > window.innerHeight) {
			return false
		}
	}

	menu.style.top = `${top}px`
	menu.style.left = `${left}px`
	menu.style.transform = 'none'
	return true
}

export function positionSubMenu(
	menu: HTMLDivElement,
	parent: HTMLElement,
	dpr: number
) {
	const { height, width } = menu.getBoundingClientRect()
	const parentRect = parent.getBoundingClientRect()
	const { innerHeight, innerWidth } = window
	const margin = 8

	let left: number
	const spaceRight = innerWidth - parentRect.right
	const spaceLeft = parentRect.left
	if (spaceRight >= width + margin) {
		left = parentRect.right
	} else if (spaceLeft >= width + margin) {
		left = parentRect.left - width
	} else {
		left = spaceRight > spaceLeft ? innerWidth - width - margin : margin
	}

	let top = parentRect.top
	if (top + height > innerHeight - margin) {
		const centered = parentRect.top + (parentRect.height - height) / 2
		top =
			centered >= margin && centered + height <= innerHeight - margin
				? centered
				: parentRect.bottom - height
	}
	top = Math.max(margin, Math.min(top, innerHeight - height - margin))

	const snappedLeft = Math.round(left * dpr) / dpr
	const snappedTop = Math.round(top * dpr) / dpr
	if (
		Math.abs((parseFloat(menu.style.left) || 0) - snappedLeft) > 0.01 ||
		!menu.style.left
	) {
		menu.style.left = `${snappedLeft}px`
	}
	if (
		Math.abs((parseFloat(menu.style.top) || 0) - snappedTop) > 0.01 ||
		!menu.style.top
	) {
		menu.style.top = `${snappedTop}px`
	}
	if (menu.style.visibility !== 'visible') menu.style.visibility = 'visible'
}
