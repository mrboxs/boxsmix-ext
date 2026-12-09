import { wait } from './effects.ts'

type PlaylistWrites = {
	clear?: () => Promise<void>
	append: (batch: Array<string>) => Promise<void>
	readUris: () => Promise<ReadonlyArray<string>>
	existingUris?: ReadonlyArray<string>
}

const BATCH_SIZE = 1500
const MAX_RETRIES = 10
const RETRY_DELAY_MS = 2000
const VERIFICATION_ATTEMPTS = 3
const VERIFICATION_TIMEOUT_MS = 8000

async function readAfterAppendError(readUris: PlaylistWrites['readUris']) {
	let lastError: unknown
	for (let attempt = 0; attempt < VERIFICATION_ATTEMPTS; attempt++) {
		await wait(RETRY_DELAY_MS)
		let timer: ReturnType<typeof setTimeout> | undefined
		try {
			const deadline = new Promise<never>((_resolve, reject) => {
				timer = setTimeout(
					() => reject(new Error('Playlist verification timed out.')),
					VERIFICATION_TIMEOUT_MS
				)
			})
			return await Promise.race([Promise.resolve().then(readUris), deadline])
		} catch (error) {
			lastError = error
		} finally {
			clearTimeout(timer)
		}
	}
	throw new Error('Could not verify the track batch on the target playlist.', {
		cause: lastError,
	})
}

export async function writePlaylistTracks(
	trackUris: Array<string>,
	{ clear, append, readUris, existingUris = [] }: PlaylistWrites
) {
	try {
		await clear?.()
	} catch (cause) {
		throw new Error('Could not clear the target playlist.', { cause })
	}

	const expected = [...existingUris, ...trackUris]
	for (let offset = 0; offset < trackUris.length; offset += BATCH_SIZE) {
		const batch = trackUris.slice(offset, offset + BATCH_SIZE)
		const start = existingUris.length + offset
		const end = start + batch.length
		for (let attempt = 0; ; attempt++) {
			try {
				await append(batch)
				break
			} catch (cause) {
				const actual = await readAfterAppendError(readUris)
				const matches = actual.every((uri, index) => uri === expected[index])
				if (matches && actual.length === end) break

				// Retrying an ambiguous partial write could append duplicate tracks.
				if (!matches || actual.length !== start || attempt === MAX_RETRIES) {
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
