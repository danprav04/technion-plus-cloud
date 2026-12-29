(async function () {
	const MOODLE_LOGO = chrome.runtime.getURL("icons/technione/icon.svg");
	const DOWNLOAD_ICON = chrome.runtime.getURL("icons/download.svg");

	function el<K extends keyof HTMLElementTagNameMap>(
		tag: K,
		parent: HTMLElement | null,
		className = "",
		attrs: Record<string, string> = {},
		text = "",
		prepend = false
	): HTMLElementTagNameMap[K] {
		const node = document.createElement(tag);
		if (className) node.className = className;
		for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
		if (text) node.textContent = text;
		if (parent) {
			if (prepend) parent.prepend(node);
			else parent.append(node);
		}
		return node;
	}

	function createDownloadLink(
		parent: HTMLElement,
		courseId: number,
		sectionId: number,
		label: string
	): HTMLAnchorElement {
		return el(
			"a",
			parent,
			sectionId ? "tplus_download_light" : "tplus_download",
			{
				href: `https://${location.hostname}/blocks/material_download/download_materialien.php?courseid=${courseId}&ccsectid=${sectionId}`,
			},
			label
		);
	}

	function isNumericOnly(raw: string): boolean {
		const trimmed = raw.trim();
		if (!trimmed) return true;
		if (!/(?:^|[\s\-–.,(/])(?:SM)?\d{5,8}(?=$|[\s\-–.,)/])/i.test(trimmed)) return false;
		const rest = trimmed
			.replace(/(?:^|[\s\-–.,(/])(?:חורף|אביב|קיץ)(?=$|[\s\-–.,)/])/g, " ")
			.replace(/(?:^|[\s\-–.,(/])(?:SM)?\d{5,8}(?=$|[\s\-–.,)/])/gi, " ")
			.replace(/(?:^|[\s\-–.,(/])(?:20\d{2}|19\d{2}|200|201|202)(?=$|[\s\-–.,)/])/g, " ")
			.replace(/[\s\-–.,()/]+/g, "")
			.trim();
		return rest.length === 0;
	}

	function parseHeading(raw: string): {num: string; name: string} | null {
		const cleaned = raw
			.replace(/[\u200e\u200f\u202a-\u202e]/g, "")
			.replace(/\s+/g, " ")
			.trim();
		if (!cleaned) return null;
		const noSem = cleaned.replace(/\s*[-–—]\s*(?:קיץ|חורף|אביב)(?=$|\s*[-–—])/g, "").trim();

		const patterns = [
			/^(?<cname>.+?)\s+[-–—]\s+(?<cnum>\d{5,8})(?:\s+[-–—]\s+.*)?$/,
			/^(?<cnum>\d{5,8})\s+[-–—]\s+(?<cname>.+?)$/,
			/^(?<cname>.+?)\s*\((?<cnum>\d{5,8})\)\s*$/,
		];
		for (const rx of patterns) {
			const g = rx.exec(noSem)?.groups;
			if (g?.cname && g?.cnum && !isNumericOnly(g.cname)) {
				return {num: g.cnum.trim(), name: g.cname.trim()};
			}
		}
		return null;
	}

	async function mergeCourseNames(incoming: Record<string, string>): Promise<void> {
		const {moodle_cal_courses} = (await chrome.storage.local.get({moodle_cal_courses: {}})) as Pick<
			StorageData,
			"moodle_cal_courses"
		>;
		const merged: Record<string, string> = {};
		for (const [k, v] of Object.entries(moodle_cal_courses ?? {})) {
			if (k && typeof v === "string" && !isNumericOnly(v)) merged[k] = v.trim();
		}
		for (const [k, v] of Object.entries(incoming)) {
			if (k && typeof v === "string" && !isNumericOnly(v)) merged[k] = v.trim();
		}
		if (Object.keys(merged).length > 0) {
			await chrome.storage.local.set({moodle_cal_courses: merged});
		}
	}

	async function buildSidebarCard(): Promise<HTMLDivElement | null> {
		const host = document.getElementById("block-region-side-pre");
		if (!host) return null;

		const section = el("section", host, "block block_material_download card mb-3 tplus_block", {}, "", true);
		const body = el("div", section, "card-body");

		const title = el(
			"h5",
			body,
			"card-title d-inline",
			{dir: "ltr", style: `background-image:url(${MOODLE_LOGO});`},
			"TechniOne"
		);
		title.style.fontWeight = "700";

		const linksGrid = el("div", body, "card-text mt-3", {
			style: "display:grid;text-align:center;grid-row-gap:0.5rem;padding-bottom:1rem;border-bottom:1px solid rgba(128,128,128,.3);",
		});

		const isMain = location.href.endsWith(".ac.il/");
		const actions = el("div", body, `card-text mt-3 tplus_main_actions${isMain ? "" : " tplus_course_actions"}`);

		const dmWrap = el("div", actions, "custom-control custom-switch", {
			id: "tp_darkMode_switch",
			style: "text-align:right",
		});
		const dmInput = el("input", dmWrap, "custom-control-input", {id: "tp_darkMode_input", type: "checkbox"});
		el("label", dmWrap, "custom-control-label", {id: "tp_darkMode_label", for: "tp_darkMode_input"}, "מצב לילה");

		const colourWrap = el("div", actions, "", {id: "tp_colour_switcher"});
		const colourSwitch = el("div", isMain ? colourWrap : actions, "custom-control custom-switch", {
			id: "tp_custom_colour_switch",
		});
		if (!isMain) actions.insertBefore(colourSwitch, colourWrap);
		const colourCheck = el("input", colourSwitch, "custom-control-input", {
			id: "tp_custom_colour_enabled",
			type: "checkbox",
		});
		el(
			"label",
			colourSwitch,
			"custom-control-label tplus_moodle_colour_label",
			{id: "tp_custom_colour_label", for: "tp_custom_colour_enabled"},
			"צבעי המודל"
		);
		if (isMain) el("span", colourWrap, "tplus_colour_separator", {"aria-hidden": "true"});

		const slider = el("input", colourWrap, "", {
			id: "tp_colour_slider",
			type: "range",
			min: "0",
			max: "330",
			step: "30",
			"aria-label": "צבע משני",
		});
		const picker = el("input", colourWrap, "", {
			id: "tp_custom_colour_input",
			type: "color",
			title: "צבע מותאם אישית",
		});

		const st = (await chrome.storage.local.get({
			moodle_dark_mode: false,
			moodle_colour_angle: 120,
			moodle_custom_colour: "#5e6ad2",
			moodle_colour_source: "default",
		})) as StorageData;

		dmInput.checked = st.moodle_dark_mode;
		slider.value = String(st.moodle_colour_angle);
		colourCheck.checked = st.moodle_colour_source !== "default";
		picker.value = st.moodle_custom_colour;

		dmInput.addEventListener("change", async () => {
			await chrome.storage.local.set({moodle_dark_mode: dmInput.checked});
			await chrome.runtime.sendMessage({mess_t: "TE_moodle_darkMode"});
		});

		slider.addEventListener("change", async () => {
			const angle = parseInt(slider.value, 10);
			await chrome.storage.local.set({
				moodle_colour_angle: angle,
				...(colourCheck.checked ? {moodle_colour_source: "preset"} : {}),
			});
			await chrome.runtime.sendMessage({
				mess_t: "TE_moodle_preset_colour",
				angle,
				source: colourCheck.checked ? "preset" : "default",
			});
		});

		colourCheck.addEventListener("change", async () => {
			const source: StorageData["moodle_colour_source"] = colourCheck.checked ? "preset" : "default";
			await chrome.storage.local.set({moodle_colour_source: source});
			await chrome.runtime.sendMessage({mess_t: "TE_moodle_custom_colour", colour: picker.value, source});
		});

		picker.addEventListener("input", async () => {
			await chrome.storage.local.set({moodle_custom_colour: picker.value});
			if (colourCheck.checked) {
				await chrome.storage.local.set({moodle_colour_source: "picker"});
				await chrome.runtime.sendMessage({
					mess_t: "TE_moodle_custom_colour",
					colour: picker.value,
					source: "picker",
				});
			}
		});

		const stops = Array.from(
			{length: 12},
			(_, i) => `hsl(${82 + 30 * i}, 100%, 25%) ${(100 * i) / 12}% ${(100 * (i + 1)) / 12}%`
		);
		slider.style.backgroundImage = `linear-gradient(to left, ${stops.join(", ")}) !important`;
		return linksGrid;
	}

	async function enhancePage(): Promise<void> {
		if (location.href.split("?")[0].endsWith(".pdf")) return;

		if (location.href.endsWith(".ac.il/")) {
			if (document.querySelector(".usermenu > .login")) return;
			const linksGrid = await buildSidebarCard();
			const container = document.getElementById("coursecontentcollapseid15");
			if (linksGrid && container) {
				const cardBody = linksGrid.parentElement as HTMLElement;
				const cardSection = cardBody.parentElement as HTMLElement;
				linksGrid.remove();
				container.prepend(cardSection);
				cardBody.style.padding = "8px";
				const actions = cardBody.querySelector(".tplus_main_actions");
				const h5 = cardBody.querySelector("h5");
				if (actions && h5) {
					actions.appendChild(h5);
					h5.style.flex = "0 0 200px";
					actions.classList.remove("mt-3");
				}
			}

			const found: Record<string, string> = {};
			for (const tile of document.querySelectorAll<HTMLDivElement>(".tilecontainer")) {
				const h3 = tile.querySelector("figcaption h3");
				const parsed = parseHeading(h3?.textContent ?? "");
				if (!parsed || !h3?.parentElement) continue;
				found[parsed.num] = parsed.name;

				const wrap = document.createElement("div");
				h3.parentElement.prepend(wrap);
				const courseId = parseInt(tile.getAttribute("onClick")?.split("?id=")[1] ?? "", 10);
				if (Number.isFinite(courseId)) {
					const dl = createDownloadLink(wrap, courseId, 0, "");
					dl.style.backgroundImage = `url(${DOWNLOAD_ICON})`;
				}
			}
			if (Object.keys(found).length > 0) await mergeCourseNames(found);
			return;
		}

		const moodleClass = Array.from(document.body.classList).find((c) => c.startsWith("course-"));
		const moodleId = parseInt(moodleClass?.split("-")[1] ?? "", 10);
		if (!Number.isFinite(moodleId)) return;

		const linksGrid = await buildSidebarCard();
		const titleMatch = document.title.match(/(?<cname>.+)\s-\s(?<csemester>.+)\s-\s(?<cnum>[0-9]+)/);
		const parsedTitle = parseHeading(document.title);
		if (parsedTitle) await mergeCourseNames({[parsedTitle.num]: parsedTitle.name});

		const courseNum = titleMatch?.groups?.cnum?.trim() ?? parsedTitle?.num;
		if (linksGrid && courseNum) {
			createDownloadLink(linksGrid, moodleId, 0, "הורדת כל הקבצים בקורס");
			const semMap: Record<string, string> = {"חורף": "200", "אביב": "201", "קיץ": "202"};
			const sem = semMap[titleMatch?.groups?.csemester ?? ""] ?? "200";
			el(
				"a",
				linksGrid,
				"tplus_download",
				{
					href: `https://portalex.technion.ac.il/ovv/?sap-theme=sap_belize&sap-language=HE&sap-ui-language=HE#/details/2026/${sem}/SM/${courseNum}`,
					target: "_blank",
				},
				"דף הקורס ב־SAP"
			);

			const st = (await chrome.storage.local.get({videos_data: {}, videos_courses: []})) as Pick<
				StorageData,
				"videos_data" | "videos_courses"
			>;
			const shortNum = courseNum.substring(1, 4) + courseNum.substring(5, 8);
			const matched = st.videos_courses.find((c) => c.join(" ").includes(shortNum));
			const videos = matched ? st.videos_data[matched[0]] : undefined;
			videos?.forEach((v, i) => {
				const base = v.t > 0 ? ["הרצאה", "תרגול"][v.t - 1] : videos.length > 1 ? `וידאו #${i + 1}` : "וידאו";
				el(
					"a",
					linksGrid,
					"tplus_download",
					{
						href: `https://panoptotech.cloud.panopto.eu/Panopto/Pages/Sessions/List.aspx#folderID="${v.l}"`,
						target: "_blank",
						title: v.vn || shortNum,
					},
					`${base} (פנופטו)`
				);
			});
		}

		for (const section of document.querySelectorAll(".section.main.clearfix")) {
			if (section.classList.contains("accesshide") || section.classList.contains("hidden")) continue;
			const header = section.querySelector<HTMLElement>(".course-section-header");
			const secId = parseInt(section.getAttribute("id")?.split("section-")[1] ?? "", 10);
			if (header && Number.isFinite(secId)) {
				createDownloadLink(header, moodleId, secId, "הורדת כל הקבצים בנושא").style.marginRight = "auto";
			}
		}
	}

	async function applyThemeColours(): Promise<void> {
		if (location.href.includes("pluginfile.php")) return;

		const buildVars = (hue: number, dark: boolean): [string, string][] =>
			dark
				? [
						["--a_color", `hsl(${80 + hue}, 90%, 80%)`],
						["--a_hover_color", `hsl(${80 + hue}, 90%, 45%)`],
						["--a_navlink", `hsl(${90 + hue}, 80%, 85%)`],
						["--a_hover_navlink", `hsl(${90 + hue}, 100%, 80%)`],
						["--navbar_bottom", `hsl(${82 + hue}, 100%, 41%)`],
						["--navbar_bg", `hsl(${82 + hue}, 100%, 25%)`],
						["--dark_bg", `hsl(${90 + hue}, 100%, 10%)`],
						["--calendar_today", `hsla(${70 + hue}, 100%, 20%, 0.5)`],
						["--navbar_text", "#fff"],
					]
				: [
						["--a_color", `hsl(${80 + hue}, 75%, 28%)`],
						["--a_hover_color", `hsl(${80 + hue}, 75%, 20%)`],
						["--a_navlink", `hsl(${90 + hue}, 60%, 25%)`],
						["--a_hover_navlink", `hsl(${90 + hue}, 70%, 18%)`],
						["--navbar_bottom", `hsl(${82 + hue}, 70%, 58%)`],
						["--navbar_bg", `hsl(${82 + hue}, 65%, 82%)`],
						["--dark_bg", `hsl(${90 + hue}, 55%, 16%)`],
						["--calendar_today", `hsla(${70 + hue}, 70%, 55%, 0.22)`],
						["--navbar_text", "#16253d"],
					];

		const hexToHue = (hex: string): number => {
			const r = parseInt(hex.slice(1, 3), 16) / 255;
			const g = parseInt(hex.slice(3, 5), 16) / 255;
			const b = parseInt(hex.slice(5, 7), 16) / 255;
			const max = Math.max(r, g, b);
			const min = Math.min(r, g, b);
			const d = max - min;
			if (!d) return 0;
			const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
			return Math.round(h * 60 + (h < 0 ? 360 : 0)) - 80;
		};

		const st = (await chrome.storage.local.get({
			moodle_dark_mode: false,
			moodle_colour_angle: 120,
			moodle_custom_colour: "#5e6ad2",
			moodle_colour_source: "default",
			theme: "auto",
		})) as StorageData;

		let dark = st.moodle_dark_mode;
		let source = st.moodle_colour_source;

		const setColours = (angle: number, src: StorageData["moodle_colour_source"], hex: string) => {
			const root = document.documentElement;
			if (src === "default") {
				root.removeAttribute("tplus-colours");
				for (const [k] of buildVars(angle, dark)) root.style.removeProperty(k);
				return;
			}
			if (src === "picker" && !/^#[\da-f]{6}$/i.test(hex)) return;
			const hue = src === "picker" ? hexToHue(hex) : angle;
			root.setAttribute("tplus-colours", src);
			for (const [k, v] of buildVars(hue, dark)) root.style.setProperty(k, v, "important");
		};

		const setDark = (enabled: boolean) => {
			const active =
				enabled && (st.theme !== "auto" || window.matchMedia("(prefers-color-scheme: dark)").matches);
			if (active) document.documentElement.setAttribute("tplus-darkMode", "");
			else document.documentElement.removeAttribute("tplus-darkMode");
			const cb = document.getElementById("tp_darkMode_input") as HTMLInputElement | null;
			if (cb) cb.checked = enabled;
		};

		setColours(st.moodle_colour_angle, source, st.moodle_custom_colour);
		setDark(dark);

		chrome.runtime.onMessage.addListener((msg) => {
			if (msg?.mess_t === "TE_moodle_darkMode") {
				dark = !dark;
				setDark(dark);
				setColours(st.moodle_colour_angle, source, st.moodle_custom_colour);
			} else if (msg?.mess_t === "TE_moodle_preset_colour") {
				st.moodle_colour_angle = msg.angle;
				if (msg.source) source = msg.source;
				setColours(msg.angle, source, st.moodle_custom_colour);
				const slider = document.querySelector<HTMLInputElement>("#tp_colour_switcher input[type=range]");
				if (slider) slider.value = String(msg.angle);
			} else if (msg?.mess_t === "TE_moodle_custom_colour") {
				st.moodle_custom_colour = msg.colour;
				source = msg.source;
				setColours(st.moodle_colour_angle, source, st.moodle_custom_colour);
			}
		});
	}

	function interceptLinks(): void {
		const isFile = (url: URL) =>
			url.pathname.includes("/pluginfile.php/") ||
			url.pathname.includes("/mod/resource/view.php") ||
			url.searchParams.has("forcedownload");

		document.addEventListener(
			"click",
			(event) => {
				if (event.button !== 0 || !(event.target instanceof Element)) return;
				const link = event.target.closest<HTMLAnchorElement>("a[href]");
				if (!link) return;
				const popupUrl = link.getAttribute("onclick")?.match(/window\.open\(\s*(['"])([^'"]+)\1/)?.[2];
				const raw = popupUrl ?? link.getAttribute("href");
				if (!raw) return;
				const url = URL.parse(raw, location.href);
				if (!url) return;
				if (popupUrl || isFile(url)) {
					url.searchParams.delete("forcedownload");
					event.preventDefault();
					event.stopImmediatePropagation();
					window.open(url.href, "_blank", "noopener");
					return;
				}
				if (
					link.target === "_blank" &&
					link.closest(".main-inner-wrapper") &&
					!event.ctrlKey &&
					!event.metaKey &&
					!event.shiftKey
				) {
					link.removeAttribute("target");
				}
			},
			true
		);
	}

	interceptLinks();
	await applyThemeColours();
	window.addEventListener("load", () => void enhancePage());
})();
