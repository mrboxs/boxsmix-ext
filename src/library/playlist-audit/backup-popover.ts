import { createPlaylistIconSvg, copyIconSVG, saveIconSVG } from '../icons.ts'
import { getTrackDisplayInfo } from '../track-details.ts'
import { auditLabels, auditTrackLabel, createAuditBackup } from './actions.ts'
import type { AuditModalDependencies } from './dependencies.ts'
import { requireElement } from './modal-shell.ts'
import type { AuditMode, AuditTrack } from './types.ts'

export const SP_AUDIT_POPOVER_CSS = `
  .sp-audit-popover-wrapper { position: relative; display: inline-flex; }
  .sp-audit-popover-menu { position: absolute; bottom: calc(100% + 10px); left: 0; background: #282828; border: 1px solid #383838; border-radius: 8px; padding: 6px; box-shadow: 0 12px 32px rgba(0,0,0,0.7); display: none; flex-direction: column; min-width: 290px; z-index: 9999; backdrop-filter: blur(12px); }
  .sp-audit-popover-menu.is-open { display: flex; }
  .sp-audit-popover-item { background: transparent; border: none; border-radius: 6px; padding: 8px 10px; text-align: left; cursor: pointer; display: flex; align-items: flex-start; gap: 10px; transition: background-color 0.15s; width: 100%; box-sizing: border-box; }
  .sp-audit-popover-item:hover { background-color: rgba(255,255,255,0.08); }
  .sp-audit-popover-icon { width: 16px; height: 16px; flex-shrink: 0; margin-top: 2px; color: #1ed760; display: flex; align-items: center; justify-content: center; }
  .sp-audit-popover-icon svg { width: 16px; height: 16px; }
  .sp-audit-popover-icon svg:not([fill="none"]) { fill: currentColor; }
  .sp-audit-popover-text { display: flex; flex-direction: column; min-width: 0; }
  .sp-audit-popover-title { color: #ffffff; font-size: 13px; font-weight: 500; }
  .sp-audit-popover-desc { color: #a0a0a0; font-size: 11px; margin-top: 2px; line-height: 1.3; }
`

export function renderAuditPopoverHtml({
	itemTypeTitle,
	itemTypeLower,
	btnClass,
}: {
	itemTypeTitle: string
	itemTypeLower: string
	btnClass: string
}) {
	return `
    <div class="sp-audit-popover-wrapper">
      <button id="backupExportBtn" class="${btnClass}" style="display: flex; align-items: center; gap: 6px;">
        <span id="backupExportLabel">Backup &amp; Export</span>
        <span id="backupExportCaret" style="font-size: 9px; transition: transform 0.2s ease;">▼</span>
      </button>
      <div id="backupExportMenu" class="sp-audit-popover-menu">
        <button id="menuBackupBtn" class="sp-audit-popover-item">
          <span class="sp-audit-popover-icon">${createPlaylistIconSvg}</span>
          <div class="sp-audit-popover-text">
            <span class="sp-audit-popover-title">Backup ${itemTypeTitle} as Playlist</span>
            <span class="sp-audit-popover-desc" id="menuBackupDesc">Save selected ${itemTypeLower} into a new playlist</span>
          </div>
        </button>
        <button id="menuCopyBtn" class="sp-audit-popover-item">
          <span class="sp-audit-popover-icon">${copyIconSVG}</span>
          <div class="sp-audit-popover-text">
            <span class="sp-audit-popover-title">Copy Tracklist Text</span>
            <span class="sp-audit-popover-desc">Copy names, artists, and Spotify links of selected tracks to clipboard</span>
          </div>
        </button>
        <button id="menuExportBtn" class="sp-audit-popover-item">
          <span class="sp-audit-popover-icon">${saveIconSVG}</span>
          <div class="sp-audit-popover-text">
            <span class="sp-audit-popover-title">Export JSON Data</span>
            <span class="sp-audit-popover-desc">Download ${itemTypeLower} metadata as a JSON file</span>
          </div>
        </button>
      </div>
    </div>
  `
}

export function createAuditBackupExportController(
	{
		shadowRoot,
		sourceName,
		mode,
		getSelectedTracks,
		closeRowMenu,
		signal,
	}: {
		shadowRoot: ShadowRoot
		sourceName: string
		mode: AuditMode
		getSelectedTracks: () => Array<AuditTrack>
		closeRowMenu: () => void
		signal: AbortSignal
	},
	{ trackDisplay, playlists, ui }: AuditModalDependencies
) {
	const { itemTypeName } = auditLabels[mode]
	const itemType = itemTypeName.toLowerCase()
	const button = requireElement<HTMLButtonElement>(
		shadowRoot,
		'#backupExportBtn'
	)
	const label = requireElement(shadowRoot, '#backupExportLabel')
	const caret = requireElement(shadowRoot, '#backupExportCaret')
	const menu = requireElement(shadowRoot, '#backupExportMenu')
	const description = requireElement(shadowRoot, '#menuBackupDesc')
	let resetTimer: ReturnType<typeof setTimeout> | undefined

	const isOpen = () => menu.classList.contains('is-open')
	const close = () => {
		if (!isOpen()) return
		menu.classList.remove('is-open')
		button.classList.remove('is-active')
		caret.style.transform = 'rotate(0deg)'
	}
	button.addEventListener(
		'click',
		(event) => {
			event.stopPropagation()
			closeRowMenu()
			if (isOpen()) close()
			else {
				menu.classList.add('is-open')
				button.classList.add('is-active')
				caret.style.transform = 'rotate(180deg)'
			}
		},
		{ signal }
	)

	const resetButton = (count: number) => {
		clearTimeout(resetTimer)
		resetTimer = undefined
		if (label.textContent !== 'Saved ✓') return
		label.textContent = 'Backup & Export'
		caret.style.display = ''
		button.disabled = count === 0
	}
	const updateSelectedCount = (count: number) => {
		resetButton(count)
		button.disabled = count === 0 || label.textContent === 'Saving...'
		description.textContent = `Save ${count} selected ${auditTrackLabel(mode, count)} into a new playlist`
	}

	requireElement(shadowRoot, '#menuCopyBtn').addEventListener(
		'click',
		() => {
			close()
			const tracks = getSelectedTracks()
			if (tracks.length === 0) return
			const list = tracks
				.map((track, index) => {
					const { title, artist, album, trackLink, uri } = getTrackDisplayInfo(
						track,
						trackDisplay
					)
					return `${index + 1}. ${title} - ${artist} - ${album} - (${trackLink || uri})`
				})
				.join('\n')
			void navigator.clipboard.writeText(list).then(() => {
				ui.showNotification(`Copied selected ${itemType} to clipboard!`)
			})
		},
		{ signal }
	)

	requireElement(shadowRoot, '#menuExportBtn').addEventListener(
		'click',
		() => {
			close()
			const tracks = getSelectedTracks()
			if (tracks.length === 0) return
			const data = tracks.map((track) => {
				const { title, artist, album, uri, isrc, durationMs } =
					getTrackDisplayInfo(track, trackDisplay)
				return {
					title,
					artist,
					album,
					uri,
					...(isrc ? { isrc } : {}),
					durationMs,
				}
			})
			const filename = `boxsmix_${mode}_${sourceName.toLowerCase().replace(/[^a-z0-9]/g, '_')}.json`
			void ui.exportJsonFile(data, filename)
		},
		{ signal }
	)

	const backup = async () => {
		close()
		const tracks = getSelectedTracks()
		if (tracks.length === 0) return
		button.disabled = true
		label.textContent = 'Saving...'
		caret.style.display = 'none'
		try {
			const name = await createAuditBackup(
				tracks.map(({ uri }) => uri),
				sourceName,
				mode,
				playlists
			)
			ui.showNotification(
				`Created playlist "${name}" with ${tracks.length} tracks.`
			)
			if (signal.aborted) return
			label.textContent = 'Saved ✓'
			resetTimer = setTimeout(
				() => resetButton(getSelectedTracks().length),
				2500
			)
		} catch (error) {
			console.error('[BoxsMix] Backup playlist creation failed:', error)
			ui.showNotification('Failed to create backup playlist.', true)
			if (signal.aborted) return
			label.textContent = 'Backup & Export'
			caret.style.display = ''
			button.disabled = getSelectedTracks().length === 0
		}
	}
	requireElement(shadowRoot, '#menuBackupBtn').addEventListener(
		'click',
		() => {
			void backup()
		},
		{ signal }
	)
	signal.addEventListener(
		'abort',
		() => {
			close()
			clearTimeout(resetTimer)
		},
		{ once: true }
	)

	return { close, isOpen, resetButton, updateSelectedCount }
}
