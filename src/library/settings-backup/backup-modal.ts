import { closeModalIcon20Svg, loadIconSVG, saveIconSVG } from '../icons.ts'
import type { BoxsmixBackup, SettingsBackup } from './backup.ts'
import {
	bindOverlayClose,
	removeSettingsOverlay,
	requireControl,
} from './dialog-dom.ts'
import type { SettingsOverlay } from './dialog-dom.ts'

type BackupModalDependencies = {
	getBackup: () => SettingsBackup
	exportJsonFile: (
		data: BoxsmixBackup,
		fileName: string,
		successNotification: string
	) => Promise<void>
	notify: (text: string, isError: boolean) => void
}

export function showBackupRestoreModal({
	getBackup,
	exportJsonFile,
	notify,
}: BackupModalDependencies) {
	removeSettingsOverlay('boxsmix-backup-restore-overlay')
	const overlay: SettingsOverlay = document.createElement('div')
	overlay.id = 'boxsmix-backup-restore-overlay'
	overlay.className = 'boxsmix-font-scope'
	overlay.style.cssText = `
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background-color: rgba(0, 0, 0, 0.7); z-index: 2010;
      display: flex; justify-content: center; align-items: center;
      backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);
      opacity: 0; transition: opacity 0.2s ease;
    `

	const modalContainer = document.createElement('div')
	modalContainer.className =
		'boxsmix-backup-restore-modal boxsmix-modal-container boxsmix-font-scope'
	modalContainer.style.cssText = `
      box-sizing: border-box !important;
      position: relative !important;
      width: min(480px, 92vw) !important;
      max-width: 480px !important;
      min-width: min(320px, 92vw) !important;
      min-height: 0 !important;
      max-height: 90vh !important;
      flex-shrink: 0 !important;
      border-radius: 30px;
      overflow: hidden;
      background-color: #181818 !important;
      color: var(--spice-text, #ffffff);
      border: 2px solid #282828;
      display: flex;
      flex-direction: column;
      box-shadow: 0 16px 48px rgba(0,0,0,0.6);
    `

	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

	shadowRoot.innerHTML = `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
        *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        .sp-br-header { padding: 26px 32px 16px !important; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #282828; flex-shrink: 0; }
        .sp-br-title { margin: 0; font-size: 24px; font-weight: 700; color: #ffffff; }
        .sp-br-close-btn { background: transparent; border: none; color: #b3b3b3; cursor: pointer; padding: 0; display: flex; align-items: center; transition: color 0.2s ease; }
        .sp-br-close-btn:hover { color: #ffffff; }
        .sp-br-body { padding: 18px 32px 20px !important; flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; scrollbar-width: thin; scrollbar-color: #333333 #181818; }
        .sp-br-subtitle { color: #b3b3b3; font-size: 13.5px; line-height: 1.45; margin: 0 0 8px 0; }
        .sp-br-row { display: flex; justify-content: space-between; align-items: center; padding: 10px 0; border-bottom: 1px solid rgba(255,255,255,0.06); gap: 16px; }
        .sp-br-row:last-child { border-bottom: none; }
        .sp-br-row-info { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
        .sp-br-row-title { color: #ffffff; font-size: 15px; font-weight: 550; display: flex; align-items: center; gap: 8px; }
        .sp-br-badge { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; padding: 2px 6px; border-radius: 6px; background: rgba(30, 215, 96, 0.15); color: #1ed760; }
        .sp-br-row-desc { color: #9e9e9e; font-size: 12.5px; line-height: 1.35; }
        .sp-br-switch { position: relative; display: inline-block; width: 40px; height: 24px; flex-shrink: 0; }
        .sp-br-switch input { opacity: 0; width: 0; height: 0; }
        .sp-br-slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #484848; border-radius: 24px; transition: 0.2s; }
        .sp-br-slider:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 3px; background-color: white; border-radius: 50%; transition: 0.2s; }
        .sp-br-switch input:checked + .sp-br-slider { background-color: #1DB954; }
        .sp-br-switch input:checked + .sp-br-slider:before { transform: translateX(16px); }
        .sp-br-switch input:disabled + .sp-br-slider { opacity: 0.55; cursor: not-allowed; }
        .sp-br-footer { padding: 16px 32px 22px !important; border-top: 1px solid #282828; display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 10px; flex-shrink: 0; background: #181818; }
        .sp-br-btn { padding: 9px 18px; border-radius: 20px; border: none; cursor: pointer; font-weight: 600; font-size: 13px; text-transform: uppercase; display: inline-flex; align-items: center; gap: 8px; transition: background-color 0.2s ease, transform 0.1s ease, opacity 0.2s ease; }
        .sp-br-btn:active { transform: scale(0.97); }
        .sp-br-btn:disabled { opacity: 0.5; cursor: not-allowed; }
        .sp-br-btn svg { width: 16px; height: 16px; flex-shrink: 0; }
        .sp-br-btn-secondary { background-color: #333333; color: #ffffff; }
        .sp-br-btn-secondary:hover:not(:disabled) { background-color: #444444; }
        .sp-br-btn-primary { background-color: #1ED760; color: #000000; }
        .sp-br-btn-primary:hover:not(:disabled) { background-color: #3BE377; }
        .sp-br-btn-primary svg path { fill: #000000; }
      </style>
      <div class="sp-br-header">
        <h2 class="sp-br-title">Backup &amp; Restore</h2>
        <button class="sp-br-close-btn" id="sp-br-close" aria-label="Close">${closeModalIcon20Svg}</button>
      </div>
      <div class="sp-br-body">
        <p class="sp-br-subtitle">Select which categories to include when exporting to a backup file or restoring from one.</p>
        <div class="sp-br-row">
          <div class="sp-br-row-info">
            <div class="sp-br-row-title">Core Settings &amp; Preferences <span class="sp-br-badge">Always On</span></div>
            <div class="sp-br-row-desc">Sorting behaviors, extra columns, UI toggles, context menus, filter settings, and Genre Blacklist rules.</div>
          </div>
          <label class="sp-br-switch">
            <input type="checkbox" checked disabled>
            <span class="sp-br-slider"></span>
          </label>
        </div>
        <div class="sp-br-row">
          <div class="sp-br-row-info">
            <div class="sp-br-row-title">Presets, Overrides &amp; Appearance</div>
            <div class="sp-br-row-desc">Custom Filter presets, keyword groups, and Dedicated Playlist card appearance and covers.</div>
          </div>
          <label class="sp-br-switch">
            <input type="checkbox" id="sp-br-presets" checked>
            <span class="sp-br-slider"></span>
          </label>
        </div>
        <div class="sp-br-row">
          <div class="sp-br-row-info">
            <div class="sp-br-row-title">Chat Display Name</div>
            <div class="sp-br-row-desc">Uncheck if sharing your backup publicly.</div>
          </div>
          <label class="sp-br-switch">
            <input type="checkbox" id="sp-br-credentials" aria-label="Include chat display name" checked>
            <span class="sp-br-slider"></span>
          </label>
        </div>
        <div class="sp-br-row">
          <div class="sp-br-row-info">
            <div class="sp-br-row-title">Dynamic Jobs &amp; Playlist Links</div>
            <div class="sp-br-row-desc">Dynamic Playlist jobs &amp; schedules, Dedicated Playlist links, and Artist Discography playlist mappings.</div>
          </div>
          <label class="sp-br-switch">
            <input type="checkbox" id="sp-br-jobs" checked>
            <span class="sp-br-slider"></span>
          </label>
        </div>
        <div class="sp-br-row">
          <div class="sp-br-row-info">
            <div class="sp-br-row-title">Recent Activity &amp; Rolling History</div>
            <div class="sp-br-row-desc">Dynamic Playlist anti-repeat track history and Random Genre Explorer history.</div>
          </div>
          <label class="sp-br-switch">
            <input type="checkbox" id="sp-br-history">
            <span class="sp-br-slider"></span>
          </label>
        </div>
      </div>
      <div class="sp-br-footer">
        <input type="file" id="sp-br-file-input" accept=".json,application/json" style="display: none;">
        <button id="sp-br-import-btn" class="sp-br-btn sp-br-btn-secondary">
          ${loadIconSVG}
          <span>Import Backup</span>
        </button>
        <button id="sp-br-export-btn" class="sp-br-btn sp-br-btn-primary">
          ${saveIconSVG}
          <span>Export Backup</span>
        </button>
      </div>
    `

	document.body.appendChild(overlay)
	overlay.appendChild(modalContainer)

	const { close, signal } = bindOverlayClose(
		overlay,
		requireControl(shadowRoot, '#sp-br-close')
	)
	const presets = requireControl<HTMLInputElement>(shadowRoot, '#sp-br-presets')
	const credentials = requireControl<HTMLInputElement>(
		shadowRoot,
		'#sp-br-credentials'
	)
	const jobs = requireControl<HTMLInputElement>(shadowRoot, '#sp-br-jobs')
	const history = requireControl<HTMLInputElement>(shadowRoot, '#sp-br-history')
	const getSelectedOptions = () => ({
		includePresets: presets.checked,
		includeCredentials: credentials.checked,
		includeJobs: jobs.checked,
		includeHistory: history.checked,
	})

	const exportBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#sp-br-export-btn'
	)
	const importBtn = requireControl<HTMLButtonElement>(
		shadowRoot,
		'#sp-br-import-btn'
	)
	const fileInput = requireControl<HTMLInputElement>(
		shadowRoot,
		'#sp-br-file-input'
	)

	async function exportBackup() {
		exportBtn.disabled = true
		try {
			const payload = await getBackup().exportAllSettings(getSelectedOptions())
			const dateStr = new Date().toISOString().slice(0, 10)
			await exportJsonFile(
				payload,
				`boxsmix-settings-${dateStr}.json`,
				'Settings backup exported successfully!'
			)
		} catch (error) {
			console.error('[BoxsMix] Export settings failed:', error)
			notify('Failed to export settings backup.', true)
		} finally {
			exportBtn.disabled = false
		}
	}

	async function importBackup(file: File) {
		importBtn.disabled = true
		exportBtn.disabled = true
		try {
			const parsed: unknown = JSON.parse(await file.text())
			const options = getSelectedOptions()
			close()
			await getBackup().importAllSettings(parsed, options)
		} catch (error) {
			console.error('[BoxsMix] Import settings failed:', error)
			notify(
				(error instanceof Error && error.message) ||
					'Invalid settings backup file.',
				true
			)
		} finally {
			importBtn.disabled = false
			exportBtn.disabled = false
		}
	}

	exportBtn.addEventListener(
		'click',
		() => {
			void exportBackup()
		},
		{ signal }
	)
	importBtn.addEventListener(
		'click',
		() => {
			fileInput.value = ''
			fileInput.click()
		},
		{ signal }
	)
	fileInput.addEventListener(
		'change',
		() => {
			const file = fileInput.files?.[0]
			if (file) void importBackup(file)
		},
		{ signal }
	)
}
