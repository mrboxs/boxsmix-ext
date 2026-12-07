type PlaylistToolsMenu = {
	open(trigger: HTMLButtonElement): void
	close(): void
}

export let playlistToolsMenu: PlaylistToolsMenu | undefined

export function registerPlaylistToolsMenu(menu: PlaylistToolsMenu) {
	playlistToolsMenu = menu
}
