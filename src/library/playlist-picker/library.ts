import type { BoxsmixHost, ClientData } from '../../spotify/host.ts'
import type { PlaylistSource } from '../playlist-sources.ts'

export async function readPlaylistSources(
  Spicetify: Pick<BoxsmixHost, 'Platform'>,
  getLocalFilesTracks: () => Promise<ReadonlyArray<unknown>>,
  LOCAL_FILES_COVER_URI: string,
): Promise<Array<PlaylistSource>> {
    try {
        const rootlist = await Spicetify.Platform.RootlistAPI.getContents();

        const enrichPlaylist = async (item) => {
            const images = item.images || [];
            if (images.length > 0 || item.imageUrl) {
                return {
                    uri: item.uri,
                    name: item.name,
                    info: 'Playlist',
                    coverUrl: images.length ? (images[images.length - 1] || images[0]).url : item.imageUrl,
                    type: 'playlist',
                    totalTracks: item.totalLength ?? item.trackCount ?? item.tracks?.totalCount,
                    addedAt: item.addedAt ? new Date(item.addedAt).getTime() : 0
                };
            }

            const fetchWithInternal = async () => {
                try {
                    const meta = await Spicetify.Platform.PlaylistAPI.getMetadata(item.uri);
                    const fetchedImages = meta.images || [];
                    return {
                        uri: item.uri,
                        name: item.name || meta.name,
                        info: 'Playlist',
                        coverUrl: fetchedImages.length ? (fetchedImages[fetchedImages.length - 1] || fetchedImages[0]).url : null,
                        type: 'playlist',
                        totalTracks: meta.totalLength,
                        addedAt: item.addedAt ? new Date(item.addedAt).getTime() : 0
                    };
                } catch (e) {
                    console.warn(`BoxsMix: Could not fetch metadata for playlist ${item.name}`, e);
                    return {
                        uri: item.uri,
                        name: item.name,
                        info: 'Playlist',
                        coverUrl: null,
                        type: 'playlist',
                        addedAt: item.addedAt ? new Date(item.addedAt).getTime() : 0
                    };
                }
            };

            return await fetchWithInternal();
        };

        const processItem = async (item) => {
            if (item.type === 'playlist') {
                return await enrichPlaylist(item);
            } else if (item.type === 'folder') {
                const childrenPromises = (item.items || []).map(child => processItem(child));
                const children = (await Promise.all(childrenPromises)).filter(Boolean);

                return {
                    uri: item.uri,
                    name: item.name,
                    info: 'Folder',
                    type: 'folder',
                    children: children,
                    addedAt: item.addedAt ? new Date(item.addedAt).getTime() : 0
                };
            }
            return null;
        };

        const rootPromises = rootlist.items.map(item => processItem(item));
        const hierarchy = (await Promise.all(rootPromises)).filter(Boolean);

        const specialCollections = [];
        let pinnedUris = new Set<ClientData>();

        try {
            const libSidebar = await Spicetify.Platform.LibraryAPI.getContents({ limit: 100 });

            libSidebar.items.forEach(i => {
                if (i.pinned) pinnedUris.add(i.uri);
            });

            const likedItem = libSidebar.items.find(i => i.uri === 'spotify:collection:tracks');
            if (likedItem) {
                specialCollections.push({
                    uri: likedItem.uri,
                    name: likedItem.name || "Liked Songs",
                    info: "Playlist",
                    coverUrl: likedItem.images?.[0]?.url || "https://misc.scdn.co/liked-songs/liked-songs-64.png",
                    type: "playlist",
                    totalTracks: likedItem.trackCount || 'N/A',
                    addedAt: Date.now() + 2000,
                    isPinned: likedItem.pinned
                });
            } else {
                specialCollections.push({
                    uri: "spotify:collection:tracks",
                    name: "Liked Songs",
                    info: "Playlist",
                    coverUrl: "https://misc.scdn.co/liked-songs/liked-songs-64.png",
                    type: "playlist",
                    totalTracks: 'N/A',
                    addedAt: Date.now() + 2000,
                    isPinned: true
                });
            }
        } catch(e) {
            specialCollections.push({
                uri: "spotify:collection:tracks",
                name: "Liked Songs",
                info: "Playlist",
                coverUrl: "https://misc.scdn.co/liked-songs/liked-songs-64.png",
                type: "playlist",
                totalTracks: 'N/A',
                addedAt: Date.now() + 2000,
                isPinned: true
            });
        }

        try {
            const localTracks = await getLocalFilesTracks();
            if (localTracks && localTracks.length > 0) {
                specialCollections.push({
                    uri: "spotify:collection:local-files",
                    name: "Local Files",
                    info: "Your local files",
                    coverUrl: LOCAL_FILES_COVER_URI,
                    type: "playlist",
                    totalTracks: localTracks.length,
                    addedAt: Date.now() + 1500,
                    isPinned: pinnedUris.has("spotify:collection:local-files")
                });
            }
        } catch (e) {
            console.warn("[BoxsMix] Failed to check Local Files for library list", e);
        }

        const applyPinned = (items) => {
            items.forEach(item => {
                if (pinnedUris.has(item.uri)) item.isPinned = true;
                if (item.children) applyPinned(item.children);
            });
        };
        applyPinned(hierarchy);

        const fetchAlbumsInternal = async () => {
            const resolvedAlbumsInternal = [];
            try {
                const libItems = await Spicetify.Platform.LibraryAPI.getContents({ limit: 100, sort: { field: "ADDED", order: "DESC" } });
                const albumItems = (libItems.items || []).filter(item => item.type === 'album' || (item.uri && item.uri.includes(':album:')));

                albumItems.forEach(item => {
                    const imageUrl = item.images?.length ? item.images[0].url : (item.image?.url || null);
                    resolvedAlbumsInternal.push({
                        uri: item.uri,
                        name: item.name,
                        info: `Album by ${item.artists ? item.artists.map(a => a.name).join(', ') : 'Unknown'}`,
                        coverUrl: imageUrl,
                        type: 'album',
                        totalTracks: item.trackCount ?? item.tracks?.totalCount,
                        isPinned: (item.pinned)
                    });
                });
            } catch (e) {
                console.warn("[BoxsMix] Internal Album fetch failed:", e);
            }
            return resolvedAlbumsInternal;
        };

        let resolvedAlbums = await fetchAlbumsInternal();
        return [...specialCollections, ...hierarchy, ...resolvedAlbums];

    } catch (error) {
        console.error("Failed to fetch user library:", error);
        return [];
    }
  }
