import { request, wait } from '../../library/effects.ts'
import type { Spicetify as SpicetifyAPI } from '../../types/spicetify.d.ts'
import type { MetadataClient } from './types.ts'
import { hexToBase62, spotifyHex } from './binary.ts'

type WebpackRequire = ((id: string) => unknown) & {
	m?: Record<string, unknown>
}
type WebpackChunk = {
	push(
		entry: [
			Array<symbol>,
			Record<string, never>,
			(require: WebpackRequire) => WebpackRequire,
		]
	): unknown
}
type ChunkGlobals = Partial<
	Record<
		'rspackChunk' | 'webpackChunkclient_web' | 'rspackChunkclient_web',
		WebpackChunk
	>
>
type WebpackServices = {
	'spotify.mdata_esperanto.proto.MetadataService': MetadataClient
	'spotify.playlist_esperanto.proto.PlaylistService': {
		modify(request: unknown): Promise<unknown>
	}
}

type AuthToken = {
	accessToken?: unknown
	accessTokenExpirationTimestampMs?: number | null
}
type AuthState = { token?: AuthToken | null } | null | undefined
type MetadataExtensions = {
	_metadataServiceClient?: MetadataClient | false | null
}
type MetadataServiceOwner = {
	_metadataExtensionsAPI?: MetadataExtensions | null
}
type MetadataHost = {
	Platform?: {
		PlaylistAPI?: MetadataServiceOwner
		RecentsAPI?: { metadataExtensionsAPI?: MetadataExtensions | null }
		CurationAPI?: MetadataServiceOwner
		ShowAPI?: MetadataServiceOwner
		SmartShuffleEligibilityAPI?: MetadataServiceOwner
		PlaylistMixingAPI?: MetadataServiceOwner
		ProductStateAPI?: { productStateApi?: { transport?: unknown } }
		Transport?: { getLastToken?(): unknown }
		PlayerAPI?: { _queue?: { _client?: { _transport?: unknown } } }
		AuthorizationAPI?: {
			getState?(): AuthState | PromiseLike<AuthState>
			_state?: AuthState
			_tokenProvider?: {
				getToken?(): PromiseLike<AuthToken | null | undefined>
			}
		}
		Session?: { accessToken?: unknown }
	}
	CosmosAsync?: Pick<typeof SpicetifyAPI.CosmosAsync, 'get'>
	GraphQL: {
		Definitions: Record<string, unknown>
		Request<TData>(
			definition: unknown,
			variables: Record<string, unknown>
		): Promise<SpicetifyAPI.GraphQL.Response<TData>>
	}
}

type NamedEntity = { gid?: string | null; name?: string }
type TrackMetadataBody = {
	name?: string
	popularity?: number | null
	duration?: number
	number?: number | null
	track_number?: number | null
	disc_number?: number | null
	explicit?: boolean
	album?:
		| (NamedEntity & {
				type?: string | number | null
				date?: { year: number; month?: number; day?: number } | null
				cover_group?: {
					image?: ReadonlyArray<{ file_id: string }> | null
				} | null
		  })
		| null
	artist?: ReadonlyArray<NamedEntity> | null
	external_id?: ReadonlyArray<{ type: string; id: string }> | null
}

type SearchTrack = {
	uri: string
	name: string
	artists: {
		items: ReadonlyArray<{ uri?: string | null; profile: { name: string } }>
	}
	albumOfTrack: {
		name: string
		uri?: string | null
		coverArt?: { sources?: ReadonlyArray<{ url: string }> | null } | null
	}
	duration: { totalMilliseconds: number }
	explicit?: boolean
	trackNumber?: string | number
	discNumber?: string | number
	playability?: { playable?: boolean } | null
}
type SearchTracksData = {
	searchV2?: {
		tracksV2?: {
			items?: ReadonlyArray<{ item: { data: SearchTrack } }> | null
		} | null
	} | null
}
type ArtistOverviewData = {
	artistUnion?: {
		visuals?: {
			avatarImage?: {
				sources?: ReadonlyArray<{ width: number; url: string }> | null
			} | null
		} | null
	} | null
}

function readMetadataServiceClient(
	extensions: MetadataExtensions | null | undefined
) {
	const client = extensions?._metadataServiceClient
	if (client) return client
}

export function getSpotifyTransport(
	platform?: Pick<
		NonNullable<MetadataHost['Platform']>,
		'ProductStateAPI' | 'PlayerAPI'
	> & { Transport?: unknown }
) {
	const productTransport = platform?.ProductStateAPI?.productStateApi?.transport
	if (productTransport) return productTransport
	const transport = platform?.Transport
	if (transport) return transport
	return platform?.PlayerAPI?._queue?._client?._transport
}

export function getWebpackService<Id extends keyof WebpackServices>(id: Id) {
	const globals = window as Window & ChunkGlobals
	const chunk =
		globals.rspackChunk ??
		globals.webpackChunkclient_web ??
		globals.rspackChunkclient_web
	if (!chunk) return null

	const runtime: { require?: WebpackRequire } = {}
	try {
		const ret = chunk.push([
			[Symbol()],
			{},
			(require) => {
				runtime.require = require
				return require
			},
		])
		if (!runtime.require && typeof ret === 'function') {
			runtime.require = ret as WebpackRequire
		}
	} catch {
		return null
	}
	const req = runtime.require
	if (!req?.m) return null

	for (const k of Object.keys(req.m)) {
		if (!String(req.m[k]).includes(id)) continue
		try {
			const mod = req(k)
			if (!mod || typeof mod !== 'object') continue
			const exports: Array<unknown> = Object.values(mod)
			const svc = exports.find(
				(
					candidate
				): candidate is new (transport: unknown) => WebpackServices[Id] =>
					typeof candidate === 'function' &&
					'SERVICE_ID' in candidate &&
					candidate.SERVICE_ID === id
			)
			if (svc) return svc
		} catch {}
	}
	return null
}

async function withTokenTimeout<T>(value: T | PromiseLike<T>, ms: number) {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		return await Promise.race([
			value,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error('Token fetch timeout')), ms)
			}),
		])
	} finally {
		clearTimeout(timer)
	}
}

export function createSpotifyMetadataClient(Spicetify: MetadataHost) {
	const { GraphQL } = Spicetify
	let internalTokenRefreshPromise: Promise<string | null> | null = null
	let cachedToken: { value: string; expiresAt: number } | null = null

	let metadataServiceClient: MetadataClient | null = null

	const getMetadataClient = () => {
		if (metadataServiceClient) return metadataServiceClient
		try {
			const plat = Spicetify.Platform
			const existing =
				readMetadataServiceClient(plat?.PlaylistAPI?._metadataExtensionsAPI) ??
				readMetadataServiceClient(plat?.RecentsAPI?.metadataExtensionsAPI) ??
				readMetadataServiceClient(plat?.CurationAPI?._metadataExtensionsAPI) ??
				readMetadataServiceClient(plat?.ShowAPI?._metadataExtensionsAPI) ??
				readMetadataServiceClient(
					plat?.SmartShuffleEligibilityAPI?._metadataExtensionsAPI
				) ??
				readMetadataServiceClient(
					plat?.PlaylistMixingAPI?._metadataExtensionsAPI
				)
			if (existing && typeof existing.fetch === 'function') {
				metadataServiceClient = existing
				return metadataServiceClient
			}

			const MetadataService = getWebpackService(
				'spotify.mdata_esperanto.proto.MetadataService'
			)
			if (!MetadataService) return null

			const transport = getSpotifyTransport(plat)
			if (!transport) return null
			metadataServiceClient = new MetadataService(transport)
		} catch (e) {
			console.error('[BoxsMix] Failed to initialize MetadataService', e)
		}
		return metadataServiceClient
	}

	async function getSpotifyAccessToken(forceRefresh = false) {
		const now = Date.now()
		if (!forceRefresh && cachedToken && now < cachedToken.expiresAt - 30000) {
			return cachedToken.value
		}
		if (internalTokenRefreshPromise) {
			try {
				const awaited = await internalTokenRefreshPromise
				if (awaited) return awaited
			} catch {}
		}

		internalTokenRefreshPromise = (async () => {
			const storeToken = (token: unknown, expMs: unknown) => {
				if (typeof token !== 'string' || !token) return null
				cachedToken = {
					value: token,
					expiresAt:
						typeof expMs === 'number' && expMs > Date.now()
							? expMs
							: Date.now() + 5 * 60 * 1000,
				}
				return token
			}

			const tryAuthApi = async () => {
				const auth = Spicetify.Platform?.AuthorizationAPI
				if (!auth) return null
				try {
					const st = auth.getState
						? await withTokenTimeout(auth.getState(), 4000)
						: auth._state
					const t = st?.token
					if (
						t?.accessToken &&
						(!t.accessTokenExpirationTimestampMs ||
							t.accessTokenExpirationTimestampMs > Date.now() + 15000)
					) {
						return storeToken(t.accessToken, t.accessTokenExpirationTimestampMs)
					}
				} catch {}
				try {
					if (auth._tokenProvider?.getToken) {
						const t = await withTokenTimeout(
							auth._tokenProvider.getToken(),
							4000
						)
						if (t?.accessToken) {
							return storeToken(
								t.accessToken,
								t.accessTokenExpirationTimestampMs
							)
						}
					}
				} catch {}
				return null
			}

			const tryCosmosAuth = async () => {
				try {
					const cosmos = Spicetify.CosmosAsync
					if (!cosmos) return null
					const tokenData = await withTokenTimeout(
						cosmos.get<
							| { accessToken?: unknown; expiresAtTime?: unknown }
							| null
							| undefined
						>('sp://auth/v2/token'),
						5000
					)
					if (tokenData?.accessToken) {
						return storeToken(tokenData.accessToken, tokenData.expiresAtTime)
					}
				} catch {}
				return null
			}

			try {
				if (forceRefresh) {
					cachedToken = null
					const cosmosTok = await tryCosmosAuth()
					if (cosmosTok) return cosmosTok
					const authTok = await tryAuthApi()
					if (authTok) return authTok
				} else {
					const authTok = await tryAuthApi()
					if (authTok) return authTok
					const lastTok = Spicetify.Platform?.Transport?.getLastToken?.()
					if (typeof lastTok === 'string' && lastTok.length > 20) {
						return storeToken(lastTok, Date.now() + 2 * 60 * 1000)
					}
					const cosmosTok = await tryCosmosAuth()
					if (cosmosTok) return cosmosTok
				}
				const sessionTok = Spicetify.Platform?.Session?.accessToken
				if (typeof sessionTok === 'string' && sessionTok.length > 20) {
					return storeToken(sessionTok, Date.now() + 2 * 60 * 1000)
				}
				return null
			} finally {
				internalTokenRefreshPromise = null
			}
		})()

		return await internalTokenRefreshPromise
	}

	async function fetchWithSpotifyAuth(
		url: string,
		options: RequestInit = {},
		timeoutMs = 12000,
		maxRetries = 2
	) {
		let lastRes = null
		for (let attempt = 0; attempt <= maxRetries; attempt++) {
			const token = await getSpotifyAccessToken(attempt > 0)
			if (!token) return null

			const headers = new Headers(options.headers)
			headers.set('Authorization', `Bearer ${token}`)
			const timeoutSig =
				typeof AbortSignal.timeout === 'function'
					? AbortSignal.timeout(timeoutMs)
					: undefined
			const signal =
				options.signal && timeoutSig && typeof AbortSignal.any === 'function'
					? AbortSignal.any([options.signal, timeoutSig])
					: (options.signal ?? timeoutSig)

			const res = await request(url, { ...options, headers, signal })
			lastRes = res
			if (res.status === 401 && attempt < maxRetries) {
				cachedToken = null
				await wait(200)
				continue
			}
			return res
		}
		return lastRes
	}

	async function fetchInternalTrackMetadataHttp(
		trackId: string,
		statusOut: { status?: number } | null = null
	) {
		try {
			const hexId = spotifyHex(trackId)
			const url = `https://spclient.wg.spotify.com/metadata/4/track/${hexId}?market=from_token&alt=json`
			const response = await fetchWithSpotifyAuth(
				url,
				{ headers: { Accept: 'application/json' } },
				10000
			)
			if (statusOut) statusOut.status = response?.status ?? 0
			if (!response?.ok) return null
			const body = (await response.json()) as TrackMetadataBody | null
			if (!body) return null

			const album = body.album
			const albumId = album?.gid ? hexToBase62(album.gid) : null
			const date = album?.date
			const month = date?.month ? String(date.month).padStart(2, '0') : '01'
			const day = date?.day ? String(date.day).padStart(2, '0') : '01'

			return {
				name: body.name,
				id: trackId,
				uri: `spotify:track:${trackId}`,
				popularity: body.popularity,
				duration_ms: body.duration,
				trackNumber: (body.number ?? 0) || (body.track_number ?? 0) || 0,
				discNumber: (body.disc_number ?? 0) || 1,
				explicit: body.explicit,
				album: {
					name: album?.name,
					id: albumId,
					uri: albumId ? `spotify:album:${albumId}` : null,
					album_type: album?.type
						? String(album.type).toLowerCase()
						: undefined,
					release_date: date ? `${date.year}-${month}-${day}` : null,
					release_date_precision: date
						? date.day
							? 'day'
							: date.month
								? 'month'
								: 'year'
						: null,
					images:
						album?.cover_group?.image?.map((img) => ({
							url: `https://i.scdn.co/image/${img.file_id}`,
						})) ?? [],
				},
				artists:
					body.artist?.map((a) => {
						const artistId = a.gid ? hexToBase62(a.gid) : null
						return {
							name: a.name,
							id: artistId,
							uri: artistId ? `spotify:artist:${artistId}` : null,
						}
					}) ?? [],
				external_ids: body.external_id
					? { isrc: body.external_id.find((i) => i.type === 'isrc')?.id }
					: {},
			}
		} catch (e) {
			console.error('[BoxsMix] Internal Metadata Fetch Error:', e)
			return null
		}
	}

	async function searchTracks(query: string, limit = 5) {
		const res = await Spicetify.GraphQL.Request<SearchTracksData>(
			GraphQL.Definitions.searchTracks,
			{
				searchTerm: query,
				offset: 0,
				limit: limit,
				numberOfTopResults: limit,
				includePreReleases: false,
			}
		)

		if (res.errors?.length) {
			throw new Error(res.errors[0].message || 'GraphQL search error')
		}

		const rawItems = res.data?.searchV2?.tracksV2?.items ?? []

		return {
			tracks: {
				items: rawItems.map((i) => {
					const t = i.item.data
					return {
						uri: t.uri,
						id: t.uri.split(':')[2],
						name: t.name,
						artists: t.artists.items.map((a) => ({
							name: a.profile.name,
							uri: a.uri,
							id: a.uri ? a.uri.split(':')[2] : null,
						})),
						album: {
							name: t.albumOfTrack.name,
							uri: t.albumOfTrack.uri,
							id: t.albumOfTrack.uri ? t.albumOfTrack.uri.split(':')[2] : null,
							images:
								t.albumOfTrack.coverArt?.sources?.map((s) => ({
									url: s.url,
								})) ?? [],
						},
						duration_ms: t.duration.totalMilliseconds,
						explicit: t.explicit,
						trackNumber: parseInt(String(t.trackNumber), 10) || 0,
						discNumber: parseInt(String(t.discNumber), 10) || 1,
						is_playable: t.playability?.playable,
					}
				}),
			},
		}
	}

	async function getArtistImageUrl(artistId: string) {
		try {
			const res = await Spicetify.GraphQL.Request<ArtistOverviewData>(
				Spicetify.GraphQL.Definitions.queryArtistOverview,
				{
					uri: `spotify:artist:${artistId}`,
					locale: 'en',
					includePrerelease: false,
				}
			)

			const sources = res.data?.artistUnion?.visuals?.avatarImage?.sources
			if (!sources?.length) return null

			const bestSource = sources.reduce((prev, curr) =>
				prev.width > curr.width ? prev : curr
			)
			return bestSource.url
		} catch {
			return null
		}
	}

	return {
		getMetadataClient,
		fetchWithSpotifyAuth,
		fetchInternalTrackMetadataHttp,
		searchTracks,
		getArtistImageUrl,
	}
}
