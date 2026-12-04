import { readField, writeVarint } from '../protobuf.ts'
import { AUDIO_ATTRIBUTES_V2 } from '../track-metadata.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function bytesField(field: number, bytes: ReadonlyArray<number> | Uint8Array) {
	return [...writeVarint(field * 8 + 2), ...writeVarint(bytes.length), ...bytes]
}

export function encodeAudioFeaturesRequest(
	country: string,
	catalogue: string,
	taskId: Uint8Array,
	trackIds: ReadonlyArray<string>
) {
	const request = bytesField(1, [
		...bytesField(1, encoder.encode(country)),
		...bytesField(2, encoder.encode(catalogue)),
		...bytesField(3, taskId),
	])
	const query = bytesField(2, [8, ...writeVarint(AUDIO_ATTRIBUTES_V2)])
	for (const id of trackIds) {
		request.push(
			...bytesField(2, [
				...bytesField(1, encoder.encode(`spotify:track:${id}`)),
				...query,
			])
		)
	}
	return Uint8Array.from(request)
}

function* readBytesFields(bytes: Uint8Array) {
	for (let offset = 0; offset < bytes.length;) {
		const field = readField(bytes, offset)
		if (!field) throw new Error('Invalid Spotify extended metadata response')
		offset = field.end
		if (field.wire === 2) {
			yield [field.number, bytes.subarray(field.start, field.end)] as const
		}
	}
}

export function decodeAudioFeaturesResponse(bytes: Uint8Array) {
	const tracks: Array<{ trackUri: string; attributes: Uint8Array }> = []
	for (const [field, response] of readBytesFields(bytes)) {
		if (field !== 3) continue
		let trackUri = ''
		let wrapper: Uint8Array | undefined
		for (const [responseField, value] of readBytesFields(response)) {
			if (responseField === 2) trackUri = decoder.decode(value)
			if (responseField === 3) wrapper = value
		}
		if (!trackUri || !wrapper) continue
		let attributes: Uint8Array | undefined
		for (const [wrapperField, value] of readBytesFields(wrapper)) {
			if (wrapperField === 2) attributes = value
		}
		if (attributes) tracks.push({ trackUri, attributes })
	}
	return tracks
}
