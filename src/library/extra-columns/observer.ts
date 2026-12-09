import {
	LIKE_BUTTON_CLASS,
	LIKE_WRAPPER_CLASSES,
} from '../like-button/styles.ts'

export function observeColumnTracklist(
	main: HTMLElement,
	updateFn: () => void
) {
	const isOwnNode = (node: Element) =>
		!!(
			node.classList.contains('sp-extra-col-header') ||
			node.classList.contains('sp-extra-col-cell') ||
			node.classList.contains('sp-extra-col-skel') ||
			node.classList.contains('sp-col-resizer') ||
			node.classList.contains('sp-artist-header-wrapper') ||
			node.classList.contains(LIKE_WRAPPER_CLASSES.trackRows) ||
			node.classList.contains(LIKE_BUTTON_CLASS)
		)
	const isRowNode = (node: Node) => {
		if (!(node instanceof Element) || isOwnNode(node)) return false
		const cl = node.classList
		if (
			cl.contains('main-trackList-trackListRow') ||
			node.getAttribute('role') === 'row'
		) {
			return true
		}
		return Boolean(
			node.querySelector('.main-trackList-trackListRow, [role="row"]')
		)
	}
	const isRelevantNode = (node: Node) => {
		if (!(node instanceof Element) || isOwnNode(node)) return false
		const cl = node.classList
		const role = node.getAttribute('role')
		if (
			cl.contains('main-trackList-trackListRow') ||
			cl.contains('main-trackList-trackListRowGrid') ||
			role === 'row' ||
			cl.contains('main-trackList-rowSectionVariable') ||
			role === 'gridcell' ||
			role === 'columnheader' ||
			cl.contains('djInfoList') ||
			cl.contains('starRatings') ||
			cl.contains('main-trackList-trackList') ||
			role === 'grid'
		) {
			return true
		}
		return Boolean(
			node.querySelector(
				'.main-trackList-trackListRow, .main-trackList-trackList, .main-trackList-trackListRowGrid, .main-trackList-rowSectionVariable, [role="gridcell"], [role="row"], [role="columnheader"], .djInfoList, .starRatings'
			)
		)
	}

	let lastRun = 0
	let trailingTimer: ReturnType<typeof setTimeout> | undefined
	let trailingRaf: number | undefined
	const cancelUpdate = () => {
		if (trailingTimer) {
			clearTimeout(trailingTimer)
			trailingTimer = undefined
		}
		if (trailingRaf) {
			cancelAnimationFrame(trailingRaf)
			trailingRaf = undefined
		}
	}
	const flush = () => {
		cancelUpdate()
		lastRun = performance.now()
		updateFn()
	}

	const observer = new MutationObserver((mutations) => {
		let shouldUpdate = false
		let hasAddedRow = false
		for (const mutation of mutations) {
			if (mutation.type === 'attributes') {
				const target = mutation.target
				if (target instanceof Element && !isOwnNode(target)) {
					const role = target.getAttribute('role')
					if (
						role === 'columnheader' ||
						role === 'gridcell' ||
						target.classList.contains('main-trackList-rowSectionVariable')
					) {
						shouldUpdate = true
					}
				}
				continue
			}
			for (const node of mutation.addedNodes) {
				if (isRowNode(node)) {
					shouldUpdate = true
					hasAddedRow = true
					break
				}
				if (!shouldUpdate && isRelevantNode(node)) shouldUpdate = true
			}
			if (hasAddedRow) break
			if (!shouldUpdate) {
				for (const node of mutation.removedNodes) {
					if (node instanceof Element && !isOwnNode(node)) {
						const role = node.getAttribute('role')
						if (
							role === 'columnheader' ||
							node.classList.contains('djInfoList') ||
							node.classList.contains('starRatings')
						) {
							shouldUpdate = true
							break
						}
					}
				}
			}
		}
		if (!shouldUpdate) return
		if (hasAddedRow || performance.now() - lastRun >= 16) {
			flush()
		} else if (!trailingTimer && !trailingRaf) {
			trailingRaf = requestAnimationFrame(flush)
			trailingTimer = setTimeout(flush, 32)
		}
	})
	observer.observe(main, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ['data-hidden'],
	})
	return () => {
		observer.disconnect()
		cancelUpdate()
	}
}
