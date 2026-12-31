import {
	buildUserAgendaAssignments,
	buildWebworkAssignments,
	extractMoodleCategoryLookups,
	parseCsIcal,
	parseMoodleIcal,
} from "../hw_parsers.js";
import {
	buildCourseNameLookup,
	extractCourseDigits,
	formatResolvedCourseName,
	isNumericCourseName,
	lookupCourseName,
	parseUnresolvedCourseLabel,
	resolveMissingCourseNamesViaSap,
	type CourseNameLookupInput,
} from "../course_names.js";
import {decodeLegacyId, getStorage, setStorage} from "./storage.js";
import {MOODLE_BASE_URL} from "./links.js";
import {sendBgMessage} from "./messages.js";

export interface SourceFetchResult {
	sys: HWSystem;
	ok: boolean;
	error: string | null;
	items: HWAssignment[];
}

function cloudToHW(item: CloudAssignment): HWAssignment {
	const ts = item.dueAt ?? 0;
	const finalDate =
		ts > 0 ? new Date(ts).toLocaleString("he-IL", {dateStyle: "short", timeStyle: "short"}) : undefined;
	return {
		eventID: item.eventId,
		name: item.title,
		description: item.description,
		course: item.course ?? undefined,
		courseNum: item.courseNum,
		sys: item.sys,
		done: item.done,
		pinned: item.pinned,
		timestamp: ts,
		finalDate,
		url: item.url,
	};
}

function enrichCourseNames(items: HWAssignment[], lookup: Map<string, string>): HWAssignment[] {
	return items.map((item) => {
		if (isNumericCourseName(item.course)) {
			const resolved = formatResolvedCourseName(item.course, item.courseNum, lookup);
			if (resolved) return {...item, course: resolved};
		} else if (!item.course && item.courseNum) {
			const name = lookupCourseName(item.courseNum, lookup);
			if (name) return {...item, course: name};
		}
		return item;
	});
}

async function fetchWithTimeout(url: string, timeoutMs = 12_000): Promise<Response> {
	const controller = new AbortController();
	const id = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, {signal: controller.signal});
	} finally {
		clearTimeout(id);
	}
}

export async function loadAllAssignments(options: {includeExternalFeeds?: boolean} = {}): Promise<{
	assignments: HWAssignment[];
	sources: SourceFetchResult[];
}> {
	const includeFeeds = options.includeExternalFeeds ?? true;
	const st = await getStorage([
		"moodle_cal_enabled",
		"moodle_cal_prop",
		"moodle_cal_courses",
		"moodle_cal_finished",
		"cs_cal_enabled",
		"cs_cal_pass",
		"cs_cal_finished",
		"uidn_arr",
		"webwork_cal_enabled",
		"webwork_cal_courses",
		"webwork_cal_events",
		"user_agenda",
		"pinned_assignments",
		"filter_toggles",
		"sap_course_names_cache",
		"grades",
		"enable_login",
		"quick_login",
		"cloud_sync_enabled",
		"cloud_assignments_cache",
		"cloud_local_actions",
	]);

	const sapNames: Record<string, string> = {};
	for (const [k, v] of Object.entries(st.sap_course_names_cache ?? {})) {
		if (v?.name && !isNumericCourseName(v.name)) sapNames[k] = v.name;
	}
	let courseLookup = buildCourseNameLookup(st.moodle_cal_courses, sapNames, st.grades);
	const sources: SourceFetchResult[] = [];
	const missingLookupMap = new Map<string, CourseNameLookupInput>();
	const queueMissingNum = (num: string | null | undefined, peryr?: string | null, perid?: string | null) => {
		const digits = extractCourseDigits(num);
		if (!digits) return;
		if (lookupCourseName(digits, courseLookup)) return;
		if (!missingLookupMap.has(digits)) {
			missingLookupMap.set(digits, {num: digits, peryr: peryr ?? null, perid: perid ?? null});
		}
	};

	// Personal / user-added tasks (always instant from local storage)
	const uaItems = buildUserAgendaAssignments(st.user_agenda ?? {}, st.pinned_assignments ?? [], courseLookup).map(
		cloudToHW
	);
	sources.push({sys: "ua", ok: true, error: null, items: uaItems});

	// WeBWorK cached events (always instant from local storage)
	if (st.webwork_cal_enabled) {
		const wwItems = buildWebworkAssignments(
			st.webwork_cal_events ?? {},
			st.webwork_cal_courses ?? {},
			st.pinned_assignments ?? [],
			courseLookup
		).map(cloudToHW);
		sources.push({sys: "webwork", ok: true, error: null, items: wwItems});
	} else {
		sources.push({sys: "webwork", ok: false, error: "disabled", items: []});
	}

	if (includeFeeds) {
		const tasks: Promise<SourceFetchResult>[] = [];

		// Moodle iCal
		if (st.moodle_cal_enabled && st.moodle_cal_prop && st.moodle_cal_prop !== "0") {
			tasks.push(
				(async () => {
					try {
						const url = `${MOODLE_BASE_URL}/calendar/export_execute.php?preset_what=all&preset_time=recentupcoming&${st.moodle_cal_prop}`;
						const res = await fetchWithTimeout(url);
						if (!res.ok) return {sys: "moodle", ok: false, error: `http_${res.status}`, items: []};
						const raw = await res.text();
						if (!raw.includes("BEGIN:VCALENDAR")) {
							return {sys: "moodle", ok: false, error: "auth", items: []};
						}
						for (const item of extractMoodleCategoryLookups(raw)) {
							queueMissingNum(item.num, item.peryr, item.perid);
						}
						const parsed = parseMoodleIcal(raw, {
							courses: courseLookup,
							finishedIds: st.moodle_cal_finished ?? [],
							pinnedIds: st.pinned_assignments ?? [],
							filterToggles: st.filter_toggles,
							maxDescriptionLength: 400,
						});
						return {
							sys: "moodle",
							ok: true,
							error: null,
							items: parsed.map(cloudToHW),
						};
					} catch {
						return {sys: "moodle", ok: false, error: "network", items: []};
					}
				})()
			);
		} else {
			sources.push({
				sys: "moodle",
				ok: false,
				error: st.moodle_cal_enabled ? "unconfigured" : "disabled",
				items: [],
			});
		}

		// CS GR++ iCal
		const uid = decodeLegacyId(st.uidn_arr);
		if (st.cs_cal_enabled && uid && st.cs_cal_pass) {
			tasks.push(
				(async () => {
					try {
						const url = `https://grades.cs.technion.ac.il/cal/${uid}/${encodeURIComponent(st.cs_cal_pass)}`;
						const res = await fetchWithTimeout(url);
						if (!res.ok) return {sys: "cs", ok: false, error: `http_${res.status}`, items: []};
						const raw = await res.text();
						const parsed = parseCsIcal(raw, {
							finishedIds: st.cs_cal_finished ?? [],
							pinnedIds: st.pinned_assignments ?? [],
							courses: courseLookup,
						});
						if (!parsed.ok) return {sys: "cs", ok: false, error: parsed.error, items: []};
						for (const item of parsed.assignments) {
							if (isNumericCourseName(item.course)) {
								queueMissingNum(item.courseNum ?? parseUnresolvedCourseLabel(item.course).num);
							}
						}
						return {
							sys: "cs",
							ok: true,
							error: null,
							items: parsed.assignments.map(cloudToHW),
						};
					} catch {
						return {sys: "cs", ok: false, error: "network", items: []};
					}
				})()
			);
		} else {
			sources.push({
				sys: "cs",
				ok: false,
				error: st.cs_cal_enabled ? "unconfigured" : "disabled",
				items: [],
			});
		}

		if (tasks.length > 0) {
			sources.push(...(await Promise.all(tasks)));
		}

		for (const src of sources) {
			for (const item of src.items) {
				if (isNumericCourseName(item.course)) {
					queueMissingNum(item.courseNum ?? parseUnresolvedCourseLabel(item.course).num);
				}
			}
		}

		if (missingLookupMap.size > 0) {
			const sapResolved = await resolveMissingCourseNamesViaSap(Array.from(missingLookupMap.values()));
			if (Object.keys(sapResolved).length > 0) {
				courseLookup = buildCourseNameLookup(st.moodle_cal_courses, sapNames, sapResolved, st.grades);
			}
		}
	}

	for (let i = 0; i < sources.length; i++) {
		sources[i] = {...sources[i], items: enrichCourseNames(sources[i].items, courseLookup)};
	}

	// Merge cached cloud assignments only while TechniOne Cloud sync is enabled so disabling cloud
	// cleanly returns to pure local state without stale cached cloud items.
	// Overlay local done/pinned flags so offline or pending toggles never flicker back.
	const moodleDoneSet = new Set<number>(st.moodle_cal_finished ?? []);
	const csDoneSet = new Set<number>(st.cs_cal_finished ?? []);
	const pinnedSet = new Set<number>(st.pinned_assignments ?? []);
	const localActions = st.cloud_local_actions ?? {};
	const byUid = new Map<string, HWAssignment>();
	if (st.cloud_sync_enabled) {
		for (const cached of st.cloud_assignments_cache ?? []) {
			if (!cached?.uid) continue;
			const mapped = cloudToHW(cached);
			const localDone =
				mapped.sys === "moodle"
					? moodleDoneSet.has(mapped.eventID)
					: mapped.sys === "cs"
						? csDoneSet.has(mapped.eventID)
						: false;
			const pendingDone = localActions[`${cached.uid}:done`];
			const pendingPin = localActions[`${cached.uid}:pin`];
			byUid.set(cached.uid, {
				...mapped,
				done: pendingDone ? pendingDone.action === "done" : mapped.done || localDone,
				pinned: pendingPin ? pendingPin.action === "pin" : mapped.pinned || pinnedSet.has(mapped.eventID),
			});
		}
	}
	for (const src of sources) {
		for (const item of src.items) {
			byUid.set(`${item.sys}:${item.eventID}`, item);
		}
	}

	const merged = Array.from(byUid.values());
	merged.sort((a, b) => {
		if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
		if (a.done !== b.done) return a.done ? 1 : -1;
		if (a.timestamp && b.timestamp) return a.timestamp - b.timestamp;
		if (a.timestamp) return -1;
		if (b.timestamp) return 1;
		return a.name.localeCompare(b.name, "he");
	});

	return {assignments: merged, sources};
}

export async function toggleAssignmentDone(item: HWAssignment): Promise<boolean> {
	const nextDone = !item.done;
	const uid = `${item.sys}:${item.eventID}`;
	const action: CloudPendingActionType = nextDone ? "done" : "undone";
	const st = await getStorage([
		"moodle_cal_finished",
		"cs_cal_finished",
		"webwork_cal_events",
		"user_agenda",
		"cloud_sync_enabled",
		"cloud_local_actions",
	]);
	const patch: Partial<StorageData> = {};

	if (item.sys === "moodle") {
		const set = new Set<number>(st.moodle_cal_finished ?? []);
		if (nextDone) set.add(item.eventID);
		else set.delete(item.eventID);
		patch.moodle_cal_finished = Array.from(set);
	} else if (item.sys === "cs") {
		const set = new Set<number>(st.cs_cal_finished ?? []);
		if (nextDone) set.add(item.eventID);
		else set.delete(item.eventID);
		patch.cs_cal_finished = Array.from(set);
	} else if (item.sys === "webwork") {
		const key = String(item.eventID);
		const existing = st.webwork_cal_events[key];
		if (existing) {
			patch.webwork_cal_events = {...st.webwork_cal_events, [key]: {...existing, done: nextDone}};
		}
	} else if (item.sys === "ua") {
		const key = String(item.eventID);
		const existing = st.user_agenda[key];
		if (existing) {
			patch.user_agenda = {...st.user_agenda, [key]: {...existing, done: nextDone}};
		}
	}

	if (st.cloud_sync_enabled) {
		patch.cloud_local_actions = {
			...(st.cloud_local_actions ?? {}),
			[`${uid}:done`]: {uid, kind: "done", action, at: Date.now()},
		};
	}

	if (Object.keys(patch).length > 0) {
		await setStorage(patch, "toggleAssignmentDone");
	}
	if (st.cloud_sync_enabled) {
		void sendBgMessage({mess_t: "TE_cloud_assignment_action", uid, action}).catch(() => {});
	}
	return nextDone;
}

export async function toggleAssignmentPin(item: HWAssignment): Promise<boolean> {
	const nextPinned = !item.pinned;
	const uid = `${item.sys}:${item.eventID}`;
	const action: CloudPendingActionType = nextPinned ? "pin" : "unpin";
	const {pinned_assignments, user_agenda, cloud_sync_enabled, cloud_local_actions} = await getStorage([
		"pinned_assignments",
		"user_agenda",
		"cloud_sync_enabled",
		"cloud_local_actions",
	]);
	const pins = new Set<number>(pinned_assignments ?? []);
	if (nextPinned) pins.add(item.eventID);
	else pins.delete(item.eventID);

	const patch: Partial<StorageData> = {pinned_assignments: Array.from(pins)};
	if (item.sys === "ua") {
		const key = String(item.eventID);
		if (user_agenda[key]) {
			patch.user_agenda = {...user_agenda, [key]: {...user_agenda[key], pinned: nextPinned}};
		}
	}
	if (cloud_sync_enabled) {
		patch.cloud_local_actions = {
			...(cloud_local_actions ?? {}),
			[`${uid}:pin`]: {uid, kind: "pin", action, at: Date.now()},
		};
	}
	await setStorage(patch, "togglePin");
	if (cloud_sync_enabled) {
		void sendBgMessage({mess_t: "TE_cloud_assignment_action", uid, action}).catch(() => {});
	}
	return nextPinned;
}

export async function savePersonalAssignment(input: {
	eventID?: number;
	name: string;
	description: string;
	timestamp: number;
}): Promise<void> {
	const {user_agenda} = await getStorage(["user_agenda"]);
	const id = input.eventID ?? Date.now();
	const existing = user_agenda[String(id)];
	const entry: HWAssignment = {
		eventID: id,
		name: input.name.trim(),
		description: input.description.trim(),
		sys: "ua",
		done: existing?.done ?? false,
		pinned: existing?.pinned ?? false,
		timestamp: input.timestamp,
		finalDate:
			input.timestamp > 0
				? new Date(input.timestamp).toLocaleDateString("he-IL", {dateStyle: "short"})
				: undefined,
	};
	await setStorage({user_agenda: {...user_agenda, [String(id)]: entry}}, "savePersonalAssignment");
}

export async function deletePersonalAssignment(eventID: number): Promise<void> {
	const {user_agenda, pinned_assignments} = await getStorage(["user_agenda", "pinned_assignments"]);
	const nextAgenda = {...user_agenda};
	delete nextAgenda[String(eventID)];
	const nextPins = (pinned_assignments ?? []).filter((id) => id !== eventID);
	await setStorage({user_agenda: nextAgenda, pinned_assignments: nextPins}, "deletePersonalAssignment");
}

export function getSystemLabel(sys: HWSystem): string {
	switch (sys) {
		case "moodle":
			return "מודל";
		case "cs":
			return 'מדמ"ח';
		case "webwork":
			return "WeBWorK";
		case "ua":
			return "אישי";
	}
}
