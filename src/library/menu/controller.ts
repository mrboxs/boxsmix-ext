import { BOXSMIX_ICON } from '../../icon.ts'
import { playlistToolsMenu } from '../../playlist/playlist-tools-menu.ts'
import { customFilterIconSvg } from '../custom-filter/icons.ts'
import { COLUMN_SELECTOR_ID } from '../extra-columns/selector.ts'
import { createPlaylistIconSvg, genreFilterIconSvg } from '../icons.ts'
import type { ConfirmationOptions, SortMenuItem } from '../models.ts'
import {
	createSettingsControl,
	createShuffleControl,
	createSortControl,
} from './controls.ts'
import type { MenuControl } from './controls.ts'
import {
	analyzeIconSvg,
	convertToSpotifyIconSvg,
	dynamicPlaylistIconSvg,
	parseAndResizeIcon,
	quickFiltersIconSvg,
	settingsIconSvg,
	shuffleIconSvg,
	sortIconSvg,
} from './icons.ts'
import {
	createMenuMount,
	getHeaderBottom,
	positionMainMenu,
	positionSubMenu,
} from './layout.ts'
import type { MenuView } from './layout.ts'
import {
	createMenuTheme,
	getNativeMenuTextColor,
	getNativeTertiaryButtonColor,
} from './theme.ts'

type MenuDependencies = MenuView & {
	items: ReadonlyArray<SortMenuItem>
	sortOrder: Record<string, boolean>
	runSort(sortType: string): Promise<void>
	shuffleAndQueue: () => Promise<void>
	confirm(
		options: ConfirmationOptions & { checkboxLabel?: undefined }
	): Promise<string>
	closeLikeOverlays(): void
	closeColumnSelector(): void
}

type MenuRow = {
	item: SortMenuItem
	element: HTMLElement
	controls?: Array<MenuControl>
	submenu?: MenuPanel
}

type MenuPanel = {
	element: HTMLDivElement
	rows: Array<MenuRow>
	activeParent?: MenuRow
	snappedDpr?: number
}

const icons: Record<string, string> = {
	quickFiltersParent: quickFiltersIconSvg,
	advancedFiltersParent: genreFilterIconSvg,
	createNewPlaylist: createPlaylistIconSvg,
	dynamicPlaylists: dynamicPlaylistIconSvg,
	genreFilter: genreFilterIconSvg,
	customFilter: customFilterIconSvg,
	shuffle: shuffleIconSvg,
	convertToSpotify: convertToSpotifyIconSvg,
	analyzeCurrentView: analyzeIconSvg,
}
const subMenuWidths: Record<string, string> = {
	quickFiltersParent: '170px',
	albumTypeFiltersParent: '185px',
}
const highlight = 'rgba(var(--spice-rgb-selected-row), 0.1)'
const processingBackground = 'rgba(255, 255, 255, 0.25)'
const processingColor = 'rgba(255, 255, 255, 0.8)'

function createCaret() {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	svg.setAttribute('viewBox', '0 0 16 16')
	svg.setAttribute('width', '16px')
	svg.setAttribute('height', '16px')
	svg.style.fill = 'var(--boxsmix-icon-color)'
	svg.style.transform = 'translateX(2px)'
	const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
	path.setAttribute('d', 'M6 14l6-6-6-6v12z')
	svg.appendChild(path)
	return svg
}

export function createLibraryMenu(deps: MenuDependencies) {
	const { applyNativeMenuStyles, invalidate } = createMenuTheme()
	const { getCurrentUri, isLikedSongsPage, isLocalFilesPage, uri } = deps
	let processing = false
	let submenuTreeCreated = false
	let openListeners: AbortController | undefined

	const button = document.createElement('button')
	button.title = 'BoxsMix'
	button.className =
		'Button-sc-qlcn5g-0 Button-small-buttonTertiary-useBrowserDefaultFocusStyle'
	button.innerText = 'BoxsMix'
	button.style.cssText = `
		background-color: transparent;
		color: var(--boxsmix-text-color);
		border-radius: 16px;
		border: none;
		padding: 4px 10px;
		font-weight: 400;
		font-size: 14px;
		height: 30px;
		overflow: hidden;
		width: auto;
		min-width: 100px;
		display: flex;
		justify-content: center;
		align-items: center;
		align-self: center;
		vertical-align: middle;
		line-height: normal;
		transition: min-width 0.2s ease, background-color 0.1s ease, color 0.1s ease;
	`
	const logoMarkup = document.createElement('div')
	logoMarkup.innerHTML = BOXSMIX_ICON.trim()
	const icon = logoMarkup.querySelector('svg')
	if (icon) {
		icon.style.position = 'relative'
		icon.style.marginLeft = '6px'
		button.appendChild(icon)
	}

	let adjusting = false
	new MutationObserver(() => {
		if (adjusting) return
		adjusting = true
		button.style.fontSize = '14px'
		button.style.lineHeight = 'normal'
		const hasLoader = Boolean(button.querySelector('.loader'))
		requestAnimationFrame(() => {
			if (!hasLoader && button.scrollHeight > button.clientHeight) {
				button.style.fontSize = '13px'
				button.style.lineHeight = '1.0'
			}
			adjusting = false
		})
	}).observe(button, { childList: true, characterData: true, subtree: true })

	const root = createPanel(deps.items)
	const mount = createMenuMount(button, deps)

	function createPanel(
		items: ReadonlyArray<SortMenuItem>,
		width?: string
	): MenuPanel {
		const element = document.createElement('div')
		element.classList.add(
			'main-contextMenu-menu',
			'encore-dark-theme',
			'encore-layout-themes',
			'boxsmix-font-scope'
		)
		if (width) element.classList.add('submenu')
		element.setAttribute('role', 'menu')
		element.style.cssText = `
			position: fixed;
			display: none;
			flex-direction: column;
			z-index: ${width ? 2001 : 2000};
			padding: 4px;
			border-radius: 4px;
			box-shadow: 0 16px 24px rgba(var(--spice-rgb-shadow), .3), 0 6px 8px rgba(var(--spice-rgb-shadow), .2);
			backdrop-filter: blur(8px);
		`
		applyNativeMenuStyles(element)
		const panel: MenuPanel = { element, rows: [] }
		panel.rows = items.map((item) => createRow(panel, item, width))
		element.append(...panel.rows.map((row) => row.element))
		return panel
	}

	function createRow(
		panel: MenuPanel,
		item: SortMenuItem,
		width?: string
	): MenuRow {
		if (item.type === 'divider') {
			const divider = document.createElement('hr')
			divider.style.cssText = `
				width: 100%;
				border: none;
				height: 1px;
				background-color: rgba(255, 255, 255, 0.1);
				margin: ${width ? '0' : '0 auto'};
			`
			return { element: divider, item }
		}
		if (width && item.type === 'title') {
			const title = document.createElement('div')
			title.innerText = item.text ?? ''
			title.style.cssText = `
				color: #878787;
				font-size: 0.600rem;
				font-weight: 700;
				letter-spacing: .08em;
				line-height: 16px;
				text-transform: uppercase;
				padding: 8px 12px 4px;
				pointer-events: none;
				margin-left: -2px;
			`
			return { element: title, item }
		}

		const element = document.createElement('button')
		const isParent = item.type === 'parent'
		const restingBackground = item.backgroundColor ?? 'transparent'
		const row: MenuRow = { element, item }
		element.style.cssText = `
			background-color: ${restingBackground};
			color: #ffffffe6;
			border: none;
			border-radius: 2px;
			margin: 0;
			padding: ${width ? '0 10px' : '4px 10px 4px 8px'};
			font-weight: 400;
			font-size: 0.875rem;
			height: ${width ? '32px' : '39px'};
			width: auto;
			min-width: ${width ?? '183px'};
			white-space: nowrap;
			text-align: ${width ? (isParent ? 'left' : 'center') : isParent ? 'center' : 'left'};
			position: relative;
			display: flex;
			align-items: center;
			justify-content: ${width || isParent ? 'space-between' : 'flex-start'};
		`
		const text = document.createElement('span')
		text.innerText = item.text ?? ''
		if (width) {
			element.appendChild(text)
		} else {
			const content = isParent ? document.createElement('div') : element
			content.style.gap = '10px'
			if (isParent) {
				content.style.display = 'flex'
				content.style.alignItems = 'center'
				element.appendChild(content)
			}
			const iconMarkup = item.isSetting
				? settingsIconSvg
				: (icons[item.sortType ?? ''] ?? sortIconSvg)
			const rowIcon = parseAndResizeIcon(iconMarkup)
			if (rowIcon) content.appendChild(rowIcon)
			content.appendChild(text)
		}

		element.addEventListener('mouseenter', () => {
			if (element.disabled) return
			if (panel.activeParent && panel.activeParent !== row) {
				hideSubmenu(panel.activeParent)
				panel.activeParent = undefined
			}
			element.style.backgroundColor = highlight
			if (isParent) {
				panel.activeParent = row
				showSubmenu(panel, row)
			}
		})

		if (isParent) {
			element.dataset.isParent = 'true'
			if (item.sortType) element.dataset.sortType = item.sortType
			element.appendChild(createCaret())
			element.addEventListener('click', (event) => {
				event.preventDefault()
				event.stopPropagation()
			})
			return row
		}

		element.addEventListener('mouseleave', () => {
			if (!element.disabled) element.style.backgroundColor = restingBackground
		})
		const controls: Array<MenuControl> = []
		if (item.hasInnerButton && item.sortType) {
			controls.push(createSortControl(element, item.sortType, deps.sortOrder))
		}
		if (item.hasSettingsButton) {
			controls.push(createSettingsControl(element, item.onSettingsClick))
		}
		for (const control of controls) element.appendChild(control.button)
		row.controls = controls
		if (item.hasInnerPlayButton) {
			element.appendChild(createShuffleControl(deps.shuffleAndQueue))
		}
		if (width && item.sortType) element.dataset.action = item.sortType

		async function activate(event: MouseEvent) {
			if (item.isSetting) element.style.backgroundColor = 'transparent'
			if (item.onClick) {
				await item.onClick(event)
			} else if (item.sortType) {
				if (panel === root) clearHighlights()
				await deps.runSort(item.sortType)
			}
			close()
		}
		element.addEventListener('click', (event) => {
			event.stopPropagation()
			void activate(event)
		})
		return row
	}

	function createSubmenus(panel: MenuPanel) {
		for (const row of panel.rows) {
			if (row.item.type !== 'parent' || !row.item.children) continue
			const submenu = createPanel(
				row.item.children,
				subMenuWidths[row.item.sortType ?? ''] ?? '155px'
			)
			row.submenu = submenu
			document.body.appendChild(submenu.element)
			createSubmenus(submenu)
		}
	}

	function clearHighlights(panel = root, includeDisabled = false) {
		for (const { element, item } of panel.rows) {
			if (
				element instanceof HTMLButtonElement &&
				(includeDisabled || !element.disabled)
			) {
				element.style.backgroundColor = item.backgroundColor ?? 'transparent'
			}
		}
	}

	function hideSubmenu(row: MenuRow) {
		const submenu = row.submenu
		if (submenu) {
			submenu.element.style.display = 'none'
			resetPanel(submenu)
		}
		row.element.style.backgroundColor = 'transparent'
	}

	function resetPanel(panel: MenuPanel) {
		for (const row of panel.rows) {
			row.controls?.forEach((control) => control.reset())
		}
		if (panel.activeParent) {
			hideSubmenu(panel.activeParent)
			panel.activeParent = undefined
		}
		clearHighlights(panel)
	}

	function showSubmenu(panel: MenuPanel, row: MenuRow) {
		const submenu = row.submenu
		if (!submenu) return
		const { element } = submenu
		for (const child of submenu.rows) {
			child.controls?.forEach((control) => control.refresh())
		}
		applyNativeMenuStyles(element, panel.element)

		const dpr = window.devicePixelRatio || 1
		if (element.style.display !== 'flex' || submenu.snappedDpr !== dpr) {
			element.style.visibility = 'hidden'
			element.style.width = ''
			element.style.display = 'flex'
			element.style.width = `${Math.ceil(element.getBoundingClientRect().width * dpr) / dpr}px`
			submenu.snappedDpr = dpr
		}
		positionSubMenu(element, row.element, dpr)
	}

	function refreshTheme() {
		requestAnimationFrame(() => {
			if (!processing) {
				const buttonColor = getNativeTertiaryButtonColor()
				button.style.color = buttonColor
				if (icon) icon.style.fill = buttonColor
			}
			const menus = new Set([
				root.element,
				...document.querySelectorAll<HTMLElement>(
					'.main-contextMenu-menu.boxsmix-font-scope'
				),
			])
			const color = getNativeMenuTextColor()
			for (const menu of menus) {
				applyNativeMenuStyles(menu, root.element)
				menu.querySelectorAll('button').forEach((row) => {
					row.style.color = color
				})
				menu.querySelectorAll('svg').forEach((svg) => {
					if (
						svg.style.fill === 'none' ||
						svg.getAttribute('fill') === 'none'
					) {
						if (svg.style.stroke && svg.style.stroke !== 'rgb(30, 215, 96)') {
							svg.style.stroke = 'currentColor'
						}
					} else if (svg.style.fill !== 'rgb(30, 215, 96)') {
						svg.style.fill = color
					}
				})
			}
		})
	}

	new MutationObserver(() => {
		requestAnimationFrame(() => {
			invalidate()
			refreshTheme()
		})
	}).observe(document.body, { attributes: true, attributeFilter: ['class'] })

	function reposition() {
		const rect = button.getBoundingClientRect()
		const headerBottom = getHeaderBottom()
		if (
			rect.bottom <= headerBottom ||
			!positionMainMenu(root.element, rect, headerBottom)
		) {
			close()
			return false
		}
		if (root.activeParent) showSubmenu(root, root.activeParent)
		return true
	}

	const positionObserver = new MutationObserver((mutations) => {
		const internal = mutations.every(
			({ type, target, addedNodes, removedNodes }) => {
				if (type === 'attributes') {
					return (
						target instanceof Element &&
						(Boolean(target.closest('.boxsmix-font-scope')) ||
							target.classList.contains('boxsmix-custom-tooltip'))
					)
				}
				const nodes = [...addedNodes, ...removedNodes]
				return (
					nodes.length > 0 &&
					nodes.every(
						(node) =>
							node instanceof Element &&
							node.matches('.boxsmix-custom-tooltip, .boxsmix-font-scope')
					)
				)
			}
		)
		if (!internal) reposition()
	})

	function open() {
		if (button.getBoundingClientRect().bottom <= getHeaderBottom()) return
		const currentUri = getCurrentUri()
		const playlist = Boolean(currentUri && uri.isPlaylistV1OrV2(currentUri))
		const local = isLocalFilesPage(currentUri)
		const collection = playlist || local || isLikedSongsPage(currentUri)
		const artist = Boolean(currentUri && uri.isArtist(currentUri))
		const album = Boolean(currentUri && uri.isAlbum(currentUri))
		for (const { element, item } of root.rows) {
			if (item.sortType === 'convertToSpotify') {
				element.style.display = local ? 'flex' : 'none'
			}
			if (item.sortType === 'playlistMixTools') {
				element.style.display = playlistToolsMenu && playlist ? 'flex' : 'none'
			}
			if (item.sortType === 'analyzeCurrentView') {
				const span = element.querySelector('span')
				const label = collection
					? 'Analyze Playlist'
					: artist
						? 'Analyze Artist'
						: album
							? 'Analyze Album'
							: 'Analyze Current View'
				if (span) span.innerText = label
				element.style.pointerEvents =
					collection || artist || album ? 'auto' : 'none'
			}
		}
		applyNativeMenuStyles(root.element)
		root.element.style.display = 'flex'
		root.element.style.top = '0px'
		root.element.style.left = '0px'
		document.body.appendChild(root.element)
		if (!reposition()) return
		if (!submenuTreeCreated) {
			createSubmenus(root)
			submenuTreeCreated = true
		}
		refreshTheme()

		openListeners = new AbortController()
		const { signal } = openListeners
		const outside = (event: Event) => {
			const { target } = event
			if (
				target instanceof Node &&
				(button.contains(target) ||
					root.element.contains(target) ||
					(target instanceof Element &&
						target.closest('.submenu.boxsmix-font-scope')))
			) {
				return
			}
			close()
		}
		const preventScroll = (event: Event) => {
			if (
				event.target instanceof Element &&
				event.target.closest(`.main-contextMenu-menu, #${COLUMN_SELECTOR_ID}`)
			) {
				return
			}
			event.preventDefault()
		}
		document.addEventListener('pointerdown', outside, { signal })
		document.addEventListener('contextmenu', outside, { signal })
		document.addEventListener('click', outside, { signal })
		document.addEventListener(
			'keydown',
			(event) => {
				if (event.key !== 'Escape') return
				close()
				button.focus()
			},
			{ signal }
		)
		window.addEventListener('scroll', reposition, { capture: true, signal })
		window.addEventListener('blur', close, { signal })
		window.addEventListener('resize', close, { signal })
		window.addEventListener('wheel', preventScroll, { passive: false, signal })
		window.addEventListener('touchmove', preventScroll, {
			passive: false,
			signal,
		})
		positionObserver.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['style', 'class'],
		})
	}

	function close() {
		openListeners?.abort()
		openListeners = undefined
		positionObserver.disconnect()
		root.element.style.display = 'none'
		root.element.remove()
		resetPanel(root)
		deps.closeLikeOverlays()
		button.style.filter = 'brightness(1)'
		deps.closeColumnSelector()
	}

	function resetSubmenus() {
		if (openListeners) close()
		function removeSubmenus(panel: MenuPanel) {
			for (const row of panel.rows) {
				if (!row.submenu) continue
				removeSubmenus(row.submenu)
				row.submenu.element.remove()
				row.submenu = undefined
			}
		}
		removeSubmenus(root)
		submenuTreeCreated = false
	}

	function setProcessing(active: boolean) {
		processing = active
		button.style.cursor = active ? 'default' : 'pointer'
		button.style.backgroundColor = active ? processingBackground : 'transparent'
		const color = active ? processingColor : getNativeTertiaryButtonColor()
		button.style.color = color
		if (icon) icon.style.fill = color
		for (const row of root.rows) {
			if (row.element instanceof HTMLButtonElement) {
				row.element.disabled = active
			}
		}
	}

	function setProgress(text: string) {
		button.innerText = text
	}

	function showLoader() {
		button.innerHTML = '<div class="loader"></div>'
	}

	function startProcessing(text?: string | null) {
		clearHighlights(root, true)
		setProcessing(true)
		if (text) setProgress(text)
		else showLoader()
		close()
	}

	function resetButtons() {
		setProcessing(false)
		setProgress('BoxsMix')
		if (icon) button.appendChild(icon)
		refreshTheme()
		button.style.filter = 'brightness(1)'
	}

	button.addEventListener('mouseenter', () => {
		button.style.cursor = 'pointer'
		if (!processing && !openListeners) button.style.filter = 'brightness(1.5)'
	})
	button.addEventListener('mouseleave', () => {
		button.style.cursor = 'pointer'
		if (!processing) button.style.filter = 'brightness(1)'
	})
	async function activateButton() {
		playlistToolsMenu?.close()
		if (processing) {
			const confirmed = await deps.confirm({
				title: 'Stop and Reload Spotify?',
				description:
					'This will stop the current BoxsMix operation and reload Spotify. Unsaved changes may be lost.',
				confirmText: 'Confirm',
				cancelText: 'Cancel',
			})
			if (confirmed === 'confirm') {
				close()
				setProgress('Stopping...')
				setProcessing(false)
				location.reload()
			}
		} else if (openListeners) {
			close()
		} else {
			button.style.filter = 'brightness(1)'
			open()
		}
	}
	button.addEventListener('click', (event) => {
		event.stopPropagation()
		void activateButton()
	})

	return {
		button,
		mount,
		close,
		closeIfOpen: () => {
			if (openListeners) close()
		},
		resetSubmenus,
		setProgress,
		showLoader,
		setProcessing,
		isProcessing: () => processing,
		startProcessing,
		resetButtons,
		refreshTheme,
		styleMenu: (element: HTMLElement) =>
			applyNativeMenuStyles(element, root.element),
	}
}
