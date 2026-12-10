import { request, wait } from '../../library/effects.ts'
import type { MetadataClient } from './types.ts'
import type { BoxsmixHost, ClientData } from '../host.ts'
import { hexToBase62, spotifyHex } from './binary.ts'

export const getWebpackService = (id: string) => {
	const chunk =
		window.rspackChunk ??
		window.webpackChunkclient_web ??
		window.rspackChunkclient_web
	if (!chunk) return null

	let req = null
	try {
		const ret = chunk.push([
			[Symbol()],
			{},
			(r) => {
				req = r
				return r
			},
		])
		if (!req && typeof ret === 'function') req = ret
	} catch {
		return null
	}
	if (!req?.m) return null

	for (const k of Object.keys(req.m)) {
		if (!String(req.m[k]).includes(id)) continue
		try {
			const mod = req(k)
			if (!mod || typeof mod !== 'object') continue
			const svc = Object.values<ClientData>(mod).find(
				(c) => c?.SERVICE_ID === id
			)
			if (svc) return svc
		} catch {}
	}
	return null
}

export function createSpotifyMetadataClient(Spicetify: BoxsmixHost) {
	const { GraphQL } = Spicetify
	let internalTokenRefreshPromise = null

	let cachedSpotifyAccessToken = null

	let cachedSpotifyAccessTokenExp = 0

	let metadataServiceClient: MetadataClient | null = null

	const getMetadataClient = () => {
		if (metadataServiceClient) return metadataServiceClient
		try {
			const plat = Spicetify.Platform
			const existing =
				plat?.PlaylistAPI?._metadataExtensionsAPI?._metadataServiceClient ||
				plat?.RecentsAPI?.metadataExtensionsAPI?._metadataServiceClient ||
				plat?.CurationAPI?._metadataExtensionsAPI?._metadataServiceClient ||
				plat?.ShowAPI?._metadataExtensionsAPI?._metadataServiceClient ||
				plat?.SmartShuffleEligibilityAPI?._metadataExtensionsAPI
					?._metadataServiceClient ||
				plat?.PlaylistMixingAPI?._metadataExtensionsAPI?._metadataServiceClient
			if (existing && typeof existing.fetch === 'function') {
				metadataServiceClient = existing
				return metadataServiceClient
			}

			const MetadataService = getWebpackService(
				'spotify.mdata_esperanto.proto.MetadataService'
			)
			if (!MetadataService) return null

			const transport =
				plat?.ProductStateAPI?.productStateApi?.transport ||
				plat?.Transport ||
				plat?.PlayerAPI?._queue?._client?._transport
			if (!transport) return null
			metadataServiceClient = new MetadataService(transport)
		} catch (e) {
			console.error('[BoxsMix] Failed to initialize MetadataService', e)
		}
		return metadataServiceClient
	}

	async function getSpotifyAccessToken(forceRefresh = false) {
		const now = Date.now()
		if (
			!forceRefresh &&
			cachedSpotifyAccessToken &&
			now < cachedSpotifyAccessTokenExp - 30000
		) {
			return cachedSpotifyAccessToken
		}
		if (internalTokenRefreshPromise) {
			try {
				const awaited = await internalTokenRefreshPromise
				if (awaited) return awaited
			} catch {}
		}

		internalTokenRefreshPromise = (async () => {
			const withTimeout = (promise, ms) =>
				Promise.race([
					promise,
					new Promise((_, rej) =>
						setTimeout(() => rej(new Error('Token fetch timeout')), ms)
					),
				])
			const storeToken = (token, expMs) => {
				if (!token || typeof token !== 'string') return null
				cachedSpotifyAccessToken = token
				cachedSpotifyAccessTokenExp =
					typeof expMs === 'number' && expMs > Date.now()
						? expMs
						: Date.now() + 5 * 60 * 1000
				return token
			}

			const tryAuthApi = async () => {
				const auth = Spicetify.Platform?.AuthorizationAPI
				if (!auth) return null
				try {
					const st = auth.getState
						? await withTimeout(auth.getState(), 4000)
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
						const t = await withTimeout(auth._tokenProvider.getToken(), 4000)
						if (t?.accessToken)
							return storeToken(
								t.accessToken,
								t.accessTokenExpirationTimestampMs
							)
					}
				} catch {}
				return null
			}

			const tryCosmosAuth = async () => {
				try {
					const tokenData = await withTimeout(
						Spicetify.CosmosAsync.get('sp://auth/v2/token'),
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
					cachedSpotifyAccessToken = null
					cachedSpotifyAccessTokenExp = 0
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
				typeof AbortSignal?.timeout === 'function'
					? AbortSignal.timeout(timeoutMs)
					: undefined
			const signal =
				options.signal && timeoutSig && typeof AbortSignal?.any === 'function'
					? AbortSignal.any([options.signal, timeoutSig])
					: options.signal || timeoutSig

			const res = await request(url, { ...options, headers, signal })
			lastRes = res
			if (res.status === 401 && attempt < maxRetries) {
				cachedSpotifyAccessToken = null
				cachedSpotifyAccessTokenExp = 0
				await wait(200)
				continue
			}
			return res
		}
		return lastRes
	}

	async function fetchInternalTrackMetadataHttp(
		trackId: string,
		statusOut: { status?: number } = null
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
			if (!response || !response.ok) return null
			const body = await response.json()
			if (!body) return null

			return {
				name: body.name,
				id: trackId,
				uri: `spotify:track:${trackId}`,
				popularity: body.popularity,
				duration_ms: body.duration,
				trackNumber: body.number || body.track_number || 0,
				discNumber: body.disc_number || 1,
				explicit: body.explicit,
				album: {
					name: body.album?.name,
					id: body.album?.gid ? hexToBase62(body.album.gid) : null,
					uri: body.album?.gid
						? `spotify:album:${hexToBase62(body.album.gid)}`
						: null,
					album_type: body.album?.type
						? String(body.album.type).toLowerCase()
						: undefined,
					release_date: body.album?.date
						? `${body.album.date.year}-${String(body.album.date.month || 1).padStart(2, '0')}-${String(body.album.date.day || 1).padStart(2, '0')}`
						: null,
					release_date_precision: body.album?.date
						? body.album.date.day
							? 'day'
							: body.album.date.month
								? 'month'
								: 'year'
						: null,
					images:
						body.album?.cover_group?.image?.map((img) => ({
							url: `https://i.scdn.co/image/${img.file_id}`,
						})) || [],
				},
				artists:
					body.artist?.map((a) => {
						const artistId = a.gid ? hexToBase62(a.gid) : null
						return {
							name: a.name,
							id: artistId,
							uri: artistId ? `spotify:artist:${artistId}` : null,
						}
					}) || [],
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
		const res = await Spicetify.GraphQL.Request(
			GraphQL.Definitions.searchTracks,
			{
				searchTerm: query,
				offset: 0,
				limit: limit,
				numberOfTopResults: limit,
				includePreReleases: false,
			}
		)

		if (res.errors && res.errors.length > 0) {
			throw new Error(res.errors[0].message || 'GraphQL search error')
		}

		const rawItems = res.data?.searchV2?.tracksV2?.items || []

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
								})) || [],
						},
						duration_ms: t.duration.totalMilliseconds,
						explicit: t.explicit,
						trackNumber: parseInt(t.trackNumber, 10) || 0,
						discNumber: parseInt(t.discNumber, 10) || 1,
						is_playable: t.playability?.playable,
					}
				}),
			},
		}
	}

	async function getArtistImageUrl(artistId: string) {
		const fetchGQL = async () => {
			const res = await Spicetify.GraphQL.Request(
				Spicetify.GraphQL.Definitions.queryArtistOverview,
				{
					uri: `spotify:artist:${artistId}`,
					locale: 'en',
					includePrerelease: false,
				}
			)

			const sources = res.data.artistUnion.visuals.avatarImage?.sources
			if (!sources || sources.length === 0) return null

			const bestSource = sources.reduce((prev, curr) =>
				prev.width > curr.width ? prev : curr
			)
			return bestSource.url
		}

		try {
			return await fetchGQL()
		} catch (e) {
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
