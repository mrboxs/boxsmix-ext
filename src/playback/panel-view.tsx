import type { ComponentProps, ReactElement } from 'react'
import { DjMetadata } from './dj-view.tsx'
import { MixSettings } from './mix-settings.tsx'
import type { SettingsActions } from './mix-settings.tsx'
import styles from './panel.module.css'
import { TransitionCard } from './transition-view.tsx'
import type { readTransitionControls } from './transition-view.tsx'

export type PanelActions = SettingsActions & {
	mixNow: () => void
	skipOrUndo: () => void
}

type PanelViewProps = Omit<ComponentProps<typeof MixSettings>, 'actions'> & {
	transition: ReturnType<typeof readTransitionControls>
	decks: ComponentProps<typeof DjMetadata>
	recentMixes: ReactElement
	actions: PanelActions
}

export function PanelView({
	transition,
	decks,
	settings,
	usesNativeEngine,
	hasCustomSettings,
	recentMixes,
	actions,
}: PanelViewProps) {
	return (
		<>
			<TransitionCard
				status={transition.status}
				engine={transition.engine}
				percent={transition.percent}
			>
				<div className={styles.actions}>
					<button
						type="button"
						className={styles.primary}
						data-now
						disabled={!transition.canMixNow}
						onClick={actions.mixNow}
					>
						Mix now
					</button>
					<button
						type="button"
						data-skip
						disabled={!transition.canSkip}
						onClick={actions.skipOrUndo}
					>
						{transition.canUndoSkip ? 'Undo skip' : 'Skip this mix'}
					</button>
				</div>
			</TransitionCard>
			<DjMetadata current={decks.current} next={decks.next} />
			<MixSettings
				settings={settings}
				usesNativeEngine={usesNativeEngine}
				hasCustomSettings={hasCustomSettings}
				actions={actions}
			/>
			{recentMixes}
		</>
	)
}
