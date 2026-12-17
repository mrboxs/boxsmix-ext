import {
	stableRelease,
	updateCommits,
	updateSources,
} from '../shared/api/updates.ts'
import type { UpdateFeed } from '../shared/api/updates.ts'
import type { BackendEnv } from './bindings.ts'

const freshFor = 300
const staleFor = 86400
const retryAfter = 180

type Entry = { payload: string | null; fetched_at: number; next_check: number }

declare const __BOXSMIX_HISTORY__: unknown

// Atom exposes the same file history without consuming GitHub REST quota.
// Match every row before reusing the full messages and author dates.
async function verifiedHistory(payload: string | null | undefined) {
	const cached = payload ? updateCommits(JSON.parse(payload)) : undefined
	const snapshot = updateCommits(__BOXSMIX_HISTORY__)
	if (!cached?.length && !snapshot?.length) return
	const response = await fetch(
		'https://github.com/mrboxs/boxsmix-ext/commits/marketplace/dist/boxsmix.js.atom',
		{
			headers: {
				'User-Agent': 'Boxsmix-update-service',
				Accept: 'application/atom+xml',
			},
			redirect: 'manual',
			signal: AbortSignal.timeout(2500),
		}
	)
	if (!response.ok) return
	const xml = await response.text()
	const ids = Array.from(
		xml.matchAll(
			/<id>tag:github\.com,2008:Grit::Commit\/([0-9a-f]{40})<\/id>/g
		),
		(match) => match[1]
	).slice(0, 15)
	if (!xml.trimEnd().endsWith('</feed>') || ids.length === 0) return
	return [cached, snapshot].find(
		(rows) =>
			rows?.length === ids.length &&
			rows.every((row, index) => row.sha === ids[index])
	)
}

async function fetchFeed(
	feed: UpdateFeed,
	payload?: string | null,
	token?: string
) {
	if (feed === 'history') {
		const verified = await verifiedHistory(payload).catch(() => undefined)
		if (verified) return { data: verified, source: 'atom' }
	}
	const response = await fetch(updateSources[feed], {
		headers: {
			'User-Agent': 'Boxsmix-update-service',
			Accept: 'application/vnd.github+json',
			...(token ? { Authorization: 'Bearer ' + token } : {}),
		},
		// Workers only supports follow and manual. The ok check rejects 3xx.
		redirect: 'manual',
		signal: AbortSignal.timeout(7000),
	})
	if (!response.ok) {
		const reason =
			response.headers.get('x-ratelimit-remaining') === '0'
				? 'rate-limit'
				: 'http-' + response.status
		console.warn(
			'GitHub update failed',
			feed,
			reason,
			response.headers.get('x-github-request-id')
		)
		return { reason }
	}
	const data: unknown = await response.json()
	const parsed = feed === 'latest' ? stableRelease(data) : updateCommits(data)
	return parsed
		? { data: parsed, source: token ? 'rest-auth' : 'rest' }
		: { reason: 'invalid-data' }
}

export async function updates(env: BackendEnv, feed: UpdateFeed) {
	const db = env.DB
	// Never present cached master commits as Marketplace releases after migration.
	const cacheKey = feed === 'history' ? 'marketplace-history' : feed
	const now = Math.floor(Date.now() / 1000)
	const read = () =>
		db
			.prepare(
				'SELECT payload, fetched_at, next_check FROM update_cache WHERE feed = ?'
			)
			.bind(cacheKey)
			.first<Entry>()
	let row = await read()
	const headers = new Headers()
	if (!row || row.next_check <= now) {
		// Claim one refresh across Worker instances. Failed attempts keep the retry deadline.
		const claim = await db
			.prepare(
				'INSERT INTO update_cache (feed,next_check) VALUES (?,?) ON CONFLICT(feed) DO UPDATE SET next_check=excluded.next_check WHERE next_check <= ? RETURNING feed'
			)
			.bind(cacheKey, now + retryAfter, now)
			.first()
		if (claim) {
			const result = await fetchFeed(
				feed,
				row?.payload,
				env.BOXSMIX_GITHUB_TOKEN
			).catch((error: unknown) => {
				console.warn(
					'GitHub update request failed',
					feed,
					error instanceof Error ? error.name : 'UnknownError'
				)
				return {
					source: undefined,
					reason:
						error instanceof DOMException && error.name === 'TimeoutError'
							? 'timeout'
							: 'request-error',
				}
			})
			if (result.source !== undefined) {
				const { data } = result
				await db
					.prepare(
						'UPDATE update_cache SET payload=?, fetched_at=?, next_check=? WHERE feed=? AND next_check=?'
					)
					.bind(
						JSON.stringify(data),
						now,
						now + freshFor,
						cacheKey,
						now + retryAfter
					)
					.run()
				return Response.json(data, {
					headers: { 'X-Boxsmix-Refresh': result.source },
				})
			}
			headers.set('X-Boxsmix-Refresh', result.reason)
		} else {
			row = await read()
		}
	}
	if (!row?.payload || now - row.fetched_at >= staleFor) {
		headers.set('Retry-After', String(retryAfter))
		return Response.json(
			{ error: 'Updates temporarily unavailable' },
			{ status: 503, headers }
		)
	}
	headers.set('Content-Type', 'application/json')
	const response = new Response(row.payload, { headers })
	if (now - row.fetched_at >= freshFor) {
		response.headers.set('X-Boxsmix-Stale', '1')
	}
	return response
}
