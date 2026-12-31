import {useEffect, useState} from "preact/hooks";
import {reverseString, xorStrings} from "../utils.js";

export const DEFAULT_FILTER_TOGGLES: MoodleFilterToggles = {
	appeals: false,
	zooms: false,
	attendance: false,
	reserveDuty: false,
};

export const STORAGE_DEFAULTS: StorageData = {
	username: "",
	email_server: true,
	uidn_arr: ["", ""],
	maor_p: "",
	phrase: "",
	term: "",
	enable_login: false,
	quick_login: true,
	external_user: false,
	external_enable: false,

	theme: "auto",
	email_preference: "gmail",
	custom_name: "",
	custom_link: "",

	moodle_dark_mode: false,
	moodle_colour_source: "default",
	moodle_colour_angle: 120,
	moodle_custom_colour: "#86c232",

	hw_alerts: true,
	alerts_sound: true,
	notif_vol: 1,

	user_agenda: {},
	pinned_assignments: [],
	cal_seen: 0,
	filter_toggles: DEFAULT_FILTER_TOGGLES,

	moodle_cal_enabled: true,
	moodle_cal_prop: "",
	moodle_cal_max: 0,
	moodle_cal_courses: {},
	moodle_cal_finished: [],

	cs_cal_enabled: false,
	cs_cal_pass: "",
	cs_cal_update: 0,
	cs_cal_seen: {},
	cs_cal_finished: [],

	webwork_cal_enabled: false,
	webwork_cal_update: 0,
	webwork_cal_courses: {},
	webwork_cal_events: {},

	panopto_save: true,
	panopto_speed: 1,
	panopto_dark_mode: false,
	panopto_return_backwards: false,
	panopto_floating_speed: true,
	panopto_scroll_volume: true,
	panopto_volume_boost: false,
	panopto_speed_boost: true,
	panopto_hide_thumbnails: false,
	panopto_hide_sidebar: false,

	bus_alerts: [],
	bus_station: 41205,
	bus_time: 10,
	allow_timings: false,

	grades: [],
	grades_sync_last: null,
	grades_points_cache: {},
	grades_catalog_cache: {},
	sap_course_names_cache: {},
	webwork_keepalive: true,
	sap_hist: false,
	dl_current: 0,
	dl_queue: [],

	cloud_sync_enabled: false,
	cloud_sync_url: "",
	cloud_sync_token: "",
	cloud_sync_last: null,
	cloud_sync_lock: 0,
	cloud_autonomous_moodle: false,
	cloud_assignments_cache: [],
	cloud_local_actions: {},
};

export const TRANSIENT_BACKUP_KEYS = new Set([
	"dl_queue",
	"dl_current",
	"bus_alerts",
	"cloud_sync_lock",
	"cloud_assignments_cache",
	"cloud_local_actions",
]);
export const SECRET_BACKUP_KEYS = new Set([
	"uidn_arr",
	"maor_p",
	"phrase",
	"term",
	"moodle_cal_prop",
	"cs_cal_pass",
	"cloud_sync_token",
]);
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export async function getStorage<K extends keyof StorageData>(keys: K[]): Promise<Pick<StorageData, K>> {
	const defaults = {} as Pick<StorageData, K>;
	for (const key of keys) {
		defaults[key] = STORAGE_DEFAULTS[key];
	}
	return (await chrome.storage.local.get(defaults)) as Pick<StorageData, K>;
}

export async function setStorage(data: Partial<StorageData>, caller = "storage"): Promise<void> {
	try {
		await chrome.storage.local.set(data);
	} catch (err) {
		console.error(`TechniOne: failed writing storage (${caller})`, err);
		throw err;
	}
}

export function useStorage<K extends keyof StorageData>(keys: K[]): [Pick<StorageData, K>, boolean] {
	const keysSignature = keys.join(",");
	const [data, setData] = useState<Pick<StorageData, K>>(() => {
		const initial = {} as Pick<StorageData, K>;
		for (const key of keys) {
			initial[key] = STORAGE_DEFAULTS[key];
		}
		return initial;
	});
	const [ready, setReady] = useState(false);

	useEffect(() => {
		const keyList = keysSignature.split(",") as K[];
		const keySet = new Set<string>(keyList);
		let active = true;

		void getStorage(keyList).then((result) => {
			if (!active) return;
			setData(result);
			setReady(true);
		});

		const onChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
			if (areaName !== "local") return;
			let matched = false;
			const next: Partial<Pick<StorageData, K>> = {};
			for (const [k, change] of Object.entries(changes)) {
				if (keySet.has(k)) {
					matched = true;
					(next as Record<string, unknown>)[k] =
						change.newValue === undefined ? STORAGE_DEFAULTS[k as K] : change.newValue;
				}
			}
			if (matched) {
				setData((prev) => ({...prev, ...next}));
			}
		};

		chrome.storage.onChanged.addListener(onChanged);
		return () => {
			active = false;
			chrome.storage.onChanged.removeListener(onChanged);
		};
	}, [keysSignature]);

	return [data, ready];
}

// Legacy-compatible XOR encoding so existing Technion++ credentials & JSON backups remain 100% interchangeable.
export function encodeLegacySecret(plain: string): [string, string] {
	const chars = plain.split("");
	const mask: string[] = [];
	const printableAscii = /^[ -~]*$/;
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,.";
	for (let i = 0; i < chars.length; i++) {
		let attempts = 0;
		while (attempts < 256) {
			attempts++;
			mask[i] = alphabet.charAt(Math.floor(alphabet.length * Math.random()));
			const encoded = String.fromCharCode(plain.charCodeAt(i) ^ mask[i].charCodeAt(0));
			if (printableAscii.test(encoded)) {
				chars[i] = encoded;
				break;
			}
		}
		if (attempts >= 256) {
			mask[i] = "\0";
			chars[i] = plain[i];
		}
	}
	return [chars.join(""), mask.join("")];
}

export function decodeLegacyPassword(term: string, phrase: string, key: string): string {
	if (!term && !phrase) return "";
	return reverseString(xorStrings(`${term}${phrase}`, key));
}

export function encodeLegacyPassword(password: string): {term: string; phrase: string; maor_p: string} {
	if (!password) return {term: "", phrase: "", maor_p: ""};
	for (let i = 0; i < 16; i++) {
		const [encoded, key] = encodeLegacySecret(reverseString(password));
		const mid = Math.floor(encoded.length / 2);
		const term = encoded.slice(0, mid);
		const phrase = encoded.slice(mid);
		if (decodeLegacyPassword(term, phrase, key) === password) {
			return {term, phrase, maor_p: key};
		}
	}
	const fallback = reverseString(password);
	const mid = Math.floor(fallback.length / 2);
	return {term: fallback.slice(0, mid), phrase: fallback.slice(mid), maor_p: "\0".repeat(fallback.length)};
}

export function decodeLegacyId(uidnArr: [string, string]): string {
	if (!uidnArr || (!uidnArr[0] && !uidnArr[1])) return "";
	return reverseString(xorStrings(String(uidnArr[0] ?? ""), String(uidnArr[1] ?? "")));
}

export function encodeLegacyId(idn: string): [string, string] {
	if (!idn) return ["", ""];
	return encodeLegacySecret(reverseString(idn));
}

export function sanitizeBackupPayload(
	raw: Record<string, unknown>,
	options: {includeSecrets?: boolean} = {}
): Record<string, unknown> {
	const includeSecrets = options.includeSecrets ?? true;
	const cleaned: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (TRANSIENT_BACKUP_KEYS.has(key) || UNSAFE_OBJECT_KEYS.has(key)) continue;
		if (!includeSecrets && SECRET_BACKUP_KEYS.has(key)) continue;
		cleaned[key] = value;
	}
	return cleaned;
}

export async function exportBackupJson(options: {includeSecrets?: boolean} = {}): Promise<string> {
	const includeSecrets = options.includeSecrets ?? false;
	const all = (await chrome.storage.local.get(null)) as Record<string, unknown>;
	const payload = {
		app: "TechniOne",
		format: 1,
		includesSecrets: includeSecrets,
		exportedAt: new Date().toISOString(),
		version: chrome.runtime.getManifest().version,
		data: sanitizeBackupPayload(all, {includeSecrets}),
	};
	return JSON.stringify(payload, null, 2);
}

export async function importBackupJson(rawText: string): Promise<number> {
	const parsed = JSON.parse(rawText) as unknown;
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("invalid_backup");
	}
	const record = parsed as Record<string, unknown>;
	// Support both wrapped `{ data: {...} }` backups and flat Technion++ storage dumps.
	const dataCandidate =
		record.data && typeof record.data === "object" && !Array.isArray(record.data)
			? (record.data as Record<string, unknown>)
			: record;
	const cleaned = sanitizeBackupPayload(dataCandidate);
	const count = Object.keys(cleaned).length;
	if (count === 0) throw new Error("empty_backup");
	await chrome.storage.local.set(cleaned);
	return count;
}
