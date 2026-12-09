import { getNowPlayingBarElements } from '../now-playing-data/bar.ts'
import { firstNonempty } from '../track-format.ts'
import type { LikeMounts } from './mounts.ts'
import { nativeButtonClasses } from './mounts.ts'
import type { PlayingTrack } from './dependencies.ts'
import { getPlayingContext, readArtistIds } from './tracks.ts'

const shareSelector =
	'button[aria-label="Copy link to Song"], button[aria-label*="link" i], button[aria-label*="share" i]'
const sidebarSelector =
	'[data-testid="NPV_Panel_OpenDiv"], .main-nowPlayingView-contextItemInfo'

function getRightPanel() {
	return (
		document.querySelector<HTMLElement>(
			'.main-nowPlayingView-contextItemInfo'
		) ??
		document.querySelector<HTMLElement>('[data-testid="NPV_Panel_OpenDiv"]') ??
		document.querySelector<HTMLElement>('.Root__right-sidebar') ??
		document.querySelector<HTMLElement>('[data-testid="now-playing-view"]') ??
		Array.from(
			document.querySelectorAll<HTMLElement>('aside, section, div')
		).find((el) => {
			const rect = el.getBoundingClientRect()
			return (
				rect.right >= window.innerWidth - 30 &&
				rect.top > 40 &&
				rect.width > 180 &&
				rect.height > 250 &&
				!el.classList.contains('main-nowPlayingBar-container')
			)
		})
	)
}

function isHeaderButton(button: Element) {
	if (
		button.closest(
			'.likeControl-wrapper-npv, .main-nowPlayingView-headerWrapper, .WU7dTdoNA51czqGivj8T, .cciGXIL4H2kwy1SlhFHO, header, [data-testid="now-playing-view-header"]'
		)
	) {
		return true
	}
	const label = (button.getAttribute('aria-label') ?? '').toLowerCase()
	return (
		(label.includes('hide') && !/playlist|song|track/.test(label)) ||
		/close|expand|collapse|more options|queue|show all/.test(label)
	)
}

function getTrackAction(scope: HTMLElement, panel: HTMLElement) {
	const button = Array.from(
		scope.querySelectorAll<HTMLButtonElement>(
			'button:not(.boxsmix-like-button)'
		)
	).find((element) => {
		if (isHeaderButton(element)) return false
		const label = element.getAttribute('aria-label') ?? ''
		return (
			/playlist|library|liked songs/i.test(label) ||
			element.hasAttribute('aria-checked') ||
			element.dataset.testid === 'add-button' ||
			Boolean(
				element.closest(
					'.CAVVGuPYPRDhrbGiFOc1, .main-nowPlayingWidget-plusButtonWrapper, .wlaBAYQk3K1M_lNqOKNw'
				)
			)
		)
	})
	if (button || scope === panel) return button
	const share = scope.querySelector<HTMLButtonElement>(shareSelector)
	if (!share || isHeaderButton(share)) return
	const sibling =
		share.nextElementSibling?.querySelector('button') ??
		share.nextElementSibling
	return sibling instanceof HTMLButtonElement && !isHeaderButton(sibling)
		? sibling
		: share
}

export function mountBarLike(
	mounts: LikeMounts,
	uri: string,
	playing: PlayingTrack | null | undefined
) {
	const { widget } = getNowPlayingBarElements()
	const button =
		widget?.querySelector<HTMLButtonElement>(
			'.main-nowPlayingWidget-actionButtonWrapper button:not(.boxsmix-like-button)'
		) ??
		widget?.querySelector<HTMLButtonElement>(
			'button[aria-label*="Liked Songs"]:not(.boxsmix-like-button), button[aria-label*="Add to playlist"]:not(.boxsmix-like-button)'
		) ??
		widget?.querySelector<HTMLButtonElement>(
			'button[aria-checked="false"]:not(.boxsmix-like-button), button[aria-checked="true"]:not(.boxsmix-like-button)'
		)
	if (!widget || !button?.parentElement) {
		mounts.clear('nowPlayingBar')
		return false
	}
	const track = playing?.uri === uri ? playing : null
	mounts.clear('nowPlayingBar', widget)
	mounts.show(
		'nowPlayingBar',
		{ key: widget, parent: button.parentElement, before: button.nextSibling },
		{
			uri,
			className: nativeButtonClasses(button),
			style: { marginRight: '0px' },
			context: getPlayingContext(track),
			artistIds: readArtistIds(track?.artists),
		}
	)
	return true
}

export function mountSidebarLike(
	mounts: LikeMounts,
	uri: string,
	playing: PlayingTrack | null | undefined
) {
	const panel = getRightPanel()
	const scope =
		panel &&
		(panel.matches(sidebarSelector)
			? panel
			: (panel.querySelector<HTMLElement>(sidebarSelector) ?? panel))
	const action = scope && getTrackAction(scope, panel)
	if (!scope || !action?.parentElement) {
		mounts.clear('nowPlayingView')
		return
	}
	const actionParent = action.parentElement
	const anchor =
		actionParent.children.length === 1 &&
		actionParent !== scope &&
		actionParent !== panel
			? actionParent
			: action
	const parent = anchor.parentElement
	if (!parent) return
	const track = playing?.uri === uri ? playing : null
	const share = scope.querySelector<HTMLButtonElement>(shareSelector)
	const template = share ?? action
	const width = action.querySelector('svg')?.getBoundingClientRect().width ?? 16

	mounts.clear('nowPlayingView', scope)
	const wrapper = mounts.show(
		'nowPlayingView',
		{ key: scope, parent, before: anchor },
		{
			uri,
			className: nativeButtonClasses(template),
			size: width > 10 && width < 40 ? width : 16,
			style: { marginRight: '0px' },
			context: getPlayingContext(track),
			artistIds: readArtistIds(track?.artists),
		}
	)
	const parentStyle = window.getComputedStyle(parent)
	const templateStyle = window.getComputedStyle(template)
	const margin = parseFloat(window.getComputedStyle(anchor).marginLeft) || 0
	const spaced =
		(firstNonempty(
			parseFloat(parentStyle.columnGap),
			parseFloat(parentStyle.gap)
		) ?? 0) > 0 ||
		Boolean(
			share && parseFloat(window.getComputedStyle(share).marginRight) > 0
		) ||
		(parseFloat(templateStyle.paddingLeft) || 0) +
			(parseFloat(templateStyle.paddingRight) || 0) >=
			8
	wrapper.style.setProperty(
		'--sp-npv-like-ml',
		spaced ? '-2px' : `${margin || 10}px`
	)
}
