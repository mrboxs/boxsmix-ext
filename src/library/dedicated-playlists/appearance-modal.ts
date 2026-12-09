import { createOverlay, listenAsync, requiredElement } from './dialog-dom.ts'
import type { DedicatedPlaylistDependencies } from './dependencies.ts'
import { DEDICATED_PLAYLIST_DEFAULTS } from './cards.ts'
import type { DedicatedCard } from './cards.ts'
import type { DedicatedOverlay } from './dialog-dom.ts'
import { DEDICATED_KEYS } from './settings.ts'
import { readLinks, readOverrides, saveCardName } from './targets.ts'
import type { DedicatedTargets } from './targets.ts'

export function showAppearanceModal(
	defaultCardData: DedicatedCard,
	parentOverlay: DedicatedOverlay,
	currentCoverUrl: string,
	{
		storage,
		cache,
		playlists,
		ui,
	}: Pick<
		DedicatedPlaylistDependencies,
		'storage' | 'cache' | 'playlists' | 'ui'
	>,
	targets: DedicatedTargets,
	showCreatePlaylistModal: () => void
) {
	const { id: cardId } = defaultCardData
	const { showConfirmationModal, showNotification, escapeHtml } = ui
	const overlay = createOverlay('boxsmix-appearance-overlay')
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background-color: rgba(0, 0, 0, 0.7); z-index: 3000;
            display: flex; justify-content: center; align-items: center;
            backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);
            opacity: 0; transition: opacity 0.2s ease;
        `

	const modalContainer = document.createElement('div')
	modalContainer.className = 'boxsmix-appearance-modal boxsmix-font-scope'
	modalContainer.style.cssText = `
            box-sizing: border-box !important;
            width: min(420px, 92vw) !important;
            max-width: 420px !important;
            min-width: min(320px, 92vw) !important;
            min-height: 0 !important;
            max-height: 90vh !important;
            flex-shrink: 0 !important;
            border-radius: 24px;
            overflow: hidden;\x20
            background-color: #181818 !important;
            color: var(--spice-text, #ffffff);
            border: 1px solid #282828;
            display: flex;
            flex-direction: column;
            box-shadow: 0 10px 40px rgba(0,0,0,0.5);
        `

	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

	const custom = readOverrides(storage)[cardId] ?? {}

	const actualDefaultName =
		DEDICATED_PLAYLIST_DEFAULTS[cardId]?.name || defaultCardData.name

	const tempName =
		custom.name &&
		custom.name !== actualDefaultName &&
		custom.name !== defaultCardData.name
			? custom.name
			: actualDefaultName
	let tempImageData: string | null = null

	shadowRoot.innerHTML = `
            <style>
                :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
                *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
                .sp-app-header { padding: 24px 24px 10px; border-bottom: 1px solid #282828; flex-shrink: 0; }
                .sp-app-title { margin: 0; font-size: 20px; font-weight: 700; color: white; }
                .sp-app-input { width: 100%; padding: 10px 12px; border-radius: 6px; border: 1px solid #333; background: #242424; color: white; outline: none; font-size: 13px; transition: border-color 0.2s; box-sizing: border-box; }
                .sp-app-input:focus { border-color: #1DB954; }
                .sp-app-label { color: #b3b3b3; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px; display: block; }
            </style>
            <div class="sp-app-header">
                <h1 class="sp-app-title">Edit Appearance</h1>
            </div>
            <div style="padding: 20px 24px; display: flex; flex-direction: column; gap: 20px; flex: 1 1 auto; min-height: 0; overflow-y: auto;">
                <div>
                    <label class="sp-app-label">Playlist Name</label>
                    <input type="text" id="app-name-input" class="sp-app-input" value="${escapeHtml(tempName, '')}">
                </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                <div>
                    <label class="sp-app-label">Cover Image</label>
                    <div style="display: flex; gap: 16px; align-items: center; flex-wrap: wrap;">
                        <div style="width: 120px; height: 120px; border-radius: 8px; background-color: #242424; overflow: hidden; border: 1px solid #333; flex-shrink: 0; position: relative;">
                            <img id="app-img-element" src="${currentCoverUrl}" style="width: 100%; height: 100%; object-fit: cover;">
                        </div>
                        <div style="display: flex; flex-direction: column; gap: 10px; align-items: flex-start;">
                            <button id="app-upload-btn" style="padding: 6px 16px; border-radius: 20px; border: 1px solid #666; cursor: pointer; color: white; background: transparent; font-size: 12px; font-weight: bold;">Upload New Image</button>
                            <span style="color: #888; font-size: 11px; line-height: 1.4;">Recommended: Square image (JPEG/PNG).<br>Max size: 256KB.</span>
                        </div>
                    </div>
                    <input type="file" id="app-file-input" accept="image/jpeg, image/png, image/webp" style="display: none;">
                </div>
            </div>
            <div style="padding: 16px 24px; border-top: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; flex-shrink: 0; flex-wrap: wrap; gap: 8px;">
                <button id="app-reset-btn" style="background: transparent; border: none; color: #ff5c5c; cursor: pointer; font-size: 12px; font-weight: bold; padding: 4px;">Reset Default</button>
                <div style="display: flex; gap: 10px;">
                    <button id="app-cancel-btn" style="padding: 8px 16px; border-radius: 20px; font-weight: bold; font-size: 13px; cursor: pointer; border: none; background-color: #333; color: white;">Cancel</button>
                    <button id="app-save-btn" style="padding: 8px 16px; border-radius: 20px; font-weight: bold; font-size: 13px; cursor: pointer; border: none; background-color: #1ED760; color: black;">Save</button>
                </div>
            </div>
        `

	document.body.appendChild(overlay)
	overlay.appendChild(modalContainer)

	requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#app-upload-btn'
	).addEventListener('click', () => {
		requiredElement<HTMLInputElement>(shadowRoot, '#app-file-input').click()
	})

	requiredElement<HTMLInputElement>(
		shadowRoot,
		'#app-file-input'
	).addEventListener('change', (e) => {
		const file = (e.target as HTMLInputElement).files?.[0]
		if (!file) return

		if (!/image.*/.exec(file.type)) {
			showNotification('Please select a valid image file (JPEG, PNG).', true)
			return
		}

		if (file.size > 15 * 1024 * 1024) {
			showNotification(
				'Image is too large. Please select a file under 15MB.',
				true
			)
			return
		}

		const reader = new FileReader()
		reader.onload = () => {
			const img = new Image()
			img.onload = () => {
				const canvas = document.createElement('canvas')
				canvas.width = 640
				canvas.height = 640
				const ctx = canvas.getContext('2d')
				if (!ctx) return

				ctx.fillStyle = '#181818'
				ctx.fillRect(0, 0, canvas.width, canvas.height)

				const size = Math.min(img.width, img.height)
				const x = (img.width - size) / 2
				const y = (img.height - size) / 2

				ctx.drawImage(img, x, y, size, size, 0, 0, 640, 640)
				tempImageData = canvas.toDataURL('image/jpeg', 0.9)

				requiredElement<HTMLImageElement>(shadowRoot, '#app-img-element').src =
					tempImageData
			}
			img.onerror = () => showNotification('Failed to read image data.', true)
			if (typeof reader.result === 'string') img.src = reader.result
		}
		reader.readAsDataURL(file)
	})

	requestAnimationFrame(() => {
		overlay.style.opacity = '1'
	})

	let isClosing = false
	const onAppKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			if (document.getElementById('boxsmix-confirmation-overlay')) return
			e.preventDefault()
			e.stopPropagation()
			closeAppModal()
		}
	}
	document.addEventListener('keydown', onAppKeyDown, true)
	overlay._cleanup = () => {
		document.removeEventListener('keydown', onAppKeyDown, true)
	}

	const closeAppModal = () => {
		if (isClosing) return
		isClosing = true
		overlay._cleanup?.()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}

	overlay.addEventListener('click', (e) => {
		if (e.target === overlay) closeAppModal()
	})

	requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#app-cancel-btn'
	).addEventListener('click', closeAppModal)

	listenAsync(
		requiredElement<HTMLButtonElement>(shadowRoot, '#app-reset-btn'),
		'click',
		async () => {
			const conf = await showConfirmationModal({
				title: 'Reset Appearance?',
				description:
					'This will remove your custom name and image for this playlist, reverting to the official defaults.',
				confirmText: 'Reset',
				cancelText: 'Cancel',
			})
			if (conf === 'confirm') {
				await cache.removeCover(cardId)
				const overrides = readOverrides(storage)
				delete overrides[cardId]
				storage.setItem(DEDICATED_KEYS.overrides, JSON.stringify(overrides))
				saveCardName(storage, cardId)

				try {
					const playlistUri = readLinks(storage)[cardId]
					if (playlistUri) {
						const activeSet = await targets.getActiveUserPlaylistUris()
						if (activeSet.has(playlistUri)) {
							const playlistId = playlistUri.split(':')[2]

							await playlists.setAttributes(playlistUri, {
								name: actualDefaultName,
							})

							await targets.setCover(cardId, playlistId)
						}
					}
				} catch (e) {
					console.warn('Live sync reset failed', e)
				}

				showNotification('Appearance reset to defaults.')
				closeAppModal()
				parentOverlay._cleanup?.()
				parentOverlay.remove()
				setTimeout(showCreatePlaylistModal, 100)
			}
		}
	)

	listenAsync(
		requiredElement<HTMLButtonElement>(shadowRoot, '#app-save-btn'),
		'click',
		async () => {
			const saveBtn = requiredElement<HTMLButtonElement>(
				shadowRoot,
				'#app-save-btn'
			)
			saveBtn.disabled = true
			saveBtn.innerText = 'Saving...'

			const newName = requiredElement<HTMLInputElement>(
				shadowRoot,
				'#app-name-input'
			).value.trim()
			const isCustomName =
				newName &&
				newName !== actualDefaultName &&
				newName !== defaultCardData.name
			const hasCustomImg = tempImageData ? true : custom.hasCustomImage

			if (tempImageData) await cache.setCover(cardId, tempImageData)
			const overrides = readOverrides(storage)
			if (isCustomName || hasCustomImg) {
				overrides[cardId] = {
					...(isCustomName ? { name: newName } : {}),
					hasCustomImage: hasCustomImg,
				}
			} else {
				delete overrides[cardId]
			}

			storage.setItem(DEDICATED_KEYS.overrides, JSON.stringify(overrides))
			saveCardName(storage, cardId)

			try {
				const playlistUri = readLinks(storage)[cardId]
				if (playlistUri) {
					const activeSet = await targets.getActiveUserPlaylistUris()
					if (activeSet.has(playlistUri)) {
						const playlistId = playlistUri.split(':')[2]
						const targetName = isCustomName ? newName : actualDefaultName

						await playlists.setAttributes(playlistUri, { name: targetName })

						if (tempImageData) {
							await playlists.setPlaylistImage(playlistId, tempImageData)
						}
					}
				}
			} catch (e) {
				console.warn('Live sync failed', e)
			}

			closeAppModal()
			parentOverlay._cleanup?.()
			parentOverlay.remove()
			setTimeout(showCreatePlaylistModal, 100)
		}
	)
}
