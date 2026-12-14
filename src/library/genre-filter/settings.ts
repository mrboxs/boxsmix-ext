import { isRecord } from '../../spotify/storage.ts'
import type { GenreSource, GenreSources } from '../models.ts'
import {
	DEFAULT_GENRE_FILTER_SOURCES,
	STORAGE_KEY_GENRE_FILTER_SOURCES,
} from '../settings-backup/preferences.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'
import type { SimpleInputDialogOptions } from '../ui/dialog-options.ts'

const sourceKeys = Object.keys(
	DEFAULT_GENRE_FILTER_SOURCES
) as Array<GenreSource>

export function createGenreFilterSettings(
	localStorage: Pick<SettingsStorage, 'getItem'>,
	showSimpleInputModal: (
		options: Extract<SimpleInputDialogOptions, { mode: 'toggles' }>
	) => void
) {
	function getGenreFilterSources(): GenreSources {
		const sources = { ...DEFAULT_GENRE_FILTER_SOURCES }
		try {
			const parsed: unknown = JSON.parse(
				localStorage.getItem(STORAGE_KEY_GENRE_FILTER_SOURCES) ?? 'null'
			)
			if (isRecord(parsed)) {
				for (const source of sourceKeys) {
					const value = parsed[source]
					if (typeof value === 'boolean') sources[source] = value
				}
			}
		} catch {}
		return sources
	}

	function showGenreFilterSettingsModal(
		currentSources: GenreSources,
		onSave: (sources: GenreSources) => void
	) {
		const descriptionHtml = `
          <div style="background-color: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 12px; margin-bottom: 5px;">
              <p style="margin: 0; color: #b3b3b3; font-size: 13px; line-height: 1.4;">
                  <em>Enabling a new source will take effect the next time you open the filter or run a scan. Disabling a source applies immediately.</em>
              </p>
          </div>
      `

		showSimpleInputModal({
			mode: 'toggles',
			title: 'Genre Sources',
			descriptionHtml: descriptionHtml,
			saveButtonText: 'Done',
			toggleOptions: [
				{
					id: 'spotify_track',
					label: 'Spotify (Track Genres)',
					checked: !!currentSources.spotify_track,
				},
				{
					id: 'spotify_artist',
					label: 'Spotify (Artist Tags)',
					checked: !!currentSources.spotify_artist,
				},

				{
					id: 'everynoise_artist',
					label: 'Every Noise (Artist Tags)',
					checked: !!currentSources.everynoise_artist,
				},
				{
					id: 'deezer',
					label: 'Deezer (Album Genres)',
					checked: !!currentSources.deezer,
					subtext:
						'May significantly increase processing time for tracks not cached in the cloud.',
				},
			],
			onSave: (results, _saveButton, closeModal) => {
				onSave(results)
				closeModal()
			},
		})
	}

	return { getGenreFilterSources, showGenreFilterSettingsModal }
}
