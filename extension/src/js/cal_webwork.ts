import {CommonPopup} from "./common_popup.js";
import {CommonCalendar} from "./common_calendar.js";
import {
	buildCourseNameLookup,
	extractCourseDigits,
	formatResolvedCourseName,
	isNumericCourseName,
	lookupCourseName,
	resolveMissingCourseNamesViaSap,
} from "./course_names.js";

const popup = new CommonPopup("מטלות קרובות - וובוורק", ["calendar"], document.title);
const calendar = new CommonCalendar(popup, "webwork", document.title);

await calendar.progress(async () => {
	const storageData: StorageData = await chrome.storage.local.get({
		cal_seen: 0,
		webwork_cal_events: {},
		webwork_cal_courses: {},
		webwork_cal_update: 0,
		pinned_assignments: [],
		moodle_cal_courses: {},
		sap_course_names_cache: {},
		grades: [],
	});

	const sapCachedNames: Record<string, string> = {};
	for (const [k, v] of Object.entries(storageData.sap_course_names_cache ?? {})) {
		if (v?.name && !isNumericCourseName(v.name)) sapCachedNames[k] = v.name;
	}
	let coursesLookup = buildCourseNameLookup(storageData.moodle_cal_courses, sapCachedNames, storageData.grades);

	const courseByLti: {[key: string]: WebWorkCourse} = {};
	const missingNums = new Set<string>();
	for (const course of Object.values(storageData.webwork_cal_courses)) {
		if (!course?.lti) continue;
		courseByLti[course.lti] = course;
		if (isNumericCourseName(course.name)) {
			const cnum = course.num ?? extractCourseDigits(course.name);
			if (cnum && !lookupCourseName(cnum, coursesLookup)) missingNums.add(cnum);
		}
	}

	if (missingNums.size > 0) {
		const sapResolved = await resolveMissingCourseNamesViaSap(Array.from(missingNums, (num) => ({num})));
		if (Object.keys(sapResolved).length > 0) {
			coursesLookup = buildCourseNameLookup(
				storageData.moodle_cal_courses,
				sapCachedNames,
				sapResolved,
				storageData.grades
			);
		}
	}

	const courseMap: {[key: string]: string} = {};
	for (const [lti, course] of Object.entries(courseByLti)) {
		const cnum = course.num ?? extractCourseDigits(course.name);
		const resolved = formatResolvedCourseName(course.name, cnum, coursesLookup);
		if (resolved) courseMap[lti] = resolved;
	}

	const date = new Date(storageData.webwork_cal_update);
	document.getElementById("last_check")!.style.display = "block";
	document.getElementById("last_check")!.textContent += storageData.webwork_cal_update
		? ` ${date.toLocaleDateString("he-IL", {
				year: "numeric",
				month: "numeric",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			})}.`
		: " לא ידוע";

	const webworkCalendarData = storageData.webwork_cal_events,
		sortedAssignments: [number, {h: string; due: string; ts: number; seen: boolean; done: boolean}][] = [],
		newAssignmentsList: HWAssignment[] = [],
		finishedAssignmentsList: HWAssignment[] = [];
	Object.keys(webworkCalendarData).forEach((assignment) => {
		sortedAssignments.push([parseInt(assignment), webworkCalendarData[assignment]]);
	});
	sortedAssignments.sort((a, b) => {
		return a[1].ts - b[1].ts || a[1].h.localeCompare(b[1].h);
	});
	for (const assignment of sortedAssignments) {
		const courseLTI = assignment[0].toString().substring(0, assignment[0].toString().indexOf("000"));
		const eventID = assignment[0],
			eventURL = `https://moodle26.technion.ac.il/mod/lti/launch.php?id=${courseLTI}`;
		const assignmentObject: HWAssignment = {
			name: assignment[1].h,
			description: "",
			course: courseMap[courseLTI] ?? "",
			finalDate: assignment[1].due,
			newEh: !assignment[1].seen,
			goToFunc: () => window.open(eventURL, "_blank"),
			eventID: eventID,
			timestamp: assignment[1].ts,
			sys: "webwork",
			done: assignment[1].done,
			pinned: storageData.pinned_assignments.includes(eventID),
		};
		if (assignment[1].done) finishedAssignmentsList.push(assignmentObject);
		else newAssignmentsList.push(assignmentObject);
		assignment[1].seen = true;
	}
	await chrome.storage.local.set({
		cal_seen: await calendar.removeCalendarAlert(storageData.cal_seen),
		webwork_cal_events: webworkCalendarData,
	});
	return {new_list: newAssignmentsList, finished_list: finishedAssignmentsList};
});
