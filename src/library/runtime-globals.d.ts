import type { ClientData } from '../spotify/host.ts'
import type {} from '../types/file-system-access.d.ts'

declare global {
	interface HTMLElement {
		_cleanup?: () => void
		_closeImmediate?: () => void
		_updateTag?(name: string, disabled?: boolean): void
		_anchor?: HTMLElement
		_dropdown?: HTMLElement
		_tip?: HTMLElement
		_triggerBtn?: HTMLElement
		cleanup?: () => void
		updateGradient?(min: number | null, max: number | null): void
		valToPos?(value: number): number
	}

	interface Window {
		protobuf?: ClientData
	}
}
