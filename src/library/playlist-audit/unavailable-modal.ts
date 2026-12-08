import { closeModalIcon18Svg, threeDotsSvg } from '../icons.ts'
import { getTrackDisplayInfo } from '../track-details.ts'
import { selectUnavailableRows } from './availability.ts'
import type { UnavailableRow } from './availability.ts'
import {
	createAuditBackupExportController,
	renderAuditPopoverHtml,
	SP_AUDIT_POPOVER_CSS,
} from './backup-popover.ts'
import type { AuditModalDependencies } from './dependencies.ts'
import {
	bindAuditActions,
	bindAuditDismissal,
	createAuditModal,
	requireElement,
} from './modal-shell.ts'
import type { AuditSource, AuditTrack } from './types.ts'

export function showUnavailableTracksModal(
	{
		unavailableRows,
		allTracks,
		context,
	}: {
		unavailableRows: Array<UnavailableRow>
		allTracks: Array<AuditTrack>
		context: AuditSource
	},
	services: AuditModalDependencies
) {
	return new Promise<void>((resolve) => {
		const dialog = createAuditModal(
			{
				id: 'boxsmix-unavailable-tracks-overlay',
				modalClass: 'boxsmix-unavailable-tracks-modal',
				width: 1000,
			},
			resolve
		)
		const { shadowRoot, modalContainer, signal } = dialog
		const { ui, trackDisplay } = services
		const { escapeHtml } = ui
		const { canEditPlaylist, sourceName } = context
		const isLikedSongs = context.kind === 'liked-songs'
		const canModifyDirectly = canEditPlaylist || isLikedSongs
		const selectedSet = new Set(unavailableRows.keys())

		const renderRows = () =>
			unavailableRows
				.map(({ track }, idx) => {
					const {
						title,
						artist,
						album,
						uri,
						duration,
						trackLink,
						albumLink,
						coverUrl,
						needsCoverLoad,
					} = getTrackDisplayInfo(track, trackDisplay)

					return `
                <div class="track-item" data-index="${idx}">
                    <div style="display: flex; align-items: center; gap: 12px; min-width: 0; flex-grow: 1;">
                        <label class="sp-checkbox-hitbox"><input type="checkbox" class="sp-checkbox row-select" aria-label="Select ${escapeHtml(title)}" data-index="${idx}" ${selectedSet.has(idx) ? 'checked' : ''}></label>
                        <div class="main-image-container">
                            <img aria-hidden="false" draggable="false" loading="eager" src="${coverUrl}" alt="" class="main-image-image2 main-trackList-rowImage track-item-cover" width="36" height="36" style="border-radius: 4px; opacity: ${needsCoverLoad ? '0' : '1'};" data-track-uri="${uri}" onerror="this.src='${trackDisplay.fallbackCover}'; this.style.opacity='1';">
                        </div>
                        <div class="track-text-wrapper">
                            <span class="track-item-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
                            <div class="track-item-artist-wrapper" title="${escapeHtml(artist)} • ${escapeHtml(album)}">
                                <span class="track-item-artist-names">${escapeHtml(artist)}</span>
                                <span class="track-item-album-name"><span style="margin: 0 4px;">•</span>${escapeHtml(album)}</span>
                            </div>
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 24px; flex-shrink: 0;">
                        <span class="track-badge unavailable-badge">Unavailable</span>
                        <div style="width: 56px; text-align: center; color: #b3b3b3; font-size: 13px; font-variant-numeric: tabular-nums;">${duration}</div>
                        <div style="display: flex; gap: 6px; justify-content: flex-end; width: 32px;">
                            <button class="row-menu-btn" data-title="${escapeHtml(title)}" data-artist="${escapeHtml(artist)}" data-track-link="${trackLink}" data-album-link="${albumLink}" title="More options">${threeDotsSvg}</button>
                        </div>
                    </div>
                </div>
            `
				})
				.join('')

		shadowRoot.innerHTML = `
            <style>
                :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
                *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
                .sp-ua-header { display: flex; justify-content: space-between; align-items: center; padding: 27px 32px 12px !important; border-bottom: 1px solid #282828; flex-shrink: 0; }
                .sp-ua-title { margin: 0; }
                .sp-ua-close-btn { background: transparent; border: 0; padding: 0; color: #b3b3b3; cursor: pointer; transition: color 0.2s ease; display: flex; align-items: center; justify-content: center; }
                .sp-ua-close-btn:hover { color: #ffffff; }
                .sp-ua-body { padding: 16px 24px !important; overflow: auto; flex: 1; min-height: 0; }
                .sp-ua-footer { padding: 14px 24px !important; border-top: 1px solid #282828; flex-shrink: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; row-gap: 10px; background-color: #181818; }
                ${SP_AUDIT_POPOVER_CSS}
                .summary-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; background-color: #282828; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
                .summary-item { text-align: center; }
                .summary-value { font-size: 24px; font-weight: bold; }
                .summary-label { font-size: 12px; color: #b3b3b3; text-transform: uppercase; margin-top: 4px; font-weight: 700; letter-spacing: 0.5px; }
                .conversion-list-container { max-height: 416px; overflow-y: auto; background-color: #282828; border-radius: 6px; padding: 8px; scrollbar-width: thin; scrollbar-color: #535353 #282828; }
                .conversion-list-container::-webkit-scrollbar { width: 8px; }
                .conversion-list-container::-webkit-scrollbar-track { background: #282828; }
                .conversion-list-container::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
                .track-item { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; flex: 1; min-width: 0; background-color: rgba(255,255,255,0.02); border-bottom: 1px solid rgba(255,255,255,0.03); border-radius: 4px; }
                .track-item:hover { background-color: rgba(241, 94, 108, 0.08); }
                .track-text-wrapper { flex-grow: 1; overflow: hidden; display: flex; flex-direction: column; padding-right: 12px; }
                .main-image-container { width: 36px; height: 36px; min-width: 36px; min-height: 36px; border-radius: 4px; background-color: #282828; position: relative; aspect-ratio: 1 / 1; flex-shrink: 0; }
                .main-image-image2 { position: absolute; top: 0; left: 0; width: 100%; height: 100%; transition: opacity 0.3s ease; object-fit: cover; border-radius: 4px; }
                .track-item-title { color: #e0e0e0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
                .track-item-artist-wrapper { display: flex; font-size: 12px; color: #b3b3b3; min-width: 0; margin-top: 2px; }
                .track-item-artist-names { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 1; }
                .track-item-album-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; max-width: 60%; }
                .track-badge { font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 3px 0; border-radius: 4px; letter-spacing: 0.5px; width: 96px; text-align: center; display: inline-block; box-sizing: border-box; }
                .unavailable-badge { background-color: rgba(241, 94, 108, 0.15); color: #f15e6c; border: 1px solid rgba(241, 94, 108, 0.3); }
                .row-menu-btn { background: rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.08); cursor: pointer; color: #b3b3b3; padding: 6px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border-radius: 5px; width: 28px; height: 28px; transition: all 0.15s ease; }
                .row-menu-btn:hover, .row-menu-btn.is-active { color: white; background-color: rgba(255,255,255,0.15); border-color: rgba(255,255,255,0.25); }
                .row-menu-btn svg { width: 14px; height: 14px; flex-shrink: 0; fill: currentColor; }
                .row-menu-btn svg * { fill: currentColor; }
                .sp-row-menu { position: absolute; z-index: 9999; background: #282828; border: 1px solid #383838; border-radius: 6px; padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,0.6); display: flex; flex-direction: column; min-width: 165px; backdrop-filter: blur(8px); }
                .sp-row-menu-item { background: transparent; border: none; color: #e0e0e0; font-size: 12.5px; font-weight: 500; padding: 7px 10px; border-radius: 4px; cursor: pointer; display: flex; align-items: center; gap: 8px; text-align: left; width: 100%; transition: background-color 0.15s, color 0.15s; }
                .sp-row-menu-item:hover { background-color: rgba(255,255,255,0.1); color: #ffffff; }
                .sp-row-menu-item svg { width: 14px; height: 14px; flex-shrink: 0; }
                .sp-ua-btn { padding: 8px 18px; border-radius: 20px; font-weight: 550; font-size: 13px; text-transform: uppercase; border: none; cursor: pointer; transition: background-color 0.2s, transform 0.1s; }
                .sp-ua-btn:active { transform: scale(0.97); }
                .sp-ua-btn-primary { background-color: #1ED760; color: black; }
                .sp-ua-btn-primary:hover { background-color: #3BE377; }
                .sp-ua-btn-danger { background-color: #e91429; color: white; }
                .sp-ua-btn-danger:hover { background-color: #f15e6c; }
                .sp-ua-btn-secondary { background-color: #333333; color: white; padding: 8px 18px; }
                .sp-ua-btn-secondary:hover { background-color: #444444; }
                .sp-ua-btn:disabled { opacity: 0.4; cursor: not-allowed; }
                .sp-checkbox-hitbox { display: flex; align-items: center; justify-content: center; width: 62px; height: 48px; margin: -7px -10px -7px -36px; padding: 0 10px 0 36px; box-sizing: border-box; cursor: pointer; flex-shrink: 0; z-index: 1; }
                .sp-checkbox { accent-color: #1db954; width: 16px; height: 16px; cursor: pointer; margin: 0; flex-shrink: 0; }
            </style>
            <div class="sp-ua-header">
                <h1 class="sp-ua-title"><span style="font-size: 25px;">Unavailable Tracks</span></h1>
                <button id="closeModalX" aria-label="Close" class="sp-ua-close-btn">${closeModalIcon18Svg}</button>
            </div>
            <div class="sp-ua-body">
                <div class="summary-grid">
                    <div class="summary-item">
                        <div class="summary-value" style="color: white;">${allTracks.length}</div>
                        <div class="summary-label">Total Audited</div>
                    </div>
                    <div class="summary-item">
                        <div class="summary-value" style="color: #f15e6c;">${unavailableRows.length}</div>
                        <div class="summary-label">Unavailable in Region</div>
                    </div>
                    <div class="summary-item">
                        <div class="summary-value" style="color: #1ED760;">${allTracks.length - unavailableRows.length}</div>
                        <div class="summary-label">Available Remaining</div>
                    </div>
                </div>
                <div id="uaHeaderRow" style="display: flex; justify-content: space-between; align-items: center; padding: 0 20px 8px 20px; border-bottom: 1px solid #3e3e3e; margin-bottom: 8px; box-sizing: border-box;">
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <input type="checkbox" id="selectAllCheckbox" class="sp-checkbox" aria-labelledby="selectAllLabel" checked>
                        <span id="selectAllLabel" style="color: white; font-size: 14px; font-weight: 500;">Select All (${unavailableRows.length})</span>
                    </div>
                    <div style="display: flex; align-items: center; gap: 24px; flex-shrink: 0;">
                        <span style="font-size: 12px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; width: 96px; text-align: center;">Status</span>
                        <span style="font-size: 12px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; width: 56px; text-align: center;">Duration</span>
                        <div style="width: 32px;"></div>
                    </div>
                </div>
                <div class="conversion-list-container" id="tracksContainer">
                    ${renderRows()}
                </div>
            </div>
            <div class="sp-ua-footer">
                ${renderAuditPopoverHtml({ itemTypeTitle: 'Unavailable', itemTypeLower: 'unavailable tracks', btnClass: 'sp-ua-btn sp-ua-btn-secondary' })}
                <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
                    <button id="closeModalBtn" class="sp-ua-btn sp-ua-btn-secondary">Close</button>
                    ${canModifyDirectly ? `<button id="createCopyBtn" class="sp-ua-btn sp-ua-btn-secondary">Create Clean Copy (${allTracks.length - selectedSet.size})</button>` : ''}
                    <button id="actionBtn" class="sp-ua-btn ${canModifyDirectly ? 'sp-ua-btn-danger' : 'sp-ua-btn-primary'}">
                        ${isLikedSongs ? `Unlike Selected (${selectedSet.size})` : canEditPlaylist ? `Remove Selected (${selectedSet.size})` : `Create Clean Copy (${allTracks.length - selectedSet.size})`}
                    </button>
                </div>
            </div>
        `

		dialog.mount()
		const tracksContainer = requireElement(shadowRoot, '#tracksContainer')
		const headerRow = requireElement(shadowRoot, '#uaHeaderRow')
		const selectAllCheckbox = requireElement<HTMLInputElement>(
			shadowRoot,
			'#selectAllCheckbox'
		)
		const rowMenu = ui.createTrackRowMenu(shadowRoot, modalContainer)
		const getSelection = () =>
			selectUnavailableRows(allTracks, unavailableRows, selectedSet)
		const auditBackupController = createAuditBackupExportController(
			{
				shadowRoot,
				sourceName,
				mode: 'unavailable',
				signal,
				getSelectedTracks: () =>
					Array.from(selectedSet, (index) => unavailableRows[index].track),
				closeRowMenu: rowMenu.close,
			},
			services
		)
		bindAuditDismissal(dialog, rowMenu, auditBackupController)
		const { actionBtn, createCopyBtn } = bindAuditActions(
			dialog,
			context,
			'unavailable',
			getSelection,
			resolve,
			services
		)

		const updateHeaderPadding = () => {
			const scrollbarWidth =
				tracksContainer.offsetWidth - tracksContainer.clientWidth
			headerRow.style.paddingRight = String(20 + scrollbarWidth) + 'px'
		}
		const frame = requestAnimationFrame(updateHeaderPadding)
		window.addEventListener('resize', updateHeaderPadding, {
			passive: true,
			signal,
		})

		const imgObserver = ui.createTrackImageObserver(tracksContainer, 32)
		for (const img of shadowRoot.querySelectorAll<HTMLImageElement>(
			'img[data-track-uri]'
		)) {
			if (img.style.opacity === '0') imgObserver.observe(img)
		}

		const updateActionState = () => {
			const count = selectedSet.size
			const remainingCount = allTracks.length - count
			selectAllCheckbox.checked = count === unavailableRows.length && count > 0
			selectAllCheckbox.indeterminate =
				count > 0 && count < unavailableRows.length
			actionBtn.disabled =
				count === 0 || (!canModifyDirectly && remainingCount === 0)
			if (createCopyBtn) {
				createCopyBtn.disabled = count === 0 || remainingCount === 0
				createCopyBtn.textContent = 'Create Clean Copy (' + remainingCount + ')'
			}
			auditBackupController.updateSelectedCount(count)
			actionBtn.textContent = isLikedSongs
				? 'Unlike Selected (' + count + ')'
				: canEditPlaylist
					? 'Remove Selected (' + count + ')'
					: 'Create Clean Copy (' + remainingCount + ')'
		}

		selectAllCheckbox.addEventListener(
			'change',
			() => {
				rowMenu.close()
				auditBackupController.close()
				const { checked } = selectAllCheckbox
				selectedSet.clear()
				if (checked) {
					for (const index of unavailableRows.keys()) selectedSet.add(index)
				}
				for (const checkbox of shadowRoot.querySelectorAll<HTMLInputElement>(
					'.row-select'
				)) {
					checkbox.checked = checked
				}
				updateActionState()
			},
			{ signal }
		)
		tracksContainer.addEventListener(
			'change',
			(event) => {
				const checkbox = event.target
				if (
					!(checkbox instanceof HTMLInputElement) ||
					!checkbox.classList.contains('row-select')
				) {
					return
				}
				const index = Number(checkbox.dataset.index)
				if (!unavailableRows[index]) return
				if (checkbox.checked) selectedSet.add(index)
				else selectedSet.delete(index)
				updateActionState()
			},
			{ signal }
		)
		tracksContainer.addEventListener(
			'scroll',
			() => {
				rowMenu.close()
				auditBackupController.close()
			},
			{ passive: true, signal }
		)
		tracksContainer.addEventListener(
			'click',
			(event) => {
				auditBackupController.close()
				const rowMenuBtn = (event.target as Element).closest<HTMLElement>(
					'.row-menu-btn'
				)
				if (rowMenuBtn) rowMenu.open(rowMenuBtn)
				else rowMenu.close()
			},
			{ signal }
		)
		signal.addEventListener(
			'abort',
			() => {
				rowMenu.close()
				imgObserver.disconnect()
				cancelAnimationFrame(frame)
			},
			{ once: true }
		)
		updateActionState()
	})
}
