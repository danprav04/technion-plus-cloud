import {
	DEFERRED_SYNC_ALARM_NAME,
	TE_cloudSync,
	TE_pullFromCloud,
	TE_pushAssignmentAction,
	TE_scheduleCloudSync,
	TE_testCloudConnection,
	TE_wipeCloudData,
} from "./cloud_sync.js";
import {TE_syncGrades} from "./grades_sync.js";
import {syncMicrosoftLoginScript} from "./core/permissions.js";
import {setStorage} from "./core/storage.js";
import {generateCalculatorCourseId} from "./grades_parser.js";
import {BUS_ALARM_NAME, checkBusAlerts, shutBusAlerts, toggleBusAlert} from "./background/buses.js";
import {enqueueDownloads, handleDownloadChanged, startSingleDownload} from "./background/downloads.js";
import {broadcastToMoodleTabs} from "./background/moodle_broadcast.js";
import {notify} from "./background/notifications.js";
import {runScheduledUpdate} from "./background/updaters.js";

const LOGIN_SCRIPT_WATCHED_KEYS = new Set(["quick_login", "enable_login", "external_enable"]);

function isVersionOlder(current: string, target: string): boolean {
	const a = current.split(".").map((n) => parseInt(n, 10) || 0);
	const b = target.split(".").map((n) => parseInt(n, 10) || 0);
	const len = Math.max(a.length, b.length);
	for (let i = 0; i < len; i++) {
		const av = a[i] ?? 0;
		const bv = b[i] ?? 0;
		if (av !== bv) return av < bv;
	}
	return false;
}

const CLOUD_SYNC_WATCHED_KEYS = new Set([
	"grades",
	"user_agenda",
	"moodle_cal_prop",
	"moodle_cal_finished",
	"cs_cal_finished",
	"webwork_cal_courses",
	"webwork_cal_events",
	"pinned_assignments",
	"moodle_cal_courses",
	"moodle_cal_max",
]);

async function syncCloudAlarm(enabled: boolean): Promise<void> {
	if (enabled) {
		await chrome.alarms.create("TE_cloud_sync", {delayInMinutes: 2, periodInMinutes: 30});
	} else {
		await chrome.alarms.clear("TE_cloud_sync");
		await chrome.alarms.clear(DEFERRED_SYNC_ALARM_NAME);
	}
}

async function initializeExtension(): Promise<void> {
	await chrome.alarms.create("TE_update_info", {delayInMinutes: 1, periodInMinutes: 60});
	const {cloud_sync_enabled = false} = (await chrome.storage.local.get({cloud_sync_enabled: false})) as {
		cloud_sync_enabled?: boolean;
	};
	await syncCloudAlarm(Boolean(cloud_sync_enabled));
	await syncMicrosoftLoginScript();
	await setStorage({bus_alerts: [], dl_queue: [], dl_current: 0}, "init");
}

function normalizeLegacyGrades(courses: CalculatorCourse[]): CalculatorCourse[] {
	const seen = new Set<string>();
	return courses.map((course) => {
		const baseId = generateCalculatorCourseId(course.num, course.year, course.semester);
		let id = baseId;
		let i = 1;
		while (seen.has(id)) {
			id = `${baseId}_${i++}`;
		}
		seen.add(id);
		return {...course, id};
	});
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	switch (message?.mess_t) {
		case "TE_cloud_sync_now":
			TE_cloudSync("manual")
				.then(sendResponse)
				.catch((err) => {
					console.error("TechniOne: manual cloud sync failed", err);
					sendResponse({
						at: Date.now(),
						ok: false,
						error: err instanceof Error ? err.message : "unknown_error",
						reason: "manual",
						counts: null,
						sources: null,
					} satisfies CloudSyncStatus);
				});
			return true;

		case "TE_cloud_pull_now":
			TE_pullFromCloud()
				.then(sendResponse)
				.catch((err) => {
					console.error("TechniOne: cloud pull failed", err);
					sendResponse({
						at: Date.now(),
						ok: false,
						error: err instanceof Error ? err.message : "unknown_error",
						reason: "pull",
						counts: null,
						sources: null,
					} satisfies CloudSyncStatus);
				});
			return true;

		case "TE_cloud_wipe_now":
			TE_wipeCloudData()
				.then(sendResponse)
				.catch((err) => {
					console.error("TechniOne: cloud wipe failed", err);
					sendResponse({ok: false, error: err instanceof Error ? err.message : "unknown_error"});
				});
			return true;

		case "TE_cloud_assignment_action":
			TE_pushAssignmentAction(String(message.uid ?? ""), message.action as CloudPendingActionType)
				.then(sendResponse)
				.catch((err) => {
					console.error("TechniOne: cloud assignment action failed", err);
					sendResponse({ok: false, error: err instanceof Error ? err.message : "unknown_error"});
				});
			return true;

		case "TE_cloud_sync_test":
			TE_testCloudConnection(String(message.url ?? ""), String(message.token ?? ""))
				.then(sendResponse)
				.catch((err) => {
					console.error("TechniOne: cloud test failed", err);
					sendResponse({ok: false, error: err instanceof Error ? err.message : "unknown_error"});
				});
			return true;

		case "TE_grades_sync_now":
			TE_syncGrades({
				allowLoginTab: Boolean(message.allowLoginTab),
				reason: typeof message.reason === "string" ? message.reason : "manual",
			})
				.then(sendResponse)
				.catch((err) => {
					console.error("TechniOne: grades sync failed", err);
					sendResponse({
						at: Date.now(),
						ok: false,
						error: err instanceof Error ? err.message : "unknown_error",
						totalCourses: 0,
						gradedCourses: 0,
						added: 0,
						updated: 0,
						changed: false,
					} satisfies GradesSyncResult);
				});
			return true;

		case "TE_update_info_now":
			runScheduledUpdate({forceWebwork: Boolean(message.forceWebwork)})
				.then(sendResponse)
				.catch((err) => {
					console.error("TechniOne: manual update failed", err);
					sendResponse({
						ok: false,
						moodleAttempted: false,
						moodleLoginOk: false,
						moodleCalPropOk: false,
						moodleCourseCount: 0,
						webworkAttempted: false,
						webworkCourseCount: 0,
						webworkEventCount: 0,
					});
				});
			return true;

		case "TE_toggle_bus_alert":
			toggleBusAlert(String(message.lineNumber ?? ""))
				.then((alerts) => sendResponse({ok: true, alerts}))
				.catch(() => sendResponse({ok: false, alerts: []}));
			return true;

		case "TE_shut_bus_alerts":
			shutBusAlerts()
				.then(() => sendResponse({ok: true}))
				.catch(() => sendResponse({ok: false}));
			return true;

		case "single_download":
			void startSingleDownload(String(message.link ?? ""), String(message.name ?? ""));
			return false;

		case "multi_download":
			void enqueueDownloads(message.chunk as DownloadItem);
			return false;

		case "silent_notification":
			void notify(String(message.message ?? ""), true);
			return false;

		case "loud_notification":
			void notify(String(message.message ?? ""), false);
			return false;

		case "TE_moodle_preset_colour":
		case "TE_moodle_custom_colour":
		case "TE_moodle_darkMode":
			void broadcastToMoodleTabs(message);
			return false;

		default:
			return false;
	}
});

chrome.storage.onChanged.addListener((changes, areaName) => {
	if (areaName !== "local") return;
	for (const key of Object.keys(changes)) {
		if (LOGIN_SCRIPT_WATCHED_KEYS.has(key)) {
			void syncMicrosoftLoginScript();
			break;
		}
	}
	if (Object.hasOwn(changes, "cloud_sync_enabled")) {
		const enabled = Boolean(changes.cloud_sync_enabled.newValue);
		void syncCloudAlarm(enabled);
		if (enabled) TE_scheduleCloudSync();
		return;
	}
	for (const key of Object.keys(changes)) {
		if (CLOUD_SYNC_WATCHED_KEYS.has(key)) {
			void chrome.storage.local.get({cloud_sync_enabled: false}).then((res) => {
				if (res.cloud_sync_enabled) TE_scheduleCloudSync();
			});
			return;
		}
	}
});

chrome.permissions.onAdded.addListener(() => {
	void syncMicrosoftLoginScript();
});

chrome.permissions.onRemoved.addListener(() => {
	void syncMicrosoftLoginScript();
});

chrome.downloads.onChanged.addListener((delta) => {
	void handleDownloadChanged(delta);
});

chrome.alarms.onAlarm.addListener((alarm) => {
	switch (alarm.name) {
		case "TE_update_info":
			void (async () => {
				await runScheduledUpdate();
				const {cloud_sync_enabled = false} = (await chrome.storage.local.get({cloud_sync_enabled: false})) as {
					cloud_sync_enabled?: boolean;
				};
				if (cloud_sync_enabled) {
					await TE_cloudSync("update_info");
				}
			})();
			break;
		case "TE_cloud_sync":
			void TE_cloudSync("alarm");
			break;
		case DEFERRED_SYNC_ALARM_NAME:
			void (async () => {
				const {cloud_sync_enabled = false} = (await chrome.storage.local.get({cloud_sync_enabled: false})) as {
					cloud_sync_enabled?: boolean;
				};
				if (cloud_sync_enabled) {
					await TE_cloudSync("storage_change");
				}
			})();
			break;
		case BUS_ALARM_NAME:
			void checkBusAlerts();
			break;
		default:
			console.warn("TechniOne: unknown alarm", alarm.name);
	}
});

chrome.runtime.onInstalled.addListener((details) => {
	void (async () => {
		if (details.reason === "install") {
			console.log("TechniOne: installed");
		} else if (details.reason === "update" && details.previousVersion) {
			const legacy = (await chrome.storage.local.get({
				dark_mode: undefined,
				grades: [],
			})) as {dark_mode?: boolean; grades: CalculatorCourse[]};

			if (isVersionOlder(details.previousVersion, "4.5.0") && typeof legacy.dark_mode === "boolean") {
				await setStorage({theme: legacy.dark_mode ? "dark" : "light"}, "migrate450");
			}
			if (
				isVersionOlder(details.previousVersion, "4.6.0") &&
				Array.isArray(legacy.grades) &&
				legacy.grades.length > 0
			) {
				await setStorage({grades: normalizeLegacyGrades(legacy.grades)}, "migrate460");
			}
			if (isVersionOlder(details.previousVersion, "4.7.1")) {
				await setStorage({moodle_cal_prop: ""}, "migrate471");
			}
		}
		await initializeExtension();
	})();
});

chrome.runtime.onStartup.addListener(() => {
	void initializeExtension();
});
