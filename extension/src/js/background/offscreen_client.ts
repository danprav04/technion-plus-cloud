export async function ensureOffscreenDocument(): Promise<void> {
	const offscreenUrl = chrome.runtime.getURL("html/offscreen.html");
	const existing = await chrome.runtime.getContexts({
		contextTypes: ["OFFSCREEN_DOCUMENT"],
		documentUrls: [offscreenUrl],
	});
	if (existing.length > 0) return;

	await chrome.offscreen
		.createDocument({
			url: offscreenUrl,
			reasons: ["DOM_PARSER", "AUDIO_PLAYBACK"],
			justification: "נדרש לפירוש HTML ממערכות הטכניון ולהשמעת צלילי התראות ברקע.",
		})
		.catch((err) => console.error("TechniOne: failed creating offscreen document", err));
}

export async function parseHtmlViaOffscreen<T = Record<string, unknown>>(
	data: string,
	dataNeeded: string[]
): Promise<T> {
	await ensureOffscreenDocument();
	try {
		return (await chrome.runtime.sendMessage({
			mess_t: "DOMParser",
			data,
			dataNeeded,
		})) as T;
	} finally {
		await chrome.offscreen.closeDocument().catch(() => {});
	}
}

export async function playAudioViaOffscreen(volume: number): Promise<void> {
	await ensureOffscreenDocument();
	try {
		await chrome.runtime.sendMessage({mess_t: "audio notification", volume});
	} finally {
		await chrome.offscreen.closeDocument().catch(() => {});
	}
}
