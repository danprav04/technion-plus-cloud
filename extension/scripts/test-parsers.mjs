import assert from "node:assert/strict";
import {
	buildUserAgendaAssignments,
	buildWebworkAssignments,
	parseCsIcal,
	parseMoodleIcal,
} from "../src/js/hw_parsers.ts";

const NOW_MS = Date.UTC(2026, 11, 16, 12, 0, 0); // 2026-12-16T12:00:00Z

const longDescription = "א".repeat(600);

const sampleMoodleIcal = [
	"BEGIN:VCALENDAR",
	"VERSION:2.0",
	"BEGIN:VEVENT",
	"UID:123456@moodle26.technion.ac.il",
	"SUMMARY:תרגיל בית 3",
	`DESCRIPTION:יש להגיש קובץ PDF בלבד.\\nפרטים נוספים\\, כולל דוגמאות: ${"ב".repeat(120)}`,
	"CLASS:public",
	"DTSTART:20261220T215900Z",
	"CATEGORIES:234218.2026.200",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:123457@moodle26.technion.ac.il",
	"SUMMARY:תרגיל בית 4",
	`DESCRIPTION:${longDescription.slice(0, 60)}\r\n ${longDescription.slice(60)}`,
	"CLASS:public",
	"DTSTART;VALUE=DATE:20261222",
	"CATEGORIES:104031.2026.201",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:123458@moodle26.technion.ac.il",
	"SUMMARY:Assignment 5 opens",
	"DESCRIPTION:Should be skipped",
	"CLASS:public",
	"DTSTART:20261222T100000Z",
	"CATEGORIES:234218.2026.200",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:123459@moodle26.technion.ac.il",
	"SUMMARY:זום חזרה לבחינה",
	"DESCRIPTION:Filtered zoom",
	"CLASS:public",
	"DTSTART:20261222T100000Z",
	"CATEGORIES:234218.2026.200",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:123460@moodle26.technion.ac.il",
	"SUMMARY:No categories event",
	"DESCRIPTION:Should be skipped",
	"CLASS:public",
	"DTSTART:20261222T100000Z",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:123461@moodle26.technion.ac.il",
	"SUMMARY:Old assignment",
	"DESCRIPTION:Older than 1 day",
	"CLASS:public",
	"DTSTART:20261214T100000Z",
	"CATEGORIES:234218.2026.200",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:123462@moodle26.technion.ac.il",
	"SUMMARY:Old pinned assignment",
	"DESCRIPTION:Older than 1 day but pinned",
	"CLASS:public",
	"DTSTART:20261214T100000Z",
	"CATEGORIES:234218.2026.200",
	"END:VEVENT",
	"END:VCALENDAR",
].join("\r\n");

const moodleAssignments = parseMoodleIcal(sampleMoodleIcal, {
	courses: {"234218": "מבני נתונים", "104031": "אינפי 1מ'"},
	finishedIds: [123456],
	pinnedIds: [123457, 123462],
	filterToggles: {appeals: true, zooms: true, attendance: true, reserveDuty: true},
	nowMs: NOW_MS,
	maxDescriptionLength: 500,
});

assert.equal(moodleAssignments.length, 4);
assert.equal(moodleAssignments[0].uid, "moodle:123456");
assert.equal(moodleAssignments[0].course, "מבני נתונים - חורף");
assert.equal(moodleAssignments[0].courseNum, "234218");
assert.equal(moodleAssignments[0].done, true);
assert.equal(moodleAssignments[0].pinned, false);
assert.ok(moodleAssignments[0].description.length > 95 && moodleAssignments[0].description.length <= 500);
assert.equal(
	moodleAssignments[0].url,
	`https://moodle26.technion.ac.il/calendar/view.php?view=day&course=1&time=${Date.UTC(2026, 11, 20, 21, 59, 0) / 1000}#event_123456`
);

assert.equal(moodleAssignments[1].uid, "moodle:123457");
assert.equal(moodleAssignments[1].course, "אינפי 1מ' - אביב");
assert.equal(moodleAssignments[1].description.length, 500);
assert.ok(moodleAssignments[1].description.endsWith("..."));
assert.equal(moodleAssignments[1].done, false);
assert.equal(moodleAssignments[1].pinned, true);

assert.equal(moodleAssignments[2].uid, "moodle:123461");
assert.equal(moodleAssignments[2].title, "Old assignment");
assert.equal(moodleAssignments[2].pinned, false);

assert.equal(moodleAssignments[3].uid, "moodle:123462");
assert.equal(moodleAssignments[3].title, "Old pinned assignment");
assert.equal(moodleAssignments[3].pinned, true);

const sampleCsIcal = [
	"BEGIN:VCALENDAR",
	"VERSION:2.0",
	"BEGIN:VEVENT",
	"UID:234218.202601.HW5521@grades.cs.technion.ac.il",
	"SUMMARY;LANGUAGE=en-US:Wet HW 2 (234218)",
	"DESCRIPTION;LANGUAGE=en-US:Data Structures, Faculty of CS",
	"DTSTART:20261224T235900",
	"URL:https://webcourse.cs.technion.ac.il/234218/",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:234218.202601.HW5522@grades.cs.technion.ac.il",
	"SUMMARY;LANGUAGE=en-US:Wet HW 3 (234218)",
	"DESCRIPTION;LANGUAGE=en-US:Data Structures, Faculty of CS",
	"DTSTART:20261225T235900",
	"URL:https://webcourse.cs.technion.ac.il/234218/hw3",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:234218.202601.PHW5522@grades.cs.technion.ac.il",
	"SUMMARY;LANGUAGE=en-US:פרסום של Wet HW 3 (234218)",
	"DTSTART:20261225T235900",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:234218.202601.HW5523@grades.cs.technion.ac.il",
	"SUMMARY;LANGUAGE=en-US:Exam moed A (234218)",
	"DESCRIPTION;LANGUAGE=en-US:Data Structures",
	"DTSTART:20261228T090000",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:234218.202601.HW5524@grades.cs.technion.ac.il",
	"SUMMARY;LANGUAGE=en-US:Old unpinned HW (234218)",
	"DESCRIPTION;LANGUAGE=en-US:Data Structures",
	"DTSTART:20261214T235900",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:234218.202601.HW5525@grades.cs.technion.ac.il",
	"SUMMARY;LANGUAGE=en-US:Old pinned HW (234218)",
	"DESCRIPTION;LANGUAGE=en-US:Data Structures",
	"DTSTART:20261214T235900",
	"END:VEVENT",
	"END:VCALENDAR",
].join("\r\n");

const csResult = parseCsIcal(sampleCsIcal, {
	finishedIds: [5521],
	pinnedIds: [5525],
	nowMs: NOW_MS,
});

assert.equal(csResult.ok, true);
if (csResult.ok) {
	assert.equal(csResult.assignments.length, 3);
	assert.equal(csResult.assignments[0].uid, "cs:5521");
	assert.equal(csResult.assignments[0].title, "Wet HW 2");
	assert.equal(csResult.assignments[0].course, "Data Structures");
	assert.equal(csResult.assignments[0].courseNum, "234218");
	assert.equal(csResult.assignments[0].done, true);
	assert.equal(csResult.assignments[0].url, "https://webcourse.cs.technion.ac.il/234218/");
	assert.equal(csResult.assignments[1].uid, "cs:5524");
	assert.equal(csResult.assignments[1].title, "Old unpinned HW");
	assert.equal(csResult.assignments[1].pinned, false);
	assert.equal(csResult.assignments[2].uid, "cs:5525");
	assert.equal(csResult.assignments[2].title, "Old pinned HW");
	assert.equal(csResult.assignments[2].pinned, true);
}

const expiredCsResult = parseCsIcal(
	"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY;LANGUAGE=en-US:icspasswordexpired (0)\r\nEND:VEVENT\r\nEND:VCALENDAR",
	{finishedIds: [], pinnedIds: [], nowMs: NOW_MS}
);
assert.deepEqual(expiredCsResult, {ok: false, error: "expired"});

const wwAssignments = buildWebworkAssignments(
	{"4120001": {h: "Set 1", ts: NOW_MS + 3600_000, due: "16.12.2026 - 15:00", seen: true, done: false}},
	{"99": {name: "אלגברה א", lti: "412"}},
	[4120001],
	{"104016": "אלגברה א"}
);
assert.equal(wwAssignments.length, 1);
assert.equal(wwAssignments[0].uid, "webwork:4120001");
assert.equal(wwAssignments[0].course, "אלגברה א");
assert.equal(wwAssignments[0].courseNum, "104016");
assert.equal(wwAssignments[0].pinned, true);

const uaAssignments = buildUserAgendaAssignments(
	{
		"1700": {
			eventID: 1700,
			name: "סיכום שבועי",
			description: "לעבור על הרצאות",
			sys: "ua",
			done: false,
			pinned: true,
			timestamp: 0,
		},
	},
	[1700]
);
assert.equal(uaAssignments.length, 1);
assert.equal(uaAssignments[0].dueAt, null);
assert.equal(uaAssignments[0].pinned, true);

console.log("=== Moodle parsed assignments ===");
console.log(JSON.stringify(moodleAssignments, null, 2));
console.log("=== CS parsed assignments ===");
console.log(JSON.stringify(csResult.ok ? csResult.assignments : csResult, null, 2));
console.log("=== WeBWorK & UA parsed assignments ===");
console.log(JSON.stringify([...wwAssignments, ...uaAssignments], null, 2));
console.log("ALL PARSER TESTS PASSED");
