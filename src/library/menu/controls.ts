import { settingsSvg } from '../icons.ts'
import { GROUPING_SORT_TYPES } from '../playlist-actions/sort-types.ts'
import { sortReverseKey } from '../settings-backup/preferences.ts'
import {
	getGroupingIconSvg,
	getSortArrowSvg,
	ICON_PATHS,
	innerPlayPlusIconSvg,
} from './icons.ts'

const directionTooltips: Partial<Record<string, [string, string]>> = {
	playCount: ['Most Played First', 'Least Played First'],
	popularity: ['Most Popular First', 'Least Popular First'],
	artistMonthlyListeners: ['Most Listeners First', 'Fewest Listeners First'],
	releaseDate: ['Newest First', 'Oldest First'],
	trueReleaseDate: ['Newest First', 'Oldest First'],
	artistReleaseDate: ['Artist A–Z · Oldest First', 'Artist A–Z · Newest First'],
	tasteMatch: ['Best Match First', 'Lowest Match First'],
	energyWave: ['Standard Wave (Rise → Dip)', 'Inverted Wave (Dip → Rise)'],
	sortByLiked: ['Liked First', 'Unliked First'],
	averageColor: ['Spectrum: Red → Violet', 'Spectrum: Violet → Red'],
	tempo: ['Fastest First (High → Low BPM)', 'Slowest First (Low → High BPM)'],
	energy: ['Highest Energy First', 'Lowest Energy First'],
	danceability: ['Most Danceable First', 'Least Danceable First'],
	valence: ['Happiest First (High → Low)', 'Saddest First (Low → High)'],
	acousticness: ['Most Acoustic First', 'Least Acoustic First'],
	instrumentalness: ['Most Instrumental First', 'Least Instrumental First'],
	key: ['Camelot: 12B → 1A', 'Camelot: 1A → 12B'],
}

function positionTooltip(anchor: HTMLElement, tooltip: HTMLDivElement) {
	const rect = anchor.getBoundingClientRect()
	const tooltipRect = tooltip.getBoundingClientRect()
	const margin = 10
	const left = Math.max(
		margin,
		Math.min(
			rect.left + (rect.width - tooltipRect.width) / 2,
			window.innerWidth - tooltipRect.width - margin
		)
	)
	const top = rect.top - tooltipRect.height - 8
	tooltip.style.left = `${left}px`
	tooltip.style.top = `${top < margin ? rect.bottom + 8 : top}px`
}

function showTooltip(anchor: HTMLElement, text: string) {
	document
		.querySelectorAll('.boxsmix-custom-tooltip')
		.forEach((tip) => tip.remove())
	const tooltip = document.createElement('div')
	tooltip.className = 'boxsmix-custom-tooltip'
	tooltip.innerText = text
	tooltip.style.cssText = `
		position: fixed;
		background-color: #282828;
		color: #fff;
		padding: 5px 10px;
		border-radius: 4px;
		font-size: 12px;
		box-shadow: 0 4px 8px rgba(0, 0, 0, 0.4);
		z-index: 10000;
		pointer-events: none;
		white-space: nowrap;
		opacity: 0;
		transition: opacity 0.2s;
	`
	document.body.appendChild(tooltip)
	positionTooltip(anchor, tooltip)
	requestAnimationFrame(() => {
		tooltip.style.opacity = '1'
	})
	return tooltip
}

type ControlOptions = {
	kind: 'grouping' | 'sort' | 'settings'
	getTooltip: () => string
	sync: (
		button: HTMLButtonElement,
		hovered: boolean,
		rowHovered: boolean
	) => void
	onClick?: (event: MouseEvent) => void | Promise<void>
}

function createHoverControl(
	row: HTMLButtonElement,
	{ kind, getTooltip, sync, onClick }: ControlOptions
) {
	const button = document.createElement('button')
	button.dataset.spInnerBtn = kind
	button.style.cssText = `
		background-color: transparent;
		border: none;
		border-radius: 2px;
		padding: 0;
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		margin-left: 10px;
		margin-right: -8px;
		flex-shrink: 0;
		color: inherit;
		opacity: 0.46;
		transition: opacity 0.15s ease;
	`
	let hovered = false
	let rowHovered = false
	let tooltip: HTMLDivElement | undefined

	const refresh = () => sync(button, hovered, rowHovered)
	function clearTooltip() {
		tooltip?.remove()
		tooltip = undefined
	}
	function reset() {
		hovered = false
		rowHovered = false
		clearTooltip()
		refresh()
	}

	row.addEventListener('mouseenter', () => {
		rowHovered = true
		refresh()
	})
	row.addEventListener('mouseleave', reset)
	button.addEventListener('mouseenter', () => {
		hovered = true
		refresh()
		tooltip = showTooltip(button, getTooltip())
	})
	button.addEventListener('mouseleave', () => {
		hovered = false
		refresh()
		clearTooltip()
	})
	button.addEventListener('click', (event) => {
		event.stopPropagation()
		if (kind === 'settings') clearTooltip()
		void onClick?.(event)
		refresh()
		if (tooltip) {
			tooltip.innerText = getTooltip()
			positionTooltip(button, tooltip)
		}
	})

	return { button, refresh, reset }
}

export type MenuControl = ReturnType<typeof createHoverControl>

export function createSortControl(
	row: HTMLButtonElement,
	sortType: string,
	sortOrder: Record<string, boolean>
) {
	const grouping = GROUPING_SORT_TYPES.has(sortType)
	const reversed = Boolean(sortOrder[sortType])
	const icon = grouping
		? getGroupingIconSvg(reversed)
		: getSortArrowSvg(reversed)
	const path = icon.querySelector('path')
	icon.style.transition = grouping ? 'stroke 0.15s ease' : 'fill 0.15s ease'

	const control = createHoverControl(row, {
		kind: grouping ? 'grouping' : 'sort',
		getTooltip: () => {
			const active = sortOrder[sortType]
			if (grouping) return active ? 'Group by Album: On' : 'Group by Album: Off'
			const pair = directionTooltips[sortType]
			return pair?.[active ? 1 : 0] ?? (active ? 'Ascending' : 'Descending')
		},
		sync: (button, hovered, rowHovered) => {
			const active = sortOrder[sortType]
			if (grouping) {
				path?.setAttribute(
					'd',
					active ? ICON_PATHS.groupAlbum : ICON_PATHS.ungroupList
				)
				icon.style.stroke = hovered || active ? '#1ED760' : 'currentColor'
				button.style.opacity = hovered
					? '1'
					: active
						? rowHovered
							? '0.95'
							: '0.85'
						: rowHovered
							? '0.82'
							: '0.46'
			} else {
				path?.setAttribute(
					'd',
					active ? ICON_PATHS.sortAsc : ICON_PATHS.sortDesc
				)
				icon.style.fill = hovered ? '#1ED760' : 'currentColor'
				button.style.opacity = hovered ? '1' : rowHovered ? '0.82' : '0.46'
			}
		},
		onClick: () => {
			sortOrder[sortType] = !sortOrder[sortType]
			localStorage.setItem(
				sortReverseKey(sortType),
				String(sortOrder[sortType])
			)
		},
	})
	control.button.appendChild(icon)
	control.refresh()
	return control
}

export function createSettingsControl(
	row: HTMLButtonElement,
	onClick: ControlOptions['onClick']
) {
	const control = createHoverControl(row, {
		kind: 'settings',
		getTooltip: () => 'Source Settings',
		sync: (button, hovered, rowHovered) => {
			button.style.opacity = hovered ? '1' : rowHovered ? '0.82' : '0.46'
		},
		onClick,
	})
	control.button.innerHTML = settingsSvg.replace(
		'<svg',
		'<svg width="15" height="15" fill="currentColor"'
	)
	return control
}

export function createShuffleControl(onShuffle: () => Promise<void>) {
	const button = document.createElement('button')
	button.title = 'Shuffle and Add to Queue'
	button.innerHTML = innerPlayPlusIconSvg
	const background = 'rgba(var(--spice-rgb-selected-row), 0.03)'
	const hoverBackground = 'rgba(var(--spice-rgb-selected-row), 0.2)'
	button.style.cssText = `
		color: #ffffffe6;
		border: 1px solid rgba(255, 255, 255, 0.1);
		border-radius: 8px;
		padding: 0;
		width: 35px;
		height: 25px;
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
		transition: background-color 0.1s ease;
		margin-left: auto;
		margin-right: -3px;
		flex-shrink: 0;
	`
	button.style.backgroundColor = background
	button.addEventListener('mouseenter', () => {
		button.style.backgroundColor = hoverBackground
	})
	button.addEventListener('mouseleave', () => {
		button.style.backgroundColor = background
	})
	button.addEventListener('click', (event) => {
		event.stopPropagation()
		button.style.backgroundColor = background
		void onShuffle()
	})
	return button
}
