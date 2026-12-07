export function bindAnalysisCarousel(
	shadowRoot: ShadowRoot,
	signal: AbortSignal
) {
	const carouselViewport =
		shadowRoot.querySelector<HTMLElement>('#carousel-viewport')
	const carouselPages =
		shadowRoot.querySelectorAll<HTMLElement>('.carousel-page')
	const pageDots = shadowRoot.querySelectorAll<HTMLElement>('.sp-page-dot')

	if (carouselViewport && carouselPages.length === pageDots.length) {
		let isNavigating = false
		let navTimeout: ReturnType<typeof setTimeout> | undefined

		let wheelLock = false
		let lastDelta = 0
		let lastNavTime = 0
		let wheelResetTimeout: ReturnType<typeof setTimeout> | undefined
		let innerScrollAccumulator = 0
		let innerScrollResetTimer: ReturnType<typeof setTimeout> | undefined
		let lastInnerDirection = 0

		carouselViewport.addEventListener(
			'wheel',
			(e) => {
				const innerScroll = (e.target as HTMLElement).closest<HTMLElement>(
					'.scrollable-content'
				)
				if (innerScroll) {
					const hasScrollbar =
						innerScroll.scrollHeight > innerScroll.clientHeight + 2
					if (hasScrollbar) {
						const canScrollUp = innerScroll.scrollTop > 0
						const canScrollDown =
							Math.ceil(innerScroll.scrollTop + innerScroll.clientHeight) <
							innerScroll.scrollHeight
						if (
							(e.deltaY < 0 && canScrollUp) ||
							(e.deltaY > 0 && canScrollDown)
						) {
							innerScrollAccumulator = 0
							return
						}

						e.preventDefault()

						const currentDirection = Math.sign(e.deltaY)
						if (currentDirection !== lastInnerDirection) {
							innerScrollAccumulator = 0
							lastInnerDirection = currentDirection
						}

						innerScrollAccumulator += Math.abs(e.deltaY)

						clearTimeout(innerScrollResetTimer)
						innerScrollResetTimer = setTimeout(() => {
							innerScrollAccumulator = 0
						}, 350)

						if (innerScrollAccumulator < 280) {
							return
						}

						innerScrollAccumulator = 0
					}
				}

				e.preventDefault()

				const delta = Math.abs(e.deltaY)
				const now = Date.now()

				const isAcceleration = delta > lastDelta * 1.8 && delta > 25
				const isTimeElapsed = now - lastNavTime > 500

				if (wheelLock && (isAcceleration || isTimeElapsed)) {
					wheelLock = false
				}

				lastDelta = delta

				clearTimeout(wheelResetTimeout)
				wheelResetTimeout = setTimeout(() => {
					wheelLock = false
					lastDelta = 0
				}, 250)

				if (wheelLock || delta < 15) return

				let currentIndex = Array.from(pageDots).findIndex((d) =>
					d.classList.contains('active')
				)
				if (currentIndex === -1) currentIndex = 0

				const nextIndex =
					e.deltaY > 0
						? Math.min(currentIndex + 1, carouselPages.length - 1)
						: Math.max(currentIndex - 1, 0)

				if (nextIndex !== currentIndex) {
					wheelLock = true
					lastNavTime = now
					isNavigating = true

					pageDots.forEach((d, i) =>
						d.classList.toggle('active', i === nextIndex)
					)

					const targetPage = carouselPages[nextIndex]
					const targetY =
						targetPage.offsetTop -
						carouselViewport.clientHeight / 2 +
						targetPage.clientHeight / 2
					carouselViewport.scrollTo({ top: targetY, behavior: 'smooth' })

					clearTimeout(navTimeout)
					navTimeout = setTimeout(() => {
						isNavigating = false
					}, 600)
				}
			},
			{ passive: false, signal }
		)

		pageDots.forEach((dot, index) => {
			dot.addEventListener(
				'click',
				(e) => {
					e.stopPropagation()

					wheelLock = true
					lastNavTime = Date.now()
					isNavigating = true

					pageDots.forEach((d, i) => d.classList.toggle('active', i === index))

					const targetPage = carouselPages[index]
					const targetY =
						targetPage.offsetTop -
						carouselViewport.clientHeight / 2 +
						targetPage.clientHeight / 2
					carouselViewport.scrollTo({ top: targetY, behavior: 'smooth' })

					clearTimeout(navTimeout)
					navTimeout = setTimeout(() => {
						isNavigating = false
					}, 600)
				},
				{ signal }
			)
		})

		const pageObserver = new IntersectionObserver(
			(entries) => {
				if (isNavigating) return

				let maxVisible: Element | null = null
				let maxRatio = 0
				for (const entry of entries) {
					if (entry.isIntersecting && entry.intersectionRatio > maxRatio) {
						maxRatio = entry.intersectionRatio
						maxVisible = entry.target
					}
				}

				if (maxVisible && maxRatio > 0.2) {
					const idx = Array.from(carouselPages).findIndex(
						(page) => page === maxVisible
					)
					if (idx !== -1) {
						pageDots.forEach((d, i) => d.classList.toggle('active', i === idx))
					}
				}
			},
			{
				root: carouselViewport,
				threshold: [0.2, 0.4, 0.6, 0.8, 1.0],
			}
		)

		carouselPages.forEach((page) => pageObserver.observe(page))
		signal.addEventListener(
			'abort',
			() => {
				pageObserver.disconnect()
				clearTimeout(navTimeout)
				clearTimeout(wheelResetTimeout)
				clearTimeout(innerScrollResetTimer)
			},
			{ once: true }
		)
	}
}
