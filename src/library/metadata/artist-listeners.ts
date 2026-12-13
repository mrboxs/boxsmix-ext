import { isArray } from 'effect/Array'
import { parseArtistMonthlyListenersFromExt185 } from '../../spotify/metadata/artist.ts'
import { toUint8Array } from '../../spotify/metadata/binary.ts'
import type {
	MetadataClient,
	MetadataGraphQL,
} from '../../spotify/metadata/types.ts'
import { isRecord } from '../../spotify/storage.ts'
import type { ProgressCallback } from '../batch.ts'
import { fetchMetadataWithTimeout, wait } from '../effects.ts'
import { firstNonempty } from '../track-format.ts'
import { CACHE_EXPIRE_ARTIST_LISTENERS } from './cache.ts'
import type { LibraryMetadataCache } from './cache.ts'
import { getMetadataItems, hasMetadataEntity } from './core.ts'
import { VARIOUS_ARTISTS_URI, extractTrackArtistUris } from './track-utils.ts'

type ArtistListenerDependencies = {
	Spicetify: {
		GraphQL?: Partial<MetadataGraphQL>
		Locale?: { getLocale?: () => string | null | undefined }
	}
	idb: LibraryMetadataCache
	getMetadataClient: () => MetadataClient | null
}

type ArtistQueryData = {
	artistUnion?: { stats?: { monthlyListeners?: unknown } | null } | null
}
type ArtistTrack = NonNullable<Parameters<typeof extractTrackArtistUris>[0]>
type Listener = { uri: string; ml: number }
type ListenerTrack = Omit<ArtistTrack, 'track'> & {
	track?: unknown
	artistName?: string | null
	_origIndex?: number | null
}
type ListenerSortKey = { origIndex: number } & (
	| { hasData: false }
	| {
			hasData: true
			primaryML: number
			primaryGroupKey: string
			secondaryMLs: Array<number>
			baselineML: number
			collabGroupKey: string
	  }
)

export function createArtistListeners({
	Spicetify,
	idb,
	getMetadataClient,
}: ArtistListenerDependencies) {
	async function fetchArtistMonthlyListenersBatch(
		artistUris: ReadonlyArray<string>,
		onProgress?: ProgressCallback
	) {
		const uniqueUris = [
			...new Set(
				artistUris.filter(
					(u) =>
						u.startsWith('spotify:artist:') &&
						Boolean(u.split(':')[2]) &&
						u !== VARIOUS_ARTISTS_URI
				)
			),
		]
		const results = new Map<string, number>()
		if (uniqueUris.length === 0) {
			onProgress?.(100)
			return results
		}

		const uniqueIds = uniqueUris.map((u) => u.split(':')[2])
		const cachedMap = await idb.getMany(
			'artistMonthlyListeners',
			uniqueIds,
			CACHE_EXPIRE_ARTIST_LISTENERS
		)
		const missingUris: Array<string> = []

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
			onProgress?.(100)
			return results
		}

		const entriesToSave: Array<{ key: string; val: number }> = []
		const total = uniqueUris.length
		let resolvedCount = results.size
		onProgress?.(Math.floor((resolvedCount / total) * 100))

		const client = getMetadataClient()
		const stillMissing: Array<string> = []

		if (client) {
			const BATCH_SIZE = 500
			for (let i = 0; i < missingUris.length; i += BATCH_SIZE) {
				const batch = missingUris.slice(i, i + BATCH_SIZE)
				const batchResolved = new Set<string>()
				try {
					const response = await fetchMetadataWithTimeout(client, {
						extensionQuery: [{ extensionKind: 185, entityUri: batch }],
					})
					for (const item of getMetadataItems(response, 185)) {
						if (!hasMetadataEntity(item)) continue
						const bytes = toUint8Array(item.extensionData.value)
						if (bytes.length === 0) continue
						const { monthlyListeners, followers } =
							parseArtistMonthlyListenersFromExt185(bytes)
						const ml = monthlyListeners ?? (followers !== null ? 0 : null)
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
				onProgress?.(Math.min(99, Math.floor((resolvedCount / total) * 100)))
			}
		} else {
			stillMissing.push(...missingUris)
		}

		const graphQL = Spicetify.GraphQL
		if (stillMissing.length > 0 && graphQL?.Request) {
			const request = graphQL.Request.bind(graphQL)
			const aboutDef = graphQL.Definitions?.queryArtistAboutModal
			const overviewDef = graphQL.Definitions?.queryArtistOverview
			const gqlDefs = [
				aboutDef
					? { def: aboutDef, makeVars: (uri: string) => ({ artistUri: uri }) }
					: null,
				overviewDef
					? {
							def: overviewDef,
							makeVars: (uri: string) => ({
								uri,
								locale: firstNonempty(Spicetify.Locale?.getLocale?.()) ?? 'en',
								includePrerelease: false,
							}),
						}
					: null,
			].filter((query) => query !== null)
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
									const res = await request<ArtistQueryData>(def, makeVars(uri))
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
								} catch {
									if (attempt === 0) await wait(350)
								}
							}
						}
						resolvedCount++
						onProgress?.(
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
		onProgress?.(100)
		return results
	}

	async function enrichTracksWithArtistMonthlyListeners<
		Track extends ListenerTrack,
	>(tracks: Array<Track> | null | undefined, onProgress?: ProgressCallback) {
		if (!Array.isArray(tracks) || tracks.length === 0) return []
		const allArtistUris: Array<string> = []
		const trackUrisList = tracks.map((t) => {
			const uris = extractTrackArtistUris(t as ArtistTrack).filter(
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
			const profile: Array<Listener> = []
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

	function sortTracksByArtistMonthlyListeners<
		Track extends ListenerTrack & {
			_artistListenerProfile?: ReadonlyArray<unknown> | null
		},
	>(tracks: Array<Track> | null | undefined, isAscending = false) {
		if (!Array.isArray(tracks) || tracks.length <= 1) return [...(tracks ?? [])]

		const profiles = new Map<
			Track,
			{ profile: Array<Listener>; origIndex: number }
		>()
		const validArtistSets: Array<Set<string>> = []
		const uriToName = new Map<string, string>()

		tracks.forEach((t, idx) => {
			const registerArtist = (uri: unknown, name: unknown) => {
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
			if (Array.isArray(t.artists)) {
				for (const a of t.artists) {
					registerArtist(
						firstNonempty(a?.uri) ?? (a?.id ? `spotify:artist:${a.id}` : null),
						a?.name
					)
				}
			}
			const nestedArtists = (t.track as ArtistTrack['track'])?.artists
			if (Array.isArray(nestedArtists)) {
				for (const a of nestedArtists) {
					registerArtist(
						firstNonempty(a?.uri) ?? (a?.id ? `spotify:artist:${a.id}` : null),
						a?.name
					)
				}
			}
			if (Array.isArray(t.artistUris) && t.artistUris[0] && t.artistName) {
				registerArtist(t.artistUris[0], t.artistName)
			}

			const entries = t._artistListenerProfile
			const profile = isArray<typeof entries>(entries)
				? entries.filter(
						(a): a is Listener =>
							isRecord(a) &&
							typeof a.uri === 'string' &&
							Boolean(a.uri) &&
							a.uri !== VARIOUS_ARTISTS_URI &&
							typeof a.ml === 'number' &&
							!Number.isNaN(a.ml)
					)
				: []
			profiles.set(t, { profile, origIndex: t._origIndex ?? idx })
			if (profile.length > 0) {
				validArtistSets.push(new Set(profile.map((a) => a.uri)))
			}
		})

		let commonArtistUris = new Set<string>()
		if (validArtistSets.length >= 2) {
			commonArtistUris = new Set(validArtistSets[0])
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
		const sortKeyMap = new Map<Track, ListenerSortKey>()

		profiles.forEach(({ profile, origIndex }, t) => {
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
					otherEntries.sort((x, y) => y.ml - x.ml || x.uri.localeCompare(y.uri))
					sortKeyMap.set(t, {
						hasData: true,
						primaryML: otherEntries[0].ml,
						primaryGroupKey: `${uriToName.get(otherEntries[0].uri) ?? ''}\0${otherEntries[0].uri}`,
						secondaryMLs: otherEntries.slice(1).map((a) => a.ml),
						baselineML,
						collabGroupKey: otherEntries.map((a) => a.uri).join('|'),
						origIndex,
					})
				}
			} else {
				const primary = profile[0]
				const others = profile.slice(1)
				others.sort((x, y) => y.ml - x.ml || x.uri.localeCompare(y.uri))
				sortKeyMap.set(t, {
					hasData: true,
					primaryML: primary.ml,
					primaryGroupKey: `${uriToName.get(primary.uri) ?? ''}\0${primary.uri}`,
					secondaryMLs: others.map((a) => a.ml),
					baselineML: primary.ml,
					collabGroupKey: others.map((a) => a.uri).join('|'),
					origIndex,
				})
			}
		})

		const dir = isAscending ? 1 : -1

		const sortedTracks = [...tracks]
		sortedTracks.sort((a, b) => {
			const ka = sortKeyMap.get(a)!
			const kb = sortKeyMap.get(b)!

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
		return sortedTracks
	}

	return {
		enrichTracksWithArtistMonthlyListeners,
		sortTracksByArtistMonthlyListeners,
	}
}
