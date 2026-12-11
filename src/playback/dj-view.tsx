import type { Track } from '../spotify/spicetify.ts'
import { isTrackUri } from '../spotify/track-metadata.ts'
import type { createTrackMetadata } from '../spotify/track-metadata.ts'
import styles from './dj-view.module.css'
import panelStyles from './panel.module.css'

type Lookup = ReturnType<typeof createTrackMetadata>

type DeckData = {
	track: Track | undefined
	isSong: boolean
	metadata: ReturnType<Lookup>
}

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

export function readDeck(track: Track | undefined, lookup: Lookup): DeckData {
	const isSong = !!track && isTrackUri(track.uri)
	return { track, isSong, metadata: isSong ? lookup(track.uri) : null }
}

type DeckProps = {
	label: string
	empty: string
	data: DeckData
	comparison?: string
}

function Deck({ label, empty, data, comparison }: DeckProps) {
	const { track, isSong, metadata } = data
	const title = track?.name?.trim() ?? ''
	const defaultTitle = track ? 'Untitled track' : empty
	const artists =
		track?.artists?.flatMap(({ name }) => (name ? [name] : [])).join(', ') ?? ''
	const note = metadata?.camelot ? metadata.key : undefined
	const status =
		metadata === undefined
			? 'Loading metadata…'
			: track && !metadata
				? 'Metadata unavailable'
				: ''
	return (
		<div
			className={styles.deck}
			data-deck={label === 'Up next' ? 'next' : 'current'}
		>
			<h3>{label}</h3>
			<strong className={styles.title} data-title>
				{title === '' ? defaultTitle : title}
			</strong>
			<div className={panelStyles.meta} data-artists hidden={!artists}>
				{artists}
			</div>
			<dl className={styles.fields} data-fields hidden={!isSong}>
				<div>
					<dt>BPM</dt>
					<dd className={styles.value} data-bpm>
						{metadata?.bpm === undefined ? '–' : bpmFormat.format(metadata.bpm)}
					</dd>
					<dd className={panelStyles.meta} data-comparison hidden={!comparison}>
						{comparison}
					</dd>
				</div>
				<div>
					<dt>Key</dt>
					<dd className={styles.value} data-key>
						{metadata?.camelot ?? metadata?.key ?? '–'}
					</dd>
					<dd className={panelStyles.meta} data-note hidden={!note}>
						{note}
					</dd>
				</div>
				<div className={styles.genres}>
					<dt>Genre</dt>
					<dd data-genres>
						{metadata && metadata.genres.length > 0
							? metadata.genres.join(' · ')
							: '–'}
					</dd>
				</div>
			</dl>
			<p
				className={`${panelStyles.meta} ${styles.message}`}
				role="status"
				data-message
			>
				{status}
			</p>
		</div>
	)
}

export function DjMetadata({
	current,
	next,
}: {
	current: DeckData
	next: DeckData
}) {
	const from = current.metadata?.bpm
	const to = next.metadata?.bpm
	let delta = ''
	let comparison = ''
	if (from !== undefined && to !== undefined) {
		const comparable = tempoForComparison(from, to)
		if (comparable !== to) {
			const timing = comparable > to ? 'double time' : 'half time'
			comparison = `${bpmFormat.format(comparable)} BPM at ${timing}`
		}
		const difference =
			(Math.round(comparable * 10) - Math.round(from * 10)) / 10
		delta = difference
			? `Next track ${deltaFormat.format(difference)} BPM`
			: 'Same BPM'
	}
	return (
		<section className={panelStyles.group} aria-labelledby="boxsmix-dj-heading">
			<div className={styles.header}>
				<h2 className={panelStyles.heading} id="boxsmix-dj-heading">
					DJ metadata
				</h2>
				<span className={panelStyles.meta} data-delta hidden={!delta}>
					{delta}
				</span>
			</div>
			<div className={styles.decks}>
				<Deck label="Now playing" empty="No track playing" data={current} />
				<Deck
					label="Up next"
					empty="Nothing queued"
					data={next}
					comparison={comparison}
				/>
			</div>
		</section>
	)
}
