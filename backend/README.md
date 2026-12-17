# BoxsMix API

The extension uses this Cloudflare Worker for release checks, update history, shared genre metadata, sort counters, and provider lookups. The first migration creates an empty D1 database.

## Run locally

From the repository root, apply the local D1 migrations and start the Void API.

```sh
bunx void db migrate
vp run backend:dev
```

In another terminal:

```sh
curl http://127.0.0.1:8787/health
BOXSMIX_API_URL=http://127.0.0.1:8787 vp run build
```

Install the resulting `build/extension/boxsmix.js` into Spicetify to try the local API. Genre caching and counters require no provider keys. A build without `BOXSMIX_API_URL` skips backend requests.

Set these optional values in `.env` at the repository root to enable local integrations.

- `BOXSMIX_GITHUB_TOKEN` authenticates GitHub REST reads for both update feeds. Use a fine-grained token scoped to this repository with read-only Contents permission. Store it with `bunx void secret put BOXSMIX_GITHUB_TOKEN`. Without it, REST requests use the public quota. Atom requests never include the token.
- `GENRE_WRITE_TOKEN` enables trusted imports through `POST /metadata/genres` and `POST /metadata/sync/write`. Set the token as a Worker secret and send it as a bearer token from the trusted import client.

## Deploy on Cloudflare

The [Void config](../void.config.ts) targets the existing `boxsmix-api` Worker and `boxsmix` D1 database. Deploy from the repository root with a Cloudflare API token or a Void Cloudflare login.

```sh
bunx void cloudflare login
vp run backend:deploy
```

Void applies pending SQL migrations from `backend/db/migrations/`. Keep existing migration filenames so they match D1's migration history. Commit `void.lock.json` when Void updates it.

Set optional production credentials with `bunx void secret put KEY_NAME`. The extension can use the same API origin, `https://boxsmix-api.isntboxs.workers.dev`.

## Update service

- `GET /updates/latest` returns the latest stable GitHub release tag and the uploaded `boxsmix.js` asset's name, state and SHA-256 digest when available.
- `GET /updates/history` returns up to 15 recent changes to `dist/boxsmix.js` on `marketplace`. Each entry includes the commit SHA, message and author date.

Apply migration `0005_update_cache.sql` before serving these routes. Each feed has a shared D1 row. Marketplace history uses the `marketplace-history` cache key to keep older source commits out of the feed. A request refreshes it after five minutes. Only one Worker claims a refresh, and failed attempts back off for three minutes. While refreshing or if GitHub fails, the API can return the last successful result for up to 24 hours with `X-Boxsmix-Stale: 1`. Without a usable result it returns HTTP 503 and `Retry-After`.

For history, the Worker compares the ordered commit IDs from GitHub’s Atom feed for `marketplace/dist/boxsmix.js` with the cached rows and the deployment snapshot. A full match reuses the original messages and author dates without spending REST quota. If neither matches or the feed is unavailable, the Worker requests the current history from GitHub REST. Release metadata always uses REST.

The Cloudflare workflow uses its read-only GitHub token to prepare `BOXSMIX_HISTORY` at build time. Only public commit IDs, messages and author dates enter the Worker bundle. Local deployments without a snapshot can still revalidate cached history or fetch it through REST.

On the request that triggers a refresh, inspect `X-Boxsmix-Refresh` for the source (`atom`, `rest-auth` or `rest`) or the failure reason, such as `rate-limit`. Subsequent cache hits omit the header. A stale response still carries `X-Boxsmix-Stale: 1`.

The extension checks GitHub directly when built without a backend or when an older Worker returns 404. It still downloads releases from GitHub and verifies Marketplace bytes locally. The Worker never downloads or executes the extension.

## Data and providers

- The cache and counters start empty. To enable EveryNoise results, populate the `everynoise` table with a dataset you have permission to use, with one Spotify `artist_id` and a JSON array of genre names in `genres` per row.
- The Worker fills the shared genre cache from Deezer album lookups by ISRC. The extension reads this cache and keeps its own metadata locally. Rows written before verification was added stay out of shared lookups until replaced by a verified write.
- Spotify login and playback remain in the Spotify client.
