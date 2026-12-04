import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { attempt, browserDelay } from './effects.ts'

const RAW_URL =
	'https://raw.githubusercontent.com/mrboxs/boxsmix-ext/master/dist/boxsmix.js'
const DB_NAME = 'BoxsmixLoaderCache'
const STORE = 'cache'
const CACHE_KEY = 'main'
const BUILD_RE = /Boxsmix-Build: ([a-f0-9]{64})/
const MIN_BYTES = 50_000
const RANGE_BYTES = 4096
const IDB_TIMEOUT = 1500
const CHECK_TIMEOUT = 3000
const FETCH_TIMEOUT = 15_000
const RETRY_DELAYS = [2000, 5000, 10_000]

type CachedBundle = { version: string; blob: Blob; ts?: number }
type CacheInfo = { version: string; bytes: number; ts: number | null }

class LoaderError extends Data.TaggedError('LoaderError')<{
	message: string
	cause?: unknown
}> {}

declare global {
	interface Window {
		__BOXSMIX_LOADER_ACTIVE__?: boolean
		__BOXSMIX_LOADER__?: {
			clearCache(): Promise<boolean>
			getCacheInfo(): Promise<CacheInfo | null>
		}
	}
}

function parseVersion(text: string) {
	return BUILD_RE.exec(text)?.[1] ?? null
}

function parseBundle(text: string): CachedBundle | null {
	const version = parseVersion(text)
	if (text.length < MIN_BYTES || /^\s*</.test(text) || !version) return null
	const source = text.includes('//# sourceURL=')
		? text
		: `${text}\n//# sourceURL=boxsmix.js`
	return {
		version,
		blob: new Blob([source], { type: 'application/javascript' }),
	}
}

function isValidCache(value: unknown): value is CachedBundle {
	if (typeof value !== 'object' || value === null) return false
	const record = value as Partial<CachedBundle>
	return (
		typeof record.version === 'string' &&
		record.blob instanceof Blob &&
		record.blob.size >= MIN_BYTES
	)
}

const openDb = Effect.callback<IDBDatabase, LoaderError>((resume, signal) => {
	if (typeof indexedDB === 'undefined') {
		return resume(Effect.fail(new LoaderError({ message: 'No IndexedDB' })))
	}
	let blocked = false
	const request = indexedDB.open(DB_NAME, 1)
	request.onupgradeneeded = () => {
		if (!request.result.objectStoreNames.contains(STORE)) {
			request.result.createObjectStore(STORE)
		}
	}
	request.onsuccess = () => {
		if (blocked || signal.aborted) request.result.close()
		else resume(Effect.succeed(request.result))
	}
	request.onerror = () =>
		resume(
			Effect.fail(
				new LoaderError({
					message: 'Could not open cache',
					cause: request.error,
				})
			)
		)
	request.onblocked = () => {
		blocked = true
		resume(Effect.fail(new LoaderError({ message: 'IDB blocked' })))
	}
}).pipe(Effect.timeout(IDB_TIMEOUT), Effect.interruptible)

function cached<A>(
	operation: (db: IDBDatabase) => Effect.Effect<A, LoaderError>,
	fallback: A
) {
	return Effect.acquireUseRelease(
		openDb,
		(db) => operation(db).pipe(Effect.timeout(IDB_TIMEOUT)),
		(db) => Effect.sync(() => db.close())
	).pipe(Effect.catchCause(() => Effect.succeed(fallback)))
}

const readCache = cached(
	(db) =>
		Effect.callback<unknown, LoaderError>((resume) => {
			const request = db
				.transaction(STORE, 'readonly')
				.objectStore(STORE)
				.get(CACHE_KEY)
			request.onsuccess = () => {
				const record: unknown = request.result
				resume(Effect.succeed(record ?? null))
			}
			request.onerror = () =>
				resume(
					Effect.fail(
						new LoaderError({
							message: 'Could not read cache',
							cause: request.error,
						})
					)
				)
		}),
	null
)

function writeCache(record?: CachedBundle) {
	return cached(
		(db) =>
			Effect.callback<boolean, LoaderError>((resume) => {
				const tx = db.transaction(STORE, 'readwrite')
				const store = tx.objectStore(STORE)
				if (record) store.put({ ...record, ts: Date.now() }, CACHE_KEY)
				else store.delete(CACHE_KEY)
				tx.oncomplete = () => resume(Effect.succeed(true))
				tx.onerror = tx.onabort = () =>
					resume(
						Effect.fail(
							new LoaderError({ message: 'IDB aborted', cause: tx.error })
						)
					)
			}),
		false
	)
}

const clearCache = () => writeCache()

function fetchTextWithTimeout(
	url: string,
	options: RequestInit,
	timeout: number
) {
	return attempt(async (signal) => {
		const response = await fetch(url, { ...options, signal })
		if (!response.ok) {
			await response.body?.cancel()
			throw new LoaderError({ message: `HTTP ${response.status}` })
		}
		return { status: response.status, text: await response.text() }
	}).pipe(Effect.timeout(timeout))
}

function executeBlob(blob: Blob) {
	return Effect.acquireUseRelease(
		Effect.sync(() => URL.createObjectURL(blob)),
		(url) => attempt(() => import(url)),
		(url) => Effect.sync(() => URL.revokeObjectURL(url))
	)
}

function isReloadNav() {
	try {
		const navigation = performance.getEntriesByType('navigation').at(0) as
			| PerformanceNavigationTiming
			| undefined
		return navigation?.type === 'reload'
	} catch {
		return false
	}
}

const checkRemote = Effect.gen(function* () {
	const bucket = isReloadNav() ? Date.now() : Math.floor(Date.now() / 60_000)
	const { status, text } = yield* fetchTextWithTimeout(
		`${RAW_URL}?t=${bucket}`,
		{ headers: { Range: `bytes=0-${RANGE_BYTES}` }, cache: 'no-store' },
		CHECK_TIMEOUT
	)
	const version = parseVersion(text)
	return version
		? { version, bundle: status === 200 ? parseBundle(text) : null }
		: null
}).pipe(Effect.orElseSucceed(() => null))

const fetchBundle = (versionHint: string | null) =>
	Effect.gen(function* () {
		const query = versionHint
			? `v=${encodeURIComponent(versionHint)}`
			: `t=${Date.now()}`
		const { text } = yield* fetchTextWithTimeout(
			`${RAW_URL}?${query}`,
			{ cache: 'no-store' },
			FETCH_TIMEOUT
		)
		return (
			parseBundle(text) ??
			(yield* new LoaderError({ message: 'Invalid payload' }))
		)
	})

function runFresh(
	version: string | null,
	preloaded: CachedBundle | null,
	fallback: CachedBundle | null
) {
	return Effect.gen(function* () {
		const fresh = preloaded ?? (yield* fetchBundle(version))
		yield* executeBlob(fresh.blob)
		yield* writeCache(fresh)
		return true
	}).pipe(
		Effect.catchCause((error) =>
			Effect.gen(function* () {
				console.warn('[Boxsmix Loader] Fresh load failed:', error)
				if (!fallback) return false
				return yield* executeBlob(fallback.blob).pipe(
					Effect.as(true),
					Effect.catchCause((cacheError) =>
						Effect.gen(function* () {
							console.warn(
								'[Boxsmix Loader] Cached fallback failed:',
								cacheError
							)
							yield* clearCache()
							return false
						})
					)
				)
			})
		)
	)
}

const boot = Effect.gen(function* () {
	const cachedBundle = yield* readCache
	if (!isValidCache(cachedBundle)) {
		if (cachedBundle) yield* clearCache()
		return yield* runFresh(null, null, null)
	}
	if (navigator.onLine !== false) {
		const remote = yield* checkRemote
		if (remote && remote.version !== cachedBundle.version) {
			return yield* runFresh(remote.version, remote.bundle, cachedBundle)
		}
	}
	return yield* executeBlob(cachedBundle.blob).pipe(
		Effect.as(true),
		Effect.catchCause((error) =>
			Effect.gen(function* () {
				console.warn(
					'[Boxsmix Loader] Cached script failed, re-fetching:',
					error
				)
				yield* clearCache()
				return yield* runFresh(null, null, null)
			})
		)
	)
})

function retryOnReconnect() {
	let retrying = false
	const onOnline = () => {
		if (retrying) return
		retrying = true
		Effect.runFork(
			boot.pipe(
				Effect.tap((loaded) =>
					Effect.sync(() => {
						if (loaded) window.removeEventListener('online', onOnline)
					})
				),
				Effect.ensuring(
					Effect.sync(() => {
						retrying = false
					})
				)
			)
		)
	}
	window.addEventListener('online', onOnline)
}

export function startBoxsmixLoader() {
	if (window.__BOXSMIX_LOADER_ACTIVE__) return
	window.__BOXSMIX_LOADER_ACTIVE__ = true
	window.__BOXSMIX_LOADER__ = {
		clearCache: () => Effect.runPromise(clearCache()),
		getCacheInfo: () =>
			Effect.runPromise(
				Effect.map(readCache, (record) =>
					isValidCache(record)
						? {
								version: record.version,
								bytes: record.blob.size,
								ts: record.ts ?? null,
							}
						: null
				)
			),
	}

	Effect.runFork(
		Effect.gen(function* () {
			if (yield* boot) return
			for (const retryDelay of RETRY_DELAYS) {
				yield* browserDelay(retryDelay)
				if (yield* boot) return
			}

			yield* Effect.sync(retryOnReconnect)
		})
	)
}
