import {buildPushPayload, type VapidKeys} from "@block65/webcrypto-web-push";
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
import type {
	AssignmentRow,
	CourseItem,
	Env,
	HWSystem,
	IncomingAssignment,
	NotificationKind,
	NotificationPrefs,
	NotificationPrefsRow,
	PushPayload,
	PushSubscriptionRow,
} from "./types";

const HOUR_MS = 3_600_000;
const THIRTY_DAYS_MS = 30 * 86_400_000;

const SYSTEM_LABELS: Record<HWSystem, string> = {
	moodle: "Moodle",
	cs: 'מדמ"ח',
	webwork: "WeBWorK",
	ua: "אישי",
};

const pushDateFmt = new Intl.DateTimeFormat("he-IL", {
	timeZone: "Asia/Jerusalem",
	weekday: "short",
	day: "numeric",
	month: "numeric",
	hour: "2-digit",
	minute: "2-digit",
});

function formatPushDate(ms: number): string {
	return pushDateFmt.format(new Date(ms));
}

function decodeBase64UrlLength(b64u: string): number | null {
	try {
		const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64u.length / 4) * 4, "=");
		return atob(b64).length;
	} catch {
		return null;
	}
}

export function getVapidConfig(env: Env): VapidKeys | null {
	const publicKey = env.VAPID_PUBLIC_KEY?.trim();
	const privateKey = env.VAPID_PRIVATE_KEY?.trim();
	if (!publicKey || !privateKey) return null;

	const pubLen = decodeBase64UrlLength(publicKey);
	const privLen = decodeBase64UrlLength(privateKey);
	if (pubLen !== 65 || privLen !== 32) {
		return null;
	}

	const subject = env.VAPID_SUBJECT?.trim() || "mailto:noreply@example.com";
	return {subject, publicKey, privateKey};
}

export function isVapidConfigured(env: Env): boolean {
	return getVapidConfig(env) !== null;
}

export function mapPrefsRow(row: NotificationPrefsRow | null | undefined): NotificationPrefs {
	if (!row) {
		return {notifyNew: true, notify24h: true, notify3h: true, notify1h: false};
	}
	return {
		notifyNew: Boolean(row.notify_new),
		notify24h: Boolean(row.notify_24h),
		notify3h: Boolean(row.notify_3h),
		notify1h: Boolean(row.notify_1h),
	};
}

export async function getNotificationPrefs(db: D1Database): Promise<NotificationPrefs> {
	const row = await db
		.prepare("SELECT id, notify_new, notify_24h, notify_3h, notify_1h, updated_at FROM notification_prefs WHERE id = 1")
		.first<NotificationPrefsRow>();
	return mapPrefsRow(row);
}

export interface SendPushResult {
	configured: boolean;
	sent: number;
	failed: number;
	removed: number;
	errors: string[];
}

export async function sendPushToAll(
	env: Env,
	payload: PushPayload,
	targetEndpoint?: string
): Promise<SendPushResult> {
	const vapid = getVapidConfig(env);
	if (!vapid) {
		return {configured: false, sent: 0, failed: 0, removed: 0, errors: ["VAPID keys are not configured"]};
	}

	const query = targetEndpoint
		? env.DB.prepare(
				"SELECT endpoint, p256dh, auth, user_agent, created_at, updated_at FROM push_subscriptions WHERE endpoint = ?"
			).bind(targetEndpoint)
		: env.DB.prepare("SELECT endpoint, p256dh, auth, user_agent, created_at, updated_at FROM push_subscriptions");

	const {results} = await query.all<PushSubscriptionRow>();
	const subs = results ?? [];
	if (subs.length === 0) {
		return {configured: true, sent: 0, failed: 0, removed: 0, errors: []};
	}

	const messageData: Record<string, string | number> = {
		title: payload.title,
		body: payload.body,
		tag: payload.tag || "tpp-notification",
		url: payload.url || "/",
	};
	if (payload.uid) messageData.uid = payload.uid;
	if (typeof payload.badgeCount === "number") messageData.badgeCount = payload.badgeCount;

	const expiredEndpoints: string[] = [];
	const errors: string[] = [];
	let sent = 0;
	let failed = 0;

	const settled = await Promise.allSettled(
		subs.map(async (sub) => {
			const built = await buildPushPayload(
				{
					data: messageData,
					options: {
						ttl: 86400,
						urgency: payload.urgency ?? "normal",
					},
				},
				{
					endpoint: sub.endpoint,
					expirationTime: null,
					keys: {
						p256dh: sub.p256dh,
						auth: sub.auth,
					},
				},
				vapid
			);

			const res = await fetch(sub.endpoint, {
				method: built.method,
				headers: built.headers,
				body: built.body,
			});

			if (res.status === 404 || res.status === 410) {
				expiredEndpoints.push(sub.endpoint);
				return {ok: false, expired: true};
			}
			if (!res.ok) {
				const errText = await res.text().catch(() => "");
				return {
					ok: false,
					expired: false,
					error: `HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ""}`,
				};
			}
			return {ok: true};
		})
	);

	for (const outcome of settled) {
		if (outcome.status === "fulfilled") {
			if (outcome.value.ok) {
				sent++;
			} else if (!outcome.value.expired) {
				failed++;
				if (outcome.value.error) errors.push(outcome.value.error);
			}
		} else {
			failed++;
			errors.push(String(outcome.reason).slice(0, 120));
		}
	}

	if (expiredEndpoints.length > 0) {
		await env.DB.batch(
			expiredEndpoints.map((ep) => env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(ep))
		);
	}

	return {
		configured: true,
		sent,
		failed,
		removed: expiredEndpoints.length,
		errors,
	};
}

async function recordSentNotifications(
	db: D1Database,
	entries: Array<{uid: string; kind: NotificationKind}>,
	now: number
): Promise<void> {
	if (entries.length === 0) return;
	const stmt = db.prepare("INSERT OR IGNORE INTO sent_notifications (uid, kind, sent_at) VALUES (?, ?, ?)");
	await db.batch(entries.map((e) => stmt.bind(e.uid, e.kind, now)));
}

export async function notifyNewAssignments(
	env: Env,
	candidates: IncomingAssignment[],
	now: number
): Promise<void> {
	if (candidates.length === 0 || !isVapidConfigured(env)) return;

	const [prefsRow, subRow, sentRes, badgeRow] = await env.DB.batch([
		env.DB.prepare("SELECT notify_new FROM notification_prefs WHERE id = 1"),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions"),
		env.DB.prepare("SELECT uid FROM sent_notifications WHERE kind = 'new'"),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM assignments WHERE done = 0"),
	]);

	const notifyNewEnabled = Boolean((prefsRow.results?.[0] as {notify_new: number} | undefined)?.notify_new ?? 1);
	const subCount = Number((subRow.results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);
	if (!notifyNewEnabled || subCount === 0) return;

	const sentSet = new Set(((sentRes.results ?? []) as Array<{uid: string}>).map((r) => r.uid));
	const fresh = candidates.filter((c) => !sentSet.has(c.uid));
	if (fresh.length === 0) return;

	const badgeCount = Number((badgeRow.results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);
	let payload: PushPayload;

	if (fresh.length === 1) {
		const item = fresh[0];
		let resolvedCourse = item.course;
		if (!resolvedCourse || isNumericCourseName(resolvedCourse)) {
			const parsed = parseUnresolvedCourseLabel(resolvedCourse);
			const targetNum = item.courseNum ?? parsed.num;
			if (targetNum) {
				const [cRes, gRes] = await env.DB.batch([
					env.DB.prepare("SELECT num, name FROM courses"),
					env.DB.prepare("SELECT num, name FROM grades"),
				]);
				let lookup = buildCourseNameLookup(
					(cRes.results ?? []) as CourseItem[],
					(gRes.results ?? []) as CourseItem[]
				);
				if (!lookupCourseName(targetNum, lookup)) {
					const sap = await resolveCourseNamesFromSap([{num: targetNum}]);
					lookup = buildCourseNameLookup(
						(cRes.results ?? []) as CourseItem[],
						sap,
						(gRes.results ?? []) as CourseItem[]
					);
				}
				resolvedCourse = formatResolvedCourseName(resolvedCourse, targetNum, lookup);
			}
		}
		const sourceLabel = resolvedCourse || SYSTEM_LABELS[item.sys] || item.sys;
		const dueSuffix = item.dueAt !== null ? ` • הגשה ${formatPushDate(item.dueAt)}` : "";
		payload = {
			title: `מטלה חדשה • ${sourceLabel}`,
			body: `${item.title}${dueSuffix}`,
			tag: `tpp-new-${item.uid}`,
			url: `/?uid=${encodeURIComponent(item.uid)}`,
			uid: item.uid,
			badgeCount,
			urgency: "normal",
		};
	} else if (fresh.length <= 3) {
		payload = {
			title: `${fresh.length} מטלות חדשות נוספו`,
			body: fresh.map((i) => i.title).join(" • "),
			tag: "tpp-new-batch",
			url: "/",
			badgeCount,
			urgency: "normal",
		};
	} else {
		payload = {
			title: `${fresh.length} מטלות חדשות נוספו`,
			body: `${fresh[0].title} • ${fresh[1].title} ועוד ${fresh.length - 2}...`,
			tag: "tpp-new-batch",
			url: "/",
			badgeCount,
			urgency: "normal",
		};
	}

	const res = await sendPushToAll(env, payload);
	if (res.sent > 0) {
		await recordSentNotifications(
			env.DB,
			fresh.map((item) => ({uid: item.uid, kind: "new"})),
			now
		);
	}
}

export async function handleScheduledDeadlines(env: Env, now = Date.now()): Promise<void> {
	if (!isVapidConfigured(env)) return;

	const [prefsRow, subRow] = await env.DB.batch([
		env.DB.prepare("SELECT id, notify_new, notify_24h, notify_3h, notify_1h, updated_at FROM notification_prefs WHERE id = 1"),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions"),
	]);

	const prefs = mapPrefsRow(prefsRow.results?.[0] as NotificationPrefsRow | undefined);
	const subCount = Number((subRow.results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);

	// Always prune old deduplication entries (> 30 days)
	await env.DB.prepare("DELETE FROM sent_notifications WHERE sent_at < ?").bind(now - THIRTY_DAYS_MS).run();

	if (subCount === 0 || (!prefs.notify24h && !prefs.notify3h && !prefs.notify1h)) {
		return;
	}

	const [assignRes, sentRes, openRes] = await env.DB.batch([
		env.DB.prepare(
			"SELECT uid, sys, event_id, title, description, course, course_num, due_at, done, pinned, url, first_seen, updated_at FROM assignments WHERE done = 0 AND due_at IS NOT NULL AND due_at > ? AND due_at <= ? ORDER BY due_at ASC"
		).bind(now, now + 25 * HOUR_MS),
		env.DB.prepare("SELECT uid, kind FROM sent_notifications WHERE kind IN ('24h', '3h', '1h')"),
		env.DB.prepare("SELECT COUNT(*) AS cnt FROM assignments WHERE done = 0"),
	]);

	const openDueSoon = (assignRes.results ?? []) as AssignmentRow[];
	if (openDueSoon.length === 0) return;

	const sentSet = new Set(
		((sentRes.results ?? []) as Array<{uid: string; kind: NotificationKind}>).map((r) => `${r.uid}:${r.kind}`)
	);
	const badgeCount = Number((openRes.results?.[0] as {cnt: number} | undefined)?.cnt ?? 0);

	interface TriggeredDeadline {
		row: AssignmentRow;
		kind: "24h" | "3h" | "1h";
		title: string;
		urgency: "normal" | "high";
	}

	const triggers: TriggeredDeadline[] = [];
	const lower3 = prefs.notify1h ? 1.25 * HOUR_MS : 0;
	const lower24 = prefs.notify3h ? 3.5 * HOUR_MS : prefs.notify1h ? 1.25 * HOUR_MS : 0;

	for (const row of openDueSoon) {
		if (row.due_at === null) continue;
		const rem = row.due_at - now;

		if (prefs.notify1h && rem > 0 && rem <= 1.25 * HOUR_MS && !sentSet.has(`${row.uid}:1h`)) {
			triggers.push({row, kind: "1h", title: "דחוף: פחות משעה להגשה!", urgency: "high"});
		} else if (prefs.notify3h && rem > lower3 && rem <= 3.5 * HOUR_MS && !sentSet.has(`${row.uid}:3h`)) {
			triggers.push({row, kind: "3h", title: "דדליין קרוב: בעוד כ־3 שעות", urgency: "high"});
		} else if (prefs.notify24h && rem > lower24 && rem <= 24.5 * HOUR_MS && !sentSet.has(`${row.uid}:24h`)) {
			triggers.push({row, kind: "24h", title: "תזכורת: פחות מ־24 שעות להגשה", urgency: "normal"});
		}
	}

	if (triggers.length === 0) return;

	if (triggers.length <= 3) {
		const unresolvedTriggers = triggers.filter((t) => !t.row.course || isNumericCourseName(t.row.course));
		if (unresolvedTriggers.length > 0) {
			const [cRes, gRes] = await env.DB.batch([
				env.DB.prepare("SELECT num, name FROM courses"),
				env.DB.prepare("SELECT num, name FROM grades"),
			]);
			const courseRows = (cRes.results ?? []) as CourseItem[];
			const gradeCourseRows = (gRes.results ?? []) as CourseItem[];
			let lookup = buildCourseNameLookup(courseRows, gradeCourseRows);
			const missing = new Map<string, CourseNameLookupInput>();
			for (const trig of unresolvedTriggers) {
				const parsed = parseUnresolvedCourseLabel(trig.row.course);
				const digits = extractCourseDigits(trig.row.course_num ?? parsed.num);
				if (digits && !lookupCourseName(digits, lookup) && !missing.has(digits)) {
					missing.set(digits, {num: digits});
				}
			}
			if (missing.size > 0) {
				const sap = await resolveCourseNamesFromSap(Array.from(missing.values()));
				if (Object.keys(sap).length > 0) {
					lookup = buildCourseNameLookup(courseRows, sap, gradeCourseRows);
				}
			}
			for (const trig of unresolvedTriggers) {
				const parsed = parseUnresolvedCourseLabel(trig.row.course);
				const targetNum = trig.row.course_num ?? parsed.num;
				const resolved = formatResolvedCourseName(trig.row.course, targetNum, lookup);
				if (resolved) trig.row.course = resolved;
			}
		}

		const sentEntries: Array<{uid: string; kind: NotificationKind}> = [];
		for (const trig of triggers) {
			const courseLabel = trig.row.course || SYSTEM_LABELS[trig.row.sys] || trig.row.sys;
			const res = await sendPushToAll(env, {
				title: trig.title,
				body: `${trig.row.title} • ${courseLabel} • ${formatPushDate(trig.row.due_at!)}`,
				tag: `tpp-${trig.kind}-${trig.row.uid}`,
				url: `/?uid=${encodeURIComponent(trig.row.uid)}`,
				uid: trig.row.uid,
				badgeCount,
				urgency: trig.urgency,
			});
			if (res.sent > 0) {
				sentEntries.push({uid: trig.row.uid, kind: trig.kind});
			}
		}
		await recordSentNotifications(env.DB, sentEntries, now);
	} else {
		const hasUrgent = triggers.some((t) => t.kind === "1h" || t.kind === "3h");
		const res = await sendPushToAll(env, {
			title: `${triggers.length} מטלות מתקרבות להגשה`,
			body: `${triggers[0].row.title} • ${triggers[1].row.title} ועוד ${triggers.length - 2}...`,
			tag: "tpp-deadlines-batch",
			url: "/",
			badgeCount,
			urgency: hasUrgent ? "high" : "normal",
		});
		if (res.sent > 0) {
			await recordSentNotifications(
				env.DB,
				triggers.map((t) => ({uid: t.row.uid, kind: t.kind})),
				now
			);
		}
	}
}
