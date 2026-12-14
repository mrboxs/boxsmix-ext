export function normalizeDateInputString(val: string) {
	if (!val) return ''
	const cleanVal = String(val).trim().replace(/\//g, '-')
	if (/^\d{4}$/.test(cleanVal)) {
		const y = parseInt(cleanVal, 10)
		return y >= 1000 && y <= 9999 ? `${y}` : ''
	}
	if (/^\d{4}-\d{1,2}$/.test(cleanVal)) {
		const [yStr, mStr] = cleanVal.split('-')
		const y = parseInt(yStr, 10)
		const m = parseInt(mStr, 10)
		return y >= 1000 && y <= 9999 && m >= 1 && m <= 12
			? `${y}-${String(m).padStart(2, '0')}`
			: ''
	}
	if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(cleanVal)) {
		const [yStr, mStr, dStr] = cleanVal.split('-')
		const y = parseInt(yStr, 10)
		const m = parseInt(mStr, 10)
		const d = parseInt(dStr, 10)
		const dateObj = new Date(y, m - 1, d)
		return dateObj.getFullYear() === y &&
			dateObj.getMonth() === m - 1 &&
			dateObj.getDate() === d
			? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
			: ''
	}
	const d = new Date(cleanVal)
	if (
		!Number.isNaN(d.getTime()) &&
		d.getFullYear() >= 1000 &&
		d.getFullYear() <= 9999
	) {
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
	}
	return ''
}

function formatDatePickerValue(val: string) {
	const norm = normalizeDateInputString(val)
	if (!norm) return ''
	if (/^\d{4}$/.test(norm)) return `${norm}-01-01`
	if (/^\d{4}-\d{2}$/.test(norm)) return `${norm}-01`
	return norm
}

export function parseDateFilterString(
	val: string,
	isMax = false,
	isLocal = false
) {
	if (!val) return NaN
	const cleanVal = String(val).trim().replace(/\//g, '-')
	let y, m, d
	if (/^\d{4}$/.test(cleanVal)) {
		y = parseInt(cleanVal, 10)
		if (y < 1000 || y > 9999) return NaN
		m = isMax ? 11 : 0
		d = isMax ? 31 : 1
	} else if (/^\d{4}-\d{1,2}$/.test(cleanVal)) {
		const parts = cleanVal.split('-')
		y = parseInt(parts[0], 10)
		m = parseInt(parts[1], 10) - 1
		if (y < 1000 || y > 9999 || m < 0 || m > 11) return NaN
		if (isMax) {
			m += 1
			d = 0
		} else {
			d = 1
		}
	} else if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(cleanVal)) {
		const parts = cleanVal.split('-')
		y = parseInt(parts[0], 10)
		m = parseInt(parts[1], 10) - 1
		d = parseInt(parts[2], 10)
		if (y < 1000 || y > 9999 || m < 0 || m > 11 || d < 1 || d > 31) return NaN
	} else {
		const parsed = new Date(cleanVal)
		if (Number.isNaN(parsed.getTime())) return NaN
		const isISO = /^\d{4}-\d{2}-\d{2}/.test(cleanVal)
		if (isISO) {
			y = parsed.getUTCFullYear()
			m = parsed.getUTCMonth()
			d = parsed.getUTCDate()
		} else {
			y = parsed.getFullYear()
			m = parsed.getMonth()
			d = parsed.getDate()
		}
		if (y < 1000 || y > 9999) return NaN
	}
	const h = isMax ? 23 : 0,
		min = isMax ? 59 : 0,
		s = isMax ? 59 : 0,
		ms = isMax ? 999 : 0
	return isLocal
		? new Date(y, m, d, h, min, s, ms).getTime()
		: Date.UTC(y, m, d, h, min, s, ms)
}

export function setupDatePicker(
	root: ParentNode,
	inputId: string,
	pickerId: string,
	btnId: string
) {
	const input = root.querySelector<HTMLInputElement>(`#${inputId}`)
	const picker = root.querySelector<HTMLInputElement>(`#${pickerId}`)
	const btn = root.querySelector(`#${btnId}`)
	if (!picker || !input || !btn) return

	btn.addEventListener('click', (e) => {
		e.preventDefault()
		e.stopPropagation()
		picker.value = formatDatePickerValue(input.value)
		try {
			picker.showPicker()
		} catch (err) {
			console.warn(
				'[BoxsMix] showPicker not supported or element blocked.',
				err
			)
		}
	})

	picker.addEventListener('change', () => {
		if (picker.value) {
			input.value = picker.value
			input.dispatchEvent(new Event('input', { bubbles: true }))
			input.dispatchEvent(new Event('change', { bubbles: true }))
			input.dispatchEvent(new Event('blur', { bubbles: true }))
		}
	})
}
