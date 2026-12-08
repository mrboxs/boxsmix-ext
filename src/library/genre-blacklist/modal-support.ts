import type { GenreBlacklistDependencies } from './dependencies.ts'
import type { RuleMatcher } from './matching.ts'

export type RuleDialogDependencies = Pick<
	GenreBlacklistDependencies['data'],
	'normalizeGenre' | 'formatGenreTitle'
> &
	Pick<GenreBlacklistDependencies['ui'], 'escapeHtml' | 'confirm' | 'notify'> &
	Pick<
		RuleMatcher,
		| 'getAllUniqueGenresPool'
		| 'getRuleExcludedSet'
		| 'getRuleMatchedGenresSet'
		| 'isGenreExcludedFromRule'
	>

export const overlayCleanup = new WeakMap<HTMLElement, () => void>()

export function removeExistingOverlay(id: string) {
	const existing = document.getElementById(id)
	if (existing) {
		overlayCleanup.get(existing)?.()
		existing.remove()
	}
}

export function requireControl<T extends HTMLElement>(
	root: ParentNode,
	selector: string
) {
	const element = root.querySelector<T>(selector)
	if (!element) throw new Error(`Missing Genre Blacklist control ${selector}`)
	return element
}
