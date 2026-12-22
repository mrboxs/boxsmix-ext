# Boxsmix

![Boxsmix for Spotify Desktop, with two waveforms meeting at a beat-matched overlap](assets/banner.svg)

Boxsmix is a Spicetify extension that mixes consecutive tracks in Spotify Desktop. It uses Spotify's native beat-matched transitions on supported Premium playback and offers a one-track-at-a-time fade for Spotify Free. It also includes tools for sorting, filtering, analyzing, and managing your library.

[Install](#install) · [Using Boxsmix](#using-boxsmix) · [Settings](#settings) · [How it works](#how-it-works) · [Troubleshooting](#troubleshooting)

[Banner preview in PNG](assets/preview.png)

## Features

- **Native transitions.** Play Spotify's overlap for a specific pair of tracks, including beat alignment and tempo adjustment when Spotify provides them.
- **Beat-match length.** Use Auto or request 2, 4, 8, or 16 bars. Boxsmix looks for Spotify mixes that match your length and tempo settings.
- **Smooth fade.** Fade out, advance to the next track, and fade in. Use Spotify's mix and entry points when available.
- **DJ metadata.** Compare BPM, musical key, Camelot notation, and track genres for the current and next songs.
- **Live mix controls.** See the next mix point on the seek bar and in the panel, jump to it with **Mix now**, or skip the transition for the current pair.
- **History and notifications.** See the last 12 mixes and all-time totals. Choose a Spotify toast or Dynamic Island with album artwork, ambient color and live mix progress.

## Library tools

Open **BoxsMix** on a playlist, album, artist page, Liked Songs, or Local Files for extra columns, playlist analysis, dynamic playlists, and genre filtering.

## Install

**You need**

1. The [Spotify desktop app](https://www.spotify.com/download/). On Windows, use the installer from Spotify's website.
2. [Spicetify](https://spicetify.app/docs/getting-started) installed and applied at least once.

If you already use DJ Mix, [disable it first](#switch-from-dj-mix).

### Spicetify Marketplace

1. Open **Marketplace** in Spotify's sidebar and select **Extensions**.
2. Search for **Boxsmix** and click **Install**. If it doesn't appear, change **Sort by** to **Last Updated**.

Need Marketplace? Follow the [Spicetify Marketplace installation guide](https://spicetify.app/docs/customization/marketplace#installation).

If you previously installed Boxsmix manually, run `spicetify config extensions boxsmix.js-` and `spicetify apply` before installing through Marketplace.

### Manual installation

Download [boxsmix.js](https://github.com/mrboxs/boxsmix-ext/releases/latest/download/boxsmix.js) from GitHub Releases. Starting with the first release after v0.2.2, download [boxsmix.js.sha256](https://github.com/mrboxs/boxsmix-ext/releases/latest/download/boxsmix.js.sha256) from the same release and verify the file before installing.

- Linux · Run `sha256sum -c boxsmix.js.sha256`.
- macOS · Run `shasum -a 256 -c boxsmix.js.sha256`.
- PowerShell · Compare `(Get-FileHash ./boxsmix.js -Algorithm SHA256).Hash` with the first value in `boxsmix.js.sha256`.

If the checksums differ, stop and download both files again from the same release. Run the commands for your platform from the download folder.

#### Linux and macOS

```sh
extensions_dir="$(dirname "$(spicetify -c)")/Extensions"
mkdir -p "$extensions_dir"
cp boxsmix.js "$extensions_dir/boxsmix.js"
spicetify config extensions boxsmix.js
spicetify apply
```

#### Windows (PowerShell)

```powershell
$extensionsDir = Join-Path (Split-Path (spicetify -c)) 'Extensions'
New-Item -ItemType Directory -Force -Path $extensionsDir | Out-Null
Copy-Item .\boxsmix.js (Join-Path $extensionsDir 'boxsmix.js') -Force
spicetify config extensions boxsmix.js
spicetify apply
```

If you used the retired auto-updating loader, follow the manual installation steps and run `spicetify config extensions boxsmix-loader.mjs-` before `spicetify apply`.

### Switch from DJ Mix

Remove DJ Mix from **Marketplace → Installed**, or run `spicetify config extensions djmix.js-` and `spicetify apply` if you installed it manually. Boxsmix reads compatible DJ Mix settings, recent mixes, and totals on startup when its own saved values are missing.

### Update or uninstall

Open **Update Center** at the bottom of the Mix panel or in **BoxsMix Settings** to see the installed version, check GitHub Releases and read release notes. Boxsmix checks at startup and every six hours. The Boxsmix API shares release and history checks across installations for five minutes. If GitHub is unavailable, the panel labels cached results and waits for a fresh check before offering an update. Both entry points show available updates. **Update History** in the Mix panel shows recent releases published to Marketplace. Use **Check again** to retry after a connection error or GitHub rate limit.

- **Marketplace** · Choose **Reload Spotify** after the CDN file matches the release checksum. Reloading interrupts playback. Boxsmix checks the release and checksum again when you click reload. If the CDN is still refreshing, wait a few minutes and try again. To uninstall, use **Marketplace → Installed**.
- **Manual** · Choose **Download boxsmix.js**, then repeat the [copy and apply steps](#manual-installation). The extension cannot replace a local file itself.

**Upgrading an existing Marketplace install** · Restart Spotify once, even if v0.2.2 shows a manual download or cannot verify the update. Older installs keep their saved URL on `master`, which now forwards to the published bundle on `marketplace`. This leaves your settings intact. If you switch between manual and Marketplace installs, remove the previous installation first to prevent duplicate playback controls.

If you have an older build without Update Center, restart Spotify for a Marketplace install or follow the manual steps above.

To uninstall a manual copy, run:

```sh
spicetify config extensions boxsmix.js-
spicetify apply
```

## Using Boxsmix

![Illustrated Boxsmix panel with a countdown and DJ metadata, plus green Beat-match and blue Smooth fade seek-bar markers](assets/panel.svg)

Start a playlist or album in Spotify Desktop and select the **Boxsmix** button beside **Queue** in the playbar. The panel shows the upcoming song, transition timing, and active engine. The seek bar marks an upcoming native overlap in green and a smooth fade in blue.

- **Mix now** seeks to a few seconds before the planned transition.
- **Skip this mix** lets the current track finish normally. **Undo skip** restores the transition while the same pair is still current.
- **Ctrl+Alt+D** toggles mixing.
- **Recent mixes** shows BPMs and tempo changes for beat-matched mixes, plus totals for mixing and fading.

### DJ metadata

**Now playing** and **Up next** show each track's BPM, key and Camelot code, and available genres. A dash marks an unavailable value. The panel can halve or double the next song's BPM for comparison when the result is within 15% of the current tempo. For example, against a 139 BPM track, it shows 72 BPM as 144 BPM in double time and reports a difference of +5 BPM. This calculation is for display.

Boxsmix fetches metadata when the panel is open. It caches up to 200 track entries in Spicetify's local storage, with a seven-day lifetime for complete entries. Partial results refresh sooner.

### Playlist sorting and mixed playtime

![The BPM menu opens playlist sorting or a harmonic Boxsmix session. The mixed duration includes an estimate of time saved on intros, outros, and overlap.](assets/playlist.svg)

Open a playlist and select **BPM & Key** from the **Boxsmix** menu. **Reorder this playlist** moves existing rows in a playlist you own, preserving their dates added and tempo changes. **Sort into new playlist** creates a separate copy and sorts by the tempos Spotify shows in the new playlist. Sort by BPM or by Camelot key with BPM ascending within each key. Tracks without the required analysis go to the end.

**Improved automix** orders a playlist you own for harmonic mixing. It requires Spotify Mix editing access and turns on Mix before reordering if needed. **Auto** restores Spotify's automatic transitions. The 16-, 8-, and 4-bar options save Spotify-ranked transitions that pass your beat-match and tempo filters. If none qualify for a pair, Boxsmix leaves its transition settings alone. Edit saved transitions in Spotify's mix editor.

**Play with Boxsmix** in the BPM menu plays a session in an order chosen for harmonic mixing. Select Auto, 16, 8, or 4 bars for the session. Changing the beat-match or tempo filter updates the planned transitions and estimated duration in the playlist header without reordering the session. The playlist order and Spotify's saved transitions stay intact.

Both modes start with the slowest track and compare up to three transitions ahead. Boxsmix balances Camelot key and playback tempo, including half-time and double-time matches such as 80 and 160 BPM. It also weighs Spotify's beat-match scores and the tempo stretch each transition requires. When energy data is available, it favors gradual changes. It tries to space out repeated artists and keeps every occurrence of a song.

Mixed playlists show their mixed playtime beside the full duration. Select **ⓘ** to see the time skipped in intros and outros, overlap, and the number of custom transitions. Boxsmix lets Spotify handle playback when the current playlist has native Mix active.

## Settings

| Setting                                      | Default | Behavior                                                                                                           |
| -------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| **Mix songs**                                | On      | Enables automatic transitions.                                                                                     |
| **Notify me when a mix starts**              | On      | Shows a toast at the native overlap or at the start of a smooth fade.                                              |
| **Mark the next mix on the seek bar**        | On      | Draws the planned transition on Spotify's progress bar.                                                            |
| **Mix engine**                               | Auto    | Select **Auto**, **Beat-match (Premium)**, or **Smooth fade**. See [engine behavior](#engine-behavior).            |
| **Beat-match manual queue**                  | On      | Try native transitions into songs added with Add to queue.                                                         |
| **Beat-match Spotify Autoplay**              | On      | Try native transitions when Spotify supplies a recommendation before the mix point.                                |
| **Replan mixes when the queue changes**      | On      | Follow additions, removals and reordering during a native preview. A transition already underway finishes first.   |
| **Fade songs beat-match can’t mix**          | On      | Lets Auto use a smooth fade for queued songs or pairs without a native recipe when the native engine is available. |
| **Fade length**                              | 6s      | Sets the smooth fade to 3, 6, 9, or 12 seconds.                                                                    |
| **Start the next song past its quiet intro** | On      | Lets Smooth fade seek to Spotify's suggested entry point when available.                                           |
| **Beat-match length**                        | Auto    | Uses Spotify's overlap length or requests 2, 4, 8, or 16 bars for a beat-matched recipe.                           |
| **Require a beat-matched transition**        | Off     | Skips native recipes that Spotify classified as crossfades.                                                        |
| **Maximum tempo change**                     | Any     | Caps native tempo adjustment at ±2%, ±4%, ±6%, or ±8%.                                                             |

Boxsmix saves settings locally. **Reset settings to defaults** restores the options in the table and keeps mix history.

### Engine behavior

| Engine                   | What plays                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Auto**                 | Uses native transitions when supported, with Smooth fade on Spotify Free, on builds without the native engine, or if a preview fails. The fade option also covers eligible queued songs and missing recipes. |
| **Beat-match (Premium)** | Uses native Spotify recipes only. Enable **Require a beat-matched transition** to restrict those recipes to beat-matched overlaps.                                                                           |
| **Smooth fade**          | Fades between tracks using Spotify's transition points when available and otherwise fades near the end of the current track.                                                                                 |

Repeat-one, skipped transitions, and non-song pairs play normally. If every available native transition fails your beat-match or tempo filter, the pair plays normally too.

If Spotify rejects or ignores a native preview, **Auto** uses Smooth fade for that pair and tries native playback again on the next eligible pair. After three consecutive failures, Auto uses Smooth fade for one minute before retrying. A successful native transition clears the failure count. Restarting Spotify also clears it.

## How it works

![Boxsmix requests a recipe for the track pair, plans the mix point, then plays a native overlap or fades the tracks one at a time](assets/how-it-works.svg)

**Native overlap.** Boxsmix checks Spotify's suggested transitions against your beat-match and tempo filters. For example, with a ±2% limit, an 8-bar mix at +1% can play even if the top 16-bar suggestion needs +4%. Auto picks the highest-scoring eligible suggestion. Ties favor the smaller tempo change.

**Choosing a length.** For a 16-bar request, Boxsmix tries Spotify's 16-, 8-, then 4-bar beat-matched suggestions with a score of at least 3. A 2-bar mix is a separate choice. Each suggestion keeps its own entry points, timing and preset. If no length qualifies, Boxsmix tries Spotify's automatic recommendation or the best remaining eligible suggestion. The panel shows the planned length and the requested length when they differ.

During regular playback, if Spotify supplies no usable ranked suggestions, Boxsmix can resize an automatic beat-matched overlap while keeping its original entry points. It only extends the overlap if both songs have room.

If buffering or a delayed timer causes Boxsmix to miss a beat-match cue, it can join one bar later. Both tracks advance by one bar, so the overlap ends at the original point. Boxsmix only tries this when it observed the lead-in, has enough time left, and hasn’t sent the preview signal. Seeking past the cue skips that mix.

**Queue and handoff.** Just before sending a preview, Boxsmix checks the playing track, next queue entry, playback state and mix settings again. Changing the target, enabling repeat-one or turning off Mix cancels a pending preview. Native previews can chain using a snapshot of Spotify's play order. During a preview, **Next from** advances past tracks already played in the session. When control returns to Spotify after a seek or skip, Boxsmix tries to resume the original playback queue and falls back to reopening the playlist when needed.

**Smooth fade.** Boxsmix lowers the outgoing volume, advances to the next track, optionally seeks to Spotify's entry point, and raises the volume to its original level. While Spotify buffers, Boxsmix holds the volume and waits to skip or seek. The fade resumes from Spotify's reported playback position. Canceling restores the original volume unless you changed it manually. Boxsmix saves the original level locally so it can recover from an interrupted fade when playback restarts.

## Troubleshooting

| Symptom                                         | What to check                                                                                                                                                                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Boxsmix button is missing**                   | Run `spicetify config extensions` and look for `boxsmix.js`. Check the Extensions directory and run `spicetify apply`. If the button disappeared after an update, see the [Spicetify FAQ](https://spicetify.app/docs/faq). |
| **The next song played normally**               | Open the panel and read the transition status. Look for repeat-one, an undoable skip, a disabled queue source in native-only mode, a missing Spotify recipe, or a beat-match filter.                                       |
| **Auto switched to Smooth fade on Premium**     | Auto retries on its own. To skip the one-minute wait after repeated failures, select **Auto** again in **Mix engine**.                                                                                                     |
| **The requested number of bars is unavailable** | Check the panel for the applied length. Spotify's automatic overlap is used when a fixed length cannot be applied to that pair.                                                                                            |
| **The seek-bar marker is missing**              | Enable **Mark the next mix on the seek bar**. The marker appears once a transition is planned and hides while that transition runs.                                                                                        |
| **Genre or key is blank**                       | Metadata coverage varies by track and Spotify build. Local files and podcast episodes have no DJ metadata in Boxsmix.                                                                                                      |
| **Mix notifications are missing**               | Set **Mix notification** to **Toast** or **Dynamic Island**. Beat-match notifications appear when the overlap starts.                                                                                                      |

### Debugging

Enable Spotify's developer tools with `spicetify enable-devtools` and open the console. Filter for `[Boxsmix]` to see planning and playback diagnostics.

The console also exposes `window.__boxsmix.plan`, `window.__boxsmix.session`, `window.__boxsmix.fade`, and `window.__boxsmix.settings`. When opening a [bug report](https://github.com/mrboxs/boxsmix-ext/issues), include the Spotify and Spicetify versions, operating system, selected engine, panel status, and steps to reproduce.

### Compatibility

Boxsmix uses internal Spotify Desktop APIs through Spicetify. Spotify updates can change access to native previews, queue handling, metadata, and UI elements. Native transitions and Smooth fade have been exercised on Linux with Spicetify 2.46.7. The installation steps cover macOS and Windows as well.

## Development

```sh
vp install
vp run dev
vp run check
vp test
```

`vp run build` produces the standalone `build/extension/boxsmix.js`. `vp run dev` rebuilds it on source changes. `vp run check` runs formatting, lint, and strict TypeScript checks for source and tests using `tsconfig.json`. `vp test` exercises the mixer, queue handoff, and track metadata with mocked player APIs.

For manual testing, copy **`build/extension/boxsmix.js`** into Spicetify’s Extensions folder and run `spicetify apply`. Git ignores local builds. Keep `dist/boxsmix.js` on the source branches as the small compatibility script for old Marketplace installs. CI exercises publishing with a temporary Git remote. Run these commands on Linux with Bash, Git and jq installed.

```sh
BOXSMIX_API_URL=https://boxsmix-api.isntboxs.workers.dev vp run build
bash tests/distribution.sh
```

Run the [BoxsMix API](backend/README.md) for update checks, shared genres, sort counters, and provider integrations. Set `BOXSMIX_API_URL` when building to connect the extension to your Worker.

### Publish a stable release

Merging source changes into `master` keeps the running Marketplace version unchanged. To publish, open **Actions → Release Boxsmix → Run workflow** on `master`. Enter a stable version such as `0.2.3` without the `v`. The workflow can bump the package version or tag the version already merged. The workflow token needs write access to `master`, tags, releases and `marketplace`.

1. The release workflow checks the code, tests it and builds the production extension once. It tags the source, publishes `boxsmix.js` and `boxsmix.js.sha256` to GitHub Releases, then downloads both files and checks them against the build.
2. **Sync Spicetify Marketplace** downloads the latest stable release. It checks the bundle against the checksum file and GitHub’s asset digest before publishing the files and listing assets to the `marketplace` branch. It skips unchanged trees and refreshes and verifies the jsDelivr URLs for both new and legacy installs.
3. Listing changes on `master` run the same sync using the existing stable release. The first sync can seed the branch from v0.2.2 using its pinned SHA-256 because that release predates checksum files.

If the Marketplace sync or CDN check fails, rerun **Sync Spicetify Marketplace** from `master`. The GitHub Release can already be public, and retrying sync requires no build or new tag. If the release itself failed after tagging, retry **Release Boxsmix** with the same version while the tag still points to the tip of `master`. Inspect any draft before retrying. Never move a published tag.

### Source layout

- `src/extension.ts` starts the mixer and library tools in Spotify.
- `src/playback/` contains transition playback and the DJ panel. `src/playlist/` contains playlist tools and their menu.
- `src/spotify/` contains the Spicetify interfaces, playlist adapters, metadata codecs, and local storage.
- `src/library/` contains library services and bundled genre data. `src/library/initialize.ts` connects the features to Spicetify, and `src/library/startup.ts` runs the startup sequence. Library playback events and queue prefetch live in `src/library/playback/`. Genre Filter, Vibe Filter, and the playlist source picker have their own folders. Shared dialogs and track previews live in `src/library/ui/`.
- `backend/` contains the Worker, including update checks, shared genres, and sort counters. The extension and Worker share metadata types under `shared/api/`.
- `tests/` mirrors the feature folders.

## License and credits

Boxsmix is licensed under the [MIT License](LICENSE). It is based on [DJ Mix](https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix/tree/289fb19) by ranveerthapar025-bit and includes library tools derived from code by [hoeci](https://github.com/hoeci). See [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES) for the upstream license notices.
