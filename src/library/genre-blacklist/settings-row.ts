import { infoIconSvg } from '../icons.ts'
import { requireControl } from './modal-support.ts'

export function genreBlacklistSettingsRow(enabled: boolean) {
	return `
    <div style="color: white; font-weight: bold; font-size: 18px; margin-top: 10px;">
        Genre Blocking
    </div>
    <div style="border-bottom: 1px solid #555; margin-top: -3px;"></div>

    <div class="setting-row" id="genreBlacklistEnabledSetting">
        <label class="col description">
            Genre Auto-Skip
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Automatically skips tracks that match your blacklisted genres.</span>
            </span>
        </label>
        <div class="col action">
            <button id="manageGenreBlacklistBtn" class="main-buttons-button main-button-secondary" style="padding: 3px 12px; border-radius: 16px; border: 1px solid #666; cursor: pointer; color: white; font-weight: 500; font-size: 12px; background-color: transparent; transition: background-color 0.2s;">Manage</button>
            <label class="switch">
                <input type="checkbox" id="genreBlacklistEnabledToggle" ${enabled ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>`
}

export function bindGenreBlacklistSettings(
	root: ParentNode,
	setEnabled: (enabled: boolean) => void,
	openManager: () => void
) {
	const toggle = requireControl<HTMLInputElement>(
		root,
		'#genreBlacklistEnabledToggle'
	)
	const manage = requireControl<HTMLButtonElement>(
		root,
		'#manageGenreBlacklistBtn'
	)
	toggle.addEventListener('change', () => setEnabled(toggle.checked))
	manage.addEventListener('click', openManager)
	manage.addEventListener('mouseenter', () => {
		manage.style.backgroundColor = 'rgba(255, 255, 255, 0.1)'
	})
	manage.addEventListener('mouseleave', () => {
		manage.style.backgroundColor = 'transparent'
	})
}
