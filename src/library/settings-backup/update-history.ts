import boxsmixPackage from '../../../package.json' with { type: 'json' }
import { updateCommits } from '../../../shared/api/updates.ts'
import { requestUpdate } from './update-feed.ts'
import { closeModalIcon20Svg } from '../icons.ts'
import {
	bindOverlayClose,
	removeSettingsOverlay,
	requireControl,
} from './dialog-dom.ts'
import { escapeHtml } from '../ui/text.ts'
import { createUpdateCenter } from './update-center.ts'

type UpdateCommit = NonNullable<ReturnType<typeof updateCommits>>[number]

function createUpdateHistory() {
	const center = createUpdateCenter()
	let cachedCommits: Array<UpdateCommit> | null = null
	let lastCommitFetch = 0

	async function show(view: 'center' | 'history' = 'center') {
		removeSettingsOverlay('boxsmix-update-history-overlay')

		const dialogTitle = view === 'history' ? 'Update History' : 'Update Center'
		const overlay = document.createElement('dialog')
		overlay.setAttribute('aria-label', dialogTitle)
		overlay.id = 'boxsmix-update-history-overlay'
		overlay.className = 'boxsmix-font-scope'
		overlay.style.cssText = `
          margin: 0; padding: 0; border: none; max-width: none; max-height: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%;
          background-color: rgba(0, 0, 0, 0.7); z-index: 3000;
          display: flex; justify-content: center; align-items: center;
          backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);
          opacity: 0; transition: opacity 0.2s ease;
      `

		const modalContainer = document.createElement('div')
		modalContainer.className =
			'boxsmix-update-history-modal boxsmix-modal-container boxsmix-font-scope'
		modalContainer.style.cssText = `
          box-sizing: border-box !important;
          position: relative !important;
          width: min(670px, 92vw) !important;
          max-width: 670px !important;
          min-width: min(320px, 92vw) !important;
          min-height: 0 !important;
          height: 75vh;
          flex-shrink: 0 !important;
          border-radius: 24px;
          overflow: hidden;
          background-color: #181818 !important;
          color: var(--spice-text, #ffffff);
          border: 1px solid #282828;
          display: flex;
          flex-direction: column;
          box-shadow: 0 10px 40px rgba(0,0,0,0.5);
      `

		const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

		shadowRoot.innerHTML = `
          <style>
              :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
              *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
              .uh-header { padding: 24px 32px 16px; border-bottom: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; flex-shrink: 0; }
              .uh-title { font-size: 24px; font-weight: 700; color: white; margin: 0; }
              .uh-subtitle { font-size: 13px; color: #1ed760; font-weight: 600; margin-left: 10px; background: rgba(30,215,96,0.1); padding: 2px 8px; border-radius: 12px; }
              .uh-close-btn { background: transparent; border: none; color: #b3b3b3; cursor: pointer; display: flex; align-items: center; padding: 0; transition: color 0.2s; }
              .uh-close-btn:hover { color: #ffffff; }
              .uh-body { padding: 0 32px 24px; flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #555 transparent; }
              .uh-body::-webkit-scrollbar { width: 8px; }
              .uh-body::-webkit-scrollbar-thumb { background-color: #555; border-radius: 4px; border: 2px solid #181818; }
              .uh-update-banner { display:grid; gap:12px; padding:18px 0; border-bottom:1px solid #333; color:#ccc; font-size:14px; line-height:1.5; }
              .uh-update-banner strong { color:white; font-size:16px; }
              .uh-actions { display:flex; align-items:center; flex-wrap:wrap; gap:12px; }
              .uh-update-banner a { color:#1ed760; }
              .uh-actions button { background:transparent; color:white; font-weight:600; border:1px solid #888; border-radius:24px; padding:7px 15px; cursor:pointer; }
              .uh-actions button:disabled { opacity:.55; cursor:wait; }
              .uh-actions #reload-release { background:#1ed760; color:black; border-color:transparent; }
              #release-help:empty { display:none; }
              .uh-update-banner code { font-family:monospace; color:white; }
              .timeline-container { position: relative; padding-left: 20px; border-left: 2px solid #333; margin-top: 10px; margin-left: 10px; padding-bottom: 20px; }
              .commit-item { position: relative; margin-bottom: 30px; }
              .commit-item::before { content: ''; position: absolute; left: -27px; top: 4px; width: 12px; height: 12px; background: #555; border-radius: 50%; box-shadow: 0 0 0 4px #181818; transition: background 0.3s; }
              .commit-item:first-child::before { background: #1ed760; box-shadow: 0 0 0 4px #181818, 0 0 10px rgba(30,215,96,0.5); }
              .commit-item:hover::before { background: #1ed760; }
              .commit-header { display: flex; flex-direction: column; margin-bottom: 8px; }
              .commit-title { font-size: 16px; color: white; font-weight: 600; line-height: 1.3; }
              .commit-date { font-size: 12px; color: #888; margin-top: 4px; }
              .commit-body { font-size: 13.5px; color: #ccc; line-height: 1.6; margin: 0; padding-left: 16px; list-style-type: disc; }
              .commit-body li { margin-bottom: 4px; }
              .commit-footer { margin-top: 10px; }
              .commit-hash { font-family: monospace; font-size: 11px; background: #282828; padding: 3px 8px; border-radius: 6px; color: #1ed760 !important; text-decoration: none; border: 1px solid #333; transition: all 0.2s; }
              .commit-hash:hover { background: #333; border-color: #1ed760; }
              .loader-container { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 16px; color: #888; }
              .loader { border: 3px solid rgba(255,255,255,0.1); border-radius: 50%; border-top: 3px solid #1ed760; width: 30px; height: 30px; animation: spin 1s linear infinite; }
              @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
          </style>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div class="uh-header">
              <div style="display: flex; align-items: center;">
                  <h2 class="uh-title">${dialogTitle}</h2>
                  <span class="uh-subtitle">v${boxsmixPackage.version}</span>
              </div>
              <button class="uh-close-btn" id="closeUhModalX" aria-label="Close">
                  ${closeModalIcon20Svg}
              </button>
          </div>

\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div class="uh-body">
              <div id="uh-banner-container"></div>
              <h3>Recent Marketplace releases</h3>
              <div id="uh-body-content">
              <div class="loader-container">
                  <div class="loader"></div>
                  <span>Loading releases…</span>
              </div>
              </div>
          </div>
      `

		document.body.appendChild(overlay)
		overlay.appendChild(modalContainer)

		overlay.showModal()
		const { signal, close } = bindOverlayClose(
			overlay,
			requireControl(shadowRoot, '#closeUhModalX')
		)
		overlay.addEventListener('cancel', close, { signal })
		signal.addEventListener('abort', () => overlay.close(), { once: true })
		const bodyContent = requireControl(shadowRoot, '#uh-body-content')
		const bannerContainer = requireControl<HTMLElement>(
			shadowRoot,
			'#uh-banner-container'
		)

		let serverTimeOffset = 0

		const getTimeAgo = (dateString: string) => {
			const trueNow = Date.now() + serverTimeOffset
			const diffMs = Math.max(0, trueNow - new Date(dateString).getTime())
			const diffHour = Math.floor(diffMs / (1000 * 60 * 60))
			const diffDay = Math.floor(diffHour / 24)

			if (diffHour < 1) {
				const diffMin = Math.floor(diffMs / (1000 * 60))
				return diffMin <= 1 ? 'Just now' : `${diffMin} mins ago`
			}
			if (diffHour < 48) {
				return diffHour === 1 ? '1 hour ago' : `${diffHour} hours ago`
			}
			return `${diffDay} days ago`
		}

		if (view === 'center') center.mount(bannerContainer, signal)

		const renderCommits = (commits: Array<UpdateCommit> | null) => {
			if (!commits || commits.length === 0) {
				bodyContent.innerHTML = `<div class="loader-container"><span>No recent updates found.</span></div>`
				return
			}

			let html = '<div class="timeline-container">'

			const formatText = (text: string) => {
				return escapeHtml(text, '').replace(
					/(^|[\s([])#(\d+)\b/g,
					'$1<a href="https://github.com/mrboxs/boxsmix-ext/issues/$2" target="_blank" style="color: #1ed760; text-decoration: none;" onmouseover="this.style.textDecoration=\'underline\'" onmouseout="this.style.textDecoration=\'none\'">#$2</a>'
				)
			}

			commits.forEach((c) => {
				const lines = c.commit.message
					.split('\n')
					.map((l) => l.trim())
					.filter((l) => l)
				const title = formatText(lines[0] || 'Update')
				const bodyLines = lines
					.slice(1)
					.map((l) => {
						return formatText(l.replace(/^[-*]\s*/, '').trim())
					})
					.filter((l) => l)

				const timeAgo = getTimeAgo(c.commit.author.date)

				html += `
                  <div class="commit-item">
                      <div class="commit-header">
                          <span class="commit-title">${title}</span>
                          <span class="commit-date">${timeAgo}</span>
                      </div>
                      ${
												bodyLines.length > 0
													? `
                      <ul class="commit-body">
                          ${bodyLines.map((line) => `<li>${line}</li>`).join('')}
                      </ul>
                      `
													: ''
											}
                      <div class="commit-footer">
                          <a href="https://github.com/mrboxs/boxsmix-ext/commit/${c.sha}" target="_blank" class="commit-hash" title="View commit on GitHub">${c.sha.substring(0, 7)}</a>
                      </div>
                  </div>
              `
			})

			html += '</div>'

			html += `
              <div style="text-align: center; margin-top: 20px; padding-top: 20px; border-top: 1px solid #333;">
                  <a href="https://github.com/mrboxs/boxsmix-ext/commits/marketplace/dist/boxsmix.js" target="_blank" style="color: #b3b3b3; font-size: 13px; text-decoration: none; transition: color 0.2s;" onmouseover="this.style.color='white'" onmouseout="this.style.color='#b3b3b3'">
                      View full history on GitHub ↗
                  </a>
              </div>
          `

			bodyContent.innerHTML = html
		}

		const now = Date.now()

		if (cachedCommits && now - lastCommitFetch < 5 * 60 * 1000) {
			renderCommits(cachedCommits)
		} else {
			try {
				const response = await requestUpdate('history')
				if (!response.ok) throw new Error('Failed to fetch')

				const serverDateStr = response.headers.get('Date')
				if (serverDateStr) {
					const serverTime = new Date(serverDateStr).getTime()
					serverTimeOffset = serverTime - Date.now()
				}

				const data = updateCommits(await response.json())
				if (!data) throw new Error('Invalid history')
				const stale = response.headers.has('X-Boxsmix-Stale')
				// The Worker controls freshness for shared results.
				cachedCommits =
					response.url.startsWith('https://api.github.com/') && !stale
						? data
						: null
				lastCommitFetch = now
				if (signal.aborted || !overlay.isConnected) return
				renderCommits(data)
				if (stale) {
					bodyContent.prepend(
						'Showing cached releases. Check again later for updates.'
					)
				}
			} catch (error) {
				console.error('Failed to fetch update history:', error)
				if (signal.aborted || !overlay.isConnected) return
				bodyContent.innerHTML = `
                  <div class="loader-container">
                      <span style="color: #f15e6c;">Failed to load update history.</span>
                      <a href="https://github.com/mrboxs/boxsmix-ext/commits/marketplace/dist/boxsmix.js" target="_blank" style="color: #1ed760; text-decoration: none;">View on GitHub instead</a>
                  </div>
              `
			}
		}
	}

	return {
		get availableVersion() {
			return center.availableVersion
		},
		load: center.start,
		bind: center.bind,
		show,
	}
}

export const updateHistory = createUpdateHistory()
