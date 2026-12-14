import type { BoxsmixHost } from '../../spotify/host.ts'
import type { Spicetify } from '../../types/spicetify.d.ts'
import { shuffleIconSvg } from './icons.ts'

type ContextMenuRegistration = Pick<Spicetify.ContextMenu.Item, 'deregister'>
type ContextMenuAction = (
	...args: Parameters<Spicetify.ContextMenu.OnClickCallback>
) => void | Promise<void>
type ContextMenuHost = {
	React: {
		useContext: unknown
		createElement(component: unknown, props: Record<string, unknown>): unknown
	}
	ReactComponent?: { MenuItem?: unknown }
	SVGIcons: Record<string, string | undefined>
	ContextMenu: {
		Item: new (
			title: string,
			onClick: ContextMenuAction,
			shouldAdd: Spicetify.ContextMenu.ShouldAddCallback,
			icon: string
		) => Pick<Spicetify.ContextMenu.Item, 'register' | 'deregister'>
	}
}
type WebpackRequire = ((id: string) => unknown) & {
	m?: Record<string, unknown>
}
type WebpackChunk = {
	push(
		chunk: [Array<symbol>, object, (require: WebpackRequire) => WebpackRequire]
	): unknown
}
type ChunkGlobals = Partial<
	Record<
		'rspackChunk' | 'webpackChunkclient_web' | 'rspackChunkclient_web',
		WebpackChunk
	>
>
type MenuItemWrapper = (props: object) => { type?: unknown } | null | undefined

function getWebpackRequire() {
	const page = window as Window & ChunkGlobals
	const chunk =
		page.rspackChunk ??
		page.webpackChunkclient_web ??
		page.rspackChunkclient_web
	let require: WebpackRequire | undefined
	chunk?.push([
		[Symbol()],
		{},
		(loader) => {
			require = loader
			return loader
		},
	])
	return require
}

function ensureContextMenuCompat(host: ContextMenuHost) {
	const components = host.ReactComponent
	if (!components) return
	const original = components.MenuItem
	if (
		typeof original !== 'function' ||
		('_spPatched' in original && original._spPatched)
	) {
		return
	}
	if (!original.toString().includes('shouldCloseOnSelect')) return

	try {
		const require = getWebpackRequire()
		if (!require?.m) return

		let wrapper: MenuItemWrapper | undefined
		for (const [id, factory] of Object.entries(require.m)) {
			if (typeof factory !== 'function') continue
			const source = factory.toString()
			if (
				!source.includes('dividerBefore') ||
				!source.includes('forceV2LeadingIcon')
			) {
				continue
			}
			const exports = require(id)
			if (!exports) continue
			wrapper = Object.values(exports).find(
				(value): value is MenuItemWrapper => typeof value === 'function'
			)
			if (wrapper) break
		}
		if (!wrapper) return

		const useContext = host.React.useContext
		let legacyItem: unknown
		try {
			host.React.useContext = () => false
			legacyItem = wrapper({})?.type
		} finally {
			host.React.useContext = useContext
		}
		if (typeof legacyItem === 'function') {
			const patched = (props: Record<string, unknown>) =>
				host.React.createElement(legacyItem, {
					...props,
					forceV2LeadingIcon: true,
				})
			components.MenuItem = Object.assign(patched, original, {
				_spPatched: true,
			})
		}
	} catch (error) {
		console.warn('[BoxsMix] ContextMenu compatibility shim failed:', error)
	}
}

export function createContextMenuToggle(getHost: () => ContextMenuHost) {
	return function toggleContextMenuItem(
		enabled: boolean,
		current: ContextMenuRegistration | null,
		title: string,
		onClick: ContextMenuAction,
		shouldAdd: Spicetify.ContextMenu.ShouldAddCallback,
		iconName: string,
		iconSvg?: string
	): ContextMenuRegistration | null {
		if (enabled && !current) {
			const host = getHost()
			ensureContextMenuCompat(host)
			if (iconName && iconSvg && !host.SVGIcons[iconName]) {
				host.SVGIcons[iconName] = iconSvg
			}
			const item = new host.ContextMenu.Item(
				title,
				onClick,
				shouldAdd,
				iconName
			)
			item.register()
			return item
		}
		if (!enabled && current) {
			current.deregister()
			return null
		}
		return current
	}
}

export function createShuffleContextMenu(
	uri: Pick<BoxsmixHost['URI'], 'fromString' | 'Type'>,
	toggle: ReturnType<typeof createContextMenuToggle>,
	isEnabled: () => boolean,
	shuffle: (uri: string) => Promise<void>
) {
	let item: ContextMenuRegistration | null = null
	function shouldShow(uris: Array<string>) {
		if (uris.length !== 1) return false
		const source = uri.fromString(uris[0])
		if (!source) return false
		switch (source.type) {
			case uri.Type.PLAYLIST:
			case uri.Type.PLAYLIST_V2:
			case uri.Type.ALBUM:
			case uri.Type.ARTIST:
			case uri.Type.COLLECTION:
				return true
		}
		return false
	}
	return () => {
		item = toggle(
			isEnabled(),
			item,
			'Shuffle & Play',
			(uris) => shuffle(uris[0]),
			shouldShow,
			'shuffle',
			shuffleIconSvg
		)
	}
}
