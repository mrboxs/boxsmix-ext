import type { GenreSources } from '../models.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import { preferNonMoodGenres } from './order.ts'
import type { GenreMap } from './types.ts'

function sourceMatch(
	labels: Set<string>,
	sources: GenreSources,
	minConfidence: number
) {
	let active = false
	let belowConfidence = false
	let disabled = false
	for (const label of labels) {
		if (label.startsWith('Spotify Track')) {
			if (!sources.spotify_track) disabled = true
			else {
				const confidence = /\(([\d.]+)%\)/.exec(label)
				if ((confidence ? parseFloat(confidence[1]) : 100) >= minConfidence) {
					active = true
				} else belowConfidence = true
			}
		} else {
			const setting = label.startsWith('Spotify Artist')
				? 'spotify_artist'
				: label.startsWith('EveryNoise')
					? 'everynoise_artist'
					: label.startsWith('Deezer')
						? 'deezer'
						: undefined
			if (setting) {
				if (sources[setting]) active = true
				else disabled = true
			}
		}
	}
	return { active, belowConfidence, disabled }
}

export async function getGenreSkipStatus(
	genres: GenreMap,
	trackUri: string,
	{
		data,
		blacklist,
		uri,
	}: Pick<GenreTagsDependencies, 'data' | 'blacklist' | 'uri'>
) {
	const { sources, minSpotifyConfidence, enabled, protectLiked } =
		blacklist.getSettings()
	const items = preferNonMoodGenres([...genres.values()], (name) =>
		data.isMood(data.normalizeGenre(name))
	)
	const rules = blacklist.getRules()
	const matches = items.map(({ name, sources: labels }) => ({
		name,
		...sourceMatch(labels, sources, minSpotifyConfidence),
		rules: rules.filter((rule) => blacklist.matchesRule(name, rule)),
	}))
	const displayedMatches = matches.filter((item) => item.rules.length > 0)
	if (displayedMatches.length === 0) return undefined
	if (!enabled) {
		return {
			text: 'Auto-Skip Off',
			title: 'Genre Auto-Skip is currently turned off in settings.',
		}
	}

	const activeMatches = displayedMatches.filter((item) => item.active)
	if (activeMatches.length === 0) {
		if (
			displayedMatches.some((item) => item.belowConfidence) &&
			!displayedMatches.some((item) => item.disabled)
		) {
			return {
				text: `Not Auto-Skipped (<${minSpotifyConfidence}% Confidence)`,
				title: `Matched genre is below your ${minSpotifyConfidence}% Spotify Track confidence threshold.`,
			}
		}
		return {
			text: 'Not Auto-Skipped (Source Disabled)',
			title:
				'Matched genre only appears in a source that is disabled in Genre Blacklist Manager.',
		}
	}

	const activeNames = matches
		.filter((item) => item.active)
		.map((item) => item.name)
	const allowedNames = new Set<string>()
	let hasNonExemptRule = false
	for (const item of activeMatches) {
		for (const rule of item.rules) {
			if (blacklist.isTrackExempt(activeNames, rule)) {
				for (const name of activeNames) {
					if (blacklist.isGenreExcluded(name, rule)) {
						allowedNames.add(data.formatGenreTitle(name))
					}
				}
			} else hasNonExemptRule = true
		}
	}
	if (!hasNonExemptRule) {
		const allowed = [...allowedNames].join(', ')
		return {
			text: 'Not Auto-Skipped (Allowed Genre)',
			title: allowed
				? `Matches your blacklist, but allowed by rule exception: ${allowed}`
				: 'Matches your blacklist, but allowed by a rule exception.',
		}
	}

	if (
		protectLiked &&
		trackUri &&
		!uri.isLocal(trackUri) &&
		(await blacklist.isTrackLiked(trackUri))
	) {
		return {
			text: 'Not Auto-Skipped (Liked Song)',
			title:
				'Matches your blacklist, but "Never Auto-Skip Liked Songs" is enabled.',
		}
	}
	return undefined
}
