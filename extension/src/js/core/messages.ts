export type RuntimeMessage =
	| {mess_t: "single_download"; link: string; name: string}
	| {mess_t: "multi_download"; chunk: DownloadItem}
	| {mess_t: "silent_notification"; message: string}
	| {mess_t: "loud_notification"; message: string}
	| {mess_t: "TE_moodle_preset_colour"; angle: number; source: StorageData["moodle_colour_source"]}
	| {mess_t: "TE_moodle_custom_colour"; colour: string; source: StorageData["moodle_colour_source"]}
	| {mess_t: "TE_moodle_darkMode"}
	| {mess_t: "TE_cloud_sync_now"}
	| {mess_t: "TE_cloud_pull_now"}
	| {mess_t: "TE_cloud_wipe_now"}
	| {mess_t: "TE_cloud_assignment_action"; uid: string; action: CloudPendingActionType}
	| {mess_t: "TE_cloud_sync_test"; url: string; token: string}
	| {mess_t: "TE_grades_sync_now"; allowLoginTab?: boolean; reason?: string}
	| {mess_t: "TE_update_info_now"; forceWebwork?: boolean}
	| {mess_t: "TE_toggle_bus_alert"; lineNumber: string}
	| {mess_t: "TE_shut_bus_alerts"}
	| {mess_t: "audio notification"; volume: number}
	| {mess_t: "DOMParser"; data: string; dataNeeded: string[]};

export async function sendBgMessage<T = unknown>(message: RuntimeMessage): Promise<T> {
	return (await chrome.runtime.sendMessage(message)) as T;
}
