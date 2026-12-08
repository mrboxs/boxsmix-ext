import { searchIconSvg } from '../icons.ts'
import {
	collectionGenreSources,
	summarizeCollectionGenres,
} from './collection-genres.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import type { createGenreDetailsWindow } from './details-window.ts'
import { collectionGenreStyles } from './modal-markup.ts'
import {
	copyGenre,
	smallCopyIcon,
	transitionGenreWindowContent,
} from './modal-ui.ts'
import { genreSearchPath } from './navigation.ts'
import type { FindGenrePlaylist } from './navigation.ts'
import type { GenreTagsSettings } from './settings.ts'
import type { CollectionGenre, GenreCatalog, GenreTrack } from './types.ts'

type Collection = {
	uri: string
	title: string
	coverUrl: string
	isAlbum: boolean
	localCount: number
	catalogTracks: Array<GenreTrack>
}

const itemHeight = 40

function sourceClass(source: string) {
	if (source.startsWith('Spotify')) return 'sp-src-spotify'
	if (source.startsWith('EveryNoise')) return 'sp-src-everynoise'
	return ''
}

export function createCollectionGenreModal(
	deps: GenreTagsDependencies,
	settings: GenreTagsSettings,
	windowView: ReturnType<typeof createGenreDetailsWindow>,
	findPlaylist: FindGenrePlaylist
) {
	const { escapeHtml } = deps
	return async function showPlaylistGenreModal(collection: Collection) {
		const {
			catalogTracks,
			localCount,
			title: collectionTitle,
			coverUrl,
			uri,
			isAlbum,
		} = collection
		const sources = collectionGenreSources(settings)
		const view = windowView.openCollection(
			{
				uri,
				name: collectionTitle,
				artistName: `${catalogTracks.length} tracks analyzed${localCount > 0 ? ` (${localCount} local excluded)` : ''}`,
				coverUrl,
			},
			() => {
				void showPlaylistGenreModal(collection)
			}
		)
		const { modal, content, signal } = view
		let catalog: GenreCatalog | undefined
		const titleCategory = modal.querySelector('.sp-genre-all-title')
		if (titleCategory) {
			titleCategory.textContent = isAlbum ? 'Album Genres' : 'Playlist Genres'
		}
		let styles = modal.querySelector('#sp-pg-optimized-styles')
		if (!styles) {
			styles = document.createElement('style')
			styles.id = 'sp-pg-optimized-styles'
			modal.appendChild(styles)
		}
		styles.textContent = collectionGenreStyles
		const toolbar = document.createElement('div')
		toolbar.id = 'sp-playlist-genre-toolbar'
		toolbar.className = 'sp-playlist-genre-toolbar'
		toolbar.innerHTML = `
              <div class="sp-pg-search-wrap">
                  ${searchIconSvg}
                  <input type="text" class="sp-pg-search-input" placeholder="Search genres...">
                  <button class="sp-pg-search-clear" style="display: none;">&times;</button>
              </div>
      `
		const header = modal.querySelector('.sp-genre-header')
		modal.insertBefore(toolbar, header?.nextSibling ?? null)
		content.style.overflowY = 'auto'
		content.innerHTML = `
          <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; min-height: 120px; gap: 15px;">
              <div class="loader"></div>
              <span id="sp-pg-loading-status" style="color: rgba(255,255,255,0.7); font-size: 14px; font-weight: 500;">Analyzing collection genres...</span>
          </div>
      `
		let visibleGenres: Array<CollectionGenre> = []
		const rendered = new Map<number, HTMLElement>()
		const rowMarkup = new WeakMap<
			CollectionGenre,
			{ title: string; inner: string }
		>()
		let lastStart = -1
		let lastEnd = -1
		function rowHtml(genre: CollectionGenre, index: number, animate: boolean) {
			let markup = rowMarkup.get(genre)
			if (!markup) {
				const title = escapeHtml(deps.data.formatGenreTitle(genre.name), '')
				const inner = `
                  <span class="sp-pg-rank">${genre.rank}.</span>
                  <div class="sp-pg-genre-info">
                      <span class="sp-pg-genre-title" title="${title}">${title}</span>
                  </div>
                  <div class="sp-pg-metric-group">
                      <div class="sp-pg-bar-track">
                          <div class="sp-pg-bar-fill" style="width: ${genre.barWidth};"></div>
                      </div>
                      <span class="sp-pg-stats-badge" data-sources="${escapeHtml(genre.sources.join('|'), '')}">${genre.pctDisplay} (${genre.count})</span>
                  </div>
                  <button class="genre-copy-btn" title="Copy genre">${smallCopyIcon}</button>
        `
				markup = { title, inner }
				rowMarkup.set(genre, markup)
			}
			const animated = animate && index < 25
			const delay = animated ? `animation-delay: ${index * 15}ms;` : ''
			const banned = deps.blacklist
				.getRules()
				.some((rule) => deps.blacklist.matchesRule(genre.name, rule))
			return `<div class="sp-pg-genre-row ${animated ? 'animated' : ''} ${banned ? 'is-blacklisted' : ''}" data-idx="${index}" data-genre="${markup.title}" data-raw-genre="${escapeHtml(genre.name, '')}" data-blacklisted="${banned}" style="position: absolute; top: ${index * itemHeight}px; left: 0; width: 100%; ${delay}">${markup.inner}</div>`
		}
		function renderVisible(animate = false) {
			if (signal.aborted) return
			const list = content.querySelector('#sp-pg-list-wrap')
			if (!list || visibleGenres.length === 0) return
			const scrollTop = content.scrollTop
			const viewportHeight = content.clientHeight || 500
			const start = Math.max(0, Math.floor(scrollTop / itemHeight) - 25)
			const end = Math.min(
				visibleGenres.length - 1,
				Math.ceil((scrollTop + viewportHeight) / itemHeight) + 25
			)
			if (start === lastStart && end === lastEnd && !animate) return
			lastStart = start
			lastEnd = end
			for (const [index, row] of rendered) {
				if (index < start || index > end) {
					row.remove()
					rendered.delete(index)
				}
			}
			let html = ''
			const previousLength = list.children.length
			for (let index = start; index <= end; index++) {
				if (!rendered.has(index)) {
					html += rowHtml(visibleGenres[index], index, animate)
				}
			}
			if (!html) return
			list.insertAdjacentHTML('beforeend', html)
			for (let index = previousLength; index < list.children.length; index++) {
				const row = list.children[index]
				if (row instanceof HTMLElement) {
					rendered.set(Number(row.dataset.idx), row)
				}
			}
		}
		function contentHtml(genres: Array<CollectionGenre>, query: string) {
			rendered.clear()
			lastStart = -1
			lastEnd = -1
			if (genres.length === 0) {
				visibleGenres = []
				return '<div style="color: rgba(255,255,255,0.5); text-align: center; padding: 40px 20px;">No catalog genre tags found for tracks in this collection.</div>'
			}
			const search = query.toLowerCase().trim()
			visibleGenres = search
				? genres.filter((genre) => genre.name.toLowerCase().includes(search))
				: genres
			if (visibleGenres.length === 0) {
				return `<div style="color: rgba(255,255,255,0.5); text-align: center; padding: 30px 20px;">No genres matching "${escapeHtml(query)}"</div>`
			}
			return `<div class="sp-pg-list-wrap" id="sp-pg-list-wrap" style="position: relative; width: 100%; height: ${visibleGenres.length * itemHeight}px;"></div>`
		}

		let tooltip: HTMLElement | undefined
		let tooltipTarget: HTMLElement | undefined
		let tooltipTimer: ReturnType<typeof setTimeout> | undefined
		function removeTooltip() {
			clearTimeout(tooltipTimer)
			tooltipTarget = undefined
			tooltip?.remove()
			tooltip = undefined
		}
		function showTooltip(target: HTMLElement) {
			const labels = target.dataset.sources?.split('|')
			if (!labels?.length || !target.isConnected || signal.aborted) return
			tooltip?.remove()
			const element = document.createElement('div')
			tooltip = element
			element.id = 'sp-pg-floating-tooltip'
			element.className = 'sp-pg-tooltip boxsmix-font-scope'
			element.innerHTML = `
              <div class="sp-pg-tooltip-title">Sources</div>
              <div class="sp-pg-tooltip-list">
                  ${labels
										.map(
											(label) => `
                      <div class="sp-pg-tooltip-source ${sourceClass(label)}">
                          <span class="sp-pg-source-dot ${sourceClass(label)}"></span>
                          <span>${escapeHtml(label)}</span>
                      </div>
                  `
										)
										.join('')}
              </div>
        `
			document.body.appendChild(element)
			const anchor = target.getBoundingClientRect()
			const rect = element.getBoundingClientRect()
			let top = anchor.top - rect.height - 6
			if (top < content.getBoundingClientRect().top + 4) top = anchor.bottom + 6
			if (top + rect.height > window.innerHeight - 10) {
				top = Math.max(10, anchor.top - rect.height - 6)
			}
			const left = Math.min(
				window.innerWidth - rect.width - 10,
				Math.max(10, anchor.left + (anchor.width - rect.width) / 2)
			)
			element.style.top = `${top}px`
			element.style.left = `${left}px`
			requestAnimationFrame(() => element.classList.add('sp-visible'))
		}
		content.addEventListener(
			'mouseover',
			(event) => {
				if (
					content.classList.contains('is-scrolling') ||
					!(event.target instanceof Element)
				) {
					return
				}
				const target = event.target.closest<HTMLElement>('.sp-pg-stats-badge')
				if (!target || target === tooltipTarget) return
				clearTimeout(tooltipTimer)
				tooltipTarget = target
				tooltipTimer = setTimeout(() => showTooltip(target), 350)
			},
			{ signal }
		)
		content.addEventListener(
			'mouseout',
			(event) => {
				if (!(event.target instanceof Element)) return
				const target = event.target.closest('.sp-pg-stats-badge')
				if (
					target &&
					(!(event.relatedTarget instanceof Node) ||
						!target.contains(event.relatedTarget))
				) {
					removeTooltip()
				}
			},
			{ signal }
		)
		content.addEventListener(
			'click',
			(event) => {
				if (!(event.target instanceof Element)) return
				const row = event.target.closest<HTMLElement>('.sp-pg-genre-row')
				const name = row?.dataset.genre
				if (!name) return
				const button = event.target.closest<HTMLElement>('.genre-copy-btn')
				if (button) {
					event.stopPropagation()
					removeTooltip()
					copyGenre(button, name)
					return
				}
				const raw = row.dataset.rawGenre ?? name
				if (windowView.isBlocking()) {
					removeTooltip()
					windowView.editBlockedGenre(raw)
				} else if (
					event.target.closest('.sp-pg-genre-title, .sp-pg-genre-info')
				) {
					removeTooltip()
					const playlist = findPlaylist(
						raw,
						settings.useGenrePlaylistDatabase ? catalog : undefined
					)
					deps.navigate(
						playlist?.path ?? playlist?.fallbackPath ?? genreSearchPath(raw)
					)
				}
			},
			{ signal }
		)

		let scrollingTimer: ReturnType<typeof setTimeout> | undefined
		let scrollFrame = 0
		let searchFrame = 0
		content.addEventListener(
			'scroll',
			() => {
				removeTooltip()
				content.classList.add('is-scrolling')
				clearTimeout(scrollingTimer)
				scrollingTimer = setTimeout(
					() => content.classList.remove('is-scrolling'),
					120
				)
				if (!scrollFrame) {
					scrollFrame = requestAnimationFrame(() => {
						scrollFrame = 0
						renderVisible()
					})
				}
			},
			{ passive: true, signal }
		)
		window.addEventListener('resize', () => renderVisible(), {
			passive: true,
			signal,
		})
		signal.addEventListener(
			'abort',
			() => {
				removeTooltip()
				clearTimeout(scrollingTimer)
				cancelAnimationFrame(scrollFrame)
				cancelAnimationFrame(searchFrame)
				content.classList.remove('is-scrolling')
				toolbar.remove()
			},
			{ once: true }
		)
		try {
			let genres: Array<CollectionGenre> = []
			if (catalogTracks.length > 0) {
				const status = content.querySelector('#sp-pg-loading-status')
				const rows = await deps.source.getCollectionGenres(
					catalogTracks,
					(progress) => {
						if (!signal.aborted && status) {
							status.textContent = `Analyzing collection genres... (${progress})`
						}
					},
					sources
				)
				if (signal.aborted) return
				catalog = await deps.data.getGenreMapping()
				genres = summarizeCollectionGenres(
					catalogTracks,
					rows,
					sources,
					catalog,
					deps.data
				)
			}
			if (signal.aborted) return
			transitionGenreWindowContent(
				view,
				contentHtml(genres, ''),
				() => renderVisible(true),
				() => renderVisible(),
				true
			)
			const search = toolbar.querySelector<HTMLInputElement>(
				'.sp-pg-search-input'
			)
			const clear = toolbar.querySelector<HTMLElement>('.sp-pg-search-clear')
			if (!search || !clear) return
			const runSearch = () => {
				clear.style.display = search.value.length > 0 ? 'block' : 'none'
				content.scrollTop = 0
				content.innerHTML = contentHtml(genres, search.value)
				renderVisible()
			}
			search.addEventListener(
				'input',
				() => {
					removeTooltip()
					cancelAnimationFrame(searchFrame)
					searchFrame = requestAnimationFrame(runSearch)
				},
				{ signal }
			)
			clear.addEventListener(
				'click',
				() => {
					removeTooltip()
					search.value = ''
					runSearch()
					search.focus()
				},
				{ signal }
			)
		} catch (error) {
			if (signal.aborted) return
			console.error('[BoxsMix] Playlist genre analysis failed:', error)
			content.innerHTML =
				'<div style="color: rgba(241,94,108,0.9); text-align: center; padding: 40px 20px;">Failed to analyze collection genres.</div>'
		}
	}
}
