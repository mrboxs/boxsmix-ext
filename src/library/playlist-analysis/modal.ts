import type { AnalysisModalDependencies } from './dependencies.ts'
import { createAnalysisGenres } from './genres.ts'
import { fetchAnalysisMetadata, loadAnalysisImage } from './metadata.ts'
import { bindAnalysisCarousel } from './modal-carousel.ts'
import { renderAnalysisCharts } from './modal-charts.ts'
import {
	analysisColors,
	renderAnalysisGenres,
	renderAnalysisModal,
} from './modal-markup.ts'
import { bindAnalysisChartToggles } from './modal-toggles.ts'
import { bindAnalysisTooltips } from './modal-tooltips.ts'
import {
	hasAnalysisGenreSource,
	loadAnalysisGenreConfig,
	saveAnalysisGenreConfig,
} from './settings.ts'
import type { AnalysisColors } from './modal-markup.ts'
import type { AnalysisGenreConfig } from './settings.ts'
import {
	calculateAnalysisStatistics,
	rankAnalysisArtists,
} from './statistics.ts'
import { analysisTrackId, firstNonempty, spotifyImageUrl } from './types.ts'
import type {
	AnalysisContext,
	AnalysisProgress,
	AnalysisSource,
	AnalysisTrack,
} from './types.ts'

const OVERLAY_ID = 'boxsmix-analysis-overlay'
let activeAnalysis: AbortController | undefined

export async function showPlaylistAnalysisModal(
	tracks: Array<AnalysisTrack>,
	sourceDetails: AnalysisSource,
	contextType: AnalysisContext,
	progress: AnalysisProgress,
	services: AnalysisModalDependencies
) {
	activeAnalysis?.abort()
	document.getElementById(OVERLAY_ID)?.remove()
	const lifecycle = new AbortController()
	activeAnalysis = lifecycle
	const { signal } = lifecycle
	const isClosed = () => signal.aborted
	signal.addEventListener(
		'abort',
		() => {
			if (activeAnalysis === lifecycle) activeAnalysis = undefined
		},
		{ once: true }
	)
	const { metadata, storage, escapeHtml } = services
	const updateProgress: AnalysisProgress = (label) => {
		if (!signal.aborted) progress(label)
	}
	let overlay: HTMLDivElement | undefined

	try {
		const coverImage = spotifyImageUrl(
			firstNonempty(sourceDetails.coverImage) ?? services.fallbackCover
		)
		const currentEntityUri = services.getCurrentUri()
		const colors = analysisColors(
			await metadata.getDominantColor(coverImage, currentEntityUri)
		)
		if (isClosed()) return
		if (tracks.length === 0) {
			throw new Error(
				'No tracks available to analyze. Please add tracks to the playlist.'
			)
		}

		const config = loadAnalysisGenreConfig(storage)
		const genres = await createAnalysisGenres(tracks, services.genres)
		if (isClosed()) return
		const { withDates, statsMap, withPlays } = await fetchAnalysisMetadata(
			tracks,
			services.genres.isLocal,
			(onProgress) => genres.fetchGenres(config, { onProgress }),
			updateProgress,
			metadata
		)
		if (isClosed()) return

		updateProgress('Math...')
		const stats = calculateAnalysisStatistics(
			tracks.length,
			withDates,
			withPlays,
			statsMap,
			services
		)
		let analysisGenreConfig = config
		const genreTracks = genres.prepareTracks(stats.datedTracks)
		let genreStats = genres.countGenres(config, genreTracks)
		let isFetchingGenres = false
		const renderGenres = () =>
			renderAnalysisGenres(
				genreStats,
				isFetchingGenres,
				analysisGenreConfig.everynoise_artist && genres.skippedEveryNoise,
				genres.uniqueArtistCount,
				analysisGenreConfig.artist_limit,
				colors.dominantColorHex,
				escapeHtml
			)

		updateProgress('Artists...')
		const artists = rankAnalysisArtists(
			stats.artistStats,
			contextType,
			sourceDetails
		)
		const albums = [...stats.albumStats.values()].toSorted(
			(a, b) => b.count - a.count
		)
		const topArtists = artists.slice(0, 30)
		const topAlbums = albums.slice(0, 30)
		await Promise.all(
			topArtists.map(async (artist) => {
				const avatar = await loadAnalysisImage(artist.id, 'artist', metadata)
				if (avatar) artist.avatar = avatar
			})
		)
		if (isClosed()) return
		await Promise.all(
			topAlbums
				.filter((album) => !album.cover)
				.map(async (album) => {
					album.cover = await loadAnalysisImage(album.id, 'album', metadata)
				})
		)
		if (isClosed()) return

		const charts = renderAnalysisCharts(
			stats,
			topArtists,
			topAlbums,
			contextType,
			genreStats.genresByDecade,
			colors,
			services.vibeDefinitions,
			escapeHtml
		)
		const elements = createOverlay(colors)
		overlay = elements.overlay
		const { shadowRoot, modalContainer } = elements
		shadowRoot.innerHTML = renderAnalysisModal({
			sourceDetails,
			contextType,
			coverImage,
			colors,
			stats,
			artistCount: artists.length,
			albumCount: albums.length,
			charts,
			genresHtml: renderGenres(),
			escapeHtml,
		})
		document.body.appendChild(elements.overlay)
		bindOverlay(elements.overlay, modalContainer, shadowRoot, lifecycle)
		bindAnalysisChartToggles(
			shadowRoot,
			storage,
			artists,
			albums,
			stats,
			colors,
			escapeHtml,
			signal
		)
		bindAnalysisTooltips(shadowRoot, colors, escapeHtml, signal)
		bindAnalysisCarousel(shadowRoot, signal)

		const genresContent = shadowRoot.querySelector<HTMLElement>(
			'#sp-analysis-genres-content'
		)
		const genreSettings = shadowRoot.querySelector<HTMLButtonElement>(
			'#sp-analysis-genre-settings-btn'
		)
		let expandedGenre: Element | null = null
		const clearExpandedGenre = () => {
			expandedGenre?.classList.remove('sp-genre-expanded')
			expandedGenre = null
		}
		genresContent?.addEventListener(
			'pointerover',
			(event) => {
				const slot = (event.target as Element | null)?.closest(
					'.sp-genre-name-slot'
				)
				const row = slot?.closest('.sp-genre-row')
				if (row && row === expandedGenre) return
				clearExpandedGenre()
				const base = slot?.querySelector<HTMLElement>('.sp-genre-name-base')
				if (row && base && base.scrollWidth > base.clientWidth + 1) {
					row.classList.add('sp-genre-expanded')
					expandedGenre = row
				}
			},
			{ signal }
		)
		genresContent?.addEventListener('pointerleave', clearExpandedGenre, {
			signal,
		})
		genresContent?.addEventListener('scroll', clearExpandedGenre, {
			passive: true,
			signal,
		})

		function renderGenrePanel() {
			if (signal.aborted || !genresContent) return
			clearExpandedGenre()
			genresContent.innerHTML = renderGenres()
			if (genreSettings) {
				genreSettings.disabled = isFetchingGenres
				genreSettings.style.opacity = isFetchingGenres ? '0.35' : ''
				genreSettings.style.pointerEvents = isFetchingGenres ? 'none' : ''
			}
			if (isFetchingGenres) return
			for (const element of shadowRoot.querySelectorAll<HTMLElement>(
				'.sp-era-element'
			)) {
				const counts =
					genreStats.genresByDecade[
						Number(element.getAttribute('data-era-decade'))
					]
				const topGenres =
					Object.entries(counts ?? {})
						.toSorted((a, b) => b[1] - a[1])
						.slice(0, 3)
						.map(([name]) => name)
						.join(', ') || 'Mixed'
				element.setAttribute('data-era-genres', topGenres)
			}
		}

		async function refreshGenres(
			nextConfig: AnalysisGenreConfig,
			forceIgnoreLimit = false
		) {
			if (isFetchingGenres || isClosed()) return
			analysisGenreConfig = nextConfig
			isFetchingGenres = genres.needsFetch(nextConfig)
			if (isFetchingGenres) renderGenrePanel()
			try {
				await genres.fetchGenres(nextConfig, {
					forceIgnoreLimit,
					onProgress: (percent) => {
						if (signal.aborted) return
						const label = shadowRoot.querySelector(
							'#sp-analysis-genre-loading-text'
						)
						if (label) {
							label.textContent = `Loading genre sources... ${percent}%`
						}
					},
				})
			} catch (error) {
				console.error('Error fetching playlist analysis genres:', error)
			} finally {
				isFetchingGenres = false
				if (!isClosed()) {
					genreStats = genres.countGenres(nextConfig, genreTracks)
					renderGenrePanel()
				}
			}
		}

		genresContent?.addEventListener(
			'click',
			(event) => {
				if (
					!(event.target as Element | null)?.closest(
						'#sp-analysis-load-skipped-btn'
					)
				) {
					return
				}
				event.stopPropagation()
				void refreshGenres(analysisGenreConfig, true)
			},
			{ signal }
		)
		genreSettings?.addEventListener(
			'click',
			(event) => {
				event.stopPropagation()
				if (isFetchingGenres) return
				showGenreSettings(analysisGenreConfig, services, (newConfig) => {
					saveAnalysisGenreConfig(storage, newConfig)
					void refreshGenres(newConfig)
				})
			},
			{ signal }
		)

		shadowRoot.querySelector('#sp-analysis-open-vibe-filter')?.addEventListener(
			'click',
			(event) => {
				event.stopPropagation()
				const tracksWithVibes = tracks.map((track) => {
					const id = analysisTrackId(track)
					const features = (id ? statsMap[id] : undefined) ?? {}
					return {
						...track,
						uri: track.uri,
						features,
						vibeScores: services.getVibeScores(features),
					}
				})
				void services.showVibeFilter(
					tracksWithVibes,
					currentEntityUri,
					sourceDetails
				)
			},
			{ signal }
		)
	} catch (error) {
		if (signal.aborted) return
		lifecycle.abort()
		overlay?.remove()
		console.error('Error in playlist analysis:', error)
		throw error
	}
}

function showGenreSettings(
	config: AnalysisGenreConfig,
	services: AnalysisModalDependencies,
	onSave: (config: AnalysisGenreConfig) => void
) {
	const descriptionHtml = `
      <div style="background-color: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 12px; margin-bottom: 5px;">
        <p style="margin: 0; color: #b3b3b3; font-size: 13px; line-height: 1.4;">
          <em>Changes apply immediately. Newly enabled sources are fetched on demand.</em>
        </p>
      </div>
    `
	services.showSimpleInputModal({
		mode: 'togglesAndNumber',
		title: 'Genre Sources',
		descriptionHtml,
		saveButtonText: 'Done',
		toggleOptions: [
			{
				id: 'spotify_track',
				label: 'Spotify (Track Genres)',
				checked: config.spotify_track,
			},
			{
				id: 'spotify_artist',
				label: 'Spotify (Artist Tags)',
				checked: config.spotify_artist,
			},
			{
				id: 'everynoise_artist',
				label: 'Every Noise (Artist Tags)',
				checked: config.everynoise_artist,
			},
		],
		numberOption: {
			id: 'artist_limit',
			label: 'Max Artists for External Sources',
			subtext:
				'Skip fetching Every Noise when a playlist has more unique artists than this. Set 0 for no limit.',
			value: config.artist_limit,
			min: 0,
			step: 50,
			placeholder: '0',
			disableWhenAllFalse: ['everynoise_artist'],
		},
		onSave: (values, _button, close) => {
			const nextConfig: AnalysisGenreConfig = {
				spotify_track: values.spotify_track === true,
				spotify_artist: values.spotify_artist === true,
				everynoise_artist: values.everynoise_artist === true,
				artist_limit:
					typeof values.artist_limit === 'number' ? values.artist_limit : 0,
			}
			if (!hasAnalysisGenreSource(nextConfig)) {
				services.showNotification(
					'Please keep at least one genre source enabled.',
					true
				)
				return
			}
			onSave(nextConfig)
			close()
		},
	})
}

function createOverlay({ bgR, bgG, bgB }: AnalysisColors) {
	const overlay = document.createElement('div')
	overlay.id = OVERLAY_ID
	overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7) !important; z-index: 2005;
        display: flex; justify-content: center; align-items: center;
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        box-sizing: border-box; padding: 20px 0;
        opacity: 0; transition: opacity 0.2s ease;
      `
	const modalContainer = document.createElement('div')
	modalContainer.className =
		'boxsmix-playlist-analysis-modal boxsmix-modal-container boxsmix-font-scope'
	modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        z-index: 2003;
        width: 95vw !important;
        max-width: 1400px !important;
        min-width: min(340px, 95vw) !important;
        min-height: min(650px, calc(100vh - 40px)) !important;
        height: 85vh;
        max-height: calc(100vh - 40px);
        flex-shrink: 0 !important;
        background-color: rgb(${bgR}, ${bgG}, ${bgB}) !important;
        color: var(--spice-text, #ffffff);
        border: 1px solid rgba(255,255,255,0.1) !important;
        border-radius: 30px !important;
        box-shadow: 0 10px 60px rgba(0,0,0,0.8) !important;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        margin: auto !important;
        animation: none !important;
        transform: none !important;
        opacity: 1 !important;
      `
	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })
	overlay.appendChild(modalContainer)
	return { overlay, modalContainer, shadowRoot }
}

function bindOverlay(
	overlay: HTMLDivElement,
	modalContainer: HTMLDivElement,
	shadowRoot: ShadowRoot,
	lifecycle: AbortController
) {
	const { signal } = lifecycle
	function close() {
		lifecycle.abort()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}
	overlay.addEventListener(
		'click',
		(event) => {
			if (event.target === overlay) close()
		},
		{ signal }
	)
	shadowRoot.querySelector('#closeAnalysisX')?.addEventListener(
		'click',
		(event) => {
			event.stopPropagation()
			close()
		},
		{ signal }
	)
	document.addEventListener(
		'keydown',
		(event) => {
			if (
				event.key !== 'Escape' ||
				document.querySelector(
					'#boxsmix-confirmation-overlay, #boxsmix-simple-input-overlay, [id*="vibe-filter"]'
				)
			) {
				return
			}
			event.preventDefault()
			event.stopPropagation()
			close()
		},
		{ signal }
	)

	const controls = shadowRoot.querySelector<HTMLElement>('.top-right-controls')
	const header = shadowRoot.querySelector<HTMLElement>('.sp-bento-header')
	function updatePosition() {
		if (!controls || !overlay.isConnected) return
		const unshiftedTop = modalContainer.getBoundingClientRect().top + 20
		const deadZoneCeiling = Math.max(65, Math.min(window.innerHeight * 0.1, 85))
		if (unshiftedTop < deadZoneCeiling) {
			const maxShift = header ? Math.max(0, header.offsetHeight - 52) : 40
			const delta = Math.min(
				Math.max(0, deadZoneCeiling - unshiftedTop + 8),
				maxShift
			)
			controls.style.transform = `translateY(${delta}px)`
			if (header) header.style.paddingRight = '105px'
		} else {
			controls.style.transform = ''
			if (header) header.style.paddingRight = ''
		}
	}
	window.addEventListener('resize', updatePosition, { signal })
	const frame = requestAnimationFrame(() => {
		overlay.style.opacity = '1'
		updatePosition()
	})
	signal.addEventListener('abort', () => cancelAnimationFrame(frame), {
		once: true,
	})
}
