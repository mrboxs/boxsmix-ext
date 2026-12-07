import { settingsSvg } from '../icons.ts'
import { createDefaultColumnLayout } from './columns.ts'
import type { ColumnFormats, FilterColumn } from './columns.ts'

const getDateFormatDropdownHtml = (val: string) => `
        <button data-format="YYYY-MM-DD" class="${val === 'YYYY-MM-DD' ? 'selected' : ''}">YYYY-MM-DD</button>
        <button data-format="MM-DD-YYYY" class="${val === 'MM-DD-YYYY' ? 'selected' : ''}">MM-DD-YYYY</button>
        <button data-format="DD-MM-YYYY" class="${val === 'DD-MM-YYYY' ? 'selected' : ''}">DD-MM-YYYY</button>
        <button data-format="MMM D, YYYY" class="${val === 'MMM D, YYYY' ? 'selected' : ''}">Month D, YYYY</button>
        <button data-format="D MMM, YYYY" class="${val === 'D MMM, YYYY' ? 'selected' : ''}">D Month, YYYY</button>
        <button data-format="YYYY, MMM D" class="${val === 'YYYY, MMM D' ? 'selected' : ''}">YYYY, Month D</button>
        <button data-format="YYYY-MM" class="${val === 'YYYY-MM' ? 'selected' : ''}">YYYY-MM</button>
        <button data-format="MM-YYYY" class="${val === 'MM-YYYY' ? 'selected' : ''}">MM-YYYY</button>
        <button data-format="YYYY" class="${val === 'YYYY' ? 'selected' : ''}">YYYY</button>
  `

const getKeyDropdownHtml = (val: string) => `
        <button data-mode="standard" class="${val === 'standard' ? 'selected' : ''}">Standard (Cm)</button>
        <button data-mode="camelot" class="${val === 'camelot' ? 'selected' : ''}">Camelot (5A)</button>
        <button data-mode="openkey" class="${val === 'openkey' ? 'selected' : ''}">Open Key (4d)</button>
        <button data-mode="full_name" class="${val === 'full_name' ? 'selected' : ''}">Full Name (C Minor)</button>
        <button data-mode="standard_camelot" class="${val === 'standard_camelot' ? 'selected' : ''}">Standard + Camelot</button>
  `

type ColumnManagementOptions = {
	formats: ColumnFormats
	saveSettings: () => void
	signal: AbortSignal
	onSave: (layout: Array<FilterColumn>) => void
	onFormatChange: () => void
}

type ColumnOverlay = HTMLElement & { _cleanup?: () => void }

const overlayId = 'boxsmix-column-management-overlay'

export function showColumnManagementModal(
	currentLayout: Array<FilterColumn>,
	{
		formats,
		saveSettings,
		signal,
		onSave,
		onFormatChange,
	}: ColumnManagementOptions
) {
	const existingOverlay: ColumnOverlay | null =
		document.getElementById(overlayId)
	if (existingOverlay) {
		existingOverlay._cleanup?.()
		existingOverlay.remove()
	}

	const overlay: ColumnOverlay = document.createElement('div')
	overlay.id = overlayId
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `
          position: fixed; top: 0; left: 0; width: 100%; height: 100%;
          background-color: rgba(0, 0, 0, 0.7); z-index: 3000;
          display: flex; justify-content: center; align-items: center;
          opacity: 0;
          transition: opacity 0.2s ease;
      `

	const modal = document.createElement('div')
	modal.className =
		'boxsmix-column-management-modal boxsmix-modal-container boxsmix-font-scope'
	modal.style.cssText = `
          box-sizing: border-box !important;
          width: min(450px, 92vw) !important;
          max-width: 450px !important;
          min-width: min(320px, 92vw) !important;
          min-height: 0 !important;
          max-height: 80vh !important;
          flex-shrink: 0 !important;
          background-color: #181818 !important;
          color: var(--spice-text, #ffffff);
          border: 1px solid #282828;
          border-radius: 20px;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          box-shadow: 0 10px 40px rgba(0,0,0,0.5);
      `

	const shadowRoot = modal.attachShadow({ mode: 'open' })
	let layoutState = currentLayout.map((column) => ({ ...column }))
	const dropdowns = new Map<HTMLElement, HTMLElement>()

	const cfColumnOptions: Partial<
		Record<
			string,
			{
				getHtml: () => string
				datasetKey: string
				updateFormat: (value: string) => void
			}
		>
	> = {
		releaseDate: {
			getHtml: () => getDateFormatDropdownHtml(formats.releaseDate),
			datasetKey: 'format',
			updateFormat: (value) => {
				formats.releaseDate = value
			},
		},
		'features.key': {
			getHtml: () => getKeyDropdownHtml(formats.key),
			datasetKey: 'mode',
			updateFormat: (value) => {
				formats.key = value
			},
		},
	}

	const closeAllDropdowns = () => {
		dropdowns.forEach((dropdown) => {
			dropdown.style.display = 'none'
			dropdown.remove()
		})
	}

	const renderList = () => {
		const lockedTop = layoutState.filter((c) => c.locked && c.id !== 'actions')
		const sortable = layoutState.filter((c) => !c.locked)
		const lockedBottom = layoutState.filter(
			(c) => c.locked && c.id === 'actions'
		)

		const createHtml = (cols: Array<FilterColumn>, isLocked: boolean) =>
			cols
				.map((c) => {
					const hasSettings = !!cfColumnOptions[c.id]
					return `
              <div class="col-manage-item ${isLocked ? 'locked' : ''}" data-id="${c.id}" ${!isLocked ? 'draggable="true"' : ''}>
                  <div style="display: flex; align-items: center; gap: 12px;">
                      <span class="drag-handle" style="color: ${isLocked ? '#333' : '#888'}; cursor: ${isLocked ? 'default' : 'grab'}; display: flex; align-items: center;">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm0 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm0 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm12-12a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm0 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm0 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0z"/></svg>
                      </span>
                      <span style="color: ${isLocked ? '#888' : 'white'}; font-size: 14px; font-weight: 500;">${c.label}</span>
                  </div>
                  <div style="display: flex; align-items: center; gap: 8px;">
                      ${hasSettings ? `<button class="cf-col-settings-btn" data-id="${c.id}" title="Format Settings">${settingsSvg}</button>` : ''}
                      <label class="switch" style="${isLocked ? 'opacity: 0.5; pointer-events: none;' : ''}">
                          <input type="checkbox" class="col-toggle" data-id="${c.id}" ${c.visible ? 'checked' : ''}>
                          <span class="sliderx"></span>
                      </label>
                  </div>
              </div>
          `
				})
				.join('')

		return `
              <div class="col-section locked-section" style="padding-bottom: 8px; border-bottom: 1px solid #333; margin-bottom: 8px;">${createHtml(lockedTop, true)}</div>
              <div class="col-section sortable-section" id="sortable-columns" style="display: flex; flex-direction: column; gap: 4px;">${createHtml(sortable, false)}</div>
              <div class="col-section locked-section" style="padding-top: 8px; border-top: 1px solid #333; margin-top: 8px;">${createHtml(lockedBottom, true)}</div>
          `
	}

	shadowRoot.innerHTML = `
          <style>
              :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
              *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
              .col-manage-body { padding: 16px 24px; flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
              .col-manage-body::-webkit-scrollbar { width: 8px; }
              .col-manage-body::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
              .col-manage-item { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; background: #242424; border-radius: 6px; transition: background 0.2s; border: 1px solid transparent; }
              .col-manage-item:not(.locked):hover { background: #2a2a2a; border-color: #3e3e3e; }
              .col-manage-item.locked { background: transparent; }
              .col-manage-item.dragging { opacity: 0.5; border: 1px dashed #1ed760; background: #181818; }
              .sortable-section { min-height: 50px; }
              .manage-btn { padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; cursor: pointer; border: none; transition: background 0.2s; }
              .manage-btn-primary { background-color: #1ED760; color: black; }
              .manage-btn-primary:hover { background-color: #3BE377; }
              .manage-btn-secondary { background-color: transparent; border: 1px solid #666; color: white; }
              .manage-btn-secondary:hover { background-color: #333; }
              .switch { position: relative; display: inline-block; width: 36px; height: 20px; }
              .switch input { opacity: 0; width: 0; height: 0; }
              .sliderx { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
              .sliderx:before { position: absolute; content: ""; height: 14px; width: 14px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
              input:checked + .sliderx { background-color: #1DB954; }
              input:checked + .sliderx:before { transform: translateX(16px); }
              .cf-col-settings-btn { background: transparent; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 5px; transition: opacity 0.2s, background 0.2s; fill: #b3b3b3; opacity: 0.7; border-radius: 50%; flex-shrink: 0; }
              .cf-col-settings-btn:hover { fill: #fff; opacity: 1; background: rgba(255,255,255,0.1); }
              .sp-col-selector-dropdown { display: none; position: fixed; background-color: #282828; min-width: 140px; box-shadow: 0px 8px 16px 0px rgba(0,0,0,0.4); z-index: 10001; border-radius: 4px; padding: 4px 0; border: 1px solid #3e3e3e; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #555 #282828; }
              .sp-col-selector-dropdown::-webkit-scrollbar { width: 8px; }
              .sp-col-selector-dropdown::-webkit-scrollbar-track { background: rgba(0, 0, 0, 0.1); border-radius: 4px; }
              .sp-col-selector-dropdown::-webkit-scrollbar-thumb { background-color: #555; border-radius: 4px; border: 2px solid #282828; }
              .sp-col-selector-dropdown button { color: #b3b3b3; padding: 6px 12px; text-decoration: none; display: block; width: 100%; text-align: left; background: none; border: none; cursor: pointer; font-size: 13px; margin: 0; border-radius: 0; height: auto !important; min-height: unset !important; }
              .sp-col-selector-dropdown button:hover { background-color: rgba(255, 255, 255, 0.1); color: #ffffff; }
              .sp-col-selector-dropdown button.selected { color: #1ed760; background-color: rgba(30, 215, 96, 0.1); }
              #col-reset { background: transparent; border: none; color: #b3b3b3; font-size: 13px; font-weight: 500; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; transition: color 0.2s; padding: 0; }
              #col-reset:hover { color: #fff; }
          </style>
          <div style="padding: 24px 24px 16px; border-bottom: 1px solid #282828; flex-shrink: 0; display: flex; justify-content: space-between; align-items: center;">
              <div>
                  <h2 style="margin:0 0 4px 0; color:white; font-size:22px; font-weight:700;">Manage Columns</h2>
                  <p style="margin:0; color:#b3b3b3; font-size:13px;">Drag to reorder. Toggle to hide.</p>
              </div>
          </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div class="col-manage-body" id="col-list-container">
              ${renderList()}
          </div>

          <div style="padding: 16px 24px 24px; border-top: 1px solid #282828; background-color: #181818; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; flex-shrink: 0; align-items: center;">
              <button id="col-reset">Reset to Default</button>
              <div style="display: flex; gap: 10px; flex-wrap: wrap;">
                  <button id="col-cancel" class="manage-btn manage-btn-secondary">Cancel</button>
                  <button id="col-save" class="manage-btn manage-btn-primary">Save</button>
              </div>
          </div>
      `

	document.body.appendChild(overlay)
	overlay.appendChild(modal)

	requestAnimationFrame(() => {
		overlay.style.opacity = '1'
	})

	const attachDragAndDrop = () => {
		const sortableContainer =
			shadowRoot.querySelector<HTMLElement>('#sortable-columns')
		if (!sortableContainer) return
		let draggedItem: HTMLElement | null = null

		sortableContainer
			.querySelectorAll<HTMLElement>('.col-manage-item')
			.forEach((item) => {
				item.addEventListener('dragstart', (event) => {
					draggedItem = item
					setTimeout(() => item.classList.add('dragging'), 0)
					if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
				})

				item.addEventListener('dragend', function () {
					this.classList.remove('dragging')
					draggedItem = null
				})
			})

		sortableContainer.addEventListener('dragover', function (e) {
			e.preventDefault()
			const afterElement = getDragAfterElement(sortableContainer, e.clientY)
			if (draggedItem) {
				if (afterElement == null) {
					sortableContainer.appendChild(draggedItem)
				} else {
					sortableContainer.insertBefore(draggedItem, afterElement)
				}
			}
		})

		function getDragAfterElement(container: HTMLElement, y: number) {
			const draggableElements = [
				...container.querySelectorAll<HTMLElement>(
					'.col-manage-item:not(.dragging)'
				),
			]
			return draggableElements.reduce<{
				offset: number
				element?: HTMLElement
			}>(
				(closest, child) => {
					const box = child.getBoundingClientRect()
					const offset = y - box.top - box.height / 2
					if (offset < 0 && offset > closest.offset) {
						return { offset: offset, element: child }
					}
					return closest
				},
				{ offset: Number.NEGATIVE_INFINITY }
			).element
		}
	}

	const attachToggles = () => {
		shadowRoot
			.querySelectorAll<HTMLInputElement>('.col-toggle')
			.forEach((toggle) => {
				toggle.addEventListener('change', () => {
					const col = layoutState.find((c) => c.id === toggle.dataset.id)
					if (col) col.visible = toggle.checked
				})
			})
	}

	const attachFormatSettings = () => {
		shadowRoot
			.querySelectorAll<HTMLButtonElement>('.cf-col-settings-btn')
			.forEach((btn) => {
				btn.addEventListener('click', (e) => {
					e.stopPropagation()
					const opt = cfColumnOptions[btn.dataset.id ?? '']
					if (!opt) return

					const existingDropdown = dropdowns.get(btn)
					const isVisible = existingDropdown?.style.display === 'block'
					closeAllDropdowns()

					if (!isVisible) {
						const dropdown = existingDropdown ?? document.createElement('div')
						if (!existingDropdown) {
							dropdown.className = 'sp-col-selector-dropdown boxsmix-font-scope'
							dropdowns.set(btn, dropdown)
						}

						const bindDropdownEvents = () => {
							dropdown.querySelectorAll('button').forEach((optBtn) => {
								optBtn.onclick = (ev) => {
									ev.stopPropagation()
									const value = optBtn.dataset[opt.datasetKey]
									if (value === undefined) return
									opt.updateFormat(value)
									dropdown.innerHTML = opt.getHtml()
									bindDropdownEvents()
									saveSettings()
									onFormatChange()
									closeAllDropdowns()
								}
							})
						}

						dropdown.innerHTML = opt.getHtml()
						bindDropdownEvents()

						shadowRoot.appendChild(dropdown)
						dropdown.style.display = 'block'

						const btnRect = btn.getBoundingClientRect()
						const dRect = dropdown.getBoundingClientRect()
						const vW = window.innerWidth
						const vH = window.innerHeight

						let dLeft = btnRect.right + 5
						if (dLeft + dRect.width > vW - 10) {
							dLeft = btnRect.left - dRect.width - 5
						}
						dLeft = Math.max(10, dLeft)

						let dTop = btnRect.top
						if (dTop + dRect.height > vH - 10) {
							dTop = Math.max(10, vH - dRect.height - 10)
						}

						dropdown.style.left = `${dLeft}px`
						dropdown.style.top = `${dTop}px`
					}
				})
			})
	}

	const initInteractions = () => {
		attachDragAndDrop()
		attachToggles()
		attachFormatSettings()
	}

	initInteractions()

	const colListContainer = shadowRoot.querySelector<HTMLElement>(
		'#col-list-container'
	)
	colListContainer?.addEventListener('scroll', closeAllDropdowns, {
		passive: true,
	})

	shadowRoot
		.querySelector<HTMLButtonElement>('#col-reset')
		?.addEventListener('click', () => {
			if (!colListContainer) return
			closeAllDropdowns()
			dropdowns.clear()
			layoutState = createDefaultColumnLayout()
			colListContainer.innerHTML = renderList()
			initInteractions()
		})

	let isClosing = false
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			e.preventDefault()
			e.stopPropagation()
			if ([...dropdowns.values()].some((d) => d.style.display === 'block')) {
				closeAllDropdowns()
				return
			}
			close()
		}
	}
	document.addEventListener('keydown', onKeyDown, true)
	overlay._cleanup = () => {
		closeAllDropdowns()
		dropdowns.clear()
		document.removeEventListener('keydown', onKeyDown, true)
		signal.removeEventListener('abort', close)
	}

	const close = () => {
		if (isClosing) return
		isClosing = true
		overlay._cleanup?.()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}
	signal.addEventListener('abort', close, { once: true })

	shadowRoot
		.querySelector<HTMLButtonElement>('#col-cancel')
		?.addEventListener('click', close)

	overlay.addEventListener('click', (e) => {
		const path = e.composedPath()
		const clickedInside = [...dropdowns.values()].some((dropdown) =>
			path.includes(dropdown)
		)
		if (
			!clickedInside &&
			!path.some(
				(el) =>
					el instanceof Element && el.classList.contains('cf-col-settings-btn')
			)
		) {
			closeAllDropdowns()
		}
		if (e.target === overlay) {
			close()
		}
	})

	shadowRoot
		.querySelector<HTMLButtonElement>('#col-save')
		?.addEventListener('click', () => {
			const newOrder = [
				...shadowRoot.querySelectorAll<HTMLElement>('.col-manage-item'),
			]
			const newLayout = newOrder.flatMap((row) => {
				const column = layoutState.find((c) => c.id === row.dataset.id)
				return column ? [column] : []
			})
			onSave(newLayout)
			close()
		})
}
