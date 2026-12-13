export function escapeRegExp(string: string) {
	return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const HTML_ESCAPE_MAP: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
}

export const escapeHtml = (str: unknown, fallback = 'Unknown') => {
	if (str == null || str === '') return fallback
	// oxlint-disable-next-line typescript/no-base-to-string -- Preserve text conversion for Spotify values.
	return String(str).replace(/[&<>"']/g, (c) => HTML_ESCAPE_MAP[c])
}
