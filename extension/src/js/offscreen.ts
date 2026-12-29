import {parseHtmlSafely} from "./utils.js";

function extractCourseLink(el: Element): string {
	const anchorHref = el.querySelector<HTMLAnchorElement>("a[href*='course/view.php']")?.getAttribute("href");
	if (anchorHref) return anchorHref;
	const onclick = el.getAttribute("data-tpp-onclick") ?? el.getAttribute("onClick") ?? "";
	const quoted = onclick.match(/['"]((?:https?:\/\/|\/)[^'"]*course\/view\.php[^'"]*)['"]/i)?.[1];
	if (quoted) return quoted;
	return (onclick.split("='")[1] ?? "").replace(/['");\s]+$/, "");
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (message?.mess_t === "audio notification") {
		const audio = new Audio(chrome.runtime.getURL("resources/notification.mp3"));
		audio.volume = typeof message.volume === "number" ? message.volume : 1;
		let responded = false;
		const finish = () => {
			if (responded) return;
			responded = true;
			sendResponse({ok: true});
		};
		const fallbackTimer = setTimeout(finish, 4_000);
		audio.addEventListener("ended", () => {
			clearTimeout(fallbackTimer);
			finish();
		});
		audio.addEventListener("error", () => {
			clearTimeout(fallbackTimer);
			finish();
		});
		void audio.play().catch(() => {
			clearTimeout(fallbackTimer);
			finish();
		});
		return true;
	}

	if (message?.mess_t !== "DOMParser") return false;

	const doc = parseHtmlSafely(String(message.data ?? ""));
	const courseList = Array.from(doc.querySelectorAll(".tilecontainer"));

	const extractors: Record<string, () => unknown> = {
		CourseNames: () => courseList.map((c) => c.querySelector("h3")?.textContent?.trim() ?? ""),
		CourseLinks: () => courseList.map(extractCourseLink),
		WebworkForm: () => {
			const form = doc.querySelector("form");
			if (!form) return null;
			const data: Record<string, string> = {};
			for (const el of Array.from(form.elements) as HTMLInputElement[]) {
				if (!el.name) continue;
				if ((el.type === "checkbox" || el.type === "radio") && !el.checked) continue;
				data[el.name] = el.value;
			}
			return {action: form.getAttribute("action") || form.action, data};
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
				href: a.getAttribute("href") ?? a.href,
			})),
		SessionKey: () => doc.querySelector<HTMLInputElement>("[name='sesskey']")?.value,
		GenerateUrlValue: () => doc.querySelector<HTMLInputElement>("[name='generateurl']")?.value,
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
