import type { ClientData } from '../spotify/host.ts'
import type {} from '../types/file-system-access.d.ts'

declare global {
	interface HTMLElement {
		_cleanup?: () => void
		_closeImmediate?: () => void
		_resetHoverState?: () => void
		_syncFromState?: () => void
		_updateTag?(name: string, disabled?: boolean): void
		_anchor?: HTMLElement
		_activeSubMenuParent?: HTMLElement
		_submenu?: HTMLElement
		_dropdown?: HTMLElement
		_tooltip?: HTMLElement
		_tip?: HTMLElement
		_triggerBtn?: HTMLElement
		cleanup?: () => void
		updateGradient?(min: number | null, max: number | null): void
		valToPos?(value: number): number
	}

	interface Window {
		mainMenuAbortController?: AbortController
		rspackChunk?: ClientData
		rspackChunkclient_web?: ClientData
		webpackChunkclient_web?: ClientData
		protobuf?: ClientData
	}
}
