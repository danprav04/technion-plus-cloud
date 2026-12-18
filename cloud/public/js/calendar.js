import {
	escapeHtml,
	formatAbsDate,
	formatRelativeTime,
	formatShortTime,
	ICONS,
	isSafeHttpUrl,
	SYSTEM_LABELS,
} from "./api.js";
import {
	buildCoursesLookup,
	collectSortedCourseNames,
	getBucketInfo,
	getCourseDisplay,
	matchesAssignmentFilters,
	populateCourseSelect,
	renderAssignmentCard,
	renderSkeletonView,
	renderSystemFilterChips,
} from "./ui.js";

export const WEEKDAYS_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
export const WEEKDAYS_LONG = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

const monthYearFmt = new Intl.DateTimeFormat("he-IL", {
	month: "long",
	year: "numeric",
});

const shortMonthFmt = new Intl.DateTimeFormat("he-IL", {
	month: "short",
});

const fullDayHeadingFmt = new Intl.DateTimeFormat("he-IL", {
	weekday: "long",
	day: "numeric",
	month: "long",
	year: "numeric",
});

const weekDayMonthFmt = new Intl.DateTimeFormat("he-IL", {
	day: "numeric",
	month: "short",
});

function pad2(n) {
	return String(n).padStart(2, "0");
}

export function toLocalDateKey(input) {
	if (input === null || input === undefined) return null;
	const d = input instanceof Date ? input : new Date(input);
	const ms = d.getTime();
	if (Number.isNaN(ms)) return null;
	return `${String(d.getFullYear()).padStart(4, "0")}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseDateKey(key) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ""));
	if (!m) return null;
	const year = Number(m[1]);
	const month = Number(m[2]);
	const day = Number(m[3]);
	const d = new Date(year, month - 1, day);
	if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
		return null;
	}
	return d;
}

export function addDaysToKey(key, deltaDays) {
	const d = parseDateKey(key);
	if (!d) return null;
	return toLocalDateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + deltaDays));
}

export function addMonths(year, month0, deltaMonths) {
	const d = new Date(year, month0 + deltaMonths, 1);
	return {year: d.getFullYear(), month0: d.getMonth()};
}

export function getMonthGridDays(year, month0) {
	const first = new Date(year, month0, 1);
	const last = new Date(year, month0 + 1, 0);
	const startOffset = first.getDay(); // 0 (Sunday) .. 6 (Saturday)
	const endOffset = 6 - last.getDay();
	const daysInMonth = last.getDate();

	const days = [];
	for (let offset = -startOffset; offset < daysInMonth + endOffset; offset++) {
		const d = new Date(year, month0, 1 + offset);
		days.push({
			key: toLocalDateKey(d),
			year: d.getFullYear(),
			month0: d.getMonth(),
			day: d.getDate(),
			weekday: d.getDay(),
			inMonth: d.getFullYear() === year && d.getMonth() === month0,
		});
	}
	return days;
}

export function getWeekGridDays(anchorDateKey) {
	const anchor = parseDateKey(anchorDateKey) ?? new Date();
	const startDay = anchor.getDate() - anchor.getDay();
	const days = [];
	for (let i = 0; i < 7; i++) {
		const d = new Date(anchor.getFullYear(), anchor.getMonth(), startDay + i);
		days.push({
			key: toLocalDateKey(d),
			year: d.getFullYear(),
			month0: d.getMonth(),
			day: d.getDate(),
			weekday: d.getDay(),
			inMonth: true,
		});
	}
	return days;
}

export function sortDayAssignments(a, b) {
	if (a.done !== b.done) return a.done ? 1 : -1;
	const aDue = a.dueAt ?? Number.POSITIVE_INFINITY;
	const bDue = b.dueAt ?? Number.POSITIVE_INFINITY;
	if (aDue !== bDue) return aDue - bDue;
	if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
	return a.title.localeCompare(b.title, "he");
}

export function groupAssignmentsByDate(assignments) {
	const byDate = new Map();
	const undated = [];
	for (const item of assignments || []) {
		if (item.dueAt === null || item.dueAt === undefined) {
			undated.push(item);
			continue;
		}
		const key = toLocalDateKey(item.dueAt);
		if (!key) {
			undated.push(item);
			continue;
		}
		let list = byDate.get(key);
		if (!list) {
			list = [];
			byDate.set(key, list);
		}
		list.push(item);
	}
	for (const list of byDate.values()) {
		list.sort(sortDayAssignments);
	}
	undated.sort((a, b) => {
		if (a.done !== b.done) return a.done ? 1 : -1;
		if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
		return a.title.localeCompare(b.title, "he");
	});
	return {byDate, undated};
}

export function pickBestDateInDays(days, byDate, todayKey) {
	const primaryDays = days.filter((d) => d.inMonth !== false);
	const candidates = primaryDays.length > 0 ? primaryDays : days;
	if (todayKey && candidates.some((d) => d.key === todayKey)) {
		return todayKey;
	}
	const withOpen = candidates.find((d) => (byDate.get(d.key) || []).some((a) => !a.done));
	if (withOpen) return withOpen.key;
	const withAny = candidates.find((d) => (byDate.get(d.key) || []).length > 0);
	if (withAny) return withAny.key;
	return candidates[0]?.key ?? todayKey;
}

export function formatMonthTitle(year, month0) {
	return monthYearFmt.format(new Date(year, month0, 1));
}

export function formatWeekRangeTitle(weekDays) {
	if (!weekDays || weekDays.length === 0) return "";
	const first = weekDays[0];
	const last = weekDays[weekDays.length - 1];
	const firstDate = new Date(first.year, first.month0, first.day);
	const lastDate = new Date(last.year, last.month0, last.day);
	if (first.year === last.year && first.month0 === last.month0) {
		return `${first.day}–${last.day} ב${monthYearFmt.format(firstDate)}`;
	}
	if (first.year === last.year) {
		return `${weekDayMonthFmt.format(firstDate)} – ${weekDayMonthFmt.format(lastDate)} ${last.year}`;
	}
	return `${first.day}.${pad2(first.month0 + 1)}.${first.year} – ${last.day}.${pad2(last.month0 + 1)}.${last.year}`;
}

export function ensureCalendarInitialized(state, now = Date.now()) {
	const d = new Date(now);
	const todayKey = toLocalDateKey(d);
	if (state.calCursorYear === null || state.calCursorYear === undefined) {
		state.calCursorYear = d.getFullYear();
	}
	if (state.calCursorMonth === null || state.calCursorMonth === undefined) {
		state.calCursorMonth = d.getMonth();
	}
	if (!state.calSelectedDateKey || !parseDateKey(state.calSelectedDateKey)) {
		state.calSelectedDateKey = todayKey;
	}
}

export function setCalendarDateFocus(state, dateKey) {
	const parsed = parseDateKey(dateKey);
	if (!parsed) return;
	state.calSelectedDateKey = dateKey;
	state.calCursorYear = parsed.getFullYear();
	state.calCursorMonth = parsed.getMonth();
}

export function stepCalendarPeriod(state, delta, filteredAssignments = [], now = Date.now()) {
	ensureCalendarInitialized(state, now);
	const todayKey = toLocalDateKey(now);
	const {byDate} = groupAssignmentsByDate(filteredAssignments);

	if (state.calMode === "week") {
		const nextAnchor = addDaysToKey(state.calSelectedDateKey, delta * 7) || todayKey;
		const weekDays = getWeekGridDays(nextAnchor);
		const picked = pickBestDateInDays(weekDays, byDate, todayKey);
		setCalendarDateFocus(state, picked);
	} else {
		const {year, month0} = addMonths(state.calCursorYear, state.calCursorMonth, delta);
		state.calCursorYear = year;
		state.calCursorMonth = month0;
		const monthDays = getMonthGridDays(year, month0);
		state.calSelectedDateKey = pickBestDateInDays(monthDays, byDate, todayKey);
	}
}

export function jumpCalendarToToday(state, now = Date.now()) {
	const todayKey = toLocalDateKey(now);
	setCalendarDateFocus(state, todayKey);
}

export function setCalendarMode(state, mode, now = Date.now()) {
	if (mode !== "month" && mode !== "week") return;
	ensureCalendarInitialized(state, now);
	state.calMode = mode;
	const parsed = parseDateKey(state.calSelectedDateKey);
	if (parsed) {
		state.calCursorYear = parsed.getFullYear();
		state.calCursorMonth = parsed.getMonth();
	}
}

export function renderCalendarShell(container) {
	if (!container) return;
	container.innerHTML = `
		<div class="view-header">
			<div>
				<h1 class="view-title">לוח שנה</h1>
				<p class="view-subtitle">תצוגה חודשית ושבועית של מועדי ההגשה</p>
			</div>
		</div>
		<div class="card-slick cal-toolbar-card">
			<div class="cal-nav-row">
				<div class="cal-nav-cluster">
					<div class="cal-arrow-group">
						<button type="button" id="cal-prev-btn" class="icon-btn cal-nav-btn" aria-label="תקופה קודמת" title="תקופה קודמת">${ICONS.chevronRight}</button>
						<button type="button" id="cal-today-btn" class="btn btn-sm cal-today-btn">היום</button>
						<button type="button" id="cal-next-btn" class="icon-btn cal-nav-btn" aria-label="תקופה הבאה" title="תקופה הבאה">${ICONS.chevronLeft}</button>
					</div>
					<div class="cal-title-wrap">
						<h2 id="cal-period-title" class="cal-period-title"></h2>
						<span id="cal-period-summary" class="cal-period-summary tnum"></span>
					</div>
				</div>
				<div class="cal-controls-cluster">
					<div id="cal-mode-segmented" class="segmented" role="tablist" aria-label="תצוגת לוח שנה"></div>
					<div id="cal-status-segmented" class="segmented" role="tablist" aria-label="סינון מצב מטלות"></div>
				</div>
			</div>
			<div class="cal-filter-row">
				<div id="cal-sys-chips" class="chips-row"></div>
				<div class="cal-filter-inputs">
					<div class="search-box cal-search-box">
						<span class="search-icon">${ICONS.search}</span>
						<input id="cal-search" type="text" placeholder="חיפוש בלוח..." autocomplete="off" spellcheck="false" />
						<button type="button" id="cal-search-clear" class="icon-btn search-clear-btn" aria-label="נקה חיפוש" hidden>${ICONS.close}</button>
					</div>
					<select id="cal-course-filter" class="course-select" aria-label="סינון לפי קורס">
						<option value="">כל הקורסים</option>
					</select>
				</div>
			</div>
		</div>
		<div id="cal-jump-strip" class="cal-jump-strip" hidden></div>
		<div id="cal-workspace-region"></div>
		<div id="cal-undated-region"></div>
	`;
}

export function getCalendarFilteredAssignments(state) {
	const assignments = state.data?.assignments ?? [];
	const coursesMap = buildCoursesLookup(state.data?.courses ?? [], state.data?.grades ?? []);
	let base = assignments;
	if (state.calStatusFilter === "open") {
		base = assignments.filter((a) => !a.done);
	} else if (state.calStatusFilter === "pinned") {
		base = assignments.filter((a) => !a.done && a.pinned);
	}
	return base.filter((a) =>
		matchesAssignmentFilters(
			a,
			{sysFilter: state.calSysFilter, courseFilter: state.calCourseFilter, searchQuery: state.calSearchQuery},
			coursesMap
		)
	);
}

function getRelativeDayTag(dateKey, todayKey) {
	if (dateKey === todayKey) return "היום";
	if (dateKey === addDaysToKey(todayKey, 1)) return "מחר";
	if (dateKey === addDaysToKey(todayKey, -1)) return "אתמול";
	return null;
}

function renderJumpStrip(jumpStrip, visibleDays, byDate, filtered, todayKey, hasFilters, now) {
	if (!jumpStrip) return;
	const pills = [];
	const visiblePrimaryKeys = new Set(visibleDays.filter((d) => d.inMonth !== false).map((d) => d.key));

	// Earliest open overdue assignment outside the current period
	const hiddenOverdue = filtered
		.filter((a) => !a.done && a.dueAt !== null && a.dueAt < now)
		.sort((a, b) => a.dueAt - b.dueAt)
		.filter((a) => !visiblePrimaryKeys.has(toLocalDateKey(a.dueAt)));

	if (hiddenOverdue.length > 0) {
		const targetKey = toLocalDateKey(hiddenOverdue[0].dueAt);
		pills.push(`
			<button type="button" class="cal-jump-pill is-danger" data-cal-jump-date="${targetKey}">
				<span class="status-dot error"></span>
				<span class="tnum">${hiddenOverdue.length}</span>
				<span>באיחור מתאריך מוקדם יותר (${escapeHtml(formatAbsDate(hiddenOverdue[0].dueAt))})</span>
			</button>
		`);
	}

	// Count open items in visible period
	let visibleOpenCount = 0;
	for (const key of visiblePrimaryKeys) {
		for (const item of byDate.get(key) || []) {
			if (!item.done) visibleOpenCount++;
		}
	}

	if (visibleOpenCount === 0) {
		const nextUpcoming = filtered
			.filter((a) => !a.done && a.dueAt !== null && a.dueAt >= now && !visiblePrimaryKeys.has(toLocalDateKey(a.dueAt)))
			.sort((a, b) => a.dueAt - b.dueAt)[0];
		if (nextUpcoming) {
			const targetKey = toLocalDateKey(nextUpcoming.dueAt);
			pills.push(`
				<button type="button" class="cal-jump-pill is-accent" data-cal-jump-date="${targetKey}">
					<span class="status-dot ok"></span>
					<span>הדדליין הקרוב: ${escapeHtml(nextUpcoming.title)} (${escapeHtml(formatAbsDate(nextUpcoming.dueAt))})</span>
				</button>
			`);
		}
	}

	if (hasFilters && filtered.length === 0) {
		pills.push(`
			<button type="button" id="cal-reset-filters-btn" class="cal-jump-pill">
				<span>לא נמצאו מטלות לסינון הנוכחי • איפוס מסננים</span>
			</button>
		`);
	}

	if (pills.length === 0) {
		jumpStrip.innerHTML = "";
		jumpStrip.hidden = true;
		return;
	}
	jumpStrip.innerHTML = pills.join("");
	jumpStrip.hidden = false;
}

function renderMonthEventPill(item, coursesMap, now) {
	const overdue = !item.done && item.dueAt !== null && item.dueAt < now;
	const courseDisplay = getCourseDisplay(item, coursesMap);
	const timeStr = item.dueAt !== null ? formatShortTime(item.dueAt) : "";
	const tooltip = [
		item.title,
		courseDisplay,
		SYSTEM_LABELS[item.sys] || item.sys,
		item.dueAt !== null ? formatAbsDate(item.dueAt) : "",
		item.done ? "הושלמה" : overdue ? "באיחור" : "",
	]
		.filter(Boolean)
		.join(" • ");

	return `
		<button
			type="button"
			class="cal-event-pill sys-${escapeHtml(item.sys)} ${item.done ? "is-done" : ""} ${overdue ? "is-overdue" : ""} ${item.pinned && !item.done ? "is-pinned" : ""}"
			data-cal-uid="${escapeHtml(item.uid)}"
			data-cal-date="${escapeHtml(toLocalDateKey(item.dueAt))}"
			title="${escapeHtml(tooltip)}"
		>
			<span class="sys-dot ${escapeHtml(item.sys)}"></span>
			${timeStr ? `<span class="cal-event-time tnum">${escapeHtml(timeStr)}</span>` : ""}
			<span class="cal-event-title">${escapeHtml(item.title)}</span>
			${item.pinned && !item.done ? `<span class="cal-event-pin" aria-hidden="true">${ICONS.pin}</span>` : ""}
		</button>
	`;
}

function renderSelectedDayPanel(state, byDate, filtered, coursesMap, todayKey, now) {
	const selectedKey = state.calSelectedDateKey || todayKey;
	const selectedDate = parseDateKey(selectedKey) ?? new Date(now);
	const dayItems = byDate.get(selectedKey) || [];
	const relTag = getRelativeDayTag(selectedKey, todayKey);
	const openCount = dayItems.filter((a) => !a.done).length;
	const doneCount = dayItems.length - openCount;

	let countLabel = "פנוי ממטלות";
	if (dayItems.length > 0) {
		const parts = [];
		if (openCount > 0) parts.push(`${openCount} פתוחות`);
		if (doneCount > 0) parts.push(`${doneCount} הושלמו`);
		countLabel = parts.join(" • ");
	}

	let bodyHtml = "";
	if (dayItems.length > 0) {
		bodyHtml = `
			<div class="cal-day-cards">
				${dayItems
					.map((item) =>
						renderAssignmentCard(item, coursesMap, now, state, !item.done, {
							highlightUid: state.calHighlightUid,
							timeOnly: true,
						})
					)
					.join("")}
			</div>
		`;
	} else {
		// Suggest nearest upcoming or recent open assignment
		const nextOpen = filtered
			.filter((a) => !a.done && a.dueAt !== null && toLocalDateKey(a.dueAt) > selectedKey)
			.sort((a, b) => a.dueAt - b.dueAt)[0];
		const jumpDateKey = nextOpen ? toLocalDateKey(nextOpen.dueAt) : null;
		bodyHtml = `
			<div class="cal-day-empty">
				<div class="cal-day-empty-icon">${ICONS.calendar}</div>
				<div class="cal-day-empty-title">אין מטלות ליום זה</div>
				<div class="cal-day-empty-sub">בחרו יום אחר בלוח השנה או עברו לתאריך עם הגשות</div>
				${
					jumpDateKey
						? `<button type="button" class="btn btn-sm" data-cal-jump-date="${jumpDateKey}">לדדליין הקרוב (${escapeHtml(formatAbsDate(nextOpen.dueAt))})</button>`
						: ""
				}
			</div>
		`;
	}

	return `
		<aside class="card-slick cal-day-panel" aria-label="מטלות ליום הנבחר">
			<header class="cal-day-panel-header">
				<div class="cal-day-panel-title-block">
					<div class="cal-day-panel-top">
						${relTag ? `<span class="cal-rel-pill ${selectedKey === todayKey ? "is-today" : ""}">${relTag}</span>` : ""}
						<span class="cal-day-panel-count tnum">${escapeHtml(countLabel)}</span>
					</div>
					<h3 class="cal-day-panel-heading">${escapeHtml(fullDayHeadingFmt.format(selectedDate))}</h3>
				</div>
				<div class="cal-day-step-btns">
					<button type="button" class="icon-btn" data-cal-step-day="-1" aria-label="היום הקודם" title="היום הקודם">${ICONS.chevronRight}</button>
					<button type="button" class="icon-btn" data-cal-step-day="1" aria-label="היום הבא" title="היום הבא">${ICONS.chevronLeft}</button>
				</div>
			</header>
			<div class="cal-day-panel-body">
				${bodyHtml}
			</div>
		</aside>
	`;
}

function renderMonthView(state, days, byDate, filtered, coursesMap, todayKey, now) {
	const selectedKey = state.calSelectedDateKey || todayKey;

	const headerHtml = WEEKDAYS_SHORT.map(
		(shortName, i) => `<div class="cal-weekday-hdr" title="יום ${WEEKDAYS_LONG[i]}">${shortName}</div>`
	).join("");

	const cellsHtml = days
		.map((day) => {
			const dayItems = byDate.get(day.key) || [];
			const openItems = dayItems.filter((a) => !a.done);
			const hasOverdue = openItems.some((a) => a.dueAt !== null && a.dueAt < now);
			const isToday = day.key === todayKey;
			const isSelected = day.key === selectedKey;
			const shownDesktop = dayItems.slice(0, 3);
			const overflowDesktop = dayItems.length - shownDesktop.length;
			const shownDots = dayItems.slice(0, 4);
			const overflowDots = dayItems.length - shownDots.length;

			const dayLabelParts = [`יום ${WEEKDAYS_LONG[day.weekday]} ${day.day}`];
			if (openItems.length > 0) dayLabelParts.push(`${openItems.length} מטלות פתוחות`);
			else if (dayItems.length > 0) dayLabelParts.push(`${dayItems.length} מטלות שהושלמו`);
			else dayLabelParts.push("אין מטלות");

			const monthTag =
				day.day === 1 || !day.inMonth
					? `<span class="cal-day-month-tag">${escapeHtml(shortMonthFmt.format(new Date(day.year, day.month0, day.day)))}</span>`
					: "";

			const cls = [
				"cal-day-cell",
				day.inMonth ? "" : "is-outside",
				isToday ? "is-today" : "",
				isSelected ? "is-selected" : "",
				openItems.length > 0 ? "has-open" : "",
				hasOverdue ? "has-overdue" : "",
			]
				.filter(Boolean)
				.join(" ");

			return `
				<div
					class="${cls}"
					data-cal-date="${day.key}"
					role="button"
					tabindex="0"
					aria-label="${escapeHtml(dayLabelParts.join(", "))}"
					aria-selected="${isSelected}"
				>
					<div class="cal-day-head">
						<span class="cal-day-num tnum">${day.day}</span>
						${monthTag}
						${dayItems.length > 0 ? `<span class="cal-day-badge-mob tnum">${dayItems.length}</span>` : ""}
					</div>
					<div class="cal-day-events">
						${shownDesktop.map((a) => renderMonthEventPill(a, coursesMap, now)).join("")}
						${overflowDesktop > 0 ? `<div class="cal-more-pill tnum">+${overflowDesktop} נוספות</div>` : ""}
					</div>
					${
						dayItems.length > 0
							? `<div class="cal-day-dots" aria-hidden="true">
								${shownDots
									.map((a) => {
										const overdue = !a.done && a.dueAt !== null && a.dueAt < now;
										return `<span class="cal-dot-pip sys-${escapeHtml(a.sys)} ${a.done ? "is-done" : ""} ${overdue ? "is-overdue" : ""}"></span>`;
									})
									.join("")}
								${overflowDots > 0 ? `<span class="cal-dots-more tnum">+${overflowDots}</span>` : ""}
							</div>`
							: ""
					}
				</div>
			`;
		})
		.join("");

	return `
		<div class="cal-month-layout">
			<section class="card-slick cal-grid-card" aria-label="לוח חודשי">
				<div class="cal-weekdays-row">${headerHtml}</div>
				<div class="cal-month-grid">${cellsHtml}</div>
			</section>
			${renderSelectedDayPanel(state, byDate, filtered, coursesMap, todayKey, now)}
		</div>
	`;
}

function renderWeekCard(item, coursesMap, now, state) {
	const bucket = getBucketInfo(item.dueAt, now);
	const urgencyClass = !item.done && bucket.urgency ? `urgency-${bucket.urgency}` : "";
	const timeStr = item.dueAt !== null ? formatShortTime(item.dueAt) : "";
	const courseDisplay = getCourseDisplay(item, coursesMap);
	const hasDesc = Boolean(item.description && item.description.trim().length > 0);
	const expanded = state.expandedUids.has(item.uid);
	const safeUrl = isSafeHttpUrl(item.url) ? item.url : null;
	const highlighted = state.calHighlightUid === item.uid;

	return `
		<article class="card-slick cal-week-card ${urgencyClass} ${item.done ? "is-done" : ""} ${highlighted ? "is-highlight" : ""}" data-uid="${escapeHtml(item.uid)}">
			<div class="cal-week-card-top">
				<button
					type="button"
					class="done-toggle cal-week-check ${item.done ? "checked" : ""}"
					data-action="toggle-done"
					data-uid="${escapeHtml(item.uid)}"
					aria-label="${item.done ? "סמן כפתוחה" : "סמן כהושלמה"}"
					title="${item.done ? "החזר לפתוחות" : "סמן כהושלמה"}"
				>${ICONS.check}</button>
				<span class="sys-badge ${escapeHtml(item.sys)} cal-week-sys">
					<span class="sys-dot ${escapeHtml(item.sys)}"></span>
					${escapeHtml(SYSTEM_LABELS[item.sys] || item.sys)}
				</span>
				${timeStr ? `<span class="cal-week-time ${!item.done ? bucket.urgency : ""} tnum">${escapeHtml(timeStr)}</span>` : ""}
			</div>
			<h4 class="cal-week-card-title" ${hasDesc ? `data-action="toggle-expand" data-uid="${escapeHtml(item.uid)}" style="cursor:pointer;"` : ""}>${escapeHtml(item.title)}</h4>
			${courseDisplay ? `<div class="cal-week-course" title="${escapeHtml(courseDisplay)}">${escapeHtml(courseDisplay)}</div>` : ""}
			<div class="cal-week-card-footer">
				<span class="cal-week-rel ${!item.done ? bucket.urgency : ""} tnum">${escapeHtml(item.done ? "הושלמה" : formatRelativeTime(item.dueAt, now))}</span>
				<div class="cal-week-actions">
					<button
						type="button"
						class="icon-btn ${item.pinned ? "action-btn-pinned" : ""}"
						data-action="toggle-pin"
						data-uid="${escapeHtml(item.uid)}"
						aria-label="${item.pinned ? "בטל נעיצה" : "נעץ מטלה"}"
						title="${item.pinned ? "בטל נעיצה" : "נעץ מטלה"}"
					>${ICONS.pin}</button>
					${
						safeUrl
							? `<a class="icon-btn" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" aria-label="פתח קישור במערכת" title="פתח במערכת">${ICONS.external}</a>`
							: ""
					}
					${
						hasDesc
							? `<button type="button" class="icon-btn" data-action="toggle-expand" data-uid="${escapeHtml(item.uid)}" aria-expanded="${expanded}" aria-label="הצג פרטים" title="הצג/הסתר תיאור" style="transform: ${expanded ? "rotate(180deg)" : "none"}">${ICONS.chevronDown}</button>`
							: ""
					}
				</div>
			</div>
			${hasDesc && expanded ? `<div class="assignment-desc">${escapeHtml(item.description)}</div>` : ""}
		</article>
	`;
}

function renderWeekView(state, weekDays, byDate, coursesMap, todayKey, now) {
	const selectedKey = state.calSelectedDateKey || todayKey;
	const colsHtml = weekDays
		.map((day) => {
			const dayItems = byDate.get(day.key) || [];
			const openCount = dayItems.filter((a) => !a.done).length;
			const hasOverdue = dayItems.some((a) => !a.done && a.dueAt !== null && a.dueAt < now);
			const isToday = day.key === todayKey;
			const isSelected = day.key === selectedKey;
			const dObj = new Date(day.year, day.month0, day.day);
			const dateStr = weekDayMonthFmt.format(dObj);

			const colCls = [
				"card-slick",
				"cal-week-col",
				isToday ? "is-today" : "",
				isSelected ? "is-selected" : "",
				dayItems.length === 0 ? "is-empty" : "",
				hasOverdue ? "has-overdue" : "",
			]
				.filter(Boolean)
				.join(" ");

			return `
				<section class="${colCls}" aria-label="יום ${WEEKDAYS_LONG[day.weekday]} ${dateStr}">
					<button type="button" class="cal-week-col-hdr" data-cal-date="${day.key}">
						<div class="cal-week-hdr-main">
							<span class="cal-week-day-name">יום ${WEEKDAYS_LONG[day.weekday]}</span>
							<span class="cal-week-day-date tnum">${escapeHtml(dateStr)}</span>
						</div>
						<div class="cal-week-hdr-badges">
							${isToday ? `<span class="cal-rel-pill is-today">היום</span>` : ""}
							${
								dayItems.length > 0
									? `<span class="bucket-count tnum">${openCount > 0 ? openCount : `✓ ${dayItems.length}`}</span>`
									: `<span class="cal-week-empty-tag">פנוי</span>`
							}
						</div>
					</button>
					${
						dayItems.length > 0
							? `<div class="cal-week-col-body">
								${dayItems.map((item) => renderWeekCard(item, coursesMap, now, state)).join("")}
							</div>`
							: `<div class="cal-week-col-empty">אין הגשות</div>`
					}
				</section>
			`;
		})
		.join("");

	return `<div class="cal-week-grid">${colsHtml}</div>`;
}

export function renderCalendarView(state) {
	const workspaceRegion = document.getElementById("cal-workspace-region");
	const undatedRegion = document.getElementById("cal-undated-region");
	const periodTitleEl = document.getElementById("cal-period-title");
	const periodSummaryEl = document.getElementById("cal-period-summary");
	const modeSegmented = document.getElementById("cal-mode-segmented");
	const statusSegmented = document.getElementById("cal-status-segmented");
	const chipsRegion = document.getElementById("cal-sys-chips");
	const courseSelect = document.getElementById("cal-course-filter");
	const searchInput = document.getElementById("cal-search");
	const clearBtn = document.getElementById("cal-search-clear");
	const todayBtn = document.getElementById("cal-today-btn");
	const prevBtn = document.getElementById("cal-prev-btn");
	const nextBtn = document.getElementById("cal-next-btn");
	const jumpStrip = document.getElementById("cal-jump-strip");
	if (!workspaceRegion) return;

	if (!state.data && state.loading) {
		renderSkeletonView(workspaceRegion);
		if (undatedRegion) undatedRegion.innerHTML = "";
		return;
	}

	const now = Date.now();
	ensureCalendarInitialized(state, now);
	const todayKey = toLocalDateKey(now);

	const assignments = state.data?.assignments ?? [];
	const coursesList = state.data?.courses ?? [];
	const coursesMap = buildCoursesLookup(coursesList, state.data?.grades ?? []);

	// Mode switcher
	const modes = [
		{id: "month", label: "חודש"},
		{id: "week", label: "שבוע"},
	];
	modeSegmented.innerHTML = modes
		.map(
			(m) => `
			<button type="button" class="seg-btn ${state.calMode === m.id ? "active" : ""}" data-cal-mode="${m.id}" role="tab" aria-selected="${state.calMode === m.id}">
				<span>${m.label}</span>
			</button>
		`
		)
		.join("");

	// Status filter segmented (counts after sys/course/search filters)
	const preStatusFiltered = assignments.filter((a) =>
		matchesAssignmentFilters(
			a,
			{sysFilter: state.calSysFilter, courseFilter: state.calCourseFilter, searchQuery: state.calSearchQuery},
			coursesMap
		)
	);
	const statusTabs = [
		{id: "all", label: "הכל", count: preStatusFiltered.length},
		{id: "open", label: "פתוחות", count: preStatusFiltered.filter((a) => !a.done).length},
		{id: "pinned", label: "נעוצות", count: preStatusFiltered.filter((a) => !a.done && a.pinned).length},
	];
	statusSegmented.innerHTML = statusTabs
		.map(
			(t) => `
			<button type="button" class="seg-btn ${state.calStatusFilter === t.id ? "active" : ""}" data-cal-status="${t.id}" role="tab" aria-selected="${state.calStatusFilter === t.id}">
				<span>${t.label}</span>
				<span class="seg-count tnum">${t.count}</span>
			</button>
		`
		)
		.join("");

	// System chips + Course dropdown + Search sync
	chipsRegion.innerHTML = renderSystemFilterChips(state.calSysFilter, "data-cal-sys");
	const sortedCourses = collectSortedCourseNames(assignments, coursesList, coursesMap);
	state.calCourseFilter = populateCourseSelect(courseSelect, sortedCourses, state.calCourseFilter);

	if (searchInput && searchInput.value !== state.calSearchQuery) {
		searchInput.value = state.calSearchQuery;
	}
	if (clearBtn) {
		clearBtn.hidden = state.calSearchQuery.length === 0;
	}

	const filtered = getCalendarFilteredAssignments(state);
	const {byDate, undated} = groupAssignmentsByDate(filtered);

	const visibleDays =
		state.calMode === "week"
			? getWeekGridDays(state.calSelectedDateKey)
			: getMonthGridDays(state.calCursorYear, state.calCursorMonth);

	// Period heading & summary
	periodTitleEl.textContent =
		state.calMode === "week"
			? formatWeekRangeTitle(visibleDays)
			: formatMonthTitle(state.calCursorYear, state.calCursorMonth);

	let periodOpen = 0;
	let periodDone = 0;
	for (const day of visibleDays) {
		if (day.inMonth === false) continue;
		for (const item of byDate.get(day.key) || []) {
			if (item.done) periodDone++;
			else periodOpen++;
		}
	}
	if (periodOpen === 0 && periodDone === 0) {
		periodSummaryEl.textContent = state.calMode === "week" ? "אין מטלות השבוע" : "אין מטלות בחודש זה";
	} else {
		const parts = [];
		if (periodOpen > 0) parts.push(`${periodOpen} פתוחות`);
		if (periodDone > 0) parts.push(`${periodDone} הושלמו`);
		periodSummaryEl.textContent = parts.join(" • ");
	}

	// Arrow labels & Today button state
	const isMonth = state.calMode === "month";
	if (prevBtn) {
		const lbl = isMonth ? "החודש הקודם" : "השבוע הקודם";
		prevBtn.setAttribute("aria-label", lbl);
		prevBtn.title = lbl;
	}
	if (nextBtn) {
		const lbl = isMonth ? "החודש הבא" : "השבוע הבא";
		nextBtn.setAttribute("aria-label", lbl);
		nextBtn.title = lbl;
	}
	const todayD = new Date(now);
	const isAlreadyAtToday =
		state.calSelectedDateKey === todayKey &&
		(state.calMode === "week" ||
			(state.calCursorYear === todayD.getFullYear() && state.calCursorMonth === todayD.getMonth()));
	todayBtn?.classList.toggle("is-current", isAlreadyAtToday);

	const hasFilters =
		state.calStatusFilter !== "all" ||
		state.calSysFilter !== "all" ||
		state.calCourseFilter !== "" ||
		state.calSearchQuery.trim() !== "";
	renderJumpStrip(jumpStrip, visibleDays, byDate, filtered, todayKey, hasFilters, now);

	workspaceRegion.innerHTML =
		state.calMode === "week"
			? renderWeekView(state, visibleDays, byDate, coursesMap, todayKey, now)
			: renderMonthView(state, visibleDays, byDate, filtered, coursesMap, todayKey, now);

	if (undatedRegion) {
		if (undated.length === 0) {
			undatedRegion.innerHTML = "";
		} else {
			undatedRegion.innerHTML = `
				<details class="card-slick cal-undated-details" ${state.calUndatedOpen ? "open" : ""}>
					<summary class="cal-undated-summary">
						<span>מטלות ללא תאריך הגשה</span>
						<span class="bucket-count tnum">${undated.length}</span>
					</summary>
					<div class="cal-undated-list">
						${undated
							.map((a) => renderAssignmentCard(a, coursesMap, now, state, false, {highlightUid: state.calHighlightUid}))
							.join("")}
					</div>
				</details>
			`;
		}
	}
}
