type DialogOverlay = HTMLDivElement & { _cleanup?: () => void }

export function createOverlay(id: string): DialogOverlay {
	const existing = document.querySelector<DialogOverlay>(`#${id}`)
	existing?._cleanup?.()
	existing?.remove()

	const overlay: DialogOverlay = document.createElement('div')
	overlay.id = id
	return overlay
}

export function requiredElement<T extends HTMLElement>(
	root: ParentNode,
	selector: string
) {
	const element = root.querySelector<T>(selector)
	if (!element) {
		throw new Error(`Missing element in Dynamic Playlists: ${selector}`)
	}
	return element
}

export function listenAsync<K extends keyof HTMLElementEventMap>(
	element: HTMLElement,
	type: K,
	listener: (event: HTMLElementEventMap[K]) => Promise<void>
) {
	element.addEventListener(type, (event) => {
		void listener(event).catch((error: unknown) => {
			console.error('[BoxsMix Dynamic] Dialog action failed:', error)
		})
	})
}
