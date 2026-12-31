import {useEffect, useMemo, useRef, useState} from "preact/hooks";
import {encode} from "uqr";
import type {ScheduledUpdateResult} from "../../../js/background/updaters.js";
import {normalizeCloudSyncUrl} from "../../../js/core/links.js";
import {sendBgMessage} from "../../../js/core/messages.js";
import {
	CURLBUS_ORIGIN,
	MS_LOGIN_ORIGIN,
	hasOptionalOrigin,
	requestOptionalOrigin,
	syncMicrosoftLoginScript,
} from "../../../js/core/permissions.js";
import {
	decodeLegacyId,
	decodeLegacyPassword,
	encodeLegacyId,
	encodeLegacyPassword,
	exportBackupJson,
	importBackupJson,
	setStorage,
	useStorage,
} from "../../../js/core/storage.js";
import {formatRelativeTime, translateCloudError, translateGradesError} from "../../../js/utils.js";
import {BrandMark} from "../../components/BrandMark";
import {Icon} from "../../components/Icons";
import {Switch} from "../../components/Switch";
import type {ToastMessage} from "../../components/Toast";

const TABS = [
	{id: "account", label: "חשבון והתחברות", icon: "user"},
	{id: "sources", label: "מקורות מטלות", icon: "tasks"},
	{id: "modules", label: "מודולים", icon: "wrench"},
	{id: "cloud", label: "TechniOne Cloud", icon: "cloud"},
	{id: "appearance", label: "מראה ושמע", icon: "sun"},
	{id: "backup", label: "גיבוי ושחזור", icon: "shield"},
	{id: "about", label: "אודות", icon: "info"},
];

export function SettingsView({
	activeTab,
	onTabChange,
	notify,
}: {
	activeTab: string;
	onTabChange: (tab: string) => void;
	notify: (text: string, kind?: ToastMessage["kind"]) => void;
}) {
	const current = TABS.some((t) => t.id === activeTab) ? activeTab : "account";
	return (
		<>
			<header class="view-header">
				<div>
					<h1 class="view-title">הגדרות וסנכרון</h1>
					<p class="view-subtitle">ניהול פרטי התחברות, מקורות מטלות, סנכרון ענן וגיבויים</p>
				</div>
				<div class="tabs" role="tablist">
					{TABS.map((t) => (
						<button
							key={t.id}
							type="button"
							class={`tab-btn${current === t.id ? " active" : ""}`}
							onClick={() => onTabChange(t.id)}
						>
							<Icon name={t.icon} size={14} />
							<span>{t.label}</span>
						</button>
					))}
				</div>
			</header>

			{current === "account" && <AccountTab notify={notify} />}
			{current === "sources" && <SourcesTab notify={notify} />}
			{current === "modules" && <ModulesTab notify={notify} />}
			{current === "cloud" && <CloudTab notify={notify} />}
			{current === "appearance" && <AppearanceTab />}
			{current === "backup" && <BackupTab notify={notify} />}
			{current === "about" && <AboutTab />}
		</>
	);
}

function AccountTab({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const [st, ready] = useStorage([
		"username",
		"email_server",
		"term",
		"phrase",
		"maor_p",
		"uidn_arr",
		"external_user",
		"quick_login",
		"enable_login",
		"external_enable",
		"cloud_sync_enabled",
	]);
	const [username, setUsername] = useState("");
	const [emailServer, setEmailServer] = useState(true);
	const [password, setPassword] = useState("");
	const [showPass, setShowPass] = useState(false);
	const [idn, setIdn] = useState("");
	const [externalUser, setExternalUser] = useState(false);
	const [saving, setSaving] = useState(false);
	const [hydrated, setHydrated] = useState(false);
	const [hasMsPerm, setHasMsPerm] = useState<boolean | null>(null);

	useEffect(() => {
		if (!ready || hydrated) return;
		setUsername(st.username);
		setEmailServer(st.email_server);
		setPassword(decodeLegacyPassword(st.term, st.phrase, st.maor_p));
		setIdn(decodeLegacyId(st.uidn_arr));
		setExternalUser(st.external_user);
		setHydrated(true);
	}, [ready, hydrated, st]);

	useEffect(() => {
		let cancelled = false;
		void hasOptionalOrigin(MS_LOGIN_ORIGIN).then((ok) => {
			if (!cancelled) setHasMsPerm(ok);
		});
		return () => {
			cancelled = true;
		};
	}, [st.enable_login, st.external_enable, st.quick_login]);

	const handleGrantMsPermission = async () => {
		const granted = await requestOptionalOrigin(MS_LOGIN_ORIGIN);
		setHasMsPerm(granted);
		await syncMicrosoftLoginScript();
		notify(
			granted ? "הרשאת ההתחברות ל־Microsoft אושרה" : "הרשאה ל־login.microsoftonline.com לא אושרה",
			granted ? "ok" : "err"
		);
	};

	const handleSave = async (e: Event) => {
		e.preventDefault();
		if (saving) return;
		setSaving(true);
		try {
			const cleanUser = username.trim();
			const cleanId = idn.trim();
			const enableLogin = cleanUser !== "" && password !== "";
			const externalEnable = externalUser && password !== "" && cleanId !== "";
			const needsMsPerm = enableLogin && !externalEnable && st.quick_login;
			let msGranted = hasMsPerm === true;
			if (needsMsPerm && !msGranted) {
				msGranted = await requestOptionalOrigin(MS_LOGIN_ORIGIN);
				setHasMsPerm(msGranted);
			}

			const encodedPass = encodeLegacyPassword(password);
			const encodedId = encodeLegacyId(cleanId);

			await setStorage(
				{
					username: cleanUser,
					email_server: emailServer,
					...encodedPass,
					uidn_arr: encodedId,
					external_user: externalUser,
					enable_login: enableLogin,
					external_enable: externalEnable,
				},
				"saveAccount"
			);
			await syncMicrosoftLoginScript();

			if ((enableLogin || externalEnable) && st.quick_login) {
				if (needsMsPerm && !msGranted) {
					notify("הפרטים נשמרו, אך התחברות אוטומטית ב־Microsoft דורשת אישור הרשאה", "info");
					return;
				}
				notify("הפרטים נשמרו — מתחבר למודל ומסנכרן מקורות...", "info");
				const updateRes = await sendBgMessage<ScheduledUpdateResult>({
					mess_t: "TE_update_info_now",
					forceWebwork: true,
				});
				if (updateRes?.moodleAttempted && !updateRes.moodleLoginOk) {
					notify("הפרטים נשמרו, אך התחברות הרקע למודל לא הושלמה — בדוק סיסמה או פתח את מודל פעם אחת", "err");
				} else {
					if (st.cloud_sync_enabled) {
						void sendBgMessage({mess_t: "TE_cloud_sync_now"});
					}
					notify("פרטי ההתחברות נשמרו ומקורות מודל סונכרנו בהצלחה", "ok");
				}
			} else {
				notify("פרטי ההתחברות נשמרו מקומית", "ok");
			}
		} finally {
			setSaving(false);
		}
	};

	return (
		<form class="card settings-stack" onSubmit={(e) => void handleSave(e)}>
			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">חיבור אוטומטי לאתרי הטכניון</span>
					<span class="setting-desc">
						חוסך התחברות חוזרת למודל, SAP, פורטל הציונים, Panopto ו־GR++. הפרטים נשמרים בדפדפן שלך בלבד.
					</span>
				</div>
				<Switch
					checked={st.quick_login}
					onChange={(val) => {
						void (async () => {
							if (val && st.enable_login && !st.external_enable) {
								const granted = await requestOptionalOrigin(MS_LOGIN_ORIGIN);
								setHasMsPerm(granted);
							}
							await setStorage({quick_login: val}, "toggleQuickLogin");
							await syncMicrosoftLoginScript();
							if (val && (st.enable_login || st.external_enable)) {
								void sendBgMessage({mess_t: "TE_update_info_now", forceWebwork: true});
							}
						})();
					}}
				/>
			</div>

			{st.quick_login && st.enable_login && !st.external_enable && hasMsPerm === false && (
				<div class="banner banner-warn" style={{justifyContent: "space-between", flexWrap: "wrap", gap: "8px"}}>
					<span>
						חיבור אוטומטי דרך Microsoft SSO דורש אישור הרשאה אופציונלית ל־login.microsoftonline.com.
					</span>
					<button type="button" class="btn btn-sm btn-primary" onClick={() => void handleGrantMsPermission()}>
						אשר הרשאת Microsoft
					</button>
				</div>
			)}

			<div class="form-grid-2">
				<div class="field">
					<label class="field-label" htmlFor="acc-user">
						שם משתמש טכניוני
					</label>
					<div style={{display: "flex", gap: "6px", direction: "ltr"}}>
						<input
							id="acc-user"
							class="input"
							value={username}
							onInput={(e) => setUsername((e.currentTarget as HTMLInputElement).value)}
							placeholder="username"
							maxLength={35}
						/>
						<select
							class="select"
							style={{width: "190px"}}
							value={emailServer ? "campus" : "technion"}
							onChange={(e) => setEmailServer((e.currentTarget as HTMLSelectElement).value === "campus")}
						>
							<option value="campus">@campus.technion.ac.il</option>
							<option value="technion">@technion.ac.il</option>
						</select>
					</div>
				</div>

				<div class="field">
					<label class="field-label" htmlFor="acc-pass">
						סיסמת משתמש טכניוני
					</label>
					<div style={{display: "flex", gap: "6px"}}>
						<input
							id="acc-pass"
							type={showPass ? "text" : "password"}
							class="input ltr"
							value={password}
							onInput={(e) => setPassword((e.currentTarget as HTMLInputElement).value)}
							maxLength={256}
						/>
						<button type="button" class="btn btn-sm" onClick={() => setShowPass((v) => !v)}>
							{showPass ? "הסתר" : "הצג"}
						</button>
					</div>
				</div>
			</div>

			<div class="form-grid-2">
				<div class="field">
					<label class="field-label" htmlFor="acc-idn">
						מספר זהות (9 ספרות)
					</label>
					<input
						id="acc-idn"
						class="input ltr tnum"
						value={idn}
						onInput={(e) => setIdn((e.currentTarget as HTMLInputElement).value)}
						maxLength={9}
						placeholder="123456789"
					/>
					<span class="field-hint">משמש לשליחה להדפסה ולייבוא מטלות ממדמ"ח (GR++).</span>
				</div>

				<div class="field" style={{justifyContent: "center"}}>
					<Switch
						id="acc-ext"
						checked={externalUser}
						label="משתמש חיצוני (ללא חשבון campus)"
						onChange={setExternalUser}
					/>
				</div>
			</div>

			<div style={{display: "flex", justifyContent: "flex-end"}}>
				<button type="submit" class="btn btn-primary" disabled={saving}>
					{saving ? "שומר ומסנכרן..." : "שמור פרטי כניסה"}
				</button>
			</div>
		</form>
	);
}

function SourcesTab({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const [st, ready] = useStorage([
		"hw_alerts",
		"quick_login",
		"enable_login",
		"external_enable",
		"moodle_cal_enabled",
		"moodle_cal_prop",
		"moodle_cal_courses",
		"cs_cal_enabled",
		"cs_cal_pass",
		"webwork_cal_enabled",
		"webwork_cal_courses",
		"webwork_cal_events",
		"cloud_sync_enabled",
	]);
	const [csPass, setCsPass] = useState("");
	const [syncingSources, setSyncingSources] = useState(false);
	const [hydrated, setHydrated] = useState(false);

	useEffect(() => {
		if (!ready || hydrated) return;
		setCsPass(st.cs_cal_pass);
		setHydrated(true);
	}, [ready, hydrated, st.cs_cal_pass]);

	const loginReady = st.quick_login && (st.enable_login || st.external_enable);
	const moodleCourseCount = Object.keys(st.moodle_cal_courses ?? {}).length;
	const moodleConfigured = Boolean(st.moodle_cal_prop && st.moodle_cal_prop !== "0");
	const wwCourses = Object.values(st.webwork_cal_courses ?? {}).map((c) => c.name);
	const wwEventCount = Object.keys(st.webwork_cal_events ?? {}).length;

	const triggerDiscovery = async (forceWebwork = true) => {
		if (syncingSources) return;
		setSyncingSources(true);
		try {
			const res = await sendBgMessage<ScheduledUpdateResult>({
				mess_t: "TE_update_info_now",
				forceWebwork,
			});
			if (res?.moodleAttempted && !res.moodleLoginOk) {
				notify("התחברות הרקע למודל לא הושלמה — בדוק פרטי התחברות או פתח את מודל פעם אחת", "err");
				return;
			}
			if (st.cloud_sync_enabled) {
				await sendBgMessage({mess_t: "TE_cloud_sync_now"});
			}
			const parts: string[] = [];
			if (res?.moodleCalPropOk) parts.push(`מודל (${res.moodleCourseCount} קורסים)`);
			if (st.webwork_cal_enabled && res) parts.push(`WeBWorK (${res.webworkEventCount} מטלות)`);
			notify(parts.length > 0 ? `סונכרן בהצלחה: ${parts.join(" · ")}` : "בדיקת המקורות הושלמה", "ok");
		} finally {
			setSyncingSources(false);
		}
	};

	return (
		<div class="card settings-stack">
			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">התראות על מטלות חדשות</span>
					<span class="setting-desc">שליחת התראה כשמזוהה מטלה חדשה באחת המערכות הפעילות.</span>
				</div>
				<Switch checked={st.hw_alerts} onChange={(val) => void setStorage({hw_alerts: val}, "hwAlerts")} />
			</div>

			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">מודל (Moodle)</span>
					<span class="setting-desc">
						{!loginReady
							? "דורש הגדרת פרטי כניסה והפעלת חיבור אוטומטי."
							: moodleConfigured
								? `מחובר (${moodleCourseCount} קורסים מזוהים).`
								: "ממתין לסנכרון ראשוני מול מודל."}
					</span>
				</div>
				<Switch
					checked={st.moodle_cal_enabled}
					onChange={(val) => {
						void setStorage({moodle_cal_enabled: val}, "moodleCal").then(() => {
							if (val && loginReady) void triggerDiscovery(false);
						});
					}}
				/>
			</div>

			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">מדמ"ח (GR++ / Webcourse)</span>
					<span class="setting-desc">דורש מספר זהות וסיסמת יומן GR++ (תקפה לשנה).</span>
				</div>
				<Switch
					checked={st.cs_cal_enabled}
					onChange={(val) => void setStorage({cs_cal_enabled: val}, "csCal")}
				/>
			</div>

			{st.cs_cal_enabled && (
				<div class="card card-tight settings-stack" style={{background: "var(--surface-subtle)"}}>
					<ol
						style={{
							margin: 0,
							paddingInlineStart: "20px",
							fontSize: "12.5px",
							color: "var(--text-secondary)",
						}}
					>
						<li>היכנס ל־GR++ → הגדרות → עדכון אוטומטי.</li>
						<li>סמן V בעמודת "עדכון תרגילי בית" עבור הקורסים הרצויים ולחץ "בצע".</li>
						<li>לחץ "העתק סיסמת יומן" והדבק כאן למטה.</li>
					</ol>
					<div style={{display: "flex", gap: "8px", alignItems: "center"}}>
						<input
							class="input ltr mono"
							style={{maxWidth: "240px"}}
							maxLength={14}
							value={csPass}
							onInput={(e) => setCsPass((e.currentTarget as HTMLInputElement).value)}
							placeholder="סיסמת יומן (14 תווים)"
						/>
						<button
							type="button"
							class="btn btn-primary btn-sm"
							onClick={() => {
								void setStorage({cs_cal_pass: csPass.trim()}, "csPass").then(() => {
									notify("סיסמת היומן נשמרה", "ok");
									void triggerDiscovery(false);
								});
							}}
						>
							שמור סיסמה
						</button>
					</div>
				</div>
			)}

			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">WeBWorK</span>
					<span class="setting-desc">
						{!loginReady
							? "דורש הגדרת פרטי כניסה והפעלת חיבור אוטומטי."
							: wwCourses.length > 0
								? `קורסים שנמצאו (${wwEventCount} מטלות): ${wwCourses.join(", ")}.`
								: "טרם נמצאו קורסים — לחץ סנכרן מקורות עכשיו."}
					</span>
				</div>
				<Switch
					checked={st.webwork_cal_enabled}
					onChange={(val) => {
						void setStorage({webwork_cal_enabled: val}, "wwCal").then(() => {
							if (val && loginReady) void triggerDiscovery(true);
						});
					}}
				/>
			</div>

			<div style={{display: "flex", justifyContent: "flex-end"}}>
				<button
					type="button"
					class="btn btn-sm btn-primary"
					disabled={syncingSources || !loginReady}
					onClick={() => void triggerDiscovery(true)}
				>
					{syncingSources ? (
						<span class="spinner" style={{width: 13, height: 13}} />
					) : (
						<Icon name="refresh" size={14} />
					)}
					<span>{syncingSources ? "מסנכרן מקורות..." : "סנכרן מקורות עכשיו"}</span>
				</button>
			</div>
		</div>
	);
}

function ModulesTab({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const [st, ready] = useStorage([
		"panopto_save",
		"webwork_keepalive",
		"allow_timings",
		"email_preference",
		"custom_name",
		"custom_link",
	]);
	const [customName, setCustomName] = useState("");
	const [customLink, setCustomLink] = useState("");
	const [hydrated, setHydrated] = useState(false);

	useEffect(() => {
		if (!ready || hydrated) return;
		setCustomName(st.custom_name);
		setCustomLink(st.custom_link);
		setHydrated(true);
	}, [ready, hydrated, st.custom_name, st.custom_link]);

	return (
		<div class="card settings-stack">
			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">שמירת העדפות ב־Panopto</span>
					<span class="setting-desc">שומר את מהירות ההפעלה ומצב התאורה בין סרטונים.</span>
				</div>
				<Switch
					checked={st.panopto_save}
					onChange={(val) => void setStorage({panopto_save: val}, "panoptoSave")}
				/>
			</div>

			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">שמירת חיבור פעיל ב־WeBWorK</span>
					<span class="setting-desc">שולח פינג רקע כל 5 דקות בלשוניות פתוחות למניעת ניתוק.</span>
				</div>
				<Switch
					checked={st.webwork_keepalive}
					onChange={(val) => void setStorage({webwork_keepalive: val}, "wwKeepalive")}
				/>
			</div>

			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">אוטובוסים ומסעדות בקמפוס</span>
					<span class="setting-desc">הנתונים מוצגים כשירות עזר בלבד ובאחריות המשתמש.</span>
				</div>
				<Switch
					checked={st.allow_timings}
					onChange={(val) => {
						void (async () => {
							if (val) {
								const granted = await requestOptionalOrigin(CURLBUS_ORIGIN);
								if (!granted) {
									notify("גישה ל־curlbus.app לא אושרה — זמני אוטובוסים ימתינו לאישור", "info");
								}
							}
							await setStorage({allow_timings: val}, "allowTimings");
						})();
					}}
				/>
			</div>

			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">שירות מייל ברירת מחדל (להדפסה ויצירת קשר)</span>
				</div>
				<select
					class="select"
					style={{width: "160px"}}
					value={st.email_preference}
					onChange={(e) =>
						void setStorage(
							{
								email_preference: (e.currentTarget as HTMLSelectElement)
									.value as StorageData["email_preference"],
							},
							"emailPref"
						)
					}
				>
					<option value="gmail">Gmail</option>
					<option value="outlook">Outlook</option>
					<option value="program">תוכנת מייל מקומית</option>
				</select>
			</div>

			<div class="field" style={{paddingTop: "8px"}}>
				<span class="setting-title">קישור אישי מהיר בפופאפ</span>
				<span class="setting-desc">מתווסף לשורת הקיצורים בראש הפופאפ (לדוגמה: דרייב פקולטי).</span>
				<div class="form-grid-2">
					<input
						class="input"
						maxLength={22}
						placeholder="שם הקישור"
						value={customName}
						onInput={(e) => setCustomName((e.currentTarget as HTMLInputElement).value)}
					/>
					<input
						class="input ltr"
						type="url"
						placeholder="https://..."
						value={customLink}
						onInput={(e) => setCustomLink((e.currentTarget as HTMLInputElement).value)}
					/>
				</div>
				<div style={{display: "flex", justifyContent: "flex-end"}}>
					<button
						type="button"
						class="btn btn-sm btn-primary"
						onClick={() => {
							void setStorage(
								{custom_name: customName.trim(), custom_link: customLink.trim()},
								"customLink"
							);
							notify("הקישור האישי נשמר", "ok");
						}}
					>
						שמור קישור
					</button>
				</div>
			</div>
		</div>
	);
}

function CloudTab({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const [st, ready] = useStorage([
		"cloud_sync_enabled",
		"cloud_autonomous_moodle",
		"cloud_sync_url",
		"cloud_sync_token",
		"cloud_sync_last",
		"grades_sync_last",
	]);
	const [url, setUrl] = useState("");
	const [token, setToken] = useState("");
	const [showToken, setShowToken] = useState(false);
	const [showQr, setShowQr] = useState(false);
	const [testing, setTesting] = useState(false);
	const [syncing, setSyncing] = useState(false);
	const [wiping, setWiping] = useState(false);
	const [pullingGrades, setPullingGrades] = useState(false);
	const [hydrated, setHydrated] = useState(false);

	useEffect(() => {
		if (!ready || hydrated) return;
		setUrl(st.cloud_sync_url);
		setToken(st.cloud_sync_token);
		setHydrated(true);
	}, [ready, hydrated, st.cloud_sync_url, st.cloud_sync_token]);

	const normalized = normalizeCloudSyncUrl(url);
	const qrSvgData = useMemo(() => {
		if (!showQr || !normalized.ok || !token.trim()) return null;
		const pairUrl = `${normalized.url}/#pair=${encodeURIComponent(token.trim())}`;
		const qr = encode(pairUrl, {ecc: "M", border: 1});
		let pathData = "";
		for (let y = 0; y < qr.size; y++) {
			for (let x = 0; x < qr.size; x++) {
				if (qr.data[y][x]) pathData += `M${x},${y}h1v1h-1z`;
			}
		}
		return {size: qr.size, pathData};
	}, [showQr, normalized, token]);

	const copyCommand = async (cmd: string, label: string) => {
		try {
			await navigator.clipboard.writeText(cmd);
			notify(`הועתקה פקודת ההתקנה ל־${label}`, "ok");
		} catch {
			notify("לא ניתן להעתיק אוטומטית — סמן והעתק ידנית", "err");
		}
	};

	const unixSetupCmd =
		"git clone https://github.com/danprav04/technion-plus-cloud.git && cd technion-plus-cloud/cloud && npm install && npm run setup";
	const psSetupCmd =
		"git clone https://github.com/danprav04/technion-plus-cloud.git; cd technion-plus-cloud\\cloud; npm install; npm run setup";

	const saveConfig = async () => {
		const cleanUrl = url.trim().replace(/\/+$/, "");
		const cleanToken = token.trim();
		setUrl(cleanUrl);
		await setStorage({cloud_sync_url: cleanUrl, cloud_sync_token: cleanToken}, "cloudConfig");
		if (st.cloud_sync_enabled && cleanUrl && cleanToken) {
			const res = await sendBgMessage<CloudSyncStatus>({mess_t: "TE_cloud_pull_now"});
			notify(
				res?.ok
					? `נשמר וסונכרן מהענן (${res.counts?.assignments ?? 0} מטלות, ${res.counts?.grades ?? 0} ציונים)`
					: "הגדרות הענן נשמרו",
				"ok"
			);
			return;
		}
		notify("הגדרות הענן נשמרו", "ok");
	};

	const handleTest = async () => {
		setTesting(true);
		try {
			const res = await sendBgMessage<{ok: boolean; error?: string}>({
				mess_t: "TE_cloud_sync_test",
				url: url.trim(),
				token: token.trim(),
			});
			notify(
				res?.ok ? "החיבור ל־TechniOne Cloud תקין!" : translateCloudError(res?.error),
				res?.ok ? "ok" : "err"
			);
		} finally {
			setTesting(false);
		}
	};

	const handleSyncNow = async () => {
		await setStorage(
			{cloud_sync_url: url.trim().replace(/\/+$/, ""), cloud_sync_token: token.trim()},
			"cloudPreSync"
		);
		setSyncing(true);
		try {
			const res = await sendBgMessage<CloudSyncStatus>({mess_t: "TE_cloud_sync_now"});
			notify(
				res?.ok
					? `הסנכרון הושלם (${res.counts?.assignments ?? 0} מטלות, ${res.counts?.grades ?? 0} ציונים)`
					: translateCloudError(res?.error),
				res?.ok ? "ok" : "err"
			);
		} finally {
			setSyncing(false);
		}
	};

	const handlePullGrades = async () => {
		setPullingGrades(true);
		try {
			const res = await sendBgMessage<GradesSyncResult>({
				mess_t: "TE_grades_sync_now",
				allowLoginTab: true,
				reason: "settings",
			});
			notify(
				res?.ok
					? `נמשכו ${res.gradedCourses} ציונים (נוספו ${res.added}, עודכנו ${res.updated})`
					: translateGradesError(res?.error),
				res?.ok ? "ok" : "err"
			);
		} finally {
			setPullingGrades(false);
		}
	};

	const handleWipeCloudData = async () => {
		const confirmed = window.confirm(
			"האם למחוק לצמיתות את כל הנתונים המסונכרנים משרת TechniOne Cloud האישי שלך (מטלות, ציונים, קורסים, בחינות, מערכת שעות, קישור Moodle מוצפן והתראות Push)? פעולה זו אינה ניתנת לביטול."
		);
		if (!confirmed) return;
		setWiping(true);
		try {
			const res = await sendBgMessage<{ok: boolean; error?: string}>({mess_t: "TE_cloud_wipe_now"});
			notify(
				res?.ok
					? "כל הנתונים נמחקו מהענן וסנכרון הענן כובה"
					: `מחיקת הנתונים מהענן נכשלה: ${translateCloudError(res?.error)}`,
				res?.ok ? "ok" : "err"
			);
		} finally {
			setWiping(false);
		}
	};

	return (
		<div class="settings-stack">
			<div class="card settings-stack">
				<div class="setting-copy">
					<span class="setting-title">אופציונלי לגמרי — הקמת שרת ענן אישי וחינמי ב־Cloudflare</span>
					<span class="setting-desc">
						TechniOne עובד באופן מלא מקומית בדפדפן גם בלי ענן. אם תרצה גישה מהנייד (PWA), סנכרון דו־כיווני
						והתראות דדליין, תוכל להקים שרת פרטי משלך ב־Cloudflare Free ($0/חודש, ללא כרטיס אשראי) בפקודה אחת
						(דורש Node.js 22+ וחשבון Cloudflare חינמי).
					</span>
				</div>

				<div class="field">
					<div class="toolbar-row">
						<span class="field-label">Windows (PowerShell)</span>
						<button
							type="button"
							class="btn btn-xs"
							onClick={() => void copyCommand(psSetupCmd, "Windows PowerShell")}
						>
							העתק פקודה
						</button>
					</div>
					<input
						type="text"
						class="input ltr mono"
						readOnly
						value={psSetupCmd}
						onFocus={(e) => (e.currentTarget as HTMLInputElement).select()}
					/>
				</div>

				<div class="field">
					<div class="toolbar-row">
						<span class="field-label">macOS / Linux</span>
						<button
							type="button"
							class="btn btn-xs"
							onClick={() => void copyCommand(unixSetupCmd, "macOS / Linux")}
						>
							העתק פקודה
						</button>
					</div>
					<input
						type="text"
						class="input ltr mono"
						readOnly
						value={unixSetupCmd}
						onFocus={(e) => (e.currentTarget as HTMLInputElement).select()}
					/>
				</div>

				<span class="field-hint">
					הסקריפט יוצר מסד D1, מריץ את כל המיגרציות, מייצר סודות מוצפנים, פורס את השרת ומדפיס כאן בסיום את
					כתובת ה־Worker ואת ה־SYNC_TOKEN להדבקה למטה.
				</span>

				<div style={{display: "flex", gap: "8px", flexWrap: "wrap"}}>
					<a
						class="btn btn-sm btn-primary"
						href="https://github.com/danprav04/technion-plus-cloud/blob/main/docs/CLOUDFLARE_DEPLOY.md"
						target="_blank"
						rel="noopener noreferrer"
					>
						<Icon name="external" size={13} />
						<span>מדריך פריסה מלא ב־GitHub</span>
					</a>
					<a
						class="btn btn-sm"
						href="https://dash.cloudflare.com/sign-up"
						target="_blank"
						rel="noopener noreferrer"
					>
						<Icon name="external" size={13} />
						<span>פתיחת חשבון Cloudflare חינמי</span>
					</a>
				</div>
			</div>

			<div class="card settings-stack">
				<div
					class="card card-tight settings-stack"
					style={{background: "var(--surface-subtle)", gap: "6px", fontSize: "12.5px"}}
				>
					<strong style={{color: "var(--text-primary)"}}>גילוי נאות לפני הפעלת סנכרון ענן</strong>
					<span class="setting-desc">
						בהפעלת TechniOne Cloud המידע הבא נשלח אל כתובת ה־Worker האישית שתזין ב־HTTPS: מטלות (מודל, GR++,
						WeBWorK ומטלות אישיות), שמות קורסים, ציונים ומצבי ביצוע/נעיצה. בנוסף, לחיצה על כפתור משיכת
						ציונים ב־PWA שולחת פקודת <code>sync_grades</code> שמאפשרת לתוסף לפתוח לשונית רקע של{" "}
						<code>grades.technion.ac.il</code> ולסנכרן את הציונים חזרה.
					</span>
					<span class="setting-desc">
						סיסמאות הטכניון, מספר הזהות, סיסמת GR++ ועוגיות התחברות <strong>אינם נשלחים לעולם</strong>.{" "}
						<a
							href="https://github.com/danprav04/technion-plus-cloud/blob/main/docs/PRIVACY.md"
							target="_blank"
							rel="noopener noreferrer"
						>
							למדיניות הפרטיות המלאה
						</a>
					</span>
				</div>

				<div class="setting-row">
					<div class="setting-copy">
						<span class="setting-title">הפעל סנכרון עם TechniOne Cloud</span>
						<span class="setting-desc">
							מסנכרן מטלות, ציונים ושמות קורסים בלבד אל ה־Worker האישי שלך ב־HTTPS. סיסמאות ומספרי זהות
							אינם נשלחים לעולם.
						</span>
					</div>
					<Switch
						checked={st.cloud_sync_enabled}
						onChange={(val) => void setStorage({cloud_sync_enabled: val}, "cloudEnabled")}
					/>
				</div>

				<div class="setting-row">
					<div class="setting-copy">
						<span class="setting-title">סנכרון אוטונומי של מודל מהענן (אופציונלי)</span>
						<span class="setting-desc">
							כאשר מופעל במפורש, שומר ב־D1 שלך בצורה מוצפנת (AES-256-GCM) את אסימון לוח השנה לקריאה בלבד
							של מודל (<code>userid</code> + <code>authtoken</code>) לעדכונים כל 30 דקות גם כשהמחשב כבוי.
							כיבוי המתג מוחק את האסימון מהשרת בסנכרון הבא.
						</span>
					</div>
					<Switch
						checked={st.cloud_autonomous_moodle}
						onChange={(val) => {
							if (val) {
								const ok = window.confirm(
									"הפעלת סנכרון מודל אוטונומי תשלח את אסימון יומן ה־iCal לקריאה בלבד של מודל (userid + authtoken) לשרת ה־Cloudflare האישי שלך, שם הוא יוצפן ב־AES-256-GCM. האם להמשיך?"
								);
								if (!ok) return;
							}
							void setStorage({cloud_autonomous_moodle: val}, "cloudAutoMoodle");
						}}
					/>
				</div>

				<div class="field">
					<label class="field-label" htmlFor="cloud-url">
						כתובת ה־Worker
					</label>
					<input
						id="cloud-url"
						type="url"
						class="input ltr"
						placeholder="https://technion-plus-cloud.<name>.workers.dev"
						value={url}
						onInput={(e) => setUrl((e.currentTarget as HTMLInputElement).value)}
					/>
				</div>

				<div class="field">
					<label class="field-label" htmlFor="cloud-token">
						אסימון גישה (Token)
					</label>
					<div style={{display: "flex", gap: "6px"}}>
						<input
							id="cloud-token"
							type={showToken ? "text" : "password"}
							class="input ltr mono"
							autoComplete="off"
							value={token}
							onInput={(e) => setToken((e.currentTarget as HTMLInputElement).value)}
							placeholder="tpp_..."
						/>
						<button type="button" class="btn btn-sm" onClick={() => setShowToken((v) => !v)}>
							{showToken ? "הסתר" : "הצג"}
						</button>
					</div>
				</div>

				<div style={{display: "flex", gap: "8px", flexWrap: "wrap"}}>
					<button type="button" class="btn btn-primary btn-sm" onClick={() => void saveConfig()}>
						שמור הגדרות
					</button>
					<button type="button" class="btn btn-sm" disabled={testing} onClick={() => void handleTest()}>
						{testing ? "בודק..." : "בדיקת חיבור"}
					</button>
					<button type="button" class="btn btn-sm" disabled={syncing} onClick={() => void handleSyncNow()}>
						{syncing ? "מסנכרן..." : "סנכרן עכשיו"}
					</button>
					<button
						type="button"
						class="btn btn-sm"
						disabled={!normalized.ok || !token.trim()}
						onClick={() => setShowQr((v) => !v)}
					>
						<Icon name="qr" size={14} />
						<span>{showQr ? "הסתר QR" : "קוד QR לנייד"}</span>
					</button>
					{normalized.ok && (
						<a class="btn btn-sm" href={normalized.url} target="_blank" rel="noopener noreferrer">
							<Icon name="external" size={13} />
							<span>פתח לוח בקרה</span>
						</a>
					)}
					<button
						type="button"
						class="btn btn-sm btn-danger"
						disabled={wiping || !normalized.ok || !token.trim()}
						onClick={() => void handleWipeCloudData()}
					>
						<Icon name="trash" size={13} />
						<span>{wiping ? "מוחק מהענן..." : "מחק את כל הנתונים בענן"}</span>
					</button>
				</div>

				{showQr && qrSvgData && (
					<div class="qr-panel">
						<div class="qr-box">
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox={`0 0 ${qrSvgData.size} ${qrSvgData.size}`}
								width="168"
								height="168"
								role="img"
								aria-label="קוד QR לצימוד הנייד ל־TechniOne Cloud"
							>
								<rect width={qrSvgData.size} height={qrSvgData.size} fill="#ffffff" />
								<path d={qrSvgData.pathData} fill="#000000" />
							</svg>
						</div>
						<div class="settings-stack" style={{gap: "6px", maxWidth: "360px"}}>
							<strong class="ltr">{normalized.ok ? new URL(normalized.url).hostname : ""}</strong>
							<span class="setting-desc">
								סרוק עם מצלמת הטלפון או מתוך כפתור סריקת QR במסך ההתחברות של TechniOne Cloud.
							</span>
							<span class="badge badge-warn">הקוד מכיל את אסימון הגישה שלך — אל תשתף צילום מסך</span>
						</div>
					</div>
				)}

				{st.cloud_sync_last && (
					<div class={`banner${st.cloud_sync_last.ok ? " banner-success" : " banner-danger"}`}>
						<span>
							{st.cloud_sync_last.ok
								? `סנכרון אחרון הצליח (${formatRelativeTime(st.cloud_sync_last.at)})`
								: `סנכרון אחרון נכשל (${formatRelativeTime(st.cloud_sync_last.at)}): ${translateCloudError(st.cloud_sync_last.error)}`}
						</span>
					</div>
				)}
			</div>

			<div class="card settings-stack">
				<div class="toolbar-row">
					<div class="setting-copy">
						<span class="setting-title">משיכת ציונים ידנית מפורטל הציונים</span>
						<span class="setting-desc">
							{st.grades_sync_last
								? st.grades_sync_last.ok
									? `משיכה אחרונה (${formatRelativeTime(st.grades_sync_last.at)}): ${st.grades_sync_last.gradedCourses} ציונים`
									: `משיכה אחרונה נכשלה: ${translateGradesError(st.grades_sync_last.error)}`
								: "טרם נמשכו ציונים מ־grades.technion.ac.il."}
						</span>
					</div>
					<button
						type="button"
						class="btn btn-sm"
						disabled={pullingGrades}
						onClick={() => void handlePullGrades()}
					>
						{pullingGrades ? "מושך..." : "משוך ציונים עכשיו"}
					</button>
				</div>
			</div>
		</div>
	);
}

function AppearanceTab() {
	const [st] = useStorage(["theme", "notif_vol", "alerts_sound"]);
	const playSample = () => {
		const audio = new Audio(chrome.runtime.getURL("resources/notification.mp3"));
		audio.volume = st.notif_vol;
		void audio.play().catch(() => {});
	};

	return (
		<div class="card settings-stack">
			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">ערכת נושא</span>
					<span class="setting-desc">חלה על הפופאפ והמרחב של TechniOne.</span>
				</div>
				<div class="tabs">
					{(
						[
							["dark", "כהה"],
							["light", "בהירה"],
							["auto", "אוטומטי"],
						] as const
					).map(([val, label]) => (
						<button
							key={val}
							type="button"
							class={`tab-btn${st.theme === val ? " active" : ""}`}
							onClick={() => void setStorage({theme: val}, "themeChange")}
						>
							{label}
						</button>
					))}
				</div>
			</div>

			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">צליל התראות</span>
					<span class="setting-desc">הפעלת צליל בהתראות מטלות חדשות ואוטובוסים.</span>
				</div>
				<Switch
					checked={st.alerts_sound}
					onChange={(val) => void setStorage({alerts_sound: val}, "alertsSound")}
				/>
			</div>

			<div class="field">
				<label class="field-label" htmlFor="notif-vol">
					עוצמת צליל ({Math.round(st.notif_vol * 100)}%)
				</label>
				<div style={{display: "flex", alignItems: "center", gap: "12px"}}>
					<input
						id="notif-vol"
						type="range"
						style={{flex: 1, maxWidth: "280px"}}
						min="0"
						max="1"
						step="0.1"
						value={st.notif_vol}
						onInput={(e) =>
							void setStorage(
								{notif_vol: parseFloat((e.currentTarget as HTMLInputElement).value)},
								"notifVol"
							)
						}
					/>
					<button type="button" class="btn btn-sm" onClick={playSample}>
						בדוק צליל
					</button>
				</div>
			</div>
		</div>
	);
}

function BackupTab({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const fileRef = useRef<HTMLInputElement>(null);
	const [storageKb, setStorageKb] = useState<string>("—");
	const [includeSecrets, setIncludeSecrets] = useState(false);

	useEffect(() => {
		void chrome.storage.local.getBytesInUse(null).then((bytes) => {
			setStorageKb(`${(bytes / 1000).toFixed(2)} KB`);
		});
	}, []);

	const handleExport = async () => {
		const json = await exportBackupJson({includeSecrets});
		const blob = new Blob([json], {type: "application/json;charset=utf-8"});
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `technione-backup-${new Date().toISOString().slice(0, 10)}.json`;
		a.click();
		URL.revokeObjectURL(url);
		notify(includeSecrets ? "קובץ גיבוי מלא (כולל פרטים רגישים) נוצר והורד" : "קובץ הגיבוי נוצר והורד", "ok");
	};

	const handleImport = async (file: File | undefined) => {
		if (!file) return;
		try {
			const count = await importBackupJson(await file.text());
			notify(`שוחזרו ${count} הגדרות ומפתחות בהצלחה`, "ok");
			const bytes = await chrome.storage.local.getBytesInUse(null);
			setStorageKb(`${(bytes / 1000).toFixed(2)} KB`);
			void sendBgMessage({mess_t: "TE_update_info_now", forceWebwork: true});
			const {cloud_sync_enabled = false} = (await chrome.storage.local.get({cloud_sync_enabled: false})) as {
				cloud_sync_enabled?: boolean;
			};
			if (cloud_sync_enabled) {
				void sendBgMessage({mess_t: "TE_cloud_pull_now"});
			}
		} catch (err) {
			console.error("TechniOne: backup import failed", err);
			notify("קובץ הגיבוי אינו תקין", "err");
		}
	};

	return (
		<div class="card settings-stack">
			<div class="setting-copy">
				<span class="setting-title">גיבוי ושחזור (תואם גם לגיבויי Technion++)</span>
				<span class="setting-desc">
					כברירת מחדל, הייצוא אינו כולל סיסמאות, מספר זהות ואסימוני גישה (מיוצאים רק העדפות, קורסים, ציונים
					ומטלות אישיות).
				</span>
			</div>
			<label style={{display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", cursor: "pointer"}}>
				<input
					type="checkbox"
					checked={includeSecrets}
					onChange={(e) => setIncludeSecrets((e.currentTarget as HTMLInputElement).checked)}
				/>
				<span>כלול פרטים רגישים (סיסמת הטכניון, מספר זהות, סיסמת GR++ ואסימוני Moodle / Cloud)</span>
			</label>
			{includeSecrets && (
				<div class="banner banner-warn">
					<span>
						אזהרה: הקובץ שייוצא יכיל פרטים רגישים (סיסמה, מספר זהות ואסימוני גישה) ללא הצפנה חזקה. שמור אותו
						באופן פרטי ואל תשתף אותו.
					</span>
				</div>
			)}
			<div style={{display: "flex", gap: "8px", flexWrap: "wrap"}}>
				<button type="button" class="btn btn-primary btn-sm" onClick={() => void handleExport()}>
					<Icon name="download" size={14} />
					<span>{includeSecrets ? "ייצוא גיבוי מלא (JSON)" : "ייצוא גיבוי JSON"}</span>
				</button>
				<button type="button" class="btn btn-sm" onClick={() => fileRef.current?.click()}>
					<Icon name="upload" size={14} />
					<span>ייבוא גיבוי JSON</span>
				</button>
				<input
					ref={fileRef}
					type="file"
					accept=".json,application/json"
					hidden
					onChange={(e) => {
						const input = e.currentTarget as HTMLInputElement;
						void handleImport(input.files?.[0]);
						input.value = "";
					}}
				/>
			</div>
			<div class="field-hint tnum">שטח אחסון מקומי בשימוש: {storageKb}</div>
		</div>
	);
}

function AboutTab() {
	const version = chrome.runtime.getManifest().version;

	return (
		<div class="card settings-stack">
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: "12px",
				}}
			>
				<BrandMark size={34} />
				<span class="badge tnum">גרסה {version}</span>
			</div>

			<p class="setting-desc" style={{fontSize: "13px", maxWidth: "680px"}}>
				<strong>TechniOne</strong> מאגד את כלי הלימוד, המטלות ומחשבון הממוצע במקום אחד נקי ומהיר ועובד באופן מלא
				מקומית בדפדפן. סיסמאות ומספר הזהות נשמרים בדפדפן בלבד (ונשלחים ישירות לאתרי הטכניון/Microsoft בהתחברות
				אוטומטית). סנכרון הענן הוא אופציונלי ומתבצע אך ורק אל שרת Cloudflare אישי שאתה פורס בעצמך.
			</p>

			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-title">קרדיט ורישיון קוד פתוח (GPL-3.0)</span>
					<span class="setting-desc">
						מבוסס על הפרויקט הפתוח{" "}
						<a
							href="https://github.com/TheBooker66/Technion-Plus-Plus"
							target="_blank"
							rel="noopener noreferrer"
						>
							Technion++ (TheBooker66)
						</a>{" "}
						— תודה למאור לוי ולאיתן עמירן על הפיתוח המקורי. אינו מוגש או נתמך על ידי הטכניון.
					</span>
				</div>
			</div>

			<div style={{display: "flex", gap: "8px", flexWrap: "wrap"}}>
				<a
					class="btn btn-sm"
					href="https://github.com/danprav04/technion-plus-cloud"
					target="_blank"
					rel="noopener noreferrer"
				>
					<Icon name="code" size={14} />
					<span>מאגר הקוד</span>
				</a>
				<a
					class="btn btn-sm"
					href="https://github.com/danprav04/technion-plus-cloud/blob/main/docs/CLOUDFLARE_DEPLOY.md"
					target="_blank"
					rel="noopener noreferrer"
				>
					<Icon name="cloud" size={14} />
					<span>מדריך פריסה ל־Cloudflare</span>
				</a>
				<a
					class="btn btn-sm"
					href="https://github.com/danprav04/technion-plus-cloud/blob/main/docs/PRIVACY.md"
					target="_blank"
					rel="noopener noreferrer"
				>
					<Icon name="shield" size={14} />
					<span>מדיניות פרטיות</span>
				</a>
				<a
					class="btn btn-sm"
					href="https://github.com/danprav04/technion-plus-cloud/issues"
					target="_blank"
					rel="noopener noreferrer"
				>
					<Icon name="external" size={14} />
					<span>דווח על תקלה / תמיכה</span>
				</a>
			</div>
		</div>
	);
}
