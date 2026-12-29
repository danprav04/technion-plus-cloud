import {
	buildUserAgendaAssignments,
	buildWebworkAssignments,
	extractMoodleCategoryLookups,
	parseCsIcal,
	parseMoodleIcal,
} from "./hw_parsers.js";
import {TE_syncGrades} from "./grades_sync.js";
import {reverseString, xorStrings} from "./utils.js";
import {
	buildCourseNameLookup,
	extractCourseDigits,
	formatResolvedCourseName,
	isNumericCourseName,
	lookupCourseName,
	parseUnresolvedCourseLabel,
	resolveMissingCourseNamesViaSap,
	type CourseNameLookupInput,
} from "./course_names.js";

const SYNC_TIMEOUT_MS = 20_000;
const FETCH_TIMEOUT_MS = 15_000;
const MIN_AUTO_SYNC_INTERVAL_MS = 60_000;
const STORAGE_LOCK_STALE_MS = 2 * 60 * 1000;
const STORAGE_DEBOUNCE_MS = 8_000;
const SUPPRESS_AFTER_APPLY_MS = 2_000;

let activeSyncPromise: Promise<CloudSyncStatus> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let suppressStorageUntil = 0;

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

function detectBrowser(): "chrome" | "firefox" {
	if (chrome.runtime.getURL("").startsWith("moz-extension://")) return "firefox";
	if (typeof navigator !== "undefined" && /firefox/i.test(navigator.userAgent)) return "firefox";
	return "chrome";
}

function classifyError(err: unknown): string {
	if (err instanceof DOMException && err.name === "AbortError") return "timeout";
	if (err instanceof Error && err.name === "AbortError") return "timeout";
	return "network";
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, {...init, signal: controller.signal});
	} finally {
		clearTimeout(timeoutId);
	}
}

async function saveStorageSafe(data: Partial<StorageData>, context: string): Promise<void> {
	try {
		await chrome.storage.local.set(data);
	} catch (err) {
		console.error(`TechniOne: cloud sync failed saving storage (${context}) —`, err);
	}
}

async function postCloudJsonBestEffort(url: string, token: string, body: unknown, label: string): Promise<void> {
	try {
		const res = await fetchWithTimeout(
			url,
			{
				method: "POST",
				headers: {
					"Authorization": `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify(body),
			},
			FETCH_TIMEOUT_MS
		);
		if (!res.ok) {
			console.error(`TechniOne: ${label} returned HTTP ${res.status}`);
		}
	} catch (err) {
		console.error(`TechniOne: ${label} failed —`, err);
	}
}

async function executeRemoteSyncGradesCommand(baseUrl: string, token: string): Promise<boolean> {
	suppressStorageUntil = Date.now() + 120_000;
	if (debounceTimer !== null) {
		clearTimeout(debounceTimer);
		debounceTimer = null;
	}

	let gradeRes: GradesSyncResult;
	try {
		gradeRes = await TE_syncGrades({allowLoginTab: true, reason: "pwa_request"});
	} catch (err) {
		console.error("TechniOne: remote sync_grades command failed —", err);
		gradeRes = {
			at: Date.now(),
			ok: false,
			error: err instanceof Error ? err.message : "unknown_error",
			totalCourses: 0,
			gradedCourses: 0,
			added: 0,
			updated: 0,
			changed: false,
		};
	} finally {
		suppressStorageUntil = Date.now() + SUPPRESS_AFTER_APPLY_MS;
	}

	await postCloudJsonBestEffort(
		`${baseUrl}/api/commands/complete`,
		token,
		{
			command: "sync_grades",
			ok: gradeRes.ok,
			gradedCourses: gradeRes.gradedCourses,
			added: gradeRes.added,
			updated: gradeRes.updated,
			error: gradeRes.error,
		},
		"cloud command complete"
	);

	return gradeRes.ok;
}

function addUniqueId(list: number[], id: number): boolean {
	if (list.includes(id)) return false;
	list.push(id);
	return true;
}

function removeId(list: number[], id: number): boolean {
	const idx = list.indexOf(id);
	if (idx === -1) return false;
	while (true) {
		const nextIdx = list.indexOf(id);
		if (nextIdx === -1) break;
		list.splice(nextIdx, 1);
	}
	return true;
}

/**
 * Apply pending done/undone/pin/unpin actions returned by the Worker to chrome.storage.local
 * while suppressing storage-change sync triggers to prevent loops.
 */
async function applyPendingActions(actions: CloudPendingAction[]): Promise<number[]> {
	const ackIds: number[] = [];
	if (actions.length === 0) return ackIds;

	suppressStorageUntil = Date.now() + 10_000;
	if (debounceTimer !== null) {
		clearTimeout(debounceTimer);
		debounceTimer = null;
	}

	try {
		const storage = (await chrome.storage.local.get({
			moodle_cal_finished: [],
			cs_cal_finished: [],
			webwork_cal_events: {},
			user_agenda: {},
			pinned_assignments: [],
		})) as Pick<
			StorageData,
			"moodle_cal_finished" | "cs_cal_finished" | "webwork_cal_events" | "user_agenda" | "pinned_assignments"
		>;

		const moodleFinished = [...(storage.moodle_cal_finished ?? [])];
		const csFinished = [...(storage.cs_cal_finished ?? [])];
		const webworkEvents: {[key: string]: WebWorkAssignment} = {...(storage.webwork_cal_events ?? {})};
		const userAgenda: {[key: string]: HWAssignment} = {...(storage.user_agenda ?? {})};
		const pinnedAssignments = [...(storage.pinned_assignments ?? [])];

		let moodleChanged = false;
		let csChanged = false;
		let webworkChanged = false;
		let uaChanged = false;
		let pinnedChanged = false;

		const ordered = [...actions].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
		for (const item of ordered) {
			if (typeof item?.id === "number") ackIds.push(item.id);
			if (typeof item?.uid !== "string") continue;

			const colonIdx = item.uid.indexOf(":");
			if (colonIdx <= 0) continue;
			const sys = item.uid.slice(0, colonIdx);
			const idStr = item.uid.slice(colonIdx + 1);
			const eventId = parseInt(idStr, 10);
			if (Number.isNaN(eventId)) continue;

			if (item.action === "done" || item.action === "undone") {
				const isDone = item.action === "done";
				switch (sys) {
					case "moodle":
						if (isDone ? addUniqueId(moodleFinished, eventId) : removeId(moodleFinished, eventId)) {
							moodleChanged = true;
						}
						break;
					case "cs":
						if (isDone ? addUniqueId(csFinished, eventId) : removeId(csFinished, eventId)) {
							csChanged = true;
						}
						break;
					case "webwork":
						if (Object.hasOwn(webworkEvents, idStr) && webworkEvents[idStr]) {
							if (Boolean(webworkEvents[idStr].done) !== isDone) {
								webworkEvents[idStr] = {...webworkEvents[idStr], done: isDone};
								webworkChanged = true;
							}
						}
						break;
					case "ua":
						if (Object.hasOwn(userAgenda, idStr) && userAgenda[idStr]) {
							if (Boolean(userAgenda[idStr].done) !== isDone) {
								userAgenda[idStr] = {...userAgenda[idStr], done: isDone};
								uaChanged = true;
							}
						}
						break;
					default:
						break;
				}
			} else if (item.action === "pin" || item.action === "unpin") {
				const isPinned = item.action === "pin";
				if (sys === "ua") {
					if (Object.hasOwn(userAgenda, idStr) && userAgenda[idStr]) {
						if (Boolean(userAgenda[idStr].pinned) !== isPinned) {
							userAgenda[idStr] = {...userAgenda[idStr], pinned: isPinned};
							uaChanged = true;
						}
						if (isPinned ? addUniqueId(pinnedAssignments, eventId) : removeId(pinnedAssignments, eventId)) {
							pinnedChanged = true;
						}
					} else if (!isPinned && removeId(pinnedAssignments, eventId)) {
						pinnedChanged = true;
					}
				} else if (sys === "webwork") {
					if (!isPinned || Object.hasOwn(webworkEvents, idStr)) {
						if (isPinned ? addUniqueId(pinnedAssignments, eventId) : removeId(pinnedAssignments, eventId)) {
							pinnedChanged = true;
						}
					}
				} else if (sys === "moodle" || sys === "cs") {
					if (isPinned ? addUniqueId(pinnedAssignments, eventId) : removeId(pinnedAssignments, eventId)) {
						pinnedChanged = true;
					}
				}
			}
		}

		const updates: Partial<StorageData> = {};
		if (moodleChanged) updates.moodle_cal_finished = moodleFinished;
		if (csChanged) updates.cs_cal_finished = csFinished;
		if (webworkChanged) updates.webwork_cal_events = webworkEvents;
		if (uaChanged) updates.user_agenda = userAgenda;
		if (pinnedChanged) updates.pinned_assignments = pinnedAssignments;

		if (Object.keys(updates).length > 0) {
			await chrome.storage.local.set(updates);
		}
	} finally {
		suppressStorageUntil = Date.now() + SUPPRESS_AFTER_APPLY_MS;
	}

	return ackIds;
}

async function gatherCloudPayload(): Promise<{
	sources: CloudSyncSources;
	assignments: CloudAssignment[];
	courses: {num: string; name: string}[];
	grades?: CalculatorCourse[];
	feeds?: CloudSyncFeeds;
}> {
	const data = (await chrome.storage.local.get({
		quick_login: true,
		enable_login: true,
		external_enable: false,
		moodle_cal_enabled: true,
		moodle_cal_prop: "",
		moodle_cal_courses: {},
		moodle_cal_finished: [],
		filter_toggles: {appeals: false, zooms: false, attendance: false, reserveDuty: false},
		cs_cal_enabled: false,
		cs_cal_pass: "",
		uidn_arr: ["", ""],
		cs_cal_finished: [],
		webwork_cal_enabled: false,
		webwork_cal_events: {},
		webwork_cal_courses: {},
		user_agenda: {},
		pinned_assignments: [],
		cloud_autonomous_moodle: true,
		sap_course_names_cache: {},
	})) as Pick<
		StorageData,
		| "quick_login"
		| "enable_login"
		| "external_enable"
		| "moodle_cal_enabled"
		| "moodle_cal_prop"
		| "moodle_cal_courses"
		| "moodle_cal_finished"
		| "filter_toggles"
		| "cs_cal_enabled"
		| "cs_cal_pass"
		| "uidn_arr"
		| "cs_cal_finished"
		| "webwork_cal_enabled"
		| "webwork_cal_events"
		| "webwork_cal_courses"
		| "user_agenda"
		| "pinned_assignments"
		| "cloud_autonomous_moodle"
		| "sap_course_names_cache"
	>;
	const rawGrades = await chrome.storage.local.get(["grades"]);
	const gradesList = Array.isArray(rawGrades.grades) ? (rawGrades.grades as CalculatorCourse[]) : undefined;

	const sapCachedNames: Record<string, string> = {};
	for (const [k, v] of Object.entries(data.sap_course_names_cache ?? {})) {
		if (v?.name && !isNumericCourseName(v.name)) sapCachedNames[k] = v.name;
	}
	let coursesLookup = buildCourseNameLookup(data.moodle_cal_courses, sapCachedNames, gradesList);

	const assignments: CloudAssignment[] = [];
	const sources: CloudSyncSources = {
		moodle: {ok: false, error: "disabled", count: 0},
		cs: {ok: false, error: "disabled", count: 0},
		webwork: {ok: false, error: "disabled", count: 0},
		ua: {ok: false, error: "disabled", count: 0},
	};

	const moodleEnabled = Boolean(
		data.quick_login && (data.enable_login || data.external_enable) && data.moodle_cal_enabled
	);
	let rawMoodleBody: string | null = null;
	try {
		if (!moodleEnabled) {
			sources.moodle = {ok: false, error: "disabled", count: 0};
		} else if (!data.moodle_cal_prop || data.moodle_cal_prop === "0") {
			sources.moodle = {ok: false, error: "unconfigured", count: 0};
		} else {
			const moodleUrl = `https://moodle26.technion.ac.il/calendar/export_execute.php?preset_what=all&preset_time=recentupcoming&${data.moodle_cal_prop}`;
			const res = await fetchWithTimeout(moodleUrl, {method: "GET"}, FETCH_TIMEOUT_MS);
			if (res.status === 401 || res.status === 403) {
				sources.moodle = {ok: false, error: "auth", count: 0};
			} else if (!res.ok) {
				sources.moodle = {ok: false, error: `http_${res.status}`, count: 0};
			} else {
				const body = await res.text();
				if (body.trim() === "Invalid authentication") {
					sources.moodle = {ok: false, error: "auth", count: 0};
				} else {
					rawMoodleBody = body;
				}
			}
		}
	} catch (err) {
		console.error("TechniOne: cloud sync failed gathering moodle —", err);
		sources.moodle = {ok: false, error: classifyError(err), count: 0};
	}

	let rawCsBody: string | null = null;
	try {
		if (!data.cs_cal_enabled) {
			sources.cs = {ok: false, error: "disabled", count: 0};
		} else {
			const calendarPass = reverseString(
				xorStrings(`${data.uidn_arr?.[0] ?? ""}`, `${data.uidn_arr?.[1] ?? ""}`)
			);
			if (!calendarPass || !data.cs_cal_pass) {
				sources.cs = {ok: false, error: "unconfigured", count: 0};
			} else {
				const csUrl = `https://grades.cs.technion.ac.il/cal/${calendarPass}/${encodeURIComponent(data.cs_cal_pass)}`;
				const res = await fetchWithTimeout(csUrl, {method: "GET"}, FETCH_TIMEOUT_MS);
				if (res.status === 401 || res.status === 403) {
					sources.cs = {ok: false, error: "auth", count: 0};
				} else if (!res.ok) {
					sources.cs = {ok: false, error: `http_${res.status}`, count: 0};
				} else {
					rawCsBody = await res.text();
				}
			}
		}
	} catch (err) {
		console.error("TechniOne: cloud sync failed gathering cs —", err);
		sources.cs = {ok: false, error: classifyError(err), count: 0};
	}

	// Collect any missing or numeric-only course numbers across Moodle, CS, WeBWorK, UA, and Grades
	const missingLookupMap = new Map<string, CourseNameLookupInput>();
	const queueMissingNum = (num: string | null | undefined, peryr?: string | null, perid?: string | null) => {
		const digits = extractCourseDigits(num);
		if (!digits) return;
		if (lookupCourseName(digits, coursesLookup)) return;
		if (!missingLookupMap.has(digits)) {
			missingLookupMap.set(digits, {num: digits, peryr: peryr ?? null, perid: perid ?? null});
		}
	};

	if (rawMoodleBody) {
		for (const item of extractMoodleCategoryLookups(rawMoodleBody)) {
			queueMissingNum(item.num, item.peryr, item.perid);
		}
	}

	const webworkEnabled = Boolean(
		data.quick_login && (data.enable_login || data.external_enable) && data.webwork_cal_enabled
	);
	if (webworkEnabled) {
		for (const ww of Object.values(data.webwork_cal_courses ?? {})) {
			if (ww && isNumericCourseName(ww.name)) {
				queueMissingNum(ww.num ?? extractCourseDigits(ww.name));
			}
		}
	}
	for (const ua of Object.values(data.user_agenda ?? {})) {
		if (ua?.course && isNumericCourseName(ua.course)) {
			queueMissingNum(parseUnresolvedCourseLabel(ua.course).num);
		}
	}
	if (gradesList) {
		for (const g of gradesList) {
			if (g?.num && isNumericCourseName(g.name)) {
				queueMissingNum(g.num);
			}
		}
	}

	let moodleItems: CloudAssignment[] = [];
	if (rawMoodleBody) {
		moodleItems = parseMoodleIcal(rawMoodleBody, {
			courses: coursesLookup,
			finishedIds: data.moodle_cal_finished ?? [],
			pinnedIds: data.pinned_assignments ?? [],
			filterToggles: data.filter_toggles,
			maxDescriptionLength: 500,
		});
	}

	let csItems: CloudAssignment[] | null = null;
	if (rawCsBody) {
		const parsed = parseCsIcal(rawCsBody, {
			finishedIds: data.cs_cal_finished ?? [],
			pinnedIds: data.pinned_assignments ?? [],
			courses: coursesLookup,
		});
		if (!parsed.ok) {
			sources.cs = {ok: false, error: parsed.error, count: 0};
		} else {
			csItems = parsed.assignments;
			for (const item of csItems) {
				if (isNumericCourseName(item.course)) {
					queueMissingNum(item.courseNum ?? parseUnresolvedCourseLabel(item.course).num);
				}
			}
		}
	}

	let sapResolved: Record<string, string> = {};
	if (missingLookupMap.size > 0) {
		sapResolved = await resolveMissingCourseNamesViaSap(Array.from(missingLookupMap.values()));
		if (Object.keys(sapResolved).length > 0) {
			coursesLookup = buildCourseNameLookup(data.moodle_cal_courses, sapCachedNames, sapResolved, gradesList);
		}
	}

	if (rawMoodleBody) {
		for (const item of moodleItems) {
			if (isNumericCourseName(item.course)) {
				item.course = formatResolvedCourseName(item.course, item.courseNum, coursesLookup);
			}
		}
		assignments.push(...moodleItems);
		sources.moodle = {ok: true, error: null, count: moodleItems.length};
	}

	if (csItems !== null) {
		for (const item of csItems) {
			if (isNumericCourseName(item.course)) {
				item.course = formatResolvedCourseName(item.course, item.courseNum, coursesLookup);
			}
		}
		assignments.push(...csItems);
		sources.cs = {ok: true, error: null, count: csItems.length};
	}

	try {
		if (!webworkEnabled) {
			sources.webwork = {ok: false, error: "disabled", count: 0};
		} else {
			const webworkItems = buildWebworkAssignments(
				data.webwork_cal_events ?? {},
				data.webwork_cal_courses ?? {},
				data.pinned_assignments ?? [],
				coursesLookup
			);
			assignments.push(...webworkItems);
			sources.webwork = {ok: true, error: null, count: webworkItems.length};
		}
	} catch (err) {
		console.error("TechniOne: cloud sync failed gathering webwork —", err);
		sources.webwork = {ok: false, error: classifyError(err), count: 0};
	}

	try {
		const uaItems = buildUserAgendaAssignments(
			data.user_agenda ?? {},
			data.pinned_assignments ?? [],
			coursesLookup
		);
		assignments.push(...uaItems);
		sources.ua = {ok: true, error: null, count: uaItems.length};
	} catch (err) {
		console.error("TechniOne: cloud sync failed gathering ua —", err);
		sources.ua = {ok: false, error: classifyError(err), count: 0};
	}

	const coursesMapForSync = new Map<string, string>();
	for (const [num, name] of Object.entries(data.moodle_cal_courses ?? {})) {
		if (num && typeof name === "string" && name.trim() && !isNumericCourseName(name)) {
			coursesMapForSync.set(num.trim(), name.trim());
		}
	}
	for (const [num, name] of Object.entries(sapResolved)) {
		if (num && name && !isNumericCourseName(name) && !coursesMapForSync.has(num)) {
			coursesMapForSync.set(num, name);
		}
	}
	for (const item of assignments) {
		if (item.courseNum && !coursesMapForSync.has(item.courseNum)) {
			const resolved = lookupCourseName(item.courseNum, coursesLookup);
			if (resolved) coursesMapForSync.set(item.courseNum, resolved);
		}
	}
	const courses = Array.from(coursesMapForSync.entries())
		.slice(0, 500)
		.map(([num, name]) => ({num, name}));

	const result: {
		sources: CloudSyncSources;
		assignments: CloudAssignment[];
		courses: {num: string; name: string}[];
		grades?: CalculatorCourse[];
		feeds?: CloudSyncFeeds;
	} = {
		sources,
		assignments,
		courses,
	};
	if (gradesList) {
		result.grades = gradesList.map((g) => {
			if (isNumericCourseName(g.name)) {
				const resolved = lookupCourseName(g.num, coursesLookup);
				if (resolved) return {...g, name: resolved};
			}
			return g;
		});
	}
	if (data.cloud_autonomous_moodle === false) {
		result.feeds = {moodle: null};
	} else if (moodleEnabled && data.moodle_cal_prop && data.moodle_cal_prop !== "0") {
		result.feeds = {
			moodle: {
				calProp: data.moodle_cal_prop,
				filterToggles: data.filter_toggles,
			},
		};
	}
	return result;
}

async function runCloudSync(reason: string, allowRemoteCommands = true): Promise<CloudSyncStatus> {
	const config = (await chrome.storage.local.get({
		cloud_sync_enabled: false,
		cloud_sync_url: "",
		cloud_sync_token: "",
		cloud_sync_last: null,
		cloud_sync_lock: 0,
	})) as Pick<
		StorageData,
		"cloud_sync_enabled" | "cloud_sync_url" | "cloud_sync_token" | "cloud_sync_last" | "cloud_sync_lock"
	>;

	if (!config.cloud_sync_enabled) {
		return {
			at: Date.now(),
			ok: false,
			error: "disabled",
			reason,
			counts: null,
			sources: null,
		};
	}

	const isManual = reason === "manual";
	const norm = normalizeCloudSyncUrl(config.cloud_sync_url);
	const token = (config.cloud_sync_token ?? "").trim();

	if (!norm.ok || !token) {
		const status: CloudSyncStatus = {
			at: Date.now(),
			ok: false,
			error: !norm.ok ? norm.error : "missing_token",
			reason,
			counts: null,
			sources: null,
		};
		if (isManual) await saveStorageSafe({cloud_sync_last: status}, "invalid_config");
		return status;
	}

	if (
		allowRemoteCommands &&
		!isManual &&
		config.cloud_sync_last?.at &&
		Date.now() - config.cloud_sync_last.at < MIN_AUTO_SYNC_INTERVAL_MS
	) {
		// Too soon after the previous sync — don't drop a data change, defer it until the spacing allows.
		if (reason === "storage_change") {
			const waitMs = MIN_AUTO_SYNC_INTERVAL_MS - (Date.now() - config.cloud_sync_last.at) + 1_000;
			if (debounceTimer !== null) clearTimeout(debounceTimer);
			debounceTimer = setTimeout(() => {
				debounceTimer = null;
				void TE_cloudSync("storage_change");
			}, waitMs);
		}
		return config.cloud_sync_last;
	}

	if (allowRemoteCommands && config.cloud_sync_lock && Date.now() - config.cloud_sync_lock < STORAGE_LOCK_STALE_MS) {
		return (
			config.cloud_sync_last ?? {
				at: Date.now(),
				ok: false,
				error: "locked",
				reason,
				counts: null,
				sources: null,
			}
		);
	}

	if (debounceTimer !== null) {
		clearTimeout(debounceTimer);
		debounceTimer = null;
	}

	if (allowRemoteCommands) {
		await saveStorageSafe({cloud_sync_lock: Date.now()}, "lock_acquire");
	}
	let gatheredSources: CloudSyncSources | null = null;

	try {
		const gathered = await gatherCloudPayload();
		gatheredSources = gathered.sources;

		const payload: {
			schema: 1;
			client: {version: string; browser: "chrome" | "firefox"};
			generatedAt: number;
			sources: CloudSyncSources;
			assignments: CloudAssignment[];
			courses: {num: string; name: string}[];
			grades?: CalculatorCourse[];
			feeds?: CloudSyncFeeds;
		} = {
			schema: 1,
			client: {
				version: chrome.runtime.getManifest().version,
				browser: detectBrowser(),
			},
			generatedAt: Date.now(),
			sources: gathered.sources,
			assignments: gathered.assignments,
			courses: gathered.courses,
		};
		if (gathered.grades !== undefined) {
			payload.grades = gathered.grades;
		}
		if (gathered.feeds !== undefined) {
			payload.feeds = gathered.feeds;
		}

		const res = await fetchWithTimeout(
			`${norm.url}/api/sync`,
			{
				method: "POST",
				headers: {
					"Authorization": `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify(payload),
			},
			SYNC_TIMEOUT_MS
		);

		let responseData: {
			ok?: boolean;
			error?: string;
			syncedAt?: number;
			counts?: CloudSyncCounts;
			pendingActions?: CloudPendingAction[];
			remoteCommands?: CloudRemoteCommand[];
		} | null = null;
		try {
			responseData = await res.json();
		} catch {
			responseData = null;
		}

		if (res.status === 401) {
			const status: CloudSyncStatus = {
				at: Date.now(),
				ok: false,
				error: "unauthorized",
				reason,
				counts: null,
				sources: gatheredSources,
			};
			await saveStorageSafe({cloud_sync_last: status}, "sync_401");
			return status;
		}

		if (!res.ok || !responseData?.ok) {
			const status: CloudSyncStatus = {
				at: Date.now(),
				ok: false,
				error: responseData?.error ?? `http_${res.status}`,
				reason,
				counts: null,
				sources: gatheredSources,
			};
			await saveStorageSafe({cloud_sync_last: status}, "sync_http_err");
			return status;
		}

		if (Array.isArray(responseData.pendingActions) && responseData.pendingActions.length > 0) {
			const ackIds = await applyPendingActions(responseData.pendingActions);
			if (ackIds.length > 0) {
				await postCloudJsonBestEffort(`${norm.url}/api/actions/ack`, token, {ids: ackIds}, "cloud sync ack");
			}
		}

		const hasSyncGradesCommand =
			allowRemoteCommands &&
			Array.isArray(responseData.remoteCommands) &&
			responseData.remoteCommands.some((cmd) => cmd?.command === "sync_grades");

		const finalStatus: CloudSyncStatus = {
			at: typeof responseData.syncedAt === "number" ? responseData.syncedAt : Date.now(),
			ok: true,
			error: null,
			reason,
			counts: responseData.counts ?? {
				assignments: gathered.assignments.length,
				grades: gathered.grades?.length ?? 0,
				courses: gathered.courses.length,
			},
			sources: gatheredSources,
		};
		await saveStorageSafe({cloud_sync_last: finalStatus}, "sync_ok");

		if (hasSyncGradesCommand) {
			const gradesOk = await executeRemoteSyncGradesCommand(norm.url, token);
			if (gradesOk) {
				return await runCloudSync("pwa_request", false);
			}
		}

		return finalStatus;
	} catch (err) {
		console.error("TechniOne: cloud sync failed —", err);
		const status: CloudSyncStatus = {
			at: Date.now(),
			ok: false,
			error: classifyError(err),
			reason,
			counts: null,
			sources: gatheredSources,
		};
		await saveStorageSafe({cloud_sync_last: status}, "sync_exception");
		return status;
	} finally {
		if (allowRemoteCommands) {
			await saveStorageSafe({cloud_sync_lock: 0}, "lock_release");
		}
	}
}

/** Run a full cloud sync (with concurrency lock and 60s minimum automatic spacing). */
export function TE_cloudSync(reason: string): Promise<CloudSyncStatus> {
	if (activeSyncPromise) return activeSyncPromise;
	activeSyncPromise = runCloudSync(reason).finally(() => {
		activeSyncPromise = null;
	});
	return activeSyncPromise;
}

/** Debounced trigger (~8s) for chrome.storage.onChanged events. */
export function TE_scheduleCloudSync(): void {
	if (Date.now() < suppressStorageUntil) return;
	if (debounceTimer !== null) clearTimeout(debounceTimer);
	debounceTimer = setTimeout(() => {
		debounceTimer = null;
		void TE_cloudSync("storage_change");
	}, STORAGE_DEBOUNCE_MS);
}

/** Verify Worker reachability (/api/health) and Bearer token (/api/dashboard). */
export async function TE_testCloudConnection(
	url: string,
	token: string
): Promise<{ok: boolean; error: string | null; serverTime?: number}> {
	const norm = normalizeCloudSyncUrl(url);
	if (!norm.ok) return {ok: false, error: norm.error};

	const trimmedToken = (token ?? "").trim();
	if (!trimmedToken) return {ok: false, error: "missing_token"};

	try {
		const healthRes = await fetchWithTimeout(`${norm.url}/api/health`, {method: "GET"}, FETCH_TIMEOUT_MS);
		if (!healthRes.ok) return {ok: false, error: `health_http_${healthRes.status}`};
		const healthJson = (await healthRes.json()) as {ok?: boolean};
		if (!healthJson?.ok) return {ok: false, error: "invalid_health_response"};

		const dashRes = await fetchWithTimeout(
			`${norm.url}/api/dashboard`,
			{
				method: "GET",
				headers: {
					"Authorization": `Bearer ${trimmedToken}`,
				},
			},
			FETCH_TIMEOUT_MS
		);
		if (dashRes.status === 401) return {ok: false, error: "unauthorized"};
		if (!dashRes.ok) return {ok: false, error: `dashboard_http_${dashRes.status}`};

		const dashJson = (await dashRes.json()) as {ok?: boolean; serverTime?: number};
		if (!dashJson?.ok) return {ok: false, error: "invalid_dashboard_response"};

		return {ok: true, error: null, serverTime: dashJson.serverTime};
	} catch (err) {
		console.error("TechniOne: cloud connection test failed —", err);
		return {ok: false, error: classifyError(err)};
	}
}
