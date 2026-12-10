import type { AudioStats } from '../dynamic-playlists/types.ts'
import type { VibeId } from './definitions.ts'

export type VibeScores = Partial<Record<VibeId, number>>

export type VibeTrack = {
	uri: string | null | undefined
	features: AudioStats
	vibeScores: VibeScores
}

export type VibeSource = {
	name: string
	coverImage: string | null
}
