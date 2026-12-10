export async function copyText(text: string): Promise<boolean> {
	try {
		const { clipboard } = navigator as { clipboard?: Clipboard }
		if (clipboard) {
			await clipboard.writeText(text)
			return true
		}
	} catch {
		// Spotify may deny clipboard access even when the API is present.
	}

	const input = document.createElement('textarea')
	input.value = text
	input.style.cssText = 'position:fixed;opacity:0;pointer-events:none;'
	let previousFocus = document.activeElement
	while (previousFocus?.shadowRoot?.activeElement) {
		previousFocus = previousFocus.shadowRoot.activeElement
	}
	try {
		document.body.appendChild(input)
		input.select()
		// oxlint-disable-next-line typescript/no-deprecated -- Older Spotify clients lack clipboard access.
		return document.execCommand('copy')
	} catch {
		return false
	} finally {
		input.remove()
		if (
			previousFocus?.isConnected &&
			'focus' in previousFocus &&
			typeof previousFocus.focus === 'function'
		) {
			const focusable = previousFocus as HTMLElement
			focusable.focus({ preventScroll: true })
		}
	}
}
