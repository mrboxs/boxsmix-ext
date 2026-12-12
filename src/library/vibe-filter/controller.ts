import type { BoxsmixHost } from '../../spotify/host.ts'
import { isTrackUri } from '../../spotify/track-metadata.ts'
import type { Spicetify as SpicetifyAPI } from '../../types/spicetify.d.ts'
import type { createArtistDiscography } from '../artist-discography/controller.ts'
import type { ArtistTrack } from '../artist-discography/tracks.ts'
import type { AudioStats } from '../dynamic-playlists/types.ts'
import { closeIconSmall2Svg } from '../icons.ts'
import type { PlaylistSources } from '../playlist-actions/dependencies.ts'
import type { createLocalTrackActions } from '../playlist-actions/local-tracks.ts'
import { PLAYLIST_LIMIT } from '../playlist-actions/playlists.ts'
import type { createPlaylistWrites } from '../playlist-actions/playlists.ts'
import type { createPlaylistQueue } from '../playlist-actions/queue.ts'
import type {
	ActionTrack,
	Notify,
	SetProgress,
} from '../playlist-actions/types.ts'
import type { LibraryPreferences } from '../settings-backup/preferences.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'
import { firstNonempty } from '../track-format.ts'
import { VIBE_DEFS } from './definitions.ts'
import type { VibeId } from './definitions.ts'
import { calculateTrackVibeScores, evaluateTrackVibeMatch } from './scores.ts'
import type { VibeSource, VibeTrack } from './types.ts'

type ImageSources = ReadonlyArray<{ url?: string | null } | null>
type AlbumCoverData = {
	albumUnion?: { coverArt?: { sources?: ImageSources | null } | null } | null
}
type VibeFilterHost = {
	URI: Pick<
		BoxsmixHost['URI'],
		'isPlaylistV1OrV2' | 'isAlbum' | 'isArtist' | 'isLocal'
	>
	Platform: {
		PlaylistAPI: {
			getMetadata(
				uri: string
			): Promise<{ images?: ImageSources | null } | null | undefined>
		}
	}
	GraphQL: {
		Definitions: Record<string, unknown>
		Request(
			definition: unknown,
			variables: { uri: string; locale: string; offset: number; limit: number }
		): Promise<SpicetifyAPI.GraphQL.Response<AlbumCoverData> | null | undefined>
	}
}
type PlayableVibeTrack = VibeTrack & { uri: string }
type VibeOverlay = HTMLElement & { _cleanup?: () => void }
type VibeView = 'grid' | 'mixer'

const vibeDefinitions = new Map<string, (typeof VIBE_DEFS)[number]>(
	VIBE_DEFS.map((definition) => [definition.id, definition])
)
const strictnessLevels = [0.4, 0.6, 0.8] as const

function hasPlayableUri<Track extends { uri?: string | null }>(
	track: Track
): track is Track & { uri: string } {
	const { uri } = track
	if (typeof uri !== 'string' || uri.trim() !== uri) return false
	if (uri.startsWith('spotify:local:')) {
		return uri.length > 'spotify:local:'.length
	}
	return uri.startsWith('spotify:track:') && isTrackUri(uri)
}

function readStrictness(raw: string | null | undefined) {
	const value = Number(raw)
	return strictnessLevels.find((level) => level === value)
}

function readLimitCount(raw: string | null) {
	const value = Number(raw)
	return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function vibeScore(track: VibeTrack, id: VibeId) {
	return firstNonempty(track.vibeScores[id]) ?? 0
}

type VibeFilterDependencies = {
	Spicetify: VibeFilterHost
	sources: Omit<PlaylistSources, 'uri' | 'getTracksFromFolder'>
	artistDiscography: Pick<
		ReturnType<typeof createArtistDiscography>,
		'getTracks' | 'prepareTracks'
	>
	storage: Pick<SettingsStorage, 'getItem' | 'setItem'>
	preferences: Pick<
		LibraryPreferences,
		'useEnergyWaveShuffle' | 'energyWaveShuffleLimit'
	>
	convertLocalTracksToSpotify: ReturnType<
		typeof createLocalTrackActions
	>['convertLocalTracksToSpotify']
	getBatchTrackStats: (
		ids: Array<string>
	) => Promise<Partial<Record<string, AudioStats>>>
	getArtistImageUrl: (artistId: string) => Promise<string | null>
	fetchSourceNameAndArtist: (
		uri: string
	) => Promise<{ sourceName: string; artistName: string }>
	stripSortSuffixes: (title: string) => string
	playlists: Pick<
		ReturnType<typeof createPlaylistWrites>,
		| 'createPlaylist'
		| 'addTracksToPlaylist'
		| 'addPlaylistToLibrary'
		| 'navigateToPlaylist'
	> & {
		setPlaylistImage: (
			id: string,
			image: string | ArrayBuffer
		) => void | Promise<unknown>
		setQueueFromTracks: ReturnType<typeof createPlaylistQueue>
		imageUrlToBase64: (url: string) => Promise<string | ArrayBuffer>
		toBase64: (url: string) => Promise<string | ArrayBuffer>
		isDefaultMosaicCover: (url: string) => boolean
	}
	sorting: {
		energyWaveSort: (
			tracks: Array<PlayableVibeTrack>,
			persona?: string
		) => Promise<Array<PlayableVibeTrack>>
		randomizedEnergyWaveSort: (
			tracks: Array<PlayableVibeTrack>,
			options: { persona: string }
		) => Promise<Array<PlayableVibeTrack>>
		shuffleArray: (tracks: Array<PlayableVibeTrack>) => Array<PlayableVibeTrack>
	}
	ui: {
		escapeHtml: (value: unknown, fallback?: string) => string
		resetButtons: () => void
		settingsIconSvg: string
		showNotification: Notify
		setProgress: SetProgress
		startProcessing: (label?: string) => void
	}
}

export function createVibeFilter({
	Spicetify,
	sources,
	artistDiscography,
	storage: localStorage,
	preferences,
	convertLocalTracksToSpotify,
	getBatchTrackStats,
	getArtistImageUrl,
	fetchSourceNameAndArtist,
	stripSortSuffixes,
	playlists,
	sorting,
	ui,
}: VibeFilterDependencies) {
	const { URI } = Spicetify
	const {
		getCurrentUri,
		getPlaylistTracks,
		getLikedSongs,
		getLocalFilesTracks,
		getAlbumTracks,
		isLikedSongsPage,
		isLocalFilesPage,
	} = sources
	const {
		createPlaylist,
		addTracksToPlaylist,
		addPlaylistToLibrary,
		navigateToPlaylist,
		setPlaylistImage,
		setQueueFromTracks,
		imageUrlToBase64,
		toBase64,
		isDefaultMosaicCover,
	} = playlists
	const { energyWaveSort, randomizedEnergyWaveSort, shuffleArray } = sorting
	const {
		escapeHtml,
		resetButtons,
		settingsIconSvg,
		showNotification,
		setProgress,
		startProcessing,
	} = ui
	let latestModalRequest = 0
	let latestMenuRequest = 0

	function showVibeFilterModal(
		tracksWithVibes: Array<VibeTrack>,
		currentUri: string | null,
		sourceDetailsOverride: VibeSource | null = null
	) {
		return openVibeFilterModal(
			++latestModalRequest,
			tracksWithVibes,
			currentUri,
			sourceDetailsOverride
		)
	}

	async function openVibeFilterModal(
		request: number,
		tracksWithVibes: Array<VibeTrack>,
		currentUri: string | null,
		sourceDetailsOverride: VibeSource | null = null
	) {
		const playableTracks = tracksWithVibes.filter(hasPlayableUri)
		let viewMode: VibeView = 'grid'
		let strictness =
			readStrictness(localStorage.getItem('boxsmix-vibe-strictness')) ?? 0.4
		const appendNameChecked =
			localStorage.getItem('boxsmix-vibe-append-name') !== 'false'
		let limitEnabled =
			localStorage.getItem('boxsmix-vibe-limit-enabled') === 'true'
		let limitCount =
			readLimitCount(localStorage.getItem('boxsmix-vibe-limit-count')) ?? 100
		const activeVibes = new Map<VibeId, number>()
		let sourceName = 'Current View'
		let sourceCoverUrl: string | null = null

		if (sourceDetailsOverride) {
			if (
				sourceDetailsOverride.name &&
				sourceDetailsOverride.name !== 'Source'
			) {
				sourceName = sourceDetailsOverride.name
			}
			sourceCoverUrl = sourceDetailsOverride.coverImage
			sourceName = stripSortSuffixes(sourceName)
		} else if (currentUri) {
			try {
				const { sourceName: fetchedName } =
					await fetchSourceNameAndArtist(currentUri)
				if (request !== latestModalRequest) return
				if (fetchedName && fetchedName !== 'Source') sourceName = fetchedName
				sourceName = stripSortSuffixes(sourceName)

				if (URI.isPlaylistV1OrV2(currentUri)) {
					const meta =
						await Spicetify.Platform.PlaylistAPI.getMetadata(currentUri)
					sourceCoverUrl = meta?.images?.[0]?.url ?? null
				} else if (URI.isAlbum(currentUri)) {
					const res = await Spicetify.GraphQL.Request(
						Spicetify.GraphQL.Definitions.getAlbum,
						{ uri: currentUri, locale: 'en', offset: 0, limit: 1 }
					)
					sourceCoverUrl =
						res?.data?.albumUnion?.coverArt?.sources?.[0]?.url ?? null
				} else if (URI.isArtist(currentUri)) {
					const artistId = currentUri.split(':').at(2)
					if (artistId) sourceCoverUrl = await getArtistImageUrl(artistId)
				}
			} catch (e) {
				console.warn(
					'[BoxsMix] Failed fetching source details for vibe filter',
					e
				)
			}
		}
		if (request !== latestModalRequest) return

		const existingOverlay: VibeOverlay | null = document.getElementById(
			'boxsmix-vibe-filter-overlay'
		)
		if (existingOverlay) {
			existingOverlay._cleanup?.()
			existingOverlay.remove()
		}

		const lifecycle = new AbortController()
		const { signal } = lifecycle
		const overlay: VibeOverlay = document.createElement('div')
		overlay.id = 'boxsmix-vibe-filter-overlay'
		overlay.className = 'boxsmix-font-scope'
		overlay.style.cssText = `
          position: fixed; top: 0; left: 0; width: 100%; height: 100%;
          background-color: rgba(0, 0, 0, 0.7); z-index: 3000;
          display: flex; justify-content: center; align-items: center;
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          opacity: 0;
          transition: opacity 0.2s ease;
      `

		const modalContainer = document.createElement('div')
		modalContainer.className =
			'boxsmix-vibe-filter-modal boxsmix-modal-container boxsmix-font-scope'
		modalContainer.style.cssText = `
          box-sizing: border-box !important;
          width: min(850px, 95vw) !important;
          max-width: 850px !important;
          min-width: min(340px, 95vw) !important;
          min-height: 0 !important;
          max-height: 85vh !important;
          flex-shrink: 0 !important;
          background-color: #181818 !important;
          color: var(--spice-text, #ffffff);
          border: 1px solid #282828;
          border-radius: 30px;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          box-shadow: 0 16px 48px rgba(0,0,0,0.5);
          position: relative;
      `

		const shadowRoot = modalContainer.attachShadow({ mode: 'open' })
		const control = <Element extends HTMLElement>(selector: string) => {
			const element = shadowRoot.querySelector<Element>(selector)
			if (!element) throw new Error(`Missing Vibe Filter control ${selector}`)
			return element
		}

		shadowRoot.innerHTML = `
        <style>
            :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; }
            *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
            .sp-vibe-tab-container { display: flex; background: rgba(255,255,255,0.05); padding: 4px; border-radius: 8px; }
            .sp-vibe-tab { background: transparent; border: none; color: #b3b3b3; padding: 6px 12px; border-radius: 6px; font-weight: 600; font-size: 12px; cursor: pointer; transition: all 0.2s; }
            .sp-vibe-tab.active { background: #333; color: #fff; box-shadow: 0 2px 4px rgba(0,0,0,0.2); }
            .sp-strictness-section { padding: 16px 24px; border-bottom: 1px solid #282828; flex-shrink: 0; background: rgba(0,0,0,0.1); }
            .sp-strictness-header { color: #b3b3b3; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 10px; text-align: left; }
            .sp-strictness-container { display: flex; gap: 10px; justify-content: center; }
            .sp-strictness-btn { flex: 1; padding: 10px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; color: #b3b3b3; font-weight: 700; font-size: 13px; cursor: pointer; transition: all 0.2s; }
            .sp-strictness-btn:hover:not(.active) { background: rgba(255,255,255,0.06); color: #fff; }
            .sp-strictness-btn.active { background: rgba(30,215,96,0.1); border-color: #1ed760; color: #1ed760; box-shadow: 0 4px 12px rgba(30,215,96,0.1); }
            .sp-vibe-body-area { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 24px; scrollbar-width: thin; scrollbar-color: #535353 transparent; }
            .sp-vibe-body-area::-webkit-scrollbar { width: 8px; }
            .sp-vibe-body-area::-webkit-scrollbar-thumb { background-color: #535353; border-radius: 4px; }
            .sp-vibe-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
            .sp-vibe-card { background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 16px 8px; display: flex; flex-direction: column; align-items: center; text-align: center; cursor: pointer; transition: background-color 0.1s ease, border-color 0.1s ease, box-shadow 0.1s ease; }
            .sp-vibe-card:hover:not(.disabled):not(.selected) { background: rgba(255,255,255,0.06); border-color: rgba(255,255,255,0.18); }
            .sp-vibe-card.selected { background: rgba(30,215,96,0.1); border-color: #1ed760; }
            .sp-vibe-card.disabled { opacity: 0.3; filter: grayscale(1); cursor: not-allowed; }
            .sp-vibe-card-icon { width: 32px; height: 32px; margin-bottom: 12px; display: flex; justify-content: center; align-items: center; filter: drop-shadow(0 2px 6px rgba(0,0,0,0.5)); }
            .sp-vibe-card-icon svg { width: 100% !important; height: 100% !important; }
            .sp-vibe-card-title { font-size: 13px; font-weight: 800; color: #fff; margin-bottom: 4px; line-height: 1.2; padding: 0 4px; }
            .sp-vibe-card-count { font-size: 11px; font-weight: 600; color: #b3b3b3; }
            .sp-vibe-mixer-row { display: flex; align-items: center; gap: 16px; background: rgba(255,255,255,0.02); padding: 12px 16px; border-radius: 8px; margin-bottom: 8px; border: 1px solid rgba(255,255,255,0.04); transition: border-color 0.2s, background 0.2s; }
            .sp-vibe-mixer-row:hover:not(.disabled-row) { background: rgba(255,255,255,0.04); }
            .sp-vibe-mixer-row:focus-within { border-color: rgba(255,255,255,0.15); }
            .sp-vibe-mixer-icon { width: 24px; height: 24px; flex-shrink: 0; display: flex; justify-content: center; align-items: center; }
            .sp-vibe-mixer-icon svg { width: 100% !important; height: 100% !important; }
            .sp-vibe-mixer-label { width: 130px; font-size: 13px; font-weight: 700; color: #fff; flex-shrink: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .sp-slider-wrapper { flex: 1; display: flex; align-items: center; gap: 12px; }
            .sp-mixer-slider { -webkit-appearance: none; width: 100%; height: 4px; background: rgba(255,255,255,0.1); border-radius: 2px; outline: none; }
            .sp-mixer-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%; background: #1ed760; cursor: pointer; transition: transform 0.1s; }
            .sp-mixer-slider::-webkit-slider-thumb:hover { transform: scale(1.1); }
            .sp-mixer-pct { width: 36px; font-size: 12px; font-weight: 700; color: #b3b3b3; text-align: right; font-variant-numeric: tabular-nums; }
            .sp-vibe-info-panel { width: 270px; background: rgba(0,0,0,0.15); border-left: 1px solid #282828; padding: 24px; display: flex; flex-direction: column; overflow-y: auto; flex-shrink: 0; }
            .sp-info-title { font-size: 18px; font-weight: 800; color: #fff; margin-bottom: 8px; display: flex; align-items: center; gap: 8px; line-height: 1.2; }
            .sp-info-desc { font-size: 13px; color: #b3b3b3; line-height: 1.5; margin-bottom: 16px; }
            .sp-info-icon { width: 40px; height: 40px; margin-bottom: 16px; display: flex; align-items: center; filter: drop-shadow(0 2px 6px rgba(0,0,0,0.5)); }
            .sp-info-icon svg { width: 100% !important; height: 100% !important; }
            #sp-vibe-info-content { display: grid; grid-template-areas: "stack"; flex: 1; align-items: start; margin-top: 24px; }
            #sp-vibe-info-default, #sp-vibe-info-dynamic { grid-area: stack; transition: opacity 0.15s ease-in-out; opacity: 1; pointer-events: auto; }
            #sp-vibe-info-dynamic.hidden, #sp-vibe-info-default.hidden { opacity: 0; pointer-events: none; }
            .sp-vibe-footer { padding: 16px 24px; border-top: 1px solid #282828; background: rgba(0,0,0,0.2); display: flex; justify-content: space-between; align-items: center; flex-shrink: 0; flex-wrap: wrap; gap: 10px; }
            .sp-btn { padding: 10px 24px; border-radius: 32px; font-weight: 700; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px; cursor: pointer; border: none; transition: transform 0.1s, filter 0.2s, background-color 0.2s, color 0.2s, border-color 0.2s; }
            .sp-btn-secondary { background: transparent; color: #fff; border: 1px solid #727272; }
            .sp-btn-secondary:not(:disabled):hover { border-color: #fff; }
            .sp-btn-primary { background: #1ed760; color: #000; }
            .sp-btn-primary:not(:disabled):hover { background: #3be477; }
            .sp-btn:disabled { cursor: not-allowed; transform: none !important; }
            .sp-btn-secondary:disabled { border-color: rgba(255,255,255,0.1); color: rgba(255,255,255,0.3); }
            .sp-btn-primary:disabled { background: rgba(255,255,255,0.1); color: rgba(255,255,255,0.3); }
            .sp-close-icon-btn { background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.1); border-radius: 50%; width: 32px; height: 32px; color: white; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.2s; }
            .sp-close-icon-btn:hover { background: rgba(255,255,255,0.15); border-color: rgba(255,255,255,0.3); }
            .sp-vibe-settings-container { display: flex; align-items: center; background: rgba(255,255,255,0.05); border-radius: 20px; transition: max-width 0.3s cubic-bezier(0.25, 0.8, 0.25, 1); max-width: 36px; height: 36px; overflow: hidden; border: 1px solid rgba(255,255,255,0.1); box-sizing: border-box; }
            .sp-vibe-settings-container.expanded { max-width: 450px; }
            .sp-vibe-settings-expander { background: transparent; border: none; color: #b3b3b3; cursor: pointer; width: 34px; height: 34px; display: flex; justify-content: center; align-items: center; flex-shrink: 0; padding: 0; transition: color 0.2s, background-color 0.2s; border-radius: 17px; }
            .sp-vibe-settings-expander:hover, .sp-vibe-settings-container.expanded .sp-vibe-settings-expander { color: #fff; background: rgba(255,255,255,0.1); }
            .sp-vibe-settings-controls { display: flex; align-items: center; opacity: 0; transition: opacity 0.2s; white-space: nowrap; padding-left: 10px; padding-right: 16px; gap: 16px; pointer-events: none; }
            .sp-vibe-settings-container.expanded .sp-vibe-settings-controls { opacity: 1; pointer-events: auto; transition-delay: 0.1s; }
            .sp-vibe-setting-item { display: flex; align-items: center; gap: 6px; }
            .sp-vibe-setting-item input[type="checkbox"] { accent-color: #1ed760; width: 16px; height: 16px; margin: 0; cursor: pointer; }
            .sp-vibe-setting-item label { font-size: 13px; color: #b3b3b3; font-weight: 500; cursor: pointer; user-select: none; margin-top: 1px; }
            .sp-vibe-setting-item input[type="number"] { width: 70px; background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.1); color: #fff; border-radius: 6px; padding: 4px 4px 4px 8px; font-size: 13px; font-family: inherit; margin-left: 2px; }
            .sp-vibe-setting-divider { width: 1px; height: 14px; background-color: rgba(255,255,255,0.15); flex-shrink: 0; }
            @media (max-width: 720px) {
                .sp-vibe-main-split { flex-direction: column; overflow-y: auto; }
                .sp-vibe-left-pane { border-right: none !important; flex: 0 0 auto !important; }
                .sp-vibe-header { padding-right: 68px !important; flex-wrap: wrap; gap: 10px; }
                .sp-vibe-grid { grid-template-columns: repeat(2, 1fr); }
                .sp-vibe-info-panel { width: 100%; border-left: none; border-top: 1px solid #282828; padding: 16px 24px; flex-shrink: 0; }
                #sp-vibe-info-content { margin-top: 0; }
                .sp-vibe-settings-container.expanded { max-width: 100%; height: auto; }
                .sp-vibe-settings-controls { flex-wrap: wrap; white-space: normal; padding: 6px 12px; gap: 8px 14px; }
            }
        </style>

        <div style="position: absolute; top: 20px; right: 24px; z-index: 10;">
            <button class="sp-close-icon-btn" id="sp-vibe-close-x" title="Close">
                ${closeIconSmall2Svg}
            </button>
        </div>

        <div class="sp-vibe-main-split" style="display: flex; flex: 1; min-height: 0;">
            <div class="sp-vibe-left-pane" style="flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid #282828;">
                <div class="sp-vibe-header" style="padding: 20px 24px 16px; border-bottom: 1px solid #282828; display: flex; justify-content: space-between; align-items: center; flex-shrink: 0;">
                    <div style="display: flex; flex-direction: column; padding-right: 16px; min-width: 0;">
                        <h2 style="margin: 0; color: white; font-size: 22px; font-weight: 800; line-height: 1;">Vibe Filter</h2>
                        <div style="display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: #b3b3b3; margin-top: 6px;">
                            <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 250px;" title="${escapeHtml(sourceName)}">${escapeHtml(sourceName)}</span>
                            <span style="font-size: 9px; color: rgba(255,255,255,0.3);">●</span>
                            <span style="white-space: nowrap; color: rgba(255,255,255,0.6); font-variant-numeric: tabular-nums;">${playableTracks.length} Tracks</span>
                        </div>
                    </div>
                    <div class="sp-vibe-tab-container" style="flex-shrink: 0;">
                        <button class="sp-vibe-tab active" data-view="grid">Grid</button>
                        <button class="sp-vibe-tab" data-view="mixer">Mixer</button>
                    </div>
                </div>

                <div class="sp-strictness-section">
                    <div class="sp-strictness-header">Vibe Match Strictness Level</div>
                    <div class="sp-strictness-container">
                        <button class="sp-strictness-btn ${strictness === 0.4 ? 'active' : ''}" data-strict="0.4">Broad Match</button>
                        <button class="sp-strictness-btn ${strictness === 0.6 ? 'active' : ''}" data-strict="0.6">Balanced Match</button>
                        <button class="sp-strictness-btn ${strictness === 0.8 ? 'active' : ''}" data-strict="0.8">Strict Match</button>
                    </div>
                </div>

                <div class="sp-vibe-body-area" id="sp-vibe-body-area"></div>
            </div>

            <div class="sp-vibe-info-panel" id="sp-vibe-info-panel">
                <div id="sp-vibe-info-content">
                    <div id="sp-vibe-info-default">
                        <div class="sp-info-title">Vibe Guide</div>
                        <div class="sp-info-desc" style="font-size: 12px; line-height: 1.4;">Select vibes to filter tracks based on their audio features.<br><br><b style="color: #fff;">Grid Mode:</b> Acts as a standard filter. Select multiple vibes to include all tracks that match <i>any</i> of them.<br><br><b style="color: #fff;">Mixer Mode:</b> Acts as a volume knob. Set percentages to pull the top scoring tracks from that vibe's available pool (e.g., 50% pulls the top half of matching tracks).</div>
                    </div>
                    <div id="sp-vibe-info-dynamic" class="hidden">
                        <div class="sp-info-icon" id="sp-info-dynamic-icon"></div>
                        <div class="sp-info-title" id="sp-info-dynamic-title"></div>
                        <div class="sp-info-desc" id="sp-info-dynamic-desc"></div>
                    </div>
                </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                <div style="margin-top: auto; padding-top: 20px; border-top: 1px solid rgba(255,255,255,0.1); display: flex; flex-direction: column; align-items: center; text-align: center;">
                    <div style="font-size: 11px; color: rgba(255,255,255,0.5); font-weight: 700; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px;">Total Selected</div>
                    <div id="vibe-total-count" style="font-size: 48px; font-weight: 800; color: #f15e6c; line-height: 1; text-shadow: 0 2px 10px rgba(0,0,0,0.3);">0</div>
                    <div id="vibe-total-label" style="font-size: 14px; font-weight: 700; color: #b3b3b3; margin-top: 6px;">Tracks</div>
                </div>
            </div>
        </div>

        <div class="sp-vibe-footer">
            <div id="sp-vibe-settings-container" class="sp-vibe-settings-container">
                <button id="sp-vibe-settings-expander" class="sp-vibe-settings-expander" title="Settings">
                    ${settingsIconSvg.replace('width="22"', 'width="18"').replace('height="22"', 'height="18"')}
                </button>
                <div id="sp-vibe-settings-controls" class="sp-vibe-settings-controls">
                    <div class="sp-vibe-setting-item">
                        <input type="checkbox" id="sp-vibe-limit-checkbox" ${limitEnabled ? 'checked' : ''}>
                        <label for="sp-vibe-limit-checkbox">Limit Tracks:</label>
                        <input type="number" id="sp-vibe-limit-input" value="${limitCount}" min="1">
                    </div>
                    <div class="sp-vibe-setting-divider"></div>
                    <div class="sp-vibe-setting-item">
                        <input type="checkbox" id="sp-vibe-append-name" ${appendNameChecked ? 'checked' : ''}>
                        <label for="sp-vibe-append-name">Append vibe name to title</label>
                    </div>
                </div>
            </div>
            <div style="display: flex; gap: 12px; align-items: center;">
                <button id="sp-vibe-play-btn" class="sp-btn sp-btn-secondary" disabled>Play Now</button>
                <button id="sp-vibe-create-btn" class="sp-btn sp-btn-primary" disabled>Create Playlist</button>
            </div>
      </div>
      `

		const bodyArea = control('#sp-vibe-body-area')
		const countHeader = control('#vibe-total-count')
		const countLabel = control('#vibe-total-label')
		const playBtn = control<HTMLButtonElement>('#sp-vibe-play-btn')
		const createBtn = control<HTMLButtonElement>('#sp-vibe-create-btn')
		const closeBtn = control<HTMLButtonElement>('#sp-vibe-close-x')
		const appendNameCheckbox = control<HTMLInputElement>('#sp-vibe-append-name')
		const settingsContainer = control('#sp-vibe-settings-container')
		const settingsExpander = control<HTMLButtonElement>(
			'#sp-vibe-settings-expander'
		)
		const limitCheckbox = control<HTMLInputElement>('#sp-vibe-limit-checkbox')
		const limitInput = control<HTMLInputElement>('#sp-vibe-limit-input')

		settingsExpander.addEventListener(
			'click',
			() => settingsContainer.classList.toggle('expanded'),
			{ signal }
		)

		appendNameCheckbox.addEventListener(
			'change',
			() =>
				localStorage.setItem(
					'boxsmix-vibe-append-name',
					appendNameCheckbox.checked
				),
			{ signal }
		)

		limitCheckbox.addEventListener(
			'change',
			() => {
				limitEnabled = limitCheckbox.checked
				localStorage.setItem('boxsmix-vibe-limit-enabled', limitEnabled)
			},
			{ signal }
		)

		limitInput.addEventListener(
			'input',
			() => {
				const value = readLimitCount(limitInput.value)
				if (value !== undefined) {
					limitCount = value
					localStorage.setItem('boxsmix-vibe-limit-count', limitCount)
				}
			},
			{ signal }
		)

		const infoDefault = control('#sp-vibe-info-default')
		const infoDynamic = control('#sp-vibe-info-dynamic')
		const infoDynIcon = control('#sp-info-dynamic-icon')
		const infoDynTitle = control('#sp-info-dynamic-title')
		const infoDynDesc = control('#sp-info-dynamic-desc')

		let infoResetTimeout: ReturnType<typeof setTimeout> | undefined

		const setInfo = (
			title: string,
			description: string,
			iconHtml: string | null,
			color: string
		) => {
			if (signal.aborted) return
			clearTimeout(infoResetTimeout)
			infoResetTimeout = undefined

			infoDynTitle.textContent = title
			infoDynTitle.style.color = color
			infoDynDesc.textContent = description
			infoDynIcon.innerHTML = iconHtml ?? ''
			infoDynIcon.style.color = color
			infoDynIcon.style.display = iconHtml ? 'flex' : 'none'

			infoDefault.classList.add('hidden')
			infoDynamic.classList.remove('hidden')
		}

		const resetInfo = () => {
			if (signal.aborted) return
			clearTimeout(infoResetTimeout)
			infoResetTimeout = setTimeout(() => {
				infoDynamic.classList.add('hidden')
				infoDefault.classList.remove('hidden')
				infoResetTimeout = undefined
			}, 300)
		}

		const getIndividualVibeCount = (vibeId: VibeId) => {
			return playableTracks.filter(
				(track) => vibeScore(track, vibeId) >= strictness
			).length
		}

		const getFilteredTracks = () => {
			if (viewMode === 'grid') {
				const weights = Object.fromEntries(activeVibes)
				return playableTracks.filter((track) =>
					evaluateTrackVibeMatch(track, weights, strictness)
				)
			}

			const combinedTracks = new Map<string, PlayableVibeTrack>()
			for (const [vibe, weight] of activeVibes) {
				const passingTracks = playableTracks.filter(
					(track) => vibeScore(track, vibe) >= strictness
				)
				passingTracks.sort((a, b) => vibeScore(b, vibe) - vibeScore(a, vibe))
				const targetCount = Math.round(passingTracks.length * weight)
				for (const track of passingTracks.slice(0, targetCount)) {
					if (!combinedTracks.has(track.uri)) {
						combinedTracks.set(track.uri, track)
					}
				}
			}
			return Array.from(combinedTracks.values())
		}

		const updateGlobalState = () => {
			const filtered = getFilteredTracks()
			const count = filtered.length
			countHeader.innerText = String(count)
			countHeader.style.color = count > 0 ? '#1ed760' : '#f15e6c'
			countLabel.innerText = count === 1 ? 'Track' : 'Tracks'
			playBtn.disabled = count === 0
			createBtn.disabled = count === 0
		}

		const renderGrid = () => {
			const cards = VIBE_DEFS.map((def) => ({
				...def,
				count: getIndividualVibeCount(def.id),
			}))

			cards.sort((a, b) => {
				if (a.count === 0 && b.count > 0) return 1
				if (a.count > 0 && b.count === 0) return -1
				return 0
			})

			let html = `<div class="sp-vibe-grid">`
			cards.forEach((c) => {
				const isSelected = activeVibes.has(c.id)
				const disabledClass = c.count === 0 ? 'disabled' : ''
				const selectedClass = isSelected ? 'selected' : ''

				html += `
                  <div class="sp-vibe-card ${disabledClass} ${selectedClass}" data-id="${c.id}">
                      <div class="sp-vibe-card-icon" style="color: ${c.color};">${c.icon}</div>
                      <div class="sp-vibe-card-title">${c.label}</div>
                      <div class="sp-vibe-card-count">${c.count} tracks</div>
                  </div>
              `
			})
			html += `</div>`
			bodyArea.innerHTML = html

			bodyArea
				.querySelectorAll<HTMLElement>('.sp-vibe-card')
				.forEach((card) => {
					const definition = vibeDefinitions.get(card.dataset.id ?? '')
					if (!definition) return
					card.addEventListener('mouseenter', () => {
						setInfo(
							definition.label,
							definition.long_desc,
							definition.icon,
							definition.color
						)
					})
					card.addEventListener('mouseleave', resetInfo)

					if (!card.classList.contains('disabled')) {
						card.addEventListener('click', () => {
							if (signal.aborted) return
							if (activeVibes.has(definition.id)) {
								activeVibes.delete(definition.id)
								card.classList.remove('selected')
							} else {
								activeVibes.set(definition.id, 1)
								card.classList.add('selected')
							}
							updateGlobalState()
						})
					}
				})
		}

		const renderMixer = () => {
			let html = ``
			VIBE_DEFS.forEach((c) => {
				const count = getIndividualVibeCount(c.id)
				if (count === 0) activeVibes.delete(c.id)
				const weight = activeVibes.get(c.id) ?? 0

				const pct = Math.round(weight * 100)
				const isDisabled = count === 0
				const disabledClass = isDisabled ? 'disabled-row' : ''
				const disabledInline = isDisabled
					? 'opacity: 0.35; cursor: not-allowed;'
					: ''

				html += `
                  <div class="sp-vibe-mixer-row ${disabledClass}" style="${disabledInline}" data-id="${c.id}">
                      <div class="sp-vibe-mixer-icon" style="color: ${c.color}; filter: drop-shadow(0 0 4px ${c.color}80);">${c.icon}</div>
                      <div class="sp-vibe-mixer-label">${c.label}</div>
                      <div class="sp-slider-wrapper">
                          <input type="range" class="sp-mixer-slider" data-id="${c.id}" min="0" max="100" value="${pct}" style="background: linear-gradient(to right, #1ed760 ${pct}%, rgba(255,255,255,0.1) ${pct}%);" ${isDisabled ? 'disabled' : ''}>
                          <span class="sp-mixer-pct" id="pct-${c.id}">${pct}%</span>
                      </div>
                  </div>
              `
			})
			bodyArea.innerHTML = html

			bodyArea
				.querySelectorAll<HTMLElement>('.sp-vibe-mixer-row')
				.forEach((row) => {
					const definition = vibeDefinitions.get(row.dataset.id ?? '')
					if (!definition) return
					row.addEventListener('mouseenter', () => {
						setInfo(
							definition.label,
							definition.long_desc,
							definition.icon,
							definition.color
						)
					})
					row.addEventListener('mouseleave', resetInfo)
				})

			bodyArea
				.querySelectorAll<HTMLInputElement>('.sp-mixer-slider:not([disabled])')
				.forEach((slider) => {
					const definition = vibeDefinitions.get(slider.dataset.id ?? '')
					if (!definition) return
					const percent = control(`#pct-${definition.id}`)
					slider.addEventListener('input', () => {
						if (signal.aborted) return
						const val = slider.valueAsNumber
						slider.style.background = `linear-gradient(to right, #1ed760 ${val}%, rgba(255,255,255,0.1) ${val}%)`
						percent.innerText = `${val}%`

						if (val === 0) {
							activeVibes.delete(definition.id)
						} else {
							activeVibes.set(definition.id, val / 100)
						}
						updateGlobalState()
					})
				})
		}

		const refreshView = () => {
			if (viewMode === 'grid') renderGrid()
			else renderMixer()
			updateGlobalState()
		}

		const viewTabs =
			shadowRoot.querySelectorAll<HTMLButtonElement>('.sp-vibe-tab')
		viewTabs.forEach((btn) => {
			btn.addEventListener(
				'click',
				() => {
					if (btn.classList.contains('active')) return
					const nextView = btn.dataset.view
					if (nextView !== 'grid' && nextView !== 'mixer') return
					viewTabs.forEach((tab) => tab.classList.remove('active'))
					btn.classList.add('active')
					viewMode = nextView

					if (viewMode === 'grid') {
						for (const id of activeVibes.keys()) activeVibes.set(id, 1)
					}
					refreshView()
				},
				{ signal }
			)
		})

		const strictnessButtons =
			shadowRoot.querySelectorAll<HTMLButtonElement>('.sp-strictness-btn')
		strictnessButtons.forEach((btn) => {
			btn.addEventListener(
				'mouseenter',
				() => {
					const level = btn.dataset.strict
					let title = 'Broad Match'
					let desc =
						'A relaxed filter that catches tracks loosely fitting the selected vibe. Yields a larger playlist with more variety.'
					if (level === '0.6') {
						title = 'Balanced Match'
						desc =
							'A balanced filter that requires tracks to confidently match the vibe while allowing some stylistic flexibility.'
					} else if (level === '0.8') {
						title = 'Strict Match'
						desc =
							'A highly rigorous filter. Only tracks that perfectly embody the selected vibe are included. Yields a smaller, focused playlist.'
					}
					setInfo(title, desc, null, '#1ed760')
				},
				{ signal }
			)
			btn.addEventListener('mouseleave', resetInfo, { signal })

			btn.addEventListener(
				'click',
				() => {
					if (btn.classList.contains('active')) return
					const value = readStrictness(btn.dataset.strict)
					if (value === undefined) return
					strictnessButtons.forEach((button) =>
						button.classList.remove('active')
					)
					btn.classList.add('active')
					strictness = value
					localStorage.setItem('boxsmix-vibe-strictness', strictness)
					refreshView()
				},
				{ signal }
			)
		})

		refreshView()

		const getVibeLabels = () => {
			if (activeVibes.size === 0) {
				return { shortName: 'Vibe Blend', longDesc: 'Vibe Blend' }
			}

			const vibeDetails = Array.from(activeVibes, ([id, weight]) => {
				const name = vibeDefinitions.get(id)?.label.split('/')[0].trim() ?? id
				return { name, weight }
			})

			let shortName = 'Vibe Blend'
			if (activeVibes.size === 1) {
				shortName = vibeDetails[0].name
			} else if (activeVibes.size === 2) {
				shortName = `${vibeDetails[0].name} & ${vibeDetails[1].name}`
			}

			const longDescParts = vibeDetails.map((v) => {
				if (viewMode === 'mixer') {
					return `${v.name} (${Math.round(v.weight * 100)}%)`
				}
				return v.name
			})

			let longDesc = ''
			if (longDescParts.length === 1) {
				longDesc = longDescParts[0]
			} else if (longDescParts.length === 2) {
				longDesc = `${longDescParts[0]} and ${longDescParts[1]}`
			} else {
				const last = longDescParts.pop()
				longDesc = `${longDescParts.join(', ')}, and ${last}`
			}

			return { shortName, longDesc }
		}

		const getDominantVibe = () => {
			let dominant: VibeId | 'wave' = 'wave'
			let strongestWeight = 0
			for (const [vibe, weight] of activeVibes) {
				if (weight > strongestWeight) {
					dominant = vibe
					strongestWeight = weight
				}
			}
			return dominant
		}

		const cleanup = () => {
			lifecycle.abort()
			clearTimeout(infoResetTimeout)
		}
		overlay._cleanup = cleanup

		const close = () => {
			if (signal.aborted) return
			cleanup()
			overlay.style.pointerEvents = 'none'
			overlay.style.opacity = '0'
			setTimeout(() => overlay.remove(), 200)
		}

		document.addEventListener(
			'keydown',
			(event) => {
				if (event.key !== 'Escape') return
				event.preventDefault()
				event.stopPropagation()
				close()
			},
			{ capture: true, signal }
		)
		closeBtn.addEventListener('click', close, { signal })
		overlay.addEventListener(
			'click',
			(e) => {
				if (e.target === overlay) {
					e.preventDefault()
					e.stopPropagation()
				}
			},
			{ signal }
		)

		const playSelection = async () => {
			const finalTracks = getFilteredTracks()
			if (finalTracks.length === 0) return

			close()

			try {
				let tracksToPlay = finalTracks
				const queueLimit =
					preferences.energyWaveShuffleLimit === 'all'
						? Infinity
						: Number.parseInt(preferences.energyWaveShuffleLimit, 10) ||
							Infinity

				if (preferences.useEnergyWaveShuffle) {
					if (queueLimit < tracksToPlay.length) {
						tracksToPlay = shuffleArray(tracksToPlay).slice(0, queueLimit)
					}
					const isSingleVibe = activeVibes.size === 1

					showNotification(
						isSingleVibe
							? `Applying Vibe Flow...`
							: 'Performing Randomized Energy Wave Shuffle...'
					)

					const tracksWithData = tracksToPlay.filter(
						(track) => track.features.energy != null
					)
					const tracksWithoutData = tracksToPlay.filter(
						(track) => track.features.energy == null
					)

					if (tracksWithData.length < 3) {
						tracksToPlay = shuffleArray(tracksToPlay)
					} else {
						const persona = getDominantVibe()
						const waveSorted = isSingleVibe
							? await energyWaveSort(tracksWithData, persona)
							: await randomizedEnergyWaveSort(tracksWithData, {
									persona,
								})
						tracksToPlay = [...waveSorted, ...shuffleArray(tracksWithoutData)]
					}
				} else {
					tracksToPlay = shuffleArray(finalTracks)
				}

				if (
					limitEnabled &&
					limitCount > 0 &&
					tracksToPlay.length > limitCount
				) {
					tracksToPlay = tracksToPlay.slice(0, limitCount)
				}

				const contextUri =
					currentUri &&
					!isLikedSongsPage(currentUri) &&
					!isLocalFilesPage(currentUri)
						? currentUri
						: null

				await setQueueFromTracks(tracksToPlay, contextUri, 'shuffle')
			} catch (err) {
				console.error('[BoxsMix] Error setting queue for Vibe Filter:', err)
				showNotification('Failed to set queue.', true)
			}
		}

		const createSelection = async () => {
			const finalTracks = getFilteredTracks()
			if (finalTracks.length === 0) return

			close()

			try {
				startProcessing('Creating...')
				const vibeLabels = getVibeLabels()
				const playlistName = appendNameCheckbox.checked
					? `${sourceName} (${vibeLabels.shortName})`
					: sourceName

				let strictnessLabel = 'Broad'
				if (strictness === 0.6) strictnessLabel = 'Balanced'
				if (strictness === 0.8) strictnessLabel = 'Strict'

				const playlistDesc = `Filtered for ${vibeLabels.longDesc} (${strictnessLabel} Match). Created by BoxsMix.`

				let tracksToSave = finalTracks
				const tracksWithData = finalTracks.filter(
					(track) => track.features.energy != null
				)
				const tracksWithoutData = finalTracks.filter(
					(track) => track.features.energy == null
				)

				if (tracksWithData.length >= 3) {
					setProgress('Sorting...')
					const persona = getDominantVibe()
					if (activeVibes.size === 1) {
						const sorted = await energyWaveSort(tracksWithData, persona)
						tracksToSave = [...sorted, ...tracksWithoutData]
					} else {
						const sorted = await randomizedEnergyWaveSort(tracksWithData, {
							persona,
						})
						tracksToSave = [...sorted, ...shuffleArray(tracksWithoutData)]
					}
					setProgress('Creating...')
				}

				if (
					limitEnabled &&
					limitCount > 0 &&
					tracksToSave.length > limitCount
				) {
					tracksToSave = tracksToSave.slice(0, limitCount)
				}

				const trackUris = tracksToSave.map((t) => t.uri)

				const newPlaylist = await createPlaylist(playlistName, playlistDesc)

				for (let start = 0; start < trackUris.length; start += PLAYLIST_LIMIT) {
					const batchUris = trackUris.slice(start, start + PLAYLIST_LIMIT)
					await addTracksToPlaylist(newPlaylist.id, batchUris, {
						knownEmpty: start === 0,
					})
				}

				await addPlaylistToLibrary(newPlaylist.uri)

				if (sourceCoverUrl && !isDefaultMosaicCover(sourceCoverUrl)) {
					try {
						const b64Image =
							currentUri && URI.isArtist(currentUri)
								? await toBase64(sourceCoverUrl)
								: await imageUrlToBase64(sourceCoverUrl)
						await setPlaylistImage(newPlaylist.id, b64Image)
					} catch (e) {
						console.warn(
							'[BoxsMix] Failed to copy cover art for vibe filter',
							e
						)
					}
				}

				await navigateToPlaylist(newPlaylist)
				showNotification(`Playlist "${playlistName}" created successfully!`)
			} catch (err) {
				console.error('[BoxsMix] Error creating playlist for Vibe Filter:', err)
				showNotification('Failed to create playlist.', true)
			} finally {
				resetButtons()
			}
		}

		playBtn.addEventListener(
			'click',
			() => {
				void playSelection()
			},
			{ signal }
		)
		createBtn.addEventListener(
			'click',
			() => {
				void createSelection()
			},
			{ signal }
		)

		overlay.appendChild(modalContainer)
		document.body.appendChild(overlay)
		requestAnimationFrame(() => {
			if (!signal.aborted) overlay.style.opacity = '1'
		})
	}

	async function handleVibeFilter() {
		const request = ++latestModalRequest
		latestMenuRequest = request
		const isSuperseded = () => request !== latestModalRequest
		const loadOptions = { isCancelled: isSuperseded }
		const reportProgress: SetProgress = (label) => {
			if (!isSuperseded()) setProgress(label)
		}

		try {
			startProcessing()
			const currentUri = getCurrentUri()
			if (!currentUri) {
				showNotification('Please select a playlist or artist first')
				return
			}

			let tracks: Array<ActionTrack | ArtistTrack>

			if (URI.isPlaylistV1OrV2(currentUri)) {
				tracks = await getPlaylistTracks(currentUri.split(':')[2], loadOptions)
			} else if (URI.isArtist(currentUri)) {
				const artistTracks = (
					await artistDiscography.getTracks(currentUri, {
						progress: reportProgress,
					})
				).filter(hasPlayableUri)
				if (isSuperseded()) return
				if (artistTracks.length === 0) throw new Error('No tracks found')
				tracks = await artistDiscography.prepareTracks(artistTracks, {
					progress: reportProgress,
				})
			} else if (isLikedSongsPage(currentUri)) {
				tracks = await getLikedSongs(false, loadOptions)
			} else if (isLocalFilesPage(currentUri)) {
				tracks = await getLocalFilesTracks(loadOptions)
			} else if (URI.isAlbum(currentUri)) {
				const albumId = currentUri.split(':')[2]
				tracks = await getAlbumTracks(albumId)
			} else {
				throw new Error('Invalid playlist or artist page')
			}

			if (isSuperseded()) return
			const sourceTracks = tracks.filter(hasPlayableUri)
			if (sourceTracks.length === 0) {
				throw new Error('No tracks found')
			}

			const { convertedTracks, unconvertedCount } =
				await convertLocalTracksToSpotify(
					sourceTracks,
					reportProgress,
					'strict_remove'
				)
			if (isSuperseded()) return

			if (unconvertedCount > 0) {
				const plural = unconvertedCount === 1 ? 'track' : 'tracks'
				showNotification(
					`${unconvertedCount} local ${plural} not found on Spotify and were skipped.`,
					'warning'
				)
			}

			const playableTracks = convertedTracks.filter(hasPlayableUri)
			if (playableTracks.length === 0) {
				throw new Error('No tracks found')
			}
			setProgress('Analyzing...')
			const audioTrackId = (uri: string) =>
				URI.isLocal(uri) ? undefined : uri.split(':').at(2)
			const trackIds = playableTracks
				.map(({ uri }) => audioTrackId(uri))
				.filter((id): id is string => !!id)
			const allStats = await getBatchTrackStats(trackIds)
			if (isSuperseded()) return

			const tracksWithVibes: Array<VibeTrack> = playableTracks.map((track) => {
				const trackId = audioTrackId(track.uri)
				const features = (trackId ? allStats[trackId] : undefined) ?? {}
				const vibeScores = calculateTrackVibeScores(features)
				return { ...track, features, vibeScores }
			})

			await openVibeFilterModal(request, tracksWithVibes, currentUri)
		} catch (error) {
			if (isSuperseded()) return
			console.error('Error in vibe filter:', error)
			showNotification(
				'An error occurred while preparing the vibe filter.',
				true
			)
		} finally {
			if (request === latestMenuRequest) resetButtons()
		}
	}

	return { handleVibeFilter, showVibeFilterModal }
}
