import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { expect, type Page, type Request, test } from "@playwright/test";
import { unzipSync } from "fflate";

// Route fixtures need to reach Playwright before the installed worker.
test.use({ serviceWorkers: "block" });

function openView(page: Page, name: "Scan tab" | "Library") {
	return page.getByRole("button", { name, exact: true }).click();
}

function openExport(page: Page) {
	return page.getByRole("button", { name: "Export", exact: true }).click();
}

function selectPage(page: Page, number: number) {
	return page
		.getByRole("button", { name: `Edit page ${number}`, exact: true })
		.click();
}

async function shiftPage(
	page: Page,
	number: number,
	direction: "ArrowLeft" | "ArrowRight",
) {
	const grip = page.getByRole("button", {
		name: `Reorder page ${number}`,
		exact: true,
	});
	await grip.press("Space");
	await expect(page.locator("[data-dragging]")).toHaveCount(1);
	await expect(async () => {
		await page.keyboard.press(direction);
		await expect(page.locator("[data-drop-target]")).toHaveCount(1, {
			timeout: 250,
		});
	}).toPass({ timeout: 3000 });
	await page.keyboard.press("Space");
}

async function openAdvanced(page: Page) {
	const source = page.getByLabel("Source");
	await source.waitFor({ state: "attached" });
	const setup = page.getByRole("button", { name: "Scanner setup" });
	if (
		(await setup.isVisible()) &&
		(await setup.getAttribute("aria-expanded")) === "false"
	)
		await setup.click();
	await expect(source).toBeEnabled();
	const advanced = page.getByRole("button", {
		name: "Advanced scanner controls",
	});
	if (
		(await advanced.isVisible()) &&
		(await advanced.getAttribute("aria-expanded")) === "false"
	)
		await advanced.click();
}

function activityStatus(page: Page) {
	return page
		.getByRole("complementary", { name: "Activity log" })
		.getByRole("status");
}

test("preview and capture a duplex batch with device controls", async ({
	page,
	isMobile,
}) => {
	await page.goto("/");
	await expect(page.getByRole("combobox", { name: /Scanner/ })).toHaveValue(
		"fake",
	);
	await expect(
		page.getByRole("button", { name: "Scan", exact: true }),
	).toBeInViewport({ ratio: 1 });
	await expect(
		page.getByRole("button", { name: "Preview", exact: true }),
	).toBeInViewport({ ratio: 1 });
	await openAdvanced(page);
	const area = page.locator("details.scan-area");
	const paper = page.getByLabel("Paper preset");
	if (isMobile) await area.locator("summary").click();
	await expect(
		paper.locator('option[value="a3"], option[value="legal"]'),
	).toHaveCount(0);
	await page.getByLabel("Source").selectOption("duplex");
	const secondaryActions =
		/^(Preview|Preview full|Scan one sheet|Scan & Export|Scan & Export & Clear)$/;
	await expect(
		page.locator(".scan-actions button").filter({ hasText: secondaryActions }),
	).toHaveText([
		"Preview",
		"Preview full",
		"Scan one sheet",
		"Scan & Export",
		"Scan & Export & Clear",
	]);
	const previewRow = page.locator(".scan-preview-pair");
	await expect(previewRow.getByRole("button")).toHaveCount(2);
	await expect
		.poll(() =>
			previewRow
				.getByRole("button")
				.evaluateAll((buttons) =>
					buttons.every(
						(button) =>
							button.getBoundingClientRect().top ===
							buttons[0].getBoundingClientRect().top,
					),
				),
		)
		.toBe(true);
	await page.getByLabel("Driver deskew").check();
	await page.getByLabel("Crop during scan").selectOption("3");
	await page.locator("#device-option-resolution").selectOption("600");
	if (isMobile && (await area.getAttribute("open")) === null)
		await area.locator("summary").click();
	await expect(paper.locator('option[value="a3"]')).toHaveCount(0);
	await paper.selectOption("legal");
	await expect(page.getByLabel("Height (mm)")).toHaveValue("355.6");
	await expect(paper).toHaveValue("legal");
	await paper.selectOption("a4");
	await expect(paper).toHaveValue("a4");
	const width = page.getByLabel("Width (mm)");
	await expect(width).toHaveValue("210");
	await width.fill("200");
	await expect(paper).toHaveValue("");
	await width.fill("210");
	await expect(paper).toHaveValue("a4");
	await page.getByLabel("Scan area units").selectOption("px");
	const pixelWidth = page.getByLabel("Width (px)");
	await pixelWidth.fill("4700");
	await expect(paper).toHaveValue("");
	await pixelWidth.fill(String(Math.round((210 * 600) / 25.4)));
	await expect(paper).toHaveValue("a4");
	await page.getByLabel("Scan area units").selectOption("mm");
	await width.fill("200");
	await paper.selectOption("a4");
	await expect(width).toHaveValue("210");
	await expect(paper).toHaveValue("a4");
	await page.getByLabel("Lock aspect ratio").check();
	await page.getByLabel("Width (mm)").fill("105");
	await expect(page.getByLabel("Height (mm)")).toHaveValue("148.5");
	await page.getByLabel("Scan area units").selectOption("px");
	await expect(page.getByLabel("Width (px)")).toHaveValue(
		String(Math.round((105 * 600) / 25.4)),
	);
	const previewRequest = page.waitForRequest(
		(request) =>
			new URL(request.url()).pathname === "/api/scans" &&
			request.method() === "POST",
	);
	await page.getByRole("button", { name: "Preview", exact: true }).click();
	expect((await previewRequest).postDataJSON().options).toMatchObject({
		"-x": 105,
		"-y": 148.5,
		resolution: "600",
	});
	await expect(page.getByAltText("Scanner preview")).toBeVisible();
	await page.route(
		"**/auto-crop",
		(route) =>
			route.fulfill({
				json: { crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } },
			}),
		{ times: 1 },
	);
	await page.getByRole("button", { name: "Fit scan area to preview" }).click();
	await expect(activityStatus(page)).toHaveText(
		"Scan area fitted to the preview.",
	);
	await expect(page.getByLabel("Width (px)")).toHaveValue(
		String(Math.round((84 * 600) / 25.4)),
	);
	await page.getByRole("button", { name: "Clear preview" }).click();
	await expect(page.getByAltText("Scanner preview")).toHaveCount(0);
	let showCompletedBatch = false;
	await page.route(/\/api\/jobs\/[^/]+$/, async (route) => {
		const response = await route.fetch();
		const job = await response.json();
		if (!showCompletedBatch && job.pageCount > 0) {
			await route.fulfill({
				response,
				json: { ...job, state: "scanning", pageCount: 1 },
			});
		} else {
			await route.fulfill({ response });
		}
	});
	await page.getByRole("button", { name: "Scan batch" }).click();
	await expect(page.getByAltText("Incoming page 1")).toHaveAttribute(
		"src",
		/size=thumbnail/,
	);
	await page.getByAltText("Incoming page 1").scrollIntoViewIfNeeded();
	await expect
		.poll(() =>
			page
				.getByAltText("Incoming page 1")
				.evaluate((image: HTMLImageElement) => image.naturalHeight),
		)
		.toBe(160);
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(0);
	showCompletedBatch = true;
	await expect(activityStatus(page)).toHaveText("Captured 4 pages.");
	await expect(page.getByAltText("Incoming page 1")).toHaveCount(0);
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
	await expect
		.poll(() =>
			page
				.getByAltText("Scanned page 4")
				.evaluate((image: HTMLImageElement) => image.naturalWidth),
		)
		.toBeGreaterThan(0);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
	const order = () =>
		page
			.getByAltText(/Scanned page/)
			.evaluateAll((images) =>
				images.map((image) => image.getAttribute("src")),
			);
	const [front1, front2, back2, back1] = await order();
	await page.getByLabel("Document actions", { exact: true }).click();
	await page
		.getByRole("combobox", { name: "Bulk page order" })
		.selectOption("interleave-reverse");
	expect(await order()).toEqual([front1, back1, front2, back2]);
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	expect(await order()).toEqual([front1, front2, back2, back1]);
	const editPage = page.getByRole("button", {
		name: "Edit page 1",
		exact: true,
	});
	await editPage.click();
	await expect(editPage).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByRole("region", { name: "Page editor" })).toBeVisible();
	const angle = page.getByLabel("Angle (degrees)");
	await angle.fill("-");
	await expect(angle).toHaveValue("-");
	await angle.pressSequentially("2,5");
	await angle.press("Tab");
	await expect(angle).toHaveValue("-2.5");
	await page.getByRole("button", { name: "Rotate left" }).click();
	await expect(angle).toHaveValue("-92.5");
	await page.getByRole("button", { name: "Reset edits" }).click();
	await page.getByRole("button", { name: "Rotate right" }).click();
	await expect(page.getByLabel("Angle (degrees)")).toHaveValue("90");
	await page.getByRole("button", { name: "Adjust", exact: true }).click();
	await page.getByLabel("Image filter").selectOption("threshold");
	await page.getByRole("button", { name: "Save edits" }).click();
	await expect(page.getByRole("region", { name: "Page editor" })).toBeVisible();
	await expect(editPage).toHaveAttribute("aria-pressed", "true");
	await expect
		.poll(() =>
			page
				.getByAltText("Scanned page 1")
				.evaluate((image: HTMLImageElement) => [
					image.naturalWidth,
					image.naturalHeight,
				]),
		)
		.toEqual([170, 120]);
	await shiftPage(page, 1, "ArrowRight");
	await expect(page.getByAltText("Scanned page 2")).toHaveAttribute(
		"src",
		/^blob:/,
	);
	await selectPage(page, 2);
	await page.getByRole("button", { name: "Delete page 2" }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(3);
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
	await expect(page.getByAltText("Scanned page 2")).toHaveAttribute(
		"src",
		/^blob:/,
	);
	await page.getByRole("button", { name: "Redo", exact: true }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(3);
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
	await page.reload();
	await expect(page.getByLabel("Source")).toHaveValue("duplex");
	await openAdvanced(page);
	await expect(page.getByLabel("Driver deskew")).toBeChecked();
	await expect(page.locator("#device-option-resolution")).toHaveValue("600");
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
	await expect(page.getByAltText("Scanned page 2")).toHaveAttribute(
		"src",
		/^blob:/,
	);
	await expect
		.poll(() =>
			page
				.getByAltText("Scanned page 2")
				.evaluate((image: HTMLImageElement) => [
					image.naturalWidth,
					image.naturalHeight,
				]),
		)
		.toEqual([170, 120]);
	const name = `Test project ${Date.now()}`;
	await page.getByLabel("Document actions", { exact: true }).click();
	await page
		.getByRole("button", { name: "Save as project", exact: true })
		.click();
	await page.getByLabel("Project name").fill(name);
	const projectError =
		"One or more project pages are no longer available. Scan or import them again before saving.";
	await page.route("**/api/workbenches", (route) =>
		route.request().method() === "POST"
			? route.fulfill({ status: 404, json: { error: projectError } })
			: route.fallback(),
	);
	await page.getByRole("button", { name: "Save project", exact: true }).click();
	await expect(
		page.getByRole("dialog", { name: "Save as project" }).getByRole("alert"),
	).toHaveText(projectError);
	await page.unroute("**/api/workbenches");
	await page.getByRole("button", { name: "Save project", exact: true }).click();
	await expect(activityStatus(page)).toHaveText(`Saved project: ${name}.`);
	await selectPage(page, 2);
	await page.getByRole("button", { name: "Delete page 2" }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(3);
	await openView(page, "Library");
	await page
		.getByRole("button", { name: "Scan projects", exact: true })
		.click();
	await page.getByRole("button", { name, exact: true }).click();
	const project = page.getByRole("region", { name: "Project details" });
	const renamed = `${name} renamed`;
	await project.getByRole("button", { name: "Rename", exact: true }).click();
	await project.getByRole("textbox", { name: "New name" }).fill(renamed);
	await project.getByRole("button", { name: "Save name" }).click();
	await expect(
		page.getByText("Saved project renamed.", { exact: true }),
	).toBeVisible();
	await page.reload();
	await expect(project.getByRole("heading", { name: renamed })).toBeVisible();
	page.once("dialog", (dialog) => dialog.accept());
	await project
		.getByRole("button", { name: `Open project ${renamed}`, exact: true })
		.click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
	await expect(page.getByAltText("Scanned page 2")).toHaveAttribute(
		"src",
		/^blob:/,
	);
	await openView(page, "Library");
	const deleteSnapshot = project.getByRole("button", {
		name: "Delete",
		exact: true,
	});
	await expect(deleteSnapshot).toHaveClass(/ui-danger/);
	page.once("dialog", (dialog) => dialog.dismiss());
	await deleteSnapshot.click();
	await expect(deleteSnapshot).toBeVisible();
	page.once("dialog", (dialog) => dialog.accept());
	await deleteSnapshot.click();
	await expect(
		page.getByText("Saved project deleted.", { exact: true }),
	).toBeVisible();
	await expect(deleteSnapshot).toHaveCount(0);
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
	await openView(page, "Scan tab");
	await page.getByRole("button", { name: "Clear", exact: true }).click();
	await page.getByRole("button", { name: "Confirm clearing" }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(0);
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
	await openExport(page);
	await page.getByText("Export options", { exact: true }).click();
	await expect(page.getByLabel("PDF paper")).toHaveValue("letter");
	await page.getByLabel("PDF paper").selectOption("a4");
	await expect(
		page.getByText("These PDF settings export imported pages as images.", {
			exact: false,
		}),
	).toBeVisible();
	await page.getByLabel("Compact encoding").check();
	await page.getByLabel("Export filename").fill("Invoice 123");
	const pdf = page.waitForEvent("download");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Download PDF", exact: true })
		.click();
	expect((await pdf).suggestedFilename()).toBe("Invoice 123.pdf");
	await page.getByLabel("Export filename").clear();
	const zip = page.waitForEvent("download");
	await page.getByLabel("Output format").selectOption("png");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Download images", exact: true })
		.click();
	expect((await zip).suggestedFilename()).toMatch(
		/^scan-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.zip$/,
	);
});

test("combined edits match preview pixels in image and reordered ZIP exports", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(page.getByAltText("Scanned page 1")).toBeVisible();
	await page.getByRole("button", { name: "Edit page 1", exact: true }).click();
	await page.getByRole("button", { name: "Automatic deskew" }).click();
	await page.getByRole("button", { name: "Rotate right" }).click();
	await page.getByRole("button", { name: "Mirror", exact: true }).click();
	await page.getByLabel("Angle (degrees)").fill("89.5");
	await page.getByLabel("Angle (degrees)").press("Tab");
	await page.getByRole("button", { name: "Crop", exact: true }).click();
	const selection = page.locator("cropper-selection");
	await expect(selection).toBeVisible();
	const handle = selection.locator('cropper-handle[action="se-resize"]');
	await handle.scrollIntoViewIfNeeded();
	const original = await selection.boundingBox();
	const corner = await handle.boundingBox();
	if (!original || !corner) throw new Error("Missing crop selection bounds");
	const image = await page.locator("cropper-image").boundingBox();
	if (!image) throw new Error("Missing crop image bounds");
	expect(Math.abs(original.width - image.width)).toBeLessThan(1);
	expect(Math.abs(original.height - image.height)).toBeLessThan(1);
	const uncroppedPixels = await page
		.locator("cropper-image img")
		.evaluate((img: HTMLImageElement) => img.naturalWidth * img.naturalHeight);
	const x = corner.x + corner.width / 2;
	const y = corner.y + corner.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x - 15, y - 15, { steps: 4 });
	await page.mouse.up();
	await expect
		.poll(async () => (await selection.boundingBox())?.width ?? original.width)
		.toBeLessThan(original.width - 5);
	await page.getByRole("button", { name: "Apply crop", exact: true }).click();
	await page.getByRole("button", { name: "Save edits", exact: true }).click();
	const preview = page.getByAltText("Scanned page 1");
	await expect(preview).toHaveAttribute("src", /^blob:/);
	await expect
		.poll(() =>
			preview.evaluate((image: HTMLImageElement) => image.naturalWidth),
		)
		.toBeGreaterThan(0);
	const width = await preview.evaluate(
		(image: HTMLImageElement) => image.naturalWidth,
	);
	const height = await preview.evaluate(
		(image: HTMLImageElement) => image.naturalHeight,
	);
	expect(width * height).toBeLessThan(uncroppedPixels);
	const previewBytes = await preview.evaluate(async (image: HTMLImageElement) =>
		Array.from(new Uint8Array(await (await fetch(image.src)).arrayBuffer())),
	);
	const rgba = (bytes: Uint8Array) =>
		execFileSync("magick", ["png:-", "-depth", "8", "rgba:-"], {
			input: bytes,
		});
	const expectedPixels = rgba(Uint8Array.from(previewBytes));
	await openExport(page);
	const download = page.waitForEvent("download");
	await page.getByLabel("Output format").selectOption("png");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Download images", exact: true })
		.click();
	const png = await (await download).path();
	const data = await readFile(png);
	expect([data.readUInt32BE(16), data.readUInt32BE(20)]).toEqual([
		width,
		height,
	]);
	expect(rgba(data).equals(expectedPixels)).toBe(true);
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(2);
	await shiftPage(page, 1, "ArrowRight");
	await expect(
		page.getByRole("button", { name: "Edit page 2", exact: true }),
	).toHaveAttribute("aria-pressed", "true");
	await openExport(page);
	const zip = page.waitForEvent("download");
	await page.getByLabel("Output format").selectOption("png");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Download images", exact: true })
		.click();
	const archive = unzipSync(await readFile(await (await zip).path()));
	expect(Object.keys(archive)).toEqual(["page-1.png", "page-2.png"]);
	expect(rgba(archive["page-2.png"]).equals(expectedPixels)).toBe(true);
	expect(rgba(archive["page-1.png"]).equals(expectedPixels)).toBe(false);
});

test("import a two-page PDF, merge with a scan, and export in workbench order", async ({
	page,
}) => {
	await page.goto("/");
	await page
		.getByLabel("Import documents")
		.setInputFiles("tests/fixtures/two-pages.pdf");
	await expect(activityStatus(page)).toHaveText("Imported 2 pages.");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(activityStatus(page)).toHaveText("Captured 1 pages.");
	await shiftPage(page, 3, "ArrowLeft");
	await openExport(page);
	const pending = page.waitForEvent("download");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Download PDF", exact: true })
		.click();
	const file = await readFile(await (await pending).path());
	expect(file.subarray(0, 5).toString()).toBe("%PDF-");
});

test("import feedback identifies the failed file and keeps successfully imported pages", async ({
	page,
}) => {
	await page.goto("/");
	const input = page.getByLabel("Import documents");
	const corrupt = {
		name: "broken.png",
		mimeType: "image/png",
		buffer: Buffer.from("89504e470d0a1a0a", "hex"),
	};
	await input.setInputFiles(corrupt);
	const failure =
		"broken.png (Could not read this image. Check that the file opens and try again.)";
	const error = page.locator('.preview-status[data-level="error"]');
	await expect(error).toBeVisible();
	await expect(error).toContainText(failure);
	await input.setInputFiles([
		corrupt,
		{
			name: "two-pages.pdf",
			mimeType: "application/pdf",
			buffer: await readFile("tests/fixtures/two-pages.pdf"),
		},
	]);
	const notice = page.locator('.preview-status[data-level="warning"]');
	await expect(notice).toContainText("Imported 2 pages.");
	await expect(notice).toContainText(failure);
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(2);
});

test("automatic crop proposes a document boundary and saves it for export", async ({
	page,
}) => {
	await page.goto("/");
	await page
		.getByLabel("Import documents")
		.setInputFiles("tests/fixtures/auto-crop.png");
	const previewError =
		"Could not render the page edits. Try again or reset the edits.";
	await page.route(
		"**/api/jobs/*/pages/*/edit",
		(route) => route.fulfill({ status: 500, json: { error: previewError } }),
		{ times: 1 },
	);
	await page.getByRole("button", { name: "Edit page 1", exact: true }).click();
	const editor = page.getByRole("region", { name: "Page editor", exact: true });
	await expect(editor.getByRole("alert")).toHaveText(previewError);
	await editor.getByRole("button", { name: "Retry page preview" }).click();
	await expect(editor.getByRole("alert")).toHaveCount(0);
	await page.getByRole("button", { name: "Crop", exact: true }).click();
	const cropError = "Automatic crop failed. Use manual crop or try again.";
	await page.route(
		"**/api/jobs/*/pages/*/auto-crop",
		(route) => route.fulfill({ status: 500, json: { error: cropError } }),
		{ times: 1 },
	);
	await page
		.getByRole("button", { name: "Automatic crop", exact: true })
		.click();
	await expect(editor.getByRole("alert")).toHaveText(cropError);
	await page
		.getByRole("button", { name: "Automatic crop", exact: true })
		.click();
	await expect(page.getByText("Automatic crop applied.")).toBeVisible();
	await page.getByRole("button", { name: "Save edits", exact: true }).click();
	const preview = page.getByAltText("Scanned page 1");
	await expect(preview).toHaveAttribute("src", /^blob:/);
	await expect
		.poll(() =>
			preview.evaluate((image: HTMLImageElement) => image.naturalWidth),
		)
		.toBeGreaterThan(0);
	const width = await preview.evaluate(
		(image: HTMLImageElement) => image.naturalWidth,
	);
	expect(width).toBeGreaterThanOrEqual(212);
	expect(width).toBeLessThan(230);
	await openExport(page);
	const exportFile = page.waitForEvent("download");
	await page.getByLabel("Output format").selectOption("png");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Download images", exact: true })
		.click();
	expect(
		(await readFile(await (await exportFile).path())).readUInt32BE(16),
	).toBe(width);
});

test("save, rename, reopen and delete an exported image", async ({
	page,
	isMobile,
}) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(page.getByAltText("Scanned page 1")).toBeVisible();
	await openExport(page);
	await page.getByLabel("Export destination").selectOption("library");
	await page.getByLabel("Output format").selectOption("png");
	await page.getByLabel("Export filename").fill("scan");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Save to files", exact: true })
		.click();
	await expect(activityStatus(page)).toHaveText("Export saved to files.");
	await openView(page, "Library");
	const search = page.getByRole("searchbox", { name: "Search saved files" });
	await search.fill("missing-test-file");
	await expect(page.getByText("No files match your search.")).toBeVisible();
	await search.fill("scan.png");
	const card = page
		.getByRole("list", { name: "Saved files" })
		.getByRole("button", { name: "scan.png", exact: true })
		.first();
	await expect
		.poll(() =>
			card
				.locator("img")
				.evaluate((image: HTMLImageElement) => image.naturalWidth),
		)
		.toBeGreaterThan(0);
	expect(
		await card
			.locator("img")
			.evaluate((image: HTMLImageElement) =>
				Math.max(image.naturalWidth, image.naturalHeight),
			),
	).toBeLessThanOrEqual(160);
	await card.click();
	await expect(
		page.getByRole("heading", { name: "scan.png", exact: true }),
	).toBeVisible();
	await expect
		.poll(() =>
			page
				.getByAltText("Saved file preview")
				.evaluate((image: HTMLImageElement) => image.naturalWidth),
		)
		.toBeGreaterThan(0);
	await expect(page).toHaveURL(/#\/library\/files\?q=scan.png&file=/);
	await page.reload();
	if (!isMobile) await expect(search).toHaveValue("scan.png");
	await expect(
		page.getByRole("heading", { name: "scan.png", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("complementary", { name: "Activity log" }),
	).toHaveCount(0);
	const details = page.getByRole("region", { name: "File details" });
	const explorer = page.getByRole("list", { name: "Saved files" });
	const rename = details.getByRole("button", { name: "Rename", exact: true });
	const remove = details.getByRole("button", { name: "Delete", exact: true });
	await expect(remove).toHaveCSS("background-color", "rgb(174, 41, 54)");
	await expect(remove).toHaveCSS("color", "rgb(255, 255, 255)");
	async function saveName(name: string) {
		await details.getByRole("textbox", { name: "New name" }).fill(name);
		await details.getByRole("button", { name: "Save name" }).click();
		await expect(
			details.getByRole("heading", { name, exact: true }),
		).toBeVisible();
	}
	await rename.click();
	await saveName("scan.png draft");
	await details.getByRole("button", { name: "Rename scan.png draft" }).click();
	await saveName("scan.png proof");
	if (isMobile)
		await details.getByRole("button", { name: "Back to files" }).click();
	const rowDelete = explorer.getByRole("button", {
		name: "Delete scan.png proof",
	});
	await expect(rowDelete).toHaveClass(/ui-danger/);
	await expect(rowDelete).toHaveText("");
	await explorer.getByRole("button", { name: "Rename scan.png proof" }).click();
	await saveName("Invoice.png");
	await expect(
		page.getByText("Saved file renamed.", { exact: true }),
	).toBeVisible();
	await details.getByRole("button", { name: "Send saved file" }).click();
	await page.getByLabel("Saved file workflow").selectOption("outbox");
	const workflowError =
		"This workflow is no longer available. Refresh the Library and choose another workflow.";
	await page.route(
		"**/api/library/*/workflow",
		(route) => route.fulfill({ status: 404, json: { error: workflowError } }),
		{ times: 1 },
	);
	await page.getByRole("button", { name: "Send", exact: true }).click();
	await expect(
		page.getByRole("dialog", { name: "Send saved file" }).getByRole("alert"),
	).toHaveText(workflowError);
	await page.getByRole("button", { name: "Send", exact: true }).click();
	await expect(
		page.getByText("Export workflow completed.", { exact: true }),
	).toBeVisible();
	const download = page.waitForEvent("download");
	await page.getByRole("link", { name: "Download saved file" }).click();
	expect((await download).suggestedFilename()).toBe("Invoice.png");
	await page.getByRole("button", { name: "Add to Scan", exact: true }).click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(2);
	await expect(
		page.getByRole("button", { name: "Edit page 2" }),
	).toHaveAttribute("aria-pressed", "true");
	await openView(page, "Library");
	if (isMobile)
		await details.getByRole("button", { name: "Back to files" }).click();
	await search.fill("Invoice.png");
	page.once("dialog", (dialog) => dialog.accept());
	await explorer
		.getByRole("button", { name: "Delete Invoice.png", exact: true })
		.click();
	await expect(
		page.getByText("Saved file deleted.", { exact: true }),
	).toBeVisible();
	await expect(search).toBeVisible();
});

test("a reload reconnects to a scan and restores its pages once", async ({
	page,
}) => {
	await page.route(/\/api\/jobs\/[^/]+$/, (route) => route.abort());
	await page.goto("/");
	await page.getByLabel("Source").selectOption("duplex");
	await page.getByRole("button", { name: "Scan batch" }).click();
	await expect(
		page.getByRole("button", { name: "Cancel", exact: true }),
	).toBeEnabled();
	await page.unroute(/\/api\/jobs\/[^/]+$/);
	await page.reload();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
	await page.reload();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(4);
});

test("capture actions show progress and cancel the active job", async ({
	page,
}) => {
	const id = "56810abc-8726-47a3-ab57-89435542cd3e";
	const start = Promise.withResolvers<void>();
	const cancel = Promise.withResolvers<void>();
	let state = "scanning";
	let requestedCancellation = false;
	await page.route("**/api/scans", async (route) => {
		await start.promise;
		await route.fulfill({ status: 202, json: { id } });
	});
	await page.route(`**/api/jobs/${id}`, (route) =>
		route.fulfill({ json: { id, state, pageCount: 0, crops: {} } }),
	);
	await page.route(`**/api/jobs/${id}/cancel`, async (route) => {
		requestedCancellation = route.request().method() === "POST";
		await cancel.promise;
		state = "cancelled";
		await route.fulfill({ json: { id, state, pageCount: 0, crops: {} } });
	});
	try {
		await page.goto("/#/scan?device=fake&source=flatbed");
		const controls = page.getByRole("region", { name: "Scanner controls" });
		const scanButton = controls.getByRole("button", {
			name: "Scan",
			exact: true,
		});
		const cancelButton = controls.getByRole("button", {
			name: "Cancel",
			exact: true,
		});
		const status = controls.getByRole("status");
		await scanButton.click();
		await expect(status).toHaveText("Starting scan…");
		await expect(controls.locator(".scan-progress svg")).toBeVisible();
		await expect(scanButton).toHaveCount(0);
		await expect(
			controls.getByRole("button", { name: "Preview", exact: true }),
		).toHaveCount(0);
		await expect(cancelButton).toBeDisabled();
		start.resolve();
		await expect(status).toHaveText("Scanning… 0 captured");
		await cancelButton.click();
		await expect(status).toHaveText("Cancelling…");
		await expect(cancelButton).toBeDisabled();
		await expect.poll(() => requestedCancellation).toBe(true);
		cancel.resolve();
		await expect(status).toHaveText("Scan cancelled.");
		await expect(scanButton).toBeEnabled();
		await expect(cancelButton).toHaveCount(0);
	} finally {
		start.resolve();
		cancel.resolve();
	}
});

test("Scan feed adds pages live and keeps feeding after clear and export", async ({
	page,
}) => {
	const id = "550f27a0-4ec1-4d81-93d6-3ee021d30fa5";
	let state = "scanning";
	let pageCount = 0;
	let waitingForPaper = true;
	let mode: string | undefined;
	let sourceId: string | undefined;
	let exportAttempts = 0;
	const exportStarted = Promise.withResolvers<void>();
	const finishExport = Promise.withResolvers<void>();
	await page.route("**/api/scanners", (route) =>
		route.fulfill({
			json: [{ id: "fake", label: "Demo scanner", continuous: true }],
		}),
	);
	await page.route("**/api/scans", (route) => {
		mode = route.request().postDataJSON().mode;
		sourceId = route.request().postDataJSON().sourceId;
		return route.fulfill({ status: 202, json: { id } });
	});
	await page.route(`**/api/jobs/${id}`, (route) =>
		route.fulfill({
			json: {
				id,
				state,
				waitingForPaper,
				pageCount,
				crops: {},
			},
		}),
	);
	await page.route(`**/api/jobs/${id}/cancel`, (route) => {
		state = "cancelled";
		return route.fulfill({ json: { id, state: "scanning" } });
	});
	await page.route("**/api/processing/export", async (route) => {
		const { pages } = route.request().postDataJSON();
		expect(pages).toEqual([{ jobId: id, index: 1 }]);
		if (++exportAttempts === 1)
			return route.fulfill({ status: 500, json: { error: "Export failed." } });
		exportStarted.resolve();
		await finishExport.promise;
		return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.7" });
	});
	await page.goto("/#/scan?device=fake&source=flatbed");
	const controls = page.getByRole("region", { name: "Scanner controls" });
	await expect(
		controls.getByRole("button", { name: "Scan", exact: true }),
	).toBeEnabled();
	const feed = controls.getByRole("button", { name: "Scan feed", exact: true });
	await expect(feed).toHaveCount(0);
	await page.goto("/#/scan?device=fake&source=duplex");
	await feed.click();
	await expect(page).toHaveURL(/[?&]scanOnFeed=true(?:&|$)/);
	await expect(controls.getByRole("status")).toHaveText(
		"Waiting for a sheet… 0 captured",
	);
	expect(mode).toBe("continuous");
	expect(sourceId).toBe("duplex");
	const cancel = controls.getByRole("button", {
		name: "Cancel scan feed",
		exact: true,
	});
	const batch = controls.getByRole("button", {
		name: "Scan batch",
		exact: true,
	});
	await expect(batch).toBeDisabled();
	await expect(
		controls.getByRole("button", { name: "Preview", exact: true }),
	).toBeDisabled();
	await expect(
		controls.getByRole("button", { name: "Scan & Export", exact: true }),
	).toBeDisabled();
	await expect(cancel).toHaveClass(/ui-danger/);
	waitingForPaper = false;
	await expect(controls.getByRole("status")).toHaveText("Scanning… 0 captured");
	await expect(controls.locator(".scan-progress svg")).toBeVisible();
	pageCount = 1;
	waitingForPaper = true;
	await expect(controls.getByRole("status")).toHaveText(
		"Waiting for a sheet… 1 captured",
	);
	const pages = page.getByAltText(/Scanned page/);
	await expect(pages).toHaveCount(1);
	const clear = page.getByRole("button", { name: "Clear", exact: true });
	const confirmClear = page.getByRole("button", { name: "Confirm clearing" });
	await clear.click();
	await expect(pages).toHaveCount(1);
	await confirmClear.press("Escape");
	await clear.click();
	await confirmClear.click();
	await expect(pages).toHaveCount(0);
	await page.reload();
	await expect(cancel).toBeEnabled();
	await expect(pages).toHaveCount(0);
	pageCount = 2;
	await expect(pages).toHaveCount(1);
	const downloadAndClear = page
		.locator("#scan-export > header")
		.getByRole("button", {
			name: "Download PDF and Clear",
			exact: true,
		});
	await downloadAndClear.click();
	await confirmClear.click();
	await expect(activityStatus(page)).toHaveText("Export failed.");
	await expect(pages).toHaveCount(1);

	await downloadAndClear.click();
	await confirmClear.click();
	await exportStarted.promise;
	pageCount = 3;
	await expect(pages).toHaveCount(2);
	const download = page.waitForEvent("download");
	finishExport.resolve();
	await download;
	await expect(pages).toHaveCount(1);
	await expect(pages.first()).toHaveAttribute("src", /\/pages\/2/);
	await expect(cancel).toBeEnabled();
	await cancel.click();
	await expect(batch).toBeEnabled();
	await expect(cancel).toHaveCount(0);
	await expect(feed).toBeEnabled();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(1);
	await expect(page).not.toHaveURL(/[?&]scanOnFeed=/);
});

test("a Scan feed link waits for discovery and source options before arming", async ({
	page,
}) => {
	const discover = Promise.withResolvers<void>();
	const loadOptions = Promise.withResolvers<void>();
	const id = "550f27a0-4ec1-4d81-93d6-3ee021d30fa5";
	const requests: {
		mode: string;
		scannerId: string;
		sourceId: string;
		options: Record<string, unknown>;
	}[] = [];
	await page.route("**/api/scanners", async (route) => {
		await discover.promise;
		await route.fulfill({
			json: [{ id: "fake", label: "Demo scanner", continuous: true }],
		});
	});
	await page.route("**/api/scanners/fake/source-options", async (route) => {
		await loadOptions.promise;
		await route.continue();
	});
	await page.route("**/api/scans", (route) => {
		requests.push(route.request().postDataJSON());
		return route.fulfill({ status: 202, json: { id } });
	});
	await page.route(`**/api/jobs/${id}`, (route) =>
		route.fulfill({
			json: {
				id,
				state: "scanning",
				waitingForPaper: true,
				pageCount: 0,
				crops: {},
			},
		}),
	);
	try {
		await page.goto(
			"/#/scan?device=fake&source=duplex&scanOnFeed=true&option.resolution=600&autostart=true",
		);
		const controls = page.getByRole("region", { name: "Scanner controls" });
		await expect(controls.getByRole("status")).toHaveText("Finding scanners…");
		expect(requests).toHaveLength(0);
		discover.resolve();
		await expect(controls.getByRole("status")).toHaveText(
			"Reading scanner capabilities…",
		);
		expect(requests).toHaveLength(0);
		loadOptions.resolve();
		await expect(controls.getByRole("status")).toHaveText(
			"Waiting for a sheet… 0 captured",
		);
		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatchObject({
			mode: "continuous",
			scannerId: "fake",
			sourceId: "duplex",
			options: { resolution: "600" },
		});
		await expect(
			controls.getByRole("button", { name: "Scan batch" }),
		).toBeDisabled();
		await expect(page).not.toHaveURL(/[?&]autostart=/);
	} finally {
		discover.resolve();
		loadOptions.resolve();
	}
});

test("saved PDFs render with PDF.js and keep a separate download", async ({
	page,
	isMobile,
}) => {
	await page.goto("/");
	await page
		.getByLabel("Import documents")
		.setInputFiles("tests/fixtures/two-pages.pdf");
	await expect(activityStatus(page)).toHaveText("Imported 2 pages.");
	await openExport(page);
	await page.getByLabel("Export destination").selectOption("library");
	await page.getByLabel("Export filename").fill("Native viewer test");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Save to files", exact: true })
		.click();
	await expect(activityStatus(page)).toHaveText("Export saved to files.");
	await openView(page, "Library");
	const file = page
		.getByRole("button", { name: "Native viewer test.pdf", exact: true })
		.first();
	await page.route(/\/api\/library\/[^/?]+\?view=inline$/, async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			headers: { ...response.headers(), "content-disposition": "attachment" },
		});
	});
	const unexpectedDownloads: string[] = [];
	page.on("download", (download) =>
		unexpectedDownloads.push(download.suggestedFilename()),
	);
	await file.click();
	const openPdf = page.getByRole("link", { name: "Open in browser (new tab)" });
	await expect(openPdf).toHaveAttribute("target", "_blank");
	const inlineUrl = await openPdf.getAttribute("href");
	if (!inlineUrl) throw new Error("Missing inline PDF URL");
	const inline = await page.request.get(inlineUrl);
	expect(inline.headers()["content-type"]).toBe("application/pdf");
	expect(inline.headers()["content-disposition"]).toMatch(/^inline;/);
	const download = page.getByRole("link", {
		name: "Download saved file",
		exact: true,
	});
	const downloadUrl = await download.getAttribute("href");
	if (!downloadUrl) throw new Error("Missing PDF download URL");
	expect(
		(await page.request.get(downloadUrl)).headers()["content-disposition"],
	).toMatch(/^attachment;/);
	const pdf = page.getByRole("region", {
		name: "Preview of Native viewer test.pdf",
	});
	const firstPage = pdf.locator('[data-page-number="1"] canvas').first();
	await expect(firstPage).toBeVisible();
	await expect(pdf.locator("iframe")).toHaveCount(0);
	const pageNumber = page.getByRole("textbox", { name: "PDF page number" });
	await expect(pageNumber).toHaveValue("1");
	const zoom = page.getByLabel("PDF zoom");
	const fit = await zoom.textContent();
	await page.getByRole("button", { name: "Zoom in", exact: true }).click();
	await expect(zoom).not.toHaveText(fit ?? "");
	await page.getByRole("button", { name: "Fit width", exact: true }).click();
	await expect(zoom).toHaveText(fit ?? "");
	await pageNumber.fill("2");
	await pageNumber.press("Enter");
	await expect(pageNumber).toHaveValue("2");
	await expect(
		pdf.locator('[data-page-number="2"] canvas').first(),
	).toBeVisible();
	expect(unexpectedDownloads).toEqual([]);
	if (isMobile) {
		await page.getByRole("button", { name: "Back to files" }).click();
		await expect(
			page.getByRole("button", {
				name: "Rename Native viewer test.pdf",
				exact: true,
			}),
		).toBeFocused();
	}
	await page.route(/\/api\/library\/[^/?]+\?view=inline$/, (route) =>
		route.fulfill({ status: 500, body: "Preview failed" }),
	);
	await page.reload();
	await expect(
		page.getByAltText("First page of Native viewer test.pdf"),
	).toBeVisible();
	await expect(openPdf).toBeVisible();
	await expect(download).toBeVisible();
});

test("pane links survive reload and browser history without discarding edits accidentally", async ({
	page,
}) => {
	const projectsRequest = page.waitForRequest("**/api/workbenches");
	await page.goto("/#/library/projects");
	await projectsRequest;
	const projects = page.getByRole("button", {
		name: "Scan projects",
		exact: true,
	});
	const files = page.getByRole("button", { name: "Saved files", exact: true });
	await expect(projects).toHaveAttribute("aria-current", "page");
	await page.reload();
	await expect(projects).toHaveAttribute("aria-current", "page");

	await files.click();
	await expect(page).toHaveURL(/#\/library\/files$/);
	await openView(page, "Scan tab");
	await expect(page).toHaveURL(/#\/scan(?:\?|$)/);
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await page.getByRole("button", { name: "Rotate right" }).click();
	await expect(page.getByRole("button", { name: "Save edits" })).toBeEnabled();

	page.once("dialog", (dialog) => dialog.dismiss());
	await page.goBack();
	await expect(page).toHaveURL(/#\/scan(?:\?|$)/);
	await expect(page.getByLabel("Angle (degrees)")).toHaveValue("90");

	page.once("dialog", (dialog) => dialog.accept());
	await page.goBack();
	await expect(files).toHaveAttribute("aria-current", "page");
	await page.goBack();
	await expect(projects).toHaveAttribute("aria-current", "page");
	await page.goForward();
	await expect(files).toHaveAttribute("aria-current", "page");
	await page.goForward();
	await expect(page.getByLabel("Angle (degrees)")).toHaveValue("0");

	await page.goto("/#/library");
	await expect(page).toHaveURL(/#\/library\/files$/);
	await expect(files).toHaveAttribute("aria-current", "page");
});

test("document actions dismiss outside the menu and restore focus on Escape", async ({
	page,
	isMobile,
}) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	const trigger = page.getByLabel("Document actions", { exact: true });
	const action = page.getByRole("button", {
		name: "Save as project",
		exact: true,
	});
	const outside = page.getByRole("heading", { name: "Pages", exact: true });

	await trigger.click();
	await expect(action).toBeVisible();
	if (isMobile) await outside.tap();
	else await outside.click();
	await expect(action).toBeHidden();

	await trigger.press("Enter");
	await expect(action).toBeVisible();
	await action.focus();
	await page.keyboard.press("Escape");
	await expect(action).toBeHidden();
	await expect(trigger).toBeFocused();

	await trigger.click();
	await page.getByRole("button", { name: "Export", exact: true }).click();
	await expect(action).toBeHidden();
	const exported = page.getByRole("region", { name: "Export", exact: true });
	await expect(exported).toBeVisible();
	await expect(exported.getByRole("heading", { name: "Export" })).toBeFocused();
});

test("reselecting Scan uses the browser preference across scan links", async ({
	page,
}) => {
	await page.goto("/#/scan?device=fake&source=flatbed&scanOnTab=true");
	const scan = page.getByRole("button", { name: "Scan", exact: true });
	await expect(scan).toBeEnabled();
	const tab = page.getByRole("button", { name: "Scan tab", exact: true });
	const preference = page.getByRole("checkbox", {
		name: "Scan on Tab clicks",
	});
	const settings = page.getByRole("button", { name: "Settings", exact: true });
	await settings.click();
	await expect(preference).not.toBeChecked();
	await expect(page).not.toHaveURL(/scanOnTab=/);
	await page.keyboard.press("Escape");
	await tab.click();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(0);
	await settings.click();
	await preference.check();
	await expect(page).not.toHaveURL(/scanOnTab=/);
	await page.keyboard.press("Escape");
	await openView(page, "Library");
	await expect(scan).toBeHidden();
	await tab.click();
	await expect(scan).toBeVisible();
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(0);
	await tab.click();
	await expect(page.getByAltText("Scanned page 1")).toBeVisible();
	await page.reload();
	await settings.click();
	await expect(preference).toBeChecked();
	await page.keyboard.press("Escape");
	await page.goto("/#/scan?device=fake&source=duplex&scanOnTab=false");
	await settings.click();
	await expect(preference).toBeChecked();
	await expect(page).not.toHaveURL(/scanOnTab=/);
	await preference.uncheck();
	await page.reload();
	await settings.click();
	await expect(preference).not.toBeChecked();
});

test("scanner discovery can be retried after a network failure", async ({
	page,
	isMobile,
}) => {
	await page.route("**/api/scanners", (route) => route.abort(), { times: 1 });
	await page.goto("/");
	const controls = page.getByRole("region", { name: "Scanner controls" });
	const scannerStatus = controls.getByRole("status");
	const refresh = controls.getByRole("button", { name: "Refresh scanners" });
	await expect(scannerStatus).toHaveText("Could not load scanners");
	await refresh.click();
	await expect(page.getByRole("combobox", { name: /Scanner/ })).toHaveValue(
		"fake",
	);
	await expect(
		page.getByRole("button", { name: "Preview", exact: true }),
	).toBeEnabled();
	await expect(scannerStatus).toBeEmpty();

	const anchor = isMobile
		? controls
		: page.getByRole("region", { name: "Preview" });
	const before = await anchor.boundingBox();
	expect(before).not.toBeNull();
	const paused = Promise.withResolvers<void>();
	const respond = Promise.withResolvers<void>();
	const respondWithCapabilities = Promise.withResolvers<void>();
	await page.route(
		(url) => url.pathname === "/api/scanners/fake/source-options",
		async (route) => {
			await respondWithCapabilities.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	await page.route(
		"**/api/scanners",
		async (route) => {
			paused.resolve();
			await respond.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	try {
		await refresh.click();
		await paused.promise;
		await expect(scannerStatus).toHaveText("Finding scanners…");
		await expect(activityStatus(page)).toHaveText("Could not load scanners");
		expect((await anchor.boundingBox())?.y).toBe(before?.y);
		respond.resolve();
		await expect(scannerStatus).toHaveText("Reading scanner capabilities…");
		await expect(controls.locator(".device-loading")).toBeVisible();
		await expect(
			controls.getByRole("combobox", { name: "Scanner", exact: true }),
		).toBeDisabled();
	} finally {
		respond.resolve();
		respondWithCapabilities.resolve();
	}
	await expect(scannerStatus).toBeEmpty();
	await expect(controls.locator(".device-loading")).toHaveCount(0);

	const repeatRequests: string[] = [];
	await page.route(
		(url) =>
			/\/api\/scanners\/fake\/(capabilities|source-options)$/.test(
				url.pathname,
			),
		(route) => {
			repeatRequests.push(route.request().url());
			return route.abort();
		},
	);
	await openAdvanced(page);
	const source = controls.getByLabel("Source");
	await source.selectOption("flatbed");
	await expect(
		controls.getByRole("button", { name: "Scan", exact: true }),
	).toBeEnabled();
	await source.selectOption("duplex");
	await expect(
		controls.getByRole("button", { name: "Scan batch", exact: true }),
	).toBeEnabled();
	expect(repeatRequests).toEqual([]);
});

test("full-area preview uses source bounds without replacing the selected area", async ({
	page,
	isMobile,
}) => {
	await page.goto("/");
	await openAdvanced(page);
	if (isMobile) await page.locator("details.scan-area > summary").click();
	await page.getByLabel("Width (mm)").fill("100");
	const pending = page.waitForRequest(
		(request) =>
			new URL(request.url()).pathname === "/api/scans" &&
			request.method() === "POST",
	);
	await page.getByRole("button", { name: "Preview full" }).click();
	expect((await pending).postDataJSON().options).toMatchObject({
		"-l": 0,
		"-t": 0,
		"-x": 216,
		"-y": 297,
	});
	await expect(page.getByAltText("Scanner preview")).toBeVisible();
	await expect(page.getByLabel("Width (mm)")).toHaveValue("100");
	await page.getByRole("button", { name: "Select scan area" }).click();
	await expect(page.locator("cropper-selection")).toBeVisible();
	await page.getByRole("button", { name: "Apply scan area" }).click();
	await expect(activityStatus(page)).toHaveText(
		"Scan area fitted to the preview.",
	);
	await expect(page.getByAltText("Scanner preview")).toBeVisible();
	const fitted = Number(await page.getByLabel("Width (mm)").inputValue());
	expect(fitted).toBeGreaterThan(0);
	expect(fitted).toBeLessThan(216);
	await page.getByRole("button", { name: "Rotate preview right" }).click();
	await expect(page.getByAltText("Scanner preview")).toHaveAttribute(
		"src",
		/^blob:/,
	);
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(page.getByAltText("Scanned page 1")).toHaveAttribute(
		"src",
		/^blob:/,
	);
	await page.getByRole("button", { name: "Edit page 1", exact: true }).click();
	await expect(page.getByLabel("Angle (degrees)")).toHaveValue("90");
});

test("busy and unavailable scanners show different recovery guidance", async ({
	page,
	isMobile,
}) => {
	await page.goto("/");
	const scan = page.getByRole("button", { name: "Scan", exact: true });
	const scannerStatus = page
		.getByRole("region", { name: "Scanner controls" })
		.getByRole("status");
	const activity = page.getByRole("complementary", { name: "Activity log" });
	const disclosure = activity.locator("details");
	await expect(disclosure).toHaveJSProperty("open", !isMobile);
	await scan.click();
	await expect(activityStatus(page)).toHaveText("Captured 1 pages.");
	await expect(disclosure).toHaveJSProperty("open", !isMobile);
	for (const [status, message] of [
		[409, "Scanner is busy. Wait for the current scan to finish."],
		[503, "Scanner backend is unavailable. Try refreshing scanners."],
		[400, "Scan area exceeds this source’s dimensions."],
	] as const) {
		if ((await disclosure.getAttribute("open")) !== null)
			await disclosure.locator("summary").click();
		await expect(disclosure).toHaveJSProperty("open", false);
		await page.route(
			"**/api/scans",
			(route) =>
				route.fulfill({
					status,
					json: status === 400 ? { error: message } : {},
				}),
			{ times: 1 },
		);
		await scan.click();
		await expect(scannerStatus).toHaveText(message);
		await expect(disclosure).toHaveJSProperty("open", true);
		await expect(disclosure.getByText(message, { exact: true })).toBeVisible();
	}
	await expect(
		disclosure.getByText("Captured 1 pages.", { exact: true }),
	).toBeVisible();
	const setup = page.getByRole("button", { name: "Scanner setup" });
	if (await setup.isVisible()) await setup.click();
	await expect(
		page.getByRole("button", { name: "Refresh scanners" }),
	).toBeEnabled();
});

test("the thumbnail strip previews a pointer drop and keeps the selected page active", async ({
	page,
}) => {
	await page.goto("/");
	await page
		.getByLabel("Import documents")
		.setInputFiles("tests/fixtures/two-pages.pdf");
	await expect(activityStatus(page)).toHaveText("Imported 2 pages.");
	const first = page.getByAltText("Scanned page 1");
	const second = page.getByAltText("Scanned page 2");
	const firstSource = await first.getAttribute("src");
	const secondSource = await second.getAttribute("src");
	const grip = page.getByRole("button", {
		name: "Reorder page 1",
		exact: true,
	});
	await grip.scrollIntoViewIfNeeded();
	const from = await grip.boundingBox();
	const to = await second.boundingBox();
	if (!from || !to || !firstSource || !secondSource)
		throw new Error("Missing thumbnails or drag handle");
	const y = from.y + from.height / 2;
	await page.mouse.move(from.x + from.width / 2, y);
	await page.mouse.down();
	await page.mouse.move(to.x + to.width / 2, y, { steps: 12 });
	await expect(page.locator("[data-drop-target]")).toHaveCount(1);
	await expect(first).toHaveAttribute("src", firstSource);
	await page.mouse.up();
	await expect(first).toHaveAttribute("src", secondSource);
	await expect(second).toHaveAttribute("src", firstSource);
	await expect(
		page.getByRole("button", { name: "Edit page 2", exact: true }),
	).toHaveAttribute("aria-pressed", "true");
	// The pointer sensor suppresses clicks briefly after a drop.
	await expect(async () => {
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		await expect(first).toHaveAttribute("src", firstSource, { timeout: 250 });
	}).toPass({ timeout: 3000 });
});

test("advanced scanner controls stay visible at desktop widths", async ({
	page,
	isMobile,
}) => {
	test.skip(isMobile, "The phone viewport uses a disclosure.");
	await page.setViewportSize({ width: 959, height: 900 });
	await page.goto("/");
	const advanced = page.getByRole("button", {
		name: "Advanced scanner controls",
	});
	const crop = page.getByLabel("Crop during scan");
	await expect(advanced).toHaveAttribute("aria-expanded", "false");
	await expect(crop).toBeHidden();

	await page.setViewportSize({ width: 960, height: 900 });
	await expect(advanced).toBeHidden();
	await expect(
		page.getByRole("heading", { name: "Advanced scanner controls" }),
	).toBeVisible();
	await expect(page.getByRole("region", { name: "Scan area" })).toBeVisible();
	await expect(
		page.getByRole("region", { name: "Active scans" }),
	).toBeVisible();
	await expect(
		page.locator("details.scan-area, details.active-scans"),
	).toHaveCount(0);
	await crop.selectOption("2");

	await page.setViewportSize({ width: 959, height: 900 });
	await expect(crop).toBeHidden();
	await advanced.press("Enter");
	await expect(crop).toHaveValue("2");
});

test("phone keeps advanced scanner controls next to capture and shows the preview below", async ({
	page,
	isMobile,
}) => {
	test.skip(!isMobile, "Desktop shows settings and preview side by side.");
	await page.goto("/");
	await page.getByRole("button", { name: "Preview", exact: true }).click();
	const preview = page.getByAltText("Scanner preview");
	await expect(preview).toBeInViewport({ ratio: 0.5 });
	const image = await preview.boundingBox();
	const advanced = await page
		.getByRole("button", { name: "Advanced scanner controls" })
		.boundingBox();
	expect(
		image && advanced && advanced.y + advanced.height < image.y,
	).toBeTruthy();
});

test("captured pages replace the preview in the Scan pane and keep edits across switches", async ({
	page,
}) => {
	await page.goto("/");
	const navigation = page.getByRole("navigation", {
		name: "Scanner navigation",
	});
	const pane = page.locator("section[aria-labelledby='scan-stage-title']");
	await expect(
		navigation.getByRole("button", { name: "Processing", exact: true }),
	).toBeVisible();
	await page.getByRole("button", { name: "Preview", exact: true }).click();
	await expect(pane.getByAltText("Scanner preview")).toBeVisible();
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(pane.getByRole("heading", { name: "Pages" })).toBeVisible();
	await expect(pane.getByRole("region", { name: "Page editor" })).toBeVisible();
	await expect(
		pane
			.getByRole("button", { name: "Import", exact: true })
			.locator(".lucide-folder-open"),
	).toBeVisible();
	await expect(pane.getByText("Organize pages", { exact: true })).toHaveCount(
		0,
	);
	await pane.getByRole("button", { name: "Rotate right" }).click();
	await page.getByRole("button", { name: "Show preview" }).click();
	await expect(page.getByRole("combobox", { name: "Source" })).toBeVisible();
	await expect(pane.getByAltText("Scanner preview")).toBeVisible();
	await expect(pane.getByRole("region", { name: "Page editor" })).toBeHidden();
	await pane.getByRole("button", { name: /Show pages/ }).click();
	await expect(pane.getByLabel("Angle (degrees)")).toHaveValue("90");
	await expect(pane.getByRole("button", { name: "Save edits" })).toBeEnabled();

	let holdProgress = true;
	await page.route(
		"**/api/scans",
		async (route) => {
			const response = await route.fetch();
			const { id } = await response.json();
			await page.route(`**/api/jobs/${id}`, (progress) =>
				holdProgress
					? progress.fulfill({
							json: { id, state: "scanning", pageCount: 0, crops: {} },
						})
					: progress.continue(),
			);
			await route.fulfill({ response });
		},
		{ times: 1 },
	);
	try {
		await page.getByRole("button", { name: "Scan", exact: true }).click();
		await expect(
			page.getByRole("button", { name: "Cancel", exact: true }),
		).toBeEnabled();
		await expect(
			pane.getByRole("region", { name: "Page editor" }),
		).toBeVisible();
		await expect(pane.getByLabel("Angle (degrees)")).toHaveValue("90");
	} finally {
		holdProgress = false;
	}
	await expect(pane.getByAltText(/Scanned page/)).toHaveCount(2);
	await expect(pane.getByRole("button", { name: "Save edits" })).toBeEnabled();
});

test("page actions and editing tools align across layout widths", async ({
	page,
	isMobile,
}) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	const editor = page.getByRole("region", { name: "Page editor" });
	const tools = editor
		.getByRole("group", { name: "Page tools" })
		.getByRole("button");
	await expect(tools).toHaveCount(3);

	for (const width of isMobile ? [390, 320] : [1280, 740]) {
		await page.setViewportSize({ width, height: 820 });
		const bar = page.locator(".document-bar");
		await expect
			.poll(() =>
				bar.evaluate((toolbar) => {
					const remove = toolbar
						.querySelector(".delete-page")
						?.getBoundingClientRect();
					const clear = toolbar
						.querySelector(".clear-pages")
						?.getBoundingClientRect();
					const importFile = toolbar
						.querySelector('[aria-label="Import"]')
						?.getBoundingClientRect();
					const exportFile = toolbar
						.querySelector('[aria-label="Export"]')
						?.getBoundingClientRect();
					if (!remove || !clear || !importFile || !exportFile) return;
					return {
						deleteOffset: remove.y - importFile.y,
						clearOffset: clear.y - importFile.y,
						exportOffset: exportFile.y - importFile.y,
						clearBetween: remove.x < clear.x && clear.x < importFile.x,
					};
				}),
			)
			.toEqual({
				deleteOffset: 0,
				clearOffset: 0,
				exportOffset: 0,
				clearBetween: true,
			});

		const menu = bar.getByLabel("Document actions");
		await menu.click();
		const barBox = await bar.boundingBox();
		const menuBox = await bar.locator(".page-menu").boundingBox();
		if (!barBox || !menuBox) throw new Error("Missing page menu");
		expect(menuBox.x + menuBox.width / 2).toBeCloseTo(
			barBox.x + barBox.width / 2,
			1,
		);
		await page.keyboard.press("Escape");

		const tile = page.getByRole("button", { name: "Edit page 1" });
		const tileBox = await tile.boundingBox();
		const numberBox = await tile.getByText("1", { exact: true }).boundingBox();
		if (!tileBox || !numberBox) throw new Error("Missing page controls");
		expect(numberBox.x + numberBox.width / 2).toBeCloseTo(
			tileBox.x + tileBox.width / 2,
			1,
		);

		const geometry = await tools.evaluateAll((buttons) =>
			buttons.map((button) => {
				const frame = button.getBoundingClientRect();
				const range = document.createRange();
				range.selectNodeContents(button);
				const content = range.getBoundingClientRect();
				const label = button.querySelector("span");
				if (!label) throw new Error("Missing editor tool label");
				range.selectNodeContents(label);
				return {
					padding: Math.min(
						content.left - frame.left,
						frame.right - content.right,
						content.top - frame.top,
						frame.bottom - content.bottom,
					),
					lines: range.getClientRects().length,
				};
			}),
		);
		expect(
			Math.min(...geometry.map(({ padding }) => padding)),
			`tool padding at ${width}px`,
		).toBeGreaterThanOrEqual(5);
		expect(
			geometry.map(({ lines }) => lines),
			`tool labels at ${width}px`,
		).toEqual([1, 1, 1]);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(width);
	}
});

test("the editor preview zooms, pans and resizes independently of page edits", async ({
	page,
}) => {
	await page.goto("/#/scan?device=fake&source=flatbed");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(
		page.getByAltText("Page preview", { exact: true }),
	).toBeVisible();
	const viewport = page.getByRole("region", { name: "Page preview viewport" });
	const initialHeight = await viewport.evaluate(
		(element) => element.offsetHeight,
	);
	const zoom = page.getByLabel("Preview zoom");
	await expect(zoom).toHaveText("100%");
	await page.getByRole("button", { name: "Zoom in", exact: true }).click();
	await expect(zoom).toHaveText("125%");
	await viewport.evaluate((view) => view.scrollIntoView({ block: "center" }));
	const view = await viewport.boundingBox();
	if (!view) throw new Error("Missing editor viewport");
	const beforePan = await viewport.evaluate((element) => element.scrollTop);
	await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
	await page.mouse.down();
	await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2 - 20);
	await page.mouse.up();
	expect(
		await viewport.evaluate((element) => element.scrollTop),
	).toBeGreaterThan(beforePan);
	await page.getByRole("button", { name: "Fit page" }).click();
	await expect(zoom).toHaveText("100%");
	expect(await viewport.evaluate((element) => element.scrollTop)).toBe(0);

	const grip = page.getByRole("slider", { name: "Resize preview" });
	await grip.evaluate((element) => element.scrollIntoView({ block: "center" }));
	const handle = await grip.boundingBox();
	if (!handle) throw new Error("Missing preview resize grip");
	const x = handle.x + handle.width / 2;
	const y = handle.y + handle.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x, y + 48, { steps: 4 });
	await page.mouse.up();
	await expect
		.poll(() => viewport.evaluate((element) => element.offsetHeight))
		.toBe(initialHeight + 48);
	await grip.press("ArrowUp");
	await expect
		.poll(() => viewport.evaluate((element) => element.offsetHeight))
		.toBe(initialHeight + 72);
	await grip.press("Enter");
	await expect
		.poll(() => viewport.evaluate((element) => element.offsetHeight))
		.toBe(initialHeight);
	await expect(
		page.getByRole("button", { name: "Save edits", exact: true }),
	).toBeDisabled();

	await page.getByRole("button", { name: "Crop", exact: true }).click();
	const raster = viewport.locator("cropper-image");
	const selection = viewport.locator("cropper-selection");
	const corner = selection.locator('cropper-handle[action="se-resize"]');
	await corner.scrollIntoViewIfNeeded();
	const bounds = await corner.boundingBox();
	if (!bounds) throw new Error("Missing crop handle");
	const cx = bounds.x + bounds.width / 2;
	const cy = bounds.y + bounds.height / 2;
	await page.mouse.move(cx, cy);
	await page.mouse.down();
	await page.mouse.move(cx - 28, cy - 36, { steps: 4 });
	await page.mouse.up();
	async function cropRatio() {
		const image = await raster.boundingBox();
		const crop = await selection.boundingBox();
		if (!image || !crop) throw new Error("Missing crop bounds");
		return {
			width: crop.width / image.width,
			height: crop.height / image.height,
		};
	}
	const crop = await cropRatio();
	expect(crop.width).toBeLessThan(0.99);
	expect(crop.height).toBeLessThan(0.99);
	await page.getByRole("button", { name: "Zoom in", exact: true }).click();
	await expect
		.poll(async () => (await cropRatio()).width)
		.toBeCloseTo(crop.width, 2);
	await expect
		.poll(async () => (await cropRatio()).height)
		.toBeCloseTo(crop.height, 2);
	await page.getByRole("button", { name: "Pan preview", exact: true }).click();
	await expect(viewport).toHaveAttribute("data-pan", "true");
	await page.getByRole("button", { name: "Pan preview", exact: true }).click();
	await page.getByRole("button", { name: "Apply crop", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "Save edits", exact: true }),
	).toBeEnabled();
});

test("dragging the rotation handle updates the page and saves the angle", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	const preview = page.getByAltText("Page preview");
	const handle = page.getByRole("slider", { name: "Drag to rotate" });
	await handle.scrollIntoViewIfNeeded();
	await expect
		.poll(() =>
			preview.evaluate((image: HTMLImageElement) => image.naturalWidth),
		)
		.toBeGreaterThan(0);

	const knob = await handle.boundingBox();
	const canvas = await preview.boundingBox();
	if (!knob || !canvas) throw new Error("Missing rotation controls");
	const start = { x: knob.x + knob.width / 2, y: knob.y + knob.height / 2 };
	const center = {
		x: canvas.x + canvas.width / 2,
		y: canvas.y + canvas.height / 2,
	};
	const end = { x: center.x + center.y - start.y, y: center.y };
	const renders: number[] = [];
	page.on("request", (request) => {
		if (new URL(request.url()).pathname.endsWith("/edit"))
			renders.push(request.postDataJSON().angle);
	});

	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(end.x, end.y, { steps: 6 });
	await expect
		.poll(async () =>
			Math.round(Number(await handle.getAttribute("aria-valuenow"))),
		)
		.toBe(90);
	const draggedAngle = await handle.getAttribute("aria-valuenow");
	if (!draggedAngle) throw new Error("Missing drag angle");
	expect(renders).toEqual([]);
	await page.mouse.up();

	const angle = page.getByLabel("Angle (degrees)");
	await expect(angle).toHaveValue(draggedAngle);
	await expect.poll(() => renders).toEqual([Number(draggedAngle)]);
	const save = page.getByRole("button", { name: "Save edits", exact: true });
	await save.click();
	await expect(save).toBeDisabled();
	await expect(angle).toHaveValue(draggedAngle);
	await page.reload();
	await expect(angle).toHaveValue(draggedAngle);
});

test("four-corner crop saves and exports the straightened page", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await page.getByRole("button", { name: "Crop", exact: true }).click();
	await page
		.getByRole("button", { name: "Perspective crop", exact: true })
		.click();
	const topLeft = page.getByRole("button", { name: "Top left corner" });
	await topLeft.scrollIntoViewIfNeeded();
	const photo = page.getByAltText("Page to crop", { exact: true });
	await expect
		.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
		.toBe(120);
	for (const [label, dx, dy] of [
		["Top left corner", 0.2, 0.12],
		["Bottom right corner", -0.22, -0.12],
	] as const) {
		const corner = page.getByRole("button", { name: label });
		await corner.scrollIntoViewIfNeeded();
		const handle = await corner.boundingBox();
		const frame = await photo.boundingBox();
		if (!handle || !frame) throw new Error("Missing perspective crop bounds");
		const x = handle.x + handle.width / 2;
		const y = handle.y + handle.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + frame.width * dx, y + frame.height * dy, {
			steps: 4,
		});
		await page.mouse.up();
	}
	await page.getByRole("button", { name: "Apply perspective crop" }).click();
	await expect(page.getByText("Perspective crop applied.")).toBeVisible();
	const save = page.getByRole("button", { name: "Save edits", exact: true });
	await save.click();
	await expect(save).toBeDisabled();
	await page.reload();

	const preview = page.getByAltText("Page preview", { exact: true });
	await expect
		.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth))
		.toBeLessThan(110);
	const width = await preview.evaluate(
		(img: HTMLImageElement) => img.naturalWidth,
	);
	expect(width).toBeGreaterThan(90);
	await page.once("dialog", async (dialog) => {
		expect(dialog.message()).toMatch(/removes the current crop/);
		await dialog.dismiss();
	});
	await page.getByRole("button", { name: "Rotate right" }).click();
	await expect(page.getByLabel("Angle (degrees)")).toHaveValue("0");
	await expect
		.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth))
		.toBe(width);

	await openExport(page);
	const exported = page.waitForEvent("download");
	await page.getByLabel("Output format").selectOption("png");
	await page
		.locator("#scan-export > footer")
		.getByRole("button", { name: "Download images", exact: true })
		.click();
	expect((await readFile(await (await exported).path())).readUInt32BE(16)).toBe(
		width,
	);
});

test("export guides users to save edits and Library retries a failed load", async ({
	page,
	isMobile,
}) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(
		page.getByAltText("Page preview", { exact: true }),
	).toBeVisible();
	if (isMobile) {
		const setup = page.getByRole("button", { name: "Scanner setup" });
		await expect(page.getByLabel("Source")).toBeHidden();
		await setup.click();
		await expect(page.getByLabel("Source")).toBeVisible();
		await setup.click();
		await expect(page.getByLabel("Source")).toBeHidden();
	}

	const rendering = Promise.withResolvers<void>();
	const releasePreview = Promise.withResolvers<void>();
	await page.route("**/api/jobs/*/pages/*/edit", async (route) => {
		if (route.request().postDataJSON().angle === 90) {
			rendering.resolve();
			await releasePreview.promise;
		}
		await route.continue();
	});
	const save = page.getByRole("button", { name: "Save edits", exact: true });
	try {
		await page.getByRole("button", { name: "Rotate right" }).click();
		await rendering.promise;
		await expect(save).toBeDisabled();
		await openExport(page);
		await expect(activityStatus(page)).toHaveText(
			"Save page edits before exporting.",
		);
		await expect(save).toBeFocused();
		await save.press("Enter");
		await expect(
			page.getByRole("button", { name: "Discard edits" }),
		).toBeVisible();
	} finally {
		releasePreview.resolve();
	}
	await expect(save).toBeEnabled();
	await expect(save).toBeFocused();
	await save.press("Enter");
	await expect(save).toBeDisabled();

	await page.route("**/api/library", (route) => route.abort(), { times: 1 });
	await openView(page, "Library");
	await expect(page.getByRole("alert")).toHaveText(
		"Could not load saved files.",
	);
	await page.getByRole("button", { name: "Retry loading saved files" }).click();
	await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a scan link restores capture settings and a workflow override on a fresh browser", async ({
	page,
	request,
}) => {
	const saved = await request.post("/api/processing/workflows", {
		data: {
			name: "Deep link OCR",
			pipeline: {
				format: "png",
				options: {},
				steps: [{ id: "ocr-pdf", settings: { language: "eng" } }],
				destination: { id: "download", settings: {} },
			},
		},
	});
	expect(saved.ok()).toBe(true);
	const { id } = await saved.json();
	try {
		const query = new URLSearchParams({
			device: "fake",
			source: "duplex",
			"option.resolution": "600",
			"option.deskew": "true",
			"option.-x": "105",
			crop: "2",
			angle: "90",
			workflow: id,
			"step.1.language": JSON.stringify("deu"),
			filename: "Receipts",
		});
		let captures = 0;
		const isScan = (request: Request) =>
			new URL(request.url()).pathname === "/api/scans" &&
			request.method() === "POST";
		page.on("request", (request) => {
			if (isScan(request)) captures += 1;
		});
		await page.goto(`/#/scan?${query}`);
		const exportPanel = page.getByRole("region", {
			name: "Export",
			exact: true,
		});
		const workflow = exportPanel.getByRole("combobox", {
			name: "Workflow",
			exact: true,
		});
		const language = exportPanel.getByRole("textbox", {
			name: /^OCR language/,
		});
		await expect(workflow).toHaveValue(id);
		await expect(language).toHaveValue("deu");
		await expect(exportPanel.getByLabel("Export filename")).toHaveValue(
			"Receipts",
		);
		await language.fill("eng+deu");
		const current = () =>
			new URLSearchParams(new URL(page.url()).hash.split("?")[1]);
		expect(current().get("workflow")).toBe(id);
		await expect.poll(() => current().get("step.1.language")).toBe('"eng+deu"');

		await exportPanel.getByLabel("Add processing step").selectOption("zip");
		expect(current().has("workflow")).toBe(false);
		expect(current().getAll("step")).toEqual(["ocr-pdf", "zip"]);
		const link = page.url();
		await page.reload();
		await expect(page).toHaveURL(link);
		await expect(language).toHaveValue("eng+deu");
		await expect(
			exportPanel.getByRole("combobox", { name: "Step 2", exact: true }),
		).toHaveValue("zip");

		expect(captures).toBe(0);
		const scans = page.waitForRequest(isScan);
		await page.getByRole("button", { name: "Scan batch", exact: true }).click();
		expect((await scans).postDataJSON()).toMatchObject({
			scannerId: "fake",
			sourceId: "duplex",
			mode: "batch",
			autoCropPasses: 2,
			orientation: { angle: 90, mirror: false, flip: false },
			options: { resolution: "600", deskew: true, "-x": 105 },
		});
		await expect(page.getByAltText("Scanned page 1")).toBeVisible();
	} finally {
		await request.delete(`/api/processing/workflows/${id}`);
	}
});

test("autostart captures with the linked settings once and consumes the trigger", async ({
	page,
}) => {
	const captures: Request[] = [];
	page.on("request", (request) => {
		if (
			request.method() === "POST" &&
			new URL(request.url()).pathname === "/api/scans"
		)
			captures.push(request);
	});
	await page.goto(
		"/#/scan?autostart=true&device=fake&source=duplex&option.resolution=600",
	);
	await expect.poll(() => captures.length).toBe(1);
	expect(captures[0].postDataJSON()).toMatchObject({
		scannerId: "fake",
		sourceId: "duplex",
		mode: "batch",
		options: { resolution: "600" },
	});
	await expect(page).not.toHaveURL(/autostart/);
	await expect
		.poll(() =>
			page.evaluate(() =>
				Boolean(sessionStorage.getItem("scanservts.active-scan")),
			),
		)
		.toBe(true);
	await page.reload();
	await expect(page.getByAltText("Scanned page 1")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Scan batch", exact: true }),
	).toBeEnabled();
	expect(captures).toHaveLength(1);
});

test("Scan & Export requires a workflow and exports only the new capture", async ({
	page,
}) => {
	const captures: Request[] = [];
	const exports: Request[] = [];
	page.on("request", (request) => {
		if (request.method() !== "POST") return;
		const path = new URL(request.url()).pathname;
		if (path === "/api/scans") captures.push(request);
		if (path === "/api/processing/export") exports.push(request);
	});

	await page.goto("/#/scan?device=fake&source=flatbed&autostartexport=true");
	const combined = page.getByRole("button", {
		name: "Scan & Export",
		exact: true,
	});
	await expect(combined).toBeDisabled();
	await expect(activityStatus(page)).toHaveText(
		"Choose a valid export workflow before starting Scan & Export.",
	);
	expect(captures).toHaveLength(0);

	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(page.getByAltText("Scanned page 1")).toBeVisible();
	const previous = await captures[0].response();
	if (!previous) throw new Error("Missing first scan response");
	const { id: previousId } = await previous.json();
	await page.getByLabel("Export destination").selectOption("library");
	await expect(combined).toBeEnabled();
	await combined.click();
	await expect(activityStatus(page)).toHaveText("Export saved to files.");
	expect(exports).toHaveLength(1);
	const manual = exports[0].postDataJSON();
	expect(manual.pages).toHaveLength(1);
	expect(manual.pages[0].jobId).not.toBe(previousId);
	expect(manual.pipeline.destination.id).toBe("library");

	await page.goto(
		"/#/scan?device=fake&source=duplex&format=pdf&destination=library&filename=NFC&autostart=true&autostartexport=true",
	);
	await expect.poll(() => captures.length).toBe(3);
	await expect(page).not.toHaveURL(/autostart/);
	await expect
		.poll(() =>
			page.evaluate(() =>
				Boolean(sessionStorage.getItem("scanservts.active-scan")),
			),
		)
		.toBe(true);
	const automatic = await captures[2].response();
	if (!automatic) throw new Error("Missing automatic scan response");
	const { id: automaticId } = await automatic.json();
	await page.reload();
	await expect.poll(() => exports.length).toBe(2);
	const auto = exports[1].postDataJSON();
	expect(auto.baseName).toBe("NFC");
	expect(auto.pages.length).toBeGreaterThan(1);
	expect(
		new Set(auto.pages.map(({ jobId }: { jobId: string }) => jobId)),
	).toEqual(new Set([automaticId]));
	await expect(activityStatus(page)).toHaveText("Export saved to files.");
	expect(captures).toHaveLength(3);
	expect(exports).toHaveLength(2);

	const before = await page.getByAltText(/Scanned page/).count();
	await page
		.getByRole("button", { name: "Scan & Export & Clear", exact: true })
		.click();
	await page.getByRole("button", { name: "Confirm clearing" }).click();
	await expect.poll(() => exports.length).toBe(3);
	await expect(activityStatus(page)).toHaveText("Export saved to files.");
	await expect(page.getByAltText(/Scanned page/)).toHaveCount(before);
});
