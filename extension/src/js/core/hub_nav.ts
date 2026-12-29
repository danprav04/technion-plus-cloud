export async function openHub(route: string): Promise<void> {
	const normalized = route.startsWith("#") ? route : `#${route.startsWith("/") ? route : `/${route}`}`;
	const hubBaseUrl = chrome.runtime.getURL("html/hub.html");
	const targetUrl = `${hubBaseUrl}${normalized}`;

	try {
		const tabs = await chrome.tabs.query({url: `${hubBaseUrl}*`});
		const existing = tabs.find((tab) => tab.id !== undefined);
		if (existing?.id !== undefined) {
			await chrome.tabs.update(existing.id, {url: targetUrl, active: true});
			if (existing.windowId !== undefined) {
				await chrome.windows.update(existing.windowId, {focused: true}).catch(() => {});
			}
			return;
		}
	} catch {
		// Fall through to creating a new tab.
	}

	await chrome.tabs.create({url: targetUrl});
}
