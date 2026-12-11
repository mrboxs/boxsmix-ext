import { expect, test, vi } from 'vite-plus/test'
import {
	decodeAudioFeaturesResponse,
	encodeAudioFeaturesRequest,
} from '../../src/spotify/extended-metadata.ts'
import { tempoForComparison } from '../../src/playback/dj-view.tsx'
import { createTrackMetadata } from '../../src/spotify/track-metadata.ts'

test('encodes the Spotify audio features request with repeated tracks', () => {
	const bytes = encodeAudioFeaturesRequest(
		'ID',
		'premium',
		Uint8Array.of(1, 2),
		['one', 'two']
	)
	expect(Buffer.from(bytes).toString('hex')).toBe(
		'0a110a02494412077072656d69756d1a020102' +
			'12180a1173706f746966793a747261636b3a6f6e65120308de01' +
			'12180a1173706f746966793a747261636b3a74776f120308de01'
	)
})

test('reads audio attributes while skipping missing tracks and unknown fields', () => {
	const bytes = Buffer.from(
		'10de011a30121173706f746966793a747261636b3a6f6e651a1b0a05617564696f' +
			'1212090000000000005e4021000000000000e83f' +
			'1a13121173706f746966793a747261636b3a74776f' +
			'1a22121373706f746966793a747261636b3a74687265651a0b120921000000000000e03f900305',
		'hex'
	)
	expect(
		decodeAudioFeaturesResponse(bytes).map(({ trackUri, attributes }) => [
			trackUri,
			Buffer.from(attributes).toString('hex'),
		])
	).toEqual([
		['spotify:track:one', '090000000000005e4021000000000000e83f'],
		['spotify:track:three', '21000000000000e03f'],
	])
	expect(() => decodeAudioFeaturesResponse(bytes.subarray(0, 5))).toThrow(
		'Invalid Spotify extended metadata response'
	)
})

const track = 'spotify:track:a'
const cacheKey = 'boxsmix:track-metadata:v1'

test.each([
	[139, 72, 144],
	[72, 139, 69.5],
	[128, 128, 128],
	[128, 124, 124],
	[140, 90, 90],
])('compares %s BPM against %s BPM using %s BPM', (current, next, expected) => {
	expect(tempoForComparison(current, next)).toBe(expected)
})

function setup() {
	const saved = new Map<string, string>()
	const fetch = vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined)
	const getAudioData = vi
		.fn<(uri: string) => Promise<unknown>>()
		.mockResolvedValue(undefined)
	const client = {
		Platform: { PlaylistAPI: { _metadataExtensionsAPI: { fetch } } },
		LocalStorage: {
			get: (key: string) => saved.get(key),
			set: (key: string, value: string) => void saved.set(key, value),
			remove: (key: string) => void saved.delete(key),
		},
		getAudioData,
	}
	return { saved, fetch, getAudioData, client }
}

function descriptor(name: string, weight: number, type: number, packed = true) {
	const text = new TextEncoder().encode(name)
	const score = new Uint8Array(4)
	new DataView(score.buffer).setFloat32(0, weight, true)
	const payload = [
		10,
		text.length,
		...text,
		21,
		...score,
		...(packed ? [26, 1, type] : [24, type]),
	]
	return [10, payload.length, ...payload]
}

test('loads native BPM, key, and ranked track genres once per URI', async () => {
	const { client, fetch, getAudioData, saved } = setup()
	fetch.mockResolvedValue({
		[track]: {
			222: {
				bpm: 128.25,
				key: { key: 'Bb', mode: 1, camelotKey: { value: '3A' } },
			},
			6: {
				value: Uint8Array.from([
					...descriptor('techno', 0.4, 1),
					...descriptor('energetic', 1, 2),
					...descriptor('deep_house', 0.8, 1, false),
					...descriptor('Techno', 0.6, 1),
				]),
			},
		},
	})
	const lookup = createTrackMetadata(client)
	expect(lookup(track)).toBeUndefined()
	expect(lookup(track)).toBeUndefined()
	const metadata = {
		bpm: 128.25,
		key: 'B♭ minor',
		camelot: '3A',
		genres: ['deep house', 'Techno'],
	}
	await vi.waitFor(() => expect(lookup(track)).toEqual(metadata))
	expect(fetch).toHaveBeenCalledExactlyOnceWith([track, 222, 6])
	expect(getAudioData).not.toHaveBeenCalled()
	expect(saved.has(cacheKey)).toBe(true)
	expect(createTrackMetadata(client)(track)).toEqual(metadata)
	expect(fetch).toHaveBeenCalledTimes(1)
})

test('uses audio analysis if the native metadata service fails', async () => {
	const { client, fetch, getAudioData, saved } = setup()
	fetch.mockRejectedValue(new Error('Metadata service unavailable'))
	getAudioData.mockResolvedValue({ track: { tempo: 92, key: 9, mode: 0 } })
	saved.set(
		cacheKey,
		JSON.stringify({
			[track]: {
				expiresAt: Date.now() - 1,
				metadata: { bpm: 120, genres: [] },
			},
		})
	)

	const lookup = createTrackMetadata(client)
	expect(lookup(track)).toBeUndefined()
	await vi.waitFor(() =>
		expect(lookup(track)).toEqual({
			bpm: 92,
			key: 'A minor',
			camelot: '8A',
			genres: [],
		})
	)
	expect(getAudioData).toHaveBeenCalledExactlyOnceWith(track)
})

test('leaves unsupported items and missing audio metadata empty', async () => {
	const { client, fetch, getAudioData, saved } = setup()
	const lookup = createTrackMetadata(client)
	expect(lookup('spotify:episode:a')).toBeNull()
	expect(lookup('spotify:local:artist:album:title:180')).toBeNull()
	expect(fetch).not.toHaveBeenCalled()

	getAudioData.mockResolvedValue({ track: { tempo: 0, key: -1, mode: 0 } })
	expect(lookup(track)).toBeUndefined()
	await vi.waitFor(() => expect(lookup(track)).toBeNull())
	expect(lookup(track)).toBeNull()
	expect(getAudioData).toHaveBeenCalledTimes(1)
	expect(saved.get(cacheKey)).toBe('{}')
})
