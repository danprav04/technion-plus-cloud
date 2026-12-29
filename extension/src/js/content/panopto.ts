(async function () {
	const SPEED_STEP = 0.25;
	const MIN_SPEED = 0.25;
	const MAX_SPEED = 10.0;
	const GRACE_MS = 400;

	let currentSpeed = 1.0;
	let transientUntilMs = 0;
	let shiftBoostActive = false;
	let audioCtx: AudioContext | null = null;
	let audioSource: MediaElementAudioSourceNode | null = null;
	let gainNode: GainNode | null = null;
	let extendedVolume = 1;
	let volHudTimer: number | null = null;

	const cleanName = (s: string) =>
		s
			.replace(/[^a-zA-Z\u05d0-\u05ea0-9\- ]/g, "")
			.replace(/\s+/g, " ")
			.trim();
	const isTransient = () => Date.now() <= transientUntilMs;
	const shouldSkipShortcut = (ev: KeyboardEvent) => {
		if (ev.altKey || ev.ctrlKey || ev.metaKey) return true;
		const t = ev.target as HTMLElement | null;
		if (!t) return false;
		if (t.isContentEditable) return true;
		const tag = t.tagName.toLowerCase();
		return tag === "input" || tag === "textarea" || tag === "select";
	};

	function setSpeed(rate: number, transient = false): void {
		if (transient) transientUntilMs = Date.now() + GRACE_MS;
		for (const v of document.querySelectorAll<HTMLVideoElement>(".video-js")) {
			v.playbackRate = rate;
		}
	}

	function applyCustomSpeed(raw: string): void {
		const val = parseFloat(raw);
		if (!Number.isFinite(val) || val < MIN_SPEED || val > MAX_SPEED) {
			window.alert("יש להזין מהירות בין 0.25 ל־10.");
			return;
		}
		setSpeed(val);
	}

	function toggleDarkMode(enabled: boolean, theme: StorageData["theme"] = "auto"): void {
		const active = enabled && (theme !== "auto" || window.matchMedia("(prefers-color-scheme: dark)").matches);
		if (active) document.documentElement.setAttribute("tplus", "dm");
		else document.documentElement.removeAttribute("tplus");
	}

	function saveFlag(patch: Partial<StorageData>): void {
		void chrome.storage.local.set(patch);
	}

	function updateRealTime(): void {
		const orig = document.getElementById("timeRemaining");
		const mine = document.getElementById("tplusRealTime");
		const video = document.getElementById("primaryVideo") as HTMLVideoElement | null;
		if (!orig || !mine || !video) return;
		const rate = video.playbackRate || 1;
		if (rate === 1 || !Number.isFinite(video.duration)) {
			orig.style.display = "table-cell";
			mine.style.display = "none";
			return;
		}
		orig.style.display = "none";
		mine.style.display = "table-cell";
		const remaining = Math.max(0, (video.duration - video.currentTime) / rate);
		const iso = new Date(remaining * 1000).toISOString().slice(11, 19);
		const timeEl = document.getElementById("tplusRealTimeRemaining");
		const rateEl = document.getElementById("tplusRealTimeRate");
		if (timeEl) timeEl.textContent = remaining >= 3600 ? iso : iso.slice(3);
		if (rateEl) rateEl.textContent = `(x${rate}, `;
	}

	function setupTimer(): void {
		const controls = document.getElementById("transportControls");
		const video = document.getElementById("primaryVideo") as HTMLVideoElement | null;
		if (!controls || !video) return;
		const wrap = document.createElement("div");
		wrap.id = "tplusRealTime";
		wrap.style.cssText = "vertical-align:middle;width:50px;font-size:0.95em;display:none;";

		const time = document.createElement("div");
		time.id = "tplusRealTimeRemaining";
		const meta = document.createElement("small");
		const rate = document.createElement("span");
		rate.id = "tplusRealTimeRate";
		rate.textContent = "(x1, ";
		const brand = document.createElement("span");
		brand.textContent = "T1";
		brand.style.color = "var(--prim-cool)";
		meta.append(rate, brand, document.createTextNode(")"));
		wrap.append(time, meta);
		controls.insertBefore(wrap, document.getElementById("liveButton"));
		video.addEventListener("timeupdate", updateRealTime);
	}

	function showVolumeHud(): void {
		let hud = document.getElementById("tplus_volume_indicator");
		if (!hud) {
			hud = document.createElement("div");
			hud.id = "tplus_volume_indicator";
			hud.style.cssText =
				"position:fixed;left:50%;bottom:64px;transform:translateX(-50%);background:rgba(17,19,29,0.88);" +
				"color:#fff;padding:7px 12px;border-radius:8px;font-size:13px;line-height:1;z-index:9999;" +
				"pointer-events:none;opacity:0;transition:opacity 140ms ease;border:1px solid rgba(255,255,255,0.12);";
			document.body.append(hud);
		}
		hud.textContent = `Volume: ${Math.round(extendedVolume * 100)}%`;
		hud.style.opacity = "1";
		if (volHudTimer !== null) clearTimeout(volHudTimer);
		volHudTimer = window.setTimeout(() => {
			if (hud) hud.style.opacity = "0";
			volHudTimer = null;
		}, 900);
	}

	function ensureAudioBoost(video: HTMLVideoElement): void {
		if (audioCtx && gainNode && audioSource) return;
		audioCtx = new AudioContext();
		audioSource = audioCtx.createMediaElementSource(video);
		gainNode = audioCtx.createGain();
		audioSource.connect(gainNode);
		gainNode.connect(audioCtx.destination);
		gainNode.gain.value = 1;
	}

	function applyVolume(value: number): void {
		const video = document.getElementById("primaryVideo") as HTMLVideoElement | null;
		if (!video) return;
		const boost = (document.getElementById("m_volume_boost") as HTMLInputElement | null)?.checked ?? false;
		extendedVolume = Math.max(0, Math.min(boost ? 2 : 1, value));
		if (boost) ensureAudioBoost(video);
		if (audioCtx?.state === "suspended") void audioCtx.resume();

		if (boost && extendedVolume > 1 && gainNode) {
			video.volume = 1;
			gainNode.gain.value = extendedVolume;
		} else {
			video.volume = Math.min(1, extendedVolume);
			if (gainNode) gainNode.gain.value = 1;
		}

		const muteBtn = document.getElementById("muteButton");
		if (extendedVolume > 0 && video.muted) {
			video.muted = false;
			muteBtn?.classList.remove("muted");
		} else if (extendedVolume === 0 && !video.muted) {
			video.muted = true;
			muteBtn?.classList.add("muted");
		}

		const bar = document.getElementById("volumeLevel");
		const handle = document.querySelector<HTMLElement>('#volumeSlider a[role="slider"]');
		const pct = Math.round(extendedVolume * 100);
		if (handle) {
			handle.style.bottom = `${Math.min(100, pct)}%`;
			handle.setAttribute("aria-valuenow", String(pct));
			handle.setAttribute("aria-valuetext", `${pct} percent`);
		}
		if (bar) bar.style.height = `${Math.min(100, pct)}%`;
		showVolumeHud();
	}

	function stepVolume(deltaY: number): void {
		const video = document.getElementById("primaryVideo") as HTMLVideoElement | null;
		if (!video) return;
		const boost = (document.getElementById("m_volume_boost") as HTMLInputElement | null)?.checked ?? false;
		const cur =
			boost && gainNode && video.volume === 1 && gainNode.gain.value > 1 ? gainNode.gain.value : video.volume;
		if (deltaY === 0) return;
		applyVolume(cur + (deltaY < 0 ? 0.05 : -0.05));
	}

	function setupFloatingSpeed(parent: HTMLElement = document.body): void {
		if (document.getElementById("tplus_floating_speed_controller")) return;
		const panel = document.createElement("div");
		panel.id = "tplus_floating_speed_controller";
		const input = document.createElement("input");
		Object.assign(input, {type: "number", min: "0.25", max: "10", step: "0.25", value: String(currentSpeed)});
		panel.append(input);
		parent.append(panel);

		input.addEventListener("change", () => applyCustomSpeed(input.value));
		input.addEventListener("keyup", (e) => {
			if (e.key === "Enter") {
				applyCustomSpeed(input.value);
				input.blur();
			}
		});

		let dragging = false;
		let sx = 0;
		let sy = 0;
		let ix = 0;
		let iy = 0;
		panel.addEventListener("mousedown", (e) => {
			if (e.target === input || e.button !== 0) return;
			e.preventDefault();
			dragging = true;
			sx = e.clientX;
			sy = e.clientY;
			const rect = panel.getBoundingClientRect();
			ix = rect.left;
			iy = rect.top;
		});
		document.addEventListener("mousemove", (e) => {
			if (!dragging) return;
			panel.style.left = `${ix + e.clientX - sx}px`;
			panel.style.top = `${iy + e.clientY - sy}px`;
		});
		document.addEventListener("mouseup", () => {
			dragging = false;
		});
	}

	async function copyTimestamp(markdown: boolean): Promise<void> {
		const video = document.getElementById("primaryVideo") as HTMLVideoElement | null;
		if (!video) return;
		const base = location.href.split("&")[0];
		const url = `${base}&start=${video.currentTime}`;
		const text = markdown
			? `[${[
					document.querySelector("#parentName")?.textContent,
					document.querySelector(".index-event.highlighted .event-text span")?.textContent,
					document.title,
				]
					.filter(Boolean)
					.join(" → ")}](${url})`
			: url;
		await navigator.clipboard.writeText(text);
		window.alert("הקישור הועתק ללוח!");
	}

	function setupFolderDownloads(): void {
		if (location.href.includes("query=")) return;
		const header = document.querySelectorAll("#actionHeader > div")[1] as HTMLElement | undefined;
		if (!header) return;

		const dlAll = document.createElement("a");
		const dlSelected = document.createElement("a");
		dlAll.textContent = "הורד את כל הקורס";
		dlSelected.textContent = "הורד פריטים שנבחרו";

		dlAll.addEventListener("click", async () => {
			const folderId = decodeURIComponent(location.href).split('folderID="')[1]?.split('"')[0];
			if (!folderId) return;
			const courseTitle = `${cleanName((document.getElementById("contentHeaderText")?.textContent ?? "").replace(/[0-9]{4,}[swi]: /, ""))}/`;
			const res = await fetch(
				`https://panoptotech.cloud.panopto.eu/Panopto/Podcast/Podcast.ashx?courseid=${folderId}&type=mp4`
			);
			if (!res.ok) {
				window.alert("שגיאה בניסיון הורדת הקורס.");
				return;
			}
			const xml = new DOMParser().parseFromString(await res.text(), "text/xml");
			const list = Array.from(xml.querySelectorAll("item")).map((item) => ({
				u: item.querySelector("guid")?.textContent?.split("/Syndication/")[1] ?? "",
				n: `${courseTitle}${cleanName(item.querySelector("title")?.textContent ?? "video")}.mp4`,
			}));
			if (list.length > 0) {
				await chrome.runtime.sendMessage({mess_t: "multi_download", chunk: {sys: 1, sub_pre: "", list}});
			}
		});

		dlSelected.addEventListener("click", async () => {
			const courseTitle = `${cleanName((document.getElementById("contentHeaderText")?.textContent ?? "").replace(/[0-9]{4,}[swi]: /, ""))}/`;
			const list: DownloadItem["list"] = [];
			for (const row of document.querySelectorAll("#listViewContainer tr.list-view-row")) {
				if (!row.querySelector<HTMLInputElement>(".tplus_check")?.checked) continue;
				const title = cleanName(row.querySelector("a.detail-title")?.textContent ?? "video");
				list.push({u: `${row.id}.mp4`, n: `${courseTitle}${title}.mp4`});
			}
			if (list.length > 0) {
				await chrome.runtime.sendMessage({mess_t: "multi_download", chunk: {sys: 1, sub_pre: "", list}});
			}
		});

		header.prepend(dlAll, dlSelected);

		const refreshList = async () => {
			dlAll.className = "hidden-command-button";
			dlSelected.className = "hidden-command-button";
			if (!location.href.includes("folderID")) return;
			const folderId = decodeURIComponent(location.href).split('folderID="')[1]?.split('"')[0];
			if (!folderId) return;
			const res = await fetch(
				`https://panoptotech.cloud.panopto.eu/Panopto/Podcast/Podcast.ashx?courseid=${folderId}&type=mp4`
			);
			const xml = new DOMParser().parseFromString(await res.text(), "text/xml");
			if (xml.querySelectorAll("item").length === 0) return;

			dlAll.style.marginRight = "8px";
			dlSelected.style.marginRight = "8px";
			dlAll.className = "tplus_download tplus_panopto_action";
			dlSelected.className = "tplus_download tplus_panopto_action";

			const timer = window.setInterval(() => {
				const loading = document.getElementById("loadingMessage");
				const thumb = document.querySelector<HTMLElement>(".thumbnail-link");
				if (!loading || loading.style.display !== "none" || !thumb || thumb.style.display === "none") return;
				clearInterval(timer);
				for (const row of document.querySelectorAll("#listViewContainer tr.list-view-row")) {
					const titleEl = row.querySelector<HTMLElement>(".item-title");
					if (!titleEl || titleEl.querySelector(".tplus_download")) continue;
					const dl = document.createElement("a");
					dl.className = "tplus_download";
					dl.textContent = "הורדה";
					dl.addEventListener("click", () => {
						void chrome.runtime.sendMessage({
							mess_t: "single_download",
							link: `https://panoptotech.cloud.panopto.eu/Panopto/Podcast/Syndication/${row.getAttribute("id")}.mp4`,
							name: `${cleanName(titleEl.textContent ?? "video")}.mp4`,
						});
					});
					const cbLabel = document.createElement("label");
					cbLabel.className = "tplus_download";
					const cb = document.createElement("input");
					cb.type = "checkbox";
					cb.className = "tplus_check";
					cbLabel.append(document.createTextNode("בחר "), cb);
					titleEl.append(document.createElement("br"), dl, cbLabel);
				}
			}, 1500);
		};

		void refreshList();
		window.addEventListener("hashchange", () => void refreshList());
	}

	function setupMenu(): void {
		const controls = document.getElementById("transportControls");
		if (!controls) return;

		const container = document.createElement("div");
		container.id = "tplus_menu_container";
		const menu = document.createElement("div");
		menu.id = "tplus_menu";
		menu.className = "start";
		const content = document.createElement("div");
		content.id = "tplus_content";
		const overlay = document.createElement("div");
		overlay.id = "tplus_overlay";
		const blocked = document.createElement("div");
		blocked.id = "m_cant_download";
		const blockedLink = document.createElement("a");
		const blockedText = document.createElement("i");
		blockedText.textContent = "הורדת ההקלטה נחסמה על ידי צוות הקורס";
		blockedLink.append(blockedText);
		blocked.append(blockedLink);

		const mkItem = (id: string, text: string, cls = "") => {
			const a = document.createElement("a");
			a.id = id;
			if (cls) a.className = cls;
			a.textContent = text;
			a.style.backgroundImage = `url(${chrome.runtime.getURL(
				`icons/panopto/${id === "m_settings" ? "m_speed" : id.replace(/_mp[34]/, "")}.svg`
			)})`;
			return a;
		};

		const dlMp4 = mkItem("m_download_mp4", "הורדת הקלטה", "tplus_hidden");
		const dlMp3 = mkItem("m_download_mp3", "הורדת שמע", "tplus_hidden");
		const snap = mkItem("m_snapshot", "צלם תמונה");
		const ts = mkItem("m_timestamp", "");
		const tsSub = document.createElement("div");
		const tsPlain = document.createElement("span");
		tsPlain.textContent = "העתק קישור פשוט";
		const tsMd = document.createElement("span");
		tsMd.textContent = "העתק קישור מעוצב";
		tsSub.append(tsPlain, tsMd);
		const tsTitle = document.createElement("span");
		tsTitle.style.display = "block";
		tsTitle.textContent = "העתק קישור כעת";
		ts.append(tsSub, tsTitle);

		const floatBtn = mkItem("m_float", "פתח בחלון צף", "tplus_hidden");
		const expandBtn = mkItem("m_expand", "פצל לשני מסכים", "tplus_hidden");
		const speedBtn = mkItem("m_speed", "");
		const speedGrid = document.createElement("div");
		for (const val of [
			"0.25",
			"0.50",
			"0.75",
			"1.00",
			"1.25",
			"1.50",
			"1.75",
			"2.00",
			"2.25",
			"2.50",
			"2.75",
			"3.00",
		]) {
			const s = document.createElement("span");
			s.textContent = val;
			s.addEventListener("click", () => setSpeed(parseFloat(val)));
			speedGrid.append(s);
		}
		const customSpeed = document.createElement("div");
		customSpeed.id = "custom_speed";
		customSpeed.textContent = "מהירות מותאמת אישית";
		customSpeed.addEventListener("click", () => {
			const raw = prompt("הכנס מהירות (0.25 - 10):", String(currentSpeed));
			if (raw !== null) applyCustomSpeed(raw);
		});
		speedGrid.append(customSpeed);
		const speedLabel = document.createElement("span");
		speedLabel.style.display = "block";
		speedLabel.textContent = "מהירות הקלטה";
		speedBtn.append(speedGrid, speedLabel);

		const settingsBtn = mkItem("m_settings", "הגדרות");
		const optWrap = document.createElement("div");
		optWrap.id = "m_settings_options";
		const addOpt = (id: string, labelText: string) => {
			const lbl = document.createElement("label");
			lbl.htmlFor = id;
			const input = document.createElement("input");
			input.id = id;
			input.type = "checkbox";
			lbl.append(document.createTextNode(labelText), input);
			optWrap.append(lbl);
			return input;
		};
		const optFloat = addOpt("m_floating_speed", "חלונית מהירות צפה");
		const optScrollVol = addOpt("m_scroll_volume", "ווליום בגלגלת");
		const optVolBoost = addOpt("m_volume_boost", "הגברת ווליום עד 200%");
		const optSpeedBoost = addOpt("m_speed_boost", "הגברת מהירות עם Shift");
		const optRewind = addOpt("m_return_backwards", "חזרה 10 שנ' בירידת מהירות");
		const optDark = addOpt("m_dark_mode", "מצב לילה");
		const optSave = addOpt("m_save", "זכור הגדרות");
		settingsBtn.append(optWrap);

		const header = document.createElement("div");
		header.id = "tplus_koteret";
		header.textContent = "TechniOne";
		header.style.backgroundImage = `url(${chrome.runtime.getURL("icons/technione/icon.svg")})`;

		content.append(overlay, blocked, dlMp4, dlMp3, snap, ts, expandBtn, floatBtn, speedBtn, settingsBtn);
		menu.append(content, header);
		container.append(menu);

		const divider = document.createElement("div");
		divider.classList.add("tplus_menu_divider", "transport-button");
		controls.append(divider, container);

		// Download availability checks
		const vidId = location.href.split("id=")[1]?.split("&")[0];
		if (vidId) {
			const baseTitle = cleanName(document.title);
			for (const [elBtn, suffix, qs] of [
				[dlMp4, ".mp4", ""],
				[dlMp3, "_voice.mp4", "?mediaTargetType=audioPodcast"],
			] as const) {
				const link = `https://panoptotech.cloud.panopto.eu/Panopto/Podcast/Syndication/${vidId}.mp4${qs}`;
				void fetch(link, {method: "HEAD"}).then((res) => {
					if (!res.ok) return;
					blocked.classList.add("tplus_hidden");
					elBtn.classList.remove("tplus_hidden");
					elBtn.addEventListener("click", () => {
						void chrome.runtime.sendMessage({
							mess_t: "single_download",
							link,
							name: `${baseTitle}${suffix}`,
						});
					});
				});
			}
		}

		// Snapshot
		snap.addEventListener("click", () => {
			const video = document.querySelector<HTMLVideoElement>(".video-js");
			if (!video) return;
			const canvas = document.createElement("canvas");
			canvas.width = video.videoWidth;
			canvas.height = video.videoHeight;
			canvas.getContext("2d")?.drawImage(video, 0, 0);
			try {
				const a = document.createElement("a");
				a.href = canvas.toDataURL("image/png");
				a.download = `snapshot_${Date.now()}.png`;
				a.click();
			} catch {
				window.alert("לא ניתן לצלם תמונה מהווידאו עקב הגנות דפדפן.");
			}
		});

		tsPlain.addEventListener("click", () => void copyTimestamp(false));
		tsMd.addEventListener("click", () => void copyTimestamp(true));

		const primaryVideo = document.querySelector<HTMLVideoElement>(".video-js");
		if (document.pictureInPictureEnabled && primaryVideo && !primaryVideo.disablePictureInPicture) {
			floatBtn.classList.remove("tplus_hidden");
			floatBtn.addEventListener("click", () => {
				if (!document.pictureInPictureElement) void primaryVideo.requestPictureInPicture();
			});
		}

		optDark.addEventListener("change", () => {
			toggleDarkMode(optDark.checked);
			saveFlag({panopto_dark_mode: optDark.checked});
		});
		optFloat.addEventListener("change", () => {
			if (optFloat.checked) {
				setupFloatingSpeed((document.fullscreenElement as HTMLElement) ?? document.body);
			} else {
				document.getElementById("tplus_floating_speed_controller")?.remove();
			}
			saveFlag({panopto_floating_speed: optFloat.checked});
		});
		optScrollVol.addEventListener("change", () => saveFlag({panopto_scroll_volume: optScrollVol.checked}));
		optVolBoost.addEventListener("change", () => {
			saveFlag({panopto_volume_boost: optVolBoost.checked});
			const v = document.getElementById("primaryVideo") as HTMLVideoElement | null;
			if (v) applyVolume(v.volume);
		});
		optSpeedBoost.addEventListener("change", () => saveFlag({panopto_speed_boost: optSpeedBoost.checked}));
		optRewind.addEventListener("change", () => saveFlag({panopto_return_backwards: optRewind.checked}));
		optSave.addEventListener("change", () => saveFlag({panopto_save: optSave.checked}));
	}

	function setupKeyboardAndWheel(): void {
		let holdSpeed = 2.0;
		let shiftDown = false;
		let prevRate = 1.0;

		const isShift = (e: KeyboardEvent) => e.key === "Shift" || e.code === "ShiftLeft" || e.code === "ShiftRight";
		const isUp = (e: KeyboardEvent) => e.code === "ArrowUp" || e.key === "ArrowUp";
		const isDown = (e: KeyboardEvent) => e.code === "ArrowDown" || e.key === "ArrowDown";

		document.addEventListener(
			"keydown",
			(e) => {
				if (shouldSkipShortcut(e)) return;
				const boostEnabled =
					(document.getElementById("m_speed_boost") as HTMLInputElement | null)?.checked ?? false;
				if (boostEnabled && isShift(e)) {
					if (!shiftDown) {
						prevRate =
							(document.getElementById("primaryVideo") as HTMLVideoElement | null)?.playbackRate ?? 1;
						shiftDown = true;
						shiftBoostActive = true;
					}
					setSpeed(holdSpeed, true);
					return;
				}
				if (shiftDown && (isUp(e) || isDown(e))) {
					e.preventDefault();
					e.stopImmediatePropagation();
					holdSpeed = Math.max(
						MIN_SPEED,
						Math.min(MAX_SPEED, holdSpeed + (isUp(e) ? SPEED_STEP : -SPEED_STEP))
					);
					setSpeed(holdSpeed, true);
					return;
				}
				if (!shiftBoostActive && !e.shiftKey && (isUp(e) || isDown(e))) {
					e.preventDefault();
					e.stopImmediatePropagation();
					stepVolume(isUp(e) ? -1 : 1);
					return;
				}
				if (e.code === "KeyF") {
					e.preventDefault();
					if (document.fullscreenElement) void document.exitFullscreen();
					else {
						document
							.getElementById("primaryScreen")
							?.dispatchEvent(
								new MouseEvent("dblclick", {bubbles: true, cancelable: true, view: window})
							);
					}
				}
			},
			true
		);

		document.addEventListener("keyup", (e) => {
			if (!isShift(e) || !shiftDown) return;
			shiftDown = false;
			shiftBoostActive = false;
			setSpeed(prevRate, true);
		});

		window.addEventListener("blur", () => {
			if (!shiftDown) return;
			shiftDown = false;
			shiftBoostActive = false;
			setSpeed(prevRate, true);
		});

		document.addEventListener(
			"wheel",
			(e) => {
				if (shiftDown) {
					e.preventDefault();
					e.stopPropagation();
					holdSpeed = Math.max(
						MIN_SPEED,
						Math.min(MAX_SPEED, holdSpeed + (e.deltaY < 0 ? SPEED_STEP : -SPEED_STEP))
					);
					setSpeed(holdSpeed, true);
					return;
				}
				if ((document.getElementById("m_scroll_volume") as HTMLInputElement | null)?.checked) {
					stepVolume(e.deltaY);
				}
			},
			{capture: true, passive: false}
		);
	}

	function setupDetachablePlayer(): void {
		const viewer = document.getElementById("viewerContent");
		if (!viewer) return;
		new MutationObserver((records, observer) => {
			for (const record of records) {
				for (const node of record.addedNodes) {
					if (!(node instanceof HTMLElement) || !node.classList.contains("player")) continue;
					const videos = document.querySelectorAll<HTMLVideoElement>(".video-js");
					if (videos.length !== 2) continue;
					const secondary = videos[1];
					const secondaryScreen = document.getElementById("secondaryScreen");
					const expandBtn = document.getElementById("m_expand");
					if (!secondaryScreen || !expandBtn) continue;

					const msg = document.createElement("div");
					msg.style.cssText =
						"color:#9ca3af;font-style:italic;width:250px;margin:auto;padding:12px;text-align:center;direction:rtl;display:none;";
					msg.textContent = "הווידאו נפתח בחלון נפרד (TechniOne). סגור את החלון כדי להחזירו לכאן.";
					secondaryScreen.prepend(msg);

					const setHidden = (hide: boolean) => {
						secondary.style.display = hide ? "none" : "block";
						msg.style.display = hide ? "block" : "none";
						expandBtn.style.opacity = hide ? "0.35" : "1";
					};

					expandBtn.classList.remove("tplus_hidden");
					expandBtn.addEventListener("click", () => {
						if (expandBtn.style.opacity === "0.35") return;
						setHidden(true);
						const win = window.open("", "TechniOne", "width=840,height=660,menubar=no,toolbar=no");
						if (!win) {
							setHidden(false);
							return;
						}
						const doc = win.document;
						doc.title = `TechniOne — ${document.title}`;
						doc.body.style.cssText =
							"text-align:center;background:#08090a;font-family:Heebo,Arial,sans-serif;direction:rtl;color:#ededed;margin:0;padding:12px;";
						const canvas = doc.createElement("canvas");
						canvas.style.cssText =
							"max-width:100%;border:1px solid rgba(255,255,255,0.16);border-radius:8px;display:block;margin:auto;";
						const fsBtn = doc.createElement("button");
						fsBtn.textContent = "מסך מלא";
						fsBtn.style.cssText =
							"margin-top:10px;padding:6px 14px;border-radius:6px;border:0;background:#5e6ad2;color:#fff;cursor:pointer;";
						fsBtn.addEventListener("click", () => void canvas.requestFullscreen());
						doc.body.append(canvas, fsBtn);

						const ctx = canvas.getContext("2d");
						const paint = () => {
							if (win.closed || !ctx) return;
							canvas.width = secondary.videoWidth || 640;
							canvas.height = secondary.videoHeight || 360;
							ctx.drawImage(secondary, 0, 0);
							if (!secondary.paused && !secondary.ended) setTimeout(paint, 1000 / 60);
						};
						paint();
						secondary.addEventListener("play", paint);
						win.addEventListener("beforeunload", () => setHidden(false));
					});
					observer.disconnect();
					return;
				}
			}
		}).observe(viewer, {childList: true, subtree: true});
	}

	async function setupVideoPage(): Promise<void> {
		const st = (await chrome.storage.local.get({
			panopto_speed: 1.0,
			panopto_speed_boost: true,
			panopto_dark_mode: false,
			panopto_return_backwards: false,
			panopto_floating_speed: false,
			panopto_scroll_volume: false,
			panopto_volume_boost: false,
			panopto_save: true,
			panopto_hide_thumbnails: false,
			panopto_hide_sidebar: false,
		})) as StorageData;

		setupTimer();
		setupMenu();
		setupDetachablePlayer();
		setupKeyboardAndWheel();

		const setChecked = (id: string, val: boolean) => {
			const el = document.getElementById(id) as HTMLInputElement | null;
			if (el) el.checked = val;
		};
		setChecked("m_speed_boost", st.panopto_speed_boost);

		const video = document.getElementById("primaryVideo") as HTMLVideoElement | null;
		if (video) extendedVolume = video.volume;
		if (!st.panopto_save) return;

		setChecked("m_save", st.panopto_save);
		setChecked("m_dark_mode", st.panopto_dark_mode);
		setChecked("m_return_backwards", st.panopto_return_backwards);
		setChecked("m_floating_speed", st.panopto_floating_speed);
		setChecked("m_scroll_volume", st.panopto_scroll_volume);
		setChecked("m_volume_boost", st.panopto_volume_boost);

		if (st.panopto_floating_speed) setupFloatingSpeed();
		document.addEventListener("fullscreenchange", () => {
			const panel = document.getElementById("tplus_floating_speed_controller");
			if (panel) ((document.fullscreenElement as HTMLElement) ?? document.body).append(panel);
		});

		const thumbs = document.getElementById("toggleThumbnailsButton");
		const sidebar = document.querySelector<HTMLElement>("#eventsExpanderButton > div[role=button]");
		thumbs?.addEventListener("click", () => {
			const attr = thumbs.getAttribute("aria-expanded");
			saveFlag({panopto_hide_thumbnails: attr === null || attr === "true"});
		});
		sidebar?.addEventListener("click", () => {
			const attr = sidebar.getAttribute("aria-expanded");
			saveFlag({panopto_hide_sidebar: attr === null || attr === "true"});
		});

		setTimeout(() => {
			if (st.panopto_hide_thumbnails && thumbs && thumbs.style.display !== "none") thumbs.click();
			if (
				st.panopto_hide_sidebar &&
				sidebar &&
				sidebar.parentElement?.style.visibility !== "hidden" &&
				sidebar.ariaExpanded === "true"
			) {
				sidebar.click();
			}
			document.getElementById("tplus_menu")?.classList.remove("start");
			document.getElementById("reactCaptionsSettingsButton")?.remove();
		}, 1800);

		if (video) {
			video.addEventListener("ratechange", () => {
				const rewind =
					(document.getElementById("m_return_backwards") as HTMLInputElement | null)?.checked ?? false;
				if (!isTransient() && rewind && video.playbackRate < currentSpeed) {
					video.currentTime = Math.max(0, video.currentTime - 10);
				}
				currentSpeed = video.playbackRate;
				updateRealTime();
				if (!isTransient()) saveFlag({panopto_speed: currentSpeed});
			});
		}
		for (const v of document.querySelectorAll<HTMLVideoElement>(".video-js")) {
			v.addEventListener("loadedmetadata", () => {
				v.playbackRate = st.panopto_speed;
			});
		}
	}

	const st = (await chrome.storage.local.get({
		panopto_save: true,
		panopto_dark_mode: false,
		theme: "auto",
	})) as StorageData;
	if (st.panopto_save) toggleDarkMode(st.panopto_dark_mode, st.theme);

	if (location.href.includes("List.aspx")) setupFolderDownloads();
	else if (location.href.includes("Viewer.aspx")) await setupVideoPage();
})();
