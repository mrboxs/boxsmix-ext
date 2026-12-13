// oxlint-disable eslint/no-control-regex -- The control character delimits formatter placeholders.
const escapeEntities: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	"'": '&#39;',
	'"': '&quot;',
}

export function escapeHTML(str: string | null | undefined) {
	if (!str) return ''
	return str.replace(/[&<>'"]/g, (tag) => escapeEntities[tag])
}

export function formatMessageContent(rawText: string) {
	if (!rawText) return ''
	const stash: Array<string> = []
	let text = rawText.replace(/\x02/g, '')

	text = text.replace(
		/```(?:([a-zA-Z0-9_-]+)?\n)?([\s\S]*?)```/g,
		(_match, _lang, code: string) => {
			const idx = stash.length
			stash.push(
				`<pre class="sp-chat-pre"><code class="sp-chat-code-block">${escapeHTML(code.replace(/^\n+|\n+$/g, ''))}</code></pre>`
			)
			return `\x02S${idx}\x02`
		}
	)

	text = text.replace(
		/(?<!`)(`+)(?!`)([\s\S]+?)(?<!`)\1(?!`)/g,
		(match, _delim, code: string) => {
			if (/^\s*$/.test(code)) return match
			let cleaned = code
			if (
				cleaned.startsWith(' ') &&
				cleaned.endsWith(' ') &&
				cleaned.trim().length > 0
			) {
				cleaned = cleaned.slice(1, -1)
			}
			const idx = stash.length
			stash.push(
				`<code class="sp-chat-inline-code">${escapeHTML(cleaned)}</code>`
			)
			return `\x02S${idx}\x02`
		}
	)

	text = escapeHTML(text)

	const sanitizeUrl = (url: string) => {
		const clean = url.trim().replace(/^<|>$/g, '')
		if (/^(?:javascript|data|vbscript):/i.test(clean)) return null
		return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`
	}

	const formatInline = (str: string) => {
		return str
			.replace(
				/\|\|([\s\S]+?)\|\|/g,
				'<span class="sp-chat-spoiler" onclick="this.classList.toggle(\'revealed\')">$1</span>'
			)
			.replace(/\*\*\*([^*\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
			.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
			.replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
			.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
			.replace(
				/(^|[^a-zA-Z0-9_])_([^_\n]+?)_(?![a-zA-Z0-9_])/g,
				'$1<em>$2</em>'
			)
			.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>')
	}

	text = text.replace(
		/\[([^\]\n]+)\]\(((?:https?:\/\/|(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,})[^\s)]*)\)/g,
		(fullMatch, label: string, url: string) => {
			const safeUrl = sanitizeUrl(url)
			if (!safeUrl) return fullMatch
			const idx = stash.length
			stash.push(
				`<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer" class="sp-chat-link">${formatInline(label)}</a>`
			)
			return `\x02S${idx}\x02`
		}
	)

	const urlRegex =
		/(https?:\/\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>"'`\x02])+)|(\bwww\.(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}(?::\d+)?(?:\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>"'`\x02])*)?)|(\b(?:youtu\.be|t\.me|bit\.ly)\b(?::\d+)?(?:\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>"'`\x02])*)?)|(\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+(?:(?:co|com|org|edu|gov|net)\.[a-zA-Z]{2}|com|org|net|edu|gov|io|dev|app|gg|xyz|info|site|tech|online|store|live|fm|tv|co)(?!\.[a-zA-Z])\b(?::\d+)?(?:\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>"'`\x02])*)?)/gi
	text = text.replace(urlRegex, (match) => {
		let clean = match
		let trailing = ''
		while (/[.,!?:;)]$/.test(clean)) {
			if (clean.endsWith(')')) {
				const openCount = (clean.match(/\(/g) ?? []).length
				const closeCount = (clean.match(/\)/g) ?? []).length
				if (openCount >= closeCount) break
			}
			trailing = clean.slice(-1) + trailing
			clean = clean.slice(0, -1)
		}
		if (!clean) return match
		const safeUrl = sanitizeUrl(clean)
		if (!safeUrl) return match
		const idx = stash.length
		stash.push(
			`<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer" class="sp-chat-link">${clean}</a>`
		)
		return `\x02S${idx}\x02${trailing}`
	})

	const lines = text.split('\n')
	const formattedBlocks: Array<string> = []
	let currentListType: 'ul' | 'ol' | null = null
	let quoteBuffer: Array<string> = []

	const flushQuote = () => {
		if (quoteBuffer.length > 0) {
			formattedBlocks.push(
				`<blockquote class="sp-chat-blockquote">${quoteBuffer.join('<br>')}</blockquote>`
			)
			quoteBuffer = []
		}
	}

	const flushList = () => {
		if (currentListType) {
			formattedBlocks.push(`</${currentListType}>`)
			currentListType = null
		}
	}

	for (const line of lines) {
		if (/^&gt;\s?(.*)$/.test(line)) {
			flushList()
			quoteBuffer.push(line.replace(/^&gt;\s?/, ''))
			continue
		}
		flushQuote()

		if (/^(?:[-*_]\s*){3,}$/.test(line.trim())) {
			flushList()
			formattedBlocks.push('<hr class="sp-chat-hr">')
			continue
		}

		const headerMatch = /^(#{1,6})\s+(.+)$/.exec(line)
		if (headerMatch) {
			flushList()
			const level = headerMatch[1].length
			formattedBlocks.push(
				`<h${level} class="sp-chat-h sp-chat-h${level}">${headerMatch[2]}</h${level}>`
			)
			continue
		}

		const ulMatch = /^[*+-]\s+(.+)$/.exec(line)
		if (ulMatch) {
			if (currentListType !== 'ul') {
				flushList()
				formattedBlocks.push('<ul class="sp-chat-ul">')
				currentListType = 'ul'
			}
			formattedBlocks.push(`<li class="sp-chat-li">${ulMatch[1]}</li>`)
			continue
		}

		const olMatch = /^\d+\.\s+(.+)$/.exec(line)
		if (olMatch) {
			if (currentListType !== 'ol') {
				flushList()
				formattedBlocks.push('<ol class="sp-chat-ol">')
				currentListType = 'ol'
			}
			formattedBlocks.push(`<li class="sp-chat-li">${olMatch[1]}</li>`)
			continue
		}

		flushList()
		formattedBlocks.push(line)
	}

	flushQuote()
	flushList()

	let output = ''
	const isBlockTag = (str: string) => {
		const trimmed = str.trim()
		if (/^<\/?(?:ul|ol|li|h[1-6]|blockquote|pre|hr)/i.test(trimmed)) return true
		const phMatch = /^\x02S(\d+)\x02$/.exec(trimmed)
		return phMatch && stash[parseInt(phMatch[1], 10)]?.startsWith('<pre')
	}

	for (let i = 0; i < formattedBlocks.length; i++) {
		const curr = formattedBlocks[i]
		if (i === 0) {
			output += curr
			continue
		}
		const prev = formattedBlocks[i - 1]

		if (isBlockTag(prev) || isBlockTag(curr)) {
			if (curr === '') continue
			output += curr
		} else {
			output += '<br>' + curr
		}
	}

	output = formatInline(output)
	while (/\x02S\d+\x02/.test(output)) {
		output = output.replace(
			/\x02S(\d+)\x02/g,
			(_match, id: string) => stash[parseInt(id, 10)] || ''
		)
	}

	return output
}
