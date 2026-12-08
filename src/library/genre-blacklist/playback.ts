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

export function createBlacklistPlayback(
	{ spotify, data, ui }: GenreBlacklistDependencies,
	settings: GenreBlacklistSettings,
	matcher: RuleMatcher
) {
	const prefetched = new Map<string, BlacklistMatch | null>()
	const pendingEvaluations = new Map<string, Promise<BlacklistMatch | null>>()
	let pendingLiveCheck: { uri: string; result: Promise<boolean> } | undefined
	let revision = 0
	let playbackOccurrence = 0
	let skippedOccurrence: number | undefined
	let consecutiveSkips = 0
	let lastSkipTime = 0
	let playTimer: ReturnType<typeof setTimeout> | undefined
	let debounceTimer: ReturnType<typeof setTimeout> | undefined

	function invalidatePrefetch({ retryLive = !ui.isBlocking() } = {}) {
		revision++
		prefetched.clear()
		pendingEvaluations.clear()
		const previousCheck = pendingLiveCheck
		pendingLiveCheck = undefined
		if (!retryLive || !previousCheck) return
		const track = spotify.getPlayback()?.item
		if (track?.uri === previousCheck.uri) void checkLiveTrack(track)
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
		matchedGenre: string,
		occurrence: number
	) {
		if (
			occurrence !== playbackOccurrence ||
			skippedOccurrence === occurrence ||
			!hasActiveRules()
		) {
			return false
		}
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
			skippedOccurrence = occurrence
			ui.notify(
				`Auto-skip paused: 4 consecutive tracks matched your blacklist (last matched: '${genreDisplay}'). Playback was stopped to prevent an infinite loop. You may be playing a playlist or radio dedicated to this genre.`,
				'warning',
				8000
			)
			return true
		}

		spotify.next()
		skippedOccurrence = occurrence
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
		onMatch?: (match: BlacklistMatch) => void
	) {
		const existing = pendingEvaluations.get(track.uri)
		if (existing) {
			const match = await existing
			if (match) onMatch?.(match)
			return match
		}

		const startedAtRevision = revision
		const result = (async () => {
			if (settings.protectLiked && (await isTrackLiked(track.uri))) return null
			if (revision !== startedAtRevision) return null
			return evaluateTrackGenres(track, settings, data, matcher, onMatch)
		})()
		pendingEvaluations.set(track.uri, result)
		try {
			return await result
		} finally {
			if (pendingEvaluations.get(track.uri) === result) {
				pendingEvaluations.delete(track.uri)
			}
		}
	}

	async function checkLiveTrack(
		track: BlacklistTrack,
		prefetchedMatch?: BlacklistMatch
	) {
		const occurrence = playbackOccurrence
		if (!canEvaluateTrack(track) || skippedOccurrence === occurrence) {
			return false
		}
		if (pendingLiveCheck?.uri === track.uri) return pendingLiveCheck.result

		const startedAtRevision = revision
		const applyMatch = ({ matchedGenre }: BlacklistMatch) =>
			revision === startedAtRevision &&
			triggerBlacklistAutoSkip(track, matchedGenre, occurrence)
		const result = (async () => {
			if (prefetchedMatch) {
				return !(await isTrackLiked(track.uri)) && applyMatch(prefetchedMatch)
			}
			let skipped = false
			await evaluateTrackAgainstBlacklist(track, (match) => {
				skipped = applyMatch(match)
			})
			return skipped
		})()
		const check = { uri: track.uri, result }
		pendingLiveCheck = check
		try {
			return await result
		} finally {
			if (pendingLiveCheck === check) pendingLiveCheck = undefined
		}
	}

	function recheckLiveTrack() {
		const track = spotify.getPlayback()?.item
		if (track) void checkLiveTrack(track)
	}

	async function prefetch(
		track: BlacklistTrack,
		displayGenresReady: Promise<unknown>
	) {
		if (!canEvaluateTrack(track) || prefetched.has(track.uri)) return
		await displayGenresReady
		if (!canEvaluateTrack(track) || prefetched.has(track.uri)) return
		const startedAtRevision = revision
		const match = await evaluateTrackAgainstBlacklist(track)
		// A settings or library change can invalidate the result while the sources are loading.
		if (revision !== startedAtRevision) return
		prefetched.set(track.uri, match)
		if (prefetched.size > prefetchCacheLimit) {
			const oldest = prefetched.keys().next()
			if (!oldest.done) prefetched.delete(oldest.value)
		}
	}

	async function onSongChange() {
		playbackOccurrence++
		pendingLiveCheck = undefined
		clearTimeout(debounceTimer)
		debounceTimer = undefined
		const track = spotify.getPlayback()?.item
		if (!canEvaluateTrack(track)) return false

		clearTimeout(playTimer)
		playTimer = setTimeout(() => {
			consecutiveSkips = 0
		}, resetSkipCountDelayMs)

		const match = prefetched.get(track.uri)
		if (match === undefined) {
			debounceTimer = setTimeout(() => {
				debounceTimer = undefined
				void checkLiveTrack(track)
			}, songChangeDebounceMs)
			return false
		}
		prefetched.delete(track.uri)
		return match ? checkLiveTrack(track, match) : false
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
