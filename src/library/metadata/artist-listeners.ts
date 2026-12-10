import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import { parseArtistMonthlyListenersFromExt185 } from '../../spotify/metadata/artist.ts'
import { toUint8Array } from '../../spotify/metadata/binary.ts'
import type { MetadataClient } from '../../spotify/metadata/types.ts'
import type { ProgressCallback } from '../batch.ts'
import { fetchMetadataWithTimeout, wait } from '../effects.ts'
import { CACHE_EXPIRE_ARTIST_LISTENERS } from './cache.ts'
import type { LibraryMetadataCache } from './cache.ts'
import { VARIOUS_ARTISTS_URI, extractTrackArtistUris } from './track-utils.ts'

type ArtistListenerDependencies = {
	Spicetify: BoxsmixHost
	idb: LibraryMetadataCache
	getMetadataClient: () => MetadataClient | null
}

export function createArtistListeners({
	Spicetify,
	idb,
	getMetadataClient,
}: ArtistListenerDependencies) {
	async function fetchArtistMonthlyListenersBatch(
		artistUris,
		onProgress: (progress: number) => void = () => {}
	) {
		const uniqueUris = [
			...new Set<ClientData>(
				(artistUris || []).filter(
					(u) =>
						typeof u === 'string' &&
						u.startsWith('spotify:artist:') &&
						Boolean(u.split(':')[2]) &&
						u !== VARIOUS_ARTISTS_URI
				)
			),
		]
		const results = new Map()
		if (uniqueUris.length === 0) {
			onProgress(100)
			return results
		}

		const uniqueIds = uniqueUris.map((u) => u.split(':')[2])
		const cachedMap = await idb.getMany(
			'artistMonthlyListeners',
			uniqueIds,
			CACHE_EXPIRE_ARTIST_LISTENERS
		)
		const missingUris = []

		for (let i = 0; i < uniqueUris.length; i++) {
			const uri = uniqueUris[i]
			const val = cachedMap.get(uniqueIds[i])
			if (typeof val === 'number' && !Number.isNaN(val)) {
				results.set(uri, val)
			} else {
				missingUris.push(uri)
			}
		}

		if (missingUris.length === 0) {
			onProgress(100)
			return results
		}

		const entriesToSave = []
		const total = uniqueUris.length
		let resolvedCount = results.size
		onProgress(Math.floor((resolvedCount / total) * 100))

		const client = getMetadataClient()
		const stillMissing = []

		if (client) {
			const BATCH_SIZE = 500
			for (let i = 0; i < missingUris.length; i += BATCH_SIZE) {
				const batch = missingUris.slice(i, i + BATCH_SIZE)
				const batchResolved = new Set<ClientData>()
				try {
					const response = await fetchMetadataWithTimeout(client, {
						extensionQuery: [{ extensionKind: 185, entityUri: batch }],
					})
					const ext =
						response?.extension?.find((e) => e.extensionKind === 185) ||
						response?.extension?.[0]
					const items = ext?.entityExtension || []
					for (const item of items) {
						if (
							(item?.header?.statusCode !== undefined &&
								item.header.statusCode !== 200) ||
							item?.header?.isEmpty ||
							!item.entityUri
						)
							continue
						const bytes = toUint8Array(item.extensionData?.value)
						if (bytes.length === 0) continue
						const { monthlyListeners, followers } =
							parseArtistMonthlyListenersFromExt185(bytes)
						const ml =
							monthlyListeners !== null
								? monthlyListeners
								: followers !== null
									? 0
									: null
						if (typeof ml === 'number' && !Number.isNaN(ml)) {
							results.set(item.entityUri, ml)
							batchResolved.add(item.entityUri)
							entriesToSave.push({ key: item.entityUri.split(':')[2], val: ml })
						}
					}
				} catch (e) {
					console.warn(
						'[BoxsMix] MetadataService artist monthly listeners batch failed, falling back to GraphQL',
						e
					)
				}
				for (const uri of batch) {
					if (!batchResolved.has(uri)) stillMissing.push(uri)
				}
				resolvedCount = results.size
				onProgress(Math.min(99, Math.floor((resolvedCount / total) * 100)))
			}
		} else {
			stillMissing.push(...missingUris)
		}

		if (stillMissing.length > 0 && Spicetify.GraphQL?.Request) {
			const aboutDef = Spicetify.GraphQL.Definitions?.queryArtistAboutModal
			const overviewDef = Spicetify.GraphQL.Definitions?.queryArtistOverview
			const gqlDefs = [
				aboutDef
					? { def: aboutDef, makeVars: (uri) => ({ artistUri: uri }) }
					: null,
				overviewDef
					? {
							def: overviewDef,
							makeVars: (uri) => ({
								uri,
								locale: Spicetify.Locale?.getLocale?.() || 'en',
								includePrerelease: false,
							}),
						}
					: null,
			].filter(Boolean)
			if (gqlDefs.length > 0) {
				const CONCURRENCY = 8
				let cursor = 0
				const worker = async () => {
					while (cursor < stillMissing.length) {
						const uri = stillMissing[cursor++]
						let fetched = false
						for (const { def, makeVars } of gqlDefs) {
							if (fetched) break
							for (let attempt = 0; attempt < 2; attempt++) {
								try {
									const res = await Spicetify.GraphQL.Request(
										def,
										makeVars(uri)
									)
									const ml = res?.data?.artistUnion?.stats?.monthlyListeners
									if (typeof ml === 'number' && !Number.isNaN(ml)) {
										results.set(uri, ml)
										entriesToSave.push({ key: uri.split(':')[2], val: ml })
										fetched = true
										break
									}
									if (!res?.errors) {
										fetched = true
										break
									}
								} catch (e) {
									if (attempt === 0) await wait(350)
								}
							}
						}
						resolvedCount++
						onProgress(
							Math.min(
								99,
								Math.floor((Math.min(resolvedCount, total) / total) * 100)
							)
						)
					}
				}
				await Promise.all(
					Array.from(
						{ length: Math.min(CONCURRENCY, stillMissing.length) },
						worker
					)
				)
			}
		}

		if (entriesToSave.length > 0) {
			await idb.setMany('artistMonthlyListeners', entriesToSave)
		}
		onProgress(100)
		return results
	}

	async function enrichTracksWithArtistMonthlyListeners(
		tracks,
		onProgress: ProgressCallback = () => {}
	) {
		if (!Array.isArray(tracks) || tracks.length === 0) return []
		const allArtistUris = []
		const trackUrisList = tracks.map((t) => {
			const uris = extractTrackArtistUris(t).filter(
				(u) => u !== VARIOUS_ARTISTS_URI
			)
			for (const u of uris) allArtistUris.push(u)
			return uris
		})
		const listenerMap = await fetchArtistMonthlyListenersBatch(
			allArtistUris,
			onProgress
		)
		return tracks.map((track, idx) => {
			const profile = []
			for (const uri of trackUrisList[idx]) {
				const ml = listenerMap.get(uri)
				if (typeof ml === 'number' && !Number.isNaN(ml)) {
					profile.push({ uri, ml })
				}
			}
			return {
				...track,
				_origIndex: track._origIndex ?? idx,
				_artistListenerProfile: profile,
				artistMonthlyListeners: profile.length > 0 ? profile[0].ml : null,
			}
		})
	}

	function sortTracksByArtistMonthlyListeners(tracks, isAscending = false) {
		if (!Array.isArray(tracks) || tracks.length <= 1) return [...(tracks || [])]

		const profiles = new Map()
		const validArtistSets = []
		const uriToName = new Map()

		tracks.forEach((t, idx) => {
			const registerArtist = (uri, name) => {
				if (
					typeof uri === 'string' &&
					uri.startsWith('spotify:artist:') &&
					uri !== VARIOUS_ARTISTS_URI &&
					typeof name === 'string' &&
					name.trim() &&
					!uriToName.has(uri)
				) {
					uriToName.set(uri, name.toLowerCase().trim())
				}
			}
			if (Array.isArray(t?.artists)) {
				for (const a of t.artists)
					registerArtist(
						a?.uri || (a?.id ? `spotify:artist:${a.id}` : null),
						a?.name
					)
			}
			if (Array.isArray(t?.track?.artists)) {
				for (const a of t.track.artists)
					registerArtist(
						a?.uri || (a?.id ? `spotify:artist:${a.id}` : null),
						a?.name
					)
			}
			if (Array.isArray(t?.artistUris) && t.artistUris[0] && t.artistName) {
				registerArtist(t.artistUris[0], t.artistName)
			}

			const profile = Array.isArray(t._artistListenerProfile)
				? t._artistListenerProfile.filter(
						(a) =>
							a &&
							a.uri &&
							a.uri !== VARIOUS_ARTISTS_URI &&
							typeof a.ml === 'number' &&
							!Number.isNaN(a.ml)
					)
				: []
			profiles.set(t, { profile, origIndex: t._origIndex ?? idx })
			if (profile.length > 0) {
				validArtistSets.push(new Set<ClientData>(profile.map((a) => a.uri)))
			}
		})

		let commonArtistUris = new Set<ClientData>()
		if (validArtistSets.length >= 2) {
			commonArtistUris = new Set<ClientData>(validArtistSets[0])
			for (
				let i = 1;
				i < validArtistSets.length && commonArtistUris.size > 0;
				i++
			) {
				for (const uri of commonArtistUris) {
					if (!validArtistSets[i].has(uri)) commonArtistUris.delete(uri)
				}
			}
		}

		const isSharedArtistContext = commonArtistUris.size > 0
		const sortKeyMap = new Map()

		tracks.forEach((t) => {
			const { profile, origIndex } = profiles.get(t)
			if (profile.length === 0) {
				sortKeyMap.set(t, { hasData: false, origIndex })
				return
			}

			if (isSharedArtistContext) {
				const commonEntries = profile.filter((a) => commonArtistUris.has(a.uri))
				const otherEntries = profile.filter((a) => !commonArtistUris.has(a.uri))
				const baselineML = Math.max(...commonEntries.map((a) => a.ml))

				if (otherEntries.length === 0) {
					sortKeyMap.set(t, {
						hasData: true,
						primaryML: baselineML,
						primaryGroupKey: '__common__',
						secondaryMLs: [],
						baselineML,
						collabGroupKey: '',
						origIndex,
					})
				} else {
					const sortedOthers = [...otherEntries].sort(
						(x, y) => y.ml - x.ml || x.uri.localeCompare(y.uri)
					)
					sortKeyMap.set(t, {
						hasData: true,
						primaryML: sortedOthers[0].ml,
						primaryGroupKey: `${uriToName.get(sortedOthers[0].uri) || ''}\0${sortedOthers[0].uri}`,
						secondaryMLs: sortedOthers.slice(1).map((a) => a.ml),
						baselineML,
						collabGroupKey: sortedOthers.map((a) => a.uri).join('|'),
						origIndex,
					})
				}
			} else {
				const primary = profile[0]
				const others = profile
					.slice(1)
					.sort((x, y) => y.ml - x.ml || x.uri.localeCompare(y.uri))
				sortKeyMap.set(t, {
					hasData: true,
					primaryML: primary.ml,
					primaryGroupKey: `${uriToName.get(primary.uri) || ''}\0${primary.uri}`,
					secondaryMLs: others.map((a) => a.ml),
					baselineML: primary.ml,
					collabGroupKey: others.map((a) => a.uri).join('|'),
					origIndex,
				})
			}
		})

		const dir = isAscending ? 1 : -1

		return [...tracks].sort((a, b) => {
			const ka = sortKeyMap.get(a)
			const kb = sortKeyMap.get(b)

			if (!ka.hasData && !kb.hasData) return ka.origIndex - kb.origIndex
			if (!ka.hasData) return 1
			if (!kb.hasData) return -1

			if (ka.primaryML !== kb.primaryML) {
				return (ka.primaryML - kb.primaryML) * dir
			}

			if (ka.primaryGroupKey !== kb.primaryGroupKey) {
				return ka.primaryGroupKey.localeCompare(kb.primaryGroupKey)
			}

			const maxLen = Math.max(ka.secondaryMLs.length, kb.secondaryMLs.length)
			for (let i = 0; i < maxLen; i++) {
				const valA =
					i < ka.secondaryMLs.length ? ka.secondaryMLs[i] : ka.baselineML
				const valB =
					i < kb.secondaryMLs.length ? kb.secondaryMLs[i] : kb.baselineML
				if (valA !== valB) {
					return (valA - valB) * dir
				}
			}

			if (ka.collabGroupKey !== kb.collabGroupKey) {
				return ka.collabGroupKey.localeCompare(kb.collabGroupKey)
			}

			return ka.origIndex - kb.origIndex
		})
	}

	return {
		enrichTracksWithArtistMonthlyListeners,
		sortTracksByArtistMonthlyListeners,
	}
}
