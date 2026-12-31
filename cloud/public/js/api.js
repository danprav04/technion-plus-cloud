const TOKEN_KEY = "tpp_sync_token";
const THEME_KEY = "tpp_theme";
const IDB_NAME = "tpp-auth-db";
const IDB_STORE = "kv";
const IDB_TOKEN_KEY = "sync_token";

export class ApiError extends Error {
	constructor(message, status = 0, code = "error") {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
	}
}

function openAuthIdb() {
	return new Promise((resolve, reject) => {
		if (typeof indexedDB === "undefined") {
			reject(new Error("IndexedDB unavailable"));
			return;
		}
		const req = indexedDB.open(IDB_NAME, 1);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(IDB_STORE)) {
				db.createObjectStore(IDB_STORE);
			}
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error || new Error("IDB open failed"));
	});
}

export async function idbGetToken() {
	try {
		const db = await openAuthIdb();
		return await new Promise((resolve) => {
			const tx = db.transaction(IDB_STORE, "readonly");
			const req = tx.objectStore(IDB_STORE).get(IDB_TOKEN_KEY);
			req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : "");
			req.onerror = () => resolve("");
			tx.oncomplete = () => db.close();
			tx.onerror = () => db.close();
		});
	} catch {
		return "";
	}
}

export async function idbSetToken(tok) {
	try {
		const db = await openAuthIdb();
		await new Promise((resolve) => {
			const tx = db.transaction(IDB_STORE, "readwrite");
			tx.objectStore(IDB_STORE).put(tok, IDB_TOKEN_KEY);
			tx.oncomplete = () => {
				db.close();
				resolve();
			};
			tx.onerror = () => {
				db.close();
				resolve();
			};
		});
	} catch {}
}

export async function idbDeleteToken() {
	try {
		const db = await openAuthIdb();
		await new Promise((resolve) => {
			const tx = db.transaction(IDB_STORE, "readwrite");
			tx.objectStore(IDB_STORE).delete(IDB_TOKEN_KEY);
			tx.oncomplete = () => {
				db.close();
				resolve();
			};
			tx.onerror = () => {
				db.close();
				resolve();
			};
		});
	} catch {}
}

export function getToken() {
	try {
		return localStorage.getItem(TOKEN_KEY) || "";
	} catch {
		return "";
	}
}

export function setToken(token) {
	const clean = token.trim();
	try {
		localStorage.setItem(TOKEN_KEY, clean);
	} catch {}
	return idbSetToken(clean);
}

export async function restoreTokenFromIdb() {
	const tok = (await idbGetToken()).trim();
	if (tok) {
		try {
			localStorage.setItem(TOKEN_KEY, tok);
		} catch {}
	}
	return tok;
}

export async function clearToken() {
	try {
		localStorage.removeItem(TOKEN_KEY);
	} catch {}
	await idbDeleteToken();
	if (navigator.serviceWorker?.controller) {
		navigator.serviceWorker.controller.postMessage({type: "CLEAR_API_CACHE"});
	}
}

export function requestPersistentStorage() {
	try {
		navigator.storage?.persist?.().catch(() => {});
	} catch {}
}

export async function establishSessionCookie(token = getToken()) {
	if (!token) return false;
	try {
		const res = await fetch("/api/auth/session", {
			method: "POST",
			credentials: "same-origin",
			headers: {
				Authorization: `Bearer ${token}`,
			},
		});
		return res.ok;
	} catch {
		return false;
	}
}

export async function logoutSession() {
	try {
		await fetch("/api/auth/logout", {
			method: "POST",
			credentials: "same-origin",
		});
	} catch {}
}

export function getThemePref() {
	try {
		const val = localStorage.getItem(THEME_KEY);
		return val === "dark" || val === "light" || val === "system" ? val : "system";
	} catch {
		return "system";
	}
}

export function setThemePref(pref) {
	localStorage.setItem(THEME_KEY, pref);
	applyTheme(pref);
}

export function applyTheme(pref = getThemePref()) {
	const root = document.documentElement;
	root.dataset.theme = pref;
	const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
	const resolved = pref === "system" ? (prefersDark ? "dark" : "light") : pref;
	root.dataset.resolvedTheme = resolved;

	const meta = document.querySelector('meta[name="theme-color"]');
	if (meta) {
		meta.setAttribute("content", resolved === "light" ? "#F5F6F8" : "#08090A");
	}
	return resolved;
}

export async function fetchDashboard(token = getToken()) {
	const headers = {};
	if (token) {
		headers.Authorization = `Bearer ${token}`;
	}
	let res;
	try {
		res = await fetch("/api/dashboard", {
			method: "GET",
			credentials: "same-origin",
			headers,
		});
	} catch {
		throw new ApiError("אין חיבור לרשת", 0, "offline");
	}

	if (res.status === 401) {
		throw new ApiError("הטוקן שגוי או שפג תוקפו", 401, "unauthorized");
	}
	if (res.status === 503) {
		throw new ApiError("אין חיבור לרשת ואין נתונים שמורים במכשיר", 503, "offline");
	}
	if (!res.ok) {
		let msg = `שגיאת שרת (${res.status})`;
		try {
			const body = await res.json();
			if (body?.error) msg = body.error;
		} catch {}
		throw new ApiError(msg, res.status, "server");
	}

	const data = await res.json();
	const fromCache = res.headers.get("X-From-Cache") === "1";
	const cachedAtRaw = res.headers.get("X-Cached-At");
	const cachedAt = cachedAtRaw ? Number(cachedAtRaw) : null;
	return {data, fromCache, cachedAt};
}

async function apiJsonRequest(path, {method = "GET", body = null, token = getToken()} = {}) {
	const headers = {};
	if (token) {
		headers.Authorization = `Bearer ${token}`;
	}
	const init = {
		method,
		credentials: "same-origin",
		headers,
	};
	if (body !== null) {
		headers["Content-Type"] = "application/json";
		init.body = JSON.stringify(body);
	}

	let res;
	try {
		res = await fetch(path, init);
	} catch {
		throw new ApiError("אין חיבור לרשת — לא ניתן לשמור את הפעולה כעת", 0, "offline");
	}

	if (res.status === 401) {
		throw new ApiError("הטוקן שגוי או שפג תוקפו", 401, "unauthorized");
	}
	if (!res.ok) {
		let msg = `שגיאת שרת (${res.status})`;
		try {
			const errBody = await res.json();
			if (errBody?.error) msg = errBody.error;
		} catch {}
		throw new ApiError(msg, res.status, "server");
	}
	return res.json();
}

export async function postAssignmentAction(uid, action, token = getToken()) {
	return apiJsonRequest("/api/assignments/action", {
		method: "POST",
		body: {uid, action},
		token,
	});
}

export async function fetchPushStatus(token = getToken()) {
	return apiJsonRequest("/api/push/status", {method: "GET", token});
}

export async function subscribePush(subscription, userAgent = navigator.userAgent, token = getToken()) {
	return apiJsonRequest("/api/push/subscribe", {
		method: "POST",
		body: {subscription, userAgent},
		token,
	});
}

export async function unsubscribePush(endpoint, token = getToken()) {
	return apiJsonRequest("/api/push/unsubscribe", {
		method: "POST",
		body: {endpoint},
		token,
	});
}

export async function updatePushPrefs(prefs, token = getToken()) {
	return apiJsonRequest("/api/push/prefs", {
		method: "POST",
		body: prefs,
		token,
	});
}

export async function sendTestPush(endpoint = null, token = getToken()) {
	return apiJsonRequest("/api/push/test", {
		method: "POST",
		body: endpoint ? {endpoint} : {},
		token,
	});
}

export async function triggerCloudSync(force = false, token = getToken()) {
	return apiJsonRequest("/api/sync/cloud", {
		method: "POST",
		body: force ? {force: true} : {},
		token,
	});
}

export async function requestGradesSync(token = getToken()) {
	return apiJsonRequest("/api/grades/request-sync", {
		method: "POST",
		token,
	});
}

export async function wipeCloudData(token = getToken()) {
	return apiJsonRequest("/api/data/wipe", {
		method: "POST",
		body: {confirm: "DELETE_ALL_DATA"},
		token,
	});
}

export async function refreshExams(force = true, token = getToken()) {
	return apiJsonRequest("/api/exams/refresh", {
		method: "POST",
		body: {force},
		token,
	});
}

export async function refreshSchedule(force = true, token = getToken()) {
	return apiJsonRequest("/api/schedule/refresh", {
		method: "POST",
		body: {force},
		token,
	});
}

export async function saveSchedulePrefs(prefs, token = getToken()) {
	return apiJsonRequest("/api/schedule/prefs", {
		method: "POST",
		body: prefs,
		token,
	});
}

export async function searchScheduleCatalog(query, token = getToken()) {
	const params = new URLSearchParams({q: String(query ?? "")});
	return apiJsonRequest(`/api/schedule/search?${params.toString()}`, {
		method: "GET",
		token,
	});
}

export function urlBase64ToUint8Array(base64String) {
	const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
	const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
	const rawData = atob(base64);
	const outputArray = new Uint8Array(rawData.length);
	for (let i = 0; i < rawData.length; i++) {
		outputArray[i] = rawData.charCodeAt(i);
	}
	return outputArray;
}

export function escapeHtml(str) {
	return String(str ?? "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

export function isSafeHttpUrl(url) {
	if (!url || typeof url !== "string") return false;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "http:" || parsed.protocol === "https:";
	} catch {
		return false;
	}
}

export const SYSTEM_LABELS = {
	moodle: "Moodle",
	cs: 'מדמ"ח',
	webwork: "WeBWorK",
	ua: "אישי",
	exam: "מבחנים",
};

const absDateFmt = new Intl.DateTimeFormat("he-IL", {
	weekday: "short",
	day: "numeric",
	month: "numeric",
	hour: "2-digit",
	minute: "2-digit",
});

const fullDateTimeFmt = new Intl.DateTimeFormat("he-IL", {
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
});

const shortTimeFmt = new Intl.DateTimeFormat("he-IL", {
	hour: "2-digit",
	minute: "2-digit",
});

export function formatAbsDate(ms) {
	if (ms === null || ms === undefined) return "ללא תאריך";
	return absDateFmt.format(new Date(ms));
}

export function formatShortTime(ms) {
	if (ms === null || ms === undefined) return "";
	return shortTimeFmt.format(new Date(ms));
}

export function formatFullDateTime(ms) {
	if (ms === null || ms === undefined) return "—";
	return fullDateTimeFmt.format(new Date(ms));
}

export function formatRelativeTime(ms, now = Date.now()) {
	if (ms === null || ms === undefined) return "ללא תאריך";
	const diff = ms - now;
	const abs = Math.abs(diff);
	const mins = Math.round(abs / 60_000);
	const hours = Math.round(abs / 3_600_000);
	const days = Math.round(abs / 86_400_000);

	if (abs < 60_000) return diff >= 0 ? "בעוד רגע" : "עכשיו";
	if (mins < 60) {
		const unit = mins === 1 ? "דקה" : `${mins} דקות`;
		return diff >= 0 ? `בעוד ${unit}` : `לפני ${unit}`;
	}
	if (hours < 24) {
		const unit = hours === 1 ? "שעה" : hours === 2 ? "שעתיים" : `${hours} שעות`;
		return diff >= 0 ? `בעוד ${unit}` : `לפני ${unit}`;
	}
	if (days === 1) {
		return diff >= 0 ? `מחר ב־${shortTimeFmt.format(new Date(ms))}` : "אתמול";
	}
	if (days === 2) {
		return diff >= 0 ? "בעוד יומיים" : "לפני יומיים";
	}
	const unit = `${days} ימים`;
	return diff >= 0 ? `בעוד ${unit}` : `לפני ${unit}`;
}

export function formatCountdown(targetMs, now = Date.now()) {
	const diff = Math.max(0, targetMs - now);
	const totalSec = Math.floor(diff / 1000);
	const days = Math.floor(totalSec / 86400);
	const hours = Math.floor((totalSec % 86400) / 3600);
	const mins = Math.floor((totalSec % 3600) / 60);
	const secs = totalSec % 60;
	const pad = (n) => String(n).padStart(2, "0");
	const hms = `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
	if (days > 0) {
		return `${days}d ${hms}`;
	}
	return hms;
}

export const ICONS = {
	tasks: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`,
	calendar: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`,
	grades: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c0 2 3 3 6 3s6-1 6-3v-5"/></svg>`,
	settings: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09c-.658.003-1.25.396-1.51 1z"/></svg>`,
	search: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
	refresh: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/></svg>`,
	check: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
	pin: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`,
	external: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`,
	chevronDown: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
	chevronLeft: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
	chevronRight: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
	eye: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>`,
	eyeOff: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>`,
	offline: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="2" x2="22" y1="2" y2="22"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/><path d="M5 13a10 10 0 0 1 5.24-2.76"/><line x1="12" x2="12.01" y1="20" y2="20"/></svg>`,
	alert: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>`,
	close: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
	install: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>`,
	bell: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`,
	qr: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/></svg>`,
	camera: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>`,
	logout: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>`,
	cloudDownload: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 13v8l-4-4"/><path d="m12 21 4-4"/><path d="M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284"/></svg>`,
	exam: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 13h6"/><path d="M9 17h4"/></svg>`,
	timetable: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 9v12"/><path d="M15 9v12"/><path d="M3 15h6"/><path d="M15 15h6"/></svg>`,
	plus: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`,
	sparkles: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>`,
	download: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>`,
	trash: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
	mapPin: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`,
	user: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
	clock: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
	undo: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>`,
	bookmark: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>`,
	info: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
};
