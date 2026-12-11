import React from 'react'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import { jsx, jsxs } from '../../src/spotify/jsx-runtime.ts'

afterEach(() => vi.unstubAllGlobals())

test('uses the host React renderer when the JSX runtime is unavailable', () => {
	vi.stubGlobal('window', { Spicetify: { React } })
	const child = jsx('li', { key: undefined, children: 'Track' }, 'first')
	const list = jsxs('ul', { children: [child] })

	expect(React.isValidElement(list)).toBe(true)
	expect(list).toMatchObject({ type: 'ul', props: { children: [child] } })
	expect(child.key).toBe('first')
	expect(jsx('li', { key: 'from props' }, 'fallback').key).toBe('from props')
	expect(jsx('li', { key: null }, 'fallback').key).toBe('null')
})
