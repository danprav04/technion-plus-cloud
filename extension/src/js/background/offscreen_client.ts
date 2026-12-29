const IDLE_CLOSE_MS = 5_000;
const SEND_MAX_ATTEMPTS = 6;
const SEND_RETRY_DELAY_MS = 100;

let serialQueue: Promise<unknown> = Promise.resolve();
let activeRequests = 0;
let idleCloseTimer: ReturnType<typeof setTimeout> | null = null;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function cancelIdleClose(): void {
	if (idleCloseTimer !== null) {
		clearTimeout(idleCloseTimer);
		idleCloseTimer = null;
	}
}

function scheduleIdleClose(): void {
	cancelIdleClose();
	idleCloseTimer = setTimeout(() => {
		idleCloseTimer = null;
		if (activeRequests === 0) {
			void chrome.offscreen.closeDocument().catch(() => {});
		}
	}, IDLE_CLOSE_MS);
}

export async function ensureOffscreenDocument(): Promise<void> {
	const offscreenUrl = chrome.runtime.getURL("html/offscreen.html");
	const existing = await chrome.runtime.getContexts({
		contextTypes: ["OFFSCREEN_DOCUMENT"],
		documentUrls: [offscreenUrl],
	});
	if (existing.length > 0) return;

	try {
		await chrome.offscreen.createDocument({
			url: offscreenUrl,
			reasons: ["DOM_PARSER", "AUDIO_PLAYBACK"],
			justification: "נדרש לפירוש HTML ממערכות הטכניון ולהשמעת צלילי התראות ברקע.",
		});
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (!/single offscreen document/i.test(msg)) {
			console.error("TechniOne: failed creating offscreen document", err);
			throw err;
		}
	}
}

async function sendOffscreenMessage<T>(payload: Record<string, unknown>): Promise<T> {
	let lastError: unknown = null;
	for (let attempt = 0; attempt < SEND_MAX_ATTEMPTS; attempt++) {
		await ensureOffscreenDocument();
		try {
			const response = (await chrome.runtime.sendMessage(payload)) as T | undefined;
			if (response !== undefined) return response;
		} catch (err) {
			lastError = err;
			const msg = err instanceof Error ? err.message : String(err);
			if (!/receiving end does not exist|message port closed/i.test(msg)) {
				throw err;
			}
		}
		await delay(SEND_RETRY_DELAY_MS * (attempt + 1));
	}
	throw lastError ?? new Error("Offscreen document did not respond");
}

function enqueueOffscreen<T>(work: () => Promise<T>): Promise<T> {
	const run = async (): Promise<T> => {
		cancelIdleClose();
		activeRequests++;
		try {
			return await work();
		} finally {
			activeRequests--;
			if (activeRequests === 0) {
				scheduleIdleClose();
			}
		}
	};
	const next = serialQueue.then(run, run);
	serialQueue = next.catch(() => {});
	return next;
}

export async function parseHtmlViaOffscreen<T = Record<string, unknown>>(
	data: string,
	dataNeeded: string[]
): Promise<T> {
	return enqueueOffscreen(() =>
		sendOffscreenMessage<T>({
			mess_t: "DOMParser",
			data,
			dataNeeded,
		})
	);
}

export async function playAudioViaOffscreen(volume: number): Promise<void> {
	await enqueueOffscreen(async () => {
		await sendOffscreenMessage<{ok?: boolean}>({
			mess_t: "audio notification",
			volume,
		}).catch(() => {});
	});
}
