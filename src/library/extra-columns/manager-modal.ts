import {
	closeIcon16Svg,
	closeIcon24Svg,
	resetIconSvg,
	selectDropdownIconSvgDataUri,
} from '../icons.ts'
import {
	alignLeftIconSvg,
	alignCenterIconSvg,
	alignRightIconSvg,
	dragGripIconSvg,
	plusIcon16Svg,
} from './icons.ts'
import {
	EXTRA_COLUMN_TYPES,
	EXTRA_COLUMN_FORMAT_OPTIONS,
	EXTRA_COLUMNS_WINDOW_POSITION_KEY,
	columnTypeGroups,
	isColumnContext,
	isColumnType,
} from './settings.ts'
import type {
	ColumnContext,
	ContextConfig,
	ExtraColumn,
	ExtraColumnsStorage,
	ExtraColumnsConfig,
} from './settings.ts'
import type { createColumnSettings } from './columns.ts'
import { COLUMN_SELECTOR_ID } from './selector.ts'

type ManagerDependencies = Pick<
	ReturnType<typeof createColumnSettings>,
	| 'getExtraColumnById'
	| 'getExtraColumnEffectiveFormat'
	| 'setExtraColumnType'
	| 'setExtraColumnFormat'
	| 'setExtraColumnAlign'
	| 'setExtraColumnEnabled'
	| 'setExtraColumnsContextEnabled'
	| 'setContextExtraColumnsAlign'
	| 'addExtraColumn'
	| 'removeExtraColumn'
	| 'reorderExtraColumns'
> & {
	getConfig: () => ExtraColumnsConfig
	saveSettings: () => void
	syncLegacyTypes: () => void
	storage: ExtraColumnsStorage
	escapeHtml: (text: string) => string
	preventDragCloseModal: (signal: AbortSignal) => void
	getExtraColumnContextForPage: () => ColumnContext | null
	handleExtraColumnConfigChanged: (
		id: string,
		visible: boolean,
		type: ExtraColumn['type']
	) => void
	refreshExtraColumnsForContext: (context: ColumnContext) => void
	hasCustomExtraColumnWidths: (context: ColumnContext) => boolean
	resetExtraColumnWidths: (context: ColumnContext) => void
	syncOpenExtraColumnsUi: () => void
}

type ModalHost = HTMLElement
const mountedManagers = new WeakMap<
	ModalHost,
	{ cleanup: () => void; sync?: () => void }
>()
const modalIds = ['boxsmix-extra-cols-overlay', 'boxsmix-extra-cols-window']

export function closeColumnManager() {
	for (const id of modalIds) {
		const host: ModalHost | null = document.getElementById(id)
		if (host) mountedManagers.get(host)?.cleanup()
		host?.remove()
	}
}

export function syncColumnManager() {
	for (const id of modalIds) {
		const host: ModalHost | null = document.getElementById(id)
		if (host) mountedManagers.get(host)?.sync?.()
	}
}

export function createColumnManager({
	getConfig,
	storage,
	escapeHtml,
	preventDragCloseModal,
	getExtraColumnContextForPage,
	refreshExtraColumnsForContext,
	handleExtraColumnConfigChanged,
	hasCustomExtraColumnWidths,
	resetExtraColumnWidths,
	syncOpenExtraColumnsUi,
	saveSettings,
	syncLegacyTypes,
	getExtraColumnById,
	getExtraColumnEffectiveFormat,
	setExtraColumnType,
	setExtraColumnFormat,
	setExtraColumnAlign,
	setExtraColumnEnabled,
	setExtraColumnsContextEnabled,
	setContextExtraColumnsAlign,
	addExtraColumn,
	removeExtraColumn,
	reorderExtraColumns,
}: ManagerDependencies) {
	return function showExtraColumnsManagerModal(
		initialTab?: ColumnContext,
		fromSettings = false
	) {
		closeColumnManager()
		const isFloating = !fromSettings
		const abortController = new AbortController()

		let activeTab = initialTab ?? getExtraColumnContextForPage() ?? 'playlist'
		let widthResetFeedback = false
		let widthResetTimer: ReturnType<typeof setTimeout> | undefined
		let undoState: {
			ctx: ColumnContext
			label: string
			snapshot: ContextConfig
		} | null = null
		let undoTimer: ReturnType<typeof setTimeout> | undefined
		let liveRefreshTimer: ReturnType<typeof setTimeout> | undefined
		let scrollResizeObserver: ResizeObserver | undefined
		let dragAutoScrollRaf: number | undefined
		const activeExitTimers = new Set<ReturnType<typeof setTimeout>>()
		const dirtyContexts = new Set<ColumnContext>()
		let isClosing = false
		let isInternalUpdate = false

		const TABS = [
			{
				id: 'playlist',
				label: 'Playlists',
				emptyLabel: 'Playlists & Lists',
				sub: 'Playlists, Liked Songs, Local Files & Search',
			},
			{
				id: 'album',
				label: 'Albums',
				emptyLabel: 'Albums',
				sub: 'Album pages',
			},
			{
				id: 'artist',
				label: 'Artists',
				emptyLabel: 'Artists',
				sub: 'Artist Popular tracks & Discography list view',
			},
		]

		const runInternal = <T>(fn: () => T) => {
			isInternalUpdate = true
			try {
				return fn()
			} finally {
				isInternalUpdate = false
			}
		}

		const clearExitTimers = () => {
			for (const t of activeExitTimers) clearTimeout(t)
			activeExitTimers.clear()
		}

		const stopDragAutoScroll = () => {
			if (dragAutoScrollRaf) {
				cancelAnimationFrame(dragAutoScrollRaf)
				dragAutoScrollRaf = undefined
			}
		}

		const clearUndoIfCtx = (ctx: ColumnContext) => {
			if (!undoState || undoState.ctx !== ctx) return
			undoState = null
			clearTimeout(undoTimer)
			syncFooter()
		}

		const pushUndo = (ctx: ColumnContext, label: string) => {
			clearTimeout(undoTimer)
			undoState = { ctx, label, snapshot: structuredClone(getConfig()[ctx]) }
			syncFooter()
			undoTimer = setTimeout(() => {
				undoState = null
				syncFooter()
			}, 10000)
		}

		const scheduleRefresh = (ctx: ColumnContext) => {
			dirtyContexts.add(ctx)
			runInternal(() => syncOpenExtraColumnsUi())
			if (!fromSettings) {
				clearTimeout(liveRefreshTimer)
				liveRefreshTimer = setTimeout(() => {
					const pending = Array.from(dirtyContexts)
					dirtyContexts.clear()
					for (const c of pending) refreshExtraColumnsForContext(c)
				}, 60)
			}
		}

		const modalWidth = 560
		const modalContainer = document.createElement('div')
		let hostEl: ModalHost = modalContainer
		let overlay = null

		if (isFloating) {
			const effW = Math.min(modalWidth, Math.max(300, window.innerWidth - 20))
			let left = Math.max(10, window.innerWidth - effW - 36)
			let top = 92
			try {
				const saved: unknown = JSON.parse(
					storage.getItem(EXTRA_COLUMNS_WINDOW_POSITION_KEY) ?? 'null'
				)
				if (
					saved &&
					typeof saved === 'object' &&
					'x' in saved &&
					'y' in saved &&
					typeof saved.x === 'number' &&
					typeof saved.y === 'number'
				) {
					left = Math.max(10, Math.min(saved.x, window.innerWidth - effW - 10))
					top = Math.max(70, Math.min(saved.y, window.innerHeight - 120))
				}
			} catch {}

			modalContainer.id = 'boxsmix-extra-cols-window'
			modalContainer.className =
				'boxsmix-extra-cols-modal boxsmix-floating-window boxsmix-font-scope'
			modalContainer.style.cssText = `box-sizing:border-box!important;position:fixed;top:${top}px;left:${left}px;z-index:2001;width:min(${modalWidth}px,calc(100vw - 20px))!important;max-width:${modalWidth}px!important;min-width:min(320px,calc(100vw - 20px))!important;min-height:0!important;max-height:min(82vh,calc(100vh - 90px))!important;flex-shrink:0!important;overflow:hidden;background-color:#121212!important;color:var(--spice-text,#fff);border:1px solid rgba(255,255,255,.13);border-radius:16px;display:flex;flex-direction:column;box-shadow:0 18px 54px rgba(0,0,0,.74),0 4px 16px rgba(0,0,0,.48);pointer-events:auto;opacity:0;transform:translateY(-10px);transition:opacity .18s ease,transform .18s ease;`
		} else {
			overlay = document.createElement('div')
			overlay.id = 'boxsmix-extra-cols-overlay'
			overlay.style.cssText =
				'position:fixed;top:0;left:0;width:100%;height:100%;background-color:rgba(0,0,0,0.7);z-index:2005;display:flex;justify-content:center;align-items:center;backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);opacity:0;transition:opacity .2s ease;'
			modalContainer.className =
				'boxsmix-extra-cols-modal boxsmix-modal-container boxsmix-font-scope'
			modalContainer.style.cssText = `box-sizing:border-box!important;z-index:2006;width:min(${modalWidth}px,94vw)!important;max-width:${modalWidth}px!important;min-width:min(320px,94vw)!important;min-height:0!important;max-height:86vh!important;flex-shrink:0!important;overflow:hidden;background-color:#121212!important;color:var(--spice-text,#fff);border:2px solid #282828;border-radius:16px;display:flex;flex-direction:column;box-shadow:0 16px 48px rgba(0,0,0,.55);`
			hostEl = overlay
		}

		const shadowRoot = modalContainer.attachShadow({ mode: 'open' })

		const enforceBoundaries = () => {
			if (!isFloating || isClosing || !modalContainer.isConnected) return
			requestAnimationFrame(() => {
				if (isClosing || !modalContainer.isConnected) return
				const vW = window.innerWidth
				const vH = window.innerHeight
				const w = modalContainer.offsetWidth
				const h = modalContainer.offsetHeight
				let nL = parseFloat(modalContainer.style.left)
				let nT = parseFloat(modalContainer.style.top)
				if (isNaN(nL)) nL = modalContainer.getBoundingClientRect().left
				if (isNaN(nT)) nT = modalContainer.getBoundingClientRect().top
				const minTop = Math.min(70, Math.max(10, vH - h - 10))
				nL = Math.max(10, Math.min(nL, vW - w - 10))
				nT = Math.max(minTop, Math.min(nT, vH - h - 10))
				modalContainer.style.left = `${nL}px`
				modalContainer.style.top = `${nT}px`
			})
		}

		const lifecycle: { cleanup: () => void; sync?: () => void } = {
			cleanup: () => {
				stopDragAutoScroll()
				clearExitTimers()
				scrollResizeObserver?.disconnect()
				scrollResizeObserver = undefined
				clearTimeout(liveRefreshTimer)
				clearTimeout(undoTimer)
				clearTimeout(widthResetTimer)
				abortController.abort()
			},
		}
		mountedManagers.set(hostEl, lifecycle)

		const onClose = () => {
			if (isClosing) return
			isClosing = true
			lifecycle.cleanup()
			runInternal(() => syncOpenExtraColumnsUi())
			const pending = Array.from(dirtyContexts)
			dirtyContexts.clear()
			for (const ctx of pending) refreshExtraColumnsForContext(ctx)
			hostEl.style.pointerEvents = 'none'
			hostEl.style.opacity = '0'
			if (isFloating) modalContainer.style.transform = 'translateY(-8px)'
			setTimeout(() => hostEl.remove(), 200)
		}

		if (!isFloating) preventDragCloseModal(abortController.signal)
		window.addEventListener('resize', enforceBoundaries, {
			signal: abortController.signal,
		})

		document.addEventListener(
			'keydown',
			(e) => {
				if (e.key !== 'Escape') return
				if (
					document.getElementById('boxsmix-simple-input-overlay') ||
					document.getElementById(COLUMN_SELECTOR_ID)
				) {
					return
				}
				if (
					isFloating &&
					document.querySelector<HTMLElement>('.boxsmix-modal-container')
				) {
					return
				}
				e.preventDefault()
				e.stopPropagation()
				onClose()
			},
			{ capture: true, signal: abortController.signal }
		)

		const getUniformAlign = (cols: Array<ExtraColumn>) => {
			if (cols.length === 0) return null
			const first = cols[0].align ?? 'center'
			return cols.every((c) => (c.align ?? 'center') === first) ? first : null
		}

		const renderTypeOptionsHtml = (
			selectedType: ExtraColumn['type'],
			ctx: ColumnContext
		) => {
			const allowPlayCount = ctx === 'playlist'
			return columnTypeGroups
				.map((g) => {
					const opts = g.types
						.filter((t) => allowPlayCount || t !== 'playCount')
						.map(
							(t) =>
								`<option value="${t}" ${selectedType === t ? 'selected' : ''}>${escapeHtml(EXTRA_COLUMN_TYPES[t].fullLabel)}</option>`
						)
						.join('')
					return opts ? `<optgroup label="${g.label}">${opts}</optgroup>` : ''
				})
				.join('')
		}

		const renderFormatOptionsHtml = (col: ExtraColumn) => {
			const opts = EXTRA_COLUMN_FORMAT_OPTIONS[col.type]
			if (!opts) return ''
			const eff = getExtraColumnEffectiveFormat(col.type, col.format ?? null)
			return opts
				.map(
					(o) =>
						`<option value="${escapeHtml(o.value)}" ${eff === o.value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`
				)
				.join('')
		}

		shadowRoot.innerHTML = `
      <style>
          :host{font-family:'SpotifyMixUI',sans-serif!important;color:#fff;display:flex;flex-direction:column;width:100%;min-height:0;flex:1}
          *,*::before,*::after{box-sizing:border-box;font-family:'SpotifyMixUI',sans-serif!important}
          .ec-header{padding:14px 18px 8px;background:#121212;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;${isFloating ? 'cursor:move;user-select:none' : ''}}
          .ec-title{font-size:17px;font-weight:700;color:#fff;margin:0;line-height:1.2;letter-spacing:-.01em}
          .ec-close-btn{background:none;border:none;color:#9e9e9e;cursor:pointer;padding:4px;display:flex;border-radius:50%;flex-shrink:0;transition:color .15s,background .15s}
          .ec-close-btn:hover{color:#fff;background:rgba(255,255,255,.08)}
          .ec-close-btn svg{width:20px;height:20px}
          .ec-tabs-rail{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:4px 12px 0;background:#121212;border-bottom:1px solid #2b2b2b;flex-shrink:0;position:relative}
          .ec-tab{position:relative;display:flex;align-items:center;justify-content:center;gap:9px;padding:9px 10px;border-radius:10px 10px 0 0;border:1px solid transparent;border-bottom:none;background:transparent;color:#8c8c8c;cursor:pointer;user-select:none;outline:none;transition:color .15s,background-color .15s;min-width:0}
          .ec-tab:not(.active):hover{color:#dcdcdc;background:rgba(255,255,255,.045)}
          .ec-tab:focus-visible{box-shadow:inset 0 0 0 1.5px rgba(30,215,96,.65)}
          .ec-tab.active{background:#1b1b1b;color:#fff;border-color:#2b2b2b;border-bottom:1px solid #1b1b1b;margin-bottom:-1px;z-index:2}
          .ec-tab.active::before,.ec-tab.active::after{content:"";position:absolute;bottom:-1px;width:9px;height:9px;pointer-events:none}
          .ec-tab.active::before{left:-9px;background:radial-gradient(circle at 0 0,transparent 7.75px,#2b2b2b 8.15px,#2b2b2b 8.85px,#1b1b1b 9.25px)}
          .ec-tab.active::after{right:-9px;background:radial-gradient(circle at 100% 0,transparent 7.75px,#2b2b2b 8.15px,#2b2b2b 8.85px,#1b1b1b 9.25px)}
          .ec-tab-main{display:inline-flex;align-items:center;gap:3px;min-width:0;overflow:hidden;transform:translateY(1px)}
          .ec-tab-label{font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .ec-tab-count{font-size:11.5px;font-weight:600;line-height:1.15;font-variant-numeric:tabular-nums;color:#585858;flex-shrink:0;white-space:nowrap;transition:color .15s}
          .ec-tab-count::before{content:"•";margin-right:3px;font-weight:400}
          .ec-tab-count.is-on{color:#767676}
          .ec-tab:not(.active):hover .ec-tab-count{color:#767676}
          .ec-tab:not(.active):hover .ec-tab-count.is-on{color:#a6a6a6}
          .ec-tab.active .ec-tab-count{color:#666}
          .ec-tab.active .ec-tab-count.is-on{color:#a8a8a8}
          .ec-tab-count:empty{display:none}
          .ec-pane{--ec-align-offset:77px;--ec-sb-w:0px;background:#1b1b1b;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}
          .ec-scope-bar{padding:10px 18px 10px;display:flex;align-items:center;flex-shrink:0}
          .ec-scope-text{font-size:11.5px;color:#8e8e8e;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .ec-toolbar{padding:2px 18px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;border-bottom:1px solid rgba(255,255,255,.05)}
          .ec-toolbar-left,.ec-toolbar-right{display:flex;align-items:center;gap:6px}
          .ec-btn{border:none;border-radius:16px;padding:5px 11px;font-size:12px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:5px;transition:background .15s,color .15s,border-color .15s,opacity .15s;white-space:nowrap}
          .ec-btn svg{width:12px;height:12px;flex-shrink:0}
          .ec-btn-primary{background:#1ed760;color:#000}
          .ec-btn-primary:hover{background:#3be377}
          .ec-btn-ghost{background:#262626;color:#dcdcdc;border:1px solid #383838}
          .ec-btn-ghost:hover:not(:disabled){background:#313131;color:#fff;border-color:#525252}
          .ec-btn-ghost:disabled{opacity:.38;cursor:default}
          .ec-btn-ghost.is-done{opacity:1;color:#1ed760;border-color:rgba(30,215,96,.45);background:rgba(30,215,96,.12)}
          .ec-align-all-wrap{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:#929292;font-weight:600;margin-right:calc(var(--ec-align-offset) + var(--ec-sb-w))}
          .ec-align-seg{display:inline-flex;align-items:center;background:#161616;border:1px solid #343434;border-radius:6px;padding:2px;gap:1px;flex-shrink:0}
          .ec-seg-btn{background:transparent;border:none;color:#8a8a8a;width:22px;height:21px;border-radius:4px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;transition:background .12s,color .12s}
          .ec-seg-btn:hover:not(:disabled){color:#fff;background:rgba(255,255,255,.08)}
          .ec-seg-btn.active{background:rgba(30,215,96,.22);color:#1ed760}
          .ec-seg-btn:disabled{opacity:.28;cursor:default}
          .ec-list-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;padding:8px 14px 0 18px;display:flex;flex-direction:column;scrollbar-gutter:stable;scrollbar-width:auto!important;scrollbar-color:auto!important}
          .ec-list-scroll::-webkit-scrollbar{width:4px!important;height:4px!important;background-color:transparent!important;display:block!important}
          .ec-list-scroll::-webkit-scrollbar-button{display:none!important;height:0!important;width:0!important;background-color:transparent!important}
          .ec-list-scroll::-webkit-scrollbar-thumb{background-color:#535353!important;border-radius:20px!important;border:none!important}
          .ec-list-scroll::-webkit-scrollbar-thumb:hover{background-color:#727272!important}
          .ec-list-scroll::-webkit-scrollbar-track{background:transparent!important;border:none!important;box-shadow:none!important;margin:8px 0!important}
          .ec-list-scroll::-webkit-scrollbar-corner{background:transparent!important}
          .ec-list{display:flex;flex-direction:column;gap:6px;position:relative;transition:opacity .16s}
          .ec-list.ec-list-dim{opacity:.52}
          .ec-card{background:#232323;border:1px solid #303030;border-radius:9px;padding:7px 8px;display:flex;flex-direction:column;transition:background .15s,border-color .15s,opacity .15s}
          .ec-card:hover{background:#272727;border-color:#424242}
          .ec-card-off{opacity:.54}
          .ec-card.ec-dragging{opacity:.42;border-style:dashed;border-color:#1ed760}
          .ec-card.ec-exiting{pointer-events:none;overflow:hidden}
          .ec-drop-line{height:2px;background:#1ed760;border-radius:2px;margin:-2px 4px;pointer-events:none;box-shadow:0 0 8px rgba(30,215,96,.7)}
          .ec-card-main{display:flex;align-items:center;gap:6px}
          .ec-drag-handle{color:#6f6f6f;cursor:grab;display:flex;align-items:center;justify-content:center;padding:3px 1px;touch-action:none;user-select:none;flex-shrink:0;border-radius:4px;transition:color .12s,background .12s,opacity .12s}
          .ec-drag-handle:hover:not(.is-disabled){color:#fff;background:rgba(255,255,255,.06)}
          .ec-drag-handle:active:not(.is-disabled){cursor:grabbing}
          .ec-drag-handle.is-disabled{opacity:.28;cursor:default}
          .ec-nudge-col{display:flex;flex-direction:column;gap:1px;flex-shrink:0;opacity:.45;transition:opacity .15s}
          .ec-card:hover .ec-nudge-col,.ec-card:focus-within .ec-nudge-col{opacity:1}
          .ec-nudge-btn{background:transparent;border:none;color:#888;font-size:8px;line-height:1;padding:2px;cursor:pointer;border-radius:3px}
          .ec-nudge-btn:hover:not(:disabled){color:#fff;background:rgba(255,255,255,.1)}
          .ec-nudge-btn:disabled{opacity:.22;cursor:default}
          .ec-card-controls{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:center;gap:6px;flex:1;min-width:0}
          .ec-select{appearance:none;-webkit-appearance:none;color-scheme:dark;background:#171717 url("${selectDropdownIconSvgDataUri}") right 7px center/12px 12px no-repeat;border:1px solid #3a3a3a;color:#f2f2f2;padding:5px 24px 5px 8px;border-radius:6px;font-size:12px;width:100%;min-width:0;cursor:pointer;outline:none;text-overflow:ellipsis;transition:border-color .15s,background-color .15s}
          .ec-select:hover,.ec-select:focus{border-color:#686868;background-color:#1c1c1c}
          .ec-select option,.ec-select optgroup{background:#1c1c1c;color:#fff}
          .ec-del-btn{background:transparent;border:none;color:#7e7e7e;width:24px;height:24px;border-radius:50%;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;transition:color .15s,background .15s}
          .ec-del-btn svg{width:14px;height:14px}
          .ec-del-btn:hover{color:#ff6b6b;background:rgba(255,107,107,.14)}
          .ec-add-row-sticky{position:sticky;bottom:0;padding:6px 0 10px;background:#1b1b1b;z-index:3;flex-shrink:0;transition:box-shadow .16s}
          .ec-add-row-sticky[hidden]{display:none}
          .ec-list-scroll.is-overflow .ec-add-row-sticky{box-shadow:0 -12px 14px -4px #1b1b1b}
          .ec-add-row-btn{width:100%;height:36px;border-radius:9px;border:1px dashed rgba(255,255,255,.16);background:rgba(255,255,255,.02);color:#a6a6a6;font-size:12.5px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px;transition:background .15s,border-color .15s,color .15s}
          .ec-add-row-btn svg{width:14px;height:14px;flex-shrink:0}
          .ec-add-row-btn:hover{border-color:rgba(30,215,96,.6);background:rgba(30,215,96,.09);color:#1ed760}
          .ec-add-row-btn:active{transform:scale(.995)}
          .ec-empty{padding:26px 14px;margin-bottom:10px;text-align:center;background:rgba(255,255,255,.02);border:1px dashed #353535;border-radius:10px;display:flex;flex-direction:column;align-items:center;gap:12px}
          .ec-empty-title{font-size:13px;color:#b0b0b0}
          .ec-empty-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
          .ec-notices{padding:8px 18px 10px;display:flex;flex-direction:column;gap:6px;flex-shrink:0;border-top:1px solid rgba(255,255,255,.06);background:#1b1b1b}
          .ec-notices:empty{display:none}
          .ec-notice{font-size:11.5px;border-radius:7px;padding:6px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;line-height:1.35}
          .ec-notice-info{color:#a8a8a8;background:rgba(255,255,255,.04);border:1px solid #2d2d2d}
          .ec-notice-warn{color:#ffd566;background:rgba(255,193,7,.1);border:1px solid rgba(255,193,7,.28)}
          .ec-link-btn{background:transparent;border:none;color:#1ed760;font-size:11.5px;font-weight:700;cursor:pointer;text-decoration:underline;padding:0;flex-shrink:0}
          .ec-link-btn:hover{color:#3be377}
          .switch{position:relative;display:inline-block;width:32px;height:18px;flex-shrink:0}
          .switch.xs{width:26px;height:15px}
          .switch input{opacity:0;width:0;height:0;position:absolute}
          .sliderx{position:absolute;cursor:pointer;inset:0;background:#444;border-radius:20px;transition:background .18s}
          .sliderx:before{position:absolute;content:"";height:12px;width:12px;left:3px;bottom:3px;background:#fff;border-radius:50%;transition:transform .18s}
          .switch.xs .sliderx:before{height:9px;width:9px;left:3px;bottom:3px}
          input:checked+.sliderx{background:#1db954}
          input:checked+.sliderx:before{transform:translateX(14px)}
          .switch.xs input:checked+.sliderx:before{transform:translateX(11px)}
          .ec-footer{padding:11px 18px;border-top:1px solid #2a2a2a;background:#161616;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-shrink:0}
          #ec-undo-slot{flex:1;min-width:0}
          .ec-hint{font-size:11px;color:#868686;line-height:1.35;display:block}
          .ec-undo-btn{background:rgba(30,215,96,.14);border:1px solid rgba(30,215,96,.45);color:#1ed760;border-radius:16px;padding:4px 11px;font-size:11.5px;font-weight:600;cursor:pointer;transition:background .15s,color .15s}
          .ec-undo-btn:hover{background:rgba(30,215,96,.26);color:#fff}
          .ec-done-btn{background:#1ed760;color:#000;border:none;padding:7px 20px;border-radius:18px;font-weight:700;cursor:pointer;font-size:13px;flex-shrink:0;transition:background .15s}
          .ec-done-btn:hover{background:#3be377}
          .ec-close-btn,.ec-btn,.ec-seg-btn,.ec-nudge-btn,.ec-del-btn,.ec-add-row-btn,.ec-link-btn,.ec-undo-btn,.ec-done-btn{outline:none}
          .ec-close-btn:focus-visible,.ec-btn:focus-visible,.ec-seg-btn:focus-visible,.ec-nudge-btn:focus-visible,.ec-del-btn:focus-visible,.ec-add-row-btn:focus-visible,.ec-link-btn:focus-visible,.ec-undo-btn:focus-visible,.ec-done-btn:focus-visible,.switch input:focus-visible+.sliderx{box-shadow:0 0 0 1.5px rgba(30,215,96,.7)}
          @media (max-width:460px){.ec-header,.ec-scope-bar,.ec-toolbar,.ec-notices,.ec-footer{padding-left:12px;padding-right:12px}.ec-list-scroll{padding-left:12px;padding-right:8px}.ec-tabs-rail{padding:4px 8px 0;gap:5px}.ec-tab{padding:7px 5px;gap:5px}.ec-tab-main{gap:2px}.ec-tab-label{font-size:10px;letter-spacing:.02em}.ec-tab-count{font-size:10px}.ec-tab-count::before{margin-right:2px}.switch.xs{width:24px;height:14px}.switch.xs .sliderx:before{height:8px;width:8px}.switch.xs input:checked+.sliderx:before{transform:translateX(10px)}.ec-pane{--ec-align-offset:0px}.ec-toolbar{flex-wrap:wrap}.ec-card-main{flex-wrap:wrap}.ec-card-controls{grid-template-columns:minmax(0,1fr)}}
      </style>
      <div class="ec-header" ${isFloating ? 'title="Drag to move"' : ''}>
          <h2 class="ec-title">Extra Columns</h2>
          <button type="button" class="ec-close-btn" id="ec-close-x" aria-label="Close" title="Close">${closeIcon24Svg}</button>
      </div>
      <div class="ec-tabs-rail" role="tablist">
          ${TABS.map(
						(t) => `
              <div class="ec-tab" role="tab" tabindex="0" data-tab="${t.id}" aria-selected="false">
                  <span class="ec-tab-main">
                      <span class="ec-tab-label">${t.label}</span>
                      <span class="ec-tab-count" data-tab-count="${t.id}"></span>
                  </span>
                  <label class="switch xs ec-tab-toggle-wrap" title="Toggle Extra Columns for ${t.emptyLabel}">
                      <input type="checkbox" class="ec-tab-toggle" data-tab="${t.id}">
                      <span class="sliderx"></span>
                  </label>
              </div>
          `
					).join('')}
      </div>
      <div class="ec-pane" id="ec-pane">
          <div class="ec-scope-bar"><span class="ec-scope-text" id="ec-scope-text"></span></div>
          <div class="ec-toolbar">
              <div class="ec-toolbar-left">
                  <button type="button" class="ec-btn ec-btn-ghost" id="ec-reset-widths">${resetIconSvg}<span>Reset Widths</span></button>
              </div>
              <div class="ec-toolbar-right">
                  <div class="ec-align-all-wrap">
                      <span>Align all</span>
                      <div class="ec-align-seg" role="group" aria-label="Align All Columns">
                          <button type="button" class="ec-seg-btn ec-align-all" data-align="left" title="Align All Left">${alignLeftIconSvg}</button>
                          <button type="button" class="ec-seg-btn ec-align-all" data-align="center" title="Align All Center">${alignCenterIconSvg}</button>
                          <button type="button" class="ec-seg-btn ec-align-all" data-align="right" title="Align All Right">${alignRightIconSvg}</button>
                      </div>
                  </div>
              </div>
          </div>
          <div class="ec-list-scroll" id="ec-list-scroll">
              <div class="ec-list" id="ec-cards-list"></div>
              <div class="ec-add-row-sticky" id="ec-add-row-wrap" hidden>
                  <button type="button" class="ec-add-row-btn" id="ec-add-row-btn">${plusIcon16Svg}<span>Add Column</span></button>
              </div>
          </div>
          <div class="ec-notices" id="ec-notices"></div>
      </div>
      <div class="ec-footer">
          <div id="ec-undo-slot"></div>
          <button type="button" class="ec-done-btn" id="ec-done-btn">Done</button>
      </div>
  `

		const paneEl = shadowRoot.getElementById('ec-pane')
		const toolbarEl = shadowRoot.querySelector<HTMLElement>('.ec-toolbar')
		const scopeTextEl = shadowRoot.getElementById('ec-scope-text')
		const resetWidthsBtn = shadowRoot.getElementById(
			'ec-reset-widths'
		) as HTMLButtonElement
		const alignAllBtns = Array.from(
			shadowRoot.querySelectorAll<HTMLElement>('.ec-align-all')
		)
		const listScrollEl = shadowRoot.getElementById('ec-list-scroll')
		const cardsListEl = shadowRoot.getElementById('ec-cards-list')
		const addRowWrapEl = shadowRoot.getElementById('ec-add-row-wrap')
		const addRowBtn = shadowRoot.getElementById(
			'ec-add-row-btn'
		) as HTMLButtonElement
		const noticesEl = shadowRoot.getElementById('ec-notices')
		const undoSlotEl = shadowRoot.getElementById('ec-undo-slot')

		if (
			!listScrollEl ||
			!paneEl ||
			!cardsListEl ||
			!toolbarEl ||
			!scopeTextEl ||
			!addRowWrapEl ||
			!noticesEl ||
			!undoSlotEl
		) {
			lifecycle.cleanup()
			return
		}
		const syncScrollbarOffset = () => {
			if (isClosing) return
			const paneRect = paneEl.getBoundingClientRect()
			const listRect = cardsListEl.getBoundingClientRect()
			if (paneRect.width > 0 && listRect.width > 0) {
				const toolbarPadR =
					parseFloat(getComputedStyle(toolbarEl).paddingRight) || 0
				const extraRight = Math.max(
					0,
					paneRect.right - listRect.right - toolbarPadR
				)
				paneEl.style.setProperty('--ec-sb-w', `${extraRight.toFixed(2)}px`)
			}
			listScrollEl.classList.toggle(
				'is-overflow',
				listScrollEl.scrollHeight > listScrollEl.clientHeight + 1
			)
		}

		const syncTabs = () => {
			shadowRoot.querySelectorAll<HTMLElement>('.ec-tab').forEach((tabEl) => {
				const tid = tabEl.dataset.tab
				if (!isColumnContext(tid)) return
				const cfg = getConfig()[tid]
				const cols = Array.isArray(cfg.columns) ? cfg.columns : []
				const enabledCount = cols.filter((c) => c.enabled).length
				const isOn = cfg.enabled !== false && enabledCount > 0
				const isActive = tid === activeTab
				tabEl.classList.toggle('active', isActive)
				tabEl.setAttribute('aria-selected', String(isActive))
				const countEl = tabEl.querySelector<HTMLElement>('.ec-tab-count')
				if (countEl) {
					countEl.textContent = enabledCount > 0 ? String(enabledCount) : ''
					countEl.classList.toggle('is-on', isOn)
					countEl.title =
						enabledCount > 0
							? `${enabledCount} ${enabledCount === 1 ? 'column' : 'columns'} ${isOn ? 'active' : 'enabled (tab off)'}`
							: ''
				}
				const chk = tabEl.querySelector<HTMLInputElement>('.ec-tab-toggle')
				if (chk && chk.checked !== isOn) chk.checked = isOn
			})
		}

		const syncScopeAndToolbar = () => {
			const tabMeta = TABS.find((t) => t.id === activeTab)
			const cols = getConfig()[activeTab].columns
			const uniformAlign = getUniformAlign(cols)
			scopeTextEl.textContent = tabMeta?.sub ?? ''

			alignAllBtns.forEach((btn) => {
				;(btn as HTMLButtonElement).disabled = cols.length === 0
				btn.classList.toggle('active', uniformAlign === btn.dataset.align)
			})

			const hasCustom = hasCustomExtraColumnWidths(activeTab)
			if (widthResetFeedback && hasCustom) {
				widthResetFeedback = false
				clearTimeout(widthResetTimer)
			}
			const labelSpan = resetWidthsBtn.querySelector('span')
			if (widthResetFeedback) {
				if (labelSpan) labelSpan.textContent = 'Widths Reset'
				resetWidthsBtn.classList.add('is-done')
				resetWidthsBtn.disabled = true
				resetWidthsBtn.title = 'Column widths reset to default'
			} else {
				if (labelSpan) labelSpan.textContent = 'Reset Widths'
				resetWidthsBtn.classList.remove('is-done')
				resetWidthsBtn.disabled = !hasCustom
				resetWidthsBtn.title = hasCustom
					? 'Reset custom column widths for this tab back to default'
					: "Column widths are already at default — drag dividers in Spotify's tracklist header to resize"
			}
		}

		const syncNotices = () => {
			const ctxCfg = getConfig()[activeTab]
			const cols = Array.isArray(ctxCfg.columns) ? ctxCfg.columns : []
			const isCtxActive =
				ctxCfg.enabled !== false && cols.some((c) => c.enabled)
			const activeCount = isCtxActive ? cols.filter((c) => c.enabled).length : 0
			const crowdWarn =
				(activeTab === 'playlist' && activeCount > 5) ||
				(activeTab === 'album' && activeCount > 4) ||
				(activeTab === 'artist' && activeCount > 2)

			const parts = []
			if (crowdWarn) {
				parts.push(
					`<div class="ec-notice ec-notice-info"><span>Rightmost columns auto-hide first on narrow windows.</span></div>`
				)
			}
			noticesEl.innerHTML = parts.join('')
		}

		const syncFooter = () => {
			if (undoState?.ctx === activeTab) {
				undoSlotEl.innerHTML = `<button type="button" class="ec-undo-btn" id="ec-undo-btn">↶ Undo ${escapeHtml(undoState.label)}</button>`
				undoSlotEl
					.querySelector<HTMLButtonElement>('#ec-undo-btn')
					?.addEventListener('click', () => {
						if (!undoState || undoState.ctx !== activeTab) return
						const previous = getConfig()[activeTab].columns
						getConfig()[activeTab] = structuredClone(undoState.snapshot)
						undoState = null
						clearTimeout(undoTimer)
						syncLegacyTypes()
						saveSettings()
						if (activeTab === 'playlist') {
							previous.forEach((old) => {
								const kept = getExtraColumnById('playlist', old.id)
								if (!kept || !kept.enabled || kept.type !== old.type) {
									handleExtraColumnConfigChanged(old.id, false, old.type)
								}
							})
						}
						scheduleRefresh(activeTab)
						syncAll({ forceRebuild: true })
						enforceBoundaries()
					})
			} else {
				undoSlotEl.innerHTML = `<span class="ec-hint">Tip: Drag dividers in Spotify's tracklist header to resize columns, or double-click to reset.</span>`
			}
		}

		const flipCards = (prevTops: Map<string, number>) => {
			if (prevTops.size === 0) return
			cardsListEl
				.querySelectorAll<HTMLElement>('.ec-card:not(.ec-exiting)')
				.forEach((el) => {
					const prevTop = prevTops.get(el.dataset.colId ?? '')
					if (prevTop === undefined) return
					const dy = prevTop - el.getBoundingClientRect().top
					if (Math.abs(dy) > 1) {
						el.animate(
							[
								{ transform: `translateY(${dy}px)` },
								{ transform: 'translateY(0)' },
							],
							{ duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
						)
					}
				})
		}

		const captureCardTops = () => {
			const map = new Map<string, number>()
			cardsListEl
				.querySelectorAll<HTMLElement>('.ec-card:not(.ec-exiting)')
				.forEach((el) => {
					map.set(el.dataset.colId ?? '', el.getBoundingClientRect().top)
				})
			return map
		}

		const startCardDrag = (e: PointerEvent, card: HTMLElement) => {
			if (e.button !== 0 || getConfig()[activeTab].columns.length <= 1) {
				return
			}
			e.preventDefault()
			const draggedId = card.dataset.colId
			if (!draggedId) return
			card.classList.add('ec-dragging')
			const dropLine = document.createElement('div')
			dropLine.className = 'ec-drop-line'
			let targetBeforeEl: HTMLElement | null = null
			let lastClientY = e.clientY

			const updateDropPos = (clientY: number) => {
				lastClientY = clientY
				const siblings = Array.from(
					cardsListEl.querySelectorAll<HTMLElement>('.ec-card:not(.ec-exiting)')
				).filter((el) => el !== card)
				targetBeforeEl = null
				for (const sib of siblings) {
					const r = sib.getBoundingClientRect()
					if (clientY < r.top + r.height / 2) {
						targetBeforeEl = sib
						break
					}
				}
				if (targetBeforeEl) cardsListEl.insertBefore(dropLine, targetBeforeEl)
				else cardsListEl.appendChild(dropLine)
			}

			const runAutoScroll = () => {
				dragAutoScrollRaf = undefined
				if (isClosing || !card.classList.contains('ec-dragging')) return
				const sr = listScrollEl.getBoundingClientRect()
				const zone = 34
				let delta = 0
				if (lastClientY < sr.top + zone) {
					delta = -Math.ceil(((sr.top + zone - lastClientY) / zone) * 8)
				} else if (lastClientY > sr.bottom - zone) {
					delta = Math.ceil(((lastClientY - (sr.bottom - zone)) / zone) * 8)
				}
				if (delta !== 0) {
					listScrollEl.scrollTop += delta
					updateDropPos(lastClientY)
					dragAutoScrollRaf = requestAnimationFrame(runAutoScroll)
				}
			}

			updateDropPos(e.clientY)

			const onMove = (ev: PointerEvent) => {
				updateDropPos(ev.clientY)
				dragAutoScrollRaf ??= requestAnimationFrame(runAutoScroll)
			}

			const onUp = () => {
				window.removeEventListener('pointermove', onMove, true)
				window.removeEventListener('pointerup', onUp, true)
				window.removeEventListener('pointercancel', onUp, true)
				stopDragAutoScroll()
				card.classList.remove('ec-dragging')
				dropLine.remove()
				if (isClosing) return
				const prevIds = getConfig()[activeTab].columns.map((c) => c.id)
				const ids = prevIds.filter((id) => id !== draggedId)
				if (targetBeforeEl) {
					const targetIdx = ids.indexOf(targetBeforeEl.dataset.colId ?? '')
					if (targetIdx !== -1) ids.splice(targetIdx, 0, draggedId)
					else ids.push(draggedId)
				} else {
					ids.push(draggedId)
				}
				if (ids.every((id, idx) => id === prevIds[idx])) return
				const prevTops = captureCardTops()
				clearUndoIfCtx(activeTab)
				runInternal(() => reorderExtraColumns(activeTab, ids, true))
				scheduleRefresh(activeTab)
				syncCards()
				flipCards(prevTops)
			}

			window.addEventListener('pointermove', onMove, {
				capture: true,
				signal: abortController.signal,
			})
			window.addEventListener('pointerup', onUp, {
				capture: true,
				signal: abortController.signal,
			})
			window.addEventListener('pointercancel', onUp, {
				capture: true,
				signal: abortController.signal,
			})
		}

		const patchCardElement = (
			cardEl: HTMLElement,
			col: ExtraColumn,
			idx: number,
			total: number
		) => {
			const align =
				col.align === 'left' || col.align === 'right' ? col.align : 'center'
			cardEl.dataset.idx = String(idx)
			cardEl.classList.toggle('ec-card-off', !col.enabled)

			const handle = cardEl.querySelector<HTMLElement>('.ec-drag-handle')
			if (handle) {
				handle.classList.toggle('is-disabled', total <= 1)
				handle.title = total <= 1 ? '' : 'Drag to reorder'
			}
			const upBtn = cardEl.querySelector<HTMLButtonElement>(
				'.ec-nudge-btn[data-nudge="-1"]'
			)
			const downBtn = cardEl.querySelector<HTMLButtonElement>(
				'.ec-nudge-btn[data-nudge="1"]'
			)
			if (upBtn) upBtn.disabled = idx === 0
			if (downBtn) downBtn.disabled = idx === total - 1

			const typeSel = cardEl.querySelector<HTMLSelectElement>('.ec-type-select')
			if (typeSel && typeSel.value !== col.type) typeSel.value = col.type

			const controlsEl = cardEl.querySelector('.ec-card-controls')
			if (!controlsEl) return
			let fmtSel = controlsEl.querySelector<HTMLSelectElement>('.ec-fmt-select')
			const hasFmt = !!EXTRA_COLUMN_FORMAT_OPTIONS[col.type]
			if (hasFmt) {
				if (!fmtSel) {
					fmtSel = document.createElement('select')
					fmtSel.className = 'ec-select ec-fmt-select'
					fmtSel.title = 'Display Format'
					fmtSel.addEventListener('change', (event) => {
						clearUndoIfCtx(activeTab)
						const selected = (event.currentTarget as HTMLSelectElement).value
						runInternal(() =>
							setExtraColumnFormat(activeTab, col.id, selected, true)
						)
						scheduleRefresh(activeTab)
						syncAll()
					})
					controlsEl.appendChild(fmtSel)
				}
				if (fmtSel.dataset.fmtType !== col.type) {
					fmtSel.dataset.fmtType = col.type
					fmtSel.innerHTML = renderFormatOptionsHtml(col)
				}
				const effFmt = getExtraColumnEffectiveFormat(
					col.type,
					col.format ?? null
				)
				if (fmtSel.value !== effFmt) fmtSel.value = effFmt
			} else if (fmtSel) {
				fmtSel.remove()
			}

			cardEl.querySelectorAll<HTMLButtonElement>('.ec-seg-btn').forEach((b) => {
				b.classList.toggle('active', b.dataset.align === align)
			})

			const toggleWrap = cardEl.querySelector<HTMLElement>(
				'.ec-card-toggle-wrap'
			)
			if (toggleWrap) {
				toggleWrap.title = col.enabled ? 'Hide column' : 'Show column'
			}
			const toggleInput =
				cardEl.querySelector<HTMLInputElement>('.ec-col-toggle')
			if (toggleInput && toggleInput.checked !== !!col.enabled) {
				toggleInput.checked = !!col.enabled
			}
		}

		const createCardElement = (
			col: ExtraColumn,
			idx: number,
			total: number
		) => {
			const cardEl = document.createElement('div')
			cardEl.className = 'ec-card'
			cardEl.dataset.colId = col.id
			cardEl.innerHTML = `
          <div class="ec-card-main">
              <div class="ec-drag-handle" title="Drag to reorder">${dragGripIconSvg}</div>
              <div class="ec-nudge-col">
                  <button type="button" class="ec-nudge-btn" data-nudge="-1" title="Move Up">▲</button>
                  <button type="button" class="ec-nudge-btn" data-nudge="1" title="Move Down">▼</button>
              </div>
              <div class="ec-card-controls">
                  <select class="ec-select ec-type-select" title="Column Data Type">${renderTypeOptionsHtml(col.type, activeTab)}</select>
              </div>
              <div class="ec-align-seg" role="group" aria-label="Column Alignment">
                  <button type="button" class="ec-seg-btn" data-align="left" title="Align Left">${alignLeftIconSvg}</button>
                  <button type="button" class="ec-seg-btn" data-align="center" title="Align Center">${alignCenterIconSvg}</button>
                  <button type="button" class="ec-seg-btn" data-align="right" title="Align Right">${alignRightIconSvg}</button>
              </div>
              <label class="switch ec-card-toggle-wrap">
                  <input type="checkbox" class="ec-col-toggle">
                  <span class="sliderx"></span>
              </label>
              <button type="button" class="ec-del-btn" title="Remove Column">${closeIcon16Svg}</button>
          </div>
      `

			cardEl
				.querySelector<HTMLElement>('.ec-drag-handle')
				?.addEventListener('pointerdown', (e) => startCardDrag(e, cardEl))

			cardEl.querySelectorAll<HTMLElement>('.ec-nudge-btn').forEach((btn) => {
				btn.addEventListener('click', () => {
					const id = col.id
					const delta = Number(btn.dataset.nudge)
					const ids = getConfig()[activeTab].columns.map((c) => c.id)
					const i = ids.indexOf(id)
					const target = i + delta
					if (i < 0 || target < 0 || target >= ids.length) return
					const prevTops = captureCardTops()
					;[ids[i], ids[target]] = [ids[target], ids[i]]
					clearUndoIfCtx(activeTab)
					runInternal(() => reorderExtraColumns(activeTab, ids, true))
					scheduleRefresh(activeTab)
					syncCards()
					flipCards(prevTops)
					if ((btn as HTMLButtonElement).disabled) {
						cardEl
							.querySelector<HTMLElement>(
								`.ec-nudge-btn[data-nudge="${-delta}"]`
							)
							?.focus()
					}
				})
			})

			cardEl
				.querySelector<HTMLElement>('.ec-type-select')
				?.addEventListener('change', (e) => {
					clearUndoIfCtx(activeTab)
					const type = (e.currentTarget as HTMLSelectElement).value
					if (!isColumnType(type)) return
					runInternal(() =>
						setExtraColumnType(activeTab, col.id, type, null, true)
					)
					scheduleRefresh(activeTab)
					syncAll()
					enforceBoundaries()
				})

			cardEl.querySelectorAll<HTMLElement>('.ec-seg-btn').forEach((btn) => {
				btn.addEventListener('click', () => {
					clearUndoIfCtx(activeTab)
					runInternal(() =>
						setExtraColumnAlign(activeTab, col.id, btn.dataset.align, true)
					)
					scheduleRefresh(activeTab)
					syncAll()
				})
			})

			cardEl
				.querySelector<HTMLElement>('.ec-col-toggle')
				?.addEventListener('change', (e) => {
					clearUndoIfCtx(activeTab)
					runInternal(() =>
						setExtraColumnEnabled(
							activeTab,
							col.id,
							(e.target as HTMLInputElement).checked,
							true
						)
					)
					scheduleRefresh(activeTab)
					syncAll()
					enforceBoundaries()
				})

			cardEl
				.querySelector<HTMLElement>('.ec-del-btn')
				?.addEventListener('click', () => {
					const colId = col.id
					const colObj = getExtraColumnById(activeTab, colId)
					const countBefore = getConfig()[activeTab].columns.length
					const prevAddRect =
						countBefore === 1 ? addRowBtn.getBoundingClientRect() : null
					pushUndo(
						activeTab,
						`Remove "${colObj ? EXTRA_COLUMN_TYPES[colObj.type].label : 'Column'}"`
					)
					runInternal(() => removeExtraColumn(activeTab, colId, true))
					scheduleRefresh(activeTab)

					if (countBefore <= 1) {
						syncAll()
						const emptyAddBtn =
							cardsListEl.querySelector<HTMLButtonElement>('#ec-empty-add')
						if (prevAddRect && emptyAddBtn) {
							const nextRect = emptyAddBtn.getBoundingClientRect()
							const dy = prevAddRect.top - nextRect.top
							if (Math.abs(dy) > 1) {
								emptyAddBtn.animate(
									[
										{ transform: `translateY(${dy}px)`, opacity: 0.7 },
										{ transform: 'translateY(0)', opacity: 1 },
									],
									{ duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
								)
							}
						}
						enforceBoundaries()
						return
					}

					const startH = cardEl.offsetHeight
					cardEl.classList.add('ec-exiting')
					cardEl.animate(
						[
							{
								height: `${startH}px`,
								opacity: 1,
								marginBottom: '0px',
								paddingTop: '7px',
								paddingBottom: '7px',
								borderWidth: '1px',
							},
							{
								height: '0px',
								opacity: 0,
								marginBottom: '-6px',
								paddingTop: '0px',
								paddingBottom: '0px',
								borderWidth: '0px',
							},
						],
						{ duration: 150, easing: 'ease-out', fill: 'forwards' }
					)
					syncTabs()
					syncScopeAndToolbar()
					syncNotices()
					const ctxCfg = getConfig()[activeTab]
					const remaining = ctxCfg.columns
					const isCtxActive =
						ctxCfg.enabled !== false && remaining.some((c) => c.enabled)
					cardsListEl.classList.toggle(
						'ec-list-dim',
						!isCtxActive && remaining.length > 0
					)
					cardsListEl
						.querySelectorAll<HTMLElement>('.ec-card:not(.ec-exiting)')
						.forEach((el, i) => {
							const c = remaining.find((x) => x.id === el.dataset.colId)
							if (c) patchCardElement(el, c, i, remaining.length)
						})
					const t = setTimeout(() => {
						activeExitTimers.delete(t)
						if (cardEl.isConnected) cardEl.remove()
						syncScrollbarOffset()
						enforceBoundaries()
					}, 155)
					activeExitTimers.add(t)
				})

			patchCardElement(cardEl, col, idx, total)
			return cardEl
		}

		const addNewColumnWithAnimation = (
			sourceBtn: HTMLButtonElement | null = null
		) => {
			const wasEmpty = getConfig()[activeTab].columns.length === 0
			const prevBtnRect =
				sourceBtn?.getBoundingClientRect() ??
				(wasEmpty
					? cardsListEl
							.querySelector<HTMLButtonElement>('#ec-empty-add')
							?.getBoundingClientRect()
					: addRowBtn.getBoundingClientRect())
			clearUndoIfCtx(activeTab)
			const created = runInternal(() =>
				addExtraColumn(activeTab, null, -1, null, null, true)
			)
			scheduleRefresh(activeTab)
			syncAll({ animateAddedId: created.id })

			const isOverflow =
				listScrollEl.scrollHeight > listScrollEl.clientHeight + 1
			if (prevBtnRect && (!isOverflow || wasEmpty)) {
				const nextRect = addRowBtn.getBoundingClientRect()
				const dy = prevBtnRect.top - nextRect.top
				if (Math.abs(dy) > 1) {
					addRowBtn.animate(
						[
							{
								transform: `translateY(${dy}px)`,
								opacity: wasEmpty ? 0.65 : 1,
							},
							{ transform: 'translateY(0)', opacity: 1 },
						],
						{
							duration: wasEmpty ? 240 : 190,
							easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
						}
					)
				}
			}
			if (isOverflow) {
				requestAnimationFrame(() => {
					listScrollEl.scrollTo({
						top: listScrollEl.scrollHeight,
						behavior: 'smooth',
					})
				})
			}
			enforceBoundaries()
		}

		const syncCards = ({
			animateAddedId = null,
			forceRebuild = false,
		}: { animateAddedId?: string | null; forceRebuild?: boolean } = {}) => {
			const ctxCfg = getConfig()[activeTab]
			const cols = Array.isArray(ctxCfg.columns) ? ctxCfg.columns : []
			const isCtxActive =
				ctxCfg.enabled !== false && cols.some((c) => c.enabled)
			const tabMeta = TABS.find((t) => t.id === activeTab)

			clearExitTimers()
			if (forceRebuild) {
				cardsListEl.innerHTML = ''
			} else {
				cardsListEl
					.querySelectorAll<HTMLElement>('.ec-card.ec-exiting')
					.forEach((el) => el.remove())
			}

			cardsListEl.classList.toggle(
				'ec-list-dim',
				!isCtxActive && cols.length > 0
			)

			if (cols.length === 0) {
				addRowWrapEl.hidden = true
				const existingEmpty =
					cardsListEl.querySelector<HTMLElement>('.ec-empty')
				if (!existingEmpty || existingEmpty.dataset.tab !== activeTab) {
					cardsListEl.innerHTML = `
                  <div class="ec-empty" data-tab="${activeTab}">
                      <div class="ec-empty-title">No extra columns configured for ${escapeHtml(tabMeta?.emptyLabel ?? '')}</div>
                      <div class="ec-empty-actions">
                          <button type="button" class="ec-btn ec-btn-primary" id="ec-empty-add">+ Add Column</button>
                      </div>
                  </div>
              `
					const emptyAddBtn =
						cardsListEl.querySelector<HTMLButtonElement>('#ec-empty-add')
					emptyAddBtn?.addEventListener('click', () =>
						addNewColumnWithAnimation(emptyAddBtn)
					)
				}
				requestAnimationFrame(syncScrollbarOffset)
				return
			}

			cardsListEl.querySelector<HTMLElement>('.ec-empty')?.remove()
			addRowWrapEl.hidden = false

			const existingMap = new Map<string, HTMLElement>()
			cardsListEl
				.querySelectorAll<HTMLElement>('.ec-card:not(.ec-exiting)')
				.forEach((el) => {
					if (el.dataset.colId) existingMap.set(el.dataset.colId, el)
				})

			const colIds = new Set(cols.map((c) => c.id))
			for (const [id, el] of existingMap.entries()) {
				if (!colIds.has(id)) {
					el.remove()
					existingMap.delete(id)
				}
			}

			let prevNode: HTMLElement | null = null
			cols.forEach((col, idx) => {
				const existing = existingMap.get(col.id)
				const cardEl = existing ?? createCardElement(col, idx, cols.length)
				if (existing) patchCardElement(cardEl, col, idx, cols.length)

				const expectedNext = prevNode
					? prevNode.nextSibling
					: cardsListEl.firstChild
				if (cardEl !== expectedNext) {
					cardsListEl.insertBefore(cardEl, expectedNext)
				}
				prevNode = cardEl

				if (!existing && animateAddedId === col.id) {
					cardEl.animate(
						[
							{ opacity: 0, transform: 'translateY(-8px)' },
							{ opacity: 1, transform: 'translateY(0)' },
						],
						{ duration: 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
					)
				}
			})

			requestAnimationFrame(syncScrollbarOffset)
		}

		const syncAll = (opts = {}) => {
			syncTabs()
			syncScopeAndToolbar()
			syncCards(opts)
			syncNotices()
			syncFooter()
		}

		const switchTab = (nextTab?: string) => {
			if (!isColumnContext(nextTab) || nextTab === activeTab) return
			activeTab = nextTab
			widthResetFeedback = false
			clearTimeout(widthResetTimer)
			listScrollEl.scrollTop = 0
			syncAll({ forceRebuild: true })
			enforceBoundaries()
		}

		;(
			shadowRoot.getElementById('ec-close-x') as HTMLButtonElement
		).addEventListener('click', onClose)
		;(
			shadowRoot.getElementById('ec-done-btn') as HTMLButtonElement
		).addEventListener('click', onClose)

		shadowRoot.querySelectorAll<HTMLElement>('.ec-tab').forEach((tabEl) => {
			tabEl.addEventListener('click', () => switchTab(tabEl.dataset.tab))
			tabEl.addEventListener('keydown', (e) => {
				if (
					(e.target as HTMLElement).closest<HTMLElement>('.ec-tab-toggle-wrap')
				) {
					return
				}
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault()
					switchTab(tabEl.dataset.tab)
				}
			})
		})

		shadowRoot
			.querySelectorAll<HTMLElement>('.ec-tab-toggle-wrap')
			.forEach((lbl) => {
				lbl.addEventListener('click', (e) => e.stopPropagation())
			})

		shadowRoot
			.querySelectorAll<HTMLElement>('.ec-tab-toggle')
			.forEach((chk) => {
				chk.addEventListener('change', (e) => {
					e.stopPropagation()
					const tid = chk.dataset.tab
					if (!isColumnContext(tid)) return
					const prevLen = getConfig()[tid].columns.length
					const prevEmptyRect =
						tid === activeTab &&
						prevLen === 0 &&
						(chk as HTMLInputElement).checked
							? cardsListEl
									.querySelector<HTMLButtonElement>('#ec-empty-add')
									?.getBoundingClientRect()
							: null
					runInternal(() =>
						setExtraColumnsContextEnabled(
							tid,
							(chk as HTMLInputElement).checked,
							true
						)
					)
					const nextCols = getConfig()[tid].columns
					if (nextCols.length !== prevLen) clearUndoIfCtx(tid)
					scheduleRefresh(tid)
					syncTabs()
					if (tid === activeTab) {
						const addedId =
							prevLen === 0 && nextCols.length === 1 ? nextCols[0].id : null
						syncScopeAndToolbar()
						syncCards({ animateAddedId: addedId })
						syncNotices()
						if (prevEmptyRect && addedId) {
							const nextRect = addRowBtn.getBoundingClientRect()
							const dy = prevEmptyRect.top - nextRect.top
							if (Math.abs(dy) > 1) {
								addRowBtn.animate(
									[
										{ transform: `translateY(${dy}px)`, opacity: 0.65 },
										{ transform: 'translateY(0)', opacity: 1 },
									],
									{ duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
								)
							}
						}
						enforceBoundaries()
					}
				})
			})

		addRowBtn.addEventListener('click', () =>
			addNewColumnWithAnimation(addRowBtn)
		)

		alignAllBtns.forEach((btn) => {
			btn.addEventListener('click', () => {
				clearUndoIfCtx(activeTab)
				runInternal(() =>
					setContextExtraColumnsAlign(activeTab, btn.dataset.align, true)
				)
				scheduleRefresh(activeTab)
				syncAll()
			})
		})

		resetWidthsBtn.addEventListener('click', () => {
			if (resetWidthsBtn.disabled) return
			resetExtraColumnWidths(activeTab)
			widthResetFeedback = true
			clearTimeout(widthResetTimer)
			syncScopeAndToolbar()
			widthResetTimer = setTimeout(() => {
				if (!isClosing && widthResetFeedback) {
					widthResetFeedback = false
					syncScopeAndToolbar()
				}
			}, 1400)
		})

		if (isFloating) {
			const header = shadowRoot.querySelector<HTMLElement>('.ec-header')
			header?.addEventListener('mousedown', (e) => {
				if (e.button !== 0 || (e.target as HTMLElement).closest('button')) {
					return
				}
				e.preventDefault()
				e.stopPropagation()
				const startX = e.clientX
				const startY = e.clientY
				const rect = modalContainer.getBoundingClientRect()
				const startLeft = rect.left
				const startTop = rect.top
				modalContainer.style.transition = 'none'
				modalContainer.style.transform = 'none'

				const onMove = (ev: MouseEvent) => {
					ev.preventDefault()
					const vW = window.innerWidth
					const vH = window.innerHeight
					const r = modalContainer.getBoundingClientRect()
					const minTop = Math.min(70, Math.max(10, vH - r.height - 10))
					const nextLeft = Math.max(
						10,
						Math.min(startLeft + (ev.clientX - startX), vW - r.width - 10)
					)
					const nextTop = Math.max(
						minTop,
						Math.min(startTop + (ev.clientY - startY), vH - r.height - 10)
					)
					modalContainer.style.left = `${nextLeft}px`
					modalContainer.style.top = `${nextTop}px`
				}

				const onUp = () => {
					document.removeEventListener('mousemove', onMove)
					document.removeEventListener('mouseup', onUp)
					modalContainer.style.transition =
						'opacity .18s ease,transform .18s ease'
					const r = modalContainer.getBoundingClientRect()
					storage.setItem(
						EXTRA_COLUMNS_WINDOW_POSITION_KEY,
						JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) })
					)
				}

				document.addEventListener('mousemove', onMove, {
					signal: abortController.signal,
				})
				document.addEventListener('mouseup', onUp, {
					signal: abortController.signal,
				})
			})
		}

		lifecycle.sync = () => {
			if (isInternalUpdate || isClosing) return
			syncAll()
			enforceBoundaries()
		}

		if (typeof ResizeObserver !== 'undefined') {
			scrollResizeObserver = new ResizeObserver(() => syncScrollbarOffset())
			scrollResizeObserver.observe(listScrollEl)
		}

		if (isFloating) {
			document.body.appendChild(modalContainer)
			syncAll({ forceRebuild: true })
			enforceBoundaries()
			requestAnimationFrame(() => {
				modalContainer.style.opacity = '1'
				modalContainer.style.transform = 'translateY(0)'
				syncScrollbarOffset()
			})
		} else if (overlay) {
			document.body.appendChild(overlay)
			overlay.appendChild(modalContainer)
			syncAll({ forceRebuild: true })
			requestAnimationFrame(() => {
				overlay.style.opacity = '1'
				syncScrollbarOffset()
			})
			overlay.addEventListener('click', (e) => {
				if (e.target === overlay) onClose()
			})
		}
	}
}
