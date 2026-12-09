import { wait } from '../effects.ts'
import type { Notify, PlaylistRow } from './types.ts'

type QueuedTrack = {
	contextTrack: { uri: string; uid: string; metadata: { is_queued: string } }
	removed: Array<unknown>
	blocked: Array<unknown>
	provider: string
}

export type QueuePlayerAPI = {
	_state?: { item?: { uri: string }; sessionId?: string }
	_queue?: {
		_queue: { queueRevision: string; nextTracks?: Array<QueuedTrack> }
		_client?: {
			setQueue(request: {
				nextTracks: Array<QueuedTrack>
				prevTracks: Array<QueuedTrack>
				queueRevision: string
			}): Promise<unknown>
		}
	}
	updateContext(
		sessionId: string,
		context: { uri: string; url: string }
	): Promise<unknown>
}

type QueueDependencies = {
	getPlayerAPI: () => QueuePlayerAPI | undefined
	player: { next(): void | Promise<void> } | undefined
	getEnergyWaveShuffle: () => boolean
	notify: Notify
}

export function createPlaylistQueue({
	getPlayerAPI,
	player,
	getEnergyWaveShuffle,
	notify,
}: QueueDependencies) {
	return async function setQueueFromTracks(
		tracks: ReadonlyArray<PlaylistRow>,
		contextUri?: string | null,
		source = 'default'
	) {
		const api = getPlayerAPI()
		const queue = api?._queue
		const state = api?._state
		if (!api || !queue?._client || !state || !player) {
			notify('Player API components missing for queue operation.', true)
			console.error('Player API components missing for queue operation.')
			return
		}

		const currentUri = state.item?.uri
		const shuffled = source === 'shuffle'
		let tracksToPlay = [...tracks]
		if (shuffled) {
			const first = tracksToPlay[0]
			if (tracksToPlay.length > 1 && first.uri === currentUri) {
				tracksToPlay = [...tracksToPlay.slice(1), first]
			}
		} else if (currentUri) {
			tracksToPlay = tracksToPlay.filter((track) => track.uri !== currentUri)
		}
		if (tracksToPlay.length === 0) {
			notify('No tracks to add to the queue.', false, 3000)
			return
		}

		try {
			const uris = [...tracksToPlay.map(({ uri }) => uri), 'spotify:delimiter']
			const nextTracks = uris.map((uri) => ({
				contextTrack: { uri, uid: '', metadata: { is_queued: 'false' } },
				removed: [],
				blocked: [],
				provider: 'context',
			}))
			await Promise.all([
				queue._client.setQueue({
					nextTracks,
					prevTracks: [],
					queueRevision: queue._queue.queueRevision,
				}),
				contextUri && state.sessionId
					? api.updateContext(state.sessionId, {
							uri: contextUri,
							url: `context://${contextUri}`,
						})
					: undefined,
			])

			const expectedUri = uris[0]
			const deadline = Date.now() + 15000
			while (
				api._queue?._queue.nextTracks?.[0]?.contextTrack.uri !== expectedUri
			) {
				if (Date.now() >= deadline) {
					console.warn(
						'[BoxsMix] Timed out waiting for queue to update. Playback may not start automatically.'
					)
					break
				}
				await wait(100)
			}

			await player.next()
			const count = tracksToPlay.length
			const trackWord = count === 1 ? 'track' : 'tracks'
			notify(
				shuffled
					? `Shuffled ${count} ${trackWord}${getEnergyWaveShuffle() ? ' with Vibe & Flow' : ''} and added to queue.`
					: 'Sorted tracks added to queue.'
			)
		} catch (error) {
			console.error('Error setting queue with internal method:', error)
			notify('Failed to set the playback queue.', true)
			throw error
		}
	}
}
