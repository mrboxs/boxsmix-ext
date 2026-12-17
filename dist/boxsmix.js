// Existing Marketplace installs remember @master/dist/boxsmix.js.
// Keep this URL working while the release bundle lives on @marketplace.
;(() => {
	const source = document.currentScript?.src ?? ''
	const match = /^https:\/\/(cdn\.jsdelivr\.(?:net|xyz))\/gh\/mrboxs\/boxsmix-ext@master\/dist\/boxsmix\.js(?:\?|$)/i.exec(source)
	if (!match) {
		console.warn('[Boxsmix] For a manual install, use the GitHub release or build/extension/boxsmix.js.')
		return
	}

	const path = '/gh/mrboxs/boxsmix-ext@marketplace/dist/boxsmix.js'
	if (window.__boxsmix || document.querySelector(`script[src*="${path}"]`)) return
	const script = document.createElement('script')
	script.src = `https://${match[1]}${path}?time=${Date.now()}`
	script.onerror = () => {
		const message = 'Boxsmix could not load the Marketplace release. Reload Spotify to retry.'
		console.warn('[Boxsmix]', message)
		window.Spicetify?.showNotification?.(message, true)
	}
	document.head.append(script)
})()
