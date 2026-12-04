import type { Spicetify } from '../spicetify.ts'

// Spotify ships the private APIs and their payloads with the desktop client.
// oxlint-disable-next-line typescript/no-explicit-any
export type ClientData = any

type SpotifyUri = {
	id?: string
	type: string
	uri?: string
	_hasBase62Id?: boolean
	category?: string
	toURI(): string
	toString(): string
	toURLPath(relative?: boolean): string
}

type UriApi = {
	fromString(uri: string): SpotifyUri | null
	isLocal(uri: string): boolean
	isLocalTrack(uri: string): boolean
	isPlaylistV1OrV2(uri: string): boolean
	isArtist(uri: string): boolean
	isAlbum(uri: string): boolean
	Type: Record<string, string>
}

export type BoxsmixHost = {
	React: NonNullable<ClientData>
	ReactDOM: NonNullable<ClientData>
	URI: UriApi
	GraphQL: {
		Definitions: Record<string, ClientData>
		Request(definition: ClientData, variables: object): Promise<ClientData>
	}
	Platform: Record<string, ClientData> & {
		PlaylistAPI: ClientData
	}
	Player: NonNullable<ClientData>
	LocalStorage: NonNullable<Spicetify['LocalStorage']>
	PopupModal: NonNullable<Spicetify['PopupModal']> & { hide(): void }
	showNotification(message: string, isError?: boolean, duration?: number): void
} & Record<string, ClientData>

type SpicetifyRuntime = {
	React?: unknown
	ReactDOM?: unknown
	GraphQL?: unknown
	Platform?: { PlaylistAPI?: { getContents?: unknown } }
	Player?: { addEventListener?: unknown }
}

export const readSpicetify = () => {
	const host: unknown = window.Spicetify
	return host as SpicetifyRuntime | undefined
}

export function hasPlaylistAPI(host: SpicetifyRuntime): host is BoxsmixHost {
	return typeof host.Platform?.PlaylistAPI?.getContents === 'function'
}
