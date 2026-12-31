import {CURLBUS_ORIGIN, hasOptionalOrigin} from "../core/permissions.js";
import {getStorage, setStorage} from "../core/storage.js";
import {calculateBuses} from "../utils.js";
import {notify} from "./notifications.js";

export const BUS_ALARM_NAME = "TE_buses_start";

export async function shutBusAlerts(): Promise<void> {
	await setStorage({bus_alerts: []}, "shutBusAlerts");
	await chrome.alarms.clear(BUS_ALARM_NAME);
}

export async function toggleBusAlert(lineNumber: string): Promise<string[]> {
	const {bus_alerts} = await getStorage(["bus_alerts"]);
	const next = [...bus_alerts];
	const idx = next.indexOf(lineNumber);

	if (idx === -1) {
		if (next.length === 0) {
			await chrome.alarms.create(BUS_ALARM_NAME, {delayInMinutes: 1, periodInMinutes: 1});
		}
		next.push(lineNumber);
	} else {
		next.splice(idx, 1);
	}

	if (next.length === 0) {
		await shutBusAlerts();
		return [];
	}

	await setStorage({bus_alerts: next}, "toggleBusAlert");
	await checkBusAlerts();
	return next;
}

export async function checkBusAlerts(): Promise<void> {
	const {bus_station, bus_time, bus_alerts} = await getStorage(["bus_station", "bus_time", "bus_alerts"]);
	if (bus_alerts.length === 0) return;

	if (!(await hasOptionalOrigin(CURLBUS_ORIGIN))) {
		await notify("הרשאת הגישה ל־curlbus.app לא ניתנה. התראות אוטובוסים בוטלו.", false);
		await shutBusAlerts();
		return;
	}

	try {
		const arrivals = await calculateBuses(bus_station);
		const matching = arrivals.filter(
			(bus) => bus.firstEh && bus_alerts.includes(bus.lineNumber) && bus.timeInMinutes <= bus_time
		);
		if (matching.length === 0) return;

		const message = matching
			.map((bus) => `קו ${bus.lineNumber} יגיע לתחנה בעוד ${bus.timeInMinutes} דקות.`)
			.join("\n");
		await notify(message, false);

		const alerted = new Set(matching.map((b) => b.lineNumber));
		const remaining = bus_alerts.filter((line) => !alerted.has(line));
		if (remaining.length === 0) {
			await shutBusAlerts();
		} else {
			await setStorage({bus_alerts: remaining}, "removeAlertedBuses");
		}
	} catch {
		await notify("התרחשה שגיאה בבדיקת אוטובוסים. התראות קיימות נמחקו.", false);
		await shutBusAlerts();
	}
}
