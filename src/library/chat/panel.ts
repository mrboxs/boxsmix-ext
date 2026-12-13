import { isArray } from 'effect/Array';
import { isObject } from 'effect/Predicate';
import { boxsmixApi, requestBackend } from '../backend.ts';
import { request, wait } from '../effects.ts';
import { closeIcon24Svg } from '../icons.ts';
import { escapeHTML, formatMessageContent } from './format-message.ts';
import { STORAGE_KEY_CHAT_CUSTOM_NAME } from './identity.ts';
import type { ChatIdentity } from './identity.ts';
import { CHAT_IMAGE_VIEWER_ID, CHAT_PANEL_ID, positionChatPanel, resizeChatSettingsFooter } from './layout.ts';
import { parseChatAttachments, parseChatReply, readChatMessages, readChatReactions } from './message-data.ts';
import type { ChatAttachment, ChatMessage, ChatReply } from './message-data.ts';
import { chatPanelMarkup } from './panel-markup.ts';

type ChatPanelOptions = {
    identity: ChatIdentity;
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    getSpotifyUser: () => Promise<{ displayName?: string; username?: string }>;
    showNotification: (text: string, isError: boolean) => void;
};

type QueuedMessage = {
    tempMsg: ChatMessage;
    text: string;
    replyPayload: string | null;
    attachmentPayload: string | null;
};
type ChatPanelElement = HTMLElement & { cleanup?: () => void };
type AttachmentUrls = Array<string | undefined>;
type AttachmentRead = { id: string; attachment: ChatMessage['attachment'] };
type Timer = ReturnType<typeof setTimeout>;

function requireChatElement<E extends HTMLElement>(root: ParentNode, selector: string) {
    const element = root.querySelector<E>(selector);
    if (!element) throw new Error(`Missing chat control ${selector}`);
    return element;
}

function isAbortError(error: unknown) {
    return isObject(error) && error.name === 'AbortError';
}

function sortMessagesByTime(messages: Array<ChatMessage>) {
    // oxlint-disable-next-line unicorn/no-array-sort -- The callers pass a fresh array.
    return messages.sort((a, b) => a.timestamp - b.timestamp);
}

const CHAT_API_URL = `${boxsmixApi}/chat`;
const CHAT_FILE_PATH = '/chat/file/';
const CHAT_ADMIN_TOKEN_KEY = `boxsmix-chat-admin-token:${boxsmixApi}`;
const cleanedUpPanels = new WeakSet<HTMLElement>();
let nameSaveRevision = 0;
let refreshChatProfile: ((storage: ChatPanelOptions['storage']) => void) | undefined;
const chatDotsIconSvg = `<svg viewBox="0 0 24 24"><path d="M12 7a2 2 0 1 0-.001-4.001A2 2 0 0 0 12 7zm0 2a2 2 0 1 0-.001 3.999A2 2 0 0 0 12 9zm0 6a2 2 0 1 0-.001 3.999A2 2 0 0 0 12 15z"/></svg>`;
const clockIconsvg = `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M12 8V12L14.5 14.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

export function createAndInitializeChatPanel({
    identity,
    storage: localStorage,
    getSpotifyUser,
    showNotification,
}: ChatPanelOptions) {
    const existingPanel = document.getElementById(CHAT_PANEL_ID);
    if (existingPanel) {
        if (!cleanedUpPanels.has(existingPanel)) return existingPanel;
        existingPanel.remove();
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

    const existingFontLink = document.getElementById('sp-chat-emoji-font');
    const emojiString = ALL_SUBSET_EMOJIS.join('');
    const loadEmojiFont = () => document.fonts.load('1em "Noto Color Emoji"', emojiString).then(() => undefined, () => undefined);
    let fontReady: Promise<void>;

    if (!existingFontLink) {
        fontReady = new Promise<void>(resolve => {
            const encodedEmojis = encodeURIComponent(emojiString);
            const link = document.createElement('link');
            link.id = 'sp-chat-emoji-font';
            link.rel = 'stylesheet';
            link.href = `https://fonts.googleapis.com/css2?family=Noto+Color+Emoji&text=${encodedEmojis}&display=swap`;

            link.onload = () => resolve(loadEmojiFont());
            link.onerror = () => resolve();
            document.head.appendChild(link);
        });
    } else {
        fontReady = loadEmojiFont();
    }
    let initialFontLoadPromise: Promise<void> | null = Promise.race([fontReady, wait(2000)]);

    const chatPanel: ChatPanelElement = document.createElement('div');
    const chatPanelAbortController = new AbortController();
    const { signal } = chatPanelAbortController;
    const isClosed = () => signal.aborted;
    chatPanel.id = CHAT_PANEL_ID;
    chatPanel.className = 'boxsmix-font-scope';

    chatPanel.innerHTML = chatPanelMarkup;

    document.addEventListener('click', (e) => {
        if (e.target instanceof Element && !e.target.closest('.sp-chat-dots-btn')) {
            closeChatMenus();
        }
    }, { signal });

    document.addEventListener('contextmenu', (e) => {
        if (e.target instanceof Element && !e.target.closest('.sp-chat-bubble')) {
            closeChatMenus();
        }
    }, { signal });

    window.addEventListener('resize', () => {
        if (chatPanel.classList.contains('visible')) {
            positionChatPanel(chatPanel);
        }
    }, { signal });

    const { token, id: deviceId } = identity;
    const chatAuthorization = { Authorization: `Bearer ${token}` };
    let spotifyName = "Spotify User";
    const getAdminToken = () => localStorage.getItem(CHAT_ADMIN_TOKEN_KEY);
    let replyingTo: ChatReply | null = null;
    let editingId: string | null = null;
    let composerRevision = 0;
    const advanceComposer = () => {
        chatPanel.style.cursor = '';
        return ++composerRevision;
    };
    let serverMessages: Array<ChatMessage> = [];
    let currentETag: string | null = null;
    let hasMoreMessages = true;
    let isFetchingOlder = false;
    const scrollContainer = requireChatElement(chatPanel, '#sp-chat-scroll-container');
    const msgList = requireChatElement(chatPanel, '#sp-chat-msg-list');
    const scrollBottomBtn = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-scroll-bottom-btn');
    let jumpBackId: string | null = null;
    let jumpBackTimer: Timer | undefined;
    let openMenu: HTMLElement | null = null;
    const menuOrigins = new Map<HTMLElement, HTMLElement>();
    let scrollTicking = false;
    let scrollStopTimer: Timer | undefined;

    const closeChatMenus = () => {
        if (!openMenu) return;
        const menu = openMenu;
        openMenu = null;
        menu.classList.remove('show');
        menu.classList.add('closing');
        menuOrigins.get(menu)?.classList.remove('active');
        setTimeout(() => {
            const actions = menuOrigins.get(menu);
            if (!actions) return;
            menuOrigins.delete(menu);
            menu.classList.remove('closing');
            menu.style.position = ''; menu.style.left = ''; menu.style.top = ''; menu.style.right = ''; menu.style.bottom = '';
            if (actions.isConnected) actions.appendChild(menu);
            else menu.remove();
        }, 150);
    };

    const findChatMenu = (actions: HTMLElement) => {
        if (openMenu && menuOrigins.get(openMenu) === actions) return openMenu;
        return actions.querySelector<HTMLElement>('.sp-chat-menu');
    };

    const floatChatMenu = (menu: HTMLElement, actions: HTMLElement) => {
        openMenu = menu;
        menuOrigins.set(menu, actions);
        menu.style.position = 'fixed';
        menu.style.visibility = 'hidden';
        menu.classList.add('show', 'boxsmix-font-scope');
        actions.classList.add('active');
        document.body.appendChild(menu);
    };

    const updateScrollBtnState = () => {
        const dist = scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;

        if (jumpBackId) {
            const sourceEl = scrollContainer.querySelector<HTMLElement>(`.sp-chat-msg[data-id="${CSS.escape(jumpBackId)}"]`);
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

    const input = requireChatElement<HTMLTextAreaElement>(chatPanel, '#sp-chat-input');
    let isChatLoaded = false;
    let queuedMessages: Array<QueuedMessage> = [];

    const updatePlaceholder = () => {
        if (!isClosed()) input.placeholder = `Messaging as ${getCurrentName()}...`;
    };

    void getSpotifyUser().then(user => {
        spotifyName = [user.displayName, user.username].find(name => name) ?? spotifyName;
        updatePlaceholder();
    }).catch(() => updatePlaceholder());

    const getCurrentName = () => {
        const name = localStorage.getItem(STORAGE_KEY_CHAT_CUSTOM_NAME) ?? '';
        return name || spotifyName || 'anonymous';
    };
    const getCurrentAuthorId = () => deviceId;

    const stringToColor = (str: string | undefined, alpha = 1, authorIsAdmin = false) => {
        if (authorIsAdmin || !str) return alpha === 1 ? '#1db954' : `rgba(29, 185, 84, ${alpha})`;
        let hash = 0;
        for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
        const hue = Math.abs(hash) % 360;
        return `hsla(${hue}, 70%, 65%, ${alpha})`;
    };

    const getDiscriminator = (str: string | undefined) => {
        if (!str) return '0000';
        if (str.startsWith('anon-')) return str.split('-')[1].padStart(4, '0').substring(0, 4);
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return Math.abs(hash).toString().substring(0, 4).padStart(4, '0');
    };

    const fetchWithRetry = async (url: string, options: RequestInit, maxRetries = 6) => {
        let delay = 1000;
        for (let i = 0; i < maxRetries; i++) {
            try {
                const res = await requestBackend(url, options);
                if (res.ok || (res.status >= 400 && res.status < 500)) return res;
            } catch (err) {
                if (isAbortError(err)) throw err;
                if (i === maxRetries - 1) throw err;
            }
            await wait(delay);
            delay = Math.min(delay * 1.5, 10000);
        }
        throw new Error("Max retries reached");
    };

    const isSameDate = (ts1: number, ts2: number) => {
        const d1 = new Date(ts1);
        const d2 = new Date(ts2);
        return d1.getFullYear() === d2.getFullYear() &&
               d1.getMonth() === d2.getMonth() &&
               d1.getDate() === d2.getDate();
    };

    const imageCache = new Map<string, AttachmentUrls>();
    const fetchingAttachments = new Map<string, AttachmentRead>();
    const attachmentQueue: Array<AttachmentRead> = [];
    let attachmentTimer: Timer | undefined;

    const getMessageAttachment = (id: string) => serverMessages.find(msg => msg.id === id)?.attachment;

    const getImageUrl = (msg: ChatMessage, index: number) => {
        if (!msg.attachment) return;
        if (!msg.attachment.startsWith('[') && !msg.attachment.startsWith('{')) return msg.attachment;
        const entry = parseChatAttachments(msg.attachment)[index];
        return entry?.hasImage ? imageCache.get(msg.id)?.[index] : entry?.url;
    };

    const fetchAttachmentUrls = async (reads: Array<AttachmentRead>) => {
        if (reads.length === 0) return;
        const query = new URLSearchParams({ ids: reads.map(read => read.id).join(',') });
        const response = await requestBackend(`${CHAT_API_URL}/attachments?${query}`, { signal });
        if (!response.ok || isClosed()) return;
        const payload: unknown = await response.json();
        if (!isObject(payload) || isClosed()) return;

        for (const { id, attachment } of reads) {
            if (attachment !== getMessageAttachment(id)) continue;
            const entry = payload[id];
            const values = typeof entry === 'string' ? [entry] : isArray(entry) ? entry : undefined;
            if (!values) continue;
            const urls = values.map(url => typeof url === 'string' && url ? url : undefined);
            const items = parseChatAttachments(attachment);
            if (items.length === 0) {
                imageCache.set(id, urls);
                continue;
            }

            // The server can reorder attachments before this panel receives the edited message.
            const urlsByKey = new Map<string, string>();
            for (const url of urls) {
                if (!url) continue;
                try {
                    const path = new URL(url).pathname;
                    if (path.startsWith(CHAT_FILE_PATH)) urlsByKey.set(path.slice(CHAT_FILE_PATH.length), url);
                } catch {
                    // Only server file URLs carry a key in their path.
                }
            }
            const ordered = items.map((item, index) => {
                if (item?.key && urlsByKey.size > 0) return urlsByKey.get(item.key);
                return urls.length === items.length ? urls[index] : undefined;
            });
            imageCache.set(id, ordered);
        }
    };

    const processAttachmentQueue = async () => {
        if (isClosed() || attachmentQueue.length === 0) return;
        const queued = attachmentQueue.splice(0, 30);
        const reads = queued.filter(read => fetchingAttachments.get(read.id) === read && read.attachment === getMessageAttachment(read.id));

        try {
            await fetchAttachmentUrls(reads);
            for (const { id, attachment } of reads) {
                if (attachment !== getMessageAttachment(id)) continue;
                const urls = imageCache.get(id);
                urls?.forEach((url, idx) => {
                    if (!url) return;
                    const img = new Image();
                    img.src = url;

                    const applyImages = () => {
                        if (isClosed() || imageCache.get(id)?.[idx] !== url) return;
                        msgList.querySelectorAll<HTMLImageElement>(`img[data-id="${CSS.escape(id)}"][data-index="${idx}"]`).forEach(imgEl => {
                            if (imgEl.classList.contains('sp-chat-attachment') || imgEl.classList.contains('sp-chat-reply-img')) {
                                imgEl.style.transition = 'filter 0.4s ease-out';
                                imgEl.src = url;
                                imgEl.classList.remove('lazy-attachment');
                                setTimeout(() => { imgEl.style.transition = ''; }, 400);
                            } else {
                                imgEl.src = url;
                                imgEl.classList.remove('lazy-attachment');
                            }
                        });
                    };

                    void img.decode().then(applyImages, applyImages);
                });
            }
        } catch {
            // Keep these images eligible for a later render.
        } finally {
            for (const read of queued) {
                if (fetchingAttachments.get(read.id) === read) fetchingAttachments.delete(read.id);
            }
        }

        if (!isClosed() && attachmentQueue.length > 0) {
            attachmentTimer = setTimeout(() => { void processAttachmentQueue(); }, 100);
        }
    };

    const attachmentObserver = new IntersectionObserver((entries) => {
        if (isClosed()) return;
        let triggered = false;
        for (const entry of entries) {
            if (entry.isIntersecting && entry.target instanceof HTMLImageElement) {
                const id = entry.target.dataset.id;
                if (id && !imageCache.has(id)) {
                    const attachment = getMessageAttachment(id);
                    const pending = fetchingAttachments.get(id);
                    if (!pending || pending.attachment !== attachment) {
                        const read = { id, attachment };
                        fetchingAttachments.set(id, read);
                        attachmentQueue.push(read);
                        triggered = true;
                    }
                }
                attachmentObserver.unobserve(entry.target);
            }
        }
        if (triggered) {
            if (attachmentTimer) clearTimeout(attachmentTimer);
            attachmentTimer = setTimeout(() => { void processAttachmentQueue(); }, 100);
        }
    }, { root: scrollContainer, rootMargin: "300px" });

    const msgListResizeObserver = new ResizeObserver(() => {
        if (!chatPanel.classList.contains('visible') || isFetchingOlder) return;
        if (scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight < 50) {
            scrollContainer.scrollTop = scrollContainer.scrollHeight;
        }
    });
    msgListResizeObserver.observe(msgList);

    let removeImageViewer: (() => void) | undefined;

    function showImageViewer(images: Array<string>, startIndex = 0) {
        if (isClosed() || images.length === 0) return;
        removeImageViewer?.();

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

        const closeBtn = requireChatElement<HTMLButtonElement>(shadowRoot, '#sp-chat-iv-close');
        const img = requireChatElement<HTMLImageElement>(shadowRoot, '#sp-chat-iv-img');
        const body = requireChatElement(shadowRoot, '#sp-chat-iv-body');
        const prevBtn = requireChatElement<HTMLButtonElement>(shadowRoot, '#sp-chat-iv-prev');
        const nextBtn = requireChatElement<HTMLButtonElement>(shadowRoot, '#sp-chat-iv-next');

        const viewerController = new AbortController();
        const viewerSignal = viewerController.signal;
        const frame = requestAnimationFrame(() => { overlay.style.opacity = '1'; });
        let closeTimer: Timer | undefined;
        let activeMouseMove: ((event: MouseEvent) => void) | null = null;
        let activeMouseUp: (() => void) | null = null;

        const onViewerKeyDown = (e: KeyboardEvent) => {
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
        document.addEventListener('keydown', onViewerKeyDown, { capture: true, signal: viewerSignal });
        const removeViewer = () => {
            viewerController.abort();
            cancelAnimationFrame(frame);
            if (closeTimer) clearTimeout(closeTimer);
            overlay.remove();
            if (removeImageViewer === removeViewer) removeImageViewer = undefined;
        };
        removeImageViewer = removeViewer;

        const closeViewer = () => {
            if (viewerSignal.aborted) return;
            viewerController.abort();
            cancelAnimationFrame(frame);
            overlay.style.pointerEvents = 'none';
            overlay.style.opacity = '0';
            closeTimer = setTimeout(removeViewer, 200);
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
            const startX = e.clientX;
            const startY = e.clientY;

            const onMouseMove = (moveEvent: MouseEvent) => {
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
            document.addEventListener('mousemove', onMouseMove, { signal: viewerSignal });
            document.addEventListener('mouseup', onMouseUp, { signal: viewerSignal });
        });
    }

    msgList.addEventListener('mouseover', (e) => {
        if (!(e.target instanceof Element) || scrollContainer.classList.contains('sp-is-scrolling')) return;
        const bubbleWrap = e.target.closest<HTMLElement>('.sp-chat-bubble-wrap');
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
    }, { signal });

    msgList.addEventListener('mouseout', (e) => {
        if (!(e.target instanceof Element) || scrollContainer.classList.contains('sp-is-scrolling')) return;
        const bubbleWrap = e.target.closest<HTMLElement>('.sp-chat-bubble-wrap');
        if (bubbleWrap && !(e.relatedTarget instanceof Node && bubbleWrap.contains(e.relatedTarget))) {
            delete bubbleWrap.dataset.qrChecked;
        }
    }, { signal });

    const handleMessageClick = async (e: MouseEvent) => {
        const target = e.target;
        if (!(target instanceof Element)) return;

        const cancelUploadBtn = target.closest<HTMLElement>('.sp-chat-cancel-upload-btn');
        if (cancelUploadBtn) {
            e.stopPropagation();
            const msgId = cancelUploadBtn.dataset.id;
            const msg = serverMessages.find(m => m.id === msgId);
            if (msg?.status === 'sending') {
                msg.status = 'cancelled';
                if (msg.abortController) msg.abortController.abort();
                if (msg.isNew) {
                    serverMessages = serverMessages.filter(m => m.id !== msgId);
                }
                renderMessages(true);
            }
            return;
        }

        const fileDl = target.closest<HTMLElement>('.sp-chat-file-dl');
        if (fileDl) {
            const msgId = fileDl.dataset.id;
            if (!msgId || fileDl.dataset.fetching) return;
            const index = parseInt(fileDl.dataset.index ?? '', 10);
            const msg = serverMessages.find(m => m.id === msgId);
            if (!msg || msg.status === 'sending') return;
            const attachment = msg.attachment;
            const item = parseChatAttachments(attachment)[index];
            if (!item) return;

            let fileUrl = imageCache.get(msgId)?.[index] ?? item.url;
            if (!fileUrl) {
                const iconWrap = requireChatElement(fileDl, '.sp-chat-file-icon');
                const originalIcon = iconWrap.innerHTML;
                iconWrap.innerHTML = '<div class="sp-spinner-loader" style="width:16px;height:16px;border-width:2px;margin:0;transform:scale(0.8);"></div>';
                fileDl.dataset.fetching = 'true';
                try {
                    await fetchAttachmentUrls([{ id: msgId, attachment }]);
                    if (getMessageAttachment(msgId) !== attachment) return;
                    fileUrl = imageCache.get(msgId)?.[index];
                } catch {
                    // Leave the download available for a retry.
                } finally {
                    delete fileDl.dataset.fetching;
                    iconWrap.innerHTML = originalIcon;
                }
            }

            if (fileUrl && !isClosed()) {
                try {
                    let blob: Blob | null = null;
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
                                if (!response.ok) return;
                                blob = await response.blob();
                            }
                            const fileHandle = await window.showSaveFilePicker({
                                suggestedName: item.name ?? `file-${msgId}`
                            });
                            const writable = await fileHandle.createWritable();
                            await writable.write(blob);
                            await writable.close();
                            return;
                        } catch (err) {
                            if (isAbortError(err)) return;
                        }
                    }

                    const downloadUrl = blob ? URL.createObjectURL(blob) : fileUrl;
                    const a = document.createElement('a');
                    a.href = downloadUrl;
                    a.download = item.name ?? `file-${msgId}`;
                    document.body.appendChild(a);
                    a.click();
                    setTimeout(() => {
                        a.remove();
                        if (blob) URL.revokeObjectURL(downloadUrl);
                    }, 100);
                } catch(err) {
                    console.error("Download error:", err);
                }
            }
            return;
        }

        const replyRef = target.closest<HTMLElement>('.sp-chat-reply-ref');
        if (replyRef) {
            if (replyRef.dataset.isDeleted === "true") return;
            const targetId = replyRef.dataset.replyId;
            if (!targetId) return;

            const sourceId = target.closest<HTMLElement>('.sp-chat-msg')?.dataset.id;

            if (sourceId) {
                jumpBackId = sourceId;
                if (jumpBackTimer) clearTimeout(jumpBackTimer);
                jumpBackTimer = setTimeout(() => {
                    jumpBackId = null;
                    updateScrollBtnState();
                }, 60000);
            }
            updateScrollBtnState();

            const scrollToMessageAndHighlight = (id: string) => {
                const el = scrollContainer.querySelector<HTMLElement>(`.sp-chat-msg[data-id="${CSS.escape(id)}"]`);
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
                    const res = await requestBackend(`${CHAT_API_URL}/jump?id=${encodeURIComponent(targetId)}`, { signal });
                    if (res.ok && !isClosed()) {
                        const jumpedMsgs = await readChatMessages(res);
                        if (isClosed()) return;
                        if (jumpedMsgs.length > 0) {
                            const newMsgs = jumpedMsgs.filter(jm => !serverMessages.some(sm => sm.id === jm.id));
                            serverMessages = sortMessagesByTime([...newMsgs, ...serverMessages]);
                        }
                    }
                } catch(err) {
                    if (!isClosed()) console.error("Failed to jump to message", err);
                } finally {
                    document.body.style.cursor = '';
                }
                if (isClosed()) return;

                const currentScrollTop = scrollContainer.scrollTop;
                const currentScrollHeight = scrollContainer.scrollHeight;
                renderMessages(true);

                if (serverMessages.some(m => m.id === targetId)) {
                    setTimeout(() => {
                        scrollToMessageAndHighlight(targetId);
                        updateScrollBtnState();
                    }, 50);
                } else {
                    scrollContainer.scrollTop = currentScrollTop + (scrollContainer.scrollHeight - currentScrollHeight);
                    jumpBackId = null;
                    if (jumpBackTimer) clearTimeout(jumpBackTimer);
                    updateScrollBtnState();
                }
            }
            return;
        }

        if (target instanceof HTMLImageElement && target.matches('.sp-chat-attachment, .sp-chat-attachment-bg') && !target.classList.contains('lazy-attachment')) {
            const msgEl = target.closest<HTMLElement>('.sp-chat-msg');
            if (msgEl) {
                const msg = serverMessages.find(m => m.id === msgEl.dataset.id);
                if (msg?.status === 'sending') return;
                const imgEls = Array.from(msgEl.querySelectorAll<HTMLImageElement>('.sp-chat-attachment'));
                const clickedTarget = target.classList.contains('sp-chat-attachment-bg') ? target.nextElementSibling : target;
                const startIndex = clickedTarget instanceof HTMLImageElement ? imgEls.indexOf(clickedTarget) : -1;
                showImageViewer(imgEls.map(img => img.src), Math.max(0, startIndex));
            } else {
                showImageViewer([target.src]);
            }
        }
    };
    msgList.addEventListener('click', (e) => { void handleMessageClick(e); }, { signal });

    msgList.addEventListener('contextmenu', (e) => {
        const target = e.target;
        if (!(target instanceof Element) || target.closest('a')) return;
        const bubble = target.closest<HTMLElement>('.sp-chat-bubble');
        if (!bubble) return;

        const selection = window.getSelection();
        if (selection?.toString()) return;

        e.preventDefault();

        const msgEl = bubble.closest<HTMLElement>('.sp-chat-msg');
        const actions = msgEl?.querySelector<HTMLElement>('.sp-chat-actions');
        if (!msgEl || !actions) return;
        const menu = findChatMenu(actions);
        if (!menu) return;

        const isAlreadyOpen = menu === openMenu;
        closeChatMenus();
        if (isAlreadyOpen) return;

        const imgTarget = target.closest<HTMLImageElement>('.sp-chat-attachment, .sp-chat-attachment-bg');
        const copyImgBtn = menu.querySelector<HTMLButtonElement>('.copy-img-btn');
        const dlImgBtn = menu.querySelector<HTMLButtonElement>('.dl-img-btn');

        if (copyImgBtn && dlImgBtn) {
            const gallery = msgEl.querySelector<HTMLElement>('.sp-chat-msg-gallery');
            if (imgTarget) {
                const idx = imgTarget.dataset.index ?? copyImgBtn.dataset.index ?? '0';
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

        floatChatMenu(menu, actions);

        const menuRect = menu.getBoundingClientRect();
        menu.style.visibility = '';

        const panelRect = chatPanel.getBoundingClientRect();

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
    }, { signal });

    const sendBtn = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-send-btn');
    const replyBanner = requireChatElement<HTMLElement>(chatPanel, '#sp-chat-reply-banner');
    const replyText = requireChatElement<HTMLElement>(chatPanel, '#sp-chat-reply-text');
    const replyCancel = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-reply-cancel');

    const delOverlay = requireChatElement<HTMLElement>(chatPanel, '#sp-chat-del-overlay');
    const delYes = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-del-yes');
    const delNo = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-del-no');
    let messageToDelete: string | null = null;

    const nameBtn = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-name-btn');
    const nameOverlay = requireChatElement<HTMLElement>(chatPanel, '#sp-chat-name-overlay');
    const nameInput = requireChatElement<HTMLInputElement>(chatPanel, '#sp-chat-name-input');
    const nameSave = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-name-save');
    const nameCancel = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-name-cancel');

    let pendingAttachments: Array<ChatAttachment> = [];
    const fileInput = requireChatElement<HTMLInputElement>(chatPanel, '#sp-chat-file-input');
    const uploadBtn = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-upload-btn');
    const attachBanner = requireChatElement<HTMLElement>(chatPanel, '#sp-chat-attach-banner');
    const attachPreviewList = requireChatElement<HTMLElement>(chatPanel, '#sp-chat-attach-preview-list');
    const attachCancel = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-attach-cancel');

    const uploadOverlayBackdrop = requireChatElement<HTMLElement>(chatPanel, '#sp-chat-upload-overlay-backdrop');
    const uploadOverlayBox = requireChatElement<HTMLElement>(chatPanel, '#sp-chat-upload-overlay-box');
    const uploadBrowse = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-upload-browse');
    const uploadPaste = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-upload-paste');
    const uploadCancel = requireChatElement<HTMLButtonElement>(chatPanel, '#sp-chat-upload-cancel');

    nameBtn.addEventListener('click', () => {
        nameInput.value = getCurrentName();
        nameOverlay.style.display = 'flex';
        nameInput.focus();
    });

    nameCancel.addEventListener('click', () => {
        nameOverlay.style.display = 'none';
    });

    const saveName = async () => {
        const revision = ++nameSaveRevision;
        const newName = nameInput.value.trim();

        if (newName.startsWith('/admin ')) {
            const password = newName.slice('/admin '.length);
            let adminName: string | undefined;
            nameSave.disabled = true;
            try {
                const res = await requestBackend(`${CHAT_API_URL}/auth`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password })
                });
                if (res.ok) {
                    const data: unknown = await res.json();
                    if (isObject(data) && data.success === true && typeof data.adminName === 'string') {
                        adminName = data.adminName;
                    }
                }
            } catch {
                // Report an unsuccessful sign-in only while this save is current.
            } finally {
                if (!isClosed() && revision === nameSaveRevision) nameSave.disabled = false;
            }
            if (revision !== nameSaveRevision) return;
            if (adminName === undefined) {
                if (!isClosed()) showNotification("BoxsMix chat admin sign-in failed.", true);
                return;
            }

            localStorage.setItem(CHAT_ADMIN_TOKEN_KEY, password);
            localStorage.setItem(STORAGE_KEY_CHAT_CUSTOM_NAME, adminName);
        } else {
            if (newName) localStorage.setItem(STORAGE_KEY_CHAT_CUSTOM_NAME, newName.slice(0, 30));
            else localStorage.removeItem(STORAGE_KEY_CHAT_CUSTOM_NAME);
            localStorage.removeItem(CHAT_ADMIN_TOKEN_KEY);
        }

        if (!isClosed()) nameOverlay.style.display = 'none';
        refreshChatProfile?.(localStorage);
    };
    nameSave.addEventListener('click', () => { void saveName(); }, { signal });

    nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') nameSave.click();
        if (e.key === 'Escape') nameCancel.click();
    });

    uploadBtn.addEventListener('click', () => {
        uploadOverlayBackdrop.style.display = 'flex';
    });

    const pasteUploads = async () => {
        const draft = pendingAttachments;
        const revision = advanceComposer();
        const isCurrentPaste = () => !isClosed() && pendingAttachments === draft && composerRevision === revision;
        try {
            const clipboardItems = await navigator.clipboard.read();
            if (!isCurrentPaste()) return;
            const files: Array<File> = [];
            for (const clipboardItem of clipboardItems) {
                const validTypes = clipboardItem.types.filter(t => t !== 'text/plain' && t !== 'text/html');
                if (validTypes.length > 0) {
                    const type = validTypes.find(t => t.startsWith('image/')) ?? validTypes[0];
                    const blob = await clipboardItem.getType(type);
                    const ext = type.split('/')[1] || 'bin';
                    const file = new File([blob], `Pasted_File_${Date.now()}.${ext}`, { type });
                    files.push(file);
                }
            }
            if (!isCurrentPaste()) return;
            if (files.length > 0) {
                await handleFiles(files, revision);
                if (isCurrentPaste()) uploadOverlayBackdrop.style.display = 'none';
            } else {
                alert("No files found in clipboard.");
            }
        } catch (err) {
            if (!isCurrentPaste()) return;
            console.error("Failed to read clipboard:", err);
            alert("Unable to read clipboard. Please try using Ctrl+V or Cmd+V while focusing the chat.");
        }
    };
    uploadPaste.addEventListener('click', () => { void pasteUploads(); }, { signal });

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
        attachPreviewList.replaceChildren();
        if (pendingAttachments.length === 0) {
            attachBanner.style.display = 'none';
            return;
        }

        pendingAttachments.forEach((att, index) => {
            const item = document.createElement('div');
            item.style.cssText = 'position: relative; width: 44px; height: 44px; border-radius: 6px; overflow: hidden; flex-shrink: 0; border: 1px solid #3e3e3e; display: flex; align-items: center; justify-content: center; background-color: #1e1e1e;';

            if (att.isFile) {
                item.innerHTML = `
                    <svg viewBox="0 0 24 24" style="width: 20px; height: 20px; stroke: #1db954; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
                    <button class="remove-attach-btn" data-index="${index}" style="position: absolute; top: 2px; right: 2px; width: 14px; height: 14px; border-radius: 50%; background: rgba(0,0,0,0.6); color: white; border: none; font-size: 10px; display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; transition: background-color 0.2s; z-index: 2;">&times;</button>
                `;
            } else {
                const imgRatio = (att.width && att.height) ? (att.width / att.height) : 1;
                const sizingStyle = imgRatio > 1
                    ? "height: 100%; width: auto; max-width: none;"
                    : "width: 100%; height: auto; max-height: none;";

                item.innerHTML = `
                    <img src="${escapeHTML(att.url)}" class="sp-chat-preview-img" style="${sizingStyle} cursor: pointer; position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset;" />
                    <button class="remove-attach-btn" data-index="${index}" style="position: absolute; top: 2px; right: 2px; width: 14px; height: 14px; border-radius: 50%; background: rgba(0,0,0,0.6); color: white; border: none; font-size: 10px; display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; transition: background-color 0.2s; z-index: 2;">&times;</button>
                `;
            }
            attachPreviewList.appendChild(item);
        });

        attachBanner.style.display = 'flex';
    };

    attachBanner.addEventListener('click', (e) => {
        if (!(e.target instanceof Element)) return;
        const btn = e.target.closest<HTMLElement>('.remove-attach-btn');
        if (btn) {
            const idx = parseInt(btn.dataset.index ?? '', 10);
            if (!Number.isInteger(idx)) return;
            advanceComposer();
            pendingAttachments.splice(idx, 1);
            updateAttachBannerUI();
            return;
        }
        const img = e.target.closest<HTMLImageElement>('.sp-chat-preview-img');
        if (img?.src) {
            const allImgs = Array.from(attachPreviewList.querySelectorAll<HTMLImageElement>('.sp-chat-preview-img'), el => el.src);
            const startIndex = allImgs.indexOf(img.src);
            showImageViewer(allImgs, startIndex !== -1 ? startIndex : 0);
        }
    });

    const handleFiles = async (files: ArrayLike<File | null> | null, revision?: number) => {
        if (!files || isClosed()) return;
        if (revision !== undefined && revision !== composerRevision) return;
        const validFiles = Array.from(files).filter(file => file !== null);
        if (validFiles.length === 0) return;

        const draft = pendingAttachments;
        const isCurrentDraft = () => !isClosed() && pendingAttachments === draft;
        const remainingSlots = 6 - draft.length;
        if (remainingSlots <= 0) {
            showNotification("Maximum of 6 attachments allowed per message.", true);
            return;
        }

        if (validFiles.length > remainingSlots) {
            showNotification("Maximum of 6 attachments allowed per message.", true);
        }

        if (revision === undefined) advanceComposer();
        const filesToProcess = validFiles.slice(0, remainingSlots);

        for (const file of filesToProcess) {
            if (!isCurrentDraft()) return;
            if (file.type.startsWith('image/')) {
                await new Promise<void>((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => {
                        if (!isCurrentDraft() || typeof reader.result !== 'string') {
                            resolve();
                            return;
                        }
                        const img = new Image();
                        img.onload = () => {
                            const canvas = document.createElement('canvas');
                            const ctx = canvas.getContext('2d');
                            if (!ctx || !isCurrentDraft()) {
                                resolve();
                                return;
                            }
                            let { width, height } = img;
                            const MAX_DIM = 2500;
                            if (width > MAX_DIM || height > MAX_DIM) {
                                const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
                                width = Math.round(width * ratio);
                                height = Math.round(height * ratio);
                            }

                            const getCompressUrl = (w: number, h: number, q: number) => {
                                canvas.width = w;
                                canvas.height = h;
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
                                const pRatio = Math.min(PREVIEW_MAX / currentWidth, PREVIEW_MAX / currentHeight);
                                const pWidth = Math.max(1, Math.round(currentWidth * pRatio));
                                const pHeight = Math.max(1, Math.round(currentHeight * pRatio));
                                const previewDataUrl = getCompressUrl(pWidth, pHeight, 0.3);

                                draft.push({ url: dataUrl, width: currentWidth, height: currentHeight, preview: previewDataUrl });
                            }
                            resolve();
                        };
                        img.onerror = () => {
                            if (isCurrentDraft()) showNotification(`Failed to load image "${file.name}".`, true);
                            resolve();
                        };
                        img.src = reader.result;
                    };
                    reader.onerror = () => resolve();
                    reader.readAsDataURL(file);
                });
            } else {
                if (file.size > 3071 * 1024) {
                    showNotification(`File "${file.name}" is larger than 3071KB.`, true);
                    continue;
                }
                await new Promise<void>((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => {
                        if (isCurrentDraft() && typeof reader.result === 'string') {
                            draft.push({ url: reader.result, isFile: true, name: file.name, size: file.size, mime: file.type });
                        }
                        resolve();
                    };
                    reader.onerror = () => resolve();
                    reader.readAsDataURL(file);
                });
            }
        }
        if (!isCurrentDraft()) return;
        updateAttachBannerUI();
        input.focus();
    };

    fileInput.addEventListener('change', () => {
        const files = Array.from(fileInput.files ?? []);
        fileInput.value = '';
        void handleFiles(files);
    }, { signal });

    input.addEventListener('paste', (e: ClipboardEvent & { originalEvent?: ClipboardEvent }) => {
        const clipboard = e.clipboardData ?? e.originalEvent?.clipboardData;
        if (!clipboard) return;
        const files: Array<File> = [];
        for (const item of clipboard.items) {
            if (item.kind === 'file') {
                const file = item.getAsFile();
                if (file) files.push(file);
            }
        }
        if (files.length > 0) {
            e.preventDefault();
            void handleFiles(files);
        }
    });

    const dropOverlay = requireChatElement(chatPanel, '#sp-chat-drop-overlay');
    let dragCounter = 0;

    chatPanel.addEventListener('dragenter', (e) => {
        e.preventDefault();
        dragCounter++;
        const hasFiles = e.dataTransfer?.types.includes('Files');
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
        if (e.dataTransfer && e.dataTransfer.files.length > 0) {
            void handleFiles(e.dataTransfer.files);
        }
    });

    attachCancel.addEventListener('click', () => {
        advanceComposer();
        pendingAttachments = [];
        updateAttachBannerUI();
    });

    input.addEventListener('input', function() {
        this.style.height = '40px';
        const newHeight = this.scrollHeight;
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

    const renderMessages = (preserveScroll = false) => {
        if (isClosed()) return;
        closeChatMenus();
        const isAdmin = !!getAdminToken();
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

        let lastTimestamp: number | undefined;

        const messagesHTML = serverMessages.map((m, index) => {
            const messageId = escapeHTML(m.id);
            const isMe = m.deviceId === deviceId || m.authorId === getCurrentAuthorId() || (isAdmin && m.isAdmin);
            const canEdit = m.deviceId === deviceId || m.authorId === getCurrentAuthorId() || isAdmin;
            const formatTooltipDate = (d: Date) => {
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

            const parsedAttachments = parseChatAttachments(m.attachment);
            const attachments = parsedAttachments.filter(attachment => attachment !== undefined);
            const imageAttachments = attachments.filter(p => !p.isFile);
            const fileAttachments = attachments.filter(p => p.isFile);

            const count = imageAttachments.length;
            const isImageOnly = count > 0 && !safeText && fileAttachments.length === 0;

            const groupedReactions = new Map<string, Array<{ devId: string; name: string }>>();
            for (const [devId, reaction] of Object.entries(readChatReactions(m.reactions))) {
                if (!reaction) continue;
                const user = { devId, name: devId === deviceId ? "You" : reaction.name };
                const users = groupedReactions.get(reaction.emoji);
                if (users) users.push(user);
                else groupedReactions.set(reaction.emoji, [user]);
            }
            const hasReactions = groupedReactions.size > 0;

            let reactionsHTML = '';
            if (hasReactions) {
                reactionsHTML = `<div style="display:block;clear:both;height:0;"></div><div class="sp-chat-reactions">`;
                groupedReactions.forEach((users, emoji) => {
                    const myIndex = users.findIndex(u => u.devId === deviceId);
                    const hasMe = myIndex >= 0;
                    const reactionCount = users.length;

                    if (myIndex > 0) users.unshift(users.splice(myIndex, 1)[0]);

                    const displayUsers = users.slice(0, 6);
                    const extraCount = reactionCount - 6;
                    const tooltipUsers = displayUsers.map(u => {
                        const isCurrentUser = u.devId === deviceId;
                        return `<div style="color: ${isCurrentUser ? '#fff' : '#b3b3b3'}; font-weight: ${isCurrentUser ? '600' : '400'}; padding: 3px 0; font-size: 11px; display: flex; align-items: center; gap: 8px;">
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

                    const safeEmoji = escapeHTML(emoji);
                    const display = `<span style="font-size: 13px; line-height: 1;">${safeEmoji}</span> <span style="font-weight: 500;">${reactionCount}</span>`;
                    reactionsHTML += `<div class="sp-chat-reaction-pill ${hasMe ? 'has-me' : ''}" data-id="${messageId}" data-emoji="${safeEmoji}">
                        ${display}
                        ${tooltipHTML}
                    </div>`;
                });
                reactionsHTML += `</div>`;
            }

            const reply = m.replyTo
                ? parseChatReply(m.replyTo) ?? { user: m.replyTo, text: "..." }
                : undefined;
            if (reply?.messageId && !reply.isDeleted) {
                const liveMsg = serverMessages.find(sm => sm.id === reply.messageId);
                if (liveMsg) {
                    const liveAttachments = parseChatAttachments(liveMsg.attachment);
                    const firstAtt = liveAttachments[0];
                    reply.text = liveMsg.text;
                    reply.hasAttachment = !!firstAtt;
                    reply.attachmentCount = liveAttachments.length;
                    reply.isFile = firstAtt?.isFile;
                    reply.fileName = firstAtt?.name;
                    reply.preview = firstAtt?.preview;
                    reply.width = firstAtt?.width;
                    reply.height = firstAtt?.height;
                    reply.url = firstAtt?.url;
                }
            }

            const isReplyToMe = !isMe && reply && (
                (isAdmin && reply.isAdmin === true) ||
                reply.authorId === getCurrentAuthorId() ||
                (!reply.authorId && reply.user === getCurrentName())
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
                const hasHeader = showAuthor || reply;
                const attMarginTop = hasHeader ? '4px' : '-6px';
                const attMarginBottom = (safeText || hasReactions) ? '4px' : '-6px';
                const touchesTop = !hasHeader;
                const touchesBottom = !(safeText || hasReactions);
                const attClasses = `sp-chat-attachment-container ${touchesTop ? 'att-top' : ''} ${touchesBottom ? 'att-bottom' : ''}`;
                const isSendingAttachment = isMe && m.status === 'sending';

                const cachedUrls = imageCache.get(m.id) ?? [];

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

                    const imgSrc = parsed.hasImage ? (cachedUrls[absoluteIdx] ?? parsed.preview ?? `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${parsed.width ?? 800} ${parsed.height ?? 600}' width='${parsed.width ?? 800}' height='${parsed.height ?? 600}' style='background:%231e1e1e;'%3E%3C/svg%3E`) : parsed.url;
                    const isLazy = parsed.hasImage && !cachedUrls[absoluteIdx];

                    attachmentHTML = `
                        <div class="${attClasses}" style="position: relative; width: ${wrapperWidthStyle}; max-width: calc(100% + 21px); margin-top: ${attMarginTop}; margin-bottom: ${attMarginBottom}; margin-left: -11px; margin-right: -10px; display: flex; justify-content: center; align-items: center; overflow: hidden; background-color: #1e1e1e;">
                            <img src="${escapeHTML(imgSrc)}" class="sp-chat-attachment-bg ${isLazy ? 'lazy-attachment' : ''}" ${isLazy ? `data-id="${messageId}" data-index="${absoluteIdx}"` : `data-index="${absoluteIdx}"`} style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; filter: blur(16px) brightness(0.6); transform: scale(1.1); cursor: pointer; z-index: 0;" aria-hidden="true" loading="${isLazy ? 'eager' : 'lazy'}" decoding="async" />
                            <img src="${escapeHTML(imgSrc)}" class="sp-chat-attachment ${isLazy ? 'lazy-attachment' : ''}" ${isLazy ? `data-id="${messageId}" data-index="${absoluteIdx}"` : `data-index="${absoluteIdx}"`} alt="Attached Image" style="${inlineStyle} position: relative; z-index: 1; margin: 0; object-fit: contain; ${isSendingAttachment ? 'filter: blur(4px);' : ''}" loading="${isLazy ? 'eager' : 'lazy'}" decoding="async" />
                            ${isSendingAttachment ? `
                            <div style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: center; z-index: 2;">
                                <div class="sp-chat-cancel-upload-btn" data-id="${messageId}" title="Cancel upload" style="background: rgba(0,0,0,0.6); border-radius: 50%; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(0,0,0,0.4); cursor: pointer; transition: background-color 0.2s; color: white;">
                                    <div class="sp-spinner-loader" style="position: absolute; transform: scale(0.9); margin: 0; pointer-events: none;"></div>
                                    <svg viewBox="0 0 24 24" style="position: absolute; width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; z-index: 3;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                                </div>
                            </div>
                            ` : ''}
                            ${isImageOnly ? metaHTML : ''}
                        </div>
                    `;
                } else {
                    const innerGalleryHTML = imageAttachments.map((parsed, idx) => {
                        const absoluteIdx = parsedAttachments.indexOf(parsed);
                        const imgSrc = parsed.hasImage ? (cachedUrls[absoluteIdx] ?? parsed.preview ?? `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${parsed.width ?? 800} ${parsed.height ?? 600}' width='${parsed.width ?? 800}' height='${parsed.height ?? 600}' style='background:%231e1e1e;'%3E%3C/svg%3E`) : parsed.url;
                        const isLazy = parsed.hasImage && !cachedUrls[absoluteIdx];

                        const boxRatio = ((count === 3 || count === 5) && idx === 0) ? 2 : 1;
                        const imgRatio = (parsed.width && parsed.height) ? (parsed.width / parsed.height) : 1;
                        const sizingStyle = imgRatio > boxRatio
                            ? "height: 100%; width: auto; max-width: none;"
                            : "width: 100%; height: auto; max-height: none;";

                        return `
                            <div style="position: relative; display: flex; justify-content: center; align-items: center; overflow: hidden; background-color: #1e1e1e; width: 100%; height: 100%;">
                                <img src="${escapeHTML(imgSrc)}" class="sp-chat-attachment-bg ${isLazy ? 'lazy-attachment' : ''}" ${isLazy ? `data-id="${messageId}" data-index="${absoluteIdx}"` : `data-index="${absoluteIdx}"`} style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; filter: blur(16px) brightness(0.6); transform: scale(1.1); cursor: pointer; z-index: 0;" aria-hidden="true" loading="${isLazy ? 'eager' : 'lazy'}" decoding="async" />
                                <img src="${escapeHTML(imgSrc)}" class="sp-chat-attachment ${isLazy ? 'lazy-attachment' : ''}" ${isLazy ? `data-id="${messageId}" data-index="${absoluteIdx}"` : `data-index="${absoluteIdx}"`} alt="Attached Image" style="${sizingStyle} position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset; ${isSendingAttachment ? 'filter: blur(4px);' : ''}" loading="${isLazy ? 'eager' : 'lazy'}" decoding="async" />
                            </div>
                        `;
                    }).join('');

                    attachmentHTML = `
                        <div class="sp-chat-msg-gallery count-${count} ${attClasses}" style="position: relative; min-width: 280px; max-width: calc(100% + 21px); margin-left: -11px; margin-right: -10px; margin-top: ${attMarginTop}; margin-bottom: ${attMarginBottom};">
                            ${innerGalleryHTML}
                            ${isSendingAttachment ? `
                            <div style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: center; z-index: 2;">
                                <div class="sp-chat-cancel-upload-btn" data-id="${messageId}" title="Cancel upload" style="background: rgba(0,0,0,0.6); border-radius: 50%; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(0,0,0,0.4); cursor: pointer; transition: background-color 0.2s; color: white;">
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
                const filesHTML = fileAttachments.map(file => {
                    const absoluteIdx = parsedAttachments.indexOf(file);
                    const sizeStr = file.size !== undefined && file.size > 0 ? (file.size < 1024 ? `${file.size} B` : file.size < 1048576 ? `${(file.size/1024).toFixed(1)} KB` : `${(file.size/1048576).toFixed(2)} MB`) : 'File';
                    const isSendingAttachment = isMe && m.status === 'sending';

                    return `
                        <div class="sp-chat-file-attachment sp-chat-file-dl" data-id="${messageId}" data-index="${absoluteIdx}" style="${isSendingAttachment ? 'opacity: 0.7;' : ''}">
                            <div class="sp-chat-file-icon">
                                ${isSendingAttachment ? `
                                    <div class="sp-chat-cancel-upload-btn" data-id="${messageId}" style="position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; cursor: pointer; color: white;" title="Cancel upload">
                                        <div class="sp-spinner-loader" style="position: absolute; width:16px;height:16px;border-width:2px;margin:0;transform:scale(0.8);pointer-events:none;"></div>
                                        <svg viewBox="0 0 24 24" style="position: absolute; width: 10px; height: 10px; stroke: currentColor; fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; z-index: 2;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                                    </div>
                                ` : '<svg viewBox="0 0 24 24"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>'}
                            </div>
                            <div class="sp-chat-file-info">
                                <span class="sp-chat-file-name">${escapeHTML(file.name ?? 'Attachment')}</span>
                                <span class="sp-chat-file-size">${sizeStr}</span>
                            </div>
                        </div>
                    `;
                }).join('');
                attachmentHTML += `<div style="display:flex;flex-direction:column;gap:4px;margin-top:4px;">${filesHTML}</div>`;
            }

            return `
               ${dateSeparatorHTML}
               <div class="sp-chat-msg ${groupWithNext ? 'sp-chat-msg-group' : ''} ${!showAuthor ? 'sp-chat-msg-continued' : ''} ${isMe ? 'sp-chat-msg-me' : ''} ${isImageOnly ? 'image-only-msg' : ''} ${isReplyToMe ? 'sp-chat-msg-mentioned' : ''}" data-id="${messageId}" style="${m.status === 'deleting' ? 'opacity: 0.4; pointer-events: none;' : ''}">
                  <div class="sp-chat-bubble-wrap" style="position: relative; max-width: 85%; min-width: 60px;">
                     <div class="sp-chat-bubble" style="max-width: 100%; min-width: 100%;">
                     ${showAuthor ? `<div class="sp-chat-author" style="color: ${authorColor};">${escapeHTML(m.user)}${m.isAdmin ? '' : `<span style="opacity: 0.5; font-size: 0.85em; font-weight: 500; margin-left: 2px;">#${escapeHTML(authorTag)}</span>`}</div>` : ''}
                     ${(() => {
                         if (!reply) return '';
                         let replyImgHTML = '';
                         if (reply.hasAttachment && reply.attachmentId) {
                             if (reply.isFile) {
                                 replyImgHTML = `
                                     <div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: transparent; flex-shrink: 0; margin-left: -4px;">
                                         <svg viewBox="0 0 24 24" style="width: 18px; height: 18px; stroke: #1db954; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
                                     </div>
                                 `;
                              } else {
                                 let replyImgSrc = '';
                                 let replyImgLazy = false;
                                 const cachedUrl = imageCache.get(reply.attachmentId)?.[0];

                                 if (cachedUrl) {
                                     replyImgSrc = cachedUrl;
                                 } else if (reply.url && !reply.url.startsWith('data:')) {
                                     replyImgSrc = reply.url;
                                 } else {
                                     replyImgSrc = reply.preview ?? `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 30' width='30' height='30' style='background:%231e1e1e;'%3E%3C/svg%3E`;
                                     replyImgLazy = true;
                                 }

                                 const imgRatio = (reply.width && reply.height) ? (reply.width / reply.height) : 1;
                                 const sizingStyle = imgRatio > 1
                                     ? "height: 100%; width: auto; max-width: none;"
                                     : "width: 100%; height: auto; max-height: none;";

                                 replyImgHTML = `
                                     <div class="sp-chat-reply-img-wrapper">
                                         <img src="${escapeHTML(replyImgSrc)}" class="sp-chat-reply-img ${replyImgLazy ? 'lazy-attachment' : ''}" ${replyImgLazy ? `data-id="${escapeHTML(reply.attachmentId)}" data-index="0"` : ''} alt="" style="${sizingStyle} position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset;" loading="${replyImgLazy ? 'eager' : 'lazy'}" decoding="async" />
                                     </div>
                                 `;
                             }
                         }

                         let replyTextContent = reply.text.trim();
                         if (!replyTextContent && reply.hasAttachment) {
                             if ((reply.attachmentCount ?? 1) > 1) {
                                 replyTextContent = `${reply.attachmentCount} files`;
                             } else {
                                 replyTextContent = reply.isFile ? reply.fileName ?? "File" : "Photo";
                             }
                         }

                         const replyBaseColor = reply.isDeleted ? '#888' : stringToColor(reply.authorId, 1, reply.isAdmin);
                         const replyBgColor = reply.isDeleted ? 'rgba(136, 136, 136, 0.15)' : stringToColor(reply.authorId, 0.15, reply.isAdmin);

                         return `
                             <div class="sp-chat-reply-ref" data-reply-id="${escapeHTML(reply.messageId ?? reply.attachmentId)}" data-is-deleted="${reply.isDeleted ? 'true' : 'false'}" style="border-left-color: ${replyBaseColor}; background-color: ${replyBgColor}; cursor: ${reply.isDeleted ? 'default' : 'pointer'};" title="${reply.isDeleted ? '' : 'Go to message'}">
                                 ${replyImgHTML}
                                 <div class="sp-chat-reply-content">
                                     <div class="sp-chat-reply-author" style="color: ${replyBaseColor};">${escapeHTML(reply.user)}${reply.isAdmin || reply.isDeleted ? '' : (reply.authorId ? `<span style="opacity: 0.5; font-size: 0.85em; font-weight: 500; margin-left: 2px;">#${escapeHTML(getDiscriminator(reply.authorId))}</span>` : '')}</div>
                                     <div class="sp-chat-reply-text">${reply.isDeleted ? '<span style="font-style: italic;">Deleted message</span>' : escapeHTML(replyTextContent)}</div>
                                 </div>
                             </div>
                         `;
                     })()}
                     ${attachmentHTML}
                     ${safeText ? `<div class="sp-chat-text">${safeText}${reactionsHTML}${!isImageOnly ? metaHTML : ''}</div>` : `${reactionsHTML}${!isImageOnly ? metaHTML : ''}`}
                     <div style="clear: both;"></div>
                     </div>
                     <div class="sp-chat-quick-react-wrap">
                         <button class="sp-chat-menu-reaction-btn sp-chat-react-action" data-id="${messageId}" data-emoji="${PRIMARY_REACTION}">${PRIMARY_REACTION}</button>
                         <div class="sp-chat-quick-react-menu">
                             ${SECONDARY_REACTIONS.map(emoji => `
                                 <button class="sp-chat-menu-reaction-btn sp-chat-react-action" data-id="${messageId}" data-emoji="${emoji}">${emoji}</button>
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
                                  <button class="sp-chat-menu-reaction-btn sp-chat-react-action" data-id="${messageId}" data-emoji="${emoji}">${emoji}</button>
                              `).join('')}
                          </div>
                          <button class="sp-chat-action-btn reply-btn" data-id="${messageId}">Reply</button>
                          ${canEdit && m.status !== 'sending' ? `
                              <button class="sp-chat-action-btn edit-btn" data-id="${messageId}">Edit</button>
                          ` : ''}
                          ${canEdit ? `
                              <button class="sp-chat-action-btn del-btn" data-id="${messageId}">Delete</button>
                          ` : ''}
                          ${safeText ? `
                              <button class="sp-chat-action-btn copy-btn" data-id="${messageId}">Copy text</button>
                          ` : ''}
                          ${imageAttachments.length > 0 ? (() => {
                              const firstImageIdx = parsedAttachments.indexOf(imageAttachments[0]);
                              return `
                                  <button class="sp-chat-action-btn copy-img-btn" data-id="${messageId}" data-index="${firstImageIdx}" style="${imageAttachments.length > 1 ? 'display:none;' : ''}">Copy image</button>
                                  <button class="sp-chat-action-btn dl-img-btn" data-id="${messageId}" data-index="${firstImageIdx}" style="${imageAttachments.length > 1 ? 'display:none;' : ''}">Download image</button>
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
                scrollContainer.scrollTop = scrollContainer.scrollHeight;
            });
        }

        msgList.querySelectorAll<HTMLElement>('.reply-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (msg) {
                    advanceComposer();
                    if (editingId) {
                        pendingAttachments = [];
                        updateAttachBannerUI();
                        input.value = '';
                        input.dispatchEvent(new Event('input'));
                    }
                    const attachments = parseChatAttachments(msg.attachment);
                    const first = attachments[0];
                    const { preview, width, height, url, hasImage } = first ?? {};
                    const isFile = first?.isFile;
                    const fileName = first?.name ?? "File";
                    const attachmentCount = attachments.length;
                    replyingTo = {
                        user: msg.user, text: msg.text, authorId: msg.authorId, isAdmin: msg.isAdmin,
                        hasAttachment: !!first, attachmentId: msg.id, messageId: msg.id,
                        preview, width, height, isFile, fileName, attachmentCount, url, hasImage
                    };
                    editingId = null;

                    let replyImgHTML = '';
                    if (first) {
                        if (isFile) {
                            replyImgHTML = `
                                <div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: transparent; flex-shrink: 0; margin-right: 4px;">
                                    <svg viewBox="0 0 24 24" style="width: 18px; height: 18px; stroke: #1db954; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
                                </div>
                            `;
                        } else {
                            const cachedUrl = imageCache.get(msg.id)?.[0];
                            const isLazy = hasImage && !cachedUrl;
                            const replyImgSrc = hasImage ? (cachedUrl ?? preview ?? `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 30' width='30' height='30' style='background:%231e1e1e;'%3E%3C/svg%3E`) : url;

                            const imgRatio = (width && height) ? (width / height) : 1;
                            const sizingStyle = imgRatio > 1
                                ? "height: 100%; width: auto; max-width: none;"
                                : "width: 100%; height: auto; max-height: none;";

                            replyImgHTML = `
                                <div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background-color: #1e1e1e; flex-shrink: 0; margin-right: 8px;">
                                    <img src="${escapeHTML(replyImgSrc)}" style="${sizingStyle} position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset; ${isLazy ? 'filter: blur(4px);' : ''}" />
                                </div>
                            `;
                        }
                    }

                    let replyTextContent = msg.text.trim();
                    if (!replyTextContent && first) {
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
                                <div style="font-size: 11px; color: #1db954; font-weight: 700; margin-bottom: 1px; line-height: 1.2;">Replying to ${escapeHTML(msg.user)}${msg.isAdmin ? '' : `<span style="opacity: 0.5; font-size: 0.85em; font-weight: 500; margin-left: 2px;">#${escapeHTML(getDiscriminator(msg.authorId))}</span>`}</div>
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
            const startEdit = async () => {
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (!msg) return;
                const revision = advanceComposer();
                const draft = input.value;
                const attachment = msg.attachment;
                const attachments = parseChatAttachments(msg.attachment);
                const needsFetch = attachments.some((p, idx) => (p?.hasImage === true || p?.hasFile === true) && !imageCache.get(msg.id)?.[idx]);

                if (needsFetch) {
                    chatPanel.style.cursor = 'wait';
                    try {
                        await fetchAttachmentUrls([{ id: msg.id, attachment }]);
                    } catch {
                        // The edit can still retain attachments by key.
                    } finally {
                        if (revision === composerRevision) chatPanel.style.cursor = '';
                    }
                }
                if (isClosed() || revision !== composerRevision || input.value !== draft) return;
                const current = serverMessages.find(m => m.id === msg.id);
                if (!current || current.attachment !== attachment || current.status === 'sending') return;

                editingId = current.id;
                replyingTo = null;
                input.value = current.text;
                input.dispatchEvent(new Event('input'));

                let replyImgHTML = '';
                let replyTextContent = current.text;
                const first = attachments[0];
                const cachedUrls = imageCache.get(msg.id);
                pendingAttachments = attachments.flatMap((p, idx) => {
                    if (!p) return [];
                    const url = p.hasImage || p.hasFile ? cachedUrls?.[idx] : p.url;
                    return p.key || url ? [{ ...p, url }] : [];
                });

                if (first) {
                    const isFile = first.isFile;
                    if (isFile) {
                            replyImgHTML = `<div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: transparent; flex-shrink: 0; margin-right: 4px;"><svg viewBox="0 0 24 24" style="width: 18px; height: 18px; stroke: #1db954; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg></div>`;
                    } else {
                        const cachedUrl = cachedUrls?.[0] ?? first.url;
                        const isLazy = !cachedUrl;
                        const replyImgSrc = cachedUrl ?? first.preview ?? `data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 30' width='30' height='30' style='background:%231e1e1e;'%3E%3C/svg%3E`;
                        const imgRatio = (first.width && first.height) ? (first.width / first.height) : 1;
                        const sizingStyle = imgRatio > 1 ? "height: 100%; width: auto; max-width: none;" : "width: 100%; height: auto; max-height: none;";
                        replyImgHTML = `<div style="position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background-color: #1e1e1e; flex-shrink: 0; margin-right: 8px;"><img src="${escapeHTML(replyImgSrc)}" style="${sizingStyle} position: relative; z-index: 1; margin: 0; flex-shrink: 0; object-fit: unset; ${isLazy ? 'filter: blur(4px);' : ''}" /></div>`;
                    }
                    if (!replyTextContent) {
                        replyTextContent = attachments.length > 1 ? `${attachments.length} files` : isFile ? first.name ?? "File" : "Photo";
                    }
                }
                updateAttachBannerUI();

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
            };
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                void startEdit();
            }, { signal });
        });

        msgList.querySelectorAll<HTMLElement>('.del-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (msg?.status === 'sending') {
                    msg.status = 'cancelled';
                    msg.abortController?.abort();
                    if (msg.isNew) {
                        serverMessages = serverMessages.filter(m => m.id !== msg.id);
                        renderMessages(true);
                    }
                    return;
                }
                if (!msg) return;
                messageToDelete = msg.id;
                delOverlay.style.display = 'flex';
            });
        });

        msgList.querySelectorAll<HTMLElement>('.copy-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (msg) void navigator.clipboard.writeText(msg.text).catch(() => undefined);
            });
        });

        msgList.querySelectorAll<HTMLElement>('.sp-chat-dots-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const actions = btn.closest<HTMLElement>('.sp-chat-actions');
                if (!actions) return;
                const menu = findChatMenu(actions);
                if (!menu) return;

                const isShowing = menu === openMenu;
                closeChatMenus();

                if (!isShowing) {
                    const copyImgBtn = menu.querySelector<HTMLElement>('.copy-img-btn');
                    const dlImgBtn = menu.querySelector<HTMLElement>('.dl-img-btn');
                    if (copyImgBtn && dlImgBtn) {
                        const msgEl = btn.closest<HTMLElement>('.sp-chat-msg');
                        const gallery = msgEl?.querySelector<HTMLElement>('.sp-chat-msg-gallery');
                        if (gallery) {
                            copyImgBtn.style.display = 'none';
                            dlImgBtn.style.display = 'none';
                        } else {
                            copyImgBtn.style.display = 'block';
                            dlImgBtn.style.display = 'block';
                        }
                    }

                    floatChatMenu(menu, actions);

                    const menuRect = menu.getBoundingClientRect();
                    const btnRect = btn.getBoundingClientRect();
                    menu.style.visibility = '';

                    const panelRect = chatPanel.getBoundingClientRect();

                    let top = btnRect.bottom + 4;
                    const left = btnRect.right - menuRect.width;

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
                }
            });
        });

        msgList.querySelectorAll<HTMLElement>('.copy-img-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (!msg) return;
                const imgSrc = getImageUrl(msg, parseInt(btn.dataset.index ?? "0", 10));
                if (!imgSrc) return;
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) return;
                    ctx.drawImage(img, 0, 0);
                    canvas.toBlob((blob) => {
                        if (blob) void navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).catch(() => undefined);
                    }, 'image/png');
                };
                img.src = imgSrc;
            });
        });

        msgList.querySelectorAll<HTMLElement>('.dl-img-btn').forEach(btn => {
            const downloadImage = async () => {
                const msg = serverMessages.find(m => m.id === btn.dataset.id);
                if (!msg) return;
                const idx = parseInt(btn.dataset.index ?? "0", 10);
                const imgSrc = getImageUrl(msg, idx);
                if (!imgSrc) return;

                const name = `attachment-${msg.id}-${idx}.png`;
                try {
                    if (window.showSaveFilePicker) {
                        const response = await request(imgSrc);
                        if (!response.ok) return;
                        const blob = await response.blob();
                        const fileHandle = await window.showSaveFilePicker({
                            suggestedName: name,
                            types: [{ description: 'Image', accept: { 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'] } }]
                        });
                        const writable = await fileHandle.createWritable();
                        await writable.write(blob);
                        await writable.close();
                    } else {
                        const link = document.createElement('a');
                        link.href = imgSrc;
                        link.download = name;
                        document.body.appendChild(link);
                        link.click();
                        link.remove();
                    }
                } catch (err) {
                    if (!isAbortError(err)) console.error("Download failed:", err);
                }
            };
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                void downloadImage();
            }, { signal });
        });
        msgList.querySelectorAll<HTMLElement>('.sp-chat-react-action').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeChatMenus();
                void toggleReaction(btn.dataset.id, btn.dataset.emoji);
            });
        });

        msgList.querySelectorAll<HTMLElement>('.sp-chat-reaction-pill').forEach(pill => {
            pill.addEventListener('click', (e) => {
                e.stopPropagation();
                if (e.target instanceof Element && e.target.closest('.sp-chat-reaction-tooltip')) return;
                void toggleReaction(pill.dataset.id, pill.dataset.emoji);
            });
        });
    };

    delNo.addEventListener('click', () => {
        messageToDelete = null;
        delOverlay.style.display = 'none';
    });

    const deleteMessage = async () => {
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
                body: JSON.stringify({ id, deviceId, adminToken: getAdminToken(), authorId: getCurrentAuthorId() })
            });

            if (res.ok) {
                serverMessages = serverMessages.filter(m => m.id !== id);
                imageCache.delete(id);
                serverMessages.forEach(m => {
                    if (m.replyTo) {
                        const reply = parseChatReply(m.replyTo);
                        if (reply?.messageId === id) {
                            m.replyTo = JSON.stringify({
                                ...reply, user: "Deleted", text: "Deleted message",
                                hasAttachment: false, attachmentId: null, preview: null, isDeleted: true
                            });
                        }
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
    };
    delYes.addEventListener('click', () => { void deleteMessage(); }, { signal });

    let pollTimer: Timer | undefined;
    let isFetchingMessages = false;
    let currentPollInterval = 10000;
    const MAX_POLL_INTERVAL = 60000;

    const scheduleNextPoll = () => {
        if (pollTimer) clearTimeout(pollTimer);
        if (isClosed()) return;
        pollTimer = setTimeout(() => { void fetchMessages(); }, currentPollInterval);
    };

    const resetPollInterval = () => {
        if (currentPollInterval > 10000) {
            currentPollInterval = 10000;
            scheduleNextPoll();
        }
    };

    const fetchMessages = async () => {
        if (isClosed() || isFetchingMessages) return;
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
            const headers = currentETag ? { 'If-None-Match': currentETag } : undefined;
            const res = await requestBackend(`${CHAT_API_URL}/messages`, { headers, signal });
            if (isClosed()) return;

            if (res.status === 304) {
                currentPollInterval = 10000;
                if (!isChatLoaded) isChatLoaded = true;
                return;
            }

            if (!res.ok) return;

            const msgs = await readChatMessages(res);
            if (initialFontLoadPromise) {
                await initialFontLoadPromise;
                initialFontLoadPromise = null;
            }
            if (isClosed()) return;

            currentETag = res.headers.get('ETag');

            const oldestInLatest = msgs.length > 0 ? msgs[0].timestamp : 0;
            const validIds = new Set(msgs.map(m => m.id));
            const newServerMessages = serverMessages.filter(m => {
                if (m.status === 'sending') return true;
                if (m.deviceId === deviceId && (Date.now() - m.timestamp < 120000)) return true;
                if (m.timestamp < oldestInLatest || validIds.has(m.id)) return true;
                imageCache.delete(m.id);
                return false;
            });
            let changed = newServerMessages.length !== serverMessages.length;

            for (const inMsg of msgs) {
                const idx = newServerMessages.findIndex(m => m.id === inMsg.id);
                if (idx > -1) {
                    const oldMsg = newServerMessages[idx];

                    if (oldMsg.status === 'sending' || oldMsg.status === 'deleting' || oldMsg.status === 'cancelled') {
                        continue;
                    }

                    if (oldMsg.deviceId) inMsg.deviceId = oldMsg.deviceId;

                    if (oldMsg.pendingReactionUntil && oldMsg.pendingReactionUntil > Date.now()) {
                        inMsg.reactions = oldMsg.reactions;
                        inMsg.pendingReactionUntil = oldMsg.pendingReactionUntil;
                    }

                    if (oldMsg.status === 'sent' || oldMsg.text !== inMsg.text || oldMsg.edited !== inMsg.edited || oldMsg.attachment !== inMsg.attachment || oldMsg.replyTo !== inMsg.replyTo || oldMsg.reactions !== inMsg.reactions) {
                        if (oldMsg.attachment !== inMsg.attachment) imageCache.delete(inMsg.id);
                        newServerMessages[idx] = inMsg;
                        changed = true;
                    }
                } else {
                    newServerMessages.push(inMsg);
                    changed = true;
                }
            }

            const isFirstLoad = serverMessages.length === 0;
            if (changed || (isFirstLoad && msgs.length > 0)) {
                serverMessages = sortMessagesByTime(newServerMessages);
                renderMessages(!isFirstLoad);
                currentPollInterval = 10000;
            } else {
                currentPollInterval = Math.min(currentPollInterval + 10000, MAX_POLL_INTERVAL);
            }

            if (!isChatLoaded) {
                isChatLoaded = true;
                if (serverMessages.length === 0) renderMessages();
                flushQueuedMessages();
            }
        } catch (e) {
            if (!isClosed()) {
                console.warn("Failed to fetch chat", e);
                currentPollInterval = Math.min(currentPollInterval + 10000, MAX_POLL_INTERVAL);
            }
        } finally {
            isFetchingMessages = false;
            scheduleNextPoll();
        }
    };

    const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            if (mutation.attributeName === 'class' && chatPanel.classList.contains('visible')) {
                currentPollInterval = 10000;
                void fetchMessages();

                const start = performance.now();
                const forceBottom = (time: number) => {
                    if (isClosed()) return;
                    scrollContainer.scrollTop = scrollContainer.scrollHeight;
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
            void fetchMessages();
        }
    }, { signal });

    const inputContainerObj = chatPanel.querySelector<HTMLElement>('.sp-chat-input-container');
    const inputContainerObserver = new ResizeObserver(() => {
        const footer = document.querySelector<HTMLElement>('.boxsmix-settings-footer');
        if (footer && inputContainerObj) {
            resizeChatSettingsFooter(footer, inputContainerObj, input, replyBanner, attachBanner);
        }
    });
    if (inputContainerObj) inputContainerObserver.observe(inputContainerObj);

    const refreshProfile = (storage: ChatPanelOptions['storage']) => {
        if (storage !== localStorage || isClosed()) return;
        updatePlaceholder();
        renderMessages(true);
    };

    chatPanel.cleanup = () => {
        if (isClosed()) return;
        cleanedUpPanels.add(chatPanel);
        chatPanelAbortController.abort();
        if (pollTimer) clearTimeout(pollTimer);
        if (attachmentTimer) clearTimeout(attachmentTimer);
        if (scrollStopTimer) clearTimeout(scrollStopTimer);
        if (jumpBackTimer) clearTimeout(jumpBackTimer);
        observer.disconnect();
        msgListResizeObserver.disconnect();
        attachmentObserver.disconnect();
        inputContainerObserver.disconnect();
        removeImageViewer?.();
        if (refreshChatProfile === refreshProfile) refreshChatProfile = undefined;

        for (const menu of menuOrigins.keys()) menu.remove();
        menuOrigins.clear();
        openMenu = null;

        const footer = document.querySelector<HTMLElement>('.boxsmix-settings-footer');
        if (footer) {
            if (footer.dataset.defaultHeight) {
                footer.style.height = footer.dataset.defaultHeight;
            } else {
                footer.style.height = '';
            }
        }
        flushQueuedMessages();
    };

    chatPanel.addEventListener('mouseenter', resetPollInterval, { signal });
    input.addEventListener('focus', () => {
        resetPollInterval();
        updatePlaceholder();
    }, { signal });

    scrollBottomBtn.addEventListener('click', () => {
        if (jumpBackId) {
            const el = scrollContainer.querySelector<HTMLElement>(`.sp-chat-msg[data-id="${CSS.escape(jumpBackId)}"]`);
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
    }, { signal });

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
                if (isClosed()) return;
                closeChatMenus();
                updateScrollBtnState();

                if (scrollContainer.scrollTop < 10 && hasMoreMessages && !isFetchingOlder && serverMessages.length > 0) {
                    isFetchingOlder = true;

                    const fetchOlderMessages = async () => {
                        const loadMoreEl = msgList.querySelector<HTMLElement>('#sp-chat-load-more');
                        const prevHeight = scrollContainer.scrollHeight;
                        if (loadMoreEl) loadMoreEl.style.display = 'flex';
                        scrollContainer.scrollTop += (scrollContainer.scrollHeight - prevHeight);

                        const oldest = serverMessages[0].timestamp;
                        let newOlder: Array<ChatMessage> = [];

                        try {
                            const res = await requestBackend(`${CHAT_API_URL}/messages?before=${oldest}`, { signal });
                            if (res.ok && !isClosed()) {
                                const olderMsgs = await readChatMessages(res);
                                if (isClosed()) return;
                                if (olderMsgs.length < 40) hasMoreMessages = false;

                                if (olderMsgs.length > 0) {
                                    newOlder = olderMsgs.filter(om => !serverMessages.some(sm => sm.id === om.id));
                                    serverMessages = [...newOlder, ...serverMessages];
                                }
                            }
                        } catch (e) {
                            if (!isClosed()) console.error("Failed to load older messages", e);
                        } finally {
                            isFetchingOlder = false;
                        }
                        if (isClosed()) return;
                        if (newOlder.length > 0) {
                            const currentScrollTop = scrollContainer.scrollTop;
                            const currentScrollHeight = scrollContainer.scrollHeight;
                            renderMessages(true);
                            scrollContainer.scrollTop = currentScrollTop + (scrollContainer.scrollHeight - currentScrollHeight);
                        } else {
                            if (loadMoreEl) {
                                const prevH = scrollContainer.scrollHeight;
                                loadMoreEl.style.display = 'none';
                                scrollContainer.scrollTop += (scrollContainer.scrollHeight - prevH);
                            }
                        }
                    };
                    void fetchOlderMessages();
                }
                scrollTicking = false;
            });
            scrollTicking = true;
        }
    }, { passive: true, signal });

    const toggleReaction = async (msgId: string | undefined, emoji: string | undefined) => {
        if (!msgId || !emoji) return;
        const msg = serverMessages.find(m => m.id === msgId);
        if (!msg) return;

        const reactionsData = readChatReactions(msg.reactions);

        const currentReaction = reactionsData[deviceId];
        const isRemoving = currentReaction?.emoji === emoji;
        const newEmoji = isRemoving ? null : emoji;

        if (isRemoving) {
            delete reactionsData[deviceId];
        } else {
            reactionsData[deviceId] = { emoji, name: getCurrentName() };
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
        } catch {
            msg.reactions = oldReactions;
            msg.pendingReactionUntil = 0;
            const st = scrollContainer.scrollTop;
            renderMessages(true);
            scrollContainer.scrollTop = st;
        }
    };

    const performSend = async ({ tempMsg, text, replyPayload, attachmentPayload }: QueuedMessage) => {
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
                        adminToken: getAdminToken(),
                        deviceId
                    }),
                    signal: tempMsg.abortController?.signal
                });

                if (res.ok) {
                    tempMsg.status = 'sent';

                    if (attachmentPayload) {
                        try {
                            const data: unknown = await res.json();
                            if (isObject(data)) {
                                if (typeof data.attachment === 'string') tempMsg.attachment = data.attachment;
                                else if (data.attachment === null) tempMsg.attachment = null;
                            }
                        } catch {
                            // Keep the local attachment until polling returns the server copy.
                        }
                    }

                    renderMessages(true);
                    return;
                }

                if (res.status >= 400 && res.status < 500) {
                    if (res.status === 429 && !isClosed()) {
                        showNotification("Rate limit exceeded. Please slow down.", true);
                        if (!input.value && text) {
                            input.value = text;
                            input.dispatchEvent(new Event('input'));
                        }
                        if (attachmentPayload && pendingAttachments.length === 0) {
                            pendingAttachments = parseChatAttachments(attachmentPayload).filter(p => p !== undefined);
                            updateAttachBannerUI();
                        }
                    } else {
                        console.error("Server rejected the message:", res.status);
                    }
                    break;
                }
            } catch (e) {
                if (isAbortError(e)) return;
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

    const flushQueuedMessages = () => {
        const queued = queuedMessages;
        queuedMessages = [];
        for (const message of queued) void performSend(message);
    };

    const saveEdit = async (msg: ChatMessage, text: string, attachmentPayload: string | null) => {
        const previous = { text: msg.text, attachment: msg.attachment, edited: msg.edited, editedAt: msg.editedAt, status: msg.status };
        const previousUrls = imageCache.get(msg.id);
        const editController = new AbortController();
        msg.abortController = editController;
        msg.text = text;
        if (attachmentPayload) {
            imageCache.set(msg.id, pendingAttachments.map(p => p.url));
            msg.attachment = JSON.stringify(pendingAttachments.map(({ url, ...metadata }) => {
                if (!url?.startsWith('data:')) return metadata;
                return metadata.isFile ? { ...metadata, hasFile: true } : { ...metadata, hasImage: true };
            }));
        } else {
            msg.attachment = null;
            imageCache.delete(msg.id);
        }
        msg.status = 'sending';
        msg.edited = true;
        msg.editedAt = Date.now();
        renderMessages(true);

        try {
            const res = await fetchWithRetry(`${CHAT_API_URL}/edit`, {
                method: 'POST',
                headers: { ...chatAuthorization, 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: msg.id, text, attachment: attachmentPayload, deviceId, adminToken: getAdminToken(), authorId: getCurrentAuthorId() }),
                signal: editController.signal
            });
            if (!res.ok) throw new Error(`Chat edit returned ${res.status}`);

            const data: unknown = await res.json().catch(() => undefined);
            if (msg.abortController !== editController) return;
            if (isObject(data)) {
                if (typeof data.editedAt === 'number') msg.editedAt = data.editedAt;
                if (typeof data.attachment === 'string') msg.attachment = data.attachment;
                else if (data.attachment === null) msg.attachment = null;
            }
            msg.status = 'sent';
        } catch (error) {
            if (msg.abortController !== editController) return;
            Object.assign(msg, previous);
            if (previousUrls) imageCache.set(msg.id, previousUrls);
            else imageCache.delete(msg.id);
            if (!isAbortError(error)) console.error("Edit failed", error);
        } finally {
            if (msg.abortController === editController) {
                delete msg.abortController;
                renderMessages(true);
            }
        }
    };

    const handleSend = () => {
        const text = input.value.trim();
        const msgToEdit = editingId ? serverMessages.find(m => m.id === editingId) : undefined;
        if (isClosed() || (editingId && !msgToEdit) || (!text && pendingAttachments.length === 0)) return;

        advanceComposer();
        input.value = "";
        input.style.height = "40px";
        input.style.overflowY = "hidden";
        sendBtn.disabled = true;

        const serverPayloadAttachments = pendingAttachments.map(p => {
            if (p.url?.startsWith('data:')) return p;
            return { key: p.key };
        });
        const attachmentPayload = serverPayloadAttachments.length > 0 ? JSON.stringify(serverPayloadAttachments) : null;

        if (msgToEdit) {
            void saveEdit(msgToEdit, text, attachmentPayload);
            editingId = null;
        } else {
            const replyPayload = replyingTo ? JSON.stringify(replyingTo) : null;
            const realId = crypto.randomUUID();

            if (attachmentPayload) {
                imageCache.set(realId, pendingAttachments.map(p => p.url));
            }

            const tempMsg: ChatMessage = {
                id: realId,
                text, user: getCurrentName(), authorId: getCurrentAuthorId(),
                replyTo: replyPayload, attachment: attachmentPayload, timestamp: Date.now(),
                deviceId, status: 'sending', isAdmin: !!getAdminToken(),
                isNew: true,
                abortController: new AbortController()
            };

            serverMessages.push(tempMsg);
            renderMessages();
            setTimeout(() => { scrollContainer.scrollTop = scrollContainer.scrollHeight; }, 50);

            const queued = { tempMsg, text, replyPayload, attachmentPayload };
            if (isChatLoaded) {
                void performSend(queued);
            } else {
                queuedMessages.push(queued);
            }
        }

        replyingTo = null;
        pendingAttachments = [];
        updateAttachBannerUI();
        replyBanner.style.display = 'none';
        sendBtn.disabled = false;
        input.focus();
    };

    sendBtn.addEventListener('click', handleSend, { signal });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    });

    replyText.style.cursor = 'pointer';
    replyText.addEventListener('click', () => {
        const targetId = editingId ?? replyingTo?.messageId;
        if (targetId) {
            const el = scrollContainer.querySelector<HTMLElement>(`.sp-chat-msg[data-id="${CSS.escape(targetId)}"]`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.remove('sp-chat-msg-highlight');
                void el.offsetWidth;
                el.classList.add('sp-chat-msg-highlight');
            }
        }
    });

    replyCancel.addEventListener('click', () => {
        advanceComposer();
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

    refreshChatProfile = refreshProfile;
    document.body.appendChild(chatPanel);
    void fetchMessages();
    return chatPanel;
}
