import type { BoxsmixHost } from '../../spotify/host.ts'
import type { ConfirmationOptions, ModalChoice } from '../models.ts'
import type { SimpleInputDialogOptions } from './dialog-options.ts'

type InputControl = HTMLInputElement | HTMLSelectElement
type ConfirmationAction = 'confirm' | 'cancel' | 'neutral'

const simpleInputOverlayId = 'boxsmix-simple-input-overlay'
const confirmationOverlayId = 'boxsmix-confirmation-overlay'
const activeSimpleInputs = new WeakMap<HTMLElement, () => void>()

function requireControl<Control extends HTMLElement>(
	root: ShadowRoot,
	selector: string
) {
	const control = root.querySelector<Control>(selector)
	if (!control) throw new Error(`Missing dialog control ${selector}`)
	return control
}

export function addHoverEffect(
	element: HTMLElement | null,
	defaultColor: string,
	hoverColor: string
) {
	if (!element) return
	element.addEventListener('mouseenter', () => {
		element.style.backgroundColor = hoverColor
	})
	element.addEventListener('mouseleave', () => {
		element.style.backgroundColor = defaultColor
	})
}

export function createLibraryDialogs(
	Spicetify: Pick<BoxsmixHost, 'PopupModal'>,
	escapeHtml: (value: unknown, fallback?: string) => string
) {
	function preventDragCloseModal(signal: AbortSignal) {
		let mouseDownInsideModal = false
		let dragStarted = false

		const modal = document.querySelector<HTMLElement>('.GenericModal')
		const modalOverlay = document.querySelector<HTMLElement>(
			'.GenericModal__overlay'
		)

		if (!modal || !modalOverlay) return

		document.addEventListener(
			'mousedown',
			(e) => {
				mouseDownInsideModal = e.composedPath().includes(modal)
			},
			{ capture: true, signal }
		)

		document.addEventListener(
			'mousemove',
			() => {
				if (mouseDownInsideModal) {
					dragStarted = true
				}
			},
			{ capture: true, signal }
		)

		modalOverlay.addEventListener(
			'mouseup',
			(e) => {
				if (mouseDownInsideModal || dragStarted) {
					e.stopImmediatePropagation()
					e.preventDefault()
					setTimeout(() => {
						dragStarted = false
					}, 10)
				}
			},
			{ capture: true, signal }
		)

		modalOverlay.addEventListener(
			'click',
			(e) => {
				if (e.target !== modalOverlay) return
				if (mouseDownInsideModal || dragStarted) {
					e.stopImmediatePropagation()
					e.preventDefault()
					return
				}
				Spicetify.PopupModal.hide()
			},
			{ capture: true, signal }
		)

		document.addEventListener(
			'mouseup',
			() => {
				setTimeout(() => {
					mouseDownInsideModal = false
					setTimeout(() => {
						dragStarted = false
					}, 10)
				}, 0)
			},
			{ capture: true, signal }
		)

		const closeButton = modal.querySelector<HTMLElement>(
			'button[aria-label="Close"], .main-trackCreditsModal-closeBtn, .GenericModal__closeBtn'
		)
		if (closeButton) {
			closeButton.addEventListener(
				'click',
				() => {
					Spicetify.PopupModal.hide()
				},
				{ signal }
			)
		}
	}

	function showSimpleInputModal(options: SimpleInputDialogOptions) {
		const {
			title,
			descriptionHtml = '',
			subtextHtml = '',
			saveButtonText = 'Save',
			onCancel = null,
		} = options
		const hasToggles =
			options.mode === 'toggles' || options.mode === 'togglesAndNumber'
		const {
			inputLabel = '',
			inputType = 'text',
			inputValue = '',
			inputPlaceholder = '',
			dropdownOptions = null,
		} = hasToggles ? {} : options
		const {
			secondaryDropdownOptions = null,
			secondaryInputLabel = '',
			secondaryInputValue = '',
			secondaryInputPlaceholder = '',
			secondaryInputType = 'text',
			onPrimaryChange = null,
		} = options.mode === 'paired' ? options : {}
		const toggleOptions = hasToggles ? options.toggleOptions : null
		const numberOption =
			options.mode === 'togglesAndNumber' ? options.numberOption : null
		const overlay = document.createElement('div')
		overlay.id = simpleInputOverlayId
		overlay.className = 'boxsmix-font-scope'
		overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7); z-index: 99999;
        display: flex; justify-content: center; align-items: center;
        backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);
    `

		const modalContainer = document.createElement('div')
		modalContainer.className =
			'boxsmix-simple-input-modal boxsmix-modal-container boxsmix-font-scope'
		modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        width: min(420px, 92vw) !important;
        max-width: 420px !important;
        min-width: min(320px, 92vw) !important;
        min-height: 0 !important;
        max-height: 90vh !important;
        flex-shrink: 0 !important;
        border-radius: 30px;
        overflow: hidden;\x20
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 2px solid #282828;
        display: flex;
        flex-direction: column;
        box-shadow: 0 10px 40px rgba(0,0,0,0.5);
    `

		const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

		const baseCss = `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
        *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        .sp-simple-header { padding: 27px 32px 0px !important; flex-shrink: 0; }
        .sp-simple-title { margin: 0; }
        .sp-simple-content { padding: 20px 32px 25px 32px !important; flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
        .sp-simple-switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
        .sp-simple-switch input { opacity: 0; width: 0; height: 0; }
        .sp-simple-slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: .2s; }
        .sp-simple-slider:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: .2s; }
        .sp-simple-switch input:checked + .sp-simple-slider { background-color: #1DB954; }
        .sp-simple-switch input:checked + .sp-simple-slider:before { transform: translateX(16px); }
        .sp-simple-toggle-row { display: flex; justify-content: space-between; align-items: center; padding: 6px 0; }
      </style>
    `

		let inputHtml = ''
		if (toggleOptions) {
			inputHtml = toggleOptions
				.map(
					(opt) => `
            <div class="sp-simple-toggle-row" style="padding: 8px 0; align-items: center;">
                <div style="display: flex; flex-direction: column; flex: 1; padding-right: 15px;">
                    <label style="color: #e5e5e5; font-size: 16px;">${opt.label}</label>
                    ${opt.subtext ? `<span style="color: #b3b3b3; font-size: 13px; margin-top: 4px; line-height: 1.4;">${opt.subtext}</span>` : ''}
                </div>
                <label class="sp-simple-switch" style="flex-shrink: 0;">
                    <input type="checkbox" id="sp-toggle-${escapeHtml(opt.id, '')}" ${opt.checked ? 'checked' : ''}>
                    <span class="sp-simple-slider"></span>
                </label>
            </div>
        `
				)
				.join('')
			if (numberOption) {
				inputHtml += `
                <div id="sp-simple-number-row" style="display: flex; justify-content: space-between; align-items: center; gap: 15px; border-top: 1px solid rgba(255,255,255,0.08); margin-top: 8px; padding-top: 14px; transition: opacity 0.2s;">
                    <div style="display: flex; flex-direction: column; flex: 1;">
                        <label for="sp-number-${escapeHtml(numberOption.id, '')}" style="color: #e5e5e5; font-size: 16px;">${numberOption.label}</label>
                        ${numberOption.subtext ? `<span style="color: #b3b3b3; font-size: 13px; margin-top: 4px; line-height: 1.4;">${numberOption.subtext}</span>` : ''}
                    </div>
                    <input type="number" id="sp-number-${escapeHtml(numberOption.id, '')}" min="${numberOption.min ?? 0}" step="${numberOption.step ?? 50}" value="${numberOption.value ?? 0}" placeholder="${numberOption.placeholder ?? '0'}" style="width: 84px; padding: 7px 10px; border-radius: 8px; border: 1px solid #3a3a3a; background: #282828; color: #fff; font-size: 14px; font-weight: 600; text-align: center; outline: none; flex-shrink: 0;">
                </div>
            `
			}
		} else if (dropdownOptions) {
			inputHtml = `
            ${inputLabel ? `<label style="color: #c1c1c1; font-size: 14px;">${inputLabel}</label>` : ''}
            <select id="sp-simple-input" style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid #282828; background: #282828; color: white; font-family: inherit; cursor: pointer; outline: none;">
                ${dropdownOptions.map((opt) => `<option value="${opt.value}" ${opt.value === inputValue ? 'selected' : ''}>${opt.label}</option>`).join('')}
            </select>
        `
			if (secondaryDropdownOptions) {
				inputHtml += `
                <div id="sp-simple-secondary-wrapper" style="margin-top: 15px; display: flex; flex-direction: column; gap: 5px;">
                    ${secondaryInputLabel ? `<label style="color: #c1c1c1; font-size: 14px;">${secondaryInputLabel}</label>` : ''}
                    <select id="sp-simple-secondary-input" style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid #282828; background: #282828; color: white; font-family: inherit; cursor: pointer; outline: none;">
                        ${secondaryDropdownOptions.map((opt) => `<option value="${opt.value}" ${opt.value === secondaryInputValue ? 'selected' : ''}>${opt.label}</option>`).join('')}
                    </select>
                </div>
            `
			}
		} else {
			inputHtml = `
            ${inputLabel ? `<label style="color: #c1c1c1; font-size: 14px;">${escapeHtml(inputLabel, '')}</label>` : ''}
            <input type="${inputType}" id="sp-simple-input" value="${escapeHtml(inputValue, '')}" placeholder="${escapeHtml(inputPlaceholder, '')}"
                   style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid #282828; background: #282828; color: white; font-family: inherit; outline: none;">
        `
			if (options.mode === 'paired') {
				inputHtml += `
                <div id="sp-simple-secondary-wrapper" style="margin-top: 10px; display: flex; flex-direction: column; gap: 5px;">
                    <label style="color: #c1c1c1; font-size: 14px;">${escapeHtml(secondaryInputLabel, '')}</label>
                    <input type="${secondaryInputType}" id="sp-simple-secondary-input" value="${escapeHtml(secondaryInputValue, '')}" placeholder="${escapeHtml(secondaryInputPlaceholder, '')}"
                           style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid #282828; background: #282828; color: white; font-family: inherit; outline: none;">
                </div>
            `
			}
		}

		shadowRoot.innerHTML = `
      ${baseCss}
      <div class="sp-simple-header">
          <h1 class="sp-simple-title"><span style='font-size: 25px; color: white;'>${title}</span></h1>
      </div>
      <div class="sp-simple-content">
          <div style="display: flex; flex-direction: column; gap: 15px;">
            ${descriptionHtml ? `<div style="color: #b3b3b3; font-size: 14px; margin: 0; line-height: 1.4;">${descriptionHtml}</div>` : ''}
            <div style="display: flex; flex-direction: column; gap: 5px;">
              ${inputHtml}
              ${subtextHtml ? `<div style="margin-top: 2px;">${subtextHtml}</div>` : ''}
            </div>
            <div style="display: flex; flex-wrap: wrap; gap: 10px; justify-content: flex-end; margin-top: 5px;">
              <button id="sp-simple-cancel" class="main-buttons-button"\x20
                      style="padding: 8px 16px; border-radius: 20px; border: none; cursor: pointer; background-color: #333333; color: white; font-weight: 550; font-size: 13px; text-transform: uppercase; transition: all 0.2s ease;">
                Cancel
              </button>
              <button id="sp-simple-save" class="main-buttons-button main-button-primary"\x20
                      style="padding: 8px 18px; border-radius: 20px; border: none; cursor: pointer; background-color: #1ED760; color: black; font-weight: 550; font-size: 13px; text-transform: uppercase; transition: all 0.2s ease;">
                ${saveButtonText}
              </button>
            </div>
          </div>
      </div>
    `

		const events = new AbortController()
		const { signal } = events
		const closeModal = () => {
			if (signal.aborted) return
			events.abort()
			overlay.remove()
		}
		const cancelModal = () => {
			closeModal()
			onCancel?.()
		}

		const inputField =
			shadowRoot.querySelector<InputControl>('#sp-simple-input')
		const secondaryInputField = shadowRoot.querySelector<InputControl>(
			'#sp-simple-secondary-input'
		)
		const saveButton = requireControl<HTMLButtonElement>(
			shadowRoot,
			'#sp-simple-save'
		)
		const cancelButton = requireControl<HTMLButtonElement>(
			shadowRoot,
			'#sp-simple-cancel'
		)

		addHoverEffect(saveButton, '#1ED760', '#3BE377')
		addHoverEffect(cancelButton, '#333333', '#444444')

		const getToggle = (id: string) =>
			shadowRoot.querySelector<HTMLInputElement>(
				`#${CSS.escape(`sp-toggle-${id}`)}`
			)
		const numberField = numberOption
			? requireControl<HTMLInputElement>(
					shadowRoot,
					`#${CSS.escape(`sp-number-${numberOption.id}`)}`
				)
			: null
		const numberToggleIds = numberOption?.disableWhenAllFalse
		if (numberField && numberToggleIds?.length) {
			const numberRow = requireControl<HTMLElement>(
				shadowRoot,
				'#sp-simple-number-row'
			)
			const syncNumberRowState = () => {
				const anyActive = numberToggleIds.some((id) => getToggle(id)?.checked)
				numberField.disabled = !anyActive
				numberRow.style.opacity = anyActive ? '1' : '0.45'
			}
			for (const id of numberToggleIds) {
				getToggle(id)?.addEventListener('change', syncNumberRowState, {
					signal,
				})
			}
			syncNumberRowState()
		}

		for (const field of [inputField, secondaryInputField, numberField]) {
			if (!(field instanceof HTMLInputElement)) continue
			field.addEventListener(
				'keydown',
				(event) => {
					if (event.key !== 'Enter') return
					event.preventDefault()
					saveButton.click()
				},
				{ signal }
			)
		}

		const saveValues = () => {
			if (options.mode === 'toggles' || options.mode === 'togglesAndNumber') {
				const toggles = Object.fromEntries(
					options.toggleOptions.map(
						({ id }) => [id, getToggle(id)?.checked ?? false] as const
					)
				)
				if (options.mode === 'togglesAndNumber') {
					const parsed = Number.parseInt(numberField?.value ?? '', 10)
					return options.onSave(
						{
							...toggles,
							[options.numberOption.id]:
								Number.isFinite(parsed) && parsed > 0 ? parsed : 0,
						},
						saveButton,
						closeModal
					)
				}
				return options.onSave(toggles, saveButton, closeModal)
			}

			const primary = requireControl<InputControl>(
				shadowRoot,
				'#sp-simple-input'
			).value.trim()
			if (options.mode === 'paired') {
				const secondary = requireControl<InputControl>(
					shadowRoot,
					'#sp-simple-secondary-input'
				).value.trim()
				return options.onSave({ primary, secondary }, saveButton, closeModal)
			}
			return options.onSave(primary, saveButton, closeModal)
		}

		let saving = false
		const submit = async () => {
			if (saving) return
			saving = true
			try {
				await saveValues()
			} catch (error) {
				console.error('Failed to save dialog input:', error)
			} finally {
				saving = false
			}
		}
		saveButton.addEventListener(
			'click',
			() => {
				void submit()
			},
			{ signal }
		)
		cancelButton.addEventListener('click', cancelModal, { signal })

		document.addEventListener(
			'keydown',
			(event) => {
				if (
					event.key !== 'Escape' ||
					document.getElementById(confirmationOverlayId)
				) {
					return
				}
				event.preventDefault()
				event.stopImmediatePropagation()
				cancelModal()
			},
			{ capture: true, signal }
		)

		let overlayMouseDownOnSelf = false
		overlay.addEventListener(
			'mousedown',
			(event) => {
				overlayMouseDownOnSelf = event.target === overlay
			},
			{ signal }
		)
		overlay.addEventListener(
			'click',
			(event) => {
				if (event.target !== overlay || !overlayMouseDownOnSelf) return
				const isPrimaryChanged =
					inputField && inputField.value !== String(inputValue)
				const isSecondaryChanged =
					secondaryInputField &&
					secondaryInputField.value !== String(secondaryInputValue)
				if (
					!hasToggles &&
					!dropdownOptions &&
					(isPrimaryChanged || isSecondaryChanged)
				) {
					return
				}
				cancelModal()
			},
			{ signal }
		)

		const existing = document.getElementById(simpleInputOverlayId)
		if (existing) {
			activeSimpleInputs.get(existing)?.()
			existing.remove()
		}
		activeSimpleInputs.set(overlay, closeModal)
		overlay.appendChild(modalContainer)
		document.body.appendChild(overlay)

		if (inputType !== 'hidden') inputField?.focus()
		if (inputField && onPrimaryChange) {
			const secondarySelect =
				secondaryInputField instanceof HTMLSelectElement
					? secondaryInputField
					: null
			const primaryChanged = () =>
				onPrimaryChange(inputField.value, secondarySelect)
			inputField.addEventListener('change', primaryChanged, { signal })
			primaryChanged()
		}
	}

	function showConfirmationModal(
		options: ConfirmationOptions & { checkboxLabel: string }
	): Promise<ModalChoice>
	function showConfirmationModal(
		options: ConfirmationOptions & { checkboxLabel?: undefined }
	): Promise<string>
	function showConfirmationModal(
		options: ConfirmationOptions
	): Promise<ModalChoice | string>
	function showConfirmationModal({
		title,
		description,
		confirmText,
		cancelText,
		neutralText,
		checkboxLabel,
		checkboxChecked = false,
	}: ConfirmationOptions) {
		return new Promise<ModalChoice | string>((resolve) => {
			const overlay = document.createElement('div')
			overlay.id = confirmationOverlayId
			overlay.style.cssText = `
          position: fixed; top: 0; left: 0; width: 100%; height: 100%;
          background-color: rgba(0, 0, 0, 0.7);
          z-index: 10000010;
          display: flex; justify-content: center; align-items: center;
      `

			const modalContainer = document.createElement('div')
			modalContainer.className =
				'boxsmix-confirmation-modal boxsmix-modal-container boxsmix-font-scope'
			modalContainer.style.cssText = `
          box-sizing: border-box !important;
          position: relative !important;
          z-index: 2003;
          width: min(420px, 92vw) !important;
          max-width: 420px !important;
          min-width: min(320px, 92vw) !important;
          min-height: 0 !important;
          max-height: 90vh !important;
          flex-shrink: 0 !important;
          background-color: #181818 !important;
          color: var(--spice-text, #ffffff);
          border: 1px solid #282828;
          display: flex;
          flex-direction: column;
          border-radius: 30px;
          overflow: hidden;
          box-shadow: 0 10px 40px rgba(0,0,0,0.5);
      `

			const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

			const neutralButtonHtml = neutralText
				? `<button id="neutralAction" class="sp-confirm-btn sp-confirm-btn-secondary">${neutralText}</button>`
				: ''

			const checkboxHtml = checkboxLabel
				? `<label style="color: #b3b3b3; font-size: 13px; display: flex; align-items: center; gap: 10px; cursor: pointer; user-select: none; margin-top: 20px; margin-bottom: 5px;">
             <input type="checkbox" id="confirmCheckbox" ${checkboxChecked ? 'checked' : ''} style="accent-color: #1db954; width: 16px; height: 16px; margin: 0;">
             ${checkboxLabel}
           </label>`
				: ''

			shadowRoot.innerHTML = `
        <style>
          :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
          *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
          .sp-confirm-header { padding: 27px 32px 12px !important; flex-shrink: 0; }
          .sp-confirm-title { margin: 0; }
          .sp-confirm-footer { padding: 15px 24px !important; border-top: 1px solid #282828; flex-shrink: 0; }
          .sp-confirm-btn { width: auto; padding: 8px 18px; border-radius: 20px; border: none; cursor: pointer; font-weight: 550; font-size: 13px; text-transform: uppercase; transition: background-color 0.2s ease, transform 0.1s ease; }
          .sp-confirm-btn:active { transform: scale(0.95); }
          .sp-confirm-btn-primary { background-color: #1ED760; color: black; }
          .sp-confirm-btn-primary:hover { background-color: #3BE377; }
          .sp-confirm-btn-secondary { background-color: #333333; color: white; padding: 8px 16px; }
          .sp-confirm-btn-secondary:hover { background-color: #444444; }
        </style>
        <div class="sp-confirm-header">
            <h1 class="sp-confirm-title"><span style='font-size: 25px; color: white;'>${title}</span></h1>
        </div>
        <div style="padding: 16px 32px 9px 32px; flex: 1; min-height: 0; overflow-y: auto;">
            <p style="color: #c1c1c1; font-size: 16px; margin-bottom: 25px; line-height: 1.5; margin-top: 0;">${description}</p>
            ${checkboxHtml}
        </div>
        <div class="sp-confirm-footer">
            <div style="display: flex; justify-content: flex-end; gap: 10px; flex-wrap: wrap;">
                <button id="cancelConfirm" class="sp-confirm-btn sp-confirm-btn-secondary">${cancelText}</button>
                ${neutralButtonHtml}
                <button id="confirmAction" class="sp-confirm-btn sp-confirm-btn-primary">${confirmText}</button>
            </div>
        </div>
      `

			const confirmButton = requireControl<HTMLButtonElement>(
				shadowRoot,
				'#confirmAction'
			)
			const cancelButton = requireControl<HTMLButtonElement>(
				shadowRoot,
				'#cancelConfirm'
			)
			const neutralButton =
				shadowRoot.querySelector<HTMLButtonElement>('#neutralAction')
			const checkbox =
				shadowRoot.querySelector<HTMLInputElement>('#confirmCheckbox')
			const events = new AbortController()
			const { signal } = events

			const closeModal = (action: ConfirmationAction) => {
				if (signal.aborted) return
				const result =
					typeof checkboxLabel === 'string'
						? { action, checked: checkbox?.checked ?? checkboxChecked }
						: action
				events.abort()
				overlay.style.pointerEvents = 'none'
				overlay.classList.add('sp-closing')
				window.setTimeout(() => {
					overlay.remove()
					resolve(result)
				}, 140)
			}

			document.addEventListener(
				'keydown',
				(event) => {
					if (event.key !== 'Escape') return
					const confirmations = document.querySelectorAll(
						`#${confirmationOverlayId}:not(.sp-closing)`
					)
					if (confirmations[confirmations.length - 1] !== overlay) return
					event.preventDefault()
					event.stopImmediatePropagation()
					closeModal('cancel')
				},
				{ capture: true, signal }
			)

			confirmButton.addEventListener('click', () => closeModal('confirm'), {
				signal,
			})
			cancelButton.addEventListener('click', () => closeModal('cancel'), {
				signal,
			})
			neutralButton?.addEventListener('click', () => closeModal('neutral'), {
				signal,
			})
			overlay.addEventListener(
				'click',
				(event) => {
					if (event.target !== overlay) return
					event.preventDefault()
					event.stopPropagation()
				},
				{ signal }
			)

			overlay.appendChild(modalContainer)
			document.body.appendChild(overlay)
		})
	}

	return { preventDragCloseModal, showSimpleInputModal, showConfirmationModal }
}
