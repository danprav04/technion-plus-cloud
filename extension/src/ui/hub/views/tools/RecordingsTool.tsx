import {useMemo, useState} from "preact/hooks";
import {sendBgMessage} from "../../../../js/core/messages.js";
import {setStorage, useStorage} from "../../../../js/core/storage.js";
import {escapeRegex} from "../../../../js/utils.js";
import {EmptyState} from "../../../components/EmptyState";
import {Icon} from "../../../components/Icons";
import type {ToastMessage} from "../../../components/Toast";

export function RecordingsTool({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const [st] = useStorage(["videos_courses", "videos_data", "videos_last"]);
	const [query, setQuery] = useState("");
	const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
	const [refreshing, setRefreshing] = useState(false);

	const matches = useMemo(() => {
		const trimmed = query.trim();
		const courses = st.videos_courses ?? [];
		if (!trimmed) {
			const recentSet = new Set(st.videos_last ?? []);
			return courses.filter((c) => recentSet.has(c[0])).slice(0, 12);
		}
		const pattern = trimmed.split(/\s+/).map(escapeRegex).join(".*");
		const rx = new RegExp(pattern, "i");
		return courses.filter((c) => rx.test(c.join(" "))).slice(0, 30);
	}, [query, st.videos_courses, st.videos_last]);

	const selectedCourse = useMemo(() => {
		if (!selectedCourseId) return null;
		const meta = (st.videos_courses ?? []).find((c) => c[0] === selectedCourseId);
		const videos = st.videos_data?.[selectedCourseId] ?? [];
		return {id: selectedCourseId, title: meta ? meta.slice(0, 2).join(" - ") : selectedCourseId, videos};
	}, [selectedCourseId, st.videos_courses, st.videos_data]);

	const handleSelectCourse = async (courseId: string) => {
		setSelectedCourseId(courseId);
		const nextRecent = [courseId, ...(st.videos_last ?? []).filter((id) => id !== courseId)].slice(0, 8);
		await setStorage({videos_last: nextRecent}, "videosRecent");
	};

	const handleRefreshCache = async () => {
		setRefreshing(true);
		const res = await sendBgMessage<{ok: boolean}>({mess_t: "TE_update_videos_now"});
		setRefreshing(false);
		notify(res?.ok ? "מאגר ההקלטות עודכן" : "עדכון מאגר ההקלטות נכשל", res?.ok ? "ok" : "err");
	};

	return (
		<div class="settings-stack">
			<div class="card card-tight toolbar-row">
				<input
					type="search"
					class="input"
					style={{maxWidth: "380px"}}
					placeholder="חפש לפי שם או מספר קורס..."
					value={query}
					onInput={(e) => {
						setQuery((e.currentTarget as HTMLInputElement).value);
						setSelectedCourseId(null);
					}}
				/>
				<button
					type="button"
					class="btn btn-sm"
					disabled={refreshing}
					onClick={() => void handleRefreshCache()}
				>
					{refreshing ? (
						<span class="spinner" style={{width: 13, height: 13}} />
					) : (
						<Icon name="refresh" size={14} />
					)}
					<span>עדכן מאגר</span>
				</button>
			</div>

			{selectedCourse ? (
				<div class="card settings-stack">
					<div class="toolbar-row">
						<strong>{selectedCourse.title}</strong>
						<button type="button" class="btn btn-xs" onClick={() => setSelectedCourseId(null)}>
							חזרה לרשימה
						</button>
					</div>
					{selectedCourse.videos.length === 0 ? (
						<EmptyState icon="video" title="אין הקלטות זמינות" />
					) : (
						<div class="cards-grid">
							{selectedCourse.videos.map((v, idx) => (
								<a
									key={`${v.l}-${idx}`}
									class="link-card"
									href={`https://panoptotech.cloud.panopto.eu/Panopto/Pages/Sessions/List.aspx#folderID="${v.l}"`}
									target="_blank"
									rel="noopener noreferrer"
								>
									<span class="link-card-icon">
										<Icon name="video" size={16} />
									</span>
									<div>
										<div class="link-card-title">{v.vn || selectedCourse.title}</div>
										<div class="link-card-desc">
											{[v.t === 1 ? "הרצאה" : v.t === 2 ? "תרגול" : "", v.b]
												.filter(Boolean)
												.join(" · ") || "Panopto"}
										</div>
									</div>
								</a>
							))}
						</div>
					)}
				</div>
			) : matches.length === 0 ? (
				<div class="card">
					<EmptyState
						icon="search"
						title={query.trim() ? "לא נמצאו קורסים תואמים" : "חפש קורס מוקלט"}
						description={
							(st.videos_courses?.length ?? 0) === 0
								? "מאגר ההקלטות ריק — לחץ על 'עדכן מאגר' לטעינה ראשונית."
								: "הקלד מספר קורס או מילת מפתח, למשל: אלגברה או 104031."
						}
					/>
				</div>
			) : (
				<div class="cards-grid">
					{matches.map((c) => (
						<button
							key={c[0]}
							type="button"
							class="link-card"
							style={{textAlign: "right", width: "100%"}}
							onClick={() => void handleSelectCourse(c[0])}
						>
							<span class="link-card-icon">
								<Icon name="video" size={16} />
							</span>
							<div>
								<div class="link-card-title">{c[1] || c[0]}</div>
								<div class="link-card-desc tnum">{c[0]}</div>
							</div>
						</button>
					))}
				</div>
			)}
		</div>
	);
}
