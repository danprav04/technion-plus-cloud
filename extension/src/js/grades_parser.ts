export type GradesPortalCourse = {
	cID: string;
	num: string;
	rawNum: string;
	name: string;
	semester: Semester;
	year: number;
	peryr: string;
	perid: "200" | "201" | "202";
};

export type ParsedSemesterCode = {
	semester: Semester;
	year: number;
	peryr: string;
	perid: "200" | "201" | "202";
};

export type NormalizedGradeValue = {
	grade: number | string;
	binary: boolean;
};

export type ParsedGradesIndex = {
	loggedIn: boolean;
	courses: GradesPortalCourse[];
	recentPointsByCid: Record<string, number>;
};

export type ParsedGradesCourse = {
	grade: number | string;
	binary: boolean;
	category: string;
};

export type MergePulledGradesResult = {
	merged: CalculatorCourse[];
	added: number;
	updated: number;
	changed: boolean;
};

const SEMESTER_ORDER: Record<Semester, number> = {
	"חורף": 1,
	"אביב": 2,
	"קיץ": 3,
};

const HEBREW_8BIT_CHARSETS = new Set(["windows-1255", "iso-8859-8", "iso-8859-8-i", "cp1255", "hebrew"]);

function decodeWindows1255(bytes: Uint8Array): string {
	try {
		return new TextDecoder("windows-1255").decode(bytes);
	} catch {
		try {
			return new TextDecoder("iso-8859-8").decode(bytes);
		} catch {
			return new TextDecoder("utf-8").decode(bytes);
		}
	}
}

/**
 * Decode an HTML byte buffer from `grades.technion.ac.il`, handling `windows-1255` / `iso-8859-8`
 * responses cleanly without introducing `\uFFFD` replacement characters.
 */
export function decodeGradesHtmlBuffer(buf: ArrayBuffer | Uint8Array, contentType?: string | null): string {
	const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	const ctMatch = /charset\s*=\s*["']?([^;\s"']+)/i.exec(contentType ?? "");
	const headerCharset = ctMatch?.[1]?.toLowerCase() ?? "";
	if (HEBREW_8BIT_CHARSETS.has(headerCharset)) {
		return decodeWindows1255(bytes);
	}

	const utf8 = new TextDecoder("utf-8").decode(bytes);
	const headChunk = utf8.slice(0, 4096);
	const metaIsHebrew8Bit = /charset\s*=\s*["']?(?:windows-1255|iso-8859-8(?:-i)?|cp1255|hebrew)\b/i.test(headChunk);
	if (metaIsHebrew8Bit || utf8.includes("\uFFFD")) {
		return decodeWindows1255(bytes);
	}
	return utf8;
}

const FINAL_CATEGORY_META: Record<string, {canonical: string; priority: number}> = {
	finals: {canonical: "Finals", priority: 4},
	final_c: {canonical: "Final_C", priority: 3},
	final_b: {canonical: "Final_B", priority: 2},
	final_a: {canonical: "Final_A", priority: 1},
};

const NAMED_HTML_ENTITIES: Record<string, string> = {
	nbsp: " ",
	amp: "&",
	quot: '"',
	apos: "'",
	lt: "<",
	gt: ">",
	ndash: "–",
	mdash: "—",
};

/** Compute the exact deterministic course ID used by calculator.ts. */
export function generateCalculatorCourseId(courseNum: string, year: number, semester: Semester): string {
	let hash = 0;
	const source = `${courseNum}|${year}|${semester}`;
	for (let i = 0; i < source.length; i++) {
		hash = (hash << 5) - hash + source.charCodeAt(i);
		hash |= 0;
	}
	return `course_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function decodeHtmlEntities(input: string): string {
	return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
		const lower = entity.toLowerCase();
		if (Object.hasOwn(NAMED_HTML_ENTITIES, lower)) {
			return NAMED_HTML_ENTITIES[lower];
		}
		if (lower.startsWith("#x")) {
			const codePoint = parseInt(lower.slice(2), 16);
			if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
				try {
					return String.fromCodePoint(codePoint);
				} catch {
					return full;
				}
			}
			return full;
		}
		if (lower.startsWith("#")) {
			const codePoint = parseInt(lower.slice(1), 10);
			if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
				try {
					return String.fromCodePoint(codePoint);
				} catch {
					return full;
				}
			}
			return full;
		}
		return full;
	});
}

function stripTagsAndClean(rawHtml: string): string {
	const withoutNoise = rawHtml
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
		.replace(/<br\b[^>]*>/gi, " ")
		.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, "");
	return decodeHtmlEntities(withoutNoise)
		.replace(/[\s\u00a0]+/g, " ")
		.trim();
}

function extractHtmlAttribute(attrs: string, attrName: string): string | null {
	const escapedName = attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const regex = new RegExp(`(?:^|\\s)${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + "`" + `]+))`, "i");
	const match = regex.exec(attrs);
	if (!match) return null;
	const rawVal = match[1] ?? match[2] ?? match[3] ?? "";
	return decodeHtmlEntities(rawVal).trim();
}

function findTableContentById(html: string, targetId: string): string | null {
	const targetLower = targetId.toLowerCase();
	const tableRegex = /<table\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/table>/gi;
	for (const match of html.matchAll(tableRegex)) {
		const idAttr = extractHtmlAttribute(match[1] ?? "", "id");
		if (idAttr && idAttr.toLowerCase() === targetLower) {
			return match[2] ?? "";
		}
	}
	return null;
}

function normalizeCourseKey(courseNum: string): string {
	const trimmed = String(courseNum ?? "").trim();
	const stripped = trimmed.replace(/^0+/, "");
	return stripped || (trimmed.length > 0 ? "0" : "");
}

function isSportCourseNum(courseNum: string): boolean {
	return String(courseNum ?? "")
		.trim()
		.padStart(8, "0")
		.startsWith("0394");
}

function compareAttemptOrder(a: {year: number; semester: Semester}, b: {year: number; semester: Semester}): number {
	return a.year - b.year || (SEMESTER_ORDER[a.semester] ?? 0) - (SEMESTER_ORDER[b.semester] ?? 0);
}

/**
 * Parse portal `data-sem="MM/YYYY"` into Technion calculator semester/year and SAP period codes.
 * Example: `"01/2026"` -> `{ semester: "חורף", year: 2027, peryr: "2026", perid: "200" }`.
 */
export function parseSemesterCode(dataSem: string): ParsedSemesterCode | null {
	const match = /^\s*(0?[123])\/(\d{4})\s*$/.exec(dataSem ?? "");
	if (!match) return null;

	const monthCode = match[1].padStart(2, "0");
	const peryr = match[2];
	const peryrNum = Number(peryr);
	if (!Number.isInteger(peryrNum) || peryrNum < 1912 || peryrNum > 9999) return null;

	const year = peryrNum + 1;
	switch (monthCode) {
		case "01":
			return {semester: "חורף", year, peryr, perid: "200"};
		case "02":
			return {semester: "אביב", year, peryr, perid: "201"};
		case "03":
			return {semester: "קיץ", year, peryr, perid: "202"};
		default:
			return null;
	}
}

/** Normalize numeric (0..100) or Hebrew/English binary/exemption grade strings. */
export function normalizeGradeValue(raw: string): NormalizedGradeValue | null {
	const cleaned = stripTagsAndClean(raw ?? "");
	if (!cleaned) return null;

	if (/^\d{1,3}(?:\.\d+)?$/.test(cleaned)) {
		const num = Number(cleaned);
		if (Number.isFinite(num) && num >= 0 && num <= 100) {
			return {binary: false, grade: num};
		}
		return null;
	}

	if (/^(?:pass|עובר)$/i.test(cleaned)) {
		return {binary: true, grade: "עובר"};
	}
	if (/^(?:fail|לא עובר|נכשל)$/i.test(cleaned)) {
		return {binary: true, grade: "נכשל"};
	}
	if (/^(?:exemption with credits|פטור עם ניקוד)$/i.test(cleaned)) {
		return {binary: true, grade: "פטור עם ניקוד"};
	}
	if (/^(?:exemption without credits|פטור ללא ניקוד)$/i.test(cleaned)) {
		return {binary: true, grade: "פטור ללא ניקוד"};
	}
	if (/^(?:exemption|פטור)$/i.test(cleaned)) {
		return {binary: true, grade: "פטור"};
	}

	return null;
}

/**
 * Parse `https://grades.technion.ac.il/index.aspx` HTML without DOM access.
 * Extracts login status, sidebar `a.ga-course` entries, and recent credits from `#cBody_GV_PublishGrades`.
 */
export function parseGradesIndexHtml(html: string): ParsedGradesIndex {
	const source = html ?? "";
	const courses: GradesPortalCourse[] = [];
	const seenCids = new Set<string>();

	const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
	for (const anchorMatch of source.matchAll(anchorRegex)) {
		const attrs = anchorMatch[1] ?? "";
		const classAttr = extractHtmlAttribute(attrs, "class");
		if (!classAttr || !classAttr.split(/\s+/).includes("ga-course")) continue;

		const rawHref = extractHtmlAttribute(attrs, "href");
		if (!rawHref) continue;
		const normalizedHref = rawHref.replace(/contentEng\.aspx/gi, "content.aspx");
		const cidMatch = /(?:[?&]|^)cID=(\d+)\b/i.exec(normalizedHref);
		if (!cidMatch) continue;
		const cID = cidMatch[1];
		if (seenCids.has(cID)) continue;

		const dataSem = extractHtmlAttribute(attrs, "data-sem");
		if (!dataSem) continue;
		const semParsed = parseSemesterCode(dataSem);
		if (!semParsed) continue;

		const innerText = stripTagsAndClean((anchorMatch[2] ?? "").replace(/<\/em>/gi, " "));
		const textMatch = /^\s*\d+\s+(\d{5,8})\s+(.*?)\s*$/.exec(innerText);
		if (!textMatch) continue;

		const rawNum = textMatch[1];
		const num = rawNum.padStart(8, "0");
		const name = textMatch[2].trim();
		if (!name) continue;

		seenCids.add(cID);
		courses.push({
			cID,
			num,
			rawNum,
			name,
			semester: semParsed.semester,
			year: semParsed.year,
			peryr: semParsed.peryr,
			perid: semParsed.perid,
		});
	}

	const recentPointsByCid: Record<string, number> = {};
	const publishTableBody = findTableContentById(source, "cBody_GV_PublishGrades");
	if (publishTableBody !== null) {
		const tbodyMatches = Array.from(publishTableBody.matchAll(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/gi)).map(
			(m) => m[1]
		);
		const rowsRegion = tbodyMatches.length > 0 ? tbodyMatches.join("\n") : publishTableBody;

		for (const rowMatch of rowsRegion.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
			const rowHtml = rowMatch[1];
			let rowCid: string | null = null;
			for (const linkMatch of rowHtml.matchAll(/<a\b([^>]*)>/gi)) {
				const linkHref = extractHtmlAttribute(linkMatch[1] ?? "", "href");
				if (!linkHref) continue;
				const normalizedLinkHref = linkHref.replace(/contentEng\.aspx/gi, "content.aspx");
				const cidMatch = /(?:[?&]|^)cID=(\d+)\b/i.exec(normalizedLinkHref);
				if (cidMatch) {
					rowCid = cidMatch[1];
					break;
				}
			}
			if (!rowCid) continue;

			const cells = Array.from(rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)).map((m) =>
				stripTagsAndClean(m[1])
			);
			if (cells.length === 0) continue;

			const lastCell = cells[cells.length - 1];
			if (/^\d+(?:\.\d+)?$/.test(lastCell)) {
				const points = Number(lastCell);
				if (Number.isFinite(points) && points >= 0) {
					recentPointsByCid[rowCid] = points;
				}
			}
		}
	}

	const hasLoginForm = /\bUsertxt\b|\bPasswordtxt\b|login\.aspx/i.test(source);
	const hasPortalMarkers = /\bid\s*=\s*(?:"nav"|'nav'|nav\b)|cBody_GV_PublishGrades/i.test(source);
	const loggedIn = courses.length > 0 ? !hasLoginForm : !hasLoginForm && hasPortalMarkers;

	return {
		loggedIn,
		courses,
		recentPointsByCid,
	};
}

/**
 * Parse `https://grades.technion.ac.il/content.aspx?cID=<id>` HTML for the highest-priority valid final grade.
 * Priority: `Finals` (4) > `Final_C` (3) > `Final_B` (2) > `Final_A` (1).
 */
export function parseGradesCourseHtml(html: string): ParsedGradesCourse | null {
	const source = html ?? "";
	const tableInner = findTableContentById(source, "cBody_GV_StudentGrade");
	if (tableInner === null) return null;
	const tbodyMatches = Array.from(tableInner.matchAll(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/gi)).map((m) => m[1]);
	const rowsRegion =
		tbodyMatches.length > 0 ? tbodyMatches.join("\n") : tableInner.replace(/<thead\b[\s\S]*?<\/thead>/gi, "");

	let best: (ParsedGradesCourse & {priority: number}) | null = null;

	for (const rowMatch of rowsRegion.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
		const cells = Array.from(rowMatch[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)).map((m) =>
			stripTagsAndClean(m[1])
		);
		if (cells.length < 2) continue;

		const catIdx = cells.findIndex((cell) => /^(?:Finals|Final_C|Final_B|Final_A)$/i.test(cell));
		if (catIdx === -1 || catIdx + 1 >= cells.length) continue;

		const meta = FINAL_CATEGORY_META[cells[catIdx].toLowerCase()];
		if (!meta) continue;

		const normalized = normalizeGradeValue(cells[catIdx + 1]);
		if (!normalized) continue;

		if (!best || meta.priority > best.priority) {
			best = {
				grade: normalized.grade,
				binary: normalized.binary,
				category: meta.canonical,
				priority: meta.priority,
			};
		}
	}

	if (!best) return null;
	return {
		grade: best.grade,
		binary: best.binary,
		category: best.category,
	};
}

type NormalizedOverlapSets = {
	azec: Set<string>;
	contains: Set<string>;
	containedBy: Set<string>;
};

function buildNormalizedOverlapLookup(
	overlapMap: Record<string, CourseOverlapInfo>
): Map<string, NormalizedOverlapSets> {
	const lookup = new Map<string, NormalizedOverlapSets>();
	const getOrCreate = (key: string): NormalizedOverlapSets => {
		let entry = lookup.get(key);
		if (!entry) {
			entry = {azec: new Set<string>(), contains: new Set<string>(), containedBy: new Set<string>()};
			lookup.set(key, entry);
		}
		return entry;
	};

	for (const [rawNum, info] of Object.entries(overlapMap ?? {})) {
		const courseKey = normalizeCourseKey(rawNum);
		if (!courseKey || isSportCourseNum(rawNum) || !info) continue;
		const entry = getOrCreate(courseKey);
		for (const target of info.azec ?? []) {
			const targetKey = normalizeCourseKey(target);
			if (targetKey && targetKey !== courseKey) entry.azec.add(targetKey);
		}
		for (const target of info.contains ?? []) {
			const targetKey = normalizeCourseKey(target);
			if (targetKey && targetKey !== courseKey) entry.contains.add(targetKey);
		}
		for (const target of info.containedBy ?? []) {
			const targetKey = normalizeCourseKey(target);
			if (targetKey && targetKey !== courseKey) entry.containedBy.add(targetKey);
		}
	}
	return lookup;
}

function getCourseSupersedeResult(
	a: CalculatorCourse,
	b: CalculatorCourse,
	overlapLookup: Map<string, NormalizedOverlapSets>
): "a_supersedes_b" | "b_supersedes_a" | null {
	if (isSportCourseNum(a.num) || isSportCourseNum(b.num)) return null;
	const keyA = normalizeCourseKey(a.num);
	const keyB = normalizeCourseKey(b.num);
	if (!keyA || !keyB) return null;

	const cmp = compareAttemptOrder(a, b);
	if (keyA === keyB) {
		if (cmp < 0) return "b_supersedes_a";
		if (cmp > 0) return "a_supersedes_b";
		return null;
	}

	const infoA = overlapLookup.get(keyA);
	const infoB = overlapLookup.get(keyB);
	const aContainsB = Boolean(infoA?.contains.has(keyB) || infoB?.containedBy.has(keyA));
	const bContainsA = Boolean(infoB?.contains.has(keyA) || infoA?.containedBy.has(keyB));
	const hasMutualOverlap = Boolean(infoA?.azec.has(keyB) || infoB?.azec.has(keyA));
	if (!aContainsB && !bContainsA && !hasMutualOverlap) return null;

	if (cmp < 0) return "b_supersedes_a";
	if (cmp > 0) return "a_supersedes_b";
	if (aContainsB && !bContainsA) return "a_supersedes_b";
	if (bContainsA && !aContainsB) return "b_supersedes_a";
	return null;
}

/**
 * Non-destructively merge pulled portal grades into existing stored calculator courses.
 * Preserves user-added courses, user `perm_ignored`/`selected` flags, repairs corrupted names,
 * and marks older or contained overlapping non-sport courses as `perm_ignored = true`.
 */
export function mergePulledGrades(
	existing: CalculatorCourse[],
	pulled: CalculatorCourse[],
	overlapMap: Record<string, CourseOverlapInfo> = {}
): MergePulledGradesResult {
	const merged: CalculatorCourse[] = (existing ?? []).map((course) => ({...course}));

	// Deduplicate incoming pulled list by (normalized num, year, semester) keeping latest occurrence
	const dedupedPulledMap = new Map<string, CalculatorCourse>();
	for (const course of pulled ?? []) {
		const key = `${normalizeCourseKey(course.num)}|${course.year}|${course.semester}`;
		dedupedPulledMap.set(key, {...course});
	}

	let added = 0;
	let updated = 0;
	let changed = false;

	for (const incoming of dedupedPulledMap.values()) {
		const incomingKey = normalizeCourseKey(incoming.num);
		const existingMatch = merged.find(
			(item) =>
				item.id === incoming.id ||
				(normalizeCourseKey(item.num) === incomingKey &&
					item.year === incoming.year &&
					item.semester === incoming.semester)
		);

		if (existingMatch) {
			const trimmedIncomingName = incoming.name.trim();
			const shouldUpdateName =
				trimmedIncomingName.length > 0 &&
				(!trimmedIncomingName.includes("\uFFFD") || existingMatch.name.includes("\uFFFD"));
			const nextName = shouldUpdateName ? trimmedIncomingName : existingMatch.name;
			const nextPoints =
				incoming.points > 0 || existingMatch.points === 0 ? incoming.points : existingMatch.points;
			const nextGrade = incoming.grade;
			const nextBinary = incoming.binary;

			if (
				existingMatch.grade !== nextGrade ||
				existingMatch.binary !== nextBinary ||
				existingMatch.name !== nextName ||
				existingMatch.points !== nextPoints
			) {
				existingMatch.grade = nextGrade;
				existingMatch.binary = nextBinary;
				existingMatch.name = nextName;
				existingMatch.points = nextPoints;
				updated++;
				changed = true;
			}
		} else {
			merged.push({...incoming});
			added++;
			changed = true;
		}
	}

	const overlapLookup = buildNormalizedOverlapLookup(overlapMap);
	const supersededIndices = new Set<number>();
	for (let i = 0; i < merged.length; i++) {
		for (let j = i + 1; j < merged.length; j++) {
			const outcome = getCourseSupersedeResult(merged[i], merged[j], overlapLookup);
			if (outcome === "b_supersedes_a") supersededIndices.add(i);
			else if (outcome === "a_supersedes_b") supersededIndices.add(j);
		}
	}

	for (const idx of supersededIndices) {
		const course = merged[idx];
		if (!course.perm_ignored || course.selected) {
			course.perm_ignored = true;
			course.selected = false;
			changed = true;
		}
	}

	const nonIgnored = merged.filter((course) => !course.perm_ignored);
	if (nonIgnored.length > 0 && !nonIgnored.some((course) => course.selected)) {
		let latestAttempt = nonIgnored[0];
		for (let i = 1; i < nonIgnored.length; i++) {
			if (compareAttemptOrder(nonIgnored[i], latestAttempt) > 0) {
				latestAttempt = nonIgnored[i];
			}
		}
		for (const course of merged) {
			if (
				!course.perm_ignored &&
				course.year === latestAttempt.year &&
				course.semester === latestAttempt.semester &&
				!course.selected
			) {
				course.selected = true;
				changed = true;
			}
		}
	}

	return {
		merged,
		added,
		updated,
		changed,
	};
}
