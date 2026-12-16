import {escapeHtml} from "./api.js";

export const SEMESTER_ORDER = {
	חורף: 1,
	אביב: 2,
	קיץ: 3,
};

export function isNumericCourse(course) {
	return !course.binary && !Number.isNaN(Number(course.grade));
}

export function isFailedCourse(course) {
	if (isNumericCourse(course)) {
		return Number(course.grade) < 55;
	}
	return course.grade === "נכשל" || course.grade === "לא עובר";
}

export function isPassingCreditsCourse(course) {
	if (isNumericCourse(course)) {
		return Number(course.grade) >= 55;
	}
	return course.grade === "עובר" || course.grade === "פטור עם ניקוד";
}

/**
 * Replicates extension/src/js/calculator.ts calculateTableStats + updateAllStats:
 * - Numeric grades (including < 55 failed numeric grades) contribute to weighted GPA.
 * - Binary grades ("עובר", "פטור עם ניקוד", "פטור", "פטור ללא ניקוד", "נכשל") never enter numeric GPA.
 * - Passing credits include numeric >= 55 and binary "עובר" / "פטור עם ניקוד".
 * - Success rate = passing-non-failed points / total registered points.
 */
export function computeGradeStats(courses) {
	let weightedSum = 0;
	let pointsTotal = 0;
	let pointsForAverage = 0;
	let pointsPassed = 0;
	let pointsNotFailed = 0;

	for (const course of courses) {
		const pts = Number(course.points) || 0;
		pointsTotal += pts;

		if (isNumericCourse(course)) {
			const g = Number(course.grade);
			weightedSum += pts * g;
			pointsForAverage += pts;
			if (g >= 55) {
				pointsPassed += pts;
				pointsNotFailed += pts;
			}
		} else {
			if (isPassingCreditsCourse(course)) {
				pointsPassed += pts;
			}
			if (!isFailedCourse(course)) {
				pointsNotFailed += pts;
			}
		}
	}

	const avgValue = pointsForAverage > 0 ? weightedSum / pointsForAverage : null;
	return {
		count: courses.length,
		pointsTotal,
		pointsPassed,
		pointsForAverage,
		avgValue,
		avgFormatted: avgValue !== null ? avgValue.toFixed(2) : "—",
		successRate: pointsTotal > 0 ? ((100 * pointsNotFailed) / pointsTotal).toFixed(1) : "0.0",
	};
}

export function groupCoursesBySemester(courses) {
	const groupsMap = new Map();
	for (const course of courses) {
		const key = `${course.year}|${course.semester}`;
		let group = groupsMap.get(key);
		if (!group) {
			group = {
				key,
				year: Number(course.year) || 0,
				semester: course.semester || "",
				courses: [],
			};
			groupsMap.set(key, group);
		}
		group.courses.push(course);
	}

	const groups = Array.from(groupsMap.values()).map((g) => {
		const sortedCourses = [...g.courses].sort(
			(a, b) => (parseInt(a.num, 10) || 0) - (parseInt(b.num, 10) || 0) || a.name.localeCompare(b.name, "he")
		);
		return {
			...g,
			courses: sortedCourses,
			stats: computeGradeStats(sortedCourses),
		};
	});

	const compareAsc = (a, b) =>
		a.year - b.year || (SEMESTER_ORDER[a.semester] || 0) - (SEMESTER_ORDER[b.semester] || 0);

	const oldestFirst = [...groups].sort(compareAsc);
	const newestFirst = [...groups].sort((a, b) => compareAsc(b, a));
	return {newestFirst, oldestFirst};
}

export function formatPoints(pts) {
	const n = Number(pts) || 0;
	return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
}

export function buildTrendChartSvg(semestersOldestFirst) {
	const numericPoints = semestersOldestFirst.filter((s) => s.stats.avgValue !== null);
	if (numericPoints.length === 0) {
		return `<div class="empty-text" style="padding: 16px 0; text-align: center;">אין עדיין ציונים מספריים להצגת גרף מגמה</div>`;
	}

	const W = 560;
	const H = 156;
	const padL = 32;
	const padR = 32;
	const padT = 26;
	const padB = 32;
	const plotW = W - padL - padR;
	const plotH = H - padT - padB;

	const values = numericPoints.map((s) => s.stats.avgValue);
	let minVal = Math.min(...values);
	let maxVal = Math.max(...values);
	if (maxVal - minVal < 8) {
		const mid = (maxVal + minVal) / 2;
		minVal = Math.max(0, mid - 4);
		maxVal = Math.min(100, mid + 4);
	} else {
		minVal = Math.max(0, Math.floor(minVal - 2));
		maxVal = Math.min(100, Math.ceil(maxVal + 2));
	}
	const range = Math.max(1, maxVal - minVal);

	const coords = numericPoints.map((s, idx) => {
		const x = numericPoints.length === 1 ? padL + plotW / 2 : padL + (idx / (numericPoints.length - 1)) * plotW;
		const y = padT + (1 - (s.stats.avgValue - minVal) / range) * plotH;
		const shortYear = String(s.year).slice(-2);
		const label = `${s.semester} ${shortYear}`;
		return {x, y, avg: s.stats.avgFormatted, label};
	});

	const gridY = [0, 0.5, 1].map((t) => padT + t * plotH);
	const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
	const areaPoints =
		coords.length > 1
			? `${coords[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} ${linePoints} ${coords[coords.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)}`
			: "";

	return `
		<svg class="trend-svg" viewBox="0 0 ${W} ${H}" dir="ltr" role="img" aria-label="גרף מגמת ממוצעים לפי סמסטר">
			<defs>
				<linearGradient id="gpa-area-grad" x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" stop-color="#5E6AD2" stop-opacity="0.32"/>
					<stop offset="100%" stop-color="#5E6AD2" stop-opacity="0.0"/>
				</linearGradient>
			</defs>
			${gridY
				.map(
					(y) =>
						`<line x1="${padL - 8}" y1="${y.toFixed(1)}" x2="${W - padR + 8}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.08" stroke-dasharray="3 4"/>`
				)
				.join("")}
			${areaPoints ? `<polygon points="${areaPoints}" fill="url(#gpa-area-grad)"/>` : ""}
			${
				coords.length > 1
					? `<polyline points="${linePoints}" fill="none" stroke="#5E6AD2" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`
					: ""
			}
			${coords
				.map(
					(c) => `
					<g>
						<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="#5E6AD2" stroke="var(--canvas-base)" stroke-width="2"/>
						<text x="${c.x.toFixed(1)}" y="${(c.y - 10).toFixed(1)}" text-anchor="middle" fill="var(--text-primary)" font-size="11" font-weight="600" style="font-variant-numeric: tabular-nums;">${escapeHtml(c.avg)}</text>
						<text x="${c.x.toFixed(1)}" y="${H - 9}" text-anchor="middle" fill="var(--text-secondary)" font-size="11.5" font-weight="500">${escapeHtml(c.label)}</text>
					</g>
				`
				)
				.join("")}
		</svg>
	`;
}
