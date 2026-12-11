import type React from 'react'
import type * as ReactJSXRuntime from 'react/jsx-runtime'

function getJsxRuntime() {
	const runtime = window.Spicetify?.ReactJSX
	if (!runtime) {
		throw new Error('Spicetify.ReactJSX must be ready before rendering JSX')
	}
	return runtime
}

export const Fragment = Symbol.for('react.fragment')

export const jsx: typeof ReactJSXRuntime.jsx = (type, props, key) =>
	getJsxRuntime().jsx(type, props, key)

export const jsxs: typeof ReactJSXRuntime.jsxs = (type, props, key) =>
	getJsxRuntime().jsxs(type, props, key)

export function createElement(...args: Parameters<typeof React.createElement>) {
	const react = window.Spicetify?.React
	if (!react) {
		throw new Error('Spicetify.React must be ready before rendering JSX')
	}
	return react.createElement(...args)
}
