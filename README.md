# Boxsmix

Boxsmix adds DJ-style transitions to Spotify desktop through Spicetify. Auto uses Spotify’s native beat-matched overlaps when available on Premium. On Free or when the preview fails, it fades between tracks using Spotify’s mix points when available.

Open **Boxsmix** in the playbar to see the next transition, mix now, skip a mix, choose an engine, set beat-match filters, or view recent mixes. The seek bar shows upcoming mixes in green and fades in blue. Press `Ctrl+Alt+D` to toggle mixing.

## Build

Use Vite+ to build the extension from this repository.

```sh
vp install
vp run build
```

The build produces `dist/boxsmix.js`, a standalone script for Spicetify. Run `vp run dev` to rebuild on changes, or `vp check` and `vp test` before committing.

## Install

If you are switching from DJ Mix, disable it before applying Boxsmix. For a manual install, run `spicetify config extensions djmix.js-`. For a Marketplace install, remove DJ Mix from the Extensions tab. Boxsmix imports DJ Mix’s saved settings, recent mixes, and totals the first time it runs.

With Spicetify already applied to Spotify, on Linux or macOS:

```sh
extensions_dir="$(dirname "$(spicetify -c)")/Extensions"
mkdir -p "$extensions_dir"
cp dist/boxsmix.js "$extensions_dir/boxsmix.js"
spicetify config extensions boxsmix.js
spicetify apply
```

On Windows, copy the same bundle into `%APPDATA%\spicetify\Extensions\` and run the last two commands. For more details, see [Spicetify’s extension installation guide](https://spicetify.app/docs/customization/extensions#manual-installation).

To remove Boxsmix, run `spicetify config extensions boxsmix.js-` followed by `spicetify apply`.

## License and credits

Boxsmix is licensed under the [MIT License](LICENSE).

Boxsmix is based on [DJ Mix v0.5.0](https://github.com/ranveerthapar025-bit/spicetify-DJ-MOD-automix/tree/289fb19) by ranveerthapar025-bit. The original MIT license is in [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
