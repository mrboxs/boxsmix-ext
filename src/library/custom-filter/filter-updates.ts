const FILTER_DELAY_MS = 800

export function createFilterUpdates(
	recompute: () => Promise<void>,
	signal: AbortSignal
) {
	let timer: ReturnType<typeof setTimeout> | undefined
	let running: Promise<void> | undefined
	let pending = false

	function cancelTimer() {
		clearTimeout(timer)
		timer = undefined
	}

	async function recomputePending() {
		try {
			while (pending && !signal.aborted) {
				pending = false
				await recompute()
			}
		} catch (error) {
			pending = true
			throw error
		} finally {
			running = undefined
		}
	}

	function update() {
		if (signal.aborted) return Promise.resolve()
		cancelTimer()
		pending = true
		running ??= Promise.resolve().then(recomputePending)
		return running
	}

	function schedule(onUpdated: () => void, onError: (error: unknown) => void) {
		if (signal.aborted) return
		cancelTimer()
		timer = setTimeout(() => {
			void update().then(onUpdated, onError)
		}, FILTER_DELAY_MS)
	}

	async function flush() {
		while (!signal.aborted) {
			if (timer !== undefined || (pending && !running)) {
				await update()
			} else if (running) {
				await running
			} else {
				return
			}
		}
	}

	signal.addEventListener('abort', cancelTimer, { once: true })
	return { update, schedule, flush }
}
