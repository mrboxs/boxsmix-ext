import type { BoxsmixHost } from '../../spotify/host.ts'
import { copyIconSVG, pauseIconSvg, playIconSvg } from '../icons.ts'
import type { SortTrack } from '../models.ts'

const linkIconSVG = `<svg width="14px" height="14px" viewBox="0 0 24 24" fill="none"><path d="M14 7H16C18.7614 7 21 9.23858 21 12C21 14.7614 18.7614 17 16 17H14M10 7H8C5.23858 7 3 9.23858 3 12C3 14.7614 5.23858 17 8 17H10M8 12H16" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

type ImageCacheEntry = { ts: number; data: string; width?: number }

export function createTrackPreview(
  Spicetify: BoxsmixHost,
  FALLBACK_COVER_URI: string,
  spotifyImageCache: Map<string, ImageCacheEntry>,
) {
  function createTrackRowMenu(shadowRoot, modalContainer, getBottomOffset: number | (() => number) = 0) {
    let activeMenu = null;
    const close = () => {
      if (activeMenu) {
        activeMenu._triggerBtn?.classList.remove("is-active");
        activeMenu.remove();
        activeMenu = null;
      }
    };
    const open = (btn) => {
      if (!btn) return;
      if (activeMenu && activeMenu._triggerBtn === btn) {
        close();
        return;
      }
      close();

      const title = btn.dataset.title || "";
      const artist = btn.dataset.artist || "";
      const trackLink = btn.dataset.trackLink || "";
      const albumLink = btn.dataset.albumLink || "";

      const menuEl = document.createElement("div");
      menuEl.className = "sp-row-menu";
      menuEl._triggerBtn = btn;
      btn.classList.add("is-active");

      let itemsHtml = `<button class="sp-row-menu-item" data-action="copy-info">${copyIconSVG}<span>Copy Track Info</span></button>`;
      if (trackLink) itemsHtml += `<button class="sp-row-menu-item" data-action="copy-track-link">${linkIconSVG}<span>Copy Song Link</span></button>`;
      if (albumLink) itemsHtml += `<button class="sp-row-menu-item" data-action="copy-album-link">${linkIconSVG}<span>Copy Album Link</span></button>`;
      menuEl.innerHTML = itemsHtml;

      menuEl.addEventListener("click", (evt) => {
        evt.stopPropagation();
        const item = (evt.target as HTMLElement).closest<HTMLElement>(".sp-row-menu-item");
        if (!item) return;
        const action = item.dataset.action;
        let textToCopy = "";
        if (action === "copy-info") textToCopy = `${title} - ${artist}`;
        else if (action === "copy-track-link") textToCopy = trackLink;
        else if (action === "copy-album-link") textToCopy = albumLink;
        if (textToCopy) navigator.clipboard.writeText(textToCopy);
        close();
      });

      shadowRoot.appendChild(menuEl);
      activeMenu = menuEl;

      const btnRect = btn.getBoundingClientRect();
      const modalRect = modalContainer.getBoundingClientRect();
      const menuHeight = menuEl.offsetHeight || 110;
      const extraOffset = typeof getBottomOffset === 'function' ? getBottomOffset() : (getBottomOffset || 0);
      const availableBelow = modalRect.bottom - extraOffset - btnRect.bottom;

      menuEl.style.top = availableBelow < menuHeight + 10
        ? `${btnRect.top - modalRect.top - menuHeight - 4}px`
        : `${btnRect.bottom - modalRect.top + 4}px`;
      menuEl.style.right = `${modalRect.right - btnRect.right}px`;
    };
    return {
      close,
      open,
      isOpen: () => !!activeMenu
    };
  }

  function getCachedSpotifyImage(key, minSize = 0) {
      if (!key || !spotifyImageCache.has(key)) return null;
      const entry = spotifyImageCache.get(key);
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object' && entry.data) {
          if (minSize > 0 && entry.width && entry.width < minSize) return null;
          return entry.data;
      }
      return null;
  }

  const inFlightCoverRequests = new Map();

  async function fetchTrackCoverUrl(uri, minSize = 32) {
      if (!uri || !uri.startsWith("spotify:track:")) return FALLBACK_COVER_URI;
      const cached = getCachedSpotifyImage(uri, minSize);
      if (cached && cached !== FALLBACK_COVER_URI) return cached;

      if (inFlightCoverRequests.has(uri)) {
          return inFlightCoverRequests.get(uri);
      }

      const requestPromise = (async () => {
          try {
              const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.decorateContextTracks, { uris: [uri] });
              const sources = res?.data?.tracks?.[0]?.albumOfTrack?.coverArt?.sources;
              if (sources?.length > 0) {
                  const valid = sources.filter(s => s && (s.width || 0) >= minSize && (s.height || 0) >= minSize);
                  const best = valid.length > 0
                      ? valid.reduce((acc, s) => s.width < acc.width ? s : acc, valid[0])
                      : sources.reduce((acc, s) => (s?.width || 0) > (acc?.width || 0) ? s : acc, sources[0]);
                  const url = best?.url;
                  if (url) {
                      spotifyImageCache.set(uri, { ts: Date.now(), data: url, width: best.width });
                      return url;
                  }
              }
          } catch (e) {} finally {
              inFlightCoverRequests.delete(uri);
          }
          return FALLBACK_COVER_URI;
      })();

      inFlightCoverRequests.set(uri, requestPromise);
      return requestPromise;
  }

  function createTrackImageObserver(rootElement, minSize = 32, rootMargin = "1000px") {
      return new IntersectionObserver((entries, obs) => {
          entries.forEach(entry => {
              if (!entry.isIntersecting) return;
              const img = (entry.target as HTMLImageElement);
              obs.unobserve(img);
              if (img.style.opacity === "1") return;

              const uri = img.dataset.trackUri;
              if (!uri || !uri.startsWith("spotify:track:")) {
                  img.style.opacity = "1";
                  return;
              }

              const cached = getCachedSpotifyImage(uri);
              if (cached) {
                  img.src = cached;
                  img.style.opacity = "1";
                  return;
              }

              fetchTrackCoverUrl(uri, minSize).then(url => {
                  img.src = url;
                  img.style.opacity = "1";
              });
          });
      }, { root: rootElement, rootMargin });
  }

  function createMiniPlayerController(options: { root?: HTMLElement | ShadowRoot; rightSlotContent?: HTMLElement; onTrackChange?: (uri: string, track: SortTrack) => void; signal?: AbortSignal } = {}) {
    const { root = document.body, rightSlotContent = null, onTrackChange = null, signal = null } = options;
    const styleId = "sp-mini-player-style";
    const targetRoot = (root as HTMLElement).shadowRoot || root;

    if (!targetRoot.querySelector(`#${styleId}`)) {
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = `
        .sp-mini-player { display: flex; flex-direction: row; align-items: center; justify-content: space-between; padding: 12px 24px; flex-shrink: 0; border-top: 1px solid #333; background-color: #1c1c1c; box-sizing: border-box; width: 100%; position: relative; }
        .sp-mini-player-track-info { display: flex; align-items: center; gap: 12px; max-width: 300px; min-width: 200px; overflow: hidden; }
        .sp-mini-player-album-art { width: 40px; height: 40px; border-radius: 4px; background-color: #282828; flex-shrink: 0; object-fit: cover; }
        .sp-mini-player-text { display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
        .sp-mini-player-title { color: #fff; font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sp-mini-player-artist { color: #b3b3b3; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sp-mini-player-progress-container { position: absolute; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; color: #b3b3b3; font-size: 12px; width: min(400px, 35vw); }
        .sp-mini-player-btn { background-color: transparent; border: 0; color: #ffffff; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: color 0.2s ease; padding: 0; }
        .sp-mini-player-btn:hover { color: #1db954; }
        .sp-mini-player-time { min-width: 45px; font-variant-numeric: tabular-nums; }
        .sp-mini-player-time.current { text-align: right; }
        .sp-mini-player-time.duration { text-align: left; }
        .sp-mini-player-progress-bar { flex: 1; height: 4px; background-color: #4d4d4d; border-radius: 2px; cursor: pointer; position: relative; min-width: 0; }
        .sp-mini-player-progress-bar::before { content: ""; position: absolute; top: -8px; bottom: -8px; left: 0; right: 0; cursor: pointer; }
        .sp-mini-player-progress-hover { position: absolute; height: 100%; background-color: rgba(255, 255, 255, 0.4); border-radius: 2px; width: 0%; pointer-events: none; opacity: 0; transition: opacity 0.1s ease; }
        .sp-mini-player-progress-bar:hover .sp-mini-player-progress-hover { opacity: 1; }
        .sp-mini-player-progress-inner { position: absolute; height: 100%; background-color: #ffffff; border-radius: 2px; width: 0%; pointer-events: none; z-index: 1; will-change: width; }
        .sp-mini-player-progress-bar:hover .sp-mini-player-progress-inner { background-color: #1db954; }
        .sp-mini-player-progress-inner::after { content: ""; position: absolute; left: 100%; top: 50%; transform: translate(-50%, -50%); width: 12px; height: 12px; border-radius: 50%; background-color: #ffffff; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.5); opacity: 0; transition: opacity 0.1s ease; pointer-events: none; will-change: transform; }
        .sp-mini-player-progress-bar:hover .sp-mini-player-progress-inner::after, .sp-mini-player-progress-bar.is-dragging .sp-mini-player-progress-inner::after { opacity: 1; }
        .sp-mini-player-progress-tooltip { position: absolute; bottom: 100%; margin-bottom: 8px; transform: translateX(-50%); background-color: #242424; color: #ffffff; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 500; font-variant-numeric: tabular-nums; pointer-events: none; opacity: 0; transition: opacity 0.15s ease; box-shadow: 0 4px 8px rgba(0, 0, 0, 0.5); z-index: 10; white-space: nowrap; left: 0%; }
        .sp-mini-player-progress-bar:hover .sp-mini-player-progress-tooltip, .sp-mini-player-progress-bar.is-dragging .sp-mini-player-progress-tooltip { opacity: 1; }
        .sp-mini-player-right-slot { display: flex; align-items: center; justify-content: flex-end; margin-left: auto; }
      `;
      targetRoot.appendChild(style);
    }

    const element = document.createElement("div");
    element.className = "sp-mini-player";
    element.innerHTML = `
      <div class="sp-mini-player-track-info">
        <img class="sp-mini-player-album-art" src="/api/placeholder/40/40" alt="" />
        <div class="sp-mini-player-text">
          <span class="sp-mini-player-title">Nothing Playing</span>
          <span class="sp-mini-player-artist">Unknown Artist</span>
        </div>
      </div>
      <div class="sp-mini-player-progress-container">
        <button class="sp-mini-player-btn" aria-label="Play/Pause">${playIconSvg}</button>
        <span class="sp-mini-player-time current">0:00</span>
        <div class="sp-mini-player-progress-bar">
          <div class="sp-mini-player-progress-hover"></div>
          <div class="sp-mini-player-progress-inner"></div>
          <div class="sp-mini-player-progress-tooltip">0:00</div>
        </div>
        <span class="sp-mini-player-time duration">0:00</span>
      </div>
      <div class="sp-mini-player-right-slot"></div>
    `;

    const artEl = element.querySelector<HTMLImageElement>(".sp-mini-player-album-art");
    const titleEl = element.querySelector<HTMLElement>(".sp-mini-player-title");
    const artistEl = element.querySelector<HTMLElement>(".sp-mini-player-artist");
    const playBtn = element.querySelector<HTMLElement>(".sp-mini-player-btn");
    const currTimeEl = element.querySelector<HTMLElement>(".sp-mini-player-time.current");
    const durationEl = element.querySelector<HTMLElement>(".sp-mini-player-time.duration");
    const progressBar = element.querySelector<HTMLElement>(".sp-mini-player-progress-bar");
    const progressHover = element.querySelector<HTMLElement>(".sp-mini-player-progress-hover");
    const progressInner = element.querySelector<HTMLElement>(".sp-mini-player-progress-inner");
    const tooltipEl = element.querySelector<HTMLElement>(".sp-mini-player-progress-tooltip");
    const rightSlot = element.querySelector<HTMLElement>(".sp-mini-player-right-slot");

    artEl.onerror = () => { artEl.src = "/api/placeholder/40/40"; };

    if (rightSlotContent) {
      rightSlot.appendChild(rightSlotContent);
    }

    let currentTrack = null;
    let isDragging = false;
    let dragProgressRatio = 0;
    let activeDurationMs = 0;
    let pollTimer = null;
    let imgRequestId = 0;
    let isDestroyed = false;
    let lastSeekTime = 0;
    let lastSeekTargetMs = 0;

    const normalizeImgUrl = (url) => {
      if (!url) return null;
      if (url.startsWith("spotify:image:")) return `https://i.scdn.co/image/${url.split(":")[2]}`;
      return url;
    };

    const fmtTime = (ms) => {
      if (!ms || isNaN(ms) || ms <= 0 || ms > 86400000) return "0:00";
      const totalSec = Math.floor(ms / 1000);
      const h = Math.floor(totalSec / 3600);
      const m = Math.floor((totalSec % 3600) / 60);
      const s = totalSec % 60;
      return h > 0
        ? `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`
        : `${m}:${s.toString().padStart(2, "0")}`;
    };

    const updateVisualProgress = (ratio, currMs?) => {
      const clamped = Math.max(0, Math.min(1, ratio));
      progressInner.style.width = `${clamped * 100}%`;
      const dur = activeDurationMs || Spicetify.Player.getDuration() || 0;
      const safeMs = (currMs != null && currMs >= 0 && currMs <= (dur || Infinity) && currMs < 86400000)
        ? currMs
        : (clamped * dur);
      currTimeEl.textContent = fmtTime(safeMs);
    };

    const resolveArtwork = async (track) => {
      const currentToken = ++imgRequestId;
      if (!track?.uri) {
        artEl.src = "/api/placeholder/40/40";
        return;
      }
      if (track.uri.startsWith("spotify:local:")) {
        artEl.src = FALLBACK_COVER_URI;
        return;
      }
      const rawDirect = track.images?.[0]?.url || track.album?.images?.[0]?.url || track.track?.album?.images?.[0]?.url;
      const directImg = normalizeImgUrl(rawDirect);
      if (directImg) {
        artEl.src = directImg;
        return;
      }
      if (track.uri.startsWith("spotify:track:")) {
        const resolvedUrl = await fetchTrackCoverUrl(track.uri, 40);
        if (currentToken !== imgRequestId) return;
        if (resolvedUrl && resolvedUrl !== FALLBACK_COVER_URI) {
          artEl.src = normalizeImgUrl(resolvedUrl);
          return;
        }
      }
      if (currentToken === imgRequestId) artEl.src = "/api/placeholder/40/40";
    };

    const getPlayerActiveTrack = () => {
      const item = Spicetify.Player.data?.item;
      if (!item) return null;
      const isLocal = item.isLocal || (item.uri && (item.uri.startsWith("spotify:local:") || (Spicetify.URI.isLocal && Spicetify.URI.isLocal(item.uri))));
      const name = item.name || item.metadata?.title || "Unknown Title";
      const artist = isLocal
        ? (item.metadata?.artist_name || "Unknown Artist")
        : (item.artists?.map(a => a.name).join(", ") || item.metadata?.artist_name || "Unknown Artist");
      const durationMs = item.duration?.milliseconds ?? (typeof item.duration === "number" ? item.duration : (Spicetify.Player.getDuration() || 0));
      const rawImg = item.album?.images?.[0]?.url || item.metadata?.image_url;
      const images = rawImg ? [{ url: normalizeImgUrl(rawImg) }] : [];
      return { uri: item.uri, name, songTitle: name, allArtists: artist, artistName: artist, durationMs, images };
    };

    const setTrack = (track, play = false) => {
      if (!track) return;
      currentTrack = track;
      const title = track.songTitle || track.name || "Unknown Title";
      const artist = track.allArtists || track.artistName || (track.artists && track.artists.map(a => a.name).join(", ")) || "Unknown Artist";
      activeDurationMs = track.durationMs || track.durationMilis || (track.track && track.track.duration_ms) || Spicetify.Player.getDuration() || 0;

      titleEl.textContent = title;
      titleEl.title = title;
      artistEl.textContent = artist;
      artistEl.title = artist;
      durationEl.textContent = fmtTime(activeDurationMs);

      lastSeekTime = 0;
      lastSeekTargetMs = 0;
      updateVisualProgress(0, 0);

      resolveArtwork(track);

      if (play) {
        updatePlayButton(true);
        if (track.uri) Spicetify.Player.playUri(track.uri);
      }

      if (onTrackChange) onTrackChange(track.uri, track);
    };

    const tick = () => {
      if (isDragging) return;
      const rawProg = Spicetify.Player.getProgress() || 0;
      const dur = Spicetify.Player.getDuration() || activeDurationMs || 0;

      const prog = (rawProg > 86400000 || rawProg < 0) ? 0 : rawProg;

      if (Date.now() - lastSeekTime < 500) {
        if (Math.abs(prog - lastSeekTargetMs) < 1500) {
          lastSeekTime = 0;
        } else {
          return;
        }
      }

      const safeProg = (dur > 0 && prog > dur) ? 0 : prog;
      const ratio = dur > 0 ? (safeProg / dur) : 0;
      updateVisualProgress(ratio, safeProg);
      durationEl.textContent = fmtTime(dur);
    };

    const startPolling = () => {
      if (!pollTimer) pollTimer = setInterval(tick, 50);
    };

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const updatePlayButton = (isPlaying) => {
      playBtn.innerHTML = isPlaying ? pauseIconSvg : playIconSvg;
      if (isPlaying) {
        startPolling();
      } else {
        stopPolling();
        tick();
      }
    };

    const onPlayPause = (e) => {
      const isPaused = e?.data ? e.data.isPaused : !Spicetify.Player.isPlaying();
      updatePlayButton(!isPaused);
    };

    const onSongChange = () => {
      const active = getPlayerActiveTrack();
      if (active) setTrack(active, false);
    };

    const onBarHoverMove = (e) => {
      if (isDragging) return;
      const clientX = e.touches?.[0]?.clientX ?? e.clientX;
      if (clientX == null) return;
      const rect = progressBar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / (rect.width || 1)));
      const dur = Spicetify.Player.getDuration() || activeDurationMs || 0;
      progressHover.style.width = `${ratio * 100}%`;
      tooltipEl.textContent = fmtTime(ratio * dur);
      tooltipEl.style.left = `${ratio * 100}%`;
    };

    const onBarHoverLeave = () => {
      if (isDragging) return;
      progressHover.style.width = "0%";
    };

    const onDragMove = (e) => {
      if (!isDragging) return;
      if (e.cancelable && e.type === "touchmove") e.preventDefault();
      const clientX = e.touches?.[0]?.clientX ?? e.clientX;
      if (clientX == null) return;
      const rect = progressBar.getBoundingClientRect();
      dragProgressRatio = Math.max(0, Math.min(1, (clientX - rect.left) / (rect.width || 1)));
      updateVisualProgress(dragProgressRatio);
      progressHover.style.width = `${dragProgressRatio * 100}%`;
      const dur = Spicetify.Player.getDuration() || activeDurationMs || 0;
      tooltipEl.textContent = fmtTime(dragProgressRatio * dur);
      tooltipEl.style.left = `${dragProgressRatio * 100}%`;
    };

    const onDragEnd = () => {
      if (!isDragging) return;
      isDragging = false;
      progressBar.classList.remove("is-dragging");
      progressHover.style.width = "0%";
      window.removeEventListener("mousemove", onDragMove);
      window.removeEventListener("mouseup", onDragEnd);
      window.removeEventListener("touchmove", onDragMove);
      window.removeEventListener("touchend", onDragEnd);
      window.removeEventListener("touchcancel", onDragEnd);
      window.removeEventListener("blur", onDragEnd);
      document.removeEventListener("mouseleave", onDragEnd);

      const dur = Spicetify.Player.getDuration() || activeDurationMs || 0;
      const seekMs = dragProgressRatio * dur;
      lastSeekTime = Date.now();
      lastSeekTargetMs = seekMs;
      Spicetify.Player.seek(seekMs);
      updateVisualProgress(dragProgressRatio, seekMs);
    };

    const onDragStart = (e) => {
      e.stopPropagation();
      isDragging = true;
      progressBar.classList.add("is-dragging");
      activeDurationMs = currentTrack?.durationMs || Spicetify.Player.getDuration() || 0;
      const clientX = e.touches?.[0]?.clientX ?? e.clientX;
      if (clientX == null) return;
      const rect = progressBar.getBoundingClientRect();
      dragProgressRatio = Math.max(0, Math.min(1, (clientX - rect.left) / (rect.width || 1)));
      lastSeekTime = Date.now();
      lastSeekTargetMs = dragProgressRatio * activeDurationMs;
      updateVisualProgress(dragProgressRatio);
      progressHover.style.width = `${dragProgressRatio * 100}%`;
      tooltipEl.textContent = fmtTime(dragProgressRatio * activeDurationMs);
      tooltipEl.style.left = `${dragProgressRatio * 100}%`;

      window.addEventListener("mousemove", onDragMove);
      window.addEventListener("mouseup", onDragEnd);
      window.addEventListener("touchmove", onDragMove, { passive: false });
      window.addEventListener("touchend", onDragEnd);
      window.addEventListener("touchcancel", onDragEnd);
      window.addEventListener("blur", onDragEnd);
      document.addEventListener("mouseleave", onDragEnd);
    };

    progressBar.addEventListener("mousemove", onBarHoverMove);
    progressBar.addEventListener("mouseleave", onBarHoverLeave);
    progressBar.addEventListener("mousedown", onDragStart);
    progressBar.addEventListener("touchstart", onDragStart, { passive: false });

    playBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const activeUri = Spicetify.Player.data?.item?.uri;
      if (currentTrack?.uri && activeUri !== currentTrack.uri) {
        Spicetify.Player.playUri(currentTrack.uri);
      } else if (Spicetify.Player.data?.item) {
        Spicetify.Player.togglePlay();
      } else if (currentTrack?.uri) {
        Spicetify.Player.playUri(currentTrack.uri);
      }
    });

    Spicetify.Player.addEventListener("onplaypause", onPlayPause);
    Spicetify.Player.addEventListener("songchange", onSongChange);

    const initialTrack = getPlayerActiveTrack();
    if (initialTrack) {
      setTrack(initialTrack, false);
    }
    updatePlayButton(Spicetify.Player.isPlaying());

    const destroy = () => {
      if (isDestroyed) return;
      isDestroyed = true;
      stopPolling();
      window.removeEventListener("mousemove", onDragMove);
      window.removeEventListener("mouseup", onDragEnd);
      window.removeEventListener("touchmove", onDragMove);
      window.removeEventListener("touchend", onDragEnd);
      window.removeEventListener("touchcancel", onDragEnd);
      window.removeEventListener("blur", onDragEnd);
      document.removeEventListener("mouseleave", onDragEnd);
      Spicetify.Player.removeEventListener("onplaypause", onPlayPause);
      Spicetify.Player.removeEventListener("songchange", onSongChange);
      element.remove();
    };

    if (signal) {
      signal.addEventListener("abort", destroy, { once: true });
    }

    return {
      element,
      setTrack,
      playTrack: (uri, track) => setTrack({ ...(track || {}), uri }, true),
      syncWithPlayer: () => {
        const active = getPlayerActiveTrack();
        if (active) setTrack(active, false);
      },
      destroy
    };
  }

  return { createTrackRowMenu, createTrackImageObserver, getCachedSpotifyImage, createMiniPlayerController };
}
