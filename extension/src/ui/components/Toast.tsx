export interface ToastMessage {
	id: number;
	text: string;
	kind?: "ok" | "err" | "info";
}

export function ToastRegion({toasts}: {toasts: ToastMessage[]}) {
	if (toasts.length === 0) return null;
	return (
		<div class="toast-region" aria-live="polite">
			{toasts.map((t) => (
				<div key={t.id} class={`toast${t.kind === "ok" ? " toast-ok" : t.kind === "err" ? " toast-err" : ""}`}>
					{t.text}
				</div>
			))}
		</div>
	);
}
