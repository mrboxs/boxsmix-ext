import type { Track } from '../spotify/spicetify.ts'
import { isTrackUri } from '../spotify/track-metadata.ts'
import type { createTrackMetadata } from '../spotify/track-metadata.ts'

export const DJ_STYLES = `
	.boxsmix-dj-header { display:flex; align-items:baseline; justify-content:space-between; flex-wrap:wrap; gap:4px 12px; margin-block-end:8px; }
	.boxsmix-dj-header h2 { margin:0; font-size:14px; font-weight:700; }
	.boxsmix-dj-decks { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap:8px; }
	.boxsmix-dj-deck { min-width:0; padding:12px; border:1px solid var(--boxsmix-line); border-radius:8px; }
	.boxsmix .boxsmix-dj-deck h3 { margin:0 0 5px; color:var(--boxsmix-muted); font-size:12px; font-weight:600; }
	.boxsmix-dj-title { display:block; line-height:1.3; }
	.boxsmix-dj-fields { display:grid; grid-template-columns:1fr 1.5fr; gap:8px; margin:10px 0 0; }
	.boxsmix-dj-fields > div { min-width:0; }
	.boxsmix-dj-fields .boxsmix-dj-genres { grid-column:1 / -1; }
	.boxsmix-dj-fields dt { color:var(--boxsmix-muted); font-size:12px; }
	.boxsmix-dj-fields dd { margin:0; font-variant-numeric:tabular-nums; }
	.boxsmix-dj-value { font-size:20px; font-weight:700; line-height:1.25; }
	.boxsmix-dj-message { margin:8px 0 0; }
	.boxsmix-dj-message:empty { margin:0; }
`

type Lookup = ReturnType<typeof createTrackMetadata>
const bpmFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const deltaFormat = new Intl.NumberFormat(undefined, {
	maximumFractionDigits: 1,
	signDisplay: 'exceptZero',
})

export function tempoForComparison(current: number, next: number) {
	const tolerance = current * 0.15
	const double = next * 2
	const half = next / 2
	if (Math.abs(double - current) <= tolerance) return double
	if (Math.abs(half - current) <= tolerance) return half
	return next
}

function deckMarkup(label: string) {
	return `<div class="boxsmix-dj-deck">
		<h3>${label}</h3>
		<strong class="boxsmix-dj-title" data-title></strong>
		<div class="boxsmix-meta" data-artists hidden></div>
		<dl class="boxsmix-dj-fields" data-fields hidden>
			<div><dt>BPM</dt><dd class="boxsmix-dj-value" data-bpm></dd><dd class="boxsmix-meta" data-comparison hidden></dd></div>
			<div><dt>Key</dt><dd class="boxsmix-dj-value" data-key></dd><dd class="boxsmix-meta" data-note hidden></dd></div>
			<div class="boxsmix-dj-genres"><dt>Genre</dt><dd data-genres></dd></div>
		</dl>
		<p class="boxsmix-meta boxsmix-dj-message" role="status" data-message></p>
	</div>`
}

function setText(element: HTMLElement, value: string) {
	if (element.textContent !== value) element.textContent = value
}

function bindDeck(deck: HTMLElement, empty: string, lookup: Lookup) {
	const title = deck.querySelector<HTMLElement>('[data-title]')!
	const artists = deck.querySelector<HTMLElement>('[data-artists]')!
	const fields = deck.querySelector<HTMLElement>('[data-fields]')!
	const bpm = deck.querySelector<HTMLElement>('[data-bpm]')!
	const key = deck.querySelector<HTMLElement>('[data-key]')!
	const note = deck.querySelector<HTMLElement>('[data-note]')!
	const genres = deck.querySelector<HTMLElement>('[data-genres]')!
	const message = deck.querySelector<HTMLElement>('[data-message]')!

	return (track?: Track) => {
		const isSong = track && isTrackUri(track.uri)
		const data = isSong ? lookup(track.uri) : null
		const artistNames =
			track?.artists?.flatMap(({ name }) => (name ? [name] : [])).join(', ') ??
			''
		const trackName = track?.name?.trim() ?? ''
		setText(
			title,
			trackName === '' ? (track ? 'Untitled track' : empty) : trackName
		)
		setText(artists, artistNames)
		artists.hidden = !artistNames
		fields.hidden = !isSong
		setText(bpm, data?.bpm !== undefined ? bpmFormat.format(data.bpm) : '–')
		setText(key, data?.camelot ?? data?.key ?? '–')
		setText(note, data?.camelot ? (data.key ?? '') : '')
		note.hidden = !data?.camelot || !data.key
		setText(
			genres,
			data && data.genres.length > 0 ? data.genres.join(' · ') : '–'
		)
		const status =
			data === undefined
				? 'Loading metadata…'
				: track && !data
					? 'Metadata unavailable'
					: ''
		setText(message, status)
		return data?.bpm
	}
}

export function createDjView(lookup: Lookup) {
	const section = document.createElement('section')
	section.className = 'boxsmix-group boxsmix-dj'
	section.setAttribute('aria-labelledby', 'boxsmix-dj-heading')
	section.innerHTML = `
		<div class="boxsmix-dj-header">
			<h2 id="boxsmix-dj-heading">DJ metadata</h2>
			<span class="boxsmix-meta" data-delta hidden></span>
		</div>
		<div class="boxsmix-dj-decks">
			${deckMarkup('Now playing')}
			${deckMarkup('Up next')}
		</div>`
	const [playing, upcoming] =
		section.querySelectorAll<HTMLElement>('.boxsmix-dj-deck')
	const renderPlaying = bindDeck(playing, 'No track playing', lookup)
	const renderUpcoming = bindDeck(upcoming, 'Nothing queued', lookup)
	const delta = section.querySelector<HTMLElement>('[data-delta]')!
	const comparison = upcoming.querySelector<HTMLElement>('[data-comparison]')!

	return {
		section,
		update(current?: Track, next?: Track) {
			const from = renderPlaying(current)
			const to = renderUpcoming(next)
			delta.hidden = from === undefined || to === undefined
			let comparisonText = ''
			if (from !== undefined && to !== undefined) {
				const comparable = tempoForComparison(from, to)
				if (comparable !== to) {
					const timing = comparable > to ? 'double time' : 'half time'
					comparisonText = `${bpmFormat.format(comparable)} BPM at ${timing}`
				}
				const difference =
					(Math.round(comparable * 10) - Math.round(from * 10)) / 10
				setText(
					delta,
					difference
						? `Next track ${deltaFormat.format(difference)} BPM`
						: 'Same BPM'
				)
			}
			setText(comparison, comparisonText)
			comparison.hidden = comparisonText === ''
		},
	}
}
