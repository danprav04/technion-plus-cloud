import {
	buildCourseNameLookup,
	extractCourseDigits,
	formatResolvedCourseName,
	getSapCourseCandidates,
	isNumericCourseName,
	lookupCourseName,
	parseMoodleCategory,
	resolveCourseNamesFromSap,
	type CourseNameLookupInput,
} from "./courses";
import {notifyNewAssignments} from "./push";
import type {
	CloudFeedRow,
	CourseItem,
	Env,
	IncomingAssignment,
	MoodleFeedInput,
	MoodleFilterToggles,
	PendingActionType,
} from "./types";

const FETCH_TIMEOUT_MS = 20_000;
const FETCH_RETRY_TIMEOUT_MS = 12_000;
const MOODLE_BASE_URL = "https://moodle26.technion.ac.il/calendar/export_execute.php";

export const CAL_PROP_RE = /^userid=\d+&authtoken=[a-zA-Z0-9_-]{8,128}$/;

export const DEFAULT_FILTER_TOGGLES: MoodleFilterToggles = {
	appeals: false,
	zooms: false,
	attendance: false,
	reserveDuty: false,
};

export function isValidCalProp(val: unknown): val is string {
	return typeof val === "string" && val.length <= 256 && CAL_PROP_RE.test(val);
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64u: string): Uint8Array<ArrayBuffer> {
	const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64u.length / 4) * 4, "=");
	const binary = atob(b64);
	const buf = new ArrayBuffer(binary.length);
	const bytes = new Uint8Array(buf);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

async function importAesKey(keyB64: string, usages: Array<"encrypt" | "decrypt">): Promise<CryptoKey> {
	const raw = fromBase64Url(keyB64.trim());
	if (raw.byteLength !== 32) {
		throw new Error("FEED_ENCRYPTION_KEY must decode to 32 bytes");
	}
	return crypto.subtle.importKey("raw", raw, {name: "AES-GCM", length: 256}, false, usages);
}

export async function encryptFeedPayload(
	keyB64: string,
	obj: unknown
): Promise<{encryptedPayload: string; iv: string}> {
	const key = await importAesKey(keyB64, ["encrypt"]);
	const ivBuf = new ArrayBuffer(12);
	const iv = new Uint8Array(ivBuf);
	crypto.getRandomValues(iv);
	const plaintext = new TextEncoder().encode(JSON.stringify(obj));
	const ciphertext = await crypto.subtle.encrypt({name: "AES-GCM", iv}, key, plaintext);
	return {
		encryptedPayload: toBase64Url(new Uint8Array(ciphertext)),
		iv: toBase64Url(iv),
	};
}

export async function decryptFeedPayload<T>(keyB64: string, encryptedPayload: string, iv: string): Promise<T> {
	const key = await importAesKey(keyB64, ["decrypt"]);
	const ivBytes = fromBase64Url(iv);
	if (ivBytes.byteLength !== 12) {
		throw new Error("Invalid AES-GCM IV length");
	}
	const cipherBytes = fromBase64Url(encryptedPayload);
	const plainBuf = await crypto.subtle.decrypt({name: "AES-GCM", iv: ivBytes}, key, cipherBytes);
	return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
}

function unfoldIcal(rawIcal: string): string {
	return rawIcal.replace(/\r?\n[ \t]/g, "");
}

function unescapeIcalText(value: string): string {
	return value.replace(/\\n/gi, " ").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

export interface ParseMoodleCloudOptions {
	courses: Record<string, string> | Map<string, string>;
	filterToggles: MoodleFilterToggles;
	pinnedIds?: Iterable<number>;
	maxDescriptionLength?: number;
}

export function extractMoodleCategoryLookups(rawIcal: string): CourseNameLookupInput[] {
	const unfolded = unfoldIcal(rawIcal);
	const events = unfolded.split("BEGIN:VEVENT");
	const byNum = new Map<string, CourseNameLookupInput>();

	for (let i = 1; i < events.length; i++) {
		const categoriesPart = events[i].split("CATEGORIES:")[1];
		if (!categoriesPart) continue;
		const parsed = parseMoodleCategory(categoriesPart.split("\n")[0]);
		if (parsed.courseNum && !byNum.has(parsed.courseNum)) {
			byNum.set(parsed.courseNum, {
				num: parsed.courseNum,
				peryr: parsed.peryr,
				perid: parsed.perid,
			});
		}
	}

	return Array.from(byNum.values());
}

export function parseMoodleIcalCloud(rawIcal: string, options: ParseMoodleCloudOptions): IncomingAssignment[] {
	const unfolded = unfoldIcal(rawIcal);
	const events = unfolded.split("BEGIN:VEVENT");
	if (events.length <= 1) return [];

	const maxDescriptionLength = options.maxDescriptionLength ?? 500;
	const pinnedSet = new Set<number>(options.pinnedIds ?? []);
	const coursesLookup = buildCourseNameLookup(options.courses);
	const byUid = new Map<string, IncomingAssignment>();

	for (let i = 1; i < events.length; i++) {
		const block = events[i];

		const uidPart = block.split("UID:")[1];
		if (!uidPart) continue;
		const eventId = parseInt(uidPart.split("@moodle")[0], 10);
		if (Number.isNaN(eventId)) continue;

		if (!block.includes("CATEGORIES")) continue;
		const categoriesPart = block.split("CATEGORIES:")[1];
		if (!categoriesPart) continue;

		const summaryPart = block.split("SUMMARY:")[1];
		if (!summaryPart) continue;
		let title = unescapeIcalText(summaryPart.split("\n")[0]).trim();

		const {filterToggles} = options;
		if (
			(filterToggles.appeals && title.includes("ערעור")) ||
			(filterToggles.zooms && /(זום|Zoom|zoom|הרצא|תרגול|סדנה)/.test(title)) ||
			(filterToggles.attendance && /(נוכחות|Attendance|attendance)/.test(title)) ||
			(filterToggles.reserveDuty && title.includes("מילואים"))
		) {
			continue;
		}

		if (title.includes("נפתח ב")) title = title.replace("נפתח ב", "נפתח: ").trim();

		const titleWords = title.split(" ");
		const lastWord = titleWords[titleWords.length - 1];
		if (lastWord === "opens" || lastWord === "opens)") continue;

		const dtStartPart = block.split("DTSTART")[1];
		if (!dtStartPart) continue;
		const dtStartLine = dtStartPart.split("\n")[0];
		const colonIndex = dtStartLine.indexOf(":");
		const eventDateStr = colonIndex >= 0 ? dtStartLine.slice(colonIndex + 1) : dtStartLine;
		const eventTimeStr = eventDateStr.includes("T")
			? eventDateStr.split("T")[1].replace(/([0-9]{2})([0-9]{2})([0-9]{2})/g, "$1:$2:$3")
			: "21:55:00Z";
		const eventDateAndTimeStr = `${eventDateStr
			.substring(0, 8)
			.replace(/([0-9]{4})([0-9]{2})([0-9]{2})/g, "$1-$2-$3")
			.trim()}T${eventTimeStr.trim()}`;
		const dueMs = new Date(eventDateAndTimeStr).getTime();
		if (Number.isNaN(dueMs)) continue;

		const catInfo = parseMoodleCategory(categoriesPart.split("\n")[0]);
		const courseNum = catInfo.courseNum;
		const courseName = formatResolvedCourseName(
			catInfo.courseNum ? null : catInfo.rawText,
			courseNum,
			coursesLookup,
			catInfo.semester
		);

		const descPart = block.split("DESCRIPTION:")[1];
		let description = "";
		if (descPart) {
			const rawDesc = descPart.split(/\r?\n(?=[A-Z][A-Z0-9-]+[:;])/)[0];
			description = unescapeIcalText(rawDesc).trim();
			if (description.length > maxDescriptionLength) {
				description = `${description.slice(0, Math.max(0, maxDescriptionLength - 3))}...`;
			}
		}

		const url = `https://moodle26.technion.ac.il/calendar/view.php?view=day&course=1&time=${Math.floor(dueMs / 1e3)}#event_${eventId}`;
		const uid = `moodle:${eventId}`;

		byUid.set(uid, {
			uid,
			sys: "moodle",
			eventId,
			title,
			description,
			course: courseName,
			courseNum,
			dueAt: dueMs,
			done: false,
			pinned: pinnedSet.has(eventId),
			url,
		});
	}

	return Array.from(byUid.values());
}

export async function storeMoodleFeed(
	env: Env,
	moodleFeed: MoodleFeedInput | null
): Promise<{stored: boolean; reason?: string}> {
	if (moodleFeed === null) {
		await env.DB.prepare("DELETE FROM cloud_feeds WHERE source = 'moodle'").run();
		return {stored: true};
	}

	const keyB64 = env.FEED_ENCRYPTION_KEY?.trim();
	if (!keyB64) {
		console.warn("FEED_ENCRYPTION_KEY not configured; skipping Moodle feed storage");
		return {stored: false, reason: "encryption_key_missing"};
	}

	if (!isValidCalProp(moodleFeed.calProp)) {
		throw new Error("Invalid Moodle calProp format");
	}

	const payloadToEncrypt: MoodleFeedInput = {
		calProp: moodleFeed.calProp,
		filterToggles: {
			appeals: Boolean(moodleFeed.filterToggles?.appeals),
			zooms: Boolean(moodleFeed.filterToggles?.zooms),
			attendance: Boolean(moodleFeed.filterToggles?.attendance),
			reserveDuty: Boolean(moodleFeed.filterToggles?.reserveDuty),
		},
	};

	const {encryptedPayload, iv} = await encryptFeedPayload(keyB64, payloadToEncrypt);
	const now = Date.now();

	await env.DB.prepare(
		`INSERT INTO cloud_feeds (source, encrypted_payload, iv, enabled, updated_at)
		 VALUES ('moodle', ?, ?, 1, ?)
		 ON CONFLICT(source) DO UPDATE SET
			encrypted_payload = excluded.encrypted_payload,
			iv = excluded.iv,
			enabled = 1,
			updated_at = excluded.updated_at`
	)
		.bind(encryptedPayload, iv, now)
		.run();

	return {stored: true};
}

export interface CloudSyncRunResult {
	ok: boolean;
	count?: number;
	syncedAt?: number;
	error?: string;
	skipped?: boolean;
	reason?: string;
}

async function recordFeedRunError(db: D1Database, now: number, errorMsg: string): Promise<void> {
	await db
		.prepare("UPDATE cloud_feeds SET last_run_at = ?, last_ok = 0, last_error = ? WHERE source = 'moodle'")
		.bind(now, errorMsg.slice(0, 300))
		.run();
}

export async function syncMoodleFromCloud(
	env: Env,
	ctx: ExecutionContext,
	options: {force?: boolean; cooldownMs?: number} = {}
): Promise<CloudSyncRunResult> {
	const keyB64 = env.FEED_ENCRYPTION_KEY?.trim();
	if (!keyB64) {
		return {ok: false, skipped: true, reason: "unconfigured"};
	}

	const feedRow = await env.DB.prepare(
		"SELECT source, encrypted_payload, iv, enabled, last_run_at, last_ok, last_error, last_count, updated_at FROM cloud_feeds WHERE source = 'moodle'"
	).first<CloudFeedRow>();

	if (!feedRow || !feedRow.enabled) {
		return {ok: false, skipped: true, reason: "unconfigured"};
	}

	const now = Date.now();
	if (!options.force && options.cooldownMs && feedRow.last_run_at !== null) {
		if (now - feedRow.last_run_at < options.cooldownMs) {
			return {
				ok: true,
				skipped: true,
				reason: "cooldown",
				count: feedRow.last_count ?? 0,
				syncedAt: feedRow.last_run_at,
			};
		}
	}

	let decrypted: MoodleFeedInput;
	try {
		decrypted = await decryptFeedPayload<MoodleFeedInput>(keyB64, feedRow.encrypted_payload, feedRow.iv);
		if (!isValidCalProp(decrypted.calProp)) {
			throw new Error("Decrypted calProp failed validation");
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : "Failed to decrypt feed configuration";
		await recordFeedRunError(env.DB, now, msg);
		return {ok: false, error: msg};
	}

	const feedUrl = `${MOODLE_BASE_URL}?preset_what=all&preset_time=recentupcoming&${decrypted.calProp}`;
	const timeouts = [FETCH_TIMEOUT_MS, FETCH_RETRY_TIMEOUT_MS];
	let rawIcal = "";
	let lastFetchErr: string | null = null;

	for (let attempt = 0; attempt < timeouts.length; attempt++) {
		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), timeouts[attempt]);
		try {
			const res = await fetch(feedUrl, {
				method: "GET",
				headers: {
					"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
					"Accept": "text/calendar, text/plain, */*",
				},
				signal: controller.signal,
			});
			if (!res.ok) {
				const msg = `Moodle HTTP ${res.status}`;
				await recordFeedRunError(env.DB, now, msg);
				return {ok: false, error: msg};
			}
			rawIcal = await res.text();
			lastFetchErr = null;
			break;
		} catch (err) {
			lastFetchErr =
				err instanceof Error && err.name === "AbortError" ? "Moodle fetch timeout" : "Moodle network error";
		} finally {
			clearTimeout(timeoutId);
		}
	}

	if (lastFetchErr !== null) {
		await recordFeedRunError(env.DB, now, lastFetchErr);
		return {ok: false, error: lastFetchErr};
	}

	if (rawIcal.trim() === "Invalid authentication") {
		const msg = "Invalid authentication";
		await recordFeedRunError(env.DB, now, msg);
		return {ok: false, error: msg};
	}

	if (!rawIcal.includes("BEGIN:VCALENDAR")) {
		const msg = "Unexpected response from Moodle";
		await recordFeedRunError(env.DB, now, msg);
		return {ok: false, error: msg};
	}

	const preRead = await env.DB.batch([
		env.DB.prepare("SELECT num, name FROM courses"),
		env.DB.prepare("SELECT num, name FROM grades"),
		env.DB.prepare("SELECT uid, done, pinned FROM assignments WHERE sys = 'moodle'"),
		env.DB.prepare("SELECT uid, action FROM pending_actions WHERE uid LIKE 'moodle:%' ORDER BY id ASC"),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM assignments"),
		env.DB.prepare("SELECT COALESCE(MAX(updated_at), 0) AS max_ts FROM assignments"),
	]);

	const courseRows = (preRead[0].results ?? []) as CourseItem[];
	const gradeCourseRows = (preRead[1].results ?? []) as CourseItem[];
	let coursesLookup = buildCourseNameLookup(courseRows, gradeCourseRows);

	const existingMoodleMap = new Map<string, {done: boolean; pinned: boolean}>();
	for (const r of (preRead[2].results ?? []) as Array<{uid: string; done: number; pinned: number}>) {
		existingMoodleMap.set(r.uid, {done: Boolean(r.done), pinned: Boolean(r.pinned)});
	}

	const pendingOverrides = new Map<string, {done?: boolean; pinned?: boolean}>();
	for (const p of (preRead[3].results ?? []) as Array<{uid: string; action: PendingActionType}>) {
		const cur = pendingOverrides.get(p.uid) ?? {};
		if (p.action === "done") cur.done = true;
		else if (p.action === "undone") cur.done = false;
		else if (p.action === "pin") cur.pinned = true;
		else if (p.action === "unpin") cur.pinned = false;
		pendingOverrides.set(p.uid, cur);
	}

	const existingTotal = Number((preRead[4].results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);
	const maxTs = Number((preRead[5].results?.[0] as {max_ts: number} | undefined)?.max_ts ?? 0);
	const syncedAt = Math.max(now, maxTs + 1);

	const filterToggles: MoodleFilterToggles = {
		appeals: Boolean(decrypted.filterToggles?.appeals),
		zooms: Boolean(decrypted.filterToggles?.zooms),
		attendance: Boolean(decrypted.filterToggles?.attendance),
		reserveDuty: Boolean(decrypted.filterToggles?.reserveDuty),
	};

	const categoryLookups = extractMoodleCategoryLookups(rawIcal);
	const missingRequests = categoryLookups.filter((req) => !lookupCourseName(req.num, coursesLookup));
	const newlyResolvedCourses: CourseItem[] = [];

	if (missingRequests.length > 0) {
		const sapResolved = await resolveCourseNamesFromSap(missingRequests);
		if (Object.keys(sapResolved).length > 0) {
			for (const [num, name] of Object.entries(sapResolved)) {
				if (num && name && !isNumericCourseName(name)) {
					newlyResolvedCourses.push({num, name});
				}
			}
			coursesLookup = buildCourseNameLookup(courseRows, sapResolved, gradeCourseRows);
		}
	}

	const pinnedMoodleIds = new Set<number>();
	for (const [uid, st] of existingMoodleMap.entries()) {
		const pending = pendingOverrides.get(uid);
		if (pending?.pinned ?? st.pinned) {
			const id = parseInt(uid.slice("moodle:".length), 10);
			if (!Number.isNaN(id)) pinnedMoodleIds.add(id);
		}
	}
	for (const [uid, pending] of pendingOverrides.entries()) {
		if (pending.pinned) {
			const id = parseInt(uid.slice("moodle:".length), 10);
			if (!Number.isNaN(id)) pinnedMoodleIds.add(id);
		}
	}

	const parsed = parseMoodleIcalCloud(rawIcal, {
		courses: coursesLookup,
		filterToggles,
		pinnedIds: pinnedMoodleIds,
	});

	const newlyAddedOpen: IncomingAssignment[] = [];
	const stmts: D1PreparedStatement[] = [];

	// Persist observed Moodle course -> semester mappings (e.g. 01040013.2026.200) for accurate schedule matching
	const upsertTermSql = `
		INSERT INTO course_terms (course_num, peryr, perid, source, last_seen_at)
		VALUES (?, ?, ?, 'moodle', ?)
		ON CONFLICT(course_num, peryr, perid) DO UPDATE SET
			source = excluded.source,
			last_seen_at = excluded.last_seen_at
	`;
	const seenTerms = new Set<string>();
	for (const req of categoryLookups) {
		if (!req.peryr || !req.perid) continue;
		if (!/^\d{4}$/.test(req.peryr) || !/^(200|201|202)$/.test(req.perid)) continue;
		const sapNum = getSapCourseCandidates(req.num)[0];
		if (!sapNum || !/^\d{8}$/.test(sapNum)) continue;
		const termKey = `${sapNum}|${req.peryr}|${req.perid}`;
		if (seenTerms.has(termKey)) continue;
		seenTerms.add(termKey);
		stmts.push(env.DB.prepare(upsertTermSql).bind(sapNum, req.peryr, req.perid, syncedAt));
	}

	const upsertCourseSql = `
		INSERT INTO courses (num, name, updated_at) VALUES (?, ?, ?)
		ON CONFLICT(num) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
	`;
	for (const c of newlyResolvedCourses) {
		stmts.push(env.DB.prepare(upsertCourseSql).bind(c.num, c.name, syncedAt));
	}
	// Also repair any existing numeric-only rows in courses if grades/SAP resolved them
	for (const c of courseRows) {
		if (isNumericCourseName(c.name)) {
			const digits = extractCourseDigits(c.num) ?? c.num;
			const resolved = lookupCourseName(digits, coursesLookup);
			if (resolved) {
				stmts.push(env.DB.prepare(upsertCourseSql).bind(c.num, resolved, syncedAt));
			}
		}
	}

	const upsertSql = `
		INSERT INTO assignments (
			uid, sys, event_id, title, description, course, course_num,
			due_at, done, pinned, url, first_seen, updated_at
		) VALUES (
			?1, 'moodle', ?2, ?3, ?4, ?5, ?6,
			?7,
			COALESCE((SELECT CASE action WHEN 'done' THEN 1 WHEN 'undone' THEN 0 END FROM pending_actions WHERE uid = ?1 AND kind = 'done' ORDER BY id DESC LIMIT 1), ?8),
			COALESCE((SELECT CASE action WHEN 'pin' THEN 1 WHEN 'unpin' THEN 0 END FROM pending_actions WHERE uid = ?1 AND kind = 'pin' ORDER BY id DESC LIMIT 1), ?9),
			?10, ?11, ?11
		)
		ON CONFLICT(uid) DO UPDATE SET
			sys = excluded.sys,
			event_id = excluded.event_id,
			title = excluded.title,
			description = excluded.description,
			course = excluded.course,
			course_num = excluded.course_num,
			due_at = excluded.due_at,
			done = COALESCE((SELECT CASE action WHEN 'done' THEN 1 WHEN 'undone' THEN 0 END FROM pending_actions WHERE uid = excluded.uid AND kind = 'done' ORDER BY id DESC LIMIT 1), excluded.done),
			pinned = COALESCE((SELECT CASE action WHEN 'pin' THEN 1 WHEN 'unpin' THEN 0 END FROM pending_actions WHERE uid = excluded.uid AND kind = 'pin' ORDER BY id DESC LIMIT 1), excluded.pinned),
			url = excluded.url,
			updated_at = excluded.updated_at
	`;

	const uids: string[] = [];
	for (const item of parsed) {
		const existingState = existingMoodleMap.get(item.uid);
		const pending = pendingOverrides.get(item.uid);
		const resolvedDone = pending?.done ?? existingState?.done ?? false;
		const resolvedPinned = pending?.pinned ?? existingState?.pinned ?? false;
		item.done = resolvedDone;
		item.pinned = resolvedPinned;

		if (existingTotal > 0 && !existingState && !resolvedDone && (item.dueAt === null || item.dueAt > now)) {
			newlyAddedOpen.push(item);
		}

		uids.push(item.uid);
		stmts.push(
			env.DB.prepare(upsertSql).bind(
				item.uid,
				item.eventId,
				item.title,
				item.description,
				item.course,
				item.courseNum,
				item.dueAt,
				resolvedDone ? 1 : 0,
				resolvedPinned ? 1 : 0,
				item.url,
				syncedAt
			)
		);
	}

	if (uids.length === 0) {
		stmts.push(
			env.DB.prepare(
				"DELETE FROM assignments WHERE sys = 'moodle' AND pinned = 0 AND (due_at IS NULL OR due_at >= ?)"
			).bind(syncedAt)
		);
	} else if (uids.length <= 80) {
		const placeholders = uids.map(() => "?").join(",");
		stmts.push(
			env.DB.prepare(
				`DELETE FROM assignments WHERE sys = 'moodle' AND pinned = 0 AND (due_at IS NULL OR due_at >= ?) AND uid NOT IN (${placeholders})`
			).bind(syncedAt, ...uids)
		);
	} else {
		stmts.push(
			env.DB.prepare(
				"DELETE FROM assignments WHERE sys = 'moodle' AND pinned = 0 AND (due_at IS NULL OR due_at >= ?) AND updated_at < ?"
			).bind(syncedAt, syncedAt)
		);
	}

	stmts.push(
		env.DB.prepare(
			"UPDATE cloud_feeds SET last_run_at = ?, last_ok = 1, last_error = NULL, last_count = ? WHERE source = 'moodle'"
		).bind(syncedAt, parsed.length)
	);

	stmts.push(
		env.DB.prepare(
			"INSERT INTO sync_log (synced_at, client_json, sources_json, counts_json) VALUES (?, ?, ?, ?)"
		).bind(
			syncedAt,
			JSON.stringify({version: "cloud", browser: "cloudflare"}),
			JSON.stringify({moodle: {ok: true, error: null, count: parsed.length}}),
			JSON.stringify({assignments: parsed.length, courses: newlyResolvedCourses.length, grades: null})
		)
	);
	stmts.push(
		env.DB.prepare("DELETE FROM sync_log WHERE id NOT IN (SELECT id FROM sync_log ORDER BY id DESC LIMIT 200)")
	);

	await env.DB.batch(stmts);

	if (newlyAddedOpen.length > 0) {
		ctx.waitUntil(
			notifyNewAssignments(env, newlyAddedOpen, syncedAt).catch((err) => {
				console.error("Cloud Moodle push notify error:", err);
			})
		);
	}

	return {ok: true, count: parsed.length, syncedAt};
}
