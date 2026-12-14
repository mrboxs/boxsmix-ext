import { createTrackMetadata } from '../spotify/track-metadata.ts'
import { createMixIsland } from './mix-island.tsx'
import { createMixer } from './mixer.ts'
import type { Mixer } from './mixer.ts'
import { mountPanel } from './panel.ts'
import { mountPlaylistTools } from '../playlist/playlist-panel.ts'
import type { ReadySpicetify, Spicetify } from '../spotify/spicetify.ts'

declare global {
	interface Window {
		__boxsmix?: Mixer
	}
}

const RETRY_MS = 300
const MIXING_API_ATTEMPTS = 30
let attempts = 0

function ready(spicetify: Spicetify | undefined): spicetify is ReadySpicetify {
	return !!(
		spicetify?.PopupModal &&
		spicetify.LocalStorage &&
		typeof spicetify.Platform?.PlayerAPI?.getState === 'function'
	)
}

function initialize() {
	if (window.__boxsmix) return
	const spicetify = window.Spicetify
	if (!ready(spicetify)) {
		setTimeout(initialize, RETRY_MS)
		return
	}
	// The mixing service can register after the player, and some Spotify builds omit it.
	if (
		!spicetify.Platform.PlaylistMixingAPI &&
		++attempts < MIXING_API_ATTEMPTS
	) {
		setTimeout(initialize, RETRY_MS)
		return
	}

	const mixer = createMixer(spicetify)
	const lookup = createTrackMetadata(spicetify)
	mountPanel(spicetify, mixer, lookup)
	mixer.start(createMixIsland(spicetify, mixer, lookup))
	window.__boxsmix = mixer
	window.dispatchEvent(new Event('boxsmix-mixer-ready'))
	mountPlaylistTools(spicetify, mixer)
}

initialize()
