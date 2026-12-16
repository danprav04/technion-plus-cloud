(async function () {
	const path = document.location.pathname.toLowerCase();
	if ("/index.aspx" === path || "/indexeng.aspx" === path) {
		const lang = "/index.aspx" === path ? 0 : 1;
		const button_data = {
			grad_dir: ["left", "right"],
			padding: ["1em 0 1em 3em", "1em 3em 1em 0"],
			title: ["לחץ להתחלת תהליך השיתוף", "Click to start the sharing process"],
			button: ["שיתוף היסטוגרמות עם CheeseFork", "Share histograms with CheeseFork"],
			info: ["למידע אודות שיתוף היסטוגרמות", "For information about sharing histograms"],
			info_link: ["לחץ כאן", "press here"],
		};
		const html = new DOMParser().parseFromString(
			`
	    <div style="margin-bottom: 1em; border-width: 2px 0; border-image: linear-gradient(to ${button_data.grad_dir[lang]}, rgb(6, 62, 111), transparent) 1; width: max-content;padding: ${button_data.padding[lang]}; border-style: solid;">
	        <a class="tplus_download" id="cf_loader" title="${button_data.title[lang]}">
	        	<i class="far fa-hand-point-${button_data.grad_dir[lang]} fa-fw"></i> ${button_data.button[lang]}
	        </a><br />
	        <small style="margin: 4px;">
	            (${button_data.info[lang]} 
	            <a href="https://cheesefork.cf/share-histograms.html" target="_blank">${button_data.info_link[lang]}</a>.)
	        </small>
	    </div>`,
			"text/html"
		).body.firstChild as HTMLDivElement;
		const page = document.getElementById("contents") as HTMLDivElement | null;
		if (!page) return;
		const element = page.insertBefore(html, page.firstChild);
		const loader = element.querySelector("#cf_loader") as HTMLAnchorElement;
		loader.addEventListener("click", () => {
			const script = document.createElement("script");
			script.setAttribute("charset", "utf-8");
			script.src = chrome.runtime.getURL("./lib/cheesefork/share-histograms.js");
			script.onload = () => loader.remove();
			(document.head || document.documentElement).append(script);
		});

		const syncLabels = {
			button: ["סנכרן ציונים ל־Technion++", "Sync grades to Technion++"],
			title: ["משוך ציונים ממחשבון הממוצע של Technion++", "Sync grades into Technion++ GPA calculator"],
			syncing: ["מסנכרן ציונים ל־Technion++...", "Syncing grades to Technion++..."],
			commError: ["שגיאה בתקשורת עם רקע התוסף", "Extension background communication error"],
		};

		const syncBar = document.createElement("div");
		syncBar.id = "tpp_grades_sync_bar";
		syncBar.style.cssText =
			`margin-bottom: 1em; border-width: 1px 0; border-image: linear-gradient(to ${button_data.grad_dir[lang]}, rgb(6, 62, 111), transparent) 1; ` +
			`width: max-content; padding: ${lang === 0 ? "0.6em 0 0.6em 2em" : "0.6em 2em 0.6em 0"}; border-style: solid; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;`;

		const syncBtn = document.createElement("a");
		syncBtn.id = "tpp_grades_sync_btn";
		syncBtn.className = "tplus_download";
		syncBtn.title = syncLabels.title[lang];
		syncBtn.setAttribute("role", "button");
		syncBtn.tabIndex = 0;

		const syncIcon = document.createElement("i");
		syncIcon.className = "fas fa-sync-alt fa-fw";
		syncBtn.append(syncIcon, document.createTextNode(` ${syncLabels.button[lang]}`));

		const syncStatusEl = document.createElement("span");
		syncStatusEl.id = "tpp_grades_sync_status";
		syncStatusEl.style.cssText = "font-size: 0.85em; font-weight: 500; color: #063e6f;";

		syncBar.append(syncBtn, syncStatusEl);
		element.insertAdjacentElement("afterend", syncBar);

		const setSyncStatus = (text: string, kind: "ok" | "err" | "info") => {
			syncStatusEl.textContent = text;
			if (kind === "ok") syncStatusEl.style.color = "#1b7a3d";
			else if (kind === "err") syncStatusEl.style.color = "#b91c1c";
			else syncStatusEl.style.color = "#063e6f";
		};

		const formatSuccessText = (count: number, added: number, updated: number): string => {
			const base = lang === 0 ? `סונכרנו ${count} ציונים ל־Technion++` : `Synced ${count} grades to Technion++`;
			if (added > 0 || updated > 0) {
				return lang === 0
					? `${base} (נוספו ${added}, עודכנו ${updated})`
					: `${base} (${added} added, ${updated} updated)`;
			}
			return base;
		};

		const formatErrorText = (errorCode: string | null | undefined): string => {
			if (errorCode === "not_logged_in" || errorCode === "login_required") {
				return lang === 0 ? "הסנכרון נכשל — יש להתחבר מחדש לפורטל" : "Sync failed — please log in again";
			}
			if (errorCode === "timeout") {
				return lang === 0 ? "פסק זמן בהתקשרות לשרת הציונים" : "Timed out contacting grades portal";
			}
			return lang === 0 ? "שגיאה בסנכרון הציונים" : "Failed to sync grades";
		};

		let isSyncing = false;
		const triggerGradesSync = async (reason: string) => {
			if (isSyncing) return;
			isSyncing = true;
			syncBtn.style.pointerEvents = "none";
			syncBtn.style.opacity = "0.6";
			syncBtn.setAttribute("aria-disabled", "true");
			setSyncStatus(syncLabels.syncing[lang], "info");
			try {
				const result = (await chrome.runtime.sendMessage({
					mess_t: "TE_grades_sync_now",
					allowLoginTab: false,
					reason,
				})) as GradesSyncResult | undefined;
				if (result?.ok) {
					setSyncStatus(formatSuccessText(result.gradedCourses, result.added, result.updated), "ok");
				} else {
					setSyncStatus(formatErrorText(result?.error), "err");
				}
			} catch (err) {
				console.error("TPP: failed syncing grades from portal —", err);
				setSyncStatus(syncLabels.commError[lang], "err");
			} finally {
				isSyncing = false;
				syncBtn.style.pointerEvents = "";
				syncBtn.style.opacity = "";
				syncBtn.removeAttribute("aria-disabled");
			}
		};

		syncBtn.addEventListener("click", () => {
			void triggerGradesSync("portal_manual");
		});
		syncBtn.addEventListener("keydown", (event) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				void triggerGradesSync("portal_manual");
			}
		});

		const TEN_MINUTES_MS = 10 * 60_000;
		const storageData = (await chrome.storage.local.get({
			grades_auto_sync: true,
			grades_sync_last: null,
		})) as Pick<StorageData, "grades_auto_sync" | "grades_sync_last">;

		if (storageData.grades_sync_last?.ok) {
			setSyncStatus(formatSuccessText(storageData.grades_sync_last.gradedCourses, 0, 0), "ok");
		}

		const lastOkAt = storageData.grades_sync_last?.ok ? storageData.grades_sync_last.at : 0;
		if (
			storageData.grades_auto_sync &&
			!document.getElementById("Usertxt") &&
			Date.now() - lastOkAt > TEN_MINUTES_MS
		) {
			void triggerGradesSync("portal_visit");
		}
	}
})();
