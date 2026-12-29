import {decodeLegacyId, getStorage, setStorage} from "../core/storage.js";
import {MOODLE_BASE_URL} from "../core/links.js";
import {
	buildCourseNameLookup,
	getCourseNumCandidates,
	isNumericCourseName,
	lookupCourseName,
	parseMoodleCourseHeading,
	resolveMissingCourseNamesViaSap,
} from "../course_names.js";
import {parseCsIcal, parseMoodleIcal} from "../hw_parsers.js";
import {notify, setBadgeState} from "./notifications.js";
import {parseHtmlViaOffscreen} from "./offscreen_client.js";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface ParsedMoodleData {
	CourseNames?: string[];
	CourseLinks?: string[];
	UserText?: string;
}

interface ParsedWebworkForm {
	action: string;
	data: Record<string, string>;
}

async function findNormalWindowId(): Promise<number | null> {
	try {
		const windows = await chrome.windows.getAll({windowTypes: ["normal"]});
		if (windows.length === 0) return null;
		const focused = windows.find((w) => w.focused && w.id !== undefined);
		return (focused ?? windows[0]).id ?? null;
	} catch {
		return null;
	}
}

function isMoodleLoggedInUrl(rawUrl: string | undefined): boolean {
	if (!rawUrl) return false;
	return (
		/^https:\/\/moodle\d+\.technion\.ac\.il\/(?:my\/?)?(?:\?.*|#.*)?$/i.test(rawUrl) &&
		!/\/(?:login|auth)\//i.test(rawUrl)
	);
}

async function fetchParsed<T = Record<string, unknown>>(
	url: string,
	info: string[],
	body = "",
	headOnly = false
): Promise<{response: T; responseURL: string}> {
	const init: RequestInit = {
		method: headOnly ? "HEAD" : body ? "POST" : "GET",
		headers: body ? {"Content-Type": "application/x-www-form-urlencoded"} : {},
		body: body || undefined,
	};
	const res = await fetch(url, init);
	if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
	const text = headOnly ? "" : await res.text();
	const parsed = await parseHtmlViaOffscreen<T>(text, info);
	return {response: parsed, responseURL: res.url};
}

async function loginMoodleNormal(headOnly: boolean): Promise<{response: ParsedMoodleData; responseURL: string} | null> {
	let tabId: number | undefined;
	try {
		const initial = await fetchParsed<ParsedMoodleData>(
			`${MOODLE_BASE_URL}/auth/oidc/`,
			["CourseNames", "CourseLinks"],
			"",
			headOnly
		);
		if (!initial.responseURL.includes("microsoft")) return initial;

		const {username, email_server, enable_login} = await getStorage(["username", "email_server", "enable_login"]);
		if (!enable_login || !username) return null;

		const windowId = await findNormalWindowId();
		if (windowId === null) return null;

		const [base, query = ""] = initial.responseURL.split("?");
		const params = new URLSearchParams(query);
		params.delete("prompt");
		params.set("login_hint", `${username}@${email_server ? "campus." : ""}technion.ac.il`);

		const tab = await chrome.tabs.create({url: `${base}?${params.toString()}`, active: false, windowId});
		tabId = tab.id;
		if (tabId === undefined) return null;

		for (let i = 0; i < 30; i++) {
			const current = await chrome.tabs.get(tabId);
			if (isMoodleLoggedInUrl(current.url)) {
				await chrome.tabs.remove(tabId).catch(() => {});
				tabId = undefined;
				return await fetchParsed<ParsedMoodleData>(
					`${MOODLE_BASE_URL}/auth/oidc/`,
					["CourseNames", "CourseLinks"],
					"",
					headOnly
				);
			}
			await delay(500);
		}
		return null;
	} catch (err) {
		console.warn("TechniOne: Moodle auto-login failed", err);
		return null;
	} finally {
		if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {});
	}
}

async function loginMoodleExternal(): Promise<{response: ParsedMoodleData; responseURL: string} | null> {
	let tabId: number | undefined;
	try {
		const initial = await fetchParsed<ParsedMoodleData>(`${MOODLE_BASE_URL}/`, [
			"CourseNames",
			"UserText",
			"CourseLinks",
		]);
		if (initial.response.UserText) return initial;

		const windowId = await findNormalWindowId();
		if (windowId === null) return null;

		const tab = await chrome.tabs.create({url: `${MOODLE_BASE_URL}/`, active: false, windowId});
		const activeTabId = tab.id;
		tabId = activeTabId;
		if (activeTabId === undefined) return null;

		for (let i = 0; i < 8; i++) {
			await delay(1000);
			try {
				const retry = await fetchParsed<ParsedMoodleData>(`${MOODLE_BASE_URL}/`, [
					"CourseNames",
					"UserText",
					"CourseLinks",
				]);
				if (retry.response.UserText) {
					await chrome.tabs.remove(activeTabId).catch(() => {});
					tabId = undefined;
					return retry;
				}
			} catch {
				// Retry transient network issues.
			}
		}
		return null;
	} catch (err) {
		console.warn("TechniOne: external Moodle login failed", err);
		return null;
	} finally {
		if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {});
	}
}

async function alertNewHW(sourceIndex: 0 | 1 | 2): Promise<void> {
	const meta = [
		{name: "מודל", flag: 1},
		{name: 'מדמ"ח', flag: 2},
		{name: "WeBWorK", flag: 4},
	][sourceIndex];

	await setBadgeState(false);
	const {cal_seen, hw_alerts} = await getStorage(["cal_seen", "hw_alerts"]);
	await setStorage({cal_seen: cal_seen | meta.flag}, "alertNewHW");
	if (hw_alerts) {
		await notify(`יש לך מטלות חדשות ב${meta.name}!`, false);
	}
}

async function syncMoodleCourses(courseHeadings: string[] | undefined): Promise<void> {
	if (!courseHeadings || courseHeadings.length === 0) return;
	const {moodle_cal_courses} = await getStorage(["moodle_cal_courses"]);
	const courses: Record<string, string> = {};
	for (const [k, v] of Object.entries(moodle_cal_courses ?? {})) {
		if (k && typeof v === "string" && !isNumericCourseName(v)) {
			courses[k] = v.trim();
		}
	}
	for (const heading of courseHeadings) {
		const parsed = parseMoodleCourseHeading(heading);
		if (parsed) courses[parsed.num] = parsed.name;
	}
	if (Object.keys(courses).length > 0) {
		await setStorage({moodle_cal_courses: courses}, "syncMoodleCourses");
	}
}

async function ensureMoodleCalProp(currentProp: string): Promise<string> {
	if (currentProp) return currentProp;
	try {
		const exportPage = await fetchParsed<{SessionKey?: string}>(`${MOODLE_BASE_URL}/calendar/export.php`, [
			"SessionKey",
		]);
		const sesskey = exportPage.response.SessionKey;
		if (!sesskey) return "";
		const postBody =
			`sesskey=${encodeURIComponent(sesskey)}&_qf__core_calendar_export_form=1` +
			`&events[exportevents]=all&period[timeperiod]=recentupcoming` +
			`&generateurl=${encodeURIComponent("השג את כתובת ה-URL של לוח השנה")}`;
		const generated = await fetchParsed<{CalendarURL?: string}>(exportPage.responseURL, ["CalendarURL"], postBody);
		const url = generated.response.CalendarURL ?? "";
		const userPart = url.split("userid=")[1]?.split("&preset_what=all")[0];
		if (!userPart) return "";
		const prop = `userid=${userPart}`;
		await setStorage({moodle_cal_prop: prop}, "ensureMoodleCalProp");
		return prop;
	} catch (err) {
		console.error("TechniOne: failed fetching Moodle calendar prop", err);
		return "";
	}
}

async function checkMoodleCalendar(
	calSeen: number,
	calendarProp: string,
	maxEventId: number,
	filterToggles: MoodleFilterToggles
): Promise<void> {
	if (calSeen & 1) {
		await setBadgeState(false);
		return;
	}
	if (!calendarProp || calendarProp === "0") return;

	try {
		const url = `${MOODLE_BASE_URL}/calendar/export_execute.php?preset_what=all&preset_time=recentupcoming&${calendarProp}`;
		const res = await fetch(url);
		if (!res.ok) return;
		const rawIcal = await res.text();
		if (!rawIcal.includes("BEGIN:VCALENDAR")) return;

		const parsed = parseMoodleIcal(rawIcal, {
			courses: {},
			finishedIds: [],
			pinnedIds: [],
			filterToggles,
		});
		const highest = parsed.reduce((max, item) => Math.max(max, item.eventId), maxEventId);
		if (highest > maxEventId) {
			await alertNewHW(0);
		}
	} catch (err) {
		console.error("TechniOne: Moodle calendar check failed", err);
	}
}

async function checkCsCalendar(
	uidnArr: [string, string],
	csPassword: string,
	seenMap: Record<string, string[]>
): Promise<void> {
	const uid = decodeLegacyId(uidnArr);
	if (!uid || !csPassword) return;

	try {
		const url = `https://grades.cs.technion.ac.il/cal/${uid}/${encodeURIComponent(csPassword)}`;
		const res = await fetch(url);
		if (!res.ok) return;
		const rawIcal = await res.text();
		const parsed = parseCsIcal(rawIcal, {
			finishedIds: [],
			pinnedIds: [],
			courses: {},
		});

		if (!parsed.ok) {
			if (parsed.error === "expired") {
				await notify('סיסמת היומן של מדמ"ח (GR++) פגה! יש לחדש אותה בהגדרות TechniOne.', false);
			}
			return;
		}

		const now = Date.now();
		const thirtyDaysAhead = now + THIRTY_DAYS_MS;
		const hasNew = parsed.assignments.some((item) => {
			if (!item.dueAt || item.dueAt < now || item.dueAt > thirtyDaysAhead) return false;
			const courseKey = item.courseNum ?? "";
			const seenTitles = seenMap[courseKey] ?? [];
			return !seenTitles.includes(`[[${item.title}]]`);
		});

		await setStorage({cs_cal_update: now}, "checkCsCalendar");
		if (hasNew) await alertNewHW(1);
	} catch (err) {
		console.error("TechniOne: CS calendar check failed", err);
	}
}

async function runWebworkLtiStep(url: string, body = ""): Promise<{action: string; params: URLSearchParams} | null> {
	try {
		const res = await fetchParsed<{WebworkForm?: ParsedWebworkForm | null}>(url, ["WebworkForm"], body);
		const form = res.response.WebworkForm;
		if (!form?.action) return null;

		const params = new URLSearchParams();
		for (const [k, v] of Object.entries(form.data)) {
			params.append(k, v);
		}
		const target = params.get("redirect_uri") ?? params.get("target_link_uri") ?? form.action;
		return /webwork/i.test(target) ? {action: form.action, params} : null;
	} catch {
		return null;
	}
}

async function scanWebworkAssignments(): Promise<void> {
	const {webwork_cal_courses, webwork_cal_events} = await getStorage(["webwork_cal_courses", "webwork_cal_events"]);
	const nextEvents: Record<string, WebWorkAssignment> = {};
	const ignoreRegex = /^ייפתח|^סגור|^Answers available for review./;
	const dateRegex = /(?<day>\d{2})\.(?<month>\d{2})\.(?<year>\d{4}) @ (?<hour>\d{2}):(?<minute>\d{2})/;
	let foundNew = false;

	for (const course of Object.values(webwork_cal_courses)) {
		const step1 = await runWebworkLtiStep(`${MOODLE_BASE_URL}/mod/lti/launch.php?id=${course.lti}`);
		if (!step1) continue;
		const step2 = await runWebworkLtiStep(step1.action, step1.params.toString());
		if (!step2) continue;
		const step3 = await runWebworkLtiStep(step2.action, step2.params.toString());
		if (!step3) continue;

		try {
			const page = await fetchParsed<{WebworkMissions?: {name: string; due: string}[]}>(
				step3.action,
				["WebworkMissions"],
				step3.params.toString()
			);
			const missions = page.response.WebworkMissions ?? [];
			for (let i = 0; i < missions.length; i++) {
				const mission = missions[i];
				if (ignoreRegex.test(mission.due)) continue;
				const groups = dateRegex.exec(mission.due)?.groups;
				if (!groups) continue;

				const assignmentId = `${course.lti}000${i}`;
				const existing = webwork_cal_events[assignmentId];
				if (!existing) foundNew = true;

				nextEvents[assignmentId] = {
					h: mission.name,
					ts: new Date(
						parseInt(groups.year, 10),
						parseInt(groups.month, 10) - 1,
						parseInt(groups.day, 10),
						parseInt(groups.hour, 10),
						parseInt(groups.minute, 10)
					).getTime(),
					due: `${groups.day}.${groups.month}.${groups.year} - ${groups.hour}:${groups.minute}`,
					seen: existing?.seen ?? false,
					done: existing?.done ?? false,
				};
			}
		} catch (err) {
			console.warn("TechniOne: failed scanning WeBWorK course", course.name, err);
		}
	}

	await setStorage({webwork_cal_events: nextEvents, webwork_cal_update: Date.now()}, "scanWebworkAssignments");
	if (foundNew) await alertNewHW(2);
}

async function discoverWebworkCourses(
	moodleData: ParsedMoodleData,
	existingCourses: Record<string, WebWorkCourse>
): Promise<void> {
	const headings = moodleData.CourseNames ?? [];
	const links = moodleData.CourseLinks ?? [];
	if (headings.length === 0 || links.length === 0) return;

	const {moodle_cal_courses, sap_course_names_cache, grades} = await getStorage([
		"moodle_cal_courses",
		"sap_course_names_cache",
		"grades",
	]);
	const sapNames: Record<string, string> = {};
	for (const [k, v] of Object.entries(sap_course_names_cache ?? {})) {
		if (v?.name && !isNumericCourseName(v.name)) sapNames[k] = v.name;
	}
	const courseLookup = buildCourseNameLookup(moodle_cal_courses, sapNames, grades);
	const mathRes = await fetch(chrome.runtime.getURL("../resources/math_courses.json"));
	const mathNums = new Set<string>((await mathRes.json()) as string[]);
	const webworkRegex = /webwork|וובוורק|ווב-וורק/i;
	const discovered: Record<string, WebWorkCourse> = {};

	for (let i = 0; i < links.length; i++) {
		const heading = String(headings[i] ?? "");
		const parsedHeading = parseMoodleCourseHeading(heading);
		const num = parsedHeading?.num ?? /(?:^|\D)(\d{5,8})(?=\D|$)/.exec(heading)?.[1] ?? "";
		if (!num || !getCourseNumCandidates(num).some((cand) => mathNums.has(cand))) continue;

		const courseId = links[i]?.split("id=")[1];
		if (!courseId) continue;

		let resolvedName = parsedHeading?.name ?? lookupCourseName(num, courseLookup);
		if (!resolvedName || isNumericCourseName(resolvedName)) {
			const sapResolved = await resolveMissingCourseNamesViaSap([{num}]);
			resolvedName = sapResolved[num] ?? lookupCourseName(num, sapResolved);
		}

		const existing = existingCourses[courseId];
		if (existing) {
			discovered[courseId] = {
				lti: existing.lti,
				name: !isNumericCourseName(existing.name) ? existing.name : (resolvedName ?? existing.name),
				num: existing.num ?? num,
			};
			continue;
		}

		try {
			const ltiPage = await fetchParsed<{WebworkLinks?: {text: string; href: string}[]}>(
				`${MOODLE_BASE_URL}/mod/lti/index.php?id=${courseId}`,
				["WebworkLinks"]
			);
			const match = (ltiPage.response.WebworkLinks ?? []).find((l) => webworkRegex.test(l.text));
			if (match?.href) {
				const ltiId = match.href.split("id=")[1];
				if (ltiId) {
					discovered[courseId] = {name: resolvedName ?? num, lti: ltiId, num};
				}
			}
		} catch {
			// Skip course on fetch failure.
		}
	}

	await setStorage({webwork_cal_courses: discovered}, "discoverWebworkCourses");
	await scanWebworkAssignments();
}

export async function updateVideosCache(timestamp = Date.now()): Promise<boolean> {
	const headers = new Headers({
		Authorization: "Basic Y291bHBsZWRseXNlcXVhbGxvbmVyd2FyOjZhODk1NTljMmQyYzFlNDViZTQyYzk3MDQ3N2E3MDRhMDkwNjg0ODg=",
		"Content-Type": "application/json",
	});

	try {
		const res = await fetch(
			"https://12041543-fd22-49b6-bf91-5fa9cf6046b2-bluemix.cloudant.com/tpvideos/v_Data%3Abff4cb5a16c3d92e443287a965d1f385",
			{method: "GET", headers}
		);
		if (!res.ok) return false;
		const dbData = (await res.json()) as {_id?: string; data?: Record<string, RecordingCourse>};
		if (!dbData.data || !dbData._id) return false;

		const coursesList: string[][] = [];
		const videosData: Record<string, RecordingCourse["v"]> = {};
		for (const [courseId, info] of Object.entries(dbData.data)) {
			const entry = [courseId, info.n];
			if (info.a) entry.push(info.a);
			coursesList.push(entry);
			videosData[courseId] = info.v;
		}
		await setStorage({videos_courses: coursesList, videos_data: videosData, videos_update: timestamp}, "videos");
		return true;
	} catch (err) {
		console.error("TechniOne: failed updating recordings cache", err);
		return false;
	}
}

export async function runScheduledUpdate(): Promise<void> {
	const st = await getStorage([
		"uidn_arr",
		"quick_login",
		"enable_login",
		"external_enable",
		"cal_seen",
		"moodle_cal_enabled",
		"moodle_cal_prop",
		"moodle_cal_max",
		"filter_toggles",
		"cs_cal_enabled",
		"cs_cal_pass",
		"cs_cal_seen",
		"webwork_cal_enabled",
		"webwork_cal_update",
		"webwork_cal_courses",
		"videos_update",
	]);

	const now = Date.now();
	if (st.videos_update < now - THIRTY_DAYS_MS) {
		await updateVideosCache(now);
	}

	const loginEnabled = (st.external_enable || st.enable_login) && st.quick_login;
	const checkMoodle = loginEnabled && st.moodle_cal_enabled;
	const checkWebwork = loginEnabled && st.webwork_cal_enabled && now - st.webwork_cal_update > EIGHT_HOURS_MS;

	if (checkMoodle || checkWebwork) {
		const moodleData = st.external_enable ? await loginMoodleExternal() : await loginMoodleNormal(false);
		if (checkMoodle) {
			let calProp = st.moodle_cal_prop;
			if (moodleData?.response) {
				await syncMoodleCourses(moodleData.response.CourseNames);
				if (!calProp) calProp = await ensureMoodleCalProp(calProp);
			}
			if (calProp && calProp !== "0") {
				await checkMoodleCalendar(st.cal_seen, calProp, st.moodle_cal_max, st.filter_toggles);
			}
		}
		if (checkWebwork && moodleData?.response) {
			await discoverWebworkCourses(moodleData.response, st.webwork_cal_courses);
		}
	}

	if (st.cs_cal_enabled) {
		await checkCsCalendar(st.uidn_arr, st.cs_cal_pass, st.cs_cal_seen);
	}
}
