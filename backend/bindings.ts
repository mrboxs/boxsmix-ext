import type {
	D1Database,
	D1Meta,
	R2Bucket,
	R2HTTPMetadata,
	R2ObjectBody,
} from '@cloudflare/workers-types'
import type {} from 'void'

declare module 'void' {
	interface CloudBindings {
		DB: D1Database
		ATTACHMENTS: R2Bucket
		CHAT_ADMIN_PASSWORD?: string
		GENRE_WRITE_TOKEN?: string
	}
}

export interface PreparedStatement {
	bind(...values: Array<string | number | null>): PreparedStatement
	first<Row = Record<string, unknown>>(): Promise<Row | null>
	all<Row>(): Promise<{ results: Array<Row> }>
	run(): Promise<{ meta: Pick<D1Meta, 'changes'> }>
}

export interface Database {
	prepare(query: string): PreparedStatement
	batch<Row>(
		statements: Array<PreparedStatement>
	): Promise<Array<{ results: Array<Row> }>>
}

export interface BackendEnv {
	DB: Database
	ATTACHMENTS: {
		put(
			key: string,
			value: Uint8Array,
			options: { httpMetadata: R2HTTPMetadata }
		): Promise<unknown>
		delete(keys: Array<string>): Promise<void>
		get(
			key: string
		): Promise<Pick<R2ObjectBody, 'body' | 'writeHttpMetadata'> | null>
	}
	CHAT_ADMIN_PASSWORD?: string
	GENRE_WRITE_TOKEN?: string
}
