import { closeIconSmall2Svg, penIconSvg, settingsSvg } from '../icons.ts'
import { firstNonempty } from '../track-format.ts'
import { showAppearanceModal } from './appearance-modal.ts'
import {
	DEDICATED_PLAYLIST_COVERS,
	DEDICATED_PLAYLIST_DEFAULTS,
	isDedicatedType,
	playlistCardsData,
} from './cards.ts'
import type { DedicatedCard, DedicatedType } from './cards.ts'
import type {
	DedicatedPlaylistDependencies,
	DedicatedRunResult,
} from './dependencies.ts'
import { createOverlay, listenAsync, requiredElement } from './dialog-dom.ts'
import type { DedicatedJobStore } from './jobs.ts'
import { showDedicatedScheduleModal } from './schedule-modal.ts'
import { DEDICATED_KEYS, readSaved } from './settings.ts'
import type { DedicatedBehavior, DedicatedSettings } from './settings.ts'
import { showDedicatedSettingsModal } from './settings-modal.ts'
import {
	readBehaviors,
	readCardMetadata,
	readLinks,
	readOverrides,
	saveCardName,
} from './targets.ts'
import type { DedicatedTargets } from './targets.ts'

const globalCreationsIconSvg = `<svg width="10" height="10" viewBox="0 0 24 24" fill="#1ed760"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"/></svg>`

export function showCreatePlaylistModal(
	deps: Pick<
		DedicatedPlaylistDependencies,
		'storage' | 'cache' | 'ui' | 'playlists' | 'stats' | 'schedules' | 'tracks'
	>,
	settings: DedicatedSettings,
	store: DedicatedJobStore,
	targets: DedicatedTargets,
	runCard: (type: DedicatedType) => Promise<DedicatedRunResult>
) {
	const {
		storage,
		cache,
		stats,
		playlists,
		ui: { escapeHtml, settingsIcon: settingsIconSvg },
	} = deps
	const reopen = () =>
		showCreatePlaylistModal(deps, settings, store, targets, runCard)
	let isClosing = false
	const overlay = createOverlay('boxsmix-create-playlist-overlay')
	overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.7);
        backdrop-filter: blur(5px);
        -webkit-backdrop-filter: blur(5px);
        z-index: 2002;
        display: flex; justify-content: center; align-items: center;
        opacity: 0;
        transition: opacity 0.2s ease;
        box-sizing: border-box; padding: 20px 0;
    `

	const modalContainer = document.createElement('div')
	modalContainer.className =
		'boxsmix-create-playlist-modal boxsmix-modal-container boxsmix-font-scope'
	modalContainer.style.cssText = `
        box-sizing: border-box !important;
        position: relative !important;
        z-index: 2003;
        width: 95vw !important;
        max-width: 1090px !important;
        min-width: min(320px, 95vw) !important;
        min-height: 0 !important;
        height: auto;
        max-height: calc(100vh - 40px);
        flex-shrink: 0 !important;
        background-color: #181818 !important;
        color: var(--spice-text, #ffffff);
        border: 1px solid #282828;
        display: flex;
        flex-direction: column;
        border-radius: 30px;
        overflow: hidden;
        box-shadow: 0 20px 50px rgba(0,0,0,0.8);
        margin: auto !important;
    `

	const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

	const cachedCounts = readSaved<Partial<Record<DedicatedType, number>>>(
		storage,
		DEDICATED_KEYS.counts,
		{}
	)
	const dedicatedPlaylistBehavior = readBehaviors(storage)
	const dedicatedPlaylistMeta = readCardMetadata(storage)
	const overrides = readOverrides(storage)
	store.getJobs().forEach((job) => {
		if (isDedicatedType(job.dedicatedType)) {
			dedicatedPlaylistBehavior[job.dedicatedType] = 'autoUpdate'
		}
	})

	const lastActiveId =
		firstNonempty(storage.getItem(DEDICATED_KEYS.lastActive)) ??
		'recommendRecentVibe'
	let defaultBgImgUrl =
		DEDICATED_PLAYLIST_COVERS[
			isDedicatedType(lastActiveId) ? lastActiveId : 'recommendRecentVibe'
		].imageUrl
	let defaultColor = '143, 70, 215'

	for (const section of playlistCardsData) {
		const card = section.cards.find((c) => c.id === lastActiveId)
		if (card) {
			defaultBgImgUrl = card.thumbnailUrl
			if (section.title === 'Discovery') defaultColor = '143, 70, 215'
			else if (section.title === 'New Releases') defaultColor = '55, 152, 165'
			else if (section.title === 'My Top Tracks') defaultColor = '36, 191, 112'
			break
		}
	}

	const getScheduleBadgeText = (schedule: number | string) => {
		if (!schedule) return 'AUTO'
		const map: Partial<Record<string, string>> = {
			10800000: '3H',
			21600000: '6H',
			43200000: '12H',
			86400000: 'DAILY',
			172800000: '2 DAYS',
			604800000: 'WEEKLY',
			2592000000: 'MONTHLY',
			'release-weekly': 'WEEKLY (FRI)',
			'release-every-two-weeks': 'BI-WEEKLY (FRI)',
			'release-monthly': 'MONTHLY (FRI)',
		}
		if (map[schedule]) return map[schedule]
		if (typeof schedule === 'number') {
			if (schedule < 3600000) {
				const minutes = Math.round(schedule / 60000)
				return `EVERY ${minutes}MIN`
			}
			const hours = schedule / 3600000
			if (hours < 24) return `EVERY ${Math.round(hours)}H`
			const days = hours / 24
			return `EVERY ${Math.round(days)}D`
		}
		return 'AUTO'
	}

	const getBadgeHtml = (mode: DedicatedBehavior, cardId: DedicatedType) => {
		if (mode === 'replace') {
			return `<span class="mode-badge replace">REPLACE</span>`
		}
		if (mode === 'autoUpdate') {
			const currentJobs = store.getJobs()
			const job = currentJobs.find((j) => j.dedicatedType === cardId)
			const text = job ? getScheduleBadgeText(job.schedule) : 'AUTO'
			return `<span class="mode-badge auto">${text}</span>`
		}
		return ''
	}

	const generateCardsHtml = (
		cards: Array<DedicatedCard>,
		category: 'discovery' | 'newReleases' | 'topTracks'
	) => {
		let rgbColor = '0, 0, 0'
		if (category === 'discovery') {
			rgbColor = '143, 70, 215'
		} else if (category === 'newReleases') {
			rgbColor = '55, 152, 165'
		} else {
			rgbColor = '36, 191, 112'
		}

		return cards
			.map((card) => {
				const isBroken = !!card.broken
				const behavior = dedicatedPlaylistBehavior[card.id] ?? 'createOnce'
				const badgeHtml = getBadgeHtml(behavior, card.id)
				const allowSettings = !isBroken

				const custom = overrides[card.id] ?? {}
				const defaultCreationName = DEDICATED_PLAYLIST_DEFAULTS[card.id]?.name
				const hasValidCustomName =
					custom.name &&
					custom.name !== defaultCreationName &&
					custom.name !== card.name
				if (
					custom.name &&
					(custom.name === defaultCreationName || custom.name === card.name)
				) {
					delete custom.name
					if (!custom.hasCustomImage) delete overrides[card.id]
					storage.setItem(DEDICATED_KEYS.overrides, JSON.stringify(overrides))
				}
				let displayTitle = hasValidCustomName
					? (custom.name ?? card.name)
					: card.name
				const displayThumbnail = card.thumbnailUrl

				const cachedMeta = dedicatedPlaylistMeta[card.id]
				const isDefaultCachedName =
					cachedMeta?.name &&
					(cachedMeta.name === defaultCreationName ||
						cachedMeta.name === card.name)
				if (isDefaultCachedName) {
					delete dedicatedPlaylistMeta[card.id]
					saveCardName(storage, card.id)
				}
				if (
					(behavior === 'replace' || behavior === 'autoUpdate') &&
					cachedMeta &&
					!isDefaultCachedName
				) {
					if (!hasValidCustomName && cachedMeta.name) {
						displayTitle = cachedMeta.name
					}
				}

				const needsIdbCover = custom.hasCustomImage === true
				const customCoverClass = needsIdbCover ? 'has-custom-cover' : ''

				const autoBtnContent =
					behavior === 'autoUpdate'
						? `Auto ${settingsSvg.replace('<svg', '<svg width="12" height="12" fill="currentColor" style="margin-left: 4px; opacity: 0.8;"')}`
						: `Auto`

				const cachedCount = cachedCounts[card.id]
				const hasCached = cachedCount != null
				const opacityStyle = hasCached ? '1' : '0'
				const countText = hasCached ? cachedCount.toLocaleString() : ''

				return `
                <div class="slim-card ${isBroken ? 'broken-card' : ''} ${customCoverClass}" data-id="${card.id}" data-name="${escapeHtml(displayTitle, '')}" data-needs-idb-cover="${needsIdbCover ? 'true' : 'false'}" style="--overlay-color: ${rgbColor};">
                    <div class="card-bg" style="background-image: url('${displayThumbnail}');"></div>
                    <div class="card-overlay"></div>
                    ${isBroken ? `<div class="broken-overlay"><span>Unavailable</span></div>` : ''}
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
                    <div class="card-content-wrapper" style="padding-bottom: 14px;">
                        <div class="card-text">
                            <div class="card-title-row">
                                <span class="card-title" title="${escapeHtml(displayTitle, '')}">${escapeHtml(displayTitle, '')}</span>
                                ${card.version ? `<span class="card-version-tag">${escapeHtml(card.version, '')}</span>` : ''}
                                <span class="badge-container">${badgeHtml}</span>
                            </div>
                            <span class="card-desc">${escapeHtml(card.description, '')}</span>
                        </div>
                    </div>

                    <div class="global-stats" data-id="${card.id}" style="position: absolute; bottom: 6px; left: 12px; z-index: 3; display: flex; align-items: center; gap: 4px; opacity: ${opacityStyle}; transition: opacity 0.5s ease;">
                        ${globalCreationsIconSvg}
                        <span class="stats-count" style="font-size: 10px; font-weight: 700; color: #1ed760; letter-spacing: 0.5px; font-variant-numeric: tabular-nums;">${countText}</span>
                        <span style="font-size: 10px; color: #888;">global creations</span>
                    </div>

                    ${
											allowSettings
												? `
                    <div class="card-action-triggers">
                        <button class="settings-trigger" title="Configure Behavior">
                            ${settingsSvg.replace('<svg', '<svg fill="#fff" width="14" height="14"')}
                        </button>
                        <button class="appearance-trigger" title="Edit Appearance">
                            ${penIconSvg.replace('<svg', '<svg width="14" height="14" fill="#fff"')}
                        </button>
                    </div>
                    <div class="settings-overlay-panel">
                        <div class="settings-options">
                            <button class="mode-btn ${behavior === 'createOnce' ? 'active' : ''}" data-val="createOnce">Once</button>
                            <button class="mode-btn ${behavior === 'replace' ? 'active' : ''}" data-val="replace">Replace</button>
                            <button class="mode-btn ${behavior === 'autoUpdate' ? 'active' : ''}" data-val="autoUpdate">${autoBtnContent}</button>
                        </div>
                        <button class="close-settings">×</button>
                    </div>
                    `
												: ''
										}
                </div>
            `
			})
			.join('')
	}

	const newReleasesData = playlistCardsData.find(
		(s) => s.title === 'New Releases'
	)
	const discoveryData = playlistCardsData.find((s) => s.title === 'Discovery')
	const topTracksData = playlistCardsData.find(
		(s) => s.title === 'My Top Tracks'
	)

	let contentHtml = `<div class="columns-container">`

	contentHtml += `<div class="category-column">`

	if (newReleasesData) {
		contentHtml += `
            <div class="category-section">
                <div class="category-header">${newReleasesData.title}</div>
                <div class="cards-stack">
                    ${generateCardsHtml(newReleasesData.cards, 'newReleases')}
                </div>
            </div>
        `
	}

	if (topTracksData) {
		contentHtml += `
            <div class="category-section">
                <div class="category-header">${topTracksData.title}</div>
                <div class="cards-stack">
                    ${generateCardsHtml(topTracksData.cards, 'topTracks')}
                </div>
            </div>
        `
	}

	contentHtml += `</div>`

	contentHtml += `<div class="category-column">`

	if (discoveryData) {
		contentHtml += `
            <div class="category-section">
                <div class="category-header">${discoveryData.title}</div>
                <div class="cards-stack">
                    ${generateCardsHtml(discoveryData.cards, 'discovery')}
                </div>
            </div>
        `
	}

	contentHtml += `</div>`

	contentHtml += `<div class="category-column">`

	contentHtml += `</div>`

	contentHtml += `</div>`

	shadowRoot.innerHTML = `
      <style>
        :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; }
        *, button, input, select, textarea { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
        h1 { margin: 0; line-height: normal; }
        .theater-wrapper { position: relative; width: 100%; height: 100%; display: flex; flex-direction: column; overflow: hidden; background-color: #121212; border-radius: 30px; }
        .dynamic-bg-group { position: absolute; top: 0; left: 0; right: 0; bottom: 0; pointer-events: none; opacity: 0; transition: opacity 0.8s cubic-bezier(0.25, 0.46, 0.45, 0.94); background-color: #121212; }
        .dynamic-bg-group.active { opacity: 1; }
        .bg-layer { position: absolute; top: -11%; left: -5%; right: -5%; bottom: -10%; background-size: 110% auto; background-position: center top; background-repeat: no-repeat; opacity: 1; filter: brightness(0.7); }
        .bg-overlay { position: absolute; top: 0; left: 0; right: 0; bottom: 0; z-index: 1; }
        .modal-content-container { position: relative; z-index: 2; display: flex; flex-direction: column; height: 100%; flex-grow: 1; min-height: 0; }
        .create-playlist-modal-body { flex-grow: 1; min-height: 0; overflow-y: auto; padding: 30px 30px; display: flex; flex-direction: column; scrollbar-width: thin; scrollbar-color: #555 transparent; }
        .create-playlist-modal-body::-webkit-scrollbar { width: 8px; }
        .create-playlist-modal-body::-webkit-scrollbar-thumb { background-color: #555; border-radius: 4px; border: 2px solid #181818; }
        .columns-container { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 25px; height: 100%; }
        .category-column { display: flex; flex-direction: column; gap: 66px; min-width: 0; overflow-y: auto; scrollbar-width: none; padding: 10px; margin: -10px; }
        @media (max-width: 900px) { .columns-container { grid-template-columns: 1fr; gap: 24px; height: auto; } .category-column { gap: 24px; overflow-y: visible; } }
        @media (max-width: 768px) { .create-playlist-modal-body { padding: 20px 16px; } }
        .category-section { display: flex; flex-direction: column; gap: 12px; }
        .category-header { font-size: 13px; font-weight: 700; color: rgb(255 255 255 / 50%); text-transform: uppercase; letter-spacing: 1px; padding-bottom: 8px; border-bottom: 1px solid rgb(255 255 255 / 8%); }
        .cards-stack { display: flex; flex-direction: column; gap: 10px; padding: 8px; margin: -8px; }
        .slim-card { position: relative; height: 85px; background-color: #252525; border-radius: 12px; overflow: hidden; cursor: pointer; border: 1px solid rgba(var(--overlay-color), 0.15); user-select: none; -webkit-backface-visibility: hidden; backface-visibility: hidden; transform: translateZ(0); transition: border-color 0.2s ease, box-shadow 0.2s ease; }
        .slim-card:hover, .slim-card:has(.settings-overlay-panel.active) { z-index: 2; border-color: rgba(var(--overlay-color), 0.5); box-shadow: 0 0 14px rgba(var(--overlay-color), 0.35); }
        .card-bg { position: absolute; top: 0; left: -4px; width: 102%; height: 102%; background-size: 100% auto; background-position: top center; filter: grayscale(0.2) brightness(0.7); transition: transform 0.25s cubic-bezier(0.25, 0.46, 0.45, 0.94); will-change: transform; transform-origin: center center; }
        .slim-card:hover .card-bg, .slim-card:has(.settings-overlay-panel.active) .card-bg { transform: scale(1.03); }
        .card-overlay { position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 1; pointer-events: none; }
        .card-overlay::before, .card-overlay::after { content: ""; position: absolute; top: 0; left: 0; width: 100%; height: 100%; transition: opacity 0.25s ease; }
        .card-overlay::before { background: linear-gradient(90deg, rgba(var(--overlay-color), 0.07) 0%, rgba(0,0,0,0.2) 100%); opacity: 1; }
        .card-overlay::after { background: linear-gradient(90deg, rgba(var(--overlay-color), 0.18) 0%, rgba(var(--overlay-color), 0.03) 100%); opacity: 0; }
        .slim-card:hover .card-overlay::before, .slim-card:has(.settings-overlay-panel.active) .card-overlay::before { opacity: 0; }
        .slim-card:hover .card-overlay::after, .slim-card:has(.settings-overlay-panel.active) .card-overlay::after { opacity: 1; }
        .card-content-wrapper { position: relative; z-index: 2; height: 100%; display: flex; align-items: center; padding: 0 40px 0 12px; }
        .card-text { display: flex; flex-direction: column; justify-content: center; width: 100%; }
        .card-title-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
        .card-title { color: #fff; font-weight: 700; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 3px rgba(0,0,0,0.8); min-width: 0; flex-shrink: 1; }
        .card-version-tag { font-size: 9px; font-weight: 600; color: rgba(255, 255, 255, 0.45); background-color: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.08); padding: 0 4px; height: 15px; border-radius: 3px; text-transform: uppercase; letter-spacing: 0.3px; display: inline-flex; align-items: center; justify-content: center; line-height: 1; flex-shrink: 0; box-sizing: border-box; margin-top: 2px; }
        .badge-container { display: inline-flex; align-items: center; flex-shrink: 0; transition: opacity 0.2s ease; }
        .badge-container:empty { display: none; }
        .card-version-tag ~ .badge-container { margin-top: 2px; }
        .mode-badge { font-size: 9px; font-weight: 800; padding: 0 5px; height: 16px; border-radius: 3px; letter-spacing: 0.3px; text-transform: uppercase; display: inline-flex; align-items: center; justify-content: center; line-height: 1; box-sizing: border-box; box-shadow: 0 2px 4px rgba(0,0,0,0.3); flex-shrink: 0; }
        .mode-badge.replace { background-color: #3e2a0f; color: #ffaa00; border: 1px solid #6b4d1e; }
        .mode-badge.auto { background-color: #0f3318; color: #1ed760; border: 1px solid #1a5e2c; }
        .card-desc { color: #ddd; font-size: 12px; opacity: 0.8; margin-top: 3px; text-shadow: 0 1px 2px rgba(0,0,0,0.8); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; line-height: 1.2; }
        .card-action-triggers { position: absolute; top: 0; right: 0; height: 100%; width: 34px; display: flex; flex-direction: column; z-index: 10; opacity: 0; transition: opacity 0.2s; border-left: 1px solid rgba(255,255,255,0.1); box-sizing: border-box; }
        .slim-card:hover .card-action-triggers, .slim-card:has(.settings-overlay-panel.active) .card-action-triggers { opacity: 1; }
        .appearance-trigger, .settings-trigger { background: transparent; border: none; width: 100%; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: background-color 0.2s; padding: 0; margin: 0; box-sizing: border-box; }
        .appearance-trigger:hover, .settings-trigger:hover { background-color: rgba(255,255,255,0.1); }
        .appearance-trigger svg, .settings-trigger svg { filter: drop-shadow(0 1px 2px rgba(0,0,0,0.6)); }
        .settings-trigger { height: 50%; border-bottom: 1px solid rgba(255,255,255,0.1); }
        .appearance-trigger { height: 50%; }
        .settings-overlay-panel { position: absolute; top: 0; left: 0; width: 100%; height: 100%; border-radius: 12px; background: rgb(255 255 255 / 10%); backdrop-filter: blur(25px); -webkit-backdrop-filter: blur(25px); z-index: 20; display: flex; align-items: center; justify-content: center; padding: 0 30px 0 10px; opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 0.2s ease, visibility 0.2s ease; }
        .settings-overlay-panel.active { opacity: 1; visibility: visible; pointer-events: auto; }
        .settings-options { display: flex; gap: 4px; background: #181818; padding: 3px; border-radius: 4px; }
        .mode-btn { background: transparent; border: none; color: #888; font-size: 11px; font-weight: 600; padding: 6px 12px; border-radius: 3px; cursor: pointer; transition: all 0.2s; display: flex; align-items: center; justify-content: center; }
        .mode-btn:hover { color: #fff; background: #333; }
        .mode-btn.active { background: #1ED760; color: #000; }
        .mode-btn.active[data-val="autoUpdate"]:hover { background-color: #3BE377; }
        .close-settings { position: absolute; right: 0; top: 0; height: 100%; width: 30px; border-top-right-radius: 12px; border-bottom-right-radius: 12px; background: transparent; border: none; color: #888; font-size: 18px; cursor: pointer; }
        .close-settings:hover, .close-settings.hover { color: #fff; background: rgba(255,255,255,0.1); }
        .broken-overlay { position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: rgba(12, 12, 12, 0.85); z-index: 15; display: flex; align-items: center; justify-content: center; pointer-events: none; backdrop-filter: blur(0.8px); opacity: 1; }
        .broken-overlay span { color: #ff5c5c; font-weight: 800; font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; padding: 6px 14px; border-radius: 5px; background: rgba(255, 92, 92, 0.1); border: 1px solid rgba(255, 92, 92, 0.25); box-shadow: 0 0 15px rgba(255, 92, 92, 0.1); transition: all 0.2s ease; }
        .slim-card.broken-card { cursor: not-allowed; border-color: transparent !important; box-shadow: none !important; opacity: 0.7; transition: opacity 0.3s ease; }
        .slim-card.broken-card:hover { transform: none !important; opacity: 1; z-index: 1 !important; }
        .slim-card.broken-card .card-bg { filter: grayscale(100%) contrast(120%) brightness(40%) !important; transform: none !important; }
        .slim-card.broken-card .card-overlay::before, .slim-card.broken-card .card-overlay::after { display: none !important; }
        .top-right-controls { position: absolute; top: 20px; right: 20px; display: flex; gap: 8px; z-index: 10; }
        .top-icon-btn { background: rgba(0,0,0,0.3) !important; border: 1px solid rgba(255,255,255,0.1) !important; border-radius: 50% !important; width: 32px !important; height: 32px !important; color: white !important; cursor: pointer !important; display: flex !important; align-items: center !important; justify-content: center !important; transition: background 0.2s, border-color 0.2s; backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); padding: 0 !important; margin: 0 !important; line-height: 0 !important; font-size: 0 !important; box-sizing: border-box !important; }
        .top-icon-btn:hover { background: rgba(255,255,255,0.15) !important; border-color: rgba(255,255,255,0.3) !important; }
        .top-icon-btn svg { display: block !important; margin: 0 !important; padding: 0 !important; transform: none !important; }
        #closeCreatePlaylistModal svg { width: 17px !important; height: 17px !important; }
        #dedicatedSettingsBtn svg { width: 19px !important; height: 19px !important; }
        .slim-card.has-custom-cover .card-bg { filter: grayscale(0.1) brightness(0.5) contrast(1.05); background-position: center center !important; background-size: cover !important; }
        .slim-card.has-custom-cover .card-overlay::before { background: linear-gradient(90deg, rgba(var(--overlay-color), 0.15) 0%, rgba(0,0,0,0.45) 100%); opacity: 1; }
        .slim-card.has-custom-cover .card-title { text-shadow: 0 2px 4px rgba(0,0,0,0.9), 0 0 10px rgba(0,0,0,0.8); padding: 6px 4px; margin: -6px -4px; }
        .slim-card.has-custom-cover .card-desc { text-shadow: 0 1px 3px rgba(0,0,0,0.9), 0 0 8px rgba(0,0,0,0.8); color: #fff; opacity: 0.95; padding: 4px; margin: -4px; }
        .slim-card.has-custom-cover .global-stats { filter: drop-shadow(0 1px 2px rgba(0,0,0,0.9)) drop-shadow(0 0 6px rgba(0,0,0,0.8)); }
        .dedicated-title-link { display: inline-flex; align-items: center; gap: 6px; text-decoration: none !important; cursor: pointer; outline: none; user-select: none; }
        .dedicated-title-link:focus, .dedicated-title-link:active { outline: none; }
        .dedicated-title-link:hover .dedicated-title-text { text-decoration: underline !important; }
        .dedicated-title-link:hover .dedicated-ext-icon { display: flex; color: #fff; }
        .dedicated-title-text { font-size: 26px; font-weight: 700; color: white; text-decoration: none !important; line-height: normal; }
        .dedicated-ext-icon { display: none; align-items: center; width: 15px; height: 15px;  margin-top: 4px; }
        .dedicated-ext-icon svg { width: 100%; height: 100%; fill: currentColor; }
      </style>

      <div class="theater-wrapper">
          <div id="dynamic-bg-container" style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; z-index: 0; pointer-events: none; overflow: hidden; border-radius: 30px; background-color: #121212;">
              <div class="dynamic-bg-group active" style="z-index: 1;">
                  <div class="bg-layer" style="background-image: url('${defaultBgImgUrl}');"></div>
                  <div class="bg-overlay" style="background: linear-gradient(to bottom, rgba(${defaultColor}, 0.4) -20%, color-mix(in srgb, rgba(18, 18, 18, 0.75) 85%, rgba(${defaultColor}, 0.75) 15%) 50%, rgba(${defaultColor}, 0.04) 100%);"></div>
              </div>
          </div>
\x20\x20\x20\x20\x20\x20\x20\x20\x20\x20
          <div class="modal-content-container">
              <div class="top-right-controls">
                  <button id="dedicatedSettingsBtn" class="top-icon-btn" title="Settings & Configuration">${settingsIconSvg}</button>
                  <button id="closeCreatePlaylistModal" class="top-icon-btn" title="Close">${closeIconSmall2Svg}</button>
              </div>
              <div class="sp-dedicated-header" style="display: flex; justify-content: space-between; align-items: center; padding: 29px 32px 19px 32px; flex-shrink: 0; border: none;">
                  <h1 class="sp-dedicated-title" style="margin: 0;"><span style='font-size: 26px; font-weight: 700; color: white;'>Dedicated Playlist Creation</span></h1>
              </div>
              <div class="create-playlist-modal-body" style="padding-bottom: 30px;">
                  ${contentHtml}
              </div>
          </div>
      </div>
    `

	document.body.appendChild(overlay)
	overlay.appendChild(modalContainer)

	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			overlay.style.opacity = '1'
		})
	})

	const bgContainer = requiredElement(shadowRoot, '#dynamic-bg-container')
	let currentImgUrl = defaultBgImgUrl
	let globalZIndex = 1

	const setBackground = (imgUrl: string, color: string) => {
		if (currentImgUrl === imgUrl) return
		currentImgUrl = imgUrl

		const newGroup = document.createElement('div')
		newGroup.className = 'dynamic-bg-group'
		newGroup.style.zIndex = String(++globalZIndex)

		const newLayer = document.createElement('div')
		newLayer.className = 'bg-layer'
		newLayer.style.backgroundImage = `url('${imgUrl}')`

		const newOverlay = document.createElement('div')
		newOverlay.className = 'bg-overlay'
		newOverlay.style.background = `linear-gradient(to bottom, rgba(${color}, 0.4) -20%, color-mix(in srgb, rgba(18, 18, 18, 0.75) 85%, rgba(${color}, 0.75) 15%) 50%, rgba(${color}, 0.04) 100%)`

		newGroup.appendChild(newLayer)
		newGroup.appendChild(newOverlay)

		const applyLayer = () => {
			if (currentImgUrl !== imgUrl) return

			bgContainer.appendChild(newGroup)

			void newGroup.offsetWidth
			newGroup.classList.add('active')

			const cleanup = (e?: TransitionEvent) => {
				if (e && e.propertyName !== 'opacity') return
				newGroup.removeEventListener('transitionend', cleanup)

				setTimeout(() => {
					const currentZ = parseInt(newGroup.style.zIndex, 10)
					for (const child of Array.from(bgContainer.children)) {
						if (
							child !== newGroup &&
							child instanceof HTMLElement &&
							(parseInt(child.style.zIndex, 10) || 0) < currentZ
						) {
							child.remove()
						}
					}
				}, 50)
			}

			newGroup.addEventListener('transitionend', cleanup)
			setTimeout(cleanup, 1000)
		}

		const img = new Image()
		img.onload = applyLayer
		img.onerror = applyLayer
		img.src = imgUrl
	}

	void (async () => {
		const cardsNeedingCover = Array.from(
			shadowRoot.querySelectorAll<HTMLElement>(
				'.slim-card[data-needs-idb-cover="true"]'
			)
		)
		await Promise.all(
			cardsNeedingCover.map(async (cardEl) => {
				const cardId = cardEl.dataset.id
				if (!cardId) return
				const b64 = await cache.getCover(cardId)
				if (isClosing || !overlay.isConnected) return
				if (b64) {
					const bgEl = cardEl.querySelector<HTMLElement>('.card-bg')
					if (bgEl) {
						bgEl.style.backgroundImage = `url('${b64}')`
					}
					if (cardId === lastActiveId) {
						setBackground(b64, defaultColor)
					}
				}
			})
		)
	})().catch((error) =>
		console.warn('BoxsMix: Could not load dedicated covers:', error)
	)

	const cards = shadowRoot.querySelectorAll<HTMLElement>('.slim-card')
	let hoverIntentTimeout: ReturnType<typeof setTimeout> | undefined

	cards.forEach((card) => {
		card.addEventListener('mouseenter', () => {
			if (card.classList.contains('broken-card')) return

			clearTimeout(hoverIntentTimeout)
			hoverIntentTimeout = setTimeout(() => {
				const bgDiv = card.querySelector<HTMLElement>('.card-bg')
				if (!bgDiv) return

				const rawBg = bgDiv.style.backgroundImage
				const imgUrl = rawBg.replace(/^url\(["']?/, '').replace(/["']?\)$/, '')
				const overlayColor =
					card.style.getPropertyValue('--overlay-color') || '0,0,0'

				setBackground(imgUrl, overlayColor)
			}, 180)
		})

		card.addEventListener('mouseleave', () => {
			clearTimeout(hoverIntentTimeout)
		})
	})

	const updateCardTitle = (type: DedicatedType, name: string) => {
		const card = shadowRoot.querySelector<HTMLElement>(
			`.slim-card[data-id="${type}"]`
		)
		const title = card?.querySelector<HTMLElement>('.card-title')
		if (card && title) {
			title.innerText = name
			title.title = name
			card.dataset.name = name
		}
	}

	async function refreshLinkedCards() {
		const links = readLinks(storage)
		const active = await targets.getActiveUserPlaylistUris()
		if (isClosing || !overlay.isConnected) return
		for (const [type, uri] of Object.entries(links)) {
			if (!uri || !isDedicatedType(type) || readLinks(storage)[type] !== uri) {
				continue
			}
			const behavior = dedicatedPlaylistBehavior[type]
			if (behavior !== 'replace' && behavior !== 'autoUpdate') continue
			const defaults = DEDICATED_PLAYLIST_DEFAULTS[type]
			const cachedName = dedicatedPlaylistMeta[type]?.name
			const overrideName = overrides[type]?.name
			const customName =
				overrideName !== defaults.name && overrideName !== defaults.uiName
					? overrideName
					: undefined
			if (!active.has(uri)) {
				const currentLinks = readLinks(storage)
				delete currentLinks[type]
				storage.setItem(DEDICATED_KEYS.links, JSON.stringify(currentLinks))
				if (cachedName) {
					saveCardName(storage, type)
					updateCardTitle(type, firstNonempty(customName) ?? defaults.uiName)
				}
				continue
			}
			void playlists
				.getMetadata(uri)
				.then((meta) => {
					if (
						!meta ||
						isClosing ||
						!overlay.isConnected ||
						readLinks(storage)[type] !== uri
					) {
						return
					}
					if (readOverrides(storage)[type]?.name !== overrideName) return
					const name = meta.name?.trim()
					if (!name || name === defaults.name || name === defaults.uiName) {
						if (cachedName) saveCardName(storage, type)
						if (!customName) updateCardTitle(type, defaults.uiName)
					} else if (!customName && cachedName !== name) {
						saveCardName(storage, type, name)
						updateCardTitle(type, name)
					}
				})
				.catch((error) =>
					console.warn(
						`BoxsMix: Could not fetch custom linked playlist info for ${type}`,
						error
					)
				)
		}
	}
	void refreshLinkedCards().catch((error) =>
		console.warn('BoxsMix: Could not fetch linked playlists:', error)
	)

	const animateValue = (
		obj: HTMLElement,
		start: number,
		end: number,
		duration: number
	) => {
		if (start === end) return
		let startTimestamp: number | undefined
		const step = (timestamp: number) => {
			if (isClosing || !overlay.isConnected) return
			startTimestamp ??= timestamp
			const progress = Math.min((timestamp - startTimestamp) / duration, 1)

			const current = Math.floor(progress * (end - start) + start)
			obj.textContent = current.toLocaleString()

			if (progress < 1) {
				window.requestAnimationFrame(step)
			} else {
				obj.textContent = end.toLocaleString()
			}
		}
		window.requestAnimationFrame(step)
	}

	void stats
		.getCounts()
		.then((data) => {
			storage.setItem(DEDICATED_KEYS.counts, JSON.stringify(data))
			if (isClosing || !overlay.isConnected) return
			const statElements =
				shadowRoot.querySelectorAll<HTMLElement>('.global-stats')
			statElements.forEach((statEl) => {
				const key = statEl.dataset.id
				if (!key) return
				const count = data[key] || 0

				const countEl = requiredElement(statEl, '.stats-count')
				const currentValStr = countEl.textContent.replace(/,/g, '')
				const currentVal = currentValStr ? parseInt(currentValStr, 10) : 0

				if (statEl.style.opacity === '0' || statEl.style.opacity === '') {
					countEl.textContent = count.toLocaleString()
					statEl.style.opacity = '1'
				} else if (currentVal !== count) {
					animateValue(countEl, currentVal, count, 1250)
				}
			})
		})
		.catch(() => undefined)

	const onCreatePlKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			if (
				document.getElementById('boxsmix-dedicated-settings-overlay') ||
				document.getElementById('boxsmix-appearance-overlay') ||
				document.getElementById('boxsmix-dedicated-schedule-overlay') ||
				document.getElementById('boxsmix-confirmation-overlay') ||
				document.getElementById('boxsmix-simple-input-overlay') ||
				document.getElementById('followed-releases-filter-overlay') ||
				document.getElementById('artist-filter-overlay')
			) {
				return
			}
			const openPanels = shadowRoot.querySelectorAll<HTMLElement>(
				'.settings-overlay-panel.active'
			)
			if (openPanels.length > 0) {
				e.preventDefault()
				e.stopPropagation()
				openPanels.forEach((p) => p.classList.remove('active'))
				return
			}
			e.preventDefault()
			e.stopPropagation()
			closeModal()
		}
	}
	document.addEventListener('keydown', onCreatePlKeyDown, true)
	overlay._cleanup = () => {
		clearTimeout(hoverIntentTimeout)
		document.removeEventListener('keydown', onCreatePlKeyDown, true)
	}

	const closeModal = () => {
		if (isClosing) return
		isClosing = true
		overlay._cleanup?.()
		overlay.style.pointerEvents = 'none'
		overlay.style.opacity = '0'
		setTimeout(() => overlay.remove(), 200)
	}

	shadowRoot.querySelectorAll<HTMLElement>('.slim-card').forEach((card) => {
		card.addEventListener('click', (e) => {
			if (card.classList.contains('broken-card')) {
				e.stopPropagation()
				return
			}
			const clicked = e.target
			if (
				!(clicked instanceof Element) ||
				clicked === card ||
				clicked.closest(
					'.settings-trigger, .appearance-trigger, .settings-overlay-panel'
				)
			) {
				return
			}
			const cardId = card.dataset.id
			if (!cardId || !isDedicatedType(cardId)) return
			storage.setItem(DEDICATED_KEYS.lastActive, cardId)
			closeModal()
			void runCard(cardId)
		})
	})

	shadowRoot
		.querySelectorAll<HTMLElement>('.appearance-trigger')
		.forEach((btn) => {
			btn.addEventListener('click', (e) => {
				e.stopPropagation()
				const card = btn.closest<HTMLElement>('.slim-card')
				const cardId = card?.dataset.id
				if (!card || !cardId) return
				const defaultCardData = playlistCardsData
					.flatMap((s) => s.cards)
					.find((c) => c.id === cardId)
				if (!defaultCardData) return

				const bgDiv = card.querySelector<HTMLElement>('.card-bg')
				let currentCoverUrl = defaultCardData.thumbnailUrl
				if (bgDiv?.style.backgroundImage) {
					const match = /url\(['"]?(.*?)['"]?\)/.exec(
						bgDiv.style.backgroundImage
					)
					if (match?.[1]) currentCoverUrl = match[1]
				}

				showAppearanceModal(
					defaultCardData,
					overlay,
					currentCoverUrl,
					deps,
					targets,
					reopen
				)
			})
		})

	shadowRoot
		.querySelectorAll<HTMLElement>('.settings-trigger')
		.forEach((btn) => {
			btn.addEventListener('click', (e) => {
				e.stopPropagation()
				const card = btn.closest<HTMLElement>('.slim-card')
				const panel = card?.querySelector<HTMLElement>(
					'.settings-overlay-panel'
				)
				if (!panel) return
				const closeBtn = requiredElement(panel, '.close-settings')

				shadowRoot
					.querySelectorAll<HTMLElement>('.settings-overlay-panel.active')
					.forEach((p) => p.classList.remove('active'))
				panel.classList.add('active')

				closeBtn.classList.add('hover')
				closeBtn.addEventListener(
					'mouseleave',
					() => {
						closeBtn.classList.remove('hover')
					},
					{ once: true }
				)
			})
		})

	shadowRoot.querySelectorAll<HTMLElement>('.mode-btn').forEach((btn) => {
		listenAsync(btn, 'click', async (e) => {
			e.stopPropagation()
			const newVal = btn.dataset.val
			const card = btn.closest<HTMLElement>('.slim-card')
			const cardId = card?.dataset.id
			const cardName = card?.dataset.name
			if (!card || !cardId || !isDedicatedType(cardId) || !cardName) return
			if (
				newVal !== 'createOnce' &&
				newVal !== 'replace' &&
				newVal !== 'autoUpdate'
			) {
				return
			}
			const oldBehavior = dedicatedPlaylistBehavior[cardId] ?? 'createOnce'
			const badgeContainer = requiredElement(card, '.badge-container')

			const updateUI = (val: DedicatedBehavior) => {
				card
					.querySelectorAll<HTMLElement>('.mode-btn')
					.forEach((b) => b.classList.toggle('active', b.dataset.val === val))

				dedicatedPlaylistBehavior[cardId] = val
				storage.setItem(
					DEDICATED_KEYS.behavior,
					JSON.stringify({ ...readBehaviors(storage), [cardId]: val })
				)

				const autoBtn = card.querySelector<HTMLElement>(
					'.mode-btn[data-val="autoUpdate"]'
				)
				if (autoBtn) {
					if (val === 'autoUpdate') {
						autoBtn.innerHTML = `Auto ${settingsSvg.replace('<svg', '<svg width="12" height="12" fill="currentColor" style="margin-left: 4px; opacity: 0.8;"')}`
					} else {
						setTimeout(() => {
							if (dedicatedPlaylistBehavior[cardId] !== 'autoUpdate') {
								autoBtn.innerHTML = `Auto`
							}
						}, 550)
					}
				}

				setTimeout(() => {
					badgeContainer.style.opacity = '0'
					setTimeout(() => {
						badgeContainer.innerHTML = getBadgeHtml(val, cardId)
						badgeContainer.style.opacity = '1'
					}, 200)
				}, 550)

				setTimeout(() => {
					const panel = card.querySelector<HTMLElement>(
						'.settings-overlay-panel'
					)
					if (panel) panel.classList.remove('active')
				}, 300)
			}

			if (newVal === 'autoUpdate') {
				if (oldBehavior === 'autoUpdate') {
					const newScheduleText = await showDedicatedScheduleModal(
						cardId,
						cardName,
						deps,
						store
					)
					if (newScheduleText) {
						badgeContainer.style.opacity = '0'
						setTimeout(() => {
							badgeContainer.innerHTML = getBadgeHtml('autoUpdate', cardId)
							badgeContainer.style.opacity = '1'
						}, 200)
						updateUI('autoUpdate')
					}
				} else {
					const newScheduleText = await showDedicatedScheduleModal(
						cardId,
						cardName,
						deps,
						store
					)
					if (newScheduleText) {
						updateUI('autoUpdate')
					}
				}
			} else {
				if (oldBehavior === 'autoUpdate') {
					const jobs = store.getJobs()
					const job = jobs.find((j) => j.dedicatedType === cardId)
					if (job) store.deleteJob(job.id)
				}
				updateUI(newVal)
			}
		})
	})

	shadowRoot.querySelectorAll<HTMLElement>('.close-settings').forEach((btn) => {
		btn.addEventListener('click', (e) => {
			e.stopPropagation()
			btn
				.closest<HTMLElement>('.settings-overlay-panel')
				?.classList.remove('active')
		})
	})

	requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#closeCreatePlaylistModal'
	).addEventListener('click', closeModal)
	requiredElement<HTMLButtonElement>(
		shadowRoot,
		'#dedicatedSettingsBtn'
	).addEventListener('click', () => {
		showDedicatedSettingsModal(settings, deps)
	})
	overlay.addEventListener('click', (e) => {
		if (e.target === overlay) closeModal()
	})
}
