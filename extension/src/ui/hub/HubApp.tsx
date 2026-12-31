import {useCallback, useEffect, useState} from "preact/hooks";
import {normalizeCloudSyncUrl} from "../../js/cloud_sync.js";
import {setStorage, useStorage} from "../../js/core/storage.js";
import {formatRelativeTime, getFailedCloudSources} from "../../js/utils.js";
import {BrandMark} from "../components/BrandMark";
import {Icon} from "../components/Icons";
import {ToastRegion, type ToastMessage} from "../components/Toast";
import {AssignmentsView} from "./views/AssignmentsView";
import {GpaView} from "./views/GpaView";
import {ToolsView} from "./views/ToolsView";
import {CampusView} from "./views/CampusView";
import {SettingsView} from "./views/SettingsView";

export interface ParsedRoute {
	section: HubSection;
	sub: string;
}

const VALID_SECTIONS = new Set<HubSection>(["assignments", "gpa", "tools", "campus", "settings"]);

function parseHashRoute(): ParsedRoute {
	const raw = window.location.hash.replace(/^#\/?/, "").trim();
	// Opening Chrome's options_ui loads hub.html with no hash -> land cleanly on Settings.
	if (!raw) return {section: "settings", sub: "account"};
	const [secRaw, sub = ""] = raw.split("/");
	const section: HubSection = VALID_SECTIONS.has(secRaw as HubSection) ? (secRaw as HubSection) : "assignments";
	return {section, sub};
}

const NAV_ITEMS: {id: HubSection; label: string; icon: string; defaultSub?: string}[] = [
	{id: "assignments", label: "מטלות", icon: "tasks"},
	{id: "gpa", label: "מחשבון ממוצע", icon: "graduation"},
	{id: "tools", label: "כלים", icon: "wrench", defaultSub: "pdf"},
	{id: "campus", label: "קמפוס וקישורים", icon: "compass", defaultSub: "buses"},
	{id: "settings", label: "הגדרות וסנכרון", icon: "settings", defaultSub: "account"},
];

export function HubApp() {
	const [route, setRoute] = useState<ParsedRoute>(parseHashRoute);
	const [toasts, setToasts] = useState<ToastMessage[]>([]);
	const [openCount, setOpenCount] = useState<number>(0);
	const [st] = useStorage(["theme", "cloud_sync_enabled", "cloud_sync_url", "cloud_sync_last"]);
	const cloudUrl = (() => {
		const norm = normalizeCloudSyncUrl(st.cloud_sync_url);
		return norm.ok ? norm.url : null;
	})();

	const navigate = useCallback((section: HubSection, sub = "") => {
		const path = sub ? `#/${section}/${sub}` : `#/${section}`;
		if (window.location.hash !== path) {
			window.location.hash = path;
		} else {
			setRoute({section, sub});
		}
	}, []);

	const pushToast = useCallback((text: string, kind: ToastMessage["kind"] = "info") => {
		const id = Date.now() + Math.random();
		setToasts((prev) => [...prev, {id, text, kind}]);
		setTimeout(() => {
			setToasts((prev) => prev.filter((t) => t.id !== id));
		}, 3200);
	}, []);

	useEffect(() => {
		const onHashChange = () => setRoute(parseHashRoute());
		window.addEventListener("hashchange", onHashChange);
		return () => window.removeEventListener("hashchange", onHashChange);
	}, []);

	const toggleQuickTheme = () => {
		const isDark = document.documentElement.dataset.resolvedTheme === "dark";
		void setStorage({theme: isDark ? "light" : "dark"}, "hubThemeToggle");
	};

	const cloudBadge = (() => {
		if (!st.cloud_sync_enabled) return {dot: "", label: "מצב מקומי"};
		if (!st.cloud_sync_last) return {dot: "dot-warn", label: "ממתין לסנכרון"};
		if (st.cloud_sync_last.ok) {
			if (getFailedCloudSources(st.cloud_sync_last.sources).length > 0) {
				return {dot: "dot-warn", label: `סונכרן חלקית ${formatRelativeTime(st.cloud_sync_last.at)}`};
			}
			return {dot: "dot-ok", label: `סונכרן ${formatRelativeTime(st.cloud_sync_last.at)}`};
		}
		return {dot: "dot-err", label: "שגיאת סנכרון"};
	})();

	return (
		<div class="hub-shell">
			<aside class="hub-sidebar" aria-label="ניווט ראשי">
				<div class="hub-brand">
					<BrandMark size={26} />
					<button
						type="button"
						class="icon-btn"
						onClick={toggleQuickTheme}
						title="החלף ערכת נושא"
						aria-label="החלף ערכת נושא"
					>
						<Icon name={st.theme === "light" ? "moon" : "sun"} size={15} />
					</button>
				</div>

				<nav class="hub-nav">
					{NAV_ITEMS.map((item) => (
						<button
							key={item.id}
							type="button"
							class={`nav-item${route.section === item.id ? " active" : ""}`}
							onClick={() => navigate(item.id, item.defaultSub ?? "")}
						>
							<span class="nav-icon">
								<Icon name={item.icon} size={16} />
							</span>
							<span class="nav-label">{item.label}</span>
							{item.id === "assignments" && openCount > 0 && (
								<span class="nav-badge tnum">{openCount}</span>
							)}
						</button>
					))}
				</nav>

				<div class="hub-sidebar-footer">
					<button
						type="button"
						class="sidebar-sync-row"
						onClick={() => navigate("settings", "cloud")}
						title="הגדרות TechniOne Cloud"
					>
						<span class="sidebar-sync-info">
							<span class={`dot ${cloudBadge.dot}`} />
							<span>{cloudBadge.label}</span>
						</span>
						<Icon name="cloud" size={14} />
					</button>
					{cloudUrl && (
						<a
							class="btn btn-sm"
							href={cloudUrl}
							target="_blank"
							rel="noopener noreferrer"
							style={{width: "100%", justifyContent: "space-between"}}
						>
							<span>פתח את TechniOne Web</span>
							<Icon name="external" size={13} />
						</a>
					)}
				</div>
			</aside>

			<main class="hub-main">
				{route.section === "assignments" && (
					<AssignmentsView onOpenCountChange={setOpenCount} notify={pushToast} />
				)}
				{route.section === "gpa" && <GpaView notify={pushToast} />}
				{route.section === "tools" && (
					<ToolsView
						activeTab={route.sub || "pdf"}
						onTabChange={(tab) => navigate("tools", tab)}
						notify={pushToast}
					/>
				)}
				{route.section === "campus" && (
					<CampusView
						activeTab={route.sub || "buses"}
						onTabChange={(tab) => navigate("campus", tab)}
						notify={pushToast}
					/>
				)}
				{route.section === "settings" && (
					<SettingsView
						activeTab={route.sub || "account"}
						onTabChange={(tab) => navigate("settings", tab)}
						notify={pushToast}
					/>
				)}
			</main>

			<ToastRegion toasts={toasts} />
		</div>
	);
}
