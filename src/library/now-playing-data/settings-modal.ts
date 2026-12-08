import type { NowPlayingDependencies } from './dependencies.ts'
import {
	formatsFor,
	nowPlayingSettingsMarkup,
	settingsButtonSelector,
	settingsToggleSelector,
} from './settings-markup.ts'
import type { NowPlayingEditor } from './settings-markup.ts'
import { createNowPlayingItem } from './settings.ts'
import type { NowPlayingConfig, NowPlayingPosition } from './settings.ts'

export function syncNowPlayingSettingsControls(enabled: boolean) {
	const root = document.querySelector('.boxsmix-settings')?.shadowRoot
	const toggle =
		root?.querySelector<HTMLInputElement>(settingsToggleSelector) ??
		document.querySelector<HTMLInputElement>(settingsToggleSelector)
	const settingsButton =
		root?.querySelector<HTMLButtonElement>(settingsButtonSelector) ??
		document.querySelector<HTMLButtonElement>(settingsButtonSelector)
	if (toggle) toggle.checked = enabled
	if (settingsButton) settingsButton.disabled = !enabled
}

export function bindNowPlayingSettings(
	root: ParentNode,
	changeEnabled: (enabled: boolean) => void,
	openSettings: () => void
) {
	const toggle = root.querySelector<HTMLInputElement>(settingsToggleSelector)
	const settingsButton = root.querySelector<HTMLButtonElement>(
		settingsButtonSelector
	)
	if (!toggle || !settingsButton) return

	settingsButton.disabled = !toggle.checked
	toggle.addEventListener('change', () => {
		settingsButton.disabled = !toggle.checked
		changeEnabled(toggle.checked)
	})
	settingsButton.addEventListener('click', openSettings)
}

function sectionOf(element: HTMLElement): NowPlayingPosition {
	return element.dataset.section === 'artist' ? 'artist' : 'title'
}

export function createNowPlayingSettingsModal(
	escapeHtml: NowPlayingDependencies['escapeHtml'],
	commit: (config: NowPlayingConfig, refresh: boolean) => void
) {
	let removeOverlay: (() => void) | undefined

	return function show(config: NowPlayingConfig, fromSettings: boolean) {
		removeOverlay?.()
		const draft = structuredClone(config)
		const abort = new AbortController()
		let editing: NowPlayingEditor = { section: null, index: -1 }
		let lastEditing = editing
		let closeDropdown: ((event: MouseEvent) => void) | undefined
		let removalAnimation: ReturnType<typeof setTimeout> | undefined
		let closeAnimation: ReturnType<typeof setTimeout> | undefined
		let closing = false
		const overlay = document.createElement('div')
		overlay.id = 'boxsmix-np-settings-overlay'
		const background = fromSettings
			? 'rgba(0, 0, 0, 0.7)'
			: 'rgba(0, 0, 0, 0.5)'
		const backdrop = fromSettings
			? 'backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);'
			: ''
		overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: ${background}; z-index: 2005;
        display: flex; justify-content: center; align-items: center;
        ${backdrop} opacity: 0; transition: opacity 0.2s ease;
    `
		const modal = document.createElement('div')
		modal.className = 'boxsmix-np-settings-modal boxsmix-font-scope'
		modal.style.cssText = `
        box-sizing: border-box !important;
        z-index: 2006;
        width: min(700px, 92vw) !important;
        max-width: 700px !important;
        min-width: min(320px, 92vw) !important;
        min-height: 0 !important;
        max-height: 85vh !important;
        flex-shrink: 0 !important;
        overflow: hidden;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 2px solid #282828;
        border-radius: 16px;
        display: flex;
        flex-direction: column;
        box-shadow: 0 16px 48px rgba(0,0,0,0.5);
    `
		const root = modal.attachShadow({ mode: 'open' })

		function removeDropdownListener() {
			if (closeDropdown) document.removeEventListener('click', closeDropdown)
			closeDropdown = undefined
		}

		function dispose() {
			clearTimeout(removalAnimation)
			clearTimeout(closeAnimation)
			removeDropdownListener()
			abort.abort()
			overlay.remove()
			if (removeOverlay === dispose) removeOverlay = undefined
		}
		removeOverlay = dispose

		function close() {
			if (closing) return
			closing = true
			clearTimeout(removalAnimation)
			removeDropdownListener()
			abort.abort()
			commit(draft, true)
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			closeAnimation = setTimeout(dispose, 200)
		}

		document.addEventListener(
			'keydown',
			(event) => {
				if (event.key !== 'Escape') return
				event.preventDefault()
				event.stopPropagation()
				const dropdown = root.querySelector('.separator-dropdown.visible')
				if (dropdown) {
					dropdown.classList.remove('visible')
					removeDropdownListener()
				} else close()
			},
			{ capture: true, signal: abort.signal }
		)

		function render() {
			clearTimeout(removalAnimation)
			removalAnimation = undefined
			removeDropdownListener()
			const animate =
				editing.section !== lastEditing.section ||
				editing.index !== lastEditing.index
			root.innerHTML = nowPlayingSettingsMarkup(
				draft,
				editing,
				animate,
				escapeHtml
			)
			lastEditing = editing

			root.querySelector('#np-close-x')?.addEventListener('click', close)
			root.querySelector('#np-save-btn')?.addEventListener('click', close)
			for (const toggle of root.querySelectorAll<HTMLInputElement>(
				'.section-toggle'
			)) {
				toggle.addEventListener('change', () => {
					draft[sectionOf(toggle)].enabled = toggle.checked
					commit(draft, !fromSettings)
					render()
				})
			}
			for (const button of root.querySelectorAll<HTMLButtonElement>(
				'.add-pill-btn'
			)) {
				button.addEventListener('click', () => {
					const section = sectionOf(button)
					const items = draft[section].items
					items.push(createNowPlayingItem('playCount', 'raw'))
					editing = { section, index: items.length - 1 }
					commit(draft, !fromSettings)
					render()
				})
			}
			for (const pill of root.querySelectorAll<HTMLElement>('.np-pill')) {
				pill.addEventListener('click', () => {
					if (removalAnimation !== undefined) return
					const section = sectionOf(pill)
					const index = Number(pill.dataset.index)
					editing =
						editing.section === section && editing.index === index
							? { section: null, index: -1 }
							: { section, index }
					render()
				})
			}

			if (!editing.section) return
			const { section, index } = editing
			const { items } = draft[section]
			const item = items[index]
			const panel = root.querySelector<HTMLElement>('.item-settings-panel')
			if (!panel) return
			const typeSelect =
				panel.querySelector<HTMLSelectElement>('.item-type-select')
			typeSelect?.addEventListener('change', () => {
				item.type = typeSelect.value
				item.format = formatsFor(item.type)[0][0]
				commit(draft, !fromSettings)
				render()
			})
			const formatSelect = panel.querySelector<HTMLSelectElement>(
				'.item-format-select'
			)
			formatSelect?.addEventListener('change', () => {
				item.format = formatSelect.value
				commit(draft, !fromSettings)
			})
			const separator = panel.querySelector<HTMLInputElement>(
				'.item-separator-input'
			)
			separator?.addEventListener('input', () => {
				item.separator = separator.value
				commit(draft, !fromSettings)
			})
			separator?.addEventListener('blur', render)
			const presetButton = panel.querySelector<HTMLButtonElement>(
				'.toggle-sep-menu-btn'
			)
			const dropdown = panel.querySelector<HTMLElement>('.separator-dropdown')
			if (presetButton && dropdown) {
				presetButton.addEventListener('click', (event) => {
					event.stopPropagation()
					removeDropdownListener()
					if (!dropdown.classList.toggle('visible')) return

					const body = presetButton.closest('.np-modal-body')
					const openAbove =
						body &&
						body.getBoundingClientRect().bottom -
							presetButton.getBoundingClientRect().bottom <
							150
					dropdown.style.top = openAbove ? 'auto' : '100%'
					dropdown.style.bottom = openAbove ? '100%' : 'auto'
					dropdown.style.marginTop = openAbove ? '0' : '4px'
					dropdown.style.marginBottom = openAbove ? '4px' : '0'
					closeDropdown = (click) => {
						const path = click.composedPath()
						if (!path.includes(dropdown) && !path.includes(presetButton)) {
							dropdown.classList.remove('visible')
							removeDropdownListener()
						}
					}
					document.addEventListener('click', closeDropdown, {
						signal: abort.signal,
					})
				})
				for (const preset of dropdown.querySelectorAll<HTMLElement>(
					'.separator-option'
				)) {
					preset.addEventListener('click', () => {
						item.separator = preset.dataset.val
						commit(draft, !fromSettings)
						render()
					})
				}
			}

			function moveItem(next: number) {
				if (next < 0 || next >= items.length) return
				items[index] = items[next]
				items[next] = item
				editing = { section, index: next }
				commit(draft, !fromSettings)
				render()
			}
			panel
				.querySelector('.move-left')
				?.addEventListener('click', () => moveItem(index - 1))
			panel
				.querySelector('.move-right')
				?.addEventListener('click', () => moveItem(index + 1))
			panel.querySelector('.delete-btn')?.addEventListener('click', () => {
				if (removalAnimation !== undefined) return
				items.splice(index, 1)
				editing = { section: null, index: -1 }
				commit(draft, !fromSettings)
				panel.classList.add('exiting')
				removalAnimation = setTimeout(render, 190)
				panel.inert = true
			})
		}

		overlay.appendChild(modal)
		document.body.appendChild(overlay)
		render()
		requestAnimationFrame(() => {
			overlay.style.opacity = '1'
		})
		overlay.addEventListener('click', (event) => {
			if (event.target === overlay) close()
		})
	}
}
