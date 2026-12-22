import { expect, test, vi } from 'vite-plus/test'
import {
	calculateMixStats,
	chooseTransition,
	orderForAutomix,
	orderPlaylist,
	pairKey,
} from '../../src/playlist/playlist-mix.ts'
import {
	loadMixTiming,
	writeTransition,
} from '../../src/playlist/playlist-transitions.ts'
import {
	createPlaylistTools,
	playlistMoves,
} from '../../src/playlist/playlist.ts'
import { registerPhysicalPlaylistMethods } from '../../src/spotify/playlist-host.ts'
import type {
	MixingAPI,
	PlaylistAPI,
	PlaylistRow,
	ReadySpicetify,
} from '../../src/spotify/spicetify.ts'

const source = 'spotify:playlist:source'
const copyUri = 'spotify:playlist:copy'

function makeRow(
	uid: string,
	bpm?: number,
	key?: string,
	speed = 1,
	uri = `spotify:track:${uid}`
): PlaylistRow {
	return {
		uid,
		uri,
		bpm,
		key: { camelotKey: key },
		duration: 180000,
		formatListAttributes: { 'item.speed': String(speed) },
	}
}

const original = [
	makeRow('1', 125, '8B'),
	makeRow('2', 118, '8A', 1.1, 'spotify:track:1'),
	makeRow('3', 120, '8A'),
	makeRow('4', 110),
	makeRow('5', 90, '1A', 1, 'spotify:local:Artist:Album:Name:123'),
	makeRow('6', 100, '1A', 1, 'spotify:episode:6'),
	{ ...makeRow('7', 99, '1A'), isPlayable: false },
]

const uids = (rows: Array<PlaylistRow>) => rows.map(({ uid }) => uid)

test('sorts by displayed BPM and keeps rows with missing data at the end', () => {
	const bpm = orderPlaylist(original, 'bpm')
	const key = orderPlaylist(original, 'key')
	expect(uids(bpm.sortable.map(({ row }) => row))).toEqual(['4', '3', '1', '2'])
	expect(uids(bpm.missing)).toEqual(['5', '6', '7'])
	expect(uids(key.sortable.map(({ row }) => row))).toEqual(['3', '2', '1'])
	expect(uids(key.missing)).toEqual(['4', '5', '6', '7'])
})

function moved(
	current: Array<PlaylistRow>,
	rows: Array<{ uid?: string }>,
	before?: string
) {
	const moving = new Set(rows.map(({ uid }) => uid))
	const ordered = current.filter(({ uid }) => !moving.has(uid))
	const index =
		before === 'start' ? 0 : ordered.findIndex(({ uid }) => uid === before)
	ordered.splice(index, 0, ...current.filter(({ uid }) => moving.has(uid)))
	return ordered
}

test('batched moves preserve row identities, including duplicate track URIs', () => {
	const target = [
		original[4],
		original[1],
		original[6],
		original[2],
		original[0],
		original[5],
		original[3],
	]
	let current = original
	for (const move of playlistMoves(original, target)) {
		current = moved(current, move.rows, move.before.uid)
	}
	expect(current).toEqual(target)
	expect(() =>
		playlistMoves(original, [...target.slice(1), target[1]])
	).toThrow('Playlist rows changed')
})

const candidate = (bars: number, computedScore: number, speedB = 1) => ({
	overlap: {
		startAMs: 140000,
		startBMs: 3000,
		durationMs: bars * 2000,
		durationBars: bars,
		isBeatmatched: true,
		speedB,
	},
	computedScore,
	rankedPresets: [{ preset: { id: bars } }],
})

test('automix considers unrated neighbors and keeps searching after a tempo group empties', async () => {
	const rows = Array.from({ length: 8 }, (_, index) =>
		makeRow(String(index), 120, '8A')
	)
	const fallback = makeRow('last', 160, '2B')
	const { sortable } = orderPlaylist([...rows, fallback], 'key')
	const poor = candidate(4, 1)
	poor.overlap.isBeatmatched = false
	const { ordered } = await orderForAutomix(sortable, 'auto', (pairs) => {
		const rated = pairs.filter(([from]) => from === rows[0])
		expect(rated.map(([, to]) => to)).toEqual(rows.slice(1, 7))
		return Promise.resolve(
			new Map(rated.map((pair) => [pairKey(pair), [poor]]))
		)
	})
	expect(ordered).toEqual([rows[0], rows[7], ...rows.slice(1, 7), fallback])
})

test('prefers high-quality native lengths down to four bars and honors an explicit two bars', () => {
	const ranked = [candidate(8, 3.7), candidate(16, 2.9), candidate(4, 3.5)]
	expect(chooseTransition(ranked, 'auto')).toBe(ranked[0])
	expect(chooseTransition(ranked, 16)).toBe(ranked[0])
	expect(
		chooseTransition([ranked[0], candidate(16, 3.1)], 16)?.overlap.durationBars
	).toBe(16)
	expect(chooseTransition([], 8)).toBeUndefined()
	const two = candidate(2, 4)
	const alternatives = [two, candidate(16, 2.9), candidate(8, 2.9), ranked[2]]
	expect(chooseTransition(alternatives, 16)).toBe(ranked[2])
	expect(chooseTransition(alternatives, 2)).toBe(two)
})

test('filters before ranking, breaks score ties by tempo change, and keeps Spotify order on ties', () => {
	const crossfade = candidate(8, 5)
	crossfade.overlap.isBeatmatched = false
	const first = candidate(8, 3.8, 1.01)
	const ranked = [
		crossfade,
		candidate(16, 4, 1.04),
		candidate(8, 3.8, 0.98),
		first,
		candidate(8, 3.8, 1.01),
		candidate(4, 3.9, 1.02),
	]
	const filters = { beatOnly: true, maxTempo: 2 }
	expect(chooseTransition(ranked, 16, filters)).toBe(first)
	expect(chooseTransition(ranked, 'auto', filters)).toBe(ranked[5])
	expect(chooseTransition(ranked.slice(0, 2), 16, filters)).toBeUndefined()
	expect(chooseTransition([ranked[2]], 8, filters)).toBe(ranked[2])
})

test('harmonic ordering prefers a playable transition when a closer neighbor exceeds the tempo limit', async () => {
	const rows = [120, 121, 122].map((bpm) => makeRow(String(bpm), bpm, '8A'))
	const { sortable } = orderPlaylist(rows, 'key')
	const { ordered } = await orderForAutomix(
		sortable,
		'auto',
		(pairs) =>
			Promise.resolve(
				new Map(
					pairs.map((pair) => [
						pairKey(pair),
						[candidate(8, 4, pair[1] === rows[1] ? 1.04 : 1.01)],
					])
				)
			),
		{ beatOnly: true, maxTempo: 2 }
	)
	expect(ordered).toEqual([rows[0], rows[2], rows[1]])
})

test('accounts for edited and auto timing, delayed entry, and rows without transitions', () => {
	const rows = [makeRow('1'), makeRow('2'), makeRow('3'), makeRow('4')]
	const stats = calculateMixStats(rows, [
		{
			overlap: { startAMs: 140000, startBMs: 5000, durationMs: 16000 },
			custom: true,
		},
		{
			overlap: { startAMs: 150000, startBMs: -2000, durationMs: 8000 },
			custom: false,
		},
		{ custom: false },
	])
	expect(stats).toEqual({
		rawMs: 720000,
		speedDifferenceMs: 0,
		introsMs: 5000,
		outrosMs: 46000,
		overlapMs: 22000,
		mixedMs: 647000,
		custom: 1,
		total: 3,
	})
	expect(calculateMixStats([makeRow('1', 120, '8A', 1.2)], []).mixedMs).toBe(
		150000
	)
})

test('requests the effective native transition with row IDs and speeds', async () => {
	const getCustomTransitionForTrackPair = vi.fn(() =>
		Promise.resolve({ preset: { id: 1 } })
	)
	const getComposedTransitionForTrackPair = vi.fn(() =>
		Promise.resolve({ overlap: candidate(8, 3).overlap })
	)
	const getAutoTransitionForTrackPair = vi.fn(() => Promise.resolve(undefined))
	const result = await loadMixTiming(
		{
			getCustomTransitionForTrackPair,
			getComposedTransitionForTrackPair,
			getAutoTransitionForTrackPair,
		},
		source,
		[original[0], original[1]]
	)
	expect(getComposedTransitionForTrackPair).toHaveBeenCalledWith(
		source,
		'spotify:track:1',
		'spotify:track:1',
		{
			trackAUid: '1',
			trackBUid: '2',
			itemSpeedA: 1,
			itemSpeedB: 1.1,
		}
	)
	expect(result).toEqual([{ overlap: candidate(8, 3).overlap, custom: true }])
	expect(getAutoTransitionForTrackPair).not.toHaveBeenCalled()
})

function setup(
	rows: Array<PlaylistRow>,
	owned: boolean,
	access?: string,
	mixed = true,
	rankedTransitions = [candidate(8, 3.8), candidate(16, 2)]
) {
	let current = rows
	const saved = new Map<string, string>()
	let copied: Array<PlaylistRow> = []
	const copiedSpeeds = new Map<string, number>()
	const move = vi.fn<NonNullable<PlaylistAPI['move']>>(
		(uri, batch, location) => {
			const before = location.before === 'start' ? 'start' : location.before.uid
			if (uri === copyUri) copied = moved(copied, batch, before)
			else current = moved(current, batch, before)
			return Promise.resolve()
		}
	)
	const add = vi.fn<NonNullable<PlaylistAPI['add']>>((_, uris) => {
		copied.push(
			...uris.map((uri, index) => ({
				...rows.find((row) => row.uri === uri),
				uri,
				uid: `copy${copied.length + index}`,
				formatListAttributes: {
					'item.speed': String(copiedSpeeds.get(uri) ?? 1),
				},
			}))
		)
		return Promise.resolve()
	})
	const createPlaylist = vi.fn(() => Promise.resolve(copyUri))
	const getContents = vi.fn<NonNullable<PlaylistAPI['getContents']>>((uri) =>
		Promise.resolve({
			items: uri === copyUri ? copied : current,
		})
	)
	const getMetadata = vi.fn<NonNullable<PlaylistAPI['getMetadata']>>((uri) =>
		Promise.resolve({
			name: 'Set',
			isOwnedBySelf: uri === copyUri || owned,
			formatListData: { attributes: { mix: String(mixed) } },
		})
	)
	const setMixState = vi.fn(() => {
		mixed = true
		return Promise.resolve()
	})
	const setTransitionForTrack = vi.fn<
		NonNullable<MixingAPI['setTransitionForTrack']>
	>(() => Promise.resolve())
	const client: ReadySpicetify = {
		Platform: {
			PlaylistAPI: { move, add, getContents, getMetadata },
			RootlistAPI: { createPlaylist },
			PlayerAPI: {
				getState: vi.fn(),
				pause: vi.fn(),
				play: vi.fn(),
				seekTo: vi.fn(),
				skipToNext: vi.fn(),
				skipToPrevious: vi.fn(),
				sendSignal: vi.fn(),
			},
			ProductStateAPI: { getValues: () => ({ 'mixing-tools': access }) },
			PlaylistMixingAPI: {
				setMixState,
				_automixClient: {
					getComputedTransitions: ({ trackPairs }) =>
						Promise.resolve({
							computedTransitions: trackPairs.map(() => ({
								rankedTransitions,
							})),
						}),
				},
				getAutoTransitionForTrackPair: () =>
					Promise.resolve({ overlap: candidate(8, 3.8).overlap }),
				getCustomTransitionForTrackPair: () =>
					Promise.resolve({ overlap: candidate(4, 3).overlap }),
				setTransitionForTrack,
			},
		},
		LocalStorage: {
			get: (key) => saved.get(key),
			set: (key, value) => {
				saved.set(key, value)
			},
			remove: (key) => {
				saved.delete(key)
			},
		},
		PopupModal: { display: vi.fn() },
	}
	return {
		api: client.Platform.PlaylistAPI,
		tools: createPlaylistTools(client),
		reopen: () => createPlaylistTools(client),
		editRows: (edit: (rows: Array<PlaylistRow>) => Array<PlaylistRow>) => {
			current = edit(current)
		},
		move,
		add,
		copiedSpeeds,
		createPlaylist,
		getContents,
		getMetadata,
		setMixState,
		setTransitionForTrack,
	}
}

test('sorts and restores the saved playlist under a BoxsMix view sort', async () => {
	const rows = original.slice(0, 4)
	const app = setup(rows, true)
	const api = app.api
	if (!api) throw new Error('Missing test playlist API')

	registerPhysicalPlaylistMethods(api, {
		getContents: app.getContents,
		move: app.move,
	})
	const view = vi.fn(() => Promise.resolve({ items: rows.toReversed() }))
	const blockedMove = vi.fn(() => Promise.resolve())
	api.getContents = view
	api.move = blockedMove

	await expect(app.tools.sort(source, 'bpm', 'same')).resolves.toBe(0)
	expect((await app.getContents(source)).items).toEqual([
		rows[3],
		rows[2],
		rows[0],
		rows[1],
	])
	await app.tools.restoreOrder(source)
	expect((await app.getContents(source)).items).toEqual(rows)
	expect(view).not.toHaveBeenCalled()
	expect(blockedMove).not.toHaveBeenCalled()
})

test('a read-only source can be copied in sorted order and cannot be reordered', async () => {
	const rows = [
		original[0],
		makeRow('2', 125, '8B', 1.1, original[0].uri),
		...original.slice(2),
	]
	const app = setup(rows, false)
	await expect(app.tools.sort(source, 'key', 'same')).rejects.toThrow(
		'playlists you own'
	)
	await expect(app.tools.sort(source, 'key', 'new')).resolves.toBe(4)
	expect(app.move).not.toHaveBeenCalled()
	expect(app.createPlaylist).toHaveBeenCalledWith('Set (Key)', {
		before: 'start',
	})
	expect(app.getContents).toHaveBeenCalledWith(source, {
		trackExtensions: [222],
	})
	expect(app.add).toHaveBeenCalledWith(
		copyUri,
		[
			'spotify:track:3',
			'spotify:track:1',
			'spotify:track:1',
			...original.slice(3).map(({ uri }) => uri),
		],
		{ after: 'end' }
	)
})

test('copies sort by destination BPM even when source rows have tempo edits', async () => {
	const rows = [makeRow('1', 100, '8A', 1.3), makeRow('2', 110, '8A')]
	const app = setup(rows, true)
	await expect(app.tools.sort(source, 'bpm', 'new')).resolves.toBe(0)
	expect(app.add).toHaveBeenCalledWith(
		copyUri,
		rows.map(({ uri }) => uri),
		{
			after: 'end',
		}
	)
	expect(app.move).not.toHaveBeenCalled()
})

test('corrects a copy when its displayed BPM order differs from the add order', async () => {
	const rows = [makeRow('1', 100, '8A'), makeRow('2', 110, '8A')]
	const app = setup(rows, false)
	app.copiedSpeeds.set(rows[0].uri, 1.3)
	await expect(app.tools.sort(source, 'key', 'new')).resolves.toBe(0)
	expect(app.move).toHaveBeenCalledWith(
		copyUri,
		expect.anything(),
		expect.anything()
	)
	expect((await app.getContents(copyUri)).items.map((row) => row?.uri)).toEqual(
		[rows[1].uri, rows[0].uri]
	)
})

test('local playback and saved fixed-length mixes select the same eligible preset and row speeds', async () => {
	const rows = [makeRow('1', 120, '8A'), makeRow('2', 120, '8B', 1.01)]
	const app = setup(rows, true, undefined, true, [
		candidate(16, 4, 1.04),
		candidate(8, 3.8, 1.01),
		candidate(4, 3.5, 1.02),
	])
	const filters = { beatOnly: true, maxTempo: 2 }
	const mix = await app.tools.planLocalMix(source, 16, vi.fn(), filters)
	const expected = {
		overlap: {
			durationBars: 8,
			speedB: 1.01,
			itemSpeedA: 1,
			itemSpeedB: 1.01,
			trackARowId: '1',
			trackBRowId: '2',
		},
		preset: { id: 8 },
		isPresetIdOverride: true,
	}
	expect(mix.recipes[0]).toMatchObject(expected)
	expect(app.setTransitionForTrack).not.toHaveBeenCalled()
	await app.tools.improve(source, 16, vi.fn(), filters)
	expect(app.setTransitionForTrack.mock.calls[0][2]).toMatchObject(expected)
})

test('a fully filtered pair adds no overlap to the estimate and does not overwrite saved edits', async () => {
	const rows = [makeRow('1', 120, '8A'), makeRow('2', 121, '8B')]
	const app = setup(rows, true, undefined, true, [candidate(16, 4, 1.04)])
	const filters = { beatOnly: false, maxTempo: 2 }
	const mix = await app.tools.planLocalMix(source, 'auto', vi.fn(), filters)
	expect(mix.recipes).toEqual([null])
	await app.tools.improve(source, 16, vi.fn(), filters)
	expect(app.setTransitionForTrack).not.toHaveBeenCalled()
})

test('saving a ranked transition keeps relinked tracks without borrowing the automatic tempo or cue', async () => {
	const save = vi.fn<NonNullable<MixingAPI['setTransitionForTrack']>>()
	const api = {
		getAutoTransitionForTrackPair: () =>
			Promise.resolve({
				overlap: {
					startAMs: 110000,
					startBMs: 1000,
					speedB: 1.08,
					trackBPlayableUri: 'spotify:track:relinked',
				},
			}),
		setTransitionForTrack: save,
	}
	await writeTransition(api, source, [original[0], original[1]], {
		overlap: {
			startAMs: 120000,
			isBeatmatched: true,
			durationBars: 4,
			durationMs: 8000,
		},
	})
	const overlap = save.mock.calls[0][2]?.overlap
	expect(overlap?.trackBPlayableUri).toBe('spotify:track:relinked')
	expect(overlap?.startAMs).toBe(120000)
	expect(overlap?.startBMs).toBeUndefined()
	expect(overlap?.speedB).toBeUndefined()
})

test('Improved automix saves the original order and clears custom edits in Auto', async () => {
	const rows = [makeRow('1', 125, '8B'), makeRow('2', 120, '8A')]
	const app = setup(rows, true)
	await expect(app.tools.improve(source, 16, vi.fn())).resolves.toEqual({
		missing: 0,
		changed: 1,
		failed: 0,
		total: 1,
	})
	expect(app.move).toHaveBeenCalled()
	const [playlist, uid, transition, options] =
		app.setTransitionForTrack.mock.calls[0]
	expect([playlist, uid]).toEqual([source, '2'])
	expect(transition).toMatchObject({
		overlap: {
			trackARowId: '2',
			trackBRowId: '1',
			trackAUri: 'spotify:track:2',
			trackBUri: 'spotify:track:1',
			durationBars: 8,
		},
		isOverlapOverride: true,
	})
	expect(options?.previousTransition?.type).toBe('userDefined')
	await expect(
		app.tools.improve(source, 'auto', vi.fn())
	).resolves.toMatchObject({ changed: 1 })
	expect(app.setTransitionForTrack).toHaveBeenLastCalledWith(
		source,
		'2',
		undefined
	)
	expect(app.tools.hasOriginalOrder(source)).toBe(true)
	await app.tools.restoreOrder(source)
	expect((await app.getContents(source)).items).toEqual(rows)
})

test('Improved automix leaves the original-order slot empty when no move is needed', async () => {
	const app = setup([makeRow('2', 120, '8A'), makeRow('1', 125, '8B')], true)
	await app.tools.improve(source, 16, vi.fn())
	expect(app.move).not.toHaveBeenCalled()
	expect(app.tools.hasOriginalOrder(source)).toBe(false)
})

test.each(['Mix editability', 'row speed', 'row order'])(
	'Improved automix skips transition writes when %s changes after the reorder',
	async (change) => {
		const app = setup([makeRow('1', 125, '8B'), makeRow('2', 120, '8A')], true)
		const metadata = await app.getMetadata(source)
		app.getMetadata.mockImplementation(() => {
			if (app.move.mock.calls.length === 0) return Promise.resolve(metadata)
			if (change === 'Mix editability') {
				return Promise.resolve({ ...metadata, canMixPlaylist: false })
			}
			app.editRows((rows) =>
				change === 'row speed'
					? [makeRow('2', 120, '8A', 1.15), rows[1]]
					: rows.toReversed()
			)
			return Promise.resolve(metadata)
		})
		await expect(app.tools.improve(source, 16, vi.fn())).rejects.toThrow(
			'Playlist reordered.'
		)
		expect(app.setTransitionForTrack).not.toHaveBeenCalled()
		expect(app.tools.hasOriginalOrder(source)).toBe(true)
	}
)

test('Improved automix preserves the first saved order across reorders', async () => {
	const rows = [
		makeRow('1', 125, '8B'),
		makeRow('2', 120, '8A'),
		makeRow('3', 115, '8B'),
	]
	const app = setup(rows, true)
	await app.tools.sort(source, 'bpm', 'same')
	await app.tools.improve(source, 16, vi.fn())
	await app.tools.restoreOrder(source)
	expect((await app.getContents(source)).items).toEqual(rows)
})

test('checks playlist Mix editing capability before changing any rows', async () => {
	const tracks = [makeRow('1', 125, '8B'), makeRow('2', 120, '8A')]
	const app = setup(tracks, true, 'LISTEN', false)
	await expect(app.tools.improve(source, 4, vi.fn())).rejects.toThrow(
		'requires Mix editing access'
	)
	expect(app.setMixState).not.toHaveBeenCalled()
	expect(app.move).not.toHaveBeenCalled()
	expect(app.setTransitionForTrack).not.toHaveBeenCalled()
})

test('enables native Mix before reordering for an account with editing access', async () => {
	const tracks = [makeRow('1', 125, '8B'), makeRow('2', 120, '8A')]
	const app = setup(tracks, true, 'EDIT', false)
	await expect(app.tools.improve(source, 16, vi.fn())).resolves.toMatchObject({
		changed: 1,
	})
	expect(app.setMixState).toHaveBeenCalledWith(source, true)
	expect(app.setMixState.mock.invocationCallOrder[0]).toBeLessThan(
		app.move.mock.invocationCallOrder[0]
	)
})

test('restores the original UID order across sorts and sessions without undoing membership edits', async () => {
	const app = setup(original, true)
	await app.tools.sort(source, 'bpm', 'same')
	await app.tools.sort(source, 'key', 'same')
	app.editRows((rows) => [
		makeRow('new', 130, '8A'),
		...rows.filter((track) => track.uid !== '3'),
	])
	const reopened = app.reopen()
	expect(reopened.hasOriginalOrder(source)).toBe(true)
	await reopened.restoreOrder(source)
	expect(
		uids((await app.getContents(source)).items.filter((item) => item !== null))
	).toEqual([...uids(original).filter((uid) => uid !== '3'), 'new'])
	expect(reopened.hasOriginalOrder(source)).toBe(false)
})
