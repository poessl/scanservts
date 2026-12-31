import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, expect } from "@playwright/test";

const { values } = parseArgs({
	options: {
		device: { type: "string", default: "desktop" },
		url: { type: "string", default: "http://127.0.0.1:3010/" },
		out: { type: "string" },
	},
});

const { device } = values;
if (device !== "desktop" && device !== "phone") {
	throw new Error("--device must be desktop or phone.");
}

const url = new URL(values.url);
if (
	!["http:", "https:"].includes(url.protocol) ||
	!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
) {
	throw new Error("--url must point to a local demo server.");
}
url.searchParams.set("theme", "system");
url.searchParams.set("lang", "en");

const output =
	values.out ?? join("test-results", "workbench-screenshots", device);
const viewport =
	device === "desktop"
		? { width: 1280, height: 970 }
		: { width: 390, height: 844 };
const captureOptions = { deviceScaleFactor: 2, viewport };
const browser = await chromium.launch();

try {
	const specimen = await browser.newPage({
		viewport: { width: 680, height: 930 },
		deviceScaleFactor: 2,
	});
	await specimen.setContent(
		await readFile(
			new URL("../assets/document-intake-sample.html", import.meta.url),
			"utf8",
		),
	);
	const documentImage = await specimen.screenshot();
	await specimen.close();

	const page = await browser.newPage({
		...(device === "phone" && { isMobile: true, hasTouch: true }),
		...captureOptions,
		colorScheme: "light",
		locale: "en-US",
		reducedMotion: "reduce",
		serviceWorkers: "block",
	});
	page.setDefaultTimeout(10_000);
	await page.goto(url.href);
	await expect(
		page.getByRole("combobox", { name: /Scanner/ }),
		"Start scanservts with SCANSERVTS_SCANNER=fake.",
	).toHaveValue("fake");
	await expect(page.locator("html")).toHaveAttribute("data-theme", "system");

	await page.getByLabel("Import documents").setInputFiles({
		name: "document-intake-sample.png",
		mimeType: "image/png",
		buffer: documentImage,
	});
	const pages = page.getByRole("region", { name: "Pages", exact: true });
	await expect(
		pages.getByRole("button", { name: "Edit page 1" }),
	).toBeVisible();
	const scan = page.getByRole("button", { name: "Scan", exact: true });
	for (const number of [2, 3]) {
		await scan.click();
		await expect(
			pages.getByRole("button", { name: `Edit page ${number}` }),
		).toBeVisible();
	}
	const firstPage = pages.getByRole("button", { name: "Edit page 1" });
	await firstPage.click();
	await expect(firstPage).toHaveAttribute("aria-pressed", "true");
	const preview = pages.getByAltText("Page preview", { exact: true });
	await expect(preview).toBeVisible();
	await expect
		.poll(() => preview.evaluate((image) => image.naturalWidth))
		.toBe(1360);
	await page.evaluate(async () => {
		window.scrollTo(0, 0);
		await document.fonts.ready;
		await Promise.all(
			Array.from(document.images)
				.filter((image) => image.getClientRects().length > 0)
				.map((image) => image.decode()),
		);
	});

	await mkdir(output, { recursive: true });
	const light = await page.screenshot({
		path: join(output, "light.png"),
		animations: "disabled",
	});
	await page.emulateMedia({ colorScheme: "dark" });
	const dark = await page.screenshot({
		path: join(output, "dark.png"),
		animations: "disabled",
	});

	const composite = await browser.newPage(captureOptions);
	await composite.setContent(`<!doctype html>
		<style>
			body { margin: 0; overflow: hidden; }
			img { position: absolute; inset: 0; width: 100%; height: 100%; }
			.light { clip-path: polygon(0 0, 62% 0, 42% 100%, 0 100%); }
		</style>
		<img alt="" src="data:image/png;base64,${dark.toString("base64")}">
		<img alt="" class="light" src="data:image/png;base64,${light.toString("base64")}">
	`);
	await composite.screenshot({ path: join(output, "split.png") });
	console.log(`Wrote light.png, dark.png, and split.png to ${output}`);
} finally {
	await browser.close();
}
