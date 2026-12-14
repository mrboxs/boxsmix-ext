import type { D1Database, D1Meta } from '@cloudflare/workers-types'
import type {} from 'void'

declare module 'void' {
	interface CloudBindings {
		DB: D1Database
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
	BOXSMIX_GITHUB_TOKEN?: string
	DB: Database
	GENRE_WRITE_TOKEN?: string
}
