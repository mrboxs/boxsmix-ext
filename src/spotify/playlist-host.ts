import type { PlayerAPI, PlaylistAPI, Track } from './spicetify.ts'

type PlaylistMethods = Pick<PlaylistAPI, 'getContents' | 'move'>
const physicalMethods = new WeakMap<PlaylistMethods, PlaylistMethods>()

export function registerPhysicalPlaylistMethods(
	api: PlaylistMethods,
	methods: PlaylistMethods
) {
	physicalMethods.set(api, methods)
	return () => {
		if (physicalMethods.get(api) === methods) physicalMethods.delete(api)
	}
}

export function physicalPlaylistMethods(api: PlaylistMethods | undefined) {
	return api && physicalMethods.get(api)
}

type EnergyReader = (ids: Array<string>) => Promise<Map<string, number>>
const energyReaders = new WeakMap<PlaylistMethods, EnergyReader>()

export function registerPlaylistEnergy(
	api: PlaylistMethods,
	read: EnergyReader
) {
	energyReaders.set(api, read)
}

export function playlistEnergyReader(api: PlaylistMethods | undefined) {
	return api && energyReaders.get(api)
}

type Row = Pick<Track, 'uri' | 'uid'>
type PlaylistView = { uri: string; rows: ReadonlyArray<Row> }
const playback = new WeakMap<
	PlayerAPI,
	{ play: PlayerAPI['play']; view?: PlaylistView }
>()
const playlistOrigin = {
	featureIdentifier: 'playlist',
	referrerIdentifier: 'other',
}

export function registerPlaylistPlayback(
	player: PlayerAPI,
	play: PlayerAPI['play']
) {
	const registered = { play: play.bind(player) }
	playback.set(player, registered)
	return () => {
		if (playback.get(player) === registered) playback.delete(player)
	}
}

export function recordPlaylistView(player: PlayerAPI, view?: PlaylistView) {
	const host = playback.get(player)
	if (host) host.view = view
}

function viewIndex(view: PlaylistView, row: Row) {
	return view.rows.findIndex(
		({ uri, uid }) => uri === row.uri && (!row.uid || uid === row.uid)
	)
}

export function snapshotPlaylistView(
	player: PlayerAPI,
	uri: string | undefined,
	current: Row,
	next: Row
) {
	const view = playback.get(player)?.view
	if (!view || view.uri !== uri) return
	const index = viewIndex(view, current)
	if (index !== -1 && viewIndex(view, next) === index + 1) return view
}

export function playSavedPlaylistRow(player: PlayerAPI, uri: string, row: Row) {
	return resumePlaylistRow(player, uri, row, 0)
}

export function resumePlaylistRow(
	player: PlayerAPI,
	uri: string | undefined,
	row: Row,
	seekTo: number,
	view?: PlaylistView,
	paused = false
) {
	const play = playback.get(player)?.play ?? player.play.bind(player)
	const skipTo = { uri: row.uri, uid: row.uid }
	const options = paused ? { seekTo, paused } : { seekTo }
	if (view && view.uri === uri) {
		const index = viewIndex(view, row)
		if (index !== -1) {
			recordPlaylistView(player, view)
			return play(
				{
					uri,
					url: `context://${view.uri}`,
					pages: [{ items: view.rows }],
				},
				playlistOrigin,
				{ skipTo: { ...skipTo, index }, ...options }
			)
		}
	}
	recordPlaylistView(player)
	return play({ uri }, playlistOrigin, { skipTo, ...options })
}
