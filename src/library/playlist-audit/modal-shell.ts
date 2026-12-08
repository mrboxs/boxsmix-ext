import { executeAuditCleanCopy, executeAuditTrackRemoval } from './actions.ts'
import type { AuditActionDependencies } from './dependencies.ts'
import type { AuditMode, AuditSelection, AuditSource } from './types.ts'

const replaceDialogs = new WeakMap<HTMLElement, () => void>()

export function requireElement<Element extends HTMLElement>(
	root: ParentNode,
	selector: string
) {
	const element = root.querySelector<Element>(selector)
	if (!element) throw new Error(`Missing audit control ${selector}`)
	return element
}

export function createAuditModal(
	{ id, modalClass, width }: { id: string; modalClass: string; width: number },
	resolve: () => void
) {
	const existing = document.getElementById(id)
	if (existing) {
		replaceDialogs.get(existing)?.()
		existing.remove()
	}

	const overlay = document.createElement('div')
	overlay.id = id
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0, 0, 0, 0.7); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); z-index: 2002; display: flex; justify-content: center; align-items: center; opacity: 0; transition: opacity 0.2s ease;`

	const modalContainer = document.createElement('div')
	modalContainer.className = `${modalClass} boxsmix-modal-container boxsmix-font-scope`
	modalContainer.style.cssText = `box-sizing: border-box !important; position: relative !important; z-index: 2003; width: min(${width}px, 95vw) !important; max-width: ${width}px !important; min-width: min(340px, 95vw) !important; min-height: 0 !important; max-height: 90vh !important; flex-shrink: 0 !important; display: flex; flex-direction: column; border-radius: 30px; overflow: hidden; background-color: #181818 !important; color: var(--spice-text, #ffffff); border: 1px solid #282828; box-shadow: 0 20px 50px rgba(0,0,0,0.6);`
	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })
	const controller = new AbortController()
	const { signal } = controller

	replaceDialogs.set(overlay, () => {
		if (!signal.aborted) {
			controller.abort()
			resolve()
		}
	})

	return {
		overlay,
		modalContainer,
		shadowRoot,
		signal,
		mount: () => {
			document.body.appendChild(overlay)
			overlay.appendChild(modalContainer)
			const frame = requestAnimationFrame(() => {
				overlay.style.opacity = '1'
			})
			signal.addEventListener('abort', () => cancelAnimationFrame(frame), {
				once: true,
			})
		},
		close: (forAction = false) => {
			if (signal.aborted) return false
			controller.abort()
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			setTimeout(() => {
				overlay.remove()
				if (!forAction) resolve()
			}, 200)
			return true
		},
	}
}

type AuditMenu = { close: () => void; isOpen: () => boolean }
type AuditDialog = ReturnType<typeof createAuditModal>

export function bindAuditDismissal(
	{ overlay, shadowRoot, signal, close }: AuditDialog,
	rowMenu: AuditMenu,
	backupMenu: AuditMenu
) {
	window.addEventListener(
		'keydown',
		(event) => {
			if (event.key !== 'Escape') return
			const menu = backupMenu.isOpen()
				? backupMenu
				: rowMenu.isOpen()
					? rowMenu
					: null
			if (menu) {
				event.preventDefault()
				event.stopImmediatePropagation()
				menu.close()
				return
			}
			if (document.getElementById('boxsmix-confirmation-overlay')) return
			event.preventDefault()
			close()
		},
		{ signal }
	)

	for (const selector of ['#closeModalX', '#closeModalBtn']) {
		requireElement<HTMLButtonElement>(shadowRoot, selector).addEventListener(
			'click',
			() => close(),
			{ signal }
		)
	}
	overlay.addEventListener(
		'click',
		(event) => {
			if (event.target !== overlay) return
			rowMenu.close()
			backupMenu.close()
			event.preventDefault()
			event.stopPropagation()
		},
		{ signal }
	)
	shadowRoot.addEventListener(
		'click',
		(event) => {
			const target = event.target as Element
			if (!target.closest('.row-menu-btn, .sp-row-menu')) rowMenu.close()
			if (!target.closest('.sp-audit-popover-wrapper')) backupMenu.close()
		},
		{ signal }
	)
}

export function bindAuditActions(
	{ shadowRoot, signal, close }: AuditDialog,
	context: AuditSource,
	mode: AuditMode,
	getSelection: () => AuditSelection,
	resolve: () => void,
	services: AuditActionDependencies
) {
	const actionBtn = requireElement<HTMLButtonElement>(shadowRoot, '#actionBtn')
	const createCopyBtn =
		shadowRoot.querySelector<HTMLButtonElement>('#createCopyBtn')
	let pending = false
	const runAction = async (action: 'copy' | 'remove') => {
		if (pending || signal.aborted) return
		const selection = getSelection()
		if (selection.chosen.length === 0) return
		pending = true
		const closeForAction = () => close(true)
		try {
			const started =
				action === 'copy'
					? await executeAuditCleanCopy(
							selection.remaining,
							context,
							mode,
							closeForAction,
							services
						)
					: await executeAuditTrackRemoval(
							selection.chosen,
							context,
							mode,
							closeForAction,
							services
						)
			if (started) resolve()
		} finally {
			pending = false
		}
	}
	createCopyBtn?.addEventListener(
		'click',
		() => {
			void runAction('copy')
		},
		{ signal }
	)
	actionBtn.addEventListener(
		'click',
		() => {
			const canModify =
				context.canEditPlaylist || context.kind === 'liked-songs'
			void runAction(canModify ? 'remove' : 'copy')
		},
		{ signal }
	)
	return { actionBtn, createCopyBtn }
}
