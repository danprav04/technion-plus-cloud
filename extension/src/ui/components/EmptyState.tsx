import {Icon} from "./Icons";

export function EmptyState({
	icon = "tasks",
	title,
	description,
	action,
}: {
	icon?: string;
	title: string;
	description?: string;
	action?: preact.ComponentChildren;
}) {
	return (
		<div class="empty-state">
			<Icon name={icon} size={28} />
			<div class="empty-state-title">{title}</div>
			{description && <div class="empty-state-desc">{description}</div>}
			{action}
		</div>
	);
}
