import { firstNonempty } from '../track-format.ts'
import type { DedicatedTrackSources, GenreCandidate } from './dependencies.ts'

export async function isTrackAvailable(
	track: Partial<GenreCandidate> | null | undefined,
	getTrackPlayability: DedicatedTrackSources['getTrackPlayability']
) {
	if (!track) return false
	const flags = [
		track.is_playable,
		track.isPlayable,
		track.playability?.playable,
	]
	if (flags.includes(false)) return false
	if (flags.includes(true)) return true
	const id = firstNonempty(track.id) ?? track.uri?.split(':')[2]
	if (!id) return false
	try {
		const playability = await getTrackPlayability(`spotify:track:${id}`)
		if (playability) return playability.playable === true
	} catch (error) {
		console.warn(`[BoxsMix] Failed to check availability for ${id}`, error)
	}
	return true
}
