import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import {
	createUpdateCenter,
	readRelease,
} from '../../src/library/settings-backup/update-center.ts'

test('compares stable release numbers numerically and only trusts the uploaded Boxsmix asset', () => {
	const digest = 'ab'.repeat(32)
	const data = {
		tag_name: 'v0.1.10',
		assets: [
			{ name: 'other.js', state: 'uploaded' },
			{ name: 'boxsmix.js', state: 'uploaded', digest: 'sha256:' + digest },
		],
	}
	expect(readRelease(data, '0.1.9')).toMatchObject({
		available: true,
		download: true,
		digest,
	})
	expect(readRelease(data, '0.1.10')?.available).toBe(false)
	expect(readRelease(data, '0.2.0')?.available).toBe(false)
	expect(
		readRelease(
			{ ...data, assets: [{ name: 'boxsmix.js', state: 'open' }] },
			'0.1.9'
		)
	).toMatchObject({ download: false, digest: undefined })
	expect(readRelease({ ...data, prerelease: true }, '0.1.9')).toBeUndefined()
	expect(
		readRelease({ ...data, tag_name: 'v0.1.10-beta' }, '0.1.9')
	).toBeUndefined()
})

const legacy = new Script(
	readFileSync(new URL('../../dist/boxsmix.js', import.meta.url), 'utf8')
)
const base = 'https://cdn.jsdelivr.net/gh/mrboxs/boxsmix-ext'
const published = base + '@marketplace/dist/boxsmix.js'

afterEach(() => vi.unstubAllGlobals())

test.each(['net', 'xyz'])(
	'legacy installs load the release once on jsDelivr.%s',
	(tld) => {
		const scripts: Array<{ src: string }> = []
		const host = base.replace('.net', '.' + tld)
		const page = {
			window: {},
			document: {
				currentScript: { src: host + '@master/dist/boxsmix.js?time=1' },
				createElement: () => ({}),
				querySelector: () => scripts.at(0),
				head: { append: (script: { src: string }) => scripts.push(script) },
			},
		}
		legacy.runInNewContext(page)
		legacy.runInNewContext(page)
		expect(scripts).toHaveLength(1)
		expect(scripts[0].src.split('?')[0]).toBe(
			host + '@marketplace/dist/boxsmix.js'
		)
	}
)

test('the migration script does not start another copy on manual or already loaded installs', () => {
	const append = vi.fn()
	for (const src of [
		'extensions/boxsmix.js',
		published,
		base + '@master/dist/boxsmix.js',
	]) {
		legacy.runInNewContext({
			window: { __boxsmix: src.includes('@master') ? {} : undefined },
			console: { warn: vi.fn() },
			document: { currentScript: { src }, head: { append } },
		})
	}
	expect(append).not.toHaveBeenCalled()
})

function mountCenter(script: string) {
	const reload = { hidden: true, onclick: vi.fn() }
	const download = { hidden: true, href: '' }
	const retry = { disabled: true }
	const controls = new Map<string, object>([
		['#reload-release', reload],
		['#download-release', download],
		['#check-release', retry],
		['#release-notes', {}],
		['strong', {}],
		['#release-help', {}],
	])
	const root = {
		isConnected: true,
		querySelector: (id: string) => controls.get(id),
	} as unknown as HTMLElement
	createUpdateCenter(script).mount(root, new AbortController().signal)
	return { reload, download, retry }
}

const bundle = 'released Boxsmix'
function latestRelease() {
	return Response.json({
		tag_name: 'v99.0.0',
		assets: [
			{
				name: 'boxsmix.js',
				state: 'uploaded',
				digest: 'sha256:' + createHash('sha256').update(bundle).digest('hex'),
			},
		],
	})
}

test.each([
	published + '?time=1',
	base + '@master/dist/boxsmix.js',
	published.replace('.net', '.xyz'),
])(
	'verifies the distribution branch again on reload from %s',
	async (script) => {
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(latestRelease())
			.mockResolvedValueOnce(new Response(bundle))
			.mockResolvedValueOnce(latestRelease())
			.mockResolvedValueOnce(new Response('stale CDN copy'))
		vi.stubGlobal('fetch', fetcher)
		const reloadPage = vi.fn()
		vi.stubGlobal('window', { location: { reload: reloadPage } })
		const { reload, download, retry } = mountCenter(script)
		await vi.waitFor(() => expect(reload.hidden).toBe(false))
		expect(download.hidden).toBe(true)
		const expected = script.includes('.xyz')
			? published.replace('.net', '.xyz')
			: published
		expect(fetcher.mock.calls[1][0]).toEqual(
			expect.stringContaining(expected + '?time=')
		)
		reload.onclick()
		await vi.waitFor(() => expect(retry.disabled).toBe(false))
		expect(fetcher).toHaveBeenCalledTimes(4)
		expect(reload.hidden).toBe(true)
		expect(reloadPage).not.toHaveBeenCalled()
	}
)

test.each([
	'extensions/boxsmix.js',
	base + '@dev/dist/boxsmix.js',
	'https://example.org/boxsmix.js',
])('manual source %s uses the versioned GitHub download', async (script) => {
	const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(latestRelease())
	vi.stubGlobal('fetch', fetcher)
	const { reload, download } = mountCenter(script)
	await vi.waitFor(() => expect(download.hidden).toBe(false))
	expect(download.href).toBe(
		'https://github.com/mrboxs/boxsmix-ext/releases/download/v99.0.0/boxsmix.js'
	)
	expect(reload.hidden).toBe(true)
	expect(fetcher).toHaveBeenCalledOnce()
})

test('reloads Spotify only after both Marketplace checks match the release', async () => {
	const fetcher = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(latestRelease())
		.mockResolvedValueOnce(new Response(bundle))
		.mockResolvedValueOnce(latestRelease())
		.mockResolvedValueOnce(new Response(bundle))
	const reloadPage = vi.fn()
	vi.stubGlobal('fetch', fetcher)
	vi.stubGlobal('window', { location: { reload: reloadPage } })
	const { reload } = mountCenter(published)
	await vi.waitFor(() => expect(reload.hidden).toBe(false))
	expect(reloadPage).not.toHaveBeenCalled()
	reload.onclick()
	await vi.waitFor(() => expect(reloadPage).toHaveBeenCalledOnce())
	expect(fetcher).toHaveBeenCalledTimes(4)
})
