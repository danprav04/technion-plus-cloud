export async function broadcastToMoodleTabs(message: {
	mess_t: string;
	angle?: number;
	colour?: string;
	source?: number;
}): Promise<void> {
	const tabs = await chrome.tabs.query({url: "https://*.technion.ac.il/*"});
	const moodleTabs = tabs.filter(
		(tab) => typeof tab.url === "string" && /moodle\d*\.technion\.ac\.il/i.test(tab.url)
	);
	for (const tab of moodleTabs) {
		if (tab.id === undefined) continue;
		await chrome.tabs.sendMessage(tab.id, message).catch((err) => {
			console.warn("TechniOne: failed messaging Moodle tab", tab.id, err);
		});
	}
}
