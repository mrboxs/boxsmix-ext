import type { createExtraColumnBatchReads } from './batch-metadata.ts'
import {
	recordPlaylistView,
	registerPhysicalPlaylistMethods,
	registerPlaylistPlayback,
} from '../../spotify/playlist-host.ts'
import { eventData } from '../../spotify/playlist-contents.ts'
import type {
	createPlaylistContents,
	PlaylistContents,
	PlaylistQuery,
} from '../../spotify/playlist-contents.ts'
import type { PlayerAPI, Track } from '../../spotify/spicetify.ts'
import type {
	ColumnFormatters,
	ExtraColumnsDependencies,
} from './dependencies.ts'
import type { createExtraColumnMetadataCache } from './metadata-cache.ts'
import type { ExtraColumn, ExtraColumnType } from './settings.ts'
import { createColumnSortValues } from './sort-values.ts'
import type { SortDirection, SortValues } from './sort-values.ts'

type Items = PlaylistContents['items']
type SortState = {
	slot: string
	colType: ExtraColumnType
	keyMode: string | null
	dir: SortDirection
	rawItems: Items
	sortedItems: Items
	values: SortValues
	filteredCache: Map<string, Items>
	lastFilterKey: string
}
type SortJob = {
	slot: string
	colType: ExtraColumnType
	keyMode: string | null
	spinnerVisible: boolean
	timer?: ReturnType<typeof setTimeout>
}
type SortDependencies = Pick<
	ExtraColumnsDependencies,
	| 'playlistAPI'
	| 'player'
	| 'nativePlaylistSettings'
	| 'getCurrentUri'
	| 'isPlaylist'
	| 'metadata'
> &
	Pick<
		ColumnFormatters,
		'formatKey' | 'getKeyDisplayMode' | 'getCamelotSortValue'
	> & {
		playlist: ReturnType<typeof createPlaylistContents>
		cache: ReturnType<typeof createExtraColumnMetadataCache>
		getTempoKey: ReturnType<typeof createExtraColumnBatchReads>['getTempoKey']
		getColumn: (slot: string) => ExtraColumn | null
		syncHeaders: () => void
		refreshView: (uri: string, emitUpdate: () => void) => void
	}

function playbackRow({ uri, uid }: Pick<Track, 'uri' | 'uid'>) {
	return { uri, uid: uid ?? '' }
}

function filterKey(options: PlaylistQuery | undefined) {
	if (!options) return ''
	const f = options.filter ? String(options.filter).trim() : ''
	const p = options.filterPredicates?.length ? options.filterPredicates : null
	const d = options.descriptorFilter
		? String(options.descriptorFilter).trim()
		: ''
	return f || p || d ? JSON.stringify({ f, p, d }) : ''
}

type PlaybackContext = Parameters<PlayerAPI['play']>[0] & {
	playlistQueryOptions?: PlaylistQuery
}

type PlayArgs = [
	context: PlaybackContext | string | null | undefined,
	origin?: Parameters<PlayerAPI['play']>[1],
	options?: Partial<Parameters<PlayerAPI['play']>[2]>,
	...remaining: Array<unknown>,
]
type NativePlay = (this: PlayerAPI, ...args: PlayArgs) => unknown

export function createPlaylistColumnSort(deps: SortDependencies) {
	const {
		playlist,
		playlistAPI,
		player,
		nativePlaylistSettings,
		getCurrentUri,
		syncHeaders,
	} = deps
	const values = createColumnSortValues(
		deps.metadata,
		deps.getTempoKey,
		deps.cache,
		deps
	)
	const states = new Map<string, SortState>()
	const loading = new Map<string, SortJob>()
	const resyncTimers = new Map<string, ReturnType<typeof setTimeout>>()
	let syntheticUpdate = false
	let unhook: (() => void) | undefined

	function headerState(uri: string | null) {
		const sortable = Boolean(uri && deps.isPlaylist(uri))
		return {
			sortable,
			active: sortable && uri ? states.get(uri) : undefined,
			loading: sortable && uri ? loading.get(uri) : undefined,
		}
	}

	function refresh(uri: string) {
		deps.refreshView(uri, () => {
			syntheticUpdate = true
			try {
				playlistAPI.getEvents?.()?.emit?.('update', { uri })
			} finally {
				syntheticUpdate = false
			}
		})
	}

	function cancel(uri: string) {
		const job = loading.get(uri)
		if (!job) return false
		clearTimeout(job.timer)
		loading.delete(uri)
		syncHeaders()
		return true
	}

	function clear(uri: string, shouldRefresh = true) {
		cancel(uri)
		const hadSort = states.delete(uri)
		clearTimeout(resyncTimers.get(uri))
		resyncTimers.delete(uri)
		if (hadSort && shouldRefresh) refresh(uri)
		syncHeaders()
	}

	function cancelOtherPages(uri: string | null) {
		for (const pending of loading.keys()) {
			if (pending !== uri) cancel(pending)
		}
	}

	function clearNativeSort(uri: string) {
		try {
			const native = nativePlaylistSettings?.getItem?.('sortedState')
			if (native && typeof native === 'object' && Object.hasOwn(native, uri)) {
				const next = { ...native } as Record<string, unknown>
				delete next[uri]
				nativePlaylistSettings?.setItem?.('sortedState', next)
			}
		} catch {}
	}

	function store(uri: string, state: SortState) {
		states.delete(uri)
		states.set(uri, state)
		for (const key of states.keys()) {
			if (states.size <= 6) break
			if (key !== uri && key !== getCurrentUri()) clear(key, false)
		}
	}

	function directionFor(type: ExtraColumnType): SortDirection {
		return type === 'key' || type === 'djInfo' ? 'ASC' : 'DESC'
	}

	function keyModeFor(type: ExtraColumnType, format?: string) {
		return type === 'key' || type === 'djInfo'
			? (format ?? deps.getKeyDisplayMode())
			: null
	}

	async function cycle(slot: string) {
		const uri = getCurrentUri()
		const col = deps.getColumn(slot)
		if (!uri || !deps.isPlaylist(uri) || !col) return
		const colType = col.type
		const keyMode = keyModeFor(colType, col.format)
		const pending = loading.get(uri)
		if (pending?.slot === slot && pending.colType === colType) return
		if (pending) cancel(uri)
		const firstDir = directionFor(colType)
		const previous = states.get(uri)
		if (previous?.slot === slot && previous.colType === colType) {
			if (previous.dir !== firstDir) {
				clear(uri)
			} else {
				previous.dir = firstDir === 'ASC' ? 'DESC' : 'ASC'
				previous.keyMode = keyMode
				previous.sortedItems = values.sorted(
					previous.rawItems,
					colType,
					previous.values,
					previous.dir,
					keyMode
				)
				previous.filteredCache.clear()
				refresh(uri)
				syncHeaders()
			}
			return
		}

		const job: SortJob = { slot, colType, keyMode, spinnerVisible: false }
		loading.set(uri, job)
		const stale = () => loading.get(uri) !== job || getCurrentUri() !== uri
		job.timer = setTimeout(() => {
			if (stale()) return
			job.spinnerVisible = true
			syncHeaders()
		}, 280)

		try {
			const items = await playlist.fetchAll(uri, null, stale, {
				keepReleaseExt: colType === 'releaseDate',
			})
			if (!items?.length || stale()) return
			const enriched = await values.enrich(items, colType, stale)
			if (!enriched || stale()) return
			clearTimeout(job.timer)
			loading.delete(uri)
			store(uri, {
				slot,
				colType,
				keyMode,
				dir: firstDir,
				rawItems: items,
				sortedItems: values.sorted(items, colType, enriched, firstDir, keyMode),
				values: enriched,
				filteredCache: new Map(),
				lastFilterKey: states.get(uri)?.lastFilterKey ?? '',
			})
			clearNativeSort(uri)
			refresh(uri)
		} catch (error) {
			console.error('[BoxsMix] Extra column view sort failed:', error)
		} finally {
			clearTimeout(job.timer)
			if (loading.get(uri) === job) loading.delete(uri)
			syncHeaders()
		}
	}

	function columnChanged(
		slot: string,
		visible: boolean,
		type: ExtraColumnType
	) {
		const keyMode = keyModeFor(type, deps.getColumn(slot)?.format)
		for (const [uri, job] of loading) {
			if (
				job.slot === slot &&
				(!visible || job.colType !== type || job.keyMode !== keyMode)
			) {
				cancel(uri)
			}
		}
		for (const [uri, state] of states) {
			if (state.slot !== slot) continue
			if (!visible || state.colType !== type) {
				clear(uri)
			} else if (state.keyMode !== keyMode) {
				state.keyMode = keyMode
				state.sortedItems = values.sorted(
					state.rawItems,
					state.colType,
					state.values,
					state.dir,
					keyMode
				)
				state.filteredCache.clear()
				refresh(uri)
			}
		}
		syncHeaders()
	}

	async function getSortedContents(uri: string, options?: PlaylistQuery) {
		let state = states.get(uri)
		if (!state) return
		const filter = filterKey(options)
		state.lastFilterKey = filter
		let items = filter ? state.filteredCache.get(filter) : state.sortedItems
		while (!items) {
			// The filter is independent of the custom sort applied after the read.
			const raw = await playlist.fetchAll(uri, options, () => !states.has(uri))
			const current = states.get(uri)
			if (!current) return
			state = current
			items = state.filteredCache.get(filter)
			if (!items && raw) {
				items = values.sorted(
					raw,
					state.colType,
					state.values,
					state.dir,
					state.keyMode
				)
				state.filteredCache.set(filter, items)
			}
		}
		const offset = options?.offset ?? 0
		const limit = options?.limit ?? items.length
		return {
			items: items.slice(offset, offset + limit),
			totalLength: items.length,
			unfilteredTotalLength: state.sortedItems.length,
			offset,
			limit,
		}
	}

	function scheduleResync(uri: string) {
		clearTimeout(resyncTimers.get(uri))
		resyncTimers.set(
			uri,
			setTimeout(() => {
				resyncTimers.delete(uri)
				const state = states.get(uri)
				if (!state) return
				void (async () => {
					const stale = () => states.get(uri) !== state
					const raw = await playlist.fetchAll(uri, null, stale, {
						keepReleaseExt: state.colType === 'releaseDate',
						forceRefresh: true,
					})
					if (!raw || stale()) return
					const enriched = await values.enrich(
						raw,
						state.colType,
						stale,
						state.values
					)
					if (!enriched || stale()) return
					state.rawItems = raw
					state.values = enriched
					state.sortedItems = values.sorted(
						raw,
						state.colType,
						enriched,
						state.dir,
						state.keyMode
					)
					state.filteredCache.clear()
					refresh(uri)
				})().catch(() => {
					/* empty */
				})
			}, 300)
		)
	}

	function install() {
		if (unhook) return
		const { getContents, getPlaylist, move } = playlist.originals
		// oxlint-disable-next-line typescript/unbound-method -- Keep method identity for teardown. Calls below supply the receiver.
		const play = player?.play as NativePlay | undefined

		const viewContents: typeof getContents = async (uri, options) => {
			if (states.has(uri)) {
				if (options?.sort) clear(uri, false)
				else {
					const sorted = await getSortedContents(uri, options)
					if (sorted) return sorted
				}
			}
			return playlist.getRaw(uri, options)
		}
		playlistAPI.getContents = viewContents

		const viewPlaylist: typeof getPlaylist =
			getPlaylist &&
			(async (uri, metadataOptions, contentsOptions) => {
				if (contentsOptions?.sort && states.has(uri)) clear(uri, false)
				const result = await getPlaylist.call(
					playlistAPI,
					uri,
					metadataOptions,
					contentsOptions
				)
				if (!result?.contents) return result
				const length = result.contents.unfilteredTotalLength
				if (typeof length === 'number') playlist.checkLength(uri, length)
				const state = states.get(uri)
				if (!state || contentsOptions?.sort) return result
				if (typeof length === 'number' && length !== state.rawItems.length) {
					scheduleResync(uri)
				}
				const contents = await getSortedContents(uri, contentsOptions)
				return {
					...result,
					contents: contents ?? (await playlist.getRaw(uri, contentsOptions)),
				}
			})
		if (viewPlaylist) playlistAPI.getPlaylist = viewPlaylist

		const viewMove: typeof move =
			move &&
			async function (this: unknown, ...args) {
				const [uri] = args
				if (states.has(uri)) return
				playlist.invalidate(uri)
				await move.apply(playlistAPI, args)
			}
		if (viewMove) playlistAPI.move = viewMove

		let viewPlay: PlayerAPI['play'] | undefined
		let unregisterPlayback: (() => void) | undefined
		if (player && typeof play === 'function') {
			unregisterPlayback = registerPlaylistPlayback(player, play)
			viewPlay = async (...args: PlayArgs) => {
				const [context, origin, options, ...remaining] = args
				const uri = typeof context === 'string' ? context : context?.uri
				const query =
					typeof context === 'string'
						? undefined
						: context?.playlistQueryOptions
				const state = uri ? states.get(uri) : undefined
				const alreadyPaged = typeof context === 'object' && context?.pages
				if (uri && state && !query?.sort && !alreadyPaged) {
					const filter = filterKey(query)
					const canUseLastFilter = !query && getCurrentUri() === uri
					const filtered = state.filteredCache.get(
						filter || (canUseLastFilter ? state.lastFilterKey : '')
					)
					const rows = (filtered ?? state.sortedItems).flatMap((item) =>
						item?.uri ? [playbackRow(item)] : []
					)
					if (rows.length > 0) {
						const view = typeof context === 'string' ? { uri } : { ...context }
						delete view.playlistQueryOptions
						const playOptions = { ...options }
						const skipTo = playOptions.skipTo
						if (skipTo) {
							const byUid = skipTo.uid
								? rows.findIndex(({ uid }) => uid === skipTo.uid)
								: -1
							const index =
								byUid !== -1
									? byUid
									: rows.findIndex((row) => row.uri === skipTo.uri)
							if (index !== -1) playOptions.skipTo = { ...skipTo, index }
						}
						recordPlaylistView(player, { uri, rows })
						return await play.call(
							player,
							{ ...view, url: `context://${uri}`, pages: [{ items: rows }] },
							origin,
							playOptions,
							...remaining
						)
					}
				}
				recordPlaylistView(player)
				return await play.apply(player, args)
			}
			player.play = viewPlay
		}

		const unregisterPhysicalMethods = registerPhysicalPlaylistMethods(
			playlistAPI,
			{
				getContents: playlist.getRaw,
				move:
					move &&
					(async (uri, rows, position) => {
						playlist.invalidate(uri)
						await move.call(playlistAPI, uri, rows, position)
						if (states.has(uri)) scheduleResync(uri)
					}),
			}
		)

		const settingsEvents = nativePlaylistSettings?.getEvents?.()
		const onNativeSort = (
			event:
				| { key?: string; value?: unknown }
				| { data: { key?: string; value?: unknown } }
		) => {
			const { key, value } = eventData(event)
			if (key !== 'sortedState') return
			const next = value ?? nativePlaylistSettings?.getItem?.(key)
			if (!next || typeof next !== 'object') return
			const sortedUris = new Set([...states.keys(), ...loading.keys()])
			const native = next as Record<string, unknown>
			for (const uri of sortedUris) {
				if (native[uri]) clear(uri, false)
			}
		}
		settingsEvents?.addListener?.('update', onNativeSort)

		const playlistEvents = playlistAPI.getEvents?.()
		const onPlaylistOperation = (
			event:
				| { uri?: string; operation?: string }
				| { data: { uri?: string; operation?: string } }
		) => {
			if (syntheticUpdate) return
			const { uri, operation } = eventData(event)
			if (!uri) return
			playlist.invalidate(uri)
			if (states.has(uri) && (operation === 'add' || operation === 'remove')) {
				scheduleResync(uri)
			}
		}
		playlistEvents?.addListener?.('operation', onPlaylistOperation)

		unhook = () => {
			settingsEvents?.removeListener?.('update', onNativeSort)
			playlistEvents?.removeListener?.('operation', onPlaylistOperation)
			if (playlistAPI.getContents === viewContents) {
				playlistAPI.getContents = getContents
			}
			if (viewPlaylist && playlistAPI.getPlaylist === viewPlaylist) {
				playlistAPI.getPlaylist = getPlaylist
			}
			if (viewMove && playlistAPI.move === viewMove) playlistAPI.move = move
			if (player && play && player.play === viewPlay) player.play = play
			unregisterPlayback?.()
			unregisterPhysicalMethods()
		}
	}

	function dispose() {
		cancelOtherPages(null)
		for (const timer of resyncTimers.values()) clearTimeout(timer)
		resyncTimers.clear()
		states.clear()
		unhook?.()
		unhook = undefined
	}

	return {
		install,
		dispose,
		cycle,
		cancel,
		clear,
		cancelOtherPages,
		columnChanged,
		headerState,
		isSyntheticUpdate: () => syntheticUpdate,
	}
}
