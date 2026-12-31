import {useCallback, useEffect, useMemo, useRef, useState} from "preact/hooks";
import {getSystemLabel, loadAllAssignments, toggleAssignmentDone} from "../../js/core/assignments.js";
import {openHub} from "../../js/core/hub_nav.js";
import {normalizeCloudSyncUrl, QUICK_JUMP_LINKS} from "../../js/core/links.js";
import {sendBgMessage} from "../../js/core/messages.js";
import {setStorage, useStorage} from "../../js/core/storage.js";
import {
	formatDueCountdown,
	formatRelativeTime,
	getFailedCloudSources,
	resetBadge,
	translateCloudError,
} from "../../js/utils.js";
import {BrandMark} from "../components/BrandMark";
import {Icon} from "../components/Icons";
import {Switch} from "../components/Switch";

const POPUP_KEYS: (keyof StorageData)[] = [
	"enable_login",
	"external_enable",
	"quick_login",
	"alerts_sound",
	"custom_name",
	"custom_link",
	"cloud_sync_enabled",
	"cloud_sync_url",
	"cloud_sync_token",
	"cloud_sync_last",
	"cloud_assignments_cache",
	"dl_current",
];

export function PopupApp() {
	const [st, ready] = useStorage(POPUP_KEYS);
	const [assignments, setAssignments] = useState<HWAssignment[]>([]);
	const [loadingTasks, setLoadingTasks] = useState(true);
	const [syncing, setSyncing] = useState(false);
	const [busError, setBusError] = useState(false);
	const refreshSeqRef = useRef(0);
	const initialLoadDoneRef = useRef(false);

	useEffect(() => {
		void (async () => {
			const bg = await chrome.action.getBadgeBackgroundColor({});
			if (bg[0] === 215 && bg[1] === 0 && bg[2] === 34) setBusError(true);
			await resetBadge();
			await setStorage({cal_seen: 0}, "popupClearSeen");
		})();
	}, []);

	const refreshAssignments = useCallback(async (includeFeeds = true) => {
		const seq = ++refreshSeqRef.current;
		const res = await loadAllAssignments({includeExternalFeeds: includeFeeds});
		if (seq !== refreshSeqRef.current) return;
		setAssignments(res.assignments);
		setLoadingTasks(false);
	}, []);

	useEffect(() => {
		if (initialLoadDoneRef.current) {
			void refreshAssignments(false);
			return;
		}
		initialLoadDoneRef.current = true;
		let cancelled = false;
		const seq = ++refreshSeqRef.current;
		setLoadingTasks(true);
		void (async () => {
			const local = await loadAllAssignments({includeExternalFeeds: false});
			if (!cancelled && seq === refreshSeqRef.current) setAssignments(local.assignments);
			const full = await loadAllAssignments({includeExternalFeeds: true});
			if (!cancelled && seq === refreshSeqRef.current) {
				setAssignments(full.assignments);
				setLoadingTasks(false);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [st.cloud_assignments_cache, refreshAssignments]);

	// Automatically pull fresh state from TechniOne Cloud whenever the popup opens.
	useEffect(() => {
		if (!ready || !st.cloud_sync_enabled || !st.cloud_sync_url || !st.cloud_sync_token) return;
		void sendBgMessage<CloudSyncStatus>({mess_t: "TE_cloud_pull_now"}).then((res) => {
			if (res?.ok) void refreshAssignments(false);
		});
	}, [ready, st.cloud_sync_enabled, st.cloud_sync_url, st.cloud_sync_token, refreshAssignments]);

	const cloudWebUrl = useMemo(() => {
		const norm = normalizeCloudSyncUrl(st.cloud_sync_url);
		return norm.ok ? norm.url : null;
	}, [st.cloud_sync_url]);

	const cloudStatus = useMemo(() => {
		if (!st.cloud_sync_enabled) return {dot: "", label: "מקומי", title: "סנכרון ענן כבוי"};
		const last = st.cloud_sync_last;
		if (!last) return {dot: "dot-warn", label: "ממתין", title: "טרם בוצע סנכרון מלא"};
		if (!last.ok) {
			return {dot: "dot-err", label: "שגיאה", title: translateCloudError(last.error)};
		}
		const failedSources = getFailedCloudSources(last.sources);
		if (failedSources.length > 0) {
			const details = failedSources
				.map((s) => `${getSystemLabel(s.sys)}: ${translateCloudError(s.error)}`)
				.join(" · ");
			return {
				dot: "dot-warn",
				label: `${formatRelativeTime(last.at)} (חלקי)`,
				title: `שגיאה בחלק מהמקורות — ${details}`,
			};
		}
		return {dot: "dot-ok", label: formatRelativeTime(last.at), title: "הסנכרון האחרון הושלם"};
	}, [st.cloud_sync_enabled, st.cloud_sync_last]);

	const topUpcoming = useMemo(() => assignments.filter((a) => !a.done).slice(0, 4), [assignments]);

	const jumpLinks = useMemo(() => {
		const list = [...QUICK_JUMP_LINKS];
		if (st.custom_name && st.custom_link) {
			list.push({
				id: "custom",
				label: st.custom_name,
				url: st.custom_link,
				title: st.custom_name,
			});
		}
		return list;
	}, [st.custom_name, st.custom_link]);

	const handleToggleDone = async (item: HWAssignment) => {
		refreshSeqRef.current++;
		setAssignments((prev) =>
			prev.map((row) => (row.sys === item.sys && row.eventID === item.eventID ? {...row, done: !row.done} : row))
		);
		await toggleAssignmentDone(item);
	};

	const handleSyncNow = async () => {
		if (syncing) return;
		setSyncing(true);
		try {
			await sendBgMessage<CloudSyncStatus>({mess_t: "TE_cloud_sync_now"});
			await refreshAssignments(false);
		} finally {
			setSyncing(false);
		}
	};

	const openExternal = (url: string | null | undefined) => {
		if (!url) return;
		void chrome.tabs.create({url});
	};

	return (
		<div class="popup-shell">
			<header class="popup-header">
				<BrandMark size={24} />
				<div class="popup-header-actions">
					{cloudWebUrl && st.cloud_sync_enabled ? (
						<a
							class="cloud-pill"
							href={cloudWebUrl}
							target="_blank"
							rel="noopener noreferrer"
							title={`פתח את TechniOne Cloud (${cloudWebUrl})`}
						>
							<span class={`dot ${cloudStatus.dot}`} />
							<span>Web</span>
							<Icon name="external" size={11} />
						</a>
					) : (
						<button
							type="button"
							class="cloud-pill"
							onClick={() => void openHub("/settings/cloud")}
							title="הגדרת סנכרון ענן אופציונלי (Cloudflare)"
						>
							<Icon name="cloud" size={12} />
							<span>ענן (אופציונלי)</span>
						</button>
					)}
					{st.cloud_sync_enabled && cloudWebUrl && (
						<button
							type="button"
							class="icon-btn"
							disabled={syncing}
							onClick={() => void handleSyncNow()}
							aria-label="סנכרן דו-כיווני עכשיו"
							title="סנכרן דו-כיווני עכשיו"
						>
							{syncing ? (
								<span class="spinner" style={{width: 13, height: 13}} />
							) : (
								<Icon name="refresh" size={15} />
							)}
						</button>
					)}
					<button
						type="button"
						class="icon-btn"
						onClick={() => void openHub("/settings/account")}
						aria-label="הגדרות"
						title="הגדרות"
					>
						<Icon name="settings" size={16} />
					</button>
				</div>
			</header>

			<div class="popup-body">
				{busError && (
					<div class="banner banner-danger">
						<span>אירעה שגיאה בהתראת אוטובוס. התראות קיימות נמחקו.</span>
					</div>
				)}

				{ready && !st.enable_login && !st.external_enable && (
					<div class="banner banner-warn">
						<span>טרם הוגדרו פרטי התחברות</span>
						<button type="button" class="btn btn-xs" onClick={() => void openHub("/settings/account")}>
							הגדרה
						</button>
					</div>
				)}

				<div class="popup-toggles">
					<Switch
						id="quick-login-sw"
						checked={st.quick_login}
						label="חיבור אוטומטי"
						onChange={(val) => void setStorage({quick_login: val}, "popupQuickLogin")}
					/>
					<Switch
						id="alerts-sound-sw"
						checked={st.alerts_sound}
						label="צליל התראות"
						onChange={(val) => void setStorage({alerts_sound: val}, "popupSound")}
					/>
				</div>

				<div class="quick-jump" aria-label="קישורים מהירים">
					{jumpLinks.map((link) => (
						<a
							key={link.id}
							class="jump-pill"
							href={link.url}
							title={link.title}
							target="_blank"
							rel="noopener noreferrer"
						>
							{link.label}
						</a>
					))}
				</div>

				<section aria-label="מטלות קרובות">
					<div class="section-head">
						<span class="section-title">
							מטלות קרובות
							{topUpcoming.length > 0 && ` (${assignments.filter((a) => !a.done).length})`}
						</span>
						<button type="button" class="section-link" onClick={() => void openHub("/assignments")}>
							<span>הכל</span>
							<Icon name="arrowLeft" size={12} />
						</button>
					</div>
					<div class="popup-tasks">
						{topUpcoming.length === 0 ? (
							<div class="popup-tasks-empty">
								{loadingTasks ? (
									<div style={{display: "inline-flex", alignItems: "center", gap: "8px"}}>
										<span class="spinner" />
										<span>טוען מטלות...</span>
									</div>
								) : (
									"אין מטלות פתוחות כרגע 🎉"
								)}
							</div>
						) : (
							topUpcoming.map((item) => {
								const due = formatDueCountdown(item.timestamp);
								return (
									<div key={`${item.sys}:${item.eventID}`} class="popup-task-row">
										<button
											type="button"
											class="task-check"
											title="סמן כהושלמה"
											aria-label={`סמן את ${item.name} כהושלמה`}
											onClick={() => void handleToggleDone(item)}
										>
											<Icon name="check" size={11} />
										</button>
										<button
											type="button"
											class="popup-task-main"
											onClick={() =>
												item.url ? openExternal(item.url) : void openHub("/assignments")
											}
										>
											<span class="popup-task-title">{item.name}</span>
											<span class="popup-task-meta">
												<span class={`dot dot-${item.sys}`} />
												<span>{getSystemLabel(item.sys)}</span>
												{item.course && <span class="popup-task-course">· {item.course}</span>}
											</span>
										</button>
										<span
											class={`popup-task-due tnum${due.tone !== "normal" ? ` ${due.tone}` : ""}`}
										>
											{due.label}
										</span>
									</div>
								);
							})
						)}
					</div>
				</section>

				<section aria-label="כלים">
					<div class="tool-grid">
						<button type="button" class="tool-tile" onClick={() => void openHub("/assignments")}>
							<span class="tool-tile-icon">
								<Icon name="tasks" size={16} />
							</span>
							<span class="tool-tile-text">
								<span class="tool-tile-title">המרחב שלי</span>
								<span class="tool-tile-sub">מטלות וסינון</span>
							</span>
						</button>
						<button type="button" class="tool-tile" onClick={() => void openHub("/gpa")}>
							<span class="tool-tile-icon">
								<Icon name="graduation" size={16} />
							</span>
							<span class="tool-tile-text">
								<span class="tool-tile-title">מחשבון ממוצע</span>
								<span class="tool-tile-sub">ציונים ונק"ז</span>
							</span>
						</button>
						<button type="button" class="tool-tile" onClick={() => void openHub("/tools/pdf")}>
							<span class="tool-tile-icon">
								<Icon name="fileText" size={16} />
							</span>
							<span class="tool-tile-text">
								<span class="tool-tile-title">PDF כהה←בהיר</span>
								<span class="tool-tile-sub">המרה ל־A4</span>
							</span>
						</button>
						<button
							type="button"
							class="tool-tile"
							onClick={() => void openHub(st.dl_current ? "/tools/downloads" : "/campus/buses")}
						>
							<span class="tool-tile-icon">
								<Icon name={st.dl_current ? "download" : "compass"} size={16} />
							</span>
							<span class="tool-tile-text">
								<span class="tool-tile-title">{st.dl_current ? "הורדה פעילה" : "קמפוס ועוד"}</span>
								<span class="tool-tile-sub">
									{st.dl_current ? "תור ההורדות" : "אוטובוסים וקישורים"}
								</span>
							</span>
						</button>
					</div>
				</section>
			</div>

			<footer class="popup-footer">
				<span style={{display: "inline-flex", alignItems: "center", gap: "5px"}} title={cloudStatus.title}>
					<span class={`dot ${cloudStatus.dot}`} />
					<span>ענן: {cloudStatus.label}</span>
				</span>
				{cloudWebUrl ? (
					<a class="popup-footer-link" href={cloudWebUrl} target="_blank" rel="noopener noreferrer">
						<span>TechniOne Cloud</span>
						<Icon name="external" size={11} />
					</a>
				) : (
					<button type="button" class="popup-footer-link" onClick={() => void openHub("/settings/cloud")}>
						<span>הגדרת סנכרון</span>
						<Icon name="arrowLeft" size={11} />
					</button>
				)}
			</footer>
			<div class="popup-footer-bar" />
		</div>
	);
}
