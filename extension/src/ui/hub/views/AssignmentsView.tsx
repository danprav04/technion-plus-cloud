import {useCallback, useEffect, useMemo, useRef, useState} from "preact/hooks";
import {
	deletePersonalAssignment,
	getSystemLabel,
	loadAllAssignments,
	savePersonalAssignment,
	toggleAssignmentDone,
	toggleAssignmentPin,
} from "../../../js/core/assignments.js";
import {sendBgMessage} from "../../../js/core/messages.js";
import {setStorage, useStorage} from "../../../js/core/storage.js";
import {formatDueCountdown, resetBadge} from "../../../js/utils.js";
import {EmptyState} from "../../components/EmptyState";
import {Icon} from "../../components/Icons";
import type {ToastMessage} from "../../components/Toast";

type ViewTab = "open" | "done" | "personal";

export function AssignmentsView({
	onOpenCountChange,
	notify,
}: {
	onOpenCountChange: (count: number) => void;
	notify: (text: string, kind?: ToastMessage["kind"]) => void;
}) {
	const [st] = useStorage(["filter_toggles", "cloud_sync_enabled", "cloud_assignments_cache"]);
	const [tab, setTab] = useState<ViewTab>("open");
	const [items, setItems] = useState<HWAssignment[]>([]);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [search, setSearch] = useState("");
	const [sysFilter, setSysFilter] = useState<HWSystem | "all">("all");
	const [courseFilter, setCourseFilter] = useState<string>("all");
	const [showFilters, setShowFilters] = useState(false);
	const [modalOpen, setModalOpen] = useState(false);
	const [editing, setEditing] = useState<HWAssignment | null>(null);

	// Personal assignment modal form state
	const [draftName, setDraftName] = useState("");
	const [draftDesc, setDraftDesc] = useState("");
	const [draftNoEnd, setDraftNoEnd] = useState(true);
	const [draftDate, setDraftDate] = useState("");
	const refreshSeqRef = useRef(0);
	const initialLoadDoneRef = useRef(false);

	const refresh = useCallback(
		async (triggerBg = false, includeExternalFeeds = true) => {
			const seq = ++refreshSeqRef.current;
			setRefreshing(true);
			try {
				if (triggerBg) {
					await sendBgMessage({mess_t: "TE_update_info_now", forceWebwork: true});
					if (st.cloud_sync_enabled) {
						await sendBgMessage({mess_t: "TE_cloud_sync_now"});
					}
				}
				const res = await loadAllAssignments({includeExternalFeeds});
				if (seq !== refreshSeqRef.current) return;
				setItems(res.assignments);
				onOpenCountChange(res.assignments.filter((a) => !a.done).length);
			} finally {
				if (seq === refreshSeqRef.current) {
					setLoading(false);
					setRefreshing(false);
				}
			}
		},
		[onOpenCountChange, st.cloud_sync_enabled]
	);

	useEffect(() => {
		initialLoadDoneRef.current = true;
		void resetBadge();
		void setStorage({cal_seen: 0}, "assignmentsClearSeen");
		void refresh(false, true);
	}, [refresh, st.filter_toggles]);

	useEffect(() => {
		if (!initialLoadDoneRef.current) return;
		void refresh(false, false);
	}, [refresh, st.cloud_assignments_cache]);

	useEffect(() => {
		if (!st.cloud_sync_enabled) return;
		void sendBgMessage<CloudSyncStatus>({mess_t: "TE_cloud_pull_now"}).then((res) => {
			if (res?.ok) void refresh(false, false);
		});
	}, [st.cloud_sync_enabled, refresh]);

	const courses = useMemo(() => {
		const set = new Set<string>();
		for (const item of items) {
			if (item.course) set.add(item.course);
		}
		return Array.from(set).sort((a, b) => a.localeCompare(b, "he"));
	}, [items]);

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		return items.filter((item) => {
			if (tab === "open" && item.done) return false;
			if (tab === "done" && !item.done) return false;
			if (tab === "personal" && item.sys !== "ua") return false;
			if (sysFilter !== "all" && item.sys !== sysFilter) return false;
			if (courseFilter !== "all" && (item.course ?? "") !== courseFilter) return false;
			if (q) {
				const haystack = `${item.name} ${item.course ?? ""} ${item.description ?? ""}`.toLowerCase();
				if (!haystack.includes(q)) return false;
			}
			return true;
		});
	}, [items, tab, sysFilter, courseFilter, search]);

	const openPersonalModal = (item?: HWAssignment) => {
		if (item) {
			setEditing(item);
			setDraftName(item.name);
			setDraftDesc(item.description);
			setDraftNoEnd(!item.timestamp);
			setDraftDate(item.timestamp ? new Date(item.timestamp).toISOString().slice(0, 10) : "");
		} else {
			setEditing(null);
			setDraftName("");
			setDraftDesc("");
			setDraftNoEnd(true);
			setDraftDate("");
		}
		setModalOpen(true);
	};

	const handleSavePersonal = async (e: Event) => {
		e.preventDefault();
		if (!draftName.trim()) return;
		const timestamp = !draftNoEnd && draftDate ? new Date(`${draftDate}T23:59:00`).getTime() : 0;
		await savePersonalAssignment({
			eventID: editing?.eventID,
			name: draftName,
			description: draftDesc,
			timestamp,
		});
		setModalOpen(false);
		notify(editing ? "המטלה עודכנה" : "נוספה מטלה אישית", "ok");
		await refresh(false);
	};

	const handleToggleDone = async (item: HWAssignment) => {
		refreshSeqRef.current++;
		const next = await toggleAssignmentDone(item);
		setItems((prev) => {
			const updated = prev.map((r) =>
				r.sys === item.sys && r.eventID === item.eventID ? {...r, done: next} : r
			);
			onOpenCountChange(updated.filter((a) => !a.done).length);
			return updated;
		});
	};

	const handleTogglePin = async (item: HWAssignment) => {
		refreshSeqRef.current++;
		const next = await toggleAssignmentPin(item);
		setItems((prev) =>
			prev
				.map((r) => (r.sys === item.sys && r.eventID === item.eventID ? {...r, pinned: next} : r))
				.sort((a, b) => {
					if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
					if (a.done !== b.done) return a.done ? 1 : -1;
					if (a.timestamp && b.timestamp) return a.timestamp - b.timestamp;
					return 0;
				})
		);
	};

	const handleDeletePersonal = async (eventID: number) => {
		await deletePersonalAssignment(eventID);
		notify("המטלה נמחקה", "info");
		await refresh(false);
	};

	const toggleHideFilter = async (key: keyof MoodleFilterToggles) => {
		await setStorage({filter_toggles: {...st.filter_toggles, [key]: !st.filter_toggles[key]}}, "filterToggle");
	};

	const openCount = items.filter((a) => !a.done).length;
	const doneCount = items.filter((a) => a.done).length;
	const personalCount = items.filter((a) => a.sys === "ua").length;

	return (
		<>
			<header class="view-header">
				<div>
					<h1 class="view-title">מטלות</h1>
					<p class="view-subtitle">מודל, מדמ"ח, WeBWorK ומטלות אישיות במקום אחד</p>
				</div>
				<div class="view-actions">
					<button type="button" class="btn btn-sm" disabled={refreshing} onClick={() => void refresh(true)}>
						{refreshing ? (
							<span class="spinner" style={{width: 13, height: 13}} />
						) : (
							<Icon name="refresh" size={14} />
						)}
						<span>רענון</span>
					</button>
					<button type="button" class="btn btn-primary btn-sm" onClick={() => openPersonalModal()}>
						<Icon name="plus" size={14} />
						<span>מטלה אישית</span>
					</button>
				</div>
			</header>

			<div class="toolbar-row">
				<div class="tabs" role="tablist">
					<button
						type="button"
						class={`tab-btn${tab === "open" ? " active" : ""}`}
						onClick={() => setTab("open")}
					>
						לביצוע <span class="tnum">({openCount})</span>
					</button>
					<button
						type="button"
						class={`tab-btn${tab === "done" ? " active" : ""}`}
						onClick={() => setTab("done")}
					>
						הושלמו <span class="tnum">({doneCount})</span>
					</button>
					<button
						type="button"
						class={`tab-btn${tab === "personal" ? " active" : ""}`}
						onClick={() => setTab("personal")}
					>
						אישיות <span class="tnum">({personalCount})</span>
					</button>
				</div>

				<div style={{display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap"}}>
					<input
						type="search"
						class="input"
						style={{width: "210px", minHeight: "32px"}}
						placeholder="חיפוש מטלה או קורס..."
						value={search}
						onInput={(e) => setSearch((e.currentTarget as HTMLInputElement).value)}
					/>
					<button
						type="button"
						class={`btn btn-sm${showFilters ? " btn-primary" : ""}`}
						onClick={() => setShowFilters((v) => !v)}
					>
						סינון
					</button>
				</div>
			</div>

			{showFilters && (
				<div class="card card-tight" style={{display: "flex", flexDirection: "column", gap: "10px"}}>
					<div class="toolbar-row">
						<div class="filter-pills">
							{(["all", "moodle", "cs", "webwork", "ua"] as const).map((sys) => (
								<button
									key={sys}
									type="button"
									class={`filter-pill${sysFilter === sys ? " active" : ""}`}
									onClick={() => setSysFilter(sys)}
								>
									{sys === "all" ? "כל המערכות" : getSystemLabel(sys)}
								</button>
							))}
						</div>
						<select
							class="select"
							style={{width: "220px", minHeight: "30px"}}
							value={courseFilter}
							onChange={(e) => setCourseFilter((e.currentTarget as HTMLSelectElement).value)}
						>
							<option value="all">כל הקורסים</option>
							{courses.map((c) => (
								<option key={c} value={c}>
									{c}
								</option>
							))}
						</select>
					</div>
					<div
						style={{display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", fontSize: "12px"}}
					>
						<span style={{color: "var(--text-tertiary)"}}>הסתר במודל:</span>
						{(
							[
								["appeals", "ערעורים"],
								["zooms", "זומים והרצאות"],
								["attendance", "נוכחות"],
								["reserveDuty", "מילואים"],
							] as const
						).map(([key, label]) => (
							<label
								key={key}
								style={{display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer"}}
							>
								<input
									type="checkbox"
									checked={st.filter_toggles[key]}
									onChange={() => void toggleHideFilter(key)}
								/>
								<span>{label}</span>
							</label>
						))}
					</div>
				</div>
			)}

			{loading ? (
				<div class="card empty-state">
					<span class="spinner" />
					<div class="empty-state-desc">טוען מטלות מכל המערכות...</div>
				</div>
			) : filtered.length === 0 ? (
				<div class="card">
					<EmptyState
						icon="tasks"
						title={tab === "open" ? "אין מטלות פתוחות" : "אין תוצאות תואמות"}
						description={
							tab === "open"
								? "הכל מעודכן. ניתן להוסיף מטלה אישית או לרענן מהמערכות."
								: "נסה לשנות את מסנני החיפוש או לעבור ללשונית אחרת."
						}
					/>
				</div>
			) : (
				<div class="task-list">
					{filtered.map((item) => {
						const due = formatDueCountdown(item.timestamp);
						return (
							<article
								key={`${item.sys}:${item.eventID}`}
								class={`task-card${item.pinned ? " pinned" : ""}${item.done ? " done" : ""}`}
							>
								<button
									type="button"
									class="task-check"
									style={
										item.done
											? {
													background: "var(--success)",
													borderColor: "var(--success)",
													color: "#fff",
													marginTop: "2px",
												}
											: {marginTop: "2px"}
									}
									title={item.done ? "סמן כלא הושלמה" : "סמן כהושלמה"}
									onClick={() => void handleToggleDone(item)}
								>
									<Icon name="check" size={11} />
								</button>

								<div class="task-card-body">
									<div class="task-card-top">
										<span class="task-card-title">{item.name}</span>
										<span class={`badge badge-${item.sys}`}>{getSystemLabel(item.sys)}</span>
										{item.pinned && <span class="badge">נעוץ</span>}
									</div>
									{item.course && (
										<div style={{fontSize: "12.5px", color: "var(--text-secondary)"}}>
											{item.course}
										</div>
									)}
									{item.description && <div class="task-card-desc">{item.description}</div>}
									<div class="task-card-meta tnum">
										<span class={`popup-task-due${due.tone !== "normal" ? ` ${due.tone}` : ""}`}>
											{due.label}
										</span>
										{item.finalDate && <span>· {item.finalDate}</span>}
									</div>
								</div>

								<div class="task-card-actions">
									{item.url && (
										<a
											class="icon-btn"
											href={item.url}
											target="_blank"
											rel="noopener noreferrer"
											title="פתח מטלה"
										>
											<Icon name="external" size={14} />
										</a>
									)}
									<button
										type="button"
										class="icon-btn"
										style={item.pinned ? {color: "var(--accent-text)"} : undefined}
										title={item.pinned ? "בטל נעיצה" : "נעץ למעלה"}
										onClick={() => void handleTogglePin(item)}
									>
										<Icon name="pin" size={14} />
									</button>
									{item.sys === "ua" && (
										<>
											<button
												type="button"
												class="icon-btn"
												title="ערוך"
												onClick={() => openPersonalModal(item)}
											>
												<Icon name="edit" size={14} />
											</button>
											<button
												type="button"
												class="icon-btn"
												title="מחק"
												onClick={() => void handleDeletePersonal(item.eventID)}
											>
												<Icon name="trash" size={14} />
											</button>
										</>
									)}
								</div>
							</article>
						);
					})}
				</div>
			)}

			{modalOpen && (
				<div class="modal-backdrop" onClick={() => setModalOpen(false)}>
					<form
						class="modal-card"
						onClick={(e) => e.stopPropagation()}
						onSubmit={(e) => void handleSavePersonal(e)}
					>
						<div class="modal-header">
							<h2 class="modal-title">{editing ? "עריכת מטלה אישית" : "מטלה אישית חדשה"}</h2>
							<button type="button" class="icon-btn" onClick={() => setModalOpen(false)}>
								<Icon name="close" size={16} />
							</button>
						</div>

						<div class="field">
							<label class="field-label" htmlFor="ua-name">
								כותרת ({draftName.length}/50)
							</label>
							<input
								id="ua-name"
								class="input"
								required
								maxLength={50}
								value={draftName}
								onInput={(e) => setDraftName((e.currentTarget as HTMLInputElement).value)}
								placeholder="לדוגמה: להגיש דוח מעבדה"
							/>
						</div>

						<div class="field">
							<label class="field-label" htmlFor="ua-desc">
								הערות ({draftDesc.length}/280)
							</label>
							<textarea
								id="ua-desc"
								class="textarea"
								maxLength={280}
								value={draftDesc}
								onInput={(e) => setDraftDesc((e.currentTarget as HTMLTextAreaElement).value)}
								placeholder="פירוט אופציונלי..."
							/>
						</div>

						<div class="field">
							<label
								style={{display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer"}}
							>
								<input
									type="checkbox"
									checked={draftNoEnd}
									onChange={(e) => setDraftNoEnd((e.currentTarget as HTMLInputElement).checked)}
								/>
								<span>ללא תאריך יעד</span>
							</label>
							{!draftNoEnd && (
								<input
									type="date"
									class="input tnum"
									value={draftDate}
									onInput={(e) => setDraftDate((e.currentTarget as HTMLInputElement).value)}
								/>
							)}
						</div>

						<div style={{display: "flex", justifyContent: "flex-end", gap: "8px"}}>
							<button type="button" class="btn" onClick={() => setModalOpen(false)}>
								ביטול
							</button>
							<button type="submit" class="btn btn-primary">
								שמירה
							</button>
						</div>
					</form>
				</div>
			)}
		</>
	);
}
