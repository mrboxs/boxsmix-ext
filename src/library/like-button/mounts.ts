import type { createLikeButton, LikeButtonProps } from './button.ts'
import type { LikeLocation } from './settings.ts'
import { LIKE_WRAPPER_CLASSES } from './styles.ts'

const rowMarker = 'boxsmix-like-button-injected'

type Placement = {
	key: HTMLElement
	parent: HTMLElement
	before: Node | null
}

export function nativeButtonClasses(
	button?: Element | null,
	watchFeed = false
) {
	const classes = (button?.getAttribute('class') ?? '').replace(
		/\b(?:boxsmix-like-button|encore-internal-color-text-(?:bright-accent|subdued))\b/g,
		''
	)
	return (
		watchFeed ? classes.replace(/\bboFkCF4QGEeMQzn5\b/g, '') : classes
	).trim()
}

export function createLikeMounts(
	render: (props: LikeButtonProps) => ReturnType<typeof createLikeButton>
) {
	type Mount = {
		wrapper: HTMLElement
		button: ReturnType<typeof createLikeButton>
	}
	const mounts: Record<LikeLocation, Map<HTMLElement, Mount>> = {
		trackRows: new Map(),
		nowPlayingBar: new Map(),
		nowPlayingView: new Map(),
		watchFeed: new Map(),
	}

	function remove(location: LikeLocation, key: HTMLElement) {
		const instance = mounts[location].get(key)
		if (!instance) return
		instance.button.dispose()
		instance.wrapper.remove()
		mounts[location].delete(key)
		if (location === 'trackRows') key.classList.remove(rowMarker)
	}

	function show(
		location: LikeLocation,
		{ key, parent, before }: Placement,
		props: LikeButtonProps
	) {
		const previous = mounts[location].get(key)
		const artists = props.artistIds.join(',')
		if (
			previous?.wrapper.dataset.renderedUri === props.uri &&
			previous.wrapper.dataset.renderedArtists === artists &&
			previous.wrapper.contains(previous.button.element)
		) {
			if (
				before !== previous.wrapper &&
				(previous.wrapper.parentElement !== parent ||
					previous.wrapper.nextSibling !== before)
			) {
				parent.insertBefore(previous.wrapper, before)
			}
			Object.assign(previous.button.element.style, props.style)
			return previous.wrapper
		}
		const target =
			before === previous?.wrapper ? previous.wrapper.nextSibling : before
		remove(location, key)
		const wrapper = document.createElement('div')
		wrapper.className = LIKE_WRAPPER_CLASSES[location]
		if (location !== 'nowPlayingBar') wrapper.style.display = 'contents'
		wrapper.dataset.renderedUri = props.uri
		wrapper.dataset.renderedArtists = artists
		const button = render(props)
		wrapper.append(button.element)
		parent.insertBefore(wrapper, target)
		mounts[location].set(key, { wrapper, button })
		if (location === 'trackRows') key.classList.add(rowMarker)
		return wrapper
	}

	function clear(
		location: LikeLocation,
		keep?: HTMLElement | ReadonlySet<HTMLElement>
	) {
		for (const key of mounts[location].keys()) {
			if (keep instanceof HTMLElement ? key !== keep : !keep?.has(key)) {
				remove(location, key)
			}
		}
	}

	function prune() {
		for (const location of Object.keys(mounts) as Array<LikeLocation>) {
			for (const [key, { wrapper, button }] of mounts[location]) {
				if (
					!key.isConnected ||
					!wrapper.isConnected ||
					!wrapper.contains(button.element)
				) {
					remove(location, key)
				}
			}
		}
	}

	return { show, remove, clear, prune }
}

export type LikeMounts = ReturnType<typeof createLikeMounts>
