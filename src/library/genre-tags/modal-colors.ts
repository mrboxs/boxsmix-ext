function applyGenreModalAccent(
	el: HTMLElement,
	r: number,
	g: number,
	b: number
) {
	const rN = r / 255,
		gN = g / 255,
		bN = b / 255
	const max = Math.max(rN, gN, bN),
		min = Math.min(rN, gN, bN)
	let h = 0,
		s = 0
	const l = (max + min) / 2
	if (max !== min) {
		const d = max - min
		s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
		switch (max) {
			case rN:
				h = ((gN - bN) / d + (gN < bN ? 6 : 0)) * 60
				break
			case gN:
				h = ((bN - rN) / d + 2) * 60
				break
			case bN:
				h = ((rN - gN) / d + 4) * 60
				break
		}
	}
	if (max === min || s < 0.08) {
		const baseLum = Math.max(150, Math.min(195, Math.round(l * 255 + 75)))
		const lightLum = Math.min(255, baseLum + 45)
		el.style.setProperty('--sp-pg-accent', `${baseLum}, ${baseLum}, ${baseLum}`)
		el.style.setProperty(
			'--sp-pg-accent-light',
			`${lightLum}, ${lightLum}, ${lightLum}`
		)
		return
	}
	const targetS = Math.max(0.65, Math.min(0.95, s * 1.25))
	const hslToRgb = (hVal: number, sVal: number, lVal: number) => {
		const c = (1 - Math.abs(2 * lVal - 1)) * sVal
		const x = c * (1 - Math.abs(((hVal / 60) % 2) - 1))
		const m = lVal - c / 2
		let r1 = 0,
			g1 = 0,
			b1 = 0
		if (hVal < 60) {
			r1 = c
			g1 = x
		} else if (hVal < 120) {
			r1 = x
			g1 = c
		} else if (hVal < 180) {
			g1 = c
			b1 = x
		} else if (hVal < 240) {
			g1 = x
			b1 = c
		} else if (hVal < 300) {
			r1 = x
			b1 = c
		} else {
			r1 = c
			b1 = x
		}
		return [
			Math.round((r1 + m) * 255),
			Math.round((g1 + m) * 255),
			Math.round((b1 + m) * 255),
		]
	}
	const [aR, aG, aB] = hslToRgb(h, targetS, 0.52)
	const [lR, lG, lB] = hslToRgb(h, Math.min(1, targetS * 0.95), 0.78)
	el.style.setProperty('--sp-pg-accent', `${aR}, ${aG}, ${aB}`)
	el.style.setProperty('--sp-pg-accent-light', `${lR}, ${lG}, ${lB}`)
}

export function updateGenreModalBackground(
	container: HTMLElement,
	coverUrl: string,
	r: number,
	g: number,
	b: number
) {
	const brightness = (r * 299 + g * 587 + b * 114) / 1000

	let cR = r,
		cG = g,
		cB = b
	let bgR = Math.round(r * 0.1)
	let bgG = Math.round(g * 0.1)
	let bgB = Math.round(b * 0.1)

	if (brightness < 80) {
		cR = Math.min(255, r + 60)
		cG = Math.min(255, g + 60)
		cB = Math.min(255, b + 60)
		bgR = Math.round(cR * 0.15)
		bgG = Math.round(cG * 0.15)
		bgB = Math.round(cB * 0.15)
	} else if (brightness > 180) {
		cR = Math.round(r * 0.7)
		cG = Math.round(g * 0.7)
		cB = Math.round(b * 0.7)
		bgR = Math.max(18, Math.round(cR * 0.15))
		bgG = Math.max(18, Math.round(cG * 0.15))
		bgB = Math.max(18, Math.round(cB * 0.15))
	}

	if (bgR < 18 && bgG < 18 && bgB < 18) {
		bgR = 18
		bgG = 18
		bgB = 18
	}

	applyGenreModalAccent(container, r, g, b)

	container.style.setProperty('--sp-modal-cr', `${cR}`)
	container.style.setProperty('--sp-modal-cg', `${cG}`)
	container.style.setProperty('--sp-modal-cb', `${cB}`)
	container.style.setProperty('--sp-modal-bgr', `${bgR}`)
	container.style.setProperty('--sp-modal-bgg', `${bgG}`)
	container.style.setProperty('--sp-modal-bgb', `${bgB}`)
	container.style.backgroundColor = `rgb(${bgR}, ${bgG}, ${bgB})`
	container.style.borderColor = 'rgba(255, 255, 255, 0.1)'

	const bgUrl = coverUrl ? `url('${coverUrl}')` : 'none'
	container.style.setProperty('--sp-modal-bg-url', bgUrl)

	const newBgWrapper = document.createElement('div')
	newBgWrapper.className = 'sp-genre-bg-layer'

	const canvas = document.createElement('div')
	canvas.className = 'sp-genre-bg-canvas'
	newBgWrapper.appendChild(canvas)

	const oldBgs = container.querySelectorAll('.sp-genre-bg-layer')
	const lastOldBg = oldBgs.length > 0 ? oldBgs[oldBgs.length - 1] : null

	if (lastOldBg?.nextSibling) {
		container.insertBefore(newBgWrapper, lastOldBg.nextSibling)
	} else {
		container.insertBefore(newBgWrapper, container.firstChild)
	}

	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			newBgWrapper.style.opacity = '1'
		})
	})

	oldBgs.forEach((oldBg) => {
		setTimeout(() => oldBg.remove(), 250)
	})
}
