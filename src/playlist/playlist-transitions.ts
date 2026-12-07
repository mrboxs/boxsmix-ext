import { canAnalyze, itemSpeed, pairKey, pairsOf } from './playlist-mix.ts'
import type { RankedPair, TrackPair } from './playlist-mix.ts'
import type { MixingAPI, PlaylistRow } from '../spotify/spicetify.ts'

const PAIR_BATCH = 32

function pairOptions([a, b]: TrackPair) {
	return {
		trackAUid: a.uid,
		trackBUid: b.uid,
		itemSpeedA: itemSpeed(a),
		itemSpeedB: itemSpeed(b),
	}
}

const supportsTransition = ([a, b]: TrackPair) => canAnalyze(a) && canAnalyze(b)

export async function loadCandidates(api: MixingAPI, pairs: Array<TrackPair>) {
	const client = api._automixClient
	if (!client) throw new Error('Spotify’s ranked transitions are unavailable')
	const unique = [
		...new Map(
			pairs.filter(supportsTransition).map((pair) => [pairKey(pair), pair])
		).values(),
	]
	const result = new Map<string, Array<RankedPair>>()
	for (let offset = 0; offset < unique.length; offset += PAIR_BATCH) {
		const batch = unique.slice(offset, offset + PAIR_BATCH)
		const response = await client.getComputedTransitions({
			trackPairs: batch.map(([a, b]) => ({
				trackAUri: a.uri,
				trackBUri: b.uri,
				itemSpeedA: itemSpeed(a),
				itemSpeedB: itemSpeed(b),
			})),
		})
		for (const [index, pair] of batch.entries()) {
			const candidates =
				response.computedTransitions[index]?.rankedTransitions ?? []
			result.set(
				pairKey(pair),
				candidates.filter(
					(candidate): candidate is RankedPair => !!candidate.overlap
				)
			)
		}
	}
	return result
}

export async function loadMixTiming(
	api: MixingAPI,
	uri: string,
	rows: Array<PlaylistRow>,
	signal?: AbortSignal
) {
	const getCustom = api.getCustomTransitionForTrackPair?.bind(api)
	const getAuto = api.getAutoTransitionForTrackPair?.bind(api)
	if (!getAuto || !getCustom) {
		throw new Error('Spotify’s playlist transitions are unavailable')
	}
	const pairs = pairsOf(rows)
	const timings = []
	api.invalidateTransitionCache?.(uri)
	for (let offset = 0; offset < pairs.length; offset += PAIR_BATCH) {
		signal?.throwIfAborted()
		const batch = pairs.slice(offset, offset + PAIR_BATCH)
		const results = await Promise.all(
			batch.map(async (pair) => {
				if (!supportsTransition(pair)) return { custom: false }
				const [a, b] = pair
				const options = pairOptions(pair)
				const custom = await getCustom(uri, a.uri, b.uri, options)
				const composed = api.getComposedTransitionForTrackPair
					? await api.getComposedTransitionForTrackPair(
							uri,
							a.uri,
							b.uri,
							options
						)
					: custom?.overlap
						? custom
						: await getAuto(a.uri, b.uri, options)
				return { overlap: composed?.overlap, custom: !!custom }
			})
		)
		timings.push(...results)
	}
	return timings
}

export async function writeTransition(
	api: MixingAPI,
	uri: string,
	pair: TrackPair,
	selected: RankedPair | undefined
) {
	const [a, b] = pair
	if (!supportsTransition(pair)) return false
	const set = api.setTransitionForTrack?.bind(api)
	if (!set) throw new Error('Spotify’s transition editor is unavailable')
	const options = pairOptions(pair)
	const previous = await api.getCustomTransitionForTrackPair?.(
		uri,
		a.uri,
		b.uri,
		options
	)
	if (!selected) {
		if (!previous) return false
		await set(uri, a.uid, undefined)
		return true
	}
	const auto = await api.getAutoTransitionForTrackPair?.(a.uri, b.uri, options)
	const preset = selected.rankedPresets?.[0]?.preset ?? auto?.preset
	await set(
		uri,
		a.uid,
		{
			...auto,
			overlap: {
				...auto?.overlap,
				...selected.overlap,
				trackAUri: a.uri,
				trackBUri: b.uri,
				itemSpeedA: options.itemSpeedA,
				itemSpeedB: options.itemSpeedB,
				trackARowId: a.uid,
				trackBRowId: b.uid,
			},
			preset,
			isOverlapOverride: true,
			isPresetIdOverride: !!preset,
		},
		{
			previousTransition: previous
				? { type: 'userDefined', transition: previous }
				: auto
					? { type: 'auto', transition: auto }
					: undefined,
		}
	)
	return true
}
