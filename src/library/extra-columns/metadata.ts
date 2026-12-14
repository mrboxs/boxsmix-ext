import type { createExtraColumnBatchReads } from './batch-metadata.ts'
import { firstNonempty } from '../track-format.ts'
import type { createPlaylistContents } from '../../spotify/playlist-contents.ts'
import {
	getTracklistTrackUri,
	getTrackRowPlayable,
	getTrackDataObject as readTrackData,
} from '../../spotify/tracklist-host.ts'
import { resetExtraColumnCell } from './columns.ts'
import type {
	ColumnAudioStats,
	ColumnDate,
	ColumnTrack,
	ExtraColumnMetadataServices,
	ExtraColumnsDependencies,
	StoredColumnDate,
} from './dependencies.ts'
import type { createExtraColumnMetadataCache } from './metadata-cache.ts'
import type {
	ActiveColumn,
	ColumnContext,
	ExtraColumnType,
} from './settings.ts'
import { audioValue, createColumnDisplay } from './cell-display.ts'
import type { ScalarAudioColumn } from './cell-display.ts'

type ColumnValue = ColumnDate | ColumnAudioStats | undefined

function isFullAudioColumn(
	type: ExtraColumnType
): type is Exclude<ScalarAudioColumn, 'tempo'> | 'djInfo' {
	return (
		type === 'energy' ||
		type === 'danceability' ||
		type === 'valence' ||
		type === 'djInfo'
	)
}

function isStoredDate(
	value: StoredColumnDate | ColumnDate | undefined
): value is StoredColumnDate {
	return value !== null && typeof value === 'object' && 'date' in value
}
type WarmupData = {
	totalTracks: number
	trackIds: Array<string>
	existingMetaMap: Map<string, ColumnTrack> | null
}
type ColumnConfig = {
	id: string
	type: ExtraColumnType
	format: string | null
	dataSelector: string
}
type PendingRow = {
	element: HTMLElement
	uri: string
	id: string
	props: ColumnTrack | null
	trackInfo: ColumnTrack | null
	asyncCols: Array<{ config: ColumnConfig; dataElement: HTMLElement }>
}

type ColumnMetadataDependencies = Pick<
	ExtraColumnsDependencies,
	| 'getCurrentUri'
	| 'isPlaylist'
	| 'isAlbum'
	| 'isLocalTrack'
	| 'navigate'
	| 'notify'
	| 'formatKey'
	| 'getReleaseDateFormat'
	| 'getKeyDisplayMode'
	| 'escapeHtml'
> & {
	metadata: ExtraColumnMetadataServices
	readFastMetadata: ReturnType<typeof createExtraColumnBatchReads>['fetchFast']
	getExtraColumnContextForPage: () => ColumnContext | null
	getActiveExtraColumns: (context: ColumnContext) => Array<ActiveColumn>
	updateTracklist: () => void
	playlist: ReturnType<typeof createPlaylistContents>
	cache: ReturnType<typeof createExtraColumnMetadataCache>
}

export function createColumnMetadata(deps: ColumnMetadataDependencies) {
	const {
		getCurrentUri,
		isPlaylist,
		isAlbum,
		isLocalTrack,
		navigate,
		notify,
		getExtraColumnContextForPage,
		getActiveExtraColumns,
		updateTracklist,
		playlist,
		cache: { get: getExtraColMem, set: setExtraColMem },
		readFastMetadata,
		metadata: {
			idb,
			CACHE_EXPIRE_PLAYCOUNTS,
			CACHE_EXPIRE_METADATA,
			CACHE_EXPIRE_RELEASE_DATE,
			CACHE_EXPIRE_AUDIO_FEATURES,
			BPM_KEY_CACHE_PREFIX,
			getAudioStatsCacheKey,
			fetchInternalTrackMetadata,
			fetchInternalAudioFeaturesBatch,
			getAudioStats,
			getTrackDetailsWithPlayCount,
			getTrackDetailsWithTrueReleaseDate,
			mergeTrackCacheData,
			setCachedPlayCount,
			setCachedReleaseDate,
		},
	} = deps
	const updateDisplay = createColumnDisplay(deps)
	const getTrackDataObject = (element: HTMLElement) =>
		readTrackData(element, isLocalTrack)
	const extraColInFlight = {
		playCounts: new Map<string, Promise<unknown>>(),
		core: new Map<string, Promise<unknown>>(),
		tempoKey: new Map<string, Promise<unknown>>(),
		audioStats: new Map<string, Promise<unknown>>(),
	}

	function registerExtraColInFlight<Result>(
		bucket: keyof typeof extraColInFlight,
		ids: Array<string>,
		promise: Promise<Result>
	) {
		const map = extraColInFlight[bucket]

		for (const id of ids) map.set(id, promise)
		const release = () => {
			for (const id of ids) {
				if (map.get(id) === promise) map.delete(id)
			}
		}
		void promise.then(release, release)
		return promise
	}

	const playlistExtraColPrefetchState = {
		sessionId: 0,
		activeUri: null as string | null,
		activeColSig: '',
		warmupTimer: undefined as ReturnType<typeof setTimeout> | undefined,
		networkTimer: undefined as ReturnType<typeof setTimeout> | undefined,
		recentNetworkStarts: [] as Array<number>,
		cooldownUntil: 0,
		completed: new Map<string, { colSig: string; ts: number }>(),
	}

	function cancelPlaylistExtraColPrefetch() {
		playlistExtraColPrefetchState.sessionId++
		if (playlistExtraColPrefetchState.warmupTimer) {
			clearTimeout(playlistExtraColPrefetchState.warmupTimer)
			playlistExtraColPrefetchState.warmupTimer = undefined
		}
		if (playlistExtraColPrefetchState.networkTimer) {
			clearTimeout(playlistExtraColPrefetchState.networkTimer)
			playlistExtraColPrefetchState.networkTimer = undefined
		}
		playlistExtraColPrefetchState.activeUri = null
		playlistExtraColPrefetchState.activeColSig = ''
	}

	function repaintUnprocessedPlaylistRows() {
		if (
			document.querySelector<HTMLElement>(
				'.main-trackList-trackListRow:not(.boxsmix-processing) .sp-extra-col-val:not([data-sp-processed="true"])'
			)
		) {
			updateTracklist()
		}
	}

	async function runPlaylistExtraColWarmup(
		uri: string,
		colTypes: Set<ExtraColumnType>,
		isStale: () => boolean
	) {
		const needPC = colTypes.has('playCount')
		const needPop = colTypes.has('popularity')
		const needRD = colTypes.has('releaseDate')
		const needTRD = colTypes.has('trueReleaseDate')
		const needTK = colTypes.has('tempo') || colTypes.has('key')
		const needFullAudio =
			colTypes.has('energy') ||
			colTypes.has('danceability') ||
			colTypes.has('valence') ||
			colTypes.has('djInfo')

		let rawItems = playlist.getCached(uri)
		if (!rawItems) {
			const res = await playlist.getMinimal(uri, 'uid')
			rawItems = Array.isArray(res.items) ? res.items : []
		}
		if (isStale() || rawItems.length === 0) return null

		const trackIds = []
		const seenIds = new Set<string>()

		for (const item of rawItems) {
			const u = item?.uri
			if (typeof u !== 'string') continue
			if (u.startsWith('spotify:track:')) {
				const id = u.split(':')[2]
				if (id && !seenIds.has(id)) {
					seenIds.add(id)
					trackIds.push(id)
				}
			}
		}
		if (isStale()) return null

		const missMemPC = needPC
			? trackIds.filter((id) => {
					const v = getExtraColMem('playCounts', id, CACHE_EXPIRE_PLAYCOUNTS)
					return v === undefined
				})
			: []
		const missMemRD = needRD
			? trackIds.filter(
					(id) =>
						getExtraColMem('releaseDates', id, CACHE_EXPIRE_RELEASE_DATE) ===
						undefined
				)
			: []
		const missMemPop = needPop
			? trackIds.filter(
					(id) =>
						getExtraColMem('popularity', id, CACHE_EXPIRE_METADATA) ===
						undefined
				)
			: []
		const missMemTRD = needTRD
			? trackIds.filter(
					(id) =>
						getExtraColMem(
							'trueReleaseDates',
							id,
							CACHE_EXPIRE_RELEASE_DATE
						) === undefined
				)
			: []
		const missMemFullAudio = needFullAudio
			? trackIds.filter(
					(id) =>
						getExtraColMem('audioStats', id, CACHE_EXPIRE_AUDIO_FEATURES) ===
						undefined
				)
			: []
		const missMemTK = needTK
			? trackIds.filter((id) => {
					const full = getExtraColMem(
						'audioStats',
						id,
						CACHE_EXPIRE_AUDIO_FEATURES
					)
					if (full && !full._missing) return false
					return (
						getExtraColMem('tempoKey', id, CACHE_EXPIRE_AUDIO_FEATURES) ===
						undefined
					)
				})
			: []

		const idbTasks = []
		let warmedCount = 0

		if (missMemPC.length > 0) {
			idbTasks.push(
				idb
					.getMany('playCounts', missMemPC, CACHE_EXPIRE_PLAYCOUNTS)
					.then((map) => {
						if (isStale()) return
						for (const [id, val] of map.entries()) {
							if (val !== 'N/A') {
								setExtraColMem('playCounts', id, val)
								warmedCount++
							}
						}
					})
			)
		}
		if (missMemRD.length > 0) {
			idbTasks.push(
				idb
					.getMany('releaseDates', missMemRD, CACHE_EXPIRE_RELEASE_DATE)
					.then((map) => {
						if (isStale()) return
						for (const [id, rd] of map.entries()) {
							const d = isStoredDate(rd) ? rd.date : rd
							if (d !== null) {
								setExtraColMem('releaseDates', id, d)
								warmedCount++
							}
						}
					})
			)
		}
		let existingMetaMap: Map<string, ColumnTrack> | null = null
		if (missMemPop.length > 0) {
			idbTasks.push(
				idb
					.getMany('trackMetadata', missMemPop, CACHE_EXPIRE_METADATA)
					.then((map) => {
						if (isStale()) return
						existingMetaMap = map
						for (const [id, meta] of map.entries()) {
							if (meta.popularity !== undefined && meta.popularity !== null) {
								setExtraColMem('popularity', id, meta.popularity)
								warmedCount++
							}
						}
					})
			)
		}
		if (missMemTRD.length > 0) {
			idbTasks.push(
				idb
					.getMany('trueReleaseDates', missMemTRD, CACHE_EXPIRE_RELEASE_DATE)
					.then((map) => {
						if (isStale()) return
						for (const [id, val] of map.entries()) {
							if (val !== null) {
								setExtraColMem('trueReleaseDates', id, val)
								warmedCount++
							}
						}
					})
			)
		}
		if (missMemFullAudio.length > 0 || missMemTK.length > 0) {
			const fullUnionIds = [...new Set([...missMemFullAudio, ...missMemTK])]
			const fullKeys = fullUnionIds.map(getAudioStatsCacheKey)
			const tkKeys = missMemTK.map((id) => `${BPM_KEY_CACHE_PREFIX}${id}`)
			idbTasks.push(
				idb
					.getMany(
						'aiData',
						[...fullKeys, ...tkKeys],
						CACHE_EXPIRE_AUDIO_FEATURES
					)
					.then((map) => {
						if (isStale()) return
						const now = Date.now()
						for (let i = 0; i < fullUnionIds.length; i++) {
							const id = fullUnionIds[i]
							const raw = map.get(fullKeys[i])
							const stats = raw ? (raw.stats ?? raw) : null
							if (!stats) continue
							const hasFull =
								!stats._partialFallback &&
								stats.energy !== undefined &&
								stats.energy !== null &&
								stats.key_raw !== undefined &&
								stats.key_raw !== -1
							const hasRecentPartial =
								stats._partialFallback &&
								stats.key_raw !== undefined &&
								stats.key_raw !== -1 &&
								stats.tempo &&
								now - (stats._partialTs ?? 0) < CACHE_EXPIRE_METADATA
							if (hasFull || hasRecentPartial) {
								setExtraColMem('audioStats', id, stats)
								warmedCount++
							}
						}
						for (let i = 0; i < missMemTK.length; i++) {
							const id = missMemTK[i]
							const full = getExtraColMem(
								'audioStats',
								id,
								CACHE_EXPIRE_AUDIO_FEATURES
							)
							if (full && !full._missing) continue
							const tkRaw = map.get(tkKeys[i])
							if (tkRaw && typeof tkRaw === 'object') {
								setExtraColMem('tempoKey', id, tkRaw)
								warmedCount++
							}
						}
					})
			)
		}

		if (idbTasks.length > 0) await Promise.all(idbTasks)
		if (isStale()) return null
		if (warmedCount > 0) repaintUnprocessedPlaylistRows()

		return { totalTracks: rawItems.length, trackIds, existingMetaMap }
	}

	async function runPlaylistExtraColPrefetch(
		uri: string,
		colSig: string,
		colTypes: Set<ExtraColumnType>,
		warmupData: WarmupData,
		isStale: () => boolean
	) {
		const FAST_MAX = 10000
		const SLOW_MAX = 200
		const { totalTracks, trackIds, existingMetaMap } = warmupData

		const needPC = colTypes.has('playCount')
		const needPop = colTypes.has('popularity')
		const needRD = colTypes.has('releaseDate')
		const needTK = colTypes.has('tempo') || colTypes.has('key')
		const needFullAudio =
			colTypes.has('energy') ||
			colTypes.has('danceability') ||
			colTypes.has('valence') ||
			colTypes.has('djInfo')

		const fastAllowed = trackIds.length > 0 && trackIds.length <= FAST_MAX
		const slowAllowed = totalTracks > 0 && totalTracks <= SLOW_MAX

		const missPC =
			fastAllowed && needPC
				? trackIds.filter((id) => {
						const v = getExtraColMem('playCounts', id, CACHE_EXPIRE_PLAYCOUNTS)
						return v === undefined
					})
				: []
		const missCoreSet = new Set<string>()
		if (fastAllowed && needRD) {
			for (const id of trackIds) {
				if (
					getExtraColMem('releaseDates', id, CACHE_EXPIRE_RELEASE_DATE) ===
					undefined
				) {
					missCoreSet.add(id)
				}
			}
		}
		if (fastAllowed && needPop) {
			for (const id of trackIds) {
				if (
					getExtraColMem('popularity', id, CACHE_EXPIRE_METADATA) === undefined
				) {
					missCoreSet.add(id)
				}
			}
		}
		const missCore = Array.from(missCoreSet)
		const missTK =
			fastAllowed && needTK
				? trackIds.filter((id) => {
						const full = getExtraColMem(
							'audioStats',
							id,
							CACHE_EXPIRE_AUDIO_FEATURES
						)
						if (full && !full._missing) return false
						return (
							getExtraColMem('tempoKey', id, CACHE_EXPIRE_AUDIO_FEATURES) ===
							undefined
						)
					})
				: []

		const missFullAudio =
			slowAllowed && needFullAudio
				? trackIds.filter(
						(id) =>
							getExtraColMem('audioStats', id, CACHE_EXPIRE_AUDIO_FEATURES) ===
							undefined
					)
				: []

		const hasNetworkWork =
			missPC.length + missCore.length + missTK.length + missFullAudio.length > 0
		if (!hasNetworkWork) {
			if (playlistExtraColPrefetchState.completed.size >= 100) {
				playlistExtraColPrefetchState.completed.clear()
			}
			playlistExtraColPrefetchState.completed.set(uri, {
				colSig,
				ts: Date.now(),
			})
			return
		}

		const now = Date.now()
		if (now < playlistExtraColPrefetchState.cooldownUntil) return
		playlistExtraColPrefetchState.recentNetworkStarts =
			playlistExtraColPrefetchState.recentNetworkStarts.filter(
				(ts) => now - ts < 60 * 1000
			)
		if (playlistExtraColPrefetchState.recentNetworkStarts.length >= 4) {
			playlistExtraColPrefetchState.cooldownUntil = now + 2 * 60 * 1000
			return
		}
		playlistExtraColPrefetchState.recentNetworkStarts.push(now)

		const tasks = []

		if (missPC.length > 0 || missCore.length > 0 || missTK.length > 0) {
			tasks.push(
				(async () => {
					const CHUNK = 500
					const maxLen = Math.max(missPC.length, missCore.length, missTK.length)
					const chunks: Array<{
						pc: Array<string>
						core: Array<string>
						tk: Array<string>
					}> = []
					for (let i = 0; i < maxLen; i += CHUNK) {
						chunks.push({
							pc: missPC.slice(i, i + CHUNK),
							core: missCore.slice(i, i + CHUNK),
							tk: missTK.slice(i, i + CHUNK),
						})
					}
					let idx = 0
					const worker = async () => {
						while (idx < chunks.length && !isStale()) {
							const chunk = chunks[idx++]
							const pcIds = chunk.pc.filter(
								(id) =>
									!extraColInFlight.playCounts.has(id) &&
									getExtraColMem('playCounts', id, CACHE_EXPIRE_PLAYCOUNTS) ===
										undefined
							)
							const coreIds = chunk.core.filter(
								(id) =>
									!extraColInFlight.core.has(id) &&
									((needRD &&
										getExtraColMem(
											'releaseDates',
											id,
											CACHE_EXPIRE_RELEASE_DATE
										) === undefined) ||
										(needPop &&
											getExtraColMem(
												'popularity',
												id,
												CACHE_EXPIRE_METADATA
											) === undefined))
							)
							const tkIds = chunk.tk.filter(
								(id) =>
									!extraColInFlight.tempoKey.has(id) &&
									getExtraColMem(
										'tempoKey',
										id,
										CACHE_EXPIRE_AUDIO_FEATURES
									) === undefined
							)
							if (
								pcIds.length === 0 &&
								coreIds.length === 0 &&
								tkIds.length === 0
							) {
								continue
							}

							const p = readFastMetadata({
								playCountIds: pcIds,
								coreIds,
								tempoKeyIds: tkIds,
								existingMetaMap,
							})
							if (pcIds.length > 0) {
								void registerExtraColInFlight('playCounts', pcIds, p)
							}
							if (coreIds.length > 0) {
								void registerExtraColInFlight('core', coreIds, p)
							}
							if (tkIds.length > 0) {
								void registerExtraColInFlight('tempoKey', tkIds, p)
							}
							const res = await p
							if (isStale()) break
							if (!res.ok) break
							repaintUnprocessedPlaylistRows()
						}
					}
					await Promise.all(
						Array.from({ length: Math.min(3, chunks.length) }, () => worker())
					)
				})()
			)
		}

		if (missFullAudio.length > 0) {
			tasks.push(
				(async () => {
					const CHUNK = 100
					for (let i = 0; i < missFullAudio.length && !isStale(); i += CHUNK) {
						const batch = missFullAudio
							.slice(i, i + CHUNK)
							.filter(
								(id) =>
									!extraColInFlight.audioStats.has(id) &&
									getExtraColMem(
										'audioStats',
										id,
										CACHE_EXPIRE_AUDIO_FEATURES
									) === undefined
							)
						if (batch.length === 0) continue
						const p = getAudioStats(batch, isStale)
						void registerExtraColInFlight('audioStats', batch, p)
						await p
						if (isStale()) break
						repaintUnprocessedPlaylistRows()
					}
				})()
			)
		}

		if (tasks.length > 0) await Promise.all(tasks)
		if (!isStale()) {
			if (playlistExtraColPrefetchState.completed.size >= 100) {
				playlistExtraColPrefetchState.completed.clear()
			}
			playlistExtraColPrefetchState.completed.set(uri, {
				colSig,
				ts: Date.now(),
			})
		}
	}

	function schedulePlaylistExtraColPrefetch(uri: string | null) {
		if (!uri || !isPlaylist(uri)) {
			if (playlistExtraColPrefetchState.activeUri) {
				cancelPlaylistExtraColPrefetch()
			}
			return
		}
		const activeCols = getActiveExtraColumns('playlist')
		if (activeCols.length === 0) {
			if (playlistExtraColPrefetchState.activeUri) {
				cancelPlaylistExtraColPrefetch()
			}
			return
		}

		const colTypes = new Set(activeCols.map((c) => c.type))
		const colSig = [...colTypes].toSorted().join(',')
		if (
			playlistExtraColPrefetchState.activeUri === uri &&
			playlistExtraColPrefetchState.activeColSig === colSig
		) {
			return
		}

		cancelPlaylistExtraColPrefetch()
		const mySession = playlistExtraColPrefetchState.sessionId
		playlistExtraColPrefetchState.activeUri = uri
		playlistExtraColPrefetchState.activeColSig = colSig
		const isStale = () =>
			mySession !== playlistExtraColPrefetchState.sessionId ||
			getCurrentUri() !== uri

		let phase1Promise: Promise<WarmupData | null> | undefined

		playlistExtraColPrefetchState.warmupTimer = setTimeout(() => {
			playlistExtraColPrefetchState.warmupTimer = undefined
			if (isStale()) return
			phase1Promise = runPlaylistExtraColWarmup(uri, colTypes, isStale).catch(
				() => null
			)
		}, 250)

		playlistExtraColPrefetchState.networkTimer = setTimeout(() => {
			void (async () => {
				playlistExtraColPrefetchState.networkTimer = undefined
				if (isStale()) return
				const prevDone = playlistExtraColPrefetchState.completed.get(uri)
				if (
					prevDone?.colSig === colSig &&
					Date.now() - prevDone.ts < 5 * 60 * 1000
				) {
					return
				}
				const data = await (phase1Promise ??
					runPlaylistExtraColWarmup(uri, colTypes, isStale))
				if (isStale() || !data) return
				await runPlaylistExtraColPrefetch(uri, colSig, colTypes, data, isStale)
			})().catch((error: unknown) =>
				console.warn('[BoxsMix] Extra Columns prefetch failed:', error)
			)
		}, 3200)
	}

	async function loadAdditionalColumnData(
		tracklist_: HTMLElement,
		isCurrent: () => boolean
	) {
		const context = getExtraColumnContextForPage()
		const activeCols = context ? getActiveExtraColumns(context) : []
		if (activeCols.length === 0) return

		const currentUri = getCurrentUri()
		const isAlbumPage = currentUri !== null && isAlbum(currentUri)
		const tempoKeyTypes = new Set<ExtraColumnType>(['key', 'tempo'])
		const columnConfigs = activeCols.map((c) => ({
			id: c.id,
			type: c.type,
			format: c.format ?? null,
			dataSelector: `[data-sp-col-val="${c.id}"]`,
		}))
		const hasType = (t: ExtraColumnType) =>
			columnConfigs.some((c) => c.type === t)

		const isRecGrid = !!tracklist_.closest('[data-testid="recommended-track"]')
		const rawRows = tracklist_.querySelectorAll<HTMLElement>(
			'.main-trackList-trackListRow'
		)
		const allTrackRows =
			rawRows.length > 0
				? Array.from(rawRows)
				: Array.from(
						tracklist_.querySelectorAll(
							isRecGrid
								? '[role="row"]'
								: '[role="row"]:not([aria-rowindex="1"])'
						) as ArrayLike<HTMLElement>
					).filter(
						(r) => !r.querySelector<HTMLElement>('[role="columnheader"]')
					)
		const spotifyTracksToProcess: Array<PendingRow> = []

		const hasTempoKeyCol = columnConfigs.some((c) => tempoKeyTypes.has(c.type))
		const hasFullAudioCol = columnConfigs.some((c) => isFullAudioColumn(c.type))
		const needsPropsEagerly = hasType('trueReleaseDate')
		const expectedCols = columnConfigs
			.map((c) => `${c.id}:${c.type}:${c.format ?? ''}`)
			.join('|')

		const isRowValid = (el: HTMLElement, uri: string) =>
			isCurrent() &&
			el.isConnected &&
			el.dataset.spTrackUri === uri &&
			el.dataset.spColTypes === expectedCols

		const bindReleaseDateClick = (
			el: HTMLElement,
			id: string,
			props: ColumnTrack | null,
			trackInfo: ColumnTrack | null,
			trackElement: HTMLElement
		) => {
			el.classList.add('sp-col-clickable')
			el.title = 'Click to view album'
			el.onclick = (e) => {
				void (async () => {
					e.stopPropagation()
					e.preventDefault()
					let albId = firstNonempty(
						props?.album?.id,
						props?.album?.uri?.split(':')[2],
						trackInfo?.album?.id,
						trackInfo?.album?.uri?.split(':')[2]
					)
					if (!albId) {
						const lazyProps = getTrackDataObject(trackElement)
						albId = lazyProps?.album?.id ?? lazyProps?.album?.uri?.split(':')[2]
					}
					if (!albId) {
						const meta = await idb.get('trackMetadata', id)
						albId = meta?.album?.id ?? meta?.album?.uri?.split(':')[2]
					}
					if (!albId) {
						const meta = await fetchInternalTrackMetadata(id)
						albId = meta?.album?.id ?? meta?.album?.uri?.split(':')[2]
					}
					const cleanAlbId = albId ? albId.split(':').pop() : null
					if (cleanAlbId) navigate(`/album/${cleanAlbId}`)
					else notify('Album not found.', true)
				})().catch(console.error)
			}
		}

		const bindTrueReleaseDateClick = (
			el: HTMLElement,
			id: string,
			trackInfo: ColumnTrack,
			cachedObj: StoredColumnDate | null | undefined
		) => {
			el.classList.add('sp-col-clickable')
			el.title = 'Click to view album'
			el.onclick = (e) => {
				void (async () => {
					e.stopPropagation()
					e.preventDefault()
					if (cachedObj?.albumId) {
						navigate(`/album/${cachedObj.albumId.split(':').pop()}`)
						return
					}
					try {
						const trackObjForFetch = {
							id,
							trackId: id,
							name: trackInfo.name,
							uri: trackInfo.uri,
							artists: trackInfo.artists,
							track: trackInfo,
							playCount:
								getExtraColMem('playCounts', id, CACHE_EXPIRE_PLAYCOUNTS) ??
								'N/A',
							album: trackInfo.album,
							albumId: trackInfo.album?.id ?? trackInfo.albumId,
						}
						const freshR = await getTrackDetailsWithTrueReleaseDate(
							trackObjForFetch,
							true
						)
						const rawClickAlbId =
							freshR?.trueAlbumId ?? trackObjForFetch.albumId
						const clickAlbId = rawClickAlbId
							? rawClickAlbId.split(':').pop()
							: null
						if (clickAlbId) navigate(`/album/${clickAlbId}`)
						else notify('Album not found.', true)
					} catch {
						notify('Failed to find album.', true)
					}
				})().catch(console.error)
			}
		}

		const getMemColValue = (
			type: ExtraColumnType,
			id: string
		): { val: ColumnValue; trdObj?: StoredColumnDate } => {
			if (type === 'playCount') {
				let v = getExtraColMem('playCounts', id, CACHE_EXPIRE_PLAYCOUNTS)
				if (v === 'N/A') v = getExtraColMem('playCounts', id, 5 * 60 * 1000)
				return { val: v }
			}
			if (type === 'releaseDate') {
				return {
					val: getExtraColMem('releaseDates', id, CACHE_EXPIRE_RELEASE_DATE),
				}
			}
			if (type === 'trueReleaseDate') {
				const cached = getExtraColMem(
					'trueReleaseDates',
					id,
					CACHE_EXPIRE_RELEASE_DATE
				)
				if (isStoredDate(cached)) return { val: cached.date, trdObj: cached }
				if (
					typeof cached === 'string' ||
					typeof cached === 'number' ||
					cached instanceof Date
				) {
					return { val: cached, trdObj: { date: cached } }
				}
				return { val: undefined }
			}

			if (type === 'popularity') {
				return { val: getExtraColMem('popularity', id, CACHE_EXPIRE_METADATA) }
			}
			if (tempoKeyTypes.has(type)) {
				const full = getExtraColMem(
					'audioStats',
					id,
					CACHE_EXPIRE_AUDIO_FEATURES
				)
				if (full && !full._missing) {
					return {
						val:
							type === 'key'
								? full
								: full.tempo != null && full.tempo > 0
									? full.tempo
									: '―',
					}
				}
				let tk = getExtraColMem('tempoKey', id, CACHE_EXPIRE_AUDIO_FEATURES)
				if (tk?._missing) tk = getExtraColMem('tempoKey', id, 5 * 60 * 1000)
				if (tk) {
					if (tk._missing) return { val: '―' }
					return {
						val:
							type === 'key'
								? tk
								: tk.tempo != null && tk.tempo > 0
									? tk.tempo
									: '―',
					}
				}
				return { val: undefined }
			}
			if (isFullAudioColumn(type)) {
				let stats = getExtraColMem(
					'audioStats',
					id,
					CACHE_EXPIRE_AUDIO_FEATURES
				)
				if (stats?._missing) {
					stats = getExtraColMem('audioStats', id, 5 * 60 * 1000)
				}
				if (stats) {
					if (stats._missing) return { val: '―' }
					return {
						val: type === 'djInfo' ? stats : (audioValue(stats, type) ?? '―'),
					}
				}
				return { val: undefined }
			}
			return { val: undefined }
		}

		const paintCell = (
			row: PendingRow,
			config: ColumnConfig,
			dEl: HTMLElement,
			val: ColumnValue,
			extra: { trackInfo?: ColumnTrack; trdObj?: StoredColumnDate | null } = {}
		) => {
			if (dEl.dataset.spProcessed || !isRowValid(row.element, row.uri)) {
				return
			}
			const tInfo = extra.trackInfo ?? row.trackInfo

			if (config.type === 'releaseDate' && val && val !== '―' && !isAlbumPage) {
				bindReleaseDateClick(dEl, row.id, row.props, tInfo, row.element)
			}
			if (config.type === 'trueReleaseDate' && val && val !== '―' && tInfo) {
				bindTrueReleaseDateClick(dEl, row.id, tInfo, extra.trdObj)
			}
			if (config.type === 'playCount') {
				const isPlayable =
					Number(val) === 0 ? getTrackRowPlayable(row.element, row.props) : true
				updateDisplay(dEl, val, config.type, config.format, { isPlayable })
			} else {
				updateDisplay(dEl, val, config.type, config.format)
			}
		}

		try {
			for (const trackElement of allTrackRows) {
				const trackUri = getTracklistTrackUri(trackElement)
				if (!trackUri) continue

				let needsRestart = false
				if (
					trackElement.dataset.spTrackUri !== trackUri ||
					trackElement.dataset.spColTypes !== expectedCols
				) {
					trackElement.dataset.spTrackUri = trackUri
					trackElement.dataset.spColTypes = expectedCols
					trackElement
						.querySelectorAll<HTMLElement>(
							'.sp-extra-col-val, .boxsmix-data, .boxsmix-second-data'
						)
						.forEach(resetExtraColumnCell)
					trackElement.classList.remove('boxsmix-processing')
					trackElement.removeAttribute('data-sp-fetch-failed')
					needsRestart = true
				}

				if (
					!needsRestart &&
					(trackElement.classList.contains('boxsmix-processing') ||
						trackElement.hasAttribute('data-sp-fetch-failed'))
				) {
					continue
				}

				if (isLocalTrack(trackUri)) {
					const pendingLocal = []
					for (const c of columnConfigs) {
						const dEl = trackElement.querySelector<HTMLElement>(c.dataSelector)
						if (dEl && !dEl.dataset.spProcessed) {
							pendingLocal.push({ config: c, dataElement: dEl })
						}
					}
					if (pendingLocal.length === 0) continue

					for (const { config, dataElement } of pendingLocal) {
						updateDisplay(dataElement, '―', config.type, config.format)
					}
				} else if (trackUri.includes('track')) {
					const pendingCols = []
					for (const config of columnConfigs) {
						const dataElement = trackElement.querySelector<HTMLElement>(
							config.dataSelector
						)
						if (dataElement && !dataElement.dataset.spProcessed) {
							pendingCols.push({ config, dataElement })
						}
					}
					if (pendingCols.length === 0) continue

					const id = trackUri.split(':')[2]
					const props = needsPropsEagerly
						? getTrackDataObject(trackElement)
						: null
					const trackInfo = props
						? {
								name: props.name,
								artists: props.artists,
								artistName: props.artists.at(0)?.name,
								albumName: props.album?.name,
								album: props.album,
								uri: props.uri,
							}
						: null

					const rowObj: PendingRow = {
						element: trackElement,
						uri: trackUri,
						id,
						props,
						trackInfo,
						asyncCols: [],
					}

					for (const { config, dataElement } of pendingCols) {
						const { val, trdObj } = getMemColValue(config.type, id)
						if (val !== undefined && val !== null) {
							paintCell(rowObj, config, dataElement, val, { trdObj })
						} else {
							rowObj.asyncCols.push({ config, dataElement })
						}
					}

					if (rowObj.asyncCols.length > 0) {
						trackElement.classList.add('boxsmix-processing')
						spotifyTracksToProcess.push(rowObj)
					}
				}
			}

			if (spotifyTracksToProcess.length === 0) return

			const rowsById = new Map<string, Array<PendingRow>>()
			for (const row of spotifyTracksToProcess) {
				const rows = rowsById.get(row.id)
				if (rows) rows.push(row)
				else rowsById.set(row.id, [row])
			}

			const collectPendingIds = (
				pred: (type: ExtraColumnType, row: PendingRow) => boolean
			) => {
				const out = new Set<string>()
				for (const row of spotifyTracksToProcess) {
					if (!isRowValid(row.element, row.uri)) continue
					for (const { config, dataElement } of row.asyncCols) {
						if (!dataElement.dataset.spProcessed && pred(config.type, row)) {
							out.add(row.id)
							break
						}
					}
				}
				return Array.from(out)
			}

			const paintFromMemForIds = (
				ids: Array<string>,
				pred: (type: ExtraColumnType) => boolean,
				extraById?: Map<string, StoredColumnDate>
			) => {
				for (const id of ids) {
					const rows = rowsById.get(id)
					if (!rows) continue
					for (const row of rows) {
						if (!isRowValid(row.element, row.uri)) continue
						for (const { config, dataElement } of row.asyncCols) {
							if (dataElement.dataset.spProcessed || !pred(config.type)) {
								continue
							}
							const { val, trdObj } = getMemColValue(config.type, row.id)
							if (val !== undefined && val !== null) {
								paintCell(row, config, dataElement, val, {
									trdObj: trdObj ?? extraById?.get(id),
								})
							}
						}
					}
				}
			}

			const existingMetaMap = new Map<string, ColumnTrack>()

			const pcIdbIds = hasType('playCount')
				? collectPendingIds((t) => t === 'playCount')
				: []
			const rdIdbIds = hasType('releaseDate')
				? collectPendingIds((t) => t === 'releaseDate')
				: []
			const popIdbIds = hasType('popularity')
				? collectPendingIds((t) => t === 'popularity')
				: []
			const trdIdbIds = hasType('trueReleaseDate')
				? collectPendingIds((t) => t === 'trueReleaseDate')
				: []
			const tkIdbIds = hasTempoKeyCol
				? collectPendingIds((t) => tempoKeyTypes.has(t))
				: []
			const fullAudioIdbIds = hasFullAudioCol
				? collectPendingIds(isFullAudioColumn)
				: []
			const needMetaForNoPropsIds = hasType('trueReleaseDate')
				? collectPendingIds((t, r) => !r.trackInfo && t === 'trueReleaseDate')
				: []
			const metaIdbIds = [
				...new Set<string>([...popIdbIds, ...needMetaForNoPropsIds]),
			]

			const idbTasks = []
			if (pcIdbIds.length > 0) {
				idbTasks.push(
					idb
						.getMany('playCounts', pcIdbIds, CACHE_EXPIRE_PLAYCOUNTS)
						.then((map) => {
							for (const [id, pc] of map.entries()) {
								if (pc !== 'N/A') {
									setExtraColMem('playCounts', id, pc)
								}
							}
							paintFromMemForIds(pcIdbIds, (t) => t === 'playCount')
						})
				)
			}
			if (rdIdbIds.length > 0) {
				idbTasks.push(
					idb
						.getMany('releaseDates', rdIdbIds, CACHE_EXPIRE_RELEASE_DATE)
						.then((map) => {
							for (const [id, rd] of map.entries()) {
								const d = isStoredDate(rd) ? rd.date : rd
								if (d !== null) {
									setExtraColMem('releaseDates', id, d)
								}
							}
							paintFromMemForIds(rdIdbIds, (t) => t === 'releaseDate')
						})
				)
			}
			if (metaIdbIds.length > 0) {
				idbTasks.push(
					idb
						.getMany('trackMetadata', metaIdbIds, CACHE_EXPIRE_METADATA)
						.then((map) => {
							for (const [id, meta] of map.entries()) {
								existingMetaMap.set(id, meta)
								if (meta.popularity !== undefined && meta.popularity !== null) {
									setExtraColMem('popularity', id, meta.popularity)
								}
								const rows = rowsById.get(id)
								if (rows) {
									for (const row of rows) {
										if (
											!row.trackInfo &&
											meta.name &&
											Array.isArray(meta.artists) &&
											meta.artists.length > 0
										) {
											row.trackInfo = {
												name: meta.name,
												artists: meta.artists,
												artistName: meta.artists[0]?.name,
												albumName: meta.album?.name,
												album: meta.album,
												uri: meta.uri || row.uri,
											}
										}
									}
								}
							}
							if (popIdbIds.length > 0) {
								paintFromMemForIds(popIdbIds, (t) => t === 'popularity')
							}
						})
				)
			}
			if (trdIdbIds.length > 0) {
				idbTasks.push(
					idb
						.getMany('trueReleaseDates', trdIdbIds, CACHE_EXPIRE_RELEASE_DATE)
						.then((map) => {
							for (const [id, cached] of map.entries()) {
								if (cached !== null) {
									setExtraColMem('trueReleaseDates', id, cached)
								}
							}
							paintFromMemForIds(trdIdbIds, (t) => t === 'trueReleaseDate')
						})
				)
			}
			if (fullAudioIdbIds.length > 0 || tkIdbIds.length > 0) {
				const fullUnionIds = [
					...new Set<string>([...fullAudioIdbIds, ...tkIdbIds]),
				]
				const fullKeys = fullUnionIds.map(getAudioStatsCacheKey)
				const tkKeys = tkIdbIds.map((id) => `${BPM_KEY_CACHE_PREFIX}${id}`)
				idbTasks.push(
					idb
						.getMany(
							'aiData',
							[...fullKeys, ...tkKeys],
							CACHE_EXPIRE_AUDIO_FEATURES
						)
						.then((map) => {
							const now = Date.now()
							for (let i = 0; i < fullUnionIds.length; i++) {
								const id = fullUnionIds[i]
								const raw = map.get(fullKeys[i])
								const stats = raw ? (raw.stats ?? raw) : null
								if (!stats) continue
								const hasFull =
									!stats._partialFallback &&
									stats.energy !== undefined &&
									stats.energy !== null &&
									stats.key_raw !== undefined &&
									stats.key_raw !== -1
								const hasRecentPartial =
									stats._partialFallback &&
									stats.key_raw !== undefined &&
									stats.key_raw !== -1 &&
									stats.tempo &&
									now - (stats._partialTs ?? 0) < CACHE_EXPIRE_METADATA
								if (hasFull || hasRecentPartial) {
									setExtraColMem('audioStats', id, stats)
								}
							}
							for (let i = 0; i < tkIdbIds.length; i++) {
								const id = tkIdbIds[i]
								const full = getExtraColMem(
									'audioStats',
									id,
									CACHE_EXPIRE_AUDIO_FEATURES
								)
								if (full && !full._missing) continue
								const tkRaw = map.get(tkKeys[i])
								if (tkRaw && typeof tkRaw === 'object') {
									setExtraColMem('tempoKey', id, tkRaw)
								}
							}
							if (fullAudioIdbIds.length > 0) {
								paintFromMemForIds(fullAudioIdbIds, isFullAudioColumn)
							}
							if (tkIdbIds.length > 0) {
								paintFromMemForIds(tkIdbIds, (t) => tempoKeyTypes.has(t))
							}
						})
				)
			}

			if (idbTasks.length > 0) await Promise.all(idbTasks)

			const netTasks = []
			const missPC = hasType('playCount')
				? collectPendingIds((t) => t === 'playCount')
				: []
			const missRD = hasType('releaseDate')
				? collectPendingIds((t) => t === 'releaseDate')
				: []
			const missPop = hasType('popularity')
				? collectPendingIds((t) => t === 'popularity')
				: []
			const missCore = [...new Set<string>([...missRD, ...missPop])]
			const missTK = hasTempoKeyCol
				? collectPendingIds((t) => tempoKeyTypes.has(t))
				: []
			const missFullAudio = hasFullAudioCol
				? collectPendingIds(isFullAudioColumn)
				: []

			if (missPC.length > 0 || missCore.length > 0 || missTK.length > 0) {
				netTasks.push(
					(async () => {
						const waitPromises = new Set<Promise<unknown>>()
						const fetchPC: Array<string> = []
						const fetchCore = []
						const fetchTK = []

						for (const id of missPC) {
							const p = extraColInFlight.playCounts.get(id)
							if (p) waitPromises.add(p)
							else fetchPC.push(id)
						}
						for (const id of missCore) {
							const p = extraColInFlight.core.get(id)
							if (p) waitPromises.add(p)
							else fetchCore.push(id)
						}
						for (const id of missTK) {
							const p = extraColInFlight.tempoKey.get(id)
							if (p) waitPromises.add(p)
							else fetchTK.push(id)
						}

						const CHUNK = 500
						const espJobs = []
						const maxLen = Math.max(
							fetchPC.length,
							fetchCore.length,
							fetchTK.length
						)
						for (let i = 0; i < maxLen; i += CHUNK) {
							const pcSlice = fetchPC.slice(i, i + CHUNK)
							const coreSlice = fetchCore.slice(i, i + CHUNK)
							const tkSlice = fetchTK.slice(i, i + CHUNK)
							const p = readFastMetadata({
								playCountIds: pcSlice,
								coreIds: coreSlice,
								tempoKeyIds: tkSlice,
								existingMetaMap,
							}).then((res) => {
								if (pcSlice.length > 0) {
									paintFromMemForIds(pcSlice, (t) => t === 'playCount')
								}
								if (coreSlice.length > 0) {
									paintFromMemForIds(
										coreSlice,
										(type) => type === 'releaseDate' || type === 'popularity'
									)
								}
								if (tkSlice.length > 0) {
									paintFromMemForIds(tkSlice, (t) => tempoKeyTypes.has(t))
								}
								return res
							})
							if (pcSlice.length > 0) {
								void registerExtraColInFlight('playCounts', pcSlice, p)
							}
							if (coreSlice.length > 0) {
								void registerExtraColInFlight('core', coreSlice, p)
							}
							if (tkSlice.length > 0) {
								void registerExtraColInFlight('tempoKey', tkSlice, p)
							}
							espJobs.push(p)
						}

						if (waitPromises.size > 0) {
							await Promise.allSettled(Array.from(waitPromises))
							if (missPC.length > 0) {
								paintFromMemForIds(missPC, (t) => t === 'playCount')
							}
							if (missCore.length > 0) {
								paintFromMemForIds(
									missCore,
									(type) => type === 'releaseDate' || type === 'popularity'
								)
							}
							if (missTK.length > 0) {
								paintFromMemForIds(missTK, (t) => tempoKeyTypes.has(t))
							}
						}
						const espOk = (await Promise.all(espJobs)).every(({ ok }) => ok)

						const stillMissPC =
							missPC.length > 0
								? collectPendingIds((t) => t === 'playCount').filter((id) =>
										missPC.includes(id)
									)
								: []
						const stillMissCore =
							missCore.length > 0
								? collectPendingIds(
										(type) => type === 'releaseDate' || type === 'popularity'
									).filter((id) => missCore.includes(id))
								: []
						const stillMissTK =
							missTK.length > 0
								? collectPendingIds((t) => tempoKeyTypes.has(t)).filter((id) =>
										missTK.includes(id)
									)
								: []

						const fbTasks = []
						if (stillMissPC.length > 0) {
							const albumIdFromUrl = isAlbumPage
								? currentUri.split(':')[2]
								: null
							fbTasks.push(
								(async () => {
									const q = [...stillMissPC]
									const runW = async () => {
										while (q.length > 0 && isCurrent()) {
											const id = q.shift()
											if (!id) continue
											const row0 = rowsById.get(id)?.[0]
											const pObj =
												row0?.props ??
												existingMetaMap.get(id) ??
												(row0 ? getTrackDataObject(row0.element) : null)
											const albId =
												pObj?.album?.id ??
												pObj?.album?.uri?.split(':')[2] ??
												albumIdFromUrl
											try {
												const r = await getTrackDetailsWithPlayCount(
													{
														id,
														trackId: id,
														albumId: albId,
														name: pObj?.name,
														uri: `spotify:track:${id}`,
													},
													3,
													1000,
													espOk && fetchPC.includes(id)
												)
												const val = r?.playCount ?? 'N/A'
												if (typeof val === 'number') {
													await setCachedPlayCount(id, val)
												} else setExtraColMem('playCounts', id, 'N/A')
												paintFromMemForIds([id], (t) => t === 'playCount')
											} catch {
												setExtraColMem('playCounts', id, 'N/A')
												paintFromMemForIds([id], (t) => t === 'playCount')
											}
										}
									}
									await Promise.all(
										Array.from({ length: Math.min(5, q.length) }, () => runW())
									)
								})()
							)
						}
						if (stillMissCore.length > 0) {
							fbTasks.push(
								(async () => {
									const q = [...stillMissCore]
									const runW = async () => {
										while (q.length > 0 && isCurrent()) {
											const id = q.shift()
											if (!id) continue
											try {
												const t = await fetchInternalTrackMetadata(id)
												if (t) {
													const merged = mergeTrackCacheData(
														existingMetaMap.get(id),
														t,
														!existingMetaMap.get(id)?.album?.album_type
													)
													idb
														.set('trackMetadata', t.id ?? id, merged)
														.catch(() => {
															/* empty */
														})
													if (
														t.popularity !== undefined &&
														t.popularity !== null
													) {
														setExtraColMem('popularity', id, t.popularity)
													}
													if (t.album?.release_date) {
														await setCachedReleaseDate(id, t.album.release_date)
													}
												}
												paintFromMemForIds(
													[id],
													(type) =>
														type === 'releaseDate' || type === 'popularity'
												)
												for (const row of rowsById.get(id) ?? []) {
													if (!isRowValid(row.element, row.uri)) continue
													for (const { config, dataElement } of row.asyncCols) {
														if (
															!dataElement.dataset.spProcessed &&
															(config.type === 'releaseDate' ||
																config.type === 'popularity')
														) {
															paintCell(row, config, dataElement, '―')
														}
													}
												}
											} catch {}
										}
									}
									await Promise.all(
										Array.from({ length: Math.min(5, q.length) }, () => runW())
									)
								})()
							)
						}
						if (stillMissTK.length > 0) {
							fbTasks.push(
								(async () => {
									if (!espOk) {
										try {
											const fb =
												await fetchInternalAudioFeaturesBatch(stillMissTK)
											const tkEntries = []
											for (const id of stillMissTK) {
												const parsed = fb[id]
												if (parsed) {
													const tk = {
														tempo: parsed.tempo,
														key_raw: parsed.key_raw,
														mode: parsed.mode,
														key: parsed.key,
														camelot: parsed.camelot,
													}
													setExtraColMem('tempoKey', id, tk)
													tkEntries.push({
														key: `${BPM_KEY_CACHE_PREFIX}${id}`,
														val: tk,
													})
												} else {
													setExtraColMem('tempoKey', id, { _missing: true })
												}
											}
											if (tkEntries.length > 0) {
												idb.setMany('aiData', tkEntries).catch(() => {
													/* empty */
												})
											}
										} catch {
											for (const id of stillMissTK) {
												setExtraColMem('tempoKey', id, { _missing: true })
											}
										}
									} else {
										for (const id of stillMissTK) {
											setExtraColMem('tempoKey', id, { _missing: true })
										}
									}
									paintFromMemForIds(stillMissTK, (t) => tempoKeyTypes.has(t))
								})()
							)
						}
						if (fbTasks.length > 0) await Promise.all(fbTasks)
					})()
				)
			}

			if (missFullAudio.length > 0) {
				netTasks.push(
					(async () => {
						try {
							const waitP = new Set<Promise<unknown>>()
							const newIds: Array<string> = []
							for (const id of missFullAudio) {
								const p = extraColInFlight.audioStats.get(id)
								if (p) waitP.add(p)
								else newIds.push(id)
							}
							const runNew =
								newIds.length > 0
									? registerExtraColInFlight(
											'audioStats',
											newIds,
											getAudioStats(newIds).then((stats) => {
												for (const id of newIds) {
													const stat = stats[id]
													setExtraColMem(
														'audioStats',
														id,
														stat ?? { _missing: true }
													)
												}
											})
										)
									: null
							if (waitP.size > 0) await Promise.allSettled(Array.from(waitP))
							if (runNew) await runNew
							paintFromMemForIds(
								missFullAudio,
								(t) => isFullAudioColumn(t) || tempoKeyTypes.has(t)
							)
						} catch {}
					})()
				)
			}

			const missSlowIds = hasType('trueReleaseDate')
				? collectPendingIds((t) => t === 'trueReleaseDate')
				: []
			if (missSlowIds.length > 0) {
				netTasks.push(
					(async () => {
						const albumIdFromUrl = isAlbumPage ? currentUri.split(':')[2] : null

						const CONCURRENCY_LIMIT = 5

						const processSlowId = async (id: string) => {
							const rows = (rowsById.get(id) ?? []).filter((r) =>
								isRowValid(r.element, r.uri)
							)
							if (rows.length === 0) return
							let t: ColumnTrack | null | undefined
							const firstWithInfo = rows.find((r) => r.trackInfo)
							const props = firstWithInfo?.props ?? rows[0]?.props
							const cachedMeta = existingMetaMap.get(id)
							if (props) {
								const albId =
									props.album?.id ??
									props.album?.uri?.split(':')[2] ??
									albumIdFromUrl
								t = {
									id,
									name: props.name,
									album: {
										id: albId,
										name: props.album?.name,
										release_date: props.album?.release_date,
									},
									artists: props.artists ?? [],
									uri: `spotify:track:${id}`,
								}
							} else if (
								cachedMeta?.name &&
								Array.isArray(cachedMeta.artists) &&
								cachedMeta.artists.length > 0
							) {
								t = cachedMeta
							} else {
								t = await fetchInternalTrackMetadata(id)
								if (t) {
									const merged = mergeTrackCacheData(
										cachedMeta,
										t,
										!cachedMeta?.album?.album_type
									)
									idb.set('trackMetadata', t.id ?? id, merged).catch(() => {
										/* empty */
									})
									if (t.popularity !== undefined && t.popularity !== null) {
										setExtraColMem('popularity', t.id ?? id, t.popularity)
									}
								}
							}
							if (!t) return

							const info = {
								name: t.name,
								artists: t.artists,
								artistName: t.artists?.[0]?.name,
								albumName: t.album?.name,
								album: t.album,
								uri: t.uri || `spotify:track:${id}`,
							}

							const pending = rows.some((row) =>
								row.asyncCols.some(
									({ config, dataElement }) =>
										config.type === 'trueReleaseDate' &&
										!dataElement.dataset.spProcessed
								)
							)
							if (!pending || !isCurrent()) return
							const trackObjForFetch = {
								id,
								trackId: id,
								albumId: t.album?.id ?? albumIdFromUrl,
								name: t.name,
								uri: info.uri,
								artists: t.artists,
								track: t,
								playCount:
									getExtraColMem('playCounts', id, CACHE_EXPIRE_PLAYCOUNTS) ??
									'N/A',
							}
							const result =
								await getTrackDetailsWithTrueReleaseDate(trackObjForFetch)
							const cached = result?.trueReleaseDate
								? {
										date: result.trueReleaseDate,
										albumId: result._exactAlbumIdFound
											? result.trueAlbumId
											: null,
									}
								: null
							if (cached) setExtraColMem('trueReleaseDates', id, cached)
							for (const row of rows) {
								if (!isRowValid(row.element, row.uri)) continue
								row.trackInfo ??= info
								for (const { config, dataElement } of row.asyncCols) {
									if (
										!dataElement.dataset.spProcessed &&
										config.type === 'trueReleaseDate'
									) {
										paintCell(
											row,
											config,
											dataElement,
											result?.trueReleaseDate ?? '―',
											{ trackInfo: info, trdObj: cached }
										)
									}
								}
							}
						}

						const queue = [...missSlowIds]
						await Promise.all(
							Array.from(
								{ length: Math.min(CONCURRENCY_LIMIT, queue.length) },
								async () => {
									while (queue.length > 0) {
										const id = queue.shift()
										if (id) await processSlowId(id)
									}
								}
							)
						)
					})()
				)
			}

			if (netTasks.length > 0) await Promise.all(netTasks)
		} finally {
			for (const row of spotifyTracksToProcess) {
				if (isRowValid(row.element, row.uri)) {
					row.element.classList.remove('boxsmix-processing')
				}
			}
		}
	}

	return {
		loadAdditionalColumnData,
		schedulePlaylistExtraColPrefetch,
		cancelPlaylistExtraColPrefetch,
	}
}
