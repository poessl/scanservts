import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { html } from "hono/html";
import { createApi } from "./api.js";
import { readExportDefaults } from "./api-contracts.js";
import { fakePageCapture, fakeScannerDirectory } from "./fake-scanner.js";
import {
	readAbandonedFeedRetention,
	readFeedDisconnectTimeout,
} from "./jobs.js";
import { appManifest } from "./manifest.js";
import { readServerExportRoots } from "./processing.js";
import { projectDescription, projectUrl } from "./project.js";
import { readSaneDevices, SaneScanner } from "./sane.js";
import { readPreviewDpi, readScannerProfiles } from "./scanner-profiles.js";
import { readWorkflows } from "./workflows.js";

const scanner =
	process.env.SCAPE_SCANNER === "sane"
		? new SaneScanner(
				undefined,
				readSaneDevices(process.env.SCAPE_SANE_DEVICES),
				process.env.SCAPE_SENSOR_DIR ?? "/usr/local/lib/scape/sensors",
			)
		: undefined;
const api = createApi(
	scanner ?? fakeScannerDirectory,
	scanner ?? fakePageCapture,
	readWorkflows(process.env.SCAPE_WORKFLOWS),
	process.env.SCAPE_DATA_DIR ?? "./data/jobs",
	readScannerProfiles(process.env.SCAPE_SCANNER_PROFILES),
	readExportDefaults(process.env.SCAPE_EXPORT_DEFAULTS),
	readPreviewDpi(process.env.SCAPE_PREVIEW_DPI),
	process.env.SCAPE_PROCESSING_ADMIN_TOKEN,
	readServerExportRoots(process.env.SCAPE_SERVER_EXPORT_ROOTS),
	readFeedDisconnectTimeout(process.env.SCAPE_FEED_DISCONNECT_TIMEOUT_SECONDS),
	readAbandonedFeedRetention(
		process.env.SCAPE_ABANDONED_FEED_RETENTION_SECONDS,
	),
);
const failures: string[] = [];
const app = new Hono();
const areas = new Set([
	"scanners",
	"scans",
	"jobs",
	"imports",
	"exports",
	"library",
	"workbenches",
	"workflows",
	"processing",
]);
app.use("/api/*", async (c, next) => {
	await next();
	if (c.res.status < 400) return;
	const area = c.req.path.split("/")[2];
	if (!areas.has(area)) return;
	const problem: unknown = c.res.headers
		.get("Content-Type")
		?.startsWith("application/json")
		? await c.res
				.clone()
				.json()
				.catch(() => undefined)
		: undefined;
	const code =
		problem &&
		typeof problem === "object" &&
		"code" in problem &&
		typeof problem.code === "string" &&
		/^[a-z-]{1,60}$/.test(problem.code)
			? `  ${problem.code}`
			: "";
	const reference =
		problem &&
		typeof problem === "object" &&
		"reference" in problem &&
		typeof problem.reference === "string" &&
		/^[a-f0-9-]{36}$/.test(problem.reference)
			? `  ${problem.reference}`
			: "";
	if (failures.length === 30) failures.shift();
	failures.push(
		`${new Date().toISOString()}  ${area}  HTTP ${c.res.status}${code}${reference}`,
	);
});
app.route("/", api);

app.get("/health", (c) => c.text("OK", 200, { "Cache-Control": "no-store" }));

const exec = promisify(execFile);
app.get("/about", async (c) => {
	const tools = [
		["SANE", "scanimage", "--version"],
		["ImageMagick", "magick", "-version"],
		["Poppler", "pdftoppm", "-v"],
		["Tesseract", "tesseract", "--version"],
	] as const;
	const versions = await Promise.all(
		tools.map(async ([name, command, argument]) => {
			try {
				const { stdout, stderr } = await exec(command, [argument], {
					timeout: 2_000,
					maxBuffer: 8_192,
				});
				return {
					name,
					version: (stdout.trim() || stderr.trim()).split("\n")[0],
				};
			} catch {
				return { name, version: "Unavailable" };
			}
		}),
	);
	c.header("Cache-Control", "no-store");
	return c.html(
		await html`<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<title>About scape</title>
	<style>
		:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
		body { max-width: 46rem; margin: 0 auto; padding: 1rem; overflow-wrap: anywhere; }
		dt { font-weight: bold; margin-top: .6rem; }
		dd { margin-inline-start: 0; }
		textarea { box-sizing: border-box; inline-size: 100%; }
	</style>
</head>
<body>
	<nav><a href="/">scape</a> · <a href="/api-docs">API reference</a></nav>
	<h1>About scape</h1>
	<p>${projectDescription} <a href="${projectUrl}">Project on GitHub</a></p>
	<p>Inspired by <a href="https://github.com/sbs20/scanservjs">scanservjs</a> and <a href="https://github.com/gutschke/scanservjs">the Gutschke fork</a>.</p>
	<h2>Server diagnostics</h2>
	<dl>
		<dt>Scanner backend</dt><dd>${scanner ? "SANE" : "Demo scanner"}</dd>
		<dt>Runtime</dt><dd>Node.js ${process.versions.node} (${process.platform} ${process.arch})</dd>
		${versions.map(({ name, version }) => html`<dt>${name}</dt><dd>${version}</dd>`)}
	</dl>
	<h2>Recent API failures</h2>
	<p><a href="/about">Refresh diagnostics</a></p>
	<textarea aria-label="Recent API failures" rows="8" readonly>${failures.toReversed().join("\n") || "No API failures recorded."}</textarea>
</body>
</html>`,
	);
});

app.get("/manifest.webmanifest", (c) =>
	c.json(appManifest(process.env.SCAPE_APP_NAME), 200, {
		"Content-Type": "application/manifest+json",
	}),
);
for (const asset of [
	"/icon-192.png",
	"/icon-512.png",
	"/apple-touch-icon.png",
	"/service-worker.js",
]) {
	app.get(asset, serveStatic({ root: "./dist" }));
}
app.get("/static/*", serveStatic({ root: "./dist" }));
app.get("/", serveStatic({ path: "./dist/index.html" }));

serve({
	fetch: app.fetch,
	hostname: process.env.SCAPE_HOST,
	port: Number(process.env.PORT ?? 3000),
});
