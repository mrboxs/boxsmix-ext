export function getNativeMenuTextColor() {
	try {
		const liveBtn = document.querySelector<HTMLButtonElement>(
			'ul[role="menu"]:not(.boxsmix-font-scope) button, .main-contextMenu-menu:not(.boxsmix-font-scope) button'
		)
		if (liveBtn) {
			const liveColor = window.getComputedStyle(liveBtn).color
			if (
				liveColor &&
				liveColor !== 'rgba(0, 0, 0, 0)' &&
				liveColor !== 'transparent' &&
				liveColor !== 'rgb(179, 179, 179)'
			) {
				return liveColor
			}
		}

		const bodyStyles = window.getComputedStyle(document.body)
		const spiceText = bodyStyles.getPropertyValue('--spice-text').trim()
		if (spiceText) {
			const lower = spiceText.toLowerCase()
			if (
				lower === '#ffffff' ||
				lower === '#fff' ||
				lower === 'rgb(255, 255, 255)'
			) {
				return 'rgba(255, 255, 255, 0.9)'
			}
			return spiceText
		}

		const textBase = bodyStyles.getPropertyValue('--text-base').trim()
		if (textBase) {
			return textBase
		}
	} catch {
		// Use the default text color if the native styles are unavailable.
	}

	return 'rgba(255, 255, 255, 0.9)'
}

export function getNativeTertiaryButtonColor() {
	const rgbaToSolidRgb = (colorStr: string) => {
		const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(
			colorStr
		)
		if (!match) return colorStr

		const [, red, green, blue, alpha = '1'] = match
		const a = parseFloat(alpha)
		if (a === 1) return colorStr

		const r = parseInt(red, 10)
		const g = parseInt(green, 10)
		const b = parseInt(blue, 10)
		const bg = 24

		const newR = Math.round((1 - a) * bg + a * r)
		const newG = Math.round((1 - a) * bg + a * g)
		const newB = Math.round((1 - a) * bg + a * b)

		return `rgb(${newR}, ${newG}, ${newB})`
	}

	const existingSortBtn = document.querySelector<HTMLElement>(
		'.x-sortBox-sortDropdown'
	)
	if (existingSortBtn) {
		let color = window.getComputedStyle(existingSortBtn).color
		const opacity = parseFloat(
			window.getComputedStyle(existingSortBtn).opacity || '1'
		)
		if (opacity < 1 && color.startsWith('rgb(')) {
			const rgbVals = color.match(/\d+/g)
			if (rgbVals && rgbVals.length >= 3) {
				color = `rgba(${rgbVals[0]}, ${rgbVals[1]}, ${rgbVals[2]}, ${opacity})`
			}
		}
		if (color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
			return rgbaToSolidRgb(color)
		}
	}

	const existingSearchIcon = document.querySelector<HTMLElement>(
		'.x-filterBox-expandButton'
	)
	if (existingSearchIcon) {
		const color = window.getComputedStyle(existingSearchIcon).color
		if (color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
			return rgbaToSolidRgb(color)
		}
	}

	const tempBtn = document.createElement('button')
	tempBtn.className = 'x-sortBox-sortDropdown'
	tempBtn.style.cssText =
		'position: absolute; top: -9999px; left: -9999px; visibility: hidden; color: var(--spice-subtext, #b3b3b3);'
	document.body.appendChild(tempBtn)

	let textColor = window.getComputedStyle(tempBtn).color
	document.body.removeChild(tempBtn)

	if (
		!textColor ||
		textColor === 'rgba(0, 0, 0, 0)' ||
		textColor === 'transparent'
	) {
		textColor = '#b3b3b3'
	}

	return rgbaToSolidRgb(textColor)
}

function extractMenuStyles(comp: CSSStyleDeclaration) {
	let bg = comp.backgroundColor
	if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') {
		const bodyStyle = window.getComputedStyle(document.body)
		const parseColor = (val: string) => {
			if (!val) return ''
			const trimmed = val.trim()
			return !trimmed.startsWith('#') &&
				!trimmed.startsWith('rgb') &&
				!trimmed.startsWith('hsl') &&
				/^[0-9a-fA-F]{3,8}$/.test(trimmed)
				? `#${trimmed}`
				: trimmed
		}
		bg =
			parseColor(bodyStyle.getPropertyValue('--spice-card')) ||
			parseColor(bodyStyle.getPropertyValue('--spice-main-elevated')) ||
			parseColor(bodyStyle.getPropertyValue('--background-elevated-base')) ||
			'#282828'
	}
	return {
		backgroundColor: bg,
		backgroundImage:
			comp.backgroundImage && comp.backgroundImage !== 'none'
				? comp.backgroundImage
				: '',
		backdropFilter:
			comp.backdropFilter ||
			comp.getPropertyValue('-webkit-backdrop-filter') ||
			'',
		borderRadius: comp.borderRadius,
		boxShadow:
			comp.boxShadow && comp.boxShadow !== 'none' ? comp.boxShadow : '',
		borderTopWidth: comp.borderTopWidth,
		borderTopStyle: comp.borderTopStyle,
		borderTopColor: comp.borderTopColor,
		borderRightWidth: comp.borderRightWidth,
		borderRightStyle: comp.borderRightStyle,
		borderRightColor: comp.borderRightColor,
		borderBottomWidth: comp.borderBottomWidth,
		borderBottomStyle: comp.borderBottomStyle,
		borderBottomColor: comp.borderBottomColor,
		borderLeftWidth: comp.borderLeftWidth,
		borderLeftStyle: comp.borderLeftStyle,
		borderLeftColor: comp.borderLeftColor,
	}
}

export function createMenuTheme() {
	let cachedNativeMenuStyles: ReturnType<typeof extractMenuStyles> | null = null

	function getNativeMenuStyles() {
		if (cachedNativeMenuStyles) return cachedNativeMenuStyles

		const liveMenu = document.querySelector<HTMLElement>(
			'.main-contextMenu-menu:not(.boxsmix-font-scope), ul[role="menu"]:not(.boxsmix-font-scope)'
		)
		if (liveMenu) {
			const comp = window.getComputedStyle(liveMenu)
			if (
				comp.backgroundColor &&
				comp.backgroundColor !== 'transparent' &&
				comp.backgroundColor !== 'rgba(0, 0, 0, 0)'
			) {
				cachedNativeMenuStyles = extractMenuStyles(comp)
				return cachedNativeMenuStyles
			}
		}

		let wrapper: HTMLDivElement | null = null
		try {
			wrapper = document.createElement('div')
			wrapper.style.cssText =
				'position: fixed; top: -9999px; left: -9999px; visibility: hidden; pointer-events: none; z-index: -9999;'

			const tippy = document.createElement('div')
			tippy.className = 'main-contextMenu-tippy'

			const menu = document.createElement('div')
			menu.className =
				'main-contextMenu-menu encore-dark-theme encore-layout-themes'
			menu.setAttribute('role', 'menu')

			const ul = document.createElement('ul')
			ul.className = 'main-contextMenu-menu'
			ul.setAttribute('role', 'menu')
			menu.appendChild(ul)

			tippy.appendChild(menu)
			wrapper.appendChild(tippy)
			document.body.appendChild(wrapper)

			let comp = window.getComputedStyle(menu)
			if (
				!comp.backgroundColor ||
				comp.backgroundColor === 'transparent' ||
				comp.backgroundColor === 'rgba(0, 0, 0, 0)'
			) {
				const ulComp = window.getComputedStyle(ul)
				if (
					ulComp.backgroundColor &&
					ulComp.backgroundColor !== 'transparent' &&
					ulComp.backgroundColor !== 'rgba(0, 0, 0, 0)'
				) {
					comp = ulComp
				}
			}
			cachedNativeMenuStyles = extractMenuStyles(comp)
			return cachedNativeMenuStyles
		} catch {
			return null
		} finally {
			wrapper?.remove()
		}
	}

	function applyNativeMenuStyles(
		targetMenu: HTMLElement,
		sourceElement?: Element
	) {
		let styles: ReturnType<typeof extractMenuStyles> | null = null
		if (
			sourceElement &&
			sourceElement !== targetMenu &&
			sourceElement.isConnected
		) {
			const comp = window.getComputedStyle(sourceElement)
			if (
				comp.backgroundColor &&
				comp.backgroundColor !== 'transparent' &&
				comp.backgroundColor !== 'rgba(0, 0, 0, 0)'
			) {
				styles = extractMenuStyles(comp)
			}
		}
		styles ??= getNativeMenuStyles()
		if (!styles) return

		if (
			styles.backgroundColor &&
			styles.backgroundColor !== 'transparent' &&
			styles.backgroundColor !== 'rgba(0, 0, 0, 0)'
		) {
			targetMenu.style.backgroundColor = styles.backgroundColor
		}
		if (styles.backgroundImage) {
			targetMenu.style.backgroundImage = styles.backgroundImage
		}
		if (styles.backdropFilter && styles.backdropFilter !== 'none') {
			targetMenu.style.backdropFilter = styles.backdropFilter
			targetMenu.style.setProperty(
				'-webkit-backdrop-filter',
				styles.backdropFilter
			)
		} else {
			targetMenu.style.backdropFilter = 'blur(8px)'
			targetMenu.style.setProperty('-webkit-backdrop-filter', 'blur(8px)')
		}
		if (styles.borderRadius && styles.borderRadius !== '0px') {
			targetMenu.style.borderRadius = styles.borderRadius
		}
		if (styles.boxShadow) {
			targetMenu.style.boxShadow = styles.boxShadow
		} else {
			targetMenu.style.boxShadow =
				'0 16px 24px rgba(var(--spice-rgb-shadow), .3), 0 6px 8px rgba(var(--spice-rgb-shadow), .2)'
		}
		if (
			styles.borderTopWidth &&
			styles.borderTopWidth !== '0px' &&
			styles.borderTopStyle !== 'none'
		) {
			targetMenu.style.borderTop = `${styles.borderTopWidth} ${styles.borderTopStyle} ${styles.borderTopColor}`
			targetMenu.style.borderRight = `${styles.borderRightWidth} ${styles.borderRightStyle} ${styles.borderRightColor}`
			targetMenu.style.borderBottom = `${styles.borderBottomWidth} ${styles.borderBottomStyle} ${styles.borderBottomColor}`
			targetMenu.style.borderLeft = `${styles.borderLeftWidth} ${styles.borderLeftStyle} ${styles.borderLeftColor}`
		} else {
			targetMenu.style.border = 'none'
		}
	}

	return {
		applyNativeMenuStyles,
		invalidate: () => {
			cachedNativeMenuStyles = null
		},
	}
}
