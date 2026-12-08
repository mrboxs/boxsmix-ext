import { firstNonempty } from '../track-format.ts'
import type {
	BlacklistTrack,
	GenreBlacklistDependencies,
} from './dependencies.ts'
import { evaluateTrackGenres } from './evaluation.ts'
import { hasActiveBlacklistRules } from './matching.ts'
import type { BlacklistMatch, RuleMatcher } from './matching.ts'
import type { GenreBlacklistSettings } from './settings.ts'

const songChangeDebounceMs = 300
const consecutiveSkipWindowMs = 3500
const resetSkipCountDelayMs = 4000
const consecutiveSkipLimit = 4
const prefetchCacheLimit = 50

type Evaluation = {
	result: Promise<BlacklistMatch | null>
	applyMatch: (track: BlacklistTrack, match: BlacklistMatch) => void
}

export function createBlacklistPlayback(
	{ spotify, data, ui }: GenreBlacklistDependencies,
	settings: GenreBlacklistSettings,
	matcher: RuleMatcher
) {
	const prefetched = new Map<string, BlacklistMatch | null>()
	const pendingEvaluations = new Map<string, Evaluation>()
	let revision = 0
	let consecutiveSkips = 0
	let lastSkipTime = 0
	let playTimer: ReturnType<typeof setTimeout> | undefined
	let debounceTimer: ReturnType<typeof setTimeout> | undefined

	function invalidatePrefetch() {
		revision++
		prefetched.clear()
		pendingEvaluations.clear()
	}

	function hasActiveRules() {
		return hasActiveBlacklistRules(settings)
	}

	function canEvaluateTrack(
		track: BlacklistTrack | null | undefined
	): track is BlacklistTrack {
		return Boolean(
			track?.uri && !spotify.isLocal(track.uri) && hasActiveRules()
		)
	}

	async function isTrackLiked(trackUri: string) {
		if (!trackUri || !settings.protectLiked) return false
		try {
			const saved = await spotify.contains(trackUri)
			if (saved !== undefined) {
				return typeof saved === 'boolean' ? saved : Boolean(saved[0])
			}
		} catch {
			return spotify.isCachedLiked(trackUri)
		}
		return spotify.isCachedLiked(trackUri)
	}

	function triggerBlacklistAutoSkip(
		track: BlacklistTrack,
		matchedGenre: string
	) {
		if (!hasActiveRules()) return false
		const playback = spotify.getPlayback()
		const currentTrack = playback?.item
		if (currentTrack?.uri !== track.uri || playback?.is_paused === true) {
			return false
		}

		clearTimeout(debounceTimer)
		debounceTimer = undefined
		const now = Date.now()
		consecutiveSkips =
			now - lastSkipTime < consecutiveSkipWindowMs ? consecutiveSkips + 1 : 1
		lastSkipTime = now
		const genreDisplay = data.formatGenreTitle(matchedGenre)
		if (consecutiveSkips >= consecutiveSkipLimit) {
			consecutiveSkips = 0
			spotify.pause()
			ui.notify(
				`Auto-skip paused: 4 consecutive tracks matched your blacklist (last matched: '${genreDisplay}'). Playback was stopped to prevent an infinite loop. You may be playing a playlist or radio dedicated to this genre.`,
				'warning',
				8000
			)
			return true
		}

		spotify.next()
		const title =
			firstNonempty(
				track.name,
				track.songTitle,
				currentTrack.metadata?.title
			) ?? 'Unknown Track'
		const artist =
			firstNonempty(
				track.artistName,
				track.artists?.[0]?.name,
				currentTrack.metadata?.artist_name
			) ?? 'Unknown Artist'
		const message = `Auto-skipped: ${title} — ${artist} (Matched: '${genreDisplay}')`
		if (settings.notify) ui.notify(message)
		else ui.recordSilentSkip(message)
		return true
	}

	async function evaluateTrackAgainstBlacklist(
		track: BlacklistTrack,
		isPrefetch: boolean
	) {
		if (!canEvaluateTrack(track)) return null
		const existing = pendingEvaluations.get(track.uri)
		if (existing) {
			const match = await existing.result
			if (match && !isPrefetch) existing.applyMatch(track, match)
			return match
		}

		const startedAtRevision = revision
		let applied = false
		const applyMatch = (current: BlacklistTrack, match: BlacklistMatch) => {
			if (!applied && revision === startedAtRevision) {
				applied = triggerBlacklistAutoSkip(current, match.matchedGenre)
			}
		}
		const result = (async () => {
			if (settings.protectLiked && (await isTrackLiked(track.uri))) return null
			if (revision !== startedAtRevision) return null
			return evaluateTrackGenres(
				track,
				settings,
				data,
				matcher,
				isPrefetch ? undefined : (match) => applyMatch(track, match)
			)
		})()
		const evaluation = { result, applyMatch }
		pendingEvaluations.set(track.uri, evaluation)
		try {
			return await result
		} finally {
			if (pendingEvaluations.get(track.uri) === evaluation) {
				pendingEvaluations.delete(track.uri)
			}
		}
	}

	function recheckLiveTrack() {
		const track = spotify.getPlayback()?.item
		if (track) void evaluateTrackAgainstBlacklist(track, false)
	}

	async function prefetch(
		track: BlacklistTrack,
		displayGenresReady: Promise<unknown>
	) {
		if (!canEvaluateTrack(track) || prefetched.has(track.uri)) return
		await displayGenresReady
		if (!canEvaluateTrack(track) || prefetched.has(track.uri)) return
		const startedAtRevision = revision
		const match = await evaluateTrackAgainstBlacklist(track, true)
		// A settings or library change can invalidate the result while the sources are loading.
		if (revision !== startedAtRevision) return
		prefetched.set(track.uri, match)
		if (prefetched.size > prefetchCacheLimit) {
			const oldest = prefetched.keys().next()
			if (!oldest.done) prefetched.delete(oldest.value)
		}
	}

	async function onSongChange() {
		const track = spotify.getPlayback()?.item
		if (!canEvaluateTrack(track)) return false

		clearTimeout(playTimer)
		playTimer = setTimeout(() => {
			consecutiveSkips = 0
		}, resetSkipCountDelayMs)

		const match = prefetched.get(track.uri)
		if (match === undefined) {
			clearTimeout(debounceTimer)
			debounceTimer = setTimeout(() => {
				void evaluateTrackAgainstBlacklist(track, false)
			}, songChangeDebounceMs)
			return false
		}
		prefetched.delete(track.uri)
		if (!match) return false
		const startedAtRevision = revision
		if ((await isTrackLiked(track.uri)) || revision !== startedAtRevision) {
			return false
		}
		triggerBlacklistAutoSkip(track, match.matchedGenre)
		return true
	}

	return {
		hasActiveRules,
		isTrackLiked,
		invalidatePrefetch,
		onSongChange,
		prefetch,
		recheckLiveTrack,
	}
}
