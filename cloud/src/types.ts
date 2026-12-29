export type HWSystem = "moodle" | "cs" | "webwork" | "ua";

export type PendingActionType = "done" | "undone" | "pin" | "unpin";
export type PendingActionKind = "done" | "pin";

export interface Env {
	DB: D1Database;
	ASSETS: Fetcher;
	SYNC_TOKEN: string;
	VAPID_SUBJECT?: string;
	VAPID_PUBLIC_KEY?: string;
	VAPID_PRIVATE_KEY?: string;
	FEED_ENCRYPTION_KEY?: string;
}

export interface MoodleFilterToggles {
	appeals: boolean;
	zooms: boolean;
	attendance: boolean;
	reserveDuty: boolean;
}

export interface MoodleFeedInput {
	calProp: string;
	filterToggles: MoodleFilterToggles;
}

export interface CloudFeedRow {
	source: string;
	encrypted_payload: string;
	iv: string;
	enabled: number;
	last_run_at: number | null;
	last_ok: number | null;
	last_error: string | null;
	last_count: number | null;
	updated_at: number;
}

export interface CloudSyncSummary {
	moodleConfigured: boolean;
	lastRunAt: number | null;
	lastOk: boolean | null;
	lastError: string | null;
	lastCount: number | null;
}

export interface ClientInfo {
	version: string;
	browser: string;
}

export interface SourceStatus {
	ok: boolean;
	error: string | null;
	count: number;
}

export type SourcesMap = Partial<Record<HWSystem, SourceStatus>>;

export interface IncomingAssignment {
	uid: string;
	sys: HWSystem;
	eventId: number;
	title: string;
	description: string;
	course: string | null;
	courseNum: string | null;
	dueAt: number | null;
	done: boolean;
	pinned: boolean;
	url: string | null;
}

export interface CourseItem {
	num: string;
	name: string;
}

export interface CalculatorCourse {
	id: string;
	num: string;
	name: string;
	points: number;
	binary: boolean;
	grade: number | string;
	year: number;
	semester: string;
	perm_ignored: boolean;
	selected: boolean;
}

export interface SyncPayload {
	schema: number;
	client: ClientInfo;
	generatedAt: number;
	sources: SourcesMap;
	assignments: IncomingAssignment[];
	courses: CourseItem[];
	grades?: CalculatorCourse[];
	feeds?: {
		moodle?: MoodleFeedInput | null;
	};
}

export interface AssignmentRow {
	uid: string;
	sys: HWSystem;
	event_id: number;
	title: string;
	description: string;
	course: string | null;
	course_num: string | null;
	due_at: number | null;
	done: number;
	pinned: number;
	url: string | null;
	first_seen: number;
	updated_at: number;
}

export interface GradeRow {
	id: string;
	num: string;
	name: string;
	points: number;
	is_binary: number;
	grade: string;
	year: number;
	semester: string;
	perm_ignored: number;
	selected: number;
}

export interface PendingActionRow {
	id: number;
	uid: string;
	action: PendingActionType;
	created_at: number;
}

export interface SyncLogRow {
	synced_at: number;
	client_json: string;
	sources_json: string;
}

export interface PushSubscriptionRow {
	endpoint: string;
	p256dh: string;
	auth: string;
	user_agent: string | null;
	created_at: number;
	updated_at: number;
}

export interface NotificationPrefsRow {
	id: number;
	notify_new: number;
	notify_24h: number;
	notify_3h: number;
	notify_1h: number;
	updated_at: number;
}

export interface NotificationPrefs {
	notifyNew: boolean;
	notify24h: boolean;
	notify3h: boolean;
	notify1h: boolean;
}

export type NotificationKind = "new" | "24h" | "3h" | "1h";

export interface PushPayload {
	title: string;
	body: string;
	tag?: string;
	url?: string;
	uid?: string;
	badgeCount?: number;
	urgency?: "low" | "normal" | "high";
}

export type RemoteCommandName = "sync_grades";

export type RemoteCommandStatus = "pending" | "done" | "error";

export interface RemoteCommandItem {
	command: RemoteCommandName;
	requestedAt: number;
}

export interface GradesSyncResult {
	gradedCourses?: number;
	added?: number;
	updated?: number;
	error?: string | null;
}

export interface GradesSyncRequestSummary {
	requestedAt: number;
	status: RemoteCommandStatus;
	completedAt: number | null;
	result: GradesSyncResult | null;
}

export interface RemoteCommandRow {
	command: RemoteCommandName;
	requested_at: number;
	status: RemoteCommandStatus;
	completed_at: number | null;
	result_json: string | null;
}

export interface CommandCompletePayload {
	command: RemoteCommandName;
	ok: boolean;
	gradedCourses?: number;
	added?: number;
	updated?: number;
	error?: string | null;
}

export type ExamKind = "FI" | "FB" | "MI" | "M2" | "M3";
export type ExamSyncSource = "sap" | "catalog";

export interface ExamItem {
	uid: string;
	courseNum: string;
	courseName: string | null;
	peryr: string;
	perid: "200" | "201" | "202";
	kind: ExamKind;
	label: string;
	examDate: string; // YYYY-MM-DD
	startTime: string | null; // HH:MM
	endTime: string | null; // HH:MM
	examAt: number; // ms epoch
	notes: string;
	url: string | null;
	updatedAt: number;
}

export interface ExamRow {
	uid: string;
	course_num: string;
	course_name: string | null;
	peryr: string;
	perid: "200" | "201" | "202";
	kind: ExamKind;
	label: string;
	exam_date: string;
	start_time: string | null;
	end_time: string | null;
	exam_at: number;
	notes: string;
	url: string | null;
	updated_at: number;
}

export interface ExamSyncMetaRow {
	id: number;
	last_run_at: number | null;
	last_ok: number | null;
	last_source: ExamSyncSource | null;
	last_error: string | null;
	last_count: number | null;
	course_sig: string | null;
	peryr: string | null;
	perid: "200" | "201" | "202" | null;
}

export interface ExamSyncSummary {
	lastRunAt: number | null;
	lastOk: boolean | null;
	lastSource: ExamSyncSource | null;
	lastError: string | null;
	lastCount: number | null;
	peryr: string | null;
	perid: "200" | "201" | "202" | null;
}

export type ScheduleSyncSource = "cheesefork" | "github";
export type ScheduleCourseOrigin = "moodle_term" | "active_assignment" | "moodle_course" | "manual";

export interface ScheduleMeeting {
	day: number; // 0 = Sunday .. 6 = Saturday
	start: string; // HH:MM
	end: string; // HH:MM
	startMin: number;
	endMin: number;
	building: string;
	room: number | null;
	staff: string;
}

export interface ScheduleLessonUnit {
	slotKey: string; // e.g. "הרצאה", "תרגול", "מעבדה", or "ספורט"
	type: string; // display label e.g. "הרצאה", "פונקציונלי"
	eventId: number; // CheeseFork "מס."
	groups: number[]; // CheeseFork "קבוצה" bundle IDs
	meetings: ScheduleMeeting[];
}

export interface ScheduleCourseMeta {
	moedA?: string | null;
	moedB?: string | null;
	midterms?: string[];
}

export interface ScheduleCourseItem {
	courseNum: string;
	courseName: string;
	peryr: string;
	perid: "200" | "201" | "202";
	points: number;
	faculty: string;
	notes: string;
	origin: ScheduleCourseOrigin;
	lessons: ScheduleLessonUnit[];
	meta: ScheduleCourseMeta;
	url: string;
	updatedAt: number;
}

export type ScheduleSlotSelection = number | number[] | "hidden";

export interface SchedulePrefs {
	selectedGroups: Record<string, Record<string, ScheduleSlotSelection>>;
	hiddenCourses: string[];
	manualCourses: string[];
}

export interface ScheduleSyncSummary {
	lastRunAt: number | null;
	lastOk: boolean | null;
	lastSource: ScheduleSyncSource | null;
	lastError: string | null;
	lastCount: number | null;
	peryr: string | null;
	perid: "200" | "201" | "202" | null;
}

export interface ScheduleDashboardPayload {
	peryr: string | null;
	perid: "200" | "201" | "202" | null;
	semesterStart: string | null;
	semesterEnd: string | null;
	daysOff: string[];
	courses: ScheduleCourseItem[];
	prefs: SchedulePrefs;
	sync: ScheduleSyncSummary;
}

export interface CourseScheduleRow {
	course_num: string;
	peryr: string;
	perid: "200" | "201" | "202";
	course_name: string;
	points: number;
	faculty: string;
	notes: string;
	schedule_json: string;
	raw_meta_json: string;
	updated_at: number;
}

export interface CourseTermRow {
	course_num: string;
	peryr: string;
	perid: "200" | "201" | "202";
	source: string;
	last_seen_at: number;
}

export interface SchedulePrefsRow {
	id: number;
	selected_groups_json: string;
	hidden_courses_json: string;
	manual_courses_json: string;
	updated_at: number;
}

export interface ScheduleSyncMetaRow {
	id: number;
	last_run_at: number | null;
	last_ok: number | null;
	last_source: ScheduleSyncSource | null;
	last_error: string | null;
	last_count: number | null;
	course_sig: string | null;
	peryr: string | null;
	perid: "200" | "201" | "202" | null;
	semester_start: string | null;
	semester_end: string | null;
	days_off_json: string;
}

export interface ScheduleCatalogSearchHit {
	courseNum: string;
	courseName: string;
	points: number;
	faculty: string;
	hasSchedule: boolean;
}
