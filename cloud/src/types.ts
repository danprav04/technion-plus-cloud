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
