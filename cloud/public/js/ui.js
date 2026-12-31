import {
	escapeHtml,
	formatAbsDate,
	formatCountdown,
	formatFullDateTime,
	formatRelativeTime,
	formatShortTime,
	getThemePref,
	ICONS,
	isSafeHttpUrl,
	SYSTEM_LABELS,
} from "./api.js";
import {
	buildTrendChartSvg,
	computeGradeStats,
	formatPoints,
	groupCoursesBySemester,
	isFailedCourse,
	isNumericCourse,
	isPassingCreditsCourse,
} from "./gpa.js";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export function renderSkeletonView(container) {
	container.innerHTML = `
		<div class="skeleton-stack">
			<div class="skeleton-box" style="height: 92px;"></div>
			<div class="skeleton-box" style="height: 54px;"></div>
			<div class="skeleton-box"></div>
			<div class="skeleton-box"></div>
			<div class="skeleton-box"></div>
		</div>
	`;
}

export function getBucketInfo(dueAt, now = Date.now()) {
	if (dueAt === null || dueAt === undefined) {
		return {key: "none", label: "ללא תאריך", urgency: ""};
	}
	const d = new Date(now);
	const startOfToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	const startOfTomorrow = startOfToday + DAY_MS;
	const startOfDayAfter = startOfToday + 2 * DAY_MS;
	const endOfWeek = startOfToday + 7 * DAY_MS;

	const diff = dueAt - now;
	const urgency = diff < 24 * HOUR_MS ? "danger" : diff < 72 * HOUR_MS ? "warn" : "";

	if (dueAt < now) {
		return {key: "overdue", label: "באיחור", urgency: "danger"};
	}
	if (dueAt < startOfTomorrow) {
		return {key: "today", label: "היום", urgency};
	}
	if (dueAt < startOfDayAfter) {
		return {key: "tomorrow", label: "מחר", urgency};
	}
	if (dueAt < endOfWeek) {
		return {key: "week", label: "השבוע", urgency};
	}
	return {key: "later", label: "בהמשך", urgency};
}

const SEMESTER_MAP = {
	200: "חורף",
	201: "אביב",
	202: "קיץ",
};

function getCourseNumCandidates(rawNum) {
	const trimmed = String(rawNum ?? "").trim();
	if (!trimmed) return [];
	const seen = new Set();
	const add = (v) => {
		if (v) seen.add(v);
	};
	add(trimmed);
	const m = /^(?:SM)?(\d{5,8})$/i.exec(trimmed);
	const digits = m ? m[1] : null;
	if (!digits) return Array.from(seen);

	add(digits);
	if (digits.length === 8) {
		if (digits[0] === "0" && digits[4] === "0") {
			const legacy6 = digits.slice(1, 4) + digits.slice(5, 8);
			add(legacy6);
			add(legacy6.replace(/^0+/, ""));
		}
		add(digits.replace(/^0+/, ""));
	} else if (digits.length === 7) {
		const p8 = digits.padStart(8, "0");
		add(p8);
		if (p8[0] === "0" && p8[4] === "0") {
			const legacy6 = p8.slice(1, 4) + p8.slice(5, 8);
			add(legacy6);
			add(legacy6.replace(/^0+/, ""));
		}
		add(digits.replace(/^0+/, ""));
	} else if (digits.length === 6) {
		add(`0${digits.slice(0, 3)}0${digits.slice(3, 6)}`);
		add(digits.padStart(8, "0"));
		add(digits.replace(/^0+/, ""));
	} else if (digits.length === 5) {
		const p6 = digits.padStart(6, "0");
		add(p6);
		add(`0${p6.slice(0, 3)}0${p6.slice(3, 6)}`);
		add(digits.padStart(8, "0"));
	}
	return Array.from(seen);
}

function normalizeSemesterToken(tok) {
	const s = String(tok ?? "").trim();
	if (s === "חורף" || s === "אביב" || s === "קיץ") return s;
	if (Object.hasOwn(SEMESTER_MAP, s)) return SEMESTER_MAP[s];
	return null;
}

export function parseUnresolvedCourseLabel(raw) {
	const trimmed = String(raw ?? "").trim();
	if (!trimmed) return {unresolved: true, num: null, semester: null};

	const catMatch =
		/^\s*(?:SM)?(\d{5,8})(?:\s*[.,\-–/]\s*(?:20\d{2}|19\d{2}))?(?:\s*[.,\-–/]\s*(200|201|202))?\s*$/i.exec(
			trimmed
		);
	if (catMatch) {
		return {
			unresolved: true,
			num: catMatch[1],
			semester: normalizeSemesterToken(catMatch[2]),
		};
	}

	const semMatch = /(?:^|[\s\-–.,(/])(חורף|אביב|קיץ)(?=$|[\s\-–.,)/])/.exec(trimmed);
	const codeSemMatch = /(?:^|[\s\-–.,(/])(200|201|202)(?=$|[\s\-–.,)/])/.exec(trimmed);
	const semester = normalizeSemesterToken(semMatch?.[1] ?? codeSemMatch?.[1]);

	const numMatch = /(?:^|[\s\-–.,(/])(?:SM)?(\d{5,8})(?=$|[\s\-–.,)/])/i.exec(trimmed);
	if (!numMatch) return {unresolved: false, num: null, semester};

	const remainder = trimmed
		.replace(/(?:^|[\s\-–.,(/])(?:חורף|אביב|קיץ)(?=$|[\s\-–.,)/])/g, " ")
		.replace(/(?:^|[\s\-–.,(/])(?:SM)?\d{5,8}(?=$|[\s\-–.,)/])/gi, " ")
		.replace(/(?:^|[\s\-–.,(/])(?:20\d{2}|19\d{2}|200|201|202)(?=$|[\s\-–.,)/])/g, " ")
		.replace(/[\s\-–.,()/]+/g, "")
		.trim();

	if (remainder.length === 0) {
		return {unresolved: true, num: numMatch[1], semester};
	}
	return {unresolved: false, num: numMatch[1], semester};
}

export function isNumericCourseName(raw) {
	return parseUnresolvedCourseLabel(raw).unresolved;
}

export function buildCoursesLookup(coursesList = [], gradesList = []) {
	const map = new Map();
	const add = (num, name) => {
		const n = String(num ?? "").trim();
		const nm = String(name ?? "").trim();
		if (!n || !nm || isNumericCourseName(nm)) return;
		for (const cand of getCourseNumCandidates(n)) {
			if (!map.has(cand)) map.set(cand, nm);
		}
	};
	for (const c of coursesList || []) {
		if (c) add(c.num, c.name);
	}
	for (const g of gradesList || []) {
		if (g) add(g.num, g.name);
	}
	return map;
}

export function lookupCourseName(courseNum, coursesMap) {
	if (!courseNum || !coursesMap) return null;
	for (const cand of getCourseNumCandidates(courseNum)) {
		const val = coursesMap.get(cand);
		if (val && !isNumericCourseName(val)) return val;
	}
	return null;
}

export function getCourseDisplay(assignment, coursesMap) {
	const parsed = parseUnresolvedCourseLabel(assignment.course);
	const cleanRaw = String(assignment.course ?? "").trim();
	if (!parsed.unresolved && cleanRaw) return cleanRaw;

	const targetNum = parsed.num || (assignment.courseNum ? String(assignment.courseNum).trim() : null);
	const semSuffix = parsed.semester ? ` - ${parsed.semester}` : "";
	if (targetNum) {
		const resolved = lookupCourseName(targetNum, coursesMap);
		if (resolved) {
			return semSuffix && !resolved.includes(parsed.semester) ? `${resolved}${semSuffix}` : resolved;
		}
		return `${targetNum}${semSuffix}`;
	}
	return cleanRaw || "";
}

export function renderSystemFilterChips(activeSys, dataAttr = "data-sys-filter", {includeExams = false} = {}) {
	const sysOptions = [
		{id: "all", label: "הכל"},
		{id: "moodle", label: SYSTEM_LABELS.moodle},
		{id: "cs", label: SYSTEM_LABELS.cs},
		{id: "webwork", label: SYSTEM_LABELS.webwork},
		{id: "ua", label: SYSTEM_LABELS.ua},
	];
	if (includeExams) {
		sysOptions.push({id: "exam", label: SYSTEM_LABELS.exam});
	}
	return sysOptions
		.map(
			(s) => `
			<button type="button" class="filter-chip ${activeSys === s.id ? "active" : ""}" ${dataAttr}="${s.id}" aria-pressed="${activeSys === s.id}">
				${s.id !== "all" ? `<span class="sys-dot ${s.id}"></span>` : ""}
				<span>${s.label}</span>
			</button>
		`
		)
		.join("");
}

const examShortMonthFmt = new Intl.DateTimeFormat("he-IL", {month: "short"});
const examWeekdayFmt = new Intl.DateTimeFormat("he-IL", {weekday: "short"});

function parseExamDateLocal(examDate) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(examDate ?? ""));
	if (!m) return null;
	const year = Number(m[1]);
	const month = Number(m[2]);
	const day = Number(m[3]);
	const d = new Date(year, month - 1, day);
	if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
	return d;
}

export function getLocalTodayDateKey(now = Date.now()) {
	const d = new Date(now);
	return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function getExamCourseDisplay(exam, coursesMap) {
	if (exam?.courseName && !isNumericCourseName(exam.courseName)) {
		return exam.courseName;
	}
	if (exam?.courseNum) {
		const resolved = lookupCourseName(exam.courseNum, coursesMap);
		if (resolved) return resolved;
		return exam.courseNum;
	}
	return exam?.courseName || "";
}

export function formatExamTimeRange(exam) {
	if (!exam?.startTime) return "";
	if (exam.endTime) return `${exam.startTime}–${exam.endTime}`;
	return exam.startTime;
}

export function formatExamDateShort(examDate) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(examDate ?? ""));
	if (!m) return String(examDate ?? "");
	return `${m[3]}/${m[2]}/${m[1]}`;
}

export function getExamDayParts(examDate) {
	const d = parseExamDateLocal(examDate);
	if (!d) return {day: "—", monthShort: "", weekdayShort: "", numeric: String(examDate ?? "")};
	return {
		day: String(d.getDate()),
		monthShort: examShortMonthFmt.format(d).replace(/\.$/, ""),
		weekdayShort: examWeekdayFmt.format(d),
		numeric: formatExamDateShort(examDate),
	};
}

export function getExamDaysDiff(examDate, now = Date.now()) {
	const target = parseExamDateLocal(examDate);
	if (!target) return null;
	const n = new Date(now);
	const todayUtc = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
	const targetUtc = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
	return Math.round((targetUtc - todayUtc) / DAY_MS);
}

export function formatExamCountdownText(examDate, now = Date.now()) {
	const diffDays = getExamDaysDiff(examDate, now);
	if (diffDays === null) return "";
	if (diffDays === 0) return "היום";
	if (diffDays === 1) return "מחר";
	if (diffDays === 2) return "בעוד יומיים";
	if (diffDays > 2) return `בעוד ${diffDays} ימים`;
	if (diffDays === -1) return "אתמול";
	if (diffDays === -2) return "לפני יומיים";
	return `לפני ${Math.abs(diffDays)} ימים`;
}

export function isExamUpcoming(exam, todayKey) {
	return Boolean(exam?.examDate && exam.examDate >= todayKey);
}

export function matchesExamFilters(exam, {sysFilter = "all", courseFilter = "", searchQuery = ""}, coursesMap) {
	if (sysFilter !== "all" && sysFilter !== "exam") {
		return false;
	}
	const cName = getExamCourseDisplay(exam, coursesMap);
	if (courseFilter && cName !== courseFilter) {
		return false;
	}
	const q = searchQuery.trim().toLowerCase();
	if (q) {
		const hay = `${exam.label} ${cName} ${exam.courseNum || ""} ${exam.notes || ""} מבחן מבחנים בחינה מועד ${formatExamDateShort(exam.examDate)}`.toLowerCase();
		if (!hay.includes(q)) return false;
	}
	return true;
}

export function renderExamCard(exam, coursesMap, now, {highlightExamUid = null} = {}) {
	const courseDisplay = getExamCourseDisplay(exam, coursesMap);
	const timeRange = formatExamTimeRange(exam);
	const relText = formatExamCountdownText(exam.examDate, now);
	const diffDays = getExamDaysDiff(exam.examDate, now);
	const isPast = diffDays !== null && diffDays < 0;
	const urgency = !isPast && diffDays !== null ? (diffDays <= 7 ? "danger" : diffDays <= 21 ? "warn" : "") : "";
	const safeUrl = isSafeHttpUrl(exam.url) ? exam.url : null;
	const highlighted = highlightExamUid === exam.uid;
	const isMoedB = exam.kind === "FB";
	const isMidterm = exam.kind === "MI" || exam.kind === "M2" || exam.kind === "M3";

	return `
		<article class="card-slick exam-card ${isPast ? "is-past" : ""} ${isMoedB ? "is-moed-b" : ""} ${isMidterm ? "is-midterm" : ""} ${urgency ? `urgency-${urgency}` : ""} ${highlighted ? "is-highlight" : ""}" data-exam-uid="${escapeHtml(exam.uid)}">
			<div class="exam-card-top">
				<div class="exam-card-badges">
					<span class="sys-badge exam">
						<span class="sys-dot exam"></span>
						<span>${escapeHtml(exam.label)}</span>
					</span>
					${exam.courseNum ? `<span class="exam-course-num tnum">${escapeHtml(exam.courseNum)}</span>` : ""}
				</div>
				${
					safeUrl
						? `<a class="icon-btn exam-link-btn" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" aria-label="פתח דף קורס ב-SAP" title="פתח דף קורס ב-SAP">${ICONS.external}</a>`
						: ""
				}
			</div>
			<h4 class="exam-card-title">${escapeHtml(courseDisplay)}</h4>
			<div class="exam-card-meta">
				<span class="exam-rel ${urgency} tnum">${escapeHtml(relText)}</span>
				<span class="exam-date-inline tnum"><bdi class="nowrap">${escapeHtml(formatExamDateShort(exam.examDate))}</bdi>${timeRange ? ` • <bdi class="nowrap">${escapeHtml(timeRange)}</bdi>` : ""}</span>
			</div>
			${exam.notes ? `<div class="exam-card-notes">${escapeHtml(exam.notes)}</div>` : ""}
		</article>
	`;
}

export function renderUpcomingExamsStrip(state, coursesMap, now) {
	const exams = state.data?.exams ?? [];
	if (exams.length === 0) return "";
	const todayKey = getLocalTodayDateKey(now);
	const upcomingAll = exams.filter((e) => isExamUpcoming(e, todayKey));
	if (upcomingAll.length === 0) return "";

	const hasMoedB = upcomingAll.some((e) => e.kind === "FB");
	const visibleExams = state.overviewShowMoedB
		? upcomingAll
		: upcomingAll.filter((e) => e.kind !== "FB");
	const list = visibleExams.length > 0 ? visibleExams : upcomingAll;

	return `
		<section class="card-slick overview-exams-card" aria-label="מועדי בחינות קרובים">
			<div class="overview-exams-header">
				<div class="overview-exams-title-wrap">
					<span class="overview-exams-icon">${ICONS.exam}</span>
					<h2 class="overview-exams-title">מבחנים קרובים</h2>
					<span class="bucket-count tnum">${list.length}</span>
				</div>
				<div class="overview-exams-actions">
					${
						hasMoedB
							? `<button type="button" id="toggle-overview-moedb" class="filter-chip ${state.overviewShowMoedB ? "active" : ""}" aria-pressed="${Boolean(state.overviewShowMoedB)}">${state.overviewShowMoedB ? "הסתר מועדי ב׳" : "הצג מועדי ב׳"}</button>`
							: ""
					}
					<button type="button" class="btn btn-ghost btn-xs" data-nav="calendar">ללוח השנה</button>
				</div>
			</div>
			<div class="overview-exams-grid">
				${list
					.slice(0, 8)
					.map((exam) => {
						const parts = getExamDayParts(exam.examDate);
						const courseDisplay = getExamCourseDisplay(exam, coursesMap);
						const relText = formatExamCountdownText(exam.examDate, now);
						const diffDays = getExamDaysDiff(exam.examDate, now);
						const urgency = diffDays !== null ? (diffDays <= 7 ? "danger" : diffDays <= 21 ? "warn" : "") : "";
						const timeRange = formatExamTimeRange(exam);
						return `
							<button
								type="button"
								class="overview-exam-item ${exam.kind === "FB" ? "is-moed-b" : ""} ${urgency ? `urgency-${urgency}` : ""}"
								data-jump-exam-uid="${escapeHtml(exam.uid)}"
								data-jump-exam-date="${escapeHtml(exam.examDate)}"
							>
								<div class="exam-date-tile" aria-hidden="true">
									<span class="exam-date-tile-day tnum">${escapeHtml(parts.day)}</span>
									<span class="exam-date-tile-month">${escapeHtml(parts.monthShort)}</span>
								</div>
								<div class="overview-exam-body">
									<div class="overview-exam-top">
										<span class="exam-kind-tag ${exam.kind === "FB" ? "is-moed-b" : ""}">${escapeHtml(exam.label)}</span>
										<span class="overview-exam-rel ${urgency} tnum">${escapeHtml(relText)}</span>
									</div>
									<div class="overview-exam-course" title="${escapeHtml(courseDisplay)}">${escapeHtml(courseDisplay)}</div>
									<div class="overview-exam-sub tnum">${escapeHtml(parts.weekdayShort)}${timeRange ? ` • ${escapeHtml(timeRange)}` : ""}</div>
								</div>
							</button>
						`;
					})
					.join("")}
			</div>
		</section>
	`;
}

export function collectSortedCourseNames(assignments, coursesList, coursesMap) {
	const courseNames = new Set();
	for (const c of coursesList || []) {
		if (c.name && !isNumericCourseName(c.name)) courseNames.add(c.name);
	}
	for (const a of assignments || []) {
		const name = getCourseDisplay(a, coursesMap);
		if (name) courseNames.add(name);
	}
	return Array.from(courseNames).sort((a, b) => a.localeCompare(b, "he"));
}

export function populateCourseSelect(selectEl, sortedCourses, currentVal) {
	if (!selectEl) return "";
	selectEl.innerHTML =
		`<option value="">כל הקורסים (${sortedCourses.length})</option>` +
		sortedCourses.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
	if (currentVal && sortedCourses.includes(currentVal)) {
		selectEl.value = currentVal;
		return currentVal;
	}
	selectEl.value = "";
	return "";
}

export function matchesAssignmentFilters(assignment, {sysFilter = "all", courseFilter = "", searchQuery = ""}, coursesMap) {
	if (sysFilter !== "all" && assignment.sys !== sysFilter) {
		return false;
	}
	if (courseFilter && getCourseDisplay(assignment, coursesMap) !== courseFilter) {
		return false;
	}
	const q = searchQuery.trim().toLowerCase();
	if (q) {
		const cName = getCourseDisplay(assignment, coursesMap).toLowerCase();
		const matches =
			assignment.title.toLowerCase().includes(q) ||
			(assignment.description || "").toLowerCase().includes(q) ||
			cName.includes(q) ||
			(assignment.courseNum || "").toLowerCase().includes(q) ||
			(SYSTEM_LABELS[assignment.sys] || "").toLowerCase().includes(q);
		if (!matches) return false;
	}
	return true;
}

export function renderAssignmentsShell(container) {
	container.innerHTML = `
		<div class="view-header">
			<div>
				<h1 class="view-title">מטלות ודדליינים</h1>
				<p class="view-subtitle">מעקב מרוכז מכל המערכות בטכניון</p>
			</div>
		</div>
		<div id="assignments-hero-region"></div>
		<div class="card-slick toolbar-card">
			<div class="toolbar-row">
				<div id="assignments-tabs-region" class="segmented" role="tablist"></div>
				<div class="search-box">
					<span class="search-icon">${ICONS.search}</span>
					<input id="assignments-search" type="text" placeholder="חיפוש לפי שם מטלה או קורס..." autocomplete="off" spellcheck="false" />
					<span class="search-kbd-hint"><kbd class="kbd">/</kbd></span>
					<button type="button" id="assignments-search-clear" class="icon-btn search-clear-btn" aria-label="נקה חיפוש" hidden>${ICONS.close}</button>
				</div>
				<select id="assignments-course-filter" class="course-select" aria-label="סינון לפי קורס">
					<option value="">כל הקורסים</option>
				</select>
			</div>
			<div id="assignments-sys-chips" class="chips-row"></div>
		</div>
		<div id="assignments-timeline-region"></div>
	`;
}

export function renderAssignmentsContent(state) {
	const heroRegion = document.getElementById("assignments-hero-region");
	const tabsRegion = document.getElementById("assignments-tabs-region");
	const chipsRegion = document.getElementById("assignments-sys-chips");
	const courseSelect = document.getElementById("assignments-course-filter");
	const timelineRegion = document.getElementById("assignments-timeline-region");
	const searchInput = document.getElementById("assignments-search");
	const clearBtn = document.getElementById("assignments-search-clear");
	if (!heroRegion || !timelineRegion) return;

	if (!state.data && state.loading) {
		renderSkeletonView(timelineRegion);
		return;
	}

	const now = Date.now();
	const assignments = state.data?.assignments ?? [];
	const coursesList = state.data?.courses ?? [];
	const coursesMap = buildCoursesLookup(coursesList, state.data?.grades ?? []);

	const openItems = assignments.filter((a) => !a.done);
	const pinnedOpenItems = openItems.filter((a) => a.pinned);
	const doneItems = assignments.filter((a) => a.done);

	const due24h = openItems.filter((a) => a.dueAt !== null && a.dueAt >= now && a.dueAt - now <= 24 * HOUR_MS).length;
	const dueWeek = openItems.filter((a) => a.dueAt !== null && a.dueAt >= now && a.dueAt - now <= 7 * DAY_MS).length;
	const overdue = openItems.filter((a) => a.dueAt !== null && a.dueAt < now).length;

	const upcoming = openItems
		.filter((a) => a.dueAt !== null && a.dueAt >= now)
		.sort((a, b) => a.dueAt - b.dueAt)[0];

	state.nextDeadlineDueAt = upcoming?.dueAt ?? null;

	heroRegion.innerHTML = `
		<div class="hero-grid">
			<div class="card-slick stat-card">
				<span class="stat-label">מטלות פתוחות</span>
				<span class="stat-value accent tnum">${openItems.length}</span>
				<span class="stat-sub">${pinnedOpenItems.length} נעוצות</span>
			</div>
			<div class="card-slick stat-card">
				<span class="stat-label">ב־24 השעות הקרובות</span>
				<span class="stat-value ${due24h > 0 ? "warn" : ""} tnum">${due24h}</span>
				<span class="stat-sub">דדליין קרוב</span>
			</div>
			<div class="card-slick stat-card">
				<span class="stat-label">השבוע הקרוב</span>
				<span class="stat-value tnum">${dueWeek}</span>
				<span class="stat-sub">ב־7 הימים הקרובים</span>
			</div>
			<div class="card-slick stat-card">
				<span class="stat-label">באיחור</span>
				<span class="stat-value ${overdue > 0 ? "danger" : ""} tnum">${overdue}</span>
				<span class="stat-sub">${overdue > 0 ? "דורשות טיפול" : "הכול בשליטה"}</span>
			</div>
			<div class="card-slick next-deadline-card">
				<div class="next-deadline-top">
					<span class="next-deadline-label">הדדליין הקרוב ביותר</span>
					${
						upcoming
							? `<span id="next-deadline-countdown" class="countdown-pill tnum">${escapeHtml(formatCountdown(upcoming.dueAt, now))}</span>`
							: `<span class="countdown-pill tnum">—</span>`
					}
				</div>
				<div class="next-deadline-title">${upcoming ? escapeHtml(upcoming.title) : "אין מטלות קרובות פתוחות"}</div>
				<div class="next-deadline-meta">
					${
						upcoming
							? `${escapeHtml(getCourseDisplay(upcoming, coursesMap) || SYSTEM_LABELS[upcoming.sys] || upcoming.sys)} • <bdi class="nowrap">${escapeHtml(formatAbsDate(upcoming.dueAt))}</bdi>`
							: "אפשר לנשום לרווחה"
					}
				</div>
			</div>
		</div>
		${renderUpcomingExamsStrip(state, coursesMap, now)}
	`;

	// Tabs
	const tabs = [
		{id: "open", label: "פתוחות", count: openItems.length},
		{id: "pinned", label: "נעוצות", count: pinnedOpenItems.length},
		{id: "done", label: "הושלמו", count: doneItems.length},
	];
	tabsRegion.innerHTML = tabs
		.map(
			(t) => `
			<button type="button" class="seg-btn ${state.assignTab === t.id ? "active" : ""}" data-assign-tab="${t.id}" role="tab" aria-selected="${state.assignTab === t.id}">
				<span>${t.label}</span>
				<span class="seg-count tnum">${t.count}</span>
			</button>
		`
		)
		.join("");

	// System filter chips
	chipsRegion.innerHTML = renderSystemFilterChips(state.sysFilter, "data-sys-filter");

	// Populate course dropdown preserving selection
	const sortedCourses = collectSortedCourseNames(assignments, coursesList, coursesMap);
	state.courseFilter = populateCourseSelect(courseSelect, sortedCourses, state.courseFilter);

	if (searchInput && searchInput.value !== state.searchQuery) {
		searchInput.value = state.searchQuery;
	}
	if (clearBtn) {
		clearBtn.hidden = state.searchQuery.length === 0;
	}

	// Filter assignments
	const baseList =
		state.assignTab === "open"
			? openItems
			: state.assignTab === "pinned"
				? pinnedOpenItems
				: doneItems;

	const filtered = baseList.filter((a) =>
		matchesAssignmentFilters(
			a,
			{sysFilter: state.sysFilter, courseFilter: state.courseFilter, searchQuery: state.searchQuery},
			coursesMap
		)
	);

	if (filtered.length === 0) {
		const hasFilters = state.sysFilter !== "all" || state.courseFilter !== "" || state.searchQuery.trim() !== "";
		const emptyMsg = hasFilters
			? "לא נמצאו מטלות התואמות לסינון הנוכחי."
			: state.assignTab === "pinned"
				? "אין מטלות נעוצות כרגע. סמנו בסיכה מטלות חשובות כדי שיבלטו כאן."
				: state.assignTab === "done"
					? "עדיין לא סומנו מטלות כהושלמו."
					: "אין מטלות פתוחות כרגע — זמן טוב להפסקה קצרה.";
		timelineRegion.innerHTML = `
			<div class="card-slick empty-state">
				<div class="empty-icon">${ICONS.tasks}</div>
				<h3 class="empty-title">הרשימה ריקה</h3>
				<p class="empty-text">${escapeHtml(emptyMsg)}</p>
				${hasFilters ? `<button type="button" id="reset-filters-btn" class="btn btn-sm">איפוס מסננים</button>` : ""}
			</div>
		`;
		return;
	}

	if (state.assignTab === "done") {
		const sortedDone = [...filtered].sort((a, b) => (b.dueAt ?? 0) - (a.dueAt ?? 0) || b.updatedAt - a.updatedAt);
		timelineRegion.innerHTML = `
			<div class="bucket-group">
				<div class="bucket-header">
					<h2 class="bucket-title">הושלמו</h2>
					<span class="bucket-count tnum">${sortedDone.length}</span>
				</div>
				<div class="bucket-list">
					${sortedDone.map((a) => renderAssignmentCard(a, coursesMap, now, state, false)).join("")}
				</div>
			</div>
		`;
		return;
	}

	// Group into day buckets
	const bucketOrder = ["overdue", "today", "tomorrow", "week", "later", "none"];
	const buckets = new Map();
	for (const item of filtered) {
		const info = getBucketInfo(item.dueAt, now);
		let list = buckets.get(info.key);
		if (!list) {
			list = {key: info.key, label: info.label, items: []};
			buckets.set(info.key, list);
		}
		list.items.push(item);
	}

	const html = bucketOrder
		.filter((k) => buckets.has(k))
		.map((k) => {
			const b = buckets.get(k);
			b.items.sort((a, bItem) => {
				if (a.pinned !== bItem.pinned) return a.pinned ? -1 : 1;
				if (a.dueAt === null && bItem.dueAt === null) return a.title.localeCompare(bItem.title, "he");
				if (a.dueAt === null) return 1;
				if (bItem.dueAt === null) return -1;
				return a.dueAt - bItem.dueAt || a.title.localeCompare(bItem.title, "he");
			});
			const titleTone = k === "overdue" ? "overdue" : k === "today" ? "today" : "";
			return `
				<section class="bucket-group">
					<div class="bucket-header">
						<h2 class="bucket-title ${titleTone}">${b.label}</h2>
						<span class="bucket-count tnum">${b.items.length}</span>
					</div>
					<div class="bucket-list">
						${b.items.map((a) => renderAssignmentCard(a, coursesMap, now, state, true)).join("")}
					</div>
				</section>
			`;
		})
		.join("");

	timelineRegion.innerHTML = html;
}

export function renderAssignmentCard(
	item,
	coursesMap,
	now,
	state,
	showUrgency,
	{highlightUid = state.highlightUid, timeOnly = false} = {}
) {
	const bucket = getBucketInfo(item.dueAt, now);
	const urgencyClass = showUrgency && bucket.urgency ? `urgency-${bucket.urgency}` : "";
	const relDue = item.dueAt !== null ? formatRelativeTime(item.dueAt, now) : "ללא תאריך הגשה";
	const absDue = item.dueAt !== null ? (timeOnly ? formatShortTime(item.dueAt) : formatAbsDate(item.dueAt)) : "";
	const courseDisplay = getCourseDisplay(item, coursesMap);
	const hasDesc = Boolean(item.description && item.description.trim().length > 0);
	const expanded = state.expandedUids.has(item.uid);
	const safeUrl = isSafeHttpUrl(item.url) ? item.url : null;
	const highlighted = highlightUid === item.uid;
	const swipeLabel = item.done ? "החזר לפתוחות" : "סמן כהושלמה";

	return `
		<div class="assignment-swipe-wrap">
			<div class="assignment-swipe-bg ${item.done ? "undo-mode" : ""}" aria-hidden="true">
				<span>${ICONS.check} ${swipeLabel}</span>
				<span>${swipeLabel} ${ICONS.check}</span>
			</div>
			<article class="card-slick assignment-card ${urgencyClass} ${item.done ? "is-done" : ""} ${highlighted ? "is-highlight" : ""}" data-uid="${escapeHtml(item.uid)}" data-done="${item.done ? "1" : "0"}">
				<div class="assignment-grid">
					<button
						type="button"
						class="done-toggle ${item.done ? "checked" : ""}"
						data-action="toggle-done"
						data-uid="${escapeHtml(item.uid)}"
						aria-label="${item.done ? "סמן כפתוחה" : "סמן כהושלמה"}"
						title="${item.done ? "החזר לפתוחות" : "סמן כהושלמה"}"
					>${ICONS.check}</button>

					<div class="assignment-top-line" ${hasDesc ? `data-action="toggle-expand" data-uid="${escapeHtml(item.uid)}" style="cursor:pointer;"` : ""}>
						<h3 class="assignment-title">${escapeHtml(item.title)}</h3>
						${item.pinned ? `<span class="pin-pill">נעוץ</span>` : ""}
					</div>

					<div class="assignment-meta-row" ${hasDesc ? `data-action="toggle-expand" data-uid="${escapeHtml(item.uid)}" style="cursor:pointer;"` : ""}>
						<span class="sys-badge ${escapeHtml(item.sys)}">
							<span class="sys-dot ${escapeHtml(item.sys)}"></span>
							${escapeHtml(SYSTEM_LABELS[item.sys] || item.sys)}
						</span>
						${courseDisplay ? `<span class="course-chip" title="${escapeHtml(courseDisplay)}">${escapeHtml(courseDisplay)}</span>` : ""}
					</div>

					<div class="assignment-due-cell" ${hasDesc ? `data-action="toggle-expand" data-uid="${escapeHtml(item.uid)}" style="cursor:pointer;"` : ""}>
						<span class="due-text">
							<span class="due-rel ${showUrgency ? bucket.urgency : ""} tnum">${escapeHtml(relDue)}</span>
							${absDue ? `<bdi class="due-abs tnum nowrap">(${escapeHtml(absDue)})</bdi>` : ""}
						</span>
					</div>

					<div class="assignment-actions">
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
		</div>
	`;
}

function formatPastRelativeTime(ms) {
	if (ms === null || ms === undefined) return "—";
	return formatRelativeTime(ms, Math.max(Date.now(), ms + 1));
}

function translateGradesSyncError(rawError) {
	if (!rawError) return "שגיאה לא ידועה";
	const code = String(rawError).trim();
	switch (code) {
		case "not_logged_in":
			return "לא מחובר לאתר הציונים";
		case "login_required":
			return "נדרשת התחברות לאתר הציונים";
		case "login_timeout":
			return "פג הזמן להתחברות אוטומטית";
		case "timeout":
			return "תם הזמן הקצוב לבקשה";
		case "network":
			return "שגיאת רשת";
		case "disabled":
			return "כבוי בהגדרות התוסף";
		default: {
			const httpMatch = /^http_(\d{3})$/.exec(code);
			if (httpMatch) {
				return `שגיאת שרת (${httpMatch[1]})`;
			}
			return code;
		}
	}
}

function renderGradesSyncButton(state, {primary = false} = {}) {
	const busy = Boolean(state.gradesSyncBusy);
	const req = state.data?.gradesSyncRequest ?? null;
	const isPending = req?.status === "pending";
	const btnVariant = primary ? "btn-primary" : "btn-pull-grades";
	return `
		<button
			type="button"
			class="btn ${btnVariant} btn-sm ${isPending && !primary ? "is-queued" : ""}"
			data-action="request-grades-sync"
			${busy ? "disabled" : ""}
			${isPending ? 'title="הבקשה כבר בתור — לחצו לשליחה מחדש"' : ""}
		>
			${busy ? `<span class="btn-icon spin">${ICONS.refresh}</span>` : `<span class="btn-icon">${ICONS.cloudDownload}</span>`}
			<span>${busy ? "שולח בקשה..." : "משוך ציונים מהתוסף"}</span>
		</button>
	`;
}

function renderGradesSyncStatusBadge(req, {align = "start"} = {}) {
	if (!req || !req.status) return "";
	if (req.status === "pending") {
		const rel = formatPastRelativeTime(req.requestedAt);
		return `
			<div class="grades-sync-status is-pending align-${align}" role="status">
				<span class="grades-sync-dot pending" aria-hidden="true"></span>
				<span class="grades-sync-text">ממתין לתוסף בדפדפן למשיכת ציונים (נשלח ${escapeHtml(rel)})</span>
				<span class="grades-sync-queue-label">הבקשה בתור לתוסף...</span>
			</div>
		`;
	}
	if (req.status === "done") {
		const rel = formatPastRelativeTime(req.completedAt ?? req.requestedAt);
		const count = req.result?.gradedCourses;
		const countText = typeof count === "number" ? `${count} ציונים` : "הושלמה";
		return `
			<div class="grades-sync-status is-done align-${align}" role="status">
				<span class="grades-sync-dot done" aria-hidden="true"></span>
				<span class="grades-sync-text">משיכת ציונים אחרונה: <span class="tnum">${escapeHtml(countText)}</span> (${escapeHtml(rel)})</span>
			</div>
		`;
	}
	if (req.status === "error") {
		const translated = translateGradesSyncError(req.result?.error);
		return `
			<div class="grades-sync-status is-error align-${align}" role="status">
				<span class="grades-sync-dot error" aria-hidden="true"></span>
				<span class="grades-sync-text">משיכת הציונים נכשלה (${escapeHtml(translated)})</span>
			</div>
		`;
	}
	return "";
}

function renderGradesSyncControl(state, {align = "end", primary = false} = {}) {
	const badge = renderGradesSyncStatusBadge(state.data?.gradesSyncRequest, {align});
	return `
		<div class="grades-sync-control align-${align}">
			${renderGradesSyncButton(state, {primary})}
			${badge}
		</div>
	`;
}

export function renderGradesView(container, state) {
	if (!state.data && state.loading) {
		renderSkeletonView(container);
		return;
	}

	const allGrades = state.data?.grades ?? [];
	if (allGrades.length === 0) {
		container.innerHTML = `
			<div class="view-header view-header-empty-grades">
				<div class="view-header-text">
					<h1 class="view-title">ציונים וממוצע</h1>
					<p class="view-subtitle">חישוב ממוצע אקדמי זהה למחשבון <span dir="ltr" class="ltr-inline">TechniOne</span></p>
				</div>
				<div class="view-header-actions">
					${renderGradesSyncControl(state, {align: "end"})}
				</div>
			</div>
			<div class="card-slick empty-state">
				<div class="empty-icon">${ICONS.grades}</div>
				<h3 class="empty-title">אין עדיין ציונים מסונכרנים</h3>
				<p class="empty-text">ייבאו או הוסיפו קורסים במחשבון הציונים של <span dir="ltr" class="ltr-inline">TechniOne</span> ובצעו סנכרון, או משכו ציונים ישירות מהתוסף בדפדפן.</p>
				<div class="empty-actions">
					${renderGradesSyncControl(state, {align: "center", primary: true})}
				</div>
			</div>
		`;
		return;
	}

	const activeCourses = allGrades.filter((c) => !c.perm_ignored);
	const ignoredCourses = allGrades.filter((c) => c.perm_ignored);
	const coursesLookup = buildCoursesLookup(state.data?.courses ?? [], allGrades);

	const isCourseSelected = (c) =>
		state.selectedCourseOverrides.has(c.id) ? state.selectedCourseOverrides.get(c.id) : Boolean(c.selected);

	const selectedCourses = activeCourses.filter(isCourseSelected);
	const displayedCourses = state.gradesScope === "selected" ? selectedCourses : activeCourses;
	const heroStats = computeGradeStats(displayedCourses);
	const selectedStats = computeGradeStats(selectedCourses);
	const {newestFirst} = groupCoursesBySemester(displayedCourses);
	const trendSvg = buildTrendChartSvg(groupCoursesBySemester(activeCourses).oldestFirst);

	container.innerHTML = `
		<div class="view-header has-actions">
			<div class="view-header-text">
				<h1 class="view-title">ציונים וממוצע</h1>
				<p class="view-subtitle">חישוב ממוצע אקדמי בהתאמה למחשבון <span dir="ltr" class="ltr-inline">TechniOne</span></p>
			</div>
			<div class="view-header-actions">
				${renderGradesSyncControl(state, {align: "end"})}
			</div>
		</div>

		<section class="card-slick grades-hero">
			<div class="gpa-kpi-block">
				<div class="gpa-big-row">
					<span class="gpa-number tnum">${escapeHtml(heroStats.avgFormatted)}</span>
					<span class="gpa-label">${state.gradesScope === "selected" ? "ממוצע מסומנים" : "ממוצע אקדמי משוקלל"}</span>
				</div>
				<div class="gpa-sub-metrics">
					<div class="mini-metric">
						<span class="mini-metric-val tnum">${escapeHtml(formatPoints(heroStats.pointsPassed))}</span>
						<span class="mini-metric-lbl">נק"ז עוברות</span>
					</div>
					<div class="mini-metric">
						<span class="mini-metric-val tnum">${heroStats.count}</span>
						<span class="mini-metric-lbl">קורסים</span>
					</div>
					<div class="mini-metric">
						<span class="mini-metric-val tnum">${escapeHtml(heroStats.successRate)}%</span>
						<span class="mini-metric-lbl">שיעור הצלחה</span>
					</div>
					${
						state.gradesScope === "all" && selectedCourses.length > 0
							? `<div class="mini-metric">
									<span class="mini-metric-val tnum">${escapeHtml(selectedStats.avgFormatted)}</span>
									<span class="mini-metric-lbl">מסומנים (${selectedStats.count})</span>
								</div>`
							: ""
					}
				</div>
			</div>
			<div class="trend-chart-wrap">
				<div class="trend-chart-title">מגמת ממוצע סמסטריאלי</div>
				${trendSvg}
			</div>
		</section>

		<div class="grades-controls">
			<div class="segmented" role="tablist">
				<button type="button" class="seg-btn ${state.gradesScope === "all" ? "active" : ""}" data-grades-scope="all">
					<span>כל הקורסים</span>
					<span class="seg-count tnum">${activeCourses.length}</span>
				</button>
				<button type="button" class="seg-btn ${state.gradesScope === "selected" ? "active" : ""}" data-grades-scope="selected">
					<span>מסומנים</span>
					<span class="seg-count tnum">${selectedCourses.length}</span>
				</button>
			</div>
			${
				state.selectedCourseOverrides.size > 0
					? `<button type="button" id="reset-grade-selection" class="btn btn-sm btn-ghost">איפוס סימונים לסנכרון</button>`
					: ""
			}
		</div>

		${
			newestFirst.length === 0
				? `<div class="card-slick empty-state">
						<h3 class="empty-title">אין קורסים מסומנים</h3>
						<p class="empty-text">סמנו קורסים או עברו לתצוגת "כל הקורסים".</p>
					</div>`
				: newestFirst
						.map(
							(sem) => `
					<section class="card-slick semester-card">
						<header class="semester-header">
							<h2 class="semester-title">${escapeHtml(sem.semester)} <span class="tnum">${escapeHtml(sem.year)}</span></h2>
							<div class="semester-stats">
								<span class="semester-avg-pill tnum">ממוצע ${escapeHtml(sem.stats.avgFormatted)}</span>
								<span class="tnum">${escapeHtml(formatPoints(sem.stats.pointsPassed))} נק"ז עוברות</span>
								<span class="tnum">${sem.courses.length} קורסים</span>
							</div>
						</header>
						<div class="course-rows">
							${sem.courses.map((c) => renderCourseRow(c, isCourseSelected(c), false, coursesLookup)).join("")}
						</div>
					</section>
				`
						)
						.join("")
		}

		${
			ignoredCourses.length > 0
				? `<details class="card-slick ignored-details">
						<summary class="ignored-summary">
							<span>קורסים שלא נכללים בממוצע (התעלמות קבועה)</span>
							<span class="bucket-count tnum">${ignoredCourses.length}</span>
						</summary>
						<div class="course-rows">
							${ignoredCourses.map((c) => renderCourseRow(c, false, true, coursesLookup)).join("")}
						</div>
					</details>`
				: ""
		}
	`;
}

function renderCourseRow(course, checked, isIgnored, coursesLookup) {
	const numeric = isNumericCourseName(course.name);
	const resolvedName = numeric ? lookupCourseName(course.num, coursesLookup) || course.name : course.name;
	const isNumericGrade = isNumericCourse(course);
	const failed = isFailedCourse(course);
	const passingBinary = !isNumericGrade && isPassingCreditsCourse(course);
	const gradeDisplay = isNumericGrade ? String(course.grade) : String(course.grade || "עובר");

	let badgeClass = "";
	if (failed) badgeClass = "fail";
	else if (isNumericGrade && Number(course.grade) >= 85) badgeClass = "high";
	else if (!isNumericGrade) badgeClass = passingBinary ? "binary-pass" : "binary-neutral";

	return `
		<div class="course-row ${failed ? "is-failed" : ""} ${isIgnored ? "is-ignored" : ""}">
			${
				isIgnored
					? `<span class="course-check" aria-hidden="true"></span>`
					: `<input type="checkbox" class="course-check" data-grade-select="${escapeHtml(course.id)}" ${checked ? "checked" : ""} aria-label="סמן קורס ${escapeHtml(resolvedName)}" />`
			}
			<div class="course-name-col">
				<div class="course-title">${escapeHtml(resolvedName)}</div>
				<div class="course-num-sub tnum">${escapeHtml(course.num)}${isIgnored ? ` • ${escapeHtml(course.semester)} ${escapeHtml(course.year)}` : ""}</div>
			</div>
			<div class="course-metrics">
				<div class="course-points tnum">${escapeHtml(formatPoints(course.points))} נק"ז</div>
				<div class="grade-badge ${badgeClass} tnum">${escapeHtml(gradeDisplay)}</div>
			</div>
		</div>
	`;
}

export function renderStatusView(container, state) {
	const data = state.data;
	const lastSync = data?.lastSync ?? null;
	const sources = lastSync?.sources ?? {};
	const themePref = getThemePref();
	const isStandalone =
		window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
	const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
	const canPromptInstall = Boolean(state.deferredInstallPrompt) && !isStandalone;

	const sysList = ["moodle", "cs", "webwork", "ua"];
	const browserLabel =
		lastSync?.client?.browser === "firefox"
			? "Firefox"
			: lastSync?.client?.browser === "chrome"
				? "Chrome / Chromium"
				: lastSync?.client?.browser || "—";

	container.innerHTML = `
		<div class="view-header">
			<div>
				<h1 class="view-title">סטטוס והגדרות</h1>
				<p class="view-subtitle">מצב הסנכרון מול התוסף, מערכות המקור והעדפות אפליקציה</p>
			</div>
		</div>

		<div class="status-grid">
			<section class="card-slick panel-card">
				<h2 class="panel-title">מצב סנכרון</h2>
				<div class="kv-list">
					<div class="kv-row">
						<span class="kv-key">סנכרון אחרון</span>
						<span class="kv-val tnum">${lastSync ? `${escapeHtml(formatRelativeTime(lastSync.at))} <span dir="ltr" class="nowrap">(<bdi>${escapeHtml(formatFullDateTime(lastSync.at))}</bdi>)</span>` : "טרם בוצע סנכרון"}</span>
					</div>
					<div class="kv-row">
						<span class="kv-key">גרסת תוסף</span>
						<span class="kv-val tnum">${lastSync?.client?.version ? `<span dir="ltr" class="nowrap">v${escapeHtml(lastSync.client.version)} (${escapeHtml(browserLabel)})</span>` : "—"}</span>
					</div>
					<div class="kv-row">
						<span class="kv-key">פעולות ממתינות מהנייד</span>
						<span class="kv-val tnum">${data?.pendingActionCount ?? 0}</span>
					</div>
					<div class="kv-row">
						<span class="kv-key">נתונים בענן</span>
						<span class="kv-val tnum">${data ? `${data.assignments.length} מטלות • ${(data.exams ?? []).length} מבחנים • ${(data.schedule?.courses ?? []).length} קורסי מערכת • ${data.grades.length} ציונים` : "—"}</span>
					</div>
					<div class="kv-row">
						<span class="kv-key">מערכת שעות (CheeseFork)</span>
						<span class="kv-val tnum">${renderScheduleSyncValue(data?.schedule?.sync)}</span>
					</div>
					<div class="kv-row">
						<span class="kv-key">מועדי בחינות (SAP)</span>
						<span class="kv-val tnum">${renderExamSyncValue(data?.examSync)}</span>
					</div>
					<div class="kv-row">
						<span class="kv-key">סנכרון ענן אוטונומי (מודל)</span>
						<span class="kv-val tnum">${renderCloudSyncValue(data?.cloudSync, data?.lastSync)}</span>
					</div>
				</div>
				<div class="sync-card-footer">
					<div class="sync-card-buttons">
						${renderGradesSyncButton(state)}
						<button type="button" id="status-exams-refresh-btn" class="btn btn-sm" ${state.examsRefreshBusy ? "disabled" : ""}>
							<span class="btn-icon ${state.examsRefreshBusy ? "spin" : ""}">${ICONS.refresh}</span>
							<span>${state.examsRefreshBusy ? "מעדכן בחינות..." : "רענן בחינות"}</span>
						</button>
						<button type="button" id="status-schedule-refresh-btn" class="btn btn-sm" ${state.schedRefreshBusy ? "disabled" : ""}>
							<span class="btn-icon ${state.schedRefreshBusy ? "spin" : ""}">${ICONS.refresh}</span>
							<span>${state.schedRefreshBusy ? "מעדכן מערכת..." : "רענן מערכת"}</span>
						</button>
						<button type="button" id="status-refresh-btn" class="btn btn-sm">
							${ICONS.refresh}
							<span>רענן עכשיו</span>
						</button>
					</div>
					${renderGradesSyncStatusBadge(data?.gradesSyncRequest ?? null, {align: "end"})}
				</div>
			</section>

			<section class="card-slick panel-card">
				<h2 class="panel-title">העדפות וחשבון</h2>
				<div class="settings-row">
					<div>
						<div>ערכת נושא</div>
						<div class="settings-desc">בחירת תצוגה כהה, בהירה או אוטומטית</div>
					</div>
					<div class="segmented">
						<button type="button" class="seg-btn ${themePref === "system" ? "active" : ""}" data-theme-pref="system" aria-pressed="${themePref === "system"}">מערכת</button>
						<button type="button" class="seg-btn ${themePref === "dark" ? "active" : ""}" data-theme-pref="dark" aria-pressed="${themePref === "dark"}">כהה</button>
						<button type="button" class="seg-btn ${themePref === "light" ? "active" : ""}" data-theme-pref="light" aria-pressed="${themePref === "light"}">בהיר</button>
					</div>
				</div>

				<div class="settings-row">
					<div>
						<div>התקנת אפליקציה (PWA)</div>
						<div class="settings-desc">${isStandalone ? "האפליקציה מותקנת ופועלת במצב עצמאי" : "גישה מהירה ממסך הבית ועבודה במצב לא מקוון"}</div>
					</div>
					${
						isStandalone
							? `<span class="pin-pill">מותקנת</span>`
							: canPromptInstall
								? `<button type="button" id="install-pwa-btn" class="btn btn-primary btn-sm">${ICONS.install}<span>התקן אפליקציה</span></button>`
								: ""
					}
				</div>
				${
					!isStandalone && !canPromptInstall && isIos
						? `<div class="ios-install-box">להתקנה ב־iPhone או iPad: לחצו על כפתור השיתוף <strong>(Share)</strong> בדפדפן Safari ובחרו <strong>"הוסף למסך הבית" (Add to Home Screen)</strong>.</div>`
						: !isStandalone && !canPromptInstall
							? `<div class="settings-desc" style="margin-top:6px;">ניתן להתקין דרך תפריט הדפדפן ("התקן אפליקציה" / "הוסף למסך הבית").</div>`
							: ""
				}

				<div class="settings-row" style="margin-top: 4px;">
					<div>
						<div>התנתקות ממכשיר זה</div>
						<div class="settings-desc">מוחק את הטוקן השמור מהדפדפן</div>
					</div>
					<button type="button" id="logout-btn" class="btn btn-danger btn-sm">
						${ICONS.logout}
						<span>התנתק</span>
					</button>
				</div>

				<div class="settings-row" style="margin-top: 4px;">
					<div>
						<div>מחיקת כל הנתונים מהענן</div>
						<div class="settings-desc">מוחק לצמיתות את כל המטלות, הציונים, הבחינות, המערכת, הקישורים המוצפנים והתראות Push מהשרת</div>
					</div>
					<button type="button" id="wipe-cloud-data-btn" class="btn btn-danger btn-sm">
						${ICONS.trash}
						<span>מחק הכל מהענן</span>
					</button>
				</div>
			</section>
		</div>

		${renderPushCard(state, isIos, isStandalone)}

		<section class="card-slick panel-card">
			<h2 class="panel-title">מקורות נתונים בסנכרון האחרון</h2>
			<div class="sources-grid">
				${sysList
					.map((sys) => {
						const src = sources[sys];
						let dotClass = "";
						let statusText = "לא סונכרן";
						if (src) {
							if (src.ok) {
								dotClass = "ok";
								statusText = "תקין";
							} else if (src.error === "disabled") {
								dotClass = "warn";
								statusText = "כבוי";
							} else {
								dotClass = "error";
								statusText = "שגיאה";
							}
						}
						return `
							<div class="card-slick source-card">
								<div class="source-top">
									<span class="sys-badge ${sys}">
										<span class="sys-dot ${sys}"></span>
										${SYSTEM_LABELS[sys]}
									</span>
									<span class="source-status-pill">
										<span class="status-dot ${dotClass}"></span>
										${statusText}
									</span>
								</div>
								<div class="source-count tnum">${src ? src.count : "—"} <span style="font-size:12px;font-weight:400;color:var(--text-tertiary);">פריטים</span></div>
								${src?.error && src.error !== "disabled" ? `<div class="source-err">${escapeHtml(src.error)}</div>` : ""}
							</div>
						`;
					})
					.join("")}
			</div>
		</section>
	`;
}

function renderScheduleSyncValue(schedSync) {
	if (!schedSync || !schedSync.lastRunAt) {
		return `<span style="color: var(--text-tertiary);">ממתין לסנכרון ראשוני</span>`;
	}
	const semMap = {200: "חורף", 201: "אביב", 202: "קיץ"};
	const semText = schedSync.peryr && schedSync.perid ? `${semMap[schedSync.perid] || schedSync.perid} ${schedSync.peryr}` : "";
	const srcText = schedSync.lastSource === "cheesefork" ? "sap.cheesefork.cf" : schedSync.lastSource === "github" ? "GitHub mirror" : "";
	const dotClass = schedSync.lastOk === false ? "warn" : "ok";
	const metaParts = [semText, srcText, formatPastRelativeTime(schedSync.lastRunAt)].filter(Boolean);
	const errHtml =
		schedSync.lastOk === false && schedSync.lastError
			? `<div class="source-err" style="margin-top: 2px;">שגיאה: ${escapeHtml(schedSync.lastError)}</div>`
			: "";
	return `<span class="source-status-pill"><span class="status-dot ${dotClass}"></span>${escapeHtml(schedSync.lastOk === false ? "שגיאה" : "פעיל")}</span> • ${escapeHtml(metaParts.join(" • "))}${errHtml}`;
}

function renderExamSyncValue(examSync) {
	if (!examSync || !examSync.lastRunAt) {
		return `<span style="color: var(--text-tertiary);">ממתין לסנכרון ראשוני</span>`;
	}
	const semMap = {200: "חורף", 201: "אביב", 202: "קיץ"};
	const semText = examSync.peryr && examSync.perid ? `${semMap[examSync.perid] || examSync.perid} ${examSync.peryr}` : "";
	const srcText = examSync.lastSource === "sap" ? "SAP OData" : examSync.lastSource === "catalog" ? "קטלוג ציבורי" : "";
	const dotClass = examSync.lastOk === false ? "warn" : "ok";
	const metaParts = [semText, srcText, formatPastRelativeTime(examSync.lastRunAt)].filter(Boolean);
	const errHtml =
		examSync.lastOk === false && examSync.lastError
			? `<div class="source-err" style="margin-top: 2px;">שגיאה: ${escapeHtml(examSync.lastError)}</div>`
			: "";
	return `<span class="source-status-pill"><span class="status-dot ${dotClass}"></span>${escapeHtml(examSync.lastOk === false ? "שגיאה" : "פעיל")}</span> • ${escapeHtml(metaParts.join(" • "))}${errHtml}`;
}

function renderCloudSyncValue(cloudSync, lastSync) {
	if (!cloudSync?.moodleConfigured) {
		return `<span style="color: var(--text-tertiary);">לא מוגדר — הפעל בהגדרות התוסף</span>`;
	}
	const extMoodleFresh =
		Boolean(lastSync?.sources?.moodle?.ok) &&
		typeof lastSync?.at === "number" &&
		lastSync.at > (cloudSync.lastRunAt ?? 0);

	if (cloudSync.lastOk === false && extMoodleFresh) {
		return `<span class="source-status-pill"><span class="status-dot ok"></span>פעיל</span> • עודכן מהתוסף (${escapeHtml(formatRelativeTime(lastSync.at))})`;
	}

	const dotClass = cloudSync.lastOk === false ? "warn" : "ok";
	const timeText = cloudSync.lastRunAt
		? ` • ${escapeHtml(formatRelativeTime(cloudSync.lastRunAt))}`
		: " • ממתין לריצה הבאה";
	const friendlyErr =
		cloudSync.lastError === "Moodle fetch timeout"
			? "שרת מודל לא הגיב לענן בזמן — הנתונים ממשיכים להתעדכן מהתוסף"
			: cloudSync.lastError;
	const errHtml =
		cloudSync.lastOk === false && friendlyErr
			? `<div class="source-err" style="margin-top: 2px;">${escapeHtml(friendlyErr)}</div>`
			: "";
	return `<span class="source-status-pill"><span class="status-dot ${dotClass}"></span>פעיל</span>${timeText}${errHtml}`;
}

function renderPushCard(state, isIos, isStandalone) {
	const pushSupported =
		typeof navigator !== "undefined" &&
		"serviceWorker" in navigator &&
		"PushManager" in window &&
		"Notification" in window;
	const permission = typeof Notification !== "undefined" ? Notification.permission : "default";
	const pushStatus = state.pushStatus;
	const prefs = pushStatus?.prefs ?? {notifyNew: true, notify24h: true, notify3h: true, notify1h: false};
	const subCount = pushStatus?.subscriptionCount ?? 0;
	const configured = pushStatus ? Boolean(pushStatus.configured) : true;
	const prefsDisabled = !pushStatus || !configured;

	let controlsHtml = "";
	if (isIos && !isStandalone) {
		controlsHtml = `<div class="ios-install-box">ב־iOS יש להוסיף תחילה את האפליקציה למסך הבית (<strong>Share ← הוסף למסך הבית</strong>) כדי להפעיל התראות Push.</div>`;
	} else if (!pushSupported) {
		controlsHtml = `<div class="settings-desc">הדפדפן או המכשיר הנוכחי אינם תומכים בהתראות Push.</div>`;
	} else if (pushStatus && !configured) {
		controlsHtml = `<div class="inline-error">שירות ההתראות עדיין לא הוגדר בשרת (חסרים מפתחות VAPID).</div>`;
	} else {
		const canTest = state.pushDeviceSubscribed || subCount > 0;
		controlsHtml = `
			${
				permission === "denied"
					? `<div class="inline-error" style="margin-bottom: 10px;">הרשאת ההתראות נחסמה בדפדפן. יש לאפשר התראות בהגדרות האתר ולרענן.</div>`
					: ""
			}
			<div class="push-actions-row">
				${
					state.pushDeviceSubscribed
						? `<button type="button" id="push-disable-btn" class="btn btn-sm" ${state.pushBusy ? "disabled" : ""}>כבה התראות במכשיר זה</button>`
						: `<button type="button" id="push-enable-btn" class="btn btn-primary btn-sm" ${state.pushBusy || permission === "denied" ? "disabled" : ""}>${ICONS.bell}<span>הפעל התראות במכשיר זה</span></button>`
				}
				<button type="button" id="push-test-btn" class="btn btn-sm" ${state.pushBusy || !canTest ? "disabled" : ""}>שלח התראת בדיקה</button>
			</div>
			${
				state.pushFeedback
					? `<div class="push-feedback ${state.pushFeedback.ok ? "ok" : "err"}" role="status">${escapeHtml(state.pushFeedback.text)}</div>`
					: ""
			}
		`;
	}

	const prefRows = [
		{key: "notifyNew", title: "מטלות חדשות", desc: "התראה כשהתוסף מזהה מטלה חדשה"},
		{key: "notify24h", title: "24 שעות לפני ההגשה", desc: "תזכורת יום לפני מועד ההגשה"},
		{key: "notify3h", title: "3 שעות לפני ההגשה", desc: "תזכורת לקראת מועד ההגשה"},
		{key: "notify1h", title: "שעה לפני ההגשה", desc: "התראה דחופה כשנותרה שעה בלבד"},
	];

	return `
		<section class="card-slick panel-card" style="margin-bottom: 16px;">
			<div class="push-header-row">
				<div>
					<h2 class="panel-title" style="margin-bottom: 2px;">התראות (Push Notifications)</h2>
					<div class="settings-desc">קבלת התראות למכשיר גם כשהאפליקציה סגורה</div>
				</div>
				<div class="push-meta-pills">
					<span class="source-status-pill">
						<span class="status-dot ${state.pushDeviceSubscribed ? "ok" : ""}"></span>
						${state.pushDeviceSubscribed ? "פעיל במכשיר זה" : "כבוי במכשיר זה"}
					</span>
					<span class="bucket-count tnum">מכשירים מחוברים: ${subCount}</span>
				</div>
			</div>

			${controlsHtml}

			<div class="push-prefs-grid ${prefsDisabled ? "is-disabled" : ""}">
				${prefRows
					.map(
						(r) => `
					<label class="push-pref-row">
						<div>
							<div class="push-pref-title">${r.title}</div>
							<div class="settings-desc">${r.desc}</div>
						</div>
						<input
							type="checkbox"
							class="switch-input"
							data-push-pref="${r.key}"
							${prefs[r.key] ? "checked" : ""}
							${prefsDisabled ? "disabled" : ""}
						/>
					</label>
				`
					)
					.join("")}
			</div>
		</section>
	`;
}
