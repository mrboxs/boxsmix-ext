import boxsmixPackage from '../../../package.json' with { type: 'json' }
import { stableRelease } from '../../../shared/api/updates.ts'
import { requestUpdate } from './update-feed.ts'
import { request } from '../effects.ts'
import { requireControl } from './dialog-dom.ts'

const repo = 'mrboxs/boxsmix-ext'
const github = `https://github.com/${repo}`
const releaseUrl = `${github}/releases/latest`
const interval = 6 * 60 * 60 * 1000

// Capture the injecting script before Spotify finishes initializing.
const source =
	typeof document === 'undefined'
		? ''
		: (document.currentScript?.getAttribute('src') ?? '')

function marketplaceCdn(script: string) {
	// Legacy installs load the same release through a small script on master.
	// Verify the bundle on the host used by Marketplace, never the forwarding script.
	const match =
		/^https:\/\/(cdn\.jsdelivr\.(?:net|xyz))\/gh\/mrboxs\/boxsmix-ext@(?:marketplace|master)\/dist\/boxsmix\.js(?:\?|$)/i.exec(
			script
		)
	if (match) {
		return `https://${match[1]}/gh/mrboxs/boxsmix-ext@marketplace/dist/boxsmix.js`
	}
}

export function readRelease(data: unknown, installed: string, stale = false) {
	const release = stableRelease(data)
	if (!release) return
	const version = release.tag_name.replace(/^v/, '')
	return {
		tag: release.tag_name,
		version,
		stale,
		available:
			!stale && version.localeCompare(installed, 'en', { numeric: true }) > 0,
		download: release.assets.length > 0,
		digest: release.assets[0]?.digest?.slice(7),
	}
}

async function verified(url: string, digest: string, signal: AbortSignal) {
	const response = await request(`${url}?time=${Date.now()}`, {
		cache: 'no-store',
		signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
	})
	if (!response.ok) return false
	const hash = await crypto.subtle.digest(
		'SHA-256',
		await response.arrayBuffer()
	)
	return (
		Array.from(new Uint8Array(hash), (byte) =>
			byte.toString(16).padStart(2, '0')
		).join('') === digest
	)
}

export function createUpdateCenter(script = source) {
	const cdn = marketplaceCdn(script)
	const changes = new EventTarget()
	let latest: ReturnType<typeof readRelease>
	let pending: Promise<typeof latest> | undefined
	let started = false

	function check() {
		pending ??= requestUpdate('latest')
			.then(async (response) =>
				response.ok
					? readRelease(
							await response.json(),
							boxsmixPackage.version,
							response.headers.has('X-Boxsmix-Stale')
						)
					: undefined
			)
			.catch(() => undefined)
			.then((release) => {
				latest = release
				pending = undefined
				changes.dispatchEvent(new Event('change'))
				return release
			})
		return pending
	}

	function mount(root: HTMLElement, signal: AbortSignal) {
		root.innerHTML = `<div class="uh-update-banner">
 <strong role="status"></strong>
 <div class="uh-actions">
 <button type="button" id="check-release">Check again</button>
 <a id="release-notes" href="${releaseUrl}" target="_blank" rel="noopener noreferrer">Release notes ↗</a>
 <a id="download-release" hidden target="_blank" rel="noopener noreferrer">Download boxsmix.js</a>
 <button type="button" id="reload-release" hidden>Reload Spotify</button>
 </div>
 <div id="release-help"></div>
 </div>`
		const closed = () => signal.aborted || !root.isConnected
		const status = requireControl(root, 'strong')
		const help = requireControl(root, '#release-help')
		const retry = requireControl<HTMLButtonElement>(root, '#check-release')
		const reload = requireControl<HTMLButtonElement>(root, '#reload-release')
		const notes = requireControl<HTMLAnchorElement>(root, '#release-notes')
		const download = requireControl<HTMLAnchorElement>(
			root,
			'#download-release'
		)
		let reloadTarget: typeof latest
		function resetActions() {
			retry.disabled = true
			download.hidden = reload.hidden = true
			notes.href = releaseUrl
			help.textContent = ''
		}
		function refresh(target?: typeof latest) {
			reloadTarget = target
			resetActions()
			status.textContent = 'Checking for updates…'
			void check()
		}
		async function render() {
			if (closed()) return
			const release = latest
			const target = reloadTarget
			reloadTarget = undefined
			resetActions()
			try {
				if (!release) {
					status.textContent = 'Could not check for updates. Try again later.'
					return
				}
				notes.href = `${github}/releases/tag/${release.tag}`
				if (release.stale) {
					status.textContent = `The last known release is v${release.version}. Check again later for the latest version.`
					return
				}
				if (!release.available) {
					status.textContent = 'You’re up to date.'
					return
				}
				status.textContent = `Boxsmix v${release.version} is available`
				if (!release.download) {
					help.textContent =
						'The release file is not available yet. Check again later.'
					return
				}
				if (!cdn) {
					download.href = `${github}/releases/download/${release.tag}/boxsmix.js`
					download.hidden = false
					help.innerHTML = `For a manual install, replace boxsmix.js in the Extensions folder and run <code>spicetify apply</code>. <a href="${github}#manual-installation" target="_blank" rel="noopener noreferrer">Install guide ↗</a>`
					return
				}
				help.textContent = 'Checking the Marketplace download…'
				const ready =
					release.digest &&
					(await verified(cdn, release.digest, signal).catch(() => false))
				if (closed() || release !== latest) return
				if (
					ready &&
					target?.tag === release.tag &&
					target.digest === release.digest
				) {
					return window.location.reload()
				}
				reload.onclick = () => refresh(release)
				reload.hidden = !ready
				help.textContent = ready
					? 'Marketplace has the verified release. Reloading interrupts playback.'
					: 'The Marketplace download could not be verified yet. Check again after the CDN refreshes.'
			} finally {
				if (release === latest) retry.disabled = false
			}
		}
		changes.addEventListener('change', () => void render(), { signal })
		retry.onclick = () => refresh()
		refresh()
	}

	return {
		get availableVersion() {
			return latest?.available ? latest.version : undefined
		},
		start(this: void) {
			if (started) return
			started = true
			void check()
			window.setInterval(() => void check(), interval)
		},
		bind(this: void, button: HTMLElement, signal: AbortSignal) {
			function render() {
				button.textContent = latest?.available
					? `Update to v${latest.version}`
					: `Update Center · v${boxsmixPackage.version}`
			}
			render()
			changes.addEventListener('change', render, { signal })
		},
		mount,
	}
}
