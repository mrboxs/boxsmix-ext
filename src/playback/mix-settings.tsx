import type { ReactNode } from 'react'
import {
	FADE_LENGTH_OPTIONS,
	isEngine,
	notificationMode,
	MIX_BAR_OPTIONS,
} from '../spotify/storage.ts'
import type { Settings, ToggleKey } from '../spotify/storage.ts'
import type { Mixer } from './mixer.ts'
import styles from './mix-settings.module.css'
import panelStyles from './panel.module.css'

const engineOptions = [
	['auto', 'Auto'],
	['native', 'Beat-match (Premium)'],
	['fade', 'Smooth fade'],
] as const
const fadeOptions = FADE_LENGTH_OPTIONS.map(
	(seconds) => [seconds, `${seconds}s`] as const
)
const barOptions = MIX_BAR_OPTIONS.map(
	(bars) => [bars, bars === 0 ? 'Auto' : `${bars} bars`] as const
)
const tempoOptions = [
	[0, 'Any'],
	[2, '±2%'],
	[4, '±4%'],
	[6, '±6%'],
	[8, '±8%'],
] as const

export type SettingsActions = Pick<
	Mixer,
	'setNotification' | 'setToggle' | 'setEngine' | 'setNumber' | 'resetSettings'
>

type SettingSwitchProps = {
	setting: ToggleKey
	label: ReactNode
	checked: boolean
	onToggle: SettingsActions['setToggle']
}

function SettingSwitch({
	setting,
	label,
	checked,
	onToggle,
}: SettingSwitchProps) {
	const id = `boxsmix-${setting}`
	return (
		<label className={`${styles.row} ${styles.switchRow}`} htmlFor={id}>
			<span className={styles.switchLabel}>{label}</span>
			<span className={styles.switchControl}>
				<input
					className={styles.switchInput}
					id={id}
					type="checkbox"
					role="switch"
					data-toggle={setting}
					checked={checked}
					onChange={(event) => onToggle(setting, event.currentTarget.checked)}
				/>
				<span className={styles.switchTrack} aria-hidden="true" />
			</span>
		</label>
	)
}

type SettingSelectProps = {
	setting:
		| 'notification'
		| 'engine'
		| Parameters<SettingsActions['setNumber']>[0]
	label: string
	value: string | number
	options: ReadonlyArray<readonly [string | number, string]>
	onSelect: (value: string) => void
}

function SettingSelect({
	setting,
	label,
	value,
	options,
	onSelect,
}: SettingSelectProps) {
	const id = `boxsmix-${setting}`
	return (
		<div className={`${styles.row} ${styles.selectRow}`}>
			<label htmlFor={id}>{label}</label>
			<select
				id={id}
				data-select={setting}
				value={value}
				onChange={(event) => onSelect(event.currentTarget.value)}
			>
				{options.map(([option, text]) => (
					<option key={option} value={option}>
						{text}
					</option>
				))}
				{!options.some(([option]) => option === value) && (
					<option value={value} hidden />
				)}
			</select>
		</div>
	)
}

type MixSettingsProps = {
	settings: Readonly<Settings>
	usesNativeEngine: boolean
	hasCustomSettings: boolean
	actions: SettingsActions
}

export function MixSettings({
	settings,
	usesNativeEngine,
	hasCustomSettings,
	actions,
}: MixSettingsProps) {
	return (
		<>
			<section
				className={panelStyles.group}
				aria-labelledby="boxsmix-playback-heading"
			>
				<h2 className={panelStyles.heading} id="boxsmix-playback-heading">
					Playback
				</h2>
				<div className={styles.rows}>
					<SettingSwitch
						setting="enabled"
						label={
							<>
								<span>Mix songs</span>
								<kbd className={styles.shortcut}>Ctrl+Alt+D</kbd>
							</>
						}
						checked={settings.enabled}
						onToggle={actions.setToggle}
					/>
					<SettingSelect
						setting="notification"
						label="Mix notification"
						value={notificationMode(settings)}
						options={[
							['toast', 'Toast'],
							['island', 'Dynamic Island'],
							['off', 'Off'],
						]}
						onSelect={actions.setNotification}
					/>
					<SettingSwitch
						setting="marker"
						label="Mark the next mix on the seek bar"
						checked={settings.marker}
						onToggle={actions.setToggle}
					/>
					<SettingSwitch
						setting="vinyl"
						label="Vinyl Mode"
						checked={settings.vinyl}
						onToggle={actions.setToggle}
					/>
				</div>
			</section>
			<section
				className={panelStyles.group}
				aria-labelledby="boxsmix-engine-heading"
			>
				<h2 className={panelStyles.heading} id="boxsmix-engine-heading">
					Engine
				</h2>
				<div className={styles.rows}>
					<SettingSelect
						setting="engine"
						label="Mix engine"
						value={settings.engine}
						options={engineOptions}
						onSelect={(value) => {
							if (isEngine(value)) actions.setEngine(value)
						}}
					/>
					<SettingSwitch
						setting="manualQueue"
						label="Beat-match manual queue"
						checked={settings.manualQueue}
						onToggle={actions.setToggle}
					/>
					<SettingSwitch
						setting="autoplay"
						label="Beat-match Spotify Autoplay"
						checked={settings.autoplay}
						onToggle={actions.setToggle}
					/>
					<SettingSwitch
						setting="replanQueue"
						label="Replan mixes when the queue changes"
						checked={settings.replanQueue}
						onToggle={actions.setToggle}
					/>
					<SettingSwitch
						setting="fallbackFade"
						label="Fade songs beat-match can’t mix"
						checked={settings.fallbackFade}
						onToggle={actions.setToggle}
					/>
					<SettingSelect
						setting="fadeSec"
						label="Fade length"
						value={settings.fadeSec}
						options={fadeOptions}
						onSelect={(value) => actions.setNumber('fadeSec', Number(value))}
					/>
					<SettingSwitch
						setting="smartEntry"
						label="Start the next song past its quiet intro"
						checked={settings.smartEntry}
						onToggle={actions.setToggle}
					/>
				</div>
			</section>
			<section
				className={panelStyles.group}
				data-native
				aria-labelledby="boxsmix-native-heading"
				hidden={!usesNativeEngine}
			>
				<h2 className={panelStyles.heading} id="boxsmix-native-heading">
					Beat-match filters
				</h2>
				<div className={styles.rows}>
					<SettingSelect
						setting="mixBars"
						label="Beat-match length"
						value={settings.mixBars}
						options={barOptions}
						onSelect={(value) => actions.setNumber('mixBars', Number(value))}
					/>
					<SettingSwitch
						setting="beatOnly"
						label="Require a beat-matched transition"
						checked={settings.beatOnly}
						onToggle={actions.setToggle}
					/>
					<SettingSelect
						setting="maxTempo"
						label="Maximum tempo change"
						value={settings.maxTempo}
						options={tempoOptions}
						onSelect={(value) => actions.setNumber('maxTempo', Number(value))}
					/>
				</div>
			</section>
			<button
				type="button"
				className={styles.reset}
				data-reset
				hidden={!hasCustomSettings}
				onClick={actions.resetSettings}
			>
				Reset settings to defaults
			</button>
		</>
	)
}
