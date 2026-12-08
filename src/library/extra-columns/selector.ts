import { closeIcon16Svg, settingsSvg, tagAddIconSvg } from '../icons.ts'
import {
	alignLeftIconSvg,
	alignCenterIconSvg,
	alignRightIconSvg,
	eyeOffIconSvg,
	moveLeftIconSvg,
	moveRightIconSvg,
} from './icons.ts'
import {
	columnTypeGroups,
	EXTRA_COLUMN_TYPES,
	EXTRA_COLUMN_FORMAT_OPTIONS,
} from './settings.ts'
import type { ColumnContext, ExtraColumnsConfig } from './settings.ts'
import type { createColumnSettings } from './columns.ts'
import { syncExtraColHeaderHoverLock } from './header.ts'

export const COLUMN_SELECTOR_ID = 'boxsmix-column-selector'

type SelectorDependencies = Pick<
	ReturnType<typeof createColumnSettings>,
	| 'getExtraColumnById'
	| 'setExtraColumnType'
	| 'setExtraColumnFormat'
	| 'setExtraColumnAlign'
	| 'setExtraColumnEnabled'
	| 'addExtraColumn'
	| 'removeExtraColumn'
	| 'reorderExtraColumns'
	| 'getExtraColumnEffectiveFormat'
> & {
	escapeHtml: (text: string) => string
	getConfig: () => ExtraColumnsConfig
	closeAllMenus: () => void
	showExtraColumnsManagerModal: (
		context: ColumnContext,
		fromSettings: boolean
	) => void
}

export function createColumnSelector({
	escapeHtml,
	getConfig,
	closeAllMenus,
	showExtraColumnsManagerModal,
	getExtraColumnById,
	setExtraColumnType,
	setExtraColumnFormat,
	setExtraColumnAlign,
	setExtraColumnEnabled,
	addExtraColumn,
	removeExtraColumn,
	reorderExtraColumns,
	getExtraColumnEffectiveFormat,
}: SelectorDependencies) {
	let selection:
		| { anchor: HTMLElement; menu: HTMLElement; abort: AbortController }
		| undefined

	function close() {
		const current = selection
		selection = undefined
		current?.abort.abort()
		current?.menu.remove()
	}
	function showColumnSelector(
		event: MouseEvent,
		ctx: ColumnContext,
		colId: string
	) {
		event.stopPropagation()
		const anchorBtn = event.currentTarget
		if (!(anchorBtn instanceof HTMLElement)) return
		const ownerHeaderCol = anchorBtn.closest<HTMLElement>(
			'.sp-extra-col-header, .boxsmix-column, .boxsmix-second-column'
		)

		const anchor = ownerHeaderCol ?? anchorBtn
		const isSameAnchor = selection?.anchor === anchor && event.type === 'click'

		closeAllMenus()
		close()

		if (isSameAnchor) return

		const targetCol = getExtraColumnById(ctx, colId)
		if (!targetCol) return

		if (ownerHeaderCol) ownerHeaderCol.classList.add('sp-col-menu-open')

		const abort = new AbortController()
		const { signal } = abort

		const allowPlayCount = ctx === 'playlist'

		const menu = document.createElement('div')
		menu.id = COLUMN_SELECTOR_ID
		selection = { anchor, menu, abort }
		menu.className = 'boxsmix-font-scope'
		menu.style.cssText =
			'position:fixed;z-index:9999;background-color:#282828;border-radius:6px;padding:4px;box-shadow:0 16px 28px rgba(0,0,0,.45),0 6px 10px rgba(0,0,0,.28);min-width:196px;max-width:224px;display:flex;flex-direction:column;border:1px solid #3e3e3e;'

		const shadowRoot = menu.attachShadow({ mode: 'open' })
		const menuStyle = document.createElement('style')
		menuStyle.innerHTML = `
      :host{font-family:'SpotifyMixUI',sans-serif!important;color:#fff}
      *,*::before,*::after{box-sizing:border-box;font-family:'SpotifyMixUI',sans-serif!important}
      .sp-cs-top{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:2px 4px 5px;border-bottom:1px solid #383838;margin-bottom:3px}
      .sp-cs-grp{display:inline-flex;align-items:center;gap:2px;background:#1e1e1e;border:1px solid #383838;border-radius:5px;padding:2px}
      .sp-cs-icon-btn{background:transparent;border:none;color:#a0a0a0;width:23px;height:21px;border-radius:3px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;transition:all .12s}
      .sp-cs-icon-btn:hover:not(:disabled){color:#fff;background:rgba(255,255,255,.1)}
      .sp-cs-icon-btn.active{color:#1ed760;background:rgba(30,215,96,.2)}
      .sp-cs-icon-btn:disabled{opacity:.28;cursor:default}
      .sp-cs-list{position:relative;display:flex;flex-direction:column;max-height:300px;overflow-y:auto;padding-right:2px;scrollbar-gutter:stable;scrollbar-width:auto!important;scrollbar-color:auto!important}
      .sp-cs-list::-webkit-scrollbar{width:3px!important;height:3px!important;background-color:transparent!important;display:block!important}
      .sp-cs-list::-webkit-scrollbar-button{display:none!important;height:0!important;width:0!important;background-color:transparent!important}
      .sp-cs-list::-webkit-scrollbar-thumb{background-color:#535353!important;border-radius:20px!important;border:none!important}
      .sp-cs-list::-webkit-scrollbar-thumb:hover{background-color:#727272!important}
      .sp-cs-list::-webkit-scrollbar-track{background:transparent!important;border:none!important;box-shadow:none!important;margin:4px 0!important}
      .sp-cs-list::-webkit-scrollbar-corner{background:transparent!important}
      .sp-cs-group-hdr{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#7a7a7a;padding:5px 8px 2px;user-select:none}
      .sp-cs-group-hdr:not(:first-child){border-top:1px solid rgba(255,255,255,.06);margin-top:3px;padding-top:6px}
      .sp-col-row{display:flex;align-items:center;position:relative;border-radius:3px}
      .sp-col-row:hover,.sp-col-row.selected{background-color:rgba(255,255,255,.1)}
      .sp-col-item-btn{color:#b3b3b3;padding:3px 8px;width:100%;text-align:left;background:transparent;border:none;cursor:pointer;display:flex;align-items:center;font-size:12.5px;height:26px!important;min-height:26px!important;flex-grow:1;border-radius:3px}
      .sp-col-row:hover .sp-col-item-btn,.sp-col-row.selected .sp-col-item-btn{color:#fff}
      .sp-col-row.selected .sp-col-item-btn{color:#1ed760}
      .sp-col-settings-btn{background:transparent;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;width:25px;height:25px;padding:5px;flex-shrink:0;opacity:.7;border-radius:3px;transition:opacity .15s,background .15s,fill .15s;fill:#b3b3b3}
      .sp-col-settings-btn:hover,.sp-col-settings-btn.open{opacity:1;background:rgba(255,255,255,.12);fill:#fff}
      .sp-col-settings-btn.open{fill:#1ed760}
      .sp-col-row:hover .sp-col-settings-btn,.sp-col-row.selected .sp-col-settings-btn{fill:#fff}
      .sp-col-row.selected .sp-col-settings-btn.open{fill:#1ed760}
      .sp-col-settings-btn svg{width:14px;height:14px;fill:inherit}
      .sp-cs-footer{display:flex;flex-direction:column;gap:3px;padding-top:5px;margin-top:4px;border-top:1px solid #383838}
      .sp-cs-actions{display:grid;grid-template-columns:1fr 1fr;gap:3px}
      .sp-cs-act-btn{background:rgba(255,255,255,.05);border:none;border-radius:4px;color:#c8c8c8;font-size:11.5px;font-weight:600;height:26px;padding:0 7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;transition:all .12s;white-space:nowrap}
      .sp-cs-act-btn:hover{background:rgba(255,255,255,.13);color:#fff}
      .sp-cs-act-btn.danger:hover{background:rgba(235,77,75,.22);color:#ff7b7b}
      .sp-cs-act-btn.accent{color:#1ed760}
      .sp-cs-act-btn.accent:hover{background:rgba(30,215,96,.18);color:#fff}
      .sp-cs-act-btn svg{width:13px;height:13px;flex-shrink:0}
      .sp-cs-act-btn svg:not([fill="none"]){fill:currentColor}
      .sp-cs-icon-btn,.sp-col-item-btn,.sp-col-settings-btn,.sp-cs-act-btn{outline:none}
      .sp-cs-icon-btn:focus-visible,.sp-col-item-btn:focus-visible,.sp-col-settings-btn:focus-visible,.sp-cs-act-btn:focus-visible{box-shadow:inset 0 0 0 1.5px rgba(30,215,96,.7)}
  `
		shadowRoot.appendChild(menuStyle)

		const allDropdowns: Array<HTMLElement> = []
		const allSettingsBtns: Array<HTMLButtonElement> = []

		const closeSubDropdowns = () => {
			allDropdowns.forEach((d) => {
				d.style.display = 'none'
				if (d.parentNode) d.parentNode.removeChild(d)
			})
			allSettingsBtns.forEach((b) => b.classList.remove('open'))
		}

		const closeSelectorMenu = () => {
			if (selection?.menu === menu) close()
		}

		signal.addEventListener('abort', () => {
			if (ownerHeaderCol) {
				ownerHeaderCol.classList.remove('sp-col-menu-open')
				syncExtraColHeaderHoverLock(ownerHeaderCol, false)
			}
			closeSubDropdowns()
		})

		const positionMenu = () => {
			if (selection?.menu !== menu) return
			const anchorEl = ownerHeaderCol?.isConnected ? ownerHeaderCol : anchorBtn
			if (
				!anchorEl.isConnected ||
				anchorEl.getAttribute('data-sp-overflow-hidden') === 'true'
			) {
				closeSelectorMenu()
				return
			}
			const rect = anchorEl.getBoundingClientRect()
			if (rect.width === 0 && rect.height === 0) {
				closeSelectorMenu()
				return
			}
			const menuWidth = menu.offsetWidth
			const menuHeight = menu.offsetHeight
			const viewportWidth = window.innerWidth
			const viewportHeight = window.innerHeight
			let top = rect.bottom + 7
			let left = rect.left + rect.width / 2 - menuWidth / 2
			if (left + menuWidth > viewportWidth - 10) {
				left = viewportWidth - menuWidth - 10
			}
			if (left < 10) left = 10
			if (top + menuHeight > viewportHeight - 10) {
				top = Math.max(10, rect.top - menuHeight - 6)
			}
			menu.style.top = `${top}px`
			menu.style.left = `${left}px`
		}

		const topBar = document.createElement('div')
		topBar.className = 'sp-cs-top'

		const moveGrp = document.createElement('div')
		moveGrp.className = 'sp-cs-grp'
		const moveLeftBtn = document.createElement('button')
		moveLeftBtn.type = 'button'
		moveLeftBtn.className = 'sp-cs-icon-btn'
		moveLeftBtn.title = 'Move Column Left'
		moveLeftBtn.innerHTML = moveLeftIconSvg
		const moveRightBtn = document.createElement('button')
		moveRightBtn.type = 'button'
		moveRightBtn.className = 'sp-cs-icon-btn'
		moveRightBtn.title = 'Move Column Right'
		moveRightBtn.innerHTML = moveRightIconSvg
		moveGrp.appendChild(moveLeftBtn)
		moveGrp.appendChild(moveRightBtn)

		const alignGrp = document.createElement('div')
		alignGrp.className = 'sp-cs-grp'
		const alignDefs = [
			{ val: 'left', title: 'Align Left', svg: alignLeftIconSvg },
			{ val: 'center', title: 'Align Center', svg: alignCenterIconSvg },
			{ val: 'right', title: 'Align Right', svg: alignRightIconSvg },
		]
		const alignBtns = alignDefs.map((def) => {
			const b = document.createElement('button')
			b.type = 'button'
			b.className = 'sp-cs-icon-btn'
			b.title = def.title
			b.dataset.align = def.val
			b.innerHTML = def.svg
			b.onclick = (e) => {
				e.stopPropagation()
				setExtraColumnAlign(ctx, targetCol.id, def.val)
				syncTopBarState()
			}
			alignGrp.appendChild(b)
			return b
		})

		const syncTopBarState = () => {
			const enabledCols = getConfig()[ctx].columns.filter((c) => c.enabled)
			const visIdx = enabledCols.findIndex((c) => c.id === targetCol.id)
			moveLeftBtn.disabled = visIdx <= 0
			moveRightBtn.disabled = visIdx === -1 || visIdx >= enabledCols.length - 1
			const curAlign =
				targetCol.align === 'left' || targetCol.align === 'right'
					? targetCol.align
					: 'center'
			alignBtns.forEach((b) =>
				b.classList.toggle('active', b.dataset.align === curAlign)
			)
		}

		const moveColumnBy = (dir: number) => {
			closeSubDropdowns()
			const allCols = getConfig()[ctx].columns
			const enabledCols = allCols.filter((c) => c.enabled)
			const visIdx = enabledCols.findIndex((c) => c.id === targetCol.id)
			const swapCol = enabledCols.at(visIdx + dir)
			if (visIdx + dir < 0 || !swapCol) return
			const ids = allCols.map((c) => c.id)
			const i1 = ids.indexOf(targetCol.id)
			const i2 = ids.indexOf(swapCol.id)
			if (i1 === -1 || i2 === -1) return
			;[ids[i1], ids[i2]] = [ids[i2], ids[i1]]
			reorderExtraColumns(ctx, ids)
			syncTopBarState()
			requestAnimationFrame(positionMenu)
		}

		moveLeftBtn.onclick = (e) => {
			e.stopPropagation()
			moveColumnBy(-1)
		}
		moveRightBtn.onclick = (e) => {
			e.stopPropagation()
			moveColumnBy(1)
		}

		syncTopBarState()
		topBar.appendChild(moveGrp)
		topBar.appendChild(alignGrp)
		shadowRoot.appendChild(topBar)

		const listEl = document.createElement('div')
		listEl.className = 'sp-cs-list'
		listEl.addEventListener('scroll', closeSubDropdowns, { passive: true })

		columnTypeGroups.forEach((group) => {
			const types = group.types.filter(
				(t) => allowPlayCount || t !== 'playCount'
			)
			if (types.length === 0) return

			const hdr = document.createElement('div')
			hdr.className = 'sp-cs-group-hdr'
			hdr.textContent = group.label
			listEl.appendChild(hdr)

			types.forEach((typeKey) => {
				const meta = EXTRA_COLUMN_TYPES[typeKey]
				const fmtOpts = EXTRA_COLUMN_FORMAT_OPTIONS[typeKey]
				const itemRow = document.createElement('div')
				itemRow.className = 'sp-col-row'

				const item = document.createElement('button')
				item.type = 'button'
				item.className = 'sp-col-item-btn'
				item.textContent = meta.fullLabel

				if (targetCol.enabled && targetCol.type === typeKey) {
					itemRow.classList.add('selected')
				}

				item.onclick = (e) => {
					e.stopPropagation()
					if (targetCol.enabled && targetCol.type === typeKey) {
						closeSelectorMenu()
						return
					}
					setExtraColumnType(ctx, targetCol.id, typeKey)
					closeSelectorMenu()
				}

				itemRow.appendChild(item)

				if (fmtOpts) {
					const settingsBtn = document.createElement('button')
					settingsBtn.type = 'button'
					settingsBtn.className = 'sp-col-settings-btn'
					settingsBtn.title = `${meta.fullLabel} Format`
					settingsBtn.innerHTML = settingsSvg
					allSettingsBtns.push(settingsBtn)

					const dropdown = document.createElement('div')
					dropdown.className = 'boxsmix-font-scope'
					dropdown.style.cssText =
						'display:none;position:fixed;background-color:#282828;min-width:155px;box-shadow:0 10px 20px rgba(0,0,0,.45);z-index:10001;border-radius:6px;padding:4px;border:1px solid #3e3e3e;overflow:hidden;flex-direction:column;'

					const dropShadow = dropdown.attachShadow({ mode: 'open' })
					allDropdowns.push(dropdown)

					const renderDropdownContent = () => {
						const effFmt = getExtraColumnEffectiveFormat(
							typeKey,
							targetCol.type === typeKey ? (targetCol.format ?? null) : null
						)
						dropShadow.innerHTML = `
                      <style>
                          :host{font-family:'SpotifyMixUI',sans-serif!important;color:#fff;display:flex;flex-direction:column;min-height:0;flex:1}
                          *,*::before,*::after{box-sizing:border-box;font-family:'SpotifyMixUI',sans-serif!important}
                          .sp-cs-sublist{display:flex;flex-direction:column;overflow-y:auto;min-height:0;max-height:100%;scrollbar-width:auto!important;scrollbar-color:auto!important}
                          .sp-cs-sublist::-webkit-scrollbar{width:3px!important;height:3px!important;background-color:transparent!important;display:block!important}
                          .sp-cs-sublist::-webkit-scrollbar-button{display:none!important;height:0!important;width:0!important;background-color:transparent!important}
                          .sp-cs-sublist::-webkit-scrollbar-thumb{background-color:#535353!important;border-radius:20px!important;border:none!important}
                          .sp-cs-sublist::-webkit-scrollbar-track{background:transparent!important;border:none!important;box-shadow:none!important;margin:4px 0!important}
                          .sp-cs-sublist::-webkit-scrollbar-corner{background:transparent!important}
                          button{color:#b3b3b3;padding:6px 10px;display:block;width:100%;text-align:left;background:none;border:none;cursor:pointer;font-size:12.5px;margin:0;border-radius:3px;height:auto!important;min-height:unset!important;outline:none}
                          button:hover{background-color:rgba(255,255,255,.1);color:#fff}
                          button:focus-visible{box-shadow:inset 0 0 0 1.5px rgba(30,215,96,.7)}
                          button.selected{color:#1ed760;background-color:rgba(30,215,96,.12)}
                      </style>
                      <div class="sp-cs-sublist">${fmtOpts.map((o) => `<button type="button" data-fmt="${escapeHtml(o.value)}" class="${effFmt === o.value ? 'selected' : ''}">${escapeHtml(o.label)}</button>`).join('')}</div>
                  `
						dropShadow.querySelectorAll('button').forEach((btn) => {
							btn.onclick = (e) => {
								e.stopPropagation()
								const val = btn.dataset.fmt ?? null
								if (targetCol.type === typeKey) {
									setExtraColumnFormat(ctx, targetCol.id, val)
									renderDropdownContent()
									closeSubDropdowns()
								} else {
									setExtraColumnType(ctx, targetCol.id, typeKey, val)
									closeSelectorMenu()
								}
							}
						})
					}
					renderDropdownContent()

					settingsBtn.onclick = (e) => {
						e.stopPropagation()
						const isVisible = dropdown.style.display === 'flex'
						closeSubDropdowns()

						if (!isVisible) {
							renderDropdownContent()
							settingsBtn.classList.add('open')
							document.body.appendChild(dropdown)
							dropdown.style.maxHeight = ''
							dropdown.style.display = 'flex'

							const btnRect = settingsBtn.getBoundingClientRect()
							const dRect = dropdown.getBoundingClientRect()
							const vW = window.innerWidth
							const vH = window.innerHeight

							let dLeft = btnRect.right + 6
							if (dLeft + dRect.width > vW - 10) {
								dLeft = btnRect.left - dRect.width - 6
							}

							const margin = 10
							const spaceBelow = vH - btnRect.top - margin
							const spaceAbove = btnRect.bottom - margin

							let dTop
							if (dRect.height <= spaceBelow) dTop = btnRect.top
							else if (dRect.height <= spaceAbove) {
								dTop = btnRect.bottom - dRect.height
							} else if (spaceBelow > spaceAbove) {
								dropdown.style.maxHeight = `${spaceBelow}px`
								dTop = btnRect.top
							} else {
								dropdown.style.maxHeight = `${spaceAbove}px`
								dTop = btnRect.bottom - dropdown.offsetHeight
							}

							dropdown.style.left = `${dLeft}px`
							dropdown.style.top = `${dTop}px`
						}
					}

					itemRow.appendChild(settingsBtn)
				}

				listEl.appendChild(itemRow)
			})
		})
		shadowRoot.appendChild(listEl)

		const footer = document.createElement('div')
		footer.className = 'sp-cs-footer'

		const row1 = document.createElement('div')
		row1.className = 'sp-cs-actions'

		const hideBtn = document.createElement('button')
		hideBtn.type = 'button'
		hideBtn.className = 'sp-cs-act-btn'
		hideBtn.title = 'Hide column (keeps it in Manager)'
		hideBtn.innerHTML = `${eyeOffIconSvg}<span>Hide</span>`
		hideBtn.onclick = (e) => {
			e.stopPropagation()
			setExtraColumnEnabled(ctx, targetCol.id, false)
			closeSelectorMenu()
		}

		const removeBtn = document.createElement('button')
		removeBtn.type = 'button'
		removeBtn.className = 'sp-cs-act-btn danger'
		removeBtn.title = 'Delete column'
		removeBtn.innerHTML = `${closeIcon16Svg}<span>Remove</span>`
		removeBtn.onclick = (e) => {
			e.stopPropagation()
			removeExtraColumn(ctx, targetCol.id)
			closeSelectorMenu()
		}

		row1.appendChild(hideBtn)
		row1.appendChild(removeBtn)

		const row2 = document.createElement('div')
		row2.className = 'sp-cs-actions'

		const addRightBtn = document.createElement('button')
		addRightBtn.type = 'button'
		addRightBtn.className = 'sp-cs-act-btn accent'
		addRightBtn.title = 'Insert a new column to the right'
		addRightBtn.innerHTML = `${tagAddIconSvg}<span>Add Right</span>`
		addRightBtn.onclick = (e) => {
			e.stopPropagation()
			const cols = getConfig()[ctx].columns
			const idx = cols.findIndex((c) => c.id === targetCol.id)
			addExtraColumn(ctx, null, idx !== -1 ? idx + 1 : -1)
			closeSelectorMenu()
		}

		const manageBtn = document.createElement('button')
		manageBtn.type = 'button'
		manageBtn.className = 'sp-cs-act-btn'
		manageBtn.title = 'Open Extra Columns Manager'
		manageBtn.innerHTML = `${settingsSvg}<span>Manage</span>`
		manageBtn.onclick = (e) => {
			e.stopPropagation()
			closeSelectorMenu()
			showExtraColumnsManagerModal(ctx, false)
		}

		row2.appendChild(addRightBtn)
		row2.appendChild(manageBtn)

		footer.appendChild(row1)
		footer.appendChild(row2)
		shadowRoot.appendChild(footer)

		document.body.appendChild(menu)
		positionMenu()

		const selectedRow = listEl.querySelector<HTMLElement>(
			'.sp-col-row.selected'
		)
		if (
			selectedRow &&
			selectedRow.offsetTop + selectedRow.offsetHeight > listEl.clientHeight
		) {
			listEl.scrollTop = Math.max(
				0,
				selectedRow.offsetTop -
					listEl.clientHeight / 2 +
					selectedRow.offsetHeight / 2
			)
		}

		const clickOutsideHandler = (e: Event) => {
			const path = e.composedPath()
			if (path.includes(menu)) return
			if (allDropdowns.some((d) => path.includes(d))) return
			if (e.type === 'click' && path.includes(anchorBtn)) return
			closeSelectorMenu()
		}

		setTimeout(() => {
			document.addEventListener('click', clickOutsideHandler, {
				capture: true,
				signal,
			})
			document.addEventListener('contextmenu', clickOutsideHandler, {
				capture: true,
				signal,
			})
			document.addEventListener(
				'keydown',
				(e) => {
					if (e.key === 'Escape') closeSelectorMenu()
				},
				{ capture: true, signal }
			)
			window.addEventListener('wheel', clickOutsideHandler, {
				capture: true,
				signal,
			})
			window.addEventListener('resize', closeSelectorMenu, { signal })
		}, 0)
	}

	return { show: showColumnSelector, close }
}
