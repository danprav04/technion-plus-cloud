const CACHE_VERSION = "tpp-cloud-v13";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const API_CACHE = `${CACHE_VERSION}-api`;
const DASHBOARD_CACHE_KEY = "/api/dashboard";

const APP_SHELL = [
	"/",
	"/index.html",
	"/manifest.webmanifest",
	"/css/app.css",
	"/js/app.js",
	"/js/api.js",
	"/js/calendar.js",
	"/js/gpa.js",
	"/js/schedule.js",
	"/js/ui.js",
	"/js/vendor/jsqr.js",
	"/icons/icon.svg",
	"/icons/icon-192.png",
	"/icons/icon-512.png",
	"/icons/icon-maskable-512.png",
	"/icons/apple-touch-icon.png",
	"/icons/favicon-32.png",
];

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches
			.open(STATIC_CACHE)
			.then((cache) => cache.addAll(APP_SHELL))
			.catch((err) => console.warn("SW precache partial fail:", err))
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((key) => key !== STATIC_CACHE && key !== API_CACHE)
						.map((key) => caches.delete(key))
				)
			)
			.then(() => self.clients.claim())
	);
});

self.addEventListener("message", (event) => {
	if (event.data?.type === "SKIP_WAITING") {
		self.skipWaiting();
	} else if (event.data?.type === "CLEAR_API_CACHE") {
		event.waitUntil(caches.delete(API_CACHE));
	}
});

async function handleDashboardRequest(request) {
	const cache = await caches.open(API_CACHE);
	try {
		const networkRes = await fetch(request);
		if (networkRes.status === 401) {
			await cache.delete(DASHBOARD_CACHE_KEY);
			return networkRes;
		}
		if (networkRes.ok) {
			const bodyBuf = await networkRes.clone().arrayBuffer();
			const cachedHeaders = new Headers();
			const contentType = networkRes.headers.get("Content-Type");
			if (contentType) cachedHeaders.set("Content-Type", contentType);
			cachedHeaders.set("X-Cached-At", String(Date.now()));
			await cache.put(
				DASHBOARD_CACHE_KEY,
				new Response(bodyBuf, {
					status: networkRes.status,
					statusText: networkRes.statusText,
					headers: cachedHeaders,
				})
			);
			return networkRes;
		}
		if (networkRes.status >= 500) {
			const cached = await cache.match(DASHBOARD_CACHE_KEY);
			if (cached) return markCachedResponse(cached);
		}
		return networkRes;
	} catch {
		const cached = await cache.match(DASHBOARD_CACHE_KEY);
		if (cached) return markCachedResponse(cached);
		return new Response(JSON.stringify({ok: false, error: "offline", offline: true}), {
			status: 503,
			headers: {"Content-Type": "application/json; charset=utf-8"},
		});
	}
}

async function markCachedResponse(cached) {
	const bodyBuf = await cached.arrayBuffer();
	const headers = new Headers(cached.headers);
	headers.set("X-From-Cache", "1");
	return new Response(bodyBuf, {
		status: 200,
		headers,
	});
}

async function staleWhileRevalidate(request, fallbackUrl = null) {
	const cache = await caches.open(STATIC_CACHE);
	const cached = await cache.match(request);

	const networkPromise = fetch(request)
		.then((res) => {
			if (res && (res.ok || res.type === "opaque")) {
				cache.put(request, res.clone()).catch(() => {});
			}
			return res;
		})
		.catch(() => null);

	if (cached) {
		return cached;
	}

	const netRes = await networkPromise;
	if (netRes) return netRes;

	if (fallbackUrl) {
		const shell = await cache.match(fallbackUrl);
		if (shell) return shell;
	}

	return new Response("Offline", {status: 503, statusText: "Offline"});
}

self.addEventListener("fetch", (event) => {
	const {request} = event;
	if (request.method !== "GET") return;

	const url = new URL(request.url);

	// Network-first with offline cache fallback exclusively for GET /api/dashboard
	if (url.origin === self.location.origin && url.pathname === DASHBOARD_CACHE_KEY) {
		event.respondWith(handleDashboardRequest(request));
		return;
	}

	// Never cache any other /api/* routes
	if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) {
		return;
	}

	// Stale-while-revalidate for same-origin static assets and Google Fonts
	const isFont = url.origin === "https://fonts.googleapis.com" || url.origin === "https://fonts.gstatic.com";
	if (url.origin === self.location.origin || isFont) {
		const fallback = request.mode === "navigate" ? "/index.html" : null;
		event.respondWith(staleWhileRevalidate(request, fallback));
	}
});

self.addEventListener("push", (event) => {
	let payload = {
		title: "Technion++ Cloud",
		body: "",
		tag: "tpp-notification",
		url: "/",
	};

	if (event.data) {
		try {
			const parsed = event.data.json();
			if (parsed && typeof parsed === "object") {
				payload = {...payload, ...parsed};
			}
		} catch {
			try {
				payload.body = event.data.text();
			} catch {}
		}
	}

	const badgePromise =
		typeof payload.badgeCount === "number" && self.navigator?.setAppBadge
			? (payload.badgeCount > 0
					? self.navigator.setAppBadge(payload.badgeCount)
					: self.navigator.clearAppBadge?.()
				)?.catch?.(() => {})
			: Promise.resolve();

	const notifyPromise = self.registration.showNotification(payload.title || "Technion++ Cloud", {
		body: payload.body || "",
		icon: "/icons/icon-192.png",
		badge: "/icons/favicon-32.png",
		tag: payload.tag || "tpp-notification",
		dir: "rtl",
		lang: "he",
		data: {
			url: payload.url || "/",
			uid: payload.uid || null,
		},
	});

	event.waitUntil(Promise.all([notifyPromise, badgePromise]));
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const data = event.notification.data || {};
	const targetUrl = data.url || "/";
	const uid = data.uid || null;

	event.waitUntil(
		(async () => {
			const windowClients = await self.clients.matchAll({
				type: "window",
				includeUncontrolled: true,
			});
			for (const client of windowClients) {
				if (client.url.startsWith(self.location.origin) && "focus" in client) {
					await client.focus();
					client.postMessage({
						type: "OPEN_ASSIGNMENT",
						uid,
						url: targetUrl,
					});
					return;
				}
			}
			if (self.clients.openWindow) {
				await self.clients.openWindow(targetUrl);
			}
		})()
	);
});
