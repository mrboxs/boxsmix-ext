import { firstNonempty } from '../track-format.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import { genreSettingsMarkup } from './settings-markup.ts'
import type { GenreTagsSettings } from './settings.ts'

const toggles = {
	showGenreTagsMasterToggle: 'showGenreTags',
	showTagsNpToggle: 'showGenreTagsNowPlaying',
	showTagsApToggle: 'showGenreTagsArtistPage',
	showGenresCtxToggle2: 'showGenresContextMenu',
	npSpotifyToggle: 'genreSourcesNpSpotify',
	npSpotifyTrackToggle: 'genreSourcesNpSpotifyTrack',
	npDeezerToggle: 'genreSourcesNpDeezer',
	npEveryNoiseToggle: 'genreSourcesNpEveryNoise',
	apSpotifyToggle: 'genreSourcesApSpotify',
	apEveryNoiseToggle: 'genreSourcesApEveryNoise',
	useGenreDbToggle: 'useGenrePlaylistDatabase',
	autoUpdateModalToggle: 'autoUpdateGenreModal',
} as const satisfies Record<
	string,
	Exclude<keyof GenreTagsSettings, 'genreSeparator'>
>

export function createGenreSettingsModal(
	settings: GenreTagsSettings,
	{ blacklist, addHoverEffect, escapeHtml }: GenreTagsDependencies,
	onChange: () => void
) {
	let active: { overlay: HTMLElement; cleanup: AbortController } | undefined

	return function showGenreTagsSettingsModal() {
		active?.cleanup.abort()
		active?.overlay.remove()
		const overlay = document.createElement('div')
		overlay.id = 'boxsmix-genre-sources-overlay'
		overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7); z-index: 2005;
        display: flex; justify-content: center; align-items: center;
        backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);
        opacity: 0; transition: opacity 0.2s ease;
    `
		const modal = document.createElement('div')
		modal.className = 'boxsmix-genre-tags-modal boxsmix-font-scope'
		modal.style.cssText = `
        box-sizing: border-box !important;
        width: min(720px, 92vw) !important;
        max-width: 720px !important;
        min-width: min(320px, 92vw) !important;
        min-height: 0 !important;
        max-height: 85vh !important;
        flex-shrink: 0 !important;
        border-radius: 30px;
        overflow: hidden;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 2px solid #282828;
        display: flex;
        flex-direction: column;
        box-shadow: 0 16px 48px rgba(0,0,0,0.5);
    `
		const root = modal.attachShadow({ mode: 'open' })
		root.innerHTML = genreSettingsMarkup(settings, escapeHtml)
		overlay.appendChild(modal)
		document.body.appendChild(overlay)
		const cleanup = new AbortController()
		const { signal } = cleanup
		active = { overlay, cleanup }
		requestAnimationFrame(() => {
			if (!signal.aborted) overlay.style.opacity = '1'
		})

		const subsection = root.querySelector<HTMLElement>('#ui-tags-sub-settings')
		const separatorInput = root.querySelector<HTMLInputElement>(
			'#genreSeparatorInput'
		)
		const preset = root.querySelector<HTMLButtonElement>('#genreSeparatorBtn')
		const dropdown = root.querySelector<HTMLElement>('#genreSeparatorDropdown')
		let dropdownCleanup: AbortController | undefined
		function closeDropdown() {
			dropdownCleanup?.abort()
			dropdownCleanup = undefined
			dropdown?.classList.remove('visible')
		}
		function closeModal() {
			if (signal.aborted) return
			cleanup.abort()
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			setTimeout(() => {
				overlay.remove()
				if (active?.overlay === overlay) active = undefined
			}, 200)
		}
		signal.addEventListener('abort', closeDropdown, { once: true })
		document.addEventListener(
			'keydown',
			(event) => {
				if (
					event.key !== 'Escape' ||
					document.querySelector(
						'#boxsmix-blacklist-manager-overlay, #boxsmix-confirmation-overlay'
					)
				) {
					return
				}
				event.preventDefault()
				event.stopPropagation()
				if (dropdown?.classList.contains('visible')) closeDropdown()
				else closeModal()
			},
			{ capture: true, signal }
		)

		for (const [id, setting] of Object.entries(toggles)) {
			const checkbox = root.querySelector<HTMLInputElement>(`#${id}`)
			checkbox?.addEventListener(
				'change',
				() => {
					settings[setting] = checkbox.checked
					if (setting === 'showGenreTags' && subsection) {
						subsection.style.opacity = checkbox.checked ? '1' : '0.5'
						subsection.style.pointerEvents = checkbox.checked ? 'auto' : 'none'
					}
					onChange()
				},
				{ signal }
			)
		}
		const setSeparator = () => {
			const value = firstNonempty(separatorInput?.value) ?? ','
			if (settings.genreSeparator === value) return
			settings.genreSeparator = value
			onChange()
		}
		preset?.addEventListener(
			'click',
			(event) => {
				event.stopPropagation()
				if (dropdown?.classList.contains('visible')) {
					closeDropdown()
					return
				}
				dropdown?.classList.add('visible')
				dropdownCleanup = new AbortController()
				document.addEventListener(
					'click',
					(outsideClick) => {
						const path = outsideClick.composedPath()
						if (
							dropdown &&
							!path.includes(dropdown) &&
							!path.includes(preset)
						) {
							closeDropdown()
						}
					},
					{ signal: dropdownCleanup.signal }
				)
			},
			{ signal }
		)
		root
			.querySelectorAll<HTMLElement>('.separator-option')
			.forEach((option) => {
				option.addEventListener(
					'click',
					() => {
						if (separatorInput) separatorInput.value = option.dataset.val ?? ''
						closeDropdown()
						setSeparator()
					},
					{ signal }
				)
			})
		separatorInput?.addEventListener('blur', setSeparator, { signal })
		separatorInput?.addEventListener(
			'keydown',
			(event) => {
				if (event.key === 'Enter') {
					event.preventDefault()
					setSeparator()
					separatorInput.blur()
				}
			},
			{ signal }
		)
		const manage = root.querySelector<HTMLButtonElement>(
			'#openBlacklistFromGenreSettingsBtn'
		)
		if (manage) {
			manage.addEventListener('click', blacklist.openManager, { signal })
			manage.addEventListener(
				'mouseenter',
				() => {
					manage.style.backgroundColor = 'rgba(255, 255, 255, 0.1)'
				},
				{ signal }
			)
			manage.addEventListener(
				'mouseleave',
				() => {
					manage.style.backgroundColor = 'transparent'
				},
				{ signal }
			)
		}
		const done = root.querySelector<HTMLButtonElement>('#doneGenreSources')
		if (done) {
			done.addEventListener('click', closeModal, { signal })
			addHoverEffect(done, '#1ED760', '#3BE377')
		}
		overlay.addEventListener(
			'click',
			(event) => {
				if (event.target === overlay) closeModal()
			},
			{ signal }
		)
	}
}
