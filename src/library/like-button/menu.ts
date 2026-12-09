import {
	copyIconSVG,
	LIKE_BUTTON_ICON_ISRC_LIKED,
	LIKE_BUTTON_ICON_LIKED,
	LIKE_BUTTON_ICON_NOT_LIKED,
} from '../icons.ts'
import { firstNonempty } from '../track-format.ts'
import type { LikeMenuInput } from './button.ts'
import type { LikeButtonDependencies, LikedTrack } from './dependencies.ts'
import type { LikedLibrary } from './library.ts'
import type { LikeTrackMetadata } from './metadata.ts'
import {
	getDomArtistIds,
	getLikeTrackId,
	getPlayingContext,
	readArtistIds,
	readLocalPart,
	trackSurface,
	trackTitleSelector,
} from './tracks.ts'

const menuIcon = (paths: string) =>
	`<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">${paths}</svg>`
const savedIcon = menuIcon(LIKE_BUTTON_ICON_LIKED)
const alternateIcon = menuIcon(LIKE_BUTTON_ICON_ISRC_LIKED)
const unsavedIcon = menuIcon(LIKE_BUTTON_ICON_NOT_LIKED)
const warningIcon = menuIcon(
	'<path fill-rule="evenodd" d="M8.884 1.55a1.014 1.014 0 0 0-1.768 0l-6.87 11.9A1.015 1.015 0 0 0 1.13 15h13.74a1.015 1.015 0 0 0 .884-1.55l-6.87-11.9zM7.25 6a.75.75 0 0 1 1.5 0v3.5a.75.75 0 0 1-1.5 0V6zM8 13.1a.85.85 0 1 0 0-1.7.85.85 0 0 0 0 1.7z"/>'
)
const albumIcon = menuIcon(
	'<path fill-rule="evenodd" d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0zm0 1.4a6.6 6.6 0 1 1 0 13.2 6.6 6.6 0 0 1 0-13.2zM8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM8 6.6a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8z"></path>'
)
const versionsIcon = menuIcon(
	'<path d="M 7 1.75 a 5.25 5.25 0 1 0 0 10.5 a 5.25 5.25 0 0 0 0 -10.5 M 0.25 7 a 6.75 6.75 0 0 1 12.096 4.12 l 3.184 3.185 a 0.75 0.75 0 1 1 -1.06 1.06 L 11.304 12.2 A 6.75 6.75 0 0 1 0.25 7"></path>'
)
const unlikeIcon =
	'<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M.293.293a1 1 0 0 1 1.414 0L8 6.586 14.293.293a1 1 0 1 1 1.414 1.414L9.414 8l6.293 6.293a1 1 0 0 1-1.414 1.414L8 9.414l-6.293 6.293a1 1 0 0 1-1.414-1.414L6.586 8 .293 1.707a1 1 0 0 1 0-1.414z"></path></svg>'

type MenuDependencies = Pick<
	LikeButtonDependencies,
	| 'spotify'
	| 'getCurrentUri'
	| 'isAlbum'
	| 'navigate'
	| 'notify'
	| 'closeAllMenus'
	| 'styleMenu'
	| 'getMenuTextColor'
	| 'parseMenuIcon'
> & { library: LikedLibrary; metadata: LikeTrackMetadata }

type MenuOption = {
	text: string
	tag?: string
	subtext?: string
	subtextTag?: string
	icon: string
	disabled?: boolean
	secondary?: HTMLButtonElement
	action: () => void
}

function divider() {
	const hr = document.createElement('hr')
	hr.style.cssText =
		'width: 100%; border: none; height: 1px; background-color: rgba(255, 255, 255, 0.1); margin: 0 auto;'
	return hr
}

function positionMenu(menu: HTMLElement, anchor: HTMLElement) {
	const rect = anchor.getBoundingClientRect()
	const height = menu.offsetHeight || 200
	const width = 260
	const top = rect.bottom + 8
	const left = Math.max(
		8,
		Math.min(
			rect.left + (rect.width - width) / 2,
			window.innerWidth - width - 8
		)
	)
	menu.style.top = `${top + height > window.innerHeight - 8 || rect.top > window.innerHeight - 150 ? Math.max(8, rect.top - height - 8) : top}px`
	menu.style.left = `${left}px`
}

export function createLikeMenu(deps: MenuDependencies) {
	const { library, metadata } = deps
	const counts = new Map<string, string>()
	let active:
		| { anchor: HTMLElement; menu: HTMLElement; abort: AbortController }
		| undefined
	let unlikeTooltip: HTMLElement | undefined

	function hideUnlikeTooltip() {
		unlikeTooltip?.remove()
		unlikeTooltip = undefined
	}

	function close() {
		hideUnlikeTooltip()
		active?.abort.abort()
		active?.menu.remove()
		active = undefined
	}

	function menuIconElement(svg: string, fill = 'currentColor') {
		const icon = deps.parseMenuIcon(svg)
		if (icon instanceof SVGElement) {
			icon.style.fill = fill
			icon.style.flexShrink = '0'
			icon.setAttribute('aria-hidden', 'true')
			return icon
		}
	}

	function menuButton(option: MenuOption, color: string) {
		const { text, subtext, subtextTag, disabled = false, secondary } = option
		const button = document.createElement('button')
		button.type = 'button'
		button.disabled = disabled
		button.style.cssText = `
			background-color: transparent;
			color: ${color};
			border: none;
			border-radius: 2px;
			margin: 0;
			padding: ${subtext ? '5px 10px 5px 8px' : '4px 10px 4px 8px'};
			font-weight: 400;
			font-size: 0.875rem;
			height: ${subtext ? 'auto' : '37px'};
			min-height: ${subtext ? '42px' : '37px'};
			width: 100%;
			min-width: 0;
			max-width: 100%;
			box-sizing: border-box;
			text-align: left;
			display: flex;
			align-items: center;
			justify-content: space-between;
			cursor: ${disabled ? 'default' : 'pointer'};
			opacity: ${disabled ? '0.4' : '1'};
			pointer-events: ${disabled ? 'none' : 'auto'};
			overflow: hidden;
		`
		if (secondary) button.style.paddingRight = '46px'
		const left = document.createElement('div')
		left.style.cssText =
			'display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1; overflow: hidden;'
		const icon = menuIconElement(option.icon)
		if (icon) left.append(icon)
		const textGroup = document.createElement('div')
		textGroup.style.cssText =
			'display: flex; flex-direction: column; min-width: 0; flex: 1; text-align: left; overflow: hidden;'
		const title = document.createElement('div')
		title.style.cssText =
			'display: flex; align-items: center; min-width: 0; width: 100%; overflow: hidden;'
		const titleText = document.createElement('span')
		titleText.textContent = text
		titleText.style.cssText =
			'overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex-shrink: 1;'
		const titleTag = document.createElement('span')
		titleTag.style.cssText =
			'flex-shrink: 0; white-space: nowrap; margin-left: 4px; color: #a7a7a7; font-size: 11px; transition: opacity 0.15s ease-in;'
		let currentTag: string | undefined
		function setTag(tag?: string) {
			currentTag = tag
			titleTag.textContent = tag ?? ''
			titleTag.style.opacity = tag ? '1' : '0'
			title.removeAttribute('title')
		}
		setTag(option.tag)
		title.append(titleText, titleTag)
		textGroup.append(title)

		const sub = document.createElement('div')
		const subText = document.createElement('span')
		if (subtext) {
			sub.className = 'boxsmix-like-menu-sub'
			sub.style.cssText =
				'display: flex; align-items: center; min-width: 0; width: 100%; overflow: hidden; margin-top: 1px;'
			subText.textContent = subtext
			subText.style.cssText =
				'overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex-shrink: 1;'
			sub.append(subText)
			if (subtextTag) {
				const tag = document.createElement('span')
				tag.textContent = subtextTag
				tag.style.cssText =
					'flex-shrink: 0; white-space: nowrap; margin-left: 4px; color: #1ed760; font-weight: 500;'
				sub.append(tag)
			}
			textGroup.append(sub)
		}
		left.append(textGroup)
		button.append(left)
		const row = secondary ? document.createElement('div') : button
		if (secondary) {
			row.style.position = 'relative'
			row.append(button, secondary)
		}

		row.addEventListener('mouseenter', () => {
			if (!disabled) {
				button.style.backgroundColor =
					'rgba(var(--spice-rgb-selected-row), 0.1)'
			}
			if (titleText.scrollWidth > titleText.clientWidth) {
				title.title = currentTag ? `${text} ${currentTag}` : text
			} else title.removeAttribute('title')
			if (subtext && subText.scrollWidth > subText.clientWidth) {
				sub.title = subtextTag ? `${subtext} ${subtextTag}` : subtext
			} else sub.removeAttribute('title')
		})
		row.addEventListener(
			'mouseleave',
			() => (button.style.backgroundColor = 'transparent')
		)
		button.addEventListener('click', (event) => {
			event.stopPropagation()
			option.action()
		})
		return { row, setTag }
	}

	function unlikeButton(track: LikedTrack, rerender: () => void) {
		const button = document.createElement('button')
		button.type = 'button'
		button.setAttribute('aria-label', 'Unlike this version')
		button.style.cssText = `
			position: absolute;
			top: 50%;
			right: 10px;
			transform: translateY(-50%);
			background-color: transparent;
			border: none;
			border-radius: 2px;
			padding: 0;
			cursor: pointer;
			display: flex;
			align-items: center;
			justify-content: center;
			width: 28px;
			height: 28px;
			color: #b3b3b3;
			transition: color 0.1s ease;
		`
		const icon = menuIconElement(unlikeIcon)
		if (icon) button.append(icon)
		button.addEventListener('mouseenter', () => {
			hideUnlikeTooltip()
			button.style.color = '#f15e6c'
			const tip = document.createElement('div')
			tip.className = 'boxsmix-custom-tooltip'
			tip.textContent = 'Unlike this version'
			tip.style.cssText =
				'position: fixed; background-color: #282828; color: #fff; padding: 5px 10px; border-radius: 4px; font-size: 12px; box-shadow: 0 4px 8px rgba(0,0,0,0.4); z-index: 10000; pointer-events: none; white-space: nowrap;'
			document.body.append(tip)
			const { left, top, width } = button.getBoundingClientRect()
			const bounds = tip.getBoundingClientRect()
			tip.style.left = `${left + (width - bounds.width) / 2}px`
			tip.style.top = `${top - bounds.height - 6}px`
			unlikeTooltip = tip
		})
		button.addEventListener('mouseleave', () => {
			button.style.color = '#b3b3b3'
			hideUnlikeTooltip()
		})
		button.addEventListener('click', () => {
			hideUnlikeTooltip()
			if (library.isPending(track.uri)) return
			void library
				.setMembership(track, false)
				.then(rerender, () => deps.notify('Failed to unlike song.', true))
		})
		return button
	}

	async function countVersions(
		isrc: string,
		ids: ReadonlyArray<string>,
		artist: string,
		key: string
	) {
		try {
			const items = await metadata.searchIsrc(isrc)
			const query = artist.toLowerCase().trim()
			const similar = items.filter(({ artists }) =>
				artists?.some(({ id, name }) => {
					if (ids.length > 0) return Boolean(id && ids.includes(id))
					const normalized = name?.toLowerCase().trim()
					return Boolean(
						query &&
						normalized &&
						(normalized.includes(query) || query.includes(normalized))
					)
				})
			)
			const count = similar.length > 0 ? similar.length : items.length
			if (!count) return
			const tag = count >= 20 ? '(20+)' : `(${count})`
			counts.set(key, tag)
			return tag
		} catch {
			// The search link works without a count.
		}
	}

	function open({ anchor, uri, isrc, context, artistIds }: LikeMenuInput) {
		deps.closeAllMenus()
		close()
		const id = getLikeTrackId(uri)
		const local = uri.startsWith('spotify:local:')
		const favorite = library.get(id)
		const player = deps.spotify.getPlayingTrack()
		const playing = player?.uri === uri ? player : null
		const playback = getPlayingContext(playing)
		const surface = trackSurface(anchor)
		const playingArtists = readArtistIds(playing?.artists)
		let ids = artistIds.length > 0 ? artistIds : playingArtists
		if (ids.length === 0 && surface) ids = getDomArtistIds(surface)
		const currentUri = deps.getCurrentUri()
		const albumPage = currentUri && deps.isAlbum(currentUri) ? currentUri : null
		const heading = albumPage
			? document
					.querySelector('.encore-text.encore-text-headline-large, h1')
					?.textContent.trim()
			: undefined
		let albumId = firstNonempty(
			context.id,
			favorite?.albumId,
			playback.id,
			albumPage?.split(':')[2]
		)
		let albumName = firstNonempty(
			context.name,
			favorite?.albumName,
			playback.name,
			heading
		)
		if (albumPage) albumName ??= 'Album'
		let recording = firstNonempty(isrc, favorite?.isrc)
		const artist =
			firstNonempty(
				context.artistName,
				playback.artistName,
				surface?.querySelector('a[href*="/artist/"]')?.textContent.trim()
			) ?? ''
		const title = firstNonempty(
			context.trackName,
			playback.trackName,
			surface?.querySelector(trackTitleSelector)?.textContent.trim(),
			local ? readLocalPart(uri, 4) : null
		)

		const menu = document.createElement('div')
		menu.className =
			'main-contextMenu-menu encore-dark-theme encore-layout-themes boxsmix-font-scope boxsmix-like-menu-root'
		menu.setAttribute('role', 'menu')
		menu.style.cssText = `
			position: fixed;
			display: flex;
			flex-direction: column;
			z-index: 2005;
			padding: 4px;
			border-radius: 4px;
			box-shadow: 0 16px 24px rgba(var(--spice-rgb-shadow), .3), 0 6px 8px rgba(var(--spice-rgb-shadow), .2);
			backdrop-filter: blur(8px);
			user-select: none;
			width: 270px;
			max-width: 270px;
			box-sizing: border-box;
			max-height: calc(100vh - 24px);
			overflow-y: auto;
			overflow-x: hidden;
		`
		const color = deps.getMenuTextColor()
		const abort = new AbortController()
		active = { anchor, menu, abort }

		function navigate(path?: string) {
			if (path) deps.navigate(path)
			close()
		}

		function albumPath(album?: string | null) {
			return album ? `/album/${album.replace('spotify:album:', '')}` : undefined
		}

		function render() {
			if (active?.menu !== menu) return
			hideUnlikeTooltip()
			menu.replaceChildren()
			const saved = library.matches(recording, ids)
			const liked = library.has(id)
			const multiple = saved.length > 1
			const alternate = saved.length > 0 && !liked
			const header = document.createElement('div')
			const headerColor = liked ? '#1ed760' : multiple ? '#ffc107' : '#a7a7a7'
			header.style.cssText = `
				color: ${headerColor};
				font-size: 0.625rem;
				font-weight: 700;
				letter-spacing: .08em;
				line-height: 16px;
				text-transform: uppercase;
				padding: 6px 10px 8px 12px;
				pointer-events: none;
				user-select: none;
				display: flex;
				align-items: center;
				justify-content: space-between;
				gap: 8px;
			`
			const label = document.createElement('span')
			label.textContent = multiple
				? `${saved.length} VERSIONS IN LIKED SONGS`
				: liked
					? 'IN LIKED SONGS'
					: alternate
						? 'DIFFERENT VERSION IN LIKED SONGS'
						: 'NOT IN LIKED SONGS'
			header.append(label)
			const icon = menuIconElement(
				multiple
					? warningIcon
					: liked
						? savedIcon
						: alternate
							? alternateIcon
							: unsavedIcon,
				headerColor
			)
			if (icon) {
				icon.style.opacity = liked || saved.length > 0 ? '1' : '0.6'
				header.append(icon)
			}
			menu.append(header, divider())

			const append = (option: MenuOption) => {
				const { row, setTag } = menuButton(option, color)
				menu.append(row)
				return setTag
			}
			if (multiple) {
				for (const track of saved) {
					append({
						text: track.name,
						subtext: track.albumName,
						subtextTag: track.trackId === id ? '(This Track)' : undefined,
						icon: albumIcon,
						secondary: unlikeButton(track, render),
						action: () => navigate(albumPath(track.albumId)),
					})
				}
			} else if (alternate) {
				const [track] = saved
				append({
					text: 'Go to Album',
					tag: '(Liked Version)',
					subtext: track.albumName,
					icon: albumIcon,
					action: () => navigate(albumPath(track.albumId)),
				})
			}

			const alreadyShowing =
				(multiple || alternate) &&
				saved.some((track) => track.albumId === albumId)
			if ((albumId || albumName) && !alreadyShowing) {
				if (multiple) menu.append(divider())
				const path =
					local && albumName
						? `/search/${encodeURIComponent(albumName)}/albums`
						: !local && !albumId?.startsWith('spotify:local:')
							? albumPath(albumId)
							: undefined
				append({
					text: local ? 'Search Album on Spotify' : 'Go to Album',
					tag: alternate ? '(Current)' : undefined,
					subtext: albumName ?? 'Album',
					icon: albumIcon,
					disabled: !path,
					action: () => navigate(path),
				})
			}
			menu.append(divider())

			const key = recording
				? `${recording}:${(ids[0] || artist).toLowerCase().trim()}`
				: undefined
			const tag = key ? counts.get(key) : undefined
			const search = local
				? title
					? artist
						? `${title} ${artist}`
						: title
					: null
				: recording
					? `isrc:${recording}`
					: null
			const setTag = append({
				text: local
					? 'Search Track on Spotify'
					: 'View All Versions on Spotify',
				tag,
				icon: versionsIcon,
				disabled: !search,
				action: () =>
					navigate(
						search ? `/search/${encodeURIComponent(search)}/tracks` : undefined
					),
			})
			if (recording && key && !tag) {
				void countVersions(recording, ids, artist, key).then((result) => {
					if (active?.menu === menu) setTag(result)
				})
			}
			const copyText = local ? uri : recording
			append({
				text: local
					? 'Copy Track URI'
					: copyText
						? 'Copy Track ISRC'
						: 'ISRC Unavailable',
				icon: copyIconSVG,
				disabled: !copyText,
				action() {
					if (copyText) {
						void navigator.clipboard.writeText(copyText).then(
							() =>
								deps.notify(
									`${local ? 'URI' : 'ISRC'} copied to clipboard: ${copyText}`
								),
							() => deps.notify('Failed to copy to clipboard.', true)
						)
					}
					close()
				},
			})
			deps.styleMenu(menu)
			if (menu.isConnected) positionMenu(menu, anchor)
		}

		render()
		document.body.append(menu)
		positionMenu(menu, anchor)

		async function readDetails() {
			const missing = () =>
				!recording || !albumId || !albumName || ids.length === 0
			const apply = (
				info: Awaited<ReturnType<LikeTrackMetadata['readTrack']>>
			) => {
				recording = firstNonempty(recording, info?.external_ids?.isrc)
				albumId = firstNonempty(albumId, info?.album?.id)
				albumName = firstNonempty(albumName, info?.album?.name)
				if (ids.length === 0) ids = readArtistIds(info?.artists)
			}
			apply(await metadata.readTrack(id))
			if (abort.signal.aborted) return
			if (missing()) apply(await metadata.fetchTrack(id))
			recording ??= await metadata.getCoreIsrc(uri).catch(() => undefined)
			render()
		}
		if (!local && (!recording || !albumId || !albumName || ids.length === 0)) {
			void readDetails()
		}

		const { signal } = abort
		const outside = (event: Event) => {
			const target = event.target
			if (
				target instanceof Node &&
				!menu.contains(target) &&
				!anchor.contains(target)
			) {
				close()
			}
		}
		const outsideMenu = (event: Event) => {
			if (!(event.target instanceof Node) || !menu.contains(event.target)) {
				close()
			}
		}
		window.addEventListener('pointerdown', outside, { capture: true, signal })
		window.addEventListener('click', outside, { capture: true, signal })
		window.addEventListener('contextmenu', outside, { capture: true, signal })
		window.addEventListener(
			'keydown',
			(event) => {
				if (event.key === 'Escape') close()
			},
			{ signal }
		)
		window.addEventListener('wheel', outsideMenu, { passive: true, signal })
		window.addEventListener('scroll', outsideMenu, {
			capture: true,
			passive: true,
			signal,
		})
		window.addEventListener('resize', close, { signal })
	}

	return {
		open,
		close,
		closeFor(anchor: HTMLElement) {
			if (active?.anchor === anchor) close()
		},
	}
}
