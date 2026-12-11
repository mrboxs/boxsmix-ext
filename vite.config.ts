import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { recommended } from '@effect/tsgo/oxlint-presets'
import { defineConfig } from 'vite-plus'
import type { Plugin } from 'vite-plus'
import { voidPlugin } from 'void'

const ignorePatterns = [
	'**/node_modules/**',
	'**/dist/**',
	'**/build/**',
	'**/coverage/**',
	'**/.vite/**',
]

const libraryCompatibilitySources = [
	'src/library/chat/panel.ts',
	'src/library/custom-filter/modal.ts',
	'src/library/genre-filter/controller.ts',
	'src/library/genre-filter/settings.ts',
	'src/library/genres/catalog.ts',
	'src/library/genres/native-track.ts',
	'src/library/genres/providers.ts',
	'src/library/genres/queue-prefetch.ts',
	'src/library/genres/track-genres.ts',
	'src/library/metadata/album.ts',
	'src/library/metadata/artist-listeners.ts',
	'src/library/metadata/audio-stats.ts',
	'src/library/metadata/colors.ts',
	'src/library/metadata/core.ts',
	'src/library/metadata/play-counts.ts',
	'src/library/metadata/release-dates.ts',
	'src/library/metadata/track-details.ts',
	'src/library/metadata/track-utils.ts',
	'src/library/playlist-actions/reports.ts',
	'src/library/playlist-picker/library.ts',
	'src/library/playlist-picker/modal.ts',
	'src/library/runtime.ts',
	'src/library/ui/dialogs.ts',
	'src/library/ui/keywords.ts',
	'src/library/ui/track-preview.ts',
	'src/library/vibe-filter/controller.ts',
	'src/spotify/metadata/client.ts',
	'src/spotify/metadata/entities.ts',
	'tests/library/metadata-and-genres.test.ts',
]
const extensionEntry = 'src/extension.ts'
const extensionJsxSource = 'spicetify-jsx'
const extensionJsxRuntime = fileURLToPath(
	new URL('./src/spotify/jsx-runtime.ts', import.meta.url)
)
const extensionStylesheet = 'boxsmix.css'
const backendUrl = process.env.BOXSMIX_API_URL
	? new URL(process.env.BOXSMIX_API_URL)
	: null
if (
	backendUrl &&
	((backendUrl.protocol !== 'https:' &&
		backendUrl.origin !== 'http://127.0.0.1:8787') ||
		backendUrl.pathname !== '/' ||
		backendUrl.username ||
		backendUrl.password ||
		backendUrl.search ||
		backendUrl.hash)
) {
	throw new Error(
		'BOXSMIX_API_URL must be an HTTPS origin or http://127.0.0.1:8787'
	)
}

const extensionBundle: Plugin = {
	name: 'boxsmix-extension-bundle',
	generateBundle: {
		order: 'post',
		handler(_options, bundle) {
			const files = Object.values(bundle)
			const chunk = files.find(({ fileName }) => fileName === 'boxsmix.js')
			if (chunk?.type !== 'chunk') return

			const stylesheet = files.find(
				({ fileName }) => fileName === extensionStylesheet
			)
			if (stylesheet?.type === 'asset') {
				const css =
					typeof stylesheet.source === 'string'
						? stylesheet.source
						: new TextDecoder().decode(stylesheet.source)
				const injectStyles = `(() => {
  const id = 'boxsmix-bundle-styles'
  let style = document.getElementById(id)
  if (!style) {
    style = document.createElement('style')
    style.id = id
    document.head.append(style)
  }
  style.textContent = ${JSON.stringify(css)}
})();`
				chunk.code = `${injectStyles}\n${chunk.code}`
				delete bundle[extensionStylesheet]
			}

			const hash = createHash('sha256').update(chunk.code).digest('hex')
			chunk.code = `/*! Boxsmix-Build: ${hash} */\n${chunk.code}`
		},
	},
}

const packDefaults = {
	format: 'iife' as const,
	minify: true,
	clean: false,
	deps: {
		alwaysBundle: ['colorthief', /^effect(?:\/|$)/],
		onlyBundle: ['colorthief', 'effect'],
		onlyImport: [],
	},
	platform: 'browser' as const,
	target: 'es2022',
	dts: false,
	banner: [
		'/*! Boxsmix',
		readFileSync(new URL('./LICENSE', import.meta.url), 'utf8').trim(),
		'',
		readFileSync(
			new URL('./THIRD_PARTY_LICENSES', import.meta.url),
			'utf8'
		).trim(),
		'*/',
	].join('\n'),
}

const lintPlugins = [
	'typescript',
	'unicorn',
	'oxc',
	'import',
	'promise',
] as const

export default defineConfig({
	plugins: [voidPlugin()],
	server: { cors: false },
	staged: {
		'*': 'vp check --fix',
	},
	pack: [
		{
			...packDefaults,
			entry: { boxsmix: extensionEntry },
			alias: {
				[`${extensionJsxSource}/jsx-runtime`]: extensionJsxRuntime,
				[extensionJsxSource]: extensionJsxRuntime,
			},
			css: {
				fileName: extensionStylesheet,
				splitting: false,
				lightningcss: {
					projectRoot: fileURLToPath(new URL('.', import.meta.url)),
				},
			},
			define: { __BOXSMIX_API_URL__: JSON.stringify(backendUrl?.origin ?? '') },
			inputOptions: {
				moduleTypes: { '.jpg': 'dataurl' },
				transform: { jsx: { importSource: extensionJsxSource } },
			},
			outputOptions: { entryFileNames: 'boxsmix.js', codeSplitting: false },
			plugins: [extensionBundle],
		},
	],
	lint: {
		extends: [recommended],
		env: { browser: true, node: true },
		options: {
			typeAware: true,
			typeCheck: true,
		},
		ignorePatterns: [
			...ignorePatterns,
			...libraryCompatibilitySources,
			'src/library/dedicated-playlists/discovery.ts',
			extensionEntry,
		],
		categories: {
			correctness: 'error',
		},
		plugins: [...lintPlugins],
		jsPlugins: [
			{
				name: 'vite-plus',
				specifier: 'vite-plus/oxlint-plugin',
			},
		],
		rules: {
			// Vite+
			'vite-plus/prefer-vite-plus-imports': 'error',

			// JavaScript
			'eslint/array-callback-return': 'error',
			'eslint/curly': ['error', 'multi-line'],
			'eslint/eqeqeq': ['error', 'always', { null: 'ignore' }],
			'eslint/no-array-constructor': 'error',
			'eslint/no-case-declarations': 'error',
			'eslint/no-console': ['warn', { allow: ['debug', 'warn', 'error'] }],
			'eslint/no-else-return': 'error',
			'eslint/no-empty-function': 'error',
			'eslint/no-fallthrough': 'error',
			'eslint/no-regex-spaces': 'error',
			'eslint/no-shadow': 'warn',
			'eslint/no-undef': 'error',
			'eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
			'eslint/no-var': 'error',
			'eslint/prefer-const': 'error',
			'eslint/prefer-object-spread': 'error',
			'eslint/prefer-rest-params': 'error',
			'eslint/prefer-spread': 'error',
			'eslint/yoda': 'warn',

			// Imports
			'import/first': 'error',
			'import/no-commonjs': 'error',
			'import/no-duplicates': 'error',

			// TypeScript
			'typescript/adjacent-overload-signatures': 'error',
			'typescript/array-type': [
				'error',
				{ default: 'generic', readonly: 'generic' },
			],
			'typescript/ban-ts-comment': [
				'error',
				{
					'ts-expect-error': 'allow-with-description',
					'ts-ignore': 'allow-with-description',
				},
			],
			'typescript/ban-tslint-comment': 'error',
			'typescript/class-literal-property-style': 'error',
			'typescript/consistent-generic-constructors': 'error',
			'typescript/consistent-indexed-object-style': ['error', 'record'],
			'typescript/consistent-type-assertions': 'error',
			'typescript/consistent-type-imports': [
				'error',
				{ prefer: 'type-imports' },
			],
			'typescript/dot-notation': 'error',
			'typescript/no-confusing-non-null-assertion': 'error',
			'typescript/no-deprecated': 'warn',
			'typescript/no-empty-object-type': 'error',
			'typescript/no-explicit-any': ['error', { ignoreRestArgs: true }],
			'typescript/no-inferrable-types': ['error', { ignoreParameters: true }],
			'typescript/no-misused-promises': 'error',
			'typescript/no-namespace': 'error',
			'typescript/no-require-imports': 'error',
			'typescript/no-unnecessary-condition': 'error',
			'typescript/no-unnecessary-type-assertion': 'error',
			'typescript/no-unnecessary-type-constraint': 'error',
			'typescript/no-unsafe-argument': 'error',
			'typescript/no-unsafe-assignment': 'error',
			'typescript/no-unsafe-call': 'error',
			'typescript/no-unsafe-enum-comparison': 'error',
			'typescript/no-unsafe-function-type': 'error',
			'typescript/no-unsafe-member-access': 'error',
			'typescript/no-unsafe-return': 'error',
			'typescript/non-nullable-type-assertion-style': 'error',
			'typescript/only-throw-error': 'error',
			'typescript/prefer-find': 'error',
			'typescript/prefer-for-of': 'warn',
			'typescript/prefer-function-type': 'error',
			'typescript/prefer-includes': 'error',
			'typescript/prefer-nullish-coalescing': 'error',
			'typescript/prefer-optional-chain': 'error',
			'typescript/prefer-promise-reject-errors': 'error',
			'typescript/prefer-regexp-exec': 'error',
			'typescript/prefer-string-starts-ends-with': 'error',
			'typescript/require-await': 'warn',
			'typescript/restrict-plus-operands': 'error',
			'typescript/switch-exhaustiveness-check': 'error',

			// Unicorn
			'unicorn/escape-case': 'warn',
			'unicorn/explicit-length-check': 'warn',
			'unicorn/no-array-reverse': 'warn',
			'unicorn/no-array-sort': 'warn',
			'unicorn/prefer-array-flat-map': 'error',
			'unicorn/switch-case-braces': ['error', 'avoid'],
			'unicorn/throw-new-error': 'error',
		},
	},
	fmt: {
		ignorePatterns: [
			...ignorePatterns,
			'src/library/chat/panel.ts',
			'src/library/custom-filter/modal.ts',
			'src/library/runtime.ts',
		],
		endOfLine: 'lf',
		semi: false,
		singleQuote: true,
		useTabs: true,
		tabWidth: 2,
		trailingComma: 'es5',
		printWidth: 80,
		sortPackageJson: {
			sortScripts: true,
		},
	},
	test: {
		include: ['tests/**/*.{test,spec}.{js,ts,mjs,mts}'],
	},
})
