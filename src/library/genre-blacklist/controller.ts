import type { GenreBlacklistDependencies } from './dependencies.ts'
import { showGenreBlacklistManagerModal } from './manager-modal.ts'
import { createRuleMatcher } from './matching.ts'
import { createBlacklistPlayback } from './playback.ts'
import { showGenreRuleConfigModal } from './rule-config-modal.ts'
import {
	defaultGenreBlacklistSettings,
	loadGenreBlacklistSettings,
	saveGenreBlacklistSettings,
} from './settings.ts'
import {
	bindGenreBlacklistSettings,
	genreBlacklistSettingsRow,
} from './settings-row.ts'

export function createGenreBlacklist(deps: GenreBlacklistDependencies) {
	const { data, storage, ui } = deps
	const settings = defaultGenreBlacklistSettings()
	const matcher = createRuleMatcher(data)
	const playback = createBlacklistPlayback(deps, settings, matcher)
	const dialogs = {
		...matcher,
		...ui,
		normalizeGenre: data.normalizeGenre,
		formatGenreTitle: data.formatGenreTitle,
	}

	function loadSettings() {
		Object.assign(settings, loadGenreBlacklistSettings(storage))
		playback.invalidatePrefetch()
	}

	function saveSettings() {
		saveGenreBlacklistSettings(storage, settings)
	}

	function openManager() {
		showGenreBlacklistManagerModal(settings, dialogs, deps, playback)
	}

	function setEnabled(enabled: boolean) {
		settings.enabled = enabled
		playback.invalidatePrefetch()
		ui.onSettingsChange()
		ui.refreshWindowDisplay()
		playback.recheckLiveTrack()
	}

	function editRule(
		targetGenre: string,
		refreshWindowDisplay: () => void,
		isLive: () => boolean
	) {
		const name = targetGenre.toLowerCase().trim()
		if (!name) return

		const normalized = data.normalizeGenre(name)
		const directRule = settings.rules.find(
			(rule) => data.normalizeGenre(rule.name) === normalized
		)
		const matchedRule =
			directRule ??
			settings.rules.find((rule) => matcher.isGenreMatchedByRule(name, rule))
		const commit = (message: string) => {
			playback.invalidatePrefetch()
			ui.onSettingsChange()
			refreshWindowDisplay()
			ui.notify(message)
		}
		if (matchedRule) {
			showGenreRuleConfigModal(
				matchedRule,
				dialogs,
				(updated) => {
					const index = settings.rules.indexOf(matchedRule)
					if (index < 0) return
					settings.rules[index] = updated
					commit(`Updated blacklist: ${data.formatGenreTitle(updated.name)}`)
				},
				() => {
					const index = settings.rules.indexOf(matchedRule)
					if (index < 0) return
					settings.rules.splice(index, 1)
					commit(
						`Removed from blacklist: ${data.formatGenreTitle(matchedRule.name)}`
					)
				},
				name
			)
		} else {
			showGenreRuleConfigModal(
				{ name, mode: 'exact', expandSubgenres: false },
				dialogs,
				(rule) => {
					settings.rules.push(rule)
					commit(
						`Blacklisted: ${data.formatGenreTitle(rule.name)}${isLive() ? ' (skips on exit)' : ''}`
					)
				}
			)
		}
	}

	return {
		...playback,
		loadSettings,
		saveSettings,
		getSettings: () => ({
			...settings.config,
			enabled: settings.enabled,
			protectLiked: settings.protectLiked,
		}),
		getRules: () => settings.rules,
		matchesRule: matcher.isGenreMatchedByRule,
		isTrackExempt: matcher.isTrackExemptFromRule,
		isGenreExcluded: matcher.isGenreExcludedFromRule,
		openManager,
		editRule,
		settingsRow: () => genreBlacklistSettingsRow(settings.enabled),
		bindSettings: (root: ParentNode) =>
			bindGenreBlacklistSettings(root, setEnabled, openManager),
	}
}
