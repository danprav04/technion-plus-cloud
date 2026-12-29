import {escapeHtml, formatRelativeTime, ICONS, isSafeHttpUrl} from "./api.js";
import {formatPoints} from "./gpa.js";
import {formatExamDateShort, getExamDaysDiff, getLocalTodayDateKey} from "./ui.js";

const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const DAY_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const SEMESTER_LABELS = {
	"200": "חורף",
	"201": "אביב",
	"202": "קיץ",
};

const ORIGIN_LABELS = {
	moodle_term: "Moodle",
	active_assignment: "מטלה",
	moodle_course: "Moodle",
	manual: "ידני",
};

const COLOR_SLOTS = 10;
const HOUR_HEIGHT_PX = 54; // compact desktop density (2h block = 108px)
const PRESETS_PREFIX = "tpp_sched_presets_v1_";
const MAX_PRESETS = 5;

function pad2(n) {
	return String(n).padStart(2, "0");
}

function getJerusalemNowParts(nowMs = Date.now()) {
	try {
		const fmt = new Intl.DateTimeFormat("en-US", {
			timeZone: "Asia/Jerusalem",
			weekday: "short",
			hour: "2-digit",
			minute: "2-digit",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hourCycle: "h23",
		});
		const parts = fmt.formatToParts(new Date(nowMs));
		const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
		const wkMap = {Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6};
		const hour = Number(get("hour"));
		const minute = Number(get("minute"));
		return {
			day: wkMap[get("weekday")] ?? new Date(nowMs).getDay(),
			hour: hour === 24 ? 0 : hour,
			minute,
			minOfDay: (hour === 24 ? 0 : hour) * 60 + minute,
			dateKey: `${get("year")}-${get("month")}-${get("day")}`,
		};
	} catch {
		const d = new Date(nowMs);
		return {
			day: d.getDay(),
			hour: d.getHours(),
			minute: d.getMinutes(),
			minOfDay: d.getHours() * 60 + d.getMinutes(),
			dateKey: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
		};
	}
}

export function formatSemesterName(peryr, perid) {
	if (!peryr || !perid) return "";
	const sem = SEMESTER_LABELS[perid] || perid;
	const y = Number(peryr);
	if (perid === "200" && Number.isFinite(y)) {
		return `${sem} ${y}/${String(y + 1).slice(-2)}`;
	}
	if (Number.isFinite(y)) {
		return `${sem} ${y + 1}`;
	}
	return `${sem} ${peryr}`;
}

export function formatLocation(meeting) {
	const bldg = (meeting?.building ?? "").trim();
	const room = meeting?.room ? String(meeting.room) : "";
	if (bldg && room) return `${bldg} ${room}`;
	return bldg || room || "";
}

function shortStaffName(staff) {
	const first = String(staff ?? "")
		.split(/[\n,]/)[0]
		.trim()
		.replace(/^(?:פרופ['׳"]?|ד["״]ר|מר|גב['׳"]?)\s+/u, "")
		.trim();
	return first || "";
}

function presetsStorageKey(peryr, perid) {
	return `${PRESETS_PREFIX}${peryr || "cur"}_${perid || "term"}`;
}

export function loadSchedulePresets(peryr, perid) {
	try {
		if (typeof localStorage === "undefined") return [];
		const raw = localStorage.getItem(presetsStorageKey(peryr, perid));
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && p.prefs && typeof p.prefs === "object")
			.slice(0, MAX_PRESETS);
	} catch {
		return [];
	}
}

export function saveSchedulePresets(peryr, perid, presets) {
	try {
		if (typeof localStorage === "undefined") return;
		localStorage.setItem(presetsStorageKey(peryr, perid), JSON.stringify(presets.slice(0, MAX_PRESETS)));
	} catch {
		// ignore quota / private mode errors
	}
}

export function getCourseSlots(course) {
	const bySlot = new Map();
	for (const unit of course?.lessons ?? []) {
		if (!unit || !unit.slotKey) continue;
		let list = bySlot.get(unit.slotKey);
		if (!list) {
			list = [];
			bySlot.set(unit.slotKey, list);
		}
		list.push(unit);
	}
	return Array.from(bySlot.entries()).map(([slotKey, units]) => ({
		courseNum: course.courseNum,
		courseName: course.courseName,
		slotKey,
		units,
	}));
}

function meetingOverlapMinutes(a, b) {
	if (a.day !== b.day) return 0;
	const start = Math.max(a.startMin, b.startMin);
	const end = Math.min(a.endMin, b.endMin);
	return end > start ? end - start : 0;
}

function unitOverlapMinutesWithList(unit, placedMeetings) {
	let sum = 0;
	for (const m of unit.meetings) {
		for (const p of placedMeetings) {
			sum += meetingOverlapMinutes(m, p);
		}
	}
	return sum;
}

function computeScheduleGapAndDays(meetings) {
	const byDay = new Map();
	for (const m of meetings) {
		let list = byDay.get(m.day);
		if (!list) {
			list = [];
			byDay.set(m.day, list);
		}
		list.push(m);
	}
	let gapMinutes = 0;
	for (const list of byDay.values()) {
		list.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
		let maxEnd = list[0].endMin;
		for (let i = 1; i < list.length; i++) {
			if (list[i].startMin > maxEnd) {
				gapMinutes += list[i].startMin - maxEnd;
			}
			if (list[i].endMin > maxEnd) {
				maxEnd = list[i].endMin;
			}
		}
	}
	return {gapMinutes, campusDays: byDay.size};
}

function computeGroupMismatchPenalty(choicesMap) {
	let penalty = 0;
	const byCourse = new Map();
	for (const val of choicesMap.values()) {
		const units = Array.isArray(val) ? val : val && val !== "hidden" ? [val] : [];
		if (units.length === 0) continue;
		const key = units[0]._courseNum;
		let arr = byCourse.get(key);
		if (!arr) {
			arr = [];
			byCourse.set(key, arr);
		}
		const groupUnion = new Set();
		for (const u of units) {
			for (const g of u.groups || []) groupUnion.add(g);
		}
		arr.push(Array.from(groupUnion));
	}
	for (const groupLists of byCourse.values()) {
		if (groupLists.length <= 1) continue;
		let common = new Set(groupLists[0]);
		for (let i = 1; i < groupLists.length; i++) {
			const next = new Set(groupLists[i]);
			common = new Set([...common].filter((g) => next.has(g)));
		}
		if (common.size === 0) penalty += 1;
	}
	return penalty;
}

export function normalizeSlotSelectionIds(pref) {
	if (typeof pref === "number" && Number.isInteger(pref) && pref > 0) return [pref];
	if (Array.isArray(pref)) {
		const out = [];
		const seen = new Set();
		for (const id of pref) {
			if (typeof id === "number" && Number.isInteger(id) && id > 0 && !seen.has(id)) {
				seen.add(id);
				out.push(id);
			}
		}
		return out.sort((a, b) => a - b);
	}
	return [];
}

export function getChosenUnits(chosenMap, key) {
	const val = chosenMap?.get?.(key);
	if (!val || val === "hidden") return [];
	return Array.isArray(val) ? val : [val];
}

function formatSlotIdsLabel(slotKey, pickedUnits, isHidden) {
	if (isHidden) return `${slotKey}: מוסתר`;
	if (!pickedUnits || pickedUnits.length === 0) return slotKey;
	if (pickedUnits.length === 1) return `${slotKey} ${pickedUnits[0].eventId}`;
	if (pickedUnits.length === 2) return `${slotKey} ${pickedUnits[0].eventId}+${pickedUnits[1].eventId}`;
	return `${slotKey} (${pickedUnits.length})`;
}

/**
 * Solve an automatic conflict-free group selection for all visible courses while
 * respecting any user-pinned (single or multiple!) or user-hidden slot overrides in `selectedGroups`.
 */
export function solveScheduleGroups(visibleCourses, selectedGroups = {}) {
	const locked = new Map();
	const hiddenSlots = [];
	const decisionSlots = [];
	const autoSolvedKeys = new Set();

	for (const course of visibleCourses) {
		const slots = getCourseSlots(course);
		const coursePrefs = selectedGroups?.[course.courseNum] ?? {};

		for (const slot of slots) {
			const key = `${slot.courseNum}|${slot.slotKey}`;
			const pref = coursePrefs[slot.slotKey];

			if (pref === "hidden") {
				locked.set(key, "hidden");
				hiddenSlots.push({...slot, key});
				continue;
			}

			const prefIds = normalizeSlotSelectionIds(pref);
			if (prefIds.length > 0) {
				const matchedUnits = slot.units
					.filter((u) => prefIds.includes(u.eventId))
					.sort((a, b) => a.eventId - b.eventId)
					.map((u) => ({...u, _courseNum: slot.courseNum, _locked: true}));
				if (matchedUnits.length > 0) {
					locked.set(key, matchedUnits);
					continue;
				}
			}

			if (slot.units.length === 1) {
				locked.set(key, [{...slot.units[0], _courseNum: slot.courseNum, _locked: false}]);
				autoSolvedKeys.add(key);
			} else if (slot.units.length > 1) {
				decisionSlots.push({
					...slot,
					key,
					totalMin: slot.units[0].meetings.reduce((s, m) => s + (m.endMin - m.startMin), 0),
				});
			}
		}
	}

	decisionSlots.sort((a, b) => a.units.length - b.units.length || b.totalMin - a.totalMin);

	const fixedMeetings = [];
	const baseMap = new Map();
	for (const [key, val] of locked.entries()) {
		if (Array.isArray(val) && val.length > 0) {
			baseMap.set(key, val);
			for (const u of val) {
				for (const m of u.meetings) {
					fixedMeetings.push(m);
				}
			}
		}
	}

	let bestOverlap = Number.POSITIVE_INFINITY;
	let bestScore = Number.POSITIVE_INFINITY;
	let bestAssignments = null;
	let nodesVisited = 0;
	const MAX_NODES = 6000;

	const currentMap = new Map(baseMap);
	const currentMeetings = [...fixedMeetings];

	function dfs(idx, accOverlap) {
		nodesVisited++;
		if (nodesVisited > MAX_NODES) return;
		if (accOverlap > bestOverlap) return;

		if (idx === decisionSlots.length) {
			const {gapMinutes, campusDays} = computeScheduleGapAndDays(currentMeetings);
			const groupPenalty = computeGroupMismatchPenalty(currentMap);
			const score = accOverlap * 10000 + gapMinutes + campusDays * 60 + groupPenalty * 45;
			if (accOverlap < bestOverlap || (accOverlap === bestOverlap && score < bestScore)) {
				bestOverlap = accOverlap;
				bestScore = score;
				bestAssignments = new Map(currentMap);
			}
			return;
		}

		const slot = decisionSlots[idx];
		const orderedUnits = slot.units
			.map((u) => ({
				unit: u,
				ov: unitOverlapMinutesWithList(u, currentMeetings),
			}))
			.sort((a, b) => a.ov - b.ov || a.unit.eventId - b.unit.eventId);

		const maxBranch = orderedUnits.length > 8 ? 6 : orderedUnits.length;
		for (let i = 0; i < maxBranch; i++) {
			const {unit, ov} = orderedUnits[i];
			if (accOverlap + ov > bestOverlap) break;
			const wrapped = [{...unit, _courseNum: slot.courseNum, _locked: false}];
			currentMap.set(slot.key, wrapped);
			const prevLen = currentMeetings.length;
			for (const m of unit.meetings) currentMeetings.push(m);
			dfs(idx + 1, accOverlap + ov);
			currentMeetings.length = prevLen;
			currentMap.delete(slot.key);
			if (nodesVisited > MAX_NODES) break;
		}
	}

	if (decisionSlots.length > 0) {
		dfs(0, 0);
	} else {
		bestAssignments = new Map(baseMap);
	}

	if (!bestAssignments) {
		bestAssignments = new Map(baseMap);
		const placed = [...fixedMeetings];
		for (const slot of decisionSlots) {
			const pick = [...slot.units].sort(
				(a, b) => unitOverlapMinutesWithList(a, placed) - unitOverlapMinutesWithList(b, placed) || a.eventId - b.eventId
			)[0];
			if (pick) {
				bestAssignments.set(slot.key, [{...pick, _courseNum: slot.courseNum, _locked: false}]);
				for (const m of pick.meetings) placed.push(m);
			}
		}
	}

	for (const slot of decisionSlots) {
		autoSolvedKeys.add(slot.key);
	}

	const events = [];
	const courseByNum = new Map(visibleCourses.map((c) => [c.courseNum, c]));

	for (const [key, unitsVal] of bestAssignments.entries()) {
		const units = Array.isArray(unitsVal) ? unitsVal : unitsVal && unitsVal !== "hidden" ? [unitsVal] : [];
		if (units.length === 0) continue;
		const isMultiOption = units.length > 1;
		for (const unit of units) {
			const course = courseByNum.get(unit._courseNum);
			if (!course) continue;
			for (let mIdx = 0; mIdx < unit.meetings.length; mIdx++) {
				const m = unit.meetings[mIdx];
				events.push({
					id: `${course.courseNum}|${unit.slotKey}|${unit.eventId}|${mIdx}`,
					slotKey: unit.slotKey,
					choiceKey: key,
					type: unit.type,
					eventId: unit.eventId,
					groups: unit.groups || [],
					isLocked: Boolean(unit._locked),
					isAuto: autoSolvedKeys.has(key),
					isMultiOption,
					multiOptionCount: units.length,
					courseNum: course.courseNum,
					courseName: course.courseName,
					points: course.points,
					faculty: course.faculty,
					notes: course.notes,
					url: course.url,
					meta: course.meta,
					day: m.day,
					start: m.start,
					end: m.end,
					startMin: m.startMin,
					endMin: m.endMin,
					building: m.building,
					room: m.room,
					staff: m.staff,
					conflictsWith: [],
					overlapsSameSlot: false,
				});
			}
		}
	}

	const conflictPairs = new Set();
	for (let i = 0; i < events.length; i++) {
		for (let j = i + 1; j < events.length; j++) {
			const a = events[i];
			const b = events[j];
			if (meetingOverlapMinutes(a, b) > 0) {
				if (a.choiceKey === b.choiceKey) {
					// Deliberately pinned parallel group options of the same course & slot
					a.overlapsSameSlot = true;
					b.overlapsSameSlot = true;
				} else {
					if (!a.conflictsWith.includes(b.courseName)) a.conflictsWith.push(b.courseName);
					if (!b.conflictsWith.includes(a.courseName)) b.conflictsWith.push(a.courseName);
					conflictPairs.add(`${a.courseNum}|${a.slotKey}::${b.courseNum}|${b.slotKey}`);
				}
			}
		}
	}

	return {
		chosen: bestAssignments,
		events,
		hiddenSlots,
		conflictCount: conflictPairs.size,
	};
}

/**
 * Evaluate conflict status for every unit in a given `(course, slotKey)` against all other
 * active meetings, and apply optional `freeOnly` and `dayFilter` filters.
 */
export function evaluateSlotUnits(course, slotKey, activeEvents, chosenMap, {freeOnly = false, dayFilter = null} = {}) {
	if (!course || !slotKey) return {all: [], filtered: [], freeCount: 0, activeEventIds: new Set(), daySet: new Set()};
	const rawUnits = (course.lessons || []).filter((u) => u.slotKey === slotKey);
	const otherMeetings = activeEvents.filter((ev) => ev.courseNum !== course.courseNum || ev.slotKey !== slotKey);
	const currentUnits = getChosenUnits(chosenMap, `${course.courseNum}|${slotKey}`);
	const activeEventIds = new Set(currentUnits.map((u) => u.eventId));

	const daySet = new Set();
	let freeCount = 0;
	const all = rawUnits.map((u) => {
		const conflicts = [];
		for (const m of u.meetings) {
			daySet.add(m.day);
			for (const o of otherMeetings) {
				if (meetingOverlapMinutes(m, o) > 0 && !conflicts.includes(o.courseName)) {
					conflicts.push(o.courseName);
				}
			}
		}
		const isFree = conflicts.length === 0;
		if (isFree) freeCount++;
		const isSelected = activeEventIds.has(u.eventId);
		return {
			unit: u,
			conflicts,
			isFree,
			isSelected,
		};
	});

	all.sort((a, b) => {
		if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
		if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
		const aFirst = a.unit.meetings[0];
		const bFirst = b.unit.meetings[0];
		if (aFirst && bFirst && aFirst.day !== bFirst.day) return aFirst.day - bFirst.day;
		if (aFirst && bFirst && aFirst.startMin !== bFirst.startMin) return aFirst.startMin - bFirst.startMin;
		return a.unit.eventId - b.unit.eventId;
	});

	const filtered = all.filter((entry) => {
		if (freeOnly && !entry.isFree) return false;
		if (dayFilter !== null && dayFilter !== undefined) {
			if (!entry.unit.meetings.some((m) => m.day === dayFilter)) return false;
		}
		return true;
	});

	return {all, filtered, freeCount, activeEventIds, daySet};
}

function layoutDayEvents(dayEvents) {
	const sorted = [...dayEvents].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
	const clusters = [];
	let current = [];
	let clusterEnd = -1;

	for (const ev of sorted) {
		if (current.length === 0 || ev.startMin < clusterEnd) {
			current.push(ev);
			if (ev.endMin > clusterEnd) clusterEnd = ev.endMin;
		} else {
			clusters.push(current);
			current = [ev];
			clusterEnd = ev.endMin;
		}
	}
	if (current.length > 0) clusters.push(current);

	const laid = [];
	for (const cluster of clusters) {
		const colEnds = [];
		const assigned = [];
		for (const ev of cluster) {
			let colIdx = colEnds.findIndex((end) => end <= ev.startMin);
			if (colIdx === -1) {
				colIdx = colEnds.length;
				colEnds.push(ev.endMin);
			} else {
				colEnds[colIdx] = ev.endMin;
			}
			assigned.push({ev, colIdx});
		}
		const numCols = Math.max(1, colEnds.length);
		for (const item of assigned) {
			laid.push({
				...item.ev,
				colIdx: item.colIdx,
				numCols,
			});
		}
	}
	return laid;
}

function buildCourseColorMap(courses) {
	const map = new Map();
	const sorted = [...courses].sort((a, b) => a.courseNum.localeCompare(b.courseNum));
	sorted.forEach((c, idx) => {
		map.set(c.courseNum, idx % COLOR_SLOTS);
	});
	return map;
}

function countOpenAssignmentsByCourse(assignments) {
	const map = new Map();
	for (const a of assignments || []) {
		if (a.done || !a.courseNum) continue;
		const digits = String(a.courseNum).replace(/\D/g, "");
		if (!digits) continue;
		map.set(digits, (map.get(digits) ?? 0) + 1);
		if (digits.length === 6) {
			const sap8 = `0${digits.slice(0, 3)}0${digits.slice(3, 6)}`;
			map.set(sap8, (map.get(sap8) ?? 0) + 1);
		} else if (digits.length === 7) {
			const p8 = digits.padStart(8, "0");
			map.set(p8, (map.get(p8) ?? 0) + 1);
		} else if (digits.length === 8 && digits[0] === "0" && digits[4] === "0") {
			const leg6 = digits.slice(1, 4) + digits.slice(5, 8);
			map.set(leg6, (map.get(leg6) ?? 0) + 1);
		}
	}
	return map;
}

function findNextOrCurrentClass(events, nowMs = Date.now()) {
	if (!events || events.length === 0) return null;
	const now = getJerusalemNowParts(nowMs);

	const active = events.find(
		(ev) => ev.day === now.day && now.minOfDay >= ev.startMin && now.minOfDay < ev.endMin
	);
	if (active) {
		return {
			kind: "current",
			event: active,
			minsDiff: active.endMin - now.minOfDay,
		};
	}

	let best = null;
	let bestMinsAhead = Number.POSITIVE_INFINITY;
	for (const ev of events) {
		let dayDelta = (ev.day - now.day + 7) % 7;
		let minsAhead = dayDelta * 1440 + (ev.startMin - now.minOfDay);
		if (minsAhead <= 0) minsAhead += 7 * 1440;
		if (minsAhead < bestMinsAhead) {
			bestMinsAhead = minsAhead;
			best = ev;
		}
	}
	if (!best) return null;
	return {
		kind: "next",
		event: best,
		minsDiff: bestMinsAhead,
	};
}

function formatMinsAhead(mins, isCurrent) {
	if (isCurrent) {
		if (mins < 60) return `מסתיים בעוד ${mins} דק׳`;
		const h = Math.floor(mins / 60);
		const m = mins % 60;
		return `מסתיים בעוד ${h}:${pad2(m)}`;
	}
	if (mins < 60) return `בעוד ${mins} דק׳`;
	const h = Math.floor(mins / 60);
	const m = mins % 60;
	if (h < 24) return m > 0 ? `בעוד ${h} שע׳ ו־${m} דק׳` : `בעוד ${h} שעות`;
	const days = Math.floor(h / 24);
	return days === 1 ? "מחר" : `בעוד ${days} ימים`;
}

function parseCatalogDateToIso(str) {
	if (!str || typeof str !== "string") return null;
	const firstLine = str.split(/\r?\n/)[0].trim();
	const m = /^(\d{2})-(\d{2})-(\d{4})/.exec(firstLine);
	if (!m) return null;
	return `${m[3]}-${m[2]}-${m[1]}`;
}

function buildExamStudyTimeline(visibleCourses, exams, colorMap, nowMs) {
	const courseSet = new Set(visibleCourses.map((c) => c.courseNum));
	const courseByNum = new Map(visibleCourses.map((c) => [c.courseNum, c]));
	const collect = (kind, fallbackField) => {
		const byCourseDate = new Map();
		for (const e of exams || []) {
			if (e.kind !== kind || !courseSet.has(e.courseNum)) continue;
			const key = `${e.courseNum}|${e.examDate}`;
			if (!byCourseDate.has(key)) {
				byCourseDate.set(key, {
					uid: e.uid,
					courseNum: e.courseNum,
					courseName: e.courseName || courseByNum.get(e.courseNum)?.courseName || e.courseNum,
					examDate: e.examDate,
					colorIdx: colorMap.get(e.courseNum) ?? 0,
				});
			}
		}
		const hasCourse = new Set([...byCourseDate.values()].map((x) => x.courseNum));
		for (const c of visibleCourses) {
			if (hasCourse.has(c.courseNum)) continue;
			const raw = c.meta?.[fallbackField];
			const iso = parseCatalogDateToIso(raw);
			if (!iso) continue;
			byCourseDate.set(`${c.courseNum}|${iso}`, {
				uid: null,
				courseNum: c.courseNum,
				courseName: c.courseName,
				examDate: iso,
				colorIdx: colorMap.get(c.courseNum) ?? 0,
			});
		}
		return Array.from(byCourseDate.values()).sort((a, b) => a.examDate.localeCompare(b.examDate));
	};

	const dayDiff = (d1, d2) => {
		const [y1, m1, day1] = d1.split("-").map(Number);
		const [y2, m2, day2] = d2.split("-").map(Number);
		return Math.round((Date.UTC(y2, m2 - 1, day2) - Date.UTC(y1, m1 - 1, day1)) / 86_400_000);
	};

	const moedA = collect("FI", "moedA").map((item, idx, arr) => ({
		...item,
		shortDate: formatExamDateShort(item.examDate).slice(0, 5),
		gapFromPrev: idx === 0 ? getExamDaysDiff(item.examDate, nowMs) : dayDiff(arr[idx - 1].examDate, item.examDate),
		isFirst: idx === 0,
	}));
	const moedB = collect("FB", "moedB").map((item, idx, arr) => ({
		...item,
		shortDate: formatExamDateShort(item.examDate).slice(0, 5),
		gapFromPrev: idx === 0 ? getExamDaysDiff(item.examDate, nowMs) : dayDiff(arr[idx - 1].examDate, item.examDate),
		isFirst: idx === 0,
	}));

	return {moedA, moedB};
}

function escapeIcsText(str) {
	return String(str ?? "")
		.replace(/\\/g, "\\\\")
		.replace(/;/g, "\\;")
		.replace(/,/g, "\\,")
		.replace(/\r?\n/g, "\\n");
}

function formatIcsLocalDateTime(dateKey, startMin) {
	const clean = dateKey.replace(/-/g, "");
	const h = Math.floor(startMin / 60);
	const m = startMin % 60;
	return `${clean}T${pad2(h)}${pad2(m)}00`;
}

export function generateScheduleIcs(scheduleData, events) {
	const semStart = scheduleData?.semesterStart || getLocalTodayDateKey();
	const semEnd = scheduleData?.semesterEnd || null;
	const daysOff = Array.isArray(scheduleData?.daysOff) ? scheduleData.daysOff : [];

	const [sy, sm, sd] = semStart.split("-").map(Number);
	const startDate = new Date(Date.UTC(sy, (sm || 1) - 1, sd || 1));

	let endUntil = null;
	if (semEnd && /^\d{4}-\d{2}-\d{2}$/.test(semEnd)) {
		endUntil = `${semEnd.replace(/-/g, "")}T235959Z`;
	} else {
		const fallback = new Date(startDate.getTime() + 98 * 86_400_000);
		endUntil = `${fallback.getUTCFullYear()}${pad2(fallback.getUTCMonth() + 1)}${pad2(fallback.getUTCDate())}T235959Z`;
	}

	const lines = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Technion++ Cloud//Weekly Schedule//HE",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"X-WR-CALNAME:מערכת שעות - טכניון",
		"X-WR-TIMEZONE:Asia/Jerusalem",
		"BEGIN:VTIMEZONE",
		"TZID:Asia/Jerusalem",
		"BEGIN:STANDARD",
		"DTSTART:19701025T020000",
		"RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
		"TZOFFSETFROM:+0300",
		"TZOFFSETTO:+0200",
		"TZNAME:IST",
		"END:STANDARD",
		"BEGIN:DAYLIGHT",
		"DTSTART:19700327T020000",
		"RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1FR",
		"TZOFFSETFROM:+0200",
		"TZOFFSETTO:+0300",
		"TZNAME:IDT",
		"END:DAYLIGHT",
		"END:VTIMEZONE",
	];

	const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

	for (const ev of events) {
		const delta = (ev.day - startDate.getUTCDay() + 7) % 7;
		const first = new Date(startDate.getTime() + delta * 86_400_000);
		const firstKey = `${first.getUTCFullYear()}-${pad2(first.getUTCMonth() + 1)}-${pad2(first.getUTCDate())}`;
		const dtStart = formatIcsLocalDateTime(firstKey, ev.startMin);
		const dtEnd = formatIcsLocalDateTime(firstKey, ev.endMin);
		const location = formatLocation(ev);
		const summary = `${ev.courseName} - ${ev.type} ${ev.eventId}`;
		const descParts = [
			`קורס: ${ev.courseNum}`,
			ev.staff ? `מרצה/מתרגל: ${ev.staff}` : "",
			ev.groups?.length ? `קבוצה: ${ev.groups.join(", ")}` : "",
		].filter(Boolean);

		lines.push("BEGIN:VEVENT");
		lines.push(`UID:${ev.courseNum}-${ev.eventId}-${ev.day}-${ev.startMin}@technion-plus-cloud`);
		lines.push(`DTSTAMP:${stamp}`);
		lines.push(`DTSTART;TZID=Asia/Jerusalem:${dtStart}`);
		lines.push(`DTEND;TZID=Asia/Jerusalem:${dtEnd}`);
		lines.push(`RRULE:FREQ=WEEKLY;UNTIL=${endUntil}`);

		const matchingExdates = daysOff.filter((dk) => {
			if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) return false;
			if (dk < firstKey) return false;
			if (semEnd && dk > semEnd) return false;
			const [y, m, d] = dk.split("-").map(Number);
			return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === ev.day;
		});
		if (matchingExdates.length > 0) {
			lines.push(
				`EXDATE;TZID=Asia/Jerusalem:${matchingExdates.map((dk) => formatIcsLocalDateTime(dk, ev.startMin)).join(",")}`
			);
		}

		lines.push(`SUMMARY:${escapeIcsText(summary)}`);
		if (location) lines.push(`LOCATION:${escapeIcsText(location)}`);
		lines.push(`DESCRIPTION:${escapeIcsText(descParts.join("\\n"))}`);
		lines.push("END:VEVENT");
	}

	lines.push("END:VCALENDAR");
	return lines.join("\r\n");
}

function getEffectivePrefs(state) {
	const raw = state.data?.schedule?.prefs ?? {selectedGroups: {}, hiddenCourses: [], manualCourses: []};
	return {
		selectedGroups: raw.selectedGroups && typeof raw.selectedGroups === "object" ? raw.selectedGroups : {},
		hiddenCourses: Array.isArray(raw.hiddenCourses) ? raw.hiddenCourses : [],
		manualCourses: Array.isArray(raw.manualCourses) ? raw.manualCourses : [],
	};
}

function resolveActiveSelection(state, visibleCourses) {
	const cNum = state.schedActiveCourseNum;
	if (!cNum) return {course: null, slotKey: null};
	const course = visibleCourses.find((c) => c.courseNum === cNum) ?? null;
	if (!course) return {course: null, slotKey: null};
	const slots = getCourseSlots(course);
	if (slots.length === 0) return {course, slotKey: null};
	const matched = slots.find((s) => s.slotKey === state.schedActiveSlotKey);
	if (matched) return {course, slotKey: matched.slotKey};
	// Prefer first slot with multiple options, otherwise first slot
	const multi = slots.find((s) => s.units.length > 1);
	return {course, slotKey: (multi ?? slots[0]).slotKey};
}

function getActiveGhostMeetings(course, slotKey, evalResult) {
	if (!course || !slotKey || !evalResult) return [];
	const ghosts = [];
	for (const entry of evalResult.filtered) {
		if (entry.isSelected) continue;
		const u = entry.unit;
		for (const m of u.meetings) {
			ghosts.push({
				courseNum: course.courseNum,
				courseName: course.courseName,
				slotKey: u.slotKey,
				type: u.type,
				eventId: u.eventId,
				groups: u.groups || [],
				isFree: entry.isFree,
				conflicts: entry.conflicts,
				ghostKey: `${course.courseNum}|${u.slotKey}|${u.eventId}`,
				...m,
			});
		}
	}
	return ghosts;
}

/**
 * Attach silky zero-rerender hover preview handlers to `#view-schedule`.
 * Hovering a group chip pops its ghost block(s) full-width and dims the currently selected unit.
 * Hovering a lesson block highlights all sibling meetings of the same `eventId`.
 */
export function bindScheduleHoverPreviews(schedViewEl) {
	if (!schedViewEl) return;

	const clearHoverClasses = () => {
		schedViewEl
			.querySelectorAll(".is-hover-focus, .is-hover-replaced, .is-group-hover, .is-course-hover")
			.forEach((el) => {
				el.classList.remove("is-hover-focus", "is-hover-replaced", "is-group-hover", "is-course-hover");
			});
	};

	schedViewEl.addEventListener("pointerover", (e) => {
		const target = e.target;
		if (!(target instanceof Element)) return;

		const chip = target.closest("[data-sched-hover-ghost]");
		if (chip) {
			const ghostKey = chip.dataset.schedHoverGhost;
			const replaceSlot = chip.dataset.schedHoverSlot;
			clearHoverClasses();
			schedViewEl.querySelectorAll(`[data-ghost-key="${CSS.escape(ghostKey)}"]`).forEach((el) => {
				el.classList.add("is-hover-focus");
			});
			if (replaceSlot) {
				schedViewEl.querySelectorAll(`[data-slot-key="${CSS.escape(replaceSlot)}"]`).forEach((el) => {
					el.classList.add("is-hover-replaced");
				});
			}
			return;
		}

		const block = target.closest("[data-group-key]");
		if (block) {
			const gKey = block.dataset.groupKey;
			clearHoverClasses();
			schedViewEl.querySelectorAll(`[data-group-key="${CSS.escape(gKey)}"]`).forEach((el) => {
				el.classList.add("is-group-hover");
			});
			return;
		}

		const courseCard = target.closest("[data-sched-card-course]");
		if (courseCard && !target.closest("button")) {
			const cNum = courseCard.dataset.schedCardCourse;
			clearHoverClasses();
			schedViewEl.querySelectorAll(`[data-event-course="${CSS.escape(cNum)}"]`).forEach((el) => {
				el.classList.add("is-course-hover");
			});
		}
	});

	schedViewEl.addEventListener("pointerout", (e) => {
		const target = e.target;
		if (!(target instanceof Element)) return;
		const rel = e.relatedTarget;
		const leavingEl = target.closest("[data-sched-hover-ghost], [data-group-key], [data-sched-card-course]");
		if (!leavingEl) return;
		if (rel instanceof Element && leavingEl.contains(rel)) return;
		clearHoverClasses();
	});
}

export function renderScheduleShell(container) {
	if (!container) return;
	container.innerHTML = `<div id="schedule-root"></div>`;
}

function renderQuickSwitcherBar(state, course, slotKey, evalResult, chosen, colorMap, prefs) {
	if (!course) return "";
	const cIdx = colorMap.get(course.courseNum) ?? 0;
	const slots = getCourseSlots(course);
	if (slots.length === 0) return "";
	const coursePrefs = prefs.selectedGroups?.[course.courseNum] ?? {};
	const currentSlotHidden = coursePrefs[slotKey] === "hidden";
	const activeUnits = evalResult?.filtered ?? [];
	const totalUnits = evalResult?.all?.length ?? 0;
	const freeCount = evalResult?.freeCount ?? 0;
	const dayList = Array.from(evalResult?.daySet ?? []).sort((a, b) => a - b);
	const showFilters = totalUnits > 3;
	const showCycleBtns = activeUnits.length > 1;
	const isSportCourse = slotKey === "ספורט";
	const selectedCount = evalResult?.activeEventIds?.size ?? 0;
	const isMultiActive = Boolean(state.schedMultiMode) || selectedCount > 1;

	const slotTabsHtml = slots
		.map((s) => {
			const isActive = s.slotKey === slotKey;
			const isHidden = coursePrefs[s.slotKey] === "hidden";
			const pickedUnits = getChosenUnits(chosen, `${course.courseNum}|${s.slotKey}`);
			const label = formatSlotIdsLabel(s.slotKey, pickedUnits, isHidden);
			return `
				<button
					type="button"
					class="sched-sw-slot-tab ${isActive ? "active" : ""} ${isHidden ? "is-hidden" : ""}"
					data-sched-select-slot="${escapeHtml(course.courseNum)}|${escapeHtml(s.slotKey)}"
				>
					<span>${escapeHtml(label)}</span>
					${s.units.length > 1 ? `<span class="sched-sw-slot-cnt tnum">${s.units.length}</span>` : ""}
				</button>
			`;
		})
		.join("");

	const multiModeToggleHtml =
		totalUnits > 1
			? `
				<div class="sched-sw-filter-group sched-sw-mode-toggle" role="group" aria-label="מצב בחירת קבוצות">
					<button type="button" class="sched-sw-fchip ${!isMultiActive ? "active" : ""}" data-sched-multi-mode="0" title="לחיצה מחליפה את הקבוצה הנוכחית">יחיד</button>
					<button type="button" class="sched-sw-fchip ${isMultiActive ? "active" : ""}" data-sched-multi-mode="1" title="אפשר לשים כמה קבוצות במקביל על המערכת (או להחזיק Ctrl)">כפול (${selectedCount})</button>
				</div>
			`
			: "";

	const filtersHtml =
		showFilters || multiModeToggleHtml
			? `
			<div class="sched-sw-filters">
				${multiModeToggleHtml}
				${
					showFilters
						? `<div class="sched-sw-filter-group">
								<button type="button" class="sched-sw-fchip ${!state.schedAltFreeOnly ? "active" : ""}" data-sched-alt-free="0">
									הכל <span class="tnum">${totalUnits}</span>
								</button>
								<button type="button" class="sched-sw-fchip ${state.schedAltFreeOnly ? "active" : ""}" data-sched-alt-free="1">
									<span class="sched-dot-free"></span>רק פנויות <span class="tnum">${freeCount}</span>
								</button>
							</div>`
						: ""
				}
				${
					showFilters && dayList.length > 1
						? `<div class="sched-sw-filter-group">
								<button type="button" class="sched-sw-fchip ${state.schedAltDayFilter === null ? "active" : ""}" data-sched-alt-day="">כל הימים</button>
								${dayList
									.map(
										(d) =>
											`<button type="button" class="sched-sw-fchip ${state.schedAltDayFilter === d ? "active" : ""}" data-sched-alt-day="${d}">${DAY_SHORT[d]}</button>`
									)
									.join("")}
							</div>`
						: ""
				}
				${
					showFilters && showCycleBtns
						? `<div class="sched-sw-cycle">
								<button type="button" class="icon-btn sched-sw-cycle-btn" data-sched-cycle-group="-1" title="קבוצה קודמת" aria-label="קבוצה קודמת">${ICONS.chevronRight}</button>
								<button type="button" class="icon-btn sched-sw-cycle-btn" data-sched-cycle-group="1" title="קבוצה הבאה" aria-label="קבוצה הבאה">${ICONS.chevronLeft}</button>
							</div>`
						: ""
				}
			</div>
		`
			: "";

	let chipsHtml = "";
	if (activeUnits.length === 0) {
		chipsHtml = `
			<div class="sched-sw-empty">
				<span>אין קבוצות שתואמות לסינון הנוכחי.</span>
				<button type="button" class="btn btn-xs" data-sched-reset-alt-filters="1">הצג הכל (${totalUnits})</button>
			</div>
		`;
	} else {
		chipsHtml = activeUnits
			.map((entry) => {
				const u = entry.unit;
				const times = u.meetings.map((m) => `${DAY_SHORT[m.day]} ${m.start}–${m.end}`).join(" · ");
				const firstM = u.meetings[0];
				const loc = formatLocation(firstM);
				const staff = shortStaffName(firstM?.staff);
				const dotCls = entry.isSelected ? "is-selected" : entry.isFree ? "is-free" : "is-conflict";
				const ghostKey = `${course.courseNum}|${u.slotKey}|${u.eventId}`;
				const slotMatchKey = `${course.courseNum}|${u.slotKey}`;
				const groupTitle = isSportCourse ? `${u.type} ${u.eventId}` : `${u.eventId}`;
				const bundleSub = !isSportCourse && u.groups?.length && !(u.groups.length === 1 && u.groups[0] === u.eventId)
					? `ק׳ ${u.groups.slice(0, 3).join(",")}${u.groups.length > 3 ? "…" : ""}`
					: "";
				const toggleKey = `${course.courseNum}|${u.slotKey}|${u.eventId}`;
				const showPlusBtn = totalUnits > 1 && !entry.isSelected;
				const showMinusBtn = entry.isSelected && selectedCount > 1;
				const replaceAttr = !isMultiActive && !entry.isSelected ? `data-sched-hover-slot="${escapeHtml(slotMatchKey)}"` : "";

				return `
					<div class="sched-sw-chip-wrap ${entry.isSelected ? "is-selected" : ""} ${!entry.isFree ? "is-conflict" : ""}" data-sched-hover-ghost="${escapeHtml(ghostKey)}" ${replaceAttr}>
						<button
							type="button"
							class="sched-sw-chip-main"
							data-sched-pick-group="${escapeHtml(course.courseNum)}"
							data-sched-pick-slot="${escapeHtml(u.slotKey)}"
							data-sched-pick-event="${u.eventId}"
							title="${escapeHtml([`${u.type} ${u.eventId}`, times, loc, firstM?.staff, entry.isFree ? "פנוי" : `מתנגש עם ${entry.conflicts.join(", ")}`, isMultiActive ? "לחצו להוספה/הסרה" : "לחצו לבחירה (או + להוספה במקביל)"].filter(Boolean).join(" • "))}"
						>
							<div class="sched-sw-chip-top">
								<span class="sched-sw-dot ${dotCls}"></span>
								<span class="sched-sw-num tnum">${escapeHtml(groupTitle)}</span>
								${bundleSub ? `<span class="sched-sw-bundle tnum">${escapeHtml(bundleSub)}</span>` : ""}
								${
									entry.isSelected
										? `<span class="sched-sw-tag is-sel">${selectedCount > 1 ? "מוצגת" : "נבחרה"}</span>`
										: entry.isFree
											? ""
											: `<span class="sched-sw-tag is-bad">מתנגש</span>`
								}
							</div>
							<div class="sched-sw-chip-time tnum">${escapeHtml(times)}</div>
							${
								staff || loc
									? `<div class="sched-sw-chip-sub">${escapeHtml([staff, loc].filter(Boolean).join(" • "))}</div>`
									: ""
							}
						</button>
						${
							showPlusBtn
								? `<button type="button" class="sched-sw-chip-toggle is-add" data-sched-toggle-group="${escapeHtml(toggleKey)}" title="הוסף קבוצה זו במקביל" aria-label="הוסף קבוצה ${u.eventId} במקביל">+</button>`
								: showMinusBtn
									? `<button type="button" class="sched-sw-chip-toggle is-rem" data-sched-toggle-group="${escapeHtml(toggleKey)}" title="הסר קבוצה זו" aria-label="הסר קבוצה ${u.eventId}">×</button>`
									: ""
						}
					</div>
				`;
			})
			.join("");
	}

	return `
		<section class="card-slick sched-switcher-bar sched-c-${cIdx}" aria-label="בחירת קבוצה מהירה">
			<div class="sched-sw-top">
				<div class="sched-sw-course">
					<span class="sched-sw-swatch"></span>
					<strong class="sched-sw-course-name">${escapeHtml(course.courseName)}</strong>
					<span class="sched-course-num tnum">${escapeHtml(course.courseNum)}</span>
				</div>
				<div class="sched-sw-top-actions">
					${
						currentSlotHidden
							? `<button type="button" class="btn btn-xs btn-primary" data-sched-restore-slot="${escapeHtml(course.courseNum)}|${escapeHtml(slotKey)}">שחזר ${escapeHtml(slotKey)}</button>`
							: `<button type="button" class="btn btn-xs" data-sched-hide-slot="${escapeHtml(course.courseNum)}|${escapeHtml(slotKey)}" title="הסתר שיעור זה מהמערכת (לדוגמה צפייה בהקלטות)">${ICONS.eyeOff}<span>הסתר ${escapeHtml(slotKey)}</span></button>`
					}
					<button type="button" class="icon-btn" data-sched-open-info="${escapeHtml(course.courseNum)}" title="פרטי קורס, מבחנים ו־SAP" aria-label="פרטי קורס">${ICONS.info}</button>
					<button type="button" class="icon-btn" id="sched-switcher-close" title="סגור בחירה מהירה (Esc)" aria-label="סגור">${ICONS.close}</button>
				</div>
			</div>
			<div class="sched-sw-slots-row">
				<div class="sched-sw-slots">${slotTabsHtml}</div>
				${filtersHtml}
			</div>
			<div class="sched-sw-chips" role="listbox" aria-label="קבוצות זמינות">
				${chipsHtml}
			</div>
		</section>
	`;
}

function renderPresetsStrip(state, sched) {
	const presets = state.schedPresets ?? [];
	const hasUndo = Array.isArray(state.schedUndoStack) && state.schedUndoStack.length > 0;
	if (!sched || (!hasUndo && presets.length === 0)) {
		return `
			<div class="sched-presets-row">
				<span class="sched-presets-tip">לחצו על שיעור או קורס כדי להחליף קבוצות מיד •</span>
				<button type="button" class="sched-preset-add" id="sched-save-preset-btn" title="שמור את צירוף הקבוצות הנוכחי כמועדף למעבר מהיר">
					${ICONS.bookmark}<span>שמור כגרסה</span>
				</button>
			</div>
		`;
	}

	return `
		<div class="sched-presets-row">
			<span class="sched-presets-label">גרסאות שמורות:</span>
			<div class="sched-presets-list">
				${presets
					.map(
						(p) => `
						<span class="sched-preset-chip">
							<button type="button" class="sched-preset-load" data-sched-load-preset="${escapeHtml(p.id)}" title="החלף לגרסה זו בבת אחת">${escapeHtml(p.name)}</button>
							<button type="button" class="sched-preset-del" data-sched-del-preset="${escapeHtml(p.id)}" aria-label="מחק גרסה" title="מחק">×</button>
						</span>
					`
					)
					.join("")}
				${
					presets.length < MAX_PRESETS
						? `<button type="button" class="sched-preset-add" id="sched-save-preset-btn" title="שמור את הצירוף הנוכחי">
								${ICONS.plus}<span>שמור גרסה</span>
							</button>`
						: ""
				}
			</div>
			${
				hasUndo
					? `<button type="button" class="btn btn-xs sched-undo-inline" id="sched-undo-btn" title="בטל את השינוי האחרון (Ctrl+Z)">
							<span class="btn-icon">${ICONS.undo}</span>
							<span>בטל (${state.schedUndoStack.length})</span>
						</button>`
					: ""
			}
		</div>
	`;
}

export function renderScheduleView(state) {
	const root = document.getElementById("schedule-root");
	if (!root) return;

	// Preserve inline search focus & caret if user is actively typing
	const activeEl = document.activeElement;
	const wasInlineSearchFocused = activeEl?.id === "sched-inline-search";
	const inlineSelStart = wasInlineSearchFocused ? activeEl.selectionStart : null;
	const inlineSelEnd = wasInlineSearchFocused ? activeEl.selectionEnd : null;

	if (!state.data && state.loading) {
		root.innerHTML = `
			<div class="skeleton-stack">
				<div class="skeleton-box" style="height: 84px;"></div>
				<div class="skeleton-box" style="height: 460px;"></div>
			</div>
		`;
		return;
	}

	const sched = state.data?.schedule ?? null;
	const allCourses = sched?.courses ?? [];
	const prefs = getEffectivePrefs(state);
	const hiddenSet = new Set(prefs.hiddenCourses);
	const visibleCourses = allCourses.filter((c) => !hiddenSet.has(c.courseNum));
	const hiddenCourses = allCourses.filter((c) => hiddenSet.has(c.courseNum));
	const colorMap = buildCourseColorMap(allCourses);
	const openAssignCounts = countOpenAssignmentsByCourse(state.data?.assignments ?? []);

	const {chosen, events, hiddenSlots, conflictCount} = solveScheduleGroups(visibleCourses, prefs.selectedGroups);
	const nowMs = Date.now();
	const nowParts = getJerusalemNowParts(nowMs);
	const nextClass = findNextOrCurrentClass(events, nowMs);
	const totalPoints = visibleCourses.reduce((sum, c) => sum + (Number(c.points) || 0), 0);
	const semLabel = formatSemesterName(sched?.peryr, sched?.perid);

	// Load presets for active semester if needed
	const presetsKey = `${sched?.peryr || ""}_${sched?.perid || ""}`;
	if (state._schedPresetsKey !== presetsKey) {
		state._schedPresetsKey = presetsKey;
		state.schedPresets = loadSchedulePresets(sched?.peryr, sched?.perid);
	}

	// Resolve active Quick Group Bar selection
	const {course: activeCourse, slotKey: activeSlotKey} = resolveActiveSelection(state, visibleCourses);
	const activeEval =
		activeCourse && activeSlotKey
			? evaluateSlotUnits(activeCourse, activeSlotKey, events, chosen, {
					freeOnly: Boolean(state.schedAltFreeOnly),
					dayFilter: state.schedAltDayFilter,
				})
			: null;
	const previewGhosts = activeCourse && activeSlotKey && activeEval
		? getActiveGhostMeetings(activeCourse, activeSlotKey, activeEval)
		: [];

	// Cache computed state for event handlers / cycling / .ics export
	state._scheduleEvents = events;
	state._scheduleChosen = chosen;
	state._scheduleColorMap = colorMap;
	state._scheduleActiveFilteredUnits = activeEval?.filtered ?? [];
	state._scheduleActiveCourseNum = activeCourse?.courseNum ?? null;
	state._scheduleActiveSlotKey = activeSlotKey ?? null;

	// Mobile day selection default
	if (state.schedMobileDay === null || state.schedMobileDay === undefined) {
		const hasTodayClasses = events.some((e) => e.day === nowParts.day);
		state.schedMobileDay = hasTodayClasses || nowParts.day <= 5 ? Math.min(nowParts.day, 4) : 0;
	}

	const hasFriday = events.some((e) => e.day === 5) || previewGhosts.some((g) => g.day === 5);
	const dayIndexes = hasFriday ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4];

	let minHour = 8;
	let maxHour = 19;
	for (const ev of [...events, ...previewGhosts]) {
		const sH = Math.floor(ev.startMin / 60);
		const eH = Math.ceil(ev.endMin / 60);
		if (sH < minHour) minHour = sH;
		if (eH > maxHour) maxHour = eH;
	}
	minHour = Math.max(7, minHour);
	maxHour = Math.min(23, Math.max(minHour + 6, maxHour));
	const startBoundMin = minHour * 60;
	const endBoundMin = maxHour * 60;
	const gridHeightPx = ((endBoundMin - startBoundMin) / 60) * HOUR_HEIGHT_PX;

	const syncText = sched?.sync?.lastRunAt
		? `${sched.sync.lastSource === "github" ? "מראה של CheeseFork" : "CheeseFork"} • ${formatRelativeTime(sched.sync.lastRunAt)}`
		: "טרם סונכרן";

	const customOverrideCount = Object.values(prefs.selectedGroups).reduce(
		(acc, slots) => acc + Object.keys(slots || {}).length,
		0
	);
	const hasUndo = Array.isArray(state.schedUndoStack) && state.schedUndoStack.length > 0;

	// Header + toolbar
	const headerHtml = `
		<div class="view-header has-actions">
			<div class="view-header-text">
				<h1 class="view-title">מערכת שעות</h1>
				<p class="view-subtitle">
					אוטומטי מ־Moodle + <span dir="ltr" class="ltr-inline">CheeseFork</span>
					${semLabel ? ` • <strong>${escapeHtml(semLabel)}</strong>` : ""}
				</p>
			</div>
			<div class="view-header-actions sched-toolbar-actions">
				${
					hasUndo
						? `<button type="button" class="btn btn-sm" id="sched-undo-toolbar-btn" title="בטל שינוי אחרון (Ctrl+Z)">
								<span class="btn-icon">${ICONS.undo}</span>
								<span>בטל</span>
							</button>`
						: ""
				}
				<button type="button" class="btn btn-sm btn-primary" id="sched-add-course-btn" title="הוסף קורס מהקטלוג של CheeseFork">
					<span class="btn-icon">${ICONS.plus}</span>
					<span>הוסף קורס</span>
				</button>
				<button type="button" class="btn btn-sm" id="sched-auto-solve-btn" ${customOverrideCount === 0 ? "disabled" : ""} title="אפס בחירות ידניות וסדר מחדש ללא התנגשויות">
					<span class="btn-icon">${ICONS.sparkles}</span>
					<span>סידור אוטומטי</span>
				</button>
				<button type="button" class="btn btn-sm" id="sched-export-ics-btn" ${events.length === 0 ? "disabled" : ""} title="ייצוא ליומן Google / Apple (iCalendar)">
					<span class="btn-icon">${ICONS.download}</span>
					<span>iCal</span>
				</button>
				<button type="button" class="btn btn-sm" id="sched-refresh-btn" ${state.schedRefreshBusy ? "disabled" : ""} title="רענן נתונים מ־CheeseFork">
					<span class="btn-icon ${state.schedRefreshBusy ? "spin" : ""}">${ICONS.refresh}</span>
					<span>${state.schedRefreshBusy ? "מעדכן..." : "רענן"}</span>
				</button>
			</div>
		</div>
	`;

	// Hero KPI / Next class strip
	const nextEv = nextClass?.event ?? null;
	const nextColor = nextEv ? colorMap.get(nextEv.courseNum) ?? 0 : 0;
	const heroHtml = `
		<div class="sched-hero-grid">
			<div class="card-slick stat-card">
				<span class="stat-label">קורסים במערכת</span>
				<span class="stat-value accent tnum">${visibleCourses.length}</span>
				<span class="stat-sub tnum">${escapeHtml(formatPoints(totalPoints))} נק״ז</span>
			</div>
			<div class="card-slick stat-card">
				<span class="stat-label">התנגשויות</span>
				<span class="stat-value ${conflictCount > 0 ? "danger" : "ok"} tnum">${conflictCount}</span>
				<span class="stat-sub">${conflictCount > 0 ? "לחצו על בלוק אדום להחלפה" : "המערכת ללא חפיפות"}</span>
			</div>
			<div class="card-slick sched-sync-card">
				<span class="stat-label">מקור נתונים</span>
				<div class="sched-sync-row">
					<span class="status-dot ${sched?.sync?.lastOk === false ? "warn" : sched?.sync?.lastRunAt ? "ok" : ""}"></span>
					<span class="sched-sync-val">${escapeHtml(syncText)}</span>
				</div>
				<span class="stat-sub">${sched?.sync?.lastError ? `שגיאה: ${escapeHtml(sched.sync.lastError)}` : "Moodle → SAP / CheeseFork"}</span>
			</div>
			<div class="card-slick sched-next-card ${nextEv ? `sched-c-${nextColor}` : ""}">
				<div class="next-deadline-top">
					<span class="next-deadline-label">${nextClass?.kind === "current" ? "מתקיים עכשיו" : "השיעור הבא"}</span>
					${
						nextClass
							? `<span class="sched-next-pill tnum">${escapeHtml(formatMinsAhead(nextClass.minsDiff, nextClass.kind === "current"))}</span>`
							: ""
					}
				</div>
				${
					nextEv
						? `<button type="button" class="sched-next-body" data-sched-pick-block="${escapeHtml(nextEv.courseNum)}|${escapeHtml(nextEv.slotKey)}">
								<div class="sched-next-title">${escapeHtml(nextEv.courseName)}</div>
								<div class="sched-next-meta tnum">
									<span>יום ${DAY_NAMES[nextEv.day]} ${escapeHtml(nextEv.start)}–${escapeHtml(nextEv.end)}</span>
									<span>• ${escapeHtml(nextEv.type)} ${nextEv.eventId}</span>
									${formatLocation(nextEv) ? `<span>• ${escapeHtml(formatLocation(nextEv))}</span>` : ""}
								</div>
							</button>`
						: `<div class="next-deadline-title">אין שיעורים משובצים</div><div class="next-deadline-meta">הוסיפו קורס או סנכרנו מול Moodle</div>`
				}
			</div>
		</div>
	`;

	// Empty state
	if (allCourses.length === 0) {
		root.innerHTML = `
			${headerHtml}
			${heroHtml}
			<div class="card-slick empty-state">
				<div class="empty-icon">${ICONS.timetable}</div>
				<h3 class="empty-title">עדיין לא זוהו קורסים לסמסטר הפעיל</h3>
				<p class="empty-text">
					ברגע שייסונכרנו קורסים מ־Moodle (דרך התוסף או סנכרון הענן האוטונומי), המערכת תמשוך אוטומטית את כל השעות והקבוצות מ־<span dir="ltr" class="ltr-inline">CheeseFork</span>.
					אפשר גם להוסיף קורסים ידנית כבר עכשיו.
				</p>
				<div class="empty-actions" style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
					<button type="button" class="btn btn-primary btn-sm" id="sched-empty-add-btn">
						<span class="btn-icon">${ICONS.plus}</span>
						<span>הוסף קורס ידנית</span>
					</button>
					<button type="button" class="btn btn-sm" id="sched-empty-refresh-btn">
						<span class="btn-icon">${ICONS.refresh}</span>
						<span>רענן מ־CheeseFork</span>
					</button>
				</div>
			</div>
			${renderScheduleModals(state, allCourses, events, colorMap, openAssignCounts)}
		`;
		return;
	}

	const switcherBarHtml = renderQuickSwitcherBar(state, activeCourse, activeSlotKey, activeEval, chosen, colorMap, prefs);
	const presetsStripHtml = renderPresetsStrip(state, sched);

	// Weekly Grid
	const hours = [];
	for (let h = minHour; h < maxHour; h++) hours.push(h);

	const gridHeaderHtml = `
		<div class="sched-grid-head" style="--sched-days: ${dayIndexes.length};">
			<div class="sched-hour-gutter-hdr"></div>
			${dayIndexes
				.map((d) => {
					const isToday = d === nowParts.day;
					return `<div class="sched-day-hdr ${isToday ? "is-today" : ""}">
						<span class="sched-day-hdr-name">${DAY_NAMES[d]}</span>
						${isToday ? `<span class="sched-today-dot" aria-label="היום"></span>` : ""}
					</div>`;
				})
				.join("")}
		</div>
	`;

	const nowLineVisible = nowParts.minOfDay >= startBoundMin && nowParts.minOfDay <= endBoundMin;
	const nowLineTop = ((nowParts.minOfDay - startBoundMin) / 60) * HOUR_HEIGHT_PX;

	const gridBodyHtml = `
		<div class="sched-grid-body" style="--sched-days: ${dayIndexes.length}; height: ${gridHeightPx}px;">
			<div class="sched-hour-gutter">
				${hours
					.map(
						(h, idx) =>
							`<div class="sched-hour-label tnum" style="top: ${idx * HOUR_HEIGHT_PX}px;">${pad2(h)}:00</div>`
					)
					.join("")}
			</div>
			${dayIndexes
				.map((dayIdx) => {
					const isToday = dayIdx === nowParts.day;
					const dayEvs = events.filter((e) => e.day === dayIdx);
					const laidEvs = layoutDayEvents(dayEvs);
					const dayGhosts = previewGhosts.filter((g) => g.day === dayIdx);
					const laidGhosts = layoutDayEvents(dayGhosts);

					const hourLines = hours
						.map(
							(_, idx) =>
								`<div class="sched-hour-line" style="top: ${idx * HOUR_HEIGHT_PX}px;"></div>
								 <div class="sched-half-line" style="top: ${idx * HOUR_HEIGHT_PX + HOUR_HEIGHT_PX / 2}px;"></div>`
						)
						.join("");

					const ghostHtml = laidGhosts
						.map((g) => {
							const top = Math.max(0, ((g.startMin - startBoundMin) / 60) * HOUR_HEIGHT_PX);
							const height = Math.max(24, ((g.endMin - g.startMin) / 60) * HOUR_HEIGHT_PX - 2);
							const widthPct = 100 / g.numCols;
							const startPct = g.colIdx * widthPct;
							const cIdx = colorMap.get(g.courseNum) ?? 0;
							const loc = formatLocation(g);
							const staff = shortStaffName(g.staff);
							const label = g.slotKey === "ספורט" ? `${g.type} ${g.eventId}` : `${g.eventId}`;

							return `
								<button
									type="button"
									class="sched-event-block sched-event-ghost sched-c-${cIdx} ${g.isFree ? "is-free" : "is-conflict"}"
									style="top: ${top}px; height: ${height}px; inset-inline-start: calc(${startPct}% + 2px); width: calc(${widthPct}% - 4px);"
									data-sched-pick-group="${escapeHtml(g.courseNum)}"
									data-sched-pick-slot="${escapeHtml(g.slotKey)}"
									data-sched-pick-event="${g.eventId}"
									data-ghost-key="${escapeHtml(g.ghostKey)}"
									title="${escapeHtml([`${g.type} ${g.eventId}`, `${g.start}–${g.end}`, loc, g.staff, g.isFree ? "פנוי — לחצו לבחירה" : `מתנגש עם ${g.conflicts.join(", ")}`].filter(Boolean).join(" • "))}"
								>
									<span class="sched-ev-top">
										<span class="sched-sw-dot ${g.isFree ? "is-free" : "is-conflict"}"></span>
										<span>${escapeHtml(label)}</span>
									</span>
									<span class="sched-ev-time tnum">${escapeHtml(g.start)}–${escapeHtml(g.end)}</span>
									${height >= 58 && loc ? `<span class="sched-ev-loc">${escapeHtml(loc)}</span>` : ""}
									${height >= 78 && staff ? `<span class="sched-ev-staff">${escapeHtml(staff)}</span>` : ""}
								</button>
							`;
						})
						.join("");

					const evsHtml = laidEvs
						.map((ev) => {
							const top = ((ev.startMin - startBoundMin) / 60) * HOUR_HEIGHT_PX + 1;
							const height = Math.max(28, ((ev.endMin - ev.startMin) / 60) * HOUR_HEIGHT_PX - 3);
							const widthPct = 100 / ev.numCols;
							const startPct = ev.colIdx * widthPct;
							const cIdx = colorMap.get(ev.courseNum) ?? 0;
							const hasConflict = ev.conflictsWith.length > 0;
							const isActiveSlot =
								Boolean(activeCourse) &&
								ev.courseNum === activeCourse.courseNum &&
								ev.slotKey === activeSlotKey;
							const isPreviewDim =
								Boolean(activeCourse) && ev.courseNum !== activeCourse.courseNum;
							const loc = formatLocation(ev);
							const isCompact = height < 58;
							const isTall = height >= 94;
							const groupKey = `${ev.courseNum}|${ev.slotKey}|${ev.eventId}`;
							const slotMatchKey = `${ev.courseNum}|${ev.slotKey}`;

							return `
								<button
									type="button"
									class="sched-event-block sched-c-${cIdx} ${hasConflict ? "has-conflict" : ""} ${ev.isLocked ? "is-locked" : ""} ${ev.isMultiOption ? "is-multi-option" : ""} ${isActiveSlot ? "is-active-slot" : ""} ${isPreviewDim ? "is-dimmed" : ""}"
									style="top: ${top}px; height: ${height}px; inset-inline-start: calc(${startPct}% + 2px); width: calc(${widthPct}% - 4px);"
									data-sched-pick-block="${escapeHtml(ev.courseNum)}|${escapeHtml(ev.slotKey)}"
									data-group-key="${escapeHtml(groupKey)}"
									data-slot-key="${escapeHtml(slotMatchKey)}"
									data-event-course="${escapeHtml(ev.courseNum)}"
									title="${escapeHtml(`${ev.courseName} — ${ev.type} ${ev.eventId}${loc ? ` • ${loc}` : ""}${ev.staff ? ` • ${ev.staff}` : ""}${hasConflict ? ` (מתנגש עם: ${ev.conflictsWith.join(", ")})` : ev.isMultiOption ? " (אפשרות מקבילה)" : " — לחצו להחלפת קבוצה"}`)}"
								>
									<div class="sched-ev-header">
										<span class="sched-ev-type">${escapeHtml(ev.type)} ${ev.eventId}</span>
										${hasConflict ? `<span class="sched-ev-conflict-dot" title="מתנגש עם ${escapeHtml(ev.conflictsWith.join(", "))}">!</span>` : ev.isMultiOption ? `<span class="sched-ev-multi-badge" title="אחת מכמה קבוצות מוצגות במקביל">מקביל</span>` : ""}
									</div>
									<div class="sched-ev-name">${escapeHtml(ev.courseName)}</div>
									${!isCompact && loc ? `<div class="sched-ev-loc">${escapeHtml(loc)}</div>` : ""}
									${isTall && ev.staff ? `<div class="sched-ev-staff">${escapeHtml(shortStaffName(ev.staff) || ev.staff)}</div>` : ""}
									${isTall ? `<div class="sched-ev-time tnum">${escapeHtml(ev.start)}–${escapeHtml(ev.end)}</div>` : ""}
								</button>
							`;
						})
						.join("");

					const nowLineHtml =
						isToday && nowLineVisible
							? `<div class="sched-now-line" style="top: ${nowLineTop}px;"><span class="sched-now-dot"></span></div>`
							: "";

					return `
						<div class="sched-day-col ${isToday ? "is-today" : ""}" data-day="${dayIdx}">
							${hourLines}
							${ghostHtml}
							${evsHtml}
							${nowLineHtml}
						</div>
					`;
				})
				.join("")}
		</div>
	`;

	// Mobile Day-by-Day Agenda
	const mobileDay = dayIndexes.includes(state.schedMobileDay) ? state.schedMobileDay : dayIndexes[0];
	const mobileDayEvents = events
		.filter((e) => e.day === mobileDay)
		.sort((a, b) => a.startMin - b.startMin || a.courseName.localeCompare(b.courseName, "he"));

	const mobileHtml = `
		<div class="sched-mobile-wrap">
			<div class="sched-mobile-mode-row">
				<div class="segmented sched-day-tabs" role="tablist">
					${dayIndexes
						.map((d) => {
							const cnt = events.filter((e) => e.day === d).length;
							const isToday = d === nowParts.day;
							return `<button type="button" class="seg-btn sched-day-tab ${mobileDay === d ? "active" : ""} ${isToday ? "is-today" : ""}" data-sched-mobile-day="${d}" role="tab" aria-selected="${mobileDay === d}">
								<span>${DAY_SHORT[d]}</span>
								${cnt > 0 ? `<span class="seg-count tnum">${cnt}</span>` : ""}
							</button>`;
						})
						.join("")}
				</div>
				<button type="button" class="btn btn-xs" id="sched-mobile-toggle-grid">
					${state.schedMobileShowGrid ? "תצוגת יום" : "תצוגת שבוע"}
				</button>
			</div>
			${
				state.schedMobileShowGrid
					? ""
					: `<div class="sched-mobile-list">
						${
							mobileDayEvents.length === 0
								? `<div class="card-slick sched-mobile-empty">יום חופשי! אין שיעורים ביום ${DAY_NAMES[mobileDay]}.</div>`
								: mobileDayEvents
										.map((ev) => {
											const cIdx = colorMap.get(ev.courseNum) ?? 0;
											const loc = formatLocation(ev);
											const hasConflict = ev.conflictsWith.length > 0;
											const isActiveSlot =
												Boolean(activeCourse) &&
												ev.courseNum === activeCourse.courseNum &&
												ev.slotKey === activeSlotKey;
											return `
												<button type="button" class="card-slick sched-mobile-card sched-c-${cIdx} ${hasConflict ? "has-conflict" : ""} ${isActiveSlot ? "is-active-slot" : ""}" data-sched-pick-block="${escapeHtml(ev.courseNum)}|${escapeHtml(ev.slotKey)}">
													<div class="sched-mob-time tnum">
														<span class="sched-mob-start">${escapeHtml(ev.start)}</span>
														<span class="sched-mob-end">${escapeHtml(ev.end)}</span>
													</div>
													<div class="sched-mob-info">
														<div class="sched-mob-top">
															<span class="sched-mob-type">${escapeHtml(ev.type)} ${ev.eventId}</span>
															${hasConflict ? `<span class="sched-conflict-badge">התנגשות</span>` : `<span class="sched-mob-swap-hint">החלף קבוצה ▾</span>`}
														</div>
														<div class="sched-mob-name">${escapeHtml(ev.courseName)}</div>
														<div class="sched-mob-meta">
															${loc ? `<span>${escapeHtml(loc)}</span>` : ""}
															${ev.staff ? `<span>• ${escapeHtml(ev.staff)}</span>` : ""}
														</div>
													</div>
												</button>
											`;
										})
										.join("")
						}
					</div>`
			}
		</div>
	`;

	// Inline quick-add course search in sidebar
	const showInlineResults = Boolean(state.schedInlineSearchOpen && (state.schedInlineSearchQuery || "").trim().length >= 2);
	const inlineSearchHtml = `
		<div class="sched-inline-search-wrap">
			<div class="search-box sched-inline-search-box">
				<span class="search-icon">${ICONS.search}</span>
				<input
					id="sched-inline-search"
					type="text"
					placeholder="הוסף קורס (שם או מספר)..."
					value="${escapeHtml(state.schedInlineSearchQuery || "")}"
					autocomplete="off"
					spellcheck="false"
				/>
				<button type="button" id="sched-inline-search-clear" class="icon-btn search-clear-btn" aria-label="נקה חיפוש" ${(state.schedInlineSearchQuery || "").length === 0 ? "hidden" : ""}>${ICONS.close}</button>
			</div>
			<div id="sched-inline-results" class="sched-inline-results card-slick" ${showInlineResults ? "" : "hidden"}>
				${showInlineResults ? renderInlineSearchResultsHtml(state, allCourses) : ""}
			</div>
		</div>
	`;

	// Course Sidebar with clickable direct slot pills
	const coursesPanelHtml = `
		<aside class="sched-sidebar">
			<section class="card-slick sched-courses-card">
				<header class="sched-panel-hdr">
					<h2 class="sched-panel-title">הקורסים שלך</h2>
					<span class="sched-panel-count tnum">${visibleCourses.length} • ${escapeHtml(formatPoints(totalPoints))} נק״ז</span>
				</header>
				${inlineSearchHtml}
				<div class="sched-course-list">
					${visibleCourses
						.map((c) => {
							const cIdx = colorMap.get(c.courseNum) ?? 0;
							const openCnt = openAssignCounts.get(c.courseNum) ?? 0;
							const slots = getCourseSlots(c);
							const coursePrefs = prefs.selectedGroups?.[c.courseNum] ?? {};
							const hasNoLessons = slots.length === 0;
							const isManual = prefs.manualCourses.includes(c.courseNum);
							const isActiveCourse = activeCourse?.courseNum === c.courseNum;

							const slotPillsHtml = slots
								.map((s) => {
									const isHidden = coursePrefs[s.slotKey] === "hidden";
									const pickedUnits = getChosenUnits(chosen, `${c.courseNum}|${s.slotKey}`);
									const hasConflict =
										!isHidden &&
										events.some(
											(e) =>
												e.courseNum === c.courseNum &&
												e.slotKey === s.slotKey &&
												e.conflictsWith.length > 0
										);
									const isActivePill = isActiveCourse && activeSlotKey === s.slotKey;
									const hasMultiple = s.units.length > 1;
									const text = formatSlotIdsLabel(s.slotKey, pickedUnits, isHidden);

									return `
										<button
											type="button"
											class="sched-course-slot-pill ${isActivePill ? "is-active" : ""} ${isHidden ? "is-hidden" : ""} ${hasConflict ? "is-conflict" : ""} ${pickedUnits.length > 1 ? "is-multi" : ""}"
											data-sched-pick-block="${escapeHtml(c.courseNum)}|${escapeHtml(s.slotKey)}"
											title="${escapeHtml(isHidden ? "לחצו להצגה או שחזור" : hasMultiple ? "לחצו להחלפת קבוצה" : "לחצו לפרטים או הסתרה")}"
										>
											<span>${escapeHtml(text)}</span>
											${hasMultiple && !isHidden ? `<span class="sched-pill-chev">▾</span>` : ""}
										</button>
									`;
								})
								.join("");

							return `
								<div class="sched-course-item sched-c-${cIdx} ${isActiveCourse ? "is-previewing" : ""}" data-sched-card-course="${escapeHtml(c.courseNum)}">
									<div class="sched-course-main">
										<div class="sched-course-top-row">
											<span class="sched-course-num tnum">${escapeHtml(c.courseNum)}</span>
											<span class="sched-origin-pill ${c.origin === "manual" ? "is-manual" : ""}">${ORIGIN_LABELS[c.origin] || "Moodle"}</span>
											<span class="sched-pts-tag tnum">${escapeHtml(formatPoints(c.points))} נק״ז</span>
										</div>
										<button
											type="button"
											class="sched-course-name-btn"
											${hasNoLessons ? `data-sched-open-info="${escapeHtml(c.courseNum)}"` : `data-sched-pick-block="${escapeHtml(c.courseNum)}|"`}
											title="${escapeHtml(hasNoLessons ? "לחצו לפרטי הקורס ומבחנים" : "לחצו לפתיחת האפשרויות והקבוצות של הקורס")}"
										>
											<span>${escapeHtml(c.courseName)}</span>
										</button>
										${
											hasNoLessons
												? `<div class="sched-course-flags"><span class="sched-flag-muted">ללא שעות במערכת</span></div>`
												: `<div class="sched-course-slot-pills">${slotPillsHtml}</div>`
										}
										${
											openCnt > 0
												? `<div class="sched-course-flags">
														<button type="button" class="sched-assign-link tnum" data-sched-goto-course="${escapeHtml(c.courseName)}">${openCnt} מטלות פתוחות</button>
													</div>`
												: ""
										}
									</div>
									<div class="sched-course-actions">
										<button type="button" class="icon-btn" data-sched-open-info="${escapeHtml(c.courseNum)}" title="פרטי קורס, מבחנים ו־SAP" aria-label="פרטי קורס">${ICONS.info}</button>
										<button type="button" class="icon-btn" data-sched-hide-course="${escapeHtml(c.courseNum)}" title="הסתר קורס מהמערכת" aria-label="הסתר קורס">${ICONS.eyeOff}</button>
										${
											isManual
												? `<button type="button" class="icon-btn sched-btn-del" data-sched-remove-manual="${escapeHtml(c.courseNum)}" title="הסר קורס ידני" aria-label="הסר קורס">${ICONS.trash}</button>`
												: ""
										}
									</div>
								</div>
							`;
						})
						.join("")}
				</div>
				${
					hiddenCourses.length > 0
						? `<details class="sched-hidden-courses">
								<summary>קורסים מוסתרים (${hiddenCourses.length})</summary>
								<div class="sched-hidden-list">
									${hiddenCourses
										.map(
											(c) => `
										<div class="sched-hidden-row">
											<span>${escapeHtml(c.courseName)} <span class="tnum sched-muted">(${escapeHtml(c.courseNum)})</span></span>
											<button type="button" class="btn btn-xs" data-sched-show-course="${escapeHtml(c.courseNum)}">הצג</button>
										</div>
									`
										)
										.join("")}
								</div>
							</details>`
						: ""
				}
			</section>

			${renderExamStudyCard(state, visibleCourses, state.data?.exams ?? [], colorMap, nowMs)}
		</aside>
	`;

	root.innerHTML = `
		${headerHtml}
		${heroHtml}
		${presetsStripHtml}
		<div class="sched-layout">
			<div class="sched-board-col">
				${switcherBarHtml}
				${mobileHtml}
				<section class="card-slick sched-grid-card ${state.schedMobileShowGrid ? "is-mobile-visible" : ""}" aria-label="מערכת שעות שבועית">
					<div class="sched-grid-scroll">
						${gridHeaderHtml}
						${gridBodyHtml}
					</div>
				</section>
			</div>
			${coursesPanelHtml}
		</div>
		${renderScheduleModals(state, allCourses, events, colorMap, openAssignCounts)}
	`;

	if (wasInlineSearchFocused) {
		const nextInput = document.getElementById("sched-inline-search");
		if (nextInput) {
			nextInput.focus();
			try {
				if (inlineSelStart !== null && inlineSelEnd !== null) {
					nextInput.setSelectionRange(inlineSelStart, inlineSelEnd);
				}
			} catch {
				// ignore
			}
		}
	}
}

function renderExamStudyCard(state, visibleCourses, exams, colorMap, nowMs) {
	const {moedA, moedB} = buildExamStudyTimeline(visibleCourses, exams, colorMap, nowMs);
	if (moedA.length === 0 && moedB.length === 0) return "";

	const activeMoed = state.schedExamMoed === "B" && moedB.length > 0 ? "B" : moedA.length > 0 ? "A" : "B";
	const items = activeMoed === "B" ? moedB : moedA;

	let seenUpcoming = false;
	const rowsHtml = items
		.map((it) => {
			const diffToday = getExamDaysDiff(it.examDate, nowMs);
			const isPast = diffToday !== null && diffToday < 0;
			let connectorHtml = "";

			if (!isPast && seenUpcoming && it.gapFromPrev !== null && it.gapFromPrev >= 0) {
				const tone = it.gapFromPrev <= 4 ? "is-tight" : it.gapFromPrev <= 7 ? "is-warn" : "";
				const gapLabel =
					it.gapFromPrev === 0
						? "באותו יום"
						: it.gapFromPrev === 1
							? "יום למידה 1"
							: `${it.gapFromPrev} ימי למידה`;
				connectorHtml = `
					<div class="sched-study-conn ${tone}">
						<span class="sched-study-conn-line" aria-hidden="true"></span>
						<span class="sched-study-conn-pill tnum">${gapLabel}</span>
					</div>
				`;
			}
			const isFirstUpcoming = !isPast && !seenUpcoming;
			if (!isPast) seenUpcoming = true;

			const statusLabel = isPast
				? "עבר"
				: diffToday === 0
					? "היום"
					: diffToday === 1
						? "מחר"
						: isFirstUpcoming && diffToday !== null
							? `בעוד ${diffToday} ימים`
							: "";

			const inner = `
				<span class="sched-study-dot" aria-hidden="true"></span>
				<span class="sched-study-row-date tnum">${escapeHtml(it.shortDate)}</span>
				<span class="sched-study-row-name" title="${escapeHtml(it.courseName)}">${escapeHtml(it.courseName)}</span>
				${statusLabel ? `<span class="sched-study-row-meta tnum ${isPast ? "is-past" : isFirstUpcoming ? "is-next" : ""}">${escapeHtml(statusLabel)}</span>` : ""}
			`;

			const title = `${it.courseName} (${it.courseNum}) • ${formatExamDateShort(it.examDate)}`;
			const rowEl = it.uid
				? `<button type="button" class="sched-study-item sched-c-${it.colorIdx} ${isPast ? "is-past" : ""}" data-jump-exam-uid="${escapeHtml(it.uid)}" data-jump-exam-date="${escapeHtml(it.examDate)}" title="${escapeHtml(title)}">${inner}</button>`
				: `<div class="sched-study-item sched-c-${it.colorIdx} ${isPast ? "is-past" : ""}" title="${escapeHtml(title)}">${inner}</div>`;

			return `${connectorHtml}${rowEl}`;
		})
		.join("");

	return `
		<section class="card-slick sched-study-card" aria-label="ימי למידה למבחנים">
			<header class="sched-study-hdr">
				<h2 class="sched-panel-title">ימי למידה למבחנים</h2>
				${
					moedA.length > 0 && moedB.length > 0
						? `<div class="sched-sw-filter-group sched-study-tabs" role="tablist" aria-label="בחירת מועד">
								<button type="button" class="sched-sw-fchip ${activeMoed === "A" ? "active" : ""}" data-sched-exam-moed="A" role="tab" aria-selected="${activeMoed === "A"}">מועד א׳</button>
								<button type="button" class="sched-sw-fchip ${activeMoed === "B" ? "active" : ""}" data-sched-exam-moed="B" role="tab" aria-selected="${activeMoed === "B"}">מועד ב׳</button>
							</div>`
						: ""
				}
			</header>
			<div class="sched-study-timeline">
				${rowsHtml}
			</div>
		</section>
	`;
}

function renderScheduleModals(state, allCourses, events, colorMap, openAssignCounts) {
	let html = "";

	// 1. Course Info / SAP / Exams Modal (opened via explicit Info icon)
	if (state.schedDetailCourseNum) {
		const course = allCourses.find((c) => c.courseNum === state.schedDetailCourseNum);
		if (course) {
			const cIdx = colorMap.get(course.courseNum) ?? 0;
			const openCnt = openAssignCounts.get(course.courseNum) ?? 0;
			const courseExams = (state.data?.exams ?? []).filter((ex) => ex.courseNum === course.courseNum);
			const courseEvents = events.filter((ev) => ev.courseNum === course.courseNum);
			const safeUrl = isSafeHttpUrl(course.url) ? course.url : null;

			html += `
				<div class="cmd-backdrop sched-modal-backdrop" id="sched-detail-backdrop">
					<div class="sched-modal glass-panel sched-c-${cIdx}" role="dialog" aria-modal="true" aria-label="פרטי קורס">
						<header class="sched-modal-hdr">
							<div>
								<div class="sched-modal-kicker">
									<span class="sched-course-num tnum">${escapeHtml(course.courseNum)}</span>
									<span>• ${escapeHtml(formatPoints(course.points))} נק״ז</span>
									${course.faculty ? `<span>• ${escapeHtml(course.faculty)}</span>` : ""}
								</div>
								<h2 class="sched-modal-title">${escapeHtml(course.courseName)}</h2>
							</div>
							<button type="button" class="icon-btn" id="sched-detail-close" aria-label="סגור">${ICONS.close}</button>
						</header>

						${
							courseEvents.length > 0
								? `<div class="sched-modal-facts">
										${courseEvents
											.map((ev) => {
												const loc = formatLocation(ev);
												return `<div class="sched-fact">
													<span class="sched-fact-icon">${ICONS.clock}</span>
													<span class="tnum">${escapeHtml(ev.type)} ${ev.eventId} — יום ${DAY_NAMES[ev.day]} ${escapeHtml(ev.start)}–${escapeHtml(ev.end)}${loc ? ` • ${escapeHtml(loc)}` : ""}${ev.staff ? ` • ${escapeHtml(shortStaffName(ev.staff) || ev.staff)}` : ""}</span>
												</div>`;
											})
											.join("")}
									</div>`
								: `<div class="sched-modal-facts"><div class="sched-fact sched-muted">אין כרגע שיעורים מוצגים עבור קורס זה.</div></div>`
						}

						${
							courseExams.length > 0
								? `<div class="sched-modal-exams">
										${courseExams
											.slice(0, 6)
											.map(
												(ex) => `<button type="button" class="sched-exam-pill" data-jump-exam-uid="${escapeHtml(ex.uid)}" data-jump-exam-date="${escapeHtml(ex.examDate)}">${escapeHtml(ex.label)}: <span class="tnum">${escapeHtml(formatExamDateShort(ex.examDate))}</span></button>`
											)
											.join("")}
									</div>`
								: ""
						}

						${course.notes ? `<div class="sched-modal-notes">${escapeHtml(course.notes)}</div>` : ""}

						<footer class="sched-modal-footer">
							<button type="button" class="btn btn-sm btn-primary" data-sched-pick-block="${escapeHtml(course.courseNum)}|" data-sched-close-info="1">
								בחר / החלף קבוצות
							</button>
							<div class="sched-modal-footer-end">
								${
									openCnt > 0
										? `<button type="button" class="btn btn-sm" data-sched-goto-course="${escapeHtml(course.courseName)}">${openCnt} מטלות</button>`
										: ""
								}
								${
									safeUrl
										? `<a class="btn btn-sm" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.external}<span>SAP</span></a>`
										: ""
								}
							</div>
						</footer>
					</div>
				</div>
			`;
		}
	}

	// 2. Add Course Search Modal (CheeseFork catalog)
	if (state.schedAddModalOpen) {
		const results = state.schedSearchResults ?? [];
		const addedSet = new Set(allCourses.map((c) => c.courseNum));
		html += `
			<div class="cmd-backdrop sched-modal-backdrop" id="sched-add-backdrop">
				<div class="sched-modal glass-panel" role="dialog" aria-modal="true" aria-label="הוספת קורס מהקטלוג">
					<header class="sched-modal-hdr">
						<div>
							<h2 class="sched-modal-title">הוספת קורס מ־CheeseFork</h2>
							<div class="sched-modal-sub">חפשו לפי שם קורס או מספר (6 או 8 ספרות)</div>
						</div>
						<button type="button" class="icon-btn" id="sched-add-close" aria-label="סגור">${ICONS.close}</button>
					</header>
					<div class="search-box sched-add-search-box">
						<span class="search-icon">${ICONS.search}</span>
						<input id="sched-add-search-input" type="text" placeholder="לדוגמה: 03940800 או כושר או אלגברה..." value="${escapeHtml(state.schedSearchQuery || "")}" autocomplete="off" spellcheck="false" />
					</div>
					<div class="sched-search-results" id="sched-search-results-region">
						${renderSearchResultsHtml(state, results, addedSet)}
					</div>
				</div>
			</div>
		`;
	}

	return html;
}

export function renderSearchResultsHtml(state, results, addedSet) {
	if (state.schedSearchBusy) {
		return `<div class="sched-search-empty">מחפש בקטלוג CheeseFork...</div>`;
	}
	if (state.schedSearchError) {
		return `<div class="sched-search-empty err">${escapeHtml(state.schedSearchError)}</div>`;
	}
	if (!state.schedSearchQuery || state.schedSearchQuery.trim().length < 2) {
		return `<div class="sched-search-empty">הקלידו לפחות 2 תווים כדי לחפש קורסים בסמסטר הפעיל</div>`;
	}
	if (results.length === 0) {
		return `<div class="sched-search-empty">לא נמצאו קורסים תואמים</div>`;
	}
	return results
		.map((r) => {
			const exists = addedSet.has(r.courseNum);
			return `
				<div class="sched-search-row">
					<div class="sched-search-info">
						<div class="sched-search-title">${escapeHtml(r.courseName)}</div>
						<div class="sched-search-meta tnum">
							<span>${escapeHtml(r.courseNum)}</span>
							<span>• ${escapeHtml(formatPoints(r.points))} נק״ז</span>
							${r.faculty ? `<span>• ${escapeHtml(r.faculty)}</span>` : ""}
							${!r.hasSchedule ? `<span class="sched-flag-muted">ללא שעות</span>` : ""}
						</div>
					</div>
					<button
						type="button"
						class="btn btn-sm ${exists ? "btn-ghost" : "btn-primary"}"
						data-sched-add-manual="${escapeHtml(r.courseNum)}"
						${exists || state.schedSaveBusy ? "disabled" : ""}
					>${exists ? "נוסף" : "הוסף"}</button>
				</div>
			`;
		})
		.join("");
}

function renderInlineSearchResultsHtml(state, allCourses) {
	if (state.schedInlineSearchBusy) {
		return `<div class="sched-search-empty" style="padding:12px;">מחפש...</div>`;
	}
	if (state.schedInlineSearchError) {
		return `<div class="sched-search-empty err" style="padding:12px;">${escapeHtml(state.schedInlineSearchError)}</div>`;
	}
	const results = state.schedInlineSearchResults ?? [];
	if (results.length === 0) {
		return `<div class="sched-search-empty" style="padding:12px;">לא נמצאו קורסים</div>`;
	}
	const addedSet = new Set(allCourses.map((c) => c.courseNum));
	return results
		.slice(0, 8)
		.map((r) => {
			const exists = addedSet.has(r.courseNum);
			return `
				<div class="sched-inline-hit">
					<div class="sched-inline-hit-info">
						<div class="sched-inline-hit-name">${escapeHtml(r.courseName)}</div>
						<div class="sched-inline-hit-meta tnum">${escapeHtml(r.courseNum)} • ${escapeHtml(formatPoints(r.points))} נק״ז${!r.hasSchedule ? " • ללא שעות" : ""}</div>
					</div>
					<button
						type="button"
						class="btn btn-xs ${exists ? "btn-ghost" : "btn-primary"}"
						data-sched-add-manual="${escapeHtml(r.courseNum)}"
						${exists || state.schedSaveBusy ? "disabled" : ""}
					>${exists ? "נוסף" : "+"}</button>
				</div>
			`;
		})
		.join("");
}

export function updateScheduleSearchResultsDom(state) {
	const region = document.getElementById("sched-search-results-region");
	if (!region) return;
	const addedSet = new Set((state.data?.schedule?.courses ?? []).map((c) => c.courseNum));
	region.innerHTML = renderSearchResultsHtml(state, state.schedSearchResults ?? [], addedSet);
}

export function updateInlineSearchDom(state) {
	const box = document.getElementById("sched-inline-results");
	const clearBtn = document.getElementById("sched-inline-search-clear");
	const query = state.schedInlineSearchQuery || "";
	if (clearBtn) clearBtn.hidden = query.length === 0;
	if (!box) return;
	const show = Boolean(state.schedInlineSearchOpen && query.trim().length >= 2);
	box.hidden = !show;
	if (!show) {
		box.innerHTML = "";
		return;
	}
	box.innerHTML = renderInlineSearchResultsHtml(state, state.data?.schedule?.courses ?? []);
}
