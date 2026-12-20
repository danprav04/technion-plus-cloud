import {CommonPopup} from "./common_popup.js";
import {CommonCalendar} from "./common_calendar.js";
import {reverseString, xorStrings} from "./utils.js";
import {
	buildCourseNameLookup,
	extractCourseDigits,
	formatResolvedCourseName,
	isNumericCourseName,
	lookupCourseName,
	resolveMissingCourseNamesViaSap,
} from "./course_names.js";

const popup = new CommonPopup('מטלות קרובות - מדמ"ח', ["calendar"], document.title);
const calendar = new CommonCalendar(popup, "cs", document.title);

await calendar.progress(async () => {
	const storageData: StorageData = await chrome.storage.local.get({
		cal_seen: 0,
		cs_cal_finished: [],
		cs_cal_seen: {},
		cs_cal_pass: "",
		uidn_arr: ["", ""],
		pinned_assignments: [],
		moodle_cal_courses: {},
		sap_course_names_cache: {},
		grades: [],
	});

	const calendarPass = reverseString(xorStrings(`${storageData.uidn_arr[0]}`, storageData.uidn_arr[1]));
	if (calendarPass.length === 0 || storageData.cs_cal_pass === "")
		throw new Error("לא הגדרת מספר זהות/סיסמת יומן; יש למלא פרטים אלו בהגדרות התוסף.");

	const calendarUrl = `https://grades.cs.technion.ac.il/cal/${calendarPass}/${encodeURIComponent(storageData.cs_cal_pass)}`;
	let eventSections: string[];
	try {
		const responseData: {response: string; responseURL: string} = await popup.XHR(calendarUrl, "text");
		const unfoldedResponse = responseData.response.replace(/\r?\n[ \t]/g, "");
		eventSections = unfoldedResponse.split("BEGIN:VEVENT");
	} catch (errCode) {
		const errorMessages = [
			'אירעה שגיאה בניסיון לגשת אל שרת הפקולטה למדמ"ח, אנא נסה שנית מאוחר יותר.',
			'השרת של הפקולטה למדמ"ח מסרב לקבל את סיסמת היומן שלך. הוראות לחידוש סיסמת יומן ה-GR++ נמצאות בהגדרות התוסף.',
		];
		const errorMessage = errCode === 401 ? errorMessages[1] : errorMessages[0];
		// eslint-disable-next-line preserve-caught-error
		throw new Error(errorMessage);
	}
	if (eventSections.length === 1) return {new_list: [], finished_list: []};

	const sapCachedNames: Record<string, string> = {};
	for (const [k, v] of Object.entries(storageData.sap_course_names_cache ?? {})) {
		if (v?.name && !isNumericCourseName(v.name)) sapCachedNames[k] = v.name;
	}
	let coursesLookup = buildCourseNameLookup(storageData.moodle_cal_courses, sapCachedNames, storageData.grades);

	const THIRTY_DAYS = 2592e6,
		currentTime = Date.now(),
		DAYS = "ראשון שני שלישי רביעי חמישי שישי שבת".split(" "),
		regexPatterns = {
			summary: /SUMMARY;LANGUAGE=en-US:(.+)/,
			banned: /Exam|moed| - Late|הרצא|תרגול|סדנה/,
			uid: /UID:[0-9.]+HW([0-9]+)/,
			time: /(?<Y>\d{4})(?<M>\d{2})(?<D>\d{2})(T(?<TH>\d{2})(?<TM>\d{2}))?/,
			description: /DESCRIPTION;LANGUAGE=en-US:([^,\r\n]+)/,
			url: /URL:(.+)/,
		};
	const finishedItems: number[] = [],
		seenItems: {[key: string]: string} = {},
		pendingEntries: Array<{assignment: HWAssignment; rawDesc: string; courseNum: string | null}> = [],
		missingNums = new Set<string>();
	let toDoList: HWAssignment[] = [],
		finishedList: HWAssignment[] = [],
		courseName = "";
	for (let i = 1; i < eventSections.length; i++) {
		const summary = eventSections[i].match(regexPatterns.summary)?.[1];
		if (!summary) continue;
		let trimmedSummary = summary.split("(")[0].trim();
		if (regexPatterns.banned.test(trimmedSummary)) continue;

		if (eventSections[i].includes("icspasswordexpired") || eventSections[i].includes("icspasswordexpired1")) {
			throw new Error('סיסמת היומן של הצגת המטלות של מדמ"ח פגה! כנס בדחיפות להגדרות התוסף להוראות חידוש הסיסמה!');
		}

		const eventUIDMatch = eventSections[i].match(regexPatterns.uid)?.[1];
		if (!eventUIDMatch) continue;
		const eventID = parseInt(eventUIDMatch);
		if (isNaN(eventID)) continue;

		const timeMatch = eventSections[i].match(regexPatterns.time)?.groups as {[key: string]: string} | undefined;
		if (!timeMatch) continue;
		const dueDate = new Date(
			`${timeMatch.Y}-${timeMatch.M}-${timeMatch.D}T${timeMatch.TH || 23}:${timeMatch.TM || 59}:00+03:00`
		);
		const isPinned = storageData.pinned_assignments.includes(eventID);
		if ((!isPinned && dueDate.getTime() < currentTime) || dueDate.getTime() > currentTime + THIRTY_DAYS) continue;

		if (eventSections[i].includes(".PHW")) {
			if (dueDate.getTime() > currentTime) {
				trimmedSummary = trimmedSummary.replace("פרסום של ", "");
				if (Object.hasOwn(seenItems, courseName))
					seenItems[courseName] = seenItems[courseName].replace(`[[${trimmedSummary}]]`, "");
				toDoList = toDoList.filter((element) => element.eventID !== eventID);
				finishedList = finishedList.filter((element) => element.eventID !== eventID);
			}
			continue;
		}
		const formattedDate = `יום ${DAYS[dueDate.getDay()]}, ${timeMatch.D}.${timeMatch.M}.${timeMatch.Y}`;

		const rawDesc = (eventSections[i].match(regexPatterns.description)?.[1] ?? "").trim(),
			eventURL = eventSections[i].match(regexPatterns.url)?.[1]?.trim() ?? "https://www.technion.ac.il";

		const parenMatch = /\(([^)]+)\)/.exec(summary);
		courseName = parenMatch ? parenMatch[1].trim() : "";
		if (courseName) {
			if (!Object.hasOwn(seenItems, courseName)) seenItems[courseName] = "";
			seenItems[courseName] += `[[${trimmedSummary}]]`;
		}

		const newEventEh = !(
			courseName &&
			Object.hasOwn(storageData.cs_cal_seen, courseName) &&
			storageData.cs_cal_seen[courseName].includes(`[[${trimmedSummary}]]`)
		);

		const finishedEh = storageData.cs_cal_finished.includes(eventID);
		if (finishedEh) finishedItems.push(eventID);

		const courseNum = extractCourseDigits(courseName) ?? (courseName || null);
		if ((!rawDesc || isNumericCourseName(rawDesc)) && courseNum && !lookupCourseName(courseNum, coursesLookup)) {
			missingNums.add(courseNum);
		}

		const Assignment: HWAssignment = {
			name: trimmedSummary,
			description: "",
			finalDate: formattedDate,
			newEh: newEventEh,
			goToFunc: () => window.open(eventURL, "_blank"),
			eventID: eventID,
			timestamp: dueDate.getTime(),
			sys: "cs",
			course: "",
			done: finishedEh,
			pinned: isPinned,
		};
		pendingEntries.push({assignment: Assignment, rawDesc, courseNum});
		if (finishedEh) finishedList.push(Assignment);
		else toDoList.push(Assignment);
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

	for (const entry of pendingEntries) {
		entry.assignment.course =
			entry.rawDesc && !isNumericCourseName(entry.rawDesc)
				? entry.rawDesc
				: (formatResolvedCourseName(entry.rawDesc || entry.courseNum, entry.courseNum, coursesLookup) ?? "");
	}

	await chrome.storage.local.set({
		cal_seen: await calendar.removeCalendarAlert(storageData.cal_seen),
		cs_cal_finished: finishedItems,
		cs_cal_seen: seenItems,
		cs_cal_update: currentTime,
	});
	toDoList.sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));
	finishedList.sort((a, b) => a.timestamp - b.timestamp || a.name.localeCompare(b.name));
	return {new_list: toDoList, finished_list: finishedList};
});
