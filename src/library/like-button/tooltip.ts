export function createLikeTooltip() {
	let anchor: HTMLElement | undefined
	let tooltip: HTMLElement | undefined
	let timer: ReturnType<typeof setTimeout> | undefined
	let listeners: AbortController | undefined

	function hide() {
		anchor = undefined
		clearTimeout(timer)
		listeners?.abort()
		tooltip?.remove()
		tooltip = undefined
	}

	function show(button: HTMLElement, text: string) {
		hide()
		anchor = button
		timer = setTimeout(() => {
			if (!button.isConnected) return
			const tip = document.createElement('div')
			tip.className = 'like-button-tooltip boxsmix-font-scope'
			tip.textContent = text
			tip.style.cssText =
				'position: fixed; z-index: 100000; pointer-events: none;'
			document.body.appendChild(tip)
			tooltip = tip

			const rect = button.getBoundingClientRect()
			const { width, height } = tip.getBoundingClientRect()
			const left = Math.max(
				8,
				Math.min(
					rect.left + (rect.width - width) / 2,
					window.innerWidth - width - 8
				)
			)
			const top = rect.top - height - 8
			tip.style.top = `${top < 8 ? rect.bottom + 8 : top}px`
			tip.style.left = `${left}px`
			requestAnimationFrame(() => {
				if (tooltip === tip) tip.classList.add('visible')
			})

			listeners = new AbortController()
			const { signal } = listeners
			const passive = { capture: true, passive: true, signal }
			window.addEventListener('wheel', hide, passive)
			window.addEventListener('scroll', hide, passive)
			window.addEventListener('pointerdown', hide, { capture: true, signal })
			window.addEventListener('keydown', hide, { signal })
			window.addEventListener('blur', hide, { signal })
			window.addEventListener('resize', hide, { signal })
		}, 150)
	}

	return {
		show,
		hide,
		closeFor(button: HTMLElement) {
			if (anchor === button) hide()
		},
	}
}

export type LikeTooltip = ReturnType<typeof createLikeTooltip>
