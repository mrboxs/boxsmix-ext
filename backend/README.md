# BoxsMix API

The extension uses this Cloudflare Worker for chat, shared genre metadata, sort counters, and provider lookups. The first migration creates an empty D1 database. Each installation generates a new chat identity scoped to the configured API origin.

## Run locally

From the root of the extension repository, run these in separate terminals as needed.

```sh
cd backend
bunx wrangler@4.171.0 d1 migrations apply boxsmix --local
bunx wrangler@4.171.0 dev --ip 127.0.0.1 --port 8787
```

```sh
curl http://127.0.0.1:8787/health
BOXSMIX_API_URL=http://127.0.0.1:8787 vp run build
```

Install the resulting `dist/boxsmix.js` into Spicetify to try the local API. Chat, genre caching, and counters require no provider keys. A build without `BOXSMIX_API_URL` skips backend requests.

To try provider integrations locally, set these optional values in `backend/.dev.vars`.

- `LASTFM_API_KEY` enables Last.fm metadata and scrobble lookups.
- `GEMINI_API_KEY` enables hosted AI Pick. Users can enter their own Gemini API key in the extension settings.
- `CHAT_ADMIN_PASSWORD` enables chat moderation. Use a strong random password and enter it as `/admin <password>` in the chat's display-name dialog.

## Deploy on Cloudflare

Run these commands from `backend/`.

```sh
bunx wrangler@4.171.0 login
bunx wrangler@4.171.0 d1 create boxsmix
bunx wrangler@4.171.0 r2 bucket create boxsmix-chat-attachments
```

Set `database_id` in `wrangler.jsonc` to the ID returned by D1. Then apply the migration and deploy.

```sh
bunx wrangler@4.171.0 d1 migrations apply boxsmix --remote
bunx wrangler@4.171.0 deploy
```

Set any optional credentials with `bunx wrangler@4.171.0 secret put KEY_NAME`. Build the extension from the repository root with `BOXSMIX_API_URL` set to the HTTPS Worker origin reported by Wrangler. Distribute that build to connect users to the deployed backend.

## Data and providers

- Chat is public within the configured BoxsMix instance. D1 stores messages and R2 stores attachments. The installation's random local token authorizes edits and deletes for its messages.
- The cache and counters start empty. The `everynoise` table also starts empty. To enable EveryNoise results, populate it with a dataset you have permission to use, with one Spotify `artist_id` and a JSON array of genre names in `genres` per row.
- Deezer genre lookup uses the track's ISRC and the album's genre list. Last.fm comments, neighbours, and obsessions require public page access. Last.fm served a challenge page in local testing, so those features could not retrieve data. The Last.fm API returns current listener and play counts. Historical chart points are unavailable.
- Lyrics come from LRCLIB. Spotify login and playback remain in the Spotify client.
