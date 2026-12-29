import {useMemo, useRef, useState} from "preact/hooks";
import {
	computeGpaStats,
	coursesToCsv,
	findLatestSemesterKey,
	isCourseFailed,
	parseCsvGrades,
	parseTranscriptPdf,
	sortCoursesNewestFirst,
} from "../../../js/core/gpa_math.js";
import {sendBgMessage} from "../../../js/core/messages.js";
import {setStorage, useStorage} from "../../../js/core/storage.js";
import {generateCalculatorCourseId} from "../../../js/grades_parser.js";
import {translateGradesError} from "../../../js/utils.js";
import {EmptyState} from "../../components/EmptyState";
import {Icon} from "../../components/Icons";
import type {ToastMessage} from "../../components/Toast";

export function GpaView({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const [st] = useStorage(["grades", "grades_sync_last"]);
	const [tempIgnoredIds, setTempIgnoredIds] = useState<Set<string>>(() => new Set());
	const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editGrade, setEditGrade] = useState("");
	const [showAdd, setShowAdd] = useState(false);
	const [pulling, setPulling] = useState(false);
	const [confirmClear, setConfirmClear] = useState(false);
	const fileInputRef = useRef<HTMLInputElement>(null);

	// Add-course form
	const [num, setNum] = useState("");
	const [name, setName] = useState("");
	const [points, setPoints] = useState("3");
	const [binary, setBinary] = useState(false);
	const [grade, setGrade] = useState("90");
	const [binaryGrade, setBinaryGrade] = useState("עובר");
	const [year, setYear] = useState(String(new Date().getFullYear()));
	const [semester, setSemester] = useState<Semester>("חורף");

	const allCourses = st.grades ?? [];

	// Default selection to latest semester in UI state only (never gratuitously mutating storage / triggering sync!)
	const effectiveSelected = useMemo(() => {
		if (selectedIds !== null) return selectedIds;
		const latest = findLatestSemesterKey(allCourses);
		if (!latest) return new Set<string>();
		return new Set(
			allCourses
				.filter((c) => !c.perm_ignored && c.year === latest.year && c.semester === latest.semester)
				.map((c) => c.id)
		);
	}, [selectedIds, allCourses]);

	const includedCourses = useMemo(
		() => sortCoursesNewestFirst(allCourses.filter((c) => !c.perm_ignored && !tempIgnoredIds.has(c.id))),
		[allCourses, tempIgnoredIds]
	);
	const ignoredCourses = useMemo(
		() => sortCoursesNewestFirst(allCourses.filter((c) => c.perm_ignored || tempIgnoredIds.has(c.id))),
		[allCourses, tempIgnoredIds]
	);

	const stats = useMemo(() => computeGpaStats(includedCourses), [includedCourses]);
	const selectedStats = useMemo(
		() => computeGpaStats(includedCourses.filter((c) => effectiveSelected.has(c.id))),
		[includedCourses, effectiveSelected]
	);

	const persistGrades = async (next: CalculatorCourse[]) => {
		await setStorage({grades: next}, "gpaUpdate");
	};

	const handleAddCourse = async (e: Event) => {
		e.preventDefault();
		const cleanNum = num.trim();
		const cleanName = name.trim();
		const yr = parseInt(year, 10) || new Date().getFullYear();
		const pts = parseFloat(points) || 0;
		if (!cleanName && !cleanNum) return;
		const baseId = generateCalculatorCourseId(cleanNum || cleanName, yr, semester);
		const existingIds = new Set(allCourses.map((c) => c.id));
		let id = baseId;
		let suffix = 1;
		while (existingIds.has(id)) id = `${baseId}_${suffix++}`;

		const course: CalculatorCourse = {
			id,
			num: cleanNum,
			name: cleanName || cleanNum,
			points: pts,
			binary,
			grade: binary ? binaryGrade : parseFloat(grade) || 0,
			year: yr,
			semester,
			perm_ignored: false,
			selected: false,
		};
		await persistGrades([...allCourses, course]);
		setNum("");
		setName("");
		setShowAdd(false);
		notify("הקורס נוסף למחשבון", "ok");
	};

	const handleSaveEdit = async (course: CalculatorCourse) => {
		const parsed = parseFloat(editGrade);
		if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
			notify("יש להזין ציון בין 0 ל־100", "err");
			return;
		}
		await persistGrades(allCourses.map((c) => (c.id === course.id ? {...c, grade: parsed, binary: false} : c)));
		setEditingId(null);
		notify("הציון עודכן", "ok");
	};

	const handleTogglePermIgnore = async (course: CalculatorCourse, permIgnored: boolean) => {
		if (!permIgnored && tempIgnoredIds.has(course.id)) {
			setTempIgnoredIds((prev) => {
				const next = new Set(prev);
				next.delete(course.id);
				return next;
			});
			return;
		}
		await persistGrades(allCourses.map((c) => (c.id === course.id ? {...c, perm_ignored: permIgnored} : c)));
	};

	const handleDeleteCourse = async (courseId: string) => {
		await persistGrades(allCourses.filter((c) => c.id !== courseId));
		setTempIgnoredIds((prev) => {
			const next = new Set(prev);
			next.delete(courseId);
			return next;
		});
		notify("הקורס הוסר", "info");
	};

	const handlePullFromPortal = async () => {
		setPulling(true);
		try {
			const res = await sendBgMessage<GradesSyncResult>({
				mess_t: "TE_grades_sync_now",
				allowLoginTab: true,
				reason: "hub_gpa",
			});
			if (res?.ok) {
				notify(`נמשכו ${res.gradedCourses} ציונים (נוספו ${res.added}, עודכנו ${res.updated})`, "ok");
			} else {
				notify(translateGradesError(res?.error), "err");
			}
		} catch {
			notify("שגיאה בתקשורת עם רקע התוסף", "err");
		} finally {
			setPulling(false);
		}
	};

	const handleExportCsv = () => {
		const csv = coursesToCsv(includedCourses);
		const blob = new Blob([csv], {type: "text/csv;charset=utf-8"});
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = "technione-grades.csv";
		a.click();
		URL.revokeObjectURL(url);
		notify("קובץ CSV יוצא בהצלחה", "ok");
	};

	const handleImportFile = async (file: File | undefined) => {
		if (!file) return;
		try {
			let imported: CalculatorCourse[] = [];
			if (/\.csv$/i.test(file.name)) {
				imported = parseCsvGrades(await file.text());
			} else if (/\.pdf$/i.test(file.name)) {
				imported = await parseTranscriptPdf(file);
			} else {
				notify("נא לבחור קובץ CSV או PDF (תעודת ציונים בעברית)", "err");
				return;
			}
			if (imported.length === 0) {
				notify("לא נמצאו ציונים תקינים בקובץ", "err");
				return;
			}
			const existingKeys = new Set(allCourses.map((c) => c.id));
			const fresh = imported.filter((c) => !existingKeys.has(c.id));
			await persistGrades([...allCourses, ...fresh]);
			notify(`יובאו ${fresh.length} קורסים חדשים (${imported.length - fresh.length} כבר קיימים)`, "ok");
		} catch (err) {
			console.error("TechniOne: failed importing grades", err);
			notify("שגיאה בקריאת הקובץ", "err");
		}
	};

	const toggleSelect = (id: string) => {
		const next = new Set(effectiveSelected);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		setSelectedIds(next);
	};

	const allSelected = includedCourses.length > 0 && includedCourses.every((c) => effectiveSelected.has(c.id));

	return (
		<>
			<header class="view-header">
				<div>
					<h1 class="view-title">מחשבון ממוצע אקדמי</h1>
					<p class="view-subtitle">חישוב ממוצע משוקלל, נק"ז וייבוא ישיר מפורטל הציונים</p>
				</div>
				<div class="view-actions">
					<button
						type="button"
						class="btn btn-sm"
						disabled={pulling}
						onClick={() => void handlePullFromPortal()}
					>
						{pulling ? (
							<span class="spinner" style={{width: 13, height: 13}} />
						) : (
							<Icon name="refresh" size={14} />
						)}
						<span>משוך מהפורטל</span>
					</button>
					<button type="button" class="btn btn-sm" onClick={() => fileInputRef.current?.click()}>
						<Icon name="upload" size={14} />
						<span>ייבוא CSV / PDF</span>
					</button>
					<button
						type="button"
						class="btn btn-sm"
						disabled={includedCourses.length === 0}
						onClick={handleExportCsv}
					>
						<Icon name="download" size={14} />
						<span>ייצוא</span>
					</button>
					<button type="button" class="btn btn-primary btn-sm" onClick={() => setShowAdd(true)}>
						<Icon name="plus" size={14} />
						<span>הוסף קורס</span>
					</button>
					<input
						ref={fileInputRef}
						type="file"
						accept=".csv,.pdf,text/csv,application/pdf"
						hidden
						onChange={(e) => {
							const input = e.currentTarget as HTMLInputElement;
							void handleImportFile(input.files?.[0]);
							input.value = "";
						}}
					/>
				</div>
			</header>

			<section class="kpi-grid">
				<div class="kpi-card">
					<span class="kpi-label">ממוצע מחושב</span>
					<span class="kpi-value tnum">{stats.avg.toFixed(2)}</span>
					<span class="kpi-sub tnum">{includedCourses.length} קורסים משוקללים</span>
				</div>
				<div class="kpi-card">
					<span class="kpi-label">נק"ז עוברות</span>
					<span class="kpi-value tnum">{stats.passedPoints.toFixed(1)}</span>
					<span class="kpi-sub tnum">מתוך {stats.totalPoints.toFixed(1)} נק"ז</span>
				</div>
				<div class="kpi-card">
					<span class="kpi-label">אחוז הצלחה</span>
					<span class="kpi-value tnum">{stats.successRate.toFixed(1)}%</span>
					<span class="kpi-sub tnum">
						{selectedStats.count > 0
							? `מסומנים (${selectedStats.count}): ממוצע ${selectedStats.avg.toFixed(2)} · ${selectedStats.passedPoints.toFixed(1)} נק"ז`
							: "סמן קורסים לחישוב סמסטר"}
					</span>
				</div>
			</section>

			{includedCourses.length === 0 && ignoredCourses.length === 0 ? (
				<div class="card">
					<EmptyState
						icon="graduation"
						title="עדיין אין ציונים שמורים"
						description="משוך ציונים אוטומטית מפורטל הציונים, ייבא תדפיס PDF/CSV או הוסף קורס ידנית."
					/>
				</div>
			) : (
				<>
					<div class="table-wrap">
						<table class="data-table">
							<thead>
								<tr>
									<th style={{width: "34px"}}>
										<input
											type="checkbox"
											checked={allSelected}
											onChange={() =>
												setSelectedIds(
													allSelected ? new Set() : new Set(includedCourses.map((c) => c.id))
												)
											}
											aria-label="בחר הכל"
										/>
									</th>
									<th>מספר</th>
									<th>קורס</th>
									<th>נק"ז</th>
									<th>ציון</th>
									<th>סמסטר</th>
									<th>שנה</th>
									<th>פעולות</th>
								</tr>
							</thead>
							<tbody>
								{includedCourses.map((course) => {
									const failed = isCourseFailed(course);
									const isSelected = effectiveSelected.has(course.id);
									const isEditing = editingId === course.id;
									return (
										<tr
											key={course.id}
											class={`${failed ? "row-failed " : ""}${isSelected ? "row-selected" : ""}`}
										>
											<td>
												<input
													type="checkbox"
													checked={isSelected}
													onChange={() => toggleSelect(course.id)}
												/>
											</td>
											<td
												class="tnum mono"
												style={{fontSize: "12px", color: "var(--text-tertiary)"}}
											>
												{course.num}
											</td>
											<td style={{fontWeight: 500}}>{course.name}</td>
											<td class="tnum">{course.points}</td>
											<td class="tnum">
												{isEditing ? (
													<div
														style={{
															display: "inline-flex",
															gap: "4px",
															alignItems: "center",
														}}
													>
														<input
															type="number"
															class="input tnum"
															style={{
																width: "68px",
																minHeight: "26px",
																padding: "2px 6px",
															}}
															min="0"
															max="100"
															step="0.5"
															value={editGrade}
															onInput={(e) =>
																setEditGrade(
																	(e.currentTarget as HTMLInputElement).value
																)
															}
														/>
														<button
															type="button"
															class="btn btn-primary btn-xs"
															onClick={() => void handleSaveEdit(course)}
														>
															שמור
														</button>
														<button
															type="button"
															class="btn btn-ghost btn-xs"
															onClick={() => setEditingId(null)}
														>
															ביטול
														</button>
													</div>
												) : (
													<span style={{fontWeight: 600}}>{course.grade}</span>
												)}
											</td>
											<td>{course.semester}</td>
											<td class="tnum">{course.year}</td>
											<td>
												<div style={{display: "inline-flex", gap: "4px"}}>
													{!course.binary && !isEditing && (
														<button
															type="button"
															class="btn btn-ghost btn-xs"
															title="ערוך ציון"
															onClick={() => {
																setEditingId(course.id);
																setEditGrade(String(course.grade));
															}}
														>
															<Icon name="edit" size={12} />
														</button>
													)}
													<button
														type="button"
														class="btn btn-ghost btn-xs"
														title="התעלם זמנית"
														onClick={() =>
															setTempIgnoredIds((prev) => new Set(prev).add(course.id))
														}
													>
														התעלם
													</button>
													<button
														type="button"
														class="btn btn-ghost btn-xs"
														title="התעלם תמיד"
														onClick={() => void handleTogglePermIgnore(course, true)}
													>
														תמיד
													</button>
													<button
														type="button"
														class="btn btn-ghost btn-xs"
														title="מחק"
														onClick={() => void handleDeleteCourse(course.id)}
													>
														<Icon name="trash" size={12} />
													</button>
												</div>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>

					{ignoredCourses.length > 0 && (
						<section class="settings-stack">
							<h2 style={{margin: 0, fontSize: "15px", color: "var(--text-secondary)"}}>
								קורסים שהוחרגו מהממוצע ({ignoredCourses.length})
							</h2>
							<div class="table-wrap">
								<table class="data-table">
									<thead>
										<tr>
											<th>מספר</th>
											<th>קורס</th>
											<th>נק"ז</th>
											<th>ציון</th>
											<th>סמסטר</th>
											<th>מצב</th>
											<th>פעולות</th>
										</tr>
									</thead>
									<tbody>
										{ignoredCourses.map((course) => (
											<tr key={course.id}>
												<td
													class="tnum mono"
													style={{fontSize: "12px", color: "var(--text-tertiary)"}}
												>
													{course.num}
												</td>
												<td>{course.name}</td>
												<td class="tnum">{course.points}</td>
												<td class="tnum">{course.grade}</td>
												<td>
													{course.semester} {course.year}
												</td>
												<td>
													<span class="badge">
														{tempIgnoredIds.has(course.id) ? "זמני" : "קבוע"}
													</span>
												</td>
												<td>
													<div style={{display: "inline-flex", gap: "6px"}}>
														<button
															type="button"
															class="btn btn-xs"
															onClick={() => void handleTogglePermIgnore(course, false)}
														>
															שחזר
														</button>
														<button
															type="button"
															class="btn btn-danger btn-xs"
															onClick={() => void handleDeleteCourse(course.id)}
														>
															מחק
														</button>
													</div>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</section>
					)}

					<div style={{display: "flex", justifyContent: "flex-end"}}>
						{!confirmClear ? (
							<button type="button" class="btn btn-danger btn-sm" onClick={() => setConfirmClear(true)}>
								מחיקת כל הציונים
							</button>
						) : (
							<div style={{display: "inline-flex", alignItems: "center", gap: "8px"}}>
								<span style={{fontSize: "12px", color: "var(--danger-text)"}}>למחוק הכל לצמיתות?</span>
								<button
									type="button"
									class="btn btn-danger btn-sm"
									onClick={() => {
										void persistGrades([]);
										setTempIgnoredIds(new Set());
										setConfirmClear(false);
										notify("כל הציונים נמחקו", "info");
									}}
								>
									אישור מחיקה
								</button>
								<button type="button" class="btn btn-sm" onClick={() => setConfirmClear(false)}>
									ביטול
								</button>
							</div>
						)}
					</div>
				</>
			)}

			{showAdd && (
				<div class="modal-backdrop" onClick={() => setShowAdd(false)}>
					<form
						class="modal-card"
						onClick={(e) => e.stopPropagation()}
						onSubmit={(e) => void handleAddCourse(e)}
					>
						<div class="modal-header">
							<h2 class="modal-title">הוספת קורס ידנית</h2>
							<button type="button" class="icon-btn" onClick={() => setShowAdd(false)}>
								<Icon name="close" size={16} />
							</button>
						</div>

						<div class="form-grid-2">
							<div class="field">
								<label class="field-label" htmlFor="g-num">
									מספר קורס
								</label>
								<input
									id="g-num"
									class="input ltr tnum"
									maxLength={8}
									placeholder="01040031"
									value={num}
									onInput={(e) => setNum((e.currentTarget as HTMLInputElement).value)}
								/>
							</div>
							<div class="field">
								<label class="field-label" htmlFor="g-pts">
									נק"ז
								</label>
								<input
									id="g-pts"
									type="number"
									class="input tnum"
									min="0"
									max="240"
									step="0.5"
									value={points}
									onInput={(e) => setPoints((e.currentTarget as HTMLInputElement).value)}
								/>
							</div>
						</div>

						<div class="field">
							<label class="field-label" htmlFor="g-name">
								שם הקורס
							</label>
							<input
								id="g-name"
								class="input"
								required
								placeholder="אינפי 1מ'"
								value={name}
								onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
							/>
						</div>

						<div class="form-grid-2">
							<div class="field">
								<label class="field-label" htmlFor="g-year">
									שנה
								</label>
								<input
									id="g-year"
									type="number"
									class="input tnum"
									value={year}
									onInput={(e) => setYear((e.currentTarget as HTMLInputElement).value)}
								/>
							</div>
							<div class="field">
								<label class="field-label" htmlFor="g-sem">
									סמסטר
								</label>
								<select
									id="g-sem"
									class="select"
									value={semester}
									onChange={(e) =>
										setSemester((e.currentTarget as HTMLSelectElement).value as Semester)
									}
								>
									<option value="חורף">חורף</option>
									<option value="אביב">אביב</option>
									<option value="קיץ">קיץ</option>
								</select>
							</div>
						</div>

						<div class="field">
							<label
								style={{display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer"}}
							>
								<input
									type="checkbox"
									checked={binary}
									onChange={(e) => setBinary((e.currentTarget as HTMLInputElement).checked)}
								/>
								<span>ציון בינארי (עובר/נכשל)</span>
							</label>
							{binary ? (
								<select
									class="select"
									value={binaryGrade}
									onChange={(e) => setBinaryGrade((e.currentTarget as HTMLSelectElement).value)}
								>
									<option value="עובר">עובר</option>
									<option value="נכשל">נכשל</option>
									<option value="פטור עם ניקוד">פטור עם ניקוד</option>
									<option value="פטור ללא ניקוד">פטור ללא ניקוד</option>
								</select>
							) : (
								<input
									type="number"
									class="input tnum"
									min="0"
									max="100"
									step="0.5"
									value={grade}
									onInput={(e) => setGrade((e.currentTarget as HTMLInputElement).value)}
								/>
							)}
						</div>

						<div style={{display: "flex", justifyContent: "flex-end", gap: "8px"}}>
							<button type="button" class="btn" onClick={() => setShowAdd(false)}>
								ביטול
							</button>
							<button type="submit" class="btn btn-primary">
								הוספה
							</button>
						</div>
					</form>
				</div>
			)}
		</>
	);
}
