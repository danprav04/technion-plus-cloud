import {useEffect, useState} from "preact/hooks";
import {BUS_STATIONS} from "../../../js/core/buses.js";
import {CAMPUS_LINKS, openStudentsPortal, SOFTWARE_LINKS} from "../../../js/core/links.js";
import {sendBgMessage} from "../../../js/core/messages.js";
import {CURLBUS_ORIGIN, hasOptionalOrigin, requestOptionalOrigin} from "../../../js/core/permissions.js";
import {setStorage, useStorage} from "../../../js/core/storage.js";
import {calculateBuses} from "../../../js/utils.js";
import {EmptyState} from "../../components/EmptyState";
import {Icon} from "../../components/Icons";
import type {ToastMessage} from "../../components/Toast";

const TABS = [
	{id: "buses", label: "אוטובוסים", icon: "bus"},
	{id: "food", label: "אוכל בקמפוס", icon: "utensils"},
	{id: "links", label: "קישורים שימושיים", icon: "grid"},
	{id: "software", label: "תוכנות ברישיון", icon: "download"},
];

export function CampusView({
	activeTab,
	onTabChange,
	notify,
}: {
	activeTab: string;
	onTabChange: (tab: string) => void;
	notify: (text: string, kind?: ToastMessage["kind"]) => void;
}) {
	const current = TABS.some((t) => t.id === activeTab) ? activeTab : "buses";
	return (
		<>
			<header class="view-header">
				<div>
					<h1 class="view-title">קמפוס וקישורים</h1>
					<p class="view-subtitle">כל מה ששימושי ביומיום בקמפוס — מאורגן ומחוץ לפופאפ הראשי</p>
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

			{current === "buses" && <BusesPanel notify={notify} />}
			{current === "food" && <FoodPanel />}
			{current === "links" && <LinksPanel />}
			{current === "software" && (
				<div class="cards-grid">
					{SOFTWARE_LINKS.map((item) => (
						<a key={item.id} class="link-card" href={item.url} target="_blank" rel="noopener noreferrer">
							<span class="link-card-icon">
								<Icon name={item.icon} size={16} />
							</span>
							<div>
								<div class="link-card-title">{item.title}</div>
								<div class="link-card-desc">{item.description}</div>
							</div>
						</a>
					))}
				</div>
			)}
		</>
	);
}

function BusesPanel({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const [st] = useStorage(["allow_timings", "bus_station", "bus_time", "bus_alerts"]);
	const [hasCurlbusPerm, setHasCurlbusPerm] = useState<boolean | null>(null);
	const [arrivals, setArrivals] = useState<BusArrival[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!st.allow_timings) return;
		let cancelled = false;
		void hasOptionalOrigin(CURLBUS_ORIGIN).then((ok) => {
			if (!cancelled) setHasCurlbusPerm(ok);
		});
		return () => {
			cancelled = true;
		};
	}, [st.allow_timings]);

	useEffect(() => {
		if (!st.allow_timings || !hasCurlbusPerm) return;
		let cancelled = false;
		const load = async () => {
			setLoading(true);
			try {
				const rows = await calculateBuses(st.bus_station);
				if (!cancelled) {
					setArrivals(rows);
					setError(null);
				}
			} catch {
				if (!cancelled) setError("שגיאה בקריאת זמני אמת מ־CurlBus.");
			} finally {
				if (!cancelled) setLoading(false);
			}
		};
		void load();
		const id = setInterval(() => void load(), 30_000);
		return () => {
			cancelled = true;
			clearInterval(id);
		};
	}, [st.allow_timings, hasCurlbusPerm, st.bus_station]);

	const handleEnableTimings = async () => {
		const granted = await requestOptionalOrigin(CURLBUS_ORIGIN);
		setHasCurlbusPerm(granted);
		await setStorage({allow_timings: true}, "enableTimings");
		if (!granted) {
			notify("גישה ל־curlbus.app לא אושרה — שעות המסעדות זמינות, וזמני אוטובוסים דורשים הרשאה", "info");
		}
	};

	const handleGrantCurlbus = async () => {
		const granted = await requestOptionalOrigin(CURLBUS_ORIGIN);
		setHasCurlbusPerm(granted);
		if (!granted) notify("לא אושרה גישה ל־curlbus.app", "err");
	};

	if (!st.allow_timings) {
		return (
			<div class="card">
				<EmptyState
					icon="bus"
					title="כלי הזמנים כבוי"
					description="הפעל את 'אוטובוסים ומסעדות בקמפוס' בהגדרות המודולים כדי לצפות בזמני אמת."
					action={
						<button type="button" class="btn btn-primary btn-sm" onClick={() => void handleEnableTimings()}>
							הפעל עכשיו
						</button>
					}
				/>
			</div>
		);
	}

	if (hasCurlbusPerm === false) {
		return (
			<div class="card">
				<EmptyState
					icon="bus"
					title="נדרשת הרשאה ל־curlbus.app"
					description="כדי להציג זמני הגעה בזמן אמת של אוטובוסים, יש לאשר גישה חד-פעמית ל־https://curlbus.app (נשלח רק מספר תחנה)."
					action={
						<button type="button" class="btn btn-primary btn-sm" onClick={() => void handleGrantCurlbus()}>
							אשר גישה לזמני אוטובוסים
						</button>
					}
				/>
			</div>
		);
	}

	const handleToggleAlert = async (bus: BusArrival) => {
		if (bus.timeInMinutes <= st.bus_time) {
			notify("לא ניתן להוסיף התראה לאוטובוס שכבר מגיע", "err");
			return;
		}
		if (!bus.firstEh) {
			notify("ניתן להפעיל התראה רק על ההגעה הקרובה ביותר של אותו קו", "info");
			return;
		}
		await sendBgMessage({mess_t: "TE_toggle_bus_alert", lineNumber: bus.lineNumber});
	};

	return (
		<div class="settings-stack">
			<div class="card card-tight form-grid-2">
				<div class="field">
					<label class="field-label" htmlFor="bus-station">
						תחנה
					</label>
					<select
						id="bus-station"
						class="select"
						value={st.bus_station}
						onChange={(e) => {
							const station = parseInt((e.currentTarget as HTMLSelectElement).value, 10);
							void sendBgMessage({mess_t: "TE_shut_bus_alerts"});
							void setStorage({bus_station: station}, "busStation");
						}}
					>
						{BUS_STATIONS.map((s) => (
							<option key={s.val} value={s.val}>
								{s.name}
							</option>
						))}
					</select>
				</div>
				<div class="field">
					<label class="field-label" htmlFor="bus-time">
						התראה לפני ההגעה
					</label>
					<select
						id="bus-time"
						class="select"
						value={st.bus_time}
						onChange={(e) =>
							void setStorage(
								{bus_time: parseInt((e.currentTarget as HTMLSelectElement).value, 10) || 10},
								"busTime"
							)
						}
					>
						<option value={5}>5 דקות</option>
						<option value={10}>10 דקות</option>
						<option value={15}>15 דקות</option>
					</select>
				</div>
			</div>

			{error && <div class="banner banner-danger">{error}</div>}

			<div class="table-wrap">
				<table class="data-table">
					<thead>
						<tr>
							<th>קו</th>
							<th>יעד</th>
							<th>זמן הגעה</th>
							<th>התראה</th>
						</tr>
					</thead>
					<tbody>
						{arrivals.length === 0 ? (
							<tr>
								<td
									colSpan={4}
									style={{textAlign: "center", padding: "24px", color: "var(--text-tertiary)"}}
								>
									{loading ? "טוען זמני הגעה..." : "אין אוטובוסים קרובים כרגע"}
								</td>
							</tr>
						) : (
							arrivals.map((bus, i) => {
								const armed = bus.firstEh && st.bus_alerts.includes(bus.lineNumber);
								return (
									<tr key={`${bus.lineNumber}-${bus.destination}-${i}`}>
										<td class="tnum" style={{fontWeight: 700}}>
											{bus.lineNumber}
										</td>
										<td>{bus.destination}</td>
										<td class="tnum">
											{bus.timeInMinutes === 0 ? "עכשיו" : `${bus.timeInMinutes} דק'`}
										</td>
										<td>
											<button
												type="button"
												class={`btn btn-xs${armed ? " btn-primary" : ""}`}
												onClick={() => void handleToggleAlert(bus)}
											>
												<Icon name="bell" size={12} />
												<span>{armed ? "פעילה" : "התרע"}</span>
											</button>
										</td>
									</tr>
								);
							})
						)}
					</tbody>
				</table>
			</div>
		</div>
	);
}

function FoodPanel() {
	const [st] = useStorage(["allow_timings"]);
	const [openPlaces, setOpenPlaces] = useState<{name: string; location: string; hours: string}[]>([]);
	const [loaded, setLoaded] = useState(false);

	useEffect(() => {
		if (!st.allow_timings) return;
		void (async () => {
			try {
				const res = await fetch(chrome.runtime.getURL("resources/food.json"));
				const places = (await res.json()) as FoodPlace[];
				const now = new Date();
				const dayMap: Record<number, string> = {
					0: "א'-ה'",
					1: "א'-ה'",
					2: "א'-ה'",
					3: "א'-ה'",
					4: "א'-ה'",
					5: "ו'",
					6: "ש'",
				};
				const key = dayMap[now.getDay()];
				const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

				const open: {name: string; location: string; hours: string}[] = [];
				for (const p of places) {
					if (p.details.startsWith("0")) {
						open.push({name: p.restaurant_name, location: p.location, hours: p.details});
						continue;
					}
					const seg = p.details.split(", ").find((s) => s.startsWith(key));
					if (!seg) continue;
					const times = seg.match(/\d{2}:\d{2}/g);
					if (times && times.length >= 2) {
						const [start, end] = times;
						const isOpen = end === "00:00" ? hhmm >= start : hhmm >= start && hhmm <= end;
						if (isOpen) open.push({name: p.restaurant_name, location: p.location, hours: seg});
					}
				}
				setOpenPlaces(open);
			} finally {
				setLoaded(true);
			}
		})();
	}, [st.allow_timings]);

	if (!st.allow_timings) {
		return (
			<div class="card">
				<EmptyState
					icon="utensils"
					title="כלי הזמנים כבוי"
					description="הפעל את 'אוטובוסים ומסעדות בקמפוס' כדי לצפות בעסקים פתוחים כעת."
					action={
						<button
							type="button"
							class="btn btn-primary btn-sm"
							onClick={() => void setStorage({allow_timings: true}, "enableTimings")}
						>
							הפעל עכשיו
						</button>
					}
				/>
			</div>
		);
	}

	if (!loaded)
		return (
			<div class="card empty-state">
				<span class="spinner" />
			</div>
		);
	if (openPlaces.length === 0) {
		return (
			<div class="card">
				<EmptyState
					icon="utensils"
					title="אין עסקים פתוחים כרגע"
					description="הרשימה מבוססת על שעות פעילות רגילות (לא חגים)."
				/>
			</div>
		);
	}

	return (
		<div class="cards-grid">
			{openPlaces.map((p, i) => (
				<div key={`${p.name}-${i}`} class="link-card">
					<span class="link-card-icon">
						<Icon name="utensils" size={16} />
					</span>
					<div>
						<div class="link-card-title">{p.name}</div>
						<div class="link-card-desc">
							{p.location} · {p.hours}
						</div>
					</div>
				</div>
			))}
		</div>
	);
}

function LinksPanel() {
	const [st] = useStorage(["enable_login", "quick_login", "username", "email_server"]);
	return (
		<div class="cards-grid">
			<button
				type="button"
				class="link-card"
				style={{textAlign: "right", width: "100%"}}
				onClick={() => void openStudentsPortal(st)}
			>
				<span class="link-card-icon">
					<Icon name="graduation" size={16} />
				</span>
				<div>
					<div class="link-card-title">Students (לשעבר האתר הראשי)</div>
					<div class="link-card-desc">כניסה ישירה עם זיהוי אוטומטי</div>
				</div>
			</button>
			{CAMPUS_LINKS.map((link) => (
				<a key={link.id} class="link-card" href={link.url} target="_blank" rel="noopener noreferrer">
					<span class="link-card-icon">
						<Icon name={link.icon} size={16} />
					</span>
					<div>
						<div class="link-card-title">{link.title}</div>
						<div class="link-card-desc">{link.description}</div>
					</div>
				</a>
			))}
		</div>
	);
}
