type SaveFileType = {
	description: string
	accept: Record<string, Array<string>>
}

declare global {
	interface Window {
		showSaveFilePicker?(options: {
			suggestedName: string
			types?: Array<SaveFileType>
		}): Promise<FileSystemFileHandle>
	}
}

export {}
