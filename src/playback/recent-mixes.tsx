import type { HistoryEntry } from '../spotify/storage.ts'
import { signedPercent } from './mixer.ts'
import type { Mixer } from './mixer.ts'
import panelStyles from './panel.module.css'
import styles from './recent-mixes.module.css'

type RecentMixesProps = {
	history: ReadonlyArray<HistoryEntry>
	stats: Readonly<Mixer['stats']>
}

function describeMix(entry: HistoryEntry) {
	let detail = 'crossfade'
	if (entry.kind === 'fade') {
		detail = `smooth fade${entry.fadeSec ? ` ${entry.fadeSec}s` : ''}`
	} else if (entry.beat) {
		detail = `${entry.bpmA ?? '?'} → ${entry.bpmB ?? '?'} BPM${entry.tempo ? ` · ${signedPercent(entry.tempo)}` : ''}`
	}
	const when = new Date(entry.at).toLocaleTimeString([], {
		hour: '2-digit',
		minute: '2-digit',
	})
	return `${detail} · ${when}`
}

function statsLine(stats: RecentMixesProps['stats']) {
	if (!stats.mixes) return ''
	const native = stats.mixes - stats.fades
	const bits = [
		`All time: ${stats.mixes} ${stats.mixes === 1 ? 'mix' : 'mixes'}`,
	]
	if (native > 0) {
		bits.push(`${Math.round((stats.beatmatched / native) * 100)}% beat-matched`)
		if (stats.beatmatched) {
			bits.push(
				`avg tempo shift ${(stats.tempoSum / stats.beatmatched).toFixed(1)}%`
			)
		}
		bits.push(
			stats.overlapMs >= 60000
				? `${Math.round(stats.overlapMs / 60000)} min of blending`
				: `${Math.round(stats.overlapMs / 1000)}s of blending`
		)
	}
	if (stats.fades) {
		bits.push(`${stats.fades} smooth ${stats.fades === 1 ? 'fade' : 'fades'}`)
	}
	return bits.join(' · ')
}

export function RecentMixes({ history, stats }: RecentMixesProps) {
	return (
		<details className={styles.section}>
			<summary>Recent mixes</summary>
			<div className={styles.body} data-recent-mixes>
				<div
					className={`${panelStyles.meta} ${styles.stats}`}
					hidden={!stats.mixes}
				>
					{statsLine(stats)}
				</div>
				<ul className={styles.list}>
					{history.length === 0 ? (
						<li>No mixes yet.</li>
					) : (
						history.map((entry, index) => (
							<li key={`${entry.at}-${index}`}>
								<span>
									{entry.from} → <b>{entry.to}</b>
								</span>
								<span className={panelStyles.meta}>{describeMix(entry)}</span>
							</li>
						))
					)}
				</ul>
			</div>
		</details>
	)
}
