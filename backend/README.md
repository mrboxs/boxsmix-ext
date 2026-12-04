# BoxsMix API

The extension uses this Cloudflare Worker for chat, shared genre metadata, sort counters, and provider lookups. The first migration creates an empty D1 database. Each installation generates a new chat identity scoped to the configured API origin.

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

Install the resulting `dist/boxsmix.js` into Spicetify to try the local API. Chat, genre caching, and counters require no provider keys. A build without `BOXSMIX_API_URL` skips backend requests.

Set these optional values in `.env` at the repository root to enable local integrations.

- `GEMINI_API_KEY` enables hosted AI Pick. Users can enter their own Gemini API key in the extension settings.
- `CHAT_ADMIN_PASSWORD` enables chat moderation. Use a strong random password and enter it as `/admin <password>` in the chat's display-name dialog.
- `GENRE_WRITE_TOKEN` enables trusted imports through `POST /metadata/genres` and `POST /metadata/sync/write`. Set the token as a Worker secret and send it as a bearer token from the trusted import client.

## Deploy on Cloudflare

The [Void config](../void.config.ts) targets the existing `boxsmix-api` Worker, `boxsmix` D1 database, and `boxsmix-chat-attachments` R2 bucket. Deploy from the repository root with a Cloudflare API token or a Void Cloudflare login.

```sh
bunx void cloudflare login
vp run backend:deploy
```

Void applies pending SQL migrations from `backend/db/migrations/`. Keep existing migration filenames so they match D1's migration history. Commit `void.lock.json` when Void updates it.

Set optional production credentials with `bunx void secret put KEY_NAME`. The extension can use the same API origin, `https://boxsmix-api.isntboxs.workers.dev`.

## Data and providers

- Chat is public within the configured BoxsMix instance. D1 stores messages and R2 stores attachments. The installation's random local token authorizes edits and deletes for its messages.
- The cache and counters start empty. To enable EveryNoise results, populate the `everynoise` table with a dataset you have permission to use, with one Spotify `artist_id` and a JSON array of genre names in `genres` per row.
- The Worker fills the shared genre cache from Deezer album lookups by ISRC. The extension reads this cache and keeps its own metadata locally. Rows written before verification was added stay out of shared lookups until replaced by a verified write.
- Lyrics come from LRCLIB. Spotify login and playback remain in the Spotify client.
