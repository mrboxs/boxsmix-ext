import { settingsSvg } from '../icons.ts'
import type { ActiveColumn, ColumnContext } from './settings.ts'

const surfaces = [
	{ context: 'playlist', id: 'playlistExtraColsSetting', label: 'Playlists' },
	{ context: 'album', id: 'albumExtraColsSetting', label: 'Albums' },
	{ context: 'artist', id: 'artistExtraColsSetting', label: 'Artists' },
] as const

function summary(columns: ReadonlyArray<ActiveColumn>) {
	if (columns.length === 0) return 'Off'
	if (columns.length <= 2) return columns.map(({ label }) => label).join(' · ')
	return `${columns[0].label} · ${columns[1].label} +${columns.length - 2}`
}

type SettingsControlsDependencies = {
	getActiveExtraColumns: (context: ColumnContext) => Array<ActiveColumn>
	getRemoveDateAdded: () => boolean
	setRemoveDateAdded: (checked: boolean) => void
	setContextEnabled: (context: ColumnContext, enabled: boolean) => void
	showManager: (context: ColumnContext) => void
	saveAndRefreshPlaylist: () => void
	escapeHtml: (text: string) => string
}

export function createExtraColumnSettingsControls(
	deps: SettingsControlsDependencies
) {
	let syncControls: (() => void) | undefined

	function render() {
		const rows = surfaces.map(({ context, id, label }) => {
			const active = deps.getActiveExtraColumns(context)
			const isOn = active.length > 0
			return `
        <div class="setting-row" id="${id}">
            <label class="col description" for="${id}Toggle">${label}</label>
            <div class="col action">
                <button type="button" class="ec-summary-pill ${isOn ? 'on' : ''}" data-ec-manage="${context}" title="Manage ${label} Extra Columns">${deps.escapeHtml(summary(active))}</button>
                <button type="button" class="column-settings-button" data-ec-manage="${context}" title="Configure ${label} Extra Columns">${settingsSvg}</button>
                <label class="switch">
                    <input type="checkbox" id="${id}Toggle" class="ec-surface-toggle" data-ec-ctx="${context}" ${isOn ? 'checked' : ''}>
                    <span class="sliderx"></span>
                </label>
            </div>
        </div>`
		})
		return `${rows.join('')}
    <div class="setting-row" id="removeDateAdded">
        <label class="col description" for="removeDateAddedToggle">Remove Playlist "Date Added" Column</label>
        <div class="col action">
            <label class="switch">
                <input type="checkbox" id="removeDateAddedToggle" ${deps.getRemoveDateAdded() ? 'checked' : ''} ${deps.getActiveExtraColumns('playlist').length === 0 ? 'disabled' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>`
	}

	function bind(root: HTMLElement) {
		const dateAdded = root.querySelector<HTMLInputElement>(
			'#removeDateAdded input'
		)
		const controls = surfaces.map(({ context }) => ({
			context,
			pill: root.querySelector<HTMLButtonElement>(
				`.ec-summary-pill[data-ec-manage="${context}"]`
			),
			toggle: root.querySelector<HTMLInputElement>(
				`.ec-surface-toggle[data-ec-ctx="${context}"]`
			),
		}))

		const sync = () => {
			for (const { context, pill, toggle } of controls) {
				const active = deps.getActiveExtraColumns(context)
				const isOn = active.length > 0
				if (pill) {
					pill.textContent = summary(active)
					pill.classList.toggle('on', isOn)
				}
				if (toggle) toggle.checked = isOn
			}
			if (dateAdded) {
				const disabled = deps.getActiveExtraColumns('playlist').length === 0
				dateAdded.disabled = disabled
				dateAdded.parentElement?.classList.toggle('disabled', disabled)
				if (disabled) deps.setRemoveDateAdded(false)
				dateAdded.checked = deps.getRemoveDateAdded()
			}
		}

		for (const { context, toggle } of controls) {
			for (const button of root.querySelectorAll(
				`[data-ec-manage="${context}"]`
			)) {
				button.addEventListener('click', () => deps.showManager(context))
			}
			toggle?.addEventListener('change', () =>
				deps.setContextEnabled(context, toggle.checked)
			)
		}
		dateAdded?.addEventListener('change', () => {
			if (deps.getActiveExtraColumns('playlist').length === 0) return
			deps.setRemoveDateAdded(dateAdded.checked)
			deps.saveAndRefreshPlaylist()
		})

		sync()
		syncControls = () => {
			if (root.isConnected) sync()
			else syncControls = undefined
		}
	}

	return { render, bind, sync: () => syncControls?.() }
}
