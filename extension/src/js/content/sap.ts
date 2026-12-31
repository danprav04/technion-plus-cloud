(function () {
	async function attachWidget(box: HTMLDivElement, course: string): Promise<void> {
		box.dataset.course = course;
		const expands = box.querySelectorAll<HTMLDivElement>(".TP_expand");
		const frames = box.querySelectorAll<HTMLIFrameElement>("iframe");
		expands.forEach((btn, i) => {
			btn.addEventListener("click", () => {
				const expanded = btn.getAttribute("data-expanded") === "true";
				frames[i].style.height = expanded ? "" : "600px";
				btn.setAttribute("data-expanded", expanded ? "false" : "true");
			});
		});

		const inner = box.querySelector<HTMLDivElement>("#TP_infobox_body")!;
		const checkbox = box.querySelector<HTMLInputElement>("input[type='checkbox']")!;
		const apply = (show: boolean) => {
			checkbox.checked = show;
			inner.style.display = show ? "block" : "none";
			frames[0].src = show ? `https://cheesefork.cf/course-widget-histograms.html?course=${course}` : "";
			frames[1].src = show ? `https://cheesefork.cf/course-widget-comments.html?course=${course}` : "";
		};

		checkbox.addEventListener("change", () => {
			apply(checkbox.checked);
			void chrome.storage.local.set({sap_hist: checkbox.checked});
		});
		const {sap_hist} = await chrome.storage.local.get({sap_hist: false});
		apply(Boolean(sap_hist));
	}

	function buildWidgetElement(): HTMLDivElement {
		const root = document.createElement("div");
		root.id = "TP_bigbox";

		const heading = document.createElement("h3");
		heading.className = "card-title";
		heading.textContent = "היסטוגרמות וחוות דעת";

		const box = document.createElement("div");
		box.id = "TP_infobox";

		const body = document.createElement("div");
		body.id = "TP_infobox_body";
		body.style.display = "none";

		for (const label of ["היסטוגרמות משנים קודמות", "חוות דעת סטודנטים"]) {
			const header = document.createElement("div");
			header.className = "properties-section";
			header.append(document.createTextNode(label));
			const expand = document.createElement("div");
			expand.className = "TP_expand";
			expand.setAttribute("data-expanded", "false");
			header.append(expand);
			const iframe = document.createElement("iframe");
			iframe.src = "";
			body.append(header, iframe);
		}

		const footer = document.createElement("div");
		footer.className = "properties-section";
		footer.style.cssText = "font-size:0.8em;text-align:left;font-weight:400;";
		const label = document.createElement("label");
		const cb = document.createElement("input");
		cb.type = "checkbox";
		label.append(cb, document.createTextNode(" הצג היסטוגרמות וחוות דעת"));
		footer.append(label, document.createTextNode("באדיבות CheeseFork · TechniOne"));

		box.append(body, footer);
		root.append(heading, box);
		return root;
	}

	async function handlePageChange(): Promise<void> {
		const container = document.querySelector(".sapUxAPObjectPageSectionContainer");
		if (!container) return;
		const tabActive =
			(
				document.querySelector(
					"#__xmlview1--objectPageLayout-anchBar-__xmlview1--objectPageLayout-0-anchor-internalSplitBtn"
				) ??
				document.querySelector("#__xmlview1--objectPageLayout-anchBar-__xmlview1--objectPageLayout-0-anchor")
			)?.getAttribute("aria-checked") === "true";
		const courseText = (
			document.querySelectorAll(".sapMObjectNumberUnit")?.[1] ??
			document.querySelector("#__layout0-0header-content-0-0")
		)?.textContent;
		const course = /([0-9]+)/.exec(courseText ?? "")?.[0];
		if (!tabActive || !course) return;

		const existing = container.querySelector<HTMLDivElement>("#TP_bigbox");
		if (existing && existing.dataset.course === course) return;
		existing?.remove();

		const widget = buildWidgetElement();
		container.insertBefore(widget, container.querySelector("#__xmlview1--objectPageLayout-0-1"));
		await attachWidget(widget, course);

		if (!document.querySelector("link[data-t1-sap-css]")) {
			const coloursLink = document.createElement("link");
			coloursLink.rel = "stylesheet";
			coloursLink.dataset.t1ColoursCss = "1";
			coloursLink.href = chrome.runtime.getURL("css/colours.css");
			const link = document.createElement("link");
			link.rel = "stylesheet";
			link.dataset.t1SapCss = "1";
			link.href = chrome.runtime.getURL("css/sap.css");
			document.head.append(coloursLink, link);
		}
	}

	new MutationObserver(() => void handlePageChange()).observe(document, {childList: true, subtree: true});
})();
