import { expect, test, vi } from 'vite-plus/test'
import {
	historyTracks,
	installPlayHistory,
} from '../../src/playback/play-history.ts'

const song = (uri: string, uid = uri) => ({ uri, uid })
const pair = (a: string, b: string, n: number) => [
	song(b, `automix_preview_b_${n}`),
	song(a, `automix_preview_a_${n}`),
]
const anchor = song('anchor')
const chain = [
	...pair('carry', 'now', 87),
	anchor,
	...pair('summer', 'carry', 86),
	anchor,
	...pair('disarm', 'summer', 85),
	anchor,
	...pair('anchor', 'disarm', 84),
	anchor,
]

test('collapses repeated suspended rows and both halves of chained previews', () => {
	expect(historyTracks(chain).map((t) => t.uri)).toEqual([
		'now',
		'carry',
		'summer',
		'disarm',
		'anchor',
	])
	expect(
		historyTracks(chain.slice(3))
			.slice(1)
			.map((t) => t.uri)
	).toEqual(['summer', 'disarm', 'anchor'])
})

test('keeps UID-less songs between the suspended cursor and a preview', () => {
	const extra = song('waiting', '')
	const rows = [
		...pair('b', 'now', 2),
		anchor,
		extra,
		...pair('a', 'b', 1),
		anchor,
	]
	expect(historyTracks(rows).map((t) => t.uri)).toEqual([
		'now',
		'b',
		'waiting',
		'b',
		'a',
		'anchor',
	])
})

test('preserves intentional repeats and keeps the first outgoing preview as current', () => {
	const current = song('a', 'automix_preview_a_12')
	const earlier = song('a', 'another')
	const unknown = song('a', '')
	expect(historyTracks([current, unknown])).toEqual([current, unknown])
	expect(historyTracks([current, song('a'), earlier])).toEqual([
		current,
		earlier,
	])
	const entries = [song('a', 'new'), song('a'), song('b'), song('a')]
	expect(historyTracks(entries)).toBe(entries)
})

test('only collapses a known handoff for the matching queue occurrence', () => {
	const resumed = new Map([
		['automix_preview_b_1', { target: 'first', cursor: anchor.uid }],
	])
	const first = song('b', 'first')
	const second = song('b', 'second')
	const preview = pair('a', 'b', 1)
	const twice = [second, ...preview]
	expect(historyTracks(twice)).toBe(twice)
	expect(historyTracks(twice, resumed)).toBe(twice)
	expect(historyTracks([first, anchor, ...preview], resumed)).toEqual([
		first,
		anchor,
		preview[1],
	])
	const unrelated = [first, song('other'), ...preview]
	expect(historyTracks(unrelated, resumed)).toBe(unrelated)
	expect(historyTracks([second, first, ...preview], resumed)).toEqual([
		second,
		first,
		preview[1],
	])
})

test('preserves a replay of the suspended row even after a blank URI', () => {
	const preview = pair('anchor', 'b', 1)
	const rows = [anchor, ...preview, anchor]
	const expected = [anchor, ...preview]
	expect(historyTracks([song('now'), ...rows])).toEqual([
		song('now'),
		...expected,
	])
	expect(historyTracks([song(''), ...rows])).toEqual(expected)
})

test('does not combine unrelated previews or different queue occurrences', () => {
	const entries = [
		song('c', 'automix_preview_a_4'),
		song('a', 'new'),
		...pair('b', 'c', 3),
		song('a'),
	]
	expect(historyTracks(entries)).toBe(entries)
	const split = [
		song('c', 'automix_preview_a_4'),
		anchor,
		song('c', 'automix_preview_b_1'),
		song('b', 'automix_preview_a_2'),
		anchor,
	]
	expect(historyTracks(split)).toBe(split)
})

test('applies to initial reads and active history events without modifying the source', () => {
	const result = { tracks: chain }
	const subscription = { cancel: vi.fn() }
	const read = (_request: unknown, update: (data: typeof result) => void) => {
		update(result)
		return subscription
	}
	const initial = { getPlayHistory: read }
	const live = { getPlayHistory: read }
	const update = vi.fn<(data: typeof result) => void>()
	const events = {
		_player: live,
		_subscriptions: { update: subscription },
		stopListening: subscription.cancel,
		startListening: () => live.getPlayHistory({}, update),
	}
	installPlayHistory({ _player: initial, _events: events })
	expect(initial.getPlayHistory({}, update)).toBe(subscription)
	expect(subscription.cancel).toHaveBeenCalledOnce()
	expect(update).toHaveBeenCalledTimes(2)
	for (const [value] of update.mock.calls) {
		expect(value.tracks).toEqual(historyTracks(chain))
	}
	expect(result.tracks).toHaveLength(12)
})
