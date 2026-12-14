import boxsmixPackage from '../../../package.json' with { type: 'json' }
import { isRecord } from '../../spotify/storage.ts'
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
const cdn =
	/^https:\/\/cdn\.jsdelivr\.(?:net|xyz)\/gh\/mrboxs\/boxsmix-ext@master\/dist\/boxsmix\.js(?:\?|$)/i.test(
		source
	)
		? source.split('?')[0]
		: undefined

export function readRelease(data: unknown, installed: string) {
	if (
		!isRecord(data) ||
		typeof data.tag_name !== 'string' ||
		data.draft ||
		data.prerelease
	) {
		return
	}
	const version = /^v?(\d+\.\d+\.\d+)$/.exec(data.tag_name)?.[1]
	if (!version) return
	const asset: unknown = Array.isArray(data.assets)
		? data.assets.find(
				(item: unknown) =>
					isRecord(item) &&
					item.name === 'boxsmix.js' &&
					item.state === 'uploaded'
			)
		: undefined
	const digest =
		isRecord(asset) && typeof asset.digest === 'string'
			? /^sha256:([a-f0-9]{64})$/.exec(asset.digest)?.[1]
			: undefined
	return {
		tag: data.tag_name,
		version,
		available: version.localeCompare(installed, 'en', { numeric: true }) > 0,
		download: !!asset,
		digest,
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

export function createUpdateCenter() {
	const changes = new EventTarget()
	let latest: ReturnType<typeof readRelease>
	let pending: Promise<typeof latest> | undefined
	let started = false

	function check() {
		pending ??= request(
			`https://api.github.com/repos/${repo}/releases/latest`,
			{ cache: 'no-store', signal: AbortSignal.timeout(10000) }
		)
			.then(async (response) =>
				response.ok
					? readRelease(await response.json(), boxsmixPackage.version)
					: undefined
			)
			.catch(() => undefined)
			.then((release) => {
				if (release) latest = release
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
		async function refresh(
			target?: NonNullable<ReturnType<typeof readRelease>>
		) {
			retry.disabled = true
			download.hidden = reload.hidden = true
			notes.href = releaseUrl
			help.textContent = ''
			if (!target) status.textContent = 'Checking GitHub Releases…'
			try {
				const release = target ?? (await check())
				if (closed()) return
				if (!release) {
					status.textContent = 'Could not check for updates. Try again later.'
					return
				}
				notes.href = `${github}/releases/tag/${release.tag}`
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
				if (closed()) return
				if (target && ready) return window.location.reload()
				reload.onclick = () => void refresh(release)
				reload.hidden = !ready
				help.textContent = ready
					? 'Marketplace has the verified release. Reloading interrupts playback.'
					: 'Could not verify the Marketplace copy. It follows master and may differ from the stable release between releases. Check again later.'
			} finally {
				retry.disabled = false
			}
		}
		retry.onclick = () => void refresh()
		void refresh()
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
