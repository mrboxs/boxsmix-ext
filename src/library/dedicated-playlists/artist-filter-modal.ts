import { createOverlay, listenAsync, requiredElement } from './dialog-dom.ts'
import type {
	DedicatedPlaylistDependencies,
	FollowedArtist,
} from './dependencies.ts'
import { checkSvgIcon } from '../icons.ts'
import { firstNonempty } from '../track-format.ts'
import type { DedicatedSettings } from './settings.ts'

export function showArtistFilterModal(
	{ preferences, save: saveSettings }: DedicatedSettings,
	{
		ui,
		tracks: { getAllFollowedArtists },
	}: Pick<DedicatedPlaylistDependencies, 'ui' | 'tracks'>
) {
	const {
		escapeHtml,
		fallbackCover: FALLBACK_COVER_URI,
		plusIcon: plusSvgIcon,
		removeIcon: removeSvgIcon,
		showConfirmationModal,
	} = ui
	let isClosing = false
	const overlay = createOverlay('artist-filter-overlay')
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `
          position: fixed; top: 0; left: 0; width: 100%; height: 100%;
          background-color: rgba(0, 0, 0, 0.7); z-index: 2010;
          display: flex; justify-content: center; align-items: center;
          backdrop-filter: blur(5px);
          -webkit-backdrop-filter: blur(5px);
          opacity: 0;
          transition: opacity 0.2s ease;
      `

	const modalContainer = document.createElement('div')
	modalContainer.className = 'boxsmix-artist-filter-modal boxsmix-font-scope'
	modalContainer.style.cssText = `
          box-sizing: border-box !important;
          width: min(750px, 92vw) !important;
          max-width: 750px !important;
          min-width: min(340px, 92vw) !important;
          min-height: 0 !important;
          max-height: 85vh !important;
          flex-shrink: 0 !important;
          background-color: #181818 !important;
          color: var(--spice-text, #ffffff);
          border-radius: 20px;
          border: 2px solid #282828;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          position: relative;
          box-shadow: 0 16px 48px rgba(0,0,0,0.5);
      `

	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

	let tempMode = preferences.followedReleasesConfig.artistFilterMode
	const tempSelected = new Set(
		preferences.followedReleasesConfig.selectedArtists
	)
	let rightPaneIds = new Set(tempSelected)
	let allArtists: Array<FollowedArtist> = []
	let leftArtists: Array<FollowedArtist> = []
	let rightArtists: Array<FollowedArtist> = []
	let searchQuery = ''

	shadowRoot.innerHTML = `
          <style>
              :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
              *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
              .sp-af-header { padding: 24px 24px 10px; border-bottom: 1px solid #282828; flex-shrink: 0; }
              .sp-af-title { margin: 0; font-size: 22px; font-weight: 700; color: white; }
              .sp-dual-list-wrapper { display: flex; gap: 15px; flex: 1 1 420px; min-height: 0; max-height: 420px; padding: 0 24px 15px; opacity: 0; transition: opacity 0.3s ease; }
              .sp-dual-list-wrapper.loaded { opacity: 1; }
              .sp-dual-list-pane { flex: 1; display: flex; flex-direction: column; background: #242424; border: 1px solid #333; border-radius: 8px; overflow: hidden; width: 50%; min-width: 0; min-height: 0; }
              .sp-pane-header { padding: 10px 15px; background: #2a2a2a; border-bottom: 1px solid #333; font-size: 12px; font-weight: 700; color: #fff; text-transform: uppercase; letter-spacing: 0.5px; display: flex; justify-content: space-between; flex-shrink: 0; }
              .sp-pane-content { flex: 1; min-height: 0; overflow-y: auto; position: relative; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
              .sp-pane-content::-webkit-scrollbar { width: 8px; }
              .sp-pane-content::-webkit-scrollbar-track { background: transparent; }
              .sp-pane-content::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
              .sp-artist-row { position: absolute; left: 0; right: 0; height: 50px; display: flex; align-items: center; padding: 0 15px; border-bottom: 1px solid #2f2f2f; cursor: pointer; transition: background-color 0.2s, opacity 0.2s, filter 0.2s; }
              .sp-artist-row:hover { background-color: #333; }
              .sp-artist-avatar { width: 30px; height: 30px; border-radius: 50%; object-fit: cover; margin-right: 10px; background-color: #282828; flex-shrink: 0; }
              .sp-artist-name { color: #fff; font-size: 13px; font-weight: 500; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 10px; transition: color 0.2s; }
              .sp-artist-action { width: 26px; height: 26px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: #333; color: #b3b3b3; transition: all 0.2s; flex-shrink: 0; }
              .sp-artist-action svg { width: 16px; height: 16px; display: block; }
              .sp-artist-row.left-row:hover .sp-artist-action { background: #1DB954; color: #000; }
              .sp-artist-row.left-row.selected-row .sp-artist-action { background: #1DB954; color: #000; }
              .sp-artist-row.left-row.selected-row:hover .sp-artist-action { background: #e91429; color: #fff; }
              .sp-artist-row.right-row.active-row:hover .sp-artist-action { background: #e91429; color: #fff; }
              .sp-artist-row.right-row.grayed-row { opacity: 0.4; filter: grayscale(1); }
              .sp-artist-row.right-row.grayed-row:hover { opacity: 0.8; }
              .sp-artist-row.right-row.grayed-row:hover .sp-artist-action { background: #1DB954; color: #000; }
              .sp-artist-row.right-row.grayed-row .sp-artist-name { text-decoration: line-through; }
              .sp-pane-empty { padding: 20px; text-align: center; color: #b3b3b3; font-size: 13px; }
              .sp-segmented-control { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid #454545; border-radius: 4px; overflow: hidden; margin-bottom: 15px; }
              .sp-segment-btn { background: #282828; color: #b3b3b3; padding: 8px; font-weight: bold; font-size: 13px; border: none; cursor: pointer; border-radius: 0; transition: background-color 0.2s, color 0.2s; }
              .sp-segment-btn.active[data-value="exclude"] { background: #e91429; color: #fff; }
              .sp-segment-btn.active[data-value="include"] { background: #1ED760; color: #000; }
              #artist-search-clear { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); background: none; border: none; color: #b3b3b3; cursor: pointer; display: none; padding: 4px; line-height: 1; transition: color 0.2s; }
              #artist-search-clear:hover { color: #fff; }
              #sp-clear-selected:hover { color: #e91429 !important; }
              #artistCancelBtn { padding: 8px 16px; border-radius: 20px; font-weight: bold; font-size: 13px; cursor: pointer; border: none; background-color: #333; color: white; transition: background-color 0.2s; }
              #artistCancelBtn:hover { background-color: #444; }
              #artistSaveBtn { padding: 8px 16px; border-radius: 20px; font-weight: bold; font-size: 13px; cursor: pointer; border: none; background-color: #1ED760; color: black; transition: background-color 0.2s, opacity 0.2s, transform 0.1s; }
              #artistSaveBtn:hover:not(:disabled) { background-color: #3BE377; }
              #artistSaveBtn:active:not(:disabled) { transform: scale(0.96); }
              #artistSaveBtn:disabled { opacity: 0.5; cursor: not-allowed; }
              @media (max-width: 600px) {
                  .sp-dual-list-wrapper { flex-direction: column; max-height: none; }
                  .sp-dual-list-pane { width: 100%; min-height: 140px; }
              }
          </style>
          <div class="sp-af-header">
              <h1 class="sp-af-title">Exclude / Include Artists</h1>
          </div>
          <div style="padding: 15px 24px 0; display: flex; flex-direction: column; flex-shrink: 0;">
              <div class="sp-segmented-control" id="artist-mode-control">
                  <button class="sp-segment-btn ${tempMode === 'exclude' ? 'active' : ''}" data-value="exclude">Exclude Selected</button>
                  <button class="sp-segment-btn ${tempMode === 'include' ? 'active' : ''}" data-value="include">Only Include Selected</button>
              </div>
              <div style="position: relative; margin-bottom: 15px;">
                  <input type="text" id="artist-search-input" placeholder="Search across all artists..." style="width: 100%; padding: 10px 30px 10px 12px; border-radius: 6px; border: 1px solid #333; background: #2a2a2a; color: white; outline: none; box-sizing: border-box; font-size: 13px;">
                  <button id="artist-search-clear" title="Clear search">
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M2.47 2.47a.75.75 0 0 1 1.06 0L8 6.94l4.47-4.47a.75.75 0 1 1 1.06 1.06L9.06 8l4.47 4.47a.75.75 0 1 1-1.06 1.06L8 9.06l-4.47 4.47a.75.75 0 0 1-1.06-1.06L6.94 8 2.47 3.53a.75.75 0 0 1 0-1.06z"/></svg>
                  </button>
              </div>
          </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div class="sp-dual-list-wrapper">
              <div class="sp-dual-list-pane">
                  <div class="sp-pane-header">Available <span id="left-count" style="color: #b3b3b3;">...</span></div>
                  <div id="left-list-container" class="sp-pane-content">
                      <div id="sp-left-scroll-height" style="height: 0; width: 1px;"></div>
                      <div id="sp-left-content"></div>
                  </div>
              </div>
              <div class="sp-dual-list-pane">
                  <div class="sp-pane-header" style="align-items: center;">
                      <div>Selected <span id="right-count" style="color: #b3b3b3; margin-left: 4px;">${tempSelected.size}</span></div>
                      <button id="sp-clear-selected" title="Clear All" style="background: none; border: none; color: #b3b3b3; cursor: pointer; padding: 0; display: flex; transition: color 0.2s;">
                          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M2.47 2.47a.75.75 0 0 1 1.06 0L8 6.94l4.47-4.47a.75.75 0 1 1 1.06 1.06L9.06 8l4.47 4.47a.75.75 0 1 1-1.06 1.06L8 9.06l-4.47 4.47a.75.75 0 0 1-1.06-1.06L6.94 8 2.47 3.53a.75.75 0 0 1 0-1.06z"/></svg>
                      </button>
                  </div>
                  <div id="right-list-container" class="sp-pane-content">
                      <div id="sp-right-scroll-height" style="height: 0; width: 1px;"></div>
                      <div id="sp-right-content"></div>
                  </div>
              </div>
          </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div id="sp-artist-loader" style="padding: 20px; text-align: center; color: #b3b3b3; position: absolute; width: 100%; top: 58%; transform: translateY(-50%); display: block;">Loading artists...</div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div style="padding: 16px 24px; border-top: 1px solid #282828; display: flex; justify-content: flex-end; gap: 10px; flex-shrink: 0; flex-wrap: wrap;">
              <button id="artistCancelBtn">Cancel</button>
              <button id="artistSaveBtn" disabled>Save</button>
          </div>
      `

	document.body.appendChild(overlay)
	overlay.appendChild(modalContainer)

	requestAnimationFrame(() => {
		overlay.style.opacity = '1'
	})

	overlay.addEventListener('click', (e) => {
		if (e.target === overlay) closeModal()
	})

	const leftContainer = requiredElement<HTMLElement>(
		shadowRoot,
		'#left-list-container'
	)
	const rightContainer = requiredElement<HTMLElement>(
		shadowRoot,
		'#right-list-container'
	)
	const leftScrollHeightEl = requiredElement<HTMLElement>(
		shadowRoot,
		'#sp-left-scroll-height'
	)
	const rightScrollHeightEl = requiredElement<HTMLElement>(
		shadowRoot,
		'#sp-right-scroll-height'
	)
	const leftContentEl = requiredElement<HTMLElement>(
		shadowRoot,
		'#sp-left-content'
	)
	const rightContentEl = requiredElement<HTMLElement>(
		shadowRoot,
		'#sp-right-content'
	)
	const searchInput = requiredElement<HTMLInputElement>(
		shadowRoot,
		'#artist-search-input'
	)
	const searchClearBtn = requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#artist-search-clear'
	)

	const itemHeight = 50
	const leftRenderedIndices = new Set<number>()
	const rightRenderedIndices = new Set<number>()

	const renderPane = (
		filteredArr: Array<FollowedArtist>,
		listContainer: HTMLElement,
		contentEl: HTMLElement,
		scrollHeightEl: HTMLElement,
		renderedIndices: Set<number>,
		isRight: boolean
	) => {
		if (filteredArr.length === 0) {
			contentEl.innerHTML = '<div class="sp-pane-empty">No artists found.</div>'
			scrollHeightEl.style.height = '0px'
			renderedIndices.clear()
			return
		}

		if (contentEl.querySelector('.sp-pane-empty')) {
			contentEl.innerHTML = ''
		}

		scrollHeightEl.style.height = `${filteredArr.length * itemHeight}px`

		const scrollTop = listContainer.scrollTop
		const clientHeight = listContainer.clientHeight || 400
		const buffer = 10
		const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight) - buffer)
		const endIndex = Math.min(
			filteredArr.length - 1,
			Math.ceil((scrollTop + clientHeight) / itemHeight) + buffer
		)

		const newIndices = new Set<number>()
		for (let i = startIndex; i <= endIndex; i++) newIndices.add(i)

		for (const idx of renderedIndices) {
			if (!newIndices.has(idx)) {
				const el = contentEl.querySelector(`[data-idx="${idx}"]`)
				if (el) el.remove()
				renderedIndices.delete(idx)
			}
		}

		for (let i = startIndex; i <= endIndex; i++) {
			if (!renderedIndices.has(i)) {
				const artist = filteredArr[i]
				const isActive = tempSelected.has(artist.id)

				let rowClass = 'sp-artist-row '
				let iconHtml = plusSvgIcon

				if (isRight) {
					rowClass += 'right-row ' + (isActive ? 'active-row' : 'grayed-row')
					iconHtml = isActive ? removeSvgIcon : plusSvgIcon
				} else {
					rowClass += 'left-row ' + (isActive ? 'selected-row' : '')
					iconHtml = isActive ? checkSvgIcon : plusSvgIcon
				}

				const row = document.createElement('div')
				row.className = rowClass
				row.dataset.idx = String(i)
				row.style.top = `${i * itemHeight}px`
				row.innerHTML = `
                      <img src="${firstNonempty(artist.coverUrl) ?? FALLBACK_COVER_URI}" class="sp-artist-avatar" loading="lazy">
                      <span class="sp-artist-name">${escapeHtml(artist.name)}</span>
                      <div class="sp-artist-action">
                          ${iconHtml}
                      </div>
                  `
				row.onclick = () => {
					if (isRight) {
						if (tempSelected.has(artist.id)) {
							tempSelected.delete(artist.id)
							row.classList.remove('active-row')
							row.classList.add('grayed-row')
							requiredElement(row, '.sp-artist-action').innerHTML = plusSvgIcon
						} else {
							tempSelected.add(artist.id)
							row.classList.remove('grayed-row')
							row.classList.add('active-row')
							requiredElement(row, '.sp-artist-action').innerHTML =
								removeSvgIcon
						}
						requiredElement<HTMLElement>(shadowRoot, '#right-count').innerText =
							String(tempSelected.size)

						const leftRow = Array.from(
							leftContentEl.children as HTMLCollectionOf<HTMLElement>
						).find((el) => {
							return leftArtists[Number(el.dataset.idx)]?.id === artist.id
						})
						if (leftRow) {
							if (tempSelected.has(artist.id)) {
								leftRow.classList.add('selected-row')
								requiredElement(leftRow, '.sp-artist-action').innerHTML =
									checkSvgIcon
							} else {
								leftRow.classList.remove('selected-row')
								requiredElement(leftRow, '.sp-artist-action').innerHTML =
									plusSvgIcon
							}
						}
					} else {
						if (tempSelected.has(artist.id)) {
							tempSelected.delete(artist.id)
							rightPaneIds.delete(artist.id)
						} else {
							tempSelected.add(artist.id)
							rightPaneIds.add(artist.id)
						}
						updateLists()
					}
				}
				contentEl.appendChild(row)
				renderedIndices.add(i)
			}
		}
	}

	const renderLeft = () =>
		renderPane(
			leftArtists,
			leftContainer,
			leftContentEl,
			leftScrollHeightEl,
			leftRenderedIndices,
			false
		)
	const renderRight = () =>
		renderPane(
			rightArtists,
			rightContainer,
			rightContentEl,
			rightScrollHeightEl,
			rightRenderedIndices,
			true
		)

	const updateLists = () => {
		leftArtists = allArtists.filter(
			(a) => !searchQuery || a.name.toLowerCase().includes(searchQuery)
		)
		rightArtists = allArtists.filter(
			(a) =>
				rightPaneIds.has(a.id) &&
				(!searchQuery || a.name.toLowerCase().includes(searchQuery))
		)

		requiredElement<HTMLElement>(shadowRoot, '#left-count').innerText = String(
			leftArtists.length
		)
		requiredElement<HTMLElement>(shadowRoot, '#right-count').innerText = String(
			tempSelected.size
		)

		leftRenderedIndices.clear()
		leftContentEl.innerHTML = ''
		rightRenderedIndices.clear()
		rightContentEl.innerHTML = ''

		renderLeft()
		renderRight()
	}

	let leftScrollTicking = false
	leftContainer.addEventListener('scroll', () => {
		if (!leftScrollTicking) {
			window.requestAnimationFrame(() => {
				renderLeft()
				leftScrollTicking = false
			})
			leftScrollTicking = true
		}
	})

	let rightScrollTicking = false
	rightContainer.addEventListener('scroll', () => {
		if (!rightScrollTicking) {
			window.requestAnimationFrame(() => {
				renderRight()
				rightScrollTicking = false
			})
			rightScrollTicking = true
		}
	})

	getAllFollowedArtists()
		.then((artists) => {
			if (isClosing || !overlay.isConnected) return
			allArtists = artists
			const loader = requiredElement<HTMLElement>(
				shadowRoot,
				'#sp-artist-loader'
			)
			const dualWrapper = requiredElement<HTMLElement>(
				shadowRoot,
				'.sp-dual-list-wrapper'
			)

			loader.style.display = 'none'
			if (allArtists.length === 0) {
				loader.innerText = "You aren't following any artists."
				loader.style.display = 'block'
				dualWrapper.style.display = 'none'
			} else {
				allArtists.sort((a, b) => a.name.localeCompare(b.name))
				updateLists()
				requestAnimationFrame(() => {
					dualWrapper.classList.add('loaded')
				})
			}
			requiredElement<HTMLButtonElement>(
				shadowRoot,
				'#artistSaveBtn'
			).disabled = false
		})
		.catch(() => {
			if (isClosing || !overlay.isConnected) return
			const loader = requiredElement<HTMLElement>(
				shadowRoot,
				'#sp-artist-loader'
			)
			loader.innerText = 'Failed to load artists. Please try again later.'
			loader.style.color = '#e91429'
		})

	let searchTimeout: ReturnType<typeof setTimeout> | undefined
	searchInput.addEventListener('input', (e) => {
		searchClearBtn.style.display =
			(e.target as HTMLInputElement).value.length > 0 ? 'block' : 'none'
		clearTimeout(searchTimeout)
		searchTimeout = setTimeout(() => {
			searchQuery = (e.target as HTMLInputElement).value.trim().toLowerCase()
			leftContainer.scrollTop = 0
			rightContainer.scrollTop = 0
			rightPaneIds = new Set(tempSelected)
			updateLists()
		}, 200)
	})

	searchClearBtn.addEventListener('click', () => {
		searchInput.value = ''
		searchClearBtn.style.display = 'none'
		searchQuery = ''
		leftContainer.scrollTop = 0
		rightContainer.scrollTop = 0
		rightPaneIds = new Set(tempSelected)
		updateLists()
		searchInput.focus()
	})

	const modeBtns = shadowRoot.querySelectorAll<HTMLElement>('.sp-segment-btn')
	modeBtns.forEach((btn) => {
		btn.addEventListener('click', () => {
			modeBtns.forEach((b) => b.classList.remove('active'))
			btn.classList.add('active')
			tempMode = btn.dataset.value === 'include' ? 'include' : 'exclude'
		})
	})

	listenAsync(
		requiredElement<HTMLButtonElement>(shadowRoot, '#sp-clear-selected'),
		'click',
		async () => {
			if (tempSelected.size === 0) return
			const confirmed = await showConfirmationModal({
				title: 'Clear Selected Artists?',
				description: `Are you sure you want to remove all ${tempSelected.size} selected artists?`,
				confirmText: 'Clear All',
				cancelText: 'Cancel',
			})
			if (confirmed === 'confirm') {
				tempSelected.clear()
				rightPaneIds.clear()
				updateLists()
			}
		}
	)

	const onArtistResize = () => {
		if (isClosing || !overlay.isConnected) return
		renderLeft()
		renderRight()
	}
	const onArtistKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			if (document.getElementById('boxsmix-confirmation-overlay')) return
			e.preventDefault()
			e.stopPropagation()
			closeModal()
		}
	}
	window.addEventListener('resize', onArtistResize, { passive: true })
	document.addEventListener('keydown', onArtistKeyDown, true)
	overlay._cleanup = () => {
		clearTimeout(searchTimeout)
		window.removeEventListener('resize', onArtistResize)
		document.removeEventListener('keydown', onArtistKeyDown, true)
	}

	const closeModal = () => {
		if (isClosing) return
		isClosing = true
		overlay._cleanup?.()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}

	requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#artistSaveBtn'
	).addEventListener('click', () => {
		const activeIds = new Set(allArtists.map((a) => a.id))
		const finalSelected = Array.from(tempSelected).filter((id) =>
			activeIds.has(id)
		)

		preferences.followedReleasesConfig.artistFilterMode = tempMode
		preferences.followedReleasesConfig.selectedArtists = finalSelected
		saveSettings()
		closeModal()
	})

	requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#artistCancelBtn'
	).addEventListener('click', closeModal)
}
