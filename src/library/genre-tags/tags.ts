import { firstNonempty } from '../track-format.ts'
import { wait } from '../effects.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import type { createDisplayGenres } from './display-genres.ts'
import { genreSearchPath } from './navigation.ts'
import type { FindGenrePlaylist } from './navigation.ts'
import { orderArtistPageGenres, orderNowPlayingGenres } from './order.ts'
import type { GenreTagsSettings } from './settings.ts'
import type {
	DisplayGenre,
	GenreCatalog,
	GenreDetails,
	GenreMap,
	GenreTrack,
} from './types.ts'

export const genreTagStyles = `
    .boxsmix-genre-container:empty{display:none!important}
    .boxsmix-track-info:has(> .boxsmix-genre-container:not(:empty)){line-height:15px}
    .boxsmix-track-info:has(> .boxsmix-genre-container:not(:empty)):has([data-testid="context-item-info-quality"]){gap:0px!important;row-gap:0px!important;line-height:13px!important}
    .boxsmix-track-info:has(> .boxsmix-genre-container:not(:empty)):has([data-testid="context-item-info-quality"]) [data-encore-id="text"]{line-height:14px!important}
    .boxsmix-track-info:has(> .boxsmix-genre-container:not(:empty)):has([data-testid="context-item-info-quality"]) [data-testid="context-item-info-quality"],.boxsmix-track-info:has(> .boxsmix-genre-container:not(:empty)):has([data-testid="context-item-info-quality"]) [data-testid="context-item-info-quality"] button{line-height:13px!important;padding-top:0px!important;padding-bottom:0px!important;min-height:0px!important;height:auto!important}
    .boxsmix-track-info:has(> .boxsmix-genre-container:not(:empty)):has([data-testid="context-item-info-quality"]) .boxsmix-np-container > span{line-height:14px!important}
    .boxsmix-track-info:has(> .boxsmix-genre-container:not(:empty)):has([data-testid="context-item-info-quality"]) > .boxsmix-genre-container{line-height:14px!important;margin-top:0px!important}
`

export function getPlayingGenreDetails(track: GenreTrack): GenreDetails {
	const images = track.album?.images
	return {
		uri: track.uri,
		name: firstNonempty(track.metadata?.title, track.name) ?? 'Unknown Track',
		artistName:
			firstNonempty(
				track.metadata?.artist_name,
				track.artists?.map((artist) => artist.name).join(', ')
			) ?? 'Unknown Artist',
		coverUrl:
			firstNonempty(
				track.metadata?.image_url,
				images?.[1]?.url,
				images?.[0]?.url
			) ?? '',
		track,
	}
}

export function createGenreTagsView(
	deps: GenreTagsDependencies,
	settings: GenreTagsSettings,
	display: ReturnType<typeof createDisplayGenres>,
	findPlaylist: FindGenrePlaylist,
	showDetails: (details: GenreDetails, genres: GenreMap) => void
) {
	const nowPlayingDetails = new WeakMap<
		HTMLElement,
		{ details: GenreDetails; genres: GenreMap }
	>()
	const artistCache = new Map<string, GenreMap>()
	const pendingArtists = new Map<string, symbol>()
	let displayRevision = 0
	let artistRevision = 0

	function appendLinks(
		container: HTMLElement,
		genres: ReadonlyArray<DisplayGenre>,
		catalog: GenreCatalog,
		artistPage = false
	) {
		genres.forEach((item, index) => {
			if (index > 0) {
				const separator = artistPage ? ',' : settings.genreSeparator
				const span = document.createElement('span')
				span.textContent = separator === ',' ? ', ' : separator
				if (separator !== ',') {
					span.style.margin = separator === ' ' ? '0 2px' : '0 4px'
				}
				container.appendChild(span)
			}
			const searchPath = genreSearchPath(item.name)
			const playlist = findPlaylist(
				item.name,
				settings.useGenrePlaylistDatabase ? catalog : undefined
			)
			const href =
				playlist?.path ??
				(!artistPage ? playlist?.uri : undefined) ??
				searchPath
			const link = document.createElement('a')
			link.setAttribute('href', href)
			link.title = `Source: ${[...item.sources].join(' & ')}`
			link.textContent = item.name.replace(/\b\w/g, (letter) =>
				letter.toUpperCase()
			)
			link.style.cssText = artistPage
				? 'color: var(--spice-subtext); font-size: 1rem; text-decoration: none; transition: color 0.2s;'
				: 'color: var(--spice-subtext); text-decoration: none; cursor: pointer;'
			if (artistPage) link.className = 'main-entityHeader-genreLink'
			else link.dataset.uri = href
			link.addEventListener('mouseover', () => {
				link.style.color = 'var(--spice-text)'
			})
			link.addEventListener('mouseout', () => {
				link.style.color = 'var(--spice-subtext)'
			})
			link.addEventListener('click', (event) => {
				event.preventDefault()
				event.stopPropagation()
				deps.navigate(playlist?.path ?? playlist?.fallbackPath ?? searchPath)
			})
			container.appendChild(link)
		})
	}

	function attachNowPlayingGenres(target: HTMLElement) {
		const grid = window
			.getComputedStyle(target)
			.getPropertyValue('grid-template')
		const [rows, ...cols] = grid.split('/')
		const genreRow = '"genres genres"'
		if (cols.length > 0 && !rows.includes(genreRow)) {
			target.style.setProperty(
				'grid-template',
				`${rows.trim().replace(/;$/, '').trim()} ${genreRow} / ${cols.join('/').trim()}`
			)
		}
		target.classList.add('boxsmix-track-info')
		const existing = target.querySelector<HTMLElement>(
			'.boxsmix-genre-container'
		)
		if (existing) return existing

		const container = document.createElement('div')
		container.className = 'boxsmix-genre-container ellipsis-one-line'
		container.style.cssText =
			'font-size: 12px; color: var(--spice-subtext); grid-area: genres; width: 100%; min-width: 0; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 1;'
		container.addEventListener('contextmenu', (event) => {
			event.preventDefault()
			event.stopPropagation()
			const item = nowPlayingDetails.get(container)
			if (item && item.genres.size > 0) showDetails(item.details, item.genres)
		})
		target.appendChild(container)
		return container
	}

	function removeNowPlayingGenres() {
		document
			.querySelectorAll('.boxsmix-genre-container')
			.forEach((element) => element.remove())
		document
			.querySelectorAll('.boxsmix-track-info')
			.forEach((element) => element.classList.remove('boxsmix-track-info'))
	}

	async function displayGenreTags() {
		const revision = ++displayRevision
		if (!settings.showGenreTags || !settings.showGenreTagsNowPlaying) {
			removeNowPlayingGenres()
			return
		}

		let retryDelay = 200
		for (
			let attempt = 0;
			attempt < 10 && revision === displayRevision;
			attempt++
		) {
			const track = deps.getPlayingTrack()
			if (track?.uri && deps.uri.isLocalTrack(track.uri)) {
				removeNowPlayingGenres()
				return
			}
			const trackInfo = deps.getNowPlayingTrackInfo()
			if (!track?.uri || !trackInfo) {
				await wait(retryDelay)
				retryDelay = Math.min(retryDelay * 1.5, 3000)
				continue
			}

			const isCurrent = () =>
				revision === displayRevision &&
				deps.getPlayingTrack()?.uri === track.uri
			let container = attachNowPlayingGenres(trackInfo)
			const cached = display.isTrackCached(track.uri)
			if (container.dataset.uri !== track.uri) {
				nowPlayingDetails.delete(container)
				container.dataset.uri = track.uri
				container.style.transition = 'none'
				container.style.opacity = cached ? '1' : '0'
				container.textContent = 'ㅤ'
			}
			try {
				const genres = await display.fetchDisplayGenres(track)
				const catalog = genres.size > 0 ? await deps.data.getGenreMapping() : []
				if (!isCurrent()) return
				if (!container.isConnected) {
					const currentTrackInfo = deps.getNowPlayingTrackInfo()
					if (!currentTrackInfo) return
					container = attachNowPlayingGenres(currentTrackInfo)
					container.dataset.uri = track.uri
				}
				nowPlayingDetails.set(container, {
					details: getPlayingGenreDetails(track),
					genres,
				})
				container.replaceChildren()
				appendLinks(
					container,
					orderNowPlayingGenres(genres, (name) =>
						deps.data.isMood(deps.data.normalizeGenre(name))
					),
					catalog
				)
				if (cached || genres.size === 0) {
					container.style.transition = 'none'
					container.style.opacity = '1'
				} else {
					requestAnimationFrame(() => {
						if (!isCurrent()) return
						container.style.transition = 'opacity 0.1s ease-in'
						container.style.opacity = '1'
					})
				}
			} catch (error) {
				if (isCurrent()) {
					container.replaceChildren()
					nowPlayingDetails.delete(container)
					container.style.opacity = '1'
					console.error('Error loading Now Playing genres:', error)
				}
			}
			return
		}
	}

	const artistHeaderSelector = 'div.main-entityHeader-headerText'
	const artistGenreSelector = '.boxsmix-artist-genres'
	const loading =
		'<span>Genres : </span><span style="opacity: 0.6;">Loading...</span>'

	async function updateArtistPageGenres(retryCount = 0) {
		const currentUri = deps.getCurrentUri()
		if (
			!settings.showGenreTags ||
			!settings.showGenreTagsArtistPage ||
			!currentUri ||
			!(
				deps.uri.isArtist(currentUri) ||
				currentUri.startsWith('spotify:artist:')
			)
		) {
			document.querySelector(artistGenreSelector)?.remove()
			return
		}
		const artistId = currentUri.split(':')[2]
		const revision = artistRevision
		const isCurrent = () =>
			revision === artistRevision &&
			deps.getCurrentUri() === currentUri &&
			settings.showGenreTags &&
			settings.showGenreTagsArtistPage
		const header =
			document.querySelector<HTMLElement>(artistHeaderSelector) ??
			document.querySelector(
				'[data-testid="entity-header"] [data-testid="adaptiveEntityTitle"]'
			)?.parentElement ??
			document.querySelector('[data-testid="adaptiveEntityTitle"]')
				?.parentElement ??
			document.querySelector('[data-testid="entity-header"] h1')?.parentElement

		if (!header) {
			if (retryCount < 8) {
				setTimeout(() => {
					if (isCurrent()) void updateArtistPageGenres(retryCount + 1)
				}, 150)
			}
			return
		}

		let container = header.querySelector<HTMLElement>(artistGenreSelector)
		if (!container) {
			document.querySelector(artistGenreSelector)?.remove()
			container = document.createElement('div')
			container.className =
				'main-entityHeader-detailsText boxsmix-artist-genres'
			container.style.cssText =
				'display: block; font-size: 1rem; color: var(--spice-subtext); margin-top: 4px; margin-bottom: 4px;'
			const title = header.querySelector(
				'[data-testid="adaptiveEntityTitle"], h1'
			)
			const details =
				header.querySelector('span.main-entityHeader-detailsText') ??
				title?.nextElementSibling
			header.insertBefore(container, details ?? null)
		}
		if (container.dataset.artistId !== artistId) {
			container.dataset.artistId = artistId
			container.dataset.status = 'loading'
			delete container.dataset.retried
			container.innerHTML = loading
		}
		if (container.dataset.status === 'loaded' || pendingArtists.has(artistId)) {
			return
		}

		const request = Symbol()
		pendingArtists.set(artistId, request)
		const currentContainer = () => {
			const liveContainer =
				document.querySelector<HTMLElement>(artistGenreSelector)
			return isCurrent() && liveContainer?.dataset.artistId === artistId
				? liveContainer
				: null
		}
		try {
			const catalog = await deps.data.getGenreMapping()
			const render = (genres: GenreMap) => {
				const element = currentContainer()
				if (!element || genres.size === 0) return
				element.innerHTML = '<span>Genres : </span>'
				appendLinks(element, orderArtistPageGenres(genres), catalog, true)
				element.dataset.status = 'loaded'
			}
			const cached = artistCache.get(artistId)
			if (cached) {
				render(cached)
				return
			}
			let name = await deps.source
				.getArtistName(`spotify:artist:${artistId}`)
				.catch(() => undefined)
			for (let attempt = 0; !name && attempt < 10 && isCurrent(); attempt++) {
				const title =
					header.querySelector<HTMLElement>(
						'h1, [data-testid="adaptiveEntityTitle"], [data-encore-id="adaptiveTitle"]'
					) ??
					document.querySelector<HTMLElement>(
						'[data-testid="entity-header"] [data-testid="adaptiveEntityTitle"], [data-testid="adaptiveEntityTitle"], h1'
					)
				name = title?.innerText.trim()
				if (!name) await wait(100)
			}
			if (revision !== artistRevision) return
			const { genres, fetchFailed } = await display.fetchArtistGenres(
				artistId,
				firstNonempty(name) ?? 'This Artist',
				render
			)
			if (revision !== artistRevision) return
			if (genres.size > 0) {
				artistCache.set(artistId, genres)
				render(genres)
			} else {
				const element = currentContainer()
				if (!element) return
				element.innerHTML =
					'<span>Genres : </span><span style="opacity: 0.6;">No genres found</span>'
				if (!element.dataset.retried && !fetchFailed) {
					setTimeout(() => {
						if (isCurrent() && element.isConnected) {
							void updateArtistPageGenres()
						}
					}, 2000)
				}
				element.dataset.retried = 'true'
			}
		} catch (error) {
			console.error('Error in updateArtistPageGenres:', error)
			const element = currentContainer()
			if (element) {
				element.innerHTML =
					'<span>Genres : </span><span style="opacity: 0.6;">Error loading genres</span>'
			}
		} finally {
			if (pendingArtists.get(artistId) === request) {
				pendingArtists.delete(artistId)
			}
		}
	}

	return {
		displayGenreTags,
		reconcileNowPlayingTags: (
			trackUri: string,
			trackInfo: HTMLElement | null
		) => {
			if (
				!settings.showGenreTags ||
				!settings.showGenreTagsNowPlaying ||
				!trackInfo
			) {
				return
			}
			const container = trackInfo.querySelector<HTMLElement>(
				'.boxsmix-genre-container'
			)
			if (container?.dataset.uri !== trackUri) void displayGenreTags()
		},
		updateArtistPageGenres,
		invalidate() {
			displayRevision++
			artistRevision++
			artistCache.clear()
			pendingArtists.clear()
			document.querySelector(artistGenreSelector)?.remove()
		},
	}
}
