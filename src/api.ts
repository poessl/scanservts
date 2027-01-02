import { join } from "node:path";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
	type ExportDefaults,
	exportRequest,
	fileNameSchema,
	runWorkflowRequest,
	scanRequest,
} from "./api-contracts.js";
import { detectDocumentCrop } from "./document-crop.js";
import {
	DocumentImportError,
	importByteLimit,
	importDocument,
	renderPdfPages,
	renderTiffPreview,
} from "./document-import.js";
import { exportPages, OcrError } from "./export.js";
import {
	canViewExportInline,
	type ExportOptions,
	preservesPdfPages,
} from "./export-format.js";
import { JobFiles } from "./job-files.js";
import { ScanJobs } from "./jobs.js";
import { Library } from "./library.js";
import { apiDescription, apiReference } from "./openapi.js";
import { magick, renderPage } from "./page-edit.js";
import { pageEditSchema } from "./page-edit-types.js";
import { PageToolError, pageToolMessage, runPageTool } from "./page-tool.js";
import { processingRoutes } from "./processing.js";
import type { Pipeline } from "./processing-contracts.js";
import type {
	PageCapture,
	ScannerDirectory,
	ScannerOption,
	ScanSource,
	SourceOptions,
} from "./scanner.js";
import {
	acceptsOption,
	applyPreviewResolution,
	configureScannerOptions,
	fitsScanArea,
	type ScannerProfiles,
} from "./scanner-profiles.js";
import {
	reportServerError,
	storageErrorMessage,
} from "./server-diagnostics.js";
import { WorkbenchFiles } from "./workbench-files.js";
import {
	type pageReferenceSchema,
	renameWorkbench,
	workbenchInputSchema,
} from "./workbench-types.js";
import { runWorkflow, type Workflows } from "./workflows.js";

const missingPage = {
	error: "This page is no longer available. Scan or import it again.",
	code: "scan-page-missing",
};
const missingSavedFile = {
	error: "The saved file is no longer available. Refresh the Library.",
	code: "library-file-missing",
};
const libraryUnavailable = {
	error: "Library storage is unavailable. Check the Scape data volume.",
	code: "library-unavailable",
};
const missingProjectPages = {
	error:
		"One or more project pages are no longer available. Scan or import them again before saving.",
	code: "project-page-missing",
};

async function scannerOperation<T>(
	run: () => Promise<T>,
	context: { operation: string; scannerId?: string; source?: string },
) {
	try {
		return { value: await run() };
	} catch (error) {
		const failure = error as { code?: string; killed?: boolean } | undefined;
		const missing = failure?.code === "ENOENT";
		const timedOut = failure?.killed || failure?.code === "ETIMEDOUT";
		return {
			problem: {
				error: missing
					? "The scanner backend is missing. Check that SANE is installed on the server."
					: timedOut
						? "The scanner did not respond in time. Check its connection and refresh scanners."
						: context.scannerId
							? "Could not open the scanner. Check its connection and access permissions, then refresh scanners."
							: "Scanner backend is unavailable. Try refreshing scanners.",
				...reportServerError(
					missing
						? "scanner-backend-missing"
						: timedOut
							? "scanner-timeout"
							: "scanner-unavailable",
					error,
					context,
				),
			},
		};
	}
}

function importFailure(error: unknown, context: Record<string, unknown> = {}) {
	if (error instanceof DocumentImportError) {
		const diagnostic = error.cause
			? reportServerError(error.code, error.cause, context)
			: { code: error.code };
		return {
			status: 422 as const,
			problem: { error: error.message, ...diagnostic },
		};
	}
	const failure = error as { code?: string; killed?: boolean } | undefined;
	const missing =
		error instanceof PageToolError
			? error.reason === "missing"
			: failure?.code === "ENOENT";
	const timedOut =
		error instanceof PageToolError
			? error.reason === "timeout"
			: failure?.killed;
	return {
		status: 503 as const,
		problem: {
			error: missing
				? "A document converter is missing on the server. Check that ImageMagick and Poppler are installed."
				: timedOut
					? "Document conversion timed out. Try importing a smaller file."
					: "Could not import the document. Check the Scape server logs for details.",
			...reportServerError(
				missing
					? "import-converter-missing"
					: timedOut
						? "import-timeout"
						: "import-failed",
				error,
				context,
			),
		},
	};
}

function workflowDeliveryFailure(
	error: unknown,
	workflowId?: string,
	context: Record<string, unknown> = {},
) {
	return {
		error:
			"The workflow could not deliver this file. Check the destination and the Scape server logs.",
		...reportServerError("workflow-delivery-failed", error, {
			workflowId,
			...context,
		}),
	};
}

function fileDisposition(
	name: string,
	disposition: "attachment" | "inline" = "attachment",
) {
	return `${disposition}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`;
}

export function createApi(
	directory: ScannerDirectory,
	driver: PageCapture,
	workflows: Workflows = {},
	dataDirectory?: string,
	profiles: ScannerProfiles = [],
	exportDefaults: ExportDefaults = {},
	previewDpi = 100,
	processingAdminToken?: string,
	serverExportRoots: string[] = [],
	feedDisconnectTimeoutMs?: number,
	abandonedFeedRetentionMs?: number,
) {
	const jobFiles = dataDirectory
		? new JobFiles(dataDirectory, abandonedFeedRetentionMs)
		: undefined;
	const jobs = new ScanJobs(driver, jobFiles, feedDisconnectTimeoutMs);
	const workbenches = dataDirectory
		? new WorkbenchFiles(join(dataDirectory, "workbenches"))
		: undefined;
	const library = dataDirectory
		? new Library(join(dataDirectory, "library"))
		: undefined;
	const loadedSources = new Map<string, SourceOptions[]>();
	const readSavedFile = (id: string) =>
		library?.read(id).catch((error: unknown) => ({
			problem: {
				...libraryUnavailable,
				...reportServerError("library-read-failed", error, { id }),
			},
		}));
	const listScanners = (refresh = false) =>
		scannerOperation(() => directory.list(refresh), { operation: "discover" });
	const sourceCapabilities = (id: string, source?: string) =>
		scannerOperation(() => directory.capabilities(id, source), {
			operation: "read capabilities",
			scannerId: id,
			source,
		});

	async function allSourceOptions(id: string): Promise<SourceOptions[]> {
		if (directory.sourceOptions) return directory.sourceOptions(id);
		const capabilities = await directory.capabilities(id);
		const result: SourceOptions[] = [];
		for (const source of capabilities.sources) {
			const { value: settings } = await sourceCapabilities(id, source.id);
			result.push({ ...source, options: settings?.options ?? null });
		}
		return result;
	}

	function exportOptions({
		searchable,
		compact,
		jpegQuality,
		paper,
	}: Pipeline["options"]): ExportOptions {
		return {
			searchable: searchable ?? exportDefaults.searchable,
			compact: compact ?? exportDefaults.compact,
			jpegQuality:
				jpegQuality === null
					? undefined
					: (jpegQuality ?? exportDefaults.jpegQuality),
			paper: paper ?? exportDefaults.paper,
		};
	}

	async function renderExportInput(
		pages: (typeof pageReferenceSchema)["_output"][],
		format: Pipeline["format"],
		options: ExportOptions,
	) {
		const captures = [];
		const originals = new Map<string, Uint8Array | undefined>();
		const preservePdf = format === "pdf" && preservesPdfPages(options);
		for (const { jobId, index, edit } of pages) {
			const page = await jobs.page(jobId, index);
			if (!page) return;
			const rotationOnly =
				!edit ||
				(edit.angle % 90 === 0 &&
					!edit.deskew &&
					!edit.mirror &&
					!edit.flip &&
					!edit.crop &&
					!edit.perspective &&
					(!edit.filter || edit.filter === "none"));
			if (preservePdf && rotationOnly && !originals.has(jobId))
				originals.set(jobId, await jobs.importedPdf(jobId));
			const bytes =
				preservePdf && rotationOnly ? originals.get(jobId) : undefined;
			captures.push(
				bytes
					? { ...page, pdf: { bytes, index, rotation: edit?.angle } }
					: edit
						? await renderPage(page, edit)
						: page,
			);
		}
		return captures;
	}

	return new Hono()
		.route(
			"/api/processing",
			processingRoutes({
				dataDirectory,
				adminToken: processingAdminToken,
				serverExportRoots,
				workflows,
				library,
				render: ({ pages, pipeline }) =>
					renderExportInput(
						pages,
						pipeline.format,
						exportOptions(pipeline.options),
					),
				optionsFor: exportOptions,
				disposition: fileDisposition,
			}),
		)
		.get("/api-docs", async (c) => c.html(await apiReference()))
		.get("/openapi.json", (c) => c.json(apiDescription, 200))
		.get("/api/library", async (c) =>
			c.json((await library?.list()) ?? [], 200),
		)
		.get(
			"/api/library/:id",
			zValidator("query", z.object({ view: z.literal("inline").optional() })),
			async (c) => {
				const file = await library?.read(c.req.param("id"));
				if (!file) return c.json({ error: "File not found." }, 404);
				const inline =
					c.req.valid("query").view === "inline" &&
					canViewExportInline(file.type);
				return new Response(new Uint8Array(file.bytes), {
					headers: {
						"Content-Type": file.type,
						"Content-Disposition": fileDisposition(
							file.name,
							inline ? "inline" : "attachment",
						),
						"X-Content-Type-Options": "nosniff",
						"Cache-Control": "private, no-store",
					},
				});
			},
		)
		.get(
			"/api/library/:id/preview",
			zValidator(
				"query",
				z.object({
					page: z.coerce.number().int().min(1).max(10_000).optional(),
					size: z.literal("thumbnail").optional(),
				}),
			),
			async (c) => {
				const file = await library?.read(c.req.param("id"));
				if (!file) return c.json({ error: "File not found." }, 404);
				if (file.type.startsWith("text/plain")) {
					return c.text(file.bytes.subarray(0, 65536).toString("utf8"), 200, {
						"X-Content-Type-Options": "nosniff",
					});
				}
				try {
					const size = c.req.valid("query").size === "thumbnail" ? 160 : 800;
					if (file.type === "application/pdf") {
						const { pages, pageCount } = await renderPdfPages(
							file.bytes,
							c.req.valid("query").page ?? 1,
							size,
						);
						return new Response(new Uint8Array(pages[0].bytes), {
							headers: {
								"Content-Type": "image/png",
								"X-Content-Type-Options": "nosniff",
								...(pageCount ? { "X-Page-Count": String(pageCount) } : {}),
							},
						});
					}
					if (file.type === "image/tiff") {
						const { bytes, pageCount } = await renderTiffPreview(
							file.bytes,
							c.req.valid("query").page ?? 1,
							size,
						);
						return new Response(new Uint8Array(bytes), {
							headers: {
								"Content-Type": "image/png",
								"X-Content-Type-Options": "nosniff",
								"X-Page-Count": String(pageCount),
							},
						});
					}
					const format = {
						"image/png": "png",
						"image/jpeg": "jpeg",
					}[file.type];
					const bytes = format
						? await runPageTool("magick", file.bytes, [
								`${format}:-[0]`,
								"-thumbnail",
								`${size}x${size}>`,
								"png:-",
							])
						: undefined;
					if (!bytes) return c.json({ error: "Preview unavailable." }, 415);
					return new Response(new Uint8Array(bytes), {
						headers: {
							"Content-Type": "image/png",
							"X-Content-Type-Options": "nosniff",
						},
					});
				} catch (error) {
					if (error instanceof RangeError)
						return c.json({ error: "Preview page not found." }, 404);
					return c.json(
						{
							error:
								error instanceof DocumentImportError
									? error.message
									: pageToolMessage(
											error,
											"Could not render the preview. Download the file to open it separately.",
										),
							...reportServerError(
								"library-preview-failed",
								error,
								c.req.param(),
							),
						},
						422,
					);
				}
			},
		)

		.patch(
			"/api/library/:id",
			zValidator("json", z.object({ name: fileNameSchema })),
			async (c) => {
				const file = await library?.rename(
					c.req.param("id"),
					c.req.valid("json").name,
				);
				return file
					? c.json(file, 200)
					: c.json({ error: "File not found." }, 404);
			},
		)
		.delete("/api/library/:id", async (c) => {
			return (await library?.delete(c.req.param("id")))
				? c.body(null, 204)
				: c.json({ error: "File not found." }, 404);
		})
		.post(
			"/api/library/:id/workflow",
			zValidator("json", runWorkflowRequest),
			async (c) => {
				const { workflowId } = c.req.valid("json");
				if (!Object.hasOwn(workflows, workflowId))
					return c.json(
						{
							error:
								"This workflow is no longer available. Refresh the Library and choose another workflow.",
							code: "library-workflow-missing",
						},
						404,
					);
				if (!library) return c.json(libraryUnavailable, 503);
				const id = c.req.param("id");
				const file = await readSavedFile(id);
				if (!file) return c.json(missingSavedFile, 404);
				if ("problem" in file) return c.json(file.problem, 503);
				try {
					await runWorkflow(workflows[workflowId], file);
					return c.json({ saved: true }, 200);
				} catch (error) {
					return c.json(
						workflowDeliveryFailure(error, workflowId, { id }),
						502,
					);
				}
			},
		)

		.post("/api/library/:id/import", async (c) => {
			if (!library) return c.json(libraryUnavailable, 503);
			const id = c.req.param("id");
			const file = await readSavedFile(id);
			if (!file) return c.json(missingSavedFile, 404);
			if ("problem" in file) return c.json(file.problem, 503);
			if (file.size > importByteLimit)
				return c.json(
					{ error: "Document exceeds 32 MiB.", code: "import-size-limit" },
					413,
				);
			try {
				return c.json(
					await jobs.addImported(await importDocument(file.bytes)),
					201,
				);
			} catch (error) {
				const { problem, status } = importFailure(error, { id });
				return c.json(problem, status);
			}
		})

		.get("/api/workbenches", async (c) =>
			c.json((await workbenches?.list()) ?? [], 200),
		)
		.post(
			"/api/workbenches",
			zValidator("json", workbenchInputSchema),
			async (c) => {
				if (!workbenches || !jobFiles)
					return c.json(
						{
							error:
								"Project storage is unavailable. Check the Scape data volume.",
							code: "project-storage-unavailable",
						},
						503,
					);
				const input = c.req.valid("json");
				try {
					for (const { jobId, index } of input.pages) {
						if (!(await jobs.page(jobId, index)))
							return c.json(missingProjectPages, 404);
					}
					for (const id of new Set(input.pages.map(({ jobId }) => jobId))) {
						if (!(await jobFiles.retain(id, true)))
							return c.json(missingProjectPages, 404);
					}
					const saved = await workbenches.save(input);
					return c.json(
						{
							id: saved.id,
							name: saved.name,
							savedAt: saved.savedAt,
							pageCount: saved.pages.length,
						},
						201,
					);
				} catch (error) {
					return c.json(
						{
							error: storageErrorMessage(
								error,
								"Could not save this project. Check the Scape server logs for details.",
							),
							...reportServerError("project-save-failed", error, {
								pageCount: input.pages.length,
							}),
						},
						503,
					);
				}
			},
		)
		.get("/api/workbenches/:id", async (c) => {
			const saved = await workbenches?.load(c.req.param("id"));
			return saved
				? c.json(saved, 200)
				: c.json({ error: "Workbench not found." }, 404);
		})

		.patch(
			"/api/workbenches/:id",
			zValidator("json", renameWorkbench),
			async (c) => {
				const saved = await workbenches?.rename(
					c.req.param("id"),
					c.req.valid("json").name,
				);
				return saved
					? c.json(saved, 200)
					: c.json({ error: "Workbench not found." }, 404);
			},
		)

		.delete("/api/workbenches/:id", async (c) =>
			(await workbenches?.delete(c.req.param("id")))
				? c.body(null, 204)
				: c.json({ error: "Workbench not found." }, 404),
		)

		.post(
			"/api/imports",
			bodyLimit({
				maxSize: importByteLimit,
				onError: (c) =>
					c.json(
						{ error: "Document exceeds 32 MiB.", code: "import-size-limit" },
						413,
					),
			}),
			async (c) => {
				try {
					const pages = await importDocument(
						Buffer.from(await c.req.arrayBuffer()),
					);
					return c.json(await jobs.addImported(pages), 201);
				} catch (error) {
					const { problem, status } = importFailure(error);
					return c.json(problem, status);
				}
			},
		)

		.get("/api/export-defaults", (c) => c.json(exportDefaults, 200))
		.get("/api/workflows", (c) =>
			c.json(
				Object.entries(workflows).map(([id, { label }]) => ({ id, label })),
				200,
			),
		)
		.get("/api/scanners", async (c) => {
			const { value: scanners, problem } = await listScanners(true);
			if (problem) return c.json(problem, 503);
			const available = new Set(scanners.map(({ id }) => id));
			for (const id of loadedSources.keys()) {
				if (!available.has(id)) loadedSources.delete(id);
			}
			return c.json(scanners, 200);
		})
		.get("/api/scanners/:id/source-options", async (c) => {
			const id = c.req.param("id");
			const { value: scanners, problem } = await listScanners();
			if (problem) return c.json(problem, 503);
			if (!scanners.some((scanner) => scanner.id === id)) {
				loadedSources.delete(id);
				return c.json({ error: "Scanner not found" }, 404);
			}
			const { value: sources, problem: optionsProblem } =
				await scannerOperation(() => allSourceOptions(id), {
					operation: "read sources",
					scannerId: id,
				});
			if (optionsProblem) {
				loadedSources.delete(id);
				return c.json(optionsProblem, 503);
			}
			loadedSources.set(id, sources);
			return c.json(
				sources.map((source) => ({
					...source,
					options: source.options
						? configureScannerOptions(source.options, profiles, id, source.id)
								.options
						: null,
				})),
				200,
			);
		})
		.get(
			"/api/scanners/:id/capabilities",
			zValidator("query", z.object({ source: z.string().optional() })),
			async (c) => {
				const id = c.req.param("id");
				const { value: scanners, problem } = await listScanners();
				if (problem) return c.json(problem, 503);
				if (!scanners.some((scanner) => scanner.id === id)) {
					return c.json({ error: "Scanner not found" }, 404);
				}
				const source = c.req.valid("query").source;
				const { value: capabilities, problem: capabilitiesProblem } =
					await sourceCapabilities(id, source);
				if (capabilitiesProblem) return c.json(capabilitiesProblem, 503);
				const { sources, options } = capabilities;
				return c.json(
					{
						sources,
						options: configureScannerOptions(options, profiles, id, source)
							.options,
					},
					200,
				);
			},
		)
		.get("/api/scans/active", (c) => c.json(jobs.activeScans(), 200))
		.post("/api/scans", zValidator("json", scanRequest), async (c) => {
			const request = c.req.valid("json");
			const cached = loadedSources.get(request.scannerId);
			let options: ScannerOption[];
			let source: ScanSource | undefined;
			if (cached) {
				const cachedSource = cached.find(({ id }) => id === request.sourceId);
				if (!cachedSource) return c.json({ error: "Invalid source" }, 400);
				if (!cachedSource.options)
					return c.json(
						{
							error:
								"Could not read settings for this source. Try refreshing scanners.",
							code: "scan-source-unavailable",
						},
						503,
					);
				source = cachedSource;
				options = cachedSource.options;
			} else {
				const { value: scanners, problem } = await listScanners();
				if (problem) return c.json(problem, 503);
				if (!scanners.some(({ id }) => id === request.scannerId))
					return c.json({ error: "Scanner not found" }, 404);
				const { value: capabilities, problem: capabilitiesProblem } =
					await sourceCapabilities(request.scannerId, request.sourceId);
				if (capabilitiesProblem) return c.json(capabilitiesProblem, 503);
				source = capabilities.sources.find(({ id }) => id === request.sourceId);
				if (!source) return c.json({ error: "Invalid source" }, 400);
				options = capabilities.options;
			}
			const configured = configureScannerOptions(
				options,
				profiles,
				request.scannerId,
				request.sourceId,
			);
			const values = { ...configured.defaults, ...request.options };
			for (const [id, value] of Object.entries(values)) {
				if (
					!acceptsOption(
						configured.options.find((option) => option.id === id),
						value,
					)
				) {
					return c.json(
						{ error: `Invalid option: ${id}`, code: "scan-option-invalid" },
						400,
					);
				}
			}
			if (!fitsScanArea(configured.options, values)) {
				return c.json(
					{
						error: "Scan area exceeds this source’s dimensions.",
						code: "scan-area-invalid",
					},
					400,
				);
			}
			if (
				options.some(
					(option) => option.id === "--preview" && option.kind === "boolean",
				)
			) {
				values["--preview"] = request.mode === "preview";
			}
			if (request.mode === "preview")
				applyPreviewResolution(configured.options, values, previewDpi);
			const waitForPaper =
				request.mode === "continuous" && (source.feeder || source.duplex)
					? await driver.paperSensor?.(request.scannerId)
					: undefined;
			if (request.mode === "continuous" && !waitForPaper)
				return c.json(
					{ error: "Continuous scan requires a feeder with a paper sensor." },
					400,
				);
			const job = jobs.start({ ...request, options: values }, waitForPaper);
			return job ? c.json(job, 202) : c.json({ error: "Scanner is busy" }, 409);
		})
		.get("/api/jobs/:id", async (c) => {
			const id = c.req.param("id");
			const job = await jobs.status(id, true);
			if (job) return c.json(job, 200, { "Cache-Control": "no-store" });
			if (await jobFiles?.wasExpired(id))
				return c.json({ error: "Abandoned scan pages expired." }, 410);
			return c.json({ error: "Scan not found" }, 404);
		})
		.post("/api/jobs/:id/cancel", async (c) => {
			const job = await jobs.cancel(c.req.param("id"));
			return job ? c.json(job, 200) : c.json({ error: "Scan not found" }, 404);
		})
		.post(
			"/api/jobs/:id/pages/:index/auto-crop",
			zValidator("json", pageEditSchema),
			async (c) => {
				const page = await jobs.page(
					c.req.param("id"),
					Number(c.req.param("index")),
				);
				if (!page) return c.json(missingPage, 404);
				try {
					return c.json(
						{
							crop:
								(await detectDocumentCrop(page, c.req.valid("json"))) ?? null,
						},
						200,
					);
				} catch (error) {
					return c.json(
						{
							error: pageToolMessage(
								error,
								"Automatic crop failed. Use manual crop or try again.",
							),
							...reportServerError("page-crop-failed", error, c.req.param()),
						},
						500,
					);
				}
			},
		)

		.post(
			"/api/jobs/:id/pages/:index/edit",
			zValidator("json", pageEditSchema),
			async (c) => {
				const page = await jobs.page(
					c.req.param("id"),
					Number(c.req.param("index")),
				);
				if (!page) return c.json(missingPage, 404);
				try {
					const result = await renderPage(page, c.req.valid("json"));
					return new Response(new Uint8Array(result.bytes), {
						headers: { "Content-Type": result.contentType },
					});
				} catch (error) {
					return c.json(
						{
							error: pageToolMessage(
								error,
								"Could not render the page edits. Try again or reset the edits.",
							),
							...reportServerError("page-edit-failed", error, c.req.param()),
						},
						500,
					);
				}
			},
		)
		.post("/api/exports", zValidator("json", exportRequest), async (c) => {
			const {
				format,
				pages,
				workflowId,
				searchable,
				compact,
				jpegQuality,
				paper,
				saveToLibrary,
				baseName,
			} = c.req.valid("json");
			const workflow =
				workflowId && Object.hasOwn(workflows, workflowId)
					? workflows[workflowId]
					: undefined;
			if (saveToLibrary && !library)
				return c.json({ error: "File storage is unavailable." }, 503);
			if (saveToLibrary && workflowId)
				return c.json({ error: "Choose one export destination." }, 400);
			if (workflowId && !workflow)
				return c.json({ error: "Workflow not found" }, 404);
			const options = exportOptions({
				searchable,
				compact,
				jpegQuality,
				paper,
			});
			let result: Awaited<ReturnType<typeof exportPages>>;
			try {
				const captures = await renderExportInput(pages, format, options);
				if (!captures) return c.json(missingPage, 404);
				result = await exportPages(captures, format, options);
			} catch (error) {
				return c.json(
					{
						error:
							error instanceof OcrError
								? error.message
								: pageToolMessage(
										error,
										"Could not render the export. Try a different output format or check the Scape server logs.",
									),
						...reportServerError(
							error instanceof OcrError
								? "export-ocr-failed"
								: "export-format-failed",
							error,
							{ format, pageCount: pages.length },
						),
					},
					503,
				);
			}
			if (baseName)
				result.name =
					baseName + result.name.slice(result.name.lastIndexOf("."));
			if (saveToLibrary && library) {
				try {
					return c.json(await library.save(result), 201);
				} catch (error) {
					return c.json(
						{
							error: storageErrorMessage(
								error,
								"Could not save to the Library. Check the Scape server logs for details.",
							),
							...reportServerError("library-save-failed", error),
						},
						503,
					);
				}
			}
			if (workflow) {
				try {
					await runWorkflow(workflow, result);
					return c.json({ saved: true }, 200);
				} catch (error) {
					return c.json(workflowDeliveryFailure(error, workflowId), 502);
				}
			}
			return new Response(new Uint8Array(result.bytes), {
				headers: {
					"Content-Type": result.type,
					"Content-Disposition": baseName
						? fileDisposition(result.name)
						: `attachment; filename="${result.name}"`,
				},
			});
		})
		.get(
			"/api/jobs/:id/pages/:index",
			zValidator(
				"query",
				z.object({ size: z.literal("thumbnail").optional() }),
			),
			async (c) => {
				const page = await jobs.page(
					c.req.param("id"),
					Number(c.req.param("index")),
				);
				if (!page) return c.json({ error: "Page not found" }, 404);
				if (c.req.valid("query").size === "thumbnail") {
					try {
						const bytes = await magick(page.bytes, [
							"-thumbnail",
							"160x160>",
							"png:-",
						]);
						return new Response(new Uint8Array(bytes), {
							headers: {
								"Content-Type": page.contentType,
								"Cache-Control": "private, max-age=3600",
							},
						});
					} catch (error) {
						return c.json(
							{
								error: pageToolMessage(
									error,
									"Could not render the thumbnail.",
								),
								...reportServerError(
									"page-thumbnail-failed",
									error,
									c.req.param(),
								),
							},
							422,
						);
					}
				}
				return new Response(new Uint8Array(page.bytes), {
					headers: { "Content-Type": page.contentType },
				});
			},
		);
}

export type Api = ReturnType<typeof createApi>;
