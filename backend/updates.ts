import {
	stableRelease,
	updateCommits,
	updateSources,
} from '../shared/api/updates.ts'
import type { UpdateFeed } from '../shared/api/updates.ts'
import type { Database } from './bindings.ts'
import { json } from './http.ts'

const freshFor = 300
const staleFor = 86400
const retryAfter = 180

type Entry = { payload: string | null; fetched_at: number; next_check: number }

async function fetchFeed(feed: UpdateFeed) {
	const response = await fetch(updateSources[feed], {
		headers: {
			'User-Agent': 'Boxsmix-update-service',
			Accept: 'application/vnd.github+json',
		},
		// Workers only supports follow and manual. The ok check rejects 3xx.
		redirect: 'manual',
		signal: AbortSignal.timeout(7000),
	})
	if (!response.ok) return
	const data: unknown = await response.json()
	return feed === 'latest' ? stableRelease(data) : updateCommits(data)
}

export async function updates(db: Database, feed: UpdateFeed) {
	const now = Math.floor(Date.now() / 1000)
	const read = () =>
		db
			.prepare(
				'SELECT payload, fetched_at, next_check FROM update_cache WHERE feed = ?'
			)
			.bind(feed)
			.first<Entry>()
	let row = await read()
	if (!row || row.next_check <= now) {
		// Claim one refresh across Worker instances. Failed attempts keep the retry deadline.
		const claim = await db
			.prepare(
				'INSERT INTO update_cache (feed,next_check) VALUES (?,?) ON CONFLICT(feed) DO UPDATE SET next_check=excluded.next_check WHERE next_check <= ? RETURNING feed'
			)
			.bind(feed, now + retryAfter, now)
			.first()
		if (claim) {
			const data = await fetchFeed(feed).catch((error: unknown) => {
				console.warn('GitHub update request failed', feed, error)
				return undefined
			})
			if (data) {
				await db
					.prepare(
						'UPDATE update_cache SET payload=?, fetched_at=?, next_check=? WHERE feed=? AND next_check=?'
					)
					.bind(
						JSON.stringify(data),
						now,
						now + freshFor,
						feed,
						now + retryAfter
					)
					.run()
				return json(data)
			}
		} else {
			row = await read()
		}
	}
	if (!row?.payload || now - row.fetched_at >= staleFor) {
		return Response.json(
			{ error: 'Updates temporarily unavailable' },
			{ status: 503, headers: { 'Retry-After': String(retryAfter) } }
		)
	}
	const response = new Response(row.payload, {
		headers: { 'Content-Type': 'application/json' },
	})
	if (now - row.fetched_at >= freshFor) {
		response.headers.set('X-Boxsmix-Stale', '1')
	}
	return response
}
