import {
	calculateMixStats,
	canAnalyze,
	chooseTransition,
	itemSpeed,
	orderForAutomix,
	pairKey,
	pairsOf,
	orderPlaylist,
} from './playlist-mix.ts'
import type { BarPreference, SortMode } from './playlist-mix.ts'
import {
	loadCandidates,
	loadMixTiming,
	writeTransition,
} from './playlist-transitions.ts'
import { sessionRecipes } from '../spotify/transitions.ts'
import type { TransitionFilters } from '../spotify/transitions.ts'
import type {
	PlaylistMetadata,
	PlaylistRow,
	ReadySpicetify,
} from '../spotify/spicetify.ts'
import { AUDIO_ATTRIBUTES_V2 } from '../spotify/track-metadata.ts'
import { readJSON, saveJSON } from '../spotify/storage.ts'
import {
	physicalPlaylistMethods,
	playlistEnergyReader,
} from '../spotify/playlist-host.ts'

const MOVE_BATCH = 50
const ADD_BATCH = 100
type SortableTracks = ReturnType<typeof orderPlaylist>['sortable']

export function isMixed(metadata: PlaylistMetadata) {
	const attributes = metadata.formatListData?.attributes
	return attributes?.mix === 'true' || attributes?.['mix-type'] === 'only-auto'
}

export const canReorder = (metadata: PlaylistMetadata) =>
	metadata.isOwnedBySelf === true && metadata.canEditItems !== false

function sameOrder(a: Array<PlaylistRow>, b: Array<PlaylistRow>) {
	return (
		a.length === b.length &&
		a.every((row, i) => row.uid === b[i].uid && row.uri === b[i].uri)
	)
}

function sameOrderAndSpeed(a: Array<PlaylistRow>, b: Array<PlaylistRow>) {
	return (
		sameOrder(a, b) && a.every((row, i) => itemSpeed(row) === itemSpeed(b[i]))
	)
}

function sortedRows({ sortable, missing }: ReturnType<typeof orderPlaylist>) {
	return [...sortable.map(({ row }) => row), ...missing]
}

export function playlistMoves(
	current: Array<PlaylistRow>,
	target: Array<PlaylistRow>
) {
	const byUid = new Map(current.map((row, index) => [row.uid, { row, index }]))
	if (
		byUid.size !== current.length ||
		target.length !== current.length ||
		new Set(target.map((row) => row.uid)).size !== target.length ||
		target.some((row) => !row.uid || byUid.get(row.uid)?.row.uri !== row.uri)
	) {
		throw new Error('Playlist rows changed. Open the Boxsmix menu to try again')
	}

	const moves = []
	const picked = new Set<string>()
	let anchorIndex = 0
	for (let i = 0; i < target.length;) {
		const anchor = current[anchorIndex]
		if (anchor.uid === target[i].uid) {
			picked.add(anchor.uid)
			i++
		} else {
			const batch = []
			let last = anchorIndex
			while (i < target.length && batch.length < MOVE_BATCH) {
				const next = target[i]
				const index = byUid.get(next.uid)?.index ?? -1
				if (index <= last) break
				batch.push(next)
				picked.add(next.uid)
				last = index
				i++
			}
			moves.push({ rows: batch, before: anchor })
		}
		while (
			anchorIndex < current.length &&
			picked.has(current[anchorIndex].uid)
		) {
			anchorIndex++
		}
	}
	return moves
}

export function createPlaylistTools(spicetify: ReadySpicetify) {
	const {
		PlaylistAPI: api,
		RootlistAPI: root,
		PlaylistMixingAPI: mixing,
	} = spicetify.Platform

	const available = !!(api?.getMetadata && api.getContents)
	const canCopy = !!(root?.createPlaylist && api?.add)
	const canMove = !!api?.move
	const canImprove = !!(
		canMove &&
		mixing?._automixClient?.getComputedTransitions &&
		mixing.setTransitionForTrack &&
		mixing.getCustomTransitionForTrackPair &&
		mixing.getAutoTransitionForTrackPair
	)
	const canMeasure = !!(
		mixing?.getCustomTransitionForTrackPair &&
		mixing.getAutoTransitionForTrackPair
	)

	async function metadata(uri: string) {
		const result = await api?.getMetadata?.(uri)
		if (!result) throw new Error('Spotify could not load the playlist')
		return result
	}

	async function mixAccess() {
		const product = spicetify.Platform.ProductStateAPI
		const values =
			(await product?.getValues?.()) ??
			(await product?.productStateApi?.getValues?.())
		return values?.['mixing-tools'] ?? values?.get?.('mixing-tools')
	}

	async function automixIssue(meta: PlaylistMetadata) {
		if (!canImprove) {
			return 'Improved automix is unavailable in this Spotify build'
		}
		if (!canReorder(meta)) return 'You can only mix playlists you own'
		const access = await mixAccess()
		if (access === 'LISTEN') {
			return 'Spotify allows Mix playback on this account. Improved automix requires Mix editing access.'
		}
		if (
			(access !== undefined && access !== 'EDIT') ||
			meta.canMixPlaylist === false
		) {
			return 'Spotify has not enabled Mix editing for this playlist or account.'
		}
		if (meta.formatListData?.attributes?.['mix-type'] === 'only-auto') {
			return 'Spotify only allows automatic transitions for this playlist.'
		}
		if (!isMixed(meta) && (access !== 'EDIT' || !mixing.setMixState)) {
			return 'Turn on Mix in Spotify before using Improved automix.'
		}
		return undefined
	}

	async function contents(uri: string, withAudio = false) {
		const getContents =
			physicalPlaylistMethods(api)?.getContents ?? api?.getContents?.bind(api)
		const result = await getContents?.(
			uri,
			withAudio ? { trackExtensions: [AUDIO_ATTRIBUTES_V2] } : undefined
		)
		if (
			!result ||
			(result.totalLength !== undefined &&
				result.items.length !== result.totalLength)
		) {
			throw new Error('Spotify could not load all playlist rows')
		}
		return result.items.map((row) => {
			if (!row?.uri) {
				throw new Error('Spotify returned a playlist row without a track URI')
			}
			return row
		})
	}

	async function reorder(
		uri: string,
		source: Array<PlaylistRow>,
		target: Array<PlaylistRow>,
		beforeMove?: () => void
	) {
		const move = physicalPlaylistMethods(api)?.move ?? api?.move?.bind(api)
		if (!move) throw new Error('Spotify’s playlist reorder is unavailable')
		let current = await contents(uri)
		if (!sameOrderAndSpeed(current, source)) {
			throw new Error(
				'The playlist changed while Boxsmix was sorting it. Try again'
			)
		}
		if (!canReorder(await metadata(uri))) {
			throw new Error('You can only reorder playlists you own')
		}
		for (let attempt = 0; attempt < 3; attempt++) {
			const moves = playlistMoves(current, target)
			if (moves.length === 0) return
			if (attempt === 0) beforeMove?.()
			for (const { rows, before } of moves) {
				await move(uri, rows, { before })
			}
			await new Promise((resolve) => setTimeout(resolve, 350))
			current = await contents(uri)
			if (sameOrder(current, target)) return
		}
		throw new Error(
			'Spotify did not apply the full order. Run the sort again to finish'
		)
	}

	const orderKey = (uri: string) => `boxsmix:playlist-order:${uri}`

	function originalOrder(uri: string) {
		const saved = readJSON(spicetify.LocalStorage, orderKey(uri))
		if (
			Array.isArray(saved) &&
			saved.length > 0 &&
			saved.every(
				(uid: unknown): uid is string =>
					typeof uid === 'string' && uid.length > 0
			) &&
			new Set(saved).size === saved.length
		) {
			return saved
		}
		return undefined
	}

	function reorderWithSnapshot(
		uri: string,
		source: Array<PlaylistRow>,
		target: Array<PlaylistRow>
	) {
		return reorder(uri, source, target, () => {
			if (
				!originalOrder(uri) &&
				!saveJSON(
					spicetify.LocalStorage,
					orderKey(uri),
					source.map((row) => row.uid)
				)
			) {
				throw new Error('Boxsmix could not save the original playlist order')
			}
		})
	}

	async function restoreOrder(uri: string) {
		const order = originalOrder(uri)
		if (!order) throw new Error('Boxsmix has no saved order for this playlist')
		const source = await contents(uri)
		const rank = new Map(order.map((uid, index) => [uid, index]))
		const target = source.toSorted(
			(a, b) =>
				(rank.get(a.uid) ?? order.length) - (rank.get(b.uid) ?? order.length)
		)
		await reorder(uri, source, target)
		spicetify.LocalStorage.remove(orderKey(uri))
	}

	async function copy(name: string, rows: Array<PlaylistRow>, mode: SortMode) {
		if (!root?.createPlaylist || !api?.add) {
			throw new Error('Spotify’s playlist creation is unavailable')
		}
		const created = await root.createPlaylist(name, { before: 'start' })
		const uri = typeof created === 'string' ? created : created?.uri
		if (!uri) throw new Error('Spotify could not create the sorted playlist')
		try {
			for (let i = 0; i < rows.length; i += ADD_BATCH) {
				await api.add(
					uri,
					rows.slice(i, i + ADD_BATCH).map((row) => row.uri),
					{ after: 'end' }
				)
			}
			let added = await contents(uri, true)
			if (
				added.length !== rows.length ||
				added.some((row, i) => row.uri !== rows[i].uri)
			) {
				throw new Error('The new playlist did not match the requested tracks')
			}
			let order = orderPlaylist(added, mode)
			const target = sortedRows(order)
			if (!sameOrder(added, target)) {
				await reorder(uri, added, target)
				added = await contents(uri, true)
				order = orderPlaylist(added, mode)
				if (!sameOrder(added, target) || !sameOrder(added, sortedRows(order))) {
					throw new Error('The new playlist did not match the requested order')
				}
			}
			return order.missing.length
		} catch (cause) {
			throw new Error(
				`“${name}” was created, but Spotify could not finish sorting it`,
				{ cause }
			)
		}
	}

	async function sort(
		uri: string,
		mode: SortMode,
		destination: 'same' | 'new'
	) {
		const [meta, source] = await Promise.all([
			metadata(uri),
			contents(uri, true),
		])
		if (destination === 'same' && !canReorder(meta)) {
			throw new Error('You can only reorder playlists you own')
		}
		const order = orderPlaylist(source, mode, destination === 'same')
		const target = sortedRows(order)
		if (destination === 'new') {
			return copy(
				`${meta.name} (${mode === 'bpm' ? 'BPM' : 'Key'})`,
				target,
				mode
			)
		}
		await reorderWithSnapshot(uri, source, target)
		return order.missing.length
	}

	async function fillMissingEnergy(sortable: SortableTracks) {
		const read = playlistEnergyReader(api)
		if (!read) return
		const missing = sortable.filter((track) => track.energy === undefined)
		if (missing.length === 0) return
		const ids = missing.map(({ row }) => row.uri.split(':')[2])
		try {
			const energy = await read([...new Set(ids)])
			for (const [index, track] of missing.entries()) {
				const value = energy.get(ids[index])
				if (value !== undefined && value >= 0 && value <= 1) {
					track.energy = value
				}
			}
		} catch (error) {
			console.debug('[Boxsmix] Energy unavailable for Automix', error)
		}
	}

	async function mixOrder(
		sortable: SortableTracks,
		preference: BarPreference,
		filters?: TransitionFilters
	) {
		if (!mixing) throw new Error('Spotify’s ranked transitions are unavailable')
		await fillMissingEnergy(sortable)
		return orderForAutomix(
			sortable,
			preference,
			(pairs) => loadCandidates(mixing, pairs),
			filters
		)
	}

	async function planLocalMix(
		uri: string,
		preference: BarPreference,
		status: (message: string) => void,
		filters?: TransitionFilters
	) {
		if (!mixing?._automixClient) {
			throw new Error('Spotify’s ranked transitions are unavailable')
		}
		const source = await contents(uri, true)
		const { sortable, missing } = orderPlaylist(source, 'key')
		if (sortable.length < 2) {
			throw new Error(
				'Boxsmix automix needs at least two songs with BPM and key'
			)
		}
		status('Rating transitions…')
		const { ordered, transitions } = await mixOrder(
			sortable,
			preference,
			filters
		)
		const queue = [...ordered, ...missing.filter(canAnalyze)]
		const pairs = pairsOf(queue)
		const extra = await loadCandidates(
			mixing,
			pairs.filter((pair) => !transitions.has(pairKey(pair)))
		)
		for (const [key, ranked] of extra) transitions.set(key, ranked)
		const ranked = {
			bars: preference === 'auto' ? 0 : preference,
			pairs: pairs.map((pair) => transitions.get(pairKey(pair)) ?? []),
		}
		return {
			context: uri,
			queue,
			ranked,
			recipes: sessionRecipes(queue, ranked, filters),
			omitted: source.length - queue.length,
		}
	}

	async function improve(
		uri: string,
		preference: BarPreference,
		status: (message: string) => void,
		filters?: TransitionFilters
	) {
		if (!canImprove) {
			throw new Error('Improved automix is unavailable in this Spotify build')
		}
		const [meta, source] = await Promise.all([
			metadata(uri),
			contents(uri, true),
		])
		const issue = await automixIssue(meta)
		if (issue) throw new Error(issue)
		const { sortable, missing } = orderPlaylist(source, 'key')
		if (sortable.length < 2) {
			throw new Error(
				'Improved automix needs at least two tracks with BPM and key'
			)
		}
		status('Rating transitions…')
		const { ordered, transitions } = await mixOrder(
			sortable,
			preference,
			filters
		)
		const target = [...ordered, ...missing]
		const pairs = pairsOf(target)
		if (preference !== 'auto') {
			const extra = await loadCandidates(
				mixing,
				pairs.filter((pair) => !transitions.has(pairKey(pair)))
			)
			for (const [key, ranked] of extra) transitions.set(key, ranked)
		}
		if (!isMixed(meta)) {
			status('Turning on Spotify Mix…')
			await mixing.setMixState?.(uri, true)
			let enabled = false
			for (let attempt = 0; attempt < 7; attempt++) {
				const current = await metadata(uri)
				enabled =
					current.formatListData?.attributes?.mix === 'true' &&
					current.formatListData.attributes['mix-type'] !== 'only-auto'
				if (enabled) break
				await new Promise((resolve) => setTimeout(resolve, 400))
			}
			if (!enabled) {
				throw new Error(
					'Spotify did not turn on Mix. The playlist order was not changed.'
				)
			}
		}
		status('Reordering playlist…')
		await reorderWithSnapshot(uri, source, target)

		const fresh = await metadata(uri)
		if (
			!isMixed(fresh) ||
			fresh.formatListData?.attributes?.['mix-type'] === 'only-auto' ||
			!canReorder(fresh) ||
			fresh.canMixPlaylist === false
		) {
			throw new Error('Playlist reordered. Mix editing is no longer available')
		}
		const current = await contents(uri)
		if (!sameOrderAndSpeed(current, target)) {
			throw new Error(
				'Playlist reordered. The track order or speeds changed before saving transitions.'
			)
		}
		status(
			preference === 'auto'
				? 'Restoring automatic transitions…'
				: 'Saving transitions…'
		)
		let changed = 0
		let failed = 0
		for (const pair of pairsOf(current)) {
			const ranked = transitions.get(pairKey(pair)) ?? []
			const selected =
				preference === 'auto'
					? undefined
					: chooseTransition(ranked, preference, filters)
			if (preference !== 'auto' && !selected) continue
			try {
				if (await writeTransition(mixing, uri, pair, selected)) changed++
			} catch (error) {
				failed++
				console.debug('[Boxsmix] Could not save playlist transition', error)
			}
		}
		return { missing: missing.length, changed, failed, total: pairs.length }
	}

	async function measure(uri: string, signal?: AbortSignal) {
		if (!mixing) {
			throw new Error('Spotify’s playlist transitions are unavailable')
		}
		const rows = await contents(uri)
		signal?.throwIfAborted()
		return calculateMixStats(
			rows,
			await loadMixTiming(mixing, uri, rows, signal)
		)
	}

	return {
		available,
		canCopy,
		canMove,
		canImprove,
		canMeasure,
		metadata,
		automixIssue,
		sort,
		hasOriginalOrder: (uri: string) => !!originalOrder(uri),
		restoreOrder,
		improve,
		measure,
		planLocalMix,
	}
}
