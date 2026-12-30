self.addEventListener("install", (event) => {
	event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
	event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
	if (
		event.request.mode !== "navigate" ||
		new URL(event.request.url).origin !== self.location.origin ||
		new URL(event.request.url).pathname !== "/"
	)
		return;
	event.respondWith(
		fetch(event.request).catch(
			() =>
				new Response(
					'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>scanservts is unavailable</title><h1>scanservts is unavailable</h1><p>Connect to the scanner server and reload this page.</p><a href="/">Reload</a></html>',
					{
						status: 503,
						headers: { "Content-Type": "text/html; charset=utf-8" },
					},
				),
		),
	);
});
