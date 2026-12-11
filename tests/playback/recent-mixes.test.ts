import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vite-plus/test'
import { RecentMixes } from '../../src/playback/recent-mixes.tsx'

test('shows the empty history without all-time totals', () => {
	const html = renderToStaticMarkup(
		createElement(RecentMixes, {
			history: [],
			stats: { mixes: 0, beatmatched: 0, overlapMs: 0, tempoSum: 0, fades: 0 },
		})
	)

	expect(html).toContain('<li>No mixes yet.</li>')
	expect(html).not.toContain('All time:')
})

test('shows fades, crossfades, and beat matches from legacy history', () => {
	const html = renderToStaticMarkup(
		createElement(RecentMixes, {
			history: [
				{ at: 3, from: 'One', to: 'Two', kind: 'fade', fadeSec: 6 },
				{
					at: 2,
					from: 'Two',
					to: 'Three',
					beat: true,
					bpmA: 120,
					bpmB: 118,
					tempo: -1.5,
					overlapMs: 4000,
				},
				{
					at: 1,
					from: 'Three',
					to: 'Four',
					kind: 'native',
					beat: false,
					bpmA: null,
					bpmB: null,
					tempo: 0,
					overlapMs: 2000,
				},
			],
			stats: {
				mixes: 3,
				beatmatched: 1,
				overlapMs: 6000,
				tempoSum: 1.5,
				fades: 1,
			},
		})
	)

	expect(html).toContain('One → <b>Two</b>')
	expect(html).toContain('smooth fade 6s')
	expect(html).toContain('120 → 118 BPM · -1.5%')
	expect(html).toContain('crossfade')
	expect(html).toContain(
		'All time: 3 mixes · 50% beat-matched · avg tempo shift 1.5% · 6s of blending · 1 smooth fade'
	)
})
