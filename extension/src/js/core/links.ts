export interface LinkEntry {
	id: string;
	title: string;
	description: string;
	url: string;
	icon: string;
}

export const MOODLE_BASE_URL = "https://moodle26.technion.ac.il";

/** Normalize and validate the Cloudflare Worker base URL. */
export function normalizeCloudSyncUrl(rawUrl: string): {ok: true; url: string} | {ok: false; error: string} {
	const trimmed = (rawUrl ?? "").trim().replace(/\/+$/, "");
	if (!trimmed) return {ok: false, error: "missing_url"};

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return {ok: false, error: "invalid_url"};
	}

	const isHttps = parsed.protocol === "https:";
	const isLocalHttp =
		parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
	if (!isHttps && !isLocalHttp) {
		return {ok: false, error: "https_required"};
	}

	return {ok: true, url: trimmed};
}

export const QUICK_JUMP_LINKS: {id: string; label: string; url: string; title: string}[] = [
	{id: "moodle", label: "מודל", url: MOODLE_BASE_URL, title: "אתר הקורסים של הטכניון"},
	{
		id: "sap",
		label: "SAP",
		url: "https://portalex.technion.ac.il/irj/portal/external",
		title: "פורטל הסטודנטים SAP",
	},
	{id: "grades", label: "ציונים", url: "https://grades.technion.ac.il", title: "פורטל הציונים"},
	{
		id: "panopto",
		label: "פנופטו",
		url: "https://panoptotech.cloud.panopto.eu",
		title: "מאגר הקלטות קורסים",
	},
	{id: "cheesefork", label: "CheeseFork", url: "https://cheesefork.cf/", title: "תכנון מערכת והיסטוגרמות"},
];

export const CAMPUS_LINKS: LinkEntry[] = [
	{
		id: "cheesefork",
		title: "CheeseFork",
		description: "בניית מערכת, היסטוגרמות וחוות דעת",
		url: "https://cheesefork.cf/",
		icon: "grid",
	},
	{
		id: "grades",
		title: "אתר הציונים",
		description: "grades.technion.ac.il",
		url: "https://grades.technion.ac.il",
		icon: "graduation",
	},
	{
		id: "outlook",
		title: "Outlook",
		description: "דואר אלקטרוני טכניוני",
		url: "https://outlook.cloud.microsoft/mail/",
		icon: "mail",
	},
	{
		id: "panopto",
		title: "Panopto",
		description: "מאגר הקלטות קורסים",
		url: "https://panoptotech.cloud.panopto.eu",
		icon: "video",
	},
	{
		id: "zoom",
		title: "Zoom טכניוני",
		description: "פגישות וירטואליות",
		url: "https://technion.zoom.us",
		icon: "video",
	},
	{
		id: "bookme",
		title: "BookMe",
		description: "הזמנת חדרי לימוד בקמפוס",
		url: "https://bookme.technion.ac.il/booked/Web/calendar.php",
		icon: "door",
	},
	{
		id: "cs",
		title: 'אתר קורסי מדמ"ח',
		description: "grades.cs.technion.ac.il",
		url: "https://grades.cs.technion.ac.il",
		icon: "code",
	},
	{
		id: "library",
		title: "ספריות הטכניון",
		description: "חיפוש מאמרים וספרים",
		url: "https://library.technion.ac.il/he/",
		icon: "book",
	},
	{
		id: "calendars",
		title: "לוח שנה אקדמי",
		description: "תאריכי סמסטרים וחופשות",
		url: "https://calendars.technion.ac.il",
		icon: "calendar",
	},
	{
		id: "map",
		title: "מפת הקמפוס",
		description: "מפה רשמית אינטראקטיבית",
		url: "https://experience.arcgis.com/experience/27fc08af23f646b396852c7b5b287e69/",
		icon: "map",
	},
	{
		id: "phonebook",
		title: "ספר טלפונים",
		description: "חיפוש אנשי סגל ומחלקות",
		url: "https://my.technion.ac.il/phonebook",
		icon: "phone",
	},
	{
		id: "sport",
		title: "מרכז הספורט",
		description: "שעות פתיחה וחוגים",
		url: "https://www.sport-tc.com/",
		icon: "activity",
	},
	{
		id: "asat",
		title: 'אס"ט',
		description: "אגודת הסטודנטים בטכניון",
		url: "https://www.asat.org.il/",
		icon: "users",
	},
	{
		id: "account",
		title: "ניהול משתמש טכניוני",
		description: "שינוי סיסמה והגדרות חשבון",
		url: "https://techwww.technion.ac.il/cgi-bin/newuser/newuser.pl",
		icon: "user",
	},
];

export const SOFTWARE_LINKS: LinkEntry[] = [
	{
		id: "cis-shop",
		title: "חנות התוכנות הטכניונית",
		description: "רישיונות לסטודנטים דרך אגף המחשוב",
		url: "https://cis-shop.technion.ac.il/product-category/software/",
		icon: "download",
	},
	{
		id: "office",
		title: "Microsoft 365",
		description: "Word, Excel, PowerPoint ועוד",
		url: "https://portal.office.com/OLS/MySoftware.aspx",
		icon: "layers",
	},
	{
		id: "matlab",
		title: "MATLAB",
		description: "הורדה ורישוי טכניוני",
		url: "https://matlab.technion.ac.il/",
		icon: "cpu",
	},
	{
		id: "cis-legacy",
		title: "חנות תוכנות ישנה (CIS)",
		description: "קישור למאגר הקודם של אגף המחשוב",
		url: "https://cis.technion.ac.il/software/",
		icon: "external",
	},
];

export interface PrintOption {
	id: string;
	slides: 1 | 2 | 4;
	label: string;
	description: string;
}

export const PRINT_OPTIONS: PrintOption[] = [
	{id: "bws", slides: 1, label: "שחור-לבן · חד-צדדי", description: "שקופית אחת בכל עמוד"},
	{id: "bwd", slides: 1, label: "שחור-לבן · דו-צדדי", description: "שקופית אחת בכל צד"},
	{id: "color", slides: 1, label: "צבעוני · חד-צדדי", description: "הדפסה בצבע"},
	{id: "2pbws", slides: 2, label: "שחור-לבן · 2 בעמוד · חד-צדדי", description: "שתי שקופיות בעמוד"},
	{id: "2pbwd", slides: 2, label: "שחור-לבן · 2 בעמוד · דו-צדדי", description: "ארבע שקופיות בגיליון"},
	{id: "4pbws", slides: 4, label: "שחור-לבן · 4 בעמוד · חד-צדדי", description: "ארבע שקופיות בעמוד"},
	{id: "4pbwd", slides: 4, label: "שחור-לבן · 4 בעמוד · דו-צדדי", description: "שמונה שקופיות בגיליון"},
];

export function buildMailComposeUrl(
	preference: StorageData["email_preference"],
	to: string,
	subject: string,
	username: string,
	emailServerIsCampus: boolean
): string {
	const encTo = encodeURIComponent(to);
	const encSu = encodeURIComponent(subject);
	if (preference === "gmail") {
		return `https://mail.google.com/mail/u/0/?view=cm&fs=1&to=${encTo}&su=${encSu}`;
	}
	if (preference === "outlook") {
		const hint = username
			? `&login_hint=${encodeURIComponent(`${username}@${emailServerIsCampus ? "campus." : ""}technion.ac.il`)}`
			: "";
		return `https://outlook.office.com/mail/deeplink/compose?${hint ? `${hint.slice(1)}&` : ""}to=${encTo}&subject=${encSu}`;
	}
	return `mailto:${to}?subject=${encSu}`;
}

export async function openStudentsPortal(
	storage: Pick<StorageData, "enable_login" | "quick_login" | "username" | "email_server">
): Promise<void> {
	let authUrl = "https://students.technion.ac.il/auth/oidc/";
	try {
		authUrl = (await fetch("https://students.technion.ac.il/auth/oidc/", {method: "HEAD"})).url || authUrl;
	} catch {
		// Fallback to default endpoint.
	}
	if (!storage.enable_login || !storage.quick_login || !storage.username) {
		window.open(authUrl, "_blank", "noopener,noreferrer");
		return;
	}
	const [base, query = ""] = authUrl.split("?");
	const params = new URLSearchParams(query);
	params.delete("prompt");
	params.set("login_hint", `${storage.username}@${storage.email_server ? "campus." : ""}technion.ac.il`);
	window.open(`${base}?${params.toString()}`, "_blank", "noopener,noreferrer");
}
