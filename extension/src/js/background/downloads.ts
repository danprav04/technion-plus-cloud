import {getStorage, setStorage} from "../core/storage.js";
import {MOODLE_BASE_URL} from "../core/links.js";
import {notify} from "./notifications.js";

const ICON_NORMAL = "../icons/technione/icon-128.png";
const ICON_ACTIVE = "../icons/technione/icon-green.png";

const URL_PREFIXES = [
	`${MOODLE_BASE_URL}/blocks/material_download/download_materialien.php?courseid=`,
	"https://panoptotech.cloud.panopto.eu/Panopto/Podcast/Syndication/",
	"https://grades.cs.technion.ac.il/fetch/file?",
	"https://webcourse.cs.technion.ac.il/",
];

export async function startSingleDownload(link: string, name: string): Promise<void> {
	try {
		await chrome.downloads.download({url: link, filename: name, saveAs: false});
	} catch (err) {
		console.error("TechniOne: single download failed", err);
		await notify(`ההורדה של ${name} נכשלה. ייתכן שהקישור אינו תקין.`, true, "singleDownload");
	}
}

export async function enqueueDownloads(chunk: DownloadItem): Promise<void> {
	const {dl_queue} = await getStorage(["dl_queue"]);
	const nextQueue = [...dl_queue, chunk];
	try {
		await setStorage({dl_queue: nextQueue}, "enqueueDownloads");
	} catch (err) {
		console.error("TechniOne: failed adding downloads to queue", err);
		const sizeHint = JSON.stringify(nextQueue).length > 1e6 ? "ייתכן שנבחרו יותר מדי קבצים בבת אחת." : "";
		await notify(`שליחת הקבצים להורדה נכשלה. ${sizeHint}`, true, "downloads");
		return;
	}
	const extra = nextQueue.length > 1 ? " הקבצים יירדו לאחר ההורדה הפעילה." : "";
	await notify(`${chunk.list.length} פריטים נוספו לתור ההורדות.${extra}`, true, "downloads");
	await startNextQueuedDownload();
}

export async function startNextQueuedDownload(): Promise<void> {
	const {dl_current, dl_queue} = await getStorage(["dl_current", "dl_queue"]);
	if (dl_current !== 0 || dl_queue.length === 0) return;

	const queue = dl_queue.map((entry) => ({...entry, list: [...entry.list]}));
	while (queue.length > 0 && queue[0].list.length === 0) {
		queue.shift();
	}
	if (queue.length === 0) {
		await setStorage({dl_queue: []}, "drainQueue");
		return;
	}

	const currentEntry = queue[0];
	const item = currentEntry.list.shift()!;
	const prefix = URL_PREFIXES[currentEntry.sys] ?? "";
	const fullUrl = `${prefix}${currentEntry.sub_pre}${item.u}`;

	let downloadId: number;
	try {
		downloadId = await chrome.downloads.download({url: fullUrl, filename: item.n, saveAs: false});
	} catch (err) {
		console.error("TechniOne: failed starting queued download", item.n, err);
		await setStorage({dl_queue: queue}, "skipFailedDownload");
		return;
	}

	await setStorage({dl_current: downloadId, dl_queue: queue}, "startNextQueuedDownload");
	await chrome.action.setIcon({path: ICON_ACTIVE}).catch(() => {});
	setTimeout(() => {
		void chrome.action.setIcon({path: ICON_NORMAL}).catch(() => {});
		setTimeout(() => {
			void chrome.action.setIcon({path: ICON_ACTIVE}).catch(() => {});
		}, 250);
	}, 250);
}

export async function handleDownloadChanged(delta: chrome.downloads.DownloadDelta): Promise<void> {
	const {dl_current, dl_queue} = await getStorage(["dl_current", "dl_queue"]);
	if (delta.id !== dl_current) return;

	const finalize = async (isError: boolean) => {
		const queue = [...dl_queue];
		if (isError) {
			const systemName = ["moodle", "panopto", "GR++", "webcourse"][queue[0]?.sys] ?? "unknown";
			console.error(`TechniOne: download interrupted (${delta.id}, ${systemName})`);
		}
		if (queue[0]?.list.length === 0) queue.shift();
		await setStorage({dl_current: 0, dl_queue: queue}, "finishDownload");
		await chrome.action.setIcon({path: ICON_NORMAL}).catch(() => {});
		await startNextQueuedDownload();
	};

	if (delta.state?.current === "complete") {
		await finalize(false);
	} else if (delta.state?.current === "interrupted") {
		await finalize(true);
	} else if (delta.paused?.current === false) {
		chrome.downloads.search({id: delta.id}, (items) => {
			if (items[0]?.state === "interrupted") void finalize(true);
		});
	}
}
