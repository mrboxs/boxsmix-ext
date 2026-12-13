import { extraColumnGridStyles } from '../extra-columns/styles.ts'
import { genreTagStyles } from '../genre-tags/tags.ts'
import { nowPlayingDataStyles } from '../now-playing-data/bar.ts'

const spSpinnerLoaderStyle = `.sp-spinner-loader { border: 2px solid rgba(255, 255, 255, 0.2); border-top: 2px solid #1db954; border-radius: 50%; width: 24px; height: 24px; animation: spSpinnerSpin 1s linear infinite; box-sizing: border-box; display: block; } @keyframes spSpinnerSpin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`

export function installLibraryStyles() {
	const styleElement = document.createElement('style')
	styleElement.innerHTML = `
    ${spSpinnerLoaderStyle}
    .boxsmix-font-scope,
    .boxsmix-font-scope * {
      font-family: 'SpotifyMixUI', sans-serif !important;
    }
    .boxsmix-failed-cell {
      position: relative;
      cursor: help;
      text-decoration: underline;
      text-decoration-style: dotted;
      text-decoration-color: var(--spice-subtext);
      text-underline-offset: 2px;
    }
    .boxsmix-tooltip {
      visibility: hidden;
      width: max-content;
      max-width: 300px;
      background-color: #282828;
      color: #fff;
      text-align: center;
      border-radius: 4px;
      padding: 6px 10px;
      position: absolute;
      z-index: 1;
      bottom: 125%;
      left: 50%;
      transform: translateX(-50%);
      opacity: 0;
      transition: opacity 0.2s;
      font-size: 12px;
      box-shadow: 0 2px 4px rgba(0,0,0,0.2);
      pointer-events: none;
      text-decoration: none;
      white-space: normal;
      word-wrap: break-word;
      line-height: 1.4;
    }
    .boxsmix-failed-cell:hover .boxsmix-tooltip {
      visibility: visible;
      opacity: 1;
    }
    .loader {
      position: relative;
      width: 8px;
      height: 8px;
      border-radius: 5px;
      background-color: #b3b3b3;
      color: #b3b3b3;
      animation: 0.4s linear 0.2s infinite alternate none running loader;
    }

    .loader::before,
    .loader::after {
      content: "";
      display: inline-block;
      position: absolute;
      top: 0px;
    }

    .loader::before {
      left: -15px;
      width: 8px;
      height: 8px;
      border-radius: 5px;
      background-color: #b3b3b3;
      color: #b3b3b3;
      animation: 0.4s ease 0s infinite alternate none running loader;
    }

    .loader::after {
      left: 15px;
      width: 8px;
      height: 8px;
      border-radius: 5px;
      background-color: #b3b3b3;
      color: #b3b3b3;
      animation: 0.4s ease 0.4s infinite alternate none running loader;
    }

    @keyframes loader {
      0% {
        background-color: #8d8d8d;
      }
      50%,
      100% {
        background-color: #cccccc;
      }
    }
    .Button-sc-qlcn5g-0.Button-small-buttonTertiary-useBrowserDefaultFocusStyle {
      cursor: default;
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 5px;
    }
${extraColumnGridStyles}
${nowPlayingDataStyles}
${genreTagStyles}
  `
	document.head.appendChild(styleElement)
}
