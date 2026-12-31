type StorageData = {
	// --- Core Identity & Auth ---
	username: string;
	email_server: boolean;
	uidn_arr: [string, string];
	maor_p: string;
	phrase: string;
	term: string;
	enable_login: boolean;
	quick_login: boolean;
	external_user: boolean;
	external_enable: boolean;

	// --- Global UI & Settings ---
	theme: "light" | "dark" | "auto";
	email_preference: "gmail" | "outlook" | "program";
	custom_name: string;
	custom_link: string;

	// --- Moodle Customization ---
	moodle_dark_mode: boolean;
	moodle_colour_source: "default" | "preset" | "picker";
	moodle_colour_angle: number;
	moodle_custom_colour: string;

	// --- Notifications ---
	hw_alerts: boolean;
	alerts_sound: boolean;
	notif_vol: number;

	// --- General Agenda/Calendar ---
	user_agenda: {[key: string]: HWAssignment};
	pinned_assignments: number[];
	cal_seen: number;
	organizer_fullscreen: boolean;
	filter_toggles: MoodleFilterToggles;

	// --- Module: Moodle ---
	moodle_cal_enabled: boolean;
	moodle_cal_prop: string;
	moodle_cal_max: number;
	moodle_cal_courses: {[key: string]: string};
	moodle_cal_finished: number[];

	// --- Module: CS System ---
	cs_cal_enabled: boolean;
	cs_cal_pass: string;
	cs_cal_update: number;
	cs_cal_seen: {[key: string]: string[]};
	cs_cal_finished: number[];

	// --- Module: WebWork ---
	webwork_cal_enabled: boolean;
	webwork_cal_update: number;
	webwork_cal_courses: {[key: string]: WebWorkCourse};
	webwork_cal_events: {[key: string]: WebWorkAssignment};

	// --- Module: Videos ---
	videos_update: number;
	videos_last: string[];
	videos_data: {[key: string]: RecordingCourse["v"]};
	videos_courses: string[][];

	// --- Module: Panopto ---
	panopto_save: boolean;
	panopto_speed: number;
	panopto_dark_mode: boolean;
	panopto_return_backwards: boolean;
	panopto_floating_speed: boolean;
	panopto_scroll_volume: boolean;
	panopto_volume_boost: boolean;
	panopto_speed_boost: boolean;
	panopto_hide_thumbnails: boolean;
	panopto_hide_sidebar: boolean;

	// --- Module: Bus Lines ---
	bus_alerts: string[];
	bus_station: number;
	bus_time: number;
	allow_timings: boolean;

	// --- Misc. Utilities ---
	grades: CalculatorCourse[];
	grades_sync_last: GradesSyncStatus | null;
	grades_points_cache: {[key: string]: number};
	grades_catalog_cache: {[key: string]: GradesCatalogCacheEntry};
	sap_course_names_cache: {[key: string]: {name: string | null; at: number}};
	webwork_keepalive: boolean;
	sap_hist: boolean;
	dl_current: number;
	dl_queue: DownloadItem[];

	// --- Cloud Sync ---
	cloud_sync_enabled: boolean;
	cloud_sync_url: string;
	cloud_sync_token: string;
	cloud_sync_last: CloudSyncStatus | null;
	cloud_sync_lock: number;
	cloud_autonomous_moodle: boolean;
	cloud_assignments_cache: CloudAssignment[];
	cloud_local_actions: {[key: string]: CloudLocalAction};
};

type MoodleFilterToggles = {
	appeals: boolean;
	zooms: boolean;
	attendance: boolean;
	reserveDuty: boolean;
};

type CloudSyncFeeds = {
	moodle?: {
		calProp: string;
		filterToggles: MoodleFilterToggles;
	} | null;
};

type CloudSourceStatus = {
	ok: boolean;
	error: string | null;
	count: number;
};

type CloudSyncSources = Record<HWSystem, CloudSourceStatus>;

type CloudSyncCounts = {
	assignments: number;
	grades: number;
	courses: number;
};

type CloudSyncStatus = {
	at: number;
	ok: boolean;
	error: string | null;
	reason: string;
	counts: CloudSyncCounts | null;
	sources: CloudSyncSources | null;
};

type CloudAssignment = {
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
};

type CloudPendingActionType = "done" | "undone" | "pin" | "unpin";

type CloudPendingAction = {
	id: number;
	uid: string;
	action: CloudPendingActionType;
	createdAt: number;
};

type CloudLocalAction = {
	uid: string;
	kind: "done" | "pin";
	action: CloudPendingActionType;
	at: number;
};

type CloudRemoteCommand = {
	command: "sync_grades";
	requestedAt: number;
};

type ExtendedStorageData = StorageData & {username_ext: string; password: string};

type HWSystem = "moodle" | "cs" | "webwork" | "ua";

type HWAssignment = {
	eventID: number;
	name: string;
	description: string;
	course?: string;
	courseNum?: string | null;
	sys: HWSystem;
	done: boolean;
	pinned: boolean;
	timestamp: number;
	finalDate?: string;
	url?: string | null;
	newEh?: boolean;
};

type Semester = "חורף" | "אביב" | "קיץ";

type GradesSyncStatus = {
	at: number;
	ok: boolean;
	error: string | null;
	totalCourses: number;
	gradedCourses: number;
	added: number;
	updated: number;
};

type GradesSyncResult = GradesSyncStatus & {
	changed: boolean;
};

type CourseOverlapInfo = {
	azec: string[];
	contains: string[];
	containedBy: string[];
};

type GradesCatalogCacheEntry = {
	points: number | null;
	overlaps: CourseOverlapInfo;
};

type CalculatorCourse = {
	id: string;
	num: string;
	name: string;
	points: number;
	binary: boolean;
	grade: number | string;
	year: number;
	semester: Semester;
	perm_ignored: boolean;
	selected: boolean;
};

type WebWorkAssignment = {
	h: string;
	ts: number;
	due: string;
	seen: boolean;
	done: boolean;
};

type WebWorkCourse = {
	name: string;
	lti: string;
	num?: string;
};

type RecordingCourse = {
	n: string;
	v: {
		vn: string;
		l: string;
		p: number;
		t: number;
		b: string;
	}[];
	a?: string;
};

type BusVisit = {
	line_name: string;
	eta: string;
	static_info: {
		route: {
			destination: {
				name: {
					HE?: string;
				};
			};
		};
	};
};

type BusArrival = {
	lineNumber: string;
	destination: string;
	timeInMinutes: number;
	firstEh?: boolean;
};

type BusStation = {
	name: string;
	val: number;
};

type FoodPlace = {
	restaurant_name: string;
	details: string;
	location: string;
};

type DownloadItem = {
	sys: number;
	sub_pre: string;
	list: {
		u: string;
		n: string;
	}[];
};

type HubSection = "assignments" | "gpa" | "tools" | "campus" | "settings";
