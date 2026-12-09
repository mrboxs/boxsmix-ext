import { infoIconSvg, settingsSvg } from '../icons.ts'
import type { DiscographyPreferences } from './settings.ts'

type DropdownOption = { value: string; label: string }
export type ShowDiscographySortOptions = (options: {
	title: string
	descriptionHtml: string
	inputLabel: string
	inputValue: string
	dropdownOptions: Array<DropdownOption>
	secondaryInputLabel: string
	secondaryInputValue: string
	secondaryDropdownOptions: Array<DropdownOption>
	onPrimaryChange: (
		value: string,
		secondarySelect: HTMLSelectElement | null
	) => void
	onSave: (
		values: { primary: string; secondary: string },
		button: HTMLButtonElement,
		close: () => void
	) => void
}) => void

export function renderDiscographyMenuSetting(
	preferences: DiscographyPreferences
) {
	return `
    <div class="setting-row" id="artistDiscographyContextMenuSetting">
        <label class="col description">
            Create Discography (Artist Menu)
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Adds an option to the artist right-click menu to create a sorted discography playlist.</span>
            </span>
        </label>
        <div class="col action">
            <button id="artistDiscographySettingsBtn" class="column-settings-button" title="Configure Discography Sort">
                ${settingsSvg}
            </button>
            <label class="switch">
                <input type="checkbox" id="showArtistDiscographyContextMenuToggle" ${preferences.contextMenu ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>`
}

export function renderDiscographySettings(preferences: DiscographyPreferences) {
	return `
    <div style="color: white; font-weight: bold; font-size: 18px; margin-top: 10px;">
        Discography
    </div>
    <div style="border-bottom: 1px solid #555; margin-top: -3px;"></div>

    <div class="setting-row" id="discographyDeduplicationSetting">
        <label class="col description">
            Intelligent Deduplication
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip wide">Controls how duplicate songs are handled when creating an Artist Discography.<br><br>• <strong>Default</strong>: Balances popularity and album context to keep the best version (favoring studio albums over singles). Strictly prefers original Album versions if sorting by Release Date.<br>• <strong>Keep Single & Album</strong>: Retains both the single/EP version AND album version.<br>• <strong>One Per Release</strong>: Retains one track per uniquely named release<br>• <strong>Don't Remove</strong>: Keeps all duplicates for a 100% complete collection.<br><br><em>Note: Compilations are always removed if an original version exists.</em></span>
            </span>
        </label>
        <div class="col action">
            <select id="artistDiscographyDedupModeSelect" style="max-width: 185px;">
                <option value="default" ${preferences.deduplicationMode === 'default' ? 'selected' : ''}>Default (Remove Dups)</option>
                <option value="single_and_album" ${preferences.deduplicationMode === 'single_and_album' ? 'selected' : ''}>Keep Single & Album</option>
                <option value="one_per_album" ${preferences.deduplicationMode === 'one_per_album' ? 'selected' : ''}>One Per Release</option>
                <option value="none" ${preferences.deduplicationMode === 'none' ? 'selected' : ''}>Don't Remove</option>
            </select>
        </div>
    </div>

    <div class="setting-row" id="discographyWarningSetting">
        <label class="col description">
            Check for Existing Artist Playlists
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Warns you if a playlist for this artist already exists in your library. If disabled, a new playlist will always be created.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch">
                <input type="checkbox" id="showArtistDiscographyDuplicateWarningToggle" ${preferences.warnAboutDuplicates ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>`
}

export function renderDiscographyNotificationSetting(
	preferences: DiscographyPreferences
) {
	return `
    <div class="setting-row" id="autoHideDiscographyNotificationSetting">
        <label class="col description">
            Auto-Hide Discography Notification
            <span class="tooltip-container">
                ${infoIconSvg}
                <span class="custom-tooltip">Automatically dismisses the notification that appears after an artist discography is created.</span>
            </span>
        </label>
        <div class="col action">
            <label class="switch">
                <input type="checkbox" id="autoHideDiscographyNotificationToggle" ${preferences.autoHideNotification ? 'checked' : ''}>
                <span class="sliderx"></span>
            </label>
        </div>
    </div>`
}

export function bindDiscographySettings(
	root: ParentNode,
	preferences: DiscographyPreferences,
	saveSettings: () => void,
	showOptions: ShowDiscographySortOptions
) {
	const toggle = root.querySelector<HTMLInputElement>(
		'#showArtistDiscographyContextMenuToggle'
	)
	const sortButton = root.querySelector<HTMLButtonElement>(
		'#artistDiscographySettingsBtn'
	)
	const deduplication = root.querySelector<HTMLSelectElement>(
		'#artistDiscographyDedupModeSelect'
	)
	const warning = root.querySelector<HTMLInputElement>(
		'#showArtistDiscographyDuplicateWarningToggle'
	)
	const autoHide = root.querySelector<HTMLInputElement>(
		'#autoHideDiscographyNotificationToggle'
	)
	if (toggle && sortButton) {
		sortButton.disabled = !toggle.checked
		toggle.addEventListener('change', () => {
			preferences.contextMenu = toggle.checked
			sortButton.disabled = !toggle.checked
			saveSettings()
		})
		sortButton.addEventListener('click', () => {
			if (sortButton.disabled) return
			showOptions({
				title: 'Discography Sort Options',
				descriptionHtml:
					'Choose the default sort order and direction for discographies created via the artist menu.',
				inputLabel: 'Sort Order',
				inputValue: preferences.sortType,
				dropdownOptions: [
					{ value: 'playCount', label: 'Play Count' },
					{ value: 'popularity', label: 'Popularity' },
					{ value: 'artistMonthlyListeners', label: 'Monthly Listeners' },
					{ value: 'releaseDate', label: 'Release Date' },
					{ value: 'trueReleaseDate', label: 'True Release Date' },
					{ value: 'shuffle', label: 'Shuffle' },
					{ value: 'tempo', label: 'Tempo' },
					{ value: 'energy', label: 'Energy' },
					{ value: 'danceability', label: 'Danceability' },
					{ value: 'valence', label: 'Valence' },
				],
				secondaryInputLabel: 'Sort Direction',
				secondaryInputValue: preferences.sortDirection,
				secondaryDropdownOptions: [
					{ value: 'standard', label: 'Standard' },
					{ value: 'reversed', label: 'Reversed' },
				],
				onPrimaryChange(primary, secondary) {
					if (!secondary) return
					const wrapper = secondary.closest<HTMLElement>(
						'#sp-simple-secondary-wrapper'
					)
					if (wrapper) {
						wrapper.style.display = primary === 'shuffle' ? 'none' : 'flex'
					}
					if (primary === 'shuffle') return
					const [standard, reversed] = secondary.options
					if (primary.includes('Date')) {
						standard.text = 'Newest to Oldest'
						reversed.text = 'Oldest to Newest'
					} else if (primary === 'averageColor') {
						standard.text = 'Standard'
						reversed.text = 'Reversed'
					} else {
						standard.text = 'Highest to Lowest'
						reversed.text = 'Lowest to Highest'
					}
				},
				onSave(values, _button, close) {
					preferences.sortType = values.primary
					preferences.sortDirection = values.secondary
					saveSettings()
					close()
				},
			})
		})
	}
	deduplication?.addEventListener('change', () => {
		preferences.deduplicationMode = deduplication.value
		saveSettings()
	})
	warning?.addEventListener('change', () => {
		preferences.warnAboutDuplicates = warning.checked
		saveSettings()
	})
	autoHide?.addEventListener('change', () => {
		preferences.autoHideNotification = autoHide.checked
		saveSettings()
	})
}
