import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";

test.use({ serviceWorkers: "block" });

test("publish a schema-driven step, compose and reuse a workflow, then delete it", async ({
	page,
	isMobile,
}, testInfo) => {
	const stepId = `prefix-${testInfo.project.name}-${Date.now()}`;
	const name = `Receipts ${stepId}`;
	const copiedName = `Export copy ${stepId}`;
	const stepName = `Prefix images ${stepId}`;
	const renamedStep = `Label ${stepId}`;
	const renamedWorkflow = `Renamed ${name}`;
	await page.goto("/#/processing/steps");
	await expect(
		page.getByRole("navigation", { name: "Processing sections" }),
	).toBeVisible();
	await page.getByLabel("Admin token").fill("playwright-processing-admin");
	await page.getByRole("button", { name: "New step", exact: true }).click();
	await page.getByLabel("Step definition").fill(`id: ${stepId}
label: ${stepName}
shortLabel: Prefix
kind: processor
accepts: [{type: image/png, min: 1}, {type: image/jpeg, min: 1}]
produces: [{type: image/png, min: 1}, {type: image/jpeg, min: 1}]
settingsSchema:
  type: object
  properties:
    prefix: {type: string, title: Prefix, default: scan}
  required: [prefix]
  additionalProperties: false
`);
	await page
		.getByLabel("JavaScript source")
		.fill(`import { copyFile } from "node:fs/promises";
import { join } from "node:path";
export default async ({ files, settings, outputDirectory }) => {
	const output = [];
	for (const [index, file] of files.entries()) {
		const name = settings.prefix + "-" + index + ".png";
		await copyFile(file.path, join(outputDirectory, name));
		output.push({ name, type: file.type });
	}
	return output;
};`);
	await expect(page.getByRole("textbox", { name: /^Prefix/ })).toHaveValue(
		"scan",
	);
	await page.getByRole("button", { name: "Save and publish" }).click();
	const processing = page.getByRole("region", { name: "Processing workspace" });
	await expect(processing.getByText("Step published.")).toBeVisible();
	await expect(
		page.getByRole("complementary", { name: "Activity log" }),
	).toHaveCount(0);
	const stepDetails = processing.getByRole("region", { name: "Step details" });
	await stepDetails
		.getByRole("button", { name: "Rename", exact: true })
		.click();
	await stepDetails
		.getByRole("textbox", { name: "New name" })
		.fill(renamedStep);
	await stepDetails.getByRole("button", { name: "Save name" }).click();
	await expect(
		stepDetails.getByRole("heading", { name: renamedStep }),
	).toBeVisible();
	await expect(stepDetails.getByLabel("Step definition")).toHaveValue(
		new RegExp(`label: ${renamedStep}`),
	);
	await page.getByRole("button", { name: "Workflows", exact: true }).click();
	await expect(page).toHaveURL(/#\/processing\/workflows$/);
	await page.goBack();
	await expect(page).toHaveURL(/#\/processing\/steps\?step=prefix-/);
	await page.goForward();
	await page.getByRole("button", { name: "New workflow", exact: true }).click();
	await page.getByLabel("Workflow name").fill(name);
	await page.getByLabel("Add processing step").selectOption(stepId);
	await expect(page.getByLabel("Output format")).toHaveValue("png");
	await page.getByRole("textbox", { name: /^Prefix/ }).fill("receipt");
	await page.getByLabel("Add processing step").selectOption("zip");
	await page.getByRole("button", { name: "Move step up" }).last().click();
	await expect(
		page.getByRole("combobox", { name: "Step 1", exact: true }),
	).toHaveValue("zip");
	await expect(
		page.getByRole("combobox", { name: "Step 1", exact: true }),
	).toBeFocused();
	await page.getByRole("button", { name: "Move step down" }).first().click();

	await page.getByLabel("Output format").selectOption("pdf");
	const mismatch = page.locator('[data-invalid="true"]');
	await expect(mismatch).toHaveText([/PNG · 1\+/, /JPEG · 1\+/]);
	await expect(
		page.locator('[data-invalid="true"][data-output="true"]'),
	).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Save workflow", exact: true }),
	).toBeDisabled();
	await page.getByLabel("Output format").selectOption("png");
	await expect(mismatch).toHaveCount(0);
	const matches = page.locator('[data-match="true"]');
	await expect(matches.filter({ hasText: "Any type · 1+" })).toHaveCount(2);
	const match = page.locator('[data-step-position="0"] [data-match="true"]');
	await expect(match).toHaveText("PNG · 1+");
	await page.getByLabel("Output format").selectOption("jpeg");
	await expect(match).toHaveText("JPEG · 1+");
	await page.getByLabel("Output format").selectOption("png");
	await page
		.getByRole("button", { name: "Save workflow", exact: true })
		.click();
	await expect(processing.getByText("Workflow saved.")).toBeVisible();

	await page.getByRole("button", { name: "Scan tab" }).click();
	const exportPanel = page.getByRole("region", { name: "Export", exact: true });
	const exportHeader = exportPanel.locator(":scope > header");
	const exportFooter = exportPanel.locator(":scope > footer");
	await expect(exportPanel).toBeVisible();
	await expect(exportHeader.getByText("Custom (PDF → Download)")).toBeVisible();
	await expect(
		exportHeader.getByRole("button", { name: "Download PDF", exact: true }),
	).toBeDisabled();
	await expect(
		exportFooter.getByRole("button", {
			name: "Download PDF and Clear",
			exact: true,
		}),
	).toBeDisabled();
	await expect(
		exportPanel.getByRole("combobox", { name: "Output format" }),
	).toBeEnabled();
	await exportPanel
		.getByRole("combobox", { name: "Workflow", exact: true })
		.selectOption({ label: name });
	await expect(
		exportHeader.getByText(`${name} (PNG → Prefix → ZIP → Download)`),
	).toBeVisible();
	await expect(
		exportFooter.getByRole("button", { name: "Download", exact: true }),
	).toBeDisabled();
	await page.getByRole("button", { name: "Scan", exact: true }).click();
	await expect(page.getByAltText("Scanned page 1")).toBeVisible();
	await expect(
		exportHeader.getByRole("button", { name: "Download", exact: true }),
	).toBeEnabled();
	await page.getByRole("button", { name: "Export", exact: true }).click();
	await expect(exportPanel).toBeVisible();
	if (isMobile) {
		const format = exportPanel.getByRole("combobox", { name: "Output format" });
		expect(
			await format.evaluate(
				(element) => element.getBoundingClientRect().height,
			),
		).toBeGreaterThanOrEqual(36);
	}
	await expect(
		exportPanel.getByRole("textbox", { name: /^Prefix/ }),
	).toHaveValue("receipt");
	await exportPanel.getByRole("button", { name: "Save workflow…" }).click();
	await exportPanel.getByLabel("Workflow name").fill(copiedName);
	await exportPanel.getByRole("button", { name: "Save", exact: true }).click();
	await expect(exportPanel.getByText("Workflow saved.")).toBeVisible();
	const permissionError =
		"Scape does not have permission to write to the server folder. Check the folder permissions for the Scape service account.";
	await page.emulateMedia({ colorScheme: "light" });
	await page.route(
		"**/api/processing/export",
		(route) =>
			route.fulfill({
				status: 502,
				json: {
					error: permissionError,
					stage: "destination",
					stepId: "server-folder",
				},
			}),
		{ times: 1 },
	);
	await exportHeader
		.getByRole("button", { name: "Download", exact: true })
		.click();
	const exportError = exportFooter.getByRole("alert");
	await expect(exportError).toHaveText(permissionError);
	await expect(
		exportPanel.locator(".pipeline-destination [data-failed]"),
	).toHaveText(/Export failed here/);
	await expect(exportError).toHaveCSS("color", "rgb(165, 32, 41)");
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(exportError).toHaveCSS("color", "rgb(255, 175, 178)");
	await page.route(
		"**/api/processing/export",
		(route) =>
			route.fulfill({
				status: 502,
				json: {
					error:
						"This step returned unexpected output. Check its declared output and script.",
					stage: "processing",
					stepId,
					stepIndex: 0,
				},
			}),
		{ times: 1 },
	);
	await exportHeader
		.getByRole("button", { name: "Download", exact: true })
		.click();
	await expect(
		exportPanel.locator('[data-step-position="0"][data-failed]'),
	).toHaveText(/Export failed here/);
	await expect(
		exportPanel.locator(".pipeline-destination [data-failed]"),
	).toHaveCount(0);
	const download = page.waitForEvent("download");
	await exportHeader
		.getByRole("button", { name: "Download", exact: true })
		.click();
	const archive = unzipSync(await readFile(await (await download).path()));
	expect(Object.keys(archive)).toEqual(["receipt-0.png"]);
	await expect(exportFooter.getByRole("status")).toHaveText(
		"Download started.",
	);
	await expect(exportPanel.locator("[data-failed]")).toHaveCount(0);

	await page.getByRole("button", { name: "Processing", exact: true }).click();
	const workflows = processing.getByRole("list", { name: "Saved workflows" });
	const workflowDetails = processing.getByRole("region", {
		name: "Workflow details",
	});
	if (isMobile)
		await workflowDetails
			.getByRole("button", { name: "Back to workflows" })
			.click();
	await workflows
		.getByRole("button", { name: `Rename ${name}`, exact: true })
		.click();
	await workflowDetails
		.getByRole("textbox", { name: "New name" })
		.fill(renamedWorkflow);
	await workflowDetails.getByRole("button", { name: "Save name" }).click();
	await expect(
		workflowDetails.getByRole("heading", { name: renamedWorkflow }),
	).toBeVisible();
	page.once("dialog", (dialog) => dialog.accept());
	await workflowDetails
		.getByRole("button", { name: "Delete", exact: true })
		.click();
	await expect(processing.getByText("Workflow deleted.")).toBeVisible();
	const deleteCopy = workflows.getByRole("button", {
		name: `Delete ${copiedName}`,
		exact: true,
	});
	await expect(deleteCopy).toHaveClass(/ui-danger/);
	page.once("dialog", (dialog) => dialog.accept());
	await deleteCopy.click();
	await expect(deleteCopy).toHaveCount(0);

	await page.getByRole("button", { name: "Steps", exact: true }).click();
	if (isMobile)
		await stepDetails.getByRole("button", { name: "Back to steps" }).click();
	const steps = processing.getByRole("list", { name: "Available steps" });
	await steps.getByRole("button", { name: "Create ZIP", exact: true }).click();
	await expect(
		stepDetails.getByRole("heading", { name: "Create ZIP" }),
	).toBeVisible();
	await expect(
		stepDetails.getByRole("button", { name: /Rename|Delete/ }),
	).toHaveCount(0);
	if (isMobile)
		await stepDetails.getByRole("button", { name: "Back to steps" }).click();
	await page.getByLabel("Admin token").fill("playwright-processing-admin");
	await expect(
		steps.getByRole("button", { name: "Delete Create ZIP" }),
	).toHaveCount(0);
	const deleteStep = steps.getByRole("button", {
		name: `Delete ${renamedStep}`,
	});
	await expect(deleteStep).toHaveClass(/ui-danger/);
	page.once("dialog", (dialog) => dialog.accept());
	await deleteStep.click();
	await expect(processing.getByText("Step deleted.")).toBeVisible();
	await expect(deleteStep).toHaveCount(0);
});
