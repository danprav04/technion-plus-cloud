export function reverseString(str: string): string {
	return str.split("").reverse().join("");
}

export function xorStrings(str1: string, str2: string): string {
	return str1
		.split("")
		.map((_, i) => String.fromCharCode(str1.charCodeAt(i) ^ str2.charCodeAt(i)))
		.join("");
}

export async function resetBadge(): Promise<void> {
	const badgeColours = await chrome.action.getBadgeBackgroundColor({});
	const badgeText = await chrome.action.getBadgeText({});
	const isInfoBadge =
		(badgeColours[0] === 94 && badgeColours[1] === 106 && badgeColours[2] === 210) ||
		(badgeColours[0] === 164 && badgeColours[1] === 127 && badgeColours[2] === 0);
	if (isInfoBadge && badgeText === "!") {
		await chrome.action.setBadgeText({text: ""});
	}
}

export function resolveTheme(theme: string): "dark" | "light" {
	const isDark =
		theme === "dark" ||
		((theme === "auto" || theme === "system") && window.matchMedia("(prefers-color-scheme: dark)").matches);
	const resolved = isDark ? "dark" : "light";
	const root = document.documentElement;
	root.dataset.resolvedTheme = resolved;
	root.dataset.theme = theme;
	if (isDark) root.setAttribute("tplus", "dm");
	else root.removeAttribute("tplus");
	return resolved;
}

export async function calculateBuses(stationID: number): Promise<BusArrival[]> {
	const url = `https://curlbus.app/${stationID}`;
	const res = await fetch(url, {headers: {Accept: "application/json"}});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const payload = (await res.json()) as {visits?: Record<string, BusVisit[]>};
	const rawBuses: BusVisit[] = payload?.visits?.[String(stationID)] ?? [];

	const now = Date.now();
	const busArrivals: BusArrival[] = rawBuses.map((bus) => {
		const etaMs = new Date(bus.eta.replace(" ", "T")).getTime();
		return {
			lineNumber: bus.line_name,
			destination: bus.static_info?.route?.destination?.name?.HE || "",
			timeInMinutes: Math.max(0, Math.floor((etaMs - now) / 60_000)),
		};
	});

	busArrivals.sort((a, b) => a.timeInMinutes - b.timeInMinutes);
	const seenLines = new Set<string>();
	return busArrivals.map((arrival) => {
		const key = `${arrival.lineNumber}-${arrival.destination}`;
		const firstEh = !seenLines.has(key);
		seenLines.add(key);
		return {...arrival, firstEh};
	});
}

/**
 * Parse untrusted HTML with DOMParser without triggering Chrome MV3 CSP violations
 * on inline `on*=` event handler attributes (e.g. Moodle's `<div onClick="...">`).
 */
export function parseHtmlSafely(html: string): Document {
	const safeHtml = html.trimStart().startsWith("BEGIN:VCALENDAR")
		? html
		: html.replace(/<[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) =>
				tag.replace(
					/("[^"]*"|'[^']*')|(\s)(on[a-z]+)(?=\s*=)/gi,
					(match, quoted: string | undefined, ws: string, attr: string) =>
						quoted ? match : `${ws}data-tpp-${attr}`
				)
			);
	return new DOMParser().parseFromString(safeHtml, "text/html");
}

export function formatRelativeTime(timestampMs: number): string {
	const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
	if (diffSec < 10) return "ממש עכשיו";
	if (diffSec < 60) return `לפני ${diffSec} שניות`;
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin === 1) return "לפני דקה";
	if (diffMin < 60) return `לפני ${diffMin} דקות`;
	const diffHours = Math.floor(diffMin / 60);
	if (diffHours === 1) return "לפני שעה";
	if (diffHours < 24) return `לפני ${diffHours} שעות`;
	const diffDays = Math.floor(diffHours / 24);
	if (diffDays === 1) return "לפני יום";
	return `לפני ${diffDays} ימים`;
}

export function formatDueCountdown(
	dueMs: number,
	nowMs = Date.now()
): {label: string; tone: "normal" | "urgent" | "overdue"} {
	if (!dueMs || dueMs <= 0) return {label: "ללא תאריך", tone: "normal"};
	const diff = dueMs - nowMs;
	if (diff < 0) {
		const hours = Math.floor(Math.abs(diff) / 3_600_000);
		if (hours < 24) return {label: `באיחור ${Math.max(1, hours)} שע'`, tone: "overdue"};
		return {label: `באיחור ${Math.floor(hours / 24)} ימים`, tone: "overdue"};
	}
	const mins = Math.floor(diff / 60_000);
	if (mins < 60) return {label: `בעוד ${Math.max(1, mins)} דק'`, tone: "urgent"};
	const hours = Math.floor(mins / 60);
	if (hours < 24) return {label: `בעוד ${hours} שע'`, tone: "urgent"};
	const days = Math.floor(hours / 24);
	if (days === 1) return {label: "מחר", tone: "urgent"};
	if (days <= 3) return {label: `בעוד ${days} ימים`, tone: "urgent"};
	return {label: `בעוד ${days} ימים`, tone: "normal"};
}

export function translateCloudError(errorCode: string | null | undefined): string {
	switch (errorCode) {
		case "missing_url":
			return "נא להזין כתובת Worker";
		case "invalid_url":
			return "כתובת Worker אינה תקינה";
		case "https_required":
			return "כתובת ה־Worker חייבת להתחיל ב־https:// (או http://localhost)";
		case "missing_token":
			return "נא להזין אסימון גישה (Token)";
		case "unauthorized":
			return "אסימון הגישה שגוי או חסר (401)";
		case "timeout":
			return "פסק זמן בהתקשרות לשרת";
		case "network":
			return "שגיאת רשת — לא ניתן להגיע ל־Worker";
		case "disabled":
			return "סנכרון לענן כבוי";
		case "locked":
			return "סנכרון אחר כבר מתבצע כעת";
		case "auth":
			return "שגיאת אימות";
		case "expired":
			return "סיסמת היומן פגה";
		default:
			return errorCode ? `שגיאה (${errorCode})` : "שגיאה לא ידועה";
	}
}

export function getFailedCloudSources(
	sources: CloudSyncSources | null | undefined
): {sys: HWSystem; error: string | null}[] {
	if (!sources) return [];
	const failed: {sys: HWSystem; error: string | null}[] = [];
	for (const sys of ["moodle", "cs", "webwork", "ua"] as const) {
		const status = sources[sys];
		if (!status || status.ok) continue;
		if (status.error === "disabled" || status.error === "unconfigured") continue;
		failed.push({sys, error: status.error});
	}
	return failed;
}

export function translateGradesError(errorCode: string | null | undefined): string {
	switch (errorCode) {
		case "login_required":
		case "not_logged_in":
			return "יש להפעיל התחברות אוטומטית או להתחבר ל־grades.technion.ac.il";
		case "login_timeout":
			return "ההתחברות האוטומטית נכשלה — יש להתחבר ידנית ל־grades.technion.ac.il";
		case "timeout":
			return "פסק זמן בהתקשרות לפורטל הציונים";
		case "network":
			return "שגיאת רשת — לא ניתן להגיע לפורטל הציונים";
		default:
			return errorCode ? `שגיאה במשיכת ציונים (${errorCode})` : "שגיאה במשיכת ציונים";
	}
}

export function escapeRegex(input: string): string {
	return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function sanitizeFilenameSegment(input: string): string {
	return input
		.replace(/[^a-zA-Z\u05d0-\u05ea0-9\-_. ]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}
