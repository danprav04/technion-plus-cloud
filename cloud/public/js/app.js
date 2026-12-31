import {
	ApiError,
	applyTheme,
	clearToken,
	escapeHtml,
	establishSessionCookie,
	fetchDashboard,
	fetchPushStatus,
	formatCountdown,
	formatFullDateTime,
	formatRelativeTime,
	getToken,
	ICONS,
	logoutSession,
	postAssignmentAction,
	refreshExams,
	refreshSchedule,
	requestGradesSync,
	requestPersistentStorage,
	restoreTokenFromIdb,
	saveSchedulePrefs,
	searchScheduleCatalog,
	sendTestPush,
	setThemePref,
	setToken,
	subscribePush,
	SYSTEM_LABELS,
	triggerCloudSync,
	unsubscribePush,
	updatePushPrefs,
	urlBase64ToUint8Array,
	wipeCloudData,
} from "./api.js";
import {
	addDaysToKey,
	getCalendarFilteredAssignments,
	getCalendarFilteredExams,
	jumpCalendarToToday,
	renderCalendarShell,
	renderCalendarView,
	setCalendarDateFocus,
	setCalendarMode,
	stepCalendarPeriod,
} from "./calendar.js";
import {
	bindScheduleHoverPreviews,
	generateScheduleIcs,
	renderScheduleShell,
	renderScheduleView,
	saveSchedulePresets,
	updateInlineSearchDom,
	updateScheduleSearchResultsDom,
} from "./schedule.js";
import {
	buildCoursesLookup,
	formatExamDateShort,
	getCourseDisplay,
	getExamCourseDisplay,
	getLocalTodayDateKey,
	isExamUpcoming,
	renderAssignmentsContent,
	renderAssignmentsShell,
	renderGradesView,
	renderStatusView,
} from "./ui.js";

const VALID_VIEWS = new Set(["assignments", "schedule", "calendar", "grades", "status"]);

const state = {
	view: "assignments",
	assignTab: "open", // "open" | "pinned" | "done"
	sysFilter: "all",
	courseFilter: "",
	searchQuery: "",
	calMode: "month", // "month" | "week"
	calCursorYear: null,
	calCursorMonth: null,
	calSelectedDateKey: null,
	calStatusFilter: "all", // "all" | "open" | "pinned"
	calSysFilter: "all",
	calCourseFilter: "",
	calSearchQuery: "",
	calHighlightUid: null,
	calHighlightExamUid: null,
	calUndatedOpen: false,
	overviewShowMoedB: false,
	examsRefreshBusy: false,
	schedRefreshBusy: false,
	schedSaveBusy: false,
	schedMobileDay: null,
	schedMobileShowGrid: false,
	schedActiveCourseNum: null,
	schedActiveSlotKey: null,
	schedAltFreeOnly: false,
	schedAltDayFilter: null,
	schedMultiMode: false,
	schedExamMoed: "A",
	schedDetailCourseNum: null,
	schedAddModalOpen: false,
	schedSearchQuery: "",
	schedSearchResults: [],
	schedSearchBusy: false,
	schedSearchError: null,
	schedSearchTimer: null,
	schedInlineSearchQuery: "",
	schedInlineSearchResults: [],
	schedInlineSearchBusy: false,
	schedInlineSearchError: null,
	schedInlineSearchOpen: false,
	schedInlineSearchTimer: null,
	schedUndoStack: [],
	schedPresets: [],
	_schedPresetsKey: "",
	_scheduleEvents: [],
	_scheduleActiveFilteredUnits: [],
	_scheduleActiveCourseNum: null,
	_scheduleActiveSlotKey: null,
	gradesScope: "all", // "all" | "selected"
	selectedCourseOverrides: new Map(),
	expandedUids: new Set(),
	highlightUid: null,
	data: null,
	loading: false,
	fromCache: false,
	cachedAt: null,
	lastFetchAt: 0,
	lastCacheRetryAt: 0,
	cacheRetryTimer: null,
	nextDeadlineDueAt: null,
	deferredInstallPrompt: null,
	cmdOpen: false,
	cmdSelectedIndex: 0,
	cmdItems: [],
	swWaitingReg: null,
	pushStatus: null,
	pushDeviceSubscribed: false,
	pushDeviceEndpoint: null,
	pushBusy: false,
	pushFeedback: null,
	gradesSyncBusy: false,
	pendingFocusUid: null,
	isAuthenticatedSession: false,
	sessionCookieEnsured: false,
	qrModalOpen: false,
	qrStream: null,
	qrRafId: null,
	qrLastScanAt: 0,
	jsQrPromise: null,
};

function hasActiveAuth() {
	return Boolean(getToken()) || state.isAuthenticatedSession;
}

function ensureSessionCookieOnce(token) {
	if (state.sessionCookieEnsured || !token || navigator.onLine === false) return;
	establishSessionCookie(token).then((ok) => {
		if (ok) state.sessionCookieEnsured = true;
	});
}

const VIEW_TITLES = {
	assignments: "מטלות",
	schedule: "מערכת שעות",
	calendar: "לוח שנה",
	grades: "ציונים",
	status: "סטטוס והגדרות",
};

function hydrateStaticIcons() {
	document.querySelectorAll("[data-icon]").forEach((el) => {
		const name = el.dataset.icon;
		if (name && ICONS[name]) {
			el.innerHTML = ICONS[name];
		}
	});
}

function showToast(message, {actionLabel = null, onAction = null, duration = 5000} = {}) {
	const region = document.getElementById("toast-region");
	if (!region) return null;

	const toast = document.createElement("div");
	toast.className = "toast";

	const msgSpan = document.createElement("span");
	msgSpan.textContent = message;
	toast.appendChild(msgSpan);

	if (actionLabel && onAction) {
		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = "btn btn-sm btn-primary";
		btn.textContent = actionLabel;
		btn.addEventListener("click", () => {
			toast.remove();
			onAction();
		});
		toast.appendChild(btn);
	}

	region.appendChild(toast);
	if (duration > 0) {
		setTimeout(() => toast.remove(), duration);
	}
	return toast;
}

function showLoginView(errorMessage = "") {
	document.getElementById("login-view").hidden = false;
	document.getElementById("app-shell").hidden = true;
	const errEl = document.getElementById("login-error");
	if (errorMessage) {
		errEl.textContent = errorMessage;
		errEl.hidden = false;
	} else {
		errEl.hidden = true;
	}
	setTimeout(() => document.getElementById("token-input")?.focus(), 40);
}

function showAppShell() {
	document.getElementById("login-view").hidden = true;
	document.getElementById("app-shell").hidden = false;
}

function updateBannersAndChrome() {
	const offlineBanner = document.getElementById("offline-banner");
	const offlineText = document.getElementById("offline-banner-text");
	const isOffline = !navigator.onLine || state.fromCache;

	if (isOffline) {
		if (state.fromCache) {
			if (state.cachedAt) {
				offlineText.innerHTML = `מצב לא מקוון — מוצגים נתונים שמורים מ־<bdi dir="ltr" class="nowrap tnum">${escapeHtml(formatFullDateTime(state.cachedAt))}</bdi>`;
			} else {
				offlineText.textContent = "מצב לא מקוון — מוצגים נתונים שמורים";
			}
		} else {
			offlineText.textContent = "אין חיבור לאינטרנט — שינויים לא יישמרו עד לחזרת החיבור";
		}
		offlineBanner.hidden = false;
	} else {
		offlineBanner.hidden = true;
	}

	const openCount = (state.data?.assignments ?? []).filter((a) => !a.done).length;
	for (const id of ["nav-badge-open", "tabbar-badge-open"]) {
		const badge = document.getElementById(id);
		if (badge) {
			badge.textContent = String(openCount);
			badge.hidden = openCount === 0;
		}
	}

	const hasPending = (state.data?.pendingActionCount ?? 0) > 0;
	for (const id of ["nav-dot-pending", "tabbar-dot-pending"]) {
		const dot = document.getElementById(id);
		if (dot) dot.hidden = !hasPending;
	}

	const syncDot = document.getElementById("sidebar-sync-dot");
	const syncText = document.getElementById("sidebar-sync-text");
	if (syncDot && syncText) {
		if (isOffline) {
			syncDot.className = "status-dot warn";
			syncText.textContent = "לא מקוון";
		} else if (state.data?.lastSync) {
			syncDot.className = "status-dot ok";
			syncText.textContent = `סונכרן ${formatRelativeTime(state.data.lastSync.at)}`;
		} else {
			syncDot.className = "status-dot";
			syncText.textContent = "ממתין לסנכרון";
		}
	}
}

function setActiveView(viewName, {pushHash = true} = {}) {
	if (!VALID_VIEWS.has(viewName)) viewName = "assignments";
	state.view = viewName;

	document.querySelectorAll("[data-nav]").forEach((btn) => {
		btn.classList.toggle("active", btn.dataset.nav === viewName);
	});
	document.getElementById("mobile-view-title").textContent = VIEW_TITLES[viewName];

	for (const v of VALID_VIEWS) {
		const el = document.getElementById(`view-${v}`);
		if (el) el.hidden = v !== viewName;
	}

	if (pushHash) {
		const url = new URL(window.location.href);
		url.searchParams.set("view", viewName);
		history.replaceState(null, "", url);
	}

	renderCurrentView();

	if (viewName === "status" && hasActiveAuth()) {
		syncPushState();
	}

	if (state.fromCache && navigator.onLine !== false && state.data !== null && hasActiveAuth()) {
		if (Date.now() - state.lastFetchAt > 1_000) {
			refreshDashboard({silent: true});
		}
	}
}

function renderCurrentView() {
	updateBannersAndChrome();
	if (state.view === "assignments") {
		renderAssignmentsContent(state);
	} else if (state.view === "schedule") {
		renderScheduleView(state);
	} else if (state.view === "calendar") {
		renderCalendarView(state);
	} else if (state.view === "grades") {
		renderGradesView(document.getElementById("view-grades"), state);
	} else if (state.view === "status") {
		renderStatusView(document.getElementById("view-status"), state);
	}
}

function setRefreshingUi(active) {
	for (const id of ["desktop-refresh-btn", "mobile-refresh-btn"]) {
		const btn = document.getElementById(id);
		if (!btn) continue;
		const svg = btn.querySelector("svg");
		if (svg) svg.classList.toggle("spin", active);
	}
}

function scheduleCacheHealRetry() {
	if (navigator.onLine === false || state.cacheRetryTimer !== null) return;
	const now = Date.now();
	if (now - state.lastCacheRetryAt < 15_000) return;

	state.cacheRetryTimer = setTimeout(() => {
		state.cacheRetryTimer = null;
		if (state.fromCache && navigator.onLine !== false && hasActiveAuth()) {
			state.lastCacheRetryAt = Date.now();
			refreshDashboard({silent: true});
		}
	}, 5_000);
}

async function refreshDashboard({silent = false, manual = false} = {}) {
	if (!hasActiveAuth()) {
		showLoginView();
		return false;
	}
	const token = getToken();

	if (!silent) state.loading = true;
	setRefreshingUi(true);
	const errorBanner = document.getElementById("error-banner");

	try {
		if (manual && state.data?.cloudSync?.moodleConfigured && navigator.onLine !== false) {
			const lastRun = state.data.cloudSync.lastRunAt;
			if (!lastRun || Date.now() - lastRun > 60_000) {
				await triggerCloudSync().catch(() => null);
			}
		}
		const {data, fromCache, cachedAt} = await fetchDashboard(token);
		state.isAuthenticatedSession = true;
		state.data = data;
		state.fromCache = fromCache;
		state.cachedAt = cachedAt;
		state.lastFetchAt = Date.now();
		state.loading = false;
		errorBanner.hidden = true;
		if (fromCache) {
			scheduleCacheHealRetry();
		} else {
			if (state.cacheRetryTimer !== null) {
				clearTimeout(state.cacheRetryTimer);
				state.cacheRetryTimer = null;
			}
			if (token) ensureSessionCookieOnce(token);
		}
		renderCurrentView();
		if (state.pendingFocusUid) {
			const targetUid = state.pendingFocusUid;
			state.pendingFocusUid = null;
			focusAssignmentByUid(targetUid);
		}
		if (state.view === "status") {
			syncPushState();
		}
		return true;
	} catch (err) {
		state.loading = false;
		if (err instanceof ApiError && err.status === 401) {
			state.isAuthenticatedSession = false;
			state.sessionCookieEnsured = false;
			await clearToken();
			state.data = null;
			showLoginView(err.message);
			return false;
		}
		if (!state.data) {
			document.getElementById("error-banner-text").textContent = err.message || "שגיאה בטעינת הנתונים";
			errorBanner.hidden = false;
		} else if (!silent) {
			showToast(err.message || "עדכון הנתונים נכשל");
		}
		renderCurrentView();
		return false;
	} finally {
		setRefreshingUi(false);
	}
}

async function applyOptimisticAction(uid, action, {allowUndoToast = true} = {}) {
	const assignments = state.data?.assignments;
	if (!assignments) return;
	const item = assignments.find((a) => a.uid === uid);
	if (!item) return;

	const prevDone = item.done;
	const prevPinned = item.pinned;
	const prevPendingCount = state.data.pendingActionCount ?? 0;

	if (action === "done") item.done = true;
	else if (action === "undone") item.done = false;
	else if (action === "pin") item.pinned = true;
	else if (action === "unpin") item.pinned = false;

	state.data.pendingActionCount = prevPendingCount + 1;
	renderCurrentView();

	const reverseMap = {
		done: "undone",
		undone: "done",
		pin: "unpin",
		unpin: "pin",
	};
	const labelMap = {
		done: "המטלה סומנה כהושלמה",
		undone: "המטלה הוחזרה לפתוחות",
		pin: "המטלה ננעצה",
		unpin: "הנעיצה הוסרה",
	};

	if (allowUndoToast) {
		showToast(labelMap[action], {
			actionLabel: "בטל",
			onAction: () => applyOptimisticAction(uid, reverseMap[action], {allowUndoToast: false}),
		});
	}

	try {
		const res = await postAssignmentAction(uid, action);
		if (res?.assignment) {
			Object.assign(item, res.assignment);
		}
		renderCurrentView();
	} catch (err) {
		// Revert optimistic update
		item.done = prevDone;
		item.pinned = prevPinned;
		state.data.pendingActionCount = prevPendingCount;
		renderCurrentView();
		if (err instanceof ApiError && err.status === 401) {
			state.isAuthenticatedSession = false;
			state.sessionCookieEnsured = false;
			await clearToken();
			showLoginView(err.message);
			return;
		}
		showToast(err.message || "שמירת הפעולה נכשלה — השינוי בוטל");
	}
}

function setupSwipeGestures(viewEl) {
	if (!viewEl) return;
	let activeCard = null;
	let activeWrap = null;
	let bgEl = null;
	let startX = 0;
	let startY = 0;
	let currentDx = 0;
	let swiping = false;

	viewEl.addEventListener(
		"touchstart",
		(e) => {
			if (e.touches.length !== 1) return;
			const card = e.target.closest(".assignment-card");
			if (!card || e.target.closest("button, a")) return;
			activeCard = card;
			activeWrap = card.closest(".assignment-swipe-wrap");
			bgEl = activeWrap?.querySelector(".assignment-swipe-bg") ?? null;
			startX = e.touches[0].clientX;
			startY = e.touches[0].clientY;
			currentDx = 0;
			swiping = false;
		},
		{passive: true}
	);

	viewEl.addEventListener(
		"touchmove",
		(e) => {
			if (!activeCard || e.touches.length !== 1) return;
			const dx = e.touches[0].clientX - startX;
			const dy = e.touches[0].clientY - startY;

			if (!swiping) {
				if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
					activeCard = null;
					return;
				}
				if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.25) {
					swiping = true;
					activeCard.style.transition = "none";
				} else {
					return;
				}
			}

			e.preventDefault();
			currentDx = Math.max(-140, Math.min(140, dx));
			activeCard.style.transform = `translate3d(${currentDx}px, 0, 0)`;
			if (bgEl) {
				bgEl.style.opacity = String(Math.min(1, Math.abs(currentDx) / 88));
			}
		},
		{passive: false}
	);

	const endSwipe = () => {
		if (!activeCard) return;
		const card = activeCard;
		const bg = bgEl;
		const didCompleteSwipe = swiping && Math.abs(currentDx) >= 90;
		const uid = card.dataset.uid;
		const isDone = card.dataset.done === "1";

		card.style.transition = "transform 160ms cubic-bezier(0.16, 1, 0.3, 1)";
		card.style.transform = "translate3d(0, 0, 0)";
		if (bg) bg.style.opacity = "0";

		activeCard = null;
		activeWrap = null;
		bgEl = null;
		swiping = false;
		currentDx = 0;

		if (didCompleteSwipe && uid) {
			applyOptimisticAction(uid, isDone ? "undone" : "done");
		}
	};

	viewEl.addEventListener("touchend", endSwipe, {passive: true});
	viewEl.addEventListener("touchcancel", endSwipe, {passive: true});
}

function setupPullToRefresh() {
	const indicator = document.getElementById("ptr-indicator");
	const ptrText = document.getElementById("ptr-text");
	let startY = 0;
	let pulling = false;
	let distance = 0;

	document.addEventListener(
		"touchstart",
		(e) => {
			if (window.scrollY > 2 || e.touches.length !== 1 || state.cmdOpen) return;
			if (e.target.closest(".assignment-card")) {
				// Allow vertical pull if starting at top
			}
			startY = e.touches[0].clientY;
			pulling = true;
			distance = 0;
		},
		{passive: true}
	);

	document.addEventListener(
		"touchmove",
		(e) => {
			if (!pulling || window.scrollY > 2) return;
			const dy = e.touches[0].clientY - startY;
			if (dy <= 0) {
				indicator.style.height = "0px";
				indicator.classList.remove("active");
				return;
			}
			if (dy > 18) {
				distance = Math.min(82, (dy - 18) * 0.55);
				indicator.style.height = `${distance}px`;
				indicator.classList.add("active");
				ptrText.textContent = distance >= 56 ? "שחרר לרענון" : "משוך לרענון";
			}
		},
		{passive: true}
	);

	document.addEventListener(
		"touchend",
		async () => {
			if (!pulling) return;
			pulling = false;
			if (distance >= 56) {
				indicator.style.height = "44px";
				indicator.classList.add("loading");
				ptrText.textContent = "מרענן...";
				await refreshDashboard({manual: true});
				indicator.classList.remove("loading");
			}
			indicator.style.height = "0px";
			indicator.classList.remove("active");
			distance = 0;
		},
		{passive: true}
	);
}

// Command Palette (Ctrl+K)
function fuzzyScore(text, query) {
	if (!query) return 1;
	const t = text.toLowerCase();
	const q = query.toLowerCase();
	const idx = t.indexOf(q);
	if (idx !== -1) return 100 - idx;
	// Subsequence match
	let qi = 0;
	for (let ti = 0; ti < t.length && qi < q.length; ti++) {
		if (t[ti] === q[qi]) qi++;
	}
	return qi === q.length ? 30 : 0;
}

function buildCommandResults(query) {
	const actions = [
		{type: "nav", view: "assignments", title: "עבור למטלות", sub: "תצוגת לוח זמנים"},
		{type: "nav", view: "schedule", title: "עבור למערכת שעות", sub: "Moodle + CheeseFork אוטומטי"},
		{type: "nav", view: "calendar", title: "עבור ללוח שנה", sub: "תצוגת חודש ושבוע"},
		{type: "nav", view: "grades", title: "עבור לציונים", sub: "ממוצע אקדמי וגרף"},
		{type: "nav", view: "status", title: "עבור לסטטוס והגדרות", sub: "סנכרון וערכת נושא"},
		{type: "refresh", title: "רענן נתונים מהענן", sub: "סנכרון מיידי"},
		{type: "theme", title: "החלף ערכת נושא (כהה / בהיר)", sub: "עיצוב"},
	];

	const coursesMap = buildCoursesLookup(state.data?.courses ?? [], state.data?.grades ?? []);
	const assignmentItems = (state.data?.assignments ?? []).map((a) => {
		const cName = getCourseDisplay(a, coursesMap);
		return {
			type: "assignment",
			uid: a.uid,
			done: a.done,
			dueAt: a.dueAt ?? null,
			title: a.title,
			sub: `${SYSTEM_LABELS[a.sys] || a.sys}${cName ? ` • ${cName}` : ""}`,
			searchStr: `${a.title} ${cName} ${a.courseNum || ""} ${SYSTEM_LABELS[a.sys] || ""}`,
		};
	});

	const matchedActions = actions
		.map((a) => ({item: a, score: fuzzyScore(`${a.title} ${a.sub}`, query)}))
		.filter((x) => x.score > 0)
		.sort((a, b) => b.score - a.score)
		.map((x) => x.item);

	const matchedAssignments = assignmentItems
		.map((a) => ({item: a, score: fuzzyScore(a.searchStr, query)}))
		.filter((x) => x.score > 0)
		.sort((a, b) => {
			if (a.item.done !== b.item.done) return a.item.done ? 1 : -1;
			if (b.score !== a.score) return b.score - a.score;
			const aDue = a.item.dueAt ?? Number.POSITIVE_INFINITY;
			const bDue = b.item.dueAt ?? Number.POSITIVE_INFINITY;
			return aDue - bDue || a.item.title.localeCompare(b.item.title, "he");
		})
		.slice(0, 12)
		.map((x) => x.item);

	const todayKey = getLocalTodayDateKey();
	const examItems = (state.data?.exams ?? []).map((e) => {
		const cName = getExamCourseDisplay(e, coursesMap);
		return {
			type: "exam",
			uid: e.uid,
			examDate: e.examDate,
			examAt: e.examAt,
			upcoming: isExamUpcoming(e, todayKey),
			title: `${e.label} — ${cName}`,
			sub: `${formatExamDateShort(e.examDate)}${e.startTime ? ` • ${e.startTime}` : ""}`,
			searchStr: `${e.label} ${cName} ${e.courseNum || ""} ${e.notes || ""} מבחן בחינה מועד ${formatExamDateShort(e.examDate)}`,
		};
	});
	const matchedExams = examItems
		.map((e) => ({item: e, score: fuzzyScore(e.searchStr, query)}))
		.filter((x) => x.score > 0)
		.sort((a, b) => {
			if (a.item.upcoming !== b.item.upcoming) return a.item.upcoming ? -1 : 1;
			if (b.score !== a.score) return b.score - a.score;
			return a.item.examDate.localeCompare(b.item.examDate) || a.item.examAt - b.item.examAt;
		})
		.slice(0, 8)
		.map((x) => x.item);

	return {matchedActions, matchedAssignments, matchedExams};
}

function renderCommandPalette() {
	const input = document.getElementById("cmd-input");
	const resultsEl = document.getElementById("cmd-results");
	const query = input.value.trim();
	const {matchedAssignments, matchedExams, matchedActions} = buildCommandResults(query);
	const flat = [...matchedExams, ...matchedAssignments, ...matchedActions];
	state.cmdItems = flat;
	if (state.cmdSelectedIndex >= flat.length) {
		state.cmdSelectedIndex = Math.max(0, flat.length - 1);
	}

	if (flat.length === 0) {
		resultsEl.innerHTML = `<div class="empty-text" style="padding:20px; text-align:center;">לא נמצאו תוצאות</div>`;
		return;
	}

	let idx = 0;
	let html = "";
	if (matchedExams.length > 0) {
		html += `<div class="cmd-group-label">מבחנים</div>`;
		for (const item of matchedExams) {
			const selected = idx === state.cmdSelectedIndex ? "selected" : "";
			html += `
				<button type="button" class="cmd-item ${selected}" data-cmd-idx="${idx}" role="option" aria-selected="${Boolean(selected)}">
					<span><span class="sys-dot exam" style="display:inline-block;vertical-align:middle;margin-inline-end:6px;"></span>${escapeHtml(item.title)}</span>
					<span class="cmd-item-sub tnum">${escapeHtml(item.sub)}</span>
				</button>
			`;
			idx++;
		}
	}
	if (matchedAssignments.length > 0) {
		html += `<div class="cmd-group-label">מטלות</div>`;
		for (const item of matchedAssignments) {
			const selected = idx === state.cmdSelectedIndex ? "selected" : "";
			html += `
				<button type="button" class="cmd-item ${selected}" data-cmd-idx="${idx}" role="option" aria-selected="${Boolean(selected)}">
					<span>${item.done ? "✓ " : ""}${escapeHtml(item.title)}</span>
					<span class="cmd-item-sub">${escapeHtml(item.sub)}</span>
				</button>
			`;
			idx++;
		}
	}
	if (matchedActions.length > 0) {
		html += `<div class="cmd-group-label">פעולות וניווט</div>`;
		for (const item of matchedActions) {
			const selected = idx === state.cmdSelectedIndex ? "selected" : "";
			html += `
				<button type="button" class="cmd-item ${selected}" data-cmd-idx="${idx}" role="option" aria-selected="${Boolean(selected)}">
					<span>${escapeHtml(item.title)}</span>
					<span class="cmd-item-sub">${escapeHtml(item.sub)}</span>
				</button>
			`;
			idx++;
		}
	}
	resultsEl.innerHTML = html;
}

function openCommandPalette() {
	if (!hasActiveAuth()) return;
	state.cmdOpen = true;
	state.cmdSelectedIndex = 0;
	const backdrop = document.getElementById("cmd-backdrop");
	const input = document.getElementById("cmd-input");
	backdrop.hidden = false;
	input.value = "";
	renderCommandPalette();
	setTimeout(() => input.focus(), 10);
}

function closeCommandPalette() {
	state.cmdOpen = false;
	document.getElementById("cmd-backdrop").hidden = true;
}

function focusAssignmentByUid(uid) {
	if (!uid) return;
	const item = state.data?.assignments?.find((a) => a.uid === uid);
	if (!item) return;
	state.assignTab = item.done ? "done" : "open";
	state.sysFilter = "all";
	state.courseFilter = "";
	state.searchQuery = "";
	state.expandedUids.add(item.uid);
	state.highlightUid = item.uid;
	setActiveView("assignments");
	requestAnimationFrame(() => {
		const card = document.querySelector(`.assignment-card[data-uid="${CSS.escape(item.uid)}"]`);
		card?.scrollIntoView({behavior: "smooth", block: "center"});
		setTimeout(() => {
			state.highlightUid = null;
			card?.classList.remove("is-highlight");
		}, 1800);
	});
}

function focusExamOnCalendar(uid, dateKey) {
	if (!dateKey) return;
	// Ensure exams are visible when jumping explicitly to an exam
	if (state.calSysFilter !== "all" && state.calSysFilter !== "exam") {
		state.calSysFilter = "all";
	}
	if (state.calStatusFilter === "pinned") {
		state.calStatusFilter = "all";
	}
	state.calHighlightUid = null;
	state.calHighlightExamUid = uid || null;
	setCalendarDateFocus(state, dateKey);
	setActiveView("calendar");
	requestAnimationFrame(() => {
		const calView = document.getElementById("view-calendar");
		const card = uid
			? calView?.querySelector(`[data-exam-uid="${CSS.escape(uid)}"]`)
			: calView?.querySelector(".cal-day-panel");
		card?.scrollIntoView({behavior: "smooth", block: "nearest"});
		if (uid) {
			setTimeout(() => {
				if (state.calHighlightExamUid === uid) {
					state.calHighlightExamUid = null;
					card?.classList.remove("is-highlight");
				}
			}, 1800);
		}
	});
}

function executeCommandItem(item) {
	if (!item) return;
	closeCommandPalette();
	if (item.type === "nav") {
		setActiveView(item.view);
	} else if (item.type === "refresh") {
		refreshDashboard({manual: true});
	} else if (item.type === "theme") {
		const resolved = document.documentElement.dataset.resolvedTheme;
		setThemePref(resolved === "dark" ? "light" : "dark");
		if (state.view === "status") renderCurrentView();
	} else if (item.type === "assignment") {
		focusAssignmentByUid(item.uid);
	} else if (item.type === "exam") {
		focusExamOnCalendar(item.uid, item.examDate);
	}
}

function registerServiceWorker() {
	if (!("serviceWorker" in navigator)) return;

	navigator.serviceWorker
		.register("/sw.js")
		.then((reg) => {
			if (reg.waiting) {
				promptSwUpdate(reg);
			}
			reg.addEventListener("updatefound", () => {
				const newWorker = reg.installing;
				if (!newWorker) return;
				newWorker.addEventListener("statechange", () => {
					if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
						promptSwUpdate(reg);
					}
				});
			});
		})
		.catch((err) => console.warn("SW registration failed:", err));

	let refreshing = false;
	navigator.serviceWorker.addEventListener("controllerchange", () => {
		if (refreshing) return;
		refreshing = true;
		window.location.reload();
	});

	navigator.serviceWorker.addEventListener("message", (event) => {
		if (event.data?.type === "OPEN_ASSIGNMENT" && event.data.uid) {
			if (state.data) {
				focusAssignmentByUid(event.data.uid);
			} else {
				state.pendingFocusUid = event.data.uid;
			}
		}
	});
}

async function syncPushState() {
	if (!hasActiveAuth()) return;
	try {
		const [statusRes, sub] = await Promise.all([
			fetchPushStatus(),
			"serviceWorker" in navigator && "PushManager" in window
				? navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).catch(() => null)
				: Promise.resolve(null),
		]);
		state.pushStatus = statusRes;
		state.pushDeviceSubscribed = Boolean(sub);
		state.pushDeviceEndpoint = sub?.endpoint ?? null;
		if (state.view === "status") renderCurrentView();
	} catch (err) {
		if (err instanceof ApiError && err.status === 401) {
			state.isAuthenticatedSession = false;
			state.sessionCookieEnsured = false;
			await clearToken();
			showLoginView(err.message);
		}
	}
}

async function handleEnablePush() {
	state.pushBusy = true;
	state.pushFeedback = null;
	renderCurrentView();
	try {
		let perm = Notification.permission;
		if (perm === "default") {
			perm = await Notification.requestPermission();
		}
		if (perm !== "granted") {
			state.pushFeedback = {ok: false, text: "לא ניתנה הרשאה להתראות בדפדפן"};
			return;
		}
		if (!state.pushStatus?.vapidPublicKey) {
			state.pushStatus = await fetchPushStatus();
		}
		if (!state.pushStatus?.configured || !state.pushStatus?.vapidPublicKey) {
			state.pushFeedback = {ok: false, text: "מפתחות VAPID אינם מוגדרים בשרת"};
			return;
		}
		const reg = await navigator.serviceWorker.ready;
		let sub = await reg.pushManager.getSubscription();
		if (!sub) {
			sub = await reg.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: urlBase64ToUint8Array(state.pushStatus.vapidPublicKey),
			});
		}
		const subRes = await subscribePush(sub.toJSON(), navigator.userAgent);
		state.pushDeviceSubscribed = true;
		state.pushDeviceEndpoint = sub.endpoint;
		state.pushStatus = {
			...state.pushStatus,
			subscriptionCount: subRes.subscriptionCount,
		};
		state.pushFeedback = {ok: true, text: "התראות Push הופעלו במכשיר זה"};
	} catch (err) {
		state.pushFeedback = {ok: false, text: err.message || "הפעלת ההתראות נכשלה"};
	} finally {
		state.pushBusy = false;
		renderCurrentView();
	}
}

async function handleDisablePush() {
	state.pushBusy = true;
	state.pushFeedback = null;
	renderCurrentView();
	try {
		const reg = await navigator.serviceWorker.ready;
		const sub = await reg.pushManager.getSubscription();
		if (sub) {
			const res = await unsubscribePush(sub.endpoint);
			await sub.unsubscribe().catch(() => {});
			if (state.pushStatus) {
				state.pushStatus = {...state.pushStatus, subscriptionCount: res.subscriptionCount};
			}
		} else if (state.pushDeviceEndpoint) {
			const res = await unsubscribePush(state.pushDeviceEndpoint);
			if (state.pushStatus) {
				state.pushStatus = {...state.pushStatus, subscriptionCount: res.subscriptionCount};
			}
		}
		state.pushDeviceSubscribed = false;
		state.pushDeviceEndpoint = null;
		state.pushFeedback = {ok: true, text: "התראות כובו במכשיר זה"};
	} catch (err) {
		state.pushFeedback = {ok: false, text: err.message || "כיבוי ההתראות נכשל"};
	} finally {
		state.pushBusy = false;
		renderCurrentView();
	}
}

async function handleTestPush() {
	state.pushBusy = true;
	state.pushFeedback = null;
	renderCurrentView();
	try {
		const res = await sendTestPush(state.pushDeviceEndpoint);
		if (state.pushStatus) {
			const nextCount = Math.max(0, (state.pushStatus.subscriptionCount ?? 0) - (res.removed ?? 0));
			state.pushStatus = {...state.pushStatus, subscriptionCount: nextCount};
		}
		if (res.sent > 0) {
			state.pushFeedback = {ok: true, text: `התראת בדיקה נשלחה בהצלחה (${res.sent})`};
		} else {
			state.pushFeedback = {
				ok: false,
				text: res.errors?.[0] || "לא נשלחה התראה — ייתכן שהמנוי פג תוקף",
			};
		}
	} catch (err) {
		state.pushFeedback = {ok: false, text: err.message || "שליחת התראת הבדיקה נכשלה"};
	} finally {
		state.pushBusy = false;
		renderCurrentView();
	}
}

async function handleRefreshExams() {
	if (state.examsRefreshBusy) return;
	state.examsRefreshBusy = true;
	renderCurrentView();
	try {
		const res = await refreshExams(true);
		if (!state.data) state.data = {assignments: [], courses: [], grades: [], exams: []};
		if (Array.isArray(res?.exams)) state.data.exams = res.exams;
		if (res?.examSync) state.data.examSync = res.examSync;
		if (res?.ok) {
			if (res.skipped && res.reason === "cooldown") {
				showToast("מועדי הבחינות רועננו ממש לאחרונה");
			} else {
				const cnt = Array.isArray(res.exams) ? res.exams.length : (res.count ?? 0);
				showToast(`מועדי הבחינות עודכנו (${cnt} מועדים)`);
			}
		} else {
			showToast(res?.error ? `עדכון הבחינות נכשל (${res.error})` : "עדכון הבחינות נכשל");
		}
	} catch (err) {
		showToast(err.message || "עדכון הבחינות נכשל");
	} finally {
		state.examsRefreshBusy = false;
		renderCurrentView();
	}
}

async function handleRefreshSchedule() {
	if (state.schedRefreshBusy) return;
	state.schedRefreshBusy = true;
	renderCurrentView();
	try {
		const res = await refreshSchedule(true);
		if (!state.data) state.data = {assignments: [], courses: [], grades: [], exams: []};
		if (res?.schedule) state.data.schedule = res.schedule;
		if (res?.ok) {
			if (res.skipped && res.reason === "cooldown") {
				showToast("מערכת השעות רועננה ממש לאחרונה");
			} else {
				const cnt = res.schedule?.courses?.length ?? res.count ?? 0;
				showToast(`מערכת השעות עודכנה מ־CheeseFork (${cnt} קורסים)`);
			}
		} else {
			showToast(res?.error ? `עדכון המערכת נכשל (${res.error})` : "עדכון המערכת נכשל");
		}
	} catch (err) {
		showToast(err.message || "עדכון המערכת נכשל");
	} finally {
		state.schedRefreshBusy = false;
		renderCurrentView();
	}
}

function getCurrentSchedulePrefsClone() {
	const raw = state.data?.schedule?.prefs ?? {selectedGroups: {}, hiddenCourses: [], manualCourses: []};
	const selectedGroups = {};
	for (const [cNum, slots] of Object.entries(raw.selectedGroups ?? {})) {
		const copySlots = {};
		for (const [sKey, val] of Object.entries(slots || {})) {
			copySlots[sKey] = Array.isArray(val) ? [...val] : val;
		}
		selectedGroups[cNum] = copySlots;
	}
	return {
		selectedGroups,
		hiddenCourses: [...(raw.hiddenCourses ?? [])],
		manualCourses: [...(raw.manualCourses ?? [])],
	};
}

function toggleGroupInSlotPrefs(prefs, cNum, sKey, evId) {
	if (!prefs.selectedGroups[cNum]) prefs.selectedGroups[cNum] = {};
	const currentVal = prefs.selectedGroups[cNum][sKey];
	const chosenUnits = state._scheduleChosen?.get?.(`${cNum}|${sKey}`);
	const currentIds =
		typeof currentVal === "number"
			? [currentVal]
			: Array.isArray(currentVal)
				? [...currentVal]
				: Array.isArray(chosenUnits)
					? chosenUnits.map((u) => u.eventId)
					: chosenUnits && chosenUnits !== "hidden"
						? [chosenUnits.eventId]
						: [];

	const set = new Set(currentIds);
	let action = "added";
	if (set.has(evId)) {
		if (set.size <= 1) {
			return {changed: false, action: "keep_one", ids: Array.from(set)};
		}
		set.delete(evId);
		action = "removed";
	} else {
		if (set.size >= 10) {
			return {changed: false, action: "limit", ids: Array.from(set)};
		}
		set.add(evId);
	}
	const sorted = Array.from(set).sort((a, b) => a - b);
	prefs.selectedGroups[cNum][sKey] = sorted.length === 1 ? sorted[0] : sorted;
	return {changed: true, action, ids: sorted};
}

async function applySchedulePrefsUpdate(mutator, {toastMsg = null, recordUndo = true, allowUndoToast = true, onSuccess = null} = {}) {
	if (!state.data) return;
	if (!state.data.schedule) {
		state.data.schedule = {
			peryr: null,
			perid: null,
			semesterStart: null,
			semesterEnd: null,
			daysOff: [],
			courses: [],
			prefs: {selectedGroups: {}, hiddenCourses: [], manualCourses: []},
			sync: {},
		};
	}
	const prevPrefs = getCurrentSchedulePrefsClone();
	const nextPrefs = getCurrentSchedulePrefsClone();
	mutator(nextPrefs);

	if (JSON.stringify(prevPrefs) === JSON.stringify(nextPrefs)) {
		return;
	}

	if (recordUndo) {
		state.schedUndoStack = [...(state.schedUndoStack ?? []).slice(-24), prevPrefs];
	}

	// Optimistic 0ms update
	state.data.schedule.prefs = nextPrefs;
	state.schedSaveBusy = true;
	renderCurrentView();

	if (toastMsg) {
		showToast(
			toastMsg,
			allowUndoToast && recordUndo
				? {
						actionLabel: "בטל",
						onAction: () => undoLastScheduleChange(),
					}
				: {}
		);
	}

	try {
		const res = await saveSchedulePrefs(nextPrefs);
		if (res?.schedule) {
			state.data.schedule = res.schedule;
		}
		if (onSuccess) onSuccess(res?.schedule);
	} catch (err) {
		state.data.schedule.prefs = prevPrefs;
		if (recordUndo && state.schedUndoStack.length > 0) {
			state.schedUndoStack = state.schedUndoStack.slice(0, -1);
		}
		if (err instanceof ApiError && err.status === 401) {
			state.isAuthenticatedSession = false;
			state.sessionCookieEnsured = false;
			await clearToken();
			showLoginView(err.message);
			return;
		}
		showToast(err.message || "שמירת השינוי במערכת נכשלה");
	} finally {
		state.schedSaveBusy = false;
		renderCurrentView();
	}
}

function undoLastScheduleChange() {
	if (!state.schedUndoStack || state.schedUndoStack.length === 0) return;
	const prevPrefs = state.schedUndoStack[state.schedUndoStack.length - 1];
	state.schedUndoStack = state.schedUndoStack.slice(0, -1);
	applySchedulePrefsUpdate(
		(target) => {
			target.selectedGroups = prevPrefs.selectedGroups;
			target.hiddenCourses = prevPrefs.hiddenCourses;
			target.manualCourses = prevPrefs.manualCourses;
		},
		{toastMsg: "השינוי בוטל", recordUndo: false, allowUndoToast: false}
	);
}

function triggerInlineScheduleSearch(query) {
	state.schedInlineSearchQuery = query;
	state.schedInlineSearchError = null;
	state.schedInlineSearchOpen = true;
	if (state.schedInlineSearchTimer !== null) {
		clearTimeout(state.schedInlineSearchTimer);
		state.schedInlineSearchTimer = null;
	}
	if (query.trim().length < 2) {
		state.schedInlineSearchResults = [];
		state.schedInlineSearchBusy = false;
		updateInlineSearchDom(state);
		return;
	}
	state.schedInlineSearchBusy = true;
	updateInlineSearchDom(state);
	state.schedInlineSearchTimer = setTimeout(async () => {
		state.schedInlineSearchTimer = null;
		const reqQuery = query.trim();
		try {
			const res = await searchScheduleCatalog(reqQuery);
			if (state.schedInlineSearchQuery.trim() !== reqQuery) return;
			state.schedInlineSearchResults = Array.isArray(res?.results) ? res.results : [];
		} catch (err) {
			if (state.schedInlineSearchQuery.trim() !== reqQuery) return;
			state.schedInlineSearchError = err.message || "החיפוש נכשל";
			state.schedInlineSearchResults = [];
		} finally {
			if (state.schedInlineSearchQuery.trim() === reqQuery) {
				state.schedInlineSearchBusy = false;
				updateInlineSearchDom(state);
			}
		}
	}, 220);
}

function triggerScheduleCatalogSearch(query) {
	state.schedSearchQuery = query;
	state.schedSearchError = null;
	if (state.schedSearchTimer !== null) {
		clearTimeout(state.schedSearchTimer);
		state.schedSearchTimer = null;
	}
	if (query.trim().length < 2) {
		state.schedSearchResults = [];
		state.schedSearchBusy = false;
		updateScheduleSearchResultsDom(state);
		return;
	}
	state.schedSearchBusy = true;
	updateScheduleSearchResultsDom(state);
	state.schedSearchTimer = setTimeout(async () => {
		state.schedSearchTimer = null;
		const reqQuery = query.trim();
		try {
			const res = await searchScheduleCatalog(reqQuery);
			if (state.schedSearchQuery.trim() !== reqQuery) return;
			state.schedSearchResults = Array.isArray(res?.results) ? res.results : [];
		} catch (err) {
			if (state.schedSearchQuery.trim() !== reqQuery) return;
			state.schedSearchError = err.message || "החיפוש נכשל";
			state.schedSearchResults = [];
		} finally {
			if (state.schedSearchQuery.trim() === reqQuery) {
				state.schedSearchBusy = false;
				updateScheduleSearchResultsDom(state);
			}
		}
	}, 240);
}

function downloadScheduleIcs() {
	const events = state._scheduleEvents ?? [];
	const sched = state.data?.schedule ?? null;
	if (!sched || events.length === 0) return;
	const icsContent = generateScheduleIcs(sched, events);
	const blob = new Blob([icsContent], {type: "text/calendar;charset=utf-8"});
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = `technion-schedule-${sched.peryr || "current"}-${sched.perid || "term"}.ics`;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	showToast("קובץ iCalendar ירד בהצלחה");
}

async function handleRequestGradesSync() {
	if (state.gradesSyncBusy) return;
	state.gradesSyncBusy = true;
	renderCurrentView();
	try {
		const res = await requestGradesSync();
		if (res?.gradesSyncRequest) {
			if (!state.data) state.data = {assignments: [], courses: [], grades: []};
			state.data.gradesSyncRequest = res.gradesSyncRequest;
		}
		showToast("בקשת משיכת ציונים נשלחה — התוסף בכרום ימשוך ויעדכן בסנכרון הבא");
	} catch (err) {
		if (err instanceof ApiError && err.status === 401) {
			state.isAuthenticatedSession = false;
			state.sessionCookieEnsured = false;
			await clearToken();
			showLoginView(err.message);
			return;
		}
		showToast(err.message || "שליחת בקשת משיכת הציונים נכשלה");
	} finally {
		state.gradesSyncBusy = false;
		renderCurrentView();
	}
}

function promptSwUpdate(reg) {
	if (state.swWaitingReg === reg) return;
	state.swWaitingReg = reg;
	showToast("גרסה חדשה זמינה", {
		actionLabel: "רענן",
		duration: 0,
		onAction: () => {
			reg.waiting?.postMessage({type: "SKIP_WAITING"});
		},
	});
}

async function completeLoginWithToken(token, {successToast = null} = {}) {
	const clean = token.trim();
	const {data, fromCache, cachedAt} = await fetchDashboard(clean);
	await setToken(clean);
	const cookieOk = await establishSessionCookie(clean);
	requestPersistentStorage();

	state.isAuthenticatedSession = true;
	state.sessionCookieEnsured = cookieOk;
	state.data = data;
	state.fromCache = fromCache;
	state.cachedAt = cachedAt;
	state.lastFetchAt = Date.now();
	showAppShell();
	setActiveView(state.view, {pushHash: false});
	if (state.pendingFocusUid) {
		const targetUid = state.pendingFocusUid;
		state.pendingFocusUid = null;
		focusAssignmentByUid(targetUid);
	}
	if (successToast) {
		showToast(successToast);
	}
}

export function extractTokenFromQr(rawText) {
	const text = (rawText || "").trim();
	if (!text) return null;
	if (/^https?:\/\//i.test(text)) {
		try {
			const parsed = new URL(text);
			const hashMatch = /(?:^|#|&)pair=([^&]+)/.exec(parsed.hash);
			if (hashMatch) {
				const decoded = decodeURIComponent(hashMatch[1]).trim();
				if (decoded.length > 0) return decoded;
			}
			const qPair = parsed.searchParams.get("pair")?.trim();
			if (qPair) return qPair;
			const qTok = parsed.searchParams.get("token")?.trim();
			if (qTok) return qTok;
			return null;
		} catch {
			return null;
		}
	}
	if (!/\s/.test(text) && text.length >= 8) {
		return text;
	}
	return null;
}

function ensureJsQr() {
	if (typeof window.jsQR === "function") {
		return Promise.resolve(window.jsQR);
	}
	if (state.jsQrPromise) {
		return state.jsQrPromise;
	}
	state.jsQrPromise = new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = "/js/vendor/jsqr.js";
		script.async = true;
		script.onload = () => {
			if (typeof window.jsQR === "function") resolve(window.jsQR);
			else reject(new Error("jsQR failed to initialize"));
		};
		script.onerror = () => reject(new Error("Failed to load QR decoder"));
		document.head.appendChild(script);
	});
	return state.jsQrPromise;
}

function setQrStatus(message, isError = false) {
	const el = document.getElementById("qr-status");
	if (!el) return;
	el.textContent = message;
	el.classList.toggle("err", isError);
}

function stopQrScanner() {
	if (state.qrRafId !== null) {
		cancelAnimationFrame(state.qrRafId);
		state.qrRafId = null;
	}
	if (state.qrStream) {
		for (const track of state.qrStream.getTracks()) {
			try {
				track.stop();
			} catch {}
		}
		state.qrStream = null;
	}
	const video = document.getElementById("qr-video");
	if (video) {
		video.srcObject = null;
	}
	state.qrModalOpen = false;
	const modal = document.getElementById("qr-modal");
	if (modal) modal.hidden = true;
}

async function handleDecodedQrText(rawText) {
	const token = extractTokenFromQr(rawText);
	if (!token) {
		setQrStatus("קוד ה־QR אינו מכיל טוקן תקין של TechniOne", true);
		return false;
	}
	stopQrScanner();
	const tokenInput = document.getElementById("token-input");
	const errEl = document.getElementById("login-error");
	const submitBtn = document.getElementById("login-submit");
	const submitLabel = document.getElementById("login-submit-label");
	if (tokenInput) tokenInput.value = token;
	if (errEl) errEl.hidden = true;
	if (submitBtn) submitBtn.disabled = true;
	if (submitLabel) submitLabel.textContent = "מחבר מכשיר...";
	try {
		await completeLoginWithToken(token, {successToast: "המכשיר חובר בהצלחה באמצעות QR!"});
		if (tokenInput) tokenInput.value = "";
		return true;
	} catch (err) {
		if (errEl) {
			errEl.textContent = err.message || "החיבור נכשל";
			errEl.hidden = false;
		}
		return false;
	} finally {
		if (submitBtn) submitBtn.disabled = false;
		if (submitLabel) submitLabel.textContent = "התחברות וסנכרון";
	}
}

async function startQrScanner() {
	const modal = document.getElementById("qr-modal");
	const video = document.getElementById("qr-video");
	if (!modal || !video) return;

	state.qrModalOpen = true;
	modal.hidden = false;
	setQrStatus("מפעיל מצלמה...");

	if (!navigator.mediaDevices?.getUserMedia) {
		setQrStatus("המצלמה אינה זמינה בדפדפן זה — בחרו תמונת QR מהגלריה", true);
		return;
	}

	let stream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({
			video: {facingMode: {ideal: "environment"}},
			audio: false,
		});
	} catch {
		if (state.qrModalOpen) {
			setQrStatus("לא ניתן לגשת למצלמה — בחרו תמונת QR מהגלריה למטה", true);
		}
		return;
	}

	if (!state.qrModalOpen) {
		for (const t of stream.getTracks()) t.stop();
		return;
	}

	state.qrStream = stream;
	video.srcObject = stream;
	try {
		await video.play();
	} catch {}

	setQrStatus("כוונו את המצלמה לקוד ה־QR בהגדרות התוסף");

	let detector = null;
	if ("BarcodeDetector" in window) {
		try {
			detector = new window.BarcodeDetector({formats: ["qr_code"]});
		} catch {
			detector = null;
		}
	}

	const canvas = document.createElement("canvas");
	const ctx2d = canvas.getContext("2d", {willReadFrequently: true});
	let decodingFrame = false;

	const tick = async (ts) => {
		if (!state.qrModalOpen) return;
		if (!decodingFrame && ts - state.qrLastScanAt >= 150 && video.readyState >= 2 && video.videoWidth > 0) {
			state.qrLastScanAt = ts;
			decodingFrame = true;
			try {
				let decoded = null;
				if (detector) {
					try {
						const codes = await detector.detect(video);
						decoded = codes?.[0]?.rawValue || null;
					} catch {
						detector = null;
					}
				}
				if (!detector && ctx2d) {
					const jsQR = await ensureJsQr();
					const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
					const w = Math.max(1, Math.round(video.videoWidth * scale));
					const h = Math.max(1, Math.round(video.videoHeight * scale));
					canvas.width = w;
					canvas.height = h;
					ctx2d.drawImage(video, 0, 0, w, h);
					const imgData = ctx2d.getImageData(0, 0, w, h);
					const res = jsQR(imgData.data, w, h, {inversionAttempts: "dontInvert"});
					decoded = res?.data || null;
				}
				if (decoded && state.qrModalOpen) {
					const ok = await handleDecodedQrText(decoded);
					if (ok) return;
				}
			} catch {
				// Ignore transient frame decode errors
			} finally {
				decodingFrame = false;
			}
		}
		if (state.qrModalOpen) {
			state.qrRafId = requestAnimationFrame(tick);
		}
	};

	state.qrRafId = requestAnimationFrame(tick);
}

async function handleQrImageFile(file) {
	if (!file) return;
	setQrStatus("סורק תמונה...");
	try {
		let source = null;
		let cleanup = () => {};
		if (typeof createImageBitmap === "function") {
			source = await createImageBitmap(file);
			cleanup = () => source.close?.();
		} else {
			const objUrl = URL.createObjectURL(file);
			source = await new Promise((resolve, reject) => {
				const img = new Image();
				img.onload = () => resolve(img);
				img.onerror = reject;
				img.src = objUrl;
			});
			cleanup = () => URL.revokeObjectURL(objUrl);
		}

		try {
			const srcW = source.width || source.naturalWidth;
			const srcH = source.height || source.naturalHeight;
			const scale = Math.min(1, 1024 / Math.max(srcW, srcH));
			const w = Math.max(1, Math.round(srcW * scale));
			const h = Math.max(1, Math.round(srcH * scale));
			const canvas = document.createElement("canvas");
			canvas.width = w;
			canvas.height = h;
			const ctx2d = canvas.getContext("2d", {willReadFrequently: true});
			ctx2d.drawImage(source, 0, 0, w, h);

			let decoded = null;
			if ("BarcodeDetector" in window) {
				try {
					const detector = new window.BarcodeDetector({formats: ["qr_code"]});
					const codes = await detector.detect(canvas);
					decoded = codes?.[0]?.rawValue || null;
				} catch {}
			}
			if (!decoded) {
				const jsQR = await ensureJsQr();
				const imgData = ctx2d.getImageData(0, 0, w, h);
				const res = jsQR(imgData.data, w, h, {inversionAttempts: "attemptBoth"});
				decoded = res?.data || null;
			}
			if (!decoded) {
				setQrStatus("לא זוהה קוד QR בתמונה שנבחרה", true);
				return;
			}
			await handleDecodedQrText(decoded);
		} finally {
			cleanup();
		}
	} catch {
		setQrStatus("לא ניתן לקרוא את קובץ התמונה", true);
	}
}

function handleAssignmentCardAction(actionEl) {
	const uid = actionEl.dataset.uid;
	const action = actionEl.dataset.action;
	const item = state.data?.assignments?.find((a) => a.uid === uid);
	if (!item) return;

	if (action === "toggle-done") {
		applyOptimisticAction(uid, item.done ? "undone" : "done");
	} else if (action === "toggle-pin") {
		applyOptimisticAction(uid, item.pinned ? "unpin" : "pin");
	} else if (action === "toggle-expand") {
		if (state.expandedUids.has(uid)) state.expandedUids.delete(uid);
		else state.expandedUids.add(uid);
		renderCurrentView();
	}
}

function bindEvents() {
	// Login form
	const tokenInput = document.getElementById("token-input");
	const toggleVisBtn = document.getElementById("toggle-token-vis");
	toggleVisBtn.innerHTML = ICONS.eye;
	toggleVisBtn.addEventListener("click", () => {
		const isHidden = tokenInput.type === "password";
		tokenInput.type = isHidden ? "text" : "password";
		toggleVisBtn.innerHTML = isHidden ? ICONS.eyeOff : ICONS.eye;
	});

	document.getElementById("login-form").addEventListener("submit", async (e) => {
		e.preventDefault();
		const token = tokenInput.value.trim();
		const errEl = document.getElementById("login-error");
		const submitBtn = document.getElementById("login-submit");
		const submitLabel = document.getElementById("login-submit-label");

		if (!token) {
			errEl.textContent = "נא להזין טוקן סנכרון";
			errEl.hidden = false;
			return;
		}

		errEl.hidden = true;
		submitBtn.disabled = true;
		submitLabel.textContent = "מאמת טוקן...";

		try {
			await completeLoginWithToken(token);
			tokenInput.value = "";
		} catch (err) {
			errEl.textContent = err.message || "התחברות נכשלה";
			errEl.hidden = false;
		} finally {
			submitBtn.disabled = false;
			submitLabel.textContent = "התחברות וסנכרון";
		}
	});

	// QR Scanner events
	document.getElementById("open-qr-scan-btn")?.addEventListener("click", () => startQrScanner());
	document.getElementById("qr-close-btn")?.addEventListener("click", () => stopQrScanner());
	document.getElementById("qr-modal")?.addEventListener("click", (e) => {
		if (e.target.id === "qr-modal") stopQrScanner();
	});
	document.getElementById("qr-pick-image-btn")?.addEventListener("click", () => {
		document.getElementById("qr-file-input")?.click();
	});
	document.getElementById("qr-file-input")?.addEventListener("change", (e) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (file) handleQrImageFile(file);
	});

	// Navigation buttons
	document.querySelectorAll("[data-nav]").forEach((btn) => {
		btn.addEventListener("click", () => setActiveView(btn.dataset.nav));
	});

	// Refresh buttons
	for (const id of ["desktop-refresh-btn", "mobile-refresh-btn", "error-retry-btn"]) {
		document.getElementById(id)?.addEventListener("click", () => refreshDashboard({manual: true}));
	}

	// Assignments view events
	const assignView = document.getElementById("view-assignments");
	assignView.addEventListener("click", (e) => {
		const tabBtn = e.target.closest("[data-assign-tab]");
		if (tabBtn) {
			state.assignTab = tabBtn.dataset.assignTab;
			renderAssignmentsContent(state);
			return;
		}
		const chipBtn = e.target.closest("[data-sys-filter]");
		if (chipBtn) {
			state.sysFilter = chipBtn.dataset.sysFilter;
			renderAssignmentsContent(state);
			return;
		}
		if (e.target.closest("#assignments-search-clear")) {
			state.searchQuery = "";
			renderAssignmentsContent(state);
			document.getElementById("assignments-search")?.focus();
			return;
		}
		if (e.target.closest("#toggle-overview-moedb")) {
			state.overviewShowMoedB = !state.overviewShowMoedB;
			renderAssignmentsContent(state);
			return;
		}
		const jumpExamBtn = e.target.closest("[data-jump-exam-date]");
		if (jumpExamBtn) {
			focusExamOnCalendar(jumpExamBtn.dataset.jumpExamUid || null, jumpExamBtn.dataset.jumpExamDate);
			return;
		}
		const navBtn = e.target.closest("[data-nav]");
		if (navBtn) {
			setActiveView(navBtn.dataset.nav);
			return;
		}
		if (e.target.closest("#reset-filters-btn")) {
			state.sysFilter = "all";
			state.courseFilter = "";
			state.searchQuery = "";
			renderAssignmentsContent(state);
			return;
		}
		const actionEl = e.target.closest("[data-action]");
		if (actionEl) {
			handleAssignmentCardAction(actionEl);
		}
	});

	assignView.addEventListener("input", (e) => {
		if (e.target.id === "assignments-search") {
			state.searchQuery = e.target.value;
			renderAssignmentsContent(state);
		}
	});

	assignView.addEventListener("change", (e) => {
		if (e.target.id === "assignments-course-filter") {
			state.courseFilter = e.target.value;
			renderAssignmentsContent(state);
		}
	});

	// Schedule view events
	const schedView = document.getElementById("view-schedule");
	bindScheduleHoverPreviews(schedView);

	schedView.addEventListener("click", (e) => {
		if (e.target.closest("#sched-refresh-btn") || e.target.closest("#sched-empty-refresh-btn")) {
			handleRefreshSchedule();
			return;
		}
		if (e.target.closest("#sched-export-ics-btn")) {
			downloadScheduleIcs();
			return;
		}
		if (e.target.closest("#sched-undo-btn") || e.target.closest("#sched-undo-toolbar-btn")) {
			undoLastScheduleChange();
			return;
		}
		if (e.target.closest("#sched-save-preset-btn")) {
			const sched = state.data?.schedule;
			if (!sched) return;
			const currentList = state.schedPresets ?? [];
			if (currentList.length >= 5) {
				showToast("אפשר לשמור עד 5 גרסאות — מחקו אחת קודם");
				return;
			}
			const defaultName = `גרסה ${currentList.length + 1}`;
			const rawName = window.prompt("שם לגרסת המערכת (לדוגמה: ראשי, בלי חמישי):", defaultName);
			if (rawName === null) return;
			const name = rawName.trim().slice(0, 28) || defaultName;
			const preset = {
				id: `p_${Date.now()}`,
				name,
				prefs: getCurrentSchedulePrefsClone(),
			};
			const nextList = [...currentList, preset];
			state.schedPresets = nextList;
			saveSchedulePresets(sched.peryr, sched.perid, nextList);
			showToast(`הגרסה "${name}" נשמרה`);
			renderScheduleView(state);
			return;
		}
		const loadPresetBtn = e.target.closest("[data-sched-load-preset]");
		if (loadPresetBtn) {
			const pid = loadPresetBtn.dataset.schedLoadPreset;
			const preset = (state.schedPresets ?? []).find((p) => p.id === pid);
			if (!preset?.prefs) return;
			applySchedulePrefsUpdate(
				(prefs) => {
					prefs.selectedGroups = {};
					for (const [k, v] of Object.entries(preset.prefs.selectedGroups ?? {})) {
						const slotCopy = {};
						for (const [sk, sv] of Object.entries(v || {})) {
							slotCopy[sk] = Array.isArray(sv) ? [...sv] : sv;
						}
						prefs.selectedGroups[k] = slotCopy;
					}
					prefs.hiddenCourses = [...(preset.prefs.hiddenCourses ?? [])];
					prefs.manualCourses = [...(preset.prefs.manualCourses ?? [])];
				},
				{toastMsg: `נטענה הגרסה "${preset.name}"`}
			);
			return;
		}
		const delPresetBtn = e.target.closest("[data-sched-del-preset]");
		if (delPresetBtn) {
			const sched = state.data?.schedule;
			if (!sched) return;
			const pid = delPresetBtn.dataset.schedDelPreset;
			const nextList = (state.schedPresets ?? []).filter((p) => p.id !== pid);
			state.schedPresets = nextList;
			saveSchedulePresets(sched.peryr, sched.perid, nextList);
			renderScheduleView(state);
			return;
		}
		if (e.target.closest("#sched-auto-solve-btn")) {
			applySchedulePrefsUpdate(
				(prefs) => {
					prefs.selectedGroups = {};
				},
				{toastMsg: "המערכת סודרה מחדש אוטומטית"}
			);
			return;
		}
		if (e.target.closest("#sched-add-course-btn") || e.target.closest("#sched-empty-add-btn")) {
			state.schedAddModalOpen = true;
			state.schedSearchError = null;
			renderScheduleView(state);
			setTimeout(() => document.getElementById("sched-add-search-input")?.focus(), 20);
			return;
		}
		if (e.target.closest("#sched-add-close") || e.target.id === "sched-add-backdrop") {
			state.schedAddModalOpen = false;
			renderScheduleView(state);
			return;
		}
		if (e.target.closest("#sched-detail-close") || e.target.id === "sched-detail-backdrop") {
			state.schedDetailCourseNum = null;
			renderScheduleView(state);
			return;
		}
		if (e.target.closest("#sched-switcher-close")) {
			state.schedActiveCourseNum = null;
			state.schedActiveSlotKey = null;
			state.schedAltFreeOnly = false;
			state.schedAltDayFilter = null;
			renderScheduleView(state);
			return;
		}
		if (e.target.closest("#sched-inline-search-clear")) {
			state.schedInlineSearchQuery = "";
			state.schedInlineSearchResults = [];
			state.schedInlineSearchOpen = false;
			state.schedInlineSearchError = null;
			const inp = document.getElementById("sched-inline-search");
			if (inp) {
				inp.value = "";
				inp.focus();
			}
			updateInlineSearchDom(state);
			return;
		}
		if (e.target.closest("#sched-mobile-toggle-grid")) {
			state.schedMobileShowGrid = !state.schedMobileShowGrid;
			renderScheduleView(state);
			return;
		}
		const mobileDayBtn = e.target.closest("[data-sched-mobile-day]");
		if (mobileDayBtn) {
			state.schedMobileDay = Number(mobileDayBtn.dataset.schedMobileDay);
			state.schedMobileShowGrid = false;
			renderScheduleView(state);
			return;
		}
		const openInfoBtn = e.target.closest("[data-sched-open-info]");
		if (openInfoBtn) {
			state.schedDetailCourseNum = openInfoBtn.dataset.schedOpenInfo;
			renderScheduleView(state);
			return;
		}
		const pickBlockBtn = e.target.closest("[data-sched-pick-block]");
		if (pickBlockBtn) {
			const [cNum, sKey] = pickBlockBtn.dataset.schedPickBlock.split("|");
			if (pickBlockBtn.dataset.schedCloseInfo === "1") {
				state.schedDetailCourseNum = null;
			}
			const isSame =
				state.schedActiveCourseNum === cNum &&
				(sKey ? state.schedActiveSlotKey === sKey : true) &&
				pickBlockBtn.dataset.schedCloseInfo !== "1";
			if (isSame) {
				state.schedActiveCourseNum = null;
				state.schedActiveSlotKey = null;
			} else {
				state.schedActiveCourseNum = cNum;
				state.schedActiveSlotKey = sKey || null;
			}
			state.schedAltFreeOnly = false;
			state.schedAltDayFilter = null;
			renderScheduleView(state);
			if (!isSame && window.innerWidth <= 1120 && window.innerWidth > 760) {
				requestAnimationFrame(() => {
					document.querySelector(".sched-switcher-bar")?.scrollIntoView({behavior: "smooth", block: "nearest"});
				});
			}
			return;
		}
		const moedBtn = e.target.closest("[data-sched-exam-moed]");
		if (moedBtn) {
			state.schedExamMoed = moedBtn.dataset.schedExamMoed === "B" ? "B" : "A";
			renderScheduleView(state);
			return;
		}
		const multiModeBtn = e.target.closest("[data-sched-multi-mode]");
		if (multiModeBtn) {
			state.schedMultiMode = multiModeBtn.dataset.schedMultiMode === "1";
			renderScheduleView(state);
			return;
		}
		const toggleGroupBtn = e.target.closest("[data-sched-toggle-group]");
		if (toggleGroupBtn) {
			const [cNum, sKey, rawEvId] = toggleGroupBtn.dataset.schedToggleGroup.split("|");
			const evId = Number(rawEvId);
			state.schedActiveCourseNum = cNum;
			state.schedActiveSlotKey = sKey;
			let outcome = null;
			applySchedulePrefsUpdate(
				(prefs) => {
					outcome = toggleGroupInSlotPrefs(prefs, cNum, sKey, evId);
				},
				{toastMsg: null}
			);
			if (outcome?.action === "added") {
				showToast(`הוספת את ${sKey} ${evId} במקביל (${outcome.ids.join(" + ")})`, {
					actionLabel: "בטל",
					onAction: () => undoLastScheduleChange(),
				});
			} else if (outcome?.action === "removed") {
				showToast(`הסרת את ${sKey} ${evId}`, {
					actionLabel: "בטל",
					onAction: () => undoLastScheduleChange(),
				});
			} else if (outcome?.action === "limit") {
				showToast("אפשר להציג עד 10 קבוצות במקביל");
			}
			return;
		}
		const selectSlotBtn = e.target.closest("[data-sched-select-slot]");
		if (selectSlotBtn) {
			const [cNum, sKey] = selectSlotBtn.dataset.schedSelectSlot.split("|");
			state.schedActiveCourseNum = cNum;
			state.schedActiveSlotKey = sKey;
			state.schedAltFreeOnly = false;
			state.schedAltDayFilter = null;
			renderScheduleView(state);
			return;
		}
		const altFreeBtn = e.target.closest("[data-sched-alt-free]");
		if (altFreeBtn) {
			state.schedAltFreeOnly = altFreeBtn.dataset.schedAltFree === "1";
			renderScheduleView(state);
			return;
		}
		const altDayBtn = e.target.closest("[data-sched-alt-day]");
		if (altDayBtn) {
			const raw = altDayBtn.dataset.schedAltDay;
			state.schedAltDayFilter = raw === "" ? null : Number(raw);
			renderScheduleView(state);
			return;
		}
		if (e.target.closest("[data-sched-reset-alt-filters]")) {
			state.schedAltFreeOnly = false;
			state.schedAltDayFilter = null;
			renderScheduleView(state);
			return;
		}
		const cycleBtn = e.target.closest("[data-sched-cycle-group]");
		if (cycleBtn) {
			const delta = Number(cycleBtn.dataset.schedCycleGroup);
			const list = state._scheduleActiveFilteredUnits ?? [];
			const cNum = state._scheduleActiveCourseNum;
			const sKey = state._scheduleActiveSlotKey;
			if (!cNum || !sKey || list.length === 0) return;
			const curIdx = list.findIndex((x) => x.isSelected);
			const nextIdx = curIdx === -1 ? 0 : (curIdx + delta + list.length) % list.length;
			const targetUnit = list[nextIdx]?.unit;
			if (!targetUnit) return;
			applySchedulePrefsUpdate(
				(prefs) => {
					if (!prefs.selectedGroups[cNum]) prefs.selectedGroups[cNum] = {};
					prefs.selectedGroups[cNum][sKey] = targetUnit.eventId;
				},
				{toastMsg: `${sKey} ${targetUnit.eventId}`}
			);
			return;
		}
		const pickGroupBtn = e.target.closest("[data-sched-pick-group]");
		if (pickGroupBtn) {
			const cNum = pickGroupBtn.dataset.schedPickGroup;
			const sKey = pickGroupBtn.dataset.schedPickSlot;
			const evId = Number(pickGroupBtn.dataset.schedPickEvent);
			state.schedActiveCourseNum = cNum;
			state.schedActiveSlotKey = sKey;

			const curPrefVal = state.data?.schedule?.prefs?.selectedGroups?.[cNum]?.[sKey];
			const wantsToggle =
				e.ctrlKey ||
				e.metaKey ||
				e.shiftKey ||
				state.schedMultiMode ||
				(Array.isArray(curPrefVal) && curPrefVal.length > 1);

			if (wantsToggle) {
				let outcome = null;
				applySchedulePrefsUpdate(
					(prefs) => {
						outcome = toggleGroupInSlotPrefs(prefs, cNum, sKey, evId);
					},
					{toastMsg: null}
				);
				if (outcome?.action === "added") {
					showToast(`הוספת את ${sKey} ${evId} במקביל (${outcome.ids.join(" + ")})`, {
						actionLabel: "בטל",
						onAction: () => undoLastScheduleChange(),
					});
				} else if (outcome?.action === "removed") {
					showToast(`הסרת את ${sKey} ${evId}`, {
						actionLabel: "בטל",
						onAction: () => undoLastScheduleChange(),
					});
				} else if (outcome?.action === "keep_one") {
					showToast("כדי להסתיר את הקבוצה היחידה לחצו על 'הסתר'");
				}
				return;
			}

			applySchedulePrefsUpdate(
				(prefs) => {
					if (!prefs.selectedGroups[cNum]) prefs.selectedGroups[cNum] = {};
					prefs.selectedGroups[cNum][sKey] = evId;
				},
				{toastMsg: `עברת ל־${sKey} ${evId}`}
			);
			return;
		}
		const hideSlotBtn = e.target.closest("[data-sched-hide-slot]");
		if (hideSlotBtn) {
			const [cNum, sKey] = hideSlotBtn.dataset.schedHideSlot.split("|");
			applySchedulePrefsUpdate(
				(prefs) => {
					if (!prefs.selectedGroups[cNum]) prefs.selectedGroups[cNum] = {};
					prefs.selectedGroups[cNum][sKey] = "hidden";
				},
				{toastMsg: `${sKey} הוסתר מהמערכת`}
			);
			return;
		}
		const restoreSlotBtn = e.target.closest("[data-sched-restore-slot]");
		if (restoreSlotBtn) {
			const [cNum, sKey] = restoreSlotBtn.dataset.schedRestoreSlot.split("|");
			applySchedulePrefsUpdate(
				(prefs) => {
					if (prefs.selectedGroups[cNum]) {
						delete prefs.selectedGroups[cNum][sKey];
						if (Object.keys(prefs.selectedGroups[cNum]).length === 0) {
							delete prefs.selectedGroups[cNum];
						}
					}
				},
				{toastMsg: `${sKey} שוחזר למערכת`}
			);
			return;
		}
		const hideCourseBtn = e.target.closest("[data-sched-hide-course]");
		if (hideCourseBtn) {
			const cNum = hideCourseBtn.dataset.schedHideCourse;
			if (state.schedActiveCourseNum === cNum) {
				state.schedActiveCourseNum = null;
				state.schedActiveSlotKey = null;
			}
			applySchedulePrefsUpdate(
				(prefs) => {
					if (!prefs.hiddenCourses.includes(cNum)) prefs.hiddenCourses.push(cNum);
				},
				{toastMsg: "הקורס הוסתר מהמערכת"}
			);
			return;
		}
		const showCourseBtn = e.target.closest("[data-sched-show-course]");
		if (showCourseBtn) {
			const cNum = showCourseBtn.dataset.schedShowCourse;
			applySchedulePrefsUpdate(
				(prefs) => {
					prefs.hiddenCourses = prefs.hiddenCourses.filter((x) => x !== cNum);
				},
				{toastMsg: "הקורס הוחזר למערכת"}
			);
			return;
		}
		const addManualBtn = e.target.closest("[data-sched-add-manual]");
		if (addManualBtn) {
			const cNum = addManualBtn.dataset.schedAddManual;
			state.schedInlineSearchOpen = false;
			state.schedInlineSearchQuery = "";
			state.schedInlineSearchResults = [];
			state.schedAddModalOpen = false;
			state.schedActiveCourseNum = cNum;
			state.schedActiveSlotKey = null;
			state.schedAltFreeOnly = false;
			state.schedAltDayFilter = null;
			applySchedulePrefsUpdate(
				(prefs) => {
					if (!prefs.manualCourses.includes(cNum)) prefs.manualCourses.push(cNum);
					prefs.hiddenCourses = prefs.hiddenCourses.filter((x) => x !== cNum);
				},
				{toastMsg: "הקורס נוסף — בחר קבוצה למעלה"}
			);
			return;
		}
		const removeManualBtn = e.target.closest("[data-sched-remove-manual]");
		if (removeManualBtn) {
			const cNum = removeManualBtn.dataset.schedRemoveManual;
			if (state.schedActiveCourseNum === cNum) {
				state.schedActiveCourseNum = null;
				state.schedActiveSlotKey = null;
			}
			applySchedulePrefsUpdate(
				(prefs) => {
					prefs.manualCourses = prefs.manualCourses.filter((x) => x !== cNum);
					prefs.hiddenCourses = prefs.hiddenCourses.filter((x) => x !== cNum);
					delete prefs.selectedGroups[cNum];
				},
				{toastMsg: "הקורס הוסר"}
			);
			return;
		}
		const gotoCourseBtn = e.target.closest("[data-sched-goto-course]");
		if (gotoCourseBtn) {
			state.schedDetailCourseNum = null;
			state.assignTab = "open";
			state.sysFilter = "all";
			state.courseFilter = gotoCourseBtn.dataset.schedGotoCourse;
			state.searchQuery = "";
			setActiveView("assignments");
			return;
		}
		const jumpExamBtn = e.target.closest("[data-jump-exam-date]");
		if (jumpExamBtn) {
			state.schedDetailCourseNum = null;
			focusExamOnCalendar(jumpExamBtn.dataset.jumpExamUid || null, jumpExamBtn.dataset.jumpExamDate);
			return;
		}
		// Clicking empty space on the timetable grid closes the Quick Group Bar cleanly
		if (e.target.closest(".sched-day-col") && !e.target.closest("button") && state.schedActiveCourseNum) {
			state.schedActiveCourseNum = null;
			state.schedActiveSlotKey = null;
			renderScheduleView(state);
			return;
		}
		if (!e.target.closest(".sched-inline-search-wrap") && state.schedInlineSearchOpen) {
			state.schedInlineSearchOpen = false;
			updateInlineSearchDom(state);
		}
	});

	schedView.addEventListener("input", (e) => {
		if (e.target.id === "sched-add-search-input") {
			triggerScheduleCatalogSearch(e.target.value);
		} else if (e.target.id === "sched-inline-search") {
			triggerInlineScheduleSearch(e.target.value);
		}
	});

	schedView.addEventListener("focusin", (e) => {
		if (e.target.id === "sched-inline-search" && (state.schedInlineSearchQuery || "").trim().length >= 2) {
			state.schedInlineSearchOpen = true;
			updateInlineSearchDom(state);
		}
	});

	// Calendar view events
	const calView = document.getElementById("view-calendar");
	const focusCalendarUid = (uid, dateKey) => {
		if (dateKey) setCalendarDateFocus(state, dateKey);
		state.calHighlightUid = uid;
		state.expandedUids.add(uid);
		renderCalendarView(state);
		requestAnimationFrame(() => {
			const card = calView.querySelector(`.assignment-card[data-uid="${CSS.escape(uid)}"], .cal-week-card[data-uid="${CSS.escape(uid)}"]`);
			card?.scrollIntoView({behavior: "smooth", block: "nearest"});
			setTimeout(() => {
				if (state.calHighlightUid === uid) {
					state.calHighlightUid = null;
					card?.classList.remove("is-highlight");
				}
			}, 1800);
		});
	};

	calView.addEventListener("click", (e) => {
		if (e.target.closest("#cal-prev-btn")) {
			stepCalendarPeriod(state, -1, getCalendarFilteredAssignments(state), Date.now(), getCalendarFilteredExams(state));
			state.calHighlightUid = null;
			state.calHighlightExamUid = null;
			renderCalendarView(state);
			return;
		}
		if (e.target.closest("#cal-next-btn")) {
			stepCalendarPeriod(state, 1, getCalendarFilteredAssignments(state), Date.now(), getCalendarFilteredExams(state));
			state.calHighlightUid = null;
			state.calHighlightExamUid = null;
			renderCalendarView(state);
			return;
		}
		if (e.target.closest("#cal-today-btn")) {
			jumpCalendarToToday(state);
			state.calHighlightUid = null;
			state.calHighlightExamUid = null;
			renderCalendarView(state);
			return;
		}
		const modeBtn = e.target.closest("[data-cal-mode]");
		if (modeBtn) {
			setCalendarMode(state, modeBtn.dataset.calMode);
			state.calHighlightUid = null;
			renderCalendarView(state);
			return;
		}
		const statusBtn = e.target.closest("[data-cal-status]");
		if (statusBtn) {
			state.calStatusFilter = statusBtn.dataset.calStatus;
			renderCalendarView(state);
			return;
		}
		const chipBtn = e.target.closest("[data-cal-sys]");
		if (chipBtn) {
			state.calSysFilter = chipBtn.dataset.calSys;
			renderCalendarView(state);
			return;
		}
		if (e.target.closest("#cal-search-clear")) {
			state.calSearchQuery = "";
			renderCalendarView(state);
			document.getElementById("cal-search")?.focus();
			return;
		}
		if (e.target.closest("#cal-reset-filters-btn")) {
			state.calStatusFilter = "all";
			state.calSysFilter = "all";
			state.calCourseFilter = "";
			state.calSearchQuery = "";
			renderCalendarView(state);
			return;
		}
		const stepDayBtn = e.target.closest("[data-cal-step-day]");
		if (stepDayBtn) {
			const delta = Number(stepDayBtn.dataset.calStepDay);
			const nextKey = addDaysToKey(state.calSelectedDateKey, delta);
			if (nextKey) {
				setCalendarDateFocus(state, nextKey);
				state.calHighlightUid = null;
				renderCalendarView(state);
			}
			return;
		}
		const jumpExamBtn = e.target.closest("[data-jump-exam-date]");
		if (jumpExamBtn) {
			focusExamOnCalendar(jumpExamBtn.dataset.jumpExamUid || null, jumpExamBtn.dataset.jumpExamDate);
			return;
		}
		const jumpBtn = e.target.closest("[data-cal-jump-date]");
		if (jumpBtn) {
			setCalendarDateFocus(state, jumpBtn.dataset.calJumpDate);
			state.calHighlightUid = null;
			renderCalendarView(state);
			if (window.innerWidth <= 1040) {
				requestAnimationFrame(() => {
					calView.querySelector(".cal-day-panel")?.scrollIntoView({behavior: "smooth", block: "nearest"});
				});
			}
			return;
		}
		const actionEl = e.target.closest("[data-action]");
		if (actionEl) {
			handleAssignmentCardAction(actionEl);
			return;
		}
		if (e.target.closest("a[href]")) {
			return;
		}
		const pillEl = e.target.closest("[data-cal-uid]");
		if (pillEl) {
			focusCalendarUid(pillEl.dataset.calUid, pillEl.dataset.calDate);
			return;
		}
		const dateEl = e.target.closest("[data-cal-date]");
		if (dateEl) {
			setCalendarDateFocus(state, dateEl.dataset.calDate);
			state.calHighlightUid = null;
			renderCalendarView(state);
		}
	});

	calView.addEventListener("keydown", (e) => {
		if (e.key !== "Enter" && e.key !== " ") return;
		const dateCell = e.target.closest?.(".cal-day-cell[data-cal-date]");
		if (!dateCell || e.target !== dateCell) return;
		e.preventDefault();
		setCalendarDateFocus(state, dateCell.dataset.calDate);
		state.calHighlightUid = null;
		renderCalendarView(state);
	});

	calView.addEventListener("input", (e) => {
		if (e.target.id === "cal-search") {
			state.calSearchQuery = e.target.value;
			renderCalendarView(state);
		}
	});

	calView.addEventListener("change", (e) => {
		if (e.target.id === "cal-course-filter") {
			state.calCourseFilter = e.target.value;
			renderCalendarView(state);
		}
	});

	calView.addEventListener(
		"toggle",
		(e) => {
			if (e.target?.classList?.contains("cal-undated-details")) {
				state.calUndatedOpen = e.target.open;
			}
		},
		true
	);

	// Grades view events
	const gradesView = document.getElementById("view-grades");
	gradesView.addEventListener("click", (e) => {
		if (e.target.closest('[data-action="request-grades-sync"]')) {
			handleRequestGradesSync();
			return;
		}
		const scopeBtn = e.target.closest("[data-grades-scope]");
		if (scopeBtn) {
			state.gradesScope = scopeBtn.dataset.gradesScope;
			renderCurrentView();
			return;
		}
		if (e.target.closest("#reset-grade-selection")) {
			state.selectedCourseOverrides.clear();
			renderCurrentView();
		}
	});

	gradesView.addEventListener("change", (e) => {
		const id = e.target.dataset?.gradeSelect;
		if (id) {
			state.selectedCourseOverrides.set(id, e.target.checked);
			renderCurrentView();
		}
	});

	// Status / Settings view events
	const statusView = document.getElementById("view-status");
	statusView.addEventListener("click", async (e) => {
		const themeBtn = e.target.closest("[data-theme-pref]");
		if (themeBtn) {
			setThemePref(themeBtn.dataset.themePref);
			renderCurrentView();
			return;
		}
		if (e.target.closest("#status-refresh-btn")) {
			refreshDashboard({manual: true});
			return;
		}
		if (e.target.closest("#status-exams-refresh-btn")) {
			handleRefreshExams();
			return;
		}
		if (e.target.closest("#status-schedule-refresh-btn")) {
			handleRefreshSchedule();
			return;
		}
		if (e.target.closest('[data-action="request-grades-sync"]')) {
			handleRequestGradesSync();
			return;
		}
		if (e.target.closest("#install-pwa-btn") && state.deferredInstallPrompt) {
			const promptEvt = state.deferredInstallPrompt;
			state.deferredInstallPrompt = null;
			promptEvt.prompt();
			await promptEvt.userChoice.catch(() => {});
			renderCurrentView();
			return;
		}
		if (e.target.closest("#push-enable-btn")) {
			handleEnablePush();
			return;
		}
		if (e.target.closest("#push-disable-btn")) {
			handleDisablePush();
			return;
		}
		if (e.target.closest("#push-test-btn")) {
			handleTestPush();
			return;
		}
		if (e.target.closest("#wipe-cloud-data-btn")) {
			const confirmed = window.confirm(
				"האם למחוק לצמיתות את כל הנתונים השמורים בשרת TechniOne Cloud (מטלות, ציונים, קורסים, בחינות, מערכת שעות, אסימון מודל מוצפן והתראות Push)? פעולה זו אינה ניתנת לביטול."
			);
			if (!confirmed) return;
			try {
				await wipeCloudData();
				if (navigator.serviceWorker?.controller) {
					navigator.serviceWorker.controller.postMessage({type: "CLEAR_API_CACHE"});
				}
				state.pushStatus = state.pushStatus
					? {...state.pushStatus, subscriptionCount: 0}
					: null;
				state.pushDeviceSubscribed = false;
				state.pushDeviceEndpoint = null;
				showToast("כל הנתונים נמחקו בהצלחה מהענן");
				await refreshDashboard({manual: true});
			} catch (err) {
				showToast(err.message || "מחיקת הנתונים מהענן נכשלה");
			}
			return;
		}
		if (e.target.closest("#logout-btn")) {
			await logoutSession();
			await clearToken();
			if (state.cacheRetryTimer !== null) {
				clearTimeout(state.cacheRetryTimer);
				state.cacheRetryTimer = null;
			}
			state.isAuthenticatedSession = false;
			state.sessionCookieEnsured = false;
			state.data = null;
			state.pushStatus = null;
			state.pushDeviceSubscribed = false;
			state.pushDeviceEndpoint = null;
			state.pushFeedback = null;
			state.selectedCourseOverrides.clear();
			state.expandedUids.clear();
			state.calHighlightUid = null;
			state.calHighlightExamUid = null;
			state.calUndatedOpen = false;
			state.overviewShowMoedB = false;
			state.examsRefreshBusy = false;
			state.schedRefreshBusy = false;
			state.schedActiveCourseNum = null;
			state.schedActiveSlotKey = null;
			state.schedAltFreeOnly = false;
			state.schedAltDayFilter = null;
			state.schedDetailCourseNum = null;
			state.schedAddModalOpen = false;
			state.schedSearchQuery = "";
			state.schedSearchResults = [];
			state.schedInlineSearchQuery = "";
			state.schedInlineSearchResults = [];
			state.schedInlineSearchOpen = false;
			state.schedUndoStack = [];
			showLoginView();
		}
	});

	statusView.addEventListener("change", async (e) => {
		const prefKey = e.target.dataset?.pushPref;
		if (!prefKey || !state.pushStatus) return;
		const checked = e.target.checked;
		const prevPrefs = {...state.pushStatus.prefs};
		state.pushStatus = {
			...state.pushStatus,
			prefs: {...prevPrefs, [prefKey]: checked},
		};
		try {
			const res = await updatePushPrefs({[prefKey]: checked});
			if (res?.prefs) {
				state.pushStatus = {...state.pushStatus, prefs: res.prefs};
			}
		} catch (err) {
			state.pushStatus = {...state.pushStatus, prefs: prevPrefs};
			renderCurrentView();
			showToast(err.message || "שמירת העדפות ההתראות נכשלה");
		}
	});

	// Command Palette events
	document.getElementById("desktop-cmd-btn")?.addEventListener("click", openCommandPalette);
	document.getElementById("mobile-cmd-btn")?.addEventListener("click", openCommandPalette);
	document.getElementById("cmd-backdrop")?.addEventListener("click", (e) => {
		if (e.target.id === "cmd-backdrop") closeCommandPalette();
	});
	document.getElementById("cmd-input")?.addEventListener("input", () => {
		state.cmdSelectedIndex = 0;
		renderCommandPalette();
	});
	document.getElementById("cmd-results")?.addEventListener("click", (e) => {
		const itemBtn = e.target.closest("[data-cmd-idx]");
		if (!itemBtn) return;
		const idx = Number(itemBtn.dataset.cmdIdx);
		executeCommandItem(state.cmdItems[idx]);
	});

	// Global keyboard shortcuts (Ctrl+K, /, Arrow/Enter/Esc in palette)
	document.addEventListener("keydown", (e) => {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
			e.preventDefault();
			if (state.cmdOpen) closeCommandPalette();
			else openCommandPalette();
			return;
		}

		if (state.qrModalOpen && e.key === "Escape") {
			e.preventDefault();
			stopQrScanner();
			return;
		}

		if (
			state.view === "schedule" &&
			(e.ctrlKey || e.metaKey) &&
			!e.shiftKey &&
			e.key.toLowerCase() === "z" &&
			!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
		) {
			if (state.schedUndoStack.length > 0) {
				e.preventDefault();
				undoLastScheduleChange();
				return;
			}
		}

		if (
			state.view === "schedule" &&
			e.key === "Escape" &&
			(state.schedDetailCourseNum || state.schedAddModalOpen || state.schedInlineSearchOpen || state.schedActiveCourseNum)
		) {
			e.preventDefault();
			if (state.schedDetailCourseNum || state.schedAddModalOpen) {
				state.schedDetailCourseNum = null;
				state.schedAddModalOpen = false;
				renderScheduleView(state);
			} else if (state.schedInlineSearchOpen) {
				state.schedInlineSearchOpen = false;
				updateInlineSearchDom(state);
			} else {
				state.schedActiveCourseNum = null;
				state.schedActiveSlotKey = null;
				renderScheduleView(state);
			}
			return;
		}

		if (state.cmdOpen) {
			if (e.key === "Escape") {
				e.preventDefault();
				closeCommandPalette();
			} else if (e.key === "ArrowDown") {
				e.preventDefault();
				if (state.cmdItems.length > 0) {
					state.cmdSelectedIndex = (state.cmdSelectedIndex + 1) % state.cmdItems.length;
					renderCommandPalette();
				}
			} else if (e.key === "ArrowUp") {
				e.preventDefault();
				if (state.cmdItems.length > 0) {
					state.cmdSelectedIndex = (state.cmdSelectedIndex - 1 + state.cmdItems.length) % state.cmdItems.length;
					renderCommandPalette();
				}
			} else if (e.key === "Enter") {
				e.preventDefault();
				executeCommandItem(state.cmdItems[state.cmdSelectedIndex]);
			}
			return;
		}

		// Press "/" on desktop to focus search
		if (
			e.key === "/" &&
			!e.ctrlKey &&
			!e.metaKey &&
			!e.altKey &&
			!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
		) {
			if (hasActiveAuth()) {
				e.preventDefault();
				if (state.view === "calendar") {
					document.getElementById("cal-search")?.focus();
				} else {
					if (state.view !== "assignments") setActiveView("assignments");
					document.getElementById("assignments-search")?.focus();
				}
			}
		}
	});

	// Online / Offline & Visibility / Periodic Auto-refresh
	window.addEventListener("online", () => {
		updateBannersAndChrome();
		if (hasActiveAuth()) refreshDashboard({silent: true});
	});
	window.addEventListener("offline", () => updateBannersAndChrome());

	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden" && state.qrModalOpen) {
			stopQrScanner();
			return;
		}
		if (document.visibilityState === "visible" && hasActiveAuth()) {
			if (Date.now() - state.lastFetchAt > 5_000) {
				refreshDashboard({silent: true});
			}
		}
	});

	setInterval(() => {
		if (document.visibilityState === "visible" && hasActiveAuth()) {
			refreshDashboard({silent: true});
		}
	}, 60_000);

	// Live 1-second countdown ticker for next deadline
	setInterval(() => {
		if (state.view !== "assignments" || state.nextDeadlineDueAt === null) return;
		const el = document.getElementById("next-deadline-countdown");
		if (el) {
			el.textContent = formatCountdown(state.nextDeadlineDueAt, Date.now());
		}
	}, 1_000);

	// System theme change listener
	window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener("change", () => {
		applyTheme();
	});

	// PWA install prompt capture
	window.addEventListener("beforeinstallprompt", (e) => {
		e.preventDefault();
		state.deferredInstallPrompt = e;
		if (state.view === "status") renderCurrentView();
	});
	window.addEventListener("appinstalled", () => {
		state.deferredInstallPrompt = null;
		if (state.view === "status") renderCurrentView();
		showToast("TechniOne Cloud הותקנה בהצלחה");
	});
}

function extractPairTokenFromHash(hashStr) {
	if (!hashStr) return "";
	const match = /(?:^|#|&)pair=([^&]+)/.exec(hashStr);
	if (!match) return "";
	try {
		return decodeURIComponent(match[1]).trim();
	} catch {
		return match[1].trim();
	}
}

async function init() {
	applyTheme();
	hydrateStaticIcons();
	renderAssignmentsShell(document.getElementById("view-assignments"));
	renderScheduleShell(document.getElementById("view-schedule"));
	renderCalendarShell(document.getElementById("view-calendar"));
	bindEvents();
	setupSwipeGestures(document.getElementById("view-assignments"));
	setupSwipeGestures(document.getElementById("view-calendar"));
	setupPullToRefresh();
	registerServiceWorker();

	const params = new URLSearchParams(window.location.search);
	const urlView = params.get("view");
	if (urlView && VALID_VIEWS.has(urlView)) {
		state.view = urlView;
	}
	const urlUid = params.get("uid");
	if (urlUid) {
		state.pendingFocusUid = urlUid;
		params.delete("uid");
		const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
		history.replaceState(null, "", cleanUrl);
	}

	// 1. #pair=<token> auto-login + immediate URL scrub
	const pairToken = extractPairTokenFromHash(window.location.hash);
	if (pairToken) {
		history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
		try {
			await completeLoginWithToken(pairToken, {successToast: "המכשיר חובר בהצלחה!"});
			return;
		} catch (err) {
			showLoginView(err.message || "החיבור באמצעות הקישור נכשל");
			return;
		}
	}

	// 2. localStorage -> IndexedDB fallback
	let token = getToken();
	if (!token) {
		token = await restoreTokenFromIdb();
	}

	if (token) {
		state.isAuthenticatedSession = true;
		showAppShell();
		setActiveView(state.view, {pushHash: false});
		await refreshDashboard();
		ensureSessionCookieOnce(token);
		return;
	}

	// 3. Probe HttpOnly session cookie (or offline cached dashboard) before showing login
	try {
		const {data, fromCache, cachedAt} = await fetchDashboard("");
		state.isAuthenticatedSession = true;
		state.sessionCookieEnsured = true;
		state.data = data;
		state.fromCache = fromCache;
		state.cachedAt = cachedAt;
		state.lastFetchAt = Date.now();
		showAppShell();
		setActiveView(state.view, {pushHash: false});
		if (state.pendingFocusUid) {
			const targetUid = state.pendingFocusUid;
			state.pendingFocusUid = null;
			focusAssignmentByUid(targetUid);
		}
	} catch {
		showLoginView();
	}
}

init();
