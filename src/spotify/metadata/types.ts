import type { Spicetify } from '../../types/spicetify.d.ts'

export type MetadataGraphQL = {
	Definitions: Record<string, unknown>
	Request<Data>(
		definition: unknown,
		variables: Record<string, unknown>
	): Promise<Spicetify.GraphQL.Response<Data> | null | undefined>
}

export type MetadataQuery = {
	extensionQuery: ReadonlyArray<{
		extensionKind: number
		entityUri: ReadonlyArray<string>
	}>
}

export type MetadataEntityExtension = {
	header?: { statusCode?: number; isEmpty?: boolean }
	entityUri?: string
	extensionData?: { value?: unknown }
}

export type MetadataResponse = {
	extension?: Array<{
		extensionKind: number
		entityExtension?: Array<MetadataEntityExtension>
	}>
}

export type MetadataClient = {
	fetch(query: MetadataQuery): PromiseLike<MetadataResponse>
}
