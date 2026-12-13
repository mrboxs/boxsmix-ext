import { likeWrapperSelector } from './like-button/styles.ts'
import { NOW_PLAYING_DATA_CLASS } from './now-playing-data/bar.ts'

const nowPlayingWidget = '[data-testid^="now-playing-widget"]'
const nowPlayingSidebar = '.main-nowPlayingView-panel'
const nowPlayingMount = `.main-nowPlayingBar-left, ${nowPlayingWidget}`
const boxsmixNowPlaying = `.${NOW_PLAYING_DATA_CLASS}, .boxsmix-genre-container, ${likeWrapperSelector}`
const nowPlayingClasses = [
	'main-nowPlayingBar-left',
	'main-nowPlayingWidget-nowPlaying',
	'main-nowPlayingWidget-trackInfo',
]
const nowPlayingDescendants = [
	...nowPlayingClasses.map((name) => `.${name}`),
	'[data-testid="now-playing-widget"]',
	'[data-testid="now-playing-widget-v2"]',
].join(', ')

const pageClasses = [
	'main-view-container',
	'main-trackList-indexable',
	'main-trackList-trackList',
	'main-actionBar-ActionBarRow',
	'playlist-playlist-searchBoxContainer',
	'x-sortBox-sortDropdown',
]
const pageControls = [
	'[data-testid="action-bar-row"]',
	'[data-testid="action-bar"]',
	'[data-testid="entity-header"]',
	'[data-testid="adaptiveEntityTitle"]',
	'[role="grid"]',
	nowPlayingWidget,
	'[role="combobox"]',
	'[role="search"]',
].join(', ')
const pageDescendants = [
	'.main-trackList-indexable',
	'.main-actionBar-ActionBarRow',
	'.playlist-playlist-searchBoxContainer',
	'.playlist-playlist-searchBoxContainerFlexCenter',
	'.x-sortBox-sortDropdown',
	'.main-entityHeader-container',
	'.main-entityHeader-headerText',
	pageControls,
].join(', ')

function isElement(node: Node): node is Element {
	return node.nodeType === Node.ELEMENT_NODE
}

function isInsideNowPlayingBar(target: Node) {
	if (!isElement(target)) return false
	const bar = target.closest(nowPlayingMount)
	return (
		bar !== null &&
		!bar.closest(nowPlayingSidebar) &&
		!target.closest(boxsmixNowPlaying)
	)
}

function hasNowPlayingContent(node: Element, className: string) {
	return (
		!node.closest(`main, ${nowPlayingSidebar}`) &&
		(node.matches(`${nowPlayingWidget}:not([data-testid*="byline"])`) ||
			nowPlayingClasses.some((name) => className.includes(name)) ||
			node.querySelector(nowPlayingDescendants) !== null)
	)
}

function hasPageContent(node: Element, className: string) {
	return (
		node.tagName === 'MAIN' ||
		node.tagName === 'SECTION' ||
		pageClasses.some((name) => className.includes(name)) ||
		node.matches(pageControls) ||
		node.querySelector(pageDescendants) !== null
	)
}

export function observeLibraryPage(
	root: HTMLElement,
	{
		onPageChange,
		onNowPlayingChange,
	}: {
		onPageChange: () => void
		onNowPlayingChange: () => void
	}
) {
	const observer = new MutationObserver((mutations) => {
		let pageChanged = false
		let nowPlayingChanged = false
		for (const { target, addedNodes } of mutations) {
			if (addedNodes.length === 0) continue
			const insideNowPlaying =
				!nowPlayingChanged && isInsideNowPlayingBar(target)
			for (const node of addedNodes) {
				if (!isElement(node)) continue
				const className =
					typeof node.className === 'string' ? node.className : ''
				if (
					!nowPlayingChanged &&
					!node.matches(boxsmixNowPlaying) &&
					(insideNowPlaying || hasNowPlayingContent(node, className))
				) {
					nowPlayingChanged = true
				}
				if (!pageChanged && hasPageContent(node, className)) pageChanged = true
				if (pageChanged && nowPlayingChanged) break
			}
			if (pageChanged && nowPlayingChanged) break
		}
		if (pageChanged) onPageChange()
		if (nowPlayingChanged) onNowPlayingChange()
	})
	observer.observe(root, { childList: true, subtree: true })
	return () => observer.disconnect()
}
