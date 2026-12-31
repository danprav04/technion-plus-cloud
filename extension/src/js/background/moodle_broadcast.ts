const MOODLE_MATCH_PATTERNS = [
	"https://moodle26.technion.ac.il/*",
	"https://moodle27.technion.ac.il/*",
	"https://moodle28.technion.ac.il/*",
	"https://moodle29.technion.ac.il/*",
	"https://moodle30.technion.ac.il/*",
];

export async function broadcastToMoodleTabs(message: {
	mess_t: string;
	angle?: number;
	colour?: string;
	source?: StorageData["moodle_colour_source"];
}): Promise<void> {
	const moodleTabs = await chrome.tabs.query({url: MOODLE_MATCH_PATTERNS});
	for (const tab of moodleTabs) {
		if (tab.id === undefined) continue;
		await chrome.tabs.sendMessage(tab.id, message).catch((err) => {
			console.warn("TechniOne: failed messaging Moodle tab", tab.id, err);
		});
	}
}
