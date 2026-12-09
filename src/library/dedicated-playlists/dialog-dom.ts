export type DedicatedOverlay = HTMLDivElement & { _cleanup?: () => void }

export function createOverlay(id: string): DedicatedOverlay {
	const existing = document.querySelector<DedicatedOverlay>(`#${id}`)
	existing?._cleanup?.()
	existing?.remove()
	const overlay = document.createElement('div')
	overlay.id = id
	return overlay
}

export function requiredElement<Element extends HTMLElement>(
	root: ParentNode,
	selector: string
) {
	const element = root.querySelector<Element>(selector)
	if (!element) {
		throw new Error(`Missing Dedicated Playlists control ${selector}`)
	}
	return element
}

export function listenAsync<K extends keyof HTMLElementEventMap>(
	element: HTMLElement,
	type: K,
	listener: (event: HTMLElementEventMap[K]) => Promise<void>
) {
	element.addEventListener(type, (event) => {
		void listener(event).catch((error) =>
			console.error('[BoxsMix] Dedicated dialog action failed:', error)
		)
	})
}
