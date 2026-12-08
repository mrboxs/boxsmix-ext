import { EXTRA_COLUMN_TYPES, isContextColumnType } from './settings.ts'
import type {
	ActiveColumn,
	ColumnAlignment,
	ColumnContext,
	ContextConfig,
	ExtraColumn,
	ExtraColumnType,
	createExtraColumnsSettings,
} from './settings.ts'

type ColumnSettingsDependencies = {
	settings: ReturnType<typeof createExtraColumnsSettings>
	getReleaseDateFormat: () => string
	getKeyDisplayMode: () => string
	saveSettings: () => void
	refreshExtraColumnsForContext: (context: ColumnContext) => void
	handleExtraColumnConfigChanged: (
		id: string,
		visible: boolean,
		type: ExtraColumnType
	) => void
	syncOpenExtraColumnsUi: () => void
	syncPlaylistViewSortHeaders: () => void
}

export function createColumnSettings({
	settings,
	getReleaseDateFormat,
	getKeyDisplayMode,
	saveSettings,
	refreshExtraColumnsForContext,
	handleExtraColumnConfigChanged,
	syncOpenExtraColumnsUi,
	syncPlaylistViewSortHeaders,
}: ColumnSettingsDependencies) {
	const contextToggleVersions = new WeakMap<ContextConfig, number>()

	function getExtraColumnEffectiveFormat(
		type: ExtraColumnType,
		formatOverride: string | null = null
	) {
		if (typeof formatOverride === 'string' && formatOverride.trim()) {
			return formatOverride.trim()
		}
		if (type === 'releaseDate' || type === 'trueReleaseDate') {
			return getReleaseDateFormat() || 'YYYY-MM-DD'
		}

		if (type === 'key' || type === 'djInfo') {
			return getKeyDisplayMode() || 'standard'
		}
		if (type === 'playCount') return 'raw'
		return ''
	}

	function getExtraColumnSizing(
		type: ExtraColumnType | undefined,
		formatOverride: string | null = null
	) {
		const meta = type ? EXTRA_COLUMN_TYPES[type] : undefined
		const base = {
			minW: meta?.minW ?? 72,
			weight: meta?.weight ?? 1.3,
			fmtBucket: '',
		}
		const fmt = type ? getExtraColumnEffectiveFormat(type, formatOverride) : ''
		if (
			type === 'playCount' &&
			(fmt === 'abbreviated' || fmt === 'rounded_abbreviated')
		) {
			return { minW: 70, weight: 1.0, fmtBucket: 'short' }
		}

		if (type === 'releaseDate' || type === 'trueReleaseDate') {
			if (fmt === 'YYYY') return { minW: 72, weight: 0.95, fmtBucket: 'short' }
			if (
				fmt === 'MMM D, YYYY' ||
				fmt === 'D MMM, YYYY' ||
				fmt === 'YYYY, MMM D'
			) {
				return { minW: 112, weight: 1.75, fmtBucket: 'long' }
			}
		}

		if (type === 'djInfo') {
			if (fmt === 'camelot' || fmt === 'openkey') {
				return { minW: 114, weight: 1.85, fmtBucket: 'short' }
			}
			if (fmt === 'full_name' || fmt === 'standard_camelot') {
				return { minW: 156, weight: 2.3, fmtBucket: 'long' }
			}
		}
		if (type === 'key') {
			if (fmt === 'camelot' || fmt === 'openkey') {
				return { minW: 58, weight: 0.85, fmtBucket: 'short' }
			}
			if (fmt === 'full_name' || fmt === 'standard_camelot') {
				return { minW: 108, weight: 1.6, fmtBucket: 'long' }
			}
		}
		return base
	}

	function pickNextExtraColumnType(context: ColumnContext) {
		const order: Array<ExtraColumnType> =
			context === 'playlist'
				? [
						'playCount',
						'releaseDate',
						'tempo',
						'key',
						'popularity',
						'trueReleaseDate',
						'djInfo',
						'energy',
						'danceability',
						'valence',
					]
				: [
						'releaseDate',
						'popularity',
						'tempo',
						'key',
						'trueReleaseDate',
						'djInfo',
						'energy',
						'danceability',
						'valence',
					]
		const used = new Set(
			settings.settings.config[context].columns.map((c) => c.type)
		)
		return order.find((t) => !used.has(t)) ?? order[0]
	}

	function getActiveExtraColumns(context: ColumnContext): Array<ActiveColumn> {
		const ctx = settings.settings.config[context]
		if (!ctx.enabled) return []
		const active: Array<ActiveColumn> = []
		for (const col of ctx.columns) {
			if (!col.enabled) continue
			const meta = EXTRA_COLUMN_TYPES[col.type]
			if (context !== 'playlist' && col.type === 'playCount') {
				continue
			}
			const sizing = getExtraColumnSizing(col.type, col.format ?? null)
			active.push({
				id: col.id,
				type: col.type,
				format: col.format ?? null,
				align:
					col.align === 'left' || col.align === 'right' ? col.align : 'center',
				label: meta.label,
				weight: sizing.weight,
				minW: sizing.minW,
				fmtBucket: sizing.fmtBucket,
			})
		}
		return active
	}

	function getExtraColumnById(
		context: ColumnContext,
		colId: string | null | undefined
	) {
		return (
			settings.settings.config[context].columns.find((c) => c.id === colId) ??
			null
		)
	}

	function setExtraColumnsContextEnabled(
		context: ColumnContext,
		enabled: boolean,
		skipRefresh = false
	) {
		const ctx = settings.settings.config[context]
		contextToggleVersions.set(ctx, (contextToggleVersions.get(ctx) ?? 0) + 1)
		const nextEnabled = !!enabled
		if (nextEnabled) {
			if (ctx.columns.length === 0) {
				const defType = context === 'playlist' ? 'playCount' : 'trueReleaseDate'
				ctx.columns.push({
					id: `col_${context[0]}_${Date.now().toString(36)}`,
					type: defType,
					enabled: true,
				})
			} else if (!ctx.columns.some((c) => c.enabled)) {
				ctx.columns[0].enabled = true
			}
		}
		ctx.enabled = nextEnabled
		settings.syncLegacyTypes()
		saveSettings()
		if (context === 'playlist' && !ctx.enabled) {
			for (const col of ctx.columns) {
				handleExtraColumnConfigChanged(col.id, false, col.type)
			}
		}
		syncOpenExtraColumnsUi()
		if (!skipRefresh) refreshExtraColumnsForContext(context)
		return true
	}

	function addExtraColumn(
		context: ColumnContext,
		type: ExtraColumnType | null = null,
		insertIndex = -1,
		format: string | null = null,
		align: ColumnAlignment | null = null,
		skipRefresh = false
	) {
		const ctx = settings.settings.config[context]
		const picked = type ?? pickNextExtraColumnType(context)
		const safeType = isContextColumnType(context, picked)
			? picked
			: context === 'playlist'
				? 'playCount'
				: 'trueReleaseDate'
		const col: ExtraColumn = {
			id: `col_${context[0]}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
			type: safeType,
			enabled: true,
		}
		if (typeof format === 'string' && format.trim()) col.format = format.trim()
		if (align === 'left' || align === 'right') col.align = align
		if (insertIndex >= 0 && insertIndex <= ctx.columns.length) {
			ctx.columns.splice(insertIndex, 0, col)
		} else ctx.columns.push(col)
		ctx.enabled = true
		settings.syncLegacyTypes()
		saveSettings()
		syncOpenExtraColumnsUi()
		if (!skipRefresh) refreshExtraColumnsForContext(context)
		return col
	}

	function removeExtraColumn(
		context: ColumnContext,
		colId: string,
		skipRefresh = false
	) {
		const ctx = settings.settings.config[context]
		const idx = ctx.columns.findIndex((c) => c.id === colId)
		if (idx === -1) return null
		const wasEnabled = ctx.enabled
		const toggleVersion = contextToggleVersions.get(ctx)
		const [removed] = ctx.columns.splice(idx, 1)
		if (!ctx.columns.some((c) => c.enabled)) ctx.enabled = false
		const disabledByRemoval = wasEnabled && !ctx.enabled
		settings.syncLegacyTypes()
		saveSettings()
		if (context === 'playlist') {
			handleExtraColumnConfigChanged(colId, false, removed.type)
		}
		syncOpenExtraColumnsUi()
		if (!skipRefresh) refreshExtraColumnsForContext(context)

		return () => {
			if (
				settings.settings.config[context] !== ctx ||
				ctx.columns.some(({ id }) => id === colId)
			) {
				return false
			}
			ctx.columns.splice(idx, 0, removed)
			if (
				disabledByRemoval &&
				contextToggleVersions.get(ctx) === toggleVersion
			) {
				ctx.enabled = true
			}
			settings.syncLegacyTypes()
			saveSettings()
			syncOpenExtraColumnsUi()
			if (!skipRefresh) refreshExtraColumnsForContext(context)
			return true
		}
	}

	function setExtraColumnType(
		context: ColumnContext,
		colId: string,
		newType: ExtraColumnType,
		format: string | null = null,
		skipRefresh = false
	) {
		const col = getExtraColumnById(context, colId)
		if (!col) return false
		if (
			(context === 'album' || context === 'artist') &&
			newType === 'playCount'
		) {
			return false
		}
		col.type = newType
		if (typeof format === 'string' && format.trim()) col.format = format.trim()
		else delete col.format
		settings.syncLegacyTypes()
		saveSettings()
		const isVisible =
			settings.settings.config[context].enabled !== false && !!col.enabled
		if (context === 'playlist') {
			handleExtraColumnConfigChanged(colId, isVisible, newType)
		}
		syncOpenExtraColumnsUi()
		if (!skipRefresh) refreshExtraColumnsForContext(context)
		return true
	}

	function setExtraColumnEnabled(
		context: ColumnContext,
		colId: string,
		enabled: boolean,
		skipRefresh = false
	) {
		const col = getExtraColumnById(context, colId)
		if (!col) return false
		col.enabled = !!enabled
		if (enabled) settings.settings.config[context].enabled = true
		else if (
			!settings.settings.config[context].columns.some((c) => c.enabled)
		) {
			settings.settings.config[context].enabled = false
		}
		settings.syncLegacyTypes()
		saveSettings()
		if (context === 'playlist') {
			handleExtraColumnConfigChanged(colId, col.enabled, col.type)
		}
		syncOpenExtraColumnsUi()
		if (!skipRefresh) refreshExtraColumnsForContext(context)
		return true
	}

	function setExtraColumnFormat(
		context: ColumnContext,
		colId: string,
		format: string | null,
		skipRefresh = false
	) {
		const col = getExtraColumnById(context, colId)
		if (!col) return false
		if (typeof format === 'string' && format.trim()) col.format = format.trim()
		else delete col.format
		saveSettings()
		document
			.querySelectorAll<HTMLElement>(`[data-sp-col-val="${colId}"]`)
			.forEach(resetExtraColumnCell)
		if (
			context === 'playlist' &&
			(col.type === 'key' || col.type === 'djInfo')
		) {
			const visible = settings.settings.config[context].enabled && col.enabled
			handleExtraColumnConfigChanged(col.id, visible, col.type)
		}
		syncOpenExtraColumnsUi()
		if (!skipRefresh) refreshExtraColumnsForContext(context)
		return true
	}

	function setExtraColumnAlign(
		context: ColumnContext,
		colId: string,
		align: string | undefined,
		skipRefresh = false
	) {
		const col = getExtraColumnById(context, colId)
		if (!col) return false
		if (align === 'left' || align === 'right') col.align = align
		else delete col.align
		saveSettings()
		syncOpenExtraColumnsUi()
		if (!skipRefresh) refreshExtraColumnsForContext(context)
		return true
	}

	function setContextExtraColumnsAlign(
		context: ColumnContext,
		align: string | undefined,
		skipRefresh = false
	) {
		const ctx = settings.settings.config[context]
		for (const col of ctx.columns) {
			if (align === 'left' || align === 'right') col.align = align
			else delete col.align
		}
		saveSettings()
		syncOpenExtraColumnsUi()
		if (!skipRefresh) refreshExtraColumnsForContext(context)
		return true
	}

	function reorderExtraColumns(
		context: ColumnContext,
		orderedIds: Array<string>,
		skipRefresh = false
	) {
		const ctx = settings.settings.config[context]
		const byId = new Map(ctx.columns.map((c) => [c.id, c]))
		const next = []
		for (const id of orderedIds) {
			const item = byId.get(id)
			if (item) {
				next.push(item)
				byId.delete(id)
			}
		}
		for (const item of byId.values()) next.push(item)
		ctx.columns = next
		settings.syncLegacyTypes()
		saveSettings()
		syncOpenExtraColumnsUi()
		if (!skipRefresh) {
			refreshExtraColumnsForContext(context)
			if (context === 'playlist') syncPlaylistViewSortHeaders()
		}
		return true
	}

	return {
		getActiveExtraColumns,
		getExtraColumnById,
		getExtraColumnSizing,
		getExtraColumnEffectiveFormat,
		addExtraColumn,
		removeExtraColumn,
		setExtraColumnsContextEnabled,
		setExtraColumnType,
		setExtraColumnEnabled,
		setExtraColumnFormat,
		setExtraColumnAlign,
		setContextExtraColumnsAlign,
		reorderExtraColumns,
	}
}

export function resetExtraColumnCell(cell: HTMLElement | null) {
	if (!cell) return
	cell.textContent = ''
	delete cell.dataset.spProcessed
	cell.onclick = null
	cell.onmouseover = null
	cell.onmouseout = null
	cell.classList.remove('sp-col-clickable')
	cell.style.cursor = ''
	cell.style.textDecoration = ''
	cell.style.color = ''
	cell.removeAttribute('title')
}
