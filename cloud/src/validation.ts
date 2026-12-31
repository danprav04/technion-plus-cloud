import {DEFAULT_FILTER_TOGGLES, isValidCalProp} from "./feeds";
import type {
	CalculatorCourse,
	ClientInfo,
	CommandCompletePayload,
	CourseItem,
	HWSystem,
	IncomingAssignment,
	MoodleFeedInput,
	MoodleFilterToggles,
	PendingActionType,
	RemoteCommandName,
	SchedulePrefs,
	SourcesMap,
	SourceStatus,
	SyncPayload,
} from "./types";

export const MAX_BODY_BYTES = 1_048_576; // 1 MB
export const ALLOWED_SYSTEMS: ReadonlySet<string> = new Set<HWSystem>(["moodle", "cs", "webwork", "ua"]);
export const ALLOWED_ACTIONS: ReadonlySet<string> = new Set<PendingActionType>(["done", "undone", "pin", "unpin"]);
export const ALLOWED_COMMANDS: ReadonlySet<string> = new Set<RemoteCommandName>(["sync_grades"]);

const LIMITS = {
	maxAssignments: 5000,
	maxCourses: 500,
	maxGrades: 1500,
	maxAckIds: 500,
	uid: 128,
	title: 300,
	description: 500,
	course: 200,
	courseNum: 32,
	url: 1000,
	clientStr: 32,
	errorStr: 300,
	gradeId: 64,
	gradeStr: 64,
	semester: 32,
} as const;

export class ValidationError extends Error {
	readonly status: number;

	constructor(message: string, status = 400) {
		super(message);
		this.name = "ValidationError";
		this.status = status;
	}
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

function clampString(val: string, maxLen: number): string {
	// Strip null bytes so strings cannot truncate or confuse SQLite/display
	const clean = val.replace(/\0/g, "").trim();
	return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function optionalClampedString(val: unknown, maxLen: number, fieldName: string): string | null {
	if (val === null || val === undefined) return null;
	if (typeof val !== "string") {
		throw new ValidationError(`${fieldName} must be a string or null`);
	}
	const clamped = clampString(val, maxLen);
	return clamped.length > 0 ? clamped : null;
}

function validateOptionalUrl(val: unknown): string | null {
	if (val === null || val === undefined) return null;
	if (typeof val !== "string") {
		throw new ValidationError("assignment url must be a string or null");
	}
	const clamped = clampString(val, LIMITS.url);
	if (clamped.length === 0) return null;
	let parsed: URL;
	try {
		parsed = new URL(clamped);
	} catch {
		throw new ValidationError("assignment url is not a valid URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new ValidationError("assignment url must use http or https");
	}
	return clamped;
}

export async function readJsonBodyWithLimit(request: Request): Promise<unknown> {
	const contentLength = request.headers.get("Content-Length");
	if (contentLength !== null) {
		const parsedLen = Number(contentLength);
		if (Number.isFinite(parsedLen) && parsedLen > MAX_BODY_BYTES) {
			throw new ValidationError("payload exceeds 1 MB limit", 413);
		}
	}

	if (!request.body) {
		throw new ValidationError("request body is required");
	}

	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	while (true) {
		const {done, value} = await reader.read();
		if (done) break;
		totalBytes += value.byteLength;
		if (totalBytes > MAX_BODY_BYTES) {
			await reader.cancel().catch(() => {});
			throw new ValidationError("payload exceeds 1 MB limit", 413);
		}
		chunks.push(value);
	}

	const combined = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		combined.set(chunk, offset);
		offset += chunk.byteLength;
	}

	const text = new TextDecoder().decode(combined);
	if (text.trim().length === 0) {
		throw new ValidationError("request body cannot be empty");
	}

	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw new ValidationError("invalid JSON body");
	}
}

export function validateSyncPayload(raw: unknown): SyncPayload {
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}

	if (raw.schema !== 1) {
		throw new ValidationError("schema must be 1");
	}

	if (!isPlainObject(raw.client)) {
		throw new ValidationError("client object is required");
	}
	if (typeof raw.client.version !== "string" || raw.client.version.trim().length === 0) {
		throw new ValidationError("client.version must be a non-empty string");
	}
	if (typeof raw.client.browser !== "string" || raw.client.browser.trim().length === 0) {
		throw new ValidationError("client.browser must be a non-empty string");
	}
	const client: ClientInfo = {
		version: clampString(raw.client.version, LIMITS.clientStr),
		browser: clampString(raw.client.browser, LIMITS.clientStr),
	};

	if (typeof raw.generatedAt !== "number" || !Number.isFinite(raw.generatedAt) || raw.generatedAt < 0) {
		throw new ValidationError("generatedAt must be a non-negative finite number");
	}

	if (!isPlainObject(raw.sources)) {
		throw new ValidationError("sources object is required");
	}
	const sources: SourcesMap = {};
	for (const [sysKey, statusVal] of Object.entries(raw.sources)) {
		if (!ALLOWED_SYSTEMS.has(sysKey)) {
			throw new ValidationError(`unknown source sys: ${sysKey}`);
		}
		if (!isPlainObject(statusVal)) {
			throw new ValidationError(`sources.${sysKey} must be an object`);
		}
		if (typeof statusVal.ok !== "boolean") {
			throw new ValidationError(`sources.${sysKey}.ok must be a boolean`);
		}
		let errStr: string | null = null;
		if (statusVal.error !== undefined && statusVal.error !== null) {
			if (typeof statusVal.error !== "string") {
				throw new ValidationError(`sources.${sysKey}.error must be a string or null`);
			}
			errStr = clampString(statusVal.error, LIMITS.errorStr);
		}
		let count = 0;
		if (statusVal.count !== undefined) {
			if (typeof statusVal.count !== "number" || !Number.isFinite(statusVal.count) || statusVal.count < 0) {
				throw new ValidationError(`sources.${sysKey}.count must be a non-negative number`);
			}
			count = Math.trunc(statusVal.count);
		}
		const entry: SourceStatus = {ok: statusVal.ok, error: errStr, count};
		sources[sysKey as HWSystem] = entry;
	}

	if (!Array.isArray(raw.assignments)) {
		throw new ValidationError("assignments must be an array");
	}
	if (raw.assignments.length > LIMITS.maxAssignments) {
		throw new ValidationError(`assignments exceeds max length of ${LIMITS.maxAssignments}`);
	}

	const assignmentsByUid = new Map<string, IncomingAssignment>();
	for (let i = 0; i < raw.assignments.length; i++) {
		const item = raw.assignments[i];
		if (!isPlainObject(item)) {
			throw new ValidationError(`assignments[${i}] must be an object`);
		}
		if (typeof item.sys !== "string" || !ALLOWED_SYSTEMS.has(item.sys)) {
			throw new ValidationError(`assignments[${i}].sys is unknown`);
		}
		if (typeof item.eventId !== "number" || !Number.isInteger(item.eventId)) {
			throw new ValidationError(`assignments[${i}].eventId must be an integer`);
		}
		if (typeof item.uid !== "string" || item.uid.trim().length === 0) {
			throw new ValidationError(`assignments[${i}].uid must be a non-empty string`);
		}
		const uid = clampString(item.uid, LIMITS.uid);
		const expectedUid = `${item.sys}:${item.eventId}`;
		if (uid !== expectedUid) {
			throw new ValidationError(`assignments[${i}].uid must equal "${expectedUid}"`);
		}
		if (typeof item.title !== "string" || item.title.trim().length === 0) {
			throw new ValidationError(`assignments[${i}].title must be a non-empty string`);
		}
		const title = clampString(item.title, LIMITS.title);
		let description = "";
		if (item.description !== undefined && item.description !== null) {
			if (typeof item.description !== "string") {
				throw new ValidationError(`assignments[${i}].description must be a string`);
			}
			description = clampString(item.description, LIMITS.description);
		}
		const course = optionalClampedString(item.course, LIMITS.course, `assignments[${i}].course`);
		const courseNum = optionalClampedString(item.courseNum, LIMITS.courseNum, `assignments[${i}].courseNum`);

		let dueAt: number | null = null;
		if (item.dueAt !== undefined && item.dueAt !== null) {
			if (typeof item.dueAt !== "number" || !Number.isFinite(item.dueAt)) {
				throw new ValidationError(`assignments[${i}].dueAt must be a finite number or null`);
			}
			dueAt = Math.trunc(item.dueAt);
		}

		if (typeof item.done !== "boolean") {
			throw new ValidationError(`assignments[${i}].done must be a boolean`);
		}
		if (typeof item.pinned !== "boolean") {
			throw new ValidationError(`assignments[${i}].pinned must be a boolean`);
		}
		const url = validateOptionalUrl(item.url);

		assignmentsByUid.set(uid, {
			uid,
			sys: item.sys as HWSystem,
			eventId: item.eventId,
			title,
			description,
			course,
			courseNum,
			dueAt,
			done: item.done,
			pinned: item.pinned,
			url,
		});
	}

	const courses: CourseItem[] = [];
	if (raw.courses !== undefined) {
		if (!Array.isArray(raw.courses)) {
			throw new ValidationError("courses must be an array");
		}
		if (raw.courses.length > LIMITS.maxCourses) {
			throw new ValidationError(`courses exceeds max length of ${LIMITS.maxCourses}`);
		}
		const seenNums = new Map<string, CourseItem>();
		for (let i = 0; i < raw.courses.length; i++) {
			const c = raw.courses[i];
			if (!isPlainObject(c)) {
				throw new ValidationError(`courses[${i}] must be an object`);
			}
			if (typeof c.num !== "string" || c.num.trim().length === 0) {
				throw new ValidationError(`courses[${i}].num must be a non-empty string`);
			}
			if (typeof c.name !== "string" || c.name.trim().length === 0) {
				throw new ValidationError(`courses[${i}].name must be a non-empty string`);
			}
			const num = clampString(c.num, LIMITS.courseNum);
			seenNums.set(num, {num, name: clampString(c.name, LIMITS.course)});
		}
		courses.push(...seenNums.values());
	}

	let grades: CalculatorCourse[] | undefined;
	if (Object.prototype.hasOwnProperty.call(raw, "grades") && raw.grades !== undefined) {
		if (!Array.isArray(raw.grades)) {
			throw new ValidationError("grades must be an array");
		}
		if (raw.grades.length > LIMITS.maxGrades) {
			throw new ValidationError(`grades exceeds max length of ${LIMITS.maxGrades}`);
		}
		const seenGradeIds = new Map<string, CalculatorCourse>();
		for (let i = 0; i < raw.grades.length; i++) {
			const g = raw.grades[i];
			if (!isPlainObject(g)) {
				throw new ValidationError(`grades[${i}] must be an object`);
			}
			if (typeof g.id !== "string" || g.id.trim().length === 0) {
				throw new ValidationError(`grades[${i}].id must be a non-empty string`);
			}
			if (typeof g.num !== "string") {
				throw new ValidationError(`grades[${i}].num must be a string`);
			}
			if (typeof g.name !== "string" || g.name.trim().length === 0) {
				throw new ValidationError(`grades[${i}].name must be a non-empty string`);
			}
			if (typeof g.points !== "number" || !Number.isFinite(g.points) || g.points < 0) {
				throw new ValidationError(`grades[${i}].points must be a non-negative finite number`);
			}
			if (typeof g.binary !== "boolean") {
				throw new ValidationError(`grades[${i}].binary must be a boolean`);
			}
			let gradeVal: number | string;
			if (g.binary) {
				if (typeof g.grade !== "string" || g.grade.trim().length === 0) {
					throw new ValidationError(`grades[${i}].grade must be a non-empty string when binary is true`);
				}
				gradeVal = clampString(g.grade, LIMITS.gradeStr);
			} else {
				if (typeof g.grade !== "number" || !Number.isFinite(g.grade)) {
					throw new ValidationError(`grades[${i}].grade must be a finite number when binary is false`);
				}
				gradeVal = g.grade;
			}
			if (typeof g.year !== "number" || !Number.isInteger(g.year)) {
				throw new ValidationError(`grades[${i}].year must be an integer`);
			}
			if (typeof g.semester !== "string" || g.semester.trim().length === 0) {
				throw new ValidationError(`grades[${i}].semester must be a non-empty string`);
			}
			if (typeof g.perm_ignored !== "boolean") {
				throw new ValidationError(`grades[${i}].perm_ignored must be a boolean`);
			}
			if (typeof g.selected !== "boolean") {
				throw new ValidationError(`grades[${i}].selected must be a boolean`);
			}
			const id = clampString(g.id, LIMITS.gradeId);
			seenGradeIds.set(id, {
				id,
				num: clampString(g.num, LIMITS.courseNum),
				name: clampString(g.name, LIMITS.course),
				points: g.points,
				binary: g.binary,
				grade: gradeVal,
				year: g.year,
				semester: clampString(g.semester, LIMITS.semester),
				perm_ignored: g.perm_ignored,
				selected: g.selected,
			});
		}
		grades = Array.from(seenGradeIds.values());
	}

	let feeds: {moodle?: MoodleFeedInput | null} | undefined;
	if (Object.prototype.hasOwnProperty.call(raw, "feeds") && raw.feeds !== undefined) {
		if (!isPlainObject(raw.feeds)) {
			throw new ValidationError("feeds must be an object");
		}
		for (const key of Object.keys(raw.feeds)) {
			if (key !== "moodle") {
				throw new ValidationError(`unknown feed source: ${key}`);
			}
		}
		feeds = {};
		if (Object.prototype.hasOwnProperty.call(raw.feeds, "moodle") && raw.feeds.moodle !== undefined) {
			if (raw.feeds.moodle === null) {
				feeds.moodle = null;
			} else {
				if (!isPlainObject(raw.feeds.moodle)) {
					throw new ValidationError("feeds.moodle must be an object or null");
				}
				const m = raw.feeds.moodle;
				if (typeof m.calProp !== "string" || !isValidCalProp(m.calProp.trim())) {
					throw new ValidationError("feeds.moodle.calProp is invalid");
				}
				const toggles: MoodleFilterToggles = {...DEFAULT_FILTER_TOGGLES};
				if (m.filterToggles !== undefined && m.filterToggles !== null) {
					if (!isPlainObject(m.filterToggles)) {
						throw new ValidationError("feeds.moodle.filterToggles must be an object");
					}
					for (const k of ["appeals", "zooms", "attendance", "reserveDuty"] as const) {
						if (m.filterToggles[k] !== undefined) {
							if (typeof m.filterToggles[k] !== "boolean") {
								throw new ValidationError(`feeds.moodle.filterToggles.${k} must be a boolean`);
							}
							toggles[k] = m.filterToggles[k] as boolean;
						}
					}
				}
				feeds.moodle = {
					calProp: m.calProp.trim(),
					filterToggles: toggles,
				};
			}
		}
	}

	return {
		schema: 1,
		client,
		generatedAt: Math.trunc(raw.generatedAt),
		sources,
		assignments: Array.from(assignmentsByUid.values()),
		courses,
		grades,
		feeds,
	};
}

export function validateAckPayload(raw: unknown): number[] {
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	if (!Array.isArray(raw.ids)) {
		throw new ValidationError("ids must be an array");
	}
	if (raw.ids.length > LIMITS.maxAckIds) {
		throw new ValidationError(`ids exceeds max length of ${LIMITS.maxAckIds}`);
	}
	const uniqueIds = new Set<number>();
	for (let i = 0; i < raw.ids.length; i++) {
		const id = raw.ids[i];
		if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
			throw new ValidationError(`ids[${i}] must be a positive integer`);
		}
		uniqueIds.add(id);
	}
	return Array.from(uniqueIds);
}

export function validateActionPayload(raw: unknown): {
	uid: string;
	action: PendingActionType;
	source: "pwa" | "extension";
} {
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	if (typeof raw.uid !== "string" || raw.uid.trim().length === 0) {
		throw new ValidationError("uid must be a non-empty string");
	}
	if (typeof raw.action !== "string" || !ALLOWED_ACTIONS.has(raw.action)) {
		throw new ValidationError("action must be one of: done, undone, pin, unpin");
	}
	let source: "pwa" | "extension" = "pwa";
	if (raw.source !== undefined && raw.source !== null) {
		if (raw.source !== "pwa" && raw.source !== "extension") {
			throw new ValidationError("source must be one of: pwa, extension");
		}
		source = raw.source;
	}
	return {
		uid: clampString(raw.uid, LIMITS.uid),
		action: raw.action as PendingActionType,
		source,
	};
}

const BASE64URL_RE = /^[A-Za-z0-9\-_]+=*$/;

export async function readOptionalJsonBodyWithLimit(request: Request): Promise<unknown> {
	const contentLength = request.headers.get("Content-Length");
	if (contentLength === "0") return {};
	if (!request.body) return {};
	return readJsonBodyWithLimit(request);
}

export function validateSubscribePayload(raw: unknown): {
	endpoint: string;
	p256dh: string;
	auth: string;
	userAgent: string | null;
} {
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	if (!isPlainObject(raw.subscription)) {
		throw new ValidationError("subscription object is required");
	}
	const sub = raw.subscription;
	if (typeof sub.endpoint !== "string" || sub.endpoint.trim().length === 0) {
		throw new ValidationError("subscription.endpoint must be a non-empty string");
	}
	const endpoint = clampString(sub.endpoint, 2048);
	if (sub.endpoint.trim().length > 2048) {
		throw new ValidationError("subscription.endpoint exceeds 2048 chars");
	}
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(endpoint);
	} catch {
		throw new ValidationError("subscription.endpoint must be a valid URL");
	}
	if (parsedUrl.protocol !== "https:") {
		throw new ValidationError("subscription.endpoint must use https");
	}

	if (!isPlainObject(sub.keys)) {
		throw new ValidationError("subscription.keys object is required");
	}
	if (typeof sub.keys.p256dh !== "string" || !BASE64URL_RE.test(sub.keys.p256dh.trim())) {
		throw new ValidationError("subscription.keys.p256dh must be a base64url string");
	}
	const p256dh = sub.keys.p256dh.trim();
	if (p256dh.length < 16 || p256dh.length > 512) {
		throw new ValidationError("subscription.keys.p256dh length is invalid");
	}

	if (typeof sub.keys.auth !== "string" || !BASE64URL_RE.test(sub.keys.auth.trim())) {
		throw new ValidationError("subscription.keys.auth must be a base64url string");
	}
	const auth = sub.keys.auth.trim();
	if (auth.length < 8 || auth.length > 256) {
		throw new ValidationError("subscription.keys.auth length is invalid");
	}

	const userAgent = optionalClampedString(raw.userAgent, 300, "userAgent");
	return {endpoint, p256dh, auth, userAgent};
}

export function validateUnsubscribePayload(raw: unknown): {endpoint: string} {
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	if (typeof raw.endpoint !== "string" || raw.endpoint.trim().length === 0) {
		throw new ValidationError("endpoint must be a non-empty string");
	}
	return {endpoint: clampString(raw.endpoint, 2048)};
}

export function validatePushPrefsPayload(raw: unknown): {
	notifyNew?: boolean;
	notify24h?: boolean;
	notify3h?: boolean;
	notify1h?: boolean;
} {
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	const out: {
		notifyNew?: boolean;
		notify24h?: boolean;
		notify3h?: boolean;
		notify1h?: boolean;
	} = {};
	for (const key of ["notifyNew", "notify24h", "notify3h", "notify1h"] as const) {
		if (raw[key] !== undefined) {
			if (typeof raw[key] !== "boolean") {
				throw new ValidationError(`${key} must be a boolean`);
			}
			out[key] = raw[key] as boolean;
		}
	}
	return out;
}

export function validatePushTestPayload(raw: unknown): {endpoint?: string} {
	if (raw === undefined || raw === null) return {};
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	if (raw.endpoint === undefined || raw.endpoint === null) return {};
	if (typeof raw.endpoint !== "string" || raw.endpoint.trim().length === 0) {
		throw new ValidationError("endpoint must be a non-empty string");
	}
	return {endpoint: clampString(raw.endpoint, 2048)};
}

export function validateCloudSyncPayload(raw: unknown): {force: boolean} {
	if (raw === undefined || raw === null) return {force: false};
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	if (raw.force !== undefined && typeof raw.force !== "boolean") {
		throw new ValidationError("force must be a boolean");
	}
	return {force: Boolean(raw.force)};
}

function optionalNonNegativeInt(val: unknown, fieldName: string): number | undefined {
	if (val === undefined || val === null) return undefined;
	if (typeof val !== "number" || !Number.isFinite(val) || !Number.isInteger(val) || val < 0) {
		throw new ValidationError(`${fieldName} must be a non-negative integer`);
	}
	return val;
}

export function validateCommandCompletePayload(raw: unknown): CommandCompletePayload {
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	if (typeof raw.command !== "string" || !ALLOWED_COMMANDS.has(raw.command)) {
		throw new ValidationError("command must be one of: sync_grades");
	}
	if (typeof raw.ok !== "boolean") {
		throw new ValidationError("ok must be a boolean");
	}

	const gradedCourses = optionalNonNegativeInt(raw.gradedCourses, "gradedCourses");
	const added = optionalNonNegativeInt(raw.added, "added");
	const updated = optionalNonNegativeInt(raw.updated, "updated");
	const error = optionalClampedString(raw.error, LIMITS.errorStr, "error");

	return {
		command: raw.command as RemoteCommandName,
		ok: raw.ok,
		...(gradedCourses !== undefined ? {gradedCourses} : {}),
		...(added !== undefined ? {added} : {}),
		...(updated !== undefined ? {updated} : {}),
		error,
	};
}

export function validateSchedulePrefsPayload(raw: unknown): Partial<SchedulePrefs> {
	if (!isPlainObject(raw)) {
		throw new ValidationError("body must be a JSON object");
	}
	const out: Partial<SchedulePrefs> = {};

	if (raw.selectedGroups !== undefined) {
		if (!isPlainObject(raw.selectedGroups)) {
			throw new ValidationError("selectedGroups must be an object");
		}
		const courseEntries = Object.entries(raw.selectedGroups);
		if (courseEntries.length > 60) {
			throw new ValidationError("selectedGroups exceeds max courses limit");
		}
		const cleanSelected: SchedulePrefs["selectedGroups"] = {};
		for (const [courseNumRaw, slotsVal] of courseEntries) {
			const courseNum = courseNumRaw.trim();
			if (!/^\d{8}$/.test(courseNum)) {
				throw new ValidationError(`invalid courseNum in selectedGroups: ${courseNum}`);
			}
			if (!isPlainObject(slotsVal)) {
				throw new ValidationError(`selectedGroups.${courseNum} must be an object`);
			}
			const cleanSlots: Record<string, number | number[] | "hidden"> = {};
			const slotEntries = Object.entries(slotsVal);
			if (slotEntries.length > 20) {
				throw new ValidationError(`selectedGroups.${courseNum} exceeds max slots limit`);
			}
			for (const [slotKeyRaw, pickVal] of slotEntries) {
				const slotKey = clampString(slotKeyRaw, 64);
				if (!slotKey) continue;
				if (pickVal === "hidden") {
					cleanSlots[slotKey] = "hidden";
				} else if (typeof pickVal === "number" && Number.isInteger(pickVal) && pickVal > 0 && pickVal <= 9999) {
					cleanSlots[slotKey] = pickVal;
				} else if (Array.isArray(pickVal)) {
					if (pickVal.length === 0 || pickVal.length > 10) {
						throw new ValidationError(`invalid multi-group selection length for ${courseNum}.${slotKey}`);
					}
					const uniqueIds = new Set<number>();
					for (const rawId of pickVal) {
						if (typeof rawId !== "number" || !Number.isInteger(rawId) || rawId <= 0 || rawId > 9999) {
							throw new ValidationError(`invalid group id in ${courseNum}.${slotKey}`);
						}
						uniqueIds.add(rawId);
					}
					const sortedIds = Array.from(uniqueIds).sort((a, b) => a - b);
					cleanSlots[slotKey] = sortedIds.length === 1 ? sortedIds[0] : sortedIds;
				} else {
					throw new ValidationError(`invalid group selection for ${courseNum}.${slotKey}`);
				}
			}
			if (Object.keys(cleanSlots).length > 0) {
				cleanSelected[courseNum] = cleanSlots;
			}
		}
		out.selectedGroups = cleanSelected;
	}

	for (const key of ["hiddenCourses", "manualCourses"] as const) {
		if (raw[key] !== undefined) {
			if (!Array.isArray(raw[key])) {
				throw new ValidationError(`${key} must be an array`);
			}
			if ((raw[key] as unknown[]).length > 60) {
				throw new ValidationError(`${key} exceeds max length of 60`);
			}
			const unique = new Set<string>();
			for (let i = 0; i < (raw[key] as unknown[]).length; i++) {
				const item = (raw[key] as unknown[])[i];
				if (typeof item !== "string" || !/^\d{8}$/.test(item.trim())) {
					throw new ValidationError(`${key}[${i}] must be an 8-digit course number`);
				}
				unique.add(item.trim());
			}
			out[key] = Array.from(unique).sort();
		}
	}

	return out;
}
