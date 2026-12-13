import { playlistToolsMenu } from '../../playlist/playlist-tools-menu.ts'
import { createLibraryMenu } from './controller.ts'
import { createMenuItems } from './items.ts'

type MenuActions = Omit<Parameters<typeof createMenuItems>[0], 'openMixTools'>
type LibraryMenuEntryDependencies = Omit<
	Parameters<typeof createLibraryMenu>[0],
	'items'
> & {
	actions: MenuActions
	hasTrash: boolean
}

export function createLibraryMenuEntry({
	actions,
	hasTrash,
	...controller
}: LibraryMenuEntryDependencies) {
	const closeBefore = (open: () => void) => () => {
		menu.close()
		open()
	}
	const items = createMenuItems(
		{
			...actions,
			openMixTools: closeBefore(() => playlistToolsMenu?.open(menu.button)),
			openGenreSettings: closeBefore(actions.openGenreSettings),
			createPlaylist: closeBefore(actions.createPlaylist),
			openDynamicPlaylists: closeBefore(actions.openDynamicPlaylists),
		},
		hasTrash
	)
	const menu = createLibraryMenu({ ...controller, items })
	return { menu, items }
}
