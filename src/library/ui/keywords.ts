import { isRecord } from '../../spotify/storage.ts'
import { CUSTOM_FILTER_OVERLAY_ID } from '../custom-filter/modal-markup.ts'
import { removeIconSVG } from '../icons.ts'
import type { ConfirmationOptions } from '../models.ts'
import type { Notify } from '../playlist-actions/types.ts'
import { STORAGE_KEY_KEYWORD_GROUPS } from '../settings-backup/preferences.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'
import type { SingleInputDialogOptions } from './dialog-options.ts'

type KeywordUpdate = () => void | Promise<void>
type KeywordType = 'general' | 'artist'

const keywordMenuClosers = new WeakMap<HTMLElement, () => void>()

function isArtistLink(value: string) {
	return (
		value.includes('spotify:artist:') ||
		value.includes('open.spotify.com/artist/')
	)
}

function getArtistUri(value: string) {
	const uri = /spotify:artist:[a-zA-Z0-9]+/.exec(value)?.[0]
	if (uri) return uri
	const id = /open\.spotify\.com\/artist\/([a-zA-Z0-9]+)/.exec(value)?.[1]
	return id ? `spotify:artist:${id}` : undefined
}

async function notifyKeywordUpdate(update: KeywordUpdate | undefined) {
	try {
		await update?.()
	} catch (error) {
		console.error('Failed to update keywords:', error)
	}
}

type KeywordInputDependencies = {
	escapeHtml: (value: unknown, fallback?: string) => string
	fetchSourceNameAndArtist: (
		uri: string
	) => Promise<{ sourceName: string; artistName: string }>
	localStorage: Pick<SettingsStorage, 'getItem' | 'setItem'>
	showConfirmationModal: (
		options: ConfirmationOptions & { checkboxLabel?: undefined }
	) => Promise<string>
	showNotification: Notify
	showSimpleInputModal: (options: SingleInputDialogOptions) => void
}

export function createKeywordInput({
	escapeHtml,
	fetchSourceNameAndArtist,
	localStorage,
	showConfirmationModal,
	showNotification,
	showSimpleInputModal,
}: KeywordInputDependencies) {
	function readSavedKeywordGroups() {
		const groups = new Map<string, Array<string>>()
		const stored = localStorage.getItem(STORAGE_KEY_KEYWORD_GROUPS)
		if (!stored) return groups

		let parsed: unknown
		try {
			parsed = JSON.parse(stored)
		} catch {
			return groups
		}
		if (!isRecord(parsed)) return groups
		for (const [name, value] of Object.entries(parsed)) {
			if (!Array.isArray(value)) continue
			const keywords = value.filter(
				(item: unknown): item is string => typeof item === 'string'
			)
			if (keywords.length > 0 || value.length === 0) {
				groups.set(name, [...new Set(keywords)])
			}
		}
		return groups
	}

	function writeSavedKeywordGroups(groups: ReadonlyMap<string, Array<string>>) {
		localStorage.setItem(
			STORAGE_KEY_KEYWORD_GROUPS,
			JSON.stringify(Object.fromEntries(groups))
		)
	}

	function createKeywordTag(
		keyword: string,
		container: HTMLElement,
		keywordSet: Set<string>,
		onUpdateCallback?: KeywordUpdate
	) {
		const tagsContainer = container.querySelector<HTMLElement>(
			'.keyword-tags-container'
		)
		if (!tagsContainer) return
		const tag = document.createElement('span')
		tag.className = 'keyword-tag'
		const removeButton = document.createElement('span')
		removeButton.className = 'keyword-tag-remove'
		removeButton.textContent = '×'
		tag.append(document.createTextNode(keyword), removeButton)
		removeButton.addEventListener('click', (e) => {
			e.preventDefault()
			e.stopPropagation()
			tag.remove()
			keywordSet.delete(keyword)
			void notifyKeywordUpdate(onUpdateCallback)
		})

		tag.addEventListener('click', (e) => {
			e.preventDefault()
			e.stopPropagation()
		})

		tagsContainer.appendChild(tag)
		tagsContainer.scrollTop = tagsContainer.scrollHeight
	}

	function setupKeywordInput(
		container: HTMLElement | null,
		keywordSet: Set<string>,
		onUpdateCallback?: KeywordUpdate,
		signal?: AbortSignal,
		type: KeywordType = 'general',
		autocompleteOptions: ReadonlyArray<string> = []
	) {
		if (!container || signal?.aborted) return
		const input = container.querySelector<HTMLInputElement>('.keyword-input')
		const tagsContainer = container.querySelector<HTMLElement>(
			'.keyword-tags-container'
		)
		if (!input || !tagsContainer) return

		const clearButton = container.querySelector('.keyword-remove-all-button')
		const saveButton = container.querySelector('.keyword-save-button')
		const loadButton = container.querySelector('.keyword-load-button')
		const inputClosed = () => signal?.aborted === true || !input.isConnected
		const addKeyword = (value: string) => {
			const keyword = value.toLowerCase()
			if (keywordSet.has(keyword)) return
			keywordSet.add(keyword)
			createKeywordTag(keyword, container, keywordSet, onUpdateCallback)
			void notifyKeywordUpdate(onUpdateCallback)
		}

		const autocomplete =
			type === 'artist' ? document.createElement('div') : null
		const hideAutocomplete = () => {
			if (autocomplete) autocomplete.style.display = 'none'
		}
		if (autocomplete) {
			autocomplete.className = 'keyword-autocomplete-dropdown'
			input.parentElement?.appendChild(autocomplete)
			signal?.addEventListener('abort', () => autocomplete.remove(), {
				once: true,
			})

			input.addEventListener(
				'input',
				() => {
					const query = input.value.trim().toLowerCase()
					if (!query || isArtistLink(query)) {
						hideAutocomplete()
						return
					}

					const wordStart = ` ${query}`
					const matches = autocompleteOptions.filter((name) =>
						name.toLowerCase().includes(query)
					)
					matches.sort((a, b) => {
						const left = a.toLowerCase()
						const right = b.toLowerCase()
						const prefixOrder =
							Number(right.startsWith(query)) - Number(left.startsWith(query))
						if (prefixOrder !== 0) return prefixOrder
						const wordStartOrder =
							Number(right.includes(wordStart)) -
							Number(left.includes(wordStart))
						return wordStartOrder === 0
							? left.localeCompare(right)
							: wordStartOrder
					})

					autocomplete.replaceChildren()
					for (const match of matches.slice(0, 15)) {
						const option = document.createElement('div')
						option.className = 'keyword-autocomplete-option'
						option.textContent = match
						option.addEventListener('mousedown', (event) => {
							if (inputClosed() || input.disabled) return
							event.preventDefault()
							addKeyword(match)
							input.value = ''
							hideAutocomplete()
						})
						autocomplete.appendChild(option)
					}
					autocomplete.style.display = matches.length > 0 ? 'block' : 'none'
				},
				{ signal }
			)
		}

		const processInput = async (inputValue: string) => {
			if (!inputValue || input.disabled || inputClosed()) return
			const artistUri = type === 'artist' ? getArtistUri(inputValue) : undefined
			if (!artistUri) {
				addKeyword(inputValue)
				return
			}

			input.disabled = true
			input.value = 'Fetching...'
			try {
				const { sourceName } = await fetchSourceNameAndArtist(artistUri)
				if (inputClosed()) return
				if (
					sourceName &&
					sourceName !== 'Unknown Artist' &&
					sourceName !== 'Source'
				) {
					addKeyword(sourceName)
				} else {
					showNotification('Could not fetch artist name from link.', true)
				}
			} catch {
				if (!inputClosed()) {
					showNotification('Failed to fetch artist name.', true)
				}
			} finally {
				if (!inputClosed()) {
					input.disabled = false
					input.value = ''
					input.focus()
				}
			}
		}

		input.addEventListener(
			'click',
			(event) => {
				event.preventDefault()
				event.stopPropagation()
			},
			{ signal }
		)

		input.addEventListener(
			'keydown',
			(event) => {
				event.stopPropagation()
				if ((event.key !== 'Enter' && event.key !== ',') || input.disabled) {
					return
				}
				event.preventDefault()
				hideAutocomplete()
				const value = input.value.trim()
				input.value = ''
				void processInput(value)
			},
			{ signal }
		)

		const clearKeywords = async () => {
			try {
				if (keywordSet.size > 1) {
					const confirmed = await showConfirmationModal({
						title: 'Clear All Keywords?',
						description: `Are you sure you want to remove all ${keywordSet.size} keywords from this section?`,
						confirmText: 'Clear All',
						cancelText: 'Cancel',
					})
					if (confirmed !== 'confirm' || inputClosed()) return
				}

				tagsContainer.replaceChildren()
				keywordSet.clear()
				await notifyKeywordUpdate(onUpdateCallback)
			} catch (error) {
				console.error('Failed to clear keywords:', error)
			}
		}

		clearButton?.addEventListener(
			'click',
			(event) => {
				event.preventDefault()
				event.stopPropagation()
				void clearKeywords()
			},
			{ signal }
		)

		input.addEventListener(
			'blur',
			() => {
				hideAutocomplete()
				const value = input.value.trim()
				if (
					!value ||
					input.disabled ||
					(type === 'artist' && isArtistLink(value))
				) {
					return
				}
				input.value = ''
				void processInput(value)
			},
			{ signal }
		)

		saveButton?.addEventListener(
			'click',
			(event) => {
				event.preventDefault()
				event.stopPropagation()
				if (keywordSet.size === 0) {
					showNotification('No keywords to save.')
					return
				}

				showSimpleInputModal({
					title: 'Save Keywords',
					inputLabel: 'Enter Keywords Group Name',
					inputPlaceholder: 'Group Name',
					onSave: async (groupName, _button, closeModal) => {
						if (inputClosed()) return
						if (!groupName) {
							showNotification('Please enter a group name.')
							return
						}

						let groups = readSavedKeywordGroups()
						if (groups.has(groupName)) {
							const choice = await showConfirmationModal({
								title: 'Replace Keyword Group?',
								description: `A group named "${escapeHtml(groupName)}" already exists. Do you want to replace it?`,
								confirmText: 'Replace',
								cancelText: 'Cancel',
							})
							if (choice !== 'confirm' || inputClosed()) return
							groups = readSavedKeywordGroups()
						}

						groups.set(groupName, [...keywordSet])
						writeSavedKeywordGroups(groups)
						showNotification(`Keywords saved as "${groupName}"`)
						closeModal()
					},
				})
			},
			{ signal }
		)

		if (loadButton) {
			loadButton.addEventListener(
				'click',
				(openEvent) => {
					openEvent.preventDefault()
					openEvent.stopPropagation()
					if (inputClosed()) return

					const existingDropdown = document.querySelector<HTMLElement>(
						'.load-keywords-dropdown'
					)
					if (existingDropdown) {
						const closeExisting = keywordMenuClosers.get(existingDropdown)
						if (closeExisting) closeExisting()
						else existingDropdown.remove()
						return
					}

					const savedKeywordGroups = [...readSavedKeywordGroups()]
					savedKeywordGroups.reverse()

					if (savedKeywordGroups.length === 0) {
						showNotification('No saved keyword groups.')
						return
					}

					const dropdown = document.createElement('div')
					dropdown.className = 'load-keywords-dropdown'
					dropdown.innerHTML = `
                  <style>
                    .load-keywords-dropdown { background-color: #313131; border-radius: 4px; box-shadow: 0 4px 8px rgba(0, 0, 0, 0.5); position: fixed; z-index: 3010; min-width: 180px; max-width: 250px; max-height: 200px; overflow-y: auto; overflow-x: hidden; border: 1px solid #444; scrollbar-width: auto !important; }
                    .load-keywords-dropdown::-webkit-scrollbar { width: 3px !important; height: 3px !important; display: block !important; background-color: transparent !important; }
                    .load-keywords-dropdown::-webkit-scrollbar-thumb { background-color: #1ed760 !important; border-radius: 3px !important; border: none !important; }
                    .load-keywords-dropdown::-webkit-scrollbar-track { background: transparent !important; margin: 4px 0 !important; box-shadow: none !important; }
                    .load-keywords-dropdown::-webkit-scrollbar-button { display: none !important; height: 0 !important; width: 0 !important; }
                    .load-keywords-option { color: #fff; padding: 8px 5px 8px 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; justify-content: space-between; align-items: center; box-sizing: border-box; width: 100%; }
                    .load-keywords-option:hover { background-color: #4d4d4d; }
                    .load-keywords-option:active, .load-keywords-option.selected { background-color: #1db954; color: black; }
                    .load-keywords-option .remove-button { opacity: 0; transition: opacity 0.2s; cursor: pointer; padding: 4px; display: flex; align-items: center; max-width: 30px; margin-right: -4px; }
                    .load-keywords-option:hover .remove-button { opacity: 1; }
                    .remove-icon { width: 12px; height: 12px; fill: currentColor; }
                    .load-keywords-option-text { flex-grow: 1; overflow: hidden; text-overflow: ellipsis; font-size: 14px; }
                  </style>
              `

					const menuEvents = new AbortController()
					const menuSignal = menuEvents.signal
					const closeMenu = () => {
						menuEvents.abort()
						dropdown.remove()
					}
					keywordMenuClosers.set(dropdown, closeMenu)
					signal?.addEventListener('abort', closeMenu, {
						once: true,
						signal: menuSignal,
					})

					for (const [groupName, keywords] of savedKeywordGroups) {
						const option = document.createElement('div')
						option.className = 'load-keywords-option'

						const optionContent = document.createElement('span')
						optionContent.className = 'load-keywords-option-text'
						optionContent.textContent =
							groupName.length > 30
								? groupName.substring(0, 30) + '...'
								: groupName
						optionContent.dataset.fullName = groupName

						const removeButton = document.createElement('div')
						removeButton.className = 'remove-button'
						removeButton.innerHTML = removeIconSVG

						option.appendChild(optionContent)
						option.appendChild(removeButton)

						option.addEventListener(
							'click',
							() => {
								closeMenu()
								if (inputClosed()) return
								tagsContainer.replaceChildren()
								keywordSet.clear()

								for (const keyword of keywords) {
									keywordSet.add(keyword)
									createKeywordTag(
										keyword,
										container,
										keywordSet,
										onUpdateCallback
									)
								}

								void notifyKeywordUpdate(onUpdateCallback)
								showNotification(`Keywords loaded from "${groupName}"`)
							},
							{ signal: menuSignal }
						)

						removeButton.addEventListener(
							'click',
							(event) => {
								event.stopPropagation()
								if (inputClosed()) {
									closeMenu()
									return
								}

								const currentGroups = readSavedKeywordGroups()
								currentGroups.delete(groupName)
								writeSavedKeywordGroups(currentGroups)

								option.remove()
								showNotification(`Removed keyword group "${groupName}"`)

								if (currentGroups.size === 0) {
									closeMenu()
									showNotification('No more saved keyword groups.')
								}
							},
							{ signal: menuSignal }
						)

						dropdown.appendChild(option)
					}

					const overlay =
						document.getElementById(CUSTOM_FILTER_OVERLAY_ID) ?? document.body
					overlay.appendChild(dropdown)

					const buttonRect = loadButton.getBoundingClientRect()
					dropdown.style.bottom = `${window.innerHeight - buttonRect.top + 4}px`
					dropdown.style.right = `${window.innerWidth - buttonRect.right}px`

					document.addEventListener(
						'click',
						(event) => {
							const path = event.composedPath()
							if (!path.includes(dropdown) && !path.includes(loadButton)) {
								closeMenu()
							}
						},
						{ capture: true, signal: menuSignal }
					)
				},
				{ signal }
			)
		}

		container.addEventListener(
			'click',
			(event) => {
				event.preventDefault()
				event.stopPropagation()
			},
			{ signal }
		)
	}

	return { createKeywordTag, setupKeywordInput }
}
