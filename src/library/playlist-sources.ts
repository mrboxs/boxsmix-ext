export type PlaylistSource = {
	uri: string
	name?: string
	info?: string
	type?: string
	coverUrl?: string | null
	totalTracks?: string | number | null
	isStatic?: boolean
	children?: Array<PlaylistSource>
	addedAt?: number
	isPinned?: boolean
}

export type PlaylistSourcePickerOptions = {
	isMultiSelect?: boolean
	descriptionText?: string
	onCancel?: (() => void) | null
	isDynamic?: boolean
	validateSelection?: ((sources: Array<PlaylistSource>) => Promise<void>) | null
}

export type ShowChangeSourceModal = (
	title: string,
	library: Promise<Array<PlaylistSource>>,
	onSourceChanged: (sources: Array<PlaylistSource>) => void,
	options?: PlaylistSourcePickerOptions
) => Promise<void>
