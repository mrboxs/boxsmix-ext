import { getTrackDurationMs, getTrackTitle } from '../track-details.ts'
import { firstNonempty } from '../track-format.ts'
import type { AuditTrack } from './types.ts'

type CleanTitle = (title: string) => string

export function getBigramDiceSimilarity(str1: string, str2: string) {
	const s1 = str1.replace(/\s+/g, '').toLowerCase()
	const s2 = str2.replace(/\s+/g, '').toLowerCase()
	if (s1 === s2) return 1.0
	if (s1.length < 2 || s2.length < 2) return 0.0
	const bgMap = new Map<string, number>()
	for (let i = 0; i < s1.length - 1; i++) {
		const bg = s1.substring(i, i + 2)
		bgMap.set(bg, (bgMap.get(bg) ?? 0) + 1)
	}
	let intersection = 0
	for (let i = 0; i < s2.length - 1; i++) {
		const bg = s2.substring(i, i + 2)
		const count = bgMap.get(bg) ?? 0
		if (count > 0) {
			bgMap.set(bg, count - 1)
			intersection++
		}
	}
	return (2 * intersection) / (s1.length + s2.length - 2)
}

export function getRootTitle(rawTitle: string, getCleanTitle: CleanTitle) {
	if (!rawTitle) return ''
	let stripped = rawTitle
		.replace(/\(.*?\)|\[.*?\]/g, '')
		.replace(/[-—–].*$/g, '')
		.trim()
	if (stripped.length < 2) stripped = rawTitle
	return getCleanTitle(stripped)
}

export function getTrackArtistInfo(track: AuditTrack) {
	const norm = (str: string) =>
		str
			.toLowerCase()
			.normalize('NFD')
			.replace(/[\u0300-\u036F]/g, '')
			.replace(/['’ʼ]/g, '')
			.replace(/[^a-z0-9\s]/g, '')
			.replace(/\s+/g, ' ')
			.trim()

	let primaryRaw =
		firstNonempty(
			track.artists?.[0]?.name,
			track.track?.artists?.[0]?.name,
			track.artistName,
			track.allArtists?.split(/[,;]/)[0]
		) ?? ''
	if (primaryRaw.includes(';')) primaryRaw = primaryRaw.split(';')[0].trim()
	if (primaryRaw.includes(',')) primaryRaw = primaryRaw.split(',')[0].trim()
	const primary = norm(primaryRaw)
	const primaryId =
		firstNonempty(
			track.artistUris?.[0]?.split(':')[2],
			track.artists?.[0]?.id,
			track.artists?.[0]?.uri?.split(':')[2],
			track.track?.artists?.[0]?.id,
			track.track?.artists?.[0]?.uri?.split(':')[2]
		) ?? primary

	const artistSet = new Set<string>()
	const idSet = new Set<string>()

	if (primary) artistSet.add(primary)
	if (primaryId) idSet.add(primaryId)

	const rawArtistsList = track.artists ?? track.track?.artists ?? []
	if (rawArtistsList.length > 0) {
		rawArtistsList.forEach((a) => {
			if (a.name) {
				a.name.split(';').forEach((subName) => {
					const cName = norm(subName)
					if (cName) artistSet.add(cName)
				})
			}
			const aId = firstNonempty(a.id, a.uri?.split(':')[2])
			if (aId) idSet.add(aId)
		})
	}

	if (track.allArtists) {
		track.allArtists.split(/[,;]/).forEach((a) => {
			const cleaned = norm(a)
			if (cleaned) artistSet.add(cleaned)
		})
	}

	const rawTitle = getTrackTitle(track)
	const featMatch =
		/(?:\(|\[|-\s*)\s*(?:feat\.?|ft\.?|featuring|with)\s+([^()[\]-]+)[)\]]?/i.exec(
			rawTitle
		)
	if (featMatch?.[1]) {
		featMatch[1].split(/[,&+/]|\band\b/i).forEach((featName) => {
			const cleaned = norm(featName)
			if (cleaned && cleaned.length > 1) artistSet.add(cleaned)
		})
	}

	return { primary, primaryId, artistSet, idSet }
}

export function calculatePossibleDuplicateScore(
	keeper: AuditTrack,
	candidate: AuditTrack,
	getCleanTitle: CleanTitle
) {
	const rawK = getTrackTitle(keeper)
	const rawC = getTrackTitle(candidate)
	const cleanK = getCleanTitle(rawK)
	const cleanC = getCleanTitle(rawC)
	const rootK = getRootTitle(rawK, getCleanTitle)
	const rootC = getRootTitle(rawC, getCleanTitle)

	const durK = getTrackDurationMs(keeper)
	const durC = getTrackDurationMs(candidate)
	const durDiffMs = Math.abs(durC - durK)
	const durDiffSec = Math.round(durDiffMs / 1000)

	let titleScore = 10
	if (cleanK && cleanC && cleanK === cleanC) {
		titleScore = 45
	} else if (rootK && rootC && rootK === rootC) {
		titleScore = 40
	} else {
		const dice = getBigramDiceSimilarity(cleanK, cleanC)
		if (dice >= 0.85) titleScore = 32
		else if (dice >= 0.7) titleScore = 22
	}

	let durScore = 0
	if (durDiffSec <= 2) durScore = 40
	else if (durDiffSec <= 5) durScore = 30
	else if (durDiffSec <= 12) durScore = 18
	else if (durDiffSec <= 30) durScore = 8

	const VERSION_TAGS = [
		{ pattern: /\b(acapella|a\s*cappella)\b/i, label: 'Acapella' },
		{ pattern: /\b(instrumental)\b/i, label: 'Instrumental' },
		{ pattern: /\b(acoustic|stripped)\b/i, label: 'Acoustic' },
		{ pattern: /\b(sing[\s-]along)\b/i, label: 'Sing-Along' },
		{ pattern: /\b(sped\s*up|speed\s*up)\b/i, label: 'Sped Up' },
		{
			pattern: /\b(slowed(\s*[+&]\s*reverb)?|slowed\s*down)\b/i,
			label: 'Slowed',
		},
		{ pattern: /\b(remix|mashup)\b/i, label: 'Remix' },
		{
			pattern:
				/(?:[([\-—–\u2010-\u2015\u2212]\s*.*?\blive\b|\blive\s+(at|in|from|on)\b)/i,
			label: 'Live',
		},
		{ pattern: /\b(karaoke)\b/i, label: 'Karaoke' },
		{ pattern: /\b(demo)\b/i, label: 'Demo' },
		{ pattern: /\b(vocals?)\b/i, label: 'Vocal' },
		{ pattern: /\b(orchestral|symphonic)\b/i, label: 'Orchestral' },
		{ pattern: /\b(piano\s*(version|mix)?)\b/i, label: 'Piano' },
		{ pattern: /\b(extended(\s*(mix|version))?)\b/i, label: 'Extended' },
	]

	const getVersionTag = (str: string) => {
		const match = VERSION_TAGS.find((v) => v.pattern.test(str))
		return match ? match.label : null
	}

	const kTag = getVersionTag(rawK)
	const cTag = getVersionTag(rawC)

	let versionPenalty = 15
	let versionLabel = ''
	if (cTag && (!kTag || cTag !== kTag)) {
		versionPenalty = -25
		versionLabel = cTag
	} else if (!cTag && kTag) {
		versionPenalty = -25
	}

	const isrcK = firstNonempty(keeper.isrc, keeper.track?.external_ids?.isrc)
	const isrcC = firstNonempty(
		candidate.isrc,
		candidate.track?.external_ids?.isrc
	)
	let isrcBonus = 0
	if (isrcK && isrcC && isrcK === isrcC) {
		isrcBonus = 10
	}

	const kPlays =
		keeper.playCount !== 'N/A' && keeper.playCount != null
			? Number(keeper.playCount)
			: null
	const cPlays =
		candidate.playCount !== 'N/A' && candidate.playCount != null
			? Number(candidate.playCount)
			: null
	const playCountBonus =
		kPlays !== null && cPlays !== null && kPlays === cPlays && kPlays > 0
			? 40
			: 0

	const totalScore = Math.max(
		10,
		Math.min(
			99,
			titleScore + durScore + versionPenalty + isrcBonus + playCountBonus
		)
	)

	let reason = ''
	if (versionLabel) {
		reason = versionLabel.replace(/\s+version$/i, '')
	} else {
		const kType = (
			firstNonempty(
				keeper.albumType,
				keeper.album_type,
				keeper.track?.album?.album_type
			) ?? ''
		).toLowerCase()
		const cType = (
			firstNonempty(
				candidate.albumType,
				candidate.album_type,
				candidate.track?.album?.album_type
			) ?? ''
		).toLowerCase()
		const cIsComp =
			cType === 'compilation' ||
			cType === 'appears_on' ||
			Boolean(candidate._isAppearsOn) ||
			(candidate.allArtists ?? '').toLowerCase().includes('various artists')
		const kIsComp =
			kType === 'compilation' ||
			kType === 'appears_on' ||
			Boolean(keeper._isAppearsOn) ||
			(keeper.allArtists ?? '').toLowerCase().includes('various artists')
		if (cIsComp && !kIsComp) {
			reason = 'Compilation'
		} else {
			const kInfo = getTrackArtistInfo(keeper)
			const cInfo = getTrackArtistInfo(candidate)
			const isSamePrimary =
				(kInfo.primaryId &&
					cInfo.primaryId &&
					kInfo.primaryId === cInfo.primaryId) ||
				(kInfo.primary && kInfo.primary === cInfo.primary)
			if (!isSamePrimary) {
				const primaryKInC =
					(kInfo.primaryId && cInfo.idSet.has(kInfo.primaryId)) ||
					(kInfo.primary && cInfo.artistSet.has(kInfo.primary))
				const primaryCInK =
					(cInfo.primaryId && kInfo.idSet.has(cInfo.primaryId)) ||
					(cInfo.primary && kInfo.artistSet.has(cInfo.primary))
				if (primaryKInC && primaryCInK) {
					reason = 'Swapped Artists'
				} else if (primaryKInC || primaryCInK) {
					reason = 'Shared Artist'
				}
			}
		}
	}

	return { score: totalScore, reason }
}

export function calculateConfidentSuspicionScore(
	keeper: AuditTrack,
	candidate: AuditTrack,
	getCleanTitle: CleanTitle
) {
	if (candidate.uri && keeper.uri && candidate.uri === keeper.uri) return -1000

	const isrcK = firstNonempty(keeper.isrc, keeper.track?.external_ids?.isrc)
	const isrcC = firstNonempty(
		candidate.isrc,
		candidate.track?.external_ids?.isrc
	)
	const hasBothIsrc = Boolean(isrcK && isrcC)
	const isIsrcDiff = hasBothIsrc && isrcK !== isrcC

	let score = 0
	if (isIsrcDiff) score += 35
	else if (!hasBothIsrc) score += 10

	const durK = getTrackDurationMs(keeper)
	const durC = getTrackDurationMs(candidate)
	const durDiffSec =
		durK > 0 && durC > 0 ? Math.round(Math.abs(durC - durK) / 1000) : 0
	if (durDiffSec > 3) score += 25
	else if (durDiffSec > 1) score += 15
	else if (durDiffSec > 0) score += 5

	const rawK = getTrackTitle(keeper)
	const rawC = getTrackTitle(candidate)
	const featRegex =
		/(?:[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)[)\]]|-\s*(?:feat\.?|ft\.?|featuring|with)\s+(.*?)(?:\s+-\s+|$))/i
	const matchK = featRegex.exec(rawK)
	const matchC = featRegex.exec(rawC)
	const infoK = getTrackArtistInfo(keeper)
	const infoC = getTrackArtistInfo(candidate)

	const stripThe = (s: string) => s.replace(/^the\s+/, '')
	const norm = (str: string) =>
		str
			.toLowerCase()
			.normalize('NFD')
			.replace(/[\u0300-\u036F]/g, '')
			.replace(/['’ʼ]/g, '')
			.replace(/[^a-z0-9\s]/g, '')
			.replace(/\s+/g, ' ')
			.trim()
	const hasArtist = (set: ReadonlySet<string>, name: string) =>
		set.has(name) || [...set].some((a) => stripThe(a) === stripThe(name))

	const hasForeignFeat = (
		match: RegExpMatchArray | null,
		otherInfo: ReturnType<typeof getTrackArtistInfo>
	) => {
		const featStr = firstNonempty(match?.[1], match?.[2])
		if (!featStr) return false
		const names = featStr
			.split(/[,&+/]|\band\b/i)
			.map(norm)
			.filter((s) => s.length > 1)
		return names.some((n) => !hasArtist(otherInfo.artistSet, n))
	}

	const isTitleFeatAsymmetric =
		hasForeignFeat(matchC, infoK) || hasForeignFeat(matchK, infoC)

	if (isTitleFeatAsymmetric) {
		score += isIsrcDiff ? 45 : 25
	} else {
		const isMetaDiff =
			stripThe(infoK.primary) !== stripThe(infoC.primary) ||
			[...infoC.artistSet].some((a) => !hasArtist(infoK.artistSet, a)) ||
			[...infoK.artistSet].some((a) => !hasArtist(infoC.artistSet, a))
		if (isMetaDiff) score += 15
	}

	const cleanK = getCleanTitle(rawK)
	const cleanC = getCleanTitle(rawC)
	if (rawK.toLowerCase().trim() !== rawC.toLowerCase().trim()) {
		score += cleanK === cleanC ? 10 : 15
	}

	return Math.max(0, score)
}
