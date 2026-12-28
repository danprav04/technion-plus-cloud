import {
	buildCourseNameLookup,
	extractCourseDigits,
	getSapCourseCandidates,
	isNumericCourseName,
	lookupCourseName,
} from "./courses";
import type {CourseItem, Env, ExamItem, ExamKind, ExamRow, ExamSyncMetaRow, ExamSyncSource} from "./types";

const SAP_SERVICE_BASE = "https://portalex.technion.ac.il/sap/opu/odata/sap/Z_CM_EV_CDIR_DATA_SRV";
export const CATALOG_BASE = "https://raw.githubusercontent.com/michael-maltsev/technion-sap-info-fetcher/gh-pages";

const SAP_TIMEOUT_MS = 5_000;
const CATALOG_TIMEOUT_MS = 10_000;
const SEMESTER_TIMEOUT_MS = 4_000;

const EXAM_REFRESH_OK_MS = 6 * 3_600_000; // 6h when courses unchanged
const EXAM_REFRESH_ERR_MS = 30 * 60_000; // 30m backoff on failure
const EXAM_FORCE_COOLDOWN_MS = 15_000; // 15s cooldown on manual refresh
const EXAM_DEFAULT_HOUR = 9; // Default local hour (Asia/Jerusalem) for date-only exams

const EXAM_LABELS: Record<ExamKind, string> = {
	FI: "מועד א׳",
	FB: "מועד ב׳",
	MI: "בוחן א׳",
	M2: "בוחן ב׳",
	M3: "בוחן ג׳",
};

const CATALOG_EXAM_FIELDS: Array<{key: string; kind: ExamKind}> = [
	{key: "מועד א", kind: "FI"},
	{key: "מועד ב", kind: "FB"},
	{key: "בוחן מועד א", kind: "MI"},
	{key: "בוחן מועד ב", kind: "M2"},
	{key: "בוחן מועד ג", kind: "M3"},
];

const EXAM_KINDS: ReadonlySet<string> = new Set<ExamKind>(["FI", "FB", "MI", "M2", "M3"]);

export interface ActiveSemester {
	peryr: string;
	perid: "200" | "201" | "202";
}

interface ParsedExamEntry {
	kind: ExamKind;
	examDate: string; // YYYY-MM-DD
	startTime: string | null; // HH:MM
	endTime: string | null; // HH:MM
	notes: string;
}

const jerusalemPartsFmt = new Intl.DateTimeFormat("en-US", {
	timeZone: "Asia/Jerusalem",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
});

export function getJerusalemParts(ms: number): {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
} {
	const parts = jerusalemPartsFmt.formatToParts(new Date(ms));
	const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
	return {
		year: get("year"),
		month: get("month"),
		day: get("day"),
		hour: get("hour") === 24 ? 0 : get("hour"),
		minute: get("minute"),
		second: get("second"),
	};
}

export function toJerusalemDateKey(ms: number): string {
	const p = getJerusalemParts(ms);
	return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function israelDateTimeToUtcMs(dateStr: string, timeStr: string | null): number {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
	if (!m) return Date.now();
	const year = Number(m[1]);
	const month = Number(m[2]);
	const day = Number(m[3]);

	let hour = EXAM_DEFAULT_HOUR;
	let minute = 0;
	if (timeStr) {
		const tm = /^(\d{2}):(\d{2})$/.exec(timeStr);
		if (tm) {
			hour = Number(tm[1]);
			minute = Number(tm[2]);
		}
	}

	const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
	let candidate = targetAsUtc;
	for (let i = 0; i < 2; i++) {
		const p = getJerusalemParts(candidate);
		const actualAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
		const diff = actualAsUtc - targetAsUtc;
		if (diff === 0) break;
		candidate -= diff;
	}
	return candidate;
}

export function buildPortalExUrl(courseNum8: string, peryr: string, perid: string): string {
	return `https://portalex.technion.ac.il/ovv/?sap-theme=sap_belize&sap-language=HE&sap-ui-language=HE#/details/${peryr}/${perid}/SM/${courseNum8}`;
}

export async function fetchWithTimeout(url: string, headers: Record<string, string>, timeoutMs: number): Promise<Response> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, {
			method: "GET",
			headers,
			signal: controller.signal,
		});
	} finally {
		clearTimeout(timeoutId);
	}
}

function parseSapDateStr(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const m = /\/Date\((-?\d+)(?:[+-]\d+)?\)\//.exec(raw);
	if (!m) return null;
	const ms = Number(m[1]);
	if (!Number.isFinite(ms)) return null;
	const d = new Date(ms);
	if (Number.isNaN(d.getTime())) return null;
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function parseSapTimeStr(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const m = /^PT(\d{2})H(\d{2})M\d{2}S$/.exec(raw.trim());
	if (!m) return null;
	return `${m[1]}:${m[2]}`;
}

function fallbackSemesterForDate(nowMs: number): ActiveSemester {
	const {year, month} = getJerusalemParts(nowMs);
	// Technion academic year: Winter (200) Oct-Mar, Spring (201) Mar-Aug, Summer (202) Aug-Oct
	if (month >= 10) return {peryr: String(year), perid: "200"};
	if (month <= 2) return {peryr: String(year - 1), perid: "200"};
	if (month <= 7) return {peryr: String(year - 1), perid: "201"};
	return {peryr: String(year - 1), perid: "202"};
}

function pickSemesterFromRangeList(
	items: Array<{peryr: string; perid: "200" | "201" | "202"; start: string; end: string}>,
	todayKey: string
): ActiveSemester | null {
	const valid = items.filter(
		(s) =>
			/^\d{4}$/.test(s.peryr) &&
			(s.perid === "200" || s.perid === "201" || s.perid === "202") &&
			/^\d{4}-\d{2}-\d{2}$/.test(s.start) &&
			/^\d{4}-\d{2}-\d{2}$/.test(s.end)
	);
	if (valid.length === 0) return null;

	// Prefer the semester that covers today
	const current = valid.find((s) => todayKey >= s.start && todayKey <= s.end);
	if (current) return {peryr: current.peryr, perid: current.perid};

	// Otherwise nearest upcoming semester
	const upcoming = valid
		.filter((s) => s.start > todayKey)
		.sort((a, b) => a.start.localeCompare(b.start))[0];
	if (upcoming) return {peryr: upcoming.peryr, perid: upcoming.perid};

	// Fallback to newest semester
	const latest = [...valid].sort((a, b) => b.end.localeCompare(a.end))[0];
	return latest ? {peryr: latest.peryr, perid: latest.perid} : null;
}

export async function resolveActiveSemester(nowMs: number): Promise<ActiveSemester> {
	const todayKey = toJerusalemDateKey(nowMs);

	// 1. Try public SAP SemesterSet
	try {
		const sapUrl = `${SAP_SERVICE_BASE}/SemesterSet?sap-client=700&$format=json`;
		const res = await fetchWithTimeout(
			sapUrl,
			{
				Accept: "application/json",
				"Accept-Language": "he",
				"MaxDataServiceVersion": "2.0",
				"DataServiceVersion": "2.0",
				"User-Agent": "TechnionPlusCloud/1.0",
			},
			SEMESTER_TIMEOUT_MS
		);
		if (res.ok) {
			const json = (await res.json()) as {
				d?: {
					results?: Array<{
						PiqYear?: unknown;
						PiqSession?: unknown;
						Begda?: unknown;
						Endda?: unknown;
					}>;
				};
			};
			const rows = Array.isArray(json?.d?.results) ? json.d.results : [];
			const mapped = rows
				.map((r) => {
					const peryr = String(r.PiqYear ?? "").trim();
					const perid = String(r.PiqSession ?? "").trim() as "200" | "201" | "202";
					const start = parseSapDateStr(r.Begda);
					const end = parseSapDateStr(r.Endda);
					return start && end ? {peryr, perid, start, end} : null;
				})
				.filter((x): x is NonNullable<typeof x> => x !== null);
			const picked = pickSemesterFromRangeList(mapped, todayKey);
			if (picked) return picked;
		}
	} catch {
		// Fall through to public catalog snapshot metadata
	}

	// 2. Try technion-sap-info-fetcher last_semesters.json (~350 bytes)
	try {
		const res = await fetchWithTimeout(
			`${CATALOG_BASE}/last_semesters.json`,
			{Accept: "application/json", "User-Agent": "TechnionPlusCloud/1.0"},
			SEMESTER_TIMEOUT_MS
		);
		if (res.ok) {
			const rows = (await res.json()) as Array<{
				year?: unknown;
				semester?: unknown;
				start?: unknown;
				end?: unknown;
			}>;
			if (Array.isArray(rows)) {
				const mapped = rows.map((r) => ({
					peryr: String(r.year ?? "").trim(),
					perid: String(r.semester ?? "").trim() as "200" | "201" | "202",
					start: String(r.start ?? "").trim(),
					end: String(r.end ?? "").trim(),
				}));
				const picked = pickSemesterFromRangeList(mapped, todayKey);
				if (picked) return picked;
			}
		}
	} catch {
		// Fall through to deterministic calendar heuristic
	}

	return fallbackSemesterForDate(nowMs);
}

interface RawSapExam {
	CategoryCode?: unknown;
	ExamDate?: unknown;
	ExamBegTime?: unknown;
	ExamEndTime?: unknown;
	ZzSeComment?: unknown;
	ZzExamOfferGuid?: unknown;
	ZzExamOfferParentGuid?: unknown;
}

function parseSapExamArray(rawExams: RawSapExam[]): ParsedExamEntry[] {
	if (!Array.isArray(rawExams) || rawExams.length === 0) return [];

	const rootIds: string[] = [];
	for (const x of rawExams) {
		const parentGuid = typeof x.ZzExamOfferParentGuid === "string" ? x.ZzExamOfferParentGuid.trim() : "";
		const guid = typeof x.ZzExamOfferGuid === "string" ? x.ZzExamOfferGuid.trim() : "";
		if (!parentGuid && guid && !rootIds.includes(guid)) {
			rootIds.push(guid);
		}
	}

	const sortKey = (x: RawSapExam): [number, number] => {
		const parentGuid = typeof x.ZzExamOfferParentGuid === "string" ? x.ZzExamOfferParentGuid.trim() : "";
		const guid = typeof x.ZzExamOfferGuid === "string" ? x.ZzExamOfferGuid.trim() : "";
		const rootId = parentGuid || guid;
		const idx = rootIds.indexOf(rootId);
		return [idx === -1 ? rootIds.length : idx, parentGuid ? 1 : 0];
	};

	const sorted = [...rawExams].sort((a, b) => {
		const ka = sortKey(a);
		const kb = sortKey(b);
		return ka[0] - kb[0] || ka[1] - kb[1];
	});

	const perKind = new Map<ExamKind, ParsedExamEntry[]>();
	const timedKeys = new Set<string>();

	for (const exam of sorted) {
		const kind = typeof exam.CategoryCode === "string" ? exam.CategoryCode.trim().toUpperCase() : "";
		if (!EXAM_KINDS.has(kind)) continue;
		const examDate = parseSapDateStr(exam.ExamDate);
		if (!examDate) continue;

		const parentGuid = typeof exam.ZzExamOfferParentGuid === "string" ? exam.ZzExamOfferParentGuid.trim() : "";
		let startTime = parseSapTimeStr(exam.ExamBegTime);
		let endTime = parseSapTimeStr(exam.ExamEndTime);
		if (!parentGuid || (startTime === "00:00" && endTime === "00:00")) {
			startTime = null;
			endTime = null;
		}

		const notes = typeof exam.ZzSeComment === "string" ? exam.ZzSeComment.trim().slice(0, 300) : "";
		if (startTime) {
			timedKeys.add(`${kind}|${examDate}|${notes}`);
		}

		const list = perKind.get(kind as ExamKind) ?? [];
		list.push({kind: kind as ExamKind, examDate, startTime, endTime, notes});
		perKind.set(kind as ExamKind, list);
	}

	const output: ParsedExamEntry[] = [];
	for (const [kind, entries] of perKind.entries()) {
		const seen = new Set<string>();
		const filtered = entries.filter((e) => {
			if (!e.startTime && timedKeys.has(`${kind}|${e.examDate}|${e.notes}`)) {
				return false;
			}
			const dedupKey = `${e.examDate}|${e.startTime ?? ""}|${e.endTime ?? ""}|${e.notes}`;
			if (seen.has(dedupKey)) return false;
			seen.add(dedupKey);
			return true;
		});
		filtered.sort((a, b) => Number(Boolean(a.notes)) - Number(Boolean(b.notes)));
		output.push(...filtered);
	}

	return output;
}

interface CourseExamsResult {
	courseNum: string;
	catalogName: string | null;
	entries: ParsedExamEntry[];
}

async function fetchExamsFromSap(
	courseNums8: string[],
	semester: ActiveSemester
): Promise<{ok: true; courses: CourseExamsResult[]} | {ok: false; error: string}> {
	const results: CourseExamsResult[] = [];
	const batchSize = 5;

	for (let i = 0; i < courseNums8.length; i += batchSize) {
		const chunk = courseNums8.slice(i, i + batchSize);
		const otjidFilter = chunk.map((n) => `Otjid eq 'SM${n}'`).join(" or ");
		const params = new URLSearchParams({
			"sap-client": "700",
			"$format": "json",
			"$filter": `Peryr eq '${semester.peryr}' and Perid eq '${semester.perid}' and (${otjidFilter})`,
			"$select": "Otjid,Name,Exams",
			"$expand": "Exams",
		});
		const url = `${SAP_SERVICE_BASE}/SmObjectSet?${params.toString()}`;

		let res: Response;
		try {
			res = await fetchWithTimeout(
				url,
				{
					Accept: "application/json",
					"Accept-Language": "he",
					"MaxDataServiceVersion": "2.0",
					"DataServiceVersion": "2.0",
					"User-Agent": "TechnionPlusCloud/1.0",
				},
				SAP_TIMEOUT_MS
			);
		} catch (err) {
			return {
				ok: false,
				error: err instanceof Error && err.name === "AbortError" ? "sap_timeout" : "sap_network",
			};
		}

		if (!res.ok) {
			return {ok: false, error: `sap_http_${res.status}`};
		}

		let json: {
			d?: {
				results?: Array<{
					Otjid?: unknown;
					Name?: unknown;
					Exams?: {results?: RawSapExam[]} | RawSapExam[];
				}>;
			};
		};
		try {
			json = (await res.json()) as typeof json;
		} catch {
			return {ok: false, error: "sap_invalid_json"};
		}

		const rows = json?.d?.results;
		if (!Array.isArray(rows)) {
			return {ok: false, error: "sap_unexpected_shape"};
		}

		for (const row of rows) {
			const otjid = typeof row.Otjid === "string" ? row.Otjid.trim().toUpperCase() : "";
			const courseNum = otjid.startsWith("SM") ? otjid.slice(2).trim() : otjid;
			if (!/^\d{8}$/.test(courseNum)) continue;
			const rawName = typeof row.Name === "string" ? row.Name.trim() : "";
			const catalogName = rawName && !isNumericCourseName(rawName) ? rawName : null;
			const rawExams = Array.isArray(row.Exams) ? row.Exams : (row.Exams?.results ?? []);
			results.push({
				courseNum,
				catalogName,
				entries: parseSapExamArray(rawExams),
			});
		}
	}

	if (courseNums8.length > 0 && results.length === 0) {
		return {ok: false, error: "sap_empty"};
	}

	return {ok: true, courses: results};
}

/**
 * Find the enclosing JSON object `{...}` around `keyIdx` while respecting string literals and escapes,
 * avoiding a full 2.9 MB JSON.parse in Cloudflare Workers.
 */
function extractJsonObjectAround(text: string, keyIdx: number): Record<string, unknown> | null {
	// Walk backwards to locate the opening '{' at depth 0 of the "general" object
	let start = -1;
	for (let i = keyIdx - 1; i >= 0; i--) {
		const ch = text.charCodeAt(i);
		if (ch === 123 /* { */) {
			// Check whether the text before '{' matches `"general":`
			const prefix = text.slice(Math.max(0, i - 24), i).trimEnd();
			if (prefix.endsWith('"general":')) {
				start = i;
				break;
			}
		}
	}
	if (start === -1) return null;

	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let i = start; i < text.length; i++) {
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
					const parsed = JSON.parse(text.slice(start, i + 1));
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

function parseCatalogExamField(rawValue: unknown, kind: ExamKind): ParsedExamEntry[] {
	if (typeof rawValue !== "string" || !rawValue.trim()) return [];
	const lines = rawValue.split(/\r?\n/);
	const entries: ParsedExamEntry[] = [];
	const seen = new Set<string>();

	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line) continue;
		const m = /^(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2}))?(?:\s+\((.+)\))?$/.exec(line);
		if (!m) continue;
		const examDate = `${m[3]}-${m[2]}-${m[1]}`;
		const startTime = m[4] ?? null;
		const endTime = m[5] ?? null;
		const notes = (m[6] ?? "").trim().slice(0, 300);

		const dedupKey = `${examDate}|${startTime ?? ""}|${endTime ?? ""}|${notes}`;
		if (seen.has(dedupKey)) continue;
		seen.add(dedupKey);
		entries.push({kind, examDate, startTime, endTime, notes});
	}

	return entries;
}

async function fetchExamsFromCatalog(
	courseNums8: string[],
	semester: ActiveSemester
): Promise<{ok: true; courses: CourseExamsResult[]} | {ok: false; error: string}> {
	if (!/^\d{4}$/.test(semester.peryr) || !/^(200|201|202)$/.test(semester.perid)) {
		return {ok: false, error: "invalid_semester"};
	}

	const url = `${CATALOG_BASE}/courses_${semester.peryr}_${semester.perid}.json`;
	let rawText: string;
	try {
		const res = await fetchWithTimeout(
			url,
			{Accept: "application/json", "User-Agent": "TechnionPlusCloud/1.0"},
			CATALOG_TIMEOUT_MS
		);
		if (!res.ok) {
			return {ok: false, error: `catalog_http_${res.status}`};
		}
		rawText = await res.text();
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error && err.name === "AbortError" ? "catalog_timeout" : "catalog_network",
		};
	}

	const trimmedStart = rawText.trimStart();
	if (!trimmedStart.startsWith("[")) {
		return {ok: false, error: "catalog_unexpected_format"};
	}

	const courses: CourseExamsResult[] = [];
	for (const num8 of courseNums8) {
		const marker = `"מספר מקצוע": "${num8}"`;
		let searchFrom = 0;
		let general: Record<string, unknown> | null = null;
		while (searchFrom < rawText.length) {
			const idx = rawText.indexOf(marker, searchFrom);
			if (idx === -1) break;
			general = extractJsonObjectAround(rawText, idx);
			if (general) break;
			searchFrom = idx + marker.length;
		}
		if (!general) continue;

		const rawName = typeof general["שם מקצוע"] === "string" ? general["שם מקצוע"].trim() : "";
		const catalogName = rawName && !isNumericCourseName(rawName) ? rawName : null;

		const entries: ParsedExamEntry[] = [];
		for (const field of CATALOG_EXAM_FIELDS) {
			entries.push(...parseCatalogExamField(general[field.key], field.kind));
		}
		courses.push({
			courseNum: num8,
			catalogName,
			entries,
		});
	}

	return {ok: true, courses};
}

export function mapExamRow(row: ExamRow): ExamItem {
	return {
		uid: row.uid,
		courseNum: row.course_num,
		courseName: row.course_name,
		peryr: row.peryr,
		perid: row.perid,
		kind: row.kind,
		label: row.label,
		examDate: row.exam_date,
		startTime: row.start_time,
		endTime: row.end_time,
		examAt: row.exam_at,
		notes: row.notes,
		url: row.url,
		updatedAt: row.updated_at,
	};
}

export function collectActiveCourseNums(courseRows: CourseItem[], assignmentCourseNums: Array<string | null>): string[] {
	const set = new Set<string>();
	const add = (raw: string | null | undefined) => {
		const digits = extractCourseDigits(raw);
		if (!digits) return;
		const sapNum = getSapCourseCandidates(digits)[0];
		if (sapNum && /^\d{8}$/.test(sapNum)) {
			set.add(sapNum);
		}
	};
	for (const c of courseRows) {
		add(c.num);
	}
	for (const n of assignmentCourseNums) {
		add(n);
	}
	return Array.from(set).sort();
}

export interface ExamSyncRunResult {
	ok: boolean;
	skipped?: boolean;
	reason?: string;
	source?: ExamSyncSource;
	count?: number;
	syncedAt?: number;
	error?: string;
	peryr?: string;
	perid?: "200" | "201" | "202";
}

export async function syncCourseExams(
	env: Env,
	options: {force?: boolean} = {}
): Promise<ExamSyncRunResult> {
	const now = Date.now();
	const preRead = await env.DB.batch([
		env.DB.prepare("SELECT num, name FROM courses"),
		env.DB.prepare("SELECT DISTINCT course_num FROM assignments WHERE course_num IS NOT NULL"),
		env.DB.prepare("SELECT num, name FROM grades"),
		env.DB.prepare(
			"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid FROM exam_sync_meta WHERE id = 1"
		),
	]);

	const courseRows = (preRead[0].results ?? []) as CourseItem[];
	const assignmentNums = ((preRead[1].results ?? []) as Array<{course_num: string | null}>).map((r) => r.course_num);
	const gradeRows = (preRead[2].results ?? []) as CourseItem[];
	const meta = (preRead[3].results?.[0] as ExamSyncMetaRow | undefined) ?? null;

	const activeNums = collectActiveCourseNums(courseRows, assignmentNums);
	if (options.force && meta?.last_run_at && now - meta.last_run_at < EXAM_FORCE_COOLDOWN_MS) {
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

	const quickCourseListKey = activeNums.join(",");
	const prevCourseListKey = meta?.course_sig ? meta.course_sig.split(":")[1] ?? "" : "";
	if (!options.force && meta?.last_run_at !== null && meta?.last_run_at !== undefined) {
		const elapsed = now - meta.last_run_at;
		if (meta.last_ok === 1 && quickCourseListKey === prevCourseListKey && elapsed < EXAM_REFRESH_OK_MS) {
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
		if (meta.last_ok === 0 && quickCourseListKey === prevCourseListKey && elapsed < EXAM_REFRESH_ERR_MS) {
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

	if (activeNums.length === 0) {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM exams"),
			env.DB.prepare(
				`INSERT INTO exam_sync_meta (id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid)
				 VALUES (1, ?, 1, 'sap', NULL, 0, ?, NULL, NULL)
				 ON CONFLICT(id) DO UPDATE SET
					last_run_at = excluded.last_run_at,
					last_ok = 1,
					last_source = excluded.last_source,
					last_error = NULL,
					last_count = 0,
					course_sig = excluded.course_sig,
					peryr = NULL,
					perid = NULL`
			).bind(now, ":"),
		]);
		return {ok: true, source: "sap", count: 0, syncedAt: now};
	}

	const semester = await resolveActiveSemester(now);
	const courseSig = `${semester.peryr}-${semester.perid}:${quickCourseListKey}`;

	let source: ExamSyncSource = "sap";
	let courseResults: CourseExamsResult[] | null = null;
	let lastError: string | null = null;

	const sapRes = await fetchExamsFromSap(activeNums, semester);
	if (sapRes.ok) {
		courseResults = sapRes.courses;
		source = "sap";
	} else {
		lastError = sapRes.error;
		const catalogRes = await fetchExamsFromCatalog(activeNums, semester);
		if (catalogRes.ok) {
			courseResults = catalogRes.courses;
			source = "catalog";
			lastError = null;
		} else {
			lastError = `${sapRes.error};${catalogRes.error}`;
		}
	}

	if (!courseResults) {
		await env.DB.prepare(
			`INSERT INTO exam_sync_meta (id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid)
			 VALUES (1, ?, 0, NULL, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET
				last_run_at = excluded.last_run_at,
				last_ok = 0,
				last_error = excluded.last_error,
				course_sig = excluded.course_sig,
				peryr = excluded.peryr,
				perid = excluded.perid`
		)
			.bind(now, (lastError ?? "exam_fetch_failed").slice(0, 300), meta?.last_count ?? 0, courseSig, semester.peryr, semester.perid)
			.run();
		return {
			ok: false,
			error: lastError ?? "exam_fetch_failed",
			peryr: semester.peryr,
			perid: semester.perid,
		};
	}

	const coursesLookup = buildCourseNameLookup(courseRows, gradeRows);
	const items: ExamItem[] = [];

	for (const course of courseResults) {
		const resolvedName = course.catalogName ?? lookupCourseName(course.courseNum, coursesLookup) ?? null;
		const courseUrl = buildPortalExUrl(course.courseNum, semester.peryr, semester.perid);

		course.entries.forEach((entry, idx) => {
			const uid = `exam:${course.courseNum}:${semester.peryr}:${semester.perid}:${entry.kind}:${entry.examDate}:${entry.startTime ?? "allday"}:${idx}`;
			items.push({
				uid,
				courseNum: course.courseNum,
				courseName: resolvedName,
				peryr: semester.peryr,
				perid: semester.perid,
				kind: entry.kind,
				label: EXAM_LABELS[entry.kind],
				examDate: entry.examDate,
				startTime: entry.startTime,
				endTime: entry.endTime,
				examAt: israelDateTimeToUtcMs(entry.examDate, entry.startTime),
				notes: entry.notes,
				url: courseUrl,
				updatedAt: now,
			});
		});
	}

	items.sort((a, b) => a.examDate.localeCompare(b.examDate) || a.examAt - b.examAt || a.courseNum.localeCompare(b.courseNum));

	const stmts: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM exams")];
	// 14 columns per row -> batch 6 rows per INSERT (84 params < 100 D1 param limit)
	const chunkSize = 6;
	for (let i = 0; i < items.length; i += chunkSize) {
		const chunk = items.slice(i, i + chunkSize);
		const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(",");
		const params: unknown[] = [];
		for (const item of chunk) {
			params.push(
				item.uid,
				item.courseNum,
				item.courseName,
				item.peryr,
				item.perid,
				item.kind,
				item.label,
				item.examDate,
				item.startTime,
				item.endTime,
				item.examAt,
				item.notes,
				item.url,
				item.updatedAt
			);
		}
		stmts.push(
			env.DB.prepare(
				`INSERT INTO exams (
					uid, course_num, course_name, peryr, perid, kind, label,
					exam_date, start_time, end_time, exam_at, notes, url, updated_at
				) VALUES ${placeholders}`
			).bind(...params)
		);
	}

	stmts.push(
		env.DB.prepare(
			`INSERT INTO exam_sync_meta (id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid)
			 VALUES (1, ?, 1, ?, NULL, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET
				last_run_at = excluded.last_run_at,
				last_ok = 1,
				last_source = excluded.last_source,
				last_error = NULL,
				last_count = excluded.last_count,
				course_sig = excluded.course_sig,
				peryr = excluded.peryr,
				perid = excluded.perid`
		).bind(now, source, items.length, courseSig, semester.peryr, semester.perid)
	);

	await env.DB.batch(stmts);
	return {
		ok: true,
		source,
		count: items.length,
		syncedAt: now,
		peryr: semester.peryr,
		perid: semester.perid,
	};
}
