import type { PlaylistAPI } from '../spicetify.ts'

type PlaylistMethods = Pick<PlaylistAPI, 'getContents' | 'move'>
const physicalMethods = new WeakMap<PlaylistAPI, PlaylistMethods>()

export function registerPhysicalPlaylistMethods(
	api: PlaylistAPI,
	methods: PlaylistMethods
) {
	physicalMethods.set(api, methods)
}

export function physicalPlaylistMethods(api: PlaylistAPI | undefined) {
	return api && physicalMethods.get(api)
}
