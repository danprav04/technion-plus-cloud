import {resetBadge, resolveTheme, reverseString, xorStrings} from "./utils.js";
import {TE_updateInfo} from "./service_worker.js";
import {normalizeCloudSyncUrl} from "./cloud_sync.js";
import {buildCourseNameLookup, extractCourseDigits, formatResolvedCourseName, isNumericCourseName} from "./course_names.js";
import {renderSVG} from "uqr";

const TRANSIENT_BACKUP_KEYS = new Set(["dl_queue", "dl_current", "bus_alerts", "cloud_sync_lock"]);
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
let lastRenderedCloudStatus: CloudSyncStatus | null = null;
let lastRenderedGradesStatus: GradesSyncStatus | null = null;

function translateCloudError(errorCode: string | null | undefined): string {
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

function formatRelativeTime(timestampMs: number): string {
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

function formatSourceSummary(sources: CloudSyncSources | null): string {
	if (!sources) return "";
	const labels: {key: HWSystem; name: string}[] = [
		{key: "moodle", name: "מודל"},
		{key: "cs", name: 'מדמ"ח'},
		{key: "webwork", name: "וובוורק"},
		{key: "ua", name: "אישיות"},
	];
	return labels
		.map(({key, name}) => {
			const src = sources[key];
			if (!src) return `${name}: -`;
			if (src.ok) return `${name}: ${src.count}`;
			if (src.error === "disabled") return `${name}: כבוי`;
			if (src.error === "unconfigured") return `${name}: לא הוגדר`;
			if (src.error === "auth") return `${name}: שגיאת אימות`;
			if (src.error === "expired") return `${name}: סיסמה פגה`;
			return `${name}: שגיאה (${src.error ?? "?"})`;
		})
		.join(" | ");
}

function renderCloudStatus(status: CloudSyncStatus | null): void {
	lastRenderedCloudStatus = status;
	const statusEl = document.getElementById("cloud_sync_status");
	if (!statusEl) return;

	if (!status) {
		statusEl.classList.remove("err");
		statusEl.removeAttribute("title");
		statusEl.textContent = "סטטוס סנכרון: טרם בוצע סנכרון.";
		return;
	}

	statusEl.title = new Date(status.at).toLocaleString("he-IL");
	statusEl.classList.toggle("err", !status.ok);
	const rel = formatRelativeTime(status.at);
	const headline = status.ok
		? `סנכרון אחרון הצליח (${rel})${
				status.counts
					? ` — ${status.counts.assignments} מטלות, ${status.counts.grades} ציונים, ${status.counts.courses} קורסים`
					: ""
			}`
		: `סנכרון אחרון נכשל (${rel}): ${translateCloudError(status.error)}`;
	const sourceLine = formatSourceSummary(status.sources);

	statusEl.replaceChildren();
	statusEl.append(document.createTextNode(headline));
	if (sourceLine) {
		statusEl.append(document.createElement("br"), document.createTextNode(sourceLine));
	}
}

function translateGradesError(errorCode: string | null | undefined): string {
	switch (errorCode) {
		case "login_required":
		case "not_logged_in":
			return "יש להפעיל התחברות אוטומטית או להתחבר ל־grades.technion.ac.il";
		case "login_timeout":
			return "ההתחברות האוטומטית לפורטל הציונים נכשלה או פג הזמן שלה — יש להתחבר ידנית ל־grades.technion.ac.il";
		case "timeout":
			return "פסק זמן בהתקשרות לפורטל הציונים";
		case "network":
			return "שגיאת רשת — לא ניתן להגיע לפורטל הציונים";
		default:
			return errorCode ? `שגיאה במשיכת ציונים (${errorCode})` : "שגיאה במשיכת ציונים מפורטל הציונים";
	}
}

function renderGradesStatus(status: GradesSyncStatus | null): void {
	lastRenderedGradesStatus = status;
	const statusEl = document.getElementById("grades_sync_status");
	if (!statusEl) return;

	if (!status) {
		statusEl.classList.remove("err");
		statusEl.removeAttribute("title");
		statusEl.textContent = "משיכת ציונים אחרונה: טרם נמשכו ציונים.";
		return;
	}

	statusEl.title = new Date(status.at).toLocaleString("he-IL");
	statusEl.classList.toggle("err", !status.ok);
	const rel = formatRelativeTime(status.at);
	statusEl.textContent = status.ok
		? `משיכת ציונים אחרונה הצליחה (${rel}) — ${status.gradedCourses} ציונים (נוספו ${status.added}, עודכנו ${status.updated})`
		: `משיכת ציונים אחרונה נכשלה (${rel}): ${translateGradesError(status.error)}`;
}

function setFeedback(elementId: string, text: string, kind: "ok" | "err" | ""): void {
	const el = document.getElementById(elementId);
	if (!el) return;
	el.classList.remove("ok", "err");
	if (kind) el.classList.add(kind);
	el.textContent = text;
}

function updateDashboardLink(rawUrl: string): void {
	const link = document.getElementById("cloud_sync_dashboard") as HTMLAnchorElement | null;
	if (!link) return;
	const norm = normalizeCloudSyncUrl(rawUrl);
	if (norm.ok) {
		link.href = norm.url;
		link.classList.remove("disabled");
		link.setAttribute("aria-disabled", "false");
	} else {
		link.removeAttribute("href");
		link.classList.add("disabled");
		link.setAttribute("aria-disabled", "true");
	}
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeBackupData(raw: Record<string, unknown>): Record<string, unknown> {
	const cleaned: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(raw)) {
		if (TRANSIENT_BACKUP_KEYS.has(key) || UNSAFE_OBJECT_KEYS.has(key)) continue;
		cleaned[key] = val;
	}
	return cleaned;
}

function encryptDecrypt(inputStr: string): [string, string] {
	const originalChars = inputStr.split(""),
		randomChars = [],
		regex = /^[ -~]*$/,
		specialChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,.";
	for (let i = 0; i < originalChars.length; i++) {
		while (true) {
			randomChars[i] = specialChars.charAt(Math.floor(78 * Math.random()));
			originalChars[i] = String.fromCharCode(inputStr.charCodeAt(i) ^ randomChars[i].charCodeAt(0));
			if (regex.test(originalChars[i])) {
				break;
			}
		}
	}
	return [originalChars.join(""), randomChars.join("")];
}

async function saveData() {
	const username = (document.getElementById("username") as HTMLInputElement).value,
		password = (document.getElementById("password") as HTMLInputElement).value;
	let encryptionResult, encryptedString, encryptedSubstring;
	while (true) {
		encryptionResult = encryptDecrypt(reverseString(password));
		encryptedString = encryptionResult[0].toString();
		encryptedSubstring = encryptedString.substring(Math.floor(encryptedString.length / 2), encryptedString.length);
		encryptedString = encryptedString.substring(0, Math.floor(encryptedString.length / 2));
		encryptionResult = encryptionResult[1];
		if (
			reverseString(xorStrings(encryptedString + encryptedSubstring, encryptionResult)).toString() ===
			password.toString()
		)
			break;
	}
	const idn = (document.getElementById("idn") as HTMLInputElement).value,
		campus = (document.getElementById("campus") as HTMLOptionElement).selected,
		login = (document.getElementById("quick_login") as HTMLInputElement).checked,
		timings = (document.getElementById("allow_timings") as HTMLInputElement).checked,
		panopto = (document.getElementById("panopto_save") as HTMLInputElement).checked,
		webwork_keepalive = (document.getElementById("webwork_keepalive") as HTMLInputElement).checked,
		external = (document.getElementById("external_user") as HTMLInputElement).checked,
		hw_alerts = (document.getElementById("allow_hw_alerts") as HTMLInputElement).checked,
		notif_vol = parseFloat((document.getElementById("notification_volume") as HTMLSelectElement).value),
		moodle = (document.getElementById("moodle_cal_enabled") as HTMLInputElement).checked,
		cs = (document.getElementById("cs_cal_enabled") as HTMLInputElement).checked,
		cs_cal_pass = (document.getElementById("cs_cal_pass") as HTMLInputElement).value,
		webwork = (document.getElementById("webwork_cal_enabled") as HTMLInputElement).checked,
		customName = (document.getElementById("custom_name") as HTMLInputElement).value,
		customLink = (document.getElementById("custom_link") as HTMLInputElement).value,
		cloudSyncEnabled = (document.getElementById("cloud_sync_enabled") as HTMLInputElement).checked,
		cloudAutonomousMoodle = (document.getElementById("cloud_autonomous_moodle") as HTMLInputElement).checked,
		cloudSyncUrlEl = document.getElementById("cloud_sync_url") as HTMLInputElement,
		cloudSyncUrl = cloudSyncUrlEl.value.trim().replace(/\/+$/, ""),
		cloudSyncToken = (document.getElementById("cloud_sync_token") as HTMLInputElement).value.trim(),
		status_bar = document.getElementById("status") as HTMLDivElement;
	cloudSyncUrlEl.value = cloudSyncUrl;
	let email: string, theme: string;
	if ((document.getElementById("gmail") as HTMLInputElement).checked) email = "gmail";
	else if ((document.getElementById("outlook") as HTMLInputElement).checked) email = "outlook";
	else email = "program";
	if ((document.getElementById("light") as HTMLInputElement).checked) theme = "light";
	else if ((document.getElementById("dark") as HTMLInputElement).checked) theme = "dark";
	else theme = "auto";

	const loginEh = "" !== username && "" !== password,
		externalEh = external && "" !== password && "" !== idn;
	await chrome.storage.local.set({
		username: username,
		email_server: campus,
		phrase: encryptedSubstring,
		term: encryptedString,
		maor_p: encryptionResult,
		uidn_arr: encryptDecrypt(reverseString(idn)),
		email_preference: email,
		enable_login: loginEh,
		quick_login: login,
		allow_timings: timings,
		panopto_save: panopto,
		webwork_keepalive: webwork_keepalive,
		external_user: external,
		external_enable: externalEh,
		hw_alerts: hw_alerts,
		moodle_cal_enabled: moodle,
		cs_cal_enabled: cs,
		cs_cal_pass: cs_cal_pass,
		webwork_cal_enabled: webwork,
		notif_vol: notif_vol,
		theme: theme,
		custom_name: customName,
		custom_link: customLink,
		cloud_sync_enabled: cloudSyncEnabled,
		cloud_autonomous_moodle: cloudAutonomousMoodle,
		cloud_sync_url: cloudSyncUrl,
		cloud_sync_token: cloudSyncToken,
	});
	updateDashboardLink(cloudSyncUrl);
	if (cloudSyncEnabled) {
		const norm = normalizeCloudSyncUrl(cloudSyncUrl);
		if (!norm.ok) setFeedback("cloud_sync_feedback", translateCloudError(norm.error), "err");
		else if (!cloudSyncToken) setFeedback("cloud_sync_feedback", translateCloudError("missing_token"), "err");
		else setFeedback("cloud_sync_feedback", "", "");
	} else {
		setFeedback("cloud_sync_feedback", "", "");
	}
	status_bar.textContent = "השינויים נשמרו.";
	setTimeout(() => (status_bar.textContent = ""), 2e3);

	if (moodle && loginEh && login) await TE_updateInfo();
	else await resetBadge();
}

async function loadData() {
	const storageData: StorageData = await chrome.storage.local.get({
		username: "",
		email_server: true,
		phrase: "",
		term: "",
		maor_p: "maor",
		uidn_arr: ["", ""],
		email_preference: "gmail",
		quick_login: true,
		allow_timings: false,
		panopto_save: true,
		webwork_keepalive: true,
		external_user: false,
		hw_alerts: true,
		moodle_cal_enabled: true,
		cs_cal_enabled: false,
		cs_cal_pass: "",
		webwork_cal_enabled: false,
		webwork_cal_courses: {},
		moodle_cal_courses: {},
		sap_course_names_cache: {},
		grades: [],
		notif_vol: 1,
		theme: "light",
		custom_name: "",
		custom_link: "",
		cloud_sync_enabled: false,
		cloud_autonomous_moodle: true,
		cloud_sync_url: "",
		cloud_sync_token: "",
		cloud_sync_last: null,
		grades_sync_last: null,
	});

	const decryptedPassword = reverseString(xorStrings(storageData.term + storageData.phrase, storageData.maor_p)),
		decryptedID = reverseString(xorStrings(`${storageData.uidn_arr[0]}`, storageData.uidn_arr[1]));
	(document.getElementById("username") as HTMLInputElement).value = storageData.username;
	(document.getElementById("campus") as HTMLOptionElement).selected = storageData.email_server;
	(document.getElementById("technion") as HTMLOptionElement).selected = !storageData.email_server;
	(document.getElementById("password") as HTMLInputElement).value = decryptedPassword;
	(document.getElementById("quick_login") as HTMLInputElement).checked = storageData.quick_login;
	(document.getElementById("moodle_cal_enabled") as HTMLInputElement).checked = storageData.moodle_cal_enabled;
	(document.getElementById("allow_timings") as HTMLInputElement).checked = storageData.allow_timings;
	(document.getElementById("panopto_save") as HTMLInputElement).checked = storageData.panopto_save;
	(document.getElementById("webwork_keepalive") as HTMLInputElement).checked = storageData.webwork_keepalive;
	(document.getElementById("notification_volume") as HTMLInputElement).value = storageData.notif_vol.toString();
	(document.getElementById("try_vol") as HTMLElement).textContent = `נסה (${100 * storageData.notif_vol}%)`;
	(document.getElementById("idn") as HTMLInputElement).value = decryptedID;
	(document.getElementById("cs_cal_pass") as HTMLInputElement).value = storageData.cs_cal_pass;
	(document.getElementById("cs_cal_enabled") as HTMLInputElement).checked = storageData.cs_cal_enabled;
	(document.getElementById("cs_cal_div") as HTMLElement).style.marginRight = "20px !important";
	(document.getElementById("cs_cal_div") as HTMLElement).style.display = storageData.cs_cal_enabled
		? "block"
		: "none";
	(document.getElementById("webwork_cal_enabled") as HTMLInputElement).checked = storageData.webwork_cal_enabled;
	(document.getElementById("external_user") as HTMLInputElement).checked = storageData.external_user;
	(document.getElementById("allow_hw_alerts") as HTMLInputElement).checked = storageData.hw_alerts;
	(document.getElementById("custom_name") as HTMLInputElement).value = storageData.custom_name;
	(document.getElementById("custom_link") as HTMLInputElement).value = storageData.custom_link;
	(document.getElementById("cloud_sync_enabled") as HTMLInputElement).checked = storageData.cloud_sync_enabled;
	(document.getElementById("cloud_autonomous_moodle") as HTMLInputElement).checked =
		storageData.cloud_autonomous_moodle;
	(document.getElementById("cloud_sync_url") as HTMLInputElement).value = storageData.cloud_sync_url;
	(document.getElementById("cloud_sync_token") as HTMLInputElement).value = storageData.cloud_sync_token;
	updateDashboardLink(storageData.cloud_sync_url);
	renderCloudStatus(storageData.cloud_sync_last);
	renderGradesStatus(storageData.grades_sync_last);
	switch (storageData.email_preference) {
		case "gmail":
			(document.getElementById("gmail") as HTMLInputElement).checked = true;
			break;
		case "outlook":
			(document.getElementById("outlook") as HTMLInputElement).checked = true;
			break;
		default:
			(document.getElementById("program") as HTMLInputElement).checked = true;
	}
	switch (storageData.theme) {
		case "light":
			(document.getElementById("light") as HTMLInputElement).checked = true;
			break;
		case "dark":
			(document.getElementById("dark") as HTMLInputElement).checked = true;
			break;
		default:
			(document.getElementById("auto") as HTMLInputElement).checked = true;
	}
	resolveTheme(storageData.theme);

	if (storageData.webwork_cal_enabled) {
		const sapCachedNames: Record<string, string> = {};
		for (const [k, v] of Object.entries(storageData.sap_course_names_cache ?? {})) {
			if (v?.name && !isNumericCourseName(v.name)) sapCachedNames[k] = v.name;
		}
		const coursesLookup = buildCourseNameLookup(
			storageData.moodle_cal_courses,
			sapCachedNames,
			storageData.grades
		);
		const webworkCoursesElement = document.getElementById("ww_current") as HTMLSpanElement,
			webworkCourseNames = Object.values(storageData.webwork_cal_courses).map((course) => {
				const cnum = course.num ?? extractCourseDigits(course.name);
				return formatResolvedCourseName(course.name, cnum, coursesLookup) ?? course.name;
			});
		webworkCoursesElement.style.display = "block";
		if (0 < webworkCourseNames.length)
			webworkCoursesElement.querySelector("span")!.textContent = webworkCourseNames.join(", ");
	}
}

async function setupPage() {
	const commonDOM = {
		try_vol: document.getElementById("try_vol") as HTMLAnchorElement,
		notification_volume: document.getElementById("notification_volume") as HTMLInputElement,
		cs_cal_enabled: document.getElementById("cs_cal_enabled") as HTMLInputElement,
		cs_cal_div: document.getElementById("cs_cal_div") as HTMLDivElement,
		entirePage: document.querySelector("html") as HTMLHtmlElement,
		light: document.getElementById("light") as HTMLInputElement,
		dark: document.getElementById("dark") as HTMLInputElement,
		auto: document.getElementById("auto") as HTMLInputElement,
	};

	document.getElementById("save")!.addEventListener("click", async () => await saveData());
	document.addEventListener("keypress", async (event) => event.key === "Enter" && (await saveData()));

	commonDOM.try_vol.addEventListener("click", async () => {
		const elem = document.createElement("audio");
		elem.setAttribute("preload", "auto");
		elem.setAttribute("autobuffer", "true");
		elem.volume = parseFloat(commonDOM.notification_volume.value);
		elem.src = chrome.runtime.getURL("resources/notification.mp3");
		await elem.play();
	});
	commonDOM.notification_volume.addEventListener("change", (event) => {
		commonDOM.try_vol.textContent = `נסה (${100 * parseFloat((event.target as HTMLInputElement).value)}%)`;
	});

	commonDOM.cs_cal_enabled.addEventListener("change", (event) => {
		commonDOM.cs_cal_div.style.marginRight = "20px !important";
		commonDOM.cs_cal_div.style.display = (event.target as HTMLInputElement).checked ? "block" : "none";
	});

	commonDOM.light.addEventListener(
		"change",
		(event) => (event.target as HTMLInputElement).checked && commonDOM.entirePage.removeAttribute("tplus")
	);
	commonDOM.dark.addEventListener(
		"change",
		(event) => (event.target as HTMLInputElement).checked && commonDOM.entirePage.setAttribute("tplus", "dm")
	);
	commonDOM.auto.addEventListener("change", (event) => {
		if (!(event.target as HTMLInputElement).checked) return;
		if (window.matchMedia("(prefers-color-scheme: dark)").matches) commonDOM.entirePage.setAttribute("tplus", "dm");
		else commonDOM.entirePage.removeAttribute("tplus");
	});
	window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (event) => {
		if (commonDOM.auto.checked && event.matches) commonDOM.entirePage.setAttribute("tplus", "dm");
		else commonDOM.entirePage.removeAttribute("tplus");
	});

	await loadData();

	const cloudUrlInput = document.getElementById("cloud_sync_url") as HTMLInputElement;
	const cloudTokenInput = document.getElementById("cloud_sync_token") as HTMLInputElement;
	const cloudEnabledInput = document.getElementById("cloud_sync_enabled") as HTMLInputElement;
	const cloudAutonomousMoodleInput = document.getElementById("cloud_autonomous_moodle") as HTMLInputElement;
	const cloudToggleTokenBtn = document.getElementById("cloud_sync_toggle_token") as HTMLButtonElement;
	const cloudTestBtn = document.getElementById("cloud_sync_test") as HTMLButtonElement;
	const cloudSyncNowBtn = document.getElementById("cloud_sync_now") as HTMLButtonElement;
	const pullGradesBtn = document.getElementById("pull_grades_now") as HTMLButtonElement;
	const cloudQrToggleBtn = document.getElementById("cloud_qr_toggle") as HTMLButtonElement;
	const cloudQrPanel = document.getElementById("cloud_qr_panel") as HTMLDivElement;
	const cloudQrBox = document.getElementById("cloud_qr_box") as HTMLDivElement;
	const cloudQrDomain = document.getElementById("cloud_qr_domain") as HTMLDivElement;

	const hideQrPanel = () => {
		cloudQrPanel.hidden = true;
		cloudQrBox.replaceChildren();
		cloudQrDomain.textContent = "";
		cloudQrToggleBtn.textContent = "הצג קוד QR לנייד";
	};

	const renderQrPanel = (): boolean => {
		const norm = normalizeCloudSyncUrl(cloudUrlInput.value);
		if (!norm.ok) {
			setFeedback("cloud_sync_feedback", translateCloudError(norm.error), "err");
			return false;
		}
		const token = cloudTokenInput.value.trim();
		if (!token) {
			setFeedback("cloud_sync_feedback", translateCloudError("missing_token"), "err");
			return false;
		}

		const pairUrl = `${norm.url}/#pair=${encodeURIComponent(token)}`;
		const svgMarkup = renderSVG(pairUrl, {
			ecc: "M",
			border: 2,
			blackColor: "#000000",
			whiteColor: "#ffffff",
		});
		const parsedSvg = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
		cloudQrBox.replaceChildren(document.importNode(parsedSvg.documentElement, true));
		const hostSpan = document.createElement("span");
		hostSpan.dir = "ltr";
		hostSpan.textContent = new URL(norm.url).host;
		cloudQrDomain.replaceChildren(document.createTextNode("יעד: "), hostSpan);
		cloudQrPanel.hidden = false;
		cloudQrToggleBtn.textContent = "הסתר קוד QR";
		return true;
	};

	cloudUrlInput.addEventListener("input", () => {
		updateDashboardLink(cloudUrlInput.value);
		if (!cloudQrPanel.hidden && !renderQrPanel()) hideQrPanel();
	});

	cloudTokenInput.addEventListener("input", () => {
		if (!cloudQrPanel.hidden && !renderQrPanel()) hideQrPanel();
	});

	cloudQrToggleBtn.addEventListener("click", () => {
		if (!cloudQrPanel.hidden) {
			hideQrPanel();
			return;
		}
		if (renderQrPanel()) setFeedback("cloud_sync_feedback", "", "");
	});

	cloudToggleTokenBtn.addEventListener("click", () => {
		const isHidden = cloudTokenInput.type === "password";
		cloudTokenInput.type = isHidden ? "text" : "password";
		cloudToggleTokenBtn.textContent = isHidden ? "הסתר" : "הצג";
	});

	cloudTestBtn.addEventListener("click", async () => {
		cloudTestBtn.disabled = true;
		setFeedback("cloud_sync_feedback", "בודק חיבור לשרת...", "");
		try {
			const res = (await chrome.runtime.sendMessage({
				mess_t: "TE_cloud_sync_test",
				url: cloudUrlInput.value,
				token: cloudTokenInput.value,
			})) as {ok: boolean; error: string | null};
			if (res?.ok) {
				setFeedback("cloud_sync_feedback", "החיבור ל־Worker תקין והאסימון אומת בהצלחה!", "ok");
			} else {
				setFeedback("cloud_sync_feedback", translateCloudError(res?.error), "err");
			}
		} catch (err) {
			console.error("TPP: cloud connection test message failed —", err);
			setFeedback("cloud_sync_feedback", "שגיאה בתקשורת עם רקע התוסף.", "err");
		} finally {
			cloudTestBtn.disabled = false;
		}
	});

	const runManualCloudUpload = async (
		pendingMessage: string,
		successMessage: string
	): Promise<{ok: true} | {ok: false; error: string}> => {
		const norm = normalizeCloudSyncUrl(cloudUrlInput.value);
		if (!norm.ok) return {ok: false, error: norm.error};
		const token = cloudTokenInput.value.trim();
		if (!token) return {ok: false, error: "missing_token"};
		cloudUrlInput.value = norm.url;
		updateDashboardLink(norm.url);

		cloudSyncNowBtn.disabled = true;
		setFeedback("cloud_sync_feedback", pendingMessage, "");
		try {
			await chrome.storage.local.set({
				cloud_sync_enabled: true,
				cloud_autonomous_moodle: cloudAutonomousMoodleInput.checked,
				cloud_sync_url: norm.url,
				cloud_sync_token: token,
			});
			const status = (await chrome.runtime.sendMessage({mess_t: "TE_cloud_sync_now"})) as CloudSyncStatus;
			renderCloudStatus(status);
			if (status?.ok) {
				setFeedback("cloud_sync_feedback", successMessage, "ok");
			} else {
				setFeedback("cloud_sync_feedback", translateCloudError(status?.error), "err");
			}
		} catch (err) {
			console.error("TPP: manual cloud sync message failed —", err);
			setFeedback("cloud_sync_feedback", "שגיאה בתקשורת עם רקע התוסף.", "err");
		} finally {
			cloudSyncNowBtn.disabled = false;
		}
		return {ok: true};
	};

	cloudSyncNowBtn.addEventListener("click", async () => {
		if (!cloudEnabledInput.checked) {
			setFeedback("cloud_sync_feedback", "יש לסמן 'הפעל סנכרון לענן' לפני הסנכרון.", "err");
			return;
		}
		const res = await runManualCloudUpload("מסנכרן נתונים לענן...", "הסנכרון הושלם בהצלחה!");
		if (!res.ok) {
			setFeedback("cloud_sync_feedback", translateCloudError(res.error), "err");
		}
	});

	pullGradesBtn.addEventListener("click", async () => {
		const defaultText = "משוך ציונים מפורטל הציונים";
		pullGradesBtn.disabled = true;
		pullGradesBtn.textContent = "מושך ציונים מפורטל הציונים...";
		setFeedback("grades_sync_feedback", "", "");
		try {
			const result = (await chrome.runtime.sendMessage({
				mess_t: "TE_grades_sync_now",
				allowLoginTab: true,
				reason: "options_manual",
			})) as GradesSyncResult | undefined;

			renderGradesStatus(result ?? null);

			if (result?.ok) {
				setFeedback(
					"grades_sync_feedback",
					`נמשכו ${result.gradedCourses} ציונים (נוספו ${result.added}, עודכנו ${result.updated})!`,
					"ok"
				);
				if (cloudEnabledInput.checked) {
					await runManualCloudUpload("מסנכרן ציונים לענן...", "הציונים סונכרנו לענן בהצלחה!");
				}
			} else {
				setFeedback("grades_sync_feedback", translateGradesError(result?.error), "err");
			}
		} catch (err) {
			console.error("TPP: failed pulling grades from options —", err);
			setFeedback("grades_sync_feedback", "שגיאה בתקשורת עם רקע התוסף.", "err");
		} finally {
			pullGradesBtn.disabled = false;
			pullGradesBtn.textContent = defaultText;
		}
	});

	const backupExportBtn = document.getElementById("backup_export") as HTMLButtonElement;
	const backupImportBtn = document.getElementById("backup_import_btn") as HTMLButtonElement;
	const backupImportFile = document.getElementById("backup_import_file") as HTMLInputElement;

	backupExportBtn.addEventListener("click", async () => {
		try {
			const allStorage = await chrome.storage.local.get(null);
			const cleanData = sanitizeBackupData(allStorage);
			const payload = {
				format: "technion-plus-backup",
				version: 1,
				exportedAt: Date.now(),
				data: cleanData,
			};
			const now = new Date();
			const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
			const blob = new Blob([JSON.stringify(payload, null, 2)], {type: "application/json;charset=utf-8"});
			const blobUrl = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = blobUrl;
			link.download = `technion-plus-backup-${dateStr}.json`;
			link.click();
			link.remove();
			setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
			setFeedback("backup_feedback", `קובץ הגיבוי הורד בהצלחה (${Object.keys(cleanData).length} מפתחות).`, "ok");
		} catch (err) {
			console.error("TPP: failed exporting backup —", err);
			setFeedback("backup_feedback", "ייצוא הגיבוי נכשל.", "err");
		}
	});

	backupImportBtn.addEventListener("click", () => backupImportFile.click());

	backupImportFile.addEventListener("change", async () => {
		const file = backupImportFile.files?.[0];
		if (!file) return;
		try {
			const rawText = await file.text();
			let parsed: unknown;
			try {
				parsed = JSON.parse(rawText);
			} catch {
				setFeedback("backup_feedback", "קובץ JSON לא תקין.", "err");
				return;
			}

			if (!isPlainRecord(parsed)) {
				setFeedback("backup_feedback", "פורמט קובץ הגיבוי אינו תקין.", "err");
				return;
			}

			let rawData: Record<string, unknown>;
			if (Object.hasOwn(parsed, "format")) {
				if (parsed.format !== "technion-plus-backup" || parsed.version !== 1 || !isPlainRecord(parsed.data)) {
					setFeedback("backup_feedback", "פורמט או גרסת קובץ הגיבוי אינם נתמכים.", "err");
					return;
				}
				rawData = parsed.data;
			} else {
				rawData = parsed;
			}

			const cleanedData = sanitizeBackupData(rawData);
			const keyCount = Object.keys(cleanedData).length;
			if (keyCount === 0) {
				setFeedback("backup_feedback", "קובץ הגיבוי אינו מכיל מפתחות לייבוא.", "err");
				return;
			}

			const confirmed = window.confirm(
				`נמצאו ${keyCount} מפתחות בקובץ הגיבוי. ייבוא הגיבוי יעדכן את הגדרות התוסף ויטען מחדש את העמוד. להמשיך?`
			);
			if (!confirmed) return;

			await chrome.storage.local.set(cleanedData);
			window.location.reload();
		} catch (err) {
			console.error("TPP: failed importing backup —", err);
			setFeedback("backup_feedback", "ייבוא הגיבוי נכשל.", "err");
		} finally {
			backupImportFile.value = "";
		}
	});

	chrome.storage.onChanged.addListener((changes, areaName) => {
		if (areaName !== "local") return;
		if (Object.hasOwn(changes, "cloud_sync_last")) {
			renderCloudStatus((changes.cloud_sync_last.newValue as CloudSyncStatus) ?? null);
		}
		if (Object.hasOwn(changes, "grades_sync_last")) {
			renderGradesStatus((changes.grades_sync_last.newValue as GradesSyncStatus) ?? null);
		}
	});

	setInterval(() => {
		if (lastRenderedCloudStatus) renderCloudStatus(lastRenderedCloudStatus);
		if (lastRenderedGradesStatus) renderGradesStatus(lastRenderedGradesStatus);
	}, 60_000);

	const extensionSize = ((await chrome.storage.local.getBytesInUse(null)) / 1000).toFixed(3),
		extensionVersion = chrome.runtime.getManifest().version;
	(document.getElementById("ext_version") as HTMLSpanElement).textContent += ` ${extensionVersion}`;
	(document.getElementById("storageVol") as HTMLSpanElement).textContent += ` ${extensionSize}kB`;
}

await setupPage();
