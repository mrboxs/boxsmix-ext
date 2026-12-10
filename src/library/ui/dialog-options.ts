type Save<Value> = (
	value: Value,
	button: HTMLButtonElement,
	close: () => void
) => void | Promise<void>

type DialogOptions = {
	title: string
	descriptionHtml?: string
	saveButtonText?: string
	subtextHtml?: string
	onCancel?: (() => void) | null
}

type DropdownOption = { value: string; label: string }

type PrimaryInput = {
	inputLabel?: string
	inputType?: string
	inputValue?: string
	inputPlaceholder?: string
	dropdownOptions?: ReadonlyArray<DropdownOption> | null
}

export type SingleInputDialogOptions = DialogOptions &
	PrimaryInput & {
		mode?: 'single'
		onSave: Save<string>
	}

export type PairedInputDialogOptions = DialogOptions &
	PrimaryInput & {
		mode: 'paired'
		secondaryInputLabel: string
		secondaryInputValue?: string
		secondaryInputPlaceholder?: string
		secondaryInputType?: string
		onPrimaryChange?: (
			value: string,
			secondarySelect: HTMLSelectElement | null
		) => void
		onSave: Save<{ primary: string; secondary: string }>
	} & (
		| {
				dropdownOptions: ReadonlyArray<DropdownOption>
				secondaryDropdownOptions: ReadonlyArray<DropdownOption>
		  }
		| { dropdownOptions?: null; secondaryDropdownOptions?: null }
	)

type ToggleOption = {
	id: string
	label: string
	checked: boolean
	subtext?: string
}

type TogglesDialogOptions = DialogOptions & {
	mode: 'toggles'
	toggleOptions: ReadonlyArray<ToggleOption>
	onSave: Save<Record<string, boolean>>
}

export type NumberSettingsDialogOptions = DialogOptions & {
	mode: 'togglesAndNumber'
	toggleOptions: ReadonlyArray<ToggleOption>
	numberOption: {
		id: string
		label: string
		subtext?: string
		value?: number
		min?: number
		step?: number
		placeholder?: string
		disableWhenAllFalse?: ReadonlyArray<string>
	}
	onSave: Save<Record<string, boolean | number>>
}

export type SimpleInputDialogOptions =
	| SingleInputDialogOptions
	| PairedInputDialogOptions
	| TogglesDialogOptions
	| NumberSettingsDialogOptions
