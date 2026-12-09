import { getTrackDurationMs, getTrackTitle } from '../track-details.ts'
import type { TrackIsrcMetadata } from '../track-details.ts'
import { firstNonempty } from '../track-format.ts'
import type { AuditDuplicateDependencies } from './dependencies.ts'
import {
	calculatePossibleDuplicateScore,
	getBigramDiceSimilarity,
	getRootTitle,
	getTrackArtistInfo,
} from './duplicate-scores.ts'
import type {
	AuditSourceKind,
	AuditTrack,
	DuplicateFamily,
	DuplicateTrack,
} from './types.ts'

function addToBucket<Key, Value>(
	buckets: Map<Key, Array<Value>>,
	key: Key,
	value: Value
) {
	const bucket = buckets.get(key)
	if (bucket) bucket.push(value)
	else buckets.set(key, [value])
}

function syncIsrc(track: AuditTrack, cached?: TrackIsrcMetadata) {
	track.isrc =
		firstNonempty(
			track.isrc,
			track.track?.external_ids?.isrc,
			cached?.external_ids?.isrc
		) ?? null
	if (track.isrc && track.track) {
		track.track.external_ids = { ...track.track.external_ids, isrc: track.isrc }
	}
}

type TrackMatchMetadata = {
	clean: string
	root: string
	base: string
	dur: number
	artInfo: ReturnType<typeof getTrackArtistInfo>
}

function popularitySkipIds(
	tracksChecked: Array<DuplicateTrack>,
	getCleanTitle: AuditDuplicateDependencies['getCleanTitle']
) {
	const collidingIds = new Set<string>()
	const uriBuckets = new Map<string, Array<DuplicateTrack>>()
	const isrcBuckets = new Map<string, Array<DuplicateTrack>>()
	const playBuckets = new Map<number, Array<DuplicateTrack>>()
	const artistBuckets = new Map<string, Array<DuplicateTrack>>()
	const titleBuckets = new Map<string, Array<DuplicateTrack>>()
	const trackMetaCache = new Map<DuplicateTrack, TrackMatchMetadata>()

	for (const t of tracksChecked) {
		syncIsrc(t)

		const uri = t.uri
		if (uri) {
			addToBucket(uriBuckets, uri, t)
		}

		if (t.isrc) {
			addToBucket(isrcBuckets, t.isrc, t)
		}

		const pc = t.playCount
		if (pc !== 'N/A' && pc != null && Number(pc) > 0) {
			const numPc = Number(pc)
			addToBucket(playBuckets, numPc, t)
		}

		const rawTitle = getTrackTitle(t)
		const clean = getCleanTitle(rawTitle)
		const root = getRootTitle(rawTitle, getCleanTitle)
		const base = rawTitle
			.split(/[-([/\u2010-\u2015\u2212]/)[0]
			.trim()
			.toLowerCase()
		const dur = getTrackDurationMs(t)
		const artInfo = getTrackArtistInfo(t)

		trackMetaCache.set(t, { clean, root, base, dur, artInfo })

		if (clean) {
			addToBucket(titleBuckets, clean, t)
		}
		if (root && root !== clean) {
			addToBucket(titleBuckets, root, t)
		}
		if (base && base.length > 2 && base !== clean && base !== root) {
			addToBucket(titleBuckets, base, t)
		}

		const primaryArt =
			artInfo.primary || (t.artistName ?? '').toLowerCase().trim() || 'unknown'
		addToBucket(artistBuckets, primaryArt, t)
	}

	for (const group of uriBuckets.values()) {
		if (group.length > 1) {
			group.forEach((t) => {
				const id = firstNonempty(t.trackId, t.uri.split(':')[2])
				if (id) collidingIds.add(id)
			})
		}
	}

	for (const group of isrcBuckets.values()) {
		if (group.length > 1) {
			group.forEach((t) => {
				const id = firstNonempty(t.trackId, t.uri.split(':')[2])
				if (id) collidingIds.add(id)
			})
		}
	}

	for (const group of playBuckets.values()) {
		if (group.length > 1) {
			for (let i = 0; i < group.length; i++) {
				const a = group[i]
				const metaA = trackMetaCache.get(a)!
				for (let j = i + 1; j < group.length; j++) {
					const b = group[j]
					const metaB = trackMetaCache.get(b)!
					if (Math.abs(metaA.dur - metaB.dur) <= 3500) {
						const idA = firstNonempty(a.trackId, a.uri.split(':')[2])
						const idB = firstNonempty(b.trackId, b.uri.split(':')[2])
						if (idA) collidingIds.add(idA)
						if (idB) collidingIds.add(idB)
					}
				}
			}
		}
	}

	for (const group of artistBuckets.values()) {
		if (group.length > 1) {
			for (let i = 0; i < group.length; i++) {
				const a = group[i]
				const metaA = trackMetaCache.get(a)!
				if (!metaA.clean) continue

				for (let j = i + 1; j < group.length; j++) {
					const b = group[j]
					const metaB = trackMetaCache.get(b)!
					if (!metaB.clean) continue

					const isExactMatch = metaA.clean === metaB.clean
					const isRootMatch =
						metaA.root && metaB.root && metaA.root === metaB.root
					const isBaseMatch =
						metaA.base &&
						metaB.base &&
						metaA.base === metaB.base &&
						metaA.base.length > 2

					if (
						isExactMatch ||
						isRootMatch ||
						isBaseMatch ||
						getBigramDiceSimilarity(metaA.clean, metaB.clean) >= 0.7
					) {
						const idA = firstNonempty(a.trackId, a.uri.split(':')[2])
						const idB = firstNonempty(b.trackId, b.uri.split(':')[2])
						if (idA) collidingIds.add(idA)
						if (idB) collidingIds.add(idB)
					}
				}
			}
		}
	}

	for (const group of titleBuckets.values()) {
		if (group.length > 1) {
			for (let i = 0; i < group.length; i++) {
				const a = group[i]
				const infoA = trackMetaCache.get(a)!.artInfo
				for (let j = i + 1; j < group.length; j++) {
					const b = group[j]
					const infoB = trackMetaCache.get(b)!.artInfo
					const primaryAInB =
						(infoA.primaryId && infoB.idSet.has(infoA.primaryId)) ||
						(infoA.primary && infoB.artistSet.has(infoA.primary))
					const primaryBInA =
						(infoB.primaryId && infoA.idSet.has(infoB.primaryId)) ||
						(infoB.primary && infoA.artistSet.has(infoB.primary))
					const hasArtistOverlap =
						primaryAInB ||
						primaryBInA ||
						[...infoA.artistSet].some((art) => infoB.artistSet.has(art))
					if (hasArtistOverlap) {
						const idA = firstNonempty(a.trackId, a.uri.split(':')[2])
						const idB = firstNonempty(b.trackId, b.uri.split(':')[2])
						if (idA) collidingIds.add(idA)
						if (idB) collidingIds.add(idB)
					}
				}
			}
		}
	}

	const skipNetworkForIds = new Set<string>()
	for (const t of tracksChecked) {
		const id = firstNonempty(t.trackId, t.uri.split(':')[2])
		if (id && !collidingIds.has(id)) {
			skipNetworkForIds.add(id)
		}
	}

	return skipNetworkForIds
}

function groupDuplicateFamilies(
	unique: Array<DuplicateTrack>,
	removed: Array<DuplicateTrack>,
	{
		getCleanTitle,
		compareKeepers,
	}: Pick<AuditDuplicateDependencies, 'getCleanTitle' | 'compareKeepers'>
) {
	const familiesMap = new Map<string, DuplicateFamily>()
	const trackToFamilyMap = new Map<string, DuplicateFamily>()

	const uniqueUriMap = new Map<string, DuplicateTrack>()
	unique.forEach((t) => {
		if (!uniqueUriMap.has(t.uri)) uniqueUriMap.set(t.uri, t)
	})

	const addConfidentDuplicate = (
		keeper: DuplicateTrack,
		dupTrack: DuplicateTrack
	) => {
		const familyKey = keeper._instanceId
		let family = familiesMap.get(familyKey)
		if (!family) {
			family = {
				familyId: familyKey,
				keeper: keeper,
				confidentDuplicates: [],
				possibleDuplicates: [],
			}
			familiesMap.set(familyKey, family)
			trackToFamilyMap.set(keeper._instanceId, family)
		}
		family.confidentDuplicates.push(dupTrack)
		trackToFamilyMap.set(dupTrack._instanceId, family)
	}

	for (const dupTrack of removed) {
		const keeper = dupTrack._keptTrack ?? uniqueUriMap.get(dupTrack.uri)
		if (keeper) addConfidentDuplicate(keeper, dupTrack)
	}

	const possibleKeepers = unique.filter((track) => {
		if (!track.uri.startsWith('spotify:local:')) return true
		const keeper = uniqueUriMap.get(track.uri)
		if (!keeper || keeper === track) return true
		addConfidentDuplicate(keeper, track)
		return false
	})

	const genericStructuralTitles = new Set([
		'intro',
		'outro',
		'interlude',
		'prelude',
		'skit',
	])
	const artistBuckets = new Map<string, Array<DuplicateTrack>>()

	possibleKeepers.forEach((uTrack) => {
		const artistKey =
			getTrackArtistInfo(uTrack).primary ||
			(uTrack.artistName ?? '').toLowerCase().trim() ||
			'unknown'
		addToBucket(artistBuckets, artistKey, uTrack)
	})

	const linkDuplicatePair = (
		trackA: DuplicateTrack,
		trackB: DuplicateTrack
	) => {
		const familyA = trackToFamilyMap.get(trackA._instanceId)
		const familyB = trackToFamilyMap.get(trackB._instanceId)

		if (familyA && familyB) {
			return
		}

		let targetFamily = familyA ?? familyB
		let targetCandidate = familyA ? trackB : trackA

		if (!targetFamily) {
			const comp = compareKeepers(trackA, trackB)
			const keeper = comp <= 0 ? trackA : trackB
			targetCandidate = comp <= 0 ? trackB : trackA

			targetFamily = {
				familyId: keeper._instanceId,
				keeper: keeper,
				confidentDuplicates: [],
				possibleDuplicates: [],
			}
			familiesMap.set(targetFamily.familyId, targetFamily)
			trackToFamilyMap.set(keeper._instanceId, targetFamily)
		} else if (
			targetFamily.confidentDuplicates.length === 0 &&
			compareKeepers(targetCandidate, targetFamily.keeper) < 0
		) {
			const oldKeeper = targetFamily.keeper
			familiesMap.delete(oldKeeper._instanceId)
			targetFamily.keeper = targetCandidate
			targetFamily.familyId = targetCandidate._instanceId
			familiesMap.set(targetFamily.familyId, targetFamily)
			trackToFamilyMap.set(targetFamily.familyId, targetFamily)
			targetCandidate = oldKeeper

			for (const pd of targetFamily.possibleDuplicates) {
				const scoreObj = calculatePossibleDuplicateScore(
					targetFamily.keeper,
					pd,
					getCleanTitle
				)
				pd._possibleScore = scoreObj.score
				pd._possibleReason = scoreObj.reason
			}
		}

		if (targetCandidate._instanceId === targetFamily.keeper._instanceId) return

		if (
			!targetFamily.confidentDuplicates.some(
				(cd) => cd._instanceId === targetCandidate._instanceId
			) &&
			!targetFamily.possibleDuplicates.some(
				(pd) => pd._instanceId === targetCandidate._instanceId
			)
		) {
			const scoreObj = calculatePossibleDuplicateScore(
				targetFamily.keeper,
				targetCandidate,
				getCleanTitle
			)
			targetCandidate._possibleScore = scoreObj.score
			targetCandidate._possibleReason = scoreObj.reason
			targetFamily.possibleDuplicates.push(targetCandidate)
			trackToFamilyMap.set(targetCandidate._instanceId, targetFamily)
		}
	}

	artistBuckets.forEach((artistTracks) => {
		if (artistTracks.length < 2) return

		for (let a = 0; a < artistTracks.length; a++) {
			const trackA = artistTracks[a]
			const rawA = getTrackTitle(trackA)
			const cleanA = getCleanTitle(rawA)
			const rootA = getRootTitle(rawA, getCleanTitle)
			if (!cleanA) continue

			for (let b = a + 1; b < artistTracks.length; b++) {
				const trackB = artistTracks[b]
				const rawB = getTrackTitle(trackB)
				const cleanB = getCleanTitle(rawB)
				const rootB = getRootTitle(rawB, getCleanTitle)
				if (!cleanB) continue

				let isMatch = false
				if (cleanA === cleanB) {
					isMatch = true
				} else if (rootA && rootB && rootA === rootB) {
					isMatch = true
				} else if (getBigramDiceSimilarity(cleanA, cleanB) >= 0.7) {
					isMatch = true
				}

				if (!isMatch) continue

				if (genericStructuralTitles.has(rootA || cleanA)) {
					const albumA = (
						firstNonempty(trackA.albumName, trackA.album?.name) ?? ''
					).toLowerCase()
					const albumB = (
						firstNonempty(trackB.albumName, trackB.album?.name) ?? ''
					).toLowerCase()
					const durDiff = Math.abs(
						(trackA.durationMs ?? 0) - (trackB.durationMs ?? 0)
					)
					if (albumA !== albumB && durDiff > 10000) continue
				}

				linkDuplicatePair(trackA, trackB)
			}
		}
	})

	const titleBuckets = new Map<string, Array<DuplicateTrack>>()
	const isrcBuckets = new Map<string, Array<DuplicateTrack>>()

	possibleKeepers.forEach((uTrack) => {
		const raw = getTrackTitle(uTrack)
		const root = getRootTitle(raw, getCleanTitle)
		const clean = getCleanTitle(raw)
		const titleKeys = new Set<string>()
		if (root) titleKeys.add(root)
		if (clean) titleKeys.add(clean)
		titleKeys.forEach((k) => {
			addToBucket(titleBuckets, k, uTrack)
		})
		const isrc = firstNonempty(uTrack.isrc, uTrack.track?.external_ids?.isrc)
		if (isrc) {
			addToBucket(isrcBuckets, isrc, uTrack)
		}
	})

	isrcBuckets.forEach((isrcTracks) => {
		if (isrcTracks.length < 2) return
		for (let a = 0; a < isrcTracks.length; a++) {
			const trackA = isrcTracks[a]
			for (let b = a + 1; b < isrcTracks.length; b++) {
				linkDuplicatePair(trackA, isrcTracks[b])
			}
		}
	})

	titleBuckets.forEach((bucketTracks, rootTitleKey) => {
		if (bucketTracks.length < 2) return
		const isGeneric = genericStructuralTitles.has(rootTitleKey)

		for (let a = 0; a < bucketTracks.length; a++) {
			const trackA = bucketTracks[a]
			const infoA = getTrackArtistInfo(trackA)

			for (let b = a + 1; b < bucketTracks.length; b++) {
				const trackB = bucketTracks[b]
				const infoB = getTrackArtistInfo(trackB)
				const isSamePrimary =
					(infoA.primaryId &&
						infoB.primaryId &&
						infoA.primaryId === infoB.primaryId) ||
					(infoA.primary && infoA.primary === infoB.primary)
				if (isSamePrimary) continue

				const isrcA = firstNonempty(
					trackA.isrc,
					trackA.track?.external_ids?.isrc
				)
				const isrcB = firstNonempty(
					trackB.isrc,
					trackB.track?.external_ids?.isrc
				)
				const hasSameIsrc = isrcA && isrcB && isrcA === isrcB

				const pcA =
					trackA.playCount !== 'N/A' && trackA.playCount != null
						? Number(trackA.playCount)
						: null
				const pcB =
					trackB.playCount !== 'N/A' && trackB.playCount != null
						? Number(trackB.playCount)
						: null
				const hasSamePlays =
					pcA !== null && pcB !== null && pcA === pcB && pcA > 0

				if (isGeneric && !hasSameIsrc && !hasSamePlays) continue

				const primaryAInB =
					(infoA.primaryId && infoB.idSet.has(infoA.primaryId)) ||
					(infoA.primary && infoB.artistSet.has(infoA.primary))
				const primaryBInA =
					(infoB.primaryId && infoA.idSet.has(infoB.primaryId)) ||
					(infoB.primary && infoA.artistSet.has(infoB.primary))

				const durA = getTrackDurationMs(trackA)
				const durB = getTrackDurationMs(trackB)
				const durDiffSec = Math.abs(durA - durB) / 1000

				const isSwapped = primaryAInB && primaryBInA
				const isOneWay = primaryAInB || primaryBInA

				let shouldLink = false
				if (hasSameIsrc) {
					shouldLink = true
				} else if (hasSamePlays && isOneWay) {
					shouldLink = true
				} else if (isSwapped) {
					shouldLink = true
				} else if (isOneWay && durDiffSec <= 3.5) {
					shouldLink = true
				}

				if (shouldLink) {
					linkDuplicatePair(trackA, trackB)
				}
			}
		}
	})

	familiesMap.forEach((f) => {
		f._maxPossibleScore =
			f.possibleDuplicates.length > 0
				? Math.max(
						0,
						...f.possibleDuplicates.map((pd) => pd._possibleScore ?? 0)
					)
				: 0
		f.possibleDuplicates.sort(
			(a, b) => (b._possibleScore ?? 0) - (a._possibleScore ?? 0)
		)
	})

	return Array.from(familiesMap.values())
}

export async function findDuplicates(
	tracks: Array<AuditTrack>,
	kind: AuditSourceKind,
	metadata: AuditDuplicateDependencies,
	setProgress: (label: string) => void
) {
	// Keep each occurrence distinct through enrichment and leave shared source rows untouched.
	let allTracks: Array<DuplicateTrack> = tracks.map((track, index) => ({
		...track,
		...(track.track && {
			track: {
				...track.track,
				...(track.track.album && { album: { ...track.track.album } }),
				...(track.track.external_ids && {
					external_ids: { ...track.track.external_ids },
				}),
			},
		}),
		_instanceId:
			firstNonempty(track.uid) ??
			'inst_' + index + '_' + (firstNonempty(track.uri, track.id) ?? ''),
	}))

	if (kind !== 'local-files') {
		setProgress('Plays...')
		allTracks = await metadata.enrichTracksWithPlayCounts(allTracks, (p) =>
			setProgress('Plays ' + Math.floor(p) + '%')
		)
		setProgress('Checking...')
		allTracks = await metadata.refreshTrackAlbumInfo(allTracks, (p) =>
			setProgress(Math.floor(p) + '%')
		)
		const skipNetworkForIds = popularitySkipIds(
			allTracks,
			metadata.getCleanTitle
		)
		setProgress('Popularity...')
		allTracks = await metadata.fetchPopularity(
			allTracks,
			(p) => setProgress('Pop ' + Math.floor(p) + '%'),
			skipNetworkForIds
		)
	}

	setProgress('Dedup...')
	const { unique, removed } = await metadata.deduplicate(
		allTracks,
		kind === 'artist',
		(p) => setProgress('Dedup ' + p + '%')
	)
	const ids = allTracks.flatMap(({ uri }) => {
		const id = uri.startsWith('spotify:local:') ? undefined : uri.split(':')[2]
		return id ? [id] : []
	})
	const cached = await metadata.getCachedTrackMetadata(ids)
	for (const track of allTracks) {
		const id = track.uri.startsWith('spotify:local:')
			? undefined
			: track.uri.split(':')[2]
		syncIsrc(track, id ? cached.get(id) : undefined)
	}

	return {
		allTracks,
		families: groupDuplicateFamilies(unique, removed, metadata),
	}
}
