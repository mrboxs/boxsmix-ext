export const LIKE_BUTTON_CLASS = 'boxsmix-like-button'
export const LIKE_WRAPPER_CLASSES = {
	trackRows: 'likeControl-wrapper',
	nowPlayingBar: 'likeControl-wrapper',
	nowPlayingView: 'likeControl-wrapper-npv',
	watchFeed: 'likeControl-wrapper-wf',
} as const
export const likeWrapperSelector =
	'.likeControl-wrapper, .likeControl-wrapper-npv, .likeControl-wrapper-wf'

export function installLikeButtonStyles() {
	const style = document.createElement('style')
	style.id = 'boxsmix-like-button-tooltip-style'
	style.textContent = `
		.like-button-tooltip { background-color: #282828; color: #ffffff; border-radius: 4px; padding: 4px 8px; font-size: 14px; font-family: 'SpotifyMixUI', 'CircularSp', 'Circular', 'Helvetica', 'Arial', sans-serif; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5); z-index: 1001; max-width: 300px; text-align: center; pointer-events: none; opacity: 0; transition: opacity 200ms ease-in-out; }
		.like-button-tooltip.visible { opacity: 1 !important; }
		.boxsmix-like-menu-root { scrollbar-width: none; }
		.boxsmix-like-menu-root::-webkit-scrollbar { display: none; }
		.boxsmix-like-menu-sub { font-size: 11px; color: #b3b3b3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.2; margin-top: 1px; }
		.main-trackList-trackListRow .boxsmix-like-button[aria-checked="true"],
		div[role="row"] .boxsmix-like-button[aria-checked="true"],
		.main-trackList-trackListRow:hover .boxsmix-like-button,
		div[role="row"]:hover .boxsmix-like-button,
		div[role="row"]:focus-within .boxsmix-like-button { opacity: 1 !important; }
		div[role="row"] .boxsmix-like-button[aria-checked="false"] { opacity: 0; }
		div[role="row"]:hover .boxsmix-like-button[aria-checked="false"],
		div[role="row"]:focus-within .boxsmix-like-button[aria-checked="false"] { opacity: 1 !important; }
		button:where(.likeControl-wrapper-npv > .boxsmix-like-button) { margin-inline-start: var(--sp-npv-like-ml, 10px); }
	`
	document.head.append(style)
	return () => style.remove()
}
