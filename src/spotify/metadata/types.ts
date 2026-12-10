export type MetadataQuery = {
	extensionQuery: ReadonlyArray<{
		extensionKind: number
		entityUri: ReadonlyArray<string>
	}>
}

export type MetadataResponse = {
	extension?: Array<{
		extensionKind: number
		entityExtension?: Array<{
			header?: { statusCode?: number; isEmpty?: boolean }
			entityUri?: string
			extensionData?: { value?: unknown }
		}>
	}>
}

export type MetadataClient = {
	fetch(query: MetadataQuery): PromiseLike<MetadataResponse>
}
