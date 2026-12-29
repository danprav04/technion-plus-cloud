import {getStorage} from "../core/storage.js";
import {playAudioViaOffscreen} from "./offscreen_client.js";

const ICON_URL = "../icons/technione/icon-128.png";

export async function setBadgeState(isError: boolean): Promise<void> {
	const bg = await chrome.action.getBadgeBackgroundColor({});
	const text = await chrome.action.getBadgeText({});
	const alreadyError = bg[0] === 215 && bg[1] === 0 && bg[2] === 34 && text === "!";
	if (alreadyError) return;

	await chrome.action.setBadgeBackgroundColor({
		color: isError ? [215, 0, 34, 210] : [94, 106, 210, 220],
	});
	await chrome.action.setBadgeText({text: "!"});
}

export async function notify(message: string, silent: boolean, notificationId = ""): Promise<void> {
	const now = new Date();
	const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

	const options: chrome.notifications.NotificationCreateOptions = {
		type: "basic",
		title: "TechniOne",
		iconUrl: chrome.runtime.getURL(ICON_URL),
		message: `${message}\nהתקבל בשעה ${time}`,
		silent: true,
	};

	if (notificationId) await chrome.notifications.clear(notificationId).catch(() => {});
	await chrome.notifications.create(notificationId, options);
	if (silent) return;

	const {notif_vol, alerts_sound} = await getStorage(["notif_vol", "alerts_sound"]);
	if (!alerts_sound) return;

	if (typeof Audio !== "undefined") {
		const audio = new Audio(chrome.runtime.getURL("../resources/notification.mp3"));
		audio.volume = notif_vol;
		await audio.play().catch(() => {});
	} else {
		await playAudioViaOffscreen(notif_vol);
	}
}
