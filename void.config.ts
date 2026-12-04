import { defineConfig } from 'void/config'

export default defineConfig({
	sourceDir: 'backend',
	target: 'cloudflare',
	inference: {
		appType: 'void',
		bindings: { db: 'DB', storage: 'ATTACHMENTS' },
	},
	worker: {
		compatibility_date: '2026-12-04',
	},
	cloudflare: {
		name: 'boxsmix-api',
		account_id: 'af82eb1ef0fd1d756fe34d59260dd2ec',
		workers_dev: true,
		preview_urls: true,
		routes: [],
		d1_databases: [
			{
				binding: 'DB',
				database_name: 'boxsmix',
				database_id: 'e770ce65-de19-471a-ae74-aef80f106882',
				migrations_dir: 'backend/db/migrations',
			},
		],
		r2_buckets: [
			{ binding: 'ATTACHMENTS', bucket_name: 'boxsmix-chat-attachments' },
		],
	},
})
