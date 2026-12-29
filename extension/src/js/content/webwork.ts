(async function () {
	const FIVE_MINUTES = 5 * 60 * 1000;
	const {webwork_keepalive} = await chrome.storage.local.get({webwork_keepalive: true});
	if (!webwork_keepalive) return;

	const [root, courseId] = location.pathname.split("/").filter(Boolean);
	if (!courseId || !document.querySelector('a[href*="/logout"]')) return;

	const courseUrl = new URL(`/${root}/${courseId}/`, location.origin);
	const timer = window.setInterval(async () => {
		try {
			const res = await fetch(courseUrl.href, {
				method: "GET",
				credentials: "include",
				cache: "no-store",
				redirect: "follow",
			});
			const text = await res.text();
			if (/name=["']passwd["']/.test(text) && !/\/logout/.test(text)) {
				clearInterval(timer);
			}
		} catch {
			// Ignore transient network errors.
		}
	}, FIVE_MINUTES);

	chrome.storage.onChanged.addListener((changes, area) => {
		if (area === "local" && changes.webwork_keepalive && !changes.webwork_keepalive.newValue) {
			clearInterval(timer);
		}
	});
})();
