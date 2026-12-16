import assert from "node:assert/strict";
import {
	generateCalculatorCourseId,
	mergePulledGrades,
	normalizeGradeValue,
	parseGradesCourseHtml,
	parseGradesIndexHtml,
	parseSemesterCode,
} from "../src/js/grades_parser.ts";

// 1. generateCalculatorCourseId matches calculator.ts hash exactly
{
	const id = generateCalculatorCourseId("01040012", 2027, "חורף");
	assert.match(id, /^course_[0-9a-f]{8}$/);
	assert.equal(id, generateCalculatorCourseId("01040012", 2027, "חורף"));
	assert.notEqual(id, generateCalculatorCourseId("01040012", 2026, "חורף"));
}

// 2. parseSemesterCode
assert.deepEqual(parseSemesterCode("01/2026"), {
	semester: "חורף",
	year: 2027,
	peryr: "2026",
	perid: "200",
});
assert.deepEqual(parseSemesterCode("02/2025"), {
	semester: "אביב",
	year: 2026,
	peryr: "2025",
	perid: "201",
});
assert.deepEqual(parseSemesterCode("03/2025"), {
	semester: "קיץ",
	year: 2026,
	peryr: "2025",
	perid: "202",
});
assert.equal(parseSemesterCode("04/2025"), null);
assert.equal(parseSemesterCode("invalid"), null);

// 3. normalizeGradeValue
assert.deepEqual(normalizeGradeValue("68"), {binary: false, grade: 68});
assert.deepEqual(normalizeGradeValue(" 94.5 "), {binary: false, grade: 94.5});
assert.deepEqual(normalizeGradeValue("0"), {binary: false, grade: 0});
assert.deepEqual(normalizeGradeValue("100"), {binary: false, grade: 100});
assert.deepEqual(normalizeGradeValue("Pass"), {binary: true, grade: "עובר"});
assert.deepEqual(normalizeGradeValue("עובר"), {binary: true, grade: "עובר"});
assert.deepEqual(normalizeGradeValue("Fail"), {binary: true, grade: "נכשל"});
assert.deepEqual(normalizeGradeValue("לא עובר"), {binary: true, grade: "נכשל"});
assert.deepEqual(normalizeGradeValue("נכשל"), {binary: true, grade: "נכשל"});
assert.deepEqual(normalizeGradeValue("Exemption with credits"), {binary: true, grade: "פטור עם ניקוד"});
assert.deepEqual(normalizeGradeValue("פטור עם ניקוד"), {binary: true, grade: "פטור עם ניקוד"});
assert.deepEqual(normalizeGradeValue("Exemption without credits"), {binary: true, grade: "פטור ללא ניקוד"});
assert.deepEqual(normalizeGradeValue("פטור ללא ניקוד"), {binary: true, grade: "פטור ללא ניקוד"});
assert.deepEqual(normalizeGradeValue("Exemption"), {binary: true, grade: "פטור"});
assert.deepEqual(normalizeGradeValue("פטור"), {binary: true, grade: "פטור"});
assert.equal(normalizeGradeValue("101"), null);
assert.equal(normalizeGradeValue("-"), null);
assert.equal(normalizeGradeValue("&nbsp;"), null);
assert.equal(normalizeGradeValue("טרם פורסם"), null);
assert.equal(normalizeGradeValue("לא הוגש"), null);
assert.equal(normalizeGradeValue(""), null);

// 4. parseGradesIndexHtml (logged-in fixture + login redirect fixture)
const indexHtmlFixture = `<!DOCTYPE html>
<html dir="rtl">
<head><title>מערכת ציונים</title></head>
<body>
	<nav id="nav">
		<ul>
			<li>
				<a href="content.aspx?cID=67747" data-sem="01/2026" class="ga-course"> <em>08</em> 1040012 חשבון דיפרנציאלי ואינטגרלי 1ת&#39;</a>
			</li>
			<li>
				<a href="contentEng.aspx?cID=65111" data-sem="02/2025" class="ga-course"> <em>04</em> 440102 תורת המעגלים &amp; אותות</a>
			</li>
			<li>
				<a href="content.aspx?cID=66001" data-sem="03/2025" class="ga-course active"> <em>23</em> 02340124 מבוא למדעי המחשב &quot;מ&quot;</a>
			</li>
			<li>
				<a href="content.aspx?cID=68001" data-sem="01/2026" class="ga-course"> <em>39</em> 3940800 כושר גופני</a>
			</li>
		</ul>
	</nav>
	<div id="contents">
		<table id="cBody_GV_PublishGrades">
			<thead>
				<tr><th>סמסטר</th><th>קורס</th><th>ציון</th><th>ניקוד הקורס</th></tr>
			</thead>
			<tbody>
				<tr>
					<td>חורף 2026</td>
					<td><a href="content.aspx?cID=67747">1040012 חשבון דיפרנציאלי ואינטגרלי 1ת'</a></td>
					<td>68</td>
					<td>5.5</td>
				</tr>
				<tr>
					<td>אביב 2025</td>
					<td><a href="contentEng.aspx?cID=65111">440102 תורת המעגלים &amp; אותות</a></td>
					<td>Pass</td>
					<td>3</td>
				</tr>
				<tr>
					<td>חורף 2026</td>
					<td><a href="content.aspx?cID=68001">3940800 כושר גופני</a></td>
					<td>עובר</td>
					<td>0</td>
				</tr>
				<tr>
					<td>חורף 2026</td>
					<td><a href="content.aspx?cID=69999">לא פורסם</a></td>
					<td>-</td>
					<td>&nbsp;</td>
				</tr>
			</tbody>
		</table>
	</div>
</body>
</html>`;

const parsedIndex = parseGradesIndexHtml(indexHtmlFixture);
assert.equal(parsedIndex.loggedIn, true);
assert.equal(parsedIndex.courses.length, 4);
assert.deepEqual(parsedIndex.courses[0], {
	cID: "67747",
	num: "01040012",
	rawNum: "1040012",
	name: "חשבון דיפרנציאלי ואינטגרלי 1ת'",
	semester: "חורף",
	year: 2027,
	peryr: "2026",
	perid: "200",
});
assert.deepEqual(parsedIndex.courses[1], {
	cID: "65111",
	num: "00440102",
	rawNum: "440102",
	name: "תורת המעגלים & אותות",
	semester: "אביב",
	year: 2026,
	peryr: "2025",
	perid: "201",
});
assert.deepEqual(parsedIndex.courses[2], {
	cID: "66001",
	num: "02340124",
	rawNum: "02340124",
	name: 'מבוא למדעי המחשב "מ"',
	semester: "קיץ",
	year: 2026,
	peryr: "2025",
	perid: "202",
});
assert.deepEqual(parsedIndex.courses[3], {
	cID: "68001",
	num: "03940800",
	rawNum: "3940800",
	name: "כושר גופני",
	semester: "חורף",
	year: 2027,
	peryr: "2026",
	perid: "200",
});
assert.deepEqual(parsedIndex.recentPointsByCid, {
	"67747": 5.5,
	"65111": 3,
	"68001": 0,
});

const loginHtmlFixture = `<!DOCTYPE html>
<html>
<body>
	<form method="post" action="./login.aspx?ReturnUrl=%2findex.aspx">
		<input name="Usertxt" id="Usertxt" type="text" />
		<input name="Passwordtxt" id="Passwordtxt" type="password" />
	</form>
</body>
</html>`;
const parsedLogin = parseGradesIndexHtml(loginHtmlFixture);
assert.equal(parsedLogin.loggedIn, false);
assert.equal(parsedLogin.courses.length, 0);

// 5. parseGradesCourseHtml (8-column, 12-column, priority, binary, exemption, ungraded)
const content8ColFixture = `<!DOCTYPE html>
<html><body>
<table id="cBody_GV_StudentGrade">
	<tbody>
		<tr>
			<td>1</td><td>12/02/2026</td><td>מבחן מועד א</td><td>Final_A</td><td>55</td><td>20%</td><td>הערה</td><td><a data-histogram="1">היסט</a></td>
		</tr>
		<tr>
			<td>2</td><td>01/03/2026</td><td>ציון סופי</td><td>Finals</td><td>68</td><td>100%</td><td></td><td><a data-histogram="2">היסט</a></td>
		</tr>
	</tbody>
</table>
</body></html>`;
assert.deepEqual(parseGradesCourseHtml(content8ColFixture), {
	grade: 68,
	binary: false,
	category: "Finals",
});

// 12-column variant where category cell is shifted to index 5 and grade is at index 6
const content12ColFixture = `<!DOCTYPE html>
<html><body>
<table id="cBody_GV_StudentGrade">
	<tbody>
		<tr>
			<td>1</td><td>A</td><td>B</td><td>C</td><td>בחינה מועד ב</td><td>Final_B</td><td><span>91</span></td><td>8</td><td>9</td><td>10</td><td>11</td><td>12</td>
		</tr>
		<tr>
			<td>2</td><td>A</td><td>B</td><td>C</td><td>ציון סופי</td><td>Finals</td><td>טרם פורסם</td><td>8</td><td>9</td><td>10</td><td>11</td><td>12</td>
		</tr>
	</tbody>
</table>
</body></html>`;
assert.deepEqual(parseGradesCourseHtml(content12ColFixture), {
	grade: 91,
	binary: false,
	category: "Final_B",
});

const contentBinaryPassFixture = `
<table id="cBody_GV_StudentGrade">
	<tbody>
		<tr><td>1</td><td>01/01/2026</td><td>ציון סופי</td><td>Finals</td><td>Pass</td><td></td></tr>
	</tbody>
</table>`;
assert.deepEqual(parseGradesCourseHtml(contentBinaryPassFixture), {
	grade: "עובר",
	binary: true,
	category: "Finals",
});

const contentExemptionFixture = `
<table id="cBody_GV_StudentGrade">
	<tbody>
		<tr><td>1</td><td>01/01/2026</td><td>פטור</td><td>Finals</td><td>Exemption</td><td></td></tr>
	</tbody>
</table>`;
assert.deepEqual(parseGradesCourseHtml(contentExemptionFixture), {
	grade: "פטור",
	binary: true,
	category: "Finals",
});

const contentUngradedFixture = `
<table id="cBody_GV_StudentGrade">
	<tbody>
		<tr><td>1</td><td>01/01/2026</td><td>מועד א</td><td>Final_A</td><td>&nbsp;</td><td></td></tr>
		<tr><td>2</td><td>01/01/2026</td><td>מועד ב</td><td>Final_B</td><td>-</td><td></td></tr>
		<tr><td>3</td><td>01/01/2026</td><td>ציון סופי</td><td>Finals</td><td>לא הוגש</td><td></td></tr>
	</tbody>
</table>`;
assert.equal(parseGradesCourseHtml(contentUngradedFixture), null);

// 6. mergePulledGrades: non-destructive merge, 6-vs-8 matching, repeated courses, selection
{
	const manualCourse = {
		id: generateCalculatorCourseId("09990001", 2025, "חורף"),
		num: "09990001",
		name: "קורס ידני",
		points: 2.5,
		binary: false,
		grade: 95,
		year: 2025,
		semester: "חורף",
		perm_ignored: false,
		selected: false,
	};
	// Existing course stored in old 6-digit format, user marked perm_ignored=true and has points=0
	const existing6Digit = {
		id: generateCalculatorCourseId("440102", 2026, "אביב"),
		num: "440102",
		name: "שם ישן",
		points: 0,
		binary: true,
		grade: "עובר",
		year: 2026,
		semester: "אביב",
		perm_ignored: true,
		selected: false,
	};
	// Existing course with nonzero points where incoming has points=0 (SAP offline fallback)
	const existingWithPoints = {
		id: generateCalculatorCourseId("02340124", 2026, "קיץ"),
		num: "02340124",
		name: "מבוא למדעי המחשב",
		points: 4,
		binary: false,
		grade: 80,
		year: 2026,
		semester: "קיץ",
		perm_ignored: false,
		selected: false,
	};

	const pulled = [
		// Matches existing6Digit via stripped leading zeros ("00440102" == "440102")
		{
			id: generateCalculatorCourseId("00440102", 2026, "אביב"),
			num: "00440102",
			name: "תורת המעגלים & אותות",
			points: 3,
			binary: false,
			grade: 88,
			year: 2026,
			semester: "אביב",
			perm_ignored: false,
			selected: false,
		},
		// Matches existingWithPoints; incoming points=0 must not overwrite existing points=4
		{
			id: generateCalculatorCourseId("02340124", 2026, "קיץ"),
			num: "02340124",
			name: "מבוא למדעי המחשב",
			points: 0,
			binary: false,
			grade: 84,
			year: 2026,
			semester: "קיץ",
			perm_ignored: false,
			selected: false,
		},
		// Repeated non-sport course: older attempt (2025 חורף) + newer attempt (2027 חורף)
		{
			id: generateCalculatorCourseId("01040012", 2025, "חורף"),
			num: "01040012",
			name: "חשבון דיפרנציאלי ואינטגרלי 1ת'",
			points: 5.5,
			binary: false,
			grade: 52,
			year: 2025,
			semester: "חורף",
			perm_ignored: false,
			selected: false,
		},
		{
			id: generateCalculatorCourseId("01040012", 2027, "חורף"),
			num: "01040012",
			name: "חשבון דיפרנציאלי ואינטגרלי 1ת'",
			points: 5.5,
			binary: false,
			grade: 68,
			year: 2027,
			semester: "חורף",
			perm_ignored: false,
			selected: false,
		},
		// Repeated sport course: neither attempt should be perm_ignored
		{
			id: generateCalculatorCourseId("03940800", 2025, "חורף"),
			num: "03940800",
			name: "כושר גופני",
			points: 1,
			binary: true,
			grade: "עובר",
			year: 2025,
			semester: "חורף",
			perm_ignored: false,
			selected: false,
		},
		{
			id: generateCalculatorCourseId("03940800", 2027, "חורף"),
			num: "03940800",
			name: "כושר גופני",
			points: 1,
			binary: true,
			grade: "עובר",
			year: 2027,
			semester: "חורף",
			perm_ignored: false,
			selected: false,
		},
	];

	const res1 = mergePulledGrades([manualCourse, existing6Digit, existingWithPoints], pulled);
	assert.equal(res1.changed, true);
	assert.equal(res1.updated, 2);
	assert.equal(res1.added, 4);
	assert.equal(res1.merged.length, 7);

	// Manual course preserved
	const foundManual = res1.merged.find((c) => c.num === "09990001");
	assert.ok(foundManual);
	assert.equal(foundManual.grade, 95);

	// User perm_ignored preserved on 6-digit matched course, while grade/name/points updated
	const found6Digit = res1.merged.find((c) => c.num === "440102");
	assert.ok(found6Digit);
	assert.equal(found6Digit.perm_ignored, true);
	assert.equal(found6Digit.grade, 88);
	assert.equal(found6Digit.binary, false);
	assert.equal(found6Digit.points, 3);
	assert.equal(found6Digit.name, "תורת המעגלים & אותות");

	// Nonzero existing points preserved when pulled points === 0
	const foundWithPoints = res1.merged.find((c) => c.num === "02340124");
	assert.ok(foundWithPoints);
	assert.equal(foundWithPoints.points, 4);
	assert.equal(foundWithPoints.grade, 84);

	// Repeated non-sport course: older attempt perm_ignored=true, newer attempt perm_ignored=false & selected=true
	const olderCalc = res1.merged.find((c) => c.num === "01040012" && c.year === 2025);
	const newerCalc = res1.merged.find((c) => c.num === "01040012" && c.year === 2027);
	assert.equal(olderCalc?.perm_ignored, true);
	assert.equal(olderCalc?.selected, false);
	assert.equal(newerCalc?.perm_ignored, false);
	assert.equal(newerCalc?.selected, true);

	// Repeated sport course: neither perm_ignored, latest selected=true
	const olderSport = res1.merged.find((c) => c.num === "03940800" && c.year === 2025);
	const newerSport = res1.merged.find((c) => c.num === "03940800" && c.year === 2027);
	assert.equal(olderSport?.perm_ignored, false);
	assert.equal(newerSport?.perm_ignored, false);
	assert.equal(newerSport?.selected, true);

	// Idempotent re-merge produces changed=false
	const res2 = mergePulledGrades(res1.merged, pulled);
	assert.equal(res2.changed, false);
	assert.equal(res2.added, 0);
	assert.equal(res2.updated, 0);
}

console.log("ALL GRADES PARSER TESTS PASSED");
