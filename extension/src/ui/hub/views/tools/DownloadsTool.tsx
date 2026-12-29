import {useEffect, useState} from "preact/hooks";
import {setStorage, useStorage} from "../../../../js/core/storage.js";
import {EmptyState} from "../../../components/EmptyState";
import {Icon} from "../../../components/Icons";

interface ActiveDownloadInfo {
	filename: string;
	paused: boolean;
	received: number;
	total: number;
}

export function DownloadsTool() {
	const [st] = useStorage(["dl_current", "dl_queue"]);
	const [active, setActive] = useState<ActiveDownloadInfo | null>(null);

	useEffect(() => {
		if (!st.dl_current) {
			setActive(null);
			return;
		}
		const poll = () => {
			chrome.downloads.search({id: st.dl_current}, (items) => {
				const item = items?.[0];
				if (!item) {
					setActive(null);
					return;
				}
				setActive({
					filename: item.filename || "קובץ בהורדה",
					paused: item.paused,
					received: item.bytesReceived,
					total: item.totalBytes,
				});
			});
		};
		poll();
		const id = setInterval(poll, 1000);
		return () => clearInterval(id);
	}, [st.dl_current]);

	const removeItem = async (entryIndex: number, fileIndex: number) => {
		const next = (st.dl_queue ?? []).map((entry) => ({...entry, list: [...entry.list]}));
		next[entryIndex]?.list.splice(fileIndex, 1);
		if (next[entryIndex]?.list.length === 0) next.splice(entryIndex, 1);
		await setStorage({dl_queue: next}, "removeQueuedDownload");
	};

	const flattened = (st.dl_queue ?? []).flatMap((entry, entryIndex) =>
		entry.list.map((file, fileIndex) => ({
			key: `${entryIndex}-${fileIndex}-${file.u}`,
			name: file.n,
			sys: ["מודל", "Panopto", "GR++", "Webcourse"][entry.sys] ?? "קובץ",
			entryIndex,
			fileIndex,
		}))
	);

	const pct = active && active.total > 0 ? Math.min(100, Math.round((active.received / active.total) * 100)) : 0;

	return (
		<div class="settings-stack">
			{active && (
				<div class="card settings-stack" style={{gap: "10px"}}>
					<div class="toolbar-row">
						<strong>{active.filename.split(/[\\/]/).pop()}</strong>
						<span class="badge badge-success tnum">
							{active.paused ? "מושהה" : "מוריד"} · {pct}%
						</span>
					</div>
					<div class="progress-track">
						<div class="progress-fill" style={{width: `${pct}%`}} />
					</div>
					<div class="field-hint tnum">
						{(active.received / 1_048_576).toFixed(1)} MB
						{active.total > 0 ? ` / ${(active.total / 1_048_576).toFixed(1)} MB` : ""}
					</div>
				</div>
			)}

			{flattened.length === 0 ? (
				<div class="card">
					<EmptyState
						icon="download"
						title={active ? "אין קבצים נוספים בתור" : "תור ההורדות ריק"}
						description="לחץ על כפתורי ההורדה המרוכזת במודל, Panopto או אתרי הקורסים של מדמ״ח."
					/>
				</div>
			) : (
				<div class="task-list">
					{flattened.map((item) => (
						<div key={item.key} class="task-card" style={{alignItems: "center"}}>
							<Icon name="download" size={16} />
							<div class="task-card-body">
								<span class="task-card-title" style={{fontSize: "13px"}}>
									{item.name}
								</span>
								<span class="field-hint">{item.sys}</span>
							</div>
							<button
								type="button"
								class="icon-btn"
								title="הסר מהתור"
								onClick={() => void removeItem(item.entryIndex, item.fileIndex)}
							>
								<Icon name="close" size={14} />
							</button>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
