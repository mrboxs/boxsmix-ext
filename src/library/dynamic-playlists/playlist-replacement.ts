import { wait } from '../effects.ts'

type PlaylistWrites = {
	clear: () => Promise<void>
	append: (batch: Array<string>) => Promise<void>
	readUris: () => Promise<ReadonlyArray<string>>
}

const BATCH_SIZE = 1500
const MAX_RETRIES = 10
const RETRY_DELAY_MS = 2000

export async function replaceDynamicPlaylistTracks(
	trackUris: Array<string>,
	{ clear, append, readUris }: PlaylistWrites
) {
	try {
		await clear()
	} catch (cause) {
		throw new Error('Could not clear the target playlist.', { cause })
	}

	for (let offset = 0; offset < trackUris.length; offset += BATCH_SIZE) {
		const batch = trackUris.slice(offset, offset + BATCH_SIZE)
		const end = offset + batch.length
		for (let attempt = 0; ; attempt++) {
			try {
				await append(batch)
				break
			} catch (cause) {
				await wait(RETRY_DELAY_MS)
				const actual = await readUris().catch((readError: unknown) => {
					throw new Error(
						'Could not verify the track batch on the target playlist.',
						{
							cause: readError,
						}
					)
				})
				const matches = actual.every((uri, index) => uri === trackUris[index])
				if (matches && actual.length === end) break

				// Retrying an ambiguous partial write could append duplicate tracks.
				if (!matches || actual.length !== offset || attempt === MAX_RETRIES) {
					throw new Error(
						'Could not finish adding tracks to the target playlist.',
						{ cause }
					)
				}
				await wait(RETRY_DELAY_MS * 2 ** attempt)
			}
		}
	}
}
