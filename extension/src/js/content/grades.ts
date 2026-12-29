(async function () {
	const path = document.location.pathname.toLowerCase();
	if (path !== "/index.aspx" && path !== "/indexeng.aspx") return;
	const isEn = path === "/indexeng.aspx";
	const contents = document.getElementById("contents");
	if (!contents) return;

	const bar = document.createElement("div");
	bar.id = "t1_grades_bar";
	bar.style.cssText =
		"display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:1em;padding:10px 14px;" +
		"border-radius:10px;border:1px solid rgba(94,106,210,0.35);background:rgba(94,106,210,0.06);width:max-content;max-width:100%;";

	const cfBtn = document.createElement("a");
	cfBtn.className = "tplus_download";
	cfBtn.textContent = isEn ? "Share histograms with CheeseFork" : "שיתוף היסטוגרמות עם CheeseFork";
	cfBtn.addEventListener("click", () => {
		const script = document.createElement("script");
		script.charset = "utf-8";
		script.src = chrome.runtime.getURL("lib/cheesefork/share-histograms.js");
		script.onload = () => cfBtn.remove();
		script.onerror = () => {
			setStatus(
				isEn ? "Failed loading CheeseFork histogram helper" : "טעינת רכיב שיתוף ההיסטוגרמות נכשלה",
				"err"
			);
		};
		(document.head || document.documentElement).append(script);
	});

	const syncBtn = document.createElement("a");
	syncBtn.className = "tplus_download";
	syncBtn.setAttribute("role", "button");
	syncBtn.tabIndex = 0;
	syncBtn.textContent = isEn ? "Sync grades to TechniOne" : "סנכרן ציונים ל־TechniOne";

	const statusEl = document.createElement("span");
	statusEl.style.cssText = "font-size:0.86em;font-weight:500;color:#4349b8;";

	const setStatus = (text: string, kind: "ok" | "err" | "info") => {
		statusEl.textContent = text;
		statusEl.style.color = kind === "ok" ? "#047857" : kind === "err" ? "#b91c1c" : "#4349b8";
	};

	let syncing = false;
	const triggerSync = async () => {
		if (syncing) return;
		syncing = true;
		syncBtn.style.opacity = "0.6";
		syncBtn.style.pointerEvents = "none";
		setStatus(isEn ? "Syncing grades..." : "מסנכרן ציונים ל־TechniOne...", "info");
		try {
			const res = (await chrome.runtime.sendMessage({
				mess_t: "TE_grades_sync_now",
				allowLoginTab: false,
				reason: "grades_portal",
			})) as GradesSyncResult | undefined;
			if (res?.ok) {
				const base = isEn
					? `Synced ${res.gradedCourses} grades`
					: `סונכרנו ${res.gradedCourses} ציונים ל־TechniOne`;
				const delta =
					res.added > 0 || res.updated > 0
						? isEn
							? ` (${res.added} added, ${res.updated} updated)`
							: ` (נוספו ${res.added}, עודכנו ${res.updated})`
						: "";
				setStatus(`${base}${delta}`, "ok");
			} else {
				setStatus(
					isEn ? "Failed syncing grades — please sign in again" : "הסנכרון נכשל — התחבר מחדש לפורטל",
					"err"
				);
			}
		} catch (err) {
			console.error("TechniOne: grades sync error", err);
			setStatus(isEn ? "Communication error" : "שגיאת תקשורת עם התוסף", "err");
		} finally {
			syncing = false;
			syncBtn.style.opacity = "";
			syncBtn.style.pointerEvents = "";
		}
	};

	syncBtn.addEventListener("click", () => void triggerSync());
	syncBtn.addEventListener("keydown", (e) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			void triggerSync();
		}
	});

	bar.append(syncBtn, cfBtn, statusEl);
	contents.prepend(bar);
})();
