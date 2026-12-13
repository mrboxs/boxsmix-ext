const versionKeywords = [
	'remastered',
	'remaster',
	'\\d{4} remaster',
	'restored',
	'\\d{4} restored',
	'anniversary edition',
	'deluxe edition',
	'super deluxe',
	'legacy edition',
	'mono',
	'stereo',
	'radio edit',
	'radio mix',
	'radio',
	'single version',
	'single edit',
	'album version',
	'extended mix',
	'extended version',
	'club mix',
	'clean',
	'explicit',
	'special edition',
	'special version',
	'bonus track',
	'bonus tracks',
	'commentary',
	'original mix',
	'original version',
	'live',
	'live at',
	'live in',
	'live from',
	'feat\\.?',
	'ft\\.?',
	'featuring',
	'demo',
	'instrumental',
	'acoustic',
]
const versionSuffix = new RegExp(
	`[\\(\\[\\-\\u2010-\\u2015\\u2212]?\\s*(${versionKeywords.join('|')})[^\\)\\]]*[\\)\\]\\-\\u2010-\\u2015\\u2212]?`,
	'gi'
)

function foldTitle(rawTitle: string) {
	return rawTitle
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036F]/g, '')
}

function stripTitlePunctuation(title: string) {
	return title
		.replace(/['’ʼ]/g, "'")
		.replace(/[^a-z0-9\s]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
}

export function getCleanTitle(rawTitle: string | null | undefined) {
	if (!rawTitle) return ''
	const folded = foldTitle(rawTitle)
	const cleaned = stripTitlePunctuation(folded.replace(versionSuffix, ''))
	return cleaned ? cleaned : stripTitlePunctuation(folded)
}

export function getNormalizedTitle(rawTitle: string | null | undefined) {
	if (!rawTitle) return ''
	return foldTitle(rawTitle.trim())
		.replace(/['’ʼ]/g, "'")
		.replace(/[()[\],.\u2010-\u2015\u2212:-]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
}
