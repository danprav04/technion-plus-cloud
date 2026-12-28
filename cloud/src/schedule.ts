import {extractCourseDigits, getSapCourseCandidates, isNumericCourseName} from "./courses";
import {buildPortalExUrl, CATALOG_BASE, fetchWithTimeout, resolveActiveSemester, type ActiveSemester} from "./exams";
import type {
	CourseItem,
	CourseScheduleRow,
	CourseTermRow,
	Env,
	GradeRow,
	ScheduleCatalogSearchHit,
	ScheduleCourseItem,
	ScheduleCourseMeta,
	ScheduleCourseOrigin,
	ScheduleDashboardPayload,
	ScheduleLessonUnit,
	ScheduleMeeting,
	SchedulePrefs,
	SchedulePrefsRow,
	ScheduleSyncMetaRow,
	ScheduleSyncSource,
	ScheduleSyncSummary,
} from "./types";

const CHEESEFORK_BASE = "https://sap.cheesefork.cf";
const CALENDAR_EVENTS_URL = "https://michael-maltsev.github.io/technion-calendar-events/latest.json";

const CATALOG_TIMEOUT_MS = 12_000;
const CALENDAR_TIMEOUT_MS = 6_000;

const SCHEDULE_REFRESH_OK_MS = 6 * 3_600_000; // 6h when active courses unchanged
const SCHEDULE_REFRESH_ERR_MS = 30 * 60_000; // 30m backoff on error
const SCHEDULE_FORCE_COOLDOWN_MS = 15_000; // 15s cooldown on manual refresh
const SEARCH_INDEX_TTL_MS = 30 * 60_000; // 30m isolate-level search index cache

const DAY_MAP: Record<string, number> = {
	ראשון: 0,
	שני: 1,
	שלישי: 2,
	רביעי: 3,
	חמישי: 4,
	שישי: 5,
	שבת: 6,
};

const SLOT_TYPE_ORDER: Record<string, number> = {
	הרצאה: 0,
	תרגול: 1,
	מעבדה: 2,
	סדנה: 3,
	סמינר: 4,
	פרויקט: 5,
	ספורט: 6,
};

interface CachedSearchIndex {
	key: string;
	at: number;
	source: ScheduleSyncSource;
	items: ScheduleCatalogSearchHit[];
}

interface AcademicCalendarWindow {
	startDate: string | null;
	endDate: string | null;
	daysOff: string[];
}

let searchIndexCache: CachedSearchIndex | null = null;

function toSapNum8(raw: string | null | undefined): string | null {
	const digits = extractCourseDigits(raw);
	if (!digits) return null;
	const sap = getSapCourseCandidates(digits)[0];
	return sap && /^\d{8}$/.test(sap) ? sap : null;
}

function semCodeToRank(perid: string): number {
	if (perid === "200") return 1;
	if (perid === "201") return 2;
	if (perid === "202") return 3;
	return 0;
}

function gradeSemToRank(semester: string): number {
	const s = (semester ?? "").trim();
	if (s === "חורף") return 1;
	if (s === "אביב") return 2;
	if (s === "קיץ") return 3;
	return 0;
}

function toCalendarEventsKey(semester: ActiveSemester): string {
	const idx = semCodeToRank(semester.perid);
	return `${semester.peryr}0${idx}`;
}

function parseTimeToMinutes(timeStr: string): number | null {
	const m = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
	if (!m) return null;
	const h = Number(m[1]);
	const min = Number(m[2]);
	if (h < 0 || h > 23 || min < 0 || min > 59) return null;
	return h * 60 + min;
}

function parseTimeRange(raw: unknown): {start: string; end: string; startMin: number; endMin: number} | null {
	if (typeof raw !== "string") return null;
	const m = /^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/.exec(raw.trim());
	if (!m) return null;
	const startMin = parseTimeToMinutes(m[1]);
	const endMin = parseTimeToMinutes(m[2]);
	if (startMin === null || endMin === null || endMin <= startMin) return null;
	return {start: m[1], end: m[2], startMin, endMin};
}

function isPassingGradeRow(row: GradeRow): boolean {
	if (row.is_binary) {
		const g = String(row.grade ?? "").trim();
		return g === "עובר" || g === "פטור" || g === "פטור עם ניקוד";
	}
	const num = Number(row.grade);
	return Number.isFinite(num) && num >= 55;
}

/**
 * Determine whether a grade row belongs to a strictly earlier academic semester than `semester`.
 * Note: Technion grade records store `year = peryr + 1` (e.g. Winter 2026–2027 = year 2027, "חורף").
 */
function isStrictlyEarlierPassedGrade(row: GradeRow, semester: ActiveSemester): boolean {
	if (!isPassingGradeRow(row)) return false;
	const activeGradeYear = Number(semester.peryr) + 1;
	const activeRank = semCodeToRank(semester.perid);
	const rowRank = gradeSemToRank(row.semester);
	if (!rowRank || !activeRank) return false;
	return row.year < activeGradeYear || (row.year === activeGradeYear && rowRank < activeRank);
}

function dateKeyToUtcMs(dateKey: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
	if (!m) return null;
	return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fallbackSemesterWindowMs(semester: ActiveSemester): {startMs: number; endMs: number} {
	const y = Number(semester.peryr);
	if (semester.perid === "200") {
		return {
			startMs: Date.UTC(y, 9, 1), // Oct 1
			endMs: Date.UTC(y + 1, 2, 31), // Mar 31
		};
	}
	if (semester.perid === "201") {
		return {
			startMs: Date.UTC(y + 1, 2, 1), // Mar 1
			endMs: Date.UTC(y + 1, 7, 31), // Aug 31
		};
	}
	return {
		startMs: Date.UTC(y + 1, 6, 15), // Jul 15
		endMs: Date.UTC(y + 1, 10, 5), // Nov 5
	};
}

/**
 * Fetch the CheeseFork course catalog JSON text (`courses_{peryr}_{perid}.json`),
 * trying `sap.cheesefork.cf` first and falling back to `technion-sap-info-fetcher` `gh-pages`.
 */
async function fetchCatalogRaw(
	semester: ActiveSemester
): Promise<{ok: true; text: string; source: ScheduleSyncSource} | {ok: false; error: string}> {
	if (!/^\d{4}$/.test(semester.peryr) || !/^(200|201|202)$/.test(semester.perid)) {
		return {ok: false, error: "invalid_semester"};
	}
	const fileName = `courses_${semester.peryr}_${semester.perid}.json`;
	const candidates: Array<{url: string; source: ScheduleSyncSource}> = [
		{url: `${CHEESEFORK_BASE}/${fileName}`, source: "cheesefork"},
		{url: `${CATALOG_BASE}/${fileName}`, source: "github"},
	];

	const errors: string[] = [];
	for (const cand of candidates) {
		try {
			const res = await fetchWithTimeout(
				cand.url,
				{Accept: "application/json", "User-Agent": "TechnionPlusCloud/1.0"},
				CATALOG_TIMEOUT_MS
			);
			if (!res.ok) {
				errors.push(`${cand.source}_http_${res.status}`);
				continue;
			}
			const text = await res.text();
			if (!text.trimStart().startsWith("[")) {
				errors.push(`${cand.source}_bad_format`);
				continue;
			}
			return {ok: true, text, source: cand.source};
		} catch (err) {
			errors.push(
				err instanceof Error && err.name === "AbortError" ? `${cand.source}_timeout` : `${cand.source}_network`
			);
		}
	}
	return {ok: false, error: errors.join(";") || "catalog_fetch_failed"};
}

async function fetchAcademicCalendarWindow(semester: ActiveSemester): Promise<AcademicCalendarWindow> {
	const key = toCalendarEventsKey(semester);
	try {
		const res = await fetchWithTimeout(
			CALENDAR_EVENTS_URL,
			{Accept: "application/json", "User-Agent": "TechnionPlusCloud/1.0"},
			CALENDAR_TIMEOUT_MS
		);
		if (res.ok) {
			const json = (await res.json()) as Record<
				string,
				{startDate?: unknown; endDate?: unknown; daysOff?: unknown}
			>;
			const entry = json?.[key];
			if (entry && typeof entry === "object") {
				const startDate =
					typeof entry.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.startDate)
						? entry.startDate
						: null;
				const endDate =
					typeof entry.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.endDate)
						? entry.endDate
						: null;
				const daysOff = Array.isArray(entry.daysOff)
					? entry.daysOff
							.filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d))
							.sort()
					: [];
				if (startDate || endDate || daysOff.length > 0) {
					return {startDate, endDate, daysOff};
				}
			}
		}
	} catch {
		// Fall through to last_semesters.json fallback
	}

	// Fallback to CheeseFork's last_semesters.json for start/end
	for (const base of [CHEESEFORK_BASE, CATALOG_BASE]) {
		try {
			const res = await fetchWithTimeout(
				`${base}/last_semesters.json`,
				{Accept: "application/json", "User-Agent": "TechnionPlusCloud/1.0"},
				CALENDAR_TIMEOUT_MS
			);
			if (!res.ok) continue;
			const rows = (await res.json()) as Array<{
				year?: unknown;
				semester?: unknown;
				start?: unknown;
				end?: unknown;
			}>;
			if (!Array.isArray(rows)) continue;
			const match = rows.find(
				(r) => String(r.year) === semester.peryr && String(r.semester) === semester.perid
			);
			if (match) {
				return {
					startDate:
						typeof match.start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(match.start)
							? match.start
							: null,
					endDate:
						typeof match.end === "string" && /^\d{4}-\d{2}-\d{2}$/.test(match.end) ? match.end : null,
					daysOff: [],
				};
			}
		} catch {
			// continue
		}
	}

	return {startDate: null, endDate: null, daysOff: []};
}

/**
 * Extract the full `{ "general": {...}, "schedule": [...] }` root JSON object enclosing
 * `keyIdx` while respecting JSON strings/escapes, avoiding a full 2.9 MB `JSON.parse`.
 */
function extractRootCourseObjectAround(text: string, keyIdx: number): Record<string, unknown> | null {
	const generalKeyIdx = text.lastIndexOf('"general":', keyIdx);
	if (generalKeyIdx === -1) return null;

	let rootStart = -1;
	for (let i = generalKeyIdx - 1; i >= 0; i--) {
		const ch = text.charCodeAt(i);
		if (ch === 32 || ch === 9 || ch === 10 || ch === 13) continue;
		if (ch === 123 /* { */) {
			rootStart = i;
		}
		break;
	}
	if (rootStart === -1) return null;

	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let i = rootStart; i < text.length; i++) {
		const ch = text.charCodeAt(i);
		if (inString) {
			if (escaped) {
				escaped = false;
			} else if (ch === 92 /* \ */) {
				escaped = true;
			} else if (ch === 34 /* " */) {
				inString = false;
			}
			continue;
		}
		if (ch === 34 /* " */) {
			inString = true;
		} else if (ch === 123 /* { */) {
			depth++;
		} else if (ch === 125 /* } */) {
			depth--;
			if (depth === 0) {
				try {
					const parsed = JSON.parse(text.slice(rootStart, i + 1));
					return parsed && typeof parsed === "object" && !Array.isArray(parsed)
						? (parsed as Record<string, unknown>)
						: null;
				} catch {
					return null;
				}
			}
		}
	}
	return null;
}

function readJsonStringField(slice: string, key: string): string {
	const marker = `"${key}": "`;
	const idx = slice.indexOf(marker);
	if (idx === -1) return "";
	let out = "";
	let i = idx + marker.length;
	while (i < slice.length) {
		const ch = slice[i];
		if (ch === "\\") {
			const next = slice[i + 1];
			if (next === undefined) break;
			if (next === "n") out += " ";
			else if (next === "t") out += " ";
			else if (next === "u" && i + 5 < slice.length) {
				const code = parseInt(slice.slice(i + 2, i + 6), 16);
				if (!Number.isNaN(code)) out += String.fromCharCode(code);
				i += 4;
			} else {
				out += next;
			}
			i += 2;
			continue;
		}
		if (ch === '"') break;
		out += ch;
		i++;
	}
	return out.trim();
}

function buildCompactSearchIndex(rawText: string): ScheduleCatalogSearchHit[] {
	const items: ScheduleCatalogSearchHit[] = [];
	const marker = '"מספר מקצוע": "';
	let pos = 0;

	while (pos < rawText.length) {
		const idx = rawText.indexOf(marker, pos);
		if (idx === -1) break;
		const numStart = idx + marker.length;
		const numEnd = rawText.indexOf('"', numStart);
		if (numEnd === -1) break;
		const courseNum = rawText.slice(numStart, numEnd).trim();
		const nextIdx = rawText.indexOf(marker, numEnd + 1);
		const blockEnd = nextIdx === -1 ? rawText.length : nextIdx;
		const chunk = rawText.slice(idx, blockEnd);

		if (/^\d{8}$/.test(courseNum)) {
			const courseName = readJsonStringField(chunk, "שם מקצוע");
			const faculty = readJsonStringField(chunk, "פקולטה");
			const ptsStr = readJsonStringField(chunk, "נקודות");
			const pts = parseFloat(ptsStr);
			const schedIdx = chunk.indexOf('"schedule":');
			let hasSchedule = false;
			if (schedIdx !== -1) {
				const schedTail = chunk.slice(schedIdx + 11, schedIdx + 40).trimStart();
				hasSchedule = schedTail.startsWith("[") && !schedTail.startsWith("[]");
			}
			if (courseName) {
				items.push({
					courseNum,
					courseName,
					points: Number.isFinite(pts) ? pts : 0,
					faculty,
					hasSchedule,
				});
			}
		}

		pos = nextIdx === -1 ? rawText.length : nextIdx;
	}

	return items;
}

function normalizeCheeseForkLessons(courseNum: string, rawSchedule: unknown): ScheduleLessonUnit[] {
	if (!Array.isArray(rawSchedule) || rawSchedule.length === 0) return [];
	const isSport = /^03940[89]\d\d$/.test(courseNum);

	const unitsMap = new Map<
		string,
		{
			slotKey: string;
			type: string;
			eventId: number;
			groupSet: Set<number>;
			meetingMap: Map<string, ScheduleMeeting>;
		}
	>();

	for (const entry of rawSchedule) {
		if (!entry || typeof entry !== "object") continue;
		const row = entry as Record<string, unknown>;
		const dayName = typeof row["יום"] === "string" ? row["יום"].trim() : "";
		if (!Object.prototype.hasOwnProperty.call(DAY_MAP, dayName)) continue;
		const day = DAY_MAP[dayName];

		const time = parseTimeRange(row["שעה"]);
		if (!time) continue;

		const rawType = typeof row["סוג"] === "string" ? row["סוג"].trim() : "שיעור";
		const type = rawType || "שיעור";
		const slotKey = isSport ? "ספורט" : type;

		const rawEventId = Number(row["מס."]);
		const rawGroup = Number(row["קבוצה"]);
		const eventId = Number.isInteger(rawEventId) && rawEventId > 0 ? rawEventId : Number.isInteger(rawGroup) && rawGroup > 0 ? rawGroup : 1;

		const unitKey = `${slotKey}|${eventId}`;
		let unit = unitsMap.get(unitKey);
		if (!unit) {
			unit = {
				slotKey,
				type,
				eventId,
				groupSet: new Set<number>(),
				meetingMap: new Map<string, ScheduleMeeting>(),
			};
			unitsMap.set(unitKey, unit);
		}
		if (Number.isInteger(rawGroup) && rawGroup > 0) {
			unit.groupSet.add(rawGroup);
		}

		const building = typeof row["בניין"] === "string" ? row["בניין"].trim() : "";
		const roomNum = Number(row["חדר"]);
		const room = Number.isInteger(roomNum) && roomNum > 0 ? roomNum : null;
		const staff =
			typeof row["מרצה/מתרגל"] === "string"
				? row["מרצה/מתרגל"].replace(/\r?\n/g, ", ").trim()
				: "";

		const meetingKey = `${day}|${time.startMin}|${time.endMin}|${building}|${room ?? ""}|${staff}`;
		if (!unit.meetingMap.has(meetingKey)) {
			unit.meetingMap.set(meetingKey, {
				day,
				start: time.start,
				end: time.end,
				startMin: time.startMin,
				endMin: time.endMin,
				building,
				room,
				staff,
			});
		}
	}

	const units: ScheduleLessonUnit[] = Array.from(unitsMap.values()).map((u) => ({
		slotKey: u.slotKey,
		type: u.type,
		eventId: u.eventId,
		groups: Array.from(u.groupSet).sort((a, b) => a - b),
		meetings: Array.from(u.meetingMap.values()).sort((a, b) => a.day - b.day || a.startMin - b.startMin),
	}));

	units.sort((a, b) => {
		const orderA = SLOT_TYPE_ORDER[a.slotKey] ?? 99;
		const orderB = SLOT_TYPE_ORDER[b.slotKey] ?? 99;
		if (orderA !== orderB) return orderA - orderB;
		if (a.slotKey !== b.slotKey) return a.slotKey.localeCompare(b.slotKey, "he");
		return a.eventId - b.eventId;
	});

	return units;
}

function parseRawCourseMeta(general: Record<string, unknown>): ScheduleCourseMeta {
	const moedA = typeof general["מועד א"] === "string" && general["מועד א"].trim() ? general["מועד א"].trim() : null;
	const moedB = typeof general["מועד ב"] === "string" && general["מועד ב"].trim() ? general["מועד ב"].trim() : null;
	const midterms: string[] = [];
	for (const key of ["בוחן מועד א", "בוחן מועד ב", "בוחן מועד ג"]) {
		const val = general[key];
		if (typeof val === "string" && val.trim()) {
			midterms.push(`${key}: ${val.trim()}`);
		}
	}
	return {moedA, moedB, midterms};
}

interface ParsedCatalogCourse {
	courseNum: string;
	courseName: string;
	points: number;
	faculty: string;
	notes: string;
	lessons: ScheduleLessonUnit[];
	meta: ScheduleCourseMeta;
}

function extractCoursesFromCatalog(rawText: string, courseNums8: string[]): ParsedCatalogCourse[] {
	const results: ParsedCatalogCourse[] = [];
	for (const num8 of courseNums8) {
		const marker = `"מספר מקצוע": "${num8}"`;
		let searchFrom = 0;
		let root: Record<string, unknown> | null = null;
		while (searchFrom < rawText.length) {
			const idx = rawText.indexOf(marker, searchFrom);
			if (idx === -1) break;
			root = extractRootCourseObjectAround(rawText, idx);
			if (root) break;
			searchFrom = idx + marker.length;
		}
		if (!root) continue;

		const general =
			root.general && typeof root.general === "object" && !Array.isArray(root.general)
				? (root.general as Record<string, unknown>)
				: null;
		if (!general) continue;

		const rawName = typeof general["שם מקצוע"] === "string" ? general["שם מקצוע"].trim() : "";
		if (!rawName || isNumericCourseName(rawName)) continue;

		const ptsRaw = typeof general["נקודות"] === "string" ? parseFloat(general["נקודות"]) : Number(general["נקודות"]);
		const points = Number.isFinite(ptsRaw) && ptsRaw >= 0 ? ptsRaw : 0;
		const faculty = typeof general["פקולטה"] === "string" ? general["פקולטה"].trim() : "";
		const notes = typeof general["הערות"] === "string" ? general["הערות"].trim().slice(0, 800) : "";
		const lessons = normalizeCheeseForkLessons(num8, root.schedule);
		const meta = parseRawCourseMeta(general);

		results.push({
			courseNum: num8,
			courseName: rawName,
			points,
			faculty,
			notes,
			lessons,
			meta,
		});
	}
	return results;
}

export function parseSchedulePrefsRow(row: SchedulePrefsRow | null | undefined): SchedulePrefs {
	const fallback: SchedulePrefs = {selectedGroups: {}, hiddenCourses: [], manualCourses: []};
	if (!row) return fallback;

	let selectedGroups: SchedulePrefs["selectedGroups"] = {};
	try {
		const parsed = JSON.parse(row.selected_groups_json);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			selectedGroups = parsed as SchedulePrefs["selectedGroups"];
		}
	} catch {
		selectedGroups = {};
	}

	let hiddenCourses: string[] = [];
	try {
		const parsed = JSON.parse(row.hidden_courses_json);
		if (Array.isArray(parsed)) {
			hiddenCourses = parsed.filter((x): x is string => typeof x === "string" && /^\d{8}$/.test(x));
		}
	} catch {
		hiddenCourses = [];
	}

	let manualCourses: string[] = [];
	try {
		const parsed = JSON.parse(row.manual_courses_json);
		if (Array.isArray(parsed)) {
			manualCourses = parsed.filter((x): x is string => typeof x === "string" && /^\d{8}$/.test(x));
		}
	} catch {
		manualCourses = [];
	}

	return {
		selectedGroups,
		hiddenCourses: Array.from(new Set(hiddenCourses)),
		manualCourses: Array.from(new Set(manualCourses)),
	};
}

function parseDaysOffJson(raw: string | null | undefined): string[] {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((x): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x))
			: [];
	} catch {
		return [];
	}
}

export function mapScheduleSyncSummary(row: ScheduleSyncMetaRow | null | undefined): ScheduleSyncSummary {
	return {
		lastRunAt: row?.last_run_at ?? null,
		lastOk: row?.last_ok !== null && row?.last_ok !== undefined ? Boolean(row.last_ok) : null,
		lastSource: row?.last_source ?? null,
		lastError: row?.last_error ?? null,
		lastCount: row?.last_count ?? null,
		peryr: row?.peryr ?? null,
		perid: row?.perid ?? null,
	};
}

interface CandidateCourseMapResult {
	origins: Map<string, ScheduleCourseOrigin>;
	sortedNums: string[];
}

/**
 * Automatically combine Moodle course signals with manual overrides to decide which
 * 8-digit courses belong to the active semester timetable:
 *  1. `course_terms` matching active (peryr, perid) -> `moodle_term` (highest confidence)
 *  2. `assignments` with `due_at` inside active semester window -> `active_assignment`
 *  3. `courses` table minus courses tagged solely to another semester or already passed in an earlier semester -> `moodle_course`
 *  4. `schedule_prefs.manualCourses` -> `manual`
 */
export function collectCandidateScheduleCourses(params: {
	semester: ActiveSemester;
	semesterStart: string | null;
	semesterEnd: string | null;
	courseRows: CourseItem[];
	assignmentRows: Array<{course_num: string | null; due_at: number | null}>;
	courseTermRows: CourseTermRow[];
	gradeRows: GradeRow[];
	manualCourses: string[];
}): CandidateCourseMapResult {
	const {semester, semesterStart, semesterEnd, courseRows, assignmentRows, courseTermRows, gradeRows, manualCourses} =
		params;

	const origins = new Map<string, ScheduleCourseOrigin>();
	const setOrigin = (num8: string, origin: ScheduleCourseOrigin) => {
		const rank: Record<ScheduleCourseOrigin, number> = {
			moodle_term: 4,
			active_assignment: 3,
			moodle_course: 2,
			manual: 1,
		};
		const prev = origins.get(num8);
		if (!prev || rank[origin] > rank[prev]) {
			origins.set(num8, origin);
		}
	};

	const activeTermCourses = new Set<string>();
	const otherTermOnlyCourses = new Set<string>();
	const termsByCourse = new Map<string, Set<string>>();
	const activeTermKey = `${semester.peryr}-${semester.perid}`;

	for (const t of courseTermRows) {
		const num8 = toSapNum8(t.course_num);
		if (!num8) continue;
		const tKey = `${t.peryr}-${t.perid}`;
		let set = termsByCourse.get(num8);
		if (!set) {
			set = new Set<string>();
			termsByCourse.set(num8, set);
		}
		set.add(tKey);
		if (tKey === activeTermKey) {
			activeTermCourses.add(num8);
			setOrigin(num8, "moodle_term");
		}
	}
	for (const [num8, set] of termsByCourse.entries()) {
		if (!set.has(activeTermKey)) {
			otherTermOnlyCourses.add(num8);
		}
	}

	const fallbackWin = fallbackSemesterWindowMs(semester);
	const startMs = (semesterStart ? dateKeyToUtcMs(semesterStart) : null) ?? fallbackWin.startMs;
	const endMs = (semesterEnd ? dateKeyToUtcMs(semesterEnd) : null) ?? fallbackWin.endMs;
	const winMinMs = startMs - 21 * 86_400_000;
	const winMaxMs = endMs + 60 * 86_400_000;

	for (const a of assignmentRows) {
		const num8 = toSapNum8(a.course_num);
		if (!num8 || a.due_at === null) continue;
		if (a.due_at >= winMinMs && a.due_at <= winMaxMs) {
			setOrigin(num8, "active_assignment");
		}
	}

	const passedEarlierNums = new Set<string>();
	for (const g of gradeRows) {
		if (!isStrictlyEarlierPassedGrade(g, semester)) continue;
		const num8 = toSapNum8(g.num);
		if (num8) passedEarlierNums.add(num8);
	}

	for (const c of courseRows) {
		const num8 = toSapNum8(c.num);
		if (!num8) continue;
		if (activeTermCourses.has(num8) || origins.has(num8)) continue;
		if (otherTermOnlyCourses.has(num8)) continue;
		if (passedEarlierNums.has(num8)) continue;
		setOrigin(num8, "moodle_course");
	}

	for (const m of manualCourses) {
		const num8 = toSapNum8(m);
		if (!num8) continue;
		if (!origins.has(num8)) {
			origins.set(num8, "manual");
		}
	}

	return {
		origins,
		sortedNums: Array.from(origins.keys()).sort(),
	};
}

function mapCourseScheduleRow(
	row: CourseScheduleRow,
	origins: Map<string, ScheduleCourseOrigin>
): ScheduleCourseItem {
	let lessons: ScheduleLessonUnit[] = [];
	try {
		const parsed = JSON.parse(row.schedule_json);
		if (Array.isArray(parsed)) lessons = parsed as ScheduleLessonUnit[];
	} catch {
		lessons = [];
	}

	let meta: ScheduleCourseMeta = {};
	try {
		const parsed = JSON.parse(row.raw_meta_json);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			meta = parsed as ScheduleCourseMeta;
		}
	} catch {
		meta = {};
	}

	return {
		courseNum: row.course_num,
		courseName: row.course_name,
		peryr: row.peryr,
		perid: row.perid,
		points: row.points,
		faculty: row.faculty,
		notes: row.notes,
		origin: origins.get(row.course_num) ?? "moodle_course",
		lessons,
		meta,
		url: buildPortalExUrl(row.course_num, row.peryr, row.perid),
		updatedAt: row.updated_at,
	};
}

export function buildScheduleDashboardPayload(params: {
	scheduleRows: CourseScheduleRow[];
	metaRow: ScheduleSyncMetaRow | null | undefined;
	prefsRow: SchedulePrefsRow | null | undefined;
	courseRows: CourseItem[];
	assignmentRows: Array<{course_num: string | null; due_at: number | null}>;
	courseTermRows: CourseTermRow[];
	gradeRows: GradeRow[];
}): ScheduleDashboardPayload {
	const {scheduleRows, metaRow, prefsRow, courseRows, assignmentRows, courseTermRows, gradeRows} = params;
	const prefs = parseSchedulePrefsRow(prefsRow);
	const sync = mapScheduleSyncSummary(metaRow);
	const peryr = metaRow?.peryr ?? null;
	const perid = metaRow?.perid ?? null;

	const origins =
		peryr && perid
			? collectCandidateScheduleCourses({
					semester: {peryr, perid},
					semesterStart: metaRow?.semester_start ?? null,
					semesterEnd: metaRow?.semester_end ?? null,
					courseRows,
					assignmentRows,
					courseTermRows,
					gradeRows,
					manualCourses: prefs.manualCourses,
				}).origins
			: new Map<string, ScheduleCourseOrigin>();

	const activeSet = new Set(origins.keys());
	const courses = scheduleRows
		.filter((row) => (!peryr || !perid || (row.peryr === peryr && row.perid === perid)) && activeSet.has(row.course_num))
		.map((row) => mapCourseScheduleRow(row, origins))
		.sort((a, b) => a.courseNum.localeCompare(b.courseNum));

	return {
		peryr,
		perid,
		semesterStart: metaRow?.semester_start ?? null,
		semesterEnd: metaRow?.semester_end ?? null,
		daysOff: parseDaysOffJson(metaRow?.days_off_json),
		courses,
		prefs,
		sync,
	};
}

export interface ScheduleSyncRunResult {
	ok: boolean;
	skipped?: boolean;
	reason?: string;
	source?: ScheduleSyncSource;
	count?: number;
	syncedAt?: number;
	error?: string;
	peryr?: string;
	perid?: "200" | "201" | "202";
}

export async function syncCourseSchedules(
	env: Env,
	options: {force?: boolean; bypassCooldown?: boolean} = {}
): Promise<ScheduleSyncRunResult> {
	const now = Date.now();
	const preRead = await env.DB.batch([
		env.DB.prepare("SELECT num, name FROM courses"),
		env.DB.prepare("SELECT course_num, due_at FROM assignments WHERE course_num IS NOT NULL"),
		env.DB.prepare("SELECT course_num, peryr, perid, source, last_seen_at FROM course_terms"),
		env.DB.prepare(
			"SELECT id, num, name, points, is_binary, grade, year, semester, perm_ignored, selected FROM grades"
		),
		env.DB.prepare(
			"SELECT id, selected_groups_json, hidden_courses_json, manual_courses_json, updated_at FROM schedule_prefs WHERE id = 1"
		),
		env.DB.prepare(
			"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid, semester_start, semester_end, days_off_json FROM schedule_sync_meta WHERE id = 1"
		),
	]);

	const courseRows = (preRead[0].results ?? []) as CourseItem[];
	const assignmentRows = (preRead[1].results ?? []) as Array<{course_num: string | null; due_at: number | null}>;
	const courseTermRows = (preRead[2].results ?? []) as CourseTermRow[];
	const gradeRows = (preRead[3].results ?? []) as GradeRow[];
	const prefs = parseSchedulePrefsRow(preRead[4].results?.[0] as SchedulePrefsRow | undefined);
	const meta = (preRead[5].results?.[0] as ScheduleSyncMetaRow | undefined) ?? null;

	if (
		options.force &&
		!options.bypassCooldown &&
		meta?.last_run_at &&
		now - meta.last_run_at < SCHEDULE_FORCE_COOLDOWN_MS
	) {
		return {
			ok: true,
			skipped: true,
			reason: "cooldown",
			source: meta.last_source ?? undefined,
			count: meta.last_count ?? 0,
			syncedAt: meta.last_run_at,
			peryr: meta.peryr ?? undefined,
			perid: meta.perid ?? undefined,
		};
	}

	const semester = await resolveActiveSemester(now);
	const quickCandidates = collectCandidateScheduleCourses({
		semester,
		semesterStart: meta?.peryr === semester.peryr && meta?.perid === semester.perid ? meta.semester_start : null,
		semesterEnd: meta?.peryr === semester.peryr && meta?.perid === semester.perid ? meta.semester_end : null,
		courseRows,
		assignmentRows,
		courseTermRows,
		gradeRows,
		manualCourses: prefs.manualCourses,
	});

	const courseListKey = quickCandidates.sortedNums.join(",");
	const prevSig = meta?.course_sig ?? "";
	const courseSig = `${semester.peryr}-${semester.perid}:${courseListKey}`;

	if (!options.force && meta?.last_run_at !== null && meta?.last_run_at !== undefined) {
		const elapsed = now - meta.last_run_at;
		if (meta.last_ok === 1 && courseSig === prevSig && elapsed < SCHEDULE_REFRESH_OK_MS) {
			return {
				ok: true,
				skipped: true,
				reason: "fresh",
				source: meta.last_source ?? undefined,
				count: meta.last_count ?? 0,
				syncedAt: meta.last_run_at,
				peryr: meta.peryr ?? undefined,
				perid: meta.perid ?? undefined,
			};
		}
		if (meta.last_ok === 0 && courseSig === prevSig && elapsed < SCHEDULE_REFRESH_ERR_MS) {
			return {
				ok: false,
				skipped: true,
				reason: "backoff",
				error: meta.last_error ?? "previous_failure",
				peryr: meta.peryr ?? undefined,
				perid: meta.perid ?? undefined,
			};
		}
	}

	const calendarWin = await fetchAcademicCalendarWindow(semester);
	const finalCandidates = collectCandidateScheduleCourses({
		semester,
		semesterStart: calendarWin.startDate ?? meta?.semester_start ?? null,
		semesterEnd: calendarWin.endDate ?? meta?.semester_end ?? null,
		courseRows,
		assignmentRows,
		courseTermRows,
		gradeRows,
		manualCourses: prefs.manualCourses,
	});

	const finalSig = `${semester.peryr}-${semester.perid}:${finalCandidates.sortedNums.join(",")}`;
	const semStart = calendarWin.startDate ?? meta?.semester_start ?? null;
	const semEnd = calendarWin.endDate ?? meta?.semester_end ?? null;
	const daysOffJson = JSON.stringify(
		calendarWin.daysOff.length > 0 ? calendarWin.daysOff : parseDaysOffJson(meta?.days_off_json)
	);

	if (finalCandidates.sortedNums.length === 0) {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM course_schedules"),
			env.DB.prepare(
				`INSERT INTO schedule_sync_meta (
					id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid,
					semester_start, semester_end, days_off_json
				) VALUES (1, ?, 1, 'cheesefork', NULL, 0, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(id) DO UPDATE SET
					last_run_at = excluded.last_run_at,
					last_ok = 1,
					last_source = excluded.last_source,
					last_error = NULL,
					last_count = 0,
					course_sig = excluded.course_sig,
					peryr = excluded.peryr,
					perid = excluded.perid,
					semester_start = excluded.semester_start,
					semester_end = excluded.semester_end,
					days_off_json = excluded.days_off_json`
			).bind(now, finalSig, semester.peryr, semester.perid, semStart, semEnd, daysOffJson),
		]);
		return {
			ok: true,
			source: "cheesefork",
			count: 0,
			syncedAt: now,
			peryr: semester.peryr,
			perid: semester.perid,
		};
	}

	const catalogRes = await fetchCatalogRaw(semester);
	if (!catalogRes.ok) {
		await env.DB.prepare(
			`INSERT INTO schedule_sync_meta (
				id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid,
				semester_start, semester_end, days_off_json
			) VALUES (1, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				last_run_at = excluded.last_run_at,
				last_ok = 0,
				last_error = excluded.last_error,
				course_sig = excluded.course_sig,
				peryr = excluded.peryr,
				perid = excluded.perid,
				semester_start = COALESCE(excluded.semester_start, schedule_sync_meta.semester_start),
				semester_end = COALESCE(excluded.semester_end, schedule_sync_meta.semester_end),
				days_off_json = excluded.days_off_json`
		)
			.bind(
				now,
				catalogRes.error.slice(0, 300),
				meta?.last_count ?? 0,
				finalSig,
				semester.peryr,
				semester.perid,
				semStart,
				semEnd,
				daysOffJson
			)
			.run();
		return {
			ok: false,
			error: catalogRes.error,
			peryr: semester.peryr,
			perid: semester.perid,
		};
	}

	const extracted = extractCoursesFromCatalog(catalogRes.text, finalCandidates.sortedNums);
	const stmts: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM course_schedules")];

	const insertSql = `
		INSERT INTO course_schedules (
			course_num, peryr, perid, course_name, points, faculty, notes,
			schedule_json, raw_meta_json, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`;
	for (const course of extracted) {
		stmts.push(
			env.DB.prepare(insertSql).bind(
				course.courseNum,
				semester.peryr,
				semester.perid,
				course.courseName,
				course.points,
				course.faculty,
				course.notes,
				JSON.stringify(course.lessons),
				JSON.stringify(course.meta),
				now
			)
		);
	}

	stmts.push(
		env.DB.prepare(
			`INSERT INTO schedule_sync_meta (
				id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid,
				semester_start, semester_end, days_off_json
			) VALUES (1, ?, 1, ?, NULL, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				last_run_at = excluded.last_run_at,
				last_ok = 1,
				last_source = excluded.last_source,
				last_error = NULL,
				last_count = excluded.last_count,
				course_sig = excluded.course_sig,
				peryr = excluded.peryr,
				perid = excluded.perid,
				semester_start = excluded.semester_start,
				semester_end = excluded.semester_end,
				days_off_json = excluded.days_off_json`
		).bind(now, catalogRes.source, extracted.length, finalSig, semester.peryr, semester.perid, semStart, semEnd, daysOffJson)
	);

	await env.DB.batch(stmts);
	return {
		ok: true,
		source: catalogRes.source,
		count: extracted.length,
		syncedAt: now,
		peryr: semester.peryr,
		perid: semester.perid,
	};
}

export async function loadScheduleDashboard(env: Env): Promise<ScheduleDashboardPayload> {
	const results = await env.DB.batch([
		env.DB.prepare(
			"SELECT course_num, peryr, perid, course_name, points, faculty, notes, schedule_json, raw_meta_json, updated_at FROM course_schedules ORDER BY course_num ASC"
		),
		env.DB.prepare(
			"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid, semester_start, semester_end, days_off_json FROM schedule_sync_meta WHERE id = 1"
		),
		env.DB.prepare(
			"SELECT id, selected_groups_json, hidden_courses_json, manual_courses_json, updated_at FROM schedule_prefs WHERE id = 1"
		),
		env.DB.prepare("SELECT num, name FROM courses"),
		env.DB.prepare("SELECT course_num, due_at FROM assignments WHERE course_num IS NOT NULL"),
		env.DB.prepare("SELECT course_num, peryr, perid, source, last_seen_at FROM course_terms"),
		env.DB.prepare(
			"SELECT id, num, name, points, is_binary, grade, year, semester, perm_ignored, selected FROM grades"
		),
	]);

	return buildScheduleDashboardPayload({
		scheduleRows: (results[0].results ?? []) as CourseScheduleRow[],
		metaRow: (results[1].results?.[0] as ScheduleSyncMetaRow | undefined) ?? null,
		prefsRow: (results[2].results?.[0] as SchedulePrefsRow | undefined) ?? null,
		courseRows: (results[3].results ?? []) as CourseItem[],
		assignmentRows: (results[4].results ?? []) as Array<{course_num: string | null; due_at: number | null}>,
		courseTermRows: (results[5].results ?? []) as CourseTermRow[],
		gradeRows: (results[6].results ?? []) as GradeRow[],
	});
}

export async function searchScheduleCatalog(
	env: Env,
	rawQuery: string
): Promise<{ok: true; peryr: string; perid: "200" | "201" | "202"; source: ScheduleSyncSource; results: ScheduleCatalogSearchHit[]} | {ok: false; error: string}> {
	const query = rawQuery.trim();
	if (query.length < 2) {
		const meta = await env.DB.prepare("SELECT peryr, perid FROM schedule_sync_meta WHERE id = 1").first<{
			peryr: string | null;
			perid: "200" | "201" | "202" | null;
		}>();
		const semester =
			meta?.peryr && meta?.perid ? {peryr: meta.peryr, perid: meta.perid} : await resolveActiveSemester(Date.now());
		return {ok: true, peryr: semester.peryr, perid: semester.perid, source: "cheesefork", results: []};
	}

	const meta = await env.DB.prepare("SELECT peryr, perid FROM schedule_sync_meta WHERE id = 1").first<{
		peryr: string | null;
		perid: "200" | "201" | "202" | null;
	}>();
	const semester: ActiveSemester =
		meta?.peryr && meta?.perid ? {peryr: meta.peryr, perid: meta.perid} : await resolveActiveSemester(Date.now());
	const cacheKey = `${semester.peryr}-${semester.perid}`;
	const now = Date.now();

	if (!searchIndexCache || searchIndexCache.key !== cacheKey || now - searchIndexCache.at > SEARCH_INDEX_TTL_MS) {
		const catalogRes = await fetchCatalogRaw(semester);
		if (!catalogRes.ok) {
			return {ok: false, error: catalogRes.error};
		}
		searchIndexCache = {
			key: cacheKey,
			at: now,
			source: catalogRes.source,
			items: buildCompactSearchIndex(catalogRes.text),
		};
	}

	const qLower = query.toLowerCase();
	const digitQuery = /^\d{3,8}$/.test(query) ? query : null;
	const candidate8 = digitQuery ? getSapCourseCandidates(digitQuery) : [];

	const scored: Array<{item: ScheduleCatalogSearchHit; score: number}> = [];
	for (const item of searchIndexCache.items) {
		let score = 0;
		if (candidate8.includes(item.courseNum)) {
			score = 1000;
		} else if (digitQuery && item.courseNum.includes(digitQuery)) {
			score = item.courseNum.startsWith(digitQuery) ? 500 : 300;
		} else {
			const nameLower = item.courseName.toLowerCase();
			if (nameLower === qLower) score = 900;
			else if (nameLower.startsWith(qLower)) score = 400;
			else if (nameLower.includes(qLower)) score = 200;
			else if (item.faculty.toLowerCase().includes(qLower)) score = 50;
		}
		if (score > 0) {
			scored.push({item, score});
		}
	}

	scored.sort(
		(a, b) =>
			b.score - a.score ||
			Number(b.item.hasSchedule) - Number(a.item.hasSchedule) ||
			a.item.courseNum.localeCompare(b.item.courseNum)
	);

	return {
		ok: true,
		peryr: semester.peryr,
		perid: semester.perid,
		source: searchIndexCache.source,
		results: scored.slice(0, 20).map((s) => s.item),
	};
}
