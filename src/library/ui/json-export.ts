import { isRecord } from '../../spotify/storage.ts'
import type {} from '../../types/file-system-access.d.ts'

export function createJsonExporter(
	showNotification: (message: string, isError?: boolean) => void
) {
	return async function exportJsonFile(
		data: unknown,
		fileName: string,
		successNotification?: string | null
	) {
		const jsonString =
			typeof data === 'string' ? data : JSON.stringify(data, null, 2)
		const blob = new Blob([jsonString], { type: 'application/json' })
		if (window.showSaveFilePicker) {
			try {
				const handle = await window.showSaveFilePicker({
					suggestedName: fileName,
					types: [
						{
							description: 'JSON Files',
							accept: { 'application/json': ['.json'] },
						},
					],
				})
				const writable = await handle.createWritable()
				await writable.write(blob)
				await writable.close()
				if (successNotification) showNotification(successNotification)
				return
			} catch (err) {
				if (isRecord(err) && err.name === 'AbortError') return
				console.error('Error saving file:', err)
				showNotification('Failed to export data.', true)
				return
			}
		}
		const url = URL.createObjectURL(blob)
		const a = document.createElement('a')
		a.href = url
		a.download = fileName
		document.body.appendChild(a)
		a.click()
		document.body.removeChild(a)
		URL.revokeObjectURL(url)
		if (successNotification) showNotification(successNotification)
	}
}
