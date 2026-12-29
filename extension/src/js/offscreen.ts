import {parseHtmlSafely} from "./utils.js";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (message?.mess_t === "audio notification") {
		const audio = new Audio(chrome.runtime.getURL("../resources/notification.mp3"));
		audio.volume = typeof message.volume === "number" ? message.volume : 1;
		void audio.play().catch(() => {});
		return false;
	}

	if (message?.mess_t !== "DOMParser") return false;

	const doc = parseHtmlSafely(String(message.data ?? ""));
	const courseList = Array.from(doc.querySelectorAll(".tilecontainer"));

	const extractors: Record<string, () => unknown> = {
		CourseNames: () => courseList.map((c) => c.querySelector("h3")?.textContent ?? ""),
		CourseLinks: () =>
			courseList.map(
				(c) => (c.getAttribute("data-tpp-onclick") ?? c.getAttribute("onClick") ?? "").split("='")[1] ?? ""
			),
		WebworkForm: () => {
			const form = doc.querySelector("form");
			if (!form) return null;
			const data: Record<string, string> = {};
			for (const el of Array.from(form.elements) as HTMLInputElement[]) {
				if (!el.name) continue;
				if ((el.type === "checkbox" || el.type === "radio") && !el.checked) continue;
				data[el.name] = el.value;
			}
			return {action: form.action, data};
		},
		WebworkMissions: () => {
			const container = doc.getElementById("set-list-container");
			if (!container) return [];
			return Array.from(container.querySelectorAll("li > div.ms-3.me-auto")).map((m) => ({
				name:
					m.querySelector("a.fw-bold")?.textContent?.trim() ??
					m.querySelector("div > span.set-id-tooltip")?.textContent?.trim() ??
					"מטלה ללא שם",
				due: m.querySelector("div.font-sm")?.textContent?.trim() ?? "אין תאריך הגשה",
			}));
		},
		WebworkLinks: () =>
			Array.from(doc.querySelectorAll<HTMLAnchorElement>(".mod_index .lastcol a")).map((a) => ({
				text: a.textContent ?? "",
				href: a.href,
			})),
		SessionKey: () => doc.querySelector<HTMLInputElement>("[name='sesskey']")?.value,
		CalendarURL: () => doc.querySelector<HTMLInputElement>("#calendarexporturl")?.value,
		UserText: () => doc.querySelector(".usertext")?.textContent,
		HWList: () => doc.activeElement?.innerHTML.split("BEGIN:VEVENT") ?? [],
	};

	const result: Record<string, unknown> = {};
	for (const key of (message.dataNeeded ?? []) as string[]) {
		const fn = extractors[key];
		if (!fn) continue;
		const val = fn();
		if (val !== undefined) result[key] = val;
	}
	sendResponse(result);
	return true;
});
