export type SettingsOverlay = HTMLDivElement & { _cleanup?: () => void }

export function removeSettingsOverlay(id: string) {
	const existing = document.querySelector<SettingsOverlay>(`#${id}`)
	existing?._cleanup?.()
	existing?.remove()
}

export function requireControl<T extends HTMLElement>(
	root: ParentNode,
	selector: string
) {
	const control = root.querySelector<T>(selector)
	if (!control) throw new Error(`Missing Settings control ${selector}`)
	return control
}

export function bindOverlayClose(
	overlay: SettingsOverlay,
	closeButton: HTMLElement
) {
	const events = new AbortController()
	overlay._cleanup = () => events.abort()
	function close() {
		if (events.signal.aborted) return
		events.abort()
		overlay.style.opacity = '0'
		overlay.style.pointerEvents = 'none'
		setTimeout(() => overlay.remove(), 200)
	}
	document.addEventListener(
		'keydown',
		(event) => {
			if (event.key !== 'Escape') return
			event.preventDefault()
			event.stopPropagation()
			close()
		},
		{ capture: true, signal: events.signal }
	)
	closeButton.addEventListener('click', close, { signal: events.signal })
	overlay.addEventListener(
		'click',
		(event) => {
			if (event.target === overlay) close()
		},
		{ signal: events.signal }
	)
	requestAnimationFrame(() => {
		if (!events.signal.aborted) overlay.style.opacity = '1'
	})
	return { close, signal: events.signal }
}
