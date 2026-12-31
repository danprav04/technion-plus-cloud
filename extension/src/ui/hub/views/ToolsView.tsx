import {Icon} from "../../components/Icons";
import type {ToastMessage} from "../../components/Toast";
import {PdfInverterTool} from "./tools/PdfInverterTool";
import {PrintTool} from "./tools/PrintTool";
import {DownloadsTool} from "./tools/DownloadsTool";

const TABS = [
	{id: "pdf", label: "PDF כהה←בהיר", icon: "fileText"},
	{id: "print", label: "שליחה להדפסה", icon: "printer"},
	{id: "downloads", label: "מנהל הורדות", icon: "download"},
];

export function ToolsView({
	activeTab,
	onTabChange,
	notify,
}: {
	activeTab: string;
	onTabChange: (tab: string) => void;
	notify: (text: string, kind?: ToastMessage["kind"]) => void;
}) {
	const current = TABS.some((t) => t.id === activeTab) ? activeTab : "pdf";
	return (
		<>
			<header class="view-header">
				<div>
					<h1 class="view-title">כלים</h1>
					<p class="view-subtitle">המרת PDF להדפסה, הדפסה בקמפוס והורדות</p>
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

			{current === "pdf" && <PdfInverterTool notify={notify} />}
			{current === "print" && <PrintTool />}
			{current === "downloads" && <DownloadsTool />}
		</>
	);
}
