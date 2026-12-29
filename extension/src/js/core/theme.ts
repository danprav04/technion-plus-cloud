import {resolveTheme} from "../utils.js";

let initialized = false;

export function initThemeSync(): void {
	if (initialized) return;
	initialized = true;

	let currentPref: string = "auto";
	const apply = (pref: string) => {
		currentPref = pref || "auto";
		resolveTheme(currentPref);
	};

	void chrome.storage.local.get({theme: "auto"}).then((data) => {
		apply(typeof data.theme === "string" ? data.theme : "auto");
	});

	chrome.storage.onChanged.addListener((changes, areaName) => {
		if (areaName === "local" && changes.theme) {
			apply(typeof changes.theme.newValue === "string" ? changes.theme.newValue : "auto");
		}
	});

	const mq = window.matchMedia("(prefers-color-scheme: dark)");
	mq.addEventListener("change", () => {
		if (currentPref === "auto" || currentPref === "system") {
			resolveTheme(currentPref);
		}
	});
}
