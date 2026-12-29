(function () {
	const clean = (s: string) => s.replace(/[^a-zA-Z\u05d0-\u05ea0-9\-_ ]/g, "").trim();
	const cleanFile = (s: string) => s.replace(/[^a-zA-Z\u05d0-\u05ea0-9\-_. ]/g, "").trim();

	function createDownloadButton(
		fileLinks: [string, string][],
		parent: HTMLElement,
		label: string,
		groupIndex: number
	): void {
		if (fileLinks.length === 0) return;
		const btn = document.createElement("a");
		btn.className = "tplus_download";
		btn.textContent = `${label === "הכל" ? "הורדת כל הקבצים" : `הורדת ${label}`} (${fileLinks.length})`;

		btn.addEventListener("click", async () => {
			const isWebcourse = location.hostname.includes("webcourse");
			const pagePrefix = location.href.includes("ho_")
				? `${clean(decodeURIComponent(decodeURIComponent(location.href.split("ho_")[1].split(".html")[0])))}/`
				: "";

			const titleEl = document.querySelector<HTMLSpanElement>(".titlebarname span");
			const rawTitle =
				titleEl?.querySelector(".lang-en")?.textContent?.trim() ??
				titleEl?.textContent?.trim() ??
				document.documentElement.getAttribute("data-course")?.trim() ??
				"Course";
			const courseTitle = clean(rawTitle.replace(/\./g, " "));
			const useSubfolders =
				document.querySelector<HTMLInputElement>(`#tplus_sub_${groupIndex}`)?.checked ?? false;

			const list = fileLinks.map(([href, ticketTitle]) => {
				const sub = useSubfolders ? `${clean(ticketTitle)}/` : "";
				if (isWebcourse) {
					const lastPart = href.split("/").pop()?.split("?")[0] ?? "file";
					return {u: href, n: `${courseTitle}/${pagePrefix}${sub}${cleanFile(decodeURIComponent(lastPart))}`};
				}
				const fileName = decodeURIComponent(href.split("/WCFiles/")[1] ?? "file");
				return {u: fileName, n: `${courseTitle}/${pagePrefix}${sub}${cleanFile(fileName)}`};
			});

			const subPre = isWebcourse
				? ""
				: `${decodeURIComponent(fileLinks[0][0]).split("?")[1]?.split("/WCFiles/")[0] ?? ""}/WCFiles/`;
			const chunk: DownloadItem = {sys: isWebcourse ? 3 : 2, sub_pre: subPre, list};
			await chrome.runtime.sendMessage({mess_t: "multi_download", chunk});
		});

		parent.append(btn);
	}

	document.querySelectorAll<HTMLAnchorElement>('a[target="wc_output"]').forEach((a) => {
		a.target = "_blank";
	});

	if (!/h[ow](_.*)?\.html/.test(location.href)) return;

	const containers = document.querySelectorAll(".tickets");
	containers.forEach((containerEl, i) => {
		const pdf: [string, string][] = [];
		const ppt: [string, string][] = [];
		const doc: [string, string][] = [];
		const zip: [string, string][] = [];
		const other: [string, string][] = [];

		for (const ticket of containerEl.querySelectorAll(".ticket")) {
			const title = ticket.querySelector("h2")?.textContent ?? "";
			for (const link of ticket.querySelectorAll("a")) {
				const href = link.getAttribute("href") ?? "";
				if (/\.pdf&COOKIE=.+$/i.test(href)) pdf.push([href, title]);
				else if (/\.(ppt|pptx|pps|ppsx)&COOKIE=.+$/i.test(href)) ppt.push([href, title]);
				else if (/\.(doc|docx)&COOKIE=.+$/i.test(href)) doc.push([href, title]);
				else if (/\.zip&COOKIE=.+$/i.test(href)) zip.push([href, title]);
				else if (/\/WCFiles\/.+&COOKIE=.+$/i.test(href)) other.push([href, title]);
			}
		}

		const all = [...pdf, ...ppt, ...doc, ...zip, ...other];
		if (all.length === 0) return;

		const wrapper = document.createElement("div");
		wrapper.className = "tplus_fieldset";
		const fieldset = document.createElement("fieldset");
		const legend = document.createElement("legend");
		legend.textContent = "TechniOne";
		const flex = document.createElement("div");
		flex.className = "tplus_flex";

		const groups: {links: [string, string][]; label: string}[] = [
			{links: pdf, label: "PDF"},
			{links: ppt, label: "PowerPoint"},
			{links: doc, label: "Word"},
			{links: zip, label: "ZIP"},
		];
		if (all.length > Math.max(...groups.map((g) => g.links.length))) {
			createDownloadButton(all, flex, "הכל", i);
		}
		groups.forEach((g) => createDownloadButton(g.links, flex, g.label, i));

		const label = document.createElement("label");
		label.className = "tplus_download";
		const cb = document.createElement("input");
		cb.type = "checkbox";
		cb.id = `tplus_sub_${i}`;
		const span = document.createElement("span");
		span.textContent = "הפרדה לתיקיות לפי כותרת";
		label.append(cb, span);
		flex.append(label);

		fieldset.append(legend, flex);
		wrapper.append(fieldset);
		containerEl.prepend(wrapper);
	});
})();
