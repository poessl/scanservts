import {
	mkdtemp,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { expect, rstest, test } from "@rstest/core";
import { zipSync } from "fflate";
import { PDFDocument, PDFName } from "pdf-lib";
import { createApi } from "../src/api.js";
import { fakePageCapture, fakeScannerDirectory } from "../src/fake-scanner.js";
import { parseSaneOptions } from "../src/sane.js";
import { readScannerProfiles } from "../src/scanner-profiles.js";

test("document import distinguishes unsupported files and ZIPs without images", async () => {
	const api = createApi(fakeScannerDirectory, fakePageCapture);
	for (const [bytes, code] of [
		[Buffer.from("example"), "import-format-unsupported"],
		[zipSync({ "example.txt": Buffer.from("example") }), "import-zip-empty"],
	] as const) {
		const response = await api.request("/api/imports", {
			method: "POST",
			body: Buffer.from(bytes),
		});
		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			code,
			error: expect.any(String),
		});
	}
});

test("SANE options parse driver flags, units and advanced annotations", () => {
	const options = parseSaneOptions(
		[
			"    --resolution 75|100|150|300|600dpi [75]",
			"    --mode 24bit Color[Fast]|Black & White|True Gray|Gray[Error Diffusion] [24bit Color[Fast]]",
			"    --AutoDocumentSize[=(yes|no)] [no] [advanced]",
			"    --duplex[=(yes|no)] [inactive]",
			"    -x 0..210mm (in steps of 0.1) [210]",
		].join("\n"),
	);
	expect(options).toEqual([
		{
			kind: "choice",
			id: "--resolution",
			label: "resolution",
			default: "75",
			values: ["75", "100", "150", "300", "600"],
		},
		{
			kind: "choice",
			id: "--mode",
			label: "mode",
			default: "24bit Color[Fast]",
			values: [
				"24bit Color[Fast]",
				"Black & White",
				"True Gray",
				"Gray[Error Diffusion]",
			],
		},
		{
			kind: "boolean",
			id: "--AutoDocumentSize",
			label: "AutoDocumentSize",
			default: false,
		},
		{
			kind: "number",
			id: "-x",
			label: "Width",
			min: 0,
			max: 210,
			step: 0.1,
			default: 210,
		},
	]);
});

test("export routes support directory and command workflows and surface failures", async () => {
	const directory = await mkdtemp(join(tmpdir(), "scape-test-"));
	try {
		const marker = join(directory, "command.pdf");
		const api = createApi(fakeScannerDirectory, fakePageCapture, {
			stored: { kind: "directory", label: "Store export", directory },
			command: {
				kind: "command",
				label: "Copy export",
				executable: "/bin/cp",
				args: ["{file}", marker],
			},
			failed: {
				kind: "command",
				label: "Fail export",
				executable: "/usr/bin/false",
				args: [],
			},
		});
		const post = (path: string, value: unknown) =>
			api.request(path, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(value),
			});
		const scan = await post("/api/scans", {
			scannerId: "fake",
			sourceId: "flatbed",
			mode: "single",
			options: {},
		});
		expect(scan.status).toBe(202);
		const { id } = await scan.json();
		let job = await (await api.request(`/api/jobs/${id}`)).json();
		for (let attempt = 0; attempt < 20 && job.state === "scanning"; attempt++) {
			await wait(25);
			job = await (await api.request(`/api/jobs/${id}`)).json();
		}
		expect(job.state).toBe("done");
		const run = (workflowId: string) =>
			post("/api/exports", {
				workflowId,
				pages: [{ jobId: id, index: 0 }],
				format: "pdf",
			});
		expect((await run("stored")).status).toBe(200);
		expect((await run("command")).status).toBe(200);
		expect((await run("failed")).status).toBe(502);
		expect((await run("unknown")).status).toBe(404);
		for (const file of await readdir(directory)) {
			expect(
				(
					await PDFDocument.load(await readFile(join(directory, file)))
				).getPageCount(),
			).toBe(1);
		}
		expect((await readdir(directory)).length).toBe(2);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("job lifecycle retains pages after a jam, releases the scanner and supports cancellation", async () => {
	let jam = true;
	const api = createApi(fakeScannerDirectory, {
		async *capture(request, signal) {
			for await (const page of fakePageCapture.capture(request, signal)) {
				yield page;
				if (jam) throw new Error("Document jam");
			}
		},
	});
	const start = () =>
		api.request("/api/scans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				scannerId: "fake",
				sourceId: "duplex",
				mode: "batch",
				options: {},
			}),
		});
	const status = async (id: string) =>
		(await api.request(`/api/jobs/${id}`)).json();
	const first = await start();
	expect(first.status).toBe(202);
	const { id } = await first.json();
	expect((await start()).status).toBe(409);
	await expect
		.poll(() => status(id))
		.toMatchObject({ state: "failed", error: "Document jam", pageCount: 1 });
	expect((await api.request(`/api/jobs/${id}/pages/0`)).status).toBe(200);
	jam = false;
	const next = await start();
	expect(next.status).toBe(202);
	const secondId = (await next.json()).id;
	expect(
		(await api.request(`/api/jobs/${secondId}/cancel`, { method: "POST" }))
			.status,
	).toBe(200);
	await expect
		.poll(() => status(secondId))
		.toMatchObject({ state: "cancelled" });
});

test("job files preserve pages after a server restart and expose interrupted scans", async () => {
	const directory = await mkdtemp(join(tmpdir(), "scape-test-jobs-"));
	try {
		const api = createApi(fakeScannerDirectory, fakePageCapture, {}, directory);
		const response = await api.request("/api/scans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				scannerId: "fake",
				sourceId: "flatbed",
				mode: "single",
				options: {},
			}),
		});
		const { id } = await response.json();
		await expect
			.poll(
				async () => (await (await api.request(`/api/jobs/${id}`)).json()).state,
			)
			.toBe("done");

		const savedResponse = await api.request("/api/workbenches", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				name: "Invoices",
				pages: [{ id: "page-one", jobId: id, index: 0 }],
			}),
		});
		expect(savedResponse.status).toBe(201);
		const saved = await savedResponse.json();

		const restarted = createApi(
			fakeScannerDirectory,
			fakePageCapture,
			{},
			directory,
		);
		expect(await (await restarted.request("/api/workbenches")).json()).toEqual([
			saved,
		]);
		expect(
			await (await restarted.request(`/api/workbenches/${saved.id}`)).json(),
		).toMatchObject({
			name: "Invoices",
			pages: [{ id: "page-one", jobId: id, index: 0 }],
		});

		const snapshotPath = `/api/workbenches/${saved.id}`;
		expect(
			(await restarted.request(snapshotPath, { method: "DELETE" })).status,
		).toBe(204);
		expect((await restarted.request(snapshotPath)).status).toBe(404);
		expect(
			(await restarted.request(snapshotPath, { method: "DELETE" })).status,
		).toBe(404);
		expect(await (await restarted.request("/api/workbenches")).json()).toEqual(
			[],
		);

		const page = await restarted.request(`/api/jobs/${id}/pages/0`);
		expect(page.status).toBe(200);
		expect(page.headers.get("content-type")).toBe("image/png");
		const thumbnail = await restarted.request(
			`/api/jobs/${id}/pages/0?size=thumbnail`,
		);
		expect(thumbnail.status).toBe(200);
		expect(thumbnail.headers.get("content-type")).toBe("image/png");
		const png = Buffer.from(await thumbnail.arrayBuffer());
		expect(Math.max(png.readUInt32BE(16), png.readUInt32BE(20))).toBe(160);

		expect(
			await (await restarted.request(`/api/jobs/${id}`)).json(),
		).toMatchObject({ state: "done", pageCount: 1 });
		await writeFile(
			join(directory, id, "job.json"),
			JSON.stringify({ state: "scanning" }),
		);
		expect(await (await api.request(`/api/jobs/${id}`)).json()).toMatchObject({
			state: "failed",
			error: "Scan interrupted by a server restart.",
			pageCount: 1,
		});
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("multipass capture stores crop suggestions without changing original pages", async () => {
	const root = await mkdtemp(join(tmpdir(), "scape-cropped-batch-"));
	try {
		const paper = await readFile(
			new URL("./fixtures/auto-crop.png", import.meta.url),
		);
		const ambiguous = await readFile(
			new URL("./fixtures/ocr.png", import.meta.url),
		);
		const capture = {
			async *capture() {
				yield { bytes: paper, contentType: "image/png" as const };
				yield { bytes: ambiguous, contentType: "image/png" as const };
			},
		};
		const api = createApi(fakeScannerDirectory, capture, {}, root);
		const started = await api.request("/api/scans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				scannerId: "fake",
				sourceId: "duplex",
				mode: "batch",
				options: {},
				autoCropPasses: 3,
				orientation: { angle: 90, mirror: true, flip: false },
			}),
		});
		expect(started.status).toBe(202);
		const { id } = await started.json();
		const status = async (app: typeof api) =>
			await (await app.request(`/api/jobs/${id}`)).json();
		await expect
			.poll(() => status(api))
			.toMatchObject({ state: "done", pageCount: 2 });
		const restarted = createApi(fakeScannerDirectory, capture, {}, root);
		const job = await status(restarted);
		expect(Object.keys(job.crops)).toEqual(["0"]);
		expect(job.orientation).toEqual({ angle: 90, mirror: true, flip: false });
		expect(job.crops[0].width).toBeGreaterThan(0.65);
		const original = await restarted.request(`/api/jobs/${id}/pages/0`);
		expect(Buffer.from(await original.arrayBuffer())).toEqual(paper);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("administrator profiles cap the selected source and apply omitted driver defaults", async () => {
	const submitted: unknown[] = [];
	const api = createApi(
		fakeScannerDirectory,
		{
			capture(request, signal) {
				submitted.push(request.options);
				return fakePageCapture.capture(request, signal);
			},
		},
		{},
		undefined,
		readScannerProfiles(
			JSON.stringify([
				{ scannerId: "fake", defaults: { resolution: "150" } },
				{
					scannerId: "fake",
					sourceId: "duplex",
					maxWidth: 200,
					maxHeight: 280,
					defaults: { "-l": 10, resolution: "600", deskew: true },
				},
			]),
		),
		{},
		300,
	);

	const getOptions = async (id: string) =>
		(
			await (
				await api.request(`/api/scanners/fake/capabilities?source=${id}`)
			).json()
		).options;
	expect(await getOptions("flatbed")).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: "resolution", default: "150" }),
			expect.objectContaining({ id: "-x", max: 216 }),
		]),
	);
	expect(await getOptions("duplex")).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: "resolution", default: "600" }),
			expect.objectContaining({ id: "-x", max: 200, default: 190 }),
			expect.objectContaining({ id: "-y", max: 280, default: 280 }),
		]),
	);
	const allSources = await api.request("/api/scanners/fake/source-options");
	expect(allSources.status).toBe(200);
	expect(await allSources.json()).toMatchObject([
		{ id: "flatbed", options: await getOptions("flatbed") },
		{ id: "duplex", options: await getOptions("duplex") },
	]);
	const post = (options: Record<string, number>, mode = "single") =>
		api.request("/api/scans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				scannerId: "fake",
				sourceId: "duplex",
				mode,
				options,
			}),
		});
	expect((await post({ "-x": 201 })).status).toBe(400);
	expect((await post({ "-x": 195 })).status).toBe(400);
	const started = await post({});
	expect(started.status).toBe(202);
	expect(submitted).toEqual([
		{ "-l": 10, "-x": 190, "-y": 280, deskew: true, resolution: "600" },
	]);
	const { id } = await started.json();
	await expect
		.poll(
			async () => (await (await api.request(`/api/jobs/${id}`)).json()).state,
		)
		.toBe("done");
	const preview = await post({}, "preview");
	expect(preview.status).toBe(202);
	expect(submitted[1]).toEqual({
		"-l": 10,
		"-x": 190,
		"-y": 280,
		deskew: true,
		resolution: "300",
	});
	const previewId = (await preview.json()).id;
	await expect
		.poll(
			async () =>
				(await (await api.request(`/api/jobs/${previewId}`)).json()).state,
		)
		.toBe("done");
});

test("the published OpenAPI spec covers every implemented API operation", async () => {
	const api = createApi(fakeScannerDirectory, fakePageCapture);
	const response = await api.request("/openapi.json");
	expect(response.status).toBe(200);
	const reference = await api.request("/api-docs");
	expect(reference.status).toBe(200);
	expect(reference.headers.get("content-type")).toContain("text/html");
	const html = await reference.text();
	expect(html).toContain("POST /api/scans");
	expect(html).toContain('href="/openapi.json"');
	const spec = await response.json();
	expect(spec.openapi).toBe("3.1.0");
	const live = new Set(
		api.routes
			.filter((route) => route.path.startsWith("/api/"))
			.map(
				({ method, path }) =>
					`${method.toLowerCase()} ${path.replace(/:(\w+)/g, "{$1}")}`,
			),
	);
	const published = new Set(
		Object.entries(spec.paths as Record<string, object>).flatMap(
			([path, entry]) =>
				Object.keys(entry)
					.filter((key) => key !== "parameters")
					.map((method) => `${method} ${path}`),
		),
	);
	expect(published).toEqual(live);
	expect(
		spec.paths["/api/scans"].post.requestBody.content["application/json"].schema
			.properties.mode.enum,
	).toEqual(["preview", "single", "batch", "continuous"]);
	expect(
		spec.paths["/api/exports"].post.responses["200"].content["application/pdf"],
	).toBeDefined();
});

test("instance export defaults apply to omitted fields and can be overridden", async () => {
	const defaults = {
		paper: "letter",
		imageFormat: "jpeg",
		jpegQuality: "low",
	} as const;
	const api = createApi(
		fakeScannerDirectory,
		fakePageCapture,
		{},
		undefined,
		[],
		defaults,
	);
	expect(await (await api.request("/api/export-defaults")).json()).toEqual(
		defaults,
	);
	const post = (path: string, value: unknown) =>
		api.request(path, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(value),
		});
	const scan = await post("/api/scans", {
		scannerId: "fake",
		sourceId: "flatbed",
		mode: "single",
		options: {},
	});
	const { id } = await scan.json();
	await expect
		.poll(
			async () => (await (await api.request(`/api/jobs/${id}`)).json()).state,
		)
		.toBe("done");

	const request = { format: "pdf", pages: [{ jobId: id, index: 0 }] };
	const configured = await post("/api/exports", request);
	expect(
		(await PDFDocument.load(await configured.arrayBuffer()))
			.getPage(0)
			.getSize(),
	).toEqual({ width: 612, height: 792 });
	const original = await post("/api/exports", {
		...request,
		paper: "original",
		jpegQuality: null,
	});
	expect(
		(await PDFDocument.load(await original.arrayBuffer())).getPage(0).getSize(),
	).toEqual({ width: 120, height: 170 });
});

test("other clients can discover a running scan until it finishes", async () => {
	const gate = Promise.withResolvers<void>();
	const api = createApi(fakeScannerDirectory, {
		async *capture(request, signal) {
			await gate.promise;
			yield* fakePageCapture.capture(request, signal);
		},
	});
	const response = await api.request("/api/scans", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			scannerId: "fake",
			sourceId: "duplex",
			mode: "batch",
			options: {},
		}),
	});
	const { id } = await response.json();
	try {
		const running = await api.request("/api/scans/active");
		expect(await running.json()).toEqual([
			{ id, mode: "batch", scannerId: "fake", pageCount: 0 },
		]);
	} finally {
		gate.resolve();
	}
	await expect
		.poll(async () => await (await api.request("/api/scans/active")).json())
		.toEqual([]);
});

test("the library persists exported files and supports preview, rename, reopen and delete", async () => {
	const directory = await mkdtemp(join(tmpdir(), "scape-test-library-"));
	const output = join(directory, "sent");
	const open = () =>
		createApi(
			fakeScannerDirectory,
			fakePageCapture,
			{
				outbox: { kind: "directory", label: "Send", directory: output },
			},
			directory,
		);
	try {
		const api = open();
		expect(await (await api.request("/api/library")).json()).toEqual([]);
		const pdf = await PDFDocument.create();
		pdf.addPage([72, 72]).drawRectangle({ x: 8, y: 10, width: 40, height: 45 });
		const imported = await api.request("/api/imports", {
			method: "POST",
			body: new Uint8Array(await pdf.save()),
		});
		expect(imported.status).toBe(201);
		const job = await imported.json();
		const previousLanguage = process.env.SCAPE_OCR_LANGUAGE;
		try {
			process.env.SCAPE_OCR_LANGUAGE = "scape_missing_test_language";
			const failedExport = await api.request("/api/exports", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					format: "txt",
					pages: [{ jobId: job.id, index: 0 }],
				}),
			});
			expect(failedExport.status).toBe(503);
			expect(await failedExport.json()).toMatchObject({
				error: expect.stringContaining("OCR language pack is unavailable"),
				code: "export-ocr-failed",
				reference: expect.any(String),
			});
		} finally {
			if (previousLanguage === undefined) delete process.env.SCAPE_OCR_LANGUAGE;
			else process.env.SCAPE_OCR_LANGUAGE = previousLanguage;
		}
		const exported = await open().request("/api/exports", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				format: "pdf",
				pages: [
					{
						jobId: job.id,
						index: 0,
						edit: { angle: 90, deskew: false, mirror: false, flip: false },
					},
				],
				saveToLibrary: true,
				baseName: "Initial résumé",
			}),
		});
		expect(exported.status).toBe(201);
		const entry = await exported.json();
		expect(entry.name).toBe("Initial résumé.pdf");
		const restarted = open();
		const path = `/api/library/${entry.id}`;
		expect(await (await restarted.request("/api/library")).json()).toEqual([
			entry,
		]);

		const rename = (name: string) =>
			restarted.request(path, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name }),
			});
		expect((await rename("../outside.pdf")).status).toBe(400);
		expect(await (await rename("Résumé.pdf")).json()).toEqual({
			...entry,
			name: "Résumé.pdf",
		});
		const download = await restarted.request(path);
		expect(download.headers.get("Content-Disposition")).toContain(
			"R%C3%A9sum%C3%A9.pdf",
		);
		const downloadedBytes = Buffer.from(await download.arrayBuffer());
		const downloaded = await PDFDocument.load(downloadedBytes);
		const send = await restarted.request(`${path}/workflow`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ workflowId: "outbox" }),
		});
		expect(send.status).toBe(200);
		const sent = await readdir(output);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatch(/Résumé\.pdf$/);
		expect(await readFile(join(output, sent[0]))).toEqual(downloadedBytes);
		const missingWorkflow = await restarted.request(`${path}/workflow`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ workflowId: "removed" }),
		});
		expect(missingWorkflow.status).toBe(404);
		expect(await missingWorkflow.json()).toMatchObject({
			code: "library-workflow-missing",
		});
		expect(downloaded.getPageCount()).toBe(1);
		expect(downloaded.getPage(0).getRotation().angle).toBe(90);
		expect(
			downloaded.getPage(0).node.Resources()?.has(PDFName.of("XObject")),
		).toBe(true);

		const preview = await restarted.request(`${path}/preview?size=thumbnail`);
		expect(preview.status).toBe(200);
		expect(preview.headers.get("Content-Type")).toBe("image/png");
		expect(preview.headers.get("X-Page-Count")).toBe("1");
		const reopened = await restarted.request(`${path}/import`, {
			method: "POST",
		});
		expect(reopened.status).toBe(201);
		expect((await reopened.json()).pageCount).toBe(1);

		expect((await restarted.request(path, { method: "DELETE" })).status).toBe(
			204,
		);
		expect((await restarted.request(path)).status).toBe(404);
		const missingFile = await restarted.request(`${path}/workflow`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ workflowId: "outbox" }),
		});
		expect(missingFile.status).toBe(404);
		expect(await missingFile.json()).toMatchObject({
			code: "library-file-missing",
		});
		expect((await restarted.request(path, { method: "DELETE" })).status).toBe(
			404,
		);
		expect(await (await open().request("/api/library")).json()).toEqual([]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("scanner routes distinguish backend failures from an empty device list", async () => {
	let available = false;
	const api = createApi(
		{
			async list() {
				if (!available) throw new Error("backend failed");
				return fakeScannerDirectory.list();
			},
			async capabilities() {
				throw new Error("backend failed");
			},
		},
		fakePageCapture,
	);
	const discovery = await api.request("/api/scanners");
	expect(discovery.status).toBe(503);
	expect(await discovery.json()).toEqual({
		error: "Scanner backend is unavailable. Try refreshing scanners.",
		code: "scanner-unavailable",
		reference: expect.any(String),
	});
	available = true;
	expect((await api.request("/api/scanners")).status).toBe(200);
	const capabilities = await api.request("/api/scanners/fake/capabilities");
	expect(capabilities.status).toBe(503);
	expect(await capabilities.json()).toMatchObject({
		error:
			"Could not open the scanner. Check its connection and access permissions, then refresh scanners.",
		code: "scanner-unavailable",
	});
	const empty = createApi(
		{
			...fakeScannerDirectory,
			async list() {
				return [];
			},
		},
		fakePageCapture,
	);
	expect(await (await empty.request("/api/scanners")).json()).toEqual([]);
});

test("continuous capture waits for each sheet and keeps captured pages on cancellation", async () => {
	const ready: (() => void)[] = [];
	const requests: string[] = [];
	const api = createApi(fakeScannerDirectory, {
		async paperSensor() {
			return (signal) => {
				return new Promise<void>((resolve, reject) => {
					const abort = () => reject(signal.reason);
					signal.addEventListener("abort", abort, { once: true });
					ready.push(() => {
						signal.removeEventListener("abort", abort);
						resolve();
					});
				});
			};
		},
		async *capture(request, signal) {
			requests.push(request.mode);
			yield* fakePageCapture.capture(request, signal);
		},
	});
	const start = (sourceId = "duplex") =>
		api.request("/api/scans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				scannerId: "fake",
				sourceId,
				mode: "continuous",
				options: {},
			}),
		});
	const status = async (id: string) =>
		await (await api.request(`/api/jobs/${id}`)).json();
	expect((await start("flatbed")).status).toBe(400);
	const response = await start();
	expect(response.status).toBe(202);
	const { id } = await response.json();
	await expect
		.poll(() => status(id))
		.toMatchObject({ waitingForPaper: true, pageCount: 0 });
	expect(requests).toEqual([]);
	ready.shift()?.();
	await expect
		.poll(() => status(id))
		.toMatchObject({ waitingForPaper: true, pageCount: 2 });
	ready.shift()?.();
	await expect
		.poll(() => status(id))
		.toMatchObject({ state: "scanning", waitingForPaper: true, pageCount: 4 });
	expect(
		(await api.request(`/api/jobs/${id}/cancel`, { method: "POST" })).status,
	).toBe(200);
	await expect
		.poll(() => status(id))
		.toMatchObject({ state: "cancelled", pageCount: 4 });
	expect(requests).toEqual(["continuous", "continuous"]);
	expect((await api.request(`/api/jobs/${id}/pages/3`)).status).toBe(200);
	expect(await (await api.request("/api/scans/active")).json()).toEqual([]);
});

test("a feed expires five minutes after the last progress request and keeps its pages", async () => {
	const scanner = {
		scannerId: "fake",
		sourceId: "duplex",
		options: {},
		mode: "continuous",
	} as const;
	const { value: fixture } = await fakePageCapture
		.capture(scanner, new AbortController().signal)
		.next();
	if (!fixture) throw new Error("Missing image fixture");
	const waiting = Promise.withResolvers<void>();
	let fed = false;
	const api = createApi(fakeScannerDirectory, {
		async paperSensor() {
			return async (signal) => {
				if (!fed) {
					fed = true;
					return;
				}
				waiting.resolve();
				await new Promise<void>((_, reject) => {
					signal.addEventListener("abort", () => reject(signal.reason), {
						once: true,
					});
				});
			};
		},
		async *capture() {
			yield fixture;
		},
	});

	using _clock = rstest.useFakeTimers({
		toFake: ["setTimeout", "clearTimeout"],
	});
	const response = await api.request("/api/scans", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(scanner),
	});
	expect(response.status).toBe(202);
	const { id } = await response.json();
	await waiting.promise;
	const job = `/api/jobs/${id}`;
	const active = async () => (await api.request("/api/scans/active")).json();

	await rstest.advanceTimersByTimeAsync(299_000);
	const heartbeat = await api.request(job);
	expect(heartbeat.headers.get("Cache-Control")).toBe("no-store");
	expect(await heartbeat.json()).toMatchObject({
		state: "scanning",
		pageCount: 1,
	});
	await rstest.advanceTimersByTimeAsync(299_000);
	expect(await active()).toHaveLength(1);
	await rstest.advanceTimersByTimeAsync(1_000);
	expect(await active()).toEqual([]);
	expect(await (await api.request(job)).json()).toMatchObject({
		state: "cancelled",
		pageCount: 1,
		error: "Scan feed stopped because no browser tab checked its progress.",
	});
	expect((await api.request(`${job}/pages/0`)).status).toBe(200);
});

test("abandoned feed cleanup survives restart and preserves reopened scans and saved projects", async () => {
	const root = await mkdtemp(join(tmpdir(), "scape-test-feed-cleanup-"));
	try {
		const directory = join(root, "first");
		const retention = 800;
		const create = (path: string) =>
			createApi(
				fakeScannerDirectory,
				{
					async paperSensor() {
						let loaded = true;
						return async (signal) => {
							if (loaded) {
								loaded = false;
								return;
							}
							await new Promise<void>((_, reject) => {
								signal.addEventListener("abort", () => reject(signal.reason), {
									once: true,
								});
							});
						};
					},
					async *capture(request, signal) {
						yield* fakePageCapture.capture(
							{ ...request, sourceId: "flatbed" },
							signal,
						);
					},
				},
				{},
				path,
				[],
				{},
				100,
				undefined,
				[],
				450,
				retention,
			);
		const api = create(directory);
		const active = async () => (await api.request("/api/scans/active")).json();
		const post = (path: string, value: unknown) =>
			api.request(path, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(value),
			});
		async function start() {
			let id: string | undefined;
			await expect
				.poll(async () => {
					const response = await post("/api/scans", {
						scannerId: "fake",
						sourceId: "duplex",
						mode: "continuous",
						options: {},
					});
					if (response.status === 202) ({ id } = await response.json());
					return response.status;
				})
				.toBe(202);
			if (!id) throw new Error("Missing scan ID");
			await expect.poll(active).toMatchObject([{ id, pageCount: 1 }]);
			return id;
		}
		const waitForDeadline = (id: string) =>
			expect
				.poll(() =>
					readFile(join(directory, ".abandoned-feeds", id), "utf8").catch(
						() => "",
					),
				)
				.toMatch(/^\d+$/);
		const projectJob = await start();
		const saved = await post("/api/workbenches", {
			name: "Saved before disconnect",
			pages: [{ jobId: projectJob, id: "page-one", index: 0 }],
		});
		expect(saved.status).toBe(201);
		await expect.poll(active).toEqual([]);

		const reopened = await start();
		await waitForDeadline(reopened);
		expect((await api.request(`/api/jobs/${reopened}`)).status).toBe(200);
		await expect.poll(active).toEqual([]);

		const cancelled = await start();
		expect((await post(`/api/jobs/${cancelled}/cancel`, {})).status).toBe(200);
		await expect.poll(active).toEqual([]);

		const abandoned = await start();
		await waitForDeadline(abandoned);
		const restartedDirectory = join(root, "restarted");
		await rename(directory, restartedDirectory);
		const restarted = create(restartedDirectory);
		await expect
			.poll(() =>
				readdir(join(restartedDirectory, ".expired-feeds")).catch(() => []),
			)
			.toContain(abandoned);
		expect((await restarted.request(`/api/jobs/${abandoned}`)).status).toBe(
			410,
		);
		expect(
			(await restarted.request(`/api/jobs/${abandoned}/pages/0`)).status,
		).toBe(404);
		for (const retained of [reopened, projectJob, cancelled])
			expect(
				(await restarted.request(`/api/jobs/${retained}/pages/0`)).status,
			).toBe(200);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("scan startup reuses loaded source options until they are refreshed", async () => {
	let discoveries = 0;
	let optionReads = 0;
	let online = true;
	let duplexAvailable = true;
	const api = createApi(
		{
			async list() {
				discoveries++;
				return online ? fakeScannerDirectory.list() : [];
			},
			async capabilities(id, source) {
				optionReads++;
				const settings = await fakeScannerDirectory.capabilities(id, source);
				return {
					...settings,
					sources: settings.sources.filter(
						({ id }) => duplexAvailable || id !== "duplex",
					),
				};
			},
		},
		{ async *capture() {} },
	);
	const start = (sourceId: string, options = {}) =>
		api.request("/api/scans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				scannerId: "fake",
				sourceId,
				mode: "single",
				options,
			}),
		});
	const load = () => api.request("/api/scanners/fake/source-options");
	expect((await load()).status).toBe(200);
	const reads = optionReads;
	expect((await start("duplex", { resolution: "invalid" })).status).toBe(400);
	expect((await start("duplex")).status).toBe(202);
	expect(discoveries).toBe(1);
	expect(optionReads).toBe(reads);

	duplexAvailable = false;
	expect((await load()).status).toBe(200);
	expect(await (await start("duplex")).json()).toEqual({
		error: "Invalid source",
	});
	expect((await start("flatbed")).status).toBe(202);

	online = false;
	expect(await (await api.request("/api/scanners")).json()).toEqual([]);
	expect((await start("flatbed")).status).toBe(404);
});
