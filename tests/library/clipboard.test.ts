import { afterEach, expect, test, vi } from 'vite-plus/test'
import { copyText } from '../../src/library/ui/clipboard.ts'

afterEach(() => vi.unstubAllGlobals())

function clipboardDocument(activeElement: unknown = null) {
	const input = {
		value: '',
		style: { cssText: '' },
		select: vi.fn(),
		remove: vi.fn(),
	}
	const createElement = vi.fn(() => input)
	const appendChild = vi.fn()
	const execCommand = vi.fn<(command: string) => boolean>()
	vi.stubGlobal('document', {
		activeElement,
		createElement,
		body: { appendChild },
		execCommand,
	})
	return { input, createElement, appendChild, execCommand }
}

test('uses the available clipboard API without inserting a temporary control', async () => {
	const { createElement } = clipboardDocument()
	const writeText = vi
		.fn<(text: string) => Promise<void>>()
		.mockResolvedValue(undefined)
	vi.stubGlobal('navigator', { clipboard: { writeText } })
	expect(await copyText('Track - Artist')).toBe(true)
	expect(writeText).toHaveBeenCalledExactlyOnceWith('Track - Artist')
	expect(createElement).not.toHaveBeenCalled()
})

test.each([true, false])(
	'cleans up the fallback control and reports copy result %s',
	async (copied) => {
		const focus = vi.fn()
		const { input, appendChild, execCommand } = clipboardDocument({
			shadowRoot: { activeElement: { isConnected: true, focus } },
		})
		execCommand.mockReturnValue(copied)
		const writeText = vi
			.fn<(text: string) => Promise<void>>()
			.mockRejectedValue(new Error('Clipboard denied'))
		vi.stubGlobal('navigator', { clipboard: { writeText } })

		expect(await copyText('Track - Artist')).toBe(copied)
		expect(input.value).toBe('Track - Artist')
		expect(appendChild).toHaveBeenCalledExactlyOnceWith(input)
		expect(input.select).toHaveBeenCalledTimes(1)
		expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy')
		expect(input.remove).toHaveBeenCalledTimes(1)
		expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
	}
)

test('cleans up the fallback control when an older client throws', async () => {
	const { input, execCommand } = clipboardDocument()
	execCommand.mockImplementation(() => {
		throw new Error('Copy unavailable')
	})
	vi.stubGlobal('navigator', {})

	expect(await copyText('Track - Artist')).toBe(false)
	expect(input.remove).toHaveBeenCalledTimes(1)
})
