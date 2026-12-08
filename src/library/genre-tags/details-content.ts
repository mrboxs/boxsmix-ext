import { tagAddIconSvg, tagRemoveIconSvg } from '../icons.ts'
import { banIconSvg } from './icons.ts'
import { smallCopyIcon } from './modal-ui.ts'
import type { GenreTagsDependencies } from './dependencies.ts'
import { preferNonMoodGenres } from './order.ts'
import type { GenreMap } from './types.ts'

export function renderGenreDetails(
	genreMap: GenreMap,
	animate: boolean,
	{ data, blacklist, escapeHtml }: GenreTagsDependencies
) {
	const { formatGenreTitle, normalizeGenre, isMood } = data
	const { sources: confSources, minSpotifyConfidence: minConf } =
		blacklist.getSettings()
	const genreBlacklistRules = blacklist.getRules()
	const isGenreMatchedByRule = blacklist.matchesRule
	const isTrackExemptFromRule = blacklist.isTrackExempt
	const isGenreExcludedFromRule = blacklist.isGenreExcluded
	const categoryMap = new Map<
		string,
		Array<{ name: string; sources: Array<string>; score: string }>
	>()
	const order = [
		'Spotify (Track)',
		'Spotify (Artist)',
		'Every Noise (Artist)',
		'Deezer (Album)',
		'Other',
	]

	order.forEach((c) => categoryMap.set(c, []))

	const displayItems = preferNonMoodGenres([...genreMap.values()], (name) =>
		isMood(normalizeGenre(name))
	)
	const allTrackGenreNames = displayItems
		.filter((item) => {
			for (const s of item.sources) {
				if (s.startsWith('Spotify Track') && confSources.spotify_track) {
					const m = /\(([\d.]+)%\)/.exec(s)
					if ((m ? parseFloat(m[1]) : 100) >= minConf) return true
				} else if (
					s.startsWith('Spotify Artist') &&
					confSources.spotify_artist
				) {
					return true
				} else if (
					s.startsWith('EveryNoise') &&
					confSources.everynoise_artist
				) {
					return true
				} else if (s.startsWith('Deezer') && confSources.deezer) return true
			}
			return false
		})
		.map((item) => item.name)

	displayItems.forEach((item) => {
		item.sources.forEach((source) => {
			let category = 'Other'
			let score = ''

			if (source.startsWith('Spotify Track')) {
				category = 'Spotify (Track)'
				const match = /\(([\d.]+%)\)/.exec(source)
				if (match) score = match[1]
			} else if (source.startsWith('Spotify Artist')) {
				category = 'Spotify (Artist)'
			} else if (source.startsWith('EveryNoise Artist')) {
				category = 'Every Noise (Artist)'
			} else if (source.startsWith('Deezer')) category = 'Deezer (Album)'

			const list = categoryMap.get(category)
			if (!list) return
			let entry = list.find((e) => e.name === item.name)
			if (!entry) {
				entry = { name: item.name, sources: [], score: score }
				list.push(entry)
			}
			entry.sources.push(source)
			if (score && !entry.score) entry.score = score
		})
	})

	const categoryCountByGenre = new Map<string, number>()
	categoryMap.forEach((genres) => {
		genres.forEach((g) => {
			categoryCountByGenre.set(
				g.name,
				(categoryCountByGenre.get(g.name) ?? 0) + 1
			)
		})
	})

	let contentHtml = ''
	let globalTagIndex = 0

	categoryMap.forEach((genres, category) => {
		if (genres.length > 0) {
			genres.sort((a, b) => {
				const scoreA = a.score ? parseFloat(a.score) : -1
				const scoreB = b.score ? parseFloat(b.score) : -1
				if (scoreA !== scoreB) return scoreB - scoreA
				return a.name.localeCompare(b.name)
			})

			contentHtml += `
                        <div style="margin-bottom: 18px;">
                            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 6px;">
                                <div style="color: rgba(255,255,255,0.6); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px;">
                                    ${category}
                                </div>
                            </div>
                            <div style="display: flex; flex-wrap: wrap; gap: 6px;">`

			contentHtml += genres
				.map((g) => {
					const titleCase = formatGenreTitle(g.name)
					const uniqueSources = [...new Set(g.sources)]
					const scoreHtml = g.score
						? `<span class="genre-detail-score">${g.score}</span>`
						: ''

					const delayStyle = animate
						? `animation-delay: ${globalTagIndex * 30}ms;`
						: ''
					const animClass = animate ? 'animated' : ''
					globalTagIndex++

					const activeRule = genreBlacklistRules.find(
						(r) =>
							isGenreMatchedByRule(g.name, r) &&
							!isTrackExemptFromRule(allTrackGenreNames, r)
					)
					const exemptRule = !activeRule
						? genreBlacklistRules.find((r) => isGenreMatchedByRule(g.name, r))
						: null
					const matchedRule = activeRule ?? exemptRule
					const isBanned = Boolean(matchedRule)
					const bannedClass = isBanned ? 'is-blacklisted' : ''

					const tooltipParts = []
					if (
						category === 'Every Noise (Artist)' ||
						category === 'Spotify (Artist)'
					) {
						const artists = uniqueSources
							.map((s) => /\((.+)\)$/.exec(s)?.[1])
							.filter(Boolean)
						if (artists.length > 0) {
							tooltipParts.push(
								`${artists.length > 1 ? 'Artists' : 'Artist'}: ${artists.join(', ')}`
							)
						}
					}
					const consensusCount = categoryCountByGenre.get(g.name) ?? 1
					if (consensusCount > 1) {
						tooltipParts.push(`Matched in ${consensusCount} sources`)
					}
					const isCategorySourceEnabled =
						(category === 'Spotify (Track)' &&
							Boolean(confSources.spotify_track)) ||
						(category === 'Spotify (Artist)' &&
							Boolean(confSources.spotify_artist)) ||
						(category === 'Every Noise (Artist)' &&
							Boolean(confSources.everynoise_artist)) ||
						(category === 'Deezer (Album)' && Boolean(confSources.deezer))
					const isBelowConf =
						category === 'Spotify (Track)' &&
						g.score &&
						parseFloat(g.score) < minConf

					if (matchedRule) {
						if (!isCategorySourceEnabled) {
							tooltipParts.push(
								`Blacklisted by "${formatGenreTitle(matchedRule.name)}" • Source disabled in Blacklist Manager`
							)
						} else if (isBelowConf) {
							tooltipParts.push(
								`Blacklisted by "${formatGenreTitle(matchedRule.name)}" • Below ${minConf}% confidence threshold`
							)
						} else if (exemptRule) {
							const allowedMatch = allTrackGenreNames.find((n) =>
								isGenreExcludedFromRule(n, exemptRule)
							)
							tooltipParts.push(
								`Blacklisted by "${formatGenreTitle(matchedRule.name)}" • Allowed by "${formatGenreTitle(allowedMatch ?? 'Exception')}"`
							)
						} else {
							tooltipParts.push(
								`Blacklisted by "${formatGenreTitle(matchedRule.name)}"`
							)
						}
					}
					const titleAttr =
						tooltipParts.length > 0
							? `title="${escapeHtml(tooltipParts.join(' • '), '')}"`
							: ''

					const toggleIconSvg = isBanned ? tagRemoveIconSvg : tagAddIconSvg

					return `
                        <div class="genre-detail-tag ${animClass} ${bannedClass}" data-genre="${escapeHtml(titleCase, '')}" data-raw-genre="${escapeHtml(g.name, '')}" data-blacklisted="${matchedRule ? 'true' : 'false'}" ${titleAttr} style="${delayStyle}">
                            ${matchedRule ? `<span class="genre-banned-badge" title="Blacklisted by &quot;${escapeHtml(formatGenreTitle(matchedRule.name), '')}&quot;">${banIconSvg}</span>` : ''}
                            <span class="genre-text">${escapeHtml(titleCase, '')}</span>${scoreHtml}
                            <button class="genre-copy-btn" title="Copy">
                                ${smallCopyIcon}
                            </button>
                            <span class="genre-toggle-icon" aria-hidden="true">${toggleIconSvg}</span>
                        </div>`
				})
				.join('')

			contentHtml += `
                          </div>
                      </div>
                  `
		}
	})

	if (contentHtml === '') {
		contentHtml =
			'<div style="color: rgba(255,255,255,0.5); text-align: center; padding: 40px 20px;">No genres found for this track.</div>'
	}

	return contentHtml
}
