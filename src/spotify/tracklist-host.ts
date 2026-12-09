type Playability = {
	isPlayable?: boolean
	is_playable?: boolean
	playable?: boolean
	playability?: { playable?: boolean }
}

type TracklistTrack = Playability & {
	uri: string
	name: string
	artists: Array<{ name?: string; id?: string | null; uri?: string | null }>
	album?: {
		id?: string | null
		uri?: string | null
		name?: string
		release_date?: string | null
	}
}

type TracklistProps = Playability & {
	columnType?: string
	itemsCache?: { invalidateCache?: () => void }
	uri?: string
	item?: Partial<TracklistTrack>
	track?: Partial<TracklistTrack>
	children?: TracklistChild | Array<TracklistChild>
}

type TracklistChild = {
	props?: TracklistProps & {
		value?: { spec?: { _path?: Array<{ uri?: string }> } }
	}
}

type TracklistFiber = {
	memoizedProps?: TracklistProps
	pendingProps?: TracklistProps
	stateNode?: unknown
	return?: TracklistFiber
}

export function readReactField(element: Element, prefix: string): unknown {
	const key = Object.keys(element).find((field) => field.startsWith(prefix))
	return key ? (element as unknown as Record<string, unknown>)[key] : undefined
}

export function readTracklistFiber(element: Element) {
	return readReactField(element, '__reactFiber$') as TracklistFiber | undefined
}

function isTrackUri(uri: unknown): uri is string {
	return (
		typeof uri === 'string' &&
		(uri.startsWith('spotify:track:') || uri.startsWith('spotify:local:'))
	)
}

function isTracklistTrack(value: unknown): value is TracklistTrack {
	return Boolean(
		value &&
		typeof value === 'object' &&
		'uri' in value &&
		isTrackUri(value.uri) &&
		'name' in value &&
		typeof value.name === 'string' &&
		value.name &&
		'artists' in value &&
		Array.isArray(value.artists)
	)
}

const childKeys = new Set(['children', 'props', 'value', 'item', 'track'])

function findInReactProps<Result>(
	root: unknown,
	read: (value: object) => Result | undefined,
	maxDepth: number,
	visited = new Set<object>()
): Result | undefined {
	if (!root || typeof root !== 'object' || maxDepth <= 0 || visited.has(root)) {
		return
	}
	visited.add(root)
	const result = read(root)
	if (result !== undefined) return result
	for (const [key, child] of Object.entries(root) as Array<[string, unknown]>) {
		if (!childKeys.has(key) && Number.isNaN(Number(key))) continue
		const match = findInReactProps(child, read, maxDepth - 1, visited)
		if (match !== undefined) return match
	}
}

function findTrack(value: object) {
	if (isTracklistTrack(value)) return value
	if ('item' in value && isTracklistTrack(value.item)) return value.item
}

export function getTrackDataObject(
	row: HTMLElement,
	isLocalTrack: (uri: string) => boolean
): TracklistTrack | null {
	const props = findInReactProps(
		readReactField(row, '__reactProps$'),
		findTrack,
		10
	)
	if (props) return props

	let fiber = readTracklistFiber(row)
	for (let depth = 0; fiber && depth < 10; depth++, fiber = fiber.return) {
		const match =
			findInReactProps(fiber.memoizedProps, findTrack, 6) ??
			findInReactProps(fiber.pendingProps, findTrack, 6)
		if (match) return match
	}

	const uri = row.dataset.spTrackUri ?? getTracklistTrackUri(row)
	if (!uri) return null
	const local = isLocalTrack(uri)
	let name = ''
	let artistName = ''
	let albumName = ''
	let albumUri: string | null = null
	if (local) {
		const parts = uri.split(':')
		if (parts.length >= 6) {
			artistName = decodePart(parts[2])
			albumName = decodePart(parts[3])
			name = decodePart(parts[4])
		}
	}
	const titleCell = row.querySelector(
		'[role="gridcell"][aria-colindex="2"], .main-trackList-rowSectionStart'
	)
	if (titleCell && !name) {
		name =
			titleCell
				.querySelector(
					'a[href*="/track/"], .main-trackList-rowTitle, div[data-encore-id="text"], .standalone-ellipsis-one-line'
				)
				?.textContent.trim() ?? ''
	}
	const artists: TracklistTrack['artists'] = []
	for (const artist of row.querySelectorAll('a[href*="/artist/"]')) {
		const text = artist.textContent.trim()
		if (!text) continue
		const id = artist.getAttribute('href')?.split('/artist/')[1]?.split('?')[0]
		artists.push({
			name: text,
			id: id ?? null,
			uri: id ? `spotify:artist:${id}` : null,
		})
	}
	if (
		artists.length === 0 &&
		!artistName &&
		titleCell &&
		!row.querySelector('a[href*="/artist/"]')
	) {
		const texts = Array.from(
			titleCell.querySelectorAll('[data-encore-id="text"]')
		).filter(
			(element) =>
				!element.querySelector(
					'[data-encore-id="text"], [data-encore-id="tagIcon"], [aria-label="Explicit"]'
				) &&
				!element.closest(
					'[data-encore-id="tagIcon"], [aria-label="Explicit"]'
				) &&
				element.textContent.trim()
		)
		if (texts.length > 1) artistName = texts.at(-1)?.textContent.trim() ?? ''
	}
	if (artists.length === 0 && artistName) artists.push({ name: artistName })
	const album = row.querySelector('a[href*="/album/"]')
	if (album) {
		albumName = album.textContent.trim()
		const id = album.getAttribute('href')?.split('/album/')[1]?.split('?')[0]
		if (id) albumUri = `spotify:album:${id}`
	} else if (!albumName && local) {
		albumName =
			row
				.querySelector('[role="gridcell"][aria-colindex="3"]')
				?.textContent.trim() ?? ''
	}
	if (!name || (!local && artists.length === 0)) return null
	return {
		uri,
		name,
		artists,
		isPlayable: getTrackRowPlayable(row),
		album: {
			name: albumName.length > 0 ? albumName : 'Unknown Album',
			uri: albumUri,
			id: albumUri?.split(':')[2] ?? null,
		},
	}
}

function decodePart(part: string) {
	const text = part.replace(/\+/g, ' ')
	try {
		return decodeURIComponent(text).trim()
	} catch {
		return text.trim()
	}
}

export function getTrackRowPlayable(
	row: HTMLElement,
	props?: Playability | null
) {
	if (props) {
		const flags = [
			props.isPlayable,
			props.is_playable,
			props.playable,
			props.playability?.playable,
		]
		if (flags.includes(false)) return false
		if (flags.includes(true)) return true
	}
	let fiber = readTracklistFiber(row)
	for (let depth = 0; fiber && depth < 12; depth++, fiber = fiber.return) {
		for (const value of [fiber.memoizedProps, fiber.pendingProps]) {
			if (!value) continue
			const direct =
				value.isPlayable ?? value.playable ?? value.playability?.playable
			if (typeof direct === 'boolean') return direct
			const item = value.item ?? value.track
			const nested =
				item?.isPlayable ?? item?.playable ?? item?.playability?.playable
			if (typeof nested === 'boolean') return nested
		}
	}
	return (
		!row.matches('.main-trackList-disabled, [aria-disabled="true"]') &&
		!row.querySelector('.main-trackList-disabled')
	)
}

function readTrackUri(object: object) {
	if ('uri' in object && isTrackUri(object.uri)) return object.uri
}

function firstChild(props: TracklistProps | undefined) {
	return Array.isArray(props?.children) ? props.children[0] : props?.children
}

export function getTracklistTrackUri(row: HTMLElement): string | null {
	try {
		const uri = findInReactProps(
			readReactField(row, '__reactProps$'),
			readTrackUri,
			10
		)
		if (uri) return uri
		for (const element of [
			row,
			row.firstElementChild,
			row.querySelector('button[aria-label^="Play "]'),
		]) {
			if (!element) continue
			let fiber = readTracklistFiber(element)
			for (let depth = 0; fiber && depth < 8; depth++, fiber = fiber.return) {
				const pending = fiber.pendingProps
				const memo = fiber.memoizedProps
				const ownUri = [
					pending?.uri,
					memo?.uri,
					pending?.item?.uri,
					memo?.item?.uri,
					pending?.track?.uri,
					memo?.track?.uri,
				].find(isTrackUri)
				if (ownUri) return ownUri
				const props = (firstChild(pending) ?? firstChild(memo))?.props
				const contextUri = props?.value?.spec?._path?.[0]?.uri
				if (isTrackUri(contextUri)) return contextUri
				const nested = findInReactProps(props, readTrackUri, 10)
				if (nested) return nested
			}
		}
		const link = row.querySelector('a[href*="/track/"]')
		const id = link?.getAttribute('href')?.split('/track/')[1]?.split('?')[0]
		return id ? `spotify:track:${id}` : null
	} catch {
		return null
	}
}
