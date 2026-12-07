import { spinnerDownIconSvg } from '../icons.ts'

const chatSendIconSvg = `<svg width="25" height="25" viewBox="0 0 24 24" fill="none"><path d="M11.5 12H5.419M5.246 12.797L4.242 15.799C3.691 17.442 3.416 18.264 3.614 18.77C3.785 19.21 4.153 19.543 4.608 19.67C5.131 19.816 5.922 19.46 7.502 18.749L17.637 14.189C19.18 13.494 19.951 13.147 20.19 12.665C20.397 12.246 20.397 11.754 20.19 11.335C19.951 10.853 19.18 10.506 17.637 9.811L7.485 5.243C5.909 4.534 5.121 4.179 4.598 4.325C4.144 4.451 3.776 4.783 3.604 5.222C3.406 5.727 3.678 6.547 4.222 8.188L5.248 11.279C5.342 11.561 5.389 11.702 5.407 11.846C5.423 11.974 5.423 12.103 5.407 12.231C5.388 12.375 5.341 12.516 5.246 12.797Z" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`

export const chatPanelMarkup = `
        <style>
          #boxsmix-chat-panel { display: flex; flex-direction: column; background-color: #181818; border: 2px solid #282828; border-radius: 30px; overflow: hidden; position: fixed; width: 380px; height: 75vh; max-height: 675px; z-index: 2004; box-shadow: 0 16px 24px rgba(0,0,0,.3), 0 6px 8px rgba(0,0,0,.2); opacity: 0; transition: opacity 0.2s ease; pointer-events: none; }
          #boxsmix-chat-panel, #boxsmix-chat-panel * { font-family: 'Noto Color Emoji', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important; }
          #boxsmix-chat-panel.visible { opacity: 1; pointer-events: auto; }
          .sp-chat-header { display: flex; justify-content: space-between; align-items: center; padding: 15px 16px 15px 20px; border-bottom: 1px solid #282828; background: #181818; }
          .sp-chat-title-link { display: flex; align-items: center; gap: 6px; text-decoration: none !important; cursor: pointer; outline: none; }
          .sp-chat-title-link:focus, .sp-chat-title-link:active { outline: none; }
          .sp-chat-title-link:hover .sp-chat-title { text-decoration: underline !important; }
          .sp-chat-title { color: white; font-weight: 700; font-size: 16px; text-decoration: none !important; pointer-events: none; }
          .sp-chat-ext-icon { display: flex; align-items: center; color: #b3b3b3; width: 12px; height: 12px; }
          .sp-chat-ext-icon svg { width: 100%; height: 100%; }
          .sp-chat-header-btn { background: transparent; border: none; color: #b3b3b3; border-radius: 50%; width: 32px; height: 32px; margin: -5px -4px -5px 0; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: background-color 0.2s, color 0.2s; }
          .sp-chat-header-btn:hover { background: rgba(255,255,255,0.1); color: white; }
          #sp-chat-name-overlay { display: none; position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0, 0, 0, 0.6); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); z-index: 2000; justify-content: center; align-items: center; }
          #sp-chat-name-box { background: #282828; border: 1px solid #3e3e3e; border-radius: 25px; padding: 20px; display: flex; flex-direction: column; gap: 12px; width: 260px; box-shadow: 0 10px 40px rgba(0,0,0,0.5); }
          #sp-chat-name-input { background: #181818; border: 1px solid #555; color: white; padding: 8px 12px; border-radius: 6px; outline: none; font-size: 13px; font-family: inherit; }
          #sp-chat-name-input:focus { border-color: #1db954; }
          .sp-chat-messages-scroll { flex: 1; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #333333 transparent; min-height: 0; display: block; overscroll-behavior-y: contain; will-change: scroll-position; }
          .sp-chat-messages-scroll.sp-is-scrolling .sp-chat-msg { pointer-events: none !important; }
          .sp-chat-messages { display: flex; flex-direction: column; justify-content: flex-end; min-height: 100%; padding: 15px 12px 2px; box-sizing: border-box; }
          .sp-chat-msg { position: relative; display: flex; flex-direction: row; width: 100%; padding-bottom: 12px; gap: 8px; align-items: flex-start; }
          .sp-chat-msg:not(.sp-chat-msg-continued)::before { content: ''; position: absolute; top: 0; left: -8px; width: 9px; height: 12px; background-color: #282828; -webkit-mask-image: url("data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 12'%3E%3Cpath d='M 9 0 L 0 0 C 4 0 9 8 9 12 Z'/%3E%3C/svg%3E"); -webkit-mask-repeat: no-repeat; mask-image: url("data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 12'%3E%3Cpath d='M 9 0 L 0 0 C 4 0 9 8 9 12 Z'/%3E%3C/svg%3E"); mask-repeat: no-repeat; }
          .sp-chat-msg.sp-chat-msg-me:not(.sp-chat-msg-continued)::before { background-color: #193222; }
          .sp-chat-msg:hover, .sp-chat-msg:has(.sp-chat-actions.active) { z-index: 50; }
          .sp-chat-msg.sp-chat-msg-group { padding-bottom: 4px; }
          .sp-chat-msg.sp-chat-msg-group .sp-chat-bubble { border-bottom-left-radius: 6px; }
          .sp-chat-msg.sp-chat-msg-continued .sp-chat-bubble { border-top-left-radius: 6px; }
          .sp-chat-msg:not(.sp-chat-msg-continued) .sp-chat-bubble { border-top-left-radius: 0; }
          .sp-chat-bubble { font-family: 'Noto Color Emoji', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #282828; color: white; padding: 6px 10px; border-radius: 14px; font-size: 13px; line-height: 1.5; word-break: break-word; min-width: 60px; max-width: 85%; display: block; overflow: visible; user-select: text; -webkit-user-select: text; }
          .sp-chat-msg.sp-chat-msg-me .sp-chat-bubble { background: #193222; }
          .sp-chat-author { font-size: 12px; color: #1db954; font-weight: 700; margin-bottom: 2px; line-height: 1.2; }
          .sp-chat-reply-ref { border-left: 3px solid; padding: 4px 8px; border-radius: 5px; margin-bottom: 4px; display: flex; flex-direction: row; gap: 8px; align-items: center; overflow: hidden; min-width: 170px; box-sizing: border-box; }
          .sp-chat-reply-content { display: flex; flex-direction: column; overflow: hidden; flex: 1; min-width: 0; }
          .sp-chat-reply-img-wrapper { position: relative; width: 30px; height: 30px; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; background-color: #1e1e1e; flex-shrink: 0; margin-left: -2px; }
          .sp-chat-reply-img { position: relative; z-index: 1; }
          .sp-chat-reply-author { font-size: 11px; color: #1db954; font-weight: 700; margin-bottom: 1px; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 0; min-width: 100%; }
          .sp-chat-reply-text { font-size: 12px; color: #b3b3b3; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 0; min-width: 100%; }
          .sp-chat-text { margin-bottom: 0; display: block; }
          .sp-chat-meta { float: right; display: inline-flex; justify-content: flex-end; align-items: center; gap: 4px; margin-top: 5px; margin-left: 10px; }
          .sp-chat-msg.image-only-msg .sp-chat-meta { position: absolute; bottom: 6px; right: 6px; background: rgba(0,0,0,0.4); border-radius: 10px; padding: 2px 6px; margin: 0 -2px -2px 0; opacity: 0; transition: opacity 0.1s ease; pointer-events: none; z-index: 5; }
          .sp-chat-msg.image-only-msg:hover .sp-chat-meta { opacity: 1; }
          .sp-chat-msg.image-only-msg .sp-chat-meta .sp-chat-time, .sp-chat-msg.image-only-msg .sp-chat-meta .sp-chat-edited { color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,0.8); }
          .sp-chat-msg.image-only-msg .sp-chat-status-icon svg { stroke: #fff; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.8)); }
          .sp-chat-edited { font-size: 10px; color: rgba(255,255,255,0.4); }
          .sp-chat-time { font-size: 10px; color: #888; }
          .sp-chat-status-icon { display: flex; align-items: center; justify-content: center; }
          .sp-chat-status-icon svg { width: 10px; height: 10px; stroke: #888; opacity: 0.8; display: block; margin-bottom: 2px; }
          .sp-chat-msg:has(.sp-chat-actions.active) { z-index: 2000; }
          .sp-chat-actions { position: relative; opacity: 0; transition: opacity 0.1s ease-in-out; flex-shrink: 0; margin-top: 2px; margin-left: -4px; z-index: 1; }
          .sp-chat-msg:hover .sp-chat-actions { opacity: 1; z-index: 10; }
          .sp-chat-actions.active { opacity: 1; z-index: 1000; }
          .sp-chat-quick-react-wrap { position: absolute; bottom: -8px; right: -8px; opacity: 0; visibility: hidden; pointer-events: none; display: flex; flex-direction: column-reverse; align-items: center; gap: 0; z-index: 10; background: #282828; border: 1px solid #3e3e3e; border-radius: 24px; padding: 2px; box-shadow: 0 2px 6px rgba(0,0,0,0.3); transform: scale(0.65); transform-origin: 50% calc(100% - 16px); transition: opacity 0.2s ease 0.2s, transform 0.2s ease 0.2s, visibility 0s 0.4s; }
          .sp-chat-quick-react-wrap.open-down { bottom: auto; top: calc(100% - 24px); flex-direction: column; transform-origin: 50% 16px; }
          .sp-chat-quick-react-wrap::before { content: ''; position: absolute; top: -15px; bottom: 0; left: -15px; right: -5px; z-index: -1; }
          .sp-chat-quick-react-wrap.open-down::before { top: 0; bottom: -15px; }
          @keyframes spChatQrWrapEnter { 0% { opacity: 0; } }
          @keyframes spChatQrWrapHover { 0% { transform: scale(0.65); box-shadow: 0 2px 6px rgba(0,0,0,0.3); } }
          @keyframes spChatQrMenuEnter { 0% { height: 0; opacity: 0; } }
          .sp-chat-bubble-wrap:hover .sp-chat-quick-react-wrap { opacity: 1; visibility: visible; pointer-events: auto; transition: opacity 0.1s ease 0.5s, transform 0.1s ease, visibility 0s 0.5s; animation: spChatQrWrapEnter 0.1s ease 0.5s backwards; }
          .sp-chat-msg:has(.sp-chat-actions.active) .sp-chat-quick-react-wrap { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; transition: opacity 0.2s ease !important, visibility 0s 0s !important; }
          .sp-chat-quick-react-wrap:hover { z-index: 100; transform: scale(1); gap: 0; box-shadow: 0 4px 12px rgba(0,0,0,0.4); transition: opacity 0.1s ease, transform 0.15s cubic-bezier(0.2, 0.8, 0.2, 1); animation: spChatQrWrapHover 0.15s cubic-bezier(0.2, 0.8, 0.2, 1) backwards; }
          .sp-chat-quick-react-menu { display: flex; flex-direction: column-reverse; gap: 2px; height: 0; opacity: 0; overflow: hidden; pointer-events: none; margin-bottom: 0; margin-top: 0; transition: height 0.2s ease-in-out, opacity 0.15s ease-in-out, margin-bottom 0.2s ease-in-out, margin-top 0.2s ease-in-out; }
          .sp-chat-quick-react-wrap.open-down .sp-chat-quick-react-menu { flex-direction: column; }
          .sp-chat-quick-react-wrap:hover .sp-chat-quick-react-menu { height: 178px; opacity: 1; pointer-events: auto; margin-bottom: -1px; transition: height 0.3s ease-in-out 0.15s, opacity 0.25s ease-in-out 0.15s, margin-bottom 0.25s ease-in-out 0.15s; animation: spChatQrMenuEnter 0.3s ease-in-out 0.15s backwards; }
          .sp-chat-quick-react-wrap.open-down:hover .sp-chat-quick-react-menu { margin-bottom: 0; margin-top: -1px; transition: height 0.3s ease-in-out 0.15s, opacity 0.25s ease-in-out 0.15s, margin-top 0.25s ease-in-out 0.15s; animation: spChatQrMenuEnter 0.3s ease-in-out 0.15s backwards; }
          .sp-chat-menu-reactions { position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%); display: flex; flex-direction: row; gap: 2px; background: #282828; border: 1px solid #3e3e3e; border-radius: 24px; padding: 4px; box-shadow: 0 -2px 12px rgba(0,0,0,0.4); }
          .sp-chat-menu.open-up .sp-chat-menu-reactions { bottom: auto; top: calc(100% + 8px); box-shadow: 0 4px 12px rgba(0,0,0,0.4); }
          .sp-chat-menu-reaction-btn { font-family: 'Noto Color Emoji', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important; line-height: 1 !important; margin: 0 !important; padding: 0 0 2px 0 !important; box-sizing: border-box !important; flex-shrink: 0 !important; background: transparent !important; border: none !important; cursor: pointer !important; width: 28px !important; height: 28px !important; min-height: 28px !important; max-height: 28px !important; border-radius: 50% !important; font-size: 16px !important; transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1); display: flex !important; align-items: center !important; justify-content: center !important; user-select: none; will-change: transform; backface-visibility: hidden; transform: translateZ(0) scale(1); box-shadow: none !important; }
          .sp-chat-menu-reaction-btn:hover { transform: translateZ(0) scale(1.25) !important; }
          .sp-chat-reactions { display: inline-flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; align-items: center; max-width: 100%; box-sizing: border-box; vertical-align: middle; }
          .sp-chat-reaction-pill { font-family: 'Noto Color Emoji', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: rgba(255,255,255,0.08); border: 1px solid transparent; border-radius: 12px; padding: 2px 6px; font-size: 11px; color: #b3b3b3; display: flex; align-items: center; gap: 4px; cursor: pointer; transition: all 0.2s ease; position: relative; user-select: none; }
          .sp-chat-reaction-pill:hover { background: rgba(255,255,255,0.15); color: white; z-index: 100; }
          .sp-chat-reaction-pill.has-me { background: rgba(29, 185, 84, 0.15); border-color: rgba(29, 185, 84, 0.4); color: #1db954; }
          .sp-chat-reaction-pill.has-me:hover { background: rgba(29, 185, 84, 0.25); border-color: rgba(29, 185, 84, 0.6); }
          .sp-chat-reaction-tooltip { position: absolute; bottom: calc(100% + 8px); left: -6px; transform: translateZ(0) translateY(4px) scale(0.95); background: #282828; border: 1px solid #3e3e3e; border-radius: 8px; padding: 8px 10px; font-size: 11px; color: white; opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 0.15s ease, transform 0.15s ease, visibility 0s 0.15s; box-shadow: 0 8px 24px rgba(0,0,0,0.6); z-index: 100; width: max-content; min-width: 100px; max-width: 250px; white-space: nowrap; text-align: left; transform-origin: bottom left; cursor: default; will-change: transform, opacity; backface-visibility: hidden; }
          .sp-chat-reaction-tooltip::after { content: ''; position: absolute; top: 100%; left: 18px; border-width: 5px; border-style: solid; border-color: #3e3e3e transparent transparent transparent; }
          .sp-chat-reaction-tooltip::before { content: ''; position: absolute; top: 100%; left: 19px; border-width: 4px; border-style: solid; border-color: #282828 transparent transparent transparent; z-index: 1; }
          .sp-chat-reaction-pill:hover .sp-chat-reaction-tooltip { opacity: 1; visibility: visible; pointer-events: auto; transform: translateZ(0) translateY(0) scale(1); transition: opacity 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) 0.4s, transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) 0.4s, visibility 0s 0.4s; }
          .sp-chat-msg:hover .sp-chat-actions { opacity: 1; z-index: 10; }
          .sp-chat-actions.active { opacity: 1; z-index: 1000; }
          .sp-chat-dots-btn { background: transparent; border: none; color: #b3b3b3; cursor: pointer; padding: 5px 2px; border-radius: 6px; display: flex; align-items: center; justify-content: center; transition: background-color 0.2s, color 0.2s; }
          .sp-chat-dots-btn:hover { color: white; background: rgba(255,255,255,0.1); }
          .sp-chat-dots-btn svg { width: 16px; height: 16px; fill: currentColor; }
          @keyframes spChatMenuEnter { 0% { opacity: 0; transform: scale(0.85); } 100% { opacity: 1; transform: scale(1); } }
          @keyframes spChatMenuLeave { 0% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(1); } }
          .sp-chat-menu { display: none; position: absolute; right: 0; background: #282828; border: 1px solid #3e3e3e; border-radius: 8px; flex-direction: column; padding: 6px; gap: 2px; box-shadow: 0 8px 24px rgba(0,0,0,0.6); z-index: 3000; min-width: 140px; will-change: transform, opacity; }
          .sp-chat-menu.show { display: flex; animation: spChatMenuEnter 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) forwards; pointer-events: auto; }
          .sp-chat-menu.closing { display: flex; animation: spChatMenuLeave 0.15s ease forwards; pointer-events: none; }
          .sp-chat-menu.open-down { top: 100%; margin-top: 4px; }
          .sp-chat-menu.open-up { bottom: 100%; margin-bottom: 4px; }
          .sp-chat-action-btn { background: transparent !important; border: none !important; color: #b3b3b3 !important; font-size: 12px !important; font-weight: 500 !important; cursor: pointer !important; padding: 6px 10px !important; border-radius: 4px !important; transition: color 0.2s, background-color 0.2s; text-align: left !important; width: 100% !important; white-space: nowrap !important; height: auto !important; min-height: unset !important; box-shadow: none !important; }
          .sp-chat-action-btn:hover { color: white !important; background-color: rgba(255,255,255,0.1) !important; }
          .sp-chat-action-btn.del-btn:hover { color: #e53935 !important; background-color: rgba(229,57,53,0.1) !important; }
          .sp-chat-date-separator { display: flex; justify-content: center; margin: 4px 0 11px 0; width: 100%; }
          .sp-chat-date-separator span { background: rgba(255,255,255,0.1); color: #b3b3b3; font-size: 11px; font-weight: 500; padding: 4px 10px; border-radius: 12px; }
          .sp-chat-input-container { padding: 10px 12px; border-top: 1px solid #282828; background: #181818; display: flex; flex-direction: column; gap: 8px; flex-shrink: 0; }
          #sp-chat-reply-banner { display: flex; justify-content: space-between; align-items: center; background: #282828; padding: 8px 14px; border-radius: 8px; font-size: 12px; color: #1db954; font-weight: 500; }
          #sp-chat-reply-cancel { background: none; border: none; color: #b3b3b3; cursor: pointer; font-size: 18px; line-height: 1; }
          #sp-chat-reply-cancel:hover { color: white; }
          .sp-chat-input-row { display: flex; gap: 0; align-items: flex-end; position: relative; }
          #sp-chat-input { flex: 1; min-width: 0; background: transparent !important; border: none !important; border-radius: 0 !important; box-shadow: none !important; padding: 10px 6px 10px 40px !important; color: white !important; font-size: 13px; outline: none !important; resize: none; overflow-y: hidden; height: 40px; min-height: 40px; max-height: 120px; font-family: inherit; line-height: 18px; box-sizing: border-box; margin: 0; scrollbar-width: none; }
          #sp-chat-input::-webkit-scrollbar { display: none; }
          #sp-chat-upload-btn { position: absolute; bottom: 4px; background: transparent; border: none; border-radius: 50%; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; cursor: pointer; color: white; transition: color 0.1s ease-in-out, background-color 0.15s; padding: 0; margin: 0; }
          #sp-chat-upload-btn::after, #sp-chat-send-btn::after { content: ''; position: absolute; top: -6px; bottom: -6px; left: -6px; right: -6px; }
          #sp-chat-upload-btn:hover { color: #1ED760; }
          #sp-chat-upload-btn:hover svg { stroke: #1ED760; }
          #sp-chat-upload-btn:active, #sp-chat-send-btn:active:not(:disabled) { background: rgba(255, 255, 255, 0.15); }
          #sp-chat-upload-btn svg { width: 18px; height: 18px; stroke: currentColor; pointer-events: none; transition: stroke 0.1s ease-in-out; }
          .sp-chat-attachment { width: calc(100% + 21px); max-width: calc(100% + 21px); height: auto; max-height: 275px; display: block; border-radius: 0; margin-top: 2px; margin-bottom: 6px; margin-left: -11px; margin-right: -10px; object-fit: contain; cursor: pointer; }
          .sp-chat-attachment, .sp-chat-attachment-bg, .sp-chat-reply-img, .sp-chat-preview-img { user-select: none; -webkit-user-select: none; -webkit-user-drag: none; }
          .sp-chat-attachment.lazy-attachment { filter: blur(16px); }
          .sp-chat-reply-img.lazy-attachment { filter: blur(4px); }
          #sp-chat-send-btn { position: relative; background: transparent; border: none; border-radius: 50%; width: 32px; height: 32px; min-width: 32px; min-height: 32px; display: flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; padding: 0; color: white; transition: color 0.1s ease-in-out, background-color 0.15s; margin: 0 0 4px 0; }
          #sp-chat-send-btn:hover:not(:disabled) { color: #1ED760; }
          #sp-chat-send-btn:hover:not(:disabled) svg path { stroke: #1ED760; }
          #sp-chat-send-btn:disabled { background: transparent; cursor: not-allowed; opacity: 0.5; }
          #sp-chat-send-btn:disabled svg path { stroke: #888; }
          #sp-chat-send-btn svg { margin-right: -2px; pointer-events: none; }
          #sp-chat-send-btn svg path { stroke: currentColor; transition: stroke 0.1s ease-in-out; }
          #sp-chat-del-overlay { display: none; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); background: #282828; border: 1px solid #3e3e3e; border-radius: 25px; z-index: 1000; flex-direction: column; align-items: center; justify-content: center; gap: 16px; padding: 20px; box-shadow: 0 5px 15px 0px rgb(0 0 0 / 40%); }
          .sp-chat-del-title { color: white; font-size: 14px; font-weight: 600; }
          .sp-chat-del-btns { display: flex; gap: 10px; }
          .sp-chat-del-btn-yes { background: #e53935; color: white; border: none; padding: 8px 20px; border-radius: 20px; font-weight: 700; cursor: pointer; font-size: 13px; }
          .sp-chat-del-btn-yes:hover { background: #f44336; }
          .sp-chat-del-btn-no { background: #444; color: white; border: none; padding: 8px 20px; border-radius: 20px; font-weight: 700; cursor: pointer; font-size: 13px; }
          .sp-chat-del-btn-no:hover { background: #555; }
          #sp-chat-upload-overlay-backdrop { display: none; position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0, 0, 0, 0.6); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); z-index: 1000; justify-content: center; align-items: center; }
          #sp-chat-upload-overlay-box { background: #1e1e1e; border: 2px dashed #3e3e3e; border-radius: 25px; padding: 30px 24px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; width: 320px; box-sizing: border-box; text-align: center; box-shadow: 0 10px 40px rgba(0,0,0,0.5); transition: border-color 0.2s, background-color 0.2s; }
          #sp-chat-upload-overlay-box.drag-over { border-color: #1db954; background: rgba(29, 185, 84, 0.1); }
          .sp-chat-upload-icon-wrapper { display: flex; align-items: center; justify-content: center; color: #b3b3b3; margin-bottom: 4px; }
          .sp-chat-upload-icon-wrapper svg { width: 42px; height: 42px; }
          .sp-chat-upload-title { color: white; font-size: 15px; font-weight: 600; }
          .sp-chat-upload-desc { color: #b3b3b3; font-size: 13px; margin-bottom: 8px; line-height: 1.4; text-align: center; }
          .sp-chat-upload-btns { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; }
          .sp-chat-upload-btn-browse { background: #1db954; color: black; border: none; padding: 8px 20px; border-radius: 20px; font-weight: 700; cursor: pointer; font-size: 13px; transition: background-color 0.2s; }
          .sp-chat-upload-btn-browse:hover { background: #1ed760; }
          .sp-chat-upload-btn-paste { background: #333; color: white; border: none; padding: 8px 20px; border-radius: 20px; font-weight: 700; cursor: pointer; font-size: 13px; transition: background-color 0.2s; }
          .sp-chat-upload-btn-paste:hover { background: #444; }
          .sp-chat-upload-btn-cancel { background: transparent; color: white; border: 1px solid #727272; padding: 7px 19px; border-radius: 20px; font-weight: 700; cursor: pointer; font-size: 13px; transition: background-color 0.2s, border-color 0.2s; }
          .sp-chat-upload-btn-cancel:hover { background: rgba(255,255,255,0.1); border-color: white; }
          #sp-chat-scroll-bottom-btn { position: absolute; bottom: 14px; right: 16px; width: 38px; height: 38px; border-radius: 50%; background-color: #282828; border: 1px solid #3e3e3e; color: #b3b3b3; display: flex; align-items: center; justify-content: center; cursor: pointer; z-index: 50; opacity: 0; pointer-events: none; transition: opacity 0.2s ease, background-color 0.2s; }
          #sp-chat-scroll-bottom-btn.show { opacity: 1; pointer-events: auto; }
          #sp-chat-scroll-bottom-btn:hover { background-color: #3e3e3e; color: #fff; }
          #sp-chat-scroll-bottom-btn svg { width: 24px; height: 24px; fill: currentColor; }
          .sp-chat-reply-ref { cursor: pointer; }
          @keyframes highlightFade { 0% { background-color: rgba(255, 255, 255, 0.15); } 100% { background-color: transparent; } }
          .sp-chat-msg-highlight { z-index: 1; }
          .sp-chat-msg-highlight::after { content: ''; position: absolute; top: 0; left: -12px; right: -12px; bottom: 12px; z-index: -1; pointer-events: none; animation: highlightFade 1.5s ease-out forwards; }
          .sp-chat-msg-highlight.sp-chat-msg-group::after { bottom: 4px; }
          @keyframes bubbleBgHighlightDefault { 0% { background-color: #555; } 100% { background-color: #282828; } }
          @keyframes bubbleBgHighlightMe { 0% { background-color: #3b6b4b; } 100% { background-color: #193222; } }
          .sp-chat-msg-highlight:not(.sp-chat-msg-me) .sp-chat-bubble, .sp-chat-msg-highlight:not(.sp-chat-msg-me)::before { animation: bubbleBgHighlightDefault 1.5s ease-out forwards; }
          .sp-chat-msg-highlight.sp-chat-msg-me .sp-chat-bubble, .sp-chat-msg-highlight.sp-chat-msg-me::before { animation: bubbleBgHighlightMe 1.5s ease-out forwards; }
          .sp-chat-msg-mentioned { z-index: 1; }
          .sp-chat-msg-mentioned::after { content: ''; position: absolute; top: 0; left: -12px; right: -12px; bottom: 12px; z-index: -1; pointer-events: none; background-color: rgba(29, 185, 84, 0.05); }
          .sp-chat-msg-mentioned.sp-chat-msg-group::after { bottom: 4px; }
          @keyframes highlightFadeMentioned { 0% { background-color: rgba(255, 255, 255, 0.3); } 100% { background-color: rgba(255, 215, 0, 0.15); } }
          .sp-chat-msg-highlight.sp-chat-msg-mentioned::after { animation: highlightFadeMentioned 1.5s ease-out forwards; }
          .sp-chat-attachment-container { transform: translateZ(0); }
          .sp-chat-attachment-container.att-top { border-top-right-radius: 14px; }
          .sp-chat-msg:not(.sp-chat-msg-continued) .sp-chat-attachment-container.att-top { border-top-left-radius: 0; }
          .sp-chat-msg.sp-chat-msg-continued .sp-chat-attachment-container.att-top { border-top-left-radius: 6px; }
          .sp-chat-attachment-container.att-bottom { border-bottom-right-radius: 14px; }
          .sp-chat-msg:not(.sp-chat-msg-group) .sp-chat-attachment-container.att-bottom { border-bottom-left-radius: 14px; }
          .sp-chat-msg.sp-chat-msg-group .sp-chat-attachment-container.att-bottom { border-bottom-left-radius: 6px; }
          .sp-chat-attachment-container:not(.att-top) { border-top-left-radius: 0; border-top-right-radius: 0; }
          .sp-chat-attachment-container:not(.att-bottom) { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
          .sp-chat-msg-gallery { display: grid; gap: 4px; width: calc(100% + 21px); margin-left: -11px; margin-right: -10px; overflow: hidden; }
          .sp-chat-msg-gallery.count-2 > div, .sp-chat-msg-gallery.count-3 > div, .sp-chat-msg-gallery.count-4 > div, .sp-chat-msg-gallery.count-5 > div, .sp-chat-msg-gallery.count-6 > div { aspect-ratio: 1 / 1; width: 100%; height: 100%; }
          .sp-chat-msg-gallery.count-3 > div:first-child, .sp-chat-msg-gallery.count-5 > div:first-child { grid-column: 1 / -1; aspect-ratio: 2 / 1; }
          .sp-chat-msg-gallery.count-2, .sp-chat-msg-gallery.count-3, .sp-chat-msg-gallery.count-4, .sp-chat-msg-gallery.count-5, .sp-chat-msg-gallery.count-6 { grid-template-columns: 1fr 1fr; }
          #sp-chat-attach-preview-list::-webkit-scrollbar { height: 4px; }
          #sp-chat-attach-preview-list::-webkit-scrollbar-track { background: transparent; }
          #sp-chat-attach-preview-list::-webkit-scrollbar-thumb { background: #555; border-radius: 4px; }
          .sp-chat-file-attachment { display: flex; align-items: center; gap: 10px; background: rgba(255,255,255,0.05); border: 1px solid #3e3e3e; border-radius: 8px; padding: 10px 12px; text-decoration: none; color: white; margin-top: 4px; margin-bottom: 4px; transition: background-color 0.2s; cursor: pointer; max-width: 100%; box-sizing: border-box; user-select: none; }
          .sp-chat-file-attachment:hover { background: rgba(255,255,255,0.1); }
          .sp-chat-file-icon { flex-shrink: 0; width: 32px; height: 32px; background: #282828; border-radius: 6px; display: flex; justify-content: center; align-items: center; color: #1db954; }
          .sp-chat-file-icon svg { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
          .sp-chat-file-info { display: flex; flex-direction: column; overflow: hidden; flex: 1; }
          .sp-chat-file-name { font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2; margin-bottom: 2px; pointer-events: none; }
          .sp-chat-file-size { font-size: 11px; color: #b3b3b3; line-height: 1.2; pointer-events: none; }
          .sp-chat-link { color: #1db954 !important; text-decoration: underline !important; word-break: break-all; transition: color 0.2s; }
          .sp-chat-link:hover { color: #1ed760 !important; }
          .sp-chat-inline-code { background: rgba(255,255,255,0.12); color: #e6e6e6; padding: 2px 5px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, SF Mono, Menlo, Consolas, Liberation Mono, monospace !important; font-size: 0.9em; }
          .sp-chat-pre { background: #141414; border: 1px solid #333333; border-radius: 8px; padding: 8px 10px; margin: 8px 0; overflow-x: auto; white-space: pre; scrollbar-width: thin; max-width: 100%; box-sizing: border-box; }
          .sp-chat-pre::-webkit-scrollbar { height: 4px; }
          .sp-chat-pre::-webkit-scrollbar-thumb { background: #555; border-radius: 2px; }
          .sp-chat-code-block { font-family: ui-monospace, SFMono-Regular, SF Mono, Menlo, Consolas, Liberation Mono, monospace !important; font-size: 12px; color: #e0e0e0; display: block; }
          .sp-chat-blockquote { border-left: 3px solid #1db954; margin: 8px 0; padding: 4px 10px; color: #b3b3b3; background: rgba(255,255,255,0.04); border-radius: 0 4px 4px 0; display: block; }
          .sp-chat-spoiler { background-color: #3e3e3e; color: transparent; border-radius: 4px; padding: 0 4px; cursor: pointer; user-select: none; transition: background-color 0.2s, color 0.2s; }
          .sp-chat-spoiler.revealed { background-color: rgba(255,255,255,0.15); color: inherit; user-select: text; }
          .sp-chat-h { font-weight: 700; color: #fff; line-height: 1.35; display: block; }
          .sp-chat-h:first-child { margin-top: 0 !important; }
          .sp-chat-h1 { font-size: 20px; margin: 16px 0 6px 0; }
          .sp-chat-h2 { font-size: 17px; margin: 13px 0 5px 0; }
          .sp-chat-h3 { font-size: 15px; margin: 11px 0 5px 0; }
          .sp-chat-h4 { font-size: 13px; margin: 9px 0 4px 0; }
          .sp-chat-h5 { font-size: 12px; margin: 8px 0 3px 0; }
          .sp-chat-h6 { font-size: 11px; margin: 7px 0 3px 0; }
          .sp-chat-ul, .sp-chat-ol { margin: 8px 0; padding-left: 18px !important; list-style-type: disc !important; box-sizing: border-box; }
          .sp-chat-ol { list-style-type: decimal !important; }
          .sp-chat-li { display: list-item !important; margin-bottom: 4px; line-height: 1.45; }
          .sp-chat-li:last-child { margin-bottom: 0; }
          .sp-chat-hr { border: none; border-top: 1px solid rgba(255,255,255,0.15); margin: 14px 0; }
          .sp-chat-text strong { font-weight: 700; }
          .sp-chat-text em { font-style: italic; }
          .sp-chat-text del { text-decoration: line-through; opacity: 0.75; }
        </style>

        <div class="sp-chat-header">
            <span class="sp-chat-title">BoxsMix Chat</span>
            <button id="sp-chat-name-btn" class="sp-chat-header-btn" title="Change Name">
                <svg viewBox="0 0 16 16" width="17" height="17" fill="currentColor">
                    <path d="M8 1.5a4 4 0 100 8 4 4 0 000-8zM2.5 5.5a5.5 5.5 0 1111 0 5.5 5.5 0 01-11 0zm12.8 9.35a.75.75 0 01-1.226.865A8.5 8.5 0 008 11.5a8.5 8.5 0 00-6.074 4.215.75.75 0 01-1.226-.865A10 10 0 018 10a10 10 0 017.3 4.85z"></path>
                </svg>
            </button>
        </div>
        <div style="position: relative; flex: 1; display: flex; flex-direction: column; min-height: 0;">
            <div class="sp-chat-messages-scroll" id="sp-chat-scroll-container">
                <div class="sp-chat-messages" id="sp-chat-msg-list">
                    <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; flex: 1; gap: 15px;">
                        <div class="sp-spinner-loader" style="width: 36px; height: 36px; border-width: 3px;"></div>
                        <span style="color: #b3b3b3; font-size: 14px; font-weight: 500;">Connecting to chat...</span>
                    </div>
                </div>
            </div>
            <button id="sp-chat-scroll-bottom-btn" title="Scroll to bottom">
                ${spinnerDownIconSvg}
            </button>
            <div id="sp-chat-upload-overlay-backdrop">
                <div id="sp-chat-upload-overlay-box">
                    <div class="sp-chat-upload-icon-wrapper"><svg viewBox="0 0 24 24" style="width: 42px; height: 42px; stroke: #b3b3b3; fill: none; stroke-width: 2; stroke-linecap: round;"><path d="M6 17V8a6 6 0 1 1 12 0v10a4 4 0 1 1-8 0V9a2 2 0 1 1 4 0v8" /></svg></div>
                    <div class="sp-chat-upload-title">Attach a File</div>
                    <div class="sp-chat-upload-desc">Drag and drop a file here,<br>browse from your computer, or paste.<br><span style="font-size: 11px; color: #888;">(Max file size: 3MB)</span></div>
                    <div class="sp-chat-upload-btns">
                        <button class="sp-chat-upload-btn-browse" id="sp-chat-upload-browse">Browse</button>
                        <button class="sp-chat-upload-btn-paste" id="sp-chat-upload-paste">Paste</button>
                        <button class="sp-chat-upload-btn-cancel" id="sp-chat-upload-cancel">Cancel</button>
                    </div>
                </div>
            </div>
        </div>
        <div class="sp-chat-input-container">
            <div id="sp-chat-attach-banner" style="display:none; justify-content: space-between; align-items: center; background: #282828; padding: 8px 14px; border-radius: 8px; font-size: 12px; color: #1db954; font-weight: 500;">
                <div id="sp-chat-attach-preview-list" style="display: flex; align-items: center; gap: 6px; overflow-x: auto; flex: 1; padding-bottom: 4px; margin-bottom: -4px;"></div>
                <button id="sp-chat-attach-cancel" style="background: none; border: none; color: #b3b3b3; cursor: pointer; font-size: 18px; line-height: 1; flex-shrink: 0; margin-left: 12px;">&times;</button>
            </div>
            <div id="sp-chat-reply-banner" style="display:none;">
                <div id="sp-chat-reply-text" style="flex: 1; overflow: hidden; display: flex; align-items: center;"></div>
                <button id="sp-chat-reply-cancel" style="flex-shrink: 0; margin-left: 8px;">&times;</button>
            </div>
            <div class="sp-chat-input-row">
                <button id="sp-chat-upload-btn" title="Attach File">
                    <svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" style="width: 23px; height: 23px;"><path d="M6 17V8a6 6 0 1 1 12 0v10a4 4 0 1 1-8 0V9a2 2 0 1 1 4 0v8" /></svg>
                </button>
                <textarea id="sp-chat-input" rows="1" placeholder="Messaging..." autocomplete="off" maxlength="2000"></textarea>
                <button id="sp-chat-send-btn" title="Send">
                    ${chatSendIconSvg}
                </button>
            </div>
        </div>
        <input type="file" id="sp-chat-file-input" multiple style="display:none;">
\x20\x20\x20\x20\x20\x20\x20\x20
        <div id="sp-chat-del-overlay">
            <div class="sp-chat-del-title">Remove this message?</div>
            <div class="sp-chat-del-btns">
                <button class="sp-chat-del-btn-yes" id="sp-chat-del-yes">Delete</button>
                <button class="sp-chat-del-btn-no" id="sp-chat-del-no">Cancel</button>
            </div>
        </div>

        <div id="sp-chat-name-overlay">
            <div id="sp-chat-name-box">
                <div style="color: white; font-weight: 600; font-size: 14px;">Change Display Name</div>
                <input type="text" id="sp-chat-name-input" placeholder="Enter new name..." maxlength="128" autocomplete="off">
                <div style="display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px;">
                    <button class="sp-chat-upload-btn-cancel" id="sp-chat-name-cancel" style="padding: 6px 14px;">Cancel</button>
                    <button class="sp-chat-upload-btn-browse" id="sp-chat-name-save" style="padding: 6px 14px;">Save</button>
                </div>
            </div>
        </div>
\x20\x20\x20\x20\x20\x20\x20\x20
        <div id="sp-chat-drop-overlay" style="display: none; position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: rgba(29, 185, 84, 0.15); border: 2px dashed #1db954; border-radius: 28px; z-index: 3000; flex-direction: column; justify-content: center; align-items: center; pointer-events: none; margin: 4px;">
            <span style="color: white; font-weight: bold; font-size: 18px; background: #282828; padding: 10px 20px; border-radius: 20px; box-shadow: 0 4px 12px rgba(0,0,0,0.3);">Drop file to attach</span>
        </div>
    `
