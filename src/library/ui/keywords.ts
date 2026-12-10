import { CUSTOM_FILTER_OVERLAY_ID } from '../custom-filter/modal.ts'
import { removeIconSVG } from '../icons.ts'
import type { Notify } from '../playlist-actions/types.ts'
import { STORAGE_KEY_KEYWORD_GROUPS } from '../settings-backup/preferences.ts'
import type { SettingsStorage } from '../settings-backup/storage.ts'
import type { createLibraryDialogs } from './dialogs.ts'

type KeywordInputDependencies = Pick<
  ReturnType<typeof createLibraryDialogs>, 'showConfirmationModal' | 'showSimpleInputModal'
> & {
  escapeHtml: (value: unknown, fallback?: string) => string
  fetchSourceNameAndArtist: (uri: string) => Promise<{ sourceName: string; artistName: string }>
  localStorage: Pick<SettingsStorage, 'getItem' | 'setItem'>
  showNotification: Notify
}

export function createKeywordInput({
  escapeHtml, fetchSourceNameAndArtist, localStorage, showConfirmationModal, showNotification, showSimpleInputModal,
}: KeywordInputDependencies) {
  function createKeywordTag(keyword, container, keywordSet, onUpdateCallback = () => {}) {
        const tag = document.createElement("span");
        tag.className = "keyword-tag";
        tag.innerHTML = `
            ${keyword}
            <span class="keyword-tag-remove">×</span>
        `;

        tag.querySelector<HTMLElement>(".keyword-tag-remove").addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            tag.remove();
            keywordSet.delete(keyword);
            onUpdateCallback();
        });

        tag.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
        });

        const tagsContainer = container.querySelector(".keyword-tags-container");
        tagsContainer.appendChild(tag);
        tagsContainer.scrollTop = tagsContainer.scrollHeight;
    }

    function setupKeywordInput(container, keywordSet, onUpdateCallback = () => {}, signal, type = 'general', autocompleteOptions = []) {
        if(!container) return;
        const input = container.querySelector(".keyword-input");
        const clearButton = container.querySelector(".keyword-remove-all-button");
        const saveButton = container.querySelector(".keyword-save-button");
        const loadButton = container.querySelector(".keyword-load-button");

        if(!input) return;

        let dropdown = null;
        if (type === 'artist') {
            dropdown = document.createElement("div");
            dropdown.className = "keyword-autocomplete-dropdown";
            input.parentNode.appendChild(dropdown);

            input.addEventListener("input", () => {
                const val = input.value.trim().toLowerCase();
                if (!val || val.includes('spotify:artist:') || val.includes('open.spotify.com/artist/')) {
                    dropdown.style.display = 'none';
                    return;
                }

                const matches = autocompleteOptions
                    .filter(a => a.toLowerCase().includes(val))
                    .sort((a, b) => {
                        const aLower = a.toLowerCase();
                        const bLower = b.toLowerCase();
                        const aStarts = aLower.startsWith(val);
                        const bStarts = bLower.startsWith(val);

                        if (aStarts && !bStarts) return -1;
                        if (!aStarts && bStarts) return 1;

                        const aWordStarts = aLower.includes(` ${val}`);
                        const bWordStarts = bLower.includes(` ${val}`);
                        if (aWordStarts && !bWordStarts) return -1;
                        if (!aWordStarts && bWordStarts) return 1;

                        return aLower.localeCompare(bLower);
                    })
                    .slice(0, 15);

                if (matches.length > 0) {
                    dropdown.innerHTML = matches.map(m => `<div class="keyword-autocomplete-option" data-value="${escapeHtml(m)}">${escapeHtml(m)}</div>`).join('');
                    dropdown.style.display = 'block';

                    dropdown.querySelectorAll('.keyword-autocomplete-option').forEach(opt => {
                        opt.addEventListener('mousedown', (e) => {
                            e.preventDefault();
                            const keyword = opt.dataset.value.toLowerCase();
                            if (!keywordSet.has(keyword)) {
                                keywordSet.add(keyword);
                                createKeywordTag(keyword, container, keywordSet, onUpdateCallback);
                                onUpdateCallback();
                            }
                            input.value = "";
                            dropdown.style.display = 'none';
                        });
                    });
                } else {
                    dropdown.style.display = 'none';
                }
            });
        }

        const processInput = async (inputValue) => {
            if (!inputValue) return;

            if (type === 'artist') {
                const uriMatch = inputValue.match(/spotify:artist:[a-zA-Z0-9]+/);
                const urlMatch = inputValue.match(/open\.spotify\.com\/artist\/([a-zA-Z0-9]+)/);
                let artistUri = null;
                if (uriMatch) artistUri = uriMatch[0];
                else if (urlMatch) artistUri = `spotify:artist:${urlMatch[1]}`;

                if (artistUri) {
                    input.value = "Fetching...";
                    input.disabled = true;
                    try {
                        const {sourceName} = await fetchSourceNameAndArtist(artistUri);
                        if (sourceName && sourceName !== "Unknown Artist" && sourceName !== "Source") {
                            const keyword = sourceName.toLowerCase();
                            if (!keywordSet.has(keyword)) {
                                keywordSet.add(keyword);
                                createKeywordTag(keyword, container, keywordSet, onUpdateCallback);
                                onUpdateCallback();
                            }
                        } else {
                            showNotification("Could not fetch artist name from link.", true);
                        }
                    } catch(e) {
                        showNotification("Failed to fetch artist name.", true);
                    } finally {
                        input.disabled = false;
                        input.value = "";
                        input.focus();
                    }
                    return;
                }
            }

            const keyword = inputValue.toLowerCase();
            if (!keywordSet.has(keyword)) {
                keywordSet.add(keyword);
                createKeywordTag(keyword, container, keywordSet, onUpdateCallback);
                onUpdateCallback();
            }
        };

        input.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
        });

        input.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                if (dropdown && dropdown.style.display === 'block') {
                    dropdown.style.display = 'none';
                }
                const val = input.value.trim();
                input.value = "";
                processInput(val);
            }
        });

        if (clearButton) {
          clearButton.addEventListener("click", async (e) => {
              e.preventDefault();
              e.stopPropagation();

              if (keywordSet.size > 1) {
                  const confirmed = await showConfirmationModal({
                      title: "Clear All Keywords?",
                      description: `Are you sure you want to remove all ${keywordSet.size} keywords from this section?`,
                      confirmText: "Clear All",
                      cancelText: "Cancel"
                  });
                  if (confirmed !== 'confirm') return;
              }

              const tagsContainer = container.querySelector(".keyword-tags-container");
              tagsContainer.innerHTML = "";
              keywordSet.clear();
              onUpdateCallback();
          });
        }

        input.addEventListener("blur", () => {
            if (dropdown) dropdown.style.display = 'none';
            const val = input.value.trim();
            if (type === 'artist' && (val.includes('spotify:artist:') || val.includes('open.spotify.com/artist/'))) {
                return;
            }
            if (val) {
                input.value = "";
                processInput(val);
            }
        });

        if (saveButton) {
          saveButton.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();

              if (keywordSet.size === 0) {
                  showNotification("No keywords to save.");
                  return;
              }

              showSimpleInputModal({
                  title: "Save Keywords",
                  inputLabel: "Enter Keywords Group Name",
                  inputPlaceholder: "Group Name",
                  onSave: async (groupName, btn, closeModal) => {
                      if (groupName) {
                          let savedKeywordGroups = JSON.parse(localStorage.getItem(STORAGE_KEY_KEYWORD_GROUPS) || "{}");

                          if (savedKeywordGroups[groupName]) {
                              const confirmReplace = await showConfirmationModal({
                                  title: "Replace Keyword Group?",
                                  description: `A group named "${groupName}" already exists. Do you want to replace it?`,
                                  confirmText: "Replace",
                                  cancelText: "Cancel"
                              });

                              if (confirmReplace !== 'confirm') return;
                          }

                          savedKeywordGroups[groupName] = [...keywordSet];
                          localStorage.setItem(STORAGE_KEY_KEYWORD_GROUPS, JSON.stringify(savedKeywordGroups));
                          showNotification(`Keywords saved as "${groupName}"`);
                          closeModal();
                      } else {
                          showNotification("Please enter a group name.");
                      }
                  }
              });
          });
        }

        if (loadButton) {
          loadButton.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();

              const existingDropdown = document.querySelector<HTMLElement>('.load-keywords-dropdown');
              if (existingDropdown) {
                  existingDropdown.remove();
                  return;
              }

              let savedKeywordGroups = JSON.parse(localStorage.getItem(STORAGE_KEY_KEYWORD_GROUPS) || "{}");
              const groupNames = Object.keys(savedKeywordGroups).reverse();

              if (groupNames.length === 0) {
                  showNotification("No saved keyword groups.");
                  return;
              }

              const dropdown = document.createElement("div");
              dropdown.className = "load-keywords-dropdown";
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
              `;

              let selectedOption = null;

              groupNames.forEach(groupName => {
                  const option = document.createElement("div");
                  option.className = "load-keywords-option";

                  const optionContent = document.createElement("span");
                  optionContent.className = "load-keywords-option-text";
                  optionContent.textContent = groupName.length > 30 ? groupName.substring(0, 30) + "..." : groupName;
                  optionContent.dataset.fullName = groupName;

                  const removeButton = document.createElement("div");
                  removeButton.className = "remove-button";
                  removeButton.innerHTML = removeIconSVG;

                  option.appendChild(optionContent);
                  option.appendChild(removeButton);

                  option.addEventListener("click", (e) => {
                      const tagsContainer = container.querySelector(".keyword-tags-container");
                      tagsContainer.innerHTML = "";
                      keywordSet.clear();

                      savedKeywordGroups[groupName].forEach(keyword => {
                          keywordSet.add(keyword);
                          createKeywordTag(keyword, container, keywordSet, onUpdateCallback);
                      });

                      onUpdateCallback();
                      showNotification(`Keywords loaded from "${groupName}"`);

                      if (selectedOption) {
                          selectedOption.classList.remove("selected");
                      }
                      option.classList.add("selected");
                      selectedOption = option;

                      dropdown.remove();
                  });

                  removeButton.addEventListener("click", (e) => {
                      e.stopPropagation();

                      let savedKeywordGroups = JSON.parse(localStorage.getItem(STORAGE_KEY_KEYWORD_GROUPS) || "{}");
                      delete savedKeywordGroups[groupName];
                      localStorage.setItem(STORAGE_KEY_KEYWORD_GROUPS, JSON.stringify(savedKeywordGroups));

                      option.remove();
                      showNotification(`Removed keyword group "${groupName}"`);

                      if (Object.keys(savedKeywordGroups).length === 0) {
                          dropdown.remove();
                          showNotification("No more saved keyword groups.");
                      }
                  });

                  dropdown.appendChild(option);
              });

              const overlay = document.getElementById(CUSTOM_FILTER_OVERLAY_ID) || document.body;
              overlay.appendChild(dropdown);

              const buttonRect = loadButton.getBoundingClientRect();
              dropdown.style.bottom = `${window.innerHeight - buttonRect.top + 4}px`;
              dropdown.style.right = `${window.innerWidth - buttonRect.right}px`;

              const removeDropdown = (event) => {
                  if (!dropdown.contains(event.target) && event.target !== loadButton && !loadButton.contains(event.target)) {
                      dropdown.remove();
                      document.removeEventListener('click', removeDropdown);
                  }
              };
              setTimeout(() => {
                  document.addEventListener('click', removeDropdown, { signal });
              }, 0);
          });
        }

        container.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
        });
    }

  return { createKeywordTag, setupKeywordInput }
}
