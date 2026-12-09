import {
	LIKE_BUTTON_ICON_ISRC_LIKED,
	LIKE_BUTTON_ICON_LIKED,
	LIKE_BUTTON_ICON_NOT_LIKED,
} from '../icons.ts'
import { firstNonempty } from '../track-format.ts'
import type {
	LikeButtonDependencies,
	TrackDetails,
	TrackMembership,
} from './dependencies.ts'
import type { LikedLibrary } from './library.ts'
import type { LikeTrackMetadata } from './metadata.ts'
import { LIKE_BUTTON_CLASS } from './styles.ts'
import type { LikeTooltip } from './tooltip.ts'
import {
	getLikeTrackId,
	getPlayingContext,
	readArtistIds,
	readLocalPart,
	trackSurface,
	trackTitleSelector,
} from './tracks.ts'
import type { TrackContext } from './tracks.ts'

export type LikeButtonProps = {
	uri: string
	className: string
	size?: number
	style: Partial<CSSStyleDeclaration>
	context?: TrackContext
	artistIds: ReadonlyArray<string>
}

export type LikeMenuInput = {
	anchor: HTMLElement
	uri: string
	isrc: string | null | undefined
	context: TrackContext
	artistIds: ReadonlyArray<string>
}

type ButtonDependencies = Pick<LikeButtonDependencies, 'spotify' | 'notify'> & {
	library: LikedLibrary
	metadata: LikeTrackMetadata
	tooltip: LikeTooltip
	openMenu: (input: LikeMenuInput) => void
	closeMenuFor: (button: HTMLElement) => void
}

export function createLikeButton(
	props: LikeButtonProps,
	deps: ButtonDependencies
) {
	const { uri, context = {}, size = 16.3 } = props
	const { library, metadata, tooltip } = deps
	const id = getLikeTrackId(uri)
	const local = uri.startsWith('spotify:local:')
	const events = new AbortController()
	const { signal } = events
	const button = document.createElement('button')
	button.type = 'button'
	button.className = `${props.className} ${LIKE_BUTTON_CLASS}`.trim()
	button.title = ''
	Object.assign(button.style, props.style)

	const span = document.createElement('span')
	span.className = 'Wrapper-sm-only Wrapper-small-only'
	span.style.cssText =
		'display: flex; align-items: center; justify-content: center;'
	const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	icon.setAttribute('role', 'img')
	icon.setAttribute('width', String(size))
	icon.setAttribute('height', String(size))
	icon.setAttribute('viewBox', '0 0 16 16')
	icon.style.transition = 'filter 0.1s ease-in-out'
	span.append(icon)
	button.append(span)

	let details: TrackDetails | null | undefined
	let artistIds = props.artistIds
	let isrc: string | null | undefined
	let tooltipText = ''
	let recordingRead = false
	let checkedArtist = false
	let reading = false
	let previousIcon = ''

	function update() {
		const entry = library.get(id)
		const liked = Boolean(entry)
		const currentIsrc = firstNonempty(isrc, entry?.isrc)
		const ids = artistIds.length > 0 ? artistIds : (entry?.artistIds ?? [])
		const matches = library.matches(currentIsrc, ids).length
		const alternate = matches > 0 && !liked
		const checked = liked || alternate
		if (matches > 1) {
			tooltipText = `⚠️ ${matches} versions saved in Liked Songs (Right-click for options)`
		} else if (liked) {
			tooltipText = 'Saved in Liked Songs (Right-click for options)'
		} else if (alternate) {
			tooltipText =
				'Another version is in your Liked Songs (Right-click for options)'
		} else tooltipText = 'Add to Liked Songs (Right-click for options)'

		button.setAttribute('aria-label', tooltipText)
		button.setAttribute('aria-checked', String(checked))
		const markup = liked
			? LIKE_BUTTON_ICON_LIKED
			: alternate
				? LIKE_BUTTON_ICON_ISRC_LIKED
				: LIKE_BUTTON_ICON_NOT_LIKED
		if (markup !== previousIcon) {
			previousIcon = markup
			icon.innerHTML = markup
		}
		icon.setAttribute(
			'class',
			checked
				? 'Svg-sc-ytk21e-0 Svg-img-icon-small-textBrightAccent'
				: 'Svg-sc-ytk21e-0 Svg-img-icon-small'
		)
		icon.style.fill = checked
			? 'var(--text-bright-accent)'
			: 'var(--text-subdued)'
		icon.style.transform = alternate ? 'translateY(1px)' : 'none'

		if (
			!local &&
			!reading &&
			(!recordingRead || (!checkedArtist && ids.length === 0 && matches > 0))
		) {
			void readRecording(currentIsrc, ids)
		}
	}

	async function readRecording(
		knownIsrc: string | null | undefined,
		knownArtists: ReadonlyArray<string>
	) {
		reading = true
		recordingRead = true
		details ??= await metadata.readTrack(id)
		isrc = firstNonempty(knownIsrc, details?.external_ids?.isrc)
		artistIds =
			knownArtists.length > 0 ? knownArtists : readArtistIds(details?.artists)
		if (!isrc || (artistIds.length === 0 && library.hasIsrc(isrc))) {
			checkedArtist = true
			details = (await metadata.fetchTrack(id)) ?? details
			isrc = firstNonempty(isrc, details?.external_ids?.isrc)
			if (artistIds.length === 0) artistIds = readArtistIds(details?.artists)
		}
		reading = false
		if (signal.aborted) return
		library.setDetails({ uri, isrc, artistIds })
		update()
	}

	async function click() {
		tooltip.hide()
		if (library.isPending(uri)) return
		const liked = !library.has(id)
		const row = trackSurface(button)
		const playing = deps.spotify.getPlayingTrack()
		const playingTrack = playing?.uri === uri ? playing : null
		const playback = getPlayingContext(playingTrack)
		const track: TrackMembership = {
			uri,
			name: firstNonempty(
				context.trackName,
				playback.trackName,
				row?.querySelector(trackTitleSelector)?.textContent.trim(),
				details?.name,
				local ? readLocalPart(uri, 4) : null
			),
			albumId: firstNonempty(context.id, playback.id, details?.album?.id),
			albumName: firstNonempty(
				context.name,
				playback.name,
				details?.album?.name,
				local ? readLocalPart(uri, 3) : null
			),
			artistIds:
				artistIds.length > 0
					? artistIds
					: readArtistIds(playingTrack?.artists ?? details?.artists),
			isrc: firstNonempty(isrc, library.get(id)?.isrc),
		}
		try {
			await library.setMembership(track, liked)
		} catch {
			deps.notify(
				liked ? 'Failed to like song.' : 'Failed to unlike song.',
				true
			)
			return
		}
		if (
			!liked ||
			local ||
			(track.name &&
				track.albumId &&
				track.albumName &&
				track.artistIds?.length &&
				track.isrc)
		) {
			return
		}
		const cached = details ?? (await metadata.readTrack(id))
		const meta =
			!cached?.name || !cached.album?.id || !cached.artists?.length
				? ((await metadata.fetchTrack(id)) ?? cached)
				: cached
		if (!signal.aborted && meta) {
			library.setDetails({
				uri,
				name: firstNonempty(track.name, meta.name),
				albumId: firstNonempty(track.albumId, meta.album?.id),
				albumName: firstNonempty(track.albumName, meta.album?.name),
				artistIds: track.artistIds?.length
					? track.artistIds
					: readArtistIds(meta.artists),
				isrc: firstNonempty(track.isrc, meta.external_ids?.isrc),
			})
		}
	}

	button.addEventListener('click', () => void click(), { signal })
	button.addEventListener(
		'contextmenu',
		(event) => {
			event.preventDefault()
			event.stopPropagation()
			tooltip.hide()
			deps.openMenu({ anchor: button, uri, isrc, context, artistIds })
		},
		{ signal }
	)

	const stopSecondary = (event: MouseEvent) => {
		if (event.button !== 2) return
		event.preventDefault()
		event.stopPropagation()
	}
	button.addEventListener('pointerdown', stopSecondary, { signal })
	button.addEventListener('pointerup', stopSecondary, { signal })
	button.addEventListener(
		'mousedown',
		(event) => {
			tooltip.hide()
			stopSecondary(event)
		},
		{ signal }
	)
	button.addEventListener('mouseup', stopSecondary, { signal })
	button.addEventListener(
		'mouseenter',
		() => {
			icon.style.filter = 'brightness(1.1)'
			tooltip.show(button, tooltipText)
		},
		{ signal }
	)
	button.addEventListener(
		'mouseleave',
		() => {
			icon.style.filter = 'none'
			tooltip.closeFor(button)
		},
		{ signal }
	)
	icon.style.filter = 'none'
	const unsubscribe = library.subscribe(update)
	update()

	return {
		element: button,
		dispose() {
			events.abort()
			unsubscribe()
			tooltip.closeFor(button)
			deps.closeMenuFor(button)
			button.remove()
		},
	}
}
