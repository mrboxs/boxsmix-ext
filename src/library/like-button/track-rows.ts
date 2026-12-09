import { getTracklistTrackUri } from '../../spotify/tracklist-host.ts'
import type { LikeButtonDependencies } from './dependencies.ts'
import { nativeButtonClasses } from './mounts.ts'
import type { LikeMounts } from './mounts.ts'
import { getDomArtistIds, isLikeTrackUri, rowSelector } from './tracks.ts'

const tracklistSelector =
	'.main-trackList-indexable, .main-trackList-trackList, div[data-testid="track-list"], div[aria-label*="search results" i], div[role="grid"]:not([aria-colcount="1"])'
const recommendations =
	'[data-testid*="recommend" i], [aria-label*="recommend" i], .playlist-playlist-playlistRecommendations'
const nativeAddSelector =
	'button[data-testid="add-button"], button[aria-checked]:not(.boxsmix-like-button)'

export function createTrackRowLikes(
	mounts: LikeMounts,
	deps: Pick<LikeButtonDependencies, 'getCurrentUri' | 'isArtist' | 'isAlbum'>
) {
	let reservedMargin = 44
	function measureMargin(button?: HTMLElement | null) {
		const native =
			button ??
			document.querySelector<HTMLElement>(
				`.main-trackList-trackListRow :is(${nativeAddSelector}), div[role="row"] :is(${nativeAddSelector})`
			)
		if (native?.isConnected) {
			const { width } = native.getBoundingClientRect()
			if (width > 0) {
				const { marginLeft, marginRight } = window.getComputedStyle(native)
				reservedMargin = Math.round(
					width +
						(parseFloat(marginLeft) || 0) +
						(parseFloat(marginRight) || 0) +
						12
				)
			}
		}
		return reservedMargin
	}

	function add(row: HTMLElement) {
		const target =
			(row.matches('[role="row"][aria-rowindex]')
				? row.querySelector<HTMLElement>('.main-trackList-trackListRow')
				: null) ?? row
		const cell = Array.from(
			target.querySelectorAll<HTMLElement>('[role="gridcell"]')
		).at(-1)
		if (
			!cell ||
			!target.closest(tracklistSelector) ||
			target.closest(recommendations) ||
			target.querySelector('[data-testid="add-to-playlist-button"]')
		) {
			mounts.remove('trackRows', target)
			return
		}
		const dataUri = target.dataset.spTrackUri
		const uri = isLikeTrackUri(dataUri) ? dataUri : getTracklistTrackUri(target)
		if (!isLikeTrackUri(uri)) {
			mounts.remove('trackRows', target)
			return
		}

		let duration: Element | undefined
		let nativeAdd: HTMLElement | null | undefined
		let nativeWrapper: Element | undefined
		for (const child of cell.children) {
			if (child.classList.contains('likeControl-wrapper')) continue
			if (
				!duration &&
				(/^\s*\d{1,2}:\d{2}\s*$/.test(child.textContent) ||
					child.getAttribute('data-encore-id') === 'text')
			) {
				duration = child
				continue
			}
			const button =
				child instanceof HTMLButtonElement
					? child
					: child.querySelector('button')
			if (!button || button.classList.contains('boxsmix-like-button')) continue
			const label = button.getAttribute('aria-label') ?? ''
			if (
				button.hasAttribute('aria-haspopup') ||
				button.dataset.testid === 'more-button' ||
				label.toLowerCase().includes('more')
			) {
				continue
			}
			if (
				button.hasAttribute('aria-checked') ||
				button.dataset.testid === 'add-button' ||
				/add|save|playlist|library|liked/i.test(label)
			) {
				nativeAdd = button
				nativeWrapper = child
				break
			}
		}
		const fallbackMargin = measureMargin(nativeAdd)
		const artists = getDomArtistIds(target)
		if (artists.length === 0) {
			const page = deps.getCurrentUri()
			if (page && deps.isArtist(page)) {
				const id = page.split(':')[2]
				if (id) artists.push(id)
			} else if (page && deps.isAlbum(page)) {
				artists.push(
					...getDomArtistIds(
						document,
						'[data-testid="creator-link"][href*="/artist/"], .main-entityHeader-headerText a[href*="/artist/"], [data-testid="entity-header"] a[href*="/artist/"]'
					)
				)
			}
		}

		const album = target.querySelector('a[href^="/album/"]')
		const localAlbum = uri.startsWith('spotify:local:')
			? target.querySelector('[aria-colindex="3"], .Ls6nEJWHqujNmm7FHebW')
			: null
		mounts.show(
			'trackRows',
			{
				key: target,
				parent: cell,
				before: nativeWrapper ?? duration ?? cell.firstChild,
			},
			{
				uri,
				className: nativeButtonClasses(
					nativeAdd ?? cell.querySelector('button:not(.boxsmix-like-button)')
				),
				style: { marginRight: `${nativeAdd ? 12 : fallbackMargin}px` },
				context: {
					id: album?.getAttribute('href')?.split('?')[0].split('/album/')[1],
					name: (album ?? localAlbum)?.textContent.trim(),
				},
				artistIds: artists,
			}
		)
	}

	function scan(
		root: ParentNode = document.querySelector('.Root__main-view, main') ??
			document.body
	) {
		root.querySelectorAll<HTMLElement>(rowSelector).forEach(add)
	}

	return { add, scan }
}
