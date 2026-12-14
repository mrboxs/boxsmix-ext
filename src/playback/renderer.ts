import type { ReactElement } from 'react'
import type { ReadySpicetify } from '../spotify/spicetify.ts'

type HostReactDOM = {
	createRoot?: NonNullable<ReadySpicetify['ReactDOM']>['createRoot']
	render?: (view: ReactElement, container: HTMLElement) => void
	unmountComponentAtNode?: (container: HTMLElement) => void
}

export function createRenderer(
	reactDom: HostReactDOM | undefined,
	container: HTMLElement
) {
	if (typeof reactDom?.createRoot === 'function') {
		return reactDom.createRoot(container)
	}
	const render = reactDom?.render
	const unmount = reactDom?.unmountComponentAtNode
	if (typeof render !== 'function' || typeof unmount !== 'function') return
	return {
		render(view: ReactElement) {
			render(view, container)
		},
		unmount() {
			unmount(container)
		},
	}
}
