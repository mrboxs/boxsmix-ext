import type { ClientData } from '../../spotify/host.ts';
import { boxsmixApi, requestBackend } from '../backend.ts';
import { request, wait } from '../effects.ts';
import { closeIcon24Svg } from '../icons.ts';
import { STORAGE_KEY_CHAT_CUSTOM_NAME } from './identity.ts';
import type { ChatIdentity } from './identity.ts';
import { CHAT_IMAGE_VIEWER_ID, CHAT_PANEL_ID, positionChatPanel, resizeChatSettingsFooter } from './layout.ts';
import { chatPanelMarkup } from './panel-markup.ts';

type ChatPanelOptions = {
    identity: ChatIdentity;
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    getSpotifyUser: () => Promise<{ displayName?: string; username?: string }>;
    showNotification: (text: string, isError: boolean) => void;
};

const CHAT_API_URL = `${boxsmixApi}/chat`;
const chatDotsIconSvg = `<svg viewBox="0 0 24 24"><path d="M12 7a2 2 0 1 0-.001-4.001A2 2 0 0 0 12 7zm0 2a2 2 0 1 0-.001 3.999A2 2 0 0 0 12 9zm0 6a2 2 0 1 0-.001 3.999A2 2 0 0 0 12 15z"/></svg>`;
const clockIconsvg = `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M12 8V12L14.5 14.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

export function createAndInitializeChatPanel({
    identity,
    storage: localStorage,
    getSpotifyUser,
    showNotification,
}: ChatPanelOptions) {
    let chatPanel = document.getElementById(CHAT_PANEL_ID);
    if (chatPanel) {
        return chatPanel;
    }

    const CHAT_REACTIONS = [
        '\u{1F44D}',
        '\u{2764}\u{FE0F}',
        '\u{1F604}',
        '\u{1F440}',
        '\u{1F622}',
        '\u{1F525}',
        '\u{1F389}'
    ];

    const EXTRA_SUBSET_EMOJIS = [
        '\u{1F4AF}', '\u{1F62D}', '\u{1F480}', '\u{1F97A}', '\u{1F923}', '\u{1F60D}',
        '\u{1F64F}', '\u{1F60A}', '\u{1F970}', '\u{1F643}', '\u{1F62E}', '\u{1F644}',
        '\u{1F614}', '\u{1F60E}', '\u{1F914}', '\u{1F44F}', '\u{1F64C}', '\u{270C}\u{FE0F}',
        '\u{1F44E}', '\u{1F494}', '\u{1F44B}', '\u{1F44C}', '\u{1F602}', '\u{1F91E}',
        '\u{1F92F}', '\u{1F600}', '\u{1F603}', '\u{1F601}', '\u{1F606}', '\u{1F605}',
        '\u{1F972}', '\u{1F642}', '\u{1F609}', '\u{1F618}', '\u{1F978}', '\u{1F615}',
        '\u{1F641}', '\u{2639}\u{FE0F}'
    ];

    const PRIMARY_REACTION = CHAT_REACTIONS[0];
    const SECONDARY_REACTIONS = CHAT_REACTIONS.slice(1);
    const ALL_SUBSET_EMOJIS = [...CHAT_REACTIONS, ...EXTRA_SUBSET_EMOJIS];

    let initialFontLoadPromise: Promise<void | Array<FontFace>> = Promise.resolve();
    const existingFontLink = document.getElementById('sp-chat-emoji-font');
    const emojiString = ALL_SUBSET_EMOJIS.join('');

    if (!existingFontLink) {
        initialFontLoadPromise = new Promise<void>(resolve => {
            let resolved = false;
            const done = () => { if (!resolved) { resolved = true; resolve(); } };
            setTimeout(done, 2000);

            const encodedEmojis = encodeURIComponent(emojiString);
            const link = document.createElement('link');
            link.id = 'sp-chat-emoji-font';
            link.rel = 'stylesheet';
            link.href = `https://fonts.googleapis.com/css2?family=Noto+Color+Emoji&text=${encodedEmojis}&display=swap`;

            link.onload = () => {
                if (document.fonts) {
                    document.fonts.load('1em "Noto Color Emoji"', emojiString)
                        .then(done)
                        .catch(done);
                } else {
                    done();
                }
            };
            link.onerror = done;
            document.head.appendChild(link);
        });
    } else {
        if (document.fonts) {
            initialFontLoadPromise = Promise.race([
                document.fonts.load('1em "Noto Color Emoji"', emojiString).catch(() => {}),
                wait(2000)
            ]);
        }
    }

    chatPanel = document.createElement('div');
    const chatPanelAbortController = new AbortController();
    chatPanel.id = CHAT_PANEL_ID;
    chatPanel.className = 'boxsmix-font-scope';

    chatPanel.innerHTML = chatPanelMarkup;

    document.body.appendChild(chatPanel);

    document.addEventListener('click', (e) => {
        const chatPanelRef = document.getElementById(CHAT_PANEL_ID);
        if (!chatPanelRef) return;
        if (!(e.target as HTMLElement).closest<HTMLElement>('.sp-chat-dots-btn')) {
            closeChatMenus();
        }
    }, { signal: chatPanelAbortController.signal });

    document.addEventListener('contextmenu', (e) => {
        const chatPanelRef = document.getElementById(CHAT_PANEL_ID);
        if (!chatPanelRef) return;
        if (!(e.target as HTMLElement).closest<HTMLElement>('.sp-chat-bubble')) {
            closeChatMenus();
        }
    }, { signal: chatPanelAbortController.signal });

    window.addEventListener('resize', () => {
        const chatPanelRef = document.getElementById(CHAT_PANEL_ID);
        if (chatPanelRef && chatPanelRef.classList.contains('visible')) {
            positionChatPanel(chatPanelRef);
        }
    }, { signal: chatPanelAbortController.signal });

    const { token, id: deviceId } = identity;
    const chatAuthorization = { Authorization: `Bearer ${token}` };
    let spotifyName = "Spotify User";
    let customName = localStorage.getItem(STORAGE_KEY_CHAT_CUSTOM_NAME) || "";
    let adminToken = localStorage.getItem(`boxsmix-chat-admin-token:${boxsmixApi}`) || null;
    let isAdmin = !!adminToken;
    let replyingTo = null;
    let editingId = null;
    let serverMessages = [];
    let currentETag = null;
    let hasMoreMessages = true;
    let isFetchingOlder = false;
    const scrollContainer = chatPanel.querySelector<HTMLElement>('#sp-chat-scroll-container');
    const msgList = chatPanel.querySelector<HTMLElement>('#sp-chat-msg-list');
    const scrollBottomBtn = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-scroll-bottom-btn');
    let jumpBackId = null;
    let jumpBackTimer = null;
    let hasOpenChatMenu = false;
    let scrollTicking = false;
    let scrollStopTimer = null;

    const closeChatMenus = (exceptMenu = null) => {
        if (!hasOpenChatMenu) return;
        hasOpenChatMenu = false;
        document.querySelectorAll<HTMLElement>('.sp-chat-menu.show').forEach(m => {
            if (m === exceptMenu) {
                hasOpenChatMenu = true;
                return;
            }
            m.classList.remove('show');
            m.classList.add('closing');
            const actions = m._sourceActions || m.closest('.sp-chat-actions');
            if (actions) actions.classList.remove('active');
            setTimeout(() => {
                if (!m.classList.contains('show')) {
                    m.classList.remove('closing');
                    m.style.position = ''; m.style.left = ''; m.style.top = ''; m.style.right = ''; m.style.bottom = '';
                    if (m._sourceActions) {
                        m._sourceActions.appendChild(m);
                        m._sourceActions = null;
                    }
                }
            }, 150);
        });
    };

    const updateScrollBtnState = () => {
        if (!scrollBottomBtn) return;
        const dist = scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;

        if (jumpBackId) {
            const sourceEl = scrollContainer.querySelector<HTMLElement>(`.sp-chat-msg[data-id="${jumpBackId}"]`);
            if (sourceEl) {
                const rect = sourceEl.getBoundingClientRect();
                const containerRect = scrollContainer.getBoundingClientRect();
                if (rect.bottom > containerRect.top && rect.top < containerRect.bottom) {
                    jumpBackId = null;
                    if (jumpBackTimer) clearTimeout(jumpBackTimer);
                }
            }
        }

        if (dist < 10) {
            jumpBackId = null;
            if (jumpBackTimer) clearTimeout(jumpBackTimer);
        }

        const shouldShow = !!jumpBackId || dist > 200;
        if (scrollBottomBtn.classList.contains('show') !== shouldShow) {
            scrollBottomBtn.classList.toggle('show', shouldShow);
        }
    };

    const input = chatPanel.querySelector<HTMLTextAreaElement>('#sp-chat-input');
    let isChatLoaded = false;
    let queuedMessages = [];

    const updatePlaceholder = () => {
        input.placeholder = `Messaging as ${getCurrentName()}...`;
    };

    getSpotifyUser().then(user => {
        if (user.displayName || user.username) spotifyName = user.displayName || user.username;
        updatePlaceholder();
    }).catch(() => updatePlaceholder());

    const getCurrentName = () => customName || spotifyName || `anonymous`;
    const getCurrentAuthorId = () => deviceId;

    const stringToColor = (str, alpha = 1, isAdmin = false) => {
        if (isAdmin) return alpha === 1 ? '#1db954' : `rgba(29, 185, 84, ${alpha})`;
        if (!str) return alpha === 1 ? '#1db954' : `rgba(29, 185, 84, ${alpha})`;
        let hash = 0;
        for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
        const hue = Math.abs(hash) % 360;
        return `hsla(${hue}, 70%, 65%, ${alpha})`;
    };

    const getDiscriminator = (str) => {
        if (!str) return '0000';
        if (str.startsWith('anon-')) return str.split('-')[1].padStart(4, '0').substring(0, 4);
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return Math.abs(hash).toString().substring(0, 4).padStart(4, '0');
    };

    const fetchWithRetry = async (url, options, maxRetries = 6) => {
        let delay = 1000;
        for (let i = 0; i < maxRetries; i++) {
            try {
                const res = await requestBackend(url, options);
                if (res.ok || (res.status >= 400 && res.status < 500)) return res;
            } catch (err) {
                if (err.name === 'AbortError') throw err;
                if (i === maxRetries - 1) throw err;
            }
            await wait(delay);
            delay = Math.min(delay * 1.5, 10000);
        }
        throw new Error("Max retries reached");
    };

    const isSameDate = (ts1, ts2) => {
        const d1 = new Date(ts1);
        const d2 = new Date(ts2);
        return d1.getFullYear() === d2.getFullYear() &&
               d1.getMonth() === d2.getMonth() &&
               d1.getDate() === d2.getDate();
    };

    const imageCache = new Map();
    const fetchingCache = new Set<ClientData>();
    const attachmentQueue = [];
    let attachmentTimer = null;

    const processAttachmentQueue = async () => {
        if (attachmentQueue.length === 0) return;
        const idsToFetch = attachmentQueue.splice(0, 30);

        try {
            const res = await requestBackend(`${CHAT_API_URL}/attachments?ids=${idsToFetch.join(',')}`);
            if (res.ok) {
                const map = await res.json();
                for (const id of idsToFetch) {
                    if (map[id]) {
                        const urls = Array.isArray(map[id]) ? map[id] : [map[id]];
                        imageCache.set(id, urls);

                        urls.forEach((url, idx) => {
                            if (!url) return;
                            const img = new Image();
                            img.src = url;

                            const applyImages = () => {
                                msgList.querySelectorAll<HTMLElement>(`img[data-id="${id}"][data-index="${idx}"]`).forEach(imgEl => {
                                    if (imgEl.classList.contains('sp-chat-attachment') || imgEl.classList.contains('sp-chat-reply-img')) {
                                        imgEl.style.transition = 'filter 0.4s ease-out';
                                        (imgEl as HTMLImageElement).src = url;
                                        imgEl.classList.remove('lazy-attachment');
                                        setTimeout(() => { imgEl.style.transition = ''; }, 400);
                                    } else {
                                        (imgEl as HTMLImageElement).src = url;
                                        imgEl.classList.remove('lazy-attachment');
                                    }
                                });
                            };

                            if ('decode' in (img as Partial<HTMLImageElement>)) {
                                img.decode().then(applyImages).catch(() => applyImages());
                            } else {
                                img.onload = applyImages;
                            }
                        });
                    }
                    fetchingCache.delete(id);
                }
            } else {
                idsToFetch.forEach(id => fetchingCache.delete(id));
            }
        } catch(e) {
            idsToFetch.forEach(id => fetchingCache.delete(id));
        }

        if (attachmentQueue.length > 0) {
            attachmentTimer = setTimeout(processAttachmentQueue, 100);
        }
    };

    const attachmentObserver = new IntersectionObserver((entries) => {
        let triggered = false;
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const id = (entry.target as HTMLElement).dataset.id;
                if (id && !imageCache.has(id) && !fetchingCache.has(id)) {
                    fetchingCache.add(id);
                    attachmentQueue.push(id);
                    triggered = true;
                }
                attachmentObserver.unobserve(entry.target);
            }
        });
        if (triggered) {
            if (attachmentTimer) clearTimeout(attachmentTimer);
            attachmentTimer = setTimeout(processAttachmentQueue, 100);
        }
    }, { root: scrollContainer, rootMargin: "300px" });

    const msgListResizeObserver = new ResizeObserver(() => {
        if (!chatPanel.classList.contains('visible') || isFetchingOlder) return;
        if (scrollContainer && scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight < 50) {
            scrollContainer.scrollTop = scrollContainer.scrollHeight;
        }
    });
    msgListResizeObserver.observe(msgList);

    function showImageViewer(imageSource, startIndex = 0) {
        const existingOverlay = document.getElementById(CHAT_IMAGE_VIEWER_ID);
        if (existingOverlay) {
            existingOverlay._cleanup?.();
            existingOverlay.remove();
        }

        const images = Array.isArray(imageSource) ? imageSource : [imageSource];
        let currentIndex = startIndex;

        const overlay = document.createElement('div');
        overlay.id = CHAT_IMAGE_VIEWER_ID;
        overlay.className = 'boxsmix-font-scope';
        overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
            background: rgba(0, 0, 0, 0.85); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);
            z-index: 20000; display: flex; justify-content: center; align-items: center;
            opacity: 0; transition: opacity 0.2s ease;
        `;

        const modal = document.createElement('div');
        modal.style.cssText = `
            width: 65vw; min-width: min(320px, 95vw); height: 90vh; max-width: 80vw; max-height: 90vh;
            background: #181818; border-radius: 30px; border: 2px solid #282828;
            display: flex; flex-direction: column; overflow: hidden; position: relative;
            box-shadow: 0 20px 50px rgba(0,0,0,0.6);
        `;

        const shadowRoot = modal.attachShadow({ mode: 'open' });
        modal.querySelector = (sel) => shadowRoot.querySelector(sel);
        modal.querySelectorAll = (sel) => shadowRoot.querySelectorAll(sel);

        shadowRoot.innerHTML = `
            <style>
                :host { font-family: 'SpotifyMixUI', sans-serif !important; color: #fff; display: flex; flex-direction: column; width: 100%; height: 100%; }
                *, *::before, *::after { box-sizing: border-box; font-family: 'SpotifyMixUI', sans-serif !important; }
                #sp-chat-iv-body { flex: 1; overflow: hidden; background: #0e0e0e; display: flex; justify-content: center; align-items: center; position: relative; }
                #sp-chat-iv-img { max-width: 100%; max-height: 100%; object-fit: contain; cursor: zoom-in; transition: transform 0.2s ease; user-select: none; -webkit-user-drag: none; }
                #sp-chat-iv-img.zoomed { cursor: grab; transition: none; }
                #sp-chat-iv-img.zoomed:active { cursor: grabbing; }
                .sp-chat-iv-nav { position: absolute; top: 50%; transform: translateY(-50%); background: rgba(0,0,0,0.5) !important; border: none !important; color: white !important; font-size: 20px; font-weight: bold; width: 40px !important; height: 40px !important; border-radius: 50% !important; cursor: pointer; display: flex; align-items: center; justify-content: center; z-index: 10; transition: background 0.2s; user-select: none; padding: 0 !important; margin: 0 !important; }
                .sp-chat-iv-nav:hover:not(:disabled) { background: rgba(0,0,0,0.8) !important; }
                .sp-chat-iv-nav:disabled { opacity: 0.3; cursor: not-allowed; }
                #sp-chat-iv-prev { left: 16px; }
                #sp-chat-iv-next { right: 16px; }
                .sp-chat-iv-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 24px; border-bottom: 1px solid #282828; background: #181818; flex-shrink: 0; z-index: 2; }
                .sp-chat-iv-title { color: white; font-weight: 700; font-size: 16px; margin: 0; }
                .sp-chat-iv-close-btn { background: transparent !important; border: none !important; color: #b3b3b3 !important; cursor: pointer; padding: 4px !important; display: flex; align-items: center; justify-content: center; transition: color 0.2s ease; border-radius: 50% !important; }
                .sp-chat-iv-close-btn:hover { color: #ffffff !important; }
            </style>
            <div class="sp-chat-iv-header">
                <span class="sp-chat-iv-title">Image Preview</span>
                <button id="sp-chat-iv-close" class="sp-chat-iv-close-btn" aria-label="Close">
                    ${closeIcon24Svg}
                </button>
            </div>
            <div id="sp-chat-iv-body">
                <button id="sp-chat-iv-prev" class="sp-chat-iv-nav">&lt;</button>
                <img id="sp-chat-iv-img">
                <button id="sp-chat-iv-next" class="sp-chat-iv-nav">&gt;</button>
            </div>
        `;

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        const closeBtn = modal.querySelector<HTMLButtonElement>('#sp-chat-iv-close');
        const img = modal.querySelector<HTMLImageElement>('#sp-chat-iv-img');
        const body = modal.querySelector<HTMLElement>('#sp-chat-iv-body');
        const prevBtn = modal.querySelector<HTMLButtonElement>('#sp-chat-iv-prev');
        const nextBtn = modal.querySelector<HTMLButtonElement>('#sp-chat-iv-next');

        requestAnimationFrame(() => {
            overlay.style.opacity = '1';
        });

        let isClosing = false;
        let activeMouseMove = null;
        let activeMouseUp = null;

        const onViewerKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeViewer();
            } else if (e.key === 'ArrowLeft' && images.length > 1 && currentIndex > 0) {
                e.preventDefault();
                currentIndex--;
                updateNav();
            } else if (e.key === 'ArrowRight' && images.length > 1 && currentIndex < images.length - 1) {
                e.preventDefault();
                currentIndex++;
                updateNav();
            }
        };
        document.addEventListener('keydown', onViewerKeyDown, true);
        overlay._cleanup = () => {
            document.removeEventListener('keydown', onViewerKeyDown, true);
            if (activeMouseMove) document.removeEventListener('mousemove', activeMouseMove);
            if (activeMouseUp) document.removeEventListener('mouseup', activeMouseUp);
            activeMouseMove = null;
            activeMouseUp = null;
        };

        const closeViewer = () => {
            if (isClosing) return;
            isClosing = true;
            overlay._cleanup?.();
            overlay.style.pointerEvents = 'none';
            overlay.style.opacity = '0';
            setTimeout(() => overlay.remove(), 200);
        };

        closeBtn.addEventListener('click', closeViewer);
        closeBtn.addEventListener('mouseenter', () => closeBtn.style.color = '#fff');
        closeBtn.addEventListener('mouseleave', () => closeBtn.style.color = '#b3b3b3');

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeViewer();
        });

        let isZoomed = false;
        let scale = 1;
        let translateX = 0;
        let translateY = 0;
        let lastTranslateX = 0;
        let lastTranslateY = 0;
        let isDragging = false;
        let startX, startY;

        const updateTransform = (animate = false) => {
            img.style.transition = animate ? 'transform 0.2s ease' : 'none';
            img.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
        };

        const updateNav = () => {
            img.src = images[currentIndex];
            if (isZoomed) {
                isZoomed = false;
                img.classList.remove('zoomed');
                scale = 1;
                translateX = 0;
                translateY = 0;
                updateTransform(false);
            }
            if (images.length > 1) {
                prevBtn.style.display = 'flex';
                nextBtn.style.display = 'flex';
                prevBtn.disabled = currentIndex === 0;
                nextBtn.disabled = currentIndex === images.length - 1;
            } else {
                prevBtn.style.display = 'none';
                nextBtn.style.display = 'none';
            }
        };

        prevBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (currentIndex > 0) {
                currentIndex--;
                updateNav();
            }
        });

        nextBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (currentIndex < images.length - 1) {
                currentIndex++;
                updateNav();
            }
        });

        updateNav();

        img.addEventListener('click', (e) => {
            if (isDragging) return;

            isZoomed = !isZoomed;
            if (isZoomed) {
                img.classList.add('zoomed');
                scale = 2.5;

                const rect = body.getBoundingClientRect();
                const mx = e.clientX - rect.left - rect.width / 2;
                const my = e.clientY - rect.top - rect.height / 2;

                translateX = -mx * (scale - 1);
                translateY = -my * (scale - 1);
            } else {
                img.classList.remove('zoomed');
                scale = 1;
                translateX = 0;
                translateY = 0;
            }
            lastTranslateX = translateX;
            lastTranslateY = translateY;
            updateTransform(true);
        });

        img.addEventListener('mousedown', (e) => {
            if (!isZoomed) return;
            e.preventDefault();
            isDragging = false;
            startX = e.clientX;
            startY = e.clientY;

            const onMouseMove = (moveEvent) => {
                const dx = moveEvent.clientX - startX;
                const dy = moveEvent.clientY - startY;

                if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                    isDragging = true;
                }

                if (isDragging) {
                    translateX = lastTranslateX + dx;
                    translateY = lastTranslateY + dy;
                    updateTransform(false);
                }
            };

            const onMouseUp = () => {
                lastTranslateX = translateX;
                lastTranslateY = translateY;
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);
                activeMouseMove = null;
                activeMouseUp = null;

                if (isDragging) {
                    setTimeout(() => isDragging = false, 0);
                }
            };

            if (activeMouseMove) document.removeEventListener('mousemove', activeMouseMove);
            if (activeMouseUp) document.removeEventListener('mouseup', activeMouseUp);
            activeMouseMove = onMouseMove;
            activeMouseUp = onMouseUp;
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });
    }

    msgList.addEventListener('mouseover', (e) => {
        if (scrollContainer.classList.contains('sp-is-scrolling')) return;
        const bubbleWrap = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-bubble-wrap');
        if (bubbleWrap && !bubbleWrap.dataset.qrChecked) {
            bubbleWrap.dataset.qrChecked = "true";
            window.requestAnimationFrame(() => {
                if (scrollContainer.classList.contains('sp-is-scrolling')) {
                    delete bubbleWrap.dataset.qrChecked;
                    return;
                }
                const reactWrap = bubbleWrap.querySelector<HTMLElement>('.sp-chat-quick-react-wrap');
                if (reactWrap) {
                    const bubbleRect = bubbleWrap.getBoundingClientRect();
                    const containerRect = scrollContainer.getBoundingClientRect();
                    if (bubbleRect.bottom - containerRect.top < 220) {
                        reactWrap.classList.add('open-down');
                    } else {
                        reactWrap.classList.remove('open-down');
                    }
                }
            });
        }
    });

    msgList.addEventListener('mouseout', (e) => {
        if (scrollContainer.classList.contains('sp-is-scrolling')) return;
        const bubbleWrap = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-bubble-wrap');
        if (bubbleWrap && !bubbleWrap.contains((e.relatedTarget as Node))) {
            delete bubbleWrap.dataset.qrChecked;
        }
    });

    msgList.addEventListener('click', async (e) => {
        const cancelUploadBtn = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-cancel-upload-btn');
        if (cancelUploadBtn) {
            e.stopPropagation();
            const msgId = cancelUploadBtn.dataset.id;
            const msg = serverMessages.find(m => m.id === msgId);
            if (msg && msg.status === 'sending') {
                msg.status = 'cancelled';
                if (msg.abortController) msg.abortController.abort();
                if (msg.isNew) {
                    serverMessages = serverMessages.filter(m => m.id !== msgId);
                }
                renderMessages(true);
            }
            return;
        }

        const fileDl = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-file-dl');
        if (fileDl) {
            const msgId = fileDl.dataset.id;
            const index = parseInt(fileDl.dataset.index, 10);
            const msg = serverMessages.find(m => m.id === msgId);

            if (fileDl.dataset.fetching || (msg && msg.status === 'sending')) return;

            let cachedUrls = imageCache.get(msgId) || [];
            let fileUrl = cachedUrls[index];

            if (!fileUrl && msg && msg.attachment) {
                try {
                    const parsed = JSON.parse(msg.attachment);
                    const item = Array.isArray(parsed) ? parsed[index] : parsed;
                    if (item.url && !item.url.startsWith('data:')) {
                        fileUrl = item.url;
                    } else if (item.url && item.url.startsWith('data:')) {
                        fileUrl = item.url;
                    } else {
                        fileDl.dataset.fetching = "true";
                        const iconWrap = fileDl.querySelector<HTMLElement>('.sp-chat-file-icon');
                        iconWrap.innerHTML = '<div class="sp-spinner-loader" style="width:16px;height:16px;border-width:2px;margin:0;transform:scale(0.8);"></div>';

                        const res = await requestBackend(`${CHAT_API_URL}/attachments?ids=${msgId}`);
                        if (res.ok) {
                            const map = await res.json();
                            if (map[msgId]) {
                                const urls = Array.isArray(map[msgId]) ? map[msgId] : [map[msgId]];
                                imageCache.set(msgId, urls);
                                fileUrl = urls[index];
                            }
                        }

                        fileDl.dataset.fetching = "";
                        iconWrap.innerHTML = '<svg viewBox="0 0 24 24"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>';
                    }
                } catch(err) {
                    fileDl.dataset.fetching = "";
                    fileDl.querySelector<HTMLElement>('.sp-chat-file-icon').innerHTML = '<svg viewBox="0 0 24 24"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>';
                }
            }

            if (fileUrl) {
                try {
                    const parsed = JSON.parse(msg.attachment);
                    const item = Array.isArray(parsed) ? parsed[index] : parsed;

                    let blob = null;
                    if (fileUrl.startsWith('data:')) {
                        const parts = fileUrl.split(',');
                        const meta = parts[0].split(':')[1].split(';');
                        const mime = meta[0] === 'base64' ? 'application/octet-stream' : meta[0];
                        const bstr = atob(parts[1]);
                        let n = bstr.length;
                        const u8arr = new Uint8Array(n);
                        while (n--) u8arr[n] = bstr.charCodeAt(n);
                        blob = new Blob([u8arr], { type: mime });
                    }

                    if (window.showSaveFilePicker) {
                        try {
                            if (!blob) {
                                const response = await request(fileUrl);
                                blob = await response.blob();
                            }
                            const fileHandle = await window.showSaveFilePicker({
                                suggestedName: item.name || `file-${msgId}`
                            });
                            const writable = await fileHandle.createWritable();
                            await writable.write(blob);
                            await writable.close();
                            return;
                        } catch (err) {
                            if (err.name === 'AbortError') return;
                        }
                    }

                    let downloadUrl = blob ? URL.createObjectURL(blob) : fileUrl;
                    const a = document.createElement('a');
                    a.href = downloadUrl;
                    a.download = item.name || `file-${msgId}`;
                    document.body.appendChild(a);
                    a.click();
                    setTimeout(() => {
                        document.body.removeChild(a);
                        if (blob) URL.revokeObjectURL(downloadUrl);
                    }, 100);
                } catch(err) {
                    console.error("Download error:", err);
                }
            }
            return;
        }

        const replyRef = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-reply-ref');
        if (replyRef) {
            if (replyRef.dataset.isDeleted === "true") return;
            const targetId = replyRef.dataset.replyId;
            if (!targetId) return;

            const msgEl = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-msg');
            const sourceId = msgEl ? msgEl.dataset.id : null;

            if (sourceId) {
                jumpBackId = sourceId;
                if (jumpBackTimer) clearTimeout(jumpBackTimer);
                jumpBackTimer = setTimeout(() => {
                    jumpBackId = null;
                    if (typeof updateScrollBtnState === 'function') updateScrollBtnState();
                }, 60000);
            }
            if (typeof updateScrollBtnState === 'function') updateScrollBtnState();

            const scrollToMessageAndHighlight = (id) => {
                const el = scrollContainer.querySelector<HTMLElement>(`.sp-chat-msg[data-id="${id}"]`);
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    el.classList.remove('sp-chat-msg-highlight');
                    void el.offsetWidth;
                    el.classList.add('sp-chat-msg-highlight');
                }
            };

            if (serverMessages.some(m => m.id === targetId)) {
                scrollToMessageAndHighlight(targetId);
            } else {
                document.body.style.cursor = 'wait';
                const loadMoreEl = msgList.querySelector<HTMLElement>('#sp-chat-load-more');
                if (loadMoreEl) loadMoreEl.style.display = 'flex';

                try {
                    const res = await requestBackend(`${CHAT_API_URL}/jump?id=${targetId}`);
                    if (res.ok) {
                        const jumpedMsgs = await res.json();
                        if (jumpedMsgs.length > 0) {
                            const newMsgs = jumpedMsgs.filter(jm => !serverMessages.some(sm => sm.id === jm.id));
                            serverMessages = [...newMsgs, ...serverMessages].sort((a, b) => a.timestamp - b.timestamp);
                        }
                    }
                } catch(err) { console.error("Failed to jump to message", err); }

                document.body.style.cursor = '';

                const currentScrollTop = scrollContainer.scrollTop;
                const currentScrollHeight = scrollContainer.scrollHeight;
                renderMessages(true);

                if (serverMessages.some(m => m.id === targetId)) {
                    setTimeout(() => {
                        scrollToMessageAndHighlight(targetId);
                        if (typeof updateScrollBtnState === 'function') updateScrollBtnState();
                    }, 50);
                } else {
                    scrollContainer.scrollTop = currentScrollTop + (scrollContainer.scrollHeight - currentScrollHeight);
                    jumpBackId = null;
                    if (jumpBackTimer) clearTimeout(jumpBackTimer);
                    if (typeof updateScrollBtnState === 'function') updateScrollBtnState();
                }
            }
            return;
        }

        if (((e.target as HTMLElement).classList.contains('sp-chat-attachment') || (e.target as HTMLElement).classList.contains('sp-chat-attachment-bg')) && !(e.target as HTMLElement).classList.contains('lazy-attachment')) {
            const msgEl = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-msg');
            if (msgEl) {
                const msg = serverMessages.find(m => m.id === msgEl.dataset.id);
                if (msg && msg.status === 'sending') return;
            }
            let images = [];
            let startIndex = 0;
            if (msgEl) {
                const imgEls = Array.from(msgEl.querySelectorAll<HTMLImageElement>('.sp-chat-attachment'));
                images = imgEls.map(img => img.src);
                let clickedTarget = e.target as HTMLImageElement;
                if (clickedTarget.classList.contains('sp-chat-attachment-bg')) {
                    clickedTarget = clickedTarget.nextElementSibling as HTMLImageElement;
                }
                startIndex = imgEls.indexOf(clickedTarget);
                if (startIndex === -1) startIndex = 0;
            } else {
                images = [(e.target as HTMLImageElement).src];
            }
            showImageViewer(images, startIndex);
        }
    });

    msgList.addEventListener('contextmenu', (e) => {
        if ((e.target as HTMLElement).closest('a')) return;
        const bubble = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-bubble');
        if (!bubble) return;

        const selection = window.getSelection();
        if (selection.toString().length > 0) return;

        e.preventDefault();

        const msgEl = bubble.closest<HTMLElement>('.sp-chat-msg');
        if (!msgEl) return;
        let menu = msgEl.querySelector<HTMLElement>('.sp-chat-menu');
        if (!menu) {
            const openMenu = document.querySelector<HTMLElement>('.sp-chat-menu.show');
            if (openMenu && openMenu._sourceActions && openMenu._sourceActions.closest<HTMLElement>('.sp-chat-msg') === msgEl) {
                menu = openMenu;
            }
        }
        if (!menu) return;

        const isAlreadyOpen = menu.classList.contains('show');
        closeChatMenus(isAlreadyOpen ? null : menu);
        if (isAlreadyOpen) return;

        const imgTarget = (e.target as HTMLElement).closest<HTMLElement>('.sp-chat-attachment, .sp-chat-attachment-bg');
        const copyImgBtn = menu.querySelector<HTMLImageElement>('.copy-img-btn');
        const dlImgBtn = menu.querySelector<HTMLImageElement>('.dl-img-btn');

        if (copyImgBtn && dlImgBtn) {
            const gallery = msgEl.querySelector<HTMLElement>('.sp-chat-msg-gallery');
            if (imgTarget) {
                const idx = imgTarget.dataset.index || copyImgBtn.dataset.index;
                copyImgBtn.style.display = 'block';
                copyImgBtn.dataset.index = idx;
                dlImgBtn.style.display = 'block';
                dlImgBtn.dataset.index = idx;
            } else {
                if (gallery) {
                    copyImgBtn.style.display = 'none';
                    dlImgBtn.style.display = 'none';
                } else {
                    copyImgBtn.style.display = 'block';
                    dlImgBtn.style.display = 'block';
                }
            }
        }

        menu.style.position = 'fixed';
        menu.style.visibility = 'hidden';
        menu.classList.add('show');
        hasOpenChatMenu = true;

        menu._sourceActions = msgEl.querySelector('.sp-chat-actions');
        menu.classList.add('boxsmix-font-scope');
        document.body.appendChild(menu);

        const menuRect = menu.getBoundingClientRect();
        menu.style.visibility = '';

        const panel = document.getElementById(CHAT_PANEL_ID);
        const panelRect = panel ? panel.getBoundingClientRect() : { right: window.innerWidth, bottom: window.innerHeight };

        let left = e.clientX;
        let top = e.clientY;
        let originX = 'left';
        let originY = 'top';

        if (left + menuRect.width > panelRect.right) {
            left = e.clientX - menuRect.width;
            originX = 'right';
        }
        if (top + menuRect.height > panelRect.bottom) {
            top = e.clientY - menuRect.height;
            menu.classList.add('open-up');
            menu.classList.remove('open-down');
            originY = 'bottom';
        } else {
            menu.classList.add('open-down');
            menu.classList.remove('open-up');
        }

        menu.style.transformOrigin = `${originY} ${originX}`;
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
        menu.style.right = 'auto';
        menu.style.bottom = 'auto';

        if (menu._sourceActions) menu._sourceActions.classList.add('active');
    });

    const sendBtn = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-send-btn');
    const replyBanner = chatPanel.querySelector<HTMLElement>('#sp-chat-reply-banner');
    const replyText = chatPanel.querySelector<HTMLElement>('#sp-chat-reply-text');
    const replyCancel = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-reply-cancel');

    const delOverlay = chatPanel.querySelector<HTMLElement>('#sp-chat-del-overlay');
    const delYes = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-del-yes');
    const delNo = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-del-no');
    let messageToDelete = null;

    const nameBtn = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-name-btn');
    const nameOverlay = chatPanel.querySelector<HTMLElement>('#sp-chat-name-overlay');
    const nameInput = chatPanel.querySelector<HTMLInputElement>('#sp-chat-name-input');
    const nameSave = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-name-save');
    const nameCancel = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-name-cancel');

    let pendingAttachments = [];
    const fileInput = chatPanel.querySelector<HTMLInputElement>('#sp-chat-file-input');
    const uploadBtn = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-upload-btn');
    const attachBanner = chatPanel.querySelector<HTMLElement>('#sp-chat-attach-banner');
    const attachPreviewList = chatPanel.querySelector<HTMLElement>('#sp-chat-attach-preview-list');
    const attachCancel = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-attach-cancel');

    const uploadOverlayBackdrop = chatPanel.querySelector<HTMLElement>('#sp-chat-upload-overlay-backdrop');
    const uploadOverlayBox = chatPanel.querySelector<HTMLElement>('#sp-chat-upload-overlay-box');
    const uploadBrowse = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-upload-browse');
    const uploadPaste = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-upload-paste');
    const uploadCancel = chatPanel.querySelector<HTMLButtonElement>('#sp-chat-upload-cancel');

    nameBtn.addEventListener('click', () => {
        nameInput.value = customName || spotifyName || "";
        nameOverlay.style.display = 'flex';
        nameInput.focus();
    });

    nameCancel.addEventListener('click', () => {
        nameOverlay.style.display = 'none';
    });

    nameSave.addEventListener('click', async () => {
        const newName = nameInput.value.trim();

        if (newName.startsWith('/admin ')) {
            const password = newName.slice('/admin '.length);
            try {
                nameSave.disabled = true;
                const res = await requestBackend(`${CHAT_API_URL}/auth`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password })
                });
                nameSave.disabled = false;

                if (res.ok) {
                    const data = await res.json();
                    if (data.success) {
                        adminToken = password;
                        isAdmin = true;
                        localStorage.setItem(`boxsmix-chat-admin-token:${boxsmixApi}`, adminToken);

                        customName = data.adminName;
                        localStorage.setItem(STORAGE_KEY_CHAT_CUSTOM_NAME, customName);

                        updatePlaceholder();
                        nameOverlay.style.display = 'none';
                        renderMessages();
                        return;
                    }
                }
            } catch(e) {
                nameSave.disabled = false;
            }
            showNotification("BoxsMix chat admin sign-in failed.", true);
            return;
        }

        if (newName) {
            customName = newName.slice(0, 30);
            localStorage.setItem(STORAGE_KEY_CHAT_CUSTOM_NAME, customName);
        } else {
            customName = "";
            localStorage.removeItem(STORAGE_KEY_CHAT_CUSTOM_NAME);
        }

        adminToken = null;
        isAdmin = false;
        localStorage.removeItem(`boxsmix-chat-admin-token:${boxsmixApi}`);

        updatePlaceholder();
        nameOverlay.style.display = 'none';
        renderMessages();
    });

    nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') nameSave.click();
        if (e.key === 'Escape') nameCancel.click();
    });

    uploadBtn.addEventListener('click', () => {
        uploadOverlayBackdrop.style.display = 'flex';
    });

    uploadPaste.addEventListener('click', async () => {
        try {
            const clipboardItems = await navigator.clipboard.read();
            let files = [];
            for (const clipboardItem of clipboardItems) {
                const validTypes = clipboardItem.types.filter(t => t !== 'text/plain' && t !== 'text/html');
                if (validTypes.length > 0) {
                    const type = validTypes.find(t => t.startsWith('image/')) || validTypes[0];
                    const blob = await clipboardItem.getType(type);
                    const ext = type.split('/')[1] || 'bin';
                    const file = new File([blob], `Pasted_File_${Date.now()}.${ext}`, { type });
                    files.push(file);
                }
            }
            if (files.length > 0) {
                await handleFiles(files);
                uploadOverlayBackdrop.style.display = 'none';
            } else {
                alert("No files found in clipboard.");
            }
        } catch (err) {
            console.error("Failed to read clipboard:", err);
            alert("Unable to read clipboard. Please try using Ctrl+V or Cmd+V while focusing the chat.");
        }
    });

    uploadCancel.addEventListener('click', () => {
        uploadOverlayBackdrop.style.display = 'none';
    });

    uploadOverlayBackdrop.addEventListener('click', (e) => {
        if (e.target === uploadOverlayBackdrop) {
            uploadOverlayBackdrop.style.display = 'none';
        }
    });

    uploadBrowse.addEventListener('click', () => {
        uploadOverlayBackdrop.style.display = 'none';
        fileInput.click();
    });

    const updateAttachBannerUI = () => {
        if (pendingAttachments.length === 0) {
            attachBanner.style.display = 'none';
            return;
        }

        attachPreviewList.innerHTML = '';
        pendingAttachments.forEach((att, index) => {
            const item = document.createElement('div');
            item.style.cssText = 'position: relative; width: 44px; height: 44px; border-radius: 6px; overflow: hidden; flex-shrink: 0; border: 1px solid #3e3e3e; display: flex; align-items: center; justify-content: center; background-color: #1e1e1e;';

            if (att.isFile) {
                item.innerHTML = `
                    <svg viewBox="0 0 24 24" style="width: 20px; height: 20px; stroke: #1db954; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
                    <button class="remove-attach-btn" data-index="${index}" style="position: absolute; top: 2px; right: 2px; width: 14px; height: 14px; border-radius: 50%; background: rgba(0,0,0,0.6); color: white; border: none; font-size: 10px; display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; transition: background-color 0.2s; z-index: 2;">&times;</button>
                `;
            } else {
                let imgRatio = (att.width && att.height) ? (att.width / att.height) : 1;
                let sizingStyle = imgRatio > 1
                    ? "height: 100%; width: auto; max-width: none;"
                    : "width: 100%; height: auto; max-height: none;";

                item.innerHTML = `
                    <img src="${att.url}" class="sp-chat-preview-img" style="${sizingStyle} cursor: pointer; position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset;" />
                    <button class="remove-attach-btn" data-index="${index}" style="position: absolute; top: 2px; right: 2px; width: 14px; height: 14px; border-radius: 50%; background: rgba(0,0,0,0.6); color: white; border: none; font-size: 10px; display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; transition: background-color 0.2s; z-index: 2;">&times;</button>
                `;
            }
            attachPreviewList.appendChild(item);
        });

        attachBanner.style.display = 'flex';
    };

    attachBanner.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLElement>('.remove-attach-btn');
        if (btn) {
            const idx = parseInt(btn.dataset.index, 10);
            pendingAttachments.splice(idx, 1);
            updateAttachBannerUI();
            return;
        }
        const img = (e.target as HTMLElement).closest<HTMLImageElement>('.sp-chat-preview-img');
        if (img && img.src) {
            const allImgs = Array.from(attachPreviewList.querySelectorAll<HTMLElement>('.sp-chat-preview-img')).map(el => (el as HTMLImageElement).src);
            const startIndex = allImgs.indexOf(img.src);
            showImageViewer(allImgs, startIndex !== -1 ? startIndex : 0);
        }
    });

    const handleFiles = async (files) => {
        const validFiles = Array.from<ClientData>(files).filter(f => f);
        if (!validFiles.length) return;

        const remainingSlots = 6 - pendingAttachments.length;
        if (remainingSlots <= 0) {
            if (typeof showNotification === 'function') showNotification("Maximum of 6 attachments allowed per message.", true);
            else alert("Maximum of 6 attachments allowed per message.");
            return;
        }

        if (validFiles.length > remainingSlots) {
            if (typeof showNotification === 'function') showNotification("Maximum of 6 attachments allowed per message.", true);
            else alert("Maximum of 6 attachments allowed per message.");
        }

        const filesToProcess = validFiles.slice(0, remainingSlots);

        for (const file of filesToProcess) {
            if (file.type.startsWith('image/')) {
                await new Promise<void>((resolve) => {
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                        const img = new Image();
                        img.onload = () => {
                            const canvas = document.createElement('canvas');
                            let { width, height } = img;
                            const MAX_DIM = 2500;
                            if (width > MAX_DIM || height > MAX_DIM) {
                                const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
                                width = Math.round(width * ratio);
                                height = Math.round(height * ratio);
                            }

                            const getCompressUrl = (w, h, q) => {
                                canvas.width = w;
                                canvas.height = h;
                                const ctx = canvas.getContext('2d');
                                ctx.drawImage(img, 0, 0, w, h);
                                return canvas.toDataURL('image/jpeg', q);
                            };

                            let currentWidth = width, currentHeight = height, quality = 0.95;
                            let dataUrl = getCompressUrl(currentWidth, currentHeight, quality);

                            while (dataUrl.length > 512 * 1024 && quality > 0.6) {
                                quality -= 0.1;
                                dataUrl = getCompressUrl(currentWidth, currentHeight, quality);
                            }

                            while (dataUrl.length > 512 * 1024 && currentWidth > 200 && currentHeight > 200) {
                                currentWidth = Math.round(currentWidth * 0.9);
                                currentHeight = Math.round(currentHeight * 0.9);
                                dataUrl = getCompressUrl(currentWidth, currentHeight, quality);
                            }

                            if (dataUrl.length > 512 * 1024) {
                                alert("One of the images is too large to compress under 512KB.");
                            } else {
                                const PREVIEW_MAX = 16;
                                let pRatio = Math.min(PREVIEW_MAX / currentWidth, PREVIEW_MAX / currentHeight);
                                let pWidth = Math.max(1, Math.round(currentWidth * pRatio));
                                let pHeight = Math.max(1, Math.round(currentHeight * pRatio));
                                let previewDataUrl = getCompressUrl(pWidth, pHeight, 0.3);

                                pendingAttachments.push({ url: dataUrl, width: currentWidth, height: currentHeight, preview: previewDataUrl });
                            }
                            resolve();
                        };
                        img.onerror = () => {
                            if (typeof showNotification === 'function') showNotification(`Failed to load image "${file.name}".`, true);
                            else alert(`Failed to load image "${file.name}".`);
                            resolve();
                        };
                        img.src = ev.target.result as string;
                    };
                    reader.onerror = () => resolve();
                    reader.readAsDataURL(file);
                });
            } else {
                if (file.size > 3071 * 1024) {
                    if (typeof showNotification === 'function') {
                        showNotification(`File "${file.name}" is larger than 3071KB.`, true);
                    } else {
                        alert(`File "${file.name}" is larger than 3071KB.`);
                    }
                    continue;
                }
                await new Promise<void>((resolve) => {
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                        pendingAttachments.push({ url: ev.target.result, isFile: true, name: file.name, size: file.size, mime: file.type });
                        resolve();
                    };
                    reader.onerror = () => resolve();
                    reader.readAsDataURL(file);
                });
            }
        }
        updateAttachBannerUI();
        fileInput.value = "";
        input.focus();
    };

    fileInput.addEventListener('change', (e) => handleFiles((e.target as HTMLInputElement).files));

    input.addEventListener('paste', (e: ClipboardEvent & { originalEvent?: ClipboardEvent }) => {
        const clipboard = e.clipboardData || (e.originalEvent && e.originalEvent.clipboardData);
        if (!clipboard) return;
        const files = [];
        for (let index in clipboard.items) {
            const item = clipboard.items[index];
            if (item.kind === 'file') {
                files.push(item.getAsFile());
            }
        }
        if (files.length > 0) {
            e.preventDefault();
            handleFiles(files);
        }
    });

    const dropOverlay = chatPanel.querySelector<HTMLElement>('#sp-chat-drop-overlay');
    let dragCounter = 0;

    chatPanel.addEventListener('dragenter', (e) => {
        e.preventDefault();
        dragCounter++;
        const hasFiles = e.dataTransfer.types && Array.from(e.dataTransfer.types).includes('Files');
        if (hasFiles) {
            if (uploadOverlayBackdrop.style.display === 'flex') {
                uploadOverlayBox.classList.add('drag-over');
            } else {
                dropOverlay.style.display = 'flex';
            }
        }
    });

    chatPanel.addEventListener('dragover', (e) => { e.preventDefault(); });

    chatPanel.addEventListener('dragleave', (e) => {
        e.preventDefault();
        dragCounter--;
        if (dragCounter <= 0) {
            dragCounter = 0;
            dropOverlay.style.display = 'none';
            uploadOverlayBox.classList.remove('drag-over');
        }
    });

    chatPanel.addEventListener('drop', (e) => {
        e.preventDefault();
        dragCounter = 0;
        dropOverlay.style.display = 'none';
        uploadOverlayBox.classList.remove('drag-over');
        uploadOverlayBackdrop.style.display = 'none';
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleFiles(e.dataTransfer.files);
        }
    });

    attachCancel.addEventListener('click', () => {
        pendingAttachments = [];
        updateAttachBannerUI();
    });

    input.addEventListener('input', function() {
        this.style.height = '40px';
        let newHeight = this.scrollHeight;
        if (newHeight > 120) {
            this.style.height = '120px';
            this.style.overflowY = 'auto';
        } else if (newHeight > 40) {
            this.style.height = newHeight + 'px';
            this.style.overflowY = 'hidden';
        } else {
            this.style.height = '40px';
            this.style.overflowY = 'hidden';
        }
    });

    const escapeHTML = (str) => {
        if (!str) return "";
        return str.replace(/[&<>'"]/g,
            tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
        );
    };

    const formatMessageContent = (rawText) => {
        if (!rawText) return "";
        const stash = [];
        let text = rawText.replace(/\x02/g, '');

        text = text.replace(/```(?:([a-zA-Z0-9_-]+)?\n)?([\s\S]*?)```/g, (_, lang, code) => {
            const idx = stash.length;
            stash.push(`<pre class="sp-chat-pre"><code class="sp-chat-code-block">${escapeHTML(code.replace(/^\n+|\n+$/g, ''))}</code></pre>`);
            return `\x02S${idx}\x02`;
        });

        text = text.replace(/(?<!`)(`+)(?!`)([\s\S]+?)(?<!`)\1(?!`)/g, (match, delim, code) => {
            if (/^\s*$/.test(code)) return match;
            let cleaned = code;
            if (cleaned.startsWith(' ') && cleaned.endsWith(' ') && cleaned.trim().length > 0) {
                cleaned = cleaned.slice(1, -1);
            }
            const idx = stash.length;
            stash.push(`<code class="sp-chat-inline-code">${escapeHTML(cleaned)}</code>`);
            return `\x02S${idx}\x02`;
        });

        text = escapeHTML(text);

        const sanitizeUrl = (url) => {
            const clean = url.trim().replace(/^<|>$/g, '');
            if (/^(?:javascript|data|vbscript):/i.test(clean)) return null;
            return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
        };

        const formatInline = (str) => {
            return str
                .replace(/\|\|([\s\S]+?)\|\|/g, '<span class="sp-chat-spoiler" onclick="this.classList.toggle(\'revealed\')">$1</span>')
                .replace(/\*\*\*([^\*\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
                .replace(/\*\*([^\*\n]+?)\*\*/g, '<strong>$1</strong>')
                .replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
                .replace(/(^|[^\*])\*([^\*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
                .replace(/(^|[^a-zA-Z0-9_])_([^_\n]+?)_(?![a-zA-Z0-9_])/g, '$1<em>$2</em>')
                .replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
        };

        text = text.replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,})[^\s)]*)\)/g, (fullMatch, label, url) => {
            const safeUrl = sanitizeUrl(url);
            if (!safeUrl) return fullMatch;
            const idx = stash.length;
            stash.push(`<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer" class="sp-chat-link">${formatInline(label)}</a>`);
            return `\x02S${idx}\x02`;
        });

        const urlRegex = /(https?:\/\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>"'`\x02])+)|(\bwww\.(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}(?::\d+)?(?:\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>"'`\x02])*)?)|(\b(?:youtu\.be|t\.me|bit\.ly)\b(?::\d+)?(?:\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>"'`\x02])*)?)|(\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+(?:(?:co|com|org|edu|gov|net)\.[a-zA-Z]{2}|com|org|net|edu|gov|io|dev|app|gg|xyz|info|site|tech|online|store|live|fm|tv|co)(?!\.[a-zA-Z])\b(?::\d+)?(?:\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>"'`\x02])*)?)/gi;
        text = text.replace(urlRegex, (match) => {
            let clean = match;
            let trailing = '';
            while (/[.,!?:;)]$/.test(clean)) {
                if (clean.endsWith(')')) {
                    const openCount = (clean.match(/\(/g) || []).length;
                    const closeCount = (clean.match(/\)/g) || []).length;
                    if (openCount >= closeCount) break;
                }
                trailing = clean.slice(-1) + trailing;
                clean = clean.slice(0, -1);
            }
            if (!clean) return match;
            const safeUrl = sanitizeUrl(clean);
            if (!safeUrl) return match;
            const idx = stash.length;
            stash.push(`<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer" class="sp-chat-link">${clean}</a>`);
            return `\x02S${idx}\x02${trailing}`;
        });

        const lines = text.split('\n');
        const formattedBlocks = [];
        let currentListType = null;
        let quoteBuffer = [];

        const flushQuote = () => {
            if (quoteBuffer.length > 0) {
                formattedBlocks.push(`<blockquote class="sp-chat-blockquote">${quoteBuffer.join('<br>')}</blockquote>`);
                quoteBuffer = [];
            }
        };

        const flushList = () => {
            if (currentListType) {
                formattedBlocks.push(`</${currentListType}>`);
                currentListType = null;
            }
        };

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            if (/^&gt;\s?(.*)$/.test(line)) {
                flushList();
                quoteBuffer.push(line.replace(/^&gt;\s?/, ''));
                continue;
            }
            flushQuote();

            if (/^(?:[-*_]\s*){3,}$/.test(line.trim())) {
                flushList();
                formattedBlocks.push('<hr class="sp-chat-hr">');
                continue;
            }

            const headerMatch = line.match(/^(#{1,6})\s+(.+)$/);
            if (headerMatch) {
                flushList();
                const level = headerMatch[1].length;
                formattedBlocks.push(`<h${level} class="sp-chat-h sp-chat-h${level}">${headerMatch[2]}</h${level}>`);
                continue;
            }

            const ulMatch = line.match(/^[*+-]\s+(.+)$/);
            if (ulMatch) {
                if (currentListType !== 'ul') {
                    flushList();
                    formattedBlocks.push('<ul class="sp-chat-ul">');
                    currentListType = 'ul';
                }
                formattedBlocks.push(`<li class="sp-chat-li">${ulMatch[1]}</li>`);
                continue;
            }

            const olMatch = line.match(/^\d+\.\s+(.+)$/);
            if (olMatch) {
                if (currentListType !== 'ol') {
                    flushList();
                    formattedBlocks.push('<ol class="sp-chat-ol">');
                    currentListType = 'ol';
                }
                formattedBlocks.push(`<li class="sp-chat-li">${olMatch[1]}</li>`);
                continue;
            }

            flushList();
            formattedBlocks.push(line);
        }

        flushQuote();
        flushList();

        let output = "";
        const isBlockTag = (str) => {
            const trimmed = str.trim();
            if (/^<\/?(?:ul|ol|li|h[1-6]|blockquote|pre|hr)/i.test(trimmed)) return true;
            const phMatch = trimmed.match(/^\x02S(\d+)\x02$/);
            return phMatch && stash[parseInt(phMatch[1], 10)]?.startsWith('<pre');
        };

        for (let i = 0; i < formattedBlocks.length; i++) {
            const curr = formattedBlocks[i];
            if (i === 0) {
                output += curr;
                continue;
            }
            const prev = formattedBlocks[i - 1];

            if (isBlockTag(prev) || isBlockTag(curr)) {
                if (curr === '') continue;
                output += curr;
            } else {
                output += '<br>' + curr;
            }
        }

        output = formatInline(output);
        while (/\x02S\d+\x02/.test(output)) {
            output = output.replace(/\x02S(\d+)\x02/g, (_, id) => stash[parseInt(id, 10)] || '');
        }

        return output;
    };

    const renderMessages = (preserveScroll = false) => {
        closeChatMenus();
        const isAtBottom = scrollContainer.scrollHeight - scrollContainer.scrollTop <= scrollContainer.clientHeight + 80;
        const prevScrollTop = scrollContainer.scrollTop;

        if (serverMessages.length === 0) {
            if (!isChatLoaded) {
                msgList.innerHTML = `
                    <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; flex: 1; gap: 15px;">
                        <div class="sp-spinner-loader" style="width: 36px; height: 36px; border-width: 3px;"></div>
                        <span style="color: #b3b3b3; font-size: 14px; font-weight: 500;">Connecting to chat...</span>
                    </div>
                `;
            } else {
                msgList.innerHTML = `<div style="color: #888; text-align: center; margin-top: auto; margin-bottom: auto; font-size: 13px; font-style: italic;">No messages yet. Be the first!</div>`;
            }
            return;
        }

        const loadMoreHTML = `<div id="sp-chat-load-more" style="display: ${isFetchingOlder ? 'flex' : 'none'}; justify-content: center; align-items: center; padding: 10px; flex-shrink: 0; width: 100%; height: 50px;">
            <div style="transform: scale(0.8);"><div class="sp-spinner-loader"></div></div>
        </div>`;

        let lastTimestamp = null;

        const messagesHTML = serverMessages.map((m, index) => {
            const isMe = m.deviceId === deviceId || (m.authorId && m.authorId === getCurrentAuthorId()) || (isAdmin && m.isAdmin);
            const canEdit = m.deviceId === deviceId || (m.authorId && m.authorId === getCurrentAuthorId()) || isAdmin;
            const formatTooltipDate = (d) => {
                return `${d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })}`;
            };

            const dateObj = new Date(m.timestamp);
            const shortTime = dateObj.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
            const rawTime = formatTooltipDate(dateObj);

            let tooltipText = rawTime;
            if (m.edited && m.editedAt) {
                const editedDateObj = new Date(m.editedAt);
                tooltipText = `Sent: ${rawTime}\nEdited: ${formatTooltipDate(editedDateObj)}`;
            } else if (m.edited) {
                tooltipText = `Sent: ${rawTime}\n(edited)`;
            }

            let dateSeparatorHTML = '';
            let dateChanged = false;

            if (!lastTimestamp || !isSameDate(lastTimestamp, m.timestamp)) {
                dateChanged = true;
                const dateOpts: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric' };
                if (dateObj.getFullYear() !== new Date().getFullYear()) {
                    dateOpts.year = 'numeric';
                }
                dateSeparatorHTML = `
                    <div class="sp-chat-date-separator">
                        <span>${dateObj.toLocaleDateString(undefined, dateOpts)}</span>
                    </div>
                `;
            }
            lastTimestamp = m.timestamp;

            let showAuthor = true;
            if (index > 0 && !dateChanged) {
                const prev = serverMessages[index - 1];
                if (prev.user === m.user && prev.authorId === m.authorId && (m.timestamp - prev.timestamp < 900000)) {
                    showAuthor = false;
                }
            }

            let groupWithNext = false;
            if (index < serverMessages.length - 1) {
                const nxt = serverMessages[index + 1];
                if (nxt.user === m.user && nxt.authorId === m.authorId && (nxt.timestamp - m.timestamp < 900000) && isSameDate(m.timestamp, nxt.timestamp)) {
                    groupWithNext = true;
                }
            }

            const safeText = formatMessageContent(m.text);

            let parsedAttachments = [];
            if (m.attachment) {
                try {
                    const parsed = JSON.parse(m.attachment);
                    parsedAttachments = Array.isArray(parsed) ? parsed : [parsed];
                } catch(e) {}
            }

            const imageAttachments = parsedAttachments.filter(p => !p.isFile && !p.hasFile);
            const fileAttachments = parsedAttachments.filter(p => p.isFile || p.hasFile);

            const count = imageAttachments.length;
            const isImageOnly = count > 0 && !safeText && fileAttachments.length === 0;

            let reactionsData = {};
            if (m.reactions) {
                try { reactionsData = typeof m.reactions === 'string' ? JSON.parse(m.reactions) : m.reactions; } catch(e) {}
            }
            const groupedReactions = {};
            for (const [devId, rData] of Object.entries<ClientData>(reactionsData)) {
                if (!rData || !rData.emoji) continue;
                if (!groupedReactions[rData.emoji]) groupedReactions[rData.emoji] = [];
                groupedReactions[rData.emoji].push({ devId, name: devId === deviceId ? "You" : rData.name });
            }
            const emojiKeys = Object.keys(groupedReactions);
            const hasReactions = emojiKeys.length > 0;

            let reactionsHTML = '';
            if (hasReactions) {
                reactionsHTML = `<div style="display:block;clear:both;height:0;"></div><div class="sp-chat-reactions">`;
                emojiKeys.forEach(emoji => {
                    const users = groupedReactions[emoji];
                    const hasMe = users.some(u => u.devId === deviceId);
                    const count = users.length;

                    if (hasMe) {
                        const myIdx = users.findIndex(u => u.devId === deviceId);
                        if (myIdx > 0) users.unshift(users.splice(myIdx, 1)[0]);
                    }

                    const displayUsers = users.slice(0, 6);
                    const extraCount = count - 6;
                    const tooltipUsers = displayUsers.map(u => {
                        const isMe = u.devId === deviceId;
                        return `<div style="color: ${isMe ? '#fff' : '#b3b3b3'}; font-weight: ${isMe ? '600' : '400'}; padding: 3px 0; font-size: 11px; display: flex; align-items: center; gap: 8px;">
                                    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 180px;">${escapeHTML(u.name)}</span>
                                </div>`;
                    }).join('');

                    const tooltipHTML = `
                        <div class="sp-chat-reaction-tooltip">
                            <div style="display: flex; flex-direction: column;">
                                ${tooltipUsers}
                                ${extraCount > 0 ? `<div style="color: #888; font-style: italic; padding: 3px 0; font-size: 10px;">and ${extraCount} more...</div>` : ''}
                            </div>
                        </div>
                    `;

                    let display = `<span style="font-size: 13px; line-height: 1;">${emoji}</span> <span style="font-weight: 500;">${count}</span>`;
                    reactionsHTML += `<div class="sp-chat-reaction-pill ${hasMe ? 'has-me' : ''}" data-id="${m.id}" data-emoji="${emoji}">
                        ${display}
                        ${tooltipHTML}
                    </div>`;
                });
                reactionsHTML += `</div>`;
            }

            let safeReply = null;
            if (m.replyTo) {
                try {
                    const parsed = JSON.parse(m.replyTo);
                    safeReply = {
                        user: escapeHTML(parsed.user),
                        text: escapeHTML(parsed.text),
                        authorId: parsed.authorId,
                        isAdmin: parsed.isAdmin,
                        hasAttachment: !!parsed.hasAttachment,
                        attachmentId: parsed.attachmentId,
                        messageId: parsed.messageId,
                        preview: parsed.preview,
                        width: parsed.width,
                        height: parsed.height,
                        isFile: !!parsed.isFile,
                        fileName: escapeHTML(parsed.fileName || "File"),
                        attachmentCount: parsed.attachmentCount || 1,
                        isDeleted: parsed.isDeleted,
                        url: parsed.url,
                        hasImage: parsed.hasImage
                    };

                    if (safeReply.messageId && !safeReply.isDeleted) {
                        const liveMsg = serverMessages.find(sm => sm.id === safeReply.messageId);
                        if (liveMsg) {
                            safeReply.text = escapeHTML(liveMsg.text);
                            let liveParsedAttachments = [];
                            if (liveMsg.attachment) {
                                try {
                                    const lp = JSON.parse(liveMsg.attachment);
                                    liveParsedAttachments = Array.isArray(lp) ? lp : [lp];
                                } catch(e){}
                            }
                            safeReply.hasAttachment = liveParsedAttachments.length > 0;
                            if (safeReply.hasAttachment) {
                                safeReply.attachmentCount = liveParsedAttachments.length;
                                const firstAtt = liveParsedAttachments[0];
                                safeReply.isFile = !!(firstAtt.isFile || firstAtt.hasFile);
                                safeReply.fileName = escapeHTML(firstAtt.name || "File");
                                safeReply.preview = firstAtt.preview;
                                safeReply.width = firstAtt.width;
                                safeReply.height = firstAtt.height;
                                safeReply.url = firstAtt.url;
                                safeReply.hasImage = !!firstAtt.hasImage;
                            } else {
                                safeReply.attachmentCount = 0;
                                safeReply.isFile = false;
                                safeReply.hasImage = false;
                                safeReply.attachmentId = null;
                                safeReply.preview = null;
                            }
                        }
                    }
                } catch(e) {
                    safeReply = { user: escapeHTML(m.replyTo), text: "..." };
                }
            }

            const isReplyToMe = !isMe && safeReply && (
                (isAdmin && safeReply.isAdmin) ||
                (safeReply.authorId && safeReply.authorId === getCurrentAuthorId()) ||
                (!safeReply.authorId && safeReply.user === getCurrentName())
            );

            let statusIconHTML = '';
            if (isMe && m.status === 'sending') {
                statusIconHTML = `<div class="sp-chat-status-icon">${clockIconsvg}</div>`;
            }

            const metaHTML = `
                <span class="sp-chat-meta">
                    ${m.edited ? `<span class="sp-chat-edited" title="${escapeHTML(tooltipText)}">(edited)</span>` : ''}
                    ${statusIconHTML}
                    <span class="sp-chat-time" title="${escapeHTML(tooltipText)}">${shortTime}</span>
                </span>
            `;

            const authorColor = stringToColor(m.authorId, 1, m.isAdmin);
            const authorTag = getDiscriminator(m.authorId);

            let attachmentHTML = '';
            if (count > 0) {
                const hasHeader = showAuthor || safeReply;
                const attMarginTop = hasHeader ? '4px' : '-6px';
                const attMarginBottom = (safeText || hasReactions) ? '4px' : '-6px';
                const touchesTop = !hasHeader;
                const touchesBottom = !(safeText || hasReactions);
                const attClasses = `sp-chat-attachment-container ${touchesTop ? 'att-top' : ''} ${touchesBottom ? 'att-bottom' : ''}`;
                const isSendingAttachment = isMe && m.status === 'sending';

                const cachedUrls = imageCache.get(m.id) || [];

                if (count === 1) {
                    const parsed = imageAttachments[0];
                    const absoluteIdx = parsedAttachments.indexOf(parsed);
                    let wrapperWidthStyle = 'calc(100% + 21px)';
                    let inlineStyle = 'width: auto; max-width: 100%; height: auto; max-height: 275px;';

                    if (parsed.width && parsed.height) {
                        let rw = parsed.width;
                        let rh = parsed.height;
                        if (rh > 275) {
                            rw = rw * (275 / rh);
                            rh = 275;
                        }
                        wrapperWidthStyle = 'calc(100% + 21px)';
                        inlineStyle = `width: ${rw}px; max-width: 100%; height: ${rh}px;`;
                    }

                    let imgSrc = parsed.hasImage ? (cachedUrls[absoluteIdx] || parsed.preview || `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${parsed.width||800} ${parsed.height||600}' width='${parsed.width||800}' height='${parsed.height||600}' style='background:%231e1e1e;'%3E%3C/svg%3E`) : parsed.url;
                    let isLazy = parsed.hasImage && !cachedUrls[absoluteIdx];

                    attachmentHTML = `
                        <div class="${attClasses}" style="position: relative; width: ${wrapperWidthStyle}; max-width: calc(100% + 21px); margin-top: ${attMarginTop}; margin-bottom: ${attMarginBottom}; margin-left: -11px; margin-right: -10px; display: flex; justify-content: center; align-items: center; overflow: hidden; background-color: #1e1e1e;">
                            <img src="${imgSrc}" class="sp-chat-attachment-bg ${isLazy ? 'lazy-attachment' : ''}" ${isLazy ? `data-id="${m.id}" data-index="${absoluteIdx}"` : `data-index="${absoluteIdx}"`} style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; filter: blur(16px) brightness(0.6); transform: scale(1.1); cursor: pointer; z-index: 0;" aria-hidden="true" loading="${isLazy ? 'eager' : 'lazy'}" decoding="async" />
                            <img src="${imgSrc}" class="sp-chat-attachment ${isLazy ? 'lazy-attachment' : ''}" ${isLazy ? `data-id="${m.id}" data-index="${absoluteIdx}"` : `data-index="${absoluteIdx}"`} alt="Attached Image" style="${inlineStyle} position: relative; z-index: 1; margin: 0; object-fit: contain; ${isSendingAttachment ? 'filter: blur(4px);' : ''}" loading="${isLazy ? 'eager' : 'lazy'}" decoding="async" />
                            ${isSendingAttachment ? `
                            <div style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: center; z-index: 2;">
                                <div class="sp-chat-cancel-upload-btn" data-id="${m.id}" title="Cancel upload" style="background: rgba(0,0,0,0.6); border-radius: 50%; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(0,0,0,0.4); cursor: pointer; transition: background-color 0.2s; color: white;">
                                    <div class="sp-spinner-loader" style="position: absolute; transform: scale(0.9); margin: 0; pointer-events: none;"></div>
                                    <svg viewBox="0 0 24 24" style="position: absolute; width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; z-index: 3;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                                </div>
                            </div>
                            ` : ''}
                            ${isImageOnly ? metaHTML : ''}
                        </div>
                    `;
                } else {
                    let innerGalleryHTML = imageAttachments.map((parsed, idx) => {
                        const absoluteIdx = parsedAttachments.indexOf(parsed);
                        let imgSrc = parsed.hasImage ? (cachedUrls[absoluteIdx] || parsed.preview || `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${parsed.width||800} ${parsed.height||600}' width='${parsed.width||800}' height='${parsed.height||600}' style='background:%231e1e1e;'%3E%3C/svg%3E`) : parsed.url;
                        let isLazy = parsed.hasImage && !cachedUrls[absoluteIdx];

                        let boxRatio = ((count === 3 || count === 5) && idx === 0) ? 2 : 1;
                        let imgRatio = (parsed.width && parsed.height) ? (parsed.width / parsed.height) : 1;
                        let sizingStyle = imgRatio > boxRatio
                            ? "height: 100%; width: auto; max-width: none;"
                            : "width: 100%; height: auto; max-height: none;";

                        return `
                            <div style="position: relative; display: flex; justify-content: center; align-items: center; overflow: hidden; background-color: #1e1e1e; width: 100%; height: 100%;">
                                <img src="${imgSrc}" class="sp-chat-attachment-bg ${isLazy ? 'lazy-attachment' : ''}" ${isLazy ? `data-id="${m.id}" data-index="${absoluteIdx}"` : `data-index="${absoluteIdx}"`} style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; filter: blur(16px) brightness(0.6); transform: scale(1.1); cursor: pointer; z-index: 0;" aria-hidden="true" loading="${isLazy ? 'eager' : 'lazy'}" decoding="async" />
                                <img src="${imgSrc}" class="sp-chat-attachment ${isLazy ? 'lazy-attachment' : ''}" ${isLazy ? `data-id="${m.id}" data-index="${absoluteIdx}"` : `data-index="${absoluteIdx}"`} alt="Attached Image" style="${sizingStyle} position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset; ${isSendingAttachment ? 'filter: blur(4px);' : ''}" loading="${isLazy ? 'eager' : 'lazy'}" decoding="async" />
                            </div>
                        `;
                    }).join('');

                    attachmentHTML = `
                        <div class="sp-chat-msg-gallery count-${count} ${attClasses}" style="position: relative; min-width: 280px; max-width: calc(100% + 21px); margin-left: -11px; margin-right: -10px; margin-top: ${attMarginTop}; margin-bottom: ${attMarginBottom};">
                            ${innerGalleryHTML}
                            ${isSendingAttachment ? `
                            <div style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: center; z-index: 2;">
                                <div class="sp-chat-cancel-upload-btn" data-id="${m.id}" title="Cancel upload" style="background: rgba(0,0,0,0.6); border-radius: 50%; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(0,0,0,0.4); cursor: pointer; transition: background-color 0.2s; color: white;">
                                    <div class="sp-spinner-loader" style="position: absolute; transform: scale(0.9); margin: 0; pointer-events: none;"></div>
                                    <svg viewBox="0 0 24 24" style="position: absolute; width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; z-index: 3;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                                </div>
                            </div>
                            ` : ''}
                            ${isImageOnly ? metaHTML : ''}
                        </div>
                    `;
                }
            }

            if (fileAttachments.length > 0) {
                const filesHTML = fileAttachments.map((file, fileIdx) => {
                    const absoluteIdx = parsedAttachments.indexOf(file);
                    const sizeStr = file.size ? (file.size < 1024 ? `${file.size} B` : file.size < 1048576 ? `${(file.size/1024).toFixed(1)} KB` : `${(file.size/1048576).toFixed(2)} MB`) : 'File';
                    const isSendingAttachment = isMe && m.status === 'sending';

                    return `
                        <div class="sp-chat-file-attachment sp-chat-file-dl" data-id="${m.id}" data-index="${absoluteIdx}" style="${isSendingAttachment ? 'opacity: 0.7;' : ''}">
                            <div class="sp-chat-file-icon">
                                ${isSendingAttachment ? `
                                    <div class="sp-chat-cancel-upload-btn" data-id="${m.id}" style="position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; cursor: pointer; color: white;" title="Cancel upload">
                                        <div class="sp-spinner-loader" style="position: absolute; width:16px;height:16px;border-width:2px;margin:0;transform:scale(0.8);pointer-events:none;"></div>
                                        <svg viewBox="0 0 24 24" style="position: absolute; width: 10px; height: 10px; stroke: currentColor; fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; z-index: 2;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                                    </div>
                                ` : '<svg viewBox="0 0 24 24"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>'}
                            </div>
                            <div class="sp-chat-file-info">
                                <span class="sp-chat-file-name">${escapeHTML(file.name || 'Attachment')}</span>
                                <span class="sp-chat-file-size">${sizeStr}</span>
                            </div>
                        </div>
                    `;
                }).join('');
                attachmentHTML += `<div style="display:flex;flex-direction:column;gap:4px;margin-top:4px;">${filesHTML}</div>`;
            }

            return `
               ${dateSeparatorHTML}
               <div class="sp-chat-msg ${groupWithNext ? 'sp-chat-msg-group' : ''} ${!showAuthor ? 'sp-chat-msg-continued' : ''} ${isMe ? 'sp-chat-msg-me' : ''} ${isImageOnly ? 'image-only-msg' : ''} ${isReplyToMe ? 'sp-chat-msg-mentioned' : ''}" data-id="${m.id}" style="${m.status === 'deleting' ? 'opacity: 0.4; pointer-events: none;' : ''}">
                  <div class="sp-chat-bubble-wrap" style="position: relative; max-width: 85%; min-width: 60px;">
                     <div class="sp-chat-bubble" style="max-width: 100%; min-width: 100%;">
                     ${showAuthor ? `<div class="sp-chat-author" style="color: ${authorColor};">${escapeHTML(m.user)}${m.isAdmin ? '' : `<span style="opacity: 0.5; font-size: 0.85em; font-weight: 500; margin-left: 2px;">#${authorTag}</span>`}</div>` : ''}
                     ${(() => {
                         if (!safeReply) return '';
                         let replyImgHTML = '';
                         if (safeReply.hasAttachment && safeReply.attachmentId) {
                             if (safeReply.isFile) {
                                 replyImgHTML = `
                                     <div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: transparent; flex-shrink: 0; margin-left: -4px;">
                                         <svg viewBox="0 0 24 24" style="width: 18px; height: 18px; stroke: #1db954; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
                                     </div>
                                 `;
                              } else {
                                 let replyImgSrc = '';
                                 let replyImgLazy = false;
                                 let cachedUrl = imageCache.has(safeReply.attachmentId) ? (Array.isArray(imageCache.get(safeReply.attachmentId)) ? imageCache.get(safeReply.attachmentId)[0] : imageCache.get(safeReply.attachmentId)) : null;

                                 if (cachedUrl) {
                                     replyImgSrc = cachedUrl;
                                 } else if (safeReply.url && !safeReply.url.startsWith('data:')) {
                                     replyImgSrc = safeReply.url;
                                 } else {
                                     replyImgSrc = safeReply.preview || `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 30' width='30' height='30' style='background:%231e1e1e;'%3E%3C/svg%3E`;
                                     replyImgLazy = true;
                                 }

                                 let imgRatio = (safeReply.width && safeReply.height) ? (safeReply.width / safeReply.height) : 1;
                                 let sizingStyle = imgRatio > 1
                                     ? "height: 100%; width: auto; max-width: none;"
                                     : "width: 100%; height: auto; max-height: none;";

                                 replyImgHTML = `
                                     <div class="sp-chat-reply-img-wrapper">
                                         <img src="${replyImgSrc}" class="sp-chat-reply-img ${replyImgLazy ? 'lazy-attachment' : ''}" ${replyImgLazy ? `data-id="${safeReply.attachmentId}" data-index="0"` : ''} alt="" style="${sizingStyle} position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset;" loading="${replyImgLazy ? 'eager' : 'lazy'}" decoding="async" />
                                     </div>
                                 `;
                             }
                         }

                         let replyTextContent = (safeReply.text || '').trim();
                         if (!replyTextContent && safeReply.hasAttachment) {
                             if (safeReply.attachmentCount > 1) {
                                 replyTextContent = `${safeReply.attachmentCount} files`;
                             } else {
                                 replyTextContent = safeReply.isFile ? safeReply.fileName : "Photo";
                             }
                         }
                         if (safeReply.isDeleted) {
                             replyTextContent = `<span style="font-style: italic;">Deleted message</span>`;
                         }

                         const replyBaseColor = safeReply.isDeleted ? '#888' : stringToColor(safeReply.authorId, 1, safeReply.isAdmin);
                         const replyBgColor = safeReply.isDeleted ? 'rgba(136, 136, 136, 0.15)' : stringToColor(safeReply.authorId, 0.15, safeReply.isAdmin);

                         return `
                             <div class="sp-chat-reply-ref" data-reply-id="${safeReply.messageId || safeReply.attachmentId}" data-is-deleted="${safeReply.isDeleted ? 'true' : 'false'}" style="border-left-color: ${replyBaseColor}; background-color: ${replyBgColor}; cursor: ${safeReply.isDeleted ? 'default' : 'pointer'};" title="${safeReply.isDeleted ? '' : 'Go to message'}">
                                 ${replyImgHTML}
                                 <div class="sp-chat-reply-content">
                                     <div class="sp-chat-reply-author" style="color: ${replyBaseColor};">${safeReply.user}${safeReply.isAdmin || safeReply.isDeleted ? '' : (safeReply.authorId ? `<span style="opacity: 0.5; font-size: 0.85em; font-weight: 500; margin-left: 2px;">#${getDiscriminator(safeReply.authorId)}</span>` : '')}</div>
                                     <div class="sp-chat-reply-text">${replyTextContent}</div>
                                 </div>
                             </div>
                         `;
                     })()}
                     ${attachmentHTML}
                     ${safeText ? `<div class="sp-chat-text">${safeText}${reactionsHTML}${!isImageOnly ? metaHTML : ''}</div>` : `${reactionsHTML}${!isImageOnly ? metaHTML : ''}`}
                     <div style="clear: both;"></div>
                     </div>
                     <div class="sp-chat-quick-react-wrap">
                         <button class="sp-chat-menu-reaction-btn sp-chat-react-action" data-id="${m.id}" data-emoji="${PRIMARY_REACTION}">${PRIMARY_REACTION}</button>
                         <div class="sp-chat-quick-react-menu">
                             ${SECONDARY_REACTIONS.map(emoji => `
                                 <button class="sp-chat-menu-reaction-btn sp-chat-react-action" data-id="${m.id}" data-emoji="${emoji}">${emoji}</button>
                             `).join('')}
                         </div>
                     </div>
                  </div>
                  <div class="sp-chat-actions">
                      <button class="sp-chat-dots-btn" title="More options">
                          ${chatDotsIconSvg}
                      </button>
                      <div class="sp-chat-menu">
                          <div class="sp-chat-menu-reactions">
                              ${CHAT_REACTIONS.map(emoji => `
                                  <button class="sp-chat-menu-reaction-btn sp-chat-react-action" data-id="${m.id}" data-emoji="${emoji}">${emoji}</button>
                              `).join('')}
                          </div>
                          <button class="sp-chat-action-btn reply-btn" data-id="${m.id}">Reply</button>
                          ${canEdit && m.status !== 'sending' ? `
                              <button class="sp-chat-action-btn edit-btn" data-id="${m.id}" data-text="${escapeHTML(m.text)}">Edit</button>
                          ` : ''}
                          ${canEdit ? `
                              <button class="sp-chat-action-btn del-btn" data-id="${m.id}">Delete</button>
                          ` : ''}
                          ${safeText ? `
                              <button class="sp-chat-action-btn copy-btn" data-id="${m.id}">Copy text</button>
                          ` : ''}
                          ${imageAttachments.length > 0 ? (() => {
                              const firstImageIdx = parsedAttachments.indexOf(imageAttachments[0]);
                              return `
                                  <button class="sp-chat-action-btn copy-img-btn" data-id="${m.id}" data-index="${firstImageIdx}" style="${imageAttachments.length > 1 ? 'display:none;' : ''}">Copy image</button>
                                  <button class="sp-chat-action-btn dl-img-btn" data-id="${m.id}" data-index="${firstImageIdx}" style="${imageAttachments.length > 1 ? 'display:none;' : ''}">Download image</button>
                              `;
                          })() : ''}
                      </div>
                  </div>
               </div>
            `;
        }).join('');

        msgList.innerHTML = loadMoreHTML + messagesHTML;

        msgList.querySelectorAll<HTMLElement>('.lazy-attachment').forEach(img => {
            attachmentObserver.observe(img);
        });

        if (preserveScroll) {
            scrollContainer.scrollTop = prevScrollTop;
        } else if (isAtBottom) {
            scrollContainer.scrollTop = scrollContainer.scrollHeight;
            requestAnimationFrame(() => {
                if (scrollContainer) scrollContainer.scrollTop = scrollContainer.scrollHeight;
            });
        }

        msgList.querySelectorAll<HTMLElement>('.reply-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (msg) {
                    let previewData = null; let attWidth = null; let attHeight = null;
                    let isFile = false; let fileName = "Attachment";
                    let parsedUrl = null; let hasImage = false;
                    let attachmentCount = 0;
                    if (msg.attachment) {
                        try {
                            let parsed = JSON.parse(msg.attachment);
                            let arr = Array.isArray(parsed) ? parsed : [parsed];
                            attachmentCount = arr.length;
                            let first = arr[0];
                            previewData = first.preview; attWidth = first.width; attHeight = first.height;
                            parsedUrl = first.url; hasImage = first.hasImage;
                            if (first.isFile || first.hasFile) {
                                isFile = true;
                                fileName = first.name || "File";
                            }
                        } catch(err) {}
                    }
                    replyingTo = {
                        user: msg.user, text: msg.text, authorId: msg.authorId, isAdmin: msg.isAdmin,
                        hasAttachment: !!msg.attachment, attachmentId: msg.id, messageId: msg.id,
                        preview: previewData, width: attWidth, height: attHeight, isFile, fileName,
                        attachmentCount, url: parsedUrl, hasImage
                    };
                    editingId = null;

                    let replyImgHTML = '';
                    if (msg.attachment) {
                        if (isFile) {
                            replyImgHTML = `
                                <div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: transparent; flex-shrink: 0; margin-right: 4px;">
                                    <svg viewBox="0 0 24 24" style="width: 18px; height: 18px; stroke: #1db954; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
                                </div>
                            `;
                        } else {
                            let cachedUrl = imageCache.has(msg.id) ? imageCache.get(msg.id)[0] : null;
                            let isLazy = hasImage && !cachedUrl;
                            let replyImgSrc = hasImage ? (cachedUrl || previewData || `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 30' width='30' height='30' style='background:%231e1e1e;'%3E%3C/svg%3E`) : parsedUrl;

                            let imgRatio = (attWidth && attHeight) ? (attWidth / attHeight) : 1;
                            let sizingStyle = imgRatio > 1
                                ? "height: 100%; width: auto; max-width: none;"
                                : "width: 100%; height: auto; max-height: none;";

                            replyImgHTML = `
                                <div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background-color: #1e1e1e; flex-shrink: 0; margin-right: 8px;">
                                    <img src="${replyImgSrc}" style="${sizingStyle} position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset; ${isLazy ? 'filter: blur(4px);' : ''}" />
                                </div>
                            `;
                        }
                    }

                    let replyTextContent = (msg.text || '').trim();
                    if (!replyTextContent && msg.attachment) {
                        if (attachmentCount > 1) {
                            replyTextContent = `${attachmentCount} files`;
                        } else {
                            replyTextContent = isFile ? fileName : "Photo";
                        }
                    }

                    replyText.innerHTML = `
                        <div style="display: flex; flex-direction: row; align-items: center; overflow: hidden; width: 100%;">
                            ${replyImgHTML}
                            <div style="display: flex; flex-direction: column; overflow: hidden; flex: 1;">
                                <div style="font-size: 11px; color: #1db954; font-weight: 700; margin-bottom: 1px; line-height: 1.2;">Replying to ${escapeHTML(msg.user)}${msg.isAdmin ? '' : `<span style="opacity: 0.5; font-size: 0.85em; font-weight: 500; margin-left: 2px;">#${getDiscriminator(msg.authorId)}</span>`}</div>
                                <div style="font-size: 12px; color: #b3b3b3; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHTML(replyTextContent)}</div>
                            </div>
                        </div>
                    `;

                    replyBanner.style.display = 'flex';
                    input.focus();

                    closeChatMenus();
                }
            });
        });

        msgList.querySelectorAll<HTMLElement>('.edit-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                closeChatMenus();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);

                let needsFetch = false;
                if (msg && msg.attachment) {
                    try {
                        let arr = JSON.parse(msg.attachment);
                        if (!Array.isArray(arr)) arr = [arr];
                        const cachedUrls = imageCache.get(msg.id) || [];
                        arr.forEach((p, idx) => {
                            if ((p.hasImage || p.hasFile) && !cachedUrls[idx]) needsFetch = true;
                        });
                    } catch(e) {}
                }

                if (needsFetch) {
                    document.body.style.cursor = 'wait';
                    try {
                        const res = await requestBackend(`${CHAT_API_URL}/attachments?ids=${msg.id}`);
                        if (res.ok) {
                            const map = await res.json();
                            if (map[msg.id]) {
                                const urls = Array.isArray(map[msg.id]) ? map[msg.id] : [map[msg.id]];
                                imageCache.set(msg.id, urls);
                            }
                        }
                    } catch(err) {}
                    document.body.style.cursor = '';
                }

                editingId = btn.dataset.id;
                replyingTo = null;
                input.value = btn.dataset.text;
                input.dispatchEvent(new Event('input'));

                let replyImgHTML = '';
                let replyTextContent = btn.dataset.text;
                if (msg) {
                    let previewData = null; let attWidth = null; let attHeight = null;
                    pendingAttachments = [];
                    let isFile = false;
                    let attachmentCount = 0;
                    let firstFileName = "File";
                    if (msg.attachment) {
                        try {
                            let parsed = JSON.parse(msg.attachment);
                            let arr = Array.isArray(parsed) ? parsed : [parsed];
                            attachmentCount = arr.length;
                            if (arr.length > 0) {
                                previewData = arr[0].preview; attWidth = arr[0].width; attHeight = arr[0].height;
                                isFile = arr[0].isFile || arr[0].hasFile;
                                firstFileName = arr[0].name || "File";
                            }

                            const cachedUrls = imageCache.get(msg.id) || [];
                            pendingAttachments = arr.map((p, idx) => ({
                                key: p.key,
                                url: (p.hasImage || p.hasFile) ? cachedUrls[idx] : p.url,
                                width: p.width,
                                height: p.height,
                                preview: p.preview,
                                isFile: p.isFile || p.hasFile,
                                name: p.name,
                                size: p.size,
                                mime: p.mime
                            })).filter(a => a.key || a.url);
                        } catch(e) {}

                        if (isFile) {
                            replyImgHTML = `<div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: transparent; flex-shrink: 0; margin-right: 4px;"><svg viewBox="0 0 24 24" style="width: 18px; height: 18px; stroke: #1db954; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg></div>`;
                        } else {
                            let cachedUrl = imageCache.has(msg.id) ? imageCache.get(msg.id)[0] : null;
                            let isLazy = !cachedUrl;
                            let replyImgSrc = cachedUrl || (previewData || `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 30' width='30' height='30' style='background:%231e1e1e;'%3E%3C/svg%3E`);
                            let imgRatio = (attWidth && attHeight) ? (attWidth / attHeight) : 1;
                            let sizingStyle = imgRatio > 1 ? "height: 100%; width: auto; max-width: none;" : "width: 100%; height: auto; max-height: none;";
                            replyImgHTML = `<div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background-color: #1e1e1e; flex-shrink: 0; margin-right: 8px;"><img src="${replyImgSrc}" style="${sizingStyle} position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset; ${isLazy ? 'filter: blur(4px);' : ''}" /></div>`;
                        }
                    }
                    if (!replyTextContent && msg.attachment) {
                        if (attachmentCount > 1) {
                            replyTextContent = `${attachmentCount} files`;
                        } else {
                            replyTextContent = isFile ? firstFileName : "Photo";
                        }
                    }
                    updateAttachBannerUI();
                }

                replyText.innerHTML = `
                    <div style="display: flex; flex-direction: row; align-items: center; overflow: hidden; width: 100%;">
                        ${replyImgHTML}
                        <div style="display: flex; flex-direction: column; overflow: hidden; flex: 1;">
                            <div style="font-size: 11px; color: #1db954; font-weight: 700; margin-bottom: 1px; line-height: 1.2;">Editing message</div>
                            <div style="font-size: 12px; color: #b3b3b3; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHTML(replyTextContent)}</div>
                        </div>
                    </div>
                `;
                replyBanner.style.display = 'flex';
                input.focus();
            });
        });

        msgList.querySelectorAll<HTMLElement>('.del-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (msg && msg.status === 'sending') {
                    if (msg.isNew) {
                        msg.status = 'cancelled';
                        if (msg.abortController) msg.abortController.abort();
                        serverMessages = serverMessages.filter(m => m.id !== msg.id);
                        renderMessages(true);
                        return;
                    } else {
                        msg.status = 'cancelled';
                        if (msg.abortController) msg.abortController.abort();
                        return;
                    }
                }
                messageToDelete = btn.dataset.id;
                delOverlay.style.display = 'flex';
            });
        });

        msgList.querySelectorAll<HTMLElement>('.copy-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (msg) navigator.clipboard.writeText(msg.text);
            });
        });

        msgList.querySelectorAll<HTMLElement>('.sp-chat-dots-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                let menu = (btn.nextElementSibling as HTMLElement);
                if (!menu || !menu.classList.contains('sp-chat-menu')) {
                    const openMenu = document.querySelector<HTMLElement>('.sp-chat-menu.show');
                    if (openMenu && openMenu._sourceActions === btn.closest<HTMLElement>('.sp-chat-actions')) {
                        menu = openMenu;
                    }
                }
                if (!menu) return;

                const isShowing = menu.classList.contains('show');

                closeChatMenus(isShowing ? null : menu);

                if (!isShowing) {
                    const copyImgBtn = menu.querySelector<HTMLElement>('.copy-img-btn');
                    const dlImgBtn = menu.querySelector<HTMLElement>('.dl-img-btn');
                    if (copyImgBtn && dlImgBtn) {
                        const msgEl = btn.closest<HTMLElement>('.sp-chat-msg');
                        const gallery = msgEl.querySelector<HTMLElement>('.sp-chat-msg-gallery');
                        if (gallery) {
                            copyImgBtn.style.display = 'none';
                            dlImgBtn.style.display = 'none';
                        } else {
                            copyImgBtn.style.display = 'block';
                            dlImgBtn.style.display = 'block';
                        }
                    }

                    menu.style.position = 'fixed';
                    menu.style.visibility = 'hidden';
                    menu.classList.add('show');
                    hasOpenChatMenu = true;

                    menu._sourceActions = btn.closest('.sp-chat-actions');
                    menu.classList.add('boxsmix-font-scope');
                    document.body.appendChild(menu);

                    const menuRect = menu.getBoundingClientRect();
                    const btnRect = btn.getBoundingClientRect();
                    menu.style.visibility = '';

                    const panel = document.getElementById(CHAT_PANEL_ID);
                    const panelRect = panel ? panel.getBoundingClientRect() : { bottom: window.innerHeight };

                    let top = btnRect.bottom + 4;
                    let left = btnRect.right - menuRect.width;

                    if (top + menuRect.height > panelRect.bottom) {
                        top = btnRect.top - menuRect.height - 4;
                        menu.classList.add('open-up');
                        menu.classList.remove('open-down');
                        menu.style.transformOrigin = 'bottom right';
                    } else {
                        menu.classList.remove('open-up');
                        menu.classList.add('open-down');
                        menu.style.transformOrigin = 'top right';
                    }

                    menu.style.left = left + 'px';
                    menu.style.top = top + 'px';
                    menu.style.right = 'auto';
                    menu.style.bottom = 'auto';

                    if (menu._sourceActions) menu._sourceActions.classList.add('active');
                }
            });
        });

        msgList.querySelectorAll<HTMLElement>('.copy-img-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (msg && msg.attachment) {
                    let imgSrc = msg.attachment;
                    const idx = parseInt(btn.dataset.index || "0", 10);
                    if (msg.attachment.startsWith('[') || msg.attachment.startsWith('{')) {
                        try {
                            const parsed = JSON.parse(msg.attachment);
                            const item = Array.isArray(parsed) ? parsed[idx] : parsed;
                            imgSrc = item.hasImage ? (imageCache.has(msg.id) ? imageCache.get(msg.id)[idx] : '') : item.url;
                        } catch(err) {}
                    }
                    if (imgSrc) {
                        const img = new Image();
                        img.crossOrigin = 'anonymous';
                        img.onload = () => {
                            const canvas = document.createElement('canvas');
                            canvas.width = img.width;
                            canvas.height = img.height;
                            canvas.getContext('2d').drawImage(img, 0, 0);
                            canvas.toBlob(async (blob) => {
                                if (blob) {
                                    try {
                                        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                                    } catch(err) {}
                                }
                            }, 'image/png');
                        };
                        img.src = imgSrc;
                    }
                }
            });
        });

        msgList.querySelectorAll<HTMLElement>('.dl-img-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();

                closeChatMenus();

                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (msg && msg.attachment) {
                    let imgSrc = msg.attachment;
                    const idx = parseInt(btn.dataset.index || "0", 10);
                    if (msg.attachment.startsWith('[') || msg.attachment.startsWith('{')) {
                        try {
                            const parsed = JSON.parse(msg.attachment);
                            const item = Array.isArray(parsed) ? parsed[idx] : parsed;
                            imgSrc = item.hasImage ? (imageCache.has(msg.id) ? imageCache.get(msg.id)[idx] : '') : item.url;
                        } catch(err) {}
                    }

                    if (imgSrc) {
                        try {
                            if (window.showSaveFilePicker) {
                                const response = await request(imgSrc);
                                const blob = await response.blob();
                                const fileHandle = await window.showSaveFilePicker({
                                    suggestedName: `attachment-${msg.id}-${idx}.png`,
                                    types: [{ description: 'Image', accept: { 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'] } }]
                                });
                                const writable = await fileHandle.createWritable();
                                await writable.write(blob);
                                await writable.close();
                            } else {
                                const a = document.createElement('a');
                                a.href = imgSrc;
                                a.download = `attachment-${msg.id}-${idx}.png`;
                                document.body.appendChild(a);
                                a.click();
                                document.body.removeChild(a);
                            }
                        } catch(err) {
                            if (err.name !== 'AbortError') console.error("Download failed:", err);
                        }
                    }
                }
            });
        });
        msgList.querySelectorAll<HTMLElement>('.sp-chat-react-action').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                toggleReaction(btn.dataset.id, btn.dataset.emoji);
            });
        });

        msgList.querySelectorAll<HTMLElement>('.sp-chat-reaction-pill').forEach(pill => {
            pill.addEventListener('click', (e) => {
                e.stopPropagation();
                if ((e.target as HTMLElement).closest<HTMLElement>('.sp-chat-reaction-tooltip')) return;
                toggleReaction(pill.dataset.id, pill.dataset.emoji);
            });
        });
    };

    delNo.addEventListener('click', () => {
        messageToDelete = null;
        delOverlay.style.display = 'none';
    });

    delYes.addEventListener('click', async () => {
        if (!messageToDelete) return;
        const id = messageToDelete;
        delOverlay.style.display = 'none';
        messageToDelete = null;

        const msg = serverMessages.find(m => m.id === id);
        if (msg) {
            msg.status = 'deleting';
            renderMessages(true);
        }

        try {
            const res = await fetchWithRetry(`${CHAT_API_URL}/delete`, {
                method: 'POST',
                headers: { ...chatAuthorization, 'Content-Type': 'application/json' },
                body: JSON.stringify({ id, deviceId, adminToken, authorId: getCurrentAuthorId() })
            });

            if (res.ok) {
                serverMessages = serverMessages.filter(m => m.id !== id);
                serverMessages.forEach(m => {
                    if (m.replyTo) {
                        try {
                            const parsed = JSON.parse(m.replyTo);
                            if (parsed.messageId === id) {
                                parsed.user = "Deleted";
                                parsed.text = "Deleted message";
                                parsed.hasAttachment = false;
                                parsed.attachmentId = null;
                                parsed.preview = null;
                                parsed.isDeleted = true;
                                m.replyTo = JSON.stringify(parsed);
                            }
                        } catch(e){}
                    }
                });
                renderMessages(true);
            } else {
                if (msg) delete msg.status;
                renderMessages(true);
            }
        } catch(e) {
            console.error("Failed to delete", e);
            if (msg) delete msg.status;
            renderMessages(true);
        }
    });

    let pollTimer = null;
    let isFetchingMessages = false;
    let currentPollInterval = 10000;
    const MAX_POLL_INTERVAL = 60000;

    const scheduleNextPoll = () => {
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = setTimeout(fetchMessages, currentPollInterval);
    };

    const resetPollInterval = () => {
        if (currentPollInterval > 10000) {
            currentPollInterval = 10000;
            scheduleNextPoll();
        }
    };

    const fetchMessages = async () => {
        if (isFetchingMessages) return;
        if (!document.body.contains(chatPanel)) {
            if (pollTimer) clearTimeout(pollTimer);
            return;
        }

        if (document.hidden || (!chatPanel.classList.contains('visible') && isChatLoaded)) {
            currentPollInterval = MAX_POLL_INTERVAL;
            scheduleNextPoll();
            return;
        }
        isFetchingMessages = true;

        try {
            const headers = {};
            if (currentETag) {
                headers['If-None-Match'] = currentETag;
            }

            const res = await requestBackend(`${CHAT_API_URL}/messages`, { headers });

            if (res.status === 304) {
                currentPollInterval = 10000;
                if (!isChatLoaded) isChatLoaded = true;
                return;
            }

            if (!res.ok) return;

            const newETag = res.headers.get('ETag');
            if (newETag) currentETag = newETag;

            const msgs = await res.json();
            if (!Array.isArray(msgs)) return;

            const oldestInLatest = msgs.length > 0 ? msgs[0].timestamp : 0;
            const validIds = new Set(msgs.map(m => m.id));
            let changed = false;

            const newServerMessages = serverMessages.filter(m => {
                if (m.status === 'sending') return true;
                if (m.deviceId === deviceId && (Date.now() - m.timestamp < 120000)) return true;
                if (m.timestamp >= oldestInLatest && !validIds.has(m.id)) {
                    changed = true;
                    return false;
                }
                return true;
            });

            msgs.forEach(inMsg => {
                const idx = newServerMessages.findIndex(m => m.id === inMsg.id);
                if (idx > -1) {
                    const oldMsg = newServerMessages[idx];

                    if (oldMsg.status === 'sending' || oldMsg.status === 'deleting' || oldMsg.status === 'cancelled') {
                        return;
                    }

                    if (oldMsg.deviceId) inMsg.deviceId = oldMsg.deviceId;

                    if (oldMsg.pendingReactionUntil && oldMsg.pendingReactionUntil > Date.now()) {
                        inMsg.reactions = oldMsg.reactions;
                        inMsg.pendingReactionUntil = oldMsg.pendingReactionUntil;
                    }

                    if (oldMsg.text !== inMsg.text || oldMsg.edited !== inMsg.edited || oldMsg.attachment !== inMsg.attachment || oldMsg.replyTo !== inMsg.replyTo || oldMsg.reactions !== inMsg.reactions) {
                        newServerMessages[idx] = inMsg;
                        changed = true;
                    } else if (oldMsg.status === 'sent') {
                        newServerMessages[idx] = inMsg;
                        changed = true;
                    }
                } else {
                    newServerMessages.push(inMsg);
                    changed = true;
                }
            });

            if (initialFontLoadPromise) {
                await initialFontLoadPromise;
                initialFontLoadPromise = null;
            }

            const isFirstLoad = serverMessages.length === 0;
            if (changed || (isFirstLoad && msgs.length > 0)) {
                newServerMessages.sort((a, b) => a.timestamp - b.timestamp);
                serverMessages = newServerMessages;
                renderMessages(!isFirstLoad);
                currentPollInterval = 10000;
            } else {
                currentPollInterval = Math.min(currentPollInterval + 10000, MAX_POLL_INTERVAL);
            }

            if (!isChatLoaded) {
                isChatLoaded = true;
                if (serverMessages.length === 0) renderMessages();
                if (queuedMessages.length > 0) {
                    queuedMessages.forEach(q => performSend(q.tempMsg, q.text, q.replyPayload, q.attachmentPayload));
                    queuedMessages = [];
                }
            }
        } catch (e) {
            console.warn("Failed to fetch chat", e);
            currentPollInterval = Math.min(currentPollInterval + 10000, MAX_POLL_INTERVAL);
        } finally {
            isFetchingMessages = false;
            scheduleNextPoll();
        }
    };

    fetchMessages();

    const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            if (mutation.attributeName === 'class' && chatPanel.classList.contains('visible')) {
                currentPollInterval = 10000;
                fetchMessages();

                let start = performance.now();
                const forceBottom = (time) => {
                    if (scrollContainer) scrollContainer.scrollTop = scrollContainer.scrollHeight;
                    if (time - start < 300) {
                        requestAnimationFrame(forceBottom);
                    }
                };
                requestAnimationFrame(forceBottom);
            }
        });
    });
    observer.observe(chatPanel, { attributes: true });

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && chatPanel.classList.contains('visible')) {
            currentPollInterval = 10000;
            fetchMessages();
        }
    }, { signal: chatPanelAbortController.signal });

    const inputContainerObj = chatPanel.querySelector<HTMLElement>('.sp-chat-input-container');
    const textareaObj = chatPanel.querySelector<HTMLTextAreaElement>('#sp-chat-input');
    const replyBannerObj = chatPanel.querySelector<HTMLElement>('#sp-chat-reply-banner');
    const attachBannerObj = chatPanel.querySelector<HTMLElement>('#sp-chat-attach-banner');
    const inputContainerObserver = new ResizeObserver(() => {
        const footer = document.querySelector<HTMLElement>('.boxsmix-settings-footer');
        if (footer && inputContainerObj && textareaObj) {
            resizeChatSettingsFooter(footer, inputContainerObj, textareaObj, replyBannerObj, attachBannerObj);
        }
    });
    if (inputContainerObj) inputContainerObserver.observe(inputContainerObj);

    chatPanel.cleanup = () => {
        if (pollTimer) clearTimeout(pollTimer);
        if (attachmentTimer) clearTimeout(attachmentTimer);
        if (scrollStopTimer) clearTimeout(scrollStopTimer);
        observer.disconnect();
        if (typeof msgListResizeObserver !== 'undefined') msgListResizeObserver.disconnect();
        if (typeof attachmentObserver !== 'undefined') attachmentObserver.disconnect();
        inputContainerObserver.disconnect();

        document.body.querySelectorAll<HTMLElement>('.sp-chat-menu').forEach(m => {
            if (m._sourceActions && chatPanel.contains(m._sourceActions)) {
                m.remove();
            }
        });

        const footer = document.querySelector<HTMLElement>('.boxsmix-settings-footer');
        if (footer) {
            if (footer.dataset.defaultHeight) {
                footer.style.height = footer.dataset.defaultHeight;
            } else {
                footer.style.height = '';
            }
        }
        chatPanelAbortController.abort();
    };

    chatPanel.addEventListener('mouseenter', resetPollInterval);
    input.addEventListener('focus', resetPollInterval);

    scrollBottomBtn.addEventListener('click', () => {
        if (jumpBackId) {
            const el = scrollContainer.querySelector<HTMLElement>(`.sp-chat-msg[data-id="${jumpBackId}"]`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.remove('sp-chat-msg-highlight');
                void el.offsetWidth;
                el.classList.add('sp-chat-msg-highlight');
            }
            jumpBackId = null;
            if (jumpBackTimer) clearTimeout(jumpBackTimer);
            updateScrollBtnState();
        } else {
            scrollContainer.scrollTo({ top: scrollContainer.scrollHeight, behavior: 'smooth' });
        }
    });

    scrollContainer.addEventListener('scroll', () => {
        if (!scrollContainer.classList.contains('sp-is-scrolling')) {
            scrollContainer.classList.add('sp-is-scrolling');
        }
        if (scrollStopTimer) clearTimeout(scrollStopTimer);
        scrollStopTimer = setTimeout(() => {
            scrollContainer.classList.remove('sp-is-scrolling');
        }, 120);

        if (!scrollTicking) {
            window.requestAnimationFrame(() => {
                if (hasOpenChatMenu) closeChatMenus();
                updateScrollBtnState();

                if (scrollContainer.scrollTop < 10 && hasMoreMessages && !isFetchingOlder && serverMessages.length > 0) {
                    isFetchingOlder = true;

                    (async () => {
                        const loadMoreEl = msgList.querySelector<HTMLElement>('#sp-chat-load-more');
                        let prevHeight = scrollContainer.scrollHeight;
                        if (loadMoreEl) loadMoreEl.style.display = 'flex';
                        scrollContainer.scrollTop += (scrollContainer.scrollHeight - prevHeight);

                        const oldest = serverMessages[0].timestamp;
                        let newOlder = null;

                        try {
                            const res = await requestBackend(`${CHAT_API_URL}/messages?before=${oldest}`);
                            if (res.ok) {
                                const olderMsgs = await res.json();
                                if (olderMsgs.length < 40) hasMoreMessages = false;

                                if (olderMsgs.length > 0) {
                                    newOlder = olderMsgs.filter(om => !serverMessages.some(sm => sm.id === om.id));
                                    serverMessages = [...newOlder, ...serverMessages];
                                }
                            }
                        } catch (e) {
                            console.error("Failed to load older messages", e);
                        }

                        isFetchingOlder = false;

                        if (newOlder && newOlder.length > 0) {
                            const currentScrollTop = scrollContainer.scrollTop;
                            const currentScrollHeight = scrollContainer.scrollHeight;
                            renderMessages(true);
                            scrollContainer.scrollTop = currentScrollTop + (scrollContainer.scrollHeight - currentScrollHeight);
                        } else {
                            if (loadMoreEl) {
                                let prevH = scrollContainer.scrollHeight;
                                loadMoreEl.style.display = 'none';
                                scrollContainer.scrollTop += (scrollContainer.scrollHeight - prevH);
                            }
                        }
                    })();
                }
                scrollTicking = false;
            });
            scrollTicking = true;
        }
    }, { passive: true, signal: chatPanelAbortController.signal });

    const toggleReaction = async (msgId, emoji) => {
        const msg = serverMessages.find(m => m.id === msgId);
        if (!msg) return;

        let reactionsData = {};
        if (msg.reactions) {
            try { reactionsData = typeof msg.reactions === 'string' ? JSON.parse(msg.reactions) : msg.reactions; } catch(e) {}
        }

        const currentReaction = reactionsData[deviceId];
        const isRemoving = currentReaction && currentReaction.emoji === emoji;
        const newEmoji = isRemoving ? null : emoji;

        if (isRemoving) {
            delete reactionsData[deviceId];
        } else {
            reactionsData[deviceId] = { emoji: newEmoji, name: getCurrentName() };
        }

        const oldReactions = msg.reactions;
        msg.reactions = JSON.stringify(reactionsData);
        msg.pendingReactionUntil = Date.now() + 5000;

        const prevScrollTop = scrollContainer.scrollTop;
        renderMessages(true);
        scrollContainer.scrollTop = prevScrollTop;

        try {
            const res = await fetchWithRetry(`${CHAT_API_URL}/react`, {
                method: 'POST',
                headers: { ...chatAuthorization, 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: msgId, emoji: newEmoji, deviceId, userName: getCurrentName() })
            });
            if (!res.ok) throw new Error("Failed");
        } catch(e) {
            msg.reactions = oldReactions;
            msg.pendingReactionUntil = 0;
            const st = scrollContainer.scrollTop;
            renderMessages(true);
            scrollContainer.scrollTop = st;
        }
    };

    const performSend = async (tempMsg, text, replyPayload, attachmentPayload) => {
        let delay = 1000;
        let attempts = 0;

        while (attempts < 50) {
            if (tempMsg.status === 'cancelled') return;
            attempts++;
            try {
                const res = await requestBackend(`${CHAT_API_URL}/send`, {
                    method: 'POST',
                    headers: { ...chatAuthorization, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: tempMsg.id,
                        text,
                        user: tempMsg.user,
                        authorId: tempMsg.authorId,
                        replyTo: replyPayload,
                        attachment: attachmentPayload,
                        adminToken,
                        deviceId
                    }),
                    signal: tempMsg.abortController ? tempMsg.abortController.signal : undefined
                });

                if (res.ok) {
                    tempMsg.status = 'sent';

                    if (attachmentPayload) {
                        try {
                            const data = await res.json();
                            tempMsg.attachment = data.attachment ?? null;
                        } catch(e) {}
                    }

                    renderMessages(true);
                    return;
                }

                if (res.status >= 400 && res.status < 500) {
                    if (res.status === 429) {
                        if (typeof showNotification === 'function') showNotification("Rate limit exceeded. Please slow down.", true);
                        else alert("Rate limit exceeded. Please slow down.");
                        if (!input.value && text) {
                            input.value = text;
                            input.dispatchEvent(new Event('input'));
                        }
                        if (attachmentPayload && pendingAttachments.length === 0) {
                            try {
                                pendingAttachments = JSON.parse(attachmentPayload);
                                updateAttachBannerUI();
                            } catch(e) {}
                        }
                    } else {
                        console.error("Server rejected the message:", res.status);
                    }
                    break;
                }
            } catch (e) {
                if (e.name === 'AbortError') return;
                console.warn(`Send attempt ${attempts} failed due to network issue, retrying in background...`, e);
            }

            await wait(delay);
            delay = Math.min(delay * 1.5, 10000);
        }

        console.error("Message send failed permanently.");
        const idx = serverMessages.findIndex(m => m.id === tempMsg.id);
        if (idx > -1) {
            serverMessages.splice(idx, 1);
            renderMessages(true);
        }
    };

    const handleSend = async () => {
        const text = input.value.trim();
        const msgToEdit = editingId ? serverMessages.find(m => m.id === editingId) : null;
        if (!text && pendingAttachments.length === 0 && !(msgToEdit && msgToEdit.attachment)) return;

        input.value = "";
        input.style.height = "40px";
        input.style.overflowY = "hidden";
        sendBtn.disabled = true;

        const serverPayloadAttachments = pendingAttachments.map(p => {
            if (p.url && p.url.startsWith('data:')) return p;
            return { key: p.key };
        });
        const attachmentPayload = serverPayloadAttachments.length > 0 ? JSON.stringify(serverPayloadAttachments) : null;

        if (editingId) {
            const msgToEdit = serverMessages.find(m => m.id === editingId);
            let oldText = "";
            let oldAttachment = null;

            if (msgToEdit) {
                oldText = msgToEdit.text;
                oldAttachment = msgToEdit.attachment;
                msgToEdit.text = text;

                if (attachmentPayload) {
                    try {
                        imageCache.set(editingId, pendingAttachments.map(p => p.url).filter(Boolean));
                        const parsedArray = JSON.parse(attachmentPayload);
                        const finalArray = parsedArray.map(p => {
                            if (p.url && p.url.startsWith('data:')) {
                                if (p.isFile) return { isFile: true, name: p.name, size: p.size, mime: p.mime, hasFile: true };
                                return { width: p.width, height: p.height, preview: p.preview, hasImage: true };
                            }
                            return p;
                        });
                        msgToEdit.attachment = JSON.stringify(finalArray);
                    } catch(e) {}
                } else {
                    msgToEdit.attachment = null;
                    imageCache.delete(editingId);
                }

                msgToEdit.status = 'sending';
                msgToEdit.edited = true;
                msgToEdit.editedAt = Date.now();
                msgToEdit.abortController = new AbortController();
                renderMessages(true);
            }

            fetchWithRetry(`${CHAT_API_URL}/edit`, {
                method: 'POST',
                headers: { ...chatAuthorization, 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: editingId, text, attachment: attachmentPayload, deviceId, adminToken, authorId: getCurrentAuthorId() }),
                signal: msgToEdit ? msgToEdit.abortController.signal : undefined
            }).then(async res => {
                if (res.ok && msgToEdit) {
                    msgToEdit.status = 'sent';
                    try {
                        const data = await res.json();
                        if (data.editedAt) msgToEdit.editedAt = data.editedAt;
                    } catch(err) {}
                } else if (msgToEdit) {
                    msgToEdit.text = oldText;
                    msgToEdit.attachment = oldAttachment;
                    msgToEdit.status = 'sent';
                }
                renderMessages(true);
            }).catch(e => {
                if (e.name === 'AbortError') {
                    if (msgToEdit) {
                        msgToEdit.text = oldText;
                        msgToEdit.attachment = oldAttachment;
                        msgToEdit.status = 'sent';
                        renderMessages(true);
                    }
                    return;
                }
                console.error("Edit failed", e);
                if (msgToEdit) {
                    msgToEdit.text = oldText;
                    msgToEdit.attachment = oldAttachment;
                    msgToEdit.status = 'sent';
                    renderMessages(true);
                }
            });

            editingId = null;
            replyBanner.style.display = 'none';
            pendingAttachments = [];
            updateAttachBannerUI();
        } else {
            const replyPayload = replyingTo ? JSON.stringify(replyingTo) : null;
            const realId = crypto.randomUUID();

            if (attachmentPayload) {
                try {
                    imageCache.set(realId, pendingAttachments.map(p => p.url).filter(Boolean));
                } catch(e) {}
            }

            const tempMsg = {
                id: realId,
                text, user: getCurrentName(), authorId: getCurrentAuthorId(),
                replyTo: replyPayload, attachment: attachmentPayload, timestamp: Date.now(),
                deviceId, status: 'sending', isAdmin,
                isNew: true,
                abortController: new AbortController()
            };

            serverMessages.push(tempMsg);
            renderMessages();
            setTimeout(() => { scrollContainer.scrollTop = scrollContainer.scrollHeight; }, 50);

            if (isChatLoaded) {
                performSend(tempMsg, text, replyPayload, attachmentPayload);
            } else {
                queuedMessages.push({ tempMsg, text, replyPayload, attachmentPayload });
            }
        }

        replyingTo = null;
        pendingAttachments = [];
        updateAttachBannerUI();
        replyBanner.style.display = 'none';
        sendBtn.disabled = false;
        input.focus();
    };

    sendBtn.addEventListener('click', handleSend);

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    });

    replyText.style.cursor = 'pointer';
    replyText.addEventListener('click', () => {
        const targetId = editingId || (replyingTo ? replyingTo.messageId : null);
        if (targetId) {
            const el = scrollContainer.querySelector<HTMLElement>(`.sp-chat-msg[data-id="${targetId}"]`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.remove('sp-chat-msg-highlight');
                void el.offsetWidth;
                el.classList.add('sp-chat-msg-highlight');
            }
        }
    });

    replyCancel.addEventListener('click', () => {
        if (editingId) {
            pendingAttachments = [];
            updateAttachBannerUI();
        }
        replyingTo = null;
        editingId = null;
        replyBanner.style.display = 'none';
        input.value = "";
        input.style.height = "40px";
    });

    return chatPanel;
}
