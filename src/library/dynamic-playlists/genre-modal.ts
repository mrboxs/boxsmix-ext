import { GENRE_MAPPINGS } from '../data/genre-data.ts'
import { firstNonempty } from '../track-format.ts'
import type { DynamicPlaylistDependencies } from './dependencies.ts'
import { createOverlay, requiredElement } from './dialog-dom.ts'
import { readSourceTracks } from './sources.ts'
import type {
	DynamicSource,
	DynamicTrack,
	GenreFilterSettings,
	GenreTag,
	RawTrackGenres,
	TrackGenreMap,
} from './types.ts'
import { genreFilterMarkup } from './genre-markup.ts'

type GenreRows = ReadonlyMap<string, RawTrackGenres>
type GenreDetails = {
	name: string
	isTrusted: boolean
	count: number
	artists: Set<string>
	isMapped: boolean
	isSelfTitle: boolean
}
type VirtualGenreItem = { top: number; height: number } & (
	| { type: 'row'; genres: Array<string>; isDetected: boolean }
	| { type: 'header'; text: string }
	| { type: 'empty'; text: string }
)

export async function showDynamicGenreFilterModal(
	sources: Array<DynamicSource>,
	currentFilters: GenreFilterSettings,
	onScanComplete: (genres: Array<string>) => void,
	deps: Pick<DynamicPlaylistDependencies, 'genres' | 'sources' | 'ui'>
) {
	const {
		buildGenreSearchMatchSet,
		buildTrackGenresForFilter,
		fetchAllTrackGenres,
		filterTracksByGenres,
		getFilterCatalogSubgenresPool,
		getGenreFilterSources,
		getGenreMapping,
		getSubgenreParentLabel,
		hasCachedGenres,
		isMappedGenre,
		isSpotifyTrackExcludedConcept,
		normalizeGenre,
		resolveGenreForFilter,
		saveGenreFilterSources,
		showGenreFilterSettingsModal,
		translateGenreSelectionForGrouping,
	} = deps.genres
	const { escapeHtml } = deps.ui
	const genrePlaylistsCache = await getGenreMapping()
	genrePlaylistsCache._normalizedSet ??= new Set(
		genrePlaylistsCache.map((item) => normalizeGenre(item.genre))
	)

	return new Promise<GenreFilterSettings | null>((resolve) => {
		const overlay = createOverlay('dynamic-genre-filter-overlay')
		overlay.className = 'boxsmix-font-scope'
		overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background-color: rgba(0, 0, 0, 0.7); z-index: 2006;
            display: flex; justify-content: center; align-items: center;
            backdrop-filter: blur(5px);
            -webkit-backdrop-filter: blur(5px);
            opacity: 0;
            transition: opacity 0.2s ease;
        `

		const modalContainer = document.createElement('div')
		modalContainer.className =
			'boxsmix-dynamic-genre-filter-modal boxsmix-modal-container boxsmix-font-scope'
		modalContainer.style.cssText = `
            box-sizing: border-box !important;
            position: relative !important;
            z-index: 2007;
            width: min(750px, 92vw) !important;
            max-width: 750px !important;
            min-width: min(340px, 92vw) !important;
            height: min(780px, 88vh) !important;
            max-height: 90vh !important;
            flex-shrink: 0 !important;
            background-color: #181818 !important;
            color: var(--spice-text, #ffffff);
            border-radius: 25px;
            border: 2px solid #282828;
            display: flex;
            flex-direction: column;
            box-shadow: 0 16px 48px rgba(0,0,0,0.5);
            overflow: hidden;
        `

		const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

		const safeFilters = currentFilters

		let selectedGenres = safeFilters.selectedGenres
			? [...safeFilters.selectedGenres]
			: []
		let excludedGenres = safeFilters.excludedGenres
			? [...safeFilters.excludedGenres]
			: []
		const selectedSet = new Set(selectedGenres)
		const excludedSet = new Set(excludedGenres)

		let matchAllGenres = safeFilters.matchAllGenres
		let groupGenres = safeFilters.groupGenres ?? true
		let filterNoise = safeFilters.filterNoise ?? true
		let rawDetectedGenres = safeFilters.detectedGenres
			? [...safeFilters.detectedGenres]
			: []
		let detectedGenres: Array<string> = []
		let detectedSet = new Set<string>()
		let ungroupedDetectedGenres: Array<string> = []
		let ungroupedDetectedSet = new Set<string>()

		let gfSources = getGenreFilterSources()
		let sourceRevision = 0
		let isClosing = false
		const isOpen = () => !isClosing && modalContainer.isConnected

		const syncSets = () => {
			selectedSet.clear()
			excludedSet.clear()
			for (const genre of selectedGenres) selectedSet.add(genre)
			for (const genre of excludedGenres) excludedSet.add(genre)
		}

		const resolveSavedList = (
			list: Array<string>,
			useGrouping = groupGenres
		) => {
			if (list.length === 0) return []
			const onlySpTrack =
				gfSources.spotify_track &&
				!gfSources.spotify_artist &&
				!gfSources.everynoise_artist &&
				!gfSources.deezer
			const defaultSrc = onlySpTrack ? 'spotify_track' : 'deezer'
			const out = new Set<string>()
			for (const item of list) {
				if (onlySpTrack && isSpotifyTrackExcludedConcept(item)) continue
				const resolved = resolveGenreForFilter(
					item,
					defaultSrc,
					useGrouping,
					filterNoise,
					genrePlaylistsCache
				)
				resolved.forEach((r) => out.add(r))
			}
			return Array.from(out)
		}

		if (rawDetectedGenres.length > 0) {
			detectedGenres = resolveSavedList(rawDetectedGenres, groupGenres)
			detectedSet = new Set(detectedGenres)
			ungroupedDetectedGenres = groupGenres
				? resolveSavedList(rawDetectedGenres, false).filter(
						(g) => !detectedSet.has(g)
					)
				: []
			ungroupedDetectedSet = new Set(ungroupedDetectedGenres)
		}

		const scan = { scanned: false, scanning: false }
		const groupedCatalogGenres = Object.keys(GENRE_MAPPINGS).toSorted()
		const groupedCatalogSet = new Set(groupedCatalogGenres)
		const getCatalogGenresList = () =>
			groupGenres
				? groupedCatalogGenres
				: getFilterCatalogSubgenresPool(genrePlaylistsCache)
		let lastScanResult: GenreRows | null = null
		let scannedTracks: Array<DynamicTrack> = []
		let cachedFetchedTracks: Array<DynamicTrack> | null = null
		const genreCounts = new Map<string, number>()
		const ungroupedGenreCounts = new Map<string, number>()
		const currentTrackGenreMap = new Map<
			string,
			Array<GenreTag>
		>() as TrackGenreMap

		const updateStats = () => {
			const statsContainer = shadowRoot.querySelector<HTMLElement>(
				'.genre-stats-footer'
			)
			if (!statsContainer) return

			if (scannedTracks.length === 0) {
				statsContainer.innerHTML = ''
				return
			}

			let tracksWithGenresCount = 0
			currentTrackGenreMap.forEach((genres) => {
				if (genres.length > 0) tracksWithGenresCount++
			})

			const filteredTracks = filterTracksByGenres(
				scannedTracks,
				selectedGenres,
				excludedGenres,
				currentTrackGenreMap,
				matchAllGenres
			)

			statsContainer.innerHTML = `
                <span class="stat-item">Total tracks: ${tracksWithGenresCount}(${scannedTracks.length})</span>
                <span class="stat-item">Filtered tracks: ${filteredTracks.length}</span>
            `
		}

		const measureCanvas = document.createElement('canvas')
		const measureCtx = measureCanvas.getContext('2d')
		const pillWidthCache = new Map<string, number>()

		const getDynamicPillWidth = (genreName: string, isDetected: boolean) => {
			if (!measureCtx) return 100
			const countVal = isDetected
				? (genreCounts.get(genreName) ??
					ungroupedGenreCounts.get(genreName) ??
					'-')
				: null
			const isSurfacedSub =
				groupGenres &&
				!detectedSet.has(genreName) &&
				!groupedCatalogSet.has(genreName)
			const parentLabel = isSurfacedSub ? getSubgenreParentLabel(genreName) : ''
			const cacheKey = `${genreName}\0${isDetected ? countVal : ''}\0${parentLabel}`
			let cached = pillWidthCache.get(cacheKey)
			if (cached !== undefined) return cached

			measureCtx.font = "500 13px 'SpotifyMixUI', sans-serif"
			const textWidth = Math.ceil(measureCtx.measureText(genreName).width)

			let parentTagWidth = 0
			if (parentLabel) {
				measureCtx.font = "400 11px 'SpotifyMixUI', sans-serif"
				parentTagWidth =
					Math.ceil(measureCtx.measureText(parentLabel).width) + 12 + 6
			}

			if (isDetected) {
				measureCtx.font = "400 12px 'SpotifyMixUI', sans-serif"
				const badgeTextW = Math.ceil(
					measureCtx.measureText(String(countVal)).width
				)
				const badgeW = Math.max(24, badgeTextW + 18)
				cached = 10 + textWidth + parentTagWidth + 6 + badgeW + 6 + 4
			} else {
				cached = 12 + textWidth + parentTagWidth + 12 + 4
			}

			pillWidthCache.set(cacheKey, cached)
			return cached
		}

		let virtualItems: Array<VirtualGenreItem> = []
		let totalVirtualHeight = 0
		const renderedItems = new Map<number, HTMLElement>()
		let lastStartIdx = -1
		let lastEndIdx = -1
		let lastContainerW = 0

		const buildVirtualItems = () => {
			const container = shadowRoot.querySelector<HTMLElement>(
				'.genre-list-container'
			)
			if (!container) return
			const rawW = container.clientWidth || 660
			lastContainerW = rawW
			const availWidth = Math.max(200, rawW - 16)
			const GAP = 8

			const searchInput =
				shadowRoot.querySelector<HTMLInputElement>('.search-bar')
			const searchTerm = searchInput
				? searchInput.value.trim().toLowerCase()
				: ''

			const aliasMatchedSet = searchTerm
				? buildGenreSearchMatchSet(searchTerm, groupGenres)
				: null
			const subAliasSet =
				searchTerm && groupGenres
					? buildGenreSearchMatchSet(searchTerm, false)
					: aliasMatchedSet

			const matchesSearch = (g: string, aliasSet = aliasMatchedSet) => {
				if (!searchTerm) return true
				const lower = g.toLowerCase()
				return (
					lower.includes(searchTerm) ||
					aliasSet?.has(lower) === true ||
					aliasSet?.has(normalizeGenre(lower)) === true
				)
			}

			let filteredDetected
			let filteredCommon

			if (!searchTerm) {
				const activeDetSubs = groupGenres
					? ungroupedDetectedGenres.filter(
							(g) => selectedSet.has(g) || excludedSet.has(g)
						)
					: []
				filteredDetected =
					activeDetSubs.length > 0
						? [...detectedGenres, ...activeDetSubs]
						: detectedGenres

				const baseCommon = getCatalogGenresList().filter(
					(g) => !detectedSet.has(g)
				)
				const activeCommonSubs = groupGenres
					? getFilterCatalogSubgenresPool(genrePlaylistsCache).filter(
							(g) =>
								!detectedSet.has(g) &&
								!ungroupedDetectedSet.has(g) &&
								!groupedCatalogSet.has(g) &&
								(selectedSet.has(g) || excludedSet.has(g))
						)
					: []
				filteredCommon =
					activeCommonSubs.length > 0
						? [...baseCommon, ...activeCommonSubs]
						: baseCommon
			} else {
				const mainDet = detectedGenres.filter((g) =>
					matchesSearch(g, aliasMatchedSet)
				)
				const subDet = groupGenres
					? ungroupedDetectedGenres.filter((g) => matchesSearch(g, subAliasSet))
					: []
				filteredDetected = subDet.length > 0 ? [...mainDet, ...subDet] : mainDet

				const mainCommon = getCatalogGenresList().filter(
					(g) => !detectedSet.has(g) && matchesSearch(g, aliasMatchedSet)
				)
				const subCommon = groupGenres
					? getFilterCatalogSubgenresPool(genrePlaylistsCache).filter(
							(g) =>
								!detectedSet.has(g) &&
								!ungroupedDetectedSet.has(g) &&
								!groupedCatalogSet.has(g) &&
								matchesSearch(g, subAliasSet)
						)
					: []
				filteredCommon =
					subCommon.length > 0 ? [...mainCommon, ...subCommon] : mainCommon
			}

			const items: Array<VirtualGenreItem> = []
			let currentY = 0

			const packSectionRows = (list: Array<string>, isDetected: boolean) => {
				let row: Array<string> = []
				let rowW = 0
				for (const g of list) {
					const w = getDynamicPillWidth(g, isDetected)
					if (row.length > 0 && rowW + GAP + w > availWidth) {
						items.push({
							type: 'row',
							top: currentY,
							height: 38,
							genres: row,
							isDetected,
						})
						currentY += 38
						row = [g]
						rowW = w
					} else {
						rowW = row.length > 0 ? rowW + GAP + w : w
						row.push(g)
					}
				}
				if (row.length > 0) {
					items.push({
						type: 'row',
						top: currentY,
						height: 38,
						genres: row,
						isDetected,
					})
					currentY += 38
				}
			}

			if (detectedGenres.length > 0) {
				items.push({
					type: 'header',
					top: currentY,
					height: 32,
					text: 'Detected Genres',
				})
				currentY += 32
				if (filteredDetected.length > 0) {
					packSectionRows(filteredDetected, true)
				} else {
					items.push({
						type: 'empty',
						top: currentY,
						height: 38,
						text: 'No matching detected genres',
					})
					currentY += 38
				}
			}

			items.push({
				type: 'header',
				top: currentY,
				height: 36,
				text: 'Common Genres',
			})
			currentY += 36
			if (filteredCommon.length > 0) {
				packSectionRows(filteredCommon, false)
			} else {
				items.push({
					type: 'empty',
					top: currentY,
					height: 38,
					text: 'No matching common genres',
				})
				currentY += 38
			}

			virtualItems = items
			totalVirtualHeight = currentY + 8
		}

		let dgfAutoscrollEl: HTMLElement | null = null

		const getVirtualItemHtml = (item: VirtualGenreItem, idx: number) => {
			if (item.type === 'header') {
				return `<div class="dgf-virtual-item genre-section-title" data-vidx="${idx}" style="top: ${item.top}px; height: ${item.height}px;">${item.text}</div>`
			}
			if (item.type === 'empty') {
				return `<div class="dgf-virtual-item no-results" data-vidx="${idx}" style="top: ${item.top}px; height: ${item.height}px;">${item.text}</div>`
			}
			let buttonsHtml = ''
			const isDetected = item.isDetected
			for (const genre of item.genres) {
				const esc = escapeHtml(genre, '')
				let statusClass = ''
				if (selectedSet.has(genre)) statusClass = 'selected'
				else if (excludedSet.has(genre)) statusClass = 'excluded'

				const isSurfacedSub =
					groupGenres &&
					!detectedSet.has(genre) &&
					!groupedCatalogSet.has(genre)
				const parentLabel = isSurfacedSub ? getSubgenreParentLabel(genre) : ''
				const parentHtml = parentLabel
					? `<span class="genre-parent-tag">${escapeHtml(parentLabel, '')}</span>`
					: ''
				const titleAttr = parentLabel
					? ` title="Subgenre grouped under ${escapeHtml(parentLabel, '')}"`
					: ''

				const countDisplay = isDetected
					? (genreCounts.get(genre) ?? ungroupedGenreCounts.get(genre) ?? '-')
					: 0
				const hasCountClass = isDetected ? 'detected has-count' : ''

				buttonsHtml += `<button class="genre-button ${statusClass} ${hasCountClass}" data-genre="${esc}"${titleAttr}><span>${esc}</span>${parentHtml}${isDetected ? `<span class="genre-count-badge">${countDisplay}</span>` : ''}</button>`
			}
			return `<div class="dgf-virtual-item dgf-virtual-row" data-vidx="${idx}" style="top: ${item.top}px; height: ${item.height}px;">${buttonsHtml}</div>`
		}

		const renderVisibleItems = (force = false) => {
			const container = shadowRoot.querySelector<HTMLElement>(
				'.genre-list-container'
			)
			const spacer = shadowRoot.querySelector<HTMLElement>(
				'#dgf-virtual-spacer'
			)
			if (!container || !spacer || !modalContainer.isConnected) return

			spacer.style.height = `${totalVirtualHeight}px`

			if (virtualItems.length === 0) {
				renderedItems.clear()
				dgfAutoscrollEl = null
				lastStartIdx = -1
				lastEndIdx = -1
				spacer.innerHTML = ''
				return
			}

			const scrollTop = container.scrollTop
			const clientH = container.clientHeight || 360

			if (!force && lastStartIdx !== -1 && lastEndIdx !== -1) {
				const topSafeY = virtualItems[lastStartIdx]?.top ?? 0
				const bottomItem = virtualItems.at(lastEndIdx)
				const bottomSafeY = bottomItem
					? bottomItem.top + bottomItem.height
					: totalVirtualHeight
				const canStayTop = lastStartIdx === 0 || scrollTop >= topSafeY + 120
				const canStayBottom =
					lastEndIdx === virtualItems.length - 1 ||
					scrollTop + clientH <= bottomSafeY - 120
				if (canStayTop && canStayBottom) return
			}

			const minY = scrollTop - 600
			const maxY = scrollTop + clientH + 600

			let startIdx = 0
			let endIdx = virtualItems.length - 1

			for (let i = 0; i < virtualItems.length; i++) {
				if (virtualItems[i].top + virtualItems[i].height >= minY) {
					startIdx = i
					break
				}
			}
			for (let i = startIdx; i < virtualItems.length; i++) {
				if (virtualItems[i].top > maxY) {
					endIdx = Math.max(startIdx, i - 1)
					break
				}
			}

			if (!force && startIdx === lastStartIdx && endIdx === lastEndIdx) return
			lastStartIdx = startIdx
			lastEndIdx = endIdx

			if (force) {
				renderedItems.clear()
				dgfAutoscrollEl = null
				spacer.innerHTML = ''
			} else {
				for (const [idx, el] of renderedItems.entries()) {
					if (idx < startIdx || idx > endIdx) {
						if (el === dgfAutoscrollEl) continue
						el.remove()
						renderedItems.delete(idx)
					}
				}
			}

			let htmlToAppend = ''
			const addedIndices = []
			for (let i = startIdx; i <= endIdx; i++) {
				if (!renderedItems.has(i)) {
					htmlToAppend += getVirtualItemHtml(virtualItems[i], i)
					addedIndices.push(i)
				}
			}

			if (htmlToAppend) {
				spacer.insertAdjacentHTML('beforeend', htmlToAppend)
				const children = spacer.children
				for (
					let i = children.length - addedIndices.length;
					i < children.length;
					i++
				) {
					const child = children.item(i) as HTMLElement | null
					if (child?.dataset.vidx !== undefined) {
						renderedItems.set(Number(child.dataset.vidx), child)
					}
				}
			}
		}

		const updateMountedStates = () => {
			syncSets()
			for (const el of renderedItems.values()) {
				if (!el.classList.contains('dgf-virtual-row')) continue
				const btns = el.children
				for (const element of btns) {
					const btn = element as HTMLElement
					const g = btn.dataset.genre
					if (!g) continue
					btn.classList.remove('selected', 'excluded')
					if (selectedSet.has(g)) btn.classList.add('selected')
					else if (excludedSet.has(g)) btn.classList.add('excluded')
				}
			}
		}

		const renderGenres = () => {
			syncSets()
			detectedSet = new Set(detectedGenres)
			buildVirtualItems()
			renderVisibleItems(true)
		}

		const isMappedCache = new Map<string, boolean>()

		const checkMapped = (genreName: string) => {
			const cached = isMappedCache.get(genreName)
			if (cached !== undefined) return cached
			const mapped = isMappedGenre(genreName, genrePlaylistsCache)
			isMappedCache.set(genreName, mapped)
			return mapped
		}

		const collectRawItemsWithSources = (rawGenresMap: GenreRows | null) => {
			const seen = new Set<string>()
			const out: Array<GenreTag> = []
			const add = (name: string, source: string) => {
				if (!name) return
				const key = `${name}\0${source}`
				if (!seen.has(key)) {
					seen.add(key)
					out.push({ name, source })
				}
			}
			if (rawGenresMap) {
				rawGenresMap.forEach((data) => {
					if (gfSources.spotify_track && data.spotify_track_genres) {
						data.spotify_track_genres.forEach((g) => add(g, 'spotify_track'))
					}
					if (gfSources.spotify_artist && data.spotify_artist_genres) {
						data.spotify_artist_genres.forEach((g) => add(g, 'spotify'))
					}
					if (gfSources.everynoise_artist && data.everynoise_artist_genres) {
						data.everynoise_artist_genres.forEach((g) => add(g, 'everynoise'))
					}
					if (gfSources.deezer) {
						if (data.deezer_genres) {
							data.deezer_genres.forEach((g) => add(g, 'deezer'))
						}
						if (data.apple_music_genres) {
							data.apple_music_genres.forEach((g) => add(g, 'apple_music'))
						}
					}
				})
			} else {
				rawDetectedGenres.forEach((g) => add(g, 'deezer'))
			}
			return out
		}

		const processRawGenres = (rawGenresMap: GenreRows) => {
			genreCounts.clear()
			ungroupedGenreCounts.clear()
			currentTrackGenreMap.clear()
			pillWidthCache.clear()

			const capturedRawCounts = new Map<string, number>()
			const countRaw = (g: string) => {
				if (!g) return
				capturedRawCounts.set(g, (capturedRawCounts.get(g) ?? 0) + 1)
			}
			rawGenresMap.forEach((data) => {
				if (gfSources.spotify_track && data.spotify_track_genres) {
					data.spotify_track_genres.forEach(countRaw)
				}
				if (gfSources.spotify_artist && data.spotify_artist_genres) {
					data.spotify_artist_genres.forEach(countRaw)
				}

				if (gfSources.everynoise_artist && data.everynoise_artist_genres) {
					data.everynoise_artist_genres.forEach(countRaw)
				}
				if (gfSources.deezer) {
					if (data.deezer_genres) data.deezer_genres.forEach(countRaw)
					if (data.apple_music_genres) data.apple_music_genres.forEach(countRaw)
				}
			})
			rawDetectedGenres = Array.from(capturedRawCounts.keys()).toSorted(
				(a, b) =>
					(capturedRawCounts.get(b) ?? 0) - (capturedRawCounts.get(a) ?? 0) ||
					a.localeCompare(b)
			)

			const genreDetails = new Map<string, GenreDetails>()
			const playlistArtistNames = new Set<string>()
			const uriToArtistMap = new Map<string, string>()

			for (const t of scannedTracks) {
				const name = (
					firstNonempty(t.artistName, t.artists?.[0]?.name) ?? ''
				).toLowerCase()
				if (name) {
					playlistArtistNames.add(name)
					uriToArtistMap.set(t.uri, name)
				}
			}
			const totalUniqueArtistsInPlaylist = playlistArtistNames.size
			const nameSetsMap = new Map()
			const ungroupedNameSetsMap = new Map<string, Set<string>>()

			scannedTracks.forEach((track) => {
				const rawData = rawGenresMap.get(track.uri)
				const finalGenresForTrack = rawData
					? buildTrackGenresForFilter(
							rawData,
							gfSources,
							groupGenres,
							filterNoise,
							genrePlaylistsCache
						)
					: []

				currentTrackGenreMap.set(track.uri, finalGenresForTrack)

				const trackArtist = uriToArtistMap.get(track.uri) ?? ''
				const genresCountedForTrack = new Set<string>()

				for (const gObj of finalGenresForTrack) {
					const genreName = gObj.name
					const source = gObj.source

					let details = genreDetails.get(genreName)
					if (!details) {
						details = {
							name: genreName,
							isTrusted: false,
							count: 0,
							artists: new Set<string>(),
							isMapped: checkMapped(genreName),
							isSelfTitle: false,
						}
						genreDetails.set(genreName, details)
					}

					if (trackArtist) details.artists.add(trackArtist)
					if (
						source === 'spotify' ||
						source === 'spotify_track' ||
						source === 'everynoise' ||
						source === 'deezer' ||
						source === 'apple_music'
					) {
						details.isTrusted = true
					}
					if (trackArtist && genreName.toLowerCase() === trackArtist) {
						details.isSelfTitle = true
					}

					if (!genresCountedForTrack.has(genreName)) {
						genresCountedForTrack.add(genreName)
						details.count++
						genreCounts.set(genreName, details.count)
					}
				}

				nameSetsMap.set(track.uri, genresCountedForTrack)

				if (groupGenres && rawData) {
					const ungroupedList = buildTrackGenresForFilter(
						rawData,
						gfSources,
						false,
						filterNoise,
						genrePlaylistsCache
					)
					const uSet = new Set<string>()
					for (const genre of ungroupedList) {
						uSet.add(genre.name)
					}
					ungroupedNameSetsMap.set(track.uri, uSet)
				} else {
					ungroupedNameSetsMap.set(track.uri, genresCountedForTrack)
				}
			})

			currentTrackGenreMap._nameSetsMap = nameSetsMap
			currentTrackGenreMap._ungroupedNameSetsMap = ungroupedNameSetsMap

			const getTier = (details: GenreDetails) => {
				if (filterNoise) return 1
				if (details.isTrusted || details.isMapped) return 1
				if (details.isSelfTitle || details.name.length < 2) return 2
				if (details.artists.size >= 3) return 1
				if (details.count >= 15 && details.artists.size >= 2) return 1
				if (totalUniqueArtistsInPlaylist < 3) {
					const threshold = Math.min(
						4,
						Math.max(2, Math.ceil(scannedTracks.length * 0.05))
					)
					if (details.count >= threshold) return 1
				}
				return 2
			}

			detectedGenres = Array.from(genreCounts.keys()).toSorted((a, b) => {
				const detailsA = genreDetails.get(a)
				const detailsB = genreDetails.get(b)
				if (!detailsA || !detailsB) return 0
				const tierA = getTier(detailsA)
				const tierB = getTier(detailsB)

				if (tierA !== tierB) return tierA - tierB
				if (detailsB.count !== detailsA.count) {
					return detailsB.count - detailsA.count
				}
				if (detailsA.isTrusted !== detailsB.isTrusted) {
					return detailsA.isTrusted ? -1 : 1
				}
				return a.localeCompare(b)
			})
			detectedSet = new Set(detectedGenres)

			if (groupGenres) {
				ungroupedNameSetsMap.forEach((uSet) => {
					uSet.forEach((gName) => {
						if (!detectedSet.has(gName)) {
							ungroupedGenreCounts.set(
								gName,
								(ungroupedGenreCounts.get(gName) ?? 0) + 1
							)
						}
					})
				})
				ungroupedDetectedGenres = Array.from(
					ungroupedGenreCounts.keys()
				).toSorted((a, b) => {
					const diff =
						(ungroupedGenreCounts.get(b) ?? 0) -
						(ungroupedGenreCounts.get(a) ?? 0)
					return diff !== 0 ? diff : a.localeCompare(b)
				})
			} else {
				ungroupedDetectedGenres = []
			}
			ungroupedDetectedSet = new Set(ungroupedDetectedGenres)

			renderGenres()
			updateStats()
		}

		shadowRoot.innerHTML = genreFilterMarkup({
			settingsIcon: deps.ui.settingsIcon,
			hasDetectedGenres: detectedGenres.length > 0,
			matchAllGenres,
			groupGenres,
			filterNoise,
		})

		document.body.appendChild(overlay)
		overlay.appendChild(modalContainer)

		const listContainer = requiredElement<HTMLElement>(
			shadowRoot,
			'.genre-list-container'
		)
		listContainer.addEventListener(
			'mousedown',
			(e) => {
				dgfAutoscrollEl =
					e.button === 1
						? (e.target as HTMLElement).closest<HTMLElement>(
								'.dgf-virtual-item'
							)
						: null
			},
			{ passive: true }
		)
		let scrollTicking = false

		listContainer.addEventListener(
			'scroll',
			() => {
				if (!scrollTicking) {
					window.requestAnimationFrame(() => {
						try {
							renderVisibleItems(false)
						} finally {
							scrollTicking = false
						}
					})
					scrollTicking = true
				}
			},
			{ passive: true }
		)

		const listResizeObserver = new ResizeObserver(() => {
			const w = listContainer.clientWidth
			if (w > 0 && Math.abs(w - lastContainerW) > 2) {
				buildVirtualItems()
				renderVisibleItems(true)
			}
		})
		listResizeObserver.observe(listContainer)

		listContainer.addEventListener('click', (e) => {
			const btn = (e.target as HTMLElement).closest<HTMLElement>(
				'.genre-button'
			)
			if (!btn) return
			const genre = btn.dataset.genre
			if (!genre) return

			if (excludedSet.has(genre)) {
				excludedGenres = excludedGenres.filter((g) => g !== genre)
			}
			if (selectedSet.has(genre)) {
				selectedGenres = selectedGenres.filter((g) => g !== genre)
			} else {
				selectedGenres.push(genre)
			}
			updateMountedStates()
			updateStats()
		})

		listContainer.addEventListener('contextmenu', (e) => {
			const btn = (e.target as HTMLElement).closest<HTMLElement>(
				'.genre-button'
			)
			if (!btn) return
			e.preventDefault()
			const genre = btn.dataset.genre
			if (!genre) return

			if (selectedSet.has(genre)) {
				selectedGenres = selectedGenres.filter((g) => g !== genre)
			}
			if (excludedSet.has(genre)) {
				excludedGenres = excludedGenres.filter((g) => g !== genre)
			} else {
				excludedGenres.push(genre)
			}
			updateMountedStates()
			updateStats()
		})

		requestAnimationFrame(() => {
			renderGenres()
			overlay.style.opacity = '1'
		})

		const scanBtn = requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#scan-sources-btn'
		)
		const statusText = requiredElement<HTMLElement>(
			shadowRoot,
			'#scan-status-text'
		)
		const scanBanner = requiredElement<HTMLElement>(shadowRoot, '.scan-banner')

		const fetchTracks = async () => {
			const tracks = await Promise.all(
				sources.map(async (source) => {
					try {
						if (!source.uri) return []
						return (
							(await readSourceTracks(source, deps.sources, 'strict_remove')) ??
							[]
						)
					} catch {
						return []
					}
				})
			)
			return tracks.flat()
		}

		const runScan = async (
			preFetchedTracks: Array<DynamicTrack> | null = null,
			forceRescan = false
		) => {
			if (!isOpen() || scan.scanning) return
			if (scan.scanned && !preFetchedTracks && !forceRescan) return
			const revision = sourceRevision
			const scanSources = { ...gfSources }
			const isCurrentScan = () => isOpen() && revision === sourceRevision
			scan.scanning = true
			scan.scanned = false
			scanBtn.disabled = true
			statusText.textContent = 'Fetching tracks from sources...'

			try {
				const allTracks =
					preFetchedTracks ??
					(forceRescan ? null : cachedFetchedTracks) ??
					(await fetchTracks())
				if (!isCurrentScan()) return
				cachedFetchedTracks = allTracks
				if (allTracks.length === 0) {
					statusText.textContent = 'No tracks found in sources.'
					scanBtn.disabled = false
					return
				}

				const finishScan = (rawGenres: GenreRows) => {
					if (scan.scanned || !isCurrentScan()) return
					scan.scanned = true
					lastScanResult = rawGenres
					scannedTracks = allTracks
					processRawGenres(lastScanResult)
					onScanComplete(rawDetectedGenres)
					if (detectedGenres.length > 0) {
						scanBanner.style.display = 'none'
					} else {
						statusText.textContent =
							'Scan complete: No genres found for tracks in these sources.'
						scanBtn.disabled = false
					}
				}

				const result = await fetchAllTrackGenres(
					allTracks,
					(progress) => {
						if (isCurrentScan()) {
							statusText.textContent = `Scanning genres: ${progress}`
						}
					},
					(res) => {
						finishScan(res.rawTrackGenres)
					},
					scanSources
				)

				finishScan(result.rawTrackGenres)
			} catch (error) {
				console.error('Genre scan failed:', error)
				if (isCurrentScan()) {
					statusText.textContent = 'Scan failed. Check console for details.'
					scanBtn.disabled = false
				}
			} finally {
				scan.scanning = false
				if (isOpen() && revision !== sourceRevision) scanBtn.disabled = false
			}
		}

		scanBtn.addEventListener('click', () => {
			void runScan(null, true)
		})

		void (async () => {
			const revision = sourceRevision
			try {
				const allTracks = await fetchTracks()
				if (!isOpen() || revision !== sourceRevision) return
				cachedFetchedTracks = allTracks

				if (scan.scanning || scan.scanned) return

				if (allTracks.length > 0) {
					let cachedCount = 0
					allTracks.forEach((t) => {
						if (hasCachedGenres(t.uri)) cachedCount++
					})

					if (cachedCount > 0 && cachedCount / allTracks.length > 0.8) {
						void runScan(allTracks)
					}
				}
			} catch (e) {
				console.warn('Auto-scan check failed', e)
			}
		})()

		let searchRaf = 0
		requiredElement<HTMLElement>(shadowRoot, '.search-bar').addEventListener(
			'input',
			() => {
				if (searchRaf) cancelAnimationFrame(searchRaf)
				searchRaf = requestAnimationFrame(() => {
					listContainer.scrollTop = 0
					renderGenres()
				})
			}
		)

		requiredElement<HTMLInputElement>(
			shadowRoot,
			'#match-all-toggle'
		).addEventListener('change', (e) => {
			matchAllGenres = (e.target as HTMLInputElement).checked
			updateStats()
		})

		requiredElement<HTMLInputElement>(
			shadowRoot,
			'#group-genres-toggle'
		).addEventListener('change', (e) => {
			groupGenres = (e.target as HTMLInputElement).checked
			pillWidthCache.clear()
			const rawItems = collectRawItemsWithSources(lastScanResult)
			selectedGenres = translateGenreSelectionForGrouping(
				selectedGenres,
				rawItems,
				groupGenres,
				filterNoise,
				genrePlaylistsCache
			)
			excludedGenres = translateGenreSelectionForGrouping(
				excludedGenres,
				rawItems,
				groupGenres,
				filterNoise,
				genrePlaylistsCache
			)

			if (lastScanResult) {
				processRawGenres(lastScanResult)
			} else {
				detectedGenres = resolveSavedList(rawDetectedGenres, groupGenres)
				detectedSet = new Set(detectedGenres)
				ungroupedDetectedGenres = groupGenres
					? resolveSavedList(rawDetectedGenres, false).filter(
							(g) => !detectedSet.has(g)
						)
					: []
				ungroupedDetectedSet = new Set(ungroupedDetectedGenres)
				renderGenres()
				updateStats()
			}
		})

		requiredElement<HTMLInputElement>(
			shadowRoot,
			'#filter-noise-toggle'
		).addEventListener('change', (e) => {
			filterNoise = (e.target as HTMLInputElement).checked
			pillWidthCache.clear()
			if (lastScanResult) {
				processRawGenres(lastScanResult)
			} else {
				detectedGenres = resolveSavedList(rawDetectedGenres, groupGenres)
				detectedSet = new Set(detectedGenres)
				ungroupedDetectedGenres = groupGenres
					? resolveSavedList(rawDetectedGenres, false).filter(
							(g) => !detectedSet.has(g)
						)
					: []
				ungroupedDetectedSet = new Set(ungroupedDetectedGenres)
				renderGenres()
				updateStats()
			}
			if (filterNoise) {
				const validPool = new Set([
					...detectedGenres,
					...ungroupedDetectedGenres,
					...getCatalogGenresList(),
					...getFilterCatalogSubgenresPool(genrePlaylistsCache),
				])
				selectedGenres = selectedGenres.filter(
					(g) =>
						validPool.has(g) ||
						resolveGenreForFilter(
							g,
							'deezer',
							groupGenres,
							true,
							genrePlaylistsCache
						).length > 0
				)
				excludedGenres = excludedGenres.filter(
					(g) =>
						validPool.has(g) ||
						resolveGenreForFilter(
							g,
							'deezer',
							groupGenres,
							true,
							genrePlaylistsCache
						).length > 0
				)
				updateMountedStates()
				updateStats()
			}
		})

		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				if (
					document.getElementById('boxsmix-confirmation-overlay') ||
					document.getElementById('boxsmix-simple-input-overlay') ||
					document.querySelector('.boxsmix-simple-input-modal')
				) {
					return
				}
				e.preventDefault()
				e.stopPropagation()
				closeModal(null)
			}
		}
		document.addEventListener('keydown', onKeyDown, true)
		const cleanup = () => {
			document.removeEventListener('keydown', onKeyDown, true)
			listResizeObserver.disconnect()
			cancelAnimationFrame(searchRaf)
		}
		overlay._cleanup = () => {
			cleanup()
			if (!isClosing) {
				isClosing = true
				resolve(null)
			}
		}

		const closeModal = (data: GenreFilterSettings | null) => {
			if (isClosing) return
			isClosing = true
			cleanup()
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			setTimeout(() => {
				overlay.remove()
				resolve(data)
			}, 200)
		}

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#save-btn'
		).addEventListener('click', () => {
			closeModal({
				selectedGenres,
				excludedGenres,
				matchAllGenres,
				groupGenres,
				filterNoise,
				detectedGenres: rawDetectedGenres,
			})
		})

		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#cancel-btn'
		).addEventListener('click', () => closeModal(null))
		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#close-modal-btn'
		).addEventListener('click', () => closeModal(null))
		requiredElement<HTMLButtonElement>(
			shadowRoot,
			'#gfSettingsBtnDynamic'
		).addEventListener('click', () => {
			showGenreFilterSettingsModal(gfSources, (newSources) => {
				saveGenreFilterSources(newSources)
				if (!isOpen()) return
				gfSources = newSources
				sourceRevision++
				cachedFetchedTracks = null
				if (lastScanResult) {
					processRawGenres(lastScanResult)
				}
				scanBanner.style.display = 'flex'
				statusText.textContent =
					"Sources updated. Click 'Scan Sources' to update genres."
				scanBtn.disabled = scan.scanning
				scan.scanned = false
			})
		})
		overlay.addEventListener('click', (e) => {
			if (e.target === overlay) closeModal(null)
		})
	})
}
