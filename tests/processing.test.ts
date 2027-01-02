import {
	chmod,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, rs, test } from "@rstest/core";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { createApi } from "../src/api.js";
import { fakePageCapture, fakeScannerDirectory } from "../src/fake-scanner.js";
import { runScript } from "../src/processing.js";
import { newPipeline } from "../src/processing-contracts.js";

const token = "test-processing-admin-token";
const root = "/api/processing";
const step = {
	id: "rename-png",
	label: "Rename images",
	kind: "processor",
	accepts: [{ type: "image/png", min: 1 }],
	produces: [{ type: "image/png", min: 1 }],
	settingsSchema: {
		type: "object",
		properties: { prefix: { type: "string", pattern: "^[a-z]+$" } },
		required: ["prefix"],
		additionalProperties: false,
	},
};
const source = `import { copyFile } from "node:fs/promises";
import { join } from "node:path";
export default async ({ files, settings, outputDirectory }) => {
	const output = [];
	for (const [index, file] of files.entries()) {
		const name = settings.prefix + "-" + index + ".png";
		await copyFile(file.path, join(outputDirectory, name));
		output.push({ name, type: file.type });
	}
	return output;
};`;

test("processing publishes trusted steps, saves chains, checks contracts and preserves workbench pages", async () => {
	const directory = await mkdtemp(join(tmpdir(), "scape-processing-test-"));
	const outbox = join(directory, "outbox");
	const create = () =>
		createApi(
			fakeScannerDirectory,
			fakePageCapture,
			{
				outbox: { kind: "directory", label: "Outbox", directory: outbox },
			},
			directory,
			[],
			{},
			100,
			token,
		);
	let api = create();
	const send = (path: string, method: string, value: unknown, admin = false) =>
		api.request(path, {
			method,
			headers: {
				"Content-Type": "application/json",
				...(admin && { Authorization: `Bearer ${token}` }),
			},
			body: JSON.stringify(value),
		});
	const draft = { syntax: "json", definition: JSON.stringify(step), source };
	const pipeline = {
		...newPipeline(),
		format: "png",
		steps: [
			{ id: step.id, settings: { prefix: "receipt" } },
			{ id: "zip", settings: {} },
		],
	};
	const destination = {
		...step,
		id: "failed-send",
		label: "Failed delivery",
		kind: "destination",
		accepts: [{ type: "application/zip", min: 1, max: 1 }],
		produces: [],
		settingsSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
	};
	try {
		const steps = join(directory, "processing", "steps");
		await mkdir(steps, { recursive: true });
		await writeFile(
			join(steps, "yaml-step.yaml"),
			`id: yaml-step
label: YAML step
kind: destination
accepts: [{ type: application/pdf, min: 1, max: 1 }]
settingsSchema: { type: object }
source: 'export default () => ({})'
`,
		);
		const stepPath = `${root}/steps/${step.id}`;
		expect((await send(stepPath, "PUT", draft)).status).toBe(401);
		expect(
			(
				await send(
					stepPath,
					"PUT",
					{ ...draft, source: "export default (" },
					true,
				)
			).status,
		).toBe(422);
		expect(
			(
				await send(
					stepPath,
					"PUT",
					{
						...draft,
						definition: JSON.stringify({
							...step,
							settingsSchema: { type: "string" },
						}),
					},
					true,
				)
			).status,
		).toBe(422);
		const published = await send(stepPath, "PUT", draft, true);
		expect(published.status).toBe(200);
		const { revision } = await published.json();
		const catalog = await (await api.request(`${root}/catalog`)).json();
		expect(catalog.steps).toContainEqual(step);
		expect(
			catalog.steps.find(({ id }: { id: string }) => id === "yaml-step")?.label,
		).toBe("YAML step");
		expect(JSON.stringify(catalog)).not.toContain("copyFile");
		expect((await api.request(stepPath)).status).toBe(401);
		expect(
			(
				await api.request(stepPath, {
					headers: { Authorization: `Bearer ${token}` },
				})
			).headers.get("Cache-Control"),
		).toBe("no-store");
		expect((await send(stepPath, "PUT", draft, true)).status).toBe(409);

		const custom = `${root}/steps/yaml-step`;
		const label = { label: "Renamed YAML step" };
		expect((await send(custom, "PATCH", label)).status).toBe(401);
		expect((await send(custom, "DELETE", undefined)).status).toBe(401);
		expect((await send(`${root}/steps/zip`, "PATCH", label, true)).status).toBe(
			404,
		);
		expect(
			(await send(`${root}/steps/zip`, "DELETE", undefined, true)).status,
		).toBe(404);
		const renamed = await send(custom, "PATCH", label, true);
		expect(renamed.status).toBe(200);
		expect((await renamed.json()).step).toMatchObject({
			id: "yaml-step",
			...label,
		});
		expect(await readFile(join(steps, "yaml-step.yaml"), "utf8")).toContain(
			"label: Renamed YAML step",
		);
		expect((await send(custom, "DELETE", undefined, true)).status).toBe(204);
		expect((await send(custom, "DELETE", undefined, true)).status).toBe(404);

		const save = await send(`${root}/workflows`, "POST", {
			name: "Receipts",
			pipeline,
		});
		expect(save.status).toBe(201);
		const workflow = await save.json();
		api = create();
		expect(await (await api.request(`${root}/workflows`)).json()).toEqual([
			workflow,
		]);
		const recordPath = `${root}/workflows/${workflow.id}`;
		expect(
			(
				await send(recordPath, "PUT", {
					revision: workflow.revision,
					name: "Invoices",
					pipeline,
				})
			).status,
		).toBe(200);
		expect(
			(
				await send(recordPath, "PUT", {
					revision: workflow.revision,
					name: "Old edit",
					pipeline,
				})
			).status,
		).toBe(409);

		const started = await send("/api/scans", "POST", {
			scannerId: "fake",
			sourceId: "duplex",
			mode: "batch",
			options: {},
		});
		expect(started.status).toBe(202);
		const { id } = await started.json();
		await expect
			.poll(
				async () => (await (await api.request(`/api/jobs/${id}`)).json()).state,
			)
			.toBe("done");
		const pages = [
			{ jobId: id, index: 1 },
			{ jobId: id, index: 0 },
		];
		const ocr = await send(`${root}/export`, "POST", {
			pages,
			pipeline: {
				...newPipeline(),
				format: "png",
				steps: [{ id: "ocr-pdf", settings: { language: "eng" } }],
			},
		});
		expect(ocr.status).toBe(200);
		expect(
			(await PDFDocument.load(await ocr.arrayBuffer())).getPageCount(),
		).toBe(2);

		const invalid = await send(`${root}/export`, "POST", {
			pages,
			pipeline: {
				...pipeline,
				format: "pdf",
				destination: { id: "legacy:outbox", settings: {} },
			},
		});
		expect(invalid.status).toBe(422);
		expect(await invalid.json()).toMatchObject({
			stage: "configuration",
			stepId: step.id,
		});
		const missingSettings = await send(`${root}/export`, "POST", {
			pages,
			pipeline: { ...pipeline, steps: [{ id: step.id, settings: {} }] },
		});
		expect(missingSettings.status).toBe(422);

		const exported = await send(`${root}/export`, "POST", {
			pages,
			pipeline,
			baseName: "Receipts",
		});
		expect(exported.status).toBe(200);
		expect(exported.headers.get("Content-Disposition")).toContain(
			"Receipts.zip",
		);
		const archive = unzipSync(new Uint8Array(await exported.arrayBuffer()));
		expect(Object.keys(archive)).toEqual(["receipt-0.png", "receipt-1.png"]);
		const original = await api.request(`/api/jobs/${id}/pages/1`);
		expect(archive["receipt-0.png"]).toEqual(
			new Uint8Array(await original.arrayBuffer()),
		);

		expect(
			(
				await send(
					`${root}/steps/${destination.id}`,
					"PUT",
					{
						...draft,
						definition: JSON.stringify(destination),
						source: 'export default () => { throw new Error("failed"); };',
					},
					true,
				)
			).status,
		).toBe(200);
		const failed = await send(`${root}/export`, "POST", {
			pages,
			pipeline: {
				...pipeline,
				destination: { id: destination.id, settings: {} },
			},
		});
		expect(failed.status).toBe(502);
		expect(await failed.json()).toMatchObject({
			stage: "destination",
			stepId: destination.id,
		});
		expect((await api.request(`/api/jobs/${id}/pages/0`)).status).toBe(200);

		expect(
			(
				await send(
					stepPath,
					"PUT",
					{
						...draft,
						revision,
						source: source.replace(
							"await copyFile(file.path, join(outputDirectory, name));",
							'await (await import("node:fs/promises")).writeFile(join(outputDirectory, name), "not an image");',
						),
					},
					true,
				)
			).status,
		).toBe(200);
		const bad = await send(`${root}/export`, "POST", {
			pages,
			pipeline: {
				...pipeline,
				destination: { id: "legacy:outbox", settings: {} },
			},
		});
		expect(bad.status).toBe(502);
		expect(await bad.json()).toMatchObject({
			stage: "processing",
			stepId: step.id,
			stepIndex: 0,
			code: "export-step-output-invalid",
			reference: expect.any(String),
		});
		await rm(join(steps, `${step.id}.json`));
		expect(
			(await (await api.request(`${root}/workflows`)).json())[0].pipeline,
		).toEqual(pipeline);
		const unavailable = await send(`${root}/export`, "POST", {
			pages,
			pipeline,
		});
		expect(unavailable.status).toBe(422);
		expect(await unavailable.json()).toMatchObject({
			stage: "configuration",
			stepId: step.id,
		});

		expect((await api.request(recordPath, { method: "DELETE" })).status).toBe(
			204,
		);
		expect(await (await api.request(`${root}/workflows`)).json()).toEqual([]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("the JavaScript worker terminates a step that overruns its timeout", async () => {
	await expect(
		runScript(
			{
				...step,
				kind: "processor",
				source:
					"export default async () => { await new Promise(() => setInterval(() => {}, 100)); };",
			},
			[],
			{},
			{ timeout: 200 },
		),
	).rejects.toMatchObject({ killed: true, signal: "SIGKILL" });
});

test("the built-in server folder destination writes only inside configured roots", async () => {
	const directory = await mkdtemp(join(tmpdir(), "scape-server-folder-test-"));
	const allowed = join(directory, "exports");
	const folder = join(allowed, "invoices");
	const outside = join(directory, "exports-other");
	const second = join(directory, "second-root");
	const missingRoot = join(directory, "missing-root");
	const create = (roots: string[]) =>
		createApi(
			fakeScannerDirectory,
			fakePageCapture,
			{},
			directory,
			[],
			{},
			100,
			undefined,
			roots,
		);
	const stepId = "server-folder";
	try {
		await mkdir(folder, { recursive: true });
		await mkdir(outside);
		await mkdir(second);
		await symlink(second, join(allowed, "other-root"), "dir");
		await symlink(outside, join(allowed, "redirect"), "dir");
		await symlink(join(outside, "missing"), join(allowed, "dangling"), "dir");
		await writeFile(join(allowed, "file"), "");
		const api = create([allowed, second, missingRoot]);
		expect(
			(await (await api.request(`${root}/catalog`)).json()).steps,
		).toContainEqual(
			expect.objectContaining({
				id: stepId,
				settingsSchema: expect.objectContaining({
					properties: expect.objectContaining({
						root: expect.objectContaining({
							enum: [allowed, second, missingRoot],
						}),
					}),
				}),
			}),
		);
		expect(
			(await (await create([]).request(`${root}/catalog`)).json()).steps,
		).not.toContainEqual(expect.objectContaining({ id: stepId }));
		const post = (path: string, value: unknown) =>
			api.request(path, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(value),
			});
		const pipeline = (settings: Record<string, string>) => ({
			...newPipeline(),
			format: "png",
			destination: { id: stepId, settings },
		});
		expect(
			(
				await post(`${root}/workflows`, {
					name: "Invoices",
					pipeline: pipeline({ folder }),
				})
			).status,
		).toBe(201);
		expect(
			(await (await api.request(`${root}/workflows`)).json())[0].pipeline
				.destination.settings,
		).toEqual({ root: allowed, subpath: "invoices" });
		const newFolderSettings = {
			root: allowed,
			subpath: "invoices/2026/january",
		};
		const saved = await post(`${root}/workflows`, {
			name: "January invoices",
			pipeline: pipeline(newFolderSettings),
		});
		expect(saved.status).toBe(201);
		expect(await readdir(folder)).toEqual([]);
		const started = await post("/api/scans", {
			scannerId: "fake",
			sourceId: "flatbed",
			mode: "single",
			options: {},
		});
		expect(started.status).toBe(202);
		const { id } = await started.json();
		await expect
			.poll(
				async () => (await (await api.request(`/api/jobs/${id}`)).json()).state,
			)
			.toBe("done");
		const run = (settings: Record<string, string>) =>
			post(`${root}/export`, {
				pipeline: pipeline(settings),
				pages: [{ jobId: id, index: 0 }],
				baseName: "receipt",
			});
		for (const invalid of [
			{ root: outside },
			{ root: missingRoot, subpath: "new" },
			{ root: allowed, subpath: "redirect" },
			{ root: allowed, subpath: "other-root" },
			{ root: allowed, subpath: "redirect/new/nested" },
			{ root: allowed, subpath: "dangling/new" },
			{ root: allowed, subpath: "file/new" },
			{ root: allowed, subpath: outside },
			{ root: allowed, subpath: "../exports-other" },
			{ folder: outside },
		]) {
			const rejected = await run(invalid);
			expect(rejected.status).toBe(422);
			expect(await rejected.json()).toMatchObject({
				stage: "configuration",
				stepId,
			});
			expect(
				(
					await post(`${root}/workflows`, {
						name: "Invalid",
						pipeline: pipeline(invalid),
					})
				).status,
			).toBe(422);
		}
		expect(await readdir(outside)).toEqual([]);
		expect(await readdir(second)).toEqual([]);
		await expect(readdir(missingRoot)).rejects.toMatchObject({
			code: "ENOENT",
		});
		const exports = await Promise.all([
			run(newFolderSettings),
			run(newFolderSettings),
		]);
		for (const result of exports) {
			expect(result.status).toBe(200);
			expect(await result.json()).toMatchObject({
				delivered: true,
				message: expect.stringContaining("receipt.png"),
			});
		}
		const createdFolder = join(allowed, newFolderSettings.subpath);
		const files = await readdir(createdFolder);
		expect(files).toHaveLength(2);
		expect(files.every((name) => name.endsWith("-receipt.png"))).toBe(true);
		const original = await api.request(`/api/jobs/${id}/pages/0`);
		expect(
			new Uint8Array(await readFile(join(createdFolder, files[0]))),
		).toEqual(new Uint8Array(await original.arrayBuffer()));

		if (process.getuid && process.getuid() !== 0) {
			await chmod(folder, 0o500);
			const log = rs.spyOn(console, "error").mockImplementation(() => {});
			try {
				const rejected = await run({
					root: allowed,
					subpath: "invoices/blocked",
				});
				expect(rejected.status).toBe(502);
				const failure = await rejected.json();
				expect(failure).toMatchObject({
					error:
						"Scape does not have permission to write to the server folder. Check the folder permissions for the Scape service account.",
					stage: "destination",
					stepId,
					code: "export-folder-write-failed",
					reference: expect.any(String),
				});
				expect(log).toHaveBeenCalledWith(
					"Scape operation failed.",
					expect.objectContaining({
						stage: "destination",
						stepId,
						reference: failure.reference,
						folder: expect.stringMatching(/[/]invoices[/]blocked$/),
						error: expect.objectContaining({
							stderr: expect.stringContaining("EACCES"),
						}),
					}),
				);
			} finally {
				log.mockRestore();
				await chmod(folder, 0o700);
			}
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
