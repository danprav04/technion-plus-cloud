import {generateCalculatorCourseId} from "../grades_parser.js";

export const SEMESTER_ORDER: Record<Semester, number> = {
	"חורף": 1,
	"אביב": 2,
	"קיץ": 3,
};

export interface GpaStats {
	count: number;
	avg: number;
	totalPoints: number;
	passedPoints: number;
	successRate: number;
}

export function isCourseFailed(course: CalculatorCourse): boolean {
	if (course.binary) return course.grade === "נכשל";
	const numeric = Number(course.grade);
	return Number.isFinite(numeric) && numeric < 55;
}

export function isCoursePassed(course: CalculatorCourse): boolean {
	if (course.binary) return course.grade === "עובר" || course.grade === "פטור עם ניקוד";
	const numeric = Number(course.grade);
	return Number.isFinite(numeric) && numeric >= 55;
}

export function computeGpaStats(courses: CalculatorCourse[]): GpaStats {
	let weightedSum = 0;
	let gradedPoints = 0;
	let totalPoints = 0;
	let passedPoints = 0;

	for (const course of courses) {
		const pts = Number(course.points) || 0;
		totalPoints += pts;
		if (isCoursePassed(course)) passedPoints += pts;

		if (!course.binary) {
			const numeric = Number(course.grade);
			if (Number.isFinite(numeric)) {
				weightedSum += pts * numeric;
				gradedPoints += pts;
			}
		}
	}

	return {
		count: courses.length,
		avg: gradedPoints > 0 ? weightedSum / gradedPoints : 0,
		totalPoints,
		passedPoints,
		successRate: totalPoints > 0 ? (100 * passedPoints) / totalPoints : 0,
	};
}

export function sortCoursesNewestFirst(courses: CalculatorCourse[]): CalculatorCourse[] {
	return [...courses].sort(
		(a, b) =>
			b.year - a.year ||
			SEMESTER_ORDER[b.semester] - SEMESTER_ORDER[a.semester] ||
			(parseInt(a.num, 10) || 0) - (parseInt(b.num, 10) || 0)
	);
}

export function findLatestSemesterKey(courses: CalculatorCourse[]): {year: number; semester: Semester} | null {
	if (courses.length === 0) return null;
	let latestYear = courses[0].year;
	let latestSem = courses[0].semester;
	for (const c of courses) {
		if (c.year > latestYear || (c.year === latestYear && SEMESTER_ORDER[c.semester] > SEMESTER_ORDER[latestSem])) {
			latestYear = c.year;
			latestSem = c.semester;
		}
	}
	return {year: latestYear, semester: latestSem};
}

export function coursesToCsv(courses: CalculatorCourse[]): string {
	const header = ["מספר קורס", "שם הקורס", "נקודות", "ציון", "סמסטר", "שנה"];
	const escape = (val: string | number) => {
		const str = String(val ?? "");
		return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
	};
	const rows = courses.map((c) => [c.num, c.name, c.points, c.grade, c.semester, c.year].map(escape).join(","));
	return `\uFEFF${header.join(",")}\n${rows.join("\n")}`;
}

export function parseCsvGrades(text: string): CalculatorCourse[] {
	const lines = text
		.replace(/^\uFEFF/, "")
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);
	const results: CalculatorCourse[] = [];
	const startIdx = lines[0]?.includes("קורס") ? 1 : 0;

	const splitCsvRow = (line: string): string[] => {
		const cells: string[] = [];
		let cur = "";
		let inQuotes = false;
		for (let i = 0; i < line.length; i++) {
			const ch = line[i];
			if (ch === '"') {
				if (inQuotes && line[i + 1] === '"') {
					cur += '"';
					i++;
				} else {
					inQuotes = !inQuotes;
				}
			} else if (ch === "," && !inQuotes) {
				cells.push(cur.trim());
				cur = "";
			} else {
				cur += ch;
			}
		}
		cells.push(cur.trim());
		return cells;
	};

	for (let i = startIdx; i < lines.length; i++) {
		const cols = splitCsvRow(lines[i]);
		if (cols.length < 6) continue;
		const [num, name, rawPts, rawGrade, rawSem, rawYear] = cols;
		if (!["חורף", "אביב", "קיץ"].includes(rawSem)) continue;
		const year = parseInt(rawYear, 10);
		if (!Number.isFinite(year)) continue;
		const semester = rawSem as Semester;
		const numGrade = Number(rawGrade);
		const binary = rawGrade === "" || Number.isNaN(numGrade);
		results.push({
			id: generateCalculatorCourseId(num, year, semester),
			num,
			name,
			points: parseFloat(rawPts) || 0,
			binary,
			grade: binary ? rawGrade : numGrade,
			year,
			semester,
			perm_ignored: false,
			selected: false,
		});
	}
	return results;
}

export async function parseTranscriptPdf(file: File): Promise<CalculatorCourse[]> {
	const pdfjs = (await import(chrome.runtime.getURL("lib/pdfjs/pdf.min.mjs"))) as typeof import("pdfjs-dist");
	pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdfjs/pdf.worker.min.mjs");

	const data = new Uint8Array(await file.arrayBuffer());
	const pdf = await pdfjs.getDocument({data}).promise;
	let text = "";
	for (let i = 1; i <= pdf.numPages; i++) {
		const page = await pdf.getPage(i);
		const content = await page.getTextContent();
		text += `${content.items.map((item) => ("str" in item ? item.str : "")).join(" ")}\n`;
	}

	const lines = text
		.replace(/([^\n])(\d{6,})/g, "$1\n$2")
		.replace(/([^\n])(נקודות מצטברות)/g, "$1\n$2")
		.replace(/([^\n])(\d+(?:.\d+)?\s*נקודות רישום:)/g, "$1\n$2")
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean);

	const lastIdx = lines.length - 1;
	if (lastIdx >= 0) {
		const endMarker = lines[lastIdx].indexOf("סוף תעודת הציונים");
		if (endMarker >= 0) lines[lastIdx] = lines[lastIdx].slice(0, endMarker).trim();
	}

	const pattern =
		/^(\d{6}|\d{8}) ([\w\s\p{P}\u0590-\u05FF]+?) (1?\d(?:\.\d)? |20(?:\.0)? |)(\d{1,3}|עובר|לא עובר|פטור ללא ניקוד|פטור עם ניקוד|פטור) \d{4}-(\d{4}) (חורף|אביב|קיץ) ([\u0590-\u05FF]{3}"[\u0590-\u05FF]+)$/u;

	const parsed: CalculatorCourse[] = [];
	for (const line of lines) {
		const m = pattern.exec(line);
		if (!m) continue;
		const num = m[1].trim();
		const name = m[2].trim();
		const points = m[3] ? parseFloat(m[3].trim()) : 0;
		const rawGrade = m[4].trim();
		const year = parseInt(m[5].trim(), 10);
		const semester = m[6].trim() as Semester;
		const binary = Number.isNaN(parseFloat(rawGrade));
		parsed.push({
			id: generateCalculatorCourseId(num, year, semester),
			num,
			name,
			points,
			grade: binary ? rawGrade : parseFloat(rawGrade),
			year,
			semester,
			binary,
			perm_ignored: false,
			selected: false,
		});
	}
	return parsed;
}
