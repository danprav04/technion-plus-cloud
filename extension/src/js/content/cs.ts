(function () {
	function addCourseWebsiteLinks(): void {
		const rows = document.querySelectorAll("center > br + table > tbody > tr");
		if (rows.length < 2 || rows[1].getAttribute("bgcolor") === "yellow") return;

		const th = document.createElement("th");
		th.textContent = "אתר הקורס";
		rows[0].appendChild(th);
		rows[rows.length - 1].children[0]?.setAttribute("colspan", "4");

		const style = document.createElement("style");
		style.textContent =
			".t1_course_link{display:inline-flex;align-items:center;justify-content:center;padding:2px 7px;border-radius:5px;background:#e0e7ff;color:#4349b8;text-decoration:none;font-size:11px;font-weight:600}.t1_course_link:hover{background:#c7d2fe}";
		document.head.append(style);

		const cookie = window.location.toString().split("settings_courses/")[1] ?? "";
		for (let i = 1; i < rows.length - 1; i++) {
			const td = document.createElement("td");
			td.style.cssText = "text-align:center;vertical-align:middle;";
			const link = document.createElement("a");
			link.className = "t1_course_link";
			link.title = "מעבר לאתר הקורס";
			link.textContent = "פתח";
			link.href = `https://grades.cs.technion.ac.il/${rows[i].children[0]?.textContent ?? ""}/${cookie}`;
			td.append(link);
			rows[i].append(td);
		}
	}

	function addCopyPasswordButton(): void {
		const icsLink = document.querySelector<HTMLAnchorElement>("a.ics");
		const icsDiv = document.querySelector<HTMLDivElement>("div.ics");
		if (!icsLink || !icsDiv) return;

		const password = icsLink.href.slice(-14);
		const copyBtn = document.createElement("a");
		copyBtn.className = "tplus_download";
		copyBtn.textContent = "העתק סיסמת יומן";
		copyBtn.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(password);
				copyBtn.textContent = "הסיסמה הועתקה!";
			} catch (err) {
				copyBtn.textContent = "שגיאה בהעתקה";
				console.error("TechniOne: failed copying GR++ ICS password", err);
			}
		});
		icsDiv.prepend(copyBtn);
	}

	function enrichTabNames(): void {
		const currentTab = document.querySelector<HTMLSpanElement>("div > table > tbody > tr > td > span");
		const restTabs = Array.from(
			document.querySelectorAll<HTMLAnchorElement>("div > table > tbody > tr > td > div > a")
		);
		const allTabs: HTMLElement[] = currentTab ? [...restTabs, currentTab] : restTabs;
		if (allTabs.length === 0) return;

		for (const tab of allTabs) {
			const num = tab.textContent?.trim();
			const title = num
				? document.querySelector<HTMLElement>(`#c${num} span.black-text > strong`)?.textContent
				: null;
			if (!title) continue;
			tab.textContent = `${num} - ${title}`;
			tab.style.cssText = `white-space:nowrap;max-width:calc((90vw - 350px) / ${allTabs.length});text-overflow:ellipsis;overflow-x:hidden;display:block;min-width:9ch;`;
		}
	}

	const section = window.location.toString().split("/")[3] ?? "";
	if (section === "settings_courses") addCourseWebsiteLinks();
	else if (section === "settings_auto_update") addCopyPasswordButton();
	else if (/\d{8}/.test(section)) enrichTabNames();
})();
