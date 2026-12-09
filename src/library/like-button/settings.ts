import { isRecord } from '../../spotify/storage.ts'
import { infoIconSvg, settingsSvg } from '../icons.ts'

const enabledKey = 'boxsmix-show-like-button'
const locationsKey = 'boxsmix-like-button-config'
export const LIKE_BUTTON_SETTINGS_KEYS = [enabledKey, locationsKey] as const
const defaultLocations = {
	trackRows: true,
	nowPlayingBar: true,
	nowPlayingView: true,
	watchFeed: true,
}
export const DEFAULT_LIKE_BUTTON_STORAGE_VALUES = {
	[enabledKey]: 'false',
	[locationsKey]: JSON.stringify(defaultLocations),
}

const labels = {
	trackRows: 'Track Rows',
	nowPlayingBar: 'Now Playing Bar (Bottom)',
	nowPlayingView: 'Now Playing View (Sidebar)',
	watchFeed: 'Track Preview Feed',
}

export type LikeLocation = keyof typeof labels
export type LikeLocations = Record<LikeLocation, boolean>
export type LikeButtonStorage = Pick<Storage, 'getItem' | 'setItem'>
export type LocationOption = {
	id: LikeLocation
	label: string
	checked: boolean
}

const locationIds = Object.keys(labels) as Array<LikeLocation>

export function readLocations(value: unknown): LikeLocations {
	const settings = { ...defaultLocations }
	for (const id of locationIds) {
		const enabled = isRecord(value) ? value[id] : undefined
		if (typeof enabled === 'boolean') settings[id] = enabled
	}
	return settings
}

export function loadLikeButtonSettings(storage: LikeButtonStorage) {
	const enabled = storage.getItem(enabledKey) === 'true'
	let stored: unknown
	try {
		stored = JSON.parse(storage.getItem(locationsKey) ?? 'null')
	} catch {
		// Missing or invalid locations use the original defaults.
	}
	return { enabled, locations: readLocations(stored) }
}

export type LikeButtonSettings = ReturnType<typeof loadLikeButtonSettings>

export function saveLikeButtonSettings(
	storage: LikeButtonStorage,
	settings: LikeButtonSettings
) {
	storage.setItem(enabledKey, String(settings.enabled))
	storage.setItem(locationsKey, JSON.stringify(settings.locations))
}

export function getLocationOptions(
	locations: LikeLocations
): Array<LocationOption> {
	return locationIds.map((id) => ({
		id,
		label: labels[id],
		checked: locations[id],
	}))
}

export function likeButtonSettingsRow(enabled: boolean) {
	return `
		<div class="setting-row" id="showLikeButtonSetting">
			<label class="col description" for="showLikeButtonToggle">
				Show Old Like Button
				<span class="tooltip-container">
					${infoIconSvg}
					<span class="custom-tooltip">Adds a heart button to track rows, the play bar, and the Now Playing view.</span>
				</span>
			</label>
			<div class="col action">
				<button id="likeButtonSettingsBtn" class="column-settings-button" title="Configure Like Button Locations" ${enabled ? '' : 'disabled'}>
					${settingsSvg}
				</button>
				<label class="switch">
					<input type="checkbox" id="showLikeButtonToggle" ${enabled ? 'checked' : ''}>
					<span class="sliderx"></span>
				</label>
			</div>
		</div>
	`
}

export function bindLikeButtonSettings(
	root: ParentNode,
	setEnabled: (enabled: boolean) => void,
	openLocations: () => void
) {
	const toggle = root.querySelector<HTMLInputElement>('#showLikeButtonToggle')
	const settingsButton = root.querySelector<HTMLButtonElement>(
		'#likeButtonSettingsBtn'
	)
	if (!toggle || !settingsButton) return

	settingsButton.addEventListener('click', openLocations)
	toggle.addEventListener('change', () => {
		setEnabled(toggle.checked)
		settingsButton.disabled = !toggle.checked
		const actions = toggle.closest('.col.action')
		const label = toggle.closest('.switch')
		if (!actions || !label || actions.querySelector('.reload-button')) return

		const reload = document.createElement('button')
		reload.type = 'button'
		reload.textContent = 'Reload'
		reload.className = 'main-buttons-button reload-button'
		reload.title = 'Reload Spotify to apply'
		reload.style.cssText = `
			margin-right: 10px;
			padding: 2px 12px;
			height: 24px;
			border-radius: 12px;
			border: 1px solid #878787;
			cursor: pointer;
			background-color: transparent;
			color: white;
			font-weight: 500;
			font-size: 12px;
			transition: background-color 0.2s ease;
		`
		reload.addEventListener('click', () => location.reload())
		reload.addEventListener(
			'mouseenter',
			() => (reload.style.backgroundColor = '#ffffff1a')
		)
		reload.addEventListener(
			'mouseleave',
			() => (reload.style.backgroundColor = 'transparent')
		)
		actions.insertBefore(reload, label)
	})
}
