import { requireControl } from './dialog-dom.ts'

export type NotificationHistoryEntry = {
	id: number
	text: string
	type: string
	timestamp: number
	count?: number
}

type HistoryCache = {
	get(
		store: 'notificationHistory',
		key: 'logs'
	): Promise<Array<NotificationHistoryEntry> | null>
	set(
		store: 'notificationHistory',
		key: 'logs',
		entries: Array<NotificationHistoryEntry>
	): Promise<void>
}

const MAX_NOTIFICATION_HISTORY = 100

export function createNotificationHistory(cache: HistoryCache) {
	let entries: Array<NotificationHistoryEntry> = []
	const persist = () => {
		void cache.set('notificationHistory', 'logs', entries)
	}
	return {
		get entries(): ReadonlyArray<NotificationHistoryEntry> {
			return entries
		},
		async load() {
			const saved = await cache.get('notificationHistory', 'logs')
			if (saved) entries = saved
		},
		record(text: string, type: string, coalesce = true) {
			const latest = entries.at(0)
			if (coalesce && latest?.text === text && latest.type === type) {
				latest.timestamp = Date.now()
				const count = latest.count ?? 1
				latest.count = count === 0 || Number.isNaN(count) ? 2 : count + 1
			} else {
				const entry = {
					id: Date.now() + Math.random(),
					text,
					type,
					timestamp: Date.now(),
					count: 1,
				}
				entries.unshift(entry)
				if (entries.length > MAX_NOTIFICATION_HISTORY) entries.pop()
			}
			persist()
		},
		clear() {
			entries = []
			persist()
		},
	}
}

export type NotificationHistory = ReturnType<typeof createNotificationHistory>

function renderNotificationHistory(
	entries: ReadonlyArray<NotificationHistoryEntry>
) {
	if (entries.length === 0) {
		return '<div class="sp-notif-empty">No notifications yet.</div>'
	}
	return entries
		.map(({ timestamp, type, count, text }) => {
			const date = new Date(timestamp)
			const timeStr = date.toLocaleTimeString([], {
				hour: '2-digit',
				minute: '2-digit',
			})
			const dateStr = date.toLocaleDateString()
			const typeClass =
				type === 'error' || type === 'warning' || type === 'sticky'
					? type
					: 'info'
			const badgeHtml =
				count && count > 1
					? `<span style="background: rgba(255,255,255,0.1); padding: 2px 6px; border-radius: 10px; font-size: 11px; margin-left: 6px; vertical-align: middle;">x${count}</span>`
					: ''
			return `
                <div class="sp-notif-item ${typeClass}">
                    <div class="sp-notif-time">${dateStr} • ${timeStr}</div>
                    <div class="sp-notif-text">${text}${badgeHtml}</div>
                </div>
            `
		})
		.join('')
}

export function bindNotificationHistory(
	root: ParentNode,
	history: NotificationHistory,
	signal: AbortSignal
) {
	const button = requireControl<HTMLButtonElement>(
		root,
		'#notificationHistoryBtn'
	)
	const dropdown = requireControl(root, '#notificationHistoryDropdown')
	const list = requireControl(root, '.sp-notif-history-list')
	const clear = requireControl<HTMLButtonElement>(root, '#clearNotifHistoryBtn')
	function dismiss() {
		if (!dropdown.classList.contains('visible')) return false
		dropdown.classList.remove('visible')
		button.classList.remove('active')
		return true
	}
	document.addEventListener(
		'click',
		(event) => {
			const path = event.composedPath()
			if (!path.includes(button) && !path.includes(dropdown)) dismiss()
		},
		{ signal }
	)
	clear.addEventListener(
		'click',
		(event) => {
			event.stopPropagation()
			history.clear()
			list.innerHTML = renderNotificationHistory(history.entries)
		},
		{ signal }
	)
	button.addEventListener(
		'click',
		(event) => {
			event.stopPropagation()
			if (dismiss()) return
			list.innerHTML = renderNotificationHistory(history.entries)
			dropdown.classList.add('visible')
			button.classList.add('active')
		},
		{ signal }
	)
	return dismiss
}
