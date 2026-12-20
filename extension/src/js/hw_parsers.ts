import {
	buildCourseNameLookup,
	extractCourseDigits,
	formatResolvedCourseName,
	isNumericCourseName,
	parseMoodleCategory,
	parseUnresolvedCourseLabel,
	type CourseNameLookupInput,
} from "./course_names.js";

export type MoodleFilterToggles = {
	appeals: boolean;
	zooms: boolean;
	attendance: boolean;
	reserveDuty: boolean;
};

export type ParseMoodleIcalOptions = {
	courses: {[key: string]: string} | Map<string, string>;
	finishedIds: number[];
	pinnedIds: number[];
	filterToggles: MoodleFilterToggles;
	nowMs?: number;
	maxDescriptionLength?: number;
};

export type ParseCsIcalOptions = {
	finishedIds: number[];
	pinnedIds: number[];
	courses?: {[key: string]: string} | Map<string, string>;
	nowMs?: number;
};

export type ParseCsIcalResult = {ok: true; assignments: CloudAssignment[]} | {ok: false; error: "expired"};

const ONE_DAY_MS = 864e5;
const THIRTY_DAYS_MS = 2592e6;

/** Unfold RFC 5545 folded iCal lines. */
export function unfoldIcal(rawIcal: string): string {
	return rawIcal.replace(/\r?\n[ \t]/g, "");
}

/** Unescape RFC 5545 text escapes (\, \; \\ \n). */
function unescapeIcalText(value: string): string {
	return value.replace(/\\n/gi, " ").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

/**
 * Extract unique `{num, peryr, perid}` course descriptors from Moodle iCal `CATEGORIES:` lines
 * for pre-resolving missing course names via SAP OData.
 */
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

/**
 * Parse Moodle calendar export text into normalized cloud assignments.
 * Mirrors the filtering, date parsing, and course-name resolution of cal_moodle.ts
 * while capping description at `maxDescriptionLength` (default 500) instead of 95.
 */
export function parseMoodleIcal(rawIcal: string, options: ParseMoodleIcalOptions): CloudAssignment[] {
	const unfolded = unfoldIcal(rawIcal);
	const events = unfolded.split("BEGIN:VEVENT");
	if (events.length <= 1) return [];

	const nowMs = options.nowMs ?? Date.now();
	const maxDescriptionLength = options.maxDescriptionLength ?? 500;
	const finishedSet = new Set(options.finishedIds);
	const pinnedSet = new Set(options.pinnedIds);
	const coursesLookup = buildCourseNameLookup(options.courses);
	const assignments: CloudAssignment[] = [];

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
		if (Number.isNaN(dueMs) || (!pinnedSet.has(eventId) && dueMs < nowMs - ONE_DAY_MS)) continue;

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

		assignments.push({
			uid: `moodle:${eventId}`,
			sys: "moodle",
			eventId,
			title,
			description,
			course: courseName,
			courseNum,
			dueAt: dueMs,
			done: finishedSet.has(eventId),
			pinned: pinnedSet.has(eventId),
			url,
		});
	}

	return assignments;
}

/**
 * Parse CS (grades.cs.technion.ac.il) calendar export text into normalized cloud assignments.
 * Mirrors the filtering, date parsing (+03:00), .PHW removal, and course extraction of cal_cs.ts + organizer.ts.
 */
export function parseCsIcal(rawIcal: string, options: ParseCsIcalOptions): ParseCsIcalResult {
	const unfolded = unfoldIcal(rawIcal);
	const eventSections = unfolded.split("BEGIN:VEVENT");
	if (eventSections.length <= 1) return {ok: true, assignments: []};

	const currentTime = options.nowMs ?? Date.now();
	const finishedSet = new Set(options.finishedIds);
	const pinnedSet = new Set(options.pinnedIds);
	const coursesLookup = buildCourseNameLookup(options.courses);
	const regexPatterns = {
		summary: /SUMMARY;LANGUAGE=en-US:(.+)/,
		banned: /Exam|moed| - Late|הרצא|תרגול|סדנה/,
		uid: /UID:[0-9.]+P?HW([0-9]+)/,
		time: /(?<Y>\d{4})(?<M>\d{2})(?<D>\d{2})(T(?<TH>\d{2})(?<TM>\d{2}))?/,
		description: /DESCRIPTION;LANGUAGE=en-US:([^,\r\n]+)/,
		url: /URL:(.+)/,
	};

	let assignments: CloudAssignment[] = [];

	for (let i = 1; i < eventSections.length; i++) {
		const section = eventSections[i];
		if (section.includes("icspasswordexpired")) {
			return {ok: false, error: "expired"};
		}

		const summaryMatch = section.match(regexPatterns.summary);
		if (!summaryMatch) continue;
		const summary = unescapeIcalText(summaryMatch[1]).trim();
		const trimmedSummary = summary.split("(")[0].trim();
		if (regexPatterns.banned.test(trimmedSummary)) continue;

		const eventUIDMatch = section.match(regexPatterns.uid)?.[1];
		if (!eventUIDMatch) continue;
		const eventId = parseInt(eventUIDMatch, 10);
		if (Number.isNaN(eventId)) continue;

		const timeMatch = section.match(regexPatterns.time)?.groups;
		if (!timeMatch) continue;
		const dueMs = new Date(
			`${timeMatch.Y}-${timeMatch.M}-${timeMatch.D}T${timeMatch.TH || 23}:${timeMatch.TM || 59}:00+03:00`
		).getTime();
		if (
			Number.isNaN(dueMs) ||
			(!pinnedSet.has(eventId) && dueMs < currentTime) ||
			dueMs > currentTime + THIRTY_DAYS_MS
		)
			continue;

		if (section.includes(".PHW")) {
			if (dueMs > currentTime) {
				assignments = assignments.filter((element) => element.eventId !== eventId);
			}
			continue;
		}

		const parenOpen = summary.indexOf("(");
		const parenClose = parenOpen >= 0 ? summary.indexOf(")", parenOpen + 1) : -1;
		const courseNumRaw =
			parenOpen >= 0 && parenClose > parenOpen ? summary.slice(parenOpen + 1, parenClose).trim() : "";
		const courseNum = extractCourseDigits(courseNumRaw) ?? (courseNumRaw || null);
		const descCourseName = (section.match(regexPatterns.description)?.[1] ?? "").trim();
		const course =
			descCourseName && !isNumericCourseName(descCourseName)
				? descCourseName
				: formatResolvedCourseName(descCourseName || courseNum, courseNum, coursesLookup);
		const eventURL = (section.match(regexPatterns.url)?.[1] ?? "").trim() || "https://www.technion.ac.il";

		assignments.push({
			uid: `cs:${eventId}`,
			sys: "cs",
			eventId,
			title: trimmedSummary,
			description: "",
			course,
			courseNum,
			dueAt: dueMs,
			done: finishedSet.has(eventId),
			pinned: pinnedSet.has(eventId),
			url: eventURL,
		});
	}

	return {ok: true, assignments};
}

/** Build normalized cloud assignments from stored WeBWorK events and course mappings. */
export function buildWebworkAssignments(
	events: {[key: string]: WebWorkAssignment},
	courses: {[key: string]: WebWorkCourse},
	pinnedIds: number[],
	moodleCourses: {[key: string]: string} | Map<string, string> = {}
): CloudAssignment[] {
	const courseByLti: {[key: string]: WebWorkCourse} = {};
	for (const course of Object.values(courses)) {
		if (course?.lti) courseByLti[course.lti] = course;
	}

	const coursesLookup = buildCourseNameLookup(moodleCourses);
	const nameToCourseNum = new Map<string, string | null>();
	for (const [num, name] of coursesLookup.entries()) {
		const trimmed = name.trim();
		if (!nameToCourseNum.has(trimmed)) nameToCourseNum.set(trimmed, num);
		else if (nameToCourseNum.get(trimmed) !== num) nameToCourseNum.set(trimmed, null);
	}

	const pinnedSet = new Set(pinnedIds);
	const assignments: CloudAssignment[] = [];

	for (const [idStr, item] of Object.entries(events)) {
		const eventId = parseInt(idStr, 10);
		if (Number.isNaN(eventId) || !item) continue;

		const zeroIdx = idStr.indexOf("000");
		const courseLti = zeroIdx > 0 ? idStr.slice(0, zeroIdx) : "";
		const wwCourse = courseLti ? courseByLti[courseLti] : undefined;
		const rawCourseName = wwCourse?.name ?? null;
		const parsedLabel = parseUnresolvedCourseLabel(rawCourseName);
		const courseNum =
			wwCourse?.num ??
			parsedLabel.num ??
			(rawCourseName ? (nameToCourseNum.get(rawCourseName.trim()) ?? null) : null);
		const courseName = formatResolvedCourseName(rawCourseName, courseNum, coursesLookup, parsedLabel.semester);
		const url = courseLti ? `https://moodle26.technion.ac.il/mod/lti/launch.php?id=${courseLti}` : null;
		const dueAt = typeof item.ts === "number" && Number.isFinite(item.ts) && item.ts > 0 ? item.ts : null;

		assignments.push({
			uid: `webwork:${eventId}`,
			sys: "webwork",
			eventId,
			title: item.h ?? "",
			description: "",
			course: courseName,
			courseNum,
			dueAt,
			done: Boolean(item.done),
			pinned: pinnedSet.has(eventId),
			url,
		});
	}

	return assignments;
}

/** Build normalized cloud assignments from user-added organizer agenda entries. */
export function buildUserAgendaAssignments(
	userAgenda: {[key: string]: HWAssignment},
	pinnedIds: number[],
	courses: {[key: string]: string} | Map<string, string> = {}
): CloudAssignment[] {
	const pinnedSet = new Set(pinnedIds);
	const coursesLookup = buildCourseNameLookup(courses);
	const assignments: CloudAssignment[] = [];

	for (const [idStr, item] of Object.entries(userAgenda)) {
		if (!item) continue;
		const eventId =
			typeof item.eventID === "number" && Number.isFinite(item.eventID) ? item.eventID : parseInt(idStr, 10);
		if (Number.isNaN(eventId)) continue;

		const dueAt =
			typeof item.timestamp === "number" && Number.isFinite(item.timestamp) && item.timestamp > 0
				? item.timestamp
				: null;
		let description = (item.description ?? "").trim();
		if (description.length > 500) description = `${description.slice(0, 497)}...`;
		const pinned = typeof item.pinned === "boolean" ? item.pinned : pinnedSet.has(eventId);
		const parsedLabel = parseUnresolvedCourseLabel(item.course);
		const courseNum = parsedLabel.num;
		const course = item.course
			? formatResolvedCourseName(item.course, courseNum, coursesLookup, parsedLabel.semester)
			: null;

		assignments.push({
			uid: `ua:${eventId}`,
			sys: "ua",
			eventId,
			title: item.name ?? "",
			description,
			course,
			courseNum,
			dueAt,
			done: Boolean(item.done),
			pinned,
			url: null,
		});
	}

	return assignments;
}
