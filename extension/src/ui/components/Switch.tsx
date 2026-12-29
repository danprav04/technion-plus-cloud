export function Switch({
	checked,
	onChange,
	label,
	id,
}: {
	checked: boolean;
	onChange: (next: boolean) => void;
	label?: string;
	id?: string;
}) {
	return (
		<label class="switch-row" htmlFor={id}>
			<input
				id={id}
				type="checkbox"
				class="switch-input sr-only"
				checked={checked}
				onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)}
			/>
			<span class="switch-track" aria-hidden="true">
				<span class="switch-thumb" />
			</span>
			{label && <span class="switch-label">{label}</span>}
		</label>
	);
}
