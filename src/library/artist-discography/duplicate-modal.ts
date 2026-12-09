import type { DiscographyPlaylist, DiscographyTargetChoice } from './targets.ts'

export type DuplicateModalUi = {
	escapeHtml: (value: string) => string
	fallbackCover: string
}

export function showArtistDuplicateModal(
	mappedPlaylists: Array<DiscographyPlaylist>,
	possiblePlaylists: Array<DiscographyPlaylist>,
	artistName: string,
	{ escapeHtml, fallbackCover }: DuplicateModalUi,
	skipFutureWarnings: () => void
) {
	return new Promise<DiscographyTargetChoice>((resolve) => {
		const overlay = document.createElement('div')
		overlay.className = 'boxsmix-font-scope'
		overlay.style.cssText = `
			position: fixed; top: 0; left: 0; width: 100%; height: 100%;
			background-color: rgba(0, 0, 0, 0.7); z-index: 3000;
			display: flex; justify-content: center; align-items: center;
			backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
			opacity: 0; transition: opacity 0.2s ease;
		`
		const modal = document.createElement('div')
		modal.className =
			'boxsmix-artist-duplicate-modal boxsmix-modal-container boxsmix-font-scope'
		modal.style.cssText = `
			box-sizing: border-box !important;
			position: relative !important;
			width: min(520px, 92vw) !important;
			max-width: 520px !important;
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
			box-shadow: 0 16px 48px rgba(0,0,0,0.5);
		`
		const shadowRoot = modal.attachShadow({ mode: 'open' })
		let selectedUri =
			mappedPlaylists.at(0)?.uri ??
			(possiblePlaylists.length === 1 ? possiblePlaylists[0].uri : undefined)

		function renderItem(playlist: DiscographyPlaylist, isMapped: boolean) {
			const cover = playlist.images?.at(-1)?.url ?? fallbackCover
			const baseClass = isMapped
				? 'playlist-item mapped'
				: 'playlist-item unmapped'
			const selectedClass = playlist.uri === selectedUri ? 'selected' : ''
			const name = escapeHtml(playlist.name)
			return `
				<div class="${baseClass} ${selectedClass}" data-uri="${escapeHtml(playlist.uri)}">
					<img src="${escapeHtml(cover)}" class="playlist-cover">
					<div class="playlist-info">
						<div class="playlist-name" title="${name}">${name}</div>
						<div class="playlist-meta">Playlist • ${playlist.trackCount ?? 0} tracks</div>
					</div>
				</div>
			`
		}

		let listHtml = mappedPlaylists
			.map((playlist) => renderItem(playlist, true))
			.join('')
		if (possiblePlaylists.length > 0) {
			listHtml +=
				'<div class="unmapped-header">Possible duplicates in your library</div>'
			listHtml += possiblePlaylists
				.map((playlist) => renderItem(playlist, false))
				.join('')
		}
		shadowRoot.innerHTML = `
			<style>
				:host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
				*, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
				.duplicate-modal-body { padding: 16px 24px; flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
				.duplicate-modal-body::-webkit-scrollbar { width: 8px; }
				.duplicate-modal-body::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
				.playlist-item { display: flex; align-items: center; gap: 12px; padding: 8px; border-radius: 8px; cursor: pointer; border: 1px solid transparent; transition: background-color 0.2s, border-color 0.2s; margin-bottom: 8px; }
				.playlist-item.mapped { background-color: #282828; border: 1px solid #333; }
				.playlist-item.unmapped { background-color: #202020; border: 1px solid #2a2a2a; }
				.playlist-item:hover { background-color: #383838; }
				.playlist-item.selected { background-color: #3a4f3a; border-color: #1ed760; }
				.playlist-cover { width: 44px; height: 44px; border-radius: 4px; object-fit: cover; flex-shrink: 0; background-color: #333; }
				.playlist-info { display: flex; flex-direction: column; overflow: hidden; flex: 1; }
				.playlist-name { color: white; font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 2px; }
				.playlist-meta { color: #b3b3b3; font-size: 12px; }
				.unmapped-header { font-size: 12px; color: #888; text-transform: uppercase; font-weight: 700; margin: 16px 0 8px 4px; letter-spacing: 0.5px; }
				.dup-btn { padding: 8px 20px; border-radius: 20px; font-weight: bold; font-size: 13px; cursor: pointer; border: none; transition: background 0.2s, opacity 0.2s; }
				.dup-btn:disabled { cursor: not-allowed; opacity: 0.5; }
				.dup-btn.action-btn:hover:not(:disabled) { background: #444 !important; }
				#dup-cancel:hover { border-color: #fff !important; }
				.duplicate-modal-footer { padding: 16px 24px 24px; border-top: 1px solid #282828; background-color: #181818; display: flex; flex-direction: column; gap: 16px; flex-shrink: 0; }
			</style>
			<div style="padding: 24px 24px 16px; border-bottom: 1px solid #282828; flex-shrink: 0;">
				<h2 style="margin:0 0 8px 0; color:white; font-size:22px; font-weight:700;">Discography Exists</h2>
				<p style="margin:0; color:#b3b3b3; font-size:14px; line-height:1.4;">You already have playlists related to <b>${escapeHtml(artistName)}</b>. Select one to overwrite, or create a brand new playlist.</p>
			</div>

			<div class="duplicate-modal-body" id="dup-list-container">
				${listHtml}
			</div>

			<div class="duplicate-modal-footer">
				<label style="color: #b3b3b3; font-size: 13px; display: flex; align-items: center; gap: 10px; cursor: pointer; user-select: none; width: fit-content;">
					<input type="checkbox" id="dup-dont-show-again" style="accent-color: #1db954; width: 16px; height: 16px; margin: 0;">
					Don't ask again (Always create new)
				</label>

				<div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; width: 100%;">
					<button id="dup-cancel" class="dup-btn" style="background: transparent; border: 1px solid #666; color: white;">Cancel</button>
					<div style="display: flex; gap: 10px; flex-wrap: wrap;">
						<button id="dup-replace" class="dup-btn action-btn" style="background: #333; color: white;" ${selectedUri ? '' : 'disabled'}>Replace Selected</button>
						<button id="dup-create" class="dup-btn action-btn" style="background: #333; color: white;">Create New</button>
					</div>
				</div>
			</div>
		`

		const list = shadowRoot.querySelector<HTMLElement>('#dup-list-container')
		const replaceButton =
			shadowRoot.querySelector<HTMLButtonElement>('#dup-replace')
		const warning = shadowRoot.querySelector<HTMLInputElement>(
			'#dup-dont-show-again'
		)
		list?.addEventListener('click', (event) => {
			const item = (event.target as HTMLElement).closest<HTMLElement>(
				'.playlist-item'
			)
			if (!item || !replaceButton) return
			list
				.querySelector('.playlist-item.selected')
				?.classList.remove('selected')
			item.classList.add('selected')
			selectedUri = item.dataset.uri
			replaceButton.disabled = false
			replaceButton.style.opacity = '1'
		})

		let isClosing = false
		function close(choice: DiscographyTargetChoice) {
			if (isClosing) return
			isClosing = true
			document.removeEventListener('keydown', onKeyDown, true)
			if (choice.action !== 'cancel' && warning?.checked) skipFutureWarnings()
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			setTimeout(() => {
				overlay.remove()
				resolve(choice)
			}, 200)
		}

		function onKeyDown(event: KeyboardEvent) {
			if (event.key === 'Escape') {
				event.preventDefault()
				event.stopPropagation()
				close({ action: 'cancel' })
			}
		}
		document.addEventListener('keydown', onKeyDown, true)
		shadowRoot
			.querySelector('#dup-cancel')
			?.addEventListener('click', () => close({ action: 'cancel' }))
		shadowRoot
			.querySelector('#dup-create')
			?.addEventListener('click', () => close({ action: 'createNew' }))
		replaceButton?.addEventListener('click', () => {
			if (selectedUri) close({ action: 'replace', uri: selectedUri })
		})
		overlay.addEventListener('click', (event) => {
			if (event.target === overlay) close({ action: 'cancel' })
		})
		overlay.appendChild(modal)
		document.body.appendChild(overlay)
		requestAnimationFrame(() => {
			if (!isClosing) overlay.style.opacity = '1'
		})
	})
}
