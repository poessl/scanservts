import { expect, test } from "@playwright/test";

test("the production app advertises its configured name and registers a service worker", async ({
	page,
}) => {
	await page.goto("/");
	await expect(page).toHaveTitle("Office Scanner");
	await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
		"href",
		"/manifest.webmanifest",
	);
	const response = await page.request.get("/manifest.webmanifest");
	expect(response.headers()["content-type"]).toContain(
		"application/manifest+json",
	);
	const manifest = await response.json();
	expect(manifest).toMatchObject({
		name: "Office Scanner",
		display: "standalone",
		start_url: "/",
		icons: [{ sizes: "192x192" }, { sizes: "512x512" }],
	});
	for (const { src } of manifest.icons) {
		const icon = await page.request.get(src);
		expect(icon.ok()).toBe(true);
		expect(icon.headers()["content-type"]).toContain("image/png");
	}
	await expect
		.poll(() =>
			page.evaluate(
				async () =>
					(await navigator.serviceWorker.getRegistration("/"))?.active
						?.scriptURL,
			),
		)
		.toContain("/service-worker.js");
});

test("the production server exposes a health probe", async ({ request }) => {
	const response = await request.get("/health");
	expect(response.status()).toBe(200);
	expect(await response.text()).toBe("OK");
});

function openSettings(page: import("@playwright/test").Page) {
	return page.getByRole("button", { name: "Settings", exact: true }).click();
}

test("appearance follows the system and remembers a manual choice", async ({
	page,
}) => {
	await page.emulateMedia({ colorScheme: "dark" });
	await page.goto("/");
	const root = page.locator("html");
	await expect(root).toHaveCSS("background-color", "rgb(18, 26, 29)");
	await openSettings(page);
	await page
		.getByRole("combobox", { name: "Theme", exact: true })
		.selectOption("light");
	await expect(root).toHaveCSS("background-color", "rgb(237, 242, 242)");
	await page.reload();
	await openSettings(page);
	await expect(
		page.getByRole("combobox", { name: "Theme", exact: true }),
	).toHaveValue("light");
	await page
		.getByRole("combobox", { name: "Theme", exact: true })
		.selectOption("system");
	await expect(root).toHaveCSS("background-color", "rgb(18, 26, 29)");
});

test("German scan controls persist across reloads", async ({ page }) => {
	await page.goto("/");
	await openSettings(page);
	await page
		.getByRole("combobox", { name: "Language", exact: true })
		.selectOption("de");
	await expect(page.locator("html")).toHaveAttribute("lang", "de");
	await page.keyboard.press("Escape");
	await expect(
		page.getByRole("heading", { name: "Scannereinstellungen", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Vorschau", exact: true }),
	).toBeEnabled();
	const advanced = page.getByRole("button", {
		name: "Erweiterte Scannereinstellungen",
		exact: true,
	});
	if (await advanced.isVisible()) await advanced.click();
	await page.getByText("Scanbereich", { exact: true }).click();
	await expect(
		page.getByRole("combobox", { name: "Papiervorlage", exact: true }),
	).toBeVisible();
	await page.reload();
	await page
		.getByRole("button", { name: "Einstellungen", exact: true })
		.click();
	await expect(
		page.getByRole("combobox", { name: "Sprache", exact: true }),
	).toHaveValue("de");
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Scannen", exact: true }).click();
	await page
		.getByRole("button", { name: "Seite 1 bearbeiten", exact: true })
		.click();
	await page.getByRole("button", { name: "Nach rechts drehen" }).click();
	await page
		.getByRole("button", { name: "Bearbeitungen speichern", exact: true })
		.click();
	await page.getByRole("button", { name: "Export", exact: true }).click();
	await expect(
		page
			.locator("#scan-export > header")
			.getByRole("button", { name: "PDF herunterladen", exact: true }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Bibliothek", exact: true }).click();
	await expect(
		page.getByRole("searchbox", {
			name: "Gespeicherte Dateien durchsuchen",
			exact: true,
		}),
	).toBeVisible();
});

test("the language picker offers English and German and ignores removed preferences", async ({
	page,
}) => {
	await page.addInitScript(() =>
		localStorage.setItem("scanservts.language", "fr"),
	);
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
	await openSettings(page);
	const language = page.getByRole("combobox", {
		name: "Language",
		exact: true,
	});
	await expect(language).toHaveValue("en");
	await expect(language.getByRole("option")).toHaveText(["English", "Deutsch"]);
});

test("about reports the running scanner backend and links to API docs", async ({
	page,
}) => {
	await page.goto("/");
	const missing = await page.request.get(
		"/api/jobs/diagnostic-probe-private-id",
	);
	expect(missing.status()).toBe(404);
	const corruptImage = await page.request.post("/api/imports", {
		headers: { "Content-Type": "application/octet-stream" },
		data: Buffer.from("89504e470d0a1a0a", "hex"),
	});
	expect(corruptImage.status()).toBe(422);
	const diagnostic = await corruptImage.json();
	expect(diagnostic).toMatchObject({
		code: "import-image-unreadable",
		reference: expect.any(String),
	});
	await openSettings(page);
	await page.getByRole("link", { name: "About", exact: true }).click();
	await expect(
		page.getByRole("heading", { name: "Server diagnostics" }),
	).toBeVisible();
	await expect(page.getByText("Demo scanner", { exact: true })).toBeVisible();
	await expect(page.getByText("ImageMagick", { exact: true })).toBeVisible();
	const failures = page.getByRole("textbox", { name: "Recent API failures" });
	await expect(failures).toHaveValue(/jobs {2}HTTP 404/);
	await expect(failures).toHaveValue(
		new RegExp(
			`imports  HTTP 422  import-image-unreadable  ${diagnostic.reference}`,
		),
	);
	await expect(failures).not.toHaveValue(/diagnostic-probe-private-id/);
	await page.getByRole("link", { name: "API reference" }).click();
	await expect(
		page.getByRole("heading", { name: "scape API reference" }),
	).toBeVisible();
});

test("an offered install prompt is invoked once from the app", async ({
	page,
}) => {
	await page.goto("/");
	await expect(page.getByRole("combobox", { name: /Scanner/ })).toHaveValue(
		"fake",
	);
	await page.evaluate(() => {
		const event = Object.assign(
			new Event("beforeinstallprompt", { cancelable: true }),
			{
				prompt: async () =>
					document.documentElement.setAttribute("data-install-prompt", "shown"),
			},
		);
		window.dispatchEvent(event);
	});
	await openSettings(page);
	const install = page.getByRole("button", { name: "Install app" });
	await install.click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-install-prompt",
		"shown",
	);
	await expect(install).toHaveCount(0);
});
