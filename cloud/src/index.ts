import {
	buildCourseNameLookup,
	extractCourseDigits,
	formatResolvedCourseName,
	isNumericCourseName,
	lookupCourseName,
	parseUnresolvedCourseLabel,
	resolveCourseNamesFromSap,
	type CourseNameLookupInput,
} from "./courses";
import {mapExamRow, syncCourseExams} from "./exams";
import {storeMoodleFeed, syncMoodleFromCloud} from "./feeds";
import {
	buildScheduleDashboardPayload,
	loadScheduleDashboard,
	parseSchedulePrefsRow,
	searchScheduleCatalog,
	syncCourseSchedules,
} from "./schedule";
import {
	getNotificationPrefs,
	getVapidConfig,
	handleScheduledDeadlines,
	isVapidConfigured,
	mapPrefsRow,
	notifyNewAssignments,
	sendPushToAll,
} from "./push";
import type {
	AssignmentRow,
	CalculatorCourse,
	CloudFeedRow,
	CourseItem,
	CourseScheduleRow,
	CourseTermRow,
	Env,
	ExamRow,
	ExamSyncMetaRow,
	ExamSyncSummary,
	GradeRow,
	GradesSyncRequestSummary,
	HWSystem,
	IncomingAssignment,
	NotificationPrefsRow,
	PendingActionKind,
	PendingActionRow,
	RemoteCommandItem,
	RemoteCommandRow,
	SchedulePrefsRow,
	ScheduleSyncMetaRow,
	SyncLogRow,
} from "./types";
import {
	ALLOWED_SYSTEMS,
	readJsonBodyWithLimit,
	readOptionalJsonBodyWithLimit,
	ValidationError,
	validateAckPayload,
	validateActionPayload,
	validateCloudSyncPayload,
	validateCommandCompletePayload,
	validatePushPrefsPayload,
	validatePushTestPayload,
	validateSchedulePrefsPayload,
	validateSubscribePayload,
	validateSyncPayload,
	validateUnsubscribePayload,
} from "./validation";

const SESSION_COOKIE_NAME = "tpp_session";
const SESSION_MAX_AGE_SEC = 31536000; // 1 year

const CORS_HEADERS: Record<string, string> = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Authorization, Content-Type",
	"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
	"Access-Control-Max-Age": "86400",
};

const API_HEADERS: Record<string, string> = {
	...CORS_HEADERS,
	"Cache-Control": "no-store",
	"Content-Type": "application/json; charset=utf-8",
};

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: extraHeaders ? {...API_HEADERS, ...extraHeaders} : API_HEADERS,
	});
}

function errorResponse(message: string, status = 400): Response {
	return jsonResponse({ok: false, error: message}, status);
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function computeSessionToken(syncToken: string): Promise<string> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(syncToken),
		{name: "HMAC", hash: "SHA-256"},
		false,
		["sign"]
	);
	const sig = await crypto.subtle.sign("HMAC", key, encoder.encode("tpp-session-cookie-v1"));
	return toBase64Url(new Uint8Array(sig));
}

function parseCookie(cookieHeader: string | null, name: string): string | null {
	if (!cookieHeader) return null;
	const parts = cookieHeader.split(";");
	for (const part of parts) {
		const eqIdx = part.indexOf("=");
		if (eqIdx === -1) continue;
		const key = part.slice(0, eqIdx).trim();
		if (key === name) {
			const rawVal = part.slice(eqIdx + 1).trim();
			try {
				return decodeURIComponent(rawVal);
			} catch {
				return rawVal;
			}
		}
	}
	return null;
}

function buildSessionCookieHeader(value: string, maxAge: number, isHttps: boolean): string {
	const parts = [
		`${SESSION_COOKIE_NAME}=${value}`,
		"Path=/",
		`Max-Age=${maxAge}`,
		"HttpOnly",
		"SameSite=Strict",
	];
	if (isHttps) parts.push("Secure");
	return parts.join("; ");
}

async function constantTimeTokenMatch(provided: string, expected: string): Promise<boolean> {
	const encoder = new TextEncoder();
	const [hashA, hashB] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(provided)),
		crypto.subtle.digest("SHA-256", encoder.encode(expected)),
	]);
	const bytesA = new Uint8Array(hashA);
	const bytesB = new Uint8Array(hashB);
	let diff = 0;
	for (let i = 0; i < bytesA.length; i++) {
		diff |= bytesA[i] ^ bytesB[i];
	}
	return diff === 0;
}

type AuthCheckResult =
	| {ok: true; method: "bearer" | "cookie"}
	| {ok: false; status: 401 | 403; error: string};

async function isAuthorized(request: Request, env: Env, url: URL): Promise<AuthCheckResult> {
	const expected = env.SYNC_TOKEN;
	if (typeof expected !== "string" || expected.length === 0) {
		return {ok: false, status: 401, error: "unauthorized"};
	}

	const authHeader = request.headers.get("Authorization");
	if (authHeader !== null) {
		const match = /^Bearer\s+(.+)$/i.exec(authHeader);
		if (!match) return {ok: false, status: 401, error: "unauthorized"};
		const provided = match[1].trim();
		if (provided.length === 0) return {ok: false, status: 401, error: "unauthorized"};
		const valid = await constantTimeTokenMatch(provided, expected);
		return valid ? {ok: true, method: "bearer"} : {ok: false, status: 401, error: "unauthorized"};
	}

	const cookieVal = parseCookie(request.headers.get("Cookie"), SESSION_COOKIE_NAME);
	if (!cookieVal) {
		return {ok: false, status: 401, error: "unauthorized"};
	}

	const expectedCookie = await computeSessionToken(expected);
	const cookieValid = await constantTimeTokenMatch(cookieVal, expectedCookie);
	if (!cookieValid) {
		return {ok: false, status: 401, error: "unauthorized"};
	}

	// CSRF protection for cookie-authenticated state-changing requests
	if (request.method === "POST") {
		const origin = request.headers.get("Origin");
		if (origin !== url.origin) {
			return {ok: false, status: 403, error: "forbidden_origin"};
		}
	}

	return {ok: true, method: "cookie"};
}

function mapAssignmentRow(row: AssignmentRow) {
	return {
		uid: row.uid,
		sys: row.sys,
		eventId: row.event_id,
		title: row.title,
		description: row.description,
		course: row.course,
		courseNum: row.course_num,
		dueAt: row.due_at,
		done: Boolean(row.done),
		pinned: Boolean(row.pinned),
		url: row.url,
		firstSeen: row.first_seen,
		updatedAt: row.updated_at,
	};
}

function mapGradeRow(row: GradeRow): CalculatorCourse {
	const isBinary = Boolean(row.is_binary);
	return {
		id: row.id,
		num: row.num,
		name: row.name,
		points: row.points,
		binary: isBinary,
		grade: isBinary ? row.grade : Number(row.grade),
		year: row.year,
		semester: row.semester,
		perm_ignored: Boolean(row.perm_ignored),
		selected: Boolean(row.selected),
	};
}

function mapGradesSyncSummary(row: RemoteCommandRow | null | undefined): GradesSyncRequestSummary | null {
	if (!row) return null;
	let result: GradesSyncRequestSummary["result"] = null;
	if (row.result_json) {
		try {
			const parsed = JSON.parse(row.result_json);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				result = parsed as GradesSyncRequestSummary["result"];
			}
		} catch {
			result = null;
		}
	}
	return {
		requestedAt: row.requested_at,
		status: row.status,
		completedAt: row.completed_at ?? null,
		result,
	};
}

function mapExamSyncSummary(row: ExamSyncMetaRow | null | undefined): ExamSyncSummary {
	return {
		lastRunAt: row?.last_run_at ?? null,
		lastOk: row?.last_ok !== null && row?.last_ok !== undefined ? Boolean(row.last_ok) : null,
		lastSource: row?.last_source ?? null,
		lastError: row?.last_error ?? null,
		lastCount: row?.last_count ?? null,
		peryr: row?.peryr ?? null,
		perid: row?.perid ?? null,
	};
}

async function handleSync(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const rawBody = await readJsonBodyWithLimit(request);
	const payload = validateSyncPayload(rawBody);

	// Pre-read existing UIDs, max updated_at, course/grade names, and push eligibility atomically before sync writes
	const preRead = await env.DB.batch([
		env.DB.prepare("SELECT COALESCE(MAX(updated_at), 0) AS max_ts FROM assignments"),
		env.DB.prepare("SELECT uid FROM assignments"),
		env.DB.prepare("SELECT notify_new FROM notification_prefs WHERE id = 1"),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions"),
		env.DB.prepare("SELECT num, name FROM courses"),
		env.DB.prepare("SELECT num, name FROM grades"),
	]);

	const maxTs = Number((preRead[0].results?.[0] as {max_ts: number} | undefined)?.max_ts ?? 0);
	const existingUids = new Set(((preRead[1].results ?? []) as Array<{uid: string}>).map((r) => r.uid));
	const notifyNewEnabled = Boolean((preRead[2].results?.[0] as {notify_new: number} | undefined)?.notify_new ?? 1);
	const pushSubCount = Number((preRead[3].results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);
	const existingCourseRows = (preRead[4].results ?? []) as CourseItem[];
	const existingGradeCourseRows = (preRead[5].results ?? []) as CourseItem[];

	const validPayloadCourses = payload.courses.filter((c) => c.num && c.name && !isNumericCourseName(c.name));
	const effectiveGradeSources =
		payload.grades !== undefined
			? payload.grades.map((g) => ({num: g.num, name: g.name}))
			: existingGradeCourseRows;
	let coursesLookup = buildCourseNameLookup(validPayloadCourses, existingCourseRows, effectiveGradeSources);

	const missingRequests = new Map<string, CourseNameLookupInput>();
	const queueMissing = (num: string | null | undefined) => {
		const digits = extractCourseDigits(num);
		if (!digits || lookupCourseName(digits, coursesLookup) || missingRequests.has(digits)) return;
		missingRequests.set(digits, {num: digits});
	};
	for (const item of payload.assignments) {
		const parsed = parseUnresolvedCourseLabel(item.course);
		if (!item.course || parsed.unresolved) {
			queueMissing(item.courseNum ?? parsed.num);
		}
	}
	if (payload.grades !== undefined) {
		for (const g of payload.grades) {
			if (isNumericCourseName(g.name)) queueMissing(g.num);
		}
	}

	const newlyResolvedCourses: CourseItem[] = [];
	if (missingRequests.size > 0) {
		const sapResolved = await resolveCourseNamesFromSap(Array.from(missingRequests.values()));
		if (Object.keys(sapResolved).length > 0) {
			for (const [num, name] of Object.entries(sapResolved)) {
				if (num && name && !isNumericCourseName(name)) {
					newlyResolvedCourses.push({num, name});
				}
			}
			coursesLookup = buildCourseNameLookup(
				validPayloadCourses,
				sapResolved,
				existingCourseRows,
				effectiveGradeSources
			);
		}
	}

	// Ensure syncedAt is strictly greater than any existing updated_at for fallback range deletes
	const syncedAt = Math.max(Date.now(), maxTs + 1);

	const stmts: D1PreparedStatement[] = [];
	const okSystems = new Set<HWSystem>();
	for (const sys of ALLOWED_SYSTEMS as ReadonlySet<HWSystem>) {
		if (payload.sources[sys]?.ok === true) {
			okSystems.add(sys);
		}
	}

	const uidsBySys = new Map<HWSystem, string[]>();
	for (const sys of okSystems) {
		uidsBySys.set(sys, []);
	}

	const upsertAssignmentSql = `
		INSERT INTO assignments (
			uid, sys, event_id, title, description, course, course_num,
			due_at, done, pinned, url, first_seen, updated_at
		) VALUES (
			?1, ?2, ?3, ?4, ?5, ?6, ?7,
			?8,
			COALESCE((SELECT CASE action WHEN 'done' THEN 1 WHEN 'undone' THEN 0 END FROM pending_actions WHERE uid = ?1 AND kind = 'done' ORDER BY id DESC LIMIT 1), ?9),
			COALESCE((SELECT CASE action WHEN 'pin' THEN 1 WHEN 'unpin' THEN 0 END FROM pending_actions WHERE uid = ?1 AND kind = 'pin' ORDER BY id DESC LIMIT 1), ?10),
			?11, ?12, ?12
		)
		ON CONFLICT(uid) DO UPDATE SET
			sys = excluded.sys,
			event_id = excluded.event_id,
			title = excluded.title,
			description = excluded.description,
			course = excluded.course,
			course_num = excluded.course_num,
			due_at = excluded.due_at,
			done = COALESCE((SELECT CASE action WHEN 'done' THEN 1 WHEN 'undone' THEN 0 END FROM pending_actions WHERE uid = excluded.uid AND kind = 'done' ORDER BY id DESC LIMIT 1), excluded.done),
			pinned = COALESCE((SELECT CASE action WHEN 'pin' THEN 1 WHEN 'unpin' THEN 0 END FROM pending_actions WHERE uid = excluded.uid AND kind = 'pin' ORDER BY id DESC LIMIT 1), excluded.pinned),
			url = excluded.url,
			updated_at = excluded.updated_at
	`;

	let syncedAssignmentsCount = 0;
	const newOpenCandidates: IncomingAssignment[] = [];
	const canNotifyNew = existingUids.size > 0 && notifyNewEnabled && pushSubCount > 0 && isVapidConfigured(env);

	for (const item of payload.assignments) {
		if (!okSystems.has(item.sys)) {
			// Sources with ok:false or absent leave existing rows untouched
			continue;
		}
		const parsedLabel = parseUnresolvedCourseLabel(item.course);
		const resolvedCourseNum = item.courseNum ?? parsedLabel.num;
		const resolvedCourse =
			!item.course || parsedLabel.unresolved
				? formatResolvedCourseName(item.course, resolvedCourseNum, coursesLookup)
				: item.course;
		item.courseNum = resolvedCourseNum;
		item.course = resolvedCourse;

		syncedAssignmentsCount++;
		uidsBySys.get(item.sys)!.push(item.uid);

		if (
			canNotifyNew &&
			!item.done &&
			!existingUids.has(item.uid) &&
			(item.dueAt === null || item.dueAt > syncedAt)
		) {
			newOpenCandidates.push(item);
		}

		stmts.push(
			env.DB.prepare(upsertAssignmentSql).bind(
				item.uid,
				item.sys,
				item.eventId,
				item.title,
				item.description,
				item.course,
				item.courseNum,
				item.dueAt,
				item.done ? 1 : 0,
				item.pinned ? 1 : 0,
				item.url,
				syncedAt
			)
		);
	}

	// Delete rows of ok:true sources missing from payload (respect D1 100-param limit).
	// Preserve pinned and overdue assignments for external feeds whose rolling windows drop past items.
	for (const [sys, uids] of uidsBySys.entries()) {
		const preserveClause = sys !== "ua" ? " AND pinned = 0 AND (due_at IS NULL OR due_at >= ?)" : "";
		const preserveParams = sys !== "ua" ? [syncedAt] : [];
		if (uids.length === 0) {
			stmts.push(
				env.DB.prepare(`DELETE FROM assignments WHERE sys = ?${preserveClause}`).bind(sys, ...preserveParams)
			);
		} else if (uids.length <= 80) {
			const placeholders = uids.map(() => "?").join(",");
			stmts.push(
				env.DB.prepare(
					`DELETE FROM assignments WHERE sys = ?${preserveClause} AND uid NOT IN (${placeholders})`
				).bind(sys, ...preserveParams, ...uids)
			);
		} else {
			stmts.push(
				env.DB.prepare(`DELETE FROM assignments WHERE sys = ?${preserveClause} AND updated_at < ?`).bind(
					sys,
					...preserveParams,
					syncedAt
				)
			);
		}
	}

	const upsertCourseSql = `
		INSERT INTO courses (num, name, updated_at) VALUES (?, ?, ?)
		ON CONFLICT(num) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
	`;
	const coursesToUpsert = new Map<string, string>();
	for (const course of validPayloadCourses) {
		coursesToUpsert.set(course.num, course.name);
	}
	for (const course of newlyResolvedCourses) {
		if (!coursesToUpsert.has(course.num)) {
			coursesToUpsert.set(course.num, course.name);
		}
	}
	for (const course of existingCourseRows) {
		if (isNumericCourseName(course.name) && !coursesToUpsert.has(course.num)) {
			const resolved = lookupCourseName(course.num, coursesLookup);
			if (resolved) coursesToUpsert.set(course.num, resolved);
		}
	}
	for (const [num, name] of coursesToUpsert.entries()) {
		stmts.push(env.DB.prepare(upsertCourseSql).bind(num, name, syncedAt));
	}

	if (payload.grades !== undefined) {
		stmts.push(env.DB.prepare("DELETE FROM grades"));
		// 11 columns per row -> batch 8 rows per INSERT (88 params < 100 D1 param limit)
		const chunkSize = 8;
		for (let i = 0; i < payload.grades.length; i += chunkSize) {
			const chunk = payload.grades.slice(i, i + chunkSize);
			const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(",");
			const params: unknown[] = [];
			for (let j = 0; j < chunk.length; j++) {
				const g = chunk[j];
				const gradeName = isNumericCourseName(g.name)
					? (lookupCourseName(g.num, coursesLookup) ?? g.name)
					: g.name;
				params.push(
					g.id,
					g.num,
					gradeName,
					g.points,
					g.binary ? 1 : 0,
					String(g.grade),
					g.year,
					g.semester,
					g.perm_ignored ? 1 : 0,
					g.selected ? 1 : 0,
					i + j
				);
			}
			stmts.push(
				env.DB.prepare(
					`INSERT INTO grades (id, num, name, points, is_binary, grade, year, semester, perm_ignored, selected, sort_order) VALUES ${placeholders}`
				).bind(...params)
			);
		}
	}

	const logCounts = {
		assignments: syncedAssignmentsCount,
		courses: payload.courses.length,
		grades: payload.grades !== undefined ? payload.grades.length : null,
	};
	stmts.push(
		env.DB.prepare(
			"INSERT INTO sync_log (synced_at, client_json, sources_json, counts_json) VALUES (?, ?, ?, ?)"
		).bind(syncedAt, JSON.stringify(payload.client), JSON.stringify(payload.sources), JSON.stringify(logCounts))
	);
	stmts.push(
		env.DB.prepare("DELETE FROM sync_log WHERE id NOT IN (SELECT id FROM sync_log ORDER BY id DESC LIMIT 200)")
	);

	// Read post-sync counts and pending actions atomically in the same batch
	const assignCountIdx = stmts.length;
	stmts.push(env.DB.prepare("SELECT COUNT(*) AS cnt FROM assignments"));
	const gradeCountIdx = stmts.length;
	stmts.push(env.DB.prepare("SELECT COUNT(*) AS cnt FROM grades"));
	const courseCountIdx = stmts.length;
	stmts.push(env.DB.prepare("SELECT COUNT(*) AS cnt FROM courses"));
	const pendingIdx = stmts.length;
	stmts.push(env.DB.prepare("SELECT id, uid, action, created_at FROM pending_actions ORDER BY id ASC"));
	const remoteCommandsIdx = stmts.length;
	stmts.push(
		env.DB.prepare("SELECT command, requested_at FROM remote_commands WHERE status = 'pending' ORDER BY requested_at ASC")
	);

	const results = await env.DB.batch(stmts);
	const assignmentsCount = Number((results[assignCountIdx].results[0] as {cnt: number} | undefined)?.cnt ?? 0);
	const gradesCount = Number((results[gradeCountIdx].results[0] as {cnt: number} | undefined)?.cnt ?? 0);
	const coursesCount = Number((results[courseCountIdx].results[0] as {cnt: number} | undefined)?.cnt ?? 0);
	const pendingRows = (results[pendingIdx].results ?? []) as PendingActionRow[];
	const remoteCommandRows = (results[remoteCommandsIdx].results ?? []) as Array<
		Pick<RemoteCommandRow, "command" | "requested_at">
	>;
	const remoteCommands: RemoteCommandItem[] = remoteCommandRows.map((c) => ({
		command: c.command,
		requestedAt: c.requested_at,
	}));

	if (payload.feeds && Object.prototype.hasOwnProperty.call(payload.feeds, "moodle") && payload.feeds.moodle !== undefined) {
		await storeMoodleFeed(env, payload.feeds.moodle);
	}

	if (newOpenCandidates.length > 0) {
		ctx.waitUntil(
			notifyNewAssignments(env, newOpenCandidates, syncedAt).catch((err) => {
				console.error("Push notify new assignments error:", err);
			})
		);
	}

	ctx.waitUntil(
		syncCourseExams(env).catch((err) => {
			console.error("Post-sync exams refresh error:", err);
		})
	);
	ctx.waitUntil(
		syncCourseSchedules(env).catch((err) => {
			console.error("Post-sync schedule refresh error:", err);
		})
	);

	return jsonResponse({
		ok: true,
		syncedAt,
		counts: {
			assignments: assignmentsCount,
			grades: gradesCount,
			courses: coursesCount,
		},
		pendingActions: pendingRows.map((p) => ({
			id: p.id,
			uid: p.uid,
			action: p.action,
			createdAt: p.created_at,
		})),
		remoteCommands,
	});
}

async function handleActionsAck(request: Request, env: Env): Promise<Response> {
	const rawBody = await readJsonBodyWithLimit(request);
	const ids = validateAckPayload(rawBody);
	if (ids.length === 0) {
		return jsonResponse({ok: true, deleted: 0});
	}

	const stmts: D1PreparedStatement[] = [];
	const chunkSize = 90;
	for (let i = 0; i < ids.length; i += chunkSize) {
		const chunk = ids.slice(i, i + chunkSize);
		const placeholders = chunk.map(() => "?").join(",");
		stmts.push(env.DB.prepare(`DELETE FROM pending_actions WHERE id IN (${placeholders})`).bind(...chunk));
	}

	const results = await env.DB.batch(stmts);
	let deleted = 0;
	for (const res of results) {
		deleted += res.meta.changes ?? 0;
	}
	return jsonResponse({ok: true, deleted});
}

async function handleDashboard(env: Env, ctx: ExecutionContext): Promise<Response> {
	const results = await env.DB.batch([
		env.DB.prepare(
			"SELECT uid, sys, event_id, title, description, course, course_num, due_at, done, pinned, url, first_seen, updated_at FROM assignments ORDER BY due_at IS NULL ASC, due_at ASC, title ASC"
		),
		env.DB.prepare("SELECT num, name FROM courses ORDER BY num ASC"),
		env.DB.prepare(
			"SELECT id, num, name, points, is_binary, grade, year, semester, perm_ignored, selected FROM grades ORDER BY sort_order ASC, year DESC"
		),
		env.DB.prepare("SELECT synced_at, client_json, sources_json FROM sync_log ORDER BY id DESC LIMIT 1"),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM pending_actions"),
		env.DB.prepare(
			"SELECT source, enabled, last_run_at, last_ok, last_error, last_count FROM cloud_feeds WHERE source = 'moodle'"
		),
		env.DB.prepare(
			"SELECT command, requested_at, status, completed_at, result_json FROM remote_commands WHERE command = 'sync_grades'"
		),
		env.DB.prepare(
			"SELECT uid, course_num, course_name, peryr, perid, kind, label, exam_date, start_time, end_time, exam_at, notes, url, updated_at FROM exams ORDER BY exam_date ASC, exam_at ASC, course_num ASC"
		),
		env.DB.prepare(
			"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid FROM exam_sync_meta WHERE id = 1"
		),
		env.DB.prepare(
			"SELECT course_num, peryr, perid, course_name, points, faculty, notes, schedule_json, raw_meta_json, updated_at FROM course_schedules ORDER BY course_num ASC"
		),
		env.DB.prepare(
			"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid, semester_start, semester_end, days_off_json FROM schedule_sync_meta WHERE id = 1"
		),
		env.DB.prepare(
			"SELECT id, selected_groups_json, hidden_courses_json, manual_courses_json, updated_at FROM schedule_prefs WHERE id = 1"
		),
		env.DB.prepare("SELECT course_num, peryr, perid, source, last_seen_at FROM course_terms"),
	]);

	const assignmentRows = (results[0].results ?? []) as AssignmentRow[];
	const courseRows = (results[1].results ?? []) as CourseItem[];
	const gradeRows = (results[2].results ?? []) as GradeRow[];
	const syncLogRow = (results[3].results?.[0] as SyncLogRow | undefined) ?? null;
	const pendingCount = Number((results[4].results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);
	const feedRow = (results[5].results?.[0] as Pick<
		CloudFeedRow,
		"source" | "enabled" | "last_run_at" | "last_ok" | "last_error" | "last_count"
	> | undefined) ?? null;
	const gradesCmdRow = (results[6].results?.[0] as RemoteCommandRow | undefined) ?? null;
	let examRows = (results[7].results ?? []) as ExamRow[];
	let examMetaRow = (results[8].results?.[0] as ExamSyncMetaRow | undefined) ?? null;
	let scheduleRows = (results[9].results ?? []) as CourseScheduleRow[];
	let scheduleMetaRow = (results[10].results?.[0] as ScheduleSyncMetaRow | undefined) ?? null;
	const schedulePrefsRow = (results[11].results?.[0] as SchedulePrefsRow | undefined) ?? null;
	const courseTermRows = (results[12].results ?? []) as CourseTermRow[];

	// Heal any numeric-only or missing course names in assignments, courses, and grades via SAP OData
	let coursesLookup = buildCourseNameLookup(
		courseRows,
		gradeRows.map((g) => ({num: g.num, name: g.name}))
	);
	const missingRequests = new Map<string, CourseNameLookupInput>();
	const queueMissing = (num: string | null | undefined) => {
		const digits = extractCourseDigits(num);
		if (!digits || lookupCourseName(digits, coursesLookup) || missingRequests.has(digits)) return;
		missingRequests.set(digits, {num: digits});
	};
	for (const row of assignmentRows) {
		const parsed = parseUnresolvedCourseLabel(row.course);
		if (!row.course || parsed.unresolved) {
			queueMissing(row.course_num ?? parsed.num);
		}
	}
	for (const c of courseRows) {
		if (isNumericCourseName(c.name)) queueMissing(c.num);
	}
	for (const g of gradeRows) {
		if (isNumericCourseName(g.name)) queueMissing(g.num);
	}

	const repairStmts: D1PreparedStatement[] = [];
	const now = Date.now();
	const upsertCourseSql = `
		INSERT INTO courses (num, name, updated_at) VALUES (?, ?, ?)
		ON CONFLICT(num) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
	`;
	const existingCourseByNum = new Map(courseRows.map((c) => [c.num, c]));

	if (missingRequests.size > 0) {
		const sapResolved = await resolveCourseNamesFromSap(Array.from(missingRequests.values()));
		if (Object.keys(sapResolved).length > 0) {
			coursesLookup = buildCourseNameLookup(
				courseRows,
				sapResolved,
				gradeRows.map((g) => ({num: g.num, name: g.name}))
			);
			for (const [num, name] of Object.entries(sapResolved)) {
				if (!num || !name || isNumericCourseName(name)) continue;
				const existingCourse = existingCourseByNum.get(num);
				if (!existingCourse || existingCourse.name !== name) {
					repairStmts.push(env.DB.prepare(upsertCourseSql).bind(num, name, now));
					if (existingCourse) existingCourse.name = name;
					else {
						const added: CourseItem = {num, name};
						courseRows.push(added);
						existingCourseByNum.set(num, added);
					}
				}
			}
		}
	}

	const sanitizedCourses: CourseItem[] = [];
	for (const c of courseRows) {
		if (isNumericCourseName(c.name)) {
			const resolved = lookupCourseName(c.num, coursesLookup);
			if (resolved) {
				repairStmts.push(env.DB.prepare(upsertCourseSql).bind(c.num, resolved, now));
				sanitizedCourses.push({num: c.num, name: resolved});
			}
		} else {
			sanitizedCourses.push(c);
		}
	}

	for (const row of assignmentRows) {
		const parsed = parseUnresolvedCourseLabel(row.course);
		const nextNum = row.course_num ?? parsed.num;
		const nextCourse =
			!row.course || parsed.unresolved
				? formatResolvedCourseName(row.course, nextNum, coursesLookup)
				: row.course;
		if (nextCourse !== row.course || nextNum !== row.course_num) {
			row.course = nextCourse;
			row.course_num = nextNum;
			repairStmts.push(
				env.DB.prepare("UPDATE assignments SET course = ?, course_num = ? WHERE uid = ?").bind(
					nextCourse,
					nextNum,
					row.uid
				)
			);
		}
	}

	for (const g of gradeRows) {
		if (isNumericCourseName(g.name)) {
			const resolved = lookupCourseName(g.num, coursesLookup);
			if (resolved && resolved !== g.name) {
				g.name = resolved;
				repairStmts.push(env.DB.prepare("UPDATE grades SET name = ? WHERE id = ?").bind(resolved, g.id));
			}
		}
	}

	if (repairStmts.length > 0) {
		try {
			await env.DB.batch(repairStmts);
		} catch (err) {
			console.error("Failed persisting repaired course names:", err);
		}
	}

	const hasEncryptionKey = Boolean(env.FEED_ENCRYPTION_KEY?.trim());
	const cloudSync = {
		moodleConfigured: Boolean(feedRow && feedRow.enabled && hasEncryptionKey),
		lastRunAt: feedRow?.last_run_at ?? null,
		lastOk: feedRow?.last_ok !== null && feedRow?.last_ok !== undefined ? Boolean(feedRow.last_ok) : null,
		lastError: feedRow?.last_error ?? null,
		lastCount: feedRow?.last_count ?? null,
	};

	if (examMetaRow?.last_run_at === null || examMetaRow?.last_run_at === undefined) {
		try {
			await syncCourseExams(env);
			const refreshed = await env.DB.batch([
				env.DB.prepare(
					"SELECT uid, course_num, course_name, peryr, perid, kind, label, exam_date, start_time, end_time, exam_at, notes, url, updated_at FROM exams ORDER BY exam_date ASC, exam_at ASC, course_num ASC"
				),
				env.DB.prepare(
					"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid FROM exam_sync_meta WHERE id = 1"
				),
			]);
			examRows = (refreshed[0].results ?? []) as ExamRow[];
			examMetaRow = (refreshed[1].results?.[0] as ExamSyncMetaRow | undefined) ?? null;
		} catch (err) {
			console.error("Initial exam sync failed:", err);
		}
	} else {
		ctx.waitUntil(
			syncCourseExams(env).catch((err) => {
				console.error("Background exam sync failed:", err);
			})
		);
	}

	if (scheduleMetaRow?.last_run_at === null || scheduleMetaRow?.last_run_at === undefined) {
		try {
			await syncCourseSchedules(env);
			const refreshedSched = await env.DB.batch([
				env.DB.prepare(
					"SELECT course_num, peryr, perid, course_name, points, faculty, notes, schedule_json, raw_meta_json, updated_at FROM course_schedules ORDER BY course_num ASC"
				),
				env.DB.prepare(
					"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid, semester_start, semester_end, days_off_json FROM schedule_sync_meta WHERE id = 1"
				),
			]);
			scheduleRows = (refreshedSched[0].results ?? []) as CourseScheduleRow[];
			scheduleMetaRow = (refreshedSched[1].results?.[0] as ScheduleSyncMetaRow | undefined) ?? null;
		} catch (err) {
			console.error("Initial schedule sync failed:", err);
		}
	} else {
		ctx.waitUntil(
			syncCourseSchedules(env).catch((err) => {
				console.error("Background schedule sync failed:", err);
			})
		);
	}

	const schedule = buildScheduleDashboardPayload({
		scheduleRows,
		metaRow: scheduleMetaRow,
		prefsRow: schedulePrefsRow,
		courseRows: sanitizedCourses,
		assignmentRows: assignmentRows.map((a) => ({course_num: a.course_num, due_at: a.due_at})),
		courseTermRows,
		gradeRows,
	});

	return jsonResponse({
		ok: true,
		serverTime: Date.now(),
		assignments: assignmentRows.map(mapAssignmentRow),
		courses: sanitizedCourses.sort((a, b) => a.num.localeCompare(b.num)),
		grades: gradeRows.map(mapGradeRow),
		exams: examRows.map(mapExamRow),
		examSync: mapExamSyncSummary(examMetaRow),
		schedule,
		lastSync: syncLogRow
			? {
					at: syncLogRow.synced_at,
					client: JSON.parse(syncLogRow.client_json),
					sources: JSON.parse(syncLogRow.sources_json),
				}
			: null,
		pendingActionCount: pendingCount,
		cloudSync,
		gradesSyncRequest: mapGradesSyncSummary(gradesCmdRow),
	});
}

async function handleExamsRefresh(request: Request, env: Env): Promise<Response> {
	const rawBody = await readOptionalJsonBodyWithLimit(request);
	const {force} = validateCloudSyncPayload(rawBody);
	const syncResult = await syncCourseExams(env, {force});
	const refreshed = await env.DB.batch([
		env.DB.prepare(
			"SELECT uid, course_num, course_name, peryr, perid, kind, label, exam_date, start_time, end_time, exam_at, notes, url, updated_at FROM exams ORDER BY exam_date ASC, exam_at ASC, course_num ASC"
		),
		env.DB.prepare(
			"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid FROM exam_sync_meta WHERE id = 1"
		),
		env.DB.prepare(
			"SELECT course_num, peryr, perid, course_name, points, faculty, notes, schedule_json, raw_meta_json, updated_at FROM course_schedules ORDER BY course_num ASC"
		),
		env.DB.prepare(
			"SELECT id, last_run_at, last_ok, last_source, last_error, last_count, course_sig, peryr, perid, semester_start, semester_end, days_off_json FROM schedule_sync_meta WHERE id = 1"
		),
		env.DB.prepare(
			"SELECT id, selected_groups_json, hidden_courses_json, manual_courses_json, updated_at FROM schedule_prefs WHERE id = 1"
		),
		env.DB.prepare("SELECT course_num, peryr, perid, source, last_seen_at FROM course_terms"),
	]);
	const examRows = (refreshed[0].results ?? []) as ExamRow[];
	const examMetaRow = (refreshed[1].results?.[0] as ExamSyncMetaRow | undefined) ?? null;
	return jsonResponse({
		...syncResult,
		exams: examRows.map(mapExamRow),
		examSync: mapExamSyncSummary(examMetaRow),
	});
}

async function handleScheduleRefresh(request: Request, env: Env): Promise<Response> {
	const rawBody = await readOptionalJsonBodyWithLimit(request);
	const {force} = validateCloudSyncPayload(rawBody);
	const syncResult = await syncCourseSchedules(env, {force});
	const schedule = await loadScheduleDashboard(env);
	return jsonResponse({
		...syncResult,
		schedule,
	});
}

async function handleSchedulePrefs(request: Request, env: Env): Promise<Response> {
	const rawBody = await readJsonBodyWithLimit(request);
	const updates = validateSchedulePrefsPayload(rawBody);

	const currentRow = await env.DB.prepare(
		"SELECT id, selected_groups_json, hidden_courses_json, manual_courses_json, updated_at FROM schedule_prefs WHERE id = 1"
	).first<SchedulePrefsRow>();
	const current = parseSchedulePrefsRow(currentRow);

	const nextSelected = updates.selectedGroups !== undefined ? updates.selectedGroups : current.selectedGroups;
	const nextHidden = updates.hiddenCourses !== undefined ? updates.hiddenCourses : current.hiddenCourses;
	const nextManual = updates.manualCourses !== undefined ? updates.manualCourses : current.manualCourses;
	const now = Date.now();

	await env.DB.prepare(
		`INSERT INTO schedule_prefs (id, selected_groups_json, hidden_courses_json, manual_courses_json, updated_at)
		 VALUES (1, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
			selected_groups_json = excluded.selected_groups_json,
			hidden_courses_json = excluded.hidden_courses_json,
			manual_courses_json = excluded.manual_courses_json,
			updated_at = excluded.updated_at`
	)
		.bind(JSON.stringify(nextSelected), JSON.stringify(nextHidden), JSON.stringify(nextManual), now)
		.run();

	// If a new manual course was added and is not cached yet, fetch it right away from CheeseFork
	const addedManual = nextManual.filter((n) => !current.manualCourses.includes(n));
	if (addedManual.length > 0) {
		await syncCourseSchedules(env, {force: true, bypassCooldown: true}).catch((err) => {
			console.error("Failed refreshing schedule after manual course add:", err);
		});
	}

	const schedule = await loadScheduleDashboard(env);
	return jsonResponse({ok: true, schedule});
}

async function handleScheduleSearch(url: URL, env: Env): Promise<Response> {
	const query = url.searchParams.get("q") ?? "";
	const res = await searchScheduleCatalog(env, query);
	if (!res.ok) {
		return errorResponse(res.error, 502);
	}
	return jsonResponse(res);
}

async function handleCloudSync(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const rawBody = await readOptionalJsonBodyWithLimit(request);
	const {force} = validateCloudSyncPayload(rawBody);
	const result = await syncMoodleFromCloud(env, ctx, {force, cooldownMs: 60_000});
	if (result.ok && !result.skipped) {
		ctx.waitUntil(
			syncCourseSchedules(env).catch((err) => {
				console.error("Post cloud-sync schedule refresh error:", err);
			})
		);
	}
	return jsonResponse(result);
}

async function handleGradesRequestSync(env: Env): Promise<Response> {
	const now = Date.now();
	await env.DB.prepare(
		`INSERT INTO remote_commands (command, requested_at, status, completed_at, result_json)
		 VALUES ('sync_grades', ?, 'pending', NULL, NULL)
		 ON CONFLICT(command) DO UPDATE SET
			requested_at = excluded.requested_at,
			status = 'pending',
			completed_at = NULL,
			result_json = NULL`
	)
		.bind(now)
		.run();

	const summary: GradesSyncRequestSummary = {
		requestedAt: now,
		status: "pending",
		completedAt: null,
		result: null,
	};
	return jsonResponse({ok: true, gradesSyncRequest: summary});
}

async function handleCommandsComplete(request: Request, env: Env): Promise<Response> {
	const rawBody = await readJsonBodyWithLimit(request);
	const payload = validateCommandCompletePayload(rawBody);
	const now = Date.now();
	const status = payload.ok ? "done" : "error";
	const resultJson = JSON.stringify({
		gradedCourses: payload.gradedCourses,
		added: payload.added,
		updated: payload.updated,
		error: payload.error ?? null,
	});

	await env.DB.prepare(
		`INSERT INTO remote_commands (command, requested_at, status, completed_at, result_json)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(command) DO UPDATE SET
			requested_at = COALESCE(remote_commands.requested_at, excluded.requested_at),
			status = excluded.status,
			completed_at = excluded.completed_at,
			result_json = excluded.result_json`
	)
		.bind(payload.command, now, status, now, resultJson)
		.run();

	return jsonResponse({ok: true});
}

async function handleAssignmentAction(request: Request, env: Env): Promise<Response> {
	const rawBody = await readJsonBodyWithLimit(request);
	const {uid, action, source} = validateActionPayload(rawBody);

	const existing = await env.DB.prepare("SELECT uid FROM assignments WHERE uid = ?").bind(uid).first<{uid: string}>();
	if (!existing) {
		return errorResponse("assignment not found", 404);
	}

	const now = Date.now();
	const kind: PendingActionKind = action === "done" || action === "undone" ? "done" : "pin";
	const updateCol = kind === "done" ? "done" : "pinned";
	const updateVal = action === "done" || action === "pin" ? 1 : 0;

	const stmts: D1PreparedStatement[] = [
		env.DB.prepare(`UPDATE assignments SET ${updateCol} = ?, updated_at = ? WHERE uid = ?`).bind(updateVal, now, uid),
		env.DB.prepare("DELETE FROM pending_actions WHERE uid = ? AND kind = ?").bind(uid, kind),
	];
	if (source !== "extension") {
		stmts.push(
			env.DB.prepare("INSERT INTO pending_actions (uid, kind, action, created_at) VALUES (?, ?, ?, ?)").bind(
				uid,
				kind,
				action,
				now
			)
		);
	}
	const selectIdx = stmts.length;
	stmts.push(
		env.DB.prepare(
			"SELECT uid, sys, event_id, title, description, course, course_num, due_at, done, pinned, url, first_seen, updated_at FROM assignments WHERE uid = ?"
		).bind(uid)
	);

	const results = await env.DB.batch(stmts);
	const updatedRow = results[selectIdx].results?.[0] as AssignmentRow | undefined;
	if (!updatedRow) {
		if (source !== "extension") {
			await env.DB.prepare("DELETE FROM pending_actions WHERE uid = ? AND kind = ?").bind(uid, kind).run();
		}
		return errorResponse("assignment not found", 404);
	}

	if (!updatedRow.course || isNumericCourseName(updatedRow.course)) {
		const parsed = parseUnresolvedCourseLabel(updatedRow.course);
		const targetNum = updatedRow.course_num ?? parsed.num;
		if (targetNum) {
			const [cRes, gRes] = await env.DB.batch([
				env.DB.prepare("SELECT num, name FROM courses"),
				env.DB.prepare("SELECT num, name FROM grades"),
			]);
			const lookup = buildCourseNameLookup(
				(cRes.results ?? []) as CourseItem[],
				(gRes.results ?? []) as CourseItem[]
			);
			const resolved = formatResolvedCourseName(updatedRow.course, targetNum, lookup);
			if (resolved && resolved !== updatedRow.course) {
				updatedRow.course = resolved;
			}
		}
	}

	return jsonResponse({
		ok: true,
		assignment: mapAssignmentRow(updatedRow),
	});
}

async function handlePushStatus(env: Env): Promise<Response> {
	const vapid = getVapidConfig(env);
	const [subRow, prefsRow] = await env.DB.batch([
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions"),
		env.DB.prepare(
			"SELECT id, notify_new, notify_24h, notify_3h, notify_1h, updated_at FROM notification_prefs WHERE id = 1"
		),
	]);
	const subscriptionCount = Number((subRow.results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);
	const prefs = mapPrefsRow(prefsRow.results?.[0] as NotificationPrefsRow | undefined);

	return jsonResponse({
		ok: true,
		configured: vapid !== null,
		vapidPublicKey: vapid ? vapid.publicKey : null,
		subscriptionCount,
		prefs,
	});
}

async function handlePushSubscribe(request: Request, env: Env): Promise<Response> {
	const rawBody = await readJsonBodyWithLimit(request);
	const {endpoint, p256dh, auth, userAgent} = validateSubscribePayload(rawBody);
	const now = Date.now();

	const results = await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?)
			 ON CONFLICT(endpoint) DO UPDATE SET
				p256dh = excluded.p256dh,
				auth = excluded.auth,
				user_agent = excluded.user_agent,
				updated_at = excluded.updated_at`
		).bind(endpoint, p256dh, auth, userAgent, now, now),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions"),
	]);

	const subscriptionCount = Number((results[1].results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);
	return jsonResponse({ok: true, subscriptionCount});
}

async function handlePushUnsubscribe(request: Request, env: Env): Promise<Response> {
	const rawBody = await readJsonBodyWithLimit(request);
	const {endpoint} = validateUnsubscribePayload(rawBody);

	const results = await env.DB.batch([
		env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions"),
	]);

	const subscriptionCount = Number((results[1].results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);
	return jsonResponse({ok: true, subscriptionCount});
}

async function handlePushPrefs(request: Request, env: Env): Promise<Response> {
	const rawBody = await readJsonBodyWithLimit(request);
	const updates = validatePushPrefsPayload(rawBody);
	const current = await getNotificationPrefs(env.DB);
	const next = {
		notifyNew: updates.notifyNew ?? current.notifyNew,
		notify24h: updates.notify24h ?? current.notify24h,
		notify3h: updates.notify3h ?? current.notify3h,
		notify1h: updates.notify1h ?? current.notify1h,
	};
	const now = Date.now();

	await env.DB.prepare(
		`INSERT INTO notification_prefs (id, notify_new, notify_24h, notify_3h, notify_1h, updated_at)
		 VALUES (1, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
			notify_new = excluded.notify_new,
			notify_24h = excluded.notify_24h,
			notify_3h = excluded.notify_3h,
			notify_1h = excluded.notify_1h,
			updated_at = excluded.updated_at`
	)
		.bind(next.notifyNew ? 1 : 0, next.notify24h ? 1 : 0, next.notify3h ? 1 : 0, next.notify1h ? 1 : 0, now)
		.run();

	return jsonResponse({ok: true, prefs: next});
}

async function handleDataWipe(request: Request, env: Env): Promise<Response> {
	const rawBody = await readOptionalJsonBodyWithLimit(request);
	const confirm =
		rawBody && typeof rawBody === "object" && "confirm" in rawBody
			? (rawBody as {confirm?: unknown}).confirm
			: null;
	if (confirm !== "DELETE_ALL_DATA") {
		throw new ValidationError("missing confirm: DELETE_ALL_DATA", 400);
	}

	const tables = [
		"assignments",
		"courses",
		"grades",
		"pending_actions",
		"sync_log",
		"push_subscriptions",
		"notification_prefs",
		"sent_notifications",
		"cloud_feeds",
		"remote_commands",
		"exams",
		"exam_sync_meta",
		"course_schedules",
		"course_terms",
		"schedule_prefs",
		"schedule_sync_meta",
	];
	await env.DB.batch(tables.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));

	return jsonResponse({ok: true, wiped: true, deletedAt: Date.now()});
}

async function handlePushTest(request: Request, env: Env): Promise<Response> {
	const rawBody = await readOptionalJsonBodyWithLimit(request);
	const {endpoint} = validatePushTestPayload(rawBody);

	if (!isVapidConfigured(env)) {
		return errorResponse("VAPID keys are not configured", 400);
	}

	const badgeRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM assignments WHERE done = 0").first<{
		cnt: number;
	}>();
	const badgeCount = Number(badgeRow?.cnt ?? 0);

	const res = await sendPushToAll(
		env,
		{
			title: "TechniOne Cloud",
			body: "ההתראות פעילות במכשיר זה! 🎉",
			tag: "tpp-test",
			url: "/",
			badgeCount,
			urgency: "normal",
		},
		endpoint
	);

	return jsonResponse({
		ok: true,
		sent: res.sent,
		failed: res.failed,
		removed: res.removed,
		errors: res.errors,
	});
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const path = url.pathname;

		if (!path.startsWith("/api/")) {
			return env.ASSETS.fetch(request);
		}

		if (request.method === "OPTIONS") {
			return new Response(null, {
				status: 204,
				headers: {
					...CORS_HEADERS,
					"Cache-Control": "no-store",
				},
			});
		}

		if (request.method === "GET" && path === "/api/health") {
			return jsonResponse({
				ok: true,
				service: "technion-plus-cloud",
				schema: 1,
			});
		}

		if (request.method === "POST" && path === "/api/auth/logout") {
			const origin = request.headers.get("Origin");
			if (origin !== null && origin !== url.origin) {
				return errorResponse("forbidden_origin", 403);
			}
			return jsonResponse(
				{ok: true},
				200,
				{"Set-Cookie": buildSessionCookieHeader("", 0, url.protocol === "https:")}
			);
		}

		const auth = await isAuthorized(request, env, url);
		if (!auth.ok) {
			return errorResponse(auth.error, auth.status);
		}

		try {
			if (request.method === "POST" && path === "/api/auth/session") {
				if (auth.method !== "bearer") {
					return errorResponse("unauthorized", 401);
				}
				const sessionToken = await computeSessionToken(env.SYNC_TOKEN);
				return jsonResponse(
					{ok: true},
					200,
					{
						"Set-Cookie": buildSessionCookieHeader(
							sessionToken,
							SESSION_MAX_AGE_SEC,
							url.protocol === "https:"
						),
					}
				);
			}
			if (request.method === "POST" && path === "/api/sync") {
				return await handleSync(request, env, ctx);
			}
			if (request.method === "POST" && path === "/api/sync/cloud") {
				return await handleCloudSync(request, env, ctx);
			}
			if (request.method === "POST" && path === "/api/actions/ack") {
				return await handleActionsAck(request, env);
			}
			if (request.method === "GET" && path === "/api/dashboard") {
				return await handleDashboard(env, ctx);
			}
			if (request.method === "POST" && path === "/api/exams/refresh") {
				return await handleExamsRefresh(request, env);
			}
			if (request.method === "POST" && path === "/api/schedule/refresh") {
				return await handleScheduleRefresh(request, env);
			}
			if (request.method === "POST" && path === "/api/schedule/prefs") {
				return await handleSchedulePrefs(request, env);
			}
			if (request.method === "GET" && path === "/api/schedule/search") {
				return await handleScheduleSearch(url, env);
			}
			if (request.method === "POST" && path === "/api/grades/request-sync") {
				return await handleGradesRequestSync(env);
			}
			if (request.method === "POST" && path === "/api/commands/complete") {
				return await handleCommandsComplete(request, env);
			}
			if (request.method === "POST" && path === "/api/assignments/action") {
				return await handleAssignmentAction(request, env);
			}
			if (request.method === "GET" && path === "/api/push/status") {
				return await handlePushStatus(env);
			}
			if (request.method === "POST" && path === "/api/push/subscribe") {
				return await handlePushSubscribe(request, env);
			}
			if (request.method === "POST" && path === "/api/push/unsubscribe") {
				return await handlePushUnsubscribe(request, env);
			}
			if (request.method === "POST" && path === "/api/push/prefs") {
				return await handlePushPrefs(request, env);
			}
			if (request.method === "POST" && path === "/api/push/test") {
				return await handlePushTest(request, env);
			}
			if (request.method === "POST" && path === "/api/data/wipe") {
				return await handleDataWipe(request, env);
			}
			return errorResponse("not found", 404);
		} catch (err) {
			if (err instanceof ValidationError) {
				return errorResponse(err.message, err.status);
			}
			console.error("API error:", err);
			return errorResponse("internal server error", 500);
		}
	},

	async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		ctx.waitUntil(
			(async () => {
				try {
					await syncMoodleFromCloud(env, ctx);
				} catch (err) {
					console.error("Scheduled cloud Moodle sync error:", err);
				}
				try {
					await syncCourseExams(env);
				} catch (err) {
					console.error("Scheduled course exams sync error:", err);
				}
				try {
					await syncCourseSchedules(env);
				} catch (err) {
					console.error("Scheduled course schedule sync error:", err);
				}
				try {
					await handleScheduledDeadlines(env);
				} catch (err) {
					console.error("Scheduled deadline push error:", err);
				}
			})()
		);
	},
} satisfies ExportedHandler<Env>;
