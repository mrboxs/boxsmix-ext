import type React from 'react'
import type * as ReactJSXRuntime from 'react/jsx-runtime'

export const Fragment = Symbol.for('react.fragment')

const classicJsx: typeof ReactJSXRuntime.jsx = (type, props, key) => {
	const { key: elementKey = key, ...config } = (props ?? {}) as React.Attributes
	return createElement(type, { ...config, key: elementKey })
}

export const jsx: typeof ReactJSXRuntime.jsx = (type, props, key) =>
	window.Spicetify?.ReactJSX?.jsx(type, props, key) ??
	classicJsx(type, props, key)

export const jsxs: typeof ReactJSXRuntime.jsxs = (type, props, key) =>
	window.Spicetify?.ReactJSX?.jsxs(type, props, key) ??
	classicJsx(type, props, key)

export function createElement(...args: Parameters<typeof React.createElement>) {
	const react = window.Spicetify?.React
	if (!react) {
		throw new Error('Spicetify.React must be ready before rendering JSX')
	}
	return react.createElement(...args)
}
