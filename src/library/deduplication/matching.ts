import { getNormalizedTitle } from '../metadata/track-title.ts'
import { firstNonempty } from '../track-format.ts'
import type { DeduplicationTrack } from './types.ts'

const MATCH_DURATION_TOLERANCE_MS = 3500
const performanceKeywords = [
	'instrumental',
	'acoustic',
	'live',
	'karaoke',
	'demo',
	'a cappella',
	'acapella',
	'sped up',
	'slowed',
	'remix',
	'mashup',
	'vocal',
	'sing-along',
	'sing along',
	'orchestral',
	'stripped',
].map((keyword) => new RegExp(`\\b${keyword}\\b`, 'i'))

// The shared title cleaner also strips performance and artist credits. Matching
// with play counts only strips these alternate release labels.
const versionKeywords = [
	'remastered',
	'remaster',
	'\\d{4} remaster',
	'restored',
	'restored \\d{4}',
	'\\d{4} restored',
	'anniversary edition',
	'deluxe edition',
	'super deluxe',
	'legacy edition',
	'mono',
	'stereo',
	'radio edit',
	'radio mix',
	'single version',
	'single edit',
	'album version',
	'extended mix',
	'extended version',
	'club mix',
	'clean',
	'explicit',
	'special edition',
	'special version',
	'bonus track',
	'bonus tracks',
	'commentary',
	'original mix',
	'original version',
]
const versionRegex = new RegExp(
	`[\\(\\[\\-\\u2010-\\u2015\\u2212]?\\s*(${versionKeywords.join('|')})\\s*[\\)\\]\\-\\u2010-\\u2015\\u2212]?`,
	'i'
)

function stripTitlePunctuation(title: string) {
	return title
		.replace(/[^a-z0-9\s]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
}

function normalizeArtists(names: string) {
	return new Set(
		names
			.split(',')
			.map((name) =>
				name
					.trim()
					.toLowerCase()
					.replace(/[.&]/g, '')
					.replace(/\s+/g, ' ')
					.trim()
			)
	)
}

export function describeTrack(track: DeduplicationTrack, isrc: string | null) {
	const title = firstNonempty(track.songTitle, track.name) ?? 'Unknown Title'
	const lowerTitle = title.trim().toLowerCase()
	const foldedTitle = title
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036F]/g, '')
	const artist = firstNonempty(track.allArtists, track.artistName)
	const cleanTitle = stripTitlePunctuation(
		foldedTitle.replace(versionRegex, '')
	)
	return {
		lowerTitle,
		baseTitle: lowerTitle.split(/[-([/]/)[0].trim(),
		cleanTitle: cleanTitle ? cleanTitle : stripTitlePunctuation(foldedTitle),
		normalizedTitle: getNormalizedTitle(title),
		tokens: title
			.toLowerCase()
			.replace(/[^\p{L}\p{N}\s]/gu, ' ')
			.split(/\s+/)
			.filter(Boolean),
		artists: artist ? normalizeArtists(artist) : new Set<string>(),
		duration:
			firstNonempty(
				track.durationMs,
				track.durationMilis,
				track.track?.duration_ms
			) ?? 0,
		hasVersionKeyword: versionRegex.test(title),
		isrc,
	}
}

type TrackMatchData = ReturnType<typeof describeTrack>
type PlayCount = DeduplicationTrack['playCount']

function hasPlayCount(count: PlayCount) {
	return count !== 'N/A' && count !== 0 && count != null
}

function haveSharedArtist(a: ReadonlySet<string>, b: ReadonlySet<string>) {
	for (const artist of a) {
		if (b.has(artist)) return true
	}
	return false
}

function editDistance(a: string, b: string) {
	if (a === b) return 0
	if (a.length === 0) return b.length
	if (b.length === 0) return a.length

	const previous = Array.from({ length: b.length + 1 }, (_, index) => index)
	const current = [...previous]
	for (let i = 0; i < a.length; i++) {
		current[0] = i + 1
		for (let j = 0; j < b.length; j++) {
			const cost = a[i] === b[j] ? 0 : 1
			current[j + 1] = Math.min(
				current[j] + 1,
				previous[j + 1] + 1,
				previous[j] + cost
			)
		}
		for (let j = 0; j <= b.length; j++) previous[j] = current[j]
	}
	return previous[b.length]
}

export function matchesByTitle(
	candidate: TrackMatchData,
	existing: TrackMatchData,
	candidatePlays: PlayCount,
	existingPlays: PlayCount
) {
	if (!haveSharedArtist(candidate.artists, existing.artists)) return false

	const closeDuration =
		Math.abs(candidate.duration - existing.duration) <=
		MATCH_DURATION_TOLERANCE_MS
	const sameBase =
		candidate.baseTitle === existing.baseTitle && candidate.baseTitle.length > 2
	if (!hasPlayCount(candidatePlays) || !hasPlayCount(existingPlays)) {
		return (
			closeDuration &&
			(candidate.normalizedTitle === existing.normalizedTitle || sameBase)
		)
	}

	if (Number(candidatePlays) !== Number(existingPlays)) return false
	const { cleanTitle: a } = candidate
	const { cleanTitle: b } = existing
	if (
		candidate.lowerTitle === existing.lowerTitle ||
		((candidate.hasVersionKeyword || existing.hasVersionKeyword) && a === b)
	) {
		return true
	}
	if (!closeDuration) return false

	return (
		a === b ||
		(b.length > 3 && a.includes(b)) ||
		(a.length > 3 && b.includes(a)) ||
		sameBase ||
		editDistance(a, b) <= 3 ||
		(candidate.baseTitle.length > 3 &&
			editDistance(candidate.baseTitle, existing.baseTitle) <= 1)
	)
}

export function matchesByIsrc(
	candidate: TrackMatchData,
	existing: TrackMatchData,
	candidatePlays: PlayCount,
	existingPlays: PlayCount
) {
	if (
		Math.abs(candidate.duration - existing.duration) >
		MATCH_DURATION_TOLERANCE_MS
	) {
		return false
	}
	if (hasPlayCount(candidatePlays) && hasPlayCount(existingPlays)) {
		return Number(candidatePlays) === Number(existingPlays)
	}
	return true
}

function getRemixer(title: string) {
	const match = /[([-]\s*([^)\]]*remix[^)\]]*)/i.exec(title)
	return match ? match[1].replace(/remix/i, '').trim() : ''
}

export function matchesPerformanceVersion(
	a: DeduplicationTrack,
	b: DeduplicationTrack
) {
	const titleA = (firstNonempty(a.songTitle, a.name) ?? '').toLowerCase()
	const titleB = (firstNonempty(b.songTitle, b.name) ?? '').toLowerCase()
	if (
		performanceKeywords.some(
			(regex) => regex.test(titleA) !== regex.test(titleB)
		)
	) {
		return false
	}

	const sequenceRegex = /\b(part|pt|vol|volume)\s*(\d+[a-z]?|[a-z])\b/i
	if (sequenceRegex.exec(titleA)?.[0] !== sequenceRegex.exec(titleB)?.[0]) {
		return false
	}

	if (titleA.includes('remix') && titleB.includes('remix')) {
		const remixerA = getRemixer(titleA)
		const remixerB = getRemixer(titleB)
		if (
			remixerA &&
			remixerB &&
			!remixerA.includes(remixerB) &&
			!remixerB.includes(remixerA)
		) {
			return false
		}
	}
	return true
}
